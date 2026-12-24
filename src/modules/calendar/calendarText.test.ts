import { describe, expect, it } from 'vitest'
import { addDays } from '../../../shared/logic/dateTime'
import { getFestivals, getLunarDay, getSolarTerm } from '../../../shared/logic/lunar'
import {
  buildCellAriaLabel,
  buildDayNote,
  formatItemTime,
  holidayDayLabel,
  isNextDayItem,
  isOverdueDeadline,
  nextDeadlineUpdate,
  safeCellNote,
  safeIsoWeekNumber,
  weekdayLabel,
} from './calendarText'
import type { CalendarItem } from './types'

function item(patch: Partial<CalendarItem> = {}): CalendarItem {
  const date = patch.date ?? '2026-12-24'
  return {
    eventId: 'e1',
    originalDate: patch.originalDate ?? date,
    date,
    kind: 'event',
    title: '安排',
    color: 'blue',
    allDay: false,
    startTime: '09:00',
    endTime: '10:00',
    completed: false,
    recurring: false,
    ...patch,
  }
}

describe('星期和格内小字', () => {
  it('星期按周一到周日', () => {
    expect(weekdayLabel('2026-12-24')).toBe('周四')
    expect(weekdayLabel('2026-12-28')).toBe('周一')
    expect(weekdayLabel('2027-01-03')).toBe('周日')
  })

  it('格内小字：节日 > 节气 > 农历，初一显示月份', () => {
    expect(safeCellNote('2026-12-09')).toEqual({ text: '冬月', kind: 'lunar' })
    expect(safeCellNote('2026-12-07')).toEqual({ text: '大雪', kind: 'term' })
    expect(safeCellNote('2026-12-24')).toEqual({ text: '平安夜', kind: 'festival' })
    expect(safeCellNote('2027-01-01')).toEqual({ text: '元旦', kind: 'festival' })
  })

  it('lunar.ts 范围外的日期不报错，只返回空小字', () => {
    expect(() => safeCellNote('1900-01-01')).not.toThrow()
    expect(safeCellNote('1900-01-01').text).toBe('')
    expect(() => safeCellNote('2101-01-01')).not.toThrow()
    expect(() => safeIsoWeekNumber('1900-01-01')).not.toThrow()
    // 和 lunar.ts 支持范围内的结果一致
    expect(safeIsoWeekNumber('2026-12-07')).toBe(50)
    expect(safeIsoWeekNumber('2026-12-28')).toBe(53)
    expect(safeIsoWeekNumber('2027-01-04')).toBe(1)
  })
})

describe('aria-label', () => {
  it('docs 里的例子：12月24日 周四，今天，平安夜，4 项安排，完成 1 项', () => {
    const result = buildCellAriaLabel({
      date: '2026-12-24',
      today: '2026-12-24',
      note: '平安夜',
      items: [
        item({ completed: true }),
        item({ eventId: 'e2', date: '2026-12-24' }),
        item({ eventId: 'e3', date: '2026-12-24' }),
        item({ eventId: 'e4', date: '2026-12-24' }),
      ],
    })
    expect(result).toBe('12月24日 周四，今天，平安夜，4 项安排，完成 1 项')
  })

  it('没有安排、调休上班、不重复写“完成 0 项”', () => {
    expect(
      buildCellAriaLabel({
        date: '2026-10-10',
        today: '2026-12-24',
        items: [],
      }),
    ).toContain('调休上班')
    expect(
      buildCellAriaLabel({
        date: '2026-12-24',
        today: '2026-12-24',
        items: [item()],
      }),
    ).toContain('1 项安排')
    expect(
      buildCellAriaLabel({
        date: '2026-12-24',
        today: '2026-12-24',
        items: [item()],
      }),
    ).not.toContain('完成')
  })
})

describe('点开一天的小字', () => {
  it('国庆第 N 天和共几天、端午只放一天、调休上班', () => {
    expect(holidayDayLabel('2026-10-01')).toBe('国庆放假 第 1 天，共 7 天')
    expect(holidayDayLabel('2026-10-03')).toBe('国庆放假 第 3 天，共 7 天')
    expect(holidayDayLabel('2027-06-09')).toBe('端午放假')
    expect(holidayDayLabel('2026-10-08')).toBe('')
    expect(buildDayNote('2026-10-10', '2026-12-24')).toContain('调休上班')
  })

  it('今天、农历、节日、节气按顺序用 · 隔开', () => {
    expect(buildDayNote('2026-12-24', '2026-12-24')).toBe(
      '今天 · 冬月十六 · 平安夜',
    )
    expect(buildDayNote('2026-12-22', '2026-12-24')).toBe(
      '冬月十四 · 冬至',
    )
    // 找一个节日和节气同一天的日期，核对顺序：今天 > 农历 > 节日 > 节气
    let found: string | null = null
    for (let year = 2026; year <= 2040 && !found; year += 1) {
      for (let month = 1; month <= 12 && !found; month += 1) {
        let date = `${year}-${String(month).padStart(2, '0')}-01`
        while (date.startsWith(`${year}-${String(month).padStart(2, '0')}`)) {
          const lunar = getLunarDay(date)
          const festivals = getFestivals(date)
          const term = getSolarTerm(date)
          if (
            (lunar.month !== 1 || lunar.day !== 1) &&
            lunar.day !== 1 &&
            festivals.length > 0 &&
            term !== ''
          ) {
            found = date
            break
          }
          date = addDays(date, 1)
        }
      }
    }
    expect(found).not.toBeNull()
    if (found) {
      const note = buildDayNote(found, found)
      const lunar = getLunarDay(found)
      const festival = getFestivals(found)[0]?.name ?? ''
      const term = getSolarTerm(found)
      const lunarIndex = note.indexOf(`${lunar.monthText}${lunar.dayText}`)
      const festivalIndex = note.indexOf(festival)
      const termIndex = note.lastIndexOf(term)
      expect(note.startsWith('今天 · ')).toBe(true)
      expect(lunarIndex).toBeGreaterThan(0)
      expect(festivalIndex).toBeGreaterThan(lunarIndex)
      expect(termIndex).toBeGreaterThan(festivalIndex)
    }
  })
})

describe('时间、过期、跨半夜', () => {
  it('全天写全天；跨半夜写开始时间并在副标题写第二天', () => {
    expect(
      formatItemTime(item({ allDay: true, startTime: null, endTime: null })),
    ).toEqual({ first: '全天' })
    expect(
      formatItemTime(item({ startTime: '22:00', endTime: '00:30' })),
    ).toEqual({ first: '22:00' })
    expect(isNextDayItem(item({ startTime: '22:00', endTime: '00:30' }))).toBe(
      true,
    )
    expect(isNextDayItem(item({ startTime: '09:00', endTime: '10:00' }))).toBe(
      false,
    )
    expect(formatItemTime(item({ startTime: '09:00', endTime: '10:00' }))).toEqual(
      { first: '09:00', second: '10:00' },
    )
    expect(
      formatItemTime(
        item({ kind: 'deadline', startTime: '23:59', endTime: null }),
      ),
    ).toEqual({ first: '23:59' })
  })

  it('截止没勾：日期早于今天，或今天过了截止钟点才算过期', () => {
    const clock = (date: string, time: string) => ({ date, time })
    const timed = item({
      kind: 'deadline',
      date: '2026-12-24',
      startTime: '10:00',
      endTime: null,
    })
    expect(
      isOverdueDeadline(
        item({ kind: 'deadline', date: '2026-12-18', startTime: '23:59', endTime: null }),
        clock('2026-12-24', '09:00'),
      ),
    ).toBe(true)
    expect(
      isOverdueDeadline(
        item({
          kind: 'deadline',
          date: '2026-12-18',
          startTime: '23:59',
          endTime: null,
          completed: true,
        }),
        clock('2026-12-24', '09:00'),
      ),
    ).toBe(false)
    expect(
      isOverdueDeadline(item({ date: '2026-12-18' }), clock('2026-12-24', '09:00')),
    ).toBe(false)
    // 正好 10:00 不算，10:01 才算；日期变成昨天后也算
    expect(isOverdueDeadline(timed, clock('2026-12-24', '09:59'))).toBe(false)
    expect(isOverdueDeadline(timed, clock('2026-12-24', '10:00'))).toBe(false)
    expect(isOverdueDeadline(timed, clock('2026-12-24', '10:01'))).toBe(true)
    expect(isOverdueDeadline(timed, clock('2026-12-25', '00:00'))).toBe(true)
    // 全天的截止到第二天才算
    const allDay = item({
      kind: 'deadline',
      date: '2026-12-24',
      allDay: true,
      startTime: null,
      endTime: null,
    })
    expect(isOverdueDeadline(allDay, clock('2026-12-24', '23:59'))).toBe(false)
    expect(isOverdueDeadline(allDay, clock('2026-12-25', '00:00'))).toBe(true)
  })

  it('下一次截止状态变化的时间按北京时间算', () => {
    const now = Date.UTC(2026, 11, 24, 1, 0) // 北京 2026-12-24 09:00
    const items = [
      item({ kind: 'deadline', date: '2026-12-24', startTime: '10:00', endTime: null }),
      item({ kind: 'deadline', date: '2026-12-25', startTime: '09:00', endTime: null }),
      item({ kind: 'deadline', date: '2026-12-24', startTime: '08:00', endTime: null }),
      item({
        kind: 'deadline',
        date: '2026-12-24',
        allDay: true,
        startTime: null,
        endTime: null,
      }),
    ]
    // 10:00 截止，10:01 才过期（北京 10:01 = UTC 02:01）
    expect(nextDeadlineUpdate(items.slice(0, 1), now)).toBe(
      Date.UTC(2026, 11, 24, 2, 1),
    )
    // 已经过期的 08:00 不再安排更新；全天到第二天 00:00 才算
    expect(nextDeadlineUpdate([items[2]!, items[3]!], now)).toBe(
      Date.UTC(2026, 11, 24, 16, 0),
    )
    expect(nextDeadlineUpdate([], now)).toBeNull()
  })
})
