import { describe, expect, it } from 'vitest'
import { createHarness, deferred, event, flush } from './calendarStoreTestUtils.ts'
import type { EventDto, EventListResult } from './calendarApi.ts'

const TODAY = '2026-12-24'
const TO = '2027-12-25'
const DAILY = 366 * 1440 + 20 * 60

function deadline(
  id: string,
  date: string,
  extras: Partial<EventDto> = {},
): EventDto {
  return event({
    id,
    date,
    kind: 'deadline',
    startTime: '23:59',
    endTime: null,
    remindMinutes: DAILY,
    ...extras,
  })
}

const EMPTY: EventListResult = { events: [], overrides: [] }

describe('今天页多取的 daily=1 仓库行为', () => {
  it('范围是今天起 367 天；合进仓库后只展开开着每天提醒的截止', async () => {
    const h = createHarness({
      listEvents: async () => EMPTY,
      listDailyEvents: async () => ({
        events: [
          deadline('future', '2027-01-01'),
          event({ id: 'normal', date: '2026-12-30' }),
        ],
        overrides: [],
      }),
    })
    h.store.setAuth('user-a')
    h.store.enterDailyRange(TODAY)
    expect(h.calls.listDaily).toEqual([{ from: TODAY, to: TO }])
    await flush()
    const items = h.store.getDailyDeadlines(TODAY, TO)
    expect(items.map((item) => item.eventId)).toEqual(['future'])
    expect(items[0]).toMatchObject({
      eventId: 'future',
      kind: 'deadline',
      remindMinutes: DAILY,
      startTime: '23:59',
    })
  })

  it('daily=1 拿不到不影响今天的取数状态，也不清掉已有内容', async () => {
    const first = deferred<EventListResult>()
    let calls = 0
    const h = createHarness({
      listEvents: async () => ({
        events: [deadline('today', TODAY)],
        overrides: [],
      }),
      listDailyEvents: async () => {
        calls += 1
        if (calls === 1) return first.promise
        throw new Error('网络断了')
      },
    })
    h.store.setAuth('user-a')
    h.store.setRanges([{ from: '2026-11-01', to: '2026-12-31' }])
    await flush()
    h.store.enterDailyRange(TODAY)
    await flush()
    expect(h.store.getSnapshot().rangeLoad).toMatchObject({
      key: '2026-11-01..2026-12-31',
      status: 'loaded',
    })
    first.reject(new Error('网络断了'))
    await flush()
    expect(h.store.getSnapshot().rangeLoad.status).toBe('loaded')
    expect(h.store.getSnapshot().loadFailed).toBe(false)
    expect(
      h.store.getDailyDeadlines(TODAY, TO).map((item) => item.eventId),
    ).toEqual(['today'])
  })

  it('主范围取回来不会删掉今天以后那个每天提醒的截止', async () => {
    const h = createHarness({
      listEvents: async () => EMPTY,
      listDailyEvents: async () => ({
        events: [deadline('future', '2027-01-01')],
        overrides: [],
      }),
    })
    h.store.setAuth('user-a')
    h.store.setRanges([{ from: '2026-11-01', to: '2026-12-31' }])
    h.store.enterDailyRange(TODAY)
    await flush()
    h.store.refresh()
    await flush()
    expect(h.store.getDailyDeadlines(TODAY, TO)).toHaveLength(1)
  })

  it('刷新每日截止时，服务器不再返回的旧截止会去掉', async () => {
    let withDaily = true
    const h = createHarness({
      listEvents: async () => EMPTY,
      listDailyEvents: async () => ({
        events: withDaily ? [deadline('future', '2027-01-01')] : [],
        overrides: [],
      }),
    })
    h.store.setAuth('user-a')
    h.store.enterDailyRange(TODAY)
    await flush()
    expect(h.store.getDailyDeadlines(TODAY, TO)).toHaveLength(1)
    withDaily = false
    await h.store.refreshDaily()
    expect(h.store.getDailyDeadlines(TODAY, TO)).toEqual([])
  })

  it('勾完成、删除都马上反映在每日截止上；换人后不露出来', async () => {
    const h = createHarness({
      listEvents: async () => EMPTY,
      listDailyEvents: async () => ({
        events: [deadline('future', '2027-01-01')],
        overrides: [],
      }),
      setCompletion: async () => ({
        event: deadline('future', '2027-01-01'),
      }),
      deleteEvent: async () => ({ scope: 'all' }),
    })
    h.store.setAuth('user-a')
    h.store.enterDailyRange(TODAY)
    await flush()
    const item = h.store.getDailyDeadlines(TODAY, TO)[0]!
    h.store.toggleItem(item)
    expect(h.store.getDailyDeadlines(TODAY, TO)[0]?.completed).toBe(true)
    await flush()
    h.store.deleteItem(item, 'all')
    expect(h.store.getDailyDeadlines(TODAY, TO)).toEqual([])
    await flush()
    h.store.signOut()
    expect(h.store.getDailyDeadlines(TODAY, TO)).toEqual([])
  })

  it('旧登录的每日回应迟到不影响新登录的人', async () => {
    const oldDaily = deferred<EventListResult>()
    let calls = 0
    const h = createHarness({
      listEvents: async () => EMPTY,
      listDailyEvents: async () => {
        calls += 1
        if (calls === 1) return oldDaily.promise
        return { events: [deadline('new-user', '2027-01-01')], overrides: [] }
      },
    })
    h.store.setAuth('user-a')
    h.store.enterDailyRange(TODAY)
    h.store.setAuth('user-b')
    h.store.enterDailyRange(TODAY)
    await flush()
    expect(
      h.store.getDailyDeadlines(TODAY, TO).map((item) => item.eventId),
    ).toEqual(['new-user'])
    oldDaily.resolve({ events: [deadline('old-user', '2027-01-02')], overrides: [] })
    await flush()
    expect(
      h.store.getDailyDeadlines(TODAY, TO).map((item) => item.eventId),
    ).toEqual(['new-user'])
  })
})

