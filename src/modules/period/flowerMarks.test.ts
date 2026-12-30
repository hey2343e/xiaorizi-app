import { describe, expect, it } from 'vitest'
import { recordedFlowerDates } from './flowerMarks'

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
