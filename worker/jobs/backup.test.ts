// 备份与软删除清理测试：走真的 scheduled、真的 D1、真的 KV。
// 期望值写死；不联网、不写日志里的个人数据。
import { env } from 'cloudflare:test'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { encryptText } from '../platform/crypto.ts'
import { getEncryptionKey } from '../platform/secrets.ts'
import { newUuidV7 } from '../platform/id.ts'
import {
  clearData,
  execSql,
  insertUser,
  prepareDatabase,
  queryAll,
} from '../platform/test-utils.ts'
import { DEFAULT_NOTIFY } from '../../shared/schemas/notify.ts'
import type { FetchLike } from '../services/push/http.ts'
import cron from '../cron.ts'
import {
  BACKUP_COLUMNS,
  BACKUP_TABLE_ORDER,
  serializeUserBackup,
  type BackupMetadata,
  type BackupState,
} from './backup.ts'

const ENCRYPTION_KEY = 'FAKEKEYFORENCRYPTIONTEST0000000000000000000='
const SENDKEY = 'SCTFAKEBACKUPKEY000000'
const CONSOLE_METHODS = ['log', 'info', 'warn', 'error', 'debug'] as const
const DAY_MS = 24 * 60 * 60 * 1000

let output: string[] = []

beforeEach(async () => {
  await prepareDatabase()
  output = []
  for (const method of CONSOLE_METHODS) {
    vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
      output.push(args.map((arg) => String(arg)).join(' '))
    })
  }
  // 每个用例开始前清空测试 KV，避免互相影响。
  const kv = env.BACKUP as KVNamespace
  for (;;) {
    const page = await kv.list()
    for (const key of page.keys) await kv.delete(key.name)
    if (page.list_complete) break
  }
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function testEnv(overrides: Record<string, unknown> = {}): Env {
  return {
    ...(env as unknown as Record<string, unknown>),
    ENCRYPTION_KEY,
    ...overrides,
  } as Env
}

function testKey(): Uint8Array {
  const key = getEncryptionKey({ ENCRYPTION_KEY })
  if (!key) throw new Error('测试假密钥应当能解析')
  return key
}

function controller(scheduledTime: number): ScheduledController {
  return {
    scheduledTime,
    cron: '* * * * *',
    noRetry() {},
  } as ScheduledController
}

/** 北京时间 → 毫秒时间戳。 */
function beijing(date: string, time: string): number {
  const [year, month, day] = date.split('-').map(Number)
  const [hour, minute] = time.split(':').map(Number)
  return Date.UTC(year, month - 1, day, hour - 8, minute)
}

function emptyFetch(): FetchLike {
  return async () => new Response('', { status: 500 })
}

async function runScheduled(
  at: number,
  envValue: Env = testEnv(),
  fetchImpl: FetchLike = emptyFetch(),
): Promise<void> {
  vi.stubGlobal('fetch', fetchImpl)
  await cron.scheduled(controller(at), envValue, {} as ExecutionContext)
}

async function readState(): Promise<BackupState> {
  const raw = await (env.BACKUP as KVNamespace).get('backup-state')
  if (raw === null) {
    return {
      lastSuccessDate: null,
      failDate: null,
      failCount: 0,
      alertDate: null,
      wechatDate: null,
      cleanupDate: null,
    }
  }
  return JSON.parse(raw) as BackupState
}

async function readBackup(date: string): Promise<string | null> {
  return (env.BACKUP as KVNamespace).get(`backup/${date}`)
}

interface BackupJson {
  app: string
  schemaVersion: number
  exportedAt: string
  users: Array<{
    userId: string
    tables: Record<string, Array<Record<string, unknown>>>
  }>
}

async function readBackupJson(date: string): Promise<BackupJson> {
  const raw = await readBackup(date)
  if (raw === null) throw new Error(`没有 backup/${date}`)
  return JSON.parse(raw) as BackupJson
}

function makeKv(overrides: {
  get?: (key: string) => Promise<string | null>
  put?: (
    key: string,
    value: string,
    options?: KVNamespacePutOptions,
  ) => Promise<void>
  delete?: (key: string) => Promise<void>
  list?: (options?: KVNamespaceListOptions) => Promise<KVNamespaceListResult<unknown, string>>
}): KVNamespace {
  const base = env.BACKUP as KVNamespace
  const kv = {
    get: overrides.get ?? ((key: string) => base.get(key)),
    put:
      overrides.put ??
      ((key: string, value: string, options?: KVNamespacePutOptions) =>
        base.put(key, value, options)),
    delete: overrides.delete ?? ((key: string) => base.delete(key)),
    list:
      overrides.list ??
      ((options?: KVNamespaceListOptions) => base.list(options)),
  }
  return kv as unknown as KVNamespace
}

function makeFailingDb(failUserId: string, isActive: () => boolean): Env['DB'] {
  const rawDb = Reflect.get(env, 'DB') as Env['DB']
  return new Proxy(rawDb, {
    get(target, prop) {
      const value = Reflect.get(target, prop, target)
      if (prop !== 'prepare' || typeof value !== 'function') {
        return typeof value === 'function' ? value.bind(target) : value
      }
      return (sql: string) => {
        const statement = (
          value as (text: string) => ReturnType<Env['DB']['prepare']>
        ).call(target, sql)
        return new Proxy(statement, {
          get(stmt, stmtProp) {
            const stmtValue = Reflect.get(stmt, stmtProp, stmt)
            if (stmtProp !== 'bind' || typeof stmtValue !== 'function') {
              return typeof stmtValue === 'function'
                ? stmtValue.bind(stmt)
                : stmtValue
            }
            return (...params: unknown[]) => {
              if (
                isActive() &&
                sql.includes('FROM "events"') &&
                params.includes(failUserId)
              ) {
                throw new Error('fake user fetch error')
              }
              return (
                stmtValue as (
                  ...args: unknown[]
                ) => ReturnType<Env['DB']['prepare']>
              ).apply(stmt, params)
            }
          },
        }) as ReturnType<Env['DB']['prepare']>
      }
    },
  }) as Env['DB']
}

async function setPrefs(
  userId: string,
  prefs: {
    theme?: string | null
    nav?: string | null
    notify?: string | null
    period_items?: string | null
    calendar?: string | null
    effects?: string | null
    updated_at?: string
  } = {},
): Promise<void> {
  await execSql(
    `INSERT INTO user_prefs (
       user_id, theme, nav, notify, period_items, calendar, effects, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET
       theme = excluded.theme,
       nav = excluded.nav,
       notify = excluded.notify,
       period_items = excluded.period_items,
       calendar = excluded.calendar,
       effects = excluded.effects,
       updated_at = excluded.updated_at`,
    [
      userId,
      prefs.theme ?? null,
      prefs.nav ?? null,
      prefs.notify ?? JSON.stringify(DEFAULT_NOTIFY),
      prefs.period_items ?? null,
      prefs.calendar ?? null,
      prefs.effects ?? null,
      prefs.updated_at ?? '2026-12-01T00:00:00.000Z',
    ],
  )
}

interface SeedEvent {
  id?: string
  userId: string
  title?: string
  note?: string
  kind?: 'event' | 'deadline'
  categoryId?: string | null
  date?: string
  allDay?: number
  startTime?: string | null
  endTime?: string | null
  ruleType?: string
  ruleParams?: string | null
  remindMinutes?: number | null
  completedAt?: string | null
  deletedAt?: string | null
  saveId?: string
}

async function seedEvent(input: SeedEvent): Promise<string> {
  const id = input.id ?? newUuidV7()
  await execSql(
    `INSERT INTO events (
       id, user_id, title, note, kind, category_id, date,
       all_day, start_time, end_time, tz, rule_type, rule_params,
       remind_minutes, quadrant, completed_at, save_id, visibility,
       created_at, updated_at, deleted_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Asia/Shanghai', ?, ?, ?, NULL, ?, ?, 'private',
               '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z', ?)`,
    [
      id,
      input.userId,
      input.title ?? '日程',
      input.note ?? '',
      input.kind ?? 'event',
      input.categoryId ?? null,
      input.date ?? '2026-12-15',
      input.allDay ?? 0,
      input.startTime ?? '09:00',
      input.endTime ?? '10:00',
      input.ruleType ?? 'none',
      input.ruleParams ?? null,
      input.remindMinutes ?? null,
      input.completedAt ?? null,
      input.saveId ?? '',
      input.deletedAt ?? null,
    ],
  )
  return id
}

async function seedCategory(
  userId: string,
  input: {
    id?: string
    name?: string
    isDefault?: number
    deletedAt?: string | null
  } = {},
): Promise<string> {
  const id = input.id ?? newUuidV7()
  await execSql(
    `INSERT INTO categories (
       id, user_id, name, color, sort, is_default, parent_id, polarity,
       deviation_factor, created_at, updated_at, deleted_at
     ) VALUES (?, ?, ?, 'gray', 0, ?, NULL, 0, 1,
               '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z', ?)`,
    [id, userId, input.name ?? '分类', input.isDefault ?? 0, input.deletedAt ?? null],
  )
  return id
}

async function seedServerchan(userId: string): Promise<void> {
  const secret = await encryptText(testKey(), SENDKEY, {
    userId,
    purpose: 'push:serverchan',
  })
  if (!secret) throw new Error('测试加密失败')
  await execSql(
    `INSERT INTO push_channels (
       id, user_id, provider, secret_encrypted, enabled, state
     ) VALUES (?, ?, 'serverchan', ?, 1, 'ok')`,
    [newUuidV7(), userId, secret],
  )
}

function quietNotify(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    ...DEFAULT_NOTIFY,
    summary: { enabled: false, time: '07:30' },
    deadline: { ...DEFAULT_NOTIFY.deadline, enabled: false },
    itemReminder: { enabled: false },
    holiday: { enabled: false },
    backup: { enabled: false },
    ...extra,
  }
}

function genericInsertColumns(table: string): string[] {
  return Object.entries(BACKUP_COLUMNS[table] ?? {})
    .filter(([, backed]) => backed)
    .map(([column]) => column)
}

async function restoreBackup(json: BackupJson): Promise<void> {
  // 先把所有用户建好，再还原各人的表（共享关系会引用另一位用户）。
  for (const user of json.users) {
    for (const row of user.tables.users ?? []) {
      await execSql(
        `INSERT INTO users (
           id, username, nickname, password_hash, password_salt,
           password_iterations, role, created_at
         ) VALUES (?, ?, ?, 'restored-hash', 'restored-salt', 1, ?, ?)`,
        [row.id, row.username, row.nickname, row.role, row.created_at],
      )
    }
  }
  for (const user of json.users) {
    for (const table of BACKUP_TABLE_ORDER) {
      if (table === 'users') continue
      const rows = user.tables[table] ?? []
      for (const row of rows) {
        if (table === 'push_channels') {
          await execSql(
            `INSERT INTO push_channels (
               id, user_id, provider, secret_encrypted, enabled
             ) VALUES (?, ?, ?, 'restored-secret', ?)`,
            [newUuidV7(), user.userId, row.provider, row.enabled],
          )
          continue
        }
        const columns = genericInsertColumns(table)
        const placeholders = columns.map(() => '?').join(', ')
        const values = columns.map((column) => row[column] ?? null)
        await execSql(
          `INSERT INTO "${table}" (${columns.map((c) => `"${c}"`).join(', ')})
           VALUES (${placeholders})`,
          values,
        )
      }
    }
  }
}

describe('备份清单与时间规则 B1–B4', () => {
  it('数据库里每张表、每一列都在清单里写明备或不备', async () => {
    const tables = await queryAll<{ name: string }>(
      `SELECT name FROM sqlite_master
        WHERE type = 'table'
          AND name NOT LIKE 'sqlite_%'
          AND name <> 'd1_migrations'
        ORDER BY name`,
    )
    const tableNames = tables.map((row) => row.name).sort()
    expect(tableNames).toEqual(Object.keys(BACKUP_COLUMNS).sort())
    for (const table of tableNames) {
      const columns = await queryAll<{ name: string }>(
        `PRAGMA table_info("${table}")`,
      )
      const names = columns.map((column) => column.name).sort()
      const listed = BACKUP_COLUMNS[table]
      expect(listed, table).toBeTruthy()
      expect(Object.keys(listed).sort(), table).toEqual(names)
      for (const column of names) {
        expect(typeof listed[column], `${table}.${column}`).toBe('boolean')
      }
    }
    // 备份里出现的表必须都在清单里且至少备了一列。
    for (const table of BACKUP_TABLE_ORDER) {
      expect(
        Object.values(BACKUP_COLUMNS[table] ?? {}).some(Boolean),
        table,
      ).toBe(true)
    }
  })

  it('B1/B2：02:59 和 02:55 不做，03:05 做，当天不再做，第二天再做', async () => {
    await insertUser('u-time', 'u_time')
    await setPrefs('u-time')

    await runScheduled(beijing('2026-12-15', '02:55'))
    expect(await readState()).toMatchObject({
      lastSuccessDate: null,
      failCount: 0,
    })
    await runScheduled(beijing('2026-12-15', '02:59'))
    expect(await readBackup('2026-12-15')).toBeNull()
    // 不是 5 的倍数分钟，连 backup-state 都不该读。
    const getSpy = vi.fn(async () => null)
    await runScheduled(
      beijing('2026-12-15', '03:01'),
      testEnv({ BACKUP: makeKv({ get: getSpy }) }),
    )
    expect(getSpy).not.toHaveBeenCalled()

    await runScheduled(beijing('2026-12-15', '03:05'))
    expect(await readBackup('2026-12-15')).not.toBeNull()
    expect((await readState()).lastSuccessDate).toBe('2026-12-15')

    // 当天后面不再做：把当天备份改成旧内容，再跑也不应该被覆盖。
    const kv = env.BACKUP as KVNamespace
    await kv.put('backup/2026-12-15', '{"marker":"already-backed-up"}')
    await runScheduled(beijing('2026-12-15', '03:10'))
    await runScheduled(beijing('2026-12-15', '12:00'))
    expect(await readBackup('2026-12-15')).toBe(
      '{"marker":"already-backed-up"}',
    )

    await runScheduled(beijing('2026-12-16', '03:05'))
    expect(await readBackup('2026-12-16')).not.toBeNull()
    expect((await readState()).lastSuccessDate).toBe('2026-12-16')
  })

  it('跨年、跨月的键按北京时间；洛杉矶时区的用户也按北京时间', async () => {
    await insertUser('u-la', 'u_la')
    await setPrefs('u-la', {
      notify: JSON.stringify({
        ...quietNotify(),
        tz: 'America/Los_Angeles',
      }),
    })

    await runScheduled(beijing('2026-12-31', '03:05'))
    expect(await readBackup('2026-12-31')).not.toBeNull()
    expect((await readState()).lastSuccessDate).toBe('2026-12-31')

    await runScheduled(beijing('2027-01-01', '03:05'))
    expect(await readBackup('2027-01-01')).not.toBeNull()
    expect((await readState()).lastSuccessDate).toBe('2027-01-01')

    await runScheduled(beijing('2027-02-01', '03:05'))
    expect(await readBackup('2027-02-01')).not.toBeNull()
  })

  it('B3/B4：03:09 不清理，03:10 以后当天备份成功才清理；29 天留、31 天删，别的不动', async () => {
    await insertUser('u-clean', 'u_clean')
    await setPrefs('u-clean', { notify: JSON.stringify(quietNotify()) })
    const activeCategory = await seedCategory('u-clean', { name: '正常分类' })
    const oldCategory = await seedCategory('u-clean', {
      name: '旧分类',
      deletedAt: new Date(beijing('2026-12-15', '03:05') - 31 * DAY_MS).toISOString(),
    })
    const recentCategory = await seedCategory('u-clean', {
      name: '近分类',
      deletedAt: new Date(beijing('2026-12-15', '03:05') - 29 * DAY_MS).toISOString(),
    })
    const activeEvent = await seedEvent({
      userId: 'u-clean',
      title: '正常日程',
      categoryId: activeCategory,
    })
    const oldEvent = await seedEvent({
      userId: 'u-clean',
      title: '旧日程',
      categoryId: oldCategory,
      deletedAt: new Date(beijing('2026-12-15', '03:05') - 31 * DAY_MS).toISOString(),
    })
    const recentEvent = await seedEvent({
      userId: 'u-clean',
      title: '近日程',
      categoryId: recentCategory,
      deletedAt: new Date(beijing('2026-12-15', '03:05') - 29 * DAY_MS).toISOString(),
    })
    await execSql(
      `INSERT INTO event_overrides (id, event_id, user_id, occurrence_date, action, patch)
       VALUES (?, ?, 'u-clean', '2026-12-15', 'modify', '{}')`,
      [newUuidV7(), oldEvent],
    )
    await execSql(
      `INSERT INTO event_overrides (id, event_id, user_id, occurrence_date, action, patch)
       VALUES (?, ?, 'u-clean', '2026-12-15', 'modify', '{}')`,
      [newUuidV7(), recentEvent],
    )
    await execSql(
      `INSERT INTO event_overrides (id, event_id, user_id, occurrence_date, action, patch)
       VALUES (?, ?, 'u-clean', '2026-12-16', 'cancel', '{}')`,
      [newUuidV7(), activeEvent],
    )

    // 03:05 备份成功，但还没到 03:10，不清理。
    await runScheduled(beijing('2026-12-15', '03:05'))
    expect(
      (await queryAll<{ id: string }>(`SELECT id FROM events WHERE id = ?`, [oldEvent]))
        .length,
    ).toBe(1)
    await runScheduled(beijing('2026-12-15', '03:09'))
    expect(
      (await queryAll<{ id: string }>(`SELECT id FROM events WHERE id = ?`, [oldEvent]))
        .length,
    ).toBe(1)

    await runScheduled(beijing('2026-12-15', '03:10'))
    const remainingEvents = await queryAll<{ id: string }>(
      `SELECT id FROM events ORDER BY id`,
    )
    expect(remainingEvents.map((row) => row.id).sort()).toEqual(
      [activeEvent, recentEvent].sort(),
    )
    const remainingCategories = await queryAll<{ id: string }>(
      `SELECT id FROM categories ORDER BY id`,
    )
    expect(remainingCategories.map((row) => row.id).sort()).toEqual(
      [activeCategory, recentCategory].sort(),
    )
    const remainingOverrides = await queryAll<{ event_id: string }>(
      `SELECT event_id FROM event_overrides ORDER BY event_id`,
    )
    expect(remainingOverrides.map((row) => row.event_id).sort()).toEqual(
      [recentEvent, activeEvent].sort(),
    )
    // 删分类不能带走日程：正常日程还在，分类还在。
    const keptEvent = await queryAll<{ title: string; category_id: string | null }>(
      `SELECT title, category_id FROM events WHERE id = ?`,
      [activeEvent],
    )
    expect(keptEvent[0]?.title).toBe('正常日程')
    expect(keptEvent[0]?.category_id).toBe(activeCategory)
    // 第二天 03:10 不再重复清理（状态里记了 cleanupDate）。
    expect((await readState()).cleanupDate).toBe('2026-12-15')
  })

  it('备份没成功时 03:10 不清理软删除数据', async () => {
    await insertUser('u-noclean', 'u_noclean')
    await setPrefs('u-noclean', { notify: JSON.stringify(quietNotify()) })
    const deletedEvent = await seedEvent({
      userId: 'u-noclean',
      deletedAt: new Date(beijing('2026-12-15', '03:10') - 31 * DAY_MS).toISOString(),
    })
    const base = env.BACKUP as KVNamespace
    const failingKv = makeKv({
      put: async (key, value, options) => {
        if (key.startsWith('backup/')) throw new Error('kv write fail')
        await base.put(key, value, options)
      },
    })
    await runScheduled(
      beijing('2026-12-15', '03:10'),
      testEnv({ BACKUP: failingKv }),
    )
    expect((await readState()).lastSuccessDate).toBeNull()
    expect(
      (
        await queryAll<{ id: string }>(`SELECT id FROM events WHERE id = ?`, [
          deletedEvent,
        ])
      ).length,
    ).toBe(1)
  })
})

describe('能还原、内容与保留份数', () => {
  it('两个人各种日程与偏好：备份写回空库再备份，两份 tables 一字不差；单用户导出格式可用', async () => {
    const users = [
      { id: 'u-restore-a', username: 'u_restore_a', role: 'admin' as const },
      { id: 'u-restore-b', username: 'u_restore_b', role: 'user' as const },
    ]
    for (const user of users) {
      await insertUser(user.id, user.username, user.role)
      await setPrefs(user.id, {
        theme: JSON.stringify({ v: 1, marker: 'pink', base: 'dark' }),
        nav: JSON.stringify(['today', 'calendar', 'me']),
        notify: JSON.stringify({
          ...DEFAULT_NOTIFY,
          summary: { enabled: true, time: '08:15', text: '自定义“提醒”\\n第二行' },
          tz: user.id.endsWith('a') ? 'America/Los_Angeles' : 'Asia/Shanghai',
        }),
        period_items: JSON.stringify({ flow: true, flowHandle: 'cloud' }),
        calendar: JSON.stringify({
          showPeriodDots: true,
          customTimes: ['08:25'],
          customDates: [{ n: 3, unit: 'day' }],
        }),
        effects: JSON.stringify({ strike: 'pen', monthTurn: 'slide', noteFlat: true }),
      })
    }
    const catA = await seedCategory('u-restore-a', { name: '工作🌼', isDefault: 1 })
    const catB = await seedCategory('u-restore-b', { name: '生活' })
    await execSql(
      `INSERT INTO shares (
         id, owner_user_id, grantee_user_id, module, permission,
         show_fertility, share_intimacy, grantee_notify, created_at, revoked_at
       ) VALUES (?, 'u-restore-a', 'u-restore-b', 'period', 'view', 1, 0, 1,
                 '2026-12-02T00:00:00.000Z', NULL)`,
      [newUuidV7()],
    )
    // 重复日程 + 单次修改（modify / cancel）
    const recurring = await seedEvent({
      id: 'ev-recurring',
      userId: 'u-restore-a',
      title: '每周"例会"🌼',
      note: "说 '你好'\n换行",
      categoryId: catA,
      date: '2026-12-01',
      startTime: '10:00',
      endTime: '11:00',
      ruleType: 'rrule',
      ruleParams: JSON.stringify({ rrule: 'FREQ=WEEKLY;BYDAY=TU' }),
      remindMinutes: 15,
    })
    await execSql(
      `INSERT INTO event_overrides (
         id, event_id, user_id, occurrence_date, action, patch, completed_at
       ) VALUES (?, ?, 'u-restore-a', '2026-12-08', 'modify', ?, ?)`,
      [
        newUuidV7(),
        recurring,
        JSON.stringify({ title: '改过的“标题”' }),
        '2026-12-08T01:00:00.000Z',
      ],
    )
    await execSql(
      `INSERT INTO event_overrides (
         id, event_id, user_id, occurrence_date, action, patch, completed_at
       ) VALUES (?, ?, 'u-restore-a', '2026-12-15', 'cancel', '{}', NULL)`,
      [newUuidV7(), recurring],
    )
    // 跨夜
    await seedEvent({
      id: 'ev-overnight',
      userId: 'u-restore-a',
      title: '跨夜',
      date: '2026-12-20',
      startTime: '23:00',
      endTime: '01:30',
    })
    // 截止
    await seedEvent({
      id: 'ev-deadline',
      userId: 'u-restore-b',
      title: '截止“作业”',
      kind: 'deadline',
      categoryId: catB,
      date: '2026-12-21',
      allDay: 1,
      startTime: null,
      endTime: null,
    })
    // 软删除还没清掉的
    await seedEvent({
      id: 'ev-soft-deleted',
      userId: 'u-restore-b',
      title: '软删除',
      deletedAt: '2026-12-14T00:00:00.000Z',
    })
    await seedServerchan('u-restore-a')
    await seedServerchan('u-restore-b')

    await runScheduled(
      beijing('2026-12-15', '03:05'),
      testEnv(),
      emptyFetch(),
    )
    const first = await readBackupJson('2026-12-15')
    expect(first.app).toBe('xiaorizi')
    expect(first.schemaVersion).toBe(1)
    expect(first.exportedAt).toBe('2026-12-14T19:05:00.000Z')
    expect(first.users.map((user) => user.userId)).toEqual([
      'u-restore-a',
      'u-restore-b',
    ])
    expect(first.users[0]?.tables.users?.[0]).toEqual({
      id: 'u-restore-a',
      username: 'u_restore_a',
      nickname: 'u_restore_a',
      role: 'admin',
      created_at: first.users[0]?.tables.users?.[0]?.created_at,
    })
    expect(first.users[0]?.tables.push_channels).toEqual([
      { provider: 'serverchan', enabled: 1 },
    ])
    // 单用户导出函数：格式见 04 第 9 节。
    const single = JSON.parse(
      serializeUserBackup(
        'u-restore-a',
        {
          users: JSON.stringify(first.users[0]?.tables.users ?? []),
          user_prefs: JSON.stringify(first.users[0]?.tables.user_prefs ?? []),
          categories: JSON.stringify(first.users[0]?.tables.categories ?? []),
          events: JSON.stringify(first.users[0]?.tables.events ?? []),
          event_overrides: JSON.stringify(
            first.users[0]?.tables.event_overrides ?? [],
          ),
          shares: JSON.stringify(first.users[0]?.tables.shares ?? []),
          push_channels: JSON.stringify(
            first.users[0]?.tables.push_channels ?? [],
          ),
        },
        first.exportedAt,
      ),
    ) as {
      app: string
      schemaVersion: number
      exportedAt: string
      userId: string
      tables: Record<string, unknown>
    }
    expect(single.userId).toBe('u-restore-a')
    expect(single.schemaVersion).toBe(1)
    expect(single.tables.events).toEqual(first.users[0]?.tables.events)

    // 往空库写回去，再备份一次。
    await clearData()
    await restoreBackup(first)
    await runScheduled(
      beijing('2026-12-16', '03:05'),
      testEnv(),
      emptyFetch(),
    )
    const second = await readBackupJson('2026-12-16')
    expect(second.users.map((user) => [user.userId, user.tables])).toEqual(
      first.users.map((user) => [user.userId, user.tables]),
    )
    expect(JSON.stringify(second.users)).toBe(JSON.stringify(first.users))
  })

  it('备份内容里搜不到密码哈希、盐、会话、恢复码、SendKey、令牌、邀请码等假值', async () => {
    await insertUser('u-secret', 'u_secret', 'admin')
    await execSql(
      `UPDATE users
          SET password_hash = 'SECRET_PASSWORD_HASH_X',
              password_salt = 'SECRET_PASSWORD_SALT_X',
              password_iterations = 123
        WHERE id = 'u-secret'`,
    )
    await setPrefs('u-secret', { notify: JSON.stringify(quietNotify()) })
    await execSql(
      `INSERT INTO sessions (id, user_id, token_hash, expires_at)
       VALUES (?, 'u-secret', 'SECRET_SESSION_TOKEN_X', '2030-01-01T00:00:00Z')`,
      [newUuidV7()],
    )
    await execSql(
      `INSERT INTO recovery_codes (id, user_id, code_hash)
       VALUES (?, 'u-secret', 'SECRET_RECOVERY_CODE_X')`,
      [newUuidV7()],
    )
    await execSql(
      `INSERT INTO push_channels (
         id, user_id, provider, secret_encrypted, enabled,
         session_encrypted, updates_cursor, last_error, last_spoke_at
       ) VALUES (?, 'u-secret', 'clawbot', 'SECRET_SENDKEY_X', 1,
                 'SECRET_CLAWBOT_TOKEN_X', 'SECRET_CURSOR_X',
                 'SECRET_ERROR_X', '2026-12-01T00:00:00Z')`,
      [newUuidV7()],
    )
    await execSql(
      `INSERT INTO invites (id, code_hash, expires_at)
       VALUES (?, 'SECRET_INVITE_CODE_X', '2027-01-01T00:00:00Z')`,
      [newUuidV7()],
    )
    await execSql(
      `INSERT INTO login_attempts (key, failed_count, locked_until)
       VALUES ('SECRET_LOGIN_KEY_X', 1, NULL)`,
    )
    await execSql(
      `INSERT INTO push_log (id, user_id, kind, dedupe_key, error)
       VALUES (?, 'u-secret', 'summary', 'SECRET_PUSH_LOG_DEDUPE_X', 'SECRET_PUSH_LOG_ERROR_X')`,
      [newUuidV7()],
    )
    await execSql(
      `INSERT INTO alerts (id, user_id, kind, message)
       VALUES (?, 'u-secret', 'push_failed', 'SECRET_ALERT_MESSAGE_X')`,
      [newUuidV7()],
    )
    await runScheduled(beijing('2026-12-15', '03:05'))
    const raw = await readBackup('2026-12-15')
    expect(raw).not.toBeNull()
    const text = raw ?? ''
    for (const secret of [
      'SECRET_PASSWORD_HASH_X',
      'SECRET_PASSWORD_SALT_X',
      'SECRET_SESSION_TOKEN_X',
      'SECRET_RECOVERY_CODE_X',
      'SECRET_SENDKEY_X',
      'SECRET_CLAWBOT_TOKEN_X',
      'SECRET_CURSOR_X',
      'SECRET_ERROR_X',
      'SECRET_INVITE_CODE_X',
      'SECRET_LOGIN_KEY_X',
      'SECRET_PUSH_LOG_DEDUPE_X',
      'SECRET_PUSH_LOG_ERROR_X',
      'SECRET_ALERT_MESSAGE_X',
    ]) {
      expect(text, secret).not.toContain(secret)
    }
    // 只留微信绑定种类与开关。
    const parsed = JSON.parse(text) as BackupJson
    expect(parsed.users[0]?.tables.push_channels).toEqual([
      { provider: 'clawbot', enabled: 1 },
    ])
  })

  it('保留最新 30 份；中间断十天旧备份不被删光', async () => {
    const kv = env.BACKUP as KVNamespace
    await insertUser('u-keep', 'u_keep')
    await setPrefs('u-keep', { notify: JSON.stringify(quietNotify()) })

    // 断档场景：20 份旧备份，跨度超过 30 天，中间空十天；总数不到 30，一份都不删。
    const oldDates = [
      '2026-10-01',
      '2026-10-02',
      '2026-10-03',
      '2026-10-04',
      '2026-10-05',
      '2026-10-20',
      '2026-10-21',
      '2026-10-22',
      '2026-10-23',
      '2026-10-24',
      '2026-11-10',
      '2026-11-11',
      '2026-11-12',
      '2026-11-13',
      '2026-11-14',
      '2026-11-15',
      '2026-11-16',
      '2026-11-17',
      '2026-11-18',
      '2026-11-19',
    ]
    for (const date of oldDates) {
      await kv.put(`backup/${date}`, '{}')
    }
    await runScheduled(beijing('2026-12-15', '03:05'))
    const afterFirst = await kv.list({ prefix: 'backup/' })
    expect(afterFirst.keys.map((key) => key.name).sort()).toEqual(
      [...oldDates, '2026-12-15'].map((date) => `backup/${date}`).sort(),
    )
  })

  it('第 31 份以后只留最新 30 份', async () => {
    const kv = env.BACKUP as KVNamespace
    await insertUser('u-keep30', 'u_keep30')
    await setPrefs('u-keep30', { notify: JSON.stringify(quietNotify()) })
    const dates: string[] = []
    for (let i = 1; i <= 30; i += 1) {
      const date = `2026-11-${String(i).padStart(2, '0')}`
      dates.push(date)
      await kv.put(`backup/${date}`, '{}')
    }
    await runScheduled(beijing('2026-12-15', '03:05'))
    const after = await kv.list({ prefix: 'backup/' })
    const names = after.keys.map((key) => key.name).sort()
    expect(names).toHaveLength(30)
    expect(names).toContain('backup/2026-12-15')
    expect(names).toContain('backup/2026-11-30')
    expect(names).not.toContain('backup/2026-11-01')
    const metadata = after.keys.find(
      (key) => key.name === 'backup/2026-12-15',
    )?.metadata as BackupMetadata | undefined
    expect(metadata?.userCount).toBe(1)
    expect(metadata?.rowCounts.events).toBe(0)
    expect(typeof metadata?.bytes).toBe('number')
  })
})

describe('失败、重试、警告条与 8:00 微信', () => {
  it('某个人取数出错：不写半份、当天失败、5 分钟后重试成功只有一份对的', async () => {
    await insertUser('u-bad', 'u_bad')
    await setPrefs('u-bad', { notify: JSON.stringify(quietNotify()) })
    await insertUser('u-good', 'u_good')
    await setPrefs('u-good', { notify: JSON.stringify(quietNotify()) })
    await seedEvent({ userId: 'u-bad', title: '坏用户日程' })
    await seedEvent({ userId: 'u-good', title: '好用户日程' })
    let failing = true
    const db = makeFailingDb('u-bad', () => failing)
    await runScheduled(
      beijing('2026-12-15', '03:05'),
      testEnv({ DB: db }),
    )
    expect(await readBackup('2026-12-15')).toBeNull()
    expect(await readState()).toMatchObject({
      lastSuccessDate: null,
      failDate: '2026-12-15',
      failCount: 1,
    })
    expect(await queryAll(`SELECT id FROM alerts`)).toHaveLength(0)
    expect(output.join('\n')).not.toContain('u-bad')
    expect(output.join('\n')).not.toContain('u_bad')

    failing = false
    await runScheduled(
      beijing('2026-12-15', '03:10'),
      testEnv({ DB: db }),
    )
    const raw = await readBackup('2026-12-15')
    expect(raw).not.toBeNull()
    const parsed = JSON.parse(raw ?? '{}') as BackupJson
    expect(parsed.users.map((user) => user.userId)).toEqual(['u-bad', 'u-good'])
    expect((await readState()).lastSuccessDate).toBe('2026-12-15')
    expect((await readState()).failCount).toBe(0)
    const keys = await (env.BACKUP as KVNamespace).list({ prefix: 'backup/' })
    expect(keys.keys.map((key) => key.name)).toEqual(['backup/2026-12-15'])
  })

  it('KV 写备份失败：不写状态成功、会重试，最后只有一份对的', async () => {
    await insertUser('u-kvfail', 'u_kvfail')
    await setPrefs('u-kvfail', { notify: JSON.stringify(quietNotify()) })
    await seedEvent({ userId: 'u-kvfail', title: '重试日程' })
    const base = env.BACKUP as KVNamespace
    let failBackupPut = true
    const kv = makeKv({
      put: async (key, value, options) => {
        if (key.startsWith('backup/') && failBackupPut) {
          throw new Error('kv backup put fail')
        }
        await base.put(key, value, options)
      },
    })
    await runScheduled(
      beijing('2026-12-15', '03:05'),
      testEnv({ BACKUP: kv }),
    )
    expect(await readBackup('2026-12-15')).toBeNull()
    expect(await readState()).toMatchObject({
      lastSuccessDate: null,
      failCount: 1,
    })

    failBackupPut = false
    await runScheduled(beijing('2026-12-15', '03:10'))
    const raw = await readBackup('2026-12-15')
    expect(raw).not.toBeNull()
    expect((JSON.parse(raw ?? '{}') as BackupJson).users[0]?.userId).toBe(
      'u-kvfail',
    )
    expect((await readState()).lastSuccessDate).toBe('2026-12-15')
    const keys = await base.list({ prefix: 'backup/' })
    expect(keys.keys.map((key) => key.name)).toEqual(['backup/2026-12-15'])
  })

  it('写备份成功但写状态失败：不清旧备份、会重试，最后只有一份对的', async () => {
    await insertUser('u-statefail', 'u_statefail')
    await setPrefs('u-statefail', { notify: JSON.stringify(quietNotify()) })
    const base = env.BACKUP as KVNamespace
    // 先放 30 份旧备份，如果误清了最老的会被发现。
    for (let i = 1; i <= 30; i += 1) {
      await base.put(`backup/2026-11-${String(i).padStart(2, '0')}`, '{}')
    }
    let failStatePut = true
    const kv = makeKv({
      put: async (key, value, options) => {
        if (key === 'backup-state' && failStatePut) {
          failStatePut = false
          throw new Error('kv state put fail')
        }
        await base.put(key, value, options)
      },
    })
    await runScheduled(
      beijing('2026-12-15', '03:05'),
      testEnv({ BACKUP: kv }),
    )
    // 备份完整写下去了，但状态没写成成功；旧备份没被清。
    const firstRaw = await base.get('backup/2026-12-15')
    expect(firstRaw).not.toBeNull()
    expect((JSON.parse(firstRaw ?? '{}') as BackupJson).app).toBe('xiaorizi')
    expect((await readState()).lastSuccessDate).toBeNull()
    const keysAfterFail = await base.list({ prefix: 'backup/' })
    expect(keysAfterFail.keys).toHaveLength(31)
    expect(keysAfterFail.keys.map((key) => key.name)).toContain(
      'backup/2026-11-01',
    )

    await runScheduled(beijing('2026-12-15', '03:10'))
    expect((await readState()).lastSuccessDate).toBe('2026-12-15')
    const keysAfterRetry = await base.list({ prefix: 'backup/' })
    expect(keysAfterRetry.keys).toHaveLength(30)
    expect(keysAfterRetry.keys.map((key) => key.name)).not.toContain(
      'backup/2026-11-01',
    )
    expect(
      keysAfterRetry.keys.filter((key) => key.name === 'backup/2026-12-15'),
    ).toHaveLength(1)
  })

  it('当天失败满 3 次给管理员写警告条，再多失败不多写；成功后自动关掉', async () => {
    await insertUser('admin-a', 'admin_a', 'admin')
    await setPrefs('admin-a', { notify: JSON.stringify(quietNotify()) })
    await insertUser('friend-a', 'friend_a', 'user')
    await setPrefs('friend-a', { notify: JSON.stringify(quietNotify()) })
    const base = env.BACKUP as KVNamespace
    const failingKv = makeKv({
      put: async (key, value, options) => {
        if (key.startsWith('backup/')) throw new Error('kv fail')
        await base.put(key, value, options)
      },
    })
    const envValue = testEnv({ BACKUP: failingKv })

    await runScheduled(beijing('2026-12-15', '03:05'), envValue)
    await runScheduled(beijing('2026-12-15', '03:10'), envValue)
    expect(
      (
        await queryAll<{ id: string }>(
          `SELECT id FROM alerts WHERE kind = 'backup_failed'`,
        )
      ).length,
    ).toBe(0)

    await runScheduled(beijing('2026-12-15', '03:15'), envValue)
    const alerts = await queryAll<{
      user_id: string
      kind: string
      message: string
      dismissed_at: string | null
    }>(
      `SELECT user_id, kind, message, dismissed_at FROM alerts
        WHERE kind = 'backup_failed'`,
    )
    expect(alerts).toHaveLength(1)
    expect(alerts[0]).toMatchObject({
      user_id: 'admin-a',
      kind: 'backup_failed',
      message: '今天的自动备份失败，还在接着试',
      dismissed_at: null,
    })

    await runScheduled(beijing('2026-12-15', '03:20'), envValue)
    expect(
      (
        await queryAll<{ id: string }>(
          `SELECT id FROM alerts WHERE kind = 'backup_failed'`,
        )
      ).length,
    ).toBe(1)

    await runScheduled(beijing('2026-12-15', '03:25'))
    const dismissed = await queryAll<{ dismissed_at: string | null }>(
      `SELECT dismissed_at FROM alerts WHERE kind = 'backup_failed'`,
    )
    expect(dismissed).toHaveLength(1)
    expect(dismissed[0]?.dismissed_at).not.toBeNull()
  })

  it('到北京时间 8:00 还没成功给管理员发一条微信，一天一条，朋友和关了系统警告的不发', async () => {
    await insertUser('admin-on', 'admin_on', 'admin')
    await setPrefs('admin-on', {
      notify: JSON.stringify(quietNotify({ system: { enabled: true } })),
    })
    await seedServerchan('admin-on')

    await insertUser('admin-off', 'admin_off', 'admin')
    await setPrefs('admin-off', {
      notify: JSON.stringify(quietNotify({ system: { enabled: false } })),
    })
    await seedServerchan('admin-off')

    await insertUser('friend-silent', 'friend_silent', 'user')
    await setPrefs('friend-silent', {
      notify: JSON.stringify(quietNotify({ system: { enabled: true } })),
    })
    await seedServerchan('friend-silent')

    const base = env.BACKUP as KVNamespace
    const failingKv = makeKv({
      put: async (key, value, options) => {
        if (key.startsWith('backup/')) throw new Error('kv fail')
        await base.put(key, value, options)
      },
    })
    const calls: Array<{ url: string; body: string }> = []
    const fetchImpl: FetchLike = async (input, init) => {
      const body =
        typeof init?.body === 'string'
          ? init.body
          : init?.body instanceof URLSearchParams
            ? init.body.toString()
            : ''
      calls.push({ url: input, body })
      return new Response(JSON.stringify({ code: 0, message: 'ok' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    }
    const envValue = testEnv({ BACKUP: failingKv })
    // 07:55 不到 8 点，只失败不提醒。
    await runScheduled(beijing('2026-12-15', '07:55'), envValue, fetchImpl)
    expect(calls).toHaveLength(0)

    await runScheduled(beijing('2026-12-15', '08:00'), envValue, fetchImpl)
    expect(calls).toHaveLength(1)
    const sentBody = calls[0]?.body ?? ''
    const sentParams = new URLSearchParams(sentBody)
    expect(sentParams.get('title')).toBe('💾 今天的自动备份失败，还在接着试')
    expect(sentParams.get('desp')).toContain('【小日子】')
    expect(sentParams.get('desp')).toContain('💾 今天的自动备份失败，还在接着试')
    expect(calls[0]?.body ?? '').not.toContain('admin_on')
    expect(calls[0]?.body ?? '').not.toContain('admin-off')

    // 再失败也不多发。
    await runScheduled(beijing('2026-12-15', '08:05'), envValue, fetchImpl)
    expect(calls).toHaveLength(1)
  })
})

describe('未绑 KV、KV 损坏、并发与旧任务不受影响', () => {
  it('没绑 KV：不备份、不报警、不出错，日志只有 backup not configured，提醒照发', async () => {
    await insertUser('u-nokv', 'u_nokv')
    await setPrefs('u-nokv', {
      notify: JSON.stringify(
        quietNotify({ itemReminder: { enabled: true } }),
      ),
    })
    await seedServerchan('u-nokv')
    const noKvEnv = testEnv({ BACKUP: undefined })
    // 没有到点提醒时只写一行 backup not configured。
    await runScheduled(beijing('2026-12-15', '03:05'), noKvEnv)
    expect(output).toContain('backup not configured')
    expect(output.filter((line) => line === 'backup not configured')).toHaveLength(1)

    // 有到点提醒时提醒照发。
    await seedEvent({
      userId: 'u-nokv',
      title: '没绑KV也要提醒',
      date: '2026-12-15',
      startTime: '03:10',
      endTime: '03:30',
      remindMinutes: 5,
    })
    const sends: string[] = []
    const fetchImpl: FetchLike = async (input, init) => {
      sends.push(
        `${input} ${typeof init?.body === 'string' ? init.body : ''}`,
      )
      return new Response(JSON.stringify({ code: 0, message: 'ok' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    }
    await runScheduled(beijing('2026-12-15', '03:10'), noKvEnv, fetchImpl)
    expect(sends).toHaveLength(1)
    const logs = await queryAll<{ status: string; kind: string }>(
      `SELECT status, kind FROM push_log WHERE user_id = 'u-nokv'`,
    )
    expect(logs).toEqual([{ status: 'sent', kind: 'event' }])
  })

  it('BACKUP 每次都报错：提醒照发、消息照收、不向外抛错', async () => {
    await insertUser('u-kverr', 'u_kverr')
    await setPrefs('u-kverr', {
      notify: JSON.stringify(
        quietNotify({ itemReminder: { enabled: true } }),
      ),
    })
    await seedServerchan('u-kverr')
    // 消息照收：一个停了的 ClawBot 频道。
    await insertUser('u-poll', 'u_poll')
    await setPrefs('u-poll', { notify: JSON.stringify(quietNotify()) })
    const secret = await encryptText(
      testKey(),
      JSON.stringify({
        token: 'FAKETOKEN',
        userId: 'wx-poll',
        botId: 'bot',
        base: 'https://ilinkai.weixin.qq.com',
      }),
      { userId: 'u-poll', purpose: 'push:clawbot' },
    )
    const session = await encryptText(testKey(), 'FAKECONTEXT', {
      userId: 'u-poll',
      purpose: 'push:clawbot-session',
    })
    if (!secret || !session) throw new Error('测试加密失败')
    await execSql(
      `INSERT INTO push_channels (
         id, user_id, provider, secret_encrypted, enabled,
         session_encrypted, updates_cursor, last_spoke_at, state, created_at
       ) VALUES (?, 'u-poll', 'clawbot', ?, 1, ?, 'old-cursor',
                 '2026-12-01T00:00:00Z', 'paused', '2026-12-01T00:00:00Z')`,
      [newUuidV7(), secret, session],
    )
    await seedEvent({
      userId: 'u-kverr',
      title: 'KV坏了也要提醒',
      date: '2026-12-15',
      startTime: '03:10',
      endTime: '03:30',
      remindMinutes: 5,
    })

    const brokenKv = {
      get: async () => {
        throw new Error('kv get fail')
      },
      put: async () => {
        throw new Error('kv put fail')
      },
      delete: async () => {
        throw new Error('kv delete fail')
      },
      list: async () => {
        throw new Error('kv list fail')
      },
    } as unknown as KVNamespace
    const fetchCalls: string[] = []
    const fetchImpl: FetchLike = async (input) => {
      fetchCalls.push(input)
      if (input.includes('/getupdates')) {
        return new Response(
          JSON.stringify({
            ret: 0,
            get_updates_buf: 'new-cursor',
            msgs: [
              {
                from_user_id: 'wx-poll',
                create_time_ms: beijing('2026-12-15', '03:04'),
                context_token: 'NEWCONTEXT',
              },
            ],
          }),
          {
            status: 200,
            headers: { 'content-type': 'application/json' },
          },
        )
      }
      return new Response(JSON.stringify({ code: 0, message: 'ok' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    }
    // 03:05 时 u-kverr 的提醒到点，会发出去；同时收 u-poll 的消息。
    await expect(
      runScheduled(
        beijing('2026-12-15', '03:05'),
        testEnv({ BACKUP: brokenKv }),
        fetchImpl,
      ),
    ).resolves.toBeUndefined()
    expect(fetchCalls.some((url) => url.includes('sctapi.ftqq.com'))).toBe(true)
    const pollRows = await queryAll<{ updates_cursor: string | null }>(
      `SELECT updates_cursor FROM push_channels WHERE user_id = 'u-poll'`,
    )
    expect(pollRows[0]?.updates_cursor).toBe('new-cursor')
    expect(output.join('\n')).not.toContain('u-kverr')
    expect(output.join('\n')).not.toContain('FAKETOKEN')

    // 只让备份这一段碰到坏 KV：没有到点提醒/消息时也不向外抛错。
    await execSql(`DELETE FROM push_log`)
    await execSql(
      `UPDATE push_channels SET state = 'broken' WHERE user_id = 'u-poll'`,
    )
    await runScheduled(
      beijing('2026-12-15', '12:00'),
      testEnv({ BACKUP: brokenKv }),
      fetchImpl,
    )
    expect(output.join('\n')).not.toContain('u-kverr')
  })

  it('同一分钟并发跑两次：只有一份备份，结果一样', async () => {
    await insertUser('u-race-backup', 'u_race_backup')
    await setPrefs('u-race-backup', { notify: JSON.stringify(quietNotify()) })
    await seedEvent({ userId: 'u-race-backup', title: '并发日程' })
    const at = beijing('2026-12-15', '03:05')
    vi.stubGlobal('fetch', emptyFetch())
    await Promise.all([
      cron.scheduled(controller(at), testEnv(), {} as ExecutionContext),
      cron.scheduled(controller(at), testEnv(), {} as ExecutionContext),
    ])
    const keys = await (env.BACKUP as KVNamespace).list({ prefix: 'backup/' })
    expect(keys.keys.map((key) => key.name)).toEqual(['backup/2026-12-15'])
    const raw = await readBackup('2026-12-15')
    expect(raw).not.toBeNull()
    const parsed = JSON.parse(raw ?? '{}') as BackupJson
    expect(parsed.users).toHaveLength(1)
    expect(parsed.users[0]?.tables.events).toHaveLength(1)
    expect((await readState()).lastSuccessDate).toBe('2026-12-15')
    expect(
      await queryAll(`SELECT id FROM alerts WHERE kind = 'backup_failed'`),
    ).toHaveLength(0)
  })

  it('备份不会进数据库结构；JSON 数组为空时是 [] 而不是 null', async () => {
    await insertUser('u-empty', 'u_empty')
    await setPrefs('u-empty', { notify: JSON.stringify(quietNotify()) })
    await runScheduled(beijing('2026-12-15', '03:05'))
    const parsed = await readBackupJson('2026-12-15')
    for (const table of BACKUP_TABLE_ORDER) {
      expect(Array.isArray(parsed.users[0]?.tables[table]), table).toBe(true)
    }
    expect(parsed.users[0]?.tables.events).toEqual([])
    // 造一下表结构：备份不改库。
    const tables = await queryAll<{ name: string }>(
      `SELECT name FROM sqlite_master WHERE type='table' AND name='events'`,
    )
    expect(tables).toHaveLength(1)
  })
})
