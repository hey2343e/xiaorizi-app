/**
 * 选项按钮的动效（docs/02 §11.3），由设计窗口维护，请不要修改数值。
 * 不依赖框架：监听选项的 data-state 变化自动播放，点击、键盘、程序切换都有效。
 * 静态样子由 handdrawn.css 决定，所以没有这段代码时选中状态也是对的。
 */

const DROP_MS = 540;
const DROP_EASING = 'cubic-bezier(.45,.05,.25,1)';
const POP_MS = 280;
const POP_EASING = 'cubic-bezier(.3,1.6,.5,1)';

const SELECTED = '[data-state="checked"],[data-state="on"]';

function reducedMotion(): boolean {
  return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
}

/**
 * 单选组、分段切换：墨滴滑动。group 是带 .hd-options 的容器。
 * 返回停止函数，组件卸载时调用。
 */
export function attachInkDrop(group: HTMLElement): () => void {
  const find = (): HTMLElement | null => group.querySelector<HTMLElement>(SELECTED);
  let current = find();
  let stop: (() => void) | null = null;

  const observer = new MutationObserver(() => {
    const next = find();
    if (!next || next === current) return; // Radix 会先取消旧的再选中新的，中间没有选中项时先等
    const previous = current;
    current = next;
    stop?.();
    stop = previous?.isConnected ? slide(group, previous, next) : null;
  });
  observer.observe(group, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-state'] });

  return () => {
    observer.disconnect();
    stop?.();
  };
}

/** 多选组：选中时弹一下。返回停止函数，组件卸载时调用。 */
export function attachPop(group: HTMLElement): () => void {
  const observer = new MutationObserver((records) => {
    if (reducedMotion()) return;
    for (const { target, oldValue } of records) {
      if (!(target instanceof HTMLElement) || !target.matches(SELECTED)) continue;
      if (oldValue === target.dataset.state || typeof target.animate !== 'function') continue;
      target.animate(
        [{ transform: 'scale(1)' }, { transform: 'scale(1.1)', offset: 0.4 }, { transform: 'scale(1)' }],
        { duration: POP_MS, easing: POP_EASING },
      );
    }
  });
  observer.observe(group, { subtree: true, attributes: true, attributeOldValue: true, attributeFilter: ['data-state'] });
  return () => observer.disconnect();
}

function slide(group: HTMLElement, from: HTMLElement, to: HTMLElement): (() => void) | null {
  if (reducedMotion() || typeof to.animate !== 'function') return null;
  if (from.offsetTop !== to.offsetTop) return null; // 不在同一行：直接跳过去

  const a = { left: from.offsetLeft, width: from.offsetWidth };
  const b = { left: to.offsetLeft, width: to.offsetWidth };
  const right = b.left > a.left;
  const stretchLeft = right ? a.left : b.left;
  const stretchWidth = right ? b.left + b.width - a.left : a.left + a.width - b.left;

  // 令牌颜色从容器上读，换主题、花期都对
  const style = getComputedStyle(group);
  const ink = style.getPropertyValue('--ink').trim();
  const onInk = style.getPropertyValue('--on-ink').trim();

  const drop = document.createElement('span');
  drop.className = 'hd-ink-drop';
  drop.setAttribute('aria-hidden', 'true');
  drop.style.top = `${to.offsetTop}px`;
  drop.style.height = `${to.offsetHeight}px`;
  group.appendChild(drop);
  group.setAttribute('data-ink-moving', '');

  const px = (left: number, width: number) => ({ left: `${left}px`, width: `${width}px` });
  const move = drop.animate(
    [
      { ...px(a.left, a.width), transform: 'scaleY(1)' },
      { ...px(stretchLeft, stretchWidth), transform: 'scaleY(.74)', offset: 0.38 },
      { ...px(b.left - (right ? 5 : 3), b.width + 8), transform: 'scaleY(1.08)', offset: 0.72 },
      { ...px(b.left, b.width), transform: 'scaleY(1)' },
    ],
    { duration: DROP_MS, easing: DROP_EASING, fill: 'both' },
  );
  // 文字换色：墨块离开旧选项后变回墨色，到达新选项时变浅
  const texts = [
    from.animate([{ color: onInk }, { color: onInk }], { duration: 110 }),
    to.animate([{ color: ink }, { color: ink }], { duration: 190 }),
  ];

  let done = false;
  const finish = (): void => {
    if (done) return;
    done = true;
    // 先让新选项直接变成墨色（关着过渡），再移走墨块；否则会露出一下纸色，看起来像闪白
    group.setAttribute('data-ink-moving', 'end');
    void to.offsetWidth;
    move.cancel();
    texts.forEach((t) => t.cancel());
    drop.remove();
    requestAnimationFrame(() => {
      if (group.getAttribute('data-ink-moving') === 'end') group.removeAttribute('data-ink-moving');
    });
  };
  move.onfinish = finish;
  return finish;
}
