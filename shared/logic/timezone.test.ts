import { describe, expect, it } from 'vitest'
import {
  DEFAULT_TIME_ZONE,
  isValidTimeZone,
  shiftLocalDate,
  zonedDateTimeToInstant,
  zonedLocalDate,
  zonedLocalDateTime,
  zonedLocalTime,
  zonedMinutesOfDay,
} from './timezone.ts'

describe('时区换算', () => {
  it('默认北京；认得常见时区，不认识的返回 false', () => {
    expect(DEFAULT_TIME_ZONE).toBe('Asia/Shanghai')
    for (const tz of [
      'Asia/Shanghai',
      'America/Los_Angeles',
      'Asia/Kolkata',
      'UTC',
    ]) {
      expect(isValidTimeZone(tz), tz).toBe(true)
    }
    for (const bad of ['', 'Mars/Nowhere', 'Asia/Shanghai ', '+08:00', 123, null]) {
      expect(isValidTimeZone(bad), String(bad)).toBe(false)
    }
  })

  it('当地日期和几点几分：北京、洛杉矶、半小时时区', () => {
    const instant = Date.UTC(2026, 11, 15, 12, 0, 0)
    expect(zonedLocalDateTime(instant, 'Asia/Shanghai')).toEqual({
      date: '2026-12-15',
      time: '20:00',
      hour: 20,
      minute: 0,
    })
    expect(zonedLocalDate(instant, 'Asia/Shanghai')).toBe('2026-12-15')
    expect(zonedLocalTime(instant, 'Asia/Shanghai')).toBe('20:00')
    expect(zonedLocalTime(instant, 'Asia/Kolkata')).toBe('17:30')
    expect(zonedMinutesOfDay(instant, 'Asia/Kolkata')).toBe(17 * 60 + 30)
    expect(zonedLocalDate(Date.UTC(2026, 11, 15, 17, 0, 0), 'Asia/Shanghai')).toBe(
      '2026-12-16',
    )
    expect(zonedLocalTime(instant, 'America/Los_Angeles')).toBe('04:00')
  })

  it('当地某天某点换成时刻：普通、半小时时区、跨日', () => {
    expect(
      zonedDateTimeToInstant('2026-12-15', '20:00', 'Asia/Shanghai'),
    ).toBe(Date.UTC(2026, 11, 15, 12, 0, 0))
    expect(
      zonedDateTimeToInstant('2026-12-15', '17:30', 'Asia/Kolkata'),
    ).toBe(Date.UTC(2026, 11, 15, 12, 0, 0))
    expect(
      zonedDateTimeToInstant('2026-12-16', '04:00', 'America/Los_Angeles'),
    ).toBe(Date.UTC(2026, 11, 16, 12, 0, 0))
  })

  it('洛杉矶夏令时：跳过的钟点往后挪一小时，重复的钟点取第一遍', () => {
    // 2026-03-08 02:30 不存在，往后挪到 03:30 PDT（UTC 10:30）
    expect(
      zonedDateTimeToInstant('2026-03-08', '02:30', 'America/Los_Angeles'),
    ).toBe(Date.UTC(2026, 2, 8, 10, 30, 0))
    expect(
      zonedLocalDateTime(
        zonedDateTimeToInstant('2026-03-08', '02:30', 'America/Los_Angeles'),
        'America/Los_Angeles',
      ).time,
    ).toBe('03:30')
    // 2026-11-01 01:30 有两遍，取第一遍 PDT（UTC 08:30）
    expect(
      zonedDateTimeToInstant('2026-11-01', '01:30', 'America/Los_Angeles'),
    ).toBe(Date.UTC(2026, 10, 1, 8, 30, 0))
    expect(
      zonedLocalTime(
        Date.UTC(2026, 10, 1, 9, 30, 0),
        'America/Los_Angeles',
      ),
    ).toBe('01:30')
  })

  it('日期按日历前后挪', () => {
    expect(shiftLocalDate('2026-03-01', -1)).toBe('2026-02-28')
    expect(shiftLocalDate('2026-12-31', 1)).toBe('2027-01-01')
  })
})
