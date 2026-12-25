/**
 * 今天的手绘圈（docs/02 §9），由设计窗口维护，请不要修改数值。
 * 纯函数：输入日期数字，输出 SVG 路径。每天的圈都不一样；同一天在月、周、日视图里是同一个，重画也不会变。
 * 用法见 README.md。
 */
import { createRandom } from './highlighter';

export const CIRCLE_VIEW_BOX = '0 0 40 31';

type Point = [number, number];

/** 怎么画这个圈。turns 绕几圈，grow 越画越往外（负的往里），hook 收笔时甩出去多少，sway 边画边歪多少（两圈才不会叠成一条粗线） */
const HANDS = [
  { turns: 1.12, grow: 0.12, hook: 0, sway: 0.1 }, // 首尾交叉一点
  { turns: 0.95, grow: 0.08, hook: 0, sway: 0.1 }, // 没封口
  { turns: 1.1, grow: -0.14, hook: 0, sway: 0.1 }, // 收笔收到里面
  { turns: 1.86, grow: 0.1, hook: 0, sway: 0.5 }, // 连着画两圈
  { turns: 1.04, grow: 0.06, hook: 0.26, sway: 0.1 }, // 收笔甩出一个小尾巴
  { turns: 1.28, grow: 0.17, hook: 0, sway: 0.1 }, // 多绕一段
] as const;

/** seed：今天的日期数字，例如 20261224 */
export function todayCircle(seed: number): string {
  const random = createRandom(seed);
  for (let i = 0; i < 4; i++) random();
  const between = (a: number, b: number): number => a + (b - a) * random();
  // 相邻两天一定换一种画法
  const hand = HANDS[seed % HANDS.length] ?? HANDS[0];
  const turns = hand.turns + between(-0.04, 0.04);
  const start = between(0, 1) < 0.75 ? between(-1.9, -0.4) : between(1.9, 3.4); // 多半从上面起笔，偶尔从左下
  const way = random() < 0.7 ? -1 : 1; // 多半逆时针
  const lean = between(-0.2, 0.09);
  const sway = hand.sway * (random() < 0.5 ? -1 : 1);
  const [rx, ry] = [between(15.4, 17), between(11.4, 12.7)];
  const [p2, p3, a2, a3] = [between(0, 6.3), between(0, 6.3), between(0.015, 0.05), between(0.01, 0.03)];
  const steps = Math.round(turns * 11);
  const points: Point[] = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const angle = start + way * t * turns * Math.PI * 2;
    const late = Math.max(0, (t - 0.86) / 0.14);
    const r = 1 + hand.grow * (t - 0.5) + a2 * Math.sin(2 * angle + p2) + a3 * Math.sin(3 * angle + p3) + hand.hook * late * late;
    const tilt = lean + sway * (t - 0.5);
    const [x, y] = [rx * r * Math.cos(angle), ry * r * Math.sin(angle)];
    points.push([20 + x * Math.cos(tilt) - y * Math.sin(tilt), 15.5 + x * Math.sin(tilt) + y * Math.cos(tilt)]);
  }
  return through(points);
}

/** 穿过每一个点的平滑曲线 */
function through(points: Point[]): string {
  const at = (i: number): Point => points[Math.max(0, Math.min(points.length - 1, i))] ?? [0, 0];
  const n = (v: number): string => v.toFixed(1);
  let d = `M${n(at(0)[0])} ${n(at(0)[1])}`;
  for (let i = 0; i < points.length - 1; i++) {
    const [a, b, c, e] = [at(i - 1), at(i), at(i + 1), at(i + 2)];
    d += `C${n(b[0] + (c[0] - a[0]) / 6)} ${n(b[1] + (c[1] - a[1]) / 6)} ${n(c[0] - (e[0] - b[0]) / 6)} ${n(c[1] - (e[1] - b[1]) / 6)} ${n(c[0])} ${n(c[1])}`;
  }
  return d;
}
