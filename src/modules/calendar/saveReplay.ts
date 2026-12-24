/**
 * 回应丢了以后再存的统一规则：记下每次没结果的保存，用 planEventSeriesChange
 * 算出「如果那次存好了应该是什么样」，重取服务器数据后按同一套比对，再决定
 * 当作存好、接着存、正常重发还是锁住。纯函数，不碰网络。
 */
import { parseDateParts } from '../../../shared/logic/dateTime.ts'
import {
  buildRule,
  occurrenceNumber,
  type RecurrenceOption,
  type RecurrenceRule,
} from '../../../shared/logic/recurrence.ts'
import {
  planEventSeriesChange,
  type SeriesEvent,
  type SeriesOverride,
} from '../../../shared/logic/eventSeries.ts'
import type { EventInput } from '../../../shared/schemas/index.ts'
import type {
  CategoryDto,
  DeleteScope,
  EventDto,
  EventOverrideDto,
} from './calendarApi.ts'
import {
  dateMonthSerial,
  firstDateOfMonth,
  lastDateOfMonth,
  type CalendarDateRange,
} from './calendarMath.ts'
import type { VerifiedData } from './calendarStoreTypes.ts'
import { adjustRepeatForDate, repeatSame } from './eventRepeat.ts'

export type ReplayAttemptKind = 'create' | 'update'

export interface ReplayAttempt {
  kind: ReplayAttemptKind
  /** 新建时是新建用的 id；修改时是那次发出去的日程 id。 */
  eventId: string
  occurrenceDate: string
  /** 真正发出去的范围（「这次和以后」之后接着存会改成「全部」）。 */
  scope: DeleteScope
  /** 用户点保存时选的范围，用来判断「这次选的和上次不一样」。 */
  selectedScope: DeleteScope
  updatedAt: string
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
  eventId: string
  occurrenceDate: string
  scope: DeleteScope
  selectedScope?: DeleteScope
  updatedAt: string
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
    eventId: params.eventId,
    occurrenceDate: params.occurrenceDate,
    scope: params.scope,
    selectedScope: params.selectedScope ?? params.scope,
    updatedAt: params.updatedAt,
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

function validDate(value: string): boolean {
  const parts = parseDateParts(value)
  return (
    parts !== null &&
    parts.year >= 1900 &&
    parts.year <= 2100 &&
    parts.month >= 1 &&
    parts.month <= 12 &&
    parts.day >= 1 &&
    parts.day <= 31
  )
}

function monthRange(date: string): CalendarDateRange {
  const serial = dateMonthSerial(date)
  return { from: firstDateOfMonth(serial), to: lastDateOfMonth(serial) }
}

/** 重取时要补上的月份：点开那次、每次发送的日期、现在表单的日期。 */
export function replayExtraRanges(params: {
  attempts: readonly ReplayAttempt[]
  clickedDate?: string
  openedDate?: string
  formDate: string
}): CalendarDateRange[] {
  const dates = new Set<string>()
  const add = (value: string | undefined): void => {
    if (value !== undefined && validDate(value)) dates.add(value)
  }
  add(params.clickedDate)
  add(params.openedDate)
  add(params.formDate)
  for (const attempt of params.attempts) {
    add(attempt.occurrenceDate)
    add(attempt.input.date)
    add(attempt.beforeEvent?.date)
    for (const override of attempt.beforeOverrides) {
      const patchDate = override.patch?.date
      if (typeof patchDate === 'string') add(patchDate)
    }
  }
  const seen = new Set<string>()
  const ranges: CalendarDateRange[] = []
  for (const date of dates) {
    const range = monthRange(date)
    const key = `${range.from}|${range.to}`
    if (seen.has(key)) continue
    seen.add(key)
    ranges.push(range)
  }
  return ranges
}

function normalizeCategory(
  value: string | null,
  categories: readonly CategoryDto[],
): string | null {
  if (value === null) {
    return categories.find((item) => item.isDefault)?.id ?? null
  }
  if (categories.length === 0) return value
  if (categories.some((item) => item.id === value)) return value
  return (
    categories.find((item) => item.isDefault)?.id ??
    categories[0]?.id ??
    value
  )
}

function toSeriesEvent(event: EventDto): SeriesEvent {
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

function toSeriesOverride(override: EventOverrideDto): SeriesOverride {
  return {
    occurrenceDate: override.occurrenceDate,
    action: override.action,
    patch: override.patch,
    completedAt: override.completedAt,
  }
}

function sameRule(a: RecurrenceRule, b: RecurrenceRule): boolean {
  if (a.type !== b.type) return false
  if (a.type === 'rrule' && b.type === 'rrule') return a.rrule === b.rrule
  return true
}

/** 只比内容、重复规则和首次日期；不看完成记录、updatedAt。 */
function eventMatchesExpected(
  actual: EventDto,
  expected: SeriesEvent,
  categories: readonly CategoryDto[],
): boolean {
  return (
    actual.kind === expected.kind &&
    actual.title === expected.title &&
    actual.note === expected.note &&
    normalizeCategory(actual.categoryId, categories) ===
      normalizeCategory(expected.categoryId, categories) &&
    actual.date === expected.date &&
    actual.allDay === expected.allDay &&
    actual.startTime === expected.startTime &&
    actual.endTime === expected.endTime &&
    actual.remindMinutes === expected.remindMinutes &&
    sameRule(actual.rule, expected.rule)
  )
}

function canonicalPatch(
  patch: Record<string, unknown>,
  categories: readonly CategoryDto[],
): string {
  const normalized: Record<string, unknown> = {}
  for (const key of Object.keys(patch).sort()) {
    const value = patch[key]
    if (value === undefined) continue
    if (key === 'categoryId') {
      normalized[key] = normalizeCategory(
        typeof value === 'string' ? value : null,
        categories,
      )
    } else {
      normalized[key] = value
    }
  }
  return JSON.stringify({ action: 'modify', patch: normalized })
}

/** 单次改动的内容摘要，忽略完成记录；只勾了完成的空改动当作没有。 */
function overrideContent(
  override: EventOverrideDto | SeriesOverride | undefined,
  categories: readonly CategoryDto[],
): string | null {
  if (!override) return null
  if (override.action === 'cancel') return JSON.stringify({ action: 'cancel' })
  const patch = override.patch as Record<string, unknown>
  if (Object.keys(patch).every((key) => patch[key] === undefined)) return null
  return canonicalPatch(patch, categories)
}

function findOverrideInList(
  overrides: readonly SeriesOverride[],
  occurrenceDate: string,
): SeriesOverride | undefined {
  return overrides.find((item) => item.occurrenceDate === occurrenceDate)
}

function findOverrideInMap(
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

function overridesForEvent(
  overrides: ReadonlyMap<string, EventOverrideDto>,
  eventId: string,
): EventOverrideDto[] {
  const list: EventOverrideDto[] = []
  for (const override of overrides.values()) {
    if (override.eventId === eventId) list.push(structuredClone(override))
  }
  return list
}

export interface ExpectedSegment {
  event: SeriesEvent
  overrides: SeriesOverride[]
}

export interface ExpectedState {
  primaryId: string
  primary: ExpectedSegment
  newSegment?: { id: string; event: SeriesEvent; overrides: SeriesOverride[] }
}

function expectedCreatedState(attempt: ReplayAttempt): ExpectedState | null {
  try {
    const rule = buildRule(
      attempt.input.date,
      attempt.input.repeat as RecurrenceOption,
    )
    return {
      primaryId: attempt.eventId,
      primary: {
        event: {
          kind: attempt.input.kind,
          title: attempt.input.title,
          note: attempt.input.note,
          categoryId: attempt.input.categoryId ?? null,
          date: attempt.input.date,
          allDay: attempt.input.allDay,
          startTime: attempt.input.startTime,
          endTime: attempt.input.endTime,
          remindMinutes: attempt.input.remindMinutes,
          rule,
          completedAt: null,
        },
        overrides: [],
      },
    }
  } catch {
    return null
  }
}

/** 用 planEventSeriesChange 算出这次如果存好了应该是什么样。 */
export function expectedStateForAttempt(
  attempt: ReplayAttempt,
  categories: readonly CategoryDto[],
): ExpectedState | null {
  if (attempt.kind === 'create') return expectedCreatedState(attempt)
  if (!attempt.beforeEvent) return null
  try {
    const plan = planEventSeriesChange({
      event: toSeriesEvent(attempt.beforeEvent),
      overrides: attempt.beforeOverrides.map(toSeriesOverride),
      scope: attempt.scope,
      occurrenceDate: attempt.occurrenceDate,
      input: attempt.input,
      normalizeCategory: (value) => normalizeCategory(value, categories),
    })
    const result: ExpectedState = {
      primaryId: attempt.eventId,
      primary: { event: plan.event, overrides: plan.overrides },
    }
    if (plan.scope === 'after' && plan.newEvent && attempt.newId !== undefined) {
      result.newSegment = {
        id: attempt.newId,
        event: plan.newEvent,
        overrides: plan.newOverrides ?? [],
      }
    }
    return result
  } catch {
    return null
  }
}

function attemptMatchesExpected(
  attempt: ReplayAttempt,
  expected: ExpectedState,
  verified: VerifiedData,
  categories: readonly CategoryDto[],
): boolean {
  const actualPrimary = verified.events.get(attempt.eventId)
  if (
    !actualPrimary ||
    !eventMatchesExpected(actualPrimary, expected.primary.event, categories)
  ) {
    return false
  }
  const expectedPrimaryOverride = findOverrideInList(
    expected.primary.overrides,
    attempt.occurrenceDate,
  )
  const actualPrimaryOverride = findOverrideInMap(
    verified.overrides,
    attempt.eventId,
    attempt.occurrenceDate,
  )
  if (
    overrideContent(expectedPrimaryOverride, categories) !==
    overrideContent(actualPrimaryOverride, categories)
  ) {
    return false
  }
  if (expected.newSegment) {
    const actualNew = verified.events.get(expected.newSegment.id)
    if (
      !actualNew ||
      !eventMatchesExpected(actualNew, expected.newSegment.event, categories)
    ) {
      return false
    }
    const expectedNewOverride = findOverrideInList(
      expected.newSegment.overrides,
      attempt.occurrenceDate,
    )
    const actualNewOverride = findOverrideInMap(
      verified.overrides,
      expected.newSegment.id,
      attempt.occurrenceDate,
    )
    if (
      overrideContent(expectedNewOverride, categories) !==
      overrideContent(actualNewOverride, categories)
    ) {
      return false
    }
  }
  return true
}

function completionSignature(
  eventCompletedAt: string | null,
  overrides: readonly {
    occurrenceDate: string
    action: 'cancel' | 'modify'
    completedAt?: string | null
  }[],
): string {
  const records = overrides
    .map(
      (item) =>
        [item.occurrenceDate, item.action, item.completedAt ?? ''] as const,
    )
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
  return JSON.stringify([eventCompletedAt, records])
}

/** 服务器是不是还停在这次发之前的样子（updatedAt 一样，或只有完成记录变了）。 */
function serverMatchesBefore(
  attempt: ReplayAttempt,
  verified: VerifiedData,
  categories: readonly CategoryDto[],
): boolean {
  if (attempt.kind === 'create') {
    if (verified.events.has(attempt.eventId)) return false
    if (attempt.newId !== undefined && verified.events.has(attempt.newId)) {
      return false
    }
    return true
  }
  if (!attempt.beforeEvent) return false
  const actual = verified.events.get(attempt.eventId)
  if (
    !actual ||
    !eventMatchesExpected(actual, toSeriesEvent(attempt.beforeEvent), categories)
  ) {
    return false
  }
  const beforeClicked = attempt.beforeOverrides.find(
    (item) => item.occurrenceDate === attempt.occurrenceDate,
  )
  const actualClicked = findOverrideInMap(
    verified.overrides,
    attempt.eventId,
    attempt.occurrenceDate,
  )
  if (
    overrideContent(beforeClicked, categories) !==
    overrideContent(actualClicked, categories)
  ) {
    return false
  }
  if (attempt.newId !== undefined && verified.events.has(attempt.newId)) {
    return false
  }
  if (actual.updatedAt === attempt.beforeEvent.updatedAt) return true
  const actualOverrides = overridesForEvent(verified.overrides, attempt.eventId)
  const beforeSignature = completionSignature(
    attempt.beforeEvent.completedAt,
    attempt.beforeOverrides,
  )
  const actualSignature = completionSignature(
    actual.completedAt,
    actualOverrides,
  )
  return beforeSignature !== actualSignature
}

export type ReplayAnalysis =
  | { kind: 'matched'; attemptIndex: number; expected: ExpectedState }
  | { kind: 'notSaved' }
  | { kind: 'deleted' }
  | { kind: 'locked' }

/** 拿重取回来的服务器样子，和列表里每一次「应该的样子」逐条比。 */
export function analyzeReplay(params: {
  attempts: readonly ReplayAttempt[]
  verified: VerifiedData
  categories: readonly CategoryDto[]
}): ReplayAnalysis {
  const { attempts, verified, categories } = params
  const expectedList = attempts.map((attempt) =>
    expectedStateForAttempt(attempt, categories),
  )
  for (let index = attempts.length - 1; index >= 0; index -= 1) {
    const attempt = attempts[index]
    const expected = expectedList[index]
    if (
      attempt &&
      expected &&
      attemptMatchesExpected(attempt, expected, verified, categories)
    ) {
      return { kind: 'matched', attemptIndex: index, expected }
    }
  }
  const firstAttempt = attempts[0]
  const newSegmentExists = attempts.some(
    (attempt) =>
      attempt.newId !== undefined && verified.events.has(attempt.newId),
  )
  if (
    firstAttempt &&
    !newSegmentExists &&
    serverMatchesBefore(firstAttempt, verified, categories)
  ) {
    return { kind: 'notSaved' }
  }
  for (let index = 0; index < attempts.length; index += 1) {
    const attempt = attempts[index]
    if (!attempt || attempt.kind === 'create') continue
    const expected = expectedList[index]
    if (!verified.events.has(attempt.eventId)) return { kind: 'deleted' }
    if (
      expected?.newSegment &&
      !verified.events.has(expected.newSegment.id)
    ) {
      return { kind: 'deleted' }
    }
  }
  for (let index = 0; index < attempts.length; index += 1) {
    const attempt = attempts[index]
    if (!attempt || attempt.kind !== 'create') continue
    if (!verified.events.has(attempt.eventId)) return { kind: 'notSaved' }
  }
  return { kind: 'locked' }
}

function occursOn(event: EventDto, date: string): boolean {
  try {
    return occurrenceNumber(event.date, event.rule, date) !== null
  } catch {
    return false
  }
}

function isCanceled(
  overrides: ReadonlyMap<string, EventOverrideDto>,
  eventId: string,
  occurrenceDate: string,
): boolean {
  return (
    findOverrideInMap(overrides, eventId, occurrenceDate)?.action === 'cancel'
  )
}

function displayedDate(
  overrides: ReadonlyMap<string, EventOverrideDto>,
  eventId: string,
  occurrenceDate: string,
): string {
  const override = findOverrideInMap(overrides, eventId, occurrenceDate)
  const patchDate = override?.action === 'modify'
    ? (override.patch as Record<string, unknown>).date
    : undefined
  return typeof patchDate === 'string' ? patchDate : occurrenceDate
}

/** 在服务器现在的重复里找点开那一次落在哪：原来的 occurrenceDate 优先，其次上次发的日期。 */
export function locateOccurrence(params: {
  event: EventDto
  overrides: ReadonlyMap<string, EventOverrideDto>
  originalOccurrenceDate: string
  lastSentDate: string
}): string | null {
  const { event, overrides, originalOccurrenceDate, lastSentDate } = params
  if (event.rule.type === 'none') return event.date
  if (
    occursOn(event, originalOccurrenceDate) &&
    !isCanceled(overrides, event.id, originalOccurrenceDate) &&
    displayedDate(overrides, event.id, originalOccurrenceDate) === lastSentDate
  ) {
    return originalOccurrenceDate
  }
  if (
    occursOn(event, lastSentDate) &&
    !isCanceled(overrides, event.id, lastSentDate)
  ) {
    return lastSentDate
  }
  return null
}

export interface ContinueTarget {
  eventId: string
  scope: DeleteScope
  occurrenceDate: string
  updatedAt: string
  input: EventInput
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
  expected: ExpectedState
  currentInput: EventInput
  currentScope: DeleteScope
  verified: VerifiedData
  categories: readonly CategoryDto[]
  repeatEditSeq?: number
}): ContinueResolution {
  const {
    matched,
    expected,
    currentInput,
    currentScope,
    verified,
  } = params
  if (matched.kind === 'update' && currentScope !== matched.selectedScope) {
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
  } else if (expected.newSegment) {
    targetId = expected.newSegment.id
    sentScope = 'all'
  } else {
    targetId = matched.eventId
    sentScope = 'all'
  }
  const serverTarget = verified.events.get(targetId)
  if (!serverTarget) return { kind: 'deleted' }
  let occurrenceDate: string
  if (serverTarget.rule.type === 'none') {
    occurrenceDate = serverTarget.date
  } else if (matched.kind === 'update' && matched.scope === 'one') {
    occurrenceDate = matched.occurrenceDate
  } else {
    const located = locateOccurrence({
      event: serverTarget,
      overrides: verified.overrides,
      originalOccurrenceDate: matched.occurrenceDate,
      lastSentDate: matched.input.date,
    })
    if (located === null) return { kind: 'locked' }
    occurrenceDate = located
  }
  const repeatUnchanged = params.repeatEditSeq !== undefined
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
      updatedAt: serverTarget.updatedAt,
      input: nextInput,
      beforeEvent: structuredClone(serverTarget),
      beforeOverrides: overridesForEvent(verified.overrides, targetId),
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
