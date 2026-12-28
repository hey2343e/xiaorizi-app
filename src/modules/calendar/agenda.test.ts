import { describe, expect, it } from 'vitest'
import {
  agreeMonthStarts,
  agendaDates,
  agendaDayGroupKey,
  agendaDayGroups,
  agendaEntriesForDay,
  agendaEntryKey,
  agendaMonthHeading,
  agendaMonthStartDates,
  agendaOccurrenceKey,
  agendaRanges,
  agendaSideTimeText,
  agendaVisibleDays,
  isAgendaListDate,
  lateDeadlines,
  nextTailEnd,
  upcomingDailyDeadlines,
  upcomingDailyTimeLabel,
} from './agenda'
import { agendaDayHeading, agendaDayNote } from './calendarText'
import type { CalendarItem } from './types'

function item(patch: Partial<CalendarItem> & { eventId: string }): CalendarItem {
  const date = patch.date ?? '2026-12-24'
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

describe('列表列哪些日子', () => {
  it('今天一直在，后面的日子有安排才列；没有安排的跳过', () => {
    const map = new Map<string, readonly CalendarItem[]>([
      ['2026-12-26', [item({ eventId: 'a', date: '2026-12-26' })]],
      ['2026-12-29', [item({ eventId: 'b', date: '2026-12-29' })]],
    ])
    expect(agendaVisibleDays('2026-12-24', 5, map)).toEqual([
      '2026-12-24',
      '2026-12-26',
      '2026-12-29',
    ])
    expect(agendaVisibleDays('2026-12-24', 0, map)).toEqual(['2026-12-24'])
    expect(agendaVisibleDays('2026-12-24', 4, map)).toEqual([
      '2026-12-24',
      '2026-12-26',
    ])
  })

  it('找到远处安排也一直先列今天，后面接着有安排的那天', () => {
    const map = new Map<string, readonly CalendarItem[]>([
      ['2027-03-09', [item({ eventId: 'far', date: '2027-03-09' })]],
    ])
    expect(agendaVisibleDays('2026-12-24', 120, map)).toEqual([
      '2026-12-24',
      '2027-03-09',
    ])
    expect(agendaVisibleDays('2026-12-24', 60, new Map())).toEqual([
      '2026-12-24',
    ])
  })

  it('按固定日期分组：中间删掉一天，其他日子的组号不变', () => {
    const dates = agendaDates('2026-12-24', 30)
    expect(dates).toHaveLength(31)
    const before = new Map(
      dates.map((date) => [date, agendaDayGroupKey(date)]),
    )
    const groups = agendaDayGroups(dates)
    expect(groups.flatMap((group) => group.dates)).toEqual(dates)
    expect(new Set(groups.map((group) => group.key)).size).toBe(groups.length)
    const removed = dates[2] ?? ''
    const afterDates = dates.filter((date) => date !== removed)
    for (const date of afterDates) {
      expect(agendaDayGroupKey(date)).toBe(before.get(date))
    }
    const afterGroups = new Map(
      agendaDayGroups(afterDates).map((group) => [group.key, group.dates]),
    )
    for (const date of afterDates) {
      expect(afterGroups.get(before.get(date) ?? '')).toContain(date)
    }
  })

  it('列到哪一天：今天 + 天数，最多一年', () => {
    const dates = agendaDates('2026-12-24', 60)
    expect(dates).toHaveLength(61)
    expect(dates[0]).toBe('2026-12-24')
    expect(dates[60]).toBe('2027-02-22')
    const last = agendaDates('2026-12-24', 365)
    expect(last).toHaveLength(366)
    expect(last[365]).toBe('2027-12-24')
  })

  it('取数范围从（今天 − 30 天）那个月到（今天 + 天数）那个月，每段不超过 100 天', () => {
    // 今天页只要今天前 30 天到今天这一段
    expect(agendaRanges('2026-12-24', 0)).toEqual([
      { from: '2026-11-01', to: '2026-12-31' },
    ])
    expect(agendaRanges('2026-12-24', 60)).toEqual([
      { from: '2026-11-01', to: '2027-01-31' },
      { from: '2027-02-01', to: '2027-02-28' },
    ])
    expect(agendaRanges('2026-12-24', 120)).toEqual([
      { from: '2026-11-01', to: '2027-01-31' },
      { from: '2027-02-01', to: '2027-04-30' },
    ])
    expect(agendaRanges('2026-12-24', 365)).toEqual([
      { from: '2026-11-01', to: '2027-01-31' },
      { from: '2027-02-01', to: '2027-04-30' },
      { from: '2027-05-01', to: '2027-07-31' },
      { from: '2027-08-01', to: '2027-10-31' },
      { from: '2027-11-01', to: '2027-12-31' },
    ])
  })

  it('存好的日子在列表里看不看得到：今天以前和一年以后看不到', () => {
    expect(isAgendaListDate('2026-12-23', '2026-12-24')).toBe(false)
    expect(isAgendaListDate('2026-12-24', '2026-12-24')).toBe(true)
    expect(isAgendaListDate('2027-12-24', '2026-12-24')).toBe(true)
    expect(isAgendaListDate('2027-12-25', '2026-12-24')).toBe(false)
  })
})

describe('一天里的顺序和昨天跨半夜', () => {
  const tail = item({
    eventId: 'tail',
    date: '2026-12-24',
    originalDate: '2026-12-24',
    startTime: '22:00',
    endTime: '00:30',
  })
  const allDay = item({
    eventId: 'all',
    date: '2026-12-25',
    allDay: true,
    startTime: null,
    endTime: null,
  })
  const lateClock = item({
    eventId: 'clock',
    date: '2026-12-25',
    startTime: '18:00',
    endTime: '19:00',
  })
  const normal = item({
    eventId: 'normal',
    date: '2026-12-25',
    startTime: '09:00',
    endTime: '10:00',
  })

  it('昨天跨过来的最前，然后全天，再按钟点', () => {
    const entries = agendaEntriesForDay({
      date: '2026-12-25',
      today: '2026-12-25',
      itemsOnDay: [lateClock, normal, allDay],
      yesterdayItems: [tail],
      nowTime: '00:29',
    })
    expect(entries.map(agendaEntryKey)).toEqual([
      'tail|2026-12-24|2026-12-25|tail',
      'all|2026-12-25|2026-12-25|day',
      'normal|2026-12-25|2026-12-25|day',
      'clock|2026-12-25|2026-12-25|day',
    ])
    expect(entries[0]?.tail).toBe(true)
    expect(entries[0]?.date).toBe('2026-12-25')
  })

  it('正好在结束那一分钟就不再出现（00:30）', () => {
    const at = (nowTime: string) =>
      agendaEntriesForDay({
        date: '2026-12-25',
        today: '2026-12-25',
        itemsOnDay: [],
        yesterdayItems: [tail],
        nowTime,
      })
    expect(at('00:00')).toHaveLength(1)
    expect(at('00:29')).toHaveLength(1)
    expect(at('00:30')).toHaveLength(0)
    expect(at('00:31')).toHaveLength(0)
  })

  it('不是今天的日子不会把昨天的跨半夜放进来；不跨半夜的也不会当成昨天那条', () => {
    const entries = agendaEntriesForDay({
      date: '2026-12-26',
      today: '2026-12-24',
      itemsOnDay: [
        item({ eventId: 'later', date: '2026-12-26', startTime: '09:00', endTime: '10:00' }),
      ],
      yesterdayItems: [tail],
      nowTime: '00:10',
    })
    expect(entries.map(agendaEntryKey)).toEqual([
      'later|2026-12-26|2026-12-26|day',
    ])
    const notTail = item({
      eventId: 'day',
      date: '2026-12-24',
      startTime: '09:00',
      endTime: '10:00',
    })
    expect(
      agendaEntriesForDay({
        date: '2026-12-25',
        today: '2026-12-25',
        itemsOnDay: [],
        yesterdayItems: [notTail],
        nowTime: '00:10',
      }),
    ).toEqual([])
  })

  it('结束时刻按北京时间算，过了结束那分钟就不再有下一次', () => {
    expect(
      new Date(
        nextTailEnd(
          [tail],
          '2026-12-25',
          Date.parse('2026-12-24T16:20:00.000Z'),
        ) ?? 0,
      ).toISOString(),
    ).toBe('2026-12-24T16:30:00.000Z')
    expect(
      nextTailEnd(
        [tail],
        '2026-12-25',
        Date.parse('2026-12-24T16:29:59.000Z'),
      ),
    ).toBe(Date.parse('2026-12-24T16:30:00.000Z'))
    expect(
      nextTailEnd(
        [tail],
        '2026-12-25',
        Date.parse('2026-12-24T16:30:00.000Z'),
      ),
    ).toBeNull()
  })
})

describe('以前没做完的', () => {
  const today = '2026-12-24'
  const deadline = (
    eventId: string,
    date: string,
    startTime: string | null = '18:00',
  ) =>
    item({
      eventId,
      date,
      originalDate: date,
      kind: 'deadline',
      startTime,
      endTime: null,
    })

  it('30 天边界：第 30 天有，第 31 天没有；今天的不放这里', () => {
    const entries = lateDeadlines({
      today,
      items: [
        deadline('d30', '2026-11-24', '18:00'),
        deadline('d31', '2026-11-23', '18:00'),
        deadline('today', '2026-12-24', '18:00'),
        deadline('yesterday', '2026-12-23', '18:00'),
      ],
    })
    expect(entries.map((entry) => entry.item.eventId)).toEqual([
      'yesterday',
      'd30',
    ])
  })

  it('近的在前；同一天按钟点晚的在前，全天的当 23:59', () => {
    const allDay = deadline('all', '2026-12-23', null)
    allDay.allDay = true
    const entries = lateDeadlines({
      today,
      items: [
        deadline('old', '2026-12-20', '09:00'),
        deadline('evening', '2026-12-23', '20:00'),
        deadline('afternoon', '2026-12-23', '18:00'),
        allDay,
      ],
    })
    expect(entries.map((entry) => entry.item.eventId)).toEqual([
      'all',
      'evening',
      'afternoon',
      'old',
    ])
  })

  it('没勾的才在里面；这次勾掉的留在原处，取消勾选也还在', () => {
    const doneBefore = {
      ...deadline('done-before', '2026-12-20', '09:00'),
      completed: true,
    }
    const ticked = {
      ...deadline('ticked', '2026-12-22', '09:00'),
      completed: true,
    }
    expect(
      lateDeadlines({
        today,
        items: [doneBefore, ticked],
      }).map((entry) => entry.item.eventId),
    ).toEqual([])
    expect(
      lateDeadlines({
        today,
        items: [doneBefore, ticked],
        keptKeys: new Set([agendaOccurrenceKey(ticked)]),
      }).map((entry) => entry.item.eventId),
    ).toEqual(['ticked'])
    const rolledBack = {
      ...deadline('rolled', '2026-12-21', '09:00'),
      completed: false,
    }
    expect(
      lateDeadlines({ today, items: [rolledBack] }).map(
        (entry) => entry.item.eventId,
      ),
    ).toEqual(['rolled'])
  })

  it('重复的截止每一次分开算', () => {
    const one = item({
      eventId: 'repeat',
      date: '2026-12-15',
      originalDate: '2026-12-15',
      kind: 'deadline',
      startTime: '18:00',
      endTime: null,
      recurring: true,
    })
    const two = item({
      eventId: 'repeat',
      date: '2026-12-22',
      originalDate: '2026-12-22',
      kind: 'deadline',
      startTime: '18:00',
      endTime: null,
      recurring: true,
    })
    const entries = lateDeadlines({ today, items: [one, two] })
    expect(entries).toHaveLength(2)
    expect(entries.map((entry) => entry.date)).toEqual([
      '2026-12-22',
      '2026-12-15',
    ])
    expect(entries.map((entry) => agendaOccurrenceKey(entry.item))).toEqual([
      'repeat|2026-12-22',
      'repeat|2026-12-15',
    ])
    expect(new Set(entries.map(agendaEntryKey)).size).toBe(2)
  })
})

describe('日期标题、小字和跨年', () => {
  it('今天、明天、其他日子；不是今年的前面加年份', () => {
    expect(agendaDayHeading('2026-12-24', '2026-12-24')).toEqual({
      near: '今天',
      date: '12月24日 周四',
      note: '平安夜',
      title: '今天',
      subtitle: '12月24日 周四 · 平安夜',
      ariaLabel: '今天，12月24日 周四，平安夜',
    })
    expect(agendaDayHeading('2026-12-25', '2026-12-24')).toEqual({
      near: '明天',
      date: '12月25日 周五',
      note: '圣诞节',
      title: '明天',
      subtitle: '12月25日 周五 · 圣诞节',
      ariaLabel: '明天，12月25日 周五，圣诞节',
    })
    expect(agendaDayHeading('2026-12-26', '2026-12-24')).toEqual({
      near: '',
      date: '12月26日 周六',
      note: '',
      title: '12月26日 周六',
      subtitle: '',
      ariaLabel: '12月26日 周六',
    })
    expect(agendaDayHeading('2027-01-01', '2026-12-31')).toEqual({
      near: '明天',
      date: '2027年1月1日 周五',
      note: '元旦放假 第 1 天',
      title: '明天',
      subtitle: '2027年1月1日 周五 · 元旦放假 第 1 天',
      ariaLabel: '明天，2027年1月1日 周五，元旦放假 第 1 天',
    })
  })

  it('小字每一种：放假（多天/一天）、调休上班、节日、节气、平常不写', () => {
    expect(agendaDayNote('2026-10-03')).toBe('国庆放假 第 3 天')
    expect(agendaDayNote('2027-06-09')).toBe('端午放假')
    expect(agendaDayNote('2026-10-10')).toBe('调休上班')
    expect(agendaDayNote('2026-12-25')).toBe('圣诞节')
    expect(agendaDayNote('2026-12-22')).toBe('冬至')
    expect(agendaDayNote('2026-12-16')).toBe('')
    expect(agendaDayNote('2027-01-01')).toBe('元旦放假 第 1 天')
  })
})

describe('日期在左：时间和月份行', () => {
  it('普通、跨半夜、全天、截止、昨天到今天、以前没做完的不丢字', () => {
    expect(
      agendaSideTimeText(
        item({ eventId: 'normal', startTime: '14:00', endTime: '15:30' }),
      ),
    ).toBe('14:00–15:30')
    expect(
      agendaSideTimeText(
        item({ eventId: 'next', startTime: '22:00', endTime: '00:30' }),
      ),
    ).toBe('22:00 到第二天 00:30')
    expect(
      agendaSideTimeText(
        item({
          eventId: 'all',
          allDay: true,
          startTime: null,
          endTime: null,
        }),
      ),
    ).toBe('全天')
    expect(
      agendaSideTimeText(
        item({
          eventId: 'dead',
          kind: 'deadline',
          startTime: '23:59',
          endTime: null,
        }),
      ),
    ).toBe('23:59')
    expect(
      agendaSideTimeText(
        item({ eventId: 'tail', startTime: '22:00', endTime: '00:30' }),
        { tail: true },
      ),
    ).toBe('昨天 22:00 到今天 00:30')
    expect(
      agendaSideTimeText(
        item({
          eventId: 'late',
          date: '2026-12-22',
          kind: 'deadline',
          startTime: '18:00',
          endTime: null,
        }),
        { late: true },
      ),
    ).toBe('12月22日 18:00')
  })

  it('换月时今年的只写月份，不是今年的写年份', () => {
    expect(agendaMonthHeading('2027-01-05', '2026-12-24')).toBe('2027年1月')
    expect(agendaMonthHeading('2026-12-26', '2026-12-24')).toBe('12月')
    expect(agendaMonthHeading('2027-01-05', '2027-01-01')).toBe('1月')
    expect(
      agendaMonthStartDates([
        '2026-12-24',
        '2026-12-26',
        '2027-01-01',
        '2027-01-05',
        '2027-02-01',
      ]),
    ).toEqual(['2027-01-01', '2027-02-01'])
    expect(agendaMonthStartDates(['2026-12-24'])).toEqual([])
  })

  it('跨年但月份数字一样时也算换月，标题写年份', () => {
    expect(
      agendaMonthStartDates(['2026-12-14', '2026-12-20', '2027-12-10']),
    ).toEqual(['2027-12-10'])
    expect(agendaMonthHeading('2027-12-10', '2026-12-24')).toBe('2027年12月')
  })

  it('换月标记内容没变时沿用同一个 Set，变了才换新的', () => {
    const dates = ['2026-12-24', '2027-01-01']
    const first = agreeMonthStarts(null, dates)
    expect([...first]).toEqual(['2027-01-01'])
    expect(agreeMonthStarts(first, dates)).toBe(first)
    expect(agreeMonthStarts(first, [...dates])).toBe(first)
    const next = agreeMonthStarts(first, ['2026-12-24', '2027-02-01'])
    expect(next).not.toBe(first)
    expect([...next]).toEqual(['2027-02-01'])
  })
})


describe('今天页排在今天后面的每天提醒截止', () => {
  const TODAY = '2026-12-28'
  const NOW = Date.parse('2026-12-28T14:00:00+08:00')
  const TZ = 'Asia/Shanghai'
  const DAILY = 366 * 1440 + 20 * 60
  const deadline = (
    patch: Partial<CalendarItem> & { eventId: string },
  ): CalendarItem =>
    item({
      kind: 'deadline',
      startTime: '23:59',
      endTime: null,
      remindMinutes: DAILY,
      ...patch,
    })

  it('按日期先后排，同一天按钟点、标题；左边的字明天或 N 天后', () => {
    const list = upcomingDailyDeadlines({
      today: TODAY,
      now: NOW,
      timeZone: TZ,
      items: [
        deadline({ eventId: 'b', date: '2027-01-02' }),
        deadline({ eventId: 'a', date: '2027-01-01' }),
        deadline({ eventId: 'c', date: '2027-01-02', startTime: '09:00' }),
        deadline({ eventId: 'd', date: '2026-12-29' }),
      ],
    })
    expect(list.map((entry) => entry.eventId)).toEqual(['d', 'a', 'c', 'b'])
    expect(upcomingDailyTimeLabel('2026-12-29', TODAY)).toBe('明天')
    expect(upcomingDailyTimeLabel('2027-01-01', TODAY)).toBe('4 天后')
  })

  it('今天到期的不出现两次（这里只放今天以后的）', () => {
    const list = upcomingDailyDeadlines({
      today: TODAY,
      now: NOW,
      timeZone: TZ,
      items: [
        deadline({ eventId: 'today', date: TODAY }),
        deadline({ eventId: 'later', date: '2026-12-30' }),
      ],
    })
    expect(list.map((entry) => entry.eventId)).toEqual(['later'])
  })

  it('从开始提醒那天起才出现', () => {
    const sevenDays = 7 * 1440 + 20 * 60
    const list = upcomingDailyDeadlines({
      today: TODAY,
      now: NOW,
      timeZone: TZ,
      items: [
        deadline({ eventId: 'started', date: '2027-01-01' }),
        deadline({
          eventId: 'later-start',
          date: '2027-01-10',
          remindMinutes: sevenDays,
        }),
      ],
    })
    expect(list.map((entry) => entry.eventId)).toEqual(['started'])
  })

  it('重复的只取最近那一次；勾了那一次就停，不跳到下一次；勾了先留着', () => {
    const occurrences = [
      deadline({ eventId: 'week', date: '2027-01-01', recurring: true }),
      deadline({ eventId: 'week', date: '2027-01-08', recurring: true }),
    ]
    expect(
      upcomingDailyDeadlines({
        today: TODAY,
        now: NOW,
        timeZone: TZ,
        items: occurrences,
      }).map((entry) => entry.date),
    ).toEqual(['2027-01-01'])
    expect(
      upcomingDailyDeadlines({
        today: TODAY,
        now: NOW,
        timeZone: TZ,
        items: occurrences.map((entry) =>
          entry.date === '2027-01-01' ? { ...entry, completed: true } : entry,
        ),
      }),
    ).toEqual([])
    const kept = upcomingDailyDeadlines({
      today: TODAY,
      now: NOW,
      timeZone: TZ,
      keptKeys: new Set(['week|2027-01-01']),
      items: occurrences.map((entry) =>
        entry.date === '2027-01-01' ? { ...entry, completed: true } : entry,
      ),
    })
    expect(kept.map((entry) => entry.date)).toEqual(['2027-01-01'])
    expect(kept[0]?.completed).toBe(true)
  })

  it('关着或者不是每天提醒的截止不在这一块', () => {
    const list = upcomingDailyDeadlines({
      today: TODAY,
      now: NOW,
      timeZone: TZ,
      items: [
        deadline({ eventId: 'off', date: '2026-12-30', remindMinutes: null }),
        deadline({ eventId: 'once', date: '2026-12-30', remindMinutes: 1440 }),
        deadline({ eventId: 'event', date: '2026-12-30', kind: 'event' }),
      ],
    })
    expect(list).toEqual([])
  })
})
