// 备份与软删除清理测试：走真的 scheduled、真的 D1、真的 KV。
// 期望值写死；不联网、不写日志里的个人数据。
import { env } from 'cloudflare:test'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { encryptText } from '../platform/crypto.ts'
import { getEncryptionKey } from '../platform/secrets.ts'
import { newUuidV7 } from '../platform/id.ts'
import { batchRaw, createDb } from '../platform/db.ts'
import { createBackupFailedAlerts } from '../services/alerts.ts'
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

describe('习惯与打卡记录的备份和清理', () => {
  async function seedHabit(input: {
    id: string
    userId: string
    name: string
    sort: number
    status?: string
    createdAt?: string
    updatedAt?: string
    deletedAt?: string | null
  }): Promise<void> {
    await execSql(
      `INSERT INTO habits (
         id, user_id, name, sort, status, created_at, updated_at, deleted_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        input.id,
        input.userId,
        input.name,
        input.sort,
        input.status ?? 'active',
        input.createdAt ?? '2026-12-01T00:00:00.000Z',
        input.updatedAt ?? '2026-12-01T00:00:00.000Z',
        input.deletedAt ?? null,
      ],
    )
  }

  async function seedCheckin(input: {
    id: string
    habitId: string
    userId: string
    date: string
    createdAt?: string
  }): Promise<void> {
    await execSql(
      `INSERT INTO habit_checkins (
         id, habit_id, user_id, date, created_at
       ) VALUES (?, ?, ?, ?, ?)`,
      [
        input.id,
        input.habitId,
        input.userId,
        input.date,
        input.createdAt ?? '2026-12-15T00:00:00.000Z',
      ],
    )
  }

  async function seedMakeup(input: {
    id: string
    userId: string
    source: string
    earnedDate: string
    earnedHabitId?: string | null
    usedHabitId?: string | null
    usedDate?: string | null
    createdAt?: string
  }): Promise<void> {
    await execSql(
      `INSERT INTO makeup_cards (
         id, user_id, source, earned_date,
         earned_habit_id, used_habit_id, used_date, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        input.id,
        input.userId,
        input.source,
        input.earnedDate,
        input.earnedHabitId ?? null,
        input.usedHabitId ?? null,
        input.usedDate ?? null,
        input.createdAt ?? '2026-12-15T00:00:00.000Z',
      ],
    )
  }

  it('两张表能备（软删除也备）、能还原，再备一次一字不差；只留挂在这份备份习惯上的打卡记录', async () => {
    await insertUser('u-habit', 'u_habit')
    await insertUser('u-other', 'u_other')
    await seedHabit({
      id: 'h-active',
      userId: 'u-habit',
      name: '背单词',
      sort: 0,
    })
    await seedHabit({
      id: 'h-paused',
      userId: 'u-habit',
      name: '跑步',
      sort: 1,
      status: 'paused',
    })
    await seedHabit({
      id: 'h-deleted',
      userId: 'u-habit',
      name: '删掉的',
      sort: 2,
      deletedAt: '2026-12-10T00:00:00.000Z',
    })
    await seedCheckin({
      id: 'c1',
      habitId: 'h-active',
      userId: 'u-habit',
      date: '2026-12-14',
    })
    await seedCheckin({
      id: 'c2',
      habitId: 'h-active',
      userId: 'u-habit',
      date: '2026-12-15',
    })
    await seedCheckin({
      id: 'c3',
      habitId: 'h-paused',
      userId: 'u-habit',
      date: '2026-12-13',
    })
    await seedCheckin({
      id: 'c4',
      habitId: 'h-deleted',
      userId: 'u-habit',
      date: '2026-12-01',
    })
    // 这一条挂在别人的习惯上，不属于 u-other 的这份备份。
    await seedCheckin({
      id: 'c-cross',
      habitId: 'h-active',
      userId: 'u-other',
      date: '2026-12-12',
    })

    await runScheduled(beijing('2026-12-15', '03:05'))
    const first = await readBackupJson('2026-12-15')
    expect(first.schemaVersion).toBe(1)
    const habitTables = first.users.find((user) => user.userId === 'u-habit')
      ?.tables
    const otherTables = first.users.find((user) => user.userId === 'u-other')
      ?.tables
    expect(habitTables?.habits).toEqual([
      {
        id: 'h-active',
        user_id: 'u-habit',
        name: '背单词',
        sort: 0,
        status: 'active',
        created_at: '2026-12-01T00:00:00.000Z',
        updated_at: '2026-12-01T00:00:00.000Z',
        deleted_at: null,
      },
      {
        id: 'h-deleted',
        user_id: 'u-habit',
        name: '删掉的',
        sort: 2,
        status: 'active',
        created_at: '2026-12-01T00:00:00.000Z',
        updated_at: '2026-12-01T00:00:00.000Z',
        deleted_at: '2026-12-10T00:00:00.000Z',
      },
      {
        id: 'h-paused',
        user_id: 'u-habit',
        name: '跑步',
        sort: 1,
        status: 'paused',
        created_at: '2026-12-01T00:00:00.000Z',
        updated_at: '2026-12-01T00:00:00.000Z',
        deleted_at: null,
      },
    ])
    expect(habitTables?.habit_checkins?.map((row) => row.id)).toEqual([
      'c1',
      'c2',
      'c3',
      'c4',
    ])
    expect(otherTables?.habits).toEqual([])
    expect(otherTables?.habit_checkins).toEqual([])

    await clearData()
    await restoreBackup(first)
    await runScheduled(beijing('2026-12-16', '03:05'))
    const second = await readBackupJson('2026-12-16')
    expect(second.schemaVersion).toBe(1)
    expect(JSON.stringify(second.users)).toBe(JSON.stringify(first.users))
  })

  it('清理：29 天留、31 天连同打卡记录一起清，没删除的习惯和记录一行不少，脏日期不清', async () => {
    await insertUser('u-hclean', 'u_hclean')
    await setPrefs('u-hclean', { notify: JSON.stringify(quietNotify()) })
    const at = beijing('2026-12-15', '03:05')
    await seedHabit({
      id: 'h-live',
      userId: 'u-hclean',
      name: '正常习惯',
      sort: 0,
    })
    await seedHabit({
      id: 'h-29',
      userId: 'u-hclean',
      name: '29 天',
      sort: 1,
      deletedAt: new Date(at - 29 * DAY_MS).toISOString(),
    })
    await seedHabit({
      id: 'h-31',
      userId: 'u-hclean',
      name: '31 天',
      sort: 2,
      deletedAt: new Date(at - 31 * DAY_MS).toISOString(),
    })
    await seedHabit({
      id: 'h-dirty',
      userId: 'u-hclean',
      name: '日期不对',
      sort: 3,
      deletedAt: '不是日期',
    })
    await seedCheckin({
      id: 'c-live',
      habitId: 'h-live',
      userId: 'u-hclean',
      date: '2026-12-15',
    })
    await seedCheckin({
      id: 'c-29',
      habitId: 'h-29',
      userId: 'u-hclean',
      date: '2026-12-14',
    })
    await seedCheckin({
      id: 'c-31',
      habitId: 'h-31',
      userId: 'u-hclean',
      date: '2026-12-13',
    })
    await seedCheckin({
      id: 'c-dirty',
      habitId: 'h-dirty',
      userId: 'u-hclean',
      date: '2026-12-12',
    })

    await runScheduled(beijing('2026-12-15', '03:05'))
    expect(
      await queryAll(`SELECT id FROM habits WHERE id = 'h-31'`),
    ).toHaveLength(1)
    expect(
      await queryAll(`SELECT id FROM habit_checkins WHERE id = 'c-31'`),
    ).toHaveLength(1)
    await runScheduled(beijing('2026-12-15', '03:09'))
    expect(
      await queryAll(`SELECT id FROM habits WHERE id = 'h-31'`),
    ).toHaveLength(1)
    const sqlLog: string[] = []
    await runScheduled(
      beijing('2026-12-15', '03:10'),
      testEnv({ DB: makeSqlLogDb(sqlLog) }),
    )
    expect((await readState()).cleanupDate).toBe('2026-12-15')

    expect(
      (
        await queryAll<{ id: string }>(
          `SELECT id FROM habits ORDER BY id`,
        )
      ).map((row) => row.id),
    ).toEqual(['h-29', 'h-dirty', 'h-live'])
    expect(
      (
        await queryAll<{ id: string }>(
          `SELECT id FROM habit_checkins ORDER BY id`,
        )
      ).map((row) => row.id),
    ).toEqual(['c-29', 'c-dirty', 'c-live'])
    // D1 外键始终开着，删除习惯时级联也会带走打卡记录；这里再确认清理自己
    // 明确删了旧习惯的打卡记录，不依赖级联这一层保险。
    expect(
      sqlLog.some((sql) => /DELETE\s+FROM\s+habit_checkins\b/i.test(sql)),
    ).toBe(true)
    expect(
      sqlLog.some((sql) => /DELETE\s+FROM\s+habits\b/i.test(sql)),
    ).toBe(true)
  })

  it('补打卡卡全列备份、指着没备到的习惯那格写空，还原再备一字不差', async () => {
    await insertUser('u-mk', 'u_mk')
    await insertUser('u-mk2', 'u_mk2')
    await setPrefs('u-mk', { notify: JSON.stringify(quietNotify()) })
    await setPrefs('u-mk2', { notify: JSON.stringify(quietNotify()) })
    await seedHabit({
      id: 'h-mk1',
      userId: 'u-mk',
      name: '背单词',
      sort: 0,
    })
    await seedHabit({
      id: 'h-mk2',
      userId: 'u-mk',
      name: '跑步',
      sort: 1,
    })
    await seedHabit({
      id: 'h-other',
      userId: 'u-mk2',
      name: '别人的',
      sort: 0,
    })
    await seedMakeup({
      id: 'mk-task',
      userId: 'u-mk',
      source: 'task',
      earnedDate: '2026-12-15',
      usedHabitId: 'h-mk1',
      usedDate: '2026-12-14',
    })
    await seedMakeup({
      id: 'mk-streak',
      userId: 'u-mk',
      source: 'streak',
      earnedDate: '2026-12-15',
      earnedHabitId: 'h-mk2',
    })
    await seedMakeup({
      id: 'mk-cross',
      userId: 'u-mk',
      source: 'streak',
      earnedDate: '2026-12-14',
      earnedHabitId: 'h-other',
      usedHabitId: 'h-other',
      usedDate: '2026-12-13',
    })

    await runScheduled(beijing('2026-12-15', '03:05'))
    const first = await readBackupJson('2026-12-15')
    const mine = first.users.find((user) => user.userId === 'u-mk')
    const other = first.users.find((user) => user.userId === 'u-mk2')
    expect(mine?.tables.makeup_cards).toEqual([
      {
        id: 'mk-cross',
        user_id: 'u-mk',
        source: 'streak',
        earned_date: '2026-12-14',
        earned_habit_id: null,
        used_habit_id: null,
        used_date: '2026-12-13',
        created_at: '2026-12-15T00:00:00.000Z',
      },
      {
        id: 'mk-streak',
        user_id: 'u-mk',
        source: 'streak',
        earned_date: '2026-12-15',
        earned_habit_id: 'h-mk2',
        used_habit_id: null,
        used_date: null,
        created_at: '2026-12-15T00:00:00.000Z',
      },
      {
        id: 'mk-task',
        user_id: 'u-mk',
        source: 'task',
        earned_date: '2026-12-15',
        earned_habit_id: null,
        used_habit_id: 'h-mk1',
        used_date: '2026-12-14',
        created_at: '2026-12-15T00:00:00.000Z',
      },
    ])
    expect(other?.tables.makeup_cards).toEqual([])

    await clearData()
    await restoreBackup(first)
    await runScheduled(beijing('2026-12-16', '03:05'))
    const second = await readBackupJson('2026-12-16')
    expect(JSON.stringify(second.users)).toBe(JSON.stringify(first.users))
  })

  it('30 天清理软删除习惯不动卡：这个习惯送的未用卡还算数，用在它身上的还是用过的', async () => {
    await insertUser('u-mkclean', 'u_mkclean')
    await setPrefs('u-mkclean', { notify: JSON.stringify(quietNotify()) })
    const at = beijing('2026-12-15', '03:05')
    await seedHabit({
      id: 'h-deleted-mk',
      userId: 'u-mkclean',
      name: '要清的习惯',
      sort: 0,
      deletedAt: new Date(at - 31 * DAY_MS).toISOString(),
    })
    await seedHabit({
      id: 'h-live-mk',
      userId: 'u-mkclean',
      name: '还留着的习惯',
      sort: 1,
    })
    await seedMakeup({
      id: 'mc-earned',
      userId: 'u-mkclean',
      source: 'streak',
      earnedDate: '2026-12-10',
      earnedHabitId: 'h-deleted-mk',
    })
    await seedMakeup({
      id: 'mc-used-on-deleted',
      userId: 'u-mkclean',
      source: 'task',
      earnedDate: '2026-12-09',
      usedHabitId: 'h-deleted-mk',
      usedDate: '2026-12-08',
    })
    await seedMakeup({
      id: 'mc-earned-deleted-used-live',
      userId: 'u-mkclean',
      source: 'streak',
      earnedDate: '2026-12-07',
      earnedHabitId: 'h-deleted-mk',
      usedHabitId: 'h-live-mk',
      usedDate: '2026-12-06',
    })

    await runScheduled(beijing('2026-12-15', '03:05'))
    await runScheduled(beijing('2026-12-15', '03:10'))
    expect(
      await queryAll(`SELECT id FROM habits WHERE id = 'h-deleted-mk'`),
    ).toHaveLength(0)
    expect(
      await queryAll(`SELECT id FROM habits WHERE id = 'h-live-mk'`),
    ).toHaveLength(1)
    const cards = await queryAll<{
      id: string
      earned_habit_id: string | null
      used_habit_id: string | null
      used_date: string | null
    }>(
      `SELECT id, earned_habit_id, used_habit_id, used_date
         FROM makeup_cards WHERE user_id = 'u-mkclean' ORDER BY id`,
    )
    expect(cards).toEqual([
      {
        id: 'mc-earned',
        earned_habit_id: null,
        used_habit_id: null,
        used_date: null,
      },
      {
        id: 'mc-earned-deleted-used-live',
        earned_habit_id: null,
        used_habit_id: 'h-live-mk',
        used_date: '2026-12-06',
      },
      {
        id: 'mc-used-on-deleted',
        earned_habit_id: null,
        used_habit_id: null,
        used_date: '2026-12-08',
      },
    ])
    const unused = await queryAll<{ count: number }>(
      `SELECT count(*) AS count FROM makeup_cards
        WHERE user_id = 'u-mkclean' AND used_date IS NULL`,
    )
    expect(Number(unused[0]?.count)).toBe(1)
  })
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
      wechatTryDate: null,
      wechatTryCount: 0,
      cleanupDate: null,
      oldBackupCleanupDate: null,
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

/** 测试用：包装 D1；每次查询拿到结果后回调，可在这里模拟并发改动。 */
function makeHookedDb(
  onQuery: (sql: string, params: unknown[], result: unknown) => Promise<void> | void,
): Env['DB'] {
  type Statement = ReturnType<Env['DB']['prepare']>
  const rawDb = Reflect.get(env, 'DB') as Env['DB']
  const wrapStatement = (
    statement: Statement,
    sql: string,
    params: unknown[],
  ): Statement =>
    new Proxy(statement, {
      get(stmt, prop) {
        const value = Reflect.get(stmt, prop, stmt)
        if (typeof value !== 'function') return value
        if (prop === 'bind') {
          return (...args: unknown[]) =>
            wrapStatement(
              (value as (...a: unknown[]) => Statement).apply(stmt, args),
              sql,
              args,
            )
        }
        if (
          prop === 'all' ||
          prop === 'run' ||
          prop === 'first' ||
          prop === 'raw'
        ) {
          return async (...args: unknown[]) => {
            const result = await (
              value as (...a: unknown[]) => Promise<unknown>
            ).apply(stmt, args)
            await onQuery(sql, params, result)
            return result
          }
        }
        return (value as (...a: unknown[]) => unknown).bind(stmt)
      },
    }) as Statement
  return new Proxy(rawDb, {
    get(target, prop) {
      const value = Reflect.get(target, prop, target)
      if (typeof value !== 'function') return value
      if (prop === 'prepare') {
        return (sql: string) =>
          wrapStatement(
            (value as (text: string) => Statement).call(target, sql),
            sql,
            [],
          )
      }
      return (value as (...a: unknown[]) => unknown).bind(target)
    },
  }) as Env['DB']
}

/** 测试用：记录经过 prepare 的 SQL 文字（含 batch 里的），不改结果。 */
function makeSqlLogDb(sqlLog: string[]): Env['DB'] {
  const rawDb = Reflect.get(env, 'DB') as Env['DB']
  return new Proxy(rawDb, {
    get(target, prop) {
      const value = Reflect.get(target, prop, target)
      if (prop === 'prepare' && typeof value === 'function') {
        return (sql: string) => {
          sqlLog.push(sql)
          return (
            value as (text: string) => ReturnType<Env['DB']['prepare']>
          ).call(target, sql)
        }
      }
      return typeof value === 'function' ? value.bind(target) : value
    },
  }) as Env['DB']
}

async function seedEventsBulk(
  userId: string,
  ids: readonly string[],
  titleFor: (index: number) => string,
): Promise<void> {
  const db = createDb(testEnv())
  const statements: Array<{ sql: string; params: unknown[] }> = []
  for (let index = 0; index < ids.length; index += 1) {
    statements.push({
      sql: `INSERT INTO events (
              id, user_id, title, note, kind, category_id, date,
              all_day, start_time, end_time, tz, rule_type, rule_params,
              remind_minutes, completed_at, save_id, visibility,
              created_at, updated_at, deleted_at
            ) VALUES (?, ?, ?, '', 'event', NULL, '2026-12-15', 0, '09:00',
                      '10:00', 'Asia/Shanghai', 'none', NULL, NULL, NULL, '',
                      'private', '2026-12-01T00:00:00.000Z',
                      '2026-12-01T00:00:00.000Z', NULL)`,
      params: [ids[index], userId, titleFor(index)],
    })
  }
  for (let start = 0; start < statements.length; start += 80) {
    await batchRaw(db, statements.slice(start, start + 80))
  }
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
          habits: JSON.stringify(first.users[0]?.tables.habits ?? []),
          habit_checkins: JSON.stringify(
            first.users[0]?.tables.habit_checkins ?? [],
          ),
          makeup_cards: JSON.stringify(
            first.users[0]?.tables.makeup_cards ?? [],
          ),
          custom_symptoms: JSON.stringify(
            first.users[0]?.tables.custom_symptoms ?? [],
          ),
          period_cycles: JSON.stringify(
            first.users[0]?.tables.period_cycles ?? [],
          ),
          daily_logs: JSON.stringify(
            first.users[0]?.tables.daily_logs ?? [],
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


describe('返工 1：翻页按主键、日程与改动一致、批大小按字节', () => {
  async function seedPageUser(): Promise<string[]> {
    await insertUser('u-page', 'u_page')
    await setPrefs('u-page', { notify: JSON.stringify(quietNotify()) })
    const ids = Array.from({ length: 600 }, (_, index) =>
      `e${String(index).padStart(5, '0')}`,
    )
    await seedEventsBulk('u-page', ids, (index) => `日程${index}`)
    return ids
  }

  function hookFirstEventsPage(
    action: () => Promise<void>,
  ): { db: Env['DB']; wasFired: () => boolean } {
    let fired = false
    const db = makeHookedDb(async (sql, params) => {
      if (fired) return
      if (
        sql.includes('json_group_array') &&
        sql.includes('FROM "events"') &&
        sql.includes('ORDER BY "id"') &&
        params.includes('u-page')
      ) {
        fired = true
        await action()
      }
    })
    return { db, wasFired: () => fired }
  }

  it('翻页中间删掉已经取过的 50 行：没动过的行一行不漏、同一行最多一次', async () => {
    const ids = await seedPageUser()
    const hook = hookFirstEventsPage(async () => {
      await execSql(
        `DELETE FROM events WHERE id IN (${ids.slice(0, 50).map(() => '?').join(', ')})`,
        ids.slice(0, 50),
      )
    })
    await runScheduled(beijing('2026-12-15', '03:05'), testEnv({ DB: hook.db }))
    expect(hook.wasFired()).toBe(true)
    const backup = await readBackupJson('2026-12-15')
    const backedIds = (backup.users[0]?.tables.events ?? []).map(
      (row) => row.id as string,
    )
    expect(backedIds).toHaveLength(600)
    expect(new Set(backedIds).size).toBe(600)
    expect([...backedIds].sort()).toEqual(ids)
    // 删除之后总行数变了，但备份不能因此误判失败。
    expect((await readState()).lastSuccessDate).toBe('2026-12-15')
  })

  it('翻页中间在最前面插一行：旧行都在、不会重复备同一行', async () => {
    const ids = await seedPageUser()
    const hook = hookFirstEventsPage(async () => {
      await seedEvent({
        id: 'e-inserted',
        userId: 'u-page',
        title: '插在最前面',
      })
    })
    await runScheduled(beijing('2026-12-15', '03:05'), testEnv({ DB: hook.db }))
    expect(hook.wasFired()).toBe(true)
    const backup = await readBackupJson('2026-12-15')
    const backedIds = (backup.users[0]?.tables.events ?? []).map(
      (row) => row.id as string,
    )
    expect(backedIds).toHaveLength(600)
    expect(new Set(backedIds).size).toBe(600)
    expect([...backedIds].sort()).toEqual(ids)
  })

  it('翻页中间改一行：还没取到的行备份的是改后的内容', async () => {
    const ids = await seedPageUser()
    const hook = hookFirstEventsPage(async () => {
      await execSql(`UPDATE events SET title = ? WHERE id = ?`, [
        '改过的日程',
        'e00599',
      ])
    })
    await runScheduled(beijing('2026-12-15', '03:05'), testEnv({ DB: hook.db }))
    expect(hook.wasFired()).toBe(true)
    const backup = await readBackupJson('2026-12-15')
    const rows = backup.users[0]?.tables.events ?? []
    expect(rows).toHaveLength(600)
    expect(new Set(rows.map((row) => row.id)).size).toBe(600)
    expect(rows.find((row) => row.id === 'e00599')?.title).toBe('改过的日程')
    expect(rows.map((row) => row.id).sort()).toEqual(ids)
  })

  it('单次改动对应的日程不在这份备份里，就不放进备份', async () => {
    await insertUser('u-owner', 'u_owner')
    await setPrefs('u-owner', { notify: JSON.stringify(quietNotify()) })
    await insertUser('u-other', 'u_other')
    await setPrefs('u-other', { notify: JSON.stringify(quietNotify()) })
    const ownEvent = await seedEvent({
      id: 'ev-own',
      userId: 'u-owner',
      title: '自己的日程',
    })
    const otherEvent = await seedEvent({
      id: 'ev-other',
      userId: 'u-other',
      title: '别人的日程',
    })
    await execSql(
      `INSERT INTO event_overrides (id, event_id, user_id, occurrence_date, action, patch)
       VALUES (?, ?, 'u-owner', '2026-12-15', 'modify', '{}')`,
      [newUuidV7(), ownEvent],
    )
    await execSql(
      `INSERT INTO event_overrides (id, event_id, user_id, occurrence_date, action, patch)
       VALUES (?, ?, 'u-owner', '2026-12-16', 'cancel', '{}')`,
      [newUuidV7(), otherEvent],
    )
    await runScheduled(beijing('2026-12-15', '03:05'))
    const backup = await readBackupJson('2026-12-15')
    const owner = backup.users.find((user) => user.userId === 'u-owner')
    expect(owner?.tables.events?.map((row) => row.id)).toEqual(['ev-own'])
    expect(owner?.tables.event_overrides?.map((row) => row.event_id)).toEqual([
      'ev-own',
    ])
  })

  it('取回来的条数和这一批自己报的条数对不上：算备份失败', async () => {
    await insertUser('u-mismatch', 'u_mismatch')
    await setPrefs('u-mismatch', { notify: JSON.stringify(quietNotify()) })
    await seedEvent({ userId: 'u-mismatch', title: '对不上' })
    let altered = false
    const db = makeHookedDb((sql, params, result) => {
      if (
        !altered &&
        sql.includes('json_group_array') &&
        sql.includes('FROM "events"') &&
        params.includes('u-mismatch')
      ) {
        altered = true
        const wrapped = result as {
          results?: Array<Record<string, unknown>>
        }
        const row = wrapped.results?.[0]
        if (row !== undefined) row.count = Number(row.count) + 1
      }
    })
    await runScheduled(
      beijing('2026-12-15', '03:05'),
      testEnv({ DB: db }),
    )
    expect(altered).toBe(true)
    expect(await readBackup('2026-12-15')).toBeNull()
    expect((await readState()).failDate).toBe('2026-12-15')
    expect((await readState()).lastSuccessDate).toBeNull()
  })

  function batchSizeHook(sizes: number[]): Env['DB'] {
    return makeHookedDb((sql, _params, result) => {
      if (!sql.includes('json_group_array')) return
      const wrapped = result as { results?: Array<Record<string, unknown>> }
      const row = wrapped.results?.[0]
      if (row && typeof row.bytes === 'number') sizes.push(row.bytes)
    })
  }

  const hugeCases: Array<[string, string]> = [
    ['500 行每行 1500 个汉字', '汉'.repeat(1500)],
    ['500 行每行全是表情', '😀'.repeat(1500)],
    ['500 行每行全是引号', '"'.repeat(1500)],
  ]
  for (const [label, title] of hugeCases) {
    it(`${label}：按 UTF-8 字节拆批，每批不超过 1 MB，500 行都在`, async () => {
      await insertUser('u-huge', 'u_huge')
      await setPrefs('u-huge', { notify: JSON.stringify(quietNotify()) })
      const ids = Array.from({ length: 500 }, (_, index) =>
        `h${String(index).padStart(5, '0')}`,
      )
      await seedEventsBulk('u-huge', ids, () => title)
      const sizes: number[] = []
      await runScheduled(
        beijing('2026-12-15', '03:05'),
        testEnv({ DB: batchSizeHook(sizes) }),
      )
      const raw = await readBackup('2026-12-15')
      expect(raw).not.toBeNull()
      const parsed = JSON.parse(raw ?? '{}') as BackupJson
      const rows = parsed.users[0]?.tables.events ?? []
      expect(rows).toHaveLength(500)
      expect(new Set(rows.map((row) => row.id)).size).toBe(500)
      expect(rows[0]?.title).toBe(title)
      expect(rows[499]?.title).toBe(title)
      expect(sizes.length).toBeGreaterThan(0)
      expect(Math.max(...sizes)).toBeLessThanOrEqual(1_000_000)
      const metadata = (
        await (env.BACKUP as KVNamespace).getWithMetadata(
          'backup/2026-12-15',
          'text',
        )
      ).metadata as BackupMetadata | null
      expect(metadata?.bytes).toBe(new TextEncoder().encode(raw ?? '').length)
    })
  }

  it('拆到只剩一行 1 MB 到 1.9 MB 之间：照样存下这一行', async () => {
    await insertUser('u-onerow-ok', 'u_onerow_ok')
    await setPrefs('u-onerow-ok', { notify: JSON.stringify(quietNotify()) })
    const title = `正常的一行${'汉'.repeat(400_000)}`
    await seedEvent({ userId: 'u-onerow-ok', title })
    await runScheduled(beijing('2026-12-15', '03:05'))
    const raw = await readBackup('2026-12-15')
    expect(raw).not.toBeNull()
    const parsed = JSON.parse(raw ?? '{}') as BackupJson
    const rows = parsed.users[0]?.tables.events ?? []
    expect(rows).toHaveLength(1)
    expect(rows[0]?.title).toBe(title)
    expect((await readState()).lastSuccessDate).toBe('2026-12-15')
    expect(new TextEncoder().encode(raw ?? '').length).toBeGreaterThan(1_000_000)
  })

  it('拆到只剩一行约 1.85 MB：存得下，能完整读回来', async () => {
    await insertUser('u-onerow-185', 'u_onerow_185')
    await setPrefs('u-onerow-185', { notify: JSON.stringify(quietNotify()) })
    // 617,000 个汉字在 UTF-8 里是 1,851,000 字节，加上这一行的字段名和 JSON 转义约 1.85 MB。
    const title = '汉'.repeat(617_000)
    expect(new TextEncoder().encode(title).length).toBe(1_851_000)
    await seedEvent({ userId: 'u-onerow-185', title })
    await runScheduled(beijing('2026-12-15', '03:05'))
    const raw = await readBackup('2026-12-15')
    expect(raw).not.toBeNull()
    const bytes = new TextEncoder().encode(raw ?? '').length
    expect(bytes).toBeGreaterThan(1_850_000)
    expect(bytes).toBeLessThan(1_900_000)
    const parsed = JSON.parse(raw ?? '{}') as BackupJson
    const rows = parsed.users[0]?.tables.events ?? []
    expect(rows).toHaveLength(1)
    expect(rows[0]?.title).toBe(title)
    expect((await readState()).lastSuccessDate).toBe('2026-12-15')
    const metadata = (
      await (env.BACKUP as KVNamespace).getWithMetadata(
        'backup/2026-12-15',
        'text',
      )
    ).metadata as BackupMetadata | null
    expect(metadata?.bytes).toBe(bytes)
  })

  it('拆到只剩一行还超过 1.9 MB：备份失败，日志只写哪张表、不写内容', async () => {
    await insertUser('u-onerow', 'u_onerow')
    await setPrefs('u-onerow', { notify: JSON.stringify(quietNotify()) })
    const marker = '秘密内容'
    await seedEvent({
      userId: 'u-onerow',
      title: marker + '汉'.repeat(645_000),
    })
    await runScheduled(beijing('2026-12-15', '03:05'))
    expect(await readBackup('2026-12-15')).toBeNull()
    expect((await readState()).failDate).toBe('2026-12-15')
    const logs = output.join('\n')
    expect(logs).toContain('backup row too large: events')
    expect(logs).not.toContain(marker)
  })
})

describe('返工 1：警告条并发、8:00 微信重试、清理保护与旧备份重试', () => {
  it('并发两次写警告条，同一个管理员今天只留一条没关掉的同类警告', async () => {
    await insertUser('admin-race', 'admin_race', 'admin')
    await setPrefs('admin-race', { notify: JSON.stringify(quietNotify()) })
    const input = {
      kind: 'backup_failed',
      message: '今天的自动备份失败，还在接着试',
      createdAt: '2026-12-14T19:15:00.000Z',
    }
    await Promise.all([
      createBackupFailedAlerts(createDb(testEnv()), input),
      createBackupFailedAlerts(createDb(testEnv()), input),
    ])
    const alerts = await queryAll<{ user_id: string; dismissed_at: string | null }>(
      `SELECT user_id, dismissed_at FROM alerts WHERE kind = 'backup_failed'`,
    )
    expect(alerts).toHaveLength(1)
    expect(alerts[0]?.user_id).toBe('admin-race')
    expect(alerts[0]?.dismissed_at).toBeNull()
  })

  it('8:00 微信有人收到有人没收到：没收到的不记成发过，5 分钟后只补发没收到的人', async () => {
    await insertUser('admin-a', 'admin_a', 'admin')
    await setPrefs('admin-a', {
      notify: JSON.stringify(quietNotify({ system: { enabled: true } })),
    })
    const secretA = await encryptText(testKey(), 'SCTFAKEKEYAAAAAAAAAA', {
      userId: 'admin-a',
      purpose: 'push:serverchan',
    })
    if (!secretA) throw new Error('测试加密失败')
    await execSql(
      `INSERT INTO push_channels (id, user_id, provider, secret_encrypted, enabled, state)
       VALUES (?, 'admin-a', 'serverchan', ?, 1, 'ok')`,
      [newUuidV7(), secretA],
    )
    await insertUser('admin-b', 'admin_b', 'admin')
    await setPrefs('admin-b', {
      notify: JSON.stringify(quietNotify({ system: { enabled: true } })),
    })
    const secretB = await encryptText(testKey(), 'SCTFAKEKEYBBBBBBBBBB', {
      userId: 'admin-b',
      purpose: 'push:serverchan',
    })
    if (!secretB) throw new Error('测试加密失败')
    await execSql(
      `INSERT INTO push_channels (id, user_id, provider, secret_encrypted, enabled, state)
       VALUES (?, 'admin-b', 'serverchan', ?, 1, 'ok')`,
      [newUuidV7(), secretB],
    )
    const base = env.BACKUP as KVNamespace
    const failingKv = makeKv({
      put: async (key, value, options) => {
        if (key.startsWith('backup/')) throw new Error('kv fail')
        await base.put(key, value, options)
      },
    })
    const envValue = testEnv({ BACKUP: failingKv })
    const calls: string[] = []
    let failB = true
    const fetchImpl: FetchLike = async (input) => {
      const url = String(input)
      calls.push(url)
      if (url.includes('SCTFAKEKEYAAAAAAAAAA')) {
        return new Response(JSON.stringify({ code: 0, message: 'ok' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      }
      if (url.includes('SCTFAKEKEYBBBBBBBBBB')) {
        if (failB) {
          return new Response('', { status: 500 })
        }
        return new Response(JSON.stringify({ code: 0, message: 'ok' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      }
      return new Response('', { status: 500 })
    }
    await runScheduled(beijing('2026-12-15', '07:55'), envValue, fetchImpl)
    await runScheduled(beijing('2026-12-15', '08:00'), envValue, fetchImpl)
    expect(calls.filter((url) => url.includes('SCTFAKEKEYAAAAAAAAAA'))).toHaveLength(1)
    expect(calls.filter((url) => url.includes('SCTFAKEKEYBBBBBBBBBB'))).toHaveLength(1)
    expect((await readState()).wechatDate).toBeNull()
    expect((await readState()).wechatTryCount).toBe(1)

    failB = false
    await runScheduled(beijing('2026-12-15', '08:05'), envValue, fetchImpl)
    expect(calls.filter((url) => url.includes('SCTFAKEKEYAAAAAAAAAA'))).toHaveLength(1)
    expect(calls.filter((url) => url.includes('SCTFAKEKEYBBBBBBBBBB'))).toHaveLength(2)
    expect((await readState()).wechatDate).toBe('2026-12-15')
    const logs = await queryAll<{ user_id: string; status: string }>(
      `SELECT user_id, status FROM push_log WHERE kind = 'alert' ORDER BY user_id`,
    )
    expect(logs).toEqual([
      { user_id: 'admin-a', status: 'sent' },
      { user_id: 'admin-b', status: 'sent' },
    ])
    await runScheduled(beijing('2026-12-15', '08:10'), envValue, fetchImpl)
    expect(calls.filter((url) => url.includes('SCTFAKEKEYAAAAAAAAAA'))).toHaveLength(1)
    expect(calls.filter((url) => url.includes('SCTFAKEKEYBBBBBBBBBB'))).toHaveLength(2)
  })

  it('8:00 微信一直发不出去：当天最多再试 3 次（共 4 次），之后当天不再发', async () => {
    await insertUser('admin-retry', 'admin_retry', 'admin')
    await setPrefs('admin-retry', {
      notify: JSON.stringify(quietNotify({ system: { enabled: true } })),
    })
    const secret = await encryptText(testKey(), 'SCTFAKEKEYRETRY000000', {
      userId: 'admin-retry',
      purpose: 'push:serverchan',
    })
    if (!secret) throw new Error('测试加密失败')
    await execSql(
      `INSERT INTO push_channels (id, user_id, provider, secret_encrypted, enabled, state)
       VALUES (?, 'admin-retry', 'serverchan', ?, 1, 'ok')`,
      [newUuidV7(), secret],
    )
    const base = env.BACKUP as KVNamespace
    const failingKv = makeKv({
      put: async (key, value, options) => {
        if (key.startsWith('backup/')) throw new Error('kv fail')
        await base.put(key, value, options)
      },
    })
    const envValue = testEnv({ BACKUP: failingKv })
    let calls = 0
    const fetchImpl: FetchLike = async () => {
      calls += 1
      return new Response('', { status: 500 })
    }
    await runScheduled(beijing('2026-12-15', '07:55'), envValue, fetchImpl)
    for (const time of ['08:00', '08:05', '08:10', '08:15', '08:20', '08:25']) {
      await runScheduled(beijing('2026-12-15', time), envValue, fetchImpl)
    }
    expect(calls).toBe(4)
    expect((await readState()).wechatDate).toBeNull()
    expect((await readState()).wechatTryCount).toBe(4)
  })

  it('8:00 微信断线（unconfirmed）以后：没有真的发的次数不往上涨', async () => {
    await insertUser('admin-drop', 'admin_drop', 'admin')
    await setPrefs('admin-drop', {
      notify: JSON.stringify(quietNotify({ system: { enabled: true } })),
    })
    await seedServerchan('admin-drop')
    const base = env.BACKUP as KVNamespace
    const failingKv = makeKv({
      put: async (key, value, options) => {
        if (key.startsWith('backup/')) throw new Error('kv fail')
        await base.put(key, value, options)
      },
    })
    const envValue = testEnv({ BACKUP: failingKv })
    let calls = 0
    const fetchImpl: FetchLike = async () => {
      calls += 1
      throw new Error('网络断了')
    }
    await runScheduled(beijing('2026-12-15', '07:55'), envValue, fetchImpl)
    await runScheduled(beijing('2026-12-15', '08:00'), envValue, fetchImpl)
    expect(calls).toBe(1)
    expect((await readState()).wechatDate).toBeNull()
    expect((await readState()).wechatTryCount).toBe(1)
    for (const time of ['08:05', '08:10', '08:15']) {
      await runScheduled(beijing('2026-12-15', time), envValue, fetchImpl)
    }
    expect(calls).toBe(1)
    expect((await readState()).wechatDate).toBeNull()
    expect((await readState()).wechatTryCount).toBe(1)
  })

  it('8:00 没有一个管理员要收：不算失败、直接记为发过，不再重试', async () => {
    await insertUser('admin-silent', 'admin_silent', 'admin')
    await setPrefs('admin-silent', {
      notify: JSON.stringify(quietNotify({ system: { enabled: false } })),
    })
    const base = env.BACKUP as KVNamespace
    const failingKv = makeKv({
      put: async (key, value, options) => {
        if (key.startsWith('backup/')) throw new Error('kv fail')
        await base.put(key, value, options)
      },
    })
    const envValue = testEnv({ BACKUP: failingKv })
    let calls = 0
    const fetchImpl: FetchLike = async () => {
      calls += 1
      return new Response('', { status: 500 })
    }
    await runScheduled(beijing('2026-12-15', '07:55'), envValue, fetchImpl)
    await runScheduled(beijing('2026-12-15', '08:00'), envValue, fetchImpl)
    expect(calls).toBe(0)
    expect((await readState()).wechatDate).toBe('2026-12-15')
    expect((await readState()).wechatTryCount).toBe(1)
    await runScheduled(beijing('2026-12-15', '08:05'), envValue, fetchImpl)
    expect(calls).toBe(0)
    expect((await readState()).wechatTryCount).toBe(1)
  })

  it('昨天成功、今天一直失败：今天不清软删除', async () => {
    await insertUser('u-yday', 'u_yday')
    await setPrefs('u-yday', { notify: JSON.stringify(quietNotify()) })
    const oldDeleted = await seedEvent({
      userId: 'u-yday',
      title: '昨天前就删了',
      deletedAt: new Date(
        beijing('2026-12-15', '03:05') - 31 * DAY_MS,
      ).toISOString(),
    })
    await (env.BACKUP as KVNamespace).put(
      'backup-state',
      JSON.stringify({
        lastSuccessDate: '2026-12-14',
        failDate: null,
        failCount: 0,
        alertDate: null,
        wechatDate: null,
        cleanupDate: '2026-12-14',
      }),
    )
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
    await runScheduled(beijing('2026-12-15', '03:15'), envValue)
    expect(
      (
        await queryAll<{ id: string }>(`SELECT id FROM events WHERE id = ?`, [
          oldDeleted,
        ])
      ).length,
    ).toBe(1)
    const state = await readState()
    expect(state.lastSuccessDate).toBe('2026-12-14')
    expect(state.cleanupDate).toBeNull()
  })

  it('软删除清理：挂着未删日程的分类不清；deleted_at 不是正常日期文字的不清；正常旧数据照删', async () => {
    await insertUser('u-clean-protect', 'u_clean_protect')
    await setPrefs('u-clean-protect', { notify: JSON.stringify(quietNotify()) })
    const oldIso = new Date(
      beijing('2026-12-15', '03:05') - 31 * DAY_MS,
    ).toISOString()
    const keepCategory = await seedCategory('u-clean-protect', {
      name: '挂着日程的分类',
      deletedAt: oldIso,
    })
    const keptEvent = await seedEvent({
      userId: 'u-clean-protect',
      title: '没删的日程',
      categoryId: keepCategory,
    })
    const oldCategory = await seedCategory('u-clean-protect', {
      name: '该删的分类',
      deletedAt: oldIso,
    })
    const oldEvent = await seedEvent({
      userId: 'u-clean-protect',
      title: '该删的日程',
      categoryId: oldCategory,
      deletedAt: oldIso,
    })
    const malformedEvent = await seedEvent({
      userId: 'u-clean-protect',
      title: '日期坏了',
      deletedAt: '2026-02-30T00:00:00.000Z',
    })
    const zeroDateEvent = await seedEvent({
      userId: 'u-clean-protect',
      title: '零日期',
      deletedAt: '0000-00-00T00:00:00.000Z',
    })
    const malformedCategory = await seedCategory('u-clean-protect', {
      name: '日期坏了的分类',
      deletedAt: '0000-00-00T00:00:00.000Z',
    })
    await execSql(
      `INSERT INTO event_overrides (id, event_id, user_id, occurrence_date, action, patch)
       VALUES (?, ?, 'u-clean-protect', '2026-12-15', 'modify', '{}')`,
      [newUuidV7(), malformedEvent],
    )

    await runScheduled(beijing('2026-12-15', '03:05'))
    await runScheduled(beijing('2026-12-15', '03:10'))

    const keptCats = await queryAll<{ id: string }>(
      `SELECT id FROM categories WHERE id IN (?, ?)`,
      [keepCategory, malformedCategory],
    )
    expect(keptCats.map((row) => row.id).sort()).toEqual(
      [keepCategory, malformedCategory].sort(),
    )
    const keptRow = await queryAll<{ category_id: string | null }>(
      `SELECT category_id FROM events WHERE id = ?`,
      [keptEvent],
    )
    expect(keptRow[0]?.category_id).toBe(keepCategory)
    expect(
      (
        await queryAll<{ id: string }>(`SELECT id FROM events WHERE id = ?`, [
          oldEvent,
        ])
      ).length,
    ).toBe(0)
    expect(
      (
        await queryAll<{ id: string }>(`SELECT id FROM categories WHERE id = ?`, [
          oldCategory,
        ])
      ).length,
    ).toBe(0)
    const keptMalformed = await queryAll<{ id: string }>(
      `SELECT id FROM events WHERE id IN (?, ?)`,
      [malformedEvent, zeroDateEvent],
    )
    expect(keptMalformed).toHaveLength(2)
    const keptOverrides = await queryAll<{ event_id: string }>(
      `SELECT event_id FROM event_overrides WHERE event_id = ?`,
      [malformedEvent],
    )
    expect(keptOverrides).toHaveLength(1)
  })

  it('清旧备份失败：下一个 5 分钟再试，不重备一遍，状态不重复写很多次', async () => {
    await insertUser('u-cleanup', 'u_cleanup')
    await setPrefs('u-cleanup', { notify: JSON.stringify(quietNotify()) })
    const base = env.BACKUP as KVNamespace
    for (let day = 1; day <= 30; day += 1) {
      await base.put(`backup/2026-11-${String(day).padStart(2, '0')}`, '{}')
    }
    let failDeletes = 2
    let backupPuts = 0
    let statePuts = 0
    const kv = makeKv({
      put: async (key, value, options) => {
        if (key === 'backup/2026-12-15') backupPuts += 1
        if (key === 'backup-state') statePuts += 1
        await base.put(key, value, options)
      },
      delete: async (key) => {
        if (key === 'backup/2026-11-01' && failDeletes > 0) {
          failDeletes -= 1
          throw new Error('kv delete fail')
        }
        await base.delete(key)
      },
    })
    const envValue = testEnv({ BACKUP: kv })
    await runScheduled(beijing('2026-12-15', '03:05'), envValue)
    expect(await base.get('backup/2026-11-01')).not.toBeNull()
    expect(backupPuts).toBe(1)
    expect(statePuts).toBe(1)
    expect((await readState()).lastSuccessDate).toBe('2026-12-15')

    await runScheduled(beijing('2026-12-15', '03:10'), envValue)
    expect(await base.get('backup/2026-11-01')).not.toBeNull()
    expect(backupPuts).toBe(1)
    expect(statePuts).toBe(2)

    await runScheduled(beijing('2026-12-15', '03:15'), envValue)
    expect(await base.get('backup/2026-11-01')).toBeNull()
    expect(backupPuts).toBe(1)
    expect(statePuts).toBe(3)
    expect((await readState()).oldBackupCleanupDate).toBe('2026-12-15')
    const keys = await base.list({ prefix: 'backup/' })
    expect(keys.keys).toHaveLength(30)
    expect(keys.keys.map((key) => key.name)).toContain('backup/2026-12-15')

    await runScheduled(beijing('2026-12-15', '03:20'), envValue)
    expect(backupPuts).toBe(1)
    expect(statePuts).toBe(3)
  })

  it('发过提醒的那一分钟不备份（04:00 以前）；04:00 以后照做', async () => {
    await insertUser('u-yield', 'u_yield')
    await setPrefs('u-yield', {
      notify: JSON.stringify(
        quietNotify({ itemReminder: { enabled: true } }),
      ),
    })
    await seedServerchan('u-yield')
    await seedEvent({
      userId: 'u-yield',
      title: '三点多的提醒',
      date: '2026-12-15',
      startTime: '03:10',
      endTime: '03:30',
      remindMinutes: 5,
    })
    await seedEvent({
      userId: 'u-yield',
      title: '四点的提醒',
      date: '2026-12-15',
      startTime: '04:05',
      endTime: '04:30',
      remindMinutes: 5,
    })
    let sends = 0
    const fetchImpl: FetchLike = async () => {
      sends += 1
      return new Response(JSON.stringify({ code: 0, message: 'ok' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    }
    await runScheduled(beijing('2026-12-15', '03:05'), testEnv(), fetchImpl)
    expect(sends).toBeGreaterThanOrEqual(1)
    expect(await readBackup('2026-12-15')).toBeNull()
    expect((await readState()).lastSuccessDate).toBeNull()

    const before = sends
    await runScheduled(beijing('2026-12-15', '04:00'), testEnv(), fetchImpl)
    expect(sends).toBeGreaterThan(before)
    expect(await readBackup('2026-12-15')).not.toBeNull()
    expect((await readState()).lastSuccessDate).toBe('2026-12-15')
  })
})
