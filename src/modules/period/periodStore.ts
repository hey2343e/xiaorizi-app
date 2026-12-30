// 月经记录的取数、先显示后保存：周期、自定义症状、每日记录（按月取，翻过的留着）。
// 所有读写只针对当前登录的人；换人、退出时清空并丢掉还在路上的回答。
// 记录不进浏览器长期存储，也不写日志。
import {
  type CustomSymptomDto,
  type PeriodCycleDto,
  type PeriodLogDto,
} from '../../../shared/schemas/index.ts'
import { daysInMonth, formatDate } from '../../../shared/logic/dateTime.ts'
import { ApiError, RequestAbortedError } from '../../lib/api'
import {
  createEmptyDayLog,
  NOTE_MAX_CHARS,
  type CustomSymptom,
  type DayLog,
} from './logTypes'
import { clampNoteChars, normalizeNote } from './logLogic'
import type {
  PeriodApi,
  PeriodLogPatchInput,
} from './periodApi'

export type PeriodStatus = 'loading' | 'ready' | 'error'

export interface PeriodToastState {
  key: number
  kind: 'undo' | 'notice'
  message: string
  actionLabel: string
}

export interface PeriodSnapshot {
  owner: string | null
  status: PeriodStatus
  today: string
  online: boolean
  cycles: readonly PeriodCycleDto[]
  symptoms: readonly CustomSymptom[]
  /** 已经取到的月份的每日记录，加上还没存上的改动 */
  logs: Readonly<Record<string, DayLog>>
  /** 还没存上的备注草稿，按日期记，只在内存里 */
  noteDrafts: Readonly<Record<string, string>>
  /** 备注上次没存上的日子 */
  noteFailed: readonly string[]
  loadedMonths: readonly string[]
  toast: PeriodToastState | null
}

export interface PeriodStoreOptions {
  api: PeriodApi
  initialToday: string
  isOnline?: () => boolean
  newId?: () => string
}

export interface PeriodLogPatch {
  flow?: DayLog['flow']
  mood?: DayLog['mood']
  symptoms?: string[] | null
  discharge?: DayLog['discharge']
  intimacy?: DayLog['intimacy']
  protection?: DayLog['protection'] | null
  note?: DayLog['note']
}

export interface PeriodStore {
  subscribe(listener: () => void): () => void
  getSnapshot(): PeriodSnapshot
  setAuth(username: string | null): void
  setToday(today: string): void
  setOnline(online: boolean): void
  /** 全局壳子同步在线状态：只更新状态和重存没存上的备注，不刷新列表。 */
  syncOnline(online: boolean): void
  /** 回到前台时重存没存上的备注；没有失败草稿时不发请求。 */
  retryFailedNotes(): void
  ensureLoaded(): void
  load(): Promise<void>
  retry(): void
  refresh(): Promise<void>
  ensureMonth(ym: string): Promise<void>
  refreshMonth(ym: string): Promise<void>
  createCycle(input: {
    id?: string
    startDate: string
    endDate?: string | null
  }): Promise<boolean>
  updateCycle(
    id: string,
    patch: { startDate?: string; endDate?: string | null },
  ): Promise<boolean>
  endCycle(id: string, endDate: string): Promise<boolean>
  resumeCycle(id: string): Promise<boolean>
  deleteCycle(id: string): Promise<boolean>
  updateLog(date: string, patch: PeriodLogPatch): Promise<boolean>
  setNoteDraft(date: string, raw: string): void
  /** 自动重存前先看一眼服务器；只处理上次没存上的草稿。 */
  retryNote(date: string): void
  addSymptom(name: string, date?: string): CustomSymptomDto | null
  removeSymptom(id: string): void
  toastAction(): void
  dismissToast(key?: number): void
  whenIdle(): Promise<void>
}

type CycleOpKind = 'create' | 'update' | 'delete' | 'restore'

interface CycleOp {
  seq: number
  kind: CycleOpKind
  id: string
  startDate?: string
  endDate?: string | null
  cycle: PeriodCycleDto
  previousCycle: PeriodCycleDto | null
  isUndo: boolean
  resolve?: (ok: boolean) => void
}

type SymptomOpKind = 'create' | 'delete' | 'restore'

interface SymptomOp {
  seq: number
  kind: SymptomOpKind
  id: string
  symptom: CustomSymptomDto
  date?: string
  selectedByThis: boolean
  /** 删掉时那天原来选了它的日子；撤销时把这些天的勾一起放回来。 */
  selectedDates?: string[]
  isUndo: boolean
  resolve?: (ok: boolean) => void
}

type LogField = keyof DayLog

interface LogFieldOverlay {
  field: LogField
  value: unknown
  seq: number
}

interface LogFlight {
  fields: Array<{ field: LogField; seq: number }>
}

interface UndoRecord {
  key: number
  kind: 'cycle' | 'symptom'
  cycleOp?: CycleOp
  symptomOp?: SymptomOp
}

const LOG_FIELDS: readonly LogField[] = [
  'flow',
  'mood',
  'symptoms',
  'discharge',
  'intimacy',
  'protection',
  'note',
]

function cloneCycle(cycle: PeriodCycleDto): PeriodCycleDto {
  return {
    id: cycle.id,
    startDate: cycle.startDate,
    endDate: cycle.endDate,
  }
}

function cloneLog(log: DayLog): DayLog {
  return {
    flow: log.flow,
    mood: log.mood,
    symptoms: [...log.symptoms],
    discharge: log.discharge,
    intimacy: log.intimacy,
    protection: [...log.protection],
    note: log.note,
  }
}

function logDtoToDayLog(log: PeriodLogDto): DayLog {
  return cloneLog({
    flow: log.flow,
    mood: log.mood,
    symptoms: log.symptoms,
    discharge: log.discharge,
    intimacy: log.intimacy,
    protection: log.protection,
    note: log.note,
  })
}

function emptyLog(): DayLog {
  return createEmptyDayLog()
}

function isEmptyLogDto(log: PeriodLogDto): boolean {
  return (
    log.flow === null &&
    log.mood === null &&
    log.symptoms.length === 0 &&
    log.discharge === null &&
    log.intimacy === null &&
    log.protection.length === 0 &&
    log.note === null
  )
}

function sameValue(field: LogField, a: unknown, b: unknown): boolean {
  if (field === 'symptoms' || field === 'protection') {
    const left = a as string[] | null | undefined
    const right = b as string[] | null | undefined
    const leftList = left ?? []
    const rightList = right ?? []
    return (
      leftList.length === rightList.length &&
      leftList.every((value, index) => value === rightList[index])
    )
  }
  return a === b
}

function cloneValue(field: LogField, value: unknown): unknown {
  if (field === 'symptoms' || field === 'protection') {
    return [...((value as string[] | null | undefined) ?? [])]
  }
  return value
}

function defaultNewId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (char) => {
    const random = Math.floor(Math.random() * 16)
    const value = char === 'x' ? random : (random & 0x3) | 0x8
    return value.toString(16)
  })
}

function monthKeyOf(date: string): string {
  return date.slice(0, 7)
}

function isValidMonthKey(ym: string): boolean {
  return /^\d{4}-\d{2}$/.test(ym)
}

function monthRange(ym: string): { from: string; to: string } {
  const year = Number(ym.slice(0, 4))
  const month = Number(ym.slice(5, 7))
  return {
    from: formatDate(year, month, 1),
    to: formatDate(year, month, daysInMonth(year, month)),
  }
}

function isAbort(error: unknown): boolean {
  return error instanceof RequestAbortedError
}

function isConflict(error: unknown): error is ApiError {
  return error instanceof ApiError && error.status === 409
}

function isNotFound(error: unknown): boolean {
  return error instanceof ApiError && error.status === 404
}

function noteDraftMatches(draft: string, confirmed: string | null): boolean {
  return draft.trim() === (confirmed ?? '')
}

export function createPeriodStore(options: PeriodStoreOptions): PeriodStore {
  const { api } = options
  const isOnline = options.isOnline ?? (() => true)
  const newId = options.newId ?? defaultNewId
  const listeners = new Set<() => void>()

  let currentUser: string | null = null
  let sessionEpoch = 0
  let today = options.initialToday
  let online = isOnline()
  let status: PeriodStatus = 'loading'

  let confirmedCycles: PeriodCycleDto[] = []
  let confirmedSymptoms: CustomSymptomDto[] = []
  let confirmedLogs = new Map<string, PeriodLogDto>()
  const loadedMonths = new Set<string>()
  const monthInFlight = new Map<string, Promise<void>>()
  const monthRequestSeq = new Map<string, number>()

  let cycleQueue: CycleOp[] = []
  let cycleSending = false
  let cycleSeq = 0
  let cyclesVersion = 0

  let symptomQueue: SymptomOp[] = []
  let symptomSending = false
  let symptomSeq = 0
  let symptomsVersion = 0
  const pendingSymptomCreates = new Set<string>()

  const logOverlays = new Map<string, Map<LogField, LogFieldOverlay>>()
  const logInFlight = new Map<string, LogFlight>()
  const logPumpScheduled = new Set<string>()
  const logDateVersion = new Map<string, number>()
  let logSeq = 0
  const logFieldWaiters = new Map<number, Array<(ok: boolean) => void>>()
  const noteDrafts = new Map<string, string>()
  /** 第一次开始打字前，本机知道的那份服务器备注；存在就跟着草稿。 */
  const noteBaselines = new Map<string, string | null>()
  /** 发现别的设备改过时的服务器备注，等用户自己动手改字再用。 */
  const noteConflictServers = new Map<string, string | null>()
  const noteFailed = new Set<string>()
  /** 同一天正在取服务器备注，两处同时触发也只取一次。 */
  const noteCheckInFlight = new Map<string, Promise<void>>()

  let listInFlight = false
  let refreshInFlight = false
  let toast: PeriodToastState | null = null
  let toastSeq = 0
  let undoRecord: UndoRecord | null = null

  let snapshot: PeriodSnapshot = {
    owner: null,
    status,
    today,
    online,
    cycles: [],
    symptoms: [],
    logs: {},
    noteDrafts: {},
    noteFailed: [],
    loadedMonths: [],
    toast: null,
  }

  function emit(): void {
    snapshot = {
      owner: currentUser,
      status,
      today,
      online,
      cycles: displayedCycles(),
      symptoms: displayedSymptoms(),
      logs: displayedLogs(),
      noteDrafts: snapshotNoteDrafts(),
      noteFailed: [...noteFailed].sort(),
      loadedMonths: [...loadedMonths].sort(),
      toast,
    }
    for (const listener of listeners) listener()
  }

  function displayedCycles(): PeriodCycleDto[] {
    let list = confirmedCycles.map(cloneCycle)
    for (const op of cycleQueue) {
      if (op.kind === 'delete') {
        list = list.filter((cycle) => cycle.id !== op.id)
        continue
      }
      const index = list.findIndex((cycle) => cycle.id === op.id)
      if (index >= 0) {
        list[index] = cloneCycle(op.cycle)
      } else {
        list.push(cloneCycle(op.cycle))
      }
    }
    return list.sort((left, right) =>
      left.startDate < right.startDate
        ? -1
        : left.startDate > right.startDate
          ? 1
          : left.id.localeCompare(right.id),
    )
  }

  function displayedSymptoms(): CustomSymptom[] {
    const list = confirmedSymptoms.map((item) => ({ ...item }))
    for (const op of symptomQueue) {
      const index = list.findIndex((item) => item.id === op.id)
      const next: CustomSymptomDto = {
        id: op.id,
        name: op.symptom.name,
        deleted: op.kind === 'delete',
      }
      if (index >= 0) list[index] = next
      else list.push(next)
    }
    return list
  }

  function displayedLogs(): Record<string, DayLog> {
    const result: Record<string, DayLog> = {}
    for (const [date, log] of confirmedLogs) {
      result[date] = logDtoToDayLog(log)
    }
    for (const [date, fields] of logOverlays) {
      const base = result[date] ?? emptyLog()
      for (const [field, overlay] of fields) {
        ;(base as unknown as Record<string, unknown>)[field] = cloneValue(
          field,
          overlay.value,
        )
      }
      result[date] = base
    }
    return result
  }

  function snapshotNoteDrafts(): Record<string, string> {
    return Object.fromEntries(noteDrafts)
  }

  /** 只更新本机已知的备注那一格，不动其他还在路上的改动。 */
  function updateConfirmedNote(date: string, note: string | null): boolean {
    const existing = confirmedLogs.get(date)
    if (!existing) {
      if (note === null) return false
      confirmedLogs.set(date, {
        date,
        ...emptyLog(),
        note,
      })
      logDateVersion.set(date, (logDateVersion.get(date) ?? 0) + 1)
      return true
    }
    if (existing.note === note) return false
    const next: PeriodLogDto = { ...existing, note }
    if (isEmptyLogDto(next)) confirmedLogs.delete(date)
    else confirmedLogs.set(date, next)
    logDateVersion.set(date, (logDateVersion.get(date) ?? 0) + 1)
    return true
  }

  function currentDisplayedLog(date: string): DayLog {
    return snapshot.logs[date] ?? emptyLog()
  }

  function logFromConfirmed(date: string): DayLog {
    const confirmed = confirmedLogs.get(date)
    return confirmed ? logDtoToDayLog(confirmed) : emptyLog()
  }

  function showNotice(message: string): void {
    toastSeq += 1
    toast = {
      key: toastSeq,
      kind: 'notice',
      message,
      actionLabel: '知道了',
    }
    undoRecord = null
  }

  function showUndo(record: UndoRecord, message: string): void {
    toastSeq += 1
    record.key = toastSeq
    toast = {
      key: toastSeq,
      kind: 'undo',
      message,
      actionLabel: '撤销',
    }
    undoRecord = record
  }

  function sortCycles(cycles: PeriodCycleDto[]): PeriodCycleDto[] {
    return cycles.sort((left, right) =>
      left.startDate < right.startDate
        ? -1
        : left.startDate > right.startDate
          ? 1
          : left.id.localeCompare(right.id),
    )
  }

  function upsertConfirmedCycle(cycle: PeriodCycleDto): void {
    const index = confirmedCycles.findIndex((item) => item.id === cycle.id)
    if (index >= 0) confirmedCycles[index] = cloneCycle(cycle)
    else confirmedCycles = sortCycles([...confirmedCycles, cloneCycle(cycle)])
    cyclesVersion += 1
  }

  function upsertConfirmedSymptom(symptom: CustomSymptomDto): void {
    const index = confirmedSymptoms.findIndex((item) => item.id === symptom.id)
    if (index >= 0) confirmedSymptoms[index] = { ...symptom }
    else confirmedSymptoms = [...confirmedSymptoms, { ...symptom }]
    symptomsVersion += 1
  }

  function resolveCycleOp(op: CycleOp, ok: boolean): void {
    const resolve = op.resolve
    op.resolve = undefined
    resolve?.(ok)
  }

  function resolveSymptomOp(op: SymptomOp, ok: boolean): void {
    const resolve = op.resolve
    op.resolve = undefined
    resolve?.(ok)
  }

  function enqueueCycleOp(
    op: Omit<CycleOp, 'seq'>,
    undo?: { message: string },
  ): Promise<boolean> {
    return new Promise<boolean>((resolve) => {
      const full: CycleOp = { ...op, seq: ++cycleSeq, resolve }
      cycleQueue = [...cycleQueue, full]
      if (undo && full.kind !== 'restore' && full.kind !== 'delete') {
        showUndo({ key: 0, kind: 'cycle', cycleOp: full }, undo.message)
      } else if (undo && full.kind === 'delete') {
        showUndo({ key: 0, kind: 'cycle', cycleOp: full }, undo.message)
      }
      emit()
      void pumpCycles()
    })
  }

  async function pumpCycles(): Promise<void> {
    if (cycleSending) return
    const epoch = sessionEpoch
    cycleSending = true
    try {
      while (epoch === sessionEpoch && cycleQueue.length > 0) {
        const op = cycleQueue[0]!
        let ok = false
        let responseCycle: PeriodCycleDto | null = null
        try {
          if (op.kind === 'create') {
            const result = await api.createCycle({
              id: op.id,
              startDate: op.startDate ?? op.cycle.startDate,
              endDate: op.endDate ?? null,
              today,
            })
            responseCycle = result.cycle
          } else if (op.kind === 'update') {
            const body: { startDate?: string; endDate?: string | null; today: string } = {
              today,
            }
            if (op.startDate !== undefined) body.startDate = op.startDate
            if (op.endDate !== undefined) body.endDate = op.endDate
            const result = await api.updateCycle(op.id, body)
            responseCycle = result.cycle
          } else if (op.kind === 'delete') {
            await api.deleteCycle(op.id)
          } else {
            const result = await api.restoreCycle(op.id)
            responseCycle = result.cycle
          }
          ok = true
        } catch (error) {
          if (epoch !== sessionEpoch) return
          if (isAbort(error)) {
            cycleQueue = cycleQueue.filter((item) => item !== op)
            resolveCycleOp(op, false)
            emit()
            return
          }
          if (op.kind === 'delete' && isNotFound(error)) {
            ok = true
          } else {
            cycleQueue = cycleQueue.filter((item) => item !== op)
            if (op.isUndo && isConflict(error)) {
              showNotice(error.message)
            } else {
              showNotice('没存上，已经改回来了')
            }
            resolveCycleOp(op, false)
            emit()
            continue
          }
        }
        if (epoch !== sessionEpoch) return
        cycleQueue = cycleQueue.filter((item) => item !== op)
        if (op.kind === 'delete') {
          confirmedCycles = confirmedCycles.filter((item) => item.id !== op.id)
          cyclesVersion += 1
        } else if (responseCycle) {
          upsertConfirmedCycle(responseCycle)
        }
        resolveCycleOp(op, ok)
        emit()
      }
    } finally {
      if (epoch === sessionEpoch) cycleSending = false
    }
  }

  function enqueueSymptomOp(
    op: Omit<SymptomOp, 'seq'>,
    undo?: { message: string },
  ): Promise<boolean> {
    return new Promise<boolean>((resolve) => {
      const full: SymptomOp = { ...op, seq: ++symptomSeq, resolve }
      symptomQueue = [...symptomQueue, full]
      if (op.kind === 'create') pendingSymptomCreates.add(full.id)
      if (undo) {
        showUndo({ key: 0, kind: 'symptom', symptomOp: full }, undo.message)
      }
      emit()
      void pumpSymptoms()
    })
  }

  async function pumpSymptoms(): Promise<void> {
    if (symptomSending) return
    const epoch = sessionEpoch
    symptomSending = true
    try {
      while (epoch === sessionEpoch && symptomQueue.length > 0) {
        const op = symptomQueue[0]!
        let responseSymptom: CustomSymptomDto | null = null
        let ok = false
        try {
          if (op.kind === 'create') {
            const result = await api.createSymptom({
              id: op.id,
              name: op.symptom.name,
            })
            responseSymptom = result.symptom
          } else if (op.kind === 'delete') {
            await api.deleteSymptom(op.id)
          } else {
            const result = await api.restoreSymptom(op.id)
            responseSymptom = result.symptom
          }
          ok = true
        } catch (error) {
          if (epoch !== sessionEpoch) return
          if (isAbort(error)) {
            symptomQueue = symptomQueue.filter((item) => item !== op)
            if (op.kind === 'create') {
              pendingSymptomCreates.delete(op.id)
              revertAddedSymptomSelection(op)
            } else if (op.kind === 'restore') {
              revertAddedSymptomSelection(op)
            }
            resolveSymptomOp(op, false)
            emit()
            return
          }
          if (op.kind === 'delete' && isNotFound(error)) {
            ok = true
          } else {
            symptomQueue = symptomQueue.filter((item) => item !== op)
            if (op.kind === 'create') {
              pendingSymptomCreates.delete(op.id)
              revertAddedSymptomSelection(op)
            } else if (op.kind === 'restore') {
              revertAddedSymptomSelection(op)
            }
            if (op.isUndo && isConflict(error)) {
              showNotice(error.message)
            } else {
              showNotice('没存上，已经改回来了')
            }
            resolveSymptomOp(op, false)
            emit()
            continue
          }
        }
        if (epoch !== sessionEpoch) return
        symptomQueue = symptomQueue.filter((item) => item !== op)
        if (op.kind === 'create') {
          pendingSymptomCreates.delete(op.id)
          if (responseSymptom) {
            upsertConfirmedSymptom(responseSymptom)
            if (responseSymptom.id !== op.id) {
              remapSymptomKey(op.id, responseSymptom.id)
            }
          }
          pumpAllLogs()
        } else if (op.kind === 'delete') {
          // 新建失败后紧跟着的删除会收到 404；服务器上本来就没有这一条，
          // 不要再往已确认清单里塞一个不存在的「已删除」记录。
          if (confirmedSymptoms.some((item) => item.id === op.id)) {
            upsertConfirmedSymptom({ ...op.symptom, deleted: true })
          }
        } else if (responseSymptom) {
          upsertConfirmedSymptom(responseSymptom)
          if (op.kind === 'restore' && op.selectedDates?.length) {
            const key = `custom:${op.id}`
            for (const date of op.selectedDates) {
              const current = currentDisplayedLog(date)
              if (!current.symptoms.includes(key)) {
                setLogField(date, 'symptoms', [...current.symptoms, key])
                scheduleLogPump(date)
              }
            }
          }
        }
        resolveSymptomOp(op, ok)
        emit()
      }
    } finally {
      if (epoch === sessionEpoch) symptomSending = false
    }
  }

  function remapSymptomKey(oldId: string, newId: string): void {
    const fromKey = `custom:${oldId}`
    const toKey = `custom:${newId}`
    for (const fields of logOverlays.values()) {
      const overlay = fields.get('symptoms')
      if (!overlay) continue
      const value = overlay.value as string[]
      if (!value.includes(fromKey)) continue
      overlay.value = value.map((item) => (item === fromKey ? toKey : item))
    }
  }

  function revertAddedSymptomSelection(op: SymptomOp): void {
    if (!op.date || !op.selectedByThis) return
    const key = `custom:${op.id}`
    const fields = logOverlays.get(op.date)
    if (!fields) return
    const overlay = fields.get('symptoms')
    if (!overlay) return
    const value = overlay.value as string[]
    if (!value.includes(key)) return
    const next = value.filter((item) => item !== key)
    const confirmed = logFromConfirmed(op.date).symptoms
    if (sameValue('symptoms', next, confirmed)) {
      fields.delete('symptoms')
      settleLogField(overlay.seq, false)
      if (fields.size === 0) logOverlays.delete(op.date)
    } else {
      settleLogField(overlay.seq, false)
      fields.set('symptoms', {
        field: 'symptoms',
        value: next,
        seq: ++logSeq,
      })
    }
    // 自定义症状没存上：只退掉这一个，剩下的勾留在界面上，并且照常送给服务器。
    // 之前因为等这个症状而没发出去的那次记录，在这里接着发。
    if (logOverlays.has(op.date)) scheduleLogPump(op.date)
  }

  function logFieldValue(log: DayLog, field: LogField): unknown {
    return (log as unknown as Record<string, unknown>)[field]
  }

  function waitLogField(seq: number): Promise<boolean> {
    return new Promise((resolve) => {
      const waiters = logFieldWaiters.get(seq)
      if (waiters) waiters.push(resolve)
      else logFieldWaiters.set(seq, [resolve])
    })
  }

  function settleLogField(seq: number, ok: boolean): void {
    const waiters = logFieldWaiters.get(seq)
    if (!waiters) return
    logFieldWaiters.delete(seq)
    for (const resolve of waiters) resolve(ok)
  }

  function settleAllLogFields(ok: boolean): void {
    for (const seq of [...logFieldWaiters.keys()]) {
      settleLogField(seq, ok)
    }
  }

  function setLogField(date: string, field: LogField, value: unknown): number {
    let fields = logOverlays.get(date)
    if (!fields) {
      fields = new Map()
      logOverlays.set(date, fields)
    }
    const seq = ++logSeq
    fields.set(field, { field, value: cloneValue(field, value), seq })
    return seq
  }

  function hasBlockingSymptom(symptoms: readonly string[]): boolean {
    for (const key of symptoms) {
      if (!key.startsWith('custom:')) continue
      if (pendingSymptomCreates.has(key.slice('custom:'.length))) return true
    }
    return false
  }

  function scheduleLogPump(date: string): void {
    if (logPumpScheduled.has(date) || logInFlight.has(date)) return
    logPumpScheduled.add(date)
    void Promise.resolve().then(() => {
      logPumpScheduled.delete(date)
      void pumpLog(date)
    })
  }

  function pumpAllLogs(): void {
    for (const date of logOverlays.keys()) scheduleLogPump(date)
  }

  async function pumpLog(date: string): Promise<void> {
    if (logInFlight.has(date)) return
    const epoch = sessionEpoch
    while (epoch === sessionEpoch) {
      const fields = logOverlays.get(date)
      if (!fields || fields.size === 0) {
        logOverlays.delete(date)
        return
      }
      const confirmed = logFromConfirmed(date)
      const toSend: Array<{ field: LogField; overlay: LogFieldOverlay }> = []
      for (const [field, overlay] of [...fields]) {
        if (sameValue(field, overlay.value, logFieldValue(confirmed, field))) {
          fields.delete(field)
          settleLogField(overlay.seq, true)
          continue
        }
        if (
          field === 'symptoms' &&
          hasBlockingSymptom(overlay.value as string[])
        ) {
          continue
        }
        toSend.push({ field, overlay })
      }
      if (fields.size === 0) {
        logOverlays.delete(date)
        emit()
        return
      }
      if (toSend.length === 0) {
        emit()
        return
      }
      const patch: PeriodLogPatchInput = { today }
      const sent: Array<{ field: LogField; seq: number }> = []
      for (const { field, overlay } of toSend) {
        ;(patch as Record<string, unknown>)[field] = cloneValue(
          field,
          overlay.value,
        )
        sent.push({ field, seq: overlay.seq })
      }
      logInFlight.set(date, { fields: sent })
      let responseLog: PeriodLogDto | null = null
      let failed = false
      try {
        const result = await api.updateLog(date, patch)
        if (epoch !== sessionEpoch) return
        responseLog = result.log
      } catch (error) {
        if (epoch !== sessionEpoch) return
        if (isAbort(error)) {
          logInFlight.delete(date)
          for (const { seq } of sent) settleLogField(seq, false)
          return
        }
        failed = true
      }
      logInFlight.delete(date)
      emit()
      const current = logOverlays.get(date)
      if (!failed && responseLog) {
        if (isEmptyLogDto(responseLog)) {
          confirmedLogs.delete(date)
        } else {
          confirmedLogs.set(date, {
            date,
            ...logDtoToDayLog(responseLog),
          })
        }
        logDateVersion.set(date, (logDateVersion.get(date) ?? 0) + 1)
        for (const { field, seq } of sent) {
          const overlay = current?.get(field)
          if (overlay && overlay.seq === seq) current?.delete(field)
          settleLogField(seq, true)
        }
        if (sent.some((item) => item.field === 'note')) {
          const draft = noteDrafts.get(date)
          const confirmedNote = confirmedLogs.get(date)?.note ?? null
          noteConflictServers.delete(date)
          if (draft === undefined) {
            noteFailed.delete(date)
            noteBaselines.delete(date)
          } else if (noteDraftMatches(draft, confirmedNote)) {
            noteDrafts.delete(date)
            noteFailed.delete(date)
            noteBaselines.delete(date)
          } else {
            // 存的是上一版，框里已经有了更新的字：服务器已知的是刚存好的这份。
            noteFailed.delete(date)
            noteBaselines.set(date, confirmedNote)
          }
        }
      } else if (failed) {
        const reverted: LogField[] = []
        for (const { field, seq } of sent) {
          const overlay = current?.get(field)
          if (overlay && overlay.seq === seq) {
            current?.delete(field)
            reverted.push(field)
          }
          settleLogField(seq, false)
        }
        if (sent.some((item) => item.field === 'note')) {
          const confirmedNote = confirmedLogs.get(date)?.note ?? null
          if (!noteDrafts.has(date)) {
            const sentNote = (patch as Record<string, unknown>).note
            noteDrafts.set(
              date,
              typeof sentNote === 'string' ? sentNote : '',
            )
            if (!noteBaselines.has(date)) {
              noteBaselines.set(date, confirmedNote)
            }
          }
          if (!noteDraftMatches(noteDrafts.get(date) ?? '', confirmedNote)) {
            noteFailed.add(date)
          } else {
            noteDrafts.delete(date)
            noteFailed.delete(date)
            noteBaselines.delete(date)
            noteConflictServers.delete(date)
          }
        }
        // 备注没存上时框里会留着草稿、自己写「没存上」，不弹已经改回来的提示。
        if (reverted.some((field) => field !== 'note')) {
          showNotice('没存上，已经改回来了')
        }
      }
      if (current && current.size === 0) logOverlays.delete(date)
      emit()
      // 失败后，如果后面还有更新的改动（seq 更大）留着继续送；否则退出。
      if (failed && !(current && current.size > 0)) return
      if (failed) {
        const confirmedNow = logFromConfirmed(date)
        let hasDirty = false
        for (const [field, overlay] of current ?? []) {
          if (
            !sameValue(field, overlay.value, logFieldValue(confirmedNow, field)) &&
            !(
              field === 'symptoms' &&
              hasBlockingSymptom(overlay.value as string[])
            )
          ) {
            hasDirty = true
            break
          }
        }
        if (!hasDirty) return
      }
    }
  }

  async function fetchMonth(ym: string, force: boolean): Promise<void> {
    if (!isValidMonthKey(ym)) return
    if (!force && loadedMonths.has(ym)) return
    if (!force) {
      const running = monthInFlight.get(ym)
      if (running) return running
    }
    const epoch = sessionEpoch
    const { from, to } = monthRange(ym)
    const startVersions = new Map(logDateVersion)
    const requestSeq = (monthRequestSeq.get(ym) ?? 0) + 1
    monthRequestSeq.set(ym, requestSeq)
    const task = (async () => {
      const result = await api.listLogs(from, to)
      if (epoch !== sessionEpoch) return
      if (monthRequestSeq.get(ym) !== requestSeq) return
      const returned = new Map(result.logs.map((log) => [log.date, log]))
      for (const log of result.logs) {
        const start = startVersions.get(log.date) ?? 0
        const current = logDateVersion.get(log.date) ?? 0
        if (current !== start) continue
        confirmedLogs.set(log.date, {
          date: log.date,
          ...logDtoToDayLog(log),
        })
      }
      for (const existingDate of [...confirmedLogs.keys()]) {
        if (existingDate < from || existingDate > to) continue
        if (returned.has(existingDate)) continue
        const start = startVersions.get(existingDate) ?? 0
        const current = logDateVersion.get(existingDate) ?? 0
        if (current !== start) continue
        confirmedLogs.delete(existingDate)
      }
      loadedMonths.add(ym)
      emit()
    })()
    monthInFlight.set(ym, task)
    const cleanup = (): void => {
      if (monthInFlight.get(ym) === task) monthInFlight.delete(ym)
    }
    void task.then(cleanup, cleanup)
    return task
  }

  async function fetchListQuiet(): Promise<void> {
    const epoch = sessionEpoch
    const startCycles = cyclesVersion
    const startSymptoms = symptomsVersion
    const result = await api.list()
    if (epoch !== sessionEpoch) return
    let changed = false
    if (cyclesVersion === startCycles) {
      confirmedCycles = result.cycles.map(cloneCycle)
      cyclesVersion += 1
      changed = true
    }
    if (symptomsVersion === startSymptoms) {
      confirmedSymptoms = result.symptoms.map((item) => ({ ...item }))
      symptomsVersion += 1
      changed = true
    }
    if (changed) emit()
  }

  async function load(): Promise<void> {
    if (currentUser === null) return
    if (listInFlight) return
    listInFlight = true
    const epoch = sessionEpoch
    status = 'loading'
    emit()
    try {
      await fetchListQuiet()
      if (epoch !== sessionEpoch) return
      const ym = monthKeyOf(today)
      await fetchMonth(ym, false)
      if (epoch !== sessionEpoch) return
      status = 'ready'
      emit()
    } catch (error) {
      if (epoch !== sessionEpoch) return
      if (isAbort(error)) {
        if (status === 'loading') {
          // 离开登录时由 resetSession 接管。
        }
        return
      }
      status = 'error'
      emit()
    } finally {
      if (epoch === sessionEpoch) listInFlight = false
    }
  }

  async function refresh(): Promise<void> {
    if (currentUser === null) return
    if (!online) return
    retryNoteDrafts()
    if (status !== 'ready') {
      await load()
      return
    }
    if (refreshInFlight) return
    refreshInFlight = true
    const epoch = sessionEpoch
    try {
      await fetchListQuiet()
      if (epoch !== sessionEpoch) return
      await fetchMonth(monthKeyOf(today), true)
    } catch (error) {
      if (epoch !== sessionEpoch) return
      if (!isAbort(error)) {
        // 已经有内容时安静失败，不打扰。
      }
    } finally {
      if (epoch === sessionEpoch) refreshInFlight = false
    }
  }

  function resetSession(username: string | null): void {
    currentUser = username
    sessionEpoch += 1
    status = 'loading'
    confirmedCycles = []
    confirmedSymptoms = []
    confirmedLogs = new Map()
    loadedMonths.clear()
    monthInFlight.clear()
    monthRequestSeq.clear()
    cycleQueue = []
    cycleSending = false
    symptomQueue = []
    symptomSending = false
    pendingSymptomCreates.clear()
    logOverlays.clear()
    logInFlight.clear()
    logPumpScheduled.clear()
    logDateVersion.clear()
    noteDrafts.clear()
    noteBaselines.clear()
    noteConflictServers.clear()
    noteFailed.clear()
    noteCheckInFlight.clear()
    settleAllLogFields(false)
    listInFlight = false
    refreshInFlight = false
    toast = null
    undoRecord = null
    emit()
  }

  function createCycle(input: {
    id?: string
    startDate: string
    endDate?: string | null
  }): Promise<boolean> {
    if (currentUser === null || !online) return Promise.resolve(false)
    const id = input.id ?? newId()
    const cycle: PeriodCycleDto = {
      id,
      startDate: input.startDate,
      endDate: input.endDate ?? null,
    }
    return enqueueCycleOp(
      {
        kind: 'create',
        id,
        startDate: cycle.startDate,
        endDate: cycle.endDate,
        cycle,
        previousCycle: null,
        isUndo: false,
      },
      { message: '记下来了' },
    )
  }

  function updateCycleInternal(
    id: string,
    patch: { startDate?: string; endDate?: string | null },
    undoMessage?: string,
  ): Promise<boolean> {
    if (currentUser === null || !online) return Promise.resolve(false)
    const current = displayedCycles().find((cycle) => cycle.id === id)
    if (!current) return Promise.resolve(false)
    if (
      (patch.startDate === undefined || patch.startDate === current.startDate) &&
      (patch.endDate === undefined || patch.endDate === current.endDate)
    ) {
      return Promise.resolve(true)
    }
    const next: PeriodCycleDto = {
      ...current,
      ...(patch.startDate !== undefined ? { startDate: patch.startDate } : {}),
      ...(patch.endDate !== undefined ? { endDate: patch.endDate } : {}),
    }
    return enqueueCycleOp(
      {
        kind: 'update',
        id,
        startDate: patch.startDate,
        endDate: patch.endDate,
        cycle: next,
        previousCycle: cloneCycle(current),
        isUndo: false,
      },
      undoMessage ? { message: undoMessage } : undefined,
    )
  }

  function updateCycle(
    id: string,
    patch: { startDate?: string; endDate?: string | null },
  ): Promise<boolean> {
    return updateCycleInternal(id, patch)
  }

  function endCycle(id: string, endDate: string): Promise<boolean> {
    return updateCycleInternal(id, { endDate }, '记下来了')
  }

  function resumeCycle(id: string): Promise<boolean> {
    return updateCycleInternal(id, { endDate: null }, '接着上次记了')
  }

  function deleteCycle(id: string): Promise<boolean> {
    if (currentUser === null || !online) return Promise.resolve(false)
    const current = displayedCycles().find((cycle) => cycle.id === id)
    if (!current) return Promise.resolve(false)
    return enqueueCycleOp(
      {
        kind: 'delete',
        id,
        cycle: cloneCycle(current),
        previousCycle: cloneCycle(current),
        isUndo: false,
      },
      { message: '已删除' },
    )
  }

  function updateLog(date: string, patch: PeriodLogPatch): Promise<boolean> {
    if (currentUser === null) return Promise.resolve(false)
    const hasNote = 'note' in patch && patch.note !== undefined
    if (hasNote) {
      const noteText = clampNoteChars(patch.note ?? '', NOTE_MAX_CHARS)
      const confirmedNote = confirmedLogs.get(date)?.note ?? null
      const previousDraft = noteDrafts.get(date)
      if (previousDraft === undefined) {
        if (!noteDraftMatches(noteText, confirmedNote)) {
          noteDrafts.set(date, noteText)
          noteBaselines.set(date, confirmedNote)
          noteConflictServers.delete(date)
        }
      } else if (previousDraft !== noteText) {
        if (noteConflictServers.has(date)) {
          // 别的设备改过之后，用户又亲手改了字：按他最后写的存。
          noteBaselines.set(date, noteConflictServers.get(date) ?? null)
          noteConflictServers.delete(date)
        }
        noteDrafts.set(date, noteText)
      }
      if (noteDraftMatches(noteText, confirmedNote)) {
        noteDrafts.delete(date)
        noteFailed.delete(date)
        noteBaselines.delete(date)
        noteConflictServers.delete(date)
      }
    }
    if (!online) {
      if (hasNote) {
        const draft = noteDrafts.get(date) ?? ''
        const confirmedNote = confirmedLogs.get(date)?.note ?? null
        if (!noteDraftMatches(draft, confirmedNote)) noteFailed.add(date)
        emit()
      }
      return Promise.resolve(false)
    }
    const current = currentDisplayedLog(date)
    let changed = false
    const waits: Array<Promise<boolean>> = []
    for (const field of LOG_FIELDS) {
      if (!(field in patch)) continue
      const value = (patch as Record<string, unknown>)[field]
      if (value === undefined) continue
      const fieldValue = field === 'symptoms' || field === 'protection'
        ? (value ?? [])
        : value
      if (sameValue(field, fieldValue, logFieldValue(current, field))) continue
      const seq = setLogField(date, field, fieldValue)
      waits.push(waitLogField(seq))
      changed = true
    }
    if (!changed) return Promise.resolve(true)
    emit()
    scheduleLogPump(date)
    return Promise.all(waits).then((results) =>
      results.every((ok) => ok),
    )
  }

  function setNoteDraft(date: string, raw: string): void {
    if (currentUser === null) return
    const next = clampNoteChars(raw, NOTE_MAX_CHARS)
    const confirmedNote = confirmedLogs.get(date)?.note ?? null
    if (noteDraftMatches(next, confirmedNote)) {
      const hadDraft = noteDrafts.delete(date)
      const hadFailed = noteFailed.delete(date)
      noteBaselines.delete(date)
      noteConflictServers.delete(date)
      if (hadDraft || hadFailed) emit()
      return
    }
    const previous = noteDrafts.get(date)
    if (previous === next) return
    if (previous === undefined) {
      // 第一次开始打字：记下打草稿之前本机知道的那份。
      noteBaselines.set(date, confirmedNote)
      noteConflictServers.delete(date)
    } else if (noteConflictServers.has(date)) {
      // 冲突之后用户自己又动手改了字：从他知道的服务器那份重新算。
      noteBaselines.set(date, noteConflictServers.get(date) ?? null)
      noteConflictServers.delete(date)
    }
    noteDrafts.set(date, next)
    emit()
  }

  function retryNoteDrafts(): void {
    if (currentUser === null || !online) return
    for (const date of [...noteFailed]) {
      if (!noteDrafts.has(date)) {
        noteFailed.delete(date)
        noteBaselines.delete(date)
        noteConflictServers.delete(date)
        continue
      }
      retryNote(date)
    }
  }

  function retryFailedNotes(): void {
    if (currentUser === null || !online) return
    if (noteFailed.size === 0) return
    retryNoteDrafts()
  }

  function retryNote(date: string): void {
    if (currentUser === null || !online) return
    if (!noteFailed.has(date)) return
    if (noteDrafts.get(date) === undefined) {
      noteFailed.delete(date)
      noteBaselines.delete(date)
      noteConflictServers.delete(date)
      return
    }
    if (noteCheckInFlight.has(date)) return
    const confirmedNote = confirmedLogs.get(date)?.note ?? null
    const raw = noteDrafts.get(date) ?? ''
    if (noteDraftMatches(raw, confirmedNote)) {
      noteDrafts.delete(date)
      noteFailed.delete(date)
      noteBaselines.delete(date)
      noteConflictServers.delete(date)
      emit()
      return
    }
    const value = normalizeNote(raw)
    const overlay = logOverlays.get(date)?.get('note')
    if (overlay && sameValue('note', overlay.value, value)) {
      if (!logInFlight.has(date)) scheduleLogPump(date)
      return
    }
    if (logInFlight.get(date)?.fields.some((item) => item.field === 'note')) {
      return
    }
    const epoch = sessionEpoch
    const task = (async () => {
      let serverNote: string | null
      try {
        const result = await api.listLogs(date, date)
        if (epoch !== sessionEpoch) return
        const found = result.logs.find((log) => log.date === date)
        serverNote = found?.note ?? null
      } catch (error) {
        if (epoch !== sessionEpoch) return
        if (isAbort(error)) return
        // 取失败什么都不变，等下一次机会；不自己转圈重试。
        return
      }
      if (epoch !== sessionEpoch) return
      const currentDraft = noteDrafts.get(date)
      if (currentDraft === undefined) return
      if (noteDraftMatches(currentDraft, serverNote)) {
        // 服务器上就是这份草稿：其实已经存上了。
        noteDrafts.delete(date)
        noteFailed.delete(date)
        noteBaselines.delete(date)
        noteConflictServers.delete(date)
        updateConfirmedNote(date, serverNote)
        emit()
        return
      }
      const baseline = noteBaselines.has(date)
        ? noteBaselines.get(date) ?? null
        : confirmedNote
      if (noteDraftMatches(baseline ?? '', serverNote)) {
        // 打草稿之前那份没变：没有别人动过，照常存最新的字。
        noteConflictServers.delete(date)
        const latest = noteDrafts.get(date)
        if (latest === undefined) return
        const latestValue = normalizeNote(latest)
        if (noteDraftMatches(latest, serverNote)) {
          noteDrafts.delete(date)
          noteFailed.delete(date)
          noteBaselines.delete(date)
          updateConfirmedNote(date, serverNote)
          emit()
          return
        }
        void updateLog(date, { note: latestValue })
        return
      }
      // 服务器和草稿、打草稿之前那份都不一样：别的设备改过，不自动存。
      // 留着草稿和没存上；本机也记住服务器这份，用户自己再改字时按他的来。
      noteConflictServers.set(date, serverNote)
      if (updateConfirmedNote(date, serverNote)) emit()
    })()
    noteCheckInFlight.set(date, task)
    const cleanup = (): void => {
      if (noteCheckInFlight.get(date) === task) noteCheckInFlight.delete(date)
    }
    void task.then(cleanup, cleanup)
  }

  function addSymptom(name: string, date?: string): CustomSymptomDto | null {
    if (currentUser === null || !online) return null
    const trimmed = name.trim()
    if (trimmed === '') return null
    const displayed = displayedSymptoms()
    const existing = displayed.find(
      (item) => !item.deleted && item.name === trimmed,
    )
    if (existing) {
      if (date) {
        const current = currentDisplayedLog(date)
        const key = `custom:${existing.id}`
        if (!current.symptoms.includes(key)) {
          setLogField(date, 'symptoms', [...current.symptoms, key])
          emit()
          scheduleLogPump(date)
        }
      }
      return { id: existing.id, name: existing.name, deleted: false }
    }
    // 删掉以后又加同名的：把原来那条恢复回来，不新建第二条。
    const deleted = displayed.find(
      (item) => item.deleted && item.name === trimmed,
    )
    if (deleted) {
      const key = `custom:${deleted.id}`
      let addedSelection = false
      if (date) {
        const current = currentDisplayedLog(date)
        if (!current.symptoms.includes(key)) {
          setLogField(date, 'symptoms', [...current.symptoms, key])
          addedSelection = true
        }
      }
      const restored: CustomSymptomDto = {
        id: deleted.id,
        name: deleted.name,
        deleted: false,
      }
      void enqueueSymptomOp({
        kind: 'restore',
        id: deleted.id,
        symptom: restored,
        date,
        selectedByThis: addedSelection,
        isUndo: false,
      })
      if (date) scheduleLogPump(date)
      return { ...restored }
    }
    const id = newId()
    const symptom: CustomSymptomDto = { id, name: trimmed, deleted: false }
    pendingSymptomCreates.add(id)
    if (date) {
      const current = currentDisplayedLog(date)
      const key = `custom:${id}`
      if (!current.symptoms.includes(key)) {
        setLogField(date, 'symptoms', [...current.symptoms, key])
      }
    }
    void enqueueSymptomOp({
      kind: 'create',
      id,
      symptom,
      date,
      selectedByThis: Boolean(date),
      isUndo: false,
    })
    if (date) scheduleLogPump(date)
    return { ...symptom }
  }

  function removeSymptom(id: string): void {
    if (currentUser === null || !online) return
    const current = displayedSymptoms().find((item) => item.id === id)
    if (!current || current.deleted) return
    const symptom: CustomSymptomDto = {
      id: current.id,
      name: current.name,
      deleted: true,
    }
    const key = `custom:${id}`
    const logs = displayedLogs()
    const selectedDates = Object.entries(logs)
      .filter(([, log]) => log.symptoms.includes(key))
      .map(([date]) => date)
    void enqueueSymptomOp(
      {
        kind: 'delete',
        id,
        symptom,
        selectedDates,
        selectedByThis: false,
        isUndo: false,
      },
      { message: '删掉了' },
    )
  }

  function toastAction(): void {
    if (!toast) return
    if (toast.kind !== 'undo' || !undoRecord) {
      toast = null
      undoRecord = null
      emit()
      return
    }
    const record = undoRecord
    toast = null
    undoRecord = null
    emit()
    if (record.kind === 'cycle' && record.cycleOp) {
      const original = record.cycleOp
      if (original.kind === 'create') {
        const current = confirmedCycles.find((item) => item.id === original.id)
        const cycle = current ?? original.cycle
        void enqueueCycleOp({
          kind: 'delete',
          id: original.id,
          cycle: cloneCycle(cycle),
          previousCycle: cloneCycle(cycle),
          isUndo: true,
        })
      } else if (original.kind === 'delete') {
        void enqueueCycleOp({
          kind: 'restore',
          id: original.id,
          cycle: cloneCycle(original.cycle),
          previousCycle: null,
          isUndo: true,
        })
      } else if (original.kind === 'update' && original.previousCycle) {
        const previous = original.previousCycle
        void enqueueCycleOp({
          kind: 'update',
          id: original.id,
          startDate: previous.startDate,
          endDate: previous.endDate,
          cycle: cloneCycle(previous),
          previousCycle: cloneCycle(original.cycle),
          isUndo: true,
        })
      }
    } else if (record.kind === 'symptom' && record.symptomOp) {
      const original = record.symptomOp
      if (original.kind === 'delete') {
        void enqueueSymptomOp({
          kind: 'restore',
          id: original.id,
          symptom: { ...original.symptom, deleted: false },
          selectedDates: original.selectedDates,
          selectedByThis: false,
          isUndo: true,
        })
      }
    }
  }

  function dismissToast(key?: number): void {
    if (key !== undefined && toast?.key !== key) return
    if (!toast) return
    toast = null
    undoRecord = null
    emit()
  }

  function isIdle(): boolean {
    return (
      !listInFlight &&
      !refreshInFlight &&
      monthInFlight.size === 0 &&
      cycleQueue.length === 0 &&
      !cycleSending &&
      symptomQueue.length === 0 &&
      !symptomSending &&
      logInFlight.size === 0 &&
      logPumpScheduled.size === 0 &&
      logOverlays.size === 0 &&
      noteCheckInFlight.size === 0
    )
  }

  async function whenIdle(): Promise<void> {
    // 给正在等待的上一次微任务让路，直到所有队列都空。
    for (let index = 0; index < 10000; index += 1) {
      if (isIdle()) return
      await Promise.resolve()
    }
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
      if (currentUser !== null && status === 'ready' && online) {
        void refresh()
      }
    },
    setOnline(nextOnline) {
      if (nextOnline === online) return
      online = nextOnline
      emit()
      if (nextOnline && currentUser !== null) {
        retryNoteDrafts()
        void refresh()
      }
    },
    syncOnline(nextOnline) {
      if (nextOnline === online) return
      online = nextOnline
      emit()
      if (nextOnline) retryFailedNotes()
    },
    retryFailedNotes,
    ensureLoaded() {
      if (currentUser === null) return
      if (listInFlight) return
      if (status === 'loading' || status === 'error') void load()
    },
    load,
    retry() {
      if (currentUser === null) return
      if (listInFlight) return
      void load()
    },
    refresh,
    ensureMonth(ym) {
      if (currentUser === null) return Promise.resolve()
      if (loadedMonths.has(ym)) return Promise.resolve()
      return fetchMonth(ym, false)
    },
    refreshMonth(ym) {
      if (currentUser === null) return Promise.resolve()
      return fetchMonth(ym, true)
    },
    createCycle,
    updateCycle,
    endCycle,
    resumeCycle,
    deleteCycle,
    updateLog,
    setNoteDraft,
    retryNote,
    addSymptom,
    removeSymptom,
    toastAction,
    dismissToast,
    whenIdle,
  }
}
