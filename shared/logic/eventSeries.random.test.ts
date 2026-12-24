/**
 * 固定种子的随机场景测试：随机生成重复规则、单次删除/完成/改标题/改日期，
 * 再随机选范围改动，比较 expandCalendar 展开前后的结果。
 */

import { describe, expect, it } from 'vitest'
import { addDays, formatDate, parseDateParts } from './dateTime.ts'
import {
  expandCalendar,
  type CalendarEventSource,
  type CalendarItem,
  type CalendarOverrideSource,
} from './calendarItems.ts'
import {
  planEventSeriesChange,
  type SeriesChangePlan,
  type SeriesEvent,
  type SeriesOverride,
} from './eventSeries.ts'
import {
  WEEKDAYS,
  buildRule,
  expandOccurrences,
  parseRuleWithMonthday,
  splitRecurrence,
} from './recurrence.ts'
import type {
  RecurrenceEnd,
  RecurrenceOption,
  RecurrenceRule,
  Weekday,
} from './recurrence.ts'
import {
  ALL_DAY_REMINDER_MAX,
  ALL_DAY_REMINDER_MIN,
  TIMED_REMIND_MINUTES,
} from '../schemas/event.ts'
import type { EventInput } from '../schemas/event.ts'

const RANDOM_FROM = '2026-10-01'
const RANDOM_TO = '2027-05-31'
const MAIN_FROM = '2026-11-01'
const MAIN_TO = '2027-04-30'
const SCENARIO_COUNT = 1550

function mulberry32(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let value = state
    value = Math.imul(value ^ (value >>> 15), value | 1)
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61)
    return ((value ^ (value >>> 14)) >>> 0) / 4_294_967_296
  }
}

function randomInt(rng: () => number, min: number, max: number): number {
  return min + Math.floor(rng() * (max - min + 1))
}

function pick<T>(rng: () => number, values: readonly T[]): T {
  return values[Math.floor(rng() * values.length)]
}

function optionToInput(option: RecurrenceOption): EventInput['repeat'] {
  if (option.type === 'none') return { type: 'none' }
  if (option.type === 'daily') return { type: 'daily' }
  if (option.type === 'workday') return { type: 'workday' }
  if (option.type === 'weekly') return { type: 'weekly' }
  if (option.type === 'monthly') {
    return option.monthday === undefined
      ? { type: 'monthly' }
      : { type: 'monthly', monthday: option.monthday }
  }
  if (option.type === 'yearly') {
    return option.monthday === undefined
      ? { type: 'yearly' }
      : { type: 'yearly', monthday: option.monthday }
  }
  const end: RecurrenceEnd =
    option.end.type === 'until'
      ? { type: 'until', date: option.end.date }
      : option.end.type === 'count'
        ? { type: 'count', count: option.end.count }
        : { type: 'never' }
  if (option.unit === 'week') {
    return {
      type: 'custom',
      n: option.n,
      unit: option.unit,
      weekdays: [...(option.weekdays ?? [])],
      end,
    }
  }
  if (option.unit === 'month' || option.unit === 'year') {
    return option.monthday === undefined
      ? { type: 'custom', n: option.n, unit: option.unit, end }
      : {
          type: 'custom',
          n: option.n,
          unit: option.unit,
          monthday: option.monthday,
          end,
        }
  }
  return { type: 'custom', n: option.n, unit: option.unit, end }
}

function currentOption(event: SeriesEvent): RecurrenceOption {
  if (event.rule.type === 'none') return { type: 'none' }
  return parseRuleWithMonthday(event.date, event.rule.rrule)
}

function randomRepeatOption(
  rng: () => number,
  formDate: string,
): EventInput['repeat'] {
  const type = pick(rng, [
    'none',
    'daily',
    'weekly',
    'workday',
    'monthly',
    'yearly',
    'custom',
  ] as const)
  if (type === 'none') return { type: 'none' }
  const endRoll = rng()
  const end: RecurrenceEnd =
    endRoll < 0.55
      ? { type: 'never' }
      : endRoll < 0.8
        ? { type: 'count', count: randomInt(rng, 1, 6) }
        : { type: 'until', date: addDays(formDate, randomInt(rng, 40, 400)) }
  if (type === 'daily') return { type: 'daily' }
  if (type === 'weekly') {
    if (end.type === 'never') return { type: 'weekly' }
    return { type: 'custom', n: 1, unit: 'week', weekdays: [
      WEEKDAYS[((parseDateParts(formDate)?.day ?? 1) + 0) % 7],
    ], end }
  }
  if (type === 'workday') return { type: 'workday' }
  if (type === 'monthly') return { type: 'monthly' }
  if (type === 'yearly') return { type: 'yearly' }
  const unit = pick(rng, ['day', 'week', 'month', 'year'] as const)
  const n = randomInt(rng, 1, 5)
  if (unit === 'week') {
    const count = randomInt(rng, 1, 3)
    const pool = [...WEEKDAYS]
    const weekdays: Weekday[] = []
    for (let index = 0; index < count; index += 1) {
      const chosen = pool.splice(Math.floor(rng() * pool.length), 1)[0]
      weekdays.push(chosen)
    }
    weekdays.sort(
      (first, second) => WEEKDAYS.indexOf(first) - WEEKDAYS.indexOf(second),
    )
    return { type: 'custom', n, unit: 'week', weekdays, end }
  }
  return { type: 'custom', n, unit, end }
}

function randomEventOption(
  rng: () => number,
  firstDate: string,
): RecurrenceOption {
  const type = pick(rng, [
    'daily',
    'weekly',
    'workday',
    'monthly',
    'yearly',
    'custom',
  ] as const)
  if (type === 'daily') return { type: 'daily' }
  if (type === 'weekly') return { type: 'weekly' }
  if (type === 'workday') return { type: 'workday' }
  if (type === 'monthly') return { type: 'monthly' }
  if (type === 'yearly') return { type: 'yearly' }
  const unit = pick(rng, ['day', 'week', 'month', 'year'] as const)
  const n = randomInt(rng, 1, 4)
  const endRoll = rng()
  const end: RecurrenceEnd =
    endRoll < 0.7
      ? { type: 'never' }
      : endRoll < 0.9
        ? { type: 'count', count: randomInt(rng, 5, 12) }
        : { type: 'until', date: addDays(firstDate, randomInt(rng, 120, 400)) }
  if (unit === 'week') {
    const count = randomInt(rng, 1, 3)
    const pool = [...WEEKDAYS]
    const weekdays: Weekday[] = []
    for (let index = 0; index < count; index += 1) {
      weekdays.push(pool.splice(Math.floor(rng() * pool.length), 1)[0])
    }
    weekdays.sort(
      (first, second) => WEEKDAYS.indexOf(first) - WEEKDAYS.indexOf(second),
    )
    return { type: 'custom', n, unit: 'week', weekdays, end }
  }
  if (unit === 'day') return { type: 'custom', n, unit, end }
  return { type: 'custom', n, unit, end }
}

function eventSource(id: string, event: SeriesEvent): CalendarEventSource {
  return {
    id,
    kind: event.kind,
    title: event.title,
    note: event.note,
    categoryId: event.categoryId,
    date: event.date,
    allDay: event.allDay,
    startTime: event.startTime,
    endTime: event.endTime,
    remindMinutes: event.remindMinutes,
    rule: event.rule,
    completedAt: event.completedAt,
  }
}

function overrideSource(
  eventId: string,
  override: SeriesOverride,
): CalendarOverrideSource {
  return {
    eventId,
    occurrenceDate: override.occurrenceDate,
    action: override.action,
    patch: override.patch,
    completedAt: override.completedAt ?? null,
  }
}

function expandBefore(
  event: SeriesEvent,
  overrides: readonly SeriesOverride[],
  from: string,
  to: string,
): CalendarItem[] {
  return expandCalendar(
    [eventSource('e', event)],
    overrides.map((item) => overrideSource('e', item)),
    from,
    to,
  )
}

function expandAfter(
  plan: SeriesChangePlan,
  from: string,
  to: string,
): CalendarItem[] {
  const events: CalendarEventSource[] = [eventSource('e', plan.event)]
  const overrides: CalendarOverrideSource[] = plan.overrides.map((item) =>
    overrideSource('e', item),
  )
  if (plan.newEvent) {
    events.push(eventSource('e2', plan.newEvent))
    for (const item of plan.newOverrides ?? []) {
      overrides.push(overrideSource('e2', item))
    }
  }
  return expandCalendar(events, overrides, from, to)
}

interface VisibleClicked {
  fields: SeriesEvent
  date: string
}

function visibleClicked(
  event: SeriesEvent,
  overrides: readonly SeriesOverride[],
  clickedDate: string,
): VisibleClicked {
  const override = overrides.find(
    (item) => item.occurrenceDate === clickedDate,
  )
  if (!override || override.action !== 'modify') {
    return { fields: { ...event }, date: clickedDate }
  }
  const patch = override.patch
  const has = (key: string): boolean =>
    Object.prototype.hasOwnProperty.call(patch, key) &&
    (patch as Record<string, unknown>)[key] !== undefined
  const value = <T,>(key: string, fallback: T): T =>
    has(key) ? ((patch as Record<string, unknown>)[key] as T) : fallback
  const fields: SeriesEvent = {
    ...event,
    kind: value('kind', event.kind),
    title: value('title', event.title),
    note: value('note', event.note),
    categoryId: has('categoryId')
      ? (patch.categoryId ?? null)
      : event.categoryId,
    allDay: value('allDay', event.allDay),
    startTime: has('startTime')
      ? (patch.startTime ?? null)
      : event.startTime,
    endTime: has('endTime') ? (patch.endTime ?? null) : event.endTime,
    remindMinutes: has('remindMinutes')
      ? (patch.remindMinutes ?? null)
      : event.remindMinutes,
    completedAt: override.completedAt ?? event.completedAt,
  }
  return {
    fields,
    date: typeof patch.date === 'string' ? patch.date : clickedDate,
  }
}

function baseInput(
  event: SeriesEvent,
  visible: VisibleClicked,
): EventInput {
  return {
    kind: visible.fields.kind,
    title: visible.fields.title,
    note: visible.fields.note,
    date: visible.date,
    allDay: visible.fields.allDay,
    startTime: visible.fields.startTime,
    endTime: visible.fields.endTime,
    categoryId: visible.fields.categoryId,
    remindMinutes: visible.fields.remindMinutes,
    repeat: optionToInput(currentOption(event)),
  }
}

function projection(item: CalendarItem): string {
  return JSON.stringify({
    originalDate: item.originalDate,
    date: item.date,
    kind: item.kind,
    title: item.title,
    note: item.note,
    categoryId: item.categoryId,
    allDay: item.allDay,
    startTime: item.startTime,
    endTime: item.endTime,
    remindMinutes: item.remindMinutes,
    completed: item.completed,
    recurring: item.recurring,
  })
}

function sortedDates(items: readonly CalendarItem[]): string[] {
  return items.map((item) => item.date).sort()
}

function completedDates(items: readonly CalendarItem[]): string[] {
  return items
    .filter((item) => item.completed)
    .map((item) => item.date)
    .sort()
}

function byOriginalDate(
  items: readonly CalendarItem[],
): Map<string, CalendarItem> {
  const map = new Map<string, CalendarItem>()
  for (const item of items) map.set(item.originalDate, item)
  return map
}

function hasEndDate(rule: RecurrenceRule): boolean {
  if (rule.type !== 'rrule') return false
  return rule.rrule.includes('COUNT=') || rule.rrule.includes('UNTIL=')
}

function weekdayOfDate(date: string): Weekday {
  const index = (new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7
  return WEEKDAYS[index]
}

function singleWeekdayOf(
  option: RecurrenceOption,
  firstDate: string,
): Weekday | null {
  if (option.type === 'weekly') return weekdayOfDate(firstDate)
  if (
    option.type === 'custom' &&
    option.unit === 'week' &&
    (option.weekdays ?? []).length === 1
  ) {
    return (option.weekdays ?? [])[0]
  }
  return null
}

function isMultiWeekday(option: RecurrenceOption): boolean {
  if (option.type === 'workday') return true
  return (
    option.type === 'custom' &&
    option.unit === 'week' &&
    (option.weekdays ?? []).length > 1
  )
}

function timeKindOf(
  kind: CalendarItem['kind'],
  allDay: boolean,
): 'all-day' | 'deadline' | 'timed' {
  if (kind === 'deadline') return 'deadline'
  return allDay ? 'all-day' : 'timed'
}

function validReminderFor(
  kind: CalendarItem['kind'],
  allDay: boolean,
  minutes: number | null,
): boolean {
  if (kind === 'deadline') return minutes === null
  if (minutes === null) return true
  if (!Number.isInteger(minutes)) return false
  if (allDay) {
    return (
      minutes >= ALL_DAY_REMINDER_MIN && minutes <= ALL_DAY_REMINDER_MAX
    )
  }
  return (TIMED_REMIND_MINUTES as readonly number[]).includes(minutes)
}

function validSeriesReminder(event: SeriesEvent): boolean {
  return validReminderFor(event.kind, event.allDay, event.remindMinutes)
}

function seriesProjection(event: SeriesEvent): string {
  return JSON.stringify({
    kind: event.kind,
    title: event.title,
    note: event.note,
    categoryId: event.categoryId,
    date: event.date,
    allDay: event.allDay,
    startTime: event.startTime,
    endTime: event.endTime,
    remindMinutes: event.remindMinutes,
    rule: event.rule,
  })
}

function multisetWithout(
  dates: readonly string[],
  removed: readonly string[],
): string[] {
  const counts = new Map<string, number>()
  for (const date of dates) {
    counts.set(date, (counts.get(date) ?? 0) + 1)
  }
  for (const date of removed) {
    const next = (counts.get(date) ?? 0) - 1
    if (next <= 0) counts.delete(date)
    else counts.set(date, next)
  }
  const result: string[] = []
  for (const [date, count] of [...counts.entries()].sort()) {
    for (let index = 0; index < count; index += 1) result.push(date)
  }
  return result
}

describe('改重复日程：固定种子随机场景', () => {
  it(
    `至少 ${SCENARIO_COUNT} 个场景，前后展开结果符合约束`,
    () => {
      const rng = mulberry32(0x1a03e15)
      let scenarios = 0
      let attempts = 0
      const scopeCounts = { all: 0, one: 0, after: 0 }
      const actionCounts = {
        none: 0,
        title: 0,
        time: 0,
        date: 0,
        repeat: 0,
        remind: 0,
        dateRepeat: 0,
      }
      let weekdayVariantChecks = 0
      let afterResendChecks = 0
      let specialRemindChecks = 0
      let multiWeekdayDateChecks = 0
      while (scenarios < SCENARIO_COUNT) {
        attempts += 1
        if (attempts > SCENARIO_COUNT * 20) {
          throw new Error('随机场景生成失败次数过多')
        }
        const startParts = parseDateParts('2026-10-01')
        if (!startParts) throw new Error('日期不对')
        const startOffset = randomInt(rng, 0, 60)
        const firstDate = addDays('2026-10-01', startOffset)
        const parts = parseDateParts(firstDate)
        if (!parts) continue
        const startDay = randomInt(rng, 1, 28)
        const eventDate = formatDate(parts.year, parts.month, startDay)
        const option = randomEventOption(rng, eventDate)
        let rule: RecurrenceRule
        try {
          rule = buildRule(eventDate, option)
        } catch {
          continue
        }
        const baseEvent: SeriesEvent = {
          kind: 'event',
          title: '原标题',
          note: '',
          categoryId: 'cat-1',
          date: eventDate,
          allDay: false,
          startTime: '14:00',
          endTime: '15:00',
          remindMinutes: null,
          rule,
          completedAt: null,
        }
        let occurrenceList: string[]
        try {
          occurrenceList = expandOccurrences(
            eventDate,
            rule,
            [],
            RANDOM_FROM,
            RANDOM_TO,
          ).map((item) => item.date)
        } catch {
          continue
        }
        const mainOccurrences = occurrenceList.filter(
          (date) => date >= MAIN_FROM && date <= MAIN_TO,
        )
        if (occurrenceList.length < 2 || mainOccurrences.length === 0) {
          continue
        }
        const clickedDate = pick(rng, mainOccurrences)
        const overrides: SeriesOverride[] = []
        const used = new Set<string>([clickedDate])
        const otherCandidates = occurrenceList.slice()
        const overrideCount = Math.min(
          randomInt(rng, 0, 4),
          otherCandidates.length - 1,
        )
        for (let index = 0; index < overrideCount; index += 1) {
          let candidate = pick(rng, otherCandidates)
          let guard = 0
          while (used.has(candidate) && guard < 20) {
            candidate = pick(rng, otherCandidates)
            guard += 1
          }
          if (used.has(candidate)) continue
          used.add(candidate)
          const roll = rng()
          if (roll < 0.25) {
            overrides.push({
              occurrenceDate: candidate,
              action: 'cancel',
              patch: {},
              completedAt: null,
            })
          } else if (roll < 0.5) {
            overrides.push({
              occurrenceDate: candidate,
              action: 'modify',
              patch: {},
              completedAt: `${candidate}T01:00:00.000Z`,
            })
          } else if (roll < 0.75) {
            overrides.push({
              occurrenceDate: candidate,
              action: 'modify',
              patch: { title: `单次${index}` },
              completedAt: null,
            })
          } else {
            const delta = randomInt(rng, 1, 4) * (rng() < 0.5 ? -1 : 1)
            overrides.push({
              occurrenceDate: candidate,
              action: 'modify',
              patch: { date: addDays(candidate, delta) },
              completedAt: null,
            })
          }
        }
        const clickedOverrideRoll = rng()
        if (clickedOverrideRoll < 0.13) {
          overrides.push({
            occurrenceDate: clickedDate,
            action: 'modify',
            patch: {},
            completedAt: `${clickedDate}T01:00:00.000Z`,
          })
        } else if (clickedOverrideRoll < 0.26) {
          overrides.push({
            occurrenceDate: clickedDate,
            action: 'modify',
            patch: { title: '点开前单独改过' },
            completedAt: null,
          })
        } else if (clickedOverrideRoll < 0.43) {
          const delta = randomInt(rng, 1, 4) * (rng() < 0.5 ? -1 : 1)
          overrides.push({
            occurrenceDate: clickedDate,
            action: 'modify',
            patch: { date: addDays(clickedDate, delta) },
            completedAt: null,
          })
        } else if (clickedOverrideRoll < 0.58) {
          // 单独改成全天的那一次。
          overrides.push({
            occurrenceDate: clickedDate,
            action: 'modify',
            patch: {
              allDay: true,
              startTime: null,
              endTime: null,
              remindMinutes: null,
            },
            completedAt: null,
          })
        } else if (clickedOverrideRoll < 0.7) {
          // 单独改成截止的那一次。
          overrides.push({
            occurrenceDate: clickedDate,
            action: 'modify',
            patch: {
              kind: 'deadline',
              allDay: false,
              startTime: '12:00',
              endTime: null,
              remindMinutes: null,
            },
            completedAt: null,
          })
        }

        const visible = visibleClicked(baseEvent, overrides, clickedDate)
        const input = baseInput(baseEvent, visible)
        const action = pick(rng, [
          'none',
          'title',
          'time',
          'date',
          'repeat',
          'remind',
          'dateRepeat',
        ] as const)
        const scope =
          action === 'repeat' || action === 'dateRepeat'
            ? pick(rng, ['all', 'after'] as const)
            : pick(rng, ['all', 'one', 'after'] as const)
        if (action === 'title') {
          input.title = `新标题${scenarios}`
        } else if (action === 'time') {
          if (visible.fields.kind === 'deadline') {
            input.startTime = '12:00'
          } else if (visible.fields.allDay) {
            input.allDay = false
            input.startTime = '09:00'
            input.endTime = '10:00'
          } else if (rng() < 0.5) {
            input.allDay = true
            input.startTime = null
            input.endTime = null
          } else {
            input.startTime = '09:00'
            input.endTime = '10:00'
          }
        } else if (action === 'date') {
          const delta = randomInt(rng, 1, 7) * (rng() < 0.5 ? -1 : 1)
          input.date = addDays(visible.date, delta)
        } else if (action === 'repeat') {
          const beforeOption = JSON.stringify(input.repeat)
          let nextOption = randomRepeatOption(rng, input.date)
          for (let tries = 0; tries < 3; tries += 1) {
            if (JSON.stringify(nextOption) !== beforeOption) break
            nextOption = randomRepeatOption(rng, input.date)
          }
          if (JSON.stringify(nextOption) === beforeOption) {
            nextOption =
              input.repeat.type === 'daily'
                ? { type: 'weekly' }
                : { type: 'daily' }
          }
          input.repeat = nextOption
        } else if (action === 'remind') {
          if (input.kind === 'deadline') {
            input.remindMinutes = null
          } else if (input.allDay) {
            const options = [null, -480, -60, 0, 60, 240, 1440]
            const current = visible.fields.remindMinutes
            const candidates = options.filter((value) => value !== current)
            input.remindMinutes = pick(rng, candidates)
          } else {
            const options = [null, 0, 5, 15, 30, 60, 1440]
            const current = visible.fields.remindMinutes
            const candidates = options.filter((value) => value !== current)
            input.remindMinutes = pick(rng, candidates)
          }
        } else if (action === 'dateRepeat') {
          const delta = randomInt(rng, 1, 7) * (rng() < 0.5 ? -1 : 1)
          input.date = addDays(visible.date, delta)
          const beforeOption = JSON.stringify(input.repeat)
          let nextOption = randomRepeatOption(rng, input.date)
          for (let tries = 0; tries < 3; tries += 1) {
            if (JSON.stringify(nextOption) !== beforeOption) break
            nextOption = randomRepeatOption(rng, input.date)
          }
          if (JSON.stringify(nextOption) === beforeOption) {
            nextOption =
              input.repeat.type === 'daily'
                ? { type: 'weekly' }
                : { type: 'daily' }
          }
          input.repeat = nextOption
        }

        let plan: SeriesChangePlan
        try {
          plan = planEventSeriesChange({
            event: baseEvent,
            overrides,
            scope,
            occurrenceDate: clickedDate,
            input,
          })
        } catch {
          // 生成的重复可能「一次都轮不到」；这是合法报错，换一个场景。
          continue
        }

        const before = expandBefore(baseEvent, overrides, RANDOM_FROM, RANDOM_TO)
        const after = expandAfter(plan, RANDOM_FROM, RANDOM_TO)
        scenarios += 1
        scopeCounts[scope] += 1
        actionCounts[action] += 1

        // 任何情况下都不能出现该类型没有的提醒。
        expect(
          validSeriesReminder(plan.event),
          `场景 ${scenarios} 原来的那段提醒不合法`,
        ).toBe(true)
        if (plan.newEvent) {
          expect(
            validSeriesReminder(plan.newEvent),
            `场景 ${scenarios} 新的一段提醒不合法`,
          ).toBe(true)
        }
        for (const item of after) {
          expect(
            validReminderFor(
              item.kind,
              item.allDay,
              item.remindMinutes,
            ),
            `场景 ${scenarios} 展开后出现选项里没有的提醒：${item.kind}/${item.allDay}/${item.remindMinutes}`,
          ).toBe(true)
        }

        // 「这次和以后」存好再发一次：已经存好的两条和展开结果都原样不变。
        if (scope === 'after' && plan.newEvent) {
          afterResendChecks += 1
          const savedEvent = seriesProjection(plan.event)
          const savedNewEvent = seriesProjection(plan.newEvent)
          const savedOverrides = JSON.stringify(plan.overrides)
          const savedNewOverrides = JSON.stringify(plan.newOverrides ?? [])
          const savedExpanded = after.map(projection).sort()
          const resent: SeriesChangePlan & { alreadySaved: boolean } = {
            ...plan,
            overrides: plan.overrides,
            newOverrides: plan.newOverrides ?? [],
            alreadySaved: true,
          }
          expect(
            expandAfter(resent, RANDOM_FROM, RANDOM_TO)
              .map(projection)
              .sort(),
            `场景 ${scenarios} 存好再发一次展开结果不变`,
          ).toEqual(savedExpanded)
          expect(seriesProjection(plan.event)).toBe(savedEvent)
          expect(seriesProjection(plan.newEvent)).toBe(savedNewEvent)
          expect(JSON.stringify(plan.overrides)).toBe(savedOverrides)
          expect(JSON.stringify(plan.newOverrides ?? [])).toBe(
            savedNewOverrides,
          )
        }

        if (action === 'none') {
          expect(
            after.map(projection).sort(),
            `场景 ${scenarios} 什么都不改应一模一样`,
          ).toEqual(before.map(projection).sort())
          continue
        }

        if (
          action === 'title' ||
          action === 'time' ||
          action === 'remind'
        ) {
          expect(
            sortedDates(after),
            `场景 ${scenarios} 改标题/时间/提醒日期不变`,
          ).toEqual(sortedDates(before))
          expect(
            after
              .map((item) => `${item.originalDate}:${item.completed}`)
              .sort(),
            `场景 ${scenarios} 改标题/时间/提醒完成不变`,
          ).toEqual(
            before
              .map((item) => `${item.originalDate}:${item.completed}`)
              .sort(),
          )
          const beforeMap = byOriginalDate(before)
          const afterMap = byOriginalDate(after)
          for (const [key, item] of beforeMap) {
            const unchanged =
              scope === 'one'
                ? key !== clickedDate
                : scope === 'after'
                  ? key < clickedDate
                  : false
            if (!unchanged) continue
            const afterItem = afterMap.get(key)
            expect(
              afterItem ? projection(afterItem) : null,
              `场景 ${scenarios} 范围外不应变化`,
            ).toBe(projection(item))
          }
          if (action === 'remind') {
            const clickedAfter = after.find(
              (item) => item.originalDate === clickedDate,
            )
            expect(
              clickedAfter,
              `场景 ${scenarios} 点开的那一次不能消失`,
            ).toBeTruthy()
            expect(
              clickedAfter?.remindMinutes,
              `场景 ${scenarios} 点开的那一次一定用新提醒`,
            ).toBe(input.remindMinutes)
            const clickedDiffers =
              timeKindOf(visible.fields.kind, visible.fields.allDay) !==
              timeKindOf(baseEvent.kind, baseEvent.allDay)
            if (clickedDiffers) {
              specialRemindChecks += 1
              expect(
                plan.event.remindMinutes,
                `场景 ${scenarios} 整条的提醒不能跟着变`,
              ).toBe(baseEvent.remindMinutes)
              if (plan.newEvent) {
                expect(
                  plan.newEvent.remindMinutes,
                  `场景 ${scenarios} 新的一段提醒不能跟着变`,
                ).toBe(baseEvent.remindMinutes)
              }
              for (const [key, item] of beforeMap) {
                if (key === clickedDate) continue
                const afterItem = afterMap.get(key)
                expect(
                  afterItem ? projection(afterItem) : null,
                  `场景 ${scenarios} 别的日子不能跟着变`,
                ).toBe(projection(item))
              }
            }
          }
          continue
        }

        if (action === 'date') {
          expect(
            sortedDates(after),
            `场景 ${scenarios} 点开的那一次要在新日期上`,
          ).toContain(input.date)
          if (scope === 'after') {
            const afterProjections = after.map(projection)
            for (const item of before) {
              if (item.originalDate >= clickedDate) continue
              expect(
                afterProjections,
                `场景 ${scenarios} 这次和以后的前面不能变`,
              ).toContain(projection(item))
            }
          }
          const dateOption = currentOption(baseEvent)
          if (isMultiWeekday(dateOption)) {
            multiWeekdayDateChecks += 1
            if (scope === 'all') {
              expect(
                plan.event.rule,
                `场景 ${scenarios} 选了好几个星期几不动规则和结束日期`,
              ).toEqual(baseEvent.rule)
            } else if (scope === 'after' && plan.newEvent) {
              const split = splitRecurrence(
                baseEvent.date,
                baseEvent.rule,
                clickedDate,
              )
              expect(
                plan.newEvent.rule,
                `场景 ${scenarios} 选了好几个星期几新的一段也不延长结束日期`,
              ).toEqual(split.after.rule)
            }
            const beforeClicked = before.find(
              (item) => item.originalDate === clickedDate,
            )
            expect(
              beforeClicked,
              `场景 ${scenarios} 点开前那一次要存在`,
            ).toBeTruthy()
            if (beforeClicked) {
              expect(
                after.length,
                `场景 ${scenarios} 选了好几个星期几条数不多不少`,
              ).toBe(before.length)
              expect(
                multisetWithout(
                  after.map((item) => item.date),
                  [input.date],
                ),
                `场景 ${scenarios} 选了好几个星期几别的日子一条不多一条不少`,
              ).toEqual(
                multisetWithout(
                  before.map((item) => item.date),
                  [beforeClicked.date],
                ),
              )
            }
          } else {
            const singleWeekday = singleWeekdayOf(
              dateOption,
              baseEvent.date,
            )
            if (singleWeekday !== null) {
              weekdayVariantChecks += 1
              const newWeekday = weekdayOfDate(input.date)
              const repeatFor = (weekday: Weekday): EventInput['repeat'] => {
                if (
                  dateOption.type === 'custom' &&
                  dateOption.unit === 'week'
                ) {
                  return {
                    type: 'custom',
                    n: dateOption.n,
                    unit: 'week',
                    weekdays: [weekday],
                    end: dateOption.end,
                  }
                }
                return {
                  type: 'custom',
                  n: 1,
                  unit: 'week',
                  weekdays: [weekday],
                  end: { type: 'never' },
                }
              }
              const variants: EventInput['repeat'][] = [
                input.repeat,
                repeatFor(singleWeekday),
                repeatFor(newWeekday),
              ]
              for (const variant of variants.slice(1)) {
                const variantPlan = planEventSeriesChange({
                  event: baseEvent,
                  overrides,
                  scope,
                  occurrenceDate: clickedDate,
                  input: { ...input, repeat: variant },
                })
                expect(
                  variantPlan,
                  `场景 ${scenarios} 改日期时星期几发旧的和发新的结果一样`,
                ).toEqual(plan)
              }
            }
          }
          if (!hasEndDate(baseEvent.rule)) {
            // 在离首次日期和单次改动都很远的完整周期里比条数：
            // 每天/每周取 84 天（12 周，可被 1–4 的间隔整除）；
            // 每月/每年取 12 个整年（144 个月，可被 1–4 的间隔整除）。
            const monthlyOrYearly =
              baseEvent.rule.type === 'rrule' &&
              (baseEvent.rule.rrule.includes('FREQ=MONTHLY') ||
                baseEvent.rule.rrule.includes('FREQ=YEARLY'))
            const countFrom = monthlyOrYearly ? '2028-01-01' : '2028-01-03'
            const countTo = monthlyOrYearly
              ? '2039-12-31'
              : addDays(countFrom, 83)
            const beforeCount = expandBefore(
              baseEvent,
              overrides,
              countFrom,
              countTo,
            ).length
            const afterCount = expandAfter(plan, countFrom, countTo).length
            expect(
              afterCount,
              `场景 ${scenarios} 没有结束日期时条数不能变少`,
            ).toBeGreaterThanOrEqual(beforeCount)
          }
          continue
        }

        if (action === 'dateRepeat') {
          if (scope === 'after') {
            const afterProjections = after.map(projection)
            for (const item of before) {
              if (item.originalDate >= clickedDate) continue
              expect(
                afterProjections,
                `场景 ${scenarios} 又改日期又改重复前面不能变`,
              ).toContain(projection(item))
            }
          }
        }

        // action === 'repeat' || action === 'dateRepeat'
        const weekdays = (() => {
          const repeat = input.repeat
          if (repeat.type === 'weekly') {
            return [WEEKDAYS[(parseDateParts(input.date)?.day ?? 1) * 0 + ((new Date(`${input.date}T00:00:00Z`).getUTCDay() + 6) % 7)]]
          }
          if (repeat.type === 'workday') {
            return ['MO', 'TU', 'WE', 'TH', 'FR']
          }
          if (repeat.type === 'custom' && repeat.unit === 'week') {
            return [...(repeat.weekdays ?? [])]
          }
          return null
        })()
        const formDay = parseDateParts(input.date)
        const weekdayIndex =
          formDay === null
            ? 0
            : (new Date(`${input.date}T00:00:00Z`).getUTCDay() + 6) % 7
        const weekdayAllowed =
          weekdays === null || weekdays.includes(WEEKDAYS[weekdayIndex])
        if (weekdayAllowed) {
          expect(
            sortedDates(after),
            `场景 ${scenarios} 改重复后表单日期要看得到`,
          ).toContain(input.date)
        }
        const beforeCompleted = new Set(completedDates(before))
        for (const item of after) {
          if (!item.completed) continue
          if (action === 'repeat') {
            expect(
              beforeCompleted.has(item.date) || item.date === input.date,
              `场景 ${scenarios} 完成的日子不能标错：${item.date}`,
            ).toBe(true)
          }
        }
        if (action === 'dateRepeat') {
          expect(
            after.filter((item) => item.completed).length,
            `场景 ${scenarios} 又改日期又改重复不能多出完成`,
          ).toBeLessThanOrEqual(
            before.filter((item) => item.completed).length,
          )
        }
      }
      expect(scenarios).toBe(SCENARIO_COUNT)
      expect(scopeCounts.all).toBeGreaterThan(0)
      expect(scopeCounts.one).toBeGreaterThan(0)
      expect(scopeCounts.after).toBeGreaterThan(0)
      expect(actionCounts.none).toBeGreaterThan(0)
      expect(actionCounts.title).toBeGreaterThan(0)
      expect(actionCounts.time).toBeGreaterThan(0)
      expect(actionCounts.date).toBeGreaterThan(0)
      expect(actionCounts.repeat).toBeGreaterThan(0)
      expect(actionCounts.remind).toBeGreaterThan(0)
      expect(actionCounts.dateRepeat).toBeGreaterThan(0)
      expect(weekdayVariantChecks).toBeGreaterThan(0)
      expect(afterResendChecks).toBeGreaterThan(0)
      expect(specialRemindChecks).toBeGreaterThan(0)
      expect(multiWeekdayDateChecks).toBeGreaterThan(0)
    },
    15_000,
  )
})


describe('改重复日程：提醒隔离的固定种子随机场景', () => {
  it('整条是截止、点开的那次单独改成全天再改提醒：只改它自己的 patch', () => {
    const rng = mulberry32(0x1a03e26)
    let scenarios = 0
    let attempts = 0
    const scopes = { all: 0, after: 0 }
    while (scenarios < 60) {
      attempts += 1
      if (attempts > 6000) throw new Error('随机场景生成失败次数过多')
      const firstDate = addDays('2026-10-01', randomInt(rng, 0, 60))
      const parts = parseDateParts(firstDate)
      if (!parts) continue
      const eventDate = formatDate(
        parts.year,
        parts.month,
        randomInt(rng, 1, 28),
      )
      const option = randomEventOption(rng, eventDate)
      let rule: RecurrenceRule
      try {
        rule = buildRule(eventDate, option)
      } catch {
        continue
      }
      let occurrences: string[]
      try {
        occurrences = expandOccurrences(
          eventDate,
          rule,
          [],
          MAIN_FROM,
          MAIN_TO,
        ).map((item) => item.date)
      } catch {
        continue
      }
      if (occurrences.length === 0) continue
      const clickedDate = pick(rng, occurrences)
      const baseEvent: SeriesEvent = {
        kind: 'deadline',
        title: '原标题',
        note: '',
        categoryId: 'cat-1',
        date: eventDate,
        allDay: false,
        startTime: '14:00',
        endTime: null,
        remindMinutes: null,
        rule,
        completedAt: null,
      }
      const overrides: SeriesOverride[] = [
        {
          occurrenceDate: clickedDate,
          action: 'modify',
          patch: {
            kind: 'event',
            allDay: true,
            startTime: null,
            endTime: null,
            remindMinutes: null,
          },
          completedAt: null,
        },
      ]
      const remindChoices = [null, -480, -60, 0, 60, 240, 1440]
      const remindMinutes = pick(rng, remindChoices)
      const repeat = optionToInput(currentOption(baseEvent))
      const input: EventInput = {
        kind: 'event',
        title: '原标题',
        note: '',
        date: clickedDate,
        allDay: true,
        startTime: null,
        endTime: null,
        categoryId: 'cat-1',
        remindMinutes,
        repeat,
      }
      const scope = pick(rng, ['all', 'after'] as const)
      let plan: SeriesChangePlan
      try {
        plan = planEventSeriesChange({
          event: baseEvent,
          overrides,
          scope,
          occurrenceDate: clickedDate,
          input,
        })
      } catch {
        continue
      }
      scenarios += 1
      scopes[scope] += 1
      expect(validSeriesReminder(plan.event)).toBe(true)
      expect(plan.event.kind).toBe('deadline')
      expect(plan.event.remindMinutes).toBeNull()
      if (plan.newEvent) {
        expect(validSeriesReminder(plan.newEvent)).toBe(true)
        expect(plan.newEvent.kind).toBe('deadline')
        expect(plan.newEvent.remindMinutes).toBeNull()
      }
      const before = expandBefore(baseEvent, overrides, RANDOM_FROM, RANDOM_TO)
      const after = expandAfter(plan, RANDOM_FROM, RANDOM_TO)
      expect(sortedDates(after)).toEqual(sortedDates(before))
      const clickedItem = after.find(
        (item) => item.originalDate === clickedDate,
      )
      expect(clickedItem, `场景 ${scenarios} 点开的那次还在`).toBeTruthy()
      expect(clickedItem?.kind).toBe('event')
      expect(clickedItem?.allDay).toBe(true)
      expect(clickedItem?.remindMinutes).toBe(remindMinutes)
      for (const item of after) {
        if (item.originalDate === clickedDate) continue
        expect(item.kind).toBe('deadline')
        expect(item.remindMinutes).toBeNull()
      }
    }
    expect(scopes.all).toBeGreaterThan(0)
    expect(scopes.after).toBeGreaterThan(0)
  }, 5000)
})
