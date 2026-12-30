/**
 * 流量拨杆（docs/02 §10.1），由设计窗口维护，请不要修改数值。
 *
 * 从左到右四档：靠近一档会被吸住，每过一档震一下，松手弹到最近的一档；再点一次已经选的，变回「没记」。
 * 只管手势和样子，存什么由调用的人做。结构和接法见 README.md「月经记录」。
 */

export interface FlowLeverOptions {
  /** 每一档叫什么，从左到右，例如 ['无', '少', '中', '多'] */
  words: readonly string[];
  /** 现在是第几档，从 0 数；-1 是没记 */
  value: number;
  /** 用户换了一档。-1 是变回没记 */
  onChange: (value: number) => void;
}

export interface FlowLever {
  /** 外面的值变了（换了一天、没存上变回来），拨过去 */
  set: (value: number) => void;
  destroy: () => void;
}

const PAD = 20; // 两头各留多少，和样式里的一样
const LOCK = 5; // 挪过这么多才算拖
const STIFFNESS = 420;
const DAMPING = 24;
const STICKY = 2.6; // 越大，一档吸得越牢

/** track 是 .hd-lever__track，里面要有 .hd-lever__tip */
export function attachFlowLever(track: HTMLElement, options: FlowLeverOptions): FlowLever {
  const { words, onChange } = options;
  const last = words.length - 1;
  const tip = track.querySelector<HTMLElement>('.hd-lever__tip');
  let value = options.value;
  let position = Math.max(0, value);
  let target = position;
  let speed = 0;
  let frame = 0;
  let notch = position;
  let drag: { id: number; x: number; moved: boolean } | null = null;

  const still = (): boolean => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
  const paint = (): void => {
    track.style.setProperty('--p', String(position / last));
    const near = Math.max(0, Math.min(last, Math.round(position)));
    const dragging = drag?.moved === true;
    if (near !== notch) {
      notch = near;
      if (dragging) try { navigator.vibrate?.(8); } catch { /* iPhone 没有震动 */ }
    }
    track.toggleAttribute('data-none', value < 0 && !dragging);
    track.toggleAttribute('data-zero', (dragging ? near : value) === 0);
    if (tip) {
      tip.hidden = !dragging;
      if (dragging) tip.textContent = words[near] ?? '';
    }
  };
  const say = (): void => {
    track.setAttribute('aria-valuemin', '0');
    track.setAttribute('aria-valuemax', String(last));
    track.setAttribute('aria-valuenow', String(Math.max(0, value)));
    track.setAttribute('aria-valuetext', value < 0 ? '没记' : (words[value] ?? ''));
  };
  const settle = (): void => {
    cancelAnimationFrame(frame);
    const end = (): void => {
      position = target;
      speed = 0;
      paint();
    };
    if (still()) return end();
    let before = performance.now();
    const step = (now: number): void => {
      const dt = Math.min(0.032, Math.max(0, (now - before) / 1000));
      before = now;
      speed += ((target - position) * STIFFNESS - speed * DAMPING) * dt;
      position += speed * dt;
      if (Math.abs(target - position) < 0.004 && Math.abs(speed) < 0.05) return end();
      paint();
      frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
  };
  const show = (next: number): void => {
    value = Math.max(-1, Math.min(last, next));
    target = Math.max(0, value);
    say();
    paint();
    settle();
  };
  const pick = (next: number): void => {
    const old = value;
    show(next);
    if (value !== old) onChange(value);
  };
  /** 手指在哪一档，带小数 */
  const at = (x: number): number => {
    const box = track.getBoundingClientRect();
    return Math.max(0, Math.min(last, ((x - box.left - PAD) / (box.width - PAD * 2)) * last));
  };

  // 按下不往外传：不然点开的那一天（dayOpen）会把卡片一起往下拉，月历也会跟着翻页
  const down = (e: PointerEvent): void => {
    if (e.button !== 0 || !e.isPrimary) return;
    e.stopPropagation();
    track.setPointerCapture(e.pointerId);
    cancelAnimationFrame(frame);
    speed = 0;
    drag = { id: e.pointerId, x: e.clientX, moved: false };
  };
  const move = (e: PointerEvent): void => {
    if (!drag || e.pointerId !== drag.id) return;
    if (!drag.moved && Math.abs(e.clientX - drag.x) < LOCK) return;
    drag.moved = true;
    const raw = at(e.clientX);
    const near = Math.round(raw);
    const off = (raw - near) * 2;
    position = near + (Math.sign(off) * Math.abs(off) ** STICKY) / 2;
    paint();
  };
  const up = (e: PointerEvent): void => {
    if (!drag || e.pointerId !== drag.id) return;
    const { moved } = drag;
    drag = null;
    if (e.type === 'pointercancel') return show(value);
    const next = Math.round(at(e.clientX));
    pick(!moved && next === value ? -1 : next);
  };
  const key = (e: KeyboardEvent): void => {
    const by = e.key === 'ArrowRight' || e.key === 'ArrowUp' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowDown' ? -1 : 0;
    if (by) pick(value < 0 ? Math.max(0, by) : Math.max(0, Math.min(last, value + by)));
    else if (e.key === 'Home') pick(0);
    else if (e.key === 'End') pick(last);
    else if (e.key === 'Backspace' || e.key === 'Delete') pick(-1);
    else return;
    e.preventDefault();
  };
  const menu = (e: Event): void => e.preventDefault();

  track.addEventListener('pointerdown', down);
  track.addEventListener('pointermove', move);
  track.addEventListener('pointerup', up);
  track.addEventListener('pointercancel', up);
  track.addEventListener('keydown', key);
  track.addEventListener('contextmenu', menu);
  say();
  paint();

  return {
    set: (next) => {
      if (next !== value && !drag) show(next);
    },
    destroy: () => {
      cancelAnimationFrame(frame);
      drag = null;
      track.removeEventListener('pointerdown', down);
      track.removeEventListener('pointermove', move);
      track.removeEventListener('pointerup', up);
      track.removeEventListener('pointercancel', up);
      track.removeEventListener('keydown', key);
      track.removeEventListener('contextmenu', menu);
    },
  };
}
