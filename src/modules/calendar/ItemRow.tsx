import { memo } from 'react'
import { Checkbox } from '../../components/ui/Checkbox'
import { Icon } from '../../components/ui/Icon'
import { ListRow } from '../../components/ui/List'
import { SwipeRow } from '../../components/ui/SwipeRow'
import type { StrikeKind } from '../../design/assets/strike'
import {
  formatItemTime,
  isNextDayItem,
  isOverdueDeadline,
} from './calendarText'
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
  /** 以前没做完的：左侧不写时间，标题下面写哪天的几点 */
  late?: boolean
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

  const tag = overdue ? (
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

  const subtitle = late
    ? `${shortDate(item.date)} ${lateTime}`
    : tail && item.endTime !== null
      ? `到今天 ${item.endTime}`
      : nextDay && item.endTime !== null
        ? `到第二天 ${item.endTime}`
        : undefined

  const timeNode = late ? undefined : tail ? (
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
