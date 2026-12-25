/**
 * 年视图：小月历和「年 ⇄ 月」缩放（docs/02 §9.3、§11.5），由设计窗口维护，请不要修改数值。
 * 结构和接法见 README.md「年视图」。
 *
 * 一个进度值带动所有东西：0 是年历，1 是月历。年历放大、月历缩小用的是同一个矩形，
 * 所以两份始终重合。手指捏合时直接改进度，松手后用弹簧走完，随时可以打断、反向。
 */

/* ---------- 小月历：画在画布上，放大时才不卡 ---------- */

export interface MiniMonth {
  /** 放假的日子，例如 [1, 2, 3] */
  holidays: readonly number[];
  /** 今天是几号。不是这个月就不写 */
  today?: number;
}

export interface MiniMonths {
  /** 换了放假颜色、过了零点、放假数据更新后调用。换底色会自己重画 */
  redraw: () => void;
  destroy: () => void;
}

/** 小月历每行多高、字多大，单位 rem */
const ROW = 0.906;
const FONT = 0.594;

function drawMini(canvas: HTMLCanvasElement, year: number, month: number, info: MiniMonth, ink: string): void {
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  const pen = canvas.getContext('2d');
  if (!pen || width === 0) return;
  const sharp = Math.min(4, window.devicePixelRatio * 1.7); // 放大时才不糊
  canvas.width = Math.round(width * sharp);
  canvas.height = Math.round(height * sharp);
  pen.setTransform(sharp, 0, 0, sharp, 0, 0);

  const style = getComputedStyle(canvas);
  const color = (name: string): string => style.getPropertyValue(name).trim();
  const rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
  const cell = width / 7;
  const row = ROW * rem;
  const size = Math.min(FONT * rem, cell * 0.72); // 字放大时也不能挤到隔壁
  const lead = (new Date(Date.UTC(year, month - 1, 1)).getUTCDay() + 6) % 7;
  const count = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const off = new Set(info.holidays);
  const at = (day: number): [number, number] => [(((day + lead - 1) % 7) + 0.5) * cell, (Math.floor((day + lead - 1) / 7) + 0.5) * row + 1];

  // 放假：一行里连着的日子一笔涂过去
  pen.lineCap = 'round';
  pen.lineWidth = row * 0.8;
  pen.strokeStyle = color(`--hl-${ink}`);
  for (let day = 1; day <= count; day++) {
    if (!off.has(day) || (off.has(day - 1) && (day + lead - 1) % 7 !== 0)) continue;
    let last = day;
    while (off.has(last + 1) && (last + lead) % 7 !== 0) last++;
    const [x, y] = at(day);
    pen.beginPath();
    pen.moveTo(x - 0.5, y);
    pen.lineTo(at(last)[0] + 0.5, y + (last > day ? 0.5 : 0));
    pen.stroke();
  }

  pen.textAlign = 'center';
  pen.textBaseline = 'middle';
  for (let day = 1; day <= count; day++) {
    const [x, y] = at(day);
    const today = day === info.today;
    if (today) {
      pen.lineWidth = 1.3;
      pen.strokeStyle = color('--ink');
      pen.beginPath();
      pen.ellipse(x, y, size * 0.8, size * 0.73, -0.25, 0.35, Math.PI * 2 + 0.7);
      pen.stroke();
    }
    const weekend = (day + lead - 1) % 7 > 4;
    pen.fillStyle = color(weekend && !off.has(day) && !today ? '--ink-2' : '--ink');
    pen.font = `${today ? 800 : 600} ${size}px ${style.fontFamily}`;
    pen.fillText(String(day), x, y + 0.5);
  }
}

/**
 * 画年历里所有的小月历，root 是 .hd-year。只画屏幕附近的，滚到了再画，所以年份多也不慢。
 * info 每次画的时候才问；ink 是用户选的放假颜色（green、blue、yellow、orange、purple）。
 */
export function attachMiniMonths(root: HTMLElement, info: (year: number, month: number) => MiniMonth, ink: () => string): MiniMonths {
  const near = new Set<HTMLElement>();
  const done = new WeakMap<HTMLElement, number>(); // 画过的记下当时的宽度
  const draw = (mini: HTMLElement): void => {
    const canvas = mini.querySelector('canvas');
    const [year, month] = (mini.dataset.ym ?? '').split('-').map(Number);
    if (!canvas || !year || !month || done.get(mini) === canvas.clientWidth) return;
    done.set(mini, canvas.clientWidth);
    drawMini(canvas, year, month, info(year, month), ink());
  };
  const minis = (): NodeListOf<HTMLElement> => root.querySelectorAll<HTMLElement>('.hd-mini');
  const redraw = (): void => {
    for (const mini of minis()) done.delete(mini);
    for (const mini of near) draw(mini);
  };

  const seen = new IntersectionObserver(
    (entries) => {
      for (const { target, isIntersecting } of entries) {
        if (!isIntersecting) near.delete(target as HTMLElement);
        else {
          near.add(target as HTMLElement);
          draw(target as HTMLElement);
        }
      }
    },
    { root, rootMargin: '100% 0px' },
  );
  for (const mini of minis()) seen.observe(mini);
  const resize = new ResizeObserver(() => near.forEach(draw));
  resize.observe(root);
  const paper = new MutationObserver(redraw);
  paper.observe(document.documentElement, { attributes: true, attributeFilter: ['data-paper', 'style'] });
  const dark = window.matchMedia('(prefers-color-scheme: dark)');
  dark.addEventListener('change', redraw);

  return {
    redraw,
    destroy: () => {
      seen.disconnect();
      resize.disconnect();
      paper.disconnect();
      dark.removeEventListener('change', redraw);
    },
  };
}

/**
 * 年历的页头标题跟着滚：最上面是哪一年，就调用 onYear。root 是 .hd-year，里面每年一个 section。
 * 那一年自己的小标题会写上 data-top，样式把年份收起来，只留干支生肖，免得「2026年」写两遍。
 * 一接上就先报一次；年份范围变了要重新接。返回拆掉用的函数。
 */
export function attachYearTitle(root: HTMLElement, onYear: (year: number) => void): () => void {
  let raf = 0;
  let last = 0;
  const check = (): void => {
    raf = 0;
    const line = root.scrollTop + 24; // 小标题滚到离顶 24px 时，换成它
    let top: HTMLElement | null = null;
    for (const section of root.querySelectorAll<HTMLElement>(':scope > section')) {
      if (!top || section.offsetTop <= line) top = section;
      else break;
    }
    const year = Number(top?.querySelector<HTMLElement>('.hd-mini')?.dataset.ym?.split('-')[0]);
    if (!top || !year || year === last) return;
    last = year;
    for (const old of root.querySelectorAll('[data-top]')) if (old !== top) old.removeAttribute('data-top');
    top.dataset.top = '';
    onYear(year);
  };
  const scroll = (): void => {
    raf ||= requestAnimationFrame(check);
  };
  check();
  root.addEventListener('scroll', scroll, { passive: true });
  return () => {
    cancelAnimationFrame(raf);
    root.removeEventListener('scroll', scroll);
  };
}

/* ---------- 年 ⇄ 月 ---------- */

export type YearZoomView = 'year' | 'month';

export interface YearZoomOptions {
  /** 月视图现在是哪个月，写成 2026-12（月份不补零） */
  current: () => string;
  /** 换到某个月。返回时新的月份必须已经在 DOM 里（React 用 flushSync） */
  show: (year: number, month: number) => void;
  /** 要开始动了：在这里停稳翻页（pager.settle()），收起点开的那一天（day.close()） */
  before: () => void;
  /** 去年历还是去月历，一开始动就调用。用它切换 inert */
  onView: (view: YearZoomView) => void;
}

export interface YearZoom {
  toYear: () => void;
  toMonth: (year: number, month: number) => void;
  /** 从别的月份回今天：缩回年历，滚到本月，再放大进去。在年历里等于 toMonth */
  toToday: (year: number, month: number) => void;
  /** 停下并清干净，不调用 onView */
  destroy: () => void;
}

const STIFFNESS = 150;
const DAMPING = 24.5;
const OUT_MS = 420; // 回今天：缩小
const SCROLL_MS = 360; // 不在同一屏时滚过去
const IN_MS = 600; // 放大

const clamp = (n: number): number => Math.max(0, Math.min(1, n));

/** root 是 .hd-zoom */
export function attachYearZoom(root: HTMLElement, options: YearZoomOptions): YearZoom {
  const stage = root.querySelector<HTMLElement>('.hd-zoom__stage')!;
  const list = root.querySelector<HTMLElement>('.hd-year')!;
  let z = root.dataset.view === 'year' ? 0 : 1;
  let speed = 0;
  let goal: 0 | 1 = z === 0 ? 0 : 1;
  let raf = 0;
  let quietUntil = 0;
  let days: HTMLElement | null = null; // 正在缩放的那个月
  let mini: HTMLElement | null = null; // 年历里对应的小月历
  let from = { x: 0, y: 0, w: 1 }; // 小月历在台子上的位置
  let to = { x: 0, y: 0, w: 1, inset: 0 }; // 月历日期区的位置；inset 是左边周数占的宽
  const fingers = new Map<number, [number, number]>();
  let pinch: { gap: number; z: number } | null = null;

  const still = (): boolean => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  /** 不受 transform 影响的位置 */
  const place = (el: HTMLElement, top: HTMLElement): { x: number; y: number } => {
    let x = 0;
    let y = 0;
    for (let e: HTMLElement | null = el; e && e !== top; e = e.offsetParent as HTMLElement | null) {
      x += e.offsetLeft;
      y += e.offsetTop;
    }
    return { x, y };
  };
  const clean = (): void => {
    for (const el of [list, days, mini]) {
      if (!el) continue;
      el.style.removeProperty('transform');
      el.style.removeProperty('opacity');
    }
  };
  /** 量好某个月的两个矩形。小月历不在屏幕里就先滚过去。没有这个月时返回 false */
  const aim = (ym: string): boolean => {
    clean();
    mini = list.querySelector<HTMLElement>(`.hd-mini[data-ym="${ym}"]`);
    days = root.querySelector<HTMLElement>('.hd-page[data-at="now"] .hd-days');
    const canvas = mini?.querySelector('canvas');
    const week = days?.querySelector<HTMLElement>('.hd-week');
    if (!canvas || !days || !week) return false;
    const a = place(canvas, list);
    const above = 40; // 月份名也要露出来
    const shows = (top: number): boolean => a.y - above >= top && a.y + canvas.offsetHeight <= top + list.clientHeight;
    if (!shows(list.scrollTop)) {
      // 先试把这一年从头摆起，放得下就能看到整年；放不下再把这个月摆在中间
      const year = mini?.closest('section');
      const top = year ? place(year, list).y : -1;
      list.scrollTop = top >= 0 && shows(top) ? top : Math.max(0, a.y - (list.clientHeight - canvas.offsetHeight) / 2);
    }
    const b = place(days, stage);
    const inset = place(week, days).x;
    from = { x: a.x, y: a.y - list.scrollTop, w: canvas.offsetWidth };
    to = { x: b.x + inset, y: b.y, w: week.offsetWidth, inset };
    return true;
  };

  const paint = (): void => {
    root.dataset.near = z < 0.5 ? 'year' : 'month';
    // 大标题、分段切换、星期栏原地淡入淡出：前半段淡出，后半段淡入
    root.style.setProperty('--hd-title', String(clamp((Math.abs(z - 0.5) - 0.05) / 0.45)));
    root.style.setProperty('--hd-month', String(clamp((z - 0.5) / 0.45)));
    if (!days || !mini) return;
    const x = from.x + (to.x - from.x) * z;
    const y = from.y + (to.y - from.y) * z;
    const w = from.w + (to.w - from.w) * z;
    const a = w / from.w;
    const b = w / to.w;
    list.style.transform = `translate(${x - from.x * a}px, ${y - from.y * a}px) scale(${a})`;
    days.style.transform = `translate(${x - to.x + to.inset * (1 - b)}px, ${y - to.y}px) scale(${b})`;
    days.style.opacity = String(clamp((z - 0.18) / 0.34));
    mini.style.opacity = String(1 - clamp((z - 0.2) / 0.3));
    root.style.setProperty('--hd-others', String(1 - clamp((z - 0.24) / 0.3)));
  };
  const begin = (): void => {
    cancelAnimationFrame(raf);
    root.dataset.zooming = '';
  };
  const rest = (): void => {
    cancelAnimationFrame(raf);
    z = goal;
    speed = 0;
    clean();
    for (const name of ['--hd-title', '--hd-month', '--hd-others']) root.style.removeProperty(name);
    root.dataset.view = root.dataset.near = z === 0 ? 'year' : 'month';
    delete root.dataset.zooming;
  };
  const head = (next: 0 | 1): void => {
    if (goal === next) return;
    goal = next;
    options.onView(next === 0 ? 'year' : 'month');
  };
  const spring = (next: 0 | 1): void => {
    head(next);
    if (still()) return rest();
    begin();
    let last = performance.now();
    const step = (now: number): void => {
      const dt = Math.min(0.032, Math.max(0, (now - last) / 1000)) / 2;
      last = now;
      for (let k = 0; k < 2; k++) {
        speed += ((next - z) * STIFFNESS - speed * DAMPING) * dt;
        z += speed * dt;
      }
      if (Math.abs(next - z) < 0.0012 && Math.abs(speed) < 0.02) return rest();
      paint();
      raf = requestAnimationFrame(step);
    };
    paint();
    raf = requestAnimationFrame(step);
  };
  /** 走固定时间的一段 */
  const leg = (ms: number, step: (p: number) => void, then: () => void): void => {
    const start = performance.now();
    const tick = (now: number): void => {
      const p = clamp((now - start) / ms);
      step(p);
      if (p < 1) raf = requestAnimationFrame(tick);
      else then();
    };
    raf = requestAnimationFrame(tick);
  };

  const toYear = (): void => {
    if (goal === 0) return;
    options.before();
    if (z === 1 && !aim(options.current())) {
      head(0);
      return rest();
    }
    spring(0);
  };
  const toMonth = (year: number, month: number): void => {
    // 还在缩回年历时点了另一个月：等差不多停稳才接
    if (pinch || z > 0.15) return;
    options.show(year, month);
    if (!aim(`${year}-${month}`)) {
      head(1);
      return rest();
    }
    spring(1);
  };
  const toToday = (year: number, month: number): void => {
    if (pinch) return;
    if (goal === 0) return toMonth(year, month);
    if (z < 1) return;
    options.before();
    if (still() || !aim(options.current())) return options.show(year, month);
    begin();
    const into = (): void => {
      leg(IN_MS, (p) => { z = 1 - (1 - p) ** 2.7; paint(); }, rest);
    };
    leg(OUT_MS, (p) => { z = 1 - p ** 2; paint(); }, () => {
      const start = list.scrollTop;
      options.show(year, month);
      if (!aim(`${year}-${month}`)) return rest();
      z = 0;
      const end = list.scrollTop;
      if (end === start) return into();
      list.scrollTop = start;
      paint();
      list.style.removeProperty('transform');
      leg(SCROLL_MS, (p) => { list.scrollTop = start + (end - start) * (p < 0.5 ? 2 * p * p : 1 - 2 * (1 - p) ** 2); }, into);
    });
  };

  /* 两指：月历捏小回到年历，年历里在某个月上撑开就进入那个月 */
  const gap = (): number => {
    const [a, b] = [...fingers.values()];
    return a && b ? Math.hypot(a[0] - b[0], a[1] - b[1]) : 0;
  };
  const down = (e: PointerEvent): void => {
    if (e.pointerType === 'mouse') return;
    if (e.isPrimary) fingers.clear(); // 上一次没收到松手也不会卡住
    fingers.set(e.pointerId, [e.clientX, e.clientY]);
    if (pinch) return e.stopPropagation();
    // 点开一天的时候不缩放；正在回今天、正在弹的时候也不接
    if (fingers.size !== 2 || root.dataset.zooming !== undefined || root.querySelector('.hd-days[data-open]')) return;
    if (z === 0) {
      const [a, b] = [...fingers.values()] as [[number, number], [number, number]];
      const hit = document.elementFromPoint((a[0] + b[0]) / 2, (a[1] + b[1]) / 2)?.closest<HTMLElement>('.hd-mini');
      const [year, month] = (hit?.dataset.ym ?? '').split('-').map(Number);
      if (!hit || !year || !month) return;
      options.show(year, month);
      if (!aim(`${year}-${month}`)) return;
    } else {
      options.before();
      if (!aim(options.current())) return;
    }
    e.stopPropagation();
    pinch = { gap: Math.max(1, gap()), z };
    if (!still()) begin();
  };
  const move = (e: PointerEvent): void => {
    if (!fingers.has(e.pointerId)) return;
    fingers.set(e.pointerId, [e.clientX, e.clientY]);
    if (!pinch) return;
    e.stopPropagation();
    if (fingers.size < 2) return;
    const k = gap() / pinch.gap;
    z = clamp(pinch.z + (k < 1 ? (k - 1) * 1.35 : (k - 1) * 0.6));
    if (!still()) paint();
  };
  const up = (e: PointerEvent): void => {
    if (!fingers.delete(e.pointerId)) return;
    if (!pinch) return;
    e.stopPropagation();
    quietUntil = e.timeStamp + 350;
    const start = pinch.z;
    pinch = null;
    speed = 0;
    spring(start > 0.5 ? (z < 0.78 ? 0 : 1) : z > 0.22 ? 1 : 0);
  };
  // 捏的时候不让浏览器自己滚动或放大网页
  const hold = (e: TouchEvent): void => {
    if (pinch && e.cancelable) e.preventDefault();
  };
  const click = (e: MouseEvent): void => {
    if (e.detail !== 0 && (pinch || e.timeStamp <= quietUntil)) {
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    const hit = (e.target as Element).closest<HTMLElement>('.hd-mini');
    const [year, month] = (hit?.dataset.ym ?? '').split('-').map(Number);
    if (year && month) toMonth(year, month);
  };

  stage.addEventListener('pointerdown', down, true);
  stage.addEventListener('pointermove', move, true);
  stage.addEventListener('pointerup', up, true);
  stage.addEventListener('pointercancel', up, true);
  stage.addEventListener('touchmove', hold, { capture: true, passive: false });
  stage.addEventListener('click', click, true);
  rest();

  return {
    toYear,
    toMonth,
    toToday,
    destroy: () => {
      cancelAnimationFrame(raf);
      pinch = null;
      clean();
      stage.removeEventListener('pointerdown', down, true);
      stage.removeEventListener('pointermove', move, true);
      stage.removeEventListener('pointerup', up, true);
      stage.removeEventListener('pointercancel', up, true);
      stage.removeEventListener('touchmove', hold, true);
      stage.removeEventListener('click', click, true);
      for (const name of ['--hd-title', '--hd-month', '--hd-others']) root.style.removeProperty(name);
      delete root.dataset.zooming;
    },
  };
}
