import { describe, expect, it } from 'vitest'
import { addDays, isValidDateString } from './dateTime'
import {
  periodDayKind,
  periodDayKinds,
  periodStats,
  periodStatus,
  predictPeriod,
} from './period'
import type { PeriodCycle, PeriodDayKind } from './period'

function makeCycles(starts: readonly string[]): PeriodCycle[] {
  return starts.map((startDate) => ({ startDate, endDate: null }))
}

describe('docs/07 第 1 节 P1–P7 标准答案', () => {
  it('P1 只有一次开始记录：按默认 28 天预测，不显示易孕期', () => {
    const cycles = [{ startDate: '2026-05-10', endDate: null }]
    const today = '2026-05-20'

    const stats = periodStats(cycles, today)
    expect(stats.cycleLengths).toEqual([])
    expect(stats.averageCycle).toBeNull()
    expect(stats.periodLengths).toEqual([])
    expect(stats.averagePeriod).toBeNull()

    expect(predictPeriod(cycles, today)).toEqual({
      nextStart: '2026-06-07',
      usingDefault: true,
      nextEnd: null,
      fertile: null,
    })
  })

  it('P2 两个完整周期：平均 29 天，预测 2026-05-26，不显示易孕期', () => {
    const cycles = ['2026-03-01', '2026-03-29', '2026-04-27'].map(
      (startDate) => ({ startDate, endDate: null }),
    )
    const today = '2026-05-01'

    const stats = periodStats(cycles, today)
    expect(stats.cycleLengths).toEqual([28, 29])
    expect(stats.averageCycle).toBe(29)

    const prediction = predictPeriod(cycles, today)
    expect(prediction?.nextStart).toBe('2026-05-26')
    expect(prediction?.usingDefault).toBe(false)
    expect(prediction?.fertile).toBeNull()
  })

  it('P3 三个完整周期：预测 2026-04-27，排卵日 2026-04-13，易孕期 2026-04-08 至 2026-04-14，规律', () => {
    const cycles = ['2026-01-05', '2026-02-02', '2026-03-02', '2026-03-30'].map(
      (startDate) => ({ startDate, endDate: null }),
    )
    const today = '2026-04-01'

    const stats = periodStats(cycles, today)
    expect(stats.cycleLengths).toEqual([28, 28, 28])
    expect(stats.averageCycle).toBe(28)
    expect(stats.irregular).toBe(false)

    expect(predictPeriod(cycles, today)).toEqual({
      nextStart: '2026-04-27',
      usingDefault: false,
      nextEnd: null,
      fertile: {
        ovulation: '2026-04-13',
        from: '2026-04-08',
        to: '2026-04-14',
      },
    })
  })

  it('P4 周期相差 11 天：周期不规律', () => {
    const cycles = ['2026-01-01', '2026-01-25', '2026-03-01'].map(
      (startDate) => ({ startDate, endDate: null }),
    )
    const today = '2026-03-05'

    const stats = periodStats(cycles, today)
    expect(stats.cycleLengths).toEqual([24, 35])
    expect(stats.shortest).toBe(24)
    expect(stats.longest).toBe(35)
    expect(stats.irregular).toBe(true)
  })

  it('P5 未结束且今天是第 2 天：经期第 2 天', () => {
    const cycles = [{ startDate: '2026-12-14', endDate: null }]
    expect(periodStatus(cycles, '2026-12-15')).toEqual({
      kind: 'during',
      day: 2,
      expectedEnd: null,
      askEnded: false,
    })
  })

  it('P6 已结束的记录：预测下次 2026-12-27，距下次 12 天', () => {
    const cycles = [{ startDate: '2026-11-29', endDate: '2026-12-03' }]
    const today = '2026-12-15'

    expect(predictPeriod(cycles, today)?.nextStart).toBe('2026-12-27')
    expect(periodStatus(cycles, today)).toEqual({
      kind: 'before',
      days: 12,
      nextStart: '2026-12-27',
    })
  })

  it('P7 未结束第 12 天：提示确认是否已结束', () => {
    const cycles = [{ startDate: '2026-12-01', endDate: null }]
    expect(periodStatus(cycles, '2026-12-12')).toEqual({
      kind: 'during',
      day: 12,
      expectedEnd: null,
      askEnded: true,
    })
  })
})

describe('边界情况', () => {
  it('边界：平均正好 .5 时 .5 进位', () => {
    // P2 的周期是 28 和 29，平均 28.5 → 29。
    const p2 = makeCycles(['2026-03-01', '2026-03-29', '2026-04-27'])
    expect(periodStats(p2, '2026-05-01').averageCycle).toBe(29)

    // 经期长度 4 和 5，平均 4.5 → 5。
    const periodCycles: PeriodCycle[] = [
      {
        startDate: '2026-01-05',
        endDate: addDays('2026-01-05', 3),
      },
      {
        startDate: '2026-02-02',
        endDate: addDays('2026-02-02', 4),
      },
    ]
    const stats = periodStats(periodCycles, '2026-02-10')
    expect(stats.periodLengths).toEqual([4, 5])
    expect(stats.averagePeriod).toBe(5)
  })

  it('边界：最长与最短相差 7 不算不规律，相差 8 算不规律', () => {
    const first = addDays('2026-01-01', 28)
    const starts7 = ['2026-01-01', first, addDays(first, 35)]
    const stats7 = periodStats(
      makeCycles(starts7),
      addDays(starts7[2], 1),
    )
    expect(stats7.cycleLengths).toEqual([28, 35])
    expect(stats7.shortest).toBe(28)
    expect(stats7.longest).toBe(35)
    expect(stats7.irregular).toBe(false)

    const starts8 = ['2026-01-01', first, addDays(first, 36)]
    const stats8 = periodStats(
      makeCycles(starts8),
      addDays(starts8[2], 1),
    )
    expect(stats8.cycleLengths).toEqual([28, 36])
    expect(stats8.shortest).toBe(28)
    expect(stats8.longest).toBe(36)
    expect(stats8.irregular).toBe(true)
  })

  it('边界：经期第 10 天不提示，第 11 天才提示', () => {
    const cycles = [{ startDate: '2026-12-01', endDate: null }]
    expect(periodStatus(cycles, addDays('2026-12-01', 9))).toEqual({
      kind: 'during',
      day: 10,
      expectedEnd: null,
      askEnded: false,
    })
    expect(periodStatus(cycles, addDays('2026-12-01', 10))).toEqual({
      kind: 'during',
      day: 11,
      expectedEnd: null,
      askEnded: true,
    })
  })

  it('边界：第 2 个完整周期不给易孕期，第 3 个完整周期才给', () => {
    const p3 = ['2026-01-05', '2026-02-02', '2026-03-02', '2026-03-30']
    const withTwo = predictPeriod(makeCycles(p3.slice(0, 3)), '2026-04-01')
    expect(withTwo?.fertile).toBeNull()

    const withThree = predictPeriod(makeCycles(p3), '2026-04-01')
    expect(withThree?.fertile).toEqual({
      ovulation: '2026-04-13',
      from: '2026-04-08',
      to: '2026-04-14',
    })
  })

  it('边界：7 个以上完整周期只取最近 6 个', () => {
    const gaps = [20, 45, 28, 28, 28, 28, 28, 28]
    const lengths = [2, 2, 5, 6, 7, 8, 9, 10]
    const starts: string[] = []
    let cursor = '2026-01-01'
    for (const gap of gaps) {
      starts.push(cursor)
      cursor = addDays(cursor, gap)
    }
    starts.push(cursor)
    const cycles: PeriodCycle[] = starts.map((startDate, index) => ({
      startDate,
      endDate:
        index < lengths.length
          ? addDays(startDate, lengths[index] - 1)
          : null,
    }))
    const today = addDays(starts[starts.length - 1], 1)
    const stats = periodStats(cycles, today)

    expect(stats.cycleLengths).toEqual(gaps)
    expect(stats.averageCycle).toBe(28)
    expect(stats.periodLengths).toEqual(lengths)
    expect(stats.averagePeriod).toBe(8)
    expect(stats.shortest).toBe(28)
    expect(stats.longest).toBe(28)
    expect(stats.irregular).toBe(false)
  })

  it('边界：跨年和闰年 2 月', () => {
    const crossYearStart = addDays('2026-01-01', -3)
    const crossYearStarts = [
      crossYearStart,
      addDays(crossYearStart, 28),
      addDays(crossYearStart, 56),
    ]
    expect(
      periodStats(
        makeCycles(crossYearStarts),
        addDays(crossYearStarts[2], 1),
      ).cycleLengths,
    ).toEqual([28, 28])

    const leapDay = '2024-02-29'
    const leapStarts = [
      addDays(leapDay, -28),
      leapDay,
      addDays(leapDay, 28),
    ]
    expect(
      periodStats(makeCycles(leapStarts), '2026-12-15').cycleLengths,
    ).toEqual([28, 28])
    expect(
      periodStats(
        [
          {
            startDate: addDays(leapDay, -2),
            endDate: addDays(leapDay, 2),
          },
        ],
        '2026-12-15',
      ).periodLengths,
    ).toEqual([5])

    const nonLeapAnchor = '2025-02-28'
    const nonLeapStarts = [
      addDays(nonLeapAnchor, -27),
      addDays(nonLeapAnchor, 1),
    ]
    expect(
      periodStats(makeCycles(nonLeapStarts), '2026-12-15').cycleLengths,
    ).toEqual([28])
    expect(
      periodStats(
        [
          {
            startDate: addDays(nonLeapAnchor, -1),
            endDate: addDays(nonLeapAnchor, 2),
          },
        ],
        '2026-12-15',
      ).periodLengths,
    ).toEqual([4])
  })

  it('边界：输入乱序时结果一致', () => {
    const p3 = ['2026-01-05', '2026-02-02', '2026-03-02', '2026-03-30']
    const ordered = makeCycles(p3)
    const shuffled = makeCycles([p3[2], p3[0], p3[3], p3[1]])
    const today = '2026-04-01'
    const dates = [
      '2026-03-29',
      '2026-03-30',
      '2026-04-01',
      '2026-04-08',
      '2026-04-13',
      '2026-04-27',
    ]
    expect(periodStats(shuffled, today)).toEqual(
      periodStats(ordered, today),
    )
    expect(predictPeriod(shuffled, today)).toEqual(
      predictPeriod(ordered, today),
    )
    expect(periodStatus(shuffled, today)).toEqual(
      periodStatus(ordered, today),
    )
    expect(periodDayKinds(shuffled, today, dates)).toEqual(
      periodDayKinds(ordered, today, dates),
    )
  })

  it('边界：同一天开始只算一条，有结束日期的优先，结果与顺序无关', () => {
    const ended: PeriodCycle = {
      startDate: '2026-01-05',
      endDate: addDays('2026-01-05', 3),
    }
    const pending: PeriodCycle = { startDate: '2026-01-05', endDate: null }
    const later: PeriodCycle = { startDate: '2026-02-02', endDate: null }
    const today = '2026-02-05'

    for (const cycles of [
      [pending, ended, later],
      [later, ended, pending],
    ]) {
      const stats = periodStats(cycles, today)
      expect(stats.cycleLengths).toEqual([28])
      expect(stats.periodLengths).toEqual([4])
      expect(stats.averagePeriod).toBe(4)
    }

    const bothEndedA: PeriodCycle[] = [
      {
        startDate: '2026-01-05',
        endDate: addDays('2026-01-05', 2),
      },
      {
        startDate: '2026-01-05',
        endDate: addDays('2026-01-05', 3),
      },
    ]
    const bothEndedB = [...bothEndedA].reverse()
    expect(periodStats(bothEndedA, today)).toEqual(
      periodStats(bothEndedB, today),
    )
    expect(periodStats(bothEndedA, today).periodLengths).toEqual([4])
  })

  it('边界：今天在最早一次开始之前等于没有记录', () => {
    const cycles = [{ startDate: '2026-05-10', endDate: null }]
    const today = addDays('2026-05-10', -1)
    expect(periodStats(cycles, today)).toEqual({
      cycleLengths: [],
      averageCycle: null,
      periodLengths: [],
      averagePeriod: null,
      shortest: null,
      longest: null,
      irregular: false,
    })
    expect(predictPeriod(cycles, today)).toBeNull()
    expect(periodStatus(cycles, today)).toEqual({ kind: 'none' })
    expect(periodDayKinds(cycles, today, ['2026-05-10', '2026-05-11'])).toEqual([
      null,
      null,
    ])
  })

  it('边界：不合法的记录整条忽略，不抛错', () => {
    const cycles: PeriodCycle[] = [
      { startDate: '2026-02-30', endDate: null },
      { startDate: 'not-a-date', endDate: null },
      { startDate: '2026-01-05', endDate: '2026-01-04' },
      { startDate: '2026-01-05', endDate: '2026-02-30' },
      { startDate: addDays('2026-12-15', 1), endDate: null },
      { startDate: '2026-01-05', endDate: null },
    ]
    const today = '2026-12-15'
    const stats = periodStats(cycles, today)
    expect(stats.cycleLengths).toEqual([])
    expect(stats.periodLengths).toEqual([])
    expect(predictPeriod(cycles, today)?.nextStart).toBe('2026-02-02')
    expect(periodStatus(cycles, today)).toMatchObject({ kind: 'during' })
  })

  it('边界：最近一次已结束但今天仍在日期里，状态为经期且不提示确认', () => {
    const cycles = [{ startDate: '2026-11-29', endDate: '2026-12-03' }]
    expect(periodStatus(cycles, '2026-12-02')).toEqual({
      kind: 'during',
      day: 4,
      expectedEnd: '2026-12-03',
      askEnded: false,
    })
    expect(periodStatus(cycles, '2026-12-03')).toEqual({
      kind: 'during',
      day: 5,
      expectedEnd: '2026-12-03',
      askEnded: false,
    })

    const longEnded: PeriodCycle[] = [
      {
        startDate: '2026-11-29',
        endDate: addDays('2026-11-29', 21),
      },
    ]
    expect(
      periodStatus(longEnded, addDays('2026-11-29', 15)),
    ).toEqual({
      kind: 'during',
      day: 16,
      expectedEnd: addDays('2026-11-29', 21),
      askEnded: false,
    })
  })

  it('边界：预测当天状态为 before 0 天，过期后为 late，预测标记不后移', () => {
    const cycles = [{ startDate: '2026-11-29', endDate: '2026-12-03' }]
    expect(predictPeriod(cycles, '2026-12-27')).toMatchObject({
      nextStart: '2026-12-27',
      usingDefault: true,
      nextEnd: addDays('2026-12-27', 4),
    })
    expect(periodStatus(cycles, '2026-12-27')).toEqual({
      kind: 'before',
      days: 0,
      nextStart: '2026-12-27',
    })

    const lateToday = addDays('2026-12-27', 3)
    expect(periodStatus(cycles, lateToday)).toEqual({
      kind: 'late',
      days: 3,
      nextStart: '2026-12-27',
    })
    const dates = [
      addDays('2026-12-27', -1),
      '2026-12-27',
      addDays('2026-12-27', 4),
      addDays('2026-12-27', 5),
    ]
    expect(periodDayKinds(cycles, lateToday, dates)).toEqual([
      null,
      'predicted',
      'predicted',
      null,
    ])
  })

  it('不修改传入的数组和对象，并保持输入原顺序', () => {
    const raw: PeriodCycle[] = [
      { startDate: '2026-03-02', endDate: null },
      { startDate: '2026-01-05', endDate: '2026-01-09' },
      { startDate: '2026-02-02', endDate: null },
    ]
    const cycles: readonly PeriodCycle[] = raw.map((item) =>
      Object.freeze(item),
    )
    const snapshot = JSON.stringify(raw)
    const today = '2026-03-05'
    periodStats(cycles, today)
    predictPeriod(cycles, today)
    periodStatus(cycles, today)
    periodDayKinds(cycles, today, ['2026-03-02', '2026-03-05'])
    periodDayKind(cycles, today, '2026-03-02')
    expect(JSON.stringify(cycles)).toBe(snapshot)
  })
})

describe('日历标记', () => {
  it('没结束的那次从开始标到今天，没有平均经期时只标 nextStart', () => {
    const cycles = [{ startDate: '2026-05-10', endDate: null }]
    const today = '2026-05-20'
    const dates = [
      addDays('2026-05-10', -1),
      '2026-05-10',
      today,
      addDays(today, 1),
      '2026-06-07',
      '2026-06-08',
    ]
    const kinds = periodDayKinds(cycles, today, dates)
    expect(kinds).toEqual([
      null,
      'recorded',
      'recorded',
      null,
      'predicted',
      null,
    ])
    expect(periodDayKind(cycles, today, '2026-05-10')).toBe('recorded')
    expect(periodDayKind(cycles, today, '2026-06-07')).toBe('predicted')
  })

  it('排卵日优先于易孕期，仍在经期也标下一次预测', () => {
    const starts = ['2026-01-05', '2026-02-02', '2026-03-02', '2026-03-30']
    const cycles = makeCycles(starts)
    const today = '2026-04-01'
    const dates = [
      '2026-03-29',
      '2026-03-30',
      today,
      addDays(today, 1),
      '2026-04-07',
      '2026-04-08',
      '2026-04-13',
      '2026-04-14',
      '2026-04-27',
      '2026-04-28',
    ]
    expect(periodDayKinds(cycles, today, dates)).toEqual([
      null,
      'recorded',
      'recorded',
      null,
      null,
      'fertile',
      'ovulation',
      'fertile',
      'predicted',
      null,
    ])
  })

  it('还在经期里也标下一次预计经期', () => {
    const starts = ['2026-01-05', '2026-02-02', '2026-03-02', '2026-03-30']
    const cycles: PeriodCycle[] = starts.map((startDate, index) => ({
      startDate,
      endDate:
        index === starts.length - 1 ? null : addDays(startDate, 4),
    }))
    const today = '2026-04-01'
    expect(predictPeriod(cycles, today)).toEqual({
      nextStart: '2026-04-27',
      usingDefault: false,
      nextEnd: addDays('2026-04-27', 4),
      fertile: {
        ovulation: '2026-04-13',
        from: '2026-04-08',
        to: '2026-04-14',
      },
    })
    const dates = [
      '2026-03-30',
      today,
      addDays(today, 1),
      '2026-04-27',
      addDays('2026-04-27', 4),
      addDays('2026-04-27', 5),
    ]
    expect(periodDayKinds(cycles, today, dates)).toEqual([
      'recorded',
      'recorded',
      null,
      'predicted',
      'predicted',
      null,
    ])
  })

  it('已记录优先于排卵日、易孕期和预计经期', () => {
    const cycles = makeCycles([
      '2026-01-05',
      '2026-02-02',
      '2026-03-02',
      '2026-03-30',
    ])
    const today = '2026-04-30'
    const prediction = predictPeriod(cycles, today)
    expect(prediction?.nextStart).toBe('2026-04-27')
    expect(prediction?.fertile?.ovulation).toBe('2026-04-13')
    expect(
      periodDayKinds(cycles, today, [
        '2026-04-13',
        '2026-04-08',
        '2026-04-27',
      ]),
    ).toEqual(['recorded', 'recorded', 'recorded'])
  })

  it('前面有一次没填结束日期、后来又开始了新的一次：前面那次只标开始那一天', () => {
    const cycles: PeriodCycle[] = [
      { startDate: '2026-08-01', endDate: null },
      { startDate: '2026-08-28', endDate: null },
      { startDate: '2026-09-25', endDate: '2026-09-29' },
      { startDate: '2026-10-23', endDate: null },
    ]
    const today = '2026-10-28'
    const dates = [
      '2026-07-31',
      '2026-08-01',
      '2026-08-02',
      '2026-08-28',
      '2026-08-29',
      '2026-09-25',
      '2026-09-29',
      '2026-09-30',
      '2026-10-23',
      today,
    ]
    expect(periodDayKinds(cycles, today, dates)).toEqual([
      null,
      'recorded',
      null,
      'recorded',
      null,
      'recorded',
      'recorded',
      null,
      'recorded',
      'recorded',
    ])
    expect(periodDayKind(cycles, today, '2026-08-01')).toBe('recorded')
    expect(periodDayKind(cycles, today, '2026-08-02')).toBeNull()
  })

  it('结束日期晚于今天：月历照记下的日期标，不截断；状态照旧', () => {
    const cycles = [{ startDate: '2026-12-10', endDate: '2026-12-20' }]
    const today = '2026-12-15'
    const dates = [
      '2026-12-09',
      '2026-12-10',
      today,
      '2026-12-16',
      '2026-12-20',
      '2026-12-21',
      addDays('2026-12-10', 28),
    ]
    expect(periodDayKinds(cycles, today, dates)).toEqual([
      null,
      'recorded',
      'recorded',
      'recorded',
      'recorded',
      null,
      'predicted',
    ])
    expect(periodStatus(cycles, today)).toEqual({
      kind: 'during',
      day: 6,
      expectedEnd: '2026-12-20',
      askEnded: false,
    })
  })

  it('性能：400 次记录、一次算 42 格在 50 毫秒内（测试阈值放宽到 500 毫秒）', () => {
    const cycles: PeriodCycle[] = []
    let cursor = '2025-01-01'
    for (let index = 0; index < 400; index += 1) {
      cycles.push({
        startDate: cursor,
        endDate: index === 399 ? null : addDays(cursor, 4),
      })
      cursor = addDays(cursor, 28)
    }
    const today = addDays(cycles[399].startDate, 1)
    const dates: string[] = []
    for (let index = 0; index < 42; index += 1) {
      dates.push(addDays(today, index - 20))
    }

    const started = Date.now()
    const kinds = periodDayKinds(cycles, today, dates)
    const elapsed = Date.now() - started

    expect(kinds).toHaveLength(42)
    expect(elapsed).toBeLessThan(500)
  })
})

// ---------- 随机对照（固定随机种子） ----------

interface ReferenceCycle {
  startDate: string
  endDate: string | null
}

function referenceNormalize(
  cycles: readonly PeriodCycle[],
  today: string,
): ReferenceCycle[] {
  if (!isValidDateString(today)) return []
  const byStart = new Map<string, ReferenceCycle>()
  for (const item of cycles) {
    if (!item || typeof item !== 'object') continue
    const startDate = item.startDate
    const endDate = item.endDate
    if (typeof startDate !== 'string' || !isValidDateString(startDate)) {
      continue
    }
    if (startDate > today) continue
    if (endDate !== null) {
      if (typeof endDate !== 'string' || !isValidDateString(endDate)) {
        continue
      }
      if (endDate < startDate) continue
    }
    const previous = byStart.get(startDate)
    if (!previous) {
      byStart.set(startDate, { startDate, endDate })
      continue
    }
    if (previous.endDate === null && endDate !== null) {
      byStart.set(startDate, { startDate, endDate })
    } else if (
      previous.endDate !== null &&
      endDate !== null &&
      endDate > previous.endDate
    ) {
      byStart.set(startDate, { startDate, endDate })
    }
  }
  return [...byStart.values()].sort((first, second) =>
    first.startDate.localeCompare(second.startDate),
  )
}

function referenceDayNumber(date: string): number {
  const year = Number(date.slice(0, 4))
  const month = Number(date.slice(5, 7))
  const day = Number(date.slice(8, 10))
  return Date.UTC(year, month - 1, day) / 86_400_000
}

function referenceDiffDays(later: string, earlier: string): number {
  return referenceDayNumber(later) - referenceDayNumber(earlier)
}

function referenceAddDays(date: string, delta: number): string {
  const value = new Date(
    (referenceDayNumber(date) + delta) * 86_400_000,
  )
  const year = String(value.getUTCFullYear()).padStart(4, '0')
  const month = String(value.getUTCMonth() + 1).padStart(2, '0')
  const day = String(value.getUTCDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

function referenceAverage(lengths: readonly number[]): number | null {
  if (lengths.length === 0) return null
  const recent = lengths.slice(-6)
  const sum = recent.reduce((total, value) => total + value, 0)
  return Math.floor(sum / recent.length + 0.5)
}

function referenceStats(normalized: readonly ReferenceCycle[]) {
  const cycleLengths: number[] = []
  for (let index = 1; index < normalized.length; index += 1) {
    cycleLengths.push(
      referenceDiffDays(
        normalized[index].startDate,
        normalized[index - 1].startDate,
      ),
    )
  }
  const periodLengths: number[] = []
  for (const cycle of normalized) {
    if (cycle.endDate === null) continue
    periodLengths.push(
      referenceDiffDays(cycle.endDate, cycle.startDate) + 1,
    )
  }
  const recent = cycleLengths.slice(-6)
  const shortest = recent.length === 0 ? null : Math.min(...recent)
  const longest = recent.length === 0 ? null : Math.max(...recent)
  return {
    cycleLengths,
    averageCycle: referenceAverage(cycleLengths),
    periodLengths,
    averagePeriod: referenceAverage(periodLengths),
    shortest,
    longest,
    irregular:
      recent.length >= 2 &&
      shortest !== null &&
      longest !== null &&
      longest - shortest > 7,
  }
}

function referencePrediction(normalized: readonly ReferenceCycle[]) {
  if (normalized.length === 0) return null
  const stats = referenceStats(normalized)
  const lastStart = normalized[normalized.length - 1].startDate
  const nextStart = referenceAddDays(
    lastStart,
    stats.averageCycle ?? 28,
  )
  const nextEnd =
    stats.averagePeriod === null
      ? null
      : referenceAddDays(nextStart, stats.averagePeriod - 1)
  const fertile =
    stats.cycleLengths.length >= 3
      ? (() => {
          const ovulation = referenceAddDays(nextStart, -14)
          return {
            ovulation,
            from: referenceAddDays(ovulation, -5),
            to: referenceAddDays(ovulation, 1),
          }
        })()
      : null
  return {
    nextStart,
    usingDefault: stats.cycleLengths.length === 0,
    nextEnd,
    fertile,
  }
}

function referenceStatus(
  normalized: readonly ReferenceCycle[],
  today: string,
) {
  if (normalized.length === 0) return { kind: 'none' as const }
  const stats = referenceStats(normalized)
  const last = normalized[normalized.length - 1]
  if (last.endDate === null) {
    const day = referenceDiffDays(today, last.startDate) + 1
    return {
      kind: 'during' as const,
      day,
      expectedEnd:
        stats.averagePeriod === null
          ? null
          : referenceAddDays(last.startDate, stats.averagePeriod - 1),
      askEnded: day > 10,
    }
  }
  if (today <= last.endDate) {
    return {
      kind: 'during' as const,
      day: referenceDiffDays(today, last.startDate) + 1,
      expectedEnd: last.endDate,
      askEnded: false,
    }
  }
  const nextStart = referenceAddDays(
    last.startDate,
    stats.averageCycle ?? 28,
  )
  if (today <= nextStart) {
    return {
      kind: 'before' as const,
      days: referenceDiffDays(nextStart, today),
      nextStart,
    }
  }
  return {
    kind: 'late' as const,
    days: referenceDiffDays(today, nextStart),
    nextStart,
  }
}

function referenceDayKind(
  normalized: readonly ReferenceCycle[],
  prediction: ReturnType<typeof referencePrediction>,
  today: string,
  date: string,
): PeriodDayKind | null {
  for (let index = 0; index < normalized.length; index += 1) {
    const cycle = normalized[index]
    if (cycle.endDate !== null) {
      if (date >= cycle.startDate && date <= cycle.endDate) {
        return 'recorded'
      }
    } else if (date >= cycle.startDate) {
      // 最近一次没结束的标到今天；前面没填结束的只标开始那一天（与任务 1d-01 返工一致）。
      const end = index === normalized.length - 1 ? today : cycle.startDate
      if (date <= end) return 'recorded'
    }
  }
  if (prediction?.fertile) {
    if (date === prediction.fertile.ovulation) return 'ovulation'
    if (
      date >= prediction.fertile.from &&
      date <= prediction.fertile.to
    ) {
      return 'fertile'
    }
  }
  if (prediction) {
    const end = prediction.nextEnd ?? prediction.nextStart
    if (date >= prediction.nextStart && date <= end) {
      return 'predicted'
    }
  }
  return null
}

function createRandom(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let value = state
    value = Math.imul(value ^ (value >>> 15), value | 1)
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61)
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296
  }
}

function randomInt(
  random: () => number,
  min: number,
  max: number,
): number {
  return min + Math.floor(random() * (max - min + 1))
}

function randomCycles(
  random: () => number,
): { cycles: PeriodCycle[]; today: string } {
  const today = addDays('2025-12-15', randomInt(random, -800, 800))
  const count = randomInt(random, 0, 11)
  const cycles: PeriodCycle[] = []
  for (let index = 0; index < count; index += 1) {
    if (randomInt(random, 0, 99) === 99) {
      cycles.push({ startDate: '2026-02-30', endDate: null })
      continue
    }
    const startDate = addDays(today, randomInt(random, -220, 25))
    const roll = randomInt(random, 0, 99)
    let endDate: string | null
    if (roll < 35) {
      endDate = null
    } else if (roll < 42) {
      endDate = addDays(startDate, randomInt(random, -5, -1))
    } else {
      endDate = addDays(startDate, randomInt(random, 0, 12))
    }
    cycles.push({ startDate, endDate })
    if (randomInt(random, 0, 99) < 18) {
      cycles.push({
        startDate,
        endDate:
          randomInt(random, 0, 1) === 0
            ? null
            : addDays(startDate, randomInt(random, 0, 12)),
      })
    }
  }
  return { cycles, today }
}

function shuffle<T>(items: readonly T[], random: () => number): T[] {
  const result = [...items]
  for (let index = result.length - 1; index > 0; index -= 1) {
    const swapIndex = randomInt(random, 0, index)
    const value = result[index]
    result[index] = result[swapIndex]
    result[swapIndex] = value
  }
  return result
}

describe('随机对照 3000 组（固定随机种子）', () => {
  it('平均值、预测、状态、日历标记与独立写法一致，乱序结果不变', () => {
    const random = createRandom(20261215)
    for (let index = 0; index < 3000; index += 1) {
      const { cycles, today } = randomCycles(random)
      const shuffled = shuffle(cycles, random)
      const normalized = referenceNormalize(cycles, today)
      const expectedStats = referenceStats(normalized)
      const expectedPrediction = referencePrediction(normalized)
      const expectedStatus = referenceStatus(normalized, today)

      const dates = new Set<string>()
      for (let offset = -20; offset <= 20; offset += 1) {
        dates.add(addDays(today, offset))
      }
      if (expectedPrediction) {
        for (let offset = -6; offset <= 6; offset += 1) {
          dates.add(addDays(expectedPrediction.nextStart, offset))
        }
        if (expectedPrediction.nextEnd) {
          for (let offset = -2; offset <= 2; offset += 1) {
            dates.add(addDays(expectedPrediction.nextEnd, offset))
          }
        }
        if (expectedPrediction.fertile) {
          for (let offset = -2; offset <= 2; offset += 1) {
            dates.add(
              addDays(expectedPrediction.fertile.ovulation, offset),
            )
            dates.add(addDays(expectedPrediction.fertile.from, offset))
            dates.add(addDays(expectedPrediction.fertile.to, offset))
          }
        }
      }
      for (const cycle of normalized) {
        for (let offset = -1; offset <= 1; offset += 1) {
          dates.add(addDays(cycle.startDate, offset))
          if (cycle.endDate !== null) {
            dates.add(addDays(cycle.endDate, offset))
          }
        }
      }
      const dateList = [...dates]
      const expectedDayKinds = dateList.map((date) =>
        referenceDayKind(normalized, expectedPrediction, today, date),
      )

      const stats = periodStats(cycles, today)
      const prediction = predictPeriod(cycles, today)
      const status = periodStatus(cycles, today)
      const dayKinds = periodDayKinds(cycles, today, dateList)
      expect(stats, `第 ${index} 组统计`).toEqual(expectedStats)
      expect(prediction, `第 ${index} 组预测`).toEqual(
        expectedPrediction,
      )
      expect(status, `第 ${index} 组状态`).toEqual(expectedStatus)
      expect(dayKinds, `第 ${index} 组标记`).toEqual(expectedDayKinds)

      if (dateList.length > 0) {
        const sampleIndex = randomInt(random, 0, dateList.length - 1)
        expect(
          periodDayKind(cycles, today, dateList[sampleIndex]),
          `第 ${index} 组单日标记`,
        ).toBe(dayKinds[sampleIndex])
      }

      expect(
        periodStats(shuffled, today),
        `第 ${index} 组乱序统计`,
      ).toEqual(stats)
      expect(
        predictPeriod(shuffled, today),
        `第 ${index} 组乱序预测`,
      ).toEqual(prediction)
      expect(
        periodStatus(shuffled, today),
        `第 ${index} 组乱序状态`,
      ).toEqual(status)
      expect(
        periodDayKinds(shuffled, today, dateList),
        `第 ${index} 组乱序标记`,
      ).toEqual(dayKinds)
    }
  })
})
