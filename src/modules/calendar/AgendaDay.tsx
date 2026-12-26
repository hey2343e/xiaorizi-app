import { Fragment, memo, useMemo, useState } from 'react'
import { Button } from '../../components/ui/Button'
import { Card } from '../../components/ui/Card'
import type { StrikeKind } from '../../design/assets/strike'
import { agendaDayHeading, agendaEntriesForDay, agendaEntryKey } from './agenda'
import type { AgendaEntry } from './agenda'
import { ItemRow } from './ItemRow'
import type { CalendarItem } from './types'

const NO_ITEMS: readonly CalendarItem[] = []

interface RowActions {
  today: string
  clockDate: string
  clockTime: string
  strike: StrikeKind
  online: boolean
  onToggle: (item: CalendarItem) => void
  onEdit?: (item: CalendarItem) => void
  onDelete?: (item: CalendarItem) => void
}

export function AgendaRows({
  entries,
  late = false,
  ...actions
}: RowActions & { entries: readonly AgendaEntry[]; late?: boolean }) {
  return (
    <>
      {entries.map((entry, index) => (
        <Fragment key={agendaEntryKey(entry)}>
          {index > 0 ? <hr className="hd-divider" /> : null}
          <ItemRow
            item={entry.item}
            agenda
            tail={entry.tail}
            late={late}
            today={actions.today}
            clockDate={actions.clockDate}
            clockTime={actions.clockTime}
            strike={actions.strike}
            online={actions.online}
            onToggle={actions.onToggle}
            onEdit={actions.onEdit}
            onDelete={actions.onDelete}
          />
        </Fragment>
      ))}
    </>
  )
}

export interface AgendaDayProps extends RowActions {
  date: string
  /** 这一天的安排（已按日期过滤好） */
  ownItems: readonly CalendarItem[]
  /** 昨天一天的全部安排：只有今天用来看昨天跨半夜的那条 */
  yesterdayItems?: readonly CalendarItem[]
  nowTime: string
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
  onToggle,
  onEdit,
  onDelete,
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
  return (
    <section
      className="hd-agenda__day"
      data-day={date}
      aria-label={heading.ariaLabel}
    >
      <h2 className="hd-agenda__head">
        <b className="hd-text-headline hd-num">{heading.title}</b>
        <span className="hd-text-sub hd-num">{heading.subtitle}</span>
      </h2>
      <Card list>
        {entries.length > 0 ? (
          <AgendaRows
            entries={entries}
            today={today}
            clockDate={clockDate}
            clockTime={clockTime}
            strike={strike}
            online={online}
            onToggle={onToggle}
            onEdit={onEdit}
            onDelete={onDelete}
          />
        ) : (
          <p className="hd-text-body hd-agenda__none">今天没有安排</p>
        )}
      </Card>
    </section>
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
  /* 距今天 30 天内的截止都在以前；过期判断用不到具体钟点 */
  clockDate: string
  clockTime: string
}

/** 「以前没做完的」的行和展开按钮：列表视图和今天页共用。 */
export const LateRows = memo(function LateRows({
  late,
  today,
  clockDate,
  clockTime,
  strike,
  online,
  onToggle,
  onEdit,
  onDelete,
}: LateSectionProps) {
  const [all, setAll] = useState(false)
  const many = late.length > 3
  const shown = many && !all ? late.slice(0, 2) : late
  return (
    <>
      <AgendaRows
        entries={shown}
        late
        today={today}
        clockDate={clockDate}
        clockTime={clockTime}
        strike={strike}
        online={online}
        onToggle={onToggle}
        onEdit={onEdit}
        onDelete={onDelete}
      />
      {many ? (
        <>
          <hr className="hd-divider" />
          <Button
            variant="text"
            className="-ml-3"
            aria-expanded={all}
            onClick={() => setAll((value) => !value)}
          >
            {all ? '收起' : `还有 ${late.length - 2} 个`}
          </Button>
        </>
      ) : null}
    </>
  )
})

/** 「以前没做完的」：超过 3 条先露 2 条，下面「还有 N 个」。 */
export const LateSection = memo(function LateSection({
  late,
  today,
  clockDate,
  clockTime,
  strike,
  online,
  onToggle,
  onEdit,
  onDelete,
}: LateSectionProps) {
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
          onToggle={onToggle}
          onEdit={onEdit}
          onDelete={onDelete}
        />
      </Card>
    </section>
  )
})
