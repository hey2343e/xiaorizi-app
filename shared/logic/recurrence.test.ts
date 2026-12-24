import { describe, expect, it } from 'vitest'
import {
  addDays,
  daysInMonth,
  formatDate,
  parseDateParts,
  weekdayIndexMonday,
} from './dateTime'
import {
  WEEKDAYS,
  buildRule,
  describeRule,
  expandOccurrences,
  firstOccurrence,
  parseRule,
  splitRecurrence,
} from './recurrence'
import type {
  Occurrence,
  OccurrenceOverride,
  RecurrenceEnd,
  RecurrenceOption,
  RecurrenceRule,
  RuleInput,
  Weekday,
} from './recurrence'

// ---------- 测试用的小工具 ----------

function dates(
  firstDate: string,
  option: RecurrenceOption,
  rangeStart: string,
  rangeEnd: string,
  overrides: readonly OccurrenceOverride[] = [],
): string[] {
  return expandOccurrences(
    firstDate,
    buildRule(firstDate, option),
    overrides,
    rangeStart,
    rangeEnd,
  ).map((item) => item.date)
}

const R1_FIRST = '2026-12-15'
const R1_OPTION: RecurrenceOption = { type: 'weekly' }
const R1_RULE = 'FREQ=WEEKLY;BYDAY=TU;WKST=MO'

// ---------- docs/07 第 2 节 R1–R8 与选项文字 ----------

describe('docs/07 重复规则标准答案', () => {
  it('R1 每周（周二）', () => {
    expect(dates(R1_FIRST, R1_OPTION, '2026-12-01', '2026-12-31')).toEqual([
      '2026-12-15',
      '2026-12-22',
      '2026-12-29',
    ])
  })

  it('R2 R1 + 取消 12-22 那次', () => {
    expect(
      dates(R1_FIRST, R1_OPTION, '2026-12-01', '2026-12-31', [
        { occurrenceDate: '2026-12-22', action: 'cancel' },
      ]),
    ).toEqual(['2026-12-15', '2026-12-29'])
  })

  it('R3 每个工作日（周一到周五，不看节假日）', () => {
    expect(
      dates(
        '2026-12-28',
        { type: 'workday' },
        '2026-12-28',
        '2027-01-03',
      ),
    ).toEqual([
      '2026-12-28',
      '2026-12-29',
      '2026-12-30',
      '2026-12-31',
      '2027-01-01',
    ])
  })

  it('R4 每月（31日），没有 31 日的月份跳过', () => {
    expect(
      dates('2026-01-31', { type: 'monthly' }, '2026-01-01', '2026-05-31'),
    ).toEqual(['2026-01-31', '2026-03-31', '2026-05-31'])
  })

  it('R5 每年（2月29日），非闰年跳过', () => {
    expect(
      dates('2024-02-29', { type: 'yearly' }, '2024-01-01', '2028-12-31'),
    ).toEqual(['2024-02-29', '2028-02-29'])
  })

  it('R6 每 2 周（周二）', () => {
    expect(
      dates(
        '2026-12-01',
        { type: 'custom', n: 2, unit: 'week', weekdays: ['TU'], end: { type: 'never' } },
        '2026-12-01',
        '2026-12-31',
      ),
    ).toEqual(['2026-12-01', '2026-12-15', '2026-12-29'])
  })

  it('R7 每天，共 3 次', () => {
    expect(
      dates(
        '2026-12-30',
        {
          type: 'custom',
          n: 1,
          unit: 'day',
          end: { type: 'count', count: 3 },
        },
        '2026-12-01',
        '2027-01-31',
      ),
    ).toEqual(['2026-12-30', '2026-12-31', '2027-01-01'])
  })

  it('R8 R1「此次及以后」从 12-22 起改为 15:00', () => {
    const rule = buildRule(R1_FIRST, R1_OPTION)
    const split = splitRecurrence(R1_FIRST, rule, '2026-12-22')
    const before = split.before
      ? expandOccurrences(
          split.before.firstDate,
          split.before.rule,
          [],
          '2026-12-01',
          '2026-12-31',
        ).map((item) => ({ date: item.date, time: '14:00' }))
      : []
    const after = expandOccurrences(
      split.after.firstDate,
      split.after.rule,
      [],
      '2026-12-01',
      '2026-12-31',
    ).map((item) => ({ date: item.date, time: '15:00' }))
    expect([...before, ...after]).toEqual([
      { date: '2026-12-15', time: '14:00' },
      { date: '2026-12-22', time: '15:00' },
      { date: '2026-12-29', time: '15:00' },
    ])
  })

  it('重复选项文字与 docs/07 一字不差', () => {
    const first = '2026-12-15'
    expect(describeRule(first, { type: 'none' })).toBe('无')
    expect(describeRule(first, { type: 'daily' })).toBe('每天')
    expect(describeRule(first, { type: 'workday' })).toBe(
      '每个工作日（周一到周五）',
    )
    expect(describeRule(first, { type: 'weekly' })).toBe('每周（周二）')
    expect(describeRule(first, { type: 'monthly' })).toBe('每月（15日）')
    expect(describeRule(first, { type: 'yearly' })).toBe('每年（12月15日）')
  })
})

// ---------- 规则类型 ----------

describe('规则类型', () => {
  it('只接受 none 和 rrule；未实现的类型明确报错，不悄悄当成不重复', () => {
    const none: RecurrenceRule = { type: 'none' }
    const rrule: RecurrenceRule = { type: 'rrule', rrule: R1_RULE }
    expect(none).toEqual({ type: 'none' })
    expect(rrule.type).toBe('rrule')

    const unsupported: RuleInput[] = [
      { type: 'lunar_monthly', lunarDay: 7 },
      { type: 'lunar_yearly', lunarMonth: 11, lunarDay: 7, leap: false },
      { type: 'workday_cn' },
      { type: 'review' },
    ]
    for (const rule of unsupported) {
      expect(() =>
        expandOccurrences(R1_FIRST, rule, [], '2026-12-01', '2026-12-31'),
      ).toThrow(/暂不支持/)
      expect(() => firstOccurrence(R1_FIRST, rule)).toThrow(/暂不支持/)
      expect(() => splitRecurrence(R1_FIRST, rule, R1_FIRST)).toThrow(
        /暂不支持/,
      )
    }
  })

  it('none 只发生首次日期，也支持单次修改', () => {
    const rule = buildRule('2026-12-15', { type: 'none' })
    expect(rule).toEqual({ type: 'none' })
    expect(
      expandOccurrences(
        '2026-12-15',
        rule,
        [],
        '2026-12-01',
        '2026-12-31',
      ).map((item) => item.date),
    ).toEqual(['2026-12-15'])
    expect(
      expandOccurrences(
        '2026-12-15',
        rule,
        [{ occurrenceDate: '2026-12-15', action: 'cancel' }],
        '2026-12-01',
        '2026-12-31',
      ),
    ).toEqual([])
    expect(firstOccurrence('2026-12-15', rule)).toBe('2026-12-15')
  })
})

// ---------- 从选项生成规则 ----------

describe('从选项生成规则', () => {
  it('固定格式、同样选项永远得到同样字符串', () => {
    expect(buildRule('2026-12-15', { type: 'none' })).toEqual({
      type: 'none',
    })
    expect(buildRule('2026-12-15', { type: 'daily' })).toEqual({
      type: 'rrule',
      rrule: 'FREQ=DAILY',
    })
    expect(buildRule('2026-12-15', { type: 'workday' })).toEqual({
      type: 'rrule',
      rrule: 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR;WKST=MO',
    })
    expect(buildRule('2026-12-15', { type: 'weekly' })).toEqual({
      type: 'rrule',
      rrule: 'FREQ=WEEKLY;BYDAY=TU;WKST=MO',
    })
    expect(buildRule('2026-12-15', { type: 'monthly' })).toEqual({
      type: 'rrule',
      rrule: 'FREQ=MONTHLY;BYMONTHDAY=15',
    })
    expect(buildRule('2026-12-15', { type: 'yearly' })).toEqual({
      type: 'rrule',
      rrule: 'FREQ=YEARLY;BYMONTH=12;BYMONTHDAY=15',
    })
    expect(
      buildRule('2026-01-31', {
        type: 'custom',
        n: 3,
        unit: 'day',
        end: { type: 'never' },
      }),
    ).toEqual({ type: 'rrule', rrule: 'FREQ=DAILY;INTERVAL=3' })
    expect(
      buildRule('2026-01-31', {
        type: 'custom',
        n: 2,
        unit: 'week',
        weekdays: ['SU', 'MO'],
        end: { type: 'until', date: '2027-01-31' },
      }),
    ).toEqual({
      type: 'rrule',
      rrule: 'FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,SU;WKST=MO;UNTIL=20270131',
    })
    expect(
      buildRule('2026-01-31', {
        type: 'custom',
        n: 2,
        unit: 'week',
        weekdays: ['TU'],
        end: { type: 'count', count: 5 },
      }),
    ).toEqual({
      type: 'rrule',
      rrule: 'FREQ=WEEKLY;INTERVAL=2;BYDAY=TU;WKST=MO;COUNT=5',
    })
    expect(
      buildRule('2026-01-31', {
        type: 'custom',
        n: 3,
        unit: 'month',
        end: { type: 'never' },
      }),
    ).toEqual({
      type: 'rrule',
      rrule: 'FREQ=MONTHLY;INTERVAL=3;BYMONTHDAY=31',
    })
    expect(
      buildRule('2024-02-29', {
        type: 'custom',
        n: 4,
        unit: 'year',
        end: { type: 'never' },
      }),
    ).toEqual({
      type: 'rrule',
      rrule: 'FREQ=YEARLY;INTERVAL=4;BYMONTH=2;BYMONTHDAY=29',
    })

    const option: RecurrenceOption = {
      type: 'custom',
      n: 2,
      unit: 'week',
      weekdays: ['MO', 'SU'],
      end: { type: 'count', count: 8 },
    }
    const first = JSON.stringify(buildRule('2026-12-01', option))
    for (let index = 0; index < 5; index += 1) {
      expect(JSON.stringify(buildRule('2026-12-01', option))).toBe(first)
    }
    expect(buildRule('2026-12-01', { ...option, weekdays: ['SU', 'MO'] })).toEqual(
      buildRule('2026-12-01', option),
    )
  })

  it('N 是 1–99 的整数、次数是 1–999 的整数、结束日期不能早于首次日期、按周至少选一天', () => {
    const endNever: RecurrenceEnd = { type: 'never' }
    const badNumbers = [0, 100, 1.5, -1, Number.NaN, Number.POSITIVE_INFINITY]
    for (const n of badNumbers) {
      expect(() =>
        buildRule('2026-12-15', {
          type: 'custom',
          n,
          unit: 'day',
          end: endNever,
        }),
      ).toThrow(/1 到 99 的整数/)
    }
    for (const count of [0, 1000, 1.5, -2, Number.NaN]) {
      expect(() =>
        buildRule('2026-12-15', {
          type: 'custom',
          n: 1,
          unit: 'day',
          end: { type: 'count', count },
        }),
      ).toThrow(/1 到 999 的整数/)
    }
    expect(() =>
      buildRule('2026-12-15', {
        type: 'custom',
        n: 1,
        unit: 'month',
        end: { type: 'until', date: '2026-12-14' },
      }),
    ).toThrow(/结束日期不能早于首次日期/)
    expect(() =>
      buildRule('2026-12-15', {
        type: 'custom',
        n: 1,
        unit: 'week',
        weekdays: [],
        end: endNever,
      }),
    ).toThrow(/至少选择一个星期/)
    expect(() =>
      buildRule('2026-12-15', {
        type: 'custom',
        n: 1,
        unit: 'week',
        end: endNever,
      }),
    ).toThrow(/至少选择一个星期/)
    expect(() =>
      buildRule('2026-12-15', {
        type: 'custom',
        n: 1,
        unit: 'week',
        weekdays: ['TU', 'TU'],
        end: endNever,
      }),
    ).toThrow(/不能重复/)
    expect(() =>
      buildRule('2026-12-15', {
        type: 'custom',
        n: 1,
        unit: 'week',
        weekdays: ['XX' as Weekday],
        end: endNever,
      }),
    ).toThrow()
    expect(() =>
      buildRule('2026-02-30', { type: 'daily' }),
    ).toThrow(/日期/)
    expect(() =>
      buildRule('2026-12-15', {
        type: 'custom',
        n: 1,
        unit: 'day',
        weekdays: ['TU'],
        end: endNever,
      }),
    ).toThrow(/按周/)
    expect(() =>
      buildRule('2026-12-15', {
        type: 'custom',
        n: 1,
        unit: 'fortnight' as never,
        end: endNever,
      }),
    ).toThrow(/单位/)
  })

  it('每周、每月、每年的星期几、几号、几月几日来自首次日期', () => {
    expect(buildRule('2026-12-17', { type: 'weekly' })).toEqual({
      type: 'rrule',
      rrule: 'FREQ=WEEKLY;BYDAY=TH;WKST=MO',
    })
    expect(buildRule('2026-01-03', { type: 'monthly' })).toEqual({
      type: 'rrule',
      rrule: 'FREQ=MONTHLY;BYMONTHDAY=3',
    })
    expect(buildRule('2026-07-04', { type: 'yearly' })).toEqual({
      type: 'rrule',
      rrule: 'FREQ=YEARLY;BYMONTH=7;BYMONTHDAY=4',
    })
  })
})

// ---------- 规则字符串读回选项 ----------

describe('把规则字符串读回选项', () => {
  it('生成再读回，结果一样', () => {
    const options: RecurrenceOption[] = [
      { type: 'none' },
      { type: 'daily' },
      { type: 'workday' },
      { type: 'weekly' },
      { type: 'monthly' },
      { type: 'yearly' },
      {
        type: 'custom',
        n: 3,
        unit: 'day',
        end: { type: 'never' },
      },
      {
        type: 'custom',
        n: 2,
        unit: 'week',
        weekdays: ['MO', 'SU'],
        end: { type: 'until', date: '2027-12-31' },
      },
      {
        type: 'custom',
        n: 5,
        unit: 'week',
        weekdays: ['WE'],
        end: { type: 'count', count: 10 },
      },
      {
        type: 'custom',
        n: 4,
        unit: 'month',
        end: { type: 'count', count: 2 },
      },
      {
        type: 'custom',
        n: 4,
        unit: 'year',
        end: { type: 'until', date: '2036-02-29' },
      },
    ]
    for (const option of options) {
      const rule = buildRule('2024-02-29', option)
      if (option.type === 'none') {
        expect(rule).toEqual({ type: 'none' })
        continue
      }
      expect(rule.type).toBe('rrule')
      if (rule.type !== 'rrule') throw new Error('unreachable')
      const parsed = parseRule(rule.rrule)
      expect(parsed).toEqual(option)
      expect(buildRule('2024-02-29', parsed)).toEqual(rule)
    }
  })

  it('兼容 docs/04 里没有 WKST 的例子', () => {
    const parsed = parseRule('FREQ=WEEKLY;BYDAY=TU;UNTIL=20270101')
    expect(parsed).toEqual({
      type: 'custom',
      n: 1,
      unit: 'week',
      weekdays: ['TU'],
      end: { type: 'until', date: '2027-01-01' },
    })
    expect(
      expandOccurrences(
        '2026-12-15',
        { type: 'rrule', rrule: 'FREQ=WEEKLY;BYDAY=TU;UNTIL=20270101' },
        [],
        '2026-12-01',
        '2027-01-31',
      ).map((item) => item.date),
    ).toEqual(['2026-12-15', '2026-12-22', '2026-12-29'])
  })

  it('不支持的字段、带时间的 UNTIL、未知频率都报错，不猜', () => {
    const badRules = [
      'FREQ=WEEKLY;BYSETPOS=1;BYDAY=MO,TU;WKST=MO',
      'FREQ=DAILY;BYHOUR=9',
      'FREQ=DAILY;UNTIL=20270101T000000Z',
      'FREQ=DAILY;UNTIL=2027-01-01',
      'FREQ=HOURLY',
      'FREQ=WEEKLY;BYDAY=TU;WKST=SU',
      'FREQ=WEEKLY;WKST=MO',
      'FREQ=WEEKLY;BYDAY=XX;WKST=MO',
      'FREQ=WEEKLY;BYDAY=TU,TU;WKST=MO',
      'FREQ=MONTHLY',
      'FREQ=MONTHLY;BYMONTHDAY=0',
      'FREQ=MONTHLY;BYMONTHDAY=32',
      'FREQ=YEARLY;BYMONTH=13;BYMONTHDAY=1',
      'FREQ=YEARLY;BYMONTHDAY=1',
      'FREQ=DAILY;COUNT=3;UNTIL=20270101',
      'FREQ=DAILY;COUNT=0',
      'FREQ=DAILY;COUNT=1000',
      'FREQ=DAILY;INTERVAL=0',
      'FREQ=DAILY;INTERVAL=100',
      'FREQ=DAILY;BYDAY=TU',
      'FREQ=MONTHLY;BYDAY=TU',
      'FREQ=DAILY;UNTIL=20270230',
      'FREQ=DAILY;UNKNOWN=1',
      'FREQ=DAILY;;',
      '',
    ]
    for (const rule of badRules) {
      expect(() => parseRule(rule), rule).toThrow()
    }
  })
})

// ---------- 展开：边界与节奏 ----------

describe('展开', () => {
  it('范围含首尾；颠倒返回空；不合法日期报错', () => {
    expect(
      dates('2026-12-15', { type: 'daily' }, '2026-12-15', '2026-12-17'),
    ).toEqual(['2026-12-15', '2026-12-16', '2026-12-17'])
    expect(
      dates('2026-12-15', { type: 'daily' }, '2026-12-20', '2026-12-10'),
    ).toEqual([])
    expect(() =>
      expandOccurrences(
        '2026-12-15',
        buildRule('2026-12-15', { type: 'daily' }),
        [],
        '2026-12-01',
        '2026-12-31',
      ),
    ).not.toThrow()
    for (const [first, start, end] of [
      ['2026-02-30', '2026-12-01', '2026-12-31'],
      ['2026-12-15', '2026-13-01', '2026-12-31'],
      ['2026-12-15', '2026-12-01', '2026-12-32'],
    ]) {
      expect(() =>
        expandOccurrences(
          first,
          { type: 'rrule', rrule: 'FREQ=DAILY' },
          [],
          start,
          end,
        ),
      ).toThrow()
    }
  })

  it('每 2 周选周一和周日（一周从周一开始算，WKST=MO）', () => {
    const option: RecurrenceOption = {
      type: 'custom',
      n: 2,
      unit: 'week',
      weekdays: ['MO', 'SU'],
      end: { type: 'never' },
    }
    expect(
      dates('2026-12-01', option, '2026-12-01', '2026-12-31'),
    ).toEqual(['2026-12-06', '2026-12-14', '2026-12-20', '2026-12-28'])
    expect(
      dates('2026-12-01', option, '2026-12-01', '2027-01-31'),
    ).toEqual([
      '2026-12-06',
      '2026-12-14',
      '2026-12-20',
      '2026-12-28',
      '2027-01-03',
      '2027-01-11',
      '2027-01-17',
      '2027-01-25',
      '2027-01-31',
    ])
  })

  it('首次日期不符合规则时不额外多出一次，从第一次符合的日子开始', () => {
    const first = '2026-12-02' // 周三
    const option: RecurrenceOption = {
      type: 'custom',
      n: 1,
      unit: 'week',
      weekdays: ['TU'],
      end: { type: 'never' },
    }
    expect(dates(first, option, '2026-12-01', '2026-12-31')).toEqual([
      '2026-12-08',
      '2026-12-15',
      '2026-12-22',
      '2026-12-29',
    ])
    expect(firstOccurrence(first, buildRule(first, option))).toBe('2026-12-08')

    const multiFirst = '2026-12-01' // 周二，不在周一/周日里
    expect(
      firstOccurrence(
        multiFirst,
        buildRule(multiFirst, {
          type: 'custom',
          n: 2,
          unit: 'week',
          weekdays: ['MO', 'SU'],
          end: { type: 'never' },
        }),
      ),
    ).toBe('2026-12-06')
  })

  it('首次真正发生日期：none、工作日、每天、结束条件', () => {
    expect(firstOccurrence('2026-12-15', buildRule('2026-12-15', { type: 'none' }))).toBe(
      '2026-12-15',
    )
    expect(
      firstOccurrence(
        '2026-12-19', // 周六
        buildRule('2026-12-19', { type: 'workday' }),
      ),
    ).toBe('2026-12-21')
    expect(
      firstOccurrence('2026-12-15', buildRule('2026-12-15', { type: 'daily' })),
    ).toBe('2026-12-15')
    expect(
      firstOccurrence(
        '2026-12-15',
        {
          type: 'rrule',
          rrule: 'FREQ=WEEKLY;BYDAY=TU;WKST=MO;UNTIL=20261222',
        },
      ),
    ).toBe('2026-12-15')
    expect(
      firstOccurrence(
        '2026-12-16',
        {
          type: 'rrule',
          rrule: 'FREQ=WEEKLY;BYDAY=TU;WKST=MO;UNTIL=20261222',
        },
      ),
    ).toBe('2026-12-22')
    expect(
      firstOccurrence(
        '2026-12-16',
        {
          type: 'rrule',
          rrule: 'FREQ=WEEKLY;BYDAY=TU;WKST=MO;UNTIL=20261221',
        },
      ),
    ).toBeNull()
  })

  it('每月 31 日：小月跳过，共 N 次只数真的发生的那些', () => {
    expect(
      dates(
        '2026-01-31',
        {
          type: 'custom',
          n: 1,
          unit: 'month',
          end: { type: 'count', count: 3 },
        },
        '2026-01-01',
        '2026-12-31',
      ),
    ).toEqual(['2026-01-31', '2026-03-31', '2026-05-31'])
    expect(
      dates(
        '2026-01-31',
        {
          type: 'custom',
          n: 1,
          unit: 'month',
          end: { type: 'until', date: '2026-05-30' },
        },
        '2026-01-01',
        '2026-12-31',
      ),
    ).toEqual(['2026-01-31', '2026-03-31'])
    // 从 1 月 31 日起每月跨年
    expect(
      dates('2026-01-31', { type: 'monthly' }, '2026-01-01', '2027-05-31'),
    ).toEqual([
      '2026-01-31',
      '2026-03-31',
      '2026-05-31',
      '2026-07-31',
      '2026-08-31',
      '2026-10-31',
      '2026-12-31',
      '2027-01-31',
      '2027-03-31',
      '2027-05-31',
    ])
  })

  it('2 月 29 日：非闰年跳过；每 4 年、跨年', () => {
    expect(
      dates(
        '2024-02-29',
        {
          type: 'custom',
          n: 4,
          unit: 'year',
          end: { type: 'never' },
        },
        '2024-01-01',
        '2040-12-31',
      ),
    ).toEqual([
      '2024-02-29',
      '2028-02-29',
      '2032-02-29',
      '2036-02-29',
      '2040-02-29',
    ])
    expect(
      dates(
        '2024-02-29',
        {
          type: 'custom',
          n: 1,
          unit: 'year',
          end: { type: 'count', count: 2 },
        },
        '2024-01-01',
        '2040-12-31',
      ),
    ).toEqual(['2024-02-29', '2028-02-29'])
  })

  it('每年 12 月 31 日跨年', () => {
    expect(
      dates('2026-12-31', { type: 'yearly' }, '2026-12-01', '2028-12-31'),
    ).toEqual(['2026-12-31', '2027-12-31', '2028-12-31'])
  })

  it('自定义每月 N 号和每年 N 次', () => {
    expect(
      dates(
        '2026-01-15',
        {
          type: 'custom',
          n: 3,
          unit: 'month',
          end: { type: 'count', count: 3 },
        },
        '2026-01-01',
        '2027-12-31',
      ),
    ).toEqual(['2026-01-15', '2026-04-15', '2026-07-15'])
    expect(
      dates(
        '2026-06-10',
        {
          type: 'custom',
          n: 2,
          unit: 'year',
          end: { type: 'until', date: '2030-06-10' },
        },
        '2026-01-01',
        '2031-12-31',
      ),
    ).toEqual(['2026-06-10', '2028-06-10', '2030-06-10'])
  })

  it('很早以前开始、无次数的规则跳着算，节奏不变', () => {
    expect(
      dates(
        '2016-01-04',
        { type: 'daily' },
        '2026-12-01',
        '2026-12-03',
      ),
    ).toEqual(['2026-12-01', '2026-12-02', '2026-12-03'])
    expect(
      dates(
        '2016-01-12', // 周二
        {
          type: 'custom',
          n: 2,
          unit: 'week',
          weekdays: ['MO', 'SU'],
          end: { type: 'never' },
        },
        '2026-12-07',
        '2026-12-31',
      ),
    ).toEqual(['2026-12-14', '2026-12-20', '2026-12-28'])
    expect(
      dates(
        '2011-01-31',
        {
          type: 'custom',
          n: 3,
          unit: 'month',
          end: { type: 'never' },
        },
        '2027-02-01',
        '2027-12-31',
      ),
    ).toEqual(['2027-07-31', '2027-10-31'])
    expect(
      dates(
        '2012-02-29',
        {
          type: 'custom',
          n: 8,
          unit: 'year',
          end: { type: 'never' },
        },
        '2028-03-01',
        '2040-12-31',
      ),
    ).toEqual(['2036-02-29'])
  })

  it('单次修改：取消、原样带出修改内容、改日期移进移出、指向不存在的日期忽略', () => {
    // 取消不影响共 N 次的计数
    expect(
      dates(
        '2026-12-30',
        {
          type: 'custom',
          n: 1,
          unit: 'day',
          end: { type: 'count', count: 3 },
        },
        '2026-12-01',
        '2027-01-31',
        [{ occurrenceDate: '2026-12-31', action: 'cancel' }],
      ),
    ).toEqual(['2026-12-30', '2027-01-01'])

    // 指向本来不会发生的日期：忽略
    expect(
      dates(R1_FIRST, R1_OPTION, '2026-12-01', '2026-12-31', [
        { occurrenceDate: '2026-12-16', action: 'cancel' },
        {
          occurrenceDate: '2026-12-17',
          action: 'modify',
          patch: { date: '2026-12-18', title: '不该出现' },
        },
      ]),
    ).toEqual(['2026-12-15', '2026-12-22', '2026-12-29'])

    // modify 原样带出修改内容；改到范围外不出现，改到范围内出现
    const movedOut = expandOccurrences(
      R1_FIRST,
      buildRule(R1_FIRST, R1_OPTION),
      [
        {
          occurrenceDate: '2026-12-22',
          action: 'modify',
          patch: { date: '2027-01-05', start_time: '15:00', title: '改期' },
        },
      ],
      '2026-12-01',
      '2026-12-31',
    )
    expect(movedOut.map((item) => item.date)).toEqual([
      '2026-12-15',
      '2026-12-29',
    ])
    const movedIn = expandOccurrences(
      R1_FIRST,
      buildRule(R1_FIRST, R1_OPTION),
      [
        {
          occurrenceDate: '2026-12-22',
          action: 'modify',
          patch: { date: '2026-12-10', start_time: '15:00', title: '改期' },
        },
      ],
      '2026-12-01',
      '2026-12-14',
    )
    expect(movedIn).toEqual([
      {
        originalDate: '2026-12-22',
        date: '2026-12-10',
        patch: { date: '2026-12-10', start_time: '15:00', title: '改期' },
      },
    ])

    // 同一天按实际日期排，再按原来的日期排
    const sameDay = expandOccurrences(
      R1_FIRST,
      buildRule(R1_FIRST, R1_OPTION),
      [
        {
          occurrenceDate: '2026-12-15',
          action: 'modify',
          patch: { date: '2026-12-22' },
        },
      ],
      '2026-12-01',
      '2026-12-31',
    )
    expect(
      sameDay.map((item) => ({ originalDate: item.originalDate, date: item.date })),
    ).toEqual([
      { originalDate: '2026-12-15', date: '2026-12-22' },
      { originalDate: '2026-12-22', date: '2026-12-22' },
      { originalDate: '2026-12-29', date: '2026-12-29' },
    ])
  })

  it('同一次有两条修改、修改内容不合法都报错', () => {
    const rule = buildRule(R1_FIRST, R1_OPTION)
    expect(() =>
      expandOccurrences(
        R1_FIRST,
        rule,
        [
          { occurrenceDate: '2026-12-22', action: 'cancel' },
          { occurrenceDate: '2026-12-22', action: 'modify', patch: {} },
        ],
        '2026-12-01',
        '2026-12-31',
      ),
    ).toThrow(/两条/)
    expect(() =>
      expandOccurrences(
        R1_FIRST,
        rule,
        [{ occurrenceDate: '2026-12-22', action: 'modify' }],
        '2026-12-01',
        '2026-12-31',
      ),
    ).toThrow(/修改内容/)
    expect(() =>
      expandOccurrences(
        R1_FIRST,
        rule,
        [
          {
            occurrenceDate: '2026-12-22',
            action: 'modify',
            patch: { date: '2026-13-01' },
          },
        ],
        '2026-12-01',
        '2026-12-31',
      ),
    ).toThrow(/日期/)
    expect(() =>
      expandOccurrences(
        R1_FIRST,
        rule,
        [{ occurrenceDate: '2026-12-22', action: 'delete' as never }],
        '2026-12-01',
        '2026-12-31',
      ),
    ).toThrow(/cancel/)
  })
})

// ---------- 此次及以后拆成两段 ----------

describe('此次及以后', () => {
  it('从第一次就拆：前一段为空，后一段保留原规则', () => {
    const rule = buildRule(R1_FIRST, R1_OPTION)
    const split = splitRecurrence(R1_FIRST, rule, R1_FIRST)
    expect(split.before).toBeNull()
    expect(split.after).toEqual({ firstDate: R1_FIRST, rule })
  })

  it('拆的那天不是真会发生的日子（或早于首次日期）报错', () => {
    const rule = buildRule(R1_FIRST, R1_OPTION)
    expect(() => splitRecurrence(R1_FIRST, rule, '2026-12-16')).toThrow(
      /不是.*发生/,
    )
    expect(() => splitRecurrence(R1_FIRST, rule, '2026-12-01')).toThrow(
      /不是.*发生/,
    )
    expect(() =>
      splitRecurrence(
        '2026-12-30',
        buildRule('2026-12-30', {
          type: 'custom',
          n: 1,
          unit: 'day',
          end: { type: 'count', count: 2 },
        }),
        '2027-01-01',
      ),
    ).toThrow(/不是.*发生/)
  })

  it('none 从第一次拆', () => {
    const rule = buildRule('2026-12-15', { type: 'none' })
    expect(splitRecurrence('2026-12-15', rule, '2026-12-15')).toEqual({
      before: null,
      after: { firstDate: '2026-12-15', rule: { type: 'none' } },
    })
    expect(() => splitRecurrence('2026-12-15', rule, '2026-12-16')).toThrow()
  })

  it('有共 N 次时两段加起来还是 N 次', () => {
    const first = '2026-12-30'
    const rule = buildRule(first, {
      type: 'custom',
      n: 1,
      unit: 'day',
      end: { type: 'count', count: 5 },
    })
    const split = splitRecurrence(first, rule, '2027-01-01')
    expect(split.before).not.toBeNull()
    if (!split.before) throw new Error('unreachable')
    expect(
      expandOccurrences(
        split.before.firstDate,
        split.before.rule,
        [],
        '2026-12-01',
        '2027-01-31',
      ).map((item) => item.date),
    ).toEqual(['2026-12-30', '2026-12-31'])
    expect(
      expandOccurrences(
        split.after.firstDate,
        split.after.rule,
        [],
        '2026-12-01',
        '2027-01-31',
      ).map((item) => item.date),
    ).toEqual(['2027-01-01', '2027-01-02', '2027-01-03'])
    const afterParsed = parseRule(
      split.after.rule.type === 'rrule' ? split.after.rule.rrule : '',
    )
    expect(afterParsed).toEqual({
      type: 'custom',
      n: 1,
      unit: 'day',
      end: { type: 'count', count: 3 },
    })

    // 每月 31 日：前一段只数真的发生的次数
    const monthlyFirst = '2026-01-31'
    const monthlyRule = buildRule(monthlyFirst, {
      type: 'custom',
      n: 1,
      unit: 'month',
      end: { type: 'count', count: 4 },
    })
    const monthlySplit = splitRecurrence(monthlyFirst, monthlyRule, '2026-05-31')
    expect(monthlySplit.before).not.toBeNull()
    if (!monthlySplit.before) throw new Error('unreachable')
    expect(
      expandOccurrences(
        monthlySplit.before.firstDate,
        monthlySplit.before.rule,
        [],
        '2026-01-01',
        '2026-12-31',
      ).map((item) => item.date),
    ).toEqual(['2026-01-31', '2026-03-31'])
    expect(
      expandOccurrences(
        monthlySplit.after.firstDate,
        monthlySplit.after.rule,
        [],
        '2026-01-01',
        '2026-12-31',
      ).map((item) => item.date),
    ).toEqual(['2026-05-31', '2026-07-31'])

    // 从第一次就拆且共 N 次：后一段次数不减
    const firstSplit = splitRecurrence(first, rule, first)
    expect(firstSplit.before).toBeNull()
    expect(firstSplit.after.firstDate).toBe(first)
    expect(
      expandOccurrences(
        firstSplit.after.firstDate,
        firstSplit.after.rule,
        [],
        '2026-12-01',
        '2027-01-31',
      ).map((item) => item.date),
    ).toEqual([
      '2026-12-30',
      '2026-12-31',
      '2027-01-01',
      '2027-01-02',
      '2027-01-03',
    ])
  })

  it('有结束日期时前一段结束在前一天，后一段保留结束日期', () => {
    const first = '2026-12-01'
    const option: RecurrenceOption = {
      type: 'custom',
      n: 2,
      unit: 'week',
      weekdays: ['MO', 'SU'],
      end: { type: 'until', date: '2027-01-31' },
    }
    const rule = buildRule(first, option)
    const split = splitRecurrence(first, rule, '2026-12-20')
    expect(split.before).not.toBeNull()
    if (!split.before) throw new Error('unreachable')
    expect(
      expandOccurrences(
        split.before.firstDate,
        split.before.rule,
        [],
        first,
        '2027-03-31',
      ).map((item) => item.date),
    ).toEqual(['2026-12-06', '2026-12-14'])
    expect(
      expandOccurrences(
        split.after.firstDate,
        split.after.rule,
        [],
        first,
        '2027-03-31',
      ).map((item) => item.date),
    ).toEqual([
      '2026-12-20',
      '2026-12-28',
      '2027-01-03',
      '2027-01-11',
      '2027-01-17',
      '2027-01-25',
      '2027-01-31',
    ])
  })

  it('不改时间只拆开，两段合起来展开和拆之前完全一样', () => {
    const cases: Array<{
      first: string
      option: RecurrenceOption
      split: string
      start: string
      end: string
    }> = [
      {
        first: '2026-12-01',
        option: {
          type: 'custom',
          n: 2,
          unit: 'week',
          weekdays: ['MO', 'SU'],
          end: { type: 'never' },
        },
        split: '2026-12-20',
        start: '2026-12-01',
        end: '2027-03-31',
      },
      {
        first: '2026-01-31',
        option: {
          type: 'custom',
          n: 1,
          unit: 'month',
          end: { type: 'never' },
        },
        split: '2026-07-31',
        start: '2026-01-01',
        end: '2027-12-31',
      },
      {
        first: '2024-02-29',
        option: {
          type: 'custom',
          n: 1,
          unit: 'year',
          end: { type: 'never' },
        },
        split: '2028-02-29',
        start: '2024-01-01',
        end: '2040-12-31',
      },
    ]
    for (const item of cases) {
      const rule = buildRule(item.first, item.option)
      const original = expandOccurrences(
        item.first,
        rule,
        [],
        item.start,
        item.end,
      ).map((entry) => ({ originalDate: entry.originalDate, date: entry.date }))
      const split = splitRecurrence(item.first, rule, item.split)
      const combined = [
        ...(split.before
          ? expandOccurrences(
              split.before.firstDate,
              split.before.rule,
              [],
              item.start,
              item.end,
            )
          : []),
        ...expandOccurrences(
          split.after.firstDate,
          split.after.rule,
          [],
          item.start,
          item.end,
        ),
      ]
        .map((entry) => ({ originalDate: entry.originalDate, date: entry.date }))
        .sort((a, b) =>
          a.date === b.date
            ? a.originalDate < b.originalDate
              ? -1
              : 1
            : a.date < b.date
              ? -1
              : 1,
        )
      expect(combined).toEqual(original)
    }
  })
})

// ---------- 对照测试：不依赖 rrule 的笨函数 ----------

function createRng(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function randomInt(rng: () => number, min: number, max: number): number {
  return min + Math.floor(rng() * (max - min + 1))
}

function randomDate(
  rng: () => number,
  minYear: number,
  maxYear: number,
): string {
  const year = randomInt(rng, minYear, maxYear)
  const month = randomInt(rng, 1, 12)
  const day = randomInt(rng, 1, daysInMonth(year, month))
  return formatDate(year, month, day)
}

function randomOption(
  rng: () => number,
  firstDate: string,
): RecurrenceOption {
  const kind = randomInt(rng, 0, 10)
  if (kind === 0) return { type: 'none' }
  if (kind === 1) return { type: 'daily' }
  if (kind === 2) return { type: 'workday' }
  if (kind === 3) return { type: 'weekly' }
  if (kind === 4) return { type: 'monthly' }
  if (kind === 5) return { type: 'yearly' }

  const unit =
    kind === 6
      ? 'day'
      : kind === 7
        ? 'week'
        : kind === 8
          ? 'month'
          : 'year'
  const n = rng() < 0.15 ? randomInt(rng, 1, 99) : randomInt(rng, 1, 6)
  let weekdays: Weekday[] | undefined
  if (unit === 'week') {
    const chosen: number[] = []
    for (let index = 0; index < WEEKDAYS.length; index += 1) {
      if (rng() < 0.4) chosen.push(index)
    }
    if (chosen.length === 0) chosen.push(randomInt(rng, 0, 6))
    weekdays = chosen.map((index) => WEEKDAYS[index])
  }
  const endKind = randomInt(rng, 0, 2)
  let end: RecurrenceEnd
  if (endKind === 0) {
    end = { type: 'never' }
  } else if (endKind === 1) {
    end = {
      type: 'until',
      date: addDays(firstDate, randomInt(rng, 0, 4000)),
    }
  } else {
    const count =
      rng() < 0.1 ? randomInt(rng, 1, 999) : randomInt(rng, 1, 40)
    end = { type: 'count', count }
  }
  return weekdays
    ? { type: 'custom', n, unit, weekdays, end }
    : { type: 'custom', n, unit, end }
}

function partsOf(date: string): { year: number; month: number; day: number } {
  const parts = parseDateParts(date)
  if (!parts) throw new Error(`非法日期：${date}`)
  return parts
}

function compareParts(
  year: number,
  month: number,
  day: number,
  target: { year: number; month: number; day: number },
): number {
  if (year !== target.year) return year < target.year ? -1 : 1
  if (month !== target.month) return month < target.month ? -1 : 1
  if (day !== target.day) return day < target.day ? -1 : 1
  return 0
}

interface NaivePattern {
  freq: 'none' | 'daily' | 'weekly' | 'monthly' | 'yearly'
  interval: number
  weekdays: number[]
  month: number
  day: number
}

/**
 * 最笨的对照展开函数：完全不用 rrule，从首次日期一天天往后判断。
 * 只用于测试，故意写得很直白。
 */
function naiveBaseDates(
  firstDate: string,
  option: RecurrenceOption,
  rangeStart: string,
  rangeEnd: string,
): string[] {
  if (rangeEnd < firstDate) return []
  const first = partsOf(firstDate)
  const start = partsOf(rangeStart)
  const end = partsOf(rangeEnd)
  const firstWeekday = weekdayIndexMonday(firstDate)

  let pattern: NaivePattern
  let endCondition: RecurrenceEnd = { type: 'never' }
  if (option.type === 'none') {
    pattern = {
      freq: 'none',
      interval: 1,
      weekdays: [],
      month: first.month,
      day: first.day,
    }
  } else if (option.type === 'daily') {
    pattern = {
      freq: 'daily',
      interval: 1,
      weekdays: [],
      month: first.month,
      day: first.day,
    }
  } else if (option.type === 'workday') {
    pattern = {
      freq: 'weekly',
      interval: 1,
      weekdays: [0, 1, 2, 3, 4],
      month: first.month,
      day: first.day,
    }
  } else if (option.type === 'weekly') {
    pattern = {
      freq: 'weekly',
      interval: 1,
      weekdays: [firstWeekday],
      month: first.month,
      day: first.day,
    }
  } else if (option.type === 'monthly') {
    pattern = {
      freq: 'monthly',
      interval: 1,
      weekdays: [],
      month: first.month,
      day: first.day,
    }
  } else if (option.type === 'yearly') {
    pattern = {
      freq: 'yearly',
      interval: 1,
      weekdays: [],
      month: first.month,
      day: first.day,
    }
  } else if (option.unit === 'day') {
    pattern = {
      freq: 'daily',
      interval: option.n,
      weekdays: [],
      month: first.month,
      day: first.day,
    }
  } else if (option.unit === 'week') {
    pattern = {
      freq: 'weekly',
      interval: option.n,
      weekdays: (option.weekdays ?? []).map((code) =>
        WEEKDAYS.indexOf(code),
      ),
      month: first.month,
      day: first.day,
    }
  } else if (option.unit === 'month') {
    pattern = {
      freq: 'monthly',
      interval: option.n,
      weekdays: [],
      month: first.month,
      day: first.day,
    }
  } else {
    pattern = {
      freq: 'yearly',
      interval: option.n,
      weekdays: [],
      month: first.month,
      day: first.day,
    }
  }
  if (option.type === 'custom') endCondition = option.end

  const firstMonthIndex = first.year * 12 + (first.month - 1)
  let endParts = end
  if (endCondition.type === 'until' && endCondition.date < rangeEnd) {
    endParts = partsOf(endCondition.date)
  }
  if (compareParts(first.year, first.month, first.day, endParts) > 0) {
    return []
  }

  const results: string[] = []
  let year = first.year
  let month = first.month
  let day = first.day
  let elapsed = 0
  let matched = 0

  while (compareParts(year, month, day, endParts) <= 0) {
    let match: boolean
    if (pattern.freq === 'none') {
      match = elapsed === 0
    } else if (pattern.freq === 'daily') {
      match = elapsed % pattern.interval === 0
    } else if (pattern.freq === 'weekly') {
      const weekOffset = Math.floor((firstWeekday + elapsed) / 7)
      const weekday = (firstWeekday + elapsed) % 7
      match =
        weekOffset % pattern.interval === 0 &&
        pattern.weekdays.includes(weekday)
    } else if (pattern.freq === 'monthly') {
      const monthOffset = year * 12 + (month - 1) - firstMonthIndex
      match =
        monthOffset >= 0 &&
        monthOffset % pattern.interval === 0 &&
        day === pattern.day
    } else {
      const yearOffset = year - first.year
      match =
        yearOffset >= 0 &&
        yearOffset % pattern.interval === 0 &&
        month === pattern.month &&
        day === pattern.day
    }

    if (match) {
      matched += 1
      if (
        endCondition.type === 'count' &&
        matched > endCondition.count
      ) {
        break
      }
      const afterStart = compareParts(year, month, day, start) >= 0
      const beforeEnd = compareParts(year, month, day, endParts) <= 0
      if (
        afterStart &&
        beforeEnd &&
        compareParts(year, month, day, end) <= 0
      ) {
        results.push(formatDate(year, month, day))
      }
      if (
        endCondition.type === 'count' &&
        matched >= endCondition.count
      ) {
        break
      }
    }

    elapsed += 1
    day += 1
    if (day > daysInMonth(year, month)) {
      day = 1
      month += 1
      if (month > 12) {
        month = 1
        year += 1
      }
    }
  }
  return results
}

describe('对照测试（固定种子随机）', () => {
  it('至少 2000 组规则和范围，展开结果与笨函数完全一样', () => {
    const rng = createRng(0x1a02c0de)
    const total = 2000
    let checked = 0
    for (let index = 0; index < total; index += 1) {
      const firstDate = randomDate(rng, 1990, 2026)
      const option = randomOption(rng, firstDate)
      const rangeStart = randomDate(rng, 2018, 2027)
      const rangeEnd = addDays(rangeStart, randomInt(rng, 0, 900))
      let start = rangeStart
      let end = rangeEnd
      if (rng() < 0.03) {
        start = rangeEnd
        end = rangeStart
      }
      const expected =
        start > end
          ? []
          : naiveBaseDates(firstDate, option, start, end)
      const actual = expandOccurrences(
        firstDate,
        buildRule(firstDate, option),
        [],
        start,
        end,
      ).map((item) => item.date)
      expect(actual, `第 ${index} 组：${firstDate} ${JSON.stringify(option)} ${start}~${end}`).toEqual(
        expected,
      )
      checked += 1
    }
    expect(checked).toBe(total)
  })

  it('至少 200 组带单次修改，与笨函数结果一样', () => {
    const rng = createRng(0x1a02beef)
    for (let index = 0; index < 200; index += 1) {
      const firstDate = randomDate(rng, 2000, 2025)
      const option = randomOption(rng, firstDate)
      const rangeStart = randomDate(rng, 2024, 2027)
      const rangeEnd = addDays(rangeStart, randomInt(rng, 0, 400))
      const baseInRange = naiveBaseDates(
        firstDate,
        option,
        rangeStart,
        rangeEnd,
      )
      const overrides: OccurrenceOverride[] = []
      const used = new Set<string>()
      const pickCount = Math.min(baseInRange.length, randomInt(rng, 0, 3))
      for (let pick = 0; pick < pickCount; pick += 1) {
        const occurrenceDate =
          baseInRange[randomInt(rng, 0, baseInRange.length - 1)]
        if (used.has(occurrenceDate)) continue
        used.add(occurrenceDate)
        if (rng() < 0.4) {
          overrides.push({ occurrenceDate, action: 'cancel' })
        } else {
          const mode = randomInt(rng, 0, 2)
          if (mode === 0) {
            overrides.push({
              occurrenceDate,
              action: 'modify',
              patch: { title: `修改${pick}` },
            })
          } else if (mode === 1) {
            overrides.push({
              occurrenceDate,
              action: 'modify',
              patch: {
                date: addDays(rangeStart, randomInt(rng, 0, 450)),
                start_time: '15:00',
              },
            })
          } else {
            overrides.push({
              occurrenceDate,
              action: 'modify',
              patch: {
                date: addDays(rangeEnd, randomInt(rng, 1, 30)),
              },
            })
          }
        }
      }
      // 再从范围外拿一个真实发生的日期移进范围
      if (rng() < 0.5) {
        const future = naiveBaseDates(
          firstDate,
          option,
          addDays(rangeEnd, 1),
          addDays(rangeEnd, 120),
        )
        if (future.length > 0) {
          const occurrenceDate = future[0]
          if (!used.has(occurrenceDate)) {
            used.add(occurrenceDate)
            overrides.push({
              occurrenceDate,
              action: 'modify',
              patch: {
                date: addDays(rangeStart, randomInt(rng, 0, 60)),
                title: '移进来',
              },
            })
          }
        }
      }

      const expected: Occurrence[] = []
      const overrideMap = new Map(
        overrides.map((override) => [override.occurrenceDate, override]),
      )
      for (const base of baseInRange) {
        const override = overrideMap.get(base)
        if (override) continue
        expected.push({ originalDate: base, date: base })
      }
      for (const override of overrides) {
        const real = naiveBaseDates(
          firstDate,
          option,
          override.occurrenceDate,
          override.occurrenceDate,
        )
        if (real.length === 0) continue
        if (override.action === 'cancel') continue
        const actualDate = override.patch?.date ?? override.occurrenceDate
        if (actualDate >= rangeStart && actualDate <= rangeEnd) {
          expected.push({
            originalDate: override.occurrenceDate,
            date: actualDate,
            patch: override.patch,
          })
        }
      }
      expected.sort((a, b) =>
        a.date === b.date
          ? a.originalDate < b.originalDate
            ? -1
            : a.originalDate > b.originalDate
              ? 1
              : 0
          : a.date < b.date
            ? -1
            : 1,
      )
      const actual = expandOccurrences(
        firstDate,
        buildRule(firstDate, option),
        overrides,
        rangeStart,
        rangeEnd,
      )
      expect(actual).toEqual(expected)
    }
  })

  it('至少 500 组拆成两段，合起来与笨函数结果一样', () => {
    const rng = createRng(0x1a02f00d)
    const total = 500
    let checked = 0
    for (let index = 0; index < total; index += 1) {
      const firstDate = randomDate(rng, 2000, 2025)
      const option = randomOption(rng, firstDate)
      const rule = buildRule(firstDate, option)
      const horizonEnd = addDays(firstDate, 365 * 12)
      const all = naiveBaseDates(firstDate, option, firstDate, horizonEnd)
      expect(all.length).toBeGreaterThan(0)
      const pickIndex =
        rng() < 0.15 ? 0 : randomInt(rng, 0, Math.min(all.length - 1, 8))
      const splitDate = all[pickIndex]
      const split = splitRecurrence(firstDate, rule, splitDate)
      expect(split.before === null).toBe(pickIndex === 0)

      const rangeStartBase = addDays(splitDate, -randomInt(rng, 0, 200))
      const rangeStart =
        rangeStartBase < firstDate ? firstDate : rangeStartBase
      const rangeEnd = addDays(splitDate, randomInt(rng, 0, 400))
      const expected = naiveBaseDates(
        firstDate,
        option,
        rangeStart,
        rangeEnd,
      ).map((date) => ({ originalDate: date, date }))

      const combined = [
        ...(split.before
          ? expandOccurrences(
              split.before.firstDate,
              split.before.rule,
              [],
              rangeStart,
              rangeEnd,
            )
          : []),
        ...expandOccurrences(
          split.after.firstDate,
          split.after.rule,
          [],
          rangeStart,
          rangeEnd,
        ),
      ]
        .map((entry) => ({
          originalDate: entry.originalDate,
          date: entry.date,
        }))
        .sort((a, b) =>
          a.date === b.date
            ? a.originalDate < b.originalDate
              ? -1
              : a.originalDate > b.originalDate
                ? 1
                : 0
            : a.date < b.date
              ? -1
              : 1,
        )
      expect(
        combined,
        `第 ${index} 组：${firstDate} ${JSON.stringify(option)} 拆 ${splitDate}`,
      ).toEqual(expected)
      checked += 1
    }
    expect(checked).toBe(total)
  })
})
