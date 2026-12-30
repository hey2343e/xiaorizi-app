// 习惯接口：列表、新建、改名、暂停/继续、排序、删除、撤销、打卡/取消、领卡。
// 只用 apiFetch，不在这里处理界面和重试。
import type {
  HabitCreateInput,
  HabitDto,
  HabitOrderInput,
  HabitPatchInput,
  MakeupCards,
} from '../../../shared/schemas/index.ts'
import { apiFetch } from '../../lib/api'

const HABITS_TIMEOUT_MS = 20000

export interface HabitsListResult {
  habits: HabitDto[]
  cards: MakeupCards
}

export interface HabitCheckinResult {
  date: string
  done: boolean
  cards: MakeupCards
  awarded?: boolean
}

export interface HabitsApi {
  list(): Promise<HabitsListResult>
  create(input: HabitCreateInput): Promise<{ habit: HabitDto }>
  update(id: string, input: HabitPatchInput): Promise<{ habit: HabitDto }>
  reorder(ids: HabitOrderInput['ids']): Promise<{ ok: true }>
  remove(id: string): Promise<{ ok: true }>
  restore(id: string): Promise<{ habit: HabitDto }>
  checkin(
    id: string,
    date: string,
    body: { done: boolean; today: string },
  ): Promise<HabitCheckinResult>
  claim(today: string): Promise<{ cards: MakeupCards }>
}

function jsonInit(body: unknown, method: string): RequestInit {
  return {
    method,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  }
}

function habitPath(id: string): string {
  return `/api/habits/${encodeURIComponent(id)}`
}

export const habitsApi: HabitsApi = {
  list: () =>
    apiFetch<HabitsListResult>('/api/habits', undefined, {
      timeoutMs: HABITS_TIMEOUT_MS,
    }),
  create: (input) =>
    apiFetch<{ habit: HabitDto }>('/api/habits', jsonInit(input, 'POST'), {
      timeoutMs: HABITS_TIMEOUT_MS,
    }),
  update: (id, input) =>
    apiFetch<{ habit: HabitDto }>(
      habitPath(id),
      jsonInit(input, 'PATCH'),
      { timeoutMs: HABITS_TIMEOUT_MS },
    ),
  reorder: (ids) =>
    apiFetch<{ ok: true }>(
      '/api/habits/order',
      jsonInit({ ids }, 'PUT'),
      { timeoutMs: HABITS_TIMEOUT_MS },
    ),
  remove: (id) =>
    apiFetch<{ ok: true }>(habitPath(id), { method: 'DELETE' }, {
      timeoutMs: HABITS_TIMEOUT_MS,
    }),
  restore: (id) =>
    apiFetch<{ habit: HabitDto }>(
      `${habitPath(id)}/restore`,
      { method: 'POST' },
      { timeoutMs: HABITS_TIMEOUT_MS },
    ),
  checkin: (id, date, body) =>
    apiFetch<HabitCheckinResult>(
      `${habitPath(id)}/checkins/${encodeURIComponent(date)}`,
      jsonInit(body, 'PUT'),
      { timeoutMs: HABITS_TIMEOUT_MS },
    ),
  claim: (today) =>
    apiFetch<{ cards: MakeupCards }>(
      '/api/habits/cards/claim',
      jsonInit({ today }, 'POST'),
      { timeoutMs: HABITS_TIMEOUT_MS },
    ),
}
