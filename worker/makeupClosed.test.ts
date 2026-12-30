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
  execSql,
  insertUser,
  prepareDatabase,
  queryAll,
} from './platform/test-utils.ts'
import {
  DEFAULT_MAKEUP,
  MAKEUP_TASK_OPEN,
  type HabitDto,
  type MakeupCards,
  type MakeupSettings,
} from '../shared/schemas/index.ts'

const PEPPER = 'p'.repeat(43)
const BASE = 'https://example.com'
const NOW = Date.UTC(2026, 11, 15, 11, 30, 0)
const TODAY = '2026-12-15'
const CLOSED_MESSAGE = '现在先靠坚持打卡送卡'

function testEnv(): Env {
  return {
    ...(env as unknown as Record<string, unknown>),
    SESSION_PEPPER: PEPPER,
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
  if (method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS') {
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

async function createHabit(token: string, name: string): Promise<HabitDto> {
  const res = await request('POST', '/api/habits', token, {
    id: crypto.randomUUID(),
    name,
  })
  expect(res.status).toBe(201)
  return (await json<{ habit: HabitDto }>(res)).habit
}

async function claim(token: string, today: string = TODAY): Promise<Response> {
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
): Promise<void> {
  await execSql(
    `INSERT INTO habit_checkins (id, habit_id, user_id, date, created_at)
     VALUES (?, ?, ?, ?, ?)`,
    [newUuidV7(), habitId, userId, date, `${TODAY}T00:00:00.000Z`],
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

async function cardsRows(): Promise<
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
       FROM makeup_cards WHERE user_id = 'u1' ORDER BY earned_date, id`,
  )
}

async function seedMakeup(stored: Partial<MakeupSettings>): Promise<void> {
  await execSql(
    `INSERT INTO user_prefs (user_id, effects) VALUES ('u1', ?)
     ON CONFLICT(user_id) DO UPDATE SET effects = excluded.effects`,
    [JSON.stringify({ makeup: stored })],
  )
}

async function rawMakeup(): Promise<MakeupSettings> {
  const rows = await queryAll<{ effects: string }>(
    `SELECT effects FROM user_prefs WHERE user_id = 'u1'`,
  )
  const parsed = JSON.parse(rows[0]?.effects ?? '{}') as {
    makeup?: MakeupSettings
  }
  return parsed.makeup as MakeupSettings
}

beforeEach(async () => {
  await prepareDatabase()
  setClock(() => NOW)
  await insertUser('u1', 'xiaoman')
})

afterEach(() => {
  resetClock()
})

describe('关起「自己挣」、只留「坚持送」', () => {
  it('关着时领卡接口回 400「现在先靠坚持打卡送卡」，不写卡', async () => {
    expect(MAKEUP_TASK_OPEN).toBe(false)
    const token = await createSession('u1')
    const saved = await request('PATCH', '/api/prefs', token, {
      effects: {
        makeup: { ...DEFAULT_MAKEUP, on: true, task: '跑步' },
      },
    })
    expect(saved.status).toBe(200)
    const res = await claim(token)
    expect(res.status).toBe(400)
    expect(await errorMessage(res)).toBe(CLOSED_MESSAGE)
    expect(await cardsRows()).toHaveLength(0)
    const again = await claim(token)
    expect(again.status).toBe(400)
    expect(await errorMessage(again)).toBe(CLOSED_MESSAGE)
    expect((await getHabits(token)).cards).toEqual({
      left: 0,
      lastClaimDate: null,
    })
  })

  it('以前存的「不送」当 7 天：读出来是 7，连打满 7 天真的送卡', async () => {
    const token = await createSession('u1')
    await seedMakeup({
      on: true,
      task: '旧事',
      minutes: 45,
      every: 0,
      reach: 7,
    })
    const prefs = await request('GET', '/api/prefs', token)
    expect(prefs.status).toBe(200)
    expect(
      (await json<{ effects: { makeup: MakeupSettings } }>(prefs)).effects
        .makeup,
    ).toEqual({
      on: true,
      task: '旧事',
      minutes: 45,
      every: 7,
      reach: 7,
    })

    const habit = await createHabit(token, '阅读')
    await seedRange(habit.id, 'u1', '2026-12-09', '2026-12-14')
    expect(await cardsRows()).toHaveLength(0)
    const today = await checkin(token, habit.id, TODAY, true)
    expect(today.status).toBe(200)
    const body = await json<{ awarded: boolean; cards: MakeupCards }>(today)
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

  it('存过的「那件事」和多久改别的设置时原样留在库里，改能补多久也不清掉', async () => {
    const token = await createSession('u1')
    await seedMakeup({
      on: true,
      task: '跑步',
      minutes: 45,
      every: 0,
      reach: 7,
    })
    // 改别的偏好（不带 makeup）：库里那件事、多久和原来存的不送都原样留着。
    const other = await request('PATCH', '/api/prefs', token, {
      effects: { strike: 'marker' },
    })
    expect(other.status).toBe(200)
    expect(
      (await json<{ effects: { makeup: MakeupSettings } }>(other)).effects
        .makeup,
    ).toEqual({
      on: true,
      task: '跑步',
      minutes: 45,
      every: 7,
      reach: 7,
    })
    expect(await rawMakeup()).toEqual({
      on: true,
      task: '跑步',
      minutes: 45,
      every: 0,
      reach: 7,
    })

    // 像设置弹窗那样把读出来的设置改了「能补多久」再整份存回去。
    const got = await request('GET', '/api/prefs', token)
    const makeup = (
      await json<{ effects: { makeup: MakeupSettings } }>(got)
    ).effects.makeup
    const reachChanged = await request('PATCH', '/api/prefs', token, {
      effects: { makeup: { ...makeup, reach: 30 } },
    })
    expect(reachChanged.status).toBe(200)
    expect(
      (await json<{ effects: { makeup: MakeupSettings } }>(reachChanged))
        .effects.makeup,
    ).toEqual({
      on: true,
      task: '跑步',
      minutes: 45,
      every: 7,
      reach: 30,
    })
    expect(await rawMakeup()).toMatchObject({
      on: true,
      task: '跑步',
      minutes: 45,
      reach: 30,
    })
  })

  it('以前「做完了」领的卡照常显示、能用来补、取消后能还', async () => {
    const token = await createSession('u1')
    await seedMakeup({
      on: true,
      task: '旧事',
      minutes: 30,
      every: 7,
      reach: 7,
    })
    const habit = await createHabit(token, '背单词')
    await seedCheckin(habit.id, 'u1', '2026-12-10')
    await execSql(
      `INSERT INTO makeup_cards (
        id, user_id, source, earned_date,
        earned_habit_id, used_habit_id, used_date
      ) VALUES (?, 'u1', 'task', '2026-12-14', NULL, NULL, NULL)`,
      [newUuidV7()],
    )
    expect((await getHabits(token)).cards).toEqual({
      left: 1,
      lastClaimDate: '2026-12-14',
    })
    // 关着时领不了新卡，但旧卡照常能用。
    expect((await claim(token)).status).toBe(400)
    expect(await cardsRows()).toHaveLength(1)
    const filled = await checkin(token, habit.id, '2026-12-12', true)
    expect(filled.status).toBe(200)
    expect((await json<{ cards: MakeupCards }>(filled)).cards.left).toBe(0)
    expect((await cardsRows())[0]).toMatchObject({
      source: 'task',
      used_habit_id: habit.id,
      used_date: '2026-12-12',
    })
    const cancelled = await checkin(token, habit.id, '2026-12-12', false)
    expect(cancelled.status).toBe(200)
    expect(
      (await json<{ cards: MakeupCards }>(cancelled)).cards.left,
    ).toBe(1)
    expect((await cardsRows())[0]).toMatchObject({
      source: 'task',
      used_habit_id: null,
      used_date: null,
    })
    expect(
      await queryAll(
        `SELECT id FROM habit_checkins
          WHERE habit_id = ? AND date = '2026-12-12'`,
        [habit.id],
      ),
    ).toHaveLength(0)
  })
})
