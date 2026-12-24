/**
 * 保存日程时的请求内容、错误分类，以及冲突后重新取回来时怎么和表单比。
 * 纯函数，不碰网络。
 */
import { parseDateParts } from '../../../shared/logic/dateTime.ts'
import {
  WEEKDAYS,
  occurrenceNumber,
  type RecurrenceOption,
} from '../../../shared/logic/recurrence.ts'
import {
  ApiError,
  NetworkError,
  RequestAbortedError,
} from '../../lib/api.ts'
import type { EventInput } from '../../../shared/schemas/index.ts'
import type {
  CategoryDto,
  DeleteScope,
  EventDto,
  EventOverrideDto,
  UpdateEventRequest,
} from './calendarApi.ts'
import { resolveActiveCategoryId } from './eventForm.ts'
import { repeatSame } from './eventRepeat.ts'

export const EVENT_SAVE_TIMEOUT_MS = 20000

export interface CreateRequestBody extends EventInput {
  id: string
}

export function buildCreateBody(
  id: string,
  input: EventInput,
): CreateRequestBody {
  return { id, ...input }
}

export interface UpdateBodyParams {
  scope: DeleteScope
  occurrenceDate: string
  updatedAt: string
  input: EventInput
  newId?: string
}

export function buildUpdateRequest(params: UpdateBodyParams): UpdateEventRequest {
  return {
    scope: params.scope,
    occurrenceDate: params.occurrenceDate,
    updatedAt: params.updatedAt,
    input: params.input,
    ...(params.scope === 'after' && params.newId !== undefined
      ? { newId: params.newId }
      : {}),
  }
}

/** 两次发出去的 EventInput 内容是不是一样（标题、日期、重复等全部）。 */
export function sameEventInput(a: EventInput, b: EventInput): boolean {
  return (
    a.kind === b.kind &&
    a.title === b.title &&
    a.note === b.note &&
    a.date === b.date &&
    a.allDay === b.allDay &&
    a.startTime === b.startTime &&
    a.endTime === b.endTime &&
    (a.categoryId ?? null) === (b.categoryId ?? null) &&
    a.remindMinutes === b.remindMinutes &&
    repeatSame(a.repeat, b.repeat)
  )
}


/** 日程的可编辑内容摘要（不含 updatedAt 和完成时刻），用来判断本地更新是不是只来自自己勾完成。 */
export function eventContentKey(event: EventDto): string {
  return JSON.stringify([
    event.kind,
    event.title,
    event.note,
    event.categoryId,
    event.date,
    event.allDay,
    event.startTime,
    event.endTime,
    event.remindMinutes,
    event.repeat,
  ])
}

export type SaveErrorKind = 'stale' | 'deleted' | 'network' | 'aborted' | 'other'

export function classifySaveError(error: unknown): SaveErrorKind {
  if (error instanceof RequestAbortedError) return 'aborted'
  if (error instanceof NetworkError) return 'network'
  if (error instanceof ApiError) {
    if (error.status === 404) return 'deleted'
    if (error.status === 409) return 'stale'
  }
  return 'other'
}

export function isNetworkSaveError(error: unknown): boolean {
  return error instanceof NetworkError
}

interface VisibleFields {
  kind: EventDto['kind']
  title: string
  note: string
  categoryId: string | null
  date: string
  allDay: boolean
  startTime: string | null
  endTime: string | null
  remindMinutes: number | null
}

function patchHas(patch: Record<string, unknown>, key: string): boolean {
  return (
    Object.prototype.hasOwnProperty.call(patch, key) &&
    patch[key] !== undefined
  )
}

function visibleFields(params: {
  event: EventDto
  override?: EventOverrideDto
  occurrenceDate: string
  categories: readonly CategoryDto[]
}): VisibleFields {
  const { event, override, occurrenceDate, categories } = params
  const patch =
    override && override.action === 'modify'
      ? (override.patch as Record<string, unknown>)
      : {}
  const kind = patchHas(patch, 'kind')
    ? (patch.kind as EventDto['kind'])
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
  const patchDate =
    patchHas(patch, 'date') && typeof patch.date === 'string'
      ? patch.date
      : null
  const date =
    patchDate ??
    (event.rule.type === 'none' ? event.date : occurrenceDate)
  return {
    kind,
    title,
    note,
    categoryId: resolveActiveCategoryId(categoryRaw, categories),
    date,
    allDay,
    startTime,
    endTime,
    remindMinutes,
  }
}

function inputFields(input: EventInput): VisibleFields {
  return {
    kind: input.kind,
    title: input.title,
    note: input.note,
    categoryId: input.categoryId ?? null,
    date: input.date,
    allDay: input.allDay,
    startTime: input.startTime,
    endTime: input.endTime,
    remindMinutes: input.remindMinutes,
  }
}

function sameFields(a: VisibleFields, b: VisibleFields): boolean {
  return (
    a.kind === b.kind &&
    a.title === b.title &&
    a.note === b.note &&
    a.categoryId === b.categoryId &&
    a.date === b.date &&
    a.allDay === b.allDay &&
    a.startTime === b.startTime &&
    a.endTime === b.endTime &&
    a.remindMinutes === b.remindMinutes
  )
}

function weekdayIndex(code: string): number {
  return (WEEKDAYS as readonly string[]).indexOf(code)
}

function normalizedOption(
  option: RecurrenceOption,
  date: string,
): Record<string, unknown> {
  if (option.type === 'custom') {
    return {
      type: option.type,
      n: option.n,
      unit: option.unit,
      weekdays: option.weekdays
        ? [...option.weekdays]
            .map(weekdayIndex)
            .sort((a, b) => a - b)
        : undefined,
      monthday:
        option.monthday ??
        (option.unit === 'month' || option.unit === 'year'
          ? parseDateParts(date)?.day
          : undefined),
      end: option.end,
    }
  }
  if (option.type === 'monthly' || option.type === 'yearly') {
    return {
      type: option.type,
      monthday: option.monthday ?? parseDateParts(date)?.day,
    }
  }
  return { type: option.type }
}

function repeatMatches(
  expected: RecurrenceOption,
  actual: RecurrenceOption,
  expectedDate: string,
): boolean {
  return (
    JSON.stringify(normalizedOption(expected, expectedDate)) ===
    JSON.stringify(normalizedOption(actual, expectedDate))
  )
}

export interface MatchSavedParams {
  event: EventDto
  override?: EventOverrideDto
  occurrenceDate: string
  categories: readonly CategoryDto[]
  input: EventInput
  scope: DeleteScope
  /** 发出去之前本地的日程首次日期，用来判断整段日期真的挪过去了。 */
  previousEventDate?: string
}

function occursOn(
  firstDate: string,
  rule: EventDto['rule'],
  date: string,
): boolean {
  try {
    return occurrenceNumber(firstDate, rule, date) !== null
  } catch {
    return false
  }
}

function overridePatchDate(override?: EventOverrideDto): string | null {
  if (!override || override.action !== 'modify') return null
  const patch = override.patch as Record<string, unknown>
  return patchHas(patch, 'date') && typeof patch.date === 'string'
    ? patch.date
    : null
}

/** 冲突后重新取回来的这一条，是不是已经和刚才填的一样（上次其实存好了）。 */
export function savedContentMatchesForm(params: MatchSavedParams): boolean {
  const {
    event,
    override,
    occurrenceDate,
    categories,
    input,
    scope,
    previousEventDate,
  } = params
  if (scope === 'one') {
    const visible = visibleFields({ event, override, occurrenceDate, categories })
    return sameFields(visible, inputFields(input))
  }
  if (scope === 'all') {
    if (
      event.rule.type === 'none' &&
      input.repeat.type !== 'none'
    ) {
      return false
    }
    const visible = visibleFields({
      event,
      override: undefined,
      occurrenceDate: event.date,
      categories,
    })
    const expected = inputFields(input)
    const fieldsSame =
      visible.kind === expected.kind &&
      visible.title === expected.title &&
      visible.note === expected.note &&
      visible.categoryId === expected.categoryId &&
      visible.allDay === expected.allDay &&
      visible.startTime === expected.startTime &&
      visible.endTime === expected.endTime &&
      visible.remindMinutes === expected.remindMinutes
    if (!fieldsSame) return false
    if (event.rule.type === 'none') {
      if (event.date !== input.date) return false
    } else if (occursOn(event.date, event.rule, occurrenceDate)) {
      const effectiveDate = overridePatchDate(override) ?? occurrenceDate
      if (
        effectiveDate !== input.date &&
        !(
          previousEventDate !== undefined &&
          event.date !== previousEventDate &&
          occursOn(event.date, event.rule, input.date)
        )
      ) {
        return false
      }
    } else if (!occursOn(event.date, event.rule, input.date)) {
      return false
    }
    if (input.repeat.type === 'none') {
      return event.rule.type === 'none' && visible.date === input.date
    }
    if (event.rule.type === 'none') return false
    const repeatSame = repeatMatches(input.repeat, event.repeat, input.date)
    if (!repeatSame) return false
    const movedDate = overridePatchDate(override)
    if (
      movedDate !== null &&
      movedDate === input.date &&
      occursOn(event.date, event.rule, occurrenceDate)
    ) {
      return true
    }
    return occursOn(event.date, event.rule, input.date)
  }
  // 「这次和以后」冲突时不能确定新的一段有没有建好，留给下一次保存处理。
  return false
}

export interface NewEventMatchParams {
  event: EventDto
  categories: readonly CategoryDto[]
  input: EventInput
}

/** 「这次和以后」返回 alreadySaved 时，新的一段和现在表单比一比。 */
export function newEventMatchesForm(params: NewEventMatchParams): boolean {
  const { event, categories, input } = params
  const visible = visibleFields({
    event,
    override: undefined,
    occurrenceDate: event.date,
    categories,
  })
  const expected = inputFields(input)
  const fieldsSame = sameFields(visible, expected)
  if (!fieldsSame) return false
  return (
    repeatMatches(input.repeat, event.repeat, input.date) &&
    event.date === input.date
  )
}
