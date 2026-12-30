import { env } from 'cloudflare:test'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import app from './index.ts'
import {
  generateSessionToken,
  hashSessionToken,
  sessionCookieName,
} from './auth/session.ts'
import { resetClock, setClock } from './platform/clock.ts'
import { newUuidV7 } from './platform/id.ts'
import {
  createCountingDb,
  execSql,
  insertUser,
  prepareDatabase,
  queryAll,
  runRawQueries,
  testMigrations,
} from './platform/test-utils.ts'
import { computeStreak } from '../shared/logic/streak.ts'
import type { HabitDto } from '../shared/schemas/index.ts'

const PEPPER = 'p'.repeat(43)
const BASE = 'https://example.com'
const NOW = Date.UTC(2026, 11, 15, 11, 30, 0)
const TODAY = '2026-12-15'

function testEnv(overrides: Record<string, unknown> = {}): Env {
  return {
    ...(env as unknown as Record<string, unknown>),
    SESSION_PEPPER: PEPPER,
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
): Promise<Response> {
  const headers: Record<string, string> = {}
  if (token) headers.cookie = cookie(token)
  if (
    method !== 'GET' &&
    method !== 'HEAD' &&
    method !== 'OPTIONS'
  ) {
    headers.origin = BASE
  }
  const init: RequestInit = { method, headers }
  if (body !== undefined) {
    headers['content-type'] = 'application/json'
    init.body = JSON.stringify(body)
  }
  return app.request(`${BASE}${path}`, init, testEnv())
}

async function json<T = Record<string, unknown>>(res: Response): Promise<T> {
  return (await res.json()) as T
}

async function createHabit(
  token: string,
  name: string,
  id: string = crypto.randomUUID(),
): Promise<{ res: Response; habit: HabitDto | null }> {
  const res = await request('POST', '/api/habits', token, { id, name })
  if (res.status !== 200 && res.status !== 201) {
    return { res, habit: null }
  }
  const body = await json<{ habit: HabitDto }>(res)
  return { res, habit: body.habit }
}

async function listHabits(token: string): Promise<HabitDto[]> {
  const res = await request('GET', '/api/habits', token)
  expect(res.status).toBe(200)
  return (await json<{ habits: HabitDto[] }>(res)).habits
}

function checkin(
  token: string,
  habitId: string,
  date: string,
  done: boolean,
  today: string = TODAY,
): Promise<Response> {
  return request(
    'PUT',
    `/api/habits/${habitId}/checkins/${date}`,
    token,
    { done, today },
  )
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

async function runQueries(queries: string[]): Promise<void> {
  await runRawQueries(queries)
}

beforeEach(async () => {
  await prepareDatabase()
  setClock(() => NOW)
  await insertUser('u1', 'xiaoman')
  await insertUser('u2', 'alice')
})

afterEach(() => {
  resetClock()
})

describe('迁移与表结构', () => {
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
  ]

  async function snapshotTable(table: string): Promise<{
    columns: unknown[]
    rows: unknown[]
  }> {
    const columns = await queryAll(`PRAGMA table_info("${table}")`)
    const rows = await queryAll(`SELECT * FROM "${table}" ORDER BY 1`)
    return { columns, rows }
  }

  it('有数据的旧库跑 0003：旧表一行不少一列不变，新约束和级联都管用', async () => {
    await dropAllTables()
    try {
      await runQueries(migrationQueries('0000_init'))
      await runQueries(migrationQueries('0001_calendar_tables'))
      await runQueries(migrationQueries('0002_push_channels_v2'))

      await execSql(
        `INSERT INTO users (
          id, username, nickname, password_hash, password_salt,
          password_iterations, role
        ) VALUES
          ('u-old1', 'old_one', '旧一', 'h', 's', 100000, 'user'),
          ('u-old2', 'old_two', '旧二', 'h', 's', 100000, 'user')`,
      )
      await execSql(
        `INSERT INTO sessions (id, user_id, token_hash, expires_at)
         VALUES ('s-old', 'u-old1', 'token-old', '2030-01-01T00:00:00.000Z')`,
      )
      await execSql(
        `INSERT INTO recovery_codes (id, user_id, code_hash)
         VALUES ('r-old', 'u-old1', 'code-old')`,
      )
      await execSql(
        `INSERT INTO login_attempts (key, failed_count, locked_until)
         VALUES ('k-old', 2, NULL)`,
      )
      await execSql(
        `INSERT INTO user_prefs (user_id, theme, notify)
         VALUES ('u-old1', '{"v":1}', '{"summary":{"enabled":true}}')`,
      )
      await execSql(
        `INSERT INTO push_channels (
           id, user_id, provider, secret_encrypted, enabled
         ) VALUES ('pc-old', 'u-old1', 'serverchan', 'enc-old', 1)`,
      )
      await execSql(
        `INSERT INTO push_log (id, user_id, kind, dedupe_key, status)
         VALUES ('pl-old', 'u-old1', 'summary', 'summary:old', 'sent')`,
      )
      await execSql(
        `INSERT INTO alerts (id, user_id, kind, message)
         VALUES ('a-old', 'u-old1', 'push_failed', '旧警告')`,
      )
      await execSql(
        `INSERT INTO invites (id, code_hash, created_by, expires_at)
         VALUES ('i-old', 'invite-old', 'u-old1', '2030-01-01T00:00:00.000Z')`,
      )
      await execSql(
        `INSERT INTO shares (
           id, owner_user_id, grantee_user_id, module, permission
         ) VALUES ('sh-old', 'u-old1', 'u-old2', 'period', 'view')`,
      )
      await execSql(
        `INSERT INTO categories (id, user_id, name, color, is_default)
         VALUES ('c-old', 'u-old1', '其他', 'gray', 1)`,
      )
      await execSql(
        `INSERT INTO events (id, user_id, title, kind, category_id, date)
         VALUES ('e-old', 'u-old1', '旧日程', 'event', 'c-old', '2026-12-15')`,
      )
      await execSql(
        `INSERT INTO event_overrides (
           id, event_id, user_id, occurrence_date, action, patch
         ) VALUES ('o-old', 'e-old', 'u-old1', '2026-12-15', 'modify', '{}')`,
      )

      const before = new Map<string, { columns: unknown[]; rows: unknown[] }>()
      for (const table of oldTables) {
        before.set(table, await snapshotTable(table))
      }

      await runQueries(migrationQueries('0003_habits'))

      for (const table of oldTables) {
        const after = await snapshotTable(table)
        expect(after.columns, `${table} 的列不应变`).toEqual(
          before.get(table)?.columns,
        )
        expect(after.rows, `${table} 的行不应少`).toEqual(
          before.get(table)?.rows,
        )
      }

      await execSql(
        `INSERT INTO habits (id, user_id, name)
         VALUES ('h-old1', 'u-old1', '旧习惯')`,
      )
      const habitRow = await queryAll<Record<string, unknown>>(
        `SELECT * FROM habits WHERE id = 'h-old1'`,
      )
      expect(habitRow[0]).toMatchObject({
        sort: 0,
        status: 'active',
        deleted_at: null,
      })
      expect(habitRow[0].created_at).toBeTruthy()
      expect(habitRow[0].updated_at).toBeTruthy()

      await execSql(
        `INSERT INTO habit_checkins (id, habit_id, user_id, date)
         VALUES ('ch-old1', 'h-old1', 'u-old1', '2026-12-14')`,
      )
      let uniqueError = ''
      try {
        await execSql(
          `INSERT INTO habit_checkins (id, habit_id, user_id, date)
           VALUES ('ch-old2', 'h-old1', 'u-old1', '2026-12-14')`,
        )
      } catch (error) {
        uniqueError = error instanceof Error ? error.message : String(error)
      }
      expect(uniqueError).toContain(
        'habit_checkins.habit_id, habit_checkins.date',
      )

      await execSql(
        `INSERT INTO habits (id, user_id, name)
         VALUES ('h-old2', 'u-old2', '另一个习惯')`,
      )
      await execSql(
        `INSERT INTO habit_checkins (id, habit_id, user_id, date)
         VALUES ('ch-old3', 'h-old2', 'u-old2', '2026-12-15')`,
      )
      await execSql(`DELETE FROM users WHERE id = 'u-old2'`)
      expect(
        await queryAll(`SELECT id FROM habits WHERE id = 'h-old2'`),
      ).toHaveLength(0)
      expect(
        await queryAll(`SELECT id FROM habit_checkins WHERE id = 'ch-old3'`),
      ).toHaveLength(0)

      await execSql(
        `INSERT INTO habits (id, user_id, name)
         VALUES ('h-old3', 'u-old1', '要删的习惯')`,
      )
      await execSql(
        `INSERT INTO habit_checkins (id, habit_id, user_id, date)
         VALUES ('ch-old4', 'h-old3', 'u-old1', '2026-12-15')`,
      )
      await execSql(`DELETE FROM habits WHERE id = 'h-old3'`)
      expect(
        await queryAll(`SELECT id FROM habit_checkins WHERE id = 'ch-old4'`),
      ).toHaveLength(0)
    } finally {
      await dropAllTables()
    }
  })
})

describe('习惯接口的正常流程、登录和越权', () => {
  it('未登录访问全部打卡接口都是 401', async () => {
    const habitId = crypto.randomUUID()
    const checks: Array<
      [string, string, unknown?]
    > = [
      ['GET', '/api/habits'],
      ['POST', '/api/habits', { id: habitId, name: '背单词' }],
      ['PATCH', `/api/habits/${habitId}`, { name: '跑步' }],
      ['PUT', '/api/habits/order', { ids: [] }],
      ['DELETE', `/api/habits/${habitId}`],
      ['POST', `/api/habits/${habitId}/restore`],
      [
        'PUT',
        `/api/habits/${habitId}/checkins/${TODAY}`,
        { done: true, today: TODAY },
      ],
    ]
    for (const [method, path, body] of checks) {
      const res = await request(method, path, null, body)
      expect(res.status, `${method} ${path}`).toBe(401)
    }
  })

  it('新建、列表、改名、暂停、继续、删除、撤销的正常形状', async () => {
    const token = await createSession('u1')
    const id = crypto.randomUUID()
    const created = await request('POST', '/api/habits', token, {
      id,
      name: '  背单词  ',
    })
    expect(created.status).toBe(201)
    expect(await json(created)).toEqual({
      habit: {
        id,
        name: '背单词',
        status: 'active',
        dates: [],
        recent: [],
      },
    })
    expect(await listHabits(token)).toEqual([
      { id, name: '背单词', status: 'active', dates: [], recent: [] },
    ])

    const renamed = await request('PATCH', `/api/habits/${id}`, token, {
      name: '背单词 50 个',
    })
    expect(renamed.status).toBe(200)
    expect((await json<{ habit: HabitDto }>(renamed)).habit.name).toBe(
      '背单词 50 个',
    )
    const paused = await request('PATCH', `/api/habits/${id}`, token, {
      status: 'paused',
    })
    expect(paused.status).toBe(200)
    expect((await json<{ habit: HabitDto }>(paused)).habit.status).toBe(
      'paused',
    )
    const resumed = await request('PATCH', `/api/habits/${id}`, token, {
      status: 'active',
    })
    expect(resumed.status).toBe(200)
    expect((await listHabits(token))[0]?.status).toBe('active')

    const deleted = await request('DELETE', `/api/habits/${id}`, token)
    expect(deleted.status).toBe(200)
    expect(await json(deleted)).toEqual({ ok: true })
    expect(await listHabits(token)).toEqual([])
    const restored = await request('POST', `/api/habits/${id}/restore`, token)
    expect(restored.status).toBe(200)
    expect((await json<{ habit: HabitDto }>(restored)).habit).toEqual({
      id,
      name: '背单词 50 个',
      status: 'active',
      dates: [],
      recent: [],
    })
  })

  it('两个人互相看不到；改、删、撤销、打卡、排序碰对方的都是 404/409 且什么都没变', async () => {
    const tokenA = await createSession('u1')
    const tokenB = await createSession('u2')
    const a = (await createHabit(tokenA, 'A 的习惯')).habit
    const b = (await createHabit(tokenB, 'B 的习惯')).habit
    if (!a || !b) throw new Error('建习惯失败')
    await expect(checkin(tokenA, a.id, TODAY, true).then((r) => r.status)).resolves.toBe(200)

    expect((await listHabits(tokenA)).map((item) => item.id)).toEqual([a.id])
    expect((await listHabits(tokenB)).map((item) => item.id)).toEqual([b.id])

    const patch = await request('PATCH', `/api/habits/${a.id}`, tokenB, {
      name: '偷改',
    })
    const missingPatch = await request(
      'PATCH',
      '/api/habits/not-exist',
      tokenB,
      { name: '偷改' },
    )
    expect(patch.status).toBe(404)
    expect(await json(patch)).toEqual(await json(missingPatch))

    const del = await request('DELETE', `/api/habits/${a.id}`, tokenB)
    const missingDel = await request(
      'DELETE',
      '/api/habits/not-exist',
      tokenB,
    )
    expect(del.status).toBe(404)
    expect(await json(del)).toEqual(await json(missingDel))

    const restore = await request(
      'POST',
      `/api/habits/${a.id}/restore`,
      tokenB,
    )
    const missingRestore = await request(
      'POST',
      '/api/habits/not-exist/restore',
      tokenB,
    )
    expect(restore.status).toBe(404)
    expect(await json(restore)).toEqual(await json(missingRestore))

    const otherCheckin = await checkin(tokenB, a.id, TODAY, true)
    const missingCheckin = await checkin(
      tokenB,
      crypto.randomUUID(),
      TODAY,
      true,
    )
    expect(otherCheckin.status).toBe(404)
    expect(await json(otherCheckin)).toEqual(await json(missingCheckin))

    const otherCancel = await checkin(tokenB, a.id, TODAY, false)
    expect(otherCancel.status).toBe(404)

    const otherOrder = await request('PUT', '/api/habits/order', tokenB, {
      ids: [b.id, a.id],
    })
    expect(otherOrder.status).toBe(409)

    const row = await queryAll<Record<string, unknown>>(
      `SELECT * FROM habits WHERE id = ?`,
      [a.id],
    )
    expect(row[0]).toMatchObject({ name: 'A 的习惯', status: 'active', deleted_at: null })
    const checkins = await queryAll<{ date: string; user_id: string }>(
      `SELECT date, user_id FROM habit_checkins WHERE habit_id = ?`,
      [a.id],
    )
    expect(checkins).toEqual([{ date: TODAY, user_id: 'u1' }])
    expect((await listHabits(tokenA))[0]?.dates).toEqual([TODAY])
  })

  it('多余字段、空修改、格式不对的请求是 400', async () => {
    const token = await createSession('u1')
    const id = crypto.randomUUID()
    expect(
      (
        await request('POST', '/api/habits', token, {
          id,
          name: '背单词',
          status: 'paused',
        })
      ).status,
    ).toBe(400)
    const habit = (await createHabit(token, '背单词')).habit
    if (!habit) throw new Error('建习惯失败')
    expect(
      (await request('PATCH', `/api/habits/${habit.id}`, token, {})).status,
    ).toBe(400)
    expect(
      (
        await request('PATCH', `/api/habits/${habit.id}`, token, {
          status: 'deleted',
        })
      ).status,
    ).toBe(400)
    expect(
      (
        await request('PUT', '/api/habits/order', token, { ids: 'x' })
      ).status,
    ).toBe(400)
  })
})

describe('数量上限与重名', () => {
  it('没删除的最多 10 个（暂停也算）；删一个后能再加', async () => {
    const token = await createSession('u1')
    const created = []
    for (let index = 0; index < 10; index += 1) {
      const item = await createHabit(token, `习惯${index}`)
      expect(item.res.status).toBe(201)
      if (item.habit) created.push(item.habit)
    }
    const paused = await request(
      'PATCH',
      `/api/habits/${created[0]?.id}`,
      token,
      { status: 'paused' },
    )
    expect(paused.status).toBe(200)
    const eleventh = await createHabit(token, '第十一个')
    expect(eleventh.res.status).toBe(400)
    expect(await errorMessage(eleventh.res)).toBe('习惯最多 10 个')

    const deleted = await request(
      'DELETE',
      `/api/habits/${created[1]?.id}`,
      token,
    )
    expect(deleted.status).toBe(200)
    const again = await createHabit(token, '再一个')
    expect(again.res.status).toBe(201)
    expect((await listHabits(token)).length).toBe(10)
  })

  it('已有 9 个时同时发 5 个，只多出 1 个', async () => {
    const token = await createSession('u1')
    for (let index = 0; index < 9; index += 1) {
      const item = await createHabit(token, `并发前${index}`)
      expect(item.res.status).toBe(201)
    }
    const responses = await Promise.all(
      Array.from({ length: 5 }, (_, index) =>
        request('POST', '/api/habits', token, {
          id: crypto.randomUUID(),
          name: `同时${index}`,
        }),
      ),
    )
    const statuses = responses.map((res) => res.status).sort()
    expect(statuses).toEqual([201, 400, 400, 400, 400])
    const rows = await queryAll<{ count: number }>(
      `SELECT count(*) AS count FROM habits
        WHERE user_id = 'u1' AND deleted_at IS NULL`,
    )
    expect(Number(rows[0].count)).toBe(10)
    expect((await listHabits(token)).length).toBe(10)
  })

  it('重名：暂停的也算、只差首尾空格也算、同时发同名只成一个、改成别人名字拒绝、自己原名能过', async () => {
    const token = await createSession('u1')
    const a = (await createHabit(token, '背单词')).habit
    const b = (await createHabit(token, '跑步')).habit
    if (!a || !b) throw new Error('建习惯失败')
    await request('PATCH', `/api/habits/${b.id}`, token, {
      status: 'paused',
    })

    const pausedClash = await createHabit(token, '跑步')
    expect(pausedClash.res.status).toBe(400)
    expect(await errorMessage(pausedClash.res)).toBe(
      '已经有「跑步」了，换一个',
    )
    const spaceClash = await createHabit(token, '  背单词  ')
    expect(spaceClash.res.status).toBe(400)
    expect(await errorMessage(spaceClash.res)).toBe(
      '已经有「背单词」了，换一个',
    )

    const [one, two] = await Promise.all([
      createHabit(token, '并发同名'),
      createHabit(token, '并发同名'),
    ])
    expect([one.res.status, two.res.status].sort()).toEqual([201, 400])
    const dupRows = await queryAll<{ count: number }>(
      `SELECT count(*) AS count FROM habits
        WHERE user_id = 'u1' AND deleted_at IS NULL AND name = '并发同名'`,
    )
    expect(Number(dupRows[0].count)).toBe(1)

    const renameClash = await request(
      'PATCH',
      `/api/habits/${a.id}`,
      token,
      { name: '跑步' },
    )
    expect(renameClash.status).toBe(400)
    expect(await errorMessage(renameClash)).toBe(
      '已经有「跑步」了，换一个',
    )
    const sameName = await request(
      'PATCH',
      `/api/habits/${a.id}`,
      token,
      { name: ' 背单词 ' },
    )
    expect(sameName.status).toBe(200)
    expect((await json<{ habit: HabitDto }>(sameName)).habit.name).toBe(
      '背单词',
    )
  })

  it('名字 20 个字、20 个表情能过，21 个不行；换行和空名字有提示', async () => {
    const token = await createSession('u1')
    const twenty = '字'.repeat(20)
    const twentyEmoji = '😀'.repeat(20)
    expect((await createHabit(token, twenty)).res.status).toBe(201)
    expect((await createHabit(token, twentyEmoji)).res.status).toBe(201)

    const tooLong = await createHabit(token, '字'.repeat(21))
    expect(tooLong.res.status).toBe(400)
    expect(await errorMessage(tooLong.res)).toBe('名字最多 20 个字')
    const tooManyEmoji = await createHabit(token, '😀'.repeat(21))
    expect(tooManyEmoji.res.status).toBe(400)
    expect(await errorMessage(tooManyEmoji.res)).toBe('名字最多 20 个字')
    const newline = await createHabit(token, '第一行\n第二行')
    expect(newline.res.status).toBe(400)
    expect(await errorMessage(newline.res)).toBe('名字不能换行')
    const empty = await createHabit(token, '   ')
    expect(empty.res.status).toBe(400)
    expect(await errorMessage(empty.res)).toBe('写个名字吧')
  })
})

describe('新建重发同一个编号', () => {
  it('同一个 id 发三次只有一条，回已有的那条；别人的或已删除的 409', async () => {
    const tokenA = await createSession('u1')
    const tokenB = await createSession('u2')
    const id = crypto.randomUUID()
    const first = await request('POST', '/api/habits', tokenA, {
      id,
      name: '背单词',
    })
    expect(first.status).toBe(201)
    const second = await request('POST', '/api/habits', tokenA, {
      id,
      name: '换了个名字',
    })
    const third = await request('POST', '/api/habits', tokenA, {
      id,
      name: '背单词',
    })
    expect(second.status).toBe(200)
    expect(third.status).toBe(200)
    const firstBody = await json(first)
    expect(await json(second)).toEqual(firstBody)
    expect(await json(third)).toEqual(firstBody)
    const rows = await queryAll<{ count: number }>(
      `SELECT count(*) AS count FROM habits WHERE id = ?`,
      [id],
    )
    expect(Number(rows[0].count)).toBe(1)

    const otherUser = await request('POST', '/api/habits', tokenB, {
      id,
      name: '别人的',
    })
    expect(otherUser.status).toBe(409)
    expect(await errorMessage(otherUser)).toBe('这个编号已经被占用了')

    const deletedId = crypto.randomUUID()
    const deletedHabit = await createHabit(tokenA, '删掉的', deletedId)
    expect(deletedHabit.res.status).toBe(201)
    await request('DELETE', `/api/habits/${deletedId}`, tokenA)
    const resendDeleted = await request('POST', '/api/habits', tokenA, {
      id: deletedId,
      name: '删掉的',
    })
    expect(resendDeleted.status).toBe(409)
    expect(await errorMessage(resendDeleted)).toBe('这个编号已经被占用了')
  })
})

describe('排序与暂停继续', () => {
  it('正常重排；少一个、多一个、重复、混进暂停的、混进别人的都 409 且顺序不变', async () => {
    const tokenA = await createSession('u1')
    const tokenB = await createSession('u2')
    const a = (await createHabit(tokenA, 'A')).habit
    const b = (await createHabit(tokenA, 'B')).habit
    const c = (await createHabit(tokenA, 'C')).habit
    const paused = (await createHabit(tokenA, '暂停的')).habit
    const other = (await createHabit(tokenB, '别人的')).habit
    if (!a || !b || !c || !paused || !other) throw new Error('建习惯失败')
    await request('PATCH', `/api/habits/${paused.id}`, tokenA, {
      status: 'paused',
    })
    const pausedBefore = await queryAll<{ sort: number }>(
      `SELECT sort FROM habits WHERE id = ?`,
      [paused.id],
    )

    const ok = await request('PUT', '/api/habits/order', tokenA, {
      ids: [c.id, a.id, b.id],
    })
    expect(ok.status).toBe(200)
    expect(await json(ok)).toEqual({ ok: true })
    const namesAfter = (await listHabits(tokenA))
      .filter((item) => item.status === 'active')
      .map((item) => item.name)
    expect(namesAfter).toEqual(['C', 'A', 'B'])

    const badOrders: string[][] = [
      [c.id, a.id],
      [c.id, a.id, b.id, crypto.randomUUID()],
      [c.id, c.id, b.id],
      [c.id, a.id, b.id, paused.id],
      [c.id, a.id, b.id, other.id],
    ]
    for (const ids of badOrders) {
      const res = await request('PUT', '/api/habits/order', tokenA, { ids })
      expect(res.status).toBe(409)
      expect(await errorMessage(res)).toBe('习惯有变化，刷新一下再排')
      const current = (await listHabits(tokenA))
        .filter((item) => item.status === 'active')
        .map((item) => item.name)
      expect(current).toEqual(['C', 'A', 'B'])
    }
    const pausedAfter = await queryAll<{ sort: number; status: string }>(
      `SELECT sort, status FROM habits WHERE id = ?`,
      [paused.id],
    )
    expect(pausedAfter[0]).toEqual({
      sort: pausedBefore[0]?.sort,
      status: 'paused',
    })
  })

  it('暂停再继续排到最后，历史还在；本来就在进行的再继续位置不变', async () => {
    const token = await createSession('u1')
    const a = (await createHabit(token, 'A')).habit
    const b = (await createHabit(token, 'B')).habit
    const c = (await createHabit(token, 'C')).habit
    if (!a || !b || !c) throw new Error('建习惯失败')
    expect((await checkin(token, a.id, TODAY, true)).status).toBe(200)
    await request('PATCH', `/api/habits/${b.id}`, token, { status: 'paused' })
    const paused = await request('PUT', '/api/habits/order', token, {
      ids: [c.id, a.id],
    })
    expect(paused.status).toBe(200)
    const resumed = await request('PATCH', `/api/habits/${b.id}`, token, {
      status: 'active',
    })
    expect(resumed.status).toBe(200)
    const list = await listHabits(token)
    expect(list.map((item) => item.name)).toEqual(['C', 'A', 'B'])
    expect(list.find((item) => item.id === b.id)?.dates).toEqual([])

    // A 本来是进行中，再继续一次位置不变。
    const again = await request('PATCH', `/api/habits/${a.id}`, token, {
      status: 'active',
    })
    expect(again.status).toBe(200)
    expect((await listHabits(token)).map((item) => item.name)).toEqual([
      'C',
      'A',
      'B',
    ])
    expect((await listHabits(token)).find((item) => item.id === a.id)?.dates)
      .toEqual([TODAY])
  })
})

describe('删除后再撤销', () => {
  it('位置、状态、打卡记录一样不少；撤销两次也没事', async () => {
    const token = await createSession('u1')
    const a = (await createHabit(token, 'A')).habit
    const b = (await createHabit(token, 'B')).habit
    const c = (await createHabit(token, 'C')).habit
    if (!a || !b || !c) throw new Error('建习惯失败')
    expect((await checkin(token, a.id, '2026-12-14', true)).status).toBe(200)
    expect((await checkin(token, a.id, TODAY, true)).status).toBe(200)
    expect((await checkin(token, b.id, TODAY, true)).status).toBe(200)
    await request('PUT', '/api/habits/order', token, {
      ids: [c.id, a.id, b.id],
    })
    await request('PATCH', `/api/habits/${b.id}`, token, {
      status: 'paused',
    })

    expect(
      (await request('DELETE', `/api/habits/${a.id}`, token)).status,
    ).toBe(200)
    expect(
      (await checkin(token, a.id, TODAY, true)).status,
    ).toBe(404)
    const restored = await request(
      'POST',
      `/api/habits/${a.id}/restore`,
      token,
    )
    expect(restored.status).toBe(200)
    expect((await json<{ habit: HabitDto }>(restored)).habit).toEqual({
      id: a.id,
      name: 'A',
      status: 'active',
      dates: ['2026-12-14', TODAY],
      recent: [
        { date: '2026-12-14', createdAt: '2026-12-15T11:30:00.000Z' },
        { date: TODAY, createdAt: '2026-12-15T11:30:00.000Z' },
      ],
    })
    const list = await listHabits(token)
    expect(list.map((item) => item.name)).toEqual(['C', 'A', 'B'])
    expect(list.find((item) => item.id === b.id)?.status).toBe('paused')

    expect(
      (await request('DELETE', `/api/habits/${b.id}`, token)).status,
    ).toBe(200)
    const restoredPaused = await request(
      'POST',
      `/api/habits/${b.id}/restore`,
      token,
    )
    expect(restoredPaused.status).toBe(200)
    const pausedHabit = (await json<{ habit: HabitDto }>(restoredPaused)).habit
    expect(pausedHabit.status).toBe('paused')
    expect(pausedHabit.dates).toEqual([TODAY])
    expect((await listHabits(token)).map((item) => item.name)).toEqual([
      'C',
      'A',
      'B',
    ])

    const secondRestore = await request(
      'POST',
      `/api/habits/${a.id}/restore`,
      token,
    )
    expect(secondRestore.status).toBe(200)
    expect(
      (await json<{ habit: HabitDto }>(secondRestore)).habit,
    ).toEqual({
      id: a.id,
      name: 'A',
      status: 'active',
      dates: ['2026-12-14', TODAY],
      recent: [
        { date: '2026-12-14', createdAt: '2026-12-15T11:30:00.000Z' },
        { date: TODAY, createdAt: '2026-12-15T11:30:00.000Z' },
      ],
    })
  })

  it('删后加了同名的，撤销被拒；删后又加满 10 个，撤销被拒', async () => {
    const token = await createSession('u1')
    const first = (await createHabit(token, '同名')).habit
    if (!first) throw new Error('建习惯失败')
    await request('DELETE', `/api/habits/${first.id}`, token)
    const replacement = await createHabit(token, '同名')
    expect(replacement.res.status).toBe(201)
    const clash = await request(
      'POST',
      `/api/habits/${first.id}/restore`,
      token,
    )
    expect(clash.status).toBe(400)
    expect(await errorMessage(clash)).toBe('已经有「同名」了，换一个')
    const deletedRow = await queryAll<{ deleted_at: string | null }>(
      `SELECT deleted_at FROM habits WHERE id = ?`,
      [first.id],
    )
    expect(deletedRow[0]?.deleted_at).not.toBeNull()
    expect(
      (await listHabits(token)).map((item) => item.id),
    ).toEqual([replacement.habit?.id])

    // 另起一个用户验证「满 10 个」的撤销被拒。
    const tokenB = await createSession('u2')
    const victim = (await createHabit(tokenB, '被删的')).habit
    if (!victim) throw new Error('建习惯失败')
    await request('DELETE', `/api/habits/${victim.id}`, tokenB)
    for (let index = 0; index < 10; index += 1) {
      const item = await createHabit(tokenB, `补满${index}`)
      expect(item.res.status).toBe(201)
    }
    const full = await request(
      'POST',
      `/api/habits/${victim.id}/restore`,
      tokenB,
    )
    expect(full.status).toBe(400)
    expect(await errorMessage(full)).toBe('习惯最多 10 个')
    const victimRow = await queryAll<{ deleted_at: string | null }>(
      `SELECT deleted_at FROM habits WHERE id = ?`,
      [victim.id],
    )
    expect(victimRow[0]?.deleted_at).not.toBeNull()
    expect((await listHabits(tokenB)).length).toBe(10)
  })
})

describe('打卡规则', () => {
  it('S6/S7：昨天能补打，前天不行，明天不行，日期不存在或格式不对 400', async () => {
    const token = await createSession('u1')
    const habit = (await createHabit(token, '背单词')).habit
    if (!habit) throw new Error('建习惯失败')
    const yesterday = await checkin(token, habit.id, '2026-12-14', true)
    expect(yesterday.status).toBe(200)
    expect(await json(yesterday)).toEqual({
      date: '2026-12-14',
      done: true,
      cards: { left: 0, lastClaimDate: null },
      awarded: false,
    })

    const tooEarly = await checkin(token, habit.id, '2026-12-13', true)
    expect(tooEarly.status).toBe(400)
    expect(await errorMessage(tooEarly)).toBe('只能补打前一天')
    const tomorrow = await checkin(token, habit.id, '2026-12-16', true)
    expect(tomorrow.status).toBe(400)
    expect(await errorMessage(tomorrow)).toBe('还没到这一天')
    const badDate = await checkin(token, habit.id, '2026-02-30', true)
    expect(badDate.status).toBe(400)
    expect(await errorMessage(badDate)).toBe('日期不对')
    const badFormat = await checkin(token, habit.id, '2026-2-3', true)
    expect(badFormat.status).toBe(400)
    expect(await errorMessage(badFormat)).toBe('日期不对')
    const cancelTooEarly = await checkin(token, habit.id, '2026-12-13', false)
    expect(cancelTooEarly.status).toBe(400)
    expect(await errorMessage(cancelTooEarly)).toBe('只能补打前一天')
    expect((await listHabits(token))[0]?.dates).toEqual(['2026-12-14'])
  })

  it('同一天打两次、同时打 10 次只有一条；取消、再取消结果一样', async () => {
    const token = await createSession('u1')
    const habit = (await createHabit(token, '跑步')).habit
    if (!habit) throw new Error('建习惯失败')
    const responses = await Promise.all(
      Array.from({ length: 10 }, () =>
        checkin(token, habit.id, TODAY, true),
      ),
    )
    for (const res of responses) {
      expect(res.status).toBe(200)
      expect(await json(res)).toEqual({
        date: TODAY,
        done: true,
        cards: { left: 0, lastClaimDate: null },
        awarded: false,
      })
    }
    const countRows = async () =>
      Number(
        (
          await queryAll<{ count: number }>(
            `SELECT count(*) AS count FROM habit_checkins
              WHERE habit_id = ? AND date = ?`,
            [habit.id, TODAY],
          )
        )[0].count,
      )
    expect(await countRows()).toBe(1)
    const again = await checkin(token, habit.id, TODAY, true)
    expect(again.status).toBe(200)
    expect(await countRows()).toBe(1)

    const cancel = await checkin(token, habit.id, TODAY, false)
    expect(cancel.status).toBe(200)
    expect(await json(cancel)).toEqual({
      date: TODAY,
      done: false,
      cards: { left: 0, lastClaimDate: null },
    })
    expect(await countRows()).toBe(0)
    const cancelAgain = await checkin(token, habit.id, TODAY, false)
    expect(cancelAgain.status).toBe(200)
    expect(await countRows()).toBe(0)
    const redo = await checkin(token, habit.id, TODAY, true)
    expect(redo.status).toBe(200)
    expect(await countRows()).toBe(1)
  })

  it('暂停的、删除的、别人的不能打卡也不能取消，且什么都没变', async () => {
    const tokenA = await createSession('u1')
    const tokenB = await createSession('u2')
    const habit = (await createHabit(tokenA, '背单词')).habit
    if (!habit) throw new Error('建习惯失败')
    expect((await checkin(tokenA, habit.id, TODAY, true)).status).toBe(200)
    await request('PATCH', `/api/habits/${habit.id}`, tokenA, {
      status: 'paused',
    })
    const pausedCheckin = await checkin(tokenA, habit.id, '2026-12-14', true)
    expect(pausedCheckin.status).toBe(400)
    expect(await errorMessage(pausedCheckin)).toBe('这个习惯暂停了')
    const pausedCancel = await checkin(tokenA, habit.id, TODAY, false)
    expect(pausedCancel.status).toBe(400)
    expect(await errorMessage(pausedCancel)).toBe('这个习惯暂停了')
    let rows = await queryAll<{ date: string }>(
      `SELECT date FROM habit_checkins WHERE habit_id = ?`,
      [habit.id],
    )
    expect(rows).toEqual([{ date: TODAY }])

    const otherCheckin = await checkin(tokenB, habit.id, TODAY, false)
    expect(otherCheckin.status).toBe(404)
    const otherAdd = await checkin(tokenB, habit.id, '2026-12-14', true)
    expect(otherAdd.status).toBe(404)
    rows = await queryAll<{ date: string }>(
      `SELECT date FROM habit_checkins WHERE habit_id = ?`,
      [habit.id],
    )
    expect(rows).toEqual([{ date: TODAY }])

    await request('DELETE', `/api/habits/${habit.id}`, tokenA)
    const deletedCheckin = await checkin(tokenA, habit.id, TODAY, false)
    expect(deletedCheckin.status).toBe(404)
    const deletedAdd = await checkin(tokenA, habit.id, '2026-12-14', true)
    expect(deletedAdd.status).toBe(404)
    rows = await queryAll<{ date: string }>(
      `SELECT date FROM habit_checkins WHERE habit_id = ?`,
      [habit.id],
    )
    expect(rows).toEqual([{ date: TODAY }])
  })
})

describe('手机传来的今天是哪天', () => {
  it('世界时 2026-12-15 11:30：12-14、12-15、12-16 能过，12-13、12-17 被拒', async () => {
    setClock(() => Date.UTC(2026, 11, 15, 11, 30, 0))
    const token = await createSession('u1')
    const habit = (await createHabit(token, '背单词')).habit
    if (!habit) throw new Error('建习惯失败')
    const okDays = ['2026-12-14', '2026-12-15', '2026-12-16']
    const rejectDays = ['2026-12-13', '2026-12-17']
    for (const day of okDays) {
      const res = await checkin(token, habit.id, day, true, day)
      expect(res.status, day).toBe(200)
    }
    for (const day of rejectDays) {
      const res = await checkin(token, habit.id, '2026-12-15', true, day)
      expect(res.status, day).toBe(400)
      expect(await errorMessage(res)).toBe('手机的日期不对，看看时间设置')
    }
    const cancelBad = await checkin(
      token,
      habit.id,
      '2026-12-15',
      false,
      '2026-12-17',
    )
    expect(cancelBad.status).toBe(400)
    expect(await errorMessage(cancelBad)).toBe(
      '手机的日期不对，看看时间设置',
    )
  })

  it('跨年那晚：世界时 2026-12-31 16:00，12-31 和 01-01 能过，12-30 和 01-02 被拒', async () => {
    setClock(() => Date.UTC(2026, 11, 31, 16, 0, 0))
    const token = await createSession('u1')
    const habit = (await createHabit(token, '背单词')).habit
    if (!habit) throw new Error('建习惯失败')
    for (const day of ['2026-12-31', '2027-01-01']) {
      const res = await checkin(token, habit.id, day, true, day)
      expect(res.status, day).toBe(200)
    }
    for (const day of ['2026-12-30', '2027-01-02']) {
      const res = await checkin(token, habit.id, '2027-01-01', true, day)
      expect(res.status, day).toBe(400)
      expect(await errorMessage(res)).toBe('手机的日期不对，看看时间设置')
    }
  })
})

describe('GET 回来的 dates 喂 computeStreak', () => {
  it('S1 到 S5 的当前连续和最长连续都对', async () => {
    const token = await createSession('u1')
    const cases = [
      {
        name: 'S1',
        dates: ['2026-12-15', '2026-12-13', '2026-12-14'],
        restDays: [] as string[],
        current: 3,
        longest: 3,
      },
      {
        name: 'S2',
        dates: ['2026-12-14', '2026-12-13'],
        restDays: [],
        current: 2,
        longest: 2,
      },
      {
        name: 'S3',
        dates: ['2026-12-13', '2026-12-12'],
        restDays: [],
        current: 0,
        longest: 2,
      },
      {
        name: 'S4',
        dates: [
          '2026-12-01',
          '2026-12-02',
          '2026-12-03',
          '2026-12-04',
          '2026-12-05',
          '2026-12-10',
          '2026-12-11',
          '2026-12-12',
        ],
        restDays: [],
        current: 0,
        longest: 5,
      },
      {
        name: 'S5',
        dates: ['2026-12-15', '2026-12-13'],
        restDays: ['2026-12-14'],
        current: 2,
        longest: 2,
      },
    ]
    for (const item of cases) {
      const created = await createHabit(token, item.name)
      if (!created.habit) throw new Error('建习惯失败')
      for (const [index, date] of item.dates.entries()) {
        await execSql(
          `INSERT INTO habit_checkins (id, habit_id, user_id, date)
           VALUES (?, ?, 'u1', ?)`,
          [newUuidV7(), created.habit.id, date],
        )
        expect(index).toBeLessThan(item.dates.length)
      }
    }
    const habits = await listHabits(token)
    for (const item of cases) {
      const habit = habits.find((value) => value.name === item.name)
      expect(habit, item.name).toBeDefined()
      expect(habit?.dates).toEqual([...item.dates].sort())
      const result = computeStreak({
        dates: habit?.dates ?? [],
        restDays: item.restDays,
        today: TODAY,
      })
      expect(result, item.name).toEqual({
        current: item.current,
        longest: item.longest,
      })
    }
  })
})

describe('性能量一次', () => {
  it('10 个习惯、每个 3 年的记录：GET 用时、大小、数据库查询数', async () => {
    const token = await createSession('u1')
    const habitIds: string[] = []
    for (let index = 0; index < 10; index += 1) {
      const habit = await createHabit(token, `习惯${index}`)
      if (!habit.habit) throw new Error('建习惯失败')
      habitIds.push(habit.habit.id)
    }
    for (const habitId of habitIds) {
      await execSql(
        `WITH RECURSIVE days(d) AS (
           SELECT '2024-01-02'
           UNION ALL
           SELECT date(d, '+1 day') FROM days WHERE d < '2026-12-15'
         )
         INSERT INTO habit_checkins (id, habit_id, user_id, date)
         SELECT 'perf-' || ? || '-' || d, ?, 'u1', d FROM days`,
        [habitId, habitId],
      )
    }
    const totalRows = await queryAll<{ count: number }>(
      `SELECT count(*) AS count FROM habit_checkins WHERE user_id = 'u1'`,
    )
    expect(Number(totalRows[0].count)).toBe(10790)

    const counter = { prepare: 0, bind: 0, exec: 0, batch: 0 }
    const started = performance.now()
    const res = await app.request(
      `${BASE}/api/habits`,
      { method: 'GET', headers: { cookie: cookie(token) } },
      testEnv({ DB: createCountingDb(counter) }),
    )
    const text = await res.text()
    const elapsedMs = performance.now() - started
    expect(res.status).toBe(200)
    const body = JSON.parse(text) as { habits: HabitDto[] }
    expect(body.habits).toHaveLength(10)
    expect(body.habits.every((item) => item.dates.length === 1079)).toBe(true)
    const bytes = new TextEncoder().encode(text).length
    console.log(
      `habits perf: elapsedMs=${elapsedMs.toFixed(1)} bytes=${bytes} prepare=${counter.prepare} exec=${counter.exec} batch=${counter.batch} bind=${counter.bind}`,
    )
    expect(counter.prepare).toBeLessThanOrEqual(4)
    expect(counter.exec).toBeLessThanOrEqual(3)
    expect(counter.batch).toBe(0)
    expect(bytes).toBeGreaterThan(0)
  })
})
