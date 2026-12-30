import { describe, expect, it } from 'vitest'
import {
  computeReminders,
  reminderDateRange,
  renderCourseReminderText,
  type ReminderDateRange,
  type ReminderInput,
  type ReminderKind,
  type ReminderResult,
} from './reminders.ts'
import {
  expandCalendar,
  type CalendarEventSource,
  type CalendarItem,
  type CalendarOverrideSource,
} from './calendarItems.ts'
import { DEFAULT_NOTIFY, type Notify } from '../schemas/notify.ts'
import {
  findBannedWord,
  NOTIFY_BANNED_WORDS,
  NOTIFY_TEXT_PREFIX,
  parseNotifyTextEntry,
  resolveNotifyTextEntry,
} from './notifyText.ts'
import {
  addDays,
  parseDateParts,
  parseTimeParts,
} from './dateTime.ts'
import { zonedLocalDate, zonedLocalTime } from './timezone.ts'
import {
  dailyReminderDueAt,
  dailyReminderSchedule,
  encodeDailyReminder,
  parseDailyReminderKey,
} from './dailyReminder.ts'

const DAY_MS = 24 * 60 * 60 * 1000
const MINUTE_MS = 60 * 1000
const BEIJING_OFFSET_MS = 8 * 60 * 60 * 1000

function bj(date: string, time = '00:00'): number {
  const day = parseDateParts(date)
  const clock = parseTimeParts(time)
  if (!day || !clock) throw new Error(`日期时间不对：${date} ${time}`)
  return (
    Date.UTC(day.year, day.month - 1, day.day, clock.hour, clock.minute) -
    BEIJING_OFFSET_MS
  )
}

function dayIndex(date: string): number {
  const day = parseDateParts(date)
  if (!day) throw new Error(`日期不对：${date}`)
  return Date.UTC(day.year, day.month - 1, day.day) / DAY_MS
}

function timeMinutes(time: string | null): number | null {
  if (time === null) return null
  const clock = parseTimeParts(time)
  if (!clock) return null
  return clock.hour * 60 + clock.minute
}

interface NotifyPatch {
  master?: boolean
  summary?: Partial<Notify['summary']>
  deadline?: Partial<Notify['deadline']>
  itemReminder?: Partial<Notify['itemReminder']>
  course?: Partial<Notify['course']>
  habit?: Partial<Notify['habit']>
  period?: Partial<Notify['period']>
  backup?: Partial<Notify['backup']>
  holiday?: Partial<Notify['holiday']>
  system?: Partial<Notify['system']>
  wish?: Partial<Notify['wish']>
  clawbot?: Partial<Notify['clawbot']>
  tz?: Notify['tz']
}

function makeNotify(patch: NotifyPatch = {}): Notify {
  return {
    master: patch.master ?? DEFAULT_NOTIFY.master,
    summary: { ...DEFAULT_NOTIFY.summary, ...patch.summary },
    deadline: { ...DEFAULT_NOTIFY.deadline, ...patch.deadline },
    itemReminder: { ...DEFAULT_NOTIFY.itemReminder, ...patch.itemReminder },
    course: { ...DEFAULT_NOTIFY.course, ...patch.course },
    habit: { ...DEFAULT_NOTIFY.habit, ...patch.habit },
    period: { ...DEFAULT_NOTIFY.period, ...patch.period },
    backup: { ...DEFAULT_NOTIFY.backup, ...patch.backup },
    holiday: { ...DEFAULT_NOTIFY.holiday, ...patch.holiday },
    system: { ...DEFAULT_NOTIFY.system, ...patch.system },
    wish: {
      ...DEFAULT_NOTIFY.wish,
      ...patch.wish,
      kinds: patch.wish?.kinds
        ? [...patch.wish.kinds]
        : [...DEFAULT_NOTIFY.wish.kinds],
    },
    clawbot: {
      ...DEFAULT_NOTIFY.clawbot,
      ...patch.clawbot,
    },
    tz: patch.tz ?? DEFAULT_NOTIFY.tz,
  }
}

function eventItem(overrides: Partial<CalendarItem> = {}): CalendarItem {
  const date = overrides.date ?? '2026-12-15'
  return {
    eventId: 'ev1',
    originalDate: date,
    date,
    kind: 'event',
    title: '日程',
    note: '',
    categoryId: null,
    allDay: false,
    startTime: '10:00',
    endTime: '11:00',
    remindMinutes: null,
    completed: false,
    recurring: false,
    ...overrides,
  }
}

function deadlineItem(overrides: Partial<CalendarItem> = {}): CalendarItem {
  const date = overrides.date ?? '2026-12-16'
  return {
    eventId: 'dl1',
    originalDate: date,
    date,
    kind: 'deadline',
    title: '高数作业',
    note: '',
    categoryId: null,
    allDay: false,
    startTime: '23:59',
    endTime: null,
    remindMinutes: null,
    completed: false,
    recurring: false,
    ...overrides,
  }
}

function source(
  overrides: Partial<CalendarEventSource> = {},
): CalendarEventSource {
  const date = overrides.date ?? '2026-12-15'
  return {
    id: 'e1',
    kind: 'event',
    title: '日程',
    note: '',
    categoryId: null,
    date,
    allDay: false,
    startTime: '10:00',
    endTime: '11:00',
    remindMinutes: null,
    rule: { type: 'none' },
    completedAt: null,
    ...overrides,
  }
}

function run(
  now: number,
  overrides: Partial<ReminderInput> = {},
): ReminderResult {
  return computeReminders({
    now,
    notify: DEFAULT_NOTIFY,
    items: [],
    ...overrides,
  })
}

function dueByKey(result: ReminderResult, key: string) {
  return result.due.find((item) => item.key === key)
}

describe('docs/07 第 5 节 N1–N17', () => {
  it('N1 北京时间 07:30 发送每日汇总', () => {
    const result = run(Date.parse('2026-12-14T23:30:00Z'))
    expect(result.due.map((item) => item.key)).toEqual(['summary:2026-12-15'])
    const item = result.due[0]
    expect(item.kind).toBe('summary')
    expect(item.dueAt).toBe(Date.parse('2026-12-14T23:30:00Z'))
    expect(item.text).toBe('【小日子】今天没有安排')
    expect(result.message).toBe('【小日子】今天没有安排')
    expect(result.skipped).toEqual([])
  })

  it('N2 07:29 不发送汇总', () => {
    const result = run(Date.parse('2026-12-14T23:29:00Z'))
    expect(result.due).toEqual([])
    expect(result.skipped).not.toContain('summary:2026-12-15')
    expect(result.message).toBeNull()
  })

  it('N3 同一个 key 已经发过，再运行不重复发送', () => {
    const result = run(Date.parse('2026-12-14T23:30:00Z'), {
      sentKeys: new Set(['summary:2026-12-15']),
    })
    expect(result.due).toEqual([])
    expect(result.skipped).not.toContain('summary:2026-12-15')
    expect(result.message).toBeNull()
  })

  it('N4 07:30 漏跑，07:34 补发', () => {
    const result = run(Date.parse('2026-12-14T23:34:00Z'))
    expect(result.due.map((item) => item.key)).toEqual(['summary:2026-12-15'])
  })

  it('N5 07:41 不再补发，记成 skipped', () => {
    const result = run(Date.parse('2026-12-14T23:41:00Z'))
    expect(result.due).toEqual([])
    expect(result.skipped).toEqual(['summary:2026-12-15'])
    expect(result.message).toBeNull()
  })

  it('N6 北京时间 20:00 发送明天截止', () => {
    const result = run(Date.parse('2026-12-15T12:00:00Z'), {
      items: [deadlineItem({ date: '2026-12-16', title: '高数作业' })],
    })
    const item = dueByKey(result, 'deadline:dl1:2026-12-16')
    expect(item).toBeDefined()
    expect(item?.kind).toBe('deadline')
    expect(item?.text).toBe('【小日子】📌 明天截止：高数作业')
    expect(result.message).toContain('【小日子】')
    expect(result.message).toContain('📌 明天截止：高数作业')
  })

  it('N7 10:00 的日程提前 15 分钟提醒', () => {
    const result = run(Date.parse('2026-12-15T01:45:00Z'), {
      items: [
        eventItem({
          date: '2026-12-15',
          title: '大学英语',
          startTime: '10:00',
          endTime: '11:00',
          remindMinutes: 15,
        }),
      ],
    })
    const item = dueByKey(result, 'event:ev1:2026-12-15@2026-12-15T10:00-15')
    expect(item).toBeDefined()
    expect(item?.kind).toBe('event')
    expect(item?.text).toBe('【小日子】⏰ 15 分钟后：大学英语')
  })

  it('N8 21:00 提醒未打卡的习惯', () => {
    const result = run(Date.parse('2026-12-15T13:00:00Z'), {
      habitsPending: ['背单词', '刷题'],
    })
    const item = dueByKey(result, 'habit:2026-12-15')
    expect(item).toBeDefined()
    expect(item?.kind).toBe('habit')
    expect(item?.text).toBe('【小日子】🌙 还有 2 个习惯未打卡：背单词、刷题')
  })

  it('N9 全部已打卡不发打卡提醒', () => {
    const result = run(Date.parse('2026-12-15T13:00:00Z'), {
      habitsPending: [],
    })
    expect(dueByKey(result, 'habit:2026-12-15')).toBeUndefined()
    expect(result.skipped).not.toContain('habit:2026-12-15')
  })

  it('N10 总开关关闭时不发送任何推送，也不记 skipped', () => {
    const result = run(Date.parse('2026-12-14T23:30:00Z'), {
      notify: makeNotify({ master: false }),
      items: [deadlineItem()],
      habitsPending: ['背单词'],
      backupReady: true,
    })
    expect(result).toEqual({ due: [], skipped: [], message: null })
  })

  it('N11 同一分钟的多条提醒合并为一条推送', () => {
    const result = run(Date.parse('2026-12-14T23:30:00Z'), {
      items: [
        eventItem({
          date: '2026-12-15',
          title: '早会',
          startTime: '07:45',
          endTime: '08:45',
          remindMinutes: 15,
        }),
      ],
    })
    expect(result.due.map((item) => item.key)).toEqual([
      'summary:2026-12-15',
      'event:ev1:2026-12-15@2026-12-15T07:45-15',
    ])
    expect(result.message).toBe(
      '【小日子】今天：1 个日程\n⏰ 15 分钟后：早会',
    )
    expect(result.message?.match(/【小日子】/g)?.length).toBe(1)
  })

  it('N12 12 月 1 日 07:30 另含备份提醒与节假日更新提醒', () => {
    const result = run(Date.parse('2026-11-30T23:30:00Z'), {
      backupReady: true,
    })
    expect(result.due.map((item) => item.key)).toEqual([
      'summary:2026-12-01',
      'holiday-data:2026',
      'backup:2026-12',
    ])
    expect(result.message).toBe(
      '【小日子】今天没有安排\n' +
        '📅 明年的放假安排该更新了\n' +
        '💾 本月该导出一次备份了',
    )
  })

  it('N13 汇总：2 节课、1 个截止、3 个习惯待打卡，0 的项不写', () => {
    const result = run(Date.parse('2026-12-14T23:30:00Z'), {
      items: [deadlineItem({ date: '2026-12-15' })],
      courseCount: 2,
      habitsPending: ['背单词', '刷题', '跑步'],
    })
    expect(dueByKey(result, 'summary:2026-12-15')?.text).toBe(
      '【小日子】今天：2 节课 · 1 个截止 · 3 个习惯待打卡',
    )
  })

  it('N14 汇总五项顺序固定', () => {
    const items = [
      eventItem({ eventId: 'e1', date: '2026-12-15', title: '日程一' }),
      eventItem({ eventId: 'e2', date: '2026-12-15', title: '日程二', allDay: true, startTime: null, endTime: null }),
      eventItem({ eventId: 'e3', date: '2026-12-15', title: '日程三' }),
      deadlineItem({ eventId: 'd1', date: '2026-12-15', title: '今天截止' }),
      deadlineItem({ eventId: 'd2', date: '2026-12-14', title: '昨天截止' }),
    ]
    const result = run(Date.parse('2026-12-14T23:30:00Z'), {
      items,
      courseCount: 2,
      habitsPending: ['背单词', '刷题', '跑步'],
    })
    expect(dueByKey(result, 'summary:2026-12-15')?.text).toBe(
      '【小日子】今天：2 节课 · 3 个日程 · 1 个截止 · 1 个过期没做 · 3 个习惯待打卡',
    )
  })

  it('N15 只有 3 个日程时不是「今天没有安排」', () => {
    const items = [1, 2, 3].map((n) =>
      eventItem({ eventId: `e${n}`, date: '2026-12-15', title: `日程${n}` }),
    )
    const result = run(Date.parse('2026-12-14T23:30:00Z'), { items })
    expect(dueByKey(result, 'summary:2026-12-15')?.text).toBe(
      '【小日子】今天：3 个日程',
    )
  })

  it('N16 过了零点补发，key 还是原来那天的日期，内容也按原来那天算', () => {
    const result = run(Date.parse('2026-12-15T16:02:00Z'), {
      notify: makeNotify({ summary: { time: '23:55' } }),
      items: [
        deadlineItem({ eventId: 'd15', date: '2026-12-15', title: '昨天截止' }),
        deadlineItem({ eventId: 'd16', date: '2026-12-16', title: '今天截止' }),
        eventItem({ eventId: 'e16', date: '2026-12-16', title: '今天日程' }),
      ],
    })
    const item = dueByKey(result, 'summary:2026-12-15')
    expect(item).toBeDefined()
    expect(item?.text).toBe('【小日子】今天：1 个截止')
    expect(dueByKey(result, 'summary:2026-12-16')).toBeUndefined()
  })

  it('N17 每日汇总关着，12 月 1 日只发节假日更新和备份提醒', () => {
    const result = run(Date.parse('2026-11-30T23:30:00Z'), {
      notify: makeNotify({ summary: { enabled: false } }),
      backupReady: true,
    })
    expect(result.due.map((item) => item.key)).toEqual([
      'holiday-data:2026',
      'backup:2026-12',
    ])
    expect(result.message).toBe(
      '【小日子】📅 明年的放假安排该更新了\n💾 本月该导出一次备份了',
    )
  })
})

describe('docs/07 第 5.6 节 Z1–Z7（按当地时间的提醒）', () => {
  it('Z1 洛杉矶 12-15 07:30 发汇总', () => {
    const result = run(Date.parse('2026-12-15T15:30:00Z'), {
      notify: makeNotify({ tz: 'America/Los_Angeles' }),
    })
    expect(result.due.map((item) => item.key)).toEqual([
      'summary:2026-12-15',
    ])
  })

  it('Z2 洛杉矶 12-14 15:30（北京 07:30）不发', () => {
    const result = run(Date.parse('2026-12-14T23:30:00Z'), {
      notify: makeNotify({ tz: 'America/Los_Angeles' }),
    })
    expect(result.due).toEqual([])
    expect(result.message).toBeNull()
  })

  it('Z3 洛杉矶夏令时 2027-07-15 07:30 发汇总', () => {
    const result = run(Date.parse('2027-07-15T14:30:00Z'), {
      notify: makeNotify({ tz: 'America/Los_Angeles' }),
    })
    expect(result.due.map((item) => item.key)).toEqual([
      'summary:2027-07-15',
    ])
  })

  it('Z4 洛杉矶 08:45；当天 09:00 的日程提前 15 分钟', () => {
    const result = run(Date.parse('2026-12-16T16:45:00Z'), {
      notify: makeNotify({ tz: 'America/Los_Angeles' }),
      items: [
        eventItem({
          date: '2026-12-16',
          title: '早课',
          startTime: '09:00',
          endTime: '10:00',
          remindMinutes: 15,
        }),
      ],
    })
    const item = dueByKey(result, 'event:ev1:2026-12-16@2026-12-16T09:00-15')
    expect(item?.kind).toBe('event')
    expect(item?.text).toBe('【小日子】⏰ 15 分钟后：早课')
  })

  it('Z5 洛杉矶汇总设在 02:30（那天没有 02:30），03:30 发', () => {
    const result = run(Date.parse('2027-03-14T10:30:00Z'), {
      notify: makeNotify({
        tz: 'America/Los_Angeles',
        summary: { time: '02:30' },
      }),
    })
    const item = dueByKey(result, 'summary:2027-03-14')
    expect(item).toBeDefined()
    expect(item?.dueAt).toBe(Date.parse('2027-03-14T10:30:00Z'))
  })

  it('Z6 洛杉矶汇总设在 01:30（那天有两遍）：第一遍发，第二遍不发', () => {
    const notify = makeNotify({
      tz: 'America/Los_Angeles',
      summary: { time: '01:30' },
    })
    const first = run(Date.parse('2027-11-07T08:30:00Z'), { notify })
    expect(dueByKey(first, 'summary:2027-11-07')?.dueAt).toBe(
      Date.parse('2027-11-07T08:30:00Z'),
    )
    const second = run(Date.parse('2027-11-07T09:30:00Z'), { notify })
    expect(second.due).toEqual([])
    expect(second.message).toBeNull()
  })

  it('Z7 发过 12-15 后改成北京时区，到北京 12-16 07:30 只发 12-16', () => {
    const result = run(Date.parse('2026-12-15T23:30:00Z'), {
      notify: makeNotify({ tz: 'Asia/Shanghai' }),
      sentKeys: new Set(['summary:2026-12-15']),
    })
    expect(dueByKey(result, 'summary:2026-12-16')).toBeDefined()
    expect(dueByKey(result, 'summary:2026-12-15')).toBeUndefined()
    expect(result.skipped).not.toContain('summary:2026-12-15')
  })
})

describe('夏令时换钟点那两天的单独提醒（洛杉矶）', () => {
  const TZ = 'America/Los_Angeles'
  const cases = [
    {
      date: '2027-03-14',
      start: '03:05',
      remind: 15,
      due: '2027-03-14T09:50:00Z',
    },
    {
      date: '2027-03-14',
      start: '03:05',
      remind: 60,
      due: '2027-03-14T09:05:00Z',
    },
    {
      date: '2027-11-07',
      start: '02:10',
      remind: 15,
      due: '2027-11-07T09:55:00Z',
    },
    {
      date: '2027-11-07',
      start: '02:10',
      remind: 60,
      due: '2027-11-07T09:10:00Z',
    },
    {
      date: '2027-11-07',
      start: '01:30',
      remind: 15,
      due: '2027-11-07T08:15:00Z',
    },
    {
      date: '2027-03-14',
      start: '09:00',
      remind: 1440,
      due: '2027-03-13T17:00:00Z',
    },
  ]

  function nextSameLocalClock(after: number, hhmm: string): number {
    // 找下一次当地墙上时间又是同一个钟点的时刻（回拨那天会在一小时后再次出现）。
    for (
      let at = after + MINUTE_MS;
      at <= after + 2 * DAY_MS;
      at += MINUTE_MS
    ) {
      if (zonedLocalTime(at, TZ) === hhmm) return at
    }
    throw new Error(`找不到下一次当地 ${hhmm}`)
  }

  for (const testCase of cases) {
    it(`${testCase.date} ${testCase.start} 提前 ${testCase.remind} 分钟：到点发、早一分钟不发、第二遍同样钟点不再发`, () => {
      const notify = makeNotify({ tz: TZ })
      const key = `event:ev1:${testCase.date}@${testCase.date}T${testCase.start}-${testCase.remind}`
      const items = [
        eventItem({
          date: testCase.date,
          title: '换钟点',
          startTime: testCase.start,
          endTime: '10:00',
          remindMinutes: testCase.remind,
        }),
      ]
      const dueAt = Date.parse(testCase.due)

      const onTime = run(dueAt, { notify, items })
      expect(onTime.due.map((item) => item.key)).toEqual([key])
      expect(dueByKey(onTime, key)?.dueAt).toBe(dueAt)

      const early = run(dueAt - MINUTE_MS, { notify, items })
      expect(early.due).toEqual([])

      const repeated = run(dueAt, {
        notify,
        items,
        sentKeys: new Set(onTime.due.map((item) => item.key)),
      })
      expect(repeated.due).toEqual([])

      const sameClock = nextSameLocalClock(
        dueAt,
        zonedLocalTime(dueAt, TZ),
      )
      const secondPass = run(sameClock, {
        notify,
        items,
        sentKeys: new Set(onTime.due.map((item) => item.key)),
      })
      expect(secondPass.due).toEqual([])
    })
  }
})

describe('规则 1：时间一律按北京时间算', () => {
  it('UTC 还是前一天时，按北京日期生成 key 和内容', () => {
    const result = run(Date.parse('2026-12-14T16:30:00Z'), {
      notify: makeNotify({ summary: { time: '00:30' } }),
    })
    expect(dueByKey(result, 'summary:2026-12-15')).toBeDefined()
    expect(dueByKey(result, 'summary:2026-12-14')).toBeUndefined()
  })

  it('北京时间 23:59 还是当天，00:00 才是第二天', () => {
    const before = run(Date.parse('2026-12-14T15:59:00Z'), {
      notify: makeNotify({ summary: { time: '23:59' } }),
    })
    expect(dueByKey(before, 'summary:2026-12-14')).toBeDefined()
    const after = run(Date.parse('2026-12-14T16:00:00Z'), {
      notify: makeNotify({ summary: { time: '00:00' } }),
      sentKeys: new Set(['summary:2026-12-14']),
    })
    expect(dueByKey(after, 'summary:2026-12-15')).toBeDefined()
  })
})

describe('规则 2、3：总开关、补发窗口与去重', () => {
  it('总开关关着时，晚到 11 分钟也不记 skipped', () => {
    const result = run(Date.parse('2026-12-14T23:41:00Z'), {
      notify: makeNotify({ master: false }),
    })
    expect(result).toEqual({ due: [], skipped: [], message: null })
  })

  it('边界：正好晚 10 分钟补发，超过 1 毫秒就 skipped', () => {
    const dueAt = bj('2026-12-15', '07:30')
    const onTime = run(dueAt + 10 * MINUTE_MS)
    expect(dueByKey(onTime, 'summary:2026-12-15')).toBeDefined()
    const late = run(dueAt + 10 * MINUTE_MS + 1)
    expect(dueByKey(late, 'summary:2026-12-15')).toBeUndefined()
    expect(late.skipped).toContain('summary:2026-12-15')
  })

  it('超过 24 小时的不再管：不进 due 也不进 skipped', () => {
    const result = run(bj('2026-12-16', '07:31'), {
      notify: makeNotify({ summary: { time: '07:30' } }),
    })
    expect(result.skipped).not.toContain('summary:2026-12-15')
    expect(dueByKey(result, 'summary:2026-12-16')).toBeDefined()
  })

  it('已经在 sentKeys 里的，补发和 skipped 两边都不放', () => {
    const sentKeys = new Set(['summary:2026-12-15'])
    expect(
      run(Date.parse('2026-12-14T23:34:00Z'), { sentKeys }).due,
    ).toEqual([])
    const late = run(Date.parse('2026-12-14T23:41:00Z'), { sentKeys })
    expect(late.skipped).not.toContain('summary:2026-12-15')
  })

  it('过了零点照样补打卡提醒，key 用原来那天', () => {
    const result = run(Date.parse('2026-12-15T16:02:00Z'), {
      notify: makeNotify({ habit: { time: '23:55' } }),
      habitsPending: ['背单词'],
    })
    expect(dueByKey(result, 'habit:2026-12-15')).toBeDefined()
    expect(dueByKey(result, 'habit:2026-12-16')).toBeUndefined()
  })
})

describe('规则 4：每日汇总', () => {
  it('全是 0：默认文字是「今天没有安排」', () => {
    const result = run(Date.parse('2026-12-14T23:30:00Z'))
    expect(dueByKey(result, 'summary:2026-12-15')?.text).toBe('【小日子】今天没有安排')
  })

  it('全是 0 且自己写过文字：大括号换成「没有安排」', () => {
    const result = run(Date.parse('2026-12-14T23:30:00Z'), {
      notify: makeNotify({
        summary: { text: '今天安排：{今天的安排}，看看' },
      }),
    })
    expect(dueByKey(result, 'summary:2026-12-15')?.text).toBe(
      '【小日子】今天安排：没有安排，看看',
    )
  })

  it('自己写过文字且不为 0：把真内容换进大括号', () => {
    const result = run(Date.parse('2026-12-14T23:30:00Z'), {
      notify: makeNotify({
        summary: { text: '今天有：{今天的安排}！' },
      }),
      courseCount: 2,
      habitsPending: ['背单词'],
    })
    expect(dueByKey(result, 'summary:2026-12-15')?.text).toBe(
      '【小日子】今天有：2 节课 · 1 个习惯待打卡！',
    )
  })

  it('全天的日程也算今天的；昨天开始跨过半夜还没结束的也算今天的；已完成不算', () => {
    const items = [
      eventItem({
        eventId: 'allday',
        date: '2026-12-15',
        title: '全天',
        allDay: true,
        startTime: null,
        endTime: null,
      }),
      eventItem({
        eventId: 'cross',
        date: '2026-12-14',
        title: '跨夜',
        startTime: '23:00',
        endTime: '00:30',
      }),
      eventItem({
        eventId: 'normal-yesterday',
        date: '2026-12-14',
        title: '昨天普通',
        startTime: '22:00',
        endTime: '23:00',
      }),
      eventItem({
        eventId: 'all-day-yesterday',
        date: '2026-12-14',
        title: '昨天全天',
        allDay: true,
        startTime: null,
        endTime: null,
      }),
      eventItem({
        eventId: 'done',
        date: '2026-12-15',
        title: '已完成',
        completed: true,
      }),
    ]
    const result = run(Date.parse('2026-12-14T23:30:00Z'), { items })
    expect(dueByKey(result, 'summary:2026-12-15')?.text).toBe(
      '【小日子】今天：2 个日程',
    )
  })

  it('到 00:00 结束的不算今天的；到 00:01 的才算；不跨半夜的照旧', () => {
    const toMidnight = eventItem({
      eventId: 'to-midnight',
      date: '2026-12-15',
      title: '到零点',
      startTime: '22:00',
      endTime: '00:00',
    })
    const onlyMidnight = run(Date.parse('2026-12-15T23:30:00Z'), {
      items: [toMidnight],
    })
    expect(dueByKey(onlyMidnight, 'summary:2026-12-16')?.text).toBe(
      '【小日子】今天没有安排',
    )

    const items = [
      toMidnight,
      eventItem({
        eventId: 'past-midnight',
        date: '2026-12-15',
        title: '过零点',
        startTime: '22:00',
        endTime: '00:01',
      }),
      eventItem({
        eventId: 'same-day',
        date: '2026-12-15',
        title: '当天结束',
        startTime: '22:00',
        endTime: '23:00',
      }),
      eventItem({
        eventId: 'today',
        date: '2026-12-16',
        title: '今天',
        startTime: '10:00',
        endTime: '11:00',
      }),
    ]
    const result = run(Date.parse('2026-12-15T23:30:00Z'), { items })
    expect(dueByKey(result, 'summary:2026-12-16')?.text).toBe(
      '【小日子】今天：2 个日程',
    )
  })

  it('过期没做只算今天以前最近 30 天，重复的每一次分开算，已完成不算', () => {
    const today = '2026-12-15'
    const recurring = expandCalendar(
      [
        source({
          id: 'rep',
          kind: 'deadline',
          title: '重复截止',
          date: addDays(today, -3),
          startTime: '23:59',
          endTime: null,
          rule: { type: 'rrule', rrule: 'FREQ=DAILY' },
        }),
      ],
      [],
      addDays(today, -3),
      addDays(today, -2),
    )
    const items: CalendarItem[] = [
      ...recurring,
      deadlineItem({
        eventId: 'd30',
        date: addDays(today, -30),
        title: '第 30 天',
      }),
      deadlineItem({
        eventId: 'd31',
        date: addDays(today, -31),
        title: '第 31 天',
      }),
      deadlineItem({
        eventId: 'done',
        date: addDays(today, -1),
        title: '做完了',
        completed: true,
      }),
      deadlineItem({
        eventId: 'today',
        date: today,
        title: '今天截止',
      }),
    ]
    const result = run(bj(today, '07:30'), { items })
    expect(dueByKey(result, 'summary:2026-12-15')?.text).toBe(
      '【小日子】今天：1 个截止 · 3 个过期没做',
    )
  })
})

describe('规则 5：截止日期', () => {
  it('提前 1 天写「明天」，提前 3 天写「3 天后」', () => {
    const oneDay = run(bj('2026-12-15', '20:00'), {
      items: [deadlineItem({ date: '2026-12-16', title: '高数作业' })],
    })
    expect(dueByKey(oneDay, 'deadline:dl1:2026-12-16')?.text).toBe(
      '【小日子】📌 明天截止：高数作业',
    )

    const threeDays = run(bj('2026-12-15', '09:00'), {
      notify: makeNotify({
        deadline: { daysBefore: 3, time: '09:00' },
      }),
      items: [deadlineItem({ date: '2026-12-18', title: '实验报告' })],
    })
    expect(dueByKey(threeDays, 'deadline:dl1:2026-12-18')?.text).toBe(
      '【小日子】📌 3 天后截止：实验报告',
    )
  })

  it('截止时间早一分钟不发、正好发、晚 10 分钟补发、11 分钟 skipped', () => {
    const item = deadlineItem({ date: '2026-12-16', title: '作业' })
    const trigger = bj('2026-12-15', '20:00')
    expect(
      dueByKey(
        run(trigger - MINUTE_MS, { items: [item] }),
        'deadline:dl1:2026-12-16',
      ),
    ).toBeUndefined()
    expect(
      dueByKey(
        run(trigger, { items: [item] }),
        'deadline:dl1:2026-12-16',
      ),
    ).toBeDefined()
    expect(
      dueByKey(
        run(trigger + 10 * MINUTE_MS, { items: [item] }),
        'deadline:dl1:2026-12-16',
      ),
    ).toBeDefined()
    const late = run(trigger + 11 * MINUTE_MS, {
      items: [item],
      sentKeys: new Set(['summary:2026-12-15']),
    })
    expect(
      dueByKey(late, 'deadline:dl1:2026-12-16'),
    ).toBeUndefined()
    expect(late.skipped).toContain('deadline:dl1:2026-12-16')
  })

  it('勾完成的截止不发', () => {
    const result = run(bj('2026-12-15', '20:00'), {
      items: [
        deadlineItem({
          date: '2026-12-16',
          title: '作业',
          completed: true,
        }),
      ],
    })
    expect(dueByKey(result, 'deadline:dl1:2026-12-16')).toBeUndefined()
    expect(result.skipped).not.toContain('deadline:dl1:2026-12-16')
  })

  it('截止字可以自己写，大括号换成真的', () => {
    const result = run(bj('2026-12-15', '20:00'), {
      notify: makeNotify({
        deadline: { text: '记得{几天后}要交：{名字}' },
      }),
      items: [deadlineItem({ date: '2026-12-16', title: '英语作文' })],
    })
    expect(dueByKey(result, 'deadline:dl1:2026-12-16')?.text).toBe(
      '【小日子】记得明天要交：英语作文',
    )
  })
})

describe('规则 6：单独提醒', () => {
  it('15 分钟、1 小时、1 天、0 分钟的文字和时刻', () => {
    const cases: Array<{
      minutes: number
      now: string
      text: string
      dueDate: string
    }> = [
      {
        minutes: 15,
        now: '2026-12-15 09:45',
        text: '【小日子】⏰ 15 分钟后：复习',
        dueDate: '2026-12-15',
      },
      {
        minutes: 60,
        now: '2026-12-15 09:00',
        text: '【小日子】⏰ 1 小时后：复习',
        dueDate: '2026-12-15',
      },
      {
        minutes: 1440,
        now: '2026-12-14 10:00',
        text: '【小日子】⏰ 1 天后：复习',
        dueDate: '2026-12-15',
      },
      {
        minutes: 0,
        now: '2026-12-15 10:00',
        text: '【小日子】⏰ 现在：复习',
        dueDate: '2026-12-15',
      },
    ]
    for (const testCase of cases) {
      const result = run(bj(testCase.now.slice(0, 10), testCase.now.slice(11)), {
        items: [
          eventItem({
            date: testCase.dueDate,
            title: '复习',
            startTime: '10:00',
            endTime: '11:00',
            remindMinutes: testCase.minutes,
          }),
        ],
      })
      const item = dueByKey(result, `event:ev1:${testCase.dueDate}@${testCase.dueDate}T10:00-${testCase.minutes}`)
      expect(item?.text).toBe(testCase.text)
    }
  })

  it('全天前一天 20:00 写「明天」，当天 08:00 写「今天」', () => {
    const previous = run(bj('2026-12-15', '20:00'), {
      items: [
        eventItem({
          date: '2026-12-16',
          title: '比赛',
          allDay: true,
          startTime: null,
          endTime: null,
          remindMinutes: 240,
        }),
      ],
    })
    expect(dueByKey(previous, 'event:ev1:2026-12-16@2026-12-16Tday-240')?.text).toBe(
      '【小日子】⏰ 明天：比赛',
    )
    expect(
      dueByKey(previous, 'event:ev1:2026-12-16@2026-12-16Tday-240')?.dueAt,
    ).toBe(bj('2026-12-15', '20:00'))

    const same = run(bj('2026-12-16', '08:00'), {
      items: [
        eventItem({
          date: '2026-12-16',
          title: '比赛',
          allDay: true,
          startTime: null,
          endTime: null,
          remindMinutes: -480,
        }),
      ],
    })
    expect(dueByKey(same, 'event:ev1:2026-12-16@2026-12-16Tday--480')?.text).toBe(
      '【小日子】⏰ 今天：比赛',
    )
    expect(dueByKey(same, 'event:ev1:2026-12-16@2026-12-16Tday--480')?.dueAt).toBe(
      bj('2026-12-16', '08:00'),
    )
  })

  it('自己写文字：「{多久}后」与单独的「{多久}」都按情况替换，地点为空并去掉多余空格', () => {
    const custom = makeNotify({
      itemReminder: { text: '提醒：{多久}后要做{名字} {地点}' },
    })
    const timed = run(bj('2026-12-15', '09:45'), {
      notify: custom,
      items: [
        eventItem({
          date: '2026-12-15',
          title: '数学',
          startTime: '10:00',
          endTime: '11:00',
          remindMinutes: 15,
        }),
      ],
    })
    expect(dueByKey(timed, 'event:ev1:2026-12-15@2026-12-15T10:00-15')?.text).toBe(
      '【小日子】提醒：15 分钟后要做数学',
    )

    const zero = run(bj('2026-12-15', '10:00'), {
      notify: custom,
      items: [
        eventItem({
          date: '2026-12-15',
          title: '数学',
          startTime: '10:00',
          endTime: '11:00',
          remindMinutes: 0,
        }),
      ],
    })
    expect(dueByKey(zero, 'event:ev1:2026-12-15@2026-12-15T10:00-0')?.text).toBe(
      '【小日子】提醒：现在要做数学',
    )

    const allDayPrev = run(bj('2026-12-15', '20:00'), {
      notify: custom,
      items: [
        eventItem({
          date: '2026-12-16',
          title: '数学',
          allDay: true,
          startTime: null,
          endTime: null,
          remindMinutes: 240,
        }),
      ],
    })
    expect(dueByKey(allDayPrev, 'event:ev1:2026-12-16@2026-12-16Tday-240')?.text).toBe(
      '【小日子】提醒：明天要做数学',
    )

    const allDaySame = run(bj('2026-12-16', '08:00'), {
      notify: custom,
      items: [
        eventItem({
          date: '2026-12-16',
          title: '数学',
          allDay: true,
          startTime: null,
          endTime: null,
          remindMinutes: -480,
        }),
      ],
    })
    expect(dueByKey(allDaySame, 'event:ev1:2026-12-16@2026-12-16Tday--480')?.text).toBe(
      '【小日子】提醒：今天要做数学',
    )

    const standalone = run(bj('2026-12-15', '09:00'), {
      notify: makeNotify({
        itemReminder: { text: '还有{多久}：{名字} {地点}' },
      }),
      items: [
        eventItem({
          date: '2026-12-15',
          title: '数学',
          startTime: '10:00',
          endTime: '11:00',
          remindMinutes: 60,
        }),
      ],
    })
    expect(dueByKey(standalone, 'event:ev1:2026-12-15@2026-12-15T10:00-60')?.text).toBe(
      '【小日子】还有1 小时：数学',
    )
  })

  it('不提醒和勾完成的日程不发', () => {
    const result = run(bj('2026-12-15', '09:45'), {
      items: [
        eventItem({
          eventId: 'none',
          date: '2026-12-15',
          title: '不提醒',
          remindMinutes: null,
        }),
        eventItem({
          eventId: 'done',
          date: '2026-12-15',
          title: '已勾完成',
          remindMinutes: 15,
          completed: true,
        }),
      ],
    })
    expect(dueByKey(result, 'event:none:2026-12-15')).toBeUndefined()
    expect(dueByKey(result, 'event:done:2026-12-15')).toBeUndefined()
  })

  it('提前 1 天跨 24 点、跨月、跨年、2 月 28 日都对', () => {
    const cases = [
      { eventDate: '2026-12-16', start: '00:15', due: '2026-12-15 00:15' },
      { eventDate: '2027-01-01', start: '00:30', due: '2026-12-31 00:30' },
      { eventDate: '2027-03-01', start: '09:00', due: '2027-02-28 09:00' },
      { eventDate: '2028-03-01', start: '09:00', due: '2028-02-29 09:00' },
    ]
    for (const testCase of cases) {
      const result = run(
        bj(testCase.due.slice(0, 10), testCase.due.slice(11)),
        {
          items: [
            eventItem({
              date: testCase.eventDate,
              title: '跨日',
              startTime: testCase.start,
              endTime: '10:00',
              remindMinutes: 1440,
            }),
          ],
        },
      )
      expect(
        dueByKey(result, `event:ev1:${testCase.eventDate}@${testCase.eventDate}T${testCase.start}-1440`),
      ).toBeDefined()
    }
  })

  it('全天提前 1 天跨月、2 月 28 日也对', () => {
    const result = run(bj('2027-02-28', '20:00'), {
      items: [
        eventItem({
          date: '2027-03-01',
          title: '开学',
          allDay: true,
          startTime: null,
          endTime: null,
          remindMinutes: 240,
        }),
      ],
    })
    expect(dueByKey(result, 'event:ev1:2027-03-01@2027-03-01Tday-240')?.text).toBe(
      '【小日子】⏰ 明天：开学',
    )
  })
})

describe('规则 7、8、9：更新放假安排、备份、同一时间合成一条', () => {
  it('更新放假安排：每年 12 月 1 日按汇总时间发，可关掉', () => {
    const customTime = makeNotify({
      summary: { time: '18:00' },
    })
    const result = run(bj('2026-12-01', '18:00'), {
      notify: customTime,
    })
    const item = dueByKey(result, 'holiday-data:2026')
    expect(item?.kind).toBe('holiday')
    expect(item?.text).toBe('【小日子】📅 明年的放假安排该更新了')

    const otherDay = run(bj('2026-12-02', '18:00'), {
      notify: customTime,
    })
    expect(dueByKey(otherDay, 'holiday-data:2026')).toBeUndefined()

    const off = run(bj('2026-12-01', '07:30'), {
      notify: makeNotify({ holiday: { enabled: false } }),
    })
    expect(dueByKey(off, 'holiday-data:2026')).toBeUndefined()
  })

  it('备份：每月 1 日按汇总时间发，backupReady 默认 false 时不发', () => {
    const notReady = run(bj('2026-12-01', '07:30'))
    expect(dueByKey(notReady, 'backup:2026-12')).toBeUndefined()
    expect(notReady.skipped).not.toContain('backup:2026-12')

    const ready = run(bj('2026-12-01', '07:30'), { backupReady: true })
    const item = dueByKey(ready, 'backup:2026-12')
    expect(item?.kind).toBe('backup')
    expect(item?.text).toBe('【小日子】💾 本月该导出一次备份了')

    const off = run(bj('2026-12-01', '07:30'), {
      notify: makeNotify({ backup: { enabled: false } }),
      backupReady: true,
    })
    expect(dueByKey(off, 'backup:2026-12')).toBeUndefined()

    const otherDay = run(bj('2026-12-02', '07:30'), { backupReady: true })
    expect(dueByKey(otherDay, 'backup:2026-12')).toBeUndefined()
  })

  it('过了零点补发 12 月 1 日的更新放假安排和备份提醒', () => {
    const result = run(bj('2026-12-02', '00:02'), {
      notify: makeNotify({ summary: { time: '23:55' } }),
      backupReady: true,
    })
    expect(dueByKey(result, 'holiday-data:2026')).toBeDefined()
    expect(dueByKey(result, 'backup:2026-12')).toBeDefined()
  })

  it('同一分钟六条按固定顺序合成一条', () => {
    const notify = makeNotify({
      summary: { time: '07:30' },
      deadline: { time: '07:30', daysBefore: 1 },
      habit: { time: '07:30' },
    })
    const items = [
      eventItem({
        eventId: 'ev',
        date: '2026-12-01',
        title: '日程任务',
        startTime: '07:45',
        endTime: '08:45',
        remindMinutes: 15,
      }),
      deadlineItem({
        eventId: 'dl',
        date: '2026-12-02',
        title: '截止任务',
      }),
    ]
    const result = run(bj('2026-12-01', '07:30'), {
      notify,
      items,
      courseCount: 1,
      habitsPending: ['习惯甲'],
      backupReady: true,
    })
    expect(result.due.map((item) => item.key)).toEqual([
      'summary:2026-12-01',
      'event:ev:2026-12-01@2026-12-01T07:45-15',
      'deadline:dl:2026-12-02',
      'habit:2026-12-01',
      'holiday-data:2026',
      'backup:2026-12',
    ])
    expect(result.due.map((item) => item.kind)).toEqual([
      'summary',
      'event',
      'deadline',
      'habit',
      'holiday',
      'backup',
    ])
    expect(result.message).toBe(
      '【小日子】今天：1 节课 · 1 个日程 · 1 个习惯待打卡\n' +
        '⏰ 15 分钟后：日程任务\n' +
        '📌 明天截止：截止任务\n' +
        '🌙 还有 1 个习惯未打卡：习惯甲\n' +
        '📅 明年的放假安排该更新了\n' +
        '💾 本月该导出一次备份了',
    )
  })
})

describe('规则 10：打卡', () => {
  it('到了设的时间发，没打的为空不发', () => {
    const due = run(bj('2026-12-15', '21:00'), {
      habitsPending: ['背单词', '刷题'],
    })
    expect(dueByKey(due, 'habit:2026-12-15')?.text).toBe(
      '【小日子】🌙 还有 2 个习惯未打卡：背单词、刷题',
    )
    const empty = run(bj('2026-12-15', '21:00'), { habitsPending: [] })
    expect(empty.due).toEqual([])
    expect(empty.skipped).not.toContain('habit:2026-12-15')
  })

  it('打卡字可以自己写，大括号换成真的', () => {
    const result = run(bj('2026-12-15', '21:00'), {
      notify: makeNotify({
        habit: { text: '还差{几个}个：{习惯}' },
      }),
      habitsPending: ['背单词', '刷题'],
    })
    expect(dueByKey(result, 'habit:2026-12-15')?.text).toBe(
      '【小日子】还差2个：背单词、刷题',
    )
  })
})

describe('规则 11：节日祝福、系统警告这次不做', () => {
  it('打开这两项也不会多出提醒；特殊日子没有记录也不发', () => {
    const notify = makeNotify({
      summary: { enabled: false },
      deadline: { enabled: false },
      itemReminder: { enabled: false },
      habit: { enabled: false },
      backup: { enabled: false },
      holiday: { enabled: false },
      period: { enabled: true },
      system: { enabled: true },
      wish: { enabled: true, kinds: ['traditional', 'modern'] },
    })
    const result = run(bj('2026-12-15', '12:00'), { notify })
    expect(result).toEqual({ due: [], skipped: [], message: null })
  })
})

describe('特殊日子提醒（docs/07 P8 与 1d-06）', () => {
  const cycles = [
    { startDate: '2026-11-01', endDate: '2026-11-05' },
    { startDate: '2026-11-29', endDate: '2026-12-03' },
  ]
  const quiet = (
    period: Partial<Notify['period']> = {},
    tz?: Notify['tz'],
  ): Notify =>
    makeNotify({
      summary: { enabled: false },
      deadline: { enabled: false },
      itemReminder: { enabled: false },
      habit: { enabled: false },
      backup: { enabled: false },
      holiday: { enabled: false },
      wish: { enabled: false },
      period: { enabled: true, daysBefore: 2, ...period },
      ...(tz === undefined ? {} : { tz }),
    })

  it('P8 预测下次 2026-12-27，提前 2 天，2026-12-25 07:30 北京时间发送', () => {
    const result = run(bj('2026-12-25', '07:30'), {
      notify: quiet(),
      periodCycles: cycles,
    })
    const item = dueByKey(result, 'period:2026-12-27')
    expect(item?.kind).toBe('period')
    expect(item?.text).toBe('【小日子】🌸 特殊日子预计 2 天后到来')
    expect(result.message).toBe('【小日子】🌸 特殊日子预计 2 天后到来')
    expect(findBannedWord(result.message ?? '')).toBeNull()
    expect(result.message).not.toContain('月经')
    expect(result.message).not.toContain('排卵')
    expect(result.message).not.toContain('易孕')
    expect(result.message).not.toContain('2026-12-27')
  })

  it('提前天数 1、2、3、5、7 都按各自的天数发', () => {
    for (const days of [1, 2, 3, 5, 7] as const) {
      const date = addDays('2026-12-27', -days)
      const result = run(bj(date, '07:30'), {
        notify: quiet({ daysBefore: days }),
        periodCycles: cycles,
      })
      expect(dueByKey(result, 'period:2026-12-27')?.text, `N=${days}`).toBe(
        `【小日子】🌸 特殊日子预计 ${days} 天后到来`,
      )
    }
  })

  it('预测用 predictPeriod，带上用户填的多久来一次和一次来几天', () => {
    const result = run(bj('2026-12-29', '07:30'), {
      notify: quiet({ daysBefore: 2 }),
      periodCycles: [{ startDate: '2026-12-01', endDate: '2026-12-05' }],
      periodPreferences: { cycleDays: 30, periodDays: 6 },
    })
    expect(dueByKey(result, 'period:2026-12-31')?.text).toBe(
      '【小日子】🌸 特殊日子预计 2 天后到来',
    )
    // 不带用户填的天数时按默认 28 天，预计日子 2026-12-29 已经过了，不发。
    const withoutFilled = run(bj('2026-12-29', '07:30'), {
      notify: quiet({ daysBefore: 2 }),
      periodCycles: [{ startDate: '2026-12-01', endDate: '2026-12-05' }],
    })
    expect(
      withoutFilled.due.some((due) => due.key.startsWith('period:')),
    ).toBe(false)
  })

  it('和每日汇总同一个时间合成一条；汇总关着也照样发', () => {
    const summaryOn = run(bj('2026-12-25', '07:30'), {
      notify: makeNotify({ period: { daysBefore: 2 } }),
      periodCycles: cycles,
    })
    expect(summaryOn.due.map((item) => item.key)).toEqual([
      'summary:2026-12-25',
      'period:2026-12-27',
    ])
    expect(summaryOn.message).toBe(
      '【小日子】今天没有安排\n🌸 特殊日子预计 2 天后到来',
    )

    const summaryOff = run(bj('2026-12-25', '07:30'), {
      notify: quiet(),
      periodCycles: cycles,
    })
    expect(summaryOff.due.map((item) => item.key)).toEqual([
      'period:2026-12-27',
    ])
    expect(summaryOff.message).toBe(
      '【小日子】🌸 特殊日子预计 2 天后到来',
    )
  })

  it('漏发 10 分钟内补发，正好 10 分钟也补，超过不发；过了零点也补', () => {
    const exactlyTen = run(bj('2026-12-25', '07:40'), {
      notify: quiet(),
      periodCycles: cycles,
    })
    expect(dueByKey(exactlyTen, 'period:2026-12-27')).toBeDefined()

    const tooLate = run(bj('2026-12-25', '07:41'), {
      notify: quiet(),
      periodCycles: cycles,
    })
    expect(dueByKey(tooLate, 'period:2026-12-27')).toBeUndefined()
    expect(tooLate.skipped).toContain('period:2026-12-27')

    const midnight = run(bj('2026-12-26', '00:03'), {
      notify: makeNotify({
        summary: { enabled: true, time: '23:55' },
        deadline: { enabled: false },
        itemReminder: { enabled: false },
        habit: { enabled: false },
        backup: { enabled: false },
        holiday: { enabled: false },
        wish: { enabled: false },
        period: { enabled: true, daysBefore: 2 },
      }),
      periodCycles: cycles,
    })
    expect(midnight.due.map((item) => item.key)).toEqual([
      'summary:2026-12-25',
      'period:2026-12-27',
    ])
  })

  it('不发：用花期关着、特殊日子关着、总开关关着、一次没记、已经来了还没走、超过 60 天、预计日子已过', () => {
    const baseNow = bj('2026-12-25', '07:30')
    const cases: Array<{
      name: string
      now?: number
      notify?: Notify
      periodEnabled?: boolean
      periodCycles?: Array<{
        startDate: string
        endDate: string | null
      }>
    }> = [
      {
        name: '用花期关着',
        periodEnabled: false,
      },
      {
        name: '特殊日子关着',
        notify: quiet({ enabled: false }),
      },
      {
        name: '总开关关着',
        notify: makeNotify({ master: false, period: { daysBefore: 2 } }),
      },
      {
        name: '一次都没记过',
        periodCycles: [],
      },
      {
        name: '已经来了还没走',
        periodCycles: [
          { startDate: '2026-11-01', endDate: '2026-11-05' },
          { startDate: '2026-11-29', endDate: null },
        ],
      },
      {
        name: '超过 60 天',
        periodCycles: [
          { startDate: '2026-10-01', endDate: '2026-10-05' },
        ],
      },
      {
        name: '预计日子已经过了',
        periodCycles: [
          { startDate: '2026-11-01', endDate: '2026-11-05' },
        ],
      },
    ]
    for (const item of cases) {
      const result = run(item.now ?? baseNow, {
        notify: item.notify ?? quiet(),
        periodEnabled: item.periodEnabled,
        ...(item.periodCycles === undefined
          ? { periodCycles: cycles }
          : { periodCycles: item.periodCycles }),
      })
      expect(
        result.due.some((due) => due.key.startsWith('period:')),
        item.name,
      ).toBe(false)
    }
  })

  it('同一个预计日子只发一次；改了记录预计日子变了，新的日子没发过就发，但离上一条不到 3 天不发', () => {
    const sameSent = run(bj('2026-12-25', '07:30'), {
      notify: quiet(),
      periodCycles: cycles,
      sentKeys: ['period:2026-12-27'],
    })
    expect(sameSent.due).toEqual([])

    const changedCycles = [
      { startDate: '2026-11-04', endDate: '2026-11-08' },
      { startDate: '2026-12-02', endDate: '2026-12-06' },
    ]
    const changedNow = bj('2026-12-28', '07:30')
    const withinThreeDays = run(changedNow, {
      notify: quiet(),
      periodCycles: changedCycles,
      sentKeys: [
        { key: 'period:2026-12-27', createdAt: bj('2026-12-26', '07:30') },
      ],
    })
    expect(
      withinThreeDays.due.some((due) => due.key === 'period:2026-12-30'),
    ).toBe(false)

    const exactlyThreeDays = run(changedNow, {
      notify: quiet(),
      periodCycles: changedCycles,
      sentKeys: [
        { key: 'period:2026-12-27', createdAt: bj('2026-12-25', '07:30') },
      ],
    })
    expect(
      exactlyThreeDays.due.map((due) => due.key),
    ).toEqual(['period:2026-12-30'])
    expect(
      dueByKey(exactlyThreeDays, 'period:2026-12-30')?.text,
    ).toBe('【小日子】🌸 特殊日子预计 2 天后到来')
  })

  it('跨年、闰日、两个时区都按当地日期算', () => {
    const crossYear = run(bj('2026-12-31', '07:30'), {
      notify: quiet({ daysBefore: 1 }),
      periodCycles: [
        { startDate: '2026-11-06', endDate: '2026-11-10' },
        { startDate: '2026-12-04', endDate: '2026-12-08' },
      ],
    })
    expect(dueByKey(crossYear, 'period:2027-01-01')?.text).toBe(
      '【小日子】🌸 特殊日子预计 1 天后到来',
    )

    const leapDay = run(bj('2028-02-27', '07:30'), {
      notify: quiet({ daysBefore: 2 }),
      periodCycles: [
        { startDate: '2028-01-04', endDate: '2028-01-08' },
        { startDate: '2028-02-01', endDate: '2028-02-05' },
      ],
    })
    expect(dueByKey(leapDay, 'period:2028-02-29')?.text).toBe(
      '【小日子】🌸 特殊日子预计 2 天后到来',
    )

    const shanghaiDue = Date.parse('2026-12-24T23:30:00Z')
    const losAngelesDue = Date.parse('2026-12-25T15:30:00Z')
    const shanghai = run(shanghaiDue, {
      notify: quiet({}, 'Asia/Shanghai'),
      periodCycles: cycles,
    })
    const laAtShanghaiTime = run(shanghaiDue, {
      notify: quiet({}, 'America/Los_Angeles'),
      periodCycles: cycles,
    })
    expect(dueByKey(shanghai, 'period:2026-12-27')).toBeDefined()
    expect(
      laAtShanghaiTime.due.some((due) => due.key.startsWith('period:')),
    ).toBe(false)
    const la = run(losAngelesDue, {
      notify: quiet({}, 'America/Los_Angeles'),
      periodCycles: cycles,
    })
    expect(dueByKey(la, 'period:2026-12-27')).toBeDefined()
    const shanghaiAtLaTime = run(losAngelesDue, {
      notify: quiet({}, 'Asia/Shanghai'),
      periodCycles: cycles,
    })
    expect(
      shanghaiAtLaTime.due.some((due) => due.key.startsWith('period:')),
    ).toBe(false)
  })

  it('自己写的文字会替换天数；带拦词换成默认那句', () => {
    const custom = run(bj('2026-12-25', '07:30'), {
      notify: quiet({ text: '🌸 {几天}后记得准备' }),
      periodCycles: cycles,
    })
    expect(dueByKey(custom, 'period:2026-12-27')?.text).toBe(
      '【小日子】🌸 2 天后记得准备',
    )

    const noPrefix = run(bj('2026-12-25', '07:30'), {
      notify: quiet({ text: '🌸 还有{几天}', full: true }),
      periodCycles: cycles,
    })
    expect(dueByKey(noPrefix, 'period:2026-12-27')?.text).toBe(
      '🌸 还有2 天',
    )

    for (const word of NOTIFY_BANNED_WORDS) {
      const banned = run(bj('2026-12-25', '07:30'), {
        notify: quiet({ text: `【小日子】${word} {几天}` }),
        periodCycles: cycles,
      })
      const text = dueByKey(banned, 'period:2026-12-27')?.text ?? ''
      expect(text).toBe('【小日子】🌸 特殊日子预计 2 天后到来')
      expect(findBannedWord(text), word).toBeNull()
      expect(findBannedWord(banned.message ?? ''), word).toBeNull()
    }
  })
})

describe('规则 12：拦词', () => {
  it('名字和习惯带了拦词：整条换成不带名字的说法，不能漏发也不能发出去', () => {
    for (const word of NOTIFY_BANNED_WORDS) {
      const deadline = run(bj('2026-12-15', '20:00'), {
        items: [
          deadlineItem({
            date: '2026-12-16',
            title: `高数${word}作业`,
          }),
        ],
      })
      const deadlineDue = dueByKey(deadline, 'deadline:dl1:2026-12-16')
      expect(deadlineDue?.text).toBe('【小日子】📌 明天有一个截止')
      expect(findBannedWord(deadlineDue?.text ?? '')).toBeNull()
      expect(findBannedWord(deadline.message ?? '')).toBeNull()

      const reminder = run(bj('2026-12-15', '09:45'), {
        items: [
          eventItem({
            date: '2026-12-15',
            title: `英语${word}`,
            startTime: '10:00',
            endTime: '11:00',
            remindMinutes: 15,
          }),
        ],
      })
      const reminderDue = dueByKey(reminder, 'event:ev1:2026-12-15@2026-12-15T10:00-15')
      expect(reminderDue?.text).toBe('【小日子】⏰ 15 分钟后有一个日程')
      expect(findBannedWord(reminderDue?.text ?? '')).toBeNull()
      expect(findBannedWord(reminder.message ?? '')).toBeNull()

      const habit = run(bj('2026-12-15', '21:00'), {
        habitsPending: ['背单词', `刷题${word}`],
      })
      const habitDue = dueByKey(habit, 'habit:2026-12-15')
      expect(habitDue?.text).toBe('【小日子】🌙 还有 2 个习惯未打卡')
      expect(findBannedWord(habitDue?.text ?? '')).toBeNull()
      expect(findBannedWord(habit.message ?? '')).toBeNull()
    }
  })

  it('自己写的文字里带了拦词也换成不带名字的说法', () => {
    const summary = run(bj('2026-12-15', '07:30'), {
      notify: makeNotify({
        summary: { text: '今天有{今天的安排}月经' },
      }),
    })
    expect(dueByKey(summary, 'summary:2026-12-15')?.text).toBe(
      '【小日子】今天没有安排',
    )
    expect(findBannedWord(summary.message ?? '')).toBeNull()

    const reminder = run(bj('2026-12-15', '09:45'), {
      notify: makeNotify({
        itemReminder: { text: '姨妈提醒：{名字} {地点}' },
      }),
      items: [
        eventItem({
          date: '2026-12-15',
          title: '数学',
          startTime: '10:00',
          endTime: '11:00',
          remindMinutes: 15,
        }),
      ],
    })
    expect(dueByKey(reminder, 'event:ev1:2026-12-15@2026-12-15T10:00-15')?.text).toBe(
      '【小日子】⏰ 15 分钟后有一个日程',
    )
  })
})

describe('规则 13、14：坏数据不抛错、长标题不截断', () => {
  it('坏设置、坏日程只影响它自己，其他提醒照常', () => {
    const rawNotify = makeNotify({
      summary: { time: '不是时间' },
      deadline: { daysBefore: 0 },
      habit: { text: 123 as unknown as string },
    })
    const badItems = [
      null,
      { eventId: 1 },
      eventItem({ date: '2026-02-30', title: '坏日期' }),
      eventItem({
        eventId: 'bad-remind',
        date: '2026-12-15',
        title: '坏提醒',
        remindMinutes: Number.NaN,
      }),
      eventItem({
        eventId: 'bad-allday',
        date: '2026-12-15',
        title: '坏全天',
        allDay: true,
        startTime: null,
        endTime: null,
        remindMinutes: 99999,
      }),
    ] as unknown as CalendarItem[]
    const result = run(bj('2026-12-15', '21:00'), {
      notify: rawNotify,
      items: badItems,
      habitsPending: ['背单词'],
    })
    expect(dueByKey(result, 'habit:2026-12-15')?.text).toBe(
      '【小日子】🌙 还有 1 个习惯未打卡：背单词',
    )
  })

  it('坏的一条日程旁边，好的截止照常发', () => {
    const badItems = [
      null,
      { eventId: 'x', date: 'bad', kind: 'deadline' },
      eventItem({
        eventId: 'bad',
        date: '2026-12-15',
        title: 123 as unknown as string,
        remindMinutes: 15,
      }),
    ] as unknown as CalendarItem[]
    const result = run(bj('2026-12-15', '20:00'), {
      items: [
        ...badItems,
        deadlineItem({ eventId: 'good', date: '2026-12-16', title: '好截止' }),
      ],
    })
    expect(dueByKey(result, 'deadline:good:2026-12-16')?.text).toBe(
      '【小日子】📌 明天截止：好截止',
    )
  })

  it('提醒设置整个缺失也不抛错', () => {
    const result = run(bj('2026-12-15', '07:30'), {
      notify: {} as unknown as Notify,
    })
    expect(result).toEqual({ due: [], skipped: [], message: null })
  })

  it('长标题不在提醒里截断', () => {
    const longTitle = '长'.repeat(100)
    const deadline = run(bj('2026-12-15', '20:00'), {
      items: [deadlineItem({ date: '2026-12-16', title: longTitle })],
    })
    expect(dueByKey(deadline, 'deadline:dl1:2026-12-16')?.text).toBe(
      `【小日子】📌 明天截止：${longTitle}`,
    )
    const reminder = run(bj('2026-12-15', '09:45'), {
      items: [
        eventItem({
          date: '2026-12-15',
          title: longTitle,
          startTime: '10:00',
          endTime: '11:00',
          remindMinutes: 15,
        }),
      ],
    })
    expect(dueByKey(reminder, 'event:ev1:2026-12-15@2026-12-15T10:00-15')?.text).toBe(
      `【小日子】⏰ 15 分钟后：${longTitle}`,
    )
  })
})

describe('单次改动：按改过以后的来，key 用原来那天', () => {
  it('重复日程：挪日期、改时间、取消、勾完成', () => {
    const base = source({
      id: 'r1',
      title: '重复日程',
      date: '2026-12-15',
      startTime: '10:00',
      endTime: '11:00',
      remindMinutes: 15,
      rule: {
        type: 'rrule',
        rrule: 'FREQ=DAILY;UNTIL=20261220',
      },
    })
    const overrides: CalendarOverrideSource[] = [
      {
        eventId: 'r1',
        occurrenceDate: '2026-12-16',
        action: 'modify',
        patch: { date: '2026-12-23' },
      },
      {
        eventId: 'r1',
        occurrenceDate: '2026-12-18',
        action: 'modify',
        patch: { startTime: '15:00', endTime: '16:00' },
      },
      {
        eventId: 'r1',
        occurrenceDate: '2026-12-19',
        action: 'cancel',
        patch: {},
      },
      {
        eventId: 'r1',
        occurrenceDate: '2026-12-20',
        action: 'modify',
        patch: {},
        completedAt: '2026-12-20T01:00:00Z',
      },
    ]
    const items = expandCalendar(
      [base],
      overrides,
      '2026-12-15',
      '2026-12-23',
    )

    const moved = run(bj('2026-12-23', '09:45'), { items })
    const movedItem = dueByKey(moved, 'event:r1:2026-12-16@2026-12-23T10:00-15')
    expect(movedItem).toBeDefined()
    expect(movedItem?.dueAt).toBe(bj('2026-12-23', '09:45'))
    expect(movedItem?.text).toBe('【小日子】⏰ 15 分钟后：重复日程')

    const timeChanged = run(bj('2026-12-18', '14:45'), { items })
    const changedItem = dueByKey(timeChanged, 'event:r1:2026-12-18@2026-12-18T15:00-15')
    expect(changedItem).toBeDefined()
    expect(changedItem?.dueAt).toBe(bj('2026-12-18', '14:45'))

    const canceled = run(bj('2026-12-19', '09:45'), { items })
    expect(dueByKey(canceled, 'event:r1:2026-12-19@2026-12-19T10:00-15')).toBeUndefined()
    expect(canceled.skipped).not.toContain('event:r1:2026-12-19@2026-12-19T10:00-15')

    const completed = run(bj('2026-12-20', '09:45'), { items })
    expect(dueByKey(completed, 'event:r1:2026-12-20@2026-12-20T10:00-15')).toBeUndefined()
    expect(completed.skipped).not.toContain('event:r1:2026-12-20@2026-12-20T10:00-15')
  })

  it('重复截止：挪日期后按新日期提醒，key 用原来那天；取消、勾完成不发', () => {
    const base = source({
      id: 'd1',
      kind: 'deadline',
      title: '重复截止',
      date: '2026-12-15',
      startTime: '23:59',
      endTime: null,
      remindMinutes: null,
      rule: { type: 'rrule', rrule: 'FREQ=WEEKLY;BYDAY=TU' },
    })
    const overrides: CalendarOverrideSource[] = [
      {
        eventId: 'd1',
        occurrenceDate: '2026-12-22',
        action: 'modify',
        patch: { date: '2026-12-29', title: '改过的截止' },
      },
      {
        eventId: 'd1',
        occurrenceDate: '2026-12-29',
        action: 'cancel',
        patch: {},
      },
    ]
    const items = expandCalendar(
      [base],
      overrides,
      '2026-12-15',
      '2026-12-29',
    )
    const moved = run(bj('2026-12-28', '20:00'), {
      items,
      notify: makeNotify({ summary: { enabled: false } }),
    })
    const item = dueByKey(moved, 'deadline:d1:2026-12-22@2026-12-29')
    expect(item).toBeDefined()
    expect(item?.text).toBe('【小日子】📌 明天截止：改过的截止')

    const canceled = run(bj('2026-12-28', '20:00'), {
      items,
      notify: makeNotify({ summary: { enabled: false } }),
      sentKeys: new Set(['deadline:d1:2026-12-22@2026-12-29']),
    })
    expect(canceled.due).toEqual([])
    expect(canceled.skipped).not.toContain('deadline:d1:2026-12-22@2026-12-29')

    const completedItems = expandCalendar(
      [base],
      [
        {
          eventId: 'd1',
          occurrenceDate: '2026-12-15',
          action: 'modify',
          patch: {},
          completedAt: '2026-12-14T00:00:00Z',
        },
      ],
      '2026-12-15',
      '2026-12-15',
    )
    const completed = run(bj('2026-12-14', '20:00'), {
      items: completedItems,
      notify: makeNotify({ summary: { enabled: false } }),
    })
    expect(dueByKey(completed, 'deadline:d1:2026-12-15')).toBeUndefined()
  })
})

describe('reminderDateRange：展开范围够用，少一天会漏', () => {
  it('最早覆盖补发前一天汇总需要的 30 天过期记录；少最早一天会漏', () => {
    const now = bj('2026-12-16', '00:02')
    const notify = makeNotify({ summary: { time: '23:55' } })
    const range: ReminderDateRange = reminderDateRange(now, notify)
    expect(range.from).toBe('2026-11-15')
    expect(range.to >= '2026-12-16').toBe(true)

    const overdue = source({
      id: 'old',
      kind: 'deadline',
      title: '老截止',
      date: '2026-11-15',
      startTime: '23:59',
      endTime: null,
      remindMinutes: null,
    })
    const fullItems = expandCalendar([overdue], [], range.from, range.to)
    const full = run(now, { notify, items: fullItems })
    expect(dueByKey(full, 'summary:2026-12-15')?.text).toBe(
      '【小日子】今天：1 个过期没做',
    )

    const missingFirst = expandCalendar(
      [overdue],
      [],
      addDays(range.from, 1),
      range.to,
    )
    const missing = run(now, { notify, items: missingFirst })
    expect(dueByKey(missing, 'summary:2026-12-15')?.text).toBe(
      '【小日子】今天没有安排',
    )
    expect(fullItems.length).toBeGreaterThan(missingFirst.length)
  })

  it('最晚覆盖提前 1 天的日程提醒与提前 N 天的截止提醒；少最后一天会漏', () => {
    const nowEvent = bj('2026-12-15', '10:00')
    const eventNotify = makeNotify({
      summary: { enabled: false },
      deadline: { enabled: false },
      habit: { enabled: false },
    })
    const eventRange = reminderDateRange(nowEvent, eventNotify)
    expect(eventRange.to).toBe('2026-12-16')
    const eventSource = source({
      id: 'future',
      title: '明天的日程',
      date: '2026-12-16',
      startTime: '10:00',
      endTime: '11:00',
      remindMinutes: 1440,
    })
    const eventItems = expandCalendar(
      [eventSource],
      [],
      eventRange.from,
      eventRange.to,
    )
    expect(
      dueByKey(
        run(nowEvent, { notify: eventNotify, items: eventItems }),
        'event:future:2026-12-16@2026-12-16T10:00-1440',
      ),
    ).toBeDefined()
    const eventMissing = expandCalendar(
      [eventSource],
      [],
      eventRange.from,
      addDays(eventRange.to, -1),
    )
    expect(
      dueByKey(
        run(nowEvent, { notify: eventNotify, items: eventMissing }),
        'event:future:2026-12-16@2026-12-16T10:00-1440',
      ),
    ).toBeUndefined()

    const nowDeadline = bj('2026-12-15', '20:00')
    const deadlineNotify = makeNotify({
      summary: { enabled: false },
      itemReminder: { enabled: false },
      habit: { enabled: false },
      deadline: { daysBefore: 7, time: '20:00' },
    })
    const deadlineRange = reminderDateRange(nowDeadline, deadlineNotify)
    expect(deadlineRange.to).toBe('2026-12-22')
    const deadlineSource = source({
      id: 'dl',
      kind: 'deadline',
      title: '七天后的截止',
      date: '2026-12-22',
      startTime: '23:59',
      endTime: null,
      remindMinutes: null,
    })
    const deadlineItems = expandCalendar(
      [deadlineSource],
      [],
      deadlineRange.from,
      deadlineRange.to,
    )
    expect(
      dueByKey(
        run(nowDeadline, {
          notify: deadlineNotify,
          items: deadlineItems,
        }),
        'deadline:dl:2026-12-22',
      ),
    ).toBeDefined()
    const deadlineMissing = expandCalendar(
      [deadlineSource],
      [],
      deadlineRange.from,
      addDays(deadlineRange.to, -1),
    )
    expect(
      dueByKey(
        run(nowDeadline, {
          notify: deadlineNotify,
          items: deadlineMissing,
        }),
        'deadline:dl:2026-12-22',
      ),
    ).toBeUndefined()
  })

  it('汇总关着时不需要往前 30 天，但补发跨零点的日程仍要昨天；少一天会漏', () => {
    const now = bj('2026-12-16', '00:02')
    const notify = makeNotify({
      summary: { enabled: false },
      deadline: { enabled: false },
      habit: { enabled: false },
    })
    const range = reminderDateRange(now, notify)
    expect(range.from).toBe('2026-12-15')
    const eventSource = source({
      id: 'late',
      title: '深夜日程',
      date: '2026-12-15',
      startTime: '23:55',
      endTime: '23:59',
      remindMinutes: 0,
    })
    const items = expandCalendar(
      [eventSource],
      [],
      range.from,
      range.to,
    )
    expect(
      dueByKey(
        run(now, { notify, items }),
        'event:late:2026-12-15@2026-12-15T23:55-0',
      ),
    ).toBeDefined()
    const missing = expandCalendar(
      [eventSource],
      [],
      addDays(range.from, 1),
      range.to,
    )
    expect(
      dueByKey(
        run(now, { notify, items: missing }),
        'event:late:2026-12-15@2026-12-15T23:55-0',
      ),
    ).toBeUndefined()
  })
})

// ---------- 固定种子的随机对照 ----------

interface ExpectedReminder {
  key: string
  kind: ReminderKind
  dueAt: number
  text: string
}

function mulberry32(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let value = state
    value = Math.imul(value ^ (value >>> 15), value | 1)
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61)
    return ((value ^ (value >>> 14)) >>> 0) / 4_294_967_296
  }
}

function randomInt(rng: () => number, min: number, max: number): number {
  return min + Math.floor(rng() * (max - min + 1))
}

function pick<T>(rng: () => number, values: readonly T[]): T {
  return values[Math.floor(rng() * values.length)]
}

function durationText(minutes: number): string {
  if (minutes % 1440 === 0) return `${minutes / 1440} 天`
  if (minutes % 60 === 0) return `${minutes / 60} 小时`
  return `${minutes} 分钟`
}

function expectedSummaryText(
  date: string,
  items: readonly CalendarItem[],
  courseCount: number,
  habitsPending: readonly string[],
): string {
  const target = dayIndex(date)
  let events = 0
  let deadlinesToday = 0
  let overdue = 0
  for (const item of items) {
    if (item.completed) continue
    const diff = target - dayIndex(item.date)
    if (item.kind === 'event') {
      if (diff === 0) {
        events += 1
      } else if (diff === 1 && !item.allDay) {
        const start = timeMinutes(item.startTime)
        const end = timeMinutes(item.endTime)
        // 结束 00:00 到零点就结束了，不算跨到第二天。
        if (start !== null && end !== null && end > 0 && end < start) {
          events += 1
        }
      }
    } else if (item.kind === 'deadline') {
      if (diff === 0) {
        deadlinesToday += 1
      } else if (diff >= 1 && diff <= 30) {
        overdue += 1
      }
    }
  }
  const parts: string[] = []
  if (courseCount > 0) parts.push(`${courseCount} 节课`)
  if (events > 0) parts.push(`${events} 个日程`)
  if (deadlinesToday > 0) parts.push(`${deadlinesToday} 个截止`)
  if (overdue > 0) parts.push(`${overdue} 个过期没做`)
  if (habitsPending.length > 0) {
    parts.push(`${habitsPending.length} 个习惯待打卡`)
  }
  return parts.length > 0
    ? `【小日子】今天：${parts.join(' · ')}`
    : '【小日子】今天没有安排'
}

function failRandom(message: string): never {
  throw new Error(message)
}

describe('随机对照：固定种子 1000 组，每分钟走完 3 天', () => {
  const rng = mulberry32(0x1a09c0de)
  const GROUP_COUNT = 1000
  const MINUTES_PER_DAY = 1440
  const TOTAL_MINUTES = 3 * MINUTES_PER_DAY
  let dueCount = 0
  let skippedCount = 0
  let shortMissDueCount = 0
  let zeroEndCount = 0

  const runGroups = (fromGroup: number, toGroup: number): void => {
    for (let group = fromGroup; group < toGroup; group += 1) {
      const startDate = pick(rng, [
        '2026-11-30',
        '2026-12-23',
        '2026-12-30',
      ])
      const times = ['00:05', '07:30', '12:00', '18:45', '23:55'] as const
      const sharedTime = rng() < 0.15 ? pick(rng, times) : null
      const notify = makeNotify({
        summary: {
          enabled: rng() < 0.85,
          time: pick(rng, times),
        },
        deadline: {
          enabled: rng() < 0.85,
          daysBefore: pick(rng, [1, 2, 3, 7]),
          time: sharedTime ?? pick(rng, times),
        },
        itemReminder: { enabled: rng() < 0.85 },
        habit: {
          enabled: rng() < 0.85,
          time: sharedTime ?? pick(rng, times),
        },
        backup: { enabled: rng() < 0.8 },
        holiday: { enabled: rng() < 0.8 },
      })

      const items: CalendarItem[] = []
      const itemCount = randomInt(rng, 0, 4)
      for (let index = 0; index < itemCount; index += 1) {
        const isDeadline = rng() < 0.4
        const eventDate = addDays(
          startDate,
          randomInt(rng, isDeadline ? -1 : -1, isDeadline ? 8 : 3),
        )
        const completed = rng() < 0.15
        if (isDeadline) {
          items.push(
            deadlineItem({
              eventId: `random-${index}`,
              originalDate: eventDate,
              date: eventDate,
              title: `截止${index}`,
              completed,
            }),
          )
        } else {
          const allDay = rng() < 0.35
          if (allDay) {
            items.push(
              eventItem({
                eventId: `random-${index}`,
                originalDate: eventDate,
                date: eventDate,
                title: `日程${index}`,
                allDay: true,
                startTime: null,
                endTime: null,
                remindMinutes: pick(rng, [null, 0, 240, -480, 1440, -1439]),
                completed,
              }),
            )
          } else {
            const startTime = pick(rng, [
              '00:10',
              '07:45',
              '10:00',
              '23:55',
            ])
            const endTime =
              startTime === '23:55'
                ? pick(rng, ['00:00', '00:01', '00:30'])
                : '11:30'
            if (endTime === '00:00') zeroEndCount += 1
            items.push(
              eventItem({
                eventId: `random-${index}`,
                originalDate: eventDate,
                date: eventDate,
                title: `日程${index}`,
                startTime,
                endTime,
                remindMinutes: pick(rng, [null, 0, 5, 15, 30, 60, 1440]),
                completed,
              }),
            )
          }
        }
      }

      const habitCount = rng() < 0.85 ? randomInt(rng, 0, 3) : 0
      const habitsPending: string[] = []
      for (let index = 0; index < habitCount; index += 1) {
        habitsPending.push(`习惯${index}`)
      }
      const courseCount = randomInt(rng, 0, 3)

      const expected: ExpectedReminder[] = []
      const expectedKeys = new Set<string>()
      const addExpected = (
        key: string,
        kind: ReminderKind,
        dueAt: number,
        text: string,
      ): void => {
        if (expectedKeys.has(key)) failRandom(`重复的预期 key：${key}`)
        expectedKeys.add(key)
        expected.push({ key, kind, dueAt, text })
      }

      for (let offset = -1; offset <= 2; offset += 1) {
        const date = addDays(startDate, offset)
        if (notify.summary.enabled) {
          addExpected(
            `summary:${date}`,
            'summary',
            bj(date, notify.summary.time),
            expectedSummaryText(date, items, courseCount, habitsPending),
          )
        }
        if (notify.habit.enabled && habitsPending.length > 0) {
          addExpected(
            `habit:${date}`,
            'habit',
            bj(date, notify.habit.time),
            `【小日子】🌙 还有 ${habitsPending.length} 个习惯未打卡：${habitsPending.join('、')}`,
          )
        }
        if (notify.holiday.enabled && date.endsWith('-12-01')) {
          addExpected(
            `holiday-data:${date.slice(0, 4)}`,
            'holiday',
            bj(date, notify.summary.time),
            '【小日子】📅 明年的放假安排该更新了',
          )
        }
        if (notify.backup.enabled && date.endsWith('-01')) {
          addExpected(
            `backup:${date.slice(0, 7)}`,
            'backup',
            bj(date, notify.summary.time),
            '【小日子】💾 本月该导出一次备份了',
          )
        }
      }

      for (const item of items) {
        if (item.completed) continue
        if (
          item.kind === 'deadline' &&
          notify.deadline.enabled &&
          item.remindMinutes === null
        ) {
          const daysBefore = notify.deadline.daysBefore
          const triggerDate = addDays(item.date, -daysBefore)
          const when = daysBefore === 1 ? '明天' : `${daysBefore} 天后`
          addExpected(
            `deadline:${item.eventId}:${item.originalDate}`,
            'deadline',
            bj(triggerDate, notify.deadline.time),
            `【小日子】📌 ${when}截止：${item.title}`,
          )
        } else if (
          item.kind === 'event' &&
          notify.itemReminder.enabled &&
          item.remindMinutes !== null
        ) {
          const remind = item.remindMinutes
          let dueAt: number
          let text: string
          if (item.allDay) {
            dueAt = bj(item.date, '00:00') - remind * MINUTE_MS
            const label = remind > 0 ? '明天' : '今天'
            text = `【小日子】⏰ ${label}：${item.title}`
          } else if (item.startTime !== null) {
            dueAt =
              bj(item.date, item.startTime) - remind * MINUTE_MS
            if (remind === 0) {
              text = `【小日子】⏰ 现在：${item.title}`
            } else {
              text = `【小日子】⏰ ${durationText(remind)}后：${item.title}`
            }
          } else {
            continue
          }
          addExpected(
            `event:${item.eventId}:${item.originalDate}@${item.date}T${item.allDay ? 'day' : (item.startTime ?? '')}-${remind}`,
            'event',
            dueAt,
            text,
          )
        }
      }

      expected.sort((first, second) =>
        first.dueAt === second.dueAt
          ? first.key < second.key
            ? -1
            : 1
          : first.dueAt - second.dueAt,
      )

      const startEpoch = bj(startDate, '00:00')
      const sent = new Set<string>()
      const emitted = new Set<string>()
      const input: ReminderInput = {
        now: startEpoch,
        notify,
        items,
        courseCount,
        habitsPending,
        sentKeys: sent,
        backupReady: true,
      }
      const active: ExpectedReminder[] = []
      let pointer = 0
      let skipUntil = -1

      for (let minute = 0; minute < TOTAL_MINUTES; minute += 1) {
        if (minute < skipUntil) continue
        const roll = rng()
        if (roll < 0.05) {
          if (roll < 0.01) {
            skipUntil = minute + randomInt(rng, 11, 80)
          }
          continue
        }
        const now = startEpoch + minute * MINUTE_MS
        input.now = now
        const result = computeReminders(input)

        while (pointer < expected.length && expected[pointer].dueAt <= now) {
          active.push(expected[pointer])
          pointer += 1
        }

        if (active.length === 0) {
          if (
            result.due.length !== 0 ||
            result.skipped.length !== 0 ||
            result.message !== null
          ) {
            failRandom(
              `凭空多出提醒：组 ${group} 第 ${minute} 分钟 ${JSON.stringify(result.due.map((item) => item.key))} / ${JSON.stringify(result.skipped)}`,
            )
          }
          continue
        }

        const expectedDueByKey = new Map<string, ExpectedReminder>()
        const expectedSkip = new Set<string>()
        for (const entry of active) {
          const lag = now - entry.dueAt
          if (lag >= DAY_MS) continue
          if (lag <= 10 * MINUTE_MS) {
            expectedDueByKey.set(entry.key, entry)
          } else {
            expectedSkip.add(entry.key)
          }
        }
        active.length = 0

        if (result.due.length !== expectedDueByKey.size) {
          failRandom(
            `应发与实发数量不一致：组 ${group} 第 ${minute} 分钟，应 ${JSON.stringify([...expectedDueByKey.keys()])}，实 ${JSON.stringify(result.due.map((item) => item.key))}`,
          )
        }
        const seenDueThisCall = new Set<string>()
        for (const entry of result.due) {
          if (seenDueThisCall.has(entry.key)) {
            failRandom(`同一次里 key 重复：${entry.key}`)
          }
          seenDueThisCall.add(entry.key)
          const expectedEntry = expectedDueByKey.get(entry.key)
          if (!expectedEntry) {
            failRandom(
              `凭空多出的 due：${entry.key}（组 ${group} 第 ${minute} 分钟）`,
            )
          }
          if (expectedEntry.kind !== entry.kind) {
            failRandom(`kind 不对：${entry.key}`)
          }
          if (expectedEntry.dueAt !== entry.dueAt) {
            failRandom(`dueAt 不对：${entry.key}`)
          }
          if (expectedEntry.text !== entry.text) {
            failRandom(
              `文字不对：${entry.key}，应「${expectedEntry.text}」，实「${entry.text}」`,
            )
          }
          if (now - entry.dueAt <= 10 * MINUTE_MS) shortMissDueCount += 1
        }

        if (result.skipped.length !== expectedSkip.size) {
          failRandom(
            `应 skipped 与实 skipped 数量不一致：组 ${group} 第 ${minute} 分钟，应 ${JSON.stringify([...expectedSkip])}，实 ${JSON.stringify(result.skipped)}`,
          )
        }
        const seenSkipThisCall = new Set<string>()
        for (const key of result.skipped) {
          if (seenSkipThisCall.has(key)) {
            failRandom(`同一次里 skipped 重复：${key}`)
          }
          seenSkipThisCall.add(key)
          if (!expectedSkip.has(key)) {
            failRandom(
              `凭空多出的 skipped：${key}（组 ${group} 第 ${minute} 分钟）`,
            )
          }
        }

        if (result.due.length === 0) {
          if (result.message !== null) {
            failRandom(`没有 due 但 message 不是 null：组 ${group}`)
          }
        } else {
          let seenPrefix = false
          const expectedMessage = result.due
            .map((item) => {
              if (!item.text.startsWith(NOTIFY_TEXT_PREFIX)) return item.text
              if (seenPrefix) {
                return item.text.slice(NOTIFY_TEXT_PREFIX.length).trim()
              }
              seenPrefix = true
              return item.text
            })
            .join('\n')
          if (result.message !== expectedMessage) {
            failRandom(
              `message 不对：应「${expectedMessage}」，实「${result.message}」`,
            )
          }
        }

        for (const entry of result.due) {
          if (emitted.has(entry.key)) {
            failRandom(`同一个 key 出现两次：${entry.key}`)
          }
          emitted.add(entry.key)
          sent.add(entry.key)
          dueCount += 1
        }
        for (const key of result.skipped) {
          if (emitted.has(key)) {
            failRandom(`同一个 key 出现两次：${key}`)
          }
          emitted.add(key)
          sent.add(key)
          skippedCount += 1
        }
      }
    }

  }

  const CHUNK = 200
  for (let start = 0; start < GROUP_COUNT; start += CHUNK) {
    const end = Math.min(start + CHUNK, GROUP_COUNT)
    it(`同一个 key 不出现两次；10 分钟内补发；超过进 skipped；不凭空多出（第 ${start + 1}–${end} 组）`, () => {
      runGroups(start, end)
      if (end === GROUP_COUNT) {
        expect(dueCount).toBeGreaterThan(1000)
        expect(skippedCount).toBeGreaterThan(200)
        expect(shortMissDueCount).toBeGreaterThan(500)
        expect(zeroEndCount).toBeGreaterThan(0)
      }
    }, 20_000)
  }
})

describe('改了时间按新时间再提醒：新 key 与比较', () => {
  const itemOnly = makeNotify({
    summary: { enabled: false },
    deadline: { enabled: false },
    habit: { enabled: false },
  })
  const deadlineOnly = makeNotify({
    summary: { enabled: false },
    itemReminder: { enabled: false },
    deadline: { enabled: true, time: '20:00', daysBefore: 1 },
    habit: { enabled: false },
  })

  it('日程 key 带这一次实际的日期、开始时间和提前量；全天开始时间写 day', () => {
    const timed = run(bj('2026-12-28', '14:56'), {
      notify: itemOnly,
      items: [
        eventItem({
          date: '2026-12-28',
          startTime: '14:56',
          remindMinutes: 0,
        }),
      ],
    })
    expect(timed.due.map((item) => item.key)).toEqual([
      'event:ev1:2026-12-28@2026-12-28T14:56-0',
    ])
    const allDay = run(bj('2026-12-15', '20:00'), {
      notify: itemOnly,
      items: [
        eventItem({
          date: '2026-12-16',
          allDay: true,
          startTime: null,
          endTime: null,
          remindMinutes: 240,
        }),
      ],
    })
    expect(allDay.due.map((item) => item.key)).toEqual([
      'event:ev1:2026-12-16@2026-12-16Tday-240',
    ])
  })

  it('同一次日程只有新提醒钟点比发过的都晚才再提醒；更早、相等、只改别的字段都不提醒', () => {
    const sentKey = 'event:ev1:2026-12-28@2026-12-28T14:56-10'
    const sent = new Set([sentKey])
    const earlier = run(bj('2026-12-28', '14:41'), {
      notify: itemOnly,
      items: [
        eventItem({
          date: '2026-12-28',
          startTime: '14:56',
          remindMinutes: 15,
        }),
      ],
      sentKeys: sent,
    })
    expect(earlier.due).toEqual([])

    const same = run(bj('2026-12-28', '14:46'), {
      notify: itemOnly,
      items: [
        eventItem({
          date: '2026-12-28',
          startTime: '14:56',
          remindMinutes: 10,
        }),
      ],
      sentKeys: sent,
    })
    expect(same.due).toEqual([])

    const later = run(bj('2026-12-28', '14:51'), {
      notify: itemOnly,
      items: [
        eventItem({
          date: '2026-12-28',
          startTime: '14:56',
          remindMinutes: 5,
        }),
      ],
      sentKeys: sent,
    })
    expect(later.due.map((item) => item.key)).toEqual([
      'event:ev1:2026-12-28@2026-12-28T14:56-5',
    ])
  })

  it('旧 key 用记录创建时刻比较：新提醒时刻不晚于它不发，晚于它才发', () => {
    const item = eventItem({
      date: '2026-12-28',
      startTime: '14:15',
      remindMinutes: 0,
    })
    const notLater = run(bj('2026-12-28', '14:15'), {
      notify: itemOnly,
      items: [item],
      sentKeys: [
        {
          key: 'event:ev1:2026-12-28',
          createdAt: bj('2026-12-28', '14:15'),
        },
      ],
    })
    expect(notLater.due).toEqual([])
    const later = run(bj('2026-12-28', '14:15'), {
      notify: itemOnly,
      items: [item],
      sentKeys: [
        {
          key: 'event:ev1:2026-12-28',
          createdAt: bj('2026-12-28', '14:14'),
        },
      ],
    })
    expect(later.due.map((due) => due.key)).toEqual([
      'event:ev1:2026-12-28@2026-12-28T14:15-0',
    ])
  })

  it('截止 key：日期等于原日期照旧，挪日期带 @日期；改设置不重发，按日期只认更晚', () => {
    const base = deadlineItem({
      eventId: 'dl1',
      originalDate: '2026-12-22',
      date: '2026-12-22',
    })
    const first = run(bj('2026-12-21', '20:00'), {
      notify: deadlineOnly,
      items: [base],
    })
    expect(first.due.map((item) => item.key)).toEqual([
      'deadline:dl1:2026-12-22',
    ])
    const changedSetting = run(bj('2026-12-21', '19:00'), {
      notify: makeNotify({
        summary: { enabled: false },
        itemReminder: { enabled: false },
        deadline: { enabled: true, time: '19:00', daysBefore: 1 },
        habit: { enabled: false },
      }),
      items: [base],
      sentKeys: ['deadline:dl1:2026-12-22'],
    })
    expect(changedSetting.due).toEqual([])

    const movedLater = deadlineItem({
      eventId: 'dl1',
      originalDate: '2026-12-22',
      date: '2026-12-29',
    })
    const later = run(bj('2026-12-28', '20:00'), {
      notify: deadlineOnly,
      items: [movedLater],
      sentKeys: ['deadline:dl1:2026-12-22'],
    })
    expect(later.due.map((item) => item.key)).toEqual([
      'deadline:dl1:2026-12-22@2026-12-29',
    ])
    const movedEarlier = run(bj('2026-12-28', '20:00'), {
      notify: deadlineOnly,
      items: [
        deadlineItem({
          eventId: 'dl1',
          originalDate: '2026-12-22',
          date: '2026-12-28',
        }),
      ],
      sentKeys: ['deadline:dl1:2026-12-22@2026-12-29'],
    })
    expect(movedEarlier.due).toEqual([])

    const oldKeyLater = run(bj('2026-12-28', '20:00'), {
      notify: deadlineOnly,
      items: [movedLater],
      sentKeys: [
        {
          key: 'deadline:dl1:2026-12-22',
          createdAt: bj('2026-12-28', '20:00'),
        },
      ],
    })
    expect(oldKeyLater.due).toEqual([])
  })

  it('key 不用换算过的时刻：换时区没改的日程 key 不变，不重发', () => {
    const shanghai = run(bj('2026-12-15', '09:45'), {
      notify: makeNotify({ ...itemOnly, tz: 'Asia/Shanghai' }),
      items: [
        eventItem({
          date: '2026-12-15',
          startTime: '10:00',
          remindMinutes: 15,
        }),
      ],
    })
    expect(shanghai.due.map((item) => item.key)).toEqual([
      'event:ev1:2026-12-15@2026-12-15T10:00-15',
    ])
    const losAngeles = run(Date.parse('2026-12-15T17:45:00Z'), {
      notify: makeNotify({ ...itemOnly, tz: 'America/Los_Angeles' }),
      items: [
        eventItem({
          date: '2026-12-15',
          startTime: '10:00',
          remindMinutes: 15,
        }),
      ],
      sentKeys: shanghai.due.map((item) => item.key),
    })
    expect(losAngeles.due).toEqual([])
  })
})

describe('提醒里带上备注', () => {
  const onlyItems = makeNotify({
    summary: { enabled: false },
    deadline: { enabled: false },
    habit: { enabled: false },
  })

  it('日程、截止、全天都在原句下面另起一行写备注；没填、全空白和以前一个字不差', () => {
    const event = run(bj('2026-12-15', '09:45'), {
      notify: onlyItems,
      items: [
        eventItem({
          date: '2026-12-15',
          title: '交材料',
          startTime: '10:00',
          remindMinutes: 15,
          note: '带身份证和两张照片',
        }),
      ],
    })
    expect(
      dueByKey(event, 'event:ev1:2026-12-15@2026-12-15T10:00-15')?.text,
    ).toBe('【小日子】⏰ 15 分钟后：交材料\n带身份证和两张照片')
    expect(event.message).toBe(
      '【小日子】⏰ 15 分钟后：交材料\n带身份证和两张照片',
    )

    const deadline = run(bj('2026-12-15', '20:00'), {
      notify: makeNotify({ summary: { enabled: false } }),
      items: [
        deadlineItem({
          date: '2026-12-16',
          title: '高数作业',
          note: '写在第 3 页',
        }),
      ],
    })
    expect(dueByKey(deadline, 'deadline:dl1:2026-12-16')?.text).toBe(
      '【小日子】📌 明天截止：高数作业\n写在第 3 页',
    )

    const allDay = run(bj('2026-12-15', '20:00'), {
      notify: onlyItems,
      items: [
        eventItem({
          date: '2026-12-16',
          title: '比赛',
          allDay: true,
          startTime: null,
          endTime: null,
          remindMinutes: 240,
          note: '记得带伞',
        }),
      ],
    })
    expect(
      dueByKey(allDay, 'event:ev1:2026-12-16@2026-12-16Tday-240')?.text,
    ).toBe('【小日子】⏰ 明天：比赛\n记得带伞')

    const noNote = run(bj('2026-12-15', '09:45'), {
      notify: onlyItems,
      items: [
        eventItem({
          date: '2026-12-15',
          title: '交材料',
          startTime: '10:00',
          remindMinutes: 15,
          note: '',
        }),
      ],
    })
    expect(
      dueByKey(noNote, 'event:ev1:2026-12-15@2026-12-15T10:00-15')?.text,
    ).toBe('【小日子】⏰ 15 分钟后：交材料')

    const blankNote = run(bj('2026-12-15', '09:45'), {
      notify: onlyItems,
      items: [
        eventItem({
          date: '2026-12-15',
          title: '交材料',
          startTime: '10:00',
          remindMinutes: 15,
          note: ' \n\t  ',
        }),
      ],
    })
    expect(
      dueByKey(blankNote, 'event:ev1:2026-12-15@2026-12-15T10:00-15')?.text,
    ).toBe('【小日子】⏰ 15 分钟后：交材料')
  })

  it('备注里的换行和连着的空白换成一个空格，去掉头尾空白', () => {
    const result = run(bj('2026-12-15', '09:45'), {
      notify: onlyItems,
      items: [
        eventItem({
          date: '2026-12-15',
          title: '测试',
          startTime: '10:00',
          remindMinutes: 15,
          note: '  第一行\n第二行 \t 三   四  ',
        }),
      ],
    })
    expect(
      dueByKey(result, 'event:ev1:2026-12-15@2026-12-15T10:00-15')?.text,
    ).toBe('【小日子】⏰ 15 分钟后：测试\n第一行 第二行 三 四')
  })

  it('超过 60 个字留前 60 个再加省略号，表情算一个，不切成半个', () => {
    const make = (note: string) =>
      dueByKey(
        run(bj('2026-12-15', '09:45'), {
          notify: onlyItems,
          items: [
            eventItem({
              date: '2026-12-15',
              title: '测试',
              startTime: '10:00',
              remindMinutes: 15,
              note,
            }),
          ],
        }),
        'event:ev1:2026-12-15@2026-12-15T10:00-15',
      )?.text

    expect(make('甲'.repeat(60))).toBe(
      `【小日子】⏰ 15 分钟后：测试\n${'甲'.repeat(60)}`,
    )
    expect(make('乙'.repeat(61))).toBe(
      `【小日子】⏰ 15 分钟后：测试\n${'乙'.repeat(60)}…`,
    )
    expect(make(`${'丙'.repeat(59)}👨‍👩‍👧‍👦`)).toBe(
      `【小日子】⏰ 15 分钟后：测试\n${'丙'.repeat(59)}👨‍👩‍👧‍👦`,
    )
    expect(make(`${'丁'.repeat(59)}👨‍👩‍👧‍👦戊`)).toBe(
      `【小日子】⏰ 15 分钟后：测试\n${'丁'.repeat(59)}👨‍👩‍👧‍👦…`,
    )
  })

  it('用户自己写的文字后面也接备注，备注里的大括号不替换', () => {
    const result = run(bj('2026-12-15', '09:45'), {
      notify: makeNotify({
        summary: { enabled: false },
        deadline: { enabled: false },
        habit: { enabled: false },
        itemReminder: { text: '提醒：{多久}后要做{名字} {地点}' },
      }),
      items: [
        eventItem({
          date: '2026-12-15',
          title: '数学',
          startTime: '10:00',
          remindMinutes: 15,
          note: '备注里有{名字}和{多久}',
        }),
      ],
    })
    expect(
      dueByKey(result, 'event:ev1:2026-12-15@2026-12-15T10:00-15')?.text,
    ).toBe('【小日子】提醒：15 分钟后要做数学\n备注里有{名字}和{多久}')
  })

  it('几条合成一条时每条备注跟在自己那句下面；每日汇总不带备注', () => {
    const result = run(bj('2026-12-15', '09:45'), {
      notify: onlyItems,
      items: [
        eventItem({
          eventId: 'ev1',
          date: '2026-12-15',
          title: '交材料',
          startTime: '10:00',
          remindMinutes: 15,
          note: '带身份证',
        }),
        eventItem({
          eventId: 'ev2',
          date: '2026-12-15',
          title: '带电脑',
          startTime: '10:00',
          remindMinutes: 15,
          note: '充电器',
        }),
      ],
    })
    expect(result.message).toBe(
      '【小日子】⏰ 15 分钟后：交材料\n带身份证\n⏰ 15 分钟后：带电脑\n充电器',
    )

    const summary = run(bj('2026-12-15', '07:30'), {
      items: [
        eventItem({
          date: '2026-12-15',
          title: '早课',
          startTime: '07:45',
          endTime: '08:45',
          remindMinutes: 15,
          note: '教室在二楼',
        }),
      ],
    })
    expect(summary.due.map((item) => item.kind)).toEqual([
      'summary',
      'event',
    ])
    expect(dueByKey(summary, 'summary:2026-12-15')?.text).toBe(
      '【小日子】今天：1 个日程',
    )
    expect(
      dueByKey(summary, 'event:ev1:2026-12-15@2026-12-15T07:45-15')?.text,
    ).toBe('【小日子】⏰ 15 分钟后：早课\n教室在二楼')
    expect(summary.message).toBe(
      '【小日子】今天：1 个日程\n⏰ 15 分钟后：早课\n教室在二楼',
    )
  })

  it('备注碰到拦词整行不带、标题那句照发；看完整备注不是截短以后的', () => {
    const forbidden = run(bj('2026-12-15', '09:45'), {
      notify: onlyItems,
      items: [
        eventItem({
          date: '2026-12-15',
          title: '交材料',
          startTime: '10:00',
          remindMinutes: 15,
          note: '记得带姨妈巾',
        }),
      ],
    })
    expect(
      dueByKey(forbidden, 'event:ev1:2026-12-15@2026-12-15T10:00-15')?.text,
    ).toBe('【小日子】⏰ 15 分钟后：交材料')

    const afterSixty = run(bj('2026-12-15', '09:45'), {
      notify: onlyItems,
      items: [
        eventItem({
          date: '2026-12-15',
          title: '交材料',
          startTime: '10:00',
          remindMinutes: 15,
          note: `${'甲'.repeat(60)}月经`,
        }),
      ],
    })
    const afterSixtyText = dueByKey(
      afterSixty,
      'event:ev1:2026-12-15@2026-12-15T10:00-15',
    )?.text
    expect(afterSixtyText).toBe('【小日子】⏰ 15 分钟后：交材料')
    expect(findBannedWord(afterSixty.message ?? '')).toBeNull()

    const bannedTitle = run(bj('2026-12-15', '09:45'), {
      notify: onlyItems,
      items: [
        eventItem({
          date: '2026-12-15',
          title: '月经提醒',
          startTime: '10:00',
          remindMinutes: 15,
          note: '不要出现的备注',
        }),
      ],
    })
    expect(
      dueByKey(bannedTitle, 'event:ev1:2026-12-15@2026-12-15T10:00-15')?.text,
    ).toBe('【小日子】⏰ 15 分钟后有一个日程')

    const bannedDeadline = run(bj('2026-12-15', '20:00'), {
      notify: makeNotify({ summary: { enabled: false } }),
      items: [
        deadlineItem({
          date: '2026-12-16',
          title: '姨妈作业',
          note: '不要出现的备注',
        }),
      ],
    })
    expect(dueByKey(bannedDeadline, 'deadline:dl1:2026-12-16')?.text).toBe(
      '【小日子】📌 明天有一个截止',
    )
  })

  it('原句和备注拼起来碰到拦词，只去掉备注、原句照发', () => {
    const crossEvent = run(bj('2026-12-15', '09:45'), {
      notify: onlyItems,
      items: [
        eventItem({
          date: '2026-12-15',
          title: '已经',
          startTime: '10:00',
          remindMinutes: 15,
          note: '期待好消息',
        }),
      ],
    })
    expect(
      dueByKey(crossEvent, 'event:ev1:2026-12-15@2026-12-15T10:00-15')?.text,
    ).toBe('【小日子】⏰ 15 分钟后：已经')

    const crossDeadline = run(bj('2026-12-15', '20:00'), {
      notify: makeNotify({ summary: { enabled: false } }),
      items: [
        deadlineItem({
          date: '2026-12-16',
          title: '已经',
          note: '期待好消息',
        }),
      ],
    })
    expect(
      dueByKey(crossDeadline, 'deadline:dl1:2026-12-16')?.text,
    ).toBe('【小日子】📌 明天截止：已经')

    const crossCustom = run(bj('2026-12-15', '09:45'), {
      notify: makeNotify({
        summary: { enabled: false },
        deadline: { enabled: false },
        habit: { enabled: false },
        itemReminder: { text: '提醒：{多久}后要做{名字}' },
      }),
      items: [
        eventItem({
          date: '2026-12-15',
          title: '已经',
          startTime: '10:00',
          remindMinutes: 15,
          note: '期待好消息',
        }),
      ],
    })
    expect(
      dueByKey(crossCustom, 'event:ev1:2026-12-15@2026-12-15T10:00-15')?.text,
    ).toBe('【小日子】提醒：15 分钟后要做已经')

    const crossLongNote = run(bj('2026-12-15', '09:45'), {
      notify: onlyItems,
      items: [
        eventItem({
          date: '2026-12-15',
          title: '已经',
          startTime: '10:00',
          remindMinutes: 15,
          note: `期待${'甲'.repeat(70)}`,
        }),
      ],
    })
    expect(
      dueByKey(crossLongNote, 'event:ev1:2026-12-15@2026-12-15T10:00-15')
        ?.text,
    ).toBe('【小日子】⏰ 15 分钟后：已经')
  })

  it('{备注} 放最前、中间、最后、写两个、删掉，各配有备注和没备注', () => {
    const eventWith = (
      text: string,
      note: string,
      noNote?: true,
    ) =>
      dueByKey(
        run(bj('2026-12-15', '09:45'), {
          notify: makeNotify({
            summary: { enabled: false },
            deadline: { enabled: false },
            habit: { enabled: false },
            itemReminder: {
              text,
              ...(noNote ? { noNote } : {}),
            },
          }),
          items: [
            eventItem({
              date: '2026-12-15',
              title: '数学',
              startTime: '10:00',
              remindMinutes: 15,
              note,
            }),
          ],
        }),
        'event:ev1:2026-12-15@2026-12-15T10:00-15',
      )?.text
    const deadlineWith = (
      text: string,
      note: string,
      noNote?: true,
    ) =>
      dueByKey(
        run(bj('2026-12-15', '20:00'), {
          notify: makeNotify({
            summary: { enabled: false },
            deadline: {
              text,
              ...(noNote ? { noNote } : {}),
            },
          }),
          items: [
            deadlineItem({
              date: '2026-12-16',
              title: '高数作业',
              note,
            }),
          ],
        }),
        'deadline:dl1:2026-12-16',
      )?.text

    const front = '{备注}{多久}后：{名字}'
    expect(eventWith(front, '带听力耳机')).toBe('【小日子】\n带听力耳机\n15 分钟后：数学')
    expect(eventWith(front, '')).toBe('【小日子】15 分钟后：数学')
    expect(eventWith(front, '   \n ')).toBe('【小日子】15 分钟后：数学')
    expect(deadlineWith('{备注}{几天后}截止：{名字}', '写完第三章习题')).toBe(
      '【小日子】\n写完第三章习题\n明天截止：高数作业',
    )
    expect(deadlineWith('{备注}{几天后}截止：{名字}', '')).toBe(
      '【小日子】明天截止：高数作业',
    )

    const middle = '提醒{备注}{多久}后：{名字}'
    expect(eventWith(middle, '带听力耳机')).toBe(
      '【小日子】提醒\n带听力耳机\n15 分钟后：数学',
    )
    expect(eventWith(middle, '')).toBe('【小日子】提醒15 分钟后：数学')
    expect(
      deadlineWith('记得{备注}{几天后}截止：{名字}', '写完第三章习题'),
    ).toBe('【小日子】记得\n写完第三章习题\n明天截止：高数作业')
    expect(deadlineWith('记得{备注}{几天后}截止：{名字}', '')).toBe(
      '【小日子】记得明天截止：高数作业',
    )

    const end = '{多久}后：{名字}{备注}'
    expect(eventWith(end, '带听力耳机')).toBe('【小日子】15 分钟后：数学\n带听力耳机')
    expect(eventWith(end, '')).toBe('【小日子】15 分钟后：数学')
    expect(deadlineWith('{几天后}截止：{名字}{备注}', '写完第三章习题')).toBe(
      '【小日子】明天截止：高数作业\n写完第三章习题',
    )
    expect(deadlineWith('{几天后}截止：{名字}{备注}', '')).toBe(
      '【小日子】明天截止：高数作业',
    )

    const two = '{备注}{多久}后：{名字}{备注}'
    expect(eventWith(two, '带听力耳机')).toBe(
      '【小日子】\n带听力耳机\n15 分钟后：数学',
    )
    expect(eventWith(two, '')).toBe('【小日子】15 分钟后：数学')
    expect(deadlineWith('{备注}{几天后}截止：{名字}{备注}', '写完第三章习题')).toBe(
      '【小日子】\n写完第三章习题\n明天截止：高数作业',
    )
    expect(deadlineWith('{备注}{几天后}截止：{名字}{备注}', '')).toBe(
      '【小日子】明天截止：高数作业',
    )

    const without = '{多久}后：{名字}'
    expect(eventWith(without, '带听力耳机', true)).toBe('【小日子】15 分钟后：数学')
    expect(eventWith(without, '带听力耳机')).toBe(
      '【小日子】15 分钟后：数学\n带听力耳机',
    )
    expect(deadlineWith('{几天后}截止：{名字}', '写完第三章习题', true)).toBe(
      '【小日子】明天截止：高数作业',
    )
    expect(deadlineWith('{几天后}截止：{名字}', '写完第三章习题')).toBe(
      '【小日子】明天截止：高数作业\n写完第三章习题',
    )
  })

  it('备注放最前面时和后面的字拼出拦词，只去掉备注', () => {
    const frontEvent = run(bj('2026-12-15', '09:45'), {
      notify: makeNotify({
        summary: { enabled: false },
        deadline: { enabled: false },
        habit: { enabled: false },
        itemReminder: { text: '{备注}{名字}' },
      }),
      items: [
        eventItem({
          date: '2026-12-15',
          title: '经',
          startTime: '10:00',
          remindMinutes: 15,
          note: '月',
        }),
      ],
    })
    expect(
      dueByKey(frontEvent, 'event:ev1:2026-12-15@2026-12-15T10:00-15')?.text,
    ).toBe('【小日子】经')

    const frontDeadline = run(bj('2026-12-15', '20:00'), {
      notify: makeNotify({
        summary: { enabled: false },
        deadline: { text: '{备注}{名字}' },
      }),
      items: [
        deadlineItem({
          date: '2026-12-16',
          title: '经',
          note: '月',
        }),
      ],
    })
    expect(dueByKey(frontDeadline, 'deadline:dl1:2026-12-16')?.text).toBe(
      '【小日子】经',
    )
    expect(findBannedWord(frontDeadline.message ?? '')).toBeNull()
  })
})

describe('改了时间按真的时刻比（新旧 key 同一条规矩）', () => {
  const deadlineOnly = makeNotify({
    summary: { enabled: false },
    itemReminder: { enabled: false },
    deadline: { enabled: true, time: '20:00', daysBefore: 1 },
    habit: { enabled: false },
  })

  it('新 key 换时区后墙上钟点更早、真的时刻更晚，要再发', () => {
    const result = run(Date.parse('2026-12-15T18:00:00Z'), {
      notify: makeNotify({
        summary: { enabled: false },
        deadline: { enabled: false },
        habit: { enabled: false },
        tz: 'America/Los_Angeles',
      }),
      items: [
        eventItem({
          date: '2026-12-15',
          startTime: '10:00',
          endTime: '11:00',
          remindMinutes: 0,
        }),
      ],
      sentKeys: [
        {
          key: 'event:ev1:2026-12-15@2026-12-15T14:00-0',
          createdAt: Date.parse('2026-12-15T06:00:00Z'),
        },
      ],
    })
    expect(result.due.map((item) => item.key)).toEqual([
      'event:ev1:2026-12-15@2026-12-15T10:00-0',
    ])
  })

  it('新 key 新的提醒时刻不晚于这个日程这一次最近一条 created_at 就不发', () => {
    const result = run(Date.parse('2026-12-15T17:00:00Z'), {
      notify: makeNotify({
        summary: { enabled: false },
        deadline: { enabled: false },
        habit: { enabled: false },
        tz: 'America/Los_Angeles',
      }),
      items: [
        eventItem({
          date: '2026-12-15',
          startTime: '09:00',
          endTime: '10:00',
          remindMinutes: 0,
        }),
      ],
      sentKeys: [
        {
          key: 'event:ev1:2026-12-15@2026-12-15T10:00-0',
          createdAt: Date.parse('2026-12-15T18:00:00Z'),
        },
      ],
    })
    expect(result.due).toEqual([])
  })

  it('截止也按真的提醒时刻和最近一条 created_at 比，不按日期', () => {
    const skip = run(bj('2026-12-29', '20:00'), {
      notify: deadlineOnly,
      items: [
        deadlineItem({
          eventId: 'dl1',
          originalDate: '2026-12-22',
          date: '2026-12-30',
        }),
      ],
      sentKeys: [
        {
          key: 'deadline:dl1:2026-12-22@2026-12-28',
          createdAt: bj('2026-12-29', '21:00'),
        },
      ],
    })
    expect(skip.due).toEqual([])

    const send = run(bj('2026-12-29', '20:00'), {
      notify: deadlineOnly,
      items: [
        deadlineItem({
          eventId: 'dl1',
          originalDate: '2026-12-22',
          date: '2026-12-30',
        }),
      ],
      sentKeys: [
        {
          key: 'deadline:dl1:2026-12-22@2026-12-28',
          createdAt: bj('2026-12-29', '19:00'),
        },
      ],
    })
    expect(send.due.map((item) => item.key)).toEqual([
      'deadline:dl1:2026-12-22@2026-12-30',
    ])
  })
})

describe('截止的每天提醒，直到截止（computeReminders）', () => {
  const daily = encodeDailyReminder(366, '20:00')
  const quietNotify = (patch: NotifyPatch = {}) =>
    makeNotify({
      summary: { enabled: false },
      deadline: { enabled: true, daysBefore: 1, time: '20:00' },
      ...patch,
    })

  it('到点发一条，key 用 daily:，文字用截止日期那条；统一那次不再发', () => {
    const result = run(bj('2026-12-28', '20:00'), {
      notify: quietNotify(),
      items: [
        deadlineItem({
          eventId: 'dl1',
          date: '2027-01-01',
          title: '高数作业',
          remindMinutes: daily,
        }),
      ],
    })
    expect(result.due.map((item) => item.key)).toEqual([
      'daily:dl1:2027-01-01@2026-12-28T20:00',
    ])
    const item = result.due[0]
    expect(item?.kind).toBe('deadline')
    expect(item?.text).toBe('【小日子】📌 4 天后截止：高数作业')

    // 12-31 20:00 统一那次也到点，但开了每天提醒，只发每天那条。
    const unifiedSameMinute = run(bj('2026-12-31', '20:00'), {
      notify: quietNotify(),
      items: [
        deadlineItem({
          eventId: 'dl1',
          date: '2027-01-01',
          title: '高数作业',
          remindMinutes: daily,
        }),
      ],
    })
    expect(unifiedSameMinute.due.map((item) => item.key)).toEqual([
      'daily:dl1:2027-01-01@2026-12-31T20:00',
    ])
    expect(unifiedSameMinute.due[0]?.text).toBe(
      '【小日子】📌 明天截止：高数作业',
    )
  })

  it('统一的「截止日期」关着照发；「全部提醒」关着才不发', () => {
    const item = deadlineItem({
      eventId: 'dl1',
      date: '2027-01-01',
      remindMinutes: daily,
    })
    const deadlineOff = run(bj('2026-12-28', '20:00'), {
      notify: quietNotify({ deadline: { enabled: false } }),
      items: [item],
    })
    expect(deadlineOff.due.map((due) => due.key)).toEqual([
      'daily:dl1:2027-01-01@2026-12-28T20:00',
    ])
    const masterOff = run(bj('2026-12-28', '20:00'), {
      notify: quietNotify({ master: false }),
      items: [item],
    })
    expect(masterOff.due).toEqual([])
    expect(masterOff.message).toBeNull()
  })

  it('勾了完成就停；取消勾选，后面还没到的照常', () => {
    const base = {
      eventId: 'dl1',
      date: '2027-01-01',
      remindMinutes: daily,
    }
    const completed = run(bj('2026-12-30', '20:00'), {
      notify: quietNotify(),
      items: [deadlineItem({ ...base, completed: true })],
    })
    expect(completed.due).toEqual([])
    expect(completed.skipped).toEqual([])
    const unchecked = run(bj('2026-12-31', '20:00'), {
      notify: quietNotify(),
      items: [deadlineItem({ ...base, completed: false })],
    })
    expect(unchecked.due.map((due) => due.key)).toEqual([
      'daily:dl1:2027-01-01@2026-12-31T20:00',
    ])
  })

  it('重复的截止只看最近一次；勾了就停，等它过了才轮到下一次', () => {
    const occurrence = (date: string, completed = false) =>
      deadlineItem({
        eventId: 'dl1',
        originalDate: date,
        date,
        remindMinutes: daily,
        completed,
        recurring: true,
      })
    const list = [occurrence('2027-01-01'), occurrence('2027-01-08')]
    const near = run(bj('2026-12-30', '20:00'), {
      notify: quietNotify(),
      items: list,
    })
    expect(near.due.map((due) => due.key)).toEqual([
      'daily:dl1:2027-01-01@2026-12-30T20:00',
    ])
    const checked = run(bj('2026-12-30', '20:00'), {
      notify: quietNotify(),
      items: [occurrence('2027-01-01', true), occurrence('2027-01-08')],
    })
    expect(checked.due).toEqual([])
    const nextDay = run(bj('2027-01-02', '20:00'), {
      notify: quietNotify(),
      items: [occurrence('2027-01-01'), occurrence('2027-01-08')],
    })
    expect(nextDay.due.map((due) => due.key)).toEqual([
      'daily:dl1:2027-01-08@2027-01-02T20:00',
    ])
  })

  it('每天截止 + 每天提醒：每天一条，写当天那一次', () => {
    const result = run(bj('2026-12-30', '20:00'), {
      notify: quietNotify(),
      items: [
        deadlineItem({
          eventId: 'dl-daily',
          originalDate: '2026-12-30',
          date: '2026-12-30',
          remindMinutes: daily,
          recurring: true,
        }),
      ],
    })
    expect(result.due.map((due) => due.key)).toEqual([
      'daily:dl-daily:2026-12-30@2026-12-30T20:00',
    ])
    expect(result.due[0]?.text).toBe('【小日子】📌 今天 23:59 截止：高数作业')
  })

  it('和每日汇总同一分钟：合成一条发，条数按提醒条数算', () => {
    const result = run(bj('2026-12-28', '20:00'), {
      notify: quietNotify({
        summary: { enabled: true, time: '20:00' },
      }),
      items: [
        deadlineItem({
          eventId: 'dl1',
          date: '2027-01-01',
          remindMinutes: daily,
        }),
      ],
    })
    expect(result.due.map((item) => item.key)).toEqual([
      'summary:2026-12-28',
      'daily:dl1:2027-01-01@2026-12-28T20:00',
    ])
    expect(result.message).toBe(
      '【小日子】今天没有安排\n📌 4 天后截止：高数作业',
    )
  })

  it('单独把日程某一次改成截止：原来的 15 分钟不当每天提醒；日程遇到大于 1440 不提醒', () => {
    const carried = deadlineItem({
      eventId: 'dl-15',
      date: '2027-01-01',
      remindMinutes: 15,
    })
    const unified = run(bj('2026-12-31', '20:00'), {
      notify: quietNotify(),
      items: [carried],
    })
    expect(unified.due.map((due) => due.key)).toEqual([
      'deadline:dl-15:2027-01-01',
    ])
    const big = run(bj('2026-12-14', '09:05'), {
      notify: quietNotify({ deadline: { enabled: false } }),
      items: [
        eventItem({
          eventId: 'ev-big',
          date: '2026-12-15',
          startTime: '10:00',
          remindMinutes: 1500,
        }),
      ],
    })
    expect(big.due).toEqual([])
  })

  it('当天发过再改到更晚钟点会再发；挪日期同钟点不重发', () => {
    const sentKey = 'daily:dl1:2027-01-01@2026-12-28T20:00'
    const sent = [{ key: sentKey, createdAt: bj('2026-12-28', '20:00') }]
    const movedSameClock = run(bj('2026-12-28', '20:05'), {
      notify: quietNotify(),
      items: [
        deadlineItem({
          eventId: 'dl1',
          originalDate: '2027-01-02',
          date: '2027-01-02',
          remindMinutes: daily,
        }),
      ],
      sentKeys: sent,
    })
    expect(movedSameClock.due).toEqual([])

    const laterClock = run(bj('2026-12-28', '21:00'), {
      notify: quietNotify(),
      items: [
        deadlineItem({
          eventId: 'dl1',
          date: '2027-01-01',
          remindMinutes: encodeDailyReminder(366, '21:00'),
        }),
      ],
      sentKeys: sent,
    })
    expect(laterClock.due.map((due) => due.key)).toEqual([
      'daily:dl1:2027-01-01@2026-12-28T21:00',
    ])
  })
})


describe('开头能自己改、日程和课程分开的文字例子（2026-12-28）', () => {
  const onlyItem = (itemReminder: Partial<Notify['itemReminder']>) =>
    makeNotify({
      summary: { enabled: false },
      deadline: { enabled: false },
      habit: { enabled: false },
      period: { enabled: false },
      itemReminder: { enabled: true, ...itemReminder },
    })
  const eventAt = () => [
    eventItem({
      date: '2026-12-15',
      title: '交材料',
      startTime: '10:00',
      endTime: '10:30',
      remindMinutes: 15,
    }),
  ]
  const textOf = (notify: Notify) =>
    dueByKey(
      run(bj('2026-12-15', '09:45'), { notify, items: eventAt() }),
      'event:ev1:2026-12-15@2026-12-15T10:00-15',
    )?.text

  it('没写过、删掉开头、改成别的开头、以前存的文字，逐项对照', () => {
    expect(textOf(onlyItem({}))).toBe('【小日子】⏰ 15 分钟后：交材料')
    expect(
      textOf(
        onlyItem({
          text: '⏰ {多久}后：{名字}',
          full: true,
          noNote: true,
        }),
      ),
    ).toBe('⏰ 15 分钟后：交材料')
    expect(
      textOf(
        onlyItem({
          text: '小本本 ⏰ {多久}后：{名字}',
          full: true,
          noNote: true,
        }),
      ),
    ).toBe('小本本 ⏰ 15 分钟后：交材料')
    expect(textOf(onlyItem({ text: '别忘了 {名字}' }))).toBe(
      '【小日子】别忘了 交材料',
    )

    // 同一段以前存的文字，新版里删掉开头再存，再打开也没有开头。
    const legacy = parseNotifyTextEntry('itemReminder', '别忘了 {名字}')
    expect(legacy).toEqual({
      text: '【小日子】别忘了 {名字}{备注}',
    })
    const rewritten = resolveNotifyTextEntry(
      'itemReminder',
      '别忘了 {名字}',
      { writeNoNote: true, writeFull: true },
    )
    expect(rewritten).toEqual({
      text: '别忘了 {名字}',
      noNote: true,
      full: true,
    })
    expect(
      parseNotifyTextEntry(
        'itemReminder',
        rewritten.text,
        rewritten.noNote,
        rewritten.full === true,
      ),
    ).toEqual(rewritten)
    expect(textOf(onlyItem(rewritten))).toBe('别忘了 交材料')
  })

  it('只有 {备注} 又没备注时用回默认文字，不发空消息', () => {
    expect(
      textOf(
        onlyItem({
          text: '{备注}',
          full: true,
          noNote: true,
        }),
      ),
    ).toBe('【小日子】⏰ 15 分钟后：交材料')
  })

  it('合成一条：开头只留最前面出现的一个，节日祝福跟汇总下面不带', () => {
    const summaryOnly = (summaryPatch: Partial<Notify['summary']>) =>
      makeNotify({
        summary: { enabled: true, time: '09:45', ...summaryPatch },
        deadline: { enabled: false },
        habit: { enabled: false },
        period: { enabled: false },
        itemReminder: { enabled: true },
      })
    const both = run(bj('2026-12-15', '09:45'), {
      notify: summaryOnly({}),
      items: eventAt(),
    })
    expect(both.message).toBe(
      '【小日子】今天：1 个日程\n⏰ 15 分钟后：交材料',
    )
    expect(both.message?.match(/【小日子】/g)?.length).toBe(1)

    const deletedSummary = run(bj('2026-12-15', '09:45'), {
      notify: summaryOnly({
        text: '今天：{今天的安排}',
        full: true,
      }),
      items: eventAt(),
    })
    expect(deletedSummary.message).toBe(
      '今天：1 个日程\n【小日子】⏰ 15 分钟后：交材料',
    )

    const bothCustom = run(bj('2026-12-15', '09:45'), {
      notify: makeNotify({
        summary: {
          enabled: true,
          time: '09:45',
          text: '小本本汇总',
          full: true,
        },
        deadline: { enabled: false },
        habit: { enabled: false },
        period: { enabled: false },
        itemReminder: {
          enabled: true,
          text: '小本本日程 {名字}',
          full: true,
        },
      }),
      items: eventAt(),
    })
    expect(bothCustom.message).toBe(
      '小本本汇总\n小本本日程 交材料',
    )

    // 节日祝福跟每日汇总下面时不带开头；单独发时带。
    const holiday = bj('2026-12-25', '09:45')
    const withSummary = run(holiday, {
      notify: makeNotify({
        summary: { enabled: true, time: '09:45' },
        deadline: { enabled: false },
        habit: { enabled: false },
        period: { enabled: false },
        itemReminder: { enabled: false },
        wish: { enabled: true, kinds: ['traditional', 'modern'] },
      }),
      userId: 'u-wish-prefix',
      items: [],
    })
    const wishLine = withSummary.due.find((item) => item.key.startsWith('wish:'))
    expect(wishLine?.text.startsWith('【小日子】')).toBe(false)
    expect(withSummary.message?.match(/【小日子】/g)?.length).toBe(1)

    const alone = run(holiday, {
      notify: makeNotify({
        summary: { enabled: false, time: '09:45' },
        deadline: { enabled: false },
        habit: { enabled: false },
        period: { enabled: false },
        itemReminder: { enabled: false },
        wish: { enabled: true, kinds: ['traditional', 'modern'] },
      }),
      userId: 'u-wish-prefix',
      items: [],
    })
    expect(alone.message?.startsWith('【小日子】')).toBe(true)
    expect(alone.message?.match(/【小日子】/g)?.length).toBe(1)
  })

  it('课程默认文字、字段、去掉 {备注}', () => {
    expect(
      renderCourseReminderText('大学英语', '@B205', '15 分钟', '15 分钟后', undefined),
    ).toBe('【小日子】⏰ 15 分钟后：大学英语 @B205')
    expect(
      renderCourseReminderText(
        '大学英语',
        '@B205',
        '15 分钟',
        '15 分钟后',
        '【小日子】去{地点}上{名字} {备注}',
      ),
    ).toBe('【小日子】去@B205上大学英语')
  })
})

describe('每天提醒：截止过了就不再补发', () => {
  it('截止当天 12:00、每天 11:55，12:04 才跑不再发；11:55 正常发', () => {
    const daily = encodeDailyReminder(366, '11:55')
    const item = deadlineItem({
      eventId: 'dl-past',
      date: '2026-12-15',
      startTime: '12:00',
      remindMinutes: daily,
    })
    const notify = makeNotify({
      summary: { enabled: false },
      deadline: { enabled: false },
      habit: { enabled: false },
      period: { enabled: false },
      itemReminder: { enabled: false },
    })
    const onTime = run(bj('2026-12-15', '11:55'), {
      notify,
      items: [item],
    })
    expect(onTime.due.map((entry) => entry.key)).toEqual([
      'daily:dl-past:2026-12-15@2026-12-15T11:55',
    ])
    const late = run(bj('2026-12-15', '12:04'), {
      notify,
      items: [item],
    })
    expect(late.due).toEqual([])
  })
})


describe('每天提醒弹窗和定时任务同一个判断（随机 1000 组）', () => {
  it('弹窗写的从哪天、共几条，逐分钟按定时任务的判断算出来一模一样', () => {
    const rng = mulberry32(0x1a16d417)
    const MINUTE_MS = 60 * 1000
    const formatTime = (minutes: number): string =>
      `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(
        minutes % 60,
      ).padStart(2, '0')}`
    const zones = ['Asia/Shanghai', 'America/Los_Angeles'] as const
    const base = Date.parse('2026-12-20T00:00:00Z')
    let compared = 0
    for (let group = 0; group < 1000; group += 1) {
      const timeZone = pick(rng, zones)
      const startDays = pick(rng, [3, 7, 366] as const)
      const dailyMinute = randomInt(rng, 0, 1439)
      const value = startDays * 1440 + dailyMinute
      const deadlineMinute = pick(rng, [
        0,
        11 * 60,
        11 * 60 + 55,
        12 * 60,
        20 * 60,
        23 * 60 + 59,
      ])
      const deadlineTime = formatTime(deadlineMinute)
      const now = base + randomInt(rng, 0, 15 * 1440) * MINUTE_MS
      const todayDate = zonedLocalDate(now, timeZone)
      const deadlineDate = addDays(todayDate, randomInt(rng, -1, 3))
      const notify = makeNotify({
        summary: { enabled: false },
        deadline: { enabled: false, time: '20:00' },
        itemReminder: { enabled: false },
        habit: { enabled: false },
        period: { enabled: false },
        backup: { enabled: false },
        holiday: { enabled: false },
        wish: { enabled: false },
        tz: timeZone,
      })
      const item = deadlineItem({
        eventId: `dl-rand-${group}`,
        originalDate: deadlineDate,
        date: deadlineDate,
        title: '随机截止',
        startTime: deadlineTime,
        remindMinutes: value,
      })
      const schedule = dailyReminderSchedule({
        deadlineDate,
        deadlineTime,
        value,
        now,
        timeZone,
      })

      const sent = new Set<string>()
      const observed: string[] = []
      const nowFloor = Math.floor(now / MINUTE_MS) * MINUTE_MS
      const lastDate =
        deadlineDate >= todayDate ? deadlineDate : todayDate
      let cursorDate = todayDate
      while (cursorDate <= lastDate) {
        const dueAt = dailyReminderDueAt(
          cursorDate,
          formatTime(dailyMinute),
          timeZone,
        )
        const windowStart = Math.max(nowFloor, dueAt)
        const windowEnd = dueAt + 10 * MINUTE_MS
        if (windowStart <= windowEnd) {
          for (
            let minute = windowStart;
            minute <= windowEnd;
            minute += MINUTE_MS
          ) {
            const result = computeReminders({
              now: minute,
              notify,
              items: [item],
              sentKeys: sent,
            })
            for (const entry of result.due) {
              sent.add(entry.key)
              const parsed = parseDailyReminderKey(entry.key)
              if (parsed !== null) observed.push(parsed.sendDate)
            }
            for (const key of result.skipped) sent.add(key)
          }
        }
        cursorDate = addDays(cursorDate, 1)
      }
      compareSchedule(group, schedule.dates, schedule.firstDate, schedule.count, observed)
      compared += 1
    }
    expect(compared).toBe(1000)
  }, 30_000)

  function compareSchedule(
    group: number,
    expectedDates: readonly string[],
    expectedFirst: string | null,
    expectedCount: number,
    observed: readonly string[],
  ): void {
    const actual = [...new Set(observed)].sort()
    if (
      JSON.stringify(actual) !== JSON.stringify(expectedDates) ||
      (actual[0] ?? null) !== expectedFirst ||
      actual.length !== expectedCount
    ) {
      throw new Error(
        `组 ${group}：弹窗 ${JSON.stringify(expectedDates)}（从 ${expectedFirst} 起 ${expectedCount} 条），定时任务 ${JSON.stringify(actual)}`,
      )
    }
  }
})
