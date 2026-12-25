import { env } from 'cloudflare:test'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  DEFAULT_CALENDAR,
  DEFAULT_EFFECTS,
  DEFAULT_NOTIFY,
  DEFAULT_THEME,
} from '../shared/schemas/index.ts'
import app from './index.ts'
import { hashPassword } from './auth/password.ts'
import {
  generateSessionToken,
  hashSessionToken,
  sessionCookieName,
} from './auth/session.ts'
import { resetClock, setClock } from './platform/clock.ts'
import {
  execSql,
  insertUser,
  prepareDatabase,
  queryAll,
} from './platform/test-utils.ts'

const PEPPER = 'p'.repeat(43)
const SETUP_TOKEN = 'setup-token-prefs'
const PASSWORD = 'correct horse battery'
const BASE = 'https://example.com'
const NOW = Date.UTC(2026, 11, 15, 4, 0, 0)

function testEnv(): Env {
  return {
    ...(env as unknown as Record<string, unknown>),
    SESSION_PEPPER: PEPPER,
    SETUP_TOKEN,
  } as Env
}

function cookieHeader(token: string): string {
  return `${sessionCookieName(new URL(BASE))}=${token}`
}

async function createSession(userId: string): Promise<string> {
  const token = generateSessionToken()
  const tokenHash = await hashSessionToken(PEPPER, token)
  await execSql(
    `INSERT INTO sessions (id, user_id, token_hash, expires_at, last_seen_at)
     VALUES (?, ?, ?, ?, ?)`,
    [
      `s-${userId}-${token.slice(0, 8)}`,
      userId,
      tokenHash,
      '2030-01-01T00:00:00.000Z',
      '2026-12-15T00:00:00.000Z',
    ],
  )
  return token
}

async function insertPasswordUser(
  id: string,
  username: string,
  role: 'admin' | 'user' = 'user',
): Promise<void> {
  const hash = await hashPassword(PASSWORD)
  await execSql(
    `INSERT INTO users (
      id, username, nickname, password_hash, password_salt,
      password_iterations, role
    ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [id, username, username, hash.hash, hash.salt, hash.iterations, role],
  )
}

async function request(
  method: string,
  path: string,
  body?: unknown,
  headers: Record<string, string> = {},
): Promise<Response> {
  const init: RequestInit = { method, headers: { ...headers } }
  if (body !== undefined) {
    init.headers = {
      'content-type': 'application/json',
      origin: BASE,
      ...headers,
    }
    init.body = JSON.stringify(body)
  }
  return app.request(`${BASE}${path}`, init, testEnv())
}

async function json<T = Record<string, unknown>>(res: Response): Promise<T> {
  return (await res.json()) as T
}

const DEFAULT_CLIENT_PREFS = {
  theme: DEFAULT_THEME,
  effects: DEFAULT_EFFECTS,
  notify: DEFAULT_NOTIFY,
  calendar: { customTimes: [], customDates: [] },
}

beforeEach(async () => {
  await prepareDatabase()
  setClock(() => NOW)
  await insertPasswordUser('u1', 'alice')
  await insertPasswordUser('u2', 'bob')
  await insertUser('u3', 'carol')
})

afterEach(() => {
  resetClock()
})

describe('偏好接口权限与形状', () => {
  it('未登录访问 GET / PATCH /api/prefs 返回 401', async () => {
    const getRes = await request('GET', '/api/prefs')
    expect(getRes.status).toBe(401)
    expect(await json(getRes)).toMatchObject({
      error: { code: 'UNAUTHORIZED' },
    })
    const patchRes = await request('PATCH', '/api/prefs', {
      theme: DEFAULT_THEME,
    })
    expect(patchRes.status).toBe(401)
  })

  it('没有这一行时 GET 返回补好的默认值', async () => {
    const token = await createSession('u1')
    const res = await request('GET', '/api/prefs', undefined, {
      cookie: cookieHeader(token),
    })
    expect(res.status).toBe(200)
    expect(await json(res)).toEqual(DEFAULT_CLIENT_PREFS)
  })

  it('Origin 不对时 403，多余字段、空请求 400', async () => {
    const token = await createSession('u1')
    const ck = { cookie: cookieHeader(token) }
    const wrongOrigin = await app.request(
      `${BASE}/api/prefs`,
      {
        method: 'PATCH',
        headers: {
          'content-type': 'application/json',
          origin: 'https://evil.example',
          ...ck,
        },
        body: JSON.stringify({ theme: DEFAULT_THEME }),
      },
      testEnv(),
    )
    expect(wrongOrigin.status).toBe(403)

    expect((await request('PATCH', '/api/prefs', {}, ck)).status).toBe(400)
    expect(
      (
        await request(
          'PATCH',
          '/api/prefs',
          { theme: DEFAULT_THEME, extra: true },
          ck,
        )
      ).status,
    ).toBe(400)
    expect(
      (
        await request(
          'PATCH',
          '/api/prefs',
          { theme: { ...DEFAULT_THEME, extra: true } },
          ck,
        )
      ).status,
    ).toBe(400)
    expect(
      (
        await request(
          'PATCH',
          '/api/prefs',
          { effects: {} },
          ck,
        )
      ).status,
    ).toBe(400)
    expect(
      (
        await request(
          'PATCH',
          '/api/prefs',
          { notify: {} },
          ck,
        )
      ).status,
    ).toBe(400)
  })

  it('甲改偏好不影响乙；请求里塞 userId 是 400', async () => {
    const tokenA = await createSession('u1')
    const tokenB = await createSession('u2')
    const ckA = { cookie: cookieHeader(tokenA) }
    const ckB = { cookie: cookieHeader(tokenB) }
    const patchA = await request(
      'PATCH',
      '/api/prefs',
      { theme: { v: 1, marker: 'pink', base: 'dark' }, effects: { noteFlat: true } },
      ckA,
    )
    expect(patchA.status).toBe(200)
    const a = await json<typeof DEFAULT_CLIENT_PREFS>(patchA)
    expect(a.theme).toEqual({ v: 1, marker: 'pink', base: 'dark' })
    expect(a.effects).toEqual({
      ...DEFAULT_EFFECTS,
      noteFlat: true,
    })

    const getB = await request('GET', '/api/prefs', undefined, ckB)
    expect(await json(getB)).toEqual(DEFAULT_CLIENT_PREFS)

    const sneaky = await request(
      'PATCH',
      '/api/prefs',
      {
        userId: 'u2',
        theme: { v: 1, marker: 'green', base: 'light' },
      },
      ckA,
    )
    expect(sneaky.status).toBe(400)
    const bAfter = await request('GET', '/api/prefs', undefined, ckB)
    expect(await json(bAfter)).toEqual(DEFAULT_CLIENT_PREFS)
    const aAfter = await request('GET', '/api/prefs', undefined, ckA)
    expect((await json<typeof DEFAULT_CLIENT_PREFS>(aAfter)).theme).toEqual({
      v: 1,
      marker: 'pink',
      base: 'dark',
    })
  })
})

describe('只改带了的内容', () => {
  it('PATCH 只动带了的列和 updated_at，其他列和同列其他内容原样保留', async () => {
    const nav = ['today', 'calendar', 'me']
    const periodItems = {
      flow: false,
      pain: true,
      symptoms: true,
      moods: false,
      discharge: true,
      intimacy: true,
      note: false,
    }
    const calendar = {
      showPeriodDots: false,
      showOffWeekCourses: true,
      weekNumberMode: 'teaching',
      customTimes: ['08:25'],
      customDates: [{ n: 3, unit: 'week' }],
    }
    const notifyWithExtras = {
      ...DEFAULT_NOTIFY,
      master: false,
      summary: { enabled: true, time: '08:15' },
    }
    await execSql(
      `INSERT INTO user_prefs (
        user_id, theme, nav, notify, period_items, calendar, effects, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        'u1',
        JSON.stringify({ v: 1, marker: 'green', base: 'light' }),
        JSON.stringify(nav),
        JSON.stringify(notifyWithExtras),
        JSON.stringify(periodItems),
        JSON.stringify(calendar),
        JSON.stringify({
          strike: 'marker',
          monthTurn: 'slide',
          noteFlat: true,
        }),
        '2020-01-01T00:00:00.000Z',
      ],
    )
    const token = await createSession('u1')
    const ck = { cookie: cookieHeader(token) }
    const res = await request(
      'PATCH',
      '/api/prefs',
      {
        effects: { strike: 'pen' },
        calendar: { customTimes: ['09:30', '07:00'] },
        notify: { habit: { enabled: false, time: '22:00' } },
      },
      ck,
    )
    expect(res.status).toBe(200)
    const body = await json<typeof DEFAULT_CLIENT_PREFS>(res)
    expect(body.theme).toEqual({ v: 1, marker: 'green', base: 'light' })
    expect(body.effects).toEqual({
      ...DEFAULT_EFFECTS,
      strike: 'pen',
      monthTurn: 'slide',
      noteFlat: true,
    })
    expect(body.calendar).toEqual({
      customTimes: ['07:00', '09:30'],
      customDates: [{ n: 3, unit: 'week' }],
    })
    expect(body.notify.master).toBe(false)
    expect(body.notify.summary).toEqual({ enabled: true, time: '08:15' })
    expect(body.notify.habit).toEqual({ enabled: false, time: '22:00' })
    expect(body.notify.period).toEqual(DEFAULT_NOTIFY.period)

    const rows = await queryAll<{
      theme: string
      nav: string
      notify: string
      period_items: string
      calendar: string
      effects: string
      updated_at: string
    }>(`SELECT * FROM user_prefs WHERE user_id = 'u1'`)
    expect(rows).toHaveLength(1)
    expect(rows[0].nav).toBe(JSON.stringify(nav))
    expect(rows[0].period_items).toBe(JSON.stringify(periodItems))
    const storedCalendar = JSON.parse(rows[0].calendar) as typeof calendar
    expect(storedCalendar).toEqual({
      ...calendar,
      customTimes: ['07:00', '09:30'],
    })
    expect(rows[0].updated_at).toBe(new Date(NOW).toISOString())
    expect(JSON.parse(rows[0].theme)).toEqual({
      v: 1,
      marker: 'green',
      base: 'light',
    })
  })

  it('新建行时只写带了的列，没带的列保持 NULL', async () => {
    const token = await createSession('u1')
    const ck = { cookie: cookieHeader(token) }
    const res = await request(
      'PATCH',
      '/api/prefs',
      {
        effects: { strike: 'marker', monthTurn: 'slide' },
        notify: { master: false },
      },
      ck,
    )
    expect(res.status).toBe(200)
    const rows = await queryAll<{
      theme: string | null
      nav: string | null
      notify: string | null
      period_items: string | null
      calendar: string | null
      effects: string | null
    }>(`SELECT * FROM user_prefs WHERE user_id = 'u1'`)
    expect(rows).toHaveLength(1)
    expect(rows[0].theme).toBeNull()
    expect(rows[0].nav).toBeNull()
    expect(rows[0].period_items).toBeNull()
    expect(rows[0].calendar).toBeNull()
    expect(JSON.parse(rows[0].effects ?? 'null')).toEqual({
      ...DEFAULT_EFFECTS,
      strike: 'marker',
      monthTurn: 'slide',
    })
    const storedNotify = JSON.parse(rows[0].notify ?? 'null') as typeof DEFAULT_NOTIFY
    expect(storedNotify.master).toBe(false)
    expect(storedNotify.summary).toEqual(DEFAULT_NOTIFY.summary)
  })

  it('坏 JSON 能读成默认值，也能在默认值上合并保存', async () => {
    await execSql(
      `INSERT INTO user_prefs (user_id, theme, notify, calendar, effects)
       VALUES ('u1', '{bad', '{bad', '{bad', '{bad')`,
    )
    const token = await createSession('u1')
    const ck = { cookie: cookieHeader(token) }
    const got = await request('GET', '/api/prefs', undefined, ck)
    expect(got.status).toBe(200)
    expect(await json(got)).toEqual(DEFAULT_CLIENT_PREFS)

    const patched = await request(
      'PATCH',
      '/api/prefs',
      {
        effects: { noteFlat: true },
        notify: { summary: { enabled: true, time: '09:00' } },
        calendar: { customTimes: ['08:25'] },
      },
      ck,
    )
    expect(patched.status).toBe(200)
    const body = await json<typeof DEFAULT_CLIENT_PREFS>(patched)
    expect(body.effects).toEqual({
      ...DEFAULT_EFFECTS,
      noteFlat: true,
    })
    expect(body.notify).toEqual({
      ...DEFAULT_NOTIFY,
      summary: { enabled: true, time: '09:00' },
    })
    expect(body.calendar).toEqual({
      customTimes: ['08:25'],
      customDates: [],
    })
    expect(body.theme).toEqual(DEFAULT_THEME)

    const rows = await queryAll<{ calendar: string }>(
      `SELECT calendar FROM user_prefs WHERE user_id = 'u1'`,
    )
    const stored = JSON.parse(rows[0].calendar) as typeof DEFAULT_CALENDAR
    expect(stored).toEqual({ ...DEFAULT_CALENDAR, customTimes: ['08:25'] })
  })
})

describe('customDates 偏好', () => {
  it('customTimes 和 customDates 只带一个时另一个原样保留；两个都不带 400', async () => {
    const token = await createSession('u1')
    const ck = { cookie: cookieHeader(token) }
    const first = await request(
      'PATCH',
      '/api/prefs',
      { calendar: { customTimes: ['08:25'] } },
      ck,
    )
    expect(first.status).toBe(200)
    expect((await json<typeof DEFAULT_CLIENT_PREFS>(first)).calendar).toEqual({
      customTimes: ['08:25'],
      customDates: [],
    })
    const second = await request(
      'PATCH',
      '/api/prefs',
      { calendar: { customDates: [{ n: 2, unit: 'week' }] } },
      ck,
    )
    expect(second.status).toBe(200)
    expect((await json<typeof DEFAULT_CLIENT_PREFS>(second)).calendar).toEqual({
      customTimes: ['08:25'],
      customDates: [{ n: 2, unit: 'week' }],
    })
    const third = await request(
      'PATCH',
      '/api/prefs',
      { calendar: { customTimes: ['09:30'] } },
      ck,
    )
    expect(third.status).toBe(200)
    expect((await json<typeof DEFAULT_CLIENT_PREFS>(third)).calendar).toEqual({
      customTimes: ['09:30'],
      customDates: [{ n: 2, unit: 'week' }],
    })
    expect(
      (await request('PATCH', '/api/prefs', { calendar: {} }, ck)).status,
    ).toBe(400)
    expect(
      (
        await request(
          'PATCH',
          '/api/prefs',
          { calendar: { customDates: [{ n: 1, unit: 'day' }] } },
          ck,
        )
      ).status,
    ).toBe(400)
  })
})

describe('提醒文字', () => {
  const keys = [
    ['summary', { enabled: true, time: '07:30' }],
    ['habit', { enabled: true, time: '21:00' }],
    ['deadline', { enabled: true, daysBefore: 1, time: '20:00' }],
    ['itemReminder', { enabled: true }],
    ['period', { enabled: true, daysBefore: 2 }],
  ] as const

  it('五条各自都拦词，提示能看懂的中文', async () => {
    const token = await createSession('u1')
    const ck = { cookie: cookieHeader(token) }
    for (const [key, value] of keys) {
      for (const bad of ['月 经', '月经', '经期', '生理期', '姨妈', '排卵', '易孕']) {
        const res = await request(
          'PATCH',
          '/api/prefs',
          { notify: { [key]: { ...value, text: `今天${bad}` } } },
          ck,
        )
        expect(res.status, `${key} ${bad}`).toBe(400)
        const body = await json<{ error: { code: string; message: string } }>(res)
        expect(body.error.code).toBe('INVALID_INPUT')
        expect(body.error.message).toContain('换个说法吧')
      }
    }
  })

  it('五条各自都拦超长和换行', async () => {
    const token = await createSession('u1')
    const ck = { cookie: cookieHeader(token) }
    for (const [key, value] of keys) {
      const tooLong = await request(
        'PATCH',
        '/api/prefs',
        { notify: { [key]: { ...value, text: 'a'.repeat(41) } } },
        ck,
      )
      expect(tooLong.status, key).toBe(400)
      expect(
        (await json<{ error: { message: string } }>(tooLong)).error.message,
      ).toContain('40')
      const newline = await request(
        'PATCH',
        '/api/prefs',
        { notify: { [key]: { ...value, text: '第一行\n第二行' } } },
        ck,
      )
      expect(newline.status, key).toBe(400)
      expect(
        (await json<{ error: { message: string } }>(newline)).error.message,
      ).toContain('换行')
    }
  })

  it('刚好 40 字可以；空、空白和默认文字都当作没写过；不带 text 就是清掉', async () => {
    const token = await createSession('u1')
    const ck = { cookie: cookieHeader(token) }
    const forty = await request(
      'PATCH',
      '/api/prefs',
      { notify: { summary: { enabled: true, time: '07:30', text: 'a'.repeat(40) } } },
      ck,
    )
    expect(forty.status).toBe(200)
    expect((await json<typeof DEFAULT_CLIENT_PREFS>(forty)).notify.summary).toEqual({
      enabled: true,
      time: '07:30',
      text: 'a'.repeat(40),
    })

    const cleaned = await request(
      'PATCH',
      '/api/prefs',
      { notify: { summary: { enabled: true, time: '07:30', text: ' 今天：{今天的安排} ' } } },
      ck,
    )
    expect(cleaned.status).toBe(200)
    const noText = (await json<typeof DEFAULT_CLIENT_PREFS>(cleaned)).notify.summary
    expect(noText).toEqual({ enabled: true, time: '07:30' })
    expect('text' in noText).toBe(false)

    await request(
      'PATCH',
      '/api/prefs',
      { notify: { habit: { enabled: true, time: '21:00', text: ' 新文字 ' } } },
      ck,
    )
    const cleared = await request(
      'PATCH',
      '/api/prefs',
      { notify: { habit: { enabled: false, time: '21:00' } } },
      ck,
    )
    expect((await json<typeof DEFAULT_CLIENT_PREFS>(cleared)).notify.habit).toEqual({
      enabled: false,
      time: '21:00',
    })
  })

  it('带了的条目整条替换，没带的不动', async () => {
    const token = await createSession('u1')
    const ck = { cookie: cookieHeader(token) }
    await request(
      'PATCH',
      '/api/prefs',
      {
        notify: {
          summary: { enabled: true, time: '07:30', text: '早' },
          wish: { enabled: true, kinds: ['modern'] },
        },
      },
      ck,
    )
    const res = await request(
      'PATCH',
      '/api/prefs',
      {
        notify: {
          summary: { enabled: false, time: '08:00' },
        },
      },
      ck,
    )
    const body = await json<typeof DEFAULT_CLIENT_PREFS>(res)
    expect(body.notify.summary).toEqual({ enabled: false, time: '08:00' })
    expect(body.notify.wish).toEqual({ enabled: true, kinds: ['modern'] })
    expect(body.notify.deadline).toEqual(DEFAULT_NOTIFY.deadline)
  })

  it('五条提醒不带 text 时都清掉旧文字', async () => {
    const token = await createSession('u1')
    const ck = { cookie: cookieHeader(token) }
    for (const [key, value] of keys) {
      const saved = await request(
        'PATCH',
        '/api/prefs',
        { notify: { [key]: { ...value, text: `旧文字${key}` } } },
        ck,
      )
      expect(saved.status, key).toBe(200)
      expect(
        (await json<typeof DEFAULT_CLIENT_PREFS>(saved)).notify[key],
      ).toEqual({ ...value, text: `旧文字${key}` })

      const cleared = await request(
        'PATCH',
        '/api/prefs',
        { notify: { [key]: value } },
        ck,
      )
      expect(cleared.status, key).toBe(200)
      const item = (await json<typeof DEFAULT_CLIENT_PREFS>(cleared)).notify[
        key
      ] as Record<string, unknown>
      expect(item, key).toEqual(value)
      expect('text' in item, key).toBe(false)
    }
  })
})

describe('me / login / setup 返回 prefs', () => {
  it('me、login 没存过时 prefs 是 null，存过是存的值', async () => {
    const token = await createSession('u1')
    const ck = { cookie: cookieHeader(token) }
    const meBefore = await json<{ prefs: unknown }>(
      await request('GET', '/api/auth/me', undefined, ck),
    )
    expect(meBefore.prefs).toEqual({ theme: null, effects: null })

    const loginBefore = await request('POST', '/api/auth/login', {
      username: 'alice',
      password: PASSWORD,
    })
    expect(loginBefore.status).toBe(200)
    expect(await json(loginBefore)).toMatchObject({
      user: { username: 'alice' },
      prefs: { theme: null, effects: null },
    })

    await request(
      'PATCH',
      '/api/prefs',
      {
        theme: { v: 1, marker: 'blue', base: 'dark' },
        effects: { noteFlat: true },
      },
      ck,
    )
    const meAfter = await json<{ prefs: unknown }>(
      await request('GET', '/api/auth/me', undefined, ck),
    )
    expect(meAfter.prefs).toEqual({
      theme: { v: 1, marker: 'blue', base: 'dark' },
      effects: { ...DEFAULT_EFFECTS, noteFlat: true },
    })
    const loginAfter = await request('POST', '/api/auth/login', {
      username: 'alice',
      password: PASSWORD,
    })
    expect(await loginAfter.json()).toMatchObject({
      prefs: {
        theme: { v: 1, marker: 'blue', base: 'dark' },
        effects: { ...DEFAULT_EFFECTS, noteFlat: true },
      },
    })
  })

  it('只存过一组时另一组仍是 null', async () => {
    const token = await createSession('u1')
    const ck = { cookie: cookieHeader(token) }
    await request(
      'PATCH',
      '/api/prefs',
      { theme: { v: 1, marker: 'green', base: 'light' } },
      ck,
    )
    const me = await json<{ prefs: unknown }>(
      await request('GET', '/api/auth/me', undefined, ck),
    )
    expect(me.prefs).toEqual({
      theme: { v: 1, marker: 'green', base: 'light' },
      effects: null,
    })
  })

  it('setup 返回 prefs 为 null；登录失败返回和以前一样', async () => {
    await prepareDatabase()
    const setupRes = await request('POST', '/api/setup', {
      setupToken: SETUP_TOKEN,
      username: 'newadmin',
      password: 'new-admin-password',
    })
    expect(setupRes.status).toBe(201)
    const setupBody = await json<{ prefs: unknown }>(setupRes)
    expect(setupBody.prefs).toEqual({ theme: null, effects: null })

    const loginWrong = await request('POST', '/api/auth/login', {
      username: 'newadmin',
      password: 'wrong-password',
    })
    expect(loginWrong.status).toBe(401)
    expect(await loginWrong.json()).toEqual({
      error: {
        code: 'INVALID_CREDENTIALS',
        message: '用户名或密码不对，再试一次',
      },
    })
    const loginMissing = await request('POST', '/api/auth/login', {})
    expect(loginMissing.status).toBe(400)
    expect(await loginMissing.json()).toEqual({
      error: {
        code: 'INVALID_INPUT',
        message: '请求内容不完整或格式不对',
      },
    })
  })
})


describe('节日装扮的 8 格设置', () => {
  it('PATCH 只改一格时其他格保持原样', async () => {
    const token = await createSession('u1')
    const ck = { cookie: cookieHeader(token) }
    let expected: typeof DEFAULT_EFFECTS = { ...DEFAULT_EFFECTS }
    const patches: Array<Partial<typeof DEFAULT_EFFECTS>> = [
      { festival: false },
      { festivalSway: false },
      { festivalDrift: false },
      { festivalFireworks: false },
      { festivalPile: 'fast' },
      { festivalForever: 'moon' },
      { festivalSolo: true },
      { festivalNewYear: 2027 },
    ]
    for (const patch of patches) {
      const res = await request('PATCH', '/api/prefs', { effects: patch }, ck)
      expect(res.status).toBe(200)
      expected = { ...expected, ...patch } as typeof DEFAULT_EFFECTS
      expect((await json<typeof DEFAULT_CLIENT_PREFS>(res)).effects).toEqual(
        expected,
      )
    }
    const got = await request('GET', '/api/prefs', undefined, ck)
    expect((await json<typeof DEFAULT_CLIENT_PREFS>(got)).effects).toEqual(
      expected,
    )
  })

  it('旧数据里节日装扮坏了一格只退回那一格，好的格保留', async () => {
    await execSql(
      `INSERT INTO user_prefs (user_id, effects) VALUES ('u1', ?)`,
      [
        JSON.stringify({
          strike: 'marker',
          monthTurn: 'slide',
          noteFlat: true,
          festival: false,
          festivalSway: 'bad',
          festivalDrift: false,
          festivalFireworks: 'bad',
          festivalPile: 'faster',
          festivalForever: 'bogus',
          festivalSolo: 'bad',
          festivalNewYear: -5,
        }),
      ],
    )
    const token = await createSession('u1')
    const ck = { cookie: cookieHeader(token) }
    const res = await request('GET', '/api/prefs', undefined, ck)
    expect(res.status).toBe(200)
    expect((await json<typeof DEFAULT_CLIENT_PREFS>(res)).effects).toEqual({
      strike: 'marker',
      monthTurn: 'slide',
      noteFlat: true,
      festival: false,
      festivalSway: true,
      festivalDrift: false,
      festivalFireworks: true,
      festivalPile: 'normal',
      festivalForever: 'none',
      festivalSolo: false,
      festivalNewYear: 0,
    })
  })

  it('festivalNewYear 只能变大，旧手机传小年份不会改小', async () => {
    const token = await createSession('u1')
    const ck = { cookie: cookieHeader(token) }
    const first = await request(
      'PATCH',
      '/api/prefs',
      { effects: { festivalNewYear: 2027 } },
      ck,
    )
    expect((await json<typeof DEFAULT_CLIENT_PREFS>(first)).effects.festivalNewYear).toBe(
      2027,
    )
    for (const smaller of [2026, 0]) {
      const res = await request(
        'PATCH',
        '/api/prefs',
        { effects: { festivalNewYear: smaller } },
        ck,
      )
      expect(res.status).toBe(200)
      expect(
        (await json<typeof DEFAULT_CLIENT_PREFS>(res)).effects.festivalNewYear,
      ).toBe(2027)
    }
    const other = await request(
      'PATCH',
      '/api/prefs',
      { effects: { festivalSway: false } },
      ck,
    )
    expect(
      (await json<typeof DEFAULT_CLIENT_PREFS>(other)).effects.festivalNewYear,
    ).toBe(2027)
    const bigger = await request(
      'PATCH',
      '/api/prefs',
      { effects: { festivalNewYear: 2028 } },
      ck,
    )
    expect(
      (await json<typeof DEFAULT_CLIENT_PREFS>(bigger)).effects.festivalNewYear,
    ).toBe(2028)
  })

  it('坏数据时单独存 festivalNewYear 也能从 0 变成 2027', async () => {
    await execSql(
      `INSERT INTO user_prefs (user_id, effects) VALUES ('u1', '{bad')`,
    )
    const token = await createSession('u1')
    const ck = { cookie: cookieHeader(token) }
    const res = await request(
      'PATCH',
      '/api/prefs',
      { effects: { festivalNewYear: 2027 } },
      ck,
    )
    expect(res.status).toBe(200)
    const body = await json<typeof DEFAULT_CLIENT_PREFS>(res)
    expect(body.effects).toEqual({
      ...DEFAULT_EFFECTS,
      festivalNewYear: 2027,
    })
  })
})
