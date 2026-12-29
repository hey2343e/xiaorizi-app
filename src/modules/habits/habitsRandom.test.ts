// 随机对比测试：一个笨办法的假服务器，固定种子，反复比较「页面」和「服务器」。
// 覆盖：回答快慢随机、断网、409、500、回答丢了但其实存上了、别的手机同时加删改。
import { describe, expect, it } from 'vitest'
import {
  duplicateHabitMessage,
  habitLimitMessage,
} from '../../../shared/schemas/habit.ts'
import { addDays } from '../../../shared/logic/dateTime.ts'
import type {
  HabitDto,
  HabitStatus,
  MakeupCards,
} from '../../../shared/schemas/index.ts'
import { ApiError, NetworkError } from '../../lib/api'
import type { HabitsApi } from './habitsApi'
import { createHabitsStore } from './habitsStore'

const START_TODAY = '2026-12-28'
const GROUPS = 300
const BASE_SEED = 20261228

function mulberry32(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let value = Math.imul(state ^ (state >>> 15), 1 | state)
    value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296
  }
}

function cloneHabit(habit: HabitDto): HabitDto {
  return {
    ...habit,
    dates: [...habit.dates],
    recent: habit.recent.map((entry) => ({ ...entry })),
  }
}

function normalize(habits: HabitDto[]): HabitDto[] {
  return [
    ...habits.filter((habit) => habit.status === 'active'),
    ...habits.filter((habit) => habit.status === 'paused'),
  ]
}

function randomInt(rng: () => number, min: number, max: number): number {
  return min + Math.floor(rng() * (max - min + 1))
}

function randomPick<T>(rng: () => number, items: readonly T[]): T | undefined {
  if (items.length === 0) return undefined
  return items[Math.floor(rng() * items.length)]
}

/** 假服务器的状态：只记最笨的事实，所有接口都直接读写这一份。 */
class FakeServer {
  habits: HabitDto[] = []
  cards: MakeupCards = { left: 0, lastClaimDate: null }
  readonly deleted = new Map<
    string,
    { habit: HabitDto; group: 'active' | 'paused'; index: number }
  >()
  private checkinSeq = 0
  private readonly rng: () => number

  constructor(rng: () => number) {
    this.rng = rng
  }

  private cloneList(): HabitDto[] {
    return this.habits.map(cloneHabit)
  }

  list(): { habits: HabitDto[]; cards: MakeupCards } {
    return {
      habits: this.cloneList(),
      cards: { ...this.cards },
    }
  }

  create(input: { id: string; name: string }): HabitDto {
    const existing = this.habits.find((habit) => habit.id === input.id)
    if (existing) return cloneHabit(existing)
    if (this.habits.some((habit) => habit.name === input.name)) {
      throw new ApiError(
        400,
        'INVALID_INPUT',
        duplicateHabitMessage(input.name),
      )
    }
    if (this.habits.length >= 10) {
      throw new ApiError(400, 'INVALID_INPUT', habitLimitMessage())
    }
    const created: HabitDto = {
      id: input.id,
      name: input.name,
      status: 'active',
      dates: [],
      recent: [],
    }
    const active = this.habits.filter((habit) => habit.status === 'active')
    const paused = this.habits.filter((habit) => habit.status === 'paused')
    this.habits = [...active, created, ...paused]
    return cloneHabit(created)
  }

  update(
    id: string,
    input: { name?: string; status?: HabitStatus },
  ): HabitDto {
    const previous = this.habits.find((habit) => habit.id === id)
    if (!previous) {
      throw new ApiError(404, 'NOT_FOUND', '找不到这个习惯')
    }
    const nextName = input.name ?? previous.name
    if (
      input.name !== undefined &&
      this.habits.some(
        (habit) => habit.id !== id && habit.name === input.name,
      )
    ) {
      throw new ApiError(
        400,
        'INVALID_INPUT',
        duplicateHabitMessage(nextName),
      )
    }
    const next: HabitDto = {
      ...cloneHabit(previous),
      name: nextName,
      status: input.status ?? previous.status,
    }
    if (next.status === previous.status) {
      this.habits = this.habits.map((habit) =>
        habit.id === id ? next : habit,
      )
    } else {
      const others = this.habits.filter((habit) => habit.id !== id)
      this.habits = normalize([...others, next])
    }
    return cloneHabit(next)
  }

  reorder(ids: readonly string[]): { ok: true } {
    const active = this.habits.filter((habit) => habit.status === 'active')
    const paused = this.habits.filter((habit) => habit.status === 'paused')
    const unique = new Set(ids)
    const valid =
      active.length === ids.length &&
      unique.size === ids.length &&
      ids.every((id) => active.some((habit) => habit.id === id))
    if (!valid) {
      throw new ApiError(409, 'INVALID_INPUT', '习惯有变化，刷新一下再排')
    }
    const byId = new Map(active.map((habit) => [habit.id, habit]))
    const ordered = ids
      .map((id) => byId.get(id))
      .filter((habit): habit is HabitDto => habit !== undefined)
    this.habits = [...ordered, ...paused]
    return { ok: true }
  }

  remove(id: string): { ok: true } {
    const index = this.habits.findIndex((habit) => habit.id === id)
    if (index < 0) {
      throw new ApiError(404, 'NOT_FOUND', '找不到这个习惯')
    }
    const target = this.habits[index]
    if (!target) throw new ApiError(404, 'NOT_FOUND', '找不到这个习惯')
    const group = target.status
    const groupIndex = this.habits
      .filter((habit) => habit.status === group)
      .findIndex((habit) => habit.id === id)
    this.habits.splice(index, 1)
    this.deleted.set(id, {
      habit: cloneHabit(target),
      group,
      index: groupIndex,
    })
    return { ok: true }
  }

  restore(id: string): HabitDto {
    const entry = this.deleted.get(id)
    if (!entry) {
      throw new ApiError(404, 'NOT_FOUND', '找不到这个习惯')
    }
    if (this.habits.some((habit) => habit.name === entry.habit.name)) {
      throw new ApiError(
        400,
        'INVALID_INPUT',
        duplicateHabitMessage(entry.habit.name),
      )
    }
    if (this.habits.length >= 10) {
      throw new ApiError(400, 'INVALID_INPUT', habitLimitMessage())
    }
    this.deleted.delete(id)
    const others = this.habits.filter((habit) => habit.id !== id)
    const groups = {
      active: others.filter((habit) => habit.status === 'active'),
      paused: others.filter((habit) => habit.status === 'paused'),
    }
    const target = groups[entry.group]
    target.splice(
      Math.min(entry.index, target.length),
      0,
      cloneHabit(entry.habit),
    )
    this.habits = [...groups.active, ...groups.paused]
    return cloneHabit(entry.habit)
  }

  checkin(
    id: string,
    date: string,
    body: { done: boolean; today: string },
  ): {
    date: string
    done: boolean
    cards: MakeupCards
  } {
    const target = this.habits.find((habit) => habit.id === id)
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
    if (body.done) {
      if (!target.recent.some((entry) => entry.date === date)) {
        this.checkinSeq += 1
        target.recent = [
          ...target.recent,
          {
            date,
            createdAt: `2026-12-28T10:00:${String(
              this.checkinSeq % 60,
            ).padStart(2, '0')}+08:00`,
          },
        ].sort(
          (left, right) =>
            left.date.localeCompare(right.date) ||
            left.createdAt.localeCompare(right.createdAt),
        )
      }
    } else {
      target.recent = target.recent.filter((entry) => entry.date !== date)
    }
    return { date, done: body.done, cards: { ...this.cards } }
  }

  /** 别的手机直接改服务器，不经过这个页面。 */
  externalChange(): void {
    const rng = this.rng
    const roll = rng()
    if (roll < 0.4) {
      if (this.habits.length >= 10) return
      const id = `ext-${Math.floor(rng() * 1e9).toString(36)}`
      const name = `外部${Math.floor(rng() * 1e9).toString(36)}`
      if (this.habits.some((habit) => habit.name === name)) return
      this.habits = normalize([
        ...this.habits,
        {
          id,
          name,
          status: 'active',
          dates: [],
          recent: [],
        },
      ])
      return
    }
    if (roll < 0.7) {
      const target = randomPick(rng, this.habits)
      if (!target) return
      const index = this.habits.findIndex((habit) => habit.id === target.id)
      const group = target.status
      const groupIndex = this.habits
        .filter((habit) => habit.status === group)
        .findIndex((habit) => habit.id === target.id)
      this.habits.splice(index, 1)
      this.deleted.set(target.id, {
        habit: cloneHabit(target),
        group,
        index: groupIndex,
      })
      return
    }
    const target = randomPick(rng, this.habits)
    if (!target) return
    const name = `改过${Math.floor(rng() * 1e9).toString(36)}`
    if (this.habits.some((habit) => habit.name === name)) return
    target.name = name
  }
}

/** 假网络：每次请求都先定下服务器怎么回答，再随机过几拍才把回答送回来。 */
class FakeNetwork {
  pending = 0
  private readonly rng: () => number

  constructor(rng: () => number) {
    this.rng = rng
  }

  private delayTurns(): number {
    return randomInt(this.rng, 0, 4)
  }

  private schedule<T>(
    turns: number,
    finish: (resolve: (value: T) => void, reject: (error: unknown) => void) => void,
  ): Promise<T> {
    this.pending += 1
    return new Promise<T>((resolve, reject) => {
      let chain = Promise.resolve()
      for (let index = 0; index < turns; index += 1) {
        chain = chain.then(() => undefined)
      }
      chain.then(() => {
        this.pending -= 1
        finish(resolve, reject)
      })
    })
  }

  list(snapshot: () => { habits: HabitDto[]; cards: MakeupCards }): Promise<{
    habits: HabitDto[]
    cards: MakeupCards
  }> {
    // 列表在发出去那一刻就把服务器当时的样子记下来，回答可以很慢才到。
    const value = snapshot()
    return this.schedule(this.delayTurns(), (resolve) => resolve(value))
  }

  mutate<T>(options: {
    allow409?: boolean
    apply: () => T
  }): Promise<T> {
    const roll = this.rng()
    const allow409 = options.allow409 === true
    if (allow409 && roll < 0.05) {
      const error = new ApiError(
        409,
        'INVALID_INPUT',
        '习惯有变化，刷新一下再排',
      )
      return this.schedule(this.delayTurns(), (_resolve, reject) =>
        reject(error),
      )
    }
    if (roll < 0.09) {
      const error = new NetworkError()
      return this.schedule(this.delayTurns(), (_resolve, reject) =>
        reject(error),
      )
    }
    if (roll < 0.15) {
      const error = new ApiError(500, 'INTERNAL', '服务器开小差了')
      return this.schedule(this.delayTurns(), (_resolve, reject) =>
        reject(error),
      )
    }
    const lost = roll < 0.22
    let value: T | undefined
    let failure: unknown = null
    try {
      value = options.apply()
    } catch (error) {
      failure = error
    }
    if (failure !== null) {
      const error = failure
      return this.schedule(this.delayTurns(), (_resolve, reject) =>
        reject(error),
      )
    }
    if (lost) {
      const error = new NetworkError()
      return this.schedule(this.delayTurns(), (_resolve, reject) =>
        reject(error),
      )
    }
    return this.schedule(this.delayTurns(), (resolve) =>
      resolve(value as T),
    )
  }
}

function createApi(server: FakeServer, net: FakeNetwork): HabitsApi {
  return {
    list: () => net.list(() => server.list()),
    create: (input) =>
      net.mutate({
        apply: () => ({ habit: server.create(input) }),
      }),
    update: (id, input) =>
      net.mutate({
        apply: () => ({ habit: server.update(id, input) }),
      }),
    reorder: (ids) =>
      net.mutate({
        allow409: true,
        apply: () => server.reorder(ids),
      }),
    remove: (id) =>
      net.mutate({
        apply: () => server.remove(id),
      }),
    restore: (id) =>
      net.mutate({
        apply: () => ({ habit: server.restore(id) }),
      }),
    checkin: (id, date, body) =>
      net.mutate({
        apply: () => server.checkin(id, date, body),
      }),
  }
}

async function drain(net: FakeNetwork): Promise<void> {
  let quiet = 0
  for (let turn = 0; turn < 20000 && quiet < 40; turn += 1) {
    await Promise.resolve()
    if (net.pending === 0) quiet += 1
    else quiet = 0
  }
  if (net.pending !== 0) {
    throw new Error(`网络没有安静下来，还有 ${net.pending} 个请求`)
  }
}

function comparable(habits: readonly HabitDto[]) {
  return habits.map((habit) => ({
    id: habit.id,
    name: habit.name,
    status: habit.status,
    dates: [...habit.dates].sort(),
    recent: habit.recent.map((entry) => entry.date).sort(),
  }))
}

async function flushSome(turns: number): Promise<void> {
  for (let index = 0; index < turns; index += 1) {
    await Promise.resolve()
  }
}

async function runGroup(groupIndex: number): Promise<void> {
  const seed = BASE_SEED + groupIndex * 7919
  const actionRng = mulberry32(seed)
  const serverRng = mulberry32(seed ^ 0x9e3779b9)
  const networkRng = mulberry32(seed ^ 0x51ed270b)
  const server = new FakeServer(serverRng)
  const net = new FakeNetwork(networkRng)
  const store = createHabitsStore({
    api: createApi(server, net),
    initialToday: START_TODAY,
  })
  store.setAuth('alice')
  const initialCount = randomInt(actionRng, 0, 2)
  for (let index = 0; index < initialCount; index += 1) {
    server.create({
      id: `seed-${groupIndex}-${index}`,
      name: `种子${groupIndex}-${index}`,
    })
  }
  void store.load()
  await drain(net)

  const steps = randomInt(actionRng, 35, 65)
  let today = START_TODAY
  let createdSeq = 0
  let nameSeq = 0
  let lastUndoId: string | null = null
  const nextId = (): string => `h-${groupIndex}-${++createdSeq}`
  const nextName = (): string => `习惯${groupIndex}-${++nameSeq}`
  const context = `组 ${groupIndex} 种子 ${seed}`

  for (let step = 0; step < steps; step += 1) {
    const before = store.getSnapshot()
    const active = before.habits.filter((habit) => habit.status === 'active')
    const paused = before.habits.filter((habit) => habit.status === 'paused')
    let action = randomInt(actionRng, 0, 10)

    const doToggle = (): void => {
      const target = randomPick(actionRng, active)
      if (!target) {
        action = 8
        return
      }
      const date =
        actionRng() < 0.22 ? addDays(today, -1) : today
      const wasDone = target.dates.includes(date)
      store.toggleCheckin(target.id, date)
      const after = store
        .getSnapshot()
        .habits.find((habit) => habit.id === target.id)
      expect(
        after?.dates.includes(date),
        `${context} 第 ${step} 步打卡后页面没马上变`,
      ).toBe(!wasDone)
    }

    const doCreate = (): void => {
      if (before.habits.length >= 10) {
        action = 8
        return
      }
      const id = nextId()
      const name = nextName()
      void store.createHabit({ id, name }).catch(() => undefined)
      const after = store.getSnapshot().habits.find((habit) => habit.id === id)
      expect(after?.name, `${context} 第 ${step} 步新建后页面没马上出现`).toBe(
        name,
      )
    }

    const doRename = (): void => {
      const target = randomPick(actionRng, before.habits)
      if (!target) {
        action = 8
        return
      }
      const name = nextName()
      void store.updateHabit(target.id, { name }).catch(() => undefined)
      const after = store
        .getSnapshot()
        .habits.find((habit) => habit.id === target.id)
      expect(after?.name, `${context} 第 ${step} 步改名后页面没马上变`).toBe(
        name,
      )
    }

    const doPause = (): void => {
      const target = randomPick(actionRng, active)
      if (!target) {
        action = 8
        return
      }
      void store
        .updateHabit(target.id, { status: 'paused' })
        .catch(() => undefined)
      const after = store
        .getSnapshot()
        .habits.find((habit) => habit.id === target.id)
      expect(after?.status, `${context} 第 ${step} 步暂停后页面没马上变`).toBe(
        'paused',
      )
    }

    const doResume = (): void => {
      const target = randomPick(actionRng, paused)
      if (!target) {
        action = 8
        return
      }
      void store.resumeHabit(target.id)
      const after = store
        .getSnapshot()
        .habits.find((habit) => habit.id === target.id)
      expect(after?.status, `${context} 第 ${step} 步继续后页面没马上变`).toBe(
        'active',
      )
    }

    const doMove = (): void => {
      if (active.length < 2) {
        action = 8
        return
      }
      const from = randomInt(actionRng, 0, active.length - 1)
      let to = randomInt(actionRng, 0, active.length - 1)
      if (to === from) to = (to + 1) % active.length
      const expected = active.map((habit) => habit.id)
      const [moved] = expected.splice(from, 1)
      if (!moved) return
      expected.splice(to, 0, moved)
      store.moveActiveById(moved, to)
      const afterActive = store
        .getSnapshot()
        .habits.filter((habit) => habit.status === 'active')
        .map((habit) => habit.id)
      expect(
        afterActive,
        `${context} 第 ${step} 步挪完页面顺序不对`,
      ).toEqual(expected)
    }

    const doDelete = (): void => {
      const target = randomPick(actionRng, before.habits)
      if (!target) {
        action = 8
        return
      }
      store.deleteHabit(target.id)
      const after = store.getSnapshot()
      expect(
        after.habits.some((habit) => habit.id === target.id),
        `${context} 第 ${step} 步删除后还在页面上`,
      ).toBe(false)
      lastUndoId = target.id
    }

    const doUndo = (): void => {
      if (before.toast?.kind === 'undo') {
        const expected = lastUndoId
        store.toastAction()
        expect(store.getSnapshot().toast, `${context} 第 ${step} 步撤销后提示没清`).toBeNull()
        if (expected !== null) {
          expect(
            store.getSnapshot().habits.some((habit) => habit.id === expected),
            `${context} 第 ${step} 步撤销后页面没马上放回`,
          ).toBe(true)
        }
        lastUndoId = null
        return
      }
      if (before.toast !== null) {
        store.toastAction()
        expect(store.getSnapshot().toast).toBeNull()
        return
      }
      action = 8
    }

    const doRefresh = (): void => {
      if (actionRng() < 0.35) server.externalChange()
      void store.refresh()
      const after = store.getSnapshot()
      expect(
        comparable(after.habits),
        `${context} 第 ${step} 步刷新时页面马上变了`,
      ).toEqual(comparable(before.habits))
    }

    const doMidnight = (): void => {
      today = addDays(today, 1)
      store.setToday(today)
      expect(
        comparable(store.getSnapshot().habits),
        `${context} 第 ${step} 步过零点页面马上变了`,
      ).toEqual(comparable(before.habits))
    }

    const doLogoutRelogin = (): void => {
      store.setAuth(null)
      expect(store.getSnapshot()).toMatchObject({
        owner: null,
        status: 'loading',
        habits: [],
        cards: null,
        toast: null,
      })
      store.setAuth('alice')
      expect(store.getSnapshot()).toMatchObject({
        owner: 'alice',
        status: 'loading',
        habits: [],
        cards: null,
        toast: null,
      })
      store.ensureLoaded()
      lastUndoId = null
    }

    if (action === 0) doToggle()
    else if (action === 1) doCreate()
    else if (action === 2) doRename()
    else if (action === 3) doPause()
    else if (action === 4) doResume()
    else if (action === 5) doMove()
    else if (action === 6) doDelete()
    else if (action === 7) doUndo()
    else if (action === 8) doRefresh()
    else if (action === 9) doMidnight()
    else doLogoutRelogin()

    // 有时候让几个回答先回来、有时候先不让回来，好让请求交错。
    await flushSome(randomInt(actionRng, 0, 3))
  }

  // 全部安静：不再手动刷新页面，等所有请求和内部核对都跑完。
  await drain(net)
  const snapshot = store.getSnapshot()
  expect(snapshot.owner, `${context} 退出后没登录回来`).toBe('alice')
  expect(
    comparable(snapshot.habits),
    `${context} 安静以后页面和服务器不一样`,
  ).toEqual(comparable(server.habits))
  expect(snapshot.cards, `${context} 补打卡张数和服务器不一样`).toEqual(
    server.cards,
  )
}

describe('随机对比：页面和服务器最后一模一样', () => {
  it(
    `固定种子 ${GROUPS} 组、每组 35 到 65 步`,
    async () => {
      for (let index = 0; index < GROUPS; index += 1) {
        await runGroup(index)
      }
    },
    30000,
  )
})
