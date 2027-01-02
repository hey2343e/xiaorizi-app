/**
 * 由设计窗口维护，请不要修改数值。规范 docs/02 §9.11。
 * 课表的上下放大缩小：两指捏（电脑上是触摸板两指捏，或按住 Ctrl 滚滚轮），和日视图、周视图（dayTimeline.ts）一个手感。
 * 课表按节次排，一节一样高，所以刻度是「一节多高」--tt-row，写在每个 .hd-tt__grid 上。
 * 最小的一档刚好整张课表放进屏幕，不用滚。三页一起变，滚到同一个地方。
 * 结构：root 里三页 .hd-page[data-at]，每页 .hd-tt__scroll 里一个 .hd-tt__grid，写 data-n（几节）、data-cut（上午几节，没有分开就是 0）。
 */
const STEPS = [40, 56, 76, 104, 140]; // 一节多高（px，字号 100% 时）
const LEAST = 22;
const MOST = 170;
const ZOOM_MS = 260;

export interface TableZoom { sync: () => void; toNow: (smooth?: boolean) => void; destroy: () => void }
export interface TableZoomOptions {
  /** 上次停在哪一档：0 = 整张放进屏幕，null = 没放大缩小过 */
  zoom: number | null;
  /** 停在新的一档时调用，把它存在这台设备上 */
  onZoom: (zoom: number) => void;
  /** 一节现在多高（停下来以后才报），用来算一格里放得下几行字 */
  onRow: (px: number) => void;
  /** 两指刚按下：把正在左右翻的页停住 */
  before: () => void;
}

export function attachTableZoom(root: HTMLElement, options: TableZoomOptions): TableZoom {
  let zoom = options.zoom, row = 0, raf = 0, target = 0, last = 0, quietUntil = 0, leaving = false, turned = 0;
  let known: HTMLElement | null = null;
  let pinch: { gap: number; row: number; at: number } | null = null;
  const fingers = new Map<number, [number, number]>();
  const view = () => root.querySelector<HTMLElement>('.hd-page[data-at="now"] .hd-tt__scroll');
  const views = () => [...root.querySelectorAll<HTMLElement>('.hd-page[data-at] .hd-tt__scroll')];
  const grid = (v = view()) => v?.querySelector<HTMLElement>('.hd-tt__grid') ?? null;
  const scale = () => parseFloat(getComputedStyle(document.documentElement).fontSize) / 16;
  const still = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
  const gapOf = (g: HTMLElement) => g.querySelector<HTMLElement>('.hd-tt__cut')?.offsetHeight ?? 0;
  const pad = (g: HTMLElement) => { const s = getComputedStyle(g); return [parseFloat(s.paddingTop), parseFloat(s.paddingBottom)] as const; };
  /** 整张放进屏幕时一节多高 */
  const fit = () => { const v = view(), g = grid(v); if (!v || !g) return 40; const [a, b] = pad(g); return Math.max(LEAST, (v.clientHeight - gapOf(g) - a - b) / Number(g.dataset.n)); };
  const levels = () => { const f = fit(); return [f, ...STEPS.map((s) => s * scale()).filter((s) => s > f * 1.15)]; };
  const wanted = () => { const f = fit(); return zoom === null ? Math.max(f, 40 * scale()) : Math.max(f, zoom * scale()); };
  /** 第几节（带小数）和离顶上多远，互相换算；中间隔开的那一条不跟着放大 */
  const posAt = (y: number) => { const g = grid(); if (!g) return 0; const c = Number(g.dataset.cut) * row, gap = gapOf(g), t = y - pad(g)[0]; return !gap || t <= c ? t / row : t <= c + gap ? Number(g.dataset.cut) : (t - gap) / row; };
  const topOf = (at: number) => { const g = grid(); if (!g) return 0; const gap = gapOf(g); return pad(g)[0] + at * row + (gap && at > Number(g.dataset.cut) ? gap : 0); };
  const write = (px: number) => { row = px; for (const v of views()) { const g = grid(v); if (g && g.style.getPropertyValue('--tt-row') !== `${px}px`) g.style.setProperty('--tt-row', `${px}px`); } };
  const copy = () => { const v = view(); if (!v) return; if (known && v !== known) v.scrollTop = last; known = v; last = v.scrollTop; for (const o of views()) if (o !== v && Math.abs(o.scrollTop - last) > .5) o.scrollTop = last; };
  const resize = (px: number, at: number, y: number) => { write(px); const v = view(); if (v) v.scrollTop = topOf(at) - y; copy(); };
  const land = (px: number) => { zoom = px <= fit() + .5 ? 0 : px / scale(); options.onZoom(zoom); options.onRow(px); };
  const animate = (px: number, at: number, y: number) => {
    cancelAnimationFrame(raf); raf = 0; target = px; const from = row;
    if (still() || Math.abs(from - px) < .5) { resize(px, at, y); land(px); return; }
    const start = performance.now();
    const step = (time: number) => { const t = Math.min(1, Math.max(0, (time - start) / ZOOM_MS)); resize(from + (px - from) * (1 - (1 - t) ** 3), at, y); if (t < 1) raf = requestAnimationFrame(step); else { raf = 0; land(px); } };
    raf = requestAnimationFrame(step);
  };
  const step = (dir: 1 | -1) => { const v = view(); if (!v) return; const now = raf ? target : row, l = levels(), next = dir > 0 ? l.find((h) => h > now + 1) : l.findLast((h) => h < now - 1); if (next === undefined) return; const y = v.clientHeight / 2; animate(next, posAt(v.scrollTop + y), y); };

  const gap = () => { const [a, b] = [...fingers.values()]; return a && b ? Math.hypot(a[0] - b[0], a[1] - b[1]) : 0; };
  const middle = (v: HTMLElement) => { const ys = [...fingers.values()].map((f) => f[1]); return ys.reduce((a, b) => a + b, 0) / Math.max(1, ys.length) - v.getBoundingClientRect().top; };
  const down = (e: PointerEvent) => {
    if (e.isPrimary) { leaving = false; if (!(e.target as Element).closest('.hd-tt__scroll')) quietUntil = 0; }
    if (e.pointerType === 'mouse') return;
    if (e.isPrimary) fingers.clear();
    fingers.set(e.pointerId, [e.clientX, e.clientY]);
    const v = view();
    if (pinch) return e.stopPropagation();
    if (fingers.size !== 2 || !v?.contains(e.target as Node) || !grid(v)) return;
    options.before(); cancelAnimationFrame(raf); raf = 0; e.stopPropagation();
    pinch = { gap: Math.max(24, gap()), row, at: posAt(v.scrollTop + middle(v)) };
  };
  const move = (e: PointerEvent) => {
    if (!fingers.has(e.pointerId)) return;
    fingers.set(e.pointerId, [e.clientX, e.clientY]);
    if (!pinch) return;
    e.stopPropagation();
    const v = view();
    if (fingers.size < 2 || !v) return;
    resize(Math.max(fit() * .9, Math.min(MOST * scale(), (pinch.row * gap()) / pinch.gap)), pinch.at, middle(v));
  };
  const up = (e: PointerEvent) => {
    if (!fingers.has(e.pointerId)) return;
    const v = view(), y = v ? middle(v) : 0;
    fingers.delete(e.pointerId);
    if (leaving) quietUntil = e.timeStamp + 350;
    if (!pinch) return;
    e.stopPropagation(); quietUntil = e.timeStamp + 350;
    const { at } = pinch; pinch = null; leaving = true;
    animate(levels().reduce((a, b) => (Math.abs(Math.log(b / row)) < Math.abs(Math.log(a / row)) ? b : a)), at, y);
  };
  const hold = (e: TouchEvent) => { if ((pinch || e.touches.length > 1) && e.cancelable) e.preventDefault(); };
  const click = (e: MouseEvent) => { if (e.detail === 0 || (!pinch && e.timeStamp > quietUntil)) return; e.preventDefault(); e.stopPropagation(); };
  const wheel = (e: WheelEvent) => { if (!e.ctrlKey || !view()?.contains(e.target as Node)) return; e.preventDefault(); turned = Math.sign(turned) === Math.sign(e.deltaY) ? turned + e.deltaY : e.deltaY; if (Math.abs(turned) < 30) return; step(turned < 0 ? 1 : -1); turned = 0; };
  const scrolled = (e: Event) => { if (e.target === view()) copy(); };
  /** 每次渲染后调用：新出现的页跟着一样高、滚到一样的地方 */
  const sync = () => { if (raf || pinch || !grid()) return; const px = wanted(), changed = Math.abs(px - row) > .5; write(changed ? px : row); copy(); if (changed) options.onRow(px); };
  const toNow = (smooth = false) => { const v = view(), n = v?.querySelector<HTMLElement>('.hd-tt__now'); if (v && n) v.scrollTo({ top: n.offsetTop - v.clientHeight / 3, behavior: smooth && !still() ? 'smooth' : 'instant' }); copy(); };

  const seen = new ResizeObserver(() => sync()); seen.observe(root);
  root.addEventListener('pointerdown', down, true); root.addEventListener('pointermove', move, true); root.addEventListener('pointerup', up, true); root.addEventListener('pointercancel', up, true);
  root.addEventListener('touchmove', hold, { capture: true, passive: false }); root.addEventListener('click', click, true); root.addEventListener('wheel', wheel, { passive: false }); root.addEventListener('scroll', scrolled, true);
  return { sync, toNow, destroy: () => {
    cancelAnimationFrame(raf); seen.disconnect();
    root.removeEventListener('pointerdown', down, true); root.removeEventListener('pointermove', move, true); root.removeEventListener('pointerup', up, true); root.removeEventListener('pointercancel', up, true);
    root.removeEventListener('touchmove', hold, true); root.removeEventListener('click', click, true); root.removeEventListener('wheel', wheel); root.removeEventListener('scroll', scrolled, true);
  } };
}
