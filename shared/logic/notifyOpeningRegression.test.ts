// 新旧对照：没改过文字的用户，默认设置下收到和改之前一字不差。
import { describe, expect, it } from 'vitest'
import { DEFAULT_NOTIFY, type Notify } from '../schemas/notify.ts'
import { computeReminders } from './reminders.ts'
import type { CalendarItem } from './calendarItems.ts'
import { composePushText, buildPushPayload } from './pushText.ts'
import { NOTIFY_TEXT_META } from './notifyText.ts'
import { pickWishForDate } from './wish.ts'

const PREFIX = '【小日子】'
function bj(date: string, time: string): number {
  return Date.parse(`${date}T${time}:00+08:00`)
}
function item(patch: Partial<CalendarItem> = {}): CalendarItem {
  return {
    eventId: 'ev1',
    originalDate: '2026-12-15',
    date: '2026-12-15',
    kind: 'event',
    title: '交材料',
    note: '',
    categoryId: null,
    allDay: false,
    startTime: '10:00',
    endTime: '10:30',
    remindMinutes: 15,
    completed: false,
    recurring: false,
    ...patch,
  }
}
function notify(patch: Partial<Notify> = {}): Notify {
  return { ...DEFAULT_NOTIFY, ...patch }
}

describe('旧用户收到的文字一个字不差', () => {
  it('汇总、截止、日程、节日祝福、合并', () => {
    expect(
      NOTIFY_TEXT_META.summary.defaultText.startsWith(PREFIX),
    ).toBe(true)
    const summary = computeReminders({
      now: bj('2026-12-15', '07:30'),
      notify: notify(),
      items: [],
    })
    expect(summary.message).toBe('【小日子】今天没有安排')

    const deadline = computeReminders({
      now: bj('2026-12-15', '20:00'),
      notify: notify({ summary: { enabled: false, time: '07:30' } }),
      items: [
        item({
          eventId: 'dl1',
          kind: 'deadline',
          title: '高数作业',
          note: '写在第 3 页',
          startTime: null,
          endTime: null,
          remindMinutes: null,
          date: '2026-12-16',
          originalDate: '2026-12-16',
        }),
      ],
    })
    expect(deadline.message).toBe(
      '【小日子】📌 明天截止：高数作业\n写在第 3 页',
    )

    const event = computeReminders({
      now: bj('2026-12-15', '09:45'),
      notify: notify({
        summary: { enabled: false, time: '07:30' },
        deadline: { enabled: false, daysBefore: 1, time: '20:00' },
        habit: { enabled: false, time: '21:00' },
        period: { enabled: false, daysBefore: 2 },
      }),
      items: [item({ note: '带身份证和两张照片' })],
    })
    expect(event.message).toBe(
      '【小日子】⏰ 15 分钟后：交材料\n带身份证和两张照片',
    )

    const merged = computeReminders({
      now: bj('2026-12-15', '07:30'),
      notify: notify({
        deadline: { enabled: false, daysBefore: 1, time: '20:00' },
        habit: { enabled: false, time: '21:00' },
        period: { enabled: false, daysBefore: 2 },
      }),
      items: [item({ startTime: '07:45', endTime: '08:45' })],
    })
    expect(merged.message).toBe(
      '【小日子】今天：1 个日程\n⏰ 15 分钟后：交材料',
    )

    const wish = pickWishForDate('u1', '2026-12-25', {
      kinds: ['traditional', 'modern'],
      solo: false,
    })
    expect(wish).not.toBeNull()
    const withWish = computeReminders({
      now: bj('2026-12-25', '07:30'),
      notify: notify({
        deadline: { enabled: false, daysBefore: 1, time: '20:00' },
        habit: { enabled: false, time: '21:00' },
        period: { enabled: false, daysBefore: 2 },
        wish: { enabled: true, kinds: ['traditional', 'modern'] },
      }),
      items: [],
      userId: 'u1',
    })
    expect(withWish.message).toBe(
      `【小日子】今天没有安排\n${wish?.text ?? ''}`,
    )
  })

  it('超过 1500 字、还有 N 条、Server酱标题正文', () => {
    const lines = Array.from(
      { length: 20 },
      (_, index) => `${String(index + 1).padStart(2, '0')}-${'x'.repeat(98)}`,
    ).map((line, index) => (index === 0 ? `${PREFIX}${line}` : line))
    expect(composePushText(lines)).toEqual({
      ok: true,
      text: `${lines.slice(0, 14).join('\n')}\n还有 6 条，打开小日子看`,
    })

    const single = computeReminders({
      now: bj('2026-12-15', '07:30'),
      notify: notify(),
      items: [],
    })
    expect(single.message).toBe('【小日子】今天没有安排')
    const payload = buildPushPayload({
      title: single.message ?? '',
      lines: [],
    })
    expect(payload).toEqual({
      ok: true,
      title: '【小日子】今天没有安排',
      desp: '',
    })
  })
})
