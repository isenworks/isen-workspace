import { useState, useEffect, useRef } from 'react';
import { useFormSubmit } from '../../utils/formSubmitBus.js';
import { API } from '../../api/client.js';
import { formatDuration, calcDurationMin } from '../../utils/date.js';
import FriendlyTimeInput from '../FriendlyTimeInput.jsx';
import { store } from '../../utils/store.js';
import { cloudPush } from '../../utils/cloudKV.js';
import { useToast } from '../../context/ToastContext.jsx';
import { reloadCategoryMapping } from '../../utils/categoryMapping.js';
import { hexToRgba } from '../../utils/color.js';
import { getModuleColors } from '../../utils/moduleTheme.js';
import { P_META } from '../PTag.jsx';

/* ============================================================
 * 分类管理 · 7 大内置模块 (精力/知力/能力/工作/生活/财务/其他)
 *   - 内置项不可删，可改名；颜色以系统设置的模块色为单一真源
 *   - 支持「+」新增自定义类型（支持删改：文字+颜色）
 *   - 持久化到 localStorage: `schedule_cats_v1` (按用户 id 隔离)
 * ============================================================ */

// 七大内置类型 (v, label)
// category 值约定：  6=精力  7=知力   2=能力   1=工作   5=生活   8=财务   3=其他(原"常规")
// 自定义类别 cat 从 101 起分配，避免与内置重复
// 颜色单一真源：系统设置的模块色（getModuleColors），改设置即全站生效
const CAT_MODULE_KEY = { 6: 'energy', 7: 'cognition', 2: 'ability', 1: 'work', 5: 'life', 8: 'finance' };
const BUILTIN_LABELS = [
  { v: 6, label: '精力' },
  { v: 7, label: '知力' },
  { v: 2, label: '能力' },
  { v: 1, label: '工作' },
  { v: 5, label: '生活' },
  { v: 8, label: '财务' },
  { v: 3, label: '其他' },
];
function builtinCats() {
  let mc = {};
  try { mc = getModuleColors(); } catch {}
  return BUILTIN_LABELS.map(b => ({
    ...b,
    dot: (CAT_MODULE_KEY[b.v] && mc[CAT_MODULE_KEY[b.v]]?.hex) || 'var(--text-muted)',
    builtin: true,
  }));
}

// 重要紧急程度选项（P0 最紧急；NULL=未设置）· 色值与 PTag 同源，选中态与列表标签一致
const PRIORITY_OPTS = [
  { v: 0, label: 'P0', short: '紧急且重要',   color: P_META[0].color, title: 'P0 · 紧急且重要' },
  { v: 1, label: 'P1', short: '重要不紧急',   color: P_META[1].color, title: 'P1 · 重要不紧急' },
  { v: 2, label: 'P2', short: '紧急不重要',   color: P_META[2].color, title: 'P2 · 紧急不重要' },
  { v: 3, label: 'P3', short: '不重要不紧急', color: P_META[3].color, title: 'P3 · 不重要不紧急' },
];

const LS_KEY = 'schedule_cats_v1';
function curUserId() {
  try {
    const raw = localStorage.getItem('pw_user');
    const obj = raw ? JSON.parse(raw) : null;
    return (obj && obj.id) ? String(obj.id) : 'anon';
  } catch { return 'anon'; }
}
// 读取分类列表（内置 7 项 + 用户自定义）；收集箱等模块复用，保证分类体系单一来源
// 内置类型颜色跟随系统设置模块色；schedule_cats_v1 对内置只覆盖 label，自定义类型全量生效
export function readCats() {
  const base = builtinCats();
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (!raw) return base;
    const obj = JSON.parse(raw) || {};
    const saved = obj[curUserId()];
    if (!saved) return base;
    // 合并：内置保留（label 可覆盖，颜色以系统设置为准）+ 自定义追加
    const merged = base.map(b => {
      const ov = saved.find(s => s.v === b.v);
      if (!ov) return { ...b };
      return { ...b, label: ov.label ?? b.label };
    });
    saved.forEach(s => {
      if (s.v >= 100 && !merged.find(m => m.v === s.v)) {
        merged.push({ v: s.v, label: s.label || `自定义 ${s.v}`, dot: s.dot || 'var(--text-muted)', builtin: false });
      }
    });
    return merged;
  } catch {
    return base;
  }
}
function writeCats(list) {
  try {
    const raw = localStorage.getItem(LS_KEY);
    const obj = raw ? JSON.parse(raw) || {} : {};
    obj[curUserId()] = list.map(c => ({ v: c.v, label: c.label, dot: c.dot, builtin: !!c.builtin }));
    const s = JSON.stringify(obj);
    localStorage.setItem(LS_KEY, s);
    cloudPush(LS_KEY, s); // 云端同步：多设备分类配置一致
    reloadCategoryMapping();
    store.broadcast({ type: 'categories_changed' });
  } catch {}
}
function nextCustomCatId(list) {
  let id = 101;
  const occupied = new Set(list.map(c => c.v));
  while (occupied.has(id)) id++;
  return id;
}

function initialCategory(initial) {
  if (initial && initial.category) {
    const c = Number(initial.category);
    if (c === 4) return 3; // 旧数据的"习惯"类型降级为 其他
    return c;
  }
  if (initial?.is_key) {
    const st = initial.start_time;
    if (st) {
      const h = Number(st.split(':')[0]);
      if (h <= 12) return 1;
    }
    return 2;
  }
  return 3;
}

const INPUT_STYLE = {
  width: '100%',
  padding: '8px 12px',
  border: '1px solid var(--ink-200)',
  borderRadius: '9px',
  fontSize: '14px',
  color: 'var(--text-1)',
  background: 'var(--surface-card)',
  outline: 'none',
  transition: 'all .15s',
  boxSizing: 'border-box'
};

const LABEL_STYLE = {
  display: 'block',
  fontSize: '11px',
  fontWeight: '600',
  color: 'var(--text-muted)',
  marginBottom: '5px',
  textTransform: 'uppercase',
  letterSpacing: '0.03em'
};

const WEEK_CN = ['日', '一', '二', '三', '四', '五', '六'];

/* 按本地时区解析 YYYY-MM-DD，避免 new Date('2026-11-14') 被当成 UTC 而错位一天 */
function weekdayOf(v) {
  if (!v) return '';
  const [y, m, d] = String(v).slice(0, 10).split('-').map(Number);
  if (!y || !m || !d) return '';
  return WEEK_CN[new Date(y, m - 1, d).getDay()];
}

/* 星期后缀：紧贴日期值放在输入框内、日历图标左侧；未选日期时不占位 */
function WeekTag({ date }) {
  const w = weekdayOf(date);
  if (!w) return null;
  return <span className="date-week">周{w}</span>;
}

const BTN_GHOST = {
  padding: '6px 14px',
  borderRadius: '9px',
  fontSize: '13px',
  fontWeight: '600',
  background: 'rgba(120,120,128,0.12)',
  color: 'var(--text-1)',
  border: 'none',
  cursor: 'pointer',
  transition: 'all .15s'
};

const BTN_PRIMARY = {
  padding: '6px 14px',
  borderRadius: '9px',
  fontSize: '13px',
  fontWeight: '600',
  background: 'var(--s-main)',
  color: 'var(--surface-card)',
  border: 'none',
  cursor: 'pointer',
  transition: 'all .15s',
  boxShadow: '0 3px 8px rgba(var(--s-rgb),0.25)'
};

const REPEAT_OPTS = [
  { v: 'none',    label: '不重复' },
  { v: 'daily',   label: '每天' },
  { v: 'weekly',  label: '每周' },
  { v: 'monthly', label: '每月' },
  { v: 'yearly',  label: '每年' },
  { v: 'lunar-yearly', label: '农历每年' },
];
const REPEAT_LABEL = Object.fromEntries(REPEAT_OPTS.map(o => [o.v, o.label]));

export default function ScheduleForm({ initial, defaultDate, onSaved, onCancel }) {
  const toast = useToast();
  // isPreset 时：initial.title 只做 placeholder 提示，不预填真实值
  const presetHint = initial?.isPreset && initial?.title ? initial.title : null;
  // 新建默认 00:00；编辑保留原值（原值为空则留空）；目标（is_goal）默认全天 → 留空
  const isGoal = !!initial?.is_goal;
  const initStartTime = initial?.start_time || (initial?.id || isGoal ? '' : '00:00');
  const initEndTime = initial?.end_time || (initial?.id || isGoal ? '' : '00:00');
  const isRecurring = !!initial?.repeat_rule && initial.repeat_rule !== 'none';
  const [form, setForm] = useState(() => {
    const startDate = initial?.date || initial?.start_date || initial?.schedule_date || defaultDate;
    const endDate = initial?.end_date || '';
    return {
      title: initial?.isPreset ? '' : (initial?.title || ''),
      start_date: startDate,
      end_date: endDate && endDate !== startDate ? endDate : '',
      start_time: initStartTime,
      end_time: initEndTime,
      duration_min: initial?.duration_min || '',
      category: initialCategory(initial),
      priority: (initial?.priority != null && Number(initial.priority) >= 0 && Number(initial.priority) <= 3) ? Number(initial.priority) : null,
      is_key: initial?.is_key ? 1 : 0,
      is_goal: isGoal ? 1 : 0,
      is_failed: initial?.is_failed ? 1 : 0,
      repeat_rule: isRecurring ? initial.repeat_rule : 'none',
      // 备注：与列表/目标卡上的「备注」同源，创建时即可填写
      note: initial?.note || '',
    };
  });
  const [cats, setCats] = useState(() => readCats());
  const [catEditorOpen, setCatEditorOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  /* 删除确认弹窗（iOS 风格：需求 2 截图样式 → 与 FocusPanel 同构） */
  const [confirmDialog, setConfirmDialog] = useState(null);

  function set(k, v) { setForm(f => ({ ...f, [k]: v })); }
  function refreshCats() { setCats(readCats()); }

  useEffect(() => {
    const unsub = store.subscribe(msg => {
      if (msg?.type === 'categories_changed') refreshCats();
    });
    return unsub;
  }, []);

  // 当前选中的 cat 一定在 cats 里（旧 cat=6/7/自定义都走持久化读）
  function safeCategory() {
    const c = Number(form.category);
    const found = cats.find(x => x.v === c);
    if (found) return c;
    // 选中的被删除等，兜底选「其他」
    const fallback = cats.find(x => x.v === 3);
    return fallback ? fallback.v : (cats[0]?.v ?? 3);
  }

  // 双向自动计算（无条件重算，不依赖 duration_min 是否缺失）
  // ref 记录"由程序写入"的字段值，避免程序写入再次触发 effect 造成死循环
  // 初始值与 form 初始值对齐：新建的 00:00 默认值不算用户改动，不触发时长自动计算
  const programmaticRef = useRef({ start: initStartTime, end: initEndTime, dur: '' });

  useEffect(() => {
    const start = form.start_time || '';
    const end = form.end_time || '';
    const durVal = form.duration_min;
    const dur = durVal === '' || durVal == null || Number.isNaN(Number(durVal)) ? null : Number(durVal);

    // 判断哪些字段是用户刚刚手动改的（程序写入的字段跳过）
    const startChangedByUser = start !== programmaticRef.current.start;
    const endChangedByUser = end !== programmaticRef.current.end;
    const durChangedByUser = String(durVal ?? '') !== String(programmaticRef.current.dur ?? '');

    let nextStart = start;
    let nextEnd = end;
    let nextDur = durVal;
    let wroteSomething = false;

    // 1) start 或 end 有改动（用户手动） => 无条件重算 duration_min
    if (start && end && (startChangedByUser || endChangedByUser)) {
      const d = calcDurationMin(start, end);
      if (d != null && String(d) !== String(durVal)) {
        nextDur = d;
        wroteSomething = true;
      }
    }

    // 2) start 或 duration 有改动（用户手动），且 end 未被用户手动单独改动 => 无条件重算 end_time
    if (start && dur != null && start && !endChangedByUser && (startChangedByUser || durChangedByUser)) {
      const [sh, sm] = start.split(':').map(Number);
      if (!Number.isNaN(sh) && !Number.isNaN(sm)) {
        const endMin = (sh * 60 + sm + dur) % 1440;
        const eh = String(Math.floor(endMin / 60)).padStart(2, '0');
        const em = String(endMin % 60).padStart(2, '0');
        const newEnd = `${eh}:${em}`;
        if (newEnd !== end) {
          nextEnd = newEnd;
          wroteSomething = true;
        }
      }
    }

    if (wroteSomething) {
      // 记录"即将由程序写入"的值，下次 effect 触发时识别出来避免死循环
      programmaticRef.current = { start: nextStart, end: nextEnd, dur: nextDur };
      if (nextDur !== durVal) setForm(f => ({ ...f, duration_min: nextDur }));
      if (nextEnd !== end) setForm(f => ({ ...f, end_time: nextEnd }));
    } else {
      // 纯用户输入，同步记录基线
      programmaticRef.current = { start, end, dur: durVal };
    }
  }, [form.start_time, form.end_time, form.duration_min]);

  function autoDuration() {
    // 保留旧接口，空实现（useEffect 已经处理）
  }

  // Ctrl+S 优先提交本表单（无表单打开时 Ctrl+S 才走全局同步）
  useFormSubmit(submit);

  async function submit() {
    // isPreset 用户没改的话，用预设提示当 fallback 标题
    const finalTitle = (form.title || presetHint || '').trim();
    if (!finalTitle) return toast.warn('请输入标题');
    if (!form.start_date) return toast.warn('请选择开始日期');
    if (form.start_date && form.end_date && form.end_date < form.start_date) {
      return toast.warn('截止日期不能早于开始日期');
    }
    const cat = Number(safeCategory());
    setBusy(true);
    try {
      // 重复事项编辑语义（iOS「所有事件」）：
      //   保持重复 → 锚点用 master 原始日期，修改应用到整个序列（不因点开某次实例而漂移锚点）
      //   改为不重复 → 落在当前显示的日期上，变成单次事项
      const keepAnchor = isRecurring && form.repeat_rule !== 'none';
      const anchorDate = keepAnchor ? (initial?._anchor_date || initial?.date || form.start_date) : form.start_date;
      const payload = {
        title: finalTitle,
        date: anchorDate,                         // 兼容原字段 date → 作为开始日期
        start_date: form.start_date,              // 新增：开始日期（Supabase 若未建列会走 client.schedules 容错忽略该列）
        end_date: form.end_date || null,          // 新增：可选截止日期
        start_time: form.start_time || null,
        end_time: form.end_time || null,
        duration_min: form.duration_min ? Number(form.duration_min) : null,
        category: cat,
        is_key: (cat === 1 || cat === 2) ? 1 : 0,
        is_goal: form.is_goal ? 1 : 0,
        is_failed: form.is_failed ? 1 : 0,
        priority: form.priority,
        repeat_rule: form.repeat_rule || 'none',
        note: form.note.trim() ? form.note.trim() : null,
      };
      let savedSchedule = null;
      if (initial?.id) {
        const r = await API.schedules.update(initial.id, payload);
        savedSchedule = r?.schedule || { ...payload, id: initial.id, is_done: payload.is_done ?? initial.is_done };
      } else {
        const r = await API.schedules.create(payload);
        savedSchedule = r?.schedule || null;
      }
      store.broadcast({ type: 'schedule_saved', schedule: savedSchedule, action: initial?.id ? 'update' : 'create', category: cat });
      store.broadcast({ type: 'reload' });
      onSaved?.(savedSchedule);
    } catch (e) { toast.error(e.message); }
    setBusy(false);
  }

  async function doDelete() {
    if (!initial?.id) return;
    try {
      await API.schedules.remove(initial.id);
      setConfirmDialog(null);
      store.broadcast({ type: 'schedule_deleted', schedule: { id: initial.id, category: initial.category } });
      store.broadcast({ type: 'reload' });
      onSaved?.();
    } catch (e) { toast.error(e.message); }
  }
  function openDeleteConfirm() {
    if (!initial?.id) return;
    setConfirmDialog({
      title: '删除确认',
      message: `确定删除「${initial.title || '该日程'}」吗？\n删除后移入回收站，可恢复。`,
      danger: true,
      confirmText: '确认删除',
      onConfirm: doDelete,
      onCancel: () => setConfirmDialog(null),
    });
  }

  return (
    <div style={{ position: 'relative', display: 'flex', flexDirection: 'column', gap: '16px' }}>
      <div>
        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '6px' }}>
          <label style={{ ...LABEL_STYLE, display: 'inline', marginBottom: 0 }}>标题</label>
          {isGoal && (
            <span
              style={{
                fontSize: '10px', fontWeight: 700, lineHeight: 1,
                padding: '3px 8px', borderRadius: '999px',
                background: 'rgba(var(--s-rgb),0.10)', color: 'var(--s-main)',
              }}
            >目标</span>
          )}
        </div>
        <input
          className="form-input"
          style={{
            ...INPUT_STYLE,
            border: '1px solid var(--ink-200)',
            fontSize: '14px',
            fontWeight: '500',
            background: 'var(--surface-card)'
          }}
          value={form.title}
          onChange={e => set('title', e.target.value)}
          placeholder={presetHint || ''}
          autoFocus
        />
      </div>

      {/* 备注（可选）：与列表/目标卡上的「备注」同源，创建时即可写补充说明 */}
      <div>
        <label style={LABEL_STYLE}>
          备注
          <span style={{ fontSize: '10px', fontWeight: '500', color: '#aeaeb2', marginLeft: '4px', textTransform: 'none', letterSpacing: 0 }}>可选</span>
        </label>
        <textarea
          className="form-input"
          style={{
            ...INPUT_STYLE,
            minHeight: '54px',
            lineHeight: 1.5,
            paddingTop: '8px',
            paddingBottom: '8px',
            resize: 'vertical',
          }}
          rows={2}
          value={form.note}
          onChange={e => set('note', e.target.value)}
          placeholder="补充说明，例如：用新品样品抽奖形式刺激店主做预热"
          maxLength={500}
        />
      </div>

      {/* 日期 · 开始日期 + 截止日期 */}
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px', marginBottom: '-4px' }}>
        <div>
          <label style={LABEL_STYLE}>开始日期</label>
          <div className="date-field">
            <input
              className="form-input"
              style={{ ...INPUT_STYLE, paddingRight: '66px' }}
              type="date"
              value={form.start_date}
              onChange={e => set('start_date', e.target.value)}
            />
            <WeekTag date={form.start_date} />
          </div>
        </div>
        <div>
          <label style={LABEL_STYLE}>
            截止日期
            <span style={{ fontSize: '10px', fontWeight: '500', color: '#aeaeb2', marginLeft: '4px' }}>可选</span>
          </label>
          <div className="date-field">
            <input
              className="form-input"
              style={{ ...INPUT_STYLE, paddingRight: '66px' }}
              type="date"
              value={form.end_date}
              onChange={e => set('end_date', e.target.value)}
              placeholder="不设截止"
            />
            <WeekTag date={form.end_date} />
            {form.end_date && (
              <button
                type="button"
                onClick={() => set('end_date', '')}
                title="清除截止日期"
                style={{
                  position: 'absolute', right: '8px', top: '50%', transform: 'translateY(-50%)',
                  width: '20px', height: '20px', borderRadius: '999px', border: 'none',
                  background: 'rgba(120,120,128,0.16)', color: 'var(--text-muted)',
                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                  cursor: 'pointer', fontSize: '12px', lineHeight: '1'
                }}
                aria-label="清除截止日期"
              >×</button>
            )}
          </div>
        </div>
      </div>

      {/* 时间 · 开始 + 结束 + 时长（比例三列：时间输入带钟表按钮需更宽，时长为纯数字输入天然窄） */}
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 0.85fr', gap: '10px' }}>
        <div>
          <label style={LABEL_STYLE}>开始时间</label>
          <FriendlyTimeInput
            value={form.start_time}
            onChange={v => set('start_time', v)}
            placeholder="几点开始？"
          />
        </div>
        <div>
          <label style={LABEL_STYLE}>结束时间</label>
          <FriendlyTimeInput
            value={form.end_time}
            onChange={v => set('end_time', v)}
            placeholder="几点结束？"
          />
        </div>
        <div>
          <label style={{ ...LABEL_STYLE, display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: '4px' }}>
            <span style={{ flexShrink: 0 }}>时长（分）</span>
            {form.duration_min ? (
              <span style={{ fontSize: '10px', fontWeight: '500', color: '#aeaeb2', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                {formatDuration(Number(form.duration_min))}
              </span>
            ) : null}
          </label>
          <input
            className="form-input"
            style={INPUT_STYLE}
            type="number"
            value={form.duration_min}
            onChange={e => set('duration_min', e.target.value)}
            placeholder="可留空"
          />
        </div>
      </div>

      {/* 重复 · iOS segmented 风格五选一 */}
      <div>
        <label style={LABEL_STYLE}>重复</label>
        <div style={{ display: 'flex', gap: '6px' }}>
          {REPEAT_OPTS.map(o => {
            const on = (form.repeat_rule || 'none') === o.v;
            return (
              <button
                key={o.v}
                type="button"
                onClick={() => set('repeat_rule', o.v)}
                style={{
                  flex: 1,
                  padding: '7px 0',
                  borderRadius: '9px',
                  fontSize: '12.5px',
                  fontWeight: '600',
                  border: 'none',
                  cursor: 'pointer',
                  transition: 'all .15s',
                  background: on ? 'var(--s-main)' : 'rgba(120,120,128,0.12)',
                  color: on ? 'var(--surface-card)' : 'var(--text-1)',
                  boxShadow: on ? '0 2px 6px rgba(var(--s-rgb),0.3)' : 'none'
                }}
              >{o.label}</button>
            );
          })}
        </div>
        {isRecurring && (
          <div style={{
            fontSize: '11px', color: 'var(--text-muted)', marginTop: '7px',
            display: 'flex', alignItems: 'center', gap: '4px'
          }}>
            <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0 }}>
              <polyline points="23 4 23 10 17 10"></polyline>
              <path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"></path>
            </svg>
            此事项{REPEAT_LABEL[initial.repeat_rule] || '按规则'}重复{initial.repeat_rule === 'lunar-yearly' ? '（按农历日期对齐，闰年自动对应）' : ''}，修改与删除将应用到所有日期
          </div>
        )}
      </div>

      {/* 类型（左·紧凑 chip 流式）+ 重要紧急（右·P0-P3）同一行 */}
      <CategoryPicker
        cats={cats}
        value={safeCategory()}
        onSelect={(v) => set('category', v)}
        onManage={() => setCatEditorOpen(true)}
        priority={form.priority}
        onPriority={(v) => set('priority', v)}
      />

      {catEditorOpen && (
        <CategoryEditor
          cats={cats}
          onClose={() => setCatEditorOpen(false)}
          onChange={(next, newDefault) => {
            setCats(next);
            writeCats(next);
            if (newDefault != null) set('category', newDefault);
          }}
        />
      )}

      <div style={{ display: 'flex', justifyContent: 'space-between', gap: '8px', paddingTop: '8px' }}>
        <div>
          {initial?.id && (
            <button
              onClick={openDeleteConfirm}
              style={{
                ...BTN_GHOST,
                color: 'var(--danger)',
                background: 'rgba(255,59,48,0.08)'
              }}
            >删除</button>
          )}
        </div>
        <div style={{ display: 'flex', gap: '8px' }}>
          <button onClick={onCancel} style={BTN_GHOST}>取消</button>
          <button
            onClick={submit}
            disabled={busy}
            style={{
              ...BTN_PRIMARY,
              opacity: busy ? 0.5 : 1,
              cursor: busy ? 'not-allowed' : 'pointer'
            }}
          >
            {busy ? '保存中...' : '保存'}
          </button>
        </div>
      </div>

      {/* ===== iOS 风格删除确认弹窗（与 FocusPanel 同构） ===== */}
      {confirmDialog && (
        <div
          style={{
            position: 'fixed', inset: 0, zIndex: 'var(--z-modal)',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            background: 'rgba(28,28,30,0.40)',
            backdropFilter: 'blur(4px) saturate(180%)',
          }}
          onClick={confirmDialog.onCancel}
          role="dialog"
          aria-modal="true"
        >
          <div
            style={{
              width: 360, background: 'var(--surface-card)', borderRadius: '16px', overflow: 'hidden',
              boxShadow: '0 20px 60px rgba(0,0,0,0.22), 0 4px 14px rgba(0,0,0,0.10)',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ padding: '20px 20px 18px', textAlign: 'center' }}>
              <h3 style={{ fontSize: '17px', fontWeight: 700, color: 'var(--text-1)', letterSpacing: '-0.01em', margin: 0 }}>
                {confirmDialog.title}
              </h3>
              <p style={{
                whiteSpace: 'pre-line', marginTop: '6px', marginBottom: 0,
                fontSize: '13px', lineHeight: 1.55, color: 'var(--text-muted)',
              }}>{confirmDialog.message}</p>
            </div>
            <div style={{ display: 'flex', borderTop: '0.5px solid rgba(60,60,67,0.18)' }}>
              <button
                onClick={confirmDialog.onCancel}
                style={{
                  flex: 1, padding: '14px 0', fontSize: '15px', fontWeight: 600,
                  color: 'var(--s-main)', background: 'transparent',
                  border: 'none', borderRight: '0.5px solid rgba(60,60,67,0.18)',
                  cursor: 'pointer', transition: 'background .15s',
                }}
                onMouseEnter={(e) => { e.currentTarget.style.background = 'rgba(0,0,0,0.035)'; }}
                onMouseLeave={(e) => { e.currentTarget.style.background = 'transparent'; }}
              >取消</button>
              <button
                onClick={confirmDialog.onConfirm}
                style={{
                  flex: 1, padding: '14px 0', fontSize: '15px',
                  fontWeight: confirmDialog.danger ? 700 : 600,
                  color: confirmDialog.danger ? 'var(--danger)' : 'var(--s-main)',
                  background: 'transparent', border: 'none', cursor: 'pointer',
                  transition: 'background .15s',
                }}
                onMouseEnter={(e) => {
                  e.currentTarget.style.background = confirmDialog.danger
                    ? 'rgba(255,59,48,0.06)' : 'rgba(var(--s-rgb),0.06)';
                }}
                onMouseLeave={(e) => { e.currentTarget.style.background = 'transparent'; }}
              >{confirmDialog.confirmText || '确认'}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/* ============================================================
 * CategoryPicker · 2×3 九宫格 · 右下格为"管理"按钮
 *   - 不足 6 项时，最后一格是「+ 管理」
 *   - ≥6 项时，右下格使用紧凑的「管理」胶囊按钮浮在右上角
 * ============================================================ */

function PickerCell({ c, active, onClick, onEdit }) {
  return (
    <div style={{ position: 'relative' }}>
      <button
        type="button"
        onClick={onClick}
        style={{
          width: '100%',
          padding: '7px 0',
          borderRadius: '9px',
          fontSize: '12.5px',
          fontWeight: active ? '700' : '600',
          background: active ? c.dot : 'var(--surface-card)',
          color: active ? 'var(--surface-card)' : '#636366',
          border: active ? 'none' : '1px solid var(--ink-200)',
          boxShadow: active ? `0 2px 6px ${hexToRgba(c.dot, 0.3)}` : 'none',
          cursor: 'pointer',
          transition: 'all .15s',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          gap: '5px',
          whiteSpace: 'nowrap',
          position: 'relative',
        }}
        title={c.label}
      >
        <span style={{
          display: 'inline-block',
          width: '7px', height: '7px',
          borderRadius: '2px',
          background: active ? 'rgba(255,255,255,0.95)' : 'var(--ink-300)',
          flexShrink: 0
        }}></span>
        <span className="truncate">{c.label}</span>
      </button>
      {/* 编辑画笔（hover 显示，移动端始终有触点） */}
      <button
        type="button"
        onClick={onEdit}
        title={`编辑「${c.label}」`}
        style={{
          position: 'absolute', top: '4px', right: '4px',
          width: '18px', height: '18px',
          borderRadius: '999px', border: 'none',
          background: 'rgba(0,0,0,0.04)', color: 'var(--text-muted)',
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          cursor: 'pointer', fontSize: '10px', lineHeight: '1',
          opacity: 0, transition: 'opacity .15s',
        }}
        className="cat-pencil-btn"
      >✎</button>
      <style>{`
        .cat-pencil-btn:hover { background: rgba(var(--s-rgb),0.10); color: var(--s-main); }
        div:hover > .cat-pencil-btn, button:hover + .cat-pencil-btn { opacity: 1; }
        @media (hover: none) { .cat-pencil-btn { opacity: 1; } }
      `}</style>
    </div>
  );
}

function CategoryPicker({ cats, value, onSelect, onManage, priority, onPriority }) {
  // 上：类型（标题+管理按钮，方块同重复规格，一行 3 个）；下：重要紧急（标题同款对齐，一行 2 个）
  const cells = [...cats];
  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '5px' }}>
        <label style={{ ...LABEL_STYLE, marginBottom: 0 }}>类型</label>
        <button
          type="button"
          onClick={onManage}
          style={{
            fontSize: '11px', fontWeight: '500', color: 'var(--s-main)',
            background: 'rgba(var(--s-rgb),0.08)',
            padding: '3px 10px', borderRadius: '999px',
            border: 'none', cursor: 'pointer'
          }}
        >管理类型</button>
      </div>
      {/* 类型方块 · 与重复选项同规格，一行 3 个 */}
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '6px' }}>
        {cells.map(c => (
          <PickerCell
            key={c.v}
            c={c}
            active={value === c.v}
            onClick={() => onSelect(c.v)}
            onEdit={(e) => { if (e && e.stopPropagation) e.stopPropagation(); onManage(); }}
          />
        ))}
      </div>

      {/* 重要紧急 · 只保留 P0-P3 短标（语义见 hover title），一行 4 个等分 */}
      <div style={{ marginTop: '10px' }}>
        <label style={{ ...LABEL_STYLE, marginBottom: '5px' }}>重要紧急</label>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '6px' }}>
          {PRIORITY_OPTS.map(po => {
            const on = priority === po.v;
            return (
              <button
                key={po.v}
                type="button"
                onClick={() => onPriority(on ? null : po.v)}
                title={po.title}
                style={{
                  padding: '8px 0',
                  borderRadius: '9px',
                  fontSize: '12.5px',
                  fontWeight: '600',
                  background: on ? po.color : 'var(--surface-card)',
                  color: on ? 'var(--surface-card)' : '#636366',
                  border: on ? 'none' : '1px solid var(--ink-200)',
                  boxShadow: on ? `0 2px 6px ${hexToRgba(po.color, 0.3)}` : 'none',
                  cursor: 'pointer',
                  transition: 'all .15s',
                  whiteSpace: 'nowrap',
                }}
              >{po.label}</button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

/* ============================================================
 * CategoryEditor · 类型增删改（文字 + 颜色）
 * ============================================================ */

const COLOR_SWATCHES = [
  '#FF3B30', '#FF9500', '#FFCC00', '#34C759', '#00C7BE',
  '#007AFF', '#5E5CE6', '#AF52DE', '#FF2D55', '#8E8E93',
  '#A2845E', '#78350F', '#06B6D4', '#22C55E', '#F97316',
  '#6366F1', '#DB2777', '#111827',
];

function CategoryEditor({ cats, onClose, onChange }) {
  const [list, setList] = useState(() => cats.map(c => ({ ...c })));
  const [focusIdx, setFocusIdx] = useState(-1);
  /* iOS 风格删除确认弹窗（与 FocusPanel / AnnualPlan 同构：需求 2 截图样式） */
  const [confirmDialog, setConfirmDialog] = useState(null);

  function patch(idx, diff) {
    setList(prev => prev.map((it, i) => i === idx ? { ...it, ...diff } : it));
  }
  function remove(idx) {
    const item = list[idx];
    if (!item || item.builtin) return;
    // 替换原生 confirm → iOS Alert（双按钮横排：取消 / 删除·红）
    setConfirmDialog({
      title: '删除类型',
      message: `确定删除「${item.label}」吗？\n原有日程将统一降级为「其他」。`,
      danger: true,
      confirmText: '删除',
      onConfirm: () => {
        setConfirmDialog(null);
        const next = list.filter((_, i) => i !== idx);
        onChange(next, 3);
      },
      onCancel: () => setConfirmDialog(null),
    });
  }
  function add() {
    const v = nextCustomCatId(list);
    const next = [
      ...list,
      { v, label: '新类型', dot: 'var(--s-main)', builtin: false },
    ];
    setList(next);
    setFocusIdx(next.length - 1);
    // 立刻写入，保持一致
    onChange(next, v);
  }
  function save() {
    // label 去空
    const sanitized = list.map(c => ({
      ...c,
      label: typeof c.label === 'string' ? (c.label.trim() || `类型 ${c.v}`) : c.label,
    }));
    onChange(sanitized, null);
    onClose();
  }

  return (
    // 内嵌覆盖式：外层 Modal/glass-card 的 body 容器 padding 为 px-6 py-4 = 24px / 16px
    // 因此用 negative inset 精确贴到外层容器 18px 倒角内缘，不再叠一层独立 Modal 遮罩 → 消除"双重外框"
    <div
      style={{
        position: 'absolute',
        top: '-16px',
        left: '-24px',
        right: '-24px',
        bottom: '-16px',
        zIndex: 50,
        background: 'rgba(242,242,247,0.94)',
        WebkitBackdropFilter: 'blur(20px) saturate(180%)',
        backdropFilter: 'blur(20px) saturate(180%)',
        borderRadius: '0 0 18px 18px',  // 顶部贴合外 Modal 的标题分隔线，只保留底部 18px 圆角与容器边缘一致
        padding: '20px 24px 20px',
        display: 'flex', flexDirection: 'column', gap: '14px',
        boxSizing: 'border-box',
        overflow: 'hidden',
        // 外 Modal 主体用了 overflow-y:auto，内嵌覆盖层需要允许内部自己滚动
        maxHeight: 'calc(90vh - 60px)', // 约等于外 Modal max-h-[90vh] 再扣除标题栏 ~60px
      }}
      onClick={onClose}
    >
      <div
        onClick={e => e.stopPropagation()}
        style={{
          display: 'flex', alignItems: 'center', justifyContent: 'space-between',
        }}
      >
        <div style={{ fontSize: '16px', fontWeight: '700', color: 'var(--text-1)' }}>类型管理</div>
        <button
          type="button"
          onClick={onClose}
          aria-label="关闭类型管理"
          style={{
            width: '28px', height: '28px', borderRadius: '999px',
            border: 'none', background: 'rgba(120,120,128,0.16)',
            color: '#636366', cursor: 'pointer',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            fontSize: '14px'
          }}
        >×</button>
      </div>
      <div style={{ fontSize: '12px', color: '#636366', marginTop: '-6px', lineHeight: '1.55' }}>
        支持修改类型名称和颜色；内置 6 大类（精力/知力/能力/工作/生活/其他）不可删除，以保持年度规划 · 日历联动。
      </div>

      <div style={{
        display: 'flex', flexDirection: 'column', gap: '10px',
        overflowY: 'auto', paddingRight: '2px',
      }}>
        {list.map((c, i) => {
          const focused = focusIdx === i;
          return (
            <div
              key={c.v}
              style={{
                background: 'var(--surface-card)',
                borderRadius: '12px',
                padding: '10px 12px',
                border: focused
                  ? `1.5px solid ${c.dot || 'var(--s-main)'}`
                  : '1px solid rgba(60,60,67,0.10)',
                boxShadow: focused
                  ? `0 0 0 3px ${hexToRgba(c.dot || 'var(--s-main)', 0.14)}`
                  : 'none',
                display: 'flex', alignItems: 'center', gap: '10px',
                transition: 'all .15s',
              }}
              onClick={() => setFocusIdx(i)}
            >
              {/* 色块选择器 */}
              <div style={{ position: 'relative' }}>
                <button
                  type="button"
                  title="点击换色"
                  style={{
                    width: '30px', height: '30px', borderRadius: '9px',
                    background: c.dot,
                    border: `1px solid ${hexToRgba(c.dot, 0.35)}`,
                    boxShadow: `inset 0 0 0 1px rgba(255,255,255,0.6), 0 2px 6px ${hexToRgba(c.dot, 0.22)}`,
                    cursor: 'pointer', padding: 0,
                    flexShrink: 0,
                  }}
                  onClick={(e) => { e.stopPropagation(); setFocusIdx(i); }}
                />
                {focused && (
                  <div
                    onClick={e => e.stopPropagation()}
                    style={{
                      position: 'absolute', top: '36px', left: 0, zIndex: 10,
                      width: '252px', padding: '10px',
                      background: 'var(--surface-card)', borderRadius: '12px',
                      border: '1px solid rgba(60,60,67,0.10)',
                      boxShadow: '0 10px 28px rgba(0,0,0,0.14)',
                      display: 'grid', gridTemplateColumns: 'repeat(6, 1fr)', gap: '7px'
                    }}
                  >
                    {COLOR_SWATCHES.map(col => (
                      <button
                        key={col}
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          patch(i, { dot: col });
                        }}
                        title={col}
                        style={{
                          width: '30px', height: '30px', borderRadius: '8px',
                          background: col, cursor: 'pointer',
                          border: c.dot === col
                            ? `2px solid var(--s-main)`
                            : `1px solid ${hexToRgba(col, 0.3)}`,
                          padding: 0,
                          boxShadow: c.dot === col ? '0 0 0 2px rgba(var(--s-rgb),0.15)' : 'none',
                        }}
                      />
                    ))}
                    <label style={{
                      gridColumn: '1 / -1', marginTop: '2px',
                      display: 'flex', alignItems: 'center', gap: '8px',
                      fontSize: '11px', color: 'var(--text-muted)',
                    }}>
                      <span>自定义</span>
                      <input
                        type="color"
                        value={c.dot}
                        onChange={e => patch(i, { dot: e.target.value })}
                        style={{
                          width: '30px', height: '30px', border: 'none',
                          borderRadius: '8px', padding: 0, cursor: 'pointer', background: 'none'
                        }}
                      />
                      <span style={{ marginLeft: 'auto', color: 'var(--text-muted)' }}>{c.dot}</span>
                    </label>
                  </div>
                )}
              </div>

              {/* 名称输入 */}
              <input
                value={c.label}
                onChange={e => patch(i, { label: e.target.value })}
                onClick={e => e.stopPropagation()}
                onFocus={() => setFocusIdx(i)}
                placeholder="类型名称"
                style={{
                  flex: 1, minWidth: 0,
                  padding: '8px 12px',
                  border: 'none', background: 'rgba(120,120,128,0.08)',
                  borderRadius: '9px',
                  fontSize: '14px', fontWeight: '500', color: 'var(--text-1)',
                  outline: 'none',
                }}
              />

              {/* 内置/自定义 标签 */}
              <span style={{
                fontSize: '10px', fontWeight: '700',
                padding: '4px 10px', borderRadius: '999px',
                background: c.builtin ? 'rgba(var(--s-rgb),0.11)' : 'rgba(142,142,147,0.14)',
                color: c.builtin ? 'var(--s-main)' : '#636366',
                whiteSpace: 'nowrap', flexShrink: 0,
              }}>
                {c.builtin ? '内置' : '自定义'}
              </span>

              {/* 删除（仅自定义） */}
              <button
                type="button"
                onClick={(e) => { e.stopPropagation(); remove(i); }}
                disabled={c.builtin}
                title={c.builtin ? '内置类型不可删除' : '删除'}
                style={{
                  width: '28px', height: '28px', borderRadius: '999px',
                  border: 'none', cursor: c.builtin ? 'not-allowed' : 'pointer',
                  background: c.builtin ? 'rgba(142,142,147,0.08)' : 'rgba(255,59,48,0.09)',
                  color: c.builtin ? 'var(--ink-300)' : 'var(--danger)',
                  fontSize: '14px', lineHeight: '1', flexShrink: 0,
                  opacity: c.builtin ? 0.55 : 1,
                }}
                aria-label="删除该类型"
              >×</button>
            </div>
          );
        })}
      </div>

      <div style={{
        display: 'flex', gap: '10px', justifyContent: 'space-between',
        alignItems: 'center', paddingTop: '2px', flexShrink: 0,
      }}>
        <button
          type="button"
          onClick={add}
          style={{
            padding: '8px 16px', borderRadius: '9px',
            background: 'rgba(var(--s-rgb),0.10)',
            color: 'var(--s-main)', border: 'none', cursor: 'pointer',
            fontSize: '13px', fontWeight: '600',
          }}
        >+ 新增类型</button>
        <div style={{ display: 'flex', gap: '8px' }}>
          <button type="button" onClick={onClose} style={BTN_GHOST}>取消</button>
          <button type="button" onClick={save} style={BTN_PRIMARY}>保存</button>
        </div>
      </div>

      {/* ===== iOS 风格类型删除确认弹窗（需求 2：与截图样式完全一致） ===== */}
      {confirmDialog && (
        <div
          style={{
            position: 'fixed', inset: 0, zIndex: 'var(--z-modal)',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            background: 'rgba(28,28,30,0.40)',
            backdropFilter: 'blur(4px) saturate(180%)',
          }}
          onClick={confirmDialog.onCancel}
          role="dialog"
          aria-modal="true"
        >
          <div
            style={{
              width: 360, background: 'var(--surface-card)', borderRadius: '16px', overflow: 'hidden',
              boxShadow: '0 20px 60px rgba(0,0,0,0.22), 0 4px 14px rgba(0,0,0,0.10)',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ padding: '20px 20px 18px', textAlign: 'center' }}>
              <h3 style={{ fontSize: '17px', fontWeight: 700, color: 'var(--text-1)', letterSpacing: '-0.01em', margin: 0 }}>
                {confirmDialog.title}
              </h3>
              <p style={{
                whiteSpace: 'pre-line', marginTop: '6px', marginBottom: 0,
                fontSize: '13px', lineHeight: 1.55, color: 'var(--text-muted)',
              }}>{confirmDialog.message}</p>
            </div>
            <div style={{ display: 'flex', borderTop: '0.5px solid rgba(60,60,67,0.18)' }}>
              <button
                onClick={confirmDialog.onCancel}
                style={{
                  flex: 1, padding: '14px 0', fontSize: '15px', fontWeight: 600,
                  color: 'var(--s-main)', background: 'transparent',
                  border: 'none', borderRight: '0.5px solid rgba(60,60,67,0.18)',
                  cursor: 'pointer', transition: 'background .15s',
                }}
                onMouseEnter={(e) => { e.currentTarget.style.background = 'rgba(0,0,0,0.035)'; }}
                onMouseLeave={(e) => { e.currentTarget.style.background = 'transparent'; }}
              >取消</button>
              <button
                onClick={confirmDialog.onConfirm}
                style={{
                  flex: 1, padding: '14px 0', fontSize: '15px',
                  fontWeight: confirmDialog.danger ? 700 : 600,
                  color: confirmDialog.danger ? 'var(--danger)' : 'var(--s-main)',
                  background: 'transparent', border: 'none', cursor: 'pointer',
                  transition: 'background .15s',
                }}
                onMouseEnter={(e) => {
                  e.currentTarget.style.background = confirmDialog.danger
                    ? 'rgba(255,59,48,0.06)' : 'rgba(var(--s-rgb),0.06)';
                }}
                onMouseLeave={(e) => { e.currentTarget.style.background = 'transparent'; }}
              >{confirmDialog.confirmText || '确认'}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
