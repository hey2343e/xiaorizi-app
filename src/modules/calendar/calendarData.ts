/// 日历数据的纯函数：合范围响应、展开月份、套分类颜色和本地改动。
import {
  CATEGORY_COLORS,
  type CategoryColor,
} from '../../../shared/schemas/index.ts'
import {
  expandCalendar,
  type CalendarItem as ExpandedItem,
} from '../../../shared/logic/calendarItems.ts'
import {
  dateMonthSerial,
  firstDateOfMonth,
  lastDateOfMonth,
} from './calendarMath.ts'
import type { CalendarItem } from './types.ts'
import type { MonthSaveIds } from './calendarStoreTypes.ts'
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

function monthSerialsInRange(from: string, to: string): number[] {
  const start = dateMonthSerial(from)
  const end = dateMonthSerial(to)
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) {
    return []
  }
  const list: number[] = []
  for (let serial = start; serial <= end && serial - start <= 24; serial += 1) {
    list.push(serial)
  }
  return list
}

/** 记下这次月历取数时，范围内每个月看到的日程保存编号。 */
export function recordRangeSaveIds(
  monthSaveIds: MonthSaveIds,
  from: string,
  to: string,
  result: EventListResult,
): void {
  for (const serial of monthSerialsInRange(from, to)) {
    let month = monthSaveIds.get(serial)
    if (!month) {
      month = new Map<string, string>()
      monthSaveIds.set(serial, month)
    }
    for (const event of result.events) {
      month.set(event.id, event.saveId)
    }
  }
}

/** 自己存好或删除以后，把各个月里等于原编号的都换成新编号。 */
export function replaceMonthSaveId(
  monthSaveIds: MonthSaveIds,
  eventId: string,
  previousSaveId: string,
  saveId: string,
): void {
  if (previousSaveId === saveId) return
  for (const month of monthSaveIds.values()) {
    if (month.get(eventId) === previousSaveId) {
      month.set(eventId, saveId)
    }
  }
}

/**
 * 打开弹窗时定的 baseSaveId：点开那次原来的日期、显示的日期这两个月里
 * 记下的编号和日程本身的编号不全一样，就用旧的那个（会被服务器拒绝），
 * 并告诉调用方要悄悄重取一次。
 */
export function resolveOpenedSaveId(params: {
  monthSaveIds: MonthSaveIds
  eventId: string
  eventSaveId: string
  originalDate: string
  displayDate: string
}): { baseSaveId: string; stale: boolean } {
  const { monthSaveIds, eventId, eventSaveId } = params
  const lookup = (date: string): string | undefined =>
    monthSaveIds.get(dateMonthSerial(date))?.get(eventId)
  const original = lookup(params.originalDate)
  const display = lookup(params.displayDate)
  const stale =
    (original !== undefined && original !== eventSaveId) ||
    (display !== undefined && display !== eventSaveId)
  if (!stale) return { baseSaveId: eventSaveId, stale: false }
  const oldValue =
    original !== undefined && original !== eventSaveId
      ? original
      : display !== undefined && display !== eventSaveId
        ? display
        : eventSaveId
  return { baseSaveId: oldValue, stale: true }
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
  const expanded = expandCalendar(
    [...input.events.values()],
    [...input.overrides.values()],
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
