/**
 * 把接口返回的日程和单次改动展开成某段日子里的每一次（手机和提醒共用）。
 * 一条坏的规则或坏的单次改动只影响它自己，不抛错。
 */

import {
  eventPatchSchema,
  isValidEventDate,
  type EventKind,
  type EventPatch,
} from '../schemas/event.ts'
import { parseJsonValue } from '../schemas/parse.ts'
import { expandOccurrences } from './recurrence.ts'
import type { RecurrenceRule, RuleInput } from './recurrence.ts'

export interface CalendarEventSource {
  id: string
  kind: EventKind
  title: string
  note: string
  categoryId: string | null
  date: string
  allDay: boolean
  startTime: string | null
  endTime: string | null
  remindMinutes: number | null
  rule: RecurrenceRule
  completedAt: string | null
}

export interface CalendarOverrideSource {
  eventId: string
  occurrenceDate: string
  action: 'cancel' | 'modify'
  patch?: EventPatch | string | null
  completedAt?: string | null
}

export interface CalendarItem {
  eventId: string
  originalDate: string
  date: string
  kind: EventKind
  title: string
  note: string
  categoryId: string | null
  allDay: boolean
  startTime: string | null
  endTime: string | null
  remindMinutes: number | null
  completed: boolean
  recurring: boolean
}

interface ValidOverride {
  occurrenceDate: string
  action: 'cancel' | 'modify'
  patch: EventPatch
  completedAt: string | null
}

function parseOverridePatch(raw: unknown): EventPatch | null {
  if (raw === undefined || raw === null) return {}
  const value = typeof raw === 'string' ? parseJsonValue(raw) : raw
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return null
  }
  const parsed = eventPatchSchema.safeParse(value)
  return parsed.success ? parsed.data : null
}

function validateOverride(raw: CalendarOverrideSource): ValidOverride | null {
  if (typeof raw !== 'object' || raw === null) return null
  if (typeof raw.eventId !== 'string') return null
  if (
    typeof raw.occurrenceDate !== 'string' ||
    !isValidEventDate(raw.occurrenceDate)
  ) {
    return null
  }
  if (raw.action !== 'cancel' && raw.action !== 'modify') return null
  const patch = parseOverridePatch(raw.patch)
  if (patch === null) return null
  if (
    raw.completedAt !== undefined &&
    raw.completedAt !== null &&
    typeof raw.completedAt !== 'string'
  ) {
    return null
  }
  return {
    occurrenceDate: raw.occurrenceDate,
    action: raw.action,
    patch,
    completedAt: raw.completedAt ?? null,
  }
}

function patchHas(patch: EventPatch, key: string): boolean {
  return (
    Object.prototype.hasOwnProperty.call(patch, key) &&
    (patch as Record<string, unknown>)[key] !== undefined
  )
}

function patchValue<T>(patch: EventPatch, key: string, fallback: T): T {
  if (!patchHas(patch, key)) return fallback
  return (patch as Record<string, unknown>)[key] as T
}

function expandOneEvent(
  event: CalendarEventSource,
  overrides: readonly CalendarOverrideSource[],
  from: string,
  to: string,
  out: CalendarItem[],
): void {
  const validOverrides: ValidOverride[] = []
  const seen = new Set<string>()
  for (const raw of overrides) {
    if (typeof raw !== 'object' || raw === null) continue
    if (!('eventId' in raw) || raw.eventId !== event.id) continue
    const valid = validateOverride(raw)
    if (!valid) continue
    if (seen.has(valid.occurrenceDate)) continue
    seen.add(valid.occurrenceDate)
    validOverrides.push(valid)
  }

  const isRecurringRule =
    event.rule !== null &&
    typeof event.rule === 'object' &&
    event.rule.type === 'rrule'

  let occurrences
  let recurring = true
  if (!isRecurringRule) {
    // 不重复的直接按不重复展开，不靠抛错来分辨。
    recurring = false
    try {
      occurrences = expandOccurrences(
        event.date,
        { type: 'none' },
        [],
        from,
        to,
      )
    } catch {
      // 首次日期不合法：不显示，不影响别的日程。
      return
    }
  } else {
    try {
      occurrences = expandOccurrences(
        event.date,
        event.rule as RuleInput,
        validOverrides,
        from,
        to,
      )
    } catch {
      // 坏的规则当作不重复，在首次日期显示；不重复的日程不看单次改动。
      recurring = false
      try {
        occurrences = expandOccurrences(
          event.date,
          { type: 'none' },
          [],
          from,
          to,
        )
      } catch {
        return
      }
    }
  }

  const completedByDate = new Map<string, boolean>()
  for (const override of validOverrides) {
    if (override.action === 'modify') {
      completedByDate.set(
        override.occurrenceDate,
        override.completedAt !== null,
      )
    }
  }

  for (const occurrence of occurrences) {
    const patch: EventPatch =
      occurrence.patch && typeof occurrence.patch === 'object'
        ? (occurrence.patch as EventPatch)
        : {}
    const item: CalendarItem = {
      eventId: event.id,
      originalDate: occurrence.originalDate,
      date: occurrence.date,
      kind: patchValue(patch, 'kind', event.kind),
      title: patchValue(patch, 'title', event.title),
      note: patchValue(patch, 'note', event.note),
      categoryId: patchHas(patch, 'categoryId')
        ? (patch.categoryId ?? null)
        : event.categoryId,
      allDay: patchValue(patch, 'allDay', event.allDay),
      startTime: patchHas(patch, 'startTime')
        ? (patch.startTime ?? null)
        : event.startTime,
      endTime: patchHas(patch, 'endTime')
        ? (patch.endTime ?? null)
        : event.endTime,
      remindMinutes: patchHas(patch, 'remindMinutes')
        ? (patch.remindMinutes ?? null)
        : event.remindMinutes,
      completed: recurring
        ? completedByDate.get(occurrence.originalDate) === true
        : event.completedAt !== null,
      recurring,
    }
    out.push(item)
  }
}

/**
 * 展开 from ~ to（含首尾）里的每一次，单次改动已经合进去。
 * 排序：日期 → 全天在前 → 开始时间 → 标题 → eventId，每次都一样。
 */
export function expandCalendar(
  events: readonly CalendarEventSource[],
  overrides: readonly CalendarOverrideSource[],
  from: string,
  to: string,
): CalendarItem[] {
  const items: CalendarItem[] = []
  for (const event of events) {
    if (typeof event !== 'object' || event === null) continue
    try {
      expandOneEvent(event, overrides, from, to, items)
    } catch {
      // 一条日程出问题不能拖垮整个日历。
    }
  }
  items.sort((a, b) => {
    if (a.date !== b.date) return a.date < b.date ? -1 : 1
    if (a.allDay !== b.allDay) return a.allDay ? -1 : 1
    const aTime = a.startTime ?? ''
    const bTime = b.startTime ?? ''
    if (aTime !== bTime) return aTime < bTime ? -1 : 1
    if (a.title !== b.title) return a.title < b.title ? -1 : 1
    if (a.eventId !== b.eventId) return a.eventId < b.eventId ? -1 : 1
    if (a.originalDate !== b.originalDate) {
      return a.originalDate < b.originalDate ? -1 : 1
    }
    return 0
  })
  return items
}
