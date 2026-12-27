// 随机对照：便宜的预筛和「全部展开再算」对着跑，要发的一条不能漏。
import { describe, expect, it } from 'vitest'
import {
  DEFAULT_NOTIFY,
  type Notify,
} from '../../shared/schemas/notify.ts'
import {
  expandCalendar,
  type CalendarEventSource,
  type CalendarOverrideSource,
} from '../../shared/logic/calendarItems.ts'
import {
  computeReminders,
  reminderDateRange,
} from '../../shared/logic/reminders.ts'
import type { RecurrenceRule } from '../../shared/logic/recurrence.ts'
import { shiftLocalDate } from '../../shared/logic/timezone.ts'
import {
  clockDiff,
  deadlineCandidatePossible,
  evaluateItemPrefilter,
  holidayCandidateKeys,
  localClock,
  isDstAround,
  summaryCandidateKeys,
  type PrefilterEventRow,
} from './reminders.ts'

function mulberry32(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function int(random: () => number, min: number, max: number): number {
  return min + Math.floor(random() * (max - min + 1))
}

function pick<T>(random: () => number, values: readonly T[]): T {
  return values[int(random, 0, values.length - 1)]
}

function timeFromMinutes(total: number): string {
  const mod = ((total % 1440) + 1440) % 1440
  return `${String(Math.floor(mod / 60)).padStart(2, '0')}:${String(
    mod % 60,
  ).padStart(2, '0')}`
}

const TIMED_REMINDS = [0, 5, 15, 30, 60, 1440] as const
const ALL_DAY_REMINDS = [-1439, -480, 0, 240, 480, 1440] as const
const TIME_ZONES = [
  'Asia/Shanghai',
  'America/Los_Angeles',
  'Pacific/Auckland',
] as const

function makeNotify(random: () => number, nowMin: number): Notify {
  const summaryTime =
    random() < 0.6 ? timeFromMinutes(nowMin) : timeFromMinutes(int(random, 0, 1439))
  const deadlineTime =
    random() < 0.5 ? timeFromMinutes(nowMin) : timeFromMinutes(int(random, 0, 1439))
  return {
    ...DEFAULT_NOTIFY,
    summary: { enabled: random() < 0.85, time: summaryTime },
    deadline: {
      enabled: random() < 0.8,
      daysBefore: pick(random, [1, 2, 3, 7]),
      time: deadlineTime,
    },
    itemReminder: { enabled: random() < 0.9 },
    holiday: { enabled: random() < 0.5 },
    tz: pick(random, TIME_ZONES),
  }
}

describe('便宜预筛随机对照：可以多算，不能漏发', () => {
  it('固定种子 160 组，每一组里要发的提醒都被便宜判断判为可能', () => {
    let dueTotal = 0
    let itemDue = 0
    let deadlineDue = 0
    let summaryDue = 0
    let holidayDue = 0
    for (let seed = 1; seed <= 160; seed += 1) {
      const random = mulberry32(seed * 7919)
      const specialNow =
        seed === 1
          ? Date.parse('2027-03-14T10:30:00Z')
          : seed === 2
            ? Date.parse('2027-11-07T08:30:00Z')
            : null
      const now =
        specialNow ??
        Date.parse('2026-11-01T00:00:00Z') +
          int(random, 0, 420 * 1440) * 60_000 +
          int(random, 0, 59) * 1000
      const tzGuess = pick(random, TIME_ZONES)
      const draftClock = localClock(now, tzGuess)
      const notify = makeNotify(random, draftClock.nowMin)
      const clock = localClock(now, notify.tz)
      const dstAround = isDstAround(now, notify.tz)
      const today = clock.date
      const deadlineMinutes =
        Number(notify.deadline.time.slice(0, 2)) * 60 +
        Number(notify.deadline.time.slice(3, 5))

      const events: CalendarEventSource[] = []
      const overrides: CalendarOverrideSource[] = []
      const reminderRows: PrefilterEventRow[] = []
      let nextId = 0
      const addEvent = (
        event: Partial<CalendarEventSource> &
          Pick<CalendarEventSource, 'date'>,
        eventOverrides: CalendarOverrideSource[] = [],
      ): void => {
        nextId += 1
        const id = event.id ?? `e${nextId}`
        const allDay = event.allDay ?? false
        const startTime = allDay
          ? (event.startTime ?? null)
          : (event.startTime ?? '10:00')
        const remindMinutes =
          event.remindMinutes === undefined
            ? null
            : event.remindMinutes
        const rule: RecurrenceRule = event.rule ?? { type: 'none' }
        const source: CalendarEventSource = {
          id,
          kind: event.kind ?? 'event',
          title: event.title ?? `日程${nextId}`,
          note: '',
          categoryId: null,
          date: event.date,
          allDay,
          startTime,
          endTime: event.endTime ?? (allDay ? null : '11:00'),
          remindMinutes,
          rule,
          completedAt: event.completedAt ?? null,
        }
        events.push(source)
        const fullOverrides = eventOverrides.map((override) => ({
          ...override,
          eventId: id,
        }))
        overrides.push(...fullOverrides)
        const ruleType = rule.type === 'rrule' ? 'rrule' : 'none'
        const hasRemindPatch = fullOverrides.some(
          (override) =>
            override.action === 'modify' &&
            typeof override.patch === 'object' &&
            override.patch !== null &&
            Object.prototype.hasOwnProperty.call(
              override.patch,
              'remindMinutes',
            ) &&
            (override.patch as Record<string, unknown>).remindMinutes !==
              undefined &&
            (override.patch as Record<string, unknown>).remindMinutes !==
              null,
        )
        if (remindMinutes === null && !hasRemindPatch) return
        reminderRows.push({
          row_type: 'e',
          user_id: 'u',
          id,
          kind: source.kind,
          date: source.date,
          all_day: allDay ? 1 : 0,
          start_time: startTime,
          remind_minutes: remindMinutes,
          rule_type: ruleType,
          event_id: null,
          occurrence_date: null,
          action: null,
          patch: null,
        })
        for (const override of fullOverrides) {
          reminderRows.push({
            row_type: 'o',
            user_id: 'u',
            id: null,
            kind: null,
            date: null,
            all_day: null,
            start_time: null,
            remind_minutes: null,
            rule_type: null,
            event_id: id,
            occurrence_date: override.occurrenceDate,
            action: override.action,
            patch:
              typeof override.patch === 'string'
                ? override.patch
                : JSON.stringify(override.patch ?? {}),
          })
        }
      }

      // 故意放几条正好到点的：一次日程、一次单次改时间、一次截止、一次汇总。
      if (random() < 0.7) {
        const remind = pick(random, TIMED_REMINDS.filter((v) => v <= 60))
        const startMinutes = (clock.nowMin + remind) % 1440
        const shift = startMinutes - remind < 0 ? 1 : 0
        addEvent({
          title: '到点日程',
          date: shiftLocalDate(today, shift),
          startTime: timeFromMinutes(startMinutes),
          remindMinutes: remind,
        })
      }
      if (random() < 0.5) {
        const remind = pick(random, [5, 15, 30])
        const startMinutes = (clock.nowMin + remind) % 1440
        const baseDate = shiftLocalDate(today, random() < 0.5 ? 0 : 1)
        addEvent(
          {
            title: '改时间日程',
            date: baseDate,
            startTime: timeFromMinutes((startMinutes + 180) % 1440),
            remindMinutes: remind,
            rule: {
              type: 'rrule',
              rrule: 'FREQ=DAILY',
            },
          },
          [
            {
              eventId: '',
              occurrenceDate: baseDate,
              action: 'modify',
              patch: {
                startTime: timeFromMinutes(startMinutes),
                endTime: timeFromMinutes((startMinutes + 30) % 1440),
              },
            },
          ],
        )
      }
      if (notify.deadline.enabled && random() < 0.6) {
        addEvent({
          kind: 'deadline',
          title: '到点截止',
          date: shiftLocalDate(today, notify.deadline.daysBefore),
          startTime: null,
          endTime: null,
          remindMinutes: null,
        })
      }
      const randomCount = int(random, 1, 8)
      for (let i = 0; i < randomCount; i += 1) {
        const allDay = random() < 0.25
        const remindMinutes = allDay
          ? pick(random, ALL_DAY_REMINDS)
          : pick(random, TIMED_REMINDS)
        const date = shiftLocalDate(today, int(random, -3, 4))
        const recurring = random() < 0.4
        const weekday = new Date(`${date}T00:00:00Z`).getUTCDay()
        const dayCode = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'][
          weekday
        ]
        const rule: RecurrenceRule = recurring
          ? {
              type: 'rrule',
              rrule:
                random() < 0.5
                  ? 'FREQ=DAILY'
                  : `FREQ=WEEKLY;BYDAY=${dayCode}`,
            }
          : { type: 'none' }
        const startMinutes = int(random, 0, 1439)
        const overrideList: CalendarOverrideSource[] = []
        if (recurring && random() < 0.5) {
          const occurrenceDate = date
          const action = random() < 0.25 ? 'cancel' : 'modify'
          const patch: Record<string, unknown> = {}
          if (action === 'modify') {
            if (random() < 0.5) {
              patch.startTime = timeFromMinutes(int(random, 0, 1439))
              patch.endTime = timeFromMinutes(int(random, 0, 1439))
            }
            if (random() < 0.4) {
              patch.remindMinutes = pick(random, TIMED_REMINDS)
            }
            if (random() < 0.3) {
              patch.date = shiftLocalDate(date, int(random, 1, 5))
            }
            if (random() < 0.2) {
              patch.allDay = true
            }
          }
          overrideList.push({
            eventId: '',
            occurrenceDate,
            action,
            patch,
            completedAt:
              random() < 0.2 ? '2026-12-01T00:00:00Z' : null,
          })
        }
        addEvent(
          {
            kind: random() < 0.25 ? 'deadline' : 'event',
            date,
            allDay,
            startTime: allDay ? null : timeFromMinutes(startMinutes),
            endTime: allDay
              ? null
              : timeFromMinutes((startMinutes + 60) % 1440),
            remindMinutes:
              random() < 0.8 ? remindMinutes : null,
            rule,
          },
          overrideList,
        )
      }

      const range = reminderDateRange(now, notify)
      const items = expandCalendar(
        events,
        overrides,
        range.from,
        range.to,
      )
      const result = computeReminders({ now, notify, items })
      const summaryKeys = summaryCandidateKeys(notify, clock, dstAround)
      const holidayKeys = holidayCandidateKeys(notify, clock)
      const deadlinePossible = deadlineCandidatePossible(
        notify,
        clock,
        dstAround,
      )
      const itemPrefilter = evaluateItemPrefilter(
        reminderRows,
        clock,
        dstAround,
      )
      for (const item of result.due) {
        dueTotal += 1
        if (item.kind === 'summary') {
          summaryDue += 1
          expect(
            summaryKeys,
            `seed=${seed} 汇总漏了 ${item.key}`,
          ).toContain(item.key)
        } else if (item.kind === 'holiday') {
          holidayDue += 1
          expect(
            holidayKeys,
            `seed=${seed} 节假日漏了 ${item.key}`,
          ).toContain(item.key)
        } else if (item.kind === 'deadline') {
          deadlineDue += 1
          expect(
            deadlinePossible,
            `seed=${seed} 截止漏了 ${item.key} ` +
              `now=${clock.date} ${clock.nowMin} deadline=${deadlineMinutes} diff=${clockDiff(clock.nowMin, deadlineMinutes)}`,
          ).toBe(true)
        } else if (item.kind === 'event') {
          itemDue += 1
          expect(
            itemPrefilter.possible,
            `seed=${seed} 单独提醒漏了 ${item.key}`,
          ).toBe(true)
        }
      }
    }
    expect(dueTotal).toBeGreaterThan(50)
    expect(itemDue).toBeGreaterThan(10)
    expect(deadlineDue).toBeGreaterThan(5)
    expect(summaryDue).toBeGreaterThan(20)
    expect(holidayDue).toBeGreaterThanOrEqual(0)
  })
})
