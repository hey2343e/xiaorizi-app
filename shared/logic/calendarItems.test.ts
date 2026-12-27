import { describe, expect, it } from 'vitest'
import {
  expandCalendar,
  type CalendarEventSource,
  type CalendarOverrideSource,
} from './calendarItems.ts'

function baseEvent(
  overrides: Partial<CalendarEventSource> = {},
): CalendarEventSource {
  return {
    id: 'e1',
    kind: 'event',
    title: '日程',
    note: '',
    categoryId: null,
    date: '2026-12-15',
    allDay: false,
    startTime: '14:00',
    endTime: '15:00',
    remindMinutes: null,
    rule: { type: 'rrule', rrule: 'FREQ=WEEKLY;BYDAY=TU;WKST=MO' },
    completedAt: null,
    ...overrides,
  }
}

describe('docs/07 R1、R2、R8 展开', () => {
  it('R1 每周（周二）12-15 起', () => {
    const items = expandCalendar(
      [baseEvent()],
      [],
      '2026-12-01',
      '2026-12-31',
    )
    expect(items.map((item) => item.date)).toEqual([
      '2026-12-15',
      '2026-12-22',
      '2026-12-29',
    ])
    expect(items.every((item) => item.recurring)).toBe(true)
  })

  it('R2 取消 12-22 那次', () => {
    const overrides: CalendarOverrideSource[] = [
      {
        eventId: 'e1',
        occurrenceDate: '2026-12-22',
        action: 'cancel',
        patch: {},
      },
    ]
    const items = expandCalendar(
      [baseEvent()],
      overrides,
      '2026-12-01',
      '2026-12-31',
    )
    expect(items.map((item) => item.date)).toEqual([
      '2026-12-15',
      '2026-12-29',
    ])
  })

  it('R8 12-22 起拆成另一段，12-15 是原时间，12-22、12-29 是 15:00', () => {
    const before = baseEvent({
      id: 'before',
      date: '2026-12-15',
      startTime: '14:00',
      endTime: '15:00',
      rule: {
        type: 'rrule',
        rrule: 'FREQ=WEEKLY;BYDAY=TU;WKST=MO;UNTIL=20261221',
      },
    })
    const after = baseEvent({
      id: 'after',
      date: '2026-12-22',
      startTime: '15:00',
      endTime: '16:00',
      rule: { type: 'rrule', rrule: 'FREQ=WEEKLY;BYDAY=TU;WKST=MO' },
    })
    const items = expandCalendar(
      [before, after],
      [],
      '2026-12-01',
      '2026-12-31',
    )
    expect(
      items.map((item) => ({
        date: item.date,
        startTime: item.startTime,
      })),
    ).toEqual([
      { date: '2026-12-15', startTime: '14:00' },
      { date: '2026-12-22', startTime: '15:00' },
      { date: '2026-12-29', startTime: '15:00' },
    ])
  })
})

describe('坏规则和坏改动只影响它自己', () => {
  it('坏规则当作不重复、在首次日期显示；坏改动当作没有', () => {
    const good = baseEvent({ id: 'good' })
    const badRule = baseEvent({
      id: 'bad-rule',
      date: '2026-12-16',
      rule: { type: 'rrule', rrule: 'FREQ=HOURLY' },
    })
    const overrides = [
      {
        eventId: 'good',
        occurrenceDate: '2026-12-22',
        action: 'modify',
        patch: { date: '2026-02-30' },
      },
      {
        eventId: 'good',
        occurrenceDate: '2026-12-29',
        action: 'delete',
        patch: {},
      },
      {
        eventId: 'good',
        occurrenceDate: '2026-12-15',
        action: 'modify',
        patch: '{坏 JSON',
      },
    ] as unknown as CalendarOverrideSource[]
    const items = expandCalendar(
      [good, badRule],
      overrides,
      '2026-12-01',
      '2026-12-31',
    )
    expect(
      items
        .filter((item) => item.eventId === 'good')
        .map((item) => item.date),
    ).toEqual(['2026-12-15', '2026-12-22', '2026-12-29'])
    const bad = items.filter((item) => item.eventId === 'bad-rule')
    expect(bad).toHaveLength(1)
    expect(bad[0]).toMatchObject({
      date: '2026-12-16',
      originalDate: '2026-12-16',
      recurring: false,
    })
  })
})

describe('单次改动挪到范围内外', () => {
  it('12-22 挪到范围外就不出现；12-29 挪进 12-05 就出现', () => {
    const event = baseEvent({ date: '2026-12-01' })
    const overrides: CalendarOverrideSource[] = [
      {
        eventId: 'e1',
        occurrenceDate: '2026-12-22',
        action: 'modify',
        patch: { date: '2027-01-05' },
      },
      {
        eventId: 'e1',
        occurrenceDate: '2026-12-29',
        action: 'modify',
        patch: { date: '2026-12-05' },
      },
    ]
    const december = expandCalendar(
      [event],
      overrides,
      '2026-12-01',
      '2026-12-31',
    )
    expect(
      december.map((item) => ({
        originalDate: item.originalDate,
        date: item.date,
      })),
    ).toEqual([
      { originalDate: '2026-12-01', date: '2026-12-01' },
      { originalDate: '2026-12-29', date: '2026-12-05' },
      { originalDate: '2026-12-08', date: '2026-12-08' },
      { originalDate: '2026-12-15', date: '2026-12-15' },
    ])
    const january = expandCalendar(
      [event],
      overrides,
      '2027-01-01',
      '2027-01-10',
    )
    expect(
      january.map((item) => ({
        originalDate: item.originalDate,
        date: item.date,
      })),
    ).toEqual([
      { originalDate: '2026-12-22', date: '2027-01-05' },
      { originalDate: '2027-01-05', date: '2027-01-05' },
    ])
  })
})

describe('排序', () => {
  it('日期 → 全天在前 → 开始时间 → 标题 → eventId', () => {
    const events: CalendarEventSource[] = [
      baseEvent({
        id: 'e1',
        date: '2026-12-15',
        allDay: true,
        startTime: null,
        endTime: null,
        title: 'B',
        rule: { type: 'none' },
      }),
      baseEvent({
        id: 'e2',
        date: '2026-12-15',
        allDay: true,
        startTime: null,
        endTime: null,
        title: 'A',
        rule: { type: 'none' },
      }),
      baseEvent({
        id: 'e3',
        date: '2026-12-15',
        startTime: '09:00',
        endTime: '10:00',
        title: 'B',
        rule: { type: 'none' },
      }),
      baseEvent({
        id: 'e5',
        date: '2026-12-15',
        startTime: '09:00',
        endTime: '10:00',
        title: 'A',
        rule: { type: 'none' },
      }),
      baseEvent({
        id: 'e4',
        date: '2026-12-15',
        startTime: '09:00',
        endTime: '10:00',
        title: 'A',
        rule: { type: 'none' },
      }),
      baseEvent({
        id: 'e6',
        date: '2026-12-15',
        startTime: '10:00',
        endTime: '11:00',
        title: 'A',
        rule: { type: 'none' },
      }),
      baseEvent({
        id: 'e0',
        date: '2026-12-14',
        startTime: '23:00',
        endTime: '23:30',
        title: 'Z',
        rule: { type: 'none' },
      }),
    ]
    const items = expandCalendar(events, [], '2026-12-01', '2026-12-31')
    expect(items.map((item) => item.eventId)).toEqual([
      'e0',
      'e2',
      'e1',
      'e4',
      'e5',
      'e3',
      'e6',
    ])
  })
})

describe('完成与单次改动内容', () => {
  it('不重复的看 completedAt、不看单次改动；重复的看这一次的完成记录', () => {
    const single = baseEvent({
      id: 'single',
      date: '2026-12-15',
      rule: { type: 'none' },
      completedAt: '2026-12-15T01:00:00.000Z',
    })
    const recurring = baseEvent({ id: 'recurring' })
    const overrides: CalendarOverrideSource[] = [
      {
        eventId: 'single',
        occurrenceDate: '2026-12-15',
        action: 'modify',
        patch: { title: '不该生效' },
      },
      {
        eventId: 'recurring',
        occurrenceDate: '2026-12-15',
        action: 'modify',
        patch: {},
        completedAt: '2026-12-15T02:00:00.000Z',
      },
      {
        eventId: 'recurring',
        occurrenceDate: '2026-12-22',
        action: 'cancel',
        patch: {},
      },
      {
        eventId: 'recurring',
        occurrenceDate: '2026-12-29',
        action: 'modify',
        patch: {
          title: '改过的标题',
          note: '改过备注',
          categoryId: 'cat-2',
          startTime: '16:00',
          endTime: '17:00',
          remindMinutes: 15,
        },
        completedAt: '2026-12-29T02:00:00.000Z',
      },
    ]
    const items = expandCalendar(
      [single, recurring],
      overrides,
      '2026-12-01',
      '2026-12-31',
    )
    const singleItem = items.find((item) => item.eventId === 'single')
    expect(singleItem).toMatchObject({
      title: '日程',
      completed: true,
      recurring: false,
    })
    const first = items.find(
      (item) => item.eventId === 'recurring' && item.date === '2026-12-15',
    )
    expect(first).toMatchObject({ completed: true, recurring: true })
    expect(
      items.some(
        (item) =>
          item.eventId === 'recurring' && item.date === '2026-12-22',
      ),
    ).toBe(false)
    const changed = items.find(
      (item) => item.eventId === 'recurring' && item.date === '2026-12-29',
    )
    expect(changed).toMatchObject({
      title: '改过的标题',
      note: '改过备注',
      categoryId: 'cat-2',
      startTime: '16:00',
      endTime: '17:00',
      remindMinutes: 15,
      completed: true,
      recurring: true,
    })
  })
})

describe('不重复的日程', () => {
  it('在范围里只显示一次', () => {
    const event = baseEvent({
      id: 'single-in',
      date: '2026-12-15',
      title: '交房租',
      startTime: '09:00',
      endTime: '10:00',
      rule: { type: 'none' },
    })
    const items = expandCalendar([event], [], '2026-12-01', '2026-12-31')
    expect(items).toEqual([
      {
        eventId: 'single-in',
        originalDate: '2026-12-15',
        date: '2026-12-15',
        kind: 'event',
        title: '交房租',
        note: '',
        categoryId: null,
        allDay: false,
        startTime: '09:00',
        endTime: '10:00',
        remindMinutes: null,
        completed: false,
        recurring: false,
      },
    ])
  })

  it('不在范围里不显示', () => {
    const event = baseEvent({
      id: 'single-out',
      date: '2027-01-01',
      rule: { type: 'none' },
    })
    expect(
      expandCalendar([event], [], '2026-12-01', '2026-12-31'),
    ).toEqual([])
  })

  it('跨半夜：开始那天显示一次，开始和结束时间原样保留', () => {
    const event = baseEvent({
      id: 'single-night',
      date: '2026-12-31',
      startTime: '23:00',
      endTime: '00:30',
      rule: { type: 'none' },
    })
    const december = expandCalendar(
      [event],
      [],
      '2026-12-01',
      '2026-12-31',
    )
    expect(
      december.map((item) => ({
        originalDate: item.originalDate,
        date: item.date,
        startTime: item.startTime,
        endTime: item.endTime,
        recurring: item.recurring,
      })),
    ).toEqual([
      {
        originalDate: '2026-12-31',
        date: '2026-12-31',
        startTime: '23:00',
        endTime: '00:30',
        recurring: false,
      },
    ])
    expect(
      expandCalendar([event], [], '2027-01-01', '2027-01-02'),
    ).toEqual([])
  })

  it('带着单次改动也不看：改时间、改日期、取消都无效', () => {
    const modified = baseEvent({
      id: 'single-modify',
      date: '2026-12-15',
      title: '原样',
      startTime: '09:00',
      endTime: '10:00',
      rule: { type: 'none' },
    })
    const cancelled = baseEvent({
      id: 'single-cancel',
      date: '2026-12-16',
      title: '别取消我',
      rule: { type: 'none' },
    })
    const overrides: CalendarOverrideSource[] = [
      {
        eventId: 'single-modify',
        occurrenceDate: '2026-12-15',
        action: 'modify',
        patch: {
          title: '不该生效',
          date: '2026-12-20',
          startTime: '18:00',
          endTime: '19:00',
        },
        completedAt: '2026-12-15T03:00:00.000Z',
      },
      {
        eventId: 'single-cancel',
        occurrenceDate: '2026-12-16',
        action: 'cancel',
        patch: {},
      },
    ]
    const items = expandCalendar(
      [modified, cancelled],
      overrides,
      '2026-12-01',
      '2026-12-31',
    )
    expect(
      items.map((item) => ({
        eventId: item.eventId,
        originalDate: item.originalDate,
        date: item.date,
        title: item.title,
        startTime: item.startTime,
        endTime: item.endTime,
        completed: item.completed,
        recurring: item.recurring,
      })),
    ).toEqual([
      {
        eventId: 'single-modify',
        originalDate: '2026-12-15',
        date: '2026-12-15',
        title: '原样',
        startTime: '09:00',
        endTime: '10:00',
        completed: false,
        recurring: false,
      },
      {
        eventId: 'single-cancel',
        originalDate: '2026-12-16',
        date: '2026-12-16',
        title: '别取消我',
        startTime: '14:00',
        endTime: '15:00',
        completed: false,
        recurring: false,
      },
    ])
  })

  it('农历规则照旧当不重复，在首次日期显示一次', () => {
    const lunar = baseEvent({
      id: 'lunar',
      date: '2026-12-15',
      title: '农历十五',
      rule: {
        type: 'lunar_monthly',
        lunarDay: 15,
      } as unknown as CalendarEventSource['rule'],
    })
    const items = expandCalendar([lunar], [], '2026-12-01', '2026-12-31')
    expect(
      items.map((item) => ({
        originalDate: item.originalDate,
        date: item.date,
        title: item.title,
        recurring: item.recurring,
      })),
    ).toEqual([
      {
        originalDate: '2026-12-15',
        date: '2026-12-15',
        title: '农历十五',
        recurring: false,
      },
    ])
  })
})

describe('重复的日程：改时间、改日期、删一次', () => {
  it('每天：改时间、改日期挪到范围外、删一次', () => {
    const event = baseEvent({
      id: 'daily',
      date: '2026-12-01',
      title: '吃药',
      startTime: '09:00',
      endTime: '10:00',
      rule: { type: 'rrule', rrule: 'FREQ=DAILY' },
    })
    const overrides: CalendarOverrideSource[] = [
      {
        eventId: 'daily',
        occurrenceDate: '2026-12-02',
        action: 'modify',
        patch: { startTime: '10:00', endTime: '11:00' },
      },
      {
        eventId: 'daily',
        occurrenceDate: '2026-12-03',
        action: 'modify',
        patch: { date: '2026-12-06', title: '改到范围外' },
      },
      {
        eventId: 'daily',
        occurrenceDate: '2026-12-04',
        action: 'cancel',
        patch: {},
      },
    ]
    const first = expandCalendar(
      [event],
      overrides,
      '2026-12-01',
      '2026-12-05',
    )
    expect(
      first.map((item) => ({
        originalDate: item.originalDate,
        date: item.date,
        title: item.title,
        startTime: item.startTime,
        endTime: item.endTime,
        recurring: item.recurring,
      })),
    ).toEqual([
      {
        originalDate: '2026-12-01',
        date: '2026-12-01',
        title: '吃药',
        startTime: '09:00',
        endTime: '10:00',
        recurring: true,
      },
      {
        originalDate: '2026-12-02',
        date: '2026-12-02',
        title: '吃药',
        startTime: '10:00',
        endTime: '11:00',
        recurring: true,
      },
      {
        originalDate: '2026-12-05',
        date: '2026-12-05',
        title: '吃药',
        startTime: '09:00',
        endTime: '10:00',
        recurring: true,
      },
    ])
    const moved = expandCalendar(
      [event],
      overrides,
      '2026-12-06',
      '2026-12-06',
    )
    expect(
      moved.map((item) => ({
        originalDate: item.originalDate,
        date: item.date,
        title: item.title,
        startTime: item.startTime,
        endTime: item.endTime,
        recurring: item.recurring,
      })),
    ).toEqual([
      {
        originalDate: '2026-12-06',
        date: '2026-12-06',
        title: '吃药',
        startTime: '09:00',
        endTime: '10:00',
        recurring: true,
      },
      {
        originalDate: '2026-12-03',
        date: '2026-12-06',
        title: '改到范围外',
        startTime: '09:00',
        endTime: '10:00',
        recurring: true,
      },
    ])
  })

  it('每周：改时间、改日期、删一次', () => {
    const event = baseEvent({
      id: 'weekly',
      date: '2026-12-01',
      title: '例会',
      startTime: '09:00',
      endTime: '10:00',
      rule: { type: 'rrule', rrule: 'FREQ=WEEKLY;BYDAY=TU;WKST=MO' },
    })
    const overrides: CalendarOverrideSource[] = [
      {
        eventId: 'weekly',
        occurrenceDate: '2026-12-08',
        action: 'modify',
        patch: { startTime: '16:00', endTime: '17:00' },
      },
      {
        eventId: 'weekly',
        occurrenceDate: '2026-12-15',
        action: 'modify',
        patch: { date: '2026-12-16' },
      },
      {
        eventId: 'weekly',
        occurrenceDate: '2026-12-22',
        action: 'cancel',
        patch: {},
      },
    ]
    const items = expandCalendar(
      [event],
      overrides,
      '2026-12-01',
      '2026-12-31',
    )
    expect(
      items.map((item) => ({
        originalDate: item.originalDate,
        date: item.date,
        title: item.title,
        startTime: item.startTime,
        endTime: item.endTime,
        recurring: item.recurring,
      })),
    ).toEqual([
      {
        originalDate: '2026-12-01',
        date: '2026-12-01',
        title: '例会',
        startTime: '09:00',
        endTime: '10:00',
        recurring: true,
      },
      {
        originalDate: '2026-12-08',
        date: '2026-12-08',
        title: '例会',
        startTime: '16:00',
        endTime: '17:00',
        recurring: true,
      },
      {
        originalDate: '2026-12-15',
        date: '2026-12-16',
        title: '例会',
        startTime: '09:00',
        endTime: '10:00',
        recurring: true,
      },
      {
        originalDate: '2026-12-29',
        date: '2026-12-29',
        title: '例会',
        startTime: '09:00',
        endTime: '10:00',
        recurring: true,
      },
    ])
  })
})

describe('坏规则和坏日期', () => {
  it('坏规则在首次日期显示一次，不看单次改动', () => {
    const modified = baseEvent({
      id: 'bad-modify',
      date: '2026-12-10',
      title: '坏规则',
      startTime: '14:00',
      endTime: '15:00',
      rule: { type: 'rrule', rrule: 'FREQ=HOURLY' },
      completedAt: '2026-12-10T01:00:00.000Z',
    })
    const cancelled = baseEvent({
      id: 'bad-cancel',
      date: '2026-12-12',
      title: '坏规则别取消',
      startTime: '14:00',
      endTime: '15:00',
      rule: { type: 'rrule', rrule: 'FREQ=HOURLY' },
    })
    const overrides: CalendarOverrideSource[] = [
      {
        eventId: 'bad-modify',
        occurrenceDate: '2026-12-10',
        action: 'modify',
        patch: {
          title: '不该生效',
          date: '2026-12-11',
          startTime: '18:00',
          endTime: '19:00',
        },
        completedAt: null,
      },
      {
        eventId: 'bad-cancel',
        occurrenceDate: '2026-12-12',
        action: 'cancel',
        patch: {},
      },
    ]
    const items = expandCalendar(
      [modified, cancelled],
      overrides,
      '2026-12-01',
      '2026-12-31',
    )
    expect(
      items.map((item) => ({
        eventId: item.eventId,
        originalDate: item.originalDate,
        date: item.date,
        title: item.title,
        startTime: item.startTime,
        endTime: item.endTime,
        completed: item.completed,
        recurring: item.recurring,
      })),
    ).toEqual([
      {
        eventId: 'bad-modify',
        originalDate: '2026-12-10',
        date: '2026-12-10',
        title: '坏规则',
        startTime: '14:00',
        endTime: '15:00',
        completed: true,
        recurring: false,
      },
      {
        eventId: 'bad-cancel',
        originalDate: '2026-12-12',
        date: '2026-12-12',
        title: '坏规则别取消',
        startTime: '14:00',
        endTime: '15:00',
        completed: false,
        recurring: false,
      },
    ])
  })

  it('坏规则首次日期也不合法的不显示，不影响别的日程', () => {
    const badDateRule = baseEvent({
      id: 'bad-date-rule',
      date: '2026-02-30',
      rule: { type: 'rrule', rrule: 'FREQ=HOURLY' },
    })
    const badDateSingle = baseEvent({
      id: 'bad-date-single',
      date: '2026-02-30',
      rule: { type: 'none' },
    })
    const good = baseEvent({
      id: 'good',
      date: '2026-12-15',
      title: '正常日程',
      rule: { type: 'none' },
    })
    const items = expandCalendar(
      [badDateRule, badDateSingle, good],
      [],
      '2026-12-01',
      '2026-12-31',
    )
    expect(
      items.map((item) => ({
        eventId: item.eventId,
        date: item.date,
        title: item.title,
        recurring: item.recurring,
      })),
    ).toEqual([
      {
        eventId: 'good',
        date: '2026-12-15',
        title: '正常日程',
        recurring: false,
      },
    ])
  })
})

describe('不重复的日程不再靠抛错分辨', () => {
  it('300 条不重复的日程展开一个月，造出的 RangeError 是 0 次', () => {
    const OriginalRangeError = globalThis.RangeError
    let created = 0
    class CountingRangeError extends OriginalRangeError {
      constructor(message?: string) {
        super(message)
        created += 1
      }
    }
    Object.defineProperty(globalThis, 'RangeError', {
      value: CountingRangeError,
      configurable: true,
      writable: true,
    })
    try {
      const events: CalendarEventSource[] = Array.from(
        { length: 300 },
        (_, index) =>
          baseEvent({
            id: `single-${index}`,
            date: `2026-12-${String((index % 28) + 1).padStart(2, '0')}`,
            rule: { type: 'none' },
          }),
      )
      const items = expandCalendar(
        events,
        [],
        '2026-12-01',
        '2026-12-31',
      )
      expect(created).toBe(0)
      expect(items).toHaveLength(300)
    } finally {
      Object.defineProperty(globalThis, 'RangeError', {
        value: OriginalRangeError,
        configurable: true,
        writable: true,
      })
    }
  })
})
