/**
 * 日历数据仓库：不依赖 React。按范围取日程和分类，按 id 合并原始数据，
 * 只展开要看的月份；勾完成、删除、撤销分别在同目录的模块里。
 */
import type { CalendarDateRange } from './calendarMath.ts'
import {
  applyLocalCompletionTo,
  computeMonthItems,
  mergeRangeResponse,
  recordRangeSaveIds,
  replaceMonthSaveId,
  resolveOpenedSaveId,
  restoreDeleteSnapshotIn,
  sameCalendarItems,
  setOverride,
} from './calendarData.ts'
import type { CalendarItem } from './types.ts'
import {
  deleteEvent as apiDeleteEvent,
  listCategories as apiListCategories,
  listEvents as apiListEvents,
  restoreEvent as apiRestoreEvent,
  setEventCompletion as apiSetEventCompletion,
  type CategoryDto,
  type EventDto,
  type EventListResult,
  type EventOverrideDto,
} from './calendarApi.ts'
import { createToggleActions } from './calendarToggle.ts'
import { createDeleteActions } from './calendarDelete.ts'
import { createEditActions } from './calendarEdit.ts'
import {
  isAborted,
  isUnauthorized,
  type Batch,
  type CalendarSnapshot,
  type CalendarStoreContext,
  type CalendarStoreDeps,
  type CalendarStoreType,
  type DeleteOp,
  type MonthSaveIds,
  type SaveIdTransition,
  type ToastAction,
  type ToggleState,
  type VerifiedData,
} from './calendarStoreTypes.ts'

export type {
  CalendarSnapshot,
  CalendarStatus,
  CalendarToast,
  CalendarStoreDeps,
  CalendarStoreType,
} from './calendarStoreTypes.ts'

const defaultDeps: CalendarStoreDeps = {
  listEvents: apiListEvents,
  listCategories: apiListCategories,
  setCompletion: apiSetEventCompletion,
  deleteEvent: apiDeleteEvent,
  restoreEvent: apiRestoreEvent,
}

export function createCalendarStore(
  overrides: Partial<CalendarStoreDeps> = {},
): CalendarStoreType {
  const deps: CalendarStoreDeps = { ...defaultDeps, ...overrides }
  const listeners = new Set<() => void>()
  const events = new Map<string, EventDto>()
  const eventOverrides = new Map<string, EventOverrideDto>()
  const monthSaveIds: MonthSaveIds = new Map()
  const saveIdTransitions: SaveIdTransition[] = []
  const completionOverlay = new Map<string, boolean>()
  const toggles = new Map<string, ToggleState>()
  const deleteOps: DeleteOp[] = []
  const monthCache = new Map<number, { revision: number; items: CalendarItem[] }>()
  const eventQueues = new Map<string, Promise<unknown>>()
  const activeRanges: CalendarDateRange[] = []
  let categories: CategoryDto[] = []
  let snapshot: CalendarSnapshot = {
    status: 'loading', version: 0, categories: [], toast: null, loadFailed: false,
  }
  let authActive = false
  let currentUserKey: string | null = null
  let session = 0
  let dataRevision = 0
  let batchSeq = 0
  let currentBatch: Batch | null = null
  let activeKey = ''
  let opSeq = 0
  let toastSeq = 0
  let everLoaded = false
  let requestSeq = 0
  let lastAppliedSeq = 0

  const emit = (): void => {
    snapshot = { ...snapshot, version: snapshot.version + 1 }
    for (const listener of listeners) listener()
  }
  const setDataChanged = (): void => {
    dataRevision += 1
  }
  const cleanupDeleteOps = (): void => {
    for (let index = deleteOps.length - 1; index >= 0; index -= 1) {
      const op = deleteOps[index]
      if (!op) continue
      if (op.status === 'deleting' || op.status === 'undoing') continue
      if (op.undoRequested && op.status !== 'undoFailed') continue
      const isToastOp = snapshot.toast?.opId === op.id
      if (!op.hide && !isToastOp) {
        deleteOps.splice(index, 1)
      }
    }
  }
  const setToast = (
    message: string, actionLabel: string, action: ToastAction, opId?: number,
  ): void => {
    toastSeq += 1
    snapshot = { ...snapshot, toast: { key: toastSeq, message, actionLabel, action, opId } }
    cleanupDeleteOps()
    emit()
  }
  const clearToastForOp = (opId: number): void => {
    if (snapshot.toast?.opId !== opId) return
    snapshot = { ...snapshot, toast: null }
  }
  const applyEvent = (event: EventDto): void => {
    events.set(event.id, event)
    setDataChanged()
  }
  const applyLocalCompletion = (
    item: CalendarItem, completed: boolean, resultEvent: EventDto,
  ): void => {
    applyLocalCompletionTo(events, eventOverrides, item, completed, resultEvent)
    setDataChanged()
  }
  const restoreDeleteSnapshot = (op: DeleteOp): void => {
    restoreDeleteSnapshotIn(events, eventOverrides, op)
    setDataChanged()
  }
  const recordMonthSaveIds = (
    from: string,
    to: string,
    result: EventListResult,
  ): void => {
    recordRangeSaveIds(monthSaveIds, from, to, result)
  }
  const replaceOwnSaveId = (
    eventId: string,
    previousSaveId: string,
    saveId: string,
  ): void => {
    const current = events.get(eventId)
    if (current && current.saveId === previousSaveId) {
      events.set(eventId, { ...current, saveId })
    }
    replaceMonthSaveId(monthSaveIds, eventId, previousSaveId, saveId)
    setDataChanged()
  }
  const followSaveId = (eventId: string, baseSaveId: string): string => {
    let current = baseSaveId
    for (let step = 0; step < 100; step += 1) {
      const next = saveIdTransitions.find(
        (item) =>
          item.eventId === eventId && item.previousSaveId === current,
      )
      if (!next) break
      current = next.saveId
    }
    return current
  }
  const applyServerEvent = (
    event: EventDto,
    overrides: readonly EventOverrideDto[],
    previousSaveId?: string,
  ): void => {
    const before = events.get(event.id)
    const oldSaveId = previousSaveId ?? before?.saveId
    events.set(event.id, structuredClone(event))
    for (const [id, override] of [...eventOverrides]) {
      if (override.eventId === event.id) eventOverrides.delete(id)
    }
    for (const override of overrides) {
      setOverride(eventOverrides, structuredClone(override))
    }
    if (oldSaveId !== undefined) {
      replaceMonthSaveId(monthSaveIds, event.id, oldSaveId, event.saveId)
    }
    setDataChanged()
  }
  const enqueueEvent = <T>(eventId: string, task: () => Promise<T>): Promise<T> => {
    const previous = eventQueues.get(eventId) ?? Promise.resolve()
    const next = previous.catch(() => undefined).then(task)
    eventQueues.set(eventId, next.catch(() => undefined))
    void next.finally(() => {
      if (eventQueues.get(eventId) === next) eventQueues.delete(eventId)
    })
    return next
  }

  const finalizeBatch = (batch: Batch): void => {
    if (batch.done) return
    batch.done = true
    let changedDeletes = false
    if (!batch.failed) {
      for (const op of deleteOps) {
        if (op.status === 'deleting' || op.status === 'undoing') continue
        const covers = batch.ranges.some((range) =>
          (op.occurrenceDate >= range.from && op.occurrenceDate <= range.to) ||
          (op.displayDate >= range.from && op.displayDate <= range.to))
        if (!covers) continue
        const isToastOp = snapshot.toast?.opId === op.id
        if (op.status === 'deleted' && op.hide) {
          const confirmReady =
            op.confirmBatch !== null && batch.id >= op.confirmBatch
          if (confirmReady || !isToastOp) {
            op.hide = false
            changedDeletes = true
          }
        } else if (op.status === 'undoFailed' && op.hide) {
          op.hide = false
          changedDeletes = true
        }
      }
      if (changedDeletes) cleanupDeleteOps()
    }
    if (batch.failed) {
      if (!everLoaded) {
        snapshot = { ...snapshot, status: 'error', loadFailed: true }
      } else if (!batch.silent) {
        snapshot = { ...snapshot, status: 'ready', loadFailed: true }
      }
    } else {
      if (snapshot.status !== 'ready') {
        snapshot = { ...snapshot, status: 'ready' }
      }
      if (snapshot.loadFailed) snapshot = { ...snapshot, loadFailed: false }
    }
    batch.resolve(!batch.failed)
    emit()
  }

  const startBatch = (
    ranges: readonly CalendarDateRange[],
    options: { silent: boolean; includeCategories: boolean },
  ): Promise<boolean> => {
    if (currentBatch && !currentBatch.done) currentBatch.resolve(false)
    batchSeq += 1
    let resolveDone: (ok: boolean) => void = () => undefined
    const done = new Promise<boolean>((resolve) => {
      resolveDone = resolve
    })
    requestSeq += 1
    const seq = requestSeq
    const copiedRanges = ranges.map((range) => ({ ...range }))
    const batch: Batch = {
      id: batchSeq,
      silent: options.silent,
      ranges: copiedRanges,
      pending: copiedRanges.length + (options.includeCategories ? 1 : 0),
      failed: false,
      done: false,
      resolve: resolveDone,
    }
    currentBatch = batch
    if (batch.pending === 0) {
      finalizeBatch(batch)
      return done
    }
    const settle = (failed: boolean): void => {
      if (batch.done) return
      if (failed) batch.failed = true
      batch.pending -= 1
      if (batch.pending === 0) finalizeBatch(batch)
    }
    const startedSession = session
    const stale = (): boolean =>
      startedSession !== session || !authActive ||
      batch.done || batch.id !== currentBatch?.id
    for (const range of copiedRanges) {
      void deps.listEvents(range.from, range.to).then(
        (result) => {
          if (stale()) return
          everLoaded = true
          if (seq >= lastAppliedSeq) {
            lastAppliedSeq = seq
            mergeRangeResponse(
              events,
              eventOverrides,
              range.from,
              range.to,
              result,
            )
            recordRangeSaveIds(monthSaveIds, range.from, range.to, result)
            setDataChanged()
            emit()
          }
          settle(false)
        },
        (error: unknown) => {
          if (stale()) return
          if (isUnauthorized(error) || isAborted(error)) return
          settle(true)
        },
      )
    }
    if (options.includeCategories) {
      void deps.listCategories().then(
        (result) => {
          if (stale()) return
          if (seq >= lastAppliedSeq) {
            categories = result.categories
            snapshot = { ...snapshot, categories: result.categories }
            setDataChanged()
            emit()
          }
          settle(false)
        },
        (error: unknown) => {
          if (stale()) return
          if (isUnauthorized(error) || isAborted(error)) return
          settle(true)
        },
      )
    }
    return done
  }

  const clearAll = (): void => {
    session += 1
    if (currentBatch && !currentBatch.done) currentBatch.resolve(false)
    currentBatch = null
    events.clear()
    eventOverrides.clear()
    monthSaveIds.clear()
    saveIdTransitions.length = 0
    categories = []
    monthCache.clear()
    completionOverlay.clear()
    toggles.clear()
    deleteOps.length = 0
    eventQueues.clear()
    activeRanges.length = 0
    activeKey = ''
    everLoaded = false
    lastAppliedSeq = 0
    setDataChanged()
  }

  const setAuth = (userKey: string): void => {
    if (authActive && currentUserKey === userKey) return
    clearAll()
    authActive = true
    currentUserKey = userKey
    snapshot = {
      ...snapshot, status: 'loading', categories: [], toast: null, loadFailed: false,
    }
    emit()
  }

  const signOut = (): void => {
    clearAll()
    authActive = false
    currentUserKey = null
    snapshot = {
      ...snapshot, status: 'loading', categories: [], toast: null, loadFailed: false,
    }
    emit()
  }

  const setRanges = (ranges: readonly CalendarDateRange[]): void => {
    if (!authActive) return
    const key = ranges.map((range) => `${range.from}..${range.to}`).join(',')
    if (key === activeKey) return
    activeRanges.length = 0
    for (const range of ranges) activeRanges.push({ ...range })
    activeKey = key
    if (activeRanges.length === 0) return
    void startBatch(activeRanges, {
      silent: false,
      includeCategories: categories.length === 0,
    })
  }

  const refresh = (): Promise<boolean> => {
    if (!authActive || activeRanges.length === 0) return Promise.resolve(false)
    return startBatch(activeRanges, { silent: true, includeCategories: true })
  }

  const retry = (): Promise<boolean> => {
    if (!authActive || activeRanges.length === 0) return Promise.resolve(false)
    snapshot = { ...snapshot, status: 'loading', loadFailed: false }
    emit()
    return startBatch(activeRanges, { silent: false, includeCategories: true })
  }

  const getMonthItems = (serial: number): readonly CalendarItem[] => {
    const cached = monthCache.get(serial)
    if (cached && cached.revision === dataRevision) return cached.items
    const fresh = computeMonthItems({
      events,
      overrides: eventOverrides,
      categories,
      completionOverlay,
      deletes: deleteOps.filter((op) => op.hide),
      serial,
    })
    if (cached && sameCalendarItems(cached.items, fresh)) {
      cached.revision = dataRevision
      return cached.items
    }
    monthCache.set(serial, { revision: dataRevision, items: fresh })
    return fresh
  }

  const scheduleConfirmRefresh = (): number | null => {
    if (activeRanges.length === 0) return null
    void startBatch(activeRanges, { silent: true, includeCategories: false })
    return currentBatch?.id ?? null
  }

  /** 动作没收到回应时核对服务器数据：不占当前批次的位，不会被换月取数顶掉。 */
  const verifyRanges = async (
    extraRanges: readonly CalendarDateRange[] = [],
  ): Promise<VerifiedData> => {
    const startedSession = session
    const copiedRanges: CalendarDateRange[] = []
    const seenRanges = new Set<string>()
    for (const range of [...activeRanges, ...extraRanges]) {
      const key = `${range.from}..${range.to}`
      if (seenRanges.has(key)) continue
      seenRanges.add(key)
      copiedRanges.push({ ...range })
    }
    const localEvents = new Map(events)
    const localOverrides = new Map(eventOverrides)
    if (copiedRanges.length === 0) {
      return {
        ok: authActive && session === startedSession,
        events: localEvents,
        overrides: localOverrides,
      }
    }
    requestSeq += 1
    const seq = requestSeq
    try {
      const results = await Promise.all(
        copiedRanges.map(async (range) => ({
          range,
          result: await deps.listEvents(range.from, range.to),
        })),
      )
      if (!authActive || session !== startedSession) {
        return { ok: false, events: localEvents, overrides: localOverrides }
      }
      for (const { range, result } of results) {
        mergeRangeResponse(
          localEvents,
          localOverrides,
          range.from,
          range.to,
          result,
        )
      }
      everLoaded = true
      if (seq >= lastAppliedSeq) {
        lastAppliedSeq = seq
        for (const { range, result } of results) {
          mergeRangeResponse(
            events,
            eventOverrides,
            range.from,
            range.to,
            result,
          )
          recordRangeSaveIds(monthSaveIds, range.from, range.to, result)
        }
        snapshot = { ...snapshot, status: 'ready', loadFailed: false }
        setDataChanged()
        emit()
      }
      return { ok: true, events: localEvents, overrides: localOverrides }
    } catch (error) {
      if (isUnauthorized(error) || isAborted(error)) {
        return { ok: false, events: localEvents, overrides: localOverrides }
      }
      return { ok: false, events: localEvents, overrides: localOverrides }
    }
  }

  const replaceCategories = (
    nextCategories: readonly CategoryDto[],
  ): void => {
    categories = [...nextCategories]
    snapshot = { ...snapshot, categories: [...nextCategories] }
    setDataChanged()
  }

  const ctx: CalendarStoreContext = {
    deps, events, eventOverrides, monthSaveIds, saveIdTransitions,
    completionOverlay, toggles, deleteOps,
    activeRanges,
    getCategories: () => categories,
    getSession: () => session,
    isAuthActive: () => authActive,
    emit, setDataChanged, setToast, clearToastForOp, cleanupDeleteOps,
    applyEvent, applyLocalCompletion, restoreDeleteSnapshot, enqueueEvent,
    recordMonthSaveIds, replaceOwnSaveId, followSaveId, applyServerEvent,
    startBatch, scheduleConfirmRefresh, refresh, verifyRanges,
    replaceCategories,
    getToast: () => snapshot.toast,
    nextOpId: () => {
      opSeq += 1
      return opSeq
    },
  }
  const toggleActions = createToggleActions(ctx, deps)
  const deleteActions = createDeleteActions(ctx, deps)
  const editActions = createEditActions(ctx, deps)

  const dismissToast = (key?: number): void => {
    if (!snapshot.toast) return
    if (key !== undefined && snapshot.toast.key !== key) return
    snapshot = { ...snapshot, toast: null }
    cleanupDeleteOps()
    emit()
  }
  const putEvent = (event: EventDto): void => {
    if (!authActive) return
    applyEvent(event)
    emit()
  }
  const putServerEvent = (
    event: EventDto,
    overrides: readonly EventOverrideDto[],
    previousSaveId?: string,
  ): void => {
    if (!authActive) return
    applyServerEvent(event, overrides, previousSaveId)
    emit()
  }
  const putServerData = (data: EventListResult): void => {
    if (!authActive) return
    for (const event of data.events) events.set(event.id, event)
    for (const override of data.overrides) setOverride(eventOverrides, override)
    setDataChanged()
    emit()
  }

  return {
    getSnapshot: () => snapshot,
    subscribe: (listener) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    setAuth, signOut, setRanges, refresh, retry, verifyRanges, getMonthItems,
    toggleItem: toggleActions.toggleItem,
    deleteItem: deleteActions.deleteItem,
    undoToast: deleteActions.undoToast,
    dismissToast, putEvent, putServerData,
    getOpenedSaveId: (eventId, originalDate, displayDate) => {
      const current = events.get(eventId)
      if (!current) return { baseSaveId: '', stale: false }
      return resolveOpenedSaveId({
        monthSaveIds,
        eventId,
        eventSaveId: current.saveId,
        originalDate,
        displayDate,
      })
    },
    followSaveId,
    applyServerEvent: putServerEvent,
    ...editActions,
    runEventTask: enqueueEvent,
  }
}

export const calendarStore = createCalendarStore()
