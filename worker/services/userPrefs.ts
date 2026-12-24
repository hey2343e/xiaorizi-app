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
  effectsSchema,
  navSchema,
  notifySchema,
  parseCalendar,
  parseEffects,
  parseNav,
  parseNotify,
  parsePeriodItems,
  parseTheme,
  periodItemsSchema,
  themeSchema,
  type CalendarPrefs,
  type Effects,
  type Nav,
  type Notify,
  type PeriodItems,
  type Theme,
} from '../../shared/schemas/index.ts'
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

/** 读取指定用户的设置；没有记录或某项损坏时返回该项默认值。 */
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
    changes.effects = JSON.stringify(parsed.effects)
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
