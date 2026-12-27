/// 勾完成的排队、乐观更新、409 重取重试和失败回退。
import { ApiError, NetworkError } from '../../lib/api.ts'
import { dateMonthSerial } from './calendarMath.ts'
import { computeMonthItems } from './calendarData.ts'
import type { EventDto, EventOverrideDto } from './calendarApi.ts'
import type { CalendarItem } from './types.ts'
import type { ToggleState } from './calendarStoreTypes.ts'
import {
  isAborted,
  isUnauthorized,
  overlayKey,
  type CalendarStoreContext,
} from './calendarStoreTypes.ts'
import type { CalendarStoreDeps } from './calendarStoreTypes.ts'

interface ToggleActions {
  toggleItem: (item: CalendarItem) => void
}

export function createToggleActions(
  ctx: CalendarStoreContext,
  deps: CalendarStoreDeps,
): ToggleActions {
  const { completionOverlay, toggles } = ctx
  const active = (startedSession: number): boolean =>
    ctx.isAuthActive() && ctx.getSession() === startedSession

  const latestCompletedIn = (
    sourceEvents: ReadonlyMap<string, EventDto>,
    sourceOverrides: ReadonlyMap<string, EventOverrideDto>,
    item: CalendarItem,
  ): boolean | null => {
    const emptyOverlay = new Map<string, boolean>()
    const find = (serial: number): boolean | null => {
      const list = computeMonthItems({
        events: sourceEvents,
        overrides: sourceOverrides,
        categories: ctx.getCategories(),
        completionOverlay: emptyOverlay,
        deletes: [],
        serial,
      })
      const found = list.find(
        (entry) =>
          entry.eventId === item.eventId &&
          entry.originalDate === item.originalDate,
      )
      return found ? found.completed : null
    }
    const byDate = find(dateMonthSerial(item.date))
    if (byDate !== null) return byDate
    return find(dateMonthSerial(item.originalDate))
  }

  const finishToggle = (state: ToggleState): void => {
    if (toggles.get(state.key) === state) toggles.delete(state.key)
    completionOverlay.delete(state.key)
    ctx.setDataChanged()
    ctx.emit()
  }

  const rollbackToggle = (state: ToggleState): void => {
    if (toggles.get(state.key) === state) toggles.delete(state.key)
    completionOverlay.delete(state.key)
    ctx.setDataChanged()
    ctx.setToast('没存上，已经改回来了', '知道了', 'none')
  }

  /** 不重复的日程日期会被拖动改掉，轮到发的时候用仓库里最新的那一天。 */
  const occurrenceDateFor = (state: ToggleState): string => {
    if (state.item.recurring) return state.occurrenceDate
    return ctx.events.get(state.eventId)?.date ?? state.occurrenceDate
  }

  const runToggle = async (
    state: ToggleState,
    startedSession: number,
  ): Promise<void> => {
    let conflictRetried = false
    let networkRetried = false
    while (true) {
      if (!active(startedSession) || toggles.get(state.key) !== state) return
      const want = state.wanted
      try {
        const result = await deps.setCompletion(
          state.eventId,
          occurrenceDateFor(state),
          want,
        )
        if (!active(startedSession)) return
        ctx.applyLocalCompletion(state.item, want, result.event)
        state.confirmed = want
        if (state.wanted !== want) {
          ctx.emit()
          continue
        }
        finishToggle(state)
        return
      } catch (error) {
        if (!active(startedSession)) return
        if (isUnauthorized(error) || isAborted(error)) return
        const conflict = error instanceof ApiError && error.status === 409
        const network = error instanceof NetworkError
        if (
          (conflict && !conflictRetried) ||
          (network && !networkRetried)
        ) {
          if (conflict) conflictRetried = true
          else networkRetried = true
          const verified = await ctx.verifyRanges()
          if (!active(startedSession)) return
          if (verified.ok) {
            const latest = latestCompletedIn(
              verified.events,
              verified.overrides,
              state.item,
            )
            if (latest === state.wanted) {
              state.confirmed = state.wanted
              finishToggle(state)
              return
            }
          }
          continue
        }
        rollbackToggle(state)
        return
      }
    }
  }

  const toggleItem = (item: CalendarItem): void => {
    if (!ctx.isAuthActive()) return
    const key = overlayKey(item.eventId, item.originalDate)
    const existing = toggles.get(key)
    const current = existing ? existing.wanted : item.completed
    const wanted = !current
    if (existing) {
      existing.wanted = wanted
      completionOverlay.set(key, wanted)
      ctx.setDataChanged()
      ctx.emit()
      return
    }
    const state: ToggleState = {
      key,
      eventId: item.eventId,
      occurrenceDate: item.originalDate,
      item,
      wanted,
      confirmed: item.completed,
    }
    toggles.set(key, state)
    completionOverlay.set(key, wanted)
    ctx.setDataChanged()
    ctx.emit()
    const startedSession = ctx.getSession()
    void ctx.enqueueEvent(item.eventId, () => runToggle(state, startedSession))
  }

  return { toggleItem }
}
