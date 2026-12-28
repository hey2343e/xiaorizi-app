/**
 * 列表里拖动排序（docs/02 §9.10），由设计窗口维护，请不要修改数值。
 *
 * 按住右边三条线（.hd-handle）往上下拖，这一行变成一张纸片跟着手指，别的行让开；松手落进空位。
 * 只管手势和样子，存顺序由调用的人做。结构和接法见 README.md「习惯管理」。
 */

export interface RowSortOptions {
  /** 从第几个挪到第几个，都从 0 数。返回时新的顺序必须已经在 DOM 里（React 用 flushSync） */
  onSort: (from: number, to: number) => void;
}

const LAND_MS = 200; // 松手后落进空位
const EDGE = 72; // 离滚动区域上下边这么近，自己滚
const SPEED = 9; // 每帧最多滚多少
const EASE = 'cubic-bezier(.2, 0, 0, 1)';

interface Drag {
  pointer: number;
  row: HTMLElement;
  rows: HTMLElement[];
  tops: number[]; // 每行原来的位置，从列表上边量
  heights: number[];
  from: number;
  to: number;
  startY: number;
  y: number;
  scroll: number; // 拿起来时滚到哪
  frame: number;
}

function scrollerOf(el: HTMLElement): HTMLElement {
  for (let p = el.parentElement; p; p = p.parentElement) {
    if (/(auto|scroll)/.test(getComputedStyle(p).overflowY)) return p;
  }
  return document.scrollingElement as HTMLElement;
}

/** list 是 .hd-card--list，直接的子元素是 .hd-row，每行里有一个 button.hd-handle */
export function attachRowSort(list: HTMLElement, options: RowSortOptions): () => void {
  let drag: Drag | null = null;
  let landing: { finish: () => void } | null = null;
  const rowsNow = (): HTMLElement[] => [...list.children].filter((c): c is HTMLElement => c instanceof HTMLElement && c.querySelector('.hd-handle') !== null);
  const calm = (): boolean => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

  const clean = (rows: HTMLElement[]): void => {
    for (const r of rows) {
      r.style.removeProperty('transform');
      r.style.removeProperty('transition');
      if (!r.getAttribute('style')) r.removeAttribute('style');
      delete r.dataset.lifted;
      delete r.dataset.top;
    }
    delete list.dataset.sorting;
  };

  /** 这一行现在应该落在哪：松手后要移动多远 */
  const slot = (d: Drag): number => {
    let by = 0;
    if (d.to > d.from) for (let i = d.from + 1; i <= d.to; i++) by += d.heights[i] ?? 0;
    else for (let i = d.to; i < d.from; i++) by -= d.heights[i] ?? 0;
    return by;
  };

  const place = (d: Drag): void => {
    const box = scrollerOf(list);
    const height = d.heights[d.from] ?? 0;
    const top0 = d.tops[d.from] ?? 0;
    const last = d.rows.length - 1;
    const low = (d.tops[0] ?? 0) - top0 - 10;
    const high = (d.tops[last] ?? 0) + (d.heights[last] ?? 0) - height - top0 + 10;
    const by = Math.max(low, Math.min(high, d.y - d.startY + box.scrollTop - d.scroll));
    d.row.style.transform = `translateY(${by.toFixed(1)}px)`;
    // 往下拖：下边越过谁的中线就换；往上拖：上边越过谁的中线就换
    let to = d.from;
    for (let i = d.from + 1; i <= last; i++) if (top0 + by + height > (d.tops[i] ?? 0) + (d.heights[i] ?? 0) / 2) to = i;
    for (let i = d.from - 1; i >= 0; i--) if (top0 + by < (d.tops[i] ?? 0) + (d.heights[i] ?? 0) / 2) to = i;
    if (to === d.to) return;
    d.to = to;
    d.rows.forEach((r, i) => {
      if (i === d.from) return;
      const move = i > d.from && i <= to ? -height : i < d.from && i >= to ? height : 0;
      r.style.transform = move ? `translateY(${move}px)` : 'none';
      r.toggleAttribute('data-top', d.from === 0 && i === 1 && to > 0); // 暂时排到第一个，上面不画线
    });
  };

  const tick = (): void => {
    const d = drag;
    if (!d) return;
    const box = scrollerOf(list);
    const page = box === document.scrollingElement;
    const r = page ? { top: 0, bottom: window.innerHeight } : box.getBoundingClientRect();
    const up = r.top + EDGE - d.y;
    const down = d.y - (r.bottom - EDGE);
    const by = up > 0 ? -Math.min(1, up / EDGE) * SPEED : down > 0 ? Math.min(1, down / EDGE) * SPEED : 0;
    if (by) {
      box.scrollTop += by;
      place(d);
    }
    d.frame = requestAnimationFrame(tick);
  };

  const release = (keep: boolean): void => {
    const d = drag;
    if (!d) return;
    drag = null;
    cancelAnimationFrame(d.frame);
    if (!keep) {
      d.to = d.from;
      for (const r of d.rows) if (r !== d.row) { r.style.transform = 'none'; delete r.dataset.top; }
    }
    let timer = 0;
    const finish = (): void => {
      window.clearTimeout(timer);
      landing = null;
      clean(d.rows);
      if (d.to !== d.from) options.onSort(d.from, d.to);
    };
    if (calm()) return finish();
    d.row.style.transition = `transform ${LAND_MS}ms ${EASE}`;
    d.row.style.transform = `translateY(${slot(d)}px)`;
    timer = window.setTimeout(finish, LAND_MS);
    landing = { finish };
  };

  const down = (e: PointerEvent): void => {
    const grip = e.target instanceof Element ? e.target.closest<HTMLButtonElement>('.hd-handle') : null;
    if (!grip || grip.disabled || drag || !e.isPrimary || e.button !== 0) return;
    landing?.finish();
    const rows = rowsNow();
    const from = rows.findIndex((r) => r.contains(grip));
    const row = rows[from];
    if (!row || rows.length < 2) return;
    try { grip.setPointerCapture(e.pointerId); } catch { /* 已经松手了 */ }
    const base = list.getBoundingClientRect().top;
    const boxes = rows.map((r) => r.getBoundingClientRect());
    drag = { pointer: e.pointerId, row, rows, tops: boxes.map((b) => b.top - base), heights: boxes.map((b) => b.height), from, to: from, startY: e.clientY, y: e.clientY, scroll: scrollerOf(list).scrollTop, frame: 0 };
    list.dataset.sorting = '';
    row.dataset.lifted = '';
    navigator.vibrate?.(10);
    drag.frame = requestAnimationFrame(tick);
  };
  const move = (e: PointerEvent): void => {
    if (!drag || e.pointerId !== drag.pointer) return;
    drag.y = e.clientY;
    place(drag);
  };
  const up = (e: PointerEvent): void => { if (drag && e.pointerId === drag.pointer) release(true); };
  const cancel = (e: PointerEvent): void => { if (drag && e.pointerId === drag.pointer) release(false); };

  /** 键盘：停在三条线上，按上下键挪一格 */
  const key = (e: KeyboardEvent): void => {
    if (e.key === 'Escape' && drag) { e.preventDefault(); e.stopPropagation(); release(false); return; }
    const grip = e.target instanceof Element ? e.target.closest<HTMLButtonElement>('.hd-handle') : null;
    if (!grip || drag || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
    e.preventDefault();
    landing?.finish();
    const rows = rowsNow();
    const from = rows.findIndex((r) => r.contains(grip));
    const to = from + (e.key === 'ArrowUp' ? -1 : 1);
    if (from < 0 || to < 0 || to >= rows.length) return;
    options.onSort(from, to);
    grip.focus(); // 换了位置，焦点会掉
  };

  list.addEventListener('pointerdown', down);
  list.addEventListener('pointermove', move);
  list.addEventListener('pointerup', up);
  list.addEventListener('pointercancel', cancel);
  document.addEventListener('keydown', key, true);
  return () => {
    list.removeEventListener('pointerdown', down);
    list.removeEventListener('pointermove', move);
    list.removeEventListener('pointerup', up);
    list.removeEventListener('pointercancel', cancel);
    document.removeEventListener('keydown', key, true);
    if (drag) { cancelAnimationFrame(drag.frame); clean(drag.rows); drag = null; }
    landing?.finish();
  };
}
