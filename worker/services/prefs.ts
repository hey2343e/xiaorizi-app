// 偏好的读取、合并与保存。只依赖 platform/ 适配层与 shared/schemas。
import { eq, sql, type SQL } from 'drizzle-orm'
import { z } from 'zod'
import {
  DEFAULT_CALENDAR,
  DEFAULT_EFFECTS,
  DEFAULT_NAV,
  DEFAULT_NOTIFY,
  DEFAULT_PERIOD_ITEMS,
  DEFAULT_THEME,
  calendarSchema,
  customDatesSchema,
  customTimesSchema,
  effectsPatchSchema,
  effectsSchema,
  navSchema,
  notifyPatchSchema,
  notifySchema,
  parseCalendar,
  parseEffects,
  parseNav,
  parseNotify,
  parsePeriodItems,
  parseTheme,
  periodItemsSchema,
  periodItemsPatchSchema,
  resolveNotifyTextEntry,
  themeSchema,
  validateNotifyText,
  type CalendarPrefs,
  type Effects,
  type EffectsPatch,
  type Notify,
  type NotifyPatch,
  type Theme,
  type NotifyTextKey,
  type PeriodItems,
  type PeriodItemsPatch,
  type Nav,
} from '../../shared/schemas/index.ts'
import {
  normalizeClawbotCare,
  validateClawbotCare,
} from '../../shared/logic/clawbotCare.ts'
import {
  normalizeCustomTimes,
  type CustomDate,
} from '../../shared/logic/dateTime.ts'
import { ApiError, ERROR_CODES } from '../errors.ts'
import { nowIso } from '../platform/clock.ts'
import type { Database } from '../platform/db.ts'
import { userPrefs } from '../platform/schema.ts'

export interface UserPrefs {
  theme: Theme
  nav: Nav
  notify: Notify
  period_items: PeriodItems
  calendar: CalendarPrefs
  effects: Effects
}

/** GET /api/prefs 返回的内容（前端的偏好设置）。 */
export interface ClientPrefs {
  theme: Theme
  effects: Effects
  notify: Notify
  period_items: PeriodItems
  calendar: {
    customTimes: string[]
    customDates: CustomDate[]
    showPeriodDots: boolean
  }
}

/** 登录、me、setup 返回的偏好；从来没存过时各组是 null。 */
export interface AuthPrefs {
  theme: Theme | null
  effects: Effects | null
}

const userPrefsPatchSchema = z
  .object({
    theme: themeSchema.optional(),
    nav: navSchema.optional(),
    notify: notifySchema.optional(),
    period_items: periodItemsSchema.optional(),
    calendar: calendarSchema.optional(),
    effects: effectsSchema.optional(),
  })
  .strict()

export type UserPrefsPatch = z.input<typeof userPrefsPatchSchema>

const clientPatchSchema = z
  .object({
    theme: themeSchema.optional(),
    effects: effectsPatchSchema.optional(),
    notify: notifyPatchSchema.optional(),
    period_items: periodItemsPatchSchema.optional(),
    calendar: z
      .object({
        customTimes: customTimesSchema.optional(),
        customDates: customDatesSchema.optional(),
        showPeriodDots: z.boolean().optional(),
      })
      .strict()
      .refine(
        (value) =>
          value.customTimes !== undefined ||
          value.customDates !== undefined ||
          value.showPeriodDots !== undefined,
        { message: '至少带一样设置' },
      )
      .optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, {
    message: '至少带一样设置',
  })

export type ClientPrefsPatch = z.input<typeof clientPatchSchema>

export const DEFAULT_USER_PREFS: UserPrefs = {
  theme: { ...DEFAULT_THEME },
  nav: [...DEFAULT_NAV],
  notify: structuredClone(DEFAULT_NOTIFY),
  period_items: { ...DEFAULT_PERIOD_ITEMS },
  calendar: structuredClone(DEFAULT_CALENDAR),
  effects: { ...DEFAULT_EFFECTS },
}

function defaults(): UserPrefs {
  return JSON.parse(JSON.stringify(DEFAULT_USER_PREFS)) as UserPrefs
}

function invalidInput(message = '请求内容不完整或格式不对'): ApiError {
  return new ApiError(400, ERROR_CODES.INVALID_INPUT, message)
}

function toApiError(error: unknown): unknown {
  if (!(error instanceof z.ZodError)) return error
  const issue = error.issues[0]
  if (!issue) return invalidInput()
  const message = issue.message
  if (issue.path.includes('text')) {
    if (
      message.includes('提醒文字') ||
      message.includes('微信通知') ||
      message.includes('不能换行') ||
      message.includes('最多') ||
      message.includes('写一句')
    ) {
      return invalidInput(message)
    }
    return invalidInput()
  }
  if (issue.path.includes('clawbot') || issue.path.includes('tz')) {
    if (
      message.includes('微信通知') ||
      message.includes('不能换行') ||
      message.includes('最多') ||
      message.includes('写一句') ||
      message.includes('时区') ||
      message.includes('几条没回')
    ) {
      return invalidInput(message)
    }
    return invalidInput()
  }
  if (issue.path.includes('makeup')) {
    if (
      message.includes('两样都没有') ||
      message.includes('最多') ||
      message.includes('不能换行') ||
      message.includes('做多久') ||
      message.includes('每连着') ||
      message.includes('能补以前') ||
      message.includes('补打卡开关') ||
      message.includes('那件事')
    ) {
      return invalidInput(message)
    }
    return invalidInput()
  }
  if (issue.path.includes('period_items')) {
    return invalidInput('请求内容不完整或格式不对')
  }
  if (
    message === '至少选一类节日' ||
    message === '节日类别不能重复' ||
    message === '至少带一样设置'
  ) {
    return invalidInput(message)
  }
  return invalidInput()
}

/** 读取指定用户的完整设置；没有记录或某项损坏时返回该项默认值。 */
export async function getUserPrefs(
  db: Database,
  userId: string,
): Promise<UserPrefs> {
  const row = await db
    .select()
    .from(userPrefs)
    .where(eq(userPrefs.userId, userId))
    .get()
  if (!row) return defaults()
  return {
    theme: parseTheme(row.theme),
    nav: parseNav(row.nav),
    notify: parseNotify(row.notify),
    period_items: parsePeriodItems(row.periodItems),
    calendar: parseCalendar(row.calendar),
    effects: parseEffects(row.effects),
  }
}

/** 只更新传入的项；写入严格校验，且只操作传入的 user_id。 */
export async function updateUserPrefs(
  db: Database,
  userId: string,
  patch: UserPrefsPatch,
): Promise<UserPrefs> {
  const parsed = userPrefsPatchSchema.parse(patch)
  const changes: Partial<typeof userPrefs.$inferInsert> = {}
  if (parsed.theme !== undefined) {
    changes.theme = JSON.stringify(parsed.theme)
  }
  if (parsed.nav !== undefined) {
    changes.nav = JSON.stringify(parsed.nav)
  }
  if (parsed.notify !== undefined) {
    changes.notify = JSON.stringify(parsed.notify)
  }
  if (parsed.period_items !== undefined) {
    changes.periodItems = JSON.stringify(parsed.period_items)
  }
  if (parsed.calendar !== undefined) {
    changes.calendar = JSON.stringify(parsed.calendar)
  }
  if (parsed.effects !== undefined) {
    changes.effects = effectsInsertValue(parsed.effects)
  }

  if (Object.keys(changes).length === 0) {
    return getUserPrefs(db, userId)
  }

  const updatedAt = nowIso()
  await upsertUserPrefs(
    db,
    userId,
    changes,
    parsed.effects,
    undefined,
    undefined,
    undefined,
    updatedAt,
  )

  return getUserPrefs(db, userId)
}

/** GET /api/prefs：补好默认值的完整内容；没有这一行、空列或坏 JSON 都返回默认值。 */
export async function getClientPrefs(
  db: Database,
  userId: string,
): Promise<ClientPrefs> {
  const row = await db
    .select()
    .from(userPrefs)
    .where(eq(userPrefs.userId, userId))
    .get()
  return {
    theme: parseTheme(row?.theme ?? null),
    effects: parseEffects(row?.effects ?? null),
    notify: parseNotify(row?.notify ?? null),
    period_items: parsePeriodItems(row?.periodItems ?? null),
    calendar: {
      customTimes: parseCalendar(row?.calendar ?? null).customTimes,
      customDates: parseCalendar(row?.calendar ?? null).customDates,
      showPeriodDots: parseCalendar(row?.calendar ?? null).showPeriodDots,
    },
  }
}

/** me / login / setup 返回的偏好；从来没存过的那一组是 null。 */
export async function getAuthPrefs(
  db: Database,
  userId: string,
): Promise<AuthPrefs> {
  const row = await db
    .select({ theme: userPrefs.theme, effects: userPrefs.effects })
    .from(userPrefs)
    .where(eq(userPrefs.userId, userId))
    .get()
  if (!row) return { theme: null, effects: null }
  return {
    theme: row.theme === null ? null : parseTheme(row.theme),
    effects: row.effects === null ? null : parseEffects(row.effects),
  }
}

function cleanTextItem<
  T extends { text?: string; noNote?: true; full?: true },
>(
  key: NotifyTextKey,
  item: T,
): Omit<T, 'text' | 'noNote' | 'full'> & {
  text?: string
  noNote?: true
  full?: true
} {
  const { text, noNote, full, ...rest } = item
  if (text === undefined) {
    return rest
  }
  const error = validateNotifyText(text)
  if (error) throw invalidInput(error)
  const resolved = resolveNotifyTextEntry(key, text, {
    writeNoNote: noNote === true,
    writeFull: full === true,
  })
  if (resolved.text === undefined) return rest
  return {
    ...rest,
    text: resolved.text,
    ...(resolved.noNote === true ? { noNote: true } : {}),
    ...(resolved.full === true ? { full: true } : {}),
  }
}

type NotifyTextPatchKey =
  | 'summary'
  | 'deadline'
  | 'itemReminder'
  | 'course'
  | 'habit'
  | 'period'

interface CleanNotifyPatch {
  values: Partial<Notify>
  /** 请求里没带 text 的条目：合并时保留库里原来存的文字。 */
  keepText: Set<NotifyTextPatchKey>
}

function cleanNotifyPatch(patch: NotifyPatch): CleanNotifyPatch {
  const result: Partial<Notify> = {}
  const keepText = new Set<NotifyTextPatchKey>()
  if (patch.master !== undefined) result.master = patch.master
  if (patch.summary !== undefined) {
    result.summary = cleanTextItem('summary', patch.summary)
    if (patch.summary.text === undefined) keepText.add('summary')
  }
  if (patch.deadline !== undefined) {
    result.deadline = cleanTextItem('deadline', patch.deadline)
    if (patch.deadline.text === undefined) keepText.add('deadline')
  }
  if (patch.itemReminder !== undefined) {
    result.itemReminder = cleanTextItem('itemReminder', patch.itemReminder)
    if (patch.itemReminder.text === undefined) keepText.add('itemReminder')
  }
  if (patch.course !== undefined) {
    result.course = cleanTextItem('course', patch.course)
    if (patch.course.text === undefined) keepText.add('course')
  }
  if (patch.habit !== undefined) {
    result.habit = cleanTextItem('habit', patch.habit)
    if (patch.habit.text === undefined) keepText.add('habit')
  }
  if (patch.period !== undefined) {
    result.period = cleanTextItem('period', patch.period)
    if (patch.period.text === undefined) keepText.add('period')
  }
  if (patch.backup !== undefined) result.backup = patch.backup
  if (patch.holiday !== undefined) result.holiday = patch.holiday
  if (patch.system !== undefined) result.system = patch.system
  if (patch.wish !== undefined) result.wish = patch.wish
  if (patch.clawbot !== undefined) {
    const normalized = normalizeClawbotCare(patch.clawbot)
    const error = validateClawbotCare(normalized)
    if (error) throw invalidInput(error)
    result.clawbot = normalized
  }
  if (patch.tz !== undefined) result.tz = patch.tz
  return { values: result, keepText }
}

function mergeEffects(base: Effects, patch: EffectsPatch): Effects {
  return {
    strike: patch.strike ?? base.strike,
    monthTurn: patch.monthTurn ?? base.monthTurn,
    dayTurn: patch.dayTurn ?? base.dayTurn,
    holidayPen: patch.holidayPen ?? base.holidayPen,
    holidayInk: patch.holidayInk ?? base.holidayInk,
    listStyle: patch.listStyle ?? base.listStyle,
    doneHabits: patch.doneHabits ?? base.doneHabits,
    doneToday: patch.doneToday ?? base.doneToday,
    noteFlat: patch.noteFlat ?? base.noteFlat,
    festival: patch.festival ?? base.festival,
    festivalSway: patch.festivalSway ?? base.festivalSway,
    festivalDrift: patch.festivalDrift ?? base.festivalDrift,
    festivalFireworks: patch.festivalFireworks ?? base.festivalFireworks,
    festivalPile: patch.festivalPile ?? base.festivalPile,
    festivalForever: patch.festivalForever ?? base.festivalForever,
    festivalSolo: patch.festivalSolo ?? base.festivalSolo,
    // 跨年放过的年份只能变大，不能被旧手机改小。
    festivalNewYear: Math.max(
      base.festivalNewYear,
      patch.festivalNewYear ?? 0,
    ),
    makeup:
      patch.makeup !== undefined
        ? { ...patch.makeup }
        : { ...base.makeup },
  }
}

/** 新行、没有这一行时的 effects：默认值上合并本次带了的格子。 */
function effectsInsertValue(patch: EffectsPatch): string {
  return JSON.stringify(mergeEffects(DEFAULT_EFFECTS, patch))
}

/** 新行、没有这一行时的 notify：默认值上合并本次带来的几项。 */
function notifyInsertValue(patch: Partial<Notify>): string {
  return JSON.stringify({ ...DEFAULT_NOTIFY, ...patch })
}

/**
 * 在一条 SQL 里只改 notify 里本次带来的那几项，没带来的原样留着。
 * 省的/时区的并发写入互不覆盖；空列、坏 JSON、不是对象时从默认值开始改。
 */
function mergeNotifySql(
  patch: Partial<Notify>,
  keepText: ReadonlySet<NotifyTextPatchKey>,
): SQL {
  const defaults = JSON.stringify(DEFAULT_NOTIFY)
  const existing = sql`(CASE
    WHEN json_valid(notify) THEN
      CASE WHEN json_type(notify) = 'object' THEN notify ELSE ${defaults} END
    ELSE ${defaults} END)`
  let merged: SQL = existing
  // 第一次保存日程时，库里还没有 course：先在同一条 SQL 里把旧的 itemReminder
  // 原样抄进 course，再写新的 itemReminder，免得旧文字里的 {地点} 丢了。
  if (patch.itemReminder !== undefined) {
    merged = sql`CASE
      WHEN json_type(${merged}, '$.course') IS NULL
        AND json_type(${merged}, '$.itemReminder') = 'object'
      THEN json_set(${merged}, '$.course', json_extract(${merged}, '$.itemReminder'))
      ELSE ${merged} END`
  }
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) continue
    const path = sql.raw(`'$.${key.replace(/[^a-zA-Z0-9_]/g, '')}'`)
    if (
      keepText.has(key as NotifyTextPatchKey) &&
      typeof value === 'object' &&
      value !== null
    ) {
      const oldExtras = sql`CASE
        WHEN json_type(${existing}, ${path}) = 'object'
        THEN json_remove(
          json_extract(${existing}, ${path}),
          '$.enabled', '$.time', '$.daysBefore'
        )
        ELSE json('{}')
      END`
      const item = sql`json_patch(${oldExtras}, json(${JSON.stringify(value)}))`
      merged = sql`json_set(${merged}, ${path}, ${item})`
    } else {
      merged = sql`json_set(${merged}, ${path}, json(${JSON.stringify(value)}))`
    }
  }
  return merged
}

/**
 * 在一条 SQL 里把 effects 合并进数据库里当时的内容：
 * - 只改本次带了的格子；
 * - 没带、缺失或坏掉的格子按默认值补好；
 * - festivalNewYear 取两边大的。
 */
function mergeEffectsSql(patch: EffectsPatch): SQL {
  // 库里是空、不是 JSON、不是对象时都当成空对象，后面逐格补默认值。
  const existing = sql`(CASE
    WHEN json_valid(effects) THEN
      CASE WHEN json_type(effects) = 'object' THEN effects ELSE '{}' END
    ELSE '{}' END)`
  const path = (key: keyof Effects): SQL => sql.raw(`'$.${key}'`)
  const boolLiteral = (value: boolean): SQL =>
    value ? sql`json('true')` : sql`json('false')`

  const boolField = (
    value: boolean | undefined,
    fallback: boolean,
    key: keyof Effects,
  ): SQL => {
    if (value !== undefined) return boolLiteral(value)
    return sql`CASE
      WHEN json_type(${existing}, ${path(key)}) = 'true' THEN json('true')
      WHEN json_type(${existing}, ${path(key)}) = 'false' THEN json('false')
      ELSE ${boolLiteral(fallback)}
    END`
  }

  const enumField = (
    value: string | undefined,
    allowed: readonly string[],
    fallback: string,
    key: keyof Effects,
  ): SQL => {
    if (value !== undefined) return sql`${value}`
    const values = sql.raw(allowed.map((item) => `'${item}'`).join(', '))
    return sql`CASE
      WHEN json_type(${existing}, ${path(key)}) = 'text'
        AND json_extract(${existing}, ${path(key)}) IN (${values})
        THEN json_extract(${existing}, ${path(key)})
      ELSE ${fallback}
    END`
  }

  const existingYear = sql`CASE
    WHEN json_type(${existing}, ${path('festivalNewYear')}) = 'integer'
      AND json_extract(${existing}, ${path('festivalNewYear')}) >= 0
      AND json_extract(${existing}, ${path('festivalNewYear')}) <= 9007199254740991
      THEN json_extract(${existing}, ${path('festivalNewYear')})
    ELSE 0
  END`
  const patchYear =
    patch.festivalNewYear !== undefined
      ? sql`CAST(${patch.festivalNewYear} AS INTEGER)`
      : sql`0`

  const existingMakeup = sql`(CASE
    WHEN json_type(${existing}, '$.makeup') = 'object'
      THEN json_extract(${existing}, '$.makeup')
    ELSE '{}' END)`
  const makeupField = (key: string): SQL =>
    sql`json_extract(${existingMakeup}, ${sql.raw(`'$.${key}'`)})`
  const preservedMakeupNumber = (
    key: string,
    allowed: readonly number[],
    fallback: number,
  ): SQL => sql`CASE
    WHEN json_type(${existingMakeup}, ${sql.raw(`'$.${key}'`)}) = 'integer'
      AND ${makeupField(key)} IN (${sql.raw(allowed.join(', '))})
      THEN ${makeupField(key)}
    ELSE ${fallback}
  END`
  const preservedMakeupTask = sql`CASE
    WHEN json_type(${existingMakeup}, '$.task') = 'text'
      AND instr(json_extract(${existingMakeup}, '$.task'), char(10)) = 0
      AND instr(json_extract(${existingMakeup}, '$.task'), char(13)) = 0
      AND length(trim(json_extract(${existingMakeup}, '$.task'))) <= 10
      THEN trim(json_extract(${existingMakeup}, '$.task'))
    ELSE ''
  END`
  const preservedMakeupOn = sql`CASE
    WHEN json_type(${existingMakeup}, '$.on') = 'true' THEN json('true')
    ELSE json('false')
  END`
  const makeupValue =
    patch.makeup !== undefined
      ? sql`json(${JSON.stringify(patch.makeup)})`
      : sql`json(json_object(
          'on', ${preservedMakeupOn},
          'task', ${preservedMakeupTask},
          'minutes', ${preservedMakeupNumber('minutes', [10, 20, 30, 45, 60], DEFAULT_EFFECTS.makeup.minutes)},
          'every', ${preservedMakeupNumber('every', [0, 7, 14, 21, 30], DEFAULT_EFFECTS.makeup.every)},
          'reach', ${preservedMakeupNumber('reach', [7, 30], DEFAULT_EFFECTS.makeup.reach)}
        ))`

  return sql`json_object(
    'strike', ${enumField(patch.strike, ['marker', 'pen'], DEFAULT_EFFECTS.strike, 'strike')},
    'monthTurn', ${enumField(patch.monthTurn, ['turn', 'slide'], DEFAULT_EFFECTS.monthTurn, 'monthTurn')},
    'dayTurn', ${enumField(patch.dayTurn, ['button', 'turn', 'slide'], DEFAULT_EFFECTS.dayTurn, 'dayTurn')},
    'holidayPen', ${enumField(patch.holidayPen, ['wide', 'thin'], DEFAULT_EFFECTS.holidayPen, 'holidayPen')},
    'holidayInk', ${enumField(patch.holidayInk, ['green', 'blue', 'yellow', 'orange', 'purple'], DEFAULT_EFFECTS.holidayInk, 'holidayInk')},
    'listStyle', ${enumField(patch.listStyle, ['card', 'side'], DEFAULT_EFFECTS.listStyle, 'listStyle')},
    'doneHabits', ${enumField(patch.doneHabits, ['fold', 'sink'], DEFAULT_EFFECTS.doneHabits, 'doneHabits')},
    'doneToday', ${enumField(patch.doneToday, ['fold', 'sink', 'stay'], DEFAULT_EFFECTS.doneToday, 'doneToday')},
    'noteFlat', ${boolField(patch.noteFlat, DEFAULT_EFFECTS.noteFlat, 'noteFlat')},
    'festival', ${boolField(patch.festival, DEFAULT_EFFECTS.festival, 'festival')},
    'festivalSway', ${boolField(patch.festivalSway, DEFAULT_EFFECTS.festivalSway, 'festivalSway')},
    'festivalDrift', ${boolField(patch.festivalDrift, DEFAULT_EFFECTS.festivalDrift, 'festivalDrift')},
    'festivalFireworks', ${boolField(patch.festivalFireworks, DEFAULT_EFFECTS.festivalFireworks, 'festivalFireworks')},
    'festivalPile', ${enumField(patch.festivalPile, ['off', 'slow', 'normal', 'fast'], DEFAULT_EFFECTS.festivalPile, 'festivalPile')},
    'festivalForever', ${enumField(patch.festivalForever, ['none', 'christmas', 'newyear', 'spring', 'lantern', 'love', 'kids', 'boat', 'qixi', 'moon', 'nation', 'ween'], DEFAULT_EFFECTS.festivalForever, 'festivalForever')},
    'festivalSolo', ${boolField(patch.festivalSolo, DEFAULT_EFFECTS.festivalSolo, 'festivalSolo')},
    'festivalNewYear', max(${patchYear}, ${existingYear}),
    'makeup', ${makeupValue}
  )`
}

/**
 * 在一条 SQL 里把 period_items 合并进数据库里当时的内容：
 * 只改本次带了的格子；没带、缺失或坏掉的格子逐项退回默认值。
 * 整数写入时显式转成 INTEGER，避免绑定值在 D1 里变成 28.0；
 * 以前已经存成 28.0 的整数值也认得，读出来按整数保留。
 */
function mergePeriodItemsSql(patch: PeriodItemsPatch): SQL {
  const existing = sql`(CASE
    WHEN json_valid(period_items) THEN
      CASE WHEN json_type(period_items) = 'object' THEN period_items ELSE '{}' END
    ELSE '{}' END)`
  const path = (key: keyof PeriodItems): SQL => sql.raw(`'$.${key}'`)
  const boolLiteral = (value: boolean): SQL =>
    value ? sql`json('true')` : sql`json('false')`
  const boolField = (
    value: boolean | undefined,
    fallback: boolean,
    key: keyof PeriodItems,
  ): SQL => {
    if (value !== undefined) return boolLiteral(value)
    return sql`CASE
      WHEN json_type(${existing}, ${path(key)}) = 'true' THEN json('true')
      WHEN json_type(${existing}, ${path(key)}) = 'false' THEN json('false')
      ELSE ${boolLiteral(fallback)}
    END`
  }
  const existingHandle = sql`CASE
    WHEN json_type(${existing}, ${path('flowHandle')}) = 'text'
      AND json_extract(${existing}, ${path('flowHandle')}) IN ('bud', 'cloud')
      THEN json_extract(${existing}, ${path('flowHandle')})
    ELSE 'bud'
  END`
  const handleValue =
    patch.flowHandle !== undefined
      ? sql`${patch.flowHandle}`
      : existingHandle
  const numberField = (
    value: number | null | undefined,
    min: number,
    max: number,
    key: 'usualCycleDays' | 'usualPeriodDays',
  ): SQL => {
    if (value !== undefined) {
      return value === null
        ? sql`NULL`
        : sql`CAST(${value} AS INTEGER)`
    }
    const current = sql`json_extract(${existing}, ${path(key)})`
    return sql`CASE
      WHEN json_type(${existing}, ${path(key)}) = 'integer'
        AND ${current} BETWEEN ${min} AND ${max}
        THEN CAST(${current} AS INTEGER)
      WHEN json_type(${existing}, ${path(key)}) = 'real'
        AND CAST(${current} AS INTEGER) = ${current}
        AND ${current} BETWEEN ${min} AND ${max}
        THEN CAST(${current} AS INTEGER)
      ELSE NULL
    END`
  }
  return sql`json_object(
    'flow', ${boolField(patch.flow, DEFAULT_PERIOD_ITEMS.flow, 'flow')},
    'mood', ${boolField(patch.mood, DEFAULT_PERIOD_ITEMS.mood, 'mood')},
    'symptoms', ${boolField(patch.symptoms, DEFAULT_PERIOD_ITEMS.symptoms, 'symptoms')},
    'discharge', ${boolField(patch.discharge, DEFAULT_PERIOD_ITEMS.discharge, 'discharge')},
    'intimacy', ${boolField(patch.intimacy, DEFAULT_PERIOD_ITEMS.intimacy, 'intimacy')},
    'note', ${boolField(patch.note, DEFAULT_PERIOD_ITEMS.note, 'note')},
    'flowHandle', ${handleValue},
    'enabled', ${boolField(patch.enabled, DEFAULT_PERIOD_ITEMS.enabled, 'enabled')},
    'usualCycleDays', ${numberField(patch.usualCycleDays, 15, 60, 'usualCycleDays')},
    'usualPeriodDays', ${numberField(patch.usualPeriodDays, 1, 10, 'usualPeriodDays')}
  )`
}

type ClientCalendarPatch = {
  customTimes?: string[]
  customDates?: CustomDate[]
  showPeriodDots?: boolean
}

function normalizeCalendarPatch(
  patch: ClientCalendarPatch,
): ClientCalendarPatch {
  return {
    ...(patch.showPeriodDots !== undefined
      ? { showPeriodDots: patch.showPeriodDots }
      : {}),
    ...(patch.customTimes !== undefined
      ? { customTimes: normalizeCustomTimes(patch.customTimes) }
      : {}),
    ...(patch.customDates !== undefined
      ? { customDates: patch.customDates }
      : {}),
  }
}

function calendarInsertValue(patch: ClientCalendarPatch): string {
  return JSON.stringify({ ...DEFAULT_CALENDAR, ...patch })
}

/** 在一条 SQL 里把 calendar 合并进数据库里当时的内容；只改本次带了的键。 */
function mergeCalendarSql(patch: ClientCalendarPatch): SQL {
  const defaults = JSON.stringify(DEFAULT_CALENDAR)
  const existing = sql`(CASE
    WHEN json_valid(calendar) THEN
      CASE WHEN json_type(calendar) = 'object' THEN calendar ELSE ${defaults} END
    ELSE ${defaults} END)`
  const path = (key: string): SQL => sql.raw(`'$.${key}'`)
  const boolLiteral = (value: boolean): SQL =>
    value ? sql`json('true')` : sql`json('false')`
  const boolField = (
    value: boolean | undefined,
    fallback: boolean,
    key: string,
  ): SQL => {
    if (value !== undefined) return boolLiteral(value)
    return sql`CASE
      WHEN json_type(${existing}, ${path(key)}) = 'true' THEN json('true')
      WHEN json_type(${existing}, ${path(key)}) = 'false' THEN json('false')
      ELSE ${boolLiteral(fallback)}
    END`
  }
  const modeValue = sql`CASE
    WHEN json_type(${existing}, '$.weekNumberMode') = 'text'
      AND json_extract(${existing}, '$.weekNumberMode') IN ('auto', 'teaching', 'year')
      THEN json_extract(${existing}, '$.weekNumberMode')
    ELSE 'auto'
  END`
  const arrayField = (
    value: unknown[] | undefined,
    key: 'customTimes' | 'customDates',
  ): SQL => {
    if (value !== undefined) return sql`json(${JSON.stringify(value)})`
    return sql`CASE
      WHEN json_type(${existing}, ${path(key)}) = 'array'
        THEN json(json_extract(${existing}, ${path(key)}))
      ELSE json('[]')
    END`
  }
  // 在原来的对象上只改本次带了的格子（以及补好已知格子），
  // 没带的值和对象里额外的键都原样保留。
  return sql`json_set(
    ${existing},
    '$.showPeriodDots', ${boolField(patch.showPeriodDots, DEFAULT_CALENDAR.showPeriodDots, 'showPeriodDots')},
    '$.showOffWeekCourses', ${boolField(undefined, DEFAULT_CALENDAR.showOffWeekCourses, 'showOffWeekCourses')},
    '$.weekNumberMode', ${modeValue},
    '$.customTimes', ${arrayField(patch.customTimes, 'customTimes')},
    '$.customDates', ${arrayField(patch.customDates, 'customDates')}
  )`
}

async function upsertUserPrefs(
  db: Database,
  userId: string,
  changes: Partial<typeof userPrefs.$inferInsert>,
  effectsPatch: EffectsPatch | undefined,
  notifyPatch: CleanNotifyPatch | undefined,
  periodItemsPatch: PeriodItemsPatch | undefined,
  calendarPatch: ClientCalendarPatch | undefined,
  updatedAt: string,
): Promise<void> {
  const set = {
    ...changes,
    ...(effectsPatch !== undefined
      ? { effects: mergeEffectsSql(effectsPatch) }
      : {}),
    ...(notifyPatch !== undefined
      ? { notify: mergeNotifySql(notifyPatch.values, notifyPatch.keepText) }
      : {}),
    ...(periodItemsPatch !== undefined
      ? { periodItems: mergePeriodItemsSql(periodItemsPatch) }
      : {}),
    ...(calendarPatch !== undefined
      ? { calendar: mergeCalendarSql(calendarPatch) }
      : {}),
    updatedAt,
  }
  await db
    .insert(userPrefs)
    .values({ userId, ...changes, updatedAt })
    .onConflictDoUpdate({
      target: userPrefs.userId,
      set,
    })
}

/**
 * PATCH /api/prefs：
 * - 只更新带了的列和 updated_at，没带的列原样不动；
 * - effects 只带几项时和已有合并；
 * - notify 带了的条目整条替换，没带的不动；text 没带就保留原来存的，
 *   明确带了空文字或默认文字才算用回默认、清掉旧文字；
 * - period_items 只带几项时和已有合并；
 * - calendar 收 customTimes / customDates / showPeriodDots，只改带了的那个；
 * - 没有这一行时新建；库里内容坏了就在默认值上合并。
 */
export async function patchClientPrefs(
  db: Database,
  userId: string,
  rawPatch: unknown,
): Promise<ClientPrefs> {
  let parsed: z.infer<typeof clientPatchSchema>
  try {
    parsed = clientPatchSchema.parse(rawPatch)
  } catch (error) {
    throw toApiError(error)
  }

  const changes: Partial<typeof userPrefs.$inferInsert> = {}
  let notifyPatch: CleanNotifyPatch | undefined
  let calendarPatch: ClientCalendarPatch | undefined
  if (parsed.theme !== undefined) {
    changes.theme = JSON.stringify(parsed.theme)
  }
  if (parsed.effects !== undefined) {
    changes.effects = effectsInsertValue(parsed.effects)
  }
  if (parsed.notify !== undefined) {
    notifyPatch = cleanNotifyPatch(parsed.notify)
    changes.notify = notifyInsertValue(notifyPatch.values)
  }
  if (parsed.period_items !== undefined) {
    changes.periodItems = JSON.stringify({
      ...DEFAULT_PERIOD_ITEMS,
      ...parsed.period_items,
    })
  }
  if (parsed.calendar !== undefined) {
    calendarPatch = normalizeCalendarPatch(parsed.calendar)
    changes.calendar = calendarInsertValue(calendarPatch)
  }

  if (Object.keys(changes).length === 0) {
    return getClientPrefs(db, userId)
  }

  const updatedAt = nowIso()
  await upsertUserPrefs(
    db,
    userId,
    changes,
    parsed.effects,
    notifyPatch,
    parsed.period_items,
    calendarPatch,
    updatedAt,
  )

  return getClientPrefs(db, userId)
}
