import { Fragment, memo, useState } from 'react'
import { Button } from '../../components/ui/Button'
import { Checkbox } from '../../components/ui/Checkbox'
import { Icon } from '../../components/ui/Icon'
import { ListRow } from '../../components/ui/List'
import { SwipeRow } from '../../components/ui/SwipeRow'
import type { StrikeKind } from '../../design/assets/strike'
import {
  formatItemTime,
  isNextDayItem,
  isOverdueDeadline,
} from './calendarPlainText'
import {
  agendaEntryKey,
  agendaSideTimeText,
  upcomingDailyTimeLabel,
} from './agenda'
import type { AgendaEntry } from './agenda'
import type { CalendarItem } from './types'

export interface ItemRowProps {
  item: CalendarItem
  /** 今天的日期，用来决定列表里写不写「今天截止」 */
  today: string
  /** 当前北京时间（日期 + 钟点），用来判断截止过没过 */
  clockDate: string
  clockTime: string
  strike: StrikeKind
  online: boolean
  /** 列表里的一天（不是点开一天的卡片） */
  agenda?: boolean
  /** 昨天开始、过了半夜还没结束的那一条 */
  tail?: boolean
  /** 今天页排在今天后面的「每天提醒」截止：左边写「N 天后」，标题下面写日期和钟点 */
  upcoming?: boolean
  /** 以前没做完的：左侧不写时间，标题下面写哪天的几点 */
  late?: boolean
  /** 「日期在左」：时间写在标题下面，左边不再单独一列时间 */
  side?: boolean
  onToggle: (item: CalendarItem) => void
  onEdit?: (item: CalendarItem) => void
  onDelete?: (item: CalendarItem) => void
}

function shortDate(date: string): string {
  const [year, month, day] = date.split('-').map(Number)
  if (!year || !month || !day) return date
  return `${month}月${day}日`
}

/** 一条安排：点开一天和列表视图共用，文字、读屏、勾选、左滑都一样。 */
export const ItemRow = memo(function ItemRow({
  item,
  today,
  clockDate,
  clockTime,
  strike,
  online,
  agenda = false,
  tail = false,
  late = false,
  upcoming = false,
  side = false,
  onToggle,
  onEdit,
  onDelete,
}: ItemRowProps) {
  const canEdit = online && onEdit !== undefined
  const canSwipe = online && onDelete !== undefined
  const edit = canEdit && onEdit ? () => onEdit(item) : undefined
  const remove = canSwipe && onDelete ? () => onDelete(item) : undefined
  const overdue = isOverdueDeadline(item, { date: clockDate, time: clockTime })
  const nextDay = isNextDayItem(item)
  const time = formatItemTime(item)
  const lateTime = item.allDay
    ? '23:59'
    : (item.startTime ?? '23:59')

  const upcomingTime = upcoming
    ? upcomingDailyTimeLabel(item.date, today)
    : null
  const tag = upcoming ? (
    '截止'
  ) : overdue ? (
    <span className="inline-flex items-center gap-1">
      <Icon name="alert" className="size-4" />
      过期了
    </span>
  ) : item.kind === 'deadline' ? (
    agenda && !late && item.date === today ? (
      '今天截止'
    ) : (
      '截止'
    )
  ) : (
    '日程'
  )

  const subtitle = upcoming
    ? `${shortDate(item.date)} ${item.startTime ?? '23:59'}`
    : side
      ? agendaSideTimeText(item, { late, tail })
      : late
      ? `${shortDate(item.date)} ${lateTime}`
      : tail && item.endTime !== null
        ? `到今天 ${item.endTime}`
        : nextDay && item.endTime !== null
          ? `到第二天 ${item.endTime}`
          : undefined

  const timeNode = side || late ? undefined : upcoming ? (
    upcomingTime
  ) : tail ? (
    <>
      昨天
      <br />
      {item.startTime}
    </>
  ) : time.second !== undefined ? (
    <>
      {time.first}
      <br />
      {time.second}
    </>
  ) : (
    time.first
  )

  const row = (
    <ListRow
      dot
      type={item.kind}
      done={item.completed}
      strikeKind={strike}
      title={item.title}
      subtitle={subtitle}
      time={timeNode}
      tag={tag}
      aria-label={canEdit ? `${item.title}，点开修改` : undefined}
      onClick={edit}
      control={
        <Checkbox
          aria-label={`完成：${item.title}`}
          disabled={!online}
          checked={item.completed}
          onCheckedChange={() => {
            if (!online) return
            onToggle(item)
          }}
        />
      }
    />
  )

  if (!canSwipe) return row
  return (
    <SwipeRow
      title={item.title}
      onEdit={edit}
      onDelete={remove}
    >
      {row}
    </SwipeRow>
  )
})


interface RowActions {
  today: string
  clockDate: string
  clockTime: string
  strike: StrikeKind
  online: boolean
  side?: boolean
  onToggle: (item: CalendarItem) => void
  onEdit?: (item: CalendarItem) => void
  onDelete?: (item: CalendarItem) => void
}

/** 一组安排行：列表视图和今天页共用。 */
export function AgendaRows({
  entries,
  late = false,
  side = false,
  ...actions
}: RowActions & { entries: readonly AgendaEntry[]; late?: boolean; side?: boolean }) {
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
            upcoming={entry.upcoming}
            side={side}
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

export interface LateRowsProps extends RowActions {
  late: readonly AgendaEntry[]
  /** 受控时由外面记住「还有 N 个」展开没有（从外观回到列表不收起） */
  expanded?: boolean
  onExpandedChange?: (expanded: boolean) => void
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
  side = false,
  expanded,
  onExpandedChange,
  onToggle,
  onEdit,
  onDelete,
}: LateRowsProps) {
  const [localAll, setLocalAll] = useState(false)
  const all = expanded ?? localAll
  const many = late.length > 3
  const shown = many && !all ? late.slice(0, 2) : late
  const toggleAll = (): void => {
    const next = !all
    if (expanded === undefined) setLocalAll(next)
    onExpandedChange?.(next)
  }
  return (
    <>
      <AgendaRows
        entries={shown}
        late
        side={side}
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
            onClick={toggleAll}
          >
            {all ? '收起' : `还有 ${late.length - 2} 个`}
          </Button>
        </>
      ) : null}
    </>
  )
})
