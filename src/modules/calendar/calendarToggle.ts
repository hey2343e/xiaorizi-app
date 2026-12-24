/// 勾完成的排队、乐观更新、409 重取重试和失败回退。
import { ApiError } from '../../lib/api.ts'
import { dateMonthSerial } from './calendarMath.ts'
import { computeMonthItems } from './calendarData.ts'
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
  const { events, eventOverrides, completionOverlay, toggles } = ctx
  const active = (startedSession: number): boolean =>
    ctx.isAuthActive() && ctx.getSession() === startedSession

  const latestCompleted = (item: CalendarItem): boolean | null => {
    const withoutKey = new Map(completionOverlay)
    withoutKey.delete(overlayKey(item.eventId, item.originalDate))
    const find = (serial: number): boolean | null => {
      const list = computeMonthItems({
        events,
        overrides: eventOverrides,
        categories: ctx.getCategories(),
        completionOverlay: withoutKey,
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

  const runToggle = async (
    state: ToggleState,
    startedSession: number,
  ): Promise<void> => {
    let conflictRetried = false
    while (true) {
      if (!active(startedSession) || toggles.get(state.key) !== state) return
      const want = state.wanted
      try {
        const result = await deps.setCompletion(
          state.eventId,
          state.occurrenceDate,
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
        if (
          error instanceof ApiError &&
          error.status === 409 &&
          !conflictRetried
        ) {
          conflictRetried = true
          const ok = await ctx.refresh()
          if (!active(startedSession)) return
          if (ok) {
            const latest = latestCompleted(state.item)
            if (latest === null || latest === state.wanted) {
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
