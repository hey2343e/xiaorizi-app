/**
 * 花期里点开一天，给卡片腾地方（docs/02 §10），由设计窗口维护，请不要修改数值。
 *
 * 花期的月历比普通的矮，上面有状态卡，下面有今日记录。点开一天时状态卡和下面的内容让开，
 * 月历滑到标题下面、变高，卡片才放得下；收回时反过来。和 dayOpen.ts 一起用，接法见 README.md「月经记录」。
 */

export interface DayRoom {
  /** 点开了、收起来了。在 attachDayOpen 的回调里调用 */
  set: (open: boolean) => void;
  destroy: () => void;
}

const SLIDE_MS = 340;
const CLOSE_MS = 480; // 卡片收完之前，月历还要是高的

function scrollerOf(el: HTMLElement): HTMLElement {
  for (let p = el.parentElement; p; p = p.parentElement) {
    if (/(auto|scroll)/.test(getComputedStyle(p).overflowY)) return p;
  }
  return document.scrollingElement as HTMLElement;
}

/** page 是 .hd-flowerpage，直接的子元素依次是标题、.hd-above、.hd-cal、.hd-below */
export function attachDayRoom(page: HTMLElement): DayRoom {
  const cal = page.querySelector<HTMLElement>(':scope > .hd-cal');
  let open = false;
  let timer = 0;
  let watch: ResizeObserver | null = null;

  const aside = (): NodeListOf<HTMLElement> => page.querySelectorAll<HTMLElement>(':scope > :is(.hd-above, .hd-below)');
  const fit = (): void => {
    if (!cal) return;
    // 用 offsetTop，不受正在播的滑动影响
    const above = cal.offsetTop - (cal.offsetParent === page ? 0 : page.offsetTop);
    const room = scrollerOf(page).clientHeight - above - parseFloat(getComputedStyle(page).paddingBottom);
    cal.style.setProperty('--hd-room', `${room}px`);
    cal.dataset.room = '';
  };
  const low = (): void => {
    if (!cal) return;
    delete cal.dataset.room;
    cal.style.removeProperty('--hd-room');
  };

  return {
    set: (next) => {
      if (!cal || next === open) return;
      open = next;
      clearTimeout(timer);
      watch?.disconnect();
      const from = cal.getBoundingClientRect().top;
      page.toggleAttribute('data-day', open);
      for (const el of aside()) el.inert = open;
      if (open) {
        const scroller = scrollerOf(page);
        scroller.scrollTo(0, 0);
        fit();
        // 键盘弹出、断网条出现、横竖屏换了，都重新量
        watch = typeof ResizeObserver === 'function' ? new ResizeObserver(fit) : null;
        watch?.observe(scroller);
      } else {
        timer = window.setTimeout(low, CLOSE_MS);
      }
      const by = from - cal.getBoundingClientRect().top;
      const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
      if (by && !still) cal.animate?.([{ transform: `translateY(${by}px)` }, { transform: 'none' }], { duration: SLIDE_MS, easing: 'cubic-bezier(.2, 0, 0, 1)' });
    },
    destroy: () => {
      clearTimeout(timer);
      watch?.disconnect();
      page.removeAttribute('data-day');
      for (const el of aside()) el.inert = false;
      low();
    },
  };
}
