/**
 * 保存日程的流程：每次发出去生成新的 saveId；断网、超时、5xx、409 都记下来。
 * 再点保存（或刚收到 409）先 GET /api/events/:id，按服务器上的保存编号决定
 * 当作存好、接着存、正常重发还是锁住，不再比较内容。
 */
import { v7 as uuidv7 } from 'uuid'
import type { EventInput } from '../../../shared/schemas/index.ts'
import type { DeleteScope, UpdateEventRequest } from './calendarApi.ts'
import {
  createEvent as apiCreateEvent,
  getEvent as apiGetEvent,
  updateEvent as apiUpdateEvent,
} from './calendarApi.ts'
import type {
  EventDto,
  EventMutationResult,
  EventOverrideDto,
} from './calendarApi.ts'
import {
  findAttemptBySaveId,
  makeReplayAttempt,
  resolveContinueTarget,
  sameAsAttemptForm,
  type ReplayAttempt,
} from './saveReplay.ts'
import {
  buildCreateBody,
  buildUpdateRequest,
  classifySaveError,
} from './eventSave.ts'
import {
  formRepeatForSave,
  toEventInput,
  type EventFormState,
} from './eventForm.ts'
import type { RecurrenceOption } from '../../../shared/logic/recurrence.ts'
import type { SavedMutationParams } from './calendarStoreTypes.ts'

export type SaveAttemptInfo = ReplayAttempt

export interface EventSaveApi {
  createEvent: (
    input: EventInput,
    id: string,
    saveId: string,
  ) => Promise<EventMutationResult>
  updateEvent: (
    eventId: string,
    body: UpdateEventRequest,
  ) => Promise<EventMutationResult>
  getEvent: (eventId: string) => Promise<{
    event: EventDto
    overrides: EventOverrideDto[]
    deleted: boolean
  }>
}

export interface EventSaveHost {
  refresh: () => Promise<boolean>
  getEvent: (eventId: string) => EventDto | undefined
  getOverrides: (eventId: string) => EventOverrideDto[]
  putEvent: (event: EventDto) => void
  applyMutation: (params: SavedMutationParams) => void
  applyFetchedEvent: (
    event: EventDto,
    overrides: readonly EventOverrideDto[],
    previousSaveId?: string,
  ) => void
  followSaveId: (eventId: string, baseSaveId: string) => string
}

export type SaveFlowResult =
  | { kind: 'saved'; savedDate: string }
  | { kind: 'conflict'; locked: boolean }
  | { kind: 'deleted' }
  | { kind: 'network'; attempts?: SaveAttemptInfo[] }
  | { kind: 'failed'; attempts?: SaveAttemptInfo[] }
  | { kind: 'aborted' }

export interface RunEventSaveParams {
  host: EventSaveHost
  mode: 'add' | 'edit'
  form: EventFormState
  initial: EventFormState
  eventId?: string
  occurrenceDate?: string
  scope?: DeleteScope
  baseSaveId?: string
  createId?: string
  splitId?: string
  /** 弹窗开着时已经记下的没结果的保存（按先后顺序）。 */
  attempts?: readonly SaveAttemptInfo[]
  /** 弹窗里用户改重复的次数，用来判断从上次以后有没有动过重复。 */
  repeatEditSeq?: number
  api?: EventSaveApi
}

const defaultApi: EventSaveApi = {
  createEvent: apiCreateEvent,
  updateEvent: apiUpdateEvent,
  getEvent: apiGetEvent,
}

interface PendingWrite {
  event: EventDto
  overrides: EventOverrideDto[]
}

interface UpdateAction {
  kind: 'update'
  eventId: string
  occurrenceDate: string
  scope: DeleteScope
  input: EventInput
  baseSaveId: string
  newId?: string
  beforeEvent?: EventDto
  beforeOverrides: EventOverrideDto[]
  preWrites?: PendingWrite[]
}

interface CreateAction {
  kind: 'create'
  preWrites?: PendingWrite[]
}

type SendAction = UpdateAction | CreateAction

type Resolution =
  | { kind: 'locked' }
  | { kind: 'deleted' }
  | { kind: 'network' }
  | { kind: 'aborted' }
  | { kind: 'saved'; writes: PendingWrite[] }
  | { kind: 'send'; action: SendAction }

interface FetchedOne {
  event: EventDto
  overrides: EventOverrideDto[]
  deleted: boolean
}
type FetchResult =
  | { kind: 'ok'; data: FetchedOne }
  | { kind: 'notFound' }
  | { kind: 'network' }
  | { kind: 'aborted' }

interface FlowContext {
  host: EventSaveHost
  api: EventSaveApi
  mode: 'add' | 'edit'
  form: EventFormState
  initial: EventFormState
  input: EventInput
  formRepeat: RecurrenceOption
  repeatEditSeq: number
  savedDate: string
  currentScope: DeleteScope
  eventId?: string
  occurrenceDate?: string
  createId: string
  splitId?: string
  baseSaveId: string
  attempts: SaveAttemptInfo[]
}

async function fetchOne(
  api: EventSaveApi,
  id: string,
): Promise<FetchResult> {
  try {
    const data = await api.getEvent(id)
    return { kind: 'ok', data }
  } catch (error) {
    const kind = classifySaveError(error)
    if (kind === 'aborted') return { kind: 'aborted' }
    if (kind === 'deleted') return { kind: 'notFound' }
    return { kind: 'network' }
  }
}

async function sendCreate(
  ctx: FlowContext,
): Promise<
  | { kind: 'saved' }
  | { kind: 'stale' }
  | { kind: 'deleted' }
  | { kind: 'network' }
  | { kind: 'failed' }
  | { kind: 'aborted' }
> {
  const saveId = uuidv7()
  const attempt = makeReplayAttempt({
    kind: 'create',
    saveId,
    eventId: ctx.createId,
    occurrenceDate: ctx.form.date,
    scope: 'all',
    selectedScope: 'all',
    baseSaveId: '',
    input: ctx.input,
    formRepeat: ctx.formRepeat,
    repeatEditSeq: ctx.repeatEditSeq,
  })
  try {
    const result = await ctx.api.createEvent(
      ctx.input,
      ctx.createId,
      saveId,
    )
    ctx.host.putEvent(result.event)
    return { kind: 'saved' }
  } catch (error) {
    const kind = classifySaveError(error)
    if (kind === 'aborted') return { kind: 'aborted' }
    if (kind === 'deleted') return { kind: 'failed' }
    if (kind === 'stale') {
      ctx.attempts.push(attempt)
      return { kind: 'stale' }
    }
    if (kind === 'network') {
      ctx.attempts.push(attempt)
      return { kind: 'network' }
    }
    if (kind === 'server') {
      ctx.attempts.push(attempt)
      return { kind: 'failed' }
    }
    return { kind: 'failed' }
  }
}

async function sendUpdate(
  ctx: FlowContext,
  action: UpdateAction,
): Promise<
  | { kind: 'saved' }
  | { kind: 'stale' }
  | { kind: 'deleted' }
  | { kind: 'network' }
  | { kind: 'failed' }
  | { kind: 'aborted' }
> {
  const saveId = uuidv7()
  const attempt = makeReplayAttempt({
    kind: 'update',
    saveId,
    eventId: action.eventId,
    occurrenceDate: action.occurrenceDate,
    scope: action.scope,
    selectedScope: ctx.currentScope,
    baseSaveId: action.baseSaveId,
    input: action.input,
    formRepeat: ctx.formRepeat,
    repeatEditSeq: ctx.repeatEditSeq,
    newId: action.newId,
    beforeEvent: action.beforeEvent,
    beforeOverrides: action.beforeOverrides,
  })
  try {
    const body = buildUpdateRequest({
      scope: action.scope,
      occurrenceDate: action.occurrenceDate,
      baseSaveId: action.baseSaveId,
      saveId,
      input: action.input,
      newId: action.newId,
    })
    const result = await ctx.api.updateEvent(action.eventId, body)
    ctx.host.applyMutation({
      eventId: action.eventId,
      occurrenceDate: action.occurrenceDate,
      scope: action.scope,
      input: action.input,
      result,
    })
    return { kind: 'saved' }
  } catch (error) {
    const kind = classifySaveError(error)
    if (kind === 'aborted') return { kind: 'aborted' }
    if (kind === 'deleted') {
      void ctx.host.refresh()
      return { kind: 'deleted' }
    }
    if (kind === 'stale') {
      ctx.attempts.push(attempt)
      return { kind: 'stale' }
    }
    if (kind === 'network') {
      ctx.attempts.push(attempt)
      return { kind: 'network' }
    }
    if (kind === 'server') {
      ctx.attempts.push(attempt)
      return { kind: 'failed' }
    }
    return { kind: 'failed' }
  }
}

function continueOrSave(params: {
  ctx: FlowContext
  matched: SaveAttemptInfo
  data: FetchedOne
  writes: PendingWrite[]
}): Resolution {
  const { ctx, matched, data, writes } = params
  // 先看范围，再看表单：用户这次选的范围和存好的那一次不一样就锁住。
  if (
    matched.kind === 'update' &&
    ctx.currentScope !== matched.selectedScope
  ) {
    return { kind: 'locked' }
  }
  if (sameAsAttemptForm(matched, ctx.input)) {
    return { kind: 'saved', writes }
  }
  const resolution = resolveContinueTarget({
    matched,
    serverEvent: data.event,
    serverOverrides: data.overrides,
    currentInput: ctx.input,
    currentScope: ctx.currentScope,
    repeatEditSeq: ctx.repeatEditSeq,
  })
  if (resolution.kind === 'locked') return { kind: 'locked' }
  if (resolution.kind === 'deleted') return { kind: 'deleted' }
  const target = resolution.target
  return {
    kind: 'send',
    action: {
      kind: 'update',
      eventId: target.eventId,
      occurrenceDate: target.occurrenceDate,
      scope: target.scope,
      input: target.input,
      baseSaveId: target.baseSaveId,
      beforeEvent: target.beforeEvent,
      beforeOverrides: target.beforeOverrides,
      preWrites: writes,
    },
  }
}

async function resolveCreate(ctx: FlowContext): Promise<Resolution> {
  const fetched = await fetchOne(ctx.api, ctx.createId)
  if (fetched.kind === 'network') return { kind: 'network' }
  if (fetched.kind === 'aborted') return { kind: 'aborted' }
  if (fetched.kind === 'notFound') {
    return { kind: 'send', action: { kind: 'create' } }
  }
  if (fetched.data.deleted) return { kind: 'deleted' }
  const matched = findAttemptBySaveId(
    ctx.attempts,
    fetched.data.event.saveId,
  )
  if (!matched) return { kind: 'locked' }
  return continueOrSave({
    ctx,
    matched,
    data: fetched.data,
    writes: [
      {
        event: fetched.data.event,
        overrides: fetched.data.overrides,
      },
    ],
  })
}

async function resolveEdit(ctx: FlowContext): Promise<Resolution> {
  const eventId = ctx.eventId ?? ''
  const splitId = ctx.splitId
  const lookNew =
    splitId !== undefined &&
    (ctx.currentScope === 'after' ||
      ctx.attempts.some(
        (attempt) =>
          attempt.newId !== undefined && attempt.newId === splitId,
      ))
  if (lookNew && splitId !== undefined) {
    const newFetch = await fetchOne(ctx.api, splitId)
    if (newFetch.kind === 'network') return { kind: 'network' }
    if (newFetch.kind === 'aborted') return { kind: 'aborted' }
    if (newFetch.kind === 'ok') {
      if (newFetch.data.deleted) return { kind: 'deleted' }
      const matched = findAttemptBySaveId(
        ctx.attempts,
        newFetch.data.event.saveId,
      )
      if (!matched) return { kind: 'locked' }
      const writes: PendingWrite[] = [
        {
          event: newFetch.data.event,
          overrides: newFetch.data.overrides,
        },
      ]
      const oldFetch = await fetchOne(ctx.api, eventId)
      if (oldFetch.kind === 'network') return { kind: 'network' }
      if (oldFetch.kind === 'aborted') return { kind: 'aborted' }
      if (oldFetch.kind === 'ok' && !oldFetch.data.deleted) {
        writes.push({
          event: oldFetch.data.event,
          overrides: oldFetch.data.overrides,
        })
      }
      return continueOrSave({
        ctx,
        matched,
        data: newFetch.data,
        writes,
      })
    }
  }

  const fetched = await fetchOne(ctx.api, eventId)
  if (fetched.kind === 'network') return { kind: 'network' }
  if (fetched.kind === 'aborted') return { kind: 'aborted' }
  if (fetched.kind === 'notFound') return { kind: 'deleted' }
  if (fetched.data.deleted) return { kind: 'deleted' }
  const data = fetched.data
  const writes: PendingWrite[] = [
    { event: data.event, overrides: data.overrides },
  ]
  if (data.event.saveId === ctx.baseSaveId) {
    return {
      kind: 'send',
      action: {
        kind: 'update',
        eventId,
        occurrenceDate: ctx.occurrenceDate ?? '',
        scope: ctx.currentScope,
        input: ctx.input,
        baseSaveId: data.event.saveId,
        newId: ctx.currentScope === 'after' ? splitId : undefined,
        beforeEvent: data.event,
        beforeOverrides: data.overrides,
        preWrites: writes,
      },
    }
  }
  const matched = findAttemptBySaveId(ctx.attempts, data.event.saveId)
  if (!matched) return { kind: 'locked' }
  return continueOrSave({ ctx, matched, data, writes })
}

export async function runEventSave(
  params: RunEventSaveParams,
): Promise<SaveFlowResult> {
  const { host, form, initial } = params
  const repeat = formRepeatForSave(initial, form)
  const input = toEventInput(form, repeat)
  const api = params.api ?? defaultApi
  const currentScope: DeleteScope = params.scope ?? 'all'
  const attempts = [...(params.attempts ?? [])]
  const baseSaveId =
    params.mode === 'edit' && params.eventId !== undefined
      ? host.followSaveId(params.eventId, params.baseSaveId ?? '')
      : ''
  const ctx: FlowContext = {
    host,
    api,
    mode: params.mode,
    form,
    initial,
    input,
    formRepeat: repeat,
    repeatEditSeq: params.repeatEditSeq ?? 0,
    savedDate: form.date,
    currentScope,
    eventId: params.eventId,
    occurrenceDate: params.occurrenceDate,
    createId: params.createId ?? '',
    splitId: params.splitId,
    baseSaveId,
    attempts,
  }

  let needSend: SendAction | null = null
  if (attempts.length === 0) {
    if (params.mode === 'add') {
      needSend = { kind: 'create' }
    } else {
      needSend = {
        kind: 'update',
        eventId: params.eventId ?? '',
        occurrenceDate: params.occurrenceDate ?? '',
        scope: currentScope,
        input,
        baseSaveId,
        newId: currentScope === 'after' ? params.splitId : undefined,
        beforeEvent: host.getEvent(params.eventId ?? ''),
        beforeOverrides: host.getOverrides(params.eventId ?? ''),
      }
    }
  }

  let rounds = 0
  while (true) {
    if (needSend !== null) {
      const action = needSend
      if (action.kind === 'create') {
        for (const write of action.preWrites ?? []) {
          host.applyFetchedEvent(write.event, write.overrides)
        }
        const outcome = await sendCreate(ctx)
        if (outcome.kind === 'saved') {
          return { kind: 'saved', savedDate: form.date }
        }
        if (outcome.kind === 'aborted') return { kind: 'aborted' }
        if (outcome.kind === 'deleted') return { kind: 'deleted' }
        if (outcome.kind === 'network') {
          return { kind: 'network', attempts: [...ctx.attempts] }
        }
        if (outcome.kind === 'failed') {
          return { kind: 'failed', attempts: [...ctx.attempts] }
        }
        if (rounds >= 2) return { kind: 'conflict', locked: true }
      } else {
        for (const write of action.preWrites ?? []) {
          host.applyFetchedEvent(write.event, write.overrides)
        }
        const outcome = await sendUpdate(ctx, action)
        if (outcome.kind === 'saved') {
          return { kind: 'saved', savedDate: form.date }
        }
        if (outcome.kind === 'aborted') return { kind: 'aborted' }
        if (outcome.kind === 'deleted') return { kind: 'deleted' }
        if (outcome.kind === 'network') {
          return { kind: 'network', attempts: [...ctx.attempts] }
        }
        if (outcome.kind === 'failed') {
          return { kind: 'failed', attempts: [...ctx.attempts] }
        }
        if (rounds >= 2) return { kind: 'conflict', locked: true }
      }
    }

    if (rounds >= 2) return { kind: 'conflict', locked: true }
    rounds += 1
    const resolution =
      params.mode === 'add'
        ? await resolveCreate(ctx)
        : await resolveEdit(ctx)
    if (resolution.kind === 'locked') {
      return { kind: 'conflict', locked: true }
    }
    if (resolution.kind === 'deleted') return { kind: 'deleted' }
    if (resolution.kind === 'aborted') return { kind: 'aborted' }
    if (resolution.kind === 'network') {
      return { kind: 'network', attempts: [...ctx.attempts] }
    }
    if (resolution.kind === 'saved') {
      for (const write of resolution.writes) {
        host.applyFetchedEvent(write.event, write.overrides)
      }
      return { kind: 'saved', savedDate: form.date }
    }
    needSend = resolution.action
  }
}

export function createBodyForTest(
  id: string,
  input: EventInput,
  saveId: string,
): unknown {
  return buildCreateBody(id, input, saveId)
}
