/**
 * 日视图、周视图最上面那几条（全天的、截止的）能往上收、往下拉（docs/02 §9.6），由设计窗口维护，请不要修改数值。
 *
 * 结构：.hd-time 里每一页 .hd-fold > .hd-tops，下面的 .hd-frame 里放 button.hd-grip > i + span。
 * 按住短横线上下拖，停在哪就露多少；轻点一下全收、再点全露。三页一样高，翻页时不会跳。
 */

/** 露多少 px；null = 有几条露几条（最多半屏） */
export type TopsHeight = number | null;
/** 第一次用时露三条：字是平常大小时正好这么高。字调大了，这个数也按三条算，不按 px */
export const DEFAULT_TOPS_HEIGHT = 124;

export interface TopsPull {
  /** 每次渲染后调用：重算每一页还有几条没露出来 */
  sync: () => void;
  destroy: () => void;
}

const STICK = 10; // 离全收、全露这么近，就算到头
const TAP = 5; // 手指没挪过这么多，算轻点
const STEP = 40; // 键盘上下键一次挪这么多
const MS = 220;

export function attachTopsPull(root: HTMLElement, options: { height: TopsHeight; onHeight: (height: TopsHeight) => void }): TopsPull {
  let height = options.height;
  let drag: { id: number; y: number; grip: HTMLElement; fold: HTMLElement; from: number; most: number; moved: boolean } | null = null;
  let sliding: { fold: HTMLElement; play: Animation } | null = null; // 轻点以后正在自己收、自己放
  let quiet = false; // 刚拖完，跟着来的那一下点击不算

  /** 三条现在有多高：一条 2.25rem，中间和上下的空一共 16px */
  const three = (): number => Math.round(6.75 * (parseFloat(getComputedStyle(document.documentElement).fontSize) || 16) + 16);
  const folds = (): HTMLElement[] => [...root.querySelectorAll<HTMLElement>('.hd-pages > .hd-page > .hd-fold')];
  const gripOf = (fold: HTMLElement): HTMLElement | null => fold.parentElement?.querySelector<HTMLElement>('.hd-grip') ?? null;
  const still = (): boolean => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

  // 字调大调小、屏幕变了，也要重新算
  const size = typeof ResizeObserver === 'function' ? new ResizeObserver(() => sync()) : null;
  const seen = new Set<Element>();
  const watch = (): void => {
    const list = new Set<Element>([root, ...folds().flatMap((fold) => [...fold.children])]);
    for (const el of seen) if (!list.has(el) && seen.delete(el)) size?.unobserve(el);
    for (const el of list) if (!seen.has(el) && seen.add(el)) size?.observe(el);
  };

  /** 有几条、露了几条：露出不到一半的算没露出来 */
  const count = (fold: HTMLElement): void => {
    const grip = gripOf(fold);
    if (!grip) return;
    const line = fold.getBoundingClientRect().top + fold.clientHeight;
    let all = 0;
    let hidden = 0;
    for (const el of fold.querySelectorAll<HTMLElement>('.hd-top, .hd-bar, .hd-cell__more')) {
      const n = Number(el.dataset.n ?? 1);
      const box = el.getBoundingClientRect();
      all += n;
      if (box.top + box.height / 2 + fold.scrollTop > line) hidden += n;
    }
    const text = hidden === 0 ? '' : hidden === all ? `收着 ${all} 条` : `还有 ${hidden} 条`;
    const label = grip.querySelector('span');
    if (label && label.textContent !== text) label.textContent = text;
    // 一样就不写：写了会让备好的翻页纸以为页面变了，白白重做
    const set = (name: string, value: string): void => {
      if (grip.getAttribute(name) !== value) grip.setAttribute(name, value);
    };
    set('aria-expanded', String(hidden < all));
    set('aria-label', `全天的和截止的，${text || `${all} 条都露着`}`);
  };
  const sync = (): void => {
    watch();
    if (height === null) root.style.removeProperty('--hd-fold');
    else root.style.setProperty('--hd-fold', `${height === DEFAULT_TOPS_HEIGHT ? three() : height}px`);
    // 正滑着的那一页，这时的高度是半路上的，数出来不对：等它停下来再数
    if (!drag) for (const fold of folds()) if (fold !== sliding?.fold) count(fold);
  };
  const settle = (next: TopsHeight): void => {
    height = next;
    sync();
    options.onHeight(next);
  };
  /** 全收或全露，滑过去 */
  const slide = (fold: HTMLElement, next: TopsHeight): void => {
    const from = fold.offsetHeight;
    // 还没滑完又点了一下：先停掉上一次的，不然量到的是半路上的高度
    const last = sliding;
    sliding = null;
    last?.play.cancel();
    settle(next);
    const to = fold.offsetHeight;
    if (from === to || still()) return;
    const play = fold.animate([{ height: `${from}px`, maxHeight: '50%' }, { height: `${to}px`, maxHeight: '50%' }], { duration: MS, easing: 'cubic-bezier(.3, .7, .3, 1)' });
    sliding = { fold, play };
    play.onfinish = play.oncancel = () => {
      if (sliding?.play !== play) return;
      sliding = null;
      count(fold);
    };
  };

  const down = (e: PointerEvent): void => {
    const grip = (e.target as Element).closest<HTMLElement>('.hd-grip');
    const fold = grip?.closest('.hd-page')?.querySelector<HTMLElement>('.hd-fold');
    if (!grip || !fold || !root.contains(grip)) return;
    e.stopImmediatePropagation(); // 不要当成翻页、拖画布
    if (drag || !e.isPrimary || e.button !== 0) return;
    quiet = false;
    const from = fold.offsetHeight;
    fold.style.maxHeight = '50%';
    const most = fold.offsetHeight;
    fold.style.maxHeight = `${from}px`;
    drag = { id: e.pointerId, y: e.clientY, grip, fold, from, most, moved: false };
    grip.setPointerCapture(e.pointerId);
  };
  const move = (e: PointerEvent): void => {
    if (!drag || e.pointerId !== drag.id) return;
    e.stopImmediatePropagation();
    const dy = e.clientY - drag.y;
    if (!drag.moved && Math.abs(dy) < TAP) return;
    drag.moved = true;
    drag.grip.dataset.held = '';
    drag.fold.style.maxHeight = `${Math.max(0, Math.min(drag.most, drag.from + dy))}px`;
    count(drag.fold);
  };
  // 告诉浏览器这一下归我们管。不说的话，Chrome 会以为页面还在惯性滑动，约 1 秒里点哪里都没反应
  const claim = (e: TouchEvent): void => {
    if (drag?.moved && e.cancelable) e.preventDefault();
  };
  const up = (e: PointerEvent): void => {
    if (!drag || e.pointerId !== drag.id) return;
    e.stopImmediatePropagation();
    const { fold, grip, most, moved } = drag;
    drag = null;
    delete grip.dataset.held;
    const now = fold.offsetHeight;
    fold.style.removeProperty('max-height');
    if (!moved) return;
    quiet = true;
    settle(now >= most - STICK ? null : now <= STICK ? 0 : Math.round(now));
  };
  const click = (e: MouseEvent): void => {
    const grip = (e.target as Element).closest<HTMLElement>('.hd-grip');
    const fold = grip?.closest('.hd-page')?.querySelector<HTMLElement>('.hd-fold');
    if (!fold) return;
    e.stopImmediatePropagation();
    const skip = quiet && e.detail !== 0; // 触摸拖完不会跟来点击，别把后面按键盘的那次吞了
    quiet = false;
    if (!skip) slide(fold, (sliding?.fold === fold ? height !== 0 : fold.offsetHeight > 0) ? 0 : null);
  };
  const key = (e: KeyboardEvent): void => {
    const fold = (e.target as Element).closest('.hd-grip')?.closest('.hd-page')?.querySelector<HTMLElement>('.hd-fold');
    if (!fold || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
    e.preventDefault();
    const next = fold.offsetHeight + (e.key === 'ArrowDown' ? STEP : -STEP);
    settle(next >= fold.scrollHeight ? null : Math.max(0, next));
  };

  // 在外层先接住，翻页和拖画布才不会跟着动。拖画布（dayTimeline.ts）也接在这一层，所以要比它先接上
  root.addEventListener('pointerdown', down, true);
  root.addEventListener('pointermove', move, true);
  root.addEventListener('pointerup', up, true);
  root.addEventListener('pointercancel', up, true);
  root.addEventListener('touchmove', claim, { passive: false });
  root.addEventListener('click', click, true);
  root.addEventListener('keydown', key);
  sync();
  return {
    sync,
    destroy: () => {
      drag = null;
      sliding = null;
      size?.disconnect();
      root.style.removeProperty('--hd-fold');
      root.removeEventListener('pointerdown', down, true);
      root.removeEventListener('pointermove', move, true);
      root.removeEventListener('pointerup', up, true);
      root.removeEventListener('pointercancel', up, true);
      root.removeEventListener('touchmove', claim);
      root.removeEventListener('click', click, true);
      root.removeEventListener('keydown', key);
    },
  };
}
