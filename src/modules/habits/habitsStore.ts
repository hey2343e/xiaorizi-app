// 打卡习惯的取数与先显示后保存：学习页、今天页、习惯管理页共用这一份。
// 所有读写只针对当前登录的人；换人、退出时会把上一个人的习惯和没回来的结果都清掉。
import type {
  HabitDto,
  HabitStatus,
  MakeupCards,
} from '../../../shared/schemas/index.ts'
import { ApiError, RequestAbortedError } from '../../lib/api'
import type { HabitCheckinResult, HabitsApi, HabitsListResult } from './habitsApi'

export type HabitsStatus = 'loading' | 'ready' | 'error'

export interface HabitsToastState {
  key: number
  kind: 'undo' | 'notice'
  message: string
  actionLabel: string
}

export interface HabitsSnapshot {
  /** 这份数据是谁的；换人、退出后和当前登录的人对不上就不显示 */
  owner: string | null
  status: HabitsStatus
  /** 已经按进行中、暂停的排好，打卡日期包含还没存上的先显示结果 */
  habits: readonly HabitDto[]
  cards: MakeupCards | null
  toast: HabitsToastState | null
}

interface CheckinOverride {
  habitId: string
  date: string
  value: boolean
  seq: number
  pending: boolean
  /** 先显示为已打卡时用的创建时刻；取消打卡后为空。 */
  createdAt: string | null
}

interface CheckinOp {
  desired: boolean
  version: number
  inFlight: boolean
}

interface UndoRecord {
  key: number
  habit: HabitDto
  group: 'active' | 'paused'
  /** 在原来那一组里的第几个（从 0 数） */
  index: number
  deleteDone: Promise<boolean> | null
}

export interface HabitsStoreOptions {
  api: HabitsApi
  initialToday: string
}

export interface HabitsStore {
  subscribe(listener: () => void): () => void
  getSnapshot(): HabitsSnapshot
  setAuth(username: string | null): void
  setToday(today: string): void
  ensureLoaded(): void
  load(): Promise<void>
  retry(): void
  refresh(): Promise<void>
  createHabit(input: { id: string; name: string }): Promise<HabitDto>
  updateHabit(
    id: string,
    input: { name?: string; status?: HabitStatus },
  ): Promise<HabitDto>
  resumeHabit(id: string): Promise<boolean>
  moveActive(from: number, to: number): void
  deleteHabit(habitOrId: HabitDto | string): void
  toggleCheckin(habitId: string, date: string): void
  toastAction(): void
  dismissToast(key?: number): void
}

function checkinKey(habitId: string, date: string): string {
  return `${habitId}\u0000${date}`
}

function isAbort(error: unknown): boolean {
  return error instanceof RequestAbortedError
}

export function createHabitsStore(options: HabitsStoreOptions): HabitsStore {
  const { api } = options
  const listeners = new Set<() => void>()

  let currentUser: string | null = null
  let sessionEpoch = 0
  let today = options.initialToday

  let status: HabitsStatus = 'loading'
  let serverHabits: HabitDto[] = []
  let cards: MakeupCards | null = null
  let listLoading = false
  let listRequestId = 0
  let mutationSeq = 0
  let cardsSeq = 0

  const checkinOverrides = new Map<string, CheckinOverride>()
  const checkinOps = new Map<string, CheckinOp>()
  const touchedSeq = new Map<string, number>()
  const deletedSeq = new Map<string, number>()

  let toast: HabitsToastState | null = null
  let undo: UndoRecord | null = null
  let toastSeq = 0

  let confirmedActiveOrder: string[] = []
  let sortConfirmedSeq = 0
  let sortInFlightOrder: string[] | null = null
  let sortPendingOrder: string[] | null = null

  let snapshot: HabitsSnapshot = {
    owner: null,
    status,
    habits: [],
    cards: null,
    toast: null,
  }

  function displayedHabits(): HabitDto[] {
    if (checkinOverrides.size === 0) return serverHabits.slice()
    const byHabit = new Map<string, Map<string, CheckinOverride>>()
    for (const override of checkinOverrides.values()) {
      let map = byHabit.get(override.habitId)
      if (!map) {
        map = new Map()
        byHabit.set(override.habitId, map)
      }
      map.set(override.date, override)
    }
    return serverHabits.map((habit) => {
      const map = byHabit.get(habit.id)
      if (!map) return habit
      const dates = new Set(habit.dates)
      const recentByDate = new Map(
        habit.recent.map((entry) => [entry.date, entry]),
      )
      for (const [date, override] of map) {
        if (override.value) {
          dates.add(date)
          recentByDate.set(date, {
            date,
            createdAt: override.createdAt ?? new Date().toISOString(),
          })
        } else {
          dates.delete(date)
          recentByDate.delete(date)
        }
      }
      return {
        ...habit,
        dates: [...dates].sort(),
        recent: [...recentByDate.values()].sort(
          (left, right) =>
            left.date.localeCompare(right.date) ||
            left.createdAt.localeCompare(right.createdAt),
        ),
      }
    })
  }

  function emit(): void {
    snapshot = {
      owner: currentUser,
      status,
      habits: displayedHabits(),
      cards,
      toast,
    }
    for (const listener of listeners) listener()
  }

  function showNotice(message: string): void {
    toastSeq += 1
    toast = {
      key: toastSeq,
      kind: 'notice',
      message,
      actionLabel: '知道了',
    }
    undo = null
  }

  function showUndo(record: UndoRecord): void {
    toastSeq += 1
    record.key = toastSeq
    toast = {
      key: toastSeq,
      kind: 'undo',
      message: '已删除',
      actionLabel: '撤销',
    }
    undo = record
  }

  function activeAndPaused(habits: readonly HabitDto[]): {
    active: HabitDto[]
    paused: HabitDto[]
  } {
    return {
      active: habits.filter((habit) => habit.status === 'active'),
      paused: habits.filter((habit) => habit.status === 'paused'),
    }
  }

  function groupKey(statusValue: HabitStatus): 'active' | 'paused' {
    return statusValue === 'paused' ? 'paused' : 'active'
  }

  function replaceOrInsert(
    habit: HabitDto,
    forceEndOfGroup = false,
  ): void {
    const existingIndex = serverHabits.findIndex((item) => item.id === habit.id)
    if (existingIndex === -1) {
      const { active, paused } = activeAndPaused(serverHabits)
      if (groupKey(habit.status) === 'active') {
        serverHabits = [...active, habit, ...paused]
      } else {
        serverHabits = [...active, ...paused, habit]
      }
      return
    }
    const previous = serverHabits[existingIndex]
    if (forceEndOfGroup || previous.status !== habit.status) {
      const others = serverHabits.filter((item) => item.id !== habit.id)
      const { active, paused } = activeAndPaused(others)
      if (groupKey(habit.status) === 'active') {
        serverHabits = [...active, habit, ...paused]
      } else {
        serverHabits = [...active, ...paused, habit]
      }
      return
    }
    serverHabits = serverHabits.map((item) =>
      item.id === habit.id ? habit : item,
    )
  }

  function insertIntoGroup(
    habit: HabitDto,
    group: 'active' | 'paused',
    index: number,
  ): void {
    const others = serverHabits.filter((item) => item.id !== habit.id)
    const { active, paused } = activeAndPaused(others)
    const target = group === 'active' ? active : paused
    const at = Math.max(0, Math.min(index, target.length))
    target.splice(at, 0, habit)
    serverHabits = [...active, ...paused]
  }

  function applyList(
    result: HabitsListResult,
    fetchStartSeq: number,
    forceServerOrder: boolean,
  ): void {
    const localById = new Map(serverHabits.map((habit) => [habit.id, habit]))
    const fetchedIds = new Set(result.habits.map((habit) => habit.id))

    const fetchedActive: HabitDto[] = []
    const fetchedPaused: HabitDto[] = []
    const fetchedServerActiveIds: string[] = []

    for (const fetched of result.habits) {
      if ((deletedSeq.get(fetched.id) ?? 0) > fetchStartSeq) continue
      if (fetched.status === 'active') fetchedServerActiveIds.push(fetched.id)
      const local = localById.get(fetched.id)
      const localWins =
        local !== undefined &&
        (touchedSeq.get(fetched.id) ?? 0) > fetchStartSeq
      const merged = localWins ? local : fetched
      if (merged.status === 'active') fetchedActive.push(merged)
      else fetchedPaused.push(merged)
    }

    // 列表刷新前刚新建、还没出现在服务器列表里的，也要留在这里。
    for (const local of serverHabits) {
      if (fetchedIds.has(local.id)) continue
      if ((touchedSeq.get(local.id) ?? 0) <= fetchStartSeq) continue
      if (local.status === 'active') fetchedActive.push(local)
      else fetchedPaused.push(local)
    }

    const preserveLocalOrder =
      !forceServerOrder &&
      (sortInFlightOrder !== null ||
        sortPendingOrder !== null ||
        sortConfirmedSeq > fetchStartSeq)

    let active: HabitDto[]
    let paused: HabitDto[]
    if (preserveLocalOrder) {
      const localActive = serverHabits
        .filter((habit) => habit.status === 'active')
        .map((habit) => habit.id)
      const localPaused = serverHabits
        .filter((habit) => habit.status === 'paused')
        .map((habit) => habit.id)
      const activeMap = new Map(fetchedActive.map((habit) => [habit.id, habit]))
      const pausedMap = new Map(fetchedPaused.map((habit) => [habit.id, habit]))
      active = []
      for (const id of localActive) {
        const habit = activeMap.get(id)
        if (habit) {
          active.push(habit)
          activeMap.delete(id)
        }
      }
      for (const habit of fetchedActive) {
        if (activeMap.has(habit.id)) active.push(habit)
      }
      paused = []
      for (const id of localPaused) {
        const habit = pausedMap.get(id)
        if (habit) {
          paused.push(habit)
          pausedMap.delete(id)
        }
      }
      for (const habit of fetchedPaused) {
        if (pausedMap.has(habit.id)) paused.push(habit)
      }
    } else {
      active = fetchedActive
      paused = fetchedPaused
    }

    serverHabits = [...active, ...paused]
    confirmedActiveOrder = fetchedServerActiveIds

    for (const [key, override] of checkinOverrides) {
      if (!override.pending && override.seq <= fetchStartSeq) {
        checkinOverrides.delete(key)
      }
    }
    if (cardsSeq <= fetchStartSeq) cards = result.cards

    for (const [id, seq] of touchedSeq) {
      if (seq <= fetchStartSeq) touchedSeq.delete(id)
    }
    for (const [id, seq] of deletedSeq) {
      if (seq <= fetchStartSeq) deletedSeq.delete(id)
    }
  }

  async function load(): Promise<void> {
    if (listLoading) return
    const epoch = sessionEpoch
    const requestId = ++listRequestId
    listLoading = true
    status = 'loading'
    emit()
    const fetchStartSeq = mutationSeq
    try {
      const result = await api.list()
      if (epoch !== sessionEpoch || requestId !== listRequestId) return
      applyList(result, fetchStartSeq, false)
      status = 'ready'
      listLoading = false
      emit()
    } catch (error) {
      if (epoch !== sessionEpoch || requestId !== listRequestId) return
      if (isAbort(error)) {
        listLoading = false
        return
      }
      status = 'error'
      listLoading = false
      emit()
    }
  }

  async function refresh(): Promise<void> {
    if (listLoading) return
    const epoch = sessionEpoch
    const requestId = ++listRequestId
    listLoading = true
    const fetchStartSeq = mutationSeq
    try {
      const result = await api.list()
      if (epoch !== sessionEpoch || requestId !== listRequestId) return
      applyList(result, fetchStartSeq, false)
      status = 'ready'
      listLoading = false
      emit()
    } catch (error) {
      if (epoch !== sessionEpoch || requestId !== listRequestId) return
      listLoading = false
      if (isAbort(error)) return
      // 悄悄刷新失败不打扰页面，保留原来看到的内容。
    }
  }

  function setHabitDate(
    habitId: string,
    date: string,
    done: boolean,
    createdAt: string | null,
  ): void {
    serverHabits = serverHabits.map((habit) => {
      if (habit.id !== habitId) return habit
      const has = habit.dates.includes(date)
      if (has === done) return habit
      const dates = done
        ? [...habit.dates, date].sort()
        : habit.dates.filter((item) => item !== date)
      const recentByDate = new Map(
        habit.recent.map((entry) => [entry.date, entry]),
      )
      if (done) {
        recentByDate.set(date, {
          date,
          createdAt: createdAt ?? new Date().toISOString(),
        })
      } else {
        recentByDate.delete(date)
      }
      return {
        ...habit,
        dates,
        recent: [...recentByDate.values()].sort(
          (left, right) =>
            left.date.localeCompare(right.date) ||
            left.createdAt.localeCompare(right.createdAt),
        ),
      }
    })
  }

  function pumpCheckin(key: string, op: CheckinOp): void {
    if (op.inFlight) return
    const epoch = sessionEpoch
    const separator = key.indexOf('\u0000')
    const habitId = key.slice(0, separator)
    const date = key.slice(separator + 1)
    const version = op.version
    const done = op.desired
    op.inFlight = true
    void (async () => {
      try {
        const result: HabitCheckinResult = await api.checkin(habitId, date, {
          done,
          today,
        })
        if (epoch !== sessionEpoch) return
        const current = checkinOverrides.get(key)
        setHabitDate(
          habitId,
          date,
          result.done,
          result.done
            ? (current?.createdAt ?? new Date().toISOString())
            : null,
        )
        cards = result.cards
        cardsSeq = ++mutationSeq
        if (op.version !== version) {
          // 连着点时，后点的那一下还没发；保留界面上的最后结果，接着发。
          const latest = op.desired
          checkinOverrides.set(key, {
            habitId,
            date,
            value: latest,
            seq: current?.seq ?? ++mutationSeq,
            pending: true,
            createdAt: latest
              ? (current?.createdAt ?? new Date().toISOString())
              : null,
          })
          op.inFlight = false
          emit()
          pumpCheckin(key, op)
          return
        }
        checkinOps.delete(key)
        checkinOverrides.set(key, {
          habitId,
          date,
          value: result.done,
          seq: ++mutationSeq,
          pending: false,
          createdAt: result.done
            ? (current?.createdAt ?? new Date().toISOString())
            : null,
        })
        op.inFlight = false
        emit()
      } catch (error) {
        if (epoch !== sessionEpoch) return
        if (isAbort(error)) {
          op.inFlight = false
          return
        }
        // 没存上：只弹回这一个，别的习惯和别的日期都不动。
        if (checkinOps.get(key) === op) checkinOps.delete(key)
        op.inFlight = false
        checkinOverrides.delete(key)
        showNotice('没存上，已经改回来了')
        emit()
      }
    })()
  }

  function startSortPump(): void {
    if (sortInFlightOrder !== null) return
    if (sortPendingOrder === null) return
    const order = sortPendingOrder
    sortPendingOrder = null
    sortInFlightOrder = order
    const epoch = sessionEpoch
    void (async () => {
      try {
        await api.reorder(order)
        if (epoch !== sessionEpoch) return
        sortInFlightOrder = null
        sortConfirmedSeq = ++mutationSeq
        confirmedActiveOrder = order.slice()
        if (sortPendingOrder !== null) {
          startSortPump()
          return
        }
        emit()
      } catch (error) {
        if (epoch !== sessionEpoch) return
        if (isAbort(error)) {
          sortInFlightOrder = null
          return
        }
        sortInFlightOrder = null
        sortPendingOrder = null
        await recoverAfterSortFailure(epoch)
      }
    })()
  }

  async function recoverAfterSortFailure(epoch: number): Promise<void> {
    try {
      const result = await api.list()
      if (epoch !== sessionEpoch) return
      applyList(result, mutationSeq, true)
      status = 'ready'
      sortConfirmedSeq = ++mutationSeq
    } catch (error) {
      if (epoch !== sessionEpoch) return
      if (isAbort(error)) return
      // 取不到服务器现在的顺序时，退到最近一次知道的服务器顺序，不留半截。
      const { active, paused } = activeAndPaused(serverHabits)
      const byId = new Map(active.map((habit) => [habit.id, habit]))
      const ordered: HabitDto[] = []
      for (const id of confirmedActiveOrder) {
        const habit = byId.get(id)
        if (habit) {
          ordered.push(habit)
          byId.delete(id)
        }
      }
      for (const habit of active) {
        if (byId.has(habit.id)) ordered.push(habit)
      }
      serverHabits = [...ordered, ...paused]
      sortConfirmedSeq = ++mutationSeq
    }
    showNotice('没存上，已经改回来了')
    emit()
  }

  function undoDelete(): void {
    const record = undo
    if (!record) {
      if (toast?.kind === 'undo') {
        toast = null
        emit()
      }
      return
    }
    const toastKey = record.key
    undo = null
    if (toast?.key === toastKey) toast = null
    emit()
    const epoch = sessionEpoch
    void (async () => {
      if (record.deleteDone) {
        await record.deleteDone.catch(() => false)
        if (epoch !== sessionEpoch) return
      }
      // 删除本身失败时已经放回去了。
      if (serverHabits.some((habit) => habit.id === record.habit.id)) return
      try {
        const { habit } = await api.restore(record.habit.id)
        if (epoch !== sessionEpoch) return
        const group = groupKey(habit.status)
        insertIntoGroup(habit, group, record.index)
        touchedSeq.set(habit.id, ++mutationSeq)
        deletedSeq.delete(habit.id)
        emit()
      } catch (error) {
        if (epoch !== sessionEpoch) return
        if (isAbort(error)) return
        const message =
          error instanceof ApiError
            ? error.message
            : '没存上，已经改回来了'
        showNotice(message)
        emit()
      }
    })()
  }

  return {
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    getSnapshot() {
      return snapshot
    },
    setAuth(username) {
      if (username === currentUser) return
      currentUser = username
      sessionEpoch += 1
      listRequestId += 1
      listLoading = false
      status = 'loading'
      serverHabits = []
      cards = null
      checkinOverrides.clear()
      checkinOps.clear()
      touchedSeq.clear()
      deletedSeq.clear()
      toast = null
      undo = null
      sortInFlightOrder = null
      sortPendingOrder = null
      sortConfirmedSeq = 0
      confirmedActiveOrder = []
      mutationSeq = 0
      cardsSeq = 0
      emit()
    },
    setToday(nextToday) {
      today = nextToday
    },
    ensureLoaded() {
      if (currentUser === null) return
      if (status === 'loading' && !listLoading) void load()
    },
    load,
    retry() {
      if (listLoading) return
      void load()
    },
    refresh,
    async createHabit(input) {
      const epoch = sessionEpoch
      const { habit: created } = await api.create({
        id: input.id,
        name: input.name,
      })
      if (epoch !== sessionEpoch) throw new RequestAbortedError()
      let habit = created
      if (created.name !== input.name) {
        // 上一次其实存上了但回应丢了，这次带着同一个 id 拿到的是旧名字：先留下它，再改成新名字。
        replaceOrInsert(created, false)
        touchedSeq.set(created.id, ++mutationSeq)
        emit()
        const { habit: renamed } = await api.update(created.id, {
          name: input.name,
        })
        if (epoch !== sessionEpoch) throw new RequestAbortedError()
        habit = renamed
      }
      replaceOrInsert(habit, false)
      touchedSeq.set(habit.id, ++mutationSeq)
      emit()
      return habit
    },
    async updateHabit(id, input) {
      const epoch = sessionEpoch
      const { habit } = await api.update(id, input)
      if (epoch !== sessionEpoch) throw new RequestAbortedError()
      replaceOrInsert(habit, false)
      touchedSeq.set(habit.id, ++mutationSeq)
      emit()
      return habit
    },
    async resumeHabit(id) {
      const target = serverHabits.find((habit) => habit.id === id)
      if (!target) return false
      if (target.status === 'active') return true
      const epoch = sessionEpoch
      const paused = serverHabits.filter((habit) => habit.status === 'paused')
      const oldPausedIndex = paused.findIndex((habit) => habit.id === id)
      replaceOrInsert({ ...target, status: 'active' }, true)
      touchedSeq.set(id, ++mutationSeq)
      emit()
      try {
        const { habit } = await api.update(id, { status: 'active' })
        if (epoch !== sessionEpoch) return false
        replaceOrInsert(habit, true)
        touchedSeq.set(habit.id, ++mutationSeq)
        emit()
        return true
      } catch (error) {
        if (epoch !== sessionEpoch) return false
        if (isAbort(error)) return false
        insertIntoGroup(target, 'paused', oldPausedIndex)
        touchedSeq.set(id, ++mutationSeq)
        showNotice('没存上，已经改回来了')
        emit()
        return false
      }
    },
    moveActive(from, to) {
      const { active, paused } = activeAndPaused(serverHabits)
      if (
        from < 0 ||
        to < 0 ||
        from >= active.length ||
        to >= active.length ||
        from === to
      ) {
        return
      }
      const next = active.slice()
      const [moved] = next.splice(from, 1)
      if (!moved) return
      next.splice(to, 0, moved)
      serverHabits = [...next, ...paused]
      mutationSeq += 1
      sortPendingOrder = next.map((habit) => habit.id)
      emit()
      startSortPump()
    },
    deleteHabit(habitOrId) {
      const id = typeof habitOrId === 'string' ? habitOrId : habitOrId.id
      const index = serverHabits.findIndex((habit) => habit.id === id)
      if (index === -1) return
      const habit = serverHabits[index]
      if (!habit) return
      const group = groupKey(habit.status)
      const groupHabits = serverHabits.filter(
        (item) => item.status === habit.status,
      )
      const groupIndex = groupHabits.findIndex((item) => item.id === id)
      serverHabits = serverHabits.filter((item) => item.id !== id)
      deletedSeq.set(id, ++mutationSeq)
      const record: UndoRecord = {
        key: 0,
        habit,
        group,
        index: groupIndex,
        deleteDone: null,
      }
      showUndo(record)
      emit()
      const epoch = sessionEpoch
      const deleteDone = api
        .remove(id)
        .then(() => true)
        .catch((error: unknown) => {
          if (epoch !== sessionEpoch) return false
          if (isAbort(error)) return false
          if (error instanceof ApiError && error.status === 404) {
            // 服务器上已经没有了，照删好了算。
            return true
          }
          if (!serverHabits.some((item) => item.id === id)) {
            insertIntoGroup(habit, group, groupIndex)
            touchedSeq.set(id, ++mutationSeq)
            deletedSeq.delete(id)
            if (toast === null || toast.key === record.key) {
              showNotice('没存上，已经改回来了')
            }
            emit()
          }
          return false
        })
      record.deleteDone = deleteDone
    },
    toggleCheckin(habitId, date) {
      const habit = serverHabits.find((item) => item.id === habitId)
      if (!habit) return
      if (habit.status !== 'active') return
      const key = checkinKey(habitId, date)
      const displayed = displayedHabits().find((item) => item.id === habitId)
      const done = displayed?.dates.includes(date) ?? false
      const desired = !done
      let op = checkinOps.get(key)
      if (!op) {
        op = { desired, version: 0, inFlight: false }
        checkinOps.set(key, op)
      }
      op.desired = desired
      op.version += 1
      checkinOverrides.set(key, {
        habitId,
        date,
        value: desired,
        seq: ++mutationSeq,
        pending: true,
        createdAt: desired ? new Date().toISOString() : null,
      })
      emit()
      pumpCheckin(key, op)
    },
    toastAction() {
      if (toast?.kind === 'undo') undoDelete()
      else if (toast !== null) {
        toast = null
        emit()
      }
    },
    dismissToast(key) {
      if (key !== undefined && toast?.key !== key) return
      const hadToast = toast !== null
      toast = null
      undo = null
      if (hadToast) emit()
    },
  }
}
