// 花期月历的一页（上个月、本月、下个月三页叠着翻）。
// 涂色全部来自外面用 periodDayKinds 算好的 kinds；这里只负责画。
import { memo, useMemo } from 'react'
import type { CSSProperties, ReactNode } from 'react'
import { addDays, parseDateParts } from '../../../shared/logic/dateTime.ts'
import type { PeriodDayKind } from '../../../shared/logic/period.ts'
import { dashedBox, highlight } from '../../design/assets/highlighter'
import {
  CIRCLE_VIEW_BOX,
  todayCircle,
} from '../../design/assets/todayCircle'
import {
  buildMonthWeeks,
  firstDateOfMonth,
  yearMonthOf,
} from '../calendar/calendarMath'
import { WEEKDAY_LABELS } from '../calendar/calendarPlainText'
import {
  safeCellNote,
  safeIsoWeekNumber,
  weekdayLabel,
} from '../calendar/calendarText'

const KIND_TEXT: Record<PeriodDayKind, string> = {
  recorded: '经期',
  predicted: '预计经期',
  fertile: '易孕期（估算）',
  ovulation: '排卵日（估算）',
}

export interface FlowerMonthPageProps {
  serial: number
  at: 'prev' | 'now' | 'next'
  today: string
  kinds: ReadonlyMap<string, PeriodDayKind | null>
  flowDots: ReadonlyMap<string, number>
  selected: string
  open: boolean
  onPick: (date: string, week: number) => void
  children?: ReactNode
}

export const FlowerMonthPage = memo(function FlowerMonthPage({
  serial,
  at,
  today,
  kinds,
  flowDots,
  selected,
  open,
  onPick,
  children,
}: FlowerMonthPageProps) {
  const { year, month } = yearMonthOf(serial)
  const weeks = useMemo(() => buildMonthWeeks(year, month), [year, month])
  const isNow = at === 'now'
  const circleSeed = Number(today.replaceAll('-', ''))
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
        style={{ '--hd-row': '3.4rem' } as CSSProperties}
      >
        {weeks.map((dates, weekIndex) => {
          const runs: Array<{ kind: 'recorded' | 'predicted'; a: number; n: number }> =
            []
          dates.forEach((date, column) => {
            const kind = date === null ? null : (kinds.get(date) ?? null)
            if (kind !== 'recorded' && kind !== 'predicted') return
            const previous =
              column > 0 && dates[column - 1]
                ? (kinds.get(dates[column - 1]!) ?? null)
                : null
            const last = runs[runs.length - 1]
            if (
              last &&
              last.a + last.n === column &&
              last.kind === kind &&
              previous === kind
            ) {
              last.n += 1
            } else {
              runs.push({ kind, a: column, n: 1 })
            }
          })
          const firstDate = dates.find((date): date is string => date !== null)
          const weekNumber = safeIsoWeekNumber(
            firstDate ?? firstDateOfMonth(serial),
          )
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
              inert={
                isNow && open && selectedWeek >= 0 && weekIndex !== selectedWeek
              }
              style={{ '--hd-i': weekIndex } as CSSProperties}
            >
              <span className="hd-weekno" aria-label={`第 ${weekNumber} 周`}>
                {weekNumber}
              </span>
              <div className="hd-week">
                {runs.map(({ kind, a, n }) => {
                  const from = dates[a]!
                  const to = dates[a + n - 1]!
                  const segment = {
                    days: n,
                    seed: Number(from.replaceAll('-', '')),
                    fromPrevious: kinds.get(addDays(from, -1)) === kind,
                    toNext: kinds.get(addDays(to, 1)) === kind,
                  }
                  const style = {
                    '--hd-from': a,
                    '--hd-days': n,
                  } as CSSProperties
                  if (kind === 'predicted') {
                    const box = dashedBox(segment)
                    return (
                      <svg
                        key={`dash-${a}-${from}`}
                        className="hd-hl"
                        viewBox={box.viewBox}
                        preserveAspectRatio="none"
                        aria-hidden="true"
                        style={style}
                      >
                        <path
                          className="hd-hl__dash"
                          d={box.dash}
                          vectorEffect="non-scaling-stroke"
                        />
                      </svg>
                    )
                  }
                  const paths = highlight(segment, 'wide')
                  return (
                    <svg
                      key={`ink-${a}-${from}`}
                      className="hd-hl"
                      data-ink="period"
                      viewBox={paths.viewBox}
                      preserveAspectRatio="none"
                      aria-hidden="true"
                      style={style}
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
                  const parts = parseDateParts(date)
                  const day = parts?.day ?? 0
                  const note = safeCellNote(date)
                  const kind = kinds.get(date) ?? null
                  const dots = flowDots.get(date) ?? 0
                  const label = [
                    `${month}月${day}日 ${weekdayLabel(date)}`,
                    date === today ? '今天' : '',
                    note.text,
                    kind ? KIND_TEXT[kind] : '',
                    dots > 0 ? `流量${dots}` : '',
                  ]
                    .filter(Boolean)
                    .join('，')
                  return (
                    <button
                      key={column}
                      type="button"
                      className="hd-cell"
                      data-date={date}
                      data-selected={
                        isNow && open && date === selected ? '' : undefined
                      }
                      data-period={
                        kind === 'recorded' || kind === 'predicted'
                          ? kind
                          : undefined
                      }
                      data-fertile={
                        kind === 'fertile' || kind === 'ovulation'
                          ? ''
                          : undefined
                      }
                      aria-current={date === today ? 'date' : undefined}
                      aria-expanded={isNow && open && date === selected}
                      aria-label={label}
                      onClick={
                        isNow ? () => onPick(date, weekIndex) : undefined
                      }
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
                              <path d={todayCircle(circleSeed, 0)} />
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
                      <span className="hd-cell__marks">
                        {kind === 'ovulation' ? (
                          <i data-ovulation="" />
                        ) : null}
                        {Array.from({ length: Math.max(0, dots) }, (_, i) => (
                          <i key={i} />
                        ))}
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
