import { describe, expect, it } from 'vitest'
import type { EventListResult } from './calendarApi.ts'
import { NetworkError } from '../../lib/api.ts'
import {
  DEC,
  RANGE_DEC,
  createHarness,
  deferred,
  event,
  findItem,
  flush,
} from './calendarStoreTestUtils.ts'

describe('换人和退出', () => {
  it('换人后清空已加载的数据和分类，没回来的旧请求响应也不能放进来', async () => {
    const oldList = deferred<EventListResult>()
    let listCalls = 0
    const h = createHarness({
      listEvents: () => {
        listCalls += 1
        if (listCalls === 1) {
          return Promise.resolve({
            events: [event({ id: 'loaded', date: '2026-12-24' })],
            overrides: [],
          })
        }
        return oldList.promise
      },
    })
    h.store.setAuth('alice')
    h.store.setRanges(RANGE_DEC)
    await flush()
    expect(findItem(h.store, 'loaded', '2026-12-24')).toBeDefined()
    expect(h.store.getSnapshot().categories).toHaveLength(2)
    void h.store.refresh()
    h.store.signOut()
    h.store.setAuth('bob')
    expect(h.store.getMonthItems(DEC)).toEqual([])
    expect(h.store.getSnapshot().categories).toEqual([])
    oldList.resolve({
      events: [event({ id: 'late', date: '2026-12-24' })],
      overrides: [],
    })
    await flush()
    expect(h.store.getMonthItems(DEC)).toEqual([])
    expect(h.store.getSnapshot().categories).toEqual([])
  })

  it('换人、退出清掉取过的月份；清掉前发出去的请求晚回来也不能记进去', async () => {
    const other = deferred<EventListResult>()
    let listCalls = 0
    const h = createHarness({
      listEvents: () => {
        listCalls += 1
        if (listCalls === 1) {
          return Promise.resolve({
            events: [event({ id: 'alice', date: '2026-12-24' })],
            overrides: [],
          })
        }
        if (listCalls === 2) return other.promise
        return Promise.reject(new NetworkError())
      },
    })
    h.store.setAuth('alice')
    h.store.setRanges(RANGE_DEC)
    await flush()
    expect(h.store.getSnapshot().rangeLoad.status).toBe('loaded')
    void h.store.enterRanges(RANGE_DEC)
    h.store.signOut()
    h.store.setAuth('bob')
    h.store.enterRanges(RANGE_DEC)
    // 换了人：上一个人取过的月份已经清掉，这一段还是没取过
    expect(h.store.getSnapshot().rangeLoad).toEqual({
      key: '2026-11-01..2027-01-31',
      status: 'loading',
    })
    other.resolve({
      events: [event({ id: 'late', date: '2026-12-24' })],
      overrides: [],
    })
    await flush()
    expect(h.store.getSnapshot().rangeLoad).toEqual({
      key: '2026-11-01..2027-01-31',
      status: 'failed',
    })
    expect(findItem(h.store, 'late', '2026-12-24')).toBeUndefined()
    // 退出登录同样清掉；再登录的人也要重新取
    h.store.signOut()
    h.store.setAuth('charlie')
    h.store.setRanges(RANGE_DEC)
    expect(h.store.getSnapshot().rangeLoad).toEqual({
      key: '2026-11-01..2027-01-31',
      status: 'loading',
    })
  })
})
