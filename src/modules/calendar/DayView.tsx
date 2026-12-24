import { useLayoutEffect, useRef, useState } from 'react'
import type { CSSProperties } from 'react'
import { parseDateParts } from '../../../shared/logic/dateTime'
import { Button } from '../../components/ui/Button'
import { Checkbox } from '../../components/ui/Checkbox'
import { Icon } from '../../components/ui/Icon'
import { ListRow } from '../../components/ui/List'
import { SwipeRow } from '../../components/ui/SwipeRow'
import type { StrikeKind } from '../../design/assets/strike'
import {
  buildDayNote,
  formatItemTime,
  isNextDayItem,
  isOverdueDeadline,
  weekdayLabel,
} from './calendarText'
import type { DeadlineClock } from './calendarText'
import { itemKey } from './calendarMath'
import type { CalendarItem } from './types'

export interface DayViewProps {
  date: string
  /** 月历没点开时不画当天的安排行，点开的那一刻再画。 */
  open: boolean
  items: readonly CalendarItem[]
  today: string
  clock: DeadlineClock
  online: boolean
  strike: StrikeKind
  onToggle: (item: CalendarItem) => void
  onEdit?: (item: CalendarItem) => void
  onDelete?: (item: CalendarItem) => void
  onAdd?: (date: string) => void
}

/** 点开一天以后展开的当天安排卡片。 */
export function DayView({
  date,
  open,
  items,
  today,
  clock,
  online,
  strike,
  onToggle,
  onEdit,
  onDelete,
  onAdd,
}: DayViewProps) {
  const parts = parseDateParts(date)
  const month = parts?.month ?? 1
  const day = parts?.day ?? 1
  const canEdit = online && onEdit !== undefined
  const canSwipe = online && onDelete !== undefined
  const canAdd = online && onAdd !== undefined
  const sectionRef = useRef<HTMLElement>(null)
  const [listMounted, setListMounted] = useState(open)

  useLayoutEffect(() => {
    if (open) {
      setListMounted(true)
      return
    }
    const root = sectionRef.current?.closest('.hd-days')
    if (!root || !root.hasAttribute('data-shown')) {
      setListMounted(false)
      return
    }
    const check = (): void => {
      if (!root.hasAttribute('data-shown')) setListMounted(false)
    }
    const observer = new MutationObserver(check)
    observer.observe(root, {
      attributes: true,
      attributeFilter: ['data-shown'],
    })
    return () => observer.disconnect()
  }, [open])

  const renderRow = (item: CalendarItem) => {
    const overdue = isOverdueDeadline(item, clock)
    const nextDay = isNextDayItem(item)
    const time = formatItemTime(item)
    const tag = overdue ? (
      <span className="inline-flex items-center gap-1">
        <Icon name="alert" className="size-4" />
        过期了
      </span>
    ) : item.kind === 'deadline' ? (
      '截止'
    ) : (
      '日程'
    )
    return (
      <ListRow
        dot
        type={item.kind}
        done={item.completed}
        strikeKind={strike}
        title={item.title}
        subtitle={
          nextDay && item.endTime !== null
            ? `到第二天 ${item.endTime}`
            : undefined
        }
        time={
          time.second !== undefined ? (
            <>
              {time.first}
              <br />
              {time.second}
            </>
          ) : (
            time.first
          )
        }
        tag={tag}
        aria-label={canEdit ? `${item.title}，点开修改` : undefined}
        onClick={canEdit ? () => onEdit(item) : undefined}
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
  }

  return (
    <section
      ref={sectionRef}
      className="hd-card hd-dayview"
      aria-label={`${month}月${day}日的安排`}
    >
      <div className="hd-dayview__head">
        <div>
          <b className="hd-text-headline hd-num">
            {month}月{day}日 {weekdayLabel(date)}
          </b>
          <span className="hd-text-sub hd-num">
            {buildDayNote(date, today)}
          </span>
        </div>
      </div>
      <div className="hd-dayview__list" key={date}>
        {!listMounted ? null : items.map((item, index) => {
          const row = renderRow(item)
          return (
            <div
              key={itemKey(item)}
              style={{ '--hd-n': index } as CSSProperties}
            >
              {index > 0 ? <hr className="hd-divider" /> : null}
              {canSwipe ? (
                <SwipeRow
                  title={item.title}
                  onEdit={canEdit ? () => onEdit?.(item) : undefined}
                  onDelete={() => onDelete?.(item)}
                >
                  {row}
                </SwipeRow>
              ) : (
                row
              )}
            </div>
          )
        })}
        {!listMounted ? null : items.length > 0 ? (
          <div style={{ '--hd-n': items.length } as CSSProperties}>
            <hr className="hd-divider" />
            {canAdd && onAdd ? (
              <Button
                variant="text"
                className="-ml-3"
                onClick={() => onAdd(date)}
              >
                ＋ 添加日程
              </Button>
            ) : null}
          </div>
        ) : (
          <div className="flex flex-col items-center gap-3 pt-8">
            <p className="hd-text-body">这一天还没有安排</p>
            {canAdd && onAdd ? (
              <Button variant="secondary" onClick={() => onAdd(date)}>
                添加日程
              </Button>
            ) : null}
          </div>
        )}
      </div>
    </section>
  )
}
