import { memo, useMemo } from 'react'
import type { CSSProperties, ReactNode } from 'react'
import { parseDateParts } from '../../../shared/logic/dateTime'
import { getHoliday } from '../../../shared/logic/holidays'
import type {
  HolidayInk,
  HolidayPen,
} from '../../../shared/schemas/effects'
import { Icon } from '../../components/ui/Icon'
import { highlight } from '../../design/assets/highlighter'
import {
  CIRCLE_VIEW_BOX,
  todayCircle,
} from '../../design/assets/todayCircle'
import {
  buildMonthWeeks,
  calcRowHeight,
  fitBarCount,
  firstDateOfMonth,
  holidaySegments,
  groupItemsByDate,
  itemKey,
  yearMonthOf,
} from './calendarMath'
import { WEEKDAY_LABELS } from './calendarPlainText'
import {
  buildCellAriaLabel,
  safeCellNote,
  safeIsoWeekNumber,
} from './calendarText'
import type { CalendarItem, LiftedMark, PlacedMark } from './types'

export interface MonthPageProps {
  month: number
  at: 'prev' | 'now' | 'next'
  height: number
  rem: number
  selected: string
  open: boolean
  today: string
  /** 今天的圈用第几个 */
  which?: number
  holidayPen?: HolidayPen
  holidayInk?: HolidayInk
  items: readonly CalendarItem[]
  onPick: (date: string, week: number) => void
  lifted?: LiftedMark | null
  placed?: PlacedMark | null
  children?: ReactNode
}

/** 月历里的一页（上个月、本月、下个月三页叠着翻）。 */
export const MonthPage = memo(function MonthPage({
  month,
  at,
  height,
  rem,
  selected,
  open,
  today,
  which = 0,
  holidayPen = 'wide',
  holidayInk = 'green',
  items,
  onPick,
  lifted,
  placed,
  children,
}: MonthPageProps) {
  const itemsByDate = useMemo(() => groupItemsByDate(items), [items])
  const { year, month: monthNumber } = yearMonthOf(month)
  const weeks = useMemo(
    () => buildMonthWeeks(year, monthNumber),
    [year, monthNumber],
  )
  const rowHeight = calcRowHeight(height, weeks.length, rem)
  const selectedWeek = weeks.findIndex((week) => week.includes(selected))
  const isNow = at === 'now'

  return (
    <div
      className="hd-page"
      data-at={at}
      inert={!isNow}
      aria-hidden={!isNow || undefined}
    >
      <div className="hd-weekhead hd-text-small" aria-hidden="true">
        {WEEKDAY_LABELS.map((label) => (
          <span key={label}>{label}</span>
        ))}
      </div>
      <div
        className="hd-days"
        style={{ '--hd-row': `${rowHeight}px` } as CSSProperties}
      >
        {weeks.map((dates, weekIndex) => {
          const segments = holidaySegments(dates)
          const firstDate =
            dates.find((date): date is string => date !== null) ??
            firstDateOfMonth(month)
          const weekNumber = safeIsoWeekNumber(firstDate)
          const inertRow =
            isNow && open && selectedWeek >= 0 && weekIndex !== selectedWeek
          return (
            <div
              key={weekIndex}
              className="hd-weekrow"
              data-pos={
                weekIndex < selectedWeek
                  ? 'up'
                  : weekIndex > selectedWeek
                    ? 'down'
                    : 'on'
              }
              inert={inertRow}
              style={{ '--hd-i': weekIndex } as CSSProperties}
            >
              <span className="hd-weekno" aria-label={`第 ${weekNumber} 周`}>
                {weekNumber}
              </span>
              <div className="hd-week">
                {segments.map((segment) => {
                  const paths = highlight(
                    {
                      days: segment.days,
                      seed: segment.seed,
                      fromPrevious: segment.fromPrevious,
                      toNext: segment.toNext,
                    },
                    holidayPen,
                  )
                  return (
                    <svg
                      key={`${segment.startIndex}-${segment.seed}`}
                      className="hd-hl"
                      data-ink={holidayInk}
                      viewBox={paths.viewBox}
                      preserveAspectRatio="none"
                      aria-hidden="true"
                      style={
                        {
                          '--hd-from': segment.startIndex,
                          '--hd-days': segment.days,
                        } as CSSProperties
                      }
                    >
                      <path className="hd-hl__ink" d={paths.ink} />
                      <path className="hd-hl__again" d={paths.again} />
                    </svg>
                  )
                })}
                {dates.map((date, column) => {
                  if (date === null) {
                    return <span key={`blank-${column}`} />
                  }
                  const items = itemsByDate.get(date) ?? []
                  const note = safeCellNote(date)
                  const show = fitBarCount(items.length, rowHeight, rem)
                  const day = parseDateParts(date)?.day ?? 0
                  const selectedCell =
                    isNow &&
                    date === selected &&
                    (open || date !== today)
                  return (
                    <button
                      key={date}
                      type="button"
                      className="hd-cell"
                      data-date={date}
                      data-selected={selectedCell ? '' : undefined}
                      data-holiday={
                        getHoliday(date) ? holidayPen : undefined
                      }
                      aria-current={date === today ? 'date' : undefined}
                      aria-expanded={isNow && open && date === selected}
                      aria-label={buildCellAriaLabel({
                        date,
                        today,
                        items,
                        note: note.text,
                      })}
                      onClick={() => onPick(date, weekIndex)}
                    >
                      <span className="hd-cell__top">
                        <span className="hd-cell__num">
                          {day}
                          {date === today ? (
                            <svg
                              className="hd-cell__circle"
                              data-drawn=""
                              viewBox={CIRCLE_VIEW_BOX}
                              aria-hidden="true"
                            >
                              <path
                                d={todayCircle(
                                  Number(date.replaceAll('-', '')),
                                  which,
                                )}
                              />
                            </svg>
                          ) : null}
                        </span>
                        <span
                          className="hd-cell__lunar"
                          data-special={
                            note.kind !== 'lunar' ? '' : undefined
                          }
                        >
                          {note.text}
                        </span>
                      </span>
                      <span className="hd-cell__bars">
                        {items.slice(0, show).map((item) => {
                          const isLifted =
                            lifted !== null &&
                            lifted !== undefined &&
                            item.eventId === lifted.eventId &&
                            item.originalDate === lifted.occurrenceDate &&
                            date === lifted.from
                          const isPlaced =
                            placed !== null &&
                            placed !== undefined &&
                            item.eventId === placed.eventId &&
                            item.originalDate === placed.originalDate &&
                            item.date === placed.date
                          return (
                            <span
                              key={itemKey(item)}
                              className="hd-bar"
                              data-cat={item.color}
                              data-done={item.completed ? '' : undefined}
                              data-lifted={isLifted ? '' : undefined}
                              data-placed={isPlaced ? '' : undefined}
                            >
                              {item.kind === 'deadline' &&
                              !item.completed ? (
                                <Icon name="alert" />
                              ) : null}
                              {item.title}
                            </span>
                          )
                        })}
                        {items.length > show ? (
                          <span className="hd-cell__more">
                            +{items.length - show}
                          </span>
                        ) : null}
                      </span>
                    </button>
                  )
                })}
              </div>
            </div>
          )
        })}
        {children}
      </div>
    </div>
  )
})
