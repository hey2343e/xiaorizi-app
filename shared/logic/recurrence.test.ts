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

  it('R4 每月（31日），没有 31 日的月份改到最后一天', () => {
    expect(
      dates('2026-01-31', { type: 'monthly' }, '2026-01-01', '2026-05-31'),
    ).toEqual([
      '2026-01-31',
      '2026-02-28',
      '2026-03-31',
      '2026-04-30',
      '2026-05-31',
    ])
  })

  it('R5 每年（2月29日），不是闰年改到 2 月 28 日', () => {
    expect(
      dates('2024-02-29', { type: 'yearly' }, '2024-01-01', '2028-12-31'),
    ).toEqual([
      '2024-02-29',
      '2025-02-28',
      '2026-02-28',
      '2027-02-28',
      '2028-02-29',
    ])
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
      rrule: 'FREQ=MONTHLY;INTERVAL=3;BYMONTHDAY=28,29,30,31;BYSETPOS=-1',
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
      rrule: 'FREQ=YEARLY;INTERVAL=4;BYMONTH=2;BYMONTHDAY=28,29;BYSETPOS=-1',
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
      const parsed = parseRule('2024-02-29', rule.rrule)
      expect(parsed).toEqual(option)
      expect(buildRule('2024-02-29', parsed)).toEqual(rule)
    }
  })

  it('兼容 docs/04 里没有 WKST 的例子', () => {
    const parsed = parseRule('2026-12-15', 'FREQ=WEEKLY;BYDAY=TU;UNTIL=20270101')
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
      expect(() => parseRule('2026-12-15', rule), rule).toThrow()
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

  it('每月 31 日：小月改到最后一天，共 N 次只数真的发生的那些', () => {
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
    ).toEqual(['2026-01-31', '2026-02-28', '2026-03-31'])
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
    ).toEqual(['2026-01-31', '2026-02-28', '2026-03-31', '2026-04-30'])
    // 从 1 月 31 日起每月跨年
    expect(
      dates('2026-01-31', { type: 'monthly' }, '2026-01-01', '2027-05-31'),
    ).toEqual([
      '2026-01-31',
      '2026-02-28',
      '2026-03-31',
      '2026-04-30',
      '2026-05-31',
      '2026-06-30',
      '2026-07-31',
      '2026-08-31',
      '2026-09-30',
      '2026-10-31',
      '2026-11-30',
      '2026-12-31',
      '2027-01-31',
      '2027-02-28',
      '2027-03-31',
      '2027-04-30',
      '2027-05-31',
    ])
  })

  it('2 月 29 日：非闰年改到 2 月 28 日；每 4 年、跨年', () => {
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
    ).toEqual(['2024-02-29', '2025-02-28'])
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
    ).toEqual(['2027-04-30', '2027-07-31', '2027-10-31'])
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

  it('有次数的规则跳着算：每天、每周、每月、每年都扣掉已经过的次数，第一周不满一周按实际的算', () => {
    // 每天
    expect(
      dates(
        '2026-01-01',
        {
          type: 'custom',
          n: 2,
          unit: 'day',
          end: { type: 'count', count: 4 },
        },
        '2026-01-04',
        '2026-01-31',
      ),
    ).toEqual(['2026-01-05', '2026-01-07'])
    // 每周第一周不满一周（周一在首次日期之前）
    expect(
      dates(
        '2026-01-01', // 周四
        {
          type: 'custom',
          n: 1,
          unit: 'week',
          weekdays: ['MO', 'FR'],
          end: { type: 'count', count: 5 },
        },
        '2026-01-05',
        '2026-01-31',
      ),
    ).toEqual(['2026-01-05', '2026-01-09', '2026-01-12', '2026-01-16'])
    // 每 2 周 + WKST=MO，第一周同样不满一周
    expect(
      dates(
        '2026-01-01', // 周四，所在周从 2025-12-29 周一开始
        {
          type: 'custom',
          n: 2,
          unit: 'week',
          weekdays: ['MO', 'TH'],
          end: { type: 'count', count: 4 },
        },
        '2026-01-10',
        '2026-02-28',
      ),
    ).toEqual(['2026-01-12', '2026-01-15', '2026-01-26'])
    // 每月 31 日共 999 次：跳到末尾附近
    const monthlyFirst = '2026-01-31'
    const monthlyOption: RecurrenceOption = {
      type: 'custom',
      n: 1,
      unit: 'month',
      end: { type: 'count', count: 999 },
    }
    const monthlyHorizon = addDays(monthlyFirst, 366 * 90)
    const monthlyAll = naiveBaseDates(
      monthlyFirst,
      monthlyOption,
      monthlyFirst,
      monthlyHorizon,
    )
    expect(monthlyAll.length).toBe(999)
    const monthlyLast = monthlyAll[monthlyAll.length - 1]
    expect(
      dates(
        monthlyFirst,
        monthlyOption,
        addDays(monthlyLast, -70),
        addDays(monthlyLast, 70),
      ),
    ).toEqual(
      monthlyAll.filter(
        (date) =>
          date >= addDays(monthlyLast, -70) &&
          date <= addDays(monthlyLast, 70),
      ),
    )
    // 周一到周五共 999 次
    const workdayFirst = '2026-01-01'
    const workdayOption: RecurrenceOption = {
      type: 'custom',
      n: 1,
      unit: 'week',
      weekdays: ['MO', 'TU', 'WE', 'TH', 'FR'],
      end: { type: 'count', count: 999 },
    }
    const workdayHorizon = addDays(workdayFirst, 365 * 6)
    const workdayAll = naiveBaseDates(
      workdayFirst,
      workdayOption,
      workdayFirst,
      workdayHorizon,
    )
    expect(workdayAll.length).toBe(999)
    const workdayLast = workdayAll[workdayAll.length - 1]
    expect(
      dates(
        workdayFirst,
        workdayOption,
        addDays(workdayLast, -20),
        addDays(workdayLast, 20),
      ),
    ).toEqual(
      workdayAll.filter(
        (date) =>
          date >= addDays(workdayLast, -20) &&
          date <= addDays(workdayLast, 20),
      ),
    )
    // 每年（含 2 月 29 日改到 28 日）共 999 次：已经结束的范围直接返回空
    const yearlyFirst = '2024-02-29'
    const yearlyOption: RecurrenceOption = {
      type: 'custom',
      n: 1,
      unit: 'year',
      end: { type: 'count', count: 999 },
    }
    expect(dates(yearlyFirst, yearlyOption, '2024-01-01', '2028-12-31')).toEqual([
      '2024-02-29',
      '2025-02-28',
      '2026-02-28',
      '2027-02-28',
      '2028-02-29',
    ])
    expect(dates(yearlyFirst, yearlyOption, '3040-01-01', '3050-12-31')).toEqual(
      [],
    )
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
      split.after.firstDate,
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
    const monthlySplit = splitRecurrence(monthlyFirst, monthlyRule, '2026-03-31')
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
    ).toEqual(['2026-01-31', '2026-02-28'])
    expect(
      expandOccurrences(
        monthlySplit.after.firstDate,
        monthlySplit.after.rule,
        [],
        '2026-01-01',
        '2026-12-31',
      ).map((item) => item.date),
    ).toEqual(['2026-03-31', '2026-04-30'])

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

// ---------- 第几次多数了一次：写死期望值 ----------

describe('第几次不把早于首次日期的那一次算进去', () => {
  const firstMonthly = '2026-01-15'
  const monthlyRule = 'FREQ=MONTHLY;BYMONTHDAY=10;COUNT=3'
  const ruleObject: RecurrenceRule = { type: 'rrule', rrule: monthlyRule }

  it('每月：从 03-10 拆，前段 02-10，后段 03-10、04-10，后段 COUNT=2', () => {
    const split = splitRecurrence(firstMonthly, ruleObject, '2026-03-10')
    expect(split.before).not.toBeNull()
    if (!split.before) throw new Error('unreachable')
    expect(split.before.rule).toEqual({
      type: 'rrule',
      rrule: 'FREQ=MONTHLY;BYMONTHDAY=10;UNTIL=20260309',
    })
    expect(
      expandOccurrences(
        split.before.firstDate,
        split.before.rule,
        [],
        '2026-01-01',
        '2026-12-31',
      ).map((item) => item.date),
    ).toEqual(['2026-02-10'])
    expect(split.after.rule).toEqual({
      type: 'rrule',
      rrule: 'FREQ=MONTHLY;BYMONTHDAY=10;COUNT=2',
    })
    expect(
      expandOccurrences(
        split.after.firstDate,
        split.after.rule,
        [],
        '2026-01-01',
        '2026-12-31',
      ).map((item) => item.date),
    ).toEqual(['2026-03-10', '2026-04-10'])
  })

  it('每月：从 04-10 拆能拆，后段 COUNT=1', () => {
    const split = splitRecurrence(firstMonthly, ruleObject, '2026-04-10')
    expect(split.before).not.toBeNull()
    if (!split.before) throw new Error('unreachable')
    expect(
      expandOccurrences(
        split.before.firstDate,
        split.before.rule,
        [],
        '2026-01-01',
        '2026-12-31',
      ).map((item) => item.date),
    ).toEqual(['2026-02-10', '2026-03-10'])
    expect(split.after.rule).toEqual({
      type: 'rrule',
      rrule: 'FREQ=MONTHLY;BYMONTHDAY=10;COUNT=1',
    })
    expect(
      expandOccurrences(
        split.after.firstDate,
        split.after.rule,
        [],
        '2026-01-01',
        '2026-12-31',
      ).map((item) => item.date),
    ).toEqual(['2026-04-10'])
  })

  it('每月：从 02-10 拆，前段是 null，后段 COUNT=3', () => {
    const split = splitRecurrence(firstMonthly, ruleObject, '2026-02-10')
    expect(split.before).toBeNull()
    expect(split.after).toEqual({
      firstDate: '2026-02-10',
      rule: ruleObject,
    })
  })

  it('只给 04-10 改名字：04-10 还在并带着修改内容', () => {
    const result = expandOccurrences(
      firstMonthly,
      ruleObject,
      [
        {
          occurrenceDate: '2026-04-10',
          action: 'modify',
          patch: { title: '改了名字' },
        },
      ],
      '2026-02-01',
      '2026-04-30',
    )
    expect(result).toEqual([
      { originalDate: '2026-02-10', date: '2026-02-10' },
      { originalDate: '2026-03-10', date: '2026-03-10' },
      {
        originalDate: '2026-04-10',
        date: '2026-04-10',
        patch: { title: '改了名字' },
      },
    ])
  })

  it('去掉 COUNT，从 02-10 拆，前段是 null', () => {
    const split = splitRecurrence(
      firstMonthly,
      { type: 'rrule', rrule: 'FREQ=MONTHLY;BYMONTHDAY=10' },
      '2026-02-10',
    )
    expect(split.before).toBeNull()
  })

  it('每年：首次 2026-06-01，从 2028-03-10 拆，后段 COUNT=2', () => {
    const first = '2026-06-01'
    const rule: RecurrenceRule = {
      type: 'rrule',
      rrule: 'FREQ=YEARLY;BYMONTH=3;BYMONTHDAY=10;COUNT=3',
    }
    expect(
      expandOccurrences(
        first,
        rule,
        [],
        '2026-01-01',
        '2030-12-31',
      ).map((item) => item.date),
    ).toEqual(['2027-03-10', '2028-03-10', '2029-03-10'])
    const split = splitRecurrence(first, rule, '2028-03-10')
    expect(split.before).not.toBeNull()
    if (!split.before) throw new Error('unreachable')
    expect(
      expandOccurrences(
        split.before.firstDate,
        split.before.rule,
        [],
        '2026-01-01',
        '2030-12-31',
      ).map((item) => item.date),
    ).toEqual(['2027-03-10'])
    expect(split.after.rule).toEqual({
      type: 'rrule',
      rrule: 'FREQ=YEARLY;BYMONTH=3;BYMONTHDAY=10;COUNT=2',
    })
    expect(
      expandOccurrences(
        split.after.firstDate,
        split.after.rule,
        [],
        '2026-01-01',
        '2030-12-31',
      ).map((item) => item.date),
    ).toEqual(['2028-03-10', '2029-03-10'])
  })
})

// ---------- 小月改到最后一天：写死期望值 ----------

function rruleText(rule: RecurrenceRule): string {
  if (rule.type !== 'rrule') throw new Error('这里应该是 rrule 规则')
  return rule.rrule
}

describe('小月改到最后一天（写死期望值）', () => {
  it('1 月 31 日起每月，从 2 月 28 日拆开，后一段 3 月回到 31 日；读回选项再生成不变', () => {
    const first = '2026-01-31'
    const rule = buildRule(first, { type: 'monthly' })
    expect(rule).toEqual({
      type: 'rrule',
      rrule: 'FREQ=MONTHLY;BYMONTHDAY=28,29,30,31;BYSETPOS=-1',
    })
    const split = splitRecurrence(first, rule, '2026-02-28')
    expect(split.before).not.toBeNull()
    if (!split.before) throw new Error('unreachable')
    expect(
      expandOccurrences(
        split.before.firstDate,
        split.before.rule,
        [],
        '2026-01-01',
        '2026-05-31',
      ).map((item) => item.date),
    ).toEqual(['2026-01-31'])
    expect(split.after.firstDate).toBe('2026-02-28')
    const afterDates = expandOccurrences(
      split.after.firstDate,
      split.after.rule,
      [],
      '2026-01-01',
      '2026-05-31',
    ).map((item) => item.date)
    expect(afterDates).toEqual([
      '2026-02-28',
      '2026-03-31',
      '2026-04-30',
      '2026-05-31',
    ])
    const parsed = parseRule(split.after.firstDate, rruleText(split.after.rule))
    expect(parsed).toEqual({ type: 'monthly', monthday: 31 })
    expect(describeRule(split.after.firstDate, parsed)).toBe('每月（31日）')
    const rebuilt = buildRule(split.after.firstDate, parsed)
    expect(rebuilt).toEqual(split.after.rule)
    expect(
      expandOccurrences(
        split.after.firstDate,
        rebuilt,
        [],
        '2026-01-01',
        '2026-05-31',
      ).map((item) => item.date),
    ).toEqual(afterDates)
  })

  it('1 月 31 日起每月、共 3 次：01-31、02-28、03-31', () => {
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
    ).toEqual(['2026-01-31', '2026-02-28', '2026-03-31'])
  })

  it('1 月 29 日、30 日起每月，在平年和闰年的 2 月', () => {
    expect(
      dates('2025-01-30', { type: 'monthly' }, '2025-01-01', '2025-05-31'),
    ).toEqual([
      '2025-01-30',
      '2025-02-28',
      '2025-03-30',
      '2025-04-30',
      '2025-05-30',
    ])
    expect(
      dates('2025-01-29', { type: 'monthly' }, '2025-01-01', '2025-05-31'),
    ).toEqual([
      '2025-01-29',
      '2025-02-28',
      '2025-03-29',
      '2025-04-29',
      '2025-05-29',
    ])
    expect(
      dates('2024-01-30', { type: 'monthly' }, '2024-01-01', '2024-05-31'),
    ).toEqual([
      '2024-01-30',
      '2024-02-29',
      '2024-03-30',
      '2024-04-30',
      '2024-05-30',
    ])
    expect(
      dates('2024-01-29', { type: 'monthly' }, '2024-01-01', '2024-05-31'),
    ).toEqual([
      '2024-01-29',
      '2024-02-29',
      '2024-03-29',
      '2024-04-29',
      '2024-05-29',
    ])
    expect(
      dates('2024-01-31', { type: 'monthly' }, '2024-01-01', '2024-05-31'),
    ).toEqual([
      '2024-01-31',
      '2024-02-29',
      '2024-03-31',
      '2024-04-30',
      '2024-05-31',
    ])
  })

  it('2024-02-29 起每 4 年、每 3 年；2027-02-28 拆开后 2028 年回到 2 月 29 日', () => {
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
          n: 3,
          unit: 'year',
          end: { type: 'never' },
        },
        '2024-01-01',
        '2040-12-31',
      ),
    ).toEqual([
      '2024-02-29',
      '2027-02-28',
      '2030-02-28',
      '2033-02-28',
      '2036-02-29',
      '2039-02-28',
    ])

    const first = '2024-02-29'
    const rule = buildRule(first, { type: 'yearly' })
    expect(rule).toEqual({
      type: 'rrule',
      rrule: 'FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=28,29;BYSETPOS=-1',
    })
    const split = splitRecurrence(first, rule, '2027-02-28')
    expect(split.before).not.toBeNull()
    if (!split.before) throw new Error('unreachable')
    expect(
      expandOccurrences(
        split.before.firstDate,
        split.before.rule,
        [],
        '2024-01-01',
        '2029-12-31',
      ).map((item) => item.date),
    ).toEqual([
      '2024-02-29',
      '2025-02-28',
      '2026-02-28',
    ])
    expect(
      expandOccurrences(
        split.after.firstDate,
        split.after.rule,
        [],
        '2024-01-01',
        '2029-12-31',
      ).map((item) => item.date),
    ).toEqual([
      '2027-02-28',
      '2028-02-29',
      '2029-02-28',
    ])
    const parsed = parseRule(split.after.firstDate, rruleText(split.after.rule))
    expect(parsed).toEqual({ type: 'yearly', monthday: 29 })
    expect(describeRule(split.after.firstDate, parsed)).toBe('每年（2月29日）')
    expect(buildRule(split.after.firstDate, parsed)).toEqual(split.after.rule)

    const every3 = buildRule(first, {
      type: 'custom',
      n: 3,
      unit: 'year',
      end: { type: 'never' },
    })
    const splitEvery3 = splitRecurrence(first, every3, '2027-02-28')
    expect(splitEvery3.before).not.toBeNull()
    expect(
      expandOccurrences(
        splitEvery3.after.firstDate,
        splitEvery3.after.rule,
        [],
        '2024-01-01',
        '2040-12-31',
      ).map((item) => item.date),
    ).toEqual([
      '2027-02-28',
      '2030-02-28',
      '2033-02-28',
      '2036-02-29',
      '2039-02-28',
    ])
  })
})

// ---------- 选项里的 monthday ----------

describe('选项里的 monthday', () => {
  it('生成标准规则字符串，不写 monthday 就用首次日期的几号', () => {
    expect(buildRule('2026-02-28', { type: 'monthly' })).toEqual({
      type: 'rrule',
      rrule: 'FREQ=MONTHLY;BYMONTHDAY=28',
    })
    expect(buildRule('2026-02-28', { type: 'monthly', monthday: 29 })).toEqual({
      type: 'rrule',
      rrule: 'FREQ=MONTHLY;BYMONTHDAY=28,29;BYSETPOS=-1',
    })
    expect(buildRule('2026-02-28', { type: 'monthly', monthday: 30 })).toEqual({
      type: 'rrule',
      rrule: 'FREQ=MONTHLY;BYMONTHDAY=28,29,30;BYSETPOS=-1',
    })
    expect(buildRule('2026-02-28', { type: 'monthly', monthday: 31 })).toEqual({
      type: 'rrule',
      rrule: 'FREQ=MONTHLY;BYMONTHDAY=28,29,30,31;BYSETPOS=-1',
    })
    expect(
      buildRule('2026-02-28', {
        type: 'custom',
        n: 3,
        unit: 'month',
        monthday: 31,
        end: { type: 'never' },
      }),
    ).toEqual({
      type: 'rrule',
      rrule: 'FREQ=MONTHLY;INTERVAL=3;BYMONTHDAY=28,29,30,31;BYSETPOS=-1',
    })
    expect(buildRule('2025-02-28', { type: 'yearly', monthday: 29 })).toEqual({
      type: 'rrule',
      rrule: 'FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=28,29;BYSETPOS=-1',
    })
    expect(
      buildRule('2025-02-28', {
        type: 'custom',
        n: 3,
        unit: 'year',
        monthday: 29,
        end: { type: 'count', count: 2 },
      }),
    ).toEqual({
      type: 'rrule',
      rrule: 'FREQ=YEARLY;INTERVAL=3;BYMONTH=2;BYMONTHDAY=28,29;BYSETPOS=-1;COUNT=2',
    })
  })

  it('首次日期 2 月 28 日、没写 monthday 就是每月 28 日', () => {
    expect(
      dates('2026-02-28', { type: 'monthly' }, '2026-02-01', '2026-04-30'),
    ).toEqual(['2026-02-28', '2026-03-28', '2026-04-28'])
  })

  it('选项文字用原来的几号', () => {
    expect(describeRule('2026-02-28', { type: 'monthly', monthday: 31 })).toBe(
      '每月（31日）',
    )
    expect(describeRule('2026-02-28', { type: 'monthly' })).toBe('每月（28日）')
    expect(describeRule('2025-02-28', { type: 'yearly', monthday: 29 })).toBe(
      '每年（2月29日）',
    )
    expect(describeRule('2026-02-28', { type: 'yearly' })).toBe(
      '每年（2月28日）',
    )
  })

  it('读回选项时，只有和首次日期的几号不一样才带 monthday', () => {
    expect(
      parseRule('2026-02-28', 'FREQ=MONTHLY;BYMONTHDAY=28,29,30,31;BYSETPOS=-1'),
    ).toEqual({ type: 'monthly', monthday: 31 })
    expect(
      parseRule('2026-01-31', 'FREQ=MONTHLY;BYMONTHDAY=28,29,30,31;BYSETPOS=-1'),
    ).toEqual({ type: 'monthly' })
    expect(
      parseRule('2026-02-28', 'FREQ=MONTHLY;BYMONTHDAY=28'),
    ).toEqual({ type: 'monthly' })
    expect(
      parseRule('2024-02-29', 'FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=28,29;BYSETPOS=-1'),
    ).toEqual({ type: 'yearly' })
    expect(
      parseRule('2025-02-28', 'FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=28,29;BYSETPOS=-1'),
    ).toEqual({ type: 'yearly', monthday: 29 })
    expect(
      parseRule(
        '2026-02-28',
        'FREQ=MONTHLY;INTERVAL=3;BYMONTHDAY=28,29,30,31;BYSETPOS=-1;COUNT=5',
      ),
    ).toEqual({
      type: 'custom',
      n: 3,
      unit: 'month',
      monthday: 31,
      end: { type: 'count', count: 5 },
    })
    expect(
      parseRule(
        '2025-02-28',
        'FREQ=YEARLY;INTERVAL=2;BYMONTH=2;BYMONTHDAY=28,29;BYSETPOS=-1;UNTIL=20350228',
      ),
    ).toEqual({
      type: 'custom',
      n: 2,
      unit: 'year',
      monthday: 29,
      end: { type: 'until', date: '2035-02-28' },
    })
  })

  it('不合法的 monthday 选项报中文错误', () => {
    const badOptions: Array<{ first: string; option: RecurrenceOption }> = [
      { first: '2026-01-30', option: { type: 'monthly', monthday: 31 } },
      { first: '2026-01-31', option: { type: 'monthly', monthday: 31 } },
      { first: '2026-04-30', option: { type: 'monthly', monthday: 29 } },
      { first: '2026-02-28', option: { type: 'monthly', monthday: 28 } },
      { first: '2026-02-28', option: { type: 'monthly', monthday: 32 } },
      { first: '2026-02-28', option: { type: 'monthly', monthday: 0 } },
      { first: '2026-02-28', option: { type: 'monthly', monthday: 1.5 } },
      { first: '2025-02-28', option: { type: 'yearly', monthday: 30 } },
      { first: '2024-02-28', option: { type: 'yearly', monthday: 29 } },
      { first: '2025-04-30', option: { type: 'yearly', monthday: 31 } },
      { first: '2025-02-28', option: { type: 'yearly', monthday: 28 } },
      {
        first: '2026-01-31',
        option: {
          type: 'custom',
          n: 2,
          unit: 'month',
          monthday: 30,
          end: { type: 'never' },
        },
      },
      {
        first: '2026-02-28',
        option: {
          type: 'custom',
          n: 1,
          unit: 'day',
          monthday: 31,
          end: { type: 'never' },
        },
      },
      {
        first: '2026-02-28',
        option: {
          type: 'custom',
          n: 1,
          unit: 'week',
          weekdays: ['MO'],
          monthday: 31,
          end: { type: 'never' },
        },
      },
    ]
    for (const item of badOptions) {
      expect(
        () => buildRule(item.first, item.option),
        `${item.first} ${JSON.stringify(item.option)}`,
      ).toThrow(/[\u4e00-\u9fff]/)
    }
  })
})

// ---------- 规则字符串解析：首次日期与读回 ----------

function expectChineseError(action: () => unknown, message?: string): void {
  try {
    action()
  } catch (error) {
    expect(String(error), message).toMatch(/[\u4e00-\u9fff]/)
    return
  }
  throw new Error(`应该报错：${message ?? ''}`)
}

describe('parseRule 与首次日期', () => {
  it('首次日期不合法就报错', () => {
    expect(() => parseRule('2026-02-30', 'FREQ=DAILY')).toThrow(/日期/)
    expect(() => parseRule('2026-13-01', 'FREQ=DAILY')).toThrow(/日期/)
  })

  it('按周只有一个星期、没写 INTERVAL 和结束条件：和首次日期一样才是「每周」', () => {
    expect(parseRule('2026-12-15', 'FREQ=WEEKLY;BYDAY=TU')).toEqual({
      type: 'weekly',
    })
    expect(
      parseRule('2026-12-15', 'FREQ=WEEKLY;BYDAY=TU;WKST=MO'),
    ).toEqual({ type: 'weekly' })
    expect(parseRule('2026-12-16', 'FREQ=WEEKLY;BYDAY=TU')).toEqual({
      type: 'custom',
      n: 1,
      unit: 'week',
      weekdays: ['TU'],
      end: { type: 'never' },
    })
    expect(
      parseRule('2026-12-15', 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR;WKST=MO'),
    ).toEqual({ type: 'workday' })
    expect(
      parseRule('2026-12-15', 'FREQ=WEEKLY;INTERVAL=1;BYDAY=TU;WKST=MO'),
    ).toEqual({
      type: 'custom',
      n: 1,
      unit: 'week',
      weekdays: ['TU'],
      end: { type: 'never' },
    })
    expect(
      parseRule('2026-12-15', 'FREQ=WEEKLY;BYDAY=TU;UNTIL=20270101'),
    ).toEqual({
      type: 'custom',
      n: 1,
      unit: 'week',
      weekdays: ['TU'],
      end: { type: 'until', date: '2027-01-01' },
    })
  })

  it('能展开却读不回来：多个星期读成自定义、每 1 周、永不结束', () => {
    expect(parseRule('2026-12-15', 'FREQ=WEEKLY;BYDAY=TU,TH')).toEqual({
      type: 'custom',
      n: 1,
      unit: 'week',
      weekdays: ['TU', 'TH'],
      end: { type: 'never' },
    })
    expect(
      parseRule('2026-12-15', 'FREQ=WEEKLY;BYDAY=TU,TH;WKST=MO'),
    ).toEqual({
      type: 'custom',
      n: 1,
      unit: 'week',
      weekdays: ['TU', 'TH'],
      end: { type: 'never' },
    })
  })

  it('每月、每年（包括自定义）和首次日期对不上就报中文错误', () => {
    expect(() =>
      parseRule('2026-01-15', 'FREQ=MONTHLY;BYMONTHDAY=10'),
    ).toThrow(/对不上/)
    expect(() =>
      parseRule(
        '2026-01-15',
        'FREQ=MONTHLY;BYMONTHDAY=28,29,30,31;BYSETPOS=-1',
      ),
    ).toThrow(/对不上/)
    expect(() =>
      parseRule('2026-01-15', 'FREQ=MONTHLY;INTERVAL=2;BYMONTHDAY=10'),
    ).toThrow(/对不上/)
    expect(() =>
      parseRule('2026-02-27', 'FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=28,29;BYSETPOS=-1'),
    ).toThrow(/对不上/)
    expect(() =>
      parseRule('2026-01-16', 'FREQ=YEARLY;INTERVAL=2;BYMONTH=1;BYMONTHDAY=15'),
    ).toThrow(/对不上/)
    expect(
      parseRule('2026-02-28', 'FREQ=MONTHLY;BYMONTHDAY=28,29,30,31;BYSETPOS=-1'),
    ).toEqual({ type: 'monthly', monthday: 31 })
    expect(
      parseRule('2026-01-15', 'FREQ=YEARLY;INTERVAL=2;BYMONTH=1;BYMONTHDAY=15'),
    ).toEqual({
      type: 'custom',
      n: 2,
      unit: 'year',
      end: { type: 'never' },
    })
  })

  it('只认规定的 BYMONTHDAY / BYSETPOS 写法，其他都报中文错误', () => {
    const badRules = [
      'FREQ=MONTHLY;BYMONTHDAY=29',
      'FREQ=MONTHLY;BYMONTHDAY=30',
      'FREQ=MONTHLY;BYMONTHDAY=31',
      'FREQ=MONTHLY;BYMONTHDAY=28,29',
      'FREQ=MONTHLY;BYMONTHDAY=28,29;BYSETPOS=1',
      'FREQ=MONTHLY;BYMONTHDAY=28,29;BYSETPOS=-2',
      'FREQ=MONTHLY;BYMONTHDAY=28,30;BYSETPOS=-1',
      'FREQ=MONTHLY;BYMONTHDAY=27,28,29;BYSETPOS=-1',
      'FREQ=MONTHLY;BYMONTHDAY=28,29,30,31;BYSETPOS=-1;BYSETPOS=-1',
      'FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=29',
      'FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=28,29',
      'FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=28,29;BYSETPOS=1',
      'FREQ=YEARLY;BYMONTH=3;BYMONTHDAY=28,29;BYSETPOS=-1',
      'FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=28,30;BYSETPOS=-1',
      'FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=30',
      'FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=31',
      'FREQ=YEARLY;BYMONTH=4;BYMONTHDAY=31',
      'FREQ=YEARLY;BYMONTH=6;BYMONTHDAY=31',
      'FREQ=YEARLY;BYMONTH=9;BYMONTHDAY=31',
      'FREQ=YEARLY;BYMONTH=11;BYMONTHDAY=31',
      'FREQ=DAILY;BYSETPOS=-1',
      'FREQ=WEEKLY;BYSETPOS=-1;BYDAY=TU;WKST=MO',
    ]
    for (const rule of badRules) {
      expectChineseError(
        () => parseRule('2026-02-28', rule),
        rule,
      )
    }
    expect(
      parseRule('2026-02-28', 'FREQ=MONTHLY;BYMONTHDAY=28,29;BYSETPOS=-1'),
    ).toEqual({ type: 'monthly', monthday: 29 })
    expect(
      parseRule('2026-02-28', 'FREQ=MONTHLY;BYMONTHDAY=28,29,30;BYSETPOS=-1'),
    ).toEqual({ type: 'monthly', monthday: 30 })
    expect(
      parseRule('2026-02-28', 'FREQ=MONTHLY;BYMONTHDAY=28,29,30,31;BYSETPOS=-1'),
    ).toEqual({ type: 'monthly', monthday: 31 })
    expect(
      parseRule('2025-02-28', 'FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=28,29;BYSETPOS=-1'),
    ).toEqual({ type: 'yearly', monthday: 29 })
  })
})

describe('parseRule 读得回来就能用 buildRule 展开回去', () => {
  it('按周、每月、每年读回后重新生成，展开结果和原字符串一样；拆开两段也读得回来', () => {
    const cases: Array<{ first: string; rrule: string }> = [
      { first: '2026-12-15', rrule: 'FREQ=DAILY' },
      { first: '2026-12-15', rrule: 'FREQ=WEEKLY;BYDAY=TU' },
      { first: '2026-12-15', rrule: 'FREQ=WEEKLY;BYDAY=TU;WKST=MO' },
      { first: '2026-12-16', rrule: 'FREQ=WEEKLY;BYDAY=TU' },
      { first: '2026-12-15', rrule: 'FREQ=WEEKLY;BYDAY=TU,TH' },
      {
        first: '2026-12-01',
        rrule: 'FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,SU;WKST=MO;COUNT=5',
      },
      {
        first: '2026-12-19',
        rrule: 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR;WKST=MO',
      },
      { first: '2026-12-15', rrule: 'FREQ=MONTHLY;BYMONTHDAY=15' },
      {
        first: '2026-02-28',
        rrule: 'FREQ=MONTHLY;INTERVAL=3;BYMONTHDAY=28,29,30,31;BYSETPOS=-1',
      },
      {
        first: '2026-02-28',
        rrule: 'FREQ=MONTHLY;BYMONTHDAY=28,29;BYSETPOS=-1;UNTIL=20271231',
      },
      { first: '2026-12-15', rrule: 'FREQ=YEARLY;BYMONTH=12;BYMONTHDAY=15' },
      {
        first: '2026-02-28',
        rrule: 'FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=28,29;BYSETPOS=-1',
      },
      {
        first: '2025-02-28',
        rrule: 'FREQ=YEARLY;INTERVAL=2;BYMONTH=2;BYMONTHDAY=28,29;BYSETPOS=-1;COUNT=4',
      },
    ]
    for (const item of cases) {
      const rule: RecurrenceRule = { type: 'rrule', rrule: item.rrule }
      const parsed = parseRule(item.first, item.rrule)
      const rebuilt = buildRule(item.first, parsed)
      const horizonEnd = addDays(item.first, 365 * 10)
      const original = expandOccurrences(
        item.first,
        rule,
        [],
        item.first,
        horizonEnd,
      ).map((entry) => entry.date)
      expect(
        expandOccurrences(
          item.first,
          rebuilt,
          [],
          item.first,
          horizonEnd,
        ).map((entry) => entry.date),
        item.rrule,
      ).toEqual(original)
      expect(original.length, item.rrule).toBeGreaterThan(0)
      const splitDate = original[Math.min(1, original.length - 1)]
      const split = splitRecurrence(item.first, rule, splitDate)
      if (split.before) {
        const beforeRrule = rruleText(split.before.rule)
        const beforeParsed = parseRule(split.before.firstDate, beforeRrule)
        const beforeRebuilt = buildRule(split.before.firstDate, beforeParsed)
        const beforeEnd = addDays(split.before.firstDate, 365 * 8)
        expect(
          expandOccurrences(
            split.before.firstDate,
            beforeRebuilt,
            [],
            split.before.firstDate,
            beforeEnd,
          ).map((entry) => entry.date),
          `${item.rrule} 前段`,
        ).toEqual(
          expandOccurrences(
            split.before.firstDate,
            split.before.rule,
            [],
            split.before.firstDate,
            beforeEnd,
          ).map((entry) => entry.date),
        )
      }
      const afterRrule = rruleText(split.after.rule)
      const afterParsed = parseRule(split.after.firstDate, afterRrule)
      const afterRebuilt = buildRule(split.after.firstDate, afterParsed)
      const afterEnd = addDays(split.after.firstDate, 365 * 8)
      expect(
        expandOccurrences(
          split.after.firstDate,
          afterRebuilt,
          [],
          split.after.firstDate,
          afterEnd,
        ).map((entry) => entry.date),
        `${item.rrule} 后段`,
      ).toEqual(
        expandOccurrences(
          split.after.firstDate,
          split.after.rule,
          [],
          split.after.firstDate,
          afterEnd,
        ).map((entry) => entry.date),
      )
    }
  })
})

describe('单次修改的错误文字', () => {
  it('修改后的日期不是字符串时报规定的错误', () => {
    const rule = buildRule(R1_FIRST, R1_OPTION)
    for (const badDate of [null, 123]) {
      expect(() =>
        expandOccurrences(
          R1_FIRST,
          rule,
          [
            {
              occurrenceDate: '2026-12-22',
              action: 'modify',
              patch: { date: badDate as never },
            },
          ],
          '2026-12-01',
          '2026-12-31',
        ),
      ).toThrow(/修改后的日期必须是 YYYY-MM-DD 日期字符串/)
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
  const first = partsOf(firstDate)
  const lastDay = daysInMonth(first.year, first.month)
  const isNonLeapFeb28 =
    first.month === 2 &&
    first.day === 28 &&
    daysInMonth(first.year, 2) === 28
  if (kind === 0) return { type: 'none' }
  if (kind === 1) return { type: 'daily' }
  if (kind === 2) return { type: 'workday' }
  if (kind === 3) return { type: 'weekly' }
  if (kind === 4) {
    if (first.day === lastDay && first.day < 31 && rng() < 0.5) {
      return {
        type: 'monthly',
        monthday: randomInt(rng, first.day + 1, 31),
      }
    }
    return { type: 'monthly' }
  }
  if (kind === 5) {
    if (isNonLeapFeb28 && rng() < 0.5) {
      return { type: 'yearly', monthday: 29 }
    }
    return { type: 'yearly' }
  }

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
  let monthday: number | undefined
  if (unit === 'week') {
    const chosen: number[] = []
    for (let index = 0; index < WEEKDAYS.length; index += 1) {
      if (rng() < 0.4) chosen.push(index)
    }
    if (chosen.length === 0) chosen.push(randomInt(rng, 0, 6))
    weekdays = chosen.map((index) => WEEKDAYS[index])
  } else if (
    unit === 'month' &&
    first.day === lastDay &&
    first.day < 31 &&
    rng() < 0.4
  ) {
    monthday = randomInt(rng, first.day + 1, 31)
  } else if (unit === 'year' && isNonLeapFeb28 && rng() < 0.4) {
    monthday = 29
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
  if (weekdays) {
    return monthday !== undefined
      ? { type: 'custom', n, unit, weekdays, monthday, end }
      : { type: 'custom', n, unit, weekdays, end }
  }
  return monthday !== undefined
    ? { type: 'custom', n, unit, monthday, end }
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
      day: option.monthday ?? first.day,
    }
  } else if (option.type === 'yearly') {
    pattern = {
      freq: 'yearly',
      interval: 1,
      weekdays: [],
      month: first.month,
      day: option.monthday ?? first.day,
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
      day: option.monthday ?? first.day,
    }
  } else {
    pattern = {
      freq: 'yearly',
      interval: option.n,
      weekdays: [],
      month: first.month,
      day: option.monthday ?? first.day,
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
        day === Math.min(pattern.day, daysInMonth(year, month))
    } else {
      const yearOffset = year - first.year
      match =
        yearOffset >= 0 &&
        yearOffset % pattern.interval === 0 &&
        month === pattern.month &&
        day === Math.min(pattern.day, daysInMonth(year, pattern.month))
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

function sortOccurrenceList(list: Occurrence[]): Occurrence[] {
  return [...list].sort((a, b) =>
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
}

function naiveExpectedWithOverrides(
  firstDate: string,
  option: RecurrenceOption,
  overrides: readonly OccurrenceOverride[],
  rangeStart: string,
  rangeEnd: string,
): Occurrence[] {
  const baseInRange = naiveBaseDates(firstDate, option, rangeStart, rangeEnd)
  const overrideMap = new Map(
    overrides.map((override) => [override.occurrenceDate, override]),
  )
  const expected: Occurrence[] = []
  for (const base of baseInRange) {
    if (overrideMap.has(base)) continue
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
  return sortOccurrenceList(expected)
}

function countHorizonDays(
  unit: 'day' | 'week' | 'month' | 'year',
  n: number,
  count: number,
): number {
  if (unit === 'day') return n * count + 30
  if (unit === 'week') return n * 7 * count + 90
  if (unit === 'month') return n * 31 * count + 450
  return n * 366 * count + 1800
}

function randomCountOption(
  rng: () => number,
  firstDate: string,
  unit: 'day' | 'week' | 'month' | 'year',
): RecurrenceOption {
  const first = partsOf(firstDate)
  const lastDay = daysInMonth(first.year, first.month)
  const isNonLeapFeb28 =
    first.month === 2 &&
    first.day === 28 &&
    daysInMonth(first.year, 2) === 28
  const n =
    unit === 'day'
      ? randomInt(rng, 1, 10)
      : unit === 'week'
        ? randomInt(rng, 1, 5)
        : randomInt(rng, 1, 4)
  const count = unit === 'year' ? randomInt(rng, 1, 12) : randomInt(rng, 1, 20)
  if (unit === 'week') {
    const chosen: number[] = []
    for (let index = 0; index < WEEKDAYS.length; index += 1) {
      if (rng() < 0.35) chosen.push(index)
    }
    if (chosen.length === 0) chosen.push(randomInt(rng, 0, 6))
    return {
      type: 'custom',
      n,
      unit,
      weekdays: chosen.map((index) => WEEKDAYS[index]),
      end: { type: 'count', count },
    }
  }
  if (unit === 'month' && first.day === lastDay && first.day < 31 && rng() < 0.4) {
    return {
      type: 'custom',
      n,
      unit,
      monthday: randomInt(rng, first.day + 1, 31),
      end: { type: 'count', count },
    }
  }
  if (unit === 'year' && isNonLeapFeb28 && rng() < 0.4) {
    return {
      type: 'custom',
      n,
      unit,
      monthday: 29,
      end: { type: 'count', count },
    }
  }
  return { type: 'custom', n, unit, end: { type: 'count', count } }
}

// ---------- 直接写字符串的笨函数（自己拆字符串，不用 recurrence.ts） ----------

const NAIVE_WEEKDAYS = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'] as const

interface NaiveDirectPattern {
  freq: 'DAILY' | 'WEEKLY' | 'MONTHLY' | 'YEARLY'
  interval: number
  weekdays: number[]
  month: number
  day: number
  untilDate: string | null
  count: number | null
}

function naiveParseDirectRule(rrule: string): NaiveDirectPattern {
  const fields = new Map<string, string>()
  for (const token of rrule.split(';')) {
    const eq = token.indexOf('=')
    fields.set(token.slice(0, eq), token.slice(eq + 1))
  }
  const freq = fields.get('FREQ') as NaiveDirectPattern['freq']
  const interval = fields.has('INTERVAL') ? Number(fields.get('INTERVAL')) : 1
  let weekdays: number[] = []
  if (fields.has('BYDAY')) {
    weekdays = (fields.get('BYDAY') ?? '')
      .split(',')
      .map((code) => NAIVE_WEEKDAYS.indexOf(code as (typeof NAIVE_WEEKDAYS)[number]))
      .sort((a, b) => a - b)
  }
  let month = 1
  let day = 1
  if (freq === 'MONTHLY' || freq === 'YEARLY') {
    if (freq === 'YEARLY') month = Number(fields.get('BYMONTH'))
    const rawDays = (fields.get('BYMONTHDAY') ?? '').split(',').map(Number)
    day =
      fields.get('BYSETPOS') === '-1'
        ? Math.max(...rawDays)
        : (rawDays[0] ?? 1)
  }
  let untilDate: string | null = null
  if (fields.has('UNTIL')) {
    const raw = fields.get('UNTIL') ?? ''
    untilDate = formatDate(
      Number(raw.slice(0, 4)),
      Number(raw.slice(4, 6)),
      Number(raw.slice(6, 8)),
    )
  }
  const count = fields.has('COUNT') ? Number(fields.get('COUNT')) : null
  return { freq, interval, weekdays, month, day, untilDate, count }
}

function naiveDirectDates(
  firstDate: string,
  rrule: string,
  rangeStart: string,
  rangeEnd: string,
): string[] {
  if (rangeEnd < firstDate) return []
  const rule = naiveParseDirectRule(rrule)
  const first = partsOf(firstDate)
  const start = partsOf(rangeStart)
  const end = partsOf(rangeEnd)
  const firstWeekday = weekdayIndexMonday(firstDate)
  const firstMonthIndex = first.year * 12 + (first.month - 1)
  let scanEnd = end
  if (
    rule.untilDate !== null &&
    compareParts(
      partsOf(rule.untilDate).year,
      partsOf(rule.untilDate).month,
      partsOf(rule.untilDate).day,
      end,
    ) < 0
  ) {
    const until = partsOf(rule.untilDate)
    scanEnd = until
  }
  if (compareParts(first.year, first.month, first.day, scanEnd) > 0) return []

  const results: string[] = []
  let year = first.year
  let month = first.month
  let day = first.day
  let elapsed = 0
  let matched = 0
  while (compareParts(year, month, day, scanEnd) <= 0) {
    let match: boolean
    if (rule.freq === 'DAILY') {
      match = elapsed % rule.interval === 0
    } else if (rule.freq === 'WEEKLY') {
      const weekOffset = Math.floor((firstWeekday + elapsed) / 7)
      const weekday = (firstWeekday + elapsed) % 7
      match =
        weekOffset % rule.interval === 0 && rule.weekdays.includes(weekday)
    } else if (rule.freq === 'MONTHLY') {
      const monthOffset = year * 12 + (month - 1) - firstMonthIndex
      match =
        monthOffset >= 0 &&
        monthOffset % rule.interval === 0 &&
        day === Math.min(rule.day, daysInMonth(year, month))
    } else {
      const yearOffset = year - first.year
      match =
        yearOffset >= 0 &&
        yearOffset % rule.interval === 0 &&
        month === rule.month &&
        day === Math.min(rule.day, daysInMonth(year, rule.month))
    }
    if (match) {
      matched += 1
      if (rule.count !== null && matched > rule.count) break
      if (
        compareParts(year, month, day, start) >= 0 &&
        compareParts(year, month, day, end) <= 0
      ) {
        results.push(formatDate(year, month, day))
      }
      if (rule.count !== null && matched >= rule.count) break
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

function directHorizonEnd(
  firstDate: string,
  pattern: NaiveDirectPattern,
): string {
  if (pattern.untilDate !== null) {
    return pattern.untilDate < firstDate ? firstDate : pattern.untilDate
  }
  const baseCount = pattern.count ?? 3
  let days: number
  if (pattern.freq === 'DAILY') {
    days = pattern.interval * baseCount + 20
  } else if (pattern.freq === 'WEEKLY') {
    days = pattern.interval * 7 * baseCount + 150
  } else if (pattern.freq === 'MONTHLY') {
    days = pattern.interval * 31 * baseCount + 550
  } else {
    days = pattern.interval * 366 * baseCount + 2000
  }
  return addDays(firstDate, days)
}

function randomDirectRule(rng: () => number): {
  firstDate: string
  rrule: string
} {
  const firstDate = randomDate(rng, 2018, 2026)
  const roll = randomInt(rng, 0, 19)
  const freq =
    roll === 0 ? 'DAILY' : roll <= 5 ? 'WEEKLY' : roll <= 12 ? 'MONTHLY' : 'YEARLY'
  const tokens: string[] = [`FREQ=${freq}`]
  if (freq === 'WEEKLY') {
    if (rng() < 0.65) {
      const interval = rng() < 0.5 ? 1 : randomInt(rng, 2, 4)
      tokens.push(`INTERVAL=${interval}`)
    }
    const size = randomInt(rng, 1, 4)
    const chosen = new Set<number>()
    while (chosen.size < size) chosen.add(randomInt(rng, 0, 6))
    const sorted = [...chosen].sort((a, b) => a - b)
    tokens.push(
      `BYDAY=${sorted.map((index) => NAIVE_WEEKDAYS[index]).join(',')}`,
    )
    if (rng() < 0.5) tokens.push('WKST=MO')
  } else if (freq === 'MONTHLY') {
    if (rng() < 0.65) {
      const interval = rng() < 0.5 ? 1 : randomInt(rng, 2, 4)
      tokens.push(`INTERVAL=${interval}`)
    }
    const day =
      rng() < 0.35 ? randomInt(rng, 29, 31) : randomInt(rng, 1, 28)
    if (day >= 29) {
      const days: number[] = []
      for (let value = 28; value <= day; value += 1) days.push(value)
      tokens.push(`BYMONTHDAY=${days.join(',')}`)
      tokens.push('BYSETPOS=-1')
    } else {
      tokens.push(`BYMONTHDAY=${day}`)
    }
  } else if (freq === 'YEARLY') {
    if (rng() < 0.65) {
      const interval = rng() < 0.5 ? 1 : randomInt(rng, 2, 4)
      tokens.push(`INTERVAL=${interval}`)
    }
    const month = rng() < 0.12 ? 2 : randomInt(rng, 1, 12)
    tokens.push(`BYMONTH=${month}`)
    let day: number
    if (month === 2) {
      day = rng() < 0.5 ? 29 : randomInt(rng, 1, 28)
    } else {
      day = randomInt(rng, 1, daysInMonth(2025, month))
    }
    if (month === 2 && day === 29) {
      tokens.push('BYMONTHDAY=28,29')
      tokens.push('BYSETPOS=-1')
    } else {
      tokens.push(`BYMONTHDAY=${day}`)
    }
  } else if (rng() < 0.5) {
    const interval = rng() < 0.5 ? 1 : randomInt(rng, 2, 9)
    tokens.push(`INTERVAL=${interval}`)
  }
  const endKind = randomInt(rng, 0, 2)
  if (endKind === 1) {
    const until = addDays(
      firstDate,
      randomInt(rng, 365 * 4 + 60, 365 * 8),
    )
    tokens.push(`UNTIL=${until.replaceAll('-', '')}`)
  } else if (endKind === 2) {
    tokens.push(`COUNT=${randomInt(rng, 1, 6)}`)
  }
  return { firstDate, rrule: tokens.join(';') }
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

  it('有次数时范围从首次日期附近和最后一次附近取，每天/每周/每月/每年各有至少 100 组结果不为空', () => {
    const rng = createRng(0x1a02c0de + 1)
    const units = ['day', 'week', 'month', 'year'] as const
    const perUnit = 200
    const nonEmptyByUnit: Record<(typeof units)[number], number> = {
      day: 0,
      week: 0,
      month: 0,
      year: 0,
    }
    const totalByUnit: Record<(typeof units)[number], number> = {
      day: 0,
      week: 0,
      month: 0,
      year: 0,
    }
    for (const unit of units) {
      for (let index = 0; index < perUnit; index += 1) {
        const firstDate = randomDate(rng, 2000, 2025)
        const option = randomCountOption(rng, firstDate, unit)
        const count =
          option.type === 'custom' && option.end.type === 'count'
            ? option.end.count
            : 0
        if (option.type !== 'custom' || option.end.type !== 'count') {
          throw new Error('应该是有次数的自定义规则')
        }
        const horizonEnd = addDays(
          firstDate,
          countHorizonDays(unit, option.n, count),
        )
        const all = naiveBaseDates(firstDate, option, firstDate, horizonEnd)
        expect(
          all.length,
          `${unit} ${firstDate} ${JSON.stringify(option)}`,
        ).toBe(count)
        const last = all[all.length - 1]
        const nearLast = index % 5 < 3
        let rangeStart: string
        let rangeEnd: string
        if (nearLast) {
          rangeStart = addDays(last, -randomInt(rng, 0, 90))
          rangeEnd = addDays(last, randomInt(rng, 0, 90))
        } else {
          rangeStart = addDays(firstDate, randomInt(rng, -20, 20))
          rangeEnd = addDays(rangeStart, randomInt(rng, 0, 400))
        }
        const expected = all.filter(
          (date) => date >= rangeStart && date <= rangeEnd,
        )
        const actual = expandOccurrences(
          firstDate,
          buildRule(firstDate, option),
          [],
          rangeStart,
          rangeEnd,
        ).map((item) => item.date)
        expect(
          actual,
          `第 ${index} 组 ${unit}：${firstDate} ${JSON.stringify(option)} ${rangeStart}~${rangeEnd}`,
        ).toEqual(expected)
        totalByUnit[unit] += 1
        if (actual.length > 0) nonEmptyByUnit[unit] += 1
      }
      expect(
        nonEmptyByUnit[unit],
        `${unit} 结果不为空的组数`,
      ).toBeGreaterThanOrEqual(100)
    }
    expect(totalByUnit).toEqual({ day: 200, week: 200, month: 200, year: 200 })
  })

  it('至少 1000 组直接写的规则字符串：展开、首次发生、单次修改、拆分都与笨函数比', () => {
    const rng = createRng(0x1a02d1ec)
    const total = 1000
    let checked = 0
    let nonEmpty = 0
    let parseable = 0
    for (let index = 0; index < total; index += 1) {
      const { firstDate, rrule } = randomDirectRule(rng)
      const pattern = naiveParseDirectRule(rrule)
      const horizonEnd = directHorizonEnd(firstDate, pattern)
      const all = naiveDirectDates(firstDate, rrule, firstDate, horizonEnd)
      expect(
        all.length,
        `第 ${index} 组：${firstDate} ${rrule}`,
      ).toBeGreaterThan(0)
      const last = all[all.length - 1]
      const rule: RecurrenceRule = { type: 'rrule', rrule }

      expect(
        firstOccurrence(firstDate, rule),
        `首次发生 第 ${index} 组：${firstDate} ${rrule}`,
      ).toBe(all[0])

      let rangeStart: string
      let rangeEnd: string
      const mode = randomInt(rng, 0, 2)
      if (mode === 0) {
        rangeStart = addDays(firstDate, -randomInt(rng, 0, 40))
        rangeEnd = addDays(last, randomInt(rng, 0, 60))
      } else if (mode === 1) {
        rangeStart = addDays(last, -randomInt(rng, 0, 180))
        rangeEnd = addDays(last, randomInt(rng, 0, 60))
      } else {
        const picked = all[randomInt(rng, 0, all.length - 1)]
        rangeStart = addDays(picked, -randomInt(rng, 0, 30))
        rangeEnd = addDays(last, randomInt(rng, 0, 60))
      }
      if (
        pattern.untilDate === null &&
        pattern.count === null &&
        rangeEnd > horizonEnd
      ) {
        rangeEnd = horizonEnd
      }
      const expected = all.filter(
        (date) => date >= rangeStart && date <= rangeEnd,
      )
      const actual = expandOccurrences(
        firstDate,
        rule,
        [],
        rangeStart,
        rangeEnd,
      ).map((item) => item.date)
      expect(
        actual,
        `展开 第 ${index} 组：${firstDate} ${rrule} ${rangeStart}~${rangeEnd}`,
      ).toEqual(expected)
      if (actual.length > 0) nonEmpty += 1

      const occ = all[randomInt(rng, 0, all.length - 1)]
      let override: OccurrenceOverride
      if (rng() < 0.35) {
        override = { occurrenceDate: occ, action: 'cancel' }
      } else {
        const patchKind = randomInt(rng, 0, 2)
        const patch: Record<string, unknown> =
          patchKind === 0
            ? { title: '改名字' }
            : patchKind === 1
              ? {
                  date: addDays(rangeStart, randomInt(rng, 0, 200)),
                  title: '改日期',
                }
              : {
                  date: addDays(rangeEnd, randomInt(rng, 1, 60)),
                  title: '移到范围外',
                }
        override = { occurrenceDate: occ, action: 'modify', patch }
      }
      const expectedWith: Occurrence[] = []
      for (const base of expected) {
        if (base !== occ) expectedWith.push({ originalDate: base, date: base })
      }
      if (override.action === 'modify') {
        const actualDate = override.patch?.date ?? occ
        if (actualDate >= rangeStart && actualDate <= rangeEnd) {
          expectedWith.push({
            originalDate: occ,
            date: actualDate,
            patch: override.patch,
          })
        }
      }
      const actualWith = expandOccurrences(
        firstDate,
        rule,
        [override],
        rangeStart,
        rangeEnd,
      )
      expect(
        actualWith,
        `单次修改 第 ${index} 组：${firstDate} ${rrule} ${JSON.stringify(override)}`,
      ).toEqual(sortOccurrenceList(expectedWith))

      const splitIndex =
        rng() < 0.15 ? 0 : randomInt(rng, 0, all.length - 1)
      const splitDate = all[splitIndex]
      const split = splitRecurrence(firstDate, rule, splitDate)
      expect(
        split.before === null,
        `第 ${index} 组 ${firstDate} ${rrule} 拆 ${splitDate}`,
      ).toBe(splitIndex === 0)
      const splitRangeStart =
        rng() < 0.5
          ? addDays(firstDate, -randomInt(rng, 0, 40))
          : addDays(last, -randomInt(rng, 0, 200))
      let splitRangeEnd = addDays(last, randomInt(rng, 30, 120))
      if (
        pattern.untilDate === null &&
        pattern.count === null &&
        splitRangeEnd > horizonEnd
      ) {
        splitRangeEnd = horizonEnd
      }
      const splitBase = all.filter(
        (date) => date >= splitRangeStart && date <= splitRangeEnd,
      )
      const expectedBefore = splitBase.filter((date) => date < splitDate)
      const expectedAfter = splitBase.filter((date) => date >= splitDate)
      const actualBefore = split.before
        ? expandOccurrences(
            split.before.firstDate,
            split.before.rule,
            [],
            splitRangeStart,
            splitRangeEnd,
          ).map((item) => item.date)
        : []
      const actualAfter = expandOccurrences(
        split.after.firstDate,
        split.after.rule,
        [],
        splitRangeStart,
        splitRangeEnd,
      ).map((item) => item.date)
      expect(
        actualBefore,
        `拆前段 第 ${index} 组：${firstDate} ${rrule} 拆 ${splitDate} ${splitRangeStart}~${splitRangeEnd}`,
      ).toEqual(expectedBefore)
      expect(
        actualAfter,
        `拆后段 第 ${index} 组：${firstDate} ${rrule} 拆 ${splitDate} ${splitRangeStart}~${splitRangeEnd}`,
      ).toEqual(expectedAfter)
      // splitRangeEnd 必须盖住最后一次真正发生的日子
      if (pattern.count !== null || pattern.untilDate !== null) {
        expect(splitRangeEnd >= last).toBe(true)
      }

      let parsed: RecurrenceOption | null = null
      try {
        parsed = parseRule(firstDate, rrule)
      } catch (error) {
        expect(String(error)).toMatch(/对不上/)
      }
      if (parsed) {
        parseable += 1
        const rebuilt = buildRule(firstDate, parsed)
        expect(
          expandOccurrences(
            firstDate,
            rebuilt,
            [],
            rangeStart,
            rangeEnd,
          ).map((item) => item.date),
          `读回再生成 第 ${index} 组：${firstDate} ${rrule}`,
        ).toEqual(actual)
      }
      checked += 1
    }
    expect(checked).toBe(total)
    expect(nonEmpty).toBeGreaterThan(0)
    expect(parseable).toBeGreaterThan(0)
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

  it('至少 300 组单次修改包含：从范围之前移进来、指向结束日期之后、指向第 N+1 次', () => {
    const rng = createRng(0x1a02babe)
    const categories = [
      'moveFromBefore',
      'afterUntil',
      'nPlusOne',
    ] as const
    const counts: Record<(typeof categories)[number], number> = {
      moveFromBefore: 0,
      afterUntil: 0,
      nPlusOne: 0,
    }
    const units = ['day', 'week', 'month', 'year'] as const
    for (let index = 0; index < 300; index += 1) {
      const category = categories[index % 3]
      const firstDate = randomDate(rng, 2002, 2024)
      const unit = units[randomInt(rng, 0, 3)]
      const n = randomInt(rng, 1, unit === 'year' ? 2 : 4)
      let weekdays: Weekday[] | undefined
      if (unit === 'week') {
        const chosen: number[] = []
        for (let dayIndex = 0; dayIndex < WEEKDAYS.length; dayIndex += 1) {
          if (rng() < 0.35) chosen.push(dayIndex)
        }
        if (chosen.length === 0) chosen.push(randomInt(rng, 0, 6))
        weekdays = chosen.map((dayIndex) => WEEKDAYS[dayIndex])
      }
      const baseOption = (end: RecurrenceEnd): RecurrenceOption =>
        weekdays
          ? { type: 'custom', n, unit, weekdays, end }
          : { type: 'custom', n, unit, end }

      let option: RecurrenceOption
      let overrides: OccurrenceOverride[]
      let rangeStart: string
      let rangeEnd: string

      if (category === 'moveFromBefore') {
        const until = addDays(firstDate, randomInt(rng, 900, 1600))
        option = baseOption({ type: 'until', date: until })
        rangeStart = addDays(firstDate, randomInt(rng, 350, 650))
        rangeEnd = addDays(rangeStart, randomInt(rng, 100, 250))
        const before = naiveBaseDates(
          firstDate,
          option,
          firstDate,
          addDays(rangeStart, -1),
        )
        expect(before.length).toBeGreaterThan(0)
        const occurrenceDate = before[randomInt(rng, 0, before.length - 1)]
        overrides = [
          {
            occurrenceDate,
            action: 'modify',
            patch: {
              date: addDays(rangeStart, randomInt(rng, 0, 50)),
              title: '从范围之前移进来',
            },
          },
        ]
      } else if (category === 'afterUntil') {
        const until = addDays(firstDate, randomInt(rng, 120, 500))
        option = baseOption({ type: 'until', date: until })
        const real = naiveBaseDates(firstDate, option, firstDate, until)
        expect(real.length).toBeGreaterThan(0)
        rangeStart = addDays(firstDate, -10)
        rangeEnd = addDays(until, 200)
        const occurrenceDate = addDays(until, randomInt(rng, 1, 120))
        overrides = [
          {
            occurrenceDate,
            action: 'modify',
            patch: {
              date: addDays(firstDate, randomInt(rng, 20, 100)),
              title: '结束日期之后不该出现',
            },
          },
        ]
      } else {
        const count = randomInt(rng, 3, 8)
        option = baseOption({ type: 'count', count })
        const horizon = addDays(
          firstDate,
          unit === 'year'
            ? 365 * (n * (count + 2) + 2)
            : unit === 'month'
              ? (n * (count + 2) + 2) * 32
              : unit === 'week'
                ? (n * (count + 2) + 2) * 7 + 20
                : n * (count + 2) + 20,
        )
        const infinite = baseOption({ type: 'never' })
        const allInfinite = naiveBaseDates(
          firstDate,
          infinite,
          firstDate,
          horizon,
        )
        expect(allInfinite.length).toBeGreaterThan(count)
        const occurrenceDate = allInfinite[count]
        const allCount = naiveBaseDates(firstDate, option, firstDate, horizon)
        expect(allCount.length).toBe(count)
        rangeStart = addDays(firstDate, -10)
        rangeEnd = addDays(occurrenceDate, 30)
        overrides = [
          {
            occurrenceDate,
            action: 'modify',
            patch: {
              date: occurrenceDate,
              title: '第 N+1 次不该出现',
            },
          },
        ]
      }

      const expected = naiveExpectedWithOverrides(
        firstDate,
        option,
        overrides,
        rangeStart,
        rangeEnd,
      )
      const actual = expandOccurrences(
        firstDate,
        buildRule(firstDate, option),
        overrides,
        rangeStart,
        rangeEnd,
      )
      expect(
        actual,
        `${category} 第 ${index} 组：${firstDate} ${JSON.stringify(option)} ${rangeStart}~${rangeEnd} ${JSON.stringify(overrides)}`,
      ).toEqual(expected)
      counts[category] += 1
    }
    expect(counts).toEqual({
      moveFromBefore: 100,
      afterUntil: 100,
      nPlusOne: 100,
    })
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

describe('几号和日期对不上时的新提示', () => {
  it('按月指定的几号不合法时提示重新选重复', () => {
    expect(() =>
      buildRule('2026-01-30', { type: 'monthly', monthday: 31 }),
    ).toThrow('几号和日期对不上，重新选一下重复')
    expect(() =>
      buildRule('2025-02-28', { type: 'yearly', monthday: 30 }),
    ).toThrow('几号和日期对不上，重新选一下重复')
  })
})
