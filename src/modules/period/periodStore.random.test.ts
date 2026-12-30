// 随机对比：固定种子，反复比较页面上显示的月经记录和假服务器里的真实状态。
// 覆盖：改每日记录、加改删周期、撤销、加删症状、断网、晚到的旧回答、报错。
import { describe, expect, it } from 'vitest'
import { ApiError, NetworkError } from '../../lib/api'
import type { PeriodLogDto } from '../../../shared/schemas/index.ts'
import type { DayLog } from './logTypes'
import { createPeriodStore } from './periodStore'
import { MemoryPeriodApi } from './periodTestApi'

const START_TODAY = '2026-12-16'
const GROUPS = 300
const BASE_SEED = 20261216

function mulberry32(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let value = Math.imul(state ^ (state >>> 15), 1 | state)
    value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296
  }
}

function pick<T>(rng: () => number, items: readonly T[]): T {
  return items[Math.floor(rng() * items.length)]!
}

function randomInt(rng: () => number, min: number, max: number): number {
  return min + Math.floor(rng() * (max - min + 1))
}

function addDaysText(date: string, days: number): string {
  const [year, month, day] = date.split('-').map(Number)
  const utc = Date.UTC(year!, month! - 1, day! + days)
  const next = new Date(utc)
  const mm = String(next.getUTCMonth() + 1).padStart(2, '0')
  const dd = String(next.getUTCDate()).padStart(2, '0')
  return `${next.getUTCFullYear()}-${mm}-${dd}`
}

const CYCLE_DATES = [
  '2026-09-10',
  '2026-10-01',
  '2026-10-20',
  '2026-11-01',
  '2026-11-15',
  '2026-11-29',
  '2026-12-01',
  '2026-12-08',
  '2026-12-14',
  '2026-12-16',
]
const LOG_DATES = Array.from({ length: 16 }, (_, index) =>
  `2026-12-${String(index + 1).padStart(2, '0')}`,
)
const FLOWS = [null, 'none', 'light', 'medium', 'heavy'] as const
const MOODS = [
  null,
  'happy',
  'calm',
  'sensitive',
  'low',
  'anxious',
  'annoyed',
  'angry',
] as const
const DISCHARGES = [null, 'none', 'sticky', 'milky', 'stretchy', 'other'] as const
const INTIMACIES = [null, 'none', 'had'] as const
const PROTECTIONS = [[], ['none'], ['condom'], ['condom', 'pill']] as const
const SYMPTOM_SETS = [
  [],
  ['cramps'],
  ['cramps', 'headache'],
  ['backache', 'fatigue'],
] as const
const NOTES = [null, '记一句', '又记一句'] as const
const SYMPTOM_NAMES = ['腰疼', '头疼', '新症状一', '新症状二'] as const

function emptyLog(): DayLog {
  return {
    flow: null,
    mood: null,
    symptoms: [],
    discharge: null,
    intimacy: null,
    protection: [],
    note: null,
  }
}

function isEmpty(log: DayLog): boolean {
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

function normalizeLogs(logs: Readonly<Record<string, DayLog>>): unknown {
  const entries = Object.entries(logs)
    .filter(([, log]) => !isEmpty(log))
    .map(([date, log]) => [
      date,
      {
        flow: log.flow,
        mood: log.mood,
        symptoms: [...log.symptoms].sort(),
        discharge: log.discharge,
        intimacy: log.intimacy,
        protection: [...log.protection].sort(),
        note: log.note,
      },
    ])
    .sort(([left], [right]) => String(left).localeCompare(String(right)))
  return entries
}

function normalizeServerLogs(api: MemoryPeriodApi): unknown {
  return [...api.logs.entries()]
    .map(([date, log]) => [
      date,
      {
        flow: log.flow,
        mood: log.mood,
        symptoms: [...log.symptoms].sort(),
        discharge: log.discharge,
        intimacy: log.intimacy,
        protection: [...log.protection].sort(),
        note: log.note,
      },
    ])
    .sort(([left], [right]) => String(left).localeCompare(String(right)))
}

function compare(store: ReturnType<typeof createPeriodStore>, api: MemoryPeriodApi): void {
  const snapshot = store.getSnapshot()
  const cycles = snapshot.cycles
    .map((cycle) => ({
      id: cycle.id,
      startDate: cycle.startDate,
      endDate: cycle.endDate,
    }))
    .sort((left, right) => left.id.localeCompare(right.id))
  const serverCycles = api
    .activeCycles()
    .map((cycle) => ({
      id: cycle.id,
      startDate: cycle.startDate,
      endDate: cycle.endDate,
    }))
    .sort((left, right) => left.id.localeCompare(right.id))
  expect(cycles).toEqual(serverCycles)

  const symptoms = snapshot.symptoms
    .map((item) => ({ ...item, deleted: item.deleted === true }))
    .sort((left, right) => left.id.localeCompare(right.id))
  const serverSymptoms = api
    .activeSymptoms()
    .map((item) => ({ ...item, deleted: item.deleted === true }))
    .sort((left, right) => left.id.localeCompare(right.id))
  expect(symptoms).toEqual(serverSymptoms)

  expect(normalizeLogs(snapshot.logs)).toEqual(normalizeServerLogs(api))
}

describe('随机对比：300 组操作以后页面和服务器一样', () => {
  it('改、加、删、撤销、断网、晚到、报错', async () => {
    const rng = mulberry32(BASE_SEED)
    const api = new MemoryPeriodApi()
    api.seed([
      { id: 'seed-1', startDate: '2026-11-01', endDate: '2026-11-05' },
      { id: 'seed-2', startDate: '2026-11-29', endDate: null },
    ])
    api.seedSymptoms([{ id: 's1', name: '腰疼', deleted: false }])
    const seedLog: PeriodLogDto = {
      date: '2026-12-02',
      ...emptyLog(),
      flow: 'medium',
      symptoms: ['cramps'],
    }
    api.seedLogs([seedLog])
    let idSeq = 0
    const store = createPeriodStore({
      api,
      initialToday: START_TODAY,
      newId: () => `rand-${++idSeq}`,
    })
    store.setAuth('alice')
    store.ensureLoaded()
    await store.whenIdle()
    api.delayFor = () => randomInt(rng, 0, 4)
    api.errorFor = () => {
      const roll = rng()
      if (roll < 0.07) return new NetworkError()
      if (roll < 0.12) return new ApiError(500, 'INTERNAL', '服务器开小差了')
      if (roll < 0.15) return new ApiError(409, 'INVALID_INPUT', '和另一次记录的日子重叠了')
      return null
    }

    const runOp = (): string => {
      const snapshot = store.getSnapshot()
      const choice = randomInt(rng, 1, 10)
      if (choice <= 4) {
        const date = pick(rng, LOG_DATES)
        const field = randomInt(rng, 1, 7)
        if (field === 1) {
          const flow = pick(rng, FLOWS)
          void store.updateLog(date, { flow })
          return `flow ${date} ${String(flow)}`
        }
        if (field === 2) {
          const mood = pick(rng, MOODS)
          void store.updateLog(date, { mood })
          return `mood ${date} ${String(mood)}`
        }
        if (field === 3) {
          const symptoms = pick(rng, SYMPTOM_SETS)
          void store.updateLog(date, { symptoms: [...symptoms] })
          return `symptoms ${date} ${symptoms.join(',')}`
        }
        if (field === 4) {
          const discharge = pick(rng, DISCHARGES)
          void store.updateLog(date, { discharge })
          return `discharge ${date} ${String(discharge)}`
        }
        if (field === 5) {
          const intimacy = pick(rng, INTIMACIES)
          void store.updateLog(date, { intimacy })
          return `intimacy ${date} ${String(intimacy)}`
        }
        if (field === 6) {
          const protection = pick(rng, PROTECTIONS)
          void store.updateLog(date, { protection: [...protection] })
          return `protection ${date} ${protection.join(',')}`
        }
        const note = pick(rng, NOTES)
        void store.updateLog(date, { note })
        return `note ${date} ${String(note)}`
      }
      if (choice === 5) {
        const startDate = pick(rng, CYCLE_DATES)
        const endDate =
          rng() < 0.3 ? null : addDaysText(startDate, randomInt(rng, 0, 6))
        void store.createCycle({ startDate, endDate })
        return `create ${startDate} ${String(endDate)}`
      }
      if (choice === 6) {
        const cycle = pick(rng, snapshot.cycles.length > 0 ? snapshot.cycles : [])
        if (!cycle) return 'no cycle to update'
        if (rng() < 0.5) {
          const endDate =
            rng() < 0.35 ? null : addDaysText(cycle.startDate, randomInt(rng, 0, 7))
          void store.endCycle(cycle.id, endDate ?? addDaysText(cycle.startDate, 3))
          return `end ${cycle.id}`
        }
        const startDate = pick(rng, CYCLE_DATES)
        const endDate = rng() < 0.4 ? null : addDaysText(startDate, 3)
        void store.updateCycle(cycle.id, { startDate, endDate })
        return `update ${cycle.id} ${startDate} ${String(endDate)}`
      }
      if (choice === 7) {
        const cycle = pick(rng, snapshot.cycles.length > 0 ? snapshot.cycles : [])
        if (!cycle) return 'no cycle to delete'
        void store.deleteCycle(cycle.id)
        return `delete ${cycle.id}`
      }
      if (choice === 8) {
        if (snapshot.toast?.kind === 'undo' && rng() < 0.75) {
          store.toastAction()
          return 'undo'
        }
        if (rng() < 0.5) {
          store.dismissToast()
          return 'dismiss'
        }
        void store.refresh()
        return 'refresh'
      }
      if (choice === 9) {
        if (rng() < 0.4) {
          const name = pick(rng, SYMPTOM_NAMES)
          const date = rng() < 0.7 ? pick(rng, LOG_DATES) : undefined
          store.addSymptom(name, date)
          return `addSymptom ${name} ${String(date)}`
        }
        const removed = snapshot.symptoms.filter((item) => !item.deleted)
        const target = pick(rng, removed.length > 0 ? removed : [])
        if (!target) return 'no symptom to remove'
        store.removeSymptom(target.id)
        return `removeSymptom ${target.id}`
      }
      if (rng() < 0.5) {
        store.setOnline(false)
        return 'offline'
      }
      store.setOnline(true)
      return 'online'
    }

    for (let group = 0; group < GROUPS; group += 1) {
      const ops: string[] = []
      const count = randomInt(rng, 3, 8)
      for (let index = 0; index < count; index += 1) {
        ops.push(runOp())
        // 偶尔在同组里让刷新后马上又改、又断网，制造晚到的回答
        if (rng() < 0.15) await Promise.resolve()
      }
      if (rng() < 0.5) store.setOnline(true)
      await store.whenIdle()
      if (store.getSnapshot().online === false) {
        store.setOnline(true)
        await store.whenIdle()
      }
      try {
        compare(store, api)
      } catch (error) {
        throw new Error(
          `第 ${group + 1} 组不一致：${ops.join('；')}\n${String(error)}`,
          { cause: error },
        )
      }
    }
  })
})
