import { z } from 'zod'
import { isValidTimeString } from '../logic/dateTime.ts'
import { asRecord } from './parse.ts'

/** 提醒设置中表示时间的字段，格式复用 dateTime 的 HH:mm 规则。 */
export const notifyTimeSchema = z
  .string()
  .refine(isValidTimeString, { message: '时间格式应为 HH:mm' })

const daysBeforeSchema = z.number().int().min(1).max(30)

const switchOnlySchema = z.object({ enabled: z.boolean() }).strict()

export const notifySchema = z
  .object({
    master: z.boolean(),
    summary: z
      .object({
        enabled: z.boolean(),
        time: notifyTimeSchema,
      })
      .strict(),
    deadline: z
      .object({
        enabled: z.boolean(),
        daysBefore: daysBeforeSchema,
        time: notifyTimeSchema,
      })
      .strict(),
    itemReminder: switchOnlySchema,
    habit: z
      .object({
        enabled: z.boolean(),
        time: notifyTimeSchema,
      })
      .strict(),
    period: z
      .object({
        enabled: z.boolean(),
        daysBefore: daysBeforeSchema,
      })
      .strict(),
    backup: switchOnlySchema,
    holiday: switchOnlySchema,
    system: switchOnlySchema,
  })
  .strict()

export type Notify = z.infer<typeof notifySchema>

/** 默认值取自 docs/01 第 0.6 节与 docs/07 第 5.5 节。 */
export const DEFAULT_NOTIFY: Notify = {
  master: true,
  summary: { enabled: true, time: '07:30' },
  deadline: { enabled: true, daysBefore: 1, time: '20:00' },
  itemReminder: { enabled: true },
  habit: { enabled: true, time: '21:00' },
  period: { enabled: true, daysBefore: 2 },
  backup: { enabled: true },
  holiday: { enabled: true },
  system: { enabled: true },
}

function boolOr(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback
}

function timeOr(value: unknown, fallback: string): string {
  return typeof value === 'string' && isValidTimeString(value) ? value : fallback
}

function daysBeforeOr(value: unknown, fallback: number): number {
  return typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= 1 &&
    value <= 30
    ? value
    : fallback
}

function parseSwitch(raw: Record<string, unknown> | null, enabled: boolean) {
  if (!raw) return { enabled }
  return { enabled: boolOr(raw.enabled, enabled) }
}

/** 读取容错：缺失字段用默认值补上，某一项损坏只退回该项的默认值。 */
export function parseNotify(raw: unknown): Notify {
  const record = asRecord(raw)
  if (!record) {
    return JSON.parse(JSON.stringify(DEFAULT_NOTIFY)) as Notify
  }
  const summary = asRecord(record.summary)
  const deadline = asRecord(record.deadline)
  const habit = asRecord(record.habit)
  const period = asRecord(record.period)
  return {
    master: boolOr(record.master, DEFAULT_NOTIFY.master),
    summary: {
      enabled: boolOr(summary?.enabled, DEFAULT_NOTIFY.summary.enabled),
      time: timeOr(summary?.time, DEFAULT_NOTIFY.summary.time),
    },
    deadline: {
      enabled: boolOr(deadline?.enabled, DEFAULT_NOTIFY.deadline.enabled),
      daysBefore: daysBeforeOr(
        deadline?.daysBefore,
        DEFAULT_NOTIFY.deadline.daysBefore,
      ),
      time: timeOr(deadline?.time, DEFAULT_NOTIFY.deadline.time),
    },
    itemReminder: parseSwitch(
      asRecord(record.itemReminder),
      DEFAULT_NOTIFY.itemReminder.enabled,
    ),
    habit: {
      enabled: boolOr(habit?.enabled, DEFAULT_NOTIFY.habit.enabled),
      time: timeOr(habit?.time, DEFAULT_NOTIFY.habit.time),
    },
    period: {
      enabled: boolOr(period?.enabled, DEFAULT_NOTIFY.period.enabled),
      daysBefore: daysBeforeOr(
        period?.daysBefore,
        DEFAULT_NOTIFY.period.daysBefore,
      ),
    },
    backup: parseSwitch(asRecord(record.backup), DEFAULT_NOTIFY.backup.enabled),
    holiday: parseSwitch(
      asRecord(record.holiday),
      DEFAULT_NOTIFY.holiday.enabled,
    ),
    system: parseSwitch(asRecord(record.system), DEFAULT_NOTIFY.system.enabled),
  }
}
