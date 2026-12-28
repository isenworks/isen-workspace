import { toISODate } from './date.js';
import { MAJOR_FESTIVALS } from './festivals.js';

/* ============================================================
 * 提醒（通知）· 偏好设置 + 提醒项计算 + 当日触发去重
 *
 * 产品范围（2026-12 定）：只提醒两类事项
 *   ① 带 start_time 的日程（含重复事项的当次实例）→ 开始前 N 分钟
 *   ② 生日（公历/农历）与重要节日 → 当天 09:00
 * 触达：页内提醒中心（侧边栏铃铛）+ 浏览器系统通知（Notification API）
 * 约束：浏览器完全关闭时无法触发；重新打开工作台会把当天错过的提醒补进铃铛
 * ============================================================ */

const PREFS_KEY = 'reminder_prefs_v1';

export const DEFAULT_REMINDER_PREFS = {
  enabled: true,
  scheduleOn: true,
  leadMin: 15,
  birthdayOn: true,
  systemOn: true,
  quietStart: '23:30',
  quietEnd: '07:00',
};

export const LEAD_OPTIONS = [5, 10, 15, 30];

function readJson(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch { return fallback; }
}

export function loadReminderPrefs() {
  const saved = readJson(PREFS_KEY, null) || {};
  return { ...DEFAULT_REMINDER_PREFS, ...saved };
}

/* 保存并广播（设置面板改动 → 已挂载的提醒中心立即生效，无需刷新） */
export function saveReminderPrefs(patch) {
  const next = { ...loadReminderPrefs(), ...patch };
  try { localStorage.setItem(PREFS_KEY, JSON.stringify(next)); } catch { /* ignore */ }
  try { window.dispatchEvent(new CustomEvent('reminder:prefs', { detail: next })); } catch { /* ignore */ }
  return next;
}

export function subscribeReminderPrefs(cb) {
  const h = (e) => cb(e.detail || loadReminderPrefs());
  window.addEventListener('reminder:prefs', h);
  return () => window.removeEventListener('reminder:prefs', h);
}

function hhmmToMin(t) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(t || ''));
  if (!m) return null;
  const h = Number(m[1]), min = Number(m[2]);
  if (h > 23 || min > 59) return null;
  return h * 60 + min;
}

/* 免打扰时段（支持跨零点，如 23:30–07:00） */
export function isQuietNow(prefs, now = new Date()) {
  const s = hhmmToMin(prefs?.quietStart);
  const e = hhmmToMin(prefs?.quietEnd);
  if (s == null || e == null || s === e) return false;
  const cur = now.getHours() * 60 + now.getMinutes();
  return s < e ? (cur >= s && cur < e) : (cur >= s || cur < e);
}

function dtOf(dateISO, hhmm) {
  if (!dateISO || !hhmm) return null;
  const d = new Date(`${dateISO}T${hhmm}:00`);
  return Number.isNaN(d.getTime()) ? null : d;
}

/* 生日行：每年重复 + 标题含「生日」或以 🎂 开头（与首页「即将到来」同口径） */
export function isBirthdayRow(s) {
  const rule = s?.repeat_rule;
  if (rule !== 'yearly' && rule !== 'lunar-yearly') return false;
  const t = String(s?.title || '');
  return t.includes('生日') || t.startsWith('🎂');
}

/* ① 带开始时间的日程（排除生日行，生日走 09:00 的独立提醒） */
export function buildScheduleReminders(schedules, dateISO, leadMin) {
  const out = [];
  for (const s of schedules || []) {
    if (!s || s.date !== dateISO) continue;
    if (!s.id || !s.start_time || s.is_done) continue;
    if (isBirthdayRow(s)) continue;
    const startAt = dtOf(dateISO, s.start_time);
    if (!startAt) continue;
    const lead = Math.max(0, Number(leadMin) || 0);
    out.push({
      key: `schedule:${s.id}:${dateISO}:${s.start_time}`,
      type: 'schedule',
      id: s.id,
      title: s.title || '未命名事项',
      time: s.start_time,
      endTime: s.end_time || '',
      startAt,
      fireAt: new Date(startAt.getTime() - lead * 60000),
      category: Number(s.category) || 3,
    });
  }
  return out;
}

/* ② 生日：当天 09:00 */
export function buildBirthdayReminders(schedules, dateISO) {
  const out = [];
  const seen = new Set();
  for (const s of schedules || []) {
    if (!s || s.date !== dateISO || !isBirthdayRow(s)) continue;
    const id = s.id != null ? String(s.id) : String(s.title || '');
    if (seen.has(id)) continue;
    seen.add(id);
    const name = String(s.title || '').replace(/^🎂\s*/, '').replace(/\s*生日$/, '').trim() || '生日';
    out.push({
      key: `birthday:${id}:${dateISO}`,
      type: 'birthday',
      id,
      title: `${name}的生日`,
      time: '09:00',
      startAt: dtOf(dateISO, '09:00'),
      fireAt: dtOf(dateISO, '09:00'),
      category: 5,
    });
  }
  return out;
}

/* ② 重要节日（农历库由调用方动态 import 后传入，避免农历库进入首屏主包） */
export function buildFestivalReminders(lunarLib, dateISO) {
  if (!lunarLib) return [];
  const [y, m, d] = String(dateISO || '').split('-').map(Number);
  if (!y || !m || !d) return [];
  let names = [];
  try {
    const solar = lunarLib.Solar.fromYmd(y, m, d);
    names = [...solar.getLunar().getFestivals(), ...solar.getFestivals()]
      .filter(f => MAJOR_FESTIVALS.has(f));
  } catch { return []; }
  return [...new Set(names)].map(name => ({
    key: `festival:${name}:${dateISO}`,
    type: 'festival',
    id: `festival-${name}`,
    title: `今天是${name}`,
    time: '09:00',
    startAt: dtOf(dateISO, '09:00'),
    fireAt: dtOf(dateISO, '09:00'),
    category: 5,
  }));
}

/* ===== 当日已触发/已读记录（localStorage 按用户隔离，跨天自动重置） ===== */
function stateKey(uid) {
  return `reminder_state_${uid != null ? String(uid) : 'anon'}`;
}

export function loadReminderState(uid) {
  const date = toISODate(new Date());
  const st = readJson(stateKey(uid), null);
  if (!st || st.date !== date) return { date, fired: [], read: [] };
  return {
    date,
    fired: Array.isArray(st.fired) ? st.fired : [],
    read: Array.isArray(st.read) ? st.read : [],
  };
}

export function saveReminderState(uid, st) {
  try { localStorage.setItem(stateKey(uid), JSON.stringify(st)); } catch { /* ignore */ }
}
