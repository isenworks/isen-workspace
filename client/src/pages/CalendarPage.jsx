import { useState, useMemo, useCallback, useEffect, useRef } from 'react';
import { today as getToday, fromISODate, startOfWeek, endOfWeek, toISODate, startOfMonth, endOfMonth, addDaysISO } from '../utils/date.js';
import { MODULES, keyToModule, catToModule } from '../utils/categoryMapping.js';
import MonthCalendarGrid from '../components/calendar/MonthCalendarGrid.jsx';
import FocusPanel from '../components/calendar/FocusPanel.jsx';
import Modal from '../components/Modal.jsx';
import ScheduleContextMenu from '../components/ScheduleContextMenu.jsx';
import { useToast } from '../context/ToastContext.jsx';
import { API } from '../api/client.js';
import { store } from '../utils/store.js';
import { useWorkMode } from '../utils/workMode.js';
/* ===== 需求 1-7：从年度规划 AnnualPlan 聚合同源数据 =====
   · 精力：useEnergyHabits hook 拉取真实打卡数据（作息/运动/喝水），8月数据
   · 知力：localStorage 读取书架，只显示在读书 + 自动生成读后思考/思后行动子项
   · 能力：localStorage 读取能力里程碑，只显示 st='doing' 进行中
   · 工作：localStorage 读取工作目标，只显示目标级事项（不展开 KR）
   · 生活：手动创建的 cat=5 日程照常注入主线；生活体验记录（localStorage）不聚合，仅年度规划·生活页展示
   · 计划总结 ethan_schedules：只进日历右栏，不进主线面板（需求 6）*/
import { HABITS, BOOKS, ABILITY, WORK } from '../components/annual/data.js';
import { useEnergyHabits } from '../components/annual/hooks.js';

/* ===== localStorage 读取年度规划用户真实数据（覆盖静态常量）===== */
function readAnnualState(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    if (raw) return JSON.parse(raw);
  } catch { /* ignore */ }
  return fallback;
}
/* 当前用户 id（用于按用户隔离种子化完成标记）*/
function curUserId() {
  try {
    const raw = localStorage.getItem('pw_user');
    const obj = raw ? JSON.parse(raw) : null;
    return (obj && obj.id) ? String(obj.id) : 'anon';
  } catch { return 'anon'; }
}
/* 本月是否已完成种子化（持久化到 localStorage，刷新后依然生效）
   · 标记存在 → seedCreateAll 直接跳过，用户删除的种子事件不会再被复活
   · 切换月份/用户后 key 不同，对新月份仍会触发首次种子化 */
function isSeedDoneForMonth(y, m) {
  try {
    return localStorage.getItem(`seed_done_${curUserId()}_${y}_${m}`) === '1';
  } catch { return false; }
}
function markSeedDoneForMonth(y, m) {
  try { localStorage.setItem(`seed_done_${curUserId()}_${y}_${m}`, '1'); } catch { /* ignore */ }
}
/* 本地"已删除的 ethan_schedules 记录" tombstone（持久化兜底）
   · 场景：用户通过 FocusPanel 删除主线/周主线某条真实 ethan_schedules 事项时，
     正常链路会同步 API.schedules.remove；但如果 API 失败、或刷新窗口期 re-inject
     还把删除的条目又注入 monthTasks，这里用 id 黑名单做最后一道过滤。
   · create/edit 写入时应把 id 从黑名单移出（见 schedule_saved 广播） */
const DELETED_SCHEDULE_LS_KEY = () => `deleted_schedules_${curUserId()}`;
function isScheduleDeletedLocally(id) {
  if (id == null) return false;
  try {
    const raw = localStorage.getItem(DELETED_SCHEDULE_LS_KEY());
    const set = raw ? new Set(JSON.parse(raw)) : new Set();
    return set.has(String(id));
  } catch { return false; }
}
function markScheduleDeletedLocally(id) {
  if (id == null) return;
  try {
    const raw = localStorage.getItem(DELETED_SCHEDULE_LS_KEY());
    const set = raw ? new Set(JSON.parse(raw)) : new Set();
    set.add(String(id));
    localStorage.setItem(DELETED_SCHEDULE_LS_KEY(), JSON.stringify([...set]));
  } catch { /* ignore */ }
}
function unmarkScheduleDeletedLocally(id) {
  if (id == null) return;
  try {
    const raw = localStorage.getItem(DELETED_SCHEDULE_LS_KEY());
    if (!raw) return;
    const set = new Set(JSON.parse(raw));
    if (!set.has(String(id))) return;
    set.delete(String(id));
    localStorage.setItem(DELETED_SCHEDULE_LS_KEY(), JSON.stringify([...set]));
  } catch { /* ignore */ }
}
/* 周主线 WEEK_SEED 的"已删除 id"持久化（刷新后不再复活）
   · 与 ethan_schedules 分开一套：WEEK_SEED 是本地写死的字符串 id（w1..w5），
     它们不会出现在 ethan_schedules 表里，所以走另一套 LS tombstone。
   · 新建的本周主线任务（真实 ethan_schedules 记录）仍走上面 deleted_schedules_* */
const DELETED_WEEK_SEED_LS_KEY = () => `deleted_week_seed_${curUserId()}`;
function isWeekSeedDeletedLocally(id) {
  if (id == null) return false;
  try {
    const raw = localStorage.getItem(DELETED_WEEK_SEED_LS_KEY());
    const set = raw ? new Set(JSON.parse(raw)) : new Set();
    return set.has(String(id));
  } catch { return false; }
}
function markWeekSeedDeletedLocally(id) {
  if (id == null) return;
  try {
    const raw = localStorage.getItem(DELETED_WEEK_SEED_LS_KEY());
    const set = raw ? new Set(JSON.parse(raw)) : new Set();
    set.add(String(id));
    localStorage.setItem(DELETED_WEEK_SEED_LS_KEY(), JSON.stringify([...set]));
  } catch { /* ignore */ }
}
function unmarkWeekSeedDeletedLocally(id) {
  if (id == null) return;
  try {
    const raw = localStorage.getItem(DELETED_WEEK_SEED_LS_KEY());
    if (!raw) return;
    const set = new Set(JSON.parse(raw));
    if (!set.has(String(id))) return;
    set.delete(String(id));
    localStorage.setItem(DELETED_WEEK_SEED_LS_KEY(), JSON.stringify([...set]));
  } catch { /* ignore */ }
}
/* 判断任务/事项的日期 span 是否覆盖到给定周（weekStart~weekEnd 闭区间）*/
function overlapsWeek(t, weekStartISO, weekEndISO) {
  const sd = t.start_date || t.schedule_date || t.date;
  const ed = t.end_date || sd;
  if (!sd) return true; // 无日期的默认算在本周
  return sd <= weekEndISO && ed >= weekStartISO;
}
/* 统一解析一条 ethan_schedules 记录的「日历定位日期」：
   · 重复事项实例 → 实例日期 date（否则所有实例叠在锚点）
   · 多日事项（end_date ≠ start_date）→ start_date，保留 endDate 用于区间铺开
   · 单日事项 → date（历史"移到明天"只改 date、start_date 停在旧日期） */
function resolveScheduleSpan(s) {
  const occ = !!s._repeat_occurrence;
  const startRaw = s.start_date || s.schedule_date || s.date;
  const multiDay = !occ && !!s.end_date && s.end_date !== startRaw;
  const sd = occ ? s.date : (multiDay ? startRaw : (s.date || startRaw));
  return { sd, endDate: multiDay ? s.end_date : null };
}
/* 初始化 weekTasks：先过滤本地已删的 WEEK_SEED，再追加 ethan_schedules 本周内的真实记录（全分类） */
function computeInitialWeekTasks(weekStartISO, weekEndISO, remoteSchedules = []) {
  const seed = WEEK_SEED.filter(t => !isWeekSeedDeletedLocally(t.id));
  const fromSchedules = remoteSchedules
    .filter(s => {
      const { sd, endDate } = resolveScheduleSpan(s);
      if (!sd) return false;
      return sd <= weekEndISO && (endDate || sd) >= weekStartISO;
    })
    .filter(s => s.id == null || !isScheduleDeletedLocally(s.id))
    .map(s => {
      const mod = catToModule(Number(s.category));
      const { sd, endDate } = resolveScheduleSpan(s);
      return {
        id: s.id,
        __origin: 'api',
        __fromSchedule: true,
        moduleKey: mod.key,
        title: s.title || '',
        done: !!s.is_done,
        progress: s.is_done ? 1 : 0,
        is_goal: !!s.is_goal,
        is_failed: !!s.is_failed,
        start_date: sd,
        end_date: endDate,
        schedule_date: sd,
        date: sd,
        note: s.note || '',
        isLongTerm: false,
        start_time: s.start_time || null,
        end_time: s.end_time || null,
        category: Number(s.category),
        priority: s.priority ?? null,
        srcTag: `≡ ${mod.label}事项`,
        srcTagColor: mod.soft,
        srcTagTextColor: mod.color,
      };
    });
  // 去重：同 id + 同日期才视为同一条（重复事项一周内可能有多个实例，不能按 id 合并）
  const seenIds = new Set();
  return [...seed, ...fromSchedules].filter(t => {
    const k = `${t.id}|${t.date || ''}`;
    if (seenIds.has(k)) return false;
    seenIds.add(k);
    return true;
  });
}
const LS_BOOKS    = () => readAnnualState('annual_books_v12', BOOKS);
const LS_ABILITY  = () => readAnnualState('annual_abilities_v2', ABILITY);
const LS_WORK     = () => readAnnualState('annual_work', WORK);
/* 生活体验记录（annual_life）不读取进主线 —— 属记录非计划，仅年度规划·生活页展示；
   cat=5 生活类日程（用户手动创建）不受影响，照常进主线/重点事项 */

/* ============================================================
 * 日历页面 · 月视图容器（v2 交互升级）
 *   - 1) FocusPanel 事项标题点击 → 对应编辑面板
 *   - 2) 复选框独立 stopPropagation，只点它才勾选
 *   - 3) 月历事件 w-1 小圆点 → 复选框，done 状态与主线同步；周末列灰→白
 *   - 4) 日格空白/日期/今日徽章/热力点/+更多 点击 → 当日事项详情弹层（FocusPanel 复用 + 18px card 风格）
 * ============================================================ */

/* ============================================================
 * 日历页面 · 月视图容器（v3 数据聚合升级）
 *   · 1) FocusPanel 事项标题点击 → 对应编辑面板
 *   · 2) 复选框独立 stopPropagation，只点它才勾选
 *   · 3) 月历事件小圆点 → 复选框，done 状态与主线同步；周末列灰→白
 *   · 4) 日格空白/日期/今日/热力点/+更多 点击 → 当日事项详情弹层
 *   · 5) 数据源：年度规划 HABITS/BOOKS/ABILITY/WORK + 计划总结 ethan_schedules API 聚合同源（需求 3/5/6；LIFE 属记录不进主线）
 * ============================================================ */

const HABIT_SHORT_LABEL = {
  sleep: '作息 23点前',
  sport: '运动 ≥30 分',
  water: '喝水 ≥2L',
};
/* 习惯子标签（与短标题对应，用于"习惯同步·作息"场景）*/
const HABIT_TAG_LABEL = {
  sleep: '作息',
  sport: '运动',
  water: '喝水',
};
/* 习惯顺序权重（需求 3：严格按 作息→运动→喝水；FocusPanel 也按此排序，isHabit=true 渲染实心圆）*/
const HABIT_WEIGHT = { sleep: 1, sport: 2, water: 3 };
/* 从习惯名推断类型 key（realHabits 的 key 是 API ID，需要按名称匹配到 sleep/sport/water）*/
function inferHabitKey(name = '') {
  const n = name.toLowerCase();
  if (/睡|sleep|作息|早睡|熬夜/.test(n)) return 'sleep';
  if (/运动|exercise|sport|健身|跑步|run|workout|锻炼/.test(n)) return 'sport';
  if (/喝|water|水|饮水|hydration/.test(n)) return 'water';
  return null;
}

/* ===== 需求 1-7 聚合器：年度规划真实数据 → 主线 task 数组（按 {year, month} 过滤）
 * · isLongTerm=true → FocusPanel 渲染实心圆（不可点击）；false → 复选框（可勾选）
 * · isSubItem=true + indent → 子项缩进（如知力②③归属于①）
 */
function monthPad(n) { return String(n).padStart(2, '0'); }
function dueByToYm(dueBy = '') {
  if (!dueBy) return null;
  if (/^\d{4}-\d{1,2}/.test(dueBy)) {
    const [y, m] = dueBy.split('-');
    return { year: Number(y), month: Number(m) };
  }
  return null;
}

function aggregateTasksFromAnnualPlan(year, month, realHabits = null) {
  const tasks = [];

  /* ========== [1] 精力 HABITS（需求 1：正确抓取 8 月数据 + 实心圆不可点击）
     · 数据源：realHabits（API 真实打卡数据）|| HABITS（静态回退）
     · 标题格式：{短标题}  {月完成率}%  {当月完成}/{月目标}{unit}
     · isHabit=true, isLongTerm=true → FocusPanel 渲染实心圆，不做复选框功能 */
  const habitSrc = realHabits || HABITS;
  const habitList = habitSrc.map(h => {
    const inferredKey = inferHabitKey(h.label || h.name || '');
    return { ...h, _inferredKey: inferredKey };
  }).filter(h => h._inferredKey);

  habitList.sort((a, b) =>
    (HABIT_WEIGHT[a._inferredKey] || 99) - (HABIT_WEIGHT[b._inferredKey] || 99)
  );

  /* 习惯名去 emoji 前缀（与 AnnualPlan 精力页 cleanLabel 同规则）*/
  const HABIT_EMOJI_RE = new RegExp(String.raw`^\s*[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{2300}-\u{23FF}\u{1F000}-\u{1F02F}✅]\s*`, 'gu');

  for (const h of habitList) {
    const habitKey = h._inferredKey;
    // 真实习惯名（API 拉取的用户自定义名，如「作息·23:06/天」「运动·2次/周」「喝水·2L/天」）；
    // 仅离线 mock 回退时才用硬编码短标题 —— 与发展规划精力 tab 数据卡片口径一致
    const cleanLabel = String(h.label || h.name || '').replace(HABIT_EMOJI_RE, '').trim() || HABIT_SHORT_LABEL[habitKey] || '';
    const monthCur = Number(h.month?.[month] ?? 0);
    // 方案 A：按习惯类型分配月目标
    //  - 打卡型（作息/喝水，每日打卡）：月目标 = 当月实际天数（28-31），避免 /12 系统性偏高导致 2月目标 31 天不可能完成
    //  - 次数型（运动，按年总次数）：月目标 = round(年目标 × 当月天数 / 365)，按月长按比例分配
    const daysInMonth = new Date(year, month, 0).getDate();
    const annualTarget = Number(h.target) || 0;
    let monthTarget;
    if (habitKey === 'sport' || h.unit === '次') {
      monthTarget = Math.max(1, Math.round(annualTarget * daysInMonth / 365));
    } else {
      monthTarget = daysInMonth;
    }
    const pct = Math.min(100, Math.round((monthCur / monthTarget) * 100));
    tasks.push({
      id: `hab_${year}_${monthPad(month)}_${habitKey}`,
      moduleKey: 'energy',
      habitKey,
      isHabit: true,
      isLongTerm: true,
      isFromFetch: true,
      title: cleanLabel,
      progress: pct / 100,
      done: pct >= 100,
      // 「4/20天」挂在标签右侧（FocusPanel 渲染 note，浅灰色小字，知力卡片"阅读中·认知成长"同款式）
      note: `${monthCur}/${monthTarget}${h.unit || '天'}`,
      srcTag: `≡ 习惯同步 · ${HABIT_TAG_LABEL[habitKey] || cleanLabel}`,
      srcTagColor: 'rgba(var(--m-energy-rgb),0.08)',
      srcTagTextColor: 'var(--m-energy)',
      habitData: { ...h, monthCur, monthTarget, cleanLabel },
    });
  }

  /* ========== [2] 知力 BOOKS（需求 2：只显示在读书 + 读后思考 + 思后行动，②③缩进）
     · 只抓 st='reading' 的书籍
     · 每本在读书生成 3 条：①读完《书名》 ②输出1组【核心触动+行动计划】 ③行动计划内容
     · ②③ isSubItem=true + indent=1 → FocusPanel 缩进渲染
     · 全部 isLongTerm=true → 实心圆不可点击 */
  const books = LS_BOOKS();
  for (const b of books) {
    if (b.st !== 'reading') continue;
    const bookId = b.bookId || b.t;
    // ① 读完《书名》
    tasks.push({
      id: `book_read_${bookId}`,
      moduleKey: 'cognition',
      isFromFetch: true,
      isLongTerm: true,
      title: `读完《${b.t}》`,
      progress: (Number(b.pct) || 0) / 100,
      done: (Number(b.pct) || 0) >= 100,
      note: `阅读中 · ${b.cat || '知力'}`,
      srcTag: `≡ 书架同步`,
      srcTagColor: 'rgba(0,163,255,0.08)',
      srcTagTextColor: '#0071B3',
      bookData: { ...b },
    });
    // ② 输出 1组【核心触动+行动计划】
    tasks.push({
      id: `book_think_${bookId}`,
      moduleKey: 'cognition',
      isFromFetch: true,
      isLongTerm: true,
      isSubItem: true,
      indent: 1,
      parentId: `book_read_${bookId}`,
      title: '输出 1组【核心触动+行动计划】',
      progress: b.hasInsights ? 1 : 0,
      done: b.hasInsights || false,
      srcTag: '≡ 读后思考',
      srcTagColor: 'rgba(0,163,255,0.08)',
      srcTagTextColor: '#0071B3',
    });
    // ③ 行动计划的内容
    const actionText = b.action || (b.actions && b.actions[0] ? b.actions[0].text : '');
    if (actionText) {
      tasks.push({
        id: `book_action_${bookId}`,
        moduleKey: 'cognition',
        isFromFetch: true,
        isLongTerm: true,
        isSubItem: true,
        indent: 1,
        parentId: `book_read_${bookId}`,
        title: actionText,
        progress: (b.actions && b.actions[0] && b.actions[0].done) ? 1 : 0,
        done: (b.actions && b.actions[0] && b.actions[0].done) || false,
        srcTag: '≡ 思后行动',
        srcTagColor: 'rgba(0,163,255,0.08)',
        srcTagTextColor: '#0071B3',
      });
    }
  }

  /* ========== [3] 能力 ABILITY（需求 3：只显示进行中 st='doing' 的里程碑）
     · 从 localStorage 读取用户真实数据
     · 标题：能力标题 · 里程碑标题
     · isLongTerm：时间跨度（创建→截止）完全在本月内 → false（复选框可勾选）；
       跨月（如 1 月创建 9 月截止的长期能力目标）→ true（实心圆不可勾选）*/
  const abilities = LS_ABILITY();
  for (const ab of abilities) {
    const ms = ab.mstones || [];
    const createdYm = dueByToYm(ab.createdAt || '');
    for (const m of ms) {
      if (m.st !== 'doing') continue;
      const ym = dueByToYm(m.dueBy);
      // 只显示当月里程碑：截止落在其他月份的（如已过期的 08/31）不进本月主线
      if (ym && !(ym.year === year && ym.month === month)) continue;
      const isWithinMonth = !!(ym && ym.year === year && ym.month === month
        && createdYm && createdYm.year === year && createdYm.month === month);
      tasks.push({
        id: `ms_${ab.id}_${m.id}`,
        moduleKey: 'ability',
        isFromFetch: true,
        isLongTerm: !isWithinMonth,
        title: `${ab.title} · ${m.lb}`,
        progress: (Number(m.pct) || 0) / 100,
        done: false,
        dueDate: m.dueBy ? `截止 ${m.dueBy.slice(5).replace('-', '/')}` : undefined,
        srcTag: `≡ ${ab.title}`,
        srcTagColor: 'rgba(var(--m-ability-rgb),0.08)',
        srcTagTextColor: 'var(--m-ability)',
        milestoneData: { abilityId: ab.id, abilityTitle: ab.title, ...m, initial:
          { id: m.id, lb: m.lb, st: m.st, pct: Number(m.pct) || 0, dueBy: m.dueBy, abilityId: ab.id } },
      });
    }
  }

  /* ========== [4] 工作 WORK（需求 4：只显示目标级事项，不展开 KR）
     · 从 localStorage 读取用户真实数据
     · 只显示目标标题，不显示单个 KR
     · isLongTerm：时间跨度（创建→截止）完全在本月内 → false（复选框）；
       跨月（如「找工作 offer」类长周期目标）→ true（实心圆不可勾选）*/
  const workGoals = LS_WORK();
  for (const wk of workGoals) {
    const startYm = dueByToYm(wk.createdAt || '');
    const endYm = dueByToYm(wk.deadline || '');
    // 只显示与本月有交集的目标：[创建月, 截止月] 必须覆盖当前月；
    // 已结束（截止早于本月，如 06/12）或未来才启动的目标不进本月主线
    if (startYm && endYm) {
      const cy = year * 12 + month;
      const sy = startYm.year * 12 + startYm.month;
      const ey = endYm.year * 12 + endYm.month;
      if (!(sy <= cy && ey >= cy)) continue;
    }
    const isWithinMonth = !!(startYm && endYm
      && startYm.year === year && startYm.month === month
      && endYm.year === year && endYm.month === month);
    // 完成状态以发展规划工作 tab 为准（markDone 写入 status='done' + completedAt）；
    // 进度兜底：status 无值时按 KR 完成率算
    const wkDone = wk.status === 'done' || !!wk.completedAt;
    // 单次事件型（mode='event' 或无 KR 的目标）：无进度概念，标记后 FocusPanel 不渲染进度条
    const isEvent = wk.mode === 'event' || !(wk.krs || []).length;
    const krDone = (wk.krs || []).filter(k => k.st === 'done').length;
    const krTotal = (wk.krs || []).length;
    const wkPct = wkDone ? 100 : (krTotal > 0 ? Math.round((krDone / krTotal) * 100) : 0);
    tasks.push({
      id: `wk_goal_${wk.id}`,
      moduleKey: 'work',
      isFromFetch: true,
      isLongTerm: !isWithinMonth,
      isEvent,
      title: wk.title || '',
      progress: wkPct / 100,
      done: wkDone,
      dueDate: wk.deadline ? `截止 ${wk.deadline.slice(5).replace('-', '/')}` : undefined,
      srcTag: `≡ ${wk.label || '工作'}目标`,
      srcTagColor: 'rgba(var(--m-work-rgb),0.08)',
      srcTagTextColor: 'var(--m-work)',
    });
  }

  /* ========== [5] 生活 LIFE —— 不聚合进主线：生活体验属于记录而非计划，
     只保留在年度规划·生活页（AnnualPlan）查看，月周目标/今日计划均不展示 */

  return tasks;
}

/* 精力："体检 + 买复合维生素"等独立事项（用户手动创建的示例，非习惯同步）
   · 与 ethan_schedules 双向同步，FocusPanel 排序排在三个习惯前面（isHabit=false 的非习惯项自动排最前）*/
const SEED_ENERGY_NONHABIT = [];
const WEEK_SEED = [];
const MOCK_EVENTS_RAW = [];

/* ========= 工具：双向更强的标题匹配（解决「体检+买复合维生素」↔「体检复合维生素」左右不同步）
   - 之前用 t.title.slice(0,4) 做单侧前缀，但"体检复合维生素"前4字 = 「体检复合」，主线是「体检+买复合维生素」前4字 = 「体检+买」，前4字不重合导致永不关联
   - 新算法：将标题去符号/空格/中缀，求最长公共子串 ≥ 3 即匹配；同时做双向 exact 包含 + keyword 词典（如 纳瓦尔/宝典/体检/买复合维生素） */
function normTitle(s = '') {
  return String(s).replace(/[\s《》·+—\-\/()（）·,，。.!！?？、:：；;_【】\[\]"'"'≡⇣≥≤]/g, '').toLowerCase();
}
function titleMatches(a = '', b = '') {
  const A = normTitle(a);
  const B = normTitle(b);
  if (!A || !B) return false;
  if (A.includes(B) || B.includes(A)) return true;
  // 最长公共子串 ≥ 3 字符
  const [shorter, longer] = A.length <= B.length ? [A, B] : [B, A];
  for (let n = Math.min(6, shorter.length); n >= 3; n--) {
    for (let i = 0; i + n <= shorter.length; i++) {
      if (longer.includes(shorter.slice(i, i + n))) return true;
    }
  }
  return false;
}

function buildEventsWithTaskLink(raw, tasks) {
  // id 精确索引：API 日程（数字 id）与主线任务（注入时保留同一 schedule id）O(1) 关联。
  // 背景：titleMatches 公共子串≥3 会把 "✈旅游|景德镇" 与 "✈旅游|桂林"（共享前缀）误判为
  // 同一任务，导致勾选串扰（勾桂林，景德镇的格子也勾上）。id 匹配杜绝此类误联。
  // allTasks 顺序 [...monthTasks, ...weekTasks]，先到先得 → month 优先，与原 find 行为一致。
  const byId = new Map();
  for (const t of tasks) {
    if (t?.id == null) continue;
    const k = String(t.id);
    if (!byId.has(k)) byId.set(k, t);
  }
  return raw.map(ev => {
    const mod = keyToModule(
      ({ 1:'work', 2:'ability', 5:'life', 6:'energy', 7:'cognition' })[Number(ev.category)] || 'others'
    );
    // ① id 精确匹配（API 真实日程）；② 兜底：无 id 关联的（mock/合成任务）才走标题模糊匹配
    let match = byId.get(String(ev.id ?? '')) || null;
    if (!match) {
      match = tasks.find(t => t.moduleKey === mod.key && titleMatches((ev.title || ''), t.title))
           || tasks.find(t => titleMatches((ev.title || ''), t.title));
    }
    const done = match ? !!match.done : Boolean(ev.is_done);
    // is_failed 与 done 同构：优先取关联主线任务的三态状态（今日计划右键"标记未完成"后
    // 月历格子/当日面板同步展示红 ✕），无关联时用事件自身字段
    const isFailed = match ? !!match.is_failed : !!ev.is_failed;
    return { ...ev, moduleKey: (match?.moduleKey) || mod.key, taskId: match?.id, is_done: done, is_failed: isFailed };
  });
}

/* ========= 月份 span 过滤（需求 3）：
   · 类别属于五大模块或其他（就是有分类）
   · 时间覆盖到当前月（start <= monthEnd && (end || start) >= monthStart）
   · 如果是全年跨度：start 在当年 1/1 且 end 在当年 12/31 → 不显示（避免主线塞满年度目标） */
function overlapsMonth(task, year, month) {
  const monthStart = `${year}-${String(month).padStart(2, '0')}-01`;
  const monthEndObj = endOfMonth(fromISODate(monthStart));
  const monthEnd = toISODate(monthEndObj);
  const s = task.start_date || task.schedule_date || task.date || null;
  const e = task.end_date || task.due || null;
  if (!s) return true; // 没填日期：默认按"本月"显示
  const start = s;
  const end = e || s;
  if (start > monthEnd || end < monthStart) return false;
  // 全年跨度排除（Jan 1 到 Dec 31 同一年）
  const fullYearStart = `${year}-01-01`;
  const fullYearEnd   = `${year}-12-31`;
  if (start <= fullYearStart && end >= fullYearEnd) return false;
  return true;
}

/* MOCK_EVENTS_RAW 已在上方清空 const MOCK_EVENTS_RAW = [] — 不再有 demo 注入 */

/* ========= 工具：主线任务 → ScheduleForm 初始值 ========= */
function taskToScheduleInitial(task, defaultDate) {
  const mod = keyToModule(task.moduleKey);
  // 关键修复：真实 API 日程必须带回 id，否则 ScheduleForm 走 create 分支 → 编辑保存变成新增（产生重复事项的根因）
  // 仅纯数字 id 视为真实记录；聚合生成的字符串 id（life_/book_/ms_ 等）不带，避免 update 报"缺少id"
  const rawId = task?.schedulePayload?.id ?? task?.id;
  const realId = (rawId != null && (typeof rawId === 'number' || /^\d+$/.test(String(rawId)))) ? rawId : undefined;
  return {
    ...(realId != null ? { id: realId } : {}),
    title: task.title,
    category: mod.cat,
    is_key: true,
    // is_goal 兜底：schedulePayload 存在时由末尾展开覆盖；不存在时从 task 本身取，防止编辑保存后丢失目标标识
    is_goal: task.is_goal ? 1 : (task.schedulePayload?.is_goal ? 1 : 0),
    // is_failed 兜底：同 is_goal 逻辑，三态复选框状态需保留
    is_failed: task.is_failed ? 1 : (task.schedulePayload?.is_failed ? 1 : 0),
    note: [task.dueDate, task.note, task.srcTag].filter(Boolean).join(' · '),
    start_time: '00:00',
    end_time: '00:00',
    schedule_date: defaultDate,
    ...(task?.schedulePayload || {}),
  };
}

function eventToScheduleInitial(ev, date) {
  const mod = keyToModule(ev.moduleKey || 'others');
  // 只保留纯数字 id（真实 ethan_schedules API 记录），聚合生成的字符串 id（life_xxx / book_xxx / ms_xxx 等）
  // 必须丢弃，否则 ScheduleForm 进入 edit 态调用 update → 服务器 Number(id) 失败报"缺少id"
  const rawId = ev.id;
  const isRealScheduleId = typeof rawId === 'number' || /^\d+$/.test(String(rawId));
  // 真实 API 日程：category 用原始数字字段（用户可能手动改成过"生活=5/工作=1/..."），不要用 keyToModule 反查的 cat，
  //   这样 ScheduleForm 能正确高亮当前类型并允许切换"管理类型"
  // 聚合事件：category 用 moduleKey 对应的默认数字
  const category = isRealScheduleId && ev.category != null ? Number(ev.category) : mod.cat;
  return {
    id: isRealScheduleId ? rawId : undefined,
    title: ev.title || ev.name,
    category,
    is_key: (category === 1 || category === 2) ? 1 : (ev.is_key ? 1 : 0),
    is_goal: ev.is_goal ? 1 : 0,
    is_failed: ev.is_failed ? 1 : 0,
    note: ev.note || '',
    start_time: ev.start_time || '09:00',
    end_time: ev.end_time || '10:00',
    duration_min: ev.duration_min != null ? Number(ev.duration_min) : undefined,
    is_done: ev.is_done,
    schedule_date: date || ev.date,
    // 多日事项：把范围带给表单，否则重开编辑面板截止日期恒空
    start_date: ev.start_date || ev.date,
    end_date: ev.end_date || '',
  };
}

/* ========= CalendarPage 容器 ========= */
export default function CalendarPage({ onEditSchedule, onJumpToAnnualView }) {
  // 工作模式：日历只展示工作/能力类事项，隐藏个人主线与习惯热力
  const [workOn] = useWorkMode();
  const todayISO = getToday();
  const todayObj = fromISODate(todayISO);

  const [year, setYear] = useState(todayObj.getFullYear());
  const [month, setMonth] = useState(todayObj.getMonth() + 1);
  const [selectedDate, setSelectedDate] = useState(todayISO);
  const [tabView, setTabView] = useState('week'); // week | month（日视图已移除）

  /* ===== 需求 1：从 API 拉取真实精力习惯数据（含 8 月打卡数据）===== */
  const { realHabits } = useEnergyHabits();

  /* ===== 需求 1-7：月主线 — 首次初始化 + 年/月切换时重算
     · 只聚合年度规划数据（精力/知力/能力/工作/生活），不再混入 ethan_schedules（需求 6）
     · 种子独立事项（体检等手动创建）保留在主线 */
  const computeInitialMonthTasks = useCallback((y, m) => {
    const planTasks = aggregateTasksFromAnnualPlan(y, m, realHabits);
    const seedTasks = SEED_ENERGY_NONHABIT.filter(t => overlapsMonth(t, y, m));
    return [...seedTasks, ...planTasks];
  }, [realHabits]);
  const [monthTasks, setMonthTasks] = useState(() => computeInitialMonthTasks(todayObj.getFullYear(), todayObj.getMonth() + 1));
  // 本周主线：首次挂载先按 WEEK_SEED（过滤本地已删）占位；后续 API.schedules.list 拉完后
  // 再把 ethan_schedules 里"本周内的事项"追加进来（避免刷新后用户新建的本周任务丢失）
  const [weekTasks, setWeekTasks] = useState(() => {
    const todayISO = toISODate(new Date());
    const ws = toISODate(startOfWeek(todayISO));
    const we = toISODate(endOfWeek(todayISO));
    return computeInitialWeekTasks(ws, we, []);
  });

  // 回收站：被删除的主线任务（抓取的事项 isFromFetch 除外）
  const [deletedMonthTasks, setDeletedMonthTasks] = useState([]);
  const [deletedWeekTasks, setDeletedWeekTasks] = useState([]);
  // 强制刷新月历事件 done 态引用
  const [tick, setTick] = useState(0);

  // 全局同步信号：自动/手动同步广播 reload 时 +1，驱动本页「重拉 API + 重读 localStorage 年度数据」
  // （此前日历未订阅同步，导致跨设备数据已到本地但页面不刷新）
  const [syncTick, setSyncTick] = useState(0);
  useEffect(() => store.subscribe(msg => { if (msg?.type === 'reload') setSyncTick(t => t + 1); }), []);

  // 需求 4：当日详情弹层 Modal —— 点击日格空白/日期/今日/热力点/+更多 打开
  const [dayDetail, setDayDetail] = useState(null); // { date } | null

  // 月历格子事件行右键菜单（与主页同款，共享 ScheduleContextMenu 组件）
  const [evCtxMenu, setEvCtxMenu] = useState(null); // { x, y, ev, date } | null
  const [evDeleteConfirm, setEvDeleteConfirm] = useState(null); // 待删除的事件对象 | null
  const toast = useToast();

  /* ====== 需求 6：ethan_schedules 只进日历右栏，不进主线面板 ====== */
  // 计划总结 API 拉取的日程 → 只用于日历右栏事件显示
  const [apiSchedules, setApiSchedules] = useState([]);
  // apiSchedules 的镜像 ref：加载失败时判断「是否首载即失败（还没有任何数据）」用
  const apiSchedulesRef = useRef([]);
  useEffect(() => { apiSchedulesRef.current = apiSchedules; }, [apiSchedules]);
  // 首载失败自动重试计数（成功后清零；连续失败最多自动重试 2 次，防请求风暴）
  const calRetryRef = useRef(0);
  // 种子化完成标记：为 true 后不再用 MOCK_EVENTS_RAW 做 fallback
  // （否则用户删除 API 事件后 MOCK 副本会重新出现 → "删除不成功"假象）
  const [seedDone, setSeedDone] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      // 1) 年度规划重算（realHabits 变化时也触发）
      const planBase = computeInitialMonthTasks(year, month);
      if (!cancelled) {
        setMonthTasks(prev => {
          const stateMap = new Map(prev.map(p => [p.id, { done: p.done, progress: p.progress }]));
          const base = planBase.map(m => {
            const st = stateMap.get(m.id);
            if (!st) return m;
            // 实心圆事项（习惯/跨月）的 done/progress 完全由源数据驱动（习惯打卡率/阅读进度等），
            // 不能被旧状态覆盖 —— 否则 realHabits 异步到达后右侧仍显示初始渲染的 0%
            if (m.isHabit || m.isLongTerm) return m;
            return { ...m, done: st.done, progress: st.done ? 1 : st.progress };
          });
          // 关键：保留用户通过 ScheduleForm 保存后注入的真实 API 事项（__fromSchedule），
          // 否则 realHabits 异步到达触发本 effect 重算时，会把刚建的主线条目整个冲掉（"出现没多久就不见了"）
          const injected = prev.filter(t =>
            t.__fromSchedule && !base.find(b => String(b.id) === String(t.id)) && overlapsMonth(t, year, month)
          );
          return [...base, ...injected];
        });
      }

      const monthS = `${year}-${String(month).padStart(2, '0')}-01`;
      const monthE = toISODate(endOfMonth(fromISODate(monthS)));

      // 2) 种子同步：把 seed 独立日程 + MOCK 演示事件（仅限当前月）统一写入 ethan_schedules
      //    · 第一次打开时用户能看到月历上所有示例事件；之后改类型/删除都能落到真实 API 上
      //    · 已存在的（按 title.trim 去重）跳过，避免重复插入
      //    · 持久化标记：种子化只在"本用户+本月"首次刷新时执行一次，
      //      之后用户删除的事件刷新后不会被重新种子化复活（根因修复）
      const seedCreateAll = async () => {
        if (isSeedDoneForMonth(year, month)) {
          // 已种子化过：直接跳过。绝不能在这里 broadcast reload —— 本组件订阅 reload
          // 会 setSyncTick 重跑本 effect → 再走到这里再 broadcast → 无限重载循环
          // （移动端请求风暴、其他页面数据被饿死/超时的根本原因）
          return;
        }
        let remotes = await API.schedules.list({ from: monthS, to: monthE });
        // 清理重复：同一 title+date 可能因多次种子化产生多条，只留 id 最小的那条
        // （用户删一条还剩多条 → "删了还在"假象）
        const allSchedules = remotes?.schedules || [];
        const seenKey = new Map();
        const dupIds = [];
        for (const s of allSchedules) {
          const k = `${String(s.title || '').trim()}|${s.date || ''}`;
          if (seenKey.has(k)) {
            const prev = seenKey.get(k);
            const keep = Number(prev.id) < Number(s.id) ? prev : s;
            const kill = Number(prev.id) < Number(s.id) ? s : prev;
            dupIds.push(kill.id);
            seenKey.set(k, keep);
          } else {
            seenKey.set(k, s);
          }
        }
        for (const id of dupIds) {
          try { await API.schedules.remove(id); } catch (_) { /* ignore */ }
        }
        // 重新拉取（去重后）
        remotes = await API.schedules.list({ from: monthS, to: monthE });
        const existing = new Set((remotes?.schedules || []).map(s => String(s.title).trim()));
        const seeds = [];
        // 2a) 独立种子（体检等）
        for (const t of SEED_ENERGY_NONHABIT) {
          if (!overlapsMonth(t, year, month)) continue;
          if (existing.has(String(t.title).trim())) continue;
          const mod = keyToModule(t.moduleKey);
          const fbDate = t.start_date || monthS;
          seeds.push({
            title: t.title, start_date: fbDate, date: fbDate, end_date: t.end_date || null,
            category: mod.cat, is_key: 1,
            note: [t.dueDate, t.note].filter(Boolean).join(' · ') || null,
            start_time: null, end_time: null,
          });
        }
        // 2b) MOCK_EVENTS_RAW 当前月内的演示事件 — 写进 ethan_schedules 变成真实 API 记录
        //     （这样月历上所有"OKR Q3 复盘会 14:00"等事项点进去都是 ScheduleForm，能改类型、能删除）
        const mockPrefix = `${year}-${String(month).padStart(2, '0')}`;
        for (const ev of MOCK_EVENTS_RAW) {
          if (!ev.date?.startsWith(mockPrefix)) continue;
          const title = String(ev.title || '').trim();
          if (!title || existing.has(title)) continue;
          const cat = Number(ev.category);
          seeds.push({
            title, start_date: ev.date, date: ev.date, end_date: null,
            category: Number.isFinite(cat) ? cat : 3,
            is_key: cat === 1 || cat === 2 ? 1 : 0,
            note: null,
            start_time: null, end_time: null,
          });
        }
        for (const s of seeds) {
          try { await API.schedules.create(s); } catch (_) { /* dup */ }
        }
        // 落标记：后续刷新不再种子化，删除的事件不会被复活。
        // 不 broadcast reload：本 effect 第 3 步在本轮就会拉到刚建的种子，再广播只会多跑一轮全量重载
        markSeedDoneForMonth(year, month);
      };
      try { await seedCreateAll(); } catch (_) { /* ignore */ }

      // 3) 拉取 ethan_schedules → 日历事件源 + 注入五大模块事项到本月主线
      //    （切页回来后 CalendarPage 重新挂载，monthTasks 初始值为 planBase，
      //     用户新建的事项只存在 API 里，需要从这里重新注入主线）
      try {
        const remote = await API.schedules.list({ from: monthS, to: monthE });
        const remoteSchedules = remote?.schedules || [];
        const mapped = remoteSchedules.map(s => {
          const mod = catToModule(s.category);
          // 重复事项的单次实例：后端返回 date=实例日期、start_date=序列锚点。
          // 日历/主线一律按「实例日期」定位，否则所有实例都会叠在锚点那一天。
          // 单日事项以 date 为准：历史"移到明天"只改 date、start_date 停在旧日期，
          // 若优先取 start_date，日历会画在旧的一天（今日计划/时间线按 date 显示）。
          const { sd, endDate } = resolveScheduleSpan(s);
          return {
            id: s.id,
            __origin: 'api',
            date: sd,
            title: s.title,
            category: s.category,
            moduleKey: mod.key,
            is_done: !!s.is_done,
            // is_goal 必须映射：否则挂载恢复注入主线面板时目标标识丢失，
            // 「重点」看板（模块分组视图只显示 is_goal）看不到目标，只剩时间顺序视图可见
            is_goal: !!s.is_goal,
            is_failed: !!s.is_failed,
            start_time: s.start_time,
            end_time: s.end_time,
            duration_min: s.duration_min,
            note: s.note || '',
            end_date: endDate,
            start_date: sd,
          };
        });
        // 从 apiSchedules 里剔除本地 tombstone 记录（防止日历右栏/月历再显示"已删"事项）
        // 全量口径：与其他页面（今日计划/时间线/主页）一致显示所有日程，
        // 不再做白名单过滤（MOCK 演示时代已结束，主页等入口新建的事项 id 无法登记白名单会被误隐藏）
        const cleaned = mapped
          .filter(s => s.id == null || !isScheduleDeletedLocally(s.id));
        if (!cancelled) { setApiSchedules(cleaned); setSeedDone(true); calRetryRef.current = 0; }

        // 只注入「用户通过 ScheduleForm 新建」的事项到 monthTasks（切页回来恢复）
        // 排除：① planBase 已有（按 title 去重，因为 planBase 用字符串 id、API 用数字 id，id 比对无效）
        //       ② 种子化的 MOCK 演示事件（按 title 匹配 MOCK_EVENTS_RAW，这些不该进主线面板）
        // 全分类放行：其他/财务/自定义类型同样进主线（时间顺序视图显示所有行动计划/日程）
        if (!cancelled) {
          setMonthTasks(prev => {
            const existingTitles = new Set(prev.map(t => normTitle(t.title || '')));
            const mockTitles = new Set(MOCK_EVENTS_RAW.map(e => normTitle(e.title || '')));
            const toInject = mapped
              .filter(s => {
                const sd = s.date || s.start_date;
                if (!sd) return true;
                return sd >= monthS && sd <= monthE;
              })
              .filter(s => {
                const nt = normTitle(s.title || '');
                return !existingTitles.has(nt) && !mockTitles.has(nt);
              })
              // 兜底：本地 tombstone 里标记为已删除的 API 记录，即便拉到也不再注入主线
              .filter(s => s.id == null || !isScheduleDeletedLocally(s.id))
              .map(s => {
                const mod = catToModule(Number(s.category));
                const sdISO = s.start_date || s.date;
                const edISO = s.end_date || sdISO;
                // 单日/本月内事项 → 复选框；跨月跨度事项（如找工作类）→ 实心圆
                const spansMonths = !!(sdISO && edISO && String(sdISO).slice(0, 7) !== String(edISO).slice(0, 7));
                return {
                  id: s.id,
                  __origin: 'api',
                  __fromSchedule: true,
                  moduleKey: mod.key,
                  title: s.title || '',
                  done: !!s.is_done,
                  progress: s.is_done ? 1 : 0,
                  is_goal: !!s.is_goal,
                  is_failed: !!s.is_failed,
                  start_date: s.start_date,
                  end_date: s.end_date || null,
                  schedule_date: s.start_date,
                  date: s.start_date,
                  note: s.note || '',
                  isLongTerm: spansMonths,
                  start_time: s.start_time || null,
                  end_time: s.end_time || null,
                  category: Number(s.category),
                  schedulePayload: s,
                  srcTag: `≡ ${mod.label}事项`,
                  srcTagColor: mod.soft,
                  srcTagTextColor: mod.color,
                };
              });
            if (toInject.length === 0) return prev;
            return [...prev, ...toInject];
          });

          // 同步重算 weekTasks：WEEK_SEED(过滤已删) + ethan_schedules 本周 span 五大模块事项
          // 解决：1) WEEK_SEED 中被删的 id 刷新后不再复活 2) 用户新建的本周 span 事项刷 新后仍存在
          const weekSISO = toISODate(startOfWeek(todayISO));
          const weekEISO = toISODate(endOfWeek(todayISO));
          setWeekTasks(prevWeek => {
            // 保留用户在 WEEK_SEED 合成任务上改过的 done/progress（否则刷新后进度丢失）
            const seedStateMap = new Map();
            prevWeek.forEach(t => {
              if (t && typeof t.id === 'string' && /^w\d+$/.test(t.id)) {
                seedStateMap.set(String(t.id), { done: !!t.done, progress: Number(t.progress || 0), is_failed: !!t.is_failed });
              }
            });
            const recomputed = computeInitialWeekTasks(weekSISO, weekEISO, cleaned);
            // merge: 如果 recomputed 里已经有同 id（真实 api schedule）→ 保留；否则补上 seedState 改动
            return recomputed.map(t => {
              const st = seedStateMap.get(String(t.id));
              if (!st) return t;
              return { ...t, done: st.done, progress: st.done ? 1 : st.progress, is_failed: st.is_failed };
            });
          });
        }
      } catch (_) {
        // 读取/注入失败（移动端网络抖动、8s 超时、非 JSON 兜底，或后续注入过程异常）：
        // 保留上一份 apiSchedules，不清空日历事件源 —— 与主页同款修复，只有成功响应才覆盖。
        // 若当前还没有任何数据（首载即失败），延迟 2.5s 自动重试，最多 2 次，避免移动端首开永久空白
        if (!cancelled && (apiSchedulesRef.current?.length ?? 0) === 0) {
          calRetryRef.current = (calRetryRef.current || 0) + 1;
          if (calRetryRef.current <= 2) {
            setTimeout(() => { if (!cancelled) setSyncTick(t => t + 1); }, 2500);
          }
        }
      }

      if (!cancelled) setTick(v => v + 1);
    })();
    return () => { cancelled = true; };
  }, [year, month, computeInitialMonthTasks, syncTick]);

  /* ===== 跨组件同步：ScheduleForm 保存/删除事项后，实时注入或移除主线对应条目
       · 全分类放行：五大模块 + 其他/财务/自定义类型事项都进主线（时间顺序视图显示所有事项）
       · 并且时间 span 与当前月有交集（overlapsMonth），避免把 2025 年的事项塞进 2026 年视图
       · "更新"操作：先删旧（按 id）再新增，保持分类/配色/span 与最新数据一致
       · "删除"操作：按 id 移除主线条目 */
  useEffect(() => {
    function buildProxyTask(s) {
      const cat = Number(s.category);
      const mod = catToModule(cat);
      // 同 mapped：重复事项实例按实例日期定位，锚点仅代表原始序列起始日
      const { sd: start_date, endDate: end_date } = resolveScheduleSpan(s);
      return {
        id: Number(s.id),
        __origin: 'api',
        __fromSchedule: true,
        moduleKey: mod.key,
        title: s.title || '',
        done: !!s.is_done,
        progress: s.is_done ? 1 : 0,
        is_goal: !!s.is_goal,
        is_failed: !!s.is_failed,
        start_date,
        end_date,
        schedule_date: start_date,
        date: start_date,
        note: s.note || '',
        // 单日/本月内事项 → 复选框；跨月跨度事项（如找工作类）→ 实心圆
        isLongTerm: !!(start_date && end_date && String(start_date).slice(0, 7) !== String(end_date).slice(0, 7)),
        start_time: s.start_time || null,
        end_time: s.end_time || null,
        category: mod.cat,
        schedulePayload: s,
        srcTag: `≡ ${mod.label}事项`,
        srcTagColor: mod.soft,
        srcTagTextColor: mod.color,
      };
    }
    function upsertScheduleIntoMonthTasks(s) {
      if (!s) return;
      // 本地 tombstone 兜底：刚刚被用户删掉的 id 即使 API 短暂回返也不注入主线
      if (s.id != null && isScheduleDeletedLocally(s.id)) return;
      const mod = catToModule(Number(s.category));
      const proxyTask = buildProxyTask(s);
      if (!overlapsMonth(proxyTask, year, month)) return;
      setMonthTasks(prev => {
        const filtered = prev.filter(t => String(t.id) !== String(proxyTask.id));
        const groupFirstIdx = filtered.findIndex(t => t.moduleKey === mod.key);
        if (groupFirstIdx < 0) return [...filtered, proxyTask];
        const copy = [...filtered];
        copy.splice(groupFirstIdx, 0, proxyTask);
        return copy;
      });
    }
    /* 与上面对称：schedule_saved 如果落在本周 span → 也注入 weekTasks，
       保证用户在"本月主线/本周主线"任一 +按钮新建的本周事项，本周面板立刻可见 */
    function upsertScheduleIntoWeekTasks(s) {
      if (!s) return;
      if (s.id != null && isScheduleDeletedLocally(s.id)) return;
      const mod = catToModule(Number(s.category));
      const proxyTask = buildProxyTask(s);
      const ws = toISODate(startOfWeek(todayISO));
      const we = toISODate(endOfWeek(todayISO));
      if (!overlapsWeek(proxyTask, ws, we)) return;
      setWeekTasks(prev => {
        const filtered = prev.filter(t => String(t.id) !== String(proxyTask.id));
        const groupFirstIdx = filtered.findIndex(t => t.moduleKey === mod.key);
        if (groupFirstIdx < 0) return [...filtered, proxyTask];
        const copy = [...filtered];
        copy.splice(groupFirstIdx, 0, proxyTask);
        return copy;
      });
    }
    const unsub = store.subscribe((msg) => {
      if (!msg) return;
      if (msg.type === 'schedule_saved') {
        // 保存回来（新建 / 编辑）：从 tombstone 移出，避免用户先删再改标题新建回来时被误过滤
        if (msg.schedule?.id != null) unmarkScheduleDeletedLocally(msg.schedule.id);
        upsertScheduleIntoMonthTasks(msg.schedule);
        upsertScheduleIntoWeekTasks(msg.schedule);
        // 同步更新 apiSchedules（日历事件源），否则删除/编辑后日历格子不刷新
        setApiSchedules(prev => {
          const idx = prev.findIndex(s => String(s.id) === String(msg.schedule.id));
          const mod = catToModule(Number(msg.schedule.category));
          const { sd, endDate } = resolveScheduleSpan(msg.schedule);
          const mapped = {
            id: msg.schedule.id,
            __origin: 'api',
            date: sd,
            title: msg.schedule.title,
            category: msg.schedule.category,
            moduleKey: mod.key,
            is_done: !!msg.schedule.is_done,
            is_goal: !!msg.schedule.is_goal,
            is_failed: !!msg.schedule.is_failed,
            start_time: msg.schedule.start_time,
            end_time: msg.schedule.end_time,
            duration_min: msg.schedule.duration_min,
            note: msg.schedule.note || '',
            start_date: sd,
            end_date: endDate,
          };
          if (idx < 0) return [...prev, mapped];
          const copy = [...prev];
          copy[idx] = mapped;
          return copy;
        });
        setTick(v => v + 1);
      } else if (msg.type === 'schedule_deleted' && msg.schedule?.id != null) {
        const delId = String(msg.schedule.id);
        // 从主线 + 周主线 + 日历事件源 三处一起删（避免本周卡片/月历里还看得到）
        setMonthTasks(prev => prev.filter(t => String(t.id) !== delId));
        setWeekTasks(prev => prev.filter(t => String(t.id) !== delId));
        setApiSchedules(prev => prev.filter(s => String(s.id) !== delId));
        setTick(v => v + 1);
      }
    });
    return unsub;
  }, [year, month, todayISO]);

  // 经过月份 span 过滤后的主线任务（展示用）；工作模式仅保留工作/能力模块
  const workTaskOk = (t) => {
    if (!workOn) return true;
    const mk = t?.moduleKey || catToModule(Number(t?.category)).key;
    return mk === 'work' || mk === 'ability';
  };
  const visibleMonthTasks = useMemo(
    () => monthTasks.filter(t => overlapsMonth(t, year, month) && workTaskOk(t)),
    [monthTasks, year, month, workOn]
  );
  const visibleWeekTasks = useMemo(
    () => weekTasks.filter(workTaskOk), // week 维度不做全年过滤，保持简洁
    [weekTasks, workOn]
  );

  const monthProgress = (() => {
    const arr = visibleMonthTasks;
    if (!arr.length) return 0;
    return Math.round((arr.reduce((s, t) => s + (t.done ? 1 : t.progress), 0) / arr.length) * 100);
  })();
  const monthTimePct = 55;

  const weekProgress = (() => {
    const arr = visibleWeekTasks;
    if (!arr.length) return 0;
    return Math.round((arr.reduce((s, t) => s + (t.done ? 1 : t.progress), 0) / arr.length) * 100);
  })();
  const weekTimePct = 48;

  const prevMonth = useCallback(() => {
    let m = month - 1, y = year;
    if (m < 1) { m = 12; y -= 1; }
    setMonth(m); setYear(y);
  }, [year, month]);

  const nextMonth = useCallback(() => {
    let m = month + 1, y = year;
    if (m > 12) { m = 1; y += 1; }
    setMonth(m); setYear(y);
  }, [year, month]);

  /* === 组内拖拽排序（来自 FocusPanel onReorder）
       · 跨组禁止（FocusPanel 已通过 groupKey 一致门禁）
       · 仅在传入 tasks 数组内重排，isolate 到对应月/周状态
       · 习惯项 (isHabit) & 子项 (isSubItem) 不参与排序（FocusPanel 已禁 draggable） */
  const reorderTask = useCallback((groupKey, fromId, toId, { isMonth = true } = {}) => {
    const setter = isMonth ? setMonthTasks : setWeekTasks;
    setter(prev => {
      const arr = [...prev];
      const fromIdx = arr.findIndex(t => t.id === fromId);
      const toIdx = arr.findIndex(t => t.id === toId);
      if (fromIdx < 0 || toIdx < 0 || fromIdx === toIdx) return prev;
      // 限制：只允许同 groupKey 范围内互调
      const sameGroup = (t) => t.moduleKey === groupKey;
      // 找到 group 内的序号范围
      const first = arr.findIndex(sameGroup);
      const last = [...arr].map((t, i) => sameGroup(t) ? i : -1).filter(i => i >= 0).sort((a, b) => a - b).at(-1);
      if (first < 0 || last < 0) return prev;
      // 如果目标在 group 范围外，就夹到边界
      const safeToIdx = Math.max(first, Math.min(last, toIdx));
      const [moved] = arr.splice(fromIdx, 1);
      // 经过 splice 后索引偏回 1：再插回 safeToIdx（考虑删掉后索引收缩）
      let insertPos = safeToIdx;
      if (fromIdx < safeToIdx) insertPos -= 1;
      arr.splice(insertPos, 0, moved);
      return arr;
    });
  }, []);

  /* === 勾选主线任务：仅复选框触发（来自 FocusPanel onToggle）
       三态循环（仅 is_goal 目标事项）：○进行中 → ✓已达成 → ○进行中
       普通事项：○ → ✓ → ○（二元切换）
       同步修改月格对应事件的 is_done（MOCK_EVENTS_RAW），保证左卡勾完右格立即变色 */
  const toggleTask = useCallback((taskId, isMonth) => {
    const setter = isMonth ? setMonthTasks : setWeekTasks;
    setter(prev => prev.map(t => {
      if (t.id !== taskId) return t;
      const nextDone = !t.done;
      const nextFailed = false; // 勾选/取消勾选时清除未达成标记
      // 联动：月历事件（标题匹配）的 is_done 立即同步
      MOCK_EVENTS_RAW.forEach(raw => {
        if (titleMatches(raw.title, t.title)) raw.is_done = nextDone;
      });
      // 真实 API 日程（ScheduleForm 新建注入主线）：勾选状态落库，防刷新回滚
      if ((t.__origin === 'api' || t.__fromSchedule === true) && /^\d+$/.test(String(t.id))) {
        setApiSchedules(prev => prev.map(s =>
          String(s.id) === String(t.id) ? { ...s, is_done: nextDone, is_failed: nextFailed } : s));
        API.schedules.update(t.id, { is_done: nextDone, is_failed: nextFailed }).then(r => {
          // 广播勾选结果：主页"本周目标"卡等挂载中的监听方实时同步状态
          const saved = r?.schedule;
          if (saved) {
            saved.is_done = nextDone;
            saved.is_failed = nextFailed;
            store?.broadcast?.({ type: 'schedule_saved', schedule: saved, action: 'update', category: saved.category });
          }
        }).catch(() => {
          setApiSchedules(prev => prev.map(s =>
            String(s.id) === String(t.id) ? { ...s, is_done: !nextDone, is_failed: t.is_failed } : s));
          setTick(v => v + 1);
        });
      }
      // 勾选 → 100%；取消勾选 → 恢复勾选前进度（_prevProgress 暂存），修复取消后仍显示 100%
      return {
        ...t,
        done: nextDone,
        is_failed: nextFailed,
        progress: nextDone ? 1 : (t._prevProgress ?? 0),
        _prevProgress: nextDone ? (t.progress ?? 0) : undefined,
      };
    }));
    setTick(v => v + 1);
  }, []);

  /* === 右键标记目标事项为"未达成"：is_failed=1, is_done=0
       仅 is_goal 目标事项有效（普通事项右键仍是删除） */
  const markFailedTask = useCallback((taskId, isMonth) => {
    const setter = isMonth ? setMonthTasks : setWeekTasks;
    setter(prev => prev.map(t => {
      if (t.id !== taskId) return t;
      const nextFailed = !t.is_failed; // 切换：未标记 → 标记；已标记 → 取消
      const nextDone = nextFailed ? false : t.done; // 标记未达成时清除已勾选
      if ((t.__origin === 'api' || t.__fromSchedule === true) && /^\d+$/.test(String(t.id))) {
        setApiSchedules(prev => prev.map(s =>
          String(s.id) === String(t.id) ? { ...s, is_done: nextDone, is_failed: nextFailed } : s));
        API.schedules.update(t.id, { is_done: nextDone, is_failed: nextFailed }).then(r => {
          // 广播"未达成"标记结果：主页"本周目标"卡等挂载中的监听方实时同步状态
          const saved = r?.schedule;
          if (saved) {
            saved.is_done = nextDone;
            saved.is_failed = nextFailed;
            store?.broadcast?.({ type: 'schedule_saved', schedule: saved, action: 'update', category: saved.category });
          }
        }).catch(() => {
          setApiSchedules(prev => prev.map(s =>
            String(s.id) === String(t.id) ? { ...s, is_done: t.done, is_failed: t.is_failed } : s));
          setTick(v => v + 1);
        });
      }
      return { ...t, done: nextDone, is_failed: nextFailed, progress: nextDone ? 1 : (t._prevProgress ?? 0) };
    }));
    setTick(v => v + 1);
  }, []);

  /* === 右键删除 FocusPanel 任务 → 移入回收站
       · 合成任务（id 非纯数字、非 API 来源）：仅本地删除 + 入回收站（原行为）
       · 真实 ethan_schedules 记录（数字 id / __origin='api' / __fromSchedule）：
           同步调 API.schedules.remove 真正从 DB 删除，否则"刷新后 effect 重新拉 API
           会把该记录再次注入 monthTasks → 删不掉复活"，这是本次根因；
           同时写入本地 tombstone 双保险（极端离线/接口失败也过滤）；
           并且不放入回收站（回收站只存 AnnualPlan 合成任务，避免"还原"一个 DB 已删的东西） */
  const deleteTask = useCallback((task, { isMonth = true } = {}) => {
    const setTasks   = isMonth ? setMonthTasks   : setWeekTasks;
    const setDeleted = isMonth ? setDeletedMonthTasks : setDeletedWeekTasks;
    const tid = task?.id;
    const tidStr = String(tid || '');
    const isRealApiSchedule = (task && (task.__origin === 'api' || task.__fromSchedule === true))
      || (tid != null && /^\d+$/.test(tidStr));

    // 1) 乐观更新：从主线/周主线立即移除（UI 立刻消失）
    let removed = null;
    setTasks(prev => {
      const next = [];
      for (const t of prev) {
        if (String(t.id) === tidStr) { removed = t; continue; }
        next.push(t);
      }
      return next;
    });

    // 2) 真实 API 任务：后端删除 + 广播 + 本地 tombstone；不进回收站
    if (isRealApiSchedule) {
      // 写 tombstone（先写，防止异步删除窗口期有重注入）
      markScheduleDeletedLocally(tid);
      const category = Number(task.category ?? task.schedulePayload?.category ?? null);
      const schedulePayload = task?.schedulePayload ?? { id: tid };
      // 广播：让 apiSchedules 也立刻移除（日历右栏/月历小圆点同步消失）
      store?.broadcast?.({ type: 'schedule_deleted', schedule: { id: tid, category } });
      // 异步调后端 DELETE，完成后再广播一次确保下游 listeners 都知道
      (async () => {
        try {
          if (API?.schedules?.remove) await API.schedules.remove(tid);
        } catch (_) { /* ignore；tombstone 会兜底过滤 */ }
        store?.broadcast?.({ type: 'schedule_deleted', schedule: { id: tid, category } });
      })();
      setTick(v => v + 1);
      void schedulePayload;
      return;
    }

    // 3) 合成任务（AnnualPlan / Seed / WEEK_SEED）：
    //    - WEEK_SEED 任务（id 形如 w1..w5、且是周面板删除）→ 额外写 LS tombstone
    //      （刷新后 useState(computeInitialWeekTasks) 会按 tombstone 过滤掉 → 不再复活）
    //    - 其他 AnnualPlan 合成任务：原逻辑入回收站（可还原，不持久化删除）
    if (removed) setDeleted(prev => [removed, ...prev.filter(x => String(x.id) !== tidStr)]);
    if (!isMonth && typeof tid === 'string' && /^w\d+$/.test(tidStr)) {
      markWeekSeedDeletedLocally(tid);
    }
    setTick(v => v + 1);
  }, []);
  const restoreTask = useCallback((task, { isMonth = true } = {}) => {
    const setTasks   = isMonth ? setMonthTasks   : setWeekTasks;
    const setDeleted = isMonth ? setDeletedMonthTasks : setDeletedWeekTasks;
    // 还原 WEEK_SEED：从本地 tombstone 里一并移除，不然刷新就又消失了
    const tid = task?.id;
    if (!isMonth && typeof tid === 'string' && /^w\d+$/.test(String(tid || ''))) {
      unmarkWeekSeedDeletedLocally(tid);
    }
    setDeleted(prev => prev.filter(t => t.id !== task.id));
    setTasks(prev => (prev.find(x => x.id === task.id) ? prev : [...prev, task]));
    setTick(v => v + 1);
  }, []);
  const openEditorForTask = useCallback((task, { isMonth = true } = {}) => {
    const title = task.title || '';
    const mod = keyToModule(task.moduleKey);
    const tid = String(task.id || '');

    // 真实 ethan_schedules 记录（纯数字 id 或 __origin='api'）：统一走 ScheduleForm「编辑事项」
    const isRealApiSchedule = task.__origin === 'api'
      || (typeof task.id === 'number' || /^\d+$/.test(tid));
    if (isRealApiSchedule) {
      onEditSchedule?.(
        { type: 'schedule', ...taskToScheduleInitial(task, todayISO) },
        { module: task.moduleKey, source: 'focusTask', isMonth }
      );
      return;
    }

    // —— 以下仅处理来自 AnnualPlan 聚合层的合成任务（带 bookData/milestoneData/krData 或 id 前缀可识别）——

    // 知力：① 书籍本身 bookData 存在 OR id 前缀 book_(read|think|action)_ OR 标题含书名/宝典 OR isSubItem（②③）
    const isCognitionBook = task.moduleKey === 'cognition' &&
      (task.bookData || /^book_(read|think|action)_/.test(tid)
        || /《.+》|宝典|书|读|纳瓦尔/.test(title) || task.isSubItem || task.parentId);
    if (isCognitionBook) {
      let bookInitial = task.bookData;
      let tab = task.bookData ? 'basic' : 'insights';
      if (!bookInitial && task.parentId) {
        const parentTask = monthTasks.find(t => t.id === task.parentId)
          || weekTasks.find(t => t.id === task.parentId);
        bookInitial = parentTask?.bookData;
        if (!bookInitial) {
          const bookId = task.parentId.replace(/^book_read_/, '');
          bookInitial = LS_BOOKS().find(b => String(b.bookId) === String(bookId))
            || BOOKS.find(b => String(b.bookId) === String(bookId));
        }
        tab = 'insights';
      }
      if (!bookInitial) {
        bookInitial = BOOKS.find(b => normTitle(b.t) === normTitle(title.replace(/[《》]/g, '')))
          || LS_BOOKS().find(b => normTitle(b.t) === normTitle(title.replace(/[《》]/g, '')))
          || { t: title.replace(/[《》]/g, ''), author: '', st: 'reading', pct: Math.round((task.progress || 0) * 100) };
      }
      onEditSchedule?.(
        { type: 'book', initial: bookInitial, tab },
        { module: task.moduleKey, source: 'focusTask' }
      );
      return;
    }

    // 能力：只有携带 milestoneData.initial（来自 aggregateTasksFromAnnualPlan）才开 MilestoneForm；
    // 没有 milestoneData 的普通 category=2 任务（如用户通过 +新增 → 分类勾到"能力"的普通任务）→ 走 ScheduleForm
    if (task.moduleKey === 'ability' && (task.milestoneData?.initial || /^ms_/.test(tid))) {
      const msInitial = task.milestoneData?.initial || {
        id: task.id, lb: title, st: task.done ? 'done' : task.progress > 0 ? 'doing' : 'pending',
        pct: Math.round((task.progress || 0) * 100), dueBy: task.dueDate?.replace(/^截止 /, '')?.replace('/', '-') || undefined,
      };
      onEditSchedule?.(
        { type: 'milestone', initial: msInitial, title, dueDate: task.dueDate, color: mod.color },
        { module: task.moduleKey, source: 'focusTask' }
      );
      return;
    }

    // 工作：只有携带 krData.initial 或 id 前缀 wk_goal_ 才开 KrForm；
    // 没有 krData 的普通 category=1 任务 → 走 ScheduleForm
    if (task.moduleKey === 'work' && (task.krData?.initial || /^wk_goal_/.test(tid))) {
      const krInitial = task.krData?.initial || {
        id: task.id, t: title, v: Math.round((task.progress || 0) * 100), tgt: 100, u: '%',
        st: task.done ? 'done' : task.progress > 0 ? 'doing' : 'pending',
      };
      onEditSchedule?.(
        { type: 'kr', initial: krInitial, title, color: mod.color, progress: Math.round((task.progress || 0) * 100) },
        { module: task.moduleKey, source: 'focusTask' }
      );
      return;
    }

    // 生活 / 精力 / 以及以上所有"虽 moduleKey=ability/work 但无专属数据"的普通任务 → 统一走 ScheduleForm
    onEditSchedule?.(
      { type: 'schedule', ...taskToScheduleInitial(task, todayISO) },
      { module: task.moduleKey, source: 'focusTask', isMonth }
    );
  }, [onEditSchedule, todayISO, monthTasks, weekTasks]);

  /* === 标签点击跳转：关联/同步/习惯同步·作息 等 srcTag 胶囊
       · 依据 task.moduleKey 映射到 AnnualPlan 的 view：
         energy→energy | cognition→cognition | ability→ability | work→work | life→life */
  const MODULE_TO_ANNUAL_VIEW = {
    energy:    'energy',
    cognition: 'cognition',
    ability:   'ability',
    work:      'work',
    life:      'life',
  };
  const handleTagClick = useCallback((task) => {
    if (!task || !onJumpToAnnualView) return;
    const viewKey = MODULE_TO_ANNUAL_VIEW[task.moduleKey] || 'overview';
    onJumpToAnnualView(viewKey, { task });
  }, [onJumpToAnnualView]);

  /* === 月历勾选同步：事件行复选框 → 若有 taskId 则同步主线 done；否则仅翻转事件 is_done === */
  const handleEventToggle = useCallback((ev, date) => {
    // 1) 如果与左卡关联，先同步左卡 done（勾选完成同时清除"未完成"标记，与 KeyTasks.toggle 同语义）
    if (ev.taskId) {
      // month/week 都尝试改一下（用户周tab也可能看上月任务）
      setMonthTasks(prev => prev.map(t =>
        t.id === ev.taskId ? { ...t, done: !t.done, progress: !t.done ? 1 : t.progress, is_failed: !t.done ? false : !!t.is_failed } : t
      ));
      setWeekTasks(prev => prev.map(t =>
        t.id === ev.taskId ? { ...t, done: !t.done, progress: !t.done ? 1 : t.progress, is_failed: !t.done ? false : !!t.is_failed } : t
      ));
    }
    // 2) 事件自身状态翻转（若未匹配到 taskId 也能独立勾选）
    MOCK_EVENTS_RAW.forEach(raw => {
      if (raw.date === date && (raw.title || '') === (ev.title || '')) {
        raw.is_done = !raw.is_done;
      }
    });
    // 3) 真实 API 日程：勾选状态必须落库（根因修复 —— 之前只改内存态，
    //    切月/刷新后 effect 重新拉取服务端旧值把 is_done 覆盖回去 →「保存不成功」）
    const isRealApiSchedule = ev.__origin === 'api'
      || (ev.id != null && /^\d+$/.test(String(ev.id)));
    if (isRealApiSchedule && ev.id != null) {
      const nextDone = !Boolean(ev.is_done || ev.done);
      // 勾选完成同时清除"未完成"标记（与 KeyTasks.toggle / FocusPanel 同语义），取消勾选保留
      const nextFailed = nextDone ? false : !!ev.is_failed;
      // 乐观更新本地事件源：月历格子 / 当日详情立即变色（含未注入主线的 category=3 事项）
      setApiSchedules(prev => prev.map(s =>
        String(s.id) === String(ev.id) ? { ...s, is_done: nextDone, is_failed: nextFailed } : s));
      (async () => {
        try {
          await API.schedules.update(ev.id, { is_done: nextDone, is_failed: nextFailed });
        } catch (_) {
          // 失败回滚乐观更新
          setApiSchedules(prev => prev.map(s =>
            String(s.id) === String(ev.id) ? { ...s, is_done: !nextDone } : s));
          setTick(v => v + 1);
        }
      })();
    }
    // 强制刷新（改变引用 → useMemo 重建 monthEvents）
    setTick(v => v + 1);
  }, []);

  /* === 月历事件标题点击 → 开对应编辑面板（左卡同映射逻辑） === */
  const handleEventClick = useCallback((ev, date) => {
    const mod = keyToModule(ev.moduleKey || 'others');
    const title = ev.title || ev.name || '';
    const isRealApiSchedule = ev.__origin === 'api'
      || (typeof ev.id === 'number' || /^\d+$/.test(String(ev.id)));

    // ====== 最高优先级：真实 ethan_schedules（计划总结页创建的事项）一律走 ScheduleForm「编辑事项」
    //        标题如"给家树买生日礼物、看电影《奥德赛》" → 用户点标题时必须可直接改类型/时间/删除
    if (isRealApiSchedule) {
      onEditSchedule?.(
        { type: 'schedule', ...eventToScheduleInitial(ev, date) },
        { module: ev.moduleKey, source: 'calendarEvent', date }
      );
      return;
    }

    // ====== 非真实 API 事件（MOCK 演示数据 / AnnualPlan 聚合 overlay）：
    //        按 moduleKey + 标题特征分流到专用面板；匹配不到才走 ScheduleForm「新建事项」兜底
    if (ev.moduleKey === 'cognition' && /《.+》|宝典|书|读|纳瓦尔|笔记/.test(title)) {
      const matched = BOOKS.find(b =>
        titleMatches(b.t, title) || normTitle(title).includes(normTitle(b.t))
      );
      const bookInitial = matched || {
        t: title.replace(/[《》]/g, '').replace(/读完|第.*章|笔记|纳瓦尔/g, '').trim() || title,
        st: ev.is_done ? 'done' : 'reading', pct: ev.is_done ? 100 : 30,
      };
      onEditSchedule?.(
        { type: 'book', initial: bookInitial, tab: matched ? 'basic' : 'insights' },
        { module: ev.moduleKey, source: 'calendarEvent', date }
      );
      return;
    }
    if (ev.moduleKey === 'ability') {
      onEditSchedule?.(
        { type: 'milestone', initial: { lb: title, st: ev.is_done ? 'done' : 'doing', pct: ev.is_done ? 100 : 20 }, title, color: mod.color },
        { module: ev.moduleKey, source: 'calendarEvent', date }
      );
      return;
    }
    if (ev.moduleKey === 'work') {
      onEditSchedule?.(
        { type: 'kr', initial: { t: title, v: ev.is_done ? 100 : 30, tgt: 100, u: '%', st: ev.is_done ? 'done' : 'doing' },
          title, color: mod.color, progress: ev.is_done ? 100 : 30 },
        { module: ev.moduleKey, source: 'calendarEvent', date }
      );
      return;
    }
    onEditSchedule?.(
      { type: 'schedule', ...eventToScheduleInitial(ev, date) },
      { module: ev.moduleKey, source: 'calendarEvent', date }
    );
  }, [onEditSchedule]);

  /* === 月历格子右键菜单动作（与主页 handleCtxAction 同款语义，适配本页数据源） ===
     · edit        → 复用 handleEventClick 的编辑面板路由（真实日程→ScheduleForm，合成→专用面板）
     · markFailed  → 有关联主线任务走 markFailedTask（乐观+落库+广播）；无关联的真实日程直接落库
     · moveToInbox → 事项标题建小记（自动带"待办"标签）→ 删除原事项（复用 deleteTask：真实记录
                     落库+广播驱动三处状态同步、合成任务入本地回收站）
     · delete      → 二次确认（与主页删除文案一致）→ deleteTask */
  const handleEvCtxAction = useCallback(async (action) => {
    const m = evCtxMenu;
    if (!m?.ev) return;
    const { ev, date } = m;
    setEvCtxMenu(null);

    if (action === 'edit') {
      handleEventClick(ev, date);
      return;
    }

    if (action === 'markFailed') {
      // 有关联主线任务：复用 markFailedTask（含 API 落库 / 广播 / 失败回滚）
      if (ev.taskId) { markFailedTask(ev.taskId, true); return; }
      // 无关联但真实 API 记录：直接落库（语义与主页一致：标记未完成时清完成态）
      const isReal = ev.__origin === 'api' || (ev.id != null && /^\d+$/.test(String(ev.id)));
      if (!isReal) return; // 合成事件无后端载体，仅忽略
      const nextFailed = !ev.is_failed;
      setApiSchedules(prev => prev.map(s =>
        String(s.id) === String(ev.id) ? { ...s, is_done: false, is_failed: nextFailed } : s));
      setTick(v => v + 1);
      try {
        const r = await API.schedules.update(ev.id, {
          is_done: false, is_failed: nextFailed,
          ...(ev._repeat_occurrence ? { occurrence_date: ev.date } : {}),
        });
        const saved = r?.schedule;
        if (saved) store.broadcast({ type: 'schedule_saved', schedule: saved, action: 'update', category: saved.category });
      } catch (e) {
        setApiSchedules(prev => prev.map(s =>
          String(s.id) === String(ev.id) ? { ...s, is_done: ev.is_done, is_failed: ev.is_failed } : s));
        setTick(v => v + 1);
        toast.error(e.message);
      }
      return;
    }

    if (action === 'moveToTomorrow') {
      // 移到明天：真实记录顺延一天；合成事件（固定日程/生日等）没有后端载体，忽略
      const isReal = ev.__origin === 'api' || (ev.id != null && /^\d+$/.test(String(ev.id)));
      if (!isReal) { toast.error('该事项不支持改期'); return; }
      const tomorrow = addDaysISO(ev.date || date, 1);
      try {
        const r = await API.schedules.update(ev.id, { date: tomorrow, start_date: tomorrow, is_failed: 0 });
        const saved = r?.schedule;
        if (saved) store.broadcast({ type: 'schedule_saved', schedule: saved, action: 'update', category: saved.category });
        else store.broadcast({ type: 'reload' });
        toast.success('已移到明天');
      } catch (e) { toast.error(e.message || '移到明天失败'); }
      return;
    }

    if (action === 'continueTomorrow') {
      // 明天继续：复制一份到明天，原事项不动；勾选/拆解进度归零、不带重复规则
      const title = String(ev.title || '').trim();
      if (!title) { toast.error('事项标题为空，无法复制'); return; }
      const tomorrow = addDaysISO(ev.date || date, 1);
      let subs = null;
      try {
        const arr = JSON.parse(ev.subtasks || '[]');
        if (Array.isArray(arr) && arr.length) subs = arr.map(x => ({ ...x, done: false }));
      } catch { /* 拆解数据损坏时不带拆解 */ }
      try {
        const r = await API.schedules.create({
          title,
          date: tomorrow,
          start_date: tomorrow,
          start_time: ev.start_time || null,
          end_time: ev.end_time || null,
          duration_min: ev.duration_min != null ? Number(ev.duration_min) : null,
          category: ev.category,
          is_key: ev.is_key ? 1 : 0,
          is_goal: 0,
          is_failed: 0,
          priority: ev.priority ?? null,
          repeat_rule: 'none',
          note: ev.note || null,
          subtasks: subs,
        });
        const saved = r?.schedule;
        if (saved) store.broadcast({ type: 'schedule_saved', schedule: saved, action: 'create', category: saved.category });
        else store.broadcast({ type: 'reload' });
        toast.success('已复制一条到明天');
      } catch (e) { toast.error(e.message || '复制到明天失败'); }
      return;
    }

    if (action === 'moveToInbox') {
      const title = String(ev.title || '').trim();
      if (!title) { toast.error('事项标题为空，无法移入小记'); return; }
      try {
        const r = await API.inbox.tags();
        const todoTag = (r.tags || []).find(t => t.name === '待办');
        await API.inbox.create({ content: `<p>${title}</p>`, tag_id: todoTag ? todoTag.id : null });
        // 小记创建成功后删除原事项（真实记录落库+广播 / 合成任务本地回收站）
        deleteTask({ ...ev, id: ev.taskId ?? ev.id }, { isMonth: true });
        toast.success(todoTag ? '已移入小记（待办）' : '已移入小记');
      } catch (e) { toast.error(e.message || '移入小记失败'); }
      return;
    }

    if (action === 'delete') {
      setEvDeleteConfirm(ev);
    }
  }, [evCtxMenu, handleEventClick, markFailedTask, deleteTask, toast]);

  const weekStart = startOfWeek(todayISO);
  const weekEnd = endOfWeek(todayISO);
  // 两种形态：M.D 用于标题展示（9.14-9.20）；ISO 用于与 todayISO 做区间比较（onAdd 默认日期）
  const weekStartStr = `${weekStart.getMonth() + 1}.${weekStart.getDate()}`;
  const weekEndStr = `${weekEnd.getMonth() + 1}.${weekEnd.getDate()}`;
  const weekStartISO = toISODate(weekStart);
  const weekEndISO = toISODate(weekEnd);

  /* === 月历事项：加入 taskId/is_done 引用同步左卡
       需求 6：日历右栏显示「计划总结 ethan_schedules + 本月主线单日事项」=== */
  const allTasks = useMemo(() => [...monthTasks, ...weekTasks], [monthTasks, weekTasks, tick]);
  // MOCK 演示事件 vs API 真实日程去重：同 date+title 优先保留 API 记录（有 id → 点击走 ScheduleForm，
  // 才有左下角删除按钮 + 类型修改落库；MOCK 副本没有 id 会被路由到 KrForm/MilestoneForm）
  function dedupeMockVsApi(mockRaw, apiRaw) {
    // 先对 apiRaw 自身去重（DB 可能因多次种子化产生重复条目），按 date|title 保留第一个
    const seenApi = new Set();
    const apiDeduped = apiRaw.filter(e => {
      const k = `${e.date}|${String(e.title || '').trim()}`;
      if (seenApi.has(k)) return false;
      seenApi.add(k);
      return true;
    });
    const apiKeys = new Set(apiDeduped.map(e => `${e.date}|${String(e.title || '').trim()}`));
    const mockOnly = mockRaw.filter(e => !apiKeys.has(`${e.date}|${String(e.title || '').trim()}`));
    return [...apiDeduped, ...mockOnly];
  }
  const monthEvents = useMemo(() => {
    const prefix = `${year}-${String(month).padStart(2, '0')}`;
    // 多日事项：范围与当月有交集即纳入（开始日在上月、截止日跨进本月也要显示在日历上）
    const mStart = `${prefix}-01`;
    const mEnd = `${prefix}-${String(new Date(year, month, 0).getDate()).padStart(2, '0')}`;
    // 起止取 start_date/date/end_date 并集：历史行存在 start_date≠date 的脏数据，
    // 只看 date 会把「date 在本月、start_date 在上月」的事项误过滤掉
    const apiRaw = apiSchedules.filter(e => {
      if (!e.date || e.is_goal) return false;
      if (workOn && ![1, 2].includes(Number(e.category))) return false;
      const dates = [e.start_date, e.date, e.end_date].filter(Boolean).sort();
      if (!dates.length) return false;
      return dates[0] <= mEnd && dates[dates.length - 1] >= mStart;
    });
    // 种子化完成后：只用 API 数据（用户删除 API 事件后不会被 MOCK fallback 复活）
    const mockRaw = seedDone ? [] : MOCK_EVENTS_RAW.filter(e => e.date && e.date.startsWith(prefix));
    return buildEventsWithTaskLink(dedupeMockVsApi(mockRaw, apiRaw), allTasks);
  }, [year, month, allTasks, apiSchedules, seedDone, workOn]);

  /* 习惯打卡热力图：从 realHabits（API 真实数据）聚合
     · realHabits = null 时（网络/未登录）回退空对象 → 格子右下角不显示
     · realHabits[i].allDates 是该习惯所有打卡日期 ["2026-09-01", ...]
     · habitsMap[date] = 当天完成的习惯数量
     · habitTarget = 习惯总数（动态分母）*/
  const { habitsMap, habitTarget } = useMemo(() => {
    if (!realHabits || realHabits.length === 0) return { habitsMap: {}, habitTarget: 0 };
    const map = {};
    for (const h of realHabits) {
      const dates = h.allDates || [];
      for (const d of dates) map[d] = (map[d] || 0) + 1;
    }
    return { habitsMap: map, habitTarget: realHabits.length };
  }, [realHabits]);

  const weekdayZh = ['日','一','二','三','四','五','六'];
  const detailDateObj = dayDetail?.date ? fromISODate(dayDetail.date) : null;
  const detailEvents = useMemo(() => {
    if (!dayDetail?.date) return [];
    const d = dayDetail.date;
    // 当天命中：锚点日期一致，或 start_date/end_date 区间覆盖当天（多日事项/脏数据都能命中）
    const hit = e => {
      if (e.is_goal) return false;
      if (workOn && ![1, 2].includes(Number(e.category))) return false;
      if (e.date === d) return true;
      const dates = [e.start_date, e.date, e.end_date].filter(Boolean).sort();
      return dates.length > 0 && dates[0] <= d && dates[dates.length - 1] >= d;
    };
    const apiRaw = apiSchedules.filter(hit);
    const mockRaw = seedDone ? [] : MOCK_EVENTS_RAW.filter(hit);
    return buildEventsWithTaskLink(dedupeMockVsApi(mockRaw, apiRaw), allTasks);
  }, [dayDetail?.date, allTasks, apiSchedules, seedDone, workOn]);

  /* 主线卡标题行内嵌：本周/本月 分段切换（紧跟"主线"标题）+ 日期辅助
     · 周 = 本周日期区间（MM/DD-MM/DD）；月 = 当前浏览年月（切月跟随，比原固定"本月"文字信息更全） */
  const mainTitleExtra = (
    <>
      <div className="tab-group compact flex-shrink-0">
        <button className={tabView === 'week' ? 'active' : ''} onClick={() => setTabView('week')}>本周</button>
        <button className={tabView === 'month' ? 'active' : ''} onClick={() => setTabView('month')}>本月</button>
      </div>
      <span className="text-[12px] text-[var(--text-muted)] tabular-nums truncate">
        {tabView === 'month'
          ? `${year}年${month}月`
          : `${weekStartStr}-${weekEndStr}`}
      </span>
    </>
  );

  return (
    <div className="flex-1 min-w-0 max-w-[1320px] flex flex-col gap-4">
      {/* ===== Body: 12 列网格（原顶部横条已整合：年月切换/新建 → 日历卡顶部，周/月 → 主线卡内） ===== */}
      <div className="grid grid-cols-12 gap-4">
        <div className="col-span-12 lg:col-span-4 flex flex-col gap-4">
          {tabView === 'month' && (
            <FocusPanel
              fill
              type="month"
              accentColor="var(--s-main)"
              title="目标"
              titleByView={{ module: '目标', time: '日程' }}
              tasks={visibleMonthTasks}
              progressPct={monthProgress}
              timePct={monthTimePct}
              moduleGoalsOnly
              titleExtra={mainTitleExtra}
              onToggle={(id) => toggleTask(id, true)}
              onMarkFailed={(id) => markFailedTask(id, true)}
              onAdd={() => {
                // 新建目标：默认当天（浏览其他月份时落在该月 1 号），全天无时刻
                const ym = `${year}-${String(month).padStart(2, '0')}`;
                const date = todayISO.slice(0, 7) === ym ? todayISO : `${ym}-01`;
                onEditSchedule?.({ date, is_goal: 1 });
              }}
              onEditTask={(task) => openEditorForTask(task, { isMonth: true })}
              onDeleteTask={(task) => deleteTask(task, { isMonth: true })}
              onRestoreTask={(task) => restoreTask(task, { isMonth: true })}
              onTagClick={handleTagClick}
              onReorder={(gk, fid, tid) => reorderTask(gk, fid, tid, { isMonth: true })}
              deletedTasks={deletedMonthTasks}
            />
          )}

          {tabView === 'week' && (
            <FocusPanel
              fill
              type="week"
              accentColor="var(--s-main)"
              title="目标"
              titleByView={{ module: '目标', time: '日程' }}
              tasks={visibleWeekTasks}
              progressPct={weekProgress}
              timePct={weekTimePct}
              moduleGoalsOnly
              titleExtra={mainTitleExtra}
              onToggle={(id) => toggleTask(id, false)}
              onMarkFailed={(id) => markFailedTask(id, false)}
              onAdd={() => {
                // 新建目标：默认当天（浏览其他周时落在该周周一），全天无时刻
                const date = (todayISO >= weekStartISO && todayISO <= weekEndISO) ? todayISO : weekStartISO;
                onEditSchedule?.({ date, is_goal: 1 });
              }}
              onEditTask={(task) => openEditorForTask(task, { isMonth: false })}
              onDeleteTask={(task) => deleteTask(task, { isMonth: false })}
              onRestoreTask={(task) => restoreTask(task, { isMonth: false })}
              onTagClick={handleTagClick}
              onReorder={(gk, fid, tid) => reorderTask(gk, fid, tid, { isMonth: false })}
              deletedTasks={deletedWeekTasks}
            />
          )}
        </div>

        {/* 右栏：月日历网格（勾选/编辑/空白点击统一走上面的 handlers） */}
        <div className="col-span-12 lg:col-span-8">
          <div
            className="bg-white"
            style={{ borderRadius: '18px', boxShadow: '0 0 0 1px rgba(0,0,0,0.04), 0 8px 32px rgba(0,0,0,0.06)' }}
          >
            {/* 顶部（原页面横条整合至此）：年月切换 + 新建 */}
            <div
              className="flex items-center gap-4 px-5 pt-4 pb-3 flex-wrap"
              style={{ borderBottom: '1px solid rgba(0,0,0,0.04)' }}
            >
              <div className="flex items-center gap-1">
                <button onClick={prevMonth} className="w-8 h-8 rounded-xl hover:bg-black/5 flex items-center justify-center text-[var(--text-muted)] flex-shrink-0 transition">
                  <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24"><path d="M15 18l-6-6 6-6"></path></svg>
                </button>
                <span className="text-[15px] font-bold text-[var(--text-1)] min-w-[92px] text-center tracking-tight">
                  {year}年{month}月
                </span>
                <button onClick={nextMonth} className="w-8 h-8 rounded-xl hover:bg-black/5 flex items-center justify-center text-[var(--text-muted)] flex-shrink-0 transition">
                  <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24"><path d="M9 18l6-6-6-6"></path></svg>
                </button>
              </div>

              <div className="flex-1" />

              <button
                onClick={() => onEditSchedule?.()}
                className="px-3.5 py-1.5 rounded-[9px] text-[13px] font-semibold text-white bg-[color:var(--s-main)] hover:brightness-105 transition border-none cursor-pointer"
                style={{ boxShadow: '0 3px 8px rgba(var(--s-rgb),0.25)' }}
              >
                + 新建
              </button>
            </div>

            <MonthCalendarGrid
              year={year}
              month={month}
              selectedDate={selectedDate}
              onSelectDate={setSelectedDate}
              events={monthEvents}
              habitsMap={workOn ? {} : habitsMap}
              habitTarget={workOn ? 0 : habitTarget}
              onEventToggle={handleEventToggle}
              onEventClick={handleEventClick}
              onCellOpenDay={(date) => setDayDetail({ date })}
              onEventContextMenu={(ev, date, x, y) => setEvCtxMenu({ x, y, ev, date })}
            />

            {/* 图例栏：手机端 9px + 7px 色点 + nowrap，四模块图例与「今日/选中」同一行；桌面端不变 */}
            <div
              className="flex items-center gap-4 px-5 py-3 pb-4 flex-wrap max-sm:gap-2 max-sm:px-3 max-sm:flex-nowrap"
              style={{ borderTop: '1px solid rgba(0,0,0,0.04)' }}
            >
              {MODULES.filter(m => m.key !== 'others').map(m => (
                <span key={m.key} className="inline-flex items-center gap-1.5 text-[12px] font-medium text-[var(--text-muted)] max-sm:text-[9px] max-sm:gap-1">
                  <span className="w-2 h-2 rounded-full max-sm:w-[7px] max-sm:h-[7px]" style={{ background: m.color }} />
                  {m.label}
                </span>
              ))}
              <div className="flex-1" />
              <span className="inline-flex items-center gap-1.5 text-[12px] font-medium text-[color:var(--s-main)] max-sm:text-[9px] max-sm:gap-1">
                <span className="w-2 h-2 rounded-full max-sm:w-[7px] max-sm:h-[7px]" style={{ background: 'var(--s-main)', boxShadow: '0 2px 6px rgba(var(--s-rgb),0.35)' }} />
                今日
              </span>
              <span className="inline-flex items-center gap-1.5 text-[12px] font-medium text-[color:var(--s-deep)] max-sm:text-[9px] max-sm:gap-1">
                <span className="w-2 h-2 rounded-full max-sm:w-[7px] max-sm:h-[7px]" style={{ background: 'transparent', boxShadow: 'inset 0 0 0 2px rgba(var(--s-rgb),0.45)' }} />
                选中
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* ===== 需求 4：当日事项详情 Modal（复用 FocusPanel 面板样式 + 玻璃卡 18px 倒角）===== */}
      {dayDetail && detailDateObj && (
        <Modal
          open
          onClose={() => setDayDetail(null)}
          title={
            <div className="flex items-center gap-2">
              <span className="inline-flex items-center px-3 py-1 rounded-full text-[12px] font-bold"
                style={{ background: 'rgba(var(--s-rgb),0.10)', color: 'var(--s-deep)' }}>
                {detailDateObj.getMonth() + 1}.{detailDateObj.getDate()} 周{weekdayZh[detailDateObj.getDay()]}
              </span>
              <span className="text-[var(--text-1)]">当日事项</span>
              <span className="text-[12px] font-bold text-[var(--text-muted)] ml-1">{detailEvents.length} 条</span>
            </div>
          }
          footer={
            <button
              className="px-3.5 py-1.5 rounded-[7px] text-[13px] font-semibold text-white bg-[color:var(--s-main)] hover:brightness-105 transition border-none cursor-pointer"
              style={{ boxShadow: '0 3px 8px rgba(var(--s-rgb),0.25)' }}
              onClick={() => {
                onEditSchedule?.(
                  { type: 'schedule', schedule_date: dayDetail.date, start_time: '00:00', end_time: '00:00' },
                  { source: 'dayDetailNew', date: dayDetail.date }
                );
              }}
            >+ 新增当日事项</button>
          }
          maxWidth={520}
        >
          <div className="flex flex-col gap-4">
            {detailEvents.length === 0 ? (
              <div className="py-8 text-center">
                <div className="text-[14px] font-medium text-ink-300">当日还没有安排</div>
              </div>
            ) : (
              <FocusPanel
                type="day"
                accentColor="var(--s-main)"
                title={`${detailDateObj.getMonth()+1}.${detailDateObj.getDate()} 周${weekdayZh[detailDateObj.getDay()]} 事项`}
                tasks={detailEvents.map((ev, idx) => {
                  const mod = keyToModule(ev.moduleKey || 'others');
                  return {
                    id: ev.id || `${ev.date}-${idx}`,
                    moduleKey: mod.key,
                    title: ev.title,
                    done: Boolean(ev.is_done || ev.done),
                    progress: ev.is_done ? 1 : 0,
                    note: [ev.start_time, ev.end_time].filter(Boolean).join(' - ') || undefined,
                    srcTag: ev.srcTag,
                    srcTagColor: ev.srcTagColor,
                    srcTagTextColor: ev.srcTagTextColor,
                  };
                })}
                onToggle={(id) => {
                  const ev = detailEvents.find(e => (e.id || `${e.date}-${detailEvents.indexOf(e)}`) === id);
                  if (ev) handleEventToggle(ev, dayDetail.date);
                }}
                onAdd={() => onEditSchedule?.(
                  { type: 'schedule', schedule_date: dayDetail.date, start_time: '00:00', end_time: '00:00' },
                  { source: 'dayDetailAdd', date: dayDetail.date }
                )}
                onTagClick={handleTagClick}
                onEditTask={(task) => {
                  const ev = detailEvents.find(e => (e.id || `${e.date}-${detailEvents.indexOf(e)}`) === task.id);
                  if (ev) handleEventClick(ev, dayDetail.date);
                }}
              />
            )}
          </div>
        </Modal>
      )}

      {/* ===== 月历格子事件右键菜单（共享组件：与主页同款） ===== */}
      <ScheduleContextMenu
        menu={evCtxMenu ? { x: evCtxMenu.x, y: evCtxMenu.y, type: 'schedule', task: evCtxMenu.ev } : null}
        onAction={handleEvCtxAction}
        onClose={() => setEvCtxMenu(null)}
      />

      {/* ===== 月历格子删除二次确认（与主页删除文案一致） ===== */}
      {evDeleteConfirm && (
        <Modal
          open
          onClose={() => setEvDeleteConfirm(null)}
          title="删除确认"
          maxWidth={360}
          footer={
            <>
              <button
                onClick={() => setEvDeleteConfirm(null)}
                className="px-4 py-2 rounded-lg text-[14px] font-medium transition"
                style={{ background: 'rgba(120,120,128,0.08)', color: 'var(--text-1)' }}
              >取消</button>
              <button
                onClick={() => {
                  const ev = evDeleteConfirm;
                  setEvDeleteConfirm(null);
                  deleteTask({ ...ev, id: ev.taskId ?? ev.id }, { isMonth: true });
                }}
                className="px-4 py-2 rounded-lg text-[14px] font-semibold text-white transition"
                style={{ background: 'var(--danger)' }}
              >确认删除</button>
            </>
          }
        >
          <p className="text-[14px] leading-relaxed" style={{ color: 'var(--text-1)' }}>
            删除后移入回收站，可恢复，确定删除该日程吗？
          </p>
        </Modal>
      )}
    </div>
  );
}
