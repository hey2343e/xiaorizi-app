/**
 * 改日程需要的仓库操作：查原始日程和单次改动、把保存结果合进本地数据、
 * 新增或刷新分类列表。和勾完成、删除一样挂在日历仓库上，不另起一套。
 */
import {
  planEventSeriesChange,
  type SeriesEvent,
  type SeriesOverride,
} from '../../../shared/logic/eventSeries.ts'
import type { CategoryDto, EventDto, EventOverrideDto } from './calendarApi.ts'
import { setOverride } from './calendarData.ts'
import type {
  CalendarStoreContext,
  CalendarStoreDeps,
  LoadEventResult,
  SavedMutationParams,
} from './calendarStoreTypes.ts'
import {
  cloneOverride,
  isAborted,
  isUnauthorized,
} from './calendarStoreTypes.ts'
import { classifySaveError } from './eventSave.ts'

function toSeriesEvent(event: EventDto): SeriesEvent {
  return {
    kind: event.kind,
    title: event.title,
    note: event.note,
    categoryId: event.categoryId,
    date: event.date,
    allDay: event.allDay,
    startTime: event.startTime,
    endTime: event.endTime,
    remindMinutes: event.remindMinutes,
    rule: event.rule,
    completedAt: event.completedAt,
  }
}

function toSeriesOverride(override: EventOverrideDto): SeriesOverride {
  return {
    occurrenceDate: override.occurrenceDate,
    action: override.action,
    patch: override.patch,
    completedAt: override.completedAt,
  }
}

function eventOverridesOf(
  ctx: CalendarStoreContext,
  eventId: string,
): EventOverrideDto[] {
  return [...ctx.eventOverrides.values()]
    .filter((override) => override.eventId === eventId)
    .map(cloneOverride)
}

function normalizeCategoryFor(
  ctx: CalendarStoreContext,
  value: string | null,
): string | null {
  const categories = ctx.getCategories()
  if (categories.length === 0) return value
  if (value !== null && categories.some((item) => item.id === value)) {
    return value
  }
  const fallback =
    categories.find((item) => item.isDefault) ?? categories[0]
  return fallback?.id ?? value
}

/** 把一次修改的结果合进本地事件和单次改动（保存和长按拖动共用）。 */
export function applySavedMutationTo(
  ctx: CalendarStoreContext,
  params: SavedMutationParams,
): void {
  if (!ctx.isAuthActive()) return
  const { result } = params
  const before = ctx.events.get(params.eventId)
  const writeResult = (): void => {
    ctx.events.set(result.event.id, result.event)
    if (result.newEvent) ctx.events.set(result.newEvent.id, result.newEvent)
    ctx.setDataChanged()
    ctx.emit()
  }
  if (!before) {
    writeResult()
    return
  }
  try {
    const oldOverrides = eventOverridesOf(ctx, params.eventId).map(
      toSeriesOverride,
    )
    const plan = planEventSeriesChange({
      event: toSeriesEvent(before),
      overrides: oldOverrides,
      scope: params.scope,
      occurrenceDate: params.occurrenceDate,
      input: params.input,
      normalizeCategory: (value) => normalizeCategoryFor(ctx, value),
    })
    const idByKey = new Map<string, string>()
    for (const override of ctx.eventOverrides.values()) {
      idByKey.set(
        `${override.eventId}|${override.occurrenceDate}`,
        override.id,
      )
    }
    const affected = new Set<string>([params.eventId])
    if (result.newEvent) affected.add(result.newEvent.id)
    for (const [id, override] of [...ctx.eventOverrides]) {
      if (affected.has(override.eventId)) ctx.eventOverrides.delete(id)
    }
    const addOverrides = (
      eventId: string,
      list: readonly SeriesOverride[] | undefined,
    ): void => {
      for (const override of list ?? []) {
        const key = `${eventId}|${override.occurrenceDate}`
        setOverride(ctx.eventOverrides, {
          id: idByKey.get(key) ?? `local:${key}`,
          eventId,
          occurrenceDate: override.occurrenceDate,
          action: override.action,
          patch: structuredClone(override.patch),
          completedAt: override.completedAt ?? null,
        })
      }
    }
    addOverrides(params.eventId, plan.overrides)
    ctx.events.set(result.event.id, result.event)
    if (result.newEvent) {
      ctx.events.set(result.newEvent.id, result.newEvent)
      addOverrides(result.newEvent.id, plan.newOverrides ?? [])
    }
    ctx.setDataChanged()
    ctx.emit()
  } catch {
    writeResult()
  }
}

export function createEditActions(
  ctx: CalendarStoreContext,
  deps: CalendarStoreDeps,
) {
  const active = (startedSession: number): boolean =>
    ctx.isAuthActive() && ctx.getSession() === startedSession

  const getEvent = (eventId: string): EventDto | undefined =>
    ctx.events.get(eventId)

  const getOverride = (
    eventId: string,
    occurrenceDate: string,
  ): EventOverrideDto | undefined => {
    for (const override of ctx.eventOverrides.values()) {
      if (
        override.eventId === eventId &&
        override.occurrenceDate === occurrenceDate
      ) {
        return override
      }
    }
    return undefined
  }

  const getEventOverrides = (eventId: string): EventOverrideDto[] =>
    eventOverridesOf(ctx, eventId)

  const applySavedMutation = (params: SavedMutationParams): void => {
    applySavedMutationTo(ctx, params)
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

  /** 打开「改日程」时排进这条日程的队伍，取回最新的一条和它的全部单次改动。 */
  const loadEventForEdit = (eventId: string): Promise<LoadEventResult> => {
    const startedSession = ctx.getSession()
    return ctx.enqueueEvent(eventId, async (): Promise<LoadEventResult> => {
      if (!active(startedSession)) return { kind: 'aborted' }
      let data
      try {
        data = await deps.getEvent(eventId)
      } catch (error) {
        if (!active(startedSession)) return { kind: 'aborted' }
        if (isUnauthorized(error) || isAborted(error)) {
          return { kind: 'aborted' }
        }
        if (classifySaveError(error) === 'deleted') {
          removeLocalEvent(eventId)
          return { kind: 'deleted' }
        }
        return { kind: 'network' }
      }
      if (!active(startedSession)) return { kind: 'aborted' }
      if (data.deleted) {
        removeLocalEvent(eventId)
        return { kind: 'deleted' }
      }
      ctx.applyServerEvent(data.event, data.overrides)
      ctx.emit()
      return {
        kind: 'ok',
        event: data.event,
        overrides: data.overrides,
      }
    })
  }

  const putCategory = (category: CategoryDto): void => {
    const current = [...ctx.getCategories()]
    const exists = current.some((item) => item.id === category.id)
    const next = exists
      ? current.map((item) => (item.id === category.id ? category : item))
      : [
          ...current.filter((item) => !item.isDefault),
          category,
          ...current.filter((item) => item.isDefault),
        ]
    ctx.replaceCategories(next)
    ctx.emit()
  }

  const refreshCategories = async (): Promise<void> => {
    if (!ctx.isAuthActive() || ctx.activeRanges.length === 0) return
    const startedSession = ctx.getSession()
    try {
      const { categories } = await deps.listCategories()
      if (!active(startedSession)) return
      ctx.replaceCategories(categories)
      ctx.emit()
    } catch {
      // 悄悄重取失败不打扰弹窗，保留刚才的列表。
    }
  }

  return {
    getEvent,
    getOverride,
    getEventOverrides,
    applySavedMutation,
    loadEventForEdit,
    putCategory,
    refreshCategories,
  }
}
