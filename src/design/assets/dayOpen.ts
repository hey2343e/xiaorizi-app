/**
 * 月视图：点开一天（docs/02 §9.2、§11.5），由设计窗口维护，请不要修改数值。
 *
 * 结构：容器 .hd-days 里放一张 .hd-dayview 卡片和每周一行 .hd-weekrow。
 * 一个 0 到 1 的进度（CSS 变量 --hd-open）带动所有东西：周往上走、下面的周让开、卡片变高。
 * 进度只写在真正要动的那几个元素上，不写在 .hd-days 上：写在外面，每一帧都要把整个月和当天的安排重算一遍，安排多时会卡。
 * 手指拖动时直接改进度，松手后用弹簧走完，所以随时可以打断、反向。
 */

export interface DayOpen {
  /** 展开。week 是这一天在第几行，从 0 数。已经展开时再调用也没关系 */
  open: (week: number) => void;
  close: () => void;
  /** 不放动画，直接到位。换月、换页面之前用 */
  snap: (open: boolean, week?: number) => void;
  /** 停下并清干净，不调用 onChange */
  destroy: () => void;
}

const STIFFNESS = 135;
const DAMPING = 22.5;
const LOCK = 8; // 移动超过它，才决定是上下拉还是左右滑。和左滑操作用同一个数，两边的判断才一致
const STAY = 0.62; // 松手时低于它就收回
const FLICK = 0.45; // px/毫秒，向下甩

export function attachDayOpen(root: HTMLElement, onChange: (open: boolean) => void): DayOpen {
  let position = 0;
  let speed = 0;
  let goal: 0 | 1 = 0;
  let raf = 0;
  let quietUntil = 0;
  let drag: { id: number; x: number; y: number; from: number; on: boolean; lastY: number; lastT: number; speed: number } | null = null;

  const still = (): boolean => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
  const list = (): HTMLElement | null => root.querySelector<HTMLElement>('.hd-dayview__list');
  const scrolls = (el: HTMLElement | null): boolean => !!el && el.scrollHeight > el.clientHeight + 1;
  /** 每一周、卡片，和卡片里的标题、列表 */
  const parts = (): NodeListOf<HTMLElement> => root.querySelectorAll<HTMLElement>(':scope > :is(.hd-weekrow, .hd-dayview), :scope > .hd-dayview > *');
  let moving: Iterable<HTMLElement> = parts();
  const paint = (): void => {
    const now = String(Math.max(0, position));
    for (const el of moving) el.style.setProperty('--hd-open', now);
  };

  const aim = (to: 0 | 1): void => {
    if (goal === to) return;
    goal = to;
    root.toggleAttribute('data-open', to === 1);
    onChange(to === 1);
  };
  const rest = (): void => {
    cancelAnimationFrame(raf);
    position = goal;
    speed = 0;
    paint();
    delete root.dataset.moving;
    delete root.dataset.glide;
    if (goal === 0) delete root.dataset.fresh;
    root.toggleAttribute('data-shown', goal === 1);
    // 列表放得下时，整张卡片都能下拉；放不下时只有把手和标题能拉
    root.toggleAttribute('data-scrolls', scrolls(list()));
  };
  const run = (to: 0 | 1): void => {
    aim(to);
    cancelAnimationFrame(raf);
    if (still()) return rest();
    root.dataset.moving = root.dataset.glide = '';
    root.setAttribute('data-shown', '');
    let last = performance.now();
    const step = (now: number): void => {
      const dt = Math.min(0.032, Math.max(0, (now - last) / 1000)) / 2;
      last = now;
      for (let k = 0; k < 2; k++) {
        speed += ((to - position) * STIFFNESS - speed * DAMPING) * dt;
        position += speed * dt;
      }
      if (Math.abs(to - position) < 0.0015 && Math.abs(speed) < 0.02) return rest();
      paint();
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
  };
  const setWeek = (week: number): void => {
    root.style.setProperty('--hd-at', String(week));
  };

  // 用手指或鼠标点的日期，之后按了别的键（比如 Esc、截图键）也不要冒出焦点框；用 Tab、方向键走动时才显示
  const key = (e: KeyboardEvent): void => {
    if (e.key === 'Tab' || e.key.startsWith('Arrow') || e.key === 'Home' || e.key === 'End') delete root.dataset.pointer;
  };
  const down = (e: PointerEvent): void => {
    root.dataset.pointer = '';
    if (e.isPrimary) quietUntil = 0; // 新按下来的一下，照常能点；只拦拖完松手带出来的那次
    if (goal !== 1) return;
    e.stopPropagation(); // 展开时不左右换月
    if (drag || !e.isPrimary || e.button !== 0) return;
    const target = e.target as Element;
    if (!target.closest('.hd-dayview, .hd-weekrow[data-pos="on"]')) return;
    const inner = list();
    if (inner?.contains(target) && scrolls(inner)) return;
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY, from: position, on: false, lastY: e.clientY, lastT: e.timeStamp, speed: 0 };
  };
  const move = (e: PointerEvent): void => {
    if (!drag || e.pointerId !== drag.id) return;
    if (!drag.on) {
      const dx = Math.abs(e.clientX - drag.x);
      const dy = Math.abs(e.clientY - drag.y);
      if (Math.max(dx, dy) < LOCK) return;
      // 主要往左右走：是在左滑某一条安排，这一次都不再管
      if (dx > dy) {
        drag = null;
        return;
      }
      cancelAnimationFrame(raf);
      drag.on = true;
      drag.y = e.clientY;
      drag.from = position;
      root.dataset.moving = root.dataset.glide = '';
      root.setPointerCapture(e.pointerId);
    }
    const dt = Math.max(1, e.timeStamp - drag.lastT);
    drag.speed = 0.5 * drag.speed + 0.5 * ((e.clientY - drag.lastY) / dt);
    drag.lastY = e.clientY;
    drag.lastT = e.timeStamp;
    const row = root.querySelector<HTMLElement>('.hd-weekrow')?.offsetHeight ?? 90;
    const reach = Math.max(220, Number(root.style.getPropertyValue('--hd-at') || 0) * row + 120);
    position = Math.max(0, Math.min(1.02, drag.from - (e.clientY - drag.y) / reach));
    paint();
  };
  const up = (e: PointerEvent): void => {
    if (!drag || e.pointerId !== drag.id) return;
    const { on, speed: v, lastT } = drag;
    drag = null;
    if (!on) return;
    quietUntil = e.timeStamp + 350;
    const flick = e.timeStamp - lastT > 80 ? 0 : v;
    speed = 0;
    run(e.type === 'pointerup' && (flick > FLICK || (position < STAY && flick > -0.3)) ? 0 : 1);
  };
  // 告诉浏览器这一下归我们管。不说的话，Chrome 会以为页面还在惯性滑动，约 1 秒里点哪里都没反应
  const claim = (e: TouchEvent): void => {
    if (drag?.on && e.cancelable) e.preventDefault();
  };
  // 拖完松手，不要当成点了日期或某一条安排
  const click = (e: MouseEvent): void => {
    if (e.detail === 0 || e.timeStamp > quietUntil) return;
    e.preventDefault();
    e.stopPropagation();
  };

  // 屏幕变了、换了一天，都重新量一次列表放不放得下。正在动的时候不量，停稳时 rest 会量
  const measure = (): void => {
    if (root.dataset.moving === undefined) root.toggleAttribute('data-scrolls', scrolls(list()));
  };
  const resize = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null;
  resize?.observe(root);
  // 换了一天，列表会换成新的，要把进度补给它
  const refresh = (): void => {
    moving = parts();
    paint();
    measure();
  };
  const changed = typeof MutationObserver === 'function' ? new MutationObserver(refresh) : null;
  changed?.observe(root, { childList: true, subtree: true });
  document.addEventListener('keydown', key, true);
  root.addEventListener('pointerdown', down);
  root.addEventListener('pointermove', move);
  root.addEventListener('pointerup', up);
  root.addEventListener('pointercancel', up);
  root.addEventListener('touchmove', claim, { passive: false });
  root.addEventListener('click', click, true);
  paint();

  return {
    open: (week) => {
      if (goal === 1) return;
      if (Number(root.style.getPropertyValue('--hd-at') || -1) !== week) position = speed = 0; // 正在收回时点了别的周
      setWeek(week);
      root.dataset.fresh = '';
      run(1);
    },
    close: () => {
      drag = null; // 长按拖动会接手这根手指，这里不再等它松开
      if (goal === 1) run(0);
    },
    snap: (open, week) => {
      drag = null;
      if (week !== undefined) setWeek(week);
      aim(open ? 1 : 0);
      rest();
    },
    destroy: () => {
      cancelAnimationFrame(raf);
      drag = null;
      resize?.disconnect();
      changed?.disconnect();
      document.removeEventListener('keydown', key, true);
      root.removeEventListener('pointerdown', down);
      root.removeEventListener('pointermove', move);
      root.removeEventListener('pointerup', up);
      root.removeEventListener('pointercancel', up);
      root.removeEventListener('touchmove', claim);
      root.removeEventListener('click', click, true);
      for (const el of parts()) el.style.removeProperty('--hd-open');
      root.style.removeProperty('--hd-at');
      for (const name of ['data-open', 'data-shown', 'data-moving', 'data-glide', 'data-fresh', 'data-scrolls', 'data-pointer']) root.removeAttribute(name);
    },
  };
}
