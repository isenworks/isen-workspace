import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { API } from '../api/client.js';
import { store } from '../utils/store.js';
import { useToast } from '../context/ToastContext.jsx';
import { toISODate } from '../utils/date.js';
import { catToModule } from '../utils/categoryMapping.js';
import {
  loadReminderPrefs, subscribeReminderPrefs, isQuietNow,
  buildScheduleReminders, buildBirthdayReminders, buildFestivalReminders,
  loadReminderState, saveReminderState,
} from '../utils/reminder.js';
import { useWorkMode, isWorkVisibleCategory } from '../utils/workMode.js';

/* ============================================================
 * 提醒中心：侧边栏铃铛 + 右侧抽屉 + 浏览器系统通知
 *   · 数据源：今日 ethan_schedules（重复事项由后端展开为当次实例）
 *   · 只提醒两类：带 start_time 的日程、生日/重要节日
 *   · 触发时机：默认提前 15 分钟（设置可调 5/10/15/30）；生日/节日当天 09:00
 *   · 去重：localStorage 按「用户 + 日期 + 提醒键」记录，同一天不重复弹
 *   · 可靠性：浏览器关闭不触发；打开工作台会把当天已到点但未提醒的补进铃铛
 * ============================================================ */

const BELL_ICON = (
  <svg fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24">
    <path d="M18 8A6 6 0 006 8c0 7-3 9-3 9h18s-3-2-3-9"></path>
    <path d="M13.73 21a2 2 0 01-3.46 0"></path>
  </svg>
);

const WEEKDAY = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

/* 到点后 1 小时内仍补系统通知；更早的只进铃铛列表，避免一次性炸出旧提醒 */
const NOTIFY_WINDOW_MS = 60 * 60 * 1000;

export default function ReminderCenter({ user, onOpenPlan, onOpenSettings }) {
  const toast = useToast();
  const toastRef = useRef(toast);
  useEffect(() => { toastRef.current = toast; }, [toast]);

  const [prefs, setPrefs] = useState(loadReminderPrefs);
  // 工作模式：只提醒工作/能力类事项，生日与节日不提醒
  const [workOn] = useWorkMode();
  const [open, setOpen] = useState(false);
  const [schedules, setSchedules] = useState([]);
  const [lunarMod, setLunarMod] = useState(null);
  const [tick, setTick] = useState(0);
  const [state, setState] = useState(() => loadReminderState(user?.id));
  const uid = user?.id;

  const dateISO = toISODate(new Date());

  /* 设置面板改动 → 立即生效 */
  useEffect(() => subscribeReminderPrefs(setPrefs), []);

  /* 拉取今日事项；保存/删除后广播触发刷新 */
  const load = useCallback(async () => {
    const d = toISODate(new Date());
    try {
      const r = await API.schedules.list({ from: d, to: d });
      setSchedules(Array.isArray(r?.schedules) ? r.schedules : []);
    } catch { /* 离线 / 未登录：静默，下次重试 */ }
  }, []);

  useEffect(() => { load(); }, [load, uid]);

  /* 切换登录用户：重置当日已读/已触发记录 */
  useEffect(() => { setState(loadReminderState(uid)); }, [uid]);

  /* 事项保存/删除/全局 reload 广播 → 重新拉取（提醒立即同步，不用等定时器） */
  useEffect(() => {
    const unsub = store.subscribe(msg => {
      if (!msg) return;
      if (msg.type === 'schedule_saved' || msg.type === 'schedule_deleted' || msg.type === 'reload') load();
    });
    const onFocus = () => load();
    window.addEventListener('focus', onFocus);
    return () => { unsub(); window.removeEventListener('focus', onFocus); };
  }, [load]);

  /* 农历库按需加载：节日提醒需要，但农历库较大，不能进首屏主包 */
  useEffect(() => {
    let alive = true;
    import('../vendor/lunar.js')
      .then(m => { if (alive) setLunarMod(m.default || m); })
      .catch(() => { /* ignore */ });
    return () => { alive = false; };
  }, []);

  /* 20s 心跳：推进时间、跨天重置 */
  const dateRef = useRef(dateISO);
  useEffect(() => {
    const t = setInterval(() => {
      const d = toISODate(new Date());
      if (dateRef.current !== d) {
        dateRef.current = d;
        const next = { date: d, fired: [], read: [] };
        saveReminderState(uid, next);
        setState(next);
        load();
      }
      setTick(v => v + 1);
    }, 20000);
    return () => clearInterval(t);
  }, [uid, load]);

  const festivals = useMemo(
    () => (lunarMod ? buildFestivalReminders(lunarMod, dateISO) : []),
    [lunarMod, dateISO]
  );

  const items = useMemo(() => {
    if (!prefs.enabled) return [];
    const list = [];
    if (prefs.scheduleOn) {
      const sched = buildScheduleReminders(schedules, dateISO, prefs.leadMin);
      list.push(...(workOn ? sched.filter(x => isWorkVisibleCategory(x.category)) : sched));
    }
    if (prefs.birthdayOn && !workOn) {
      list.push(...buildBirthdayReminders(schedules, dateISO));
      list.push(...festivals);
    }
    return list.sort((a, b) => a.fireAt - b.fireAt);
  }, [schedules, festivals, prefs.enabled, prefs.scheduleOn, prefs.birthdayOn, prefs.leadMin, dateISO, state.date, workOn]);

  /* 到点触发：系统通知（后台/前台都可）+ 页内 toast；免打扰只进铃铛 */
  useEffect(() => {
    if (!prefs.enabled) return;
    const nowMs = Date.now();
    const st = loadReminderState(uid);
    const quiet = isQuietNow(prefs, new Date(nowMs));
    let changed = false;
    for (const it of items) {
      const due = it.fireAt.getTime();
      if (nowMs < due) continue;
      if (nowMs - due > NOTIFY_WINDOW_MS) continue;
      if (st.fired.includes(it.key)) continue;
      st.fired.push(it.key);
      changed = true;
      if (quiet) continue;
      const body = it.type === 'schedule'
        ? `${it.time}${it.endTime ? ` - ${it.endTime}` : ''} 开始`
        : it.type === 'birthday' ? '今天，别忘了送上祝福' : '今天';
      /* 已授权系统通知时只走系统弹窗（避免与页内 toast 重复）；未授权/构造失败退回页内提示 */
      let sent = false;
      if (prefs.systemOn && typeof Notification !== 'undefined' && Notification.permission === 'granted') {
        try {
          new Notification(it.type === 'schedule' ? `即将开始 · ${it.title}` : it.title, {
            body, tag: it.key, silent: false,
          });
          sent = true;
        } catch { /* 部分环境（如未安装的 iOS PWA）禁止构造 Notification */ }
      }
      if (!sent) toastRef.current?.info(it.type === 'schedule' ? `提醒 · ${it.time} ${it.title}` : it.title);
    }
    if (changed) {
      saveReminderState(uid, st);
      setState(st);
    }
  }, [items, prefs, uid, tick]);

  const unread = state.fired.filter(k => !state.read.includes(k)).length;
  const nowMs = Date.now();
  const upcoming = items.filter(i => i.fireAt.getTime() > nowMs);
  const past = items.filter(i => i.fireAt.getTime() <= nowMs).sort((a, b) => b.fireAt - a.fireAt);

  const openDrawer = () => {
    const st = loadReminderState(uid);
    const next = { ...st, read: [...new Set([...st.read, ...st.fired])] };
    saveReminderState(uid, next);
    setState(next);
    setOpen(true);
  };

  useEffect(() => {
    if (!open) return;
    const h = (e) => { if (e.key === 'Escape') setOpen(false); };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [open]);

  const today = new Date();
  const headerDate = `${today.getMonth() + 1}月${today.getDate()}日 · ${WEEKDAY[today.getDay()]}`;

  const renderRow = (it) => {
    const color = it.type === 'schedule' ? (catToModule(Number(it.category))?.color || 'var(--s-main)') : 'var(--m-life)';
    const fired = it.fireAt.getTime() <= nowMs;
    return (
      <button
        key={it.key}
        onClick={() => { setOpen(false); onOpenPlan?.(); }}
        style={{
          display: 'flex', alignItems: 'stretch', gap: '10px', width: '100%',
          padding: '10px 12px', borderRadius: '10px', border: '1px solid var(--ink-100)',
          background: 'var(--surface-card)', cursor: 'pointer', textAlign: 'left',
        }}
      >
        <span style={{ width: '3px', borderRadius: '2px', background: color, flexShrink: 0 }} />
        <span style={{ flex: 1, minWidth: 0 }}>
          <span style={{
            display: 'block', fontSize: '13px', fontWeight: 600, color: 'var(--text-1)',
            overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
          }}>{it.title}</span>
          <span style={{ display: 'block', fontSize: '11px', color: 'var(--text-3)', marginTop: '3px' }}>
            {it.type === 'schedule'
              ? `${it.time}${it.endTime ? ` - ${it.endTime}` : ''}`
              : it.type === 'birthday' ? '生日 · 09:00' : '节日 · 09:00'}
          </span>
        </span>
        <span style={{
          alignSelf: 'center', fontSize: '10.5px', fontWeight: 600, flexShrink: 0,
          padding: '2px 7px', borderRadius: '999px',
          color: fired ? 'var(--text-3)' : 'var(--s-main)',
          background: fired ? 'rgba(120,120,128,0.10)' : 'rgba(120,120,128,0.06)',
        }}>{fired ? '已提醒' : '待提醒'}</span>
      </button>
    );
  };

  return (
    <>
      <span style={{ position: 'relative', display: 'inline-flex' }}>
        <button className="sb-status-btn" title="提醒" onClick={openDrawer}>
          {BELL_ICON}
        </button>
        {unread > 0 && (
          <span style={{
            position: 'absolute', top: '-1px', right: '-1px', minWidth: '14px', height: '14px',
            padding: '0 3px', borderRadius: '999px', background: 'var(--danger)', color: '#fff',
            fontSize: '9px', fontWeight: 700, lineHeight: '14px', textAlign: 'center',
            pointerEvents: 'none',
          }}>{unread > 9 ? '9+' : unread}</span>
        )}
      </span>

      {open && createPortal(
        <div
          onClick={() => setOpen(false)}
          style={{
            position: 'fixed', inset: 0, zIndex: 5000,
            background: 'rgba(0,0,0,0.28)', display: 'flex', justifyContent: 'flex-end',
          }}
        >
          <div
            onClick={e => e.stopPropagation()}
            style={{
              width: '360px', maxWidth: '92vw', height: '100%',
              background: 'var(--surface-card)', boxShadow: '-12px 0 40px rgba(0,0,0,0.18)',
              display: 'flex', flexDirection: 'column', animation: 'reminderIn .18s ease',
            }}
          >
            <style>{`@keyframes reminderIn { from { transform: translateX(24px); opacity: .4; } to { transform: none; opacity: 1; } }`}</style>
            <div style={{
              padding: '16px 18px 10px', display: 'flex', alignItems: 'flex-start',
              justifyContent: 'space-between', gap: '12px', borderBottom: '1px solid var(--ink-100)',
            }}>
              <div>
                <div style={{ fontSize: '15px', fontWeight: 700, color: 'var(--text-1)' }}>提醒</div>
                <div style={{ fontSize: '11.5px', color: 'var(--text-3)', marginTop: '2px' }}>{headerDate}</div>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                <button
                  onClick={() => { setOpen(false); onOpenSettings?.(); }}
                  title="提醒设置"
                  style={{
                    border: 'none', background: 'transparent', cursor: 'pointer',
                    fontSize: '12px', color: 'var(--s-main)', fontWeight: 600, padding: '4px',
                  }}
                >设置</button>
                <button
                  onClick={() => setOpen(false)}
                  aria-label="关闭"
                  style={{
                    width: '26px', height: '26px', borderRadius: '50%', border: 'none',
                    background: 'rgba(120,120,128,0.12)', color: 'var(--text-3)',
                    cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center',
                  }}
                >
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round">
                    <line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" />
                  </svg>
                </button>
              </div>
            </div>

            <div style={{ flex: 1, overflowY: 'auto', padding: '14px 16px', display: 'flex', flexDirection: 'column', gap: '10px' }}>
              {!prefs.enabled ? (
                <div style={{ padding: '28px 8px', textAlign: 'center', fontSize: '12.5px', color: 'var(--text-3)', lineHeight: 1.8 }}>
                  提醒已关闭。<br />
                  <span style={{ color: 'var(--s-main)', fontWeight: 600, cursor: 'pointer' }} onClick={() => { setOpen(false); onOpenSettings?.(); }}>
                    去设置里开启
                  </span>
                </div>
              ) : items.length === 0 ? (
                <div style={{ padding: '28px 8px', textAlign: 'center', fontSize: '12.5px', color: 'var(--text-3)', lineHeight: 1.8 }}>
                  {workOn ? '今天没有需要提醒的工作事项。' : '今天没有需要提醒的事项。'}<br />
                  {workOn ? '工作模式只提醒工作/能力类事项。' : '有开始时间的事项、生日和节日会自动出现在这里。'}
                </div>
              ) : (
                <>
                  {upcoming.length > 0 && (
                    <div style={{ fontSize: '11.5px', fontWeight: 700, color: 'var(--text-3)', padding: '2px 2px 0' }}>待提醒</div>
                  )}
                  {upcoming.map(renderRow)}
                  {past.length > 0 && (
                    <div style={{ fontSize: '11.5px', fontWeight: 700, color: 'var(--text-3)', padding: '8px 2px 0' }}>已提醒</div>
                  )}
                  {past.map(renderRow)}
                </>
              )}
            </div>

            <div style={{
              padding: '10px 16px 14px', borderTop: '1px solid var(--ink-100)',
              fontSize: '10.5px', color: 'var(--text-3)', lineHeight: 1.7,
            }}>
              提醒依赖浏览器运行，关闭浏览器后不会触发；重新打开工作台会补进铃铛。
              {workOn ? ' 工作模式只提醒工作/能力类事项。' : ''}
            </div>
          </div>
        </div>,
        document.body
      )}
    </>
  );
}
