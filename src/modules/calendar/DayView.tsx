import { useLayoutEffect, useRef, useState } from 'react'
import type { CSSProperties } from 'react'
import { parseDateParts } from '../../../shared/logic/dateTime'
import { Button } from '../../components/ui/Button'
import type { StrikeKind } from '../../design/assets/strike'
import { buildDayNote } from './calendarText'
import { weekdayLabel } from './calendarPlainText'
import type { DeadlineClock } from './calendarPlainText'
import { dragEventKey, itemKey } from './calendarMath'
import { ItemRow } from './ItemRow'
import type { CalendarItem, DragGhost, PlacedMark } from './types'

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
  drag?: DragGhost | null
  placed?: PlacedMark | null
}

function compareItems(a: CalendarItem, b: CalendarItem): number {
  if (a.allDay !== b.allDay) return a.allDay ? -1 : 1
  const at = a.allDay ? '' : (a.startTime ?? '')
  const bt = b.allDay ? '' : (b.startTime ?? '')
  if (at !== bt) return at < bt ? -1 : 1
  if (a.title !== b.title) return a.title < b.title ? -1 : 1
  if (a.eventId !== b.eventId) return a.eventId < b.eventId ? -1 : 1
  if (a.originalDate !== b.originalDate) {
    return a.originalDate < b.originalDate ? -1 : 1
  }
  return 0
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
  drag = null,
  placed = null,
}: DayViewProps) {
  const parts = parseDateParts(date)
  const month = parts?.month ?? 1
  const day = parts?.day ?? 1
  const sectionRef = useRef<HTMLElement>(null)
  const [listMounted, setListMounted] = useState(open)
  const ghost: CalendarItem | null =
    drag && drag.shown && drag.from !== date
      ? { ...drag.item, date }
      : null
  const ordered =
    ghost === null
      ? items.map((item) => ({ item, ghost: false }))
      : [...items.map((item) => ({ item, ghost: false })), { item: ghost, ghost: true }].sort(
          (a, b) => compareItems(a.item, b.item),
        )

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


  return (
    <section
      ref={sectionRef}
      className="hd-card hd-dayview"
      data-date={date}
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
        {!listMounted
          ? null
          : ordered.map((entry, index) => {
              const { item, ghost: isGhostEntry } = entry
              const mine =
                drag !== null &&
                drag.from === date &&
                item.eventId === drag.eventId &&
                item.originalDate === drag.occurrenceDate
              const showGhost = isGhostEntry || (mine && drag?.shown === true)
              const showLifted = mine && !showGhost
              const showPlaced =
                !isGhostEntry &&
                placed !== null &&
                placed !== undefined &&
                item.eventId === placed.eventId &&
                item.originalDate === placed.originalDate &&
                item.date === placed.date
              return (
                <div
                  key={isGhostEntry ? `ghost-${itemKey(item)}` : itemKey(item)}
                  data-event={online ? dragEventKey(item) : undefined}
                  data-cat={item.color}
                  data-title={item.title}
                  data-ghost={showGhost ? '' : undefined}
                  data-lifted={showLifted ? '' : undefined}
                  data-placed={showPlaced ? '' : undefined}
                  style={{ '--hd-n': index } as CSSProperties}
                >
                  {index > 0 ? <hr className="hd-divider" /> : null}
                  <ItemRow
                    item={item}
                    today={today}
                    clockDate={clock.date}
                    clockTime={clock.time}
                    strike={strike}
                    online={online}
                    onToggle={onToggle}
                    onEdit={onEdit}
                    onDelete={onDelete}
                  />
                </div>
              )
            })}
        {!listMounted ? null : ordered.length > 0 ? (
          <div style={{ '--hd-n': ordered.length } as CSSProperties}>
            <hr className="hd-divider" />
            {online && onAdd ? (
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
            {online && onAdd ? (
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
