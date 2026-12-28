/**
 * 日历数据仓库：不依赖 React。按范围取日程和分类，按 id 合并原始数据，
 * 只展开要看的月份；勾完成、删除、撤销分别在同目录的模块里。
 */
import { addDays } from '../../../shared/logic/dateTime.ts'
import { expandCalendar } from '../../../shared/logic/calendarItems.ts'
import { isValidDailyReminderValue } from '../../../shared/logic/dailyReminder.ts'
import { dateMonthSerial } from './calendarMath.ts'
import type { CalendarDateRange } from './calendarMath.ts'
import {
  applyLocalCompletionTo,
  categoryColorFor,
  computeMonthItems,
  hideByDelete,
  mergeRangeResponse,
  restoreDeleteSnapshotIn,
  sameCalendarItems,
  setOverride,
} from './calendarData.ts'
import type { CalendarItem } from './types.ts'
import {
  deleteEvent as apiDeleteEvent,
  getEvent as apiGetEvent,
  listCategories as apiListCategories,
  listDailyEvents as apiListDailyEvents,
  listEvents as apiListEvents,
  restoreEvent as apiRestoreEvent,
  setEventCompletion as apiSetEventCompletion,
  updateEvent as apiUpdateEvent,
  type CategoryDto,
  type EventDto,
  type EventListResult,
  type EventOverrideDto,
} from './calendarApi.ts'
import { createToggleActions } from './calendarToggle.ts'
import { createDeleteActions } from './calendarDelete.ts'
import { createEditActions } from './calendarEdit.ts'
import { createMoveActions } from './calendarMove.ts'
import {
  isAborted,
  isUnauthorized,
  overlayKey,
  type Batch,
  type CalendarSnapshot,
  type CalendarStoreContext,
  type CalendarStoreDeps,
  type CalendarStoreType,
  type DeleteOp,
  type RangeLoadState,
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
  RangeLoadState,
  RangeLoadStatus,
} from './calendarStoreTypes.ts'

const defaultDeps: CalendarStoreDeps = {
  listEvents: apiListEvents,
  listDailyEvents: apiListDailyEvents,
  listCategories: apiListCategories,
  setCompletion: apiSetEventCompletion,
  deleteEvent: apiDeleteEvent,
  restoreEvent: apiRestoreEvent,
  getEvent: apiGetEvent,
  updateEvent: apiUpdateEvent,
}

export function createCalendarStore(
  overrides: Partial<CalendarStoreDeps> = {},
): CalendarStoreType {
  const deps: CalendarStoreDeps = { ...defaultDeps, ...overrides }
  const listeners = new Set<() => void>()
  const events = new Map<string, EventDto>()
  const eventOverrides = new Map<string, EventOverrideDto>()
  const completionOverlay = new Map<string, boolean>()
  const toggles = new Map<string, ToggleState>()
  const deleteOps: DeleteOp[] = []
  const moveOverlays = new Map<
    number,
    {
      eventId: string
      occurrenceDate: string
      from: string
      to: string
      recurring: boolean
    }
  >()
  const monthCache = new Map<number, { revision: number; items: CalendarItem[] }>()
  const eventQueues = new Map<string, Promise<unknown>>()
  const activeRanges: CalendarDateRange[] = []
  /** 今天页多取的那一段（今天起到 +366 天）的每日截止状态。 */
  let dailyRange: CalendarDateRange | null = null
  let dailyRequestSeq = 0
  let dailyEventIds = new Set<string>()
  let dailyCacheKey = ''
  let dailyCacheItems: CalendarItem[] = []
  let categories: CategoryDto[] = []
  let snapshot: CalendarSnapshot = {
    status: 'loading',
    version: 0,
    categories: [],
    toast: null,
    loadFailed: false,
    rangeLoad: { key: '', status: 'loaded' },
  }
  let authActive = false
  let currentUserKey: string | null = null
  let session = 0
  let dataRevision = 0
  let batchSeq = 0
  let currentBatch: Batch | null = null
  let activeKey = ''
  let rangeLoad: RangeLoadState = { key: '', status: 'loaded' }
  /** 这次登录以后，哪些月份成功取过数；换人、退出时清掉。 */
  const fetchedMonths = new Set<number>()
  let opSeq = 0
  let toastSeq = 0
  /** 等着的提示按先后排队，一模一样的话只留一条。 */
  const pendingToasts: Array<{
    message: string
    actionLabel: string
    action: ToastAction
    opId?: number
  }> = []
  /** 现在这条提示是什么时候放出来的：被新撤销顶掉时看它够不够 1 秒。 */
  let toastShownAt = 0
  /** 点了撤销、还没真的成功或失败的操作编号。 */
  const undoing = new Set<number>()
  const sessionCleanups = new Set<() => void>()
  const onSessionEnd = (cleanup: () => void): (() => void) => {
    sessionCleanups.add(cleanup)
    return () => {
      sessionCleanups.delete(cleanup)
    }
  }
  let everLoaded = false
  let requestSeq = 0
  let lastAppliedSeq = 0

  const emit = (): void => {
    // 把「这次登录后确实取到过的月份」挂在 rangeLoad 上给月视图读；
    // 不放进可枚举字段，已有的快照断言不受影响。
    Object.defineProperty(snapshot.rangeLoad, 'fetchedMonths', {
      value: [...fetchedMonths],
      enumerable: false,
      configurable: true,
      writable: true,
    })
    snapshot = { ...snapshot, version: snapshot.version + 1 }
    for (const listener of listeners) listener()
  }
  const rangeKeyOf = (ranges: readonly CalendarDateRange[]): string =>
    ranges.map((range) => `${range.from}..${range.to}`).join(',')
  const markRangeFetched = (range: CalendarDateRange): void => {
    const first = dateMonthSerial(range.from)
    const last = dateMonthSerial(range.to)
    for (let serial = first; serial <= last; serial += 1) {
      fetchedMonths.add(serial)
    }
  }
  const rangesFetched = (ranges: readonly CalendarDateRange[]): boolean => {
    if (ranges.length === 0) return true
    for (const range of ranges) {
      const first = dateMonthSerial(range.from)
      const last = dateMonthSerial(range.to)
      for (let serial = first; serial <= last; serial += 1) {
        if (!fetchedMonths.has(serial)) return false
      }
    }
    return true
  }
  /** 只改状态，不发通知；调用方紧接着一起通知。返回是否真的变了。 */
  const setRangeLoad = (next: RangeLoadState): boolean => {
    if (rangeLoad.key === next.key && rangeLoad.status === next.status) {
      return false
    }
    rangeLoad = next
    snapshot = { ...snapshot, rangeLoad: next }
    return true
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
  const showToastNow = (entry: {
    message: string
    actionLabel: string
    action: ToastAction
    opId?: number
  }): void => {
    toastSeq += 1
    toastShownAt = Date.now()
    snapshot = {
      ...snapshot,
      toast: {
        key: toastSeq,
        message: entry.message,
        actionLabel: entry.actionLabel,
        action: entry.action,
        opId: entry.action === 'undo' ? entry.opId : undefined,
      },
    }
  }
  const queueToast = (
    entry: {
      message: string
      actionLabel: string
      action: ToastAction
      opId?: number
    },
    front = false,
  ): void => {
    if (pendingToasts.some((item) => item.message === entry.message)) return
    if (front) pendingToasts.unshift(entry)
    else pendingToasts.push(entry)
  }
  const showNextToast = (): boolean => {
    if (snapshot.toast !== null || undoing.size > 0) return false
    const next = pendingToasts.shift()
    if (!next) return false
    showToastNow(next)
    return true
  }
  const setToast = (
    message: string, actionLabel: string, action: ToastAction, opId?: number,
  ): void => {
    const current = snapshot.toast
    if (action === 'undo') {
      // 正放着的失败提示被新的「撤销」顶掉：不到 1 秒的放回队里，满 1 秒的算看过了。
      if (
        current !== null &&
        current.action === 'none' &&
        Date.now() - toastShownAt < 1000
      ) {
        queueToast(
          {
            message: current.message,
            actionLabel: current.actionLabel,
            action: current.action,
            opId: current.opId,
          },
          true,
        )
      }
      // 新的「撤销」照旧马上出来，不排队。
      showToastNow({ message, actionLabel, action, opId })
      cleanupDeleteOps()
      emit()
      return
    }
    // 自己那一条撤销失败的提示，或者正在点的撤销出了结果：先出它。
    if (
      current !== null &&
      current.action === 'undo' &&
      opId !== undefined &&
      current.opId === opId
    ) {
      showToastNow({ message, actionLabel, action, opId })
      cleanupDeleteOps()
      emit()
      return
    }
    if (
      current === null &&
      opId !== undefined &&
      undoing.has(opId)
    ) {
      showToastNow({ message, actionLabel, action, opId })
      cleanupDeleteOps()
      emit()
      return
    }
    // 一模一样的字只留一条。
    if (current !== null && current.message === message) return
    if (pendingToasts.some((item) => item.message === message)) return
    // 正放着提示或有撤销在等结果：先排队，等前面的收起来再按先后出来。
    if (current !== null || undoing.size > 0) {
      queueToast({ message, actionLabel, action, opId })
      return
    }
    if (pendingToasts.length > 0) {
      queueToast({ message, actionLabel, action, opId })
      if (showNextToast()) {
        cleanupDeleteOps()
        emit()
      }
      return
    }
    showToastNow({ message, actionLabel, action, opId })
    cleanupDeleteOps()
    emit()
  }
  const clearToastForOp = (opId: number): void => {
    if (snapshot.toast?.opId !== opId) return
    snapshot = { ...snapshot, toast: null }
    toastShownAt = 0
    showNextToast()
  }
  const beginUndo = (opId: number): void => {
    undoing.add(opId)
  }
  const endUndo = (opId: number): void => {
    if (!undoing.delete(opId)) return
    if (undoing.size > 0) return
    if (showNextToast()) {
      cleanupDeleteOps()
      emit()
    }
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
  const applyServerEvent = (
    event: EventDto,
    overrides: readonly EventOverrideDto[],
  ): void => {
    events.set(event.id, structuredClone(event))
    for (const [id, override] of [...eventOverrides]) {
      if (override.eventId === event.id) eventOverrides.delete(id)
    }
    for (const override of overrides) {
      setOverride(eventOverrides, structuredClone(override))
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
    const current = rangeKeyOf(batch.ranges) === activeKey
    const allRangesLoaded =
      current && activeRanges.length > 0 && rangesFetched(activeRanges)
    if (batch.failed) {
      if (current && !allRangesLoaded) {
        // 当前这些段还没全部成功过：哪怕这次是安静刷新接手的，失败也算没取到
        setRangeLoad({ key: activeKey, status: 'failed' })
        if (!everLoaded) {
          snapshot = { ...snapshot, status: 'error', loadFailed: true }
        } else {
          snapshot = { ...snapshot, status: 'ready', loadFailed: true }
        }
      } else {
        if (current) setRangeLoad({ key: activeKey, status: 'loaded' })
        if (!everLoaded) {
          snapshot = { ...snapshot, status: 'error', loadFailed: true }
        } else if (!batch.silent) {
          snapshot = { ...snapshot, status: 'ready', loadFailed: true }
        }
      }
    } else {
      if (current) setRangeLoad({ key: activeKey, status: 'loaded' })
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
    const batchKey = rangeKeyOf(copiedRanges)
    for (const range of copiedRanges) {
      void deps.listEvents(range.from, range.to).then(
        (result) => {
          if (stale()) return
          if (seq >= lastAppliedSeq) {
            lastAppliedSeq = seq
            everLoaded = true
            markRangeFetched(range)
            mergeRangeResponse(
              events,
              eventOverrides,
              range.from,
              range.to,
              result,
            )
            setDataChanged()
            if (batchKey === activeKey && rangesFetched(activeRanges)) {
              setRangeLoad({ key: activeKey, status: 'loaded' })
            }
            emit()
          }
          // 序号旧、内容没合并：不记「取过」也不改加载状态。
          // 仍要收尾这一批，否则页面会一直停在骨架屏；更新的那一次已经合并了当前段。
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

  const fetchDaily = (range: CalendarDateRange): Promise<boolean> => {
    if (!authActive) return Promise.resolve(false)
    const startedSession = session
    dailyRequestSeq += 1
    const seq = dailyRequestSeq
    return deps.listDailyEvents
      ? deps.listDailyEvents(range.from, range.to).then(
          (result) => {
            if (
              !authActive ||
              session !== startedSession ||
              seq !== dailyRequestSeq
            ) {
              return false
            }
            if (
              !dailyRange ||
              dailyRange.from !== range.from ||
              dailyRange.to !== range.to
            ) {
              return false
            }
            const nextIds = new Set(result.events.map((event) => event.id))
            for (const id of dailyEventIds) {
              if (nextIds.has(id)) continue
              const event = events.get(id)
              if (!event) continue
              const covered = activeRanges.some((item) =>
                event.rule.type === 'none'
                  ? event.date >= item.from && event.date <= item.to
                  : event.date <= item.to,
              )
              if (covered) continue
              events.delete(id)
              for (const [overrideId, override] of [...eventOverrides]) {
                if (override.eventId === id) eventOverrides.delete(overrideId)
              }
            }
            for (const event of result.events) events.set(event.id, event)
            for (const override of result.overrides) {
              setOverride(eventOverrides, override)
            }
            dailyEventIds = nextIds
            setDataChanged()
            emit()
            return true
          },
          (error: unknown) => {
            if (isUnauthorized(error) || isAborted(error)) return false
            return false
          },
        )
      : Promise.resolve(false)
  }

  const enterDailyRange = (today: string): void => {
    if (!authActive) return
    const range: CalendarDateRange = { from: today, to: addDays(today, 366) }
    dailyRange = range
    void fetchDaily(range)
  }

  const refreshDaily = (): Promise<boolean> => {
    if (!authActive || !dailyRange) return Promise.resolve(false)
    return fetchDaily(dailyRange)
  }

  const clearAll = (): void => {
    session += 1
    for (const cleanup of [...sessionCleanups]) cleanup()
    sessionCleanups.clear()
    if (currentBatch && !currentBatch.done) currentBatch.resolve(false)
    currentBatch = null
    events.clear()
    eventOverrides.clear()
    categories = []
    monthCache.clear()
    completionOverlay.clear()
    toggles.clear()
    deleteOps.length = 0
    pendingToasts.length = 0
    undoing.clear()
    toastShownAt = 0
    moveOverlays.clear()
    eventQueues.clear()
    activeRanges.length = 0
    dailyRange = null
    dailyRequestSeq += 1
    dailyEventIds.clear()
    dailyCacheKey = ''
    dailyCacheItems = []
    fetchedMonths.clear()
    activeKey = ''
    rangeLoad = { key: '', status: 'loaded' }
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
      ...snapshot,
      status: 'loading',
      categories: [],
      toast: null,
      loadFailed: false,
      rangeLoad: { key: '', status: 'loaded' },
    }
    emit()
  }

  const signOut = (): void => {
    clearAll()
    authActive = false
    currentUserKey = null
    snapshot = {
      ...snapshot,
      status: 'loading',
      categories: [],
      toast: null,
      loadFailed: false,
      rangeLoad: { key: '', status: 'loaded' },
    }
    emit()
  }

  const applyRanges = (
    ranges: readonly CalendarDateRange[],
    options: { includeCategories: boolean; forceRefresh: boolean },
  ): void => {
    const key = rangeKeyOf(ranges)
    if (key === activeKey) {
      if (!options.forceRefresh || activeRanges.length === 0) return
      // 同一段再进页面：先显示已有的，悄悄再取一次。
      void startBatch(activeRanges, {
        silent: true,
        includeCategories: options.includeCategories,
      })
      return
    }
    activeRanges.length = 0
    for (const range of ranges) activeRanges.push({ ...range })
    activeKey = key
    const known = activeRanges.length === 0 || rangesFetched(activeRanges)
    if (
      setRangeLoad({
        key,
        status: known ? 'loaded' : 'loading',
      })
    ) {
      emit()
    }
    if (activeRanges.length === 0) return
    void startBatch(activeRanges, {
      silent: known,
      includeCategories: options.includeCategories,
    })
  }

  const setRanges = (ranges: readonly CalendarDateRange[]): void => {
    if (!authActive) return
    applyRanges(ranges, {
      includeCategories: categories.length === 0,
      forceRefresh: false,
    })
  }

  /** 每进一次页面：段没变也悄悄取一次；段变了按新段取一次，分类跟着同一批取。 */
  const enterRanges = (ranges: readonly CalendarDateRange[]): void => {
    if (!authActive) return
    applyRanges(ranges, { includeCategories: true, forceRefresh: true })
  }

  const refresh = (): Promise<boolean> => {
    if (!authActive || activeRanges.length === 0) return Promise.resolve(false)
    return startBatch(activeRanges, { silent: true, includeCategories: true })
  }

  const retry = (): Promise<boolean> => {
    if (!authActive || activeRanges.length === 0) return Promise.resolve(false)
    setRangeLoad({
      key: activeKey,
      status: rangesFetched(activeRanges) ? 'loaded' : 'loading',
    })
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
      moves: [...moveOverlays.values()],
      serial,
    })
    if (cached && sameCalendarItems(cached.items, fresh)) {
      cached.revision = dataRevision
      return cached.items
    }
    monthCache.set(serial, { revision: dataRevision, items: fresh })
    return fresh
  }

  /** 今天页要的每日截止：复用日历展开，只留截止且开着每天提醒的，套上本地临时改动。 */
  const getDailyDeadlines = (from: string, to: string): readonly CalendarItem[] => {
    if (from > to) return []
    const key = `${dataRevision}|${from}|${to}`
    if (dailyCacheKey === key) return dailyCacheItems
    let sourceEvents = events
    let sourceOverrides = eventOverrides
    if (moveOverlays.size > 0) {
      const nextEvents = new Map(events)
      const nextOverrides = new Map(eventOverrides)
      for (const move of moveOverlays.values()) {
        const event = nextEvents.get(move.eventId)
        if (!event) continue
        if (event.rule.type === 'none' || !move.recurring) {
          nextEvents.set(event.id, { ...event, date: move.to })
          continue
        }
        let existing: EventOverrideDto | undefined
        for (const override of nextOverrides.values()) {
          if (
            override.eventId === move.eventId &&
            override.occurrenceDate === move.occurrenceDate
          ) {
            existing = override
          }
        }
        if (existing?.action === 'cancel') continue
        const patch =
          existing?.action === 'modify'
            ? { ...(existing.patch ?? {}), date: move.to }
            : { date: move.to }
        setOverride(nextOverrides, {
          id: existing?.id ?? `move:${move.eventId}:${move.occurrenceDate}`,
          eventId: move.eventId,
          occurrenceDate: move.occurrenceDate,
          action: 'modify',
          patch,
          completedAt:
            existing?.action === 'modify'
              ? (existing.completedAt ?? null)
              : null,
        })
      }
      sourceEvents = nextEvents
      sourceOverrides = nextOverrides
    }
    const expanded = expandCalendar(
      [...sourceEvents.values()],
      [...sourceOverrides.values()],
      from,
      to,
    )
    const deletes = deleteOps.filter((op) => op.hide)
    const items: CalendarItem[] = []
    for (const item of expanded) {
      if (
        item.kind !== 'deadline' ||
        !isValidDailyReminderValue(item.remindMinutes)
      ) {
        continue
      }
      if (hideByDelete(deletes, item)) continue
      const completedOverride = completionOverlay.get(
        overlayKey(item.eventId, item.originalDate),
      )
      items.push({
        eventId: item.eventId,
        originalDate: item.originalDate,
        date: item.date,
        kind: item.kind,
        title: item.title,
        color: categoryColorFor(categories, item.categoryId),
        note: item.note,
        categoryId: item.categoryId,
        allDay: item.allDay,
        startTime: item.startTime,
        endTime: item.endTime,
        completed: completedOverride ?? item.completed,
        recurring: item.recurring,
        remindMinutes: item.remindMinutes,
      })
    }
    dailyCacheKey = key
    dailyCacheItems = items
    return items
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
      if (seq >= lastAppliedSeq) {
        lastAppliedSeq = seq
        everLoaded = true
        for (const { range, result } of results) {
          mergeRangeResponse(
            events,
            eventOverrides,
            range.from,
            range.to,
            result,
          )
        }
        // 只有真的合并进仓库才记「取过」。
        for (const range of copiedRanges) markRangeFetched(range)
        if (activeRanges.length > 0 && rangesFetched(activeRanges)) {
          setRangeLoad({ key: activeKey, status: 'loaded' })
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
    deps, events, eventOverrides,
    completionOverlay, toggles, deleteOps, moveOverlays,
    activeRanges,
    getCategories: () => categories,
    getSession: () => session,
    isAuthActive: () => authActive,
    emit, setDataChanged, setToast, beginUndo, endUndo, clearToastForOp, cleanupDeleteOps,
    applyEvent, applyLocalCompletion, restoreDeleteSnapshot, enqueueEvent,
    applyServerEvent,
    startBatch, scheduleConfirmRefresh, refresh, verifyRanges,
    replaceCategories, onSessionEnd,
    getToast: () => snapshot.toast,
    nextOpId: () => {
      opSeq += 1
      return opSeq
    },
  }
  const toggleActions = createToggleActions(ctx, deps)
  const deleteActions = createDeleteActions(ctx, deps)
  const editActions = createEditActions(ctx, deps)
  const moveActions = createMoveActions(ctx, deps)

  const dismissToast = (key?: number): void => {
    if (!snapshot.toast) return
    if (key !== undefined && snapshot.toast.key !== key) return
    snapshot = { ...snapshot, toast: null }
    toastShownAt = 0
    showNextToast()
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
  ): void => {
    if (!authActive) return
    applyServerEvent(event, overrides)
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
    setAuth, signOut, setRanges, enterRanges, refresh, retry, verifyRanges, getMonthItems,
    enterDailyRange, refreshDaily, getDailyDeadlines,
    toggleItem: toggleActions.toggleItem,
    moveItem: moveActions.moveItem,
    deleteItem: deleteActions.deleteItem,
    undoToast: () => {
      const toast = snapshot.toast
      if (
        !toast ||
        toast.action !== 'undo' ||
        toast.opId === undefined
      ) {
        return
      }
      if (moveActions.hasOp(toast.opId)) {
        moveActions.undoToast()
      } else {
        deleteActions.undoToast()
      }
    },
    dismissToast, putEvent, putServerData,
    applyServerEvent: putServerEvent,
    ...editActions,
    runEventTask: enqueueEvent,
  }
}

export const calendarStore = createCalendarStore()
