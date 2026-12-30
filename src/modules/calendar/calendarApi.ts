/**
 * 日历接口：取日程、分类、勾完成、删除、撤销，以及第 2 份要用的新建和修改。
 * 请求统一走 apiFetch；返回里 shared/schemas 没有的 DTO 类型定义在这里。
 */
import { v7 as uuidv7 } from 'uuid'
import type {
  CategoryColor,
  EventInput,
  EventKind,
  EventPatch,
} from '../../../shared/schemas/index.ts'
import { apiFetch } from '../../lib/api.ts'

export type CalendarRule = { type: 'none' } | { type: 'rrule'; rrule: string }

export interface EventDto {
  id: string
  kind: EventKind
  title: string
  note: string
  categoryId: string | null
  date: string
  allDay: boolean
  startTime: string | null
  endTime: string | null
  tz: string
  remindMinutes: number | null
  completedAt: string | null
  saveId: string
  repeat: EventInput['repeat']
  rule: CalendarRule
  createdAt: string
  updatedAt: string
}

export interface EventOverrideDto {
  id: string
  eventId: string
  occurrenceDate: string
  action: 'cancel' | 'modify'
  patch: EventPatch
  completedAt: string | null
}

export interface EventListResult {
  events: EventDto[]
  overrides: EventOverrideDto[]
}

export interface GetEventResult {
  event: EventDto
  overrides: EventOverrideDto[]
  deleted: boolean
}

export interface CategoryDto {
  id: string
  name: string
  color: CategoryColor
  isDefault: boolean
  eventCount: number
}

export type DeleteScope = 'one' | 'after' | 'all'

export interface DeleteResult {
  scope: DeleteScope
  previousRrule?: string
  previousSaveId: string
  saveId: string
}

export interface EventMutationResult {
  event: EventDto
  newEvent?: EventDto
}

export interface RestoreMutationResult extends EventMutationResult {
  previousSaveId: string
  saveId: string
}

export interface RestoreRequest {
  scope: DeleteScope
  occurrenceDate?: string
  rrule?: string
}

export interface UpdateEventRequest {
  scope: DeleteScope
  occurrenceDate: string
  baseSaveId: string
  saveId: string
  input: EventInput
  newId?: string
}

const EVENT_TIMEOUT_MS = 20000

function jsonInit(body: unknown, method: string): RequestInit {
  return {
    method,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  }
}

export function listEvents(
  from: string,
  to: string,
): Promise<EventListResult> {
  const query = new URLSearchParams({ from, to }).toString()
  return apiFetch<EventListResult>(`/api/events?${query}`, undefined, {
    timeoutMs: EVENT_TIMEOUT_MS,
  })
}

/** 今天页取开了「每天提醒，直到截止」的截止；只多这一个请求，范围最多 367 天。 */
export function listDailyEvents(
  from: string,
  to: string,
): Promise<EventListResult> {
  const query = new URLSearchParams({ from, to, daily: '1' }).toString()
  return apiFetch<EventListResult>(`/api/events?${query}`, undefined, {
    timeoutMs: EVENT_TIMEOUT_MS,
  })
}

export function getEvent(eventId: string): Promise<GetEventResult> {
  return apiFetch<GetEventResult>(
    `/api/events/${encodeURIComponent(eventId)}`,
    undefined,
    { timeoutMs: EVENT_TIMEOUT_MS },
  )
}

export function listCategories(): Promise<{ categories: CategoryDto[] }> {
  return apiFetch<{ categories: CategoryDto[] }>('/api/categories', undefined, {
    timeoutMs: EVENT_TIMEOUT_MS,
  })
}

export function setEventCompletion(
  eventId: string,
  occurrenceDate: string,
  completed: boolean,
): Promise<EventMutationResult> {
  return apiFetch<EventMutationResult>(
    `/api/events/${encodeURIComponent(eventId)}/completion`,
    jsonInit({ occurrenceDate, completed }, 'PUT'),
    { timeoutMs: EVENT_TIMEOUT_MS },
  )
}

export function deleteEvent(
  eventId: string,
  scope: DeleteScope,
  occurrenceDate?: string,
): Promise<DeleteResult> {
  const params = new URLSearchParams({ scope })
  if (scope !== 'all' && occurrenceDate !== undefined) {
    params.set('occurrenceDate', occurrenceDate)
  }
  return apiFetch<DeleteResult>(
    `/api/events/${encodeURIComponent(eventId)}?${params.toString()}`,
    { method: 'DELETE' },
    { timeoutMs: EVENT_TIMEOUT_MS },
  )
}

export function restoreEvent(
  eventId: string,
  body: RestoreRequest,
): Promise<RestoreMutationResult> {
  return apiFetch<RestoreMutationResult>(
    `/api/events/${encodeURIComponent(eventId)}/restore`,
    jsonInit(body, 'POST'),
    { timeoutMs: EVENT_TIMEOUT_MS },
  )
}

/** 新建日程；不传 id 或 saveId 时各生成一个 UUIDv7。 */
export function createEvent(
  input: EventInput,
  id: string = uuidv7(),
  saveId: string = uuidv7(),
): Promise<EventMutationResult> {
  return apiFetch<EventMutationResult>(
    '/api/events',
    jsonInit({ id, saveId, ...input }, 'POST'),
    { timeoutMs: EVENT_TIMEOUT_MS },
  )
}

export function updateEvent(
  eventId: string,
  body: UpdateEventRequest,
): Promise<EventMutationResult> {
  return apiFetch<EventMutationResult>(
    `/api/events/${encodeURIComponent(eventId)}`,
    jsonInit(body, 'PATCH'),
    { timeoutMs: EVENT_TIMEOUT_MS },
  )
}
