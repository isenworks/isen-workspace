import { useEffect, useState, useCallback } from 'react';

/* ============================================================
 * 工作模式（防窥层）
 *   · 打开：隐藏个人成长/记录类模块，只保留工作相关事项
 *   · 仅做视图层过滤，不删除任何数据；切回个人模式立即恢复
 *   · 状态存 localStorage（按浏览器），多标签通过 storage 事件同步
 *   · 首屏防闪烁：index.html 内联脚本先给 <html> 打 work-mode class
 * ============================================================ */

const KEY = 'pw_work_mode';

/* 工作模式下隐藏的菜单 key（与 Sidebar.NAV_MAIN / Workspace 路由一致） */
export const WORK_HIDDEN_MENUS = new Set(['annual', 'inbox', 'knowledge', 'recycle']);

/* 工作模式下允许展示的事项分类：工作(1) / 能力(2) */
export const WORK_CATEGORIES = new Set([1, 2]);

export function isWorkMode() {
  try { return localStorage.getItem(KEY) === '1'; } catch { return false; }
}

export function isWorkVisibleCategory(cat) {
  const n = Number(cat);
  return Number.isFinite(n) && WORK_CATEGORIES.has(n);
}

/* 事项是否可在工作模式展示（分类为工作/能力） */
export function isWorkVisibleSchedule(t) {
  if (!t) return false;
  return isWorkVisibleCategory(t.category);
}

/* 过滤任务数组（兼容 category / moduleKey 两种字段） */
export function filterWorkTasks(list) {
  if (!Array.isArray(list)) return [];
  return list.filter(t => isWorkVisibleSchedule(t));
}

export function applyWorkModeToDom(on) {
  try {
    document.documentElement.classList.toggle('work-mode', !!on);
    if (on) {
      if (!document.documentElement.dataset.workTitle) {
        document.documentElement.dataset.workTitle = document.title;
      }
      document.title = '工作台';
    } else if (document.documentElement.dataset.workTitle) {
      document.title = document.documentElement.dataset.workTitle;
      delete document.documentElement.dataset.workTitle;
    }
  } catch { /* ignore */ }
}

export function setWorkMode(on) {
  const next = !!on;
  try { localStorage.setItem(KEY, next ? '1' : '0'); } catch { /* ignore */ }
  applyWorkModeToDom(next);
  try { window.dispatchEvent(new CustomEvent('workmode:change', { detail: next })); } catch { /* ignore */ }
  return next;
}

export function toggleWorkMode() {
  return setWorkMode(!isWorkMode());
}

/* 订阅：本标签页自定义事件 + 其他标签页 storage 事件 */
export function subscribeWorkMode(cb) {
  const onCustom = (e) => { applyWorkModeToDom(isWorkMode()); cb(!!e.detail); };
  const onStorage = (e) => {
    if (e.key !== KEY) return;
    const on = e.newValue === '1';
    applyWorkModeToDom(on);
    cb(on);
  };
  window.addEventListener('workmode:change', onCustom);
  window.addEventListener('storage', onStorage);
  return () => {
    window.removeEventListener('workmode:change', onCustom);
    window.removeEventListener('storage', onStorage);
  };
}

/* React Hook：返回 [是否工作模式, 切换函数] */
export function useWorkMode() {
  const [on, setOn] = useState(isWorkMode);
  useEffect(() => subscribeWorkMode(setOn), []);
  const toggle = useCallback(() => toggleWorkMode(), []);
  return [on, toggle];
}
