/**
 * 年 ⇄ 月缩放的接入钩子（docs/02 §9.3、§11.5）。
 *
 * 第 2 份接到真正的日历页（MonthView.tsx）时照下面几处改：
 * 1. 把月视图内容包在根元素里，并接上 ref：
 *    <div ref={mainRef} className="hd-zoom flex min-h-0 flex-1 flex-col gap-[14px]">
 *      …页头和 .hd-zoom__stage…
 *    </div>
 *    必须保留 .hd-zoom__stage、.hd-zoom__month、.hd-cal、.hd-year 这套结构和类名。
 * 2. PageHeader 的标题放两份，显示哪份由 .hd-zoom 的 data-near 管：
 *    title={<><span data-when="month">{month}月</span><span data-when="year">年历</span></>}
 *    subtitle={
 *      <button type="button" className="hd-back hd-num"
 *        aria-label={`看 ${year} 年的年历`} onClick={() => zoom.toYear()}>
 *        <Icon name="back" />{year}年
 *      </button>
 *    }
 *    右边的「今天」按钮调用 handleToday：zoom.toToday() 返回 false 时才走原来的 goTo(today)。
 * 3. 只有月视图渲染 <YearView year={year} today={today} inYear={inYear} />（放假颜色以后
 *    由设置传 holidayInk）；给 .hd-zoom__month 和 .hd-cal 加 inert={inYear}。
 *    YearView 自己会给 .hd-year 加 inert={!inYear}。
 * 4. 在组件里调用钩子：
 *    const zoom = useYearZoom({
 *      rootRef: mainRef,
 *      enabled: view === 'month',
 *      current: () => `${Math.floor(ymRef.current / 12)}-${(ymRef.current % 12) + 1}`,
 *      show: (y, m) => flushSync(() => landRef.current(y * 12 + m - 1)),
 *      before: () => {
 *        pagerRef.current?.settle()
 *        if (openRef.current) dayRef.current?.close()
 *      },
 *      onView: (next) => { … 进年历唤醒年历，回月历停稳后睡下去 … },
 *      today,
 *    })
 *    show 返回时新的月份必须已经在 DOM 里；before 里停稳翻页并收起展开的一天。
 * 5. 「‹ 年份」、Esc、今天、系统返回、减少动态效果都在本钩子里：
 *    Esc 遇到 .hd-sheet 不管，遇到展开的一天让给 useCalendarDayHistory，否则进年历；
 *    系统返回用 backLayers，在年历里先回到刚才的月历，再按才离开；
 *    用点小月历、今天、捏合回到月历后，返回层会自动退掉备用记录，不会多按一次返回。
 */

import { useLayoutEffect, useRef, useState } from 'react'
import type { RefObject } from 'react'
import { parseDateParts } from '../../../shared/logic/dateTime'
import { attachYearZoom } from '../../design/assets/yearView'
import type { YearZoom } from '../../design/assets/yearView'
import {
  registerBackLayer,
  type BackLayerHandle,
} from '../../lib/backLayers'

export interface UseYearZoomOptions {
  /** 缩放根元素 .hd-zoom */
  rootRef: RefObject<HTMLElement | null>
  /** 只有月视图开着；关掉或离开页面时 destroy，并退出年历 */
  enabled: boolean
  /** 现在月视图是哪个月，写成 2026-12（月份不补零），每次调用读最新值 */
  current: () => string
  /** 现在选中的是哪一天，YYYY-MM-DD；进年历时记下 */
  selected: () => string
  /** 换到某个月；返回时新的月份必须已经在 DOM 里（React 用 flushSync） */
  show: (
    year: number,
    month: number,
    date?: string,
    provisional?: boolean,
  ) => void
  /** 两指撑开进了那个月：放开按月历的请求（点小月历等正常换月本来就会马上取） */
  releaseHold: () => void
  /** 开始动之前：停稳翻页、收起点开的一天 */
  before: () => void
  /** 开始去年历或回月历：用来切年历的醒/睡 */
  onView: (view: 'year' | 'month') => void
  /** 今天，YYYY-MM-DD；「今天」按钮用它算目标月份 */
  today: string
}

export interface UseYearZoomResult {
  /** 现在是不是在年历里 */
  inYear: boolean
  /** 进入年历（「‹ 2026年」和 Esc 用） */
  toYear: () => void
  /**
   * 从年历放大进某个月（存好日程后 focusRequest 用）。
   * 返回 false 表示被设计代码忽略，这次没有放大。
   */
  toMonth: (year: number, month: number) => boolean
  /**
   * 「今天」：在年历里直接放大进本月；在别的月份先缩回年历再放大进本月。
   * 已经在本月且不在年历里时返回 false，交给调用方按原来的做法处理。
   */
  toToday: () => boolean
}

function parseCurrent(value: string): { year: number; month: number } | null {
  const match = /^(\d+)-(\d+)$/.exec(value)
  if (!match) return null
  const year = Number(match[1])
  const month = Number(match[2])
  if (!Number.isInteger(year) || month < 1 || month > 12) return null
  return { year, month }
}

export function useYearZoom({
  rootRef,
  enabled,
  current,
  selected,
  show,
  releaseHold,
  before,
  onView,
  today,
}: UseYearZoomOptions): UseYearZoomResult {
  const zoomRef = useRef<YearZoom | null>(null)
  const layerRef = useRef<BackLayerHandle | null>(null)
  const pendingBackRef = useRef<number | null>(null)
  const pinchWatchRef = useRef<number | null>(null)
  const touchesRef = useRef(new Set<number>())
  const showCountRef = useRef(0)
  const viewRef = useRef<'year' | 'month'>('month')
  const enteredRef = useRef<{
    year: number
    month: number
    date: string
  } | null>(null)
  const pendingDateRef = useRef<string | null>(null)
  const provisionalRef = useRef(false)
  const currentRef = useRef(current)
  const selectedRef = useRef(selected)
  const showRef = useRef(show)
  const releaseHoldRef = useRef(releaseHold)
  const beforeRef = useRef(before)
  const onViewRef = useRef(onView)
  const todayRef = useRef(today)
  const enabledRef = useRef(enabled)
  currentRef.current = current
  selectedRef.current = selected
  showRef.current = show
  releaseHoldRef.current = releaseHold
  beforeRef.current = before
  onViewRef.current = onView
  todayRef.current = today
  enabledRef.current = enabled

  const [inYear, setInYear] = useState(false)

  const closeYearLayer = (): void => {
    const layer = layerRef.current
    layerRef.current = null
    layer?.close()
  }
  const cancelPendingBack = (): void => {
    if (pendingBackRef.current !== null) {
      cancelAnimationFrame(pendingBackRef.current)
      pendingBackRef.current = null
    }
  }
  const cancelPinchWatch = (): void => {
    if (pinchWatchRef.current !== null) {
      cancelAnimationFrame(pinchWatchRef.current)
      pinchWatchRef.current = null
    }
  }

  // 系统返回：在年历里按返回先回到刚才进入年历时的月份，不离开这一页
  const backToMonth = (): void => {
    const zoom = zoomRef.current
    if (!zoom) return
    const currentMonth = parseCurrent(currentRef.current())
    const month =
      enteredRef.current ??
      (currentMonth ? { ...currentMonth, date: selectedRef.current() } : null)
    if (!month) {
      zoom.toYear()
      return
    }
    const openMonth = (): void => {
      pendingDateRef.current = month.date
      zoomRef.current?.toMonth(month.year, month.month)
      pendingDateRef.current = null
    }
    const root = rootRef.current
    if (root?.hasAttribute('data-zooming')) {
      // 进年历的动画还没停：等停稳再缩回去，返回不会白按
      if (pendingBackRef.current !== null) return
      const wait = (): void => {
        pendingBackRef.current = null
        if (!layerRef.current) return
        if (root.hasAttribute('data-zooming')) {
          pendingBackRef.current = requestAnimationFrame(wait)
          return
        }
        openMonth()
      }
      pendingBackRef.current = requestAnimationFrame(wait)
      return
    }
    openMonth()
  }
  const backToMonthRef = useRef(backToMonth)
  backToMonthRef.current = backToMonth

  useLayoutEffect(() => {
    if (!enabled) {
      viewRef.current = 'month'
      setInYear(false)
      cancelPinchWatch()
      provisionalRef.current = false
      return
    }
    const root = rootRef.current
    if (!root) return
    // 两指按在小月历上时，yearView 会立刻调用 show；先记着两根手指都在按着
    const touches = touchesRef.current
    touches.clear()
    const onPointerDown = (event: PointerEvent): void => {
      if (event.pointerType === 'mouse') return
      // 和设计代码一样：主手指按下先清空，上一次丢了松手也不会一直留着
      if (event.isPrimary) touches.clear()
      touches.add(event.pointerId)
    }
    const onPointerUp = (event: PointerEvent): void => {
      touches.delete(event.pointerId)
    }
    window.addEventListener('pointerdown', onPointerDown, true)
    window.addEventListener('pointerup', onPointerUp, true)
    window.addEventListener('pointercancel', onPointerUp, true)
    const watchPinch = (): void => {
      cancelPinchWatch()
      const wait = (): void => {
        pinchWatchRef.current = null
        if (!provisionalRef.current || !root.isConnected) return
        if (touches.size > 0 || root.hasAttribute('data-zooming')) {
          pinchWatchRef.current = requestAnimationFrame(wait)
          return
        }
        if (root.dataset.view === 'year' || viewRef.current === 'year') {
          // 两指没撑开、停回年历：换回进年历时记下的月份和那一天
          provisionalRef.current = false
          const entered = enteredRef.current
          if (entered) {
            showRef.current(entered.year, entered.month, entered.date, false)
          }
        } else {
          provisionalRef.current = false
        }
      }
      pinchWatchRef.current = requestAnimationFrame(wait)
    }
    const zoom = attachYearZoom(root, {
      current: () => currentRef.current(),
      show: (year, month) => {
        showCountRef.current += 1
        const provisional = viewRef.current === 'year' && touches.size >= 2
        let date: string | undefined
        if (pendingDateRef.current !== null) {
          date = pendingDateRef.current
          pendingDateRef.current = null
        } else {
          const entered = enteredRef.current
          if (entered && entered.year === year && entered.month === month) {
            date = entered.date
          }
        }
        if (provisional) {
          provisionalRef.current = true
          watchPinch()
        }
        showRef.current(year, month, date, provisional)
      },
      before: () => beforeRef.current(),
      onView: (view) => {
        // 记下的日子只给这一次用；落到年历或月历，旧的一次就作废了
        pendingDateRef.current = null
        if (view === 'year') {
          const month = parseCurrent(currentRef.current())
          const date = selectedRef.current()
          enteredRef.current = month && date ? { ...month, date } : null
          if (!layerRef.current) {
            layerRef.current = registerBackLayer(() => {
              backToMonthRef.current()
            })
          }
        } else {
          enteredRef.current = null
          cancelPendingBack()
          closeYearLayer()
          if (provisionalRef.current) {
            provisionalRef.current = false
            cancelPinchWatch()
            releaseHoldRef.current()
          }
        }
        viewRef.current = view
        setInYear(view === 'year')
        onViewRef.current(view)
      },
    })
    zoomRef.current = zoom
    const initial = root.dataset.view === 'year' ? 'year' : 'month'
    viewRef.current = initial
    setInYear(initial === 'year')
    if (initial === 'year' && !layerRef.current) {
      const month = parseCurrent(currentRef.current())
      const date = selectedRef.current()
      enteredRef.current = month && date ? { ...month, date } : null
      layerRef.current = registerBackLayer(() => {
        backToMonthRef.current()
      })
    }
    return () => {
      // destroy 只停下并清掉内联样式，不管根上的 data-view/data-near；
      // 钩子自己的记录已经回到月历，根元素也要写成 month，
      // 否则缩放中途切到列表再切回来时，CSS 还按年历把分段切换藏起来。
      zoom.destroy()
      root.dataset.view = 'month'
      root.dataset.near = 'month'
      window.removeEventListener('pointerdown', onPointerDown, true)
      window.removeEventListener('pointerup', onPointerUp, true)
      window.removeEventListener('pointercancel', onPointerUp, true)
      if (provisionalRef.current) {
        // 两指撑开还没落定就离开了：把按住的取数放开
        provisionalRef.current = false
        cancelPinchWatch()
        releaseHoldRef.current()
      } else {
        cancelPinchWatch()
      }
      pendingDateRef.current = null
      enteredRef.current = null
      touches.clear()
      if (zoomRef.current === zoom) zoomRef.current = null
      viewRef.current = 'month'
      cancelPendingBack()
      closeYearLayer()
      // 和正常回到月历一样，让年历停稳后睡下去
      onViewRef.current('month')
    }
  }, [enabled, rootRef])

  // Esc：有弹窗开着时不管；点开了一天时交给那边收起；否则进年历
  useLayoutEffect(() => {
    if (!enabled) return
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape' || event.defaultPrevented) return
      if (document.querySelector('.hd-sheet')) return
      if (document.querySelector('.hd-days[data-open]')) return
      // 长按拖着的时候 Esc 只取消拖动（由 dayDrag 处理），不要进年历。
      if (document.querySelector('.hd-cal[data-dragging]')) return
      zoomRef.current?.toYear()
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [enabled])

  const toYear = (): void => {
    zoomRef.current?.toYear()
  }

  const toMonth = (year: number, month: number): boolean => {
    const zoom = zoomRef.current
    if (!zoom) {
      pendingDateRef.current = null
      return false
    }
    const beforeCount = showCountRef.current
    zoom.toMonth(year, month)
    // 设计代码在捏合或正在缩回年历时会直接忽略 toMonth，不会调用 show
    if (showCountRef.current === beforeCount) {
      pendingDateRef.current = null
      return false
    }
    return true
  }

  const toToday = (): boolean => {
    const zoom = zoomRef.current
    if (!enabledRef.current || !zoom) return false
    const todayParts = parseDateParts(todayRef.current)
    const currentMonth = parseCurrent(currentRef.current())
    if (!todayParts || !currentMonth) return false
    const inThisMonth =
      currentMonth.year === todayParts.year &&
      currentMonth.month === todayParts.month
    if (viewRef.current === 'year' || !inThisMonth) {
      const root = rootRef.current
      const inYear = viewRef.current === 'year'
      // 月历里正捏着或正在缩放时，设计代码的 toToday 会直接忽略，不会调用 show
      const ignored =
        !inYear &&
        (touchesRef.current.size >= 2 ||
          root?.hasAttribute('data-zooming') === true)
      pendingDateRef.current = todayRef.current
      zoom.toToday(todayParts.year, todayParts.month)
      // 年历里 show 是同步的；被忽略的这次也要当场清掉，不能留给下一次
      if (inYear || ignored) {
        pendingDateRef.current = null
      }
      return true
    }
    return false
  }

  return { inYear, toYear, toMonth, toToday }
}
