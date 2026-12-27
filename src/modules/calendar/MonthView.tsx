import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { flushSync } from 'react-dom'
import { parseDateParts } from '../../../shared/logic/dateTime'
import { AlertBar } from '../../components/ui/AlertBar'
import { Button } from '../../components/ui/Button'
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
  yearMonthOf,
} from './calendarMath'
import type { CalendarDateRange } from './calendarMath'
import { CALENDAR_VIEW_OPTIONS, NO_CALENDAR_ITEMS } from './calendarView'
import { weekdayLabel } from './calendarPlainText'
import type {
  CalendarItem,
  DragGhost,
  PlacedMark,
} from './types'
import type { CalendarView, MonthCalendarProps } from './calendarView'
import { DayView } from './DayView'
import { MonthPage } from './MonthPage'
import { useCalendarDayHistory } from './useCalendarDayHistory'
import { useCalendarLayout } from './useCalendarLayout'
import { useDeadlineClock } from './useDeadlineClock'
import { useTodayRollover } from './useTodayRollover'
import { useYearZoom } from './useYearZoom'
import { YearView } from './YearView'

function rangesKey(ranges: readonly CalendarDateRange[]): string {
  return ranges.map((range) => `${range.from}..${range.to}`).join(',')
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
  focusRequest,
  dataVersion,
  rangeLoad,
  onViewChange,
  online,
  today,
  monthTurn,
  strike,
}: MonthCalendarProps) {
  const [ym, setYm] = useState(() => clampMonthSerial(dateMonthSerial(today)))
  const [topYear, setTopYear] = useState(
    () => yearMonthOf(clampMonthSerial(dateMonthSerial(today))).year,
  )
  const [side, setSide] = useState<Partial<Record<'prev' | 'next', number>>>(
    {},
  )
  const [selected, setSelected] = useState(today)
  const [open, setOpen] = useState(false)
  const [view, setView] = useState<CalendarView>(
    () => focusRequest?.view ?? 'month',
  )
  const [agendaDays, setAgendaDays] = useState(AGENDA_STEP)
  const [agendaMonth, setAgendaMonth] = useState(() =>
    dateMonthSerial(today),
  )
  const [height, setHeight] = useState(0)
  const [rem, setRem] = useState(16)
  const [drag, setDrag] = useState<DragGhost | null>(null)
  const [placed, setPlaced] = useState<PlacedMark | null>(null)
  const [dragAnnounce, setDragAnnounce] = useState('')
  const [yearBuilt, setYearBuilt] = useState(false)
  const [yearAwake, setYearAwake] = useState(false)
  const pagesRef = useRef<HTMLDivElement>(null)
  const mainRef = useRef<HTMLDivElement>(null)
  const calRef = useRef<HTMLDivElement>(null)
  const pagerRef = useRef<MonthPager | null>(null)
  const dayRef = useRef<DayOpen | null>(null)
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
  const viewRef = useRef<CalendarView>(view)
  const handledFocusKeyRef = useRef<number | null>(null)
  const changeViewRef = useRef<(next: string) => void>(() => undefined)
  const dragRef = useRef<DragGhost | null>(null)
  const onlineRef = useRef(online)
  const onMoveRef = useRef(onMove)
  const lookupItemRef = useRef<
    (eventId: string, date: string) => CalendarItem | undefined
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
  yearBuiltRef.current = yearBuilt
  yearAwakeRef.current = yearAwake
  dragRef.current = drag
  onlineRef.current = online
  onMoveRef.current = onMove

  const applyRanges = useCallback(
    (ranges: CalendarDateRange[]): void => {
      const key = rangesKey(ranges)
      if (key === activeRangeKeyRef.current) return
      activeRangeKeyRef.current = key
      onRangesChangeRef.current(ranges)
    },
    [],
  )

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

  const onDayChange = useCalendarDayHistory(openRef, dayRef)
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

  useLayoutEffect(() => {
    if (view !== 'month') return
    const el = pagesRef.current?.querySelector<HTMLElement>(
      '.hd-page[data-at="now"] .hd-days',
    )
    if (!el) return
    const day = attachDayOpen(el, handleDayChange)
    dayRef.current = day
    setOpen(false)
    openRef.current = false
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
  // 只有月视图点开的那一天能拖：平时不挂手势监听，点开或正在拖时再挂。
  const dragAttached = view === 'month' && canDrag && (open || drag !== null)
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
        const item = lookupItemRef.current(id, from)
        if (!item || !onlineRef.current || id === '') {
          queueMicrotask(() => cancelDragRef.current())
          return
        }
        setPlaced(null)
        setDragAnnounce('')
        setDrag({
          eventId: id,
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
      onTurn: (direction) => pagerRef.current?.go(direction),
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
            setPlaced({ eventId: item.eventId, date: to })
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
  }, [dragAttached, backTo])

  useCalendarLayout(view, ym, pagesRef, setHeight, setRem)

  useEffect(() => {
    if (view === 'month') {
      if (heldRangesRef.current) return
      const extra = Object.values(side).filter(
        (value): value is number => typeof value === 'number',
      )
      applyRanges(calendarRanges(ym, extra))
    } else if (view === 'list') {
      applyRanges(agendaRanges(today, agendaDays))
    }
  }, [view, ym, side, today, agendaDays, applyRanges])

  useEffect(() => {
    onViewChangeRef.current?.(view)
  }, [view])

  useEffect(() => {
    if (view === 'list') setAgendaMonth(dateMonthSerial(today))
  }, [today, view])

  const goTo = (date: string): void => {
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
    if (view === 'list') {
      setAgendaMonth(dateMonthSerial(today))
      agendaRef.current?.goTo(today)
      return
    }
    if (!zoom.toToday()) goTo(today)
  }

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
    setView(next as CalendarView)
    onViewChangeRef.current?.(next as CalendarView)
  }
  changeViewRef.current = changeView

  const handleAgendaMonth = useCallback((date: string): void => {
    setAgendaMonth(dateMonthSerial(date))
  }, [])

  const shown = status === 'error' ? NO_CALENDAR_ITEMS : items
  const { year, month } = yearMonthOf(ym)
  useEffect(() => {
    setDragAnnounce('')
  }, [year, month])
  const agendaYm = yearMonthOf(agendaMonth)
  const requiredAgendaKey = rangesKey(agendaRanges(today, agendaDays))
  const agendaLoaded =
    rangeLoad !== undefined
      ? rangeLoad.key === requiredAgendaKey && rangeLoad.status === 'loaded'
      : activeRangeKeyRef.current === requiredAgendaKey
  const agendaViewPending =
    view === 'list' && !agendaLoaded && !loadFailed
  const prevMonth = side.prev ?? ym - 1
  const nextMonth = side.next ?? ym + 1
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
  const nowItems = listFor(ym)
  const dayItems = useMemo(
    () => nowItems.filter((item) => item.date === selected),
    [nowItems, selected],
  )
  lookupItemRef.current = (eventId, date) => {
    const direct = dayItems.find(
      (item) => item.eventId === eventId && item.date === date,
    )
    if (direct) return direct
    return listFor(dateMonthSerial(date)).find(
      (item) => item.eventId === eventId && item.date === date,
    )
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
          ) : undefined
        }
        actions={actions}
      />
      <div className="hd-zoom__stage">
        <div className="hd-zoom__month" inert={inYear}>
          <RadioOptions
            label="看哪种"
            value={view}
            onValueChange={changeView}
            options={CALENDAR_VIEW_OPTIONS}
          />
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
            onToggle={onToggle}
            onEdit={onEdit}
            onDelete={onDelete}
            onAdd={onAdd}
            onMonth={handleAgendaMonth}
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
                {(
                  [
                    [prevMonth, 'prev'],
                    [ym, 'now'],
                    [nextMonth, 'next'],
                  ] as const
                ).map(([monthSerial, at]) => (
                  <MonthPage
                    key={monthSerial}
                    month={monthSerial}
                    at={at}
                    height={height}
                    rem={rem}
                    selected={at === 'now' ? selected : ''}
                    open={at === 'now' && open}
                    today={today}
                    items={listFor(monthSerial)}
                    onPick={pick}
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
