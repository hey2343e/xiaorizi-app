/**
 * 花期切换动画「散开飘落」—— 设计定稿 2026-12-22，规范见 docs/02 §11.4。
 *
 * 由设计负责人提供。数值就是设计，请不要改动、重写或「优化」；要调整先问设计负责人。
 * 不依赖任何框架。用法见同目录 README.md。
 */

export interface FlowerSheets {
  /** 进入花期用的图集 flowers-pink.webp 的地址 */
  pink: string;
  /** 回到普通日历用的图集 flowers-yellow.webp 的地址 */
  yellow: string;
}

export interface FlowerTransitionOptions {
  /** true = 进入花期（粉花），false = 回到普通日历（黄花） */
  toFlower: boolean;
  /** 要「定格」成旧画面的元素，按从下到上的顺序，例如 [页面容器, 底部导航] */
  layers: HTMLElement[];
  /** 真正切换模式。返回时（或 Promise 完成时）新画面必须已经在 DOM 里 */
  onSwitch: () => void | Promise<void>;
}

interface Wobble { amp: number; freq: number; phase: number }

interface Trail {
  from: number; // 0–1，脱离花带的时刻
  speed: number; // 最后每秒落多少 px
  brake: number; // 秒，从花带的速度慢下来要多久
  side: number; // 每秒往旁边飘多少 px
  life: number; // 毫秒，脱离后多久消失
}

interface Flower {
  x: number;
  dy: number;
  size: number;
  cell: number;
  angle: number;
  spin: number;
  sway: number;
  drift: number;
  /** 花带上半截的花会掉队：到这个时刻脱离花带，慢下来散开。null = 一直跟着花带，负责盖住新旧画面的交界 */
  trail: Trail | null;
  wx: [Wobble, Wobble];
  wy: [Wobble, Wobble];
}

const DURATION = 1350; // 花带扫过、画面切换完成的时间
const TAIL_EVERY = 14; // 每 14px 屏宽留一片慢慢落的花瓣（390 宽约 28 片）
const PER_FLOWER = 2.7; // 每 2.7px 屏宽一朵花（390 宽约 144 朵），其中上半截的会陆续掉队
const REACH = 230; // 花带从屏幕上下各多走这么远，保证花完全进出
const FADE = 95; // 新旧画面柔和过渡的半高
const SPREAD = 78; // 花上下散开的标准差
const HEAD_START = 90; // 毫秒。切换页面占用的时间从开头补回来，最多补这么多：这时花还几乎没进屏幕
const MAX_DPR = 2;
const FLOWER_CELLS = 4; // 第 1–4 格是花。换素材时如果格数变了，改这两个数
const PETAL_CELLS = 2; // 第 5–6 格是花瓣
const LEVELS = [24, 44, 62, 86] as const; // 预先缩好的四档大小
const TAU = Math.PI * 2;

// 掉帧保护：每 SAMPLE 帧算一次平均帧时间，太慢就降一级。总时长不变，不会拖慢切换
const SAMPLE = 8;
const SLOW_MS = 36; // 平均每帧超过它（低于约 28 帧）：先降画布清晰度，再减少花的数量。省电模式锁 30 帧不算慢
const STUCK_MS = 80; // 平均每帧超过它：直接结束，停在新画面

/** 花带经过后留下来、慢慢飘落的花瓣 */
interface Petal {
  born: number; // 毫秒：花带中心经过它的时候出现，藏在花堆里，看不出是突然冒出来的
  life: number; // 毫秒
  x: number;
  y: number;
  speed: number; // 每秒落多少 px
  carry: number; // 刚离开花带时被带着多落的一段
  size: number;
  cell: number;
  angle: number;
  spin: number;
  swing: Wobble;
}

/** 定格的旧画面。渐变边固定画在 veil 上，只移动位置；still 反方向移动，所以画面看起来不动 */
interface Frozen {
  root: HTMLElement;
  veil: HTMLElement;
  still: HTMLElement;
}

const images = new Map<string, HTMLImageElement>();
const spriteCache = new Map<string, HTMLCanvasElement[][]>();
let sheets: FlowerSheets | null = null;
let stopCurrent: (() => void) | null = null;
let runId = 0;

/** 进入日历页时调用一次，提前加载两张图集。重复调用没有副作用。 */
export function preloadFlowers(urls: FlowerSheets): void {
  sheets = urls;
  for (const url of [urls.pink, urls.yellow]) {
    if (images.has(url)) continue;
    const img = new Image();
    img.onload = () => cutWhenIdle(url);
    img.onerror = () => images.delete(url); // 下次进入日历页可以重试
    img.src = url;
    images.set(url, img);
  }
}

/** 立刻结束正在播放的动画（停在新画面）。离开日历页时调用。 */
export function cancelFlowerTransition(): void {
  runId++;
  stopCurrent?.();
}

/**
 * 切换模式并播放动画。onSwitch 一定会执行，且只执行一次：
 * 图没加载好、用户开了「减少动态效果」、或动画出错时，都会直接切换。
 */
export async function playFlowerTransition(options: FlowerTransitionOptions): Promise<void> {
  const { toFlower, layers, onSwitch } = options;
  cancelFlowerTransition();
  const id = runId;
  const pressed = performance.now();

  let sprites: HTMLCanvasElement[][] | null = null;
  let old: Frozen | null = null;
  try {
    sprites = prefersReducedMotion() ? null : getSprites(toFlower);
    if (sprites) old = freeze(layers);
  } catch {
    removeLeftovers(); // 画布不可用或复制失败：不放动画，直接切换
    old = null;
  }
  if (!sprites || !old) {
    await onSwitch();
    return;
  }

  // 等待切换期间如果又被点了一次，也要能把旧画面清掉
  const frozen = old;
  stopCurrent = () => {
    frozen.root.remove();
    stopCurrent = null;
  };
  try {
    await onSwitch();
  } catch (error) {
    if (id === runId) cancelFlowerTransition();
    throw error;
  }
  if (id !== runId) return;
  await run(frozen, sprites, pressed);
}

function removeLeftovers(): void {
  document.querySelectorAll('[data-flower-transition]').forEach((el) => el.remove());
}

function prefersReducedMotion(): boolean {
  return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
}

function pixelRatio(): number {
  return Math.min(window.devicePixelRatio || 1, MAX_DPR);
}

/** 图加载好以后，趁空闲一格一格切好，免得第一次点按钮时才切 */
function cutWhenIdle(url: string): void {
  const later = (work: () => void): void => {
    if (typeof window.requestIdleCallback === 'function') window.requestIdleCallback(work, { timeout: 2000 });
    else window.setTimeout(work, 60); // Safari 没有 requestIdleCallback
  };
  const next = (): void => {
    try {
      if (!cutOne(url)) later(next);
    } catch {
      // 画布不可用：点按钮时会直接切换，不放动画
    }
  };
  later(next);
}

/** 切下一格，每格缩成 4 档，避免小花锯齿，也更流畅。返回 true = 没有要切的了 */
function cutOne(url: string): boolean {
  const img = images.get(url);
  if (!img || !img.complete || img.naturalWidth === 0) return true;
  const dpr = pixelRatio();
  const key = `${url}@${dpr}`;
  const rows = spriteCache.get(key) ?? [];
  if (rows.length >= FLOWER_CELLS + PETAL_CELLS) return true;

  const cellSize = img.naturalHeight; // 图集只有一行，每格是正方形，边长就是图片高度
  const row: HTMLCanvasElement[] = [];
  for (const level of LEVELS) {
    const px = Math.ceil(level * 1.1 * dpr);
    const canvas = document.createElement('canvas');
    canvas.width = px;
    canvas.height = px;
    const g = canvas.getContext('2d');
    if (!g) throw new Error('canvas unavailable');
    g.imageSmoothingQuality = 'high';
    g.drawImage(img, rows.length * cellSize, 0, cellSize, cellSize, 0, 0, px, px);
    row.push(canvas);
  }
  rows.push(row);
  spriteCache.set(key, rows);
  return rows.length >= FLOWER_CELLS + PETAL_CELLS;
}

/** 切好的 6 格。还没切完就现在切完；图没加载好返回 null */
function getSprites(toFlower: boolean): HTMLCanvasElement[][] | null {
  if (!sheets) return null;
  const url = toFlower ? sheets.pink : sheets.yellow;
  while (!cutOne(url)) { /* 一格一格切完 */ }
  return spriteCache.get(`${url}@${pixelRatio()}`) ?? null;
}

const NEAR = 60; // 屏幕外多留一圈，边框、阴影可能画到元素外面
type Place = Pick<DOMRect, 'left' | 'top' | 'width' | 'height'>;
type Scrolled = [copy: Element, left: number, top: number];

/** 只给眼睛看：不抢 id、单选框分组和测试标记，不播报，不能获得焦点 */
function mute(el: Element): void {
  for (const name of ['id', 'name', 'for', 'data-testid', 'aria-live', 'autofocus']) {
    if (el.hasAttribute(name)) el.removeAttribute(name);
  }
  if (el.matches('a,button,input,select,textarea,[tabindex]')) el.setAttribute('tabindex', '-1');
}

function force(el: HTMLElement, styles: Record<string, string>): void {
  for (const [name, value] of Object.entries(styles)) el.style.setProperty(name, value, 'important');
}

/** 固定在 from 里量到的位置 */
function pin(copy: HTMLElement, at: Place, left: number, top: number): void {
  force(copy, {
    position: 'absolute',
    left: `${at.left - left}px`,
    top: `${at.top - top}px`,
    right: 'auto',
    bottom: 'auto',
    width: `${at.width}px`,
    height: `${at.height}px`,
    'min-width': '0',
    'max-width': 'none',
    'min-height': '0',
    'max-height': 'none',
    margin: '0',
    'box-sizing': 'border-box',
    transition: 'none',
  });
}

/** 原样复制整个元素，记下里面滚动过的地方（复制不会带上滚动位置） */
function copyWhole(source: Element, scrolled: Scrolled[]): Element {
  const copy = source.cloneNode(true) as Element;
  const from = [source, ...source.querySelectorAll('*')];
  [copy, ...copy.querySelectorAll('*')].forEach((el, i) => {
    mute(el);
    const { scrollLeft = 0, scrollTop = 0 } = from[i] ?? {};
    if (scrollLeft || scrollTop) scrolled.push([el, scrollLeft, scrollTop]);
  });
  return copy;
}

/**
 * 只复制屏幕里看得到的部分，不然页面越长，点按钮后停顿越久。
 * 完全在屏幕里的元素原样复制；露出一部分的，把看得见的子元素按量到的位置摆好，
 * 看不见的只留一个不显示的空壳（:nth-child、相邻选择器才不会变）。
 * 拿不准的（有零散文字、行内元素、表格、滚动过）都整个复制，宁可多复制也不能变样。
 */
function copyVisible(source: HTMLElement, rect: DOMRect, scrolled: Scrolled[]): HTMLElement {
  const kids = [...source.children];
  const inside = rect.top >= -NEAR && rect.bottom <= window.innerHeight + NEAR;
  if (inside || kids.length === 0 || source.scrollTop || source.scrollLeft || !(source instanceof HTMLElement)) {
    return copyWhole(source, scrolled) as HTMLElement;
  }
  for (const node of source.childNodes) {
    if (node.nodeType === Node.TEXT_NODE && node.nodeValue?.trim()) return copyWhole(source, scrolled) as HTMLElement;
  }
  const boxes = kids.map((kid) => ({ kid, style: getComputedStyle(kid), rect: kid.getBoundingClientRect() }));
  const plain = boxes.every(({ kid, style }) =>
    kid instanceof HTMLElement
      ? style.transform === 'none' && (style.display === 'none' || !/^(inline|contents|table|ruby)/.test(style.display) || /^(absolute|fixed)$/.test(style.position))
      : false,
  );
  if (!plain) return copyWhole(source, scrolled) as HTMLElement;

  const copy = source.cloneNode(false) as HTMLElement;
  mute(copy);
  const own = getComputedStyle(source);
  if (own.position === 'static') force(copy, { position: 'relative' });
  const left = rect.left + source.clientLeft;
  const top = rect.top + source.clientTop;
  for (const { kid, style, rect: at } of boxes) {
    const el = kid as HTMLElement;
    const hidden =
      style.display === 'none' ||
      at.bottom < -NEAR || at.top > window.innerHeight + NEAR || at.right < -NEAR || at.left > window.innerWidth + NEAR;
    if (hidden) {
      const shell = el.cloneNode(false) as HTMLElement;
      mute(shell);
      force(shell, { display: 'none' });
      copy.appendChild(shell);
      continue;
    }
    const child = copyVisible(el, at, scrolled);
    pin(child, at, left, top);
    copy.appendChild(child);
  }
  return copy;
}

/** 把当前画面复制一份，盖在最上面。这一步决定点按钮后要顿多久 */
function freeze(layers: HTMLElement[]): Frozen {
  const root = document.createElement('div');
  root.setAttribute('aria-hidden', 'true');
  root.setAttribute('inert', '');
  root.setAttribute('data-flower-transition', 'old');
  Object.assign(root.style, {
    contain: 'strict', // 和真页面互不影响，切换模式时不用重算它的排版
    position: 'fixed',
    inset: '0',
    zIndex: '1000',
    overflow: 'hidden',
    pointerEvents: 'none',
  });

  // 不能每帧改渐变：那样浏览器每帧都要把旧画面重画一遍，手绘边框多的地方会卡
  const height = window.innerHeight + 16; // 多留一点：屏幕高度常常不是整数，免得底边漏出一条细线
  const layer = (tall: number): HTMLElement => {
    const el = document.createElement('div');
    Object.assign(el.style, {
      position: 'absolute',
      top: '0',
      left: '0',
      width: '100%',
      height: `${tall}px`,
      overflow: 'hidden',
      willChange: 'transform',
    });
    return el;
  };
  const veil = layer(height + REACH + FADE);
  const edge = `linear-gradient(to bottom, transparent, #000 ${2 * FADE}px)`;
  veil.style.setProperty('-webkit-mask-image', edge);
  veil.style.setProperty('mask-image', edge);
  const still = layer(height);
  veil.appendChild(still);
  root.appendChild(veil);
  const frozen: Frozen = { root, veil, still };
  moveEdge(frozen, -REACH);

  const bodyStyle = getComputedStyle(document.body);
  still.style.backgroundColor = bodyStyle.backgroundColor;
  still.style.backgroundImage = bodyStyle.backgroundImage;
  still.style.backgroundSize = bodyStyle.backgroundSize;
  still.style.backgroundRepeat = bodyStyle.backgroundRepeat;
  still.style.backgroundPosition = `${-window.scrollX}px ${-window.scrollY}px`;

  // 先把位置和滚动都量完，再放进页面；边放边量会让浏览器反复重新排版
  const scrolled: Scrolled[] = [];
  const copies = layers.map((layer) => {
    const rect = layer.getBoundingClientRect();
    const copy = copyVisible(layer, rect, scrolled);
    pin(copy, rect, 0, 0);
    force(copy, { transform: 'none' });
    return copy;
  });
  still.append(...copies);
  document.body.appendChild(root);
  for (const [el, x, y] of scrolled) {
    el.scrollLeft = x;
    el.scrollTop = y;
  }
  return frozen;
}

function makeFlowers(width: number): Flower[] {
  const rnd = Math.random;
  const count = Math.round(Math.min(width, 900) / PER_FLOWER);
  const phase = rnd() * TAU;
  const flowers: Flower[] = [];
  for (let k = 0; k < count; k++) {
    const x = -15 + ((k + rnd()) / count) * (width + 30); // 分段随机：不扎堆，也不留空洞
    const g = (rnd() + rnd() + rnd() + rnd() - 2) * 1.73; // 近似正态分布，标准差 1
    const wave =
      34 * Math.sin((x / width) * 5.2 + phase) + 16 * Math.sin((x / width) * 11 + phase * 2);
    const far = Math.min(Math.abs(g) / 2, 1); // 0 = 花带中心，1 = 最外围
    const q = rnd();
    const base = q > 0.82 ? 50 + rnd() * 20 : q > 0.4 ? 30 + rnd() * 18 : 15 + rnd() * 14;
    const amp = 7 + 9 * far;
    const wobble = (): Wobble => ({
      amp: amp * (0.5 + rnd() * 0.5),
      freq: 1.5 + rnd() * 3.5,
      phase: rnd() * TAU,
    });
    const isPetal = rnd() < 0.12 + 0.45 * far;
    const size = base * (1 - 0.35 * far);
    // 越靠上越容易掉队、也越早掉队；靠近交界线的不掉队
    const above = Math.min(-g / 1.6, 1);
    const trail: Trail | null =
      g < -0.3 && rnd() < 0.9
        ? {
            from: Math.min(0.96, 0.12 + (1 - above) * 0.3 + rnd() * 0.62),
            speed: 60 + size * 2.4 + rnd() * 70,
            brake: 0.28 + rnd() * 0.34,
            side: (rnd() - 0.5) * 90,
            life: 1200 + rnd() * 1200,
          }
        : null;
    flowers.push({
      x,
      dy: wave + g * SPREAD,
      size,
      trail,
      cell: isPetal
        ? FLOWER_CELLS + Math.floor(rnd() * PETAL_CELLS)
        : Math.floor(rnd() * FLOWER_CELLS),
      angle: rnd() * TAU,
      spin: (rnd() > 0.5 ? 1 : -1) * (1.5 + rnd() * 4),
      sway: (rnd() - 0.5) * 50,
      drift: (rnd() - 0.5) * 150,
      wx: [wobble(), wobble()],
      wy: [wobble(), wobble()],
    });
  }
  return flowers.sort((a, b) => a.size - b.size); // 大花在上面
}

function makeTail(width: number, height: number): Petal[] {
  const rnd = Math.random;
  const count = Math.round(Math.min(width, 900) / TAIL_EVERY);
  const petals: Petal[] = [];
  for (let k = 0; k < count; k++) {
    const y = height * (-0.05 + rnd() * 0.9);
    // 反查花带中心走到 y 的时刻
    let t = 0;
    while (t < 1 && bandCentre(t, height) < y) t += 0.01;
    petals.push({
      born: t * DURATION,
      life: 1100 + rnd() * 1300,
      x: ((k + rnd()) / count) * width,
      y,
      speed: 70 + rnd() * 110,
      carry: 40 + rnd() * 110,
      size: 13 + rnd() * 15,
      cell: rnd() < 0.8 ? FLOWER_CELLS + Math.floor(rnd() * PETAL_CELLS) : Math.floor(rnd() * FLOWER_CELLS),
      angle: rnd() * TAU,
      spin: (rnd() > 0.5 ? 1 : -1) * (0.6 + rnd() * 1.6),
      swing: { amp: 8 + rnd() * 16, freq: 1.6 + rnd() * 1.6, phase: rnd() * TAU },
    });
  }
  return petals;
}

/** 花带中心的位置，t 从 0 到 1 */
function bandCentre(t: number, height: number): number {
  const progress = 0.5 * t + 0.5 * (0.5 - 0.5 * Math.cos(Math.PI * t));
  return -REACH + progress * (height + 2 * REACH);
}

/** 花带此刻每秒走多少 px */
function bandSpeed(t: number, height: number): number {
  const slope = 0.5 + 0.25 * Math.PI * Math.sin(Math.PI * t);
  return (slope * (height + 2 * REACH) * 1000) / DURATION;
}

function shake([a, b]: [Wobble, Wobble], seconds: number): number {
  return (
    a.amp * Math.sin(a.freq * seconds + a.phase) + b.amp * Math.sin(b.freq * 1.7 * seconds + b.phase)
  );
}

function levelFor(size: number): number {
  return size < 34 ? 0 : size < 52 ? 1 : size < 72 ? 2 : 3;
}

/** 每次移动几 CSS px，才正好是整数个真实像素。安卓常见 2.75、2.625 倍屏，要 4、8 px 才整 */
function edgeStep(): number {
  const dpr = window.devicePixelRatio || 1;
  return [1, 2, 4].find((step) => Number.isInteger(step * dpr)) ?? 8;
}

/** 把新旧画面的交界移到 y。只走整数个真实像素，旧画面才不会发虚、边框才不会跳 */
function moveEdge({ veil, still }: Frozen, y: number): void {
  const step = edgeStep();
  const top = Math.round((y - FADE) / step) * step;
  veil.style.transform = `translate3d(0, ${top}px, 0)`;
  still.style.transform = `translate3d(0, ${-top}px, 0)`;
}

function run(old: Frozen, sprites: HTMLCanvasElement[][], pressed: number): Promise<void> {
  return new Promise((resolve) => {
    const width = window.innerWidth;
    const height = window.innerHeight;
    const dpr = pixelRatio();
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    canvas.setAttribute('aria-hidden', 'true');
    canvas.setAttribute('data-flower-transition', 'flowers');
    Object.assign(canvas.style, {
      position: 'fixed',
      left: '0',
      top: '0',
      width: `${width}px`,
      height: `${height}px`,
      zIndex: '1001',
      pointerEvents: 'none',
    });
    document.body.appendChild(canvas);

    const ctx = canvas.getContext('2d');
    const flowers = makeFlowers(width);
    const tail = makeTail(width, height);
    const total = Math.max(DURATION, ...tail.map((p) => p.born + p.life), ...flowers.map((f) => (f.trail ? f.trail.from * DURATION + f.trail.life : 0)));
    const start = Math.max(pressed, performance.now() - HEAD_START);
    let raf = 0;
    let ratio = dpr; // 画布当前的像素比，掉帧时降低
    let step = 1; // 1 = 全部的花，2 = 隔一朵画一朵
    let frames = -2; // 头两帧包含页面切换的开销，不算
    let sampleStart = performance.now();
    const checkSpeed = (now: number): 'ok' | 'stuck' => {
      frames++;
      if (frames <= 0) sampleStart = now;
      if (frames < SAMPLE) return 'ok';
      const average = (now - sampleStart) / frames;
      frames = 0;
      sampleStart = now;
      if (average > STUCK_MS) return 'stuck';
      if (average > SLOW_MS) {
        if (ratio > 1) {
          ratio = 1;
          canvas.width = width;
          canvas.height = height;
        } else {
          step = 2;
        }
      }
      return 'ok';
    };

    const stop = (): void => {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', onResize);
      canvas.remove();
      old.root.remove();
      stopCurrent = null;
      resolve();
    };
    // 转屏时直接结束。手机地址栏收起只改变高度，不算
    const onResize = (): void => {
      if (window.innerWidth !== width) stop();
    };
    stopCurrent = stop;
    if (!ctx) {
      stop();
      return;
    }
    window.addEventListener('resize', onResize);

    const stamp = (cell: number, size: number, cx: number, cy: number, angle: number, alpha: number): void => {
      if (cy < -size || cy > height + size) return;
      const level = levelFor(size);
      const sprite = sprites[cell]?.[level];
      if (!sprite) return;
      const scale = (size / (LEVELS[level] ?? size)) * (ratio / dpr); // 小图按 dpr 生成
      const cos = Math.cos(angle) * scale;
      const sin = Math.sin(angle) * scale;
      ctx.globalAlpha = alpha;
      ctx.setTransform(cos, sin, -sin, cos, cx * ratio, cy * ratio);
      ctx.drawImage(sprite, -sprite.width / 2, -sprite.height / 2);
    };

    const draw = (): void => {
      const now = performance.now();
      const elapsed = Math.max(now - start, 0);
      if (elapsed >= total || checkSpeed(now) === 'stuck') {
        stop();
        return;
      }
      const t = Math.min(elapsed / DURATION, 1);
      const seconds = (t * DURATION) / 1000;
      const centre = bandCentre(t, height);
      if (t < 1) moveEdge(old, centre);
      else old.root.remove(); // 画面已经换完，只剩花瓣在飘

      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      // 慢花瓣在下层，花带在上层
      for (let i = 0; i < tail.length; i += step) {
        const p = tail[i];
        const age = p ? elapsed - p.born : -1;
        if (!p || age < 0 || age > p.life) continue;
        const s = age / 1000;
        const fade = Math.min(1, age / 120, (p.life - age) / 450); // 最后 0.45 秒淡出
        const cx = p.x + p.swing.amp * Math.sin(p.swing.freq * s + p.swing.phase);
        const cy = p.y + p.speed * s + p.carry * (1 - Math.exp(-s / 0.3));
        stamp(p.cell, p.size, cx, cy, p.angle + p.spin * s, fade);
      }
      for (let i = 0; i < flowers.length; i += step) {
        const f = flowers[i];
        if (!f) continue;
        const late = f.trail ? elapsed - f.trail.from * DURATION : -1;
        if (f.trail && late > 0) {
          if (late > f.trail.life) continue;
          // 从花带当时的速度平滑地慢下来，不会突然顿住
          const s = late / 1000;
          const { from, speed, brake, side, life } = f.trail;
          const slip = brake * (1 - Math.exp(-s / brake));
          const cx = f.x + f.sway * from + shake(f.wx, elapsed / 1000) + side * (s - slip);
          const cy =
            bandCentre(from, height) + f.dy + f.drift * (from - 0.5) + shake(f.wy, elapsed / 1000) +
            speed * s + (bandSpeed(from, height) - speed) * slip;
          const angle = f.angle + f.spin * (from + (s + slip) / 3);
          stamp(f.cell, f.size, cx, cy, angle, Math.min(1, (life - late) / 500));
        } else if (t < 1) {
          const cx = f.x + f.sway * t + shake(f.wx, seconds);
          const cy = centre + f.dy + f.drift * (t - 0.5) + shake(f.wy, seconds);
          stamp(f.cell, f.size, cx, cy, f.angle + f.spin * t, 1);
        }
      }
      raf = requestAnimationFrame(frame);
    };
    // 绘制中途出错也要收尾：停在新画面，不残留元素，Promise 正常完成
    const frame = (): void => {
      try {
        draw();
      } catch {
        stop();
      }
    };
    frame();
  });
}
