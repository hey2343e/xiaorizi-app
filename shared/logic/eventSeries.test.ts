import { describe, expect, it } from 'vitest'
import type { EventInput } from '../schemas/event.ts'
import { addDays } from './dateTime.ts'
import { buildRule, expandOccurrences, parseRuleWithMonthday } from './recurrence.ts'
import type { RecurrenceEnd, RecurrenceRule, Weekday } from './recurrence.ts'
import {
  planEventSeriesChange,
  type SeriesEvent,
  type SeriesOverride,
} from './eventSeries.ts'
import { encodeDailyReminder } from './dailyReminder.ts'

function weeklyOption(): EventInput['repeat'] {
  return { type: 'weekly' }
}

function makeEvent(
  overrides: Partial<SeriesEvent> = {},
): SeriesEvent {
  return {
    kind: 'event',
    title: '原标题',
    note: '',
    categoryId: 'cat-1',
    date: '2026-12-01',
    allDay: false,
    startTime: '14:00',
    endTime: '15:00',
    remindMinutes: null,
    rule: buildRule('2026-12-01', { type: 'weekly' }),
    completedAt: null,
    ...overrides,
  }
}

function makeInput(
  base: SeriesEvent,
  changes: Partial<EventInput> = {},
): EventInput {
  const repeat: EventInput['repeat'] = { type: 'weekly' }
  return {
    kind: base.kind,
    title: base.title,
    note: base.note,
    date: base.date,
    allDay: base.allDay,
    startTime: base.startTime,
    endTime: base.endTime,
    categoryId: base.categoryId,
    remindMinutes: base.remindMinutes,
    repeat,
    ...changes,
  }
}

function expandPlan(
  plan: ReturnType<typeof planEventSeriesChange>,
  from: string,
  to: string,
): string[] {
  const dates: string[] = []
  for (const occurrence of expandOccurrences(
    plan.event.date,
    plan.event.rule,
    plan.overrides,
    from,
    to,
  )) {
    dates.push(occurrence.date)
  }
  if (plan.newEvent) {
    for (const occurrence of expandOccurrences(
      plan.newEvent.date,
      plan.newEvent.rule,
      plan.newOverrides ?? [],
      from,
      to,
    )) {
      dates.push(occurrence.date)
    }
  }
  return dates.sort()
}

describe('docs/07 第 2.1 节 E1–E14', () => {
  it('E1 每周（周二）12-01 起，12-22 改标题，全部：规则和日期不变', () => {
    const event = makeEvent()
    const input = makeInput(event, {
      date: '2026-12-22',
      title: '新标题',
      repeat: weeklyOption(),
    })
    const plan = planEventSeriesChange({
      event,
      overrides: [],
      scope: 'all',
      occurrenceDate: '2026-12-22',
      input,
    })
    expect(plan.event.date).toBe('2026-12-01')
    expect(plan.event.rule).toEqual({
      type: 'rrule',
      rrule: 'FREQ=WEEKLY;BYDAY=TU;WKST=MO',
    })
    expect(plan.event.title).toBe('新标题')
    expect(expandPlan(plan, '2026-12-01', '2026-12-31')).toEqual([
      '2026-12-01',
      '2026-12-08',
      '2026-12-15',
      '2026-12-22',
      '2026-12-29',
    ])
  })

  it('E2 同 E1，12-22 日期改成 12-23，全部：12 月变成每周三', () => {
    const event = makeEvent()
    const input = makeInput(event, {
      date: '2026-12-23',
      repeat: weeklyOption(),
    })
    const plan = planEventSeriesChange({
      event,
      overrides: [],
      scope: 'all',
      occurrenceDate: '2026-12-22',
      input,
    })
    expect(plan.event.date).toBe('2026-12-02')
    expect(plan.event.rule).toEqual({
      type: 'rrule',
      rrule: 'FREQ=WEEKLY;BYDAY=WE;WKST=MO',
    })
    expect(expandPlan(plan, '2026-12-01', '2026-12-31')).toEqual([
      '2026-12-02',
      '2026-12-09',
      '2026-12-16',
      '2026-12-23',
      '2026-12-30',
    ])
  })

  it('E3 每周（周二）10-06 起，12-22 改成每月（22日），全部', () => {
    const event = makeEvent({
      date: '2026-10-06',
      rule: buildRule('2026-10-06', { type: 'weekly' }),
    })
    const input = makeInput(event, {
      date: '2026-12-22',
      repeat: { type: 'monthly' },
    })
    const plan = planEventSeriesChange({
      event,
      overrides: [],
      scope: 'all',
      occurrenceDate: '2026-12-22',
      input,
    })
    expect(plan.event.date).toBe('2026-10-22')
    expect(expandPlan(plan, '2026-10-01', '2026-12-31')).toEqual([
      '2026-10-22',
      '2026-11-22',
      '2026-12-22',
    ])
  })

  it('E4 同 E1，12-22 改成自定义每 2 周（周二），全部', () => {
    const event = makeEvent()
    const input = makeInput(event, {
      date: '2026-12-22',
      repeat: {
        type: 'custom',
        n: 2,
        unit: 'week',
        weekdays: ['TU'],
        end: { type: 'never' },
      },
    })
    const plan = planEventSeriesChange({
      event,
      overrides: [],
      scope: 'all',
      occurrenceDate: '2026-12-22',
      input,
    })
    expect(plan.event.date).toBe('2026-12-08')
    expect(expandPlan(plan, '2026-12-01', '2027-01-10')).toEqual([
      '2026-12-08',
      '2026-12-22',
      '2027-01-05',
    ])
  })

  it('E5 每月（31日）01-31 起，02-28 改时间，全部：还是 31 日', () => {
    const event = makeEvent({
      date: '2026-01-31',
      rule: buildRule('2026-01-31', { type: 'monthly' }),
      startTime: '09:00',
      endTime: '10:00',
    })
    const input = makeInput(event, {
      date: '2026-02-28',
      repeat: { type: 'monthly', monthday: 31 },
      startTime: '10:00',
      endTime: '11:00',
    })
    const plan = planEventSeriesChange({
      event,
      overrides: [],
      scope: 'all',
      occurrenceDate: '2026-02-28',
      input,
    })
    expect(plan.event.date).toBe('2026-01-31')
    expect(plan.event.startTime).toBe('10:00')
    expect(expandPlan(plan, '2026-01-01', '2026-05-31')).toEqual([
      '2026-01-31',
      '2026-02-28',
      '2026-03-31',
      '2026-04-30',
      '2026-05-31',
    ])
  })

  it('E6 同 E5，02-28 日期改成 02-27，全部：每月 27 日', () => {
    const event = makeEvent({
      date: '2026-01-31',
      rule: buildRule('2026-01-31', { type: 'monthly' }),
    })
    const input = makeInput(event, {
      date: '2026-02-27',
      repeat: { type: 'monthly' },
    })
    const plan = planEventSeriesChange({
      event,
      overrides: [],
      scope: 'all',
      occurrenceDate: '2026-02-28',
      input,
    })
    expect(plan.event.date).toBe('2026-01-27')
    expect(expandPlan(plan, '2026-01-01', '2026-05-31')).toEqual([
      '2026-01-27',
      '2026-02-27',
      '2026-03-27',
      '2026-04-27',
      '2026-05-27',
    ])
  })

  it('E7 每周（周二）12-01 起共 5 次，12-15 改时间，这次和以后', () => {
    const event = makeEvent({
      rule: buildRule('2026-12-01', {
        type: 'custom',
        n: 1,
        unit: 'week',
        weekdays: ['TU'],
        end: { type: 'count', count: 5 },
      }),
    })
    const input = makeInput(event, {
      date: '2026-12-15',
      repeat: {
        type: 'custom',
        n: 1,
        unit: 'week',
        weekdays: ['TU'],
        end: { type: 'count', count: 5 },
      },
      startTime: '15:00',
      endTime: '16:00',
    })
    const plan = planEventSeriesChange({
      event,
      overrides: [],
      scope: 'after',
      occurrenceDate: '2026-12-15',
      input,
    })
    expect(plan.scope).toBe('after')
    expect(plan.newEvent?.startTime).toBe('15:00')
    expect(expandPlan(plan, '2026-12-01', '2026-12-31')).toEqual([
      '2026-12-01',
      '2026-12-08',
      '2026-12-15',
      '2026-12-22',
      '2026-12-29',
    ])
    expect(expandPlan({ ...plan, newEvent: undefined }, '2026-12-01', '2026-12-31')).toEqual([
      '2026-12-01',
      '2026-12-08',
    ])
  })

  it('E8 同 E7，12-15 日期改成 12-16，这次和以后', () => {
    const event = makeEvent({
      rule: buildRule('2026-12-01', {
        type: 'custom',
        n: 1,
        unit: 'week',
        weekdays: ['TU'],
        end: { type: 'count', count: 5 },
      }),
    })
    const input = makeInput(event, {
      date: '2026-12-16',
      repeat: {
        type: 'custom',
        n: 1,
        unit: 'week',
        weekdays: ['TU'],
        end: { type: 'count', count: 5 },
      },
    })
    const plan = planEventSeriesChange({
      event,
      overrides: [],
      scope: 'after',
      occurrenceDate: '2026-12-15',
      input,
    })
    expect(plan.newEvent?.date).toBe('2026-12-16')
    expect(plan.newEvent?.rule).toEqual({
      type: 'rrule',
      rrule: 'FREQ=WEEKLY;INTERVAL=1;BYDAY=WE;WKST=MO;COUNT=3',
    })
    expect(expandPlan(plan, '2026-12-01', '2026-12-31')).toEqual([
      '2026-12-01',
      '2026-12-08',
      '2026-12-16',
      '2026-12-23',
      '2026-12-30',
    ])
  })

  it('E9 同 E1，12-15 改成每天共 3 次，这次和以后', () => {
    const event = makeEvent()
    const input = makeInput(event, {
      date: '2026-12-15',
      repeat: {
        type: 'custom',
        n: 1,
        unit: 'day',
        end: { type: 'count', count: 3 },
      },
    })
    const plan = planEventSeriesChange({
      event,
      overrides: [],
      scope: 'after',
      occurrenceDate: '2026-12-15',
      input,
    })
    expect(expandPlan(plan, '2026-12-01', '2026-12-31')).toEqual([
      '2026-12-01',
      '2026-12-08',
      '2026-12-15',
      '2026-12-16',
      '2026-12-17',
    ])
  })

  it('E10 同 E1，12-08 完成、12-29 删了，12-22 日期改成 12-23，全部', () => {
    const event = makeEvent()
    const overrides: SeriesOverride[] = [
      {
        occurrenceDate: '2026-12-08',
        action: 'modify',
        patch: {},
        completedAt: '2026-12-08T12:00:00.000Z',
      },
      {
        occurrenceDate: '2026-12-29',
        action: 'cancel',
        patch: {},
        completedAt: null,
      },
    ]
    const input = makeInput(event, {
      date: '2026-12-23',
      repeat: weeklyOption(),
    })
    const plan = planEventSeriesChange({
      event,
      overrides,
      scope: 'all',
      occurrenceDate: '2026-12-22',
      input,
    })
    expect(expandPlan(plan, '2026-12-01', '2026-12-31')).toEqual([
      '2026-12-02',
      '2026-12-09',
      '2026-12-16',
      '2026-12-23',
    ])
    const completed = plan.overrides.find(
      (item) => item.occurrenceDate === '2026-12-09',
    )
    expect(completed).toMatchObject({
      action: 'modify',
      completedAt: '2026-12-08T12:00:00.000Z',
    })
    const cancelled = plan.overrides.find(
      (item) => item.occurrenceDate === '2026-12-30',
    )
    expect(cancelled).toMatchObject({ action: 'cancel' })
  })

  it('E11 同 E1，12-15 单独改过标题和时间，12-22 改标题，全部', () => {
    const event = makeEvent()
    const overrides: SeriesOverride[] = [
      {
        occurrenceDate: '2026-12-15',
        action: 'modify',
        patch: {
          title: '单独改过的标题',
          startTime: '15:00',
          endTime: '16:00',
        },
        completedAt: null,
      },
    ]
    const input = makeInput(event, {
      date: '2026-12-22',
      title: '新标题',
      repeat: weeklyOption(),
    })
    const plan = planEventSeriesChange({
      event,
      overrides,
      scope: 'all',
      occurrenceDate: '2026-12-22',
      input,
    })
    expect(plan.event.title).toBe('新标题')
    expect(plan.overrides).toHaveLength(1)
    expect(plan.overrides[0].patch).toEqual({
      startTime: '15:00',
      endTime: '16:00',
    })
    expect('title' in plan.overrides[0].patch).toBe(false)
  })

  it('E12 同 E1，12-22 改成不重复，全部：只剩 12-22 一次', () => {
    const event = makeEvent()
    const input = makeInput(event, {
      date: '2026-12-22',
      repeat: { type: 'none' },
    })
    const plan = planEventSeriesChange({
      event,
      overrides: [],
      scope: 'all',
      occurrenceDate: '2026-12-22',
      input,
    })
    expect(plan.event.rule).toEqual({ type: 'none' })
    expect(plan.event.date).toBe('2026-12-22')
    expect(plan.overrides).toEqual([])
    expect(expandPlan(plan, '2026-12-01', '2026-12-31')).toEqual([
      '2026-12-22',
    ])
  })

  it('E13 同 E1，12-22 那次单独挪到 12-23，点开 12-23 改标题，全部', () => {
    const event = makeEvent()
    const overrides: SeriesOverride[] = [
      {
        occurrenceDate: '2026-12-22',
        action: 'modify',
        patch: { date: '2026-12-23' },
        completedAt: null,
      },
    ]
    const input = makeInput(event, {
      date: '2026-12-23',
      title: '新标题',
      repeat: weeklyOption(),
    })
    const plan = planEventSeriesChange({
      event,
      overrides,
      scope: 'all',
      occurrenceDate: '2026-12-22',
      input,
    })
    expect(plan.event.title).toBe('新标题')
    expect(plan.overrides).toEqual([
      {
        occurrenceDate: '2026-12-22',
        action: 'modify',
        patch: { date: '2026-12-23' },
        completedAt: null,
      },
    ])
    expect(expandPlan(plan, '2026-12-01', '2026-12-31')).toEqual([
      '2026-12-01',
      '2026-12-08',
      '2026-12-15',
      '2026-12-23',
      '2026-12-29',
    ])
  })

  it('E14 同 E1，12-22 日期改成 12-24，只这一次', () => {
    const event = makeEvent()
    const input = makeInput(event, {
      date: '2026-12-24',
      repeat: weeklyOption(),
    })
    const plan = planEventSeriesChange({
      event,
      overrides: [],
      scope: 'one',
      occurrenceDate: '2026-12-22',
      input,
    })
    expect(plan.event.date).toBe('2026-12-01')
    expect(plan.overrides).toEqual([
      {
        occurrenceDate: '2026-12-22',
        action: 'modify',
        patch: { date: '2026-12-24' },
        completedAt: null,
      },
    ])
    expect(expandPlan(plan, '2026-12-01', '2026-12-31')).toEqual([
      '2026-12-01',
      '2026-12-08',
      '2026-12-15',
      '2026-12-24',
      '2026-12-29',
    ])
  })
})

describe('一次都轮不到', () => {
  it('每周三开始、只选周二、到本周日结束：报固定提示', () => {
    const event = makeEvent({
      date: '2026-12-02',
      rule: buildRule('2026-12-02', { type: 'daily' }),
    })
    const input = makeInput(event, {
      date: '2026-12-02',
      repeat: {
        type: 'custom',
        n: 1,
        unit: 'week',
        weekdays: ['TU'],
        end: { type: 'until', date: '2026-12-06' },
      },
    })
    expect(() =>
      planEventSeriesChange({
        event,
        overrides: [],
        scope: 'all',
        occurrenceDate: '2026-12-02',
        input,
      }),
    ).toThrow('这样一次都轮不到，换个星期或者晚一点结束')
  })
})

describe('docs/07 第 2.1 节 E37–E50：日期和重复一起改', () => {
  function expandNew(
    plan: ReturnType<typeof planEventSeriesChange>,
    from: string,
    to: string,
  ): string[] {
    if (!plan.newEvent) return []
    return expandOccurrences(
      plan.newEvent.date,
      plan.newEvent.rule,
      plan.newOverrides ?? [],
      from,
      to,
    )
      .map((item) => item.date)
      .sort()
  }

  function expandOld(
    plan: ReturnType<typeof planEventSeriesChange>,
    from: string,
    to: string,
  ): string[] {
    return expandOccurrences(
      plan.event.date,
      plan.event.rule,
      plan.overrides,
      from,
      to,
    )
      .map((item) => item.date)
      .sort()
  }

  function workdayEvent(date = '2026-12-14', end?: string): SeriesEvent {
    const repeat: EventInput['repeat'] =
      end === undefined
        ? { type: 'workday' }
        : {
            type: 'custom',
            n: 1,
            unit: 'week',
            weekdays: ['MO', 'TU', 'WE', 'TH', 'FR'],
            end: { type: 'until', date: end },
          }
    return makeEvent({ date, rule: buildRule(date, repeat) })
  }

  function every2Months(
    monthday?: number,
  ): EventInput['repeat'] {
    return monthday === undefined
      ? { type: 'custom', n: 2, unit: 'month', end: { type: 'never' } }
      : {
          type: 'custom',
          n: 2,
          unit: 'month',
          monthday,
          end: { type: 'never' },
        }
  }

  function checkAfter(
    plan: ReturnType<typeof planEventSeriesChange>,
    from: string,
    to: string,
    beforeDates: string[],
    newDates: string[],
    allDates: string[],
  ): void {
    expect(plan.scope).toBe('after')
    expect(expandOld(plan, from, to)).toEqual(beforeDates)
    expect(expandNew(plan, from, to)).toEqual(newDates)
    expect(expandPlan(plan, from, to)).toEqual(allDates)
  }

  it('E37 工作日、12-22 早先挪到 12-26；点开 12-18 改到 12-19 并加结束日期 12-31', () => {
    const event = workdayEvent()
    const overrides: SeriesOverride[] = [
      {
        occurrenceDate: '2026-12-22',
        action: 'modify',
        patch: { date: '2026-12-26' },
        completedAt: null,
      },
    ]
    const repeat = customWeek(['MO', 'TU', 'WE', 'TH', 'FR'], 1, {
      type: 'until',
      date: '2026-12-31',
    })
    const input = makeInput(event, { date: '2026-12-19', repeat })
    const all = planEventSeriesChange({
      event,
      overrides,
      scope: 'all',
      occurrenceDate: '2026-12-18',
      input,
    })
    const expected = [
      '2026-12-14',
      '2026-12-15',
      '2026-12-16',
      '2026-12-17',
      '2026-12-19',
      '2026-12-21',
      '2026-12-23',
      '2026-12-24',
      '2026-12-25',
      '2026-12-26',
      '2026-12-28',
      '2026-12-29',
      '2026-12-30',
      '2026-12-31',
    ]
    expect(expandPlan(all, '2026-12-01', '2026-12-31')).toEqual(expected)
    expect(all.overrides).toEqual([
      {
        occurrenceDate: '2026-12-18',
        action: 'modify',
        patch: { date: '2026-12-19' },
        completedAt: null,
      },
      {
        occurrenceDate: '2026-12-22',
        action: 'modify',
        patch: { date: '2026-12-26' },
        completedAt: null,
      },
    ])

    const after = planEventSeriesChange({
      event,
      overrides,
      scope: 'after',
      occurrenceDate: '2026-12-18',
      input,
    })
    checkAfter(
      after,
      '2026-12-01',
      '2026-12-31',
      ['2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17'],
      [
        '2026-12-19',
        '2026-12-21',
        '2026-12-23',
        '2026-12-24',
        '2026-12-25',
        '2026-12-26',
        '2026-12-28',
        '2026-12-29',
        '2026-12-30',
        '2026-12-31',
      ],
      expected,
    )
  })

  it('E38 每周二、12-29 早先挪到 12-30；点开 12-15 改到 12-16，星期几还发周二，加结束日期', () => {
    const event = makeEvent({
      date: '2026-12-01',
      rule: buildRule('2026-12-01', customWeek(['TU'])),
    })
    const overrides: SeriesOverride[] = [
      {
        occurrenceDate: '2026-12-29',
        action: 'modify',
        patch: { date: '2026-12-30' },
        completedAt: null,
      },
    ]
    const repeat = customWeek(['TU'], 1, {
      type: 'until',
      date: '2027-01-31',
    })
    const input = makeInput(event, { date: '2026-12-16', repeat })
    const all = planEventSeriesChange({
      event,
      overrides,
      scope: 'all',
      occurrenceDate: '2026-12-15',
      input,
    })
    const expected = [
      '2026-12-01',
      '2026-12-08',
      '2026-12-16',
      '2026-12-22',
      '2026-12-30',
      '2027-01-05',
      '2027-01-12',
      '2027-01-19',
      '2027-01-26',
    ]
    expect(expandPlan(all, '2026-12-01', '2027-01-31')).toEqual(expected)
    expect(all.overrides).toEqual([
      {
        occurrenceDate: '2026-12-15',
        action: 'modify',
        patch: { date: '2026-12-16' },
        completedAt: null,
      },
      {
        occurrenceDate: '2026-12-29',
        action: 'modify',
        patch: { date: '2026-12-30' },
        completedAt: null,
      },
    ])

    const after = planEventSeriesChange({
      event,
      overrides,
      scope: 'after',
      occurrenceDate: '2026-12-15',
      input,
    })
    checkAfter(
      after,
      '2026-12-01',
      '2027-01-31',
      ['2026-12-01', '2026-12-08'],
      [
        '2026-12-16',
        '2026-12-22',
        '2026-12-30',
        '2027-01-05',
        '2027-01-12',
        '2027-01-19',
        '2027-01-26',
      ],
      expected,
    )
  })

  it('E39 每周二、12-08 完成、12-29 删除；点开 12-22 改到 12-23 变成周三并加结束日期', () => {
    const event = makeEvent({
      date: '2026-12-01',
      rule: buildRule('2026-12-01', customWeek(['TU'])),
    })
    const overrides: SeriesOverride[] = [
      {
        occurrenceDate: '2026-12-08',
        action: 'modify',
        patch: {},
        completedAt: '2026-12-08T01:00:00.000Z',
      },
      {
        occurrenceDate: '2026-12-29',
        action: 'cancel',
        patch: {},
        completedAt: null,
      },
    ]
    const repeat = customWeek(['WE'], 1, {
      type: 'until',
      date: '2027-01-31',
    })
    const input = makeInput(event, { date: '2026-12-23', repeat })
    const all = planEventSeriesChange({
      event,
      overrides,
      scope: 'all',
      occurrenceDate: '2026-12-22',
      input,
    })
    const expected = [
      '2026-12-02',
      '2026-12-09',
      '2026-12-16',
      '2026-12-23',
      '2027-01-06',
      '2027-01-13',
      '2027-01-20',
      '2027-01-27',
    ]
    expect(expandPlan(all, '2026-12-01', '2027-01-31')).toEqual(expected)
    expect(
      all.overrides.find((item) => item.occurrenceDate === '2026-12-09'),
    ).toMatchObject({
      action: 'modify',
      completedAt: '2026-12-08T01:00:00.000Z',
    })
    expect(
      all.overrides.find((item) => item.occurrenceDate === '2026-12-30'),
    ).toMatchObject({ action: 'cancel' })

    const after = planEventSeriesChange({
      event,
      overrides,
      scope: 'after',
      occurrenceDate: '2026-12-22',
      input,
    })
    checkAfter(
      after,
      '2026-12-01',
      '2027-01-31',
      ['2026-12-01', '2026-12-08', '2026-12-15'],
      [
        '2026-12-23',
        '2027-01-06',
        '2027-01-13',
        '2027-01-20',
        '2027-01-27',
      ],
      [
        '2026-12-01',
        '2026-12-08',
        '2026-12-15',
        '2026-12-23',
        '2027-01-06',
        '2027-01-13',
        '2027-01-20',
        '2027-01-27',
      ],
    )
    expect(
      after.overrides.find((item) => item.occurrenceDate === '2026-12-08'),
    ).toMatchObject({
      action: 'modify',
      completedAt: '2026-12-08T01:00:00.000Z',
    })
    expect(
      after.newOverrides?.find(
        (item) => item.occurrenceDate === '2026-12-30',
      ),
    ).toMatchObject({ action: 'cancel' })
  })

  it('E40 工作日到 12-18；点开 12-18 改到 12-21 并改结束日期 12-25', () => {
    const event = workdayEvent('2026-12-14', '2026-12-18')
    const repeat = customWeek(['MO', 'TU', 'WE', 'TH', 'FR'], 1, {
      type: 'until',
      date: '2026-12-25',
    })
    const input = makeInput(event, { date: '2026-12-21', repeat })
    const expected = [
      '2026-12-14',
      '2026-12-15',
      '2026-12-16',
      '2026-12-17',
      '2026-12-21',
      '2026-12-21',
      '2026-12-22',
      '2026-12-23',
      '2026-12-24',
      '2026-12-25',
    ]
    const all = planEventSeriesChange({
      event,
      overrides: [],
      scope: 'all',
      occurrenceDate: '2026-12-18',
      input,
    })
    expect(expandPlan(all, '2026-12-01', '2026-12-31')).toEqual(expected)
    expect(all.overrides).toEqual([
      {
        occurrenceDate: '2026-12-18',
        action: 'modify',
        patch: { date: '2026-12-21' },
        completedAt: null,
      },
    ])
    const after = planEventSeriesChange({
      event,
      overrides: [],
      scope: 'after',
      occurrenceDate: '2026-12-18',
      input,
    })
    checkAfter(
      after,
      '2026-12-01',
      '2026-12-31',
      ['2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17'],
      [
        '2026-12-21',
        '2026-12-21',
        '2026-12-22',
        '2026-12-23',
        '2026-12-24',
        '2026-12-25',
      ],
      expected,
    )
    expect(after.newOverrides).toEqual(all.overrides)
  })

  it('E41 每周二、12-22 早先挪到 12-23；点开 12-23 只多选一个周五', () => {
    const event = makeEvent({
      date: '2026-12-01',
      rule: buildRule('2026-12-01', customWeek(['TU'])),
    })
    const overrides: SeriesOverride[] = [
      {
        occurrenceDate: '2026-12-22',
        action: 'modify',
        patch: { date: '2026-12-23' },
        completedAt: null,
      },
    ]
    const repeat = customWeek(['TU', 'FR'])
    const input = makeInput(event, { date: '2026-12-23', repeat })
    const all = planEventSeriesChange({
      event,
      overrides,
      scope: 'all',
      occurrenceDate: '2026-12-22',
      input,
    })
    expect(expandPlan(all, '2026-12-01', '2027-01-08')).toEqual([
      '2026-12-01',
      '2026-12-04',
      '2026-12-08',
      '2026-12-11',
      '2026-12-15',
      '2026-12-18',
      '2026-12-23',
      '2026-12-25',
      '2026-12-29',
      '2027-01-01',
      '2027-01-05',
      '2027-01-08',
    ])
    expect(all.overrides).toEqual(overrides)

    const after = planEventSeriesChange({
      event,
      overrides,
      scope: 'after',
      occurrenceDate: '2026-12-22',
      input,
    })
    checkAfter(
      after,
      '2026-12-01',
      '2027-01-08',
      ['2026-12-01', '2026-12-08', '2026-12-15'],
      [
        '2026-12-23',
        '2026-12-25',
        '2026-12-29',
        '2027-01-01',
        '2027-01-05',
        '2027-01-08',
      ],
      [
        '2026-12-01',
        '2026-12-08',
        '2026-12-15',
        '2026-12-23',
        '2026-12-25',
        '2026-12-29',
        '2027-01-01',
        '2027-01-05',
        '2027-01-08',
      ],
    )
    expect(after.newOverrides).toEqual(overrides)
  })

  it('E42 每周三、周日；点开 12-06 改到 12-10 并加结束日期 12-08', () => {
    const event = makeEvent({
      date: '2026-12-02',
      rule: buildRule('2026-12-02', customWeek(['WE', 'SU'])),
    })
    const repeat = customWeek(['WE', 'SU'], 1, {
      type: 'until',
      date: '2026-12-08',
    })
    const input = makeInput(event, { date: '2026-12-10', repeat })
    const all = planEventSeriesChange({
      event,
      overrides: [],
      scope: 'all',
      occurrenceDate: '2026-12-06',
      input,
    })
    expect(expandPlan(all, '2026-12-01', '2026-12-31')).toEqual([
      '2026-12-02',
      '2026-12-10',
    ])
    expect(all.overrides).toEqual([
      {
        occurrenceDate: '2026-12-06',
        action: 'modify',
        patch: { date: '2026-12-10' },
        completedAt: null,
      },
    ])
    const after = planEventSeriesChange({
      event,
      overrides: [],
      scope: 'after',
      occurrenceDate: '2026-12-06',
      input,
    })
    checkAfter(
      after,
      '2026-12-01',
      '2026-12-31',
      ['2026-12-02'],
      ['2026-12-10'],
      ['2026-12-02', '2026-12-10'],
    )
  })

  it('E43 每周二；点开 12-15 改到 12-21，星期几还发周二，改成每 2 周', () => {
    const event = makeEvent({
      date: '2026-12-01',
      rule: buildRule('2026-12-01', customWeek(['TU'])),
    })
    const repeat = customWeek(['TU'], 2)
    const input = makeInput(event, { date: '2026-12-21', repeat })
    const all = planEventSeriesChange({
      event,
      overrides: [],
      scope: 'all',
      occurrenceDate: '2026-12-15',
      input,
    })
    expect(expandPlan(all, '2026-12-01', '2027-01-20')).toEqual([
      '2026-12-01',
      '2026-12-21',
      '2026-12-29',
      '2027-01-12',
    ])
    expect(all.overrides).toEqual([
      {
        occurrenceDate: '2026-12-15',
        action: 'modify',
        patch: { date: '2026-12-21' },
        completedAt: null,
      },
    ])
    const after = planEventSeriesChange({
      event,
      overrides: [],
      scope: 'after',
      occurrenceDate: '2026-12-15',
      input,
    })
    checkAfter(
      after,
      '2026-12-01',
      '2027-01-20',
      ['2026-12-01', '2026-12-08'],
      ['2026-12-21', '2026-12-29', '2027-01-12'],
      ['2026-12-01', '2026-12-08', '2026-12-21', '2026-12-29', '2027-01-12'],
    )
  })

  it('E44 每月 22 日、10-22 完成；点开 12-22 改到 12-23 并改成每 2 个月', () => {
    const event = makeEvent({
      date: '2026-01-22',
      rule: buildRule('2026-01-22', { type: 'monthly' }),
    })
    const overrides: SeriesOverride[] = [
      {
        occurrenceDate: '2026-10-22',
        action: 'modify',
        patch: {},
        completedAt: '2026-10-22T01:00:00.000Z',
      },
    ]
    const input = makeInput(event, {
      date: '2026-12-23',
      repeat: every2Months(),
    })
    const all = planEventSeriesChange({
      event,
      overrides,
      scope: 'all',
      occurrenceDate: '2026-12-22',
      input,
    })
    expect(expandPlan(all, '2026-01-01', '2027-03-31')).toEqual([
      '2026-02-23',
      '2026-04-23',
      '2026-06-23',
      '2026-08-23',
      '2026-10-23',
      '2026-12-23',
      '2027-02-23',
    ])
    expect(
      all.overrides.find((item) => item.occurrenceDate === '2026-10-23'),
    ).toMatchObject({
      action: 'modify',
      completedAt: '2026-10-22T01:00:00.000Z',
    })

    const after = planEventSeriesChange({
      event,
      overrides,
      scope: 'after',
      occurrenceDate: '2026-12-22',
      input,
    })
    const beforeDates = [
      '2026-01-22',
      '2026-02-22',
      '2026-03-22',
      '2026-04-22',
      '2026-05-22',
      '2026-06-22',
      '2026-07-22',
      '2026-08-22',
      '2026-09-22',
      '2026-10-22',
      '2026-11-22',
    ]
    checkAfter(
      after,
      '2026-01-01',
      '2027-03-31',
      beforeDates,
      ['2026-12-23', '2027-02-23'],
      [...beforeDates, '2026-12-23', '2027-02-23'],
    )
    expect(after.overrides).toEqual(overrides)
  })

  it('E45 工作日、12-22 早先挪到 12-26；点开 12-18 改到 12-19 并改成每天', () => {
    const event = workdayEvent()
    const overrides: SeriesOverride[] = [
      {
        occurrenceDate: '2026-12-22',
        action: 'modify',
        patch: { date: '2026-12-26' },
        completedAt: null,
      },
    ]
    const input = makeInput(event, { date: '2026-12-19', repeat: { type: 'daily' } })
    const all = planEventSeriesChange({
      event,
      overrides,
      scope: 'all',
      occurrenceDate: '2026-12-18',
      input,
    })
    expect(expandPlan(all, '2026-12-01', '2026-12-31')).toEqual([
      '2026-12-14',
      '2026-12-15',
      '2026-12-16',
      '2026-12-17',
      '2026-12-18',
      '2026-12-19',
      '2026-12-20',
      '2026-12-21',
      '2026-12-23',
      '2026-12-24',
      '2026-12-25',
      '2026-12-26',
      '2026-12-26',
      '2026-12-27',
      '2026-12-28',
      '2026-12-29',
      '2026-12-30',
      '2026-12-31',
    ])
    expect(all.overrides).toEqual(overrides)

    const after = planEventSeriesChange({
      event,
      overrides,
      scope: 'after',
      occurrenceDate: '2026-12-18',
      input,
    })
    checkAfter(
      after,
      '2026-12-01',
      '2026-12-31',
      ['2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17'],
      [
        '2026-12-19',
        '2026-12-20',
        '2026-12-21',
        '2026-12-23',
        '2026-12-24',
        '2026-12-25',
        '2026-12-26',
        '2026-12-26',
        '2026-12-27',
        '2026-12-28',
        '2026-12-29',
        '2026-12-30',
        '2026-12-31',
      ],
      [
        '2026-12-14',
        '2026-12-15',
        '2026-12-16',
        '2026-12-17',
        '2026-12-19',
        '2026-12-20',
        '2026-12-21',
        '2026-12-23',
        '2026-12-24',
        '2026-12-25',
        '2026-12-26',
        '2026-12-26',
        '2026-12-27',
        '2026-12-28',
        '2026-12-29',
        '2026-12-30',
        '2026-12-31',
      ],
    )
    expect(after.newOverrides).toEqual(overrides)
  })

  it('E46 工作日到 12-18、12-18 早先挪到 12-21；点开 12-21 改结束日期 12-25', () => {
    const event = workdayEvent('2026-12-14', '2026-12-18')
    const overrides: SeriesOverride[] = [
      {
        occurrenceDate: '2026-12-18',
        action: 'modify',
        patch: { date: '2026-12-21' },
        completedAt: null,
      },
    ]
    const repeat = customWeek(['MO', 'TU', 'WE', 'TH', 'FR'], 1, {
      type: 'until',
      date: '2026-12-25',
    })
    const input = makeInput(event, { date: '2026-12-21', repeat })
    const expected = [
      '2026-12-14',
      '2026-12-15',
      '2026-12-16',
      '2026-12-17',
      '2026-12-21',
      '2026-12-21',
      '2026-12-22',
      '2026-12-23',
      '2026-12-24',
      '2026-12-25',
    ]
    const all = planEventSeriesChange({
      event,
      overrides,
      scope: 'all',
      occurrenceDate: '2026-12-18',
      input,
    })
    expect(expandPlan(all, '2026-12-01', '2026-12-31')).toEqual(expected)
    expect(all.overrides).toEqual(overrides)
    const after = planEventSeriesChange({
      event,
      overrides,
      scope: 'after',
      occurrenceDate: '2026-12-18',
      input,
    })
    checkAfter(
      after,
      '2026-12-01',
      '2026-12-31',
      ['2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17'],
      [
        '2026-12-21',
        '2026-12-21',
        '2026-12-22',
        '2026-12-23',
        '2026-12-24',
        '2026-12-25',
      ],
      expected,
    )
    expect(after.newOverrides).toEqual(overrides)
  })

  it('E47 每天、12-05 早先挪到 12-07；点开 12-07 改成每 2 天', () => {
    const event = makeEvent({
      date: '2026-12-01',
      rule: buildRule('2026-12-01', { type: 'daily' }),
    })
    const overrides: SeriesOverride[] = [
      {
        occurrenceDate: '2026-12-05',
        action: 'modify',
        patch: { date: '2026-12-07' },
        completedAt: null,
      },
    ]
    const repeat: EventInput['repeat'] = {
      type: 'custom',
      n: 2,
      unit: 'day',
      end: { type: 'never' },
    }
    const input = makeInput(event, { date: '2026-12-07', repeat })
    const expected = [
      '2026-12-01',
      '2026-12-03',
      '2026-12-07',
      '2026-12-07',
      '2026-12-09',
      '2026-12-11',
      '2026-12-13',
      '2026-12-15',
    ]
    const all = planEventSeriesChange({
      event,
      overrides,
      scope: 'all',
      occurrenceDate: '2026-12-05',
      input,
    })
    expect(expandPlan(all, '2026-12-01', '2026-12-15')).toEqual(expected)
    expect(all.overrides).toEqual(overrides)
    const after = planEventSeriesChange({
      event,
      overrides,
      scope: 'after',
      occurrenceDate: '2026-12-05',
      input,
    })
    checkAfter(
      after,
      '2026-12-01',
      '2026-12-15',
      ['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04'],
      [
        '2026-12-07',
        '2026-12-07',
        '2026-12-09',
        '2026-12-11',
        '2026-12-13',
        '2026-12-15',
      ],
      [
        '2026-12-01',
        '2026-12-02',
        '2026-12-03',
        '2026-12-04',
        '2026-12-07',
        '2026-12-07',
        '2026-12-09',
        '2026-12-11',
        '2026-12-13',
        '2026-12-15',
      ],
    )
    expect(after.newOverrides).toEqual(overrides)
  })

  it('E48 每周二、12-08 完成；点开 12-22 改到 12-23 并选周三和周五', () => {
    const event = makeEvent({
      date: '2026-12-01',
      rule: buildRule('2026-12-01', customWeek(['TU'])),
    })
    const overrides: SeriesOverride[] = [
      {
        occurrenceDate: '2026-12-08',
        action: 'modify',
        patch: {},
        completedAt: '2026-12-08T01:00:00.000Z',
      },
    ]
    const repeat = customWeek(['WE', 'FR'])
    const input = makeInput(event, { date: '2026-12-23', repeat })
    const all = planEventSeriesChange({
      event,
      overrides,
      scope: 'all',
      occurrenceDate: '2026-12-22',
      input,
    })
    expect(expandPlan(all, '2026-12-01', '2027-01-01')).toEqual([
      '2026-12-02',
      '2026-12-04',
      '2026-12-09',
      '2026-12-11',
      '2026-12-16',
      '2026-12-18',
      '2026-12-23',
      '2026-12-25',
      '2026-12-30',
      '2027-01-01',
    ])
    expect(
      all.overrides.find((item) => item.occurrenceDate === '2026-12-09'),
    ).toMatchObject({
      action: 'modify',
      completedAt: '2026-12-08T01:00:00.000Z',
    })

    const after = planEventSeriesChange({
      event,
      overrides,
      scope: 'after',
      occurrenceDate: '2026-12-22',
      input,
    })
    checkAfter(
      after,
      '2026-12-01',
      '2027-01-01',
      ['2026-12-01', '2026-12-08', '2026-12-15'],
      ['2026-12-23', '2026-12-25', '2026-12-30', '2027-01-01'],
      [
        '2026-12-01',
        '2026-12-08',
        '2026-12-15',
        '2026-12-23',
        '2026-12-25',
        '2026-12-30',
        '2027-01-01',
      ],
    )
    expect(
      after.overrides.find((item) => item.occurrenceDate === '2026-12-08'),
    ).toMatchObject({
      action: 'modify',
      completedAt: '2026-12-08T01:00:00.000Z',
    })
  })

  it('E49 每周三、周日；点开 12-06 改到 12-09 并改成每 2 周', () => {
    const event = makeEvent({
      date: '2026-12-02',
      rule: buildRule('2026-12-02', customWeek(['WE', 'SU'])),
    })
    const repeat = customWeek(['WE', 'SU'], 2)
    const input = makeInput(event, { date: '2026-12-09', repeat })
    const expected = [
      '2026-12-02',
      '2026-12-09',
      '2026-12-16',
      '2026-12-20',
      '2026-12-30',
      '2027-01-03',
    ]
    const all = planEventSeriesChange({
      event,
      overrides: [],
      scope: 'all',
      occurrenceDate: '2026-12-06',
      input,
    })
    expect(expandPlan(all, '2026-12-01', '2027-01-10')).toEqual(expected)
    expect(all.overrides).toEqual([
      {
        occurrenceDate: '2026-12-06',
        action: 'modify',
        patch: { date: '2026-12-09' },
        completedAt: null,
      },
    ])
    const after = planEventSeriesChange({
      event,
      overrides: [],
      scope: 'after',
      occurrenceDate: '2026-12-06',
      input,
    })
    checkAfter(
      after,
      '2026-12-01',
      '2027-01-10',
      ['2026-12-02'],
      [
        '2026-12-09',
        '2026-12-16',
        '2026-12-20',
        '2026-12-30',
        '2027-01-03',
      ],
      expected,
    )
  })

  it('E50 每月 22 日、12-22 早先挪到 12-23；点开 12-23 改成每 2 个月（还是 22 日）', () => {
    const event = makeEvent({
      date: '2026-01-22',
      rule: buildRule('2026-01-22', { type: 'monthly' }),
    })
    const overrides: SeriesOverride[] = [
      {
        occurrenceDate: '2026-12-22',
        action: 'modify',
        patch: { date: '2026-12-23' },
        completedAt: null,
      },
    ]
    const input = makeInput(event, {
      date: '2026-12-23',
      repeat: every2Months(22),
    })
    const all = planEventSeriesChange({
      event,
      overrides,
      scope: 'all',
      occurrenceDate: '2026-12-22',
      input,
    })
    expect(expandPlan(all, '2026-01-01', '2027-03-31')).toEqual([
      '2026-02-22',
      '2026-04-22',
      '2026-06-22',
      '2026-08-22',
      '2026-10-22',
      '2026-12-23',
      '2027-02-22',
    ])
    expect(all.overrides).toEqual(overrides)

    const after = planEventSeriesChange({
      event,
      overrides,
      scope: 'after',
      occurrenceDate: '2026-12-22',
      input,
    })
    const beforeDates = [
      '2026-01-22',
      '2026-02-22',
      '2026-03-22',
      '2026-04-22',
      '2026-05-22',
      '2026-06-22',
      '2026-07-22',
      '2026-08-22',
      '2026-09-22',
      '2026-10-22',
      '2026-11-22',
    ]
    checkAfter(
      after,
      '2026-01-01',
      '2027-03-31',
      beforeDates,
      ['2026-12-23', '2027-02-22'],
      [...beforeDates, '2026-12-23', '2027-02-22'],
    )
    expect(after.newOverrides).toEqual(overrides)
  })
})

describe('docs/07 第 2.1 节 E51–E52：收尾两种组合', () => {
  function expandNew(
    plan: ReturnType<typeof planEventSeriesChange>,
    from: string,
    to: string,
  ): string[] {
    if (!plan.newEvent) return []
    return expandOccurrences(
      plan.newEvent.date,
      plan.newEvent.rule,
      plan.newOverrides ?? [],
      from,
      to,
    )
      .map((item) => item.date)
      .sort()
  }

  function expandOld(
    plan: ReturnType<typeof planEventSeriesChange>,
    from: string,
    to: string,
  ): string[] {
    return expandOccurrences(
      plan.event.date,
      plan.event.rule,
      plan.overrides,
      from,
      to,
    )
      .map((item) => item.date)
      .sort()
  }

  it('E51 每周二、日期往后挪整整一周且还是周二，又改成每 3 周共 4 次，这次和以后：整个跟着挪', () => {
    const event = makeEvent({
      date: '2026-12-01',
      rule: buildRule('2026-12-01', customWeek(['TU'])),
    })
    const input = makeInput(event, {
      date: '2026-12-22',
      repeat: customWeek(['TU'], 3, { type: 'count', count: 4 }),
    })
    const plan = planEventSeriesChange({
      event,
      overrides: [],
      scope: 'after',
      occurrenceDate: '2026-12-15',
      input,
    })
    expect(plan.scope).toBe('after')
    expect(plan.newEvent?.date).toBe('2026-12-22')
    expect(plan.newEvent?.rule).toEqual({
      type: 'rrule',
      rrule: 'FREQ=WEEKLY;INTERVAL=3;BYDAY=TU;WKST=MO;COUNT=4',
    })
    expect(plan.newOverrides).toEqual([])
    expect(expandOld(plan, '2026-12-01', '2027-03-31')).toEqual([
      '2026-12-01',
      '2026-12-08',
    ])
    expect(expandNew(plan, '2026-12-01', '2027-03-31')).toEqual([
      '2026-12-22',
      '2027-01-12',
      '2027-02-02',
      '2027-02-23',
    ])
    expect(expandPlan(plan, '2026-12-01', '2027-03-31')).toEqual([
      '2026-12-01',
      '2026-12-08',
      '2026-12-22',
      '2027-01-12',
      '2027-02-02',
      '2027-02-23',
    ])
  })

  it('E52 每周二、点开 12-15 改到 12-18 并改成每天，这次和以后：新的一段从表单日期开始，不往前补', () => {
    const event = makeEvent()
    const input = makeInput(event, {
      date: '2026-12-18',
      repeat: { type: 'daily' },
    })
    const plan = planEventSeriesChange({
      event,
      overrides: [],
      scope: 'after',
      occurrenceDate: '2026-12-15',
      input,
    })
    expect(plan.scope).toBe('after')
    expect(plan.newEvent?.date).toBe('2026-12-18')
    expect(expandOld(plan, '2026-12-01', '2026-12-31')).toEqual([
      '2026-12-01',
      '2026-12-08',
    ])
    expect(expandNew(plan, '2026-12-01', '2026-12-31')).toEqual([
      '2026-12-18',
      '2026-12-19',
      '2026-12-20',
      '2026-12-21',
      '2026-12-22',
      '2026-12-23',
      '2026-12-24',
      '2026-12-25',
      '2026-12-26',
      '2026-12-27',
      '2026-12-28',
      '2026-12-29',
      '2026-12-30',
      '2026-12-31',
    ])
    expect(expandPlan(plan, '2026-12-01', '2026-12-31')).toEqual([
      '2026-12-01',
      '2026-12-08',
      '2026-12-18',
      '2026-12-19',
      '2026-12-20',
      '2026-12-21',
      '2026-12-22',
      '2026-12-23',
      '2026-12-24',
      '2026-12-25',
      '2026-12-26',
      '2026-12-27',
      '2026-12-28',
      '2026-12-29',
      '2026-12-30',
      '2026-12-31',
    ])
  })
})

describe('这次和以后搬走单次改动', () => {
  it('12-22 单独改过标题，12-15 起改时间：新的一段日期不变、标题留在、时间用新的', () => {
    const event = makeEvent()
    const overrides: SeriesOverride[] = [
      {
        occurrenceDate: '2026-12-22',
        action: 'modify',
        patch: { title: '单独改的标题' },
        completedAt: null,
      },
    ]
    const input = makeInput(event, {
      date: '2026-12-15',
      repeat: weeklyOption(),
      startTime: '15:00',
      endTime: '16:00',
    })
    const plan = planEventSeriesChange({
      event,
      overrides,
      scope: 'after',
      occurrenceDate: '2026-12-15',
      input,
    })
    expect(plan.overrides).toEqual([])
    expect(plan.newEvent?.startTime).toBe('15:00')
    expect(plan.newOverrides).toEqual([
      {
        occurrenceDate: '2026-12-22',
        action: 'modify',
        patch: { title: '单独改的标题' },
        completedAt: null,
      },
    ])
  })
})

function customWeek(
  weekdays: Weekday[],
  n = 1,
  end: RecurrenceEnd = { type: 'never' },
): EventInput['repeat'] {
  return { type: 'custom', n, unit: 'week', weekdays, end }
}

function rruleOf(rule: RecurrenceRule): string {
  if (rule.type !== 'rrule') throw new Error('规则应当重复')
  return rule.rrule
}

describe('docs/07 第 2.1 节 E15–E25', () => {
  it('E15 每天改每 3 天，按同一天保留完成，不把别的日子标完成也不丢掉删除', () => {
    const event = makeEvent({
      date: '2026-12-01',
      rule: buildRule('2026-12-01', { type: 'daily' }),
    })
    const overrides: SeriesOverride[] = [
      {
        occurrenceDate: '2026-12-02',
        action: 'cancel',
        patch: {},
        completedAt: null,
      },
      {
        occurrenceDate: '2026-12-05',
        action: 'modify',
        patch: {},
        completedAt: '2026-12-05T01:00:00.000Z',
      },
      {
        occurrenceDate: '2026-12-07',
        action: 'modify',
        patch: {},
        completedAt: '2026-12-07T01:00:00.000Z',
      },
    ]
    const input = makeInput(event, {
      date: '2026-12-10',
      repeat: {
        type: 'custom',
        n: 3,
        unit: 'day',
        end: { type: 'never' },
      },
    })
    const plan = planEventSeriesChange({
      event,
      overrides,
      scope: 'all',
      occurrenceDate: '2026-12-10',
      input,
    })
    expect(expandPlan(plan, '2026-12-01', '2026-12-31')).toEqual([
      '2026-12-01',
      '2026-12-04',
      '2026-12-07',
      '2026-12-10',
      '2026-12-13',
      '2026-12-16',
      '2026-12-19',
      '2026-12-22',
      '2026-12-25',
      '2026-12-28',
      '2026-12-31',
    ])
    expect(
      plan.overrides.map((item) => ({
        occurrenceDate: item.occurrenceDate,
        action: item.action,
        completedAt: item.completedAt,
      })),
    ).toEqual([
      {
        occurrenceDate: '2026-12-07',
        action: 'modify',
        completedAt: '2026-12-07T01:00:00.000Z',
      },
    ])
    expect(plan.event.date).toBe('2026-12-01')
  })

  it('E16 每周改每天，删除和完成都留在原来的日子上', () => {
    const event = makeEvent()
    const overrides: SeriesOverride[] = [
      {
        occurrenceDate: '2026-12-08',
        action: 'cancel',
        patch: {},
        completedAt: null,
      },
      {
        occurrenceDate: '2026-12-15',
        action: 'modify',
        patch: {},
        completedAt: '2026-12-15T01:00:00.000Z',
      },
    ]
    const input = makeInput(event, {
      date: '2026-12-22',
      repeat: { type: 'daily' },
    })
    const plan = planEventSeriesChange({
      event,
      overrides,
      scope: 'all',
      occurrenceDate: '2026-12-22',
      input,
    })
    const dates = expandPlan(plan, '2026-12-01', '2026-12-31')
    expect(dates).toHaveLength(30)
    expect(dates).not.toContain('2026-12-08')
    expect(dates).toContain('2026-12-01')
    expect(dates).toContain('2026-12-31')
    expect(
      plan.overrides
        .filter((item) => item.completedAt !== null)
        .map((item) => item.occurrenceDate),
    ).toEqual(['2026-12-15'])
    expect(
      plan.overrides.filter((item) => item.action === 'cancel').map((item) => item.occurrenceDate),
    ).toEqual(['2026-12-08'])
  })

  it('E17 每周改每月 22 日、共 2 次，全部：从点开的日期开始数，不往回退', () => {
    const event = makeEvent({
      date: '2026-10-06',
      rule: buildRule('2026-10-06', { type: 'weekly' }),
    })
    const input = makeInput(event, {
      date: '2026-12-22',
      repeat: {
        type: 'custom',
        n: 1,
        unit: 'month',
        monthday: 22,
        end: { type: 'count', count: 2 },
      },
    })
    const plan = planEventSeriesChange({
      event,
      overrides: [],
      scope: 'all',
      occurrenceDate: '2026-12-22',
      input,
    })
    expect(plan.event.date).toBe('2026-12-22')
    expect(expandPlan(plan, '2026-10-01', '2027-02-28')).toEqual([
      '2026-12-22',
      '2027-01-22',
    ])
  })

  it('E18 有结束日期，表单日期超过它，结束日期跟着变成表单日期', () => {
    const event = makeEvent({
      date: '2026-12-01',
      rule: buildRule('2026-12-01', {
        type: 'custom',
        n: 1,
        unit: 'week',
        weekdays: ['TU'],
        end: { type: 'until', date: '2026-12-29' },
      }),
    })
    const input = makeInput(event, {
      date: '2026-12-30',
      repeat: {
        type: 'custom',
        n: 1,
        unit: 'week',
        weekdays: ['TU'],
        end: { type: 'until', date: '2026-12-29' },
      },
    })
    const plan = planEventSeriesChange({
      event,
      overrides: [],
      scope: 'all',
      occurrenceDate: '2026-12-29',
      input,
    })
    expect(expandPlan(plan, '2026-12-01', '2026-12-31')).toEqual([
      '2026-12-02',
      '2026-12-09',
      '2026-12-16',
      '2026-12-23',
      '2026-12-30',
    ])
    expect(plan.event.rule).toEqual({
      type: 'rrule',
      rrule: 'FREQ=WEEKLY;INTERVAL=1;BYDAY=WE;WKST=MO;UNTIL=20261230',
    })
  })

  it('E19 每周三、周日改日期为 12-08，全部：规则不动，只挪点开的一次', () => {
    const event = makeEvent({
      date: '2026-12-02',
      rule: buildRule('2026-12-02', {
        type: 'custom',
        n: 1,
        unit: 'week',
        weekdays: ['WE', 'SU'],
        end: { type: 'never' },
      }),
    })
    const input = makeInput(event, {
      date: '2026-12-08',
      repeat: customWeek(['WE', 'SU']),
    })
    const plan = planEventSeriesChange({
      event,
      overrides: [],
      scope: 'all',
      occurrenceDate: '2026-12-06',
      input,
    })
    expect(plan.event.date).toBe('2026-12-02')
    expect(plan.event.rule).toEqual(event.rule)
    expect(
      plan.overrides.map((item) => ({
        occurrenceDate: item.occurrenceDate,
        patch: item.patch,
      })),
    ).toEqual([
      { occurrenceDate: '2026-12-06', patch: { date: '2026-12-08' } },
    ])
    expect(expandPlan(plan, '2026-12-01', '2026-12-17')).toEqual([
      '2026-12-02',
      '2026-12-08',
      '2026-12-09',
      '2026-12-13',
      '2026-12-16',
    ])
  })

  it('E20 每周三、周日改标题和日期，这次和以后：新的一段从点开那次开始，patch.date 落在第一次', () => {
    const event = makeEvent({
      date: '2026-12-02',
      rule: buildRule('2026-12-02', {
        type: 'custom',
        n: 1,
        unit: 'week',
        weekdays: ['WE', 'SU'],
        end: { type: 'never' },
      }),
    })
    const input = makeInput(event, {
      date: '2026-12-08',
      title: '新标题',
      repeat: customWeek(['WE', 'SU']),
    })
    const plan = planEventSeriesChange({
      event,
      overrides: [],
      scope: 'after',
      occurrenceDate: '2026-12-06',
      input,
    })
    expect(plan.scope).toBe('after')
    expect(plan.newEvent?.date).toBe('2026-12-06')
    expect(plan.newEvent?.title).toBe('新标题')
    expect(plan.newOverrides).toEqual([
      {
        occurrenceDate: '2026-12-06',
        action: 'modify',
        patch: { date: '2026-12-08' },
        completedAt: null,
      },
    ])
    expect(expandPlan(plan, '2026-12-01', '2026-12-17')).toEqual([
      '2026-12-02',
      '2026-12-08',
      '2026-12-09',
      '2026-12-13',
      '2026-12-16',
    ])
    expect(expandPlan({ ...plan, newEvent: undefined }, '2026-12-01', '2026-12-17')).toEqual([
      '2026-12-02',
    ])
  })

  it('E21 自定义每 2 周（周二）改到周三，星期几跟着新日期', () => {
    const event = makeEvent({
      date: '2026-12-01',
      rule: buildRule('2026-12-01', {
        type: 'custom',
        n: 2,
        unit: 'week',
        weekdays: ['TU'],
        end: { type: 'never' },
      }),
    })
    const input = makeInput(event, {
      date: '2026-12-16',
      repeat: customWeek(['TU'], 2),
    })
    const plan = planEventSeriesChange({
      event,
      overrides: [],
      scope: 'all',
      occurrenceDate: '2026-12-15',
      input,
    })
    expect(plan.event.rule).toEqual({
      type: 'rrule',
      rrule: 'FREQ=WEEKLY;INTERVAL=2;BYDAY=WE;WKST=MO',
    })
    expect(expandPlan(plan, '2026-12-01', '2027-01-05')).toEqual([
      '2026-12-02',
      '2026-12-16',
      '2026-12-30',
    ])
  })

  it('E22 首次日期写的是 12-02、第一次是 12-08：改日期按第一次真正发生的日子算', () => {
    const event = makeEvent({
      date: '2026-12-02',
      rule: buildRule('2026-12-02', {
        type: 'custom',
        n: 1,
        unit: 'week',
        weekdays: ['TU'],
        end: { type: 'never' },
      }),
    })
    const input = makeInput(event, {
      date: '2026-12-21',
      repeat: customWeek(['TU']),
    })
    const plan = planEventSeriesChange({
      event,
      overrides: [],
      scope: 'all',
      occurrenceDate: '2026-12-22',
      input,
    })
    expect(plan.event.date).toBe('2026-12-07')
    expect(expandPlan(plan, '2026-12-01', '2027-01-05')).toEqual([
      '2026-12-07',
      '2026-12-14',
      '2026-12-21',
      '2026-12-28',
      '2027-01-04',
    ])
  })

  it('E25 只改提醒：单独改成全天的那一次留着自己原来的提醒', () => {
    const event = makeEvent()
    const overrides: SeriesOverride[] = [
      {
        occurrenceDate: '2026-12-15',
        action: 'modify',
        patch: {
          allDay: true,
          startTime: null,
          endTime: null,
          remindMinutes: null,
        },
        completedAt: null,
      },
    ]
    const input = makeInput(event, {
      date: '2026-12-22',
      remindMinutes: 30,
      repeat: weeklyOption(),
    })
    const plan = planEventSeriesChange({
      event,
      overrides,
      scope: 'all',
      occurrenceDate: '2026-12-22',
      input,
    })
    expect(plan.event.remindMinutes).toBe(30)
    const kept = plan.overrides.find(
      (item) => item.occurrenceDate === '2026-12-15',
    )
    expect(kept).toMatchObject({
      action: 'modify',
      patch: {
        allDay: true,
        startTime: null,
        endTime: null,
        remindMinutes: null,
      },
    })
  })

  it('改历史里单独挪过的日期再改重复：落在表单日期，去掉原来的 patch.date', () => {
    const event = makeEvent()
    const overrides: SeriesOverride[] = [
      {
        occurrenceDate: '2026-12-22',
        action: 'modify',
        patch: { date: '2026-12-23' },
        completedAt: null,
      },
    ]
    const input = makeInput(event, {
      date: '2026-12-23',
      repeat: { type: 'daily' },
    })
    const plan = planEventSeriesChange({
      event,
      overrides,
      scope: 'all',
      occurrenceDate: '2026-12-22',
      input,
    })
    expect(
      plan.overrides.some((item) => item.patch.date === '2026-12-24'),
    ).toBe(false)
    const dates = expandPlan(plan, '2026-12-01', '2026-12-31')
    const count23 = dates.filter((date) => date === '2026-12-23').length
    expect(count23).toBe(1)
    expect(dates.filter((date) => date === '2026-12-24').length).toBe(1)
  })

  it('改成不重复：保留点开那一次的完成状态', () => {
    const event = makeEvent()
    const overrides: SeriesOverride[] = [
      {
        occurrenceDate: '2026-12-15',
        action: 'modify',
        patch: {},
        completedAt: '2026-12-15T01:00:00.000Z',
      },
    ]
    const input = makeInput(event, {
      date: '2026-12-15',
      repeat: { type: 'none' },
    })
    const plan = planEventSeriesChange({
      event,
      overrides,
      scope: 'all',
      occurrenceDate: '2026-12-15',
      input,
    })
    expect(plan.event.completedAt).toBe('2026-12-15T01:00:00.000Z')
  })

  it('E24 分类删掉后两边都按「其他」比较：没改分类就不改写原分类，也不动单独改过的分类', () => {
    const event = makeEvent({ categoryId: 'cat-deleted' })
    const overrides: SeriesOverride[] = [
      {
        occurrenceDate: '2026-12-08',
        action: 'modify',
        patch: { categoryId: 'cat-b' },
        completedAt: null,
      },
    ]
    const input = makeInput(event, {
      date: '2026-12-22',
      title: '新标题',
      categoryId: 'cat-default',
      repeat: weeklyOption(),
    })
    const plan = planEventSeriesChange({
      event,
      overrides,
      scope: 'all',
      occurrenceDate: '2026-12-22',
      input,
      normalizeCategory: (value) =>
        value === 'cat-deleted' ? 'cat-default' : value,
    })
    expect(plan.event.title).toBe('新标题')
    expect(plan.event.categoryId).toBe('cat-deleted')
    expect(plan.overrides).toEqual([
      {
        occurrenceDate: '2026-12-08',
        action: 'modify',
        patch: { categoryId: 'cat-b' },
        completedAt: null,
      },
    ])
  })

  it('改重复后点开那一天的完成不会被另一条 cancel 盖住', () => {
    const event = makeEvent()
    const overrides: SeriesOverride[] = [
      {
        occurrenceDate: '2026-12-15',
        action: 'modify',
        patch: {},
        completedAt: '2026-12-15T01:00:00.000Z',
      },
      {
        occurrenceDate: '2026-12-22',
        action: 'cancel',
        patch: {},
        completedAt: null,
      },
    ]
    const input = makeInput(event, {
      date: '2026-12-22',
      repeat: { type: 'daily' },
    })
    const plan = planEventSeriesChange({
      event,
      overrides,
      scope: 'all',
      occurrenceDate: '2026-12-15',
      input,
    })
    const atFormDate = plan.overrides.find(
      (item) => item.occurrenceDate === '2026-12-22',
    )
    expect(atFormDate).toMatchObject({
      action: 'modify',
      completedAt: '2026-12-15T01:00:00.000Z',
    })
    expect(expandPlan(plan, '2026-12-01', '2026-12-31')).toContain(
      '2026-12-22',
    )
  })
})


describe('docs/07 第 2.1 节 E26–E30 与第 2 次返工', () => {
  it('E26 从单独改成全天的那一次点开改提醒：只写进它自己的 patch，整条和别的都不动', () => {
    const event = makeEvent()
    const overrides: SeriesOverride[] = [
      {
        occurrenceDate: '2026-12-15',
        action: 'modify',
        patch: {
          allDay: true,
          startTime: null,
          endTime: null,
          remindMinutes: null,
        },
        completedAt: null,
      },
    ]
    const input = makeInput(event, {
      date: '2026-12-15',
      allDay: true,
      startTime: null,
      endTime: null,
      remindMinutes: 240,
      repeat: weeklyOption(),
    })
    const plan = planEventSeriesChange({
      event,
      overrides,
      scope: 'all',
      occurrenceDate: '2026-12-15',
      input,
    })
    expect(plan.event.remindMinutes).toBeNull()
    expect(plan.event.allDay).toBe(false)
    expect(plan.overrides).toEqual([
      {
        occurrenceDate: '2026-12-15',
        action: 'modify',
        patch: {
          allDay: true,
          startTime: null,
          endTime: null,
          remindMinutes: 240,
        },
        completedAt: null,
      },
    ])
    expect(expandPlan(plan, '2026-12-01', '2026-12-31')).toEqual([
      '2026-12-01',
      '2026-12-08',
      '2026-12-15',
      '2026-12-22',
      '2026-12-29',
    ])

    const afterPlan = planEventSeriesChange({
      event,
      overrides,
      scope: 'after',
      occurrenceDate: '2026-12-15',
      input,
    })
    expect(afterPlan.event.remindMinutes).toBeNull()
    expect(afterPlan.event.allDay).toBe(false)
    expect(afterPlan.newEvent?.remindMinutes).toBeNull()
    expect(afterPlan.newEvent?.allDay).toBe(false)
    expect(afterPlan.newOverrides).toEqual([
      {
        occurrenceDate: '2026-12-15',
        action: 'modify',
        patch: {
          allDay: true,
          startTime: null,
          endTime: null,
          remindMinutes: 240,
        },
        completedAt: null,
      },
    ])
    expect(expandPlan(afterPlan, '2026-12-01', '2026-12-31')).toEqual([
      '2026-12-01',
      '2026-12-08',
      '2026-12-15',
      '2026-12-22',
      '2026-12-29',
    ])

    // 全天的提醒数值刚好也是钟点提醒可用的值（60 分钟）时，也不能写进有钟点的整条。
    const safeRemind = planEventSeriesChange({
      event,
      overrides,
      scope: 'all',
      occurrenceDate: '2026-12-15',
      input: makeInput(event, {
        date: '2026-12-15',
        allDay: true,
        startTime: null,
        endTime: null,
        remindMinutes: 60,
        repeat: weeklyOption(),
      }),
    })
    expect(safeRemind.event.remindMinutes).toBeNull()
    expect(
      safeRemind.overrides.find(
        (item) => item.occurrenceDate === '2026-12-15',
      )?.patch.remindMinutes,
    ).toBe(60)
  })

  it('E27 选了好几个星期几、有结束日期：挪一次不动结束日期，不多出别的日子', () => {
    const repeat: EventInput['repeat'] = {
      type: 'custom',
      n: 1,
      unit: 'week',
      weekdays: ['MO', 'TU', 'WE', 'TH', 'FR'],
      end: { type: 'until', date: '2026-12-18' },
    }
    const event = makeEvent({
      date: '2026-12-14',
      rule: buildRule('2026-12-14', repeat),
    })
    const input = makeInput(event, {
      date: '2026-12-28',
      repeat,
    })
    const plan = planEventSeriesChange({
      event,
      overrides: [],
      scope: 'all',
      occurrenceDate: '2026-12-18',
      input,
    })
    expect(plan.event.rule).toEqual(event.rule)
    expect(expandPlan(plan, '2026-12-01', '2026-12-31')).toEqual([
      '2026-12-14',
      '2026-12-15',
      '2026-12-16',
      '2026-12-17',
      '2026-12-28',
    ])
  })

  it('E28 只选一个星期几改日期：星期几发旧的或新的，结果完全一样', () => {
    const event = makeEvent({
      date: '2026-12-01',
      rule: buildRule('2026-12-01', customWeek(['TU'])),
    })
    const overrides: SeriesOverride[] = [
      {
        occurrenceDate: '2026-12-08',
        action: 'modify',
        patch: {},
        completedAt: '2026-12-08T01:00:00.000Z',
      },
      {
        occurrenceDate: '2026-12-29',
        action: 'cancel',
        patch: {},
        completedAt: null,
      },
    ]
    const variants: Array<EventInput['repeat']> = [
      customWeek(['TU']),
      customWeek(['WE']),
      { type: 'weekly' },
    ]
    const plans = variants.map((repeat) =>
      planEventSeriesChange({
        event,
        overrides,
        scope: 'all',
        occurrenceDate: '2026-12-22',
        input: makeInput(event, {
          date: '2026-12-23',
          repeat,
        }),
      }),
    )
    for (const plan of plans.slice(1)) {
      expect(plan).toEqual(plans[0])
    }
    const plan = plans[0]
    expect(plan.event.rule).toEqual({
      type: 'rrule',
      rrule: 'FREQ=WEEKLY;INTERVAL=1;BYDAY=WE;WKST=MO',
    })
    expect(expandPlan(plan, '2026-12-01', '2026-12-31')).toEqual([
      '2026-12-02',
      '2026-12-09',
      '2026-12-16',
      '2026-12-23',
    ])
    expect(
      plan.overrides.find((item) => item.occurrenceDate === '2026-12-09'),
    ).toMatchObject({
      action: 'modify',
      completedAt: '2026-12-08T01:00:00.000Z',
    })
    expect(
      plan.overrides.find((item) => item.occurrenceDate === '2026-12-30'),
    ).toMatchObject({ action: 'cancel' })
  })

  it('E28 预设「每周」和「自定义每 1 周选一天」之间，改日期不会算成改重复', () => {
    const event = makeEvent()
    const variants: Array<EventInput['repeat']> = [
      { type: 'weekly' },
      customWeek(['TU']),
      customWeek(['WE']),
    ]
    const plans = variants.map((repeat) =>
      planEventSeriesChange({
        event,
        overrides: [],
        scope: 'all',
        occurrenceDate: '2026-12-22',
        input: makeInput(event, {
          date: '2026-12-23',
          repeat,
        }),
      }),
    )
    for (const plan of plans.slice(1)) {
      expect(plan).toEqual(plans[0])
    }
    expect(plans[0].event.rule).toEqual({
      type: 'rrule',
      rrule: 'FREQ=WEEKLY;BYDAY=WE;WKST=MO',
    })
  })

  it('E28 改日期时星期几发旧的新的都保留共几次、到某一天、每 N 周', () => {
    const cases: Array<{
      name: string
      base: EventInput['repeat']
      oldRepeat: EventInput['repeat']
      newRepeat: EventInput['repeat']
      expectRulePart: string
    }> = [
      {
        name: '共 5 次',
        base: customWeek(['TU'], 1, { type: 'count', count: 5 }),
        oldRepeat: customWeek(['TU'], 1, { type: 'count', count: 5 }),
        newRepeat: customWeek(['WE'], 1, { type: 'count', count: 5 }),
        expectRulePart: 'COUNT=5',
      },
      {
        name: '到 12-29',
        base: customWeek(['TU'], 1, {
          type: 'until',
          date: '2026-12-29',
        }),
        oldRepeat: customWeek(['TU'], 1, {
          type: 'until',
          date: '2026-12-29',
        }),
        newRepeat: customWeek(['WE'], 1, {
          type: 'until',
          date: '2026-12-29',
        }),
        expectRulePart: 'UNTIL=20261229',
      },
      {
        name: '每 2 周',
        base: customWeek(['TU'], 2),
        oldRepeat: customWeek(['TU'], 2),
        newRepeat: customWeek(['WE'], 2),
        expectRulePart: 'INTERVAL=2',
      },
    ]
    for (const item of cases) {
      const event = makeEvent({
        date: '2026-12-01',
        rule: buildRule('2026-12-01', item.base),
      })
      const plans = [item.oldRepeat, item.newRepeat].map((repeat) =>
        planEventSeriesChange({
          event,
          overrides: [],
          scope: 'all',
          occurrenceDate: '2026-12-22',
          input: makeInput(event, {
            date: '2026-12-23',
            repeat,
          }),
        }),
      )
      expect(plans[1], item.name).toEqual(plans[0])
      const rule = plans[0].event.rule
      expect(rule.type, item.name).toBe('rrule')
      if (rule.type !== 'rrule') continue
      expect(rule.rrule, item.name).toContain(item.expectRulePart)
      expect(rule.rrule, item.name).toContain('BYDAY=WE')
    }
  })

  it('E30 每月 22 日单独挪到 12-23 再点开：原样发回 repeat，规则不变、那一次还在 12-23', () => {
    const event = makeEvent({
      date: '2026-01-22',
      rule: buildRule('2026-01-22', { type: 'monthly' }),
    })
    const fetched = parseRuleWithMonthday(event.date, rruleOf(event.rule))
    expect(fetched).toEqual({ type: 'monthly', monthday: 22 })
    const overrides: SeriesOverride[] = [
      {
        occurrenceDate: '2026-12-22',
        action: 'modify',
        patch: { date: '2026-12-23' },
        completedAt: null,
      },
    ]
    const plan = planEventSeriesChange({
      event,
      overrides,
      scope: 'all',
      occurrenceDate: '2026-12-22',
      input: makeInput(event, {
        date: '2026-12-23',
        title: '新标题',
        repeat: fetched as EventInput['repeat'],
      }),
    })
    expect(plan.event.rule).toEqual({
      type: 'rrule',
      rrule: 'FREQ=MONTHLY;BYMONTHDAY=22',
    })
    expect(plan.event.title).toBe('新标题')
    expect(plan.overrides).toEqual(overrides)
    expect(expandPlan(plan, '2026-12-01', '2027-01-31')).toEqual([
      '2026-12-23',
      '2027-01-22',
    ])
  })

  it('每月 31 日从 02-28 点开：原样发回 repeat，还是每月 31 日', () => {
    const event = makeEvent({
      date: '2026-01-31',
      rule: buildRule('2026-01-31', { type: 'monthly' }),
    })
    const fetched = parseRuleWithMonthday(event.date, rruleOf(event.rule))
    expect(fetched).toEqual({ type: 'monthly', monthday: 31 })
    const plan = planEventSeriesChange({
      event,
      overrides: [],
      scope: 'all',
      occurrenceDate: '2026-02-28',
      input: makeInput(event, {
        date: '2026-02-28',
        title: '新标题',
        repeat: fetched as EventInput['repeat'],
      }),
    })
    expect(plan.event.rule).toEqual({
      type: 'rrule',
      rrule: 'FREQ=MONTHLY;BYMONTHDAY=28,29,30,31;BYSETPOS=-1',
    })
    expect(expandPlan(plan, '2026-01-01', '2026-05-31')).toEqual([
      '2026-01-31',
      '2026-02-28',
      '2026-03-31',
      '2026-04-30',
      '2026-05-31',
    ])
  })

  it('每月、每年和自定义按月按年的 repeat 都带 monthday，和首次日期几号一样也带', () => {
    expect(
      parseRuleWithMonthday(
        '2026-01-22',
        rruleOf(buildRule('2026-01-22', { type: 'monthly' })),
      ),
    ).toEqual({ type: 'monthly', monthday: 22 })
    expect(
      parseRuleWithMonthday(
        '2026-03-15',
        rruleOf(buildRule('2026-03-15', { type: 'yearly' })),
      ),
    ).toEqual({ type: 'yearly', monthday: 15 })
    expect(
      parseRuleWithMonthday(
        '2026-01-22',
        rruleOf(
          buildRule('2026-01-22', {
            type: 'custom',
            n: 2,
            unit: 'month',
            end: { type: 'never' },
          }),
        ),
      ),
    ).toEqual({
      type: 'custom',
      n: 2,
      unit: 'month',
      monthday: 22,
      end: { type: 'never' },
    })
    expect(
      parseRuleWithMonthday(
        '2026-03-15',
        rruleOf(
          buildRule('2026-03-15', {
            type: 'custom',
            n: 2,
            unit: 'year',
            end: { type: 'until', date: '2027-03-15' },
          }),
        ),
      ),
    ).toEqual({
      type: 'custom',
      n: 2,
      unit: 'year',
      monthday: 15,
      end: { type: 'until', date: '2027-03-15' },
    })
  })

  it('工作日重复：落回表单日期那一次要去掉那天原来的 patch.date', () => {
    const event = makeEvent({
      date: '2026-12-28',
      rule: buildRule('2026-12-28', { type: 'workday' }),
      startTime: '14:00',
      endTime: '15:00',
    })
    const overrides: SeriesOverride[] = [
      {
        occurrenceDate: '2027-01-01',
        action: 'modify',
        patch: { date: '2026-12-29' },
        completedAt: null,
      },
      {
        occurrenceDate: '2026-12-30',
        action: 'modify',
        patch: { date: '2027-01-01' },
        completedAt: null,
      },
    ]
    const plan = planEventSeriesChange({
      event,
      overrides,
      scope: 'all',
      occurrenceDate: '2026-12-30',
      input: makeInput(event, {
        date: '2027-01-01',
        repeat: { type: 'weekly' },
      }),
    })
    expect(
      plan.overrides.some(
        (item) =>
          item.occurrenceDate === '2027-01-01' &&
          item.patch.date !== undefined,
      ),
    ).toBe(false)
    expect(expandPlan(plan, '2026-12-01', '2027-01-31')).toEqual([
      '2027-01-01',
      '2027-01-08',
      '2027-01-15',
      '2027-01-22',
      '2027-01-29',
    ])
  })

  it('每周二删了 12-08：12-22 改到 12-08 并改成每天，12-08 要看得到', () => {
    const event = makeEvent()
    const overrides: SeriesOverride[] = [
      {
        occurrenceDate: '2026-12-08',
        action: 'cancel',
        patch: {},
        completedAt: null,
      },
    ]
    const input = makeInput(event, {
      date: '2026-12-08',
      repeat: { type: 'daily' },
    })
    const plan = planEventSeriesChange({
      event,
      overrides,
      scope: 'all',
      occurrenceDate: '2026-12-22',
      input,
    })
    const dates = expandPlan(plan, '2026-12-01', '2026-12-31')
    expect(dates).toContain('2026-12-08')
    expect(dates).toHaveLength(31)
  })

  it('E17 换成重复 5 次：从点开的那天数起，不往回退', () => {
    const event = makeEvent({
      date: '2026-10-06',
      rule: buildRule('2026-10-06', { type: 'weekly' }),
    })
    const input = makeInput(event, {
      date: '2026-12-22',
      repeat: {
        type: 'custom',
        n: 1,
        unit: 'month',
        monthday: 22,
        end: { type: 'count', count: 5 },
      },
    })
    const plan = planEventSeriesChange({
      event,
      overrides: [],
      scope: 'all',
      occurrenceDate: '2026-12-22',
      input,
    })
    expect(expandPlan(plan, '2026-10-01', '2027-05-31')).toEqual([
      '2026-12-22',
      '2027-01-22',
      '2027-02-22',
      '2027-03-22',
      '2027-04-22',
    ])
  })
})

describe('docs/07 第 2.1 节 E31–E36 与第 3 次返工', () => {
  it('E31 自定义每周二，12-22 早先挪到 12-23；点开 12-23 加结束日期，这次和以后：点开那次留在 12-23', () => {
    const event = makeEvent({
      date: '2026-12-01',
      rule: buildRule('2026-12-01', customWeek(['TU'])),
    })
    const overrides: SeriesOverride[] = [
      {
        occurrenceDate: '2026-12-22',
        action: 'modify',
        patch: { date: '2026-12-23' },
        completedAt: null,
      },
    ]
    const repeat = customWeek(['TU'], 1, {
      type: 'until',
      date: '2027-01-31',
    })
    const input = makeInput(event, {
      date: '2026-12-23',
      repeat,
    })
    const plan = planEventSeriesChange({
      event,
      overrides,
      scope: 'after',
      occurrenceDate: '2026-12-22',
      input,
    })
    expect(plan.scope).toBe('after')
    expect(plan.newEvent?.date).toBe('2026-12-22')
    expect(plan.newEvent?.rule).toEqual({
      type: 'rrule',
      rrule:
        'FREQ=WEEKLY;INTERVAL=1;BYDAY=TU;WKST=MO;UNTIL=20270131',
    })
    expect(plan.newOverrides).toEqual([
      {
        occurrenceDate: '2026-12-22',
        action: 'modify',
        patch: { date: '2026-12-23' },
        completedAt: null,
      },
    ])
    expect(expandPlan(plan, '2026-12-01', '2027-02-01')).toEqual([
      '2026-12-01',
      '2026-12-08',
      '2026-12-15',
      '2026-12-23',
      '2026-12-29',
      '2027-01-05',
      '2027-01-12',
      '2027-01-19',
      '2027-01-26',
    ])
  })

  it('E32 同 E31，范围改成全部：点开那次也留在 12-23，规则加结束日期', () => {
    const event = makeEvent({
      date: '2026-12-01',
      rule: buildRule('2026-12-01', customWeek(['TU'])),
    })
    const overrides: SeriesOverride[] = [
      {
        occurrenceDate: '2026-12-22',
        action: 'modify',
        patch: { date: '2026-12-23' },
        completedAt: null,
      },
    ]
    const repeat = customWeek(['TU'], 1, {
      type: 'until',
      date: '2027-01-31',
    })
    const input = makeInput(event, {
      date: '2026-12-23',
      repeat,
    })
    const plan = planEventSeriesChange({
      event,
      overrides,
      scope: 'all',
      occurrenceDate: '2026-12-22',
      input,
    })
    expect(plan.event.date).toBe('2026-12-01')
    expect(plan.event.rule).toEqual({
      type: 'rrule',
      rrule:
        'FREQ=WEEKLY;INTERVAL=1;BYDAY=TU;WKST=MO;UNTIL=20270131',
    })
    expect(plan.overrides).toEqual([
      {
        occurrenceDate: '2026-12-22',
        action: 'modify',
        patch: { date: '2026-12-23' },
        completedAt: null,
      },
    ])
    expect(expandPlan(plan, '2026-12-01', '2027-02-01')).toEqual([
      '2026-12-01',
      '2026-12-08',
      '2026-12-15',
      '2026-12-23',
      '2026-12-29',
      '2027-01-05',
      '2027-01-12',
      '2027-01-19',
      '2027-01-26',
    ])
  })

  it('E33 工作日到 12-18；点开 12-18 改到周六 12-19、结束日期 12-25，这次和以后：12-19 留着，后面按工作日', () => {
    const event = makeEvent({
      date: '2026-12-14',
      rule: buildRule('2026-12-14', { type: 'workday' }),
    })
    const repeat: EventInput['repeat'] = {
      type: 'custom',
      n: 1,
      unit: 'week',
      weekdays: ['MO', 'TU', 'WE', 'TH', 'FR'],
      end: { type: 'until', date: '2026-12-25' },
    }
    const input = makeInput(event, {
      date: '2026-12-19',
      repeat,
    })
    const plan = planEventSeriesChange({
      event,
      overrides: [],
      scope: 'after',
      occurrenceDate: '2026-12-18',
      input,
    })
    expect(plan.scope).toBe('after')
    expect(plan.newEvent?.date).toBe('2026-12-18')
    expect(plan.newEvent?.rule).toEqual({
      type: 'rrule',
      rrule:
        'FREQ=WEEKLY;INTERVAL=1;BYDAY=MO,TU,WE,TH,FR;WKST=MO;UNTIL=20261225',
    })
    expect(plan.newOverrides).toEqual([
      {
        occurrenceDate: '2026-12-18',
        action: 'modify',
        patch: { date: '2026-12-19' },
        completedAt: null,
      },
    ])
    expect(expandPlan(plan, '2026-12-01', '2026-12-31')).toEqual([
      '2026-12-14',
      '2026-12-15',
      '2026-12-16',
      '2026-12-17',
      '2026-12-19',
      '2026-12-21',
      '2026-12-22',
      '2026-12-23',
      '2026-12-24',
      '2026-12-25',
    ])
  })

  it('E34 同 E33，范围改成全部：结束日期 12-25，12-18 挪到 12-19', () => {
    const event = makeEvent({
      date: '2026-12-14',
      rule: buildRule('2026-12-14', { type: 'workday' }),
    })
    const repeat: EventInput['repeat'] = {
      type: 'custom',
      n: 1,
      unit: 'week',
      weekdays: ['MO', 'TU', 'WE', 'TH', 'FR'],
      end: { type: 'until', date: '2026-12-25' },
    }
    const input = makeInput(event, {
      date: '2026-12-19',
      repeat,
    })
    const plan = planEventSeriesChange({
      event,
      overrides: [],
      scope: 'all',
      occurrenceDate: '2026-12-18',
      input,
    })
    expect(plan.event.date).toBe('2026-12-14')
    expect(plan.event.rule).toEqual({
      type: 'rrule',
      rrule:
        'FREQ=WEEKLY;INTERVAL=1;BYDAY=MO,TU,WE,TH,FR;WKST=MO;UNTIL=20261225',
    })
    expect(plan.overrides).toEqual([
      {
        occurrenceDate: '2026-12-18',
        action: 'modify',
        patch: { date: '2026-12-19' },
        completedAt: null,
      },
    ])
    expect(expandPlan(plan, '2026-12-01', '2026-12-31')).toEqual([
      '2026-12-14',
      '2026-12-15',
      '2026-12-16',
      '2026-12-17',
      '2026-12-19',
      '2026-12-21',
      '2026-12-22',
      '2026-12-23',
      '2026-12-24',
      '2026-12-25',
    ])
  })

  it('E35 每周三、周日，点开 12-06 改到 12-08 并改成共 6 次：次数从点开那次数起，点开那次留在 12-08', () => {
    const event = makeEvent({
      date: '2026-12-02',
      rule: buildRule('2026-12-02', customWeek(['WE', 'SU'])),
    })
    const input = makeInput(event, {
      date: '2026-12-08',
      repeat: customWeek(['WE', 'SU'], 1, { type: 'count', count: 6 }),
    })
    const plan = planEventSeriesChange({
      event,
      overrides: [],
      scope: 'all',
      occurrenceDate: '2026-12-06',
      input,
    })
    expect(plan.event.date).toBe('2026-12-06')
    expect(plan.event.rule).toEqual({
      type: 'rrule',
      rrule: 'FREQ=WEEKLY;INTERVAL=1;BYDAY=WE,SU;WKST=MO;COUNT=6',
    })
    expect(plan.overrides).toEqual([
      {
        occurrenceDate: '2026-12-06',
        action: 'modify',
        patch: { date: '2026-12-08' },
        completedAt: null,
      },
    ])
    expect(expandPlan(plan, '2026-12-01', '2027-01-15')).toEqual([
      '2026-12-08',
      '2026-12-09',
      '2026-12-13',
      '2026-12-16',
      '2026-12-20',
      '2026-12-23',
    ])
  })

  it('E36 每天，点开周三 12-16 改成每周二，这次和以后：原来的到 12-15，新的从 12-22 开始', () => {
    const event = makeEvent({
      date: '2026-12-01',
      rule: buildRule('2026-12-01', { type: 'daily' }),
    })
    const input = makeInput(event, {
      date: '2026-12-16',
      repeat: customWeek(['TU']),
    })
    const plan = planEventSeriesChange({
      event,
      overrides: [],
      scope: 'after',
      occurrenceDate: '2026-12-16',
      input,
    })
    expect(plan.scope).toBe('after')
    expect(plan.newEvent?.date).toBe('2026-12-16')
    expect(plan.newEvent?.rule).toEqual({
      type: 'rrule',
      rrule: 'FREQ=WEEKLY;INTERVAL=1;BYDAY=TU;WKST=MO',
    })
    expect(expandPlan(plan, '2026-12-01', '2027-01-15')).toEqual([
      '2026-12-01',
      '2026-12-02',
      '2026-12-03',
      '2026-12-04',
      '2026-12-05',
      '2026-12-06',
      '2026-12-07',
      '2026-12-08',
      '2026-12-09',
      '2026-12-10',
      '2026-12-11',
      '2026-12-12',
      '2026-12-13',
      '2026-12-14',
      '2026-12-15',
      '2026-12-22',
      '2026-12-29',
      '2027-01-05',
      '2027-01-12',
    ])
  })

  it('E59 只选一个星期几、原来的还在、新日期的却不在还多选了别的：星期几不动、日期只挪点开的这一次', () => {
    const event = makeEvent({
      date: '2026-12-01',
      rule: buildRule('2026-12-01', customWeek(['TU'])),
    })
    const input = makeInput(event, {
      date: '2026-12-23',
      repeat: customWeek(['TU', 'FR']),
    })
    const plan = planEventSeriesChange({
      event,
      overrides: [],
      scope: 'after',
      occurrenceDate: '2026-12-22',
      input,
    })
    expect(plan.scope).toBe('after')
    expect(plan.newEvent?.date).toBe('2026-12-22')
    expect(expandPlan(plan, '2026-12-01', '2027-01-10')).toEqual([
      '2026-12-01',
      '2026-12-08',
      '2026-12-15',
      '2026-12-23',
      '2026-12-25',
      '2026-12-29',
      '2027-01-01',
      '2027-01-05',
      '2027-01-08',
    ])
  })

  it('改重复时表单日期不在选中的星期几里：点开那次的完成状态跟着到表单日期', () => {
    const event = makeEvent({
      date: '2026-12-01',
      rule: buildRule('2026-12-01', customWeek(['TU'])),
    })
    const overrides: SeriesOverride[] = [
      {
        occurrenceDate: '2026-12-22',
        action: 'modify',
        patch: {},
        completedAt: '2026-12-22T01:00:00.000Z',
      },
    ]
    const input = makeInput(event, {
      date: '2026-12-23',
      repeat: customWeek(['TU'], 1, {
        type: 'until',
        date: '2027-01-31',
      }),
    })
    const plan = planEventSeriesChange({
      event,
      overrides,
      scope: 'all',
      occurrenceDate: '2026-12-22',
      input,
    })
    expect(plan.overrides).toEqual([
      {
        occurrenceDate: '2026-12-22',
        action: 'modify',
        patch: { date: '2026-12-23' },
        completedAt: '2026-12-22T01:00:00.000Z',
      },
    ])
    expect(expandPlan(plan, '2026-12-01', '2026-12-31')).toContain(
      '2026-12-23',
    )
  })

  it('按周重复只改结束日期、只改次数，算改了重复', () => {
    const endEvent = makeEvent({
      date: '2026-12-01',
      rule: buildRule('2026-12-01', customWeek(['TU'])),
    })
    const endPlan = planEventSeriesChange({
      event: endEvent,
      overrides: [],
      scope: 'all',
      occurrenceDate: '2026-12-15',
      input: makeInput(endEvent, {
        date: '2026-12-15',
        repeat: customWeek(['TU'], 1, {
          type: 'until',
          date: '2026-12-29',
        }),
      }),
    })
    expect(endPlan.event.rule).toEqual({
      type: 'rrule',
      rrule:
        'FREQ=WEEKLY;INTERVAL=1;BYDAY=TU;WKST=MO;UNTIL=20261229',
    })
    expect(expandPlan(endPlan, '2026-12-01', '2027-01-15')).toEqual([
      '2026-12-01',
      '2026-12-08',
      '2026-12-15',
      '2026-12-22',
      '2026-12-29',
    ])

    const countEvent = makeEvent({
      date: '2026-12-01',
      rule: buildRule(
        '2026-12-01',
        customWeek(['TU'], 1, { type: 'count', count: 5 }),
      ),
    })
    const countPlan = planEventSeriesChange({
      event: countEvent,
      overrides: [],
      scope: 'all',
      occurrenceDate: '2026-12-15',
      input: makeInput(countEvent, {
        date: '2026-12-15',
        repeat: customWeek(['TU'], 1, { type: 'count', count: 8 }),
      }),
    })
    expect(countPlan.event.rule).toEqual({
      type: 'rrule',
      rrule:
        'FREQ=WEEKLY;INTERVAL=1;BYDAY=TU;WKST=MO;COUNT=8',
    })
    expect(expandPlan(countPlan, '2026-12-01', '2027-03-01')).toEqual([
      '2026-12-15',
      '2026-12-22',
      '2026-12-29',
      '2027-01-05',
      '2027-01-12',
      '2027-01-19',
      '2027-01-26',
      '2027-02-02',
    ])
  })

  it('选了好几个星期几、有结束日期：「这次和以后」挪一次，不延长结束日期', () => {
    const repeat: EventInput['repeat'] = {
      type: 'custom',
      n: 1,
      unit: 'week',
      weekdays: ['MO', 'TU', 'WE', 'TH', 'FR'],
      end: { type: 'until', date: '2026-12-18' },
    }
    const event = makeEvent({
      date: '2026-12-14',
      rule: buildRule('2026-12-14', repeat),
    })
    const plan = planEventSeriesChange({
      event,
      overrides: [],
      scope: 'after',
      occurrenceDate: '2026-12-18',
      input: makeInput(event, {
        date: '2026-12-28',
        repeat,
      }),
    })
    expect(plan.scope).toBe('after')
    expect(plan.newEvent?.date).toBe('2026-12-18')
    expect(plan.newEvent?.rule).toEqual({
      type: 'rrule',
      rrule:
        'FREQ=WEEKLY;INTERVAL=1;BYDAY=MO,TU,WE,TH,FR;WKST=MO;UNTIL=20261218',
    })
    expect(plan.newOverrides).toEqual([
      {
        occurrenceDate: '2026-12-18',
        action: 'modify',
        patch: { date: '2026-12-28' },
        completedAt: null,
      },
    ])
    expect(expandPlan(plan, '2026-12-01', '2026-12-31')).toEqual([
      '2026-12-14',
      '2026-12-15',
      '2026-12-16',
      '2026-12-17',
      '2026-12-28',
    ])
  })

  it('从单独改成全天的那次点开：同时改提醒、日期和重复，整条不改提醒，点开那次留着全天和新提醒', () => {
    const event = makeEvent({
      date: '2026-12-01',
      rule: buildRule('2026-12-01', { type: 'weekly' }),
    })
    const overrides: SeriesOverride[] = [
      {
        occurrenceDate: '2026-12-15',
        action: 'modify',
        patch: {
          allDay: true,
          startTime: null,
          endTime: null,
          remindMinutes: null,
        },
        completedAt: null,
      },
    ]
    const input = makeInput(event, {
      date: '2026-12-17',
      allDay: true,
      startTime: null,
      endTime: null,
      remindMinutes: 240,
      repeat: { type: 'workday' },
    })
    const plan = planEventSeriesChange({
      event,
      overrides,
      scope: 'all',
      occurrenceDate: '2026-12-15',
      input,
    })
    expect(plan.event.allDay).toBe(false)
    expect(plan.event.remindMinutes).toBeNull()
    expect(plan.event.rule).toEqual({
      type: 'rrule',
      rrule: 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR;WKST=MO',
    })
    expect(plan.overrides).toEqual([
      {
        occurrenceDate: '2026-12-17',
        action: 'modify',
        patch: {
          allDay: true,
          startTime: null,
          endTime: null,
          remindMinutes: 240,
        },
        completedAt: null,
      },
    ])
    expect(expandPlan(plan, '2026-12-14', '2026-12-19')).toEqual([
      '2026-12-14',
      '2026-12-15',
      '2026-12-16',
      '2026-12-17',
      '2026-12-18',
    ])
  })

  it('点开早先挪过的那次，没动日期、只换星期几：算改了重复，规则换到新的星期几', () => {
    const event = makeEvent({
      date: '2026-12-01',
      rule: buildRule('2026-12-01', customWeek(['TU'])),
    })
    const overrides: SeriesOverride[] = [
      {
        occurrenceDate: '2026-12-22',
        action: 'modify',
        patch: { date: '2026-12-23' },
        completedAt: null,
      },
    ]
    const input = makeInput(event, {
      date: '2026-12-23',
      repeat: customWeek(['WE']),
    })
    const plan = planEventSeriesChange({
      event,
      overrides,
      scope: 'all',
      occurrenceDate: '2026-12-22',
      input,
    })
    expect(plan.event.date).toBe('2026-12-02')
    expect(plan.event.rule).toEqual({
      type: 'rrule',
      rrule: 'FREQ=WEEKLY;INTERVAL=1;BYDAY=WE;WKST=MO',
    })
    expect(expandPlan(plan, '2026-12-01', '2026-12-31')).toEqual([
      '2026-12-02',
      '2026-12-09',
      '2026-12-16',
      '2026-12-23',
      '2026-12-30',
    ])
  })

  it('改重复时结束日期早于点开的那天：报固定提示', () => {
    const event = makeEvent({
      date: '2026-12-01',
      rule: buildRule('2026-12-01', customWeek(['TU'])),
    })
    expect(() =>
      planEventSeriesChange({
        event,
        overrides: [],
        scope: 'after',
        occurrenceDate: '2026-12-22',
        input: makeInput(event, {
          date: '2026-12-23',
          repeat: customWeek(['TU'], 1, {
            type: 'until',
            date: '2026-12-20',
          }),
        }),
      }),
    ).toThrow('这样一次都轮不到，换个星期或者晚一点结束')
  })
})

describe('docs/07 第 2.1 节 E53–E59：第 5 次返工', () => {
  const DONE = '2026-12-08T12:00:00.000Z'

  function expandOld(
    plan: ReturnType<typeof planEventSeriesChange>,
    from: string,
    to: string,
  ): string[] {
    return expandOccurrences(
      plan.event.date,
      plan.event.rule,
      plan.overrides,
      from,
      to,
    )
      .map((item) => item.date)
      .sort()
  }

  function expandNew(
    plan: ReturnType<typeof planEventSeriesChange>,
    from: string,
    to: string,
  ): string[] {
    if (!plan.newEvent) return []
    return expandOccurrences(
      plan.newEvent.date,
      plan.newEvent.rule,
      plan.newOverrides ?? [],
      from,
      to,
    )
      .map((item) => item.date)
      .sort()
  }

  function consecutive(from: string, count: number): string[] {
    const result: string[] = []
    for (let index = 0; index < count; index += 1) {
      result.push(addDays(from, index))
    }
    return result
  }

  function completed(
    plan: ReturnType<typeof planEventSeriesChange>,
    date: string,
  ): boolean {
    const override = [...plan.overrides, ...(plan.newOverrides ?? [])].find(
      (item) => item.occurrenceDate === date,
    )
    return override?.completedAt != null
  }

  it('E53 每天、12-08 完成；点开周三 12-16 改成每周二，全部：照旧往前补，以前的不能没', () => {
    const event = makeEvent({
      date: '2026-12-01',
      rule: buildRule('2026-12-01', { type: 'daily' }),
    })
    const overrides: SeriesOverride[] = [
      {
        occurrenceDate: '2026-12-08',
        action: 'modify',
        patch: {},
        completedAt: DONE,
      },
    ]
    const input = makeInput(event, {
      date: '2026-12-16',
      repeat: customWeek(['TU']),
    })
    const plan = planEventSeriesChange({
      event,
      overrides,
      scope: 'all',
      occurrenceDate: '2026-12-16',
      input,
    })
    expect(expandPlan(plan, '2026-12-01', '2026-12-31')).toEqual([
      '2026-12-01',
      '2026-12-08',
      '2026-12-15',
      '2026-12-22',
      '2026-12-29',
    ])
    expect(
      plan.overrides.find((item) => item.occurrenceDate === '2026-12-08'),
    ).toMatchObject({ action: 'modify', completedAt: DONE })
  })

  it('E53 这次和以后：原来到 12-15，新的一段从 12-22 开始', () => {
    const event = makeEvent({
      date: '2026-12-01',
      rule: buildRule('2026-12-01', { type: 'daily' }),
    })
    const overrides: SeriesOverride[] = [
      {
        occurrenceDate: '2026-12-08',
        action: 'modify',
        patch: {},
        completedAt: DONE,
      },
    ]
    const input = makeInput(event, {
      date: '2026-12-16',
      repeat: customWeek(['TU']),
    })
    const plan = planEventSeriesChange({
      event,
      overrides,
      scope: 'after',
      occurrenceDate: '2026-12-16',
      input,
    })
    expect(plan.scope).toBe('after')
    expect(expandOld(plan, '2026-12-01', '2026-12-31')).toEqual(
      consecutive('2026-12-01', 15),
    )
    expect(expandNew(plan, '2026-12-01', '2026-12-31')).toEqual([
      '2026-12-22',
      '2026-12-29',
    ])
    expect(
      plan.overrides.find((item) => item.occurrenceDate === '2026-12-08'),
    ).toMatchObject({ completedAt: DONE })
  })

  it('E54 每个工作日、12-08 完成；点开周五 12-18 去掉周五，全部：照旧往前补', () => {
    const event = makeEvent({
      date: '2026-12-01',
      rule: buildRule('2026-12-01', { type: 'workday' }),
    })
    const overrides: SeriesOverride[] = [
      {
        occurrenceDate: '2026-12-08',
        action: 'modify',
        patch: {},
        completedAt: DONE,
      },
    ]
    const input = makeInput(event, {
      date: '2026-12-18',
      repeat: customWeek(['MO', 'TU', 'WE', 'TH']),
    })
    const plan = planEventSeriesChange({
      event,
      overrides,
      scope: 'all',
      occurrenceDate: '2026-12-18',
      input,
    })
    expect(expandPlan(plan, '2026-12-01', '2026-12-31')).toEqual([
      '2026-12-01',
      '2026-12-02',
      '2026-12-03',
      '2026-12-07',
      '2026-12-08',
      '2026-12-09',
      '2026-12-10',
      '2026-12-14',
      '2026-12-15',
      '2026-12-16',
      '2026-12-17',
      '2026-12-21',
      '2026-12-22',
      '2026-12-23',
      '2026-12-24',
      '2026-12-28',
      '2026-12-29',
      '2026-12-30',
      '2026-12-31',
    ])
    expect(
      plan.overrides.find((item) => item.occurrenceDate === '2026-12-08'),
    ).toMatchObject({ completedAt: DONE })
  })

  it('E54 这次和以后：原来到 12-17，新的一段从 12-21 开始', () => {
    const event = makeEvent({
      date: '2026-12-01',
      rule: buildRule('2026-12-01', { type: 'workday' }),
    })
    const overrides: SeriesOverride[] = [
      {
        occurrenceDate: '2026-12-08',
        action: 'modify',
        patch: {},
        completedAt: DONE,
      },
    ]
    const input = makeInput(event, {
      date: '2026-12-18',
      repeat: customWeek(['MO', 'TU', 'WE', 'TH']),
    })
    const plan = planEventSeriesChange({
      event,
      overrides,
      scope: 'after',
      occurrenceDate: '2026-12-18',
      input,
    })
    expect(plan.scope).toBe('after')
    expect(expandOld(plan, '2026-12-01', '2026-12-31')).toEqual([
      '2026-12-01',
      '2026-12-02',
      '2026-12-03',
      '2026-12-04',
      '2026-12-07',
      '2026-12-08',
      '2026-12-09',
      '2026-12-10',
      '2026-12-11',
      '2026-12-14',
      '2026-12-15',
      '2026-12-16',
      '2026-12-17',
    ])
    expect(expandNew(plan, '2026-12-01', '2026-12-31')).toEqual([
      '2026-12-21',
      '2026-12-22',
      '2026-12-23',
      '2026-12-24',
      '2026-12-28',
      '2026-12-29',
      '2026-12-30',
      '2026-12-31',
    ])
    expect(
      plan.overrides.find((item) => item.occurrenceDate === '2026-12-08'),
    ).toMatchObject({ completedAt: DONE })
  })

  it('E55 每年 12-28、那次早先挪到 2027-01-02；点开改标题，全部：规则不动、那一次还在、标题全换', () => {
    const event = makeEvent({
      date: '2025-12-28',
      rule: buildRule('2025-12-28', { type: 'yearly' }),
    })
    const overrides: SeriesOverride[] = [
      {
        occurrenceDate: '2026-12-28',
        action: 'modify',
        patch: { date: '2027-01-02' },
        completedAt: null,
      },
    ]
    const input = makeInput(event, {
      date: '2027-01-02',
      title: '新标题',
      repeat: { type: 'yearly', monthday: 28 },
    })
    const plan = planEventSeriesChange({
      event,
      overrides,
      scope: 'all',
      occurrenceDate: '2026-12-28',
      input,
    })
    expect(plan.event.title).toBe('新标题')
    expect(plan.event.rule).toEqual({
      type: 'rrule',
      rrule: 'FREQ=YEARLY;BYMONTH=12;BYMONTHDAY=28',
    })
    expect(expandPlan(plan, '2025-01-01', '2027-12-31')).toEqual([
      '2025-12-28',
      '2027-01-02',
      '2027-12-28',
    ])
    expect(plan.overrides).toEqual([
      {
        occurrenceDate: '2026-12-28',
        action: 'modify',
        patch: { date: '2027-01-02' },
        completedAt: null,
      },
    ])
  })

  it('E55 这次和以后：原来的 2025-12-28，新的 2027-01-02 和 2027-12-28', () => {
    const event = makeEvent({
      date: '2025-12-28',
      rule: buildRule('2025-12-28', { type: 'yearly' }),
    })
    const overrides: SeriesOverride[] = [
      {
        occurrenceDate: '2026-12-28',
        action: 'modify',
        patch: { date: '2027-01-02' },
        completedAt: null,
      },
    ]
    const input = makeInput(event, {
      date: '2027-01-02',
      title: '新标题',
      repeat: { type: 'yearly', monthday: 28 },
    })
    const plan = planEventSeriesChange({
      event,
      overrides,
      scope: 'after',
      occurrenceDate: '2026-12-28',
      input,
    })
    expect(plan.scope).toBe('after')
    expect(expandOld(plan, '2025-01-01', '2027-12-31')).toEqual([
      '2025-12-28',
    ])
    expect(expandNew(plan, '2025-01-01', '2027-12-31')).toEqual([
      '2027-01-02',
      '2027-12-28',
    ])
    expect(plan.newEvent?.title).toBe('新标题')
  })

  it('E56 每年 12-28 那次早先挪到 2027-01-02；点开加结束日期，全部', () => {
    const event = makeEvent({
      date: '2025-12-28',
      rule: buildRule('2025-12-28', { type: 'yearly' }),
    })
    const overrides: SeriesOverride[] = [
      {
        occurrenceDate: '2026-12-28',
        action: 'modify',
        patch: { date: '2027-01-02' },
        completedAt: null,
      },
    ]
    const input = makeInput(event, {
      date: '2027-01-02',
      repeat: {
        type: 'custom',
        n: 1,
        unit: 'year',
        monthday: 28,
        end: { type: 'until', date: '2028-12-31' },
      },
    })
    const plan = planEventSeriesChange({
      event,
      overrides,
      scope: 'all',
      occurrenceDate: '2026-12-28',
      input,
    })
    expect(expandPlan(plan, '2025-01-01', '2028-12-31')).toEqual([
      '2025-12-28',
      '2027-01-02',
      '2027-12-28',
      '2028-12-28',
    ])
    expect(plan.overrides).toEqual([
      {
        occurrenceDate: '2026-12-28',
        action: 'modify',
        patch: { date: '2027-01-02' },
        completedAt: null,
      },
    ])
  })

  it('E56 这次和以后：新的从 2026-12-28 起，带结束日期', () => {
    const event = makeEvent({
      date: '2025-12-28',
      rule: buildRule('2025-12-28', { type: 'yearly' }),
    })
    const overrides: SeriesOverride[] = [
      {
        occurrenceDate: '2026-12-28',
        action: 'modify',
        patch: { date: '2027-01-02' },
        completedAt: null,
      },
    ]
    const input = makeInput(event, {
      date: '2027-01-02',
      repeat: {
        type: 'custom',
        n: 1,
        unit: 'year',
        monthday: 28,
        end: { type: 'until', date: '2028-12-31' },
      },
    })
    const plan = planEventSeriesChange({
      event,
      overrides,
      scope: 'after',
      occurrenceDate: '2026-12-28',
      input,
    })
    expect(plan.scope).toBe('after')
    expect(expandOld(plan, '2025-01-01', '2028-12-31')).toEqual([
      '2025-12-28',
    ])
    expect(expandNew(plan, '2025-01-01', '2028-12-31')).toEqual([
      '2027-01-02',
      '2027-12-28',
      '2028-12-28',
    ])
  })

  it('E57 每周二到 12-29、12-29 完成；点开 12-15 改到 12-16 并延到 01-31，全部：完成的跟着到 12-30', () => {
    const event = makeEvent({
      date: '2026-12-01',
      rule: buildRule(
        '2026-12-01',
        customWeek(['TU'], 1, { type: 'until', date: '2026-12-29' }),
      ),
    })
    const overrides: SeriesOverride[] = [
      {
        occurrenceDate: '2026-12-29',
        action: 'modify',
        patch: {},
        completedAt: '2026-12-29T01:00:00.000Z',
      },
    ]
    const input = makeInput(event, {
      date: '2026-12-16',
      repeat: customWeek(['WE'], 1, { type: 'until', date: '2027-01-31' }),
    })
    const plan = planEventSeriesChange({
      event,
      overrides,
      scope: 'all',
      occurrenceDate: '2026-12-15',
      input,
    })
    expect(expandPlan(plan, '2026-12-01', '2027-01-31')).toEqual([
      '2026-12-02',
      '2026-12-09',
      '2026-12-16',
      '2026-12-23',
      '2026-12-30',
      '2027-01-06',
      '2027-01-13',
      '2027-01-20',
      '2027-01-27',
    ])
    expect(
      plan.overrides.find((item) => item.occurrenceDate === '2026-12-30'),
    ).toMatchObject({
      action: 'modify',
      completedAt: '2026-12-29T01:00:00.000Z',
    })
  })

  it('E57 这次和以后：新的一段完成跟着到 12-30', () => {
    const event = makeEvent({
      date: '2026-12-01',
      rule: buildRule(
        '2026-12-01',
        customWeek(['TU'], 1, { type: 'until', date: '2026-12-29' }),
      ),
    })
    const overrides: SeriesOverride[] = [
      {
        occurrenceDate: '2026-12-29',
        action: 'modify',
        patch: {},
        completedAt: '2026-12-29T01:00:00.000Z',
      },
    ]
    const input = makeInput(event, {
      date: '2026-12-16',
      repeat: customWeek(['WE'], 1, { type: 'until', date: '2027-01-31' }),
    })
    const plan = planEventSeriesChange({
      event,
      overrides,
      scope: 'after',
      occurrenceDate: '2026-12-15',
      input,
    })
    expect(plan.scope).toBe('after')
    expect(expandOld(plan, '2026-12-01', '2027-01-31')).toEqual([
      '2026-12-01',
      '2026-12-08',
    ])
    expect(expandNew(plan, '2026-12-01', '2027-01-31')).toEqual([
      '2026-12-16',
      '2026-12-23',
      '2026-12-30',
      '2027-01-06',
      '2027-01-13',
      '2027-01-20',
      '2027-01-27',
    ])
    expect(completed(plan, '2026-12-30')).toBe(true)
  })

  it('E58 每周二、12-29 早先挪到 12-31；点开 12-15 改到 12-16，全部：那一次还在 12-31', () => {
    const event = makeEvent()
    const overrides: SeriesOverride[] = [
      {
        occurrenceDate: '2026-12-29',
        action: 'modify',
        patch: { date: '2026-12-31' },
        completedAt: null,
      },
    ]
    const input = makeInput(event, {
      date: '2026-12-16',
      repeat: customWeek(['WE']),
    })
    const plan = planEventSeriesChange({
      event,
      overrides,
      scope: 'all',
      occurrenceDate: '2026-12-15',
      input,
    })
    expect(expandPlan(plan, '2026-12-01', '2027-01-10')).toEqual([
      '2026-12-02',
      '2026-12-09',
      '2026-12-16',
      '2026-12-23',
      '2026-12-31',
      '2027-01-06',
    ])
    expect(
      plan.overrides.find((item) => item.occurrenceDate === '2026-12-30'),
    ).toMatchObject({ patch: { date: '2026-12-31' } })
  })

  it('E58 这次和以后：那一次跟着到 12-31', () => {
    const event = makeEvent()
    const overrides: SeriesOverride[] = [
      {
        occurrenceDate: '2026-12-29',
        action: 'modify',
        patch: { date: '2026-12-31' },
        completedAt: null,
      },
    ]
    const input = makeInput(event, {
      date: '2026-12-16',
      repeat: customWeek(['WE']),
    })
    const plan = planEventSeriesChange({
      event,
      overrides,
      scope: 'after',
      occurrenceDate: '2026-12-15',
      input,
    })
    expect(plan.scope).toBe('after')
    expect(expandOld(plan, '2026-12-01', '2027-01-10')).toEqual([
      '2026-12-01',
      '2026-12-08',
    ])
    expect(expandNew(plan, '2026-12-01', '2027-01-10')).toEqual([
      '2026-12-16',
      '2026-12-23',
      '2026-12-31',
      '2027-01-06',
    ])
  })

  it('E59 每周二、点开 12-22 改到 12-23 并选周二和周五，全部：星期几不动，日期只挪点开的这一次', () => {
    const event = makeEvent({
      date: '2026-12-01',
      rule: buildRule('2026-12-01', customWeek(['TU'])),
    })
    const input = makeInput(event, {
      date: '2026-12-23',
      repeat: customWeek(['TU', 'FR']),
    })
    const plan = planEventSeriesChange({
      event,
      overrides: [],
      scope: 'all',
      occurrenceDate: '2026-12-22',
      input,
    })
    expect(expandPlan(plan, '2026-12-01', '2027-01-08')).toEqual([
      '2026-12-01',
      '2026-12-04',
      '2026-12-08',
      '2026-12-11',
      '2026-12-15',
      '2026-12-18',
      '2026-12-23',
      '2026-12-25',
      '2026-12-29',
      '2027-01-01',
      '2027-01-05',
      '2027-01-08',
    ])
    expect(
      plan.overrides.find((item) => item.occurrenceDate === '2026-12-22'),
    ).toMatchObject({ patch: { date: '2026-12-23' } })
  })

  it('E59 这次和以后：前面到 12-15，新的从 12-22 那一次起', () => {
    const event = makeEvent({
      date: '2026-12-01',
      rule: buildRule('2026-12-01', customWeek(['TU'])),
    })
    const input = makeInput(event, {
      date: '2026-12-23',
      repeat: customWeek(['TU', 'FR']),
    })
    const plan = planEventSeriesChange({
      event,
      overrides: [],
      scope: 'after',
      occurrenceDate: '2026-12-22',
      input,
    })
    expect(plan.scope).toBe('after')
    expect(expandOld(plan, '2026-12-01', '2027-01-08')).toEqual([
      '2026-12-01',
      '2026-12-08',
      '2026-12-15',
    ])
    expect(expandNew(plan, '2026-12-01', '2027-01-08')).toEqual([
      '2026-12-23',
      '2026-12-25',
      '2026-12-29',
      '2027-01-01',
      '2027-01-05',
      '2027-01-08',
    ])
  })
})

describe('截止的每天提醒：单次、这次和以后、全部', () => {
  const daily = encodeDailyReminder(366, '20:00')
  const deadlineEvent = (overrides: Partial<SeriesEvent> = {}) =>
    makeEvent({
      kind: 'deadline',
      title: '交作业',
      allDay: false,
      startTime: '23:59',
      endTime: null,
      remindMinutes: null,
      ...overrides,
    })

  it('全部：开、关每天提醒；只改一次也只动那一次的 patch', () => {
    const event = deadlineEvent()
    const opened = planEventSeriesChange({
      event,
      overrides: [],
      scope: 'all',
      occurrenceDate: '2026-12-15',
      input: makeInput(event, { remindMinutes: daily }),
    })
    expect(opened.event.remindMinutes).toBe(daily)
    expect(opened.overrides).toEqual([])

    const closed = planEventSeriesChange({
      event: deadlineEvent({ remindMinutes: daily }),
      overrides: [],
      scope: 'all',
      occurrenceDate: '2026-12-15',
      input: makeInput(deadlineEvent({ remindMinutes: daily }), {
        remindMinutes: null,
      }),
    })
    expect(closed.event.remindMinutes).toBeNull()

    const oneOn = planEventSeriesChange({
      event,
      overrides: [],
      scope: 'one',
      occurrenceDate: '2026-12-15',
      input: makeInput(event, { date: '2026-12-15', remindMinutes: daily }),
    })
    expect(oneOn.event.remindMinutes).toBeNull()
    expect(oneOn.overrides).toEqual([
      {
        occurrenceDate: '2026-12-15',
        action: 'modify',
        patch: { remindMinutes: daily },
        completedAt: null,
      },
    ])

    const oneOff = planEventSeriesChange({
      event: deadlineEvent({ remindMinutes: daily }),
      overrides: [],
      scope: 'one',
      occurrenceDate: '2026-12-22',
      input: makeInput(deadlineEvent({ remindMinutes: daily }), {
        date: '2026-12-22',
        remindMinutes: null,
      }),
    })
    expect(oneOff.event.remindMinutes).toBe(daily)
    expect(oneOff.overrides).toEqual([
      {
        occurrenceDate: '2026-12-22',
        action: 'modify',
        patch: { remindMinutes: null },
        completedAt: null,
      },
    ])
  })

  it('这次和以后：前面保持原样，新的那一段开或关每天提醒', () => {
    const event = deadlineEvent()
    const input = makeInput(event, {
      date: '2026-12-15',
      remindMinutes: daily,
    })
    const afterOpen = planEventSeriesChange({
      event,
      overrides: [],
      scope: 'after',
      occurrenceDate: '2026-12-15',
      input,
    })
    expect(afterOpen.scope).toBe('after')
    expect(afterOpen.event.remindMinutes).toBeNull()
    expect(afterOpen.newEvent?.remindMinutes).toBe(daily)

    const eventOn = deadlineEvent({ remindMinutes: daily })
    const afterClose = planEventSeriesChange({
      event: eventOn,
      overrides: [],
      scope: 'after',
      occurrenceDate: '2026-12-15',
      input: makeInput(eventOn, {
        date: '2026-12-15',
        remindMinutes: null,
      }),
    })
    expect(afterClose.scope).toBe('after')
    expect(afterClose.event.remindMinutes).toBe(daily)
    expect(afterClose.newEvent?.remindMinutes).toBeNull()
  })

  it('日程的某一次改成截止（或反过来）：类别切换清掉不合法的提醒', () => {
    const event = makeEvent({ remindMinutes: 15 })
    const toDeadline = planEventSeriesChange({
      event,
      overrides: [],
      scope: 'one',
      occurrenceDate: '2026-12-15',
      input: makeInput(event, {
        date: '2026-12-15',
        kind: 'deadline',
        startTime: '23:59',
        endTime: null,
        remindMinutes: null,
      }),
    })
    expect(toDeadline.event.remindMinutes).toBe(15)
    expect(toDeadline.overrides[0]?.patch).toMatchObject({
      kind: 'deadline',
      remindMinutes: null,
    })

    const deadline = deadlineEvent({ remindMinutes: daily })
    const toEvent = planEventSeriesChange({
      event: deadline,
      overrides: [],
      scope: 'one',
      occurrenceDate: '2026-12-15',
      input: makeInput(deadline, {
        date: '2026-12-15',
        kind: 'event',
        startTime: '14:00',
        endTime: '15:00',
        remindMinutes: 15,
      }),
    })
    expect(toEvent.overrides[0]?.patch).toMatchObject({
      kind: 'event',
      remindMinutes: 15,
    })
  })

  it('库里带着不合法的值、改了时间保存时照 reminderAllowed 清掉', () => {
    const event = deadlineEvent({ remindMinutes: 15 })
    const plan = planEventSeriesChange({
      event,
      overrides: [],
      scope: 'all',
      occurrenceDate: '2026-12-15',
      input: makeInput(event, {
        startTime: '22:00',
        remindMinutes: 15,
      }),
    })
    expect(plan.event.startTime).toBe('22:00')
    expect(plan.event.remindMinutes).toBeNull()
  })
})
