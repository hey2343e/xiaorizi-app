import { describe, expect, it } from 'vitest'
import {
  buildBlockDetail,
  buildDayViewSubtitle,
  buildDayViewTitle,
  buildWeekViewSubtitle,
  buildWeekViewTitle,
  categoryNameFor,
} from './calendarText'
import {
  dayRangeForDate,
  weekRangeForDate,
} from './calendarView'
import { restoreDayDate } from './calendarMath'
import { sessionDayDate, sessionWeekDate } from './calendarSession'
import {
  DAY_MINUTES,
  entriesOf,
  fromMinutes,
  howLong,
  isLateDeadline,
  lay,
  minutesBetween,
  mondayOf,
  toMinutes,
  weekLay,
  weekOf,
  weekSelectionFor,
  weekTopBars,
} from './timeline'
import type { TimelineEntry } from './timeline'
import { parseHourHeight } from './hourHeight'
import type { CalendarItem } from './types'

function item(patch: Partial<CalendarItem> & { eventId: string }): CalendarItem {
  const date = patch.date ?? '2026-12-31'
  return {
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

function at(
  from: string,
  to: string,
  patch: Partial<CalendarItem> = {},
): TimelineEntry {
  return {
    item: item({
      eventId: `${from}-${to}`,
      date: '2026-12-24',
      startTime: from,
      endTime: to,
      ...patch,
    }),
    at: '2026-12-24',
    from: toMinutes(from),
    to: toMinutes(to),
    part: 'whole',
    top: false,
  }
}

describe('色块第三行：分类 · 备注', () => {
  const categories = [
    { id: 'other', name: '其他', isDefault: true },
    { id: 'study', name: '学习', isDefault: false },
  ]

  it('按 categoryId 找分类名；没选或找不到用默认分类', () => {
    expect(categoryNameFor(categories, 'study')).toBe('学习')
    expect(categoryNameFor(categories, 'other')).toBe('其他')
    expect(categoryNameFor(categories, null)).toBe('其他')
    expect(categoryNameFor(categories, 'deleted')).toBe('其他')
    expect(categoryNameFor([], 'study')).toBe('')
  })

  it('没备注只写分类；换行变空格；太长截断', () => {
    expect(buildBlockDetail('学习', '')).toBe('学习')
    expect(buildBlockDetail('学习', '第一行\n第二行')).toBe(
      '学习 · 第一行 第二行',
    )
    expect(buildBlockDetail('学习', '第一行\r\n第二行')).toBe(
      '学习 · 第一行 第二行',
    )
    expect(buildBlockDetail('学习', '带垫子')).toBe('学习 · 带垫子')
    const long = '一二三四五六七八九十'.repeat(4)
    expect(buildBlockDetail('学习', long)).toBe(
      `学习 · ${'一二三四五六七八九十'.repeat(3)}…`,
    )
    expect(buildBlockDetail('学习', `  ${'甲'.repeat(30)}  `)).toBe(
      `学习 · ${'甲'.repeat(30)}`,
    )
  })
})

describe('钟点换算', () => {
  it('HH:mm 和从 0 点起第几分钟来回换算', () => {
    expect(toMinutes('00:00')).toBe(0)
    expect(toMinutes('14:20')).toBe(860)
    expect(toMinutes('23:59')).toBe(1439)
    expect(toMinutes(null)).toBe(0)
    expect(fromMinutes(0)).toBe('00:00')
    expect(fromMinutes(1410)).toBe('23:30')
    expect(fromMinutes(DAY_MINUTES + 90)).toBe('01:30')
    expect(minutesBetween('22:00', '00:30')).toBe(150)
    expect(howLong(45)).toBe('45 分钟')
    expect(howLong(90)).toBe('1 小时 30 分')
    expect(howLong(120)).toBe('2 小时')
  })
})

describe('跨半夜按天切开', () => {
  it('22:00 到第二天 00:30：头一天画到 24:00，第二天从 0:00 画到 00:30，勾的是开始那天', () => {
    const cross = item({
      eventId: 'cross',
      date: '2026-12-31',
      startTime: '22:00',
      endTime: '00:30',
    })
    const head = entriesOf([cross], '2026-12-31')
    expect(head).toHaveLength(1)
    expect(head[0]).toMatchObject({
      at: '2026-12-31',
      from: 1320,
      to: 1440,
      part: 'head',
      top: false,
    })
    expect(head[0]?.item.date).toBe('2026-12-31')
    const tail = entriesOf([cross], '2027-01-01')
    expect(tail).toHaveLength(1)
    expect(tail[0]).toMatchObject({
      at: '2026-12-31',
      from: 0,
      to: 30,
      part: 'tail',
      top: false,
    })
    expect(tail[0]?.item.date).toBe('2026-12-31')
  })

  it('开始正好是 23:59：头一天从 1439 到 1440，第二天画 00:30 之前', () => {
    const cross = item({
      eventId: 'late-start',
      date: '2026-12-31',
      startTime: '23:59',
      endTime: '00:30',
    })
    const head = entriesOf([cross], '2026-12-31')
    expect(head[0]).toMatchObject({ from: 1439, to: 1440, part: 'head' })
    const tail = entriesOf([cross], '2027-01-01')
    expect(tail[0]).toMatchObject({ from: 0, to: 30, part: 'tail' })
  })

  it('正好 24:00（00:00）结束：头一天画到 1440，第二天不出现那一截', () => {
    const cross = item({
      eventId: 'midnight-end',
      date: '2026-12-31',
      startTime: '22:00',
      endTime: '00:00',
    })
    const head = entriesOf([cross], '2026-12-31')
    expect(head[0]).toMatchObject({ from: 1320, to: 1440, part: 'whole' })
    expect(entriesOf([cross], '2027-01-01')).toEqual([])
  })

  it('普通日程、全天、截止各放各的地方；不是昨天跨过来的不放第二天', () => {
    const normal = item({
      eventId: 'normal',
      date: '2026-12-24',
      startTime: '09:00',
      endTime: '10:00',
    })
    const allDay = item({
      eventId: 'all',
      date: '2026-12-24',
      allDay: true,
      startTime: null,
      endTime: null,
    })
    const deadline = item({
      eventId: 'deadline',
      date: '2026-12-24',
      kind: 'deadline',
      startTime: '23:59',
      endTime: null,
    })
    const list = entriesOf([normal, allDay, deadline], '2026-12-24')
    expect(list.filter((entry) => entry.top).map((entry) => entry.item.eventId)).toEqual([
      'all',
      'deadline',
    ])
    expect(list.find((entry) => entry.item.eventId === 'normal')).toMatchObject({
      from: 540,
      to: 600,
      part: 'whole',
    })
    expect(entriesOf([normal], '2026-12-25')).toEqual([])
  })
})

describe('同一时间并排', () => {
  it('只挨着、不重叠的（10:00 结束、10:00 开始）不算同时', () => {
    const laid = lay(
      [
        at('09:00', '10:00'),
        at('10:00', '11:00'),
      ],
      0,
    )
    expect(laid.map((entry) => entry.lane)).toEqual([0, 0])
    expect(laid.map((entry) => entry.lanes)).toEqual([1, 1])
    expect(laid[0]?.group).toBe(540)
    expect(laid[1]?.group).toBe(600)
  })

  it('3 条连环重叠排成两列，首尾只挨着的共用一列', () => {
    const laid = lay(
      [
        at('09:00', '10:00'),
        at('09:30', '10:30'),
        at('10:00', '11:00'),
      ],
      0,
    )
    const byStart = new Map(laid.map((entry) => [entry.from, entry]))
    expect(byStart.get(540)).toMatchObject({ lane: 0, lanes: 2, group: 540 })
    expect(byStart.get(570)).toMatchObject({ lane: 1, lanes: 2, group: 540 })
    expect(byStart.get(600)).toMatchObject({ lane: 0, lanes: 2, group: 540 })
  })

  it('一条包住两条：外面的占一列，里面的两条共用另一列', () => {
    const laid = lay(
      [
        at('09:00', '11:00'),
        at('09:30', '10:00'),
        at('10:00', '10:30'),
      ],
      0,
    )
    const byStart = new Map(laid.map((entry) => [entry.from, entry]))
    expect(byStart.get(540)).toMatchObject({
      lane: 0,
      lanes: 2,
      group: 540,
      to: 660,
    })
    expect(byStart.get(570)).toMatchObject({ lane: 1, lanes: 2, group: 540 })
    expect(byStart.get(600)).toMatchObject({ lane: 1, lanes: 2, group: 540 })
  })

  it('最矮高度会把看起来碰到的算成同一组，但正常一小时的不受影响', () => {
    const short = lay(
      [
        at('09:50', '10:00'),
        at('10:00', '10:30'),
      ],
      15,
    )
    expect(short.every((entry) => entry.lanes === 2)).toBe(true)
    expect(short.every((entry) => entry.group === 590)).toBe(true)
    const normal = lay(
      [
        at('09:00', '10:00'),
        at('10:00', '11:00'),
      ],
      29,
    )
    expect(normal.every((entry) => entry.lanes === 1)).toBe(true)
  })
})

describe('截止过期', () => {
  it('有钟点的过了那一分钟才算；正好到点不算；全天的当天不算、第二天才算', () => {
    const deadline = (startTime: string, allDay = false): TimelineEntry => ({
      item: item({
        eventId: `d-${startTime}-${String(allDay)}`,
        date: '2026-12-24',
        kind: 'deadline',
        startTime,
        endTime: null,
        allDay,
      }),
      at: '2026-12-24',
      from: toMinutes(startTime),
      to: toMinutes(startTime),
      part: 'whole',
      top: true,
    })
    expect(isLateDeadline(deadline('23:59'), '2026-12-24', 23 * 60 + 58)).toBe(
      false,
    )
    expect(isLateDeadline(deadline('23:59'), '2026-12-24', 23 * 60 + 59)).toBe(
      false,
    )
    expect(isLateDeadline(deadline('23:59'), '2026-12-24', 24 * 60)).toBe(
      true,
    )
    expect(isLateDeadline(deadline('23:59'), '2026-12-25', 0)).toBe(true)
    expect(isLateDeadline(deadline('23:59', true), '2026-12-24', 23 * 60)).toBe(
      false,
    )
    expect(isLateDeadline(deadline('23:59', true), '2026-12-25', 0)).toBe(
      true,
    )
  })
})

describe('周视图页头、日期和分组', () => {
  it('周一开头，页头标题是星期四所在的月份', () => {
    expect(mondayOf('2026-12-24')).toBe('2026-12-21')
    expect(weekOf('2026-12-24')).toEqual([
      '2026-12-21',
      '2026-12-22',
      '2026-12-23',
      '2026-12-24',
      '2026-12-25',
      '2026-12-26',
      '2026-12-27',
    ])
    expect(buildWeekViewTitle('2026-12-24')).toBe('12月')
    expect(buildWeekViewTitle('2026-12-28')).toBe('12月')
    expect(buildWeekViewTitle('2027-01-04')).toBe('1月')
  })

  it('页头小字三种写法：同月、跨月、跨年', () => {
    expect(buildWeekViewSubtitle('2026-12-24', '2026-12-24')).toBe(
      '12月21日 – 27日',
    )
    expect(buildWeekViewSubtitle('2026-11-30', '2026-12-24')).toBe(
      '11月30日 – 12月6日',
    )
    expect(buildWeekViewSubtitle('2026-12-28', '2026-12-24')).toBe(
      '2026年12月28日 – 2027年1月3日',
    )
    expect(buildWeekViewSubtitle('2027-01-04', '2026-12-24')).toBe(
      '2027年1月4日 – 10日',
    )
  })

  it('换到别的周选中周一，回到本周选中今天', () => {
    expect(weekSelectionFor('2026-12-28', '2026-12-24')).toBe('2026-12-28')
    expect(weekSelectionFor('2026-12-31', '2026-12-24')).toBe('2026-12-28')
    expect(weekSelectionFor('2026-12-25', '2026-12-24')).toBe('2026-12-24')
    expect(weekSelectionFor('2026-12-21', '2026-12-24')).toBe('2026-12-24')
  })

  it('刚好两条并排；三条连环成一组建竖线；只挨着的不算一组', () => {
    const two = weekLay([at('09:00', '10:00'), at('09:30', '10:30')])
    expect(two).toHaveLength(2)
    expect(two.every((entry) => entry.lines === false)).toBe(true)
    expect(two.every((entry) => entry.lanes === 2)).toBe(true)
    expect(two.map((entry) => entry.lane)).toEqual([0, 1])

    const chain = weekLay([
      at('09:00', '10:00'),
      at('09:30', '10:30'),
      at('10:00', '11:00'),
    ])
    expect(chain).toHaveLength(3)
    expect(chain.every((entry) => entry.lines)).toBe(true)
    expect(chain.every((entry) => entry.groupSize === 3)).toBe(true)
    expect(chain.every((entry) => entry.lanes === 3)).toBe(true)
    expect(chain.map((entry) => entry.lane)).toEqual([0, 1, 2])
    expect(new Set(chain.map((entry) => entry.groupSeq)).size).toBe(1)

    const touching = weekLay([at('10:00', '11:00'), at('11:00', '12:00')])
    expect(touching).toHaveLength(2)
    expect(touching.every((entry) => entry.lines === false)).toBe(true)
    expect(touching.every((entry) => entry.groupSize === 1)).toBe(true)
    expect(touching.every((entry) => entry.lanes === 1)).toBe(true)
    expect(new Set(touching.map((entry) => entry.groupSeq)).size).toBe(2)
  })

  it('跨半夜的尾一段也参加分组，还是开始那天的那一次', () => {
    const cross = item({
      eventId: 'cross',
      date: '2026-12-31',
      startTime: '22:00',
      endTime: '00:30',
    })
    const own1 = item({
      eventId: 'a',
      date: '2027-01-01',
      startTime: '00:00',
      endTime: '00:20',
    })
    const own2 = item({
      eventId: 'b',
      date: '2027-01-01',
      startTime: '00:10',
      endTime: '00:40',
    })
    const entries = entriesOf([cross, own1, own2], '2027-01-01')
    expect(entries.find((entry) => entry.item.eventId === 'cross')).toMatchObject({
      at: '2026-12-31',
      from: 0,
      to: 30,
      part: 'tail',
    })
    const laid = weekLay(entries)
    const group = laid.filter((entry) => entry.lines)
    expect(group).toHaveLength(3)
    expect(group.every((entry) => entry.groupSize === 3)).toBe(true)
    const tail = group.find((entry) => entry.item.eventId === 'cross')
    expect(tail?.at).toBe('2026-12-31')
    expect(tail?.item.date).toBe('2026-12-31')
  })

  it('一天下面的色条：最多两条，多了只露一条，其余写 +N', () => {
    expect(weekTopBars(0)).toEqual({ shown: 0, more: 0 })
    expect(weekTopBars(1)).toEqual({ shown: 1, more: 0 })
    expect(weekTopBars(2)).toEqual({ shown: 2, more: 0 })
    expect(weekTopBars(3)).toEqual({ shown: 1, more: 2 })
    expect(weekTopBars(5)).toEqual({ shown: 1, more: 4 })
  })
})

describe('日视图标题和小字', () => {
  it('标题写月日；小字有星期和一样最要紧的：放假、调休、节日、节气', () => {
    expect(buildDayViewTitle('2026-12-24')).toBe('12月24日')
    expect(buildDayViewSubtitle('2026-12-24', '2026-12-24')).toBe(
      '周四 · 平安夜',
    )
    expect(buildDayViewSubtitle('2026-12-22', '2026-12-24')).toBe(
      '周二 · 冬至',
    )
    expect(buildDayViewSubtitle('2026-10-01', '2026-12-24')).toBe(
      '周四 · 国庆放假 第 1 天',
    )
    expect(buildDayViewSubtitle('2026-10-03', '2026-12-24')).toBe(
      '周六 · 国庆放假 第 3 天',
    )
    expect(buildDayViewSubtitle('2026-10-10', '2026-12-24')).toBe(
      '周六 · 调休上班',
    )
  })

  it('不是今年的前面加年份；跨年只加一次年份，节日被放假顶掉', () => {
    expect(buildDayViewSubtitle('2027-01-04', '2026-12-24')).toBe(
      '2027年 · 周一',
    )
    expect(buildDayViewSubtitle('2027-01-01', '2026-12-24')).toBe(
      '2027年 · 周五 · 元旦放假 第 1 天',
    )
    expect(buildDayViewSubtitle('2026-12-24', '2026-12-24')).not.toContain(
      '2026年',
    )
  })
})

describe('日视图要取的月份和会话说回哪一天', () => {
  it('正在看的那天、前后各一周所在的月份，按整月取', () => {
    expect(dayRangeForDate('2026-12-24')).toEqual([
      { from: '2026-12-01', to: '2026-12-31' },
    ])
    expect(dayRangeForDate('2026-12-31')).toEqual([
      { from: '2026-12-01', to: '2027-01-31' },
    ])
    expect(dayRangeForDate('2027-01-01')).toEqual([
      { from: '2026-12-01', to: '2027-01-31' },
    ])
    expect(dayRangeForDate('2026-12-01')).toEqual([
      { from: '2026-11-01', to: '2026-12-31' },
    ])
  })

  it('周视图取正在看的那一周、前后各一周所在的月份，按整月取', () => {
    expect(weekRangeForDate('2026-12-24')).toEqual([
      { from: '2026-12-01', to: '2027-01-31' },
    ])
    expect(weekRangeForDate('2026-12-31')).toEqual([
      { from: '2026-12-01', to: '2027-01-31' },
    ])
    expect(weekRangeForDate('2026-12-01')).toEqual([
      { from: '2026-11-01', to: '2026-12-31' },
    ])
    expect(weekRangeForDate('2027-01-11')).toEqual([
      { from: '2027-01-01', to: '2027-01-31' },
    ])
    expect(weekRangeForDate('2027-01-25')).toEqual([
      { from: '2027-01-01', to: '2027-02-28' },
    ])
  })

  it('夏令时那两天仍按 0:00 到 24:00 画，钟点位置不跳', () => {
    for (const date of ['2026-03-08', '2026-11-01']) {
      const normal = item({
        eventId: `dst-${date}`,
        date,
        startTime: '10:00',
        endTime: '11:00',
      })
      const cross = item({
        eventId: `dst-cross-${date}`,
        date,
        startTime: '22:00',
        endTime: '00:30',
      })
      const list = entriesOf([normal, cross], date)
      expect(DAY_MINUTES).toBe(1440)
      expect(list.find((entry) => entry.item.eventId === normal.eventId)).toMatchObject({
        from: 600,
        to: 660,
      })
      expect(list.find((entry) => entry.item.eventId === cross.eventId)).toMatchObject({
        from: 1320,
        to: 1440,
        part: 'head',
      })
    }
  })

  it('会话里日视图回到原来那天；过了零点照样回原来那天，坏了或太远回到今天', () => {
    expect(restoreDayDate('2026-12-31', '2027-01-01')).toBe('2026-12-31')
    expect(restoreDayDate('2027-12-31', '2026-12-24')).toBe('2027-12-31')
    expect(restoreDayDate('2026-02-30', '2026-12-24')).toBe('2026-12-24')
    expect(restoreDayDate('2101-01-01', '2026-12-24')).toBe('2026-12-24')
    expect(restoreDayDate('1899-12-31', '2026-12-24')).toBe('2026-12-24')
    expect(restoreDayDate(null, '2026-12-24')).toBe('2026-12-24')
    expect(restoreDayDate(undefined, '2026-12-24')).toBe('2026-12-24')
    expect(
      sessionDayDate(
        {
          view: 'day',
          agendaDays: 60,
          agendaDate: null,
          lateExpanded: false,
          dayDate: '2026-12-31',
        },
        '2027-01-01',
      ),
    ).toBe('2026-12-31')
    expect(
      sessionDayDate(
        {
          view: 'month',
          agendaDays: 60,
          agendaDate: null,
          lateExpanded: false,
          dayDate: '2026-12-31',
        },
        '2027-01-01',
      ),
    ).toBe('2027-01-01')
  })

  it('会话里周视图回到原来那一周，过了零点、过了周日也不出错', () => {
    expect(
      sessionWeekDate(
        {
          view: 'week',
          agendaDays: 60,
          agendaDate: null,
          lateExpanded: false,
          weekDate: '2026-12-27',
        },
        '2026-12-28',
      ),
    ).toBe('2026-12-21')
    expect(
      sessionWeekDate(
        {
          view: 'week',
          agendaDays: 60,
          agendaDate: null,
          lateExpanded: false,
          weekDate: '2026-12-24',
        },
        '2026-12-25',
      ),
    ).toBe('2026-12-25')
    expect(
      sessionWeekDate(
        {
          view: 'week',
          agendaDays: 60,
          agendaDate: null,
          lateExpanded: false,
          weekDate: '2026-12-31',
        },
        '2027-01-01',
      ),
    ).toBe('2027-01-01')
    expect(
      sessionWeekDate(
        {
          view: 'week',
          agendaDays: 60,
          agendaDate: null,
          lateExpanded: false,
          weekDate: '2026-02-30',
        },
        '2026-12-24',
      ),
    ).toBe('2026-12-24')
    expect(
      sessionWeekDate(
        {
          view: 'month',
          agendaDays: 60,
          agendaDate: null,
          lateExpanded: false,
          weekDate: '2026-12-31',
        },
        '2027-01-01',
      ),
    ).toBe('2027-01-01')
  })
})

describe('这台设备记住的钟点高度', () => {
  it('只认五档，坏值或没存过回到默认 54', () => {
    expect(parseHourHeight('36')).toBe(36)
    expect(parseHourHeight('54')).toBe(54)
    expect(parseHourHeight('72')).toBe(72)
    expect(parseHourHeight('108')).toBe(108)
    expect(parseHourHeight('162')).toBe(162)
    expect(parseHourHeight(null)).toBe(54)
    expect(parseHourHeight('')).toBe(54)
    expect(parseHourHeight('60')).toBe(54)
    expect(parseHourHeight('abc')).toBe(54)
    expect(parseHourHeight(999)).toBe(54)
  })
})
