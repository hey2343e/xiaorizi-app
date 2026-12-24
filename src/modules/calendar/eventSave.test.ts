import { describe, expect, it } from 'vitest'
import type { EventInput } from '../../../shared/schemas/index.ts'
import type { EventDto } from './calendarApi.ts'
import { savedContentMatchesForm } from './eventSave.ts'

const WEEKLY_RULE = { type: 'rrule' as const, rrule: 'FREQ=WEEKLY;BYDAY=TU' }

function weeklyEvent(
  date: string,
  rule: EventDto['rule'] = WEEKLY_RULE,
): EventDto {
  return {
    id: 'e1',
    kind: 'event',
    title: '周会',
    note: '',
    categoryId: null,
    date,
    allDay: false,
    startTime: '18:00',
    endTime: '19:00',
    tz: 'Asia/Shanghai',
    remindMinutes: null,
    completedAt: null,
    repeat: { type: 'weekly' },
    rule,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
  }
}

function weeklyInput(date: string): EventInput {
  return {
    kind: 'event',
    title: '周会',
    note: '',
    date,
    allDay: false,
    startTime: '18:00',
    endTime: '19:00',
    categoryId: null,
    remindMinutes: null,
    repeat: { type: 'weekly' },
  }
}

describe('冲突后重取判断是不是已经存好', () => {
  it('每周二点开 12-15 改到 12-22 但服务器还停在 12-01：日期不一样，不算已存好', () => {
    const event = weeklyEvent('2026-12-01')
    expect(
      savedContentMatchesForm({
        event,
        occurrenceDate: '2026-12-15',
        categories: [],
        input: weeklyInput('2026-12-22'),
        scope: 'all',
      }),
    ).toBe(false)
  })

  it('日期真的改到 12-22 了（整段往后挪了一周）：算已经存好', () => {
    const event = weeklyEvent('2026-12-08')
    expect(
      savedContentMatchesForm({
        event,
        occurrenceDate: '2026-12-15',
        categories: [],
        input: weeklyInput('2026-12-22'),
        scope: 'all',
        previousEventDate: '2026-12-01',
      }),
    ).toBe(true)
  })

  it('单次挪过日子的那条只改标题：按单次挪后的日期比，算已经存好', () => {
    const event = weeklyEvent('2026-12-01')
    expect(
      savedContentMatchesForm({
        event,
        override: {
          id: 'o1',
          eventId: 'e1',
          occurrenceDate: '2026-12-22',
          action: 'modify',
          patch: { date: '2026-12-23' },
          completedAt: null,
        },
        occurrenceDate: '2026-12-22',
        categories: [],
        input: weeklyInput('2026-12-23'),
        scope: 'all',
      }),
    ).toBe(true)
  })
})
