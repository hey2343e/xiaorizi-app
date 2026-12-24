/**
 * 保存日程时的请求内容、错误分类，以及内容摘要。纯函数，不碰网络。
 */
import { ApiError, NetworkError, RequestAbortedError } from '../../lib/api.ts'
import type { EventInput } from '../../../shared/schemas/index.ts'
import type {
  EventDto,
  UpdateEventRequest,
} from './calendarApi.ts'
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
  scope: 'one' | 'after' | 'all'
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
