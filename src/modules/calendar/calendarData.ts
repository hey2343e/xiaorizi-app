/// 日历数据的纯函数：合范围响应、展开月份、套分类颜色和本地改动。
import {
  CATEGORY_COLORS,
  type CategoryColor,
} from '../../../shared/schemas/index.ts'
import {
  expandCalendar,
  type CalendarItem as ExpandedItem,
} from '../../../shared/logic/calendarItems.ts'
import { firstDateOfMonth, lastDateOfMonth } from './calendarMath.ts'
import type { CalendarItem } from './types.ts'
import type {
  CategoryDto,
  DeleteScope,
  EventDto,
  EventListResult,
  EventOverrideDto,
} from './calendarApi.ts'

export interface DeleteOverlay {
  eventId: string
  occurrenceDate: string
  scope: DeleteScope
}

/** 长按拖动后在界面上先挪到新日期，还没存好（或撤销时先挪回去）的临时改动。 */
export interface MoveOverlay {
  eventId: string
  occurrenceDate: string
  from: string
  to: string
  recurring: boolean
}

export function isCategoryColor(value: string): value is CategoryColor {
  return (CATEGORY_COLORS as readonly string[]).includes(value)
}

/** 找不到分类（删了或为空）就用「其他」（isDefault）的颜色，再没有就用灰。 */
export function categoryColorFor(
  categories: readonly CategoryDto[],
  categoryId: string | null,
): CategoryColor {
  const found =
    (categoryId !== null
      ? categories.find((category) => category.id === categoryId)
      : undefined) ?? categories.find((category) => category.isDefault)
  return found && isCategoryColor(found.color) ? found.color : 'gray'
}

function patchDateOf(override: EventOverrideDto): string | null {
  const date = override.patch?.date
  return typeof date === 'string' ? date : null
}

function inRange(date: string, from: string, to: string): boolean {
  return date >= from && date <= to
}

/** 把某个事件下的单次改动换成新的，保证同一（事件、原始日期）只有一条。 */
export function setOverride(
  overrides: Map<string, EventOverrideDto>,
  override: EventOverrideDto,
): void {
  for (const [id, existing] of overrides) {
    if (
      existing.eventId === override.eventId &&
      existing.occurrenceDate === override.occurrenceDate &&
      id !== override.id
    ) {
      overrides.delete(id)
    }
  }
  overrides.set(override.id, override)
}

export function findOverride(
  overrides: ReadonlyMap<string, EventOverrideDto>,
  eventId: string,
  occurrenceDate: string,
): EventOverrideDto | undefined {
  for (const override of overrides.values()) {
    if (
      override.eventId === eventId &&
      override.occurrenceDate === occurrenceDate
    ) {
      return override
    }
  }
  return undefined
}

/**
 * 某个范围的新回应是权威的：这个范围内（非重复按日期、重复按首次日期不晚于
 * 范围末尾）没有回来的日程和单次改动要去掉，再按 id 合进来。
 */
export function mergeRangeResponse(
  events: Map<string, EventDto>,
  overrides: Map<string, EventOverrideDto>,
  from: string,
  to: string,
  result: EventListResult,
): void {
  const responseEventIds = new Set(result.events.map((event) => event.id))
  const responseOverrideIds = new Set(
    result.overrides.map((override) => override.id),
  )
  for (const [id, event] of events) {
    const inScope =
      event.rule.type === 'none'
        ? inRange(event.date, from, to)
        : event.date <= to
    if (inScope && !responseEventIds.has(id)) events.delete(id)
  }
  for (const [id, override] of overrides) {
    const patchDate = patchDateOf(override)
    const inScope =
      inRange(override.occurrenceDate, from, to) ||
      (patchDate !== null && inRange(patchDate, from, to))
    if (inScope && !responseOverrideIds.has(id)) overrides.delete(id)
  }
  for (const event of result.events) events.set(event.id, event)
  for (const override of result.overrides) setOverride(overrides, override)
  for (const [id, override] of overrides) {
    if (!events.has(override.eventId)) overrides.delete(id)
  }
}

function overlayKey(eventId: string, originalDate: string): string {
  return `${eventId}|${originalDate}`
}

export interface MonthItemsInput {
  events: ReadonlyMap<string, EventDto>
  overrides: ReadonlyMap<string, EventOverrideDto>
  categories: readonly CategoryDto[]
  completionOverlay: ReadonlyMap<string, boolean>
  deletes: readonly (DeleteOverlay & { status?: string })[]
  moves?: readonly MoveOverlay[]
  serial: number
}

export function hideByDelete(
  deletes: readonly (DeleteOverlay & { status?: string })[],
  item: Pick<CalendarItem, 'eventId' | 'originalDate'>,
): boolean {
  for (const op of deletes) {
    if (op.eventId !== item.eventId) continue
    if (op.scope === 'all') return true
    if (op.scope === 'one') {
      if (item.originalDate === op.occurrenceDate) return true
      continue
    }
    if (item.originalDate >= op.occurrenceDate) return true
  }
  return false
}

function toViewItem(
  item: ExpandedItem,
  input: MonthItemsInput,
): CalendarItem | null {
  if (hideByDelete(input.deletes, item)) return null
  const override = input.completionOverlay.get(
    overlayKey(item.eventId, item.originalDate),
  )
  return {
    eventId: item.eventId,
    originalDate: item.originalDate,
    date: item.date,
    kind: item.kind,
    title: item.title,
    color: categoryColorFor(input.categories, item.categoryId),
    note: item.note,
    categoryId: item.categoryId,
    allDay: item.allDay,
    startTime: item.startTime,
    endTime: item.endTime,
    completed: override ?? item.completed,
    recurring: item.recurring,
  }
}

/** 只展开指定的一个月，套上颜色和本地还没存完的改动。 */
export function computeMonthItems(input: MonthItemsInput): CalendarItem[] {
  const from = firstDateOfMonth(input.serial)
  const to = lastDateOfMonth(input.serial)
  let events = input.events
  let overrides = input.overrides
  if (input.moves && input.moves.length > 0) {
    const nextEvents = new Map(input.events)
    const nextOverrides = new Map(input.overrides)
    for (const move of input.moves) {
      const event = nextEvents.get(move.eventId)
      if (!event) continue
      if (event.rule.type === 'none' || !move.recurring) {
        nextEvents.set(event.id, { ...event, date: move.to })
        continue
      }
      let existing: EventOverrideDto | undefined
      for (const override of nextOverrides.values()) {
        if (
          override.eventId === move.eventId &&
          override.occurrenceDate === move.occurrenceDate
        ) {
          existing = override
        }
      }
      if (existing?.action === 'cancel') continue
      const patch =
        existing?.action === 'modify'
          ? { ...(existing.patch ?? {}), date: move.to }
          : { date: move.to }
      setOverride(nextOverrides, {
        id:
          existing?.id ??
          `move:${move.eventId}:${move.occurrenceDate}`,
        eventId: move.eventId,
        occurrenceDate: move.occurrenceDate,
        action: 'modify',
        patch,
        completedAt:
          existing?.action === 'modify' ? (existing.completedAt ?? null) : null,
      })
    }
    events = nextEvents
    overrides = nextOverrides
  }
  const expanded = expandCalendar(
    [...events.values()],
    [...overrides.values()],
    from,
    to,
  )
  const items: CalendarItem[] = []
  for (const item of expanded) {
    const view = toViewItem(item, input)
    if (view) items.push(view)
  }
  return items
}

export function sameCalendarItem(a: CalendarItem, b: CalendarItem): boolean {
  return (
    a.eventId === b.eventId &&
    a.originalDate === b.originalDate &&
    a.date === b.date &&
    a.kind === b.kind &&
    a.title === b.title &&
    a.color === b.color &&
    (a.note ?? '') === (b.note ?? '') &&
    (a.categoryId ?? null) === (b.categoryId ?? null) &&
    a.allDay === b.allDay &&
    a.startTime === b.startTime &&
    a.endTime === b.endTime &&
    a.completed === b.completed &&
    a.recurring === b.recurring
  )
}

export function sameCalendarItems(
  a: readonly CalendarItem[],
  b: readonly CalendarItem[],
): boolean {
  if (a.length !== b.length) return false
  for (let index = 0; index < a.length; index += 1) {
    const left = a[index]
    const right = b[index]
    if (!left || !right || !sameCalendarItem(left, right)) return false
  }
  return true
}

/** 删除请求没收到回应时，用最新的原始数据判断是不是其实已经删掉了。 */
export function rawDeleteApplied(
  events: ReadonlyMap<string, EventDto>,
  overrides: ReadonlyMap<string, EventOverrideDto>,
  target: {
    eventId: string
    occurrenceDate: string
    scope: DeleteScope
    beforeRule?: EventDto['rule']
  },
): boolean {
  const event = events.get(target.eventId)
  if (target.scope === 'all') return event === undefined
  if (!event) return true
  if (target.scope === 'one') {
    const override = findOverride(overrides, target.eventId, target.occurrenceDate)
    return override?.action === 'cancel'
  }
  if (
    target.beforeRule !== undefined &&
    JSON.stringify(event.rule) === JSON.stringify(target.beforeRule)
  ) {
    return false
  }
  return true
}

/** 撤销请求没收到回应时，用最新的原始数据判断是不是其实已经回来了。 */
export function rawRestoreApplied(
  events: ReadonlyMap<string, EventDto>,
  overrides: ReadonlyMap<string, EventOverrideDto>,
  target: {
    eventId: string
    occurrenceDate: string
    scope: DeleteScope
    restoredRrule?: string
    beforeRule?: EventDto['rule']
  },
): boolean {
  const event = events.get(target.eventId)
  if (target.scope === 'all') return event !== undefined
  if (!event) return false
  if (target.scope === 'one') {
    const override = findOverride(overrides, target.eventId, target.occurrenceDate)
    return override?.action !== 'cancel'
  }
  if (target.restoredRrule !== undefined) {
    return (
      event.rule.type === 'rrule' &&
      event.rule.rrule === target.restoredRrule
    )
  }
  if (target.beforeRule !== undefined) {
    return JSON.stringify(event.rule) === JSON.stringify(target.beforeRule)
  }
  return false
}

/** 本地套用一次勾完成成功后的原始数据改动。 */
export function applyLocalCompletionTo(
  events: Map<string, EventDto>,
  overrides: Map<string, EventOverrideDto>,
  item: CalendarItem,
  completed: boolean,
  resultEvent: EventDto,
): void {
  events.set(resultEvent.id, resultEvent)
  if (!item.recurring) return
  const existing = findOverride(overrides, item.eventId, item.originalDate)
  if (completed) {
    const patch =
      existing?.action === 'modify' ? { ...(existing.patch ?? {}) } : {}
    setOverride(overrides, {
      id: existing?.id ?? `local:${item.eventId}:${item.originalDate}`,
      eventId: item.eventId,
      occurrenceDate: item.originalDate,
      action: 'modify',
      patch,
      completedAt: resultEvent.updatedAt || new Date().toISOString(),
    })
    return
  }
  if (!existing) return
  if (Object.keys(existing.patch ?? {}).length === 0) {
    overrides.delete(existing.id)
  } else {
    setOverride(overrides, { ...existing, action: 'modify', completedAt: null })
  }
}

/** 撤销成功时把删除前保存的原始数据放回去，等悄悄重取再对齐服务器。 */
export function restoreDeleteSnapshotIn(
  events: Map<string, EventDto>,
  overrides: Map<string, EventOverrideDto>,
  snapshot: {
    eventId: string
    snapshotEvent?: EventDto
    snapshotOverrides: readonly EventOverrideDto[]
  },
): void {
  for (const [id, override] of overrides) {
    if (override.eventId === snapshot.eventId) overrides.delete(id)
  }
  if (snapshot.snapshotEvent) {
    events.set(snapshot.eventId, structuredClone(snapshot.snapshotEvent))
  } else {
    events.delete(snapshot.eventId)
  }
  for (const saved of snapshot.snapshotOverrides) {
    setOverride(overrides, structuredClone(saved))
  }
}
