/**
 * 日视图里的一页：最上面是全天的和截止的，下面按 0:00 到 24:00 画。
 * 安排的高度和位置由 CSS 按 --hd-hour 算；只有并排和离现在太近的钟点跟着停稳后的档位走。
 */
import { memo, useLayoutEffect, useMemo, useRef } from 'react'
import type { CSSProperties, MouseEvent } from 'react'
import { Checkbox } from '../../components/ui/Checkbox'
import { Icon } from '../../components/ui/Icon'
import { attachStrike } from '../../design/assets/strike'
import type { StrikeKind } from '../../design/assets/strike'
import { fromMinutes } from './timeline'
import {
  entryWhen,
  howLong,
  isLateDeadline,
  lay,
  minutesBetween,
} from './timeline'
import type { LaidEntry, TimelineEntry } from './timeline'
import type { CalendarItem } from './types'
import type { CategoryDto } from './calendarApi'
import { buildBlockDetail, categoryNameFor } from './calendarText'

export interface TimeSlot {
  date: string
  from: number
  x: number
  beside: boolean
}

export interface TimePageProps {
  at: 'prev' | 'now' | 'next'
  date: string
  entries: readonly TimelineEntry[]
  today: string
  /** 现在第几分钟；别的日子也写真的分钟 */
  nowMin: number
  /** 停稳后的钟点高度 */
  hour: number
  online: boolean
  /** 这一天要的数据还没取到（没取到时不能写「还没有安排」） */
  pending: boolean
  /** 没取到过：和月视图一样显示提示条，不写空状态 */
  failed: boolean
  strike: StrikeKind
  /** 分类列表：色块第三行写分类名 */
  categories?: readonly CategoryDto[]
  slot: TimeSlot | null
  onEdit?: (item: CalendarItem) => void
  onToggle: (item: CalendarItem) => void
  onAdd?: (date: string, start: string) => void
  onSlot: (slot: TimeSlot | null) => void
}

/**
 * 点在某一列空白的地方：按半个钟头取整（最晚 23:30），算冒出来的框从哪来。
 * 日视图和周视图共用；点在安排右边时，日视图把框放进空列（周视图不放旁边）。
 */
export function columnSlotFromClick(
  event: MouseEvent<HTMLDivElement>,
  date: string,
  hour: number,
  canAdd: boolean,
  allowBeside: boolean,
): TimeSlot | null {
  if (event.target !== event.currentTarget || !canAdd) return null
  const column = event.currentTarget
  const rect = column.getBoundingClientRect()
  const y = event.clientY - rect.top
  const from = Math.max(
    0,
    Math.min(1410, Math.floor((y / hour) * 2) * 30),
  )
  const x = event.clientX - rect.left
  const minute = (y / hour) * 60
  const right = allowBeside
    ? Math.max(
        0,
        ...[...column.querySelectorAll<HTMLElement>('.hd-block')]
          .filter(
            (block) =>
              Number(block.dataset.from) <= minute &&
              minute < Number(block.dataset.to) &&
              block.offsetLeft < x,
          )
          .map((block) => block.offsetLeft + block.offsetWidth + 3),
      )
    : 0
  const scrollBox = column.parentElement
  return {
    date,
    from,
    x: right || (scrollBox?.scrollLeft ?? 0),
    beside: right > 0,
  }
}

function Block({
  entry,
  today,
  nowMin,
  online,
  strike,
  categories,
  style,
  onEdit,
  onToggle,
}: {
  entry: TimelineEntry | LaidEntry
  today: string
  nowMin: number
  online: boolean
  strike: StrikeKind
  categories?: readonly CategoryDto[]
  style?: CSSProperties
  onEdit?: (item: CalendarItem) => void
  onToggle: (item: CalendarItem) => void
}) {
  const titleRef = useRef<HTMLSpanElement>(null)
  const { item, at, part } = entry
  const done = item.completed
  const dead = item.kind === 'deadline'
  const late = isLateDeadline(entry, today, nowMin)
  const canEdit = online && onEdit !== undefined
  useLayoutEffect(() => attachStrike(titleRef.current!, strike), [strike])
  const when = entryWhen(entry)
  const long =
    part === 'whole' && !dead && !item.allDay && item.startTime && item.endTime
      ? howLong(minutesBetween(item.startTime, item.endTime))
      : ''
  const categoryName = categoryNameFor(
    categories ?? [],
    item.categoryId,
  )
  const detail = buildBlockDetail(categoryName, item.note ?? '')
  const aria = [
    item.title,
    when || '全天',
    long,
    detail,
    late ? '过期了' : done ? '完成了' : '',
    canEdit ? '点开修改' : '',
  ]
    .filter((value) => value !== '')
    .join('，')
  return (
    <div
      className="hd-block"
      data-cat={item.color}
      data-kind={item.kind}
      data-part={part}
      data-done={done ? '' : undefined}
      data-from={entry.top ? undefined : entry.from}
      data-to={entry.top ? undefined : entry.to}
      style={style}
    >
      <button
        type="button"
        className="hd-block__main"
        aria-label={aria}
        onClick={() => {
          if (canEdit) onEdit?.(item)
        }}
      >
        <span className="hd-block__title">
          <span ref={titleRef}>{item.title}</span>
        </span>
        {late ? (
          <span className="hd-block__sub">
            <Icon name="alert" />
            过期了
          </span>
        ) : dead ? (
          <span className="hd-block__sub">
            <Icon name="alert" />
            {at === today ? '今天截止' : '截止'}
          </span>
        ) : item.allDay ? null : (
          <span className="hd-block__sub">
            <span>{when}</span>
            {long ? (
              <span className="hd-block__note hd-block__long">
                {' '}
                · {long}
              </span>
            ) : null}
          </span>
        )}
        {!entry.top && detail ? (
          <span className="hd-block__sub hd-block__note">
            <span>{detail}</span>
          </span>
        ) : null}
      </button>
      <Checkbox
        aria-label={`完成：${item.title}`}
        checked={done}
        disabled={!online}
        onCheckedChange={() => {
          if (!online) return
          onToggle(item)
        }}
      />
    </div>
  )
}

function DayTops({
  list,
  none,
  online,
  today,
  nowMin,
  strike,
  categories,
  onEdit,
  onToggle,
}: {
  list: readonly TimelineEntry[]
  none: boolean
  online: boolean
  today: string
  nowMin: number
  strike: StrikeKind
  categories?: readonly CategoryDto[]
  onEdit?: (item: CalendarItem) => void
  onToggle: (item: CalendarItem) => void
}) {
  if (list.length === 0 && !none) return <div className="hd-tops" />
  return (
    <div className="hd-tops">
      {none ? (
        <p className="hd-text-sub">
          {online
            ? '这一天还没有安排，点一下空白的地方就能加'
            : '这一天还没有安排'}
        </p>
      ) : null}
      {list.map((entry) => (
        <div
          key={`${entry.item.eventId}|${entry.item.originalDate}|${entry.item.kind}|${entry.at}`}
          className="hd-top"
        >
          <span className="hd-tops__label">
            {entry.item.allDay
              ? '全天'
              : (entry.item.startTime ?? '')}
          </span>
          <Block
            entry={entry}
            today={today}
            nowMin={nowMin}
            online={online}
            strike={strike}
            categories={categories}
            onEdit={onEdit}
            onToggle={onToggle}
          />
        </div>
      ))}
    </div>
  )
}

const TimePageBody = memo(function TimePageBody({
  date,
  entries,
  today,
  nowMin,
  hour,
  online,
  pending,
  failed,
  strike,
  categories,
  slot,
  onEdit,
  onToggle,
  onAdd,
  onSlot,
}: Omit<TimePageProps, 'at'>) {
  const has = date === today
  const tops = useMemo(
    () => entries.filter((entry) => entry.top),
    [entries],
  )
  const timed = useMemo(
    () => entries.filter((entry) => !entry.top),
    [entries],
  )
  const rem =
    typeof window === 'undefined'
      ? 16
      : Number.parseFloat(
          getComputedStyle(document.documentElement).fontSize,
        ) || 16
  const least = ((1.625 * rem) / hour) * 60
  const laid = lay(timed, least)
  const lanes = Math.max(1, ...laid.map((entry) => entry.lanes))
  const none = !pending && !failed && entries.length === 0

  const tap = (event: MouseEvent<HTMLDivElement>): void => {
    const next = columnSlotFromClick(
      event,
      date,
      hour,
      online && onAdd !== undefined,
      true,
    )
    if (next) onSlot(next)
  }

  return (
    <>
      <div className="hd-fold">
        <DayTops
          key={date}
          list={tops}
          none={none}
          online={online}
          today={today}
          nowMin={nowMin}
          strike={strike}
          categories={categories}
          onEdit={onEdit}
          onToggle={onToggle}
        />
      </div>
      <div className="hd-frame">
        <hr className="hd-divider" />
        {tops.length > 0 ? (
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
              data-now={has ? '' : 'away'}
              data-busy={timed.length > 0 ? '' : undefined}
              style={
                {
                  '--hd-now': nowMin,
                  '--hd-days': 1,
                  '--hd-lanes': lanes,
                } as CSSProperties
              }
            >
              <div
                className="hd-col"
                data-today={has ? '' : undefined}
                style={{ '--hd-col': 0 } as CSSProperties}
                onClick={tap}
              >
                {laid.map((entry) => (
                  <Block
                    key={`${entry.item.eventId}|${entry.item.originalDate}|${entry.part}`}
                    entry={entry}
                    today={today}
                    nowMin={nowMin}
                    online={online}
                    strike={strike}
                    categories={categories}
                    style={
                      {
                        '--hd-from': entry.from,
                        '--hd-to': entry.to,
                        '--hd-lane': entry.lane,
                        '--hd-lanes': entry.lanes,
                      } as CSSProperties
                    }
                    onEdit={onEdit}
                    onToggle={onToggle}
                  />
                ))}
                {slot && slot.date === date ? (
                  <button
                    key={slot.from}
                    type="button"
                    className="hd-slot"
                    data-beside={slot.beside ? '' : undefined}
                    ref={(element) => {
                      element?.scrollIntoView({
                        block: 'nearest',
                        inline: 'nearest',
                      })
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
                    <Icon name="plus" /> {fromMinutes(slot.from)}
                  </button>
                ) : null}
                <i className="hd-now__line" aria-hidden="true" />
                {has ? <i className="hd-now__dot" aria-hidden="true" /> : null}
              </div>
            </div>
            <div
              className="hd-now"
              data-away={has ? undefined : ''}
              style={{ '--hd-from': nowMin } as CSSProperties}
            >
              <b
                aria-label={
                  has ? `现在 ${fromMinutes(nowMin)}` : undefined
                }
              >
                {fromMinutes(nowMin).replace(/^0/, '')}
              </b>
            </div>
          </div>
        </div>
      </div>
    </>
  )
})

export const TimePage = memo(function TimePage(props: TimePageProps) {
  const { at, ...body } = props
  return (
    <div
      className="hd-page"
      data-at={at}
      inert={at !== 'now'}
      aria-hidden={at !== 'now' || undefined}
    >
      <TimePageBody {...body} />
    </div>
  )
})
