import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { Icon } from '../../components/ui/Icon'
import { Button } from '../../components/ui/Button'
import { PageHeader } from '../../components/ui/PageHeader'
import {
  clampMonthSerial,
  dateMonthSerial,
  firstDateOfMonth,
  isMonthSerialInRange,
  monthSerial,
  yearMonthOf,
} from '../../modules/calendar/calendarMath'
import { MonthPage } from '../../modules/calendar/MonthPage'
import { useCalendarLayout } from '../../modules/calendar/useCalendarLayout'
import { useYearZoom } from '../../modules/calendar/useYearZoom'
import { YearView } from '../../modules/calendar/YearView'
import type { CalendarItem, CategoryColor } from '../../modules/calendar/types'
import { attachMonthPager } from '../assets/monthPager'
import type { MonthPager } from '../assets/monthPager'

const TODAY = '2026-12-24'

function makeItem(
  eventId: string,
  date: string,
  title: string,
  color: CategoryColor,
  startTime: string | null,
  endTime: string | null = null,
  extra: Partial<CalendarItem> = {},
): CalendarItem {
  return {
    eventId,
    originalDate: date,
    date,
    kind: 'event',
    title,
    color,
    allDay: false,
    startTime,
    endTime,
    completed: false,
    recurring: false,
    ...extra,
  }
}

// 固定示例安排，只给展示页的月历看；不发请求，也不引用真实数据。
const SAMPLE_ITEMS: readonly CalendarItem[] = [
  makeItem('gym-1', '2026-12-01', '健身', 'teal', '18:30', '19:30'),
  makeItem('gym-2', '2026-12-08', '健身', 'teal', '18:30', '19:30'),
  makeItem('meeting-1', '2026-12-03', '组会', 'blue', '14:00', '15:30'),
  makeItem('dentist', '2026-12-09', '看牙', 'amber', '09:30', '10:30'),
  makeItem('movie', '2026-12-12', '看电影', 'pink', '19:30', '21:40'),
  makeItem('paper', '2026-12-18', '交论文', 'orange', '23:59', null, {
    kind: 'deadline',
  }),
  makeItem('mom', '2026-12-19', '妈妈生日', 'amber', null, null, {
    allDay: true,
    recurring: true,
  }),
  makeItem('parcel', '2026-12-24', '取快递', 'gray', '11:00', '11:20', {
    completed: true,
  }),
  makeItem('hotpot', '2026-12-24', '平安夜吃火锅', 'purple', '18:00', '20:30'),
  makeItem('newyear', '2026-12-31', '跨年', 'pink', '22:00', '00:30'),
]

/** 展示页的「年视图」一节：完整的 .hd-zoom、能翻月的月历和年历，今天固定为 2026-12-24。 */
export function YearZoomSection() {
  const [ym, setYm] = useState(() => dateMonthSerial(TODAY))
  const [selected, setSelected] = useState(TODAY)
  const [height, setHeight] = useState(0)
  const [rem, setRem] = useState(16)
  const pagesRef = useRef<HTMLDivElement>(null)
  const pagerRef = useRef<MonthPager | null>(null)
  const rootRef = useRef<HTMLDivElement>(null)
  const ymRef = useRef(ym)
  ymRef.current = ym

  const land = useCallback((nextMonth: number, date?: string) => {
    const clamped = clampMonthSerial(nextMonth)
    setYm(clamped)
    setSelected(
      date ??
        (clamped === dateMonthSerial(TODAY)
          ? TODAY
          : firstDateOfMonth(clamped)),
    )
  }, [])

  useLayoutEffect(() => {
    const pages = pagesRef.current
    if (!pages) return
    const pager = attachMonthPager(pages, (direction) => {
      const target = ymRef.current + direction
      if (!isMonthSerialInRange(target)) return
      flushSync(() => land(target))
    })
    pagerRef.current = pager
    return () => {
      pager.destroy()
      if (pagerRef.current === pager) pagerRef.current = null
    }
  }, [land])

  useCalendarLayout('month', ym, pagesRef, setHeight, setRem)

  const zoom = useYearZoom({
    rootRef,
    enabled: true,
    current: () =>
      `${Math.floor(ymRef.current / 12)}-${(ymRef.current % 12) + 1}`,
    show: (year, month) => {
      flushSync(() => land(monthSerial(year, month)))
    },
    before: () => {
      pagerRef.current?.settle()
    },
    today: TODAY,
  })

  const handleToday = (): void => {
    if (zoom.toToday()) return
    pagerRef.current?.settle()
    setSelected(TODAY)
  }

  const { year, month } = yearMonthOf(ym)
  const prevMonth = ym - 1
  const nextMonth = ym + 1

  return (
    <section aria-label="年视图" className="flex flex-col gap-4">
      <div role="heading" aria-level={2} className="hd-text-title">
        年视图
      </div>
      <span className="hd-text-small text-ink-2">
        示例数据，今天固定为 2026-12-24
      </span>
      <div
        ref={rootRef}
        className="hd-zoom flex min-h-[42rem] flex-col gap-[14px]"
      >
        <PageHeader
          title={
            <>
              <span data-when="month">{month}月</span>
              <span data-when="year">年历</span>
            </>
          }
          subtitle={
            <button
              type="button"
              className="hd-back hd-num"
              aria-label={`看 ${year} 年的年历`}
              onClick={zoom.toYear}
            >
              <Icon name="back" />
              {year}年
            </button>
          }
          actions={[
            <Button key="today" variant="text" onClick={handleToday}>
              今天
            </Button>,
          ]}
        />
        <div className="hd-zoom__stage">
          <div className="hd-zoom__month" inert={zoom.inYear} />
          <div className="hd-cal" inert={zoom.inYear}>
            <div className="hd-pages" ref={pagesRef}>
              {(
                [
                  [prevMonth, 'prev'],
                  [ym, 'now'],
                  [nextMonth, 'next'],
                ] as const
              ).map(([monthSerialValue, at]) => (
                <MonthPage
                  key={monthSerialValue}
                  month={monthSerialValue}
                  at={at}
                  height={height}
                  rem={rem}
                  selected={at === 'now' ? selected : ''}
                  open={false}
                  today={TODAY}
                  items={SAMPLE_ITEMS}
                  onPick={(date) => setSelected(date)}
                />
              ))}
              <span className="sr-only" aria-live="polite">
                {zoom.inYear ? '年历' : `${year}年${month}月`}
              </span>
            </div>
          </div>
          <YearView year={year} today={TODAY} inYear={zoom.inYear} />
        </div>
      </div>
    </section>
  )
}
