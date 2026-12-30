import type { CalendarDateRange } from './calendarMath.ts'
import type { CalendarItem } from './types.ts'
import type { EventInput } from '../../../shared/schemas/index.ts'
import type { MoveOverlay } from './calendarData.ts'
import type {
  CategoryDto,
  DeleteScope,
  EventDto,
  EventListResult,
  EventMutationResult,
  EventOverrideDto,
  GetEventResult,
  RestoreRequest,
  UpdateEventRequest,
} from './calendarApi.ts'

export type CalendarStatus = 'loading' | 'ready' | 'error'
export type ToastAction = 'none' | 'undo'
export type RangeLoadStatus = 'loading' | 'loaded' | 'failed'

/** 现在要的这些段的取数情况。 */
export interface RangeLoadState {
  /** 这些段按顺序拼成的键；还没要过是空字符串 */
  key: string
  /** 正在取 / 每一段都成功过 / 有一段没取到（而且还没全部成功过） */
  status: RangeLoadStatus
}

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
  /** 现在要的这些段有没有取完，页面只看这个显示骨架屏、提示条和重试 */
  rangeLoad: RangeLoadState
}

export interface VerifiedData {
  ok: boolean
  events: ReadonlyMap<string, EventDto>
  overrides: ReadonlyMap<string, EventOverrideDto>
}

/** 打开「改日程」时从服务器取回的一条日程和它的全部单次改动。 */
export type LoadEventResult =
  | { kind: 'ok'; event: EventDto; overrides: EventOverrideDto[] }
  | { kind: 'deleted' }
  | { kind: 'network' }
  | { kind: 'aborted' }

export interface CalendarStoreDeps {
  listEvents: (from: string, to: string) => Promise<EventListResult>
  /** 今天页多取的那一个 daily=1 请求；失败不影响今天的内容。 */
  listDailyEvents?: (from: string, to: string) => Promise<EventListResult>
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
  getEvent: (eventId: string) => Promise<GetEventResult>
  updateEvent: (
    eventId: string,
    body: UpdateEventRequest,
  ) => Promise<EventMutationResult>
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
  completionOverlay: Map<string, boolean>
  toggles: Map<string, ToggleState>
  deleteOps: DeleteOp[]
  moveOverlays: Map<number, MoveOverlay>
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
  /** 点了某条撤销：在它真的成功或失败以前，队里的提示先不冒出来。 */
  beginUndo: (opId: number) => void
  endUndo: (opId: number) => void
  clearToastForOp: (opId: number) => void
  cleanupDeleteOps: () => void
  applyEvent: (event: EventDto) => void
  applyLocalCompletion: (
    item: CalendarItem,
    completed: boolean,
    resultEvent: EventDto,
  ) => void
  restoreDeleteSnapshot: (op: DeleteOp) => void
  applyServerEvent: (
    event: EventDto,
    overrides: readonly EventOverrideDto[],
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
  /** 退出登录、换人登录时马上叫醒在等定时器的任务；返回取消登记的函数。 */
  onSessionEnd: (cleanup: () => void) => () => void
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
  /** 进今天页或日历页时调用：同一段也悄悄刷新一次（分类同在）。
   *  这次登录后这段每个月都成功取过时，先按已取好显示，不先清空成骨架屏。 */
  enterRanges: (ranges: readonly CalendarDateRange[]) => void
  refresh: () => Promise<boolean>
  /** 今天页进页面时多取的那一个 daily=1 请求（失败不打扰今天的内容）。 */
  enterDailyRange: (today: string) => void
  /** 刷新、恢复联网、切回前台时把今天的每日截止也悄悄取一次。 */
  refreshDaily: () => Promise<boolean>
  /** 今天起往后一段里，开了每天提醒的截止（已套上本地勾选、删除、拖动）。 */
  getDailyDeadlines: (from: string, to: string) => readonly CalendarItem[]
  retry: () => Promise<boolean>
  verifyRanges: (extraRanges?: readonly CalendarDateRange[]) => Promise<VerifiedData>
  getMonthItems: (serial: number) => readonly CalendarItem[]
  toggleItem: (item: CalendarItem) => void
  /** 只改日期：先在界面上挪，再向服务器取最新的这一条，只改日期存回去。 */
  moveItem: (item: CalendarItem, to: string) => boolean
  deleteItem: (item: CalendarItem, scope: DeleteScope) => void
  undoToast: () => void
  dismissToast: (key?: number) => void
  putEvent: (event: EventDto) => void
  putServerData: (data: EventListResult) => void
  getEvent: (eventId: string) => EventDto | undefined
  applyServerEvent: (
    event: EventDto,
    overrides: readonly EventOverrideDto[],
  ) => void
  loadEventForEdit: (eventId: string) => Promise<LoadEventResult>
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
