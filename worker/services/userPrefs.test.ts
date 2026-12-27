import { env } from 'cloudflare:test'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  DEFAULT_CALENDAR,
  DEFAULT_EFFECTS,
  DEFAULT_NAV,
  DEFAULT_NOTIFY,
  DEFAULT_PERIOD_ITEMS,
  DEFAULT_THEME,
} from '../../shared/schemas/index.ts'
import { resetClock, setClock } from '../platform/clock.ts'
import { createDb } from '../platform/db.ts'
import {
  execSql,
  insertUser,
  prepareDatabase,
  queryAll,
} from '../platform/test-utils.ts'
import {
  DEFAULT_USER_PREFS,
  getUserPrefs,
  updateUserPrefs,
} from './userPrefs.ts'

const db = createDb(env)

beforeEach(async () => {
  await prepareDatabase()
  await insertUser('u1', 'alice')
  await insertUser('u2', 'bob')
})

afterEach(() => {
  resetClock()
})

describe('user_prefs 读取与更新', () => {
  it('没有记录时返回全部默认值', async () => {
    expect(await getUserPrefs(db, 'u1')).toEqual(DEFAULT_USER_PREFS)
    expect(DEFAULT_USER_PREFS).toEqual({
      theme: DEFAULT_THEME,
      nav: DEFAULT_NAV,
      notify: DEFAULT_NOTIFY,
      period_items: DEFAULT_PERIOD_ITEMS,
      calendar: DEFAULT_CALENDAR,
      effects: DEFAULT_EFFECTS,
    })
  })

  it('更新只改传入的那一项，不影响其他项', async () => {
    setClock(() => Date.UTC(2026, 11, 15, 7, 30, 0))
    const first = await updateUserPrefs(db, 'u1', {
      theme: { v: 1, marker: 'pink', base: 'dark' },
    })
    expect(first.theme).toEqual({ v: 1, marker: 'pink', base: 'dark' })
    expect(first.nav).toEqual(DEFAULT_NAV)
    expect(first.notify).toEqual(DEFAULT_NOTIFY)
    expect(first.period_items).toEqual(DEFAULT_PERIOD_ITEMS)
    expect(first.calendar).toEqual(DEFAULT_CALENDAR)
    expect(first.effects).toEqual(DEFAULT_EFFECTS)

    const second = await updateUserPrefs(db, 'u1', {
      effects: { ...DEFAULT_EFFECTS, strike: 'marker', monthTurn: 'slide', noteFlat: false },
    })
    expect(second.theme).toEqual({ v: 1, marker: 'pink', base: 'dark' })
    expect(second.effects).toEqual({ ...DEFAULT_EFFECTS, strike: 'marker', monthTurn: 'slide', noteFlat: false })
    expect(second.calendar).toEqual(DEFAULT_CALENDAR)

    const third = await updateUserPrefs(db, 'u1', {
      calendar: {
        ...DEFAULT_CALENDAR,
        showOffWeekCourses: true,
        customTimes: ['08:25'],
      },
    })
    expect(third.calendar.showOffWeekCourses).toBe(true)
    expect(third.calendar.customTimes).toEqual(['08:25'])
    expect(third.theme).toEqual({ v: 1, marker: 'pink', base: 'dark' })
    expect(third.effects).toEqual({ ...DEFAULT_EFFECTS, strike: 'marker', monthTurn: 'slide', noteFlat: false })
  })

  it('写入严格校验，非法或多余字段拒绝且不改动数据', async () => {
    await updateUserPrefs(db, 'u1', {
      theme: { v: 1, marker: 'blue', base: 'light' },
    })
    await expect(
      updateUserPrefs(db, 'u1', {
        theme: {
          v: 1,
          marker: 'blue',
          base: 'light',
          extra: true,
        } as never,
      }),
    ).rejects.toThrow()
    await expect(
      updateUserPrefs(db, 'u1', {
        notify: { ...DEFAULT_NOTIFY, summary: { enabled: true, time: '7:30' } },
      } as never),
    ).rejects.toThrow()
    await expect(
      updateUserPrefs(db, 'u1', { unknown: true } as never),
    ).rejects.toThrow()
    const stored = await getUserPrefs(db, 'u1')
    expect(stored.theme).toEqual({ v: 1, marker: 'blue', base: 'light' })
    expect(stored.effects).toEqual(DEFAULT_EFFECTS)
  })

  it('没有记录时并发写两项，两项都要在', async () => {
    await Promise.all([
      updateUserPrefs(db, 'u1', {
        theme: { v: 1, marker: 'pink', base: 'dark' },
      }),
      updateUserPrefs(db, 'u1', {
        effects: { ...DEFAULT_EFFECTS, strike: 'marker', monthTurn: 'slide', noteFlat: false },
      }),
    ])
    const prefs = await getUserPrefs(db, 'u1')
    expect(prefs.theme).toEqual({ v: 1, marker: 'pink', base: 'dark' })
    expect(prefs.effects).toEqual({ ...DEFAULT_EFFECTS, strike: 'marker', monthTurn: 'slide', noteFlat: false })
    const rows = await queryAll<{ count: number }>(
      `SELECT count(*) AS count FROM user_prefs WHERE user_id = 'u1'`,
    )
    expect(rows[0].count).toBe(1)
  })

  it('已有记录时并发写不同项，互不覆盖', async () => {
    await updateUserPrefs(db, 'u1', {
      theme: { v: 1, marker: 'blue', base: 'light' },
    })
    await Promise.all([
      updateUserPrefs(db, 'u1', { nav: ['today', 'calendar', 'me'] }),
      updateUserPrefs(db, 'u1', {
        effects: { ...DEFAULT_EFFECTS, strike: 'marker', monthTurn: 'slide', noteFlat: false },
      }),
      updateUserPrefs(db, 'u1', {
        calendar: {
          ...DEFAULT_CALENDAR,
          showOffWeekCourses: true,
        },
      }),
    ])
    const prefs = await getUserPrefs(db, 'u1')
    expect(prefs.theme).toEqual({ v: 1, marker: 'blue', base: 'light' })
    expect(prefs.nav).toEqual(['today', 'calendar', 'me'])
    expect(prefs.effects).toEqual({ ...DEFAULT_EFFECTS, strike: 'marker', monthTurn: 'slide', noteFlat: false })
    expect(prefs.calendar.showOffWeekCourses).toBe(true)
  })

  it('不会把其他项的默认值写进数据库（未传列为 NULL）', async () => {
    await updateUserPrefs(db, 'u1', {
      theme: { v: 1, marker: 'green', base: 'dark' },
    })
    const rows = await queryAll<{
      theme: string | null
      nav: string | null
      notify: string | null
      period_items: string | null
      calendar: string | null
      effects: string | null
    }>(
      `SELECT theme, nav, notify, period_items, calendar, effects
       FROM user_prefs WHERE user_id = 'u1'`,
    )
    expect(rows).toHaveLength(1)
    expect(JSON.parse(rows[0].theme ?? 'null')).toEqual({
      v: 1,
      marker: 'green',
      base: 'dark',
    })
    expect(rows[0].nav).toBeNull()
    expect(rows[0].notify).toBeNull()
    expect(rows[0].period_items).toBeNull()
    expect(rows[0].calendar).toBeNull()
    expect(rows[0].effects).toBeNull()
    // 读取时其他项仍从 shared/schemas 的默认值回退
    const prefs = await getUserPrefs(db, 'u1')
    expect(prefs.notify).toEqual(DEFAULT_NOTIFY)
    expect(prefs.calendar).toEqual(DEFAULT_CALENDAR)
  })

  it('不同用户的设置互不影响，只操作传入的 user_id', async () => {
    await updateUserPrefs(db, 'u1', {
      theme: { v: 1, marker: 'green', base: 'dark' },
    })
    await updateUserPrefs(db, 'u2', {
      nav: ['today', 'calendar', 'me'],
    })
    expect((await getUserPrefs(db, 'u1')).theme).toEqual({
      v: 1,
      marker: 'green',
      base: 'dark',
    })
    expect((await getUserPrefs(db, 'u1')).nav).toEqual(DEFAULT_NAV)
    expect((await getUserPrefs(db, 'u2')).theme).toEqual(DEFAULT_THEME)
    expect((await getUserPrefs(db, 'u2')).nav).toEqual([
      'today',
      'calendar',
      'me',
    ])
    expect(await getUserPrefs(db, 'missing-user')).toEqual(DEFAULT_USER_PREFS)
  })

  it('旧数据损坏时某一项回退默认，其他项仍能读出', async () => {
    await updateUserPrefs(db, 'u1', {
      theme: { v: 1, marker: 'pink', base: 'dark' },
      effects: { ...DEFAULT_EFFECTS, strike: 'marker', monthTurn: 'slide', noteFlat: false },
    })
    await execSql(
      `UPDATE user_prefs SET notify = '{bad', period_items = '{"flow":"bad"}'
       WHERE user_id = 'u1'`,
    )
    const prefs = await getUserPrefs(db, 'u1')
    expect(prefs.theme).toEqual({ v: 1, marker: 'pink', base: 'dark' })
    expect(prefs.effects).toEqual({ ...DEFAULT_EFFECTS, strike: 'marker', monthTurn: 'slide', noteFlat: false })
    expect(prefs.notify).toEqual(DEFAULT_NOTIFY)
    expect(prefs.period_items).toEqual(DEFAULT_PERIOD_ITEMS)
  })

  it('festivalNewYear 写入时只能变大', async () => {
    await updateUserPrefs(db, 'u1', {
      effects: { ...DEFAULT_EFFECTS, festivalNewYear: 2027 },
    })
    const smaller = await updateUserPrefs(db, 'u1', {
      effects: { ...DEFAULT_EFFECTS, festivalNewYear: 2026 },
    })
    expect(smaller.effects.festivalNewYear).toBe(2027)
    const bigger = await updateUserPrefs(db, 'u1', {
      effects: { ...DEFAULT_EFFECTS, festivalNewYear: 2028 },
    })
    expect(bigger.effects.festivalNewYear).toBe(2028)
  })
})
