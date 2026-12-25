import { describe, expect, it } from 'vitest'
import type { EventDto, EventOverrideDto } from './calendarApi.ts'
import type { EventInput } from '../../../shared/schemas/index.ts'
import {
  findAttemptBySaveId,
  hasLaterAttempt,
  locateOccurrence,
  makeReplayAttempt,
  resolveContinueTarget,
  sameAsAttemptForm,
  type ReplayAttempt,
} from './saveReplay.ts'

const WEEKLY_RULE = {
  type: 'rrule' as const,
  rrule: 'FREQ=WEEKLY;BYDAY=TU;WKST=MO',
}

function event(extras: Partial<EventDto> = {}): EventDto {
  return {
    id: 'e1',
    kind: 'event',
    title: '周会',
    note: '',
    categoryId: null,
    date: '2026-12-01',
    allDay: false,
    startTime: '18:00',
    endTime: '19:00',
    tz: 'Asia/Shanghai',
    remindMinutes: null,
    completedAt: null,
    saveId: 'S1',
    repeat: { type: 'weekly' },
    rule: WEEKLY_RULE,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    ...extras,
  }
}

function input(overrides: Partial<EventInput> = {}): EventInput {
  return {
    kind: 'event',
    title: '周会',
    note: '',
    date: '2026-12-15',
    allDay: false,
    startTime: '18:00',
    endTime: '19:00',
    categoryId: null,
    remindMinutes: null,
    repeat: { type: 'weekly' },
    ...overrides,
  }
}

function attempt(overrides: Partial<ReplayAttempt> = {}): ReplayAttempt {
  const made = makeReplayAttempt({
    kind: 'update',
    saveId: 'S1',
    eventId: 'e1',
    occurrenceDate: '2026-12-15',
    scope: 'all',
    selectedScope: 'all',
    baseSaveId: 'base',
    input: input(),
    formRepeat: input().repeat as EventInput['repeat'],
    beforeEvent: event(),
    beforeOverrides: [],
  })
  return { ...made, ...overrides }
}

describe('按保存编号认出自己发过的那一次', () => {
  it('按 saveId 找得到发过的那一次；没发过的编号找不到', () => {
    const first = attempt({ saveId: 'A' })
    const second = attempt({ saveId: 'B' })
    expect(findAttemptBySaveId([first, second], 'A')?.saveId).toBe('A')
    expect(findAttemptBySaveId([first, second], 'B')?.saveId).toBe('B')
    expect(findAttemptBySaveId([first, second], 'C')).toBeUndefined()
  })

  it('后面还有没结果的发送：认得出后面还有，必须再发一次新的编号', () => {
    const first = attempt({ saveId: 'A' })
    const second = attempt({ saveId: 'B' })
    expect(hasLaterAttempt([first], first)).toBe(false)
    expect(hasLaterAttempt([first, second], first)).toBe(true)
    expect(hasLaterAttempt([first, second], second)).toBe(false)
  })

  it('表单和那次一样：连发出去时被服务器改过的重复也算表单里的样子', () => {
    const sent = attempt({
      input: input({
        repeat: {
          type: 'custom',
          n: 1,
          unit: 'week',
          weekdays: ['TU'],
          end: { type: 'count', count: 3 },
        },
      }),
      formRepeat: {
        type: 'custom',
        n: 1,
        unit: 'week',
        weekdays: ['TU'],
        end: { type: 'count', count: 5 },
      },
    })
    const formRepeat = {
      type: 'custom' as const,
      n: 1,
      unit: 'week' as const,
      weekdays: ['TU' as const],
      end: { type: 'count' as const, count: 5 },
    }
    expect(sameAsAttemptForm(sent, input({ repeat: formRepeat }))).toBe(true)
    expect(
      sameAsAttemptForm(
        sent,
        input({ repeat: formRepeat, title: '又改了' }),
      ),
    ).toBe(false)
  })
})

describe('接着往下存的顺序和落点', () => {
  it('先看范围：用户这次选的范围和存好的那一次不一样就锁住，不看表单是否一样', () => {
    const matched = attempt({ scope: 'one', selectedScope: 'one' })
    const resolution = resolveContinueTarget({
      matched,
      serverEvent: event({ saveId: 'S1' }),
      serverOverrides: [],
      currentInput: input(),
      currentScope: 'all',
      repeatEditSeq: 0,
    })
    expect(resolution.kind).toBe('locked')
  })

  it('「这次和以后」存好后继续改：目标是新的一段 N，发全部，带服务器现在的编号', () => {
    const matched = attempt({
      scope: 'after',
      selectedScope: 'after',
      newId: 'N1',
    })
    const newSegment = event({
      id: 'N1',
      date: '2026-12-15',
      saveId: 'S1',
      title: '半截',
    })
    const resolution = resolveContinueTarget({
      matched,
      serverEvent: newSegment,
      serverOverrides: [],
      currentInput: input({ title: '再改一次', date: '2026-12-15' }),
      currentScope: 'after',
      repeatEditSeq: 0,
    })
    expect(resolution.kind).toBe('target')
    if (resolution.kind !== 'target') return
    expect(resolution.target.eventId).toBe('N1')
    expect(resolution.target.scope).toBe('all')
    expect(resolution.target.baseSaveId).toBe('S1')
    expect(resolution.target.occurrenceDate).toBe('2026-12-15')
    expect(resolution.target.input.title).toBe('再改一次')
  })

  it('点开第一次选这次和以后：服务器存在原来那条上，接着存目标是原来那条、范围是全部', () => {
    const matched = attempt({
      scope: 'after',
      selectedScope: 'after',
      occurrenceDate: '2026-12-01',
      newId: 'N1',
      saveId: 'S1',
      input: input({ date: '2026-12-01', title: '第一版' }),
    })
    const resolution = resolveContinueTarget({
      matched,
      serverEvent: event({
        id: 'e1',
        date: '2026-12-01',
        saveId: 'S1',
        title: '第一版',
      }),
      serverOverrides: [],
      currentInput: input({ date: '2026-12-01', title: '第二版' }),
      currentScope: 'after',
      repeatEditSeq: 0,
    })
    expect(resolution.kind).toBe('target')
    if (resolution.kind !== 'target') return
    expect(resolution.target.eventId).toBe('e1')
    expect(resolution.target.scope).toBe('all')
    expect(resolution.target.baseSaveId).toBe('S1')
    expect(resolution.target.occurrenceDate).toBe('2026-12-01')
    expect(resolution.target.input.title).toBe('第二版')
  })

  it('单独挪过日子的那一次：还在原来那次上，occurrenceDate 不挪两回', () => {
    const moved: EventOverrideDto = {
      id: 'o1',
      eventId: 'e1',
      occurrenceDate: '2026-12-15',
      action: 'modify',
      patch: { date: '2026-12-16' },
      completedAt: null,
    }
    const serverEvent = event({
      id: 'e1',
      saveId: 'S1',
      title: '周会',
    })
    const resolution = resolveContinueTarget({
      matched: attempt({
        saveId: 'S1',
        scope: 'one',
        selectedScope: 'one',
        occurrenceDate: '2026-12-15',
        input: input({ date: '2026-12-16', title: '改了' }),
        beforeOverrides: [moved],
      }),
      serverEvent,
      serverOverrides: [moved],
      currentInput: input({
        date: '2026-12-16',
        title: '又改了',
      }),
      currentScope: 'one',
      repeatEditSeq: 0,
    })
    expect(resolution.kind).toBe('target')
    if (resolution.kind !== 'target') return
    expect(resolution.target.scope).toBe('one')
    expect(resolution.target.occurrenceDate).toBe('2026-12-15')
  })

  it('服务器上已经是不重复的：继续存选按月、按年要按现在表单的日期算，不带旧的几号', () => {
    const serverNone = event({
      id: 'e1',
      date: '2026-12-23',
      saveId: 'S1',
      repeat: { type: 'none' },
      rule: { type: 'none' },
    })
    const monthly = resolveContinueTarget({
      matched: attempt({
        saveId: 'S1',
        input: input({
          date: '2026-12-23',
          repeat: { type: 'none' },
        }),
        formRepeat: { type: 'none' },
      }),
      serverEvent: serverNone,
      serverOverrides: [],
      currentInput: input({
        date: '2026-12-23',
        repeat: { type: 'monthly', monthday: 22 },
      }),
      currentScope: 'all',
      repeatEditSeq: 2,
    })
    expect(monthly.kind).toBe('target')
    if (monthly.kind !== 'target') return
    expect(monthly.target.input.repeat).toEqual({ type: 'monthly' })

    const yearly = resolveContinueTarget({
      matched: attempt({
        saveId: 'S1',
        input: input({
          date: '2026-12-23',
          repeat: { type: 'none' },
        }),
        formRepeat: { type: 'none' },
      }),
      serverEvent: serverNone,
      serverOverrides: [],
      currentInput: input({
        date: '2026-12-23',
        repeat: { type: 'yearly', monthday: 22 },
      }),
      currentScope: 'all',
      repeatEditSeq: 2,
    })
    expect(yearly.kind).toBe('target')
    if (yearly.kind !== 'target') return
    expect(yearly.target.input.repeat).toEqual({ type: 'yearly' })
  })

  it('locateOccurrence：原来的日期还在且显示日期没变就优先原来那天，否则找上次发的日期', () => {
    const server = event({ saveId: 'S1' })
    expect(
      locateOccurrence({
        event: server,
        overrides: [],
        originalOccurrenceDate: '2026-12-15',
        lastSentDate: '2026-12-15',
      }),
    ).toBe('2026-12-15')
    const moved: EventOverrideDto = {
      id: 'o1',
      eventId: 'e1',
      occurrenceDate: '2026-12-15',
      action: 'modify',
      patch: { date: '2026-12-16' },
      completedAt: null,
    }
    expect(
      locateOccurrence({
        event: server,
        overrides: [moved],
        originalOccurrenceDate: '2026-12-15',
        lastSentDate: '2026-12-16',
      }),
    ).toBe('2026-12-15')
    expect(
      locateOccurrence({
        event: server,
        overrides: [moved],
        originalOccurrenceDate: '2026-12-15',
        lastSentDate: '2026-12-22',
      }),
    ).toBe('2026-12-22')
  })
})
