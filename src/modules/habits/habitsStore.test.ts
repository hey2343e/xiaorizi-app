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
import type { HabitCheckinResult, HabitsListResult } from './habitsApi'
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
    claim: [] as string[],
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
    fake.cards = { left: 1, lastClaimDate: null }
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

describe('撤销提示不被别的提示顶掉', () => {
  it('撤销在的时候来的提示先等着；点过撤销以后再出，只留最新一条', async () => {
    const fake = createFakeApi([habit('a', '甲'), habit('b', '乙')])
    const store = createHabitsStore({ api: fake.api, initialToday: TODAY })
    store.setAuth('alice')
    await store.load()

    store.deleteHabit('a')
    await flush()
    const undoKey = store.getSnapshot().toast?.key
    expect(store.getSnapshot().toast?.actionLabel).toBe('撤销')

    fake.api.checkin = async () => {
      throw new NetworkError()
    }
    store.toggleCheckin('b', TODAY)
    await flush()
    expect(store.getSnapshot().toast?.actionLabel).toBe('撤销')
    expect(store.getSnapshot().toast?.message).toBe('已删除')

    fake.api.checkin = async () => {
      throw new ApiError(400, 'INVALID_INPUT', '没有补打卡了')
    }
    store.toggleCheckin('b', TODAY)
    await flush()
    expect(store.getSnapshot().toast?.key).toBe(undoKey)
    expect(store.getSnapshot().toast?.actionLabel).toBe('撤销')

    store.toastAction()
    await flush()
    expect(store.getSnapshot().toast?.message).toBe('没有补打卡了')
    expect(store.getSnapshot().habits.some((item) => item.id === 'a')).toBe(
      true,
    )
  })

  it('撤销到时间自动消失以后，等着的提示才出；那时不能再撤销', async () => {
    const fake = createFakeApi([habit('a', '甲'), habit('b', '乙')])
    const store = createHabitsStore({ api: fake.api, initialToday: TODAY })
    store.setAuth('alice')
    await store.load()

    store.deleteHabit('a')
    await flush()
    const undoKey = store.getSnapshot().toast?.key
    fake.api.checkin = async () => {
      throw new NetworkError()
    }
    store.toggleCheckin('b', TODAY)
    await flush()
    expect(store.getSnapshot().toast?.actionLabel).toBe('撤销')

    store.dismissToast(undoKey)
    expect(store.getSnapshot().toast?.message).toBe('没存上，已经改回来了')
    expect(store.getSnapshot().toast?.actionLabel).toBe('知道了')
    expect(store.getSnapshot().habits.some((item) => item.id === 'a')).toBe(
      false,
    )
  })

  it('撤销时又删了另一个：换成最后删的那个，等着的提示继续等', async () => {
    const fake = createFakeApi([
      habit('a', '甲'),
      habit('b', '乙'),
      habit('c', '丙'),
    ])
    const store = createHabitsStore({ api: fake.api, initialToday: TODAY })
    store.setAuth('alice')
    await store.load()

    store.deleteHabit('a')
    await flush()
    fake.api.checkin = async () => {
      throw new NetworkError()
    }
    store.toggleCheckin('c', TODAY)
    await flush()
    store.deleteHabit('b')
    expect(store.getSnapshot().toast?.actionLabel).toBe('撤销')
    store.toastAction()
    await flush()
    expect(fake.calls.restore).toEqual(['b'])
    expect(store.getSnapshot().habits.map((item) => item.id)).toEqual([
      'b',
      'c',
    ])
    expect(store.getSnapshot().toast?.message).toBe('没存上，已经改回来了')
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

describe('三、返工必须修：退出再登录、删除、连点、改名顺序、旧列表', () => {
  it('1. 同一个人退出再登录（不刷新）：旧列表、撤销提示、没发完的都作废，重新拿列表', async () => {
    const fake = createFakeApi([habit('a', '旧的'), habit('b', '要删的')])
    const originalList = fake.api.list
    let listCalls = 0
    fake.api.list = async () => {
      listCalls += 1
      return originalList()
    }
    const store = createHabitsStore({ api: fake.api, initialToday: TODAY })
    store.setAuth('alice')
    await store.load()
    expect(listCalls).toBe(1)

    const oldCheckin = deferred<HabitCheckinResult>()
    fake.api.checkin = () => oldCheckin.promise
    store.toggleCheckin('a', TODAY)
    store.deleteHabit('b')
    await flush()
    expect(store.getSnapshot().toast?.actionLabel).toBe('撤销')

    store.setAuth(null)
    expect(store.getSnapshot()).toMatchObject({
      owner: null,
      status: 'loading',
      habits: [],
      cards: null,
      toast: null,
    })

    // 退出后服务器上变了，同一个人再登录要重新拿，不留旧的。
    fake.habits = [habit('a', '退出后改的')]
    fake.cards = { left: 2, lastClaimDate: null }
    store.setAuth('alice')
    expect(store.getSnapshot()).toMatchObject({
      owner: 'alice',
      status: 'loading',
      habits: [],
      toast: null,
    })
    await store.load()
    expect(listCalls).toBe(2)
    expect(store.getSnapshot().habits.map((item) => item.name)).toEqual([
      '退出后改的',
    ])
    expect(store.getSnapshot().cards?.left).toBe(2)
    expect(store.getSnapshot().toast).toBeNull()

    // 上一个人没发完的旧回应晚到，也不能改新登录后的列表。
    oldCheckin.resolve({
      date: TODAY,
      done: true,
      cards: { left: 9, lastClaimDate: null },
    })
    await flush()
    expect(store.getSnapshot().habits[0]?.dates).toEqual([])
    expect(store.getSnapshot().cards?.left).toBe(2)
  })

  it('2. 发出删除以后还没回来就刷新：任何列表都不能把它放回来；删成功也不消失', async () => {
    const fake = createFakeApi([habit('a', '甲'), habit('b', '乙')])
    const originalList = fake.api.list
    let listCalls = 0
    const staleList = deferred<HabitsListResult>()
    fake.api.list = () => {
      listCalls += 1
      if (listCalls === 1) return originalList()
      return staleList.promise
    }
    const removeDone = deferred<{ ok: true }>()
    fake.api.remove = () => removeDone.promise
    const store = createHabitsStore({ api: fake.api, initialToday: TODAY })
    store.setAuth('alice')
    await store.load()

    store.deleteHabit('a')
    expect(store.getSnapshot().habits.map((item) => item.id)).toEqual(['b'])
    const refreshing = store.refresh()
    staleList.resolve({
      habits: [habit('a', '甲'), habit('b', '乙')],
      cards: { left: 0, lastClaimDate: null },
    })
    await refreshing
    expect(store.getSnapshot().habits.map((item) => item.id)).toEqual(['b'])

    removeDone.resolve({ ok: true })
    await flush()
    expect(store.getSnapshot().habits.map((item) => item.id)).toEqual(['b'])
    // 删除成功后服务器列表可能还有晚到的旧副本，也不能放回来。
    await store.refresh()
    expect(store.getSnapshot().habits.map((item) => item.id)).toEqual(['b'])
  })

  it('3. 连点打卡中间一次没成：后面点的接着发最后一次，不闪回；最后一次没成才弹回服务器样子', async () => {
    const fake = createFakeApi([habit('a', '背单词')])
    const store = createHabitsStore({ api: fake.api, initialToday: TODAY })
    store.setAuth('alice')
    await store.load()
    const pending: Array<ReturnType<typeof deferred<HabitCheckinResult>>> = []
    fake.api.checkin = (id, date, body) => {
      fake.calls.checkin.push({ id, date, body: { ...body } })
      const next = deferred<HabitCheckinResult>()
      pending.push(next)
      return next.promise
    }

    store.toggleCheckin('a', TODAY)
    store.toggleCheckin('a', TODAY)
    store.toggleCheckin('a', TODAY)
    expect(store.getSnapshot().habits[0]?.dates).toEqual([TODAY])
    expect(fake.calls.checkin).toHaveLength(1)

    // 中间这一次出错，后面还有点的：不弹回、不提示，接着发最后那一次。
    pending[0]?.reject(new NetworkError())
    await flush()
    expect(store.getSnapshot().habits[0]?.dates).toEqual([TODAY])
    expect(store.getSnapshot().toast).toBeNull()
    expect(fake.calls.checkin).toHaveLength(2)
    expect(fake.calls.checkin[1]?.body.done).toBe(true)

    // 最后一次也没存上：弹回服务器真的样子。
    pending[1]?.reject(new NetworkError())
    await flush()
    expect(store.getSnapshot().habits[0]?.dates).toEqual([])
    expect(store.getSnapshot().toast?.message).toBe('没存上，已经改回来了')
  })

  it('4. 改名 B 慢再改名 C 快：旧的回答不盖新的，同一习惯的修改排队发；暂停继续也一样', async () => {
    const fake = createFakeApi([habit('a', '甲'), habit('b', '乙')])
    const store = createHabitsStore({ api: fake.api, initialToday: TODAY })
    store.setAuth('alice')
    await store.load()

    const pending: Array<
      ReturnType<typeof deferred<{ habit: HabitDto }>>
    > = []
    fake.api.update = (id, input) => {
      fake.calls.update.push({ id, input: { ...input } })
      const next = deferred<{ habit: HabitDto }>()
      pending.push(next)
      return next.promise
    }
    const first = store.updateHabit('a', { name: 'B' })
    expect(store.getSnapshot().habits.find((h) => h.id === 'a')?.name).toBe('B')
    const second = store.updateHabit('a', { name: 'C' })
    expect(store.getSnapshot().habits.find((h) => h.id === 'a')?.name).toBe('C')
    expect(fake.calls.update).toHaveLength(1)
    expect(fake.calls.update[0]?.input).toEqual({ name: 'B' })

    // B 的回答后到，也不能把页面盖回 B；C 要等 B 完了才发。
    pending[0]?.resolve({ habit: habit('a', 'B') })
    await flush()
    expect(store.getSnapshot().habits.find((h) => h.id === 'a')?.name).toBe('C')
    expect(fake.calls.update).toHaveLength(2)
    expect(fake.calls.update[1]?.input).toEqual({ name: 'C' })
    pending[1]?.resolve({ habit: habit('a', 'C') })
    await Promise.all([first, second])
    expect(store.getSnapshot().habits.find((h) => h.id === 'a')?.name).toBe('C')

    // 暂停（慢）再继续（快）：同样排队，旧的暂停回答回来也不闪回暂停。
    const pausePending: Array<
      ReturnType<typeof deferred<{ habit: HabitDto }>>
    > = []
    const before = fake.calls.update.length
    fake.api.update = (id, input) => {
      fake.calls.update.push({ id, input: { ...input } })
      const next = deferred<{ habit: HabitDto }>()
      pausePending.push(next)
      return next.promise
    }
    const pause = store.updateHabit('a', { status: 'paused' })
    expect(
      store.getSnapshot().habits.find((h) => h.id === 'a')?.status,
    ).toBe('paused')
    const resume = store.resumeHabit('a')
    expect(
      store.getSnapshot().habits.find((h) => h.id === 'a')?.status,
    ).toBe('active')
    expect(fake.calls.update).toHaveLength(before + 1)
    pausePending[0]?.resolve({ habit: habit('a', 'C', 'paused') })
    await flush()
    expect(
      store.getSnapshot().habits.find((h) => h.id === 'a')?.status,
    ).toBe('active')
    expect(fake.calls.update).toHaveLength(before + 2)
    expect(fake.calls.update[before + 1]?.input).toEqual({ status: 'active' })
    pausePending[1]?.resolve({ habit: habit('a', 'C', 'active') })
    expect(await pause).toMatchObject({ status: 'paused' })
    expect(await resume).toBe(true)
    expect(
      store.getSnapshot().habits
        .filter((item) => item.status === 'active')
        .map((item) => item.id),
    ).toEqual(['b', 'a'])
  })

  it('5. 排序没存上去拿列表很慢，期间新建、改名成功：旧列表回来都要留住', async () => {
    const fake = createFakeApi([
      habit('a', '甲'),
      habit('b', '乙'),
      habit('c', '丙'),
    ])
    const originalList = fake.api.list
    let listCalls = 0
    const slowList = deferred<HabitsListResult>()
    fake.api.list = () => {
      listCalls += 1
      if (listCalls === 1) return originalList()
      return slowList.promise
    }
    fake.api.reorder = async () => {
      throw new ApiError(500, 'INTERNAL', '坏了')
    }
    const store = createHabitsStore({ api: fake.api, initialToday: TODAY })
    store.setAuth('alice')
    await store.load()

    store.moveActive(0, 2)
    await flush()
    expect(listCalls).toBe(2)
    // 列表还在路上：新建和改名都成功了。
    await store.createHabit({ id: 'n1', name: '新建的' })
    await store.updateHabit('a', { name: '甲改' })
    expect(store.getSnapshot().habits.map((item) => item.name)).toContain(
      '新建的',
    )
    expect(
      store.getSnapshot().habits.find((item) => item.id === 'a')?.name,
    ).toBe('甲改')

    // 这份列表是发出去那一刻的旧样子：没有新建、名字也还是旧的。
    slowList.resolve({
      habits: [habit('a', '甲'), habit('b', '乙'), habit('c', '丙')],
      cards: { left: 0, lastClaimDate: null },
    })
    await flush()
    await flush()
    const snapshot = store.getSnapshot()
    expect(snapshot.habits.map((item) => item.id)).toEqual([
      'a',
      'b',
      'c',
      'n1',
    ])
    expect(snapshot.habits.find((item) => item.id === 'a')?.name).toBe('甲改')
    expect(snapshot.habits.find((item) => item.id === 'n1')?.name).toBe(
      '新建的',
    )
    expect(snapshot.toast?.message).toBe('没存上，已经改回来了')
  })
})

describe('四处改坏必须让单元测试变红', () => {
  it('旧刷新晚回来不能盖掉刚改成功的新名字', async () => {
    const fake = createFakeApi([habit('a', '旧名')])
    const store = createHabitsStore({ api: fake.api, initialToday: TODAY })
    store.setAuth('alice')
    await store.load()
    const stale = deferred<HabitsListResult>()
    fake.api.list = () => stale.promise
    const refreshing = store.refresh()
    await store.updateHabit('a', { name: '新名' })
    expect(store.getSnapshot().habits[0]?.name).toBe('新名')
    stale.resolve({
      habits: [habit('a', '旧名')],
      cards: { left: 0, lastClaimDate: null },
    })
    await refreshing
    expect(store.getSnapshot().habits[0]?.name).toBe('新名')
  })

  it('刚删的还没回来时刷新，列表不能把它放回来', async () => {
    const fake = createFakeApi([habit('a', '甲'), habit('b', '乙')])
    const originalList = fake.api.list
    let listCalls = 0
    fake.api.list = () => {
      listCalls += 1
      if (listCalls === 1) return originalList()
      return Promise.resolve({
        habits: [habit('a', '甲'), habit('b', '乙')],
        cards: { left: 0, lastClaimDate: null },
      })
    }
    const removeDone = deferred<{ ok: true }>()
    fake.api.remove = () => removeDone.promise
    const store = createHabitsStore({ api: fake.api, initialToday: TODAY })
    store.setAuth('alice')
    await store.load()
    store.deleteHabit('a')
    await store.refresh()
    expect(store.getSnapshot().habits.map((item) => item.id)).toEqual(['b'])
    removeDone.resolve({ ok: true })
    await flush()
    expect(store.getSnapshot().habits.map((item) => item.id)).toEqual(['b'])
  })

  it('刷新回来时不能把发出去之后才新建成功的习惯抹掉', async () => {
    const fake = createFakeApi([])
    const originalList = fake.api.list
    let listCalls = 0
    const slowList = deferred<HabitsListResult>()
    fake.api.list = () => {
      listCalls += 1
      if (listCalls === 1) return originalList()
      return slowList.promise
    }
    const store = createHabitsStore({ api: fake.api, initialToday: TODAY })
    store.setAuth('alice')
    await store.load()
    const refreshing = store.refresh()
    await store.createHabit({ id: 'n1', name: '刚新建的' })
    slowList.resolve({
      habits: [],
      cards: { left: 0, lastClaimDate: null },
    })
    await refreshing
    expect(store.getSnapshot().habits.map((item) => item.name)).toEqual([
      '刚新建的',
    ])
  })

  it('删除失败要把习惯放回原来的位置并提示（不等重新取列表）', async () => {
    const fake = createFakeApi([
      habit('a', '甲'),
      habit('b', '乙'),
      habit('c', '丙'),
    ])
    const originalList = fake.api.list
    let listCalls = 0
    const slowList = deferred<HabitsListResult>()
    fake.api.list = () => {
      listCalls += 1
      if (listCalls === 1) return originalList()
      return slowList.promise
    }
    const removeDone = deferred<{ ok: true }>()
    fake.api.remove = () => removeDone.promise
    const store = createHabitsStore({ api: fake.api, initialToday: TODAY })
    store.setAuth('alice')
    await store.load()
    store.deleteHabit('b')
    expect(store.getSnapshot().habits.map((item) => item.id)).toEqual([
      'a',
      'c',
    ])
    removeDone.reject(new NetworkError())
    await flush()
    expect(store.getSnapshot().habits.map((item) => item.id)).toEqual([
      'a',
      'b',
      'c',
    ])
    expect(store.getSnapshot().toast?.message).toBe('没存上，已经改回来了')
    slowList.resolve({
      habits: [habit('a', '甲'), habit('b', '乙'), habit('c', '丙')],
      cards: { left: 0, lastClaimDate: null },
    })
    await flush()
    expect(store.getSnapshot().habits.map((item) => item.id)).toEqual([
      'a',
      'b',
      'c',
    ])
  })

  it('撤销还没回来又删一次：最后一次是删就一直不出现，中途也不闪回', async () => {
    const fake = createFakeApi([habit('a', '甲'), habit('b', '乙')])
    const store = createHabitsStore({ api: fake.api, initialToday: TODAY })
    store.setAuth('alice')
    await store.load()
    const originalRestore = fake.api.restore
    const restoreResponse = deferred<void>()
    fake.api.restore = async (id) => {
      const result = await originalRestore(id)
      await restoreResponse.promise
      return result
    }

    store.deleteHabit('a')
    await flush()
    store.toastAction()
    expect(store.getSnapshot().habits.map((item) => item.id)).toContain('a')
    store.deleteHabit('a')
    expect(store.getSnapshot().habits.map((item) => item.id)).toEqual(['b'])

    let flashed = false
    const unsubscribe = store.subscribe(() => {
      if (store.getSnapshot().habits.some((item) => item.id === 'a')) {
        flashed = true
      }
    })
    restoreResponse.resolve()
    await flush()
    await flush()
    unsubscribe()
    expect(flashed).toBe(false)
    expect(store.getSnapshot().habits.map((item) => item.id)).toEqual(['b'])
    expect(fake.habits.map((item) => item.id)).toEqual(['b'])
  })

  it('删除还没回来就撤销：恢复没回来前刷新也不消失，一直显示到最后', async () => {
    const fake = createFakeApi([habit('a', '甲'), habit('b', '乙')])
    const store = createHabitsStore({ api: fake.api, initialToday: TODAY })
    store.setAuth('alice')
    await store.load()
    const originalRemove = fake.api.remove
    const originalRestore = fake.api.restore
    const removeDone = deferred<void>()
    const restoreApply = deferred<void>()
    const restoreResponse = deferred<void>()
    fake.api.remove = async (id) => {
      await removeDone.promise
      return originalRemove(id)
    }
    fake.api.restore = async (id) => {
      await restoreApply.promise
      const result = await originalRestore(id)
      await restoreResponse.promise
      return result
    }

    store.deleteHabit('a')
    expect(store.getSnapshot().habits.map((item) => item.id)).toEqual(['b'])
    store.toastAction()
    expect(store.getSnapshot().habits.map((item) => item.id)).toEqual(['a', 'b'])
    removeDone.resolve()
    await flush()
    await flush()
    expect(store.getSnapshot().habits.map((item) => item.id)).toEqual(['a', 'b'])

    // 服务器上已经删掉了，恢复请求还没到服务器：刷新也不能让它消失。
    await store.refresh()
    expect(store.getSnapshot().habits.map((item) => item.id)).toEqual(['a', 'b'])
    restoreApply.resolve()
    await flush()
    await store.refresh()
    expect(store.getSnapshot().habits.map((item) => item.id)).toEqual(['a', 'b'])
    restoreResponse.resolve()
    await flush()
    await flush()
    expect(store.getSnapshot().habits.map((item) => item.id)).toEqual(['a', 'b'])
    expect(store.getSnapshot().toast).toBeNull()
  })

  it('删、撤连着点几轮，满 10 个时撤销失败就按服务器来', async () => {
    const initial = Array.from({ length: 10 }, (_, index) =>
      habit(`h${index}`, `习惯 ${index}`),
    )
    const fake = createFakeApi(initial)
    const store = createHabitsStore({ api: fake.api, initialToday: TODAY })
    store.setAuth('alice')
    await store.load()

    for (let round = 0; round < 3; round += 1) {
      store.deleteHabit('h0')
      expect(store.getSnapshot().habits.some((item) => item.id === 'h0')).toBe(
        false,
      )
      store.toastAction()
      expect(store.getSnapshot().habits.some((item) => item.id === 'h0')).toBe(
        true,
      )
    }
    await flush()
    await flush()
    expect(store.getSnapshot().habits.some((item) => item.id === 'h0')).toBe(
      true,
    )
    expect(fake.habits.some((item) => item.id === 'h0')).toBe(true)

    store.deleteHabit('h0')
    await flush()
    fake.habits = [
      ...fake.habits,
      habit('h10', '新来的'),
    ]
    store.toastAction()
    expect(store.getSnapshot().habits.some((item) => item.id === 'h0')).toBe(
      true,
    )
    await flush()
    await flush()
    expect(store.getSnapshot().habits.some((item) => item.id === 'h0')).toBe(
      false,
    )
    expect(store.getSnapshot().toast?.message).toBe(habitLimitMessage())
    expect(fake.habits.some((item) => item.id === 'h0')).toBe(false)
  })
})

describe('排序失败排队：接着存最后的顺序，409 按服务器来', () => {
  it('第一次存顺序失败时后面还挪了几次：接着存最后一次顺序，不丢', async () => {
    const fake = createFakeApi([
      habit('a', '甲'),
      habit('b', '乙'),
      habit('c', '丙'),
    ])
    const store = createHabitsStore({ api: fake.api, initialToday: TODAY })
    store.setAuth('alice')
    await store.load()
    const pending: Array<ReturnType<typeof deferred<{ ok: true }>>> = []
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
    pending[0]?.reject(new NetworkError())
    await flush()
    expect(fake.calls.reorder).toEqual([
      ['b', 'c', 'a'],
      ['c', 'b', 'a'],
    ])
    expect(store.getSnapshot().habits.map((item) => item.id)).toEqual([
      'c',
      'b',
      'a',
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

  it('409 时按服务器顺序来并提示，排队的新顺序也不留半截', async () => {
    const fake = createFakeApi([
      habit('a', '甲'),
      habit('b', '乙'),
      habit('c', '丙'),
    ])
    const store = createHabitsStore({ api: fake.api, initialToday: TODAY })
    store.setAuth('alice')
    await store.load()
    const pending: Array<ReturnType<typeof deferred<{ ok: true }>>> = []
    fake.api.reorder = (ids) => {
      fake.calls.reorder.push([...ids])
      const next = deferred<{ ok: true }>()
      pending.push(next)
      return next.promise
    }
    fake.habits = [
      habit('a', '甲'),
      habit('b', '乙'),
      habit('c', '丙'),
      habit('d', '丁'),
    ]
    store.moveActive(0, 1)
    store.moveActive(0, 1)
    pending[0]?.reject(new ApiError(409, 'INVALID_INPUT', '习惯有变化'))
    await flush()
    await flush()
    expect(store.getSnapshot().habits.map((item) => item.id)).toEqual([
      'a',
      'b',
      'c',
      'd',
    ])
    expect(store.getSnapshot().toast?.message).toBe('没存上，已经改回来了')
    expect(fake.calls.reorder).toHaveLength(1)
  })
})
