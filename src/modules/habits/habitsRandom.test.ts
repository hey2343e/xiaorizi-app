// 随机对比测试：一个笨办法的假服务器，固定种子，反复比较「页面」和「服务器」。
// 覆盖：回答快慢随机、断网、409、500、回答丢了但其实存上了、别的手机同时加删改。
import { describe, expect, it } from 'vitest'
import {
  duplicateHabitMessage,
  habitLimitMessage,
} from '../../../shared/schemas/habit.ts'
import { addDays } from '../../../shared/logic/dateTime.ts'
import { canCheckIn, computeStreak } from '../../../shared/logic/streak.ts'
import { DEFAULT_MAKEUP } from '../../../shared/schemas/makeup.ts'
import type {
  HabitDto,
  HabitStatus,
  MakeupCards,
  MakeupSettings,
} from '../../../shared/schemas/index.ts'
import { ApiError, NetworkError } from '../../lib/api'
import type { HabitsApi } from './habitsApi'
import { createHabitsStore } from './habitsStore'
import { canToggleMakeupDay } from './makeupLogic.ts'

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

function pickOne<T>(rng: () => number, items: readonly T[]): T {
  return items[Math.floor(rng() * items.length)]!
}

/** 假服务器的状态：只记最笨的事实，所有接口都直接读写这一份。 */
interface FakeCard {
  id: number
  source: 'task' | 'streak'
  earnedDate: string
  earnedHabitId: string | null
  usedHabitId: string | null
  usedDate: string | null
}

const TOTAL_STATS = { use: 0, refund: 0, claim: 0, award: 0, revoke: 0 }

class FakeServer {
  habits: HabitDto[] = []
  cards: MakeupCards = { left: 0, lastClaimDate: null }
  makeup: MakeupSettings = { ...DEFAULT_MAKEUP }
  private cardList: FakeCard[] = []
  private cardSeq = 0
  readonly deleted = new Map<
    string,
    { habit: HabitDto; group: 'active' | 'paused'; index: number }
  >()
  private checkinSeq = 0
  private readonly rng: () => number

  constructor(rng: () => number) {
    this.rng = rng
  }

  setMakeup(next: MakeupSettings): void {
    this.makeup = { ...next }
  }

  seedDates(id: string, dates: string[]): void {
    const target = this.habits.find((habit) => habit.id === id)
    if (!target) return
    target.dates = [...new Set(dates)].filter((date) => date <= START_TODAY).sort()
    target.recent = target.dates.map((date) => ({
      date,
      createdAt: `${date}T09:00:00+08:00`,
    }))
  }

  private syncCards(): void {
    const left = this.cardList.filter((card) => card.usedDate === null).length
    const taskDates = this.cardList
      .filter((card) => card.source === 'task')
      .map((card) => card.earnedDate)
      .sort()
    this.cards = {
      left,
      lastClaimDate:
        taskDates.length > 0 ? taskDates[taskDates.length - 1]! : null,
    }
  }

  private addCheckin(target: HabitDto, date: string, today: string): void {
    if (!target.dates.includes(date)) {
      target.dates = [...target.dates, date].sort()
    }
    if (!target.recent.some((entry) => entry.date === date)) {
      this.checkinSeq += 1
      target.recent = [
        ...target.recent,
        {
          date,
          createdAt: `${today}T12:00:${String(this.checkinSeq % 60).padStart(2, '0')}+08:00`,
        },
      ].sort(
        (left, right) =>
          left.date.localeCompare(right.date) ||
          left.createdAt.localeCompare(right.createdAt),
      )
    }
  }

  private removeStreakCard(habitId: string, date: string): void {
    const index = this.cardList.findIndex(
      (card) =>
        card.source === 'streak' &&
        card.earnedHabitId === habitId &&
        card.earnedDate === date &&
        card.usedDate === null,
    )
    if (index < 0) return
    this.cardList.splice(index, 1)
    TOTAL_STATS.revoke += 1
  }

  private refundUsed(habitId: string, date: string): void {
    const card = this.cardList.find(
      (item) =>
        item.usedHabitId === habitId &&
        item.usedDate === date &&
        item.usedDate !== null,
    )
    if (!card) return
    card.usedHabitId = null
    card.usedDate = null
    TOTAL_STATS.refund += 1
  }

  claim(today: string): MakeupCards {
    if (!this.makeup.on || this.makeup.task === '') {
      throw new ApiError(400, 'INVALID_INPUT', '这个没有开')
    }
    if (
      !this.cardList.some(
        (card) => card.source === 'task' && card.earnedDate === today,
      )
    ) {
      this.cardSeq += 1
      this.cardList.push({
        id: this.cardSeq,
        source: 'task',
        earnedDate: today,
        earnedHabitId: null,
        usedHabitId: null,
        usedDate: null,
      })
      TOTAL_STATS.claim += 1
    }
    this.syncCards()
    return { ...this.cards }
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
    // 和真服务器一样：还在（没删）就直接把当前的还回来，不报 404。
    const active = this.habits.find((habit) => habit.id === id)
    if (active) return cloneHabit(active)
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
    awarded?: boolean
  } {
    const target = this.habits.find((habit) => habit.id === id)
    if (!target) throw new ApiError(404, 'NOT_FOUND', '找不到这个习惯')
    if (target.status !== 'active') {
      throw new ApiError(400, 'INVALID_INPUT', '这个习惯暂停了')
    }
    const has = target.dates.includes(date)
    const today = body.today
    const yesterday = addDays(today, -1)
    if (!body.done) {
      if (!this.makeup.on) {
        if (date !== today && date !== yesterday) {
          throw new ApiError(400, 'INVALID_INPUT', '只能补打前一天')
        }
        if (date < today) this.refundUsed(id, date)
        if (date === today) this.removeStreakCard(id, today)
      } else if (date === today || date === yesterday) {
        if (date < today) this.refundUsed(id, date)
        if (date === today) this.removeStreakCard(id, today)
      } else {
        const used = this.cardList.some(
          (card) =>
            card.usedHabitId === id &&
            card.usedDate === date &&
            card.usedDate !== null,
        )
        if (!used) {
          throw new ApiError(400, 'INVALID_INPUT', '这一天不是用卡补的')
        }
        this.refundUsed(id, date)
      }
      if (has) {
        target.dates = target.dates.filter((item) => item !== date)
        target.recent = target.recent.filter((entry) => entry.date !== date)
      }
      this.syncCards()
      return { date, done: false, cards: { ...this.cards } }
    }
    if (!this.makeup.on) {
      if (date !== today && date !== yesterday) {
        throw new ApiError(400, 'INVALID_INPUT', '只能补打前一天')
      }
      this.addCheckin(target, date, today)
      this.syncCards()
      return {
        date,
        done: true,
        cards: { ...this.cards },
        awarded: false,
      }
    }
    const firstDate = [...target.dates].sort()[0] ?? null
    const check = canCheckIn(date, today, {
      makeupReach: this.makeup.reach,
      firstCheckinDate: firstDate,
    })
    if (!check.ok) {
      throw new ApiError(400, 'INVALID_INPUT', check.message ?? '不能补')
    }
    if (date === today) {
      const streakDates = has ? target.dates : [...target.dates, date]
      const streak = computeStreak({
        dates: streakDates,
        restDays: [],
        today: date,
      })
      this.addCheckin(target, date, today)
      const shouldAward =
        this.makeup.every !== 0 &&
        streak.current > 0 &&
        streak.current % this.makeup.every === 0
      let awarded = false
      if (
        shouldAward &&
        !this.cardList.some(
          (card) =>
            card.source === 'streak' &&
            card.earnedHabitId === id &&
            card.earnedDate === date,
        )
      ) {
        this.cardSeq += 1
        this.cardList.push({
          id: this.cardSeq,
          source: 'streak',
          earnedDate: date,
          earnedHabitId: id,
          usedHabitId: null,
          usedDate: null,
        })
        TOTAL_STATS.award += 1
        awarded = true
      }
      this.syncCards()
      return {
        date,
        done: true,
        cards: { ...this.cards },
        awarded,
      }
    }
    if (has) {
      this.syncCards()
      return {
        date,
        done: true,
        cards: { ...this.cards },
        awarded: false,
      }
    }
    const unused = this.cardList
      .filter((card) => card.usedDate === null)
      .sort(
        (left, right) =>
          left.earnedDate.localeCompare(right.earnedDate) ||
          left.id - right.id,
      )[0]
    if (!unused) {
      throw new ApiError(400, 'INVALID_INPUT', '没有补打卡了')
    }
    unused.usedHabitId = id
    unused.usedDate = date
    TOTAL_STATS.use += 1
    this.addCheckin(target, date, today)
    this.syncCards()
    return {
      date,
      done: true,
      cards: { ...this.cards },
      awarded: false,
    }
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

/**
 * 假网络：请求发出去以后，服务器「做完」和「回答送到」分开各随机过几拍。
 * 这样不同习惯、不同日子的请求在服务器上的先后不一定和发出去的一样，
 * 回答到的先后也和服务器做的先后不一定一样。
 */
class FakeNetwork {
  pending = 0
  private readonly rng: () => number

  constructor(rng: () => number) {
    this.rng = rng
  }

  private delayTurns(): number {
    return randomInt(this.rng, 0, 4)
  }

  private serverTurns(): number {
    return randomInt(this.rng, 0, 6)
  }

  private after(turns: number, action: () => void): void {
    let chain = Promise.resolve()
    for (let index = 0; index < turns; index += 1) {
      chain = chain.then(() => undefined)
    }
    void chain.then(action)
  }

  private schedule<T>(
    finish: (resolve: (value: T) => void, reject: (error: unknown) => void) => void,
    runServer?: () => { value?: T; error?: unknown },
  ): Promise<T> {
    this.pending += 1
    return new Promise<T>((resolve, reject) => {
      const send = (runAtServer?: () => { value?: T; error?: unknown }): void => {
        this.after(this.delayTurns(), () => {
          this.pending -= 1
          if (runAtServer) {
            const serverResult = runAtServer()
            if (serverResult && 'error' in serverResult) {
              reject(serverResult.error)
              return
            }
            resolve(serverResult?.value as T)
            return
          }
          finish(resolve, reject)
        })
      }
      if (runServer) {
        this.after(this.serverTurns(), () => send(runServer))
      } else {
        send()
      }
    })
  }

  list(snapshot: () => { habits: HabitDto[]; cards: MakeupCards }): Promise<{
    habits: HabitDto[]
    cards: MakeupCards
  }> {
    // 列表在发出去那一刻就把服务器当时的样子记下来，回答可以很慢才到。
    const value = snapshot()
    return this.schedule( (resolve) => resolve(value))
  }

  mutate<T>(options: {
    allow409?: boolean
    /** 会动补打卡张数的请求：服务器过几拍才真正做，做的先后可以和发的不一样。 */
    delayServer?: boolean
    apply: () => T
  }): Promise<T> {
    const roll = this.rng()
    const allow409 = options.allow409 === true
    let plannedError: unknown = null
    if (allow409 && roll < 0.05) {
      plannedError = new ApiError(
        409,
        'INVALID_INPUT',
        '习惯有变化，刷新一下再排',
      )
    } else if (roll < 0.09) {
      plannedError = new NetworkError()
    } else if (roll < 0.15) {
      plannedError = new ApiError(500, 'INTERNAL', '服务器开小差了')
    }
    const lost = plannedError === null && roll < 0.22
    const appliesOnServer = plannedError === null

    if (options.delayServer === true) {
      const serverTurns = this.serverTurns()
      const answerTurns = this.delayTurns()
      this.pending += 1
      return new Promise<T>((resolve, reject) => {
        this.after(serverTurns, () => {
          let value: T | undefined
          let failure: unknown = null
          if (appliesOnServer) {
            try {
              value = options.apply()
            } catch (caught) {
              failure = caught
            }
          }
          this.after(answerTurns, () => {
            this.pending -= 1
            if (failure !== null) {
              reject(failure)
              return
            }
            if (plannedError !== null) {
              reject(plannedError)
              return
            }
            if (lost) {
              reject(new NetworkError())
              return
            }
            resolve(value as T)
          })
        })
      })
    }

    let value: T | undefined
    let failure: unknown = null
    if (appliesOnServer) {
      try {
        value = options.apply()
      } catch (error) {
        failure = error
      }
    }
    if (failure !== null) {
      const error = failure
      return this.schedule((_resolve, reject) => reject(error))
    }
    if (plannedError !== null) {
      const error = plannedError
      return this.schedule((_resolve, reject) => reject(error))
    }
    if (lost) {
      return this.schedule((_resolve, reject) => reject(new NetworkError()))
    }
    return this.schedule((resolve) => resolve(value as T))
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
        delayServer: server.makeup.on,
        apply: () => server.checkin(id, date, body),
      }),
    claim: (today) =>
      net.mutate({
        delayServer: server.makeup.on,
        apply: () => ({ cards: server.claim(today) }),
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

function toggleableDays(
  habits: readonly HabitDto[],
  cards: MakeupCards | null,
  makeup: MakeupSettings,
  today: string,
) {
  const dates = Array.from(
    { length: Math.max(makeup.reach, 2) + 2 },
    (_, offset) => addDays(today, -offset),
  )
  return habits.map((habit) => ({
    id: habit.id,
    days: dates.filter((date) =>
      canToggleMakeupDay({
        habit,
        date,
        today,
        makeup,
        cards,
        online: true,
        done: habit.dates.includes(date),
      }),
    ),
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
    let action = randomInt(actionRng, 0, 12)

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
        const afterUndoToast = store.getSnapshot().toast
        expect(
          afterUndoToast === null || afterUndoToast.kind === 'notice',
          `${context} 第 ${step} 步撤销后还留着撤销提示`,
        ).toBe(true)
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

    const expectShown = (id: string, shown: boolean, phase: string): void => {
      expect(
        store.getSnapshot().habits.some((habit) => habit.id === id),
        `${context} 第 ${step} 步${phase}`,
      ).toBe(shown)
    }

    // 恢复的请求还没回来，又点了删：最后一次是删，就一直不出现。
    const doDeleteUndoDelete = (): void => {
      const target = randomPick(actionRng, before.habits)
      if (!target) {
        action = 8
        return
      }
      const id = target.id
      store.deleteHabit(id)
      expectShown(id, false, '删了以后还在页面上')
      store.toastAction()
      expectShown(id, true, '撤销以后没马上放回')
      store.deleteHabit(id)
      expectShown(id, false, '撤销还没回来又删以后还在页面上')
      lastUndoId = id
    }

    // 删、撤、删、撤连着点几轮，中间不等待回答，看最后一次点的算不算数。
    const doRapidCycles = (): void => {
      const target = randomPick(actionRng, before.habits)
      if (!target) {
        action = 8
        return
      }
      const id = target.id
      let shown = true
      const clicks = randomInt(actionRng, 4, 8)
      for (let click = 0; click < clicks; click += 1) {
        if (shown) {
          store.deleteHabit(id)
          shown = false
          lastUndoId = id
        } else {
          if (store.getSnapshot().toast?.kind !== 'undo') break
          store.toastAction()
          shown = true
          lastUndoId = null
        }
        expectShown(
          id,
          shown,
          shown ? `第 ${click + 1} 下撤销后没马上放回` : `第 ${click + 1} 下删除后还在页面上`,
        )
        if (randomInt(actionRng, 0, 3) === 0) {
          void store.refresh()
        }
      }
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
    else if (action === 10) doLogoutRelogin()
    else if (action === 11) doDeleteUndoDelete()
    else doRapidCycles()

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

const MAKEUP_GROUPS = 500
const MAKEUP_BASE_SEED = 20261229

async function runMakeupGroup(groupIndex: number): Promise<void> {
  const seed = MAKEUP_BASE_SEED + groupIndex * 7919
  const rng = mulberry32(seed)
  const netRng = mulberry32(seed ^ 0x51ed270b)
  const server = new FakeServer(mulberry32(seed ^ 0x9e3779b9))
  const net = new FakeNetwork(netRng)
  const store = createHabitsStore({
    api: createApi(server, net),
    initialToday: START_TODAY,
  })
  store.setAuth('alice')
  const everyPick = pickOne(rng, [0, 7, 7, 14, 21, 30] as const)
  let task = rng() < 0.7 ? pickOne(rng, ['跑步', '阅读', '背单词'] as const) : ''
  if (task === '' && everyPick === 0) task = '跑步'
  const makeup: MakeupSettings = {
    on: rng() < 0.85,
    task,
    minutes: pickOne(rng, [10, 20, 30, 45, 60] as const),
    every: everyPick,
    reach: pickOne(rng, [7, 30] as const),
  }
  server.setMakeup(makeup)
  store.setMakeup(makeup)
  const habitCount = randomInt(rng, 1, 3)
  for (let index = 0; index < habitCount; index += 1) {
    const created = server.create({
      id: `m-${groupIndex}-${index}`,
      name: `补${groupIndex}-${index}`,
    })
    const roll = rng()
    if (index === 0 && makeup.on && makeup.every !== 0 && roll < 0.7) {
      server.seedDates(
        created.id,
        Array.from({ length: 6 }, (_, offset) =>
          addDays(START_TODAY, -1 - offset),
        ),
      )
    } else if (roll < 0.5) {
      const older = addDays(
        START_TODAY,
        -randomInt(rng, makeup.reach + 1, 45),
      )
      server.seedDates(created.id, [older])
    } else if (roll < 0.8) {
      server.seedDates(
        created.id,
        Array.from({ length: 6 }, (_, offset) =>
          addDays(START_TODAY, -1 - offset),
        ),
      )
    }
  }
  if (makeup.on && makeup.task !== '' && rng() < 0.5) {
    server.claim(addDays(START_TODAY, -1))
  }
  void store.load()
  await drain(net)

  let today = START_TODAY
  const steps = randomInt(rng, 30, 60)
  const context = `补打卡组 ${groupIndex} 种子 ${seed}`
  for (let step = 0; step < steps; step += 1) {
    const before = store.getSnapshot()
    const active = before.habits.filter((habit) => habit.status === 'active')
    const roll = rng()
    if (roll < 0.62) {
      const target = randomPick(rng, active)
      if (target) {
        const dateRoll = rng()
        const date =
          dateRoll < 0.35
            ? today
            : dateRoll < 0.6 || !makeup.on
              ? addDays(today, -1)
              : addDays(
                  today,
                  -randomInt(rng, 2, Math.max(2, makeup.reach)),
                )
        const wasDone = target.dates.includes(date)
        const canToggle = canToggleMakeupDay({
          habit: target,
          date,
          today,
          makeup,
          cards: before.cards,
          online: true,
          done: wasDone,
        })
        store.toggleCheckin(target.id, date)
        const after = store
          .getSnapshot()
          .habits.find((habit) => habit.id === target.id)
        expect(
          after?.dates.includes(date),
          `${context} 第 ${step} 步打卡后页面没马上变`,
        ).toBe(canToggle ? !wasDone : wasDone)
      }
    } else if (roll < 0.8) {
      if (makeup.on && makeup.task !== '') {
        const beforeClaim = store.getSnapshot().cards
        if (beforeClaim === null) {
          void store.claimCard()
          expect(store.getSnapshot().cards).toBeNull()
        } else {
          const claimed = beforeClaim.lastClaimDate === today
          void store.claimCard()
          const afterClaim = store.getSnapshot().cards
          if (claimed) {
            expect(
              afterClaim,
              `${context} 第 ${step} 步重复领卡`,
            ).toEqual(beforeClaim)
          } else {
            // 同时还有别的打卡、或上一张昨领的卡还没回来时，先显示的张数可能
            // 暂时不变；只要不倒退，安静以后会跟服务器一模一样。
            expect(
              afterClaim?.left ?? 0,
              `${context} 第 ${step} 步领卡张数`,
            ).toBeGreaterThanOrEqual(beforeClaim.left)
          }
        }
      }
    } else if (roll < 0.9) {
      today = addDays(today, 1)
      store.setToday(today)
      expect(
        comparable(store.getSnapshot().habits),
        `${context} 第 ${step} 步过零点页面马上变了`,
      ).toEqual(comparable(before.habits))
    } else if (roll < 0.96) {
      void store.refresh()
      expect(
        comparable(store.getSnapshot().habits),
        `${context} 第 ${step} 步刷新时页面马上变了`,
      ).toEqual(comparable(before.habits))
    } else {
      // 退出前让旧会话已经发出去的请求做完，免得换人后的列表和旧请求抢。
      await drain(net)
      store.setAuth(null)
      expect(store.getSnapshot()).toMatchObject({
        owner: null,
        status: 'loading',
        habits: [],
        cards: null,
        toast: null,
      })
      store.setAuth('alice')
      store.setMakeup(makeup)
      expect(store.getSnapshot()).toMatchObject({
        owner: 'alice',
        status: 'loading',
        habits: [],
        cards: null,
        toast: null,
      })
      store.ensureLoaded()
    }
    await flushSome(randomInt(rng, 0, 3))
  }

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
  expect(
    toggleableDays(snapshot.habits, snapshot.cards, makeup, today),
    `${context} 安静以后能点的日子和服务器不一样`,
  ).toEqual(
    toggleableDays(server.habits, server.cards, makeup, today),
  )
}

describe('随机对比：页面和服务器最后一模一样', () => {
  it(
    `固定种子 ${GROUPS} 组、每组 35 到 65 步；补打卡 ${MAKEUP_GROUPS} 组`,
    async () => {
      for (let index = 0; index < GROUPS; index += 1) {
        await runGroup(index)
      }
      for (let index = 0; index < MAKEUP_GROUPS; index += 1) {
        await runMakeupGroup(index)
      }
      expect(TOTAL_STATS.use, '补打用卡').toBeGreaterThan(0)
      expect(TOTAL_STATS.refund, '取消补打还卡').toBeGreaterThan(0)
      expect(TOTAL_STATS.claim, '做完一件事领卡').toBeGreaterThan(0)
      expect(TOTAL_STATS.award, '连着打满送卡').toBeGreaterThan(0)
      expect(TOTAL_STATS.revoke, '取消今天收回卡').toBeGreaterThan(0)
    },
    30000,
  )
})
