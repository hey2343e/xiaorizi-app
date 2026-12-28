/**
 * 月视图：长按一条安排，拖到别的日子（docs/02 §9.9），由设计窗口维护，请不要修改数值。
 *
 * 长按拿起来，点开的那天收回去，安排变成一张小纸片跟着手指走。
 * 停在某一天上一会儿，那天自动展开；松手就挪过去。停在左右边上一会儿，翻到上个月、下个月。
 * 只管手势和样子，改日期、换月、撤销都由调用的人做。结构和接法见 README.md「长按拖动」。
 */
import type { DayOpen } from './dayOpen';

export interface DayDragOptions {
  /** 现在这个月的 attachDayOpen 结果。每次用的时候才问，因为换月后会换一个 */
  day: () => DayOpen | null;
  /** 拿起来了。这时起，原来那条要写 data-lifted */
  onLift: (id: string, date: string) => void;
  /** 在这一天上停够了，马上要展开。返回时这一天必须已经选中，并且列表里放好了 data-ghost 那一条（React 用 flushSync） */
  onShow: (date: string) => void;
  /** 停在边上够久了，翻一个月 */
  onTurn: (direction: 1 | -1) => void;
  /** 松手，挪到 to。返回时新的安排必须已经在 DOM 里（React 用 flushSync） */
  onDrop: (id: string, from: string, to: string) => void;
  /** 没挪：放回原来那天、拖到外面松手、按了 Esc。here 为 true 时原来那天正开着，不用再去翻 */
  onCancel: (from: string, here: boolean) => void;
  /** 小纸片第二行写什么。to 为空表示在外面，松手就不挪了 */
  text: (from: string, to: string | null) => string;
  /** 停多久展开，毫秒。不写就是 700 */
  wait?: () => number;
  /** 能不能翻月。不写就是能 */
  canTurn?: () => boolean;
  /** 没展开就松手，也算挪过去。不写就是算 */
  quick?: () => boolean;
}

const HOLD_MS = 420; // 长按多久拿起来
const SLOP = 8; // 没拿起来之前动了这么多，就是滑动，不是长按
const WAIT_MS = 700;
const FRESH_MS = 1500; // 刚拖出来的这么久以内，经过哪天都不展开。只管展开，松手、翻月照旧
const TURN_AGAIN_MS = 950; // 一直停在边上，隔这么久再翻一个月
const START = 24; // 拿起来以后至少移动这么远，才开始挑日子。原地松手不会挪到手指下面碰巧的那天
const LEAVE = 60; // 展开以后移开这么远，就收回去接着挑
const SETTLE_MS = 380;
const EDGE_LEFT = 34; // 左边周数那一列
const EDGE_RIGHT = 20;
const FLY_MS = 240;

type Spot = { key: string; date?: string; cell?: HTMLElement; turn?: 1 | -1 };

/** root 是 .hd-cal */
export function attachDayDrag(root: HTMLElement, options: DayDragOptions): () => void {
  let press: { id: number; x: number; y: number; row: HTMLElement; timer: number } | null = null;
  let drag: { pointer: number; id: string; from: string; startX: number; startY: number; away: boolean; fresh: number; x: number; y: number; paper: HTMLElement; line: HTMLElement } | null = null;
  let spot: Spot = { key: '' };
  let timer = 0;
  let opened: { date: string; x: number; y: number } | null = null;
  let ready = false; // 那一天收得差不多了，可以看手指下面是哪天了
  let quietUntil = 0;

  const still = (): boolean => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const buzz = (ms: number): void => {
    navigator.vibrate?.(ms); // iPhone 不支持，忽略
  };

  /* ---------- 小纸片 ---------- */
  const makePaper = (row: HTMLElement): { paper: HTMLElement; line: HTMLElement } => {
    const paper = document.createElement('div');
    paper.className = 'hd-drag';
    paper.setAttribute('aria-hidden', 'true');
    const title = document.createElement('b');
    const dot = document.createElement('span');
    dot.className = 'hd-swatch';
    dot.dataset.cat = row.dataset.cat ?? 'gray';
    title.append(dot, row.dataset.title ?? '');
    const line = document.createElement('span');
    paper.append(title, line);
    document.body.append(paper);
    return { paper, line };
  };
  /** 放在手指上方，不被手挡住，也不出屏幕 */
  const place = (): void => {
    if (!drag) return;
    const { offsetWidth: w, offsetHeight: h } = drag.paper;
    const x = Math.max(8, Math.min(window.innerWidth - w - 8, drag.x - w / 2));
    const y = Math.max(8, drag.y - h - 22);
    drag.paper.style.transform = `translate(${x}px, ${y}px)`;
  };
  const fly = (paper: HTMLElement, to: DOMRect | null): void => {
    if (still() || !to) return paper.remove();
    const now = paper.getBoundingClientRect();
    const scale = Math.max(0.3, Math.min(1, to.width / now.width));
    paper.style.transformOrigin = '0 0';
    const end = `translate(${to.left}px, ${to.top}px) scale(${scale})`;
    const move = paper.animate([{ opacity: 1 }, { opacity: 1, offset: 0.55 }, { transform: end, opacity: 0 }], { duration: FLY_MS, easing: 'cubic-bezier(.2, 0, 0, 1)' });
    move.onfinish = move.oncancel = () => paper.remove();
  };

  /* ---------- 手指在哪 ---------- */
  const find = (): Spot => {
    if (!drag) return { key: '' };
    const box = root.getBoundingClientRect();
    const { x, y } = drag;
    if (y >= box.top && y <= box.bottom && (options.canTurn?.() ?? true)) {
      if (x < box.left + EDGE_LEFT && x > box.left - EDGE_LEFT) return { key: 'prev', turn: -1 };
      if (x > box.right - EDGE_RIGHT && x < box.right + EDGE_LEFT) return { key: 'next', turn: 1 };
    }
    if (root.querySelector('.hd-pages[data-moving]')) return { key: 'moving' };
    const cell = document.elementFromPoint(x, y)?.closest<HTMLElement>('.hd-page[data-at="now"] .hd-cell[data-date]');
    return cell && root.contains(cell) ? { key: cell.dataset.date!, date: cell.dataset.date!, cell } : { key: 'out' };
  };
  const mark = (next: Spot): void => {
    if (spot.cell !== next.cell) spot.cell?.removeAttribute('data-over');
    next.cell?.setAttribute('data-over', '');
    if (next.turn) root.dataset.edge = next.key;
    else delete root.dataset.edge;
    spot = next;
    if (!drag) return;
    drag.paper.toggleAttribute('data-out', next.key === 'out');
    // 在边上、正在翻的时候，字不变，免得闪
    if (!next.turn && next.key !== 'moving') drag.line.textContent = options.text(drag.from, next.date ?? null);
  };
  const wait = (): void => {
    window.clearTimeout(timer);
    const { date, turn } = spot;
    if (!date && !turn) {
      // 翻完月、收回去以后手指没动，也要重新看一次下面是哪天
      if (spot.key === 'moving') timer = window.setTimeout(look, 60);
      return;
    }
    const early = date && drag ? drag.fresh - performance.now() : 0; // 还在刚拖出来的那一会儿：一直停着，也要等它过了
    timer = window.setTimeout(() => {
      if (find().key !== spot.key) return look();
      if (turn) {
        options.onTurn(turn);
        timer = window.setTimeout(() => (find().key === spot.key ? wait() : look()), TURN_AGAIN_MS - (options.wait?.() ?? WAIT_MS));
      } else if (date) show(date);
    }, Math.max(options.wait?.() ?? WAIT_MS, early));
  };
  const look = (): void => {
    if (!drag?.away || opened) return;
    const next = find();
    if (next.key === spot.key && next.cell === spot.cell && next.key !== 'moving') return;
    mark(next);
    wait();
  };
  /** 刚拿起来、刚收回去，等那一天收得差不多了再看，不然会选中一个路过的日子 */
  const settle = (): void => {
    ready = false;
    window.clearTimeout(timer);
    timer = window.setTimeout(() => {
      ready = true;
      look();
    }, SETTLE_MS);
  };
  const show = (date: string): void => {
    if (!drag) return;
    const week = Number(spot.cell?.closest<HTMLElement>('.hd-weekrow')?.style.getPropertyValue('--hd-i') ?? 0);
    options.onShow(date);
    options.day()?.open(week);
    opened = { date, x: drag.x, y: drag.y };
    root.removeAttribute('data-turns'); // 展开着不翻月，两边的小标签先收起来
    buzz(8);
  };

  /* ---------- 拿起、移动、放下 ---------- */
  const drop = (): void => {
    window.clearTimeout(press?.timer);
    press?.row.removeAttribute('data-holding');
    press = null;
  };
  const lift = (): void => {
    if (!press) return;
    const { id, x, y, row } = press;
    const from = row.closest<HTMLElement>('.hd-dayview')?.dataset.date;
    drop();
    if (!from || !row.isConnected) return;
    drag = { pointer: id, id: row.dataset.event ?? '', from, startX: x, startY: y, away: false, fresh: 0, x, y, ...makePaper(row) };
    drag.line.textContent = options.text(from, from);
    place();
    if (!still()) drag.paper.animate([{ opacity: 0, scale: 1.15 }, { opacity: 1, scale: 1 }], { duration: 160, easing: 'cubic-bezier(.2, 0, 0, 1)' });
    buzz(12);
    root.dataset.dragging = '';
    document.documentElement.dataset.picking = ''; // 底部的提示条先不挡手指，它下面的日子也挑得到
    root.toggleAttribute('data-turns', options.canTurn?.() ?? true);
    spot = { key: '' };
    opened = null;
    options.onLift(drag.id, from);
    options.day()?.close();
    settle();
  };
  /** 收拾干净，返回小纸片，由调用的人决定飞去哪 */
  const finish = (): HTMLElement | null => {
    const paper = drag?.paper ?? null;
    window.clearTimeout(timer);
    mark({ key: '' });
    drag = null;
    opened = null;
    delete root.dataset.dragging;
    delete document.documentElement.dataset.picking;
    root.removeAttribute('data-turns');
    return paper;
  };
  const cancel = (): void => {
    if (!drag) return;
    const { from } = drag;
    const here = opened?.date === from;
    const paper = finish();
    paper?.animate([{ opacity: 1 }, { opacity: 0 }], { duration: still() ? 0 : 160 }).finished.finally(() => paper.remove());
    options.onCancel(from, here);
  };
  const put = (): void => {
    if (!drag) return;
    if (!drag.away) return cancel();
    if (!opened) mark(find());
    const to = opened?.date ?? ((options.quick?.() ?? true) ? spot.date : undefined);
    if (!to || to === drag.from) return cancel();
    const { id, from } = drag;
    const ghost = opened ? root.querySelector<HTMLElement>('[data-ghost]') : null;
    ghost?.scrollIntoView({ block: 'nearest' });
    const target = ghost ?? spot.cell?.querySelector('.hd-cell__bars') ?? spot.cell;
    const box = target?.getBoundingClientRect() ?? null;
    const paper = finish();
    options.onDrop(id, from, to);
    if (paper) fly(paper, box);
  };

  const down = (e: PointerEvent): void => {
    if (drag) return e.stopPropagation(); // 拖着的时候，另一根手指不管用
    drop();
    if (e.isPrimary) quietUntil = 0; // 新按下来的一下，照常能点；只吞拖完松手带出来的那次
    if (!e.isPrimary || e.button !== 0) return;
    const target = e.target as Element;
    const row = target.closest<HTMLElement>('.hd-dayview__list > [data-event]');
    if (!row || !root.contains(row) || root.querySelector('.hd-days[data-moving]')) return;
    if (target.closest('.hd-check, .hd-swipe__actions, .hd-swipe[data-open]')) return;
    press = { id: e.pointerId, x: e.clientX, y: e.clientY, row, timer: window.setTimeout(lift, HOLD_MS) };
    row.setAttribute('data-holding', '');
  };
  const move = (e: PointerEvent): void => {
    if (press && e.pointerId === press.id) {
      if (Math.hypot(e.clientX - press.x, e.clientY - press.y) > SLOP) drop();
      return;
    }
    if (!drag) return;
    e.stopPropagation(); // 不让左滑、下拉、翻月也跟着动
    if (e.pointerId !== drag.pointer) return;
    drag.x = e.clientX;
    drag.y = e.clientY;
    place();
    if (!drag.away) {
      if (Math.hypot(drag.x - drag.startX, drag.y - drag.startY) < START) return;
      drag.away = true;
      drag.fresh = performance.now() + FRESH_MS;
    }
    if (opened) {
      if (Math.hypot(drag.x - opened.x, drag.y - opened.y) < LEAVE) return;
      opened = null;
      root.toggleAttribute('data-turns', options.canTurn?.() ?? true);
      mark({ key: '' });
      options.day()?.close();
      settle();
      return;
    }
    if (ready) look();
  };
  const up = (e: PointerEvent): void => {
    if (press && e.pointerId === press.id) return drop();
    if (!drag || e.pointerId !== drag.pointer) return;
    quietUntil = performance.now() + 350;
    if (e.type === 'pointerup') put();
    else cancel();
  };
  const click = (e: MouseEvent): void => {
    if (e.detail === 0 || performance.now() > quietUntil) return;
    quietUntil = 0;
    e.preventDefault();
    e.stopPropagation();
  };
  const key = (e: KeyboardEvent): void => {
    if (!drag || e.key !== 'Escape') return;
    e.preventDefault();
    e.stopPropagation();
    quietUntil = performance.now() + 2000; // 手指还按着，之后松开不算点
    cancel();
  };
  // 拿起来以后不让浏览器滚动；长按不弹出系统菜单
  const hold = (e: TouchEvent): void => {
    if (drag && e.cancelable) e.preventDefault();
  };
  const menu = (e: Event): void => {
    if (press || drag) e.preventDefault();
  };

  document.addEventListener('pointerdown', down, true);
  document.addEventListener('pointermove', move, true);
  document.addEventListener('pointerup', up, true);
  document.addEventListener('pointercancel', up, true);
  document.addEventListener('click', click, true);
  document.addEventListener('keydown', key, true);
  document.addEventListener('contextmenu', menu, true);
  root.addEventListener('touchmove', hold, { capture: true, passive: false });

  return () => {
    drop();
    finish()?.remove();
    document.removeEventListener('pointerdown', down, true);
    document.removeEventListener('pointermove', move, true);
    document.removeEventListener('pointerup', up, true);
    document.removeEventListener('pointercancel', up, true);
    document.removeEventListener('click', click, true);
    document.removeEventListener('keydown', key, true);
    document.removeEventListener('contextmenu', menu, true);
    root.removeEventListener('touchmove', hold, true);
  };
}
