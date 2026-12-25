// 偏好的读取、合并与保存。只依赖 platform/ 适配层与 shared/schemas。
import { eq } from 'drizzle-orm'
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
  resolveNotifyText,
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
  type Nav,
} from '../../shared/schemas/index.ts'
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
  calendar: { customTimes: string[]; customDates: CustomDate[] }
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
    calendar: z
      .object({
        customTimes: customTimesSchema.optional(),
        customDates: customDatesSchema.optional(),
      })
      .strict()
      .refine(
        (value) =>
          value.customTimes !== undefined || value.customDates !== undefined,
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
    if (message.includes('提醒文字') || message.includes('微信通知')) {
      return invalidInput(message)
    }
    return invalidInput()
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
    // 跨年放过的年份只能变大，旧手机写回小年份时不覆盖。
    const existing = await db
      .select({ effects: userPrefs.effects })
      .from(userPrefs)
      .where(eq(userPrefs.userId, userId))
      .get()
    const previous = parseEffects(existing?.effects ?? null)
    changes.effects = JSON.stringify({
      ...parsed.effects,
      festivalNewYear: Math.max(
        previous.festivalNewYear,
        parsed.effects.festivalNewYear,
      ),
    })
  }

  if (Object.keys(changes).length === 0) {
    return getUserPrefs(db, userId)
  }

  const updatedAt = nowIso()
  await db
    .insert(userPrefs)
    .values({ userId, ...changes, updatedAt })
    .onConflictDoUpdate({
      target: userPrefs.userId,
      set: { ...changes, updatedAt },
    })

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
    calendar: {
      customTimes: parseCalendar(row?.calendar ?? null).customTimes,
      customDates: parseCalendar(row?.calendar ?? null).customDates,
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

function cleanTextItem<T extends { text?: string }>(
  key: NotifyTextKey,
  item: T,
): Omit<T, 'text'> & { text?: string } {
  const { text, ...rest } = item
  if (text === undefined) {
    return rest
  }
  const error = validateNotifyText(text)
  if (error) throw invalidInput(error)
  const resolved = resolveNotifyText(key, text)
  return resolved === undefined ? rest : { ...rest, text: resolved }
}

function cleanNotifyPatch(patch: NotifyPatch): Partial<Notify> {
  const result: Partial<Notify> = {}
  if (patch.master !== undefined) result.master = patch.master
  if (patch.summary !== undefined) {
    result.summary = cleanTextItem('summary', patch.summary)
  }
  if (patch.deadline !== undefined) {
    result.deadline = cleanTextItem('deadline', patch.deadline)
  }
  if (patch.itemReminder !== undefined) {
    result.itemReminder = cleanTextItem('itemReminder', patch.itemReminder)
  }
  if (patch.habit !== undefined) {
    result.habit = cleanTextItem('habit', patch.habit)
  }
  if (patch.period !== undefined) {
    result.period = cleanTextItem('period', patch.period)
  }
  if (patch.backup !== undefined) result.backup = patch.backup
  if (patch.holiday !== undefined) result.holiday = patch.holiday
  if (patch.system !== undefined) result.system = patch.system
  if (patch.wish !== undefined) result.wish = patch.wish
  return result
}

function mergeEffects(base: Effects, patch: EffectsPatch): Effects {
  return {
    strike: patch.strike ?? base.strike,
    monthTurn: patch.monthTurn ?? base.monthTurn,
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
  }
}

/**
 * PATCH /api/prefs：
 * - 只更新带了的列和 updated_at，没带的列原样不动；
 * - effects 只带几项时和已有合并；
 * - notify 带了的条目整条替换，没带的不动；text 没带就是清掉；
 * - calendar 收 customTimes / customDates，只改带了的那个，另一个原样保留；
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

  const row = await db
    .select()
    .from(userPrefs)
    .where(eq(userPrefs.userId, userId))
    .get()

  const changes: Partial<typeof userPrefs.$inferInsert> = {}
  if (parsed.theme !== undefined) {
    changes.theme = JSON.stringify(parsed.theme)
  }
  if (parsed.effects !== undefined) {
    const base = parseEffects(row?.effects ?? null)
    changes.effects = JSON.stringify(mergeEffects(base, parsed.effects))
  }
  if (parsed.notify !== undefined) {
    const base = parseNotify(row?.notify ?? null)
    const cleaned = cleanNotifyPatch(parsed.notify)
    const next: Notify = { ...base, ...cleaned }
    changes.notify = JSON.stringify(next)
  }
  if (parsed.calendar !== undefined) {
    const base = parseCalendar(row?.calendar ?? null)
    changes.calendar = JSON.stringify({
      ...base,
      ...(parsed.calendar.customTimes !== undefined
        ? { customTimes: normalizeCustomTimes(parsed.calendar.customTimes) }
        : {}),
      ...(parsed.calendar.customDates !== undefined
        ? { customDates: parsed.calendar.customDates }
        : {}),
    })
  }

  if (Object.keys(changes).length === 0) {
    return getClientPrefs(db, userId)
  }

  const updatedAt = nowIso()
  await db
    .insert(userPrefs)
    .values({ userId, ...changes, updatedAt })
    .onConflictDoUpdate({
      target: userPrefs.userId,
      set: { ...changes, updatedAt },
    })

  return getClientPrefs(db, userId)
}
