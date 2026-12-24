/**
 * 保存日程的流程：新建带同一个 id 重试；修改带打开弹窗时的 updatedAt；
 * 409 时悄悄重取再判断是不是上次已经存好；「这次和以后」重复提交时比对
 * alreadySaved 返回的新的一段，必要时对新的一段再发一次「全部」。
 */
import { firstOccurrence } from '../../../shared/logic/recurrence.ts'
import type { EventInput } from '../../../shared/schemas/index.ts'
import { createEvent, updateEvent } from './calendarApi.ts'
import type {
  CategoryDto,
  DeleteScope,
  EventDto,
  EventMutationResult,
  EventOverrideDto,
} from './calendarApi.ts'
import {
  buildCreateBody,
  buildUpdateRequest,
  classifySaveError,
  newEventMatchesForm,
  savedContentMatchesForm,
} from './eventSave.ts'
import {
  formRepeatForSave,
  toEventInput,
  type EventFormState,
} from './eventForm.ts'
import type { SavedMutationParams } from './calendarStoreTypes.ts'

export interface SaveAttemptInfo {
  eventId: string
  occurrenceDate: string
  scope: DeleteScope
  updatedAt: string
  input: EventInput
  newId?: string
}

export interface EventSaveHost {
  refresh: () => Promise<boolean>
  getEvent: (eventId: string) => EventDto | undefined
  getOverride: (
    eventId: string,
    occurrenceDate: string,
  ) => EventOverrideDto | undefined
  getCategories: () => readonly CategoryDto[]
  putEvent: (event: EventDto) => void
  applyMutation: (params: SavedMutationParams) => void
}

export type SaveFlowResult =
  | { kind: 'saved'; savedDate: string }
  | { kind: 'conflict'; updatedAt: string; eventId: string }
  | { kind: 'deleted' }
  | { kind: 'network'; attempt: SaveAttemptInfo }
  | { kind: 'failed' }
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
  previousAttempt?: { input: EventInput; scope: DeleteScope } | null
  firstAfterApplied?: boolean
  onFirstAfterApplied?: () => void
}

function makeAttempt(params: {
  eventId: string
  occurrenceDate: string
  scope: DeleteScope
  updatedAt: string
  input: EventInput
  newId?: string
}): SaveAttemptInfo {
  return {
    eventId: params.eventId,
    occurrenceDate: params.occurrenceDate,
    scope: params.scope,
    updatedAt: params.updatedAt,
    input: structuredClone(params.input),
    ...(params.newId !== undefined ? { newId: params.newId } : {}),
  }
}

async function handleUpdateError(params: {
  host: EventSaveHost
  error: unknown
  targetEventId: string
  targetOccurrenceDate: string
  scope: DeleteScope
  updatedAt: string
  input: EventInput
  savedDate: string
  attempt: SaveAttemptInfo
}): Promise<SaveFlowResult> {
  const {
    host,
    error,
    targetEventId,
    targetOccurrenceDate,
    scope,
    updatedAt,
    input,
    savedDate,
    attempt,
  } = params
  const kind = classifySaveError(error)
  if (kind === 'aborted') return { kind: 'aborted' }
  if (kind === 'network') return { kind: 'network', attempt }
  if (kind === 'deleted') {
    void host.refresh()
    return { kind: 'deleted' }
  }
  if (kind === 'stale') {
    const refreshed = await host.refresh()
    if (!refreshed) {
      return { kind: 'conflict', updatedAt, eventId: targetEventId }
    }
    const latest = host.getEvent(targetEventId)
    if (!latest) return { kind: 'deleted' }
    const override = host.getOverride(targetEventId, targetOccurrenceDate)
    if (
      savedContentMatchesForm({
        event: latest,
        override,
        occurrenceDate: targetOccurrenceDate,
        categories: host.getCategories(),
        input,
        scope,
      })
    ) {
      return { kind: 'saved', savedDate }
    }
    return { kind: 'conflict', updatedAt: latest.updatedAt, eventId: targetEventId }
  }
  return { kind: 'failed' }
}

export async function runEventSave(
  params: RunEventSaveParams,
): Promise<SaveFlowResult> {
  const { host, form, initial } = params
  const repeat = formRepeatForSave(initial, form)
  const input = toEventInput(form, repeat)

  if (params.mode === 'add') {
    const createId = params.createId ?? ''
    try {
      const result = await createEvent(input, createId)
      host.putEvent(result.event)
      return { kind: 'saved', savedDate: form.date }
    } catch (error) {
      const kind = classifySaveError(error)
      if (kind === 'aborted') return { kind: 'aborted' }
      if (kind === 'network') {
        return {
          kind: 'network',
          attempt: makeAttempt({
            eventId: createId,
            occurrenceDate: form.date,
            scope: 'all',
            updatedAt: '',
            input,
          }),
        }
      }
      return { kind: 'failed' }
    }
  }

  const eventId = params.eventId ?? ''
  const occurrenceDate = params.occurrenceDate ?? ''
  const scope = params.scope ?? 'all'
  const updatedAt = params.updatedAt ?? ''
  const splitId = scope === 'after' ? params.splitId : undefined
  const attempt = makeAttempt({
    eventId,
    occurrenceDate,
    scope,
    updatedAt,
    input,
    newId: splitId,
  })
  try {
    const body = buildUpdateRequest({
      scope,
      occurrenceDate,
      updatedAt,
      input,
      newId: splitId,
    })
    const result = await updateEvent(eventId, body)
    if (scope === 'after' && result.alreadySaved) {
      const newEvent = result.newEvent
      if (!newEvent) {
        return { kind: 'failed' }
      }
      if (!params.firstAfterApplied) {
        const previousInput = params.previousAttempt?.input ?? input
        host.applyMutation({
          eventId,
          occurrenceDate,
          scope: 'after',
          input: previousInput,
          result,
        })
        params.onFirstAfterApplied?.()
      }
      const newOccurrence =
        firstOccurrence(newEvent.date, newEvent.rule) ?? newEvent.date
      if (
        newEventMatchesForm({
          event: newEvent,
          categories: host.getCategories(),
          input,
        })
      ) {
        if (params.firstAfterApplied) {
          host.applyMutation({
            eventId: newEvent.id,
            occurrenceDate: newOccurrence,
            scope: 'all',
            input,
            result: { event: newEvent },
          })
        } else {
          host.putEvent(newEvent)
        }
        return { kind: 'saved', savedDate: form.date }
      }
      let second: EventMutationResult
      try {
        const secondBody = buildUpdateRequest({
          scope: 'all',
          occurrenceDate: newOccurrence,
          updatedAt: newEvent.updatedAt,
          input,
        })
        second = await updateEvent(newEvent.id, secondBody)
      } catch (error) {
        return handleUpdateError({
          host,
          error,
          targetEventId: newEvent.id,
          targetOccurrenceDate: newOccurrence,
          scope: 'all',
          updatedAt: newEvent.updatedAt,
          input,
          savedDate: form.date,
          attempt: makeAttempt({
            eventId: newEvent.id,
            occurrenceDate: newOccurrence,
            scope: 'all',
            updatedAt: newEvent.updatedAt,
            input,
          }),
        })
      }
      host.applyMutation({
        eventId: newEvent.id,
        occurrenceDate: newOccurrence,
        scope: 'all',
        input,
        result: second,
      })
      return { kind: 'saved', savedDate: form.date }
    }
    host.applyMutation({ eventId, occurrenceDate, scope, input, result })
    return { kind: 'saved', savedDate: form.date }
  } catch (error) {
    return handleUpdateError({
      host,
      error,
      targetEventId: eventId,
      targetOccurrenceDate: occurrenceDate,
      scope,
      updatedAt,
      input,
      savedDate: form.date,
      attempt,
    })
  }
}

export function createBodyForTest(id: string, input: EventInput): unknown {
  return buildCreateBody(id, input)
}
