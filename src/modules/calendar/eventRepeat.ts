/**
 * 改日程时重复选项的纯函数：重复文字的日期跟随、monthday 什么时候带、
 * 「改哪几次」小字里的日期只挪这一次怎么判断。规则见 docs/02 第 9.4、docs/04。
 */
import {
  parseDateParts,
  weekdayIndexMonday,
} from '../../../shared/logic/dateTime.ts'
import {
  WEEKDAYS,
  type RecurrenceEnd,
  type RecurrenceOption,
  type Weekday,
} from '../../../shared/logic/recurrence.ts'
import { repeatShapeUnchanged } from '../../../shared/logic/eventSeries.ts'

type RepeatKind = 'day' | 'week' | 'month' | 'year' | null

export interface RepeatDateInput {
  /** 打开弹窗时显示的日期（挪过日子的按挪后的那天）。 */
  initialDate: string
  /** 点开那一次原来轮到的日期。 */
  originalDate: string
  /** 表单上现在的日期。 */
  formDate: string
}

export interface RepeatDates {
  /** 日期在表单里有没有动过（改走又改回来等于没动）。 */
  dateChanged: boolean
  /** 算星期几、几号、几月用的日期：没动日期用原来轮到的那天，动了才跟着新日期走。 */
  referenceDate: string
}

/** 重复相关的星期几、几号、几月统一从这里取日期，不要各算各的。 */
export function resolveRepeatDates(input: RepeatDateInput): RepeatDates {
  const dateChanged = input.formDate !== input.initialDate
  return {
    dateChanged,
    referenceDate: dateChanged ? input.formDate : input.originalDate,
  }
}

function cloneEnd(end: RecurrenceEnd): RecurrenceEnd {
  if (end.type === 'until') return { type: 'until', date: end.date }
  if (end.type === 'count') return { type: 'count', count: end.count }
  return { type: 'never' }
}

export function cloneRepeat(option: RecurrenceOption): RecurrenceOption {
  if (option.type === 'custom') {
    return {
      type: 'custom',
      n: option.n,
      unit: option.unit,
      ...(option.weekdays !== undefined
        ? { weekdays: [...option.weekdays] }
        : {}),
      ...(option.monthday !== undefined ? { monthday: option.monthday } : {}),
      end: cloneEnd(option.end),
    }
  }
  if (option.type === 'monthly' || option.type === 'yearly') {
    return option.monthday !== undefined
      ? { type: option.type, monthday: option.monthday }
      : { type: option.type }
  }
  return { type: option.type }
}

function normalizedRepeat(option: RecurrenceOption): Record<string, unknown> {
  if (option.type === 'custom') {
    return {
      type: option.type,
      n: option.n,
      unit: option.unit,
      weekdays: option.weekdays
        ? [...option.weekdays].sort(
            (a, b) => WEEKDAYS.indexOf(a) - WEEKDAYS.indexOf(b),
          )
        : undefined,
      monthday: option.monthday,
      end: cloneEnd(option.end),
    }
  }
  if (option.type === 'monthly' || option.type === 'yearly') {
    return { type: option.type, monthday: option.monthday }
  }
  return { type: option.type }
}

/** 两个重复选项逻辑上是不是一样（星期几不看先后顺序）。 */
export function repeatSame(
  a: RecurrenceOption,
  b: RecurrenceOption,
): boolean {
  return JSON.stringify(normalizedRepeat(a)) === JSON.stringify(normalizedRepeat(b))
}

export function repeatKindOf(option: RecurrenceOption): RepeatKind {
  if (option.type === 'none') return null
  if (option.type === 'daily') return 'day'
  if (option.type === 'weekly' || option.type === 'workday') return 'week'
  if (option.type === 'monthly') return 'month'
  if (option.type === 'yearly') return 'year'
  if (option.unit === 'day') return 'day'
  if (option.unit === 'week') return 'week'
  if (option.unit === 'month') return 'month'
  return 'year'
}

export function originalMonthday(option: RecurrenceOption): number | undefined {
  if (
    option.type === 'monthly' ||
    option.type === 'yearly' ||
    (option.type === 'custom' &&
      (option.unit === 'month' || option.unit === 'year'))
  ) {
    return option.monthday
  }
  return undefined
}

function withMonthday(
  option: RecurrenceOption,
  monthday: number,
): RecurrenceOption {
  if (option.type === 'monthly' || option.type === 'yearly') {
    return { type: option.type, monthday }
  }
  if (option.type === 'custom') {
    return {
      ...cloneRepeat(option),
      monthday,
    } as RecurrenceOption
  }
  return option
}

function withoutMonthday(option: RecurrenceOption): RecurrenceOption {
  if (option.type === 'monthly') return { type: 'monthly' }
  if (option.type === 'yearly') return { type: 'yearly' }
  if (
    option.type === 'custom' &&
    (option.unit === 'month' || option.unit === 'year') &&
    option.monthday !== undefined
  ) {
    return {
      type: 'custom',
      n: option.n,
      unit: option.unit,
      ...(option.weekdays !== undefined
        ? { weekdays: [...option.weekdays] }
        : {}),
      end: cloneEnd(option.end),
    }
  }
  return cloneRepeat(option)
}

function weekdayCode(date: string): Weekday {
  return WEEKDAYS[weekdayIndexMonday(date)]
}

function optionWeekdays(
  option: RecurrenceOption,
  referenceDate: string,
): Weekday[] {
  if (option.type === 'weekly') return [weekdayCode(referenceDate)]
  if (option.type === 'workday') return ['MO', 'TU', 'WE', 'TH', 'FR']
  if (option.type === 'custom' && option.unit === 'week') {
    return [...(option.weekdays ?? [])].sort(
      (a, b) => WEEKDAYS.indexOf(a) - WEEKDAYS.indexOf(b),
    )
  }
  return []
}

export function isMultiWeekdayRepeat(
  option: RecurrenceOption,
  referenceDate: string,
): boolean {
  return optionWeekdays(option, referenceDate).length > 1
}

function settingsSame(a: RecurrenceOption, b: RecurrenceOption): boolean {
  const intervalA = a.type === 'custom' ? a.n : 1
  const intervalB = b.type === 'custom' ? b.n : 1
  if (intervalA !== intervalB) return false
  const endA: RecurrenceEnd =
    a.type === 'custom' ? a.end : { type: 'never' }
  const endB: RecurrenceEnd =
    b.type === 'custom' ? b.end : { type: 'never' }
  return JSON.stringify(endA) === JSON.stringify(endB)
}

/**
 * 日期改了以后，重复选项怎么跟着变：
 * - 只选一个星期几的，星期几跟着新日期走；多选的（含工作日）不动；
 * - 每月、每年的几号跟着新日期走（去掉旧的 monthday）；
 * - 结束日期比新日期早时，不是多选星期几的就把结束日期带到新日期。
 */
export function adjustRepeatForDate(
  option: RecurrenceOption,
  newDate: string,
): RecurrenceOption {
  let next = cloneRepeat(option)
  if (next.type === 'custom' && next.unit === 'week') {
    const weekdays = next.weekdays ?? []
    if (weekdays.length === 1) {
      next = { ...next, weekdays: [weekdayCode(newDate)] }
    }
  }
  const kind = repeatKindOf(next)
  if (kind === 'month' || kind === 'year') {
    next = withoutMonthday(next)
  }
  if (
    next.type === 'custom' &&
    next.end.type === 'until' &&
    next.end.date < newDate &&
    !isMultiWeekdayRepeat(next, newDate)
  ) {
    next = { ...next, end: { type: 'until', date: newDate } }
  }
  return next
}

export interface RepeatChoiceContext {
  formDate: string
  initialDate: string
  originalDate: string
}

/**
 * 用户在重复弹窗里选好后，套回表单：
 * 没改日期、还是同一种按月/按年重复时，保留原来那一天的 monthday（如 2 月 28 日点开的每月 31 日）。
 */
export function applyRepeatChoice(
  original: RecurrenceOption,
  choice: RecurrenceOption,
  context: RepeatChoiceContext,
): RecurrenceOption {
  const next = cloneRepeat(choice)
  const { dateChanged } = resolveRepeatDates(context)
  if (dateChanged) {
    return repeatKindOf(next) === 'month' || repeatKindOf(next) === 'year'
      ? withoutMonthday(next)
      : next
  }
  const day = originalMonthday(original)
  if (day === undefined) return next
  const kind = repeatKindOf(next)
  if (kind !== repeatKindOf(original) || (kind !== 'month' && kind !== 'year')) {
    return next
  }
  return originalMonthday(next) === undefined ? withMonthday(next, day) : next
}

export interface RepeatForSaveInput {
  originalRepeat: RecurrenceOption
  formRepeat: RecurrenceOption
  initialDate: string
  originalDate: string
  formDate: string
}

/** 没动日期、还是按月或按年的同一种重复时，把原来那一天的 monthday 带回来（如 2 月 28 日点开的每月 31 日）。 */
export function restoreRepeatMonthday(
  originalRepeat: RecurrenceOption,
  repeat: RecurrenceOption,
): RecurrenceOption {
  const day = originalMonthday(originalRepeat)
  if (day === undefined) return repeat
  const kind = repeatKindOf(repeat)
  if (
    kind !== repeatKindOf(originalRepeat) ||
    (kind !== 'month' && kind !== 'year')
  ) {
    return repeat
  }
  return originalMonthday(repeat) === undefined
    ? withMonthday(repeat, day)
    : repeat
}

/** 发给接口的 repeat：没动日期也没动重复就原样发回；改了日期不带旧的 monthday。 */
export function repeatForSave(input: RepeatForSaveInput): RecurrenceOption {
  const { originalRepeat, formRepeat } = input
  const { dateChanged } = resolveRepeatDates(input)
  if (!dateChanged && repeatSame(formRepeat, originalRepeat)) {
    return cloneRepeat(originalRepeat)
  }
  let result = cloneRepeat(formRepeat)
  if (dateChanged) {
    const kind = repeatKindOf(result)
    if (kind === 'month' || kind === 'year') result = withoutMonthday(result)
    return result
  }
  return restoreRepeatMonthday(originalRepeat, result)
}

function specialOldWeekday(params: {
  originalRepeat: RecurrenceOption
  formRepeat: RecurrenceOption
  eventFirstDate: string
  formDate: string
  dateChanged: boolean
}): boolean {
  const {
    originalRepeat,
    formRepeat,
    eventFirstDate,
    formDate,
    dateChanged,
  } = params
  if (!dateChanged) return false
  const currentWeekdays = optionWeekdays(originalRepeat, eventFirstDate)
  if (currentWeekdays.length !== 1) return false
  const oldWeekday = currentWeekdays[0]
  const newWeekday = weekdayCode(formDate)
  const incomingWeekdays = optionWeekdays(formRepeat, formDate)
  if (incomingWeekdays.length === 1) {
    const requested = incomingWeekdays[0]
    if (requested !== oldWeekday) return false
    if (newWeekday === oldWeekday) return false
    return !settingsSame(originalRepeat, formRepeat)
  }
  // 只选一个星期几的，改了日期，原来的还在、新日期那个不在（还多选了别的），
  // 也是日期只挪点开的这一次（docs/07 E59）。
  return (
    incomingWeekdays.includes(oldWeekday) &&
    !incomingWeekdays.includes(newWeekday)
  )
}

export interface ScopeHintFlagsInput {
  originalRepeat: RecurrenceOption
  formRepeat: RecurrenceOption
  eventFirstDate: string
  /** 点开那一次实际显示的日期（单独挪过日子的按挪后的那天）。 */
  initialDate: string
  /** 点开那一次原来轮到的日期。 */
  originalDate: string
  formDate: string
  /** 除了日期以外是不是什么都没改（包括标题、时间、重复设置等）。 */
  otherContentChanged: boolean
}

/** 传给 ScopeSheet 的 multiWeekday、dateOnly。 */
export function scopeHintFlags(input: ScopeHintFlagsInput): {
  multiWeekday: boolean
  dateOnly: boolean
} {
  const {
    originalRepeat,
    formRepeat,
    eventFirstDate,
    initialDate,
    originalDate,
    formDate,
    otherContentChanged,
  } = input
  const { dateChanged } = resolveRepeatDates({
    initialDate,
    originalDate,
    formDate,
  })
  if (!dateChanged || repeatKindOf(originalRepeat) === null) {
    return { multiWeekday: false, dateOnly: false }
  }
  const special = specialOldWeekday({
    originalRepeat,
    formRepeat,
    eventFirstDate,
    formDate,
    dateChanged,
  })
  const shapeUnchanged = repeatShapeUnchanged({
    current: originalRepeat,
    incoming: formRepeat,
    currentDate: eventFirstDate,
    formDate,
    dateChanged,
    specialOldWeekday: special,
  })
  const multiWeekday =
    shapeUnchanged &&
    (isMultiWeekdayRepeat(originalRepeat, eventFirstDate) || special)
  return {
    multiWeekday,
    dateOnly: multiWeekday && !otherContentChanged,
  }
}

/** 把日期字符串的月、日写成「12月6日」。 */
export function monthDayText(date: string): string {
  const parts = parseDateParts(date)
  return parts ? `${parts.month}月${parts.day}日` : date
}
