import { memo, useEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties, ReactNode } from 'react'
import { parseDateParts } from '../../../shared/logic/dateTime'
import type {
  HolidayInk,
  HolidayPen,
} from '../../../shared/schemas/effects'
import alertIcon from '../../design/assets/icons/alert.svg?raw'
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
  holidayAt,
  holidaySegments,
  groupItemsByDate,
  yearMonthOf,
} from './calendarMath'
import type { HolidaySegment } from './calendarMath'
import { WEEKDAY_LABELS } from './calendarPlainText'
import {
  buildCellAriaLabel,
  safeCellNote,
  safeIsoWeekNumber,
} from './calendarText'
import type { CalendarCellNote } from '../../../shared/logic/lunar'
import { calendarPerf } from './calendarPerf'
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
  /** 已记录经期的日子（普通日历上的小花）。 */
  flowerDates?: ReadonlySet<string>
  onPick: (date: string, week: number) => void
  lifted?: LiftedMark | null
  placed?: PlacedMark | null
  /** 翻完以后新挂出来的前后月页：先画空壳，再分几次把周补上 */
  progressive?: boolean
  children?: ReactNode
}

/** 没安排的格子共用同一个空数组，格子记忆时不会因为每次新建 [] 重画。 */
const NO_ITEMS: readonly CalendarItem[] = []

/** 荧光笔笔迹只跟这一段的日期和画法有关，算过的直接接着用。 */
const highlightCache = new Map<
  string,
  { viewBox: string; ink: string; again: string }
>()

function highlightFor(
  segment: HolidaySegment,
  pen: HolidayPen,
): { viewBox: string; ink: string; again: string } {
  const key = `${pen}|${segment.startIndex}|${segment.days}|${segment.seed}|${segment.fromPrevious ? 1 : 0}|${segment.toNext ? 1 : 0}`
  const cached = highlightCache.get(key)
  if (cached) return cached
  calendarPerf.highlight()
  const paths = highlight(
    {
      days: segment.days,
      seed: segment.seed,
      fromPrevious: segment.fromPrevious,
      toNext: segment.toNext,
    },
    pen,
  )
  const result = {
    viewBox: paths.viewBox,
    ink: paths.ink,
    again: paths.again,
  }
  highlightCache.set(key, result)
  return result
}

interface DayCellProps {
  date: string
  items: readonly CalendarItem[]
  note: CalendarCellNote
  day: number
  isToday: boolean
  selectedCell: boolean
  expanded: boolean
  holiday: boolean
  holidayPen: HolidayPen
  hasFlower: boolean
  which: number
  rowHeight: number
  rem: number
  weekIndex: number
  onPick: (date: string, week: number) => void
  lifted?: LiftedMark | null
  placed?: PlacedMark | null
}

const ALERT_SVG = alertIcon
  .trim()
  .replace('<svg ', '<svg aria-hidden="true" ')

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

/** 格子里整块用字符串拼好一次交给浏览器，省掉 React 逐个建子元素；文字都转义过。 */
function cellHtml(
  date: string,
  day: number,
  isToday: boolean,
  note: CalendarCellNote,
  hasFlower: boolean,
  which: number,
  items: readonly CalendarItem[],
  show: number,
  lifted: LiftedMark | null,
  placed: PlacedMark | null,
): string {
  const circle = isToday
    ? `<svg class="hd-cell__circle" data-drawn="" viewBox="${CIRCLE_VIEW_BOX}" aria-hidden="true"><path d="${todayCircle(Number(date.replaceAll('-', '')), which)}"/></svg>`
    : ''
  const lunarSpecial = note.kind !== 'lunar' ? ' data-special=""' : ''
  const flower = hasFlower
    ? '<span class="hd-flower hd-flower--pink hd-cell__flower" aria-hidden="true"></span>'
    : ''
  const bars = items.slice(0, show).map((item) => {
    const isLifted =
      lifted !== null &&
      item.eventId === lifted.eventId &&
      item.originalDate === lifted.occurrenceDate &&
      date === lifted.from
    const isPlaced =
      placed !== null &&
      item.eventId === placed.eventId &&
      item.originalDate === placed.originalDate &&
      item.date === placed.date
    const done = item.completed ? ' data-done=""' : ''
    const liftedAttr = isLifted ? ' data-lifted=""' : ''
    const placedAttr = isPlaced ? ' data-placed=""' : ''
    const alert =
      item.kind === 'deadline' && !item.completed ? ALERT_SVG : ''
    return `<span class="hd-bar" data-cat="${escapeHtml(item.color)}"${done}${liftedAttr}${placedAttr}>${alert}${escapeHtml(item.title)}</span>`
  })
  const more =
    items.length > show
      ? `<span class="hd-cell__more">+${items.length - show}</span>`
      : ''
  return `<span class="hd-cell__top"><span class="hd-cell__num">${day}${circle}</span><span class="hd-cell__lunar"${lunarSpecial}>${escapeHtml(note.text)}</span>${flower}</span><span class="hd-cell__bars">${bars.join('')}${more}</span>`
}

const DayCell = memo(function DayCell({
  date,
  items,
  note,
  day,
  isToday,
  selectedCell,
  expanded,
  holiday,
  holidayPen,
  hasFlower,
  which,
  rowHeight,
  rem,
  weekIndex,
  onPick,
  lifted,
  placed,
}: DayCellProps) {
  calendarPerf.cell(date)
  const show = fitBarCount(items.length, rowHeight, rem)
  return (
    <button
      type="button"
      className="hd-cell"
      data-date={date}
      data-selected={selectedCell ? '' : undefined}
      data-holiday={holiday ? holidayPen : undefined}
      aria-current={isToday ? 'date' : undefined}
      aria-expanded={expanded}
      aria-label={buildCellAriaLabel({
        date,
        today: isToday ? date : '',
        items,
        note: note.text,
      })}
      onClick={() => onPick(date, weekIndex)}
      dangerouslySetInnerHTML={{
        __html: cellHtml(
          date,
          day,
          isToday,
          note,
          hasFlower,
          which,
          items,
          show,
          lifted ?? null,
          placed ?? null,
        ),
      }}
    />
  )
})

interface WeekBodyProps {
  dates: readonly (string | null)[]
  month: number
  itemsByDate: ReadonlyMap<string, CalendarItem[]>
  selected: string
  open: boolean
  today: string
  which: number
  holidayPen: HolidayPen
  holidayInk: HolidayInk
  rowHeight: number
  rem: number
  flowerDates?: ReadonlySet<string>
  weekIndex: number
  onPick: (date: string, week: number) => void
  lifted?: LiftedMark | null
  placed?: PlacedMark | null
}

/** 一周里的荧光笔和 7 个格子；这一周没变就不重画。 */
const WeekBody = memo(function WeekBody({
  dates,
  month,
  itemsByDate,
  selected,
  open,
  today,
  which,
  holidayPen,
  holidayInk,
  rowHeight,
  rem,
  flowerDates,
  weekIndex,
  onPick,
  lifted,
  placed,
}: WeekBodyProps) {
  calendarPerf.week(`${dates[0] ?? month}-${weekIndex}`)
  const segments = useMemo(() => holidaySegments(dates), [dates])
  const firstDate =
    dates.find((date): date is string => date !== null) ??
    firstDateOfMonth(month)
  const weekNumber = useMemo(() => safeIsoWeekNumber(firstDate), [firstDate])
  return (
    <>
      <span className="hd-weekno" aria-label={`第 ${weekNumber} 周`}>
        {weekNumber}
      </span>
      <div className="hd-week">
        {segments.map((segment) => {
          const paths = highlightFor(segment, holidayPen)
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
          const items = itemsByDate.get(date) ?? NO_ITEMS
          const parts = parseDateParts(date)
          const day = parts?.day ?? 0
          const isToday = date === today
          const selectedCell =
            date === selected &&
            (open || date !== today)
          return (
            <DayCell
              key={date}
              date={date}
              items={items}
              note={safeCellNote(date)}
              day={day}
              isToday={isToday}
              selectedCell={selectedCell}
              expanded={open && date === selected}
              holiday={holidayAt(date) !== null}
              holidayPen={holidayPen}
              hasFlower={flowerDates?.has(date) === true}
              which={which}
              rowHeight={rowHeight}
              rem={rem}
              weekIndex={weekIndex}
              onPick={onPick}
              lifted={lifted}
              placed={placed}
            />
          )
        })}
      </div>
    </>
  )
})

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
  flowerDates,
  onPick,
  lifted,
  placed,
  progressive = false,
  children,
}: MonthPageProps) {
  calendarPerf.page()
  const itemsByDate = useMemo(() => groupItemsByDate(items), [items])
  const { year, month: monthNumber } = yearMonthOf(month)
  const weeks = useMemo(
    () => buildMonthWeeks(year, monthNumber),
    [year, monthNumber],
  )
  // 新挂出来的前后月页不急：空壳先挂上，再每次任务补一周，翻完那一下不会卡住
  const alwaysFullRef = useRef(!progressive)
  if (at === 'now') alwaysFullRef.current = true
  const defer = !alwaysFullRef.current && at !== 'now'
  const [revealed, setRevealed] = useState(() =>
    progressive ? 0 : weeks.length,
  )
  useEffect(() => {
    if (!defer) {
      if (revealed !== weeks.length) setRevealed(weeks.length)
      return
    }
    if (revealed >= weeks.length) return
    const timer = window.setTimeout(() => {
      calendarPerf.deferredStep()
      setRevealed((count) => Math.min(weeks.length, count + 1))
    }, 0)
    return () => window.clearTimeout(timer)
  }, [defer, revealed, weeks.length])
  const shownWeeks = defer
    ? Math.min(revealed, weeks.length)
    : weeks.length
  const rowHeight = calcRowHeight(height, weeks.length, rem)
  const isNow = at === 'now'
  const selectedWeek = isNow
    ? weeks.findIndex((week) => week.includes(selected))
    : -1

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
        {weeks.slice(0, shownWeeks).map((dates, weekIndex) => {
          const inertRow =
            isNow && open && selectedWeek >= 0 && weekIndex !== selectedWeek
          const weekSelected = dates.includes(selected) ? selected : ''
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
              <WeekBody
                dates={dates}
                month={month}
                itemsByDate={itemsByDate}
                selected={weekSelected}
                open={open}
                today={today}
                which={which}
                holidayPen={holidayPen}
                holidayInk={holidayInk}
                rowHeight={rowHeight}
                rem={rem}
                flowerDates={flowerDates}
                weekIndex={weekIndex}
                onPick={onPick}
                lifted={lifted}
                placed={placed}
              />
            </div>
          )
        })}
        {children}
      </div>
    </div>
  )
})
