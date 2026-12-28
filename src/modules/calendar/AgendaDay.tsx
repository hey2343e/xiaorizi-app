import { memo, useMemo } from 'react'
import { parseDateParts } from '../../../shared/logic/dateTime'
import { getHoliday } from '../../../shared/logic/holidays'
import type {
  HolidayInk,
  HolidayPen,
} from '../../../shared/schemas/effects'
import { Card } from '../../components/ui/Card'
import { Icon } from '../../components/ui/Icon'
import { highlight } from '../../design/assets/highlighter'
import type { StrikeKind } from '../../design/assets/strike'
import {
  CIRCLE_VIEW_BOX,
  todayCircle,
} from '../../design/assets/todayCircle'
import {
  agendaEntriesForDay,
  agendaMonthHeading,
} from './agenda'
import type { AgendaEntry } from './agenda'
import { agendaDayHeading } from './calendarText'
import { weekdayLabel } from './calendarPlainText'
import { AgendaRows, LateRows } from './ItemRow'
import type { CalendarItem } from './types'

const NO_ITEMS: readonly CalendarItem[] = []

interface RowActions {
  today: string
  clockDate: string
  clockTime: string
  strike: StrikeKind
  online: boolean
  /** 外观 → 列表样子：卡片 / 日期在左 */
  side?: boolean
  /** 今天的圈用第几个（和月视图共用日历页最外面的 which） */
  which?: number
  holidayPen?: HolidayPen
  holidayInk?: HolidayInk
  onToggle: (item: CalendarItem) => void
  onEdit?: (item: CalendarItem) => void
  onDelete?: (item: CalendarItem) => void
}

export interface AgendaDayProps extends RowActions {
  date: string
  /** 这一天的安排（已按日期过滤好） */
  ownItems: readonly CalendarItem[]
  /** 昨天一天的全部安排：只有今天用来看昨天跨半夜的那条 */
  yesterdayItems?: readonly CalendarItem[]
  nowTime: string
  /** 「日期在左」换月时中间那一行 */
  turnLabel?: string
}

/** 列表里的一天：日期标题 + 一张卡片。只有日期、内容或勾选变了才重画。 */
export const AgendaDay = memo(function AgendaDay({
  date,
  ownItems,
  yesterdayItems = NO_ITEMS,
  today,
  nowTime,
  clockDate,
  clockTime,
  strike,
  online,
  side = false,
  which = 0,
  holidayPen = 'wide',
  holidayInk = 'green',
  onToggle,
  onEdit,
  onDelete,
  turnLabel,
}: AgendaDayProps) {
  const heading = useMemo(() => agendaDayHeading(date, today), [date, today])
  const entries = useMemo(
    () =>
      agendaEntriesForDay({
        date,
        today,
        itemsOnDay: ownItems,
        yesterdayItems,
        nowTime,
      }),
    [date, today, ownItems, yesterdayItems, nowTime],
  )
  const parts = parseDateParts(date)
  const hl =
    side && getHoliday(date)
      ? highlight(
          { days: 1, seed: Number(date.replaceAll('-', '')) },
          holidayPen,
        )
      : null
  const rows = entries.length > 0 ? (
    <AgendaRows
      entries={entries}
      today={today}
      clockDate={clockDate}
      clockTime={clockTime}
      strike={strike}
      online={online}
      side={side}
      onToggle={onToggle}
      onEdit={onEdit}
      onDelete={onDelete}
    />
  ) : (
    <p className="hd-text-body hd-agenda__none">今天没有安排</p>
  )
  return (
    <>
      {turnLabel ? (
        <h2 className="hd-text-headline hd-num hd-agenda__month">
          {turnLabel}
        </h2>
      ) : null}
      <section
        className="hd-agenda__day"
        data-day={date}
        aria-label={heading.ariaLabel}
      >
        {side ? (
          <>
            <div
              className="hd-agenda__date"
              data-today={date === today || undefined}
            >
              {hl ? (
                <svg
                  className="hd-hl"
                  data-ink={holidayInk}
                  viewBox={hl.viewBox}
                  preserveAspectRatio="none"
                  aria-hidden="true"
                >
                  <path className="hd-hl__ink" d={hl.ink} />
                  <path className="hd-hl__again" d={hl.again} />
                </svg>
              ) : null}
              <b className="hd-num">
                {parts?.day ?? ''}
                {date === today ? (
                  <svg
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
              </b>
              <span>{weekdayLabel(date)}</span>
            </div>
            <div>
              {heading.near || heading.note ? (
                <p className="hd-text-sub hd-agenda__note">
                  {[heading.near, heading.note]
                    .filter(Boolean)
                    .join(' · ')}
                </p>
              ) : null}
              {rows}
            </div>
          </>
        ) : (
          <>
            <h2 className="hd-agenda__head">
              <b className="hd-text-headline hd-num">{heading.title}</b>
              <span className="hd-text-sub hd-num">{heading.subtitle}</span>
            </h2>
            <Card list>{rows}</Card>
          </>
        )}
      </section>
    </>
  )
})

export interface AgendaDayChunkData {
  key: string
  days: readonly {
    date: string
    ownItems: readonly CalendarItem[]
  }[]
}

export interface AgendaDayChunkProps extends RowActions {
  chunk: AgendaDayChunkData
  nowTime: string
  yesterdayItems: readonly CalendarItem[]
  /** 「日期在左」需要换月提示的日子 */
  monthStarts?: ReadonlySet<string>
}

/** 一小组日子：加长天数时一次只挂上一组，前面已经挂好的组不会重画。 */
export const AgendaDayChunk = memo(function AgendaDayChunk({
  chunk,
  today,
  nowTime,
  yesterdayItems,
  clockDate,
  clockTime,
  strike,
  online,
  side = false,
  which = 0,
  holidayPen = 'wide',
  holidayInk = 'green',
  monthStarts,
  onToggle,
  onEdit,
  onDelete,
}: AgendaDayChunkProps) {
  return (
    <>
      {chunk.days.map((day) => {
        const isToday = day.date === today
        return (
          <AgendaDay
            key={day.date}
            date={day.date}
            ownItems={day.ownItems}
            yesterdayItems={isToday ? yesterdayItems : NO_ITEMS}
            today={today}
            nowTime={isToday ? nowTime : ''}
            clockDate={isToday ? clockDate : day.date}
            clockTime={isToday ? clockTime : ''}
            strike={strike}
            online={online}
            side={side}
            which={which}
            holidayPen={holidayPen}
            holidayInk={holidayInk}
            turnLabel={
              side && monthStarts?.has(day.date)
                ? agendaMonthHeading(day.date, today)
                : undefined
            }
            onToggle={onToggle}
            onEdit={onEdit}
            onDelete={onDelete}
          />
        )
      })}
    </>
  )
})

export interface LateSectionProps extends RowActions {
  late: readonly AgendaEntry[]
  /** 「日期在左」时左边放 alert 图标，不写日期 */
  side?: boolean
  lateExpanded?: boolean
  onLateExpandedChange?: (expanded: boolean) => void
  /* 距今天 30 天内的截止都在以前；过期判断用不到具体钟点 */
  clockDate: string
  clockTime: string
}

/** 「以前没做完的」：超过 3 条先露 2 条，下面「还有 N 个」。 */
export const LateSection = memo(function LateSection({
  late,
  today,
  clockDate,
  clockTime,
  strike,
  online,
  side = false,
  lateExpanded,
  onLateExpandedChange,
  onToggle,
  onEdit,
  onDelete,
}: LateSectionProps) {
  if (side) {
    return (
      <section className="hd-agenda__day" aria-label="以前没做完的">
        <div className="hd-agenda__date">
          <Icon name="alert" />
        </div>
        <div>
          <p className="hd-text-sub hd-agenda__note">以前没做完的</p>
          <LateRows
            late={late}
            today={today}
            clockDate={clockDate}
            clockTime={clockTime}
            strike={strike}
            online={online}
            side
            expanded={lateExpanded}
            onExpandedChange={onLateExpandedChange}
            onToggle={onToggle}
            onEdit={onEdit}
            onDelete={onDelete}
          />
        </div>
      </section>
    )
  }
  return (
    <section className="hd-agenda__day" aria-label="以前没做完的">
      <h2 className="hd-agenda__head">
        <b className="hd-text-headline">以前没做完的</b>
      </h2>
      <Card list>
        <LateRows
          late={late}
          today={today}
          clockDate={clockDate}
          clockTime={clockTime}
          strike={strike}
          online={online}
          side={side}
          expanded={lateExpanded}
          onExpandedChange={onLateExpandedChange}
          onToggle={onToggle}
          onEdit={onEdit}
          onDelete={onDelete}
        />
      </Card>
    </section>
  )
})
