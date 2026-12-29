import { useState, useEffect, Suspense } from 'react';
import { useAuth } from './context/AuthContext.jsx';
import Login from './pages/Login.jsx';
import { lazyRetry } from './utils/lazyRetry.js';
import { useWorkMode, toggleWorkMode } from './utils/workMode.js';

// 路由级懒加载：登录态下才拉取 Workspace 分块；#annual 预览路由按需拉取
const Workspace = lazyRetry(() => import('./pages/Workspace.jsx'));
const AnnualPlan = lazyRetry(() => import('./pages/AnnualPlan.jsx'));

function FullScreenSpinner() {
  return (
    <div className="flex h-screen items-center justify-center text-ink-400 bg-surface-base">
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '12px' }}>
        <div style={{
          width: '32px', height: '32px',
          border: '3px solid var(--ink-100)',
          borderTopColor: 'var(--s-main)',
          borderRadius: '50%',
          animation: 'spin 0.8s linear infinite'
        }}></div>
        <div className="text-sm" style={{ color: 'var(--text-muted)' }}>加载中...</div>
      </div>
      <style>{`
        @keyframes spin { to { transform: rotate(360deg); } }
      `}</style>
    </div>
  );
}

export default function App() {
  const { user, loading } = useAuth();
  const [hash, setHash] = useState(() => typeof window !== 'undefined' ? window.location.hash : '');
  const [workOn] = useWorkMode();

  useEffect(() => {
    function onHash() { setHash(window.location.hash); }
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  /* 全局快捷键：Alt + Shift + W 切换工作模式（防窥急用） */
  useEffect(() => {
    const onKey = (e) => {
      if (e.altKey && e.shiftKey && (e.code === 'KeyW' || String(e.key).toLowerCase() === 'w')) {
        e.preventDefault();
        toggleWorkMode();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  /* 工作模式：拦截绕过侧边栏的年度规划独立路由（含未登录预览路由） */
  useEffect(() => {
    if (workOn && (hash === '#annual' || hash === '#annual-plan')) {
      window.location.hash = '#home';
    }
  }, [workOn, hash]);

  if (loading) {
    return <FullScreenSpinner />;
  }

  // 沙盒路由：访问 #annual 或 #annual-plan 进入年度规划独立页面
  // (使用内置 mock 数据，无需登录态，便于预览)；工作模式下禁止进入
  if (!workOn && (hash === '#annual' || hash === '#annual-plan')) {
    return (
      <Suspense fallback={<FullScreenSpinner />}>
        <AnnualPlan />
      </Suspense>
    );
  }

  if (!user) return <Login />;

  return (
    <Suspense fallback={<FullScreenSpinner />}>
      <Workspace user={user} />
    </Suspense>
  );
}
