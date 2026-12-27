import { describe, expect, it } from 'vitest'
import { ApiError, NetworkError } from '../../lib/api.ts'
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
    let deleted = false
    const h = createHarness({
      listEvents: async () => ({
        events: deleted ? [] : [event({ id: 'e1', date: '2026-12-24' })],
        overrides: [],
      }),
      deleteEvent: async () => {
        deleted = true
        return { scope: 'all' }
      },
      restoreEvent: async () => {
        restoreCalls += 1
        if (restoreCalls === 1) throw new NetworkError()
        deleted = false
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


describe('删除和撤销没收到回应、404、409，以及换月时核对', () => {
  for (const status of [404, 409]) {
    it(`删除时服务器说 ${status}：重取真的没了就当删好，不说没删掉`, async () => {
      let gone = false
      const h = createHarness({
        listEvents: async () => ({
          events: gone ? [] : [event({ id: 'e1', date: '2026-12-24' })],
          overrides: [],
        }),
        deleteEvent: async () => {
          gone = true
          throw new ApiError(status, 'INVALID_INPUT', '这条安排已经变了')
        },
      })
      h.store.setAuth('alice')
      h.store.setRanges(RANGE_DEC)
      await flush()
      const item = findItem(h.store, 'e1', '2026-12-24')
      if (!item) throw new Error('缺少测试日程')
      h.store.deleteItem(item, 'all')
      await flush()
      await flush()
      expect(findItem(h.store, 'e1', '2026-12-24')).toBeUndefined()
      expect(h.store.getSnapshot().toast).toMatchObject({
        message: '已删除',
        actionLabel: '撤销',
        action: 'undo',
      })
    })
  }

  it('删除核对成功后取消隐藏：之后服务器又有了就显示出来', async () => {
    let serverHas = true
    const h = createHarness({
      listEvents: async () => ({
        events: serverHas ? [event({ id: 'e1', date: '2026-12-24' })] : [],
        overrides: [],
      }),
      deleteEvent: async () => {
        serverHas = false
        throw new NetworkError()
      },
    })
    h.store.setAuth('alice')
    h.store.setRanges(RANGE_DEC)
    await flush()
    const item = findItem(h.store, 'e1', '2026-12-24')
    if (!item) throw new Error('缺少测试日程')
    h.store.deleteItem(item, 'all')
    await flush()
    await flush()
    expect(findItem(h.store, 'e1', '2026-12-24')).toBeUndefined()
    serverHas = true
    await h.store.refresh()
    await flush()
    expect(findItem(h.store, 'e1', '2026-12-24')).toBeDefined()
  })

  it('删除核对时换了月：核对照样完成，不当成没删掉', async () => {
    let gone = false
    const verify = deferred<EventListResult>()
    let listCalls = 0
    const h = createHarness({
      listEvents: () => {
        listCalls += 1
        if (listCalls === 1) {
          return Promise.resolve({
            events: [event({ id: 'e1', date: '2026-12-24' })],
            overrides: [],
          })
        }
        if (listCalls === 2) return verify.promise
        return Promise.resolve({ events: [], overrides: [] })
      },
      deleteEvent: async () => {
        gone = true
        throw new NetworkError()
      },
    })
    h.store.setAuth('alice')
    h.store.setRanges(RANGE_DEC)
    await flush()
    const item = findItem(h.store, 'e1', '2026-12-24')
    if (!item) throw new Error('缺少测试日程')
    h.store.deleteItem(item, 'all')
    await flush()
    h.store.setRanges([{ from: '2027-01-01', to: '2027-02-28' }])
    await flush()
    verify.resolve({ events: [], overrides: [] })
    await flush()
    await flush()
    expect(gone).toBe(true)
    expect(h.store.getSnapshot().toast).toMatchObject({
      message: '已删除',
      action: 'undo',
    })
  })

  type UndoScope = 'one' | 'after' | 'all' | 'single'

  function createUndoHarness(
    scope: UndoScope,
    options: {
      restoreError?: () => unknown | null
      failVerify?: () => boolean
    } = {},
  ) {
    const originalRule = 'FREQ=WEEKLY;BYDAY=TU;WKST=MO'
    const shorterRule = 'FREQ=WEEKLY;BYDAY=TU;COUNT=3;WKST=MO'
    const targetDate = '2026-12-22'
    const state = {
      hidden: false,
      cancelled: new Set<string>(),
      rule: originalRule,
      failVerify: false,
    }
    const single = event({ id: 'e1', date: '2026-12-24' })
    const series = weekly('s1', '2026-12-01')
    const eventId = scope === 'single' ? 'e1' : 's1'
    const listEvents = async (): Promise<EventListResult> => {
      if (options.failVerify?.() || state.failVerify) {
        throw new NetworkError()
      }
      if (scope === 'all' || scope === 'single') {
        if (state.hidden) return { events: [], overrides: [] }
        return {
          events: [
            scope === 'single'
              ? single
              : { ...series, rule: { type: 'rrule' as const, rrule: state.rule } },
          ],
          overrides: [],
        }
      }
      return {
        events: [
          {
            ...series,
            rule:
              scope === 'after'
                ? { type: 'rrule' as const, rrule: state.rule }
                : series.rule,
          },
        ],
        overrides: [...state.cancelled].map((date, index) => ({
          id: `cancel-${index}`,
          eventId,
          occurrenceDate: date,
          action: 'cancel' as const,
          patch: {},
          completedAt: null,
        })),
      }
    }
    const deleteEvent = async (
      _id: string,
      requested: DeleteScope,
      occurrenceDate?: string,
    ): Promise<{ scope: DeleteScope; previousRrule?: string }> => {
      if (scope === 'one') {
        state.cancelled.add(occurrenceDate ?? targetDate)
        return { scope: 'one' }
      }
      if (scope === 'after') {
        state.rule = shorterRule
        return { scope: 'after', previousRrule: originalRule }
      }
      state.hidden = true
      return { scope: requested }
    }
    const restoreEvent = async (
      _id: string,
      body: RestoreRequest,
    ): Promise<{ event: EventDto }> => {
      if (scope === 'one') {
        state.cancelled.delete(body.occurrenceDate ?? targetDate)
      } else if (scope === 'after') {
        state.rule = body.rrule ?? originalRule
      } else {
        state.hidden = false
      }
      const error = options.restoreError?.() ?? null
      if (error !== null) throw error
      return { event: scope === 'single' ? single : series }
    }
    const h = createHarness({
      listEvents,
      deleteEvent,
      restoreEvent,
    })
    const clickedDate = scope === 'single' ? '2026-12-24' : targetDate
    return { h, state, eventId, clickedDate }
  }

  for (const scope of ['one', 'after', 'all', 'single'] as const) {
    it(`撤销没收到回应（${scope}）：重取看到回来就当撤销成功`, async () => {
      const { h, clickedDate } = createUndoHarness(scope, {
        restoreError: () => new NetworkError(),
      })
      h.store.setAuth('alice')
      h.store.setRanges(RANGE_DEC)
      await flush()
      const item = findItem(h.store, scope === 'single' ? 'e1' : 's1', clickedDate)
      if (!item) throw new Error('缺少测试日程')
      h.store.deleteItem(item, scope === 'one' || scope === 'after' ? scope : 'all')
      await flush()
      expect(findItem(h.store, scope === 'single' ? 'e1' : 's1', clickedDate)).toBeUndefined()
      h.store.undoToast()
      await flush()
      await flush()
      expect(
        findItem(h.store, scope === 'single' ? 'e1' : 's1', clickedDate),
      ).toBeDefined()
      expect(h.store.getSnapshot().toast?.message).not.toBe('没撤销成，再试一次')
    })

    it(`撤销没收到回应且核对也失败（${scope}）：提示消失后重取以服务器为准`, async () => {
      const { h, state, clickedDate } = createUndoHarness(scope, {
        restoreError: () => new NetworkError(),
      })
      h.store.setAuth('alice')
      h.store.setRanges(RANGE_DEC)
      await flush()
      const eventId = scope === 'single' ? 'e1' : 's1'
      const item = findItem(h.store, eventId, clickedDate)
      if (!item) throw new Error('缺少测试日程')
      h.store.deleteItem(item, scope === 'one' || scope === 'after' ? scope : 'all')
      await flush()
      await flush()
      state.failVerify = true
      h.store.undoToast()
      await flush()
      await flush()
      expect(findItem(h.store, eventId, clickedDate)).toBeUndefined()
      h.store.dismissToast()
      state.failVerify = false
      await h.store.refresh()
      await flush()
      expect(findItem(h.store, eventId, clickedDate)).toBeDefined()
    })

    it(`撤销回应丢了再点得到 404/409（${scope}）：重取看到回来就当撤销成功`, async () => {
      let restoreAttempts = 0
      const { h, state, clickedDate } = createUndoHarness(scope, {
        restoreError: () => {
          restoreAttempts += 1
          if (restoreAttempts === 1) return new NetworkError()
          return new ApiError(
            scope === 'one' || scope === 'single' ? 404 : 409,
            'NOT_FOUND',
            '已经改过了',
          )
        },
      })
      h.store.setAuth('alice')
      h.store.setRanges(RANGE_DEC)
      await flush()
      const eventId = scope === 'single' ? 'e1' : 's1'
      const item = findItem(h.store, eventId, clickedDate)
      if (!item) throw new Error('缺少测试日程')
      h.store.deleteItem(item, scope === 'one' || scope === 'after' ? scope : 'all')
      await flush()
      await flush()
      state.failVerify = true
      h.store.undoToast()
      await flush()
      await flush()
      expect(h.store.getSnapshot().toast).toMatchObject({
        message: '没撤销成，再试一次',
        action: 'undo',
      })
      state.failVerify = false
      h.store.undoToast()
      await flush()
      await flush()
      expect(findItem(h.store, eventId, clickedDate)).toBeDefined()
      expect(h.store.getSnapshot().toast?.message).not.toBe('没撤销成，再试一次')
    })
  }

  it('撤销核对时换了月：核对不被顶掉，服务器已经回来就当撤销成功', async () => {
    let hidden = false
    const verify = deferred<EventListResult>()
    let listCalls = 0
    const h = createHarness({
      listEvents: () => {
        listCalls += 1
        if (listCalls === 1) {
          return Promise.resolve({
            events: [event({ id: 'e1', date: '2026-12-24' })],
            overrides: [],
          })
        }
        if (listCalls === 2) {
          return Promise.resolve({ events: [], overrides: [] })
        }
        if (listCalls === 3) return verify.promise
        return Promise.resolve({
          events: hidden
            ? []
            : [event({ id: 'e1', date: '2026-12-24' })],
          overrides: [],
        })
      },
      deleteEvent: async () => {
        hidden = true
        return { scope: 'all' }
      },
      restoreEvent: async () => {
        hidden = false
        throw new NetworkError()
      },
    })
    h.store.setAuth('alice')
    h.store.setRanges(RANGE_DEC)
    await flush()
    const item = findItem(h.store, 'e1', '2026-12-24')
    if (!item) throw new Error('缺少测试日程')
    h.store.deleteItem(item, 'all')
    await flush()
    await flush()
    h.store.undoToast()
    await flush()
    h.store.setRanges([{ from: '2027-01-01', to: '2027-02-28' }])
    await flush()
    verify.resolve({
      events: [event({ id: 'e1', date: '2026-12-24' })],
      overrides: [],
    })
    await flush()
    await flush()
    expect(findItem(h.store, 'e1', '2026-12-24')).toBeDefined()
    expect(h.store.getSnapshot().toast?.message).not.toBe('没撤销成，再试一次')
  })
})
