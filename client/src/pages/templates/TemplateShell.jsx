import { useState, useEffect, useMemo, useRef } from 'react';
import { useToast } from '../../context/ToastContext.jsx';
import Modal from '../../components/Modal.jsx';
import { cloudPush, cloudPull } from '../../utils/cloudKV.js';
import {
  recordsKey, draftKey, lastSavedKey,
  readChannels, writeChannels, normalizeChannel,
  BTN_GHOST, BTN_PRIMARY, INPUT, MINI_BTN, shortDate, writeClipboard,
} from './shared.js';

/* ============================================================
   模板外壳：与具体模板无关的一切
   - 左栏（模板列表 + 当前模板的最近记录）
   - 右栏卡头（可编辑标题 + 完成度）、表单容器、吸底操作条
   - 记录存储 / 草稿 / 云端镜像 / 历史与预览弹窗 / 渠道库
   模板只需提供：initialForm / validate / progress / toRecord / toText
                / recToForm / autoTitle / subtitle / meta / Form
   ============================================================ */

function readRecords(key) {
  try {
    const raw = localStorage.getItem(recordsKey(key));
    const arr = raw ? JSON.parse(raw) : [];
    return Array.isArray(arr) ? arr : [];
  } catch { return []; }
}
function readLastSaved(key) {
  try { return Number(localStorage.getItem(lastSavedKey(key))) || 0; } catch { return 0; }
}

const recDate = (r) => r.date || r.end || r.start || '';

export default function TemplateShell({ templates }) {
  const toast = useToast();
  const [activeKey, setActiveKey] = useState(templates[0].key);
  const def = useMemo(
    () => templates.find(t => t.key === activeKey) || templates[0],
    [templates, activeKey]
  );

  const [records, setRecords] = useState([]);
  const [channels, setChannels] = useState(readChannels);
  const [form, setForm] = useState(() => def.initialForm());
  const [editingId, setEditingId] = useState(null);
  const [lastSavedAt, setLastSavedAt] = useState(0);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [channelsOpen, setChannelsOpen] = useState(false);
  const [channelDraft, setChannelDraft] = useState([]);
  const [preview, setPreview] = useState(null);
  const [confirmDel, setConfirmDel] = useState(null);
  const [busy, setBusy] = useState(false);
  const scrollRef = useRef(null);
  const dirtyRef = useRef(false);

  const { done, total, missing } = def.progress(form);

  /* 切换模板 / 首次进入：读记录、恢复草稿、合并云端 */
  useEffect(() => {
    setRecords(readRecords(activeKey));
    setLastSavedAt(readLastSaved(activeKey));

    let draft = null;
    try {
      const raw = localStorage.getItem(draftKey(activeKey));
      draft = raw ? JSON.parse(raw) : null;
    } catch { /* ignore */ }
    if (draft?.form) {
      setForm(def.fromDraft ? def.fromDraft(draft) : { ...def.initialForm(), ...draft.form });
      setEditingId(draft.editingId || null);
      toast.info('已恢复上次未保存的草稿');
    } else {
      setForm(def.initialForm());
      setEditingId(null);
    }
    dirtyRef.current = false;

    let alive = true;
    cloudPull(recordsKey(activeKey)).then(raw => {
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
          (a, b) => String(recDate(b)).localeCompare(String(recDate(a))) || (b.updatedAt || 0) - (a.updatedAt || 0)
        );
        try { localStorage.setItem(recordsKey(activeKey), JSON.stringify(next)); } catch { /* ignore */ }
        return next;
      });
    }).catch(() => {});

    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeKey]);

  /* 草稿自动保存（400ms 防抖，仅用户改动后写入） */
  useEffect(() => {
    if (!dirtyRef.current) return;
    const t = setTimeout(() => {
      try { localStorage.setItem(draftKey(activeKey), JSON.stringify({ form, editingId, tUnit: 'wan' })); } catch { /* ignore */ }
    }, 400);
    return () => clearTimeout(t);
  }, [form, editingId, activeKey]);

  function setField(k, v) { dirtyRef.current = true; setForm(f => ({ ...f, [k]: v })); }
  function setRate(k, v) { dirtyRef.current = true; setForm(f => ({ ...f, rates: { ...f.rates, [k]: v } })); }
  function setNote(v) { setField('note', v); }

  function currentRecord() {
    return {
      ...def.toRecord(form),
      title: form.title.trim() || def.autoTitle(form),
    };
  }

  function persist(next) {
    try { localStorage.setItem(recordsKey(activeKey), JSON.stringify(next)); } catch { /* ignore */ }
    setRecords(next);
    cloudPush(recordsKey(activeKey), JSON.stringify(next));
  }

  function save() {
    const err = def.validate(form);
    if (err) { toast.warn(err); return; }
    setBusy(true);
    try {
      const now = Date.now();
      const base = currentRecord();
      if (base.channel && !channels.includes(base.channel)) {
        const nextCh = [...channels, base.channel];
        setChannels(nextCh);
        writeChannels(nextCh);
      }
      const existing = records.find(r => r.id === editingId);
      const rec = {
        ...base,
        id: editingId || `${def.key}_${now}_${Math.random().toString(36).slice(2, 6)}`,
        createdAt: existing?.createdAt || now,
        updatedAt: now,
      };
      const next = [rec, ...records.filter(r => r.id !== rec.id)]
        .sort((a, b) => String(recDate(b)).localeCompare(String(recDate(a))) || (b.updatedAt || 0) - (a.updatedAt || 0))
        .slice(0, 100);
      persist(next);
      setEditingId(rec.id);
      setLastSavedAt(now);
      dirtyRef.current = false;
      try {
        localStorage.setItem(lastSavedKey(activeKey), String(now));
        localStorage.removeItem(draftKey(activeKey));
      } catch { /* ignore */ }
      toast.success('已保存');
    } finally {
      setBusy(false);
    }
  }

  async function copyCurrent() {
    const err = def.validate(form);
    if (err) { toast.warn(err); return; }
    const ok = await writeClipboard(def.toText(currentRecord()));
    if (ok) toast.success('已复制，可直接粘贴');
    else toast.error('复制失败，请检查浏览器剪贴板权限');
  }

  function loadRecord(rec) {
    setForm(def.recToForm(rec));
    setEditingId(rec.id);
    setHistoryOpen(false);
    dirtyRef.current = false;
    try { localStorage.removeItem(draftKey(activeKey)); } catch { /* ignore */ }
    scrollRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
    toast.info(`已载入 ${rec.title || '该记录'}`);
  }

  function duplicateRecord(rec) {
    setForm(def.recToForm(rec));
    setEditingId(null);
    setHistoryOpen(false);
    dirtyRef.current = false;
    try { localStorage.removeItem(draftKey(activeKey)); } catch { /* ignore */ }
    scrollRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
    toast.info('已复用为新记录，确认后保存');
  }

  function removeRecord(rec) {
    persist(records.filter(r => r.id !== rec.id));
    if (editingId === rec.id) setEditingId(null);
    setConfirmDel(null);
    toast.success('已删除该记录');
  }

  function newDraft() {
    setForm(def.initialForm());
    setEditingId(null);
    dirtyRef.current = false;
    try { localStorage.removeItem(draftKey(activeKey)); } catch { /* ignore */ }
    scrollRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
    toast.info(`已新建${def.name}`);
  }

  function switchTemplate(key) {
    if (key === activeKey) return;
    if (dirtyRef.current) {
      try { localStorage.setItem(draftKey(activeKey), JSON.stringify({ form, editingId, tUnit: 'wan' })); } catch { /* ignore */ }
    }
    const next = templates.find(t => t.key === key) || templates[0];
    /* 先切到新模板的空表单，避免用上一个模板的 form 渲染新模板 */
    setForm(next.initialForm());
    setRecords([]);
    setEditingId(null);
    setActiveKey(key);
  }

  function openChannels() {
    setChannelDraft([...channels]);
    setChannelsOpen(true);
  }

  function saveChannels() {
    const clean = [...new Set(channelDraft.map(c => normalizeChannel(String(c || '')).trim()).filter(Boolean))];
    if (clean.length === 0) { toast.warn('至少保留一个渠道'); return; }
    setChannels(clean);
    writeChannels(clean);
    if (form.channel && !clean.includes(form.channel)) setField('channel', clean[0]);
    setChannelsOpen(false);
    toast.success('渠道已更新');
  }

  const historySorted = useMemo(
    () => [...records].sort(
      (a, b) => String(recDate(b)).localeCompare(String(recDate(a))) || (b.updatedAt || 0) - (a.updatedAt || 0)
    ),
    [records]
  );

  const lastSavedText = lastSavedAt
    ? new Date(lastSavedAt).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
    : '尚未保存';

  return (
    <div className="flex-1 min-w-0 h-full flex items-stretch gap-3" style={{ minHeight: 0 }}>
      {/* 左：模板面板 */}
      <aside className="tmpl-side glass-card rounded-2xl min-w-0 flex flex-col min-h-0 p-3">
        <div className="flex items-center gap-2.5 px-1 pt-0.5 pb-2.5 flex-shrink-0">
          <span className="w-[5px] h-[20px] rounded-full flex-shrink-0 self-center" style={{ background: 'var(--s-grad-bg)' }} />
          <span className="text-[15.5px] font-bold text-ink-900 leading-none flex-shrink-0">模板</span>
          <div className="flex-1" />
          <button
            type="button"
            onClick={newDraft}
            title={def.newLabel}
            className="w-[24px] h-[24px] rounded-lg flex items-center justify-center flex-shrink-0 text-white transition-all hover:scale-105 active:scale-95"
            style={{ background: 'var(--s-grad-bg)', boxShadow: '0 2px 6px rgba(var(--s-rgb),0.25)' }}
          >
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round">
              <path d="M12 5v14M5 12h14" />
            </svg>
          </button>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto flex flex-col gap-0.5 px-1">
          {/* 模板选择：只展示当前模板，下拉切换 */}
          <div className="relative flex-shrink-0">
            <span className="absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" style={{ color: 'var(--s-main)' }}>
              <def.Icon size={15} />
            </span>
            <select
              value={activeKey}
              onChange={e => switchTemplate(e.target.value)}
              className="w-full h-[38px] appearance-none rounded-xl pl-8 pr-8 text-[13.5px] font-semibold cursor-pointer tabular-nums"
              style={{
                background: 'rgba(var(--s-rgb),0.06)',
                border: '1px solid rgba(var(--s-rgb),0.20)',
                color: 'var(--s-main)',
                outline: 'none',
                fontFamily: 'inherit',
              }}
            >
              {templates.map(t => (
                <option key={t.key} value={t.key} style={{ color: 'var(--text-1)', fontWeight: 500 }}>{t.name}</option>
              ))}
            </select>
            <svg
              className="absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
              width="12" height="12" viewBox="0 0 24 24" fill="none"
              stroke="var(--s-main)" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"
            >
              <path d="M6 9l6 6 6-6" />
            </svg>
          </div>
          <div className="text-[11.5px] text-ink-400 px-1.5 pt-1.5 truncate">{def.desc}</div>

          {/* 当前模板的最近记录 */}
          <div className="flex items-center gap-1.5 pl-2 pr-2 pt-3 pb-1">
            <span className="text-[12px] font-semibold text-ink-400">最近记录</span>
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
                title={r.title || def.autoTitle(r)}
              >
                <span
                  className={`flex-1 min-w-0 text-[13px] truncate ${on ? 'font-semibold' : ''}`}
                  style={{ color: on ? 'var(--s-main)' : 'var(--text-1)' }}
                >
                  {r.title || def.autoTitle(r)}
                </span>
                <span className="text-[11px] text-ink-300 tabular-nums flex-shrink-0">{def.subtitle(r)}</span>
              </button>
            );
          })}
          {records.length === 0 && (
            <div className="px-2 py-3 text-[12px] text-ink-300 leading-relaxed">
              保存后的{def.name}会出现在这里，点右上角「+」开始新建。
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
          >+ {def.newLabel}</button>
        </div>
      </aside>

      {/* 右：表单卡 */}
      <div className="glass-card rounded-2xl flex-1 min-w-0 min-h-0 flex flex-col">
        <div className="flex items-center gap-2 px-4 pt-3 pb-2.5 flex-shrink-0" style={{ borderBottom: '1px solid var(--ink-100)' }}>
          <span className="w-[22px] h-[22px] rounded-[7px] flex items-center justify-center flex-shrink-0 text-white" style={{ background: 'var(--s-main)' }}>
            <def.Icon size={13} />
          </span>
          <input
            className="tmpl-title-input flex-1 min-w-0 text-[13.5px] font-semibold"
            value={form.title}
            onChange={e => setField('title', e.target.value)}
            placeholder={`${def.name}（点击可重命名）`}
            title="点击可重命名"
          />
          <span className="text-[11px] text-ink-300 tabular-nums flex-shrink-0 hidden sm:inline">
            已填 {done}/{total}{missing ? ` · 还差${missing}` : ' · 可复制'}
          </span>
          <div className="flex-1 min-w-0 flex items-center justify-end gap-2">
            <span className="tmpl-status-bar hidden md:block"><i style={{ width: `${(done / total) * 100}%` }} /></span>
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
            <def.Form
              form={form}
              setField={setField}
              setRate={setRate}
              setNote={setNote}
              channels={channels}
              openChannels={openChannels}
            />
          </div>
        </div>

        <div className="flex items-center justify-between gap-3 flex-shrink-0" style={{ padding: '10px 16px', borderTop: '1px solid var(--ink-100)' }}>
          <span style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
            上次保存：{lastSavedText}
          </span>
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" style={BTN_GHOST} onClick={copyCurrent} disabled={busy}>
              复制
            </button>
            <button type="button" style={{ ...BTN_PRIMARY, opacity: busy ? 0.6 : 1 }} onClick={save} disabled={busy}>
              保存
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
            还没有保存过{def.name}，填完点「保存」即可留档。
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
                    {r.title || def.autoTitle(r)}
                  </div>
                  <div style={{ fontSize: '11px', color: 'var(--text-muted)', marginTop: 2 }}>
                    {def.meta ? def.meta(r) : `${shortDate(recDate(r))}`}
                  </div>
                </button>
                <button
                  type="button"
                  style={{ ...BTN_GHOST, padding: '4px 9px', fontSize: '11px' }}
                  onClick={() => setPreview({ title: r.title || def.autoTitle(r), text: def.toText(r) })}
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
