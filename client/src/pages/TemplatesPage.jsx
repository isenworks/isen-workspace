import { useState, useEffect, useMemo, useRef } from 'react';
import { useToast } from '../context/ToastContext.jsx';
import Modal from '../components/Modal.jsx';
import { cloudPush, cloudPull } from '../utils/cloudKV.js';

/* ============================================================
   模板 · 活动申请（P0 + P1）
   - 固定文案 + 可变字段（渠道/日期/资源位/目标/费率/说明）
   - 金额强制 = 活动目标 × 费率（四舍五入到元），费用预估与费比自动推导
   - 保存历史（本地 + cloudKV 镜像），支持载入、复用为新申请、文本预览
   - 复制：严格按申请单纯文本格式输出
   ============================================================ */

const TEMPLATE = { key: 'activity', name: '活动申请', desc: '营销活动专项预算申请' };

/* 费用明细：项目名与「作用」为固定文案，仅费率可填 */
const ITEMS = [
  { key: 'fixed',  name: '固定坑位费', purpose: '锁定资源位，保障活动基础流量' },
  { key: 'rebate', name: '满返激励',   purpose: '小B端卖货激励' },
  { key: 'coupon', name: '满减优惠券', purpose: '拉升C端转化和客单价' },
  { key: 'gift',   name: '满赠活动',   purpose: '拉升C端客单价，冲首日峰值' },
  { key: 'sample', name: '种草样品',   purpose: '给种草官小B寄样种草，回传卖货素材' },
];

const DEFAULT_CHANNELS = ['鲸灵'];
const SLOT_OPTIONS = ['超一', '超二', '超三', '超四', '超五'];

/* 渠道：表单只显示名称（鲸灵），复制时补回「渠道」两个字 */
function normalizeChannel(s) {
  return String(s || '').replace(/渠道$/, '');
}
function channelLabel(s) {
  const v = normalizeChannel(s);
  return v ? `${v}渠道` : '';
}

/* 资源位在表单里只显示「超一~超五」，复制时再补回「资源位」三个字 */
function normalizeSlot(s) {
  return String(s || '').replace(/资源位$/, '');
}
function slotLabel(s) {
  const v = normalizeSlot(s);
  return v ? `${v}资源位` : '';
}

function curUserId() {
  try {
    const o = JSON.parse(localStorage.getItem('pw_user') || 'null');
    return o?.id ? String(o.id) : 'anon';
  } catch { return 'anon'; }
}
const RECORDS_KEY = () => `template_activity_v1_${curUserId()}`;
const CHANNELS_KEY = () => `template_channels_v1_${curUserId()}`;
const DRAFT_KEY = () => `template_activity_draft_${curUserId()}`;
const LAST_SAVED_KEY = () => `template_activity_last_saved_${curUserId()}`;

function readChannels() {
  try {
    const raw = localStorage.getItem(CHANNELS_KEY());
    const arr = raw ? JSON.parse(raw) : [];
    const list = Array.isArray(arr)
      ? arr.map(x => normalizeChannel(typeof x === 'string' ? x : '').trim()).filter(Boolean)
      : [];
    return list.length ? [...new Set(list)] : [...DEFAULT_CHANNELS];
  } catch { return [...DEFAULT_CHANNELS]; }
}

function readRecords() {
  try {
    const raw = localStorage.getItem(RECORDS_KEY());
    const arr = raw ? JSON.parse(raw) : [];
    return Array.isArray(arr) ? arr : [];
  } catch { return []; }
}
function readLastSaved() {
  try { return Number(localStorage.getItem(LAST_SAVED_KEY())) || 0; } catch { return 0; }
}

function emptyForm() {
  return {
    title: '',
    channel: '',
    date: '',
    slot: '',
    target: '',
    rates: Object.fromEntries(ITEMS.map(it => [it.key, ''])),
    reason: '',
    note: '',
  };
}

/* 兼容旧数据：历史记录里 note 可能是字符串，也可能是 {ratio,commission,goods} */
function noteOf(rec) {
  if (rec && typeof rec.note === 'string') return rec.note;
  const n = rec?.notes || {};
  return [n.ratio, n.commission, n.goods].filter(x => x && String(x).trim()).join('\n');
}

/* 金额四舍五入到元（不做百元取整，保证每行都能用计算器复算） */
function roundYuan(n) {
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.round(n);
}
function fmtInt(n) {
  const v = Number(n) || 0;
  return v.toLocaleString('zh-CN');
}
function fmtRate(n) {
  return (Number(n) || 0).toFixed(2);
}
function dateCN(iso) {
  if (!iso) return '';
  const [y, m, d] = String(iso).split('-').map(Number);
  if (!y || !m || !d) return iso;
  return `${y}年${m}月${d}日`;
}
function shortDate(iso) {
  if (!iso) return '';
  const [, m, d] = String(iso).split('-').map(Number);
  return m && d ? `${m}月${d}日` : iso;
}

/* 金额推导：目标（万元）× 费率（四舍五入到元） */
function computeAmounts(targetWan, rates) {
  const t = (Number(targetWan) || 0) * 10000;
  const out = {};
  for (const it of ITEMS) {
    out[it.key] = roundYuan(t * (Number(rates?.[it.key]) || 0) / 100);
  }
  const total = ITEMS.reduce((s, it) => s + out[it.key], 0);
  const ratio = t > 0 ? (total / t) * 100 : 0;
  return { amounts: out, total, ratio };
}

/* 活动目标统一按「万元」记录；旧记录存的是元，读入时自动换算 */
function targetWanOf(rec) {
  const n = Number(rec?.target) || 0;
  if (!n) return '';
  return String(rec?.tUnit === 'wan' ? n : n / 10000);
}

/* 生成申请单纯文本（格式固定；选填项为空时整段省略） */
function buildText(rec) {
  const wan = targetWanOf(rec);
  const { amounts, total, ratio } = computeAmounts(wan, rec.rates);
  const lines = [
    '一、基础信息',
    `1、${channelLabel(rec.channel)} ${dateCN(rec.date)} ${slotLabel(rec.slot)}`,
    `2、活动目标：${wan ? `${Number(wan)}万` : 0}，费用预估：${total}，费比：${ratio.toFixed(2)}%`,
  ];
  if (String(rec.reason || '').trim()) lines.push(`3、申请事由：${String(rec.reason).trim()}`);
  lines.push(
    '',
    '二、费用明细',
    ...ITEMS.map((it, i) =>
      `${i + 1}、${it.name}：${fmtRate(rec.rates?.[it.key])}%，预估金额：${amounts[it.key]}，作用：${it.purpose}`
    )
  );
  const note = noteOf(rec).trim();
  if (note) lines.push('', '三、补充说明', note);
  return lines.join('\n');
}

async function writeClipboard(text) {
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

const INPUT = {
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
const LABEL = {
  display: 'block',
  fontSize: '11px',
  fontWeight: 600,
  color: 'var(--text-muted)',
  marginBottom: '5px',
  letterSpacing: '0.03em',
};
/* 未填状态：统一浅品牌底 + 较深虚线（选填靠「选填」标签区分） */
const EMPTY_REQUIRED = {
  borderStyle: 'dashed',
  borderWidth: '1.5px',
  borderColor: 'rgba(var(--s-rgb),0.55)',
  background: 'rgba(var(--s-rgb),0.045)',
};
/* 已填状态：极浅灰底（面积信号比 1px 描边更易扫读），与未填的浅蓝底形成两种状态 */
const FILLED = {
  background: 'rgba(120,120,128,0.055)',
};
const BTN_GHOST = {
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
const BTN_PRIMARY = {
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
const MINI_BTN = {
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

function CheckMark() {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" style={{ color: 'var(--s-main)' }}>
      <path d="M20 6L9 17l-5-5" />
    </svg>
  );
}

function SectionTitle({ index, children, right }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 8, margin: '0 0 12px' }}>
      <span style={{
        width: 18, height: 18, flexShrink: 0, textAlign: 'center',
        borderRadius: 6, background: 'rgba(var(--s-rgb),0.10)',
        color: 'var(--s-main)', fontSize: '11px', fontWeight: 700, lineHeight: '18px',
      }}>{index}</span>
      <span style={{ fontSize: '13.5px', fontWeight: 700, color: 'var(--text-1)' }}>{children}</span>
      {right ? (
        <span style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 4, fontSize: '11px', fontWeight: 600, color: 'var(--text-muted)' }}>
          {right}
        </span>
      ) : null}
    </div>
  );
}

export default function TemplatesPage() {
  const toast = useToast();
  const [records, setRecords] = useState(readRecords);
  const [channels, setChannels] = useState(readChannels);
  const [editingId, setEditingId] = useState(null);
  const [form, setForm] = useState(emptyForm);
  const [lastSavedAt, setLastSavedAt] = useState(readLastSaved);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [channelsOpen, setChannelsOpen] = useState(false);
  const [channelDraft, setChannelDraft] = useState([]);
  const [preview, setPreview] = useState(null);
  const [confirmDel, setConfirmDel] = useState(null);
  const [busy, setBusy] = useState(false);
  const scrollRef = useRef(null);
  // 只有用户真正改动过才写草稿，避免"恢复草稿"打扰
  const dirtyRef = useRef(false);

  const { amounts, total, ratio } = useMemo(
    () => computeAmounts(form.target, form.rates),
    [form.target, form.rates]
  );

  /* 草稿恢复 + 云端历史合并 */
  useEffect(() => {
    try {
      const raw = localStorage.getItem(DRAFT_KEY());
      const d = raw ? JSON.parse(raw) : null;
      if (d?.form) {
        const base = emptyForm();
        const { notes: legacyNotes, ...rest } = d.form;
        /* 旧草稿的活动目标存的是元，换算成万 */
        const target = d.tUnit === 'wan'
          ? rest.target
          : (Number(rest.target) ? String(Number(rest.target) / 10000) : '');
        setForm({
          ...base,
          ...rest,
          target,
          note: typeof d.form.note === 'string' ? d.form.note : noteOf({ notes: legacyNotes }),
          rates: { ...base.rates, ...(d.form.rates || {}) },
        });
        setEditingId(d.editingId || null);
        dirtyRef.current = false;
        toast.info('已恢复上次未保存的草稿');
      }
    } catch { /* ignore */ }

    let alive = true;
    cloudPull(RECORDS_KEY()).then(raw => {
      if (!alive || typeof raw !== 'string' || !raw) return;
      let cloud = [];
      try { cloud = JSON.parse(raw); } catch { return; }
      if (!Array.isArray(cloud) || cloud.length === 0) return;
      setRecords(prev => {
        const map = new Map(prev.map(r => [r.id, r]));
        cloud.forEach(r => {
          if (!r?.id) return;
          const old = map.get(r.id);
          if (!old || (r.updatedAt || 0) > (old.updatedAt || 0)) map.set(r.id, r);
        });
        const next = [...map.values()].sort(
          (a, b) => String(b.date).localeCompare(String(a.date)) || (b.updatedAt || 0) - (a.updatedAt || 0)
        );
        try { localStorage.setItem(RECORDS_KEY(), JSON.stringify(next)); } catch { /* ignore */ }
        return next;
      });
    }).catch(() => {});
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* 草稿自动保存（400ms 防抖，仅用户改动后写入） */
  useEffect(() => {
    if (!dirtyRef.current) return;
    const t = setTimeout(() => {
      try { localStorage.setItem(DRAFT_KEY(), JSON.stringify({ form, editingId, tUnit: 'wan' })); } catch { /* ignore */ }
    }, 400);
    return () => clearTimeout(t);
  }, [form, editingId]);

  function setField(k, v) { dirtyRef.current = true; setForm(f => ({ ...f, [k]: v })); }
  function setRate(k, v) { dirtyRef.current = true; setForm(f => ({ ...f, rates: { ...f.rates, [k]: v } })); }
  function setNote(v) { dirtyRef.current = true; setForm(f => ({ ...f, note: v })); }

  function validate() {
    if (!form.channel.trim()) return '请填写渠道';
    if (!form.date) return '请选择活动日期';
    if (!form.slot.trim()) return '请填写资源位';
    const t = Number(form.target);
    if (!t || t <= 0) return '请填写有效的活动目标';
    return null;
  }

  function currentRecord() {
    const ch = normalizeChannel(form.channel).trim();
    const auto = `${ch || '未命名'} · ${shortDate(form.date) || '无日期'}`;
    return {
      title: form.title.trim() || auto,
      channel: ch,
      date: form.date,
      slot: form.slot.trim(),
      target: Number(form.target) || 0,
      tUnit: 'wan',
      rates: Object.fromEntries(ITEMS.map(it => [it.key, Number(form.rates[it.key]) || 0])),
      reason: form.reason.trim(),
      note: form.note.trim(),
    };
  }

  function persist(next) {
    try { localStorage.setItem(RECORDS_KEY(), JSON.stringify(next)); } catch { /* ignore */ }
    setRecords(next);
    cloudPush(RECORDS_KEY(), JSON.stringify(next));
  }

  function save() {
    const err = validate();
    if (err) { toast.warn(err); return; }
    setBusy(true);
    try {
      const now = Date.now();
      const base = currentRecord();
      if (base.channel && !channels.includes(base.channel)) {
        const nextCh = [...channels, base.channel];
        setChannels(nextCh);
        try { localStorage.setItem(CHANNELS_KEY(), JSON.stringify(nextCh)); } catch { /* ignore */ }
      }
      const existing = records.find(r => r.id === editingId);
      const rec = {
        ...base,
        id: editingId || `app_${now}_${Math.random().toString(36).slice(2, 6)}`,
        total,
        ratio,
        createdAt: existing?.createdAt || now,
        updatedAt: now,
      };
      const next = [rec, ...records.filter(r => r.id !== rec.id)]
        .sort((a, b) => String(b.date).localeCompare(String(a.date)) || (b.updatedAt || 0) - (a.updatedAt || 0))
        .slice(0, 100);
      persist(next);
      setEditingId(rec.id);
      setLastSavedAt(now);
      dirtyRef.current = false;
      try {
        localStorage.setItem(LAST_SAVED_KEY(), String(now));
        localStorage.removeItem(DRAFT_KEY());
      } catch { /* ignore */ }
      toast.success('已保存');
    } finally {
      setBusy(false);
    }
  }

  async function copyCurrent() {
    const err = validate();
    if (err) { toast.warn(err); return; }
    const ok = await writeClipboard(buildText(currentRecord()));
    if (ok) toast.success('已复制，可直接粘贴到审批单');
    else toast.error('复制失败，请检查浏览器剪贴板权限');
  }

  function loadRecord(rec) {
    const blank = emptyForm();
    setForm({
      title: rec.title || '',
      channel: normalizeChannel(rec.channel),
      date: rec.date || blank.date,
      slot: normalizeSlot(rec.slot) || blank.slot,
      target: targetWanOf(rec),
      rates: Object.fromEntries(ITEMS.map(it => [it.key, rec.rates?.[it.key] != null ? String(rec.rates[it.key]) : ''])),
      reason: rec.reason || '',
      note: noteOf(rec),
    });
    setEditingId(rec.id);
    setHistoryOpen(false);
    dirtyRef.current = false;
    try { localStorage.removeItem(DRAFT_KEY()); } catch { /* ignore */ }
    scrollRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
    toast.info(`已载入 ${shortDate(rec.date)} 的申请`);
  }

  function duplicateRecord(rec) {
    const blank = emptyForm();
    setForm({
      title: rec.title || '',
      channel: normalizeChannel(rec.channel),
      date: blank.date,
      slot: normalizeSlot(rec.slot) || blank.slot,
      target: targetWanOf(rec),
      rates: Object.fromEntries(ITEMS.map(it => [it.key, rec.rates?.[it.key] != null ? String(rec.rates[it.key]) : ''])),
      reason: rec.reason || '',
      note: noteOf(rec),
    });
    setEditingId(null);
    setHistoryOpen(false);
    dirtyRef.current = false;
    try { localStorage.removeItem(DRAFT_KEY()); } catch { /* ignore */ }
    scrollRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
    toast.info('已复用为新申请，确认后保存');
  }

  function removeRecord(rec) {
    const next = records.filter(r => r.id !== rec.id);
    persist(next);
    if (editingId === rec.id) setEditingId(null);
    setConfirmDel(null);
    toast.success('已删除该记录');
  }

  function newDraft() {
    setForm(emptyForm());
    setEditingId(null);
    dirtyRef.current = false;
    try { localStorage.removeItem(DRAFT_KEY()); } catch { /* ignore */ }
    scrollRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
    toast.info('已新建空白申请');
  }

  function openChannels() {
    setChannelDraft([...channels]);
    setChannelsOpen(true);
  }

  function saveChannels() {
    const clean = [...new Set(channelDraft.map(c => normalizeChannel(String(c || '')).trim()).filter(Boolean))];
    if (clean.length === 0) { toast.warn('至少保留一个渠道'); return; }
    setChannels(clean);
    try { localStorage.setItem(CHANNELS_KEY(), JSON.stringify(clean)); } catch { /* ignore */ }
    if (!clean.includes(form.channel)) setField('channel', clean[0]);
    setChannelsOpen(false);
    toast.success('渠道已更新');
  }

  const channelOptions = useMemo(() => {
    const set = new Set(channels);
    const cur = normalizeChannel(form.channel);
    if (cur) set.add(cur);
    return [...set];
  }, [channels, form.channel]);

  const slotOptions = useMemo(() => {
    const set = new Set(SLOT_OPTIONS);
    const cur = normalizeSlot(form.slot);
    if (cur) set.add(cur);
    return [...set];
  }, [form.slot]);

  /* 必填完成度：渠道/日期/资源位/目标 + 5 个费率 */
  const checks = useMemo(() => ([
    { key: 'channel', ok: !!normalizeChannel(form.channel).trim(), label: '渠道' },
    { key: 'date', ok: !!form.date, label: '活动日期' },
    { key: 'slot', ok: !!normalizeSlot(form.slot).trim(), label: '资源位' },
    { key: 'target', ok: Number(form.target) > 0, label: '活动目标' },
    ...ITEMS.map(it => ({ key: it.key, ok: String(form.rates[it.key] || '').trim() !== '', label: `${it.name}费率` })),
  ]), [form]);
  const doneCount = checks.filter(c => c.ok).length;
  const baseDone = checks.slice(0, 4).filter(c => c.ok).length;
  const rateDone = checks.slice(4).filter(c => c.ok).length;
  const firstMissing = checks.find(c => !c.ok);

  const historySorted = useMemo(
    () => [...records].sort((a, b) => String(b.date).localeCompare(String(a.date)) || (b.updatedAt || 0) - (a.updatedAt || 0)),
    [records]
  );

  const lastSavedText = lastSavedAt
    ? new Date(lastSavedAt).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
    : '尚未保存';

  return (
    <div className="flex-1 min-w-0 h-full flex items-stretch gap-3" style={{ minHeight: 0 }}>
      {/* 左：模板面板（与知识库左侧书架卡同构） */}
      <aside className="tmpl-side glass-card rounded-2xl min-w-0 flex flex-col min-h-0 p-3">
        <div className="flex items-center gap-2.5 px-1 pt-0.5 pb-2.5 flex-shrink-0">
          <span className="w-[5px] h-[20px] rounded-full flex-shrink-0 self-center" style={{ background: 'var(--s-grad-bg)' }} />
          <span className="text-[15.5px] font-bold text-ink-900 leading-none flex-shrink-0">模板</span>
          <div className="flex-1" />
          <button
            type="button"
            onClick={newDraft}
            title="新建申请"
            className="w-[24px] h-[24px] rounded-lg flex items-center justify-center flex-shrink-0 text-white transition-all hover:scale-105 active:scale-95"
            style={{ background: 'var(--s-grad-bg)', boxShadow: '0 2px 6px rgba(var(--s-rgb),0.25)' }}
          >
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round">
              <path d="M12 5v14M5 12h14" />
            </svg>
          </button>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto flex flex-col gap-0.5 px-1">
          {/* 当前模板 */}
          <div className="flex items-center gap-3 px-2.5 min-h-[68px] rounded-xl" style={{ background: 'rgba(var(--s-rgb),0.08)' }}>
            <span className="w-[34px] h-[34px] rounded-[10px] flex items-center justify-center flex-shrink-0 text-white" style={{ background: 'var(--s-main)' }}>
              <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8z" />
                <polyline points="14 2 14 8 20 8" />
                <line x1="8" y1="13" x2="16" y2="13" />
                <line x1="8" y1="17" x2="13" y2="17" />
              </svg>
            </span>
            <span className="flex-1 min-w-0">
              <span className="block text-[14px] leading-snug truncate font-semibold" style={{ color: 'var(--s-main)' }}>{TEMPLATE.name}</span>
              <span className="block text-[11.5px] leading-snug text-ink-400 tabular-nums mt-1 truncate">
                {records.length ? `${records.length} 份 · ${shortDate(historySorted[0]?.date) || '无日期'}` : '还没有保存过'}
              </span>
            </span>
          </div>

          {/* 最近申请 */}
          <div className="flex items-center gap-1.5 pl-2 pr-2 pt-3 pb-1">
            <span className="text-[12px] font-semibold text-ink-400">最近申请</span>
            {records.length ? <span className="text-[11px] text-ink-300 tabular-nums">{records.length}</span> : null}
            <div className="flex-1" />
            {records.length ? (
              <button
                type="button"
                onClick={() => setHistoryOpen(true)}
                className="text-[11.5px] text-ink-400 hover:text-[var(--s-main)] transition-colors"
              >全部</button>
            ) : null}
          </div>

          {historySorted.slice(0, 8).map(r => {
            const on = editingId === r.id;
            return (
              <button
                key={r.id}
                type="button"
                onClick={() => loadRecord(r)}
                className="flex items-center gap-2 pl-2.5 pr-2 py-1.5 rounded-lg cursor-pointer transition-colors text-left"
                style={on ? { background: 'rgba(var(--s-rgb),0.08)' } : undefined}
                title={`${r.title || r.channel || '未命名'} · ${shortDate(r.date) || '无日期'}`}
              >
                <span
                  className={`flex-1 min-w-0 text-[13px] truncate ${on ? 'font-semibold' : ''}`}
                  style={{ color: on ? 'var(--s-main)' : 'var(--text-1)' }}
                >
                  {r.title || `${r.channel || '未命名'} · ${shortDate(r.date) || '无日期'}`}
                </span>
                <span className="text-[11px] text-ink-300 tabular-nums flex-shrink-0">{Number(r.ratio || 0).toFixed(2)}%</span>
              </button>
            );
          })}
          {records.length === 0 && (
            <div className="px-2 py-3 text-[12px] text-ink-300 leading-relaxed">
              保存后的申请会出现在这里，点右上角「+」开始新建。
            </div>
          )}
          {records.length > 8 && (
            <button
              type="button"
              onClick={() => setHistoryOpen(true)}
              className="mt-1 mx-2 py-1.5 rounded-lg text-[12px] text-ink-400 hover:bg-ink-50 transition-colors"
            >查看全部 {records.length} 份</button>
          )}
        </div>

        <div className="pt-2 flex-shrink-0">
          <button
            type="button"
            onClick={newDraft}
            className="w-full h-[34px] rounded-[10px] text-[13px] font-semibold text-white transition-all hover:brightness-105 active:scale-[0.99]"
            style={{ background: 'var(--s-grad-bg)', boxShadow: '0 2px 6px rgba(var(--s-rgb),0.22)' }}
          >+ 新建申请</button>
        </div>
      </aside>

      {/* 右：表单卡（单卡内分区，参考知识库右侧正文区） */}
      <div className="glass-card rounded-2xl flex-1 min-w-0 min-h-0 flex flex-col">
        <div className="flex items-center gap-2 px-4 pt-3 pb-2.5 flex-shrink-0" style={{ borderBottom: '1px solid var(--ink-100)' }}>
          <span className="w-[22px] h-[22px] rounded-[7px] flex items-center justify-center flex-shrink-0 text-white" style={{ background: 'var(--s-main)' }}>
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8z" />
              <polyline points="14 2 14 8 20 8" />
            </svg>
          </span>
          <input
            className="tmpl-title-input flex-1 min-w-0 text-[13.5px] font-semibold"
            value={form.title}
            onChange={e => setField('title', e.target.value)}
            placeholder={`${TEMPLATE.name}（点击可重命名）`}
            title="点击可重命名这份申请"
          />
          <span className="text-[11px] text-ink-300 tabular-nums flex-shrink-0 hidden sm:inline">
            已填 {doneCount}/{checks.length}{firstMissing ? ` · 还差${firstMissing.label}` : ' · 可复制'}
          </span>
          <div className="flex-1 min-w-0 flex items-center justify-end gap-2">
            <span className="tmpl-status-bar hidden md:block"><i style={{ width: `${(doneCount / checks.length) * 100}%` }} /></span>
            <div className="tmpl-head-actions">
              <button type="button" style={BTN_GHOST} onClick={() => setHistoryOpen(true)}>
                历史记录{records.length ? ` · ${records.length}` : ''}
              </button>
              <button type="button" style={BTN_GHOST} onClick={newDraft}>新建</button>
            </div>
          </div>
        </div>

        <div ref={scrollRef} className="tmpl-form flex-1 min-h-0 overflow-y-auto">
        <div style={{ maxWidth: 960, margin: '0 auto', padding: '16px 20px 20px' }}>

          {/* 一、基础信息 */}
          <div>
            <SectionTitle
              index="一"
              right={<>{baseDone}/4 {baseDone === 4 ? <CheckMark /> : null}</>}
            >基础信息</SectionTitle>

            <div className="tmpl-4">
              <div>
                <label style={LABEL}>渠道</label>
                <div style={{ display: 'flex', gap: 6 }}>
                  <select
                    style={{
                      ...INPUT, flex: 1, minWidth: 0,
                      color: form.channel ? 'var(--text-1)' : 'var(--text-muted)',
                      ...(form.channel ? FILLED : EMPTY_REQUIRED),
                    }}
                    value={form.channel}
                    onChange={e => setField('channel', e.target.value)}
                  >
                    {!form.channel && <option value="">请选择渠道</option>}
                    {channelOptions.map(c => <option key={c} value={c}>{c}</option>)}
                  </select>
                  <button type="button" onClick={openChannels} title="管理渠道（增删改）" style={MINI_BTN}>
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M12 20h9" />
                      <path d="M16.5 3.5a2.1 2.1 0 013 3L7 19l-4 1 1-4z" />
                    </svg>
                  </button>
                </div>
              </div>
              <div>
                <label style={LABEL}>活动日期</label>
                <input
                  style={{
                    ...INPUT,
                    color: form.date ? 'var(--text-1)' : 'var(--text-muted)',
                    ...(form.date ? FILLED : EMPTY_REQUIRED),
                  }}
                  type="date"
                  value={form.date}
                  onChange={e => setField('date', e.target.value)}
                />
              </div>
              <div>
                <label style={LABEL}>资源位</label>
                <select
                  style={{
                    ...INPUT,
                    color: form.slot ? 'var(--text-1)' : 'var(--text-muted)',
                    ...(form.slot ? FILLED : EMPTY_REQUIRED),
                  }}
                  value={form.slot}
                  onChange={e => setField('slot', e.target.value)}
                >
                  {!form.slot && <option value="">请选择资源位</option>}
                  {slotOptions.map(s => <option key={s} value={s}>{s}</option>)}
                </select>
              </div>
              <div>
                <label style={LABEL}>活动目标</label>
                <div style={{ position: 'relative' }}>
                  <input
                    style={{
                      ...INPUT,
                      paddingRight: 26,
                      ...(String(form.target).trim() ? FILLED : EMPTY_REQUIRED),
                    }}
                    inputMode="decimal"
                    value={form.target}
                    onChange={e => {
                      const v = e.target.value.replace(/[^\d.]/g, '');
                      const parts = v.split('.');
                      setField('target', parts.length > 2 ? `${parts[0]}.${parts.slice(1).join('')}` : v);
                    }}
                    placeholder="如：60"
                  />
                  <span style={{
                    position: 'absolute', right: 10, top: '50%', transform: 'translateY(-50%)',
                    fontSize: '11px', color: 'var(--text-muted)', pointerEvents: 'none',
                  }}>万</span>
                </div>
              </div>
            </div>

            <div style={{ marginTop: 12 }}>
              <label style={LABEL}>申请事由<span style={{ marginLeft: 6, fontSize: 10, fontWeight: 500, color: 'var(--text-muted)', background: 'rgba(120,120,128,0.12)', borderRadius: 4, padding: '0 5px' }}>选填</span></label>
              <input
                style={{
                  ...INPUT,
                  ...(String(form.reason).trim() ? FILLED : EMPTY_REQUIRED),
                }}
                value={form.reason}
                onChange={e => setField('reason', e.target.value)}
                placeholder="一行说明申请目的，留空则不写入"
              />
            </div>
          </div>

          <div className="tmpl-split" style={{ marginTop: 16, paddingTop: 16, borderTop: '1px solid var(--ink-100)' }}>

          {/* 二、费用明细 */}
          <div>
            <SectionTitle index="二" right={<>{rateDone}/5</>}>费用明细</SectionTitle>

            <div style={{
              display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
              background: 'rgba(120,120,128,0.07)', borderRadius: 10,
              padding: '10px 0', marginBottom: 12,
            }}>
              <div style={{ padding: '0 14px' }}>
                <div style={{ fontSize: '11px', fontWeight: 600, color: 'var(--text-muted)' }}>活动目标</div>
                <div style={{ fontSize: '15px', fontWeight: 700, color: 'var(--text-1)', fontVariantNumeric: 'tabular-nums' }}>
                  {Number(form.target) ? `${Number(form.target)}万` : '0'}
                </div>
              </div>
              <div style={{ padding: '0 14px', borderLeft: '1px solid var(--ink-100)' }}>
                <div style={{ fontSize: '11px', fontWeight: 600, color: 'var(--text-muted)' }}>费用预估</div>
                <div style={{ fontSize: '15px', fontWeight: 700, color: 'var(--text-1)', fontVariantNumeric: 'tabular-nums' }}>
                  {fmtInt(total)}
                </div>
              </div>
              <div style={{ padding: '0 14px', borderLeft: '1px solid var(--ink-100)' }}>
                <div style={{ fontSize: '11px', fontWeight: 600, color: 'var(--text-muted)' }}>费比</div>
                <div style={{ fontSize: '15px', fontWeight: 700, color: 'var(--s-main)', fontVariantNumeric: 'tabular-nums' }}>
                  {ratio.toFixed(2)}%
                </div>
              </div>
            </div>

            <div className="tmpl-items-head">
              <span>项目</span>
              <span>费率</span>
              <span style={{ textAlign: 'right' }}>预估金额</span>
            </div>

            {ITEMS.map(it => (
              <div key={it.key} className="tmpl-item">
                <div className="ti-name">
                  <div style={{ fontSize: '12.5px', fontWeight: 600, color: 'var(--text-1)' }}>{it.name}</div>
                  <div style={{ fontSize: '10.5px', lineHeight: 1.4, color: 'var(--text-muted)', marginTop: 1 }}>{it.purpose}</div>
                </div>
                <div>
                  <span className="ti-cap">费率</span>
                  <div style={{ position: 'relative' }}>
                    <input
                      style={{
                        ...INPUT,
                        height: 30,
                        paddingRight: 20,
                        fontSize: '12.5px',
                        textAlign: 'right',
                        ...(String(form.rates[it.key] || '').trim()
                          ? FILLED
                          : EMPTY_REQUIRED),
                      }}
                      inputMode="decimal"
                      value={form.rates[it.key]}
                      onChange={e => {
                        const v = e.target.value.replace(/[^\d.]/g, '');
                        const parts = v.split('.');
                        setRate(it.key, parts.length > 2 ? `${parts[0]}.${parts.slice(1).join('')}` : v);
                      }}
                      placeholder="0.00"
                    />
                    <span style={{ position: 'absolute', right: 8, top: '50%', transform: 'translateY(-50%)', fontSize: '11px', color: 'var(--text-muted)' }}>%</span>
                  </div>
                </div>
                <div style={{ textAlign: 'right' }}>
                  <span className="ti-cap">预估金额</span>
                  <span style={{ fontSize: '12.5px', fontWeight: 600, color: 'var(--text-1)', fontVariantNumeric: 'tabular-nums' }}>
                    {fmtInt(amounts[it.key])}
                  </span>
                </div>
              </div>
            ))}

            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, paddingTop: 10, borderTop: '1px solid var(--ink-100)' }}>
              <span style={{ fontSize: '11.5px', color: 'var(--text-muted)' }}>明细合计</span>
              <span style={{ fontSize: '15px', fontWeight: 700, color: 'var(--text-1)', fontVariantNumeric: 'tabular-nums' }}>
                ¥{fmtInt(total)}
              </span>
            </div>
            <div style={{ fontSize: '10.5px', color: 'var(--text-muted)', marginTop: 6 }}>
              预估金额 = 活动目标 × 费率（四舍五入到元）
            </div>
          </div>

          {/* 三、补充说明 */}
          <div style={{ display: 'flex', flexDirection: 'column', minHeight: 0 }}>
            <SectionTitle index="三" right="选填">补充说明</SectionTitle>
            <textarea
              style={{
                ...INPUT,
                flex: 1,
                minHeight: 140,
                lineHeight: 1.7,
                resize: 'none',
                paddingTop: 10,
                paddingBottom: 10,
                ...(String(form.note).trim()
                  ? FILLED
                  : EMPTY_REQUIRED),
              }}
              rows={3}
              value={form.note}
              onChange={e => setNote(e.target.value)}
              placeholder="费比说明、翻倍佣金、货盘等，可自由填写；留空则复制时不展示本节"
            />
          </div>
          </div>
        </div>
        </div>

        {/* 吸底操作条 */}
        <div className="flex items-center justify-between gap-3 flex-shrink-0" style={{ padding: '10px 16px', borderTop: '1px solid var(--ink-100)' }}>
          <span style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
            上次保存：{lastSavedText}
          </span>
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" style={BTN_GHOST} onClick={save} disabled={busy}>
              保存
            </button>
            <button type="button" style={{ ...BTN_PRIMARY, opacity: busy ? 0.6 : 1 }} onClick={copyCurrent} disabled={busy}>
              复制
            </button>
          </div>
        </div>
      </div>

      {/* 渠道管理 */}
      <Modal open={channelsOpen} onClose={() => setChannelsOpen(false)} title="管理渠道" maxWidth={440}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, maxHeight: '48vh', overflowY: 'auto' }}>
          {channelDraft.map((c, i) => (
            <div key={i} style={{ display: 'flex', gap: 6 }}>
              <input
                style={INPUT}
                value={c}
                placeholder="渠道名称"
                onChange={e => setChannelDraft(list => list.map((x, idx) => (idx === i ? e.target.value : x)))}
              />
              <button
                type="button"
                onClick={() => setChannelDraft(list => list.filter((_, idx) => idx !== i))}
                style={{ ...MINI_BTN, width: 44, color: 'var(--danger)', borderColor: 'rgba(255,59,48,0.28)' }}
              >
                删除
              </button>
            </div>
          ))}
        </div>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, marginTop: 14 }}>
          <button type="button" style={BTN_GHOST} onClick={() => setChannelDraft(list => [...list, ''])}>+ 添加渠道</button>
          <button type="button" style={BTN_PRIMARY} onClick={saveChannels}>完成</button>
        </div>
      </Modal>

      {/* 历史记录 */}
      <Modal open={historyOpen} onClose={() => setHistoryOpen(false)} title="历史记录" maxWidth={640}>
        {historySorted.length === 0 ? (
          <div style={{ padding: '30px 8px', textAlign: 'center', fontSize: '12.5px', color: 'var(--text-muted)' }}>
            还没有保存过申请，填完点「保存」即可留档。
          </div>
        ) : (
          <div style={{ maxHeight: '58vh', overflowY: 'auto', margin: '0 -4px' }}>
            {historySorted.map(r => (
              <div key={r.id} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '10px 6px', borderBottom: '1px solid var(--ink-100)' }}>
                <button
                  type="button"
                  onClick={() => loadRecord(r)}
                  style={{ flex: 1, minWidth: 0, textAlign: 'left', background: 'transparent', border: 'none', padding: 0, cursor: 'pointer' }}
                >
                  <div style={{ fontSize: '13px', fontWeight: 600, color: 'var(--text-1)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    {r.title || `${r.channel || '未命名'} · ${shortDate(r.date)}`}
                  </div>
                  <div style={{ fontSize: '11px', color: 'var(--text-muted)', marginTop: 2 }}>
                    目标 {Number(targetWanOf(r)) || 0}万 · 费用 {fmtInt(r.total)} · 费比 {Number(r.ratio || 0).toFixed(2)}%
                  </div>
                </button>
                <button
                  type="button"
                  style={{ ...BTN_GHOST, padding: '4px 9px', fontSize: '11px' }}
                  onClick={() => setPreview({ title: `${r.channel || '申请'} · ${shortDate(r.date)}`, text: buildText(r) })}
                >
                  预览
                </button>
                <button
                  type="button"
                  style={{ ...BTN_GHOST, padding: '4px 9px', fontSize: '11px' }}
                  onClick={() => duplicateRecord(r)}
                >
                  复用
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (confirmDel === r.id) removeRecord(r);
                    else setConfirmDel(r.id);
                  }}
                  style={{
                    padding: '4px 9px', borderRadius: 7, border: 'none', cursor: 'pointer',
                    fontSize: '11px', fontWeight: 600,
                    background: confirmDel === r.id ? 'rgba(255,59,48,0.14)' : 'transparent',
                    color: 'var(--danger)',
                  }}
                >
                  {confirmDel === r.id ? '确认删除' : '删除'}
                </button>
              </div>
            ))}
          </div>
        )}
      </Modal>

      {/* 复制预览 */}
      <Modal open={!!preview} onClose={() => setPreview(null)} title={preview?.title || '复制预览'} maxWidth={640}>
        <pre style={{
          margin: 0, padding: 14, borderRadius: 10,
          background: 'rgba(120,120,128,0.07)',
          color: 'var(--text-1)',
          fontFamily: 'var(--font-mono, ui-monospace, SFMono-Regular, Menlo, monospace)',
          fontSize: '12px', lineHeight: 1.75,
          whiteSpace: 'pre-wrap', wordBreak: 'break-word',
          maxHeight: '56vh', overflowY: 'auto',
        }}>{preview?.text}</pre>
        <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 12 }}>
          <button
            type="button"
            style={BTN_PRIMARY}
            onClick={async () => {
              const ok = await writeClipboard(preview?.text || '');
              if (ok) toast.success('已复制');
              else toast.error('复制失败，请检查浏览器剪贴板权限');
            }}
          >
            复制
          </button>
        </div>
      </Modal>
    </div>
  );
}
