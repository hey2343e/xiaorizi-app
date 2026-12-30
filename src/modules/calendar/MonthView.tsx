import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { flushSync } from 'react-dom'
import { addDays, parseDateParts } from '../../../shared/logic/dateTime'
import { AlertBar } from '../../components/ui/AlertBar'
import { Button } from '../../components/ui/Button'
import { FlowerModeButton } from '../../components/ui/FlowerModeButton'
import { Icon } from '../../components/ui/Icon'
import { IconButton } from '../../components/ui/IconButton'
import { PageHeader } from '../../components/ui/PageHeader'
import { RadioOptions } from '../../components/ui/RadioOptions'
import { attachDayOpen } from '../../design/assets/dayOpen'
import type { DayOpen } from '../../design/assets/dayOpen'
import { attachDayDrag } from '../../design/assets/dayDrag'
import { attachMonthPager } from '../../design/assets/monthPager'
import type { MonthPager, PagerKind } from '../../design/assets/monthPager'
import { useBackLayer } from '../../lib/backLayers'
import { AGENDA_STEP, agendaRanges } from './agenda'
import { AgendaView } from './AgendaView'
import type { AgendaHandle } from './AgendaView'
import {
  calendarRanges,
  buildMonthWeeks,
  clampMonthSerial,
  dateMonthSerial,
  firstDateOfMonth,
  isMonthSerialInRange,
  itemKey,
  parseDragEventKey,
  yearMonthOf,
} from './calendarMath'
import type { CalendarDateRange } from './calendarMath'
import {
  CALENDAR_VIEW_OPTIONS,
  NO_CALENDAR_ITEMS,
  dayRangeForDate,
  weekRangeForDate,
} from './calendarView'
import { nextCircle } from '../../design/assets/todayCircle'
import {
  loadCalendarSession,
  saveCalendarSession,
  sessionDayDate,
  sessionWeekDate,
} from './calendarSession'
import { weekdayLabel } from './calendarPlainText'
import {
  buildDayViewSubtitle,
  buildDayViewTitle,
  buildWeekViewSubtitle,
  buildWeekViewTitle,
} from './calendarText'
import { TimeView } from './TimeView'
import type { TimeHandle } from './TimeView'
import { mondayOf, weekSelectionFor } from './timeline'
import { sameCalendarItems } from './calendarData'
import type {
  CalendarItem,
  DragGhost,
  PlacedMark,
} from './types'
import type { CalendarView, MonthCalendarProps } from './calendarView'
import { DayView } from './DayView'
import {
  agendaFirstScreenKnown,
  INK_SETTLE_MS,
  monthKnown,
  monthsInRangesKey,
  prefersReducedMotion,
  rangesKey,
  rangesKnown,
} from './inkDeferral'
import { MonthPage } from './MonthPage'
import { useCalendarDayHistory } from './useCalendarDayHistory'
import { useCalendarLayout } from './useCalendarLayout'
import { useDeadlineClock } from './useDeadlineClock'
import { useTodayRollover } from './useTodayRollover'
import { useYearZoom } from './useYearZoom'
import { YearView } from './YearView'

/** 正在滚动的时间轴停在从 0 点起第几分钟（和 dayTimeline 的顶部留白算法对齐）。 */
function readScrollMinute(root: HTMLElement | null): number {
  if (!root) return 0
  const scroll = root.querySelector<HTMLElement>(
    '.hd-page[data-at="now"] .hd-scroll',
  )
  if (!scroll) return 0
  const hours = scroll.querySelector<HTMLElement>('.hd-hours')
  const top = hours?.offsetTop ?? 0
  const timeRoot = scroll.closest<HTMLElement>('.hd-time') ?? root
  const hour =
    Number.parseFloat(
      getComputedStyle(timeRoot).getPropertyValue('--hd-hour'),
    ) || 54
  const minute = ((scroll.scrollTop - top + 14) / hour) * 60
  return Math.max(0, Math.min(1440, Math.round(minute)))
}

/** 日历页的内容：标题、今天、+、分段切换、月视图、列表、点开一天。不发请求，数据由外面传。 */
export function MonthCalendar({
  items,
  monthItems,
  status,
  loadFailed = false,
  onRetry,
  onRangesChange,
  onToggle,
  onMove,
  onEdit,
  onDelete,
  onAdd,
  flowerEnabled = false,
  flowerDates,
  showFlowerHint = false,
  onToggleFlower,
  focusRequest,
  dataVersion,
  rangeLoad,
  onViewChange,
  online,
  today,
  monthTurn,
  dayTurn = 'button',
  holidayPen = 'wide',
  holidayInk = 'green',
  strike,
  categories = [],
  listStyle = 'card',
  sessionKey,
}: MonthCalendarProps & {
  flowerEnabled?: boolean
  flowerDates?: ReadonlySet<string>
  showFlowerHint?: boolean
  onToggleFlower?: () => void
}) {
  const savedSession = useRef(
    sessionKey ? loadCalendarSession(sessionKey) : null,
  ).current
  const restoredMonth =
    savedSession &&
    !focusRequest?.view &&
    typeof savedSession.monthSerial === 'number' &&
    Number.isFinite(savedSession.monthSerial)
      ? clampMonthSerial(savedSession.monthSerial)
      : null
  const restoredSelectedDate =
    restoredMonth !== null &&
    typeof savedSession?.selectedDate === 'string' &&
    dateMonthSerial(savedSession.selectedDate) === restoredMonth
      ? savedSession.selectedDate
      : null
  const initialSelected =
    savedSession && !focusRequest?.view
      ? savedSession.view === 'day'
        ? sessionDayDate(savedSession, today)
        : savedSession.view === 'week'
          ? sessionWeekDate(savedSession, today)
          : restoredSelectedDate ??
            (restoredMonth !== null
              ? restoredMonth === dateMonthSerial(today)
                ? today
                : firstDateOfMonth(restoredMonth)
              : today)
      : today
  const initialYm =
    restoredMonth ?? clampMonthSerial(dateMonthSerial(initialSelected))
  const [ym, setYm] = useState(initialYm)
  const [topYear, setTopYear] = useState(() => yearMonthOf(initialYm).year)
  const [side, setSide] = useState<Partial<Record<'prev' | 'next', number>>>(
    {},
  )
  const [selected, setSelected] = useState(initialSelected)
  const [open, setOpen] = useState(false)
  const [view, setView] = useState<CalendarView>(
    () => focusRequest?.view ?? savedSession?.view ?? 'month',
  )
  const [agendaDays, setAgendaDays] = useState(
    savedSession?.agendaDays ?? AGENDA_STEP,
  )
  const [agendaMonth, setAgendaMonth] = useState(() =>
    dateMonthSerial(today),
  )
  const [lateExpanded, setLateExpanded] = useState(
    savedSession?.lateExpanded ?? false,
  )
  const [agendaRestoreDate, setAgendaRestoreDate] = useState<
    string | undefined
  >(() =>
    savedSession?.view === 'list' && !focusRequest?.view
      ? (savedSession.agendaDate ?? undefined)
      : undefined,
  )
  const [which, setWhich] = useState(() => nextCircle())
  const [heavyReady, setHeavyReady] = useState(true)
  const [height, setHeight] = useState(0)
  const [rem, setRem] = useState(16)
  const [drag, setDrag] = useState<DragGhost | null>(null)
  // 从拿起来到手指离开之前一直为真：这期间不管卡片开没开，都不拆拖动监听
  const [holding, setHolding] = useState(false)
  const [placed, setPlaced] = useState<PlacedMark | null>(null)
  const [dragAnnounce, setDragAnnounce] = useState('')
  const [yearBuilt, setYearBuilt] = useState(false)
  const [yearAwake, setYearAwake] = useState(false)
  const pagesRef = useRef<HTMLDivElement>(null)
  const mainRef = useRef<HTMLDivElement>(null)
  const calRef = useRef<HTMLDivElement>(null)
  const pagerRef = useRef<MonthPager | null>(null)
  const dayRef = useRef<DayOpen | null>(null)
  const timeRef = useRef<TimeHandle | null>(null)
  const sessionDayDateRef = useRef<string | null>(
    savedSession?.dayDate ?? null,
  )
  const sessionWeekDateRef = useRef<string | null>(
    savedSession?.weekDate ?? null,
  )
  const [weekReturn, setWeekReturn] = useState<{
    date: string
    minute: number
  } | null>(null)
  const weekReturnRef = useRef<{
    date: string
    minute: number
  } | null>(null)
  const [restoreMinute, setRestoreMinute] = useState<number | null>(null)
  const dayItemsCacheRef = useRef(
    new Map<string, readonly CalendarItem[]>(),
  )
  const aliveRef = useRef(true)
  const yearBuiltRef = useRef(false)
  const yearAwakeRef = useRef(false)
  const heldRangesRef = useRef(false)
  const yearWatchRef = useRef<number | null>(null)
  const ymRef = useRef(ym)
  const sideRef = useRef(side)
  const selRef = useRef(selected)
  const openRef = useRef(open)
  const todayRef = useRef(today)
  const kindRef = useRef<PagerKind>(monthTurn)
  const wantRef = useRef<string | undefined>(undefined)
  const showDateRef = useRef<string | undefined>(undefined)
  const onRangesChangeRef = useRef(onRangesChange)
  const onViewChangeRef = useRef(onViewChange)
  const agendaRef = useRef<AgendaHandle | null>(null)
  const activeRangeKeyRef = useRef('')
  const heavyReadyRef = useRef(true)
  const heavyTimerRef = useRef<number | null>(null)
  const heavyTokenRef = useRef(0)
  const deferRangesRef = useRef(false)
  const loadedMonthsRef = useRef<Set<number>>(new Set())
  const seenMonthsRef = useRef<Set<number> | null>(null)
  const progressiveMonthsRef = useRef<Set<number>>(new Set())
  const agendaDaysRef = useRef(agendaDays)
  const lateExpandedRef = useRef(lateExpanded)
  const sessionDateRef = useRef<string | null>(
    savedSession?.agendaDate ?? null,
  )
  const viewRef = useRef<CalendarView>(view)
  const handledFocusKeyRef = useRef<number | null>(null)
  const changeViewRef = useRef<(next: string) => void>(() => undefined)
  const dragRef = useRef<DragGhost | null>(null)
  const onlineRef = useRef(online)
  const onMoveRef = useRef(onMove)
  const lookupItemRef = useRef<
    (dragKey: string, date: string) => CalendarItem | undefined
  >(() => undefined)
  const cancelDragRef = useRef<() => void>(() => undefined)
  ymRef.current = ym
  sideRef.current = side
  selRef.current = selected
  openRef.current = open
  todayRef.current = today
  kindRef.current = monthTurn
  onRangesChangeRef.current = onRangesChange
  onViewChangeRef.current = onViewChange
  viewRef.current = view
  if (view === 'day') sessionDayDateRef.current = selected
  if (view === 'week') sessionWeekDateRef.current = selected
  weekReturnRef.current = weekReturn
  agendaDaysRef.current = agendaDays
  lateExpandedRef.current = lateExpanded
  yearBuiltRef.current = yearBuilt
  yearAwakeRef.current = yearAwake
  dragRef.current = drag
  onlineRef.current = online
  onMoveRef.current = onMove

  const cancelHeavyWait = useCallback((): void => {
    if (heavyTimerRef.current !== null) {
      window.clearTimeout(heavyTimerRef.current)
      heavyTimerRef.current = null
    }
    heavyTokenRef.current += 1
  }, [])

  const finishHeavyWait = useCallback((): void => {
    cancelHeavyWait()
    if (heavyReadyRef.current) return
    heavyReadyRef.current = true
    setHeavyReady(true)
  }, [cancelHeavyWait])

  const finishHeavyNow = useCallback((): void => {
    cancelHeavyWait()
    if (heavyReadyRef.current) return
    heavyReadyRef.current = true
    flushSync(() => setHeavyReady(true))
  }, [cancelHeavyWait])

  const deferHeavy = useCallback((): void => {
    cancelHeavyWait()
    heavyReadyRef.current = false
    setHeavyReady(false)
    const token = heavyTokenRef.current
    const settle = (): void => {
      if (token !== heavyTokenRef.current) return
      // 墨块还在就再等一帧，保证重活一定在它消失之后
      if (document.querySelector('.hd-ink-drop')) {
        heavyTimerRef.current = window.setTimeout(settle, 16)
        return
      }
      heavyTimerRef.current = null
      heavyReadyRef.current = true
      setHeavyReady(true)
    }
    heavyTimerRef.current = window.setTimeout(settle, INK_SETTLE_MS)
  }, [cancelHeavyWait])

  useEffect(() => () => cancelHeavyWait(), [cancelHeavyWait])

  // 记下这次登录后确实取到过的月份；换人重置后清空。
  // 每个月的取数结果由仓库按实际成功的段记下来，不能拿「这个月有日程」来猜：
  // 跨月的重复日程会让失败的月份也显示出日程。
  useEffect(() => {
    if (rangeLoad === undefined) {
      loadedMonthsRef.current.clear()
      return
    }
    if (rangeLoad.key === '' && rangeLoad.status === 'loaded') {
      loadedMonthsRef.current.clear()
      return
    }
    const fetched = (
      rangeLoad as typeof rangeLoad & { fetchedMonths?: readonly number[] }
    ).fetchedMonths
    if (Array.isArray(fetched)) {
      for (const serial of fetched) loadedMonthsRef.current.add(serial)
    }
    if (rangeLoad.status !== 'loaded') return
    for (const serial of monthsInRangesKey(rangeLoad.key)) {
      loadedMonthsRef.current.add(serial)
    }
  }, [rangeLoad, dataVersion])

  const applyRanges = useCallback(
    (ranges: CalendarDateRange[]): void => {
      const key = rangesKey(ranges)
      if (key === activeRangeKeyRef.current) return
      activeRangeKeyRef.current = key
      onRangesChangeRef.current(ranges)
    },
    [],
  )

  const rangesHaveData = useCallback(
    (ranges: readonly CalendarDateRange[]): boolean =>
      rangesKnown(ranges, rangeLoad, loadedMonthsRef.current),
    [rangeLoad],
  )

  const dayFirstScreenKnown = useCallback(
    (date: string): boolean =>
      monthKnown(dateMonthSerial(date), rangeLoad, loadedMonthsRef.current) &&
      monthKnown(
        dateMonthSerial(addDays(date, -1)),
        rangeLoad,
        loadedMonthsRef.current,
      ),
    [rangeLoad],
  )

  const dayPendingFor = useCallback(
    (date: string): boolean =>
      rangeLoad === undefined
        ? false
        : !rangesKnown(
            dayRangeForDate(date),
            rangeLoad,
            loadedMonthsRef.current,
          ),
    [rangeLoad],
  )

  const weekFirstScreenKnown = useCallback(
    (date: string): boolean => {
      const monday = mondayOf(date)
      return (
        monthKnown(
          dateMonthSerial(monday),
          rangeLoad,
          loadedMonthsRef.current,
        ) &&
        monthKnown(
          dateMonthSerial(addDays(monday, 6)),
          rangeLoad,
          loadedMonthsRef.current,
        )
      )
    },
    [rangeLoad],
  )

  const weekPendingFor = useCallback(
    (date: string): boolean =>
      rangeLoad === undefined
        ? false
        : !rangesKnown(
            weekRangeForDate(date),
            rangeLoad,
            loadedMonthsRef.current,
          ),
    [rangeLoad],
  )

  // 第一屏已经挂出来的组放不满一屏时，马上取后面的数据；剩下的组仍等墨块
  const applyListRangesNow = useCallback((): void => {
    if (viewRef.current !== 'list' || heavyReadyRef.current) return
    applyRanges(agendaRanges(todayRef.current, agendaDaysRef.current))
  }, [applyRanges])

  const isPaging = useCallback(
    () => pagesRef.current?.dataset.moving !== undefined,
    [],
  )
  useTodayRollover({
    today,
    openRef,
    selectedRef: selRef,
    ymRef,
    setSelected,
    setYm,
    setSide,
    isPaging,
  })

  const onDayChange = useCalendarDayHistory(openRef, dayRef, drag !== null)
  const handleDayChange = useCallback(
    (nextOpen: boolean) => {
      setOpen(nextOpen)
      onDayChange(nextOpen)
    },
    [onDayChange],
  )

  const land = useCallback((nextMonth: number, date?: string) => {
    const clamped = clampMonthSerial(nextMonth)
    setSide({})
    setYm(clamped)
    setSelected(
      date ??
        (clamped === dateMonthSerial(todayRef.current)
          ? todayRef.current
          : firstDateOfMonth(clamped)),
    )
  }, [])
  const landRef = useRef(land)
  landRef.current = land

  const stopYearWatch = useCallback((): void => {
    if (yearWatchRef.current !== null) {
      cancelAnimationFrame(yearWatchRef.current)
      yearWatchRef.current = null
    }
  }, [])
  // 等缩放停稳后看停在哪儿：停在月历就睡下去，停在年历就醒着
  const watchYear = useCallback((): void => {
    const root = mainRef.current
    if (!root) return
    stopYearWatch()
    const wait = (): void => {
      yearWatchRef.current = null
      if (!root.isConnected) return
      if (root.hasAttribute('data-zooming')) {
        yearWatchRef.current = requestAnimationFrame(wait)
        return
      }
      if (root.dataset.view !== 'year' && yearAwakeRef.current) {
        yearAwakeRef.current = false
        setYearAwake(false)
      }
    }
    yearWatchRef.current = requestAnimationFrame(wait)
  }, [stopYearWatch])
  // 马上要进年历：同步建好年份并挂上小月历，第一帧之前就能画好；停回月历后不再画
  const wakeYear = useCallback((): void => {
    const needBuild = !yearBuiltRef.current
    const needAwake = !yearAwakeRef.current
    if (needBuild || needAwake) {
      if (needBuild) yearBuiltRef.current = true
      if (needAwake) yearAwakeRef.current = true
      flushSync(() => {
        if (needBuild) setYearBuilt(true)
        if (needAwake) setYearAwake(true)
      })
    }
    watchYear()
  }, [watchYear])

  useEffect(() => {
    if (yearBuiltRef.current) return
    let idleId: number | undefined
    let timerId: number | undefined
    let cancelled = false
    const build = (): void => {
      if (cancelled || yearBuiltRef.current) return
      yearBuiltRef.current = true
      setYearBuilt(true)
    }
    if (typeof window.requestIdleCallback === 'function') {
      idleId = window.requestIdleCallback(build, { timeout: 2000 })
    } else {
      timerId = window.setTimeout(build, 0)
    }
    return () => {
      cancelled = true
      if (idleId !== undefined) window.cancelIdleCallback(idleId)
      if (timerId !== undefined) window.clearTimeout(timerId)
    }
  }, [])

  useEffect(() => {
    aliveRef.current = true
    return () => {
      aliveRef.current = false
      stopYearWatch()
    }
  }, [stopYearWatch])

  const zoom = useYearZoom({
    rootRef: mainRef,
    enabled: view === 'month',
    current: () =>
      `${Math.floor(ymRef.current / 12)}-${(ymRef.current % 12) + 1}`,
    selected: () => selRef.current,
    show: (nextYear, nextMonth, date, provisional) => {
      const pending = showDateRef.current
      showDateRef.current = undefined
      const chosen = pending ?? date
      heldRangesRef.current = provisional === true
      flushSync(() => landRef.current(nextYear * 12 + nextMonth - 1, chosen))
    },
    releaseHold: () => {
      if (!heldRangesRef.current) return
      heldRangesRef.current = false
      const extra = Object.values(sideRef.current).filter(
        (value): value is number => typeof value === 'number',
      )
      applyRanges(calendarRanges(ymRef.current, extra))
    },
    before: () => {
      finishHeavyNow()
      pagerRef.current?.settle()
      if (openRef.current) dayRef.current?.close()
      wakeYear()
    },
    onView: (next) => {
      if (next === 'year') {
        // 记下的日子只给这一次用；而且停在年历时一定醒着（减少动态效果时没有 data-zooming）
        showDateRef.current = undefined
        wakeYear()
      } else {
        // 回到月历停稳后再睡下去，再进年历时照常画
        watchYear()
      }
    },
    today,
  })
  const { inYear } = zoom
  const zoomRef = useRef(zoom)
  zoomRef.current = zoom
  const inYearRef = useRef(inYear)
  inYearRef.current = inYear

  useLayoutEffect(() => {
    if (view !== 'month') return
    const pages = pagesRef.current
    if (!pages) return
    const pager = attachMonthPager(
      pages,
      (direction) => {
        const current = ymRef.current
        const target =
          sideRef.current[direction > 0 ? 'next' : 'prev'] ??
          current + direction
        if (!isMonthSerialInRange(target)) {
          flushSync(() => setSide({}))
          return
        }
        const date = wantRef.current
        wantRef.current = undefined
        deferRangesRef.current = true
        flushSync(() => land(target, date))
      },
      () => kindRef.current,
    )
    pagerRef.current = pager
    return () => {
      pager.destroy()
      if (pagerRef.current === pager) pagerRef.current = null
    }
  }, [view, land])

  // 墨块还在滑时横划翻月：先把前后两个月补进 DOM，再让翻页动
  useLayoutEffect(() => {
    if (view !== 'month' || heavyReady) return
    const pages = pagesRef.current
    if (!pages) return
    let start: { x: number; y: number } | null = null
    const onDown = (event: PointerEvent): void => {
      if (!event.isPrimary || event.button !== 0) return
      start = { x: event.clientX, y: event.clientY }
    }
    const onMove = (event: PointerEvent): void => {
      if (!start) return
      const dx = Math.abs(event.clientX - start.x)
      const dy = Math.abs(event.clientY - start.y)
      if (Math.max(dx, dy) < 8) return
      if (dx >= dy) {
        start = null
        finishHeavyNow()
      } else {
        start = null
      }
    }
    const onEnd = (): void => {
      start = null
    }
    pages.addEventListener('pointerdown', onDown, true)
    pages.addEventListener('pointermove', onMove, true)
    pages.addEventListener('pointerup', onEnd, true)
    pages.addEventListener('pointercancel', onEnd, true)
    return () => {
      pages.removeEventListener('pointerdown', onDown, true)
      pages.removeEventListener('pointermove', onMove, true)
      pages.removeEventListener('pointerup', onEnd, true)
      pages.removeEventListener('pointercancel', onEnd, true)
    }
  }, [view, heavyReady, finishHeavyNow])

  useLayoutEffect(() => {
    if (view !== 'month') return
    const el = pagesRef.current?.querySelector<HTMLElement>(
      '.hd-page[data-at="now"] .hd-days',
    )
    if (!el) return
    const day = attachDayOpen(el, handleDayChange)
    dayRef.current = day
    if (openRef.current) {
      setOpen(false)
      openRef.current = false
    }
    return () => {
      day.destroy()
      if (dayRef.current === day) dayRef.current = null
    }
  }, [view, ym, handleDayChange])

  const backTo = useCallback((from: string): void => {
    pagerRef.current?.settle()
    dayRef.current?.snap(false)
    const target = clampMonthSerial(dateMonthSerial(from))
    flushSync(() => {
      setDrag(null)
      setPlaced(null)
      setDragAnnounce('')
      landRef.current(target, from)
    })
    const { year: targetYear, month: targetMonth } = yearMonthOf(target)
    const week = buildMonthWeeks(targetYear, targetMonth).findIndex(
      (dates) => dates.includes(from),
    )
    dayRef.current?.open(week >= 0 ? week : 0)
  }, [])

  cancelDragRef.current = (): void => {
    const current = dragRef.current
    if (!current) return
    const cal = calRef.current
    if (cal?.hasAttribute('data-dragging')) {
      document.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'Escape',
          bubbles: true,
          cancelable: true,
        }),
      )
    } else {
      backTo(current.from)
    }
  }
  useBackLayer(drag !== null, () => cancelDragRef.current())

  const dragging = drag !== null
  useEffect(() => {
    if (!dragging) return
    const cancel = (): void => cancelDragRef.current()
    const onVisibility = (): void => {
      if (document.visibilityState === 'hidden') cancel()
    }
    window.addEventListener('blur', cancel)
    window.addEventListener('offline', cancel)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      window.removeEventListener('blur', cancel)
      window.removeEventListener('offline', cancel)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [dragging])

  const canDrag = onMove !== undefined
  // 只有月视图点开的那一天能拖：平时不挂手势监听，点开、正在拖或手指还没离开时再挂。
  const dragAttached =
    view === 'month' && canDrag && (open || drag !== null || holding)
  // 松手后等这次点击走完再放开 holding，免得和取消之间短暂拆掉重挂、
  // 把「刚取消，松手不算点」弄丢。
  useLayoutEffect(() => {
    if (!holding) return
    let timer = 0
    const clear = (delay: number): void => {
      if (timer) window.clearTimeout(timer)
      timer = window.setTimeout(() => {
        timer = 0
        setHolding(false)
      }, delay)
    }
    const onUp = (): void => clear(50)
    const onClick = (): void => clear(0)
    const onCancel = (): void => clear(1000)
    document.addEventListener('pointerup', onUp, true)
    document.addEventListener('click', onClick, true)
    document.addEventListener('pointercancel', onCancel, true)
    return () => {
      document.removeEventListener('pointerup', onUp, true)
      document.removeEventListener('click', onClick, true)
      document.removeEventListener('pointercancel', onCancel, true)
      if (timer) window.clearTimeout(timer)
    }
  }, [holding])
  useLayoutEffect(() => {
    if (!dragAttached) return
    const root = calRef.current
    if (!root) return
    const monthDay = (date: string): string => {
      const parts = parseDateParts(date)
      return parts ? `${parts.month}月${parts.day}日` : date
    }
    return attachDayDrag(root, {
      day: () => dayRef.current,
      onLift: (id, from) => {
        setHolding(true)
        const item = lookupItemRef.current(id, from)
        if (!item || !onlineRef.current || id === '') {
          queueMicrotask(() => cancelDragRef.current())
          return
        }
        setPlaced(null)
        setDragAnnounce('')
        setDrag({
          eventId: item.eventId,
          occurrenceDate: item.originalDate,
          from,
          shown: false,
          item,
        })
      },
      onShow: (date) => {
        flushSync(() => {
          setSelected(date)
          setDrag((current) =>
            current ? { ...current, shown: true } : current,
          )
        })
      },
      onTurn: (direction) => {
        // 和点「今天」一样：先把前后两个月补上再翻，翻的过程中不能是空的
        finishHeavyNow()
        pagerRef.current?.go(direction)
      },
      onDrop: (id, from, to) => {
        const currentDrag = dragRef.current
        const item = currentDrag?.item ?? lookupItemRef.current(id, from)
        if (!item || !onlineRef.current) {
          backTo(from)
          return
        }
        let accepted = false
        flushSync(() => {
          setDrag(null)
          setSelected(to)
          accepted = onMoveRef.current?.(item, to) ?? false
          if (accepted) {
            setPlaced({
              eventId: item.eventId,
              // 不重复的挪过去以后原始日期也跟着变成新日期；重复的保留原来的日期
              originalDate: item.recurring ? item.originalDate : to,
              date: to,
            })
            setDragAnnounce(
              `已挪到 ${monthDay(to)} ${weekdayLabel(to)}`,
            )
          }
        })
        if (!accepted) backTo(from)
      },
      onCancel: (from, here) => {
        if (here) setDrag(null)
        else backTo(from)
      },
      text: (from, to) => {
        if (!to) return '松手就不挪了'
        if (to === from) return `${monthDay(from)} · 拖到别的日子`
        return `${monthDay(from)} → ${monthDay(to)} ${weekdayLabel(to)}`
      },
    })
  }, [dragAttached, backTo, finishHeavyNow])

  useCalendarLayout(view, pagesRef, setHeight, setRem)

  useEffect(() => {
    if (view === 'month') {
      const extra = Object.values(side).filter(
        (value): value is number => typeof value === 'number',
      )
      const ranges = calendarRanges(ym, extra)
      if (!heavyReady) {
        // 第一屏（当前这个月）没有数据才马上取；有了就等墨块，前后两个月也等
        if (!monthKnown(ym, rangeLoad, loadedMonthsRef.current)) {
          applyRanges(ranges)
        }
        return
      }
      if (heldRangesRef.current) return
      if (deferRangesRef.current) {
        // 翻完这一下先让页面落地、画出来；新带来那个月的取数放到下一段空闲里
        deferRangesRef.current = false
        const timer = window.setTimeout(() => applyRanges(ranges), 0)
        return () => window.clearTimeout(timer)
      }
      applyRanges(ranges)
    } else if (view === 'list') {
      const ranges = agendaRanges(today, agendaDays)
      if (!heavyReady) {
        // 第一屏（今天所在的月和下个月）没有数据才马上取；有了就等墨块
        if (
          !agendaFirstScreenKnown(
            today,
            rangeLoad,
            loadedMonthsRef.current,
          )
        ) {
          applyRanges(ranges)
        }
        return
      }
      applyRanges(ranges)
    } else if (view === 'day') {
      const ranges = dayRangeForDate(selected)
      if (!heavyReady) {
        // 正在看的那天和前一天没有数据才马上取；有了就等墨块
        if (!dayFirstScreenKnown(selected)) {
          applyRanges(ranges)
        }
        return
      }
      applyRanges(ranges)
    } else if (view === 'week') {
      const ranges = weekRangeForDate(selected)
      if (!heavyReady) {
        // 正在看的这一周没有数据才马上取；有了就等墨块
        if (!weekFirstScreenKnown(selected)) {
          applyRanges(ranges)
        }
        return
      }
      applyRanges(ranges)
    }
  }, [
    view,
    ym,
    side,
    today,
    agendaDays,
    selected,
    applyRanges,
    heavyReady,
    rangeLoad,
    dayFirstScreenKnown,
    weekFirstScreenKnown,
  ])

  useEffect(() => {
    onViewChangeRef.current?.(view)
  }, [view])

  useEffect(() => {
    if (view === 'list') setAgendaMonth(dateMonthSerial(today))
  }, [today, view])

  const goTo = (date: string): void => {
    // 和点「今天」、横划、进年历一样先把前后两个月补上再翻，不能等到下一帧
    finishHeavyNow()
    const target = clampMonthSerial(dateMonthSerial(date))
    const pager = pagerRef.current
    pager?.settle()
    const current = ymRef.current
    if (target === current) {
      if (date !== selRef.current) {
        if (openRef.current) dayRef.current?.snap(false)
        setSelected(date)
      } else if (openRef.current) {
        dayRef.current?.close()
      }
      return
    }
    if (openRef.current) dayRef.current?.snap(false)
    if (!pager) {
      flushSync(() => land(target, date))
      return
    }
    wantRef.current = date
    const direction: 1 | -1 = target > current ? 1 : -1
    flushSync(() =>
      setSide({ [direction > 0 ? 'next' : 'prev']: target }),
    )
    pager.go(direction)
  }

  const goToRef = useRef(goTo)
  goToRef.current = goTo
  useEffect(() => {
    if (!focusRequest) return
    if (handledFocusKeyRef.current === focusRequest.key) return
    const targetView = focusRequest.view
    if (targetView && targetView !== viewRef.current) {
      changeViewRef.current(targetView)
      return
    }
    handledFocusKeyRef.current = focusRequest.key
    const date = focusRequest.date
    if (viewRef.current === 'list') {
      agendaRef.current?.goTo(date)
      return
    }
    if (viewRef.current === 'day' || viewRef.current === 'week') {
      queueMicrotask(() => {
        if (!aliveRef.current) return
        timeRef.current?.goTo(date)
      })
      return
    }
    queueMicrotask(() => {
      if (!aliveRef.current) return
      if (inYearRef.current) {
        const target = clampMonthSerial(dateMonthSerial(date))
        const { year: targetYear, month: targetMonth } = yearMonthOf(target)
        showDateRef.current = date
        if (!zoomRef.current.toMonth(targetYear, targetMonth)) {
          // 这次放大被设计代码忽略了：没交出去的日期当场清掉，不能留给下一次
          showDateRef.current = undefined
        }
        return
      }
      if (
        date === selRef.current &&
        dateMonthSerial(date) === ymRef.current
      ) {
        return
      }
      goToRef.current(date)
    })
  }, [focusRequest, view])

  const handleAdd = (): void => {
    if (!onAdd || !online) return
    pagerRef.current?.settle()
    if (view === 'list') {
      setAgendaMonth(dateMonthSerial(today))
      onAdd(today)
      return
    }
    onAdd(selRef.current)
  }

  const handleToday = (): void => {
    finishHeavyNow()
    setWhich((current) => nextCircle(current))
    if (view === 'list') {
      setAgendaMonth(dateMonthSerial(today))
      agendaRef.current?.goTo(today)
      return
    }
    if (view === 'day' || view === 'week') {
      timeRef.current?.today()
      return
    }
    // 正看着上个月或下个月时（跨年也算相邻），照平常翻页翻一次；隔两个月以上再缩回年历放大
    const root = mainRef.current
    const zooming = root?.hasAttribute('data-zooming') === true
    if (!inYearRef.current && !zooming) {
      pagerRef.current?.settle()
      const diff = Math.abs(dateMonthSerial(today) - ymRef.current)
      if (diff <= 1) {
        goTo(today)
        return
      }
    }
    if (!zoom.toToday()) goTo(today)
  }

  const handleTimeSelect = useCallback((date: string): void => {
    setSelected(date)
    setYm(clampMonthSerial(dateMonthSerial(date)))
  }, [])

  const pick = useCallback((date: string, week: number): void => {
    if (openRef.current) {
      if (date === selRef.current) dayRef.current?.close()
      else setSelected(date)
      return
    }
    setSelected(date)
    dayRef.current?.open(week)
  }, [])

  const changeView = (next: string): void => {
    if (next === view) return
    setWeekReturn(null)
    setRestoreMinute(null)
    setWhich((current) => nextCircle(current))
    setAgendaRestoreDate(undefined)
    // 拖着的时候切到别的视图：先把拖动取消干净再切
    if (dragRef.current !== null) cancelDragRef.current()
    if (next !== 'month') {
      pagerRef.current?.settle()
      if (openRef.current) {
        dayRef.current?.snap(false)
        if (openRef.current) handleDayChange(false)
      }
    }
    if (next === 'list') {
      setAgendaMonth(dateMonthSerial(todayRef.current))
    } else if (view === 'list') {
      setAgendaDays(AGENDA_STEP)
    }
    const nextView = next as CalendarView
    if (
      (nextView === 'month' ||
        nextView === 'list' ||
        nextView === 'day' ||
        nextView === 'week') &&
      rangeLoad !== undefined &&
      !prefersReducedMotion()
    ) {
      deferHeavy()
    } else {
      finishHeavyWait()
    }
    setView(nextView)
    onViewChangeRef.current?.(nextView)
  }
  changeViewRef.current = changeView
  const handleViewChange = useCallback((next: string): void => {
    changeViewRef.current(next)
  }, [])
  const viewOptions = useMemo(
    () => (
      <RadioOptions
        label="看哪种"
        value={view}
        onValueChange={handleViewChange}
        options={CALENDAR_VIEW_OPTIONS}
      />
    ),
    [view, handleViewChange],
  )

  // 周视图点日期、「+2」、竖线：去那一天的日视图，记下原来的周和钟点
  const handleWeekSeeDay = useCallback((date: string): void => {
    const minute = readScrollMinute(mainRef.current)
    setSelected(date)
    setYm(clampMonthSerial(dateMonthSerial(date)))
    changeViewRef.current('day')
    setWeekReturn({ date, minute })
  }, [])

  // 从周视图点的日视图按系统返回：回到原来那一周、同一个钟点
  const backToWeek = useCallback((): void => {
    const ret = weekReturnRef.current
    if (!ret) return
    setWeekReturn(null)
    setRestoreMinute(ret.minute)
    const target = weekSelectionFor(ret.date, todayRef.current)
    setSelected(target)
    setYm(clampMonthSerial(dateMonthSerial(target)))
    const nextView: CalendarView = 'week'
    if (rangeLoad !== undefined && !prefersReducedMotion()) {
      deferHeavy()
    } else {
      finishHeavyWait()
    }
    setView(nextView)
    onViewChangeRef.current?.(nextView)
  }, [rangeLoad, deferHeavy, finishHeavyWait])
  useBackLayer(view === 'day' && weekReturn !== null, backToWeek)

  const saveSessionRef = useRef<() => void>(() => undefined)
  saveSessionRef.current = () => {
    if (!sessionKey) return
    saveCalendarSession(sessionKey, {
      view: viewRef.current,
      agendaDays: agendaDaysRef.current,
      agendaDate: sessionDateRef.current,
      lateExpanded: lateExpandedRef.current,
      dayDate: sessionDayDateRef.current,
      weekDate: sessionWeekDateRef.current,
      monthSerial: ym,
      selectedDate: selected,
    })
  }
  const handleAgendaMonth = useCallback((date: string): void => {
    setAgendaMonth(dateMonthSerial(date))
    sessionDateRef.current = date
    saveSessionRef.current()
  }, [])
  useEffect(() => {
    saveSessionRef.current()
  }, [sessionKey, view, agendaDays, lateExpanded, selected, ym])

  const shown = status === 'error' ? NO_CALENDAR_ITEMS : items
  const { year, month } = yearMonthOf(ym)
  useEffect(() => {
    setDragAnnounce('')
  }, [year, month])
  const agendaYm = yearMonthOf(agendaMonth)
  const requiredAgendaRanges = agendaRanges(today, agendaDays)
  const requiredAgendaKey = rangesKey(requiredAgendaRanges)
  const agendaLoaded =
    rangeLoad !== undefined
      ? rangesHaveData(requiredAgendaRanges)
      : activeRangeKeyRef.current === requiredAgendaKey
  const agendaViewPending =
    view === 'list' && !agendaLoaded && !loadFailed
  const prevMonth = side.prev ?? ym - 1
  const nextMonth = side.next ?? ym + 1
  const monthPages: readonly (readonly [
    number,
    'prev' | 'now' | 'next',
  ])[] = heavyReady
    ? [
        [prevMonth, 'prev'],
        [ym, 'now'],
        [nextMonth, 'next'],
      ]
    : [[ym, 'now']]
  // 刚翻完新挂出来的前后月页分几次画；一开始就在的三页和已经见过的页照常一次画好
  if (view === 'month') {
    const keys = monthPages.map(([serial]) => serial)
    if (seenMonthsRef.current === null) {
      seenMonthsRef.current = new Set(keys)
    } else {
      for (const key of [...seenMonthsRef.current]) {
        if (!keys.includes(key)) seenMonthsRef.current.delete(key)
      }
      for (const key of keys) {
        if (!seenMonthsRef.current.has(key)) {
          seenMonthsRef.current.add(key)
          // 点日期跳月、墨块里跳月时要马上能翻到目标月，那一页不能先空着
          if (key !== side.prev && key !== side.next) {
            progressiveMonthsRef.current.add(key)
          }
        }
      }
    }
  }
  const fallbackLists = useMemo(() => {
    if (monthItems) return null
    const map = new Map<number, CalendarItem[]>()
    for (const serial of [prevMonth, ym, nextMonth]) map.set(serial, [])
    for (const item of shown) {
      map.get(dateMonthSerial(item.date))?.push(item)
    }
    return map
  }, [monthItems, shown, prevMonth, ym, nextMonth])
  const listFor = (serial: number): readonly CalendarItem[] => {
    if (status === 'error') return NO_CALENDAR_ITEMS
    if (monthItems) return monthItems(serial)
    return fallbackLists?.get(serial) ?? NO_CALENDAR_ITEMS
  }
  const dayItemsForDate = (date: string): readonly CalendarItem[] => {
    if (status === 'error') return NO_CALENDAR_ITEMS
    const monthList = monthItems
      ? listFor(dateMonthSerial(date))
      : shown.filter((item) => dateMonthSerial(item.date) === dateMonthSerial(date))
    const filtered = monthList.filter((item) => item.date === date)
    const cached = dayItemsCacheRef.current.get(date)
    if (cached && sameCalendarItems(cached, filtered)) return cached
    dayItemsCacheRef.current.set(date, filtered)
    return filtered
  }
  const nowItems = listFor(ym)
  const dayItems = useMemo(
    () => nowItems.filter((item) => item.date === selected),
    [nowItems, selected],
  )
  lookupItemRef.current = (dragKey, date) => {
    const target = parseDragEventKey(dragKey)
    if (!target) return undefined
    const same = (item: CalendarItem): boolean =>
      item.eventId === target.eventId &&
      item.originalDate === target.originalDate &&
      item.date === date
    const direct = dayItems.find(same)
    if (direct) return direct
    return listFor(dateMonthSerial(date)).find(same)
  }
  const clockItems = useMemo(() => {
    const unique = new Map<string, CalendarItem>()
    for (const item of [...nowItems, ...dayItems]) unique.set(itemKey(item), item)
    return [...unique.values()]
  }, [nowItems, dayItems])
  const clock = useDeadlineClock(clockItems)
  const actions: ReactNode[] = [
    <Button key="today" variant="text" onClick={handleToday}>
      今天
    </Button>,
  ]
  if (flowerEnabled && onToggleFlower) {
    actions.push(
      <FlowerModeButton
        key="flower"
        active={false}
        onToggle={onToggleFlower}
      />,
    )
  }
  if (onAdd) {
    actions.push(
      <IconButton
        key="add"
        icon="plus"
        variant="ink"
        aria-label="添加日程"
        disabled={!online}
        onClick={handleAdd}
      />,
    )
  }

  return (
    <div
      ref={mainRef}
      className="hd-zoom flex min-h-0 flex-1 flex-col gap-[14px]"
    >
      <div className="relative min-w-0">
      <PageHeader
        title={
          view === 'month' ? (
            <>
              <span data-when="month">{month}月</span>
              <span data-when="year" className="whitespace-nowrap">
                {topYear}年
              </span>
            </>
          ) : view === 'list' ? (
            `${agendaYm.month}月`
          ) : view === 'day' ? (
            <span className="hd-daytitle">{buildDayViewTitle(selected)}</span>
          ) : view === 'week' ? (
            buildWeekViewTitle(selected)
          ) : (
            '日历'
          )
        }
        subtitle={
          view === 'month' ? (
            // 44px 的点击区和副标题原来的 1.35em 行高对齐，下面的内容不会跳
            <button
              type="button"
              className="hd-back hd-num"
              aria-label={`看 ${year} 年的年历`}
              onClick={() => zoom.toYear()}
              style={{
                verticalAlign: 'top',
                marginTop: 'calc((1.35em - 44px) / 2)',
                marginBottom: 'calc((1.35em - 44px) / 2)',
              }}
            >
              <Icon name="back" />
              {year}年
            </button>
          ) : view === 'list' ? (
            <span className="hd-num">{agendaYm.year}年</span>
          ) : view === 'day' ? (
            <span className="hd-num hd-daynote">
              {buildDayViewSubtitle(selected, today)}
            </span>
          ) : view === 'week' ? (
            <span className="hd-num hd-daynote">
              {buildWeekViewSubtitle(selected, today)}
            </span>
          ) : undefined
        }
        actions={actions}
      />
      {showFlowerHint ? (
        <span className="hd-flowerhint">
          点点小花
          <Icon name="hint-arrow" />
        </span>
      ) : null}
      </div>
      <div className="hd-zoom__stage">
        <div className="hd-zoom__month" inert={inYear}>
          {viewOptions}
          {status === 'error' || loadFailed ? (
            <AlertBar tone="warning" dismissLabel="重试" onDismiss={onRetry}>
              安排没加载出来
            </AlertBar>
          ) : null}
        </div>
        {view === 'list' ? (
          <AgendaView
            apiRef={agendaRef}
            today={today}
            days={agendaDays}
            setDays={setAgendaDays}
            status={status}
            pending={agendaViewPending}
            failed={loadFailed}
            monthItems={monthItems}
            items={items}
            dataVersion={dataVersion}
            online={online}
            strike={strike}
            listStyle={listStyle}
            holidayPen={holidayPen}
            holidayInk={holidayInk}
            which={which}
            initialScrollDate={agendaRestoreDate}
            lateExpanded={lateExpanded}
            onLateExpandedChange={setLateExpanded}
            onToggle={onToggle}
            onEdit={onEdit}
            onDelete={onDelete}
            onAdd={onAdd}
            onMonth={handleAgendaMonth}
            deferChunks={!heavyReady}
            onFlushHeavy={finishHeavyNow}
            onShortFirstScreen={applyListRangesNow}
          />
        ) : view === 'day' || view === 'week' ? (
          <TimeView
            key={view}
            ref={timeRef}
            kind={view}
            selected={selected}
            onSelect={handleTimeSelect}
            today={today}
            which={which}
            online={online}
            strike={strike}
            categories={categories}
            monthTurn={monthTurn}
            dayTurn={dayTurn}
            holidayPen={holidayPen}
            holidayInk={holidayInk}
            status={status}
            loadFailed={loadFailed}
            pendingFor={view === 'week' ? weekPendingFor : dayPendingFor}
            dayItemsFor={dayItemsForDate}
            onToggle={onToggle}
            onEdit={onEdit}
            onAdd={onAdd}
            onSeeDay={handleWeekSeeDay}
            initialMinute={view === 'week' ? restoreMinute : null}
          />
        ) : view !== 'month' ? (
          <div className="hd-empty flex-1 justify-center">
            <span className="hd-flower hd-empty__art" aria-hidden="true" />
            <p className="hd-text-strong">即将推出</p>
          </div>
        ) : (
          <>
            <div className="hd-cal" ref={calRef} inert={inYear}>
              <div className="hd-pages" ref={pagesRef}>
                {monthPages.map(([monthSerial, at]) => (
                  <MonthPage
                    key={monthSerial}
                    month={monthSerial}
                    at={at}
                    height={height}
                    rem={rem}
                    selected={at === 'now' ? selected : ''}
                    open={at === 'now' && open}
                    today={today}
                    which={which}
                    holidayPen={holidayPen}
                    holidayInk={holidayInk}
                    items={listFor(monthSerial)}
                    onPick={pick}
                    flowerDates={flowerDates}
                    lifted={
                      drag
                        ? {
                            eventId: drag.eventId,
                            occurrenceDate: drag.occurrenceDate,
                            from: drag.from,
                          }
                        : null
                    }
                    placed={placed}
                    progressive={
                      progressiveMonthsRef.current.has(monthSerial) &&
                      monthSerial !== side.prev &&
                      monthSerial !== side.next
                    }
                  >
                    {at === 'now' ? (
                      <DayView
                        date={selected}
                        open={open}
                        items={dayItems}
                        today={today}
                        clock={clock}
                        online={online}
                        strike={strike}
                        onToggle={onToggle}
                        onEdit={onEdit}
                        onDelete={onDelete}
                        onAdd={onAdd}
                        drag={drag}
                        placed={placed}
                      />
                    ) : null}
                  </MonthPage>
                ))}
              </div>
            </div>
            <YearView
              year={year}
              today={today}
              inYear={inYear}
              built={yearBuilt}
              active={yearAwake}
              holidayInk={holidayInk}
              onTopYear={setTopYear}
            />
            <span className="sr-only" aria-live="polite">
              {dragAnnounce ||
                (inYear ? `${topYear}年，年历` : `${year}年${month}月`)}
            </span>
          </>
        )}
      </div>
    </div>
  )
}
