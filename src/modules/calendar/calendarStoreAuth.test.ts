import { describe, expect, it } from 'vitest'
import type { EventListResult } from './calendarApi.ts'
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
})
