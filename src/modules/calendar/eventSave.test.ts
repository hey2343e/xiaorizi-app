import { describe, expect, it } from 'vitest'
import type { EventInput } from '../../../shared/schemas/index.ts'
import type { EventDto, EventOverrideDto } from './calendarApi.ts'
import {
  analyzeReplay,
  expectedStateForAttempt,
  makeReplayAttempt,
} from './saveReplay.ts'
import type { VerifiedData } from './calendarStoreTypes.ts'

const WEEKLY_RULE = { type: 'rrule' as const, rrule: 'FREQ=WEEKLY;BYDAY=TU;WKST=MO' }

function weeklyEvent(
  date: string,
  extras: Partial<EventDto> = {},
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
    rule: WEEKLY_RULE,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    ...extras,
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

function verified(
  events: EventDto[],
  overrides: EventOverrideDto[] = [],
): VerifiedData {
  return {
    ok: true,
    events: new Map(events.map((item) => [item.id, item])),
    overrides: new Map(overrides.map((item) => [item.id, item])),
  }
}

const CATEGORIES = [
  { id: 'study', name: '学习', color: 'blue' as const, isDefault: false, eventCount: 0 },
  { id: 'other', name: '其他', color: 'amber' as const, isDefault: true, eventCount: 0 },
]

describe('冲突后重取按「应该的样子」判断是不是已经存好', () => {
  it('每周二点开 12-15 改到 12-22 但服务器还停在 12-01：日期不一样，不算已存好', () => {
    const before = weeklyEvent('2026-12-01')
    const attempt = makeReplayAttempt({
      kind: 'update',
      eventId: 'e1',
      occurrenceDate: '2026-12-15',
      scope: 'all',
      updatedAt: before.updatedAt,
      input: weeklyInput('2026-12-22'),
      beforeEvent: before,
      beforeOverrides: [],
    })
    const result = analyzeReplay({
      attempts: [attempt],
      verified: verified([weeklyEvent('2026-12-01')]),
      categories: [],
    })
    expect(result.kind).toBe('notSaved')
  })

  it('日期真的改到 12-22 了（整段往后挪了一周）：算已经存好', () => {
    const before = weeklyEvent('2026-12-01')
    const attempt = makeReplayAttempt({
      kind: 'update',
      eventId: 'e1',
      occurrenceDate: '2026-12-15',
      scope: 'all',
      updatedAt: before.updatedAt,
      input: weeklyInput('2026-12-22'),
      beforeEvent: before,
      beforeOverrides: [],
    })
    const expected = expectedStateForAttempt(attempt, [])
    expect(expected?.primary.event.date).toBe('2026-12-08')
    const result = analyzeReplay({
      attempts: [attempt],
      verified: verified([weeklyEvent('2026-12-08')]),
      categories: [],
    })
    expect(result.kind).toBe('matched')
  })

  it('单次挪过日子的那条只改标题：按单次挪后的日期比，算已经存好', () => {
    const before = weeklyEvent('2026-12-01')
    const override: EventOverrideDto = {
      id: 'o1',
      eventId: 'e1',
      occurrenceDate: '2026-12-22',
      action: 'modify',
      patch: { date: '2026-12-23' },
      completedAt: null,
    }
    const attempt = makeReplayAttempt({
      kind: 'update',
      eventId: 'e1',
      occurrenceDate: '2026-12-22',
      scope: 'all',
      updatedAt: before.updatedAt,
      input: weeklyInput('2026-12-23'),
      beforeEvent: before,
      beforeOverrides: [override],
    })
    const result = analyzeReplay({
      attempts: [attempt],
      verified: verified([weeklyEvent('2026-12-01')], [override]),
      categories: [],
    })
    expect(result.kind).toBe('matched')
  })

  it('别处勾了完成不算改过：只看内容和单次改动，不看完成记录和 updatedAt', () => {
    const before = weeklyEvent('2026-12-01')
    const override: EventOverrideDto = {
      id: 'o1',
      eventId: 'e1',
      occurrenceDate: '2026-12-15',
      action: 'modify',
      patch: {},
      completedAt: null,
    }
    const attempt = makeReplayAttempt({
      kind: 'update',
      eventId: 'e1',
      occurrenceDate: '2026-12-15',
      scope: 'all',
      updatedAt: before.updatedAt,
      input: { ...weeklyInput('2026-12-15'), title: '改标题' },
      beforeEvent: before,
      beforeOverrides: [override],
    })
    const result = analyzeReplay({
      attempts: [attempt],
      verified: verified(
        [
          weeklyEvent('2026-12-01', {
            title: '改标题',
            completedAt: '2026-12-02T00:00:00.000Z',
            updatedAt: '2026-12-02T00:00:00.000Z',
          }),
        ],
        [{ ...override, completedAt: '2026-12-02T00:00:00.000Z' }],
      ),
      categories: [],
    })
    expect(result.kind).toBe('matched')
  })

  it('没存上但服务器只多了完成记录：还算上次没存进去，不算别的手机改过', () => {
    const before = weeklyEvent('2026-12-01')
    const attempt = makeReplayAttempt({
      kind: 'update',
      eventId: 'e1',
      occurrenceDate: '2026-12-01',
      scope: 'all',
      updatedAt: before.updatedAt,
      input: { ...weeklyInput('2026-12-01'), title: '改标题' },
      beforeEvent: before,
      beforeOverrides: [],
    })
    const result = analyzeReplay({
      attempts: [attempt],
      verified: verified([
        weeklyEvent('2026-12-01', {
          completedAt: '2026-12-02T00:00:00.000Z',
          updatedAt: '2026-12-02T00:00:00.000Z',
        }),
      ]),
      categories: [],
    })
    expect(result.kind).toBe('notSaved')
  })

  it('删掉的分类当「其他」来比：服务器读成其他也算一样', () => {
    const before = weeklyEvent('2026-12-01', { categoryId: 'deleted' })
    const input = weeklyInput('2026-12-01')
    const attempt = makeReplayAttempt({
      kind: 'update',
      eventId: 'e1',
      occurrenceDate: '2026-12-01',
      scope: 'all',
      updatedAt: before.updatedAt,
      input: { ...input, title: '改标题', categoryId: null },
      beforeEvent: before,
      beforeOverrides: [],
    })
    const result = analyzeReplay({
      attempts: [attempt],
      verified: verified([
        weeklyEvent('2026-12-01', {
          title: '改标题',
          categoryId: 'other',
        }),
      ]),
      categories: CATEGORIES,
    })
    expect(result.kind).toBe('matched')
  })
})
