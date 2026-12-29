import { describe, expect, it } from 'vitest'
import {
  duplicateHabitMessage,
  habitLimitMessage,
} from '../../../shared/schemas/habit.ts'
import type {
  HabitDto,
  HabitStatus,
  MakeupCards,
} from '../../../shared/schemas/index.ts'
import { ApiError, NetworkError } from '../../lib/api'
import type { HabitsApi } from './habitsApi'
import { createHabitsStore } from './habitsStore'
import { habitStreak } from './habitForm'

const TODAY = '2026-12-28'

function habit(
  id: string,
  name: string,
  status: HabitStatus = 'active',
  dates: string[] = [],
): HabitDto {
  return { id, name, status, dates, recent: [] }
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

function createFakeApi(
  initialHabits: HabitDto[],
  initialCards: MakeupCards = { left: 0, lastClaimDate: null },
) {
  let habits = clone(initialHabits)
  let cards = clone(initialCards)
  const deleted = new Map<string, { habit: HabitDto; nulls: number }>()
  const calls = {
    create: [] as Array<{ id: string; name: string }>,
    update: [] as Array<{
      id: string
      input: { name?: string; status?: HabitStatus }
    }>,
    reorder: [] as string[][],
    remove: [] as string[],
    restore: [] as string[],
    checkin: [] as Array<{
      id: string
      date: string
      body: { done: boolean; today: string }
    }>,
  }

  const api: HabitsApi = {
    async list() {
      return { habits: clone(habits), cards: clone(cards) }
    },
    async create(input) {
      calls.create.push({ id: input.id, name: input.name })
      const existing = habits.find((item) => item.id === input.id)
      if (existing) return { habit: clone(existing) }
      if (habits.some((item) => item.name === input.name)) {
        throw new ApiError(
          400,
          'INVALID_INPUT',
          duplicateHabitMessage(input.name),
        )
      }
      const created = habit(input.id, input.name)
      const active = habits.filter((item) => item.status === 'active')
      const paused = habits.filter((item) => item.status === 'paused')
      habits = [...active, created, ...paused]
      return { habit: clone(created) }
    },
    async update(id, input) {
      calls.update.push({ id, input: { ...input } })
      const index = habits.findIndex((item) => item.id === id)
      if (index === -1) {
        throw new ApiError(404, 'NOT_FOUND', '找不到这个习惯')
      }
      const previous = habits[index]
      if (!previous) throw new ApiError(404, 'NOT_FOUND', '找不到这个习惯')
      if (
        input.name !== undefined &&
        habits.some(
          (item) => item.id !== id && item.name === input.name,
        )
      ) {
        throw new ApiError(
          400,
          'INVALID_INPUT',
          duplicateHabitMessage(input.name),
        )
      }
      const next: HabitDto = {
        ...previous,
        name: input.name ?? previous.name,
        status: input.status ?? previous.status,
      }
      let nextHabits = habits.map((item) => (item.id === id ? next : item))
      if (previous.status !== next.status) {
        const others = nextHabits.filter((item) => item.id !== id)
        const active = others.filter((item) => item.status === 'active')
        const paused = others.filter((item) => item.status === 'paused')
        nextHabits =
          next.status === 'active'
            ? [...active, next, ...paused]
            : [...active, ...paused, next]
      }
      habits = nextHabits
      return { habit: clone(next) }
    },
    async reorder(ids) {
      calls.reorder.push([...ids])
      const active = habits.filter((item) => item.status === 'active')
      if (
        active.length !== ids.length ||
        ids.some((id) => !active.some((item) => item.id === id))
      ) {
        throw new ApiError(
          409,
          'INVALID_INPUT',
          '习惯有变化，刷新一下再排',
        )
      }
      const byId = new Map(active.map((item) => [item.id, item]))
      const ordered = ids
        .map((id) => byId.get(id))
        .filter((item): item is HabitDto => item !== undefined)
      const paused = habits.filter((item) => item.status === 'paused')
      habits = [...ordered, ...paused]
      return { ok: true }
    },
    async remove(id) {
      calls.remove.push(id)
      const index = habits.findIndex((item) => item.id === id)
      if (index === -1) {
        throw new ApiError(404, 'NOT_FOUND', '找不到这个习惯')
      }
      const [removed] = habits.splice(index, 1)
      if (removed) deleted.set(id, { habit: clone(removed), nulls: index })
      return { ok: true }
    },
    async restore(id) {
      calls.restore.push(id)
      const entry = deleted.get(id)
      if (!entry) {
        throw new ApiError(404, 'NOT_FOUND', '找不到这个习惯')
      }
      if (habits.some((item) => item.name === entry.habit.name)) {
        throw new ApiError(
          400,
          'INVALID_INPUT',
          duplicateHabitMessage(entry.habit.name),
        )
      }
      if (habits.length >= 10) {
        throw new ApiError(400, 'INVALID_INPUT', habitLimitMessage())
      }
      deleted.delete(id)
      habits.splice(Math.min(entry.nulls, habits.length), 0, entry.habit)
      return { habit: clone(entry.habit) }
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
    deleted,
  }
}

describe('取数：列表、先显示后保存、乱序和弹回', () => {
  it('列表取回来按进行中、暂停的排好；打卡先显示，连续天数跟着变', async () => {
    const fake = createFakeApi([
      habit('a', '背单词'),
      habit('p', '练字', 'paused', ['2026-12-27']),
    ])
    const store = createHabitsStore({
      api: fake.api,
      initialToday: TODAY,
    })
    store.setAuth('alice')
    await store.load()
    expect(store.getSnapshot().status).toBe('ready')
    expect(store.getSnapshot().habits.map((item) => item.id)).toEqual([
      'a',
      'p',
    ])
    store.toggleCheckin('a', TODAY)
    expect(store.getSnapshot().habits[0]?.dates).toEqual([TODAY])
    expect(
      habitStreak(store.getSnapshot().habits[0]!, TODAY).current,
    ).toBe(1)
    await flush()
    expect(store.getSnapshot().habits[0]?.dates).toEqual([TODAY])
  })

  it('过了零点：用设置的新今天去打卡', async () => {
    const fake = createFakeApi([habit('a', '背单词')])
    const store = createHabitsStore({
      api: fake.api,
      initialToday: '2026-12-28',
    })
    store.setAuth('alice')
    await store.load()
    store.setToday('2026-12-29')
    store.toggleCheckin('a', '2026-12-29')
    await flush()
    expect(fake.calls.checkin[0]?.body.today).toBe('2026-12-29')
    expect(store.getSnapshot().habits[0]?.dates).toEqual(['2026-12-29'])
  })

  it('连着点同一个：界面跟最后一次点的一样，服务器也收到最后那一下', async () => {
    const fake = createFakeApi([habit('a', '背单词')])
    const store = createHabitsStore({
      api: fake.api,
      initialToday: TODAY,
    })
    store.setAuth('alice')
    await store.load()

    const pending: Array<ReturnType<typeof deferred<Awaited<ReturnType<HabitsApi['checkin']>>>>> = []
    fake.api.checkin = (id, date, body) => {
      fake.calls.checkin.push({ id, date, body: { ...body } })
      const next = deferred<Awaited<ReturnType<HabitsApi['checkin']>>>()
      pending.push(next)
      return next.promise
    }

    store.toggleCheckin('a', TODAY)
    expect(store.getSnapshot().habits[0]?.dates).toEqual([TODAY])
    store.toggleCheckin('a', TODAY)
    expect(store.getSnapshot().habits[0]?.dates).toEqual([])
    store.toggleCheckin('a', TODAY)
    expect(store.getSnapshot().habits[0]?.dates).toEqual([TODAY])
    expect(fake.calls.checkin).toHaveLength(1)
    expect(fake.calls.checkin[0]?.body.done).toBe(true)

    pending[0]?.resolve({
      date: TODAY,
      done: true,
      cards: { left: 0, lastClaimDate: null },
    })
    await flush()
    expect(fake.calls.checkin).toHaveLength(2)
    expect(fake.calls.checkin[1]?.body.done).toBe(true)
    expect(store.getSnapshot().habits[0]?.dates).toEqual([TODAY])

    pending[1]?.resolve({
      date: TODAY,
      done: true,
      cards: { left: 0, lastClaimDate: null },
    })
    await flush()
    expect(store.getSnapshot().habits[0]?.dates).toEqual([TODAY])
    expect(store.getSnapshot().toast).toBeNull()
  })

  it('同时点几个：慢的旧回答不盖掉别的，没存上只弹回那一个', async () => {
    const fake = createFakeApi([habit('a', '背单词'), habit('b', '阅读')])
    const store = createHabitsStore({
      api: fake.api,
      initialToday: TODAY,
    })
    store.setAuth('alice')
    await store.load()
    const pending = new Map<
      string,
      ReturnType<typeof deferred<Awaited<ReturnType<HabitsApi['checkin']>>>>
    >()
    fake.api.checkin = (id, date, body) => {
      fake.calls.checkin.push({ id, date, body: { ...body } })
      const next = deferred<Awaited<ReturnType<HabitsApi['checkin']>>>()
      pending.set(id, next)
      return next.promise
    }
    store.toggleCheckin('a', TODAY)
    store.toggleCheckin('b', TODAY)
    expect(store.getSnapshot().habits.map((item) => item.dates)).toEqual([
      [TODAY],
      [TODAY],
    ])
    // b 的回先到、a 的回后到而且失败：只弹回 a。
    pending.get('b')?.resolve({
      date: TODAY,
      done: true,
      cards: { left: 1, lastClaimDate: null },
    })
    await flush()
    pending.get('a')?.reject(new NetworkError())
    await flush()
    const snapshot = store.getSnapshot()
    expect(snapshot.habits.find((item) => item.id === 'a')?.dates).toEqual([])
    expect(snapshot.habits.find((item) => item.id === 'b')?.dates).toEqual([
      TODAY,
    ])
    expect(snapshot.cards?.left).toBe(1)
    expect(snapshot.toast).toEqual({
      key: expect.any(Number),
      kind: 'notice',
      message: '没存上，已经改回来了',
      actionLabel: '知道了',
    })
  })

  it('中途重新拿到的旧列表、晚到的列表都不能把刚点的盖掉', async () => {
    const fake = createFakeApi([habit('a', '背单词')])
    const store = createHabitsStore({
      api: fake.api,
      initialToday: TODAY,
    })
    store.setAuth('alice')
    await store.load()
    const checkinDeferred = deferred<Awaited<ReturnType<HabitsApi['checkin']>>>()
    fake.api.checkin = (id, date, body) => {
      fake.calls.checkin.push({ id, date, body: { ...body } })
      return checkinDeferred.promise
    }
    const fetched = deferred<Awaited<ReturnType<HabitsApi['list']>>>()
    fake.api.list = () => fetched.promise

    store.toggleCheckin('a', TODAY)
    const refreshing = store.refresh()
    checkinDeferred.resolve({
      date: TODAY,
      done: true,
      cards: { left: 2, lastClaimDate: null },
    })
    await flush()
    expect(store.getSnapshot().habits[0]?.dates).toEqual([TODAY])
    expect(store.getSnapshot().cards?.left).toBe(2)

    // 这份列表是在打卡之前发的请求，回来时还没有今天这一笔。
    fetched.resolve({
      habits: [habit('a', '背单词')],
      cards: { left: 0, lastClaimDate: null },
    })
    await refreshing
    expect(store.getSnapshot().habits[0]?.dates).toEqual([TODAY])
    expect(store.getSnapshot().cards?.left).toBe(2)
  })
})

describe('新建：没存上再点、改了名字再点都用同一个 id', () => {
  it('第一次其实存上了但回应丢了，改名再存只留一条新的名字', async () => {
    const fake = createFakeApi([])
    const store = createHabitsStore({
      api: fake.api,
      initialToday: TODAY,
    })
    store.setAuth('alice')
    await store.load()

    const originalCreate = fake.api.create
    let first = true
    fake.api.create = async (input) => {
      if (first) {
        first = false
        await originalCreate(input)
        throw new NetworkError()
      }
      return originalCreate(input)
    }
    await expect(
      store.createHabit({ id: '11111111-1111-4111-8111-111111111111', name: '旧名' }),
    ).rejects.toBeInstanceOf(NetworkError)
    const saved = await store.createHabit({
      id: '11111111-1111-4111-8111-111111111111',
      name: '新名',
    })
    expect(saved.name).toBe('新名')
    expect(fake.calls.create.map((item) => item.id)).toEqual([
      '11111111-1111-4111-8111-111111111111',
      '11111111-1111-4111-8111-111111111111',
    ])
    expect(store.getSnapshot().habits.map((item) => item.name)).toEqual([
      '新名',
    ])
    expect(fake.calls.update).toEqual([
      {
        id: '11111111-1111-4111-8111-111111111111',
        input: { name: '新名' },
      },
    ])
  })
})

describe('排序：没存上回服务器顺序，连着挪两次顺序对', () => {
  it('回 409（别的设备加了一个）：回到服务器现在的顺序，有提示，不留半截', async () => {
    const fake = createFakeApi([
      habit('a', '背单词'),
      habit('b', '阅读'),
      habit('c', '练字'),
    ])
    const store = createHabitsStore({
      api: fake.api,
      initialToday: TODAY,
    })
    store.setAuth('alice')
    await store.load()
    fake.api.reorder = async () => {
      throw new ApiError(409, 'INVALID_INPUT', '习惯有变化，刷新一下再排')
    }
    // 另一台设备加了一个 d，服务器现在的顺序是 a b c d。
    fake.habits = [
      habit('a', '背单词'),
      habit('b', '阅读'),
      habit('c', '练字'),
      habit('d', '跑步'),
    ]
    store.moveActive(0, 2)
    expect(store.getSnapshot().habits.map((item) => item.id)).toEqual([
      'b',
      'c',
      'a',
    ])
    await flush()
    await flush()
    const snapshot = store.getSnapshot()
    expect(snapshot.habits.map((item) => item.id)).toEqual([
      'a',
      'b',
      'c',
      'd',
    ])
    expect(snapshot.toast?.message).toBe('没存上，已经改回来了')
  })

  it('连着挪两次：每次都先显示，最后服务器和界面都是最后的顺序', async () => {
    const fake = createFakeApi([
      habit('a', '背单词'),
      habit('b', '阅读'),
      habit('c', '练字'),
    ])
    const store = createHabitsStore({
      api: fake.api,
      initialToday: TODAY,
    })
    store.setAuth('alice')
    await store.load()
    const pending: Array<
      ReturnType<typeof deferred<{ ok: true }>>
    > = []
    fake.api.reorder = (ids) => {
      fake.calls.reorder.push([...ids])
      const next = deferred<{ ok: true }>()
      pending.push(next)
      return next.promise
    }
    store.moveActive(0, 2)
    store.moveActive(0, 1)
    expect(store.getSnapshot().habits.map((item) => item.id)).toEqual([
      'c',
      'b',
      'a',
    ])
    expect(fake.calls.reorder).toEqual([['b', 'c', 'a']])
    // 排序没回来时列表刷新一次，不能跳、不能盖掉本地顺序。
    fake.api.list = async () => ({
      habits: [
        habit('a', '背单词'),
        habit('b', '阅读'),
        habit('c', '练字'),
      ],
      cards: { left: 0, lastClaimDate: null },
    })
    await store.refresh()
    expect(store.getSnapshot().habits.map((item) => item.id)).toEqual([
      'c',
      'b',
      'a',
    ])
    pending[0]?.resolve({ ok: true })
    await flush()
    expect(fake.calls.reorder).toEqual([
      ['b', 'c', 'a'],
      ['c', 'b', 'a'],
    ])
    pending[1]?.resolve({ ok: true })
    await flush()
    expect(store.getSnapshot().habits.map((item) => item.id)).toEqual([
      'c',
      'b',
      'a',
    ])
    expect(store.getSnapshot().toast).toBeNull()
  })

  it('列表刷新回来时按服务器现在的顺序显示（没有排序时）', async () => {
    const fake = createFakeApi([habit('a', '背单词'), habit('b', '阅读')])
    const store = createHabitsStore({
      api: fake.api,
      initialToday: TODAY,
    })
    store.setAuth('alice')
    await store.load()
    fake.habits = [habit('b', '阅读'), habit('a', '背单词')]
    await store.refresh()
    expect(store.getSnapshot().habits.map((item) => item.id)).toEqual([
      'b',
      'a',
    ])
  })
})

describe('删除和撤销：5 秒内又删另一个，撤销的是最后那个', () => {
  it('两个都删掉，撤销只把最后删的放回原来的位置', async () => {
    const fake = createFakeApi([
      habit('a', '背单词'),
      habit('b', '阅读'),
      habit('c', '练字'),
    ])
    const store = createHabitsStore({
      api: fake.api,
      initialToday: TODAY,
    })
    store.setAuth('alice')
    await store.load()
    store.deleteHabit('b')
    store.deleteHabit('a')
    expect(store.getSnapshot().habits.map((item) => item.id)).toEqual(['c'])
    expect(store.getSnapshot().toast?.actionLabel).toBe('撤销')
    await flush()
    store.toastAction()
    await flush()
    expect(fake.calls.restore).toEqual(['a'])
    expect(store.getSnapshot().habits.map((item) => item.id)).toEqual([
      'a',
      'c',
    ])
    expect(store.getSnapshot().toast).toBeNull()
  })

  it('撤销时满了 10 个或有了同名：把服务器的话显示出来', async () => {
    const initial = Array.from({ length: 10 }, (_, index) =>
      habit(`h${index}`, `习惯 ${index}`),
    )
    const fake = createFakeApi(initial)
    const store = createHabitsStore({
      api: fake.api,
      initialToday: TODAY,
    })
    store.setAuth('alice')
    await store.load()
    store.deleteHabit('h0')
    await flush()
    // 另一台设备趁这 5 秒里加满了 10 个。
    fake.habits = Array.from({ length: 10 }, (_, index) =>
      habit(`h${index + 1}`, `习惯 ${index + 1}`),
    )
    store.toastAction()
    await flush()
    await flush()
    expect(store.getSnapshot().habits.some((item) => item.id === 'h0')).toBe(
      false,
    )
    expect(store.getSnapshot().toast?.message).toBe(habitLimitMessage())

    const fake2 = createFakeApi([habit('x', '背单词'), habit('y', '阅读')])
    const store2 = createHabitsStore({
      api: fake2.api,
      initialToday: TODAY,
    })
    store2.setAuth('alice')
    await store2.load()
    store2.deleteHabit('x')
    await flush()
    fake2.habits = [...fake2.habits, habit('z', '背单词')]
    store2.toastAction()
    await flush()
    await flush()
    expect(store2.getSnapshot().toast?.message).toBe(
      duplicateHabitMessage('背单词'),
    )
  })
})

describe('暂停和继续、换人退出', () => {
  it('继续以后排到进行中的最后；没存上弹回「暂停的」原来的位置并提示', async () => {
    const fake = createFakeApi([
      habit('a', '背单词'),
      habit('b', '阅读'),
      habit('p1', '练字', 'paused'),
      habit('p2', '跑步', 'paused'),
    ])
    const store = createHabitsStore({
      api: fake.api,
      initialToday: TODAY,
    })
    store.setAuth('alice')
    await store.load()
    await store.resumeHabit('p1')
    expect(store.getSnapshot().habits.map((item) => item.id)).toEqual([
      'a',
      'b',
      'p1',
      'p2',
    ])
    expect(
      store.getSnapshot().habits.find((item) => item.id === 'p1')?.status,
    ).toBe('active')

    fake.api.update = async () => {
      throw new NetworkError()
    }
    const result = await store.resumeHabit('p2')
    expect(result).toBe(false)
    expect(store.getSnapshot().habits.map((item) => item.id)).toEqual([
      'a',
      'b',
      'p1',
      'p2',
    ])
    expect(
      store.getSnapshot().habits.find((item) => item.id === 'p2')?.status,
    ).toBe('paused')
    expect(store.getSnapshot().toast?.message).toBe('没存上，已经改回来了')
  })

  it('换人登录、退出以后不留上一个人的习惯，旧回应也不再改列表', async () => {
    const fake = createFakeApi([habit('a', '上一个人的习惯')])
    const store = createHabitsStore({
      api: fake.api,
      initialToday: TODAY,
    })
    store.setAuth('alice')
    await store.load()
    expect(store.getSnapshot().habits).toHaveLength(1)

    const pending = deferred<Awaited<ReturnType<HabitsApi['checkin']>>>()
    fake.api.checkin = () => pending.promise
    store.toggleCheckin('a', TODAY)
    store.setAuth('bob')
    expect(store.getSnapshot()).toMatchObject({
      owner: 'bob',
      status: 'loading',
      habits: [],
      cards: null,
      toast: null,
    })
    pending.resolve({
      date: TODAY,
      done: true,
      cards: { left: 1, lastClaimDate: null },
    })
    await flush()
    expect(store.getSnapshot().habits).toEqual([])
    expect(store.getSnapshot().cards).toBeNull()

    store.setAuth('alice')
    fake.api.list = async () => ({
      habits: [habit('a', '上一个人的习惯')],
      cards: { left: 1, lastClaimDate: null },
    })
    await store.load()
    store.setAuth(null)
    expect(store.getSnapshot().owner).toBeNull()
    expect(store.getSnapshot().habits).toEqual([])
    expect(store.getSnapshot().cards).toBeNull()
    expect(store.getSnapshot().toast).toBeNull()
  })

  it('先显示时 recent 也跟着变：打今天或补昨天都马上多一条，取消和没存上都弹回', async () => {
    const yesterday = '2026-12-27'
    const existing = {
      ...habit('a', '背单词'),
      dates: [yesterday],
      recent: [
        {
          date: yesterday,
          createdAt: '2026-12-27T10:00:00+08:00',
        },
      ],
    }
    const fake = createFakeApi([existing])
    const store = createHabitsStore({
      api: fake.api,
      initialToday: TODAY,
    })
    store.setAuth('alice')
    await store.load()

    store.toggleCheckin('a', TODAY)
    const optimistic = store.getSnapshot().habits[0]?.recent ?? []
    expect(optimistic.map((entry) => entry.date)).toEqual([yesterday, TODAY])
    const createdToday = optimistic.find((entry) => entry.date === TODAY)
    expect(createdToday?.createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T/)

    // 取消昨天：日期和 recent 一起没了；再打昨天：马上补回来。
    store.toggleCheckin('a', yesterday)
    expect(store.getSnapshot().habits[0]?.dates).toEqual([TODAY])
    expect(
      store.getSnapshot().habits[0]?.recent.map((entry) => entry.date),
    ).toEqual([TODAY])
    store.toggleCheckin('a', yesterday)
    expect(store.getSnapshot().habits[0]?.dates).toEqual([yesterday, TODAY])
    expect(
      store.getSnapshot().habits[0]?.recent.map((entry) => entry.date),
    ).toEqual([yesterday, TODAY])
    await flush()

    // 没存上：打卡和 recent 一起弹回服务器上的样子。
    fake.api.checkin = async () => {
      throw new NetworkError()
    }
    store.toggleCheckin('a', TODAY)
    await flush()
    expect(store.getSnapshot().habits[0]?.dates).toEqual([yesterday, TODAY])
    expect(
      store.getSnapshot().habits[0]?.recent.map((entry) => entry.date),
    ).toEqual([yesterday, TODAY])
    expect(store.getSnapshot().toast?.message).toBe('没存上，已经改回来了')
  })
})
