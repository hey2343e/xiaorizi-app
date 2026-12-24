import { describe, expect, it } from 'vitest'
import type { EventInput } from '../schemas/event.ts'
import { buildRule, expandOccurrences } from './recurrence.ts'
import type { RecurrenceEnd, Weekday } from './recurrence.ts'
import {
  planEventSeriesChange,
  type SeriesEvent,
  type SeriesOverride,
} from './eventSeries.ts'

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
