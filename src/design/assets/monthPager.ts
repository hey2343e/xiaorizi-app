/**
 * 月历左右翻页（docs/02 §7.3），由设计窗口维护，请不要修改数值。
 *
 * 结构：容器 .hd-pages 里放三页 .hd-page，data-at 分别是 prev、now、next。
 * 点箭头时调用 go(1) 或 go(-1)，手指左右滑由这里处理。
 * 翻完时调用 onChange(方向)，它返回时新的三页必须已经在 DOM 里（React 用 flushSync），
 * 并且三页用月份做 key，这样翻过来的那一页还是同一个元素，不会闪。
 */

/** 用户在设置里选的翻页效果：turn 翻页（默认）、slide 平移 */
export type PagerKind = 'turn' | 'slide';

export interface MonthPager {
  /** 1 = 下个月，-1 = 上个月。上一次还没翻完时，先立刻翻完它 */
  go: (direction: 1 | -1) => void;
  /** 正在翻就立刻翻完，并调用 onChange；手指正拖着就放回原处。没在动时什么也不做。返回后页面一定是停稳的 */
  settle: () => void;
  /** 停下并清干净三页上的样式，不调用 onChange */
  destroy: () => void;
}

const TURN_MS = 460;
const SLIDE_MS = 320;
const BACK_MS = 260; // 没滑够，放回去
const LOCK = 8; // 手指移动超过它，才决定是左右翻还是上下滑
const FLICK = 0.35; // px/毫秒，轻轻一甩也算翻

export function attachMonthPager(root: HTMLElement, onChange: (direction: 1 | -1) => void, kind: () => PagerKind = () => 'turn'): MonthPager {
  let position = 0; // -1 = 翻到上个月，0 = 停在这个月，1 = 翻到下个月
  let raf = 0;
  let finish: (() => void) | null = null;
  let drag: { id: number; x: number; y: number; on: boolean; lastX: number; lastT: number; speed: number } | null = null;
  let quietUntil = 0;
  let pressedWhileMoving = false;

  const page = (at: string): HTMLElement | null => root.querySelector<HTMLElement>(`.hd-page[data-at="${at}"]`);

  let shown = ''; // 现在摆的是哪种样子：往哪边翻、哪种效果

  /** 三页恢复原样 */
  const clean = (): void => {
    shown = '';
    for (const el of root.querySelectorAll<HTMLElement>('.hd-page')) {
      // 先读一次再删：样式刚改完就删，Chrome 会留下一个空的 style
      if (el.getAttribute('style') !== null) el.removeAttribute('style');
      for (const child of el.children as HTMLCollectionOf<HTMLElement>) {
        if (child.style.getPropertyValue('--hd-under') === '') continue;
        child.style.removeProperty('--hd-under'); // 里面的样式别的地方也在写，只拿掉自己这一条
        if (child.getAttribute('style') === '') child.removeAttribute('style');
      }
    }
  };
  const rest = (): void => {
    position = 0;
    clean();
    delete root.dataset.moving;
  };

  const paint = (p: number): void => {
    position = p;
    const [prev, now, next] = [page('prev'), page('now'), page('next')];
    if (!prev || !now || !next) return;
    const how = kind();
    if (root.dataset.moving !== how) root.dataset.moving = how;
    // 换了方向才重新摆，平常每一帧只改真正在变的几样，日期和日程多时才不卡
    const look = p === 0 ? '' : `${how}${Math.sign(p)}`;
    if (look !== shown) clean();
    shown = look;
    if (p === 0) return; // 刚开始，或手指正好拖回原处
    const other = p > 0 ? next : prev;
    other.style.visibility = 'visible';
    if (how === 'slide') {
      now.style.transform = `translateX(${-p * 100}%)`;
      other.style.transform = `translateX(${(Math.sign(p) - p) * 100}%)`;
      return;
    }
    // 往后翻：这一页掀起来往左翻走，下面露出下个月。往前翻：上个月从左边翻回来盖住
    const top = p > 0 ? now : prev;
    const under = p > 0 ? next : now;
    const gone = p > 0 ? p : 1 + p;
    top.style.zIndex = '2';
    top.style.transform = `perspective(1900px) rotateY(${-gone * 96}deg) skewY(${-gone * 3}deg)`;
    top.style.opacity = String(Math.min(1, (1 - gone) * 7));
    top.style.setProperty('--hd-lift', String(Math.min(1, gone * 8)));
    // 直接写在里面的标题和日期上，写在这一页上就要把每个日期都重算一遍
    for (const child of under.children as HTMLCollectionOf<HTMLElement>) child.style.setProperty('--hd-under', String((1 - gone) * 0.75));
  };

  const run = (to: -1 | 0 | 1, ms: number): void => {
    const from = position;
    const start = performance.now();
    finish = () => {
      cancelAnimationFrame(raf);
      finish = null;
      if (to !== 0) onChange(to);
      rest();
    };
    root.dataset.moving = kind(); // 从第一刻起就算在翻，不等第一帧
    const step = (time: number): void => {
      const t = Math.min(1, Math.max(0, (time - start) / ms));
      if (t >= 1) return finish?.();
      const eased = from === 0 ? (t < 0.5 ? 2 * t * t : 1 - (2 - 2 * t) ** 2 / 2) : 1 - (1 - t) ** 3;
      paint(from + (to - from) * eased);
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
  };

  const settle = (): void => {
    drag = null;
    if (finish) finish();
    else if (root.dataset.moving !== undefined || position !== 0) rest();
  };

  const go = (direction: 1 | -1): void => {
    finish?.();
    drag = null;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      rest();
      onChange(direction);
    } else run(direction, kind() === 'turn' ? TURN_MS : SLIDE_MS);
  };

  const down = (e: PointerEvent): void => {
    pressedWhileMoving = root.dataset.moving !== undefined;
    if (drag || !e.isPrimary || e.button !== 0) return;
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY, on: false, lastX: e.clientX, lastT: e.timeStamp, speed: 0 };
  };
  const move = (e: PointerEvent): void => {
    if (!drag || e.pointerId !== drag.id) return;
    const dx = e.clientX - drag.x;
    if (!drag.on) {
      const dy = Math.abs(e.clientY - drag.y);
      if (Math.max(Math.abs(dx), dy) < LOCK) return;
      if (dy >= Math.abs(dx)) {
        drag = null;
        return;
      }
      finish?.();
      drag.on = true;
      drag.x = e.clientX;
      root.setPointerCapture(e.pointerId);
      return;
    }
    const dt = e.timeStamp - drag.lastT;
    if (dt > 0) drag.speed = 0.6 * ((e.clientX - drag.lastX) / dt) + 0.4 * drag.speed;
    drag.lastX = e.clientX;
    drag.lastT = e.timeStamp;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) position = Math.max(-0.99, Math.min(0.99, -dx / root.clientWidth));
    else paint(Math.max(-0.99, Math.min(0.99, -dx / root.clientWidth)));
  };
  const up = (e: PointerEvent): void => {
    if (!drag || e.pointerId !== drag.id) return;
    const { on, speed, lastT } = drag;
    drag = null;
    if (!on) return;
    quietUntil = e.timeStamp + 350;
    const flick = e.type === 'pointerup' && e.timeStamp - lastT < 120 && Math.abs(speed) > FLICK && Math.sign(speed) === -Math.sign(position);
    const far = e.type === 'pointerup' && Math.abs(position) > 0.3;
    const to = position !== 0 && (flick || far) ? (Math.sign(position) as 1 | -1) : 0;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      position = 0;
      if (to !== 0) onChange(to);
    } else run(to, to === 0 ? BACK_MS : 180 + 160 * (1 - Math.abs(position)));
  };
  // 滑完松手、还在翻、或者翻的时候按下翻完才松手，都不要选中某一天：手指下面的日期可能已经换了
  const click = (e: MouseEvent): void => {
    const moving = root.dataset.moving !== undefined;
    const byPointer = e.detail !== 0 && (pressedWhileMoving || e.timeStamp <= quietUntil);
    if (!moving && !byPointer) return;
    e.preventDefault();
    e.stopPropagation();
  };

  root.addEventListener('pointerdown', down);
  root.addEventListener('pointermove', move);
  root.addEventListener('pointerup', up);
  root.addEventListener('pointercancel', up);
  root.addEventListener('click', click, true);
  return {
    go,
    settle,
    destroy: () => {
      cancelAnimationFrame(raf);
      finish = null;
      drag = null;
      rest();
      root.removeEventListener('pointerdown', down);
      root.removeEventListener('pointermove', move);
      root.removeEventListener('pointerup', up);
      root.removeEventListener('pointercancel', up);
      root.removeEventListener('click', click, true);
    },
  };
}
