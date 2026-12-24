/**
 * 保存日程的流程：第一次保存带打开弹窗时的 updatedAt；
 * 回应丢了以后记下每次没结果的保存，再点保存先重取相关月份核对，
 * 再按统一规则决定当作存好、接着存、正常重发还是锁住。
 */
import type { EventInput } from '../../../shared/schemas/index.ts'
import type { UpdateEventRequest } from './calendarApi.ts'
import {
  createEvent as apiCreateEvent,
  updateEvent as apiUpdateEvent,
} from './calendarApi.ts'
import type {
  CategoryDto,
  DeleteScope,
  EventDto,
  EventMutationResult,
  EventOverrideDto,
} from './calendarApi.ts'
import {
  analyzeReplay,
  makeReplayAttempt,
  replayExtraRanges,
  resolveContinueTarget,
  sameAsAttemptForm,
  type ReplayAttempt,
} from './saveReplay.ts'
import {
  buildCreateBody,
  buildUpdateRequest,
  classifySaveError,
  eventContentKey,
} from './eventSave.ts'
import {
  formRepeatForSave,
  toEventInput,
  type EventFormState,
} from './eventForm.ts'
import type { RecurrenceOption } from '../../../shared/logic/recurrence.ts'
import type {
  SavedMutationParams,
  VerifiedData,
} from './calendarStoreTypes.ts'
import type { CalendarDateRange } from './calendarMath.ts'

export type SaveAttemptInfo = ReplayAttempt

export interface EventSaveApi {
  createEvent: (
    input: EventInput,
    id?: string,
  ) => Promise<EventMutationResult>
  updateEvent: (
    eventId: string,
    body: UpdateEventRequest,
  ) => Promise<EventMutationResult>
}

export interface EventSaveHost {
  refresh: () => Promise<boolean>
  verify: (extraRanges?: readonly CalendarDateRange[]) => Promise<VerifiedData>
  getEvent: (eventId: string) => EventDto | undefined
  getOverrides: (eventId: string) => EventOverrideDto[]
  getCategories: () => readonly CategoryDto[]
  putEvent: (event: EventDto) => void
  applyMutation: (params: SavedMutationParams) => void
}

export type SaveFlowResult =
  | { kind: 'saved'; savedDate: string }
  | { kind: 'conflict'; updatedAt: string; eventId: string; locked: boolean }
  | { kind: 'deleted' }
  | { kind: 'network'; attempt?: SaveAttemptInfo }
  | { kind: 'failed'; attempt?: SaveAttemptInfo }
  | { kind: 'aborted' }

export interface RunEventSaveParams {
  host: EventSaveHost
  mode: 'add' | 'edit'
  form: EventFormState
  initial: EventFormState
  eventId?: string
  occurrenceDate?: string
  scope?: DeleteScope
  updatedAt?: string
  createId?: string
  splitId?: string
  /** 弹窗开着时已经记下的没结果的保存（按先后顺序）。 */
  attempts?: readonly SaveAttemptInfo[]
  /** 打开弹窗时本地日程的内容摘要，用来认「只有完成记录变了」。 */
  initialEventKey?: string
  /** 打开弹窗时本地日程的 updatedAt。 */
  initialUpdatedAt?: string
  /** 弹窗里用户改重复的次数，用来判断从上次以后有没有动过重复。 */
  repeatEditSeq?: number
  api?: EventSaveApi
}

const defaultApi: EventSaveApi = {
  createEvent: apiCreateEvent,
  updateEvent: apiUpdateEvent,
}

function overridesFor(
  verified: VerifiedData,
  eventId: string,
): EventOverrideDto[] {
  const list: EventOverrideDto[] = []
  for (const override of verified.overrides.values()) {
    if (override.eventId === eventId) list.push(structuredClone(override))
  }
  return list
}

function lockedConflict(params: {
  verified: VerifiedData
  attempts: readonly ReplayAttempt[]
  eventId?: string
  updatedAt?: string
}): SaveFlowResult {
  const { verified, attempts } = params
  if (params.eventId !== undefined) {
    const event = verified.events.get(params.eventId)
    if (event) {
      return {
        kind: 'conflict',
        updatedAt: event.updatedAt,
        eventId: event.id,
        locked: true,
      }
    }
  }
  for (let index = attempts.length - 1; index >= 0; index -= 1) {
    const attempt = attempts[index]
    if (!attempt) continue
    const event = verified.events.get(attempt.eventId)
    if (event) {
      return {
        kind: 'conflict',
        updatedAt: event.updatedAt,
        eventId: event.id,
        locked: true,
      }
    }
  }
  return {
    kind: 'conflict',
    updatedAt: params.updatedAt ?? '',
    eventId: params.eventId ?? '',
    locked: true,
  }
}

interface VerificationContext {
  host: EventSaveHost
  api: EventSaveApi
  mode: 'add' | 'edit'
  form: EventFormState
  initial: EventFormState
  input: EventInput
  formRepeat: RecurrenceOption
  repeatEditSeq: number
  savedDate: string
  attempts: SaveAttemptInfo[]
  verified: VerifiedData
  currentScope: DeleteScope
  eventId?: string
  occurrenceDate?: string
  clickedDate?: string
  splitId?: string
  createId?: string
  fallbackUpdatedAt: string
}

async function sendCreateReplay(
  ctx: VerificationContext,
): Promise<SaveFlowResult> {
  const createId = ctx.createId ?? ''
  const attempt = makeReplayAttempt({
    kind: 'create',
    eventId: createId,
    occurrenceDate: ctx.form.date,
    scope: 'all',
    selectedScope: 'all',
    updatedAt: '',
    input: ctx.input,
    formRepeat: ctx.formRepeat,
    repeatEditSeq: ctx.repeatEditSeq,
  })
  try {
    const result = await ctx.api.createEvent(ctx.input, createId)
    ctx.host.putEvent(result.event)
    return { kind: 'saved', savedDate: ctx.savedDate }
  } catch (error) {
    const kind = classifySaveError(error)
    if (kind === 'aborted') return { kind: 'aborted' }
    if (kind === 'deleted') return { kind: 'failed', attempt }
    if (kind === 'network') return { kind: 'network', attempt }
    return { kind: 'failed', attempt }
  }
}

async function sendUpdateReplay(params: {
  ctx: VerificationContext
  eventId: string
  occurrenceDate: string
  scope: DeleteScope
  updatedAt: string
  input: EventInput
  formRepeat: RecurrenceOption
  newId?: string
  beforeEvent?: EventDto
  beforeOverrides: EventOverrideDto[]
}): Promise<SaveFlowResult> {
  const { ctx } = params
  const attempt = makeReplayAttempt({
    kind: 'update',
    eventId: params.eventId,
    occurrenceDate: params.occurrenceDate,
    scope: params.scope,
    selectedScope: ctx.currentScope,
    updatedAt: params.updatedAt,
    input: params.input,
    formRepeat: params.formRepeat,
    repeatEditSeq: ctx.repeatEditSeq,
    newId: params.newId,
    beforeEvent: params.beforeEvent,
    beforeOverrides: params.beforeOverrides,
  })
  try {
    const body = buildUpdateRequest({
      scope: params.scope,
      occurrenceDate: params.occurrenceDate,
      updatedAt: params.updatedAt,
      input: params.input,
      newId: params.newId,
    })
    const result = await ctx.api.updateEvent(params.eventId, body)
    if (params.scope === 'after' && result.alreadySaved) {
      return await handleAlreadySaved(ctx, [...ctx.attempts, attempt], attempt)
    }
    ctx.host.applyMutation({
      eventId: params.eventId,
      occurrenceDate: params.occurrenceDate,
      scope: params.scope,
      input: params.input,
      result,
    })
    return { kind: 'saved', savedDate: ctx.savedDate }
  } catch (error) {
    const kind = classifySaveError(error)
    if (kind === 'aborted') return { kind: 'aborted' }
    if (kind === 'deleted') {
      void ctx.host.refresh()
      return { kind: 'deleted' }
    }
    if (kind === 'network') return { kind: 'network', attempt }
    return { kind: 'failed', attempt }
  }
}

async function resolveAfterVerification(
  ctx: VerificationContext,
): Promise<SaveFlowResult> {
  const categories = ctx.host.getCategories()
  const analysis = analyzeReplay({
    attempts: ctx.attempts,
    verified: ctx.verified,
    categories,
  })
  if (analysis.kind === 'matched') {
    const matched = ctx.attempts[analysis.attemptIndex]
    if (!matched) {
      return lockedConflict({
        verified: ctx.verified,
        attempts: ctx.attempts,
        eventId: ctx.eventId,
        updatedAt: ctx.fallbackUpdatedAt,
      })
    }
    if (sameAsAttemptForm(matched, ctx.input)) {
      return { kind: 'saved', savedDate: ctx.savedDate }
    }
    const resolution = resolveContinueTarget({
      matched,
      expected: analysis.expected,
      currentInput: ctx.input,
      currentScope: ctx.currentScope,
      verified: ctx.verified,
      categories,
      repeatEditSeq: ctx.repeatEditSeq,
    })
    if (resolution.kind === 'locked') {
      return lockedConflict({
        verified: ctx.verified,
        attempts: ctx.attempts,
        eventId: ctx.eventId,
        updatedAt: ctx.fallbackUpdatedAt,
      })
    }
    if (resolution.kind === 'deleted') return { kind: 'deleted' }
    const target = resolution.target
    return await sendUpdateReplay({
      ctx,
      eventId: target.eventId,
      occurrenceDate: target.occurrenceDate,
      scope: target.scope,
      updatedAt: target.updatedAt,
      input: target.input,
      formRepeat: ctx.formRepeat,
      beforeEvent: target.beforeEvent,
      beforeOverrides: target.beforeOverrides,
    })
  }
  if (analysis.kind === 'deleted') return { kind: 'deleted' }
  if (analysis.kind === 'locked') {
    return lockedConflict({
      verified: ctx.verified,
      attempts: ctx.attempts,
      eventId: ctx.eventId,
      updatedAt: ctx.fallbackUpdatedAt,
    })
  }
  // notSaved：上次没存进去，照现在的表单正常发。
  if (ctx.mode === 'add') {
    return await sendCreateReplay(ctx)
  }
  const eventId = ctx.eventId ?? ''
  const occurrenceDate = ctx.occurrenceDate ?? ''
  const serverEvent = ctx.verified.events.get(eventId)
  const updatedAt = serverEvent?.updatedAt ?? ctx.fallbackUpdatedAt
  const newId = ctx.currentScope === 'after' ? ctx.splitId : undefined
  return await sendUpdateReplay({
    ctx,
    eventId,
    occurrenceDate,
    scope: ctx.currentScope,
    updatedAt,
    input: ctx.input,
    formRepeat: ctx.formRepeat,
    newId,
    beforeEvent: serverEvent,
    beforeOverrides: overridesFor(ctx.verified, eventId),
  })
}

async function verifyThenResolve(params: {
  ctx: Omit<VerificationContext, 'verified'>
  attempts: SaveAttemptInfo[]
  clickedDate?: string
}): Promise<SaveFlowResult> {
  const extra = replayExtraRanges({
    attempts: params.attempts,
    clickedDate: params.clickedDate,
    openedDate: params.ctx.initial.date,
    formDate: params.ctx.form.date,
  })
  const verified = await params.ctx.host.verify(extra)
  if (!verified.ok) return { kind: 'network' }
  return await resolveAfterVerification({
    ...params.ctx,
    attempts: params.attempts,
    verified,
  })
}

async function handleAlreadySaved(
  ctx: VerificationContext,
  attempts: SaveAttemptInfo[],
  sentAttempt: SaveAttemptInfo,
): Promise<SaveFlowResult> {
  const extra = replayExtraRanges({
    attempts,
    clickedDate: ctx.clickedDate,
    openedDate: ctx.initial.date,
    formDate: ctx.form.date,
  })
  const verified = await ctx.host.verify(extra)
  if (!verified.ok) return { kind: 'network', attempt: sentAttempt }
  const categories = ctx.host.getCategories()
  const analysis = analyzeReplay({
    attempts,
    verified,
    categories,
  })
  if (analysis.kind === 'deleted') return { kind: 'deleted' }
  if (analysis.kind !== 'matched') {
    return lockedConflict({
      verified,
      attempts,
      eventId: ctx.eventId,
      updatedAt: sentAttempt.updatedAt,
    })
  }
  return await resolveAfterVerification({
    ...ctx,
    attempts,
    verified,
  })
}

async function runFirstCreate(
  params: RunEventSaveParams,
  ctx: {
    host: EventSaveHost
    api: EventSaveApi
    input: EventInput
    formRepeat: RecurrenceOption
    repeatEditSeq: number
    savedDate: string
  },
): Promise<SaveFlowResult> {
  const createId = params.createId ?? ''
  const attempt = makeReplayAttempt({
    kind: 'create',
    eventId: createId,
    occurrenceDate: params.form.date,
    scope: 'all',
    selectedScope: 'all',
    updatedAt: '',
    input: ctx.input,
    formRepeat: ctx.formRepeat,
    repeatEditSeq: ctx.repeatEditSeq,
  })
  try {
    const result = await ctx.api.createEvent(ctx.input, createId)
    ctx.host.putEvent(result.event)
    return { kind: 'saved', savedDate: ctx.savedDate }
  } catch (error) {
    const kind = classifySaveError(error)
    if (kind === 'aborted') return { kind: 'aborted' }
    if (kind === 'stale') {
      return {
        kind: 'conflict',
        updatedAt: '',
        eventId: createId,
        locked: true,
      }
    }
    if (kind === 'deleted') return { kind: 'failed' }
    if (kind === 'network') return { kind: 'network', attempt }
    return { kind: 'failed', attempt }
  }
}

async function runFirstEdit(
  params: RunEventSaveParams,
  ctx: {
    host: EventSaveHost
    api: EventSaveApi
    input: EventInput
    formRepeat: RecurrenceOption
    repeatEditSeq: number
    savedDate: string
    currentScope: DeleteScope
  },
): Promise<SaveFlowResult> {
  const eventId = params.eventId ?? ''
  const occurrenceDate = params.occurrenceDate ?? ''
  const scope = ctx.currentScope
  const splitId = scope === 'after' ? params.splitId : undefined
  const beforeEvent = ctx.host.getEvent(eventId)
  const beforeOverrides = ctx.host.getOverrides(eventId)
  const updatedAt = params.updatedAt ?? beforeEvent?.updatedAt ?? ''
  const attempt = makeReplayAttempt({
    kind: 'update',
    eventId,
    occurrenceDate,
    scope,
    selectedScope: scope,
    updatedAt,
    input: ctx.input,
    formRepeat: ctx.formRepeat,
    repeatEditSeq: ctx.repeatEditSeq,
    newId: splitId,
    beforeEvent,
    beforeOverrides,
  })
  try {
    const result = await ctx.api.updateEvent(
      eventId,
      buildUpdateRequest({
        scope,
        occurrenceDate,
        updatedAt,
        input: ctx.input,
        newId: splitId,
      }),
    )
    if (scope === 'after' && result.alreadySaved) {
      const context: VerificationContext = {
        host: ctx.host,
        api: ctx.api,
        mode: 'edit',
        form: params.form,
        initial: params.initial,
        input: ctx.input,
        formRepeat: ctx.formRepeat,
        repeatEditSeq: ctx.repeatEditSeq,
        savedDate: ctx.savedDate,
        attempts: [attempt],
        verified: {
          ok: false,
          events: new Map(),
          overrides: new Map(),
        },
        currentScope: scope,
        eventId,
        occurrenceDate,
        clickedDate: occurrenceDate,
        splitId,
        createId: params.createId,
        fallbackUpdatedAt: updatedAt,
      }
      return await handleAlreadySaved(context, [attempt], attempt)
    }
    ctx.host.applyMutation({
      eventId,
      occurrenceDate,
      scope,
      input: ctx.input,
      result,
    })
    return { kind: 'saved', savedDate: ctx.savedDate }
  } catch (error) {
    const kind = classifySaveError(error)
    if (kind === 'aborted') return { kind: 'aborted' }
    if (kind === 'deleted') {
      void ctx.host.refresh()
      return { kind: 'deleted' }
    }
    if (kind === 'stale') {
      const onlyCompletion =
        beforeEvent !== undefined &&
        params.initialEventKey !== undefined &&
        params.initialUpdatedAt !== undefined &&
        eventContentKey(beforeEvent) === params.initialEventKey &&
        beforeEvent.updatedAt !== params.initialUpdatedAt
      if (!onlyCompletion) {
        return {
          kind: 'conflict',
          updatedAt: beforeEvent?.updatedAt ?? updatedAt,
          eventId,
          locked: true,
        }
      }
      const extra = replayExtraRanges({
        attempts: [attempt],
        clickedDate: occurrenceDate,
        openedDate: params.initial.date,
        formDate: params.form.date,
      })
      const verified = await ctx.host.verify(extra)
      if (!verified.ok) return { kind: 'network', attempt }
      const categories = ctx.host.getCategories()
      const analysis = analyzeReplay({
        attempts: [attempt],
        verified,
        categories,
      })
      if (analysis.kind === 'matched') {
        return { kind: 'saved', savedDate: ctx.savedDate }
      }
      if (analysis.kind === 'deleted') return { kind: 'deleted' }
      if (analysis.kind === 'notSaved') {
        const latest = verified.events.get(eventId)
        if (!latest) return { kind: 'deleted' }
        const resendAttempt = makeReplayAttempt({
          kind: 'update',
          eventId,
          occurrenceDate,
          scope,
          selectedScope: scope,
          updatedAt: latest.updatedAt,
          input: ctx.input,
          formRepeat: ctx.formRepeat,
          repeatEditSeq: ctx.repeatEditSeq,
          newId: splitId,
          beforeEvent: latest,
          beforeOverrides: overridesFor(verified, eventId),
        })
        try {
          const result = await ctx.api.updateEvent(
            eventId,
            buildUpdateRequest({
              scope,
              occurrenceDate,
              updatedAt: latest.updatedAt,
              input: ctx.input,
              newId: splitId,
            }),
          )
          ctx.host.applyMutation({
            eventId,
            occurrenceDate,
            scope,
            input: ctx.input,
            result,
          })
          return { kind: 'saved', savedDate: ctx.savedDate }
        } catch (secondError) {
          const secondKind = classifySaveError(secondError)
          if (secondKind === 'aborted') return { kind: 'aborted' }
          if (secondKind === 'deleted') {
            void ctx.host.refresh()
            return { kind: 'deleted' }
          }
          if (secondKind === 'network') {
            return { kind: 'network', attempt: resendAttempt }
          }
          return { kind: 'failed', attempt: resendAttempt }
        }
      }
      return lockedConflict({
        verified,
        attempts: [attempt],
        eventId,
        updatedAt,
      })
    }
    if (kind === 'network') return { kind: 'network', attempt }
    return { kind: 'failed', attempt }
  }
}

export async function runEventSave(
  params: RunEventSaveParams,
): Promise<SaveFlowResult> {
  const { host, form, initial } = params
  const repeat = formRepeatForSave(initial, form)
  const input = toEventInput(form, repeat)
  const api = params.api ?? defaultApi
  const savedDate = form.date
  const attempts = [...(params.attempts ?? [])]
  const currentScope: DeleteScope = params.scope ?? 'all'
  const repeatEditSeq = params.repeatEditSeq ?? 0

  if (params.mode === 'add' && attempts.length === 0) {
    return await runFirstCreate(params, {
      host,
      api,
      input,
      formRepeat: repeat,
      repeatEditSeq,
      savedDate,
    })
  }
  if (params.mode === 'edit' && attempts.length === 0) {
    return await runFirstEdit(params, {
      host,
      api,
      input,
      formRepeat: repeat,
      repeatEditSeq,
      savedDate,
      currentScope,
    })
  }
  return await verifyThenResolve({
    ctx: {
      host,
      api,
      mode: params.mode,
      form,
      initial,
      input,
      formRepeat: repeat,
      repeatEditSeq,
      savedDate,
      attempts,
      currentScope,
      eventId: params.eventId,
      occurrenceDate: params.occurrenceDate,
      clickedDate: params.occurrenceDate,
      splitId: params.splitId,
      createId: params.createId,
      fallbackUpdatedAt: params.updatedAt ?? '',
    },
    attempts,
  })
}

export function createBodyForTest(id: string, input: EventInput): unknown {
  return buildCreateBody(id, input)
}

