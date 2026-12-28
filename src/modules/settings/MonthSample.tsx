import { useLayoutEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import {
  currentTimeZone,
  formatDate,
  localClock,
  monthCalendar,
  parseDateParts,
} from '../../../shared/logic/dateTime'
import { Icon } from '../../components/ui/Icon'
import { IconButton } from '../../components/ui/IconButton'
import { attachMonthPager } from '../../design/assets/monthPager'
import type { MonthPager, PagerKind } from '../../design/assets/monthPager'

const WEEK_LABELS = ['一', '二', '三', '四', '五', '六', '日'] as const

/** 换月效果的小样：完整月历，日期不能选；用 attachMonthPager 换月。 */
export function MonthSample({ kind }: { kind: PagerKind }) {
  const clock = localClock(Date.now(), currentTimeZone())
  const todayParts = parseDateParts(clock.date)
  const today = todayParts
    ? formatDate(todayParts.year, todayParts.month, todayParts.day)
    : clock.date
  const [month, setMonth] = useState(() => {
    const parts = parseDateParts(clock.date)
    const year = parts?.year ?? 2026
    const monthNumber = parts?.month ?? 12
    return year * 12 + (monthNumber - 1)
  })
  const pagesRef = useRef<HTMLDivElement>(null)
  const pagerRef = useRef<MonthPager | null>(null)
  const kindRef = useRef<PagerKind>(kind)
  kindRef.current = kind

  useLayoutEffect(() => {
    const pages = pagesRef.current
    if (!pages) return
    const pager = attachMonthPager(
      pages,
      (direction) => {
        flushSync(() => setMonth((value) => value + direction))
      },
      () => kindRef.current,
    )
    pagerRef.current = pager
    return () => {
      pager.destroy()
      pagerRef.current = null
    }
  }, [])

  const currentYear = Math.floor(month / 12)
  const currentMonth = (month % 12) + 1

  return (
    <div className="hd-book">
      <IconButton
        icon="back"
        aria-label="上个月"
        onClick={() => pagerRef.current?.go(-1)}
      />
      <div className="hd-pages" ref={pagesRef}>
        {(
          [
            [month - 1, 'prev'],
            [month, 'now'],
            [month + 1, 'next'],
          ] as const
        ).map(([value, at]) => {
          const year = Math.floor(value / 12)
          const monthNumber = (value % 12) + 1
          return (
            <div
              key={value}
              className="hd-page"
              data-at={at}
              inert={at !== 'now'}
              aria-hidden={at !== 'now' || undefined}
            >
              <b
                className="hd-page__title hd-text-headline"
                aria-hidden="true"
              >
                {year}年{monthNumber}月
              </b>
              <div className="hd-month">
                {WEEK_LABELS.map((label) => (
                  <span key={label} className="hd-text-small">
                    {label}
                  </span>
                ))}
                {monthCalendar(year, monthNumber).map((cell, index) => (
                  <div
                    key={index}
                    className="hd-day grid cursor-default place-items-center"
                    data-weekend={index % 7 > 4 ? '' : undefined}
                  >
                    {cell ? <b>{cell.day}</b> : null}
                    {cell?.date === today ? (
                      <Icon name="today-circle" className="hd-cell__circle" />
                    ) : null}
                  </div>
                ))}
              </div>
            </div>
          )
        })}
        <span className="sr-only" aria-live="polite">
          {currentYear}年{currentMonth}月
        </span>
      </div>
      <IconButton
        icon="chevron-right"
        aria-label="下个月"
        onClick={() => pagerRef.current?.go(1)}
      />
    </div>
  )
}
