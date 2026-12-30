// 打卡习惯的取数与先显示后保存：学习页、今天页、习惯管理页共用这一份。
// 所有读写只针对当前登录的人；换人、退出时会把上一个人的习惯、提示和没回来的结果都作废。
import {
  DEFAULT_MAKEUP,
  MAKEUP_TASK_OPEN,
} from '../../../shared/schemas/makeup.ts'
import type {
  HabitDto,
  HabitStatus,
  MakeupCards,
  MakeupSettings,
} from '../../../shared/schemas/index.ts'
import { computeStreak } from '../../../shared/logic/streak.ts'
import { ApiError, RequestAbortedError } from '../../lib/api'
import type { HabitCheckinResult, HabitsApi, HabitsListResult } from './habitsApi'
import { canToggleMakeupDay } from './makeupLogic.ts'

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
  moveActiveById(id: string, to: number): void
  deleteHabit(habitOrId: HabitDto | string): void
  toggleCheckin(habitId: string, date: string): void
  claimCard(): Promise<boolean>
  setMakeup(makeup: MakeupSettings): void
  toastAction(): void
  dismissToast(key?: number): void
}

interface CheckinOverride {
  habitId: string
  date: string
  value: boolean
  seq: number
  createdAt: string | null
}

interface CheckinOp {
  desired: boolean
  version: number
  inFlight: boolean
  lastStartSeq: number
}

interface CheckinDateOp {
  habitId: string
  date: string
  value: boolean
  seq: number
  createdAt: string | null
}

interface PendingHabitOp {
  opId: number
  habitId: string
  kind: 'update' | 'resume'
  patch: { name?: string; status?: HabitStatus }
  seq: number
  startSeq: number
  resolve: (habit: HabitDto) => void
  reject: (error: unknown) => void
}

interface PendingCreate {
  id: string
  name: string
  habit: HabitDto
  seq: number
  startSeq: number
  resolve: (habit: HabitDto) => void
  reject: (error: unknown) => void
}

interface LocalAdd {
  seq: number
  habit: HabitDto
  placement:
    | { type: 'end' }
    | { type: 'insert'; group: 'active' | 'paused'; index: number }
}

interface DeleteOp {
  id: string
  habit: HabitDto
  group: 'active' | 'paused'
  index: number
  seq: number
  startSeq: number
  outcome: 'pending' | 'success' | 'failed'
  unknown: boolean
  undoRequested: boolean
  record: UndoRecord
  toastKey: number
}

interface PendingRestore {
  seq: number
  habit: HabitDto
  group: 'active' | 'paused'
  index: number
  op: DeleteOp
}

interface UndoRecord {
  key: number
  habit: HabitDto
  group: 'active' | 'paused'
  index: number
  op: DeleteOp
}

interface PendingNotice {
  message: string
  award?: { habitId: string; date: string }
}

interface MutationRuntime {
  epoch: number
  queue: Array<(epoch: number) => Promise<void> | void>
  running: boolean
}

interface ListTask {
  mode: 'load' | 'refresh'
  mergeSeq?: number
  cardMergeSeq?: number
  cardReconcile?: boolean
  forceServerOrder?: boolean
  resolve: () => void
  onSuccess?: () => void
  onError?: (error: unknown) => void
}

interface ListRuntime {
  epoch: number
  queue: ListTask[]
  running: boolean
}

function checkinKey(habitId: string, date: string): string {
  return `${habitId}\u0000${date}`
}

function parseCheckinKey(key: string): { habitId: string; date: string } {
  const separator = key.indexOf('\u0000')
  return {
    habitId: key.slice(0, separator),
    date: key.slice(separator + 1),
  }
}

function isAbort(error: unknown): boolean {
  return error instanceof RequestAbortedError
}

function cloneHabit(habit: HabitDto): HabitDto {
  return {
    ...habit,
    dates: [...habit.dates],
    recent: habit.recent.map((entry) => ({ ...entry })),
  }
}

function cloneCards(cards: MakeupCards): MakeupCards {
  return { left: cards.left, lastClaimDate: cards.lastClaimDate }
}

function setHabitDateOn(
  habit: HabitDto,
  date: string,
  done: boolean,
  createdAt: string | null,
): HabitDto {
  const has = habit.dates.includes(date)
  if (has === done && done) {
    const existing = habit.recent.find((entry) => entry.date === date)
    if (existing && (createdAt === null || existing.createdAt === createdAt)) {
      return habit
    }
  } else if (has === done) {
    return habit
  }
  const dates = done
    ? has
      ? [...habit.dates]
      : [...habit.dates, date].sort()
    : habit.dates.filter((item) => item !== date)
  const recentByDate = new Map(
    habit.recent.map((entry) => [entry.date, entry]),
  )
  if (done) {
    const previous = recentByDate.get(date)
    if (!previous || (createdAt !== null && previous.createdAt !== createdAt)) {
      recentByDate.set(date, {
        date,
        createdAt: createdAt ?? previous?.createdAt ?? new Date().toISOString(),
      })
    }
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

export function createHabitsStore(options: HabitsStoreOptions): HabitsStore {
  const { api } = options
  const listeners = new Set<() => void>()

  let currentUser: string | null = null
  let sessionEpoch = 0
  let today = options.initialToday

  let status: HabitsStatus = 'loading'
  let confirmedHabits: HabitDto[] = []
  let confirmedCards: MakeupCards | null = null
  let makeupSettings: MakeupSettings = { ...DEFAULT_MAKEUP }
  let claimOp: { today: string } | null = null
  let giftToast: {
    habitId: string
    date: string
    toastKey: number | null
  } | null = null
  let pendingNotice: PendingNotice | null = null
  let mutationSeq = 0
  let cardsSeq = 0
  let appliedCardStartSeq = 0
  let cardOpsInFlight = 0
  let cardNeedsReconcile = false
  let cardReconcileFailed = false
  let cardReconcileScheduled = false
  let cardFrozenLeftDelta = 0
  let activeListCardOverlap: { overlapped: boolean } | null = null
  let opIdSeq = 0

  const tombstones = new Set<string>()
  const localName = new Map<string, { value: string; seq: number }>()
  const localStatus = new Map<
    string,
    { value: HabitStatus; seq: number; moved: boolean }
  >()
  const localAdds = new Map<string, LocalAdd>()
  const confirmedDateOps = new Map<string, CheckinDateOp>()
  const pendingOps = new Map<string, PendingHabitOp[]>()
  const pendingCreates = new Map<string, PendingCreate>()
  const deleteOps = new Map<string, DeleteOp>()
  const pendingRestores = new Map<string, PendingRestore>()

  const checkinPending = new Map<string, CheckinOverride>()
  const checkinOps = new Map<string, CheckinOp>()

  let activeOrderOverride: { ids: string[]; seq: number } | null = null
  let sortPendingOrder: string[] | null = null
  let sortInFlightOrder: string[] | null = null
  let sortPumpRunning = false
  let confirmedActiveOrder: string[] = []

  let toast: HabitsToastState | null = null
  let undo: UndoRecord | null = null
  let toastSeq = 0

  let mutationRuntime: MutationRuntime = createMutationRuntime(sessionEpoch)
  let listRuntime: ListRuntime = createListRuntime(sessionEpoch)

  let snapshot: HabitsSnapshot = {
    owner: null,
    status,
    habits: [],
    cards: null,
    toast: null,
  }

  function createMutationRuntime(epoch: number): MutationRuntime {
    return { epoch, queue: [], running: false }
  }

  function createListRuntime(epoch: number): ListRuntime {
    return { epoch, queue: [], running: false }
  }

  /** 先显示的张数：服务器确认的张数加上还没回来的补打/取消/领卡。 */
  function pendingCardsDelta(): number {
    if (!confirmedCards || !makeupSettings.on) return 0
    let delta = 0
    for (const [key, override] of checkinPending) {
      const { habitId, date } = parseCheckinKey(key)
      const confirmed = confirmedHabits.find((habit) => habit.id === habitId)
      if (!confirmed) continue
      // 今天送的卡、取消今天收回的卡以后台回答为准。
      if (date >= today) continue
      const confirmedDone = confirmed.dates.includes(date)
      if (override.value === confirmedDone) continue
      delta += override.value ? -1 : 1
    }
    if (claimOp && confirmedCards.lastClaimDate !== claimOp.today) {
      delta += 1
    }
    return delta
  }

  function displayedCards(): MakeupCards | null {
    if (!confirmedCards) return null
    const frozen = makeupSettings.on ? cardFrozenLeftDelta : 0
    const left = Math.max(0, confirmedCards.left + frozen + pendingCardsDelta())
    return {
      left,
      lastClaimDate:
        claimOp && confirmedCards.lastClaimDate !== claimOp.today
          ? claimOp.today
          : confirmedCards.lastClaimDate,
    }
  }

  function emit(): void {
    snapshot = {
      owner: currentUser,
      status,
      habits: displayedHabits(),
      cards: displayedCards(),
      toast,
    }
    for (const listener of listeners) listener()
  }

  function showNoticeInternal(
    message: string,
    award?: { habitId: string; date: string },
  ): void {
    if (undo !== null) {
      pendingNotice = award ? { message, award } : { message }
      giftToast = award ? { ...award, toastKey: null } : null
      return
    }
    pendingNotice = null
    toastSeq += 1
    toast = {
      key: toastSeq,
      kind: 'notice',
      message,
      actionLabel: '知道了',
    }
    giftToast = award ? { ...award, toastKey: toastSeq } : null
  }

  function showNotice(message: string): void {
    showNoticeInternal(message)
  }

  function showPendingNotice(): void {
    if (undo !== null || pendingNotice === null) return
    const next = pendingNotice
    pendingNotice = null
    toastSeq += 1
    toast = {
      key: toastSeq,
      kind: 'notice',
      message: next.message,
      actionLabel: '知道了',
    }
    giftToast = next.award ? { ...next.award, toastKey: toastSeq } : null
  }

  function showAwardNotice(
    habitId: string,
    date: string,
    days: number,
  ): void {
    showNoticeInternal(`打满 ${days} 天，送你 1 张补打卡`, { habitId, date })
  }

  function clearAwardNotice(habitId: string, date: string): void {
    if (!giftToast) return
    if (giftToast.habitId !== habitId || giftToast.date !== date) return
    const key = giftToast.toastKey
    giftToast = null
    if (key !== null && toast && toast.key === key) {
      toast = null
      return
    }
    if (
      pendingNotice?.award &&
      pendingNotice.award.habitId === habitId &&
      pendingNotice.award.date === date
    ) {
      pendingNotice = null
    }
  }

  function showUndo(record: UndoRecord): void {
    if (
      giftToast &&
      giftToast.toastKey !== null &&
      toast?.key === giftToast.toastKey
    ) {
      giftToast = null
    }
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

  function groupKey(statusValue: HabitStatus): 'active' | 'paused' {
    return statusValue === 'paused' ? 'paused' : 'active'
  }

  /** 把已知的本地打卡结果重新套到服务器回来的习惯上，免得旧列表把它盖掉。 */
  function applyDateOps(habit: HabitDto): HabitDto {
    let result = habit
    for (const op of confirmedDateOps.values()) {
      if (op.habitId !== habit.id) continue
      result = setHabitDateOn(result, op.date, op.value, op.createdAt)
    }
    return result
  }

  function displayedHabits(): HabitDto[] {
    interface Draft {
      habit: HabitDto
      order: number
      append: boolean
      appendSeq: number
    }
    const drafts = new Map<string, Draft>()
    let order = 0
    for (const habit of confirmedHabits) {
      drafts.set(habit.id, {
        habit: cloneHabit(habit),
        order: order++,
        append: false,
        appendSeq: 0,
      })
    }
    const creates = [...pendingCreates.values()].sort((a, b) => a.seq - b.seq)
    for (const created of creates) {
      if (tombstones.has(created.id)) continue
      const existing = drafts.get(created.id)
      if (existing) {
        drafts.set(created.id, {
          ...existing,
          habit: {
            ...existing.habit,
            name: created.habit.name,
            status: created.habit.status,
          },
        })
      } else {
        drafts.set(created.id, {
          habit: cloneHabit(created.habit),
          order: order++,
          append: true,
          appendSeq: created.seq,
        })
      }
    }
    for (const [id, ops] of pendingOps) {
      const draft = drafts.get(id)
      if (!draft) continue
      let habit = draft.habit
      let append = draft.append
      let appendSeq = draft.appendSeq
      for (const op of [...ops].sort((a, b) => a.seq - b.seq)) {
        if (op.patch.name !== undefined) {
          habit = { ...habit, name: op.patch.name }
        }
        if (op.patch.status !== undefined && op.patch.status !== habit.status) {
          habit = { ...habit, status: op.patch.status }
          append = true
          appendSeq = op.seq
        }
      }
      drafts.set(id, { ...draft, habit, append, appendSeq })
    }

    const activeNormal: Array<{ id: string; order: number }> = []
    const pausedNormal: Array<{ id: string; order: number }> = []
    const activeAppend: Array<{ id: string; seq: number; order: number }> = []
    const pausedAppend: Array<{ id: string; seq: number; order: number }> = []
    for (const [id, draft] of drafts) {
      if (draft.append) {
        const target =
          draft.habit.status === 'active' ? activeAppend : pausedAppend
        target.push({ id, seq: draft.appendSeq, order: draft.order })
      } else if (draft.habit.status === 'active') {
        activeNormal.push({ id, order: draft.order })
      } else {
        pausedNormal.push({ id, order: draft.order })
      }
    }
    activeNormal.sort((a, b) => a.order - b.order)
    pausedNormal.sort((a, b) => a.order - b.order)
    activeAppend.sort((a, b) => a.seq - b.seq || a.order - b.order)
    pausedAppend.sort((a, b) => a.seq - b.seq || a.order - b.order)

    let activeIds = [
      ...activeNormal.map((row) => row.id),
      ...activeAppend.map((row) => row.id),
    ]
    const pausedIds = [
      ...pausedNormal.map((row) => row.id),
      ...pausedAppend.map((row) => row.id),
    ]
    if (activeOrderOverride) {
      const activeSet = new Set(activeIds)
      const ordered: string[] = []
      for (const id of activeOrderOverride.ids) {
        if (activeSet.has(id) && !ordered.includes(id)) ordered.push(id)
      }
      for (const id of activeIds) {
        if (!ordered.includes(id)) ordered.push(id)
      }
      activeIds = ordered
    }

    const pendingByHabit = new Map<string, CheckinOverride[]>()
    for (const override of checkinPending.values()) {
      const list = pendingByHabit.get(override.habitId) ?? []
      list.push(override)
      pendingByHabit.set(override.habitId, list)
    }

    const result: HabitDto[] = []
    for (const id of [...activeIds, ...pausedIds]) {
      const draft = drafts.get(id)
      if (!draft) continue
      let habit = draft.habit
      const overrides = pendingByHabit.get(id)
      if (overrides && overrides.length > 0) {
        const dates = new Set(habit.dates)
        const recentByDate = new Map(
          habit.recent.map((entry) => [entry.date, entry]),
        )
        for (const override of overrides) {
          if (override.value) {
            dates.add(override.date)
            recentByDate.set(override.date, {
              date: override.date,
              createdAt: override.createdAt ?? new Date().toISOString(),
            })
          } else {
            dates.delete(override.date)
            recentByDate.delete(override.date)
          }
        }
        habit = {
          ...habit,
          dates: [...dates].sort(),
          recent: [...recentByDate.values()].sort(
            (left, right) =>
              left.date.localeCompare(right.date) ||
              left.createdAt.localeCompare(right.createdAt),
          ),
        }
      }
      result.push(habit)
    }
    return result
  }

  function replaceConfirmedHabit(
    habit: HabitDto,
    options: { moveOnStatusChange: boolean; forceEnd?: boolean },
  ): void {
    const { active, paused } = activeAndPaused(confirmedHabits)
    const existingIndex = confirmedHabits.findIndex(
      (item) => item.id === habit.id,
    )
    const previous = existingIndex >= 0 ? confirmedHabits[existingIndex] : null
    if (
      previous === null ||
      options.forceEnd ||
      (options.moveOnStatusChange && previous.status !== habit.status)
    ) {
      const others = confirmedHabits.filter((item) => item.id !== habit.id)
      const groups = activeAndPaused(others)
      if (groupKey(habit.status) === 'active') {
        confirmedHabits = [...groups.active, habit, ...groups.paused]
      } else {
        confirmedHabits = [...groups.active, ...groups.paused, habit]
      }
      return
    }
    confirmedHabits = confirmedHabits.map((item) =>
      item.id === habit.id ? habit : item,
    )
    // 保留分组顺序：active 在前 paused 在后。
    const groups = activeAndPaused(confirmedHabits)
    confirmedHabits = [...groups.active, ...groups.paused]
    void active
    void paused
  }

  function insertConfirmedHabit(
    habit: HabitDto,
    group: 'active' | 'paused',
    index: number,
  ): void {
    const others = confirmedHabits.filter((item) => item.id !== habit.id)
    const groups = activeAndPaused(others)
    const target = group === 'active' ? groups.active : groups.paused
    const at = Math.max(0, Math.min(index, target.length))
    target.splice(at, 0, habit)
    confirmedHabits = [...groups.active, ...groups.paused]
  }

  function removeConfirmedHabit(id: string): void {
    confirmedHabits = confirmedHabits.filter((habit) => habit.id !== id)
  }

  function insertIntoOverride(
    id: string,
    group: 'active' | 'paused',
    index: number,
  ): void {
    if (!activeOrderOverride || group !== 'active') return
    if (activeOrderOverride.ids.includes(id)) return
    const ids = [...activeOrderOverride.ids]
    ids.splice(Math.max(0, Math.min(index, ids.length)), 0, id)
    activeOrderOverride = { ids, seq: ++mutationSeq }
  }

  function removeFromOverride(id: string): void {
    if (!activeOrderOverride) return
    if (!activeOrderOverride.ids.includes(id)) return
    activeOrderOverride = {
      ids: activeOrderOverride.ids.filter((item) => item !== id),
      seq: activeOrderOverride.seq,
    }
  }

  function applyList(
    result: HabitsListResult,
    fetchStartSeq: number,
    forceServerOrder: boolean,
    cardFetchStartSeq: number = fetchStartSeq,
    cardApply?: boolean,
  ): void {
    const oldById = new Map(confirmedHabits.map((habit) => [habit.id, habit]))
    const mergedById = new Map<string, HabitDto>()
    const activeIds: string[] = []
    const pausedIds: string[] = []
    const appendActive: Array<{ id: string; seq: number }> = []
    const appendPaused: Array<{ id: string; seq: number }> = []
    const inserts: Array<{
      id: string
      group: 'active' | 'paused'
      index: number
      seq: number
    }> = []
    const fetchedIds = new Set<string>()

    for (const fetched of result.habits) {
      fetchedIds.add(fetched.id)
      if (tombstones.has(fetched.id)) continue
      const nameOp = localName.get(fetched.id)
      const statusOp = localStatus.get(fetched.id)
      const nameWins = nameOp !== undefined && nameOp.seq > fetchStartSeq
      const statusWins =
        statusOp !== undefined && statusOp.seq > fetchStartSeq
      const name = nameWins ? nameOp.value : fetched.name
      const nextStatus = statusWins ? statusOp.value : fetched.status
      const habit: HabitDto = {
        ...fetched,
        name,
        status: nextStatus,
        dates: [...fetched.dates],
        recent: fetched.recent.map((entry) => ({ ...entry })),
      }
      mergedById.set(fetched.id, habit)
      if (statusWins && statusOp.moved) {
        ;(nextStatus === 'active' ? appendActive : appendPaused).push({
          id: fetched.id,
          seq: statusOp.seq,
        })
      } else if (nextStatus === 'active') {
        activeIds.push(fetched.id)
      } else {
        pausedIds.push(fetched.id)
      }
    }

    for (const [id, add] of localAdds) {
      if (add.seq <= fetchStartSeq) continue
      if (tombstones.has(id) || fetchedIds.has(id) || mergedById.has(id)) {
        continue
      }
      const source = oldById.get(id) ?? add.habit
      const habit = cloneHabit(source)
      mergedById.set(id, habit)
      if (add.placement.type === 'end') {
        ;(habit.status === 'active' ? appendActive : appendPaused).push({
          id,
          seq: add.seq,
        })
      } else {
        inserts.push({
          id,
          group: add.placement.group,
          index: add.placement.index,
          seq: add.seq,
        })
      }
    }
    // 撤销的恢复请求还没回来：服务器列表里可能暂时还没有它，也要一直显示着。
    for (const [id, restore] of pendingRestores) {
      if (tombstones.has(id) || fetchedIds.has(id) || mergedById.has(id)) {
        continue
      }
      if (deleteOps.get(id) !== restore.op) continue
      const source = oldById.get(id) ?? restore.habit
      const habit = cloneHabit(source)
      mergedById.set(id, habit)
      inserts.push({
        id,
        group: restore.group,
        index: restore.index,
        seq: restore.seq,
      })
    }

    appendActive.sort((a, b) => a.seq - b.seq)
    appendPaused.sort((a, b) => a.seq - b.seq)
    activeIds.push(...appendActive.map((row) => row.id))
    pausedIds.push(...appendPaused.map((row) => row.id))
    inserts.sort((a, b) => a.seq - b.seq)
    for (const insert of inserts) {
      const target = insert.group === 'active' ? activeIds : pausedIds
      const existing = target.indexOf(insert.id)
      if (existing >= 0) target.splice(existing, 1)
      const at = Math.max(0, Math.min(insert.index, target.length))
      target.splice(at, 0, insert.id)
    }

    const sorting = sortPendingOrder !== null || sortInFlightOrder !== null
    const preserveLocalOrder =
      !forceServerOrder &&
      (sorting ||
        (activeOrderOverride !== null &&
          activeOrderOverride.seq > fetchStartSeq))
    if (preserveLocalOrder) {
      const desired =
        activeOrderOverride?.ids ??
        confirmedHabits
          .filter((habit) => habit.status === 'active')
          .map((habit) => habit.id)
      const activeSet = new Set(activeIds)
      const ordered: string[] = []
      for (const id of desired) {
        if (activeSet.has(id) && !ordered.includes(id)) ordered.push(id)
      }
      for (const id of activeIds) {
        if (!ordered.includes(id)) ordered.push(id)
      }
      activeIds.length = 0
      activeIds.push(...ordered)
    }
    if (
      activeOrderOverride !== null &&
      activeOrderOverride.seq <= fetchStartSeq
    ) {
      activeOrderOverride = null
    }

    const nextHabits = [...activeIds, ...pausedIds]
      .map((id) => mergedById.get(id))
      .filter((habit): habit is HabitDto => habit !== undefined)

    for (const [key, op] of [...confirmedDateOps]) {
      if (op.seq > fetchStartSeq) {
        const index = nextHabits.findIndex((habit) => habit.id === op.habitId)
        if (index >= 0) {
          nextHabits[index] = setHabitDateOn(
            nextHabits[index]!,
            op.date,
            op.value,
            op.createdAt,
          )
        }
      } else {
        // 服务器回来的日期已经能对上这一笔时，把最近记录补齐
        // （有的列表只保证 dates 完整）；对不上就以服务器为准。
        const index = nextHabits.findIndex((habit) => habit.id === op.habitId)
        if (index >= 0) {
          const habit = nextHabits[index]!
          if (op.value && habit.dates.includes(op.date)) {
            if (!habit.recent.some((entry) => entry.date === op.date)) {
              nextHabits[index] = setHabitDateOn(
                habit,
                op.date,
                true,
                op.createdAt,
              )
            }
          } else if (!op.value && !habit.dates.includes(op.date)) {
            if (habit.recent.some((entry) => entry.date === op.date)) {
              nextHabits[index] = setHabitDateOn(
                habit,
                op.date,
                false,
                null,
              )
            }
          }
        }
        confirmedDateOps.delete(key)
      }
    }
    confirmedHabits = nextHabits

    for (const [id, value] of localName) {
      if (value.seq <= fetchStartSeq) localName.delete(id)
    }
    for (const [id, value] of localStatus) {
      if (value.seq <= fetchStartSeq) localStatus.delete(id)
    }
    for (const [id, add] of localAdds) {
      if (add.seq <= fetchStartSeq) localAdds.delete(id)
    }
    if (cardApply === undefined) {
      if (cardsSeq <= cardFetchStartSeq) {
        confirmedCards = cloneCards(result.cards)
      }
    } else if (cardApply) {
      confirmedCards = cloneCards(result.cards)
    }
    confirmedActiveOrder = result.habits
      .filter((habit) => habit.status === 'active')
      .map((habit) => habit.id)
    if (giftToast && makeupSettings.on && cardApply === true) {
      const shown = displayedHabits()
      const habit = shown.find((item) => item.id === giftToast?.habitId)
      if (!habit || !habit.dates.includes(giftToast.date)) {
        clearAwardNotice(giftToast.habitId, giftToast.date)
      }
    }
  }

  function enqueueMutation(
    task: (epoch: number) => Promise<void> | void,
  ): void {
    const runtime = mutationRuntime
    runtime.queue.push(task)
    if (!runtime.running) void pumpMutations(runtime)
  }

  async function pumpMutations(runtime: MutationRuntime): Promise<void> {
    runtime.running = true
    while (runtime.queue.length > 0) {
      if (runtime.epoch !== sessionEpoch) {
        runtime.queue.length = 0
        break
      }
      const task = runtime.queue.shift()
      if (!task) continue
      try {
        await task(runtime.epoch)
      } catch {
        // 每个任务自己处理错误，不让队列停住。
      }
    }
    runtime.running = false
  }

  function enqueueList(task: ListTask): void {
    const runtime = listRuntime
    runtime.queue.push(task)
    if (!runtime.running) void pumpList(runtime)
  }

  async function pumpList(runtime: ListRuntime): Promise<void> {
    runtime.running = true
    while (runtime.queue.length > 0) {
      if (runtime.epoch !== sessionEpoch) {
        const pending = runtime.queue.splice(0)
        for (const task of pending) task.resolve()
        break
      }
      const task = runtime.queue.shift()
      if (!task) continue
      try {
        await executeList(task, runtime.epoch)
      } finally {
        task.resolve()
      }
    }
    runtime.running = false
  }

  function listBusy(): boolean {
    return listRuntime.running || listRuntime.queue.length > 0
  }

  function cardRequestStarted(): void {
    if (makeupSettings.on) {
      if (cardOpsInFlight > 0) cardNeedsReconcile = true
      if (activeListCardOverlap !== null) {
        activeListCardOverlap.overlapped = true
        cardNeedsReconcile = true
      }
    }
    cardOpsInFlight += 1
  }

  function cardRequestSettled(epoch: number): void {
    if (epoch !== sessionEpoch) return
    if (cardOpsInFlight > 0) cardOpsInFlight -= 1
  }

  function maybeScheduleCardReconcile(): void {
    if (currentUser === null) return
    if (!makeupSettings.on) return
    if (!cardNeedsReconcile) return
    if (cardReconcileFailed) return
    if (cardOpsInFlight > 0) return
    if (cardReconcileScheduled) return
    cardReconcileScheduled = true
    enqueueList({
      mode: 'refresh',
      cardReconcile: true,
      resolve: () => undefined,
    })
  }

  async function executeList(task: ListTask, epoch: number): Promise<void> {
    const fetchStartSeq = task.mergeSeq ?? mutationSeq
    const cardOverlap =
      makeupSettings.on ? { overlapped: cardOpsInFlight > 0 } : null
    if (cardOverlap !== null) {
      if (cardOverlap.overlapped) cardNeedsReconcile = true
      activeListCardOverlap = cardOverlap
    }
    if (task.mode === 'load') {
      status = 'loading'
      emit()
    }
    try {
      const result = await api.list()
      if (epoch !== sessionEpoch) return
      const skipCards =
        makeupSettings.on &&
        cardOverlap !== null &&
        cardOverlap.overlapped
      applyList(
        result,
        fetchStartSeq,
        task.forceServerOrder === true,
        task.cardMergeSeq ?? fetchStartSeq,
        makeupSettings.on ? !skipCards : undefined,
      )
      if (makeupSettings.on) {
        if (skipCards) {
          cardNeedsReconcile = true
        } else {
          cardFrozenLeftDelta = 0
          cardNeedsReconcile = false
          cardReconcileFailed = false
        }
      }
      status = 'ready'
      task.onSuccess?.()
      emit()
    } catch (error) {
      if (epoch !== sessionEpoch) return
      if (isAbort(error)) {
        if (makeupSettings.on && cardNeedsReconcile) {
          cardReconcileFailed = true
        }
        return
      }
      if (makeupSettings.on && cardNeedsReconcile) {
        cardReconcileFailed = true
      }
      if (task.onError) {
        task.onError(error)
        return
      }
      if (task.mode === 'load' || status === 'loading') {
        status = 'error'
        emit()
      }
      // 悄悄刷新失败不打扰页面，保留原来看到的内容。
    } finally {
      if (epoch === sessionEpoch) {
        if (activeListCardOverlap === cardOverlap) {
          activeListCardOverlap = null
        }
        if (task.cardReconcile) cardReconcileScheduled = false
        maybeScheduleCardReconcile()
      }
    }
  }

  function reconcileAfterFailure(mergeSeq?: number): void {
    if (currentUser === null) return
    enqueueList({
      mode: 'refresh',
      mergeSeq,
      // 失败以后取回来的列表至少能对上刚才失败的这一笔，张数按它对齐；
      // 之后又有新的打卡成功会拿到更大的序号，不会被这份旧列表盖掉。
      cardMergeSeq: ++mutationSeq,
      resolve: () => undefined,
    })
  }

  function load(): Promise<void> {
    if (currentUser === null) return Promise.resolve()
    if (listBusy()) return Promise.resolve()
    return new Promise((resolve) => {
      enqueueList({ mode: 'load', resolve })
    })
  }

  function refresh(): Promise<void> {
    if (currentUser === null) return Promise.resolve()
    if (cardReconcileFailed) cardReconcileFailed = false
    return new Promise((resolve) => {
      enqueueList({ mode: 'refresh', resolve })
    })
  }

  function applyCheckinSuccess(
    habitId: string,
    date: string,
    done: boolean,
    createdAt: string | null,
  ): void {
    const index = confirmedHabits.findIndex((habit) => habit.id === habitId)
    if (index >= 0) {
      confirmedHabits = confirmedHabits.map((habit) =>
        habit.id === habitId
          ? setHabitDateOn(habit, date, done, createdAt)
          : habit,
      )
    }
    confirmedDateOps.set(checkinKey(habitId, date), {
      habitId,
      date,
      value: done,
      seq: ++mutationSeq,
      createdAt,
    })
  }

  function pumpCheckin(key: string, op: CheckinOp): void {
    if (op.inFlight) return
    const epoch = sessionEpoch
    const { habitId, date } = parseCheckinKey(key)
    const requestVersion = op.version
    const done = op.desired
    const startSeq = ++mutationSeq
    op.lastStartSeq = startSeq
    op.inFlight = true
    const pendingOverride = checkinPending.get(key)
    const requestCreatedAt = done
      ? (pendingOverride?.createdAt ?? new Date().toISOString())
      : null
    let requestSettled = false
    const settleRequest = (): void => {
      if (requestSettled) return
      requestSettled = true
      cardRequestSettled(epoch)
    }
    cardRequestStarted()
    void (async () => {
      try {
        const result: HabitCheckinResult = await api.checkin(habitId, date, {
          done,
          today,
        })
        settleRequest()
        if (epoch !== sessionEpoch) return
        const createdAt = result.done
          ? (requestCreatedAt ?? new Date().toISOString())
          : null
        const uncertainCards = makeupSettings.on && cardNeedsReconcile
        if (uncertainCards) {
          if (date < today) {
            const habit = confirmedHabits.find((item) => item.id === habitId)
            const oldDone = habit?.dates.includes(date) ?? false
            if (oldDone !== result.done) {
              cardFrozenLeftDelta += result.done ? -1 : 1
            }
          }
          applyCheckinSuccess(habitId, date, result.done, createdAt)
        } else {
          applyCheckinSuccess(habitId, date, result.done, createdAt)
          if (startSeq >= appliedCardStartSeq) {
            appliedCardStartSeq = startSeq
            confirmedCards = cloneCards(result.cards)
            cardsSeq = ++mutationSeq
          }
        }
        if (
          result.done &&
          result.awarded === true &&
          op.version === requestVersion
        ) {
          const habit = confirmedHabits.find((item) => item.id === habitId)
          if (habit) {
            const streak = computeStreak({
              dates: habit.dates,
              restDays: [],
              today: result.date,
            })
            showAwardNotice(habitId, result.date, streak.current)
          }
        }
        if (!result.done && result.date === today) {
          clearAwardNotice(habitId, today)
        }
        if (op.version !== requestVersion) {
          // 后面还有点的：保留界面最后点的那一下，接着发。
          op.inFlight = false
          emit()
          pumpCheckin(key, op)
          return
        }
        checkinOps.delete(key)
        checkinPending.delete(key)
        op.inFlight = false
        emit()
      } catch (error) {
        settleRequest()
        if (epoch !== sessionEpoch) return
        if (isAbort(error)) {
          op.inFlight = false
          return
        }
        if (op.version !== requestVersion) {
          // 中间一次没成，但后面还有点击：不弹回，接着发最后那一次。
          op.inFlight = false
          pumpCheckin(key, op)
          return
        }
        if (checkinOps.get(key) === op) checkinOps.delete(key)
        checkinPending.delete(key)
        op.inFlight = false
        const message =
          error instanceof ApiError && error.status === 400
            ? error.message
            : '没存上，已经改回来了'
        showNotice(message)
        emit()
        reconcileAfterFailure(startSeq)
      } finally {
        if (epoch === sessionEpoch) maybeScheduleCardReconcile()
      }
    })()
  }

  function applyUpdateSuccess(
    habitFromServer: HabitDto,
    patch: { name?: string; status?: HabitStatus },
    startSeq: number,
  ): void {
    const successSeq = ++mutationSeq
    if (patch.name !== undefined) {
      localName.set(habitFromServer.id, {
        value: habitFromServer.name,
        seq: successSeq,
      })
    }
    if (patch.status !== undefined) {
      localStatus.set(habitFromServer.id, {
        value: habitFromServer.status,
        seq: successSeq,
        moved: true,
      })
    }
    if (tombstones.has(habitFromServer.id)) {
      const deleteOp = deleteOps.get(habitFromServer.id)
      if (deleteOp) deleteOp.habit = cloneHabit(habitFromServer)
      return
    }
    const previous = confirmedHabits.find(
      (habit) => habit.id === habitFromServer.id,
    )
    const merged = applyDateOps(cloneHabit(habitFromServer))
    void startSeq
    if (previous === null) {
      const { active, paused } = activeAndPaused(confirmedHabits)
      if (merged.status === 'active') {
        confirmedHabits = [...active, merged, ...paused]
      } else {
        confirmedHabits = [...active, ...paused, merged]
      }
      localAdds.set(merged.id, {
        seq: successSeq,
        habit: cloneHabit(merged),
        placement: { type: 'end' },
      })
    } else {
      replaceConfirmedHabit(merged, { moveOnStatusChange: true })
      // 如果上面保留了旧的分组顺序，按状态可能已经移动过。
      const localAdd = localAdds.get(merged.id)
      if (localAdd) {
        localAdd.habit = cloneHabit(merged)
        localAdd.seq = Math.max(localAdd.seq, successSeq)
      }
    }
  }

  function removePendingOp(op: PendingHabitOp): void {
    const list = pendingOps.get(op.habitId)
    if (!list) return
    const next = list.filter((item) => item.opId !== op.opId)
    if (next.length === 0) pendingOps.delete(op.habitId)
    else pendingOps.set(op.habitId, next)
  }

  function pumpSort(): void {
    if (sortPumpRunning) return
    sortPumpRunning = true
    enqueueMutation(async (epoch) => {
      try {
        while (epoch === sessionEpoch && sortPendingOrder !== null) {
          const order = sortPendingOrder
          sortPendingOrder = null
          sortInFlightOrder = order
          try {
            await api.reorder(order)
            if (epoch !== sessionEpoch) return
            sortInFlightOrder = null
            confirmedActiveOrder = order.slice()
            const successSeq = ++mutationSeq
            if (sortPendingOrder === null) {
              activeOrderOverride = {
                ids: (activeOrderOverride?.ids ?? order).slice(),
                seq: successSeq,
              }
            }
            emit()
          } catch (error) {
            if (epoch !== sessionEpoch) return
            sortInFlightOrder = null
            if (isAbort(error)) return
            if (error instanceof ApiError && error.status === 409) {
              sortPendingOrder = null
              void recoverAfterSortFailure(epoch, mutationSeq)
              return
            }
            if (sortPendingOrder !== null) {
              // 第一次没成，后面还有排队的：接着存最后的顺序。
              continue
            }
            void recoverAfterSortFailure(epoch, mutationSeq)
            return
          }
        }
      } finally {
        if (epoch === sessionEpoch) {
          sortPumpRunning = false
          if (sortPendingOrder !== null) pumpSort()
        }
      }
    })
  }

  function recoverAfterSortFailure(
    epoch: number,
    fetchStartSeq: number,
  ): Promise<void> {
    // 取服务器顺序不和别的修改排队：取数慢的时候新建、改名还能成功。
    // fetchStartSeq 用发出去那一刻的，之后再做成的事都不会被旧列表抹掉。
    // 所有列表请求仍按先后排队，免得旧回应盖掉更新的列表。
    return new Promise((resolve) => {
      enqueueList({
        mode: 'refresh',
        mergeSeq: fetchStartSeq,
        forceServerOrder: true,
        resolve,
        onSuccess: () => {
          if (epoch !== sessionEpoch) return
          showNotice('没存上，已经改回来了')
        },
        onError: (error) => {
          if (epoch !== sessionEpoch) return
          if (isAbort(error)) return
          const { active, paused } = activeAndPaused(confirmedHabits)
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
          confirmedHabits = [...ordered, ...paused]
          if (
            activeOrderOverride !== null &&
            activeOrderOverride.seq <= fetchStartSeq
          ) {
            activeOrderOverride = null
          }
          showNotice('没存上，已经改回来了')
          emit()
        },
      })
    })
  }

  function updateHabit(
    id: string,
    input: { name?: string; status?: HabitStatus },
  ): Promise<HabitDto> {
    const epoch = sessionEpoch
    const patch: { name?: string; status?: HabitStatus } = {}
    if (input.name !== undefined) patch.name = input.name
    if (input.status !== undefined) patch.status = input.status
    const seq = ++mutationSeq
    return new Promise((resolve, reject) => {
      const op: PendingHabitOp = {
        opId: ++opIdSeq,
        habitId: id,
        kind: 'update',
        patch,
        seq,
        startSeq: seq,
        resolve,
        reject,
      }
      const list = pendingOps.get(id) ?? []
      list.push(op)
      pendingOps.set(id, list)
      emit()
      enqueueMutation(async (runEpoch) => {
        if (runEpoch !== sessionEpoch || epoch !== sessionEpoch) {
          removePendingOp(op)
          reject(new RequestAbortedError())
          return
        }
        try {
          op.startSeq = ++mutationSeq
          const { habit } = await api.update(id, patch)
          if (runEpoch !== sessionEpoch || epoch !== sessionEpoch) {
            removePendingOp(op)
            reject(new RequestAbortedError())
            return
          }
          removePendingOp(op)
          applyUpdateSuccess(habit, patch, op.startSeq)
          emit()
          resolve(habit)
        } catch (error) {
          if (runEpoch !== sessionEpoch || epoch !== sessionEpoch) {
            removePendingOp(op)
            reject(new RequestAbortedError())
            return
          }
          removePendingOp(op)
          emit()
          if (isAbort(error)) {
            reject(error)
            return
          }
          reject(error)
          reconcileAfterFailure(op.startSeq)
        }
      })
    })
  }

  function resumeHabit(id: string): Promise<boolean> {
    const target = displayedHabits().find((habit) => habit.id === id)
    if (!target) return Promise.resolve(false)
    if (target.status === 'active') return Promise.resolve(true)
    const epoch = sessionEpoch
    const seq = ++mutationSeq
    return new Promise((resolve) => {
      const op: PendingHabitOp = {
        opId: ++opIdSeq,
        habitId: id,
        kind: 'resume',
        patch: { status: 'active' },
        seq,
        startSeq: seq,
        resolve: () => resolve(true),
        reject: () => resolve(false),
      }
      // 这里不用 resolve/reject 字段，自己统一回 true/false。
      const list = pendingOps.get(id) ?? []
      list.push(op)
      pendingOps.set(id, list)
      emit()
      enqueueMutation(async (runEpoch) => {
        if (runEpoch !== sessionEpoch || epoch !== sessionEpoch) {
          removePendingOp(op)
          resolve(false)
          return
        }
        try {
          op.startSeq = ++mutationSeq
          const { habit } = await api.update(id, { status: 'active' })
          if (runEpoch !== sessionEpoch || epoch !== sessionEpoch) {
            removePendingOp(op)
            resolve(false)
            return
          }
          removePendingOp(op)
          applyUpdateSuccess(habit, { status: 'active' }, op.startSeq)
          emit()
          resolve(true)
        } catch (error) {
          if (runEpoch !== sessionEpoch || epoch !== sessionEpoch) {
            removePendingOp(op)
            resolve(false)
            return
          }
          removePendingOp(op)
          emit()
          if (isAbort(error)) {
            resolve(false)
            return
          }
          showNotice('没存上，已经改回来了')
          emit()
          resolve(false)
          reconcileAfterFailure(op.startSeq)
        }
      })
    })
  }

  function createHabit(input: {
    id: string
    name: string
  }): Promise<HabitDto> {
    const epoch = sessionEpoch
    const seq = ++mutationSeq
    return new Promise((resolve, reject) => {
      const pending: PendingCreate = {
        id: input.id,
        name: input.name,
        habit: {
          id: input.id,
          name: input.name,
          status: 'active',
          dates: [],
          recent: [],
        },
        seq,
        startSeq: seq,
        resolve,
        reject,
      }
      pendingCreates.set(input.id, pending)
      emit()
      enqueueMutation(async (runEpoch) => {
        if (runEpoch !== sessionEpoch || epoch !== sessionEpoch) {
          pendingCreates.delete(input.id)
          reject(new RequestAbortedError())
          return
        }
        try {
          pending.startSeq = ++mutationSeq
          const { habit: created } = await api.create({
            id: input.id,
            name: input.name,
          })
          if (runEpoch !== sessionEpoch || epoch !== sessionEpoch) {
            pendingCreates.delete(input.id)
            reject(new RequestAbortedError())
            return
          }
          let finalHabit = created
          if (created.name !== input.name) {
            // 上一次其实存上了但回应丢了：带着同一个 id 拿到的是旧名字，再改成新名字。
            if (!tombstones.has(created.id)) {
              const merged = applyDateOps(cloneHabit(created))
              replaceConfirmedHabit(merged, {
                moveOnStatusChange: false,
                forceEnd: true,
              })
              localAdds.set(created.id, {
                seq: ++mutationSeq,
                habit: cloneHabit(merged),
                placement: { type: 'end' },
              })
              emit()
            }
            pending.startSeq = ++mutationSeq
            const { habit: renamed } = await api.update(input.id, {
              name: input.name,
            })
            if (runEpoch !== sessionEpoch || epoch !== sessionEpoch) {
              pendingCreates.delete(input.id)
              reject(new RequestAbortedError())
              return
            }
            finalHabit = renamed
          }
          pendingCreates.delete(input.id)
          const successSeq = ++mutationSeq
          if (!tombstones.has(input.id)) {
            const merged = applyDateOps(cloneHabit(finalHabit))
            replaceConfirmedHabit(merged, {
              moveOnStatusChange: false,
              forceEnd: true,
            })
            localName.set(input.id, {
              value: merged.name,
              seq: successSeq,
            })
            localAdds.set(input.id, {
              seq: successSeq,
              habit: cloneHabit(merged),
              placement: { type: 'end' },
            })
          }
          emit()
          resolve(finalHabit)
        } catch (error) {
          if (runEpoch !== sessionEpoch || epoch !== sessionEpoch) {
            pendingCreates.delete(input.id)
            reject(new RequestAbortedError())
            return
          }
          pendingCreates.delete(input.id)
          emit()
          if (isAbort(error)) {
            reject(error)
            return
          }
          reject(error)
          reconcileAfterFailure(pending.startSeq)
        }
      })
    })
  }

  function moveActiveById(id: string, to: number): void {
    const active = displayedHabits().filter(
      (habit) => habit.status === 'active',
    )
    const from = active.findIndex((habit) => habit.id === id)
    if (from < 0 || to < 0 || to >= active.length || from === to) return
    const next = active.map((habit) => habit.id)
    const [moved] = next.splice(from, 1)
    if (!moved) return
    next.splice(to, 0, moved)
    const seq = ++mutationSeq
    activeOrderOverride = { ids: next.slice(), seq }
    sortPendingOrder = next.slice()
    emit()
    pumpSort()
  }

  function moveActive(from: number, to: number): void {
    const active = displayedHabits().filter(
      (habit) => habit.status === 'active',
    )
    const target = active[from]
    if (!target) return
    moveActiveById(target.id, to)
  }

  function deleteHabit(habitOrId: HabitDto | string): void {
    const id = typeof habitOrId === 'string' ? habitOrId : habitOrId.id
    const displayed = displayedHabits()
    const habit = displayed.find((item) => item.id === id)
    if (!habit) return
    const group = groupKey(habit.status)
    const groupHabits = displayed.filter(
      (item) => item.status === habit.status,
    )
    const groupIndex = groupHabits.findIndex((item) => item.id === id)
    const seq = ++mutationSeq
    const record: UndoRecord = {
      key: 0,
      habit: cloneHabit(habit),
      group,
      index: groupIndex,
      op: undefined as unknown as DeleteOp,
    }
    const op: DeleteOp = {
      id,
      habit: cloneHabit(habit),
      group,
      index: groupIndex,
      seq,
      startSeq: seq,
      outcome: 'pending',
      unknown: false,
      undoRequested: false,
      record,
      toastKey: 0,
    }
    record.op = op
    deleteOps.set(id, op)
    tombstones.add(id)
    removeConfirmedHabit(id)
    removeFromOverride(id)
    localAdds.delete(id)
    pendingRestores.delete(id)
    pendingCreates.delete(id)
    showUndo(record)
    op.toastKey = record.key
    emit()
    const epoch = sessionEpoch
    enqueueMutation(async (runEpoch) => {
      if (runEpoch !== sessionEpoch || epoch !== sessionEpoch) return
      const isCurrent = (): boolean => deleteOps.get(id) === op
      const stillDeleted = (): boolean =>
        isCurrent() && tombstones.has(id) && !op.undoRequested
      try {
        await api.remove(id)
        if (runEpoch !== sessionEpoch || epoch !== sessionEpoch) return
        op.outcome = 'success'
        op.unknown = false
        if (!stillDeleted()) {
          // 已经撤销、或者又点了更新的删除：页面交给后面那一下处理。
          return
        }
        localName.delete(id)
        localStatus.delete(id)
        localAdds.delete(id)
        for (const key of [...confirmedDateOps.keys()]) {
          if (confirmedDateOps.get(key)?.habitId === id) {
            confirmedDateOps.delete(key)
          }
        }
        emit()
      } catch (error) {
        if (runEpoch !== sessionEpoch || epoch !== sessionEpoch) return
        if (isAbort(error)) return
        if (error instanceof ApiError && error.status === 404) {
          // 服务器上已经没有了，照删好了算。
          op.outcome = 'success'
          op.unknown = false
          if (!stillDeleted()) return
          localName.delete(id)
          localStatus.delete(id)
          localAdds.delete(id)
          emit()
          return
        }
        op.outcome = 'failed'
        op.unknown = true
        if (!stillDeleted()) {
          // 已经撤销了：保持显示，恢复请求随后处理；更新的删除也不算这一笔。
          return
        }
        tombstones.delete(id)
        insertConfirmedHabit(cloneHabit(op.habit), op.group, op.index)
        const restoreseq = ++mutationSeq
        localAdds.set(id, {
          seq: restoreseq,
          habit: cloneHabit(op.habit),
          placement: { type: 'insert', group: op.group, index: op.index },
        })
        localName.set(id, { value: op.habit.name, seq: restoreseq })
        localStatus.set(id, {
          value: op.habit.status,
          seq: restoreseq,
          moved: false,
        })
        insertIntoOverride(id, op.group, op.index)
        const sameUndo = undo !== null && undo.key === op.toastKey
        if (sameUndo) {
          undo = null
          if (toast?.key === op.toastKey) toast = null
        }
        if (
          sameUndo ||
          undo !== null ||
          toast === null ||
          toast.key === op.toastKey
        ) {
          showNotice('没存上，已经改回来了')
        }
        emit()
        reconcileAfterFailure()
      }
    })
  }

  function undoDelete(): void {
    const record = undo
    if (!record) {
      if (toast?.kind === 'undo') {
        toast = null
        showPendingNotice()
        emit()
      }
      return
    }
    const op = record.op
    undo = null
    if (toast?.key === record.key) toast = null
    showPendingNotice()
    op.undoRequested = true
    tombstones.delete(op.id)
    if (!confirmedHabits.some((habit) => habit.id === op.id)) {
      insertConfirmedHabit(cloneHabit(op.habit), op.group, op.index)
    }
    const seq = ++mutationSeq
    localAdds.set(op.id, {
      seq,
      habit: cloneHabit(op.habit),
      placement: { type: 'insert', group: op.group, index: op.index },
    })
    pendingRestores.set(op.id, {
      seq,
      habit: cloneHabit(op.habit),
      group: op.group,
      index: op.index,
      op,
    })
    insertIntoOverride(op.id, op.group, op.index)
    emit()
    const epoch = sessionEpoch
    enqueueMutation(async (runEpoch) => {
      if (runEpoch !== sessionEpoch || epoch !== sessionEpoch) return
      const isCurrent = (): boolean =>
        deleteOps.get(op.id) === op &&
        !tombstones.has(op.id) &&
        pendingRestores.get(op.id)?.op === op
      try {
        const { habit } = await api.restore(op.id)
        if (runEpoch !== sessionEpoch || epoch !== sessionEpoch) return
        if (!isCurrent()) {
          // 恢复还没回来又点了删：最后一次是删，不能把它放回来。
          return
        }
        const merged = applyDateOps(cloneHabit(habit))
        pendingRestores.delete(op.id)
        insertConfirmedHabit(merged, groupKey(merged.status), op.index)
        const successSeq = ++mutationSeq
        localAdds.set(op.id, {
          seq: successSeq,
          habit: cloneHabit(merged),
          placement: {
            type: 'insert',
            group: groupKey(merged.status),
            index: op.index,
          },
        })
        localName.set(op.id, { value: merged.name, seq: successSeq })
        localStatus.set(op.id, {
          value: merged.status,
          seq: successSeq,
          moved: false,
        })
        deleteOps.delete(op.id)
        emit()
        // 撤销回来以后按服务器实际的顺序再对一次，删除期间别处加过习惯也不会排错。
        reconcileAfterFailure()
      } catch (error) {
        if (runEpoch !== sessionEpoch || epoch !== sessionEpoch) return
        if (isAbort(error)) return
        if (!isCurrent()) return
        if (
          error instanceof ApiError &&
          error.status === 404 &&
          op.outcome === 'failed' &&
          op.unknown
        ) {
          // 删的时候回应丢了，不确定服务器上还有没有；重新取一次按服务器为准。
          pendingRestores.delete(op.id)
          reconcileAfterFailure()
          return
        }
        pendingRestores.delete(op.id)
        const definite =
          error instanceof ApiError && error.status < 500
        removeConfirmedHabit(op.id)
        localAdds.delete(op.id)
        localName.delete(op.id)
        localStatus.delete(op.id)
        if (definite) {
          tombstones.add(op.id)
        }
        const message =
          error instanceof ApiError
            ? error.message
            : '没存上，已经改回来了'
        showNotice(message)
        emit()
        if (!definite) reconcileAfterFailure()
      }
    })
  }

  function toggleCheckin(habitId: string, date: string): void {
    const habit = displayedHabits().find((item) => item.id === habitId)
    if (!habit) return
    if (habit.status !== 'active') return
    const key = checkinKey(habitId, date)
    const done = habit.dates.includes(date)
    const desired = !done
    if (
      !canToggleMakeupDay({
        habit,
        date,
        today,
        makeup: makeupSettings,
        cards: displayedCards(),
        online: true,
        done,
      })
    ) {
      return
    }
    let op = checkinOps.get(key)
    if (!op) {
      op = { desired, version: 0, inFlight: false, lastStartSeq: 0 }
      checkinOps.set(key, op)
    }
    op.desired = desired
    op.version += 1
    checkinPending.set(key, {
      habitId,
      date,
      value: desired,
      seq: ++mutationSeq,
      createdAt: desired ? new Date().toISOString() : null,
    })
    emit()
    pumpCheckin(key, op)
  }

  function claimCard(): Promise<boolean> {
    if (currentUser === null) return Promise.resolve(false)
    if (!confirmedCards) return Promise.resolve(false)
    if (claimOp !== null) return Promise.resolve(false)
    const claimToday = today
    if (confirmedCards.lastClaimDate === claimToday) return Promise.resolve(false)
    if (
      !MAKEUP_TASK_OPEN ||
      !makeupSettings.on ||
      makeupSettings.task.trim() === ''
    ) {
      return Promise.resolve(false)
    }
    const epoch = sessionEpoch
    const startSeq = ++mutationSeq
    claimOp = { today: claimToday }
    emit()
    let requestSettled = false
    const settleRequest = (): void => {
      if (requestSettled) return
      requestSettled = true
      cardRequestSettled(epoch)
    }
    cardRequestStarted()
    return (async () => {
      try {
        const result = await api.claim(claimToday)
        settleRequest()
        if (epoch !== sessionEpoch) return false
        const before = confirmedCards
        claimOp = null
        const uncertainCards = makeupSettings.on && cardNeedsReconcile
        if (uncertainCards) {
          if (before && before.lastClaimDate !== claimToday) {
            cardFrozenLeftDelta += 1
          }
          if (before) {
            confirmedCards = {
              left: before.left,
              lastClaimDate: result.cards.lastClaimDate,
            }
          }
        } else if (startSeq >= appliedCardStartSeq) {
          appliedCardStartSeq = startSeq
          confirmedCards = cloneCards(result.cards)
          cardsSeq = ++mutationSeq
        }
        if (
          before === null ||
          result.cards.left > before.left ||
          result.cards.lastClaimDate === claimToday
        ) {
          showNotice('领到 1 张补打卡')
        }
        emit()
        return true
      } catch (error) {
        settleRequest()
        if (epoch !== sessionEpoch) return false
        claimOp = null
        if (isAbort(error)) {
          emit()
          return false
        }
        const message =
          error instanceof ApiError && error.status === 400
            ? error.message
            : '没存上，已经改回来了'
        showNotice(message)
        emit()
        reconcileAfterFailure(startSeq)
        return false
      } finally {
        if (epoch === sessionEpoch) maybeScheduleCardReconcile()
      }
    })()
  }

  function resetSession(username: string | null): void {
    currentUser = username
    sessionEpoch += 1
    mutationRuntime = createMutationRuntime(sessionEpoch)
    listRuntime = createListRuntime(sessionEpoch)
    status = 'loading'
    confirmedHabits = []
    confirmedCards = null
    makeupSettings = { ...DEFAULT_MAKEUP }
    claimOp = null
    giftToast = null
    pendingNotice = null
    mutationSeq = 0
    cardsSeq = 0
    appliedCardStartSeq = 0
    cardOpsInFlight = 0
    cardNeedsReconcile = false
    cardReconcileFailed = false
    cardReconcileScheduled = false
    cardFrozenLeftDelta = 0
    activeListCardOverlap = null
    tombstones.clear()
    localName.clear()
    localStatus.clear()
    localAdds.clear()
    confirmedDateOps.clear()
    pendingOps.clear()
    pendingCreates.clear()
    deleteOps.clear()
    pendingRestores.clear()
    checkinPending.clear()
    checkinOps.clear()
    activeOrderOverride = null
    sortPendingOrder = null
    sortInFlightOrder = null
    sortPumpRunning = false
    confirmedActiveOrder = []
    toast = null
    undo = null
    emit()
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
      resetSession(username)
    },
    setToday(nextToday) {
      if (nextToday === today) return
      today = nextToday
      emit()
    },
    ensureLoaded() {
      if (currentUser === null) return
      if (status === 'loading' && !listBusy()) void load()
    },
    load,
    retry() {
      if (currentUser === null) return
      if (listBusy()) return
      void load()
    },
    refresh,
    createHabit,
    updateHabit,
    resumeHabit,
    moveActive,
    moveActiveById,
    deleteHabit,
    toggleCheckin,
    claimCard,
    setMakeup(next) {
      if (
        next.on === makeupSettings.on &&
        next.task === makeupSettings.task &&
        next.minutes === makeupSettings.minutes &&
        next.every === makeupSettings.every &&
        next.reach === makeupSettings.reach
      ) {
        return
      }
      makeupSettings = { ...next }
      if (!next.on) {
        cardNeedsReconcile = false
        cardReconcileFailed = false
        cardFrozenLeftDelta = 0
      }
      emit()
    },
    toastAction() {
      if (toast?.kind === 'undo') undoDelete()
      else if (toast !== null) {
        if (giftToast && giftToast.toastKey === toast.key) giftToast = null
        toast = null
        emit()
      }
    },
    dismissToast(key) {
      if (key !== undefined && toast?.key !== key) return
      const current = toast
      const hadToast = current !== null
      if (current?.kind === 'undo') {
        toast = null
        undo = null
        showPendingNotice()
      } else {
        if (current && giftToast && giftToast.toastKey === current.key) {
          giftToast = null
        }
        toast = null
        undo = null
      }
      if (hadToast || toast !== null) emit()
    },
  }
}
