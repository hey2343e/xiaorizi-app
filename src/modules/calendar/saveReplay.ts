/**
 * 回应丢了、或者服务器说 409 以后再保存的统一规则：不比较内容，只看服务器上的
 * 保存编号是不是自己发过的某一个。纯函数，不碰网络。
 */
import {
  occurrenceNumber,
  type RecurrenceOption,
} from '../../../shared/logic/recurrence.ts'
import type { EventInput } from '../../../shared/schemas/index.ts'
import type {
  DeleteScope,
  EventDto,
  EventOverrideDto,
} from './calendarApi.ts'
import { adjustRepeatForDate, repeatSame } from './eventRepeat.ts'

export type ReplayAttemptKind = 'create' | 'update'

export interface ReplayAttempt {
  kind: ReplayAttemptKind
  /** 这一次发出去的保存编号。 */
  saveId: string
  /** 新建时是新建用的 id；修改时是那次发出去的日程 id。 */
  eventId: string
  occurrenceDate: string
  /** 真正发出去的范围（「这次和以后」之后接着存会改成「全部」）。 */
  scope: DeleteScope
  /** 用户点保存时选的范围，用来判断「这次选的和上次不一样」。 */
  selectedScope: DeleteScope
  /** 这次发出去时带的 baseSaveId。 */
  baseSaveId: string
  input: EventInput
  /** 用户表单里的重复选项（发出去时可能换成服务器现在的次数）。 */
  formRepeat: EventInput['repeat']
  /** 用户点「确定」改重复的次数；和上次一样表示从上次以后没动过重复。 */
  repeatEditSeq: number
  newId?: string
  /** 发之前本地的这条日程和它的单次改动；新建时没有。 */
  beforeEvent?: EventDto
  beforeOverrides: EventOverrideDto[]
}

export interface ReplayAttemptParams {
  kind: ReplayAttemptKind
  saveId: string
  eventId: string
  occurrenceDate: string
  scope: DeleteScope
  selectedScope?: DeleteScope
  baseSaveId: string
  input: EventInput
  formRepeat?: RecurrenceOption
  repeatEditSeq?: number
  newId?: string
  beforeEvent?: EventDto
  beforeOverrides?: readonly EventOverrideDto[]
}

export function makeReplayAttempt(
  params: ReplayAttemptParams,
): ReplayAttempt {
  const attempt: ReplayAttempt = {
    kind: params.kind,
    saveId: params.saveId,
    eventId: params.eventId,
    occurrenceDate: params.occurrenceDate,
    scope: params.scope,
    selectedScope: params.selectedScope ?? params.scope,
    baseSaveId: params.baseSaveId,
    input: structuredClone(params.input),
    formRepeat: structuredClone(
      params.formRepeat ?? params.input.repeat,
    ) as EventInput['repeat'],
    repeatEditSeq: params.repeatEditSeq ?? 0,
    beforeOverrides: structuredClone([...(params.beforeOverrides ?? [])]),
  }
  if (params.newId !== undefined) attempt.newId = params.newId
  if (params.beforeEvent !== undefined) {
    attempt.beforeEvent = structuredClone(params.beforeEvent)
  }
  return attempt
}

/** 列表里有没有发过这个保存编号的那一次。 */
export function findAttemptBySaveId(
  attempts: readonly ReplayAttempt[],
  saveId: string,
): ReplayAttempt | undefined {
  for (let index = attempts.length - 1; index >= 0; index -= 1) {
    const attempt = attempts[index]
    if (attempt && attempt.saveId === saveId) return attempt
  }
  return undefined
}

/** 这一次后面还有没有没拿到结果的发送（可能晚到服务器，必须再发一次新的保存编号）。 */
export function hasLaterAttempt(
  attempts: readonly ReplayAttempt[],
  matched: ReplayAttempt,
): boolean {
  let index = -1
  for (let cursor = attempts.length - 1; cursor >= 0; cursor -= 1) {
    if (attempts[cursor]?.saveId === matched.saveId) {
      index = cursor
      break
    }
  }
  return index >= 0 && index < attempts.length - 1
}

function occursOn(event: EventDto, date: string): boolean {
  try {
    return occurrenceNumber(event.date, event.rule, date) !== null
  } catch {
    return false
  }
}

function isCanceled(
  overrides: readonly EventOverrideDto[],
  occurrenceDate: string,
): boolean {
  return overrides.some(
    (override) =>
      override.occurrenceDate === occurrenceDate &&
      override.action === 'cancel',
  )
}

function displayedDate(
  overrides: readonly EventOverrideDto[],
  occurrenceDate: string,
): string {
  const override = overrides.find(
    (item) => item.occurrenceDate === occurrenceDate,
  )
  const patchDate =
    override?.action === 'modify'
      ? (override.patch as Record<string, unknown>).date
      : undefined
  return typeof patchDate === 'string' ? patchDate : occurrenceDate
}

/** 在服务器现在的重复里找点开那一次落在哪：原来的 occurrenceDate 优先，其次上次发的日期。 */
export function locateOccurrence(params: {
  event: EventDto
  overrides: readonly EventOverrideDto[]
  originalOccurrenceDate: string
  lastSentDate: string
}): string | null {
  const { event, overrides, originalOccurrenceDate, lastSentDate } = params
  if (event.rule.type === 'none') return event.date
  if (
    occursOn(event, originalOccurrenceDate) &&
    !isCanceled(overrides, originalOccurrenceDate) &&
    displayedDate(overrides, originalOccurrenceDate) === lastSentDate
  ) {
    return originalOccurrenceDate
  }
  if (
    occursOn(event, lastSentDate) &&
    !isCanceled(overrides, lastSentDate)
  ) {
    return lastSentDate
  }
  return null
}


/** 服务器上已经是不重复的：按月、按年按现在表单的日期算，不带旧的那一天。 */
function withoutStaleMonthday(option: EventInput['repeat']): EventInput['repeat'] {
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
      end:
        option.end.type === 'until'
          ? { type: 'until', date: option.end.date }
          : option.end.type === 'count'
            ? { type: 'count', count: option.end.count }
            : { type: 'never' },
    }
  }
  return option
}

export interface ContinueTarget {
  eventId: string
  scope: DeleteScope
  occurrenceDate: string
  input: EventInput
  baseSaveId: string
  beforeEvent: EventDto
  beforeOverrides: EventOverrideDto[]
}

export type ContinueResolution =
  | { kind: 'target'; target: ContinueTarget }
  | { kind: 'locked' }
  | { kind: 'deleted' }

/** 上次已经存好、表单又改过：算出这次往哪条日程、哪个 occurrenceDate、带什么 repeat 接着存。 */
export function resolveContinueTarget(params: {
  matched: ReplayAttempt
  serverEvent: EventDto
  serverOverrides: readonly EventOverrideDto[]
  currentInput: EventInput
  currentScope: DeleteScope
  repeatEditSeq?: number
}): ContinueResolution {
  const {
    matched,
    serverEvent,
    serverOverrides,
    currentInput,
    currentScope,
  } = params
  // 先看范围：用户这次选的和存好的那一次不一样就锁住。
  if (
    matched.kind === 'update' &&
    currentScope !== matched.selectedScope
  ) {
    return { kind: 'locked' }
  }
  let targetId: string
  let sentScope: DeleteScope
  if (matched.kind === 'create') {
    targetId = matched.eventId
    sentScope = 'all'
  } else if (matched.scope === 'one') {
    targetId = matched.eventId
    sentScope = 'one'
  } else if (matched.scope === 'all') {
    targetId = matched.eventId
    sentScope = 'all'
  } else {
    if (matched.newId === undefined) return { kind: 'locked' }
    if (serverEvent.id === matched.newId) {
      targetId = matched.newId
      sentScope = 'all'
    } else if (
      matched.kind === 'update' &&
      serverEvent.id === matched.eventId &&
      serverEvent.saveId === matched.saveId
    ) {
      // 点开的是第一次时，服务器把「这次和以后」按「全部」存在原来那条上。
      targetId = matched.eventId
      sentScope = 'all'
    } else {
      return { kind: 'locked' }
    }
  }
  if (serverEvent.id !== targetId) return { kind: 'locked' }
  const serverTarget = serverEvent
  const targetOverrides = serverOverrides.filter(
    (override) => override.eventId === targetId,
  )
  let occurrenceDate: string
  if (serverTarget.rule.type === 'none') {
    occurrenceDate = serverTarget.date
  } else if (matched.kind === 'update' && matched.scope === 'one') {
    occurrenceDate = matched.occurrenceDate
  } else {
    const located = locateOccurrence({
      event: serverTarget,
      overrides: targetOverrides,
      originalOccurrenceDate: matched.occurrenceDate,
      lastSentDate: matched.input.date,
    })
    if (located === null) return { kind: 'locked' }
    occurrenceDate = located
  }
  const repeatUnchanged =
    params.repeatEditSeq !== undefined
      ? params.repeatEditSeq === matched.repeatEditSeq
      : repeatSame(currentInput.repeat, matched.formRepeat)
  let nextRepeat: EventInput['repeat']
  if (repeatUnchanged && sentScope !== 'one') {
    const carried = structuredClone(
      serverTarget.repeat,
    ) as RecurrenceOption
    nextRepeat = (
      serverTarget.rule.type !== 'none' &&
      currentInput.date !== matched.input.date
        ? adjustRepeatForDate(carried, currentInput.date)
        : carried
    ) as EventInput['repeat']
  } else {
    nextRepeat = structuredClone(currentInput.repeat)
  }
  if (serverTarget.rule.type === 'none' && sentScope !== 'one') {
    nextRepeat = withoutStaleMonthday(nextRepeat)
  }
  const nextInput: EventInput = {
    ...structuredClone(currentInput),
    repeat: nextRepeat,
  }
  return {
    kind: 'target',
    target: {
      eventId: targetId,
      scope: sentScope,
      occurrenceDate,
      input: nextInput,
      baseSaveId: serverTarget.saveId,
      beforeEvent: structuredClone(serverTarget),
      beforeOverrides: structuredClone(targetOverrides),
    },
  }
}

/** 表单现在发出去的内容和那次记下来的是不是一样（重复按用户表单里的比）。 */
export function sameAsAttemptForm(
  matched: ReplayAttempt,
  currentInput: EventInput,
): boolean {
  return sameInput(
    { ...matched.input, repeat: matched.formRepeat },
    currentInput,
  )
}

function sameInput(a: EventInput, b: EventInput): boolean {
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
