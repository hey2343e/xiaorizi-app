// 月经记录接口：周期、自定义症状、每日记录。只用 apiFetch，不在请求里放用户标识。
import type {
  CustomSymptomDto,
  PeriodCycleDto,
  PeriodLogDto,
} from '../../../shared/schemas/index.ts'
import { apiFetch } from '../../lib/api'

const PERIOD_TIMEOUT_MS = 20000

export interface PeriodListResult {
  cycles: PeriodCycleDto[]
  symptoms: CustomSymptomDto[]
}

export interface PeriodLogsResult {
  logs: PeriodLogDto[]
}

export type PeriodLogPatchInput = {
  flow?: PeriodLogDto['flow']
  mood?: PeriodLogDto['mood']
  symptoms?: PeriodLogDto['symptoms'] | null
  discharge?: PeriodLogDto['discharge']
  intimacy?: PeriodLogDto['intimacy']
  protection?: PeriodLogDto['protection'] | null
  note?: PeriodLogDto['note']
  today: string
}

export interface PeriodCycleCreateInput {
  id: string
  startDate: string
  endDate?: string | null
  today: string
}

export interface PeriodCyclePatchInput {
  startDate?: string
  endDate?: string | null
  today: string
}

export interface PeriodApi {
  list(): Promise<PeriodListResult>
  listLogs(from: string, to: string): Promise<PeriodLogsResult>
  createCycle(input: PeriodCycleCreateInput): Promise<{ cycle: PeriodCycleDto }>
  updateCycle(
    id: string,
    input: PeriodCyclePatchInput,
  ): Promise<{ cycle: PeriodCycleDto }>
  deleteCycle(id: string): Promise<{ ok: true }>
  restoreCycle(id: string): Promise<{ cycle: PeriodCycleDto }>
  updateLog(date: string, input: PeriodLogPatchInput): Promise<{ log: PeriodLogDto }>
  createSymptom(input: {
    id: string
    name: string
  }): Promise<{ symptom: CustomSymptomDto }>
  deleteSymptom(id: string): Promise<{ ok: true }>
  restoreSymptom(id: string): Promise<{ symptom: CustomSymptomDto }>
}

function jsonInit(body: unknown, method: string): RequestInit {
  return {
    method,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  }
}

function cyclePath(id: string): string {
  return `/api/period/cycles/${encodeURIComponent(id)}`
}

function symptomPath(id: string): string {
  return `/api/period/symptoms/${encodeURIComponent(id)}`
}

export const periodApi: PeriodApi = {
  list: () =>
    apiFetch<PeriodListResult>('/api/period', undefined, {
      timeoutMs: PERIOD_TIMEOUT_MS,
    }),
  listLogs: (from, to) =>
    apiFetch<PeriodLogsResult>(
      `/api/period/logs?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`,
      undefined,
      { timeoutMs: PERIOD_TIMEOUT_MS },
    ),
  createCycle: (input) =>
    apiFetch<{ cycle: PeriodCycleDto }>(
      '/api/period/cycles',
      jsonInit(input, 'POST'),
      { timeoutMs: PERIOD_TIMEOUT_MS },
    ),
  updateCycle: (id, input) =>
    apiFetch<{ cycle: PeriodCycleDto }>(
      cyclePath(id),
      jsonInit(input, 'PATCH'),
      { timeoutMs: PERIOD_TIMEOUT_MS },
    ),
  deleteCycle: (id) =>
    apiFetch<{ ok: true }>(cyclePath(id), { method: 'DELETE' }, {
      timeoutMs: PERIOD_TIMEOUT_MS,
    }),
  restoreCycle: (id) =>
    apiFetch<{ cycle: PeriodCycleDto }>(
      `${cyclePath(id)}/restore`,
      { method: 'POST' },
      { timeoutMs: PERIOD_TIMEOUT_MS },
    ),
  updateLog: (date, input) =>
    apiFetch<{ log: PeriodLogDto }>(
      `/api/period/logs/${encodeURIComponent(date)}`,
      // 关页面或切后台时也要把请求送出去（和偏好一样用保活请求）。
      { ...jsonInit(input, 'PATCH'), keepalive: true },
      { timeoutMs: PERIOD_TIMEOUT_MS },
    ),
  createSymptom: (input) =>
    apiFetch<{ symptom: CustomSymptomDto }>(
      '/api/period/symptoms',
      jsonInit(input, 'POST'),
      { timeoutMs: PERIOD_TIMEOUT_MS },
    ),
  deleteSymptom: (id) =>
    apiFetch<{ ok: true }>(symptomPath(id), { method: 'DELETE' }, {
      timeoutMs: PERIOD_TIMEOUT_MS,
    }),
  restoreSymptom: (id) =>
    apiFetch<{ symptom: CustomSymptomDto }>(
      `${symptomPath(id)}/restore`,
      { method: 'POST' },
      { timeoutMs: PERIOD_TIMEOUT_MS },
    ),
}
