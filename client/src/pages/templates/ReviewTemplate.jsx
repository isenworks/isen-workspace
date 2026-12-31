import { useMemo } from 'react';
import {
  INPUT, LABEL, EMPTY_REQUIRED, FILLED, MINI_BTN,
  normalizeChannel, channelLabel, fmtInt, dateCN, shortDate,
} from './shared.js';

/* ============================================================
   模板 · 渠道复盘
   - 输入：渠道 / 复盘周期 / GMV（万）/ 订单量 / 投放费用（万）
   - 推导：客单价 = GMV ÷ 订单量，ROI = GMV ÷ 投放费用
   - 输出：分段文本（基础信息 + 亮点 + 问题 + 下一步）
   ============================================================ */

const num = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

function compute(rec) {
  const gmv = num(rec.gmv);
  const orders = num(rec.orders);
  const cost = num(rec.cost);
  return {
    aov: orders > 0 ? Math.round((gmv * 10000) / orders) : 0,
    roi: cost > 0 ? gmv / cost : 0,
  };
}

function initialForm() {
  return {
    title: '',
    channel: '',
    start: '',
    end: '',
    gmv: '',
    orders: '',
    cost: '',
    highlights: '',
    issues: '',
    actions: '',
  };
}

const checksOf = (form) => [
  { key: 'channel', ok: !!String(form.channel || '').trim(), label: '渠道' },
  { key: 'start', ok: !!form.start, label: '开始日期' },
  { key: 'end', ok: !!form.end, label: '结束日期' },
  { key: 'gmv', ok: num(form.gmv) > 0, label: 'GMV' },
  { key: 'orders', ok: num(form.orders) > 0, label: '订单量' },
  { key: 'cost', ok: num(form.cost) > 0, label: '投放费用' },
];

function validate(form) {
  if (!String(form.channel || '').trim()) return '请填写渠道';
  if (!form.start) return '请选择复盘开始日期';
  if (!form.end) return '请选择复盘结束日期';
  if (num(form.gmv) <= 0) return '请填写 GMV';
  if (num(form.orders) <= 0) return '请填写订单量';
  if (num(form.cost) <= 0) return '请填写投放费用';
  return null;
}

function progress(form) {
  const checks = checksOf(form);
  const done = checks.filter(c => c.ok).length;
  const first = checks.find(c => !c.ok);
  return { done, total: checks.length, missing: first ? first.label : '' };
}

function toRecord(form) {
  const base = {
    channel: normalizeChannel(form.channel).trim(),
    start: form.start,
    end: form.end,
    gmv: num(form.gmv),
    orders: num(form.orders),
    cost: num(form.cost),
    highlights: String(form.highlights || '').trim(),
    issues: String(form.issues || '').trim(),
    actions: String(form.actions || '').trim(),
  };
  return { ...base, ...compute(base) };
}

function recToForm(rec) {
  const blank = initialForm();
  return {
    title: rec.title || '',
    channel: normalizeChannel(rec.channel),
    start: rec.start || blank.start,
    end: rec.end || blank.end,
    gmv: rec.gmv != null ? String(rec.gmv) : '',
    orders: rec.orders != null ? String(rec.orders) : '',
    cost: rec.cost != null ? String(rec.cost) : '',
    highlights: rec.highlights || '',
    issues: rec.issues || '',
    actions: rec.actions || '',
  };
}

function toText(rec) {
  const { aov, roi } = compute(rec);
  const range = [dateCN(rec.start), dateCN(rec.end)].filter(Boolean).join('—');
  const lines = ['一、基础信息', `1、${channelLabel(rec.channel)}${range ? ` ${range}` : ''}`];
  lines.push(`2、GMV：${num(rec.gmv)}万，订单量：${fmtInt(rec.orders)}单，客单价：${fmtInt(aov)}元`);
  lines.push(`3、投放费用：${num(rec.cost)}万，ROI：${roi.toFixed(2)}`);
  if (String(rec.highlights || '').trim()) lines.push('', '二、表现亮点', String(rec.highlights).trim());
  if (String(rec.issues || '').trim()) lines.push('', '三、问题与原因', String(rec.issues).trim());
  if (String(rec.actions || '').trim()) lines.push('', '四、下一步动作', String(rec.actions).trim());
  return lines.join('\n');
}

function Icon({ size = 17 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M3 3v18h18" />
      <path d="M7 15l3.5-4 3 2.5L20 7" />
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

/* 数字输入框（可带右侧单位） */
function NumField({ label, value, onChange, unit, placeholder }) {
  return (
    <div>
      <label style={LABEL}>{label}</label>
      <div style={{ position: 'relative' }}>
        <input
          style={{
            ...INPUT,
            paddingRight: unit ? 30 : 11,
            ...(String(value).trim() ? FILLED : EMPTY_REQUIRED),
          }}
          inputMode="decimal"
          value={value}
          onChange={e => {
            const v = e.target.value.replace(/[^\d.]/g, '');
            const parts = v.split('.');
            onChange(parts.length > 2 ? `${parts[0]}.${parts.slice(1).join('')}` : v);
          }}
          placeholder={placeholder}
        />
        {unit ? (
          <span style={{
            position: 'absolute', right: 10, top: '50%', transform: 'translateY(-50%)',
            fontSize: '11px', color: 'var(--text-muted)', pointerEvents: 'none',
          }}>{unit}</span>
        ) : null}
      </div>
    </div>
  );
}

function Form({ form, setField, channels, openChannels }) {
  const { aov, roi } = useMemo(() => compute(form), [form]);
  const channelOptions = useMemo(() => {
    const set = new Set(channels || []);
    const cur = normalizeChannel(form.channel);
    if (cur) set.add(cur);
    return [...set];
  }, [channels, form.channel]);

  const checks = checksOf(form);
  const baseDone = checks.filter(c => c.ok).length;

  const TEXTAREA = {
    ...INPUT,
    lineHeight: 1.7,
    resize: 'none',
    paddingTop: 10,
    paddingBottom: 10,
    minHeight: 96,
  };

  return (
    <>
      {/* 一、基础信息 */}
      <div>
        <SectionTitle
          index="一"
          right={<>{baseDone}/6 {baseDone === 6 ? <CheckMark /> : null}</>}
        >基础信息</SectionTitle>

        <div className="tmpl-3">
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
            <label style={LABEL}>开始日期</label>
            <input
              style={{
                ...INPUT,
                color: form.start ? 'var(--text-1)' : 'var(--text-muted)',
                ...(form.start ? FILLED : EMPTY_REQUIRED),
              }}
              type="date"
              value={form.start}
              onChange={e => setField('start', e.target.value)}
            />
          </div>
          <div>
            <label style={LABEL}>结束日期</label>
            <input
              style={{
                ...INPUT,
                color: form.end ? 'var(--text-1)' : 'var(--text-muted)',
                ...(form.end ? FILLED : EMPTY_REQUIRED),
              }}
              type="date"
              value={form.end}
              onChange={e => setField('end', e.target.value)}
            />
          </div>
        </div>
      </div>

      {/* 二、核心数据 */}
      <div style={{ marginTop: 16, paddingTop: 16, borderTop: '1px solid var(--ink-100)' }}>
        <SectionTitle index="二">核心数据</SectionTitle>

        <div style={{
          display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
          background: 'rgba(120,120,128,0.07)', borderRadius: 10,
          padding: '10px 0', marginBottom: 12,
        }}>
          <div style={{ padding: '0 14px' }}>
            <div style={{ fontSize: '11px', fontWeight: 600, color: 'var(--text-muted)' }}>GMV</div>
            <div style={{ fontSize: '15px', fontWeight: 700, color: 'var(--text-1)', fontVariantNumeric: 'tabular-nums' }}>
              {num(form.gmv) ? `${num(form.gmv)}万` : '0'}
            </div>
          </div>
          <div style={{ padding: '0 14px', borderLeft: '1px solid var(--ink-100)' }}>
            <div style={{ fontSize: '11px', fontWeight: 600, color: 'var(--text-muted)' }}>客单价</div>
            <div style={{ fontSize: '15px', fontWeight: 700, color: 'var(--text-1)', fontVariantNumeric: 'tabular-nums' }}>
              {fmtInt(aov)}
            </div>
          </div>
          <div style={{ padding: '0 14px', borderLeft: '1px solid var(--ink-100)' }}>
            <div style={{ fontSize: '11px', fontWeight: 600, color: 'var(--text-muted)' }}>ROI</div>
            <div style={{ fontSize: '15px', fontWeight: 700, color: 'var(--s-main)', fontVariantNumeric: 'tabular-nums' }}>
              {roi ? roi.toFixed(2) : '0.00'}
            </div>
          </div>
        </div>

        <div className="tmpl-3">
          <NumField label="GMV" unit="万" value={form.gmv} onChange={v => setField('gmv', v)} placeholder="如：120" />
          <NumField label="订单量" unit="单" value={form.orders} onChange={v => setField('orders', v)} placeholder="如：3400" />
          <NumField label="投放费用" unit="万" value={form.cost} onChange={v => setField('cost', v)} placeholder="如：6" />
        </div>
        <div style={{ fontSize: '10.5px', color: 'var(--text-muted)', marginTop: 8 }}>
          客单价 = GMV ÷ 订单量，ROI = GMV ÷ 投放费用（自动推导）
        </div>
      </div>

      {/* 三、复盘结论 */}
      <div style={{ marginTop: 16, paddingTop: 16, borderTop: '1px solid var(--ink-100)' }}>
        <SectionTitle index="三" right="选填">复盘结论</SectionTitle>
        <div className="tmpl-3">
          {[
            { k: 'highlights', label: '表现亮点', ph: '哪些打法有效、可复制' },
            { k: 'issues', label: '问题与原因', ph: '掉量的环节、判断与归因' },
            { k: 'actions', label: '下一步动作', ph: '下一阶段要做的调整' },
          ].map(f => (
            <div key={f.k}>
              <label style={LABEL}>{f.label}</label>
              <textarea
                style={{
                  ...TEXTAREA,
                  ...(String(form[f.k]).trim() ? FILLED : EMPTY_REQUIRED),
                }}
                rows={4}
                value={form[f.k]}
                onChange={e => setField(f.k, e.target.value)}
                placeholder={f.ph}
              />
            </div>
          ))}
        </div>
      </div>
    </>
  );
}

export default {
  key: 'review',
  name: '渠道复盘',
  desc: '渠道周期数据复盘与结论',
  newLabel: '新建复盘',
  Icon,
  Form,
  initialForm,
  validate,
  progress,
  toRecord,
  toText,
  recToForm,
  autoTitle: (form) => {
    const ch = normalizeChannel(form.channel) || '未命名';
    const a = shortDate(form.start);
    const b = shortDate(form.end);
    return `${ch} · ${a || '未设定'}${b ? `—${b}` : ''}`;
  },
  subtitle: (rec) => {
    const { roi } = compute(rec);
    return roi ? `ROI ${roi.toFixed(2)}` : `GMV ${num(rec.gmv)}万`;
  },
  meta: (rec) => `GMV ${num(rec.gmv)}万 · 订单 ${fmtInt(rec.orders)} · ROI ${compute(rec).roi.toFixed(2)}`,
};
