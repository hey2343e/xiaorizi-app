import { env } from 'cloudflare:test'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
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
  createFailNthBatchDb,
  execSql,
  insertUser,
  prepareDatabase,
  queryAll,
  runRawQueries,
  testMigrations,
} from './platform/test-utils.ts'
import { computeStreak } from '../shared/logic/streak.ts'
import {
  DEFAULT_MAKEUP,
  type HabitDto,
  type MakeupCards,
} from '../shared/schemas/index.ts'

// C1–C15 测的是「自己挣开着时」的规则；这里把开关打开跑，关着的规则见 makeupClosed.test.ts。
vi.mock('../shared/schemas/makeup.ts', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../shared/schemas/makeup.ts')>()
  return { ...actual, MAKEUP_TASK_OPEN: true }
})

const PEPPER = 'p'.repeat(43)
const BASE = 'https://example.com'
const NOW = Date.UTC(2026, 11, 15, 11, 30, 0)
const TODAY = '2026-12-15'
const YESTERDAY = '2026-12-14'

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

async function errorMessage(res: Response): Promise<string> {
  return (await json<{ error: { message: string } }>(res)).error.message
}

async function createHabit(
  token: string,
  name: string,
): Promise<HabitDto> {
  const res = await request('POST', '/api/habits', token, {
    id: crypto.randomUUID(),
    name,
  })
  expect(res.status).toBe(201)
  return (await json<{ habit: HabitDto }>(res)).habit
}

async function enableMakeup(
  token: string,
  partial: Partial<typeof DEFAULT_MAKEUP> = {},
): Promise<void> {
  const res = await request('PATCH', '/api/prefs', token, {
    effects: {
      makeup: { ...DEFAULT_MAKEUP, on: true, ...partial },
    },
  })
  expect(res.status).toBe(200)
}

async function claim(
  token: string,
  today: string = TODAY,
): Promise<Response> {
  return request('POST', '/api/habits/cards/claim', token, { today })
}

async function checkin(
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

async function getHabits(
  token: string,
): Promise<{ habits: HabitDto[]; cards: MakeupCards }> {
  const res = await request('GET', '/api/habits', token)
  expect(res.status).toBe(200)
  return json<{ habits: HabitDto[]; cards: MakeupCards }>(res)
}

async function seedCheckin(
  habitId: string,
  userId: string,
  date: string,
  createdAt: string = `${TODAY}T00:00:00.000Z`,
): Promise<void> {
  await execSql(
    `INSERT INTO habit_checkins (id, habit_id, user_id, date, created_at)
     VALUES (?, ?, ?, ?, ?)`,
    [newUuidV7(), habitId, userId, date, createdAt],
  )
}

async function seedRange(
  habitId: string,
  userId: string,
  from: string,
  to: string,
): Promise<void> {
  const rows = await queryAll<{ date: string }>(
    `WITH RECURSIVE days(d) AS (
       SELECT ?
       UNION ALL
       SELECT date(d, '+1 day') FROM days WHERE d < ?
     )
     SELECT d AS date FROM days`,
    [from, to],
  )
  for (const row of rows) {
    await seedCheckin(habitId, userId, row.date)
  }
}

async function cardsRows(
  userId = 'u1',
): Promise<
  Array<{
    id: string
    source: string
    earned_date: string
    earned_habit_id: string | null
    used_habit_id: string | null
    used_date: string | null
  }>
> {
  return queryAll(
    `SELECT id, source, earned_date, earned_habit_id, used_habit_id, used_date
       FROM makeup_cards WHERE user_id = ? ORDER BY earned_date, id`,
    [userId],
  )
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

beforeEach(async () => {
  await prepareDatabase()
  setClock(() => NOW)
  await insertUser('u1', 'xiaoman')
  await insertUser('u2', 'alice')
})

afterEach(() => {
  resetClock()
})

describe('补打卡 C1–C15（今天 2026-12-15，开着、every 7、reach 7，除非另写）', () => {
  it('C1 没开：补 12-14 成功不用卡；补 12-13 提示只能补打前一天', async () => {
    const token = await createSession('u1')
    const habit = await createHabit(token, '背单词')
    const yesterday = await checkin(token, habit.id, YESTERDAY, true)
    expect(yesterday.status).toBe(200)
    expect((await json(yesterday)).cards).toEqual({
      left: 0,
      lastClaimDate: null,
    })
    expect(await cardsRows()).toHaveLength(0)
    expect(
      await queryAll(`SELECT date FROM habit_checkins WHERE habit_id = ?`, [
        habit.id,
      ]),
    ).toEqual([{ date: YESTERDAY }])

    const earlier = await checkin(token, habit.id, '2026-12-13', true)
    expect(earlier.status).toBe(400)
    expect(await errorMessage(earlier)).toBe('只能补打前一天')
    expect(
      await queryAll(`SELECT date FROM habit_checkins WHERE habit_id = ?`, [
        habit.id,
      ]),
    ).toEqual([{ date: YESTERDAY }])
  })

  it('C2 有 1 张，补 12-14 成功剩 0；C3 0 张补 12-14 没有补打卡了且没有记录', async () => {
    const token = await createSession('u1')
    await enableMakeup(token, { task: '跑步' })
    const habit = await createHabit(token, '背单词')
    const claimed = await claim(token)
    expect(claimed.status).toBe(200)
    expect((await json(claimed)).cards).toEqual({
      left: 1,
      lastClaimDate: TODAY,
    })

    const done = await checkin(token, habit.id, YESTERDAY, true)
    expect(done.status).toBe(200)
    const doneBody = await json<{ awarded: boolean; cards: MakeupCards }>(done)
    expect(doneBody.cards.left).toBe(0)
    expect(doneBody.awarded).toBe(false)
    const rows = await cardsRows()
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      used_habit_id: habit.id,
      used_date: YESTERDAY,
    })
    expect(
      await queryAll(`SELECT date FROM habit_checkins WHERE habit_id = ?`, [
        habit.id,
      ]),
    ).toEqual([{ date: YESTERDAY }])

    // 另一个新习惯，没有卡了，补 12-14 失败且没有记录。
    const other = await createHabit(token, '第二件事')
    const noCard = await checkin(token, other.id, YESTERDAY, true)
    expect(noCard.status).toBe(400)
    expect(await errorMessage(noCard)).toBe('没有补打卡了')
    expect(
      await queryAll(`SELECT date FROM habit_checkins WHERE habit_id = ?`, [
        other.id,
      ]),
    ).toEqual([])
    expect((await getHabits(token)).cards.left).toBe(0)
  })

  it('C4 12-01 打过：补 12-08 成功；补 12-07 提示只能补最近 7 天', async () => {
    const token = await createSession('u1')
    const habit = await createHabit(token, '背单词')
    await seedCheckin(habit.id, 'u1', '2026-12-01')
    await enableMakeup(token, { task: '跑步' })
    await claim(token)
    const ok = await checkin(token, habit.id, '2026-12-08', true)
    expect(ok.status).toBe(200)
    expect((await json<{ cards: MakeupCards }>(ok)).cards.left).toBe(0)
    const tooFar = await checkin(token, habit.id, '2026-12-07', true)
    expect(tooFar.status).toBe(400)
    expect(await errorMessage(tooFar)).toBe('只能补最近 7 天')
    expect(
      await queryAll(`SELECT date FROM habit_checkins WHERE habit_id = ?`, [
        habit.id,
      ]),
    ).toEqual([{ date: '2026-12-01' }, { date: '2026-12-08' }])
  })

  it('C5 reach 30、第一次打卡 12-10：补 12-09 提示第一次打卡以前的不能补', async () => {
    const token = await createSession('u1')
    const habit = await createHabit(token, '背单词')
    await seedCheckin(habit.id, 'u1', '2026-12-10')
    await enableMakeup(token, { task: '跑步', reach: 30 })
    await claim(token)
    const beforeFirst = await checkin(token, habit.id, '2026-12-09', true)
    expect(beforeFirst.status).toBe(400)
    expect(await errorMessage(beforeFirst)).toBe(
      '第一次打卡以前的不能补',
    )
    expect((await getHabits(token)).cards.left).toBe(1)
    const tooFar = await checkin(token, habit.id, '2026-11-01', true)
    expect(tooFar.status).toBe(400)
    expect(await errorMessage(tooFar)).toBe('只能补最近 30 天')
  })

  it('C6 只在今天打过：补 12-14 成功；补 12-13 不行', async () => {
    const token = await createSession('u1')
    const habit = await createHabit(token, '背单词')
    expect((await checkin(token, habit.id, TODAY, true)).status).toBe(200)
    await enableMakeup(token, { task: '跑步' })
    await claim(token)
    const yesterday = await checkin(token, habit.id, YESTERDAY, true)
    expect(yesterday.status).toBe(200)
    expect(
      (await json<{ cards: MakeupCards }>(yesterday)).cards.left,
    ).toBe(0)
    const beforeFirst = await checkin(token, habit.id, '2026-12-13', true)
    expect(beforeFirst.status).toBe(400)
    expect(await errorMessage(beforeFirst)).toBe(
      '第一次打卡以前的不能补',
    )
  })

  it('C7 12-09 到 12-14 都打了，今天打：送 1 张，awarded 真', async () => {
    const token = await createSession('u1')
    const habit = await createHabit(token, '背单词')
    await seedRange(habit.id, 'u1', '2026-12-09', YESTERDAY)
    await enableMakeup(token, { task: '跑步' })
    const today = await checkin(token, habit.id, TODAY, true)
    expect(today.status).toBe(200)
    const body = await json<{
      awarded: boolean
      cards: MakeupCards
    }>(today)
    expect(body.awarded).toBe(true)
    expect(body.cards).toEqual({ left: 1, lastClaimDate: null })
    const rows = await cardsRows()
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      source: 'streak',
      earned_date: TODAY,
      earned_habit_id: habit.id,
      used_date: null,
    })
  })

  it('C8 接 C7：取消今天收回卡，再打上再有 1 张，一共还是 1', async () => {
    const token = await createSession('u1')
    const habit = await createHabit(token, '背单词')
    await seedRange(habit.id, 'u1', '2026-12-09', YESTERDAY)
    await enableMakeup(token, { task: '跑步' })
    expect((await checkin(token, habit.id, TODAY, true)).status).toBe(200)
    expect((await cardsRows())).toHaveLength(1)

    const cancel = await checkin(token, habit.id, TODAY, false)
    expect(cancel.status).toBe(200)
    expect((await json<{ cards: MakeupCards }>(cancel)).cards.left).toBe(0)
    expect(await cardsRows()).toHaveLength(0)

    const again = await checkin(token, habit.id, TODAY, true)
    expect(again.status).toBe(200)
    const body = await json<{ awarded: boolean; cards: MakeupCards }>(again)
    expect(body.awarded).toBe(true)
    expect(body.cards.left).toBe(1)
    expect(await cardsRows()).toHaveLength(1)
  })

  it('C9 接 C7：那张用掉了再取消今天，不收回、剩 0，再打今天不多给', async () => {
    const token = await createSession('u1')
    const habit = await createHabit(token, '背单词')
    await seedRange(habit.id, 'u1', '2026-12-09', YESTERDAY)
    await enableMakeup(token, { task: '跑步' })
    expect((await checkin(token, habit.id, TODAY, true)).status).toBe(200)
    const other = await createHabit(token, '跑步')
    await seedCheckin(other.id, 'u1', '2026-12-05')
    const useCard = await checkin(token, other.id, YESTERDAY, true)
    expect(useCard.status).toBe(200)
    expect((await json<{ cards: MakeupCards }>(useCard)).cards.left).toBe(0)
    expect(await cardsRows()).toHaveLength(1)

    const cancel = await checkin(token, habit.id, TODAY, false)
    expect(cancel.status).toBe(200)
    expect((await json<{ cards: MakeupCards }>(cancel)).cards.left).toBe(0)
    const used = await cardsRows()
    expect(used).toHaveLength(1)
    expect(used[0]?.used_date).toBe(YESTERDAY)

    const again = await checkin(token, habit.id, TODAY, true)
    expect(again.status).toBe(200)
    const body = await json<{ awarded: boolean; cards: MakeupCards }>(again)
    expect(body.awarded).toBe(false)
    expect(body.cards.left).toBe(0)
    expect(await cardsRows()).toHaveLength(1)
  })

  it('C10 12-09~12-13、12-15 打了，用卡补 12-14 变成 7 天也不送', async () => {
    const token = await createSession('u1')
    const habit = await createHabit(token, '背单词')
    await seedRange(habit.id, 'u1', '2026-12-09', '2026-12-13')
    await seedCheckin(habit.id, 'u1', TODAY)
    await enableMakeup(token, { task: '跑步' })
    expect((await claim(token)).status).toBe(200)
    const filled = await checkin(token, habit.id, YESTERDAY, true)
    expect(filled.status).toBe(200)
    const body = await json<{ awarded: boolean; cards: MakeupCards }>(filled)
    expect(body.awarded).toBe(false)
    expect(body.cards.left).toBe(0)
    const dates = (
      await queryAll<{ date: string }>(
        `SELECT date FROM habit_checkins WHERE habit_id = ? ORDER BY date`,
        [habit.id],
      )
    ).map((row) => row.date)
    expect(
      computeStreak({ dates, restDays: [], today: TODAY }).current,
    ).toBe(7)
    expect(
      await queryAll(
        `SELECT id FROM makeup_cards
          WHERE user_id = 'u1' AND source = 'streak'`,
      ),
    ).toHaveLength(0)
  })

  it('C11 12-02~12-14 都打了，今天打当前 14 天：送 1 张', async () => {
    const token = await createSession('u1')
    const habit = await createHabit(token, '背单词')
    await seedRange(habit.id, 'u1', '2026-12-02', YESTERDAY)
    await enableMakeup(token, { task: '跑步' })
    const today = await checkin(token, habit.id, TODAY, true)
    expect(today.status).toBe(200)
    const body = await json<{ awarded: boolean; cards: MakeupCards }>(today)
    expect(body.awarded).toBe(true)
    expect(body.cards.left).toBe(1)
  })

  it('C12 补 12-12 再取消：记录没了，卡回来', async () => {
    const token = await createSession('u1')
    const habit = await createHabit(token, '背单词')
    await seedCheckin(habit.id, 'u1', '2026-12-10')
    await enableMakeup(token, { task: '跑步' })
    await claim(token)
    const before = await cardsRows()
    const filled = await checkin(token, habit.id, '2026-12-12', true)
    expect(filled.status).toBe(200)
    expect((await json<{ cards: MakeupCards }>(filled)).cards.left).toBe(0)
    const cancel = await checkin(token, habit.id, '2026-12-12', false)
    expect(cancel.status).toBe(200)
    expect((await json<{ cards: MakeupCards }>(cancel)).cards.left).toBe(1)
    expect(
      await queryAll(
        `SELECT id FROM habit_checkins
          WHERE habit_id = ? AND date = '2026-12-12'`,
        [habit.id],
      ),
    ).toHaveLength(0)
    const after = await cardsRows()
    expect(after).toHaveLength(1)
    expect(after[0]?.id).toBe(before[0]?.id)
    expect(after[0]).toMatchObject({
      used_habit_id: null,
      used_date: null,
    })
  })

  it('C13 同一天领两次做完了；第二天再领：1 张；2 张', async () => {
    const token = await createSession('u1')
    await enableMakeup(token, { task: '跑步' })
    const first = await claim(token)
    const second = await claim(token)
    expect(first.status).toBe(200)
    expect(second.status).toBe(200)
    expect((await json(second)).cards).toEqual({
      left: 1,
      lastClaimDate: TODAY,
    })
    expect(
      await queryAll(`SELECT id FROM makeup_cards WHERE user_id = 'u1'`),
    ).toHaveLength(1)

    setClock(() => Date.UTC(2026, 11, 16, 11, 30, 0))
    const nextDay = await claim(token, '2026-12-16')
    expect(nextDay.status).toBe(200)
    expect((await json(nextDay)).cards).toEqual({
      left: 2,
      lastClaimDate: '2026-12-16',
    })
    expect(
      await queryAll(`SELECT id FROM makeup_cards WHERE user_id = 'u1'`),
    ).toHaveLength(2)
  })

  it('C14 只剩 1 张，同时补两个不同的日子：只成功一个，剩 0', async () => {
    const token = await createSession('u1')
    const habit = await createHabit(token, '背单词')
    await seedCheckin(habit.id, 'u1', '2026-12-08')
    await enableMakeup(token, { task: '跑步' })
    await claim(token)
    const responses = await Promise.all([
      checkin(token, habit.id, '2026-12-13', true),
      checkin(token, habit.id, '2026-12-12', true),
    ])
    expect(responses.map((res) => res.status).sort()).toEqual([200, 400])
    const failed = responses.find((res) => res.status === 400)
    if (!failed) throw new Error('应当有一个失败')
    expect(await errorMessage(failed)).toBe('没有补打卡了')
    expect((await getHabits(token)).cards.left).toBe(0)
    const done = await queryAll(
      `SELECT id FROM habit_checkins
        WHERE habit_id = ? AND date IN ('2026-12-12', '2026-12-13')`,
      [habit.id],
    )
    expect(done).toHaveLength(1)
    const used = await cardsRows()
    expect(used.filter((row) => row.used_date !== null)).toHaveLength(1)
  })

  it('C15 同一个请求重发 5 次：只用 1 张', async () => {
    const token = await createSession('u1')
    const habit = await createHabit(token, '背单词')
    await seedCheckin(habit.id, 'u1', '2026-12-08')
    await enableMakeup(token, { task: '跑步' })
    await claim(token)
    for (let index = 0; index < 5; index += 1) {
      const res = await checkin(token, habit.id, YESTERDAY, true)
      expect(res.status).toBe(200)
    }
    expect((await getHabits(token)).cards.left).toBe(0)
    expect(
      await queryAll(
        `SELECT id FROM habit_checkins
          WHERE habit_id = ? AND date = ?`,
        [habit.id, YESTERDAY],
      ),
    ).toHaveLength(1)
    const used = await cardsRows()
    expect(used.filter((row) => row.used_date === YESTERDAY)).toHaveLength(1)
  })

  it('C15 同一个请求同时发 5 次：只用 1 张', async () => {
    const token = await createSession('u1')
    const habit = await createHabit(token, '背单词')
    await seedCheckin(habit.id, 'u1', '2026-12-08')
    await enableMakeup(token, { task: '跑步' })
    await claim(token)
    const responses = await Promise.all(
      Array.from({ length: 5 }, () =>
        checkin(token, habit.id, YESTERDAY, true),
      ),
    )
    for (const res of responses) expect(res.status).toBe(200)
    expect((await getHabits(token)).cards.left).toBe(0)
    expect(
      await queryAll(
        `SELECT id FROM habit_checkins
          WHERE habit_id = ? AND date = ?`,
        [habit.id, YESTERDAY],
      ),
    ).toHaveLength(1)
    const used = await cardsRows()
    expect(used.filter((row) => row.used_date === YESTERDAY)).toHaveLength(1)
  })

  it('用卡和写打卡记录一起成功：第二次写库失败也没关系，只有一次写入', async () => {
    const token = await createSession('u1')
    const habit = await createHabit(token, '背单词')
    await seedCheckin(habit.id, 'u1', '2026-12-08')
    await enableMakeup(token, { task: '跑步' })
    await claim(token)
    const res = await app.request(
      `${BASE}/api/habits/${habit.id}/checkins/${YESTERDAY}`,
      {
        method: 'PUT',
        headers: {
          cookie: cookie(token),
          origin: BASE,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ done: true, today: TODAY }),
      },
      testEnv({ DB: createFailNthBatchDb(2) }),
    )
    expect(res.status).toBe(200)
    const rows = await cardsRows()
    expect(rows[0]?.used_date).toBe(YESTERDAY)
    expect(
      await queryAll(
        `SELECT id FROM habit_checkins
          WHERE habit_id = ? AND date = ?`,
        [habit.id, YESTERDAY],
      ),
    ).toHaveLength(1)
  })
})

describe('补打卡的其他规则', () => {
  it('两个用户互相用不到、看不到对方的卡', async () => {
    const tokenA = await createSession('u1')
    const tokenB = await createSession('u2')
    await enableMakeup(tokenA, { task: '跑步' })
    await enableMakeup(tokenB, { task: '跑步' })
    const habitA = await createHabit(tokenA, 'A 的习惯')
    expect((await claim(tokenA)).status).toBe(200)
    expect((await getHabits(tokenA)).cards).toEqual({
      left: 1,
      lastClaimDate: TODAY,
    })
    expect((await getHabits(tokenB)).cards).toEqual({
      left: 0,
      lastClaimDate: null,
    })
    expect((await getHabits(tokenB)).habits).toEqual([])

    const crossCheckin = await checkin(tokenB, habitA.id, YESTERDAY, true)
    expect(crossCheckin.status).toBe(404)
    const crossCancel = await checkin(tokenB, habitA.id, TODAY, false)
    expect(crossCancel.status).toBe(404)
    expect((await getHabits(tokenA)).cards.left).toBe(1)
    expect((await cardsRows('u1'))).toHaveLength(1)
    expect((await cardsRows('u2'))).toHaveLength(0)

    expect((await claim(tokenB)).status).toBe(200)
    expect((await getHabits(tokenB)).cards.left).toBe(1)
    expect((await getHabits(tokenA)).cards.left).toBe(1)
  })

  it('设置保存与容错：坏值逐项退回默认；两样都没有拒绝；关掉再开还在', async () => {
    const token = await createSession('u1')
    const bad = await request('PATCH', '/api/prefs', token, {
      effects: {
        makeup: {
          on: true,
          task: '',
          minutes: 30,
          every: 0,
          reach: 7,
        },
      },
    })
    expect(bad.status).toBe(400)
    expect(await errorMessage(bad)).toBe(
      '两样都没有，就领不到补打卡了',
    )
    const tooLong = await request('PATCH', '/api/prefs', token, {
      effects: {
        makeup: {
          on: true,
          task: '字'.repeat(11),
          minutes: 30,
          every: 7,
          reach: 7,
        },
      },
    })
    expect(tooLong.status).toBe(400)
    const tooLongMessage = await errorMessage(tooLong)
    expect(tooLongMessage).toContain('最多 10 个字')
    expect(tooLongMessage).toContain('那件事')
    const newline = await request('PATCH', '/api/prefs', token, {
      effects: {
        makeup: {
          on: true,
          task: '第一行\n第二行',
          minutes: 30,
          every: 7,
          reach: 7,
        },
      },
    })
    expect(newline.status).toBe(400)
    expect(await errorMessage(newline)).toContain('不能换行')

    const saved = await request('PATCH', '/api/prefs', token, {
      effects: {
        makeup: {
          on: true,
          task: '  跑步 😀  ',
          minutes: 45,
          every: 14,
          reach: 30,
        },
      },
    })
    expect(saved.status).toBe(200)
    expect((await json<{ effects: { makeup: unknown } }>(saved)).effects.makeup)
      .toEqual({
        on: true,
        task: '跑步 😀',
        minutes: 45,
        every: 14,
        reach: 30,
      })
    expect((await claim(token)).status).toBe(200)
    await request('PATCH', '/api/prefs', token, {
      effects: {
        makeup: {
          on: false,
          task: '  跑步 😀  ',
          minutes: 45,
          every: 14,
          reach: 30,
        },
      },
    })
    // 关着不送、不领。
    expect((await claim(token)).status).toBe(400)
    expect(await errorMessage(await claim(token))).toBe('这个没有开')
    const habit = await createHabit(token, '背单词')
    expect((await checkin(token, habit.id, YESTERDAY, true)).status).toBe(
      200,
    )
    expect((await cardsRows())).toHaveLength(1)
    // 关掉再开，张数和设置都还在。
    await enableMakeup(token, {
      task: '跑步 😀',
      minutes: 45,
      every: 14,
      reach: 30,
    })
    const prefs = await request('GET', '/api/prefs', token)
    expect(
      (await json<{ effects: { makeup: unknown } }>(prefs)).effects.makeup,
    ).toEqual({
      on: true,
      task: '跑步 😀',
      minutes: 45,
      every: 14,
      reach: 30,
    })
    expect((await getHabits(token)).cards.left).toBe(1)
  })

  it('老用户从没存过 effects 读出来是没开；坏 JSON 里坏值逐项退回默认', async () => {
    const token = await createSession('u1')
    const fresh = await request('GET', '/api/prefs', token)
    expect(
      (await json<{ effects: { makeup: unknown } }>(fresh)).effects.makeup,
    ).toEqual(DEFAULT_MAKEUP)
    await execSql(
      `INSERT INTO user_prefs (user_id, effects) VALUES ('u1', ?)
       ON CONFLICT(user_id) DO UPDATE SET effects = excluded.effects`,
      [
      JSON.stringify({
        makeup: {
          on: 'yes',
          task: '字'.repeat(11),
          minutes: 15,
          every: 5,
          reach: 10,
        },
      }),
      ],
    )
    const bad = await request('GET', '/api/prefs', token)
    expect(
      (await json<{ effects: { makeup: unknown } }>(bad)).effects.makeup,
    ).toEqual(DEFAULT_MAKEUP)
    await execSql(
      `INSERT INTO user_prefs (user_id, effects) VALUES ('u1', ?)
       ON CONFLICT(user_id) DO UPDATE SET effects = excluded.effects`,
      [
      JSON.stringify({
        makeup: { on: true, task: '跑步', minutes: 10, every: 0, reach: 30 },
      }),
      ],
    )
    const good = await request('GET', '/api/prefs', token)
    expect(
      (await json<{ effects: { makeup: unknown } }>(good)).effects.makeup,
    ).toEqual({
      on: true,
      task: '跑步',
      minutes: 10,
      every: 0,
      reach: 30,
    })
    // 开着但没写那件事（every 不为 0 可以存），领卡回「这个没有开」。
    await request('PATCH', '/api/prefs', token, {
      effects: {
        makeup: { ...DEFAULT_MAKEUP, on: true, task: '', every: 7 },
      },
    })
    const noTask = await claim(token)
    expect(noTask.status).toBe(400)
    expect(await errorMessage(noTask)).toBe('这个没有开')
  })

  it('取消：昨天不用卡的照旧能取消；没开时昨天用卡的也还卡；更早没卡的 400', async () => {
    const token = await createSession('u1')
    const habit = await createHabit(token, '背单词')
    // 没开时补昨天一条，再取消。
    expect((await checkin(token, habit.id, YESTERDAY, true)).status).toBe(200)
    const offCancel = await checkin(token, habit.id, YESTERDAY, false)
    expect(offCancel.status).toBe(200)
    expect(
      await queryAll(`SELECT id FROM habit_checkins WHERE habit_id = ?`, [
        habit.id,
      ]),
    ).toHaveLength(0)

    // 开着时用卡补昨天，然后关掉再取消，卡还回来。
    await enableMakeup(token, { task: '跑步' })
    await claim(token)
    expect((await checkin(token, habit.id, YESTERDAY, true)).status).toBe(200)
    expect((await getHabits(token)).cards.left).toBe(0)
    await request('PATCH', '/api/prefs', token, {
      effects: {
        makeup: { ...DEFAULT_MAKEUP, on: false, task: '跑步' },
      },
    })
    const offReturn = await checkin(token, habit.id, YESTERDAY, false)
    expect(offReturn.status).toBe(200)
    expect(
      (await json<{ cards: MakeupCards }>(offReturn)).cards.left,
    ).toBe(1)
    // 开着时更早不是用卡补的，不能取消。
    await enableMakeup(token, { task: '跑步' })
    await seedCheckin(habit.id, 'u1', '2026-12-10')
    const oldCancel = await checkin(token, habit.id, '2026-12-10', false)
    expect(oldCancel.status).toBe(400)
    expect(
      await queryAll(
        `SELECT id FROM habit_checkins
          WHERE habit_id = ? AND date = '2026-12-10'`,
        [habit.id],
      ),
    ).toHaveLength(1)
  })

  it('没开时今天取消也把今天送的那张没用过的卡收回；用过的不动', async () => {
    const token = await createSession('u1')
    const habit = await createHabit(token, '背单词')
    await seedRange(habit.id, 'u1', '2026-12-09', YESTERDAY)
    await enableMakeup(token, { task: '跑步' })
    expect((await checkin(token, habit.id, TODAY, true)).status).toBe(200)
    expect((await getHabits(token)).cards.left).toBe(1)
    await request('PATCH', '/api/prefs', token, {
      effects: {
        makeup: { ...DEFAULT_MAKEUP, on: false, task: '跑步' },
      },
    })
    const cancel = await checkin(token, habit.id, TODAY, false)
    expect(cancel.status).toBe(200)
    expect((await json<{ cards: MakeupCards }>(cancel)).cards.left).toBe(0)
    expect(await cardsRows()).toHaveLength(0)
  })

  it('暂停、软删除、撤销不动卡；彻底删掉习惯后卡的两个习惯格置空、用过的不变回没用', async () => {
    const token = await createSession('u1')
    const habit = await createHabit(token, '背单词')
    await enableMakeup(token, { task: '跑步' })
    await claim(token)
    await seedCheckin(habit.id, 'u1', '2026-12-10')
    expect((await checkin(token, habit.id, '2026-12-12', true)).status).toBe(
      200,
    )
    // 用掉的那张卡：earned task, used on habit/12-12。另外再送一张未用的 streak 卡。
    // 直接插入一张今天这个习惯送的未用卡，验证彻底清除时还保留。
    await execSql(
      `INSERT INTO makeup_cards (
        id, user_id, source, earned_date, earned_habit_id, used_habit_id, used_date
      ) VALUES (?, 'u1', 'streak', ?, ?, NULL, NULL)`,
      [newUuidV7(), TODAY, habit.id],
    )
    // 暂停/删除/撤销都不动卡。
    expect(
      (
        await request('PATCH', `/api/habits/${habit.id}`, token, {
          status: 'paused',
        })
      ).status,
    ).toBe(200)
    expect(await cardsRows()).toHaveLength(2)
    expect((await request('DELETE', `/api/habits/${habit.id}`, token)).status)
      .toBe(200)
    expect(await cardsRows()).toHaveLength(2)
    expect(
      (await request('POST', `/api/habits/${habit.id}/restore`, token)).status,
    ).toBe(200)
    expect(await cardsRows()).toHaveLength(2)

    // 彻底删掉习惯（模拟 30 天清理）。
    await execSql(`DELETE FROM habits WHERE id = ?`, [habit.id])
    const rows = await cardsRows()
    expect(rows).toHaveLength(2)
    for (const row of rows) {
      expect(row.earned_habit_id).toBeNull()
      expect(row.used_habit_id).toBeNull()
    }
    expect(rows.find((row) => row.used_date === '2026-12-12')).toBeDefined()
    expect((await getHabits(token)).cards.left).toBe(1)
  })

  it('领卡 today 核对和打卡用同一个函数：日期不对回 400', async () => {
    const token = await createSession('u1')
    await enableMakeup(token, { task: '跑步' })
    for (const today of ['2026-12-17', '2026-12-13', '2026-2-3']) {
      const res = await claim(token, today)
      expect(res.status, today).toBe(400)
      expect(await errorMessage(res)).toBe(
        '手机的日期不对，看看时间设置',
      )
    }
  })

  it('GET /api/habits 的 recent 按世界时最近 32 天，从早到晚；dates 照旧', async () => {
    setClock(() => Date.UTC(2026, 11, 15, 11, 30, 0))
    const token = await createSession('u1')
    const habit = await createHabit(token, '背单词')
    await seedCheckin(habit.id, 'u1', '2026-11-13', '2026-11-13T10:00:00.000Z')
    await seedCheckin(habit.id, 'u1', '2026-11-14', '2026-11-14T10:00:00.000Z')
    await seedCheckin(habit.id, 'u1', '2026-12-14', '2026-12-14T23:00:00.000Z')
    await seedCheckin(habit.id, 'u1', '2026-12-15', '2026-12-15T01:00:00.000Z')
    // 晚于今天创建的旧日期，也在最近 32 天里按创建时间算。
    await seedCheckin(habit.id, 'u1', '2026-12-01', '2026-12-15T02:00:00.000Z')
    const body = await getHabits(token)
    expect(body.habits[0]?.dates).toEqual([
      '2026-11-13',
      '2026-11-14',
      '2026-12-01',
      '2026-12-14',
      '2026-12-15',
    ])
    expect(body.habits[0]?.recent).toEqual([
      { date: '2026-11-14', createdAt: '2026-11-14T10:00:00.000Z' },
      { date: '2026-12-01', createdAt: '2026-12-15T02:00:00.000Z' },
      { date: '2026-12-14', createdAt: '2026-12-14T23:00:00.000Z' },
      { date: '2026-12-15', createdAt: '2026-12-15T01:00:00.000Z' },
    ])
    expect(body.cards).toEqual({ left: 0, lastClaimDate: null })
  })
})

describe('补打卡的数据库约束与迁移', () => {
  it('0003 有数据的库跑 0004：旧数据一行不少，新表和约束都在', async () => {
    await dropAllTables()
    try {
      for (const name of [
        '0000_init',
        '0001_calendar_tables',
        '0002_push_channels_v2',
        '0003_habits',
      ]) {
        await runRawQueries(migrationQueries(name))
      }
      await insertUser('u-old', 'old_user')
      await execSql(
        `INSERT INTO user_prefs (user_id, effects)
         VALUES ('u-old', '{"strike":"marker"}')`,
      )
      await execSql(
        `INSERT INTO habits (id, user_id, name)
         VALUES ('h-old', 'u-old', '旧习惯')`,
      )
      await execSql(
        `INSERT INTO habit_checkins (id, habit_id, user_id, date)
         VALUES ('c-old', 'h-old', 'u-old', '2026-12-14')`,
      )
      const oldTables = ['users', 'user_prefs', 'habits', 'habit_checkins']
      const before = new Map<string, { columns: unknown[]; rows: unknown[] }>()
      for (const table of oldTables) {
        before.set(table, {
          columns: await queryAll(`PRAGMA table_info("${table}")`),
          rows: await queryAll(`SELECT * FROM "${table}" ORDER BY 1`),
        })
      }
      await runRawQueries(migrationQueries('0004_makeup_cards'))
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

      // task 每人每天最多 1 张。
      await execSql(
        `INSERT INTO makeup_cards (
          id, user_id, source, earned_date
        ) VALUES ('m1', 'u-old', 'task', '2026-12-15')`,
      )
      await expect(
        execSql(
          `INSERT INTO makeup_cards (
            id, user_id, source, earned_date
          ) VALUES ('m2', 'u-old', 'task', '2026-12-15')`,
        ),
      ).rejects.toThrow()
      await execSql(
        `INSERT INTO makeup_cards (
          id, user_id, source, earned_date
        ) VALUES ('m3', 'u-old', 'task', '2026-12-16')`,
      )

      // streak 每个习惯每天最多 1 张。
      await execSql(
        `INSERT INTO makeup_cards (
          id, user_id, source, earned_date, earned_habit_id
        ) VALUES ('s1', 'u-old', 'streak', '2026-12-15', 'h-old')`,
      )
      await expect(
        execSql(
          `INSERT INTO makeup_cards (
            id, user_id, source, earned_date, earned_habit_id
          ) VALUES ('s2', 'u-old', 'streak', '2026-12-15', 'h-old')`,
        ),
      ).rejects.toThrow()

      // 同一个习惯同一天最多用 1 张。
      await execSql(
        `UPDATE makeup_cards
            SET used_habit_id = 'h-old', used_date = '2026-12-14'
          WHERE id = 'm1'`,
      )
      await expect(
        execSql(
          `UPDATE makeup_cards
              SET used_habit_id = 'h-old', used_date = '2026-12-14'
            WHERE id = 'm3'`,
        ),
      ).rejects.toThrow()

      // 习惯彻底清掉时两个习惯列置空，used_date 不动。
      await execSql(
        `UPDATE makeup_cards
            SET used_habit_id = 'h-old', used_date = '2026-12-13'
          WHERE id = 's1'`,
      )
      await execSql(`DELETE FROM habits WHERE id = 'h-old'`)
      const cards = await queryAll<{
        id: string
        earned_habit_id: string | null
        used_habit_id: string | null
        used_date: string | null
      }>(
        `SELECT id, earned_habit_id, used_habit_id, used_date
           FROM makeup_cards ORDER BY id`,
      )
      expect(cards.find((row) => row.id === 's1')).toMatchObject({
        earned_habit_id: null,
        used_habit_id: null,
        used_date: '2026-12-13',
      })

      // 删除用户级联删卡。
      await execSql(`DELETE FROM users WHERE id = 'u-old'`)
      expect(
        await queryAll(`SELECT id FROM makeup_cards`),
      ).toHaveLength(0)
    } finally {
      await dropAllTables()
    }
  })
})

describe('打卡性能量一次', () => {
  it('10 个习惯、每个 3 年记录：打卡请求的查询数、用时', async () => {
    const token = await createSession('u1')
    await enableMakeup(token, { task: '跑步' })
    const habitIds: string[] = []
    for (let index = 0; index < 10; index += 1) {
      const habit = await createHabit(token, `习惯${index}`)
      habitIds.push(habit.id)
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
    const counter = { prepare: 0, bind: 0, exec: 0, batch: 0 }
    const started = performance.now()
    const res = await app.request(
      `${BASE}/api/habits/${habitIds[0]}/checkins/${TODAY}`,
      {
        method: 'PUT',
        headers: {
          cookie: cookie(token),
          origin: BASE,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ done: true, today: TODAY }),
      },
      testEnv({ DB: createCountingDb(counter) }),
    )
    const elapsedMs = performance.now() - started
    expect(res.status).toBe(200)
    const body = await json<{ awarded: boolean; cards: MakeupCards }>(res)
    expect(body.cards.left).toBe(0)
    console.log(
      `makeup checkin perf: elapsedMs=${elapsedMs.toFixed(1)} prepare=${counter.prepare} exec=${counter.exec} batch=${counter.batch} bind=${counter.bind}`,
    )
    expect(counter.batch).toBe(1)
    expect(counter.prepare).toBeLessThanOrEqual(10)
    expect(counter.exec).toBeLessThanOrEqual(6)
  })
})
