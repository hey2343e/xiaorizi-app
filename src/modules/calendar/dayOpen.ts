/**
 * 包装设计窗口的 attachDayOpen：新的轻点不能被上一次拖动残留的 350ms 屏蔽吞掉。
 *
 * 设计代码在拖完松手后靠时间（350ms）拦掉同一次手势带出来的点击，
 * 但 dayOpen 里没有像 dayDrag / monthPager 那样在「新按下」时清掉屏蔽。
 * 这里不改设计文件，只在松手后按这次按下到松手有没有拖动来分类：
 * 没拖动的新轻点直接放行，拖过的手势仍交给设计代码判断要不要拦。
 */
import {
  attachDayOpen as attachDesignDayOpen,
  type DayOpen,
} from '../../design/assets/dayOpen'

const LOCK = 8

export function attachDayOpen(
  root: HTMLElement,
  onChange: (open: boolean) => void,
): DayOpen {
  const caught: { click: ((event: MouseEvent) => void) | null } = {
    click: null,
  }
  const originalAdd = root.addEventListener
  const ownAdd = Object.prototype.hasOwnProperty.call(
    root,
    'addEventListener',
  )
  // 接住设计代码挂上的捕获点击监听，好把「新轻点」和「同一手势松手带出的点击」分开。
  root.addEventListener = function (
    this: HTMLElement,
    type: string,
    listener: EventListenerOrEventListenerObject | null,
    options?: boolean | AddEventListenerOptions,
  ): void {
    if (
      type === 'click' &&
      options === true &&
      typeof listener === 'function'
    ) {
      caught.click = listener as (event: MouseEvent) => void
    }
    originalAdd.call(
      this,
      type,
      listener as EventListenerOrEventListenerObject,
      options,
    )
  } as typeof root.addEventListener
  let day: DayOpen
  try {
    day = attachDesignDayOpen(root, onChange)
  } finally {
    if (ownAdd) {
      root.addEventListener = originalAdd
    } else {
      delete (root as unknown as { addEventListener?: unknown })
        .addEventListener
    }
  }
  const suppressedClick = caught.click
  if (!suppressedClick) return day

  root.removeEventListener('click', suppressedClick, true)
  let pressed: { id: number; x: number; y: number; moved: boolean } | null =
    null
  let lastMoved = true
  const onDown = (event: PointerEvent): void => {
    if (!event.isPrimary || event.button !== 0) return
    pressed = {
      id: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      moved: false,
    }
  }
  const onMove = (event: PointerEvent): void => {
    if (!pressed || event.pointerId !== pressed.id) return
    if (
      !pressed.moved &&
      Math.hypot(event.clientX - pressed.x, event.clientY - pressed.y) >= LOCK
    ) {
      pressed.moved = true
    }
  }
  const onUp = (event: PointerEvent): void => {
    if (!pressed || event.pointerId !== pressed.id) return
    lastMoved = pressed.moved
    pressed = null
  }
  const onClick = (event: MouseEvent): void => {
    if (event.detail !== 0 && !lastMoved) return
    suppressedClick.call(root, event)
  }
  window.addEventListener('pointerdown', onDown, true)
  window.addEventListener('pointermove', onMove, true)
  window.addEventListener('pointerup', onUp, true)
  window.addEventListener('pointercancel', onUp, true)
  root.addEventListener('click', onClick, true)
  return {
    open: day.open,
    close: day.close,
    snap: day.snap,
    destroy: () => {
      window.removeEventListener('pointerdown', onDown, true)
      window.removeEventListener('pointermove', onMove, true)
      window.removeEventListener('pointerup', onUp, true)
      window.removeEventListener('pointercancel', onUp, true)
      root.removeEventListener('click', onClick, true)
      // 设计代码的 destroy 会自己拆它的 click 监听；先接回去再拆，避免多拆一次
      root.addEventListener('click', suppressedClick, true)
      day.destroy()
    },
  }
}
