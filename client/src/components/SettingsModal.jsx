import { useState, useEffect, useRef } from 'react';
import { API } from '../api/client.js';
import { useAuth } from '../context/AuthContext.jsx';
import { useToast } from '../context/ToastContext.jsx';
import { THEMES, getAllThemes, getThemeKey, applyTheme, addCustomTheme, updateCustomTheme, deleteCustomTheme, saveThemeOrder, isValidHex } from '../utils/theme.js';
import { MODULE_COLORS, getModuleColors, saveModuleColor, resetModuleColor, resetAllModuleColors, applyModuleColors, isValidHex as isValidModuleHex } from '../utils/moduleTheme.js';
import { exportFullBackup, parseBackupFile, restoreFullBackup, TABLE_LABELS } from '../utils/backup.js';
import { loadReminderPrefs, saveReminderPrefs, LEAD_OPTIONS } from '../utils/reminder.js';
import { IconCheck } from './aiIcons.jsx';

const ADMIN_EMAIL = '1429000825@qq.com';

function friendlyError(msg) {
  if (!msg) return '操作失败，请重试';
  if (msg.includes('无权')) return msg;
  if (msg.includes('not found') || msg.includes('does not exist')) return '数据不存在，请先在 SQL Editor 执行初始化脚本';
  if (msg.includes('structure of query')) return '数据库函数需要更新，请执行 SQL 修复脚本';
  if (msg.includes('policy') && msg.includes('already exists')) return '';
  if (msg.length > 80) return '操作失败，请检查数据库配置';
  return msg;
}

export default function SettingsModal({ open, onClose, user: propUser }) {
  const toast = useToast();
  const { user: authUser } = useAuth();
  const user = propUser || authUser;
  const [tab, setTab] = useState('appearance');
  const [themeKey, setThemeKey] = useState(() => getThemeKey());
  const [invites, setInvites] = useState([]);
  const [users, setUsers] = useState([]);
  const [newCode, setNewCode] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [confirmBan, setConfirmBan] = useState(null);
  const [copied, setCopied] = useState(null);
  const [adminLoading, setAdminLoading] = useState(true);

  // 严格判定：只有 is_owner=true（或硬编码 ADMIN_EMAIL 兜底）才允许看到 invites/users Tab
  //  ❌ 不再用 IS_D1_BACKEND 做兜底（之前所有用户都会被错误判为管理员/或被意外漏掉）
  const isAdmin = user?.is_owner === true || user?.is_owner === 1 || user?.email === ADMIN_EMAIL;

  useEffect(() => {
    if (open && isAdmin) {
      setAdminLoading(true);
      Promise.all([loadInvites(), loadUsers()])
        .finally(() => setAdminLoading(false));
    }
  }, [open, isAdmin]);

  // Esc 关闭：嵌套确认框（禁用用户）优先，其次整个设置面板
  // （外观分区里主题编辑/删除确认在自己组件内监听，先注册先响应）
  useEffect(() => {
    if (!open) return;
    const h = (e) => {
      if (e.key !== 'Escape') return;
      if (confirmBan) { setConfirmBan(null); return; }
      onClose();
    };
    document.addEventListener('keydown', h);
    return () => document.removeEventListener('keydown', h);
  }, [open, confirmBan, onClose]);

  async function loadInvites() {
    try {
      const r = await API.inviteCodes.list();
      setInvites(r.codes || []);
    } catch (e) { setErr(friendlyError(e.message)); }
  }

  async function loadUsers() {
    try {
      const r = await API.users.list();
      setUsers(r.users || []);
    } catch (e) { setErr(friendlyError(e.message)); }
  }

  async function handleCreateCode() {
    setErr('');
    try {
      setBusy(true);
      const r = await API.inviteCodes.create();
      const fresh = String(r.code || '');
      setNewCode(fresh);
      // 🔧 方案 A 收尾：生成后立刻自动复制到剪贴板 + toast，省用户再点一次"复制"
      if (fresh) {
        copyCode(fresh);
        toast.success(`邀请码已生成并复制：${fresh}`);
      }
      loadInvites();
    } catch (e) { setErr(friendlyError(e.message)); }
    finally { setBusy(false); }
  }

  async function handleDisableCode(id) {
    setErr('');
    try {
      const ok = await API.inviteCodes.disable(id);
      if (ok) loadInvites();
      else setErr('操作失败');
    } catch (e) { setErr(friendlyError(e.message)); }
  }

  async function handleBanUser(userId) {
    try {
      setBusy(true);
      const ok = await API.users.ban(userId);
      if (ok) { loadUsers(); setConfirmBan(null); }
      else setErr('操作失败');
    } catch (e) { setErr(friendlyError(e.message)); }
    finally { setBusy(false); }
  }

  async function handleUnbanUser(userId) {
    try {
      setBusy(true);
      const ok = await API.users.unban(userId);
      if (ok) loadUsers();
      else setErr('操作失败');
    } catch (e) { setErr(friendlyError(e.message)); }
    finally { setBusy(false); }
  }

  function copyCode(code) {
    const doCopy = (text) => {
      if (navigator.clipboard?.writeText) {
        navigator.clipboard.writeText(text).then(
          () => { setCopied(code); setTimeout(() => setCopied(null), 1500); },
          () => fallbackCopy(text)
        );
      } else {
        fallbackCopy(text);
      }
    };
    function fallbackCopy(text) {
      try {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
        setCopied(code);
        setTimeout(() => setCopied(null), 1500);
      } catch {
        toast.info('复制失败,请手动复制: ' + text);
      }
    }
    doCopy(code);
  }

  if (!open) return null;

  // 分区导航（图标 + 文字）。布局参考 DeepSeek 设置面板：左侧竖排菜单、激活项灰底圆角，
  // 右侧为内容区 + 右上角关闭 —— 替代原顶部横排 Tab（分区分多后横排拥挤，标题也与内容纵向脱节）
  const navIcon = (paths) => (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0 }}>{paths}</svg>
  );
  const SET_NAV = [
    { key: 'appearance', label: '外观', icon: navIcon(<>
      <circle cx="13.5" cy="6.5" r="0.5" /><circle cx="17.5" cy="10.5" r="0.5" />
      <circle cx="8.5" cy="7.5" r="0.5" /><circle cx="6.5" cy="12.5" r="0.5" />
      <path d="M12 2C6.5 2 2 6.5 2 12s4.5 10 10 10c.926 0 1.648-.746 1.648-1.688 0-.437-.18-.835-.437-1.125-.29-.289-.438-.652-.438-1.125a1.64 1.64 0 0 1 1.668-1.668h1.996c3.051 0 5.555-2.503 5.555-5.554C21.965 6.012 17.461 2 12 2z" />
    </>) },
    { key: 'reminder', label: '提醒', icon: navIcon(<>
      <path d="M18 8A6 6 0 006 8c0 7-3 9-3 9h18s-3-2-3-9" />
      <path d="M13.73 21a2 2 0 01-3.46 0" />
    </>) },
    ...(isAdmin ? [
      { key: 'admin', label: '邀请与用户', icon: navIcon(<>
        <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" />
        <path d="M22 21v-2a4 4 0 0 0-3-3.87" /><path d="M16 3.13a4 4 0 0 1 0 7.75" />
      </>) },
      { key: 'github', label: 'AI 推送授权', icon: navIcon(<>
        <rect x="3" y="3" width="18" height="18" rx="4" />
        <path d="M9.5 14.5l5-5" /><path d="M10.5 9.5h4v4" />
      </>) },
    ] : []),
    {
      key: 'backup',
      label: '数据备份',
      icon: navIcon(<>
        <ellipse cx="12" cy="5" rx="9" ry="3" />
        <path d="M3 5v14a9 3 0 0 0 18 0V5" /><path d="M3 12a9 3 0 0 0 18 0" />
      </>),
    },
  ];

  return (
    <div style={{
      position: 'fixed', inset: 0,
      background: 'rgba(0,0,0,0.35)',
      display: 'flex', alignItems: 'center', justifyContent: 'center',
      zIndex: 'var(--z-modal)'
    }} onClick={onClose}>
      <style>{`
        .set-body { display: flex; min-height: 0; }
        .set-side { width: 172px; flex-shrink: 0; border-right: 1px solid var(--ink-100);
          padding: 18px 10px 12px; display: flex; flex-direction: column; gap: 2px; }
        .set-title { font-size: 15px; font-weight: 600; color: var(--text-1); padding: 0 12px; margin-bottom: 10px; }
        .set-nav-btn { display: flex; align-items: center; gap: 9px; width: 100%; padding: 9px 12px;
          border: none; border-radius: 9px; background: transparent; cursor: pointer;
          font-size: 13.5px; color: var(--text-3); transition: all 0.15s; text-align: left; }
        .set-nav-btn:hover { background: rgba(120,120,128,0.06); }
        .set-nav-btn.on { background: rgba(120,120,128,0.10); color: var(--text-1); font-weight: 600; }
        .set-main { flex: 1; min-width: 0; display: flex; flex-direction: column; min-height: 0; }
        .set-head { padding: 12px 24px 8px; display: flex; align-items: center;
          justify-content: flex-end; flex-shrink: 0; }
        .set-close { width: 28px; height: 28px; border-radius: 50%; border: none;
          background: rgba(120,120,128,0.12); cursor: pointer; color: var(--text-3);
          display: flex; align-items: center; justify-content: center; transition: all 0.15s; }
        .set-content { padding: 2px 24px 24px; overflow-y: auto; flex: 1; min-height: 0; }
        /* 弹入动效 + 输入焦点环（内联 border 需 !important 覆盖） */
        @keyframes setIn { from { opacity: 0; transform: scale(.97) translateY(6px); } to { opacity: 1; transform: none; } }
        .set-main input:focus, .set-main textarea:focus { border-color: var(--s-main) !important; }
        @keyframes setSkel { 50% { opacity: .35; } }
        .set-skel { height: 12px; border-radius: 6px; background: rgba(120,120,128,0.10); animation: setSkel 1.2s ease-in-out infinite; }
        @media (max-width: 640px) {
          .set-body { flex-direction: column; }
          .set-side { width: auto; border-right: none; border-bottom: 1px solid var(--ink-100);
            flex-direction: row; align-items: center; overflow-x: auto; padding: 12px 12px 8px; gap: 6px; }
          .set-title { display: none; }
          .set-nav-btn { width: auto; flex-shrink: 0; padding: 7px 12px; border-radius: 8px; }
          .set-head { padding: 10px 16px 6px; }
          .set-content { padding: 0 16px 20px; }
        }
      `}</style>
      <div style={{
        background: 'var(--surface-card)', borderRadius: '14px', width: '880px', maxWidth: '94vw',
        maxHeight: '85vh', overflow: 'hidden', display: 'flex', flexDirection: 'column',
        boxShadow: '0 20px 60px rgba(0,0,0,0.25)', animation: 'setIn .18s ease',
      }} onClick={(e) => e.stopPropagation()}>
        <div className="set-body" style={{ flex: 1, minHeight: 0 }}>
          {/* 左侧竖排导航（参考 DeepSeek 设置面板；激活项灰底圆角） */}
          <aside className="set-side">
            <div className="set-title">设置</div>
            {SET_NAV.map(t => (
              <button key={t.key} className={`set-nav-btn${tab === t.key ? ' on' : ''}`}
                onClick={() => { setTab(t.key); setNewCode(null); setErr(''); }}>
                {t.icon}
                {t.label}
              </button>
            ))}
          </aside>
          <div className="set-main">
            <div className="set-head">
              <button className="set-close" onClick={onClose} aria-label="关闭设置">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                  <line x1="18" y1="6" x2="6" y2="18"></line>
                  <line x1="6" y1="6" x2="18" y2="18"></line>
                </svg>
              </button>
            </div>

            {/* Error */}
            {err && (
              <div style={{ 
                margin: '0 24px 12px',
                padding: '10px 14px', 
                fontSize: '13px', 
                color: 'var(--danger)', 
                background: 'var(--danger-soft)',
                borderRadius: '8px',
                border: '1px solid var(--danger-border)',
                display: 'flex',
                alignItems: 'center',
                gap: '8px'
              }}>
                <span style={{ fontSize: '16px' }}>⚠️</span>
                <span>{err}</span>
              </div>
            )}

            {/* 分区内容（备份/迁移两分区共用备份 + 恢复；管理员「备份与迁移」多一个迁移器） */}
            <div className="set-content">
              {tab === 'appearance' ? (
                <AppearanceTab themeKey={themeKey} onSelect={(k) => { applyTheme(k); setThemeKey(k); }} />
              ) : tab === 'reminder' ? (
                <ReminderTab />
              ) : tab === 'admin' ? (
                <AdminTab
                  invites={invites}
                  users={users}
                  loading={adminLoading}
                  newCode={newCode}
                  busy={busy}
                  copied={copied}
                  onCreate={handleCreateCode}
                  onDisable={handleDisableCode}
                  onCopy={copyCode}
                  onBan={(uid) => setConfirmBan({ userId: uid })}
                  onUnban={handleUnbanUser}
                  ownerId={user?.id}
                />
              ) : tab === 'github' ? (
                <GithubTab />
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
                  <BackupSection />
                  <RestoreSection />
                </div>
              )}
            </div>
          </div>{/* /set-main */}
        </div>{/* /set-body */}

        {/* Ban confirm dialog */}
        {confirmBan && (
          <div style={{
            position: 'absolute', inset: 0,
            background: 'rgba(0,0,0,0.4)',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            zIndex: 10, borderRadius: '14px'
          }} onClick={() => setConfirmBan(null)}>
            <div style={{
              background: 'var(--surface-card)', borderRadius: '16px', width: '340px', padding: '28px 24px',
              boxShadow: '0 20px 60px rgba(0,0,0,0.3)'
            }} onClick={(e) => e.stopPropagation()}>
              <div style={{ 
                textAlign: 'center', 
                marginBottom: '16px',
                width: '48px', height: '48px', borderRadius: '50%',
                background: 'var(--danger-soft)', display: 'flex',
                alignItems: 'center', justifyContent: 'center',
                margin: '0 auto 16px'
              }}>
                <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="var(--danger)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <circle cx="12" cy="12" r="10"></circle>
                  <line x1="12" y1="8" x2="12" y2="12"></line>
                  <line x1="12" y1="16" x2="12.01" y2="16"></line>
                </svg>
              </div>
              <div style={{ fontSize: '17px', fontWeight: '600', textAlign: 'center', marginBottom: '8px' }}>
                禁用该用户？
              </div>
              <div style={{ fontSize: '13px', color: 'var(--text-3)', textAlign: 'center', marginBottom: '24px', lineHeight: 1.5 }}>
                禁用后该用户将无法登录工作台。<br/>此操作可随时恢复。
              </div>
              <div style={{ display: 'flex', gap: '10px' }}>
                <button onClick={() => setConfirmBan(null)} style={{
                  flex: 1, padding: '11px', borderRadius: '10px',
                  background: 'var(--surface-fill)', color: 'var(--text-1)',
                  border: 'none', fontWeight: '600', fontSize: '14px', cursor: 'pointer',
                  transition: 'all 0.15s'
                }}>取消</button>
                <button onClick={() => handleBanUser(confirmBan.userId)} disabled={busy} style={{
                  flex: 1, padding: '11px', borderRadius: '10px',
                  background: busy ? 'var(--ink-disabled)' : 'var(--danger)', color: 'var(--surface-card)',
                  border: 'none', fontWeight: '600', fontSize: '14px', cursor: busy ? 'not-allowed' : 'pointer',
                  transition: 'all 0.15s'
                }}>{busy ? '处理中...' : '确认禁用'}</button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function AppearanceTab({ themeKey, onSelect }) {
  const [editing, setEditing] = useState(null); // { mode: 'add'|'edit', key?, hex, label, moduleKey? }
  const [allThemes, setAllThemes] = useState(() => Object.values(getAllThemes()));
  const [confirmDel, setConfirmDel] = useState(null);
  const [moduleColorVersion, setModuleColorVersion] = useState(0);
  // 拖拽排序状态：拖起的 key / 悬停目标的 key
  const [dragKey, setDragKey] = useState(null);
  const [overKey, setOverKey] = useState(null);

  const refresh = () => setAllThemes(Object.values(getAllThemes()));

  // Esc：主题编辑弹窗 / 删除确认优先关闭并拦截，避免冒泡把整个设置面板关掉
  useEffect(() => {
    const h = (e) => {
      if (e.key !== 'Escape') return;
      if (editing) { e.stopImmediatePropagation(); setEditing(null); }
      else if (confirmDel) { e.stopImmediatePropagation(); setConfirmDel(null); }
    };
    document.addEventListener('keydown', h);
    return () => document.removeEventListener('keydown', h);
  }, [editing, confirmDel]);

  // 拖拽落点：把 dragKey 移动到 overKey 的位置，保存顺序并刷新
  const handleDrop = (e) => {
    e.preventDefault();
    if (!dragKey || !overKey || dragKey === overKey) { setDragKey(null); setOverKey(null); return; }
    const list = allThemes.map(t => t.key);
    const from = list.indexOf(dragKey);
    const to = list.indexOf(overKey);
    if (from < 0 || to < 0) { setDragKey(null); setOverKey(null); return; }
    const next = [...list];
    next.splice(from, 1);
    next.splice(to, 0, dragKey);
    saveThemeOrder(next);
    setAllThemes(Object.values(getAllThemes()));
    setDragKey(null);
    setOverKey(null);
  };

  const handleSelect = (k) => { applyTheme(k); onSelect(k); };

  const handleSaveTheme = (hex, label, editKey) => {
    if (editKey) updateCustomTheme(editKey, hex, label);
    else addCustomTheme(hex, label);
    refresh();
    // 如果正在使用被编辑的主题，重新 apply
    if (editKey === themeKey) { applyTheme(editKey); }
    setEditing(null);
  };

  const handleDelete = (key) => {
    deleteCustomTheme(key);
    refresh();
    if (key === themeKey) { applyTheme('blue'); onSelect('blue'); }
    setConfirmDel(null);
  };

  const handleSaveModuleColor = (moduleKey, hex) => {
    saveModuleColor(moduleKey, hex);
    applyModuleColors();
    setEditing(null);
    setModuleColorVersion(v => v + 1);
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <div>
          <div style={{ fontSize: '13px', fontWeight: '600', color: 'var(--text-1)' }}>主题颜色</div>
          <div style={{ fontSize: '11px', color: 'var(--text-3)', marginTop: '2px' }}>点击切换配色，拖拽卡片可自定义排序，自动保存</div>
        </div>
        <button onClick={() => setEditing({ mode: 'add', hex: '#007AFF', label: '' })} style={{
          padding: '6px 14px', borderRadius: '8px', border: 'none',
          background: 'var(--s-main)', color: 'var(--surface-card)', fontSize: '12px', fontWeight: '600',
          cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '4px',
          boxShadow: '0 1px 4px rgba(var(--s-rgb),0.3)', transition: 'all 0.15s',
        }}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
          新增
        </button>
      </div>

      {/* 4列网格主题列表 */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '6px' }}>
        {allThemes.map(t => {
          const active = t.key === themeKey;
          const dragging = dragKey === t.key;
          const dropping = overKey === t.key && dragKey && dragKey !== t.key;
          return (
            <div key={t.key}
              draggable
              onDragStart={(e) => { setDragKey(t.key); e.dataTransfer.effectAllowed = 'move'; try { e.dataTransfer.setData('text/plain', t.key); } catch { /* IE */ } }}
              onDragEnd={() => { setDragKey(null); setOverKey(null); }}
              onDragOver={(e) => { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; if (overKey !== t.key) setOverKey(t.key); }}
              onDragLeave={() => { if (overKey === t.key) setOverKey(null); }}
              onDrop={handleDrop}
              onClick={() => handleSelect(t.key)} style={{
              display: 'flex', flexDirection: 'column', gap: '4px',
              padding: '6px 6px', borderRadius: '8px',
              background: active ? 'rgba(var(--s-rgb),0.06)' : 'var(--surface-fill)',
              border: dropping ? '1.5px dashed var(--s-main)' : active ? '1.5px solid var(--s-main)' : '1.5px solid transparent',
              cursor: 'grab', transition: 'all 0.15s', position: 'relative',
              opacity: dragging ? 0.4 : 1,
            }}>
              {/* 色块 + 名称 + hex 横排 */}
              <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                <div style={{
                  width: '16px', height: '16px', borderRadius: '4px', flexShrink: 0,
                  background: `linear-gradient(135deg, ${t.gradFrom} 0%, ${t.gradTo} 100%)`,
                  boxShadow: 'inset 0 1px 2px rgba(255,255,255,0.3)',
                }} />
                <span style={{ fontSize: '11.5px', fontWeight: '600', color: 'var(--text-1)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{t.label}</span>
              </div>
              {/* hex 码 */}
              <span style={{ fontSize: '11px', color: 'var(--text-3)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                {t.gradFrom === t.gradTo ? t.main.toUpperCase() : `${t.gradFrom.toUpperCase()}→${t.gradTo.toUpperCase()}`}
              </span>
              {/* 自定义操作按钮：右上角 */}
              {t.custom && (
                <div style={{ position: 'absolute', top: '3px', right: '3px', display: 'flex', gap: '2px' }}>
                  <button onClick={(e) => { e.stopPropagation(); setEditing({ mode: 'edit', key: t.key, hex: t.main, label: t.label }); }} style={{
                    width: '18px', height: '18px', borderRadius: '4px', border: 'none',
                    background: 'rgba(120,120,128,0.15)', cursor: 'pointer',
                    display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--text-3)',
                  }} title="编辑">
                    <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>
                  </button>
                  <button onClick={(e) => { e.stopPropagation(); setConfirmDel(t.key); }} style={{
                    width: '18px', height: '18px', borderRadius: '4px', border: 'none',
                    background: 'rgba(var(--danger-rgb),0.12)', cursor: 'pointer',
                    display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--danger)',
                  }} title="删除">
                    <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-2 14a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2L5 6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>
                  </button>
                </div>
              )}
              {/* 选中标记：右上角对勾 */}
              {active && (
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="var(--s-main)" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round" style={{ position: 'absolute', top: '3px', right: t.custom ? '43px' : '3px' }}><polyline points="20 6 9 17 4 12"/></svg>
              )}
            </div>
          );
        })}
      </div>

      {/* 效果预览 */}
      <div style={{
        borderRadius: '10px', background: 'var(--surface-fill)', padding: '10px 14px',
        display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap',
      }}>
        <span style={{ fontSize: '11px', fontWeight: '600', color: 'var(--text-3)' }}>预览</span>
        <span style={{
          padding: '5px 14px', borderRadius: '8px', background: 'var(--s-grad-bg)',
          color: 'var(--surface-card)', fontSize: '12px', fontWeight: '600',
          boxShadow: '0 2px 6px rgba(var(--s-rgb),0.25)',
        }}>主按钮</span>
        <span style={{ fontSize: '12px', color: 'var(--s-main)', fontWeight: '500' }}>链接</span>
        <label style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', fontSize: '12px', color: 'var(--text-1)', cursor: 'pointer' }}>
          <input type="checkbox" className="cb-square" defaultChecked readOnly />
          复选框
        </label>
      </div>

      {/* ===== 模块颜色分区 ===== */}
      <ModuleColorSection key={moduleColorVersion} onEdit={(hex, label, key) => setEditing({ mode: 'edit', hex, label, moduleKey: key })} />

      {/* 新增/编辑弹窗 */}
      {editing && (
        <ThemeEditorModal
          mode={editing.mode}
          initialHex={editing.hex}
          initialLabel={editing.label}
          editKey={editing.key}
          moduleKey={editing.moduleKey}
          onSave={editing.moduleKey
            ? (hex, label) => handleSaveModuleColor(editing.moduleKey, hex)
            : handleSaveTheme}
          onClose={() => setEditing(null)}
        />
      )}

      {/* 删除确认 */}
      {confirmDel && (
        <div style={{
          position: 'absolute', inset: 0, background: 'rgba(0,0,0,0.4)',
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          zIndex: 10, borderRadius: '14px',
        }} onClick={() => setConfirmDel(null)}>
          <div style={{
            background: 'var(--surface-card)', borderRadius: '14px', padding: '24px 20px', width: '300px',
            boxShadow: '0 20px 60px rgba(0,0,0,0.3)',
          }} onClick={(e) => e.stopPropagation()}>
            <div style={{ fontSize: '15px', fontWeight: '600', textAlign: 'center', marginBottom: '8px' }}>删除该主题色？</div>
            <div style={{ fontSize: '12px', color: 'var(--text-3)', textAlign: 'center', marginBottom: '18px' }}>删除后不可恢复</div>
            <div style={{ display: 'flex', gap: '10px' }}>
              <button onClick={() => setConfirmDel(null)} style={{
                flex: 1, padding: '9px', borderRadius: '9px', border: 'none',
                background: 'var(--surface-fill)', color: 'var(--text-1)', fontWeight: '600', fontSize: '13px', cursor: 'pointer',
              }}>取消</button>
              <button onClick={() => handleDelete(confirmDel)} style={{
                flex: 1, padding: '9px', borderRadius: '9px', border: 'none',
                background: 'var(--danger)', color: 'var(--surface-card)', fontWeight: '600', fontSize: '13px', cursor: 'pointer',
              }}>确认删除</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/* ---- 五大模块色分区 ---- */
function ModuleColorSection({ onEdit }) {
  const [colors, setColors] = useState(() => getModuleColors());

  const refresh = () => setColors(getModuleColors());

  const handleReset = (key) => {
    resetModuleColor(key);
    applyModuleColors();
    refresh();
  };

  const handleResetAll = () => {
    resetAllModuleColors();
    applyModuleColors();
    refresh();
  };

  return (
    <div style={{
      borderTop: '1px solid var(--ink-100)', paddingTop: '12px', marginTop: '4px',
      display: 'flex', flexDirection: 'column', gap: '8px',
    }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <div style={{ fontSize: '13px', fontWeight: '600', color: 'var(--text-1)' }}>模块颜色</div>
        <button onClick={handleResetAll} style={{
          padding: '4px 10px', borderRadius: '7px', border: 'none',
          background: 'rgba(120,120,128,0.12)', color: 'var(--text-3)',
          fontSize: '11px', fontWeight: '500', cursor: 'pointer',
        }}>全部重置</button>
      </div>

      {/* 单行横排 5 个模块 chip */}
      <div style={{ display: 'flex', gap: '5px' }}>
        {Object.values(colors).map(m => {
          const isDefault = m.hex === m.default;
          return (
            <div key={m.key} onClick={() => onEdit(m.hex, m.label, m.key)} style={{
              flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '3px',
              padding: '6px 4px', borderRadius: '8px', background: 'var(--surface-fill)',
              cursor: 'pointer', transition: 'all 0.15s', position: 'relative',
            }}>
              <div style={{
                width: '16px', height: '16px', borderRadius: '50%', flexShrink: 0,
                background: m.hex, boxShadow: 'inset 0 1px 2px rgba(255,255,255,0.25)',
              }} />
              <span style={{ fontSize: '11px', fontWeight: '600', color: 'var(--text-1)' }}>{m.label}</span>
              <span style={{
                fontSize: '10.5px', color: 'var(--text-3)',
                whiteSpace: 'nowrap',
              }}>{m.hex.toUpperCase()}</span>
              {/* 非默认色：右上角重置点 */}
              {!isDefault && (
                <button onClick={(e) => { e.stopPropagation(); handleReset(m.key); }} style={{
                  position: 'absolute', top: '2px', right: '2px',
                  width: '14px', height: '14px', borderRadius: '50%', border: 'none',
                  background: 'rgba(120,120,128,0.2)', cursor: 'pointer',
                  display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--text-3)',
                }} title="重置">
                  <svg width="8" height="8" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><polyline points="1 4 1 10 7 10"/><path d="M3.51 15a9 9 0 1 0 2.13-9.36L1 10"/></svg>
                </button>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/* ---- 主题新增/编辑弹窗 ---- */
function ThemeEditorModal({ mode, initialHex, initialLabel, editKey, moduleKey, onSave, onClose }) {
  const [hex, setHex] = useState(initialHex || '#007AFF');
  const [label, setLabel] = useState(initialLabel || '');
  const valid = isValidHex(hex);
  // 派生预览色（内联，不依赖 theme.js 内部函数）
  const previewBg = valid ? `linear-gradient(135deg, ${hex} 0%, ${hex} 100%)` : 'var(--ink-disabled)';
  const previewMain = valid ? hex : 'var(--ink-disabled)';
  const previewRgb = valid ? (() => {
    const h = hex.replace('#', '');
    return `${parseInt(h.slice(0,2),16)},${parseInt(h.slice(2,4),16)},${parseInt(h.slice(4,6),16)}`;
  })() : '0,0,0';

  const handleHexInput = (v) => {
    let s = v.trim();
    if (s && !s.startsWith('#')) s = '#' + s;
    setHex(s);
  };

  return (
    <div style={{
      position: 'absolute', inset: 0, background: 'rgba(0,0,0,0.4)',
      display: 'flex', alignItems: 'center', justifyContent: 'center',
      zIndex: 10, borderRadius: '14px',
    }} onClick={onClose}>
      <div style={{
        background: 'var(--surface-card)', borderRadius: '14px', padding: '22px 20px', width: '380px',
        boxShadow: '0 20px 60px rgba(0,0,0,0.3)',
      }} onClick={(e) => e.stopPropagation()}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '16px' }}>
          <h4 style={{ margin: 0, fontSize: '15px', fontWeight: '600' }}>{moduleKey ? `编辑${initialLabel || '模块'}色` : (mode === 'edit' ? '编辑主题色' : '新增主题色')}</h4>
          <button onClick={onClose} style={{
            width: '24px', height: '24px', borderRadius: '50%', border: 'none',
            background: 'rgba(120,120,128,0.12)', cursor: 'pointer',
            display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--text-3)',
          }}>
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
          </button>
        </div>

        {/* 颜色码输入 + 取色器 */}
        <div style={{ marginBottom: '12px' }}>
          <label style={{ fontSize: '11px', fontWeight: '600', color: 'var(--text-3)', display: 'block', marginBottom: '5px' }}>颜色码</label>
          <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
            <input
              value={hex}
              onChange={(e) => handleHexInput(e.target.value)}
              placeholder="#007AFF"
              style={{
                flex: 1, padding: '8px 10px', borderRadius: '8px',
                border: valid ? '1px solid var(--ink-100)' : '1.5px solid var(--danger)',
                fontSize: '14px',
                outline: 'none', color: 'var(--text-1)', background: 'var(--surface-sunken)',
              }}
            />
            <div style={{
              width: '34px', height: '34px', borderRadius: '8px',
              border: '1px solid var(--ink-100)', overflow: 'hidden', flexShrink: 0,
            }}>
              <input
                type="color"
                value={valid ? hex : '#007AFF'}
                onChange={(e) => setHex(e.target.value)}
                style={{
                  width: '200%', height: '200%', border: 'none',
                  cursor: 'pointer', padding: 0, margin: '-50%',
                  background: 'none', display: 'block',
                }}
              />
            </div>
          </div>
          {!valid && <div style={{ fontSize: '11px', color: 'var(--danger)', marginTop: '4px' }}>格式无效，需 # + 6位十六进制</div>}
        </div>

        {/* 名称输入（模块色模式隐藏） */}
        {!moduleKey && (
        <div style={{ marginBottom: '14px' }}>
          <label style={{ fontSize: '11px', fontWeight: '600', color: 'var(--text-3)', display: 'block', marginBottom: '5px' }}>名称</label>
          <input
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder="如：克莱因蓝"
            style={{
              width: '100%', padding: '8px 10px', borderRadius: '8px',
              border: '1px solid var(--ink-100)', fontSize: '13px',
              outline: 'none', color: 'var(--text-1)', background: 'var(--surface-sunken)',
            }}
          />
        </div>
        )}

        {/* 效果预览（跟随输入 hex 实时渲染） */}
        <div style={{
          borderRadius: '10px', background: 'var(--surface-fill)', padding: '12px 14px',
          marginBottom: '16px', display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap',
        }}>
          <span style={{ fontSize: '11px', fontWeight: '600', color: 'var(--text-3)' }}>预览</span>
          <span style={{
            padding: '5px 14px', borderRadius: '8px', background: previewBg,
            color: 'var(--surface-card)', fontSize: '12px', fontWeight: '600',
            boxShadow: `0 2px 6px rgba(${previewRgb},0.25)`,
          }}>主按钮</span>
          <span style={{ fontSize: '12px', color: previewMain, fontWeight: '500' }}>链接</span>
          <span style={{
            width: '16px', height: '16px', borderRadius: '50%',
            background: previewMain, display: 'inline-flex',
            alignItems: 'center', justifyContent: 'center',
            color: 'var(--surface-card)',
          }}><IconCheck size={11} strokeWidth={3} /></span>
        </div>

        {/* 按钮 */}
        <div style={{ display: 'flex', gap: '10px' }}>
          <button onClick={onClose} style={{
            flex: 1, padding: '9px', borderRadius: '9px', border: 'none',
            background: 'var(--surface-fill)', color: 'var(--text-1)', fontWeight: '600', fontSize: '13px', cursor: 'pointer',
          }}>取消</button>
          <button
            onClick={() => onSave(hex, label || hex.toUpperCase(), editKey)}
            disabled={!valid}
            style={{
              flex: 1, padding: '9px', borderRadius: '9px', border: 'none',
              background: valid ? previewMain : 'var(--ink-disabled)', color: 'var(--surface-card)',
              fontWeight: '600', fontSize: '13px', cursor: valid ? 'pointer' : 'not-allowed',
            }}
          >{mode === 'edit' ? '保存' : '确认添加'}</button>
        </div>
      </div>
    </div>
  );
}

function AdminTab({
  invites, users, loading, newCode, busy, copied,
  onCreate, onDisable, onCopy, onBan, onUnban, ownerId,
}) {
  // 加载骨架：避免首屏闪现「还没有邀请码」的错误空态
  const SkelRows = () => (
    <div style={{ padding: '14px 16px', display: 'flex', flexDirection: 'column', gap: '14px' }}>
      {[0, 1, 2].map(i => (
        <div key={i} style={{ display: 'flex', gap: '12px' }}>
          <div className="set-skel" style={{ width: '18%' }} />
          <div className="set-skel" style={{ width: '30%' }} />
          <div className="set-skel" style={{ width: '14%' }} />
          <div className="set-skel" style={{ width: '22%' }} />
        </div>
      ))}
    </div>
  );
  // ====== 共用：卡片外壳（每张"邀请码管理/注册用户"外框） ======
  const card = {
    border: '1px solid var(--ink-100)',
    borderRadius: '12px',
    background: 'var(--surface-card)',
    overflow: 'hidden',
  };
  const header = {
    display: 'flex', alignItems: 'center', justifyContent: 'space-between',
    padding: '14px 16px', minHeight: '56px', borderBottom: '1px solid var(--ink-100)',
    background: 'var(--surface-sunken)',
  };
  const title = { fontSize: '14px', fontWeight: '600', color: 'var(--text-1)' };
  const primaryBtn = {
    padding: '7px 14px', borderRadius: '8px',
    background: busy ? 'var(--ink-disabled)' : 'var(--s-main)',
    color: 'var(--surface-card)', border: 'none', fontWeight: '600', fontSize: '13px',
    cursor: busy ? 'not-allowed' : 'pointer',
    boxShadow: busy ? 'none' : '0 1px 3px rgba(var(--s-rgb),0.28)',
    transition: 'all 0.15s', display: 'inline-flex', alignItems: 'center', gap: '6px',
  };
  /* ===== 表格栅格：列宽用 minmax(0,…) 才能让长邮箱在轨道内省略，
     否则 fr 的隐式最小宽度 = 内容宽度，长文本会把整列撑开并压到相邻列上。
     邀请码列宽贴内容（88px），多余空间全部让给邮箱列；状态/操作窄列居中 ===== */
  const INVITE_COLS = '88px 76px minmax(0, 2.1fr) 90px 64px';
  const INVITE_MIN_W = 500;
  const USER_COLS = '30px minmax(0, 2fr) minmax(0, 1fr) 84px 64px 64px';
  const USER_MIN_W = 520;
  const thRow = {
    display: 'grid', alignItems: 'center', columnGap: '10px',
    padding: '9px 16px', minHeight: '34px',
    fontSize: '11.5px', color: 'var(--text-3)', fontWeight: '500',
    background: 'var(--surface-sunken)', borderBottom: '1px solid var(--hairline-faint)',
    whiteSpace: 'nowrap',
  };
  const tr = {
    display: 'grid', alignItems: 'center', columnGap: '10px',
    padding: '10px 16px', minHeight: '48px',
    borderBottom: '1px solid var(--hairline-faint)',
    fontSize: '13px', color: 'var(--text-1)',
    transition: 'background .12s',
  };
  // 文本单元格：撑满轨道 + 单行省略（配合 minmax(0,…) 才生效）
  const tdText = {
    minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
  };
  const tdNum = { ...tdText, fontVariantNumeric: 'tabular-nums' };
  const codeMono = {
    fontFamily: 'SF Mono, Menlo, Consolas, monospace', fontWeight: 600, letterSpacing: '0.04em',
    minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
    display: 'inline-flex', alignItems: 'center', gap: '5px', cursor: 'pointer',
  };
  /* 状态徽章：浅底色 + 同系深字（软性徽章），替代原来的实心深色底——
     表格一屏多枚徽章时，实心块视觉噪音大，浅底只在需要处轻提示 */
  const pill = (softBg, textColor) => ({
    display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
    fontSize: '11px', fontWeight: 600, color: textColor,
    padding: '2px 9px', borderRadius: '999px', background: softBg, whiteSpace: 'nowrap',
    minWidth: '48px', boxSizing: 'border-box', lineHeight: '17px',
  });
  const PILL_OK = ['rgba(var(--success-rgb),0.13)', 'var(--success)'];
  const PILL_MAIN = ['rgba(var(--s-rgb),0.11)', 'var(--s-main)'];
  const PILL_WARN = ['rgba(var(--warning-rgb),0.15)', 'var(--warning-text)'];
  const PILL_DANGER = ['rgba(var(--danger-rgb),0.10)', 'var(--danger)'];
  const PILL_GRAY = ['rgba(120,120,128,0.13)', 'var(--text-3)'];
  /* 操作按钮：两表统一高度/最小宽度，右端对齐后形成一条竖线 */
  const actionBtn = {
    height: '27px', minWidth: '56px', padding: '0 12px', borderRadius: '7px', border: 'none',
    fontSize: '12px', fontWeight: '600', cursor: 'pointer', whiteSpace: 'nowrap',
    display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
    transition: 'all 0.15s',
  };
  const dangerBtn = {
    ...actionBtn,
    background: 'rgba(var(--danger-rgb),0.09)', color: 'var(--danger)',
  };
  const successBtn = {
    ...actionBtn,
    background: 'rgba(var(--success-rgb),0.10)', color: 'var(--success)',
  };
  const disabledBtn = {
    ...dangerBtn,
    opacity: 0.4, cursor: 'not-allowed', background: 'var(--surface-fill)', color: 'var(--text-3)',
  };
  const empty = (emoji, line1, line2) => ({
    padding: '32px 24px', textAlign: 'center', color: 'var(--text-3)', fontSize: '13px',
  });

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
      {/* ===========================================================
            上半卡片：邀请码管理（标题 + 生成按钮同栏）
           =========================================================== */}
      <div style={card}>
        {/* Header：标题 + 「+ 生成邀请码」同栏，不再单独一行灰块（方案 A 要求） */}
        <div style={header}>
          <div style={{ display: 'flex', alignItems: 'baseline', gap: '8px' }}>
            <span style={title}>邀请码管理</span>
            <span style={{ fontSize: '12px', color: 'var(--text-3)' }}>共 {invites.length} 条</span>
          </div>
          <button onClick={onCreate} disabled={busy} style={primaryBtn}>
            {busy ? '生成中...' : '+ 生成邀请码'}
          </button>
        </div>

        {/* 新邀请码成功条（压缩高度：padding 12px，字号 20px，紧跟 Header 下方） */}
        {newCode && (
          <div style={{
            padding: '12px 16px', background: 'var(--success-soft)',
            borderBottom: '1px solid var(--success-border)',
            display: 'flex', alignItems: 'center', justifyContent: 'space-between',
            gap: '12px',
          }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '12px', minWidth: 0, flex: 1 }}>
              <span style={{
                fontSize: '12px', color: 'var(--success)', fontWeight: 700, flexShrink: 0,
              }}>✨ 新邀请码 · 一次有效</span>
              <code style={{
                fontSize: '20px', fontWeight: 700, color: 'var(--text-1)',
                letterSpacing: '3px',
                fontFamily: 'SF Mono, Menlo, monospace',
                whiteSpace: 'nowrap',
              }}>{newCode}</code>
            </div>
            <button onClick={() => onCopy(newCode)} style={{
              padding: '5px 12px', borderRadius: '7px', background: 'var(--surface-card)',
              border: '1px solid var(--success)', color: 'var(--success)',
              fontSize: '12px', fontWeight: 700, cursor: 'pointer', flexShrink: 0,
            }}>{copied === newCode
              ? <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}><IconCheck size={12} strokeWidth={2.6} />已复制</span>
              : '复制'}</button>
          </div>
        )}

        {/* 表格头 + 行（5 列：邀请码 / 状态 / 使用人 / 创建时间 / 操作） */}
        {loading ? (
          <SkelRows />
        ) : invites.length === 0 ? (
          <div style={empty()}>
            <div style={{ fontSize: '28px', marginBottom: '6px' }}>🎟️</div>
            <div style={{ fontWeight: 500, color: 'var(--text-2)' }}>还没有邀请码</div>
            <div style={{ marginTop: '4px', fontSize: '12px', color: 'var(--text-3)' }}>
              点击右上角「+ 生成邀请码」开始邀请朋友注册
            </div>
          </div>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <div style={{ minWidth: INVITE_MIN_W }}>
              <div style={{ ...thRow, gridTemplateColumns: INVITE_COLS }}>
                <div>邀请码</div>
                <div style={{ textAlign: 'center' }}>状态</div>
                <div>使用人</div>
                <div>创建时间</div>
                <div style={{ textAlign: 'center' }}>操作</div>
              </div>
              {invites.map((c, i) => {
                const isUsed = !!c.is_used;
                const isDisabled = !!c.is_disabled;
                const statusLabel = isDisabled ? '已禁用' : isUsed ? '已使用' : '未使用';
                const statusPill = isDisabled ? PILL_GRAY : isUsed ? PILL_MAIN : PILL_OK;
                const isLast = i === invites.length - 1;
                return (
                  <div
                    key={c.id}
                    style={{
                      ...tr,
                      gridTemplateColumns: INVITE_COLS,
                      borderBottom: isLast ? 'none' : tr.borderBottom,
                      background: 'var(--surface-card)',
                    }}
                    onMouseEnter={(e) => (e.currentTarget.style.background = 'var(--surface-sunken)')}
                    onMouseLeave={(e) => (e.currentTarget.style.background = 'var(--surface-card)')}
                  >
                    {/* 邀请码本身是高频复制对象：点击即复制，成功后就地出现勾 */}
                    <code
                      onClick={() => onCopy(c.code)}
                      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onCopy(c.code); } }}
                      role="button"
                      tabIndex={0}
                      title={copied === c.code ? '已复制' : '点击复制邀请码'}
                      style={{ ...codeMono, color: copied === c.code ? 'var(--success)' : 'var(--text-1)' }}
                    >
                      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{c.code}</span>
                      {copied === c.code && <IconCheck size={11} strokeWidth={2.8} />}
                    </code>
                    <div style={{ textAlign: 'center' }}>
                      <span style={pill(...statusPill)}>{statusLabel}</span>
                    </div>
                    <div
                      style={{
                        ...tdText, fontSize: '12.5px',
                        color: c.used_by_email ? 'var(--text-1)' : 'var(--text-3)',
                      }}
                      title={c.used_by_email || ''}
                    >
                      {c.used_by_email || '—'}
                    </div>
                    <div style={{ ...tdNum, fontSize: '12.5px', color: 'var(--text-3)' }}>
                      {c.created_at
                        ? new Date(c.created_at).toLocaleString('zh-CN', {
                            month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
                          })
                        : '—'}
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'center' }}>
                      {!isUsed && !isDisabled
                        ? <button onClick={() => onDisable(c.id)} style={dangerBtn}>禁用</button>
                        : <span style={{ fontSize: '12px', color: 'var(--text-3)' }}>—</span>}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* ===========================================================
            下半卡片：注册用户（表格化 + owner 高亮不可禁用）
           =========================================================== */}
      <div style={card}>
        <div style={header}>
          <div style={{ display: 'flex', alignItems: 'baseline', gap: '8px' }}>
            <span style={title}>注册用户</span>
            <span style={{ fontSize: '12px', color: 'var(--text-3)' }}>共 {users.length} 人</span>
          </div>
        </div>

        {loading ? (
          <SkelRows />
        ) : users.length === 0 ? (
          <div style={empty()}>
            <div style={{ fontSize: '28px', marginBottom: '6px' }}>👥</div>
            <div style={{ fontWeight: 500, color: 'var(--text-2)' }}>还没有注册用户</div>
            <div style={{ marginTop: '4px', fontSize: '12px', color: 'var(--text-3)' }}>
              先在上方生成邀请码，朋友注册后会自动出现在这里
            </div>
          </div>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <div style={{ minWidth: USER_MIN_W }}>
              <div style={{ ...thRow, gridTemplateColumns: USER_COLS }}>
                <div />
                <div>账号</div>
                <div>昵称 / 注册时间</div>
                <div>最近登录</div>
                <div style={{ textAlign: 'center' }}>状态</div>
                <div style={{ textAlign: 'center' }}>操作</div>
              </div>
              {users.map((u, i) => {
                const isOwner = ownerId && String(u.user_id || u.id) === String(ownerId);
                const banned = !!u.is_banned;
                const initial = ((u.username || u.email || '?')[0] || '?').toUpperCase();
                const isLast = i === users.length - 1;
                const rowBg = banned ? 'rgba(var(--danger-rgb),0.04)' : 'var(--surface-card)';
                return (
                  <div
                    key={u.user_id || u.id}
                    style={{
                      ...tr,
                      gridTemplateColumns: USER_COLS,
                      borderBottom: isLast ? 'none' : tr.borderBottom,
                      background: rowBg,
                    }}
                    onMouseEnter={(e) => (e.currentTarget.style.background = banned ? 'rgba(var(--danger-rgb),0.06)' : 'var(--surface-sunken)')}
                    onMouseLeave={(e) => (e.currentTarget.style.background = rowBg)}
                  >
                    <div style={{
                      width: '28px', height: '28px', borderRadius: '999px',
                      background: banned ? 'var(--text-3)' : 'var(--s-main)',
                      color: 'var(--surface-card)', display: 'flex', alignItems: 'center', justifyContent: 'center',
                      fontSize: '12px', fontWeight: 700, justifySelf: 'start',
                    }}>{initial}</div>
                    <div style={{ ...tdText, fontWeight: 500, color: 'var(--text-1)' }} title={u.email || ''}>
                      {u.email}
                    </div>
                    <div style={{ ...tdText, fontSize: '12.5px', lineHeight: 1.45 }}>
                      <div style={{ color: 'var(--text-2)', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                        {u.username || '—'}
                      </div>
                      <div style={{ ...tdNum, color: 'var(--text-3)' }}>
                        {u.created_at
                          ? new Date(u.created_at).toLocaleDateString('zh-CN', {
                              year: 'numeric', month: '2-digit', day: '2-digit',
                            })
                          : '—'}
                      </div>
                    </div>
                    <div style={{ ...tdNum, fontSize: '12.5px', color: 'var(--text-3)' }}>
                      {u.last_login
                        ? new Date(u.last_login).toLocaleString('zh-CN', {
                            month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
                          })
                        : '—'}
                    </div>
                    <div style={{ textAlign: 'center' }}>
                      {isOwner
                        ? <span style={pill(...PILL_WARN)}>所有者</span>
                        : banned
                          ? <span style={pill(...PILL_DANGER)}>已禁用</span>
                          : <span style={pill(...PILL_OK)}>正常</span>}
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'center' }}>
                      {isOwner
                        ? <button disabled style={disabledBtn} title="所有者账号不可被禁用">禁用</button>
                        : banned
                          ? <button onClick={() => onUnban(u.user_id || u.id)} disabled={busy} style={successBtn}>解禁</button>
                          : <button onClick={() => onBan(u.user_id || u.id)} disabled={busy} style={dangerBtn}>禁用</button>}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}


/* ---- AI 推送授权（GitHub PAT 托管，仅 owner）----
   布局原则：高频操作上浮——授权主卡置顶（Switch 状态即操作、推送指令预览含内嵌
   授权码、全页唯一主按钮「复制推送指令」）；PAT 托管压缩为行卡（更新/删除为文字链接）；
   安全说明降为一行脚注（可展开）。 */
// 授权码有效期选项（与后端 GRANT_TTL_HOURS 对应：24 小时 / 1 个月 / 3 个月）
const TTL_OPTIONS = [
  { hours: 24, label: '1 天' },
  { hours: 720, label: '1 个月' },
  { hours: 2160, label: '3 个月' },
];

// 发给 AI 的完整推送指令（授权码已内含，AI 无需单独拿到 code 文本）
// 话术设计：①仓库用 owner/repo 定位（跨沙盒环境通用，不硬编码本地路径，未 clone 可自行 clone）
//   ②指明响应字段名 pat ③credential helper 防 PAT 落进 URL/命令行/进程列表
//   ④交代后续动作（验证推送 + 以后自动推送）⑤失效兜底：向用户要新码而不是瞎试
function buildGithubInstruction(code) {
  return `完成 GitHub 推送授权（仓库 isenworks/isen-workspace，推 origin main）：
① POST \`https://ethan-workspace.pages.dev/api/github/issueGrant\`
   body {"grant_code":"${code}"}，响应里的 pat 字段即 GitHub 凭证
② 将 pat 配置进 git credential helper（勿内嵌到 URL/命令行）
③ 沙盒无此仓库则先 git clone；有未提交改动则 commit 并 push 验证；以后每次改完代码自动 commit+push
若接口返回授权码无效/过期：停止操作，向我要新授权码`;
}

function fmtRemain(ms) {
  if (ms <= 0) return '已过期';
  const m = Math.floor(ms / 60000);
  if (m < 60) return `${m} 分钟`;
  const h = Math.floor(m / 60);
  if (h < 48) return `${h} 小时 ${m % 60} 分`;
  return `${Math.floor(h / 24)} 天 ${h % 24} 小时`;
}

function fmtDate(iso) {
  try {
    return new Date(iso).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
  } catch { return ''; }
}

function GithubTab() {
  const toast = useToast();
  const [status, setStatus] = useState(null);
  const [pat, setPat] = useState('');
  const [patInputOpen, setPatInputOpen] = useState(false); // 「更新」点开才显示输入框，平时不占空间
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [grantCode, setGrantCode] = useState(null); // { code, expires_at } 仅开启那一刻持有
  const [ttlHours, setTtlHours] = useState(24);
  const [copied, setCopied] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [showDetails, setShowDetails] = useState(false);
  const [, setTick] = useState(0); // 授权窗口内每 30s 重渲染刷新剩余时间

  async function load() {
    try {
      const r = await API.github.status();
      setStatus(r);
      if (r.grant?.ttl_hours) setTtlHours(r.grant.ttl_hours);
      if (!r.grant?.enabled) setGrantCode(null);
    } catch (e) { setErr(e.message); }
  }

  useEffect(() => { load(); }, []);

  useEffect(() => {
    const t = setInterval(() => setTick(v => v + 1), 30000);
    return () => clearInterval(t);
  }, []);

  function copyText(text) {
    const done = () => { setCopied(true); setTimeout(() => setCopied(false), 1500); };
    const fallback = () => {
      try {
        const ta = document.createElement('textarea');
        ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
        document.body.appendChild(ta); ta.select();
        document.execCommand('copy'); document.body.removeChild(ta);
        done();
      } catch { toast.info('复制失败，请手动复制'); }
    };
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(text).then(done).catch(fallback);
    } else fallback();
  }

  async function handleSavePat() {
    setErr('');
    const p = pat.trim();
    if (!p) return;
    try {
      setBusy(true);
      const r = await API.github.setToken(p);
      setPat('');
      setPatInputOpen(false);
      toast.success(`PAT 已验证并加密保存（GitHub 账号：${r.pat_login || '未知'}）`);
      load();
    } catch (e) { setErr(e.message); }
    finally { setBusy(false); }
  }

  // 开/关授权；开启时按 ttl 生成新授权码（切换时长 = 重新生成），并自动复制推送指令
  async function handleToggleGrant(enabled, ttl = ttlHours) {
    setErr('');
    try {
      setBusy(true);
      const r = await API.github.toggleGrant(enabled, ttl);
      if (r.grant?.enabled && r.grant?.code) {
        setGrantCode({ code: r.grant.code, expires_at: r.grant.expires_at });
        if (r.grant.ttl_hours) setTtlHours(r.grant.ttl_hours);
        copyText(buildGithubInstruction(r.grant.code));
        toast.success('授权码已生成，推送指令已复制');
      } else {
        setGrantCode(null);
        toast.info('推送授权已关闭');
      }
      load();
    } catch (e) { setErr(e.message); }
    finally { setBusy(false); }
  }

  async function handleClearPat() {
    setErr('');
    try {
      setBusy(true);
      await API.github.clearToken();
      setConfirmClear(false);
      setGrantCode(null);
      setPatInputOpen(false);
      toast.info('托管的 PAT 已彻底删除');
      load();
    } catch (e) { setErr(e.message); }
    finally { setBusy(false); }
  }

  const inputStyle = {
    flex: 1, padding: '9px 12px', borderRadius: '9px', minWidth: 0,
    border: '1px solid var(--ink-100)', fontSize: '13px',
    outline: 'none', color: 'var(--text-1)', background: 'var(--surface-card)',
    fontFamily: 'SF Mono, Menlo, monospace',
  };
  const saveBtnStyle = (disabled) => ({
    padding: '8px 16px', borderRadius: '9px', border: 'none', flexShrink: 0,
    background: disabled ? 'var(--ink-disabled)' : 'var(--s-main)',
    color: 'var(--surface-card)', fontWeight: 600, fontSize: '13px',
    cursor: disabled ? 'not-allowed' : 'pointer',
  });
  const linkBtnStyle = {
    border: 'none', background: 'none', padding: 0,
    fontSize: '12px', fontWeight: 600, color: 'var(--s-main)', cursor: 'pointer',
  };

  const configured = !!status?.configured;
  const grantOn = !!status?.grant?.enabled;
  const remainMs = grantCode ? grantCode.expires_at - Date.now() : 0;
  const expired = grantCode && remainMs <= 0;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
      {err && (
        <div style={{
          padding: '10px 14px', fontSize: '13px', color: 'var(--danger)',
          background: 'var(--danger-soft)', borderRadius: '8px', border: '1px solid var(--danger-border)',
        }}>{err}</div>
      )}

      {/* ============ 主卡：AI 推送授权（日常高频，置顶） ============ */}
      <div style={{
        border: '1.5px solid var(--s-main)', borderRadius: '12px',
        background: 'var(--surface-card)', padding: '16px',
        display: 'flex', flexDirection: 'column', gap: '12px',
      }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <span style={{ fontSize: '15px', fontWeight: 700, color: 'var(--text-1)' }}>AI 推送授权</span>
          {/* Switch：状态即操作，替代「开启中」标签 + 「关闭授权」按钮的组合 */}
          <button
            role="switch" aria-checked={grantOn}
            disabled={!configured || busy}
            onClick={() => handleToggleGrant(!grantOn)}
            title={!configured ? '请先保存 GitHub PAT' : grantOn ? '关闭推送授权' : '开启推送授权'}
            style={{
              position: 'relative', width: '44px', height: '26px', borderRadius: '999px',
              border: 'none', padding: 0, flexShrink: 0,
              background: grantOn ? 'var(--s-main)' : 'var(--ink-100)',
              opacity: !configured || busy ? 0.5 : 1,
              cursor: !configured || busy ? 'not-allowed' : 'pointer',
              transition: 'background .12s',
            }}>
            <span style={{
              position: 'absolute', top: '3px', left: grantOn ? '21px' : '3px',
              width: '20px', height: '20px', borderRadius: '50%', background: 'var(--surface-card)',
              boxShadow: '0 1px 3px rgba(0,0,0,.2)', transition: 'left .12s',
            }} />
          </button>
        </div>

        {!configured ? (
          <div style={{ fontSize: '12px', color: 'var(--text-3)', lineHeight: 1.7 }}>
            先在下方保存 GitHub PAT，再回到这里开启推送授权。
          </div>
        ) : !grantOn ? (
          <div style={{ fontSize: '12px', color: 'var(--text-3)', lineHeight: 1.7 }}>
            打开开关生成授权码，点「复制推送指令」发给小亦Ai，即可在全新沙盒完成 git push；
            推送完成后关闭开关立即断电。
          </div>
        ) : (
          <>
            {/* 状态行（含审计） */}
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '13px', color: 'var(--text-1)' }}>
              <span style={{ width: '8px', height: '8px', borderRadius: '50%', background: 'var(--success)', display: 'inline-block', flexShrink: 0 }} />
              授权中
              {grantCode && !expired ? ` · 剩余 ${fmtRemain(remainMs)}` : ''}
              {status?.grant?.issued_count > 0 ? ` · 已签发 ${status.grant.issued_count} 次` : ''}
            </div>

            {grantCode && !expired ? (
              <>
                {/* 推送指令预览：所见即所复制（授权码已内嵌话术），剪贴板被拦截时可手动选中 */}
                <div style={{
                  padding: '10px 12px', borderRadius: '8px', background: 'var(--warning-soft)', border: '1px solid var(--warning-border)',
                  fontFamily: 'SF Mono, Menlo, monospace', fontSize: '11px', lineHeight: 1.7,
                  whiteSpace: 'pre-wrap', wordBreak: 'break-all', color: 'var(--text-2)',
                }}>
                  {buildGithubInstruction(grantCode.code)}
                </div>
                <div style={{ fontSize: '10px', color: 'var(--warning-text)', fontWeight: 600, textAlign: 'center' }}>
                  ⏳ {fmtRemain(remainMs)}内有效 · 关闭开关立即作废 · 生成时已自动复制
                </div>

                {/* 有效期选择（切换将重新生成授权码） */}
                <div>
                  <div style={{ fontSize: '11px', color: 'var(--text-3)', marginBottom: '6px' }}>授权码有效期（切换将重新生成授权码）</div>
                  <div style={{ display: 'flex', gap: '8px' }}>
                    {TTL_OPTIONS.map((o) => (
                      <button key={o.hours} onClick={() => o.hours !== ttlHours && handleToggleGrant(true, o.hours)}
                        disabled={busy} style={{
                          flex: 1, padding: '6px 0', borderRadius: '8px',
                          border: o.hours === ttlHours ? 'none' : '1px solid var(--ink-100)',
                          background: o.hours === ttlHours ? 'var(--s-main)' : 'var(--surface-card)',
                          color: o.hours === ttlHours ? 'var(--surface-card)' : 'var(--text-2)',
                          fontSize: '12px', fontWeight: 600,
                          cursor: busy ? 'not-allowed' : 'pointer',
                        }}>{o.label}</button>
                    ))}
                  </div>
                </div>

                {/* 全页唯一主按钮：推送指令已内含授权码，无需单独复制 code */}
                <button onClick={() => copyText(buildGithubInstruction(grantCode.code))} style={{
                  padding: '10px 16px', borderRadius: '10px', border: 'none',
                  background: 'var(--s-main)', color: 'var(--surface-card)', fontWeight: 600, fontSize: '13px',
                  cursor: 'pointer', boxShadow: '0 1px 3px rgba(var(--s-rgb),0.28)',
                }}>{copied
                  ? <span style={{ display: 'inline-flex', alignItems: 'center', gap: '5px' }}><IconCheck size={13} strokeWidth={2.6} />已复制，发给 AI 即可</span>
                  : '复制推送指令发给 AI'}</button>
              </>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                <div style={{ fontSize: '12px', color: 'var(--text-3)', lineHeight: 1.7 }}>
                  {expired ? '授权码已过期。' : '授权开启中，但授权码只在开启那一刻生成，不会重现；新会话的 AI 需要新授权码才能推送。'}
                </div>
                {/* 一键重新生成（等价于关→开，但免去两步操作），成功后自动复制推送指令 */}
                <button onClick={() => handleToggleGrant(true, ttlHours)} disabled={busy} style={{
                  padding: '10px 16px', borderRadius: '10px', border: 'none',
                  background: 'var(--s-main)', color: 'var(--surface-card)', fontWeight: 600, fontSize: '13px',
                  cursor: busy ? 'not-allowed' : 'pointer', opacity: busy ? 0.6 : 1,
                }}>{busy ? '生成中…' : '重新生成授权码'}</button>
              </div>
            )}
          </>
        )}
      </div>

      {/* ============ 次卡：GitHub PAT 托管（一次性配置，压缩为一行） ============ */}
      <div style={{
        border: '1px solid var(--ink-100)', borderRadius: '12px',
        background: 'var(--surface-card)', padding: '16px',
        display: 'flex', flexDirection: 'column', gap: '10px',
      }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <span style={{ fontSize: '14px', fontWeight: 700, color: 'var(--text-1)' }}>
            GitHub PAT{configured ? ' · 已托管' : ''}
          </span>
          {configured && (
            <div style={{ display: 'flex', gap: '14px' }}>
              <button onClick={() => setPatInputOpen(v => !v)} disabled={busy} style={linkBtnStyle}>
                {patInputOpen ? '收起' : '更新'}
              </button>
              <button
                onClick={() => { if (!confirmClear) { setConfirmClear(true); setTimeout(() => setConfirmClear(false), 3000); } else handleClearPat(); }}
                disabled={busy} style={{
                  ...linkBtnStyle,
                  color: confirmClear ? 'var(--danger)' : 'rgba(var(--danger-rgb),0.75)',
                  fontWeight: confirmClear ? 700 : 600,
                }}>{confirmClear ? '确认删除？' : '删除'}</button>
            </div>
          )}
        </div>

        {configured ? (
          <>
            <div style={{ display: 'flex', alignItems: 'baseline', gap: '8px', flexWrap: 'wrap' }}>
              <code style={{ fontSize: '13px', fontWeight: 600, color: 'var(--text-1)', fontFamily: 'SF Mono, Menlo, monospace' }}>{status.mask}</code>
              <span style={{ fontSize: '11px', color: 'var(--text-3)' }}>
                {status.pat_login || '—'}{status.updated_at ? ` · ${fmtDate(status.updated_at)} 保存` : ''}
              </span>
            </div>
            {patInputOpen && (
              <div style={{ display: 'flex', gap: '8px' }}>
                <input
                  type="password" value={pat} onChange={(e) => setPat(e.target.value)}
                  placeholder="粘贴新的 PAT 覆盖更新（会自动作废当前授权）"
                  style={inputStyle} autoComplete="off"
                />
                <button onClick={handleSavePat} disabled={busy || !pat.trim()} style={saveBtnStyle(busy || !pat.trim())}>
                  {busy ? '验证中...' : '验证并保存'}
                </button>
              </div>
            )}
          </>
        ) : (
          <>
            <div style={{ display: 'flex', gap: '8px' }}>
              <input
                type="password" value={pat} onChange={(e) => setPat(e.target.value)}
                placeholder="粘贴 GitHub PAT（建议 fine-grained，仅本仓库 + Contents 读写）"
                style={inputStyle} autoComplete="off"
              />
              <button onClick={handleSavePat} disabled={busy || !pat.trim()} style={saveBtnStyle(busy || !pat.trim())}>
                {busy ? '验证中...' : '验证并保存'}
              </button>
            </div>
            <div style={{ fontSize: '11px', color: 'var(--text-3)', lineHeight: 1.6 }}>
              保存后经 GitHub 验证并 AES-GCM 加密落库（密钥在 Cloudflare Secrets），界面只显示掩码。
            </div>
          </>
        )}
      </div>

      {/* ============ 脚注：三层防护（一行 + 可展开详情） ============ */}
      <div style={{
        display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px',
        padding: '0 4px', fontSize: '11px', color: 'var(--text-3)',
      }}>
        <span>🔒 三层防护：加密存储 · 时限授权码 · 最小权限兜底</span>
        <button onClick={() => setShowDetails(v => !v)} style={{ ...linkBtnStyle, fontSize: '11px', flexShrink: 0 }}>
          {showDetails ? '收起 ▴' : '展开详情 ▾'}
        </button>
      </div>
      {showDetails && (
        <div style={{
          padding: '12px 14px', borderRadius: '10px', background: 'var(--surface-fill)',
          fontSize: '11px', color: 'var(--text-3)', lineHeight: 1.8,
        }}>
          1. <b style={{ color: 'var(--text-2)' }}>加密存储</b>：PAT 以 AES-GCM 密文落库，密钥在 Cloudflare Secrets，拖库拿到的只是密文；<br />
          2. <b style={{ color: 'var(--text-2)' }}>时限授权码</b>：发给 AI 的是有时效的随机授权码，过期或关闭开关立即作废（即使对话泄露，过时即废）；<br />
          3. <b style={{ color: 'var(--text-2)' }}>最小权限兜底</b>：建议 fine-grained PAT 仅授权本仓库 + Contents 读写，最坏情况泄露影响面可控。
        </div>
      )}
    </div>
  );
}

function BackupSection() {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [last, setLast] = useState(null);

  const handleExport = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const r = await exportFullBackup();
      setLast(r);
      const total = Object.values(r.serverCounts).reduce((s, n) => s + n, 0);
      if (r.errors.length) {
        toast.error(`备份已导出，但有 ${r.errors.length} 张表读取失败（详见浏览器控制台）`);
        console.warn('[备份] 未能导出的项：', r.errors);
      } else {
        toast.success(`备份已导出：服务端 ${total} 条记录 · 本地 ${r.localCount} 项设置`);
      }
    } catch (e) {
      toast.error('备份失败：' + ((e && e.message) || '未知错误'));
    } finally {
      setBusy(false);
    }
  };

  const total = last ? Object.values(last.serverCounts).reduce((s, n) => s + n, 0) : 0;

  return (
    <div style={{
      padding: '16px', borderRadius: '12px', background: 'var(--surface-card)',
      border: '1px solid var(--ink-100)',
    }}>
      <div style={{ fontSize: '14px', fontWeight: '600', color: 'var(--text-1)', marginBottom: '6px' }}>
        导出全量备份
      </div>
      <div style={{ fontSize: '12px', color: 'var(--text-3)', lineHeight: 1.7, marginBottom: '14px' }}>
        把服务端全部业务数据（日程 · 习惯与打卡 · 收集箱 · 每日复盘 · 回收站 · 财务 · 种植）
        与浏览器本地设置（主题 · 模块色 · 年度规划 · AI 数据 · 布局偏好）打包成一个 JSON 文件下载。
        只读取，不会修改任何数据。
      </div>
      <button
        onClick={handleExport}
        disabled={busy}
        style={{
          padding: '9px 18px', borderRadius: '9px', border: 'none',
          background: busy ? 'rgba(120,120,128,0.15)' : 'var(--s-main)',
          color: busy ? 'var(--text-3)' : 'var(--surface-card)',
          fontSize: '13px', fontWeight: '600',
          cursor: busy ? 'default' : 'pointer',
          transition: 'all 0.15s',
        }}
      >
        {busy ? '正在导出…' : '导出全量备份'}
      </button>
      {last && (
        <div style={{ fontSize: '11px', color: 'var(--text-3)', marginTop: '10px', lineHeight: 1.6 }}>
          已导出 <b style={{ color: 'var(--text-2)' }}>{last.fileName}</b>
          <br />
          服务端 {total} 条记录 · 本地 {last.localCount} 项设置
        </div>
      )}
    </div>
  );
}

function RestoreSection() {
  const toast = useToast();
  const fileRef = useRef(null);
  const [payload, setPayload] = useState(null);
  const [fileName, setFileName] = useState('');
  const [current, setCurrent] = useState(null);
  const [busy, setBusy] = useState(false);
  const [acked, setAcked] = useState(false);

  const bakTables = (payload && payload.server && payload.server.tables) || {};
  const keys = Object.keys(bakTables);
  const curCounts = current || null;
  const changed = keys.filter((k) => !curCounts || (bakTables[k] || []).length !== (curCounts[k] || 0));
  const localCount = payload && payload.localStorage ? Object.keys(payload.localStorage).length : 0;

  const onFile = async (e) => {
    const f = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!f) return;
    setPayload(null); setCurrent(null); setAcked(false); setFileName('');
    let text = '';
    try { text = await f.text(); } catch { toast.error('文件读取失败'); return; }
    const parsed = parseBackupFile(text);
    if (parsed.error) { toast.error(parsed.error); return; }
    setPayload(parsed.data);
    setFileName(f.name);
    try {
      const cur = await API.backup.export();
      setCurrent((cur && cur.counts) || {});
    } catch { setCurrent(null); }
  };

  const run = async () => {
    if (!payload || !acked || busy) return;
    setBusy(true);
    try {
      // 还原前自动留档，覆盖前先给一份「后悔药」
      const snap = await exportFullBackup();
      toast.info(`已自动留档当前数据：${snap.fileName}`);
      const r = await restoreFullBackup(payload);
      if (r.errors.length) {
        toast.error(`还原完成，但 ${r.errors.length} 张表失败（详见浏览器控制台）`);
        console.warn('[还原] 失败项：', r.errors);
      } else {
        const total = r.restored.reduce((s, x) => s + (x.rows || 0), 0);
        toast.success(`还原完成：服务端 ${total} 条记录 · 本地 ${r.localCount} 项设置，正在刷新…`);
      }
      setTimeout(() => location.reload(), 1500);
    } catch (e) {
      toast.error('还原失败：' + ((e && e.message) || '未知错误'));
    } finally {
      setBusy(false);
    }
  };

  const secondaryBtn = {
    padding: '9px 18px', borderRadius: '9px', border: '1px solid var(--ink-100)',
    background: 'var(--surface-card)', color: 'var(--text-1)', fontSize: '13px', fontWeight: '600',
    cursor: busy ? 'default' : 'pointer',
  };

  return (
    <div style={{ padding: '16px', borderRadius: '12px', background: 'var(--surface-card)', border: '1px solid var(--ink-100)' }}>
      <div style={{ fontSize: '14px', fontWeight: '600', color: 'var(--text-1)', marginBottom: '6px' }}>
        从备份还原
      </div>
      <div style={{ fontSize: '12px', color: 'var(--text-3)', lineHeight: 1.7, marginBottom: '14px' }}>
        选择之前导出的备份文件，把服务端数据与本地设置还原到备份时的状态。
        <b style={{ color: 'var(--danger)' }}>这是覆盖式还原，当前数据会被替换掉</b>；
        还原前系统会自动先导出一份当前数据留档。
      </div>

      <input ref={fileRef} type="file" accept=".json,application/json" onChange={onFile} style={{ display: 'none' }} />
      <button onClick={() => fileRef.current && fileRef.current.click()} disabled={busy} style={secondaryBtn}>
        选择备份文件
      </button>

      {payload && (
        <div style={{ marginTop: '14px' }}>
          <div style={{ fontSize: '11px', color: 'var(--text-3)', lineHeight: 1.7, marginBottom: '10px' }}>
            文件：<b style={{ color: 'var(--text-2)' }}>{fileName}</b>
            <br />
            导出时间：
            {payload.meta.exportedAt ? new Date(payload.meta.exportedAt).toLocaleString('zh-CN') : '未知'}
            {payload.meta.user && payload.meta.user.email ? ` · 来自 ${payload.meta.user.email}` : ''}
          </div>

          <div style={{
            display: 'flex', alignItems: 'center', justifyContent: 'space-between',
            fontSize: '12px', color: 'var(--text-2)', fontWeight: '600', padding: '0 10px 8px',
          }}>
            <span>内容对比</span>
            <span style={{ color: 'var(--text-3)', fontWeight: '400' }}>
              {curCounts ? `${changed.length} 张表有变化` : '未能读取当前数据'}
            </span>
          </div>

          <div style={{ maxHeight: '190px', overflowY: 'auto', border: '1px solid var(--ink-100)', borderRadius: '9px' }}>
            {keys.map((k) => {
              const bak = (bakTables[k] || []).length;
              const cur = curCounts ? (curCounts[k] || 0) : null;
              const diff = cur !== null && cur !== bak;
              return (
                <div key={k} style={{
                  display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px',
                  padding: '7px 10px', borderBottom: '1px solid var(--hairline-faint)', fontSize: '12px',
                }}>
                  <span style={{ color: 'var(--text-2)' }}>{TABLE_LABELS[k] || k}</span>
                  <span style={{ color: 'var(--text-3)', fontVariantNumeric: 'tabular-nums' }}>
                    备份 <b style={{ color: 'var(--text-1)' }}>{bak}</b>
                    {cur !== null && <> · 当前 <b style={{ color: diff ? 'var(--text-1)' : 'var(--text-3)' }}>{cur}</b></>}
                  </span>
                </div>
              );
            })}
            <div style={{
              display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px',
              padding: '7px 10px', fontSize: '12px',
            }}>
              <span style={{ color: 'var(--text-2)' }}>本地设置</span>
              <span style={{ color: 'var(--text-3)', fontVariantNumeric: 'tabular-nums' }}>
                备份 <b style={{ color: 'var(--text-1)' }}>{localCount}</b> 项
              </span>
            </div>
          </div>

          <label style={{
            display: 'flex', alignItems: 'center', gap: '8px', margin: '14px 0',
            fontSize: '12px', color: 'var(--text-2)', cursor: 'pointer',
          }}>
            <input type="checkbox" className="cb-round" checked={acked} onChange={(e) => setAcked(e.target.checked)} style={{ '--cb-color': 'var(--danger)' }} />
            我已知晓会覆盖当前全部数据
          </label>

          <button
            onClick={run}
            disabled={!acked || busy}
            style={{
              padding: '9px 18px', borderRadius: '9px', border: 'none',
              background: !acked || busy ? 'rgba(120,120,128,0.15)' : 'var(--danger)',
              color: !acked || busy ? 'var(--text-3)' : 'var(--surface-card)',
              fontSize: '13px', fontWeight: '600',
              cursor: !acked || busy ? 'default' : 'pointer',
              transition: 'all 0.15s',
            }}
          >
            {busy ? '正在还原…' : '确认还原'}
          </button>
        </div>
      )}
    </div>
  );
}

/* ============ 提醒（通知）设置 ============
 * 产品范围：只提醒「带开始时间的事项」与「生日/重要节日」两类
 * 触达：页内铃铛（必达）+ 浏览器系统通知（需授权，关闭浏览器无效） */
function ReminderTab() {
  const [prefs, setPrefs] = useState(loadReminderPrefs);
  const [perm, setPerm] = useState(() => {
    try { return typeof Notification === 'undefined' ? 'unsupported' : Notification.permission; }
    catch { return 'unsupported'; }
  });
  const [asking, setAsking] = useState(false);

  const update = (patch) => setPrefs(saveReminderPrefs(patch));

  const askPermission = async () => {
    if (typeof Notification === 'undefined') return;
    setAsking(true);
    try {
      const r = await Notification.requestPermission();
      setPerm(r);
      if (r === 'granted') update({ systemOn: true });
    } catch { /* ignore */ }
    finally { setAsking(false); }
  };

  const card = {
    border: '1px solid var(--ink-100)', borderRadius: '12px', padding: '16px',
    background: 'var(--surface-card)', display: 'flex', flexDirection: 'column', gap: '14px',
  };
  const sectionTitle = { fontSize: '14px', fontWeight: 700, color: 'var(--text-1)' };
  const timeInput = {
    padding: '7px 10px', borderRadius: '8px', border: '1px solid var(--ink-100)',
    background: 'var(--surface-card)', color: 'var(--text-1)', fontSize: '12.5px', outline: 'none',
  };

  const granted = perm === 'granted';
  const denied = perm === 'denied';
  const unsupported = perm === 'unsupported';
  const off = !prefs.enabled;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
      <div style={card}>
        <SetRow
          title="提醒"
          desc="只提醒两类：有开始时间的事项、生日与重要节日；其余事项不打扰。"
        >
          <SetSwitch checked={prefs.enabled} onChange={v => update({ enabled: v })} />
        </SetRow>
      </div>

      <div style={{ ...card, opacity: off ? 0.55 : 1 }}>
        <div style={sectionTitle}>提醒内容</div>

        <SetRow
          title="事项开始前提醒"
          desc="带开始时间的日程；重复事项只提醒当天这一次"
          disabled={off}
        >
          <SetSwitch
            checked={prefs.scheduleOn}
            disabled={off}
            onChange={v => update({ scheduleOn: v })}
          />
        </SetRow>

        <div>
          <div style={{ fontSize: '11.5px', color: 'var(--text-3)', marginBottom: '6px' }}>提前量</div>
          <div style={{ display: 'flex', gap: '8px' }}>
            {LEAD_OPTIONS.map(m => {
              const on = prefs.leadMin === m;
              const locked = off || !prefs.scheduleOn;
              return (
                <button
                  key={m}
                  disabled={locked}
                  onClick={() => update({ leadMin: m })}
                  style={{
                    flex: 1, padding: '7px 0', borderRadius: '8px',
                    border: on ? 'none' : '1px solid var(--ink-100)',
                    background: on ? 'var(--s-main)' : 'var(--surface-card)',
                    color: on ? 'var(--surface-card)' : 'var(--text-2)',
                    fontSize: '12px', fontWeight: 600,
                    cursor: locked ? 'not-allowed' : 'pointer',
                  }}
                >{m} 分钟</button>
              );
            })}
          </div>
        </div>

        <SetRow
          title="生日与重要节日"
          desc="当天 09:00 提醒；农历生日、农历节日自动换算"
          disabled={off}
        >
          <SetSwitch
            checked={prefs.birthdayOn}
            disabled={off}
            onChange={v => update({ birthdayOn: v })}
          />
        </SetRow>
      </div>

      <div style={{ ...card, opacity: off ? 0.55 : 1 }}>
        <div style={sectionTitle}>浏览器系统通知</div>
        <SetRow
          title={
            granted ? '系统通知已授权'
              : unsupported ? '当前浏览器不支持'
                : denied ? '通知权限被拒绝'
                  : '尚未授权'
          }
          desc={
            granted ? '工作台在后台标签页时会弹出系统通知'
              : denied ? '请在地址栏左侧的站点设置里把「通知」改为允许，再回到这里'
                : unsupported ? '当前浏览器不支持系统通知，页内铃铛仍可正常使用'
                  : '授权后，工作台在后台标签页也能收到提醒'
          }
        >
          <SetSwitch
            checked={granted && prefs.systemOn}
            disabled={!granted || off}
            onChange={v => update({ systemOn: v })}
          />
        </SetRow>
        {!granted && !unsupported && !denied && (
          <button
            onClick={askPermission}
            disabled={asking || off}
            style={{
              padding: '9px 0', borderRadius: '9px', border: 'none',
              background: asking || off ? 'var(--ink-disabled)' : 'var(--s-main)',
              color: 'var(--surface-card)', fontSize: '12.5px', fontWeight: 600,
              cursor: asking || off ? 'not-allowed' : 'pointer',
            }}
          >{asking ? '请求中…' : '开启浏览器通知'}</button>
        )}
      </div>

      <div style={{ ...card, opacity: off ? 0.55 : 1 }}>
        <div style={sectionTitle}>免打扰</div>
        <div style={{ fontSize: '11.5px', color: 'var(--text-3)', lineHeight: 1.6 }}>
          此时段只把提醒收进铃铛，不弹系统通知与页内提示。
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
          <input
            type="time" value={prefs.quietStart} disabled={off}
            onChange={e => update({ quietStart: e.target.value })} style={timeInput}
          />
          <span style={{ fontSize: '12px', color: 'var(--text-3)' }}>至</span>
          <input
            type="time" value={prefs.quietEnd} disabled={off}
            onChange={e => update({ quietEnd: e.target.value })} style={timeInput}
          />
        </div>
      </div>

      <div style={{ fontSize: '11px', color: 'var(--text-3)', lineHeight: 1.7 }}>
        提醒依赖浏览器运行：关闭浏览器后不会触发；重新打开工作台时，今天已到点的提醒会补进铃铛。
      </div>
    </div>
  );
}

function SetRow({ title, desc, children, disabled }) {
  return (
    <div style={{
      display: 'flex', alignItems: 'center', justifyContent: 'space-between',
      gap: '16px', opacity: disabled ? 0.55 : 1,
    }}>
      <div style={{ minWidth: 0 }}>
        <div style={{ fontSize: '13.5px', fontWeight: 600, color: 'var(--text-1)' }}>{title}</div>
        {desc && (
          <div style={{ fontSize: '11.5px', color: 'var(--text-3)', lineHeight: 1.6, marginTop: '3px' }}>{desc}</div>
        )}
      </div>
      <div style={{ flexShrink: 0 }}>{children}</div>
    </div>
  );
}

function SetSwitch({ checked, disabled, onChange }) {
  return (
    <button
      role="switch"
      aria-checked={!!checked}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      style={{
        position: 'relative', width: '44px', height: '26px', borderRadius: '999px',
        border: 'none', padding: 0, flexShrink: 0,
        background: checked ? 'var(--s-main)' : 'var(--ink-100)',
        opacity: disabled ? 0.5 : 1,
        cursor: disabled ? 'not-allowed' : 'pointer',
        transition: 'background .12s',
      }}
    >
      <span style={{
        position: 'absolute', top: '3px', left: checked ? '21px' : '3px',
        width: '20px', height: '20px', borderRadius: '50%', background: 'var(--surface-card)',
        boxShadow: '0 1px 3px rgba(0,0,0,.2)', transition: 'left .12s',
      }} />
    </button>
  );
}
