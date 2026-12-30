// 普通月历上的经期小花：只取周期那一份数据，不取每日记录。
import { useEffect, useMemo, useState } from 'react'
import { addDays } from '../../../shared/logic/dateTime.ts'
import { periodDayKinds } from '../../../shared/logic/period.ts'
import type { PeriodCycleDto } from '../../../shared/schemas/index.ts'
import { apiFetch } from '../../lib/api'

const EMPTY: readonly PeriodCycleDto[] = []
const TIMEOUT_MS = 20000

interface CacheEntry {
  cycles: readonly PeriodCycleDto[] | null
  pending: Promise<readonly PeriodCycleDto[]> | null
  listeners: Set<() => void>
}

const cache = new Map<string, CacheEntry>()

function entryFor(username: string): CacheEntry {
  let entry = cache.get(username)
  if (!entry) {
    entry = { cycles: null, pending: null, listeners: new Set() }
    cache.set(username, entry)
  }
  return entry
}

function notify(entry: CacheEntry): void {
  for (const listener of [...entry.listeners]) listener()
}

function load(username: string): void {
  const entry = entryFor(username)
  if (entry.pending) return
  entry.pending = apiFetch<{ cycles: PeriodCycleDto[] }>(
    '/api/period',
    undefined,
    { timeoutMs: TIMEOUT_MS, handleUnauthorized: false },
  )
    .then((result) => {
      entry.cycles = result.cycles
      notify(entry)
      return result.cycles
    })
    .catch(() => [] as readonly PeriodCycleDto[])
    .finally(() => {
      entry.pending = null
    })
}

/** 花期页面里改过周期后回到普通月历：直接拿那份已经取到的周期，不重新请求。 */
export function setPlainFlowerCycles(
  username: string,
  cycles: readonly PeriodCycleDto[],
): void {
  const entry = entryFor(username)
  entry.cycles = cycles.map((cycle) => ({
    id: cycle.id,
    startDate: cycle.startDate,
    endDate: cycle.endDate,
  }))
  notify(entry)
}

/** 从周期记录里算出要放小花的日子：只算已记录的经期，不算预计。 */
export function recordedFlowerDates(
  cycles: readonly PeriodCycleDto[],
  today: string,
): ReadonlySet<string> {
  const candidates = new Set<string>()
  for (const cycle of cycles) {
    if (cycle.startDate > today) continue
    const last =
      cycle.endDate !== null
        ? cycle.endDate > today
          ? today
          : cycle.endDate
        : (() => {
            const cap = addDays(cycle.startDate, 9)
            return cap > today ? today : cap
          })()
    let cursor = cycle.startDate
    let guard = 0
    while (cursor <= last && guard < 4000) {
      candidates.add(cursor)
      cursor = addDays(cursor, 1)
      guard += 1
    }
  }
  if (candidates.size === 0) return new Set()
  const dates = [...candidates]
  const kinds = periodDayKinds(cycles, today, dates)
  const result = new Set<string>()
  dates.forEach((date, index) => {
    if (kinds[index] === 'recorded') result.add(date)
  })
  return result
}

/**
 * 普通月历的小花数据。enabled 为假时一次都不请求；同一个人同一时刻只发一次请求。
 */
export function usePlainFlowerDates(
  enabled: boolean,
  username: string | null,
  today: string,
): ReadonlySet<string> {
  const [cycles, setCycles] = useState<readonly PeriodCycleDto[]>(EMPTY)

  useEffect(() => {
    if (!enabled || username === null || username === '') {
      setCycles(EMPTY)
      return
    }
    const entry = entryFor(username)
    const update = (): void => setCycles(entry.cycles ?? EMPTY)
    entry.listeners.add(update)
    update()
    if (entry.cycles === null) load(username)
    return () => {
      entry.listeners.delete(update)
    }
  }, [enabled, username])

  return useMemo(
    () => (enabled ? recordedFlowerDates(cycles, today) : new Set<string>()),
    [enabled, cycles, today],
  )
}
