/**
 * 月历左右翻页（docs/02 §7.3），由设计窗口维护，请不要修改数值。
 *
 * 结构：容器 .hd-pages 里放三页 .hd-page，data-at 分别是 prev、now、next。
 * 点箭头时调用 go(1) 或 go(-1)，手指左右滑由这里处理。
 * 翻完时调用 onChange(方向)，它返回时新的三页必须已经在 DOM 里（React 用 flushSync），
 * 并且三页用月份做 key，这样翻过来的那一页还是同一个元素，不会闪。
 */

import { attachPaper, type Bent, type Paper } from './pagePaper';

/** 用户在设置里选的翻页效果：turn 翻页（默认）、slide 平移 */
export type PagerKind = 'turn' | 'slide';

export interface MonthPager {
  /** 1 = 下个月，-1 = 上个月。上一次还没翻完时，先立刻翻完它 */
  go: (direction: 1 | -1) => void;
  /** 正在翻就立刻翻完，并调用 onChange；手指正拖着就放回原处。没在动时什么也不做。返回后页面一定是停稳的 */
  settle: () => void;
  /** 停下并清干净三页上的样式，不调用 onChange */
  destroy: () => void;
}

const SPRING = { turn: 0.028, slide: 0.034 }; // 松手后弹簧有多紧（每毫秒）。越大越快停稳。翻书约 0.2 秒翻完，再慢用户会觉得没跟上
const NEAR = { turn: 0.015, slide: 0.0025 }; // 离终点多近就算到了（几页）。翻书最后一小段已经看不见了
const FASTEST = 0.012; // 甩得再快也只按这么快翻（每毫秒几页）
const BACK_W = 0.034; // 没滑够，放回去
const LOCK = 2.5; // 手指左右移动超过它，纸就跟着走。别处没有左右滑的，不怕弄错
const SURE = 8; // 挪了这么多，方向就看得准了
const TAP = 6; // 一共没挪过这么多就松手，是手抖，当作点了一下
const AHEAD = 12; // 屏幕画出来总比手指晚一点：按现在的速度往前多算这么久（毫秒），再加上这一下已经等了多久
const AHEAD_MOST = 22; // 往前算，最多多挪这么多 px
const LIFT = 0.7; // 起步时纸多走一截，赶到手指底下：手指离纸边多远，就多走它的这么多
const LIFT_MOST = 150; // 最多多走这么多 px
const HEAT_NEXT = 90; // 按下就先画好多半要翻的那边；过这么久（毫秒）还按着，再画另一边。点一下就松手的，别让它变慢
const STEEP = 0.7; // 斜着滑也算翻：左右至少有上下的这么多
const UPRIGHT = 24; // 上下已经滑了这么多（px）还不够斜，就不再等了
const FAR = 24; // 慢慢拖，挪过这么多 px 松手就翻过去
const FLICK = 0.08; // px/毫秒，轻轻一甩也算翻
const FLICK_BACK = 0.35; // 往回甩要这么快才算反悔：松手时手指常会往回带一点点
const STILL = 100; // 停住这么久（毫秒）再松手，就不算甩。手机一忙，松手会晚一点报上来，不能太短
const STRIPS = 12; // 一张纸切成几条来弯（拍不出图、要用复印件时）
const FOLDS = 48; // 用拍好的图翻时，纸分成几段来弯
const SLANT = (24 * Math.PI) / 180; // 捏着最上面或最下面翻时，纸斜多少
const LAG = 0.5; // 靠书脊的地方比右边慢多少，越大纸越软
const FLAT = 0.07; // 弯得比这还少（约 4°）看不出来，当作平的，先不用拿复印件
const GRIDS = '.hd-week, .hd-weekhead, .hd-month, .hd-tops[data-week]'; // 复印时，每条只留自己看得见的那几格，省得一下子画太多
const ROLLS = '.hd-fold, .hd-scroll, .hd-time[data-kind="day"] .hd-cols'; // 里面能滚动的
const SEEN_FROM = 2200; // 从多远看这张纸，和 handdrawn.css 里的 perspective 一样
const QUIET = 350; // 页面停下来多久（毫秒）以后，趁闲着先把下一次要翻的纸做好
const HURRY = 60; // 刚翻完一页多半要接着翻：只等这么久就开始备
const FRAME = 1000 / 60;

type Look = [el: HTMLElement, style: Record<string, string>];

export function attachMonthPager(root: HTMLElement, onChange: (direction: 1 | -1) => void, kind: () => PagerKind = () => 'turn'): MonthPager {
  let position = 0; // -1 = 翻到上个月，0 = 停在这个月，1 = 翻到下个月
  let flight: { to: -1 | 0 | 1; at: () => number; end: (landed: boolean) => void } | null = null; // 松手后自己走的那一段
  /** far：挪得够远，不是手抖了；from：按下时纸已经挪了多少（px，负数 = 往后翻）；ahead：往前多算了多少 px；lift：起步时纸要多走多少 px；box：按下时量好，拖的时候不再量 */
  let drag: { id: number; x: number; y: number; on: boolean; far: boolean; from: number; ahead: number; lift: number; box: DOMRect; track: [t: number, x: number][] } | null = null;
  let grip = 0.45; // 捏在哪里：-1 最上面，1 最下面。点箭头时当作捏着下半边
  let held = grip; // 手指在多高的地方：-1 最上面，1 最下面
  let quietUntil = 0;
  let pressedWhileMoving = false;
  let ended = false; // 已经拆掉了

  const page = (at: string): HTMLElement | null => root.querySelector<HTMLElement>(`.hd-page[data-at="${at}"]`);
  const reduced = (): boolean => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

  /** 摆好的样子：往哪边翻、哪种效果；look 给出某个位置时每一块该在哪 */
  interface Scene {
    key: string;
    look: (p: number) => Look[];
    clean: () => void;
    /** 手指挪了 far（px，往左是负数），纸该翻到哪；moved 反过来，由位置算手指该挪了多少 */
    follow: (far: number) => number;
    moved: (p: number) => number;
    /** 翻书的复印件分几次拿出来：ready 把这个位置看得见的先拿出来，more 再多拿一条，all 一次拿完 */
    ready?: (p: number) => void;
    more?: () => boolean;
    all?: () => void;
    /** 用拍好的图翻：直接画这一帧，不用 look */
    draw?: (p: number) => void;
  }
  interface Cut { from: number; each: number }
  interface Strip { strip: HTMLElement; sheet: HTMLElement; back: HTMLElement; dim: HTMLElement; tones: HTMLElement[]; edge: HTMLElement | null; on: boolean; at: string }
  /** 一页的复印件，切成几条。闲着的时候先做好藏着，手指一动就能用。往后翻用这一页的，往前翻用上一页的 */
  interface Book {
    width: number;
    height: number;
    cuts: { from: number; each: number; made: Strip | null }[];
    /** 斜着切时上下多出来的高度 */
    tall: number;
    /** 页面里变了什么，复印件旧了 */
    stale: boolean;
    /** 原来的格子 → 每条里对应的格子。只是换了选中哪天，改一下就行，不用重做 */
    twins: Map<Element, Element[]>;
    /** 页面还是复印时那么大 */
    fits: () => boolean;
    /** 闲着时多做一条，做完了返回 false */
    build: () => boolean;
    /** 拿出第 i 条：没做的现做 */
    show: (i: number) => void;
    /** 开始翻、翻完藏好 */
    start: () => void;
    rest: () => void;
    drop: () => void;
    /** 手指一按下就透明地摆在起点，让手机先画好；0 = 不透明了，接着用或者收走 */
    heat: (dir: 1 | -1 | 0) => void;
  }
  let set: Scene | null = null; // 现在正摆着的
  let paper: Paper | null | undefined; // 拍好的图；null = 这台手机不能用，照旧用复印件
  let landing = false; // 刚翻到，底下的页面还没画好
  const books = new Map<Element, Book>(); // 前一页、这一页、后一页各一叠，接着翻才不用现做
  let spare = 0; // 等着多拿一条的那一帧

  const slide = (dir: 1 | -1, now: HTMLElement, other: HTMLElement, width = root.clientWidth): Scene => ({
    key: `slide${dir}`,
    follow: (far) => -far / width,
    moved: (p) => -p * width,
    look: (p) => [
      [now, { transform: `translateX(${-p * 100}%)` }],
      [other, { transform: `translateX(${(dir - p) * 100}%)` }],
    ],
    clean: () => {
      for (const el of [now, other]) {
        el.style.removeProperty('transform');
        tidy(el);
      }
    },
  });

  /** 离书脊 along（0 到 1）的地方弯了多少 */
  const bend = (along: number, turned: number): number => {
    const t = Math.min(1, Math.max(0, turned * (1 + LAG) - LAG * (1 - along)));
    return Math.PI * t * t * (3 - 2 * t);
  };
  /** 把纸切成 count 段，右边弯得厉害，切细一点；靠书脊的切宽一点。spill：斜着切时两头多出来的 */
  const cutUp = (width: number, spill: number, count: number): Cut[] => {
    let from = -spill;
    return Array.from({ length: count }, (_, i) => {
      const each = ((width + spill * 2) / count) * (1.5 - i / (count - 1));
      from += each;
      return { from: from - each, each };
    });
  };
  /** 往 dir 那边翻到 p 时，纸有多弯、斜多少 */
  const poseOf = (dir: 1 | -1, p: number): { turned: number; slant: number } => {
    const gone = Math.min(1, Math.max(0, dir > 0 ? p : 1 + p));
    return {
      // 纸刚抬起来时宽度几乎不变，过了书脊又看不见了：换算一下，让纸边差不多跟着手指走
      turned: 0.6 * gone ** 0.45 + 0.06 * gone ** 6,
      // 越翻越直：到书脊跟着动的时候，已经和书脊平行了
      slant: SLANT * grip * Math.max(0, 1 - gone / 0.75),
    };
  };
  /** 翻到这里时，手指那么高的地方，纸最右边在哪（px，从书脊算起）。纸拱起来时，拱的那里比纸边还靠右 */
  const edgeOf = (dir: 1 | -1, p: number, cuts: Cut[], width: number, height: number): number => {
    const { turned, slant } = poseOf(dir, p);
    const [sin, cos] = [Math.sin(slant), Math.cos(slant)];
    const y = (held * height) / 2;
    let x = cuts[0]!.from;
    let z = 0;
    let most = -Infinity;
    for (const { from, each } of cuts) {
      const angle = bend((from + each / 2) / width, turned);
      // 这一行纸在哪里到头：到头了就不用再往右算
      const over = (u: number, at: number): number => u * cos - ((y - at * sin) / cos) * sin - width;
      const [a, b] = [over(from, x), over(from + each, x + each * Math.cos(angle))];
      if (a > 0) break;
      const part = b > 0 ? a / (a - b) : 1;
      x += each * part * Math.cos(angle);
      z += each * part * Math.sin(angle);
      const flat = (x - y * sin) / cos;
      most = Math.max(most, width / 2 + ((flat - width / 2) * SEEN_FROM) / (SEEN_FROM - z));
      if (part < 1) break;
    }
    return most;
  };
  /** 手指和纸对上：纸最右边要正好挪这么多。越翻越靠左，对半找 */
  const fingers = (dir: 1 | -1, cuts: Cut[], width: number, height: number): Pick<Scene, 'follow' | 'moved'> => ({
    follow: (far) => {
      const want = dir > 0 ? width + far : far;
      let [low, high] = [0, 0.99];
      for (let i = 0; i < 16; i++) {
        const mid = (low + high) / 2;
        if (edgeOf(dir, dir > 0 ? mid : mid - 1, cuts, width, height) > want) low = mid;
        else high = mid;
      }
      return dir > 0 ? high : high - 1;
    },
    moved: (p) => edgeOf(dir, p, cuts, width, height) - (dir > 0 ? width : 0),
  });
  /** 越立起来越暗 */
  const shade = (angle: number): number => Math.sin(Math.min(Math.PI, Math.max(0, angle))) ** 1.5;
  /** 用拍好的图翻书：页面不动，画布盖在上面 */
  const sheet = (dir: 1 | -1, now: HTMLElement, other: HTMLElement, paper: Paper): Scene => {
    const [top, under] = dir > 0 ? [now, other] : [other, now];
    const width = root.clientWidth;
    const height = top.offsetHeight;
    const cuts = cutUp(width, (height / 2) * Math.sin(SLANT), FOLDS);
    const whole = paper.has(under, true);
    now.dataset.under = '';
    if (!whole) {
      // 刚翻过来的新一页还没拍好：底下露出真的那一页
      now.dataset.flip = other.dataset.flip = 'turn';
      other.dataset.shown = '';
      top.dataset.leaf = '';
    }
    return {
      key: `turn${dir}`,
      ...fingers(dir, cuts, width, height),
      look: () => [],
      draw: (p) => {
        const { turned, slant } = poseOf(dir, p);
        let x = cuts[0]!.from;
        let z = 0;
        const bent: Bent[] = [];
        const add = (from: number): void => void bent.push({ from, x, z, dark: shade(bend(from / width, turned)), angle: bend(from / width, turned) });
        for (const { from, each } of cuts) {
          add(from);
          const angle = bend((from + each / 2) / width, turned);
          x += each * Math.cos(angle);
          z += each * Math.sin(angle);
        }
        add(cuts.at(-1)!.from + cuts.at(-1)!.each);
        // 纸快立起来时，边上那条线会细得断开，按看过去有多窄来加宽，看着一直一样粗
        const edge = [-0.5, 0, 0.5].map((row) => {
          const along = width * Math.cos(slant) + row * height * Math.sin(slant);
          const { x, z, angle } = bent.findLast((one) => one.from <= along) ?? bent[0]!;
          return 2 / Math.max(0.05, Math.abs(Math.cos(angle) + ((x - width / 2) * Math.sin(angle)) / (SEEN_FROM - z)));
        });
        paper.draw(top, whole ? under : null, bent, slant, edge);
      },
      clean: () => {
        paper.hide(landing);
        delete now.dataset.under;
        delete top.dataset.leaf;
      },
    };
  };
  const isOpen = (el: HTMLElement): boolean => el.querySelector('.hd-days[data-shown]') !== null;
  /** 给这一页做一叠复印件（先是空的，用到哪条做哪条） */
  const copyOf = (top: HTMLElement): Book => {
    // 先把要量的都量好再动手改，免得浏览器来回重排
    const width = root.clientWidth;
    const height = top.offsetHeight;
    const offset = top.offsetTop;
    const frame = top.getBoundingClientRect();
    const most = Math.sin(SLANT); // 斜到最厉害时
    const least = Math.cos(SLANT);
    const spill = (height / 2) * most; // 斜着切时，两头要多出来这么宽
    const tall = width * most; // 上下也要多出来这么高，斜过去才盖得住角上
    /** 这一块在各种斜度下会碰到的左右范围 */
    const reach = (el: Element): [number, number] => {
      const box = el.getBoundingClientRect();
      const lean = Math.max(Math.abs(box.top - frame.top - height / 2), Math.abs(box.bottom - frame.top - height / 2)) * most;
      return [(box.left - frame.left) * least - lean, box.right - frame.left + lean];
    };
    const grids = Array.from(top.querySelectorAll<HTMLElement>(GRIDS), (grid) => ({ rows: getComputedStyle(grid).gridTemplateRows, cells: Array.from(grid.children, reach) }));
    // 日视图、周视图里滚到了哪，复印件要跟着
    let rolled: (readonly [number, number])[] = [];
    const leaf = document.createElement('div');
    leaf.className = 'hd-leaf';
    leaf.inert = true;
    leaf.setAttribute('aria-hidden', 'true');
    leaf.dataset.idle = '';
    leaf.style.cssText = `top:${offset}px;height:${height}px`;
    const twins: Book['twins'] = new Map();
    const open = isOpen(top);
    const cuts: Book['cuts'] = cutUp(width, spill, STRIPS).map((one) => ({ ...one, made: null }));
    const make = (i: number): void => {
      const { from, each, made } = cuts[i]!;
      if (made) return;
      const strip = document.createElement('div');
      strip.className = 'hd-leaf__strip';
      strip.style.cssText = `width:${each + 0.7}px;top:${-tall}px;height:${height + tall * 2}px`; // 宽一点点，条和条之间才不会露缝
      const sheet = document.createElement('div');
      sheet.className = 'hd-leaf__sheet';
      // 只留这一条斜来斜去会用到的那一块，省手机的内存
      const start = Math.min(width, Math.max(0, from - spill / least));
      const stop = Math.min(width, Math.max(0, (from + each + spill) / least));
      sheet.style.cssText = `left:${start}px;width:${Math.max(0, stop - start)}px;height:${height}px;top:${tall}px;transform-origin:${-start}px 50%`;
      const copy = top.cloneNode(true) as HTMLElement;
      for (const name of ['data-at', 'data-leaf', 'data-shown', 'data-flip', 'inert', 'aria-hidden']) copy.removeAttribute(name);
      copy.className = 'hd-page hd-leaf__page';
      copy.style.cssText = `left:${-start}px;width:${width}px`;
      const cells = [...copy.querySelectorAll('.hd-cell')];
      const [near, far] = [from - 2, from + each + 2];
      copy.querySelectorAll<HTMLElement>(GRIDS).forEach((grid, g) => {
        // 每排多高先定死，拿掉几格也不会变矮，下面的才不会往上跑
        grid.style.gridTemplateRows = grids[g]?.rows ?? '';
        let cell = 0;
        Array.from(grid.children).forEach((el, n) => {
          const [a, b] = grids[g]?.cells[n] ?? [near, far];
          if (!(el instanceof SVGElement)) {
            // 拿掉别的格以后，留下的还待在原来那一格
            (el as HTMLElement).style.gridArea = `${Math.floor(cell / 7) + 1} / ${(cell % 7) + 1}`;
            cell++;
          }
          if (b < near || a > far) el.remove();
        });
      });
      // 点开一天的那一块没露出来，不用复印；id 和日期去掉，免得按它们找格子时找到复印件
      for (const el of copy.querySelectorAll('.hd-days:not([data-shown]) > .hd-dayview')) el.remove();
      for (const name of ['id', 'data-date']) for (const el of copy.querySelectorAll(`[${name}]`)) el.removeAttribute(name);
      top.querySelectorAll('.hd-cell').forEach((el, n) => {
        const cell = cells[n];
        if (cell && copy.contains(cell)) twins.set(el, [...(twins.get(el) ?? []), cell]);
      });
      const back = document.createElement('b');
      const tones = [document.createElement('i'), document.createElement('i')];
      // 明暗顺着弯的方向，又不能画到纸外面，所以放在纸里面再斜回去
      const dim = document.createElement('div');
      dim.className = 'hd-leaf__dim';
      dim.style.cssText = `left:${-start}px;width:${each + 0.7}px;top:${-tall}px;height:${height + tall * 2}px`;
      dim.append(...tones);
      sheet.append(copy, back, dim);
      let edge: HTMLElement | null = null;
      if (stop === width) {
        edge = document.createElement('div');
        edge.className = 'hd-leaf__edge';
        sheet.append(edge);
      }
      strip.append(sheet);
      // 前后要按从左到右排，后面的盖住前面的
      leaf.insertBefore(strip, cuts.slice(i + 1).find((one) => one.made)?.made?.strip ?? null);
      cuts[i]!.made = { strip, sheet, back, dim, tones, edge, on: false, at: '' };
    };
    /** 拿出来：没做的现做 */
    const show = (i: number): void => {
      make(i);
      const made = cuts[i]!.made!;
      if (made.on) return;
      made.on = true;
      made.strip.dataset.on = '';
      const at = rolled.join();
      if (made.at === at) return;
      made.at = at;
      made.sheet.querySelectorAll<HTMLElement>(ROLLS).forEach((el, n) => {
        const [y, x] = rolled[n] ?? [0, 0];
        el.scrollTop = y;
        el.scrollLeft = x;
      });
    };
    root.append(leaf);
    return {
      width,
      height,
      cuts,
      tall,
      twins,
      stale: false,
      // 点开着一天时复印的，关上以后就不能用了；反过来也一样
      fits: () => !open && !isOpen(top) && top.isConnected && root.clientWidth === width && top.offsetHeight === height && top.offsetTop === offset,
      build: () => {
        const next = cuts.findLastIndex((one) => !one.made);
        if (next < 0) return false;
        make(next);
        // 先放开排好版再藏起来：浏览器会记住排好的样子，要用时不用重新排
        const { strip, sheet } = cuts[next]!.made!;
        strip.dataset.on = '';
        sheet.getBoundingClientRect();
        delete strip.dataset.on;
        return true;
      },
      show,
      start: () => {
        rolled = Array.from(top.querySelectorAll<HTMLElement>(ROLLS), (el) => [el.scrollTop, el.scrollLeft] as const);
        delete leaf.dataset.idle;
      },
      rest: () => {
        // 先藏好留着，页面没变的话下次还能用
        leaf.dataset.idle = '';
        for (const { made } of cuts) {
          if (!made?.on) continue;
          made.on = false;
          delete made.strip.dataset.on;
        }
      },
      drop: () => leaf.remove(),
      heat: (dir) => {
        if (dir === 0) {
          leaf.style.removeProperty('opacity');
          leaf.style.removeProperty('overflow');
          return;
        }
        leaf.style.opacity = '0.01';
        leaf.style.overflow = 'hidden'; // 每条都比这一页高，按着时也不能把日历撑大
        let x = cuts[0]!.from;
        let z = 0;
        cuts.forEach(({ from, each }, i) => {
          show(i);
          const angle = bend((from + each / 2) / width, 0.6 * (dir > 0 ? 0.002 : 0.998) ** 0.45);
          const { strip, sheet, back } = cuts[i]!.made!;
          strip.style.transform = `translate3d(${x.toFixed(2)}px, 0, ${z.toFixed(2)}px) rotateY(${(-(angle * 180) / Math.PI).toFixed(2)}deg)`;
          sheet.style.transform = `translateX(${(-from).toFixed(2)}px)`;
          back.style.opacity = angle > Math.PI * 0.48 ? '1' : '0';
          x += each * Math.cos(angle);
          z += each * Math.sin(angle);
        });
      },
    };
  };
  /**
   * 翻书：书脊在左边，整页绕着它翻过去。纸是软的，右边先抬起来，靠书脊的地方后跟上；
   * 捏着上角或下角翻，那个角先翘起来，纸斜着弯（grip：-1 最上面，1 最下面）。
   * 一张纸顺着弯的方向切成几条，每条各转各的角度，连起来就是弯的；转过去以后露出素的纸背。
   * 每条是这一页的复印件，只留自己看得见的那几格。只用 transform 和 opacity，页面忙的时候也不会顿。
   * 复印很费力，不一次做完：刚掀起来时靠书脊那边还是平的，先露出原来那一页的左半边顶着，
   * 只复印已经弯了的几条，剩下的每一帧补一条。
   */
  const turn = (dir: 1 | -1, now: HTMLElement, other: HTMLElement): Scene => {
    const top = dir > 0 ? now : other;
    let book = books.get(top);
    if (!book || book.stale || !book.fits()) {
      book?.drop();
      books.set(top, (book = copyOf(top)));
    }
    const { width, height, cuts, tall, show } = book;
    cool(book);
    book.start();
    top.dataset.leaf = '';
    let covered = false;
    const left = (): number[] => cuts.flatMap((one, i) => (one.made?.on ? [] : [i]));
    /** 都复印好了，也没有平的地方了，原来那页就不用露出来了 */
    const cover = (): void => {
      if (covered) return;
      covered = true;
      top.dataset.leaf = '';
      top.style.removeProperty('clip-path');
      tidy(top);
    };
    return {
      key: `turn${dir}`,
      ...fingers(dir, cuts, width, height),
      ready: (p) => {
        if (covered) return;
        const { turned, slant } = poseOf(dir, p);
        const flat = cuts.findIndex(({ from, each }) => bend((from + each) / width, turned) > FLAT);
        // 弯了的都要；往前翻刚开始时，大半张还在书脊左边、屏幕外面，先不做
        const lean = Math.abs(Math.sin(slant)) * (height / 2 + tall);
        const seen = (x: number, z: number): number => width / 2 + ((x - width / 2) * SEEN_FROM) / (SEEN_FROM - z);
        let x = cuts[0]!.from;
        let z = 0;
        cuts.forEach(({ from, each }, i) => {
          const angle = bend((from + each / 2) / width, turned);
          const before = seen(x, z);
          x += each * Math.cos(angle);
          z += each * Math.sin(angle);
          if (i >= flat && Math.max(before, seen(x, z)) + lean > -8) show(i);
        });
        if (flat <= 0 && left().length === 0) {
          cover();
          return;
        }
        // 还平着的那一半：一直露着原来那页，顺着弯的方向裁齐，多露一点点压在第一条下面。
        // 那里的复印件做好了也先垫着，万一手机晚一帧才画出来，不会闪一下下个月
        const line = cuts[Math.max(0, flat)]!.from + 1;
        const at = (y: number): string => `${((line - y * Math.sin(slant)) / Math.cos(slant)).toFixed(2)}px`;
        top.dataset.leaf = 'half';
        top.style.clipPath = `polygon(0 0, ${at(-height / 2)} 0, ${at(height / 2)} 100%, 0 100%)`;
      },
      more: () => {
        const next = left().at(-1);
        if (next === undefined) return false;
        show(next);
        return true;
      },
      all: () => {
        for (const i of left()) show(i);
        cover();
      },
      look: (p) => {
        const { turned, slant } = poseOf(dir, p);
        const deg = (slant * 180) / Math.PI;
        let x = cuts[0]!.from;
        let z = 0;
        const out: Look[] = [];
        for (const { from, each, made } of cuts) {
          const angle = bend((from + each / 2) / width, turned);
          if (made?.on) {
            const { strip, sheet, back, dim, tones, edge } = made;
            // 先在弯的方向上摆好这一条，再整张斜过来
            out.push([strip, { transform: `rotate(${deg.toFixed(3)}deg) translate3d(${x.toFixed(2)}px, 0, ${z.toFixed(2)}px) rotateY(${(-(angle * 180) / Math.PI).toFixed(2)}deg)` }]);
            // 里面的纸反着转回来，字才是正的
            out.push([sheet, { transform: `translateX(${(-from).toFixed(2)}px) rotate(${(-deg).toFixed(3)}deg)` }]);
            out.push([dim, { transform: `rotate(${deg.toFixed(3)}deg) translateX(${from.toFixed(2)}px)` }]);
            out.push([back, { opacity: angle > Math.PI * 0.48 ? '1' : '0' }]);
            // 越立起来越暗。左右两头各管一半，和隔壁接上，看不出一条一条的
            out.push([tones[0]!, { opacity: shade(bend(from / width, turned)).toFixed(3) }]);
            out.push([tones[1]!, { opacity: shade(bend((from + each) / width, turned)).toFixed(3) }]);
            if (edge) {
              // 纸快立起来时，边上那条线会细得断开，按看过去有多窄来加宽，看着一直一样粗
              const deep = SEEN_FROM - z;
              const seen = Math.abs(Math.cos(angle) + ((x - width / 2) * Math.sin(angle)) / deep);
              out.push([edge, { transform: `scaleX(${(1 / Math.max(0.03, seen)).toFixed(2)})` }]);
            }
          }
          x += each * Math.cos(angle);
          z += each * Math.sin(angle);
        }
        return out;
      },
      clean: () => {
        book.rest();
        top.style.removeProperty('clip-path');
        tidy(top);
        delete top.dataset.leaf;
      },
    };
  };
  const tidy = (el: HTMLElement): void => {
    // 先读一次再删：样式刚改完就删，Chrome 会留下一个空的 style
    if (el.getAttribute('style') === '') el.removeAttribute('style');
  };

  const clean = (): void => {
    cancelAnimationFrame(spare);
    spare = 0;
    set?.clean();
    set = null;
    for (const el of root.children) for (const name of ['data-shown', 'data-flip']) el.removeAttribute(name);
  };
  /** 三页恢复原样 */
  const rest = (): void => {
    position = 0;
    clean();
    delete root.dataset.moving;
    soon();
  };

  /**
   * 页面里变了什么，那一页的复印件就旧了，等闲下来扔掉重做。看不出来的不算：
   * 自己写在页上的、三页轮换、飘着的节日装扮、点开又关上的那一天；只是换了选中哪天，在复印件上也改一下就行。
   */
  const changed = (list: MutationRecord[]): void => {
    let real = false;
    for (const { target, type, attributeName, addedNodes, removedNodes } of list) {
      const el = target instanceof Element ? target : target.parentElement;
      if (el === root) {
        real ||= [...addedNodes, ...removedNodes].some((one) => one instanceof Element && one.matches('.hd-page'));
        continue;
      }
      if (!el || el.closest('.hd-leaf, .hd-fest, .hd-dayview, .hd-paper-flip')) continue;
      if (type === 'attributes') {
        const name = attributeName ?? '';
        if (el.parentElement === root && /^(style|inert|aria-hidden|data-(at|leaf|shown|flip|under))$/.test(name)) continue;
        if (/^(data-(pointer|pos)|aria-(expanded|label))$/.test(name) || (/^(style|inert)$/.test(name) && el.matches('.hd-weekrow'))) continue;
        if (el.matches('.hd-days') && /^(style|data-(shown|open|fresh|moving|glide|scrolls))$/.test(name)) continue; // 点开一天、关上：开着的时候不用它（fits），关上又是老样子
        if (name === 'data-selected' && el.matches('.hd-cell')) {
          paper?.stale(el.closest<HTMLElement>('.hd-page')!, true);
          soon();
          for (const { twins } of books.values()) for (const twin of twins.get(el) ?? []) twin.toggleAttribute(name, el.hasAttribute(name));
          continue;
        }
      } else if (el.matches('.hd-days') && [...addedNodes, ...removedNodes].every((one) => one instanceof Element && one.matches('.hd-dayview'))) continue;
      real = true;
      const changedPage = el.closest<HTMLElement>('.hd-page');
      if (changedPage) paper?.stale(changedPage);
      const book = books.get(changedPage ?? el);
      if (book) book.stale = true;
    }
    if (real) soon();
  };
  const watch = new MutationObserver(changed);
  watch.observe(root, { subtree: true, childList: true, characterData: true, attributes: true });
  // 夜间、马克笔颜色、字号写在 html 上，点阵的位置写在 root 上：停在日历上时换了，拍好的图闲下来也要重拍。复印件自己会跟着变，不用管
  const skin = new MutationObserver(() => {
    if (paper?.works()) soon();
  });
  skin.observe(document.documentElement, { attributes: true });
  skin.observe(root, { attributes: true, attributeFilter: ['style'] });
  let wait = 0;
  let last: 1 | -1 = 1; // 上一次往哪边翻
  let doneAt = -Infinity; // 上一次什么时候翻完
  /** 停下来一会儿以后，趁闲着一条一条做 */
  const soon = (ms = performance.now() - doneAt < 1000 ? (paper?.works() ? 16 : HURRY) : QUIET): void => {
    clearTimeout(wait);
    wait = window.setTimeout(prepare, ms);
  };
  const prepare = (): void => {
    if (ended || drag || reduced() || kind() !== 'turn' || root.clientWidth === 0) return;
    // 正拿着一条安排在挑日子（dayDrag.ts）、正在年历和月历之间缩放（yearView.ts）：等停下来再做
    if (root.closest('[data-dragging], [data-zooming]')) return soon();
    // 接着往前、往后各翻两下都用得上：这一页、前一页先做，后一页留给下一下
    // 正在自己翻过去的时候也能做（那张纸是浏览器在播，不挡），只是不碰正翻着的两页里要用的那叠
    const pages = (last > 0 ? ['now', 'next', 'prev'] : ['prev', 'now', 'next']).map(page);
    for (const [el, book] of books) {
      if (flight || pages.includes(el as HTMLElement) && !book.stale && (isOpen(el as HTMLElement) || book.fits())) continue;
      book.drop();
      books.delete(el);
    }
    const shown = page('now');
    if (shown && isOpen(shown)) return; // 点开着一天，多半不会翻，先不做
    if (paper === undefined) paper = attachPaper(root, ROLLS, () => soon(30));
    if (paper?.works()) {
      if (flight || root.dataset.moving !== undefined) return soon();
      for (const book of books.values()) book.drop(); // 没拍好时临时用过的复印件，用不着了
      books.clear();
      return void paper.shoot(pages.filter((one) => one !== null));
    }
    for (const el of pages) {
      if (!el || (flight && el.dataset.leaf !== undefined)) continue;
      let book = books.get(el);
      if (!book) books.set(el, (book = copyOf(el)));
      if (!book.build()) continue;
      wait = window.setTimeout(prepare, 30); // 每条只要几毫秒，隔开做，不挡别的
      return;
    }
  };

  /** 换了方向或效果才重新摆，平常每一帧只改真正在变的几样，日程多时才不卡 */
  const lay = (dir: 1 | -1): Scene | null => {
    const how = kind();
    if (set?.key === `${how}${dir}`) return set;
    clean();
    const now = page('now');
    const other = page(dir > 0 ? 'next' : 'prev');
    if (!now || !other) return null;
    changed(watch.takeRecords());
    const scene = how === 'slide' ? slide(dir, now, other) : paper?.has(dir > 0 ? now : other, true) ? sheet(dir, now, other, paper) : turn(dir, now, other); // 要量的都在动手改之前量，免得浏览器来回重排
    root.dataset.moving = how;
    if (scene.draw) return (set = scene);
    now.dataset.flip = other.dataset.flip = how; // 样式认这个，不写成「[data-moving] 里面的什么」：那样每次一动，浏览器要把里面几千个元素都查一遍
    other.dataset.shown = '';
    return (set = scene);
  };

  const paint = (p: number): void => {
    position = p;
    if (p === 0) {
      clean(); // 手指正好拖回原处
      return;
    }
    const scene = lay(p > 0 ? 1 : -1);
    if (scene?.draw) return scene.draw(p);
    scene?.ready?.(p);
    for (const [el, style] of scene?.look(p) ?? []) Object.assign(el.style, style);
    if (scene?.more && !spare) spare = requestAnimationFrame(refill);
  };
  /** 趁手指还在拖，每一帧补一条复印件 */
  const refill = (): void => {
    spare = 0;
    if (!flight && set?.more?.()) paint(position);
  };

  /**
   * 松手后自己走完。从手指松开那一刻的速度接着走，不会突然变快变慢；
   * 交给浏览器的动画去播，这时页面在忙别的也不会顿。speed：每毫秒走几页。
   */
  const run = (to: -1 | 0 | 1, speed: number): void => {
    const how = kind();
    // 点箭头往前翻：上个月一开始整张都在书脊左边，看不见的那段跳过，一点就动
    const from = position === 0 && to < 0 ? (lay(-1)?.follow(0) ?? 0) : position;
    const w = to === 0 ? BACK_W : SPRING[how];
    const near = to === 0 ? NEAR.slide : NEAR[how];
    const a = from - to;
    // 临界阻尼：不来回晃。冲得太快会越过去，所以速度封顶
    let b = Math.max(-FASTEST, Math.min(FASTEST, speed)) + w * a;
    if (b * a < 0) b = 0;
    const where = (t: number): number => to + (a + b * t) * Math.exp(-w * t);
    let ms = FRAME;
    while (ms < 900 && Math.abs(where(ms) - to) > near) ms += FRAME;
    const dir = (to || Math.sign(from)) as 1 | -1 | 0;
    const scene = dir === 0 ? null : lay(dir);
    if (scene?.draw) return glide(to, where, ms, scene.draw);
    scene?.all?.();
    const frames: Look[][] = [];
    const steps = Math.ceil(ms / FRAME);
    if (scene) for (let i = 0; i <= steps; i++) frames.push(scene.look(i === steps ? to : where(i * FRAME)));
    const playing = (frames[0] ?? []).map(([el], n) => el.animate(frames.map((frame) => frame[n]![1]), { duration: steps * FRAME, fill: 'both' }));
    const lead = playing[0];
    const end = (landed: boolean): void => {
      flight = null;
      if (lead) lead.onfinish = null;
      if (landed) {
        if (to !== 0) {
          onChange(to);
          last = to;
          doneAt = performance.now();
        }
        rest();
      }
      for (const one of playing) one.cancel();
    };
    flight = { to, at: () => where(Number(lead?.currentTime ?? 0)), end };
    if (lead) lead.onfinish = () => end(true);
    else end(true);
    soon(HURRY);
  };
  /** 用拍好的图翻：松手后每一帧画一次，手机刷新多快就画多快 */
  const glide = (to: -1 | 0 | 1, where: (t: number) => number, ms: number, draw: (p: number) => void): void => {
    const start = performance.now();
    let next = 0;
    const gone = (): number => Math.max(0, performance.now() - start);
    const end = (landed: boolean): void => {
      cancelAnimationFrame(next);
      flight = null;
      if (!landed) return;
      if (to !== 0) {
        draw(to);
        onChange(to);
        last = to;
        doneAt = performance.now();
        landing = true;
      }
      rest();
      landing = false;
    };
    const step = (): void => {
      const t = gone();
      if (t >= ms) return end(true);
      draw(where(t));
      next = requestAnimationFrame(step);
    };
    flight = { to, at: () => where(Math.min(ms, gone())), end };
    step();
  };
  const finish = (): void => flight?.end(true);

  const settle = (): void => {
    drag = null;
    cool();
    if (flight) finish();
    else if (root.dataset.moving !== undefined || position !== 0) rest();
  };

  const go = (direction: 1 | -1): void => {
    finish();
    drag = null;
    held = grip = 0.45;
    if (reduced()) {
      rest();
      onChange(direction);
    } else run(direction, 0);
  };

  let hot: Book[] = []; // 已经先画好、还没用上的
  let heating = 0;
  /** 收走先画好的；keep 这一叠马上要用，不收 */
  const cool = (keep?: Book): void => {
    clearTimeout(heating);
    for (const book of hot) {
      book.heat(0);
      if (book !== keep) book.rest();
    }
    hot = [];
  };
  /** 手指按下到开始动，中间有几十毫秒空着：先把两边要翻的纸透明地画好，一动就能掀 */
  const heat = (dirs: (1 | -1)[]): void => {
    const [dir, ...others] = dirs;
    if (dir === undefined || !drag || set || flight) return;
    const top = page(dir > 0 ? 'now' : 'prev');
    changed(watch.takeRecords());
    const book = top && books.get(top);
    if (book && !book.stale && book.fits() && book.cuts.every((one) => one.made)) {
      hot.push(book);
      book.start();
      book.heat(dir);
    }
    heating = window.setTimeout(heat, HEAT_NEXT, others);
  };

  const down = (e: PointerEvent): void => {
    pressedWhileMoving = root.dataset.moving !== undefined;
    if (drag?.on || !e.isPrimary || e.button !== 0) return;
    quietUntil = 0; // 新按下来的一下，照常能点
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY, on: false, far: false, from: 0, ahead: 0, lift: 0, box: root.getBoundingClientRect(), track: [[e.timeStamp, e.clientX]] };
    // 快翻完了又按下来，多半要接着翻：趁手指还没动先换好，滑起来才不顿
    if (flight && flight.to !== 0 && Math.abs(flight.at() - flight.to) < 0.3) finish();
    if (!reduced() && kind() === 'turn') heat(drag.box.left + drag.box.width * 0.35 > e.clientX ? [-1, 1] : [1, -1]);
  };
  /** 手指上下挪，纸也跟着斜 */
  const hold = (y: number, box: DOMRect): void => {
    held = Math.max(-1, Math.min(1, ((y - box.top) / box.height) * 2 - 1));
    grip = Math.sign(held) * Math.abs(held) ** 0.6; // 不用捏得很靠角上，也看得出哪边先翘
  };
  const move = (e: PointerEvent): void => {
    if (!drag || e.pointerId !== drag.id) return;
    const dx = e.clientX - drag.x;
    if (!drag.on) {
      const dy = Math.abs(e.clientY - drag.y);
      const flat = Math.abs(dx) >= dy * (Math.abs(dx) < SURE ? 1.2 : STEEP); // 刚动一点点时方向还不准，斜着的再等等
      // 明明白白在上下滑，或者早就松开了（松手被别的手势接走，没传到这里）：这一下不算
      if (e.buttons === 0 || (!flat && dy > UPRIGHT)) {
        drag = null;
        cool();
      }
      if (!drag || !flat || Math.abs(dx) < LOCK) return;
      hold(e.clientY, drag.box);
      if (flight) {
        // 还在翻的时候往回拉：从现在的位置接住。顺着再翻一下：先翻完这一页
        const at = flight.at();
        if (flight.to === 0 || Math.sign(-dx) !== flight.to) {
          flight.end(false);
          drag.x = e.clientX;
          drag.from = at === 0 ? 0 : (lay(at > 0 ? 1 : -1)?.moved(at) ?? 0);
        } else finish();
      }
      drag.on = true;
      if (kind() === 'turn' && drag.from === 0) drag.lift = Math.min(LIFT_MOST, LIFT * (dx < 0 ? drag.box.right - drag.x : drag.x - drag.box.left));
    }
    // 刚动一点就变成上下滑了：放平，这一下不算翻
    const rise = Math.abs(e.clientY - drag.y);
    if (drag.from === 0 && Math.abs(dx) < SURE + 2 && rise > SURE && rise * STEEP > Math.abs(dx)) {
      drag = null;
      if (reduced()) position = 0;
      else run(0, 0);
      return;
    }
    if (!drag.far && Math.hypot(dx, e.clientY - drag.y) >= TAP) {
      drag.far = true;
      root.setPointerCapture(e.pointerId); // 手抖的时候不抢，不然点不到日期
    }
    drag.track.push([e.timeStamp, e.clientX]);
    while (drag.track.length > 2 && e.timeStamp - drag.track[0]![0] > 80) drag.track.shift();
    if (reduced()) position = -(drag.from + dx) / drag.box.width;
    else {
      hold(e.clientY, drag.box);
      drag.ahead = lead(e.timeStamp);
      follow();
    }
  };
  /** 手指最近走得多快，这一下画出来时大概又走了多少（px） */
  const lead = (at: number): number => {
    const track = drag!.track.filter(([t]) => at - t <= 40);
    const [first, last] = [track[0], track.at(-1)];
    if (!first || !last || last[0] - first[0] < 8) return 0;
    const late = Math.min(16, Math.max(0, performance.now() - at));
    const more = ((last[1] - first[1]) / (last[0] - first[0])) * (AHEAD + late);
    const most = Math.min(AHEAD_MOST, Math.abs(last[1] - drag!.x));
    return Math.max(-most, Math.min(most, more));
  };
  /** 起步时纸多走一点，很快赶到手指底下：不然手指在中间划，纸只在边上动一点点，看着像没反应 */
  const raise = (px: number, lift: number): number => px + Math.sign(px) * lift * (1 - Math.exp(-Math.max(0, Math.abs(px) - 3) / 12));
  let easing = 0;
  /** 从按下的地方算起，认出是翻页之前挪的那一点也算上，纸才不会一直落在手指后面 */
  const follow = (): void => {
    if (!drag?.on) return;
    const [at, x] = drag.track.at(-1)!;
    const far = drag.from + x - drag.x + drag.ahead;
    paint(far === 0 ? 0 : (lay(far < 0 ? 1 : -1)?.follow(raise(far, drag.lift)) ?? 0));
    cancelAnimationFrame(easing);
    if (drag.ahead === 0) return;
    // 手指停下来就不再报位置了：把多算的那点收回来
    easing = requestAnimationFrame(function ease(): void {
      if (!drag?.on || drag.track.at(-1)![0] !== at) return;
      if (performance.now() - at < 34) easing = requestAnimationFrame(ease);
      else {
        drag.ahead = Math.abs(drag.ahead) < 0.5 ? 0 : drag.ahead * 0.6;
        follow();
      }
    });
  };
  const up = (e: PointerEvent): void => {
    if (!drag || e.pointerId !== drag.id) return;
    if (!drag.on) cool();
    const { on, far: away, ahead, track, from, x, lift } = drag;
    drag = null;
    soon();
    if (!on) return;
    if (!away && from === 0) return rest(); // 手抖了一下：放平，接着来的点击照常算
    quietUntil = e.timeStamp + 350;
    const [first, last] = [track[0]!, track.at(-1)!];
    // 停住一会儿再松手，就不算有速度
    const speed = e.type === 'pointerup' && e.timeStamp - last[0] < STILL && last[0] > first[0] ? (last[1] - first[1]) / (last[0] - first[0]) : 0;
    const onward = Math.sign(speed) === -Math.sign(position);
    const flick = Math.abs(speed) > (onward ? FLICK : FLICK_BACK);
    const gone = from + last[1] - x; // 纸挪了多少 px
    const far = e.type === 'pointerup' && Math.abs(gone) > FAR;
    // 甩回去的方向，就算拖得够远也放回去
    const to = position !== 0 && (flick ? onward : far) ? (Math.sign(position) as 1 | -1) : 0;
    if (reduced()) {
      position = 0;
      if (to !== 0) onChange(to);
    } else {
      // 手指一毫秒挪几个 px，换成纸一毫秒翻多少
      const next = position === 0 || speed === 0 ? position : (set?.follow(raise(gone + ahead + speed * 8, lift)) ?? position);
      run(to, (next - position) / 8);
    }
  };
  // 告诉浏览器这一下归我们管。不说的话，Chrome 会以为页面还在惯性滑动（约 1 秒，看不出来），这期间点哪里都没反应
  const claim = (e: TouchEvent): void => {
    const track = drag?.on ? drag.track.at(-1) : undefined;
    if (e.cancelable && track && Math.abs(track[1] - drag!.x) >= TAP) e.preventDefault();
  };
  // 滑完松手、还在翻、或者翻的时候按下翻完才松手，都不要选中某一天：手指下面的日期可能已经换了
  const click = (e: MouseEvent): void => {
    const moving = root.dataset.moving !== undefined;
    const byPointer = e.detail !== 0 && (pressedWhileMoving || e.timeStamp <= quietUntil);
    if (!moving && !byPointer) return;
    e.preventDefault();
    e.stopPropagation();
  };

  root.addEventListener('pointerdown', down);
  root.addEventListener('pointermove', move);
  root.addEventListener('pointerup', up);
  root.addEventListener('pointercancel', up);
  root.addEventListener('touchmove', claim, { passive: false });
  root.addEventListener('click', click, true);
  soon(QUIET * 2); // 刚打开时别的也在忙，多等一会儿
  return {
    go,
    settle,
    destroy: () => {
      drag = null;
      cool();
      flight?.end(false);
      ended = true;
      rest();
      for (const book of books.values()) book.drop();
      books.clear();
      paper?.drop();
      paper = null;
      clearTimeout(wait);
      watch.disconnect();
      skin.disconnect();
      root.removeEventListener('pointerdown', down);
      root.removeEventListener('pointermove', move);
      root.removeEventListener('pointerup', up);
      root.removeEventListener('pointercancel', up);
      root.removeEventListener('touchmove', claim);
      root.removeEventListener('click', click, true);
    },
  };
}
