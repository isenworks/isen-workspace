import { useState, useEffect, useRef, Fragment } from 'react';
import { formatChineseDate, formatGreeting } from '../utils/date.js';
import { API } from '../api/client.js';
import { syncCloudNow, syncKey, cloudPush } from '../utils/cloudKV.js';
import { trySubmitTopForm } from '../utils/formSubmitBus.js';
import { useIsNarrow } from '../utils/useMediaQuery.js';
import { useToast } from '../context/ToastContext.jsx';
import AvatarCropModal from './AvatarCropModal.jsx';
import ConfirmDialog from './ConfirmDialog.jsx';
import { CategoryIcon } from './annual/ui.jsx';
import { useLongPress } from './useLongPress.js';
import ReminderCenter from './ReminderCenter.jsx';
import { useWorkMode, WORK_HIDDEN_MENUS } from '../utils/workMode.js';

const ICONS = {
  home:    (<svg fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24"><path d="M3 9l9-7 9 7v11a2 2 0 01-2 2H5a2 2 0 01-2-2z"/><polyline points="9 22 9 12 15 12 15 22"/></svg>),
  plan:    (<svg fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24"><line x1="8" y1="6" x2="21" y2="6"/><line x1="8" y1="12" x2="21" y2="12"/><line x1="8" y1="18" x2="21" y2="18"/><circle cx="3.4" cy="6" r="1.3" fill="currentColor" stroke="none"/><circle cx="3.4" cy="12" r="1.3" fill="currentColor" stroke="none"/><circle cx="3.4" cy="18" r="1.3" fill="currentColor" stroke="none"/></svg>),
  calendar:(<svg fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="18" rx="2"></rect><line x1="16" y1="2" x2="16" y2="6"></line><line x1="8" y1="2" x2="8" y2="6"></line><line x1="3" y1="10" x2="21" y2="10"></line></svg>),
  annual:  (<svg fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="6"/><circle cx="12" cy="12" r="2" fill="currentColor" stroke="none"/></svg>),
  inbox:    (<svg fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24"><path d="M12 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.375 2.625a2.121 2.121 0 1 1 3 3l-9.013 9.014a2 2 0 0 1-.853.505l-2.873.84a.5.5 0 0 1-.62-.62l.84-2.873a2 2 0 0 1 .506-.852z"/></svg>),
  knowledge:(<svg fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24"><path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z"/><path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z"/></svg>),
  ai:      (<svg fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24"><path d="M11 2.5c1.15 5.25 3.26 7.36 8.5 8.5-5.25 1.15-7.36 3.26-8.5 8.5-1.15-5.25-3.26-7.36-8.5-8.5 5.25-1.15 7.36-3.26 8.5-8.5z"/><path d="M18.8 15.4c.46 2.1 1.3 2.94 3.4 3.4-2.1.46-2.94 1.3-3.4 3.4-.46-2.1-1.3-2.94-3.4-3.4 2.1-.46 2.94-1.3 3.4-3.4z" fill="currentColor" stroke="none"/></svg>),
  recycle: (<svg fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path><line x1="10" y1="11" x2="10" y2="17"></line><line x1="14" y1="11" x2="14" y2="17"></line></svg>),
  settings:(<svg fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24"><circle cx="12" cy="12" r="3"></circle><path d="M19.4 15a1.65 1.65 0 00.33 1.82l.06.06a2 2 0 010 2.83 2 2 0 01-2.83 0l-.06-.06a1.65 1.65 0 00-1.82-.33 1.65 1.65 0 00-1 1.51V21a2 2 0 01-4 0v-.09A1.65 1.65 0 009 19.4a1.65 1.65 0 00-1.82.33l-.06.06a2 2 0 01-2.83-2.83l.06-.06a1.65 1.65 0 00.33-1.82 1.65 1.65 0 00-1.51-1H3a2 2 0 010-4h.09A1.65 1.65 0 004.6 9a1.65 1.65 0 00-.33-1.82l-.06-.06a2 2 0 010-2.83 2 2 0 012.83 0l.06.06a1.65 1.65 0 001.82.33H9a1.65 1.65 0 001-1.51V3a2 2 0 014 0v.09a1.65 1.65 0 001 1.51 1.65 1.65 0 001.82-.33l.06-.06a2 2 0 012.83 2.83l-.06.06a1.65 1.65 0 00-.33 1.82V9a1.65 1.65 0 001.51 1H21a2 2 0 010 4h-.09a1.65 1.65 0 00-1.51 1z"></path></svg>),
  bell:    (<svg fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24"><path d="M18 8A6 6 0 006 8c0 7-3 9-3 9h18s-3-2-3-9"></path><path d="M13.73 21a2 2 0 01-3.46 0"></path></svg>),
  msg:     (<svg fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24"><path d="M21 15a2 2 0 01-2 2H7l-4 4V5a2 2 0 012-2h14a2 2 0 012 2z"></path></svg>),
  sync:    (<svg fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24"><polyline points="23 4 23 10 17 10"></polyline><polyline points="1 20 1 14 7 14"></polyline><path d="M3.51 9a9 9 0 0114.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0020.49 15"></path></svg>),
  check:   (<svg fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24"><polyline points="20 6 9 17 4 12"></polyline></svg>),
  search:  (<svg fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24"><circle cx="11" cy="11" r="8"></circle><line x1="21" y1="21" x2="16.65" y2="16.65"></line></svg>),
  shortcuts:(<svg fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24"><rect x="1.5" y="4" width="21" height="16" rx="2"/><path d="M6 8.5h.01M10 8.5h.01M14 8.5h.01M18 8.5h.01M6 12.5h.01M10 12.5h.01M14 12.5h.01M18 12.5h.01M8.5 16.5h7"/></svg>),
  briefcase:(<svg fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24"><rect x="2" y="7" width="20" height="14" rx="2"/><path d="M16 21V5a2 2 0 00-2-2h-4a2 2 0 00-2 2v16"/></svg>),
};

const NAV_MAIN = [
  { key: 'home',     label: '主页' },
  { key: 'plan',     label: '计划总结' },
  { key: 'calendar', label: '日历' },
  { key: 'annual',   label: '发展规划' },
  { key: 'inbox',    label: '小记' },
  { key: 'knowledge', label: '知识库' },
  { key: 'ai',        label: '小亦Ai' },
];

/* 发展规划 · 二级导航（原页面顶部 Tab 整合进侧边栏：图标+文字+加号）
   color/rgb 跟随五大模块主题色 CSS 变量；overview 为中性灰 */
const ANNUAL_SUB = [
  { key: 'overview',  label: '概览', color: null },
  { key: 'energy',    label: '精力', color: 'var(--m-energy)',    rgb: 'var(--m-energy-rgb)',    add: '习惯' },
  { key: 'cognition', label: '知力', color: 'var(--m-cognition)', rgb: 'var(--m-cognition-rgb)', add: '书籍' },
  { key: 'ability',   label: '能力', color: 'var(--m-ability)',   rgb: 'var(--m-ability-rgb)',   add: '能力' },
  { key: 'work',      label: '工作', color: 'var(--m-work)',      rgb: 'var(--m-work-rgb)',      add: '目标' },
  { key: 'finance',   label: '财务', color: 'var(--m-finance)',   rgb: 'var(--m-finance-rgb)',   add: '账目' },
  { key: 'life',      label: '生活', color: 'var(--m-life)',      rgb: 'var(--m-life-rgb)',      add: '记录' },
];

/* 侧边栏导航标题（右键编辑改文字）· localStorage 持久化，按用户隔离
 * 云端镜像 key：sidebar_nav_labels（user_settings 已按用户隔离，只存当前用户的标题 map）*/
const NAV_LABELS_LS = 'sidebar_nav_labels_v1';
const NAV_LABELS_CLOUD = 'sidebar_nav_labels';
function navLabelsUid(user) {
  return user?.id != null ? String(user.id) : 'anon';
}
/* 标题更名兼容：历史自定义标题里仍残留旧称的，读取时一次性归一为新称
 * （"本周重点"→"本周目标"、"周月重点"→"周月目标"），本地与云端同步改写 */
const LEGACY_NAV_LABELS = { '本周重点': '本周目标', '周月重点': '周月目标' };
function normalizeNavLabels(obj) {
  if (!obj || typeof obj !== 'object') return {};
  let changed = false;
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    const nv = LEGACY_NAV_LABELS[v] || v;
    if (nv !== v) changed = true;
    out[k] = nv;
  }
  return changed ? out : obj;
}
function loadNavLabels(user) {
  try {
    const raw = localStorage.getItem(NAV_LABELS_LS);
    const obj = raw ? JSON.parse(raw) : null;
    if (!obj) return {};
    const uid = navLabelsUid(user);
    const mine = obj[uid] || {};
    const norm = normalizeNavLabels(mine);
    if (norm !== mine) {
      // 命中旧称（"重点"→"目标"更名）→ 写回本地并推云端，一次性归一
      obj[uid] = norm;
      localStorage.setItem(NAV_LABELS_LS, JSON.stringify(obj));
      cloudPush(NAV_LABELS_CLOUD, JSON.stringify(norm));
    }
    return norm;
  } catch { return {}; }
}
function saveNavLabel(user, key, label) {
  try {
    const raw = localStorage.getItem(NAV_LABELS_LS);
    const obj = raw ? JSON.parse(raw) : {};
    const uid = navLabelsUid(user);
    if (!obj[uid]) obj[uid] = {};
    if (label) obj[uid][key] = label; else delete obj[uid][key];
    localStorage.setItem(NAV_LABELS_LS, JSON.stringify(obj));
    cloudPush(NAV_LABELS_CLOUD, JSON.stringify(obj[uid] || {}));
  } catch { /* ignore */ }
}

export default function Sidebar({ user, onLogout, onSettingsClick, onShortcutsClick, onSearchClick, activeMenu = 'plan', onMenuChange, onBeforeLogout, onSync, syncSignal = 0, onUserUpdate, annualView = 'overview', onAnnualView, onAnnualAdd, inboxCount = 0, onQuickCapture, mobileOpen = false }) {
  const toast = useToast();
  const [navLabels, setNavLabels] = useState(() => loadNavLabels(user));
  // 工作模式：隐藏个人成长/记录类菜单，仅保留工作相关入口
  const [workOn, toggleWork] = useWorkMode();
  const navItems = workOn ? NAV_MAIN.filter(n => !WORK_HIDDEN_MENUS.has(n.key)) : NAV_MAIN;
  // 发展规划二级导航展开/收起态：由主菜单右侧 ⌄ 按钮显式控制（localStorage 持久化）
  // —— 切换到其他页面、重新登录都保持当前状态
  const ANNUAL_SUB_LS = 'annual_sub_collapsed';
  const [annualSubClosed, setAnnualSubClosed] = useState(() => {
    try { return localStorage.getItem(ANNUAL_SUB_LS) === '1'; } catch { return false; }
  });
  const toggleAnnualSub = (closed) => {
    setAnnualSubClosed(closed);
    try { localStorage.setItem(ANNUAL_SUB_LS, closed ? '1' : '0'); } catch { /* ignore */ }
  };
  // 侧栏折叠（图标栏）模式：收窄为图标导航给内容区让宽，localStorage 持久化、全局所有页面生效
  const SIDEBAR_COLLAPSED_LS = 'sidebar_collapsed_v1';
  const [collapsedState, setCollapsedState] = useState(() => {
    try { return localStorage.getItem(SIDEBAR_COLLAPSED_LS) === '1'; } catch { return false; }
  });
  // 窄屏（移动端）侧栏以抽屉形式呈现，始终完整展开，忽略桌面端保存的折叠态
  const isNarrow = useIsNarrow();
  const collapsed = isNarrow ? false : collapsedState;
  // 触摸端长按导航项 → 与右键同：行内编辑标题（展开态才有入口）
  const lp = useLongPress();
  const toggleCollapsed = () => {
    setCollapsedState(v => {
      const next = !v;
      try { localStorage.setItem(SIDEBAR_COLLAPSED_LS, next ? '1' : '0'); } catch { /* ignore */ }
      return next;
    });
  };
  // 折叠态 · 发展规划二级导航浮层：点击图标在右侧弹出（VSCode 折叠侧栏同款交互）
  const [annualFly, setAnnualFly] = useState(null); // { x, y } 图标右缘锚点（fixed 定位）
  const annualNavRef = useRef(null);  // 发展规划导航项（图标锚定 + 区分"点外部关闭"与"点图标切换"）
  const annualFlyRef = useRef(null);  // 浮层根节点（contains 判定外部点击）
  useEffect(() => { if (!collapsed) setAnnualFly(null); }, [collapsed]);
  useEffect(() => {
    if (!annualFly) return;
    const onDocMouseDown = (e) => {
      // 点在浮层内（含条目/加号）或发展规划图标上：交给对应 onClick 处理，不视为外部关闭
      if (annualFlyRef.current?.contains(e.target)) return;
      if (annualNavRef.current?.contains(e.target)) return;
      setAnnualFly(null);
    };
    const onKey = (e) => { if (e.key === 'Escape') setAnnualFly(null); };
    document.addEventListener('mousedown', onDocMouseDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDocMouseDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [annualFly]);
  // 导航标题云端同步：云端较新则覆盖本地（换浏览器/清缓存后自动恢复自定义标题）
  useEffect(() => {
    const uid = navLabelsUid(user);
    syncKey(NAV_LABELS_CLOUD, JSON.stringify(loadNavLabels(user)), (cloudStr) => {
      try {
        const parsed = JSON.parse(cloudStr);
        const norm = normalizeNavLabels(parsed || {});
        const raw = localStorage.getItem(NAV_LABELS_LS);
        const obj = raw ? JSON.parse(raw) : {};
        obj[uid] = norm;
        localStorage.setItem(NAV_LABELS_LS, JSON.stringify(obj));
        setNavLabels(norm);
        if (norm !== parsed) cloudPush(NAV_LABELS_CLOUD, JSON.stringify(norm)); // 云端旧称回写为新称
      } catch {}
    });
  }, [user?.id]);
  const labelOf = (item) => navLabels[item.key] || item.label;
  // 右键导航项 → 行内编辑标题（Enter 保存 / Esc 取消 / 失焦保存；空值回退默认）
  const [editingNav, setEditingNav] = useState(null); // { key }
  const handleNavContextMenu = (e, item) => {
    e.preventDefault();
    e.stopPropagation();
    if (collapsed) return; // 图标模式下标题已隐藏，无编辑入口
    setEditingNav({ key: item.key });
  };
  const commitNavLabel = (item, value) => {
    const v = String(value || '').trim();
    const custom = v && v !== item.label ? v : '';
    setNavLabels(prev => {
      const next = { ...prev };
      if (custom) next[item.key] = custom; else delete next[item.key];
      return next;
    });
    saveNavLabel(user, item.key, custom);
    setEditingNav(null);
  };
  // 头像可能是图片 URL 或裁剪上传的 Base64 data URL，两者都按图片渲染
  const isImageAvatar = user?.avatar && /^(https?:|data:image\/)/i.test(user.avatar);
  const avatar = isImageAvatar
    ? user.avatar
    : (user?.avatar || user?.username?.[0] || 'U').toUpperCase();
  const now = new Date();
  const [syncState, setSyncState] = useState('synced'); // syncing | synced | error
  const [syncMsg, setSyncMsg] = useState('');
  const [lastSyncTime, setLastSyncTime] = useState(null);
  const lastSignalRef = useRef(0);
  const fileInputRef = useRef(null);
  const [uploading, setUploading] = useState(false);
  const [showAvatarMenu, setShowAvatarMenu] = useState(false);
  const avatarRef = useRef(null);
  const avatarMenuRef = useRef(null);
  // 点击头像/菜单外任意位置关闭头像菜单（菜单内点击已被面板 stopPropagation 拦截）
  useEffect(() => {
    if (!showAvatarMenu) return;
    const onDocClick = (e) => {
      const t = e.target;
      if (avatarRef.current?.contains(t) || avatarMenuRef.current?.contains(t)) return;
      setShowAvatarMenu(false);
    };
    document.addEventListener('click', onDocClick);
    return () => document.removeEventListener('click', onDocClick);
  }, [showAvatarMenu]);
  const [cropFile, setCropFile] = useState(null); // 选中待裁剪的原文件
  const [confirmLogout, setConfirmLogout] = useState(false); // 退出登录二次确认（无 onBeforeLogout 时的兜底）

  function handleAvatarChange(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = '';
    if (!file.type.startsWith('image/')) { toast.error('请选择图片文件'); return; }
    if (file.size > 8 * 1024 * 1024) { toast.error('图片不能超过 8MB'); return; }
    setCropFile(file);
    setShowAvatarMenu(false);
  }

  async function handleCropConfirm(blob) {
    setCropFile(null);
    setUploading(true);
    try {
      // 包装裁剪好的 Blob 为 File（带文件名），便于上传 API 使用
      const croppedFile = new File([blob], 'avatar.png', { type: 'image/png' });
      const r = await API.auth.uploadAvatar(croppedFile);
      toast.success('头像更新成功');
      onUserUpdate?.({ ...user, avatar: r.avatar });
    } catch (err) {
      toast.error(err.message || '上传失败');
    } finally {
      setUploading(false);
    }
  }

  function handleResetAvatar() {
    setShowAvatarMenu(false);
    const defaultAvatar = (user?.username?.[0] || 'U').toUpperCase();
    API.auth.updateMe({ avatar: defaultAvatar })
      .then(() => {
        onUserUpdate?.({ ...user, avatar: defaultAvatar });
        toast.success('已恢复默认头像');
      })
      .catch(err => toast.error(err.message || '操作失败'));
  }

  // 格式化"最近同步"时间（相对时间）
  function formatLastSync(ts) {
    if (!ts) return '从未同步';
    const diff = Math.floor((Date.now() - ts) / 1000);
    if (diff < 5) return '刚刚同步';
    if (diff < 60) return `${diff}s 前同步`;
    if (diff < 3600) return `${Math.floor(diff / 60)}m 前同步`;
    if (diff < 86400) return `${Math.floor(diff / 3600)}h 前同步`;
    const d = new Date(ts);
    return `${String(d.getHours()).padStart(2,'0')}:${String(d.getMinutes()).padStart(2,'0')} 同步`;
  }

  // 监听自动同步信号
  useEffect(() => {
    if (syncSignal === 0 || syncSignal === lastSignalRef.current) return;
    lastSignalRef.current = syncSignal;
    setSyncState('syncing');
    setSyncMsg('自动同步中...');
    const t = setTimeout(() => {
      setSyncState('synced');
      setSyncMsg('已自动同步');
      setLastSyncTime(Date.now());
      setTimeout(() => setSyncMsg(''), 1600);
    }, 500);
    return () => clearTimeout(t);
  }, [syncSignal]);

  // 云端 KV 同步状态（年度规划/主题/日程分类）：cloudKV 推送与拉取事件驱动同一指示器
  useEffect(() => {
    const onCloud = (e) => {
      const { status } = e.detail || {};
      if (status === 'syncing') {
        setSyncState('syncing');
        setSyncMsg('云端同步中...');
      } else if (status === 'synced') {
        setSyncState('synced');
        setSyncMsg('已保存到云端');
        setLastSyncTime(Date.now());
        setTimeout(() => setSyncMsg(''), 1600);
      } else if (status === 'pulled') {
        setSyncState('synced');
        setSyncMsg('已从云端更新');
        setLastSyncTime(Date.now());
        setTimeout(() => setSyncMsg(''), 1600);
      } else if (status === 'error') {
        setSyncState('error');
        setSyncMsg('云端同步失败，稍后自动重试');
        setTimeout(() => setSyncMsg(''), 2600);
      }
    };
    window.addEventListener('cloudkv', onCloud);
    return () => window.removeEventListener('cloudkv', onCloud);
  }, []);

  function handleLogoutClick() {
    if (onBeforeLogout) {
      onBeforeLogout();
    } else {
      setConfirmLogout(true);
    }
  }

  async function handleSync() {
    if (syncState === 'syncing') return;
    setSyncState('syncing');
    setSyncMsg('正在同步...');
    try {
      if (onSync) await onSync();           // API 数据刷新（日程/习惯/总结等）
      await syncCloudNow();                 // 云端KV：冲刷待推送 + 拉云端更新（年度规划/主题/分类）
      setSyncState('synced');
      setSyncMsg('已同步');
      setLastSyncTime(Date.now());
      setTimeout(() => setSyncMsg(''), 1600);
    } catch (e) {
      setSyncState('error');
      setSyncMsg('同步失败：' + (e.message || '未知错误'));
      setTimeout(() => setSyncMsg(''), 2600);
    }
  }

  // Ctrl+S / Cmd+S：有表单打开时优先提交表单（等同点击表单“保存”按钮，
  // 校验通过即保存并走各自同步管线）；无表单时才执行全局同步（跳过防抖）
  // Ctrl+B / Cmd+B：切换侧栏收起/展开（VSCode/Notion 同款；输入框聚焦时忽略防打字误触）
  // Ctrl+K / Cmd+K：打开全局搜索面板（Spotlight/命令面板惯例键）
  // ? / Shift+?：打开快捷键说明弹窗（行业惯例，VS Code / Notion 同款）
  useEffect(() => {
    const onKey = (e) => {
      if ((e.ctrlKey || e.metaKey) && String(e.key).toLowerCase() === 's') {
        e.preventDefault(); // 阻止浏览器“保存网页”对话框
        const formSubmitted = trySubmitTopForm();
        if (!formSubmitted) handleSync();
      }
      if ((e.ctrlKey || e.metaKey) && String(e.key).toLowerCase() === 'k') {
        e.preventDefault(); // 阻止浏览器地址栏搜索
        onSearchClick?.();
      }
      if ((e.ctrlKey || e.metaKey) && String(e.key).toLowerCase() === 'b') {
        const t = e.target;
        const inField = t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable);
        if (inField) return; // 表单内不拦截（避免影响富文本加粗等编辑操作）
        e.preventDefault();
        setCollapsedState(v => {
          const next = !v;
          try { localStorage.setItem(SIDEBAR_COLLAPSED_LS, next ? '1' : '0'); } catch { /* ignore */ }
          return next;
        });
      }
      // ? / Shift+?：打开快捷键说明
      if (e.key === '?' || (e.shiftKey && e.key === '/')) {
        const t = e.target;
        const inField = t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable);
        if (inField) return;
        e.preventDefault();
        onShortcutsClick?.();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  return (
    <>
    <aside className={`sidebar-b${collapsed ? ' collapsed' : ''}${mobileOpen ? ' mobile-open' : ''}`}>
      {/* 用户 + 日期问候 + 搜索（折叠态只留头像，点击头像 = 展开侧栏） */}
      <div className="sb-user-card">
        <div className="sb-user-row">
          <div
            ref={avatarRef}
            className="sb-avatar"
            style={{ cursor: 'pointer', position: 'relative', overflow: 'visible',
              // 图片头像完全覆盖渐变底，避免 PNG 透明边缘/圆角亚像素漏出红橙圈
              ...(isImageAvatar ? { background: 'transparent', boxShadow: 'none' } : {})
            }}
            onClick={() => { if (collapsed) { toggleCollapsed(); return; } setShowAvatarMenu(v => !v); }}
            title={collapsed ? '展开侧栏（Ctrl/Cmd+B）' : '点击更换头像'}
          >
            {isImageAvatar ? (
              <img
                src={avatar}
                alt="头像"
                style={{
                  width: '100%', height: '100%', borderRadius: '50%',
                  objectFit: 'cover', display: 'block'
                }}
                referrerPolicy="no-referrer"
              />
            ) : avatar}
            {uploading && (
              <div style={{
                position: 'absolute', inset: 0, borderRadius: '50%',
                background: 'rgba(0,0,0,0.5)', display: 'flex',
                alignItems: 'center', justifyContent: 'center',
                color: 'var(--surface-card)', fontSize: '12px', fontWeight: '600'
              }}>上传中</div>
            )}
          </div>
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            style={{ display: 'none' }}
            onChange={handleAvatarChange}
          />
          {showAvatarMenu && (
            <div ref={avatarMenuRef} style={{
              position: 'absolute', left: '0', top: '52px',
              background: 'var(--surface-card)', borderRadius: '12px',
              boxShadow: '0 8px 24px rgba(0,0,0,0.15)',
              padding: '6px', minWidth: '140px', zIndex: 'var(--z-sticky)',
              border: '1px solid rgba(0,0,0,0.06)'
            }} onClick={e => e.stopPropagation()}>
              <div
                onClick={() => fileInputRef.current?.click()}
                style={{
                  padding: '9px 12px', borderRadius: '8px', cursor: 'pointer',
                  fontSize: '13px', color: 'var(--text-1)', fontWeight: '500',
                  display: 'flex', alignItems: 'center', gap: '8px',
                  transition: 'background .15s'
                }}
                onMouseEnter={e => e.currentTarget.style.background = 'rgba(120,120,128,0.1)'}
                onMouseLeave={e => e.currentTarget.style.background = 'transparent'}
              >
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4"></path><polyline points="17 8 12 3 7 8"></polyline><line x1="12" y1="3" x2="12" y2="15"></line></svg>
                上传新头像
              </div>
              {isImageAvatar && (
                <div
                  onClick={handleResetAvatar}
                  style={{
                    padding: '9px 12px', borderRadius: '8px', cursor: 'pointer',
                    fontSize: '13px', color: 'var(--danger)', fontWeight: '500',
                    display: 'flex', alignItems: 'center', gap: '8px',
                    transition: 'background .15s'
                  }}
                  onMouseEnter={e => e.currentTarget.style.background = 'rgba(255,59,48,0.1)'}
                  onMouseLeave={e => e.currentTarget.style.background = 'transparent'}
                >
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="1 4 1 10 7 10"></polyline><path d="M3.51 15a9 9 0 105.64-11.36L1 10"></path></svg>
                  恢复默认
                </div>
              )}
            </div>
          )}
          {!collapsed && (
            <div className="min-w-0 flex-1 sb-user-lines">
              {/* 第一行：日期与「折叠侧栏」按钮对齐 */}
              <div className="sb-line">
                <div className="sb-date truncate">{formatChineseDate(now)}</div>
                <button
                  type="button"
                  className="sb-collapse-btn"
                  aria-label="折叠侧栏"
                  title="折叠侧栏，给内容区让出更多空间（Ctrl/Cmd+B）"
                  onClick={() => { setShowAvatarMenu(false); setEditingNav(null); toggleCollapsed(); }}
                >
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="4" width="18" height="16" rx="2"/><line x1="9" y1="4" x2="9" y2="20"/></svg>
                </button>
              </div>
              {/* 第二行：问候语与「个人/工作」图标切换对齐 */}
              <div className="sb-line sb-line-greet">
                <div className="sb-greet truncate">
                  <span>{formatGreeting(now)}</span>
                  <span style={{ marginLeft: '4px' }}>
                    {now.getHours() < 11 ? '☕️' : now.getHours() < 14 ? '🌞' : now.getHours() < 18 ? '✨' : '🌙'}
                  </span>
                </div>
                <button
                  type="button"
                  className={`sb-mode-btn${workOn ? ' on' : ''}`}
                  aria-label={workOn ? '切回个人模式' : '进入工作模式'}
                  title={workOn ? '工作模式 · 点击切回个人（Alt+Shift+W）' : '个人模式 · 点击进入工作模式（Alt+Shift+W）'}
                  onClick={toggleWork}
                >
                  {workOn ? (
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <rect x="3" y="7" width="18" height="13" rx="2" />
                      <path d="M9 7V5a2 2 0 012-2h2a2 2 0 012 2v2" />
                    </svg>
                  ) : (
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <circle cx="12" cy="8" r="3.5" />
                      <path d="M5 20c0-3.9 3.1-7 7-7s7 3.1 7 7" />
                    </svg>
                  )}
                </button>
              </div>
            </div>
          )}
        </div>
        {/* 折叠态：头像下方的个人/工作模式切换图标（展开态在问候行右侧） */}
        {collapsed && (
          <button
            type="button"
            className="sb-mode-icon"
            title={workOn ? '工作模式：隐藏个人模块（Alt+Shift+W 切回）' : '个人模式：展示全部模块（Alt+Shift+W 切到工作）'}
            onClick={toggleWork}
          >
            {workOn ? (
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <rect x="3" y="7" width="18" height="13" rx="2" />
                <path d="M9 7V5a2 2 0 012-2h2a2 2 0 012 2v2" />
              </svg>
            ) : (
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <circle cx="12" cy="8" r="3.5" />
                <path d="M5 20c0-3.9 3.1-7 7-7s7 3.1 7 7" />
              </svg>
            )}
          </button>
        )}
        {!collapsed && (
          <div className="sb-iconrow">
            {/* 搜索入口：点击/聚焦弹出全局搜索面板（面板内继续输入，Notion 同款）；Ctrl/Cmd+K 全局直达
                · 快捷键提示收纳进 tooltip（渐进式披露），框内只留「搜索」，保持入口视觉干净 */}
            <div className="sb-search" style={{ cursor: 'text' }} onClick={() => onSearchClick?.()} title="全局搜索（Ctrl/⌘+K）">
              {ICONS.search}
              <input
                type="text"
                placeholder="搜索"
                readOnly
                aria-label="全局搜索"
                onFocus={(e) => { e.target.blur(); onSearchClick?.(); }}
              />
            </div>
          </div>
        )}
      </div>

      {/* 导航卡片 */}
      <div className="sb-nav-card">
        <div className="sb-nav-scroll">
          {navItems.map(item => (            <Fragment key={item.key}>
              <div
                ref={item.key === 'annual' ? annualNavRef : undefined}
                className={`sb-nav-item ${activeMenu === item.key ? 'active' : ''}`}
                style={{ cursor: 'pointer' }}
                onClick={(e) => {
                  // 折叠态：点击发展规划 → 在图标右侧弹出二级导航浮层（再点一次关闭）
                  // 注意：rect 必须在 handler 内同步读取——若放进 setState updater，
                  // updater 被推迟到渲染阶段执行时 e.currentTarget 已为 null（DOM 规范），
                  // 会抛 "Cannot read properties of null (reading 'getBoundingClientRect')"
                  if (collapsed && item.key === 'annual') {
                    const rect = e.currentTarget.getBoundingClientRect();
                    const pos = {
                      x: rect.right + 10,
                      y: Math.max(12, Math.min(rect.top - 6, window.innerHeight - 320)),
                    };
                    setAnnualFly(v => v ? null : pos);
                    return;
                  }
                  setAnnualFly(null);
                  onMenuChange?.(item.key);
                }}
                onContextMenu={(e) => handleNavContextMenu(e, item)}
                {...lp.bind(() => { if (!collapsed) setEditingNav({ key: item.key }); })}
                title={collapsed
                  ? (item.key === 'annual' ? `${labelOf(item)} · 点击展开二级导航` : labelOf(item))
                  : '右键/长按可修改标题文字'}
              >
                <span style={{ flexShrink: 0 }}>{ICONS[item.key]}</span>
                {editingNav?.key === item.key ? (
                  <input
                    autoFocus
                    defaultValue={labelOf(item)}
                    className="flex-1 min-w-0 bg-transparent outline-none border-b border-[rgba(120,120,128,0.4)] text-sm py-0"
                    onClick={(e) => e.stopPropagation()}
                    onBlur={(e) => commitNavLabel(item, e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') commitNavLabel(item, e.currentTarget.value);
                      if (e.key === 'Escape') setEditingNav(null);
                    }}
                  />
                ) : (
                  <span className="sb-nav-label flex-1 min-w-0 flex items-baseline" style={{ gap: '6px' }}>
                    <span className="min-w-0 truncate">{labelOf(item)}</span>
                    {/* 收集箱：待分派计数「· N」紧跟文字右侧；颜色/字号与快速捕获加号一致（默认浅灰，激活跟随主题蓝） */}
                    {item.key === 'inbox' && inboxCount > 0 && (
                      <span
                        className="flex-shrink-0 text-[11px] font-semibold tabular-nums"
                        style={{ color: activeMenu === 'inbox' ? 'var(--s-main)' : 'var(--ink-500, var(--text-muted))' }}
                      >· {inboxCount}</span>
                    )}
                  </span>
                )}
                {/* 发展规划：⌄ 展开指示按钮，点击切换二级导航（持久化）；箭头旋转指向状态 */}
                {item.key === 'annual' && (
                  <button
                    type="button"
                    className="sb-nav-chev"
                    aria-expanded={!annualSubClosed}
                    aria-label={annualSubClosed ? '展开发展规划二级导航' : '收起发展规划二级导航'}
                    title={annualSubClosed ? '展开二级导航' : '收起二级导航'}
                    onClick={(e) => {
                      e.stopPropagation();
                      toggleAnnualSub(!annualSubClosed);
                    }}
                  >
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><polyline points="6 9 12 15 18 9"/></svg>
                  </button>
                )}
                {/* 收集箱：快速捕获加号 · 默认纯图标无底色，hover 浮出圆角方形浅灰底（与二级导航加号同款），样式见 .sb-inbox-add */}
                {item.key === 'inbox' && (
                  <button
                    type="button"
                    aria-label="快速记一条"
                    title="快速记一条（快捷键 N）"
                    className={`sb-inbox-add ${activeMenu === 'inbox' ? 'on' : ''}`}
                    onClick={(e) => { e.stopPropagation(); onQuickCapture?.(); }}
                  >
                    <svg fill="none" stroke="currentColor" strokeWidth="2.4" viewBox="0 0 24 24" strokeLinecap="round"><path d="M12 5v14M5 12h14"/></svg>
                  </button>
                )}
              </div>
              {/* 发展规划 · 二级导航：展开/收起纯跟随持久化状态，切到其他页面仍保持（年度概览/精力/知力/能力/工作/生活）；侧栏折叠时隐藏 */}
              {item.key === 'annual' && (
                <div className="sb-annual-subwrap" style={{ display: (collapsed || annualSubClosed) ? 'none' : 'block' }}>
                  {ANNUAL_SUB.map(sub => {
                    const on = activeMenu === 'annual' && (annualView || 'overview') === sub.key;
                    return (
                      <div
                        key={sub.key}
                        className={`sb-annual-sub ${on ? 'on' : ''}`}
                        style={on ? (sub.rgb
                          ? { background: `rgba(${sub.rgb},0.1)`, color: sub.color }
                          : { background: 'rgba(var(--s-rgb),0.1)', color: 'var(--s-main)' })
                          : undefined}
                        onClick={() => {
                          onMenuChange?.('annual', sub.key);
                        }}
                      >
                        <span className="sb-annual-sub-ic" style={{ color: on ? (sub.color || 'var(--s-main)') : undefined }}>
                          <CategoryIcon catKey={sub.key} />
                        </span>
                        <span className="flex-1 min-w-0 truncate">{sub.label}</span>
                        {sub.add && (
                          <button
                            type="button"
                            className={`sb-annual-sub-add ${on ? 'on' : ''}`}
                            aria-label={`添加${sub.add}`}
                            title={`添加${sub.add}`}
                            style={on ? { color: sub.color } : undefined}
                            onClick={(e) => {
                              e.stopPropagation();
                              onAnnualAdd?.(sub.key);
                            }}
                          >
                            <svg fill="none" stroke="currentColor" strokeWidth="2.4" viewBox="0 0 24 24" strokeLinecap="round"><path d="M12 5v14M5 12h14"/></svg>
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </Fragment>
          ))}
        </div>

        <div className="hairline mx-2 my-3"></div>

        {/* 底部工具栏：工具组（提醒/回收站/设置/快捷键）｜系统组（同步/退出登录）· 纯图标行，无背景容器 */}
        <div className="sb-status-bar">
          {collapsed && (
            <button
              className={`sb-status-btn ${workOn ? 'on' : ''}`}
              title={workOn ? '工作模式：个人模块已隐藏（Alt+Shift+W）' : '切换工作模式（Alt+Shift+W）'}
              onClick={toggleWork}
            >
              {ICONS.briefcase}
            </button>
          )}
          <ReminderCenter
            user={user}
            onOpenPlan={() => onMenuChange?.('plan')}
            onOpenSettings={() => onSettingsClick?.()}
          />
          {!workOn && (
            <button
              className={`sb-status-btn ${activeMenu === 'recycle' ? 'on' : ''}`}
              title="回收站"
              onClick={() => onMenuChange?.('recycle')}
            >
              {ICONS.recycle}
            </button>
          )}
          <button
            className="sb-status-btn"
            title="设置"
            onClick={() => onSettingsClick?.()}
          >
            {ICONS.settings}
          </button>
          <button
            className="sb-status-btn"
            title="快捷键说明（按 ? 随时打开）"
            onClick={() => onShortcutsClick?.()}
          >
            {ICONS.shortcuts}
          </button>
          <div className="sb-status-sep" style={{ width: '1px', height: '20px', background: 'rgba(60,60,67,0.15)', margin: '0 4px' }}></div>
          <button
            className={`sb-status-btn sync-icon-btn ${syncState}`}
            title={
              syncState === 'syncing'
                ? `正在同步数据...（上次：${formatLastSync(lastSyncTime)}）`
                : syncState === 'error'
                  ? `同步失败，点击重试（上次：${formatLastSync(lastSyncTime)}）`
                  : `最近同步：${formatLastSync(lastSyncTime)} · 点击手动刷新`
            }
            onClick={handleSync}
          >
            {syncState === 'synced' ? (
              ICONS.sync
            ) : syncState === 'error' ? (
              <svg fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24">
                <circle cx="12" cy="12" r="10"></circle>
                <line x1="12" y1="8" x2="12" y2="12"></line>
                <line x1="12" y1="16" x2="12.01" y2="16"></line>
              </svg>
            ) : (
              <svg fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24" style={{ animation: 'spin 0.9s linear infinite' }}>
                <path d="M21 12a9 9 0 1 1-6.219-8.56"></path>
              </svg>
            )}
            {/* 同步状态灯：图标中心小圆点，颜色表状态（绿·橙·红），白环保证底色兼容 */}
            <span className={`sb-sync-dot ${syncState}`}></span>
          </button>
          <button
            className="sb-status-btn sb-logout-btn"
            title="退出登录"
            onClick={handleLogoutClick}
          >
            <svg fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24">
              <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"></path>
              <polyline points="16 17 21 12 16 7"></polyline>
              <line x1="21" y1="12" x2="9" y2="12"></line>
            </svg>
          </button>
        </div>
      </div>
    </aside>

    {/* 折叠态 · 发展规划二级导航浮层：锚定图标右侧（fixed 不受侧栏 overflow 裁剪），
        条目复用展开态 .sb-annual-sub 样式（margin 由 .sb-annual-flyout 覆盖），交互完全同构 */}
    {collapsed && annualFly && (
      <div ref={annualFlyRef} className="sb-annual-flyout" style={{ left: annualFly.x, top: annualFly.y }}>
        <div className="sb-annual-flyout-head">{labelOf(NAV_MAIN.find(n => n.key === 'annual') || {})}</div>
        {ANNUAL_SUB.map(sub => {
          const on = activeMenu === 'annual' && (annualView || 'overview') === sub.key;
          return (
            <div
              key={sub.key}
              className={`sb-annual-sub ${on ? 'on' : ''}`}
              style={on ? (sub.rgb
                ? { background: `rgba(${sub.rgb},0.1)`, color: sub.color }
                : { background: 'rgba(var(--s-rgb),0.1)', color: 'var(--s-main)' })
                : undefined}
              onClick={() => {
                onMenuChange?.('annual', sub.key);
                setAnnualFly(null);
              }}
            >
              <span className="sb-annual-sub-ic" style={{ color: on ? (sub.color || 'var(--s-main)') : undefined }}>
                <CategoryIcon catKey={sub.key} />
              </span>
              <span className="flex-1 min-w-0 truncate">{sub.label}</span>
              {sub.add && (
                <button
                  type="button"
                  className={`sb-annual-sub-add ${on ? 'on' : ''}`}
                  aria-label={`添加${sub.add}`}
                  title={`添加${sub.add}`}
                  style={on ? { color: sub.color } : undefined}
                  onClick={(e) => {
                    e.stopPropagation();
                    onAnnualAdd?.(sub.key);
                    setAnnualFly(null);
                  }}
                >
                  <svg fill="none" stroke="currentColor" strokeWidth="2.4" viewBox="0 0 24 24" strokeLinecap="round"><path d="M12 5v14M5 12h14"/></svg>
                </button>
              )}
            </div>
          );
        })}
      </div>
    )}

    <AvatarCropModal
      open={!!cropFile}
      file={cropFile}
      onClose={() => setCropFile(null)}
      onConfirm={handleCropConfirm}
    />

    <ConfirmDialog
      open={confirmLogout}
      danger
      title="退出登录？"
      message="退出后需要重新输入账号密码才能登录。"
      confirmText="确认退出"
      onCancel={() => setConfirmLogout(false)}
      onConfirm={() => { setConfirmLogout(false); onLogout?.(); }}
    />
    </>
  );
}
