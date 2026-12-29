/**
 * 列表里的行换位置时慢慢挪过去（docs/02 §9.10），由设计窗口维护，请不要修改数值。
 *
 * 打完卡、今天页做完日程，等横线划完，这一行沉到没做的下面；收起来时朝着「打完的」「做完的」那一行淡掉。
 * 什么时候换由调用的人定，这里只管换的时候怎么动。接法见 README.md「习惯管理」。
 */

/** 最后一次点完，等这么久再挪：横线正好划完，连着点几个时不会在手指底下乱跳 */
export const SETTLE_WAIT = 1300;
const MOVE_MS = 360;
const EASE = 'cubic-bezier(.3, 0, .1, 1)';

/**
 * list 是 .hd-card--list，直接的子元素是一行一行的。
 * change 返回时新的顺序必须已经在 DOM 里（React 用 flushSync），留下来的行要是原来的元素（用 key）。
 */
export function settleRows(list: HTMLElement, change: () => void): void {
  const calm = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
  if (calm || typeof list.animate !== 'function') {
    change();
    return;
  }
  const rows = (): HTMLElement[] => [...list.children].filter((c): c is HTMLElement => c instanceof HTMLElement && !c.hasAttribute('data-leaving'));
  const before = new Map(rows().map((r) => [r, r.offsetTop + shift(r)]));
  const copies = new Map([...before.keys()].map((r) => [r, r.cloneNode(true) as HTMLElement]));
  const boxes = new Map([...before.keys()].map((r) => [r, { left: r.offsetLeft, width: r.offsetWidth }]));
  const tall = list.offsetHeight;
  change();
  for (const a of list.getAnimations()) a.cancel();
  if (list.offsetHeight !== tall) list.animate([{ height: `${tall}px` }, { height: `${list.offsetHeight}px` }], { duration: MOVE_MS, easing: EASE });
  const after = rows();
  const fold = after.find((r) => r.hasAttribute('data-fold'));
  for (const r of after) {
    const old = before.get(r);
    for (const a of r.getAnimations()) a.cancel();
    if (old === undefined) r.animate([{ opacity: 0 }, { opacity: 1 }], { duration: MOVE_MS, easing: 'ease-out' });
    else if (old !== r.offsetTop) r.animate([{ transform: `translateY(${old - r.offsetTop}px)` }, { transform: 'none' }], { duration: MOVE_MS, easing: EASE });
  }
  // 收成一行的：留一个影子，朝那一行淡掉
  for (const [r, top] of before) {
    if (r.isConnected || r.hasAttribute('data-fold')) continue;
    const copy = copies.get(r)!;
    const box = boxes.get(r)!;
    copy.setAttribute('data-leaving', '');
    copy.setAttribute('aria-hidden', 'true');
    copy.inert = true;
    copy.style.cssText = `position:absolute;z-index:-1;top:${top}px;left:${box.left}px;width:${box.width}px;pointer-events:none`;
    list.append(copy);
    const by = fold ? Math.min(60, Math.max(-60, fold.offsetTop - top)) : 0;
    copy.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: `translateY(${by}px)` }], { duration: MOVE_MS * 0.7, easing: EASE, fill: 'forwards' }).finished.then(() => copy.remove(), () => copy.remove());
  }
}

/** 上一次还没挪完：从现在看到的位置接着挪 */
function shift(row: HTMLElement): number {
  const t = getComputedStyle(row).transform;
  return t === 'none' ? 0 : new DOMMatrixReadOnly(t).m42;
}
