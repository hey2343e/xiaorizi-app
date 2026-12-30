import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  currentPlainFlowerCycles,
  recordedFlowerDates,
  refreshPlainFlowerCycles,
  setPlainFlowerCycles,
  subscribePlainFlowerCycles,
} from './flowerMarks'

const apiFetchMock = vi.hoisted(() => vi.fn())
vi.mock('../../lib/api', () => ({ apiFetch: apiFetchMock }))

afterEach(() => {
  apiFetchMock.mockReset()
  vi.restoreAllMocks()
})

describe('普通日历小花：只标已记录的经期', () => {
  it('已结束的经期头尾都算，预计的不算', () => {
    const cycles = [
      { id: 'a', startDate: '2026-12-05', endDate: '2026-12-07' },
      { id: 'b', startDate: '2026-12-03', endDate: '2026-12-04' },
    ]
    const dates = recordedFlowerDates(cycles, '2026-12-20')
    expect([...dates].sort()).toEqual([
      '2026-12-03',
      '2026-12-04',
      '2026-12-05',
      '2026-12-06',
      '2026-12-07',
    ])
    // 预计 12-30 开始，不放小花
    expect(dates.has('2026-12-30')).toBe(false)
  })

  it('还没走的最近一次最多标到第 10 天，不标未来', () => {
    const cycles = [{ id: 'a', startDate: '2026-12-01', endDate: null }]
    const dates = recordedFlowerDates(cycles, '2026-12-20')
    expect(dates.size).toBe(10)
    expect(dates.has('2026-12-10')).toBe(true)
    expect(dates.has('2026-12-11')).toBe(false)
    const early = recordedFlowerDates(cycles, '2026-12-05')
    expect(early.has('2026-12-05')).toBe(true)
    expect(early.has('2026-12-06')).toBe(false)
  })
})

describe('普通日历小花：5 分钟后再取，失败留旧，本机改动优先，换账号不串', () => {
  const oldCycle = { id: 'old', startDate: '2026-12-05', endDate: '2026-12-07' }
  const freshCycle = { id: 'new', startDate: '2026-12-10', endDate: '2026-12-12' }

  it('不到 5 分钟不取；超过 5 分钟再取一次并更新', async () => {
    let now = 1_000_000
    const nowSpy = vi.spyOn(Date, 'now').mockImplementation(() => now)
    try {
      setPlainFlowerCycles('flower-expire', [oldCycle])
      apiFetchMock.mockResolvedValueOnce({ cycles: [freshCycle] })
      expect(refreshPlainFlowerCycles('flower-expire')).toBeNull()
      expect(apiFetchMock).not.toHaveBeenCalled()

      now += 5 * 60 * 1000
      expect(refreshPlainFlowerCycles('flower-expire')).toBeNull()
      expect(apiFetchMock).not.toHaveBeenCalled()

      now += 1
      const listener = vi.fn()
      const off = subscribePlainFlowerCycles('flower-expire', listener)
      const pending = refreshPlainFlowerCycles('flower-expire')
      expect(pending).not.toBeNull()
      await pending
      expect(apiFetchMock).toHaveBeenCalledTimes(1)
      expect(currentPlainFlowerCycles('flower-expire')?.[0]?.id).toBe('new')
      expect(listener).toHaveBeenCalled()
      off()
      expect(refreshPlainFlowerCycles('flower-expire')).toBeNull()
    } finally {
      nowSpy.mockRestore()
    }
  })

  it('取失败留着旧的，也不更新时间，下次还会再取', async () => {
    let now = 2_000_000
    const nowSpy = vi.spyOn(Date, 'now').mockImplementation(() => now)
    try {
      setPlainFlowerCycles('flower-fail', [oldCycle])
      now += 5 * 60 * 1000 + 1
      apiFetchMock.mockRejectedValueOnce(new Error('断网'))
      await refreshPlainFlowerCycles('flower-fail')
      expect(currentPlainFlowerCycles('flower-fail')?.[0]?.id).toBe('old')

      apiFetchMock.mockResolvedValueOnce({ cycles: [freshCycle] })
      await refreshPlainFlowerCycles('flower-fail')
      expect(apiFetchMock).toHaveBeenCalledTimes(2)
      expect(currentPlainFlowerCycles('flower-fail')?.[0]?.id).toBe('new')
    } finally {
      nowSpy.mockRestore()
    }
  })

  it('取的途中本机改过周期，晚到的旧回应不能盖掉新的', async () => {
    let now = 3_000_000
    const nowSpy = vi.spyOn(Date, 'now').mockImplementation(() => now)
    try {
      setPlainFlowerCycles('flower-race', [oldCycle])
      now += 5 * 60 * 1000 + 1
      let resolveFetch: (value: { cycles: typeof freshCycle[] }) => void =
        () => undefined
      apiFetchMock.mockReturnValueOnce(
        new Promise<{ cycles: typeof freshCycle[] }>((resolve) => {
          resolveFetch = resolve
        }),
      )
      const pending = refreshPlainFlowerCycles('flower-race')
      expect(pending).not.toBeNull()
      const localCycle = {
        id: 'local',
        startDate: '2026-12-15',
        endDate: '2026-12-16',
      }
      setPlainFlowerCycles('flower-race', [localCycle])
      resolveFetch({ cycles: [freshCycle] })
      await pending
      expect(currentPlainFlowerCycles('flower-race')?.[0]?.id).toBe('local')
      expect(refreshPlainFlowerCycles('flower-race')).toBeNull()
    } finally {
      nowSpy.mockRestore()
    }
  })

  it('换账号各用各的，不串数据也不互相通知', async () => {
    setPlainFlowerCycles('flower-a', [oldCycle])
    const listenerA = vi.fn()
    const offA = subscribePlainFlowerCycles('flower-a', listenerA)
    apiFetchMock.mockResolvedValueOnce({ cycles: [freshCycle] })
    await refreshPlainFlowerCycles('flower-b')
    expect(currentPlainFlowerCycles('flower-a')?.[0]?.id).toBe('old')
    expect(currentPlainFlowerCycles('flower-b')?.[0]?.id).toBe('new')
    expect(listenerA).not.toHaveBeenCalled()
    offA()
  })
})
