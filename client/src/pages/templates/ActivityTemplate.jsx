import { useMemo } from 'react';
import {
  INPUT, LABEL, EMPTY_REQUIRED, FILLED, MINI_BTN,
  normalizeChannel, channelLabel, roundYuan, fmtInt, fmtRate, dateCN, shortDate,
} from './shared.js';

/* ============================================================
   模板 · 活动申请
   - 固定文案 + 可变字段（渠道/日期/资源位/目标/费率/说明）
   - 金额强制 = 活动目标 × 费率（四舍五入到元），费用预估与费比自动推导
   - 复制：严格按申请单纯文本格式输出
   ============================================================ */

/* 费用明细：项目名与「作用」为固定文案，仅费率可填 */
const ITEMS = [
  { key: 'fixed',  name: '固定坑位费', purpose: '锁定资源位，保障活动基础流量' },
  { key: 'rebate', name: '满返激励',   purpose: '小B端卖货激励' },
  { key: 'coupon', name: '满减优惠券', purpose: '拉升C端转化和客单价' },
  { key: 'gift',   name: '满赠活动',   purpose: '拉升C端客单价，冲首日峰值' },
  { key: 'sample', name: '种草样品',   purpose: '给种草官小B寄样种草，回传卖货素材' },
];

const SLOT_OPTIONS = ['超一', '超二', '超三', '超四', '超五'];

/* 资源位在表单里只显示「超一~超五」，复制时再补回「资源位」三个字 */
function normalizeSlot(s) {
  return String(s || '').replace(/资源位$/, '');
}
function slotLabel(s) {
  const v = normalizeSlot(s);
  return v ? `${v}资源位` : '';
}

/* 兼容旧数据：历史记录里 note 可能是字符串，也可能是 {ratio,commission,goods} */
function noteOf(rec) {
  if (rec && typeof rec.note === 'string') return rec.note;
  const n = rec?.notes || {};
  return [n.ratio, n.commission, n.goods].filter(x => x && String(x).trim()).join('\n');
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

function initialForm() {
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

/* 旧草稿（活动目标存的是元）换算成万 */
function fromDraft(draft) {
  const base = initialForm();
  const f = draft.form || {};
  const { notes: legacyNotes, ...rest } = f;
  return {
    ...base,
    ...rest,
    target: draft.tUnit === 'wan'
      ? rest.target
      : (Number(rest.target) ? String(Number(rest.target) / 10000) : ''),
    note: typeof f.note === 'string' ? f.note : noteOf({ notes: legacyNotes }),
    rates: { ...base.rates, ...(f.rates || {}) },
  };
}

const checksOf = (form) => [
  { key: 'channel', ok: !!String(form.channel || '').trim(), label: '渠道' },
  { key: 'date', ok: !!form.date, label: '活动日期' },
  { key: 'slot', ok: !!String(form.slot || '').trim(), label: '资源位' },
  { key: 'target', ok: Number(form.target) > 0, label: '活动目标' },
  ...ITEMS.map(it => ({ key: it.key, ok: String(form.rates?.[it.key] || '').trim() !== '', label: `${it.name}费率` })),
];

function validate(form) {
  if (!String(form.channel || '').trim()) return '请填写渠道';
  if (!form.date) return '请选择活动日期';
  if (!String(form.slot || '').trim()) return '请填写资源位';
  const t = Number(form.target);
  if (!t || t <= 0) return '请填写有效的活动目标';
  return null;
}

function progress(form) {
  const checks = checksOf(form);
  const done = checks.filter(c => c.ok).length;
  const first = checks.find(c => !c.ok);
  return { done, total: checks.length, missing: first ? first.label : '' };
}

function toRecord(form) {
  return {
    channel: normalizeChannel(form.channel).trim(),
    date: form.date,
    slot: normalizeSlot(form.slot) || form.slot.trim(),
    target: Number(form.target) || 0,
    tUnit: 'wan',
    rates: Object.fromEntries(ITEMS.map(it => [it.key, Number(form.rates?.[it.key]) || 0])),
    reason: form.reason.trim(),
    note: form.note.trim(),
    ...computeAmounts(form.target, form.rates),
  };
}

function recToForm(rec) {
  const blank = initialForm();
  return {
    title: rec.title || '',
    channel: normalizeChannel(rec.channel),
    date: rec.date || blank.date,
    slot: normalizeSlot(rec.slot) || blank.slot,
    target: targetWanOf(rec),
    rates: Object.fromEntries(ITEMS.map(it => [it.key, rec.rates?.[it.key] != null ? String(rec.rates[it.key]) : ''])),
    reason: rec.reason || '',
    note: noteOf(rec),
  };
}

/* 生成申请单纯文本（格式固定；选填项为空时整段省略） */
function toText(rec) {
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

function Icon({ size = 17 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8z" />
      <polyline points="14 2 14 8 20 8" />
      <line x1="8" y1="13" x2="16" y2="13" />
      <line x1="8" y1="17" x2="13" y2="17" />
    </svg>
  );
}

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

function Form({ form, setField, setRate, setNote, channels, openChannels }) {
  const { amounts, total, ratio } = useMemo(
    () => computeAmounts(form.target, form.rates),
    [form.target, form.rates]
  );
  const slotOptions = useMemo(() => {
    const cur = normalizeSlot(form.slot);
    return cur && !SLOT_OPTIONS.includes(cur) ? [...SLOT_OPTIONS, cur] : SLOT_OPTIONS;
  }, [form.slot]);
  const channelOptions = useMemo(() => {
    const set = new Set(channels || []);
    const cur = normalizeChannel(form.channel);
    if (cur) set.add(cur);
    return [...set];
  }, [channels, form.channel]);

  const checks = checksOf(form);
  const baseDone = checks.slice(0, 4).filter(c => c.ok).length;
  const rateDone = checks.slice(4).filter(c => c.ok).length;

  return (
    <>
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
                      ...(String(form.rates?.[it.key] || '').trim()
                        ? FILLED
                        : EMPTY_REQUIRED),
                    }}
                    inputMode="decimal"
                    value={form.rates?.[it.key] || ''}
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
              ...(String(form.note).trim() ? FILLED : EMPTY_REQUIRED),
            }}
            rows={3}
            value={form.note}
            onChange={e => setNote(e.target.value)}
            placeholder="费比说明、翻倍佣金、货盘等，可自由填写；留空则复制时不展示本节"
          />
        </div>
      </div>
    </>
  );
}

export default {
  key: 'activity',
  name: '活动申请',
  desc: '营销活动专项预算申请',
  newLabel: '新建申请',
  Icon,
  Form,
  initialForm,
  fromDraft,
  validate,
  progress,
  toRecord,
  toText,
  recToForm,
  autoTitle: (form) => `${normalizeChannel(form.channel) || '未命名'} · ${shortDate(form.date) || '无日期'}`,
  subtitle: (rec) => `费比 ${Number(rec.ratio || 0).toFixed(2)}%`,
  meta: (rec) => `目标 ${Number(targetWanOf(rec)) || 0}万 · 费用 ${fmtInt(rec.total)} · 费比 ${Number(rec.ratio || 0).toFixed(2)}%`,
};
