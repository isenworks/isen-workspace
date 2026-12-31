/* ============================================================
   模板模块共享设施
   - 用户维度存储键（每个模板一套记录 / 草稿 / 保存时间）
   - 渠道库（所有模板共用一份，可增删改）
   - 格式化工具与设计令牌
   ============================================================ */

export function curUserId() {
  try {
    const o = JSON.parse(localStorage.getItem('pw_user') || 'null');
    return o?.id ? String(o.id) : 'anon';
  } catch { return 'anon'; }
}

export const recordsKey = (key) => `template_${key}_v1_${curUserId()}`;
export const draftKey = (key) => `template_${key}_draft_${curUserId()}`;
export const lastSavedKey = (key) => `template_${key}_last_saved_${curUserId()}`;
export const CHANNELS_KEY = () => `template_channels_v1_${curUserId()}`;

export const DEFAULT_CHANNELS = ['鲸灵'];

/* 渠道：表单只显示名称（鲸灵），复制时补回「渠道」两个字 */
export function normalizeChannel(s) {
  return String(s || '').replace(/渠道$/, '');
}
export function channelLabel(s) {
  const v = normalizeChannel(s);
  return v ? `${v}渠道` : '';
}

export function readChannels() {
  try {
    const raw = localStorage.getItem(CHANNELS_KEY());
    const arr = raw ? JSON.parse(raw) : [];
    const list = Array.isArray(arr)
      ? arr.map(x => normalizeChannel(typeof x === 'string' ? x : '').trim()).filter(Boolean)
      : [];
    return list.length ? [...new Set(list)] : [...DEFAULT_CHANNELS];
  } catch { return [...DEFAULT_CHANNELS]; }
}

export function writeChannels(list) {
  try { localStorage.setItem(CHANNELS_KEY(), JSON.stringify(list)); } catch { /* ignore */ }
}

/* 金额四舍五入到元（不做百元取整，保证每行都能用计算器复算） */
export function roundYuan(n) {
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.round(n);
}
export function fmtInt(n) {
  const v = Number(n) || 0;
  return v.toLocaleString('zh-CN');
}
export function fmtRate(n) {
  return (Number(n) || 0).toFixed(2);
}
export function dateCN(iso) {
  if (!iso) return '';
  const [y, m, d] = String(iso).split('-').map(Number);
  if (!y || !m || !d) return iso;
  return `${y}年${m}月${d}日`;
}
export function shortDate(iso) {
  if (!iso) return '';
  const [, m, d] = String(iso).split('-').map(Number);
  return m && d ? `${m}月${d}日` : iso;
}

export async function writeClipboard(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch { /* fall through */ }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.top = '-1000px';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch { return false; }
}

/* ---- 设计令牌 ---- */
export const INPUT = {
  width: '100%',
  padding: '8px 11px',
  border: '1px solid var(--ink-200)',
  borderRadius: '9px',
  fontSize: '13.5px',
  color: 'var(--text-1)',
  background: 'var(--surface-card)',
  outline: 'none',
  boxSizing: 'border-box',
};
export const LABEL = {
  display: 'block',
  fontSize: '11px',
  fontWeight: 600,
  color: 'var(--text-muted)',
  marginBottom: '5px',
  letterSpacing: '0.03em',
};
/* 未填：浅品牌底 + 较深虚线（选填靠「选填」标签区分） */
export const EMPTY_REQUIRED = {
  borderStyle: 'dashed',
  borderWidth: '1.5px',
  borderColor: 'rgba(var(--s-rgb),0.55)',
  background: 'rgba(var(--s-rgb),0.045)',
};
/* 已填：极浅灰底（面积信号比 1px 描边更易扫读） */
export const FILLED = {
  background: 'rgba(120,120,128,0.055)',
};
export const BTN_GHOST = {
  padding: '7px 14px',
  borderRadius: '9px',
  fontSize: '12.5px',
  fontWeight: 600,
  background: 'rgba(120,120,128,0.12)',
  color: 'var(--text-1)',
  border: 'none',
  cursor: 'pointer',
  transition: 'all .15s',
};
export const BTN_PRIMARY = {
  padding: '7px 18px',
  borderRadius: '9px',
  fontSize: '12.5px',
  fontWeight: 700,
  background: 'var(--s-main)',
  color: 'var(--surface-card)',
  border: 'none',
  cursor: 'pointer',
  boxShadow: '0 3px 8px rgba(var(--s-rgb),0.25)',
  transition: 'all .15s',
};
export const MINI_BTN = {
  width: '36px',
  height: '36px',
  flexShrink: 0,
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  padding: 0,
  border: '1px solid var(--ink-200)',
  borderRadius: '9px',
  background: 'transparent',
  color: 'var(--text-muted)',
  cursor: 'pointer',
};
