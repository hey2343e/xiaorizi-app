import { describe, expect, it } from 'vitest'
import {
  dailyOffSubtitle,
  dailyOnSubtitle,
  dailySheetSubtitle,
  dailyWechatPreview,
  deadlineRepeatSubtitle,
  deadlineToDailyPrompt,
  canConvertDeadlineToDaily,
  dailySettingsFromValue,
  encodeDailySettings,
  dailyDayLabel,
} from './deadlineDaily.ts'
import { blankEventForm, type EventFormState } from './eventForm.ts'
import { dailyReminderSchedule } from '../../../shared/logic/dailyReminder.ts'
import type { Notify } from '../../../shared/schemas/index.ts'
import { DEFAULT_NOTIFY } from '../../../shared/schemas/index.ts'

const TZ = 'Asia/Shanghai'
const NOW = Date.parse('2026-12-28T14:00:00+08:00')
const DEADLINE = '2027-01-01'
const DEADLINE_TIME = '23:59'

function deadlineForm(patch: Partial<EventFormState> = {}): EventFormState {
  const base = blankEventForm({
    date: DEADLINE,
    today: '2026-12-28',
    now: NOW,
    timeZone: TZ,
    categoryId: null,
    kind: 'deadline',
  })
  return {
    ...base,
    title: '高数作业',
    deadlineTime: DEADLINE_TIME,
    ...patch,
  }
}

function scheduleFor(
  form: EventFormState,
  now = NOW,
  timeZone = TZ,
) {
  return dailyReminderSchedule({
    deadlineDate: form.date,
    deadlineTime: form.deadlineTime,
    value: form.deadlineRemindMinutes,
    now,
    timeZone,
  })
}

function notifyWith(patch: Partial<Notify> = {}): Notify {
  return { ...DEFAULT_NOTIFY, ...patch }
}

describe('每天提醒开关的小字', () => {
  it('关着时照消息提醒里现在设的天数和时间写', () => {
    const notify = notifyWith({
      deadline: { enabled: true, daysBefore: 1, time: '20:00' },
    })
    expect(dailyOffSubtitle(notify)).toBe('关着时，提前 1 天 20:00 提醒一次')
    expect(
      dailyOffSubtitle(
        notifyWith({
          deadline: { enabled: true, daysBefore: 3, time: '19:15' },
        }),
      ),
    ).toBe('关着时，提前 3 天 19:15 提醒一次')
    expect(dailyOffSubtitle(null)).toBe('关着时，提前 1 天 20:00 提醒一次')
  })

  it('消息提醒里关了写关着时不会提醒', () => {
    expect(
      dailyOffSubtitle(
        notifyWith({
          deadline: { enabled: false, daysBefore: 1, time: '20:00' },
        }),
      ),
    ).toBe('关着时不会提醒')
  })

  it('开着时共几条、只剩一条、重复的、全部提醒关着、一条都发不了', () => {
    const form = deadlineForm({ deadlineRemindMinutes: 366 * 1440 + 1200 })
    expect(
      dailyOnSubtitle({
        form,
        notify: notifyWith(),
        schedule: scheduleFor(form),
      }),
    ).toBe('从今天到 1月1日，共 5 条，勾了完成就停')

    const lateNow = Date.parse('2026-12-28T21:00:00+08:00')
    const one = deadlineForm({
      date: '2026-12-29',
      deadlineTime: '23:59',
      deadlineRemindMinutes: 366 * 1440 + 1200,
    })
    expect(
      dailyOnSubtitle({
        form: one,
        notify: notifyWith(),
        schedule: scheduleFor(one, lateNow),
      }),
    ).toBe('只有明天这一条，勾了完成就停')

    const later = deadlineForm({
      date: '2027-01-10',
      deadlineTime: '12:00',
      deadlineRemindMinutes: 3 * 1440 + 1200,
    })
    expect(
      dailyOnSubtitle({
        form: later,
        notify: notifyWith(),
        schedule: scheduleFor(later),
      }),
    ).toBe('从1月7日到 1月9日，共 3 条，勾了完成就停')

    const repeat = deadlineForm({
      deadlineRemindMinutes: 366 * 1440 + 1200,
      repeat: { type: 'daily' },
    })
    expect(
      dailyOnSubtitle({
        form: repeat,
        notify: notifyWith(),
        schedule: scheduleFor(repeat),
      }),
    ).toBe('每次截止前都这样提醒，勾了这次就停，等下一次')

    expect(
      dailyOnSubtitle({
        form,
        notify: notifyWith({ master: false }),
        schedule: scheduleFor(form),
      }),
    ).toBe('「全部提醒」关着，现在不会发')

    const none = deadlineForm({
      date: '2026-12-29',
      deadlineTime: '12:00',
      deadlineRemindMinutes: 366 * 1440 + 12 * 60,
    })
    expect(
      dailyOnSubtitle({
        form: none,
        notify: notifyWith(),
        schedule: scheduleFor(none, Date.parse('2026-12-28T13:00:00+08:00')),
      }),
    ).toBe('到截止前没有能提醒的时间了，换个早点的钟点')
  })
})

describe('每天提醒弹窗里的小字和微信里会看到', () => {
  it('钟点不早于截止钟点时，后面接上那天不发', () => {
    const form = deadlineForm({
      deadlineTime: '12:00',
      deadlineRemindMinutes: 366 * 1440 + 1200,
    })
    expect(
      dailySheetSubtitle({
        form,
        notify: notifyWith(),
        schedule: scheduleFor(form),
      }),
    ).toBe(
      '从今天到 12月31日，共 4 条，勾了完成就停。1月1日 12:00 就截止了，那天不发',
    )
  })

  it('钟点早于截止钟点、重复、一条都发不了时都不接那句', () => {
    const early = deadlineForm({
      deadlineTime: '23:59',
      deadlineRemindMinutes: 366 * 1440 + 1200,
    })
    expect(
      dailySheetSubtitle({
        form: early,
        notify: notifyWith(),
        schedule: scheduleFor(early),
      }),
    ).toBe('从今天到 1月1日，共 5 条，勾了完成就停')
    const repeat = { ...early, repeat: { type: 'weekly' as const } }
    expect(
      dailySheetSubtitle({
        form: repeat,
        notify: notifyWith(),
        schedule: scheduleFor(repeat),
      }),
    ).toBe('每次截止前都这样提醒，勾了这次就停，等下一次')
    const none = deadlineForm({
      date: '2026-12-29',
      deadlineTime: '12:00',
      deadlineRemindMinutes: 366 * 1440 + 12 * 60,
    })
    expect(
      dailySheetSubtitle({
        form: none,
        notify: notifyWith(),
        schedule: scheduleFor(none, Date.parse('2026-12-28T13:00:00+08:00')),
      }),
    ).toBe('到截止前没有能提醒的时间了，换个早点的钟点')
  })

  it('微信里会看到写第一条真的会发的文字，带固定开头和备注', () => {
    const form = deadlineForm({
      note: '写在第 3 页',
      deadlineRemindMinutes: 366 * 1440 + 1200,
    })
    expect(
      dailyWechatPreview({
        form,
        notify: notifyWith(),
        schedule: scheduleFor(form),
      }),
    ).toBe('【小日子】📌 4 天后截止：高数作业\n写在第 3 页')
  })

  it('用户删掉开头、只剩 {备注}、换行时都照用户写的显示，不多加开头', () => {
    const form = deadlineForm({
      note: '写在第 3 页',
      deadlineRemindMinutes: 366 * 1440 + 1200,
    })
    const schedule = scheduleFor(form)
    const notifyText = (text: string) =>
      notifyWith({
        deadline: {
          enabled: true,
          daysBefore: 1,
          time: '20:00',
          text,
          full: true,
        },
      })
    expect(
      dailyWechatPreview({
        form,
        notify: notifyText('记得{几天后}：{名字}'),
        schedule,
      }),
    ).toBe('记得4 天后：高数作业')
    expect(
      dailyWechatPreview({
        form,
        notify: notifyText('{备注}'),
        schedule,
      }),
    ).toBe('写在第 3 页')
    expect(
      dailyWechatPreview({
        form,
        notify: notifyText('第一行\n第二行'),
        schedule,
      }),
    ).toBe('第一行\n第二行')
    const noNote = deadlineForm({
      deadlineRemindMinutes: 366 * 1440 + 1200,
    })
    expect(
      dailyWechatPreview({
        form: noNote,
        notify: notifyText('{备注}'),
        schedule: scheduleFor(noNote),
      }),
    ).toBe('【小日子】📌 4 天后截止：高数作业')
  })

  it('自己写过的截止文字也用上；没标题写「这件事」；一条都发不了不显示卡片', () => {
    const form = deadlineForm({
      title: '  ',
      deadlineRemindMinutes: 366 * 1440 + 1200,
    })
    expect(
      dailyWechatPreview({
        form,
        notify: notifyWith({
          deadline: {
            enabled: true,
            daysBefore: 1,
            time: '20:00',
            text: '【小日子】记得{几天后}要交：{名字}',
          },
        }),
        schedule: scheduleFor(form),
      }),
    ).toBe('【小日子】记得4 天后要交：这件事')
    const none = deadlineForm({
      date: '2026-12-29',
      deadlineTime: '12:00',
      deadlineRemindMinutes: 366 * 1440 + 12 * 60,
    })
    expect(
      dailyWechatPreview({
        form: none,
        notify: notifyWith(),
        schedule: scheduleFor(none, Date.parse('2026-12-28T13:00:00+08:00')),
      }),
    ).toBeNull()
  })
})

describe('弹窗的条数、从哪天、微信里会看到和定时任务同一个判断', () => {
  it('今天 20:05 新加、每天 20:00、现在就开始：今天算进去，从今天起共 3 条', () => {
    const now = Date.parse('2026-12-28T20:05:00+08:00')
    const form = deadlineForm({
      date: '2026-12-30',
      deadlineTime: '23:59',
      deadlineRemindMinutes: 366 * 1440 + 1200,
    })
    const schedule = scheduleFor(form, now)
    expect(schedule.firstDate).toBe('2026-12-28')
    expect(schedule.count).toBe(3)
    expect(
      dailyOnSubtitle({ form, notify: notifyWith(), schedule }),
    ).toBe('从今天到 12月30日，共 3 条，勾了完成就停')
    expect(
      dailyWechatPreview({ form, notify: notifyWith(), schedule }),
    ).toBe('【小日子】📌 2 天后截止：高数作业')
  })

  it('截止当天 11:55 提醒、12:04 才看：截止过了今天不算，也不能补发', () => {
    const now = Date.parse('2026-12-28T12:04:00+08:00')
    const form = deadlineForm({
      date: '2026-12-28',
      deadlineTime: '12:00',
      deadlineRemindMinutes: 366 * 1440 + 11 * 60 + 55,
    })
    const schedule = scheduleFor(form, now)
    expect(schedule.firstDate).toBeNull()
    expect(schedule.count).toBe(0)
    expect(
      dailyOnSubtitle({ form, notify: notifyWith(), schedule }),
    ).toBe('到截止前没有能提醒的时间了，换个早点的钟点')
    expect(
      dailyWechatPreview({ form, notify: notifyWith(), schedule }),
    ).toBeNull()
  })
})

describe('默认设置、改重复和重复截止', () => {
  it('默认现在就开始、20:00；编码解码回来还在', () => {
    expect(dailySettingsFromValue(null)).toEqual({
      start: 'now',
      time: '20:00',
    })
    const value = encodeDailySettings({ start: '7', time: '08:30' })
    expect(dailySettingsFromValue(value)).toEqual({
      start: '7',
      time: '08:30',
    })
  })

  it('今天、明天、别的日子写日期', () => {
    expect(dailyDayLabel('2026-12-28', '2026-12-28')).toBe('今天')
    expect(dailyDayLabel('2026-12-29', '2026-12-28')).toBe('明天')
    expect(dailyDayLabel('2026-12-30', '2026-12-28')).toBe('12月30日')
  })

  it('重复截止的小字和改成每天提醒的卡片', () => {
    expect(deadlineRepeatSubtitle('2027-01-01', '每天')).toBe(
      '1月1日截止一次，之后每天都有一个新的截止',
    )
    expect(deadlineToDailyPrompt('2027-01-01')).toBe(
      '只是想在 1月1日 之前，每天提醒你一次？',
    )
    expect(canConvertDeadlineToDaily('daily', null)).toBe(true)
    expect(canConvertDeadlineToDaily('custom', 'day')).toBe(true)
    expect(canConvertDeadlineToDaily('custom', 'week')).toBe(false)
    expect(canConvertDeadlineToDaily('none', null)).toBe(false)
    expect(canConvertDeadlineToDaily('weekly', null)).toBe(false)
  })
})
