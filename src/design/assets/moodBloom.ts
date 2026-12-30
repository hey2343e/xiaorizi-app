/**
 * 心情花盘（docs/02 §10.1），由设计窗口维护，请不要修改数值。
 *
 * 以手指为中心开出一朵花，每片花瓣一种心情，中间是「取消」。可以点开再选，也可以按着滑到一片上松手。
 * 只管位置、手势和键盘，存什么由调用的人做。结构和接法见 README.md「月经记录」。
 */

const REACH = 156; // 花心离屏幕边至少这么远，花瓣才不会出去
const CORE = 34; // 离花心这么近算「取消」
const SLIDE = 14; // 挪过这么多才算滑着选
const WIDTH = 84; // 7 片时一片多宽

/** 花心放在哪：尽量在手指下面，靠边时往里挪。box 是能用的范围，平时就是整个屏幕 */
export function placeBloom(x: number, y: number, box: { left: number; top: number; right: number; bottom: number }): { x: number; y: number } {
  const clamp = (v: number, from: number, to: number): number => (from > to ? (from + to) / 2 : Math.min(Math.max(v, from), to));
  return { x: clamp(x, box.left + REACH, box.right - REACH), y: clamp(y, box.top + REACH, box.bottom - REACH) };
}

/** 从花心挪了 dx、dy，手指在第几片上（正上方是 0，顺时针数）；在中间是 -1 */
export function petalAt(dx: number, dy: number, count: number): number {
  if (Math.hypot(dx, dy) < CORE) return -1;
  return (Math.round(Math.atan2(dx, -dy) / ((2 * Math.PI) / count)) + count) % count;
}

/** 一片花瓣多宽。最多 8 片，多了就窄一点 */
export function petalWidth(count: number): number {
  return Math.round(WIDTH * Math.min(1, 7 / count));
}

export interface MoodBloomOptions {
  /** 选了第几片 */
  onPick: (index: number) => void;
  /** 不选，关掉 */
  onClose: () => void;
}

/**
 * 花盘出现以后接上。bloom 是 .hd-bloom，里面的 .hd-petal 按顺序放，还有一个 .hd-bloom__core。
 * 手指还按着时，把按下的那根（pointerId）和位置传进来，就能接着滑过去选；已经松开就不传。
 */
export function attachMoodBloom(bloom: HTMLElement, options: MoodBloomOptions, held?: { id: number; x: number; y: number }): () => void {
  const petals = [...bloom.querySelectorAll<HTMLElement>('.hd-petal')];
  const core = bloom.querySelector<HTMLElement>('.hd-bloom__core');
  const box = core?.getBoundingClientRect();
  const center = box ? { x: box.left + box.width / 2, y: box.top + box.height / 2 } : { x: 0, y: 0 };
  let hot = -1;
  let sliding = false;
  let finger = held ?? null;

  const light = (index: number): void => {
    if (index === hot) return;
    hot = index;
    bloom.toggleAttribute('data-picking', index >= 0);
    petals.forEach((p, i) => p.toggleAttribute('data-hot', i === index));
    if (index >= 0) try { navigator.vibrate?.(8); } catch { /* iPhone 没有震动 */ }
  };
  const move = (e: PointerEvent): void => {
    if (!finger || e.pointerId !== finger.id) {
      if (e.pointerType === 'mouse') light(petals.findIndex((p) => p.contains(e.target as Node)));
      return;
    }
    if (!sliding && Math.hypot(e.clientX - finger.x, e.clientY - finger.y) < SLIDE) return;
    sliding = true;
    light(petalAt(e.clientX - center.x, e.clientY - center.y, petals.length));
  };
  const up = (e: PointerEvent): void => {
    if (!finger || e.pointerId !== finger.id) return;
    finger = null;
    if (!sliding || e.type === 'pointercancel') return;
    if (hot >= 0) options.onPick(hot);
    else options.onClose();
  };
  const click = (e: MouseEvent): void => {
    if (sliding && e.detail !== 0) return; // 滑着选过了，松手带出来的那一下不算
    const index = petals.findIndex((p) => p.contains(e.target as Node));
    if (index >= 0) options.onPick(index);
    else options.onClose();
  };
  const key = (e: KeyboardEvent): void => {
    const all = core ? [...petals, core] : petals;
    const now = all.indexOf(document.activeElement as HTMLElement);
    if (e.key === 'Escape') options.onClose();
    else if (e.key === 'Tab') all[(now + (e.shiftKey ? -1 : 1) + all.length) % all.length]?.focus();
    else if (/^Arrow(Right|Down)$/.test(e.key)) petals[(now < petals.length ? now + 1 : 0) % petals.length]?.focus();
    else if (/^Arrow(Left|Up)$/.test(e.key)) petals[(now > 0 ? now - 1 : petals.length - 1) % petals.length]?.focus();
    else return;
    e.preventDefault();
    e.stopPropagation();
  };
  const menu = (e: Event): void => e.preventDefault();

  document.addEventListener('pointermove', move);
  document.addEventListener('pointerup', up);
  document.addEventListener('pointercancel', up);
  document.addEventListener('keydown', key, true);
  bloom.addEventListener('click', click);
  bloom.addEventListener('contextmenu', menu);
  (petals.find((p) => p.getAttribute('aria-pressed') === 'true') ?? petals[0])?.focus({ preventScroll: true });

  return () => {
    document.removeEventListener('pointermove', move);
    document.removeEventListener('pointerup', up);
    document.removeEventListener('pointercancel', up);
    document.removeEventListener('keydown', key, true);
    bloom.removeEventListener('click', click);
    bloom.removeEventListener('contextmenu', menu);
  };
}

const HOLD_MS = 260; // 按住这么久就开花，不用等松手

/**
 * 心情那一行的按钮（.hd-mood）：点一下开花，按住也开花、可以不松手接着滑过去选。
 * onOpen 给手指的位置；按住开的还会给 held，原样传给 attachMoodBloom。键盘按回车时，位置是按钮正中间。
 */
export function attachMoodButton(button: HTMLElement, onOpen: (x: number, y: number, held?: { id: number; x: number; y: number }) => void): () => void {
  let timer = 0;
  let from: { x: number; y: number } | null = null;
  let held = false;

  const down = (e: PointerEvent): void => {
    if (e.button !== 0 || !e.isPrimary || (button as HTMLButtonElement).disabled) return;
    e.stopPropagation(); // 不让点开的那一天跟着往下拉、月历跟着翻页
    held = false;
    from = { x: e.clientX, y: e.clientY };
    const { pointerId: id, clientX: x, clientY: y } = e;
    clearTimeout(timer);
    timer = window.setTimeout(() => {
      held = true;
      onOpen(x, y, { id, x, y });
    }, HOLD_MS);
  };
  const move = (e: PointerEvent): void => {
    if (from && !held && Math.hypot(e.clientX - from.x, e.clientY - from.y) > SLIDE) clearTimeout(timer);
  };
  const up = (): void => {
    clearTimeout(timer);
    from = null;
  };
  // 开了花以后手指在选花瓣，页面不要跟着滚
  const claim = (e: TouchEvent): void => {
    if (held && e.cancelable) e.preventDefault();
  };
  const click = (e: MouseEvent): void => {
    if (held) {
      held = false;
      return;
    }
    const box = button.getBoundingClientRect();
    if (e.detail) onOpen(e.clientX, e.clientY);
    else onOpen(box.left + box.width / 2, box.top + box.height / 2);
  };
  const menu = (e: Event): void => e.preventDefault();

  button.addEventListener('pointerdown', down);
  button.addEventListener('pointermove', move);
  button.addEventListener('pointerup', up);
  button.addEventListener('pointercancel', up);
  button.addEventListener('touchmove', claim, { passive: false });
  button.addEventListener('click', click);
  button.addEventListener('contextmenu', menu);
  return () => {
    clearTimeout(timer);
    button.removeEventListener('pointerdown', down);
    button.removeEventListener('pointermove', move);
    button.removeEventListener('pointerup', up);
    button.removeEventListener('pointercancel', up);
    button.removeEventListener('touchmove', claim);
    button.removeEventListener('click', click);
    button.removeEventListener('contextmenu', menu);
  };
}
