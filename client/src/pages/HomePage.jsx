import React, { useState, useMemo, useEffect, useRef, useCallback } from 'react';
import { useEnergyHabits, usePersistentState } from '../components/annual/hooks.js';
import { API } from '../api/client.js';
import { store } from '../utils/store.js';
import { syncCloudNow } from '../utils/cloudKV.js';
import { useToast } from '../context/ToastContext.jsx';
import HeroCropModal from '../components/HeroCropModal.jsx';
import Modal from '../components/Modal.jsx';
import { formatChineseDate, today as getToday, toISODate, addDaysISO, startOfWeek, endOfWeek } from '../utils/date.js';
import { catToModule } from '../utils/categoryMapping.js';
import { CATEGORY_COLORS } from '../utils/uiConstants.js';
import { MAJOR_FESTIVALS } from '../utils/festivals.js';
import { CategoryIcon } from '../components/annual/ui.jsx';
import lunarLib from '../vendor/lunar.js';
import { lunarMonthDayOf, nextLunarDate } from '../utils/lunarBirthday.js';
import PTag from '../components/PTag.jsx';
import HabitStatsModal from '../components/HabitStatsModal.jsx';
import CardHead from '../components/CardHead.jsx';
import RelationCard from '../components/RelationCard.jsx';
import { useLongPress } from '../components/useLongPress.js';
import { useWorkMode, isWorkVisibleCategory } from '../utils/workMode.js';

/* ============ 小工具 ============ */
const pct = (v, t) => (Number(t) > 0 ? Math.max(0, Math.min(100, Math.round((Number(v) / Number(t)) * 100))) : 0);
/* 日程行唯一键：重复事项会在同一范围里展开成多条同 id、不同 date 的实例，
   只按 id 匹配会把「今天的勾选」落到别的日期实例上（或反向），必须带上 date */
const rowKey = (s) => `${s.id}|${s.date || ''}`;
/* 二级任务：D1 里存 JSON 字符串，前端统一成数组；脏数据一律回落空数组 */
function parseSubtasks(v) {
  if (Array.isArray(v)) return v;
  if (!v) return [];
  try {
    const arr = JSON.parse(v);
    return Array.isArray(arr) ? arr : [];
  } catch { return []; }
}
/* 展开态是纯视图状态，只存本机（与重点事项卡一致，不进数据库） */
const HP_EXPAND_KEY = 'hp_extras_expanded_v1';

/* ===== 习惯「未完成原因」预设：按习惯语义给默认值，自定义项记忆在本机 =====
   预设只是录入加速器，最终存的是文本数组，统计不依赖预设表。 */
const MISS_PRESETS = {
  sleep: ['晚睡', '失眠', '加班太晚', '睡前刷手机', '早上赖床', '身体不适'],
  exercise: ['加班', '太累', '天气不好', '身体不适', '没时间'],
  water: ['忙忘了', '外出不便', '身体不适', '喝了别的东西'],
  generic: ['加班', '太累', '忘了', '身体不适', '突发事件'],
};
function missPresetsOf(habit) {
  const n = String(habit?.name || habit?.label || '');
  if (/睡|作息|早起|早睡|sleep/i.test(n)) return MISS_PRESETS.sleep;
  if (/运动|健身|跑步|游泳|workout|exercise|run/i.test(n)) return MISS_PRESETS.exercise;
  if (/喝|水|water/i.test(n)) return MISS_PRESETS.water;
  return MISS_PRESETS.generic;
}
const MISS_CUSTOM_KEY = 'habit_miss_presets_v1';
function readCustomMissPresets(habitId) {
  try {
    const map = JSON.parse(localStorage.getItem(MISS_CUSTOM_KEY) || '{}');
    const arr = map[String(habitId)];
    return Array.isArray(arr) ? arr.filter(x => typeof x === 'string') : [];
  } catch { return []; }
}
function appendCustomMissPreset(habitId, text) {
  const t = String(text || '').trim().slice(0, 20);
  if (!t) return;
  try {
    const map = JSON.parse(localStorage.getItem(MISS_CUSTOM_KEY) || '{}');
    const key = String(habitId);
    const arr = Array.isArray(map[key]) ? map[key] : [];
    map[key] = [...new Set([...arr, t])].slice(-8);
    localStorage.setItem(MISS_CUSTOM_KEY, JSON.stringify(map));
  } catch { /* 记忆失败不影响本次录入 */ }
}
/* 原因排行：未填原因的记录单独归为「未填写原因」，避免统计出现空洞 */
function rankMissReasons(records) {
  const m = new Map();
  (records || []).forEach(r => {
    (r.reasons?.length ? r.reasons : ['未填写原因']).forEach(t => m.set(t, (m.get(t) || 0) + 1));
  });
  return [...m.entries()].sort((a, b) => b[1] - a[1]).map(([reason, count]) => ({ reason, count }));
}

/* Hero 渐变预设：Apple 系统色 · 相邻色相，中段不脏 */
const HERO_GRADIENTS = {
  A: { name: '晴空',   css: 'linear-gradient(135deg, #007AFF 0%, #5AC8FA 100%)', shadow: 'rgba(0,122,255,0.28)' },
  B: { name: '晨曦',   css: 'linear-gradient(135deg, #5856D6 0%, #007AFF 100%)', shadow: 'rgba(88,86,214,0.28)' },
  C: { name: '碧波',   css: 'linear-gradient(135deg, #00C7BE 0%, #007AFF 100%)', shadow: 'rgba(0,122,255,0.24)' },
  D: { name: '朝霞',   css: 'linear-gradient(135deg, #FF9500 0%, #FF6B35 100%)', shadow: 'rgba(255,149,0,0.28)' },
  E: { name: '薰衣草', css: 'linear-gradient(135deg, #AF52DE 0%, #5856D6 100%)', shadow: 'rgba(175,82,222,0.28)' },
};

/* ===== Hero 背景多图轮播（R2 对象存储 + 本地元数据同步） =====
 * 数据形态 v5：{ type: 'gradient'|'images', value: 渐变key, images: [{id, out, src, outKey?, srcKey?, crop}], interval, shuffle }
 *   · out    = 成品图 URL（/api/hero/img/... 或旧版 base64），展示直接用，字节全部花在可见像素上
 *   · src    = 原图 URL（/api/hero/img/... 或旧版 base64），供重新取景
 *   · outKey / srcKey = R2 存储 key（删除时用；旧版 base64 图没有）
 *   · crop   = 归一化取景参数 {sx,sy,sw,sh}
 * 兼容 v4 {images:[{id,out,src?,crop}]} / v3 {images:[{id,src,crop}]} / v2 {images:[{id,url}]} / v1
 *   → 读取时自动迁移：有 out 优先用 out，无 out 回退到 src+crop 的 CSS 裁剪
 * R2 模式下张数上限放宽到 50，单张成品图 120KB，原图 4K 高质量保留（重新取景无损可调） */
const HERO_IMG_MAX = 50;
const HERO_OUT_MAX_BYTES = 120 * 1024;   // 成品图体积预算（JPEG）
const HERO_OUT_WIDTH = 1440;              // 成品图输出宽度（px，2x 屏也清晰）
const HERO_ASPECT = 8;                    // 选区/展示宽高比，= Hero 卡片实际尺寸（主列 1128px / 高约 141px）
const HERO_INTERVALS = [['关', 0], ['10s', 10], ['30s', 30], ['60s', 60]];
const newHeroImgId = () => `hero_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
// 取景参数规整（防 NaN / 越界）
function normCrop(c) {
  if (!c || !(c.sw > 0) || !(c.sh > 0)) return null;
  return {
    sx: Math.min(Math.max(0, c.sx || 0), 1),
    sy: Math.min(Math.max(0, c.sy || 0), 1),
    sw: Math.min(1, c.sw),
    sh: Math.min(1, c.sh),
  };
}
// 宽高比 sr 的整图在 HERO_ASPECT 容器中 cover 居中显示的等效取景（旧数据迁移用）
function coverCrop(sr) {
  if (HERO_ASPECT >= sr) return { sx: 0, sy: (1 - sr / HERO_ASPECT) / 2, sw: 1, sh: sr / HERO_ASPECT };
  return { sx: (1 - HERO_ASPECT / sr) / 2, sy: 0, sw: HERO_ASPECT / sr, sh: 1 };
}
function normalizeHeroBg(v) {
  const out = {
    type: 'gradient',
    value: HERO_GRADIENTS[v?.value] ? v.value : 'A',
    images: [],
    interval: HERO_INTERVALS.some(([, s]) => s === v?.interval) ? v.interval : 10,
    shuffle: !!v?.shuffle,
  };
  const pushImg = (im) => {
    // v5/v4: 有 out 成品图 → 优先用（展示画质更高）
    if (typeof im?.out === 'string' && im.out) {
      out.images.push({
        id: im.id || newHeroImgId(),
        out: im.out,
        src: typeof im.src === 'string' && im.src ? im.src : undefined,
        outKey: typeof im.outKey === 'string' && im.outKey ? im.outKey : undefined,
        srcKey: typeof im.srcKey === 'string' && im.srcKey ? im.srcKey : undefined,
        crop: normCrop(im.crop) || coverCrop(3),
      });
    } else if (typeof im?.src === 'string' && im.src) {
      // v3: 原图 + crop → 保留原图，展示走 CSS 裁剪（旧数据自动兼容）
      out.images.push({
        id: im.id || newHeroImgId(),
        src: im.src,
        crop: normCrop(im.crop) || coverCrop(3),
        outKey: typeof im.outKey === 'string' && im.outKey ? im.outKey : undefined,
        srcKey: typeof im.srcKey === 'string' && im.srcKey ? im.srcKey : undefined,
      });
    } else if (typeof im?.url === 'string' && im.url) {
      // v2 已裁 3:1 结果图：等效 cover 迁移
      out.images.push({ id: im.id || newHeroImgId(), src: im.url, crop: coverCrop(3) });
    }
  };
  if (Array.isArray(v?.images)) v.images.forEach(pushImg);
  // v1 单图形态迁移
  if (v?.type === 'image' && typeof v.value === 'string' && v.value.startsWith('data:')) pushImg({ url: v.value });
  if (out.images.length > HERO_IMG_MAX) out.images = out.images.slice(0, HERO_IMG_MAX);
  if (v?.type === 'images' && out.images.length > 0) out.type = 'images';
  return out;
}
/* Hero 背景样式生成：
 *   · 有 out（v4 成品图）：直接 background-size: cover，像素 100% 有效，画质更高
 *   · 无 out（v3 及以前）：以裁剪选区中心为焦点做 cover 填充。
 *     旧实现用 backgroundSize 百分比模拟裁剪，数学上仅在容器宽高比恰为 8:1 时不变形：
 *     桌面约 7:1 轻微拉伸，手机约 2:1 → 纵向拉伸近 4 倍（「背景被拉伸」的根因）。
 *     cover 在任何容器宽高比下都不变形，焦点定位保留原裁剪的取景中心。
 *   渐变遮罩统一叠加在图片上 */
function heroCropBg(im, withShade = true) {
  const shade = withShade ? 'linear-gradient(135deg, rgba(0,0,0,0.38), rgba(0,0,0,0.12)), ' : '';
  const coverSize = `${withShade ? 'cover, ' : ''}cover`;
  if (im.out) {
    return {
      backgroundImage: `${shade}url(${im.out})`,
      backgroundSize: coverSize,
      backgroundPosition: 'center',
      backgroundRepeat: 'no-repeat',
    };
  }
  const c = im.crop || coverCrop(3);
  const fx = Math.min(100, Math.max(0, (c.sx + c.sw / 2) * 100));
  const fy = Math.min(100, Math.max(0, (c.sy + c.sh / 2) * 100));
  return {
    backgroundImage: `${shade}url(${im.src})`,
    backgroundSize: coverSize,
    backgroundPosition: `${withShade ? 'center, ' : ''}${fx}% ${fy}%`,
    backgroundRepeat: 'no-repeat',
  };
}

/* 签名单行字号分档：中文≈1、半角≈0.55 估视觉宽度，宽度越小字号越大；
 * 分档边界按手机 375px 可用文本宽（约 249px）实测容量校准。
 * 仅移动端降档（max-sm:），桌面宽度充裕永远保持 14.5px 原字号；
 * 极端超长由 truncate 省略兜底（点击编辑可查看全文） */
function signatureFontClass(s) {
  let w = 0;
  for (const ch of String(s || '')) w += /[\u2E80-\u9FFF\uF900-\uFFEF]/.test(ch) ? 1 : 0.55;
  if (w <= 16) return 'text-[14.5px]';
  if (w <= 19) return 'text-[14.5px] max-sm:text-[13px]';
  if (w <= 23) return 'text-[14.5px] max-sm:text-[12px]';
  return 'text-[14.5px] max-sm:text-[11px]';
}

/* 重要节日白名单统一在 utils/festivals.js（首页「即将到来」与提醒中心共用） */

/* 卡片头统一由 components/CardHead.jsx 提供（首页 4 张卡与「关系」卡共用） */

/* 细进度条 */
function Bar({ value, color = 'var(--s-main)', h = '5px' }) {
  return (
    <div className="w-full rounded-full overflow-hidden" style={{ height: h, background: 'rgba(120,120,128,0.12)' }}>
      <div className="h-full rounded-full transition-all duration-500" style={{ width: `${value}%`, background: color }} />
    </div>
  );
}

/* 事项完成标记：直接复用重点事项面板的 .cb-round（18×18 · 1.5px 线框 · CSS 同源白勾）
 * —— 不再自绘尺寸，规格与今日计划完全一致且永不漂移
 * · 颜色跟事项分类（工作/能力/精力/生活…）：颜色承担类型识别，扫一眼即知归属；
 *   旧版勾选填充的是卡片自身主题色，与事项类型无关，导致各卡事项无法区分
 * · 未完成 = 分类色细描边空心圆（视觉轻）· 完成 = 分类色实底 + 白勾（视觉重）
 * · 失败走 cb-failed 全局红色语义，不被分类色覆盖；分类缺失回退卡片主题色 */
function TaskCheck({ s, onToggle }) {
  const tone = CATEGORY_COLORS[Number(s.category)];
  const failed = !!s.is_failed && !s.is_done;
  const color = failed ? 'var(--danger)' : (tone?.doneColor || 'var(--s-main)');
  return (
    <input
      type="checkbox"
      className={`cb-round flex-shrink-0 cursor-pointer ${failed ? 'cb-failed' : ''}`}
      checked={!!s.is_done}
      onChange={() => onToggle(s)}
      onClick={e => e.stopPropagation()}
      style={{ '--cb-color': color, '--cb-border': failed ? 'var(--danger)' : (tone?.borderColor || color) }}
      title={s.is_done ? '左键取消完成 · 右键/长按菜单' : failed ? '左键标记完成 · 右键/长按菜单' : '左键标记完成 · 右键/长按菜单'}
    />
  );
}

/* 卡片数据态：云端同步失败（可重试）/ 正在同步 / 确认为空 —— 三态分明，杜绝"假空态"误导 */
function CardDataState({ mode, onRetry, emptyTitle, emptySub }) {
  if (mode === 'failed') {
    return (
      <div className="flex-1 flex flex-col items-center justify-center gap-1.5 py-4">
        <span className="text-[12.5px] font-medium text-ink-500">云端同步失败</span>
        <button
          onClick={onRetry}
          className="text-[11.5px] font-semibold underline underline-offset-2 transition active:opacity-60"
          style={{ color: 'var(--s-main)' }}
        >点击重试</button>
      </div>
    );
  }
  if (mode === 'pending') {
    return (
      <div className="flex-1 flex flex-col items-center justify-center gap-1.5 py-4">
        <span className="text-[12.5px] font-medium text-ink-400">正在同步数据…</span>
        <span className="text-[11px] text-ink-300">与其他设备保持一致，稍候即刷新</span>
      </div>
    );
  }
  return (
    <div className="flex-1 flex flex-col items-center justify-center gap-1.5 py-4">
      <span className="text-[12.5px] font-medium text-ink-400">{emptyTitle}</span>
      <span className="text-[11px] text-ink-300">{emptySub}</span>
    </div>
  );
}

/* ============ 主页 ============ */
export default function HomePage({ user, onNav, syncSignal = 0, onNewSchedule, onQuickCapture, onOpenSummary, onEditSchedule, onEditBook }) {
  const todayStr = getToday();
  // 工作模式：成长卡整块隐藏，今日/本周/即将到来只保留工作(1)与能力(2)类事项
  const [workOn] = useWorkMode();
  const weekStart = useMemo(() => startOfWeek(new Date()), [todayStr]);
  const weekStartStr = toISODate(weekStart);
  const weekEndStr = toISODate(endOfWeek(new Date()));
  /* 今日聚焦卡片：日切换偏移量（0 = 今天，-1 = 昨天，1 = 明天…） */
  const [dayOffset, setDayOffset] = useState(0);
  const viewDayStr = useMemo(() => addDaysISO(todayStr, dayOffset), [todayStr, dayOffset]);
  const viewDayLabel = `${+viewDayStr.slice(5, 7)}.${+viewDayStr.slice(8, 10)}`;
  /* 本周目标卡片：周切换偏移量（0 = 当前周，-1 = 上周，1 = 下周…） */
  const [weekOffset, setWeekOffset] = useState(0);
  const viewWeekStartStr = useMemo(() => addDaysISO(weekStartStr, weekOffset * 7), [weekStartStr, weekOffset]);
  const viewWeekEndStr = useMemo(() => addDaysISO(weekEndStr, weekOffset * 7), [weekEndStr, weekOffset]);

  /* ===== 签名（localStorage + 云端 KV 持久化，点击编辑） ===== */
  const [signature, setSignature] = usePersistentState('home_signature_v1', () => '');
  const [sigEditing, setSigEditing] = useState(false);

  /* ===== Hero 背景（渐变预设 / 多图轮播，localStorage + 云端 KV） ===== */
  // null = 本地/云端暂无该数据（不写回，避免默认值覆盖旧设备数据）；读取后统一 normalize 迁移
  const [heroBgRaw, setHeroBgRaw] = usePersistentState('home_hero_bg_v1', () => null);
  const heroBg = useMemo(() => normalizeHeroBg(heroBgRaw), [heroBgRaw]);
  const setHeroBg = useCallback((updater) => {
    setHeroBgRaw(prev => normalizeHeroBg(
      typeof updater === 'function' ? updater(normalizeHeroBg(prev)) : updater
    ));
  }, [setHeroBgRaw]);
  const heroImgs = heroBg.images;

  const [heroEditOpen, setHeroEditOpen] = useState(false);
  const heroRef = useRef(null);
  const [curIdx, setCurIdx] = useState(0);   // 当前展示的图片下标（轮播/手动切换）
  const toast = useToast();

  // 裁剪弹窗数据源：新上传为 File，笔图标重新编辑为 data URL（cropReplaceId 非空 = 原位更新取景）
  const [cropSrc, setCropSrc] = useState(null);
  const [cropCrop, setCropCrop] = useState(null);      // 重新编辑时恢复的上次取景参数
  const [cropReplaceId, setCropReplaceId] = useState(null);
  const filePickRef = useRef(null);
  const [confirmDelId, setConfirmDelId] = useState(null);   // 待二次确认删除的图片 id（卡片上方小弹窗）

  const heroStyle = useMemo(() => {
    if (heroBg.type === 'images') {
      // 打底晕影：图片层交叉淡入时透出，任意切换不闪白
      // 零阴影渗出：仅 1px 发丝线，行间隙不再被 28px ambient 染深
      return { background: 'linear-gradient(135deg, rgba(0,0,0,0.38), rgba(0,0,0,0.12))', boxShadow: '0 0 0 1px rgba(0,0,0,0.06)' };
    }
    const g = HERO_GRADIENTS[heroBg.value] || HERO_GRADIENTS.A;
    return { background: g.css, boxShadow: '0 0 0 1px rgba(0,0,0,0.06)' };
  }, [heroBg]);

  // 多图轮播：interval 秒切换（随机模式不重复当前张）
  useEffect(() => {
    if (heroBg.type !== 'images' || heroImgs.length < 2 || !heroBg.interval) return;
    const t = setInterval(() => {
      setCurIdx(i => {
        if (heroBg.shuffle && heroImgs.length > 1) {
          let n = i;
          while (n === i) n = Math.floor(Math.random() * heroImgs.length);
          return n;
        }
        return (i + 1) % heroImgs.length;
      });
    }, heroBg.interval * 1000);
    return () => clearInterval(t);
  }, [heroBg.type, heroBg.interval, heroBg.shuffle, heroImgs.length]);

  // 图片数量变化（删除）后索引钳回范围
  useEffect(() => { setCurIdx(i => Math.min(i, Math.max(0, heroImgs.length - 1))); }, [heroImgs.length]);

  // 点击外部关闭浮层
  useEffect(() => {
    if (!heroEditOpen) return;
    function onDocClick(e) {
      if (heroRef.current && !heroRef.current.contains(e.target)) setHeroEditOpen(false);
    }
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, [heroEditOpen]);

  /* ---- Hero 图片管理（增 / 删 / 换 / 排序 / 选用 · R2 对象存储） ---- */
  function applyHeroGradient(k) { setHeroBg(prev => ({ ...prev, type: 'gradient', value: k })); }
  function selectHeroImg(i) {
    setCurIdx(i);
    setHeroBg(prev => ({ ...prev, type: 'images' }));
  }
  function moveHeroImg(i, dir) {
    const j = i + dir;
    if (j < 0 || j >= heroImgs.length) return;
    setHeroBg(prev => {
      const images = [...prev.images];
      [images[i], images[j]] = [images[j], images[i]];
      return { ...prev, images };
    });
  }
  // 删除：从 R2 移除 + 从状态移除；旧 base64 图直接删状态
  async function removeHeroImg(id) {
    const im = heroImgs.find(x => x.id === id);
    setHeroBg(prev => {
      const images = prev.images.filter(x => x.id !== id);
      return { ...prev, images, type: images.length > 0 ? 'images' : 'gradient' };
    });
    // 异步清理 R2（不阻塞 UI）
    if (im?.outKey) API.hero.remove(im.outKey).catch(() => {});
    if (im?.srcKey && im.srcKey !== im.outKey) API.hero.remove(im.srcKey).catch(() => {});
  }
  // 删除：点 × 弹出卡片上方的二次确认小弹窗，确认后才删除
  function onHeroImgDel(e, id) {
    e.stopPropagation();
    setConfirmDelId(v => (v === id ? null : id));
  }
  function confirmHeroImgDel() {
    removeHeroImg(confirmDelId);
    setConfirmDelId(null);
    toast.success('已删除背景图');
  }

  // 添加图片：触发文件选择（仅追加；修改已有图走笔图标重新裁剪）
  function pickHeroImage() {
    if (heroImgs.length >= HERO_IMG_MAX) {
      toast.warn(`最多 ${HERO_IMG_MAX} 张背景图，请先删除部分图片`);
      return;
    }
    filePickRef.current?.click();
  }
  function handleHeroFilePick(e) {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    if (!f.type.startsWith('image/')) { toast.error('请选择图片文件'); return; }
    if (f.size > 20 * 1024 * 1024) { toast.error('图片过大（超过 20MB），请先压缩后再上传'); return; }
    setCropReplaceId(null);
    setCropCrop(null);
    setCropSrc(f);
  }
  // 笔图标：有原图 → 基于原图重新取景（R2 URL 则先 fetch 成 Blob）；无原图 → 直接选新图重新裁剪
  async function editHeroImage(id) {
    const im = heroImgs.find(x => x.id === id);
    if (!im) return;
    if (im.src) {
      setCropReplaceId(id);
      setCropCrop(im.crop || null);
      // R2 URL：先 fetch 成 Blob 再转 dataURL（跨域/缓存友好）
      if (im.src.startsWith('/api/hero/img/') || im.src.startsWith('http')) {
        try {
          const res = await fetch(im.src, { cache: 'force-cache' });
          const blob = await res.blob();
          const reader = new FileReader();
          reader.onload = e => setCropSrc(e.target.result);
          reader.readAsDataURL(blob);
        } catch {
          toast.error('加载原图失败，请重新上传');
          filePickRef.current?.click();
        }
      } else {
        // base64（旧数据）：直接用
        setCropSrc(im.src);
      }
    } else {
      // 无原图：重新选图上传
      setCropReplaceId(id);
      setCropCrop(null);
      filePickRef.current?.click();
    }
  }
  // 裁剪确认：{ outBlob, srcBlob, crop } → 上传 R2 → 保存 URL + key + crop
  async function handleCropConfirm({ outBlob, srcBlob, crop }) {
    const rid = cropReplaceId;
    const idx = rid ? heroImgs.findIndex(x => x.id === rid) : heroImgs.length;
    if (rid && idx < 0) { setCropSrc(null); setCropReplaceId(null); setCropCrop(null); return; }

    const id = rid || newHeroImgId();
    const isEdit = !!rid;
    const oldImg = isEdit ? heroImgs[idx] : null;

    try {
      // 并行上传成品图 + 原图到 R2
      const [outResult, srcResult] = await Promise.all([
        API.hero.upload(outBlob, { kind: 'out', id }),
        srcBlob ? API.hero.upload(srcBlob, { kind: 'src', id }) : Promise.resolve(null),
      ]);

      setHeroBg(prev => {
        const images = [...prev.images];
        if (isEdit) {
          // 编辑已有图：更新 out/src URL + key + crop
          const old = images[idx];
          images[idx] = {
            ...old,
            out: outResult.url,
            outKey: outResult.key,
            src: srcResult ? srcResult.url : old.src,
            srcKey: srcResult ? srcResult.key : old.srcKey,
            crop,
          };
          // 异步清理旧 R2 文件（key 变化时才删，避免误删同 id 的新文件）
          if (old.outKey && old.outKey !== outResult.key) {
            API.hero.remove(old.outKey).catch(() => {});
          }
          if (old.srcKey && srcResult && old.srcKey !== srcResult.key) {
            API.hero.remove(old.srcKey).catch(() => {});
          }
        } else if (images.length < HERO_IMG_MAX) {
          // 新图：存 URL + key + crop
          images.push({
            id,
            out: outResult.url,
            outKey: outResult.key,
            src: srcResult ? srcResult.url : undefined,
            srcKey: srcResult ? srcResult.key : undefined,
            crop,
          });
        }
        return { ...prev, type: 'images', images };
      });

      setCurIdx(Math.min(idx, heroImgs.length - (isEdit ? 1 : 0)));
      setCropSrc(null);
      setCropReplaceId(null);
      setCropCrop(null);
      if (isEdit) {
        toast.success('已更新裁剪');
      } else {
        setHeroEditOpen(false);
        toast.success('已添加背景图');
      }
    } catch (err) {
      toast.error(err.message || '上传失败');
    }
  }

  /* ===== 日程数据：本周一 ~ 未来 30 天（今日事项 / 本周关键 / 生日 / 后续事项） ===== */
  const [sched, setSched] = useState(null);
  // 最新 sched 的同步引用：供异步列表响应做合并时读取（避免在 setState 更新函数里做副作用，
  // StrictMode 下更新函数会被重复调用）
  const schedRef = useRef(null);
  useEffect(() => { schedRef.current = sched; }, [sched]);
  // 请求序号 + 在途复用：并发/重复触发（refreshKey 与 reload 广播）只保留最新结果，
  // 同范围请求在途时复用同一 Promise，避免移动端冷启动时的重复请求风暴
  const schedReqRef = useRef(0);
  const schedInflightRef = useRef(null);
  // 列表当前已覆盖的日期范围：今日聚焦翻到范围外时按单日补拉（见下方 effect）
  const schedRangeRef = useRef(null);

  /* ===== 本地勾选意图（权威覆盖层） =====
   * 症状：勾选后过一会跳回未勾 + 进度归零，再过一会又自己恢复。
   * 原因：勾选是「乐观更新 + 异步写库」，而自动同步（切回前台 / 云 KV 拉取 / 轮询）会重拉整表；
   *       D1 读副本有秒级延迟，若这次读命中的副本还没收到刚才的写入，就返回「写入前」的旧快照，
   *       整表覆盖 sched → 打回未勾。等副本追上，下一次读又恢复已勾 —— 于是来回翻转。
   * 对策：本机刚写下的值在窗口内**始终压过列表读**（key = id|date，精确到重复事项的单次实例）：
   *   · 服务端读回一致 → 记 confirmedAt，再保留 60s（吸收副本延迟）后释放；
   *   · 服务端读回不一致 → 用本地意图覆盖该行，不释放；
   *   · 5 分钟内始终读不到一致值（写入其实没成功 / 被别处改掉）→ 放弃覆盖，回到服务端事实。
   * 用 sessionStorage 跨刷新保留：移动端 WebView 重载、切页重挂载后也不会闪回旧状态。 */
  const SCHED_INTENT_KEY = `sched_local_intent:${user?.id || 'anon'}`;
  const schedWritesRef = useRef(null);
  if (schedWritesRef.current === null) {
    const map = new Map();
    try {
      const raw = JSON.parse(sessionStorage.getItem(SCHED_INTENT_KEY) || '{}');
      const now = Date.now();
      for (const [k, v] of Object.entries(raw)) {
        if (v && now - Number(v.at || 0) < 5 * 60 * 1000) map.set(k, v);
      }
    } catch { /* 存储不可用则退化为纯内存 */ }
    schedWritesRef.current = map;
  }
  const persistSchedWrites = useCallback(() => {
    try {
      const obj = {};
      schedWritesRef.current.forEach((v, k) => { obj[k] = v; });
      sessionStorage.setItem(SCHED_INTENT_KEY, JSON.stringify(obj));
    } catch { /* ignore */ }
  }, [SCHED_INTENT_KEY]);

  const loadSched = useCallback(() => {
    const from = weekOffset < 0 ? viewWeekStartStr : weekStartStr;
    const to = addDaysISO(todayStr, 30);
    const inflight = schedInflightRef.current;
    if (inflight && inflight.from === from && inflight.to === to) return inflight.promise;
    const reqId = ++schedReqRef.current;
    const promise = API.schedules.list({ from, to })
      .then(r => {
        if (reqId !== schedReqRef.current) return; // 已作废（期间发生过勾选写入/更新的请求）
        schedRangeRef.current = { from, to };     // 记录已覆盖的日期范围，供「今日聚焦」补拉判断
        const list = r?.schedules || [];
        const writes = schedWritesRef.current;
        if (!writes || writes.size === 0) { setSched(list); return; }
        const byKey = new Map(list.map(x => [rowKey(x), x]));
        const prev = schedRef.current || [];
        const now = Date.now();
        let changed = false;
        for (const [k, w] of writes) {
          const srv = byKey.get(k);
          const same = srv
            && !!srv.is_done === !!w.is_done
            && !!srv.is_failed === !!w.is_failed;
          if (same) {
            // 服务端已含本次意图：保留 60s 兜底窗口后释放
            if (!w.confirmedAt) { w.confirmedAt = now; changed = true; }
            else if (now - w.confirmedAt > 60000) { writes.delete(k); changed = true; }
            continue;
          }
          if (now - Number(w.at || 0) > 5 * 60 * 1000) { writes.delete(k); changed = true; continue; }
          const local = prev.find(x => rowKey(x) === k);
          if (!srv && !local) { writes.delete(k); changed = true; continue; }
          // 陈旧读：用本地意图覆盖这一行（其余行照常采用服务端数据）
          byKey.set(k, {
            ...(srv || local),
            is_done: w.is_done ? 1 : 0,
            is_failed: w.is_failed ? 1 : 0,
          });
        }
        if (changed) persistSchedWrites();
        setSched([...byKey.values()]);
      })
      // 读取失败（移动端网络抖动 / 8s 超时 / 非 JSON 兜底）：保留上一份数据，不清空已展示内容，
      // 修复「数据出现一会又消失」——只有成功响应才覆盖 sched
      .catch(() => {});
    schedInflightRef.current = { from, to, promise };
    promise.then(() => {
      if (schedInflightRef.current && schedInflightRef.current.promise === promise) schedInflightRef.current = null;
    });
    return promise;
  }, [weekOffset, viewWeekStartStr, weekStartStr, todayStr, persistSchedWrites]);
  useEffect(() => { loadSched(); }, [loadSched, syncSignal]);

  /* ===== 今日聚焦跨出了已加载范围时，只补拉当天 =====
   * 症状：11.28 在「今日计划」有事项，主页今日聚焦切到 11.28 却显示「这天还没有安排」。
   * 原因：列表只拉 [本周一, 今天+30]，往前翻到上周/上个月时那天根本没被请求过，
   *      与加载速度无关。这里按单日补拉并合并，避免每次翻页都全量重拉。 */
  useEffect(() => {
    const r = schedRangeRef.current;
    if (!r) return;
    if (viewDayStr >= r.from && viewDayStr <= r.to) return;
    let cancelled = false;
    API.schedules.list({ from: viewDayStr, to: viewDayStr })
      .then(res => {
        if (cancelled) return;
        const list = res?.schedules || [];
        setSched(prev => {
          const map = new Map((prev || []).map(x => [rowKey(x), x]));
          // 先清掉该日期的旧行（可能来自很旧的快照），再并入服务端结果
          for (const [k, v] of [...map]) if (v.date === viewDayStr) map.delete(k);
          list.forEach(x => map.set(rowKey(x), x));
          return [...map.values()];
        });
      })
      .catch(() => { /* 失败保留现状，下次切日再试 */ });
    return () => { cancelled = true; };
  }, [viewDayStr]);

  /* ===== 精力习惯（周打卡矩阵）：声明须在下方 store.subscribe effect 之前（其依赖本行的 refreshEnergy） ===== */
  const { realHabits, loading: energyLoading, refresh: refreshEnergy, error: energyErr } = useEnergyHabits();
  const habits = realHabits || [];
  const weekDates = useMemo(() => Array.from({ length: 7 }, (_, i) => addDaysISO(weekStartStr, i)), [weekStartStr]);

  /* ===== 跨组件同步：监听 schedule_saved / schedule_deleted 事件
       CalendarPage 在周月目标面板修改状态后广播，HomePage 实时更新本周目标卡 ===== */
  useEffect(() => {
    const unsub = store.subscribe((msg) => {
      if (!msg) return;
      if (msg.type === 'schedule_saved' && msg.schedule) {
        const s = msg.schedule;
        const k = rowKey(s);
        setSched(prev => {
          const list = prev || [];
          const idx = list.findIndex(x => rowKey(x) === k);
          if (idx < 0) {
            if (!s.date) return list;
            // 只合并当前加载范围内的行；且同一重复序列已有其它日期实例时不追加，
            // 否则会凭空多出一条「今日事项」、把 0/1 进度算歪
            const from = weekOffset < 0 ? viewWeekStartStr : weekStartStr;
            const to = addDaysISO(todayStr, 30);
            if (s.date < from || s.date > to) return list;
            if (list.some(x => String(x.id) === String(s.id))) return list;
            return [...list, { ...s, is_done: !!s.is_done, is_goal: !!s.is_goal, is_failed: !!s.is_failed }];
          }
          const copy = [...list];
          // 必须按 id + date 定位：重复事项同一 id 有多条日期实例，
          // 只按 id 会把更新写到别的日期上（勾选「今天」却改了上周那一行）
          copy[idx] = { ...copy[idx], ...s, is_done: !!s.is_done, is_goal: !!s.is_goal, is_failed: !!s.is_failed };
          return copy;
        });
      } else if (msg.type === 'schedule_deleted' && msg.schedule?.id != null) {
        const delId = String(msg.schedule.id);
        setSched(prev => (prev || []).filter(x => String(x.id) !== delId));
      } else if (msg.type === 'reload') {
        // 全局 reload（表单保存/自动同步等广播）：重新拉取；同范围请求在途时自动复用，不重复发起。
        // 精力卡也要刷新 —— useEnergyHabits 只听自己的 refreshKey，不刷的话跨设备打卡后
        // 切回前台永远显示旧矩阵（用户感知「不同步」）
        loadSched();
        refreshEnergy();
      }
    });
    return unsub;
  }, [loadSched, refreshEnergy, weekOffset, viewWeekStartStr, weekStartStr, todayStr]);

  /* ===== 精力格子打卡：乐观覆盖 + API 持久化（与今日计划/习惯面板同接口，切页重新拉取即同步） ===== */
  const [habitTweaks, setHabitTweaks] = useState({});
  const [habitStatsOpen, setHabitStatsOpen] = useState(false);
  const toggleHabitCell = async (h, d, ok) => {
    const next = !ok;
    const apply = v => setHabitTweaks(p => ({ ...p, [h.id]: { ...(p[h.id] || {}), [d]: v } }));
    apply(next);
    try {
      await API.habits.toggle(h.id, d, next ? 1 : 0);
      refreshEnergy(); // 后台重拉年度统计，用真实数据覆盖乐观 tweaks
    } catch { apply(ok); }
  };

  /* ===== 打卡三态：未完成 + 原因（右键/长按格子；行尾计数看长期归因） =====
     三态互斥：完成=绿、未打卡=灰、已标记未完成=琥珀。原因文本数组落 D1，
     统计不依赖预设，所以自定义原因也能正常聚合。 */
  const [missData, setMissData] = useState({});      // { habitId: { date: { reasons, note } } }
  const [missPanel, setMissPanel] = useState(null);  // { habit, date, x, y } | { habit, insight, x, y }
  const [missPick, setMissPick] = useState([]);
  const [missNote, setMissNote] = useState('');
  const [missCustom, setMissCustom] = useState('');
  const [missCustomOpen, setMissCustomOpen] = useState(false);
  const [missCustoms, setMissCustoms] = useState([]);
  const [missInsight, setMissInsight] = useState(null);
  const [missBusy, setMissBusy] = useState(false);
  const [missVersion, setMissVersion] = useState(0);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const r = await API.habits.missed(weekDates[0], weekDates[6]);
        if (cancelled) return;
        const map = {};
        (r.records || []).forEach(rec => {
          if (!map[rec.habit_id]) map[rec.habit_id] = {};
          map[rec.habit_id][rec.date] = { reasons: rec.reasons || [], note: rec.note || '' };
        });
        setMissData(map);
      } catch { /* 归因数据失败不阻断打卡 */ }
    })();
    return () => { cancelled = true; };
  }, [weekDates, missVersion]);

  function openMissPanel(h, d, x, y) {
    const rec = missData[h.id]?.[d];
    setMissPick(rec?.reasons || []);
    setMissNote(rec?.note || '');
    setMissCustom('');
    setMissCustomOpen(false);
    setMissCustoms(readCustomMissPresets(h.id));
    setMissPanel({ habit: h, date: d, x, y });
  }

  async function saveMiss(missed) {
    const p = missPanel;
    if (!p || p.insight) return;
    const note = missNote.trim();
    // 原因与备注都清空 = 取消未完成标记，回到「未打卡」
    const marked = !!missed && (missPick.length > 0 || !!note);
    setMissBusy(true);
    try {
      await API.habits.setMissed(p.habit.id, p.date, marked ? 1 : 0, missPick, note);
      setMissData(prev => {
        const next = { ...prev, [p.habit.id]: { ...(prev[p.habit.id] || {}) } };
        if (marked) next[p.habit.id][p.date] = { reasons: missPick, note };
        else delete next[p.habit.id][p.date];
        return next;
      });
      setMissPanel(null);
      refreshEnergy();
      setMissVersion(v => v + 1); // 让三态与统计重新对齐（跨设备/跨页面一致）
    } catch (e) {
      toast.error(e.message || '保存失败');
    } finally {
      setMissBusy(false);
    }
  }

  async function openMissInsight(h, x, y) {
    setMissPanel({ habit: h, insight: true, x, y });
    setMissInsight({ loading: true, records: [] });
    try {
      const r = await API.habits.missed(addDaysISO(todayStr, -29), todayStr);
      setMissInsight({ loading: false, records: (r.records || []).filter(v => v.habit_id === h.id) });
    } catch {
      setMissInsight({ loading: false, records: [], error: true });
    }
  }

  /* 面板贴边钳制：260 宽 + 上下留 8px，避免在屏幕右/下缘被裁掉 */
  const missPanelPos = (() => {
    if (!missPanel) return null;
    const W = 264;
    const H = missPanel.insight ? 300 : 330;
    const vw = typeof window !== 'undefined' ? window.innerWidth : 1200;
    const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
    return {
      left: Math.max(8, Math.min(missPanel.x - 12, vw - W - 8)),
      top: Math.max(8, Math.min(missPanel.y + 10, vh - H - 8)),
    };
  })();
  const missHabit = missPanel?.habit || null;
  const missHabitLabel = String(missHabit?.label || missHabit?.name || '习惯');
  const missDayLabel = missPanel && !missPanel.insight && missPanel.date
    ? `${Number(missPanel.date.slice(5, 7))}月${parseInt(missPanel.date.slice(8), 10)}日`
    : '';
  const missExisting = !!(missPanel && !missPanel.insight && missData[missPanel.habit.id]?.[missPanel.date]);
  const missChips = missHabit ? [...new Set([...missPresetsOf(missHabit), ...missCustoms])] : [];
  const missRank = missInsight ? rankMissReasons(missInsight.records) : [];
  const missRankTop = missRank[0]?.count || 1;

  /* ===== 知力 / 能力 / 工作（与年度规划共享同一份 localStorage 数据） ===== */
  const [books] = usePersistentState('annual_books_v12', () => null);
  const [abilities] = usePersistentState('annual_abilities_v2', () => null);
  const [workGoals] = usePersistentState('annual_work', () => null);

  /* ===== KV 云同步可见状态：区分「正在同步 / 同步失败 / 确认为空」 =====
   * null 数据在弱网下可能是"还没拉到"而非"真的没有" —— 没有三态就会显示假空态误导用户。
   * 事件按 key 过滤：cloudkv 是全局总线，「总结文档链接」等无关 key 的偶发失败
   * 不该把四张成长卡全部染红（假故障）；兜底 30s 覆盖 15s 超时 × 3 次尝试的最坏时长 */
  const [kvFailed, setKvFailed] = useState(false);
  const [kvSettled, setKvSettled] = useState(false);
  useEffect(() => {
    const MY_KEYS = new Set(['annual_books_v12', 'annual_abilities_v2', 'annual_work']);
    const settle = setTimeout(() => setKvSettled(true), 30000);
    const onKv = (e) => {
      if (!MY_KEYS.has(e.detail?.key)) return;
      const st = e.detail?.status;
      if (st === 'error') setKvFailed(true);
      else if (st === 'pulled' || st === 'synced') { setKvFailed(false); setKvSettled(true); }
    };
    window.addEventListener('cloudkv', onKv);
    return () => { clearTimeout(settle); window.removeEventListener('cloudkv', onKv); };
  }, []);
  const retryCloudKV = useCallback(() => {
    setKvFailed(false);
    syncCloudNow().catch(() => {});
  }, []);

  /* ===== 今日聚焦（可左右切到前后几天；排除 is_goal 目标事项：目标只归属本周目标/日历主线面板） ===== */
  const dayItems = useMemo(() => (sched || []).filter(s => s.date === viewDayStr && !s.is_goal && (!workOn || isWorkVisibleCategory(s.category))), [sched, viewDayStr, workOn]);
  const dayDone = dayItems.filter(s => s.is_done).length;
  const dayPct = pct(dayDone, dayItems.length);
  /* 当日全部事项按时间升序（全天排最后）；当日节日（与月历同源、白名单过滤）
   * 只作为卡片头徽标展示——节日不可勾选，混进事项列表会破坏进度语义与空态 */
  const daySorted = useMemo(() => [...dayItems]
    .sort((a, b) => String(a.start_time || '99:99').localeCompare(String(b.start_time || '99:99'))), [dayItems]);
  const dayFestivals = useMemo(() => {
    const [y, m, d] = viewDayStr.split('-').map(Number);
    const solar = lunarLib.Solar.fromYmd(y, m, d);
    return [...solar.getLunar().getFestivals(), ...solar.getFestivals()].filter(f => MAJOR_FESTIVALS.has(f));
  }, [viewDayStr]);

  /* ===== 本周目标：仅展示目标（is_goal）。当前周 = 本周 7 天 + 逾期未完成（顺延补做）；
     逾期已完成 / 已标记未完成的一律不回流——否则上周勾掉的目标会永远挂在本周列表里
     （10/26 已完成的目标出现在 11.2-11.8 卡片 = 旧代码只有上界 s.date <= 周日的漏洞）。
     查看其他周时严格限定该周范围内，不带任何顺延 ===== */
  const weekKeys = useMemo(() => (sched || [])
    .filter(s => {
      if (!s.is_goal) return false;
      if (workOn && !isWorkVisibleCategory(s.category)) return false;
      if (s.date >= viewWeekStartStr) return s.date <= viewWeekEndStr;
      return weekOffset === 0 && !s.is_done && !s.is_failed;
    })
    .sort((a, b) => {
      // 状态分组优先：进行中 → 已完成 → 未完成(标记未完成)；同状态内按日期升序
      const sa = a.is_done ? 1 : (a.is_failed ? 2 : 0);
      const sb = b.is_done ? 1 : (b.is_failed ? 2 : 0);
      if (sa !== sb) return sa - sb;
      return String(a.date).localeCompare(String(b.date));
    }),
    [sched, viewWeekStartStr, viewWeekEndStr, weekOffset]);
  const weekKeyDone = weekKeys.filter(s => s.is_done).length;
  const weekKeyFailed = weekKeys.filter(s => s.is_failed).length;

  /* 勾选/取消关键事项（乐观更新 + API 持久化，与 KeyTasks 同款含重复事项 occurrence 处理） */
  const toggleWeekKey = async (s) => {
    const nextDone = !s.is_done;
    const k = rowKey(s);
    const apply = (done, failed) => setSched(prev => (prev || []).map(x => rowKey(x) === k
      ? { ...x, is_done: done ? 1 : 0, is_failed: failed ? 1 : 0 }
      : x));
    apply(nextDone, false);
    // 作废此刻仍在途的列表读（它们可能早于写入执行，返回的是旧快照）
    schedReqRef.current++;
    schedInflightRef.current = null;
    schedWritesRef.current.set(k, { is_done: nextDone, is_failed: false, at: Date.now(), confirmedAt: 0 });
    persistSchedWrites();
    try {
      const r = await API.schedules.update(s.id, { is_done: nextDone, is_failed: false, ...(s._repeat_occurrence ? { occurrence_date: s.date } : {}) });
      // 广播勾选结果：日历"周月目标"面板等挂载中的监听方实时同步状态
      const saved = r?.schedule || { ...s, is_done: nextDone, is_failed: false };
      saved.is_done = nextDone;
      saved.is_failed = false;
      store.broadcast({ type: 'schedule_saved', schedule: saved, action: 'update', category: saved.category });
    } catch {
      schedWritesRef.current.delete(k);
      persistSchedWrites();
      apply(s.is_done, s.is_failed);
    }
  };

  /* 右键标记目标事项为"未达成"（乐观更新 + API 持久化） */
  const markFailedWeekKey = async (s) => {
    const nextFailed = !s.is_failed;
    const nextDone = nextFailed ? false : !!s.is_done;
    const k = rowKey(s);
    const apply = (done, failed) => setSched(prev => (prev || []).map(x => rowKey(x) === k
      ? { ...x, is_failed: failed ? 1 : 0, is_done: done ? 1 : 0 }
      : x));
    apply(nextDone, nextFailed);
    schedReqRef.current++;
    schedInflightRef.current = null;
    schedWritesRef.current.set(k, { is_done: nextDone, is_failed: nextFailed, at: Date.now(), confirmedAt: 0 });
    persistSchedWrites();
    try {
      const r = await API.schedules.update(s.id, { is_failed: nextFailed, is_done: nextDone });
      // 广播"未达成"标记结果：日历"周月目标"面板等挂载中的监听方实时同步状态
      const saved = r?.schedule || { ...s, is_failed: nextFailed, is_done: nextDone };
      saved.is_failed = nextFailed;
      saved.is_done = nextDone;
      store.broadcast({ type: 'schedule_saved', schedule: saved, action: 'update', category: saved.category });
    } catch {
      schedWritesRef.current.delete(k);
      persistSchedWrites();
      apply(s.is_done, s.is_failed);
    }
  };

  /* ===== 今日聚焦 / 本周目标：备注 + 子任务拆解（与重点事项卡同款交互） =====
     两卡共用一套状态与渲染，避免同一交互写两遍；行键带 date，重复事项互不串行 */
  const [hpExpanded, setHpExpanded] = useState(() => {
    try {
      const arr = JSON.parse(localStorage.getItem(HP_EXPAND_KEY) || '[]');
      return new Set(Array.isArray(arr) ? arr.map(String) : []);
    } catch { return new Set(); }
  });
  const [hpAdding, setHpAdding] = useState(null);     // 正在加子任务的行键
  const [hpSubDraft, setHpSubDraft] = useState('');
  const [hpNoteEdit, setHpNoteEdit] = useState(null); // 正在写备注的行键
  const [hpNoteDraft, setHpNoteDraft] = useState('');

  const persistHpExpanded = (next) => {
    setHpExpanded(next);
    try { localStorage.setItem(HP_EXPAND_KEY, JSON.stringify([...next])); } catch { /* ignore */ }
  };

  // 乐观生效 + 广播（沿用重点事项卡的 patch 通道：只带变更字段，不覆盖其他视图的整行数据）
  async function saveSchedPatch(s, patch) {
    const k = rowKey(s);
    setSched(prev => (prev || []).map(x => rowKey(x) === k ? { ...x, ...patch } : x));
    store.broadcast({ type: 'schedule', id: s.id, date: s.date, ...patch });
    try {
      await API.schedules.update(s.id, patch);
    } catch (e) {
      toast.error(e.message || '保存失败');
      loadSched();
    }
  }

  function hpToggleSubs(s) {
    const k = rowKey(s);
    const next = new Set(hpExpanded);
    if (next.has(k)) next.delete(k); else next.add(k);
    persistHpExpanded(next);
    if (next.has(k)) { setHpAdding(null); setHpSubDraft(''); }
  }

  function hpAddSubtask(s, raw) {
    const text = String(raw || '').trim();
    if (!text) return;
    // 「20 公司 + 岗位理解」→ 20min + 标题；不写时长也可以
    const m = text.match(/^(\d{1,3})\s*[分m]?\s+(.+)$/i);
    const min = m ? Number(m[1]) : null;
    const title = m ? m[2].trim() : text;
    if (!title) return;
    const id = `st_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    saveSchedPatch(s, { subtasks: [...parseSubtasks(s.subtasks), { id, title, min, done: false }] });
    setHpSubDraft('');
  }

  function hpOpenNote(s) {
    setHpNoteEdit(rowKey(s));
    setHpNoteDraft(s.note || '');
  }

  function hpSaveNote(s) {
    setHpNoteEdit(null);
    saveSchedPatch(s, { note: hpNoteDraft.trim() });
  }

  /* 单行渲染：勾选 + 标题 + 悬停操作（备注/拆解）+ 右侧元信息（时间或日期） */
  function renderSchedRow(s, meta) {
    const k = rowKey(s);
    const subs = parseSubtasks(s.subtasks);
    const subsDone = subs.filter(x => x.done).length;
    const isOpen = hpExpanded.has(k);
    const isAdding = hpAdding === k;
    const isNoteOpen = hpNoteEdit === k;
    const tone = CATEGORY_COLORS[Number(s.category)];
    const allSubsDone = subs.length > 0 && subsDone === subs.length;
    return (
      <div key={k} className="flex flex-col">
        <div
          onContextMenu={e => {
            e.preventDefault();
            e.stopPropagation();
            showWkMenu(s, e.clientX, e.clientY);
          }}
          {...lp.bind((pos) => showWkMenu(s, pos.clientX, pos.clientY))}
          className="flex items-center gap-2 group rounded-[12px] px-2 py-1.5 transition-colors hover:bg-[rgba(120,120,128,0.06)]"
        >
          <TaskCheck s={s} onToggle={toggleWeekKey} />
          <button onClick={() => (onEditSchedule ? onEditSchedule(s) : onNav?.('plan'))} className="flex items-center gap-1.5 text-left min-w-0 flex-1" title="编辑事项">
            <span className={`text-[14px] truncate ${
              s.is_done ? 'text-ink-300 line-through' :
              s.is_failed ? 'text-[var(--danger)] line-through' :
              'text-ink-800'
            }`}>{s.title || '（无标题）'}</span>
            <PTag p={s.priority} />
            {/* 子任务进度：有拆解时补一行元信息，一眼看出做到哪一步 */}
            {subs.length > 0 && (
              <span
                className="text-[11px] flex-shrink-0 tabular-nums"
                style={{ color: allSubsDone ? (tone?.doneColor || 'var(--s-main)') : 'var(--text-muted)' }}
              >{subsDone}/{subs.length}</span>
            )}
          </button>
          {/* 悬停操作：备注铅笔 / 拆解加号（有子任务时常驻展开箭头） */}
          <span className="flex items-center gap-0.5 flex-shrink-0">
            {!s.note && !isNoteOpen && (
              <button
                onClick={(e) => { e.stopPropagation(); hpOpenNote(s); }}
                className="w-5 h-5 grid place-items-center rounded-md text-[var(--text-muted)] hover:bg-black/5 opacity-0 group-hover:opacity-100 transition-opacity"
                title="添加备注"
              >
                <svg className="w-3 h-3" viewBox="0 0 12 12" fill="none">
                  <path d="M8.4 1.9l1.7 1.7-5.9 5.9-2.3.6.6-2.3 5.9-5.9z" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round" />
                </svg>
              </button>
            )}
            {subs.length > 0 || isOpen ? (
              <button
                onClick={(e) => { e.stopPropagation(); hpToggleSubs(s); }}
                className="w-5 h-5 grid place-items-center rounded-md text-[var(--text-muted)] hover:bg-black/5 transition-colors"
                title={isOpen ? '收起子任务' : '展开子任务'}
                aria-expanded={isOpen}
              >
                <svg className={`w-3 h-3 transition-transform ${isOpen ? 'rotate-180' : ''}`} viewBox="0 0 12 12" fill="none">
                  <path d="M2.5 4.5 6 8l3.5-3.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </button>
            ) : (
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  const next = new Set(hpExpanded); next.add(k); persistHpExpanded(next);
                  setHpAdding(k); setHpSubDraft('');
                }}
                className="w-5 h-5 grid place-items-center rounded-md text-[var(--text-muted)] hover:bg-black/5 opacity-0 group-hover:opacity-100 transition-opacity"
                title="拆解为子任务"
              >
                <svg className="w-3 h-3" viewBox="0 0 12 12" fill="none">
                  <path d="M6 2.5v7M2.5 6h7" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
                </svg>
              </button>
            )}
          </span>
          <span className={`text-[12px] flex-shrink-0 tabular-nums ${s.is_done ? 'text-ink-200' : 'text-ink-300'}`}>{meta}</span>
        </div>

        {/* 备注：有内容时展示（点击可改），无内容时不占位 */}
        {s.note && !isNoteOpen && (
          <div className="pl-[34px] pr-2">
            <button
              type="button"
              onClick={(e) => { e.stopPropagation(); hpOpenNote(s); }}
              className="mt-0.5 flex items-start gap-1 w-full text-left"
              title="点击编辑备注"
            >
              <span className="text-[11px] leading-[16px] flex-shrink-0 text-[var(--text-muted)]">备注</span>
              <span className="text-[12px] leading-[16px] truncate text-[var(--text-muted)]">{s.note}</span>
            </button>
          </div>
        )}
        {isNoteOpen && (
          <div className="ml-8 mr-2 mb-1" onClick={(e) => e.stopPropagation()}>
            <textarea
              autoFocus
              rows={2}
              value={hpNoteDraft}
              onChange={(e) => setHpNoteDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.nativeEvent?.isComposing) return;
                if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); hpSaveNote(s); }
                if (e.key === 'Escape') { e.preventDefault(); setHpNoteEdit(null); }
              }}
              placeholder="记录完成情况或未完成原因"
              className="w-full resize-none rounded-lg border bg-white/70 px-2 py-1.5 text-[12.5px] leading-[18px] outline-none focus:border-[color:var(--s-main)]"
              style={{ borderColor: 'rgba(120,120,128,0.2)', color: 'var(--text-1)' }}
            />
            <div className="mt-1 flex items-center justify-end gap-2">
              <button onClick={() => setHpNoteEdit(null)} className="text-[11px] px-2 py-0.5 rounded-md text-[var(--text-muted)] hover:bg-black/5">取消</button>
              <button onClick={() => hpSaveNote(s)} className="text-[11px] px-2.5 py-0.5 rounded-md font-medium text-white" style={{ background: 'var(--s-main)' }}>保存</button>
            </div>
          </div>
        )}

        {/* 子任务：缩进 + 左侧竖线表达归属 */}
        {isOpen && (
          <div
            className="ml-8 mr-1 mb-1 pl-3 border-l"
            style={{ borderColor: 'rgba(120,120,128,0.16)' }}
            onClick={(e) => e.stopPropagation()}
          >
            {subs.map(sub => (
              <div key={sub.id} className="group/sub flex items-center gap-2 py-[5px] rounded-md hover:bg-black/[0.03]">
                <input
                  type="checkbox"
                  className="cb-round"
                  checked={!!sub.done}
                  onChange={() => {}}
                  onClick={() => saveSchedPatch(s, { subtasks: subs.map(x => x.id === sub.id ? { ...x, done: !x.done } : x) })}
                  style={{ '--cb-color': tone?.doneColor || 'var(--s-main)', '--cb-border': sub.done ? (tone?.doneColor || 'var(--s-main)') : (tone?.borderColor || 'var(--s-main)') }}
                  title={sub.done ? '取消完成' : '标记完成'}
                />
                <span className={`flex-1 min-w-0 truncate text-[13px] ${sub.done ? 'line-through text-[var(--text-muted)]' : 'text-[var(--text-1)]'}`}>{sub.title}</span>
                {sub.min ? <span className="text-[11px] text-[var(--text-muted)] tabular-nums flex-shrink-0">{sub.min}min</span> : null}
                <button
                  onClick={() => saveSchedPatch(s, { subtasks: subs.filter(x => x.id !== sub.id) })}
                  className="opacity-0 group-hover/sub:opacity-100 text-[var(--text-muted)] hover:text-[var(--danger)] text-[11px] px-0.5"
                  title="删除子任务"
                >×</button>
              </div>
            ))}
            {isAdding ? (
              <div className="flex items-center gap-2 py-[3px]">
                <span className="w-[14px] h-[14px] rounded-[4px] border border-dashed flex-shrink-0" style={{ borderColor: 'var(--text-muted)' }} />
                <input
                  autoFocus
                  value={hpSubDraft}
                  onChange={(e) => setHpSubDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.nativeEvent?.isComposing) return;
                    if (e.key === 'Enter') { e.preventDefault(); hpAddSubtask(s, hpSubDraft); }
                    if (e.key === 'Escape') { e.preventDefault(); setHpAdding(null); setHpSubDraft(''); }
                  }}
                  onBlur={() => { if (!hpSubDraft.trim()) setHpAdding(null); }}
                  placeholder="如 20 公司 + 岗位理解，回车继续"
                  className="flex-1 min-w-0 bg-transparent text-[13px] outline-none placeholder:text-[var(--text-muted)]"
                />
              </div>
            ) : (
              <button
                onClick={() => { setHpAdding(k); setHpSubDraft(''); }}
                className="mt-0.5 flex items-center gap-1 text-[12px] text-[var(--text-muted)] hover:text-[var(--s-main)] transition-colors"
              >
                <span className="text-[14px] leading-none">+</span> 添加子任务
              </button>
            )}
          </div>
        )}
      </div>
    );
  }

  /* ===== 本周目标右键浮动菜单 + 删除确认 ===== */
  const [wkContextMenu, setWkContextMenu] = useState(null); // { x, y, task } | null
  const [wkConfirmDelete, setWkConfirmDelete] = useState(null); // { task } | null
  // 菜单打开时刻：触摸长按后抬手会合成一次 mousedown，需在短时间内忽略它，避免菜单刚弹出即被关闭
  const wkCtxShownAt = useRef(0);
  const showWkMenu = (task, x, y) => { wkCtxShownAt.current = Date.now(); setWkContextMenu({ x, y, task }); };
  // 触摸端长按今日聚焦/本周目标行 → 弹出与右键相同的浮动菜单
  const lp = useLongPress();
  useEffect(() => {
    if (!wkContextMenu) return;
    // 排除菜单内部点击：marker class 'hp-ctx-menu'
    const onDown = (e) => {
      if (e.button === 2) return;
      if (Date.now() - wkCtxShownAt.current < 350) return; // 忽略同一手势合成的 mousedown
      if (!e.target.closest('.hp-ctx-menu')) setWkContextMenu(null);
    };
    const onScroll = () => setWkContextMenu(null);
    const onKey = (e) => { if (e.key === 'Escape') setWkContextMenu(null); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('scroll', onScroll, true);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('scroll', onScroll, true);
      document.removeEventListener('keydown', onKey);
    };
  }, [wkContextMenu]);

  const deleteWeekKey = async (s) => {
    const tid = s?.id;
    if (tid == null) return;
    // 1) 乐观更新：从 sched 立即移除（UI 立刻消失）
    setSched(prev => (prev || []).filter(x => String(x.id) !== String(tid)));
    // 2) 广播：让其他挂载组件（日历周/月视图）同步移除
    store.broadcast({ type: 'schedule_deleted', schedule: { id: tid, category: s.category } });
    // 3) 后端删除
    try {
      await API.schedules.remove(tid);
    } catch { /* tombstone/乐观更新兜底；也可把条目加回 */ }
  };

  /* 右键"移入小记"：把事项标题作为小记内容，自动带上"待办"标签，然后从卡片移除原事项 */
  const moveToInbox = async (s) => {
    const title = String(s?.title || '').trim();
    if (!title) return toast.error('事项标题为空，无法移入小记');
    try {
      const r = await API.inbox.tags();
      const todoTag = (r.tags || []).find(t => t.name === '待办');
      await API.inbox.create({ content: `<p>${title}</p>`, tag_id: todoTag ? todoTag.id : null });
      // 小记创建成功后，从今日聚焦/本周目标卡片移除原事项（复用删除链路：乐观移除 + 广播 + 后端软删）
      deleteWeekKey(s);
      toast.success(todoTag ? '已移入小记（待办）' : '已移入小记（未找到「待办」标签，已无标签）');
    } catch (e) { toast.error(e.message || '移入小记失败'); }
  };

  /* 右键"转为事项"：目标事项（is_goal=1）→ 普通事项（is_goal=0）
     转出后立即从"本周目标"卡消失，并广播 schedule_saved，
     令今日聚焦 / 重点事项卡 / 日历等挂载中的视图实时同步（is_goal=false → 各视图按普通事项口径纳入） */
  const convertToTask = async (s) => {
    const id = s?.id;
    if (id == null) return;
    // 1) 乐观更新：is_goal=false → weekKeys 的 is_goal 过滤立即剔除该行
    setSched(prev => (prev || []).map(x => String(x.id) === String(id) ? { ...x, is_goal: false } : x));
    try {
      const r = await API.schedules.update(id, { is_goal: 0 });
      const saved = { ...(r?.schedule || s), is_goal: false, is_done: !!s.is_done, is_failed: !!s.is_failed };
      // 2) 广播：其他挂载组件（重点事项卡 / 日历网格 / 主线面板）同步刷新
      store.broadcast({ type: 'schedule_saved', schedule: saved, action: 'update', category: saved.category });
      toast.success('已转为事项');
    } catch {
      // 3) 失败回滚
      setSched(prev => (prev || []).map(x => String(x.id) === String(id) ? { ...x, is_goal: true } : x));
      toast.error('转为事项失败');
    }
  };

  /* 右键"移到明天"：把事项改期到次日（同一条记录，不产生副本）
     基准日取事项自身日期（今日聚焦切到昨天时，"明天"= 今天），目标事项固定以今天为基准
     只对单次事项开放：重复事项改 date 会把整个序列的锚点挪走，语义不对
     移动 = 明天重做，所以顺手清掉未完成标记，避免明天一进来就是红的 */
  const nextDayOf = (s) => addDaysISO(s?.is_goal ? todayStr : (String(s?.date || '').slice(0, 10) || todayStr), 1);
  const moveTaskToTomorrow = async (s) => {
    const id = s?.id;
    if (id == null) return;
    const tomorrow = nextDayOf(s);
    const next = { ...s, date: tomorrow, start_date: tomorrow, is_failed: 0 };
    setSched(prev => (prev || []).map(x => String(x.id) === String(id) ? next : x));
    try {
      const r = await API.schedules.update(id, { date: tomorrow, start_date: tomorrow, is_failed: 0 });
      const saved = { ...next, ...(r?.schedule || {}) };
      store.broadcast({ type: 'schedule_saved', schedule: saved, action: 'update', category: saved.category });
      toast.success('已移到明天');
    } catch (e) {
      loadSched();
      toast.error(e.message || '移到明天失败');
    }
  };

  /* 右键"明天继续"：复制一份到次日，原事项留在当天
     复制品是全新的一天任务 —— 勾选/未完成/拆解进度全部归零，重复规则不带过去 */
  const continueTomorrow = async (s) => {
    if (!s?.title) return toast.error('事项标题为空，无法复制');
    const subs = parseSubtasks(s.subtasks).map(x => ({ ...x, done: false }));
    const nextDay = nextDayOf(s);
    try {
      const r = await API.schedules.create({
        title: s.title,
        date: nextDay,
        start_date: nextDay,
        start_time: s.start_time || null,
        end_time: s.end_time || null,
        duration_min: s.duration_min != null ? Number(s.duration_min) : null,
        category: s.category,
        is_key: s.is_key ? 1 : 0,
        is_goal: 0,
        is_failed: 0,
        priority: s.priority ?? null,
        repeat_rule: 'none',
        note: s.note || null,
        subtasks: subs.length ? subs : null,
      });
      const saved = r?.schedule;
      if (saved) store.broadcast({ type: 'schedule_saved', schedule: saved, action: 'create', category: saved.category });
      toast.success('已复制一条到明天');
    } catch (e) {
      toast.error(e.message || '复制到明天失败');
    }
  };

  /* ===== 即将到来：今日之后的事项（日程 + 生日 + 节日，30 天内），按日期升序滚动查看 ===== */
  const followUpList = useMemo(() => {
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const isBirthday = s => {
      const t = String(s.title || '');
      return t.includes('生日') && (s.repeat_rule === 'yearly' || s.repeat_rule === 'lunar-yearly' || t.startsWith('🎂'));
    };
    const list = [];
    // 生日（未来一年内最近的一次，须在今日之后）· 工作模式不展示
    if (!workOn) (sched || []).filter(isBirthday).forEach(b => {
      const name = String(b.title || '').replace(/^🎂/, '').replace(/生日$/, '').trim() || b.title;
      const parts = String(b.date || '').split('-');
      const mo = parts[1] ? parseInt(parts[1], 10) : 0;
      const day = parts[2] ? parseInt(parts[2], 10) : 0;
      if (!mo || !day) return;
      let next;
      if (b.repeat_rule === 'lunar-yearly') {
        // 农历生日必须按农历月日换算（腊月/正月会跨公历年，直接用月日会逐年漂错）
        const lunar = lunarMonthDayOf(b.date);
        next = lunar ? nextLunarDate(lunar.month, lunar.day, new Date(today.getTime() + 86400000)) : null;
      } else {
        const cand = yy => new Date(yy, mo - 1, day);
        next = cand(today.getFullYear());
        if (next <= today) next = cand(today.getFullYear() + 1);
      }
      if (!next) return;
      const daysLeft = Math.round((next - today) / 86400000);
      list.push({ key: `bd-${b.id}`, type: 'birthday', title: `${name}的生日`, date: toISODate(next), isLunar: b.repeat_rule === 'lunar-yearly', daysLeft });
    });
    // 日程（今日之后 30 天内，排除生日原事项与目标事项——目标归属"本周目标"卡，避免同屏重复）
    (sched || []).filter(s => s.date > todayStr && s.date <= addDaysISO(todayStr, 30) && !isBirthday(s) && !s.is_goal && (!workOn || isWorkVisibleCategory(s.category)))
      .forEach(s => {
        const daysLeft = Math.round((new Date(`${s.date}T00:00:00`) - today) / 86400000);
        list.push({ key: `uk-${s.id}`, type: 'sched', category: s.category, title: s.title, date: s.date, daysLeft, priority: s.priority, s });
      });
    // 节日（今日之后 ~ 30 天内，农历 + 公历，与月历同源）· 工作模式不展示
    if (!workOn) {
      for (let i = 1; i <= 30; i++) {
        const iso = addDaysISO(todayStr, i);
        const [y, m, d] = iso.split('-').map(Number);
        const solar = lunarLib.Solar.fromYmd(y, m, d);
        const fests = [...solar.getLunar().getFestivals(), ...solar.getFestivals()].filter(f => MAJOR_FESTIVALS.has(f));
        if (fests.length > 0) list.push({ key: `ft-${iso}`, type: 'festival', title: fests[0], date: iso, daysLeft: i });
      }
    }
    return list.sort((a, b) => a.daysLeft - b.daysLeft || String(a.date).localeCompare(String(b.date)));
  }, [sched, todayStr, workOn]);

  /* ===== 精力：本周打卡统计 ===== */
  const habitRows = habits.slice(0, 4);

  /* ===== 知力：在读（1 本主推 + 多本列表） ===== */
  const reading = useMemo(() => (books || []).filter(b => b.st === 'reading').sort((a, b) => (b.pct || 0) - (a.pct || 0)), [books]);
  const booksDone = (books || []).filter(b => b.st === 'done').length;

  /* ===== 能力：各能力里程碑平均进度 ===== */
  const abilRows = useMemo(() => (abilities || []).slice(0, 3).map(a => {
    const ms = a.mstones || [];
    const avg = ms.length > 0 ? Math.round(ms.reduce((s, m) => s + (m.pct || 0), 0) / ms.length) : 0;
    const doing = ms.filter(m => m.st === 'doing').length;
    return { id: a.id, title: a.title, avg, doing, total: ms.length };
  }), [abilities]);

  /* ===== 工作：进行中目标的 KR 平均进度 ===== */
  const workRows = useMemo(() => (workGoals || [])
    .filter(o => !o.archived && o.status !== 'shelf' && o.mode !== 'event')
    .slice(0, 2).map(o => {
      const krs = o.krs || [];
      const avg = krs.length > 0 ? Math.round(krs.reduce((s, k) => s + pct(k.v, k.tgt), 0) / krs.length) : 0;
      return { id: o.id, title: o.title, label: o.label, avg, krCnt: krs.length };
    }), [workGoals]);

  const hour = new Date().getHours();
  const greeting = hour < 6 ? '夜深了' : hour < 11 ? '早上好' : hour < 13 ? '中午好' : hour < 18 ? '下午好' : hour < 22 ? '晚上好' : '夜深了';
  const name = String(user?.username || user?.name || user?.nickname || '').trim() || '朋友';
  const now = new Date();
  const daysLeftInYear = Math.ceil((new Date(now.getFullYear(), 11, 31, 23, 59, 59) - now) / 86400000);

  return (
    <div className="flex-1 min-w-0 flex flex-col gap-3">
      <div className="w-full max-w-[1320px] mx-auto flex flex-col gap-4 md:h-[calc(100vh-48px)] md:overflow-y-auto nice-scroll">

        {/* ========== Hero：渐变 / 多图轮播通栏（问候 + 签名），全页唯一彩色锚点 ========== */}
        <div ref={heroRef} className="relative md:shrink-0">
        <div
          className={`relative overflow-hidden px-5 py-4 sm:px-8 sm:py-10 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 sm:gap-6 rounded-[18px] group md:h-[168px]${heroBg.type === 'images' ? ' min-h-[160px] justify-between sm:min-h-0' : ''}`}
          style={heroStyle}
          onContextMenu={e => { e.preventDefault(); setHeroEditOpen(v => !v); }}
          {...lp.bind(() => setHeroEditOpen(v => !v))}
        >
          {/* 背景图片层 ×N（交叉淡入；按 crop 从原图实时裁剪铺满，渐变模式时全透明） */}
          {heroImgs.map((im, i) => (
            <div
              key={im.id}
              className="absolute inset-0 pointer-events-none transition-opacity duration-700"
              style={{
                ...heroCropBg(im),
                opacity: heroBg.type === 'images' && i === curIdx ? 1 : 0,
              }}
            />
          ))}

          {/* 编辑按钮（hover / 右键显示） */}
          <button
            onClick={() => setHeroEditOpen(v => !v)}
            className="absolute top-3 right-3 w-7 h-7 rounded-full grid place-items-center transition-opacity opacity-0 group-hover:opacity-100 z-10"
            style={{ background: 'rgba(255,255,255,0.22)', backdropFilter: 'blur(8px)', WebkitBackdropFilter: 'blur(8px)' }}
            title="编辑 Hero 背景（也可右键）"
          >
            <svg className="w-3.5 h-3.5 text-white" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 013 3L7 19l-4 1 1-4L16.5 3.5z"/></svg>
          </button>

          {/* 轮播指示点（多图时显示，点击直达；hover Hero 时增强可见性） */}
          {heroBg.type === 'images' && heroImgs.length > 1 && (
            <div className="absolute bottom-2.5 left-1/2 -translate-x-1/2 z-10 flex items-center gap-1.5 opacity-60 group-hover:opacity-100 transition-opacity duration-300">
              {heroImgs.map((im, i) => (
                <button
                  key={im.id}
                  onClick={() => setCurIdx(i)}
                  className="w-[7px] h-[7px] rounded-full transition-all duration-300 hover:scale-125"
                  style={{
                    background: i === curIdx ? 'rgba(255,255,255,0.95)' : 'rgba(255,255,255,0.35)',
                    boxShadow: i === curIdx ? '0 0 0 3px rgba(255,255,255,0.18)' : 'none',
                  }}
                  aria-label={`显示第 ${i + 1} 张背景`}
                />
              ))}
            </div>
          )}

          {/* 装饰光斑（纯视觉，不响应交互） */}
          <div className="absolute -right-14 -top-28 w-[280px] h-[280px] rounded-full pointer-events-none" style={{ background: 'radial-gradient(circle, rgba(255,255,255,0.16) 0%, transparent 68%)' }} />
          <div className="absolute right-40 -bottom-24 w-[190px] h-[190px] rounded-full pointer-events-none" style={{ background: 'radial-gradient(circle, rgba(255,255,255,0.09) 0%, transparent 70%)' }} />

          {/* 手机端照片模式：底部渐暗保证文字可读（桌面文字垂直居中，沿用图片自带 135° 遮罩） */}
          {heroBg.type === 'images' && (
            <div
              className="absolute inset-x-0 bottom-0 h-3/5 pointer-events-none sm:hidden"
              style={{ background: 'linear-gradient(to top, rgba(0,0,0,0.42), rgba(0,0,0,0.05) 72%, transparent)' }}
            />
          )}

          {/* 左：问候 */}
          <div className="relative z-[2] flex flex-col gap-0.5 min-w-0">
            <span className="text-[12px] font-semibold tracking-wide" style={{ color: 'rgba(255,255,255,0.72)' }}>
              {`${now.getMonth() + 1}月${now.getDate()}日 周${'日一二三四五六'[now.getDay()]} · 余${daysLeftInYear}天`}
            </span>
            <span className="text-[22px] sm:text-[28px] font-extrabold text-white tracking-tight">{greeting}，{name}</span>
            <span className="text-[13.5px] font-medium" style={{ color: 'rgba(255,255,255,0.85)' }}>
              {hour < 12 ? '新的一天，从最重要的事开始' : hour < 18 ? '午后时光，保持节奏' : '回顾一下今天的收获吧'}
            </span>
          </div>

          {/* 右：签名 / 座右铭（点击编辑，回车/失焦保存）。移动端右对齐：与左上问候构成信笺式对角构图 */}
          <div className="relative z-[2] flex items-center gap-2 min-w-0 w-full justify-end sm:w-auto sm:max-w-[440px]">
            {sigEditing ? (
              <input
                autoFocus
                defaultValue={signature}
                placeholder="写一句自己的话…"
                maxLength={60}
                className="flex-1 min-w-0 px-3.5 py-2 rounded-xl text-[14px] font-medium outline-none text-white placeholder:text-[rgba(255,255,255,0.55)]"
                style={{ background: 'rgba(255,255,255,0.16)', border: '1px solid rgba(255,255,255,0.45)' }}
                onBlur={e => { setSignature(e.target.value.trim()); setSigEditing(false); }}
                onKeyDown={e => {
                  if (e.key === 'Enter') { setSignature(e.currentTarget.value.trim()); setSigEditing(false); }
                  if (e.key === 'Escape') setSigEditing(false);
                }}
              />
            ) : (
              <button
                onClick={() => setSigEditing(true)}
                className="group flex items-center gap-1 min-w-0 py-2 rounded-xl transition hover:bg-[rgba(255,255,255,0.12)] text-left"
                title="点击编辑签名"
              >
                {signature ? (
                  <>
                    <span className="text-[22px] font-serif leading-none flex-shrink-0 self-center" style={{ color: 'rgba(255,255,255,0.35)' }}>“</span>
                    <span className={`${signatureFontClass(signature)} italic font-medium truncate`} style={{ color: 'rgba(255,255,255,0.92)' }}>{signature}</span>
                    {/* 尾引号悬挂：负 margin 抵消 serif 引号字形右侧空白，签名文字与内容区右缘严格对齐 */}
                    <span className="text-[22px] font-serif leading-none flex-shrink-0 self-center -mr-[7px]" style={{ color: 'rgba(255,255,255,0.35)' }}>”</span>
                  </>
                ) : (
                  <>
                    <svg className="w-3.5 h-3.5 flex-shrink-0 transition" style={{ color: 'rgba(255,255,255,0.55)' }} fill="currentColor" viewBox="0 0 24 24"><path d="M6.17 17.53c.24 0 .45-.09.62-.26l11.4-11.4c.15-.15.23-.34.23-.54 0-.42-.32-.73-.74-.73-.2 0-.39.07-.53.21L5.77 15.65c-.18.18-.27.4-.3.66l-.13 1.21c-.02.2.12.34.31.34l.52-.02c.26-.02.5-.11.65-.28l-.05-.03zm-1.79 3.15c-.18 0-.31-.13-.29-.32l.21-2.06c.04-.42.23-.81.53-1.11l10.6-10.6c.51-.53 1.22-.53 1.71-.05l.95.95c.48.49.5 1.2-.02 1.72L7.9 19.36c-.3.3-.68.48-1.11.53l-2.03.21-.28.02-.4-.44z"/></svg>
                    <span className="text-[13.5px] italic truncate" style={{ color: 'rgba(255,255,255,0.55)' }}>点击写一句签名 / 座右铭</span>
                  </>
                )}
              </button>
            )}
          </div>
        </div>

        {/* 编辑浮层：置于 overflow-hidden Hero 之外避免被裁剪，锚定外层 wrapper 右上（glass-card 风格） */}
        {heroEditOpen && (
          <div className="absolute top-full right-0 mt-2 z-20 p-4 w-[320px] rounded-[18px] popover-enter" style={{ background: 'rgba(255,255,255,0.88)', backdropFilter: 'saturate(180%) blur(20px)', WebkitBackdropFilter: 'saturate(180%) blur(20px)', border: '1px solid rgba(255,255,255,0.6)', boxShadow: '0 0 0 1px rgba(0,0,0,0.04), 0 8px 32px rgba(0,0,0,0.12)', maxHeight: 'min(600px, 72vh)', overflowY: 'auto', overscrollBehavior: 'contain' }} onClick={e => e.stopPropagation()} onMouseDown={() => { if (confirmDelId) setConfirmDelId(null); }}>
            <div className="text-[14px] font-bold text-ink-900 mb-3">Hero 背景</div>

            {/* 预设渐变 */}
            <div className="text-[11px] font-semibold text-ink-400 uppercase tracking-wide mb-2">预设渐变</div>
            <div className="grid grid-cols-5 gap-2 mb-4">
              {Object.entries(HERO_GRADIENTS).map(([k, g]) => {
                const isSel = heroBg.type === 'gradient' && heroBg.value === k;
                return (
                  <button
                    key={k}
                    onClick={() => applyHeroGradient(k)}
                    className="aspect-[4/3] rounded-lg transition hover:scale-105"
                    style={{
                      background: g.css,
                      outline: isSel ? '2px solid var(--s-main)' : '2px solid transparent',
                      outlineOffset: '2px',
                    }}
                    title={g.name}
                  />
                );
              })}
            </div>

            {/* 背景图片：网格管理（选用 / 排序 / 更换 / 删除 / 添加） */}
            <div className="flex items-baseline justify-between mb-2">
              <div className="text-[11px] font-semibold text-ink-400 uppercase tracking-wide">背景图片</div>
              <span className="text-[10.5px] text-ink-300 tabular-nums">{heroImgs.length}/{HERO_IMG_MAX}</span>
            </div>
            <div className="flex flex-col gap-2">
              {heroImgs.map((im, i) => {
                const isCur = heroBg.type === 'images' && i === curIdx;
                const isConfirmDel = confirmDelId === im.id;
                return (
                  <div key={im.id} className="relative">
                    <div
                      className="group/img rounded-lg overflow-hidden cursor-pointer transition"
                      style={{ ...heroCropBg(im, false), aspectRatio: `${HERO_ASPECT} / 1`, outline: isCur ? '2px solid var(--s-main)' : '1px solid rgba(0,0,0,0.08)', outlineOffset: isCur ? '1px' : '-1px' }}
                      onClick={() => selectHeroImg(i)}
                      title={isCur ? '正在展示' : '点击展示这张'}
                    >
                      <span className="absolute top-1 left-1 px-1 rounded text-[9px] font-bold tabular-nums" style={{ background: 'rgba(0,0,0,0.4)', color: 'rgba(255,255,255,0.9)' }}>{i + 1}</span>
                      {/* hover 工具条：排序 / 重新裁剪 / 删除 */}
                      <div className="absolute inset-0 flex items-center justify-center gap-1 opacity-0 group-hover/img:opacity-100 transition-opacity" style={{ background: 'rgba(0,0,0,0.5)' }}>
                        <button title="前移" disabled={i === 0} onClick={e => { e.stopPropagation(); moveHeroImg(i, -1); }} className="w-[22px] h-[22px] rounded-md grid place-items-center text-white/85 hover:text-white hover:bg-white/25 transition disabled:opacity-25 disabled:pointer-events-none">
                          <svg className="w-3 h-3" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24"><polyline points="15 18 9 12 15 6"/></svg>
                        </button>
                        <button title="后移" disabled={i === heroImgs.length - 1} onClick={e => { e.stopPropagation(); moveHeroImg(i, 1); }} className="w-[22px] h-[22px] rounded-md grid place-items-center text-white/85 hover:text-white hover:bg-white/25 transition disabled:opacity-25 disabled:pointer-events-none">
                          <svg className="w-3 h-3" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24"><polyline points="9 18 15 12 9 6"/></svg>
                        </button>
                        <button title="调整图片" onClick={e => { e.stopPropagation(); editHeroImage(im.id); }} className="w-[22px] h-[22px] rounded-md grid place-items-center text-white/85 hover:text-white hover:bg-white/25 transition">
                          <svg className="w-3 h-3" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 013 3L7 19l-4 1 1-4L16.5 3.5z"/></svg>
                        </button>
                        <button title="删除" onClick={e => onHeroImgDel(e, im.id)} className={`w-[22px] h-[22px] rounded-md grid place-items-center transition ${isConfirmDel ? 'bg-[var(--danger)] text-white' : 'text-white/85 hover:text-white hover:bg-[#FF3B30]/80'}`}>
                          <svg className="w-3 h-3" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
                        </button>
                      </div>
                    </div>
                    {/* 删除二次确认小弹窗（卡片上方锚定，点面板其他区域关闭） */}
                    {isConfirmDel && (
                      <div
                        className="absolute bottom-[calc(100%+8px)] left-1/2 -translate-x-1/2 z-30 popover-enter"
                        style={{ background: 'var(--surface-card)', borderRadius: 10, padding: '8px 10px 9px', boxShadow: '0 6px 24px rgba(0,0,0,0.18)', width: 'max-content' }}
                        onMouseDown={e => e.stopPropagation()}
                        onClick={e => e.stopPropagation()}
                      >
                        <div className="text-[11px] font-semibold text-ink-600 whitespace-nowrap">删除这张背景图？</div>
                        <div className="flex gap-1.5 mt-2">
                          <button onClick={() => setConfirmDelId(null)} className="h-[22px] px-2.5 rounded-md text-[11px] font-semibold transition hover:brightness-95" style={{ background: 'rgba(120,120,128,0.12)', color: 'var(--ink-600, #3a3a3c)' }}>取消</button>
                          <button onClick={confirmHeroImgDel} className="h-[22px] px-2.5 rounded-md text-[11px] font-semibold text-white transition hover:brightness-110" style={{ background: 'var(--danger)' }}>删除</button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
              {/* 添加条 */}
              {heroImgs.length < HERO_IMG_MAX && (
                <button
                  onClick={() => pickHeroImage()}
                  className="relative rounded-lg border border-dashed border-[rgba(120,120,128,0.35)] bg-[rgba(120,120,128,0.04)] h-[40px] flex flex-row items-center justify-center gap-1.5 transition hover:border-[rgba(var(--s-rgb),0.55)] hover:bg-[rgba(var(--s-rgb),0.05)] active:scale-[0.99]"
                >
                  <svg className="w-3.5 h-3.5 text-ink-300" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" viewBox="0 0 24 24"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
                  <span className="text-[11px] font-medium text-ink-400">添加图片</span>
                </button>
              )}
            </div>
            {heroImgs.length === 0 && (
              <div className="text-[11px] text-ink-300 mt-1.5">最多 {HERO_IMG_MAX} 张轮播</div>
            )}

            {/* 轮播设置（≥2 张时显示） */}
            {heroImgs.length > 1 && (
              <div className="mt-3 pt-3" style={{ borderTop: '1px solid rgba(60,60,67,0.1)' }}>
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold text-ink-400 uppercase tracking-wide">轮播</span>
                  <div className="tab-group compact">
                    {HERO_INTERVALS.map(([label, v]) => (
                      <button key={v} className={heroBg.interval === v ? 'active' : ''} onClick={() => setHeroBg(prev => ({ ...prev, interval: v }))}>{label}</button>
                    ))}
                  </div>
                </div>
                <label className="flex items-center gap-2 mt-2.5 cursor-pointer select-none">
                  <input type="checkbox" className="cb-square" checked={heroBg.shuffle} onChange={e => setHeroBg(prev => ({ ...prev, shuffle: e.target.checked }))} />
                  <span className="text-[12px] text-ink-600">随机顺序切换</span>
                </label>
              </div>
            )}
          </div>
        )}
        </div>

        {/* ========== 时间层：今日聚焦 / 本周目标 / 即将到来（3 等分，md 起 3 列） ==========
             窄屏：auto-rows-auto —— 每张卡按各自内容自适应高度（不再被 auto-rows-fr 拉齐到最高卡）；
             md 起恢复 auto-rows-fr 三卡等高，配合 flex-1 撑满剩余空间；
             高度下限按「卡片头 + 进度条 + 3 条事项」校准，少于 3 条也要能一屏看完 */}
        <div className="grid grid-cols-1 md:grid-cols-3 auto-rows-auto md:auto-rows-fr gap-4 md:flex-1 md:min-h-[clamp(252px,31vh,300px)]">

          {/* ---- 今日聚焦：当日全部事项（按时间排序，可滚动勾选）；右侧切前一天/后一天 ---- */}
          <div className="glass-card p-4 flex flex-col min-h-0 overflow-hidden">
            <CardHead
              title="今日聚焦"
              sub={viewDayLabel}
              extra={dayFestivals.length > 0 ? (
                /* 节日是「展示性信息」而非可勾选事项：收进卡片头（与日期同属元信息区），
                   不占列表行、不参与进度统计、不挤掉空态，且当天过节时依然一眼可见 */
                <span
                  className="text-[10px] font-bold rounded-full flex-shrink-0"
                  style={{ color: 'var(--danger)', background: 'rgba(255,59,48,0.10)', padding: '1px 6px' }}
                  title={`当天是${dayFestivals.join('、')}`}
                >{dayFestivals.join(' · ')}</span>
              ) : null}
              onClick={() => onNav?.('plan')}
              action={(
                <div className="flex items-center gap-0.5">
                  <button
                    onClick={() => setDayOffset(o => o - 1)}
                    className="hp-more w-[24px] h-[24px] rounded-[7px] grid place-items-center flex-shrink-0 transition active:scale-90"
                    style={{ color: 'var(--s-main)', background: 'rgba(var(--s-rgb),0.06)', '--hc': 'var(--s-main)' }}
                    title="前一天"
                  >
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><polyline points="15 18 9 12 15 6"/></svg>
                  </button>
                  {dayOffset !== 0 && (
                    <button
                      onClick={() => setDayOffset(0)}
                      className="hp-more px-1.5 h-[24px] rounded-[7px] grid place-items-center flex-shrink-0 transition active:scale-90 text-[10px] font-bold"
                      style={{ color: 'var(--s-main)', background: 'rgba(var(--s-rgb),0.1)', '--hc': 'var(--s-main)' }}
                      title="回到今天"
                    >
                      今天
                    </button>
                  )}
                  <button
                    onClick={() => setDayOffset(o => o + 1)}
                    className="hp-more w-[24px] h-[24px] rounded-[7px] grid place-items-center flex-shrink-0 transition active:scale-90"
                    style={{ color: 'var(--s-main)', background: 'rgba(var(--s-rgb),0.06)', '--hc': 'var(--s-main)' }}
                    title="后一天"
                  >
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><polyline points="9 18 15 12 9 6"/></svg>
                  </button>
                  <button
                    onClick={() => onNewSchedule?.({ date: viewDayStr })}
                    className="hp-more w-[26px] h-[26px] rounded-lg grid place-items-center flex-shrink-0 transition active:scale-95 ml-0.5"
                    style={{ color: 'var(--s-main)', background: 'rgba(var(--s-rgb),0.06)', '--hc': 'var(--s-main)' }}
                    title={dayOffset === 0 ? '新建今日事项' : '新建当日事项'}
                  >
                    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round"><path d="M12 5v14M5 12h14"/></svg>
                  </button>
                </div>
              )}
            />
            <div className="flex flex-col gap-2 min-h-0 flex-1">
              <div className="flex items-baseline justify-between mb-0.5">
                <span className="text-[11px] text-ink-400">{dayOffset === 0 ? '今日进度' : '当日进度'}</span>
                <span className="text-[12px] font-bold text-ink-800 tabular-nums">{dayDone}/{dayItems.length}</span>
              </div>
              <Bar value={dayPct} />
              <div className="overflow-y-auto overflow-x-hidden nice-scroll pr-0.5 flex flex-col justify-start gap-1 mt-1 flex-1 min-h-0 max-h-[42vh] md:max-h-none">
                {daySorted.map(s => renderSchedRow(s, s.start_time ? String(s.start_time).slice(0, 5) : '全天'))}
                {daySorted.length === 0 && (
                  <div className="text-[12.5px] text-ink-400 text-center py-3">{dayOffset === 0 ? '今天还没有安排' : '这天还没有安排'}</div>
                )}
              </div>
            </div>
          </div>

          {/* ---- 本周目标（标题右侧显示本周日期区间 + 周切换按钮，查看 → 周月目标页） ---- */}
          <div className="glass-card p-4 flex flex-col min-h-0 overflow-hidden">
            <CardHead
              title="本周目标"
              sub={`${+viewWeekStartStr.slice(5, 7)}.${+viewWeekStartStr.slice(8, 10)}-${+viewWeekEndStr.slice(5, 7)}.${+viewWeekEndStr.slice(8, 10)}`}
              onClick={() => onNav?.('calendar')}
              action={(
                <div className="flex items-center gap-0.5">
                  <button
                    onClick={() => setWeekOffset(o => o - 1)}
                    className="hp-more w-[24px] h-[24px] rounded-[7px] grid place-items-center flex-shrink-0 transition active:scale-90"
                    style={{ color: 'var(--s-main)', background: 'rgba(var(--s-rgb),0.06)', '--hc': 'var(--s-main)' }}
                    title="上一周"
                  >
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><polyline points="15 18 9 12 15 6"/></svg>
                  </button>
                  {weekOffset !== 0 && (
                    <button
                      onClick={() => setWeekOffset(0)}
                      className="hp-more px-1.5 h-[24px] rounded-[7px] grid place-items-center flex-shrink-0 transition active:scale-90 text-[10px] font-bold"
                      style={{ color: 'var(--s-main)', background: 'rgba(var(--s-rgb),0.1)', '--hc': 'var(--s-main)' }}
                      title="回到本周"
                    >
                      本周
                    </button>
                  )}
                  <button
                    onClick={() => setWeekOffset(o => o + 1)}
                    className="hp-more w-[24px] h-[24px] rounded-[7px] grid place-items-center flex-shrink-0 transition active:scale-90"
                    style={{ color: 'var(--s-main)', background: 'rgba(var(--s-rgb),0.06)', '--hc': 'var(--s-main)' }}
                    title="下一周"
                  >
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><polyline points="9 18 15 12 9 6"/></svg>
                  </button>
                  <button
                    onClick={() => onNewSchedule?.({ date: todayStr, is_goal: 1 })}
                    className="hp-more w-[26px] h-[26px] rounded-lg grid place-items-center flex-shrink-0 transition active:scale-95 ml-0.5"
                    style={{ color: 'var(--s-main)', background: 'rgba(var(--s-rgb),0.06)', '--hc': 'var(--s-main)' }}
                    title="新建本周目标（快捷键 G）"
                  >
                    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round"><path d="M12 5v14M5 12h14"/></svg>
                  </button>
                </div>
              )}
            />
            <div className="flex flex-col gap-2 min-h-0 flex-1">
              <div className="flex items-baseline justify-between mb-0.5">
                <span className="text-[11px] text-ink-400">本周进度</span>
                <span className="text-[12px] font-bold text-ink-800 tabular-nums">
                  {weekKeyDone}{weekKeyFailed > 0 && <span className="text-[var(--danger)]">·{weekKeyFailed}</span>}/{weekKeys.length}
                </span>
              </div>
              <Bar value={pct(weekKeyDone, weekKeys.length)} />
              <div className="overflow-y-auto overflow-x-hidden nice-scroll pr-0.5 flex flex-col justify-start gap-1.5 mt-1 flex-1 min-h-0 max-h-[42vh] md:max-h-none">
                {weekKeys.map(s => renderSchedRow(s, String(s.date).slice(5).replace('-', '/')))}
                {weekKeys.length === 0 && (
                  <div className="text-[12.5px] text-ink-400 text-center py-3">本周暂无目标，点右上角 + 新建</div>
                )}
              </div>
            </div>
          </div>

          {/* ---- 即将到来：今日之后的事项（日程 + 生日 + 节日）滚动查看，查看 → 周月目标页 ---- */}
          <div className="glass-card p-4 flex flex-col min-h-0 overflow-hidden">
            <CardHead title="即将到来" sub="今日之后" onClick={() => onNav?.('calendar')} />
            <div className="overflow-y-auto overflow-x-hidden nice-scroll pr-0.5 flex flex-col justify-start gap-1 flex-1 min-h-0 max-h-[42vh] md:max-h-none">
              {followUpList.map(u => {
                const weekday = '日一二三四五六'[new Date(`${u.date}T00:00:00`).getDay()];
                const schedMod = u.category != null ? catToModule(Number(u.category)) : null;
                const meta = u.type === 'birthday'
                  ? { bg: 'rgba(var(--m-life-rgb),0.1)', fg: 'var(--m-life)', tag: u.isLunar ? '农历生日' : '生日' }
                  : u.type === 'festival'
                    ? { bg: 'rgba(255,59,48,0.08)', fg: '#FF3B30', tag: '节日' }
                    : schedMod
                      ? { bg: schedMod.soft, fg: schedMod.color, tag: schedMod.label }
                      : { bg: 'rgba(120,120,128,0.08)', fg: '#8e8e93', tag: '日程' };
                return (
                  <button
                    key={u.key}
                    onClick={() => u.type === 'birthday' ? onNav?.('annual', 'life') : (u.type === 'festival' || !onEditSchedule || !u.s) ? onNav?.('calendar') : onEditSchedule(u.s)}
                    title={u.type === 'sched' ? '编辑事项' : undefined}
                    className="flex items-center gap-2.5 text-left rounded-[12px] px-2 py-1.5 transition hover:bg-[rgba(120,120,128,0.06)] flex-shrink-0 w-full"
                  >
                    <span className="w-[32px] h-[32px] rounded-[9px] grid place-items-center flex-shrink-0" style={{ background: meta.bg, color: meta.fg }}>
                      {u.type === 'birthday' ? (
                        /* 生日蛋糕：3 层蛋糕 + 蜡烛火焰，stroke 风格与分类图标一致 */
                        <svg className="w-[19px] h-[19px]" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24">
                          <path d="M4 17h16v4a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-4z"/>
                          <path d="M6 13h12v4H6z"/>
                          <path d="M8 9h8v4H8z"/>
                          <path d="M12 3v3"/>
                          <path d="M12 2a1 1 0 0 1 1 1c0 1-1 1.5-1 2.5"/>
                          <path d="M6 13v-0.5M9 13v-0.5M12 13v-0.5M15 13v-0.5M18 13v-0.5"/>
                          <path d="M4 17v-0.5M8 17v-0.5M12 17v-0.5M16 17v-0.5M20 17v-0.5"/>
                        </svg>
                      ) : u.type === 'festival' ? (
                        /* 节日日历：完整闭合圆角轮廓 + 主体内实心星标
                           （Lucide calendar 系标准形：闭合几何形在小尺寸下比断裂轮廓干净，
                             星标居中填充，与分隔线上下留白均衡） */
                        <svg className="w-[19px] h-[19px]" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24">
                          {/* 顶部挂耳 */}
                          <path d="M8 2v4M16 2v4"/>
                          {/* 日历主体：完整圆角矩形 */}
                          <rect x="3" y="4" width="18" height="18" rx="2.5"/>
                          {/* 中间分隔线 */}
                          <path d="M3 9.5h18"/>
                          {/* 星标：主体内部居中，实心填充 */}
                          <path d="M12 11.8 L13.29 14.32 L16.09 14.77 L14.09 16.78 L14.53 19.58 L12 18.3 L9.47 19.58 L9.91 16.78 L7.91 14.77 L10.71 14.32 Z" fill="currentColor" stroke="none"/>
                        </svg>
                      ) : u.s?.is_goal ? (
                        /* 目标事项：同心圆靶心图标 */
                        <svg className="w-[19px] h-[19px]" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24">
                          <circle cx="12" cy="12" r="8.5"/>
                          <circle cx="12" cy="12" r="5"/>
                          <circle cx="12" cy="12" r="1.5" fill="currentColor" stroke="none"/>
                        </svg>
                      ) : schedMod ? (
                        <CategoryIcon catKey={schedMod.key} className="w-[19px] h-[19px]" />
                      ) : (
                        <svg className="w-[19px] h-[19px]" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24"><rect width="18" height="18" x="3" y="4" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/></svg>
                      )}
                    </span>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-1">
                        <span className="text-[14px] text-ink-800 truncate">{u.title}</span>
                        <PTag p={u.priority} />
                      </div>
                      <div className="text-[12px] text-ink-400 tabular-nums">{`${String(u.date).slice(5).replace('-', '.')} ${weekday} · ${meta.tag}`}</div>
                    </div>
                    <span className="text-[12px] font-bold tabular-nums flex-shrink-0" style={{ color: meta.fg }}>{u.daysLeft === 0 ? '今天' : `${u.daysLeft}天后`}</span>
                  </button>
                );
              })}
              {followUpList.length === 0 && (
                <div className="text-[12.5px] text-ink-400 text-center py-3">近期暂无安排</div>
              )}
            </div>
          </div>
        </div>

        {/* ========== 成长层：精力 / 知力 / 能力 / 工作（第一行 4 卡），关系（第二行通栏）
            工作模式下整块隐藏（html.work-mode .home-growth），数据不删、切回即恢复 ========== */}
        <div className="home-growth grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 md:grid-rows-[1fr_auto] md:min-h-[clamp(170px,26vh,248px)] md:shrink-0">

          {/* ---- 精力：周打卡矩阵（标题精简两字，行尾显示本周打卡次数） ---- */}
          <div className="glass-card p-4 flex flex-col">
            <CardHead
              moduleKey="energy"
              title="精力"
              sub="本周打卡"
              onClick={() => onNav?.('annual', 'energy')}
              action={(
                <button
                  type="button"
                  onClick={() => setHabitStatsOpen(true)}
                  className="hp-more w-[26px] h-[26px] rounded-lg grid place-items-center flex-shrink-0 transition active:scale-95"
                  style={{ color: 'var(--m-energy)', background: 'rgba(var(--m-energy-rgb),0.08)', '--hc': 'var(--m-energy)' }}
                  title="打卡数据"
                >
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M5 20V11M12 20V5M19 20v-6" /></svg>
                </button>
              )}
            />
            {habitRows.length > 0 ? (
              <>
                <div className="hp-hb">
                  {habitRows.map(h => {
                    const set = new Set(h.allDates || []);
                    Object.entries(habitTweaks[h.id] || {}).forEach(([d, v]) => v ? set.add(d) : set.delete(d));
                    const cnt = weekDates.filter(d => set.has(d)).length;
                    return (
                      <div key={h.id} className="hp-hrow">
                        <span className="hp-hname" title={h.label}>{String(h.label || '').split('·')[0].trim().slice(0, 2) || '习惯'}</span>
                        <div className="hp-hcells">
                          {weekDates.map(d => {
                            const isTdy = d === todayStr;
                            const isFut = d > todayStr;
                            const ok = set.has(d);
                            const miss = missData[h.id]?.[d];
                            return (
                              <button
                                key={d}
                                onClick={() => !isFut && toggleHabitCell(h, d, ok)}
                                disabled={isFut}
                                onContextMenu={e => {
                                  if (isFut) return;
                                  e.preventDefault();
                                  e.stopPropagation();
                                  openMissPanel(h, d, e.clientX, e.clientY);
                                }}
                                {...lp.bind(pos => { if (!isFut) openMissPanel(h, d, pos.clientX, pos.clientY); })}
                                title={
                                  isFut ? '未来日期'
                                    : miss ? `未完成：${miss.reasons.join('、') || '未写原因'}（右键修改）`
                                    : ok ? '取消打卡（右键标记未完成）'
                                    : '打卡（右键标记未完成）'
                                }
                                className={`hp-hcell hp-hcell-btn${ok ? ' ok' : ''}${miss && !ok ? ' missed' : ''}${isFut ? ' fut' : ''}${isTdy ? ' tdy' : ''}`}
                              >
                                {parseInt(d.slice(8), 10)}
                              </button>
                            );
                          })}
                        </div>
                        <button
                          type="button"
                          onClick={e => openMissInsight(h, e.clientX, e.clientY)}
                          title="查看近 30 天未完成原因"
                          className="text-[10px] font-bold tabular-nums flex-shrink-0 w-[20px] text-right hover:underline"
                          style={{ color: cnt >= 7 ? 'var(--m-energy)' : 'var(--text-muted)' }}
                        >{cnt}/7</button>
                      </div>
                    );
                  })}
                </div>
              </>
            ) : energyErr ? (
              <CardDataState mode="failed" onRetry={refreshEnergy} emptyTitle="" emptySub="" />
            ) : energyLoading ? (
              <CardDataState mode="pending" />
            ) : (
              <div className="flex-1 flex flex-col items-center justify-center gap-1.5 py-4">
                <span className="text-[12.5px] font-medium text-ink-400">还没有精力类习惯</span>
                <span className="text-[11px] text-ink-300">去习惯面板创建睡眠、运动等打卡</span>
              </div>
            )}

            <HabitStatsModal
              open={habitStatsOpen}
              onClose={() => setHabitStatsOpen(false)}
              growthType="energy"
              title="精力 · 打卡数据"
            />
          </div>

          {/* ===== 习惯未完成原因：右键/长按格子录入；行尾 x/7 看近 30 天归因 ===== */}
          {missPanel && missPanelPos && (
            <>
              <div
                className="fixed inset-0 z-[70]"
                onPointerDown={() => setMissPanel(null)}
                onContextMenu={e => { e.preventDefault(); setMissPanel(null); }}
              />
              <div
                className="fixed z-[71] rounded-xl p-3"
                style={{
                  left: missPanelPos.left,
                  top: missPanelPos.top,
                  width: 264,
                  background: 'var(--surface-card)',
                  border: '1px solid rgba(0,0,0,0.06)',
                  boxShadow: '0 12px 32px rgba(0,0,0,0.18), 0 2px 8px rgba(0,0,0,0.08)',
                }}
                onPointerDown={e => e.stopPropagation()}
              >
                <div className="flex items-start justify-between gap-2 mb-2">
                  <div className="min-w-0">
                    <div className="text-[13px] font-semibold text-ink-800 truncate">{missHabitLabel}</div>
                    <div className="text-[11px] text-[var(--text-muted)]">
                      {missPanel.insight ? '近 30 天归因' : `${missDayLabel} · 未完成`}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setMissPanel(null)}
                    className="w-5 h-5 grid place-items-center rounded-md text-[var(--text-muted)] hover:bg-black/5 flex-shrink-0"
                    title="关闭"
                  >
                    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round"><path d="M18 6 6 18M6 6l12 12" /></svg>
                  </button>
                </div>

                {missPanel.insight ? (
                  missInsight?.loading ? (
                    <div className="py-6 text-center text-[12px] text-[var(--text-muted)]">统计中…</div>
                  ) : missInsight?.error ? (
                    <div className="py-6 text-center text-[12px] text-[var(--text-muted)]">统计失败，稍后再试</div>
                  ) : !missInsight?.records?.length ? (
                    <div className="py-4 text-center text-[12px] text-[var(--text-muted)] leading-relaxed">
                      近 30 天没有未完成记录<br />
                      <span className="text-[11px]">右键或长按格子可记下原因</span>
                    </div>
                  ) : (
                    <>
                      <div className="text-[11.5px] text-[var(--text-muted)] mb-2">共 {missInsight.records.length} 次未完成 · 按原因排序</div>
                      <div className="flex flex-col gap-1.5">
                        {missRank.slice(0, 5).map(({ reason, count }) => (
                          <div key={reason} className="flex items-center gap-2">
                            <span className="text-[11.5px] w-[70px] truncate text-ink-700" title={reason}>{reason}</span>
                            <span className="flex-1 h-[6px] rounded-full overflow-hidden" style={{ background: 'rgba(120,120,128,0.1)' }}>
                              <span
                                className="block h-full rounded-full"
                                style={{ width: `${Math.max(6, Math.round((count / missRankTop) * 100))}%`, background: 'var(--warning)' }}
                              />
                            </span>
                            <span className="text-[10.5px] tabular-nums text-[var(--text-muted)] w-[16px] text-right">{count}</span>
                          </div>
                        ))}
                      </div>
                      <div className="mt-3 mb-1 text-[11px] text-[var(--text-muted)]">最近未完成（点击补记原因）</div>
                      <div className="flex flex-col">
                        {missInsight.records.slice(0, 4).map(r => (
                          <button
                            key={r.date}
                            type="button"
                            onClick={e => openMissPanel(missHabit, r.date, e.clientX, e.clientY)}
                            className="text-left text-[11.5px] py-[3px] truncate text-ink-600 hover:text-[var(--warning)]"
                            title="点击补记/修改原因"
                          >
                            {r.date.slice(5).replace('-', '/')} · {r.reasons.join('、') || '未写原因'}
                          </button>
                        ))}
                      </div>
                    </>
                  )
                ) : (
                  <>
                    <div className="flex flex-wrap gap-1.5">
                      {missChips.map(t => {
                        const on = missPick.includes(t);
                        return (
                          <button
                            key={t}
                            type="button"
                            onClick={() => setMissPick(on ? missPick.filter(x => x !== t) : [...missPick, t])}
                            className="px-2 py-[3px] rounded-full text-[12px] transition-colors"
                            style={on
                              ? { background: 'rgba(255,149,0,0.16)', color: '#a85a00', border: '1px solid rgba(255,149,0,0.5)' }
                              : { background: 'rgba(120,120,128,0.07)', color: 'var(--text-2)', border: '1px solid transparent' }}
                          >{t}</button>
                        );
                      })}
                      {missCustomOpen ? (
                        <input
                          autoFocus
                          value={missCustom}
                          onChange={e => setMissCustom(e.target.value)}
                          onKeyDown={e => {
                            if (e.nativeEvent?.isComposing) return;
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              const t = missCustom.trim();
                              if (!t) return;
                              appendCustomMissPreset(missHabit.id, t);
                              setMissCustoms(readCustomMissPresets(missHabit.id));
                              setMissPick(prev => (prev.includes(t) ? prev : [...prev, t]));
                              setMissCustom('');
                              setMissCustomOpen(false);
                            }
                            if (e.key === 'Escape') { setMissCustomOpen(false); setMissCustom(''); }
                          }}
                          placeholder="输入原因，回车添加"
                          className="w-[118px] px-2 py-[3px] rounded-full text-[12px] outline-none"
                          style={{ border: '1px solid rgba(255,149,0,0.5)', color: 'var(--text-1)' }}
                        />
                      ) : (
                        <button
                          type="button"
                          onClick={() => setMissCustomOpen(true)}
                          className="px-2 py-[3px] rounded-full text-[12px] text-[var(--text-muted)] hover:bg-black/5"
                          style={{ border: '1px dashed rgba(120,120,128,0.32)' }}
                        >+ 其他</button>
                      )}
                    </div>
                    <input
                      value={missNote}
                      onChange={e => setMissNote(e.target.value)}
                      placeholder="补充说明（可选）"
                      className="mt-2 w-full rounded-lg px-2 py-1.5 text-[12px] outline-none"
                      style={{ border: '1px solid rgba(120,120,128,0.2)', color: 'var(--text-1)' }}
                    />
                    <div className="mt-2.5 flex items-center justify-between gap-2">
                      {missExisting ? (
                        <button
                          type="button"
                          onClick={() => saveMiss(false)}
                          disabled={missBusy}
                          className="text-[11.5px] px-2 py-1 rounded-md text-[var(--text-muted)] hover:bg-black/5 disabled:opacity-50"
                        >取消标记</button>
                      ) : (
                        <span className="text-[10.5px] text-[var(--text-muted)] leading-tight">选原因即标记为未完成</span>
                      )}
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setMissPanel(null)}
                          className="text-[11.5px] px-2.5 py-1 rounded-md text-[var(--text-muted)] hover:bg-black/5"
                        >取消</button>
                        <button
                          type="button"
                          onClick={() => saveMiss(true)}
                          disabled={missBusy}
                          className="text-[11.5px] px-2.5 py-1 rounded-md font-medium text-white disabled:opacity-60"
                          style={{ background: 'var(--warning)' }}
                        >保存</button>
                      </div>
                    </div>
                  </>
                )}
              </div>
            </>
          )}

          {/* ---- 知力：在读（主推书带封面） ---- */}
          <div className="glass-card p-4 flex flex-col">
            <CardHead
              moduleKey="cognition"
              title="知力"
              sub={reading.length > 0 ? `在读 ${reading.length} 本` : `已读 ${booksDone} 本`}
              onClick={() => onNav?.('annual', 'cognition')}
              action={reading[0]?.ebookUrl ? (
                <a
                  href={reading[0].ebookUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="hp-more w-[26px] h-[26px] rounded-lg grid place-items-center flex-shrink-0 transition active:scale-95"
                  style={{ color: 'var(--m-cognition)', background: 'rgba(var(--m-cognition-rgb),0.08)', '--hc': 'var(--m-cognition)' }}
                  title={`微信读书继续读 ·《${reading[0].t}》`}
                >
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z"/><path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z"/></svg>
                </a>
              ) : null}
            />
            <div className="flex-1 flex flex-col justify-start min-h-0">
              {reading.length > 0 && (
                <div
                  onClick={() => onEditBook?.(reading[0])}
                  title="编辑书籍"
                  className="rounded-xl p-2.5 bg-white  border border-ink-100  cursor-pointer transition hover:border-[rgba(var(--m-cognition-rgb),0.45)]"
                >
                  <div className="flex gap-3">
                    {reading[0].coverUrl ? (
                      <img
                        src={reading[0].coverUrl} alt=""
                        className="w-[46px] h-[64px] rounded-lg object-cover flex-shrink-0 border border-[rgba(0,0,0,0.08)]"
                        style={{ boxShadow: '0 1px 2px rgba(0,0,0,0.10), 0 3px 8px rgba(0,0,0,0.09)' }}
                        onError={e => { e.currentTarget.style.visibility = 'hidden'; }}
                      />
                    ) : (
                      <span className="w-[46px] h-[64px] rounded-lg flex-shrink-0 grid place-items-center text-[16px] font-bold" style={{ background: 'rgba(var(--m-cognition-rgb),0.12)', color: 'var(--m-cognition)' }}>{String(reading[0].t || '书')[0]}</span>
                    )}
                    <div className="flex-1 min-w-0 flex flex-col">
                      <div className="flex items-baseline justify-between gap-2 mb-1">
                        <span className="text-[14px] text-ink-800 truncate">《{reading[0].t}》</span>
                        <span className="text-[12px] font-semibold tabular-nums flex-shrink-0" style={{ color: 'var(--m-cognition)' }}>{reading[0].pct || 0}%</span>
                      </div>
                      <div className="text-[12px] text-ink-400 truncate">{reading[0].author || '佚名'} · {reading[0].cat || '未分类'}</div>
                      <div className="mt-auto pt-1.5"><Bar value={reading[0].pct || 0} color="var(--m-cognition)" /></div>
                    </div>
                  </div>
                  {reading.length > 1 && (
                    <div className="mt-2 pt-2 flex flex-col gap-1.5" style={{ borderTop: '1px dashed rgba(120,120,128,0.16)' }}>
                      {reading.slice(1, 4).map(b => (
                        <div key={b.id} onClick={() => onEditBook?.(b)} title="编辑书籍" className="flex items-center gap-2 cursor-pointer rounded-md px-1 -mx-1 py-0.5 transition hover:bg-[rgba(var(--m-cognition-rgb),0.06)]">
                          <span className="text-[14px] text-ink-600 truncate flex-1">{b.t}</span>
                          <div className="w-[54px] flex-shrink-0"><Bar value={b.pct || 0} color="var(--m-cognition)" h="4px" /></div>
                          <span className="text-[12px] text-ink-400 tabular-nums w-[30px] text-right">{b.pct || 0}%</span>
                        </div>
                      ))}
                      {reading.length > 4 && <div className="text-[10.5px] text-ink-300">等 {reading.length - 4} 本在读…</div>}
                    </div>
                  )}
                </div>
              )}
              {reading.length === 0 && (
                <CardDataState
                  mode={books == null ? (kvFailed ? 'failed' : (kvSettled ? 'empty' : 'pending')) : 'empty'}
                  onRetry={retryCloudKV}
                  emptyTitle="当前没有在读的书"
                  emptySub={booksDone > 0 ? `今年已读完 ${booksDone} 本` : '去书架添加一本开始阅读'}
                />
              )}
            </div>
          </div>

          {/* ---- 能力 ---- */}
          <div className="glass-card p-4 flex flex-col">
            <CardHead moduleKey="ability" title="能力" sub="里程碑进度" onClick={() => onNav?.('annual', 'ability')} />
            <div className="flex-1 flex flex-col justify-evenly gap-2">
              {abilRows.map(a => (
                <div key={a.id}>
                  <div className="flex items-baseline justify-between gap-2 mb-1">
                    <span className="text-[14px] text-ink-800 truncate">{a.title}</span>
                    <span className="text-[12px] font-semibold tabular-nums flex-shrink-0" style={{ color: 'var(--m-ability)' }}>{a.avg}%</span>
                  </div>
                  <Bar value={a.avg} color="var(--m-ability)" />
                </div>
              ))}
              {abilRows.length === 0 && (
                <CardDataState
                  mode={abilities == null ? (kvFailed ? 'failed' : (kvSettled ? 'empty' : 'pending')) : 'empty'}
                  onRetry={retryCloudKV}
                  emptyTitle="还没有能力目标"
                  emptySub="去能力页添加第一个成长目标"
                />
              )}
            </div>
          </div>

          {/* ---- 工作 ---- */}
          <div className="glass-card p-4 flex flex-col">
            <CardHead moduleKey="work" title="工作" sub="目标进度" onClick={() => onNav?.('annual', 'work')} />
            <div className="flex-1 flex flex-col justify-start gap-2.5">
              {workRows.map(o => (
                <div key={o.id}>
                  <div className="flex items-baseline justify-between gap-2 mb-1">
                    <span className="flex items-center gap-1.5 min-w-0">
                      {o.label && (
                        <span className="text-[9px] font-bold px-1.5 py-[1px] rounded flex-shrink-0" style={{ background: 'rgba(var(--m-work-rgb),0.1)', color: 'var(--m-work)' }}>{o.label}</span>
                      )}
                      <span className="text-[14px] text-ink-800 truncate">{o.title}</span>
                    </span>
                    <span className="text-[12px] font-semibold tabular-nums flex-shrink-0" style={{ color: 'var(--m-work)' }}>{o.avg}%</span>
                  </div>
                  <Bar value={o.avg} color="var(--m-work)" />
                </div>
              ))}
              {workRows.length === 0 && (
                <CardDataState
                  mode={workGoals == null ? (kvFailed ? 'failed' : (kvSettled ? 'empty' : 'pending')) : 'empty'}
                  onRetry={retryCloudKV}
                  emptyTitle="暂无进行中的工作目标"
                  emptySub="去工作页建立你的 OKR"
                />
              )}
            </div>
          </div>

          {/* ---- 关系：第二行通栏；相处与心情各自带备注，头部有周期设置与打卡数据 ---- */}
          <RelationCard onNav={onNav} />
        </div>

        {/* ========== 快捷操作：计划 → 捕获 → 复盘（无边药丸，sticky 吸底与侧边栏底端对齐） ==========
            吸底渐隐须淡入当前画布色 --surface-canvas，才能与页面背景融为一体；
            切勿再写死旧页面渐变底色（如 #E8E8ED），否则会显出一块灰色方形。 */}
        <div
          className="grid grid-cols-1 sm:grid-cols-4 gap-3 md:sticky md:bottom-0 md:shrink-0 z-10"
          style={{ background: 'linear-gradient(180deg, rgba(247,248,250,0) 0%, var(--surface-canvas) 58%)', backdropFilter: 'blur(5px)', WebkitBackdropFilter: 'blur(5px)' }}
        >
          <button
            onClick={() => onNewSchedule?.()}
            className="flex items-center justify-center gap-2 px-4 py-2 rounded-full border border-ink-200/60 bg-white  transition hover:border-ink-300 hover:bg-ink-50 active:scale-[0.97] text-[13px] font-semibold text-ink-800"
          >
            <span className="w-6 h-6 rounded-full grid place-items-center flex-shrink-0" style={{ background: 'rgba(var(--s-rgb),0.1)' }}>
              <svg className="w-[13px] h-[13px]" style={{ color: 'var(--s-main)' }} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="18" rx="3"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/><line x1="12" y1="14" x2="12" y2="18"/><line x1="10" y1="16" x2="14" y2="16"/></svg>
            </span>
            事项
            <span className="text-[9px] font-bold leading-none px-1.5 py-[2px] rounded border border-ink-300 text-ink-400" title="键盘快捷键">S</span>
          </button>
          <button
            onClick={() => onNewSchedule?.({ is_goal: 1 })}
            className="flex items-center justify-center gap-2 px-4 py-2 rounded-full border border-ink-200/60 bg-white  transition hover:border-ink-300 hover:bg-ink-50 active:scale-[0.97] text-[13px] font-semibold text-ink-800"
          >
            <span className="w-6 h-6 rounded-full grid place-items-center flex-shrink-0" style={{ background: 'rgba(var(--s-rgb),0.1)' }}>
              <svg className="w-[13px] h-[13px]" style={{ color: 'var(--s-main)' }} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1.5" fill="currentColor" stroke="none"/></svg>
            </span>
            目标
            <span className="text-[9px] font-bold leading-none px-1.5 py-[2px] rounded border border-ink-300 text-ink-400" title="键盘快捷键">G</span>
          </button>
          <button
            onClick={() => onQuickCapture?.()}
            className="flex items-center justify-center gap-2 px-4 py-2 rounded-full border border-ink-200/60 bg-white  transition hover:border-ink-300 hover:bg-ink-50 active:scale-[0.97] text-[13px] font-semibold text-ink-800"
          >
            <span className="w-6 h-6 rounded-full grid place-items-center flex-shrink-0" style={{ background: 'rgba(var(--m-energy-rgb),0.1)' }}>
              <svg className="w-[13px] h-[13px]" style={{ color: 'var(--m-energy)' }} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24"><path d="M13 2L3 14h9l-1 8 10-12h-9l1-8z"/></svg>
            </span>
            记录
            <span className="text-[9px] font-bold leading-none px-1.5 py-[2px] rounded border border-ink-300 text-ink-400" title="键盘快捷键">N</span>
          </button>
          <button
            onClick={() => onOpenSummary?.()}
            className="flex items-center justify-center gap-2 px-4 py-2 rounded-full border border-ink-200/60 bg-white  transition hover:border-ink-300 hover:bg-ink-50 active:scale-[0.97] text-[13px] font-semibold text-ink-800"
          >
            <span className="w-6 h-6 rounded-full grid place-items-center flex-shrink-0" style={{ background: 'rgba(var(--m-cognition-rgb),0.1)' }}>
              <svg className="w-[13px] h-[13px]" style={{ color: 'var(--m-cognition)' }} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 013 3L7 19l-4 1 1-4L16.5 3.5z"/></svg>
            </span>
            总结
            <span className="text-[9px] font-bold leading-none px-1.5 py-[2px] rounded border border-ink-300 text-ink-400" title="键盘快捷键">D</span>
          </button>
        </div>
      </div>

      {/* Hero 背景图上传入口（仅添加；重新编辑已有图走卡片上的笔图标） */}
      <input ref={filePickRef} type="file" accept="image/*" className="hidden" onChange={handleHeroFilePick} />

      {/* Hero 图片裁剪弹窗（新上传裁剪 / 笔图标重新调整共用） */}
      <HeroCropModal
        open={!!cropSrc}
        source={cropSrc}
        ratio={HERO_ASPECT}
        initialCrop={cropCrop}
        outWidth={HERO_OUT_WIDTH}
        outMaxBytes={HERO_OUT_MAX_BYTES}
        onClose={() => { setCropSrc(null); setCropReplaceId(null); setCropCrop(null); }}
        onConfirm={handleCropConfirm}
      />

      {/* ===== 本周目标右键浮动菜单 + 删除确认 Modal（与周月目标 FocusPanel 同构） ===== */}
      {wkContextMenu && (
        <div
          className="hp-ctx-menu fixed z-[var(--z-popover)] select-none"
          style={{
            left: Math.min(wkContextMenu.x, window.innerWidth - 172),
            top: Math.min(wkContextMenu.y, window.innerHeight - 268),
            minWidth: 156,
            background: 'var(--surface-card)',
            borderRadius: '12px',
            boxShadow: '0 8px 30px rgba(0,0,0,0.15), 0 2px 8px rgba(0,0,0,0.08)',
            border: '1px solid rgba(0,0,0,0.06)',
            padding: '4px',
          }}
          onContextMenu={(e) => e.preventDefault()}
        >
          <button
            type="button"
            onClick={() => { markFailedWeekKey(wkContextMenu.task); setWkContextMenu(null); }}
            className="w-full text-left px-3 py-2 rounded-[8px] text-[13px] font-medium transition-colors hover:bg-[rgba(120,120,128,0.08)] flex items-center gap-2"
            style={{ color: wkContextMenu.task.is_failed ? 'var(--s-main)' : 'var(--warning)' }}
          >
            <svg className="w-[15px] h-[15px] flex-shrink-0" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24">
              {wkContextMenu.task.is_failed
                ? <path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
                : <path d="M18 6 6 18M6 6l12 12" />}
            </svg>
            {wkContextMenu.task.is_failed ? '取消未完成' : '标记未完成'}
          </button>
          {/* 只给今日聚焦（非目标）的单次事项：重复事项改期会把整个序列锚点挪走 */}
          {!wkContextMenu.task.is_goal && (wkContextMenu.task.repeat_rule || 'none') === 'none' && !wkContextMenu.task._repeat_occurrence && (
            <button
              type="button"
              onClick={() => { moveTaskToTomorrow(wkContextMenu.task); setWkContextMenu(null); }}
              className="w-full text-left px-3 py-2 rounded-[8px] text-[13px] font-medium transition-colors hover:bg-[rgba(120,120,128,0.08)] flex items-center gap-2"
              style={{ color: 'var(--text-1)' }}
            >
              <svg className="w-[15px] h-[15px] flex-shrink-0" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24">
                <path d="M5 12h14M13 5l7 7-7 7" />
              </svg>
              移到明天
            </button>
          )}
          {!wkContextMenu.task.is_goal && (
            <button
              type="button"
              onClick={() => { continueTomorrow(wkContextMenu.task); setWkContextMenu(null); }}
              className="w-full text-left px-3 py-2 rounded-[8px] text-[13px] font-medium transition-colors hover:bg-[rgba(120,120,128,0.08)] flex items-center gap-2"
              style={{ color: 'var(--text-1)' }}
            >
              <svg className="w-[15px] h-[15px] flex-shrink-0" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24">
                <rect x="9" y="9" width="11" height="11" rx="2.5" />
                <path d="M5 15V5.5A2.5 2.5 0 0 1 7.5 3H17" />
              </svg>
              明天继续
            </button>
          )}
          <button
            type="button"
            onClick={() => { convertToTask(wkContextMenu.task); setWkContextMenu(null); }}
            className="w-full text-left px-3 py-2 rounded-[8px] text-[13px] font-medium transition-colors hover:bg-[rgba(120,120,128,0.08)] flex items-center gap-2"
            style={{ color: 'var(--text-1)' }}
          >
            <svg className="w-[15px] h-[15px] flex-shrink-0" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24">
              <path d="M9 11l3 3L22 4" />
              <path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11" />
            </svg>
            转为事项
          </button>
          <button
            type="button"
            onClick={() => { moveToInbox(wkContextMenu.task); setWkContextMenu(null); }}
            className="w-full text-left px-3 py-2 rounded-[8px] text-[13px] font-medium transition-colors hover:bg-[rgba(120,120,128,0.08)] flex items-center gap-2"
            style={{ color: 'var(--text-1)' }}
          >
            {/* 与侧边栏「小记」导航同一图标，避免同一功能出现两种图形 */}
            <svg className="w-[15px] h-[15px] flex-shrink-0" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24">
              <path d="M12 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
              <path d="M18.375 2.625a2.121 2.121 0 1 1 3 3l-9.013 9.014a2 2 0 0 1-.853.505l-2.873.84a.5.5 0 0 1-.62-.62l.84-2.873a2 2 0 0 1 .506-.852z" />
            </svg>
            移入小记
          </button>
          <button
            type="button"
            onClick={() => { setWkConfirmDelete({ task: wkContextMenu.task }); setWkContextMenu(null); }}
            className="w-full text-left px-3 py-2 rounded-[8px] text-[13px] font-medium transition-colors hover:bg-[rgba(255,59,48,0.08)] flex items-center gap-2"
            style={{ color: 'var(--danger)' }}
          >
            <svg className="w-[15px] h-[15px] flex-shrink-0" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24">
              <path d="M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
            </svg>
            删除
          </button>
        </div>
      )}

      {/* 删除确认 Modal（iOS 风格，与 FocusPanel 一致） */}
      <Modal
        open={!!wkConfirmDelete}
        onClose={() => setWkConfirmDelete(null)}
        title="删除确认"
        maxWidth={420}
        footer={
          <>
            <button
              onClick={() => setWkConfirmDelete(null)}
              className="px-3.5 py-1.5 rounded-lg text-[13px] font-medium text-ink-600 bg-ink-100 hover:bg-ink-100/70 transition-colors"
            >
              取消
            </button>
            <button
              onClick={() => { deleteWeekKey(wkConfirmDelete.task); setWkConfirmDelete(null); }}
              className="px-3.5 py-1.5 rounded-lg text-[13px] font-semibold text-white bg-[var(--danger)] hover:brightness-105 active:scale-[0.98] transition-all"
            >
              确认删除
            </button>
          </>
        }
      >
        {wkConfirmDelete && (
          <div className="text-[13px] leading-relaxed">
            <div className="text-ink-600">删除后移入回收站，可恢复，确定删除这条目标事项吗？</div>
            <div className="mt-2 font-semibold text-ink-900 break-words">{wkConfirmDelete.task.title}</div>
          </div>
        )}
      </Modal>
    </div>
  );
}
