/**
 * 日历上的荧光笔笔迹（docs/02 §9、§10），由设计窗口维护，请不要修改数值。
 * 纯函数：输入「连续几天」，输出 SVG 路径。同一段每次画出来都一样，不会闪。
 * 坐标固定为每天 48 宽、44 高，用 viewBox 拉伸，不需要测量屏幕。用法见 README.md。
 */

export type HighlightStyle = 'wide' | 'thin';

export interface Segment {
  /** 这一段在本周占几天，1–7 */
  days: number;
  /** 笔迹的随机种子，用这一段在本行第一天的日期数字，例如 20261001 */
  seed: number;
  /** 上一周接过来的：从左边冲进来 */
  fromPrevious?: boolean;
  /** 下一周还没完：从右边冲出去 */
  toNext?: boolean;
}

export interface HighlightPaths {
  viewBox: string;
  /** .hd-hl__ink */
  ink: string;
  /** .hd-hl__again，叠涂的第二层 */
  again: string;
}

type Point = [number, number];

export const DAY_WIDTH = 48;
export const HEIGHT = 44;

/** 画一笔。wide：盖住日期和农历；thin：数字下半截一道 */
export function highlight(segment: Segment, style: HighlightStyle): HighlightPaths {
  const { days, seed, fromPrevious = false, toNext = false } = segment;
  const [y, h] = style === 'wide' ? [4, 37] : [13.5, 10.5];
  const width = days * DAY_WIDTH;
  const random = createRandom(seed);
  const thick = h > 20;
  const tilt = (random() - 0.5) * Math.min(3, width * 0.012);
  const steps = Math.max(3, Math.round(width / 26));
  const rough = Math.min(1.3, h * 0.09);
  const slant = h * 0.13;
  const x0 = fromPrevious ? -5 : 2 + random() * 1.5;
  const x1 = width + (toNext ? 7 : -3);
  const at = (t: number): number => x0 + (x1 - x0) * t;

  const top: Point[] = [];
  const bottom: Point[] = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const lean = tilt * (t - 0.5);
    top.push([at(t) + (i === 0 ? slant : 0), y + lean + (random() - 0.5) * 2 * rough]);
    bottom.push([at(t) - (i === 0 ? slant * 0.4 : 0), y + h + lean + (random() - 0.5) * 2 * rough]);
  }

  // 收笔：几根长短不一、快干掉的毛刷尾
  const hairs = thick ? 4 : 2;
  const tail: Point[] = [];
  for (let i = 0; i < hairs; i++) {
    const a = y + tilt / 2 + (h * i) / hairs;
    const length = 1.5 + random() * (thick ? 7 : 4);
    tail.push([x1 + length, a + (h / hairs) * 0.3]);
    tail.push([x1 + length - 1, a + (h / hairs) * 0.7]);
    if (i < hairs - 1) tail.push([x1 - 1.5 - random() * 2.5, a + h / hairs]);
  }

  const first = top[0] ?? [x0, y];
  const ink =
    curve(top) +
    tail.map(([x, yy]) => `L${n(x)} ${n(yy)}`).join('') +
    `L${curve([...bottom].reverse()).slice(1)}` +
    `Q${n(x0 - 2.5)} ${n(y + h / 2)} ${n(first[0])} ${n(first[1])}Z`;

  const again = (thick ? [0.2, 0.62] : [0.45])
    .map((q) => {
      const yy = y + h * q;
      const hh = h * (thick ? 0.16 : 0.3);
      const inset = random();
      const short = random();
      // 从起笔画到收笔；跨周的一侧和底色一起冲出去，和下一行接上
      const a = fromPrevious ? x0 : at(0.02) + inset * 4;
      const b = toNext ? x1 + 1 : x1 - short * 3;
      const mid = n((a + b) / 2);
      const lean = tilt * 0.4;
      return (
        `M${n(a)} ${n(yy)}Q${mid} ${n(yy + (random() - 0.5) * 3)} ${n(b)} ${n(yy + lean)}` +
        `L${n(b - 4)} ${n(yy + hh + lean)}Q${mid} ${n(yy + hh + (random() - 0.5) * 3)} ${n(a + 3)} ${n(yy + hh)}Z`
      );
    })
    .join('');

  return { viewBox: `0 0 ${width} ${HEIGHT}`, ink, again };
}

/** 预计经期：连续几天圈在一个手绘虚线框里，跨周的一侧不封口。返回 .hd-hl__dash 的路径 */
export function dashedBox(segment: Segment): { viewBox: string; dash: string } {
  const { days, seed, fromPrevious = false, toNext = false } = segment;
  const width = days * DAY_WIDTH;
  const random = createRandom(seed);
  const j = (): number => (random() - 0.5) * 1.6;
  const l = fromPrevious ? -5 : 4;
  const r = toNext ? width + 5 : width - 4;
  const t = 5;
  const b = 40;
  const m = (l + r) / 2;
  const topLine = `${n(m)} ${n(t - 1.2 + j())}`;
  const bottomLine = `${n(m)} ${n(b + 1.2 + j())}`;
  let dash: string;
  if (fromPrevious && toNext) {
    dash = `M${l} ${t}Q${topLine} ${r} ${t}M${l} ${b}Q${bottomLine} ${r} ${b}`;
  } else if (fromPrevious) {
    dash = `M${l} ${t}Q${topLine} ${r - 5} ${t}Q${r} ${t} ${r} ${t + 6}L${n(r + j())} ${b - 6}Q${r} ${b} ${r - 6} ${b}Q${bottomLine} ${l} ${b}`;
  } else if (toNext) {
    dash = `M${r} ${t}Q${topLine} ${l + 5} ${t}Q${l} ${t} ${l} ${t + 6}L${n(l + j())} ${b - 6}Q${l} ${b} ${l + 6} ${b}Q${bottomLine} ${r} ${b}`;
  } else {
    dash = `M${l + 5} ${t}Q${topLine} ${r - 5} ${t}Q${r} ${t} ${r} ${t + 6}L${n(r + j())} ${b - 6}Q${r} ${b} ${r - 6} ${b}Q${bottomLine} ${l + 6} ${b}Q${l} ${b} ${l} ${b - 6}L${n(l + j())} ${t + 6}Q${l} ${t} ${l + 5} ${t}Z`;
  }
  return { viewBox: `0 0 ${width} ${HEIGHT}`, dash };
}

function n(value: number): string {
  return value.toFixed(1);
}

/** 穿过各点中点的平滑曲线，边缘微微起伏 */
function curve(points: Point[]): string {
  return points
    .map(([x, y], i) => {
      if (i === 0) return `M${n(x)} ${n(y)}`;
      const next = points[i + 1];
      return next
        ? `Q${n(x)} ${n(y)} ${n((x + next[0]) / 2)} ${n((y + next[1]) / 2)}`
        : `L${n(x)} ${n(y)}`;
    })
    .join('');
}

export function createRandom(seed: number): () => number {
  let state = Math.imul(seed, 7919) + 13;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}
