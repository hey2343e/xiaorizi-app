import { env } from 'cloudflare:test'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  DEFAULT_CALENDAR,
  DEFAULT_EFFECTS,
  DEFAULT_NOTIFY,
  DEFAULT_PERIOD_ITEMS,
  DEFAULT_THEME,
  effectsSchema,
} from '../shared/schemas/index.ts'
import type { Effects } from '../shared/schemas/index.ts'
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
  period_items: DEFAULT_PERIOD_ITEMS,
  calendar: { customTimes: [], customDates: [], showPeriodDots: true },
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
      showPeriodDots: false,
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
      showPeriodDots: true,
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
      showPeriodDots: true,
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
      showPeriodDots: true,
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
      showPeriodDots: true,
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

  it('五条各自都拦超长和超过 5 行；两行和 5 行能存', async () => {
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
      expect(newline.status, key).toBe(200)
      const expectedTwo = '【小日子】第一行\n第二行'
      const expectedTwoWithNote =
        key === 'deadline' || key === 'itemReminder'
          ? `${expectedTwo}{备注}`
          : expectedTwo
      expect(
        (await json<typeof DEFAULT_CLIENT_PREFS>(newline)).notify[key],
      ).toMatchObject({ text: expectedTwoWithNote })
      const fiveLines = await request(
        'PATCH',
        '/api/prefs',
        { notify: { [key]: { ...value, text: '一\n二\n三\n四\n五' } } },
        ck,
      )
      expect(fiveLines.status, key).toBe(200)
      const expectedFive = '【小日子】一\n二\n三\n四\n五'
      const expectedFiveWithNote =
        key === 'deadline' || key === 'itemReminder'
          ? `${expectedFive}{备注}`
          : expectedFive
      expect(
        (await json<typeof DEFAULT_CLIENT_PREFS>(fiveLines)).notify[key],
      ).toMatchObject({ text: expectedFiveWithNote })
      const sixLines = await request(
        'PATCH',
        '/api/prefs',
        { notify: { [key]: { ...value, text: '一\n二\n三\n四\n五\n六' } } },
        ck,
      )
      expect(sixLines.status, key).toBe(400)
      expect(
        (await json<{ error: { message: string } }>(sixLines)).error.message,
      ).toBe('最多 5 行')
      const blankLines = await request(
        'PATCH',
        '/api/prefs',
        { notify: { [key]: { ...value, text: '一\n\n\n二\n ' } } },
        ck,
      )
      expect(blankLines.status, key).toBe(200)
      const expectedBlank = '【小日子】一\n\n二'
      const expectedBlankWithNote =
        key === 'deadline' || key === 'itemReminder'
          ? `${expectedBlank}{备注}`
          : expectedBlank
      expect(
        (await json<typeof DEFAULT_CLIENT_PREFS>(blankLines)).notify[key],
      ).toMatchObject({ text: expectedBlankWithNote })
    }
    const fortyWithBreaks = await request(
      'PATCH',
      '/api/prefs',
      {
        notify: {
          deadline: {
            enabled: true,
            daysBefore: 1,
            time: '20:00',
            text: `${'a'.repeat(40)}\n\n\n\n{备注}`,
          },
        },
      },
      ck,
    )
    expect(fortyWithBreaks.status).toBe(200)
    expect(
      (await json<typeof DEFAULT_CLIENT_PREFS>(fortyWithBreaks)).notify.deadline,
    ).toMatchObject({ text: `【小日子】${'a'.repeat(40)}\n\n{备注}` })
  })

  it('刚好 40 字可以；空、空白和默认文字都当作没写过；不带 text 保留旧文字，带空文字才清掉', async () => {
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
      text: `【小日子】${'a'.repeat(40)}`,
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
      text: '【小日子】新文字',
    })
    const reset = await request(
      'PATCH',
      '/api/prefs',
      { notify: { habit: { enabled: false, time: '21:00', text: '' } } },
      ck,
    )
    expect((await json<typeof DEFAULT_CLIENT_PREFS>(reset)).notify.habit).toEqual({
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
    expect(body.notify.summary).toEqual({
      enabled: false,
      time: '08:00',
      text: '【小日子】早',
    })
    expect(body.notify.wish).toEqual({ enabled: true, kinds: ['modern'] })
    expect(body.notify.deadline).toEqual(DEFAULT_NOTIFY.deadline)
  })

  it('六条提醒不带 text 时保留旧文字，明确带空文字才清掉', async () => {
    const token = await createSession('u1')
    const ck = { cookie: cookieHeader(token) }
    for (const [key, value] of [
      ...keys,
      ['course', { enabled: true }],
    ] as const) {
      const saved = await request(
        'PATCH',
        '/api/prefs',
        { notify: { [key]: { ...value, text: `旧文字${key}` } } },
        ck,
      )
      expect(saved.status, key).toBe(200)
      const expectedText =
        key === 'deadline' || key === 'itemReminder'
          ? `【小日子】旧文字${key}{备注}`
          : `【小日子】旧文字${key}`
      expect(
        (await json<typeof DEFAULT_CLIENT_PREFS>(saved)).notify[key],
      ).toEqual({ ...value, text: expectedText })

      const kept = await request(
        'PATCH',
        '/api/prefs',
        { notify: { [key]: value } },
        ck,
      )
      expect(kept.status, key).toBe(200)
      expect(
        (await json<typeof DEFAULT_CLIENT_PREFS>(kept)).notify[key],
        key,
      ).toEqual({ ...value, text: expectedText })

      const cleared = await request(
        'PATCH',
        '/api/prefs',
        { notify: { [key]: { ...value, text: '' } } },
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

  it('旧版页面没有记号和 {备注} 存进来：200，读出来备注照带', async () => {
    const token = await createSession('u1')
    const ck = { cookie: cookieHeader(token) }
    for (const key of ['deadline', 'itemReminder'] as const) {
      const value =
        key === 'deadline'
          ? { enabled: true, daysBefore: 1, time: '20:00' }
          : { enabled: true }
      const res = await request(
        'PATCH',
        '/api/prefs',
        { notify: { [key]: { ...value, text: '以前写的文字' } } },
        ck,
      )
      expect(res.status, key).toBe(200)
      const body = await json<typeof DEFAULT_CLIENT_PREFS>(res)
      expect(body.notify[key], key).toEqual({
        ...value,
        text: '【小日子】以前写的文字{备注}',
      })
      expect(
        'noNote' in (body.notify[key] as Record<string, unknown>),
        key,
      ).toBe(false)
      const read = await json<typeof DEFAULT_CLIENT_PREFS>(
        await request('GET', '/api/prefs', undefined, ck),
      )
      expect(read.notify[key], key).toEqual({
        ...value,
        text: '【小日子】以前写的文字{备注}',
      })
    }
  })

  it('新版删掉 {备注} 再存写 noNote；带 {备注} 或默认不写', async () => {
    const token = await createSession('u1')
    const ck = { cookie: cookieHeader(token) }
    for (const key of ['deadline', 'itemReminder'] as const) {
      const value =
        key === 'deadline'
          ? { enabled: true, daysBefore: 1, time: '20:00' }
          : { enabled: true }
      const saved = await request(
        'PATCH',
        '/api/prefs',
        {
          notify: {
            [key]: { ...value, text: '故意不带备注', noNote: true },
          },
        },
        ck,
      )
      expect(saved.status, key).toBe(200)
      const body = await json<typeof DEFAULT_CLIENT_PREFS>(saved)
      expect(body.notify[key], key).toEqual({
        ...value,
        text: '【小日子】故意不带备注',
        noNote: true,
      })
      const read = await json<typeof DEFAULT_CLIENT_PREFS>(
        await request('GET', '/api/prefs', undefined, ck),
      )
      expect(read.notify[key], key).toEqual({
        ...value,
        text: '【小日子】故意不带备注',
        noNote: true,
      })

      const withToken = await request(
        'PATCH',
        '/api/prefs',
        {
          notify: {
            [key]: { ...value, text: '带{备注}', noNote: true },
          },
        },
        ck,
      )
      expect(withToken.status, key).toBe(200)
      expect(
        (await json<typeof DEFAULT_CLIENT_PREFS>(withToken)).notify[key],
        key,
      ).toEqual({ ...value, text: '【小日子】带{备注}' })

      const cleared = await request(
        'PATCH',
        '/api/prefs',
        {
          notify: {
            [key]: {
              ...value,
              text:
                key === 'deadline'
                  ? '📌 {几天后}截止：{名字}{备注}'
                  : '⏰ {多久}后：{名字} {地点}{备注}',
              noNote: true,
            },
          },
        },
        ck,
      )
      expect(cleared.status, key).toBe(200)
      expect(
        (await json<typeof DEFAULT_CLIENT_PREFS>(cleared)).notify[key],
        key,
      ).toEqual(value)
    }
  })

  it('字数：去掉 {备注} 正好 40 字能存，41 字不能', async () => {
    const token = await createSession('u1')
    const ck = { cookie: cookieHeader(token) }
    for (const key of ['deadline', 'itemReminder'] as const) {
      const value =
        key === 'deadline'
          ? { enabled: true, daysBefore: 1, time: '20:00' }
          : { enabled: true }
      const forty = await request(
        'PATCH',
        '/api/prefs',
        {
          notify: {
            [key]: { ...value, text: `${'a'.repeat(40)}{备注}` },
          },
        },
        ck,
      )
      expect(forty.status, key).toBe(200)
      expect(
        (await json<typeof DEFAULT_CLIENT_PREFS>(forty)).notify[key],
        key,
      ).toEqual({ ...value, text: `【小日子】${'a'.repeat(40)}{备注}` })

      const front = await request(
        'PATCH',
        '/api/prefs',
        {
          notify: {
            [key]: { ...value, text: `{备注}${'b'.repeat(40)}` },
          },
        },
        ck,
      )
      expect(front.status, key).toBe(200)

      const tooMany = await request(
        'PATCH',
        '/api/prefs',
        {
          notify: {
            [key]: { ...value, text: `${'a'.repeat(41)}{备注}` },
          },
        },
        ck,
      )
      expect(tooMany.status, key).toBe(400)
      expect(
        (await json<{ error: { message: string } }>(tooMany)).error.message,
      ).toContain('40')
    }

    // 以前写满 40 字、旧版没有 {备注} 的，也补得上、存得下。
    const legacyForty = await request(
      'PATCH',
      '/api/prefs',
      {
        notify: {
          deadline: {
            enabled: true,
            daysBefore: 1,
            time: '20:00',
            text: 'x'.repeat(40),
          },
        },
      },
      ck,
    )
    expect(legacyForty.status).toBe(200)
    expect(
      (await json<typeof DEFAULT_CLIENT_PREFS>(legacyForty)).notify.deadline,
    ).toEqual({
      enabled: true,
      daysBefore: 1,
      time: '20:00',
      text: `【小日子】${'x'.repeat(40)}{备注}`,
    })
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
      dayTurn: 'button',
      holidayPen: 'wide',
      holidayInk: 'green',
      listStyle: 'card',
      doneHabits: 'fold',
      doneToday: 'fold',
      noteFlat: true,
      festival: false,
      festivalSway: true,
      festivalDrift: false,
      festivalFireworks: true,
      festivalPile: 'normal',
      festivalForever: 'none',
      festivalSolo: false,
      festivalNewYear: 0,
      makeup: { on: false, task: '', minutes: 30, every: 7, reach: 7 },
    })
  })

  it('日视图换天：旧数据没有这一格、值不认识都读成按钮；存过的值换设备一致，别的格不受影响', async () => {
    await execSql(
      `INSERT INTO user_prefs (user_id, effects) VALUES ('u1', ?)`,
      [
        JSON.stringify({
          strike: 'marker',
          monthTurn: 'slide',
          noteFlat: true,
          festival: false,
        }),
      ],
    )
    const token = await createSession('u1')
    const ck = { cookie: cookieHeader(token) }
    const old = await request('GET', '/api/prefs', undefined, ck)
    const oldEffects = (await json<typeof DEFAULT_CLIENT_PREFS>(old)).effects
    expect(oldEffects.dayTurn).toBe('button')
    expect(oldEffects.strike).toBe('marker')
    expect(oldEffects.monthTurn).toBe('slide')
    expect(oldEffects.noteFlat).toBe(true)

    await execSql(`UPDATE user_prefs SET effects = ? WHERE user_id = 'u1'`, [
      JSON.stringify({ strike: 'marker', dayTurn: 'swipe' }),
    ])
    const unknown = await request('GET', '/api/prefs', undefined, ck)
    expect(
      (await json<typeof DEFAULT_CLIENT_PREFS>(unknown)).effects.dayTurn,
    ).toBe('button')
    const patchUnknown = await request(
      'PATCH',
      '/api/prefs',
      { effects: { noteFlat: true } },
      ck,
    )
    expect(
      (await json<typeof DEFAULT_CLIENT_PREFS>(patchUnknown)).effects.dayTurn,
    ).toBe('button')

    for (const value of ['turn', 'slide', 'button'] as const) {
      const saved = await request(
        'PATCH',
        '/api/prefs',
        { effects: { dayTurn: value } },
        ck,
      )
      expect(saved.status).toBe(200)
      expect(
        (await json<typeof DEFAULT_CLIENT_PREFS>(saved)).effects.dayTurn,
      ).toBe(value)
      const again = await request('GET', '/api/prefs', undefined, ck)
      expect(
        (await json<typeof DEFAULT_CLIENT_PREFS>(again)).effects.dayTurn,
      ).toBe(value)
    }
    const bad = await request(
      'PATCH',
      '/api/prefs',
      { effects: { dayTurn: 'swipe' } },
      ck,
    )
    expect(bad.status).toBe(400)
  })

  it('放假标记：旧数据没有两格、只有一格、值不对都读成宽笔绿；只改一格别的格不变；老客户端不冲掉已存的值', async () => {
    await execSql(
      `INSERT INTO user_prefs (user_id, effects) VALUES ('u1', ?)`,
      [
        JSON.stringify({
          strike: 'marker',
          monthTurn: 'slide',
          noteFlat: true,
        }),
      ],
    )
    const token = await createSession('u1')
    const ck = { cookie: cookieHeader(token) }
    const old = (await json<typeof DEFAULT_CLIENT_PREFS>(
      await request('GET', '/api/prefs', undefined, ck),
    )).effects
    expect(old.holidayPen).toBe('wide')
    expect(old.holidayInk).toBe('green')
    expect(old.strike).toBe('marker')
    expect(old.monthTurn).toBe('slide')
    expect(old.noteFlat).toBe(true)

    await execSql(`UPDATE user_prefs SET effects = ? WHERE user_id = 'u1'`, [
      JSON.stringify({ holidayPen: 'thin', strike: 'marker' }),
    ])
    const one = (await json<typeof DEFAULT_CLIENT_PREFS>(
      await request('GET', '/api/prefs', undefined, ck),
    )).effects
    expect(one.holidayPen).toBe('thin')
    expect(one.holidayInk).toBe('green')
    expect(one.strike).toBe('marker')

    await execSql(`UPDATE user_prefs SET effects = ? WHERE user_id = 'u1'`, [
      JSON.stringify({
        holidayPen: 'swipe',
        holidayInk: 'pink',
        strike: 'marker',
      }),
    ])
    const bad = (await json<typeof DEFAULT_CLIENT_PREFS>(
      await request('GET', '/api/prefs', undefined, ck),
    )).effects
    expect(bad.holidayPen).toBe('wide')
    expect(bad.holidayInk).toBe('green')
    expect(bad.strike).toBe('marker')

    const pen = await request(
      'PATCH',
      '/api/prefs',
      { effects: { holidayPen: 'thin' } },
      ck,
    )
    expect(pen.status).toBe(200)
    const afterPen = (await json<typeof DEFAULT_CLIENT_PREFS>(pen)).effects
    expect(afterPen.holidayPen).toBe('thin')
    expect(afterPen.holidayInk).toBe('green')
    expect(afterPen.strike).toBe('marker')

    const ink = await request(
      'PATCH',
      '/api/prefs',
      { effects: { holidayInk: 'blue' } },
      ck,
    )
    expect(ink.status).toBe(200)
    const afterInk = (await json<typeof DEFAULT_CLIENT_PREFS>(ink)).effects
    expect(afterInk.holidayPen).toBe('thin')
    expect(afterInk.holidayInk).toBe('blue')
    expect(afterInk.strike).toBe('marker')

    // 老版本客户端只发它认识的格子：已经存的两格不能被冲回默认。
    const oldClient = await request(
      'PATCH',
      '/api/prefs',
      { effects: { strike: 'pen', monthTurn: 'turn' } },
      ck,
    )
    expect(oldClient.status).toBe(200)
    const afterOld = (await json<typeof DEFAULT_CLIENT_PREFS>(oldClient))
      .effects
    expect(afterOld.holidayPen).toBe('thin')
    expect(afterOld.holidayInk).toBe('blue')
    expect(afterOld.strike).toBe('pen')
    expect(afterOld.monthTurn).toBe('turn')

    const badPatch = await request(
      'PATCH',
      '/api/prefs',
      { effects: { holidayInk: 'pink' } },
      ck,
    )
    expect(badPatch.status).toBe(400)
    const afterBad = (await json<typeof DEFAULT_CLIENT_PREFS>(
      await request('GET', '/api/prefs', undefined, ck),
    )).effects
    expect(afterBad.holidayPen).toBe('thin')
    expect(afterBad.holidayInk).toBe('blue')
  })

  it('旧数据没有列表样子、或者列表样子不认识：读成卡片，别的格原样保留；存好看的样子换设备一致', async () => {
    await execSql(
      `INSERT INTO user_prefs (user_id, effects) VALUES ('u1', ?)`,
      [
        JSON.stringify({
          strike: 'marker',
          monthTurn: 'slide',
          noteFlat: true,
          festival: false,
        }),
      ],
    )
    const token = await createSession('u1')
    const ck = { cookie: cookieHeader(token) }
    const old = await request('GET', '/api/prefs', undefined, ck)
    expect(old.status).toBe(200)
    const oldEffects = (await json<typeof DEFAULT_CLIENT_PREFS>(old)).effects
    expect(oldEffects).toEqual({
      ...DEFAULT_EFFECTS,
      strike: 'marker',
      monthTurn: 'slide',
      noteFlat: true,
      festival: false,
    })
    expect(oldEffects.listStyle).toBe('card')

    // 只 PATCH 别的格：旧数据没有的列表样子补成卡片，别的格不被冲掉
    const patchOther = await request(
      'PATCH',
      '/api/prefs',
      { effects: { festivalSway: false } },
      ck,
    )
    expect(patchOther.status).toBe(200)
    const merged = (await json<typeof DEFAULT_CLIENT_PREFS>(patchOther)).effects
    expect(merged.strike).toBe('marker')
    expect(merged.listStyle).toBe('card')
    expect(merged.festivalSway).toBe(false)

    // 库里存了不认识的值：GET 读成卡片，再 PATCH 别的格也不会写回坏值
    await execSql(`UPDATE user_prefs SET effects = ? WHERE user_id = 'u1'`, [
      JSON.stringify({ strike: 'marker', listStyle: 'grid' }),
    ])
    const unknown = await request('GET', '/api/prefs', undefined, ck)
    const unknownEffects = (await json<typeof DEFAULT_CLIENT_PREFS>(unknown)).effects
    expect(unknownEffects.listStyle).toBe('card')
    expect(unknownEffects.strike).toBe('marker')
    const patchUnknown = await request(
      'PATCH',
      '/api/prefs',
      { effects: { noteFlat: true } },
      ck,
    )
    const fixed = (await json<typeof DEFAULT_CLIENT_PREFS>(patchUnknown)).effects
    expect(fixed.listStyle).toBe('card')
    expect(fixed.strike).toBe('marker')
    expect(fixed.noteFlat).toBe(true)

    // 存日期在左：刷新/换设备都读到同样的值
    const saved = await request(
      'PATCH',
      '/api/prefs',
      { effects: { listStyle: 'side' } },
      ck,
    )
    expect(saved.status).toBe(200)
    expect((await json<typeof DEFAULT_CLIENT_PREFS>(saved)).effects.listStyle).toBe(
      'side',
    )
    const again = await request('GET', '/api/prefs', undefined, ck)
    expect((await json<typeof DEFAULT_CLIENT_PREFS>(again)).effects.listStyle).toBe(
      'side',
    )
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

  it('库里的年份是不安全的大整数时，PATCH 别的格子把它当成 0，不写回 1e20 也不丢精度', async () => {
    const token = await createSession('u1')
    const ck = { cookie: cookieHeader(token) }
    for (const rawYear of ['99999999999999999999', '9007199254740993']) {
      await execSql(`DELETE FROM user_prefs WHERE user_id = 'u1'`)
      await execSql(
        `INSERT INTO user_prefs (user_id, effects) VALUES ('u1', ?)`,
        [`{"strike":"marker","festivalNewYear":${rawYear}}`],
      )
      const res = await request(
        'PATCH',
        '/api/prefs',
        { effects: { noteFlat: true } },
        ck,
      )
      expect(res.status, rawYear).toBe(200)
      const effects = (await json<typeof DEFAULT_CLIENT_PREFS>(res)).effects
      expect(effects.festivalNewYear, rawYear).toBe(0)
      expect(effects.strike, rawYear).toBe('marker')
      expect(effects.noteFlat, rawYear).toBe(true)
      const rows = await queryAll<{ effects: string }>(
        `SELECT effects FROM user_prefs WHERE user_id = 'u1'`,
      )
      expect(
        (JSON.parse(rows[0].effects) as { festivalNewYear: number })
          .festivalNewYear,
        rawYear,
      ).toBe(0)
    }
  })
})

describe('effects 在数据库里用单条 SQL 合并', () => {
  it('effectsSchema 的每一格先存非默认值，再 PATCH 别的格子这一格不变（加新格子忘了改 SQL 会失败）', async () => {
    const token = await createSession('u1')
    const ck = { cookie: cookieHeader(token) }
    const shape = effectsSchema.shape
    const keys = Object.keys(shape) as (keyof Effects)[]
    const valueFor = (key: keyof Effects): unknown => {
      const fallback = DEFAULT_EFFECTS[key]
      if (typeof fallback === 'boolean') return !fallback
      if (typeof fallback === 'number') return fallback + 1
      if (key === 'makeup') {
        return { on: true, task: '跑步', minutes: 45, every: 14, reach: 30 }
      }
      const options =
        (shape[key] as unknown as { options?: readonly unknown[] }).options ??
        []
      const value = options.find((option) => option !== fallback)
      if (value === undefined) {
        throw new Error(`effectsSchema 的 ${key} 找不到非默认值`)
      }
      return value
    }
    for (let index = 0; index < keys.length; index += 1) {
      const key = keys[index]!
      const otherKey = keys[(index + 1) % keys.length]!
      const value = valueFor(key)
      const otherValue = valueFor(otherKey)
      await execSql(`DELETE FROM user_prefs WHERE user_id = 'u1'`)
      const first = await request(
        'PATCH',
        '/api/prefs',
        { effects: { [key]: value } },
        ck,
      )
      expect(first.status, `${key} 第一次存`).toBe(200)
      expect(
        (await json<typeof DEFAULT_CLIENT_PREFS>(first)).effects,
        `${key} 第一次存`,
      ).toEqual({ ...DEFAULT_EFFECTS, [key]: value })
      const second = await request(
        'PATCH',
        '/api/prefs',
        { effects: { [otherKey]: otherValue } },
        ck,
      )
      expect(second.status, `${key} 后 PATCH ${otherKey}`).toBe(200)
      const effects = (await json<typeof DEFAULT_CLIENT_PREFS>(second)).effects
      expect(effects[key], `${key} 保持不变`).toEqual(value)
      expect(effects[otherKey], `${otherKey} 改成功`).toEqual(otherValue)
    }
  })

  it('同时写 festivalNewYear 和 strike 20 轮，两个格子都在', async () => {
    const token = await createSession('u1')
    const ck = { cookie: cookieHeader(token) }
    for (let round = 0; round < 20; round += 1) {
      await execSql(
        `INSERT INTO user_prefs (user_id, effects) VALUES ('u1', NULL)
         ON CONFLICT(user_id) DO UPDATE SET effects = NULL`,
      )
      const [first, second] = await Promise.all([
        request(
          'PATCH',
          '/api/prefs',
          { effects: { festivalNewYear: 2027 } },
          ck,
        ),
        request('PATCH', '/api/prefs', { effects: { strike: 'marker' } }, ck),
      ])
      expect(first.status, `第 ${round + 1} 轮 A`).toBe(200)
      expect(second.status, `第 ${round + 1} 轮 B`).toBe(200)
      const got = await request('GET', '/api/prefs', undefined, ck)
      const effects = (await json<typeof DEFAULT_CLIENT_PREFS>(got)).effects
      expect(effects.festivalNewYear, `第 ${round + 1} 轮年份`).toBe(2027)
      expect(effects.strike, `第 ${round + 1} 轮横线`).toBe('marker')
    }
  })

  it('同时写 2026 和 2027，留下 2027，其他格子不被盖掉', async () => {
    const token = await createSession('u1')
    const ck = { cookie: cookieHeader(token) }
    await request(
      'PATCH',
      '/api/prefs',
      { effects: { festivalSway: false } },
      ck,
    )
    const [smaller, bigger] = await Promise.all([
      request(
        'PATCH',
        '/api/prefs',
        { effects: { festivalNewYear: 2026 } },
        ck,
      ),
      request(
        'PATCH',
        '/api/prefs',
        { effects: { festivalNewYear: 2027 } },
        ck,
      ),
    ])
    expect(smaller.status).toBe(200)
    expect(bigger.status).toBe(200)
    const got = await request('GET', '/api/prefs', undefined, ck)
    const effects = (await json<typeof DEFAULT_CLIENT_PREFS>(got)).effects
    expect(effects.festivalNewYear).toBe(2027)
    expect(effects.festivalSway).toBe(false)
  })

  it('空列、没有这一行、坏内容都按默认值补好再合并，不报错', async () => {
    const token = await createSession('u1')
    const ck = { cookie: cookieHeader(token) }

    // 没有这一行
    const missing = await request(
      'PATCH',
      '/api/prefs',
      { effects: { strike: 'marker', festivalNewYear: 2027 } },
      ck,
    )
    expect(missing.status).toBe(200)
    expect((await json<typeof DEFAULT_CLIENT_PREFS>(missing)).effects).toEqual({
      ...DEFAULT_EFFECTS,
      strike: 'marker',
      festivalNewYear: 2027,
    })

    // 空列（NULL 和空字符串）
    for (const empty of [null, '']) {
      await execSql(
        `UPDATE user_prefs SET effects = ? WHERE user_id = 'u1'`,
        [empty],
      )
      const res = await request(
        'PATCH',
        '/api/prefs',
        { effects: { noteFlat: true } },
        ck,
      )
      expect(res.status).toBe(200)
      expect((await json<typeof DEFAULT_CLIENT_PREFS>(res)).effects).toEqual({
        ...DEFAULT_EFFECTS,
        noteFlat: true,
      })
    }

    // 不是 JSON、不是对象
    for (const broken of ['{bad', '[]', '"文字"', '123']) {
      await execSql(
        `UPDATE user_prefs SET effects = ? WHERE user_id = 'u1'`,
        [broken],
      )
      const res = await request(
        'PATCH',
        '/api/prefs',
        { effects: { festivalSolo: true } },
        ck,
      )
      expect(res.status, broken).toBe(200)
      expect((await json<typeof DEFAULT_CLIENT_PREFS>(res)).effects).toEqual({
        ...DEFAULT_EFFECTS,
        festivalSolo: true,
      })
    }

    // 年份不是整数：默认 0，不报错；这一轮没带年份就保持 0。
    for (const year of ['2027', 2027.5, true, -1]) {
      await execSql(
        `UPDATE user_prefs SET effects = ? WHERE user_id = 'u1'`,
        [JSON.stringify({ ...DEFAULT_EFFECTS, festivalNewYear: year })],
      )
      const res = await request(
        'PATCH',
        '/api/prefs',
        { effects: { strike: 'marker' } },
        ck,
      )
      expect(res.status, String(year)).toBe(200)
      expect((await json<typeof DEFAULT_CLIENT_PREFS>(res)).effects).toEqual({
        ...DEFAULT_EFFECTS,
        strike: 'marker',
      })
    }

    // 坏年份遇到这次带了合法年份：用合法的那个。
    await execSql(
      `UPDATE user_prefs SET effects = ? WHERE user_id = 'u1'`,
      [
        JSON.stringify({
          ...DEFAULT_EFFECTS,
          festivalNewYear: '2027',
        }),
      ],
    )
    const fixed = await request(
      'PATCH',
      '/api/prefs',
      { effects: { festivalNewYear: 2027 } },
      ck,
    )
    expect(fixed.status).toBe(200)
    expect(
      (await json<typeof DEFAULT_CLIENT_PREFS>(fixed)).effects
        .festivalNewYear,
    ).toBe(2027)
  })

  it('带了不认识的格子仍然 400，已存内容不变', async () => {
    const token = await createSession('u1')
    const ck = { cookie: cookieHeader(token) }
    await request(
      'PATCH',
      '/api/prefs',
      { effects: { strike: 'marker' } },
      ck,
    )
    const bad = await request(
      'PATCH',
      '/api/prefs',
      { effects: { strike: 'pen', unknown: true } },
      ck,
    )
    expect(bad.status).toBe(400)
    const got = await request('GET', '/api/prefs', undefined, ck)
    expect((await json<typeof DEFAULT_CLIENT_PREFS>(got)).effects).toEqual({
      ...DEFAULT_EFFECTS,
      strike: 'marker',
    })
  })
})

describe('省条数和时区', () => {
  const care = {
    word: '/',
    reply: null,
    ten: { enabled: true, at: 8 },
    nudge: { enabled: true },
  } as const

  it('默认值、PATCH 时区只改时区，不认识的时区 400', async () => {
    const token = await createSession('u1')
    const ck = { cookie: cookieHeader(token) }
    const got = await json<typeof DEFAULT_CLIENT_PREFS>(
      await request('GET', '/api/prefs', undefined, ck),
    )
    expect(got.notify.clawbot).toEqual(care)
    expect(got.notify.tz).toBe('Asia/Shanghai')

    const other = await request(
      'PATCH',
      '/api/prefs',
      { notify: { summary: { enabled: true, time: '09:00', text: '早起' } } },
      ck,
    )
    expect(other.status).toBe(200)

    const la = await request(
      'PATCH',
      '/api/prefs',
      { notify: { tz: 'America/Los_Angeles' } },
      ck,
    )
    expect(la.status).toBe(200)
    const body = await json<typeof DEFAULT_CLIENT_PREFS>(la)
    expect(body.notify.tz).toBe('America/Los_Angeles')
    expect(body.notify.clawbot).toEqual(care)
    expect(body.notify.summary).toEqual({
      enabled: true,
      time: '09:00',
      text: '【小日子】早起',
    })

    for (const bad of ['Mars/Nowhere', 'Asia/Shanghai ', '+08:00', '']) {
      const res = await request(
        'PATCH',
        '/api/prefs',
        { notify: { tz: bad } },
        ck,
      )
      expect(res.status, bad).toBe(400)
    }
    const unchanged = await json<typeof DEFAULT_CLIENT_PREFS>(
      await request('GET', '/api/prefs', undefined, ck),
    )
    expect(unchanged.notify.tz).toBe('America/Los_Angeles')
  })

  it('同时改省条数和时区，两种先后都不丢', async () => {
    const token = await createSession('u1')
    const ck = { cookie: cookieHeader(token) }
    const care = {
      word: '在',
      reply: '收到',
      ten: { enabled: true, at: 9, text: '还有 {几条} 条' },
      nudge: { enabled: false },
    }
    for (const first of ['clawbot', 'tz'] as const) {
      for (let round = 0; round < 20; round += 1) {
        await execSql(`DELETE FROM user_prefs WHERE user_id = 'u1'`)
        const carePatch = request(
          'PATCH',
          '/api/prefs',
          { notify: { clawbot: care } },
          ck,
        )
        const tzPatch = request(
          'PATCH',
          '/api/prefs',
          { notify: { tz: 'Asia/Kolkata' } },
          ck,
        )
        const results =
          first === 'clawbot'
            ? await Promise.all([carePatch, tzPatch])
            : await Promise.all([tzPatch, carePatch])
        for (const res of results) {
          expect(res.status, `${first} 第 ${round + 1} 轮`).toBe(200)
        }
        const got = await request('GET', '/api/prefs', undefined, ck)
        const notify = (await json<typeof DEFAULT_CLIENT_PREFS>(got)).notify
        expect(notify.clawbot, `${first} 第 ${round + 1} 轮省条数`).toEqual(care)
        expect(notify.tz, `${first} 第 ${round + 1} 轮时区`).toBe(
          'Asia/Kolkata',
        )
      }
    }
  })

  it('省条数写入整理、拦词和范围都照规范', async () => {
    const token = await createSession('u1')
    const ck = { cookie: cookieHeader(token) }
    const saved = await request(
      'PATCH',
      '/api/prefs',
      {
        notify: {
          clawbot: {
            word: ' 在 ',
            reply: ' 收到 ',
            ten: { enabled: false, at: 9, text: '还有 {几条} 条，回「{刷新用的话}」' },
            nudge: { enabled: true, text: ' 快一天没说话了，回我一个「{刷新用的话}」，就能接着收提醒 ' },
          },
        },
      },
      ck,
    )
    expect(saved.status).toBe(200)
    const body = await json<typeof DEFAULT_CLIENT_PREFS>(saved)
    expect(body.notify.clawbot).toEqual({
      word: '在',
      reply: '收到',
      ten: { enabled: false, at: 9, text: '还有 {几条} 条，回「{刷新用的话}」' },
      nudge: { enabled: true },
    })
    expect('text' in body.notify.clawbot.nudge).toBe(false)

    // 空着、超长、换行、拦词、第几条不对都 400
    const invalids: Array<[string, unknown]> = [
      ['空的话', { word: '  ' }],
      ['21 字', { word: 'a'.repeat(21) }],
      ['换行', { word: 'a\nb' }],
      ['拦词', { word: '月经' }],
      ['空回', { reply: '   ' }],
      ['41 字回', { reply: 'a'.repeat(41) }],
      ['回拦词', { reply: '姨妈' }],
      ['第 7 条', { ten: { enabled: true, at: 7 } }],
      ['文字 41 字', { nudge: { enabled: true, text: 'a'.repeat(41) } }],
      ['文字换行', { nudge: { enabled: true, text: 'a\nb' } }],
      ['文字拦词', { nudge: { enabled: true, text: '排卵' } }],
      ['换完拦词', { word: '经', nudge: { enabled: true, text: '月{刷新用的话}' } }],
    ]
    for (const [name, patch] of invalids) {
      const res = await request(
        'PATCH',
        '/api/prefs',
        { notify: { clawbot: { ...care, ...(patch as object) } } },
        ck,
      )
      expect(res.status, name).toBe(400)
    }
    // 空的提醒文字 / 和默认一样 -> 存成没写过
    const cleared = await request(
      'PATCH',
      '/api/prefs',
      {
        notify: {
          clawbot: {
            word: '/',
            reply: null,
            ten: { enabled: true, at: 10 },
            nudge: { enabled: true, text: '快一天没说话了，回我一个「{刷新用的话}」，就能接着收提醒' },
          },
        },
      },
      ck,
    )
    expect(cleared.status).toBe(200)
    expect(
      (await json<typeof DEFAULT_CLIENT_PREFS>(cleared)).notify.clawbot,
    ).toEqual({
      word: '/',
      reply: null,
      ten: { enabled: true, at: 10 },
      nudge: { enabled: true },
    })
    // 改省条数不影响时区和其他提醒
    const after = await json<typeof DEFAULT_CLIENT_PREFS>(
      await request('PATCH', '/api/prefs', { notify: { tz: 'Asia/Kolkata' } }, ck),
    )
    expect(after.notify.tz).toBe('Asia/Kolkata')
    expect(after.notify.clawbot.ten.at).toBe(10)
  })

  it('旧数据缺 clawbot/tz 给默认；某一项坏了只退回那一项', async () => {
    const token = await createSession('u1')
    const ck = { cookie: cookieHeader(token) }
    await execSql(
      `INSERT INTO user_prefs (user_id, notify) VALUES ('u1', ?)`,
      [
        JSON.stringify({
          master: true,
          clawbot: {
            word: '月 经',
            reply: '收到',
            ten: { enabled: false, at: 7, text: '还有 {几条}' },
            nudge: { enabled: true, text: '排卵' },
          },
          tz: 'Mars/Nowhere',
        }),
      ],
    )
    const body = await json<typeof DEFAULT_CLIENT_PREFS>(
      await request('GET', '/api/prefs', undefined, ck),
    )
    expect(body.notify.clawbot).toEqual({
      word: '/',
      reply: '收到',
      ten: { enabled: false, at: 8, text: '还有 {几条}' },
      nudge: { enabled: true },
    })
    expect(body.notify.tz).toBe('Asia/Shanghai')

    // 旧版本根本没有 clawbot 和 tz
    await execSql(`UPDATE user_prefs SET notify = ? WHERE user_id = 'u1'`, [
      JSON.stringify({ master: true }),
    ])
    const old = await json<typeof DEFAULT_CLIENT_PREFS>(
      await request('GET', '/api/prefs', undefined, ck),
    )
    expect(old.notify.clawbot).toEqual(care)
    expect(old.notify.tz).toBe('Asia/Shanghai')
  })
})

describe('提醒开头、日程和课程分开：存取顺序与并发', () => {
  async function prefsOf(res: Response): Promise<typeof DEFAULT_CLIENT_PREFS> {
    return json<typeof DEFAULT_CLIENT_PREFS>(res)
  }

  it('第一次保存日程：同一条 SQL 先把旧 itemReminder 抄进 course，再写新日程', async () => {
    const token = await createSession('u1')
    const ck = { cookie: cookieHeader(token) }
    await execSql(
      `INSERT INTO user_prefs (user_id, notify) VALUES ('u1', ?)`,
      [
        JSON.stringify({
          master: true,
          summary: { enabled: false, time: '07:30' },
          itemReminder: {
            enabled: true,
            text: '{多久}后去 {名字} {地点}{备注}',
          },
        }),
      ],
    )
    const before = await prefsOf(
      await request('GET', '/api/prefs', undefined, ck),
    )
    expect(before.notify.itemReminder).toEqual({
      enabled: true,
      text: '【小日子】{多久}后去 {名字}{备注}',
    })
    expect(before.notify.course).toEqual({
      enabled: true,
      text: '【小日子】{多久}后去 {名字} {地点}',
    })

    const patch = await request(
      'PATCH',
      '/api/prefs',
      {
        notify: {
          itemReminder: {
            enabled: true,
            text: '新写的：{名字}',
            full: true,
            noNote: true,
          },
        },
      },
      ck,
    )
    expect(patch.status).toBe(200)
    const after = await prefsOf(patch)
    expect(after.notify.itemReminder).toEqual({
      enabled: true,
      text: '新写的：{名字}',
      full: true,
      noNote: true,
    })
    expect(after.notify.course).toEqual({
      enabled: true,
      text: '【小日子】{多久}后去 {名字} {地点}',
    })
  })

  it('只存别的设置时，不改写旧日程/课程文字，也不顺手补 course', async () => {
    const token = await createSession('u1')
    const ck = { cookie: cookieHeader(token) }
    const legacyItem = {
      enabled: true,
      text: '别忘了 {名字}',
    }
    await execSql(
      `INSERT INTO user_prefs (user_id, notify) VALUES ('u1', ?)`,
      [
        JSON.stringify({
          master: true,
          summary: { enabled: true, time: '07:30' },
          itemReminder: legacyItem,
        }),
      ],
    )
    const patch = await request(
      'PATCH',
      '/api/prefs',
      { notify: { summary: { enabled: true, time: '18:00' } } },
      ck,
    )
    expect(patch.status).toBe(200)
    const body = await prefsOf(patch)
    expect(body.notify.summary.time).toBe('18:00')
    expect(body.notify.itemReminder).toEqual({
      enabled: true,
      text: '【小日子】别忘了 {名字}{备注}',
    })
    expect(body.notify.course).toEqual({
      enabled: true,
      text: '【小日子】别忘了 {名字}',
    })
    const rows = await queryAll<{ notify: string }>(
      `SELECT notify FROM user_prefs WHERE user_id = 'u1'`,
    )
    const stored = JSON.parse(rows[0]?.notify ?? '{}') as {
      itemReminder?: { text?: string }
      course?: unknown
    }
    expect(stored.itemReminder?.text).toBe('别忘了 {名字}')
    expect(stored.course).toBeUndefined()
  })

  it('两个标签页同时各改一条，互不覆盖', async () => {
    const token = await createSession('u1')
    const ck = { cookie: cookieHeader(token) }
    await execSql(
      `INSERT INTO user_prefs (user_id, notify) VALUES ('u1', ?)`,
      [JSON.stringify({ master: true, itemReminder: { enabled: true } })],
    )
    const [a, b, c] = await Promise.all([
      request(
        'PATCH',
        '/api/prefs',
        { notify: { summary: { enabled: true, time: '19:30' } } },
        ck,
      ),
      request(
        'PATCH',
        '/api/prefs',
        {
          notify: {
            itemReminder: {
              enabled: true,
              text: '【小日子】日程自己写',
              full: true,
              noNote: true,
            },
          },
        },
        ck,
      ),
      request(
        'PATCH',
        '/api/prefs',
        {
          notify: {
            course: {
              enabled: true,
              text: '【小日子】课程自己写',
              full: true,
            },
          },
        },
        ck,
      ),
    ])
    expect([a.status, b.status, c.status]).toEqual([200, 200, 200])
    const after = await prefsOf(
      await request('GET', '/api/prefs', undefined, ck),
    )
    expect(after.notify.summary.time).toBe('19:30')
    expect(after.notify.itemReminder).toEqual({
      enabled: true,
      text: '【小日子】日程自己写',
      full: true,
      noNote: true,
    })
    expect(after.notify.course).toEqual({
      enabled: true,
      text: '【小日子】课程自己写',
      full: true,
    })
  })

  it('full 记号：删掉开头能存住；旧版页面存来的没有记号按以前补开头', async () => {
    const token = await createSession('u1')
    const ck = { cookie: cookieHeader(token) }
    const savedNew = await request(
      'PATCH',
      '/api/prefs',
      {
        notify: {
          habit: {
            enabled: true,
            time: '21:00',
            text: '新的打卡文字',
            full: true,
          },
        },
      },
      ck,
    )
    expect(savedNew.status).toBe(200)
    expect((await prefsOf(savedNew)).notify.habit).toEqual({
      enabled: true,
      time: '21:00',
      text: '新的打卡文字',
      full: true,
    })

    // 旧版页面不带 full 存来的文字，按以前写的文字算，读出来自动补开头。
    const savedOld = await request(
      'PATCH',
      '/api/prefs',
      {
        notify: {
          habit: {
            enabled: true,
            time: '21:00',
            text: '旧页面改的文字',
          },
        },
      },
      ck,
    )
    expect(savedOld.status).toBe(200)
    expect((await prefsOf(savedOld)).notify.habit).toEqual({
      enabled: true,
      time: '21:00',
      text: '【小日子】旧页面改的文字',
    })

    // 新版自己删掉开头再存，再打开也没有开头。
    const deleted = await request(
      'PATCH',
      '/api/prefs',
      {
        notify: {
          habit: {
            enabled: true,
            time: '21:00',
            text: '删了开头',
            full: true,
          },
        },
      },
      ck,
    )
    expect(deleted.status).toBe(200)
    expect((await prefsOf(deleted)).notify.habit).toEqual({
      enabled: true,
      time: '21:00',
      text: '删了开头',
      full: true,
    })

    // 整框清空/和默认一样 -> 用回原来的（带开头）。
    const cleared = await request(
      'PATCH',
      '/api/prefs',
      {
        notify: {
          habit: {
            enabled: true,
            time: '21:00',
            text: '【小日子】🌙 还有 {几个} 个习惯未打卡：{习惯}',
            full: true,
          },
        },
      },
      ck,
    )
    expect(cleared.status).toBe(200)
    expect((await prefsOf(cleared)).notify.habit).toEqual({
      enabled: true,
      time: '21:00',
    })
  })
})
