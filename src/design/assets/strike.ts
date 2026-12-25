/**
 * 打卡完成时的横线（docs/02 §11.2），由设计窗口维护，请不要修改数值。
 * 按标题实际排成几行，每行现画一笔：基本水平、微微起伏，起笔收笔细，中间略粗。
 * 画的时候线的形状不变，只是从左往右一点点露出来，第一行画完再画第二行。
 * 取消勾选时，一块小橡皮从右往左把线擦掉，掉几粒橡皮屑。
 * 颜色、快慢在 handdrawn.css 的 .hd-strike，勾没勾由外面的 .hd-row 或 .hd-block 上的 data-done 决定。
 */

export type StrikeKind = 'pen' | 'marker';

const SVG = 'http://www.w3.org/2000/svg';
const TAU = Math.PI * 2;
const HOP = 70; // 毫秒，换行时抬笔的时间
const LONGEST = 900; // 毫秒，再长的标题也在这个时间里画完
const ERASE_LONGEST = 950; // 毫秒，擦掉也是
const ERASER = '<svg viewBox="0 0 30 20" width="30" height="20"><path class="hd-eraser__rubber" d="M3.2 4.2C2 4.4 1.6 5.6 1.7 9.8c.1 5 .5 6.7 2.2 7.1 2 .4 5.3.3 8.1.2L12.3 3.6C8.5 3.5 5 3.8 3.2 4.2Z"/><path class="hd-eraser__sleeve" d="M12.3 3.5c5-.3 11-.4 14-.1 1.6.2 2.1 1.1 2.2 5.9.1 5.4-.3 7-1.9 7.4-2.7.5-9.6.5-14.6.4Z"/></svg>';

/** 同一个标题每次画出来都一样 */
function random(seed: string): () => number {
  let h = 2166136261;
  for (const c of seed) h = Math.imul(h ^ (c.codePointAt(0) ?? 0), 16777619);
  return () => {
    h = Math.imul(h ^ (h >>> 15), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    return ((h ^= h >>> 16) >>> 0) / 4294967296;
  };
}

interface Line { left: number; right: number; top: number; bottom: number }

/** 标题排成了几行，每行从哪到哪 */
function linesOf(title: HTMLElement): Line[] {
  const range = document.createRange();
  range.selectNodeContents(title);
  const lines: Line[] = [];
  for (const r of range.getClientRects()) {
    if (r.width < 1) continue;
    const last = lines[lines.length - 1];
    if (last && r.top < (last.top + last.bottom) / 2) {
      last.right = Math.max(last.right, r.right);
      last.left = Math.min(last.left, r.left);
    } else lines.push({ left: r.left, right: r.right, top: r.top, bottom: r.bottom });
  }
  return lines;
}

/** 一笔的轮廓：中线微微起伏，粗细随笔压变化 */
function stroke(length: number, thick: number, rnd: () => number): string {
  const tilt = -Math.min(2.2, length * 0.012) * (0.4 + rnd() * 0.6); // 右手写字，越往右越高一点点
  const bow = (rnd() - 0.35) * Math.min(2, length / 90);
  const amp = Math.min(0.9, 0.35 + length / 400);
  const [p1, p2] = [rnd() * 6.3, rnd() * 6.3];
  const [w1, w2] = [95 + rnd() * 50, 38 + rnd() * 18];
  const count = Math.max(8, Math.round(length / 5));
  const up: string[] = [];
  const down: string[] = [];
  for (let i = 0; i <= count; i++) {
    const t = i / count;
    const x = t * length;
    const y = tilt * (t - 0.5) - bow * 4 * t * (1 - t) + amp * Math.sin((x / w1) * 6.3 + p1) + amp * 0.35 * Math.sin((x / w2) * 6.3 + p2);
    const press = Math.min(1, 0.5 + t * length * 0.04) * Math.min(1, 0.28 + (1 - t) * length * 0.022) * (0.9 + 0.1 * Math.sin((x / 57) * 6.3 + p2));
    const half = (thick * press) / 2;
    up.push(`${x.toFixed(1)} ${(y - half).toFixed(2)}`);
    down.push(`${x.toFixed(1)} ${(y + half).toFixed(2)}`);
  }
  return `M${up.join('L')}L${down.reverse().join('L')}Z`;
}

/**
 * 给一个 .hd-row__title 加横线。返回停止函数，组件卸载时调用。
 * kind 是用户在设置里选的画法：pen 细笔（默认）、marker 马克笔。换画法时先停掉再重新加。
 * 标题换字、换行、改字号都会自动重画，不重播动画。
 */
export function attachStrike(title: HTMLElement, kind: StrikeKind = 'pen'): () => void {
  const holder = title.parentElement;
  if (!holder) return () => undefined;
  const box = document.createElement('span');
  box.className = 'hd-strike';
  box.dataset.kind = kind;
  box.setAttribute('aria-hidden', 'true');
  holder.append(box);
  let drawn = '';
  let doneAt = 0; // 上一次开始画的时间
  let drawTime = 0; // 全部画完要多久
  let erasing: Animation[] = [];

  const draw = (): void => {
    const origin = box.getBoundingClientRect();
    const lines = linesOf(title);
    const key = JSON.stringify([title.textContent, lines.map((l) => [l.left - origin.left, l.right - origin.left, l.top - origin.top].map(Math.round))]);
    if (key === drawn) return;
    drawn = key;
    const rnd = random(title.textContent ?? '');
    stopErasing();
    const strokes = lines.map((line) => {
      const [from, to] = [2 + rnd() * 2, 2 + rnd() * 3]; // 两头各多出一点点
      const size = line.bottom - line.top;
      const x = line.left - origin.left - from;
      // 右边不超出这一行，免得把窄屏幕撑出横向滚动。字号或宽度突然变了、还没重画时，靠下面的 max-width 挡住
      const length = Math.max(8, Math.min(line.right - line.left + from + to, origin.width - x));
      return { x, y: line.top - origin.top + size * 0.54, length, size };
    });
    const times = strokes.map((s) => 150 + s.length * 1.05);
    const total = times.reduce((a, b) => a + b, 0) + HOP * (strokes.length - 1);
    const fit = Math.min(1, LONGEST / total);
    let at = 0;
    box.replaceChildren(
      ...strokes.map((s, i) => {
        const svg = document.createElementNS(SVG, 'svg');
        const path = document.createElementNS(SVG, 'path');
        path.setAttribute('d', stroke(s.length, kind === 'marker' ? s.size * 0.46 : s.size * 0.082, rnd));
        svg.append(path);
        const time = (times[i] ?? 0) * fit;
        svg.style.cssText = `left:${s.x.toFixed(1)}px;top:${s.y.toFixed(1)}px;width:${s.length.toFixed(1)}px;max-width:calc(100% + ${(-s.x).toFixed(1)}px);--hd-at:${Math.round(at)}ms;--hd-for:${Math.round(time)}ms`;
        at += time + HOP * fit;
        return svg;
      }),
    );
    drawTime = at + 140;
  };

  const stopErasing = (): void => {
    for (const a of erasing) a.cancel();
    erasing = [];
    for (const el of box.querySelectorAll('.hd-eraser,.hd-crumb')) el.remove();
  };

  /** 橡皮从最后一行的右边开始，来回蹭着往左擦 */
  const erase = (): void => {
    const lines = [...box.querySelectorAll('svg')].filter((svg) => !svg.closest('.hd-eraser')).reverse();
    if (!lines.length || typeof box.animate !== 'function') return;
    const lengths = lines.map((svg) => parseFloat(svg.style.width));
    const times = lengths.map((l) => 240 + l * 1.2);
    const hop = 90;
    const fit = Math.min(1, ERASE_LONGEST / (times.reduce((a, b) => a + b, 0) + hop * (lines.length - 1)));
    const eraser = document.createElement('span');
    eraser.className = 'hd-eraser';
    eraser.innerHTML = ERASER;
    box.append(eraser);
    const total = (times.reduce((a, b) => a + b, 0) + hop * (lines.length - 1)) * fit;
    const path: Keyframe[] = [];
    let at = 0;
    lines.forEach((svg, k) => {
      const length = lengths[k] ?? 0;
      const time = (times[k] ?? 0) * fit;
      const left = parseFloat(svg.style.left);
      const top = parseFloat(svg.style.top);
      const rubs = Math.max(2, Math.round(length / 42)); // 来回蹭几下
      const steps = rubs * 8;
      const clips: Keyframe[] = [];
      let edge = 1; // 还剩多少没擦
      for (let i = 0; i <= steps; i++) {
        const t = i / steps;
        const swing = Math.sin(t * rubs * TAU);
        const spot = Math.min(length + 4, Math.max(-2, length * (1 - t) + swing * Math.min(11, length * 0.12)));
        edge = i === steps ? 0 : Math.min(edge, Math.max(0, spot / length));
        clips.push({ offset: t, opacity: 1, clipPath: `inset(-12px ${((1 - edge) * 100).toFixed(1)}% -12px -4px)` });
        path.push({ offset: Math.min(1, (at + t * time) / total), transform: `translate(${(left + spot).toFixed(1)}px,${(top - Math.abs(swing) * 1.5).toFixed(1)}px) rotate(${(-24 + swing * 5).toFixed(1)}deg)` });
      }
      erasing.push(svg.animate(clips, { duration: time, delay: at, fill: 'backwards' }));
      for (let c = 0; c < Math.min(9, 3 + length / 45); c++) {
        const crumb = document.createElement('i');
        crumb.className = 'hd-crumb';
        const t = Math.random();
        crumb.style.cssText = `left:${(left + length * (1 - t)).toFixed(1)}px;top:${(top + 2).toFixed(1)}px;width:${(2 + Math.random() * 3.5).toFixed(1)}px`;
        box.append(crumb);
        const [dx, dy, turn] = [(Math.random() - 0.3) * 16, 9 + Math.random() * 11, Math.random() * 300];
        erasing.push(crumb.animate(
          [{ opacity: 1, transform: `rotate(${turn}deg)` }, { opacity: 1, offset: 0.55, transform: `translate(${dx * 0.8}px,${dy * 0.7}px) rotate(${turn + 90}deg)` }, { opacity: 0, transform: `translate(${dx}px,${dy}px) rotate(${turn + 120}deg)` }],
          { duration: 480 + Math.random() * 220, delay: at + t * time, easing: 'ease-out' },
        ));
      }
      at += time + hop * fit;
    });
    erasing.push(eraser.animate(path, { duration: total }));
    erasing.push(eraser.animate([{ opacity: 0 }, { opacity: 1, offset: 70 / (total + 130) }, { opacity: 1, offset: total / (total + 130) }, { opacity: 0 }], { duration: total + 130 }));
    const mine = erasing;
    void Promise.all(mine.map((a) => a.finished)).then(() => {
      if (mine === erasing) stopErasing();
    }, () => undefined);
  };

  draw();
  const resize = new ResizeObserver(draw);
  resize.observe(holder);
  const text = new MutationObserver(draw);
  text.observe(title, { subtree: true, childList: true, characterData: true });
  const row = title.closest('.hd-row, .hd-block');
  let was = row?.hasAttribute('data-done') ?? false;
  const state = new MutationObserver(() => {
    const done = row?.hasAttribute('data-done') ?? false;
    if (done === was) return;
    was = done;
    stopErasing();
    if (done) doneAt = performance.now();
    // 还没画完就取消：直接淡掉（样式里写了），不用拿橡皮
    else if (performance.now() - doneAt >= drawTime && !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) erase();
  });
  if (row) state.observe(row, { attributes: true, attributeFilter: ['data-done'] });
  return () => {
    resize.disconnect();
    text.disconnect();
    state.disconnect();
    stopErasing();
    box.remove();
  };
}
