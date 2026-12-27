import { describe, expect, it } from 'vitest'
import { ApiError, NetworkError } from '../../lib/api.ts'
import type { EventDto, EventListResult, EventOverrideDto } from './calendarApi.ts'
import {
  CATEGORIES,
  DEC,
  JAN,
  RANGE_DEC,
  createHarness,
  deferred,
  event,
  findItem,
  flush,
  weekly,
} from './calendarStoreTestUtils.ts'

describe('取数的范围和缓存', () => {
  it('相同范围按内容去重；不同段各取一次；只展开要看的月份，颜色按分类或「其他」', async () => {
    const h = createHarness({
      listEvents: async () => ({
        events: [
          event({ id: 'dec', date: '2026-12-24', categoryId: 'study' }),
          event({ id: 'jan', date: '2027-01-05', categoryId: 'deleted' }),
        ],
        overrides: [],
      }),
    })
    h.store.setAuth('alice')
    h.store.setRanges(RANGE_DEC)
    await flush()
    expect(h.calls.list).toEqual([{ from: '2026-11-01', to: '2027-01-31' }])
    h.store.setRanges([{ from: '2026-11-01', to: '2027-01-31' }])
    await flush()
    expect(h.calls.list).toHaveLength(1)
    h.store.setRanges([
      { from: '2026-11-01', to: '2027-01-31' },
      { from: '2028-01-01', to: '2028-01-31' },
    ])
    await flush()
    expect(h.calls.list).toHaveLength(3)
    const dec = h.store.getMonthItems(DEC)
    const jan = h.store.getMonthItems(JAN)
    expect(dec.map((item) => item.eventId)).toEqual(['dec'])
    expect(dec[0]?.color).toBe('blue')
    expect(jan.map((item) => item.eventId)).toEqual(['jan'])
    expect(jan[0]?.color).toBe('amber')
    expect(h.store.getMonthItems(DEC)).toBe(dec)
  })

  it('重取后去掉范围内已经没有的日程，单次改动挪进来的也出现', async () => {
    let response: EventListResult = {
      events: [
        event({ id: 'gone', date: '2026-12-05' }),
        event({ id: 'stay', date: '2026-12-06' }),
        weekly('series', '2026-12-01'),
      ],
      overrides: [],
    }
    const h = createHarness({ listEvents: async () => response })
    h.store.setAuth('alice')
    h.store.setRanges(RANGE_DEC)
    await flush()
    expect(findItem(h.store, 'gone', '2026-12-05')).toBeDefined()
    const decBefore = h.store.getMonthItems(DEC)
    const moved: EventOverrideDto = {
      id: 'o1',
      eventId: 'series',
      occurrenceDate: '2026-12-22',
      action: 'modify',
      patch: { date: '2027-01-05' },
      completedAt: null,
    }
    response = {
      events: [
        event({ id: 'stay', date: '2026-12-06' }),
        weekly('series', '2026-12-01'),
      ],
      overrides: [moved],
    }
    await h.store.refresh()
    await flush()
    expect(findItem(h.store, 'gone', '2026-12-05')).toBeUndefined()
    expect(findItem(h.store, 'stay', '2026-12-06')).toBeDefined()
    expect(findItem(h.store, 'series', '2027-01-05')?.originalDate).toBe(
      '2026-12-22',
    )
    expect(findItem(h.store, 'series', '2026-12-22')).toBeUndefined()
    expect(h.store.getMonthItems(DEC)).not.toBe(decBefore)
  })

  it('悄悄重取失败不提示，留着原来的；第一次取不到显示 error，重试后恢复', async () => {
    let fail = true
    const h = createHarness({
      listEvents: async () => {
        if (fail) throw new NetworkError()
        return { events: [event({ id: 'e1', date: '2026-12-24' })], overrides: [] }
      },
    })
    h.store.setAuth('alice')
    h.store.setRanges(RANGE_DEC)
    await flush()
    expect(h.store.getSnapshot().status).toBe('error')
    fail = false
    await h.store.retry()
    await flush()
    expect(h.store.getSnapshot().status).toBe('ready')
    expect(findItem(h.store, 'e1', '2026-12-24')).toBeDefined()
    fail = true
    await h.store.refresh()
    await flush()
    expect(h.store.getSnapshot().status).toBe('ready')
    expect(findItem(h.store, 'e1', '2026-12-24')).toBeDefined()
    expect(h.store.getSnapshot().toast).toBeNull()
  })

  it('旧的回应晚到不能盖掉新的', async () => {
    const oldList = deferred<EventListResult>()
    const newList = deferred<EventListResult>()
    let count = 0
    const h = createHarness({
      listEvents: () => {
        count += 1
        return count === 1 ? oldList.promise : newList.promise
      },
    })
    h.store.setAuth('alice')
    h.store.setRanges(RANGE_DEC)
    h.store.setRanges([{ from: '2026-12-01', to: '2027-02-28' }])
    newList.resolve({
      events: [event({ id: 'e1', date: '2026-12-24', title: '新标题' })],
      overrides: [],
    })
    await flush()
    expect(findItem(h.store, 'e1', '2026-12-24')?.title).toBe('新标题')
    oldList.resolve({
      events: [event({ id: 'e1', date: '2026-12-24', title: '旧标题' })],
      overrides: [],
    })
    await flush()
    expect(findItem(h.store, 'e1', '2026-12-24')?.title).toBe('新标题')
  })
})

describe('现在要的这些段取完了没有', () => {
  const TWO = [
    { from: '2026-11-01', to: '2027-01-31' },
    { from: '2027-02-01', to: '2027-02-28' },
  ]
  const TWO_KEY = '2026-11-01..2027-01-31,2027-02-01..2027-02-28'
  const DEC_KEY = '2026-11-01..2027-01-31'

  it('安静刷新顶掉还没取完的一批：新的这一批成功就算取完', async () => {
    const initial = [deferred<EventListResult>(), deferred<EventListResult>()]
    const refreshed = [deferred<EventListResult>(), deferred<EventListResult>()]
    let calls = 0
    const h = createHarness({
      listEvents: () => {
        calls += 1
        const batch = calls <= 2 ? initial : refreshed
        return batch[(calls - 1) % 2]!.promise
      },
    })
    h.store.setAuth('alice')
    h.store.setRanges(TWO)
    expect(h.store.getSnapshot().rangeLoad).toEqual({
      key: TWO_KEY,
      status: 'loading',
    })
    const refreshDone = h.store.refresh()
    await flush()
    expect(h.store.getSnapshot().rangeLoad).toEqual({
      key: TWO_KEY,
      status: 'loading',
    })
    refreshed[0]!.resolve({ events: [], overrides: [] })
    refreshed[1]!.resolve({
      events: [event({ id: 'far', date: '2027-02-10' })],
      overrides: [],
    })
    await refreshDone
    await flush()
    expect(h.store.getSnapshot().rangeLoad).toEqual({
      key: TWO_KEY,
      status: 'loaded',
    })
    expect(h.store.getSnapshot().loadFailed).toBe(false)
    initial[0]!.resolve({
      events: [event({ id: 'old', date: '2026-12-24' })],
      overrides: [],
    })
    initial[1]!.resolve({ events: [], overrides: [] })
    await flush()
    expect(h.store.getSnapshot().rangeLoad).toEqual({
      key: TWO_KEY,
      status: 'loaded',
    })
    expect(findItem(h.store, 'far', '2027-02-10')).toBeDefined()
    expect(findItem(h.store, 'old', '2026-12-24')).toBeUndefined()
  })

  it('安静刷新顶掉还没取完的一批：新的这一批失败要显示没加载出来和重试', async () => {
    let calls = 0
    const h = createHarness({
      listEvents: () => {
        calls += 1
        // 先取好别的内容（everLoaded 为真），再换一组两段
        if (calls === 1) {
          return Promise.resolve({
            events: [event({ id: 'dec', date: '2026-12-24' })],
            overrides: [],
          })
        }
        // 换段后的两段还没回来就被安静刷新顶掉，安静刷新的两段都失败
        if (calls <= 3) return new Promise<EventListResult>(() => undefined)
        return Promise.reject(new NetworkError())
      },
    })
    h.store.setAuth('alice')
    h.store.setRanges(RANGE_DEC)
    await flush()
    expect(h.store.getSnapshot().status).toBe('ready')
    h.store.setRanges(TWO)
    await flush()
    expect(h.store.getSnapshot().rangeLoad).toEqual({
      key: TWO_KEY,
      status: 'loading',
    })
    const ok = await h.store.refresh()
    await flush()
    expect(ok).toBe(false)
    expect(h.store.getSnapshot().rangeLoad).toEqual({
      key: TWO_KEY,
      status: 'failed',
    })
    expect(h.store.getSnapshot().status).toBe('ready')
    expect(h.store.getSnapshot().loadFailed).toBe(true)
  })

  it('取数途中勾完成、删除、撤销、分类先回来，都不会提前算取完', async () => {
    let listCalls = 0
    const h = createHarness({
      listEvents: (_from, to) => {
        listCalls += 1
        if (to === '2027-02-28') {
          // 后一段一直慢着没回来
          return new Promise<EventListResult>(() => undefined)
        }
        return Promise.resolve({
          events: [
            event({ id: 'e1', date: '2026-12-24' }),
            event({ id: 'e2', date: '2026-12-25' }),
          ],
          overrides: [],
        })
      },
      setCompletion: async (eventId, occurrenceDate, completed) => ({
        event: event({
          id: eventId,
          date: occurrenceDate,
          completedAt: completed ? '2026-12-24T01:00:00.000Z' : null,
        }),
      }),
      deleteEvent: async () => ({ scope: 'all' }),
      restoreEvent: async () => ({
        event: event({ id: 'e2', date: '2026-12-25' }),
      }),
    })
    h.store.setAuth('alice')
    h.store.setRanges(TWO)
    await flush()
    expect(listCalls).toBeGreaterThanOrEqual(2)
    expect(h.store.getSnapshot().rangeLoad).toEqual({
      key: TWO_KEY,
      status: 'loading',
    })
    const e1 = findItem(h.store, 'e1', '2026-12-24')
    const e2 = findItem(h.store, 'e2', '2026-12-25')
    if (!e1 || !e2) throw new Error('缺少测试日程')

    // 分类先回来
    expect(h.store.getSnapshot().categories.length).toBeGreaterThan(0)
    expect(h.store.getSnapshot().rangeLoad.status).toBe('loading')

    // 勾完成再取消
    h.store.toggleItem(e1)
    await flush()
    expect(h.store.getSnapshot().rangeLoad.status).toBe('loading')
    h.store.toggleItem(e1)
    await flush()
    expect(h.store.getSnapshot().rangeLoad.status).toBe('loading')

    // 删除后再撤销
    h.store.deleteItem(e2, 'all')
    await flush()
    expect(h.store.getSnapshot().rangeLoad.status).toBe('loading')
    h.store.undoToast()
    await flush()
    expect(h.store.getSnapshot().rangeLoad.status).toBe('loading')
    expect(h.store.getSnapshot().toast).toBeNull()
  })

  it('换一组段就重新算，不沿用上一组段成功过的记录', async () => {
    const second = deferred<EventListResult>()
    let calls = 0
    const h = createHarness({
      listEvents: (_from, to) => {
        calls += 1
        if (to === '2027-02-28') return second.promise
        return Promise.resolve({
          events: [event({ id: 'dec', date: '2026-12-24' })],
          overrides: [],
        })
      },
    })
    h.store.setAuth('alice')
    h.store.setRanges(RANGE_DEC)
    await flush()
    expect(h.store.getSnapshot().rangeLoad).toEqual({
      key: DEC_KEY,
      status: 'loaded',
    })
    h.store.setRanges(TWO)
    expect(h.store.getSnapshot().rangeLoad).toEqual({
      key: TWO_KEY,
      status: 'loading',
    })
    await flush()
    // 第一段已经回来了，第二段还没回来：仍然不算取完
    expect(calls).toBe(3)
    expect(h.store.getSnapshot().rangeLoad).toEqual({
      key: TWO_KEY,
      status: 'loading',
    })
    second.resolve({ events: [], overrides: [] })
    await flush()
    expect(h.store.getSnapshot().rangeLoad).toEqual({
      key: TWO_KEY,
      status: 'loaded',
    })
  })

  it('同一组段都成功过以后，安静刷新失败不变，也不打扰已有内容', async () => {
    let fail = false
    const h = createHarness({
      listEvents: async () => {
        if (fail) throw new NetworkError()
        return {
          events: [event({ id: 'dec', date: '2026-12-24' })],
          overrides: [],
        }
      },
    })
    h.store.setAuth('alice')
    h.store.setRanges(TWO)
    await flush()
    expect(h.store.getSnapshot().rangeLoad).toEqual({
      key: TWO_KEY,
      status: 'loaded',
    })
    fail = true
    const ok = await h.store.refresh()
    await flush()
    expect(ok).toBe(false)
    expect(h.store.getSnapshot().rangeLoad).toEqual({
      key: TWO_KEY,
      status: 'loaded',
    })
    expect(h.store.getSnapshot().loadFailed).toBe(false)
    expect(h.store.getSnapshot().status).toBe('ready')
    expect(findItem(h.store, 'dec', '2026-12-24')).toBeDefined()
  })


  it('进页面同一段也取一次，分类同批取；先按已取好显示，回来再换', async () => {
    const second = deferred<EventListResult>()
    let listCalls = 0
    let categoryCalls = 0
    const h = createHarness({
      listEvents: () => {
        listCalls += 1
        if (listCalls === 1) {
          return Promise.resolve({
            events: [event({ id: 'old', date: '2026-12-24' })],
            overrides: [],
          })
        }
        return second.promise
      },
      listCategories: async () => {
        categoryCalls += 1
        return { categories: CATEGORIES }
      },
    })
    h.store.setAuth('alice')
    h.store.enterRanges(RANGE_DEC)
    await flush()
    expect(listCalls).toBe(1)
    expect(categoryCalls).toBe(1)
    expect(h.store.getSnapshot().rangeLoad).toEqual({
      key: DEC_KEY,
      status: 'loaded',
    })
    h.store.enterRanges(RANGE_DEC)
    expect(h.store.getSnapshot().rangeLoad).toEqual({
      key: DEC_KEY,
      status: 'loaded',
    })
    expect(listCalls).toBe(2)
    expect(categoryCalls).toBe(2)
    expect(findItem(h.store, 'old', '2026-12-24')).toBeDefined()
    second.resolve({
      events: [event({ id: 'new', date: '2026-12-24' })],
      overrides: [],
    })
    await flush()
    expect(findItem(h.store, 'new', '2026-12-24')).toBeDefined()
  })

  it('这次登录后段里的每个月都成功取过才算取好；少一个月仍是骨架屏，安静刷新失败也不打扰', async () => {
    let fail = false
    let listCalls = 0
    const h = createHarness({
      listEvents: async () => {
        listCalls += 1
        if (fail) throw new NetworkError()
        return {
          events: [event({ id: 'dec', date: '2026-12-24' })],
          overrides: [],
        }
      },
    })
    h.store.setAuth('alice')
    h.store.setRanges(RANGE_DEC)
    await flush()
    expect(h.store.getSnapshot().rangeLoad).toEqual({
      key: DEC_KEY,
      status: 'loaded',
    })
    // 十一月、十二月、一月都取过：只要十一月到十二月这一段立刻算取好
    fail = true
    h.store.enterRanges([{ from: '2026-11-01', to: '2026-12-31' }])
    expect(h.store.getSnapshot().rangeLoad).toEqual({
      key: '2026-11-01..2026-12-31',
      status: 'loaded',
    })
    await flush()
    expect(listCalls).toBe(2)
    expect(h.store.getSnapshot().rangeLoad).toEqual({
      key: '2026-11-01..2026-12-31',
      status: 'loaded',
    })
    expect(h.store.getSnapshot().loadFailed).toBe(false)
    expect(findItem(h.store, 'dec', '2026-12-24')).toBeDefined()
    // 二月没取过：不能当成取过
    fail = false
    h.store.enterRanges([{ from: '2027-01-01', to: '2027-02-28' }])
    expect(h.store.getSnapshot().rangeLoad).toEqual({
      key: '2027-01-01..2027-02-28',
      status: 'loading',
    })
    await flush()
    expect(h.store.getSnapshot().rangeLoad).toEqual({
      key: '2027-01-01..2027-02-28',
      status: 'loaded',
    })
  })

  it('分类没取到、安排取到了：列表不算没取完，也不一直转', async () => {
    let categoriesFail = true
    const h = createHarness({
      listEvents: async () => ({
        events: [event({ id: 'dec', date: '2026-12-24' })],
        overrides: [],
      }),
      listCategories: async () => {
        if (categoriesFail) throw new NetworkError()
        return { categories: [] }
      },
    })
    h.store.setAuth('alice')
    h.store.setRanges(TWO)
    await flush()
    expect(h.store.getSnapshot().rangeLoad).toEqual({
      key: TWO_KEY,
      status: 'loaded',
    })
    expect(h.store.getSnapshot().status).toBe('ready')
    expect(h.store.getSnapshot().loadFailed).toBe(true)
    expect(findItem(h.store, 'dec', '2026-12-24')).toBeDefined()
    categoriesFail = false
    await h.store.retry()
    await flush()
    expect(h.store.getSnapshot().rangeLoad).toEqual({
      key: TWO_KEY,
      status: 'loaded',
    })
    expect(h.store.getSnapshot().loadFailed).toBe(false)
  })
})

describe('勾完成', () => {
  it('先改界面再发请求；连点按顺序、中间可省；重取不冲掉没存完的勾', async () => {
    const completion = deferred<{ event: EventDto }>()
    let active = 0
    let maxActive = 0
    const h = createHarness({
      listEvents: async () => ({
        events: [event({ id: 'e1', date: '2026-12-24' })],
        overrides: [],
      }),
      setCompletion: () => {
        active += 1
        maxActive = Math.max(maxActive, active)
        return completion.promise.finally(() => {
          active -= 1
        })
      },
    })
    h.store.setAuth('alice')
    h.store.setRanges(RANGE_DEC)
    await flush()
    const item = findItem(h.store, 'e1', '2026-12-24')
    if (!item) return
    h.store.toggleItem(item)
    expect(findItem(h.store, 'e1', '2026-12-24')?.completed).toBe(true)
    await flush()
    expect(h.calls.completion).toHaveLength(1)
    h.store.toggleItem(item)
    h.store.toggleItem(item)
    expect(h.calls.completion).toHaveLength(1)
    expect(findItem(h.store, 'e1', '2026-12-24')?.completed).toBe(true)
    await h.store.refresh()
    await flush()
    expect(findItem(h.store, 'e1', '2026-12-24')?.completed).toBe(true)
    completion.resolve({
      event: event({
        id: 'e1',
        date: '2026-12-24',
        completedAt: '2026-12-24T01:00:00.000Z',
        updatedAt: '2026-12-24T01:00:00.000Z',
      }),
    })
    await flush()
    expect(maxActive).toBe(1)
    expect(h.calls.completion).toHaveLength(1)
    expect(findItem(h.store, 'e1', '2026-12-24')?.completed).toBe(true)
  })

  it('请求在路上时点回去：第一个回来后再按顺序发第二个', async () => {
    const first = deferred<{ event: EventDto }>()
    const second = deferred<{ event: EventDto }>()
    const h = createHarness({
      listEvents: async () => ({
        events: [event({ id: 'e1', date: '2026-12-24' })],
        overrides: [],
      }),
      setCompletion: () =>
        h.calls.completion.length === 1 ? first.promise : second.promise,
    })
    h.store.setAuth('alice')
    h.store.setRanges(RANGE_DEC)
    await flush()
    const item = findItem(h.store, 'e1', '2026-12-24')
    if (!item) return
    h.store.toggleItem(item)
    await flush()
    expect(h.calls.completion).toEqual([
      { eventId: 'e1', occurrenceDate: '2026-12-24', completed: true },
    ])
    h.store.toggleItem(item)
    expect(h.calls.completion).toHaveLength(1)
    expect(findItem(h.store, 'e1', '2026-12-24')?.completed).toBe(false)
    first.resolve({
      event: event({
        id: 'e1',
        date: '2026-12-24',
        completedAt: '2026-12-24T01:00:00.000Z',
      }),
    })
    await flush()
    expect(h.calls.completion).toEqual([
      { eventId: 'e1', occurrenceDate: '2026-12-24', completed: true },
      { eventId: 'e1', occurrenceDate: '2026-12-24', completed: false },
    ])
    second.resolve({ event: event({ id: 'e1', date: '2026-12-24' }) })
    await flush()
    expect(findItem(h.store, 'e1', '2026-12-24')?.completed).toBe(false)
  })

  it('409 悄悄重取后服务器已经改了：直接按最新状态，不重复发', async () => {
    let refreshed = false
    let completionCalls = 0
    const h = createHarness({
      listEvents: async () => ({
        events: [
          event({
            id: 'e1',
            date: '2026-12-24',
            completedAt: refreshed ? '2026-12-24T02:00:00.000Z' : null,
          }),
        ],
        overrides: [],
      }),
      setCompletion: async () => {
        completionCalls += 1
        if (completionCalls === 1) {
          refreshed = true
          throw new ApiError(409, 'INVALID_INPUT', '这条安排已经变了')
        }
        return { event: event({ id: 'e1', date: '2026-12-24' }) }
      },
    })
    h.store.setAuth('alice')
    h.store.setRanges(RANGE_DEC)
    await flush()
    const item = findItem(h.store, 'e1', '2026-12-24')
    if (!item) return
    h.store.toggleItem(item)
    await flush()
    expect(h.calls.completion).toHaveLength(1)
    expect(findItem(h.store, 'e1', '2026-12-24')?.completed).toBe(true)
    expect(h.store.getSnapshot().toast).toBeNull()
  })

  it('409 重取后再试一次；重试也失败就弹回来并提示', async () => {
    let completionCalls = 0
    const h = createHarness({
      listEvents: async () => ({
        events: [event({ id: 'e1', date: '2026-12-24' })],
        overrides: [],
      }),
      setCompletion: async () => {
        completionCalls += 1
        if (completionCalls === 1) {
          throw new ApiError(409, 'INVALID_INPUT', '这条安排已经变了')
        }
        if (completionCalls === 2) {
          return {
            event: event({
              id: 'e1',
              date: '2026-12-24',
              completedAt: '2026-12-24T03:00:00.000Z',
            }),
          }
        }
        throw new ApiError(409, 'INVALID_INPUT', '这条安排已经变了')
      },
    })
    h.store.setAuth('alice')
    h.store.setRanges(RANGE_DEC)
    await flush()
    const retryOk = findItem(h.store, 'e1', '2026-12-24')
    if (!retryOk) return
    h.store.toggleItem(retryOk)
    await flush()
    expect(h.calls.completion).toHaveLength(2)
    expect(findItem(h.store, 'e1', '2026-12-24')?.completed).toBe(true)
    expect(h.store.getSnapshot().toast).toBeNull()

    const again = createHarness({
      listEvents: async () => ({
        events: [event({ id: 'e1', date: '2026-12-24' })],
        overrides: [],
      }),
      setCompletion: async () => {
        throw new ApiError(409, 'INVALID_INPUT', '这条安排已经变了')
      },
    })
    again.store.setAuth('alice')
    again.store.setRanges(RANGE_DEC)
    await flush()
    const second = findItem(again.store, 'e1', '2026-12-24')
    if (!second) return
    again.store.toggleItem(second)
    await flush()
    expect(again.calls.completion).toHaveLength(2)
    expect(again.store.getSnapshot().toast).toMatchObject({
      message: '没存上，已经改回来了',
      actionLabel: '知道了',
    })
  })

  it('同一条重复日程勾两次不同的日子也排队发，不并发', async () => {
    const first = deferred<{ event: EventDto }>()
    const second = deferred<{ event: EventDto }>()
    const data = { events: [weekly('s1', '2026-12-01')], overrides: [] }
    const h = createHarness({
      listEvents: async () => data,
      setCompletion: () =>
        h.calls.completion.length === 1 ? first.promise : second.promise,
    })
    h.store.setAuth('alice')
    h.store.setRanges(RANGE_DEC)
    await flush()
    const one = findItem(h.store, 's1', '2026-12-01')
    const two = findItem(h.store, 's1', '2026-12-08')
    if (!one || !two) return
    h.store.toggleItem(one)
    await flush()
    h.store.toggleItem(two)
    await flush()
    expect(h.calls.completion).toHaveLength(1)
    first.resolve({ event: weekly('s1', '2026-12-01') })
    await flush()
    expect(h.calls.completion).toHaveLength(2)
    expect(h.calls.completion[1]).toEqual({ eventId: 's1', occurrenceDate: '2026-12-08', completed: true })
    second.resolve({ event: weekly('s1', '2026-12-01') })
    await flush()
    expect(findItem(h.store, 's1', '2026-12-01')?.completed).toBe(true)
    expect(findItem(h.store, 's1', '2026-12-08')?.completed).toBe(true)
  })

  it('失败弹回并提示「没存上，已经改回来了」', async () => {
    const h = createHarness({
      listEvents: async () => ({
        events: [event({ id: 'e1', date: '2026-12-24' })],
        overrides: [],
      }),
      setCompletion: async () => {
        throw new Error('server down')
      },
    })
    h.store.setAuth('alice')
    h.store.setRanges(RANGE_DEC)
    await flush()
    const item = findItem(h.store, 'e1', '2026-12-24')
    if (!item) return
    h.store.toggleItem(item)
    expect(findItem(h.store, 'e1', '2026-12-24')?.completed).toBe(true)
    await flush()
    expect(findItem(h.store, 'e1', '2026-12-24')?.completed).toBe(false)
    expect(h.store.getSnapshot().toast).toMatchObject({
      message: '没存上，已经改回来了',
      actionLabel: '知道了',
      action: 'none',
    })
  })
})


describe('必现问题和断网翻月', () => {
  it('取成功过以后换月失败：保留已有内容并给提示和重试，不清空别的月份', async () => {
    let fail = false
    const decEvent = event({ id: 'dec', date: '2026-12-24' })
    const janEvent = event({ id: 'jan', date: '2027-01-05' })
    const h = createHarness({
      listEvents: async (_from, to) => {
        if (fail) throw new NetworkError()
        if (to.startsWith('2027-02')) {
          return { events: [janEvent], overrides: [] }
        }
        return { events: [decEvent, janEvent], overrides: [] }
      },
    })
    h.store.setAuth('alice')
    h.store.setRanges(RANGE_DEC)
    await flush()
    expect(h.store.getSnapshot().status).toBe('ready')
    expect(findItem(h.store, 'dec', '2026-12-24')).toBeDefined()
    expect(findItem(h.store, 'jan', '2027-01-05')).toBeDefined()

    fail = true
    h.store.setRanges([{ from: '2026-12-01', to: '2027-02-28' }])
    await flush()
    const snapshot = h.store.getSnapshot() as unknown as {
      status: string
      loadFailed?: boolean
    }
    expect(snapshot.status).toBe('ready')
    expect(snapshot.loadFailed).toBe(true)
    expect(findItem(h.store, 'dec', '2026-12-24')).toBeDefined()
    expect(findItem(h.store, 'jan', '2027-01-05')).toBeDefined()

    h.store.setRanges(RANGE_DEC)
    await flush()
    expect(findItem(h.store, 'dec', '2026-12-24')).toBeDefined()
    expect(findItem(h.store, 'jan', '2027-01-05')).toBeDefined()

    fail = false
    await h.store.retry()
    await flush()
    expect(h.store.getSnapshot().status).toBe('ready')
    expect(
      (h.store.getSnapshot() as unknown as { loadFailed?: boolean }).loadFailed,
    ).toBe(false)
    expect(findItem(h.store, 'dec', '2026-12-24')).toBeDefined()
  })

  it('第一次加载途中被悄悄重取顶掉又失败：还没成功过就给重试，不能停在空月历', async () => {
    const first = deferred<EventListResult>()
    let listCalls = 0
    const h = createHarness({
      listEvents: () => {
        listCalls += 1
        if (listCalls === 1) return first.promise
        if (listCalls === 2) return Promise.reject(new NetworkError())
        return Promise.resolve({
          events: [event({ id: 'e1', date: '2026-12-24' })],
          overrides: [],
        })
      },
    })
    h.store.setAuth('alice')
    h.store.setRanges(RANGE_DEC)
    await flush()
    await h.store.refresh()
    await flush()
    expect(h.store.getSnapshot().status).toBe('error')
    first.resolve({ events: [], overrides: [] })
    await flush()
    expect(h.store.getSnapshot().status).toBe('error')
    await h.store.retry()
    await flush()
    expect(h.store.getSnapshot().status).toBe('ready')
    expect(findItem(h.store, 'e1', '2026-12-24')).toBeDefined()
  })

  it('勾完成没收到回应：重取核对服务器已经是想要的，就当存好', async () => {
    let scanned = false
    const h = createHarness({
      listEvents: async () => ({
        events: [
          event({
            id: 'e1',
            date: '2026-12-24',
            completedAt: scanned ? '2026-12-24T01:00:00.000Z' : null,
          }),
        ],
        overrides: [],
      }),
      setCompletion: async () => {
        scanned = true
        throw new NetworkError()
      },
    })
    h.store.setAuth('alice')
    h.store.setRanges(RANGE_DEC)
    await flush()
    const item = findItem(h.store, 'e1', '2026-12-24')
    if (!item) throw new Error('缺少测试日程')
    h.store.toggleItem(item)
    await flush()
    await flush()
    expect(h.store.getSnapshot().toast).toBeNull()
    expect(findItem(h.store, 'e1', '2026-12-24')?.completed).toBe(true)
  })

  it('勾完成核对时换了月：核对不被顶掉，服务器已存好就不弹回', async () => {
    let scanned = false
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
        return Promise.resolve({
          events: [
            event({
              id: 'e1',
              date: '2026-12-24',
              completedAt: scanned ? '2026-12-24T01:00:00.000Z' : null,
            }),
          ],
          overrides: [],
        })
      },
      setCompletion: async () => {
        scanned = true
        throw new ApiError(409, 'INVALID_INPUT', '这条安排已经变了')
      },
    })
    h.store.setAuth('alice')
    h.store.setRanges(RANGE_DEC)
    await flush()
    const item = findItem(h.store, 'e1', '2026-12-24')
    if (!item) throw new Error('缺少测试日程')
    h.store.toggleItem(item)
    await flush()
    h.store.setRanges([{ from: '2027-01-01', to: '2027-02-28' }])
    await flush()
    verify.resolve({
      events: [
        event({
          id: 'e1',
          date: '2026-12-24',
          completedAt: '2026-12-24T01:00:00.000Z',
        }),
      ],
      overrides: [],
    })
    await flush()
    await flush()
    expect(h.calls.completion).toHaveLength(1)
    expect(h.store.getSnapshot().toast).toBeNull()
    expect(findItem(h.store, 'e1', '2026-12-24')?.completed).toBe(true)
  })

  it('核对先发后回、换段取数后发先回：晚到的核对内容没合并，不把 1 月记成取过', async () => {
    const held = new Map<string, ReturnType<typeof deferred<EventListResult>>>()
    for (const key of ['2026-12-01..2026-12-31', '2027-01-01..2027-01-31']) {
      held.set(key, deferred<EventListResult>())
    }
    const janFetch = deferred<EventListResult>()
    let phase: 'initial' | 'verify' | 'segment' | 'jan' = 'initial'
    const h = createHarness({
      listEvents: (from, to) => {
        const key = `${from}..${to}`
        if (phase === 'verify') {
          const pending = held.get(key)
          if (!pending) throw new Error(`核对没有预期取 ${key}`)
          return pending.promise
        }
        if (phase === 'jan') return janFetch.promise
        if (phase === 'initial') {
          return Promise.resolve({
            events: [event({ id: 'dec', date: '2026-12-24' })],
            overrides: [],
          })
        }
        return Promise.resolve({ events: [], overrides: [] })
      },
    })
    h.store.setAuth('alice')
    h.store.setRanges([{ from: '2026-12-01', to: '2026-12-31' }])
    await flush()
    expect(h.store.getSnapshot().rangeLoad.status).toBe('loaded')

    // 核对覆盖 12 月到 1 月，先发出去、先不回来。
    phase = 'verify'
    const verifying = h.store.verifyRanges([
      { from: '2027-01-01', to: '2027-01-31' },
    ])
    await flush()
    expect(held.get('2026-12-01..2026-12-31')).toBeDefined()
    expect(held.get('2027-01-01..2027-01-31')).toBeDefined()

    // 换到 11 月到 12 月这一段，后发、先回来。
    phase = 'segment'
    h.store.setRanges([{ from: '2026-11-01', to: '2026-12-31' }])
    await flush()
    expect(h.store.getSnapshot().rangeLoad).toEqual({
      key: '2026-11-01..2026-12-31',
      status: 'loaded',
    })

    // 核对这时候才回来：序号旧，内容被丢掉，1 月不能记成取过。
    held
      .get('2026-12-01..2026-12-31')!
      .resolve({ events: [event({ id: 'dec', date: '2026-12-24' })], overrides: [] })
    held.get('2027-01-01..2027-01-31')!.resolve({
      events: [event({ id: 'jan', date: '2027-01-05' })],
      overrides: [],
    })
    await flush()
    await verifying
    expect(findItem(h.store, 'jan', '2027-01-05')).toBeUndefined()

    phase = 'jan'
    h.store.setRanges([{ from: '2027-01-01', to: '2027-01-31' }])
    expect(h.store.getSnapshot().rangeLoad).toEqual({
      key: '2027-01-01..2027-01-31',
      status: 'loading',
    })
    janFetch.resolve({
      events: [event({ id: 'jan', date: '2027-01-05' })],
      overrides: [],
    })
    await flush()
    expect(h.store.getSnapshot().rangeLoad).toEqual({
      key: '2027-01-01..2027-01-31',
      status: 'loaded',
    })
    expect(findItem(h.store, 'jan', '2027-01-05')).toBeDefined()
  })
})

describe('打开改日程时从服务器取最新的一份', () => {
  const NOV = [{ from: '2026-11-01', to: '2026-11-30' }]
  const DEC_RANGE = [{ from: '2026-12-01', to: '2026-12-31' }]
  const JAN_RANGE = [{ from: '2027-01-01', to: '2027-01-31' }]

  it('有一个月没取到导致本地是旧的：打开时取回最新编号和单次改动，并写进本地仓库', async () => {
    const base = weekly('e1', '2026-12-01')
    const override: EventOverrideDto = {
      id: 'o1',
      eventId: 'e1',
      occurrenceDate: '2027-01-05',
      action: 'modify',
      patch: { note: '服务器上的备注' },
      completedAt: null,
    }
    let mode: 'allA' | 'partialB' | 'allB' = 'allA'
    const h = createHarness({
      listEvents: async (from) => {
        if (mode === 'allA') {
          return { events: [{ ...base, saveId: 'A' }], overrides: [] }
        }
        if (mode === 'allB') {
          return { events: [{ ...base, saveId: 'B' }], overrides: [override] }
        }
        if (from === '2027-01-01') throw new NetworkError()
        return { events: [{ ...base, saveId: 'B' }], overrides: [] }
      },
      getEvent: async () => ({
        event: { ...base, saveId: 'B' },
        overrides: [override],
        deleted: false,
      }),
    })
    h.store.setAuth('alice')
    h.store.setRanges([...NOV, ...DEC_RANGE, ...JAN_RANGE])
    await flush()
    expect(h.store.getEvent('e1')?.saveId).toBe('A')
    mode = 'partialB'
    await h.store.refresh()
    await flush()
    expect(h.store.getEvent('e1')?.saveId).toBe('B')
    expect(h.store.getOverride('e1', '2027-01-05')).toBeUndefined()

    const loaded = await h.store.loadEventForEdit('e1')
    await flush()
    expect(loaded.kind).toBe('ok')
    if (loaded.kind !== 'ok') return
    expect(loaded.event.saveId).toBe('B')
    expect(loaded.overrides).toEqual([override])
    expect(h.store.getEvent('e1')?.saveId).toBe('B')
    expect(h.store.getOverride('e1', '2027-01-05')?.patch).toEqual({
      note: '服务器上的备注',
    })
    expect(findItem(h.store, 'e1', '2027-01-05')?.title).toBe('e1')
  })

  it('取的动作排在这条日程已有的勾、删、撤销后面，等它们有结果再取', async () => {
    const base = weekly('e1', '2026-12-01')
    const del = deferred<{ scope: 'one' }>()
    let currentSaveId = 'A'
    const h = createHarness({
      listEvents: async () => ({
        events: [{ ...base, saveId: currentSaveId }],
        overrides: [],
      }),
      deleteEvent: async () => {
        await del.promise
        currentSaveId = 'D'
        return { scope: 'one', previousSaveId: 'A', saveId: 'D' }
      },
      getEvent: async () => ({
        event: { ...base, saveId: currentSaveId },
        overrides: [],
        deleted: false,
      }),
    })
    h.store.setAuth('alice')
    h.store.setRanges(RANGE_DEC)
    await flush()
    const item = findItem(h.store, 'e1', '2026-12-15')
    if (!item) throw new Error('没找到日程')
    h.store.deleteItem(item, 'one')
    await flush()
    const loading = h.store.loadEventForEdit('e1')
    await flush()
    expect(h.calls.getEvent).toHaveLength(0)
    del.resolve({ scope: 'one' })
    const loaded = await loading
    expect(h.calls.getEvent).toEqual(['e1'])
    expect(loaded.kind).toBe('ok')
    if (loaded.kind !== 'ok') return
    expect(loaded.event.saveId).toBe('D')
  })

  it('自己删掉再撤销以后打开：取回撤销后的最新编号；删掉或 404 说已经删掉了，取不到说网络问题', async () => {
    const base = weekly('e1', '2026-12-01')
    let saveId = 'A'
    let deleted = false
    let mode: 'ok' | 'network' | '404' = 'ok'
    const h = createHarness({
      listEvents: async () => ({
        events: [{ ...base, saveId }],
        overrides: [],
      }),
      deleteEvent: async () => {
        saveId = 'D'
        return { scope: 'one', previousSaveId: 'A', saveId: 'D' }
      },
      restoreEvent: async () => {
        saveId = 'E'
        return {
          event: { ...base, saveId: 'E' },
          previousSaveId: 'D',
          saveId: 'E',
        }
      },
      getEvent: async () => {
        if (mode === 'network') throw new NetworkError()
        if (mode === '404') throw new ApiError(404, 'NOT_FOUND', '找不到')
        return {
          event: { ...base, saveId },
          overrides: [],
          deleted,
        }
      },
    })
    h.store.setAuth('alice')
    h.store.setRanges(RANGE_DEC)
    await flush()
    const item = findItem(h.store, 'e1', '2026-12-15')
    if (!item) throw new Error('没找到日程')
    h.store.deleteItem(item, 'one')
    await flush()
    h.store.undoToast()
    await flush()
    let loaded = await h.store.loadEventForEdit('e1')
    expect(loaded.kind).toBe('ok')
    if (loaded.kind === 'ok') expect(loaded.event.saveId).toBe('E')

    mode = '404'
    loaded = await h.store.loadEventForEdit('e1')
    expect(loaded).toEqual({ kind: 'deleted' })
    mode = 'ok'
    deleted = true
    loaded = await h.store.loadEventForEdit('e1')
    expect(loaded).toEqual({ kind: 'deleted' })
    expect(h.store.getEvent('e1')).toBeUndefined()
    deleted = false
    mode = 'network'
    loaded = await h.store.loadEventForEdit('e1')
    expect(loaded).toEqual({ kind: 'network' })
  })

  it('换了人登录以后才回来的取数不能再写进仓库', async () => {
    const base = weekly('e1', '2026-12-01')
    const pending = deferred<{
      event: EventDto
      overrides: EventOverrideDto[]
      deleted: boolean
    }>()
    const h = createHarness({
      listEvents: async () => ({
        events: [{ ...base, saveId: 'A' }],
        overrides: [],
      }),
      getEvent: () => pending.promise,
    })
    h.store.setAuth('alice')
    h.store.setRanges(RANGE_DEC)
    await flush()
    const loading = h.store.loadEventForEdit('e1')
    await flush()
    h.store.signOut()
    h.store.setAuth('bob')
    pending.resolve({
      event: { ...base, saveId: 'B', title: '别人的' },
      overrides: [],
      deleted: false,
    })
    const loaded = await loading
    expect(loaded).toEqual({ kind: 'aborted' })
    expect(h.store.getEvent('e1')).toBeUndefined()
  })
})
