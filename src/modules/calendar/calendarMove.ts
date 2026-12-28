/**
 * 长按拖动改日期：先在界面上挪，再向服务器取最新的这一条，
 * 在最新的内容上只改日期存回去；重复的只改这一次，回应丢了用保存编号核对，
 * 存不上挪回原来那天；还能撤销最近一次。
 */
import { v7 as uuidv7 } from 'uuid'
import { parseDateParts } from '../../../shared/logic/dateTime.ts'
import type { EventInput } from '../../../shared/schemas/index.ts'
import type {
  DeleteScope,
  EventDto,
  EventOverrideDto,
} from './calendarApi.ts'
import type { MoveOverlay } from './calendarData.ts'
import type { CalendarItem } from './types.ts'
import type {
  CalendarStoreContext,
  CalendarStoreDeps,
} from './calendarStoreTypes.ts'
import { applySavedMutationTo } from './calendarEdit.ts'
import { buildUpdateRequest, classifySaveError } from './eventSave.ts'
import {
  findAttemptBySaveId,
  makeReplayAttempt,
  type ReplayAttempt,
} from './saveReplay.ts'

export interface MoveInputOk {
  kind: 'ok'
  visibleDate: string
  input: EventInput
}

export interface MoveInputCanceled {
  kind: 'canceled'
}

export type MoveInputResult = MoveInputOk | MoveInputCanceled

function hasPatch(
  patch: Record<string, unknown>,
  key: string,
): boolean {
  return (
    Object.prototype.hasOwnProperty.call(patch, key) &&
    patch[key] !== undefined
  )
}

/**
 * 用服务器最新的日程和它的单次改动，算出这一条现在显示的日期，
 * 以及「只改日期」要发出去的 EventInput（其余内容全部用最新的）。
 */
export function buildMoveInput(params: {
  event: EventDto
  overrides: readonly EventOverrideDto[]
  occurrenceDate: string
  to: string
}): MoveInputResult {
  const { event, occurrenceDate, to } = params
  const recurring = event.rule.type !== 'none'
  if (!recurring) {
    const input: EventInput = {
      kind: event.kind,
      title: event.title,
      note: event.note,
      date: to,
      allDay: event.allDay,
      startTime: event.startTime,
      endTime: event.endTime,
      categoryId: event.categoryId,
      remindMinutes: event.remindMinutes,
      repeat: structuredClone(event.repeat),
    }
    return { kind: 'ok', visibleDate: event.date, input }
  }
  const override = params.overrides.find(
    (item) =>
      item.eventId === event.id &&
      item.occurrenceDate === occurrenceDate,
  )
  if (override?.action === 'cancel') return { kind: 'canceled' }
  const patch =
    override?.action === 'modify'
      ? (override.patch as Record<string, unknown>)
      : {}
  const visibleDate =
    typeof patch.date === 'string' ? patch.date : occurrenceDate
  const kind = hasPatch(patch, 'kind')
    ? (patch.kind as EventInput['kind'])
    : event.kind
  const title = hasPatch(patch, 'title')
    ? (patch.title as string)
    : event.title
  const note = hasPatch(patch, 'note')
    ? (patch.note as string)
    : event.note
  const categoryId = hasPatch(patch, 'categoryId')
    ? (patch.categoryId as string | null | undefined) ?? null
    : event.categoryId
  const allDay = hasPatch(patch, 'allDay')
    ? Boolean(patch.allDay)
    : event.allDay
  const startTime = hasPatch(patch, 'startTime')
    ? ((patch.startTime as string | null | undefined) ?? null)
    : event.startTime
  const endTime = hasPatch(patch, 'endTime')
    ? ((patch.endTime as string | null | undefined) ?? null)
    : event.endTime
  const remindMinutes = hasPatch(patch, 'remindMinutes')
    ? ((patch.remindMinutes as number | null | undefined) ?? null)
    : event.remindMinutes
  return {
    kind: 'ok',
    visibleDate,
    input: {
      kind,
      title,
      note,
      date: to,
      allDay,
      startTime,
      endTime,
      categoryId,
      remindMinutes,
      repeat: structuredClone(event.repeat),
    },
  }
}

export function monthDayLabel(date: string): string {
  const parts = parseDateParts(date)
  return parts ? `${parts.month}月${parts.day}日` : date
}

interface MoveOp {
  id: number
  eventId: string
  occurrenceDate: string
  from: string
  to: string
  recurring: boolean
  status: 'saving' | 'saved' | 'failed' | 'undoing' | 'undone' | 'undoFailed'
  undoRequested: boolean
  isUndo: boolean
  sourceId?: number
}

type FetchOutcome =
  | { kind: 'ok'; event: EventDto; overrides: EventOverrideDto[] }
  | { kind: 'deleted' }
  | { kind: 'failed' }
  | { kind: 'aborted' }

export function createMoveActions(
  ctx: CalendarStoreContext,
  deps: CalendarStoreDeps,
) {
  const ops = new Map<number, MoveOp>()
  const active = (startedSession: number): boolean =>
    ctx.isAuthActive() && ctx.getSession() === startedSession

  const addOverlay = (op: MoveOp): void => {
    const overlay: MoveOverlay = {
      eventId: op.eventId,
      occurrenceDate: op.occurrenceDate,
      from: op.from,
      to: op.to,
      recurring: op.recurring,
    }
    ctx.moveOverlays.set(op.id, overlay)
    ctx.setDataChanged()
    ctx.emit()
  }

  const removeOverlay = (id: number): void => {
    if (!ctx.moveOverlays.delete(id)) return
    ctx.setDataChanged()
    ctx.emit()
  }

  const removeLocalEvent = (eventId: string): void => {
    let changed = ctx.events.delete(eventId)
    for (const [id, override] of [...ctx.eventOverrides]) {
      if (override.eventId === eventId) {
        ctx.eventOverrides.delete(id)
        changed = true
      }
    }
    if (changed) {
      ctx.setDataChanged()
      ctx.emit()
    }
  }

  /** 同一个操作的失败提示顶掉它自己的撤销；别的操作的撤销由仓库留着，等收起来再提示。 */
  const showToastFor = (
    requestId: number,
    message: string,
    actionLabel: string,
    action: 'none' | 'undo',
    opId?: number,
  ): void => {
    ctx.setToast(message, actionLabel, action, opId ?? requestId)
  }

  const fetchLatest = async (
    eventId: string,
    startedSession: number,
  ): Promise<FetchOutcome> => {
    try {
      const data = await deps.getEvent(eventId)
      if (!active(startedSession)) return { kind: 'aborted' }
      if (data.deleted) return { kind: 'deleted' }
      return {
        kind: 'ok',
        event: data.event,
        overrides: data.overrides,
      }
    } catch (error) {
      if (!active(startedSession)) return { kind: 'aborted' }
      const kind = classifySaveError(error)
      if (kind === 'deleted') return { kind: 'deleted' }
      if (kind === 'aborted') return { kind: 'aborted' }
      return { kind: 'failed' }
    }
  }

  const runMoveTask = async (
    op: MoveOp,
    startedSession: number,
  ): Promise<void> => {
    const toastOwner = op.sourceId ?? op.id
    const failMessage = op.isUndo
      ? '没存上'
      : '没存上，已经改回来了'

    const stop = (
      status: 'failed' | 'undoFailed',
      toast?:
        | { message: string; removeEvent: boolean; latest?: FetchOutcome }
        | null,
    ): void => {
      op.status = status
      if (toast?.removeEvent) {
        removeLocalEvent(op.eventId)
      } else if (
        toast?.latest &&
        toast.latest.kind === 'ok'
      ) {
        ctx.applyServerEvent(toast.latest.event, toast.latest.overrides)
      }
      removeOverlay(op.id)
      if (!active(startedSession) || !toast) return
      showToastFor(toastOwner, toast.message, '知道了', 'none')
    }

    const first = await fetchLatest(op.eventId, startedSession)
    if (first.kind === 'aborted') {
      removeOverlay(op.id)
      op.status = op.isUndo ? 'undoFailed' : 'failed'
      return
    }
    if (first.kind === 'deleted') {
      stop(op.isUndo ? 'undoFailed' : 'failed', {
        message: '这条已经删掉了',
        removeEvent: true,
      })
      return
    }
    if (first.kind === 'failed') {
      stop(op.isUndo ? 'undoFailed' : 'failed', {
        message: failMessage,
        removeEvent: false,
      })
      return
    }

    let latest: { event: EventDto; overrides: EventOverrideDto[] } = {
      event: first.event,
      overrides: first.overrides,
    }
    const attempts: ReplayAttempt[] = []
    let rounds = 0

    while (true) {
      const rebuilt = buildMoveInput({
        event: latest.event,
        overrides: latest.overrides,
        occurrenceDate: op.occurrenceDate,
        to: op.to,
      })
      if (rebuilt.kind === 'canceled') {
        stop(op.isUndo ? 'undoFailed' : 'failed', {
          message: '这条已经删掉了',
          removeEvent: false,
          latest: { kind: 'ok', event: latest.event, overrides: latest.overrides },
        })
        return
      }
      if (rebuilt.visibleDate !== op.from) {
        stop(op.isUndo ? 'undoFailed' : 'failed', {
          message: failMessage,
          removeEvent: false,
          latest: { kind: 'ok', event: latest.event, overrides: latest.overrides },
        })
        return
      }

      // 先把服务器最新的内容合进本地（界面上的临时挪动还在最上面）。
      ctx.applyServerEvent(latest.event, latest.overrides)
      const scope: DeleteScope =
        latest.event.rule.type === 'none' ? 'all' : 'one'
      const requestOccurrenceDate =
        scope === 'all' ? latest.event.date : op.occurrenceDate
      const saveId = uuidv7()
      const attempt = makeReplayAttempt({
        kind: 'update',
        saveId,
        eventId: op.eventId,
        occurrenceDate: requestOccurrenceDate,
        scope,
        selectedScope: scope,
        baseSaveId: latest.event.saveId,
        input: rebuilt.input,
        formRepeat: rebuilt.input.repeat,
        beforeEvent: latest.event,
        beforeOverrides: latest.overrides,
      })
      attempts.push(attempt)

      try {
        const result = await deps.updateEvent(
          op.eventId,
          buildUpdateRequest({
            scope,
            occurrenceDate: requestOccurrenceDate,
            baseSaveId: latest.event.saveId,
            saveId,
            input: rebuilt.input,
          }),
        )
        if (!active(startedSession)) {
          removeOverlay(op.id)
          return
        }
        applySavedMutationTo(ctx, {
          eventId: op.eventId,
          occurrenceDate: requestOccurrenceDate,
          scope,
          input: rebuilt.input,
          result,
        })
        if (op.isUndo && op.sourceId !== undefined) {
          ctx.clearToastForOp(op.sourceId)
        }
        removeOverlay(op.id)
        op.status = op.isUndo ? 'undone' : 'saved'
        return
      } catch (error) {
        if (!active(startedSession)) {
          removeOverlay(op.id)
          return
        }
        const kind = classifySaveError(error)
        if (kind === 'aborted') {
          removeOverlay(op.id)
          op.status = op.isUndo ? 'undoFailed' : 'failed'
          return
        }
        if (kind === 'deleted') {
          stop(op.isUndo ? 'undoFailed' : 'failed', {
            message: '这条已经删掉了',
            removeEvent: true,
          })
          return
        }
        if (kind === 'stale') {
          if (rounds >= 2) {
            stop(op.isUndo ? 'undoFailed' : 'failed', {
              message: failMessage,
              removeEvent: false,
            })
            return
          }
          rounds += 1
          const again = await fetchLatest(op.eventId, startedSession)
          if (again.kind === 'aborted') {
            removeOverlay(op.id)
            op.status = op.isUndo ? 'undoFailed' : 'failed'
            return
          }
          if (again.kind === 'deleted') {
            stop(op.isUndo ? 'undoFailed' : 'failed', {
              message: '这条已经删掉了',
              removeEvent: true,
            })
            return
          }
          if (again.kind === 'failed') {
            stop(op.isUndo ? 'undoFailed' : 'failed', {
              message: failMessage,
              removeEvent: false,
            })
            return
          }
          latest = { event: again.event, overrides: again.overrides }
          continue
        }
        if (kind === 'network') {
          // 回应丢了：用这次发出去的保存编号核对服务器上的那一条。
          // 核对连不上时隔 1 秒、3 秒再核对两次，期间留在新日子；不重发挪动。
          const verifyOnce = async (): Promise<
            'saved' | 'notSaved' | 'deleted' | 'checkFailed' | 'aborted'
          > => {
            try {
              const data = await deps.getEvent(op.eventId)
              if (!active(startedSession)) return 'aborted'
              if (data.deleted) return 'deleted'
              if (findAttemptBySaveId(attempts, data.event.saveId)) {
                ctx.applyServerEvent(data.event, data.overrides)
                return 'saved'
              }
              ctx.applyServerEvent(data.event, data.overrides)
              return 'notSaved'
            } catch (verifyError) {
              if (!active(startedSession)) return 'aborted'
              const verifyKind = classifySaveError(verifyError)
              if (verifyKind === 'deleted') return 'deleted'
              if (verifyKind === 'aborted') return 'aborted'
              return 'checkFailed'
            }
          }
          const waitRetry = (ms: number): Promise<boolean> =>
            new Promise((resolve) => {
              if (!active(startedSession)) {
                resolve(false)
                return
              }
              let done = false
              let timer: ReturnType<typeof setTimeout> | null = null
              const finish = (ok: boolean): void => {
                if (done) return
                done = true
                if (timer !== null) clearTimeout(timer)
                stopListening()
                resolve(ok)
              }
              const stopListening = ctx.onSessionEnd(() => finish(false))
              timer = setTimeout(() => finish(active(startedSession)), ms)
            })

          let verified = await verifyOnce()
          for (const delay of [1000, 3000] as const) {
            if (verified !== 'checkFailed') break
            if (!(await waitRetry(delay))) {
              removeOverlay(op.id)
              op.status = op.isUndo ? 'undoFailed' : 'failed'
              return
            }
            verified = await verifyOnce()
          }
          if (verified === 'saved') {
            if (op.isUndo && op.sourceId !== undefined) {
              ctx.clearToastForOp(op.sourceId)
            }
            removeOverlay(op.id)
            op.status = op.isUndo ? 'undone' : 'saved'
            return
          }
          if (verified === 'aborted') {
            removeOverlay(op.id)
            op.status = op.isUndo ? 'undoFailed' : 'failed'
            return
          }
          if (verified === 'deleted') {
            stop(op.isUndo ? 'undoFailed' : 'failed', {
              message: '这条已经删掉了',
              removeEvent: true,
            })
            return
          }
          if (verified === 'notSaved') {
            stop(op.isUndo ? 'undoFailed' : 'failed', {
              message: failMessage,
              removeEvent: false,
            })
            return
          }
          stop(op.isUndo ? 'undoFailed' : 'failed', {
            message: '网断了，不知道挪过去没有',
            removeEvent: false,
          })
          return
        }
        stop(op.isUndo ? 'undoFailed' : 'failed', {
          message: failMessage,
          removeEvent: false,
        })
        return
      }
    }
  }

  const cleanupOldOps = (): void => {
    const current = ctx.getToast()
    for (const [id, op] of [...ops]) {
      if (id === current?.opId) continue
      if (
        op.status === 'saving' ||
        op.status === 'undoing' ||
        op.undoRequested
      ) {
        continue
      }
      ops.delete(id)
    }
  }

  const moveItem = (item: CalendarItem, to: string): boolean => {
    if (!ctx.isAuthActive()) return false
    if (!item || item.date === to) return false
    if (!ctx.events.has(item.eventId)) return false
    cleanupOldOps()
    const op: MoveOp = {
      id: ctx.nextOpId(),
      eventId: item.eventId,
      occurrenceDate: item.originalDate,
      from: item.date,
      to,
      recurring: item.recurring,
      status: 'saving',
      undoRequested: false,
      isUndo: false,
    }
    ops.set(op.id, op)
    addOverlay(op)
    ctx.setToast(`已挪到 ${monthDayLabel(to)}`, '撤销', 'undo', op.id)
    const startedSession = ctx.getSession()
    void ctx.enqueueEvent(item.eventId, () =>
      runMoveTask(op, startedSession),
    )
    return true
  }

  const undoToast = (): void => {
    const toast = ctx.getToast()
    if (!toast || toast.action !== 'undo' || toast.opId === undefined) return
    const op = ops.get(toast.opId)
    if (!op || op.isUndo || op.undoRequested) return
    op.undoRequested = true
    ctx.beginUndo(op.id)
    const startedSession = ctx.getSession()
    void ctx.enqueueEvent(op.eventId, async () => {
      try {
        if (!active(startedSession)) return
        // 拖动还在存：排在它后面，等存完再撤；没存上就什么都不做。
        if (op.status !== 'saved') return
        const undoOp: MoveOp = {
          id: ctx.nextOpId(),
          eventId: op.eventId,
          occurrenceDate: op.occurrenceDate,
          from: op.to,
          to: op.from,
          recurring: op.recurring,
          status: 'undoing',
          undoRequested: false,
          isUndo: true,
          sourceId: op.id,
        }
        ops.set(undoOp.id, undoOp)
        addOverlay(undoOp)
        await runMoveTask(undoOp, startedSession)
      } finally {
        ctx.endUndo(op.id)
      }
    })
  }

  const hasOp = (opId: number): boolean => ops.has(opId)

  return { moveItem, undoToast, hasOp }
}
