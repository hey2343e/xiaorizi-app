import { describe, expect, it } from 'vitest'
import {
  periodStats,
  periodStatus,
  predictPeriod,
  type PeriodCycle,
} from '../../../shared/logic/period.ts'
import { isStillCalmOn } from './calmToday'
import { buildStatusCard } from './statusView'

function view(
  cycles: PeriodCycle[],
  today: string,
  preferences: { cycleDays: number | null; periodDays: number | null } | null = null,
  calmToday = false,
) {
  return buildStatusCard({
    status: periodStatus(cycles, today, preferences),
    prediction: predictPeriod(cycles, today, preferences),
    stats: periodStats(cycles, today),
    today,
    calmToday,
  })
}

const ended = (startDate: string, endDate: string): PeriodCycle => ({
  startDate,
  endDate,
})
const open = (startDate: string): PeriodCycle => ({
  startDate,
  endDate: null,
})

describe('状态卡：每一种情况选对字（docs/07 的 P 例子）', () => {
  it('一次都没记过：还没记过 + 月经来了 + 填上次的，先预测', () => {
    const result = view([], '2026-12-16')
    expect(result.kind).toBe('none')
    expect(result.title).toBe('还没记过')
    expect(result.subtitle).toBe('来的那天点一下，或者先填上次的')
    expect(result.primaryLabel).toBe('月经来了')
    expect(result.more).toEqual([
      { action: 'fill', label: '填上次的，先预测' },
    ])
    expect(result.warning).toBeNull()
  })

  it('P6 还没来：距下次约 12 天，只记过一次先按 28 天估', () => {
    const result = view(
      [ended('2026-11-29', '2026-12-03')],
      '2026-12-15',
    )
    expect(result.kind).toBe('before')
    expect(result.title).toBe('距下次约 12 天')
    expect(result.subtitle).toBe('预计 12月27日 周日')
    expect(result.primaryLabel).toBe('月经来了')
    expect(result.warning).toEqual({
      icon: 'info',
      text: '只记过一次，先按 28 天估',
    })
  })

  it('预计今天来：不写预计日期', () => {
    const result = view(
      [ended('2026-11-15', '2026-11-19')],
      '2026-12-13',
    )
    expect(result.kind).toBe('before')
    expect(result.title).toBe('预计今天来')
    expect(result.subtitle).toBeNull()
  })

  it('P5 正来着：经期第 2 天', () => {
    const result = view([open('2026-12-14')], '2026-12-15')
    expect(result.kind).toBe('during')
    expect(result.title).toBe('经期第 2 天')
    expect(result.primaryLabel).toBe('月经走了')
  })

  it('P14/P15 第一次填的：预计结束日期、当天结束、过了平常天数写平常 N 天', () => {
    const preferences = { cycleDays: 30, periodDays: 6 }
    const beforeEnd = view(
      [ended('2026-12-10', '2026-12-15')],
      '2026-12-13',
      preferences,
    )
    expect(beforeEnd.subtitle).toBe('预计 12月15日 结束')
    const todayEnd = view(
      [ended('2026-12-10', '2026-12-15')],
      '2026-12-15',
      preferences,
    )
    expect(todayEnd.subtitle).toBe('预计今天结束')
    const pastUsual = view(
      [open('2026-12-10')],
      '2026-12-16',
      preferences,
    )
    expect(pastUsual.title).toBe('经期第 7 天')
    expect(pastUsual.subtitle).toBe('平常 6 天')
    expect(pastUsual.warning).toEqual({
      icon: 'info',
      text: '先按你填的 30 天估，下次来了会更准',
    })
  })

  it('P7/P12 第 10 天不问，第 11 天问；按过还没走当天不再问', () => {
    const day10 = view([open('2026-12-01')], '2026-12-10')
    expect(day10.kind).toBe('during')
    expect(day10.title).toBe('经期第 10 天')

    const day11 = view([open('2026-12-01')], '2026-12-11')
    expect(day11.kind).toBe('askEnded')
    expect(day11.title).toBe('第 11 天了，走了吗？')
    expect(day11.subtitle).toBe('日历上先涂到第 10 天')
    expect(day11.primaryLabel).toBe('月经走了')
    expect(day11.more).toEqual([
      { action: 'still', label: '还没走' },
      { action: 'again', label: '又来了' },
    ])

    const calm = view([open('2026-12-01')], '2026-12-11', null, true)
    expect(calm.kind).toBe('during')
    expect(calm.title).toBe('经期第 11 天')
    expect(calm.more).toEqual([])
  })

  it('P17 第 60 天算晚了，第 61 天隔太久先不预测', () => {
    const late = view(
      [ended('2026-10-01', '2026-10-05')],
      '2026-11-30',
    )
    expect(late.kind).toBe('late')
    expect(late.title).toBe('比预计晚了 32 天')
    expect(late.subtitle).toBe('原来预计 10月29日')
    expect(late.primaryLabel).toBe('月经来了')

    const tooLong = view(
      [ended('2026-10-01', '2026-10-05')],
      '2026-12-01',
    )
    expect(tooLong.kind).toBe('tooLong')
    expect(tooLong.title).toBe('上次是 10月1日')
    expect(tooLong.subtitle).toBe(
      '隔得有点久，先不预测。下次来了记一下，又能接着估',
    )
    expect(tooLong.primaryLabel).toBe('月经来了')
    expect(tooLong.warning).toBeNull()
  })

  it('P18 没记哪天走的隔太久：先不预测', () => {
    const result = view([open('2026-10-01')], '2026-12-01')
    expect(result.kind).toBe('tooLong')
    expect(result.title).toBe('上次是 10月1日')
  })

  it('P4 不规律：alert 图标 + 周期不规律', () => {
    const result = view(
      [
        ended('2026-01-01', '2026-01-05'),
        ended('2026-01-25', '2026-01-29'),
        ended('2026-03-01', '2026-03-05'),
      ],
      '2026-03-10',
    )
    expect(result.kind).toBe('before')
    expect(result.title).toBe('距下次约 21 天')
    expect(result.warning).toEqual({
      icon: 'alert',
      text: '周期不规律，预测可能不准确',
    })
  })

  it('P9 用实际平均：不显示小字，记录满 3 个周期后预测有易孕期', () => {
    const cycles = [
      ended('2026-04-12', '2026-04-16'),
      ended('2026-05-10', '2026-05-14'),
      ended('2026-06-08', '2026-06-12'),
      ended('2026-08-30', '2026-09-03'),
      ended('2026-09-27', '2026-10-01'),
    ]
    const result = view(cycles, '2026-10-01')
    expect(result.kind).toBe('during')
    expect(result.title).toBe('经期第 5 天')
    expect(result.subtitle).toBe('预计今天结束')
    expect(result.warning).toBeNull()
    expect(predictPeriod(cycles, '2026-10-01')?.fertile).toEqual({
      ovulation: '2026-10-11',
      from: '2026-10-06',
      to: '2026-10-12',
    })
  })
})

describe('还没走：当天不再问，过了零点再问', () => {
  it('同一天算按过，第二天不算', () => {
    expect(isStillCalmOn('2026-12-11', '2026-12-11')).toBe(true)
    expect(isStillCalmOn('2026-12-11', '2026-12-12')).toBe(false)
    expect(isStillCalmOn(null, '2026-12-11')).toBe(false)
  })
})
