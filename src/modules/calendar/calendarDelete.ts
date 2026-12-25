/// 删除和撤销：三种范围、乐观隐藏、回滚、回应丢失时重取确认。
import { ApiError, NetworkError } from '../../lib/api.ts'
import { rawDeleteApplied, rawRestoreApplied } from './calendarData.ts'
import type { DeleteScope, RestoreRequest } from './calendarApi.ts'
import type { CalendarItem } from './types.ts'
import type { DeleteOp } from './calendarStoreTypes.ts'
import {
  cloneEvent,
  cloneOverride,
  isAborted,
  isUnauthorized,
  type CalendarStoreContext,
} from './calendarStoreTypes.ts'
import type { CalendarStoreDeps } from './calendarStoreTypes.ts'

interface DeleteActions {
  deleteItem: (item: CalendarItem, scope: DeleteScope) => void
  undoToast: () => void
}

export function createDeleteActions(
  ctx: CalendarStoreContext,
  deps: CalendarStoreDeps,
): DeleteActions {
  const { events, eventOverrides, deleteOps } = ctx
  const active = (startedSession: number): boolean =>
    ctx.isAuthActive() && ctx.getSession() === startedSession

  const isRetryableSignal = (error: unknown): boolean =>
    error instanceof NetworkError ||
    (error instanceof ApiError && (error.status === 404 || error.status === 409))

  const failDelete = (op: DeleteOp, startedSession: number): void => {
    const index = deleteOps.indexOf(op)
    if (index >= 0) deleteOps.splice(index, 1)
    ctx.setDataChanged()
    if (!active(startedSession)) {
      ctx.emit()
      return
    }
    const current = ctx.getToast()
    if (
      current &&
      current.action === 'undo' &&
      current.opId !== undefined &&
      current.opId !== op.id
    ) {
      ctx.emit()
      return
    }
    ctx.setToast('没删掉，已经放回来了', '知道了', 'none')
  }

  const runDelete = async (
    op: DeleteOp,
    startedSession: number,
  ): Promise<void> => {
    try {
      const result = await deps.deleteEvent(
        op.eventId,
        op.requestedScope,
        op.requestedScope === 'all' ? undefined : op.occurrenceDate,
      )
      if (!active(startedSession)) return
      op.scope = result.scope
      op.serverScope = result.scope
      op.previousRrule = result.previousRrule ?? op.capturedRrule
      const previousSaveId =
        result.previousSaveId ?? op.snapshotEvent?.saveId ?? ''
      const saveId = result.saveId ?? previousSaveId
      ctx.replaceOwnSaveId(
        op.eventId,
        previousSaveId,
        saveId,
      )
      if (
        op.requestedScope === 'one' &&
        result.scope === 'one' &&
        previousSaveId !== '' &&
        previousSaveId !== saveId
      ) {
        ctx.saveIdTransitions.push({
          eventId: op.eventId,
          previousSaveId,
          saveId,
        })
      }
      op.status = 'deleted'
      if (!op.undoRequested) op.confirmBatch = ctx.scheduleConfirmRefresh()
    } catch (error) {
      if (!active(startedSession)) return
      if (isUnauthorized(error) || isAborted(error)) return
      if (isRetryableSignal(error)) {
        const verified = await ctx.verifyRanges()
        if (!active(startedSession)) return
        if (
          verified.ok &&
          rawDeleteApplied(verified.events, verified.overrides, {
            eventId: op.eventId,
            occurrenceDate: op.occurrenceDate,
            scope: op.requestedScope,
            beforeRule: op.beforeRule,
          })
        ) {
          const eventStill = verified.events.has(op.eventId)
          op.serverScope =
            op.requestedScope === 'all'
              ? 'all'
              : op.requestedScope === 'one'
                ? eventStill
                  ? 'one'
                  : 'all'
                : eventStill
                  ? 'after'
                  : 'all'
          op.scope = op.serverScope
          op.previousRrule = op.capturedRrule
          const latestSaveId = verified.events.get(op.eventId)?.saveId
          const oldSaveId = op.snapshotEvent?.saveId
          if (latestSaveId !== undefined && oldSaveId !== undefined) {
            ctx.replaceOwnSaveId(op.eventId, oldSaveId, latestSaveId)
            if (
              op.requestedScope === 'one' &&
              op.serverScope === 'one' &&
              oldSaveId !== latestSaveId
            ) {
              ctx.saveIdTransitions.push({
                eventId: op.eventId,
                previousSaveId: oldSaveId,
                saveId: latestSaveId,
              })
            }
          }
          op.status = 'deleted'
          op.hide = false
          ctx.setDataChanged()
          ctx.emit()
          return
        }
      }
      failDelete(op, startedSession)
    }
  }

  const deleteItem = (item: CalendarItem, scope: DeleteScope): void => {
    if (!ctx.isAuthActive()) return
    const requestedScope: DeleteScope = item.recurring ? scope : 'all'
    const eventBefore = events.get(item.eventId)
    const op: DeleteOp = {
      id: ctx.nextOpId(),
      eventId: item.eventId,
      occurrenceDate: item.originalDate,
      displayDate: item.date,
      requestedScope,
      scope: requestedScope,
      capturedRrule:
        eventBefore?.rule.type === 'rrule'
          ? eventBefore.rule.rrule
          : undefined,
      beforeRule: eventBefore ? structuredClone(eventBefore.rule) : undefined,
      snapshotEvent: eventBefore ? cloneEvent(eventBefore) : undefined,
      snapshotOverrides: [...eventOverrides.values()]
        .filter((override) => override.eventId === item.eventId)
        .map(cloneOverride),
      hide: true,
      status: 'deleting',
      undoRequested: false,
      confirmBatch: null,
    }
    deleteOps.push(op)
    ctx.setDataChanged()
    ctx.setToast('已删除', '撤销', 'undo', op.id)
    const startedSession = ctx.getSession()
    void ctx.enqueueEvent(op.eventId, () => runDelete(op, startedSession))
  }

  const finishUndo = (
    op: DeleteOp,
    restoreSnapshot: boolean,
    refresh: boolean,
  ): void => {
    op.hide = false
    if (restoreSnapshot) ctx.restoreDeleteSnapshot(op)
    const index = deleteOps.indexOf(op)
    if (index >= 0) deleteOps.splice(index, 1)
    ctx.clearToastForOp(op.id)
    ctx.setDataChanged()
    ctx.cleanupDeleteOps()
    ctx.emit()
    if (refresh) {
      void ctx.startBatch(ctx.activeRanges, {
        silent: true,
        includeCategories: false,
      })
    }
  }

  const runRestore = async (
    op: DeleteOp,
    startedSession: number,
  ): Promise<void> => {
    if (!active(startedSession)) return
    if (!deleteOps.includes(op)) return
    const scope = op.serverScope ?? op.requestedScope
    let body: RestoreRequest
    if (scope === 'all') {
      body = { scope: 'all' }
    } else if (scope === 'one') {
      body = { scope: 'one', occurrenceDate: op.occurrenceDate }
    } else {
      body = {
        scope: 'after',
        rrule: op.previousRrule ?? op.capturedRrule ?? '',
      }
    }
    const beforeSaveId = ctx.events.get(op.eventId)?.saveId
    try {
      const result = await deps.restoreEvent(op.eventId, body)
      if (!active(startedSession)) return
      if (!deleteOps.includes(op)) return
      const previousSaveId =
        result.previousSaveId ?? beforeSaveId ?? result.event.saveId
      const saveId = result.saveId ?? result.event.saveId
      ctx.replaceOwnSaveId(
        op.eventId,
        previousSaveId,
        saveId,
      )
      if (scope === 'one' && previousSaveId !== saveId) {
        ctx.saveIdTransitions.push({
          eventId: op.eventId,
          previousSaveId,
          saveId,
        })
      }
      finishUndo(op, true, true)
      if (active(startedSession)) {
        ctx.events.set(result.event.id, result.event)
        ctx.setDataChanged()
        ctx.emit()
      }
    } catch (error) {
      if (!active(startedSession)) return
      if (!deleteOps.includes(op)) return
      if (isUnauthorized(error) || isAborted(error)) return
      if (isRetryableSignal(error)) {
        const verified = await ctx.verifyRanges()
        if (!active(startedSession)) return
        if (!deleteOps.includes(op)) return
        if (
          verified.ok &&
          rawRestoreApplied(verified.events, verified.overrides, {
            eventId: op.eventId,
            occurrenceDate: op.occurrenceDate,
            scope,
            restoredRrule: op.previousRrule ?? op.capturedRrule,
            beforeRule: op.beforeRule,
          })
        ) {
          const latestSaveId = verified.events.get(op.eventId)?.saveId
          if (
            scope === 'one' &&
            beforeSaveId !== undefined &&
            latestSaveId !== undefined &&
            beforeSaveId !== latestSaveId
          ) {
            ctx.replaceOwnSaveId(op.eventId, beforeSaveId, latestSaveId)
            ctx.saveIdTransitions.push({
              eventId: op.eventId,
              previousSaveId: beforeSaveId,
              saveId: latestSaveId,
            })
          }
          finishUndo(op, false, false)
          return
        }
      }
      op.status = 'undoFailed'
      op.hide = true
      ctx.setToast('没撤销成，再试一次', '撤销', 'undo', op.id)
    }
  }

  const undoToast = (): void => {
    const toast = ctx.getToast()
    if (!toast || toast.action !== 'undo' || toast.opId === undefined) return
    const op = deleteOps.find((entry) => entry.id === toast.opId)
    if (!op) return
    op.undoRequested = true
    const startedSession = ctx.getSession()
    void ctx.enqueueEvent(op.eventId, async () => {
      if (!active(startedSession)) return
      if (op.status === 'undoing' || !deleteOps.includes(op)) return
      op.status = 'undoing'
      await runRestore(op, startedSession)
    })
  }

  return { deleteItem, undoToast }
}
