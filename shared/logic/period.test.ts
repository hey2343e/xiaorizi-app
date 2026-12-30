import { describe, expect, it } from 'vitest'
import { addDays, isValidDateString } from './dateTime'
import {
  createFirstCycle,
  hasCycleOverlap,
  isStartTooSoon,
  periodDayKind,
  periodDayKinds,
  periodStats,
  periodStatus,
  predictPeriod,
} from './period'
import type {
  PeriodCycle,
  PeriodDayKind,
  PeriodPreferences,
} from './period'

function makeCycles(starts: readonly string[]): PeriodCycle[] {
  return starts.map((startDate) => ({ startDate, endDate: null }))
}

describe('docs/07 第 1 节 P1–P7 标准答案', () => {
  it('P1 只有一次开始记录：按默认 28 天预测，不显示易孕期', () => {
    const cycles = [{ startDate: '2026-05-10', endDate: null }]
    const today = '2026-05-20'

    const stats = periodStats(cycles, today)
    expect(stats.cycleLengths).toEqual([])
    expect(stats.validCycleLengths).toEqual([])
    expect(stats.recentCycleCount).toBe(0)
    expect(stats.averageCycle).toBeNull()
    expect(stats.periodLengths).toEqual([])
    expect(stats.averagePeriod).toBeNull()

    expect(predictPeriod(cycles, today)).toEqual({
      nextStart: '2026-06-07',
      cycleDays: 28,
      cycleSource: 'default',
      usingDefault: true,
      nextEnd: null,
      periodDays: null,
      periodSource: null,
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
    expect(stats.validCycleLengths).toEqual([28, 29])
    expect(stats.recentCycleCount).toBe(2)
    expect(stats.averageCycle).toBe(29)

    const prediction = predictPeriod(cycles, today)
    expect(prediction).toEqual({
      nextStart: '2026-05-26',
      cycleDays: 29,
      cycleSource: 'actual',
      usingDefault: false,
      nextEnd: null,
      periodDays: null,
      periodSource: null,
      fertile: null,
    })
  })

  it('P3 三个完整周期：预测 2026-04-27，排卵日 2026-04-13，易孕期 2026-04-08 至 2026-04-14，规律', () => {
    const cycles = ['2026-01-05', '2026-02-02', '2026-03-02', '2026-03-30'].map(
      (startDate) => ({ startDate, endDate: null }),
    )
    const today = '2026-04-01'

    const stats = periodStats(cycles, today)
    expect(stats.cycleLengths).toEqual([28, 28, 28])
    expect(stats.validCycleLengths).toEqual([28, 28, 28])
    expect(stats.recentCycleCount).toBe(3)
    expect(stats.averageCycle).toBe(28)
    expect(stats.shortest).toBe(28)
    expect(stats.longest).toBe(28)
    expect(stats.irregular).toBe(false)

    expect(predictPeriod(cycles, today)).toEqual({
      nextStart: '2026-04-27',
      cycleDays: 28,
      cycleSource: 'actual',
      usingDefault: false,
      nextEnd: null,
      periodDays: null,
      periodSource: null,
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
    expect(stats.validCycleLengths).toEqual([24, 35])
    expect(stats.recentCycleCount).toBe(2)
    expect(stats.averageCycle).toBe(30)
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

    expect(predictPeriod(cycles, today)).toEqual({
      nextStart: '2026-12-27',
      cycleDays: 28,
      cycleSource: 'default',
      usingDefault: true,
      nextEnd: '2026-12-31',
      periodDays: 5,
      periodSource: 'actual',
      fertile: null,
    })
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

describe('docs/07 第 1 节 P9–P19（用户 2026-12-29 定的新规则）', () => {
  it('P9 超过 60 天的一段不算数，其余照算并显示易孕期', () => {
    // 例子里的日期都是编的；没写结束的，结束都是开始后第 5 天（含头尾）。
    const cycles: PeriodCycle[] = [
      { startDate: '2026-04-12', endDate: '2026-04-16' },
      { startDate: '2026-05-10', endDate: '2026-05-14' },
      { startDate: '2026-06-08', endDate: '2026-06-12' },
      { startDate: '2026-08-30', endDate: '2026-09-03' },
      { startDate: '2026-09-27', endDate: '2026-10-01' },
    ]
    const today = '2026-10-01'

    const stats = periodStats(cycles, today)
    expect(stats.cycleLengths).toEqual([28, 29, 83, 28])
    expect(stats.validCycleLengths).toEqual([28, 29, 28])
    expect(stats.recentCycleCount).toBe(3)
    expect(stats.averageCycle).toBe(28)
    expect(stats.periodLengths).toEqual([5, 5, 5, 5, 5])
    expect(stats.averagePeriod).toBe(5)
    expect(stats.shortest).toBe(28)
    expect(stats.longest).toBe(29)
    expect(stats.irregular).toBe(false)

    expect(predictPeriod(cycles, today)).toEqual({
      nextStart: '2026-10-25',
      cycleDays: 28,
      cycleSource: 'actual',
      usingDefault: false,
      nextEnd: '2026-10-29',
      periodDays: 5,
      periodSource: 'actual',
      fertile: {
        ovulation: '2026-10-11',
        from: '2026-10-06',
        to: '2026-10-12',
      },
    })
    expect(
      periodDayKinds(cycles, today, [
        '2026-10-05',
        '2026-10-06',
        '2026-10-11',
        '2026-10-12',
        '2026-10-13',
        '2026-10-25',
        '2026-10-29',
        '2026-10-30',
      ]),
    ).toEqual([
      null,
      'fertile',
      'ovulation',
      'fertile',
      null,
      'predicted',
      'predicted',
      null,
    ])
  })

  it('P10 正好隔 60 天照算：平均 60，预测 2026-10-29', () => {
    const cycles: PeriodCycle[] = [
      { startDate: '2026-07-01', endDate: '2026-07-05' },
      { startDate: '2026-08-30', endDate: '2026-09-03' },
    ]
    const today = '2026-09-05'

    const stats = periodStats(cycles, today)
    expect(stats.cycleLengths).toEqual([60])
    expect(stats.validCycleLengths).toEqual([60])
    expect(stats.recentCycleCount).toBe(1)
    expect(stats.averageCycle).toBe(60)
    expect(stats.shortest).toBe(60)
    expect(stats.longest).toBe(60)
    expect(stats.irregular).toBe(false)

    const prediction = predictPeriod(cycles, today)
    expect(prediction?.nextStart).toBe('2026-10-29')
    expect(prediction?.cycleDays).toBe(60)
    expect(prediction?.cycleSource).toBe('actual')
    expect(prediction?.usingDefault).toBe(false)
  })

  it('P11 隔 61 天不算：没有平均，按 28 天预测 2026-09-28，标记使用默认值', () => {
    const cycles: PeriodCycle[] = [
      { startDate: '2026-07-01', endDate: '2026-07-05' },
      { startDate: '2026-08-31', endDate: '2026-09-04' },
    ]
    const today = '2026-09-05'

    const stats = periodStats(cycles, today)
    expect(stats.cycleLengths).toEqual([61])
    expect(stats.validCycleLengths).toEqual([])
    expect(stats.recentCycleCount).toBe(0)
    expect(stats.averageCycle).toBeNull()
    expect(stats.shortest).toBeNull()
    expect(stats.longest).toBeNull()
    expect(stats.irregular).toBe(false)

    expect(predictPeriod(cycles, today)).toEqual({
      nextStart: '2026-09-28',
      cycleDays: 28,
      cycleSource: 'default',
      usingDefault: true,
      nextEnd: '2026-10-02',
      periodDays: 5,
      periodSource: 'actual',
      fertile: null,
    })
  })

  it('P12 第 10 天不问，第 11、12 天问；三天都只涂 2026-12-01 至 2026-12-10', () => {
    const cycles = [{ startDate: '2026-12-01', endDate: null }]
    const dates = [
      '2026-11-30',
      '2026-12-01',
      '2026-12-05',
      '2026-12-10',
      '2026-12-11',
      '2026-12-12',
      '2026-12-13',
    ]
    const expectedKinds = [
      null,
      'recorded',
      'recorded',
      'recorded',
      null,
      null,
      null,
    ]

    expect(periodStatus(cycles, '2026-12-10')).toEqual({
      kind: 'during',
      day: 10,
      expectedEnd: null,
      askEnded: false,
    })
    expect(periodStatus(cycles, '2026-12-11')).toEqual({
      kind: 'during',
      day: 11,
      expectedEnd: null,
      askEnded: true,
    })
    expect(periodStatus(cycles, '2026-12-12')).toEqual({
      kind: 'during',
      day: 12,
      expectedEnd: null,
      askEnded: true,
    })
    expect(periodDayKinds(cycles, '2026-12-10', dates)).toEqual(expectedKinds)
    expect(periodDayKinds(cycles, '2026-12-11', dates)).toEqual(expectedKinds)
    expect(periodDayKinds(cycles, '2026-12-12', dates)).toEqual(expectedKinds)
  })

  it('P13 更早没记结束的只涂开始那天，也不算进平均每次几天', () => {
    const cycles: PeriodCycle[] = [
      { startDate: '2026-11-01', endDate: null },
      { startDate: '2026-11-29', endDate: null },
    ]
    const today = '2026-11-30'

    const stats = periodStats(cycles, today)
    expect(stats.cycleLengths).toEqual([28])
    expect(stats.validCycleLengths).toEqual([28])
    expect(stats.recentCycleCount).toBe(1)
    expect(stats.averageCycle).toBe(28)
    expect(stats.periodLengths).toEqual([])
    expect(stats.averagePeriod).toBeNull()

    expect(periodStatus(cycles, today)).toEqual({
      kind: 'during',
      day: 2,
      expectedEnd: null,
      askEnded: false,
    })
    expect(predictPeriod(cycles, today)).toEqual({
      nextStart: '2026-12-27',
      cycleDays: 28,
      cycleSource: 'actual',
      usingDefault: false,
      nextEnd: null,
      periodDays: null,
      periodSource: null,
      fertile: null,
    })
    expect(
      periodDayKinds(cycles, today, [
        '2026-10-31',
        '2026-11-01',
        '2026-11-02',
        '2026-11-29',
        '2026-11-30',
        '2026-12-01',
      ]),
    ).toEqual([
      null,
      'recorded',
      null,
      'recorded',
      'recorded',
      null,
    ])
  })

  it('P14 第一次用填 30 天、6 天：结束记 2026-12-15，预测 2027-01-09 至 2027-01-14，标记用填的，不显示易孕期', () => {
    const today = '2026-12-20'
    const preferences: PeriodPreferences = { cycleDays: 30, periodDays: 6 }
    const record = createFirstCycle('2026-12-10', 6, today)
    expect(record).toEqual({ startDate: '2026-12-10', endDate: '2026-12-15' })
    const cycles = [record as PeriodCycle]

    const stats = periodStats(cycles, today)
    expect(stats.cycleLengths).toEqual([])
    expect(stats.periodLengths).toEqual([6])
    expect(stats.averagePeriod).toBe(6)

    expect(predictPeriod(cycles, today, preferences)).toEqual({
      nextStart: '2027-01-09',
      cycleDays: 30,
      cycleSource: 'filled',
      usingDefault: false,
      nextEnd: '2027-01-14',
      periodDays: 6,
      periodSource: 'actual',
      fertile: null,
    })
    expect(
      periodDayKinds(cycles, today, ['2027-01-08', '2027-01-09', '2027-01-14', '2027-01-15'], preferences),
    ).toEqual([null, 'predicted', 'predicted', null])
  })

  it('P15 同 P14：2026-12-13 / 12-15 当作还没走，12-16 结束记成 2026-12-15', () => {
    const preferences: PeriodPreferences = { cycleDays: 30, periodDays: 6 }

    expect(createFirstCycle('2026-12-10', 6, '2026-12-13')).toEqual({
      startDate: '2026-12-10',
      endDate: null,
    })
    expect(periodStatus(
      [{ startDate: '2026-12-10', endDate: null }],
      '2026-12-13',
      preferences,
    )).toEqual({
      kind: 'during',
      day: 4,
      expectedEnd: '2026-12-15',
      askEnded: false,
    })

    expect(createFirstCycle('2026-12-10', 6, '2026-12-15')).toEqual({
      startDate: '2026-12-10',
      endDate: null,
    })
    expect(periodStatus(
      [{ startDate: '2026-12-10', endDate: null }],
      '2026-12-15',
      preferences,
    )).toEqual({
      kind: 'during',
      day: 6,
      expectedEnd: '2026-12-15',
      askEnded: false,
    })

    expect(createFirstCycle('2026-12-10', 6, '2026-12-16')).toEqual({
      startDate: '2026-12-10',
      endDate: '2026-12-15',
    })
  })

  it('P16 填了 40 天、8 天但有实际记录：用实际的，预测 2026-12-27 至 2026-12-31', () => {
    const cycles: PeriodCycle[] = [
      { startDate: '2026-11-01', endDate: '2026-11-05' },
      { startDate: '2026-11-29', endDate: '2026-12-03' },
    ]
    const today = '2026-12-10'
    const preferences: PeriodPreferences = { cycleDays: 40, periodDays: 8 }

    const stats = periodStats(cycles, today)
    expect(stats.averageCycle).toBe(28)
    expect(stats.averagePeriod).toBe(5)

    expect(predictPeriod(cycles, today, preferences)).toEqual({
      nextStart: '2026-12-27',
      cycleDays: 28,
      cycleSource: 'actual',
      usingDefault: false,
      nextEnd: '2026-12-31',
      periodDays: 5,
      periodSource: 'actual',
      fertile: null,
    })
  })

  it('P17 第 60 天照旧预测并晚了 32 天；第 61 天先不预测，日历没有预计标记', () => {
    const cycles = [{ startDate: '2026-10-01', endDate: '2026-10-05' }]

    expect(periodStatus(cycles, '2026-11-30')).toEqual({
      kind: 'late',
      days: 32,
      nextStart: '2026-10-29',
    })
    expect(predictPeriod(cycles, '2026-11-30')).toMatchObject({
      nextStart: '2026-10-29',
      cycleDays: 28,
      cycleSource: 'default',
      usingDefault: true,
    })

    expect(periodStatus(cycles, '2026-12-01')).toEqual({
      kind: 'tooLong',
      lastStart: '2026-10-01',
    })
    expect(predictPeriod(cycles, '2026-12-01')).toBeNull()
    expect(
      periodDayKinds(cycles, '2026-12-01', [
        '2026-10-01',
        '2026-10-05',
        '2026-10-29',
        '2026-11-30',
        '2026-12-01',
      ]),
    ).toEqual(['recorded', 'recorded', null, null, null])
  })

  it('P18 未结束又超过 60 天：先不预测，只涂 2026-10-01 至 2026-10-10', () => {
    const cycles = [{ startDate: '2026-10-01', endDate: null }]
    const today = '2026-12-01'

    expect(periodStatus(cycles, today)).toEqual({
      kind: 'tooLong',
      lastStart: '2026-10-01',
    })
    expect(predictPeriod(cycles, today)).toBeNull()
    expect(
      periodDayKinds(cycles, today, [
        '2026-09-30',
        '2026-10-01',
        '2026-10-10',
        '2026-10-11',
        '2026-11-01',
        '2026-12-01',
      ]),
    ).toEqual([null, 'recorded', 'recorded', null, null, null])
  })

  it('P19 上次 2026-12-01 来，又记一次：隔 9 天要先问，隔 10 天不问', () => {
    const cycles: PeriodCycle[] = [{ startDate: '2026-12-01', endDate: null }]
    expect(isStartTooSoon(cycles, '2026-12-10')).toBe(true)
    expect(isStartTooSoon(cycles, '2026-12-11')).toBe(false)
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
        endDate: '2026-01-08',
      },
      {
        startDate: '2026-02-02',
        endDate: '2026-02-06',
      },
    ]
    const stats = periodStats(periodCycles, '2026-02-10')
    expect(stats.periodLengths).toEqual([4, 5])
    expect(stats.averagePeriod).toBe(5)
  })

  it('边界：最长与最短相差 7 不算不规律，相差 8 算不规律', () => {
    const starts7 = ['2026-01-01', '2026-01-29', '2026-03-05']
    const stats7 = periodStats(makeCycles(starts7), '2026-03-06')
    expect(stats7.cycleLengths).toEqual([28, 35])
    expect(stats7.shortest).toBe(28)
    expect(stats7.longest).toBe(35)
    expect(stats7.irregular).toBe(false)

    const starts8 = ['2026-01-01', '2026-01-29', '2026-03-06']
    const stats8 = periodStats(makeCycles(starts8), '2026-03-07')
    expect(stats8.cycleLengths).toEqual([28, 36])
    expect(stats8.shortest).toBe(28)
    expect(stats8.longest).toBe(36)
    expect(stats8.irregular).toBe(true)
  })

  it('边界：经期第 10 天不提示，第 11 天才提示', () => {
    const cycles = [{ startDate: '2026-12-01', endDate: null }]
    expect(periodStatus(cycles, '2026-12-10')).toEqual({
      kind: 'during',
      day: 10,
      expectedEnd: null,
      askEnded: false,
    })
    expect(periodStatus(cycles, '2026-12-11')).toEqual({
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

  it('边界：7 个以上完整周期只取最近 6 个算平均、最短、最长、不规律', () => {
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
    expect(stats.validCycleLengths).toEqual(gaps)
    expect(stats.recentCycleCount).toBe(6)
    expect(stats.averageCycle).toBe(28)
    expect(stats.periodLengths).toEqual(lengths)
    expect(stats.averagePeriod).toBe(8)
    expect(stats.shortest).toBe(28)
    expect(stats.longest).toBe(28)
    expect(stats.irregular).toBe(false)
  })

  it('边界：超过 6 段且中间夹一段超过 60 天，先去掉超过 60 的再取最近 6 段', () => {
    const starts = [
      '2026-01-01',
      '2026-01-21',
      '2026-02-10',
      '2026-03-02',
      '2026-05-21',
      '2026-06-30',
      '2026-08-09',
      '2026-09-18',
      '2026-10-28',
    ]
    const stats = periodStats(makeCycles(starts), '2026-10-29')

    expect(stats.cycleLengths).toEqual([20, 20, 20, 80, 40, 40, 40, 40])
    expect(stats.validCycleLengths).toEqual([20, 20, 20, 40, 40, 40, 40])
    expect(stats.recentCycleCount).toBe(6)
    expect(stats.averageCycle).toBe(33)
    expect(stats.shortest).toBe(20)
    expect(stats.longest).toBe(40)
    expect(stats.irregular).toBe(true)
  })

  it('边界：跨年和闰年 2 月 29 日按日历一天一天算', () => {
    const crossYearStarts = ['2025-12-20', '2026-01-17', '2026-02-14']
    const crossYearStats = periodStats(
      makeCycles(crossYearStarts),
      '2026-02-15',
    )
    expect(crossYearStats.cycleLengths).toEqual([28, 28])
    expect(crossYearStats.validCycleLengths).toEqual([28, 28])
    expect(crossYearStats.recentCycleCount).toBe(2)
    expect(crossYearStats.averageCycle).toBe(28)

    const leapStarts = ['2024-02-01', '2024-02-29', '2024-03-28']
    const leapStats = periodStats(makeCycles(leapStarts), '2024-03-29')
    expect(leapStats.cycleLengths).toEqual([28, 28])
    expect(leapStats.validCycleLengths).toEqual([28, 28])
    expect(leapStats.averageCycle).toBe(28)
    expect(
      periodStats(
        [{ startDate: '2024-02-27', endDate: '2024-03-02' }],
        '2024-03-29',
      ).periodLengths,
    ).toEqual([5])

    const nonLeapStats = periodStats(
      makeCycles(['2025-02-01', '2025-03-01']),
      '2025-03-02',
    )
    expect(nonLeapStats.cycleLengths).toEqual([28])
    expect(nonLeapStats.validCycleLengths).toEqual([28])
    expect(
      periodStats(
        [{ startDate: '2025-02-27', endDate: '2025-03-02' }],
        '2025-03-02',
      ).periodLengths,
    ).toEqual([4])
  })

  it('边界：今天开始和昨天开始', () => {
    const today = '2026-12-15'
    expect(periodStatus([{ startDate: today, endDate: null }], today)).toEqual({
      kind: 'during',
      day: 1,
      expectedEnd: null,
      askEnded: false,
    })
    expect(
      periodDayKinds(
        [{ startDate: today, endDate: null }],
        today,
        ['2026-12-14', '2026-12-15', '2026-12-16'],
      ),
    ).toEqual([null, 'recorded', null])

    const yesterday = '2026-12-14'
    expect(
      periodStatus([{ startDate: yesterday, endDate: null }], today),
    ).toEqual({
      kind: 'during',
      day: 2,
      expectedEnd: null,
      askEnded: false,
    })
    expect(
      periodDayKinds(
        [{ startDate: yesterday, endDate: null }],
        today,
        ['2026-12-13', '2026-12-14', '2026-12-15', '2026-12-16'],
      ),
    ).toEqual([null, 'recorded', 'recorded', null])
  })

  it('边界：只填周期天数或只填经期天数都能用', () => {
    const today = '2026-12-13'
    const cycles = [{ startDate: '2026-12-10', endDate: null }]

    expect(
      predictPeriod(cycles, today, { cycleDays: 30, periodDays: null }),
    ).toEqual({
      nextStart: '2027-01-09',
      cycleDays: 30,
      cycleSource: 'filled',
      usingDefault: false,
      nextEnd: null,
      periodDays: null,
      periodSource: null,
      fertile: null,
    })
    expect(
      periodStatus(cycles, today, { cycleDays: 30, periodDays: null }),
    ).toEqual({
      kind: 'during',
      day: 4,
      expectedEnd: null,
      askEnded: false,
    })

    expect(
      predictPeriod(cycles, today, { cycleDays: null, periodDays: 6 }),
    ).toEqual({
      nextStart: '2027-01-07',
      cycleDays: 28,
      cycleSource: 'default',
      usingDefault: true,
      nextEnd: '2027-01-12',
      periodDays: 6,
      periodSource: 'filled',
      fertile: null,
    })
    expect(
      periodStatus(cycles, today, { cycleDays: null, periodDays: 6 }),
    ).toEqual({
      kind: 'during',
      day: 4,
      expectedEnd: '2026-12-15',
      askEnded: false,
    })
    expect(
      periodDayKinds(
        cycles,
        today,
        ['2027-01-06', '2027-01-07', '2027-01-12', '2027-01-13'],
        { cycleDays: null, periodDays: 6 },
      ),
    ).toEqual([null, 'predicted', 'predicted', null])
  })

  it('边界：填的天数永远不能让易孕期、排卵日出现', () => {
    // 只有 2 个实际完整周期，加上填的周期也不能凑成 3 个。
    const cycles = makeCycles(['2026-10-01', '2026-10-29', '2026-11-26'])
    const prediction = predictPeriod(cycles, '2026-12-01', {
      cycleDays: 28,
      periodDays: 5,
    })
    expect(prediction?.fertile).toBeNull()
    expect(
      periodDayKinds(
        cycles,
        '2026-12-01',
        ['2026-12-13', '2026-12-14'],
        { cycleDays: 28, periodDays: 5 },
      ),
    ).toEqual([null, null])
  })

  it('边界：坏记录整条忽略，坏的偏好当作没填，不抛错', () => {
    const raw: unknown[] = [
      { startDate: '2026-02-30', endDate: null },
      { startDate: 'not-a-date', endDate: null },
      { startDate: '2026-12-05', endDate: '2026-12-04' },
      { startDate: '2026-12-05', endDate: '2026-02-30' },
      { startDate: '2026-12-16', endDate: null },
      { startDate: 123, endDate: null },
      null,
      { startDate: '2026-12-05', endDate: null },
    ]
    const cycles = raw as PeriodCycle[]
    const today = '2026-12-15'
    const stats = periodStats(cycles, today)
    expect(stats).toEqual({
      cycleLengths: [],
      validCycleLengths: [],
      recentCycleCount: 0,
      averageCycle: null,
      periodLengths: [],
      averagePeriod: null,
      shortest: null,
      longest: null,
      irregular: false,
    })
    expect(
      predictPeriod(cycles, today, { cycleDays: 0, periodDays: -3 }),
    ).toEqual({
      nextStart: '2027-01-02',
      cycleDays: 28,
      cycleSource: 'default',
      usingDefault: true,
      nextEnd: null,
      periodDays: null,
      periodSource: null,
      fertile: null,
    })
    expect(periodStatus(cycles, today)).toEqual({
      kind: 'during',
      day: 11,
      expectedEnd: null,
      askEnded: true,
    })

    const allBad: PeriodCycle[] = [
      { startDate: '2026-02-30', endDate: null },
      { startDate: 'not-a-date', endDate: null },
      { startDate: '2026-12-05', endDate: '2026-12-04' },
    ]
    expect(periodStats(allBad, today).cycleLengths).toEqual([])
    expect(predictPeriod(allBad, today)).toBeNull()
    expect(periodStatus(allBad, today)).toEqual({ kind: 'none' })
    expect(periodDayKinds(allBad, today, ['2026-12-05'])).toEqual([null])
  })

  it('边界：空记录和不合法的今天', () => {
    const emptyStats = {
      cycleLengths: [],
      validCycleLengths: [],
      recentCycleCount: 0,
      averageCycle: null,
      periodLengths: [],
      averagePeriod: null,
      shortest: null,
      longest: null,
      irregular: false,
    }
    expect(periodStats([], '2026-12-15')).toEqual(emptyStats)
    expect(predictPeriod([], '2026-12-15')).toBeNull()
    expect(periodStatus([], '2026-12-15')).toEqual({ kind: 'none' })
    expect(
      periodDayKinds([], '2026-12-15', ['2026-12-15', '2026-12-16']),
    ).toEqual([null, null])
    expect(periodDayKind([], '2026-12-15', '2026-12-15')).toBeNull()

    const cycles = [{ startDate: '2026-12-01', endDate: null }]
    expect(periodStats(cycles, '2026-13-01')).toEqual(emptyStats)
    expect(predictPeriod(cycles, '2026-13-01')).toBeNull()
    expect(periodStatus(cycles, '2026-13-01')).toEqual({ kind: 'none' })
    expect(
      periodDayKinds(cycles, '2026-13-01', ['2026-12-01']),
    ).toEqual([null])
  })

  it('边界：cycleLengths 保留全部间隔，和每一次开始对得上', () => {
    const starts = [
      '2026-01-01',
      '2026-01-29',
      '2026-03-01',
      '2026-05-20',
    ]
    const stats = periodStats(makeCycles(starts), '2026-05-21')

    expect(stats.cycleLengths).toEqual([28, 31, 80])
    expect(stats.cycleLengths).toHaveLength(starts.length - 1)
    expect(stats.validCycleLengths).toEqual([28, 31])
    for (let index = 0; index < stats.cycleLengths.length; index += 1) {
      expect(
        addDays(starts[index], stats.cycleLengths[index]),
      ).toBe(starts[index + 1])
    }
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
      endDate: '2026-01-08',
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
        endDate: '2026-01-07',
      },
      {
        startDate: '2026-01-05',
        endDate: '2026-01-08',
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
    const today = '2026-05-09'
    expect(periodStats(cycles, today)).toEqual({
      cycleLengths: [],
      validCycleLengths: [],
      recentCycleCount: 0,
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
        endDate: '2026-12-20',
      },
    ]
    expect(
      periodStatus(longEnded, '2026-12-14'),
    ).toEqual({
      kind: 'during',
      day: 16,
      expectedEnd: '2026-12-20',
      askEnded: false,
    })
  })

  it('边界：预测当天状态为 before 0 天，过期后为 late，预测标记不后移', () => {
    const cycles = [{ startDate: '2026-11-29', endDate: '2026-12-03' }]
    expect(predictPeriod(cycles, '2026-12-27')).toMatchObject({
      nextStart: '2026-12-27',
      usingDefault: true,
      nextEnd: '2026-12-31',
    })
    expect(periodStatus(cycles, '2026-12-27')).toEqual({
      kind: 'before',
      days: 0,
      nextStart: '2026-12-27',
    })

    const lateToday = '2026-12-30'
    expect(periodStatus(cycles, lateToday)).toEqual({
      kind: 'late',
      days: 3,
      nextStart: '2026-12-27',
    })
    const dates = [
      '2026-12-26',
      '2026-12-27',
      '2026-12-31',
      '2027-01-01',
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
    const preferences = Object.freeze({ cycleDays: 30, periodDays: 5 })
    const snapshot = JSON.stringify(raw)
    const today = '2026-03-05'
    periodStats(cycles, today)
    predictPeriod(cycles, today, preferences)
    periodStatus(cycles, today, preferences)
    periodDayKinds(cycles, today, ['2026-03-02', '2026-03-05'], preferences)
    periodDayKind(cycles, today, '2026-03-02', preferences)
    createFirstCycle('2026-03-01', 5, today)
    isStartTooSoon(cycles, '2026-03-10')
    hasCycleOverlap(cycles, { startDate: '2026-03-10', endDate: null })
    expect(JSON.stringify(cycles)).toBe(snapshot)
  })
})

describe('第 6 条三个小函数', () => {
  it('createFirstCycle：结束 = 开始 + 几天 − 1，今天或以后留空', () => {
    expect(createFirstCycle('2026-12-10', 6, '2026-12-20')).toEqual({
      startDate: '2026-12-10',
      endDate: '2026-12-15',
    })
    expect(createFirstCycle('2026-12-10', 6, '2026-12-16')).toEqual({
      startDate: '2026-12-10',
      endDate: '2026-12-15',
    })
    // 算下来正好是今天，留空当作还没走。
    expect(createFirstCycle('2026-12-10', 6, '2026-12-15')).toEqual({
      startDate: '2026-12-10',
      endDate: null,
    })
    expect(createFirstCycle('2026-12-10', 6, '2026-12-14')).toEqual({
      startDate: '2026-12-10',
      endDate: null,
    })
    // 跨年。
    expect(createFirstCycle('2026-12-30', 5, '2027-01-04')).toEqual({
      startDate: '2026-12-30',
      endDate: '2027-01-03',
    })
    expect(createFirstCycle('2026-12-30', 5, '2027-01-03')).toEqual({
      startDate: '2026-12-30',
      endDate: null,
    })
    // 今天开始、1 天：算下来是今天，留空；昨天开始、1 天：已经走了。
    expect(createFirstCycle('2026-12-15', 1, '2026-12-15')).toEqual({
      startDate: '2026-12-15',
      endDate: null,
    })
    expect(createFirstCycle('2026-12-14', 1, '2026-12-15')).toEqual({
      startDate: '2026-12-14',
      endDate: '2026-12-14',
    })
    // 没填或填坏了：结束留空，不抛错。
    expect(createFirstCycle('2026-12-10', null, '2026-12-20')).toEqual({
      startDate: '2026-12-10',
      endDate: null,
    })
    for (const bad of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(createFirstCycle('2026-12-10', bad, '2026-12-20')).toEqual({
        startDate: '2026-12-10',
        endDate: null,
      })
    }
    expect(createFirstCycle('2026-02-30', 6, '2026-12-20')).toBeNull()
    expect(createFirstCycle('2026-12-10', 6, '2026-02-30')).toBeNull()
  })

  it('isStartTooSoon：前后都看，正好 10 天不问，能排除正在改的那一条', () => {
    const one = makeCycles(['2026-12-01'])
    expect(isStartTooSoon(one, '2026-12-01')).toBe(true) // 同一天
    expect(isStartTooSoon(one, '2026-12-10')).toBe(true) // 隔 9 天
    expect(isStartTooSoon(one, '2026-12-11')).toBe(false) // 隔 10 天
    expect(isStartTooSoon(one, '2026-11-21')).toBe(false) // 前面正好隔 10 天
    expect(isStartTooSoon(one, '2026-11-20')).toBe(false) // 前面隔 11 天
    expect(isStartTooSoon(one, '2026-11-22')).toBe(true) // 前面隔 9 天

    const editing: PeriodCycle[] = [
      { startDate: '2026-12-01', endDate: null },
      { startDate: '2026-12-20', endDate: null },
    ]
    // 正在改的那条原来记在 12-20；新开始写 12-19 时先排除它，只剩 12-01，不近了。
    expect(isStartTooSoon(editing, '2026-12-19')).toBe(true)
    expect(isStartTooSoon(editing, '2026-12-19', 1)).toBe(false)

    const bad: PeriodCycle[] = [
      { startDate: '2026-02-30', endDate: null },
      { startDate: '2026-12-10', endDate: '2026-12-09' },
    ]
    expect(isStartTooSoon(bad, '2026-12-09')).toBe(false)
    expect(isStartTooSoon(one, '2026-02-30')).toBe(false)
  })

  it('hasCycleOverlap：同一天、头尾之间、结束早于下一次、前一次没结束不重叠', () => {
    const empty: PeriodCycle[] = []
    expect(
      hasCycleOverlap(empty, { startDate: '2026-12-01', endDate: null }),
    ).toBe(false)

    // 同一天不能有两次开始。
    expect(
      hasCycleOverlap(
        [{ startDate: '2026-12-01', endDate: '2026-12-05' }],
        { startDate: '2026-12-01', endDate: '2026-12-03' },
      ),
    ).toBe(true)

    // 别的记录在前：开始不能落在它的头尾之间，结束必须早于下一次开始。
    const ended: PeriodCycle[] = [
      { startDate: '2026-12-01', endDate: '2026-12-05' },
    ]
    expect(
      hasCycleOverlap(ended, { startDate: '2026-12-03', endDate: '2026-12-08' }),
    ).toBe(true)
    expect(
      hasCycleOverlap(ended, { startDate: '2026-12-05', endDate: '2026-12-08' }),
    ).toBe(true)
    expect(
      hasCycleOverlap(ended, { startDate: '2026-12-06', endDate: '2026-12-10' }),
    ).toBe(false)

    // 新记录在前：它的结束必须早于下一次开始。
    expect(
      hasCycleOverlap(
        [{ startDate: '2026-12-06', endDate: null }],
        { startDate: '2026-12-01', endDate: '2026-12-06' },
      ),
    ).toBe(true)
    expect(
      hasCycleOverlap(
        [{ startDate: '2026-12-06', endDate: null }],
        { startDate: '2026-12-01', endDate: '2026-12-05' },
      ),
    ).toBe(false)

    // 前一次没有结束日：只要开始更早就不算重叠。
    expect(
      hasCycleOverlap(
        [{ startDate: '2026-12-01', endDate: null }],
        { startDate: '2026-12-10', endDate: '2026-12-15' },
      ),
    ).toBe(false)
    expect(
      hasCycleOverlap(
        [{ startDate: '2026-12-10', endDate: '2026-12-15' }],
        { startDate: '2026-12-01', endDate: null },
      ),
    ).toBe(false)

    // 排除正在改的那一条。
    const editing: PeriodCycle[] = [
      { startDate: '2026-12-10', endDate: '2026-12-15' },
    ]
    const candidate: PeriodCycle = {
      startDate: '2026-12-08',
      endDate: '2026-12-12',
    }
    expect(hasCycleOverlap(editing, candidate)).toBe(true)
    expect(hasCycleOverlap(editing, candidate, 0)).toBe(false)

    // 坏记录整条忽略，坏的候选记录不算重叠。
    const bad: PeriodCycle[] = [
      { startDate: '2026-02-30', endDate: null },
      { startDate: '2026-12-05', endDate: '2026-12-04' },
    ]
    expect(
      hasCycleOverlap(bad, { startDate: '2026-12-01', endDate: '2026-12-05' }),
    ).toBe(false)
    expect(
      hasCycleOverlap(empty, { startDate: '2026-02-30', endDate: null }),
    ).toBe(false)
    expect(
      hasCycleOverlap(empty, { startDate: '2026-12-05', endDate: '2026-12-04' }),
    ).toBe(false)
  })
})

describe('日历标记', () => {
  it('没结束的那次从开始标到今天（最多第 10 天），没有平均经期时只标 nextStart', () => {
    const cycles = [{ startDate: '2026-05-10', endDate: null }]
    const today = '2026-05-19'
    const dates = [
      '2026-05-09',
      '2026-05-10',
      '2026-05-19',
      '2026-05-20',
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
      '2026-04-02',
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
    const cycles: PeriodCycle[] = [
      { startDate: '2026-01-05', endDate: '2026-01-09' },
      { startDate: '2026-02-02', endDate: '2026-02-06' },
      { startDate: '2026-03-02', endDate: '2026-03-06' },
      { startDate: '2026-03-30', endDate: null },
    ]
    const today = '2026-04-01'
    expect(predictPeriod(cycles, today)).toEqual({
      nextStart: '2026-04-27',
      cycleDays: 28,
      cycleSource: 'actual',
      usingDefault: false,
      nextEnd: '2026-05-01',
      periodDays: 5,
      periodSource: 'actual',
      fertile: {
        ovulation: '2026-04-13',
        from: '2026-04-08',
        to: '2026-04-14',
      },
    })
    const dates = [
      '2026-03-30',
      today,
      '2026-04-02',
      '2026-04-27',
      '2026-05-01',
      '2026-05-02',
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
    const cycles: PeriodCycle[] = [
      { startDate: '2026-01-05', endDate: '2026-01-09' },
      { startDate: '2026-02-02', endDate: '2026-02-06' },
      { startDate: '2026-03-02', endDate: '2026-03-06' },
      { startDate: '2026-03-30', endDate: '2026-04-27' },
    ]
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
      '2027-01-07',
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

  it('性能：400 次记录、一次算 42 格在 500 毫秒内', () => {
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

// ---------- 随机对照 2000 组（固定随机种子，笨办法一天一天数） ----------

function bruteDiffDays(later: string, earlier: string): number {
  let cursor = earlier
  let days = 0
  while (cursor < later) {
    cursor = addDays(cursor, 1)
    days += 1
  }
  return days
}

function roundHalfUpByLoop(sum: number, count: number): number {
  // 笨办法：先向下取整，再看余数有没有到一半。
  const whole = Math.floor(sum / count)
  const remainder = sum - whole * count
  return remainder * 2 >= count ? whole + 1 : whole
}

function bruteStats(cycles: readonly PeriodCycle[]) {
  const sorted = [...cycles].sort((first, second) =>
    first.startDate.localeCompare(second.startDate),
  )
  const cycleLengths: number[] = []
  for (let index = 0; index + 1 < sorted.length; index += 1) {
    cycleLengths.push(
      bruteDiffDays(sorted[index + 1].startDate, sorted[index].startDate),
    )
  }
  const validCycleLengths = cycleLengths.filter((length) => length <= 60)
  const periodLengths: number[] = []
  for (const cycle of sorted) {
    if (cycle.endDate === null) continue
    let count = 0
    let cursor = cycle.startDate
    while (cursor <= cycle.endDate) {
      count += 1
      cursor = addDays(cursor, 1)
    }
    periodLengths.push(count)
  }
  const recentValid = validCycleLengths.slice(-6)
  const recentPeriod = periodLengths.slice(-6)
  const sumOf = (values: readonly number[]): number =>
    values.reduce((total, value) => total + value, 0)
  const shortest =
    recentValid.length === 0 ? null : Math.min(...recentValid)
  const longest =
    recentValid.length === 0 ? null : Math.max(...recentValid)
  return {
    cycleLengths,
    validCycleLengths,
    recentCycleCount: recentValid.length,
    averageCycle:
      recentValid.length === 0
        ? null
        : roundHalfUpByLoop(sumOf(recentValid), recentValid.length),
    periodLengths,
    averagePeriod:
      recentPeriod.length === 0
        ? null
        : roundHalfUpByLoop(sumOf(recentPeriod), recentPeriod.length),
    shortest,
    longest,
    irregular:
      recentValid.length >= 2 &&
      shortest !== null &&
      longest !== null &&
      longest - shortest > 7,
  }
}

function brutePrefs(
  preferences: PeriodPreferences | undefined,
): { cycleDays: number | null; periodDays: number | null } {
  const valid = (value: number | null | undefined): number | null =>
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= 1 &&
    value <= 3650
      ? value
      : null
  return {
    cycleDays: valid(preferences?.cycleDays),
    periodDays: valid(preferences?.periodDays),
  }
}

function brutePrediction(
  sorted: readonly PeriodCycle[],
  today: string,
  preferences: PeriodPreferences | undefined,
) {
  if (sorted.length === 0) return null
  const stats = bruteStats(sorted)
  const last = sorted[sorted.length - 1]
  if (bruteDiffDays(today, last.startDate) > 60) return null
  const prefs = brutePrefs(preferences)
  const cycleDays =
    stats.averageCycle ?? prefs.cycleDays ?? 28
  const cycleSource =
    stats.averageCycle !== null
      ? 'actual'
      : prefs.cycleDays !== null
        ? 'filled'
        : 'default'
  const periodDays = stats.averagePeriod ?? prefs.periodDays ?? null
  const periodSource =
    stats.averagePeriod !== null
      ? 'actual'
      : prefs.periodDays !== null
        ? 'filled'
        : null
  const nextStart = addDays(last.startDate, cycleDays)
  const nextEnd =
    periodDays === null ? null : addDays(nextStart, periodDays - 1)
  const fertile =
    stats.validCycleLengths.length >= 3
      ? (() => {
          const ovulation = addDays(nextStart, -14)
          return {
            ovulation,
            from: addDays(ovulation, -5),
            to: addDays(ovulation, 1),
          }
        })()
      : null
  return {
    nextStart,
    cycleDays,
    cycleSource,
    usingDefault: cycleSource === 'default',
    nextEnd,
    periodDays,
    periodSource,
    fertile,
  }
}

function bruteStatus(
  sorted: readonly PeriodCycle[],
  today: string,
  preferences: PeriodPreferences | undefined,
) {
  if (sorted.length === 0) return { kind: 'none' as const }
  const stats = bruteStats(sorted)
  const prefs = brutePrefs(preferences)
  const last = sorted[sorted.length - 1]
  if (bruteDiffDays(today, last.startDate) > 60) {
    return { kind: 'tooLong' as const, lastStart: last.startDate }
  }
  const periodDays = stats.averagePeriod ?? prefs.periodDays ?? null
  if (last.endDate === null) {
    const day = bruteDiffDays(today, last.startDate) + 1
    return {
      kind: 'during' as const,
      day,
      expectedEnd:
        periodDays === null ? null : addDays(last.startDate, periodDays - 1),
      askEnded: day > 10,
    }
  }
  if (today <= last.endDate) {
    return {
      kind: 'during' as const,
      day: bruteDiffDays(today, last.startDate) + 1,
      expectedEnd: last.endDate,
      askEnded: false,
    }
  }
  const cycleDays = stats.averageCycle ?? prefs.cycleDays ?? 28
  const nextStart = addDays(last.startDate, cycleDays)
  if (today <= nextStart) {
    return {
      kind: 'before' as const,
      days: bruteDiffDays(nextStart, today),
      nextStart,
    }
  }
  return {
    kind: 'late' as const,
    days: bruteDiffDays(today, nextStart),
    nextStart,
  }
}

function bruteDayKinds(
  sorted: readonly PeriodCycle[],
  today: string,
  preferences: PeriodPreferences | undefined,
  dates: readonly string[],
): Array<PeriodDayKind | null> {
  const recordedDays = new Set<string>()
  for (let index = 0; index < sorted.length; index += 1) {
    const cycle = sorted[index]
    let limit: string
    if (cycle.endDate !== null) {
      limit = cycle.endDate
    } else if (index === sorted.length - 1) {
      const day10 = addDays(cycle.startDate, 9)
      limit = today <= day10 ? today : day10
    } else {
      limit = cycle.startDate
    }
    let cursor = cycle.startDate
    while (cursor <= limit) {
      recordedDays.add(cursor)
      cursor = addDays(cursor, 1)
    }
  }
  const prediction = brutePrediction(sorted, today, preferences)
  const predictedDays = new Set<string>()
  const fertileDays = new Set<string>()
  let ovulation: string | null = null
  if (prediction) {
    const end = prediction.nextEnd ?? prediction.nextStart
    let cursor = prediction.nextStart
    while (cursor <= end) {
      predictedDays.add(cursor)
      cursor = addDays(cursor, 1)
    }
    if (prediction.fertile) {
      ovulation = prediction.fertile.ovulation
      let fertileCursor = prediction.fertile.from
      while (fertileCursor <= prediction.fertile.to) {
        fertileDays.add(fertileCursor)
        fertileCursor = addDays(fertileCursor, 1)
      }
    }
  }
  return dates.map((date) => {
    if (recordedDays.has(date)) return 'recorded'
    if (ovulation !== null && date === ovulation) return 'ovulation'
    if (fertileDays.has(date)) return 'fertile'
    if (predictedDays.has(date)) return 'predicted'
    return null
  })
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

function randomScenario(random: () => number): {
  cycles: PeriodCycle[]
  today: string
  preferences: PeriodPreferences | undefined
} {
  const today = addDays('2026-12-15', randomInt(random, -500, 500))
  const count = randomInt(random, 0, 10)
  const cycles: PeriodCycle[] = []
  if (count > 0) {
    let cursor = addDays(today, -randomInt(random, 0, 360))
    for (let index = 0; index < count; index += 1) {
      if (cursor > today) break
      let endDate: string | null
      if (randomInt(random, 0, 99) < 35) {
        endDate = null
      } else {
        endDate = addDays(cursor, randomInt(random, 0, 12))
      }
      cycles.push({ startDate: cursor, endDate })
      cursor = addDays(cursor, randomInt(random, 1, 95))
    }
  }
  let preferences: PeriodPreferences | undefined
  if (randomInt(random, 0, 9) < 7) {
    preferences = {
      cycleDays:
        randomInt(random, 0, 1) === 0 ? null : randomInt(random, 20, 45),
      periodDays:
        randomInt(random, 0, 1) === 0 ? null : randomInt(random, 2, 9),
    }
  }
  return { cycles, today, preferences }
}

describe('随机对照 2000 组（固定随机种子）', () => {
  it('用笨办法一天一天数，涂色和平均、预测、状态结果都一致', () => {
    const random = createRandom(20261229)

    for (let index = 0; index < 2000; index += 1) {
      const { cycles, today, preferences } = randomScenario(random)
      const sorted = [...cycles].sort((first, second) =>
        first.startDate.localeCompare(second.startDate),
      )

      const expectedStats = bruteStats(sorted)
      const actualStats = periodStats(cycles, today)
      expect(actualStats, `第 ${index} 组统计`).toEqual(expectedStats)
      expect(actualStats.averageCycle, `第 ${index} 组平均周期`).toBe(
        expectedStats.averageCycle,
      )
      expect(actualStats.averagePeriod, `第 ${index} 组平均经期`).toBe(
        expectedStats.averagePeriod,
      )

      expect(predictPeriod(cycles, today, preferences), `第 ${index} 组预测`).toEqual(
        brutePrediction(sorted, today, preferences),
      )
      expect(periodStatus(cycles, today, preferences), `第 ${index} 组状态`).toEqual(
        bruteStatus(sorted, today, preferences),
      )

      const expectedPrediction = brutePrediction(sorted, today, preferences)
      const dates = new Set<string>()
      for (let offset = -15; offset <= 15; offset += 1) {
        dates.add(addDays(today, offset))
      }
      for (const cycle of sorted) {
        for (let offset = -1; offset <= 1; offset += 1) {
          dates.add(addDays(cycle.startDate, offset))
          if (cycle.endDate !== null) {
            dates.add(addDays(cycle.endDate, offset))
          }
        }
      }
      if (expectedPrediction) {
        for (let offset = -5; offset <= 10; offset += 1) {
          dates.add(addDays(expectedPrediction.nextStart, offset))
        }
        if (expectedPrediction.nextEnd !== null) {
          for (let offset = -2; offset <= 2; offset += 1) {
            dates.add(addDays(expectedPrediction.nextEnd, offset))
          }
        }
        if (expectedPrediction.fertile) {
          let cursor = expectedPrediction.fertile.from
          let guard = 0
          while (cursor <= expectedPrediction.fertile.to && guard < 30) {
            dates.add(cursor)
            for (let offset = -1; offset <= 1; offset += 1) {
              dates.add(addDays(cursor, offset))
            }
            cursor = addDays(cursor, 1)
            guard += 1
          }
        }
      }
      const dateList = [...dates]
      const expectedKinds = bruteDayKinds(
        sorted,
        today,
        preferences,
        dateList,
      )
      const actualKinds = periodDayKinds(
        cycles,
        today,
        dateList,
        preferences,
      )
      expect(actualKinds, `第 ${index} 组涂色`).toEqual(expectedKinds)

      if (dateList.length > 0 && isValidDateString(today)) {
        const sampleIndex = randomInt(random, 0, dateList.length - 1)
        expect(
          periodDayKind(cycles, today, dateList[sampleIndex], preferences),
          `第 ${index} 组单日涂色`,
        ).toBe(expectedKinds[sampleIndex])
      }
    }
  })
})
