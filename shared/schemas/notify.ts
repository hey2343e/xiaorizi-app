import { z } from 'zod'
import { isValidTimeString } from '../logic/dateTime.ts'
import {
  NOTIFY_TEXT_MAX_LENGTH,
  NOTIFY_TEXT_META,
  findBannedWord,
  parseNotifyTextEntry,
  stripUnsupportedNotifyTokens,
  validateNotifyText,
} from '../logic/notifyText.ts'
import type { NotifyTextEntry, NotifyTextKey } from '../logic/notifyText.ts'
import {
  CLAWBOT_DEFAULT_WORD,
  DEFAULT_CLAWBOT_CARE,
  isClawbotTenAt,
  renderClawbotNudgeText,
  renderClawbotTenText,
  resolveClawbotCareText,
  validateClawbotCare,
  validateClawbotCareText,
  validateClawbotReply,
  validateClawbotWord,
  type ClawbotCare,
  type ClawbotNudgeSetting,
  type ClawbotTenAt,
} from '../logic/clawbotCare.ts'
import { DEFAULT_TIME_ZONE, isValidTimeZone } from '../logic/timezone.ts'
import { asRecord } from './parse.ts'

/** 提醒设置中表示时间的字段，格式复用 dateTime 的 HH:mm 规则。 */
export const notifyTimeSchema = z
  .string()
  .refine(isValidTimeString, { message: '时间格式应为 HH:mm' })

const daysBeforeSchema = z.number().int().min(1).max(30)

export const WISH_KINDS = ['traditional', 'modern'] as const
export type WishKind = (typeof WISH_KINDS)[number]

export const notifyTextSchema = z.string().superRefine((value, ctx) => {
  const error = validateNotifyText(value)
  if (error) {
    ctx.addIssue({ code: 'custom', message: error })
  }
})

export const switchOnlySchema = z.object({ enabled: z.boolean() }).strict()

function keyTextSchema(key: 'itemReminder' | 'course') {
  return z.preprocess(
    (value) =>
      typeof value === 'string'
        ? stripUnsupportedNotifyTokens(key, value)
        : value,
    notifyTextSchema,
  )
}

export const notifySummarySchema = z
  .object({
    enabled: z.boolean(),
    time: notifyTimeSchema,
    text: notifyTextSchema.optional(),
    full: z.literal(true).optional(),
  })
  .strict()

export const notifyDeadlineSchema = z
  .object({
    enabled: z.boolean(),
    daysBefore: daysBeforeSchema,
    time: notifyTimeSchema,
    text: notifyTextSchema.optional(),
    full: z.literal(true).optional(),
    noNote: z.literal(true).optional(),
  })
  .strict()

export const notifyHabitSchema = z
  .object({
    enabled: z.boolean(),
    time: notifyTimeSchema,
    text: notifyTextSchema.optional(),
    full: z.literal(true).optional(),
  })
  .strict()

export const notifyItemReminderSchema = z
  .object({
    enabled: z.boolean(),
    text: keyTextSchema('itemReminder').optional(),
    full: z.literal(true).optional(),
    noNote: z.literal(true).optional(),
  })
  .strict()

export const notifyCourseSchema = z
  .object({
    enabled: z.boolean(),
    text: keyTextSchema('course').optional(),
    full: z.literal(true).optional(),
  })
  .strict()

export const notifyPeriodSchema = z
  .object({
    enabled: z.boolean(),
    daysBefore: daysBeforeSchema,
    text: notifyTextSchema.optional(),
    full: z.literal(true).optional(),
  })
  .strict()

export const notifyWishSchema = z
  .object({
    enabled: z.boolean(),
    kinds: z
      .array(z.enum(WISH_KINDS))
      .min(1, { message: '至少选一类节日' })
      .refine((kinds) => new Set(kinds).size === kinds.length, {
        message: '节日类别不能重复',
      }),
  })
  .strict()

export const clawbotWordSchema = z.string().superRefine((value, ctx) => {
  const error = validateClawbotWord(value)
  if (error) ctx.addIssue({ code: 'custom', message: error })
})

export const clawbotReplySchema = z.union([
  z.null(),
  z.string().superRefine((value, ctx) => {
    const error = validateClawbotReply(value)
    if (error) ctx.addIssue({ code: 'custom', message: error })
  }),
])

export const clawbotTenSchema = z
  .object({
    enabled: z.boolean(),
    at: z.union([z.literal(8), z.literal(9), z.literal(10)]),
    text: z
      .string()
      .superRefine((value, ctx) => {
        const error = validateClawbotCareText(value)
        if (error) ctx.addIssue({ code: 'custom', message: error })
      })
      .optional(),
  })
  .strict()

export const clawbotNudgeSchema = z
  .object({
    enabled: z.boolean(),
    text: z
      .string()
      .superRefine((value, ctx) => {
        const error = validateClawbotCareText(value)
        if (error) ctx.addIssue({ code: 'custom', message: error })
      })
      .optional(),
  })
  .strict()

export const clawbotCareSchema = z
  .object({
    word: clawbotWordSchema,
    reply: clawbotReplySchema,
    ten: clawbotTenSchema,
    nudge: clawbotNudgeSchema,
  })
  .strict()
  .superRefine((value, ctx) => {
    const error = validateClawbotCare(value as ClawbotCare)
    if (error) ctx.addIssue({ code: 'custom', message: error })
  })

export const timeZoneSchema = z.string().superRefine((value, ctx) => {
  if (!isValidTimeZone(value)) {
    ctx.addIssue({ code: 'custom', message: '不认识的时区' })
  }
})

export const notifySchema = z
  .object({
    master: z.boolean(),
    summary: notifySummarySchema,
    deadline: notifyDeadlineSchema,
    itemReminder: notifyItemReminderSchema,
    course: notifyCourseSchema,
    habit: notifyHabitSchema,
    period: notifyPeriodSchema,
    backup: switchOnlySchema,
    holiday: switchOnlySchema,
    system: switchOnlySchema,
    wish: notifyWishSchema,
    clawbot: clawbotCareSchema,
    tz: timeZoneSchema,
  })
  .strict()

/** PATCH 时 notify 可以只带其中几条，带了的整条替换，没带的不动。 */
export const notifyPatchSchema = z
  .object({
    master: z.boolean().optional(),
    summary: notifySummarySchema.optional(),
    deadline: notifyDeadlineSchema.optional(),
    itemReminder: notifyItemReminderSchema.optional(),
    course: notifyCourseSchema.optional(),
    habit: notifyHabitSchema.optional(),
    period: notifyPeriodSchema.optional(),
    backup: switchOnlySchema.optional(),
    holiday: switchOnlySchema.optional(),
    system: switchOnlySchema.optional(),
    wish: notifyWishSchema.optional(),
    clawbot: clawbotCareSchema.optional(),
    tz: timeZoneSchema.optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, {
    message: '至少带一样设置',
  })

export type Notify = z.infer<typeof notifySchema>
export type NotifyPatch = z.infer<typeof notifyPatchSchema>
export type NotifyWish = z.infer<typeof notifyWishSchema>
export type NotifyClawbot = z.infer<typeof clawbotCareSchema>
export type NotifyClawbotTen = z.infer<typeof clawbotTenSchema>

export const DEFAULT_NOTIFY_WISH: NotifyWish = {
  enabled: false,
  kinds: ['traditional', 'modern'],
}

/** 默认值取自 docs/01 第 0.6 节、docs/07 第 5.5 节与 docs/02 第 8.3 节。 */
export const DEFAULT_NOTIFY: Notify = {
  master: true,
  summary: { enabled: true, time: '07:30' },
  deadline: { enabled: true, daysBefore: 1, time: '20:00' },
  itemReminder: { enabled: true },
  course: { enabled: true },
  habit: { enabled: true, time: '21:00' },
  period: { enabled: true, daysBefore: 2 },
  backup: { enabled: true },
  holiday: { enabled: true },
  system: { enabled: true },
  wish: { enabled: false, kinds: ['traditional', 'modern'] },
  clawbot: {
    word: DEFAULT_CLAWBOT_CARE.word,
    reply: DEFAULT_CLAWBOT_CARE.reply,
    ten: { ...DEFAULT_CLAWBOT_CARE.ten },
    nudge: { ...DEFAULT_CLAWBOT_CARE.nudge },
  },
  tz: DEFAULT_TIME_ZONE,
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

function parseText(
  key: NotifyTextKey,
  raw: Record<string, unknown> | null,
): NotifyTextEntry {
  if (!raw) return {}
  return parseNotifyTextEntry(
    key,
    raw.text,
    raw.noNote,
    raw.full === true ? true : undefined,
  )
}

/** 以前日程和课程共用 itemReminder 的文字：课程读旧那份，留 {地点}、去 {备注}。 */
function parseLegacyCourseText(
  itemReminder: Record<string, unknown> | null,
): NotifyTextEntry {
  if (!itemReminder) return {}
  const rawText = itemReminder.text
  if (typeof rawText !== 'string') return {}
  return parseNotifyTextEntry(
    'course',
    rawText,
    undefined,
    itemReminder.full === true ? true : undefined,
  )
}

function parseWish(raw: unknown): NotifyWish {
  const record = asRecord(raw)
  if (!record) {
    return {
      enabled: DEFAULT_NOTIFY_WISH.enabled,
      kinds: [...DEFAULT_NOTIFY_WISH.kinds],
    }
  }
  if (typeof record.enabled !== 'boolean' || !Array.isArray(record.kinds)) {
    return {
      enabled: DEFAULT_NOTIFY_WISH.enabled,
      kinds: [...DEFAULT_NOTIFY_WISH.kinds],
    }
  }
  const kinds = record.kinds
  const valid =
    kinds.length >= 1 &&
    kinds.length <= WISH_KINDS.length &&
    kinds.every(
      (kind) =>
        typeof kind === 'string' &&
        (WISH_KINDS as readonly string[]).includes(kind),
    ) &&
    new Set(kinds).size === kinds.length
  if (!valid) {
    return {
      enabled: DEFAULT_NOTIFY_WISH.enabled,
      kinds: [...DEFAULT_NOTIFY_WISH.kinds],
    }
  }
  return { enabled: record.enabled, kinds: kinds as WishKind[] }
}

function parseClawbotWord(raw: unknown): string {
  if (typeof raw !== 'string') return CLAWBOT_DEFAULT_WORD
  if (validateClawbotWord(raw) !== null) return CLAWBOT_DEFAULT_WORD
  return raw.trim() || CLAWBOT_DEFAULT_WORD
}

function parseClawbotReply(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  if (validateClawbotReply(raw) !== null) return null
  const trimmed = raw.trim()
  return trimmed.length > 0 ? trimmed : null
}

function parseClawbotTenText(
  raw: unknown,
  word: string,
  at: ClawbotTenAt,
): string | undefined {
  if (typeof raw !== 'string') return undefined
  if (validateClawbotCareText(raw) !== null) return undefined
  const resolved = resolveClawbotCareText('ten', raw)
  if (resolved === undefined) return undefined
  if (findBannedWord(renderClawbotTenText(resolved, word, at))) return undefined
  return resolved
}

function parseClawbotNudgeText(
  raw: unknown,
  word: string,
): string | undefined {
  if (typeof raw !== 'string') return undefined
  if (validateClawbotCareText(raw) !== null) return undefined
  const resolved = resolveClawbotCareText('nudge', raw)
  if (resolved === undefined) return undefined
  if (findBannedWord(renderClawbotNudgeText(resolved, word))) return undefined
  return resolved
}

function parseClawbot(raw: unknown): NotifyClawbot {
  const record = asRecord(raw)
  if (!record) {
    return {
      word: DEFAULT_CLAWBOT_CARE.word,
      reply: DEFAULT_CLAWBOT_CARE.reply,
      ten: { ...DEFAULT_CLAWBOT_CARE.ten },
      nudge: { ...DEFAULT_CLAWBOT_CARE.nudge },
    }
  }
  const word = parseClawbotWord(record.word)
  const reply = parseClawbotReply(record.reply)
  const tenRecord = asRecord(record.ten)
  const nudgeRecord = asRecord(record.nudge)
  const at: ClawbotTenAt = isClawbotTenAt(tenRecord?.at)
    ? tenRecord.at
    : DEFAULT_CLAWBOT_CARE.ten.at
  const tenText = parseClawbotTenText(tenRecord?.text, word, at)
  const ten: NotifyClawbotTen = {
    enabled: boolOr(tenRecord?.enabled, DEFAULT_CLAWBOT_CARE.ten.enabled),
    at,
    ...(tenText === undefined ? {} : { text: tenText }),
  }
  const nudgeText = parseClawbotNudgeText(nudgeRecord?.text, word)
  const nudge: ClawbotNudgeSetting = {
    enabled: boolOr(nudgeRecord?.enabled, DEFAULT_CLAWBOT_CARE.nudge.enabled),
    ...(nudgeText === undefined ? {} : { text: nudgeText }),
  }
  return { word, reply, ten, nudge }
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
  const itemReminder = asRecord(record.itemReminder)
  const course = asRecord(record.course)
  const courseEntry = course
    ? parseText('course', course)
    : parseLegacyCourseText(itemReminder)
  const courseEnabled = course
    ? boolOr(course.enabled, DEFAULT_NOTIFY.course.enabled)
    : boolOr(itemReminder?.enabled, DEFAULT_NOTIFY.course.enabled)
  return {
    master: boolOr(record.master, DEFAULT_NOTIFY.master),
    summary: {
      enabled: boolOr(summary?.enabled, DEFAULT_NOTIFY.summary.enabled),
      time: timeOr(summary?.time, DEFAULT_NOTIFY.summary.time),
      ...parseText('summary', summary),
    },
    deadline: {
      enabled: boolOr(deadline?.enabled, DEFAULT_NOTIFY.deadline.enabled),
      daysBefore: daysBeforeOr(
        deadline?.daysBefore,
        DEFAULT_NOTIFY.deadline.daysBefore,
      ),
      time: timeOr(deadline?.time, DEFAULT_NOTIFY.deadline.time),
      ...parseText('deadline', deadline),
    },
    itemReminder: {
      ...parseSwitch(itemReminder, DEFAULT_NOTIFY.itemReminder.enabled),
      ...parseText('itemReminder', itemReminder),
    },
    course: {
      enabled: courseEnabled,
      ...courseEntry,
    },
    habit: {
      enabled: boolOr(habit?.enabled, DEFAULT_NOTIFY.habit.enabled),
      time: timeOr(habit?.time, DEFAULT_NOTIFY.habit.time),
      ...parseText('habit', habit),
    },
    period: {
      enabled: boolOr(period?.enabled, DEFAULT_NOTIFY.period.enabled),
      daysBefore: daysBeforeOr(
        period?.daysBefore,
        DEFAULT_NOTIFY.period.daysBefore,
      ),
      ...parseText('period', period),
    },
    backup: parseSwitch(asRecord(record.backup), DEFAULT_NOTIFY.backup.enabled),
    holiday: parseSwitch(
      asRecord(record.holiday),
      DEFAULT_NOTIFY.holiday.enabled,
    ),
    system: parseSwitch(asRecord(record.system), DEFAULT_NOTIFY.system.enabled),
    wish: parseWish(record.wish),
    clawbot: parseClawbot(record.clawbot),
    tz:
      typeof record.tz === 'string' && isValidTimeZone(record.tz)
        ? record.tz
        : DEFAULT_TIME_ZONE,
  }
}

/** 文本默认值表的导出，方便 UI 和测试引用。 */
export const NOTIFY_DEFAULT_TEXTS: Record<NotifyTextKey, string> = {
  summary: NOTIFY_TEXT_META.summary.defaultText,
  habit: NOTIFY_TEXT_META.habit.defaultText,
  deadline: NOTIFY_TEXT_META.deadline.defaultText,
  itemReminder: NOTIFY_TEXT_META.itemReminder.defaultText,
  course: NOTIFY_TEXT_META.course.defaultText,
  period: NOTIFY_TEXT_META.period.defaultText,
}

export { NOTIFY_TEXT_MAX_LENGTH }

export {
  NOTIFY_BANNED_MESSAGE,
  NOTIFY_BANNED_WORDS,
  NOTIFY_TEXT_MAX_LINES,
  NOTIFY_TEXT_KEYS,
  NOTIFY_TEXT_META,
  NOTIFY_TEXT_PREFIX,
  ensureNotifyTextPrefix,
  findBannedWord,
  hasNotifyTextPrefix,
  mergeNotifyLines,
  stripNotifyTextPrefix,
  stripUnsupportedNotifyTokens,
  normalizeNewlines,
  normalizeNotifyText,
  notifyTextLineCount,
  notifyMessageSample,
  notifyTextSample,
  parseNotifyTextValue,
  parseNotifyTextEntry,
  renderNotifyText,
  renderNotifyTextWithNote,
  resolveNotifyText,
  resolveNotifyTextEntry,
  validateNotifyText,
} from '../logic/notifyText.ts'
export {
  NOTIFY_NOTE_MAX_LENGTH,
  NOTIFY_NOTE_TOKEN,
  NOTIFY_TEXT_SAMPLE_NOTES,
  clampNotifyTextEdit,
  clampNotifyTextLength,
  fitNote,
  hasNotifyNoteToken,
  normalizeNote,
  notifyTextLength,
  supportsNotifyNote,
} from '../logic/notifyText.ts'
export type {
  NotifyTextEntry,
  NotifyTextKey,
  NotifyTextMeta,
  RenderedNotifyTextWithNote,
} from '../logic/notifyText.ts'
