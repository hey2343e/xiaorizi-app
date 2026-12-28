/**
 * 周视图里的一页：上面一周日期，下面是全天的和截止的色条、按 0:00 到 24:00 的七列。
 * 点日期、「+2」、竖线都去那一天的日视图；点色块打开「改日程」（周视图里不能勾）。
 * 位置和高度由 CSS 按 --hd-hour 算，放大缩小不重新渲染。
 */
import { memo, useMemo } from 'react'
import type { CSSProperties, MouseEvent } from 'react'
import { parseDateParts } from '../../../shared/logic/dateTime'
import { Icon } from '../../components/ui/Icon'
import { columnSlotFromClick } from './TimePage'
import type { TimeSlot } from './TimePage'
import { WeekStrip } from './WeekStrip'
import {
  fromMinutes,
  entryWhen,
  weekLay,
  weekTopBars,
} from './timeline'
import type { TimelineEntry, WeekLaidEntry } from './timeline'
import type { CalendarItem } from './types'
import type { StrikeKind } from '../../design/assets/strike'
import type {
  HolidayInk,
  HolidayPen,
} from '../../../shared/schemas/effects'

export interface WeekPageProps {
  at: 'prev' | 'now' | 'next'
  /** 周一到周日，7 天 */
  days: readonly string[]
  entriesFor: (date: string) => readonly TimelineEntry[]
  today: string
  which?: number
  nowMin: number
  hour: number
  online: boolean
  pending: boolean
  failed: boolean
  strike: StrikeKind
  holidayPen?: HolidayPen
  holidayInk?: HolidayInk
  slot: TimeSlot | null
  onSeeDay: (date: string) => void
  onEdit?: (item: CalendarItem) => void
  onAdd?: (date: string, start: string) => void
  onSlot: (slot: TimeSlot | null) => void
}

interface WeekColumnProps {
  date: string
  col: number
  entries: readonly TimelineEntry[]
  today: string
  hour: number
  online: boolean
  canAdd: boolean
  slot: TimeSlot | null
  onSeeDay: (date: string) => void
  onEdit?: (item: CalendarItem) => void
  onAdd?: (date: string, start: string) => void
  onSlot: (slot: TimeSlot | null) => void
}

function groupLabel(date: string, group: readonly WeekLaidEntry[]): string {
  const parts = parseDateParts(date)
  const head = `${parts?.month ?? 0}月${parts?.day ?? 0}日`
  const items = group
    .map(
      (entry) =>
        `${entryWhen(entry)} ${entry.item.title}${
          entry.item.completed ? '，完成了' : ''
        }`,
    )
    .join('；')
  return `${head}，${group.length} 条挤在一起：${items}，看这一天`
}

const WeekColumn = memo(function WeekColumn({
  date,
  col,
  entries,
  today,
  hour,
  online,
  canAdd,
  slot,
  onSeeDay,
  onEdit,
  onAdd,
  onSlot,
}: WeekColumnProps) {
  const laid = useMemo(
    () => weekLay(entries.filter((entry) => !entry.top)),
    [entries],
  )
  const groups = useMemo(() => {
    const out: WeekLaidEntry[][] = []
    for (const entry of laid) {
      const last = out[out.length - 1]
      if (last && last[0]?.groupSeq === entry.groupSeq) last.push(entry)
      else out.push([entry])
    }
    return out
  }, [laid])
  const parts = parseDateParts(date)

  const tap = (event: MouseEvent<HTMLDivElement>): void => {
    const next = columnSlotFromClick(event, date, hour, canAdd, false)
    if (next) onSlot(next)
  }

  return (
    <div
      className="hd-col"
      data-date={date}
      data-today={date === today ? '' : undefined}
      style={{ '--hd-col': col } as CSSProperties}
      onClick={tap}
    >
      {groups.map((group) => {
        const first = group[0]
        if (!first) return null
        if (first.lines) {
          const from = first.group
          const to = Math.max(...group.map((entry) => entry.to))
          return (
            <button
              key={`g${from}`}
              type="button"
              className="hd-lines"
              data-date={date}
              style={
                {
                  '--hd-from': from,
                  '--hd-to': to,
                  '--hd-lanes': group.length,
                } as CSSProperties
              }
              aria-label={groupLabel(date, group)}
              onClick={() => onSeeDay(date)}
            >
              {group.map((entry, index) => (
                <i
                  key={`${entry.item.eventId}|${entry.item.originalDate}|${entry.part}|${index}`}
                  data-cat={entry.item.color}
                  data-done={entry.item.completed ? '' : undefined}
                  data-from={entry.from}
                  data-to={entry.to}
                  style={
                    {
                      '--hd-from': entry.from - from,
                      '--hd-to': entry.to - from,
                      '--hd-lane': entry.lane,
                    } as CSSProperties
                  }
                />
              ))}
            </button>
          )
        }
        return group.map((entry) => {
          const item = entry.item
          const done = item.completed
          const aria = [
            `${parts?.month ?? 0}月${parts?.day ?? 0}日`,
            entryWhen(entry),
            item.title,
            done ? '完成了' : '',
            online ? '点开修改' : '',
          ]
            .filter((value) => value !== '')
            .join('，')
          return (
            <button
              key={`${item.eventId}|${item.originalDate}|${entry.part}`}
              type="button"
              className="hd-block"
              data-cat={item.color}
              data-kind={item.kind}
              data-part={entry.part}
              data-done={done ? '' : undefined}
              data-from={entry.from}
              data-to={entry.to}
              style={
                {
                  '--hd-from': entry.from,
                  '--hd-to': entry.to,
                  '--hd-lane': entry.lane,
                  '--hd-lanes': entry.lanes,
                } as CSSProperties
              }
              aria-label={aria}
              onClick={() => {
                if (online) onEdit?.(item)
              }}
            >
              <span>{item.title}</span>
            </button>
          )
        })
      })}
      {slot?.date === date ? (
        <button
          key={slot.from}
          type="button"
          className="hd-slot"
          data-beside={slot.beside ? '' : undefined}
          ref={(element) => {
            element?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
          }}
          style={
            {
              '--hd-from': slot.from,
              '--hd-x': `${slot.x}px`,
            } as CSSProperties
          }
          aria-label={`添加 ${fromMinutes(slot.from)} 的日程`}
          onClick={() => {
            onSlot(null)
            onAdd?.(date, fromMinutes(slot.from))
          }}
        >
          <Icon name="plus" />
        </button>
      ) : null}
      <i className="hd-now__line" aria-hidden="true" />
      {date === today ? <i className="hd-now__dot" aria-hidden="true" /> : null}
    </div>
  )
})

/** 周视图的一页。 */
export const WeekPage = memo(function WeekPage({
  at,
  days,
  entriesFor,
  today,
  which = 0,
  nowMin,
  hour,
  online,
  pending,
  failed,
  holidayPen = 'wide',
  holidayInk = 'green',
  slot,
  onSeeDay,
  onEdit,
  onAdd,
  onSlot,
}: WeekPageProps) {
  const columns = useMemo(
    () => days.map((date) => ({ date, entries: entriesFor(date) })),
    [days, entriesFor],
  )
  const hasNow = days.includes(today)
  const total = columns.reduce((sum, column) => sum + column.entries.length, 0)
  const none = !pending && !failed && total === 0
  const anyTops = columns.some((column) =>
    column.entries.some((entry) => entry.top),
  )
  const canAdd = online && onAdd !== undefined

  return (
    <div
      className="hd-page"
      data-at={at}
      inert={at !== 'now'}
      aria-hidden={at !== 'now' || undefined}
    >
      <WeekStrip
        days={days}
        selected=""
        today={today}
        which={which}
        holidayPen={holidayPen}
        holidayInk={holidayInk}
        onPick={onSeeDay}
        countOf={(date) => entriesFor(date).length}
      />
      <div className="hd-fold">
        {anyTops ? (
          <div className="hd-tops" data-week="">
            {columns.map(({ date, entries }) => {
              const parts = parseDateParts(date)
              const tops = entries.filter((entry) => entry.top)
              const display = weekTopBars(tops.length)
              if (tops.length === 0) return <span key={date} />
              const label = [
                `${parts?.month ?? 0}月${parts?.day ?? 0}日`,
                ...tops.map(
                  (entry) =>
                    `${entry.item.title}${
                      entry.item.allDay ? '，全天' : '，截止'
                    }`,
                ),
                '看这一天',
              ].join('，')
              return (
                <button
                  key={date}
                  type="button"
                  data-date={date}
                  aria-label={label}
                  onClick={() => onSeeDay(date)}
                >
                  {tops.slice(0, display.shown).map((entry) => (
                    <span
                      key={`${entry.item.eventId}|${entry.item.originalDate}|${entry.item.kind}`}
                      className="hd-bar"
                      data-cat={entry.item.color}
                      data-done={entry.item.completed ? '' : undefined}
                    >
                      {entry.item.kind === 'deadline' &&
                      !entry.item.completed ? (
                        <Icon name="alert" />
                      ) : null}
                      {entry.item.title}
                    </span>
                  ))}
                  {display.more > 0 ? (
                    <span
                      className="hd-cell__more"
                      data-n={display.more}
                    >
                      +{display.more}
                    </span>
                  ) : null}
                </button>
              )
            })}
          </div>
        ) : (
          <div className="hd-tops">
            {none ? (
              <p className="hd-text-sub">
                {online
                  ? '这一周还没有安排，点一下空白的地方就能加'
                  : '这一周还没有安排'}
              </p>
            ) : null}
          </div>
        )}
      </div>
      <div className="hd-frame">
        <hr className="hd-divider" />
        {anyTops ? (
          <button type="button" className="hd-grip">
            <i />
            <span />
          </button>
        ) : null}
        <div
          className="hd-scroll"
          tabIndex={0}
          role="group"
          aria-label="按钟点看"
        >
          <div className="hd-hours">
            {Array.from({ length: 25 }, (_, hourNumber) => (
              <span
                key={hourNumber}
                className="hd-hour"
                aria-hidden="true"
                data-near-now={
                  Math.abs(hourNumber * 60 - nowMin) < (13 * 60) / hour
                    ? ''
                    : undefined
                }
                style={{ '--hd-h': hourNumber } as CSSProperties}
              >
                {hourNumber}:00
              </span>
            ))}
            <div
              className="hd-cols"
              data-now={hasNow ? '' : 'away'}
              style={
                {
                  '--hd-now': nowMin,
                  '--hd-days': days.length,
                } as CSSProperties
              }
            >
              {columns.map(({ date, entries }, col) => (
                <WeekColumn
                  key={date}
                  date={date}
                  col={col}
                  entries={entries}
                  today={today}
                  hour={hour}
                  online={online}
                  canAdd={canAdd}
                  slot={
                    at === 'now' && slot?.date === date ? slot : null
                  }
                  onSeeDay={onSeeDay}
                  onEdit={onEdit}
                  onAdd={onAdd}
                  onSlot={onSlot}
                />
              ))}
            </div>
            <div
              className="hd-now"
              data-away={hasNow ? undefined : ''}
              style={{ '--hd-from': nowMin } as CSSProperties}
            >
              <b
                aria-label={
                  hasNow ? `现在 ${fromMinutes(nowMin)}` : undefined
                }
              >
                {fromMinutes(nowMin).replace(/^0/, '')}
              </b>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
})
