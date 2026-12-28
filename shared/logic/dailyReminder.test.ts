import { describe, expect, it } from 'vitest'
import {
  dailyReminderDueAt,
  dailyReminderKey,
  dailyReminderSchedule,
  dailyReminderWhenLabel,
  decodeDailyReminder,
  encodeDailyReminder,
  encodeDailyReminderFromMinutes,
  isValidDailyReminderValue,
  parseDailyReminderKey,
  pickDailyReminderOccurrence,
  renderDailyReminderText,
} from './dailyReminder.ts'
import { addDays } from './dateTime.ts'
import { zonedLocalDateTime } from './timezone.ts'

const BEIJING_NOW = Date.parse('2026-12-28T06:00:00Z') // 北京 12-28 14:00
const DEADLINE_DATE = '2027-01-01'
const DEADLINE_TIME = '23:59'

describe('每天提醒的编码、解码', () => {
  it('现在就开始、20:00 = 366 * 1440 + 1200；3 天、08:05 也能编解码', () => {
    expect(encodeDailyReminder(366, '20:00')).toBe(366 * 1440 + 1200)
    expect(encodeDailyReminderFromMinutes(3, 8 * 60 + 5)).toBe(
      3 * 1440 + 8 * 60 + 5,
    )
    expect(decodeDailyReminder(366 * 1440 + 1200)).toEqual({
      startDays: 366,
      minuteOfDay: 1200,
      time: '20:00',
    })
    expect(decodeDailyReminder(3 * 1440 + 8 * 60 + 5)).toEqual({
      startDays: 3,
      minuteOfDay: 485,
      time: '08:05',
    })
  })

  it('分钟数 0 到 1439 都行；提前天数只能 3、7、30、366', () => {
    for (const startDays of [3, 7, 30, 366]) {
      for (const minute of [0, 1, 5, 1200, 1439]) {
        const value = startDays * 1440 + minute
        expect(isValidDailyReminderValue(value)).toBe(true)
        expect(decodeDailyReminder(value)?.minuteOfDay).toBe(minute)
      }
      expect(() => encodeDailyReminder(startDays, '23:59')).not.toThrow()
    }
    for (const value of [
      null,
      undefined,
      0,
      15,
      1440,
      -1,
      4319,
      4 * 1440,
      29 * 1440,
      31 * 1440,
      365 * 1440,
      367 * 1440,
      366 * 1440 + 1440,
      1.5,
    ]) {
      expect(isValidDailyReminderValue(value), String(value)).toBe(false)
      expect(decodeDailyReminder(value), String(value)).toBeNull()
    }
    expect(() => encodeDailyReminder(1, '20:00')).toThrow()
    expect(() => encodeDailyReminder(366, '24:00')).toThrow()
    expect(() => encodeDailyReminderFromMinutes(3, 1440)).toThrow()
  })
})

describe('还会发的那几天（期望值写死）', () => {
  function schedule(
    value: number | null,
    deadlineDate = DEADLINE_DATE,
    deadlineTime = DEADLINE_TIME,
  ) {
    return dailyReminderSchedule({
      deadlineDate,
      deadlineTime,
      value,
      now: BEIJING_NOW,
      timeZone: 'Asia/Shanghai',
    })
  }

  it('现在就开始、20:00：12-28 到 1-01 共 5 条，今天发', () => {
    const result = schedule(encodeDailyReminder(366, '20:00'))
    expect(result.dates).toEqual([
      '2026-12-28',
      '2026-12-29',
      '2026-12-30',
      '2026-12-31',
      '2027-01-01',
    ])
    expect(result.firstDate).toBe('2026-12-28')
    expect(result.count).toBe(5)
    expect(result.sendsToday).toBe(true)
    expect(result.sendsOnDeadlineDay).toBe(true)
  })

  it('现在就开始、08:00：今天的钟点已过，从 12-29 起共 4 条', () => {
    const result = schedule(encodeDailyReminder(366, '08:00'))
    expect(result.dates).toEqual([
      '2026-12-29',
      '2026-12-30',
      '2026-12-31',
      '2027-01-01',
    ])
    expect(result.firstDate).toBe('2026-12-29')
    expect(result.count).toBe(4)
    expect(result.sendsToday).toBe(false)
  })

  it('提前 3 天、20:00：12-29 起共 4 条', () => {
    const result = schedule(encodeDailyReminder(3, '20:00'))
    expect(result.dates).toEqual([
      '2026-12-29',
      '2026-12-30',
      '2026-12-31',
      '2027-01-01',
    ])
    expect(result.count).toBe(4)
  })

  it('截止改成 1月1日 12:00、20:00 发：12-28 到 12-31 共 4 条，当天不发', () => {
    const result = schedule(
      encodeDailyReminder(366, '20:00'),
      DEADLINE_DATE,
      '12:00',
    )
    expect(result.dates).toEqual([
      '2026-12-28',
      '2026-12-29',
      '2026-12-30',
      '2026-12-31',
    ])
    expect(result.count).toBe(4)
    expect(result.sendsOnDeadlineDay).toBe(false)
  })

  it('发的钟点和截止的钟点一样：截止当天不发', () => {
    const result = schedule(
      encodeDailyReminder(366, '20:00'),
      DEADLINE_DATE,
      '20:00',
    )
    expect(result.dates).toEqual([
      '2026-12-28',
      '2026-12-29',
      '2026-12-30',
      '2026-12-31',
    ])
    expect(result.sendsOnDeadlineDay).toBe(false)
  })

  it('今天钟点正好到也算今天发；过了截止不再发', () => {
    const atClock = dailyReminderSchedule({
      deadlineDate: DEADLINE_DATE,
      deadlineTime: DEADLINE_TIME,
      value: encodeDailyReminder(366, '14:00'),
      now: BEIJING_NOW,
      timeZone: 'Asia/Shanghai',
    })
    expect(atClock.sendsToday).toBe(true)
    expect(atClock.count).toBe(5)

    const afterDeadline = dailyReminderSchedule({
      deadlineDate: '2026-12-27',
      deadlineTime: DEADLINE_TIME,
      value: encodeDailyReminder(366, '20:00'),
      now: BEIJING_NOW,
      timeZone: 'Asia/Shanghai',
    })
    expect(afterDeadline.dates).toEqual([])
    expect(afterDeadline.count).toBe(0)
    expect(afterDeadline.sendsToday).toBe(false)
  })

  it('刚过 10 分钟以内的今天算进去；过了截止时刻今天不算', () => {
    const value = encodeDailyReminder(366, '20:00')
    const fiveAfter = dailyReminderSchedule({
      deadlineDate: DEADLINE_DATE,
      deadlineTime: DEADLINE_TIME,
      value,
      now: Date.parse('2026-12-28T20:05:00+08:00'),
      timeZone: 'Asia/Shanghai',
    })
    expect(fiveAfter.firstDate).toBe('2026-12-28')
    expect(fiveAfter.count).toBe(5)
    expect(fiveAfter.sendsToday).toBe(true)

    const tenAfter = dailyReminderSchedule({
      deadlineDate: DEADLINE_DATE,
      deadlineTime: DEADLINE_TIME,
      value,
      now: Date.parse('2026-12-28T20:10:00+08:00'),
      timeZone: 'Asia/Shanghai',
    })
    expect(tenAfter.sendsToday).toBe(true)
    expect(tenAfter.count).toBe(5)

    const elevenAfter = dailyReminderSchedule({
      deadlineDate: DEADLINE_DATE,
      deadlineTime: DEADLINE_TIME,
      value,
      now: Date.parse('2026-12-28T20:10:01+08:00'),
      timeZone: 'Asia/Shanghai',
    })
    expect(elevenAfter.sendsToday).toBe(false)
    expect(elevenAfter.firstDate).toBe('2026-12-29')
    expect(elevenAfter.count).toBe(4)

    const daily1155 = encodeDailyReminder(366, '11:55')
    const beforeDeadline = dailyReminderSchedule({
      deadlineDate: '2026-12-28',
      deadlineTime: '12:00',
      value: daily1155,
      now: Date.parse('2026-12-28T11:55:00+08:00'),
      timeZone: 'Asia/Shanghai',
    })
    expect(beforeDeadline.dates).toEqual(['2026-12-28'])
    const afterDeadline = dailyReminderSchedule({
      deadlineDate: '2026-12-28',
      deadlineTime: '12:00',
      value: daily1155,
      now: Date.parse('2026-12-28T12:04:00+08:00'),
      timeZone: 'Asia/Shanghai',
    })
    expect(afterDeadline.dates).toEqual([])
    expect(afterDeadline.count).toBe(0)
    expect(afterDeadline.sendsToday).toBe(false)
  })

  it('离截止超过 366 天的，从提前 366 天那天开始', () => {
    const farDeadline = '2028-06-01'
    const result = schedule(encodeDailyReminder(366, '20:00'), farDeadline)
    const expectedStart = addDays(farDeadline, -366)
    expect(result.startDate).toBe(expectedStart)
    expect(result.firstDate).toBe(expectedStart)
    expect(result.dates.length).toBe(367)
    expect(result.dates[result.dates.length - 1]).toBe(farDeadline)
    expect(result.sendsToday).toBe(false)
  })

  it('关着或库里值不在范围里当关着，不报错', () => {
    for (const value of [null, 15, 1440, 4 * 1440]) {
      const result = schedule(value)
      expect(result.decoded).toBeNull()
      expect(result.dates).toEqual([])
      expect(result.count).toBe(0)
      expect(result.sendsToday).toBe(false)
    }
  })

  it('每天提醒按手机时区；洛杉矶夏令时换钟点那两天也是当地钟点', () => {
    // 春令时 2027-03-14 02:30 不存在，往后挪到 03:30。
    const spring = dailyReminderSchedule({
      deadlineDate: '2027-03-20',
      deadlineTime: '23:59',
      value: encodeDailyReminder(366, '02:30'),
      now: Date.parse('2027-03-13T08:00:00Z'), // 洛杉矶 03-13 00:00
      timeZone: 'America/Los_Angeles',
    })
    expect(spring.dates.slice(0, 3)).toEqual([
      '2027-03-13',
      '2027-03-14',
      '2027-03-15',
    ])
    const springDue = dailyReminderDueAt(
      '2027-03-14',
      '02:30',
      'America/Los_Angeles',
    )
    expect(zonedLocalDateTime(springDue, 'America/Los_Angeles')).toMatchObject({
      date: '2027-03-14',
      time: '03:30',
    })

    // 冬令时 2027-11-07 01:30 有两遍：取第一遍（UTC 08:30）。
    const fall = dailyReminderSchedule({
      deadlineDate: '2027-11-10',
      deadlineTime: '23:59',
      value: encodeDailyReminder(366, '01:30'),
      now: Date.parse('2027-11-06T07:00:00Z'), // 洛杉矶 11-06 00:00
      timeZone: 'America/Los_Angeles',
    })
    expect(fall.dates[0]).toBe('2027-11-06')
    expect(fall.dates[1]).toBe('2027-11-07')
    expect(
      dailyReminderDueAt('2027-11-07', '01:30', 'America/Los_Angeles'),
    ).toBe(Date.parse('2027-11-07T08:30:00Z'))
  })
})

describe('重复的截止挑现在该提醒的那一次', () => {
  const occurrence = (
    date: string,
    extra: Partial<{
      originalDate: string
      remindMinutes: number | null
      completed: boolean
      kind: string
    }> = {},
  ) => ({
    kind: extra.kind ?? 'deadline',
    eventId: 'dl-1',
    originalDate: extra.originalDate ?? date,
    date,
    startTime: '23:59',
    remindMinutes:
      extra.remindMinutes === undefined
        ? encodeDailyReminder(366, '20:00')
        : extra.remindMinutes,
    completed: extra.completed ?? false,
  })

  it('只挑今天起最近一次；勾了就停；等日子过了才轮到下一次', () => {
    const list = [
      occurrence('2027-01-01'),
      occurrence('2027-01-08'),
    ]
    expect(pickDailyReminderOccurrence(list, '2026-12-30')?.date).toBe(
      '2027-01-01',
    )
    expect(
      pickDailyReminderOccurrence(
        [occurrence('2027-01-01', { completed: true }), occurrence('2027-01-08')],
        '2026-12-30',
      ),
    ).toBeNull()
    expect(pickDailyReminderOccurrence(list, '2027-01-02')?.date).toBe(
      '2027-01-08',
    )
    expect(pickDailyReminderOccurrence(list, '2027-01-01')?.date).toBe(
      '2027-01-01',
    )
  })

  it('删掉的不在列表里跳过；某一次关了每天提醒也跳过', () => {
    const list = [
      occurrence('2027-01-01', { remindMinutes: null }),
      occurrence('2027-01-08'),
    ]
    expect(pickDailyReminderOccurrence(list, '2026-12-30')?.date).toBe(
      '2027-01-08',
    )
    expect(pickDailyReminderOccurrence([], '2026-12-30')).toBeNull()
  })

  it('不是截止或值不合法的不算', () => {
    expect(
      pickDailyReminderOccurrence(
        [
          occurrence('2027-01-01', { kind: 'event' }),
          occurrence('2027-01-02', { remindMinutes: 15 }),
        ],
        '2026-12-30',
      ),
    ).toBeNull()
  })
})

describe('某一天发的文字', () => {
  it('{几天后} 依次是 4 天后、3 天后、2 天后、明天、今天 23:59（带空格）', () => {
    expect(
      dailyReminderWhenLabel('2026-12-28', DEADLINE_DATE, '23:59'),
    ).toBe('4 天后')
    expect(
      dailyReminderWhenLabel('2026-12-30', DEADLINE_DATE, '23:59'),
    ).toBe('2 天后')
    expect(
      dailyReminderWhenLabel('2026-12-31', DEADLINE_DATE, '23:59'),
    ).toBe('明天')
    expect(
      dailyReminderWhenLabel('2027-01-01', DEADLINE_DATE, '23:59'),
    ).toBe('今天 23:59 ')
  })

  it('默认文字、自己写的文字、备注、拦词和以前截止那条一样', () => {
    expect(
      renderDailyReminderText({
        title: '高数作业',
        note: '写在第 3 页',
        sendDate: '2026-12-28',
        deadlineDate: DEADLINE_DATE,
        deadlineTime: '23:59',
      }),
    ).toBe('【小日子】📌 4 天后截止：高数作业\n写在第 3 页')
    expect(
      renderDailyReminderText({
        title: '高数作业',
        note: '',
        sendDate: '2027-01-01',
        deadlineDate: DEADLINE_DATE,
        deadlineTime: '23:59',
      }),
    ).toBe('【小日子】📌 今天 23:59 截止：高数作业')
    expect(
      renderDailyReminderText({
        title: '英语作文',
        sendDate: '2026-12-31',
        deadlineDate: DEADLINE_DATE,
        deadlineTime: '23:59',
        customText: '记得{几天后}要交：{名字}',
      }),
    ).toBe('记得明天要交：英语作文')
    expect(
      renderDailyReminderText({
        title: '英语作文',
        note: '带耳机',
        sendDate: '2026-12-31',
        deadlineDate: DEADLINE_DATE,
        deadlineTime: '23:59',
        customText: '{名字}要交{备注}',
      }),
    ).toBe('英语作文要交\n带耳机')
    expect(
      renderDailyReminderText({
        title: '月经提醒',
        sendDate: '2026-12-31',
        deadlineDate: DEADLINE_DATE,
        deadlineTime: '23:59',
      }),
    ).toBe('【小日子】📌 明天有一个截止')
  })
})

describe('去重 key', () => {
  it('daily:{日程id}:{原日期}@{发的那天}T{HH:mm}，能认回来', () => {
    const key = dailyReminderKey(
      'ev-1',
      '2027-01-01',
      '2026-12-28',
      '20:00',
    )
    expect(key).toBe('daily:ev-1:2027-01-01@2026-12-28T20:00')
    expect(parseDailyReminderKey(key)).toEqual({
      eventId: 'ev-1',
      originalDate: '2027-01-01',
      sendDate: '2026-12-28',
      time: '20:00',
    })
    expect(parseDailyReminderKey('deadline:ev-1:2027-01-01')).toBeNull()
    expect(parseDailyReminderKey('daily:ev-1:bad@2026-12-28T20:00')).toBeNull()
    expect(parseDailyReminderKey('daily:ev-1:2027-01-01@2026-12-28T25:00')).toBeNull()
  })
})
