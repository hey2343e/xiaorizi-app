import { describe, expect, it } from 'vitest'
import type { EventInput } from '../schemas/event.ts'
import { buildRule, expandOccurrences } from './recurrence.ts'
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
