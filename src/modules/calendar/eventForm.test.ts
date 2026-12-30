import { describe, expect, it } from 'vitest'
import type { RecurrenceOption } from '../../../shared/logic/recurrence.ts'
import type { CategoryDto, EventDto } from './calendarApi.ts'
import {
  applyFormRepeatChoice,
  blankEventForm,
  changeFormDate,
  defaultEventTimes,
  editBaselineFromFetched,
  effectiveRemindMinutes,
  eventFormFromDto,
  formRepeatForSave,
  isEventFormDirty,
  isOnlyDateChanged,
  scopeHintsForForm,
  setFormAllDay,
  setFormKind,
  shiftEndForStart,
  toEventInput,
} from './eventForm.ts'
import { resolveRepeatDates } from './eventRepeat.ts'

const TODAY = '2026-12-24'
const NOW = new Date('2026-12-24T09:20:00+08:00')
const CATS: CategoryDto[] = [
  { id: 'study', name: '学习', color: 'blue', isDefault: false, eventCount: 0 },
  { id: 'other', name: '其他', color: 'gray', isDefault: true, eventCount: 0 },
]

function event(overrides: Partial<EventDto> = {}): EventDto {
  return {
    id: 'e1',
    kind: 'event',
    title: '开会',
    note: '',
    categoryId: 'study',
    date: '2026-12-24',
    allDay: false,
    startTime: '09:00',
    endTime: '10:00',
    tz: 'Asia/Shanghai',
    remindMinutes: null,
    completedAt: null,
    saveId: 'save-e1',
    repeat: { type: 'none' },
    rule: { type: 'none' },
    createdAt: '2026-12-24T00:00:00.000Z',
    updatedAt: '2026-12-24T00:00:00.000Z',
    ...overrides,
  }
}
function formFrom(
  dto: EventDto,
  options: { displayDate?: string; occurrenceDate?: string } = {},
) {
  const displayDate = options.displayDate ?? dto.date
  return eventFormFromDto({
    event: dto,
    occurrenceDate: options.occurrenceDate ?? displayDate,
    displayDate,
    timeZone: 'Asia/Shanghai',
    categories: CATS,
    today: TODAY,
    now: NOW,
  })
}
describe('表单默认值', () => {
  it('今天是下一个整点，长 1 小时', () => {
    expect(defaultEventTimes(TODAY, TODAY, NOW, 'Asia/Shanghai')).toEqual({
      startTime: '10:00',
      endTime: '11:00',
    })
  })

  it('今天 23 点以后用 23:00，结束到第二天 00:00', () => {
    const late = new Date('2026-12-24T23:10:00+08:00')
    expect(defaultEventTimes(TODAY, TODAY, late, 'Asia/Shanghai')).toEqual({
      startTime: '23:00',
      endTime: '00:00',
    })
  })

  it('其他日子是 09:00 到 10:00', () => {
    expect(defaultEventTimes('2026-12-25', TODAY, NOW, 'Asia/Shanghai')).toEqual({
      startTime: '09:00',
      endTime: '10:00',
    })
  })
})
describe('改日程取回来算基准', () => {
  it('按传进来的时区算起止时间（不再默认北京）', () => {
    const now = Date.parse('2027-07-15T16:30:00Z')
    const baseParams = {
      event: event({ date: '2027-07-15', startTime: null, endTime: null, allDay: true }),
      overrides: [],
      originalDate: '2027-07-15',
      categories: CATS,
      today: '2027-07-15',
      now,
    }
    expect(
      editBaselineFromFetched({
        ...baseParams,
        timeZone: 'America/Los_Angeles',
      }).form.eventStart,
    ).toBe('10:00')
    expect(
      editBaselineFromFetched({
        ...baseParams,
        timeZone: 'Asia/Shanghai',
      }).form.eventStart,
    ).toBe('01:00')
  })
})
describe('改开始时间，结束跟着移，长度不变', () => {
  it('普通时段', () => {
    expect(shiftEndForStart('09:00', '10:30', '14:00')).toBe('15:30')
  })

  it('跨半夜的时段', () => {
    expect(shiftEndForStart('22:00', '00:30', '23:00')).toBe('01:30')
  })

  it('开始晚于结束时按第二天算长度', () => {
    expect(shiftEndForStart('23:00', '00:30', '22:00')).toBe('23:30')
  })
})
describe('有没有改过', () => {
  it('没动就是没改过；改标题算改过', () => {
    const initial = blankEventForm({
      date: TODAY,
      today: TODAY,
      now: NOW,
      timeZone: 'Asia/Shanghai',
      categoryId: 'other',
    })
    expect(isEventFormDirty(initial, { ...initial })).toBe(false)
    expect(isEventFormDirty(initial, { ...initial, title: '吃饭' })).toBe(true)
  })

  it('全天开关切回来不算改过，时间还在', () => {
    const initial = formFrom(event())
    const allDay = { ...initial, allDay: true }
    expect(isEventFormDirty(initial, allDay)).toBe(true)
    expect(
      isEventFormDirty(initial, { ...allDay, allDay: false }),
    ).toBe(false)
    const kept = changeFormDate(
      { ...initial, eventStart: '14:00', eventEnd: '15:00' },
      '2026-12-25',
      {
        repeatTouched: false,
        initialRepeat: initial.repeat,
        initialDate: initial.date,
      },
    )
    expect(kept.eventStart).toBe('14:00')
    expect(kept.eventEnd).toBe('15:00')
  })

  it('日程和截止来回切，两边的钟点都留着', () => {
    const initial = formFrom(event())
    const edited = {
      ...initial,
      eventStart: '14:00',
      eventEnd: '15:00',
      deadlineTime: '18:30',
    }
    const deadline = { ...edited, kind: 'deadline' as const }
    expect(deadline.eventStart).toBe('14:00')
    expect(deadline.deadlineTime).toBe('18:30')
    expect(isEventFormDirty(initial, deadline)).toBe(true)
  })

  it('关掉全天：提醒清成不提醒，原来的时间留着', () => {
    const allDay = {
      ...formFrom(
        event({
          allDay: true,
          startTime: null,
          endTime: null,
          remindMinutes: 240,
        }),
      ),
      eventStart: '14:00',
      eventEnd: '15:00',
    }
    const timed = setFormAllDay(allDay, false)
    expect(timed.remindMinutes).toBeNull()
    expect(timed.eventStart).toBe('14:00')
    expect(timed.eventEnd).toBe('15:00')
    const back = setFormAllDay(timed, true)
    expect(back.remindMinutes).toBeNull()
    expect(back.eventStart).toBe('14:00')
    expect(back.eventEnd).toBe('15:00')
  })

  it('日程和截止来回切：两边的提醒各留各的，不串也不清掉，两边的钟点都留着', () => {
    const initial = {
      ...formFrom(event({ remindMinutes: 15 })),
      deadlineTime: '18:30',
    }
    const deadline = setFormKind(initial, 'deadline')
    expect(deadline.remindMinutes).toBe(15)
    expect(deadline.deadlineRemindMinutes).toBeNull()
    expect(effectiveRemindMinutes(deadline)).toBeNull()
    expect(deadline.deadlineTime).toBe('18:30')
    expect(deadline.eventStart).toBe('09:00')
    expect(deadline.eventEnd).toBe('10:00')
    const daily = { ...deadline, deadlineRemindMinutes: 366 * 1440 + 1200 }
    const back = setFormKind(daily, 'event')
    expect(back.remindMinutes).toBe(15)
    expect(back.deadlineRemindMinutes).toBe(366 * 1440 + 1200)
    expect(effectiveRemindMinutes(back)).toBe(15)
    expect(isEventFormDirty(initial, back)).toBe(false)
    const again = setFormKind(back, 'deadline')
    expect(effectiveRemindMinutes(again)).toBe(366 * 1440 + 1200)
    expect(toEventInput(again, again.repeat).remindMinutes).toBe(
      366 * 1440 + 1200,
    )
    const asEvent = { ...again, kind: 'event' as const }
    expect(toEventInput(asEvent, asEvent.repeat).remindMinutes).toBe(15)
  })
})
describe('改了日期后的重复和 monthday', () => {
  const monthly31 = event({
    date: '2026-01-31',
    repeat: { type: 'monthly', monthday: 31 },
    rule: {
      type: 'rrule',
      rrule: 'FREQ=MONTHLY;BYMONTHDAY=28,29,30,31;BYSETPOS=-1',
    },
  })

  it('2 月 28 日点开每月 31 日、没动日期：显示和发出去的都还是 31 日', () => {
    const initial = formFrom(monthly31, { displayDate: '2026-02-28' })
    expect(initial.repeat).toEqual({ type: 'monthly', monthday: 31 })
    expect(
      formRepeatForSave(initial, { ...initial, title: '改标题' }),
    ).toEqual({ type: 'monthly', monthday: 31 })
  })

  it('没动日期只把间隔改成每 2 个月：还带 31 日', () => {
    const initial = formFrom(monthly31, { displayDate: '2026-02-28' })
    const changed = applyFormRepeatChoice(
      initial,
      {
        type: 'custom',
        n: 2,
        unit: 'month',
        end: { type: 'never' },
      },
      initial,
    )
    expect(changed.repeat).toEqual({
      type: 'custom',
      n: 2,
      unit: 'month',
      monthday: 31,
      end: { type: 'never' },
    })
    expect(formRepeatForSave(initial, changed)).toEqual(changed.repeat)
  })

  it('单独挪过一次的每月 22 日：没动日期改间隔，带 22 日', () => {
    const monthly22 = event({
      date: '2026-01-22',
      repeat: { type: 'monthly', monthday: 22 },
      rule: { type: 'rrule', rrule: 'FREQ=MONTHLY;BYMONTHDAY=22' },
    })
    const initial = formFrom(monthly22, {
      occurrenceDate: '2026-12-22',
      displayDate: '2026-12-23',
    })
    expect(initial.repeat).toEqual({ type: 'monthly', monthday: 22 })
    const changed = applyFormRepeatChoice(
      initial,
      { type: 'custom', n: 2, unit: 'month', end: { type: 'never' } },
      initial,
    )
    expect(changed.repeat).toMatchObject({ monthday: 22 })
    expect(
      formRepeatForSave(initial, { ...initial, title: '改标题' }),
    ).toEqual({ type: 'monthly', monthday: 22 })
  })

  it('改了日期：几号跟着新日期走，不带旧的 monthday', () => {
    const initial = formFrom(monthly31, { displayDate: '2026-02-28' })
    const moved = changeFormDate(initial, '2026-03-30', {
      repeatTouched: false,
      initialRepeat: initial.repeat,
      initialDate: initial.date,
    })
    expect(moved.repeat).toEqual({ type: 'monthly' })
    expect(formRepeatForSave(initial, moved)).toEqual({ type: 'monthly' })
    const movedAndRepeat = applyFormRepeatChoice(
      moved,
      { type: 'custom', n: 2, unit: 'month', end: { type: 'never' } },
      initial,
    )
    expect(movedAndRepeat.repeat).toEqual({
      type: 'custom',
      n: 2,
      unit: 'month',
      end: { type: 'never' },
    })
  })

  it('日期改回原来那天，原样恢复原来的重复', () => {
    const initial = formFrom(monthly31, { displayDate: '2026-02-28' })
    const moved = changeFormDate(initial, '2026-03-30', {
      repeatTouched: false,
      initialRepeat: initial.repeat,
      initialDate: initial.date,
    })
    const back = changeFormDate(moved, '2026-02-28', {
      repeatTouched: false,
      initialRepeat: initial.repeat,
      initialDate: initial.date,
    })
    expect(back.repeat).toEqual({ type: 'monthly', monthday: 31 })
    expect(formRepeatForSave(initial, back)).toEqual(initial.repeat)
  })

  it('改成自定义每 2 个月后日期改走再改回 28 日：显示和发出去都还是 31 日', () => {
    const initial = formFrom(monthly31, { displayDate: '2026-02-28' })
    const custom = applyFormRepeatChoice(
      initial,
      { type: 'custom', n: 2, unit: 'month', end: { type: 'never' } },
      initial,
    )
    expect(custom.repeat).toMatchObject({ monthday: 31 })
    const away = changeFormDate(custom, '2026-03-30', {
      repeatTouched: true,
      initialRepeat: initial.repeat,
      initialDate: initial.date,
    })
    expect(away.repeat).toEqual({
      type: 'custom',
      n: 2,
      unit: 'month',
      end: { type: 'never' },
    })
    const back = changeFormDate(away, '2026-02-28', {
      repeatTouched: true,
      initialRepeat: initial.repeat,
      initialDate: initial.date,
    })
    expect(back.repeat).toEqual({
      type: 'custom',
      n: 2,
      unit: 'month',
      monthday: 31,
      end: { type: 'never' },
    })
    expect(formRepeatForSave(initial, back)).toEqual(back.repeat)
  })

  it('没动日期按原来轮到的那天算星期几，动了才按新日期', () => {
    const moved = formFrom(
      event({
        date: '2026-12-01',
        repeat: { type: 'weekly' },
        rule: { type: 'rrule', rrule: 'FREQ=WEEKLY;BYDAY=TU' },
      }),
      { occurrenceDate: '2026-12-22', displayDate: '2026-12-23' },
    )
    expect(
      resolveRepeatDates({
        initialDate: moved.date,
        originalDate: moved.originalDate,
        formDate: moved.date,
      }).referenceDate,
    ).toBe('2026-12-22')
    expect(
      resolveRepeatDates({
        initialDate: moved.date,
        originalDate: moved.originalDate,
        formDate: '2026-12-25',
      }).referenceDate,
    ).toBe('2026-12-25')
  })

  it('每月改成每年这种样子变了的不带旧 monthday', () => {
    const initial = formFrom(monthly31, { displayDate: '2026-02-28' })
    const changed = applyFormRepeatChoice(
      initial,
      { type: 'yearly' },
      initial,
    )
    expect(changed.repeat).toEqual({ type: 'yearly' })
  })

  it('只选一个星期几的，星期几跟着新日期；多选的只有日期挪', () => {
    const single = formFrom(
      event({
        date: '2026-12-01',
        repeat: {
          type: 'custom',
          n: 1,
          unit: 'week',
          weekdays: ['TU'],
          end: { type: 'never' },
        },
      }),
    )
    const moved = changeFormDate(single, '2026-12-03', {
      repeatTouched: false,
      initialRepeat: single.repeat,
      initialDate: single.date,
    })
    expect(moved.repeat).toMatchObject({ weekdays: ['TH'] })
    const multi = formFrom(
      event({
        date: '2026-12-01',
        repeat: {
          type: 'custom',
          n: 1,
          unit: 'week',
          weekdays: ['TU', 'TH'],
          end: { type: 'never' },
        },
      }),
    )
    const movedMulti = changeFormDate(multi, '2026-12-03', {
      repeatTouched: false,
      initialRepeat: multi.repeat,
      initialDate: multi.date,
    })
    expect(movedMulti.repeat).toMatchObject({ weekdays: ['TU', 'TH'] })
  })
})
describe('「改哪几次」小字什么时候写日期只挪这一次', () => {
  const multiWeekly = event({
    date: '2026-12-01',
    repeat: {
      type: 'custom',
      n: 1,
      unit: 'week',
      weekdays: ['TU', 'TH'],
      end: { type: 'never' },
    },
  })

  it('多选星期几改了日期：只改日期时 dateOnly，改了别的就不是', () => {
    const initial = formFrom(multiWeekly, {
      occurrenceDate: '2026-12-22',
      displayDate: '2026-12-22',
    })
    const moved = changeFormDate(initial, '2026-12-23', {
      repeatTouched: false,
      initialRepeat: initial.repeat,
      initialDate: initial.date,
    })
    expect(
      scopeHintsForForm(initial, moved, multiWeekly.date),
    ).toEqual({ multiWeekday: true, dateOnly: true })
    expect(isOnlyDateChanged(initial, moved)).toBe(true)
    expect(
      scopeHintsForForm(initial, { ...moved, title: '改标题' }, multiWeekly.date),
    ).toEqual({ multiWeekday: true, dateOnly: false })
  })

  it('每个工作日改了日期一样只挪这一次', () => {
    const workday = event({
      date: '2026-12-14',
      repeat: { type: 'workday' },
    })
    const initial = formFrom(workday, {
      occurrenceDate: '2026-12-18',
      displayDate: '2026-12-18',
    })
    const moved = changeFormDate(initial, '2026-12-19', {
      repeatTouched: false,
      initialRepeat: initial.repeat,
      initialDate: initial.date,
    })
    expect(scopeHintsForForm(initial, moved, workday.date)).toEqual({
      multiWeekday: true,
      dateOnly: true,
    })
  })

  it('只选一个星期几的，日期改了星期几跟着变，不写日期只挪这一次', () => {
    const weekly = event({ date: '2026-12-01', repeat: { type: 'weekly' } })
    const initial = formFrom(weekly, {
      occurrenceDate: '2026-12-22',
      displayDate: '2026-12-22',
    })
    const moved = changeFormDate(initial, '2026-12-23', {
      repeatTouched: false,
      initialRepeat: initial.repeat,
      initialDate: initial.date,
    })
    expect(scopeHintsForForm(initial, moved, weekly.date)).toEqual({
      multiWeekday: false,
      dateOnly: false,
    })
  })

  it('只选一个星期几的、把星期几改回原来那个又改了别处：也写日期只挪这一次', () => {
    const weekly = event({ date: '2026-12-01', repeat: { type: 'weekly' } })
    const initial = formFrom(weekly, {
      occurrenceDate: '2026-12-22',
      displayDate: '2026-12-22',
    })
    const moved = changeFormDate(initial, '2026-12-23', {
      repeatTouched: false,
      initialRepeat: initial.repeat,
      initialDate: initial.date,
    })
    const choice: RecurrenceOption = {
      type: 'custom',
      n: 2,
      unit: 'week',
      weekdays: ['TU'],
      end: { type: 'never' },
    }
    const changed = applyFormRepeatChoice(moved, choice, initial)
    expect(scopeHintsForForm(initial, changed, weekly.date)).toEqual({
      multiWeekday: true,
      dateOnly: false,
    })
  })

  it('重复的样子变了（比如改成每天）就不写日期只挪这一次', () => {
    const initial = formFrom(multiWeekly, {
      occurrenceDate: '2026-12-22',
      displayDate: '2026-12-22',
    })
    const moved = changeFormDate(initial, '2026-12-23', {
      repeatTouched: false,
      initialRepeat: initial.repeat,
      initialDate: initial.date,
    })
    const changed = applyFormRepeatChoice(moved, { type: 'daily' }, initial)
    expect(scopeHintsForForm(initial, changed, multiWeekly.date)).toEqual({
      multiWeekday: false,
      dateOnly: false,
    })
  })
})


describe('docs/07 E38、E43、E51、E59 的小字', () => {
  const weeklyTue = event({
    date: '2026-12-01',
    repeat: {
      type: 'custom',
      n: 1,
      unit: 'week',
      weekdays: ['TU'],
      end: { type: 'never' },
    },
  })

  function initialForm(occurrenceDate: string) {
    return formFrom(weeklyTue, {
      occurrenceDate,
      displayDate: occurrenceDate,
    })
  }

  it('E38：日期挪到周三、星期几还发周二、加结束日期：写日期只挪这一次', () => {
    const initial = initialForm('2026-12-15')
    const current = {
      ...initial,
      date: '2026-12-16',
      repeat: {
        type: 'custom' as const,
        n: 1,
        unit: 'week' as const,
        weekdays: ['TU' as const],
        end: { type: 'until' as const, date: '2027-01-31' },
      },
    }
    expect(scopeHintsForForm(initial, current, weeklyTue.date)).toEqual({
      multiWeekday: true,
      dateOnly: false,
    })
  })

  it('E43：日期挪到周一、星期几还发周二、改成每 2 周：写日期只挪这一次', () => {
    const initial = initialForm('2026-12-15')
    const current = {
      ...initial,
      date: '2026-12-21',
      repeat: {
        type: 'custom' as const,
        n: 2,
        unit: 'week' as const,
        weekdays: ['TU' as const],
        end: { type: 'never' as const },
      },
    }
    expect(scopeHintsForForm(initial, current, weeklyTue.date)).toEqual({
      multiWeekday: true,
      dateOnly: false,
    })
  })

  it('E51：日期挪到另一个周二（还是周二）：不写日期只挪这一次', () => {
    const initial = initialForm('2026-12-15')
    const current = {
      ...initial,
      date: '2026-12-22',
      repeat: {
        type: 'custom' as const,
        n: 3,
        unit: 'week' as const,
        weekdays: ['TU' as const],
        end: { type: 'count' as const, count: 4 },
      },
    }
    expect(scopeHintsForForm(initial, current, weeklyTue.date)).toEqual({
      multiWeekday: false,
      dateOnly: false,
    })
  })

  it('E59：日期挪到周三，星期几选周二和周五（原来在、新日期不在）：写日期只挪这一次', () => {
    const initial = initialForm('2026-12-22')
    const current = {
      ...initial,
      date: '2026-12-23',
      repeat: {
        type: 'custom' as const,
        n: 1,
        unit: 'week' as const,
        weekdays: ['TU' as const, 'FR' as const],
        end: { type: 'never' as const },
      },
    }
    expect(scopeHintsForForm(initial, current, weeklyTue.date)).toEqual({
      multiWeekday: true,
      dateOnly: false,
    })
  })
})


describe('截止的每天提醒和保存', () => {
  const DAILY = 3 * 1440 + 1200

  it('从接口读出的截止每天提醒放在截止那一栏，日程提醒不受影响', () => {
    const deadline = formFrom(
      event({ kind: 'deadline', startTime: '23:59', endTime: null, remindMinutes: DAILY }),
    )
    expect(deadline.deadlineRemindMinutes).toBe(DAILY)
    expect(deadline.remindMinutes).toBeNull()
    expect(toEventInput(deadline, deadline.repeat).remindMinutes).toBe(DAILY)
    const invalid = formFrom(
      event({ kind: 'deadline', startTime: '23:59', endTime: null, remindMinutes: 15 }),
    )
    expect(invalid.deadlineRemindMinutes).toBeNull()
    expect(invalid.remindMinutes).toBeNull()
  })

  it('单次改动里的每天提醒也算在截止这一栏', () => {
    const baseline = editBaselineFromFetched({
      event: event({
        kind: 'deadline',
        date: '2027-01-01',
        startTime: '23:59',
        endTime: null,
        remindMinutes: null,
        repeat: { type: 'weekly' },
        rule: { type: 'rrule', rrule: 'FREQ=WEEKLY;BYDAY=FR;WKST=MO' },
      }),
      overrides: [
        {
          id: 'o1',
          eventId: 'e1',
          occurrenceDate: '2027-01-01',
          action: 'modify',
          patch: { remindMinutes: DAILY },
          completedAt: null,
        },
      ],
      originalDate: '2027-01-01',
      categories: CATS,
      today: TODAY,
      now: NOW,
      timeZone: 'Asia/Shanghai',
    })
    expect(baseline.form.deadlineRemindMinutes).toBe(DAILY)
    expect(baseline.form.remindMinutes).toBeNull()
  })

  it('在截止里打开每天提醒、改重复、关掉再打开，表单里都留着', () => {
    const initial = formFrom(
      event({
        kind: 'deadline',
        date: '2027-01-01',
        startTime: '23:59',
        endTime: null,
      }),
    )
    const on = { ...initial, deadlineRemindMinutes: DAILY }
    expect(isEventFormDirty(initial, on)).toBe(true)
    const repeatDaily = applyFormRepeatChoice(
      on,
      { type: 'daily' },
      initial,
    )
    expect(repeatDaily.repeat).toEqual({ type: 'daily' })
    expect(toEventInput(repeatDaily, formRepeatForSave(initial, repeatDaily))).toMatchObject({
      kind: 'deadline',
      remindMinutes: DAILY,
      repeat: { type: 'daily' },
    })
    const converted = applyFormRepeatChoice(
      repeatDaily,
      { type: 'none' },
      initial,
    )
    expect(converted.repeat).toEqual({ type: 'none' })
    expect(converted.deadlineRemindMinutes).toBe(DAILY)
  })
})
