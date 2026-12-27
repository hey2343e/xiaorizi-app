/**
 * 月历左右翻页（docs/02 §7.3），由设计窗口维护，请不要修改数值。
 *
 * 结构：容器 .hd-pages 里放三页 .hd-page，data-at 分别是 prev、now、next。
 * 点箭头时调用 go(1) 或 go(-1)，手指左右滑由这里处理。
 * 翻完时调用 onChange(方向)，它返回时新的三页必须已经在 DOM 里（React 用 flushSync），
 * 并且三页用月份做 key，这样翻过来的那一页还是同一个元素，不会闪。
 */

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

const SPRING = { turn: 0.0125, slide: 0.02 }; // 松手后弹簧有多紧（每毫秒）。越大越快停稳；翻书慢一点才看得清
const NEAR = { turn: 0.015, slide: 0.0025 }; // 离终点多近就算到了（几页）。翻书最后一小段已经看不见了
const FASTEST = 0.006; // 甩得再快也只按这么快翻（每毫秒几页）
const BACK_W = 0.024; // 没滑够，放回去
const LOCK = 8; // 手指移动超过它，才决定是左右翻还是上下滑
const FLICK = 0.35; // px/毫秒，轻轻一甩也算翻
const STRIPS = 12; // 一张纸切成几条来弯
const SLANT = (24 * Math.PI) / 180; // 捏着最上面或最下面翻时，纸斜多少
const LAG = 0.5; // 靠书脊的地方比右边慢多少，越大纸越软
const GRIDS = '.hd-week, .hd-weekhead, .hd-month, .hd-tops[data-week]'; // 复印时，每条只留自己看得见的那几格，省得一下子画太多
const ROLLS = '.hd-scroll, .hd-time[data-kind="day"] .hd-cols'; // 里面能滚动的
const SEEN_FROM = 2200; // 从多远看这张纸，和 handdrawn.css 里的 perspective 一样
const START = 0.002; // 刚开始翻时先挪这么一点点
const FRAME = 1000 / 60;

type Look = [el: HTMLElement, style: Record<string, string>];

export function attachMonthPager(root: HTMLElement, onChange: (direction: 1 | -1) => void, kind: () => PagerKind = () => 'turn'): MonthPager {
  let position = 0; // -1 = 翻到上个月，0 = 停在这个月，1 = 翻到下个月
  let flight: { to: -1 | 0 | 1; at: () => number; end: (landed: boolean) => void } | null = null; // 松手后自己走的那一段
  let drag: { id: number; x: number; y: number; on: boolean; from: number; track: [t: number, x: number][] } | null = null;
  let grip = 0.45; // 捏在哪里：-1 最上面，1 最下面。点箭头时当作捏着下半边
  let quietUntil = 0;
  let pressedWhileMoving = false;

  const page = (at: string): HTMLElement | null => root.querySelector<HTMLElement>(`.hd-page[data-at="${at}"]`);
  const reduced = (): boolean => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

  /** 现在摆的样子：往哪边翻、哪种效果；look 给出某个位置时每一块该在哪 */
  let set: {
    key: string;
    look: (p: number) => Look[];
    clean: () => void;
    /** 翻书的复印件分几次做：ready 把这个位置看得见的先做好，more 再多做一条，all 一次做完 */
    ready?: (p: number) => void;
    more?: () => boolean;
    all?: () => void;
  } | null = null;
  let spare = 0; // 等着多做一条的那一帧

  const slide = (dir: 1 | -1, now: HTMLElement, other: HTMLElement): NonNullable<typeof set> => ({
    key: `slide${dir}`,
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

  /**
   * 翻书：书脊在左边，整页绕着它翻过去。纸是软的，右边先抬起来，靠书脊的地方后跟上；
   * 捏着上角或下角翻，那个角先翘起来，纸斜着弯（grip：-1 最上面，1 最下面）。
   * 一张纸顺着弯的方向切成几条，每条各转各的角度，连起来就是弯的；转过去以后露出素的纸背。
   * 每条是这一页的复印件，只留自己看得见的那几格。只用 transform 和 opacity，页面忙的时候也不会顿。
   * 复印很费力，不一次做完：刚掀起来时靠书脊那边还是平的，先露出原来那一页的左半边顶着，
   * 只复印已经弯了的几条，剩下的每一帧补一条。
   */
  const turn = (dir: 1 | -1, now: HTMLElement, other: HTMLElement): NonNullable<typeof set> => {
    const top = dir > 0 ? now : other;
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
    const rolled = Array.from(top.querySelectorAll<HTMLElement>(ROLLS), (el) => [el.scrollTop, el.scrollLeft] as const);
    const leaf = document.createElement('div');
    leaf.className = 'hd-leaf';
    leaf.inert = true;
    leaf.setAttribute('aria-hidden', 'true');
    leaf.style.cssText = `top:${offset}px;height:${height}px`;
    interface Strip { strip: HTMLElement; sheet: HTMLElement; back: HTMLElement; dim: HTMLElement; tones: HTMLElement[]; edge: HTMLElement | null }
    const cuts: { from: number; each: number; made: Strip | null }[] = [];
    let cut = -spill;
    for (let i = 0; i < STRIPS; i++) {
      // 右边弯得厉害，切细一点；靠书脊的切宽一点
      const each = ((width + spill * 2) / STRIPS) * (1.5 - i / (STRIPS - 1));
      cuts.push({ from: cut, each, made: null });
      cut += each;
    }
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
      for (const name of ['data-at', 'data-leaf', 'data-shown']) copy.removeAttribute(name);
      copy.className = 'hd-page hd-leaf__page';
      copy.style.cssText = `left:${-start}px;width:${width}px`;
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
      for (const el of copy.querySelectorAll('[id]')) el.removeAttribute('id');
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
      sheet.querySelectorAll<HTMLElement>(ROLLS).forEach((el, n) => {
        const [y, x] = rolled[n] ?? [0, 0];
        if (y) el.scrollTop = y;
        if (x) el.scrollLeft = x;
      });
      cuts[i]!.made = { strip, sheet, back, dim, tones, edge };
    };
    root.append(leaf);
    top.dataset.leaf = '';
    const bend = (along: number, turned: number): number => {
      const t = Math.min(1, Math.max(0, turned * (1 + LAG) - LAG * (1 - along)));
      return Math.PI * t * t * (3 - 2 * t);
    };
    const shade = (angle: number): string => (Math.sin(Math.min(Math.PI, Math.max(0, angle))) ** 1.5).toFixed(3);
    /** 翻到这里时纸有多弯、斜多少 */
    const pose = (p: number): { turned: number; slant: number } => {
      const gone = Math.min(1, Math.max(0, dir > 0 ? p : 1 + p));
      return {
        // 纸刚抬起来时宽度几乎不变，过了书脊又看不见了：换算一下，让纸边差不多跟着手指走
        turned: 0.6 * gone ** 0.45 + 0.06 * gone ** 6,
        // 越翻越直：到书脊跟着动的时候，已经和书脊平行了
        slant: SLANT * grip * Math.max(0, 1 - gone / 0.75),
      };
    };
    let covered = false;
    const left = (): number[] => cuts.flatMap((one, i) => (one.made ? [] : [i]));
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
      ready: (p) => {
        if (covered) return;
        const { turned, slant } = pose(p);
        const flat = cuts.findIndex(({ from, each }) => bend((from + each) / width, turned) > 0);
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
          if (i >= flat && Math.max(before, seen(x, z)) + lean > -8) make(i);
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
        make(next);
        return true;
      },
      all: () => {
        for (const i of left()) make(i);
        cover();
      },
      look: (p) => {
        const { turned, slant } = pose(p);
        const deg = (slant * 180) / Math.PI;
        let x = cuts[0]!.from;
        let z = 0;
        const out: Look[] = [];
        for (const { from, each, made } of cuts) {
          const angle = bend((from + each / 2) / width, turned);
          if (made) {
            const { strip, sheet, back, dim, tones, edge } = made;
            // 先在弯的方向上摆好这一条，再整张斜过来
            out.push([strip, { transform: `rotate(${deg.toFixed(3)}deg) translate3d(${x.toFixed(2)}px, 0, ${z.toFixed(2)}px) rotateY(${(-(angle * 180) / Math.PI).toFixed(2)}deg)` }]);
            // 里面的纸反着转回来，字才是正的
            out.push([sheet, { transform: `translateX(${(-from).toFixed(2)}px) rotate(${(-deg).toFixed(3)}deg)` }]);
            out.push([dim, { transform: `rotate(${deg.toFixed(3)}deg) translateX(${from.toFixed(2)}px)` }]);
            out.push([back, { opacity: angle > Math.PI * 0.48 ? '1' : '0' }]);
            // 越立起来越暗。左右两头各管一半，和隔壁接上，看不出一条一条的
            out.push([tones[0]!, { opacity: shade(bend(from / width, turned)) }]);
            out.push([tones[1]!, { opacity: shade(bend((from + each) / width, turned)) }]);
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
        leaf.remove();
        covered = false;
        cover();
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
    for (const el of root.querySelectorAll<HTMLElement>('.hd-page[data-shown]')) delete el.dataset.shown;
  };
  /** 三页恢复原样 */
  const rest = (): void => {
    position = 0;
    clean();
    delete root.dataset.moving;
  };

  /** 换了方向或效果才重新摆，平常每一帧只改真正在变的几样，日程多时才不卡 */
  const lay = (dir: 1 | -1): typeof set => {
    const how = kind();
    if (root.dataset.moving !== how) root.dataset.moving = how;
    if (set?.key === `${how}${dir}`) return set;
    clean();
    const now = page('now');
    const other = page(dir > 0 ? 'next' : 'prev');
    if (!now || !other) return null;
    other.dataset.shown = '';
    set = (how === 'slide' ? slide : turn)(dir, now, other);
    return set;
  };

  const paint = (p: number): void => {
    position = p;
    if (p === 0) {
      clean(); // 手指正好拖回原处
      return;
    }
    const scene = lay(p > 0 ? 1 : -1);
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
    const from = position;
    const how = kind();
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
        if (to !== 0) onChange(to);
        rest();
      }
      for (const one of playing) one.cancel();
    };
    flight = { to, at: () => where(Number(lead?.currentTime ?? 0)), end };
    if (lead) lead.onfinish = () => end(true);
    else end(true);
  };
  const finish = (): void => flight?.end(true);

  const settle = (): void => {
    drag = null;
    if (flight) finish();
    else if (root.dataset.moving !== undefined || position !== 0) rest();
  };

  const go = (direction: 1 | -1): void => {
    finish();
    drag = null;
    grip = 0.45;
    if (reduced()) {
      rest();
      onChange(direction);
    } else run(direction, 0);
  };

  const down = (e: PointerEvent): void => {
    pressedWhileMoving = root.dataset.moving !== undefined;
    if (drag || !e.isPrimary || e.button !== 0) return;
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY, on: false, from: 0, track: [] };
    // 快翻完了又按下来，多半要接着翻：趁手指还没动先换好，滑起来才不顿
    if (flight && flight.to !== 0 && Math.abs(flight.at() - flight.to) < 0.3) finish();
  };
  /** 手指上下挪，纸也跟着斜 */
  const hold = (y: number): void => {
    const box = root.getBoundingClientRect();
    const at = Math.max(-1, Math.min(1, ((y - box.top) / box.height) * 2 - 1));
    grip = Math.sign(at) * Math.abs(at) ** 0.6; // 不用捏得很靠角上，也看得出哪边先翘
  };
  const move = (e: PointerEvent): void => {
    if (!drag || e.pointerId !== drag.id) return;
    const dx = e.clientX - drag.x;
    if (!drag.on) {
      const dy = Math.abs(e.clientY - drag.y);
      if (Math.max(Math.abs(dx), dy) < LOCK) return;
      if (dy >= Math.abs(dx)) {
        drag = null;
        return;
      }
      if (flight) {
        // 还在翻的时候往回拉：从现在的位置接住。顺着再翻一下：先翻完这一页
        const at = flight.at();
        if (flight.to === 0 || Math.sign(-dx) !== flight.to) {
          drag.from = at;
          flight.end(false);
          paint(at);
        } else finish();
      }
      drag.on = true;
      hold(e.clientY);
      drag.x = e.clientX;
      drag.track.push([e.timeStamp, e.clientX]);
      root.setPointerCapture(e.pointerId);
      if (!reduced() && drag.from === 0) paint(dx < 0 ? START : -START); // 这一刻就摆好，后面每一帧都轻
      return;
    }
    drag.track.push([e.timeStamp, e.clientX]);
    while (drag.track.length > 2 && e.timeStamp - drag.track[0]![0] > 80) drag.track.shift();
    const next = Math.max(-0.99, Math.min(0.99, drag.from - dx / root.clientWidth));
    if (reduced()) position = next;
    else {
      hold(e.clientY);
      paint(next);
    }
  };
  const up = (e: PointerEvent): void => {
    if (!drag || e.pointerId !== drag.id) return;
    const { on, track } = drag;
    drag = null;
    if (!on) return;
    quietUntil = e.timeStamp + 350;
    const [first, last] = [track[0]!, track.at(-1)!];
    // 停住一会儿再松手，就不算有速度
    const speed = e.type === 'pointerup' && e.timeStamp - last[0] < 60 && last[0] > first[0] ? (last[1] - first[1]) / (last[0] - first[0]) : 0;
    const flick = Math.abs(speed) > FLICK;
    const onward = Math.sign(speed) === -Math.sign(position);
    const far = e.type === 'pointerup' && Math.abs(position) > 0.3;
    // 甩回去的方向，就算拖过了三成也放回去
    const to = position !== 0 && (flick ? onward : far) ? (Math.sign(position) as 1 | -1) : 0;
    if (reduced()) {
      position = 0;
      if (to !== 0) onChange(to);
    } else run(to, -speed / root.clientWidth);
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
  root.addEventListener('click', click, true);
  return {
    go,
    settle,
    destroy: () => {
      drag = null;
      flight?.end(false);
      rest();
      root.removeEventListener('pointerdown', down);
      root.removeEventListener('pointermove', move);
      root.removeEventListener('pointerup', up);
      root.removeEventListener('pointercancel', up);
      root.removeEventListener('click', click, true);
    },
  };
}
