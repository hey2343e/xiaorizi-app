/**
 * 日视图上面那一周的日期条：周数、农历、放假荧光笔，没有色条。
 * 今天是墨色手绘圈，正在看的别的日子是灰色虚线圈；一周从周一开始。
 */
import type { CSSProperties } from 'react'
import { addDays, parseDateParts } from '../../../shared/logic/dateTime'
import { getHoliday, isMakeupWorkday } from '../../../shared/logic/holidays'
import { highlight } from '../../design/assets/highlighter'
import {
  CIRCLE_VIEW_BOX,
  todayCircle,
  viewingCircle,
} from '../../design/assets/todayCircle'
import { WEEKDAY_LABELS } from './calendarPlainText'
import {
  safeCellNote,
  safeIsoWeekNumber,
  weekdayLabel,
} from './calendarText'

export interface WeekStripProps {
  /** 周一到周日，7 天 */
  days: readonly string[]
  /** 正在看的那天（不在本周时对应那一天的前后几周会传同一星期几） */
  selected: string
  today: string
  /** 今天的圈用第几个，和月视图共用 */
  which?: number
  onPick: (date: string) => void
  countOf?: (date: string) => number
}

function dateNumber(date: string): number {
  return Number(date.replaceAll('-', ''))
}

export function WeekStrip({
  days,
  selected,
  today,
  which = 0,
  onPick,
  countOf,
}: WeekStripProps) {
  const weekDates: Array<string | null> = [...days]
  const run = weekDates.filter((date): date is string => date !== null && getHoliday(date) !== null)
  const firstHoliday = run[0]
  const lastHoliday = run[run.length - 1]
  const paths =
    firstHoliday && lastHoliday
      ? highlight(
          {
            days: run.length,
            seed: Number(firstHoliday.replaceAll('-', '')),
            fromPrevious: getHoliday(addDays(firstHoliday, -1)) !== null,
            toNext: getHoliday(addDays(lastHoliday, 1)) !== null,
          },
          'wide',
        )
      : null
  const weekNumber = safeIsoWeekNumber(days[0] ?? today)

  return (
    <>
      <div className="hd-weekhead hd-text-small" aria-hidden="true">
        {WEEKDAY_LABELS.map((label) => (
          <span key={label}>{label}</span>
        ))}
      </div>
      <div className="hd-weekrow">
        <span className="hd-weekno" aria-label={`第 ${weekNumber} 周`}>
          {weekNumber}
        </span>
        <div className="hd-week">
          {paths && firstHoliday ? (
            <svg
              className="hd-hl"
              data-ink="green"
              viewBox={paths.viewBox}
              preserveAspectRatio="none"
              aria-hidden="true"
              style={
                {
                  '--hd-from': days.indexOf(firstHoliday),
                  '--hd-days': run.length,
                } as CSSProperties
              }
            >
              <path className="hd-hl__ink" d={paths.ink} />
              <path className="hd-hl__again" d={paths.again} />
            </svg>
          ) : null}
          {days.map((date) => {
            const parts = parseDateParts(date)
            const note = safeCellNote(date)
            const holiday = getHoliday(date)
            const count = countOf?.(date)
            const label = [
              `${parts?.month ?? 0}月${parts?.day ?? 0}日 ${weekdayLabel(date)}`,
              date === today ? '今天' : '',
              note.text,
              holiday ? '放假' : isMakeupWorkday(date) ? '调休上班' : '',
              count === undefined
                ? ''
                : count > 0
                  ? `${count} 项安排`
                  : '没有安排',
              date === selected ? '' : '看这一天',
            ]
              .filter((part) => part !== '')
              .join('，')
            return (
              <button
                key={date}
                type="button"
                className="hd-cell"
                data-date={date}
                data-selected={date === selected ? '' : undefined}
                data-holiday={holiday ? 'wide' : undefined}
                aria-current={date === today ? 'date' : undefined}
                aria-pressed={date === selected}
                aria-label={label}
                onClick={() => onPick(date)}
              >
                <span className="hd-cell__top">
                  <span className="hd-cell__num">
                    {parts?.day ?? 0}
                    {date === today ? (
                      <svg
                        className="hd-cell__circle"
                        data-drawn=""
                        viewBox={CIRCLE_VIEW_BOX}
                        aria-hidden="true"
                      >
                        <path d={todayCircle(dateNumber(date), which)} />
                      </svg>
                    ) : date === selected ? (
                      <svg
                        className="hd-cell__circle"
                        data-drawn=""
                        data-viewing=""
                        viewBox={CIRCLE_VIEW_BOX}
                        aria-hidden="true"
                      >
                        <path d={viewingCircle(dateNumber(date))} />
                      </svg>
                    ) : null}
                  </span>
                  <span
                    className="hd-cell__lunar"
                    data-special={note.kind !== 'lunar' || undefined}
                  >
                    {note.text}
                  </span>
                </span>
              </button>
            )
          })}
        </div>
      </div>
    </>
  )
}
