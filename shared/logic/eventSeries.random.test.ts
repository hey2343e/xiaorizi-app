/**
 * 固定种子的随机场景测试：随机生成重复规则、单次删除/完成/改标题/改日期，
 * 再随机选范围改动，比较 expandCalendar 展开前后的结果。
 */

import { describe, expect, it } from 'vitest'
import { addDays, addMonths, formatDate, parseDateParts } from './dateTime.ts'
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
  firstOccurrence,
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
import type { EventInput, EventPatch } from '../schemas/event.ts'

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

function selectedWeekdayKey(
  option: RecurrenceOption,
  referenceDate: string,
): string | null {
  if (option.type === 'weekly') return weekdayOfDate(referenceDate)
  if (option.type === 'workday') return 'MO,TU,WE,TH,FR'
  if (option.type === 'custom' && option.unit === 'week') {
    return [...(option.weekdays ?? [])].sort().join(',')
  }
  return null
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

        // 「这次和以后」存好再发一次不在这里比较：同一份结果和自己比没有意义，
        // 由 worker/events.test.ts 的 E29 覆盖。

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
        const baseWeekdayKey = selectedWeekdayKey(
          currentOption(baseEvent),
          baseEvent.date,
        )
        const inputWeekdayKey = selectedWeekdayKey(
          input.repeat,
          input.date,
        )
        const targetEvent = plan.newEvent ?? plan.event
        const targetId = plan.newEvent ? 'e2' : 'e'
        const targetOverrides = plan.newEvent
          ? (plan.newOverrides ?? [])
          : plan.overrides
        const targetItems = expandCalendar(
          [eventSource(targetId, targetEvent)],
          targetOverrides.map((item) => overrideSource(targetId, item)),
          RANDOM_FROM,
          RANDOM_TO,
        )
        if (baseWeekdayKey === inputWeekdayKey) {
          const clickedVisible = targetItems.some(
            (item) =>
              item.date === input.date &&
              (item.originalDate === clickedDate ||
                item.originalDate === input.date),
          )
          expect(
            clickedVisible,
            `场景 ${scenarios} 星期几没变：表单日期要看得到点开的那次`,
          ).toBe(true)
        } else {
          const expectedFirst =
            input.repeat.type === 'none'
              ? input.date
              : firstOccurrence(
                  input.date,
                  buildRule(input.date, input.repeat),
                )
          const actualFirst = expandOccurrences(
            targetEvent.date,
            targetEvent.rule,
            [],
            input.date,
            RANDOM_TO,
          )[0]?.date
          expect(
            actualFirst,
            `场景 ${scenarios} 星期几变了：第一次是表单日期当天或以后第一个轮得到的日子`,
          ).toBe(expectedFirst)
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

describe('改重复日程：日期和重复一起改的固定种子随机场景', () => {
  const PAIR_KINDS = [
    'daily',
    'workday',
    'weekly',
    'monthly',
    'yearly',
    'customDay',
    'customWeek',
    'customMonth',
    'customYear',
  ] as const
  type PairKind = (typeof PAIR_KINDS)[number]
  const SOURCE_FROM = '2025-10-01'
  const SOURCE_TO = '2026-05-31'
  const MAIN_FROM = '2026-06-01'
  const MAIN_TO = '2027-07-31'
  const BASE_FROM = '2025-09-01'
  const BASE_TO = '2027-09-30'
  const CLICK_MARK = '点开前单独改过'

  function testDayNumber(date: string): number {
    const parts = parseDateParts(date)
    if (!parts) throw new Error('日期不对')
    return Math.round(Date.UTC(parts.year, parts.month - 1, parts.day) / 86_400_000)
  }

  function testDiffDays(first: string, second: string): number {
    return testDayNumber(first) - testDayNumber(second)
  }

  function testMonthDiff(first: string, second: string): number {
    const a = parseDateParts(first)
    const b = parseDateParts(second)
    if (!a || !b) throw new Error('日期不对')
    return (a.year - b.year) * 12 + (a.month - b.month)
  }

  function familyOfOption(option: RecurrenceOption): string {
    if (option.type === 'daily') return 'day'
    if (
      option.type === 'weekly' ||
      option.type === 'workday' ||
      (option.type === 'custom' && option.unit === 'week')
    ) {
      return 'week'
    }
    if (
      option.type === 'monthly' ||
      (option.type === 'custom' && option.unit === 'month')
    ) {
      return 'month'
    }
    if (
      option.type === 'yearly' ||
      (option.type === 'custom' && option.unit === 'year')
    ) {
      return 'year'
    }
    if (option.type === 'custom' && option.unit === 'day') return 'day'
    return 'none'
  }

  function intervalOfOption(option: RecurrenceOption): number {
    return option.type === 'custom' ? option.n : 1
  }

  function endKeyOfOption(option: RecurrenceOption): string {
    if (option.type !== 'custom') return 'never'
    if (option.end.type === 'until') return `until:${option.end.date}`
    if (option.end.type === 'count') return `count:${option.end.count}`
    return 'never'
  }

  function weekdaysOfOption(
    option: RecurrenceOption,
    referenceDate: string,
  ): Weekday[] {
    if (option.type === 'weekly') return [weekdayOfDate(referenceDate)]
    if (option.type === 'workday') return ['MO', 'TU', 'WE', 'TH', 'FR']
    if (option.type === 'custom' && option.unit === 'week') {
      return [...(option.weekdays ?? [])].sort()
    }
    return []
  }

  interface ShapeCheck {
    shapeUnchanged: boolean
    specialOldWeekday: boolean
    seriesShift: boolean
    family: string
    currentWeekdays: Weekday[]
  }

  function checkShapeIndependent(
    baseEvent: SeriesEvent,
    input: EventInput,
    visibleDate: string,
  ): ShapeCheck {
    const current = currentOption(baseEvent)
    const incoming = input.repeat
    const dateChanged = visibleDate !== input.date
    const family = familyOfOption(current)
    const incomingFamily = familyOfOption(incoming)
    if (family === 'none' || family !== incomingFamily) {
      return {
        shapeUnchanged: false,
        specialOldWeekday: false,
        seriesShift: false,
        family,
        currentWeekdays: [],
      }
    }
    const settingsSame =
      intervalOfOption(current) === intervalOfOption(incoming) &&
      endKeyOfOption(current) === endKeyOfOption(incoming)
    if (family === 'week') {
      const cur = weekdaysOfOption(current, baseEvent.date)
      const inc = weekdaysOfOption(incoming, input.date)
      let shifted = cur
      let specialOldWeekday = false
      if (dateChanged && cur.length === 1) {
        const oldWeekday = cur[0]
        const newWeekday = weekdayOfDate(input.date)
        if (inc.length === 1 && inc[0] === oldWeekday) {
          if (newWeekday === oldWeekday) {
            // 日期挪了整整一周或几周，新日期还是原来那个星期几：整个跟着挪。
            return {
              shapeUnchanged: true,
              specialOldWeekday: false,
              seriesShift: true,
              family,
              currentWeekdays: cur,
            }
          }
          if (settingsSame) {
            // E28：没动别的重复设置时，星期几跟着新日期变。
            return {
              shapeUnchanged: true,
              specialOldWeekday: false,
              seriesShift: true,
              family,
              currentWeekdays: cur,
            }
          }
          shifted = [oldWeekday]
          specialOldWeekday = true
        } else {
          shifted = [newWeekday]
        }
      }
      const shapeUnchanged = shifted.every((weekday) =>
        inc.includes(weekday),
      )
      const seriesShift =
        shapeUnchanged &&
        dateChanged &&
        !specialOldWeekday &&
        cur.length === 1
      return {
        shapeUnchanged,
        specialOldWeekday,
        seriesShift,
        family,
        currentWeekdays: cur,
      }
    }
    if (family === 'month' || family === 'year') {
      const currentDay =
        current.type === 'monthly' ||
        current.type === 'yearly' ||
        (current.type === 'custom' &&
          (current.unit === 'month' || current.unit === 'year'))
          ? (current.monthday ?? (parseDateParts(baseEvent.date)?.day ?? 1))
          : 1
      const shiftedDay = dateChanged
        ? (parseDateParts(input.date)?.day ?? 1)
        : currentDay
      const incomingDay =
        incoming.type === 'monthly' ||
        incoming.type === 'yearly' ||
        (incoming.type === 'custom' &&
          (incoming.unit === 'month' || incoming.unit === 'year'))
          ? incoming.monthday
          : undefined
      const daySame =
        incomingDay === undefined ||
        incomingDay === shiftedDay ||
        (dateChanged && incomingDay === currentDay)
      // 没动日期就不比月份（docs/04）：按年只看几号，月份跟着首次日期走。
      const shapeUnchanged = daySame
      return {
        shapeUnchanged,
        specialOldWeekday: false,
        seriesShift: shapeUnchanged && dateChanged,
        family,
        currentWeekdays: [],
      }
    }
    return {
      shapeUnchanged: true,
      specialOldWeekday: false,
      seriesShift: dateChanged,
      family,
      currentWeekdays: [],
    }
  }

  function oldOccurrenceOrdinal(
    firstDate: string,
    rule: RecurrenceRule,
    date: string,
  ): number {
    return expandOccurrences(
      firstDate,
      rule,
      [],
      firstDate,
      date,
    ).filter((item) => item.date <= date).length
  }

  function nthOccurrenceDate(
    firstDate: string,
    rule: RecurrenceRule,
    ordinal: number,
  ): string | null {
    const items = expandOccurrences(
      firstDate,
      rule,
      [],
      firstDate,
      addDays(firstDate, 2600),
    )
    return items[ordinal - 1]?.date ?? null
  }

  function movedDayForOverride(params: {
    baseEvent: SeriesEvent
    segmentFirst: string
    clickedDate: string
    input: EventInput
    overrideDate: string
    shape: ShapeCheck
  }): string {
    const {
      baseEvent,
      segmentFirst,
      clickedDate,
      input,
      overrideDate,
      shape,
    } = params
    if (!shape.seriesShift) return overrideDate
    const option = currentOption(baseEvent)
    if (shape.family === 'day') {
      const delta = testDiffDays(input.date, clickedDate)
      return addDays(overrideDate, delta)
    }
    if (shape.family === 'week') {
      const actualFirst =
        firstOccurrence(segmentFirst, baseEvent.rule) ?? segmentFirst
      const delta = testDiffDays(input.date, clickedDate)
      const newFirst = addDays(actualFirst, delta)
      const newWeekday = weekdayOfDate(input.date)
      let shiftedOption: RecurrenceOption
      if (option.type === 'weekly') {
        shiftedOption = { type: 'weekly' }
      } else if (option.type === 'custom' && option.unit === 'week') {
        shiftedOption = {
          type: 'custom',
          n: option.n,
          unit: 'week',
          weekdays: [newWeekday],
          end: option.end,
        }
      } else {
        shiftedOption = { type: 'weekly' }
      }
      const newRule = buildRule(newFirst, shiftedOption)
      const ordinal = oldOccurrenceOrdinal(
        segmentFirst,
        baseEvent.rule,
        overrideDate,
      )
      return (
        nthOccurrenceDate(newFirst, newRule, ordinal) ?? overrideDate
      )
    }
    const isYearly = shape.family === 'year'
    const clickedParts = parseDateParts(clickedDate)
    const baseParts = parseDateParts(segmentFirst)
    if (!clickedParts || !baseParts) return overrideDate
    const newFirst = isYearly
      ? addMonths(
          input.date,
          -(clickedParts.year - baseParts.year) * 12,
        )
      : addMonths(input.date, -testMonthDiff(clickedDate, segmentFirst))
    const day = parseDateParts(input.date)?.day ?? 1
    const firstDay = parseDateParts(newFirst)?.day ?? 1
    const keepMonthday = day !== firstDay
    let shiftedOption: RecurrenceOption
    if (option.type === 'monthly') {
      shiftedOption = keepMonthday
        ? { type: 'monthly', monthday: day }
        : { type: 'monthly' }
    } else if (option.type === 'yearly') {
      shiftedOption = keepMonthday
        ? { type: 'yearly', monthday: day }
        : { type: 'yearly' }
    } else if (
      option.type === 'custom' &&
      (option.unit === 'month' || option.unit === 'year')
    ) {
      shiftedOption = keepMonthday
        ? {
            type: 'custom',
            n: option.n,
            unit: option.unit,
            monthday: day,
            end: option.end,
          }
        : {
            type: 'custom',
            n: option.n,
            unit: option.unit,
            end: option.end,
          }
    } else {
      return overrideDate
    }
    const newRule = buildRule(newFirst, shiftedOption)
    const ordinal = oldOccurrenceOrdinal(
      segmentFirst,
      baseEvent.rule,
      overrideDate,
    )
    return nthOccurrenceDate(newFirst, newRule, ordinal) ?? overrideDate
  }

  function occursOnTarget(
    targetEvent: SeriesEvent,
    date: string,
  ): boolean {
    if (targetEvent.rule.type === 'none') return targetEvent.date === date
    try {
      return (
        expandOccurrences(
          targetEvent.date,
          targetEvent.rule,
          [],
          date,
          date,
        ).length > 0
      )
    } catch {
      return false
    }
  }

  function randomEndForPair(
    rng: () => number,
    formDate: string,
    source: boolean,
  ): RecurrenceEnd {
    const roll = rng()
    if (roll < 0.55) return { type: 'never' }
    if (roll < 0.8) {
      return {
        type: 'count',
        count: source ? randomInt(rng, 3, 10) : randomInt(rng, 2, 6),
      }
    }
    return {
      type: 'until',
      date: addDays(
        formDate,
        source ? randomInt(rng, 300, 700) : randomInt(rng, 40, 400),
      ),
    }
  }

  function randomOptionForKind(
    rng: () => number,
    kind: PairKind,
    formDate: string,
    source: boolean,
  ): RecurrenceOption {
    if (kind === 'daily') return { type: 'daily' }
    if (kind === 'workday') return { type: 'workday' }
    if (kind === 'weekly') return { type: 'weekly' }
    if (kind === 'monthly') return { type: 'monthly' }
    if (kind === 'yearly') return { type: 'yearly' }
    const end = randomEndForPair(rng, formDate, source)
    if (kind === 'customDay') {
      return { type: 'custom', n: randomInt(rng, 1, 3), unit: 'day', end }
    }
    if (kind === 'customMonth') {
      return { type: 'custom', n: randomInt(rng, 1, 3), unit: 'month', end }
    }
    if (kind === 'customYear') {
      return { type: 'custom', n: randomInt(rng, 1, 3), unit: 'year', end }
    }
    const count = randomInt(rng, 1, 4)
    const pool = [...WEEKDAYS]
    const weekdays: Weekday[] = []
    for (let index = 0; index < count; index += 1) {
      weekdays.push(pool.splice(Math.floor(rng() * pool.length), 1)[0])
    }
    weekdays.sort(
      (first, second) => WEEKDAYS.indexOf(first) - WEEKDAYS.indexOf(second),
    )
    return {
      type: 'custom',
      n: randomInt(rng, 1, 3),
      unit: 'week',
      weekdays,
      end,
    }
  }

  it(
    '每种重复互相改都覆盖，日期和重复一起改时单次改动和完成按规则跟着走',
    () => {
      const rng = mulberry32(0x1a03e50)
      const seenPairs = new Set<string>()
      const counters = {
        shapeUnchangedAll: 0,
        shapeUnchangedAfter: 0,
        shapeChangedAll: 0,
        shapeChangedAfter: 0,
        clickedOnFormDate: 0,
        preservedCancel: 0,
        preservedComplete: 0,
        preservedTitle: 0,
        preservedMoved: 0,
        noExtraComplete: 0,
        afterBeforeUnchanged: 0,
        shapeChangedAfterNoEarly: 0,
      }
      let scenarioIndex = 0

      for (const sourceKind of PAIR_KINDS) {
        for (const targetKind of PAIR_KINDS) {
          for (const scope of ['all', 'after'] as const) {
            let created = false
            for (let attempt = 0; attempt < 120 && !created; attempt += 1) {
              const srcDay = randomInt(
                rng,
                0,
                testDiffDays(SOURCE_TO, SOURCE_FROM),
              )
              const srcDate = addDays(SOURCE_FROM, srcDay)
              const srcParts = parseDateParts(srcDate)
              if (!srcParts) continue
              const eventDate = formatDate(
                srcParts.year,
                srcParts.month,
                randomInt(rng, 1, 28),
              )
              const sourceOption = randomOptionForKind(
                rng,
                sourceKind,
                eventDate,
                true,
              )
              let rule: RecurrenceRule
              try {
                rule = buildRule(eventDate, sourceOption)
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
                  BASE_FROM,
                  BASE_TO,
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
              const candidatesForClick =
                scope === 'after'
                  ? mainOccurrences.filter(
                      (date) => date !== occurrenceList[0],
                    )
                  : mainOccurrences
              if (candidatesForClick.length === 0) continue
              const clickedDate = pick(rng, candidatesForClick)
              const otherCandidates = occurrenceList.filter(
                (date) => date !== clickedDate,
              )
              const overrideCount = Math.min(
                randomInt(rng, 2, 4),
                otherCandidates.length,
              )
              const overrides: SeriesOverride[] = []
              const used = new Set<string>([clickedDate])
              for (let index = 0; index < overrideCount; index += 1) {
                let candidate = pick(rng, otherCandidates)
                let guard = 0
                while (used.has(candidate) && guard < 20) {
                  candidate = pick(rng, otherCandidates)
                  guard += 1
                }
                if (used.has(candidate)) continue
                used.add(candidate)
                const type = (scenarioIndex + index) % 4
                if (type === 0) {
                  overrides.push({
                    occurrenceDate: candidate,
                    action: 'cancel',
                    patch: {},
                    completedAt: null,
                  })
                } else if (type === 1) {
                  overrides.push({
                    occurrenceDate: candidate,
                    action: 'modify',
                    patch: {},
                    completedAt: `${candidate}T01:00:00.000Z`,
                  })
                } else if (type === 2) {
                  overrides.push({
                    occurrenceDate: candidate,
                    action: 'modify',
                    patch: { title: `单次${index}` },
                    completedAt: null,
                  })
                } else {
                  const delta =
                    randomInt(rng, 1, 4) * (rng() < 0.5 ? -1 : 1)
                  overrides.push({
                    occurrenceDate: candidate,
                    action: 'modify',
                    patch: { date: addDays(candidate, delta) },
                    completedAt: null,
                  })
                }
              }
              const clickRoll = rng()
              const clickPatch: EventPatch = { title: CLICK_MARK }
              let clickCompleted: string | null = null
              if (clickRoll >= 0.25 && clickRoll < 0.5) {
                clickCompleted = `${clickedDate}T02:00:00.000Z`
              } else if (clickRoll >= 0.5 && clickRoll < 0.75) {
                const delta =
                  randomInt(rng, 1, 4) * (rng() < 0.5 ? -1 : 1)
                clickPatch.date = addDays(clickedDate, delta)
              } else if (clickRoll >= 0.75) {
                const delta =
                  randomInt(rng, 1, 4) * (rng() < 0.5 ? -1 : 1)
                clickPatch.date = addDays(clickedDate, delta)
                if (rng() < 0.5) {
                  clickCompleted = `${clickedDate}T02:00:00.000Z`
                }
              }
              overrides.push({
                occurrenceDate: clickedDate,
                action: 'modify',
                patch: clickPatch,
                completedAt: clickCompleted,
              })

              const visible = visibleClicked(
                baseEvent,
                overrides,
                clickedDate,
              )
              const input = baseInput(baseEvent, visible)
              const dateDeltas = [-5, -4, -3, -2, -1, 1, 2, 3, 4, 5]
              input.date = addDays(visible.date, pick(rng, dateDeltas))
              const targetOption = randomOptionForKind(
                rng,
                targetKind,
                input.date,
                false,
              )
              input.repeat = optionToInput(targetOption)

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
              if (scope === 'after' && plan.scope !== 'after') continue

              scenarioIndex += 1
              created = true
              seenPairs.add(`${sourceKind}->${targetKind}`)

              const shape = checkShapeIndependent(
                baseEvent,
                input,
                visible.date,
              )
              if (shape.shapeUnchanged) {
                if (scope === 'all') counters.shapeUnchangedAll += 1
                else counters.shapeUnchangedAfter += 1
              } else {
                if (scope === 'all') counters.shapeChangedAll += 1
                else counters.shapeChangedAfter += 1
              }

              const before = expandBefore(
                baseEvent,
                overrides,
                BASE_FROM,
                BASE_TO,
              )
              if (scope === 'after' && plan.scope === 'after') {
                const expectedBefore = before
                  .filter((item) => item.originalDate < clickedDate)
                  .map(projection)
                  .sort()
                const actualBefore = expandCalendar(
                  [eventSource('e', plan.event)],
                  plan.overrides.map((item) =>
                    overrideSource('e', item),
                  ),
                  BASE_FROM,
                  BASE_TO,
                )
                  .map(projection)
                  .sort()
                expect(
                  actualBefore,
                  `场景 ${scenarioIndex} ${sourceKind}->${targetKind} 这次和以后前面不能变`,
                ).toEqual(expectedBefore)
                counters.afterBeforeUnchanged += 1
              }

              const targetEvent = plan.newEvent ?? plan.event
              const targetOverrides = plan.newEvent
                ? (plan.newOverrides ?? [])
                : plan.overrides
              const targetItems = expandCalendar(
                [eventSource('t', targetEvent)],
                targetOverrides.map((item) =>
                  overrideSource('t', item),
                ),
                BASE_FROM,
                BASE_TO,
              )

              const clickedBefore = overrides.find(
                (item) => item.occurrenceDate === clickedDate,
              )
              const clickedItem = targetItems.find(
                (item) => item.title === CLICK_MARK,
              )
              if (!shape.shapeUnchanged && scope === 'after') {
                const movedOverrideDates = new Set(
                  overrides
                    .filter(
                      (item) =>
                        item.occurrenceDate !== clickedDate &&
                        item.patch.date !== undefined,
                    )
                    .map((item) => item.occurrenceDate),
                )
                for (const item of targetItems) {
                  if (item.date >= input.date) continue
                  if (movedOverrideDates.has(item.originalDate)) continue
                  expect(
                    item.date >= input.date,
                    `场景 ${scenarioIndex} ${sourceKind}->${targetKind} 样子变了的新一段不能早于表单日期`,
                  ).toBe(true)
                }
                counters.shapeChangedAfterNoEarly += 1
              }
              if (shape.shapeUnchanged) {
                expect(
                  clickedItem,
                  `场景 ${scenarioIndex} ${sourceKind}->${targetKind} 样子没变时点开的那次要在`,
                ).toBeTruthy()
                expect(
                  clickedItem?.date,
                  `场景 ${scenarioIndex} ${sourceKind}->${targetKind} 点开的那次一定在表单日期上`,
                ).toBe(input.date)
                if (shape.seriesShift) {
                  expect(
                    clickedItem?.originalDate,
                    `场景 ${scenarioIndex} 点开的那次跟着系列挪到表单日期`,
                  ).toBe(input.date)
                } else {
                  expect(
                    clickedItem?.originalDate,
                    `场景 ${scenarioIndex} 点开的那次只挪它自己`,
                  ).toBe(clickedDate)
                }
                expect(
                  targetItems.filter(
                    (item) =>
                      item.originalDate === clickedItem?.originalDate,
                  ).length,
                  `场景 ${scenarioIndex} 只有点开的那条从那天来`,
                ).toBe(1)
                counters.clickedOnFormDate += 1
              }

              const expectedCompleted = new Set<string>()
              for (const override of overrides) {
                if (override.occurrenceDate === clickedDate) continue
                const movedDay = movedDayForOverride({
                  baseEvent,
                  segmentFirst:
                    scope === 'after' ? clickedDate : baseEvent.date,
                  clickedDate,
                  input,
                  overrideDate: override.occurrenceDate,
                  shape,
                })
                const occurs = occursOnTarget(targetEvent, movedDay)
                const targetItem = targetItems.find(
                  (item) => item.originalDate === movedDay,
                )
                if (override.action === 'cancel') {
                  if (occurs) {
                    expect(
                      targetItem,
                      `场景 ${scenarioIndex} ${sourceKind}->${targetKind} 删除要留在 ${movedDay}`,
                    ).toBeUndefined()
                    counters.preservedCancel += 1
                  }
                  continue
                }
                if (!occurs) {
                  expect(
                    targetItem,
                    `场景 ${scenarioIndex} ${sourceKind}->${targetKind} 新重复里不发生的那天要去掉`,
                  ).toBeUndefined()
                  continue
                }
                expect(
                  targetItem,
                  `场景 ${scenarioIndex} ${sourceKind}->${targetKind} 单次改动要在 ${movedDay}`,
                ).toBeTruthy()
                if (override.completedAt !== null && override.completedAt !== undefined) {
                  expect(
                    targetItem?.completed,
                    `场景 ${scenarioIndex} ${sourceKind}->${targetKind} 完成要留在 ${movedDay}`,
                  ).toBe(true)
                  expectedCompleted.add(movedDay)
                  counters.preservedComplete += 1
                }
                if (override.patch.title !== undefined) {
                  expect(
                    targetItem?.title,
                    `场景 ${scenarioIndex} ${sourceKind}->${targetKind} 单独改过的标题要留在 ${movedDay}`,
                  ).toBe(override.patch.title)
                  counters.preservedTitle += 1
                }
                if (override.patch.date !== undefined) {
                  expect(
                    targetItem?.date,
                    `场景 ${scenarioIndex} ${sourceKind}->${targetKind} 单独挪过的日子要留在 ${movedDay}`,
                  ).toBe(override.patch.date)
                  counters.preservedMoved += 1
                }
              }
              const clickedHasCompletion =
                clickedBefore?.completedAt !== null &&
                clickedBefore?.completedAt !== undefined
              if (clickedHasCompletion && clickedItem) {
                expectedCompleted.add(clickedItem.originalDate)
              }
              const actualCompleted = targetItems
                .filter((item) => item.completed)
                .map((item) => item.originalDate)
                .sort()
              expect(
                actualCompleted,
                `场景 ${scenarioIndex} ${sourceKind}->${targetKind} 不能凭空多出完成`,
              ).toEqual([...expectedCompleted].sort())
              counters.noExtraComplete += 1
            }
            expect(
              created,
              `${sourceKind}->${targetKind} ${scope} 没生成出场景`,
            ).toBe(true)
          }
        }
      }

      expect(seenPairs.size).toBe(PAIR_KINDS.length * PAIR_KINDS.length)
      expect(counters.shapeUnchangedAll).toBeGreaterThan(0)
      expect(counters.shapeUnchangedAfter).toBeGreaterThan(0)
      expect(counters.shapeChangedAll).toBeGreaterThan(0)
      expect(counters.shapeChangedAfter).toBeGreaterThan(0)
      expect(counters.clickedOnFormDate).toBeGreaterThan(0)
      expect(counters.preservedCancel).toBeGreaterThan(0)
      expect(counters.preservedComplete).toBeGreaterThan(0)
      expect(counters.preservedTitle).toBeGreaterThan(0)
      expect(counters.preservedMoved).toBeGreaterThan(0)
      expect(counters.noExtraComplete).toBeGreaterThan(0)
      expect(counters.afterBeforeUnchanged).toBeGreaterThan(0)
      expect(counters.shapeChangedAfterNoEarly).toBeGreaterThan(0)
    },
    20_000,
  )

  it(
    '只选一个星期几、日期挪了整整一周或几周、又改了每几周或结束次数：整个跟着挪，点开那次在新日期且不是单独挪的',
    () => {
      const rng = mulberry32(0x1a03e51)
      let scenarios = 0
      let forward = 0
      let backward = 0
      for (
        let attempt = 0;
        attempt < 3000 && scenarios < 160;
        attempt += 1
      ) {
        const firstDate = addDays(
          '2026-10-01',
          randomInt(rng, 0, 45),
        )
        const oldWeekday = weekdayOfDate(firstDate)
        const sourceEndRoll = rng()
        const sourceEnd: RecurrenceEnd =
          sourceEndRoll < 0.4
            ? { type: 'never' }
            : sourceEndRoll < 0.7
              ? { type: 'count', count: randomInt(rng, 4, 8) }
              : {
                  type: 'until',
                  date: addDays(firstDate, randomInt(rng, 200, 500)),
                }
        const sourceOption: RecurrenceOption =
          rng() < 0.5
            ? { type: 'weekly' }
            : {
                type: 'custom',
                n: randomInt(rng, 1, 2),
                unit: 'week',
                weekdays: [oldWeekday],
                end: sourceEnd,
              }
        const rule = buildRule(firstDate, sourceOption)
        const eventDate = firstDate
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
        let occurrences: string[]
        try {
          occurrences = expandOccurrences(
            eventDate,
            rule,
            [],
            eventDate,
            addDays(eventDate, 1200),
          ).map((item) => item.date)
        } catch {
          continue
        }
        if (occurrences.length < 2) continue
        const clickable = occurrences.slice(
          1,
          Math.min(occurrences.length, 12),
        )
        const clickedDate = pick(rng, clickable)
        const weeks = randomInt(rng, 1, 3) * (rng() < 0.5 ? 1 : -1)
        const inputDate = addDays(clickedDate, weeks * 7)
        let targetOption: RecurrenceOption
        do {
          const endRoll = rng()
          const end: RecurrenceEnd =
            endRoll < 0.35
              ? { type: 'never' }
              : endRoll < 0.7
                ? { type: 'count', count: randomInt(rng, 2, 6) }
                : {
                    type: 'until',
                    date: addDays(inputDate, randomInt(rng, 120, 500)),
                  }
          targetOption = {
            type: 'custom',
            n: randomInt(rng, 1, 4),
            unit: 'week',
            weekdays: [oldWeekday],
            end,
          }
        } while (
          intervalOfOption(sourceOption) ===
            intervalOfOption(targetOption) &&
          endKeyOfOption(sourceOption) === endKeyOfOption(targetOption)
        )
        const overrides: SeriesOverride[] = [
          {
            occurrenceDate: clickedDate,
            action: 'modify',
            patch: { title: '点开的那次' },
            completedAt: null,
          },
        ]
        const visible = visibleClicked(baseEvent, overrides, clickedDate)
        const input = baseInput(baseEvent, visible)
        input.date = inputDate
        input.repeat = optionToInput(targetOption)
        const plan = planEventSeriesChange({
          event: baseEvent,
          overrides,
          scope: 'after',
          occurrenceDate: clickedDate,
          input,
        })
        scenarios += 1
        if (weeks > 0) forward += 1
        else backward += 1
        expect(plan.scope, `场景 ${scenarios} 这次和以后要拆成两段`).toBe(
          'after',
        )
        const targetEvent = plan.newEvent ?? plan.event
        const targetOverrides = plan.newEvent
          ? (plan.newOverrides ?? [])
          : plan.overrides
        expect(
          targetEvent.date,
          `场景 ${scenarios} 新的一段从新日期开始`,
        ).toBe(inputDate)
        const targetItems = expandCalendar(
          [eventSource('t', targetEvent)],
          targetOverrides.map((item) => overrideSource('t', item)),
          BASE_FROM,
          BASE_TO,
        )
        const clickedItem = targetItems.find(
          (item) => item.title === '点开的那次',
        )
        expect(
          clickedItem,
          `场景 ${scenarios} 点开的那次不能消失`,
        ).toBeTruthy()
        expect(
          clickedItem?.date,
          `场景 ${scenarios} 点开的那次就在新日期上`,
        ).toBe(inputDate)
        expect(
          clickedItem?.originalDate,
          `场景 ${scenarios} 点开的那次是跟着系列挪过去的，不是单独挪的`,
        ).toBe(inputDate)
        const seriesDates = expandOccurrences(
          targetEvent.date,
          targetEvent.rule,
          [],
          BASE_FROM,
          BASE_TO,
        ).map((item) => item.date)
        expect(
          seriesDates[0],
          `场景 ${scenarios} 新的一段从新日期起算`,
        ).toBe(inputDate)
      }
      expect(scenarios).toBe(160)
      expect(forward).toBeGreaterThan(0)
      expect(backward).toBeGreaterThan(0)
    },
    20_000,
  )
})

describe('第 5 次返工随机场景：全部没次数、样子变了', () => {
  it('点开那天被排除掉，之前那次在新重复里也会发生的完成和删除都还在', () => {
    const rng = mulberry32(0x1a03e53)
    let scenarios = 0
    let preservedComplete = 0
    let preservedCancel = 0
    let attempts = 0
    while (scenarios < 200 && attempts < 20_000) {
      attempts += 1
      const firstDate = addDays('2026-10-01', randomInt(rng, 0, 60))
      const parts = parseDateParts(firstDate)
      if (!parts) continue
      const eventDate = formatDate(
        parts.year,
        parts.month,
        randomInt(rng, 1, 28),
      )
      // 源都是按天，换成每周固定某一天：样子变了，且表单日期一般会被排除。
      const option: RecurrenceOption = { type: 'daily' }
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
      let occurrences: string[]
      try {
        occurrences = expandOccurrences(
          eventDate,
          rule,
          [],
          '2026-11-01',
          '2027-03-31',
        ).map((item) => item.date)
      } catch {
        continue
      }
      if (occurrences.length < 3) continue
      const clickedDate = pick(rng, occurrences.slice(1, -1))
      const beforeClicked = occurrences.filter((date) => date < clickedDate)
      if (beforeClicked.length === 0) continue
      const overrides: SeriesOverride[] = []
      for (const date of beforeClicked) {
        if (rng() >= 0.6) continue
        if (rng() < 0.5) {
          overrides.push({
            occurrenceDate: date,
            action: 'cancel',
            patch: {},
            completedAt: null,
          })
        } else {
          overrides.push({
            occurrenceDate: date,
            action: 'modify',
            patch: {},
            completedAt: `${date}T01:00:00.000Z`,
          })
        }
      }
      if (overrides.length === 0) continue
      const visible = visibleClicked(baseEvent, overrides, clickedDate)
      const input = baseInput(baseEvent, visible)
      // 换成一个不包含表单日期星期几的固定星期几，保证点开那天被排除。
      let targetWeekday: Weekday
      do {
        targetWeekday = pick(rng, [...WEEKDAYS])
      } while (targetWeekday === weekdayOfDate(clickedDate))
      input.repeat = {
        type: 'custom',
        n: 1,
        unit: 'week',
        weekdays: [targetWeekday],
        end: { type: 'never' },
      }
      const plan = planEventSeriesChange({
        event: baseEvent,
        overrides,
        scope: 'all',
        occurrenceDate: clickedDate,
        input,
      })
      const targetEvent = plan.newEvent ?? plan.event
      for (const override of overrides) {
        const occurs =
          targetEvent.rule.type === 'none'
            ? targetEvent.date === override.occurrenceDate
            : expandOccurrences(
                targetEvent.date,
                targetEvent.rule,
                [],
                override.occurrenceDate,
                override.occurrenceDate,
              ).length > 0
        if (!occurs) continue
        const kept = plan.overrides.find(
          (item) => item.occurrenceDate === override.occurrenceDate,
        )
        expect(
          kept,
          `场景 ${scenarios} 原来的 ${override.occurrenceDate} 不能没`,
        ).toBeTruthy()
        if (override.action === 'cancel') {
          expect(kept?.action).toBe('cancel')
          preservedCancel += 1
        } else {
          expect(kept?.completedAt).toBe(override.completedAt)
          preservedComplete += 1
        }
      }
      scenarios += 1
    }
    expect(scenarios).toBe(200)
    expect(preservedComplete).toBeGreaterThan(0)
    expect(preservedCancel).toBeGreaterThan(0)
  })
})

describe('第 5 次返工随机场景：只改内容，重复和日期完全不动', () => {
  it('按年、按月、挪到别的月份的，只改标题或备注或时间：日期和完成都完全一样，不报错', () => {
    const rng = mulberry32(0x1a03e55)
    let scenarios = 0
    let yearly = 0
    let monthly = 0
    let movedToOtherMonth = 0
    const families: Array<'monthly' | 'yearly' | 'customMonth' | 'customYear'> =
      ['monthly', 'yearly', 'customMonth', 'customYear']
    while (scenarios < 160) {
      const family = pick(rng, families)
      const firstDate = addDays('2025-01-01', randomInt(rng, 0, 365))
      const parts = parseDateParts(firstDate)
      if (!parts) continue
      const eventDate = formatDate(
        parts.year,
        parts.month,
        randomInt(rng, 1, 28),
      )
      const option: RecurrenceOption =
        family === 'monthly'
          ? { type: 'monthly' }
          : family === 'yearly'
            ? { type: 'yearly' }
            : family === 'customMonth'
              ? { type: 'custom', n: randomInt(rng, 1, 3), unit: 'month', end: { type: 'never' } }
              : { type: 'custom', n: randomInt(rng, 1, 3), unit: 'year', end: { type: 'never' } }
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
      let occurrences: string[]
      try {
        occurrences = expandOccurrences(
          eventDate,
          rule,
          [],
          '2025-01-01',
          '2028-12-31',
        ).map((item) => item.date)
      } catch {
        continue
      }
      if (occurrences.length < 2) continue
      const clickedDate = pick(rng, occurrences.slice(1))
      // 挪到别的月份：下个月的同一号（越界就往后推）。
      const clickedParts = parseDateParts(clickedDate)
      if (!clickedParts) continue
      const movedTo = formatDate(
        clickedParts.year,
        clickedParts.month + 1 > 12 ? 1 : clickedParts.month + 1,
        Math.min(clickedParts.day, 28),
      )
      if (movedTo === clickedDate) continue
      const overrides: SeriesOverride[] = [
        {
          occurrenceDate: clickedDate,
          action: 'modify',
          patch: { date: movedTo },
          completedAt: null,
        },
      ]
      const visible = visibleClicked(baseEvent, overrides, clickedDate)
      const input = baseInput(baseEvent, visible)
      const action = pick(rng, ['title', 'note', 'time'] as const)
      if (action === 'title') input.title = '新标题'
      else if (action === 'note') input.note = '新备注'
      else {
        input.startTime = '10:00'
        input.endTime = '11:00'
      }
      const plan = planEventSeriesChange({
        event: baseEvent,
        overrides,
        scope: 'all',
        occurrenceDate: clickedDate,
        input,
      })
      const before = expandBefore(
        baseEvent,
        overrides,
        '2025-01-01',
        '2028-12-31',
      )
      const after = expandAfter(plan, '2025-01-01', '2028-12-31')
      expect(
        sortedDates(after),
        `场景 ${scenarios} 只改内容日期完全一样`,
      ).toEqual(sortedDates(before))
      expect(
        after
          .map((item) => `${item.originalDate}:${item.completed}`)
          .sort(),
        `场景 ${scenarios} 只改内容完成完全一样`,
      ).toEqual(
        before
          .map((item) => `${item.originalDate}:${item.completed}`)
          .sort(),
      )
      if (family === 'monthly' || family === 'customMonth') monthly += 1
      else yearly += 1
      if (parseDateParts(movedTo)?.month !== clickedParts.month) {
        movedToOtherMonth += 1
      }
      scenarios += 1
    }
    expect(yearly).toBeGreaterThan(0)
    expect(monthly).toBeGreaterThan(0)
    expect(movedToOtherMonth).toBeGreaterThan(0)
  })
})

describe('第 5 次返工随机场景：日期往后挪、同时延长结束日期', () => {
  it('原来的完成、删除、单独挪过的，按第几次都还在', () => {
    const rng = mulberry32(0x1a03e57)
    let scenarios = 0
    let attempts = 0
    while (scenarios < 150 && attempts < 20_000) {
      attempts += 1
      const firstDate = addDays('2026-10-01', randomInt(rng, 0, 60))
      const parts = parseDateParts(firstDate)
      if (!parts) continue
      const eventDate = formatDate(
        parts.year,
        parts.month,
        randomInt(rng, 1, 28),
      )
      const sourceOption: RecurrenceOption = {
        type: 'custom',
        n: 1,
        unit: 'week',
        weekdays: [pick(rng, [...WEEKDAYS])],
        end: { type: 'until', date: addDays('2026-10-01', randomInt(rng, 90, 200)) },
      }
      let rule: RecurrenceRule
      try {
        rule = buildRule(eventDate, sourceOption)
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
      let occurrences: string[]
      try {
        occurrences = expandOccurrences(
          eventDate,
          rule,
          [],
          '2026-11-01',
          '2027-03-31',
        ).map((item) => item.date)
      } catch {
        continue
      }
      if (occurrences.length < 3) continue
      const clickedDate = pick(rng, occurrences.slice(1, -1))
      const others = occurrences.filter((date) => date !== clickedDate)
      const overrides: SeriesOverride[] = []
      const used = new Set<string>([clickedDate])
      for (const date of others) {
        if (rng() >= 0.5) continue
        const roll = rng()
        if (roll < 0.33) {
          overrides.push({
            occurrenceDate: date,
            action: 'cancel',
            patch: {},
            completedAt: null,
          })
        } else if (roll < 0.66) {
          overrides.push({
            occurrenceDate: date,
            action: 'modify',
            patch: {},
            completedAt: `${date}T01:00:00.000Z`,
          })
        } else {
          const moved = addDays(date, randomInt(rng, 1, 3))
          if (used.has(moved)) continue
          used.add(moved)
          overrides.push({
            occurrenceDate: date,
            action: 'modify',
            patch: { date: moved },
            completedAt: null,
          })
        }
      }
      if (overrides.length === 0) continue
      const visible = visibleClicked(baseEvent, overrides, clickedDate)
      const input = baseInput(baseEvent, visible)
      // 日期往后挪，同时延长结束日期，星期几跟着新日期变。
      input.date = addDays(visible.date, randomInt(rng, 1, 5))
      const newWeekday = weekdayOfDate(input.date)
      const endDate = addDays('2026-10-01', randomInt(rng, 200, 300))
      input.repeat = {
        type: 'custom',
        n: 1,
        unit: 'week',
        weekdays: [newWeekday],
        end: { type: 'until', date: endDate },
      }
      const plan = planEventSeriesChange({
        event: baseEvent,
        overrides,
        scope: 'all',
        occurrenceDate: clickedDate,
        input,
      })
      // 独立算：每个单次改动按第几次（ordinal）跟到新的第几次。
      const targetEvent = plan.newEvent ?? plan.event
      for (const override of overrides) {
        if (override.occurrenceDate === clickedDate) continue
        const ordinal = expandOccurrences(
          baseEvent.date,
          baseEvent.rule,
          [],
          baseEvent.date,
          override.occurrenceDate,
        ).filter((item) => item.date <= override.occurrenceDate).length
        const newDate = expandOccurrences(
          targetEvent.date,
          targetEvent.rule,
          [],
          baseEvent.date,
          addDays(baseEvent.date, 2600),
        )[ordinal - 1]?.date
        if (newDate === undefined) continue
        const kept = plan.overrides.find(
          (item) => item.occurrenceDate === newDate,
        )
        expect(
          kept,
          `场景 ${scenarios} 第 ${ordinal} 次要还在 ${newDate}`,
        ).toBeTruthy()
        if (override.action === 'cancel') {
          expect(kept?.action).toBe('cancel')
        } else if (override.completedAt !== null) {
          expect(kept?.completedAt).toBe(override.completedAt)
        } else if (override.patch.date !== undefined) {
          expect(kept?.patch.date).toBe(override.patch.date)
        }
      }
      scenarios += 1
    }
    expect(scenarios).toBe(150)
  })
})
