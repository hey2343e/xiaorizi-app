/**
 * 日视图、周视图的时间刻度（docs/02 §9.6、§9.7），由设计窗口维护，请不要修改数值。
 * 管这几件事：两指放大缩小（电脑上是触摸板两指捏，或按住 Ctrl 滚滚轮）、三页滚到同一个钟点、滚到某个钟点、看不见的安排有几个；
 * 日视图里手指左右滑先拖画布。换天用按钮时只拖画布，免得误触；用翻页或平移时，画布已经到头了再滑一次才换天。
 * 每条安排放在哪由组件写 --hd-from、--hd-to（从 0 点起第几分钟），样式按 --hd-hour 算出位置，
 * 所以放大缩小时不用重新渲染。
 *
 * 结构见同目录 README.md「日视图、周视图」。周视图换周、日视图换天的翻页动画，仍由 monthPager.ts 处理。
 */

/** 一个钟头多高（px）。都是 18 的倍数，和纸上的点对齐 */
export const HOUR_HEIGHTS = [36, 54, 72, 108, 162] as const;
export const DEFAULT_HOUR_HEIGHT = 54;

const MIN = 30; // 手指捏的时候可以稍微过头，松手弹回最近的一档
const MAX = 180;
const ZOOM_MS = 260;
const AIR = 14; // 停在最上面时留一点空，钟点的字才不会被切掉
const DAY = 24 * 60;
const LOCK = 6; // 和 monthPager.ts 一样：手指左右移动超过它，就算左右拖
const STEEP = 0.7; // 也和 monthPager.ts 一样：斜着拖也算，左右至少有上下的这么多
const UPRIGHT = 24; // 也一样：上下已经滑了这么多还不够斜，就不再等了
const SPARE = 120; // 画布只宽出这么多以内，算「只多一小列」
const EDGE = 12; // 离头只剩这么一点，就当已经到头
const THROW = 180; // 松手时还有速度，就顺着多滑一段：速度（px/毫秒）乘它

export interface TimelineOptions {
  /** 一开始一个钟头多高，传用户上次用的 */
  hour: number;
  /** 停在新的一档时调用，把它存起来 */
  onHour: (height: number) => void;
  /** 两指刚按下、或手指开始左右拖画布时：把正在左右翻的页停住 */
  before: () => void;
  /** 日视图：画布到头后再左右滑，能不能换天。用户选「按钮」时返回 false，不写也是 false */
  swipe?: () => boolean;
  /** 屏幕里一条都看不见时，上面、下面各有几条；看得见时都是 0 */
  onHidden: (above: number, below: number) => void;
}

export interface Timeline {
  /** 滚到某一分钟。at 是它停在可见范围的哪里，0 = 最上面，默认三分之一处 */
  scrollTo: (minute: number, smooth?: boolean, at?: number) => void;
  /** 滚到上面或下面最近的一条 */
  reveal: (direction: 1 | -1) => void;
  /** 每次渲染后调用：新出现的页滚到同一个钟点，重新数看不见的 */
  sync: () => void;
  destroy: () => void;
}

export function attachTimeline(root: HTMLElement, options: TimelineOptions): Timeline {
  let hour = options.hour;
  let raf = 0;
  let target = hour; // 正在缩放时要去的那一档
  let pinch: { gap: number; hour: number; minute: number } | null = null;
  let quietUntil = 0; // 到这一刻之前的点击不算
  let leaving = false; // 捏完了，还有手指没抬起来
  let hidden = '0,0';
  let known: HTMLElement | null = null; // 上一次的那一页
  let last = 0; // 它滚到了哪
  const fingers = new Map<number, [number, number]>();
  let pan: { id: number; x: number; y: number; view: HTMLElement; left: number; on: boolean; lastX: number; lastT: number; speed: number } | null = null;

  const views = (): HTMLElement[] => [...root.querySelectorAll<HTMLElement>('.hd-page[data-at] .hd-scroll')];
  const now = (): HTMLElement | null => root.querySelector<HTMLElement>('.hd-page[data-at="now"] .hd-scroll');
  const still = (): boolean => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
  /** 0 点离滚动内容顶上多远 */
  const top = (view: HTMLElement): number => view.querySelector<HTMLElement>('.hd-hours')?.offsetTop ?? 0;
  const minuteAt = (view: HTMLElement, y: number): number => ((view.scrollTop + y - top(view)) / hour) * 60;

  const write = (h: number): void => {
    hour = h;
    root.style.setProperty('--hd-hour', `${h}px`);
    root.style.setProperty('--hd-rows', String(Math.max(2, Math.round(h / 18)))); // 一个钟头里几行点
  };
  /** 改高度，同时让 minute 这一刻留在可见范围的 y 处 */
  const resize = (h: number, minute: number, y: number): void => {
    write(h);
    const view = now();
    if (view) view.scrollTop = top(view) + (minute / 60) * h - y;
    copy();
  };
  const copy = (): void => {
    const view = now();
    if (!view) return;
    // 换了一页（可能是刚放进来的，还在最上面）：接着上一页的钟点
    if (known && view !== known) view.scrollTop = last;
    known = view;
    last = view.scrollTop;
    for (const other of views()) {
      if (other === view) continue;
      if (Math.abs(other.scrollTop - view.scrollTop) > 0.5) other.scrollTop = view.scrollTop;
      const cols = other.querySelector('.hd-cols');
      if (cols?.scrollLeft) cols.scrollLeft = 0; // 翻回来时从头看起
    }
  };

  const count = (): void => {
    const view = now();
    let [above, below, seen] = [0, 0, 0];
    if (view) {
      const [from, to] = [minuteAt(view, 0), minuteAt(view, view.clientHeight)];
      for (const el of view.querySelectorAll<HTMLElement>('[data-from]')) {
        if (Number(el.dataset.to) <= from) above++;
        else if (Number(el.dataset.from) >= to) below++;
        else seen++;
      }
    }
    if (seen > 0) above = below = 0;
    const key = `${above},${below}`;
    if (key === hidden) return;
    hidden = key;
    options.onHidden(above, below);
  };

  const animate = (h: number, minute: number, y: number): void => {
    cancelAnimationFrame(raf);
    target = h;
    const from = hour;
    if (still() || from === h) {
      resize(h, minute, y);
      options.onHour(h);
      return;
    }
    const start = performance.now();
    const step = (time: number): void => {
      const t = Math.min(1, Math.max(0, (time - start) / ZOOM_MS));
      resize(from + (h - from) * (1 - (1 - t) ** 3), minute, y);
      if (t < 1) raf = requestAnimationFrame(step);
      else {
        raf = 0;
        options.onHour(h);
      }
    };
    raf = requestAnimationFrame(step);
  };
  const zoom = (direction: 1 | -1): void => {
    const view = now();
    if (!view) return;
    const next = direction > 0 ? HOUR_HEIGHTS.find((h) => h > target + 1) : HOUR_HEIGHTS.findLast((h) => h < target - 1);
    if (next === undefined) return;
    const y = view.clientHeight / 2;
    animate(next, minuteAt(view, y), y);
  };

  const scrollTo = (minute: number, smooth = false, at = 1 / 3): void => {
    const view = now();
    if (!view) return;
    const y = top(view) + (Math.max(0, Math.min(DAY, minute)) / 60) * hour - (at === 0 ? AIR : view.clientHeight * at);
    view.scrollTo({ top: y, behavior: smooth && !still() ? 'smooth' : 'instant' });
    copy();
    count();
  };
  const reveal = (direction: 1 | -1): void => {
    const view = now();
    if (!view) return;
    const edge = minuteAt(view, direction > 0 ? view.clientHeight : 0);
    const all = [...view.querySelectorAll<HTMLElement>('[data-from]')];
    const list = all.map((el) => Number(direction > 0 ? el.dataset.from : el.dataset.to)).filter((m) => (direction > 0 ? m >= edge : m <= edge));
    if (list.length) scrollTo(direction > 0 ? Math.min(...list) : Math.max(...list), true, direction > 0 ? 1 / 4 : 1 / 2);
  };

  /* ---------- 两指捏合 ---------- */
  const gap = (): number => {
    const [a, b] = [...fingers.values()];
    return a && b ? Math.hypot(a[0] - b[0], a[1] - b[1]) : 0;
  };
  const middle = (view: HTMLElement): number => {
    const ys = [...fingers.values()].map((f) => f[1]);
    return ys.reduce((a, b) => a + b, 0) / Math.max(1, ys.length) - view.getBoundingClientRect().top;
  };
  /* ---------- 日视图：左右滑先拖画布 ---------- */
  const touch = (e: PointerEvent): void => {
    pan = null;
    const page = now()?.closest<HTMLElement>('.hd-page');
    const view = page?.querySelector<HTMLElement>('.hd-cols');
    if (root.dataset.kind !== 'day' || !page || !view || !e.isPrimary || e.button !== 0 || !page.contains(e.target as Node)) return;
    pan = { id: e.pointerId, x: e.clientX, y: e.clientY, view, left: view.scrollLeft, on: false, lastX: e.clientX, lastT: e.timeStamp, speed: 0 };
  };
  /** 返回 true：这一下是左右拖，不要交给翻页 */
  const drag = (e: PointerEvent): boolean => {
    if (!pan || e.pointerId !== pan.id) return false;
    const dx = e.clientX - pan.x;
    if (!pan.on) {
      const dy = Math.abs(e.clientY - pan.y);
      const flat = Math.abs(dx) >= dy * STEEP;
      if (e.buttons === 0 || (!flat && dy > UPRIGHT)) pan = null; // 上下滑，交给滚动
      if (!pan || !flat || dx === 0) return false;
      const { view } = pan;
      const room = dx > 0 ? view.scrollLeft : view.scrollWidth - view.clientWidth - view.scrollLeft;
      if (room <= EDGE && options.swipe?.()) {
        pan = null; // 按下时画布已经到头：交给翻页，换一天
        return false;
      }
      if (Math.abs(dx) < LOCK) return true; // 多半要拖画布，先别让翻页动
      options.before();
      // 从按下的地方算起，认出是左右拖之前挪的那一点也算上，画布才不会落在手指后面
      pan.on = true;
      pan.left = pan.view.scrollLeft;
      pan.view.setPointerCapture(e.pointerId);
    }
    const dt = e.timeStamp - pan.lastT;
    if (dt > 0) pan.speed = 0.6 * ((e.clientX - pan.lastX) / dt) + 0.4 * pan.speed;
    pan.lastX = e.clientX;
    pan.lastT = e.timeStamp;
    pan.view.scrollLeft = pan.left - dx;
    return true;
  };
  const drop = (e: PointerEvent): boolean => {
    if (!pan || e.pointerId !== pan.id) return false;
    const { on, view, speed, lastT } = pan;
    pan = null;
    if (!on) return false;
    quietUntil = e.timeStamp + 350;
    const more = e.type === 'pointerup' && e.timeStamp - lastT < 120 ? -speed * THROW : 0;
    const far = view.scrollWidth - view.clientWidth;
    const left = view.scrollLeft + more;
    // 只多一小列空的：要么露全，要么收回去
    if (far <= SPARE) view.scrollTo({ left: left > far / 2 ? far : 0, behavior: still() ? 'instant' : 'smooth' });
    else if (more && !still()) view.scrollTo({ left, behavior: 'smooth' });
    return true;
  };

  const down = (e: PointerEvent): void => {
    if (e.isPrimary) {
      leaving = false;
      // 重新按在画布外面（换天的箭头、日期条、最上面几条）：这是新的一下，照常能点
      if (!(e.target as Element).closest('.hd-cols')) quietUntil = 0;
    }
    touch(e);
    if (e.pointerType === 'mouse') return;
    if (e.isPrimary) fingers.clear();
    fingers.set(e.pointerId, [e.clientX, e.clientY]);
    const view = now();
    if (pinch) return e.stopPropagation();
    if (fingers.size !== 2 || !view?.contains(e.target as Node)) return;
    pan = null;
    options.before();
    cancelAnimationFrame(raf);
    raf = 0;
    e.stopPropagation();
    pinch = { gap: Math.max(24, gap()), hour, minute: minuteAt(view, middle(view)) };
  };
  const move = (e: PointerEvent): void => {
    if (drag(e)) e.stopPropagation();
    if (!fingers.has(e.pointerId)) return;
    fingers.set(e.pointerId, [e.clientX, e.clientY]);
    if (!pinch) return;
    e.stopPropagation();
    const view = now();
    if (fingers.size < 2 || !view) return;
    resize(Math.max(MIN, Math.min(MAX, (pinch.hour * gap()) / pinch.gap)), pinch.minute, middle(view));
  };
  const up = (e: PointerEvent): void => {
    if (drop(e)) e.stopPropagation();
    if (!fingers.has(e.pointerId)) return;
    const view = now();
    const y = view ? middle(view) : 0;
    fingers.delete(e.pointerId);
    if (leaving) quietUntil = e.timeStamp + 350;
    if (!pinch) return;
    e.stopPropagation();
    quietUntil = e.timeStamp + 350;
    const { minute } = pinch;
    pinch = null;
    leaving = true;
    // 停在最近的一档。按倍数比，不按差多少
    const near = HOUR_HEIGHTS.reduce((a, b) => (Math.abs(Math.log(b / hour)) < Math.abs(Math.log(a / hour)) ? b : a));
    animate(near, minute, y);
  };
  // 捏的时候不让浏览器自己滚动或放大网页。拖画布时也要说一声，不然 Chrome 以为还在惯性滑动，约 1 秒里点哪里都没反应
  const hold = (e: TouchEvent): void => {
    if ((pinch || pan?.on || e.touches.length > 1) && e.cancelable) e.preventDefault();
  };
  // 拖完、捏完松手的那一下不算点，不管手指落在哪；紧接着点画布也不算
  const click = (e: MouseEvent): void => {
    if (e.detail === 0 || (!pinch && e.timeStamp > quietUntil)) return;
    e.preventDefault();
    e.stopPropagation();
  };
  // 触摸板两指捏，浏览器报成按着 Ctrl 的滚轮
  let turned = 0;
  const wheel = (e: WheelEvent): void => {
    if (!e.ctrlKey || !now()?.contains(e.target as Node)) return;
    e.preventDefault();
    turned = Math.sign(turned) === Math.sign(e.deltaY) ? turned + e.deltaY : e.deltaY;
    if (Math.abs(turned) < 30) return;
    zoom(turned < 0 ? 1 : -1);
    turned = 0;
  };
  const scrolled = (e: Event): void => {
    if (e.target !== now()) return;
    copy();
    count();
  };

  const sync = (): void => {
    copy();
    count();
  };

  write(hour);
  root.addEventListener('pointerdown', down, true);
  root.addEventListener('pointermove', move, true);
  root.addEventListener('pointerup', up, true);
  root.addEventListener('pointercancel', up, true);
  root.addEventListener('touchmove', hold, { capture: true, passive: false });
  root.addEventListener('click', click, true);
  root.addEventListener('wheel', wheel, { passive: false });
  root.addEventListener('scroll', scrolled, true);
  return {
    scrollTo,
    reveal,
    sync,
    destroy: () => {
      cancelAnimationFrame(raf);
      fingers.clear();
      pinch = null;
      pan = null;
      root.style.removeProperty('--hd-hour');
      root.style.removeProperty('--hd-rows');
      if (root.getAttribute('style') === '') root.removeAttribute('style');
      root.removeEventListener('pointerdown', down, true);
      root.removeEventListener('pointermove', move, true);
      root.removeEventListener('pointerup', up, true);
      root.removeEventListener('pointercancel', up, true);
      root.removeEventListener('touchmove', hold, true);
      root.removeEventListener('click', click, true);
      root.removeEventListener('wheel', wheel);
      root.removeEventListener('scroll', scrolled, true);
    },
  };
}
