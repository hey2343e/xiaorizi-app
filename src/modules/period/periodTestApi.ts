// 测试用的内存假服务器：照着后台接口的规则读写一份最笨的事实。
import {
  CUSTOM_SYMPTOM_LIMIT_MESSAGE,
  CUSTOM_SYMPTOM_MAX_COUNT,
  END_BEFORE_START_MESSAGE,
  FUTURE_DATE_MESSAGE,
  ID_TAKEN_MESSAGE,
  OVERLAP_MESSAGE,
  duplicateCustomSymptomMessage,
  type CustomSymptomDto,
  type PeriodCycleDto,
  type PeriodLogDto,
} from '../../../shared/schemas/index.ts'
import {
  hasCycleOverlap,
  type PeriodCycle,
} from '../../../shared/logic/period.ts'
import { ApiError, NetworkError } from '../../lib/api'
import type { PeriodApi } from './periodApi'

interface CycleRecord {
  dto: PeriodCycleDto
  deleted: boolean
}

interface SymptomRecord {
  dto: CustomSymptomDto
}

function cloneCycle(cycle: PeriodCycleDto): PeriodCycleDto {
  return {
    id: cycle.id,
    startDate: cycle.startDate,
    endDate: cycle.endDate,
  }
}

function cloneSymptom(symptom: CustomSymptomDto): CustomSymptomDto {
  return { id: symptom.id, name: symptom.name, deleted: symptom.deleted }
}

function cloneLog(log: PeriodLogDto): PeriodLogDto {
  return {
    ...log,
    symptoms: [...log.symptoms],
    protection: [...log.protection],
  }
}

function emptyLog(date: string): PeriodLogDto {
  return {
    date,
    flow: null,
    mood: null,
    symptoms: [],
    discharge: null,
    intimacy: null,
    protection: [],
    note: null,
  }
}

function isEmpty(log: PeriodLogDto): boolean {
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

export interface FakeApiCall {
  method: string
  args: unknown[]
}

interface PendingCall {
  method: string
  args: unknown[]
  value: unknown
  error: unknown
  resolve: (value: unknown) => void
  reject: (error: unknown) => void
}

export class MemoryPeriodApi implements PeriodApi {
  cycles: CycleRecord[] = []
  symptoms: SymptomRecord[] = []
  logs = new Map<string, PeriodLogDto>()
  calls: FakeApiCall[] = []
  pending: PendingCall[] = []
  manual = false
  delayFor: ((method: string) => number) | null = null
  errorFor: ((method: string, args: unknown[]) => Error | null) | null = null
  private forcedError: Error | null = null

  seed(cycles: Array<Omit<PeriodCycleDto, 'id'> & { id?: string }>): void {
    this.cycles = cycles.map((cycle, index) => ({
      dto: {
        id: cycle.id ?? `cycle-${index + 1}`,
        startDate: cycle.startDate,
        endDate: cycle.endDate,
      },
      deleted: false,
    }))
  }

  seedSymptoms(symptoms: CustomSymptomDto[]): void {
    this.symptoms = symptoms.map((item) => ({ dto: cloneSymptom(item) }))
  }

  seedLogs(logs: PeriodLogDto[]): void {
    this.logs.clear()
    for (const log of logs) this.logs.set(log.date, cloneLog(log))
  }

  failNext(error: unknown = new NetworkError()): void {
    this.forcedError =
      error instanceof Error ? error : new Error('forced error')
  }

  resolveNext(valueOverride?: unknown): void {
    const item = this.pending.shift()
    if (!item) throw new Error('没有等待中的请求')
    if (item.error) item.reject(item.error)
    else item.resolve(valueOverride ?? item.value)
  }

  rejectNext(error: unknown = new NetworkError()): void {
    const item = this.pending.shift()
    if (!item) throw new Error('没有等待中的请求')
    item.reject(error)
  }

  resolveAt(index: number): void {
    const [item] = this.pending.splice(index, 1)
    if (!item) throw new Error('没有等待中的请求')
    if (item.error) item.reject(item.error)
    else item.resolve(item.value)
  }

  rejectAt(index: number, error: unknown = new NetworkError()): void {
    const [item] = this.pending.splice(index, 1)
    if (!item) throw new Error('没有等待中的请求')
    item.reject(error)
  }

  activeCycles(): PeriodCycleDto[] {
    return this.cycles
      .filter((item) => !item.deleted)
      .map((item) => cloneCycle(item.dto))
      .sort((left, right) =>
        left.startDate < right.startDate
          ? -1
          : left.startDate > right.startDate
            ? 1
            : left.id.localeCompare(right.id),
      )
  }

  activeSymptoms(): CustomSymptomDto[] {
    return this.symptoms.map((item) => cloneSymptom(item.dto))
  }

  private invoke<T>(
    method: string,
    args: unknown[],
    action: () => T,
  ): Promise<T> {
    this.calls.push({ method, args })
    let value: unknown = undefined
    let error: unknown = null
    const forced = this.forcedError
    this.forcedError = null
    const injected = forced ?? this.errorFor?.(method, args) ?? null
    if (injected) {
      error = injected
    } else {
      try {
        value = action()
      } catch (caught) {
        error = caught
      }
    }
    const delay = this.delayFor?.(method) ?? 0
    return new Promise<T>((resolve, reject) => {
      if (this.manual) {
        this.pending.push({
          method,
          args,
          value,
          error,
          resolve: (result: unknown) => resolve(result as T),
          reject,
        })
        return
      }
      const finish = (): void => {
        if (error) reject(error)
        else resolve(value as T)
      }
      if (delay <= 0) {
        queueMicrotask(finish)
        return
      }
      let remaining = delay
      const tick = (): void => {
        remaining -= 1
        if (remaining <= 0) finish()
        else queueMicrotask(tick)
      }
      queueMicrotask(tick)
    })
  }

  list(): Promise<{ cycles: PeriodCycleDto[]; symptoms: CustomSymptomDto[] }> {
    return this.invoke('list', [], () => ({
      cycles: this.activeCycles(),
      symptoms: this.activeSymptoms(),
    }))
  }

  listLogs(
    from: string,
    to: string,
  ): Promise<{ logs: PeriodLogDto[] }> {
    return this.invoke('listLogs', [from, to], () => ({
      logs: [...this.logs.values()]
        .filter((log) => log.date >= from && log.date <= to)
        .map(cloneLog)
        .sort((left, right) => left.date.localeCompare(right.date)),
    }))
  }

  private cyclesForOverlap(): PeriodCycle[] {
    return this.activeCycles().map((cycle) => ({
      startDate: cycle.startDate,
      endDate: cycle.endDate,
    }))
  }

  createCycle(input: {
    id: string
    startDate: string
    endDate?: string | null
    today: string
  }): Promise<{ cycle: PeriodCycleDto }> {
    return this.invoke('createCycle', [input], () => {
      const existing = this.cycles.find((item) => item.dto.id === input.id)
      if (existing) {
        if (!existing.deleted) return { cycle: cloneCycle(existing.dto) }
        throw new ApiError(409, 'INVALID_INPUT', ID_TAKEN_MESSAGE)
      }
      const endDate = input.endDate ?? null
      if (input.startDate > input.today) {
        throw new ApiError(400, 'INVALID_INPUT', FUTURE_DATE_MESSAGE)
      }
      if (endDate !== null && endDate > input.today) {
        throw new ApiError(400, 'INVALID_INPUT', FUTURE_DATE_MESSAGE)
      }
      if (endDate !== null && endDate < input.startDate) {
        throw new ApiError(400, 'INVALID_INPUT', END_BEFORE_START_MESSAGE)
      }
      if (
        hasCycleOverlap(this.cyclesForOverlap(), {
          startDate: input.startDate,
          endDate,
        })
      ) {
        throw new ApiError(409, 'INVALID_INPUT', OVERLAP_MESSAGE)
      }
      const created: PeriodCycleDto = {
        id: input.id,
        startDate: input.startDate,
        endDate,
      }
      this.cycles.push({ dto: created, deleted: false })
      return { cycle: cloneCycle(created) }
    })
  }

  updateCycle(
    id: string,
    input: {
      startDate?: string
      endDate?: string | null
      today: string
    },
  ): Promise<{ cycle: PeriodCycleDto }> {
    return this.invoke('updateCycle', [id, input], () => {
      const record = this.cycles.find(
        (item) => item.dto.id === id && !item.deleted,
      )
      if (!record) throw new ApiError(404, 'NOT_FOUND', '找不到这条记录')
      const startDate = input.startDate ?? record.dto.startDate
      const endDate =
        input.endDate !== undefined ? input.endDate : record.dto.endDate
      if (startDate > input.today) {
        throw new ApiError(400, 'INVALID_INPUT', FUTURE_DATE_MESSAGE)
      }
      if (endDate !== null && endDate > input.today) {
        throw new ApiError(400, 'INVALID_INPUT', FUTURE_DATE_MESSAGE)
      }
      if (endDate !== null && endDate < startDate) {
        throw new ApiError(400, 'INVALID_INPUT', END_BEFORE_START_MESSAGE)
      }
      const activeIndex = this.activeCycles().findIndex(
        (item) => item.id === id,
      )
      if (
        hasCycleOverlap(
          this.cyclesForOverlap(),
          { startDate, endDate },
          activeIndex,
        )
      ) {
        throw new ApiError(409, 'INVALID_INPUT', OVERLAP_MESSAGE)
      }
      record.dto = { id, startDate, endDate }
      return { cycle: cloneCycle(record.dto) }
    })
  }

  deleteCycle(id: string): Promise<{ ok: true }> {
    return this.invoke('deleteCycle', [id], () => {
      const record = this.cycles.find(
        (item) => item.dto.id === id && !item.deleted,
      )
      if (!record) throw new ApiError(404, 'NOT_FOUND', '找不到这条记录')
      record.deleted = true
      return { ok: true as const }
    })
  }

  restoreCycle(id: string): Promise<{ cycle: PeriodCycleDto }> {
    return this.invoke('restoreCycle', [id], () => {
      const record = this.cycles.find((item) => item.dto.id === id)
      if (!record) throw new ApiError(404, 'NOT_FOUND', '找不到这条记录')
      if (!record.deleted) return { cycle: cloneCycle(record.dto) }
      const activeIndex = this.activeCycles().findIndex(
        (item) => item.id === id,
      )
      if (
        hasCycleOverlap(
          this.cyclesForOverlap(),
          {
            startDate: record.dto.startDate,
            endDate: record.dto.endDate,
          },
          activeIndex,
        )
      ) {
        throw new ApiError(409, 'INVALID_INPUT', OVERLAP_MESSAGE)
      }
      record.deleted = false
      return { cycle: cloneCycle(record.dto) }
    })
  }

  updateLog(
    date: string,
    input: {
      flow?: PeriodLogDto['flow']
      mood?: PeriodLogDto['mood']
      symptoms?: string[] | null
      discharge?: PeriodLogDto['discharge']
      intimacy?: PeriodLogDto['intimacy']
      protection?: PeriodLogDto['protection'] | null
      note?: PeriodLogDto['note']
      today: string
    },
  ): Promise<{ log: PeriodLogDto }> {
    return this.invoke('updateLog', [date, input], () => {
      const existing = this.logs.get(date) ?? emptyLog(date)
      const next = cloneLog(existing)
      if (input.flow !== undefined) next.flow = input.flow
      if (input.mood !== undefined) next.mood = input.mood
      if (input.symptoms !== undefined) {
        next.symptoms = [...(input.symptoms ?? [])]
      }
      if (input.discharge !== undefined) next.discharge = input.discharge
      if (input.intimacy !== undefined) {
        next.intimacy = input.intimacy
        if (input.intimacy !== 'had') next.protection = []
      }
      if (input.protection !== undefined) {
        const protection = [...(input.protection ?? [])]
        if (protection.length > 0 && next.intimacy !== 'had') {
          throw new ApiError(400, 'INVALID_INPUT', '房事不是「有」时不能填保护措施')
        }
        next.protection = protection
      }
      if (input.note !== undefined) next.note = input.note
      if (isEmpty(next)) this.logs.delete(date)
      else this.logs.set(date, cloneLog(next))
      return { log: cloneLog(next) }
    })
  }

  createSymptom(input: {
    id: string
    name: string
  }): Promise<{ symptom: CustomSymptomDto }> {
    return this.invoke('createSymptom', [input], () => {
      const existingById = this.symptoms.find(
        (item) => item.dto.id === input.id,
      )
      if (existingById) {
        if (!existingById.dto.deleted) {
          return { symptom: cloneSymptom(existingById.dto) }
        }
        throw new ApiError(409, 'INVALID_INPUT', ID_TAKEN_MESSAGE)
      }
      const sameName = this.symptoms.find(
        (item) => !item.dto.deleted && item.dto.name === input.name,
      )
      if (sameName) return { symptom: cloneSymptom(sameName.dto) }
      const activeCount = this.symptoms.filter(
        (item) => !item.dto.deleted,
      ).length
      if (activeCount >= CUSTOM_SYMPTOM_MAX_COUNT) {
        throw new ApiError(400, 'INVALID_INPUT', CUSTOM_SYMPTOM_LIMIT_MESSAGE)
      }
      const symptom: CustomSymptomDto = {
        id: input.id,
        name: input.name,
        deleted: false,
      }
      this.symptoms.push({ dto: symptom })
      return { symptom: cloneSymptom(symptom) }
    })
  }

  deleteSymptom(id: string): Promise<{ ok: true }> {
    return this.invoke('deleteSymptom', [id], () => {
      const record = this.symptoms.find(
        (item) => item.dto.id === id && !item.dto.deleted,
      )
      if (!record) throw new ApiError(404, 'NOT_FOUND', '找不到这条记录')
      record.dto.deleted = true
      return { ok: true as const }
    })
  }

  restoreSymptom(id: string): Promise<{ symptom: CustomSymptomDto }> {
    return this.invoke('restoreSymptom', [id], () => {
      const record = this.symptoms.find((item) => item.dto.id === id)
      if (!record) throw new ApiError(404, 'NOT_FOUND', '找不到这条记录')
      if (!record.dto.deleted) return { symptom: cloneSymptom(record.dto) }
      const duplicate = this.symptoms.find(
        (item) =>
          item.dto.id !== id &&
          !item.dto.deleted &&
          item.dto.name === record.dto.name,
      )
      if (duplicate) {
        throw new ApiError(
          409,
          'INVALID_INPUT',
          duplicateCustomSymptomMessage(record.dto.name),
        )
      }
      const activeCount = this.symptoms.filter(
        (item) => !item.dto.deleted,
      ).length
      if (activeCount >= CUSTOM_SYMPTOM_MAX_COUNT) {
        throw new ApiError(400, 'INVALID_INPUT', CUSTOM_SYMPTOM_LIMIT_MESSAGE)
      }
      record.dto.deleted = false
      return { symptom: cloneSymptom(record.dto) }
    })
  }
}
