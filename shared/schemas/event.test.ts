import { describe, expect, it } from 'vitest'
import {
  decodeAllDayReminder,
  encodeAllDayReminder,
  eventInputSchema,
} from './event.ts'

const validEvent = {
  kind: 'event' as const,
  title: '写作业',
  note: '',
  date: '2026-12-15',
  allDay: false,
  startTime: '14:00',
  endTime: '15:00',
  categoryId: null,
  remindMinutes: null,
  repeat: { type: 'none' as const },
}

function parseEvent(overrides: Record<string, unknown> = {}) {
  return eventInputSchema.safeParse({ ...validEvent, ...overrides })
}

function firstMessage(result: ReturnType<typeof parseEvent>): string {
  expect(result.success).toBe(false)
  if (result.success) return ''
  return result.error.issues[0]?.message ?? ''
}

describe('日程表单校验边界', () => {
  it('标题：去首尾空白后 100 字可以、101 字不行、不能换行、空标题提示', () => {
    expect(parseEvent({ title: 'a'.repeat(100) }).success).toBe(true)
    expect(firstMessage(parseEvent({ title: 'a'.repeat(101) }))).toContain(
      '100',
    )
    expect(firstMessage(parseEvent({ title: '第一行\n第二行' }))).toContain(
      '换行',
    )
    expect(firstMessage(parseEvent({ title: '   ' }))).toBe('写个标题吧')
    const trimmed = parseEvent({ title: '  标题  ' })
    expect(trimmed.success).toBe(true)
    if (trimmed.success) expect(trimmed.data.title).toBe('标题')
  })

  it('备注最多 500 字，可以换行', () => {
    expect(parseEvent({ note: 'a'.repeat(500) }).success).toBe(true)
    expect(parseEvent({ note: `${'a'.repeat(499)}\n` }).success).toBe(true)
    expect(firstMessage(parseEvent({ note: 'a'.repeat(501) }))).toContain(
      '500',
    )
  })

  it('日期必须真的存在，1900 到 2100 年', () => {
    expect(parseEvent({ date: '1899-12-31' }).success).toBe(false)
    expect(parseEvent({ date: '1900-01-01' }).success).toBe(true)
    expect(parseEvent({ date: '2100-12-31' }).success).toBe(true)
    expect(parseEvent({ date: '2101-01-01' }).success).toBe(false)
    expect(parseEvent({ date: '2026-02-30' }).success).toBe(false)
    expect(parseEvent({ date: '2026-13-01' }).success).toBe(false)
  })

  it('时间 HH:mm；开始和结束不能相同；结束早于开始表示第二天', () => {
    expect(parseEvent({ startTime: '09:00', endTime: '09:00' }).success).toBe(
      false,
    )
    expect(
      firstMessage(parseEvent({ startTime: '09:00', endTime: '09:00' })),
    ).toBe('开始和结束是同一个时间，改一下')
    expect(parseEvent({ startTime: '23:00', endTime: '01:00' }).success).toBe(
      true,
    )
    expect(parseEvent({ startTime: '24:00', endTime: '25:00' }).success).toBe(
      false,
    )
    expect(parseEvent({ startTime: null, endTime: '10:00' }).success).toBe(
      false,
    )
  })

  it('全天日程两个时间都是 null；截止只有开始时间、全天 false；截止可设每天提醒', () => {
    expect(
      parseEvent({
        allDay: true,
        startTime: null,
        endTime: null,
        remindMinutes: -480,
      }).success,
    ).toBe(true)
    expect(
      parseEvent({
        allDay: true,
        startTime: '09:00',
        endTime: null,
      }).success,
    ).toBe(false)

    const deadline = {
      kind: 'deadline',
      allDay: false,
      startTime: '23:59',
      endTime: null,
      remindMinutes: null,
    }
    expect(parseEvent(deadline).success).toBe(true)
    expect(parseEvent({ ...deadline, allDay: true }).success).toBe(false)
    expect(parseEvent({ ...deadline, endTime: '00:30' }).success).toBe(false)
    expect(parseEvent({ ...deadline, remindMinutes: 15 }).success).toBe(false)
    expect(parseEvent({ ...deadline, remindMinutes: 366 * 1440 + 1200 }).success).toBe(
      true,
    )
    expect(parseEvent({ ...deadline, remindMinutes: 3 * 1440 }).success).toBe(
      true,
    )
    expect(parseEvent({ ...deadline, remindMinutes: 7 * 1440 + 1439 }).success).toBe(
      true,
    )
    expect(parseEvent({ ...deadline, remindMinutes: 30 * 1440 + 1 }).success).toBe(
      true,
    )
    for (const value of [1440, 4 * 1440, 29 * 1440, 31 * 1440, 367 * 1440, 366 * 1440 + 1440, 528240.5]) {
      expect(
        parseEvent({ ...deadline, remindMinutes: value }).success,
        String(value),
      ).toBe(false)
    }
    expect(parseEvent({ ...deadline, startTime: null }).success).toBe(false)
  })

  it('提醒：有时间只能是 0/5/15/30/60/1440；全天 -1439 到 1440 的整数', () => {
    for (const value of [0, 5, 15, 30, 60, 1440]) {
      expect(parseEvent({ remindMinutes: value }).success).toBe(true)
    }
    for (const value of [1, 7, 1441, -1, 1.5]) {
      expect(parseEvent({ remindMinutes: value }).success, String(value)).toBe(
        false,
      )
    }
    const allDay = {
      allDay: true,
      startTime: null,
      endTime: null,
    }
    for (const value of [-1439, -480, 0, 240, 1440]) {
      expect(
        parseEvent({ ...allDay, remindMinutes: value }).success,
        String(value),
      ).toBe(true)
    }
    expect(
      parseEvent({ ...allDay, remindMinutes: 100 }).success,
    ).toBe(true)
    for (const value of [-1440, 1441, 1.5]) {
      expect(
        parseEvent({ ...allDay, remindMinutes: value }).success,
        String(value),
      ).toBe(false)
    }
  })

  it('重复：多余字段拒绝，次数 1 到 999，间隔 1 到 99', () => {
    expect(
      parseEvent({
        repeat: {
          type: 'custom',
          n: 1,
          unit: 'day',
          end: { type: 'count', count: 1 },
        },
      }).success,
    ).toBe(true)
    expect(
      parseEvent({
        repeat: {
          type: 'custom',
          n: 1,
          unit: 'day',
          end: { type: 'count', count: 999 },
        },
      }).success,
    ).toBe(true)
    expect(
      parseEvent({
        repeat: {
          type: 'custom',
          n: 1,
          unit: 'day',
          end: { type: 'count', count: 0 },
        },
      }).success,
    ).toBe(false)
    expect(
      parseEvent({
        repeat: {
          type: 'custom',
          n: 1,
          unit: 'day',
          end: { type: 'count', count: 1000 },
        },
      }).success,
    ).toBe(false)
    expect(
      parseEvent({
        repeat: {
          type: 'custom',
          n: 0,
          unit: 'day',
          end: { type: 'never' },
        },
      }).success,
    ).toBe(false)
    expect(
      parseEvent({
        repeat: {
          type: 'custom',
          n: 100,
          unit: 'day',
          end: { type: 'never' },
        },
      }).success,
    ).toBe(false)
    expect(parseEvent({ repeat: { type: 'none', extra: 1 } }).success).toBe(
      false,
    )
    expect(
      parseEvent({ repeat: { type: 'monthly', monthday: 31, extra: 1 } })
        .success,
    ).toBe(false)
    expect(
      parseEvent({
        repeat: {
          type: 'custom',
          n: 1,
          unit: 'week',
          weekdays: ['TU', 'TU'],
          end: { type: 'never' },
        },
      }).success,
    ).toBe(false)
    expect(
      parseEvent({
        repeat: {
          type: 'custom',
          n: 1,
          unit: 'week',
          end: { type: 'never' },
        },
      }).success,
    ).toBe(false)
    expect(
      parseEvent({
        repeat: {
          type: 'custom',
          n: 1,
          unit: 'day',
          weekdays: ['TU'],
          end: { type: 'never' },
        },
      }).success,
    ).toBe(false)
    expect(
      parseEvent({
        repeat: {
          type: 'custom',
          n: 1,
          unit: 'day',
          end: { type: 'never', extra: 1 },
        },
      }).success,
    ).toBe(false)
  })

  it('多余字段拒绝', () => {
    expect(parseEvent({ extra: true }).success).toBe(false)
  })
})

describe('全天提醒换算', () => {
  it('（前一天 / 当天，HH:mm）↔ 分钟', () => {
    expect(encodeAllDayReminder('previous', '20:00')).toBe(240)
    expect(encodeAllDayReminder('previous', '00:00')).toBe(1440)
    expect(encodeAllDayReminder('previous', '23:59')).toBe(1)
    expect(encodeAllDayReminder('same', '08:00')).toBe(-480)
    expect(encodeAllDayReminder('same', '00:00')).toBe(0)
    expect(encodeAllDayReminder('same', '23:59')).toBe(-1439)

    expect(decodeAllDayReminder(240)).toEqual({
      day: 'previous',
      time: '20:00',
    })
    expect(decodeAllDayReminder(1440)).toEqual({
      day: 'previous',
      time: '00:00',
    })
    expect(decodeAllDayReminder(-480)).toEqual({
      day: 'same',
      time: '08:00',
    })
    expect(decodeAllDayReminder(0)).toEqual({ day: 'same', time: '00:00' })
    expect(decodeAllDayReminder(-1439)).toEqual({
      day: 'same',
      time: '23:59',
    })
    for (const minutes of [-1439, -480, 0, 1, 240, 1440]) {
      const decoded = decodeAllDayReminder(minutes)
      expect(encodeAllDayReminder(decoded.day, decoded.time)).toBe(minutes)
    }
  })

  it('越界和格式不对时报错', () => {
    expect(() => decodeAllDayReminder(-1440)).toThrow()
    expect(() => decodeAllDayReminder(1441)).toThrow()
    expect(() => encodeAllDayReminder('previous', '24:00')).toThrow()
  })
})
