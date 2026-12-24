import { describe, expect, it } from 'vitest'
import { NetworkError } from '../../lib/api.ts'
import type {
  DeleteScope,
  EventDto,
  EventListResult,
  RestoreRequest,
} from './calendarApi.ts'
import {
  DEC,
  RANGE_DEC,
  createHarness,
  deferred,
  event,
  findItem,
  flush,
  weekly,
} from './calendarStoreTestUtils.ts'

describe('删除和撤销', () => {
  it('「这次和以后」隐藏该次及以后；撤销时带上原来的规则，完成记录也回来', async () => {
    const deleteDeferred = deferred<{
      scope: DeleteScope
      previousRrule?: string
    }>()
    const restoreDeferred = deferred<{ event: EventDto }>()
    const initial: EventListResult = {
      events: [weekly('s1', '2026-12-01')],
      overrides: [
        {
          id: 'o1',
          eventId: 's1',
          occurrenceDate: '2026-12-15',
          action: 'modify',
          patch: {},
          completedAt: '2026-12-15T01:00:00.000Z',
        },
      ],
    }
    const h = createHarness({
      listEvents: async () => initial,
      deleteEvent: () => deleteDeferred.promise,
      restoreEvent: () => restoreDeferred.promise,
    })
    h.store.setAuth('alice')
    h.store.setRanges(RANGE_DEC)
    await flush()
    const item = findItem(h.store, 's1', '2026-12-22')
    if (!item) return
    h.store.deleteItem(item, 'after')
    expect(findItem(h.store, 's1', '2026-12-22')).toBeUndefined()
    expect(findItem(h.store, 's1', '2026-12-29')).toBeUndefined()
    expect(findItem(h.store, 's1', '2026-12-15')?.completed).toBe(true)
    expect(h.store.getSnapshot().toast).toMatchObject({
      message: '已删除',
      actionLabel: '撤销',
      action: 'undo',
    })
    deleteDeferred.resolve({
      scope: 'after',
      previousRrule: 'FREQ=WEEKLY;BYDAY=TU;WKST=MO',
    })
    await flush()
    expect(h.calls.delete[0]).toEqual({
      eventId: 's1',
      scope: 'after',
      occurrenceDate: '2026-12-22',
    })
    h.store.undoToast()
    await flush()
    expect(h.calls.restore).toEqual([
      {
        eventId: 's1',
        body: { scope: 'after', rrule: 'FREQ=WEEKLY;BYDAY=TU;WKST=MO' },
      },
    ])
    restoreDeferred.resolve({ event: weekly('s1', '2026-12-01') })
    await flush()
    expect(findItem(h.store, 's1', '2026-12-22')).toBeDefined()
    expect(findItem(h.store, 's1', '2026-12-29')).toBeDefined()
    expect(findItem(h.store, 's1', '2026-12-15')?.completed).toBe(true)
  })

  it('只删这一次：别的都在，撤销只恢复这一次', async () => {
    const h = createHarness({
      listEvents: async () => ({
        events: [weekly('s1', '2026-12-01')],
        overrides: [],
      }),
      deleteEvent: async () => ({ scope: 'one' }),
      restoreEvent: async () => ({ event: weekly('s1', '2026-12-01') }),
    })
    h.store.setAuth('alice')
    h.store.setRanges(RANGE_DEC)
    await flush()
    const item = findItem(h.store, 's1', '2026-12-15')
    if (!item) return
    h.store.deleteItem(item, 'one')
    expect(findItem(h.store, 's1', '2026-12-15')).toBeUndefined()
    expect(findItem(h.store, 's1', '2026-12-08')).toBeDefined()
    expect(findItem(h.store, 's1', '2026-12-22')).toBeDefined()
    await flush()
    h.store.undoToast()
    await flush()
    expect(h.calls.restore[0]?.body).toEqual({
      scope: 'one',
      occurrenceDate: '2026-12-15',
    })
    expect(findItem(h.store, 's1', '2026-12-15')).toBeDefined()
  })

  it('非重复的直接按全部删，撤销按全部恢复', async () => {
    const restored: RestoreRequest[] = []
    const h = createHarness({
      listEvents: async () => ({
        events: [event({ id: 'e1', date: '2026-12-24' })],
        overrides: [],
      }),
      deleteEvent: async () => ({ scope: 'all' }),
      restoreEvent: async (_id, body) => {
        restored.push(body)
        return { event: event({ id: 'e1', date: '2026-12-24' }) }
      },
    })
    h.store.setAuth('alice')
    h.store.setRanges(RANGE_DEC)
    await flush()
    const item = findItem(h.store, 'e1', '2026-12-24')
    if (!item) return
    h.store.deleteItem(item, 'one')
    await flush()
    expect(h.calls.delete[0]?.scope).toBe('all')
    h.store.undoToast()
    await flush()
    expect(restored[0]).toEqual({ scope: 'all' })
  })

  it('删除没收到回应：重取真的没了就当作删好，撤销还能用', async () => {
    let deletedOnServer = false
    const h = createHarness({
      listEvents: async () => ({
        events: deletedOnServer
          ? []
          : [event({ id: 'e1', date: '2026-12-24' })],
        overrides: [],
      }),
      deleteEvent: async () => {
        deletedOnServer = true
        throw new NetworkError()
      },
      restoreEvent: async () => {
        deletedOnServer = false
        return { event: event({ id: 'e1', date: '2026-12-24' }) }
      },
    })
    h.store.setAuth('alice')
    h.store.setRanges(RANGE_DEC)
    await flush()
    const item = findItem(h.store, 'e1', '2026-12-24')
    if (!item) return
    h.store.deleteItem(item, 'all')
    expect(findItem(h.store, 'e1', '2026-12-24')).toBeUndefined()
    await flush()
    await flush()
    expect(findItem(h.store, 'e1', '2026-12-24')).toBeUndefined()
    expect(h.store.getSnapshot().toast).toMatchObject({
      message: '已删除',
      action: 'undo',
    })
    h.store.undoToast()
    await flush()
    expect(h.calls.restore[0]?.body).toEqual({ scope: 'all' })
    expect(findItem(h.store, 'e1', '2026-12-24')).toBeDefined()
  })

  it('删除没收到回应且重取还在：放回来并提示没删掉', async () => {
    const h = createHarness({
      listEvents: async () => ({
        events: [event({ id: 'e1', date: '2026-12-24' })],
        overrides: [],
      }),
      deleteEvent: async () => {
        throw new NetworkError()
      },
    })
    h.store.setAuth('alice')
    h.store.setRanges(RANGE_DEC)
    await flush()
    const item = findItem(h.store, 'e1', '2026-12-24')
    if (!item) return
    h.store.deleteItem(item, 'all')
    expect(findItem(h.store, 'e1', '2026-12-24')).toBeUndefined()
    await flush()
    await flush()
    expect(findItem(h.store, 'e1', '2026-12-24')).toBeDefined()
    expect(h.store.getSnapshot().toast).toMatchObject({
      message: '没删掉，已经放回来了',
      actionLabel: '知道了',
    })
  })

  it('撤销失败保留「撤销」可再点', async () => {
    let restoreCalls = 0
    const h = createHarness({
      listEvents: async () => ({
        events: [event({ id: 'e1', date: '2026-12-24' })],
        overrides: [],
      }),
      deleteEvent: async () => ({ scope: 'all' }),
      restoreEvent: async () => {
        restoreCalls += 1
        if (restoreCalls === 1) throw new NetworkError()
        return { event: event({ id: 'e1', date: '2026-12-24' }) }
      },
    })
    h.store.setAuth('alice')
    h.store.setRanges(RANGE_DEC)
    await flush()
    const item = findItem(h.store, 'e1', '2026-12-24')
    if (!item) return
    h.store.deleteItem(item, 'all')
    await flush()
    h.store.undoToast()
    await flush()
    expect(h.store.getSnapshot().toast).toMatchObject({
      message: '没撤销成，再试一次',
      actionLabel: '撤销',
      action: 'undo',
    })
    expect(findItem(h.store, 'e1', '2026-12-24')).toBeUndefined()
    h.store.undoToast()
    await flush()
    expect(h.calls.restore).toHaveLength(2)
    expect(findItem(h.store, 'e1', '2026-12-24')).toBeDefined()
  })

  it('连着删两条：第二条的撤销还在，撤销只恢复第二条', async () => {
    const all = [
      event({ id: 'first', date: '2026-12-24', title: '第一个' }),
      event({ id: 'second', date: '2026-12-24', title: '第二个' }),
    ]
    const deleted = new Set<string>()
    const h = createHarness({
      listEvents: async () => ({
        events: all.filter((item) => !deleted.has(item.id)),
        overrides: [],
      }),
      deleteEvent: async (id) => {
        deleted.add(id)
        return { scope: 'all' }
      },
      restoreEvent: async (id) => {
        deleted.delete(id)
        return {
          event: all.find((item) => item.id === id) ?? all[0]!,
        }
      },
    })
    h.store.setAuth('alice')
    h.store.setRanges(RANGE_DEC)
    await flush()
    const first = h.store
      .getMonthItems(DEC)
      .find((item) => item.eventId === 'first')
    const second = h.store
      .getMonthItems(DEC)
      .find((item) => item.eventId === 'second')
    if (!first || !second) return
    h.store.deleteItem(first, 'all')
    await flush()
    expect(h.store.getSnapshot().toast?.opId).toBe(1)
    h.store.deleteItem(second, 'all')
    expect(h.store.getSnapshot().toast?.opId).toBe(2)
    await flush()
    expect(findItem(h.store, 'first', '2026-12-24')).toBeUndefined()
    expect(findItem(h.store, 'second', '2026-12-24')).toBeUndefined()
    h.store.undoToast()
    await flush()
    expect(h.calls.restore).toHaveLength(1)
    expect(h.calls.restore[0]?.eventId).toBe('second')
    expect(findItem(h.store, 'second', '2026-12-24')).toBeDefined()
    expect(findItem(h.store, 'first', '2026-12-24')).toBeUndefined()
  })

  it('把接口返回的日程直接放进仓库', async () => {
    const h = createHarness()
    h.store.setAuth('alice')
    h.store.putEvent(event({ id: 'new', date: '2026-12-24', title: '新日程' }))
    expect(findItem(h.store, 'new', '2026-12-24')?.title).toBe('新日程')
    h.store.putServerData({
      events: [event({ id: 'batch', date: '2026-12-24', title: '批量' })],
      overrides: [],
    })
    expect(findItem(h.store, 'batch', '2026-12-24')?.title).toBe('批量')
  })
})
