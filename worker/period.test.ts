// 月经记录接口、迁移、设置、备份与清理测试：走真的 app 和真的 D1。
// 期望值写死；不联网、不写日志里的个人数据。
import { env } from 'cloudflare:test'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import app from './index.ts'
import cron from './cron.ts'
import {
  generateSessionToken,
  hashSessionToken,
  sessionCookieName,
} from './auth/session.ts'
import { DEFAULT_PERIOD_ITEMS } from '../shared/schemas/period-items.ts'
import { DEFAULT_CALENDAR } from '../shared/schemas/calendar.ts'
import { DEFAULT_NOTIFY } from '../shared/schemas/notify.ts'
import { addDays } from '../shared/logic/dateTime.ts'
import { resetClock, setClock } from './platform/clock.ts'
import { batchRaw, createDb } from './platform/db.ts'
import { newUuidV7 } from './platform/id.ts'
import {
  createCountingDb,
  execSql,
  insertUser,
  prepareDatabase,
  queryAll,
  runRawQueries,
  seedUserGraph,
  testMigrations,
  type DbOperationCounter,
} from './platform/test-utils.ts'
import {
  BACKUP_COLUMNS,
  BACKUP_TABLE_ORDER,
  type BackupState,
} from './jobs/backup.ts'

const PEPPER = 'p'.repeat(43)
const BASE = 'https://example.com'
const NOW = Date.UTC(2026, 11, 15, 11, 30, 0)
const TODAY = '2026-12-15'
const ENCRYPTION_KEY = 'FAKEKEYFORENCRYPTIONTEST0000000000000000000='
const TODAY_ERROR = '手机的日期不对，看看时间设置'
const FUTURE_ERROR = '还没到的日子不能记'
const END_BEFORE_START_ERROR = '走的那天不能早于来的那天'
const OVERLAP_ERROR = '和另一次记录的日子重叠了'
const SYMPTOM_LIMIT_ERROR = '自己加的症状最多 30 个'

function testEnv(overrides: Record<string, unknown> = {}): Env {
  return {
    ...(env as unknown as Record<string, unknown>),
    SESSION_PEPPER: PEPPER,
    ...overrides,
  } as Env
}

function backupEnv(overrides: Record<string, unknown> = {}): Env {
  return {
    ...(env as unknown as Record<string, unknown>),
    SESSION_PEPPER: PEPPER,
    ENCRYPTION_KEY,
    ...overrides,
  } as Env
}

async function createSession(userId: string): Promise<string> {
  const token = generateSessionToken()
  const tokenHash = await hashSessionToken(PEPPER, token)
  await execSql(
    `INSERT INTO sessions (id, user_id, token_hash, expires_at, last_seen_at)
     VALUES (?, ?, ?, ?, ?)`,
    [
      newUuidV7(),
      userId,
      tokenHash,
      '2030-01-01T00:00:00.000Z',
      '2026-12-15T00:00:00.000Z',
    ],
  )
  return token
}

function cookie(token: string): string {
  return `${sessionCookieName(new URL(BASE))}=${token}`
}

async function request(
  method: string,
  path: string,
  token: string | null,
  body?: unknown,
  envOverrides: Record<string, unknown> = {},
): Promise<Response> {
  const headers: Record<string, string> = {}
  if (token) headers.cookie = cookie(token)
  if (method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS') {
    headers.origin = BASE
  }
  const init: RequestInit = { method, headers }
  if (body !== undefined) {
    headers['content-type'] = 'application/json'
    init.body = JSON.stringify(body)
  }
  return app.request(`${BASE}${path}`, init, testEnv(envOverrides))
}

async function json<T = Record<string, unknown>>(res: Response): Promise<T> {
  return (await res.json()) as T
}

async function errorMessage(res: Response): Promise<string> {
  return (await json<{ error: { message: string } }>(res)).error.message
}

async function dropAllTables(): Promise<void> {
  const order = [
    'daily_logs',
    'period_cycles',
    'custom_symptoms',
    'makeup_cards',
    'habit_checkins',
    'habits',
    'event_overrides',
    'events',
    'categories',
    'shares',
    'invites',
    'alerts',
    'push_log',
    'push_channels',
    'user_prefs',
    'recovery_codes',
    'sessions',
    'login_attempts',
    'users',
    'd1_migrations',
  ]
  for (const name of order) {
    await execSql(`DROP TABLE IF EXISTS ${name}`)
  }
}

function migrationQueries(name: string): string[] {
  const migration = testMigrations.find((item) =>
    item.name.startsWith(name),
  )
  if (!migration) throw new Error(`找不到迁移 ${name}`)
  return migration.queries
}

async function createCycle(
  token: string,
  input: {
    id?: string
    startDate: string
    endDate?: string | null
    today?: string
  },
): Promise<Response> {
  return request('POST', '/api/period/cycles', token, {
    id: input.id ?? crypto.randomUUID(),
    startDate: input.startDate,
    endDate: input.endDate ?? null,
    today: input.today ?? TODAY,
  })
}

async function patchCycle(
  token: string,
  id: string,
  input: {
    startDate?: string
    endDate?: string | null
    today?: string
  },
): Promise<Response> {
  return request('PATCH', `/api/period/cycles/${id}`, token, {
    ...input,
    today: input.today ?? TODAY,
  })
}

async function createSymptom(
  token: string,
  name: string,
  id: string = crypto.randomUUID(),
): Promise<Response> {
  return request('POST', '/api/period/symptoms', token, { id, name })
}

async function patchLog(
  token: string,
  date: string,
  body: Record<string, unknown>,
  today: string = TODAY,
): Promise<Response> {
  return request('PATCH', `/api/period/logs/${date}`, token, {
    ...body,
    today,
  })
}

async function getPeriod(token: string): Promise<{
  cycles: Array<{ id: string; startDate: string; endDate: string | null }>
  symptoms: Array<{ id: string; name: string; deleted: boolean }>
}> {
  const res = await request('GET', '/api/period', token)
  expect(res.status).toBe(200)
  return json(res)
}

function beijing(date: string, time: string): number {
  const [year, month, day] = date.split('-').map(Number)
  const [hour, minute] = time.split(':').map(Number)
  return Date.UTC(year, month - 1, day, hour - 8, minute)
}

function scheduledController(scheduledTime: number): ScheduledController {
  return {
    scheduledTime,
    cron: '* * * * *',
    noRetry() {},
  } as ScheduledController
}

async function runScheduled(at: number): Promise<void> {
  vi.stubGlobal('fetch', async () => new Response('', { status: 500 }))
  await cron.scheduled(
    scheduledController(at),
    backupEnv(),
    {} as ExecutionContext,
  )
}

async function clearKv(): Promise<void> {
  const kv = env.BACKUP as KVNamespace
  for (;;) {
    const page = await kv.list()
    for (const key of page.keys) await kv.delete(key.name)
    if (page.list_complete) break
  }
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
  const raw = await (env.BACKUP as KVNamespace).get(`backup/${date}`)
  if (raw === null) throw new Error(`没有 backup/${date}`)
  return JSON.parse(raw) as BackupJson
}

async function readBackupState(): Promise<BackupState> {
  const raw = (await (env.BACKUP as KVNamespace).get(
    'backup-state',
  )) as string | null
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

function backedColumns(table: string): string[] {
  return Object.entries(BACKUP_COLUMNS[table] ?? {})
    .filter(([, backed]) => backed)
    .map(([column]) => column)
}

async function restoreBackup(json: BackupJson): Promise<void> {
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
      for (const row of user.tables[table] ?? []) {
        const columns = backedColumns(table)
        const placeholders = columns.map(() => '?').join(', ')
        const values = columns.map((column) => row[column] ?? null)
        await execSql(
          `INSERT INTO "${table}" (${columns
            .map((column) => `"${column}"`)
            .join(', ')}) VALUES (${placeholders})`,
          values,
        )
      }
    }
  }
}

async function quietPrefs(userId: string): Promise<void> {
  await execSql(
    `INSERT INTO user_prefs (user_id, notify) VALUES (?, ?)
     ON CONFLICT(user_id) DO UPDATE SET notify = excluded.notify`,
    [
      userId,
      JSON.stringify({
        ...DEFAULT_NOTIFY,
        summary: { enabled: false, time: '07:30' },
        deadline: { ...DEFAULT_NOTIFY.deadline, enabled: false },
        itemReminder: { enabled: false },
        holiday: { enabled: false },
        backup: { enabled: false },
      }),
    ],
  )
}

beforeEach(async () => {
  await prepareDatabase()
  setClock(() => NOW)
  await insertUser('u1', 'period_one')
  await insertUser('u2', 'period_two')
})

afterEach(() => {
  resetClock()
  vi.unstubAllGlobals()
})

describe('迁移与表结构', () => {
  it('有数据的旧库跑 0005：旧表一行不少一列不变；唯一约束、级联、updated_by 变空都管用', async () => {
    await dropAllTables()
    try {
      for (const name of [
        '0000_init',
        '0001_calendar_tables',
        '0002_push_channels_v2',
        '0003_habits',
        '0004_makeup_cards',
      ]) {
        await runRawQueries(migrationQueries(name))
      }
      await seedUserGraph('u-old1', 'old_one')
      await insertUser('u-old2', 'old_two')
      await execSql(
        `INSERT INTO invites (id, code_hash, created_by, used_by, expires_at)
         VALUES ('i-old', 'invite-old', 'u-old1', 'u-old2', '2030-01-01T00:00:00.000Z')`,
      )
      await execSql(
        `INSERT INTO shares (id, owner_user_id, grantee_user_id, module, permission)
         VALUES ('sh-old', 'u-old1', 'u-old2', 'period', 'view')`,
      )
      await execSql(
        `UPDATE user_prefs SET period_items = ? WHERE user_id = 'u-old1'`,
        [
          JSON.stringify({
            flow: false,
            pain: true,
            symptoms: true,
            moods: false,
            discharge: true,
            intimacy: true,
            note: false,
          }),
        ],
      )

      const oldTables = [
        'users',
        'sessions',
        'recovery_codes',
        'login_attempts',
        'user_prefs',
        'push_channels',
        'push_log',
        'alerts',
        'invites',
        'shares',
        'categories',
        'events',
        'event_overrides',
        'habits',
        'habit_checkins',
        'makeup_cards',
      ]
      const before = new Map<string, { columns: unknown[]; rows: unknown[] }>()
      for (const table of oldTables) {
        before.set(table, {
          columns: await queryAll(`PRAGMA table_info("${table}")`),
          rows: await queryAll(`SELECT * FROM "${table}" ORDER BY 1`),
        })
      }

      await runRawQueries(migrationQueries('0005_period'))

      for (const table of oldTables) {
        expect(
          await queryAll(`PRAGMA table_info("${table}")`),
          `${table} 列不变`,
        ).toEqual(before.get(table)?.columns)
        expect(
          await queryAll(`SELECT * FROM "${table}" ORDER BY 1`),
          `${table} 行不少`,
        ).toEqual(before.get(table)?.rows)
      }

      const cycleColumns = (
        await queryAll<{ name: string }>(
          `PRAGMA table_info("period_cycles")`,
        )
      ).map((row) => row.name)
      expect(cycleColumns).toEqual([
        'id',
        'owner_user_id',
        'start_date',
        'end_date',
        'updated_by',
        'created_at',
        'updated_at',
        'deleted_at',
      ])
      const logColumns = (
        await queryAll<{ name: string }>(
          `PRAGMA table_info("daily_logs")`,
        )
      ).map((row) => row.name)
      expect(logColumns).toEqual([
        'id',
        'owner_user_id',
        'date',
        'flow',
        'mood',
        'symptoms',
        'discharge',
        'intimacy',
        'protection',
        'note',
        'updated_by',
        'created_at',
        'updated_at',
      ])
      const symptomColumns = (
        await queryAll<{ name: string }>(
          `PRAGMA table_info("custom_symptoms")`,
        )
      ).map((row) => row.name)
      expect(symptomColumns).toEqual([
        'id',
        'user_id',
        'name',
        'created_at',
        'deleted_at',
      ])
      const tableSql = new Map(
        (
          await queryAll<{ name: string; sql: string }>(
            `SELECT name, sql FROM sqlite_master WHERE type = 'table'
              AND name IN ('period_cycles', 'daily_logs', 'custom_symptoms')`,
          )
        ).map((row) => [row.name, row.sql]),
      )
      for (const table of ['period_cycles', 'daily_logs', 'custom_symptoms']) {
        expect(tableSql.get(table)).not.toContain('CHECK')
      }
      expect(tableSql.get('period_cycles')).toContain('ON DELETE cascade')
      expect(tableSql.get('period_cycles')).toContain('ON DELETE set null')
      expect(tableSql.get('daily_logs')).toContain('ON DELETE cascade')
      expect(tableSql.get('daily_logs')).toContain('ON DELETE set null')
      expect(tableSql.get('custom_symptoms')).toContain('ON DELETE cascade')

      const indexes = await queryAll<{ name: string; sql: string | null }>(
        `SELECT name, sql FROM sqlite_master
          WHERE type = 'index' AND name LIKE '%period%'
             OR type = 'index' AND name LIKE '%daily_logs%'
             OR type = 'index' AND name LIKE '%custom_symptoms%'`,
      )
      expect(
        indexes.find(
          (row) => row.name === 'period_cycles_owner_user_start_date_idx',
        )?.sql,
      ).toContain('(`owner_user_id`,`start_date`)')
      expect(
        indexes.find((row) => row.name === 'daily_logs_owner_user_date_unique')
          ?.sql,
      ).toContain('(`owner_user_id`,`date`)')
      expect(
        indexes.find((row) => row.name === 'custom_symptoms_user_id_idx')?.sql,
      ).toContain('(`user_id`)')
      expect(
        indexes.find((row) => row.name === 'custom_symptoms_user_name_unique')
          ?.sql,
      ).toContain('WHERE deleted_at is null')

      await execSql(
        `INSERT INTO period_cycles (
          id, owner_user_id, start_date, end_date, updated_by
        ) VALUES ('pc-old', 'u-old1', '2026-12-01', '2026-12-05', 'u-old2')`,
      )
      await execSql(
        `INSERT INTO daily_logs (
          id, owner_user_id, date, updated_by
        ) VALUES ('dl-old', 'u-old1', '2026-12-01', 'u-old2')`,
      )
      await execSql(
        `INSERT INTO custom_symptoms (id, user_id, name)
         VALUES ('cs-old', 'u-old1', '旧症状')`,
      )
      await expect(
        execSql(
          `INSERT INTO daily_logs (id, owner_user_id, date)
           VALUES ('dl-dup', 'u-old1', '2026-12-01')`,
        ),
      ).rejects.toThrow('daily_logs.owner_user_id, daily_logs.date')
      await expect(
        execSql(
          `INSERT INTO custom_symptoms (id, user_id, name)
           VALUES ('cs-dup', 'u-old1', '旧症状')`,
        ),
      ).rejects.toThrow('custom_symptoms.user_id, custom_symptoms.name')
      await execSql(
        `INSERT INTO custom_symptoms (id, user_id, name, deleted_at)
         VALUES ('cs-dup-deleted', 'u-old1', '旧症状', '2026-12-01T00:00:00.000Z')`,
      )
      await execSql(
        `INSERT INTO custom_symptoms (id, user_id, name)
         VALUES ('cs-other', 'u-old2', '旧症状')`,
      )

      await execSql(`DELETE FROM users WHERE id = 'u-old2'`)
      const cycleAfter = await queryAll<{
        id: string
        updated_by: string | null
      }>(`SELECT id, updated_by FROM period_cycles WHERE id = 'pc-old'`)
      expect(cycleAfter).toEqual([{ id: 'pc-old', updated_by: null }])
      const logAfter = await queryAll<{
        id: string
        updated_by: string | null
      }>(`SELECT id, updated_by FROM daily_logs WHERE id = 'dl-old'`)
      expect(logAfter).toEqual([{ id: 'dl-old', updated_by: null }])
      expect(
        await queryAll(`SELECT id FROM custom_symptoms WHERE id = 'cs-other'`),
      ).toHaveLength(0)

      await execSql(`DELETE FROM users WHERE id = 'u-old1'`)
      expect(
        await queryAll(
          `SELECT id FROM period_cycles WHERE owner_user_id = 'u-old1'`,
        ),
      ).toHaveLength(0)
      expect(
        await queryAll(
          `SELECT id FROM daily_logs WHERE owner_user_id = 'u-old1'`,
        ),
      ).toHaveLength(0)
      expect(
        await queryAll(
          `SELECT id FROM custom_symptoms WHERE user_id = 'u-old1'`,
        ),
      ).toHaveLength(0)
    } finally {
      await dropAllTables()
    }
  })
})

describe('接口权限与正常流程', () => {
  it('未登录访问全部月经接口都是 401', async () => {
    const id = crypto.randomUUID()
    const checks: Array<[string, string, unknown?]> = [
      ['GET', '/api/period'],
      ['POST', '/api/period/cycles', { id, startDate: TODAY, endDate: null, today: TODAY }],
      ['PATCH', `/api/period/cycles/${id}`, { endDate: null, today: TODAY }],
      ['DELETE', `/api/period/cycles/${id}`],
      ['POST', `/api/period/cycles/${id}/restore`],
      ['GET', `/api/period/logs?from=${TODAY}&to=${TODAY}`],
      ['PATCH', `/api/period/logs/${TODAY}`, { flow: 'none', today: TODAY }],
      ['POST', '/api/period/symptoms', { id, name: '头晕' }],
      ['DELETE', `/api/period/symptoms/${id}`],
      ['POST', `/api/period/symptoms/${id}/restore`],
    ]
    for (const [method, path, body] of checks) {
      const res = await request(method, path, null, body)
      expect(res.status, `${method} ${path}`).toBe(401)
    }
  })

  it('周期新建、重发、列表、修改、删除、撤销的正常形状', async () => {
    const token = await createSession('u1')
    expect(await getPeriod(token)).toEqual({ cycles: [], symptoms: [] })

    const id = crypto.randomUUID()
    const created = await createCycle(token, {
      id,
      startDate: '2026-12-01',
      endDate: '2026-12-05',
    })
    expect(created.status).toBe(201)
    expect(await json(created)).toEqual({
      cycle: { id, startDate: '2026-12-01', endDate: '2026-12-05' },
    })
    const resent = await createCycle(token, {
      id,
      startDate: '2026-12-02',
      endDate: null,
    })
    expect(resent.status).toBe(200)
    expect(await json(resent)).toEqual({
      cycle: { id, startDate: '2026-12-01', endDate: '2026-12-05' },
    })

    const earlierId = crypto.randomUUID()
    expect(
      (
        await createCycle(token, {
          id: earlierId,
          startDate: '2026-11-01',
          endDate: '2026-11-03',
        })
      ).status,
    ).toBe(201)
    expect((await getPeriod(token)).cycles.map((item) => item.id)).toEqual([
      earlierId,
      id,
    ])

    const patched = await patchCycle(token, id, { endDate: '2026-12-06' })
    expect(patched.status).toBe(200)
    expect((await json<{ cycle: { endDate: string | null } }>(patched)).cycle.endDate)
      .toBe('2026-12-06')
    const cleared = await patchCycle(token, id, { endDate: null })
    expect(cleared.status).toBe(200)
    expect((await json<{ cycle: { endDate: string | null } }>(cleared)).cycle.endDate)
      .toBeNull()

    const deleted = await request('DELETE', `/api/period/cycles/${id}`, token)
    expect(deleted.status).toBe(200)
    expect(await json(deleted)).toEqual({ ok: true })
    expect((await getPeriod(token)).cycles.map((item) => item.id)).toEqual([
      earlierId,
    ])
    const restored = await request(
      'POST',
      `/api/period/cycles/${id}/restore`,
      token,
    )
    expect(restored.status).toBe(200)
    expect(
      (await json<{ cycle: { id: string; endDate: string | null } }>(restored))
        .cycle,
    ).toEqual({ id, startDate: '2026-12-01', endDate: null })
    const restoredAgain = await request(
      'POST',
      `/api/period/cycles/${id}/restore`,
      token,
    )
    expect(restoredAgain.status).toBe(200)
    expect(await json(restoredAgain)).toEqual({
      cycle: { id, startDate: '2026-12-01', endDate: null },
    })
  })

  it('自定义症状新建、同名返回已有、重发同 id、删除、撤销', async () => {
    const token = await createSession('u1')
    const id = crypto.randomUUID()
    const created = await createSymptom(token, '  头晕  ', id)
    expect(created.status).toBe(201)
    const createdBody = await json(created)
    expect(createdBody).toEqual({
      symptom: { id, name: '头晕', deleted: false },
    })
    const resent = await createSymptom(token, '换个名字', id)
    expect(resent.status).toBe(200)
    expect(await json(resent)).toEqual(createdBody)

    const sameName = await createSymptom(token, '头晕')
    expect(sameName.status).toBe(200)
    expect(await json(sameName)).toEqual(createdBody)
    expect((await getPeriod(token)).symptoms).toEqual([
      { id, name: '头晕', deleted: false },
    ])

    const deleted = await request(
      'DELETE',
      `/api/period/symptoms/${id}`,
      token,
    )
    expect(deleted.status).toBe(200)
    expect(await json(deleted)).toEqual({ ok: true })
    expect((await getPeriod(token)).symptoms).toEqual([
      { id, name: '头晕', deleted: true },
    ])
    expect(
      (await request('DELETE', `/api/period/symptoms/${id}`, token)).status,
    ).toBe(404)
    const restored = await request(
      'POST',
      `/api/period/symptoms/${id}/restore`,
      token,
    )
    expect(restored.status).toBe(200)
    const restoredBody = await json(restored)
    expect(restoredBody).toEqual({
      symptom: { id, name: '头晕', deleted: false },
    })
    const restoredAgain = await request(
      'POST',
      `/api/period/symptoms/${id}/restore`,
      token,
    )
    expect(restoredAgain.status).toBe(200)
    expect(await json(restoredAgain)).toEqual(restoredBody)
    const list = await getPeriod(token)
    expect(list.symptoms).toEqual([{ id, name: '头晕', deleted: false }])
  })

  it('两个人互相看不到；改、删、撤销对方的都是 404 且什么都没变；对方的症状写不进自己的记录', async () => {
    const tokenA = await createSession('u1')
    const tokenB = await createSession('u2')
    const cycleId = crypto.randomUUID()
    expect(
      (
        await createCycle(tokenA, {
          id: cycleId,
          startDate: '2026-12-01',
          endDate: '2026-12-03',
        })
      ).status,
    ).toBe(201)
    const symptomId = crypto.randomUUID()
    expect((await createSymptom(tokenA, '头晕', symptomId)).status).toBe(201)
    expect(
      (
        await patchLog(tokenA, '2026-12-02', {
          flow: 'light',
          symptoms: ['cramps'],
          note: '甲写的',
        })
      ).status,
    ).toBe(200)

    expect(await getPeriod(tokenB)).toEqual({ cycles: [], symptoms: [] })
    const cycleRowBefore = await queryAll<Record<string, unknown>>(
      `SELECT * FROM period_cycles WHERE id = ?`,
      [cycleId],
    )
    const symptomRowBefore = await queryAll<Record<string, unknown>>(
      `SELECT * FROM custom_symptoms WHERE id = ?`,
      [symptomId],
    )

    const otherPatch = await patchCycle(tokenB, cycleId, {
      endDate: '2026-12-02',
    })
    const missingPatch = await patchCycle(tokenB, crypto.randomUUID(), {
      endDate: '2026-12-02',
    })
    expect(otherPatch.status).toBe(404)
    expect(await json(otherPatch)).toEqual(await json(missingPatch))
    const otherDelete = await request(
      'DELETE',
      `/api/period/cycles/${cycleId}`,
      tokenB,
    )
    const missingDelete = await request(
      'DELETE',
      `/api/period/cycles/${crypto.randomUUID()}`,
      tokenB,
    )
    expect(otherDelete.status).toBe(404)
    expect(await json(otherDelete)).toEqual(await json(missingDelete))
    const otherRestore = await request(
      'POST',
      `/api/period/cycles/${cycleId}/restore`,
      tokenB,
    )
    const missingRestore = await request(
      'POST',
      `/api/period/cycles/${crypto.randomUUID()}/restore`,
      tokenB,
    )
    expect(otherRestore.status).toBe(404)
    expect(await json(otherRestore)).toEqual(await json(missingRestore))

    const otherSymptomDel = await request(
      'DELETE',
      `/api/period/symptoms/${symptomId}`,
      tokenB,
    )
    const missingSymptomDel = await request(
      'DELETE',
      `/api/period/symptoms/${crypto.randomUUID()}`,
      tokenB,
    )
    expect(otherSymptomDel.status).toBe(404)
    expect(await json(otherSymptomDel)).toEqual(await json(missingSymptomDel))
    const otherSymptomRestore = await request(
      'POST',
      `/api/period/symptoms/${symptomId}/restore`,
      tokenB,
    )
    const missingSymptomRestore = await request(
      'POST',
      `/api/period/symptoms/${crypto.randomUUID()}/restore`,
      tokenB,
    )
    expect(otherSymptomRestore.status).toBe(404)
    expect(await json(otherSymptomRestore)).toEqual(
      await json(missingSymptomRestore),
    )

    const useOtherSymptom = await patchLog(tokenB, '2026-12-02', {
      symptoms: [`custom:${symptomId}`],
    })
    expect(useOtherSymptom.status).toBe(400)
    const useOtherSymptomCount = await queryAll<{ count: number }>(
      `SELECT COUNT(*) AS count FROM daily_logs WHERE owner_user_id = 'u2'`,
    )
    expect(Number(useOtherSymptomCount[0]?.count)).toBe(0)

    const cycleRowAfter = await queryAll<Record<string, unknown>>(
      `SELECT * FROM period_cycles WHERE id = ?`,
      [cycleId],
    )
    const symptomRowAfter = await queryAll<Record<string, unknown>>(
      `SELECT * FROM custom_symptoms WHERE id = ?`,
      [symptomId],
    )
    expect(cycleRowAfter).toEqual(cycleRowBefore)
    expect(symptomRowAfter).toEqual(symptomRowBefore)
    const aLog = await patchLog(tokenA, '2026-12-02', { flow: 'light' })
    expect(aLog.status).toBe(200)
    expect((await json<{ log: { note: string | null } }>(aLog)).log.note).toBe(
      '甲写的',
    )
    const bLogs = await request(
      'GET',
      `/api/period/logs?from=2026-12-01&to=2026-12-03`,
      tokenB,
    )
    expect(await json(bLogs)).toEqual({ logs: [] })
  })

  it('多余字段、格式不对、不知情的请求是 400，日期不存在也是 400', async () => {
    const token = await createSession('u1')
    const badCycle = await request('POST', '/api/period/cycles', token, {
      id: crypto.randomUUID(),
      startDate: '2026-12-01',
      endDate: null,
      today: TODAY,
      ownerUserId: 'u2',
    })
    expect(badCycle.status).toBe(400)
    expect(
      (
        await request('POST', '/api/period/cycles', token, {
          id: crypto.randomUUID(),
          startDate: '2026-02-30',
          endDate: null,
          today: TODAY,
        })
      ).status,
    ).toBe(400)
    expect(
      (
        await request('POST', '/api/period/cycles', token, {
          id: crypto.randomUUID(),
          startDate: '1899-12-31',
          endDate: null,
          today: TODAY,
        })
      ).status,
    ).toBe(400)
    expect(
      (
        await request('POST', '/api/period/symptoms', token, {
          id: crypto.randomUUID(),
          name: '头晕',
          extra: true,
        })
      ).status,
    ).toBe(400)
    expect(
      (await request('GET', '/api/period/logs?from=2026-12-15', token)).status,
    ).toBe(400)
    expect(
      (
        await request(
          'GET',
          '/api/period/logs?from=2026-12-15&to=2026-12-14',
          token,
        )
      ).status,
    ).toBe(400)
  })
})

describe('周期规则', () => {
  it('上一次没走又来一次：两条都在、上一条结束还是空；补结束早于下一次能过、等于不行', async () => {
    const token = await createSession('u1')
    const firstId = crypto.randomUUID()
    const secondId = crypto.randomUUID()
    expect(
      (
        await createCycle(token, {
          id: firstId,
          startDate: '2026-11-01',
          endDate: null,
        })
      ).status,
    ).toBe(201)
    expect(
      (
        await createCycle(token, {
          id: secondId,
          startDate: '2026-12-01',
          endDate: null,
        })
      ).status,
    ).toBe(201)
    const list = await getPeriod(token)
    expect(list.cycles).toEqual([
      { id: firstId, startDate: '2026-11-01', endDate: null },
      { id: secondId, startDate: '2026-12-01', endDate: null },
    ])

    const equal = await patchCycle(token, firstId, {
      endDate: '2026-12-01',
    })
    expect(equal.status).toBe(409)
    expect(await errorMessage(equal)).toBe(OVERLAP_ERROR)
    const before = await queryAll<{ end_date: string | null }>(
      `SELECT end_date FROM period_cycles WHERE id = ?`,
      [firstId],
    )
    expect(before[0]?.end_date).toBeNull()

    const earlier = await patchCycle(token, firstId, {
      endDate: '2026-11-30',
    })
    expect(earlier.status).toBe(200)
    expect(
      (await json<{ cycle: { endDate: string | null } }>(earlier)).cycle.endDate,
    ).toBe('2026-11-30')
  })

  it('早于下一次开始能过，同一天两次、落在中间、结束跨过下一次都 409 且没变', async () => {
    const token = await createSession('u1')
    const a = '2026-10-01'
    const aEnd = '2026-10-05'
    const b = '2026-11-01'
    const bEnd = '2026-11-05'
    const aId = crypto.randomUUID()
    const bId = crypto.randomUUID()
    expect(
      (await createCycle(token, { id: aId, startDate: a, endDate: aEnd }))
        .status,
    ).toBe(201)
    expect(
      (await createCycle(token, { id: bId, startDate: b, endDate: bEnd }))
        .status,
    ).toBe(201)
    const before = await queryAll<Record<string, unknown>>(
      `SELECT * FROM period_cycles WHERE owner_user_id = 'u1' ORDER BY id`,
    )

    const bads = [
      { startDate: a, endDate: null },
      { startDate: '2026-10-03', endDate: null },
      { startDate: '2026-10-05', endDate: '2026-10-06' },
      { startDate: '2026-10-31', endDate: b },
      { startDate: '2026-10-25', endDate: '2026-11-01' },
      { startDate: '2026-10-25', endDate: '2026-11-02' },
    ]
    for (const input of bads) {
      const res = await createCycle(token, input)
      expect(res.status, JSON.stringify(input)).toBe(409)
      expect(await errorMessage(res)).toBe(OVERLAP_ERROR)
    }
    expect(
      await queryAll<Record<string, unknown>>(
        `SELECT * FROM period_cycles WHERE owner_user_id = 'u1' ORDER BY id`,
      ),
    ).toEqual(before)

    const beforeEnd = await patchCycle(token, aId, {
      endDate: '2026-10-20',
    })
    expect(beforeEnd.status).toBe(200)
    const crossStart = await patchCycle(token, aId, {
      endDate: '2026-11-01',
    })
    expect(crossStart.status).toBe(409)
    expect(await errorMessage(crossStart)).toBe(OVERLAP_ERROR)
    const crossEnd = await patchCycle(token, bId, {
      startDate: '2026-10-01',
    })
    expect(crossEnd.status).toBe(409)
    expect(await errorMessage(crossEnd)).toBe(OVERLAP_ERROR)
  })

  it('头天走、第二天又来能过；结束早于开始 400；上次没走超过 10 天也不替手机问', async () => {
    const token = await createSession('u1')
    expect(
      (
        await createCycle(token, {
          startDate: '2026-11-01',
          endDate: '2026-11-02',
        })
      ).status,
    ).toBe(201)
    expect(
      (
        await createCycle(token, {
          startDate: '2026-11-03',
          endDate: null,
        })
      ).status,
    ).toBe(201)
    expect(
      (
        await createCycle(token, {
          startDate: '2026-09-01',
          endDate: null,
        })
      ).status,
    ).toBe(201)
    const endBeforeStart = await createCycle(token, {
      startDate: '2026-12-10',
      endDate: '2026-12-09',
    })
    expect(endBeforeStart.status).toBe(400)
    expect(await errorMessage(endBeforeStart)).toBe(END_BEFORE_START_ERROR)
    const badPatch = await patchCycle(
      token,
      (await getPeriod(token)).cycles[0]?.id ?? '',
      { endDate: '2026-08-31' },
    )
    expect(badPatch.status).toBe(400)
    expect(await errorMessage(badPatch)).toBe(END_BEFORE_START_ERROR)
  })

  it('同时发 5 个同一天开始的，只多 1 条', async () => {
    const token = await createSession('u1')
    const responses = await Promise.all(
      Array.from({ length: 5 }, () =>
        createCycle(token, {
          startDate: '2026-12-01',
          endDate: null,
        }),
      ),
    )
    expect(responses.map((res) => res.status).sort()).toEqual([
      201, 409, 409, 409, 409,
    ])
    const rows = await queryAll<{ count: number }>(
      `SELECT COUNT(*) AS count FROM period_cycles
        WHERE owner_user_id = 'u1' AND deleted_at IS NULL AND start_date = '2026-12-01'`,
    )
    expect(Number(rows[0]?.count)).toBe(1)
  })

  it('删掉中间一次、在那里新加一次，再撤销旧的会 409 且什么都没写；删周期不动每日记录', async () => {
    const token = await createSession('u1')
    const aId = crypto.randomUUID()
    const bId = crypto.randomUUID()
    const cId = crypto.randomUUID()
    expect(
      (
        await createCycle(token, {
          id: aId,
          startDate: '2026-10-01',
          endDate: '2026-10-05',
        })
      ).status,
    ).toBe(201)
    expect(
      (
        await createCycle(token, {
          id: bId,
          startDate: '2026-11-01',
          endDate: '2026-11-05',
        })
      ).status,
    ).toBe(201)
    expect(
      (
        await createCycle(token, {
          id: cId,
          startDate: '2026-12-01',
          endDate: '2026-12-02',
        })
      ).status,
    ).toBe(201)
    expect(
      (
        await patchLog(token, '2026-11-02', { flow: 'medium' })
      ).status,
    ).toBe(200)
    expect(
      (await request('DELETE', `/api/period/cycles/${bId}`, token)).status,
    ).toBe(200)
    const newId = crypto.randomUUID()
    expect(
      (
        await createCycle(token, {
          id: newId,
          startDate: '2026-11-01',
          endDate: '2026-11-05',
        })
      ).status,
    ).toBe(201)

    const deletedBefore = await queryAll<Record<string, unknown>>(
      `SELECT * FROM period_cycles WHERE id = ?`,
      [bId],
    )
    const restore = await request(
      'POST',
      `/api/period/cycles/${bId}/restore`,
      token,
    )
    expect(restore.status).toBe(409)
    expect(await errorMessage(restore)).toBe(OVERLAP_ERROR)
    const deletedAfter = await queryAll<Record<string, unknown>>(
      `SELECT * FROM period_cycles WHERE id = ?`,
      [bId],
    )
    expect(deletedAfter).toEqual(deletedBefore)
    expect(deletedAfter[0]?.deleted_at).not.toBeNull()

    expect(
      (await request('DELETE', `/api/period/cycles/${aId}`, token)).status,
    ).toBe(200)
    const logRow = await queryAll<{ flow: string | null }>(
      `SELECT flow FROM daily_logs
        WHERE owner_user_id = 'u1' AND date = '2026-11-02'`,
    )
    expect(logRow).toEqual([{ flow: 'medium' }])
  })
})

describe('today 固定时钟', () => {
  it('东 14 区已经是明天那一段：可以记今天，不能记明天；today 不对也拒绝', async () => {
    const token = await createSession('u1')
    expect(
      (
        await createCycle(token, {
          startDate: '2026-12-16',
          endDate: null,
          today: '2026-12-16',
        })
      ).status,
    ).toBe(201)
    expect(
      (
        await patchLog(token, '2026-12-16', { flow: 'light' }, '2026-12-16')
      ).status,
    ).toBe(200)

    const badToday = await createCycle(token, {
      startDate: '2026-12-16',
      today: '2026-12-17',
    })
    expect(badToday.status).toBe(400)
    expect(await errorMessage(badToday)).toBe(TODAY_ERROR)
    const futureCycle = await createCycle(token, {
      startDate: '2026-12-17',
      today: '2026-12-16',
    })
    expect(futureCycle.status).toBe(400)
    expect(await errorMessage(futureCycle)).toBe(FUTURE_ERROR)
    const futureLog = await patchLog(
      token,
      '2026-12-17',
      { flow: 'light' },
      '2026-12-16',
    )
    expect(futureLog.status).toBe(400)
    expect(await errorMessage(futureLog)).toBe(FUTURE_ERROR)
    const futureEnd = await createCycle(token, {
      startDate: '2026-12-01',
      endDate: '2026-12-17',
      today: '2026-12-16',
    })
    expect(futureEnd.status).toBe(400)
    expect(await errorMessage(futureEnd)).toBe(FUTURE_ERROR)
  })

  it('跨年那晚：北京已到 2027-01-01，记到 1 月 1 日可以，1 月 2 日不行', async () => {
    setClock(() => Date.UTC(2026, 11, 31, 16, 30, 0))
    const token = await createSession('u1')
    const today = '2027-01-01'
    expect(
      (
        await createCycle(token, {
          startDate: '2026-12-31',
          endDate: '2027-01-01',
          today,
        })
      ).status,
    ).toBe(201)
    expect((await patchLog(token, today, { flow: 'none' }, today)).status)
      .toBe(200)
    const future = await createCycle(token, {
      startDate: '2027-01-02',
      today,
    })
    expect(future.status).toBe(400)
    expect(await errorMessage(future)).toBe(FUTURE_ERROR)
    const badToday = await patchLog(
      token,
      today,
      { flow: 'light' },
      '2026-12-30',
    )
    expect(badToday.status).toBe(400)
    expect(await errorMessage(badToday)).toBe(TODAY_ERROR)
  })
})

describe('每日记录', () => {
  it('一样一样地改、清回没记；「无」和没记分得开；返回最新全部', async () => {
    const token = await createSession('u1')
    const first = await patchLog(token, '2026-12-10', { flow: 'light' })
    expect(first.status).toBe(200)
    expect(await json(first)).toEqual({
      log: {
        date: '2026-12-10',
        flow: 'light',
        mood: null,
        symptoms: [],
        discharge: null,
        intimacy: null,
        protection: [],
        note: null,
      },
    })
    const second = await patchLog(token, '2026-12-10', { mood: 'happy' })
    expect(second.status).toBe(200)
    expect(await json(second)).toEqual({
      log: {
        date: '2026-12-10',
        flow: 'light',
        mood: 'happy',
        symptoms: [],
        discharge: null,
        intimacy: null,
        protection: [],
        note: null,
      },
    })
    expect(
      (
        await patchLog(token, '2026-12-10', {
          discharge: 'milky',
          symptoms: ['headache', 'cramps'],
          note: '  备注第一行\n第二行  ',
          intimacy: 'had',
          protection: ['other', 'condom'],
        })
      ).status,
    ).toBe(200)
    const full = await patchLog(token, '2026-12-10', { flow: 'none' })
    expect(full.status).toBe(200)
    expect(await json(full)).toEqual({
      log: {
        date: '2026-12-10',
        flow: 'none',
        mood: 'happy',
        symptoms: ['cramps', 'headache'],
        discharge: 'milky',
        intimacy: 'had',
        protection: ['condom', 'other'],
        note: '备注第一行\n第二行',
      },
    })

    const clearFlow = await patchLog(token, '2026-12-10', { flow: null })
    expect(
      (await json<{ log: { flow: string | null } }>(clearFlow)).log.flow,
    ).toBeNull()
    const clearAllButFlow = await patchLog(token, '2026-12-10', {
      mood: null,
      symptoms: [],
      discharge: null,
      intimacy: null,
      protection: [],
      note: null,
    })
    expect(
      await json<{ log: Record<string, unknown> }>(clearAllButFlow),
    ).toEqual({
      log: {
        date: '2026-12-10',
        flow: null,
        mood: null,
        symptoms: [],
        discharge: null,
        intimacy: null,
        protection: [],
        note: null,
      },
    })
    const row = await queryAll<{ count: number }>(
      `SELECT COUNT(*) AS count FROM daily_logs
        WHERE owner_user_id = 'u1' AND date = '2026-12-10'`,
    )
    expect(Number(row[0]?.count)).toBe(0)
  })

  it('同时改流量和心情 10 次，两样都在；清空一样不受影响', async () => {
    const token = await createSession('u1')
    const date = '2026-12-11'
    for (let round = 0; round < 10; round += 1) {
      await execSql(
        `DELETE FROM daily_logs WHERE owner_user_id = 'u1' AND date = ?`,
        [date],
      )
      const [a, b] = await Promise.all([
        patchLog(token, date, { flow: 'medium' }),
        patchLog(token, date, { mood: 'calm' }),
      ])
      expect(a.status, `第 ${round + 1} 轮流量`).toBe(200)
      expect(b.status, `第 ${round + 1} 轮心情`).toBe(200)
      const logs = await request(
        'GET',
        `/api/period/logs?from=${date}&to=${date}`,
        token,
      )
      const body = await json<{
        logs: Array<{ flow: string | null; mood: string | null }>
      }>(logs)
      expect(body.logs).toHaveLength(1)
      expect(body.logs[0]).toMatchObject({
        date,
        flow: 'medium',
        mood: 'calm',
      })
      expect(body.logs[0]?.flow, `第 ${round + 1} 轮`).toBe('medium')
      expect(body.logs[0]?.mood, `第 ${round + 1} 轮`).toBe('calm')
      const [cleared] = await Promise.all([
        patchLog(token, date, { flow: null }),
      ])
      expect(cleared.status).toBe(200)
      const after = await json<{
        log: { flow: string | null; mood: string | null }
      }>(cleared)
      expect(after.log).toMatchObject({ flow: null, mood: 'calm' })
      await patchLog(token, date, { mood: null })
    }
  })

  it('房事从「有」改掉后保护措施清空；不是「有」却带保护措施 400；none 只能单独', async () => {
    const token = await createSession('u1')
    const date = '2026-12-12'
    expect(
      (
        await patchLog(token, date, {
          intimacy: 'had',
          protection: ['condom', 'pill'],
        })
      ).status,
    ).toBe(200)
    let res = await patchLog(token, date, { flow: 'light' })
    expect(res.status).toBe(200)
    expect(
      (await json<{ log: { protection: string[] } }>(res)).log.protection,
    ).toEqual(['condom', 'pill'])
    res = await patchLog(token, date, { intimacy: 'none' })
    expect(res.status).toBe(200)
    expect(
      (await json<{ log: { intimacy: string | null; protection: string[] } }>(
        res,
      )).log,
    ).toMatchObject({ intimacy: 'none', protection: [] })

    const comboSame = await patchLog(token, date, {
      intimacy: 'had',
      protection: ['none', 'condom'],
    })
    expect(comboSame.status).toBe(400)
    const withNone = await patchLog(token, date, {
      intimacy: 'had',
      protection: ['none'],
    })
    expect(withNone.status).toBe(200)
    expect(
      (await json<{ log: { protection: string[] } }>(withNone)).log.protection,
    ).toEqual(['none'])
    const notHad = await patchLog(token, date, {
      intimacy: 'none',
      protection: ['condom'],
    })
    expect(notHad.status).toBe(400)
    const unchanged = await json<{ log: { intimacy: string | null; protection: string[] } }>(
      await patchLog(token, date, { flow: 'medium' }),
    )
    expect(unchanged.log).toMatchObject({
      intimacy: 'had',
      protection: ['none'],
    })

    await patchLog(token, date, { intimacy: null })
    const clearLog = await json<{
      log: { intimacy: string | null; protection: string[] }
    }>(await patchLog(token, date, { flow: 'medium' }))
    expect(clearLog.log).toMatchObject({ intimacy: null, protection: [] })

    const protectionWithoutIntimacy = await patchLog(
      token,
      '2026-12-13',
      { protection: ['condom'] },
    )
    expect(protectionWithoutIntimacy.status).toBe(400)
  })

  it('备注 200 个字/200 个表情能过，201 不行；换行能存；全清后行没了', async () => {
    const token = await createSession('u1')
    const date = '2026-12-14'
    let res = await patchLog(token, date, { note: '字'.repeat(200) })
    expect(res.status).toBe(200)
    expect(
      (await json<{ log: { note: string | null } }>(res)).log.note,
    ).toBe('字'.repeat(200))
    res = await patchLog(token, date, { note: '😀'.repeat(200) })
    expect(res.status).toBe(200)
    expect(
      (await json<{ log: { note: string | null } }>(res)).log.note,
    ).toBe('😀'.repeat(200))
    const tooLong = await patchLog(token, date, { note: '字'.repeat(201) })
    expect(tooLong.status).toBe(400)
    const tooManyEmoji = await patchLog(token, date, {
      note: '😀'.repeat(201),
    })
    expect(tooManyEmoji.status).toBe(400)
    res = await patchLog(token, date, { note: '第一行\n第二行' })
    expect(res.status).toBe(200)
    expect(
      (await json<{ log: { note: string | null } }>(res)).log.note,
    ).toBe('第一行\n第二行')
    res = await patchLog(token, date, { note: '   ' })
    expect(res.status).toBe(200)
    expect((await json<{ log: { note: string | null } }>(res)).log.note)
      .toBeNull()
    const gone = await queryAll<{ count: number }>(
      `SELECT COUNT(*) AS count FROM daily_logs
        WHERE owner_user_id = 'u1' AND date = ?`,
      [date],
    )
    expect(Number(gone[0]?.count)).toBe(0)
  })

  it('查询头尾都算、最多 400 天；没记的是空、数组是空数组', async () => {
    const token = await createSession('u1')
    await patchLog(token, '2026-12-01', { flow: 'heavy' })
    await patchLog(token, '2026-12-15', { mood: 'angry' })
    const got = await request(
      'GET',
      `/api/period/logs?from=2026-12-01&to=2026-12-15`,
      token,
    )
    expect(got.status).toBe(200)
    expect(await json(got)).toEqual({
      logs: [
        {
          date: '2026-12-01',
          flow: 'heavy',
          mood: null,
          symptoms: [],
          discharge: null,
          intimacy: null,
          protection: [],
          note: null,
        },
        {
          date: '2026-12-15',
          flow: null,
          mood: 'angry',
          symptoms: [],
          discharge: null,
          intimacy: null,
          protection: [],
          note: null,
        },
      ],
    })
    const maxFrom = addDays(TODAY, -399)
    const ok400 = await request(
      'GET',
      `/api/period/logs?from=${maxFrom}&to=${TODAY}`,
      token,
    )
    expect(ok400.status).toBe(200)
    const tooMany = await request(
      'GET',
      `/api/period/logs?from=${addDays(TODAY, -400)}&to=${TODAY}`,
      token,
    )
    expect(tooMany.status).toBe(400)
    const badFormat = await request(
      'GET',
      '/api/period/logs?from=2026-02-30&to=2026-03-01',
      token,
    )
    expect(badFormat.status).toBe(400)
  })

  it('多余字段、只带 today 是 400；未知症状 400', async () => {
    const token = await createSession('u1')
    expect(
      (
        await request('PATCH', `/api/period/logs/${TODAY}`, token, {
          today: TODAY,
          flow: 'none',
          extra: true,
        })
      ).status,
    ).toBe(400)
    expect(
      (
        await request('PATCH', `/api/period/logs/${TODAY}`, token, {
          today: TODAY,
        })
      ).status,
    ).toBe(400)
    expect(
      (await patchLog(token, TODAY, { symptoms: ['not-a-symptom'] })).status,
    ).toBe(400)
    expect(
      (await patchLog(token, TODAY, { symptoms: ['cramps', 'cramps'] })).status,
    ).toBe(400)
  })
})

describe('自定义症状', () => {
  it('同名返回已有的；和内置「头痛」同名被拒；8 个表情能过 9 个不行；满 30 个', async () => {
    const token = await createSession('u1')
    const id = crypto.randomUUID()
    const first = await createSymptom(token, '头晕', id)
    expect(first.status).toBe(201)
    const same = await createSymptom(token, ' 头晕 ')
    expect(same.status).toBe(200)
    expect(await json(same)).toEqual(await json(first))

    const builtinClash = await createSymptom(token, ' 头痛 ')
    expect(builtinClash.status).toBe(400)
    expect(await errorMessage(builtinClash)).toBe('已经有「头痛」了')

    expect((await createSymptom(token, '😀'.repeat(8))).status).toBe(201)
    expect((await createSymptom(token, '😀'.repeat(9))).status).toBe(400)
    expect((await createSymptom(token, '第一行\n第二行')).status).toBe(400)
    expect((await createSymptom(token, '   ')).status).toBe(400)

    for (let index = 0; index < 28; index += 1) {
      const res = await createSymptom(token, `症状${index}`)
      expect(res.status, `第 ${index + 1} 个`).toBe(201)
    }
    const count = await queryAll<{ count: number }>(
      `SELECT COUNT(*) AS count FROM custom_symptoms
        WHERE user_id = 'u1' AND deleted_at IS NULL`,
    )
    expect(Number(count[0]?.count)).toBe(30)
    const over = await createSymptom(token, '第三十一个')
    expect(over.status).toBe(400)
    expect(await errorMessage(over)).toBe(SYMPTOM_LIMIT_ERROR)
  })

  it('删掉后旧记录还能改别的症状并留着它，别的日子加不上；删后重建同名再撤销旧的 409', async () => {
    const token = await createSession('u1')
    const symptomId = crypto.randomUUID()
    expect((await createSymptom(token, '头晕', symptomId)).status).toBe(201)
    const day1 = '2026-12-05'
    const day2 = '2026-12-06'
    expect(
      (
        await patchLog(token, day1, {
          symptoms: ['cramps', `custom:${symptomId}`],
        })
      ).status,
    ).toBe(200)
    expect(
      (
        await request('DELETE', `/api/period/symptoms/${symptomId}`, token)
      ).status,
    ).toBe(200)
    expect((await getPeriod(token)).symptoms).toEqual([
      { id: symptomId, name: '头晕', deleted: true },
    ])

    const edited = await patchLog(token, day1, {
      symptoms: ['headache', `custom:${symptomId}`],
    })
    expect(edited.status).toBe(200)
    expect(
      (await json<{ log: { symptoms: string[] } }>(edited)).log.symptoms,
    ).toEqual(['headache', `custom:${symptomId}`])
    const otherDay = await patchLog(token, day2, {
      symptoms: [`custom:${symptomId}`],
    })
    expect(otherDay.status).toBe(400)
    const day2Row = await queryAll<{ count: number }>(
      `SELECT COUNT(*) AS count FROM daily_logs
        WHERE owner_user_id = 'u1' AND date = ?`,
      [day2],
    )
    expect(Number(day2Row[0]?.count)).toBe(0)

    const removeDeleted = await patchLog(token, day1, {
      symptoms: ['headache'],
    })
    expect(removeDeleted.status).toBe(200)
    const addBack = await patchLog(token, day1, {
      symptoms: [`custom:${symptomId}`],
    })
    expect(addBack.status).toBe(400)

    const replacementId = crypto.randomUUID()
    expect((await createSymptom(token, '头晕', replacementId)).status).toBe(
      201,
    )
    const restoreOld = await request(
      'POST',
      `/api/period/symptoms/${symptomId}/restore`,
      token,
    )
    expect(restoreOld.status).toBe(409)
    expect(await errorMessage(restoreOld)).toBe('已经有「头晕」了')
    const oldRow = await queryAll<{ deleted_at: string | null }>(
      `SELECT deleted_at FROM custom_symptoms WHERE id = ?`,
      [symptomId],
    )
    expect(oldRow[0]?.deleted_at).not.toBeNull()
  })
})

describe('设置 period_items 与日历 showPeriodDots', () => {
  it('旧库里的 pain、moods 能读，缺的新键用默认；坏值逐项退回默认', async () => {
    const token = await createSession('u1')
    await execSql(
      `INSERT INTO user_prefs (user_id, period_items) VALUES ('u1', ?)`,
      [
        JSON.stringify({
          flow: false,
          pain: false,
          symptoms: false,
          moods: false,
          discharge: false,
          intimacy: true,
          note: false,
        }),
      ],
    )
    const got = await request('GET', '/api/prefs', token)
    expect(got.status).toBe(200)
    const body = await json<{
      period_items: typeof DEFAULT_PERIOD_ITEMS
      calendar: { customTimes: string[]; customDates: unknown[]; showPeriodDots: boolean }
    }>(got)
    expect(body.period_items).toEqual({
      flow: false,
      mood: true,
      symptoms: false,
      discharge: false,
      intimacy: true,
      note: false,
      flowHandle: 'bud',
      enabled: true,
      usualCycleDays: null,
      usualPeriodDays: null,
    })
    expect(body.calendar.showPeriodDots).toBe(true)
    expect('pain' in body.period_items).toBe(false)
    expect('moods' in body.period_items).toBe(false)

    await execSql(`UPDATE user_prefs SET period_items = ? WHERE user_id = 'u1'`, [
      JSON.stringify({
        ...DEFAULT_PERIOD_ITEMS,
        flowHandle: 'bad',
        enabled: 'yes',
        usualCycleDays: 61,
        usualPeriodDays: 0,
      }),
    ])
    const broken = await json<{ period_items: typeof DEFAULT_PERIOD_ITEMS }>(
      await request('GET', '/api/prefs', token),
    )
    expect(broken.period_items).toEqual(DEFAULT_PERIOD_ITEMS)
  })

  it('每个新键的边界：周期 14/15/60/61，经期 0/1/10/11，空', async () => {
    const token = await createSession('u1')
    const patch = (period_items: Record<string, unknown>) =>
      request('PATCH', '/api/prefs', token, { period_items })
    for (const [value, status] of [
      [14, 400],
      [15, 200],
      [60, 200],
      [61, 400],
      [0, 400],
      ['30', 400],
    ] as const) {
      const res = await patch({ usualCycleDays: value })
      expect(res.status, `usualCycleDays=${String(value)}`).toBe(status)
    }
    expect(
      (
        await json<{ period_items: { usualCycleDays: number | null } }>(
          await request('GET', '/api/prefs', token),
        )
      ).period_items.usualCycleDays,
    ).toBe(60)
    for (const [value, status] of [
      [0, 400],
      [1, 200],
      [10, 200],
      [11, 400],
      [1.5, 400],
    ] as const) {
      const res = await patch({ usualPeriodDays: value })
      expect(res.status, `usualPeriodDays=${String(value)}`).toBe(status)
    }
    expect(
      (
        await json<{ period_items: { usualPeriodDays: number | null } }>(
          await request('GET', '/api/prefs', token),
        )
      ).period_items.usualPeriodDays,
    ).toBe(10)

    const cleared = await patch({
      usualCycleDays: null,
      usualPeriodDays: null,
    })
    expect(cleared.status).toBe(200)
    expect(
      (
        await json<{
          period_items: {
            usualCycleDays: number | null
            usualPeriodDays: number | null
          }
        }>(cleared)
      ).period_items,
    ).toMatchObject({ usualCycleDays: null, usualPeriodDays: null })
    expect((await patch({})).status).toBe(400)
    expect((await patch({ unknown: true })).status).toBe(400)
    expect((await patch({ flowHandle: 'water' })).status).toBe(400)
    expect((await patch({ enabled: 'yes' })).status).toBe(400)
  })

  it('只改一样别的不变；同时改两样都在；customTimes 和 showPeriodDots 互不影响', async () => {
    const token = await createSession('u1')
    const first = await request('PATCH', '/api/prefs', token, {
      period_items: { flow: false, intimacy: true, flowHandle: 'cloud' },
    })
    expect(first.status).toBe(200)
    const firstBody = await json<{ period_items: typeof DEFAULT_PERIOD_ITEMS }>(
      first,
    )
    expect(firstBody.period_items).toEqual({
      ...DEFAULT_PERIOD_ITEMS,
      flow: false,
      intimacy: true,
      flowHandle: 'cloud',
    })
    const second = await request('PATCH', '/api/prefs', token, {
      period_items: { note: false, enabled: false, usualCycleDays: 30 },
    })
    expect(second.status).toBe(200)
    expect(
      (
        await json<{ period_items: typeof DEFAULT_PERIOD_ITEMS }>(second)
      ).period_items,
    ).toEqual({
      ...DEFAULT_PERIOD_ITEMS,
      flow: false,
      intimacy: true,
      flowHandle: 'cloud',
      note: false,
      enabled: false,
      usualCycleDays: 30,
    })

    for (let round = 0; round < 10; round += 1) {
      await execSql(
        `UPDATE user_prefs SET period_items = NULL WHERE user_id = 'u1'`,
      )
      const [a, b] = await Promise.all([
        request('PATCH', '/api/prefs', token, {
          period_items: { flow: false },
        }),
        request('PATCH', '/api/prefs', token, {
          period_items: { flowHandle: 'cloud' },
        }),
      ])
      expect(a.status, `第 ${round + 1} 轮`).toBe(200)
      expect(b.status, `第 ${round + 1} 轮`).toBe(200)
      const got = await json<{ period_items: typeof DEFAULT_PERIOD_ITEMS }>(
        await request('GET', '/api/prefs', token),
      )
      expect(got.period_items.flow, `第 ${round + 1} 轮流量开关`).toBe(false)
      expect(got.period_items.flowHandle, `第 ${round + 1} 轮把手`).toBe(
        'cloud',
      )
    }

    await request('PATCH', '/api/prefs', token, {
      calendar: { customTimes: ['08:25'] },
    })
    const dots = await request('PATCH', '/api/prefs', token, {
      calendar: { showPeriodDots: false },
    })
    expect(dots.status).toBe(200)
    expect(
      (
        await json<{ calendar: Record<string, unknown> }>(dots)
      ).calendar,
    ).toEqual({
      customTimes: ['08:25'],
      customDates: [],
      showPeriodDots: false,
    })
    const times = await request('PATCH', '/api/prefs', token, {
      calendar: { customTimes: ['09:30'] },
    })
    expect(times.status).toBe(200)
    expect(
      (
        await json<{ calendar: Record<string, unknown> }>(times)
      ).calendar,
    ).toEqual({
      customTimes: ['09:30'],
      customDates: [],
      showPeriodDots: false,
    })

    for (let round = 0; round < 10; round += 1) {
      await execSql(
        `UPDATE user_prefs SET calendar = NULL WHERE user_id = 'u1'`,
      )
      const [a, b] = await Promise.all([
        request('PATCH', '/api/prefs', token, {
          calendar: { customTimes: ['08:25'] },
        }),
        request('PATCH', '/api/prefs', token, {
          calendar: { showPeriodDots: false },
        }),
      ])
      expect(a.status, `第 ${round + 1} 轮日历`).toBe(200)
      expect(b.status, `第 ${round + 1} 轮日历`).toBe(200)
      const got = await json<{ calendar: typeof DEFAULT_CALENDAR }>(
        await request('GET', '/api/prefs', token),
      )
      expect(got.calendar.customTimes, `第 ${round + 1} 轮时间`).toEqual([
        '08:25',
      ])
      expect(got.calendar.showPeriodDots, `第 ${round + 1} 轮圆点`).toBe(false)
    }

    const effects = await request('PATCH', '/api/prefs', token, {
      effects: { noteFlat: true },
      theme: { v: 1, marker: 'pink', base: 'light' },
    })
    expect(effects.status).toBe(200)
    const afterEffects = await json<{
      period_items: typeof DEFAULT_PERIOD_ITEMS
    }>(await request('GET', '/api/prefs', token))
    expect(afterEffects.period_items.flow).toBe(false)
    expect(afterEffects.period_items.flowHandle).toBe('cloud')
  })

  it('两个天数存成整数：以后逐项改别的设置都不丢，并发改两样也在', async () => {
    const token = await createSession('u1')
    const first = await request('PATCH', '/api/prefs', token, {
      period_items: { usualCycleDays: 28, usualPeriodDays: 5 },
    })
    expect(first.status).toBe(200)
    const others: Array<Record<string, unknown>> = [
      { flow: false },
      { mood: false },
      { symptoms: false },
      { discharge: false },
      { intimacy: true },
      { note: false },
      { enabled: false },
      { flowHandle: 'cloud' },
    ]
    for (const patch of others) {
      const res = await request('PATCH', '/api/prefs', token, {
        period_items: patch,
      })
      expect(res.status, JSON.stringify(patch)).toBe(200)
      const body = await json<{ period_items: typeof DEFAULT_PERIOD_ITEMS }>(res)
      expect(body.period_items.usualCycleDays, JSON.stringify(patch)).toBe(28)
      expect(body.period_items.usualPeriodDays, JSON.stringify(patch)).toBe(5)
    }
    const rows = await queryAll<{
      cycleType: string
      periodType: string
      raw: string
    }>(
      `SELECT json_type(period_items, '$.usualCycleDays') AS cycleType,
              json_type(period_items, '$.usualPeriodDays') AS periodType,
              period_items AS raw
         FROM user_prefs WHERE user_id = 'u1'`,
    )
    expect(rows[0]?.cycleType).toBe('integer')
    expect(rows[0]?.periodType).toBe('integer')
    expect(rows[0]?.raw).not.toContain('28.0')
    expect(rows[0]?.raw).not.toContain('5.0')

    for (let round = 0; round < 10; round += 1) {
      const seeded = await request('PATCH', '/api/prefs', token, {
        period_items: { usualCycleDays: 29, usualPeriodDays: 6 },
      })
      expect(seeded.status, `第 ${round + 1} 轮存天数`).toBe(200)
      const [a, b] = await Promise.all([
        request('PATCH', '/api/prefs', token, {
          period_items: { flow: true },
        }),
        request('PATCH', '/api/prefs', token, {
          period_items: { flowHandle: 'bud' },
        }),
      ])
      expect(a.status, `第 ${round + 1} 轮流量`).toBe(200)
      expect(b.status, `第 ${round + 1} 轮把手`).toBe(200)
      const got = await json<{ period_items: typeof DEFAULT_PERIOD_ITEMS }>(
        await request('GET', '/api/prefs', token),
      )
      expect(got.period_items.usualCycleDays, `第 ${round + 1} 轮周期`).toBe(29)
      expect(got.period_items.usualPeriodDays, `第 ${round + 1} 轮天数`).toBe(6)
      expect(got.period_items.flow, `第 ${round + 1} 轮流量值`).toBe(true)
      expect(got.period_items.flowHandle, `第 ${round + 1} 轮把手值`).toBe('bud')
    }
  })

  it('库里原来存成 28.0 / 5.0 的也认得，改别的按整数留下，范围照旧', async () => {
    const token = await createSession('u1')
    const rawWith = (cycle: string, period: string): string =>
      `{"flow":true,"mood":true,"symptoms":true,"discharge":true,"intimacy":false,"note":true,"flowHandle":"bud","enabled":true,"usualCycleDays":${cycle},"usualPeriodDays":${period}}`
    await execSql(
      `INSERT INTO user_prefs (user_id, period_items) VALUES ('u1', ?)`,
      [rawWith('28.0', '5.0')],
    )
    const before = await json<{ period_items: typeof DEFAULT_PERIOD_ITEMS }>(
      await request('GET', '/api/prefs', token),
    )
    expect(before.period_items.usualCycleDays).toBe(28)
    expect(before.period_items.usualPeriodDays).toBe(5)

    const patched = await request('PATCH', '/api/prefs', token, {
      period_items: { note: false },
    })
    expect(patched.status).toBe(200)
    const body = await json<{ period_items: typeof DEFAULT_PERIOD_ITEMS }>(
      patched,
    )
    expect(body.period_items.usualCycleDays).toBe(28)
    expect(body.period_items.usualPeriodDays).toBe(5)
    expect(body.period_items.note).toBe(false)
    const rows = await queryAll<{
      cycleType: string
      periodType: string
      raw: string
    }>(
      `SELECT json_type(period_items, '$.usualCycleDays') AS cycleType,
              json_type(period_items, '$.usualPeriodDays') AS periodType,
              period_items AS raw
         FROM user_prefs WHERE user_id = 'u1'`,
    )
    expect(rows[0]?.cycleType).toBe('integer')
    expect(rows[0]?.periodType).toBe('integer')
    expect(rows[0]?.raw).not.toContain('28.0')
    expect(rows[0]?.raw).not.toContain('5.0')

    // 带小数的、超出范围的仍旧不认，改别的设置也不会把它们留下。
    for (const [cycle, period] of [
      ['28.5', '5.0'],
      ['14.0', '5.0'],
      ['61.0', '5.0'],
      ['28.0', '0.0'],
    ] as const) {
      await execSql(
        `UPDATE user_prefs SET period_items = ? WHERE user_id = 'u1'`,
        [rawWith(cycle, period)],
      )
      const res = await request('PATCH', '/api/prefs', token, {
        period_items: { flow: false },
      })
      expect(res.status, `${cycle} / ${period}`).toBe(200)
      const got = await json<{ period_items: typeof DEFAULT_PERIOD_ITEMS }>(
        res,
      )
      const badCycle = cycle === '28.5' || cycle === '14.0' || cycle === '61.0'
      expect(got.period_items.usualCycleDays, `${cycle} 周期`).toBe(
        badCycle ? null : 28,
      )
      expect(got.period_items.usualPeriodDays, `${period} 天数`).toBe(
        period === '0.0' ? null : 5,
      )
    }
  })

  it('日历那一组每一格都没带就保留：逐格改、并发改都不冲掉 showOffWeekCourses', async () => {
    const token = await createSession('u1')
    const base = {
      showPeriodDots: false,
      showOffWeekCourses: true,
      weekNumberMode: 'teaching',
      customTimes: ['08:25'],
      customDates: [{ n: 3, unit: 'week' }],
    } as const
    const seed = async (): Promise<void> => {
      await execSql(`DELETE FROM user_prefs WHERE user_id = 'u1'`)
      await execSql(
        `INSERT INTO user_prefs (user_id, calendar) VALUES ('u1', ?)`,
        [JSON.stringify(base)],
      )
    }
    const readRaw = async (): Promise<Record<string, unknown>> => {
      const rows = await queryAll<{ calendar: string }>(
        `SELECT calendar FROM user_prefs WHERE user_id = 'u1'`,
      )
      return JSON.parse(rows[0]?.calendar ?? '{}') as Record<string, unknown>
    }
    const cases: Array<{
      patch: Record<string, unknown>
      expected: Record<string, unknown>
    }> = [
      {
        patch: { showPeriodDots: true },
        expected: { ...base, showPeriodDots: true },
      },
      {
        patch: { customTimes: ['09:30', '07:00'] },
        expected: { ...base, customTimes: ['07:00', '09:30'] },
      },
      {
        patch: { customDates: [{ n: 2, unit: 'week' }] },
        expected: { ...base, customDates: [{ n: 2, unit: 'week' }] },
      },
    ]
    for (const item of cases) {
      await seed()
      const res = await request('PATCH', '/api/prefs', token, {
        calendar: item.patch,
      })
      expect(res.status, JSON.stringify(item.patch)).toBe(200)
      expect(await readRaw(), JSON.stringify(item.patch)).toEqual(
        item.expected,
      )
    }

    // 没带 showOffWeekCourses 时，库里是 true 或 false 都原样留着。
    for (const offWeek of [true, false]) {
      await seed()
      await execSql(
        `UPDATE user_prefs SET calendar = ? WHERE user_id = 'u1'`,
        [JSON.stringify({ ...base, showOffWeekCourses: offWeek })],
      )
      await request('PATCH', '/api/prefs', token, {
        calendar: { showPeriodDots: true },
      })
      const stored = await readRaw()
      expect(stored.showOffWeekCourses, `showOffWeekCourses=${String(offWeek)}`).toBe(
        offWeek,
      )
      expect(stored.weekNumberMode).toBe('teaching')
    }

    // 并发改两格，两格都在，别的格不被冲掉。
    for (let round = 0; round < 10; round += 1) {
      await seed()
      const [a, b] = await Promise.all([
        request('PATCH', '/api/prefs', token, {
          calendar: { customTimes: ['10:15'] },
        }),
        request('PATCH', '/api/prefs', token, {
          calendar: { customDates: [{ n: 1, unit: 'month' }] },
        }),
      ])
      expect(a.status, `第 ${round + 1} 轮时间`).toBe(200)
      expect(b.status, `第 ${round + 1} 轮日期`).toBe(200)
      const stored = await readRaw()
      expect(stored.customTimes, `第 ${round + 1} 轮时间值`).toEqual(['10:15'])
      expect(stored.customDates, `第 ${round + 1} 轮日期值`).toEqual([
        { n: 1, unit: 'month' },
      ])
      expect(stored.showOffWeekCourses, `第 ${round + 1} 轮户外课`).toBe(true)
      expect(stored.weekNumberMode, `第 ${round + 1} 轮周数`).toBe('teaching')
      expect(stored.showPeriodDots, `第 ${round + 1} 轮小花`).toBe(false)
    }
  })
})

describe('备份与清理', () => {
  it('三张表能备（含软删除）、能还原，再备一次一字不差', async () => {
    await clearKv()
    await quietPrefs('u1')
    await execSql(
      `INSERT INTO custom_symptoms (id, user_id, name, created_at, deleted_at)
       VALUES
         ('cs-active', 'u1', '头晕', '2026-12-01T00:00:00.000Z', NULL),
         ('cs-deleted', 'u1', '旧症状', '2024-01-01T00:00:00.000Z', '2024-12-01T00:00:00.000Z'),
         ('cs-other', 'u2', '别人的', '2026-12-01T00:00:00.000Z', NULL)`,
    )
    await execSql(
      `INSERT INTO period_cycles (
         id, owner_user_id, start_date, end_date, updated_by,
         created_at, updated_at, deleted_at
       ) VALUES
         ('pc-active', 'u1', '2026-12-01', '2026-12-05', 'u1',
          '2026-12-01T00:00:00.000Z', '2026-12-05T00:00:00.000Z', NULL),
         ('pc-deleted', 'u1', '2026-10-01', '2026-10-03', 'u1',
          '2026-10-01T00:00:00.000Z', '2026-10-03T00:00:00.000Z', '2026-10-04T00:00:00.000Z')`,
    )
    await execSql(
      `INSERT INTO daily_logs (
         id, owner_user_id, date, flow, mood, symptoms, discharge,
         intimacy, protection, note, updated_by, created_at, updated_at
       ) VALUES (
         'dl-1', 'u1', '2026-12-02', 'medium', 'happy',
         '["cramps","custom:cs-active"]', 'milky', 'had',
         '["condom","other"]', '第一行\n第二行 😀', 'u1',
         '2026-12-02T00:00:00.000Z', '2026-12-02T01:00:00.000Z'
       )`,
    )

    await runScheduled(beijing('2026-12-15', '03:05'))
    const first = await readBackupJson('2026-12-15')
    expect(first.schemaVersion).toBe(1)
    const u1First = first.users.find((user) => user.userId === 'u1')
    expect(u1First?.tables.custom_symptoms).toHaveLength(2)
    expect(u1First?.tables.custom_symptoms?.map((row) => row.id).sort()).toEqual(
      ['cs-active', 'cs-deleted'],
    )
    expect(u1First?.tables.period_cycles?.map((row) => row.id).sort()).toEqual(
      ['pc-active', 'pc-deleted'],
    )
    expect(u1First?.tables.daily_logs).toEqual([
      {
        id: 'dl-1',
        owner_user_id: 'u1',
        date: '2026-12-02',
        flow: 'medium',
        mood: 'happy',
        symptoms: '["cramps","custom:cs-active"]',
        discharge: 'milky',
        intimacy: 'had',
        protection: '["condom","other"]',
        note: '第一行\n第二行 😀',
        updated_by: 'u1',
        created_at: '2026-12-02T00:00:00.000Z',
        updated_at: '2026-12-02T01:00:00.000Z',
      },
    ])

    await prepareDatabase()
    await restoreBackup(first)
    await runScheduled(beijing('2026-12-16', '03:05'))
    const second = await readBackupJson('2026-12-16')
    expect(JSON.stringify(second.users)).toBe(JSON.stringify(first.users))
    expect(second.users.map((user) => user.userId)).toEqual(['u1', 'u2'])
  })

  it('清理：29 天的周期留、31 天的清，每日记录不动；删掉两年的自定义症状还在', async () => {
    await clearKv()
    await quietPrefs('u1')
    await insertUser('u-clean', 'clean_user')
    await quietPrefs('u-clean')
    const base = beijing('2026-12-15', '03:10')
    const day = 24 * 60 * 60 * 1000
    const deleted29 = new Date(base - 29 * day).toISOString()
    const deleted31 = new Date(base - 31 * day).toISOString()
    await execSql(
      `INSERT INTO period_cycles (
         id, owner_user_id, start_date, end_date, updated_at, deleted_at
       ) VALUES
         ('pc-keep', 'u-clean', '2026-11-01', '2026-11-03',
          '2026-11-04T00:00:00.000Z', ?),
         ('pc-purge', 'u-clean', '2026-10-01', '2026-10-03',
          '2026-10-04T00:00:00.000Z', ?),
         ('pc-active', 'u-clean', '2026-12-01', '2026-12-02',
          '2026-12-02T00:00:00.000Z', NULL)`,
      [deleted29, deleted31],
    )
    await execSql(
      `INSERT INTO custom_symptoms (id, user_id, name, created_at, deleted_at)
       VALUES
         ('cs-old-deleted', 'u-clean', '很久以前', '2024-01-01T00:00:00.000Z',
          '2024-12-01T00:00:00.000Z'),
         ('cs-active', 'u-clean', '头晕', '2026-12-01T00:00:00.000Z', NULL)`,
    )
    await execSql(
      `INSERT INTO daily_logs (
         id, owner_user_id, date, flow, updated_at
       ) VALUES ('dl-clean', 'u-clean', '2026-10-01', 'light',
                 '2026-10-01T00:00:00.000Z')`,
    )

    await runScheduled(beijing('2026-12-15', '03:05'))
    await runScheduled(beijing('2026-12-15', '03:10'))
    expect((await readBackupState()).cleanupDate).toBe('2026-12-15')
    const cycles = await queryAll<{ id: string }>(
      `SELECT id FROM period_cycles WHERE owner_user_id = 'u-clean' ORDER BY id`,
    )
    expect(cycles.map((row) => row.id)).toEqual(['pc-active', 'pc-keep'])
    const logs = await queryAll<{ id: string }>(
      `SELECT id FROM daily_logs WHERE owner_user_id = 'u-clean'`,
    )
    expect(logs).toEqual([{ id: 'dl-clean' }])
    const symptoms = await queryAll<{ id: string }>(
      `SELECT id FROM custom_symptoms WHERE user_id = 'u-clean' ORDER BY id`,
    )
    expect(symptoms.map((row) => row.id)).toEqual(['cs-active', 'cs-old-deleted'])
  })
})

describe('日志与性能', () => {
  it('服务器日志里不出现日期、流量、心情、症状、备注', async () => {
    await clearKv()
    const token = await createSession('u1')
    const captured: string[] = []
    const methods = ['log', 'info', 'warn', 'error', 'debug'] as const
    const spies = methods.map((method) =>
      vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
        captured.push(args.map((arg) => String(arg)).join(' '))
      }),
    )
    try {
      await createCycle(token, {
        startDate: '2026-12-01',
        endDate: '2026-12-05',
      })
      await patchLog(token, '2026-12-02', {
        flow: 'heavy',
        mood: 'anxious',
        symptoms: ['cramps', 'headache'],
        note: '秘密备注内容',
      })
      await createSymptom(token, '秘密症状')
      await request(
        'GET',
        '/api/period/logs?from=2026-12-01&to=2026-12-05',
        token,
      )
      await patchLog(token, '2026-12-03', { flow: 'light' })
      await patchLog(token, '2026-12-04', { mood: 'happy' })
      const text = captured.join('\n')
      for (const secret of [
        '2026-12-02',
        'heavy',
        'anxious',
        'cramps',
        '秘密备注内容',
        '秘密症状',
      ]) {
        expect(text).not.toContain(secret)
      }
    } finally {
      for (const spy of spies) spy.mockRestore()
    }
  })

  it('量一次：20 年约 260 条周期 + 400 天每日记录，两个 GET 的用时、字节数、查询数', async () => {
    const token = await createSession('u1')
    const db = createDb(env)
    const insertMany = async (
      sqlText: string,
      rows: unknown[][],
    ): Promise<void> => {
      for (let offset = 0; offset < rows.length; offset += 100) {
        const chunk = rows.slice(offset, offset + 100)
        await batchRaw(
          db,
          chunk.map((params) => ({ sql: sqlText, params })),
        )
      }
    }
    const cycleRows: unknown[][] = []
    for (let index = 0; index < 260; index += 1) {
      const start = addDays('2006-01-01', index * 28)
      cycleRows.push([
        `perf-cycle-${index}`,
        'u1',
        start,
        addDays(start, 4),
        'u1',
        '2026-12-01T00:00:00.000Z',
        '2026-12-01T00:00:00.000Z',
      ])
    }
    await insertMany(
      `INSERT INTO period_cycles (
         id, owner_user_id, start_date, end_date, updated_by,
         created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      cycleRows,
    )
    const logRows: unknown[][] = []
    for (let index = 0; index < 400; index += 1) {
      const date = addDays(TODAY, index - 399)
      logRows.push([
        `perf-log-${index}`,
        'u1',
        date,
        'medium',
        'happy',
        '["cramps","headache"]',
        'milky',
        'had',
        '["condom"]',
        '今天记了一条每日记录',
        'u1',
        '2026-12-01T00:00:00.000Z',
        '2026-12-01T00:00:00.000Z',
      ])
    }
    await insertMany(
      `INSERT INTO daily_logs (
         id, owner_user_id, date, flow, mood, symptoms, discharge,
         intimacy, protection, note, updated_by, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      logRows,
    )

    const encoder = new TextEncoder()
    const measure = async (
      path: string,
    ): Promise<{
      elapsedMs: number
      bytes: number
      prepare: number
      bind: number
      exec: number
      batch: number
      status: number
      body: unknown
    }> => {
      const counter: DbOperationCounter = {
        prepare: 0,
        bind: 0,
        exec: 0,
        batch: 0,
      }
      const started = performance.now()
      const res = await request('GET', path, token, undefined, {
        DB: createCountingDb(counter),
      })
      const text = await res.text()
      const elapsedMs = performance.now() - started
      return {
        elapsedMs,
        bytes: encoder.encode(text).length,
        prepare: counter.prepare,
        bind: counter.bind,
        exec: counter.exec,
        batch: counter.batch,
        status: res.status,
        body: JSON.parse(text) as unknown,
      }
    }

    const period = await measure('/api/period')
    expect(period.status).toBe(200)
    expect(
      (period.body as { cycles: unknown[] }).cycles,
    ).toHaveLength(260)

    const from = addDays(TODAY, -399)
    const logs = await measure(
      `/api/period/logs?from=${from}&to=${TODAY}`,
    )
    expect(logs.status).toBe(200)
    expect((logs.body as { logs: unknown[] }).logs).toHaveLength(400)

    console.log(
      `period perf: GET /api/period ms=${period.elapsedMs.toFixed(1)} bytes=${period.bytes} prepare=${period.prepare} bind=${period.bind} exec=${period.exec} batch=${period.batch}`,
    )
    console.log(
      `period perf: GET /api/period/logs ms=${logs.elapsedMs.toFixed(1)} bytes=${logs.bytes} prepare=${logs.prepare} bind=${logs.bind} exec=${logs.exec} batch=${logs.batch}`,
    )
    expect(period.batch).toBe(0)
    expect(logs.batch).toBe(0)
    expect(period.exec).toBeLessThanOrEqual(4)
    expect(logs.exec).toBeLessThanOrEqual(3)
  })
})
