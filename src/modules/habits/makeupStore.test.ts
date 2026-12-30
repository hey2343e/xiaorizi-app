import { describe, expect, it, vi } from 'vitest'
import { DEFAULT_MAKEUP } from '../../../shared/schemas/makeup.ts'
import type { MakeupCards, MakeupSettings } from '../../../shared/schemas/makeup.ts'
import type { HabitDto, HabitStatus } from '../../../shared/schemas/habit.ts'
import { ApiError, NetworkError } from '../../lib/api'
import type { HabitsApi, HabitCheckinResult, HabitsListResult } from './habitsApi'
import { createHabitsStore } from './habitsStore'

// 这里测「自己挣」开着时的领卡取数规则；关着时的行为由 makeupLogic 和接口测试覆盖。
vi.mock('../../../shared/schemas/makeup.ts', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../../shared/schemas/makeup.ts')>()
  return { ...actual, MAKEUP_TASK_OPEN: true }
})

const TODAY = '2026-12-28'
const YDAY = '2026-12-27'

function habit(
  id: string,
  name: string,
  dates: string[] = [],
  status: HabitStatus = 'active',
): HabitDto {
  return {
    id,
    name,
    status,
    dates: [...dates].sort(),
    recent: dates.map((date) => ({
      date,
      createdAt: `${date}T09:00:00+08:00`,
    })),
  }
}

function clone<T>(value: T): T {
  return structuredClone(value)
}

function flush(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0))
}

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

const MAKEUP_ON: MakeupSettings = {
  ...DEFAULT_MAKEUP,
  on: true,
  task: '跑步',
  every: 7,
  reach: 7,
}

function createFakeApi(
  initialHabits: HabitDto[],
  initialCards: MakeupCards,
) {
  let habits = clone(initialHabits)
  let cards = clone(initialCards)
  const calls = {
    checkin: [] as Array<{
      id: string
      date: string
      body: { done: boolean; today: string }
    }>,
    claim: [] as string[],
    list: 0,
  }
  const api: HabitsApi = {
    async list(): Promise<HabitsListResult> {
      calls.list += 1
      return { habits: clone(habits), cards: clone(cards) }
    },
    async create(input) {
      const created = habit(input.id, input.name)
      habits = [...habits, created]
      return { habit: clone(created) }
    },
    async update(id, input) {
      const target = habits.find((item) => item.id === id)
      if (!target) throw new ApiError(404, 'NOT_FOUND', '找不到这个习惯')
      target.name = input.name ?? target.name
      target.status = input.status ?? target.status
      return { habit: clone(target) }
    },
    async reorder() {
      return { ok: true as const }
    },
    async remove() {
      return { ok: true as const }
    },
    async restore() {
      throw new ApiError(404, 'NOT_FOUND', '找不到这个习惯')
    },
    async checkin(id, date, body) {
      calls.checkin.push({ id, date, body: { ...body } })
      const target = habits.find((item) => item.id === id)
      if (!target) throw new ApiError(404, 'NOT_FOUND', '找不到这个习惯')
      if (target.status !== 'active') {
        throw new ApiError(400, 'INVALID_INPUT', '这个习惯暂停了')
      }
      const has = target.dates.includes(date)
      target.dates = body.done
        ? has
          ? target.dates
          : [...target.dates, date].sort()
        : target.dates.filter((item) => item !== date)
      return { date, done: body.done, cards: clone(cards) }
    },
    async claim(today) {
      calls.claim.push(today)
      if (cards.lastClaimDate !== today) {
        cards = { left: cards.left + 1, lastClaimDate: today }
      }
      return { cards: clone(cards) }
    },
  }
  return {
    api,
    calls,
    get habits() {
      return habits
    },
    set habits(next: HabitDto[]) {
      habits = next
    },
    get cards() {
      return cards
    },
    set cards(next: MakeupCards) {
      cards = next
    },
  }
}

async function readyStore(
  habits: HabitDto[],
  cards: MakeupCards,
  makeup: MakeupSettings = MAKEUP_ON,
) {
  const fake = createFakeApi(habits, cards)
  const store = createHabitsStore({ api: fake.api, initialToday: TODAY })
  store.setAuth('alice')
  store.setMakeup(makeup)
  await store.load()
  return { fake, store }
}

describe('补打卡取数：张数先显示后保存', () => {
  it('补了又马上取消、再补：按最后一次点的来，张数对，不多扣', async () => {
    const { fake, store } = await readyStore(
      [habit('a', '背单词', ['2026-12-20'])],
      { left: 1, lastClaimDate: null },
    )
    const pending: Array<ReturnType<typeof deferred<HabitCheckinResult>>> = []
    fake.api.checkin = (id, date, body) => {
      fake.calls.checkin.push({ id, date, body: { ...body } })
      const next = deferred<HabitCheckinResult>()
      pending.push(next)
      return next.promise
    }

    store.toggleCheckin('a', YDAY)
    expect(store.getSnapshot().cards?.left).toBe(0)
    expect(store.getSnapshot().habits[0]?.dates).toContain(YDAY)
    store.toggleCheckin('a', YDAY)
    expect(store.getSnapshot().cards?.left).toBe(1)
    expect(store.getSnapshot().habits[0]?.dates).not.toContain(YDAY)
    store.toggleCheckin('a', YDAY)
    expect(store.getSnapshot().cards?.left).toBe(0)
    expect(store.getSnapshot().habits[0]?.dates).toContain(YDAY)
    expect(fake.calls.checkin).toHaveLength(1)

    // 第一次回答成功（服务器扣了 1 张），中间那次取消被最后一次盖住，接着发「打上」。
    fake.cards = { left: 0, lastClaimDate: null }
    fake.habits[0]!.dates = [...fake.habits[0]!.dates, YDAY].sort()
    pending[0]?.resolve({
      date: YDAY,
      done: true,
      cards: { left: 0, lastClaimDate: null },
      awarded: false,
    })
    await flush()
    expect(fake.calls.checkin).toHaveLength(2)
    expect(fake.calls.checkin[1]?.body.done).toBe(true)
    expect(store.getSnapshot().cards?.left).toBe(0)
    expect(store.getSnapshot().habits[0]?.dates).toContain(YDAY)

    // 最后一次没存上：弹回第一次成功后的服务器样子（打上、0 张），不多扣。
    pending[1]?.reject(new NetworkError())
    await flush()
    expect(store.getSnapshot().cards?.left).toBe(0)
    expect(store.getSnapshot().habits[0]?.dates).toContain(YDAY)
    expect(store.getSnapshot().toast?.message).toBe('没存上，已经改回来了')
  })

  it('取消补打马上加 1；没存上勾和张数一起弹回', async () => {
    const { fake, store } = await readyStore(
      [habit('a', '背单词', ['2026-12-20', YDAY])],
      { left: 0, lastClaimDate: null },
    )
    fake.habits = [habit('a', '背单词', ['2026-12-20', YDAY])]
    // 先把本地 known 数据里昨天那条标成今天补的（recent 的创建时间）。
    const pending = deferred<HabitCheckinResult>()
    fake.api.checkin = (id, date, body) => {
      fake.calls.checkin.push({ id, date, body: { ...body } })
      return pending.promise
    }
    store.toggleCheckin('a', YDAY)
    expect(store.getSnapshot().cards?.left).toBe(1)
    expect(store.getSnapshot().habits[0]?.dates).not.toContain(YDAY)
    pending.reject(new NetworkError())
    await flush()
    expect(store.getSnapshot().cards?.left).toBe(0)
    expect(store.getSnapshot().habits[0]?.dates).toContain(YDAY)
    expect(store.getSnapshot().toast?.message).toBe('没存上，已经改回来了')
  })

  it('只剩 1 张连点两个不同的日子：第二个点的时候已经是 0 张，不能点', async () => {
    const { fake, store } = await readyStore(
      [
        habit('a', '甲', ['2026-12-20']),
        habit('b', '乙', ['2026-12-20']),
      ],
      { left: 1, lastClaimDate: null },
    )
    const first = deferred<HabitCheckinResult>()
    fake.api.checkin = (id, date, body) => {
      fake.calls.checkin.push({ id, date, body: { ...body } })
      return first.promise
    }
    store.toggleCheckin('a', YDAY)
    expect(store.getSnapshot().cards?.left).toBe(0)
    store.toggleCheckin('b', YDAY)
    expect(fake.calls.checkin).toHaveLength(1)
    expect(
      store.getSnapshot().habits.find((item) => item.id === 'b')?.dates,
    ).not.toContain(YDAY)
    expect(store.getSnapshot().cards?.left).toBe(0)
  })

  it('两台手机同时用：后台说没有了，弹回勾，写「没有补打卡了」', async () => {
    const { fake, store } = await readyStore(
      [habit('a', '甲', ['2026-12-20'])],
      { left: 1, lastClaimDate: null },
    )
    const gate = deferred<void>()
    const originalList = fake.api.list
    fake.api.list = async () => {
      await gate.promise
      return originalList()
    }
    fake.api.checkin = async (id, date, body) => {
      fake.calls.checkin.push({ id, date, body: { ...body } })
      fake.cards = { left: 0, lastClaimDate: null }
      throw new ApiError(400, 'INVALID_INPUT', '没有补打卡了')
    }
    store.toggleCheckin('a', YDAY)
    expect(store.getSnapshot().cards?.left).toBe(0)
    expect(store.getSnapshot().habits[0]?.dates).toContain(YDAY)
    await flush()
    expect(store.getSnapshot().habits[0]?.dates).not.toContain(YDAY)
    expect(store.getSnapshot().cards?.left).toBe(1)
    expect(store.getSnapshot().toast?.message).toBe('没有补打卡了')
    gate.resolve()
    await flush()
    expect(store.getSnapshot().cards?.left).toBe(0)
  })

  it('后台说不能补（第一次以前的不能补）时用后台的话', async () => {
    const { fake, store } = await readyStore(
      [habit('a', '甲', ['2026-12-25'])],
      { left: 2, lastClaimDate: null },
    )
    fake.api.checkin = async (id, date, body) => {
      fake.calls.checkin.push({ id, date, body: { ...body } })
      throw new ApiError(400, 'INVALID_INPUT', '第一次打卡以前的不能补')
    }
    store.toggleCheckin('a', '2026-12-26')
    await flush()
    expect(store.getSnapshot().toast?.message).toBe('第一次打卡以前的不能补')
    expect(store.getSnapshot().habits[0]?.dates).not.toContain('2026-12-26')
    expect(store.getSnapshot().cards?.left).toBe(2)
  })
})

describe('补打卡张数：重叠的请求安静以后自己对齐', () => {
  it('两个动张数的请求重叠、服务器做的先后和发的不一样：安静后拿一次列表对齐，不闪回、不变负', async () => {
    const { fake, store } = await readyStore(
      [
        habit('a', '取消补的', ['2026-12-20', YDAY]),
        habit('b', '补的', ['2026-12-20']),
      ],
      { left: 2, lastClaimDate: null },
    )
    const pending: Array<
      ReturnType<typeof deferred<HabitCheckinResult>>
    > = []
    fake.api.checkin = (id, date, body) => {
      fake.calls.checkin.push({ id, date, body: { ...body } })
      const next = deferred<HabitCheckinResult>()
      pending.push(next)
      return next.promise
    }
    const seenLeft: number[] = []
    const unsubscribe = store.subscribe(() => {
      const left = store.getSnapshot().cards?.left
      if (left !== undefined) seenLeft.push(left)
    })
    const listBefore = fake.calls.list

    store.toggleCheckin('a', YDAY)
    store.toggleCheckin('b', '2026-12-25')
    expect(store.getSnapshot().cards?.left).toBe(2)
    expect(fake.calls.checkin).toHaveLength(2)

    // 服务器先做 b（用掉 1 张），b 的回答先到。
    fake.cards = { left: 1, lastClaimDate: null }
    const bHabit = fake.habits.find((item) => item.id === 'b')!
    bHabit.dates = ['2026-12-20', '2026-12-25']
    bHabit.recent = [
      ...bHabit.recent,
      { date: '2026-12-25', createdAt: `${TODAY}T12:00:00+08:00` },
    ]
    pending[1]?.resolve({
      date: '2026-12-25',
      done: true,
      cards: { left: 1, lastClaimDate: null },
      awarded: false,
    })
    await flush()
    expect(store.getSnapshot().cards?.left).toBe(2)

    // 服务器再做 a（还回 1 张，最后剩 2 张），a 的回答晚到。
    fake.cards = { left: 2, lastClaimDate: null }
    const aHabit = fake.habits.find((item) => item.id === 'a')!
    aHabit.dates = ['2026-12-20']
    aHabit.recent = aHabit.recent.filter((entry) => entry.date !== YDAY)
    pending[0]?.resolve({
      date: YDAY,
      done: false,
      cards: { left: 2, lastClaimDate: null },
    })
    await flush()
    await flush()
    unsubscribe()

    expect(fake.calls.list).toBe(listBefore + 1)
    expect(store.getSnapshot().cards).toEqual({
      left: 2,
      lastClaimDate: null,
    })
    expect(seenLeft.every((left) => left >= 0)).toBe(true)
  })

  it('没重叠的单个请求回来就对齐，不多拿列表；没开补打卡也不多拿', async () => {
    const { fake, store } = await readyStore(
      [habit('a', '甲', ['2026-12-20'])],
      { left: 1, lastClaimDate: null },
    )
    const listBefore = fake.calls.list
    fake.api.checkin = async (id, date, body) => {
      fake.calls.checkin.push({ id, date, body: { ...body } })
      const target = fake.habits.find((item) => item.id === id)!
      target.dates = [...target.dates, date].sort()
      fake.cards = { left: 0, lastClaimDate: null }
      return {
        date,
        done: true,
        cards: { left: 0, lastClaimDate: null },
        awarded: false,
      }
    }
    store.toggleCheckin('a', YDAY)
    await flush()
    expect(store.getSnapshot().cards?.left).toBe(0)
    expect(fake.calls.list).toBe(listBefore)

    const off = await readyStore(
      [habit('a', '甲'), habit('b', '乙')],
      { left: 0, lastClaimDate: null },
      { ...DEFAULT_MAKEUP, on: false },
    )
    off.fake.api.checkin = async (id, date, body) => {
      off.fake.calls.checkin.push({ id, date, body: { ...body } })
      return {
        date,
        done: body.done,
        cards: { left: 0, lastClaimDate: null },
        awarded: false,
      }
    }
    const offListBefore = off.fake.calls.list
    off.store.toggleCheckin('a', TODAY)
    off.store.toggleCheckin('b', TODAY)
    await flush()
    await flush()
    expect(off.fake.calls.list).toBe(offListBefore)
  })

  it('自动对张数的列表还没回来又点了一下：等那一下回来再拿一次列表', async () => {
    const { fake, store } = await readyStore(
      [
        habit('a', '取消补的', ['2026-12-20', YDAY]),
        habit('b', '补的', ['2026-12-20']),
        habit('c', '再补的', ['2026-12-20']),
      ],
      { left: 3, lastClaimDate: null },
    )
    const pendingCheckins: Array<
      ReturnType<typeof deferred<HabitCheckinResult>>
    > = []
    fake.api.checkin = (id, date, body) => {
      fake.calls.checkin.push({ id, date, body: { ...body } })
      const next = deferred<HabitCheckinResult>()
      pendingCheckins.push(next)
      return next.promise
    }
    const originalList = fake.api.list
    const reconcileGate = deferred<void>()
    let listCalls = 0
    fake.api.list = async () => {
      listCalls += 1
      if (listCalls === 1) await reconcileGate.promise
      return originalList()
    }
    const listBefore = fake.calls.list

    store.toggleCheckin('a', YDAY)
    store.toggleCheckin('b', '2026-12-25')
    fake.cards = { left: 2, lastClaimDate: null }
    fake.habits.find((item) => item.id === 'a')!.dates = ['2026-12-20']
    fake.habits.find((item) => item.id === 'b')!.dates = [
      '2026-12-20',
      '2026-12-25',
    ]
    pendingCheckins[0]?.resolve({
      date: YDAY,
      done: false,
      cards: { left: 2, lastClaimDate: null },
    })
    pendingCheckins[1]?.resolve({
      date: '2026-12-25',
      done: true,
      cards: { left: 2, lastClaimDate: null },
      awarded: false,
    })
    await flush()
    expect(listCalls).toBe(1)

    // 对张数的列表还在路上又补了一天。
    store.toggleCheckin('c', '2026-12-25')
    expect(fake.calls.checkin).toHaveLength(3)
    fake.cards = { left: 1, lastClaimDate: null }
    fake.habits.find((item) => item.id === 'c')!.dates = [
      '2026-12-20',
      '2026-12-25',
    ]
    pendingCheckins[2]?.resolve({
      date: '2026-12-25',
      done: true,
      cards: { left: 1, lastClaimDate: null },
      awarded: false,
    })
    await flush()
    expect(listCalls).toBe(1)

    reconcileGate.resolve()
    await flush()
    await flush()
    expect(fake.calls.list).toBe(listBefore + 2)
    expect(store.getSnapshot().cards).toEqual({
      left: 1,
      lastClaimDate: null,
    })
  })

  it('对齐列表没拿成：先不反复拿，下次刷新再对齐', async () => {
    const { fake, store } = await readyStore(
      [
        habit('a', '取消补的', ['2026-12-20', YDAY]),
        habit('b', '补的', ['2026-12-20']),
      ],
      { left: 2, lastClaimDate: null },
    )
    const pending: Array<
      ReturnType<typeof deferred<HabitCheckinResult>>
    > = []
    fake.api.checkin = (id, date, body) => {
      fake.calls.checkin.push({ id, date, body: { ...body } })
      const next = deferred<HabitCheckinResult>()
      pending.push(next)
      return next.promise
    }
    const originalList = fake.api.list
    let failNext = true
    let listCalls = 0
    fake.api.list = async () => {
      listCalls += 1
      if (listCalls === 1 && failNext) {
        failNext = false
        throw new NetworkError()
      }
      return originalList()
    }
    const listBefore = fake.calls.list
    store.toggleCheckin('a', YDAY)
    store.toggleCheckin('b', '2026-12-25')
    fake.cards = { left: 2, lastClaimDate: null }
    fake.habits.find((item) => item.id === 'a')!.dates = ['2026-12-20']
    fake.habits.find((item) => item.id === 'b')!.dates = [
      '2026-12-20',
      '2026-12-25',
    ]
    pending[0]?.resolve({
      date: YDAY,
      done: false,
      cards: { left: 2, lastClaimDate: null },
    })
    pending[1]?.resolve({
      date: '2026-12-25',
      done: true,
      cards: { left: 2, lastClaimDate: null },
      awarded: false,
    })
    await flush()
    await flush()
    expect(listCalls).toBe(1)

    // 下次切回前台、联网时调用 refresh 再对齐。
    await store.refresh()
    expect(listCalls).toBe(2)
    expect(fake.calls.list).toBe(listBefore + 1)
    expect(store.getSnapshot().cards).toEqual({
      left: 2,
      lastClaimDate: null,
    })
  })
})

describe('补打卡领卡：连点、断网、回答丢了再点、过零点', () => {
  it('连点只领 1 张；领过了不能再领；过了零点又能领', async () => {
    const { fake, store } = await readyStore(
      [habit('a', '甲')],
      { left: 0, lastClaimDate: null },
    )
    const pending = deferred<{ cards: MakeupCards }>()
    fake.api.claim = (today) => {
      fake.calls.claim.push(today)
      return pending.promise
    }
    const first = store.claimCard()
    const second = store.claimCard()
    expect(fake.calls.claim).toHaveLength(1)
    expect(store.getSnapshot().cards).toEqual({
      left: 1,
      lastClaimDate: TODAY,
    })
    pending.resolve({ cards: { left: 1, lastClaimDate: TODAY } })
    await Promise.all([first, second])
    expect(store.getSnapshot().cards).toEqual({
      left: 1,
      lastClaimDate: TODAY,
    })
    expect(store.getSnapshot().toast?.message).toBe('领到 1 张补打卡')
    expect(await store.claimCard()).toBe(false)
    expect(fake.calls.claim).toHaveLength(1)

    // 过零点：昨天领过的不算今天领过。
    store.setToday('2026-12-29')
    fake.cards = { left: 1, lastClaimDate: TODAY }
    fake.api.claim = async (today) => {
      fake.calls.claim.push(today)
      fake.cards =
        fake.cards.lastClaimDate === today
          ? fake.cards
          : { left: fake.cards.left + 1, lastClaimDate: today }
      return { cards: clone(fake.cards) }
    }
    expect(await store.claimCard()).toBe(true)
    expect(store.getSnapshot().cards).toEqual({
      left: 2,
      lastClaimDate: '2026-12-29',
    })
  })

  it('回答丢了再点：只领 1 张（服务器一天最多一张）', async () => {
    const { fake, store } = await readyStore(
      [habit('a', '甲')],
      { left: 0, lastClaimDate: null },
    )
    const originalClaim = fake.api.claim
    fake.api.list = async () => {
      throw new NetworkError()
    }
    let lostOnce = true
    fake.api.claim = async (today) => {
      fake.calls.claim.push(today)
      const result = await originalClaim(today)
      if (lostOnce) {
        lostOnce = false
        throw new NetworkError()
      }
      return result
    }
    expect(await store.claimCard()).toBe(false)
    await flush()
    // 断网时先弹回，提示没存上；服务器其实已经给了 1 张。
    expect(store.getSnapshot().cards).toEqual({
      left: 0,
      lastClaimDate: null,
    })
    expect(store.getSnapshot().toast?.message).toBe('没存上，已经改回来了')
    // 网络回来后用户又点：只多 1 张，不是 2 张。
    expect(await store.claimCard()).toBe(true)
    expect(store.getSnapshot().cards).toEqual({
      left: 1,
      lastClaimDate: TODAY,
    })
    expect(fake.cards).toEqual({ left: 1, lastClaimDate: TODAY })
  })

  it('换人登录、退出再登录不留上一个人的张数，晚到的旧回答也不算', async () => {
    const { fake, store } = await readyStore(
      [habit('a', '甲的')],
      { left: 2, lastClaimDate: null },
    )
    const oldClaim = deferred<{ cards: MakeupCards }>()
    fake.api.claim = () => oldClaim.promise
    store.claimCard()
    expect(store.getSnapshot().cards?.left).toBe(3)
    store.setAuth(null)
    expect(store.getSnapshot()).toMatchObject({
      owner: null,
      habits: [],
      cards: null,
      toast: null,
    })
    fake.cards = { left: 0, lastClaimDate: null }
    store.setAuth('bob')
    store.setMakeup(MAKEUP_ON)
    await store.load()
    expect(store.getSnapshot().cards).toEqual({
      left: 0,
      lastClaimDate: null,
    })
    oldClaim.resolve({ cards: { left: 9, lastClaimDate: TODAY } })
    await flush()
    expect(store.getSnapshot().cards?.left).toBe(0)
    expect(store.getSnapshot().toast).toBeNull()
  })
})

describe('打满送卡：看后台的 awarded，取消今天收回并撤掉提示', () => {
  it('今天打满送了：提示出来；马上取消：卡收回，提示不再说送了', async () => {
    const dates = [
      '2026-12-22',
      '2026-12-23',
      '2026-12-24',
      '2026-12-25',
      '2026-12-26',
      YDAY,
    ]
    const { fake, store } = await readyStore(
      [habit('a', '阅读', dates)],
      { left: 0, lastClaimDate: null },
    )
    fake.api.checkin = async (id, date, body) => {
      fake.calls.checkin.push({ id, date, body: { ...body } })
      return body.done
        ? {
            date,
            done: true,
            cards: { left: 1, lastClaimDate: null },
            awarded: true,
          }
        : { date, done: false, cards: { left: 0, lastClaimDate: null } }
    }
    store.toggleCheckin('a', TODAY)
    await flush()
    expect(store.getSnapshot().cards?.left).toBe(1)
    expect(store.getSnapshot().toast?.message).toBe(
      '打满 7 天，送你 1 张补打卡',
    )
    expect(store.getSnapshot().toast?.actionLabel).toBe('知道了')

    store.toggleCheckin('a', TODAY)
    await flush()
    expect(store.getSnapshot().cards?.left).toBe(0)
    expect(store.getSnapshot().toast).toBeNull()
  })

  it('补打凑满的不送：awarded 是假，即使连续天数刚好是 7 也不出提示', async () => {
    const dates = [
      '2026-12-21',
      '2026-12-22',
      '2026-12-23',
      '2026-12-24',
      '2026-12-25',
      '2026-12-26',
      TODAY,
    ]
    const { fake, store } = await readyStore(
      [habit('a', '阅读', dates)],
      { left: 1, lastClaimDate: null },
    )
    fake.api.checkin = async (id, date, body) => {
      fake.calls.checkin.push({ id, date, body: { ...body } })
      return {
        date,
        done: body.done,
        cards: { left: body.done ? 0 : 1, lastClaimDate: null },
        awarded: false,
      }
    }
    store.toggleCheckin('a', YDAY)
    await flush()
    expect(store.getSnapshot().cards?.left).toBe(0)
    expect(store.getSnapshot().toast).toBeNull()
  })

  it('另一台手机取消了今天、把送的卡收回：这边刷新到以后，送卡提示一起收掉', async () => {
    const dates = [
      '2026-12-22',
      '2026-12-23',
      '2026-12-24',
      '2026-12-25',
      '2026-12-26',
      YDAY,
    ]
    const { fake, store } = await readyStore(
      [habit('a', '阅读', dates)],
      { left: 0, lastClaimDate: null },
    )
    fake.api.checkin = async (id, date, body) => {
      fake.calls.checkin.push({ id, date, body: { ...body } })
      const target = fake.habits.find((item) => item.id === id)!
      target.dates = [...target.dates, date].sort()
      target.recent = [
        ...target.recent,
        { date, createdAt: `${TODAY}T12:00:00+08:00` },
      ]
      fake.cards = { left: 1, lastClaimDate: null }
      return {
        date,
        done: true,
        cards: { left: 1, lastClaimDate: null },
        awarded: true,
      }
    }
    store.toggleCheckin('a', TODAY)
    await flush()
    expect(store.getSnapshot().cards?.left).toBe(1)
    expect(store.getSnapshot().toast?.message).toBe(
      '打满 7 天，送你 1 张补打卡',
    )

    // 另一台手机取消了今天，送的卡收回。
    const target = fake.habits.find((item) => item.id === 'a')!
    target.dates = target.dates.filter((date) => date !== TODAY)
    target.recent = target.recent.filter((entry) => entry.date !== TODAY)
    fake.cards = { left: 0, lastClaimDate: null }
    await store.refresh()
    expect(store.getSnapshot().cards?.left).toBe(0)
    expect(store.getSnapshot().toast).toBeNull()
  })
})
