/**
 * 「改重复的日程会变成什么」的纯函数（不碰数据库）。
 * 规则见 docs/07 第 2.1 节 E1–E30 与任务说明。
 */

import {
  addDays,
  addMonths,
  daysInMonth,
  formatDate,
  parseDateParts,
  weekdayIndexMonday,
} from './dateTime.ts'
import {
  WEEKDAYS,
  buildRule,
  firstOccurrence,
  occurrenceAt,
  occurrenceNumber,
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
import type { EventInput, EventKind, EventPatch } from '../schemas/event.ts'

export interface SeriesEvent {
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

export interface SeriesOverride {
  occurrenceDate: string
  action: 'cancel' | 'modify'
  patch: EventPatch
  completedAt?: string | null
}

export interface SeriesChangeParams {
  event: SeriesEvent
  overrides: readonly SeriesOverride[]
  scope: 'one' | 'after' | 'all'
  occurrenceDate: string
  input: EventInput
  /** 比较分类时把已删除的分类归一成「其他」；不传时按原值比较。 */
  normalizeCategory?: (value: string | null) => string | null
}

export interface SeriesChangePlan {
  /** 点开的是第一次时，after 合并成 all。 */
  scope: 'one' | 'after' | 'all'
  /** 原来那一段改完后的完整内容（one 时是原内容，只改单次改动）。 */
  event: SeriesEvent
  /** 原来那一段改完后的全部单次改动（完整集合，已排序）。 */
  overrides: SeriesOverride[]
  /** scope 为 after 且真的拆分时，新的一段。 */
  newEvent?: SeriesEvent
  newOverrides?: SeriesOverride[]
}

interface ChangedGroups {
  title: boolean
  note: boolean
  categoryId: boolean
  date: boolean
  remind: boolean
  time: boolean
  repeat: boolean
}

type PatchKey =
  | 'title'
  | 'note'
  | 'categoryId'
  | 'date'
  | 'remindMinutes'
  | 'kind'
  | 'allDay'
  | 'startTime'
  | 'endTime'

const STALE_MESSAGE = '这样一次都轮不到，换个星期或者晚一点结束'

function partsOf(date: string): { year: number; month: number; day: number } {
  const parts = parseDateParts(date)
  if (!parts) throw new RangeError('日期不对，请重新选一天')
  return parts
}

function dayNumber(date: string): number {
  const parts = partsOf(date)
  return Math.round(
    Date.UTC(parts.year, parts.month - 1, parts.day) / 86_400_000,
  )
}

function diffDays(first: string, second: string): number {
  return dayNumber(first) - dayNumber(second)
}

function monthDiff(first: string, second: string): number {
  const a = partsOf(first)
  const b = partsOf(second)
  return (a.year - b.year) * 12 + (a.month - b.month)
}

function weekStartMonday(date: string): string {
  return addDays(date, -weekdayIndexMonday(date))
}

function weekdayCode(date: string): Weekday {
  return WEEKDAYS[weekdayIndexMonday(date)]
}

function normalizedCategoryId(value: string | null | undefined): string | null {
  return value ?? null
}

function cloneEvent(event: SeriesEvent): SeriesEvent {
  return {
    kind: event.kind,
    title: event.title,
    note: event.note,
    categoryId: event.categoryId,
    date: event.date,
    allDay: event.allDay,
    startTime: event.startTime,
    endTime: event.endTime,
    remindMinutes: event.remindMinutes,
    rule:
      event.rule.type === 'rrule'
        ? { type: 'rrule', rrule: event.rule.rrule }
        : { type: 'none' },
    completedAt: event.completedAt,
  }
}

function clonePatch(patch: EventPatch): EventPatch {
  const result: EventPatch = {}
  if (patch.title !== undefined) result.title = patch.title
  if (patch.note !== undefined) result.note = patch.note
  if (patch.categoryId !== undefined) result.categoryId = patch.categoryId
  if (patch.date !== undefined) result.date = patch.date
  if (patch.remindMinutes !== undefined) {
    result.remindMinutes = patch.remindMinutes
  }
  if (patch.kind !== undefined) result.kind = patch.kind
  if (patch.allDay !== undefined) result.allDay = patch.allDay
  if (patch.startTime !== undefined) result.startTime = patch.startTime
  if (patch.endTime !== undefined) result.endTime = patch.endTime
  return result
}

function cloneOverride(override: SeriesOverride): SeriesOverride {
  return {
    occurrenceDate: override.occurrenceDate,
    action: override.action,
    patch: clonePatch(override.patch),
    completedAt: override.completedAt ?? null,
  }
}

function patchHas(
  patch: EventPatch,
  key: PatchKey,
): boolean {
  return (
    Object.prototype.hasOwnProperty.call(patch, key) &&
    (patch as Record<string, unknown>)[key] !== undefined
  )
}

function patchValue<T>(
  patch: EventPatch,
  key: PatchKey,
  fallback: T,
): T {
  if (!patchHas(patch, key)) return fallback
  return (patch as Record<string, unknown>)[key] as T
}

function getOverride(
  overrides: readonly SeriesOverride[],
  occurrenceDate: string,
): SeriesOverride | undefined {
  return overrides.find((item) => item.occurrenceDate === occurrenceDate)
}

function visibleState(
  event: SeriesEvent,
  override: SeriesOverride | undefined,
  occurrenceDate: string,
): { fields: SeriesEvent; date: string } {
  if (!override || override.action !== 'modify') {
    return { fields: cloneEvent(event), date: occurrenceDate }
  }
  const patch = override.patch
  const fields: SeriesEvent = {
    kind: patchValue(patch, 'kind', event.kind),
    title: patchValue(patch, 'title', event.title),
    note: patchValue(patch, 'note', event.note),
    categoryId: patchHas(patch, 'categoryId')
      ? normalizedCategoryId(patch.categoryId)
      : event.categoryId,
    date: event.date,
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
    rule: event.rule,
    completedAt: override.completedAt ?? event.completedAt,
  }
  return {
    fields,
    date: patchHas(patch, 'date') && patch.date ? patch.date : occurrenceDate,
  }
}

function compareEnd(a: RecurrenceEnd, b: RecurrenceEnd): boolean {
  if (a.type !== b.type) return false
  if (a.type === 'until' && b.type === 'until') return a.date === b.date
  if (a.type === 'count' && b.type === 'count') return a.count === b.count
  return true
}

function sortedWeekdays(weekdays: readonly Weekday[] | undefined): string {
  return [...(weekdays ?? [])].sort().join(',')
}

function compareMonthday(
  currentDay: number,
  incoming: RecurrenceOption,
  formDay: number,
  dateChanged: boolean,
): boolean {
  const rawMonthday = (incoming as { monthday?: number }).monthday
  if (rawMonthday !== undefined) return rawMonthday === currentDay
  if (dateChanged) return true
  return formDay === currentDay
}

interface ComparableWeekPattern {
  n: number
  weekdays: Weekday[]
  end: RecurrenceEnd
  /** 预设「每周」不写明星期几，跟着日期走。 */
  implicitWeekday: boolean
}

/** 把「每周」「每个工作日」「自定义按周」都看成同一类，方便比较。 */
function comparableWeekPattern(
  option: RecurrenceOption,
  referenceDate: string,
): ComparableWeekPattern | null {
  if (option.type === 'weekly') {
    return {
      n: 1,
      weekdays: [weekdayCode(referenceDate)],
      end: { type: 'never' },
      implicitWeekday: true,
    }
  }
  if (option.type === 'workday') {
    return {
      n: 1,
      weekdays: ['MO', 'TU', 'WE', 'TH', 'FR'],
      end: { type: 'never' },
      implicitWeekday: false,
    }
  }
  if (option.type === 'custom' && option.unit === 'week') {
    const weekdays = [...(option.weekdays ?? [])].sort(
      (a, b) => WEEKDAYS.indexOf(a) - WEEKDAYS.indexOf(b),
    )
    return {
      n: option.n,
      weekdays,
      end: option.end,
      implicitWeekday: false,
    }
  }
  return null
}

function weekRepeatChanged(
  current: ComparableWeekPattern,
  incoming: ComparableWeekPattern,
  inputDate: string,
  dateChanged: boolean,
): boolean {
  if (current.n !== incoming.n) return true
  if (!compareEnd(current.end, incoming.end)) return true
  if (
    sortedWeekdays(current.weekdays) ===
    sortedWeekdays(incoming.weekdays)
  ) {
    return false
  }
  // 只选一个星期几时，手机改日期会把星期几一起换成新日期的；
  // 请求里还是原来的星期几也一样，都算没改重复。
  if (
    dateChanged &&
    current.weekdays.length === 1 &&
    incoming.weekdays.length === 1
  ) {
    const oldWeekday = current.weekdays[0]
    const requestedWeekday = incoming.weekdays[0]
    const newWeekday = weekdayCode(inputDate)
    if (
      incoming.implicitWeekday ||
      requestedWeekday === oldWeekday ||
      requestedWeekday === newWeekday
    ) {
      return false
    }
  }
  if (
    !dateChanged &&
    current.implicitWeekday &&
    incoming.implicitWeekday
  ) {
    return false
  }
  return true
}

function repeatChanged(
  event: SeriesEvent,
  input: EventInput,
  dateChanged: boolean,
): boolean {
  if (event.rule.type === 'none') return input.repeat.type !== 'none'
  const current = parseRuleWithMonthday(event.date, event.rule.rrule)
  const incoming = input.repeat
  if (incoming.type === 'none') return true
  const currentWeek = comparableWeekPattern(current, event.date)
  const incomingWeek = comparableWeekPattern(incoming, input.date)
  if (currentWeek !== null && incomingWeek !== null) {
    return weekRepeatChanged(
      currentWeek,
      incomingWeek,
      input.date,
      dateChanged,
    )
  }
  if (current.type !== incoming.type) return true
  if (
    current.type === 'monthly' ||
    current.type === 'yearly'
  ) {
    if (current.type === 'yearly' && incoming.type === 'yearly') {
      // 年份在 buildRule 里跟着首次日期的月份走，这里先比较 monthday。
    }
    const currentMonthday =
      current.monthday ??
      partsOf(event.date).day
    return !compareMonthday(
      currentMonthday,
      incoming,
      partsOf(input.date).day,
      dateChanged,
    )
  }
  if (current.type === 'custom') {
    if (incoming.type !== 'custom') return true
    if (current.n !== incoming.n || current.unit !== incoming.unit) return true
    if (!compareEnd(current.end, incoming.end)) return true
    if (current.unit === 'week') {
      if (
        sortedWeekdays(current.weekdays) !==
        sortedWeekdays(incoming.weekdays)
      ) {
        return true
      }
    }
    if (current.unit === 'month' || current.unit === 'year') {
      const currentMonthday =
        current.monthday ?? partsOf(event.date).day
      if (
        !compareMonthday(
          currentMonthday,
          incoming,
          partsOf(input.date).day,
          dateChanged,
        )
      ) {
        return true
      }
    }
  }
  return false
}

function changedGroups(params: {
  event: SeriesEvent
  visible: SeriesEvent
  visibleDate: string
  input: EventInput
  normalizeCategory: (value: string | null) => string | null
}): ChangedGroups {
  const { event, visible, visibleDate, input, normalizeCategory } = params
  const time =
    visible.kind !== input.kind ||
    visible.allDay !== input.allDay ||
    visible.startTime !== input.startTime ||
    visible.endTime !== input.endTime
  const remind = visible.remindMinutes !== input.remindMinutes || time
  const dateChanged = visibleDate !== input.date
  return {
    title: visible.title !== input.title,
    note: visible.note !== input.note,
    categoryId:
      normalizeCategory(normalizedCategoryId(visible.categoryId)) !==
      normalizeCategory(normalizedCategoryId(input.categoryId)),
    date: dateChanged,
    remind,
    time,
    repeat: repeatChanged(event, input, dateChanged),
  }
}

function applyChangedContent(
  base: SeriesEvent,
  input: EventInput,
  changed: ChangedGroups,
): SeriesEvent {
  const result = cloneEvent(base)
  if (changed.title) result.title = input.title
  if (changed.note) result.note = input.note
  if (changed.categoryId) {
    result.categoryId = normalizedCategoryId(input.categoryId)
  }
  if (changed.remind) {
    const nextKind = changed.time ? input.kind : base.kind
    const nextAllDay = changed.time ? input.allDay : base.allDay
    if (reminderAllowed(nextKind, nextAllDay, input.remindMinutes)) {
      result.remindMinutes = input.remindMinutes
    } else if (changed.time) {
      result.remindMinutes = null
    }
  }
  if (changed.time) {
    result.kind = input.kind
    result.allDay = input.allDay
    result.startTime = input.startTime
    result.endTime = input.endTime
  }
  return result
}

function changedPatchKeys(changed: ChangedGroups): Set<PatchKey> {
  const keys = new Set<PatchKey>()
  if (changed.title) keys.add('title')
  if (changed.note) keys.add('note')
  if (changed.categoryId) keys.add('categoryId')
  if (changed.date) keys.add('date')
  if (changed.remind) keys.add('remindMinutes')
  if (changed.time) {
    keys.add('kind')
    keys.add('allDay')
    keys.add('startTime')
    keys.add('endTime')
  }
  return keys
}

function stripPatch(
  patch: EventPatch,
  keys: ReadonlySet<PatchKey>,
): EventPatch {
  const result = clonePatch(patch)
  for (const key of keys) {
    delete result[key]
  }
  return result
}

type TimeKind = 'all-day' | 'deadline' | 'timed'

function timeKindOf(kind: EventKind, allDay: boolean): TimeKind {
  if (kind === 'deadline') return 'deadline'
  return allDay ? 'all-day' : 'timed'
}

/** 这个类型能不能用这种提醒；任何情况下都不能存进选项里没有的提醒。 */
function reminderAllowed(
  kind: EventKind,
  allDay: boolean,
  minutes: number | null,
): boolean {
  if (kind === 'deadline') return minutes === null
  if (minutes !== null && !Number.isInteger(minutes)) return false
  if (allDay) {
    return (
      minutes === null ||
      (minutes >= ALL_DAY_REMINDER_MIN &&
        minutes <= ALL_DAY_REMINDER_MAX)
    )
  }
  return (
    minutes === null ||
    (TIMED_REMIND_MINUTES as readonly number[]).includes(minutes)
  )
}

function stripPatchForOverride(params: {
  override: SeriesOverride
  changed: ChangedGroups
  keys: ReadonlySet<PatchKey>
  event: SeriesEvent
  isClicked?: boolean
}): EventPatch {
  const { override, changed, keys, event, isClicked = false } = params
  const patch = stripPatch(override.patch, keys)
  if (
    override.action === 'modify' &&
    changed.remind &&
    !changed.time &&
    !isClicked
  ) {
    const visible = visibleState(
      event,
      override,
      override.occurrenceDate,
    ).fields
    if (
      timeKindOf(visible.kind, visible.allDay) !==
      timeKindOf(event.kind, event.allDay)
    ) {
      patch.remindMinutes = visible.remindMinutes
    }
  }
  return patch
}

/** 点开的那一次一定用新提醒；和整条不同类时只写进它自己的 patch。 */
function applyClickedReminder(
  patch: EventPatch,
  event: SeriesEvent,
  input: EventInput,
): EventPatch {
  const next = { ...patch }
  if (input.remindMinutes === event.remindMinutes) {
    delete next.remindMinutes
  } else {
    next.remindMinutes = input.remindMinutes
  }
  return next
}

function optionHasCount(option: RecurrenceOption): boolean {
  return option.type === 'custom' && option.end.type === 'count'
}

function withExtendedEnd(
  option: RecurrenceOption,
  formDate: string,
): RecurrenceOption {
  if (
    option.type === 'custom' &&
    option.end.type === 'until' &&
    formDate > option.end.date
  ) {
    return {
      ...option,
      end: { type: 'until', date: formDate },
    }
  }
  return option
}

function selectedWeekdays(
  option: RecurrenceOption,
  referenceDate: string,
): readonly Weekday[] | null {
  if (option.type === 'weekly') return [weekdayCode(referenceDate)]
  if (option.type === 'workday') return ['MO', 'TU', 'WE', 'TH', 'FR']
  if (option.type === 'custom' && option.unit === 'week') {
    return option.weekdays ?? []
  }
  return null
}

function isMultiWeekdayOption(
  option: RecurrenceOption,
  referenceDate: string,
): boolean {
  const weekdays = selectedWeekdays(option, referenceDate)
  return weekdays !== null && weekdays.length > 1
}

function formDateWeekdayAllowed(
  option: RecurrenceOption,
  formDate: string,
): boolean {
  const weekdays = selectedWeekdays(option, formDate)
  if (weekdays === null) return true
  return weekdays.includes(weekdayCode(formDate))
}

function selectedWeekdaySet(
  option: RecurrenceOption,
  referenceDate: string,
): string | null {
  const weekdays = selectedWeekdays(option, referenceDate)
  if (weekdays === null) return null
  return sortedWeekdays(weekdays)
}

/**
 * 选中的星期几和原来一样：每周与「自定义每 N 周选同一天」算一样，
 * 工作日与「自定义周一到周五」算一样。只比星期几，不比间隔和结束条件。
 */
function sameSelectedWeekdays(
  event: SeriesEvent,
  input: EventInput,
): boolean {
  if (event.rule.type !== 'rrule') return false
  const current = parseRuleWithMonthday(event.date, event.rule.rrule)
  const currentSet = selectedWeekdaySet(current, event.date)
  const incomingSet = selectedWeekdaySet(input.repeat, input.date)
  return currentSet !== null && currentSet === incomingSet
}

function ruleOccursOn(
  firstDate: string,
  rule: RecurrenceRule,
  date: string,
): boolean {
  try {
    return occurrenceNumber(firstDate, rule, date) !== null
  } catch {
    return false
  }
}

function normalizeMonthdayOption(
  option: RecurrenceOption,
  firstDate: string,
): RecurrenceOption {
  const day = partsOf(firstDate).day
  if (option.type === 'monthly' || option.type === 'yearly') {
    if (option.monthday === day) {
      return option.type === 'monthly'
        ? { type: 'monthly' }
        : { type: 'yearly' }
    }
    return option
  }
  if (
    option.type === 'custom' &&
    (option.unit === 'month' || option.unit === 'year') &&
    option.monthday === day
  ) {
    return {
      type: 'custom',
      n: option.n,
      unit: option.unit,
      end: option.end,
    }
  }
  return option
}

function buildRuleAt(firstDate: string, option: RecurrenceOption): RecurrenceRule {
  try {
    return buildRule(firstDate, normalizeMonthdayOption(option, firstDate))
  } catch (error) {
    if (
      error instanceof RangeError &&
      error.message.includes('结束日期不能早于首次日期')
    ) {
      throw new RangeError(STALE_MESSAGE, { cause: error })
    }
    throw error
  }
}

function shiftOptionDate(
  option: RecurrenceOption,
  formDate: string,
): RecurrenceOption {
  const day = partsOf(formDate).day
  if (option.type === 'none') return { type: 'none' }
  if (option.type === 'daily') return { type: 'daily' }
  if (option.type === 'workday') return { type: 'workday' }
  if (option.type === 'weekly') return { type: 'weekly' }
  if (option.type === 'monthly') return { type: 'monthly', monthday: day }
  if (option.type === 'yearly') return { type: 'yearly', monthday: day }
  if (option.unit === 'week') {
    const weekdays = [...(option.weekdays ?? [])]
    if (weekdays.length === 1) {
      return {
        type: 'custom',
        n: option.n,
        unit: option.unit,
        weekdays: [weekdayCode(formDate)],
        end: option.end,
      }
    }
    return {
      type: 'custom',
      n: option.n,
      unit: option.unit,
      weekdays,
      end: option.end,
    }
  }
  if (option.unit === 'month' || option.unit === 'year') {
    return {
      type: 'custom',
      n: option.n,
      unit: option.unit,
      monthday: day,
      end: option.end,
    }
  }
  return {
    type: 'custom',
    n: option.n,
    unit: option.unit,
    end: option.end,
  }
}

function clampedDate(monthIndex: number, day: number): string {
  const year = Math.floor(monthIndex / 12)
  const month = ((monthIndex % 12) + 12) % 12 + 1
  return formatDate(year, month, Math.min(day, daysInMonth(year, month)))
}

function desiredMonthday(
  option: RecurrenceOption,
  formDate: string,
): number | null {
  if (option.type === 'monthly' || option.type === 'yearly') {
    return option.monthday ?? partsOf(formDate).day
  }
  if (
    option.type === 'custom' &&
    (option.unit === 'month' || option.unit === 'year')
  ) {
    return option.monthday ?? partsOf(formDate).day
  }
  return null
}

function backtrackDaily(
  interval: number,
  formDate: string,
  oldFirst: string,
): string {
  let current = formDate
  for (;;) {
    const previous = addDays(current, -interval)
    if (previous < oldFirst) break
    current = previous
  }
  return current
}

function weeklyPattern(
  option: RecurrenceOption,
  formDate: string,
): { interval: number; weekdays: Weekday[] } | null {
  if (option.type === 'weekly') {
    return { interval: 1, weekdays: [weekdayCode(formDate)] }
  }
  if (option.type === 'workday') {
    return {
      interval: 1,
      weekdays: ['MO', 'TU', 'WE', 'TH', 'FR'],
    }
  }
  if (option.type === 'custom' && option.unit === 'week') {
    const weekdays = [...(option.weekdays ?? [])].sort(
      (a, b) => WEEKDAYS.indexOf(a) - WEEKDAYS.indexOf(b),
    )
    return { interval: option.n, weekdays }
  }
  return null
}

function backtrackWeekly(
  option: RecurrenceOption,
  formDate: string,
  oldFirst: string,
): string {
  const pattern = weeklyPattern(option, formDate)
  if (!pattern) return formDate
  const { interval, weekdays } = pattern
  if (weekdays.length === 1) {
    const index = WEEKDAYS.indexOf(weekdays[0])
    let candidate = addDays(weekStartMonday(formDate), index)
    if (candidate > formDate) {
      candidate = addDays(candidate, -interval * 7)
    }
    if (candidate < oldFirst) {
      candidate = addDays(candidate, interval * 7)
      while (candidate < oldFirst) {
        candidate = addDays(candidate, interval * 7)
      }
      return candidate
    }
    for (;;) {
      const previous = addDays(candidate, -interval * 7)
      if (previous < oldFirst) break
      candidate = previous
    }
    return candidate
  }
  const originalWeekStart = weekStartMonday(oldFirst)
  let earliestWeek = weekStartMonday(formDate)
  for (;;) {
    const previous = addDays(earliestWeek, -interval * 7)
    if (previous < originalWeekStart) break
    earliestWeek = previous
  }
  if (earliestWeek === originalWeekStart) {
    const matchesLater = weekdays.some(
      (weekday) =>
        addDays(earliestWeek, WEEKDAYS.indexOf(weekday)) >= oldFirst,
    )
    if (matchesLater) return oldFirst
    return addDays(earliestWeek, interval * 7)
  }
  return earliestWeek
}

function backtrackRepeatChange(
  option: RecurrenceOption,
  formDate: string,
  oldFirst: string,
): string {
  if (formDate < oldFirst) return formDate
  if (option.type === 'daily') {
    return backtrackDaily(1, formDate, oldFirst)
  }
  if (
    option.type === 'weekly' ||
    option.type === 'workday' ||
    (option.type === 'custom' && option.unit === 'week')
  ) {
    return backtrackWeekly(option, formDate, oldFirst)
  }
  if (option.type === 'custom' && option.unit === 'day') {
    return backtrackDaily(option.n, formDate, oldFirst)
  }
  if (
    option.type === 'monthly' ||
    option.type === 'yearly' ||
    (option.type === 'custom' &&
      (option.unit === 'month' || option.unit === 'year'))
  ) {
    const isYearly =
      option.type === 'yearly' ||
      (option.type === 'custom' && option.unit === 'year')
    const interval = option.type === 'custom' ? option.n : 1
    const day = desiredMonthday(option, formDate)
    if (day === null) return formDate
    const form = partsOf(formDate)
    if (isYearly) {
      let year = form.year
      let current = clampedDate(year * 12 + form.month - 1, day)
      for (;;) {
        const previousYear = year - interval
        const previous = clampedDate(
          previousYear * 12 + form.month - 1,
          day,
        )
        if (previous < oldFirst) break
        year = previousYear
        current = previous
      }
      return current
    }
    let monthIndex = form.year * 12 + (form.month - 1)
    let current = clampedDate(monthIndex, day)
    for (;;) {
      const previousIndex = monthIndex - interval
      const previous = clampedDate(previousIndex, day)
      if (previous < oldFirst) break
      monthIndex = previousIndex
      current = previous
    }
    return current
  }
  return formDate
}

function optionForRepeatChangeAt(
  inputOption: RecurrenceOption,
  newFirst: string,
  formDate: string,
): RecurrenceOption {
  const day = desiredMonthday(inputOption, formDate)
  if (
    day !== null &&
    (inputOption.type === 'monthly' || inputOption.type === 'yearly')
  ) {
    return inputOption.type === 'monthly'
      ? { type: 'monthly', monthday: day }
      : { type: 'yearly', monthday: day }
  }
  if (
    day !== null &&
    inputOption.type === 'custom' &&
    (inputOption.unit === 'month' || inputOption.unit === 'year')
  ) {
    return {
      type: 'custom',
      n: inputOption.n,
      unit: inputOption.unit,
      monthday: day,
      end: inputOption.end,
    }
  }
  return normalizeMonthdayOption(inputOption, newFirst)
}

function assertRuleOccurs(firstDate: string, rule: RecurrenceRule): void {
  if (rule.type === 'none') return
  if (firstOccurrence(firstDate, rule) === null) {
    throw new RangeError(STALE_MESSAGE)
  }
}

function sortOverrides(overrides: SeriesOverride[]): SeriesOverride[] {
  return overrides.sort((a, b) =>
    a.occurrenceDate < b.occurrenceDate
      ? -1
      : a.occurrenceDate > b.occurrenceDate
        ? 1
        : 0,
  )
}

function keepOverride(
  override: SeriesOverride,
  patch: EventPatch,
): SeriesOverride | null {
  if (override.action === 'cancel') {
    return {
      occurrenceDate: override.occurrenceDate,
      action: 'cancel',
      patch,
      completedAt: override.completedAt ?? null,
    }
  }
  const completedAt = override.completedAt ?? null
  if (Object.keys(patch).length === 0 && completedAt === null) return null
  return {
    occurrenceDate: override.occurrenceDate,
    action: 'modify',
    patch,
    completedAt,
  }
}

function remapAllOverrides(params: {
  overrides: readonly SeriesOverride[]
  event: SeriesEvent
  oldFirst: string
  oldRule: RecurrenceRule
  newFirst: string
  newRule: RecurrenceRule
  changed: ChangedGroups
  fullChanged: ChangedGroups
  clickedDate: string
  isolateRemind: boolean
  input: EventInput
}): SeriesOverride[] {
  const {
    overrides,
    event,
    oldFirst,
    oldRule,
    newFirst,
    newRule,
    changed,
    fullChanged,
    clickedDate,
    isolateRemind,
    input,
  } = params
  const keys = changedPatchKeys(changed)
  const clickedKeys = changedPatchKeys(fullChanged)
  const result: SeriesOverride[] = []
  for (const override of overrides) {
    const ordinal = occurrenceNumber(
      oldFirst,
      oldRule,
      override.occurrenceDate,
    )
    if (ordinal === null) continue
    const newDate = occurrenceAt(newFirst, newRule, ordinal)
    if (newDate === null) continue
    const isClicked = override.occurrenceDate === clickedDate
    let patch = stripPatchForOverride({
      override,
      changed: isClicked ? fullChanged : changed,
      keys: isClicked ? clickedKeys : keys,
      event,
      isClicked,
    })
    if (isClicked && isolateRemind) {
      patch = applyClickedReminder(patch, event, input)
    }
    const moved = {
      ...override,
      occurrenceDate: newDate,
      patch,
    }
    const kept = keepOverride(moved, patch)
    if (kept) result.push(kept)
  }
  return sortOverrides(result)
}

function remapAfterOverrides(params: {
  overrides: readonly SeriesOverride[]
  event: SeriesEvent
  oldFirst: string
  oldRule: RecurrenceRule
  splitDate: string
  newFirst: string
  newRule: RecurrenceRule
  changed: ChangedGroups
  fullChanged: ChangedGroups
  clickedDate: string
  isolateRemind: boolean
  input: EventInput
}): { before: SeriesOverride[]; after: SeriesOverride[] } {
  const {
    overrides,
    event,
    oldFirst,
    oldRule,
    splitDate,
    newFirst,
    newRule,
    changed,
    fullChanged,
    clickedDate,
    isolateRemind,
    input,
  } = params
  const keys = changedPatchKeys(changed)
  const clickedKeys = changedPatchKeys(fullChanged)
  const splitOrdinal = occurrenceNumber(oldFirst, oldRule, splitDate)
  if (splitOrdinal === null) {
    return {
      before: sortOverrides(
        overrides.map((item) => cloneOverride(item)),
      ),
      after: [],
    }
  }
  const before: SeriesOverride[] = []
  const after: SeriesOverride[] = []
  for (const override of overrides) {
    if (override.occurrenceDate < splitDate) {
      before.push(cloneOverride(override))
      continue
    }
    const ordinal = occurrenceNumber(
      oldFirst,
      oldRule,
      override.occurrenceDate,
    )
    if (ordinal === null) continue
    const relative = ordinal - splitOrdinal + 1
    const newDate = occurrenceAt(newFirst, newRule, relative)
    if (newDate === null) continue
    const isClicked = override.occurrenceDate === clickedDate
    let patch = stripPatchForOverride({
      override,
      changed: isClicked ? fullChanged : changed,
      keys: isClicked ? clickedKeys : keys,
      event,
      isClicked,
    })
    if (isClicked && isolateRemind) {
      patch = applyClickedReminder(patch, event, input)
    }
    const moved = {
      ...override,
      occurrenceDate: newDate,
      patch,
    }
    const kept = keepOverride(moved, patch)
    if (kept) after.push(kept)
  }
  return {
    before: sortOverrides(before),
    after: sortOverrides(after),
  }
}

function stripAllOverrides(params: {
  overrides: readonly SeriesOverride[]
  event: SeriesEvent
  changed: ChangedGroups
  fullChanged: ChangedGroups
  clickedDate: string
  isolateRemind: boolean
  input: EventInput
}): SeriesOverride[] {
  const {
    overrides,
    event,
    changed,
    fullChanged,
    clickedDate,
    isolateRemind,
    input,
  } = params
  const keys = changedPatchKeys(changed)
  const clickedKeys = changedPatchKeys(fullChanged)
  const result: SeriesOverride[] = []
  for (const override of overrides) {
    const isClicked = override.occurrenceDate === clickedDate
    let patch = stripPatchForOverride({
      override,
      changed: isClicked ? fullChanged : changed,
      keys: isClicked ? clickedKeys : keys,
      event,
      isClicked,
    })
    if (isClicked && isolateRemind) {
      patch = applyClickedReminder(patch, event, input)
    }
    const kept = keepOverride(cloneOverride(override), patch)
    if (kept) result.push(kept)
  }
  return sortOverrides(result)
}

/**
 * 改了重复时，单次改动按「同一天」保留：原来的 occurrenceDate 在新的重复里
 * 还会发生就留着，不会发生就去掉；点开的那一次跟到表单日期。
 */
function remapRepeatOverrides(params: {
  overrides: readonly SeriesOverride[]
  event: SeriesEvent
  newFirst: string
  newRule: RecurrenceRule
  changed: ChangedGroups
  fullChanged: ChangedGroups
  clickedDate: string
  inputDate: string
  /** 点开的那次落在哪一天，默认是表单日期。 */
  clickedLandingDate?: string
  /** 点开的那次留在原日期，但要把 patch.date 写成这一天。 */
  clickedPatchDate?: string
  isolateRemind: boolean
  input: EventInput
  splitDate?: string
}): { before: SeriesOverride[]; after: SeriesOverride[] } {
  const {
    overrides,
    event,
    newFirst,
    newRule,
    changed,
    fullChanged,
    clickedDate,
    inputDate,
    isolateRemind,
    input,
    splitDate,
  } = params
  const clickedLandingDate = params.clickedLandingDate ?? inputDate
  const clickedPatchDate = params.clickedPatchDate
  const keys = changedPatchKeys(changed)
  const clickedKeys = changedPatchKeys(fullChanged)
  const before: SeriesOverride[] = []
  const candidates: SeriesOverride[] = []
  for (const override of overrides) {
    if (splitDate !== undefined && override.occurrenceDate < splitDate) {
      before.push(cloneOverride(override))
    } else {
      candidates.push(override)
    }
  }
  const hasNew = (date: string): boolean =>
    ruleOccursOn(newFirst, newRule, date)
  const result: SeriesOverride[] = []
  const clicked = getOverride(candidates, clickedDate)
  const clickedIsModify = clicked?.action === 'modify'
  const clickedCompletion =
    clickedIsModify ? (clicked.completedAt ?? null) : null
  let clickedPatch = clickedIsModify
    ? stripPatchForOverride({
        override: clicked,
        changed: fullChanged,
        keys: clickedKeys,
        event,
        isClicked: true,
      })
    : {}
  delete clickedPatch.date
  if (clickedIsModify && isolateRemind) {
    clickedPatch = applyClickedReminder(clickedPatch, event, input)
  }
  if (
    clickedPatchDate !== undefined &&
    clickedPatchDate !== clickedDate
  ) {
    clickedPatch = { ...clickedPatch, date: clickedPatchDate }
  }
  const clickedHasAny =
    Object.keys(clickedPatch).length > 0 || clickedCompletion !== null

  for (const override of candidates) {
    if (override.occurrenceDate === clickedDate) continue
    if (!hasNew(override.occurrenceDate)) continue
    const patch = stripPatchForOverride({
      override,
      changed,
      keys,
      event,
    })
    const kept = keepOverride(
      {
        occurrenceDate: override.occurrenceDate,
        action: override.action,
        patch,
        completedAt: override.completedAt ?? null,
      },
      patch,
    )
    if (kept) result.push(kept)
  }

  const landingAllowed = hasNew(clickedLandingDate)
  if (landingAllowed) {
    for (let index = result.length - 1; index >= 0; index -= 1) {
      const item = result[index]
      if (item.occurrenceDate !== clickedLandingDate) continue
      if (item.action === 'cancel') {
        result.splice(index, 1)
        continue
      }
      // 点开的那一次落在表单日期时，那天原来的 patch.date 要去掉，
      // 否则那一天会被原来那次挪走，变成没有了。
      if (item.patch.date !== undefined) {
        const patch = { ...item.patch }
        delete patch.date
        const kept = keepOverride({ ...item, patch }, patch)
        if (kept) result[index] = kept
        else result.splice(index, 1)
      }
    }
  }

  if (clickedIsModify || clickedHasAny) {
    if (landingAllowed) {
      if (clickedHasAny) {
        const existingIndex = result.findIndex(
          (item) => item.occurrenceDate === clickedLandingDate,
        )
        if (existingIndex >= 0) {
          const existing = result[existingIndex]
          let mergedPatch: EventPatch =
            existing.action === 'modify'
              ? { ...existing.patch, ...clickedPatch }
              : clickedPatch
          if (clickedPatchDate === undefined) delete mergedPatch.date
          if (isolateRemind) {
            mergedPatch = applyClickedReminder(mergedPatch, event, input)
          }
          const kept = keepOverride(
            {
              occurrenceDate: clickedLandingDate,
              action: 'modify',
              patch: mergedPatch,
              completedAt: clickedCompletion,
            },
            mergedPatch,
          )
          if (kept) result[existingIndex] = kept
          else result.splice(existingIndex, 1)
        } else {
          const kept = keepOverride(
            {
              occurrenceDate: clickedLandingDate,
              action: 'modify',
              patch: clickedPatch,
              completedAt: clickedCompletion,
            },
            clickedPatch,
          )
          if (kept) result.push(kept)
        }
      }
    } else if (hasNew(clickedDate) && clickedHasAny) {
      const kept = keepOverride(
        {
          occurrenceDate: clickedDate,
          action: 'modify',
          patch: clickedPatch,
          completedAt: clickedCompletion,
        },
        clickedPatch,
      )
      if (kept) result.push(kept)
    }
  }
  return {
    before: sortOverrides(before),
    after: sortOverrides(result),
  }
}

function applyAllMultiDateOverrides(params: {
  overrides: readonly SeriesOverride[]
  event: SeriesEvent
  changed: ChangedGroups
  fullChanged: ChangedGroups
  clickedDate: string
  inputDate: string
  isolateRemind: boolean
  input: EventInput
}): SeriesOverride[] {
  const {
    overrides,
    event,
    changed,
    fullChanged,
    clickedDate,
    inputDate,
    isolateRemind,
    input,
  } = params
  const keys = changedPatchKeys(changed)
  keys.delete('date')
  const clickedKeys = changedPatchKeys(fullChanged)
  clickedKeys.delete('date')
  const result: SeriesOverride[] = []
  for (const override of overrides) {
    if (override.occurrenceDate === clickedDate) continue
    const patch = stripPatchForOverride({
      override,
      changed,
      keys,
      event,
    })
    const kept = keepOverride(cloneOverride(override), patch)
    if (kept) result.push(kept)
  }
  const clicked = getOverride(overrides, clickedDate)
  const clickedIsModify = clicked?.action === 'modify'
  const completedAt = clickedIsModify ? (clicked.completedAt ?? null) : null
  let patch: EventPatch = clickedIsModify
    ? stripPatchForOverride({
        override: clicked,
        changed: fullChanged,
        keys: clickedKeys,
        event,
        isClicked: true,
      })
    : {}
  if (clickedIsModify && isolateRemind) {
    patch = applyClickedReminder(patch, event, input)
  }
  if (inputDate === clickedDate) {
    delete patch.date
  } else {
    patch = { ...patch, date: inputDate }
  }
  const kept = keepOverride(
    {
      occurrenceDate: clickedDate,
      action: 'modify',
      patch,
      completedAt,
    },
    patch,
  )
  if (kept) result.push(kept)
  return sortOverrides(result)
}

function applyAfterMultiDateOverrides(params: {
  overrides: readonly SeriesOverride[]
  event: SeriesEvent
  changed: ChangedGroups
  fullChanged: ChangedGroups
  clickedDate: string
  inputDate: string
  isolateRemind: boolean
  input: EventInput
}): { before: SeriesOverride[]; after: SeriesOverride[] } {
  const {
    overrides,
    event,
    changed,
    fullChanged,
    clickedDate,
    inputDate,
    isolateRemind,
    input,
  } = params
  const keys = changedPatchKeys(changed)
  keys.delete('date')
  const clickedKeys = changedPatchKeys(fullChanged)
  clickedKeys.delete('date')
  const before: SeriesOverride[] = []
  const after: SeriesOverride[] = []
  for (const override of overrides) {
    if (override.occurrenceDate < clickedDate) {
      before.push(cloneOverride(override))
      continue
    }
    if (override.occurrenceDate === clickedDate) continue
    const patch = stripPatchForOverride({
      override,
      changed,
      keys,
      event,
    })
    const kept = keepOverride(cloneOverride(override), patch)
    if (kept) after.push(kept)
  }
  const clicked = getOverride(overrides, clickedDate)
  const clickedIsModify = clicked?.action === 'modify'
  const completedAt = clickedIsModify ? (clicked.completedAt ?? null) : null
  let patch: EventPatch = clickedIsModify
    ? stripPatchForOverride({
        override: clicked,
        changed: fullChanged,
        keys: clickedKeys,
        event,
        isClicked: true,
      })
    : {}
  if (clickedIsModify && isolateRemind) {
    patch = applyClickedReminder(patch, event, input)
  }
  if (inputDate === clickedDate) {
    delete patch.date
  } else {
    patch = { ...patch, date: inputDate }
  }
  const kept = keepOverride(
    {
      occurrenceDate: clickedDate,
      action: 'modify',
      patch,
      completedAt,
    },
    patch,
  )
  if (kept) after.push(kept)
  return {
    before: sortOverrides(before),
    after: sortOverrides(after),
  }
}

function clickedCompletion(
  overrides: readonly SeriesOverride[],
  occurrenceDate: string,
): string | null {
  const override = getOverride(overrides, occurrenceDate)
  if (!override || override.action !== 'modify') return null
  return override.completedAt ?? null
}

function fullEventFromInput(
  input: EventInput,
  rule: RecurrenceRule,
  completedAt: string | null,
): SeriesEvent {
  return {
    kind: input.kind,
    title: input.title,
    note: input.note,
    categoryId: normalizedCategoryId(input.categoryId),
    date: input.date,
    allDay: input.allDay,
    startTime: input.startTime,
    endTime: input.endTime,
    remindMinutes: reminderAllowed(
      input.kind,
      input.allDay,
      input.remindMinutes,
    )
      ? input.remindMinutes
      : null,
    rule,
    completedAt,
  }
}

function currentOption(event: SeriesEvent): RecurrenceOption {
  if (event.rule.type === 'none') return { type: 'none' }
  return parseRuleWithMonthday(event.date, event.rule.rrule)
}

function planOne(params: {
  event: SeriesEvent
  overrides: readonly SeriesOverride[]
  occurrenceDate: string
  input: EventInput
  changed: ChangedGroups
  visible: SeriesEvent
}): SeriesChangePlan {
  const { event, overrides, occurrenceDate, input, changed, visible } = params
  const basePatch = clonePatch(
    getOverride(overrides, occurrenceDate)?.patch ?? {},
  )
  const existing = getOverride(overrides, occurrenceDate)
  const completedAt =
    existing?.action === 'modify' ? (existing.completedAt ?? null) : null
  const patch: EventPatch = { ...basePatch }
  const setOrDelete = (
    key: PatchKey,
    next: unknown,
    base: unknown,
  ): void => {
    if (next === base) {
      delete patch[key]
    } else {
      // 这里 key 和 value 类型一一对应；用窄范围赋值避免 any。
      ;(patch as Record<string, unknown>)[key] = next
    }
  }
  if (changed.title) setOrDelete('title', input.title, event.title)
  if (changed.note) setOrDelete('note', input.note, event.note)
  if (changed.categoryId) {
    setOrDelete(
      'categoryId',
      normalizedCategoryId(input.categoryId),
      event.categoryId,
    )
  }
  if (changed.remind) {
    const overrideKind = changed.time ? input.kind : visible.kind
    const overrideAllDay = changed.time ? input.allDay : visible.allDay
    if (reminderAllowed(overrideKind, overrideAllDay, input.remindMinutes)) {
      setOrDelete(
        'remindMinutes',
        input.remindMinutes,
        event.remindMinutes,
      )
    }
  }
  if (changed.time) {
    setOrDelete('kind', input.kind, event.kind)
    setOrDelete('allDay', input.allDay, event.allDay)
    setOrDelete('startTime', input.startTime, event.startTime)
    setOrDelete('endTime', input.endTime, event.endTime)
  }
  if (changed.date) {
    if (input.date === occurrenceDate) {
      delete patch.date
    } else {
      patch.date = input.date
    }
  }

  const nextOverrides: SeriesOverride[] = []
  const patched = keepOverride(
    {
      occurrenceDate,
      action: 'modify',
      patch,
      completedAt,
    },
    patch,
  )
  let found = false
  for (const override of overrides) {
    if (override.occurrenceDate !== occurrenceDate) {
      nextOverrides.push(cloneOverride(override))
      continue
    }
    found = true
    if (patched) nextOverrides.push(patched)
  }
  if (!found && patched) nextOverrides.push(patched)

  return {
    scope: 'one',
    event: cloneEvent(event),
    overrides: sortOverrides(nextOverrides),
  }
}

/**
 * 算出改重复日程后会变成什么：只返回结果，不写数据库。
 * 不合格的重复或一次都不会发生时抛带中文说明的 RangeError。
 */
export function planEventSeriesChange(
  params: SeriesChangeParams,
): SeriesChangePlan {
  const { event, occurrenceDate, input } = params
  const normalizeCategory =
    params.normalizeCategory ??
    ((value: string | null): string | null => normalizedCategoryId(value))
  const overrides = params.overrides.map(cloneOverride)
  let scope = params.scope

  if (event.rule.type === 'none' && scope !== 'all') {
    throw new RangeError('不重复的日程只能改全部')
  }
  const clickedOverride = getOverride(overrides, occurrenceDate)
  if (clickedOverride?.action === 'cancel') {
    throw new RangeError('这条安排已经变了，刷新一下再改')
  }
  const visibleInfo = visibleState(event, clickedOverride, occurrenceDate)
  const visible = visibleInfo.fields
  const visibleDate = visibleInfo.date
  const changed = changedGroups({
    event,
    visible,
    visibleDate,
    input,
    normalizeCategory,
  })
  const clickedDiffersFromSeries =
    !changed.time &&
    timeKindOf(visible.kind, visible.allDay) !==
      timeKindOf(event.kind, event.allDay)
  const isolateRemind = changed.remind && clickedDiffersFromSeries
  const seriesChanged: ChangedGroups = isolateRemind
    ? { ...changed, remind: false }
    : changed

  if (scope === 'one') {
    return planOne({
      event,
      overrides,
      occurrenceDate,
      input,
      changed,
      visible,
    })
  }

  // 表单日期不在选中的星期几里、又改了重复：星期几没变时，把点开的那次
  // 当作表单日期算新的重复，再把它挪到表单日期；换了星期几的照旧。
  const repeatMovesFromOccurrence =
    changed.repeat &&
    input.repeat.type !== 'none' &&
    !formDateWeekdayAllowed(input.repeat, input.date) &&
    sameSelectedWeekdays(event, input)
  if (repeatMovesFromOccurrence) {
    const untilDate =
      input.repeat.type === 'custom' &&
      input.repeat.end.type === 'until'
        ? input.repeat.end.date
        : null
    if (untilDate !== null && untilDate < occurrenceDate) {
      throw new RangeError(STALE_MESSAGE)
    }
  }
  const effectiveFormDate = repeatMovesFromOccurrence
    ? occurrenceDate
    : input.date

  // 点开的是第一次：after 等于 all。
  if (scope === 'after') {
    if (event.rule.type === 'none') {
      scope = 'all'
    } else {
      const split = splitRecurrence(
        event.date,
        event.rule,
        occurrenceDate,
      )
      if (split.before === null) {
        scope = 'all'
      }
    }
  }

  const baseState = cloneEvent(event)

  // 改成不重复：只剩表单日期那一次，完成状态带过去，单次改动去掉。
  if (changed.repeat && input.repeat.type === 'none') {
    const completion = clickedCompletion(overrides, occurrenceDate)
    if (scope === 'all') {
      return {
        scope: 'all',
        event: fullEventFromInput(input, { type: 'none' }, completion),
        overrides: [],
      }
    }
    const split = splitRecurrence(
      event.date,
      event.rule,
      occurrenceDate,
    )
    if (!split.before) {
      return {
        scope: 'all',
        event: fullEventFromInput(input, { type: 'none' }, completion),
        overrides: [],
      }
    }
    const beforeOverrides = overrides
      .filter((item) => item.occurrenceDate < occurrenceDate)
      .map(cloneOverride)
    const oldEvent = cloneEvent(event)
    oldEvent.rule = split.before.rule
    oldEvent.date = split.before.firstDate
    oldEvent.completedAt = event.completedAt
    return {
      scope: 'after',
      event: oldEvent,
      overrides: sortOverrides(beforeOverrides),
      newEvent: fullEventFromInput(input, { type: 'none' }, completion),
      newOverrides: [],
    }
  }

  if (scope === 'after') {
    const split = splitRecurrence(
      event.date,
      event.rule,
      occurrenceDate,
    )
    if (split.before) {
      const oldEvent = cloneEvent(event)
      oldEvent.rule = split.before.rule
      oldEvent.date = split.before.firstDate

      const option = currentOption(event)
      const multiDate =
        !changed.repeat &&
        changed.date &&
        isMultiWeekdayOption(option, event.date)
      let newContent = applyChangedContent(event, input, seriesChanged)
      let newRule: RecurrenceRule
      let newFirst: string
      if (multiDate) {
        newFirst = split.after.firstDate
        // 选了好几个星期几的，挪一次不动结束日期。
        newRule = split.after.rule
      } else if (changed.repeat) {
        newFirst = effectiveFormDate
        newRule = buildRuleAt(
          newFirst,
          withExtendedEnd(
            optionForRepeatChangeAt(
              input.repeat,
              newFirst,
              effectiveFormDate,
            ),
            effectiveFormDate,
          ),
        )
      } else if (changed.date) {
        newFirst = input.date
        const afterOption = currentOption({
          ...event,
          date: split.after.firstDate,
          rule: split.after.rule,
        })
        newRule = buildRuleAt(
          newFirst,
          withExtendedEnd(
            shiftOptionDate(afterOption, input.date),
            input.date,
          ),
        )
      } else {
        newFirst = split.after.firstDate
        newRule = split.after.rule
      }
      assertRuleOccurs(newFirst, newRule)

      newContent = {
        ...newContent,
        date: newFirst,
        rule: newRule,
        completedAt: null,
      }
      const remapped = multiDate
        ? applyAfterMultiDateOverrides({
            overrides,
            event,
            changed: seriesChanged,
            fullChanged: changed,
            clickedDate: occurrenceDate,
            inputDate: input.date,
            isolateRemind,
            input,
          })
        : changed.repeat
          ? remapRepeatOverrides({
              overrides,
              event,
              newFirst,
              newRule,
              changed: seriesChanged,
              fullChanged: changed,
              clickedDate: occurrenceDate,
              inputDate: input.date,
              clickedLandingDate: repeatMovesFromOccurrence
                ? occurrenceDate
                : undefined,
              clickedPatchDate: repeatMovesFromOccurrence
                ? input.date
                : undefined,
              isolateRemind,
              input,
              splitDate: occurrenceDate,
            })
          : remapAfterOverrides({
              overrides,
              event,
              oldFirst: event.date,
              oldRule: event.rule,
              splitDate: occurrenceDate,
              newFirst,
              newRule,
              changed: seriesChanged,
              fullChanged: changed,
              clickedDate: occurrenceDate,
              isolateRemind,
              input,
            })
      return {
        scope: 'after',
        event: oldEvent,
        overrides: remapped.before,
        newEvent: newContent,
        newOverrides: remapped.after,
      }
    }
  }

  // 下面都是 scope === 'all'。
  if (changed.repeat && event.rule.type === 'none') {
    const newFirst = input.date
    const newOption = withExtendedEnd(
      normalizeMonthdayOption(input.repeat, newFirst),
      input.date,
    )
    const newRule = buildRuleAt(newFirst, newOption)
    assertRuleOccurs(newFirst, newRule)
    const next = applyChangedContent(baseState, input, seriesChanged)
    next.date = newFirst
    next.rule = newRule
    const nextOverrides: SeriesOverride[] = []
    if (
      event.completedAt !== null &&
      occurrenceNumber(newFirst, newRule, input.date) !== null
    ) {
      nextOverrides.push({
        occurrenceDate: input.date,
        action: 'modify',
        patch: {},
        completedAt: event.completedAt,
      })
    }
    next.completedAt = null
    return {
      scope: 'all',
      event: next,
      overrides: nextOverrides,
    }
  }

  if (changed.repeat) {
    let newFirst: string
    let newRule: RecurrenceRule
    if (optionHasCount(input.repeat)) {
      newFirst = effectiveFormDate
      newRule = buildRuleAt(
        newFirst,
        withExtendedEnd(
          optionForRepeatChangeAt(
            input.repeat,
            newFirst,
            effectiveFormDate,
          ),
          effectiveFormDate,
        ),
      )
    } else {
      newFirst = backtrackRepeatChange(
        input.repeat,
        effectiveFormDate,
        event.date,
      )
      newRule = buildRuleAt(
        newFirst,
        withExtendedEnd(
          optionForRepeatChangeAt(
            input.repeat,
            newFirst,
            effectiveFormDate,
          ),
          effectiveFormDate,
        ),
      )
      if (
        formDateWeekdayAllowed(input.repeat, effectiveFormDate) &&
        !ruleOccursOn(newFirst, newRule, effectiveFormDate)
      ) {
        newFirst = effectiveFormDate
        newRule = buildRuleAt(
          newFirst,
          withExtendedEnd(
            optionForRepeatChangeAt(
              input.repeat,
              newFirst,
              effectiveFormDate,
            ),
            effectiveFormDate,
          ),
        )
      }
    }
    assertRuleOccurs(newFirst, newRule)
    const next = applyChangedContent(baseState, input, seriesChanged)
    next.date = newFirst
    next.rule = newRule
    next.completedAt = null
    const nextOverrides = remapRepeatOverrides({
      overrides,
      event,
      newFirst,
      newRule,
      changed: seriesChanged,
      fullChanged: changed,
      clickedDate: occurrenceDate,
      inputDate: input.date,
      clickedLandingDate: repeatMovesFromOccurrence
        ? occurrenceDate
        : undefined,
      clickedPatchDate: repeatMovesFromOccurrence
        ? input.date
        : undefined,
      isolateRemind,
      input,
    }).after
    return {
      scope: 'all',
      event: next,
      overrides: nextOverrides,
    }
  }

  if (changed.date) {
    if (event.rule.type === 'none') {
      const next = applyChangedContent(baseState, input, seriesChanged)
      next.date = input.date
      return { scope: 'all', event: next, overrides: [] }
    }
    const option = currentOption(event)
    if (isMultiWeekdayOption(option, event.date)) {
      // 选了好几个星期几的，挪一次不动结束日期。
      const next = applyChangedContent(baseState, input, seriesChanged)
      next.date = event.date
      next.rule = event.rule
      next.completedAt = null
      return {
        scope: 'all',
        event: next,
        overrides: applyAllMultiDateOverrides({
          overrides,
          event,
          changed: seriesChanged,
          fullChanged: changed,
          clickedDate: occurrenceDate,
          inputDate: input.date,
          isolateRemind,
          input,
        }),
      }
    }
    const newFirst = shiftDateFirst(
      option,
      event.rule,
      event.date,
      occurrenceDate,
      input.date,
    )
    const newRule = buildRuleAt(
      newFirst,
      withExtendedEnd(
        shiftOptionDate(option, input.date),
        input.date,
      ),
    )
    assertRuleOccurs(newFirst, newRule)
    const next = applyChangedContent(baseState, input, seriesChanged)
    next.date = newFirst
    next.rule = newRule
    next.completedAt = null
    const nextOverrides = remapAllOverrides({
      overrides,
      event,
      oldFirst: event.date,
      oldRule: event.rule,
      newFirst,
      newRule,
      changed: seriesChanged,
      fullChanged: changed,
      clickedDate: occurrenceDate,
      isolateRemind,
      input,
    })
    return {
      scope: 'all',
      event: next,
      overrides: nextOverrides,
    }
  }

  const next = applyChangedContent(baseState, input, seriesChanged)
  next.completedAt =
    event.rule.type === 'none' ? event.completedAt : null
  return {
    scope: 'all',
    event: next,
    overrides: stripAllOverrides({
      overrides,
      event,
      changed: seriesChanged,
      fullChanged: changed,
      clickedDate: occurrenceDate,
      isolateRemind,
      input,
    }),
  }
}

function shiftDateFirst(
  option: RecurrenceOption,
  oldRule: RecurrenceRule,
  oldFirst: string,
  occurrenceDate: string,
  formDate: string,
): string {
  if (
    option.type === 'monthly' ||
    option.type === 'yearly' ||
    (option.type === 'custom' &&
      (option.unit === 'month' || option.unit === 'year'))
  ) {
    const isYearly =
      option.type === 'yearly' ||
      (option.type === 'custom' && option.unit === 'year')
    if (isYearly) {
      const yearOffset =
        partsOf(occurrenceDate).year - partsOf(oldFirst).year
      return addMonths(formDate, -yearOffset * 12)
    }
    return addMonths(
      formDate,
      -monthDiff(occurrenceDate, oldFirst),
    )
  }
  const actualFirst = firstOccurrence(oldFirst, oldRule) ?? oldFirst
  const delta = diffDays(formDate, occurrenceDate)
  return addDays(actualFirst, delta)
}
