// 普通月历上的经期小花：只取周期那一份数据，不取每日记录。
import { useEffect, useMemo, useState } from 'react'
import { addDays } from '../../../shared/logic/dateTime.ts'
import { periodDayKinds } from '../../../shared/logic/period.ts'
import type { PeriodCycleDto } from '../../../shared/schemas/index.ts'
import { apiFetch } from '../../lib/api'

const EMPTY: readonly PeriodCycleDto[] = []
const TIMEOUT_MS = 20000
const MAX_AGE_MS = 5 * 60 * 1000

interface CacheEntry {
  cycles: readonly PeriodCycleDto[] | null
  /** 最近一次真正取到的时间；失败不更新，留着旧的等下次再取。 */
  fetchedAt: number
  pending: Promise<readonly PeriodCycleDto[]> | null
  /** 本机改过周期就加一，之前发出去的回答不能再盖掉它。 */
  version: number
  listeners: Set<() => void>
}

const cache = new Map<string, CacheEntry>()

function entryFor(username: string): CacheEntry {
  let entry = cache.get(username)
  if (!entry) {
    entry = {
      cycles: null,
      fetchedAt: 0,
      pending: null,
      version: 0,
      listeners: new Set(),
    }
    cache.set(username, entry)
  }
  return entry
}

function notify(entry: CacheEntry): void {
  for (const listener of [...entry.listeners]) listener()
}

function load(entry: CacheEntry): Promise<readonly PeriodCycleDto[]> {
  const version = entry.version
  const pending = apiFetch<{ cycles: PeriodCycleDto[] }>(
    '/api/period',
    undefined,
    { timeoutMs: TIMEOUT_MS, handleUnauthorized: false },
  )
    .then((result) => {
      if (entry.version !== version) return entry.cycles ?? []
      entry.cycles = result.cycles
      entry.fetchedAt = Date.now()
      notify(entry)
      return result.cycles
    })
    // 取失败留着旧的，也不改时间；下次回到前台或再进日历还会再试。
    .catch(() => entry.cycles ?? ([] as readonly PeriodCycleDto[]))
  entry.pending = pending
  void pending.finally(() => {
    if (entry.pending === pending) entry.pending = null
  })
  return pending
}

/**
 * 离上次取到超过 5 分钟才悄悄再取一次；没取过就马上取。
 * 已经取过且还新鲜、或正在取时什么都不做。
 */
export function refreshPlainFlowerCycles(
  username: string,
  now: number = Date.now(),
): Promise<readonly PeriodCycleDto[]> | null {
  if (username === '') return null
  const entry = entryFor(username)
  if (entry.pending) return entry.pending
  if (entry.cycles !== null && now - entry.fetchedAt <= MAX_AGE_MS) return null
  return load(entry)
}

/** 当前缓存着的周期；还没取到过时返回 null。 */
export function currentPlainFlowerCycles(
  username: string,
): readonly PeriodCycleDto[] | null {
  return cache.get(username)?.cycles ?? null
}

/** 订阅某个账号的小花数据变化；换账号互不影响。 */
export function subscribePlainFlowerCycles(
  username: string,
  listener: () => void,
): () => void {
  const entry = entryFor(username)
  entry.listeners.add(listener)
  return () => {
    entry.listeners.delete(listener)
  }
}

/** 花期页面里改过周期后回到普通月历：直接拿那份已经取到的周期，不重新请求。 */
export function setPlainFlowerCycles(
  username: string,
  cycles: readonly PeriodCycleDto[],
): void {
  const entry = entryFor(username)
  entry.version += 1
  entry.cycles = cycles.map((cycle) => ({
    id: cycle.id,
    startDate: cycle.startDate,
    endDate: cycle.endDate,
  }))
  entry.fetchedAt = Date.now()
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
  // 连账号一起记：换账号后的第一帧还没进 effect，也不能画出上一个人的小花。
  const [cached, setCached] = useState<{
    username: string
    cycles: readonly PeriodCycleDto[]
  }>({ username: '', cycles: EMPTY })

  useEffect(() => {
    if (!enabled || username === null || username === '') {
      setCached({ username: username ?? '', cycles: EMPTY })
      return
    }
    const update = (): void =>
      setCached({
        username,
        cycles: currentPlainFlowerCycles(username) ?? EMPTY,
      })
    const unsubscribe = subscribePlainFlowerCycles(username, update)
    update()
    void refreshPlainFlowerCycles(username)
    const onVisible = (): void => {
      if (document.visibilityState === 'visible') {
        void refreshPlainFlowerCycles(username)
      }
    }
    const onPageShow = (): void => {
      void refreshPlainFlowerCycles(username)
    }
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('pageshow', onPageShow)
    return () => {
      unsubscribe()
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('pageshow', onPageShow)
    }
  }, [enabled, username])

  const cycles =
    enabled && username !== null && cached.username === username
      ? cached.cycles
      : EMPTY

  return useMemo(
    () =>
      enabled && username !== null
        ? recordedFlowerDates(cycles, today)
        : new Set<string>(),
    [enabled, username, cycles, today],
  )
}
