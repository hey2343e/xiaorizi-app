/**
 * 添加、修改日程的表单数据和纯函数：默认时间、改开始时间、有没有改过、
 * 日期和重复的联动，以及发给接口的 EventInput。
 */
import {
  currentHourTime,
  formatTime,
  parseTimeParts,
} from '../../../shared/logic/dateTime.ts'
import {
  ALL_DAY_REMINDER_MAX,
  ALL_DAY_REMINDER_MIN,
  TIMED_REMIND_MINUTES,
  type EventInput,
  type EventKind,
} from '../../../shared/schemas/index.ts'
import {
  occurrenceNumber,
  type RecurrenceOption,
} from '../../../shared/logic/recurrence.ts'
import type { CategoryDto, EventDto, EventOverrideDto } from './calendarApi.ts'
import {
  adjustRepeatForDate,
  applyRepeatChoice,
  cloneRepeat,
  repeatForSave,
  repeatSame,
  restoreRepeatMonthday,
  scopeHintFlags,
} from './eventRepeat.ts'

export interface EventFormState {
  kind: EventKind
  title: string
  note: string
  date: string
  /** 点开那一次原来轮到的日期（不重复的和 date 一样）。 */
  originalDate: string
  allDay: boolean
  /** 日程的时间；全天时也留着，关掉全天不会变空。 */
  eventStart: string
  eventEnd: string
  /** 截止的几点；切到日程再切回来也留着。 */
  deadlineTime: string
  categoryId: string | null
  remindMinutes: number | null
  repeat: RecurrenceOption
}

function pad2(value: number): string {
  return String(value).padStart(2, '0')
}

export function shiftTime(time: string, minutes: number): string {
  const parts = parseTimeParts(time)
  if (!parts) return time
  const total = ((parts.hour * 60 + parts.minute + minutes) % 1440 + 1440) % 1440
  return formatTime(Math.floor(total / 60), total % 60)
}

/** 从 start 到 end 过了多少分钟；end 比 start 早算到第二天。 */
export function durationMinutes(start: string, end: string): number {
  const a = parseTimeParts(start)
  const b = parseTimeParts(end)
  if (!a || !b) return 60
  return (
    ((b.hour * 60 + b.minute - a.hour * 60 - a.minute) % 1440 + 1440) % 1440
  )
}

export function shiftEndForStart(
  oldStart: string,
  oldEnd: string,
  newStart: string,
): string {
  return shiftTime(newStart, durationMinutes(oldStart, oldEnd))
}

export function isNextDayTime(start: string, end: string): boolean {
  return end < start
}

/** 新建日程的默认时间：今天是下一个整点（23 点后是 23:00），其他日子 09:00，长 1 小时。 */
export function defaultEventTimes(
  date: string,
  today: string,
  now: number | Date,
  timeZone: string,
): { startTime: string; endTime: string } {
  const hour = Number(currentHourTime(now, timeZone).slice(0, 2))
  const startHour = date === today ? Math.min(23, hour + 1) : 9
  const startTime = `${pad2(startHour)}:00`
  return { startTime, endTime: shiftTime(startTime, 60) }
}

export function resolveActiveCategoryId(
  categoryId: string | null,
  categories: readonly CategoryDto[],
): string | null {
  if (categoryId !== null && categories.some((item) => item.id === categoryId)) {
    return categoryId
  }
  const fallback = categories.find((item) => item.isDefault) ?? categories[0]
  return fallback?.id ?? categoryId
}

export function blankEventForm(params: {
  date: string
  today: string
  now: number | Date
  timeZone: string
  categoryId: string | null
  kind?: EventKind
  /** 点空白加日程时，开始就是点的那半个钟头，长 1 小时（23:30 的到第二天 00:30） */
  startTime?: string
}): EventFormState {
  const times = defaultEventTimes(
    params.date,
    params.today,
    params.now,
    params.timeZone,
  )
  const fixed =
    params.startTime && parseTimeParts(params.startTime)
      ? { startTime: params.startTime, endTime: shiftTime(params.startTime, 60) }
      : times
  return {
    kind: params.kind ?? 'event',
    title: '',
    note: '',
    date: params.date,
    originalDate: params.date,
    allDay: false,
    eventStart: fixed.startTime,
    eventEnd: fixed.endTime,
    deadlineTime: '23:59',
    categoryId: params.categoryId,
    remindMinutes: null,
    repeat: { type: 'none' },
  }
}

export interface EventFormFromDtoParams {
  event: EventDto
  override?: EventOverrideDto
  occurrenceDate: string
  displayDate: string
  timeZone: string
  categories: readonly CategoryDto[]
  today: string
  now: number | Date
}

function patchHas(
  patch: Record<string, unknown>,
  key: string,
): boolean {
  return (
    Object.prototype.hasOwnProperty.call(patch, key) &&
    patch[key] !== undefined
  )
}

/** 从接口的一条日程和这一次的单次改动，做出弹窗里看到的表单。 */
export function eventFormFromDto(
  params: EventFormFromDtoParams,
): EventFormState {
  const { event, override, occurrenceDate, displayDate, categories } = params
  const patch =
    override && override.action === 'modify'
      ? (override.patch as Record<string, unknown>)
      : {}
  const kind = patchHas(patch, 'kind')
    ? (patch.kind as EventKind)
    : event.kind
  const title = patchHas(patch, 'title')
    ? (patch.title as string)
    : event.title
  const note = patchHas(patch, 'note')
    ? (patch.note as string)
    : event.note
  const allDay = patchHas(patch, 'allDay')
    ? Boolean(patch.allDay)
    : event.allDay
  const startTime = patchHas(patch, 'startTime')
    ? (patch.startTime as string | null)
    : event.startTime
  const endTime = patchHas(patch, 'endTime')
    ? (patch.endTime as string | null)
    : event.endTime
  const categoryRaw = patchHas(patch, 'categoryId')
    ? (patch.categoryId as string | null)
    : event.categoryId
  const remindMinutes = patchHas(patch, 'remindMinutes')
    ? (patch.remindMinutes as number | null)
    : event.remindMinutes
  const date = patchHas(patch, 'date') && typeof patch.date === 'string'
    ? patch.date
    : displayDate || occurrenceDate
  const times = defaultEventTimes(
    date,
    params.today,
    params.now,
    params.timeZone,
  )
  const eventStart =
    kind === 'event' && !allDay && startTime !== null
      ? startTime
      : times.startTime
  const eventEnd =
    kind === 'event' && !allDay && endTime !== null
      ? endTime
      : shiftTime(eventStart, 60)
  return {
    kind,
    title,
    note,
    date,
    originalDate: occurrenceDate,
    allDay: kind === 'event' ? allDay : false,
    eventStart,
    eventEnd,
    deadlineTime:
      kind === 'deadline' && startTime !== null ? startTime : '23:59',
    categoryId: resolveActiveCategoryId(categoryRaw, categories),
    remindMinutes:
      kind === 'deadline' ? null : (remindMinutes ?? null),
    repeat: cloneRepeat(event.repeat),
  }
}

export function effectiveStart(form: EventFormState): string | null {
  if (form.kind === 'deadline') return form.deadlineTime
  if (form.allDay) return null
  return form.eventStart
}

export function effectiveEnd(form: EventFormState): string | null {
  if (form.kind !== 'event' || form.allDay) return null
  return form.eventEnd
}

export function effectiveAllDay(form: EventFormState): boolean {
  return form.kind === 'event' && form.allDay
}

export function effectiveRemindMinutes(form: EventFormState): number | null {
  if (form.kind === 'deadline') return null
  return form.remindMinutes
}

export function toEventInput(
  form: EventFormState,
  repeat: RecurrenceOption = form.repeat,
): EventInput {
  return {
    kind: form.kind,
    title: form.title.trim(),
    note: form.note,
    date: form.date,
    allDay: effectiveAllDay(form),
    startTime: effectiveStart(form),
    endTime: effectiveEnd(form),
    categoryId: form.categoryId,
    remindMinutes: effectiveRemindMinutes(form),
    repeat: repeat as EventInput['repeat'],
  }
}

interface ComparableForm {
  kind: EventKind
  title: string
  note: string
  date: string
  allDay: boolean
  startTime: string | null
  endTime: string | null
  categoryId: string | null
  remindMinutes: number | null
  repeat: RecurrenceOption
}

function comparable(form: EventFormState): ComparableForm {
  return {
    kind: form.kind,
    title: form.title,
    note: form.note,
    date: form.date,
    allDay: effectiveAllDay(form),
    startTime: effectiveStart(form),
    endTime: effectiveEnd(form),
    categoryId: form.categoryId,
    remindMinutes: effectiveRemindMinutes(form),
    repeat: form.repeat,
  }
}

function sameComparable(a: ComparableForm, b: ComparableForm): boolean {
  return (
    a.kind === b.kind &&
    a.title === b.title &&
    a.note === b.note &&
    a.date === b.date &&
    a.allDay === b.allDay &&
    a.startTime === b.startTime &&
    a.endTime === b.endTime &&
    a.categoryId === b.categoryId &&
    a.remindMinutes === b.remindMinutes &&
    repeatSame(a.repeat, b.repeat)
  )
}

/** 有没有改过。只看真正会存进去的内容，切全天、切截止再切回来不算改了。 */
export function isEventFormDirty(
  initial: EventFormState,
  current: EventFormState,
): boolean {
  return !sameComparable(comparable(initial), comparable(current))
}

function reminderFits(
  kind: EventKind,
  allDay: boolean,
  minutes: number | null,
): boolean {
  if (minutes === null) return true
  if (kind === 'deadline') return false
  if (allDay) {
    return (
      Number.isInteger(minutes) &&
      minutes >= ALL_DAY_REMINDER_MIN &&
      minutes <= ALL_DAY_REMINDER_MAX
    )
  }
  return (TIMED_REMIND_MINUTES as readonly number[]).includes(minutes)
}

/** 开、关「全天」：提醒清成不提醒，原来的开始结束时间留着（和原型一样）。 */
export function setFormAllDay(
  form: EventFormState,
  allDay: boolean,
): EventFormState {
  return { ...form, allDay, remindMinutes: null }
}

/** 日程和截止来回切：提醒对不上的清成不提醒，时间两边都留着。 */
export function setFormKind(
  form: EventFormState,
  kind: EventKind,
): EventFormState {
  if (form.kind === kind) return form
  const next: EventFormState = { ...form, kind }
  return reminderFits(kind, next.allDay, next.remindMinutes)
    ? next
    : { ...next, remindMinutes: null }
}

/** 只改了日期（其他内容、重复设置都没动）。 */
export function isOnlyDateChanged(
  initial: EventFormState,
  current: EventFormState,
): boolean {
  if (initial.date === current.date) return false
  const expected: EventFormState = {
    ...initial,
    date: current.date,
    repeat: adjustRepeatForDate(initial.repeat, current.date),
  }
  return sameComparable(comparable(expected), comparable(current))
}

export interface DateChangeOptions {
  repeatTouched: boolean
  initialRepeat: RecurrenceOption
  initialDate: string
}

export function changeFormDate(
  form: EventFormState,
  newDate: string,
  options: DateChangeOptions,
): EventFormState {
  const baseRepeat = options.repeatTouched
    ? form.repeat
    : options.initialRepeat
  if (newDate === options.initialDate) {
    const repeat = options.repeatTouched
      ? restoreRepeatMonthday(
          options.initialRepeat,
          adjustRepeatForDate(baseRepeat, newDate),
        )
      : cloneRepeat(options.initialRepeat)
    return { ...form, date: newDate, repeat }
  }
  const repeat = adjustRepeatForDate(baseRepeat, newDate)
  return { ...form, date: newDate, repeat }
}

export function applyFormRepeatChoice(
  form: EventFormState,
  choice: RecurrenceOption,
  initial: EventFormState,
): EventFormState {
  const repeat = applyRepeatChoice(initial.repeat, choice, {
    formDate: form.date,
    initialDate: initial.date,
    originalDate: initial.originalDate,
  })
  return { ...form, repeat }
}

export function formRepeatForSave(
  initial: EventFormState,
  current: EventFormState,
): RecurrenceOption {
  return repeatForSave({
    originalRepeat: initial.repeat,
    formRepeat: current.repeat,
    initialDate: initial.date,
    originalDate: initial.originalDate,
    formDate: current.date,
  })
}

export interface EventScopeHints {
  multiWeekday: boolean
  dateOnly: boolean
}

export function scopeHintsForForm(
  initial: EventFormState,
  current: EventFormState,
  eventFirstDate: string,
): EventScopeHints {
  return scopeHintFlags({
    originalRepeat: initial.repeat,
    formRepeat: current.repeat,
    eventFirstDate,
    initialDate: initial.date,
    originalDate: initial.originalDate,
    formDate: current.date,
    otherContentChanged: !isOnlyDateChanged(initial, current),
  })
}

export interface FetchedEditBaseline {
  form: EventFormState
  eventFirstDate: string
  recurring: boolean
  baseSaveId: string
  displayDate: string
  /** 点开的那一次已经被单独取消了，或者新规则里轮不到那天。 */
  occurrenceGone: boolean
}

/** 打开「改日程」取回来以后，用同一次回应里的日程和单次改动算出弹窗的全部基准。 */
export function editBaselineFromFetched(params: {
  event: EventDto
  overrides: readonly EventOverrideDto[]
  originalDate: string
  categories: readonly CategoryDto[]
  today: string
  now: number | Date
  timeZone: string
}): FetchedEditBaseline {
  const { event, overrides, originalDate, categories } = params
  const override = overrides.find(
    (item) =>
      item.eventId === event.id && item.occurrenceDate === originalDate,
  )
  const cancelled = override?.action === 'cancel'
  let occurs: boolean
  if (event.rule.type === 'none') {
    occurs = event.date === originalDate
  } else {
    try {
      occurs = occurrenceNumber(event.date, event.rule, originalDate) !== null
    } catch {
      occurs = false
    }
  }
  const patchDate =
    override?.action === 'modify' &&
    typeof (override.patch as Record<string, unknown>).date === 'string'
      ? ((override.patch as Record<string, unknown>).date as string)
      : undefined
  const displayDate =
    patchDate ??
    (event.rule.type === 'none' ? event.date : originalDate)
  const form = eventFormFromDto({
    event,
    override,
    occurrenceDate: originalDate,
    displayDate,
    categories,
    today: params.today,
    now: params.now,
    timeZone: params.timeZone,
  })
  return {
    form,
    eventFirstDate: event.date,
    recurring: event.repeat.type !== 'none',
    baseSaveId: event.saveId,
    displayDate,
    occurrenceGone: cancelled || !occurs,
  }
}

export type FetchedEditDecision =
  | { outcome: 'same'; form: EventFormState; baseline: FetchedEditBaseline }
  | { outcome: 'replace'; form: EventFormState; baseline: FetchedEditBaseline }
  | { outcome: 'lock'; form: EventFormState; baseline: FetchedEditBaseline }
  | { outcome: 'gone'; form: EventFormState; baseline: FetchedEditBaseline }

/**
 * 取回来以后和打开时本地显示的比较，决定弹窗里留什么内容：
 * 一样就什么都不换；不一样而用户没动手就换成新的；不一样而用户已经改了就不换并锁住。
 * 只有勾没勾完成不一样不算不一样（表单里没有完成状态）。
 */
export function decideFetchedEdit(params: {
  localForm: EventFormState
  currentForm: EventFormState
  baseline: FetchedEditBaseline
}): FetchedEditDecision {
  const { localForm, currentForm, baseline } = params
  if (baseline.occurrenceGone) {
    return { outcome: 'gone', form: currentForm, baseline }
  }
  if (!isEventFormDirty(localForm, baseline.form)) {
    return { outcome: 'same', form: currentForm, baseline }
  }
  if (isEventFormDirty(localForm, currentForm)) {
    return { outcome: 'lock', form: currentForm, baseline }
  }
  return { outcome: 'replace', form: baseline.form, baseline }
}
