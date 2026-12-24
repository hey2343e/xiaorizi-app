import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { flushSync } from 'react-dom'
import { AlertBar } from '../../components/ui/AlertBar'
import { Button } from '../../components/ui/Button'
import { Icon } from '../../components/ui/Icon'
import { IconButton } from '../../components/ui/IconButton'
import { PageHeader } from '../../components/ui/PageHeader'
import { RadioOptions } from '../../components/ui/RadioOptions'
import { attachDayOpen } from '../../design/assets/dayOpen'
import type { DayOpen } from '../../design/assets/dayOpen'
import { attachMonthPager } from '../../design/assets/monthPager'
import type { MonthPager, PagerKind } from '../../design/assets/monthPager'
import {
  calendarRanges,
  clampMonthSerial,
  dateMonthSerial,
  firstDateOfMonth,
  isMonthSerialInRange,
  itemKey,
  yearMonthOf,
} from './calendarMath'
import { CALENDAR_VIEW_OPTIONS, NO_CALENDAR_ITEMS } from './calendarView'
import type { CalendarItem } from './types'
import type { CalendarView, MonthCalendarProps } from './calendarView'
import { DayView } from './DayView'
import { MonthPage } from './MonthPage'
import { useCalendarDayHistory } from './useCalendarDayHistory'
import { useCalendarLayout } from './useCalendarLayout'
import { useDeadlineClock } from './useDeadlineClock'
import { useTodayRollover } from './useTodayRollover'
import { useYearZoom } from './useYearZoom'
import { YearView } from './YearView'

/** 日历页的内容：标题、今天、+、分段切换、月视图、点开一天。不发请求，数据由外面传。 */
export function MonthCalendar({
  items,
  monthItems,
  status,
  loadFailed = false,
  onRetry,
  onRangesChange,
  onToggle,
  onEdit,
  onDelete,
  onAdd,
  focusRequest,
  online,
  today,
  monthTurn,
  strike,
}: MonthCalendarProps) {
  const [ym, setYm] = useState(() => clampMonthSerial(dateMonthSerial(today)))
  const [side, setSide] = useState<Partial<Record<'prev' | 'next', number>>>(
    {},
  )
  const [selected, setSelected] = useState(today)
  const [open, setOpen] = useState(false)
  const [view, setView] = useState<CalendarView>('month')
  const [height, setHeight] = useState(0)
  const [rem, setRem] = useState(16)
  const pagesRef = useRef<HTMLDivElement>(null)
  const mainRef = useRef<HTMLDivElement>(null)
  const pagerRef = useRef<MonthPager | null>(null)
  const dayRef = useRef<DayOpen | null>(null)
  const ymRef = useRef(ym)
  const sideRef = useRef(side)
  const selRef = useRef(selected)
  const openRef = useRef(open)
  const todayRef = useRef(today)
  const kindRef = useRef<PagerKind>(monthTurn)
  const wantRef = useRef<string | undefined>(undefined)
  const showDateRef = useRef<string | undefined>(undefined)
  const onRangesChangeRef = useRef(onRangesChange)
  ymRef.current = ym
  sideRef.current = side
  selRef.current = selected
  openRef.current = open
  todayRef.current = today
  kindRef.current = monthTurn
  onRangesChangeRef.current = onRangesChange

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

  const zoom = useYearZoom({
    rootRef: mainRef,
    enabled: view === 'month',
    current: () =>
      `${Math.floor(ymRef.current / 12)}-${(ymRef.current % 12) + 1}`,
    show: (nextYear, nextMonth) => {
      const date = showDateRef.current
      showDateRef.current = undefined
      flushSync(() => landRef.current(nextYear * 12 + nextMonth - 1, date))
    },
    before: () => {
      pagerRef.current?.settle()
      if (openRef.current) dayRef.current?.close()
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

  useCalendarLayout(view, ym, pagesRef, setHeight, setRem)

  useEffect(() => {
    const extra = Object.values(side).filter(
      (value): value is number => typeof value === 'number',
    )
    onRangesChangeRef.current(calendarRanges(ym, extra))
  }, [ym, side])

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
    if (inYearRef.current) {
      const date = focusRequest.date
      const target = clampMonthSerial(dateMonthSerial(date))
      const { year: targetYear, month: targetMonth } = yearMonthOf(target)
      showDateRef.current = date
      zoomRef.current.toMonth(targetYear, targetMonth)
      return
    }
    if (
      focusRequest.date === selRef.current &&
      dateMonthSerial(focusRequest.date) === ymRef.current
    ) {
      return
    }
    goToRef.current(focusRequest.date)
  }, [focusRequest])

  const handleAdd = (): void => {
    if (!onAdd || !online) return
    pagerRef.current?.settle()
    onAdd(selRef.current)
  }

  const handleToday = (): void => {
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
      if (openRef.current) dayRef.current?.snap(false)
    }
    setView(next as CalendarView)
  }

  const shown = status === 'error' ? NO_CALENDAR_ITEMS : items
  const { year, month } = yearMonthOf(ym)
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
              <span data-when="year">年历</span>
            </>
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
        {view !== 'month' ? (
          <div className="hd-empty flex-1 justify-center">
            <span className="hd-flower hd-empty__art" aria-hidden="true" />
            <p className="hd-text-strong">即将推出</p>
          </div>
        ) : (
          <>
            <div className="hd-cal" inert={inYear}>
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
                      />
                    ) : null}
                  </MonthPage>
                ))}
              </div>
            </div>
            <YearView year={year} today={today} inYear={inYear} />
            <span className="sr-only" aria-live="polite">
              {inYear ? '年历' : `${year}年${month}月`}
            </span>
          </>
        )}
      </div>
    </div>
  )
}
