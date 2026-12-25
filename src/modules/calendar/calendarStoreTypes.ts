import type { CalendarDateRange } from './calendarMath.ts'
import type { CalendarItem } from './types.ts'
import type { EventInput } from '../../../shared/schemas/index.ts'
import type {
  CategoryDto,
  DeleteScope,
  EventDto,
  EventListResult,
  EventMutationResult,
  EventOverrideDto,
  RestoreRequest,
} from './calendarApi.ts'

export type CalendarStatus = 'loading' | 'ready' | 'error'
export type ToastAction = 'none' | 'undo'

export interface CalendarToast {
  key: number
  message: string
  actionLabel: string
  action: ToastAction
  opId?: number
}

export interface CalendarSnapshot {
  status: CalendarStatus
  version: number
  categories: readonly CategoryDto[]
  toast: CalendarToast | null
  /** 已经取成功过以后，某次取数失败要显示提示条和重试，但不清空已有内容。 */
  loadFailed: boolean
}

export interface VerifiedData {
  ok: boolean
  events: ReadonlyMap<string, EventDto>
  overrides: ReadonlyMap<string, EventOverrideDto>
}

/** 每个月取到时，这条日程是什么保存编号。 */
export type MonthSaveIds = Map<number, Map<string, string>>

export interface SaveIdTransition {
  eventId: string
  previousSaveId: string
  saveId: string
}

export interface CalendarStoreDeps {
  listEvents: (from: string, to: string) => Promise<EventListResult>
  listCategories: () => Promise<{ categories: CategoryDto[] }>
  setCompletion: (
    eventId: string,
    occurrenceDate: string,
    completed: boolean,
  ) => Promise<{ event: EventDto }>
  deleteEvent: (
    eventId: string,
    scope: DeleteScope,
    occurrenceDate?: string,
  ) => Promise<{
    scope: DeleteScope
    previousRrule?: string
    previousSaveId?: string
    saveId?: string
  }>
  restoreEvent: (
    eventId: string,
    body: RestoreRequest,
  ) => Promise<{
    event: EventDto
    previousSaveId?: string
    saveId?: string
  }>
}

export interface Batch {
  id: number
  silent: boolean
  ranges: CalendarDateRange[]
  pending: number
  failed: boolean
  done: boolean
  resolve: (ok: boolean) => void
}

export interface ToggleState {
  key: string
  eventId: string
  occurrenceDate: string
  item: CalendarItem
  wanted: boolean
  confirmed: boolean
}

export interface DeleteOp {
  id: number
  eventId: string
  occurrenceDate: string
  displayDate: string
  requestedScope: DeleteScope
  scope: DeleteScope
  serverScope?: DeleteScope
  previousRrule?: string
  capturedRrule?: string
  beforeRule?: EventDto['rule']
  snapshotEvent?: EventDto
  snapshotOverrides: EventOverrideDto[]
  hide: boolean
  status: 'deleting' | 'deleted' | 'undoing' | 'undoFailed'
  undoRequested: boolean
  confirmBatch: number | null
}

export interface CalendarStoreContext {
  deps: CalendarStoreDeps
  events: Map<string, EventDto>
  eventOverrides: Map<string, EventOverrideDto>
  monthSaveIds: MonthSaveIds
  saveIdTransitions: SaveIdTransition[]
  completionOverlay: Map<string, boolean>
  toggles: Map<string, ToggleState>
  deleteOps: DeleteOp[]
  activeRanges: CalendarDateRange[]
  getCategories: () => readonly CategoryDto[]
  getSession: () => number
  isAuthActive: () => boolean
  emit: () => void
  getToast: () => CalendarToast | null
  nextOpId: () => number
  setDataChanged: () => void
  setToast: (
    message: string,
    actionLabel: string,
    action: ToastAction,
    opId?: number,
  ) => void
  clearToastForOp: (opId: number) => void
  cleanupDeleteOps: () => void
  applyEvent: (event: EventDto) => void
  applyLocalCompletion: (
    item: CalendarItem,
    completed: boolean,
    resultEvent: EventDto,
  ) => void
  restoreDeleteSnapshot: (op: DeleteOp) => void
  recordMonthSaveIds: (
    from: string,
    to: string,
    result: EventListResult,
  ) => void
  replaceOwnSaveId: (
    eventId: string,
    previousSaveId: string,
    saveId: string,
  ) => void
  followSaveId: (eventId: string, baseSaveId: string) => string
  applyServerEvent: (
    event: EventDto,
    overrides: readonly EventOverrideDto[],
    previousSaveId?: string,
  ) => void
  enqueueEvent: <T>(eventId: string, task: () => Promise<T>) => Promise<T>
  startBatch: (
    ranges: readonly CalendarDateRange[],
    options: { silent: boolean; includeCategories: boolean },
  ) => Promise<boolean>
  scheduleConfirmRefresh: () => number | null
  refresh: () => Promise<boolean>
  verifyRanges: (extraRanges?: readonly CalendarDateRange[]) => Promise<VerifiedData>
  replaceCategories: (categories: readonly CategoryDto[]) => void
}

export interface SavedMutationParams {
  eventId: string
  occurrenceDate: string
  scope: DeleteScope
  input: EventInput
  result: EventMutationResult
}

export interface CalendarStoreType {
  getSnapshot: () => CalendarSnapshot
  subscribe: (listener: () => void) => () => void
  setAuth: (userKey: string) => void
  signOut: () => void
  setRanges: (ranges: readonly CalendarDateRange[]) => void
  refresh: () => Promise<boolean>
  retry: () => Promise<boolean>
  verifyRanges: (extraRanges?: readonly CalendarDateRange[]) => Promise<VerifiedData>
  getMonthItems: (serial: number) => readonly CalendarItem[]
  toggleItem: (item: CalendarItem) => void
  deleteItem: (item: CalendarItem, scope: DeleteScope) => void
  undoToast: () => void
  dismissToast: (key?: number) => void
  putEvent: (event: EventDto) => void
  putServerData: (data: EventListResult) => void
  getEvent: (eventId: string) => EventDto | undefined
  getOpenedSaveId: (
    eventId: string,
    originalDate: string,
    displayDate: string,
  ) => { baseSaveId: string; stale: boolean }
  followSaveId: (eventId: string, baseSaveId: string) => string
  applyServerEvent: (
    event: EventDto,
    overrides: readonly EventOverrideDto[],
    previousSaveId?: string,
  ) => void
  getOverride: (
    eventId: string,
    occurrenceDate: string,
  ) => EventOverrideDto | undefined
  getEventOverrides: (eventId: string) => EventOverrideDto[]
  applySavedMutation: (params: SavedMutationParams) => void
  putCategory: (category: CategoryDto) => void
  refreshCategories: () => Promise<void>
  runEventTask: <T>(
    eventId: string,
    task: () => Promise<T>,
  ) => Promise<T>
}

export function overlayKey(eventId: string, startDate: string): string {
  return `${eventId}|${startDate}`
}

export function isAborted(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError'
}

export function isUnauthorized(error: unknown): boolean {
  return (
    error instanceof Error &&
    'status' in error &&
    (error as { status?: unknown }).status === 401
  )
}

export function cloneEvent(event: EventDto): EventDto {
  return structuredClone(event)
}

export function cloneOverride(override: EventOverrideDto): EventOverrideDto {
  return structuredClone(override)
}
