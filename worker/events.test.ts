import { env } from 'cloudflare:test'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  expandCalendar,
  type CalendarEventSource,
  type CalendarOverrideSource,
} from '../shared/logic/calendarItems.ts'
import { addDays } from '../shared/logic/dateTime.ts'
import app from './index.ts'
import {
  generateSessionToken,
  hashSessionToken,
  sessionCookieName,
} from './auth/session.ts'
import { resetClock, setClock } from './platform/clock.ts'
import { newUuidV7 } from './platform/id.ts'
import {
  createGatedBatchDb,
  createHeldSecondReadDb,
  execSql,
  insertUser,
  prepareDatabase,
  queryAll,
} from './platform/test-utils.ts'

const PEPPER = 'p'.repeat(43)
const BASE = 'https://example.com'
const NOW = Date.UTC(2026, 11, 15, 4, 0, 0)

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
  headers: Record<string, string> = {},
): Promise<Response> {
  const allHeaders: Record<string, string> = { ...headers }
  if (token) allHeaders.cookie = cookie(token)
  if (
    method !== 'GET' &&
    method !== 'HEAD' &&
    method !== 'OPTIONS' &&
    allHeaders.origin === undefined
  ) {
    allHeaders.origin = BASE
  }
  const init: RequestInit = { method, headers: allHeaders }
  if (body !== undefined) {
    allHeaders['content-type'] = 'application/json'
    init.body = JSON.stringify(body)
  }
  return app.request(`${BASE}${path}`, init, testEnv())
}

function deferred(): {
  promise: Promise<void>
  resolve: () => void
} {
  let resolve = () => {}
  const promise = new Promise<void>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

async function json<T = Record<string, unknown>>(res: Response): Promise<T> {
  return (await res.json()) as T
}

interface EventDtoLike {
  id: string
  title: string
  categoryId: string | null
  date: string
  allDay: boolean
  startTime: string | null
  endTime: string | null
  remindMinutes?: number | null
  completedAt: string | null
  repeat?: unknown
  rule?: unknown
  saveId?: string
  updatedAt?: string
}

interface OverrideDtoLike {
  id: string
  eventId: string
  occurrenceDate: string
  action: 'cancel' | 'modify'
  patch: Record<string, unknown>
  completedAt: string | null
}

interface EventsResponse {
  events: EventDtoLike[]
  overrides: OverrideDtoLike[]
}

const BASE_INPUT = {
  kind: 'event',
  title: '写作业',
  note: '',
  date: '2026-12-15',
  allDay: false,
  startTime: '14:00',
  endTime: '15:00',
  categoryId: null as string | null,
  remindMinutes: null as number | null,
  repeat: { type: 'none' },
}

function input(overrides: Record<string, unknown> = {}) {
  return { ...BASE_INPUT, ...overrides }
}

async function createEvent(
  token: string,
  overrides: Record<string, unknown> = {},
  id: string = newUuidV7(),
  explicitSaveId?: string,
): Promise<{
  id: string
  res: Response
  updatedAt: string
  saveId: string
}> {
  const saveId = explicitSaveId ?? newUuidV7()
  const res = await request('POST', '/api/events', token, {
    id,
    saveId,
    ...input(overrides),
  })
  let updatedAt = '2000-01-01T00:00:00.000Z'
  let returnedSaveId = saveId
  if (res.status === 201) {
    const clone = res.clone()
    const body = (await clone.json()) as {
      event?: { updatedAt?: string; saveId?: string }
    }
    if (body.event?.updatedAt) updatedAt = body.event.updatedAt
    if (body.event?.saveId) returnedSaveId = body.event.saveId
  }
  return { id, res, updatedAt, saveId: returnedSaveId }
}

async function getEvents(
  token: string,
  from = '2026-12-01',
  to = '2026-12-31',
): Promise<EventsResponse> {
  const res = await request(
    'GET',
    `/api/events?from=${from}&to=${to}`,
    token,
  )
  expect(res.status).toBe(200)
  return json<EventsResponse>(res)
}

async function expandFromApi(
  token: string,
  from = '2026-12-01',
  to = '2026-12-31',
) {
  const body = await getEvents(token, from, to)
  return {
    body,
    items: expandCalendar(
      body.events as unknown as CalendarEventSource[],
      body.overrides as unknown as CalendarOverrideSource[],
      from,
      to,
    ),
  }
}

async function getCategories(
  token: string,
): Promise<Array<{ id: string; name: string; isDefault: boolean; eventCount: number }>> {
  const res = await request('GET', '/api/categories', token)
  expect(res.status).toBe(200)
  return (await json<{ categories: Array<{
    id: string
    name: string
    isDefault: boolean
    eventCount: number
  }> }>(res)).categories
}

async function patchEvent(
  token: string,
  id: string,
  body: unknown,
): Promise<Response> {
  // 旧用例只关心各自的改动；没写 baseSaveId 时取数据库里当前那条，相当于
  // 打开弹窗时 GET 到的值。新加的用例会显式传 baseSaveId 验证比对逻辑。
  let payload = body
  if (
    body !== null &&
    typeof body === 'object' &&
    !Array.isArray(body) &&
    (!Object.prototype.hasOwnProperty.call(body, 'baseSaveId') ||
      !Object.prototype.hasOwnProperty.call(body, 'saveId'))
  ) {
    const rows = await queryAll<{ save_id: string }>(
      `SELECT save_id FROM events WHERE id = ?`,
      [id],
    )
    payload = {
      ...(Object.prototype.hasOwnProperty.call(body, 'saveId')
        ? {}
        : { saveId: newUuidV7() }),
      ...(body as Record<string, unknown>),
      ...(Object.prototype.hasOwnProperty.call(body, 'baseSaveId')
        ? {}
        : { baseSaveId: rows[0]?.save_id || newUuidV7() }),
    }
  }
  return request('PATCH', `/api/events/${id}`, token, payload)
}

const WEEKLY_TUE = { type: 'weekly' }

function weeklyInput(overrides: Record<string, unknown> = {}) {
  return input({ date: '2026-12-01', repeat: WEEKLY_TUE, ...overrides })
}

async function insertOverrideDirect(params: {
  eventId: string
  userId: string
  occurrenceDate: string
  action?: string
  patch?: unknown
  completedAt?: string | null
}): Promise<void> {
  await execSql(
    `INSERT INTO event_overrides (
      id, event_id, user_id, occurrence_date, action, patch, completed_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [
      newUuidV7(),
      params.eventId,
      params.userId,
      params.occurrenceDate,
      params.action ?? 'modify',
      typeof params.patch === 'string'
        ? params.patch
        : JSON.stringify(params.patch ?? {}),
      params.completedAt ?? null,
    ],
  )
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

describe('日程接口权限与入参', () => {
  it('未登录 401；Origin 不对 403；多余字段 400', async () => {
    const eventId = newUuidV7()
    for (const [method, path, body] of [
      ['GET', '/api/events?from=2026-12-01&to=2026-12-31', undefined],
      ['POST', '/api/events', { id: eventId, saveId: newUuidV7(), ...input() }],
      ['PATCH', `/api/events/${eventId}`, { scope: 'all', occurrenceDate: '2026-12-15', baseSaveId: newUuidV7(), input: input() }],
      ['DELETE', `/api/events/${eventId}?scope=all`, undefined],
      ['POST', `/api/events/${eventId}/restore`, { scope: 'all' }],
      ['PUT', `/api/events/${eventId}/completion`, { occurrenceDate: '2026-12-15', completed: true }],
    ] as const) {
      const res = await request(method, path, null, body)
      expect(res.status, `${method} ${path}`).toBe(401)
    }
    const token = await createSession('u1')
    for (const [method, path, body] of [
      ['POST', '/api/events', { id: eventId, saveId: newUuidV7(), ...input() }],
      ['PATCH', `/api/events/${eventId}`, { scope: 'all', occurrenceDate: '2026-12-15', baseSaveId: newUuidV7(), input: input() }],
      ['DELETE', `/api/events/${eventId}?scope=all`, undefined],
      ['POST', `/api/events/${eventId}/restore`, { scope: 'all' }],
      ['PUT', `/api/events/${eventId}/completion`, { occurrenceDate: '2026-12-15', completed: true }],
    ] as const) {
      const res = await request(
        method,
        path,
        token,
        body,
        { origin: 'https://evil.example' },
      )
      expect(res.status, `${method} ${path}`).toBe(403)
    }

    const created = await createEvent(token)
    expect(created.res.status).toBe(201)
    expect(
      (
        await request('POST', '/api/events', token, {
          id: newUuidV7(),
          saveId: newUuidV7(),
          ...input(),
          extra: true,
        })
      ).status,
    ).toBe(400)
    expect(
      (
        await patchEvent(token, created.id, {
          scope: 'all',
          occurrenceDate: '2026-12-15',
          input: input(),
          extra: true,
        })
      ).status,
    ).toBe(400)
    expect(
      (
        await patchEvent(token, created.id, {
          scope: 'all',
          occurrenceDate: '2026-12-15',
          input: { ...input(), extra: true },
        })
      ).status,
    ).toBe(400)
    expect(
      (
        await request(
          'PUT',
          `/api/events/${created.id}/completion`,
          token,
          { occurrenceDate: '2026-12-15', completed: true, extra: true },
        )
      ).status,
    ).toBe(400)
    expect(
      (
        await request('POST', `/api/events/${created.id}/restore`, token, {
          scope: 'all',
          extra: true,
        })
      ).status,
    ).toBe(400)
    expect(
      (
        await request(
          'GET',
          '/api/events?from=2026-01-01&to=2027-02-05',
          token,
        )
      ).status,
    ).toBe(400)
  })

  it('GET 范围最多 400 天；库里 JSON 坏了不报错', async () => {
    const token = await createSession('u1')
    expect(
      (
        await request(
          'GET',
          '/api/events?from=2026-01-01&to=2027-02-04',
          token,
        )
      ).status,
    ).toBe(200)
    expect(
      (
        await request(
          'GET',
          '/api/events?from=2026-01-01&to=2027-02-05',
          token,
        )
      ).status,
    ).toBe(400)

    await getCategories(token)
    await execSql(
      `INSERT INTO events (
        id, user_id, title, note, kind, date, all_day, rule_type, rule_params
      ) VALUES ('bad-rule', 'u1', '坏规则', '', 'event', '2026-12-02', 1,
        'rrule', '{bad')`,
    )
    await execSql(
      `INSERT INTO event_overrides (
        id, event_id, user_id, occurrence_date, action, patch
      ) VALUES ('bad-override', 'bad-rule', 'u1', '2026-12-02', 'modify', '{bad')`,
    )
    const body = await getEvents(token)
    expect(body.events.map((item) => item.id)).toContain('bad-rule')
    expect(
      body.overrides.find((item) => item.id === 'bad-override')?.patch,
    ).toEqual({})
  })
})

describe('甲看不到、改不了、删不了、勾不了、撤销不了乙的任何东西', () => {
  it('别人和不存在的事件都是 404；乙的分类 id 不能用', async () => {
    const tokenA = await createSession('u1')
    const tokenB = await createSession('u2')
    const categoriesB = await getCategories(tokenB)
    const categoryB = categoriesB[0].id
    const createdB = await createEvent(tokenB, {
      categoryId: categoryB,
      repeat: WEEKLY_TUE,
      date: '2026-12-01',
    })
    expect(createdB.res.status).toBe(201)
    const eventB = createdB.id
    const missingId = newUuidV7()

    const listA = await getEvents(tokenA)
    expect(listA.events).toHaveLength(0)

    const patchB = await patchEvent(tokenA, eventB, {
      scope: 'all',
      occurrenceDate: '2026-12-15',
      input: weeklyInput(),
    })
    const patchMissing = await patchEvent(tokenA, missingId, {
      scope: 'all',
      occurrenceDate: '2026-12-15',
      input: weeklyInput(),
    })
    expect(patchB.status).toBe(404)
    expect(patchMissing.status).toBe(404)
    expect(await json(patchB)).toEqual(await json(patchMissing))

    const deleteB = await request(
      'DELETE',
      `/api/events/${eventB}?scope=all`,
      tokenA,
    )
    const deleteMissing = await request(
      'DELETE',
      `/api/events/${missingId}?scope=all`,
      tokenA,
    )
    expect(deleteB.status).toBe(404)
    expect(await json(deleteB)).toEqual(await json(deleteMissing))

    const completeB = await request(
      'PUT',
      `/api/events/${eventB}/completion`,
      tokenA,
      { occurrenceDate: '2026-12-15', completed: true },
    )
    const completeMissing = await request(
      'PUT',
      `/api/events/${missingId}/completion`,
      tokenA,
      { occurrenceDate: '2026-12-15', completed: true },
    )
    expect(completeB.status).toBe(404)
    expect(await json(completeB)).toEqual(await json(completeMissing))

    const deletedByB = await request(
      'DELETE',
      `/api/events/${eventB}?scope=all`,
      tokenB,
    )
    expect(deletedByB.status).toBe(200)
    const restoreB = await request(
      'POST',
      `/api/events/${eventB}/restore`,
      tokenA,
      { scope: 'all' },
    )
    const restoreMissing = await request(
      'POST',
      `/api/events/${missingId}/restore`,
      tokenA,
      { scope: 'all' },
    )
    expect(restoreB.status).toBe(404)
    expect(await json(restoreB)).toEqual(await json(restoreMissing))
    const restoredByB = await request(
      'POST',
      `/api/events/${eventB}/restore`,
      tokenB,
      { scope: 'all' },
    )
    expect(restoredByB.status).toBe(200)

    const useB = await request('POST', '/api/events', tokenA, {
      id: newUuidV7(),
      saveId: newUuidV7(),
      ...input({ categoryId: categoryB }),
    })
    expect(useB.status).toBe(400)
    const createdA = await createEvent(tokenA)
    const patchUseB = await patchEvent(tokenA, createdA.id, {
      scope: 'all',
      occurrenceDate: '2026-12-15',
      input: input({ categoryId: categoryB }),
    })
    expect(patchUseB.status).toBe(400)
    expect((await getCategories(tokenA)).some((c) => c.id === categoryB)).toBe(
      false,
    )
  })
})

describe('删除分类后的日程和单次改动', () => {
  it('日程一条不少、算进「其他」；单次改动分类归一；原来的分类没换也能存；「其他」改名后一样', async () => {
    const token = await createSession('u1')
    const defaultCategory = (await getCategories(token)).find(
      (item) => item.isDefault,
    )
    if (!defaultCategory) throw new Error('缺少默认分类')
    const createTemp = async (name: string) => {
      const res = await request('POST', '/api/categories', token, {
        name,
        color: 'red',
      })
      expect(res.status).toBe(201)
      return (await json<{ category: { id: string } }>(res)).category.id
    }
    const temp = await createTemp('临时')
    const temp2 = await createTemp('临时二')

    const eventRes = await createEvent(token, {
      title: '用临时分类',
      categoryId: temp,
    })
    expect(eventRes.res.status).toBe(201)
    const recurringRes = await createEvent(token, {
      title: '重复日程',
      categoryId: null,
      date: '2026-12-15',
      repeat: WEEKLY_TUE,
    })
    const recurringId = recurringRes.id
    const overrideRes = await patchEvent(token, recurringId, {
      scope: 'one',
      occurrenceDate: '2026-12-22',
      input: input({
        title: '重复日程',
        date: '2026-12-22',
        repeat: WEEKLY_TUE,
        categoryId: temp2,
      }),
    })
    expect(overrideRes.status).toBe(200)
    expect(
      (
        await request('DELETE', `/api/categories/${temp}`, token)
      ).status,
    ).toBe(200)
    expect(
      (
        await request('DELETE', `/api/categories/${temp2}`, token)
      ).status,
    ).toBe(200)

    const list = await getEvents(token)
    expect(list.events.map((item) => item.id)).toContain(eventRes.id)
    expect(
      list.events.find((item) => item.id === eventRes.id)?.categoryId,
    ).toBe(defaultCategory.id)
    const override = list.overrides.find(
      (item) =>
        item.eventId === recurringId &&
        item.occurrenceDate === '2026-12-22',
    )
    expect(override?.patch.categoryId).toBe(defaultCategory.id)
    const categories = await getCategories(token)
    expect(
      categories.find((item) => item.id === defaultCategory.id)?.eventCount,
    ).toBeGreaterThanOrEqual(1)
    // 日程还在，没被删除
    const rows = await queryAll<{ count: number }>(
      `SELECT count(*) AS count FROM events WHERE id = ? AND deleted_at IS NULL`,
      [eventRes.id],
    )
    expect(Number(rows[0].count)).toBe(1)

    // 改日程时原来的分类已删除、用户没换分类：带原来那个 id 也能存上
    const patchOld = await patchEvent(token, eventRes.id, {
      scope: 'all',
      occurrenceDate: '2026-12-15',
      input: input({
        title: '改个标题',
        date: '2026-12-15',
        categoryId: temp,
      }),
    })
    expect(patchOld.status).toBe(200)

    // 「其他」改名后，读和删分类后的归类仍按 is_default
    expect(
      (
        await request(
          'PATCH',
          `/api/categories/${defaultCategory.id}`,
          token,
          { name: '杂事', color: 'orange' },
        )
      ).status,
    ).toBe(200)
    const afterRename = await getEvents(token)
    expect(
      afterRename.events.find((item) => item.id === eventRes.id)?.categoryId,
    ).toBe(defaultCategory.id)
  })
})

describe('改、删、撤销与 expandCalendar 展开对日期', () => {
  it('E7 接口走一遍：这次和以后改时间，拆成两段', async () => {
    const token = await createSession('u1')
    const created = await createEvent(token, {
      date: '2026-12-01',
      repeat: {
        type: 'custom',
        n: 1,
        unit: 'week',
        weekdays: ['TU'],
        end: { type: 'count', count: 5 },
      },
    })
    expect(created.res.status).toBe(201)
    const newId = newUuidV7()
    const patched = await patchEvent(token, created.id, {
      scope: 'after',
      occurrenceDate: '2026-12-15',
      newId,
      input: input({
        date: '2026-12-15',
        startTime: '15:00',
        endTime: '16:00',
        repeat: {
          type: 'custom',
          n: 1,
          unit: 'week',
          weekdays: ['TU'],
          end: { type: 'count', count: 5 },
        },
      }),
    })
    expect(patched.status).toBe(200)
    const { items } = await expandFromApi(token)
    expect(
      items.map((item) => ({
        date: item.date,
        time: item.startTime,
      })),
    ).toEqual([
      { date: '2026-12-01', time: '14:00' },
      { date: '2026-12-08', time: '14:00' },
      { date: '2026-12-15', time: '15:00' },
      { date: '2026-12-22', time: '15:00' },
      { date: '2026-12-29', time: '15:00' },
    ])
  })

  it('E10 接口走一遍：日期改后完成和删除跟着挪', async () => {
    const token = await createSession('u1')
    const created = await createEvent(token, {
      date: '2026-12-01',
      repeat: WEEKLY_TUE,
    })
    const completed = await request(
      'PUT',
      `/api/events/${created.id}/completion`,
      token,
      { occurrenceDate: '2026-12-08', completed: true },
    )
    expect(completed.status).toBe(200)
    const removed = await request(
      'DELETE',
      `/api/events/${created.id}?scope=one&occurrenceDate=2026-12-29`,
      token,
    )
    expect(removed.status).toBe(200)
    const patched = await patchEvent(token, created.id, {
      scope: 'all',
      occurrenceDate: '2026-12-22',
      input: input({ date: '2026-12-23', repeat: WEEKLY_TUE }),
    })
    expect(patched.status).toBe(200)
    const { items } = await expandFromApi(token)
    expect(
      items.map((item) => ({ date: item.date, completed: item.completed })),
    ).toEqual([
      { date: '2026-12-02', completed: false },
      { date: '2026-12-09', completed: true },
      { date: '2026-12-16', completed: false },
      { date: '2026-12-23', completed: false },
    ])
  })

  it('E11 接口走一遍：改全部只去掉真改了的那组，单独改过的时间留着', async () => {
    const token = await createSession('u1')
    const created = await createEvent(token, {
      date: '2026-12-01',
      repeat: WEEKLY_TUE,
    })
    const one = await patchEvent(token, created.id, {
      scope: 'one',
      occurrenceDate: '2026-12-15',
      input: input({
        title: '单独改过的标题',
        date: '2026-12-15',
        startTime: '15:00',
        endTime: '16:00',
        repeat: WEEKLY_TUE,
      }),
    })
    expect(one.status).toBe(200)
    const all = await patchEvent(token, created.id, {
      scope: 'all',
      occurrenceDate: '2026-12-22',
      input: input({
        title: '新标题',
        date: '2026-12-22',
        repeat: WEEKLY_TUE,
      }),
    })
    expect(all.status).toBe(200)
    const { body, items } = await expandFromApi(token)
    expect(body.overrides).toHaveLength(1)
    expect(body.overrides[0].patch).toEqual({
      startTime: '15:00',
      endTime: '16:00',
    })
    const target = items.find((item) => item.date === '2026-12-15')
    expect(target).toMatchObject({
      title: '新标题',
      startTime: '15:00',
      endTime: '16:00',
    })
    for (const item of items) {
      expect(item.title).toBe('新标题')
    }
  })

  it('E13 接口走一遍：单独挪到 12-23，再改全部标题不丢这个挪动', async () => {
    const token = await createSession('u1')
    const created = await createEvent(token, {
      date: '2026-12-01',
      repeat: WEEKLY_TUE,
    })
    const one = await patchEvent(token, created.id, {
      scope: 'one',
      occurrenceDate: '2026-12-22',
      input: input({
        date: '2026-12-23',
        repeat: WEEKLY_TUE,
      }),
    })
    expect(one.status).toBe(200)
    const all = await patchEvent(token, created.id, {
      scope: 'all',
      occurrenceDate: '2026-12-22',
      input: input({
        title: '新标题',
        date: '2026-12-23',
        repeat: WEEKLY_TUE,
      }),
    })
    expect(all.status).toBe(200)
    const { body, items } = await expandFromApi(token)
    expect(items.map((item) => item.date)).toEqual([
      '2026-12-01',
      '2026-12-08',
      '2026-12-15',
      '2026-12-23',
      '2026-12-29',
    ])
    expect(items.every((item) => item.title === '新标题')).toBe(true)
    expect(body.overrides[0]).toMatchObject({
      occurrenceDate: '2026-12-22',
      action: 'modify',
      patch: { date: '2026-12-23' },
    })
  })

  it('删全部、删只这一次、删这次和以后，撤销后和删前完全一样', async () => {
    const token = await createSession('u1')
    const single = await createEvent(token, {
      title: '单个日程',
      date: '2026-12-15',
    })
    const completed = await request(
      'PUT',
      `/api/events/${single.id}/completion`,
      token,
      { occurrenceDate: '2026-12-15', completed: true },
    )
    const completedAt = (
      await json<{ event: { completedAt: string } }>(completed)
    ).event.completedAt
    const delAll = await request(
      'DELETE',
      `/api/events/${single.id}?scope=all`,
      token,
    )
    expect(delAll.status).toBe(200)
    const delAllBody = await json<{
      scope: string
      previousSaveId: string
      saveId: string
    }>(delAll)
    expect(delAllBody).toMatchObject({ scope: 'all' })
    expect(delAllBody.previousSaveId).toBe(single.saveId)
    expect(delAllBody.saveId).not.toBe(delAllBody.previousSaveId)
    expect((await getEvents(token)).events).toHaveLength(0)
    const restoredAll = await request(
      'POST',
      `/api/events/${single.id}/restore`,
      token,
      { scope: 'all' },
    )
    expect(restoredAll.status).toBe(200)
    expect(
      (await json<{ event: { completedAt: string } }>(restoredAll)).event
        .completedAt,
    ).toBe(completedAt)

    const recurring = await createEvent(token, {
      title: '重复日程',
      date: '2026-12-01',
      repeat: WEEKLY_TUE,
    })
    const changedOne = await patchEvent(token, recurring.id, {
      scope: 'one',
      occurrenceDate: '2026-12-22',
      input: input({
        title: '这此单独改',
        date: '2026-12-22',
        startTime: '16:00',
        endTime: '17:00',
        repeat: WEEKLY_TUE,
      }),
    })
    expect(changedOne.status).toBe(200)
    await request(
      'PUT',
      `/api/events/${recurring.id}/completion`,
      token,
      { occurrenceDate: '2026-12-22', completed: true },
    )
    const beforeOne = await expandFromApi(token)
    const beforeOneItem = beforeOne.items.find(
      (item) => item.date === '2026-12-22',
    )
    expect(beforeOneItem?.completed).toBe(true)

    const delOne = await request(
      'DELETE',
      `/api/events/${recurring.id}?scope=one&occurrenceDate=2026-12-22`,
      token,
    )
    expect(delOne.status).toBe(200)
    const afterOne = await expandFromApi(token)
    expect(
      afterOne.items.some((item) => item.date === '2026-12-22'),
    ).toBe(false)
    const cancelRow = afterOne.body.overrides.find(
      (item) => item.occurrenceDate === '2026-12-22',
    )
    expect(cancelRow?.action).toBe('cancel')
    expect(cancelRow?.completedAt).not.toBeNull()
    expect(cancelRow?.patch.title).toBe('这此单独改')

    const restoreOne = await request(
      'POST',
      `/api/events/${recurring.id}/restore`,
      token,
      { scope: 'one', occurrenceDate: '2026-12-22' },
    )
    expect(restoreOne.status).toBe(200)
    const afterRestoreOne = await expandFromApi(token)
    const restoredItem = afterRestoreOne.items.find(
      (item) => item.date === '2026-12-22',
    )
    expect(restoredItem).toMatchObject({
      title: '这此单独改',
      startTime: '16:00',
      endTime: '17:00',
      completed: true,
    })

    const delAfter = await request(
      'DELETE',
      `/api/events/${recurring.id}?scope=after&occurrenceDate=2026-12-22`,
      token,
    )
    expect(delAfter.status).toBe(200)
    const delAfterBody = await json<{
      scope: string
      previousRrule: string
    }>(delAfter)
    expect(delAfterBody.scope).toBe('after')
    expect(delAfterBody.previousRrule).toBe(
      'FREQ=WEEKLY;BYDAY=TU;WKST=MO',
    )
    const afterDeleteAfter = await expandFromApi(token)
    expect(
      afterDeleteAfter.items
        .filter((item) => item.eventId === recurring.id)
        .map((item) => item.date),
    ).toEqual(['2026-12-01', '2026-12-08', '2026-12-15'])
    const restoreAfter = await request(
      'POST',
      `/api/events/${recurring.id}/restore`,
      token,
      { scope: 'after', rrule: delAfterBody.previousRrule },
    )
    expect(restoreAfter.status).toBe(200)
    const afterRestoreAfter = await expandFromApi(token)
    const restoredRecurring = afterRestoreAfter.items.filter(
      (item) => item.eventId === recurring.id,
    )
    expect(restoredRecurring.map((item) => item.date)).toEqual([
      '2026-12-01',
      '2026-12-08',
      '2026-12-15',
      '2026-12-22',
      '2026-12-29',
    ])
    expect(
      restoredRecurring.find((item) => item.date === '2026-12-22'),
    ).toMatchObject({
      title: '这此单独改',
      completed: true,
    })
    const badRestore = await request(
      'POST',
      `/api/events/${recurring.id}/restore`,
      token,
      { scope: 'after', rrule: 'FREQ=HOURLY' },
    )
    expect(badRestore.status).toBe(400)

    // 从第一次起删等于全部，返回里写明实际做的是哪一种
    const fromFirst = await request(
      'DELETE',
      `/api/events/${recurring.id}?scope=after&occurrenceDate=2026-12-01`,
      token,
    )
    expect(fromFirst.status).toBe(200)
    const fromFirstBody = await json<{
      scope: string
      previousSaveId: string
      saveId: string
    }>(fromFirst)
    expect(fromFirstBody).toMatchObject({ scope: 'all' })
    expect(fromFirstBody.saveId).not.toBe(fromFirstBody.previousSaveId)
    expect((await getEvents(token)).events).toHaveLength(1)
  })
})

describe('同一个 id、同一个 newId 重发', () => {
  it('POST 同一个 id 已经有了返回 409、不覆盖也不恢复；别人的 id 是 409', async () => {
    const tokenA = await createSession('u1')
    const tokenB = await createSession('u2')
    const id = newUuidV7()
    const first = await createEvent(tokenA, { title: '第一次' }, id)
    expect(first.res.status).toBe(201)
    const second = await createEvent(tokenA, { title: '第二次' }, id)
    expect(second.res.status).toBe(409)
    const rows = await queryAll<{ count: number; title: string }>(
      `SELECT count(*) AS count, max(title) AS title FROM events WHERE id = ?`,
      [id],
    )
    expect(Number(rows[0].count)).toBe(1)
    expect(rows[0].title).toBe('第一次')

    const removed = await createEvent(tokenA, { title: '删掉' })
    expect(removed.res.status).toBe(201)
    const del = await request(
      'DELETE',
      `/api/events/${removed.id}?scope=all`,
      tokenA,
    )
    expect(del.status).toBe(200)
    const recreate = await createEvent(tokenA, { title: '想恢复' }, removed.id)
    expect(recreate.res.status).toBe(409)
    const removedRows = await queryAll<{ deleted_at: string | null; title: string }>(
      `SELECT deleted_at, title FROM events WHERE id = ?`,
      [removed.id],
    )
    expect(removedRows[0]?.deleted_at).not.toBeNull()
    expect(removedRows[0]?.title).toBe('删掉')

    const other = await createEvent(tokenB, { title: '乙' }, id)
    expect(other.res.status).toBe(409)
    expect(
      (await getEvents(tokenB)).events.some((item) => item.id === id),
    ).toBe(false)

    const concurrentId = newUuidV7()
    const [one, two] = await Promise.all([
      createEvent(tokenA, { title: '并发' }, concurrentId),
      createEvent(tokenA, { title: '并发' }, concurrentId),
    ])
    expect([one.res.status, two.res.status].sort()).toEqual([201, 409])
    const concurrentRows = await queryAll<{ count: number }>(
      `SELECT count(*) AS count FROM events WHERE id = ?`,
      [concurrentId],
    )
    expect(Number(concurrentRows[0].count)).toBe(1)
  })

  it('PATCH after 同一个 newId 已经有了返回 409，不拆第二次也不重复写', async () => {
    const token = await createSession('u1')
    const created = await createEvent(token, {
      date: '2026-12-01',
      repeat: WEEKLY_TUE,
    })
    const newId = newUuidV7()
    const body = {
      scope: 'after',
      occurrenceDate: '2026-12-15',
      newId,
      input: input({
        date: '2026-12-15',
        startTime: '15:00',
        endTime: '16:00',
        repeat: WEEKLY_TUE,
      }),
    }
    const first = await patchEvent(token, created.id, body)
    expect(first.status).toBe(200)
    const second = await patchEvent(token, created.id, body)
    expect(second.status).toBe(409)
    const rows = await queryAll<{ count: number }>(
      `SELECT count(*) AS count FROM events WHERE user_id = 'u1'`,
    )
    expect(Number(rows[0].count)).toBe(2)
    const { items } = await expandFromApi(token)
    expect(items.map((item) => item.date)).toEqual([
      '2026-12-01',
      '2026-12-08',
      '2026-12-15',
      '2026-12-22',
      '2026-12-29',
    ])

    const created2 = await createEvent(token, {
      date: '2026-12-01',
      repeat: WEEKLY_TUE,
    })
    const newId2 = newUuidV7()
    const concurrentBody = {
      scope: 'after',
      occurrenceDate: '2026-12-15',
      newId: newId2,
      input: input({
        date: '2026-12-15',
        startTime: '15:00',
        endTime: '16:00',
        repeat: WEEKLY_TUE,
      }),
    }
    const responses = await Promise.all([
      patchEvent(token, created2.id, concurrentBody),
      patchEvent(token, created2.id, concurrentBody),
    ])
    expect(responses.map((res) => res.status).sort()).toEqual([200, 409])
    const rows2 = await queryAll<{ count: number }>(
      `SELECT count(*) AS count FROM events WHERE user_id = 'u1'`,
    )
    expect(Number(rows2[0].count)).toBe(4)
  })
})

describe('完成、边界和批量', () => {
  it('完成：不重复、重复、截止都能勾；重复发不变完成时间', async () => {
    const token = await createSession('u1')
    const single = await createEvent(token, { date: '2020-01-01' })
    const first = await request(
      'PUT',
      `/api/events/${single.id}/completion`,
      token,
      { occurrenceDate: '2020-01-01', completed: true },
    )
    expect(first.status).toBe(200)
    const firstCompletedAt = (
      await json<{ event: { completedAt: string } }>(first)
    ).event.completedAt
    setClock(() => NOW + 60_000)
    const again = await request(
      'PUT',
      `/api/events/${single.id}/completion`,
      token,
      { occurrenceDate: '2020-01-01', completed: true },
    )
    expect(
      (await json<{ event: { completedAt: string } }>(again)).event
        .completedAt,
    ).toBe(firstCompletedAt)
    const uncheck = await request(
      'PUT',
      `/api/events/${single.id}/completion`,
      token,
      { occurrenceDate: '2020-01-01', completed: false },
    )
    expect(
      (await json<{ event: { completedAt: string | null } }>(uncheck)).event
        .completedAt,
    ).toBeNull()
    const uncheckAgain = await request(
      'PUT',
      `/api/events/${single.id}/completion`,
      token,
      { occurrenceDate: '2020-01-01', completed: false },
    )
    expect(uncheckAgain.status).toBe(200)

    const deadline = await createEvent(token, {
      kind: 'deadline',
      allDay: false,
      startTime: '23:59',
      endTime: null,
      remindMinutes: null,
      date: '2026-12-20',
    })
    const deadlineDone = await request(
      'PUT',
      `/api/events/${deadline.id}/completion`,
      token,
      { occurrenceDate: '2026-12-20', completed: true },
    )
    expect(deadlineDone.status).toBe(200)
    expect(
      (await json<{ event: { completedAt: string | null } }>(deadlineDone))
        .event.completedAt,
    ).not.toBeNull()

    const recurring = await createEvent(token, {
      date: '2026-12-01',
      repeat: WEEKLY_TUE,
    })
    const r1 = await request(
      'PUT',
      `/api/events/${recurring.id}/completion`,
      token,
      { occurrenceDate: '2026-12-15', completed: true },
    )
    expect(r1.status).toBe(200)
    const r1Time = (
      await queryAll<{ completed_at: string }>(
        `SELECT completed_at FROM event_overrides
         WHERE event_id = ? AND occurrence_date = '2026-12-15'`,
        [recurring.id],
      )
    )[0].completed_at
    setClock(() => NOW + 120_000)
    const r1Again = await request(
      'PUT',
      `/api/events/${recurring.id}/completion`,
      token,
      { occurrenceDate: '2026-12-15', completed: true },
    )
    expect(r1Again.status).toBe(200)
    expect(
      (await json<{ event: { completedAt: string | null } }>(r1Again)).event
        .completedAt,
    ).toBeNull()
    const { items } = await expandFromApi(token)
    const done = items.find(
      (item) => item.eventId === recurring.id && item.date === '2026-12-15',
    )
    expect(done?.completed).toBe(true)
    expect(done?.completed).toBe(true)
    const overridesRows = await queryAll<{ completed_at: string }>(
      `SELECT completed_at FROM event_overrides
       WHERE event_id = ? AND occurrence_date = '2026-12-15'`,
      [recurring.id],
    )
    expect(overridesRows[0].completed_at).not.toBeNull()
    expect(overridesRows[0].completed_at).toBe(r1Time)

    const canceled = await request(
      'DELETE',
      `/api/events/${recurring.id}?scope=one&occurrenceDate=2026-12-22`,
      token,
    )
    expect(canceled.status).toBe(200)
    const completeCanceled = await request(
      'PUT',
      `/api/events/${recurring.id}/completion`,
      token,
      { occurrenceDate: '2026-12-22', completed: true },
    )
    expect(completeCanceled.status).toBe(409)
    const missingOccurrence = await request(
      'PUT',
      `/api/events/${recurring.id}/completion`,
      token,
      { occurrenceDate: '2026-12-16', completed: true },
    )
    expect(missingOccurrence.status).toBe(409)
  })

  it('PATCH 的 occurrenceDate 不是真会发生或已删除时 409；不重复只能 all', async () => {
    const token = await createSession('u1')
    const recurring = await createEvent(token, {
      date: '2026-12-01',
      repeat: WEEKLY_TUE,
    })
    const notActual = await patchEvent(token, recurring.id, {
      scope: 'one',
      occurrenceDate: '2026-12-16',
      input: input({ date: '2026-12-16', repeat: WEEKLY_TUE }),
    })
    expect(notActual.status).toBe(409)
    expect(
      (await json<{ error: { message: string } }>(notActual)).error.message,
    ).toBe('这条安排已经变了，刷新一下再改')
    await request(
      'DELETE',
      `/api/events/${recurring.id}?scope=one&occurrenceDate=2026-12-22`,
      token,
    )
    const canceled = await patchEvent(token, recurring.id, {
      scope: 'one',
      occurrenceDate: '2026-12-22',
      input: input({ date: '2026-12-22', repeat: WEEKLY_TUE }),
    })
    expect(canceled.status).toBe(409)

    const single = await createEvent(token, { date: '2026-12-15' })
    const one = await patchEvent(token, single.id, {
      scope: 'one',
      occurrenceDate: '2026-12-15',
      input: input(),
    })
    expect(one.status).toBe(400)
    const after = await patchEvent(token, single.id, {
      scope: 'after',
      occurrenceDate: '2026-12-15',
      newId: newUuidV7(),
      input: input(),
    })
    expect(after.status).toBe(400)
    const badRepeat = await patchEvent(token, single.id, {
      scope: 'all',
      occurrenceDate: '2026-12-15',
      input: input({
        repeat: {
          type: 'custom',
          n: 1,
          unit: 'week',
          weekdays: ['MO'],
          end: { type: 'until', date: '2026-12-15' },
        },
      }),
    })
    expect(badRepeat.status).toBe(400)
  })

  it('中途失败时一处都没写进去', async () => {
    const token = await createSession('u1')
    const created = await createEvent(token, {
      title: '原标题',
      date: '2026-12-01',
      repeat: WEEKLY_TUE,
    })
    await patchEvent(token, created.id, {
      scope: 'one',
      occurrenceDate: '2026-12-22',
      input: input({
        title: '单次',
        note: '单独备注',
        date: '2026-12-22',
        repeat: WEEKLY_TUE,
      }),
    })
    const before = await queryAll<{
      title: string
      updated_at: string
    }>(`SELECT title, updated_at FROM events WHERE id = ?`, [created.id])
    await execSql(
      `CREATE TRIGGER fail_override_insert
       BEFORE INSERT ON event_overrides
       WHEN NEW.occurrence_date = '2026-12-22'
       BEGIN SELECT RAISE(ABORT, 'boom'); END`,
    )
    try {
      const res = await patchEvent(token, created.id, {
        scope: 'all',
        occurrenceDate: '2026-12-22',
        input: input({
          title: '改后的标题',
          note: '单独备注',
          date: '2026-12-22',
          repeat: WEEKLY_TUE,
        }),
      })
      expect(res.status).toBe(500)
      expect(await res.text()).not.toContain('boom')
    } finally {
      await execSql('DROP TRIGGER IF EXISTS fail_override_insert')
    }
    const after = await queryAll<{
      title: string
      updated_at: string
    }>(`SELECT title, updated_at FROM events WHERE id = ?`, [created.id])
    expect(after[0]).toEqual(before[0])
    const overrides = await queryAll<{ occurrence_date: string; action: string }>(
      `SELECT occurrence_date, action FROM event_overrides
       WHERE event_id = ? ORDER BY occurrence_date`,
      [created.id],
    )
    expect(overrides).toEqual([
      { occurrence_date: '2026-12-22', action: 'modify' },
    ])
  })

  it('读完到写之间被另一个请求改过：比对 updated_at，后到的 409 不盖掉别人的改动', async () => {
    const token = await createSession('u1')
    const created = await createEvent(token, { title: '原样' })
    const reached = deferred()
    const release = deferred()
    const gatedDb = createGatedBatchDb(
      1,
      () => reached.resolve(),
      release.promise,
    )
    const headers = {
      'content-type': 'application/json',
      origin: BASE,
      cookie: cookie(token),
    }
    const firstPromise = app.request(
      `${BASE}/api/events/${created.id}`,
      {
        method: 'PATCH',
        headers,
        body: JSON.stringify({
          scope: 'all',
          occurrenceDate: '2026-12-15',
          baseSaveId: created.saveId,
          saveId: newUuidV7(),
          input: input({ title: '先读到的' }),
        }),
      },
      testEnv({ DB: gatedDb }),
    )
    await reached.promise
    const second = await patchEvent(token, created.id, {
      scope: 'all',
      occurrenceDate: '2026-12-15',
      input: input({ title: '后面改的' }),
    })
    expect(second.status).toBe(200)
    release.resolve()
    const first = await firstPromise
    expect(first.status).toBe(409)
    const rows = await queryAll<{ title: string }>(
      `SELECT title FROM events WHERE id = ?`,
      [created.id],
    )
    expect(rows[0].title).toBe('后面改的')
  })

  it('同一个开始日、每天重复；一条坏的规则或改动不影响其他日程', async () => {
    const token = await createSession('u1')
    const good = await createEvent(token, {
      title: '好的',
      date: '2026-12-15',
    })
    expect(good.res.status).toBe(201)
    await insertOverrideDirect({
      eventId: good.id,
      userId: 'u1',
      occurrenceDate: '2026-12-15',
      action: 'modify',
      patch: '{坏',
    })
    const { items } = await expandFromApi(token)
    expect(
      items.filter((item) => item.eventId === good.id)[0]?.title,
    ).toBe('好的')
  })

  it('200 条单次改动时能改「全部」', async () => {
    const token = await createSession('u1')
    const created = await createEvent(token, {
      title: '每天安排',
      date: '2026-01-01',
      repeat: { type: 'daily' },
    })
    expect(created.res.status).toBe(201)
    const dates: string[] = []
    let date = '2026-01-01'
    for (let index = 0; index < 200; index += 1) {
      dates.push(date)
      const parts = date.split('-').map(Number)
      const next = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2] + 1))
      date = `${next.getUTCFullYear()}-${String(next.getUTCMonth() + 1).padStart(2, '0')}-${String(next.getUTCDate()).padStart(2, '0')}`
    }
    for (const occurrenceDate of dates) {
      await insertOverrideDirect({
        eventId: created.id,
        userId: 'u1',
        occurrenceDate,
        action: 'modify',
        patch: { note: `备注 ${occurrenceDate}` },
      })
    }
    const res = await patchEvent(token, created.id, {
      scope: 'all',
      occurrenceDate: '2026-01-10',
      input: input({
        title: '新的标题',
        note: '备注 2026-01-10',
        date: '2026-01-10',
        repeat: { type: 'daily' },
      }),
    })
    expect(res.status).toBe(200)
    const body = await getEvents(token, '2026-01-01', '2026-07-19')
    expect(body.overrides).toHaveLength(200)
    expect(body.events[0].title).toBe('新的标题')
    const rows = await queryAll<{ count: number; titles: number }>(
      `SELECT count(*) AS count,
              sum(CASE WHEN json_extract(patch, '$.note') LIKE '备注 %' THEN 1 ELSE 0 END) AS titles
       FROM event_overrides WHERE event_id = ?`,
      [created.id],
    )
    expect(Number(rows[0].count)).toBe(200)
    expect(Number(rows[0].titles)).toBe(200)
  })
})

describe('返工新增：baseSaveId、同一天保留、第一次删一次、范围查询、分类和只写改动', () => {
  it('PATCH 必须带 baseSaveId；和数据库不一致返回 409；newId 已存在返回 409 且不再改', async () => {
    const token = await createSession('u1')
    const created = await createEvent(token, {
      date: '2026-12-01',
      repeat: { type: 'daily' },
    })
    expect(created.res.status).toBe(201)
    const eventId = created.id
    const currentSaveId = created.saveId

    const missing = await request('PATCH', `/api/events/${eventId}`, token, {
      scope: 'all',
      occurrenceDate: '2026-12-15',
      input: input({ date: '2026-12-15', repeat: { type: 'daily' } }),
    })
    expect(missing.status).toBe(400)

    const wrong = await patchEvent(token, eventId, {
      scope: 'all',
      occurrenceDate: '2026-12-15',
      baseSaveId: '2000-01-01T00:00:00.000Z',
      input: input({ title: '不该改成', date: '2026-12-15', repeat: { type: 'daily' } }),
    })
    expect(wrong.status).toBe(409)
    expect(
      (await json<{ error: { message: string } }>(wrong)).error.message,
    ).toBe('这条安排已经变了，刷新一下再改')

    const ok = await patchEvent(token, eventId, {
      scope: 'all',
      occurrenceDate: '2026-12-15',
      baseSaveId: currentSaveId,
      input: input({ title: '改一次', date: '2026-12-15', repeat: { type: 'daily' } }),
    })
    expect(ok.status).toBe(200)

    const oldAgain = await patchEvent(token, eventId, {
      scope: 'all',
      occurrenceDate: '2026-12-15',
      baseSaveId: currentSaveId,
      input: input({ title: '旧版本再存', date: '2026-12-15', repeat: { type: 'daily' } }),
    })
    expect(oldAgain.status).toBe(409)

    const daily = await createEvent(token, {
      date: '2026-12-01',
      repeat: { type: 'daily' },
    })
    expect(daily.res.status).toBe(201)
    const newId = newUuidV7()
    const body = {
      scope: 'after',
      occurrenceDate: '2026-12-15',
      baseSaveId: daily.saveId,
      newId,
      input: input({ date: '2026-12-14', repeat: { type: 'daily' } }),
    }
    const first = await patchEvent(token, daily.id, body)
    expect(first.status).toBe(200)
    const afterFirst = await expandFromApi(token)
    const expectedNewDates = Array.from(
      { length: 18 },
      (_, index) => `2026-12-${String(index + 14).padStart(2, '0')}`,
    )
    expect(
      afterFirst.items
        .filter((item) => item.eventId === newId)
        .map((item) => item.date),
    ).toEqual(expectedNewDates)
    const freshAfter = (await queryAll<{ date: string }>(
      `SELECT date FROM events WHERE id = ?`,
      [newId],
    ))[0]?.date
    expect(freshAfter).toBe('2026-12-14')

    const second = await patchEvent(token, daily.id, body)
    expect(second.status).toBe(409)
    const rowsAfterSecond = await queryAll<{ id: string; date: string }>(
      `SELECT id, date FROM events WHERE user_id = 'u1' AND id <> ? ORDER BY date`,
      [eventId],
    )
    expect(rowsAfterSecond).toHaveLength(2)
    expect(rowsAfterSecond.find((row) => row.id === newId)?.date).toBe(
      '2026-12-14',
    )
    const afterRetry = await expandFromApi(token)
    expect(
      afterRetry.items
        .filter((item) => item.eventId === newId)
        .map((item) => item.date),
    ).toEqual(expectedNewDates)
  })

  it('E23 第一次那天删只这一次：只少那一天，撤销后恢复原样', async () => {
    const token = await createSession('u1')
    const created = await createEvent(token, {
      date: '2026-12-01',
      repeat: WEEKLY_TUE,
    })
    expect(created.res.status).toBe(201)
    const del = await request(
      'DELETE',
      `/api/events/${created.id}?scope=one&occurrenceDate=2026-12-01`,
      token,
    )
    expect(del.status).toBe(200)
    const delBody = await json<{
      scope: string
      previousSaveId: string
      saveId: string
    }>(del)
    expect(delBody).toMatchObject({ scope: 'one' })
    expect(delBody.previousSaveId).toBe(created.saveId)
    expect(delBody.saveId).not.toBe(created.saveId)
    const afterDelete = await expandFromApi(token)
    expect(afterDelete.items.map((item) => item.date)).toEqual([
      '2026-12-08',
      '2026-12-15',
      '2026-12-22',
      '2026-12-29',
    ])
    expect((await getEvents(token)).events.map((item) => item.id)).toContain(
      created.id,
    )
    const restored = await request(
      'POST',
      `/api/events/${created.id}/restore`,
      token,
      { scope: 'one', occurrenceDate: '2026-12-01' },
    )
    expect(restored.status).toBe(200)
    const afterRestore = await expandFromApi(token)
    expect(afterRestore.items.map((item) => item.date)).toEqual([
      '2026-12-01',
      '2026-12-08',
      '2026-12-15',
      '2026-12-22',
      '2026-12-29',
    ])
  })

  it('首次被单独挪到更早的日期：那一天的查询也返回这条日程和这条改动，但不返回无关日程', async () => {
    const token = await createSession('u1')
    const moved = await createEvent(token, {
      date: '2027-01-05',
      repeat: WEEKLY_TUE,
    })
    expect(moved.res.status).toBe(201)
    const moveOne = await patchEvent(token, moved.id, {
      scope: 'one',
      occurrenceDate: '2027-01-05',
      input: input({ date: '2026-12-30', repeat: WEEKLY_TUE }),
    })
    expect(moveOne.status).toBe(200)
    const unrelated = await createEvent(token, {
      title: '二月才开始',
      date: '2027-02-02',
      repeat: WEEKLY_TUE,
    })
    expect(unrelated.res.status).toBe(201)

    const { body, items } = await expandFromApi(
      token,
      '2026-12-01',
      '2026-12-31',
    )
    expect(body.events.map((item) => item.id)).toContain(moved.id)
    expect(body.events.map((item) => item.id)).not.toContain(unrelated.id)
    expect(
      body.overrides.find(
        (item) =>
          item.eventId === moved.id &&
          item.occurrenceDate === '2027-01-05',
      )?.patch.date,
    ).toBe('2026-12-30')
    expect(
      items
        .filter((item) => item.eventId === moved.id)
        .map((item) => item.date),
    ).toEqual(['2026-12-30'])
  })

  it('E24 分类删掉后只改标题：单独改过的分类保留，日程原来的 category_id 不改写', async () => {
    const token = await createSession('u1')
    const defaultCategory = (await getCategories(token)).find(
      (item) => item.isDefault,
    )
    if (!defaultCategory) throw new Error('缺少默认分类')
    const createTemp = async (name: string) => {
      const res = await request('POST', '/api/categories', token, {
        name,
        color: 'red',
      })
      expect(res.status).toBe(201)
      return (await json<{ category: { id: string } }>(res)).category.id
    }
    const catA = await createTemp('甲')
    const catB = await createTemp('乙')
    const created = await createEvent(token, {
      title: '原标题',
      date: '2026-12-01',
      repeat: WEEKLY_TUE,
      categoryId: catA,
    })
    expect(created.res.status).toBe(201)
    const one = await patchEvent(token, created.id, {
      scope: 'one',
      occurrenceDate: '2026-12-08',
      input: input({
        title: '原标题',
        date: '2026-12-08',
        repeat: WEEKLY_TUE,
        categoryId: catB,
      }),
    })
    expect(one.status).toBe(200)
    expect(
      (await request('DELETE', `/api/categories/${catA}`, token)).status,
    ).toBe(200)
    const before = await getEvents(token)
    expect(
      before.events.find((item) => item.id === created.id)?.categoryId,
    ).toBe(defaultCategory.id)
    expect(
      before.overrides.find(
        (item) =>
          item.eventId === created.id &&
          item.occurrenceDate === '2026-12-08',
      )?.patch.categoryId,
    ).toBe(catB)

    const all = await patchEvent(token, created.id, {
      scope: 'all',
      occurrenceDate: '2026-12-22',
      input: input({
        title: '新标题',
        date: '2026-12-22',
        repeat: WEEKLY_TUE,
        categoryId: defaultCategory.id,
      }),
    })
    expect(all.status).toBe(200)
    const { body, items } = await expandFromApi(token)
    expect(items.every((item) => item.title === '新标题')).toBe(true)
    const itemB = items.find((item) => item.date === '2026-12-08')
    expect(itemB?.categoryId).toBe(catB)
    for (const item of items.filter((item) => item.date !== '2026-12-08')) {
      expect(item.categoryId).toBe(defaultCategory.id)
    }
    expect(
      body.overrides.find(
        (item) =>
          item.eventId === created.id &&
          item.occurrenceDate === '2026-12-08',
      )?.patch.categoryId,
    ).toBe(catB)
    const row = await queryAll<{ category_id: string | null }>(
      `SELECT category_id FROM events WHERE id = ?`,
      [created.id],
    )
    expect(row[0].category_id).toBe(catA)
  })

  it('改全部时没变的单次改动不被重写', async () => {
    const token = await createSession('u1')
    const created = await createEvent(token, {
      date: '2026-12-01',
      repeat: WEEKLY_TUE,
    })
    expect(created.res.status).toBe(201)
    await insertOverrideDirect({
      eventId: created.id,
      userId: 'u1',
      occurrenceDate: '2026-12-08',
      action: 'modify',
      patch: { note: '单独的备注' },
    })
    await execSql(
      `CREATE TRIGGER no_override_insert BEFORE INSERT ON event_overrides
       BEGIN SELECT RAISE(ABORT, 'override written'); END`,
    )
    await execSql(
      `CREATE TRIGGER no_override_update BEFORE UPDATE ON event_overrides
       BEGIN SELECT RAISE(ABORT, 'override written'); END`,
    )
    await execSql(
      `CREATE TRIGGER no_override_delete BEFORE DELETE ON event_overrides
       BEGIN SELECT RAISE(ABORT, 'override written'); END`,
    )
    try {
      const res = await patchEvent(token, created.id, {
        scope: 'all',
        occurrenceDate: '2026-12-22',
        input: input({
          title: '只改标题',
          date: '2026-12-22',
          repeat: WEEKLY_TUE,
        }),
      })
      expect(res.status).toBe(200)
    } finally {
      await execSql('DROP TRIGGER IF EXISTS no_override_insert')
      await execSql('DROP TRIGGER IF EXISTS no_override_update')
      await execSql('DROP TRIGGER IF EXISTS no_override_delete')
    }
    const overrides = await queryAll<{ occurrence_date: string; patch: string }>(
      `SELECT occurrence_date, patch FROM event_overrides
       WHERE event_id = ? ORDER BY occurrence_date`,
      [created.id],
    )
    expect(overrides).toHaveLength(1)
    expect(JSON.parse(overrides[0].patch)).toEqual({ note: '单独的备注' })
  })

  it('勾完成时也比对 updated_at：读到写完之间被改过就 409，不盖掉别人的改动', async () => {
    const token = await createSession('u1')
    const recurring = await createEvent(token, {
      date: '2026-12-01',
      repeat: WEEKLY_TUE,
    })
    expect(recurring.res.status).toBe(201)
    const reached = deferred()
    const release = deferred()
    const gatedDb = createGatedBatchDb(
      1,
      () => reached.resolve(),
      release.promise,
    )
    const headers = {
      'content-type': 'application/json',
      origin: BASE,
      cookie: cookie(token),
    }
    const firstPromise = app.request(
      `${BASE}/api/events/${recurring.id}/completion`,
      {
        method: 'PUT',
        headers,
        body: JSON.stringify({
          occurrenceDate: '2026-12-15',
          completed: true,
        }),
      },
      testEnv({ DB: gatedDb }),
    )
    await reached.promise
    const second = await patchEvent(token, recurring.id, {
      scope: 'all',
      occurrenceDate: '2026-12-22',
      input: input({
        title: '别人刚改的',
        date: '2026-12-22',
        repeat: WEEKLY_TUE,
      }),
    })
    expect(second.status).toBe(200)
    release.resolve()
    const first = await firstPromise
    expect(first.status).toBe(409)
    const rows = await queryAll<{ action: string; completed_at: string | null }>(
      `SELECT action, completed_at FROM event_overrides
       WHERE event_id = ? AND occurrence_date = '2026-12-15'`,
      [recurring.id],
    )
    expect(rows).toHaveLength(0)
    const single = await createEvent(token, { date: '2026-12-15' })
    expect(single.res.status).toBe(201)
    const singleReached = deferred()
    const singleRelease = deferred()
    const singleGatedDb = createGatedBatchDb(
      1,
      () => singleReached.resolve(),
      singleRelease.promise,
    )
    const singlePromise = app.request(
      `${BASE}/api/events/${single.id}/completion`,
      {
        method: 'PUT',
        headers,
        body: JSON.stringify({
          occurrenceDate: '2026-12-15',
          completed: true,
        }),
      },
      testEnv({ DB: singleGatedDb }),
    )
    await singleReached.promise
    const singleSecond = await patchEvent(token, single.id, {
      scope: 'all',
      occurrenceDate: '2026-12-15',
      input: input({ title: '单条也被改了' }),
    })
    expect(singleSecond.status).toBe(200)
    singleRelease.resolve()
    const singleFirst = await singlePromise
    expect(singleFirst.status).toBe(409)
    const singleRows = await queryAll<{ completed_at: string | null; title: string }>(
      `SELECT completed_at, title FROM events WHERE id = ?`,
      [single.id],
    )
    expect(singleRows[0].title).toBe('单条也被改了')
    expect(singleRows[0].completed_at).toBeNull()
  })
})


describe('第 2 次返工：重发、星期几、特殊提醒、结束日期、monthday', () => {
  async function expandIdsFromApi(
    token: string,
    ids: readonly string[],
    from = '2026-12-01',
    to = '2026-12-31',
  ) {
    const { items } = await expandFromApi(token, from, to)
    return items
      .filter((item) => ids.includes(item.eventId))
      .map((item) => ({
        eventId: item.eventId,
        date: item.date,
        kind: item.kind,
        title: item.title,
        allDay: item.allDay,
        startTime: item.startTime,
        endTime: item.endTime,
        remindMinutes: item.remindMinutes,
        completed: item.completed,
      }))
  }

  it('E29 四种「这次和以后」各发三次，第一次存好两条写同一个编号，后面再发 409 不再写', async () => {
    const token = await createSession('u1')
    const scenarios: Array<{
      name: string
      create: Record<string, unknown>
      body: (baseSaveId: string, newId: string, saveId: string) => Record<string, unknown>
      range: [string, string]
    }> = [
      {
        name: '自定义每周二共 5 次，12-15 只改标题',
        create: {
          date: '2026-12-01',
          repeat: {
            type: 'custom',
            n: 1,
            unit: 'week',
            weekdays: ['TU'],
            end: { type: 'count', count: 5 },
          },
        },
        body: (baseSaveId, newId, saveId) => ({
          scope: 'after',
          occurrenceDate: '2026-12-15',
          baseSaveId,
          saveId,
          newId,
          input: input({
            date: '2026-12-15',
            title: '新标题',
            repeat: {
              type: 'custom',
              n: 1,
              unit: 'week',
              weekdays: ['TU'],
              end: { type: 'count', count: 5 },
            },
          }),
        }),
        range: ['2026-12-01', '2026-12-31'],
      },
      {
        name: '自定义每 2 周周二，12-15 改到 12-16',
        create: {
          date: '2026-12-01',
          repeat: {
            type: 'custom',
            n: 2,
            unit: 'week',
            weekdays: ['TU'],
            end: { type: 'never' },
          },
        },
        body: (baseSaveId, newId, saveId) => ({
          scope: 'after',
          occurrenceDate: '2026-12-15',
          baseSaveId,
          saveId,
          newId,
          input: input({
            date: '2026-12-16',
            repeat: {
              type: 'custom',
              n: 2,
              unit: 'week',
              weekdays: ['TU'],
              end: { type: 'never' },
            },
          }),
        }),
        range: ['2026-12-01', '2027-01-31'],
      },
      {
        name: '自定义每周二到 12-29，12-29 改到 12-30',
        create: {
          date: '2026-12-01',
          repeat: {
            type: 'custom',
            n: 1,
            unit: 'week',
            weekdays: ['TU'],
            end: { type: 'until', date: '2026-12-29' },
          },
        },
        body: (baseSaveId, newId, saveId) => ({
          scope: 'after',
          occurrenceDate: '2026-12-29',
          baseSaveId,
          saveId,
          newId,
          input: input({
            date: '2026-12-30',
            repeat: {
              type: 'custom',
              n: 1,
              unit: 'week',
              weekdays: ['TU'],
              end: { type: 'until', date: '2026-12-29' },
            },
          }),
        }),
        range: ['2026-12-01', '2027-01-31'],
      },
      {
        name: '每天，12-16 改成自定义每周二',
        create: {
          date: '2026-12-01',
          repeat: { type: 'daily' },
        },
        body: (baseSaveId, newId, saveId) => ({
          scope: 'after',
          occurrenceDate: '2026-12-16',
          baseSaveId,
          saveId,
          newId,
          input: input({
            date: '2026-12-16',
            repeat: {
              type: 'custom',
              n: 1,
              unit: 'week',
              weekdays: ['TU'],
              end: { type: 'never' },
            },
          }),
        }),
        range: ['2026-12-01', '2027-01-31'],
      },
    ]

    for (const scenario of scenarios) {
      const created = await createEvent(token, scenario.create)
      expect(created.res.status, scenario.name).toBe(201)
      const newId = newUuidV7()
      const saveId = newUuidV7()
      const body = scenario.body(created.saveId, newId, saveId)
      const first = await request(
        'PATCH',
        `/api/events/${created.id}`,
        token,
        body,
      )
      expect(first.status, scenario.name).toBe(200)
      const firstBody = await json<{
        event: EventDtoLike
        newEvent: EventDtoLike
      }>(first)
      expect(firstBody, scenario.name).not.toHaveProperty('alreadySaved')
      expect(firstBody.newEvent, scenario.name).toBeTruthy()
      expect(firstBody.event.saveId, scenario.name).toBe(saveId)
      expect(firstBody.newEvent.saveId, scenario.name).toBe(saveId)
      for (let attempt = 2; attempt <= 3; attempt += 1) {
        const res = await request(
          'PATCH',
          `/api/events/${created.id}`,
          token,
          body,
        )
        expect(res.status, `${scenario.name} 第 ${attempt} 次`).toBe(409)
      }
      const firstSnapshot = await expandIdsFromApi(
        token,
        [created.id, newId],
        scenario.range[0],
        scenario.range[1],
      )
      expect(firstSnapshot.length, scenario.name).toBeGreaterThan(0)
      const finalSnapshot = await expandIdsFromApi(
        token,
        [created.id, newId],
        scenario.range[0],
        scenario.range[1],
      )
      expect(finalSnapshot, scenario.name).toEqual(firstSnapshot)
      const rows = await queryAll<{ count: number }>(
        `SELECT count(*) AS count FROM events
         WHERE user_id = 'u1' AND id IN (?, ?)`,
        [created.id, newId],
      )
      expect(Number(rows[0].count), scenario.name).toBe(2)
    }

    // 两个一样的「这次和以后」同时到：只有一个成功，另一个 409。
    const concurrent = await createEvent(token, {
      date: '2026-12-01',
      repeat: {
        type: 'custom',
        n: 1,
        unit: 'week',
        weekdays: ['TU'],
        end: { type: 'count', count: 5 },
      },
    })
    const concurrentNewId = newUuidV7()
    const concurrentBody = {
      scope: 'after',
      occurrenceDate: '2026-12-15',
      baseSaveId: concurrent.saveId,
      saveId: newUuidV7(),
      newId: concurrentNewId,
      input: input({
        date: '2026-12-15',
        title: '同时发',
        repeat: {
          type: 'custom',
          n: 1,
          unit: 'week',
          weekdays: ['TU'],
          end: { type: 'count', count: 5 },
        },
      }),
    }
    const [concurrentOne, concurrentTwo] = await Promise.all([
      request('PATCH', `/api/events/${concurrent.id}`, token, concurrentBody),
      request('PATCH', `/api/events/${concurrent.id}`, token, concurrentBody),
    ])
    expect([concurrentOne.status, concurrentTwo.status].sort()).toEqual([
      200, 409,
    ])
  })

  it('E26 从单独改成全天的那一次点开改提醒：只改它自己，别的一点不变', async () => {
    const token = await createSession('u1')
    const created = await createEvent(token, {
      date: '2026-12-01',
      repeat: WEEKLY_TUE,
    })
    const madeAllDay = await patchEvent(token, created.id, {
      scope: 'one',
      occurrenceDate: '2026-12-15',
      input: input({
        date: '2026-12-15',
        allDay: true,
        startTime: null,
        endTime: null,
        remindMinutes: null,
        repeat: WEEKLY_TUE,
      }),
    })
    expect(madeAllDay.status).toBe(200)

    const changed = await patchEvent(token, created.id, {
      scope: 'all',
      occurrenceDate: '2026-12-15',
      input: input({
        date: '2026-12-15',
        allDay: true,
        startTime: null,
        endTime: null,
        remindMinutes: 240,
        repeat: WEEKLY_TUE,
      }),
    })
    expect(changed.status).toBe(200)
    const changedBody = await json<{ event: EventDtoLike }>(changed)
    expect(changedBody.event.remindMinutes ?? null).toBeNull()
    expect(changedBody.event.allDay).toBe(false)
    const { items } = await expandFromApi(token)
    expect(
      items.map((item) => ({
        date: item.date,
        allDay: item.allDay,
        remindMinutes: item.remindMinutes,
      })),
    ).toEqual([
      { date: '2026-12-01', allDay: false, remindMinutes: null },
      { date: '2026-12-08', allDay: false, remindMinutes: null },
      { date: '2026-12-15', allDay: true, remindMinutes: 240 },
      { date: '2026-12-22', allDay: false, remindMinutes: null },
      { date: '2026-12-29', allDay: false, remindMinutes: null },
    ])

    const second = await createEvent(token, {
      date: '2026-12-01',
      repeat: WEEKLY_TUE,
    })
    const madeAllDay2 = await patchEvent(token, second.id, {
      scope: 'one',
      occurrenceDate: '2026-12-15',
      input: input({
        date: '2026-12-15',
        allDay: true,
        startTime: null,
        endTime: null,
        remindMinutes: null,
        repeat: WEEKLY_TUE,
      }),
    })
    expect(madeAllDay2.status).toBe(200)
    const newId = newUuidV7()
    const after = await patchEvent(token, second.id, {
      scope: 'after',
      occurrenceDate: '2026-12-15',
      newId,
      input: input({
        date: '2026-12-15',
        allDay: true,
        startTime: null,
        endTime: null,
        remindMinutes: 240,
        repeat: WEEKLY_TUE,
      }),
    })
    expect(after.status).toBe(200)
    const afterBody = await json<{
      event: EventDtoLike
      newEvent: EventDtoLike
    }>(after)
    expect(afterBody.newEvent.allDay).toBe(false)
    expect(afterBody.newEvent.remindMinutes ?? null).toBeNull()
    const afterItems = await expandIdsFromApi(
      token,
      [second.id, newId],
      '2026-12-01',
      '2026-12-31',
    )
    expect(
      afterItems
        .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
        .map((item) => ({
          date: item.date,
          allDay: item.allDay,
          remindMinutes: item.remindMinutes,
        })),
    ).toEqual([
      { date: '2026-12-01', allDay: false, remindMinutes: null },
      { date: '2026-12-08', allDay: false, remindMinutes: null },
      { date: '2026-12-15', allDay: true, remindMinutes: 240 },
      { date: '2026-12-22', allDay: false, remindMinutes: null },
      { date: '2026-12-29', allDay: false, remindMinutes: null },
    ])
  })

  it('E27 选了好几个星期几、有结束日期：挪一次不动结束日期，不多出别的日子', async () => {
    const token = await createSession('u1')
    const repeat = {
      type: 'custom',
      n: 1,
      unit: 'week',
      weekdays: ['MO', 'TU', 'WE', 'TH', 'FR'],
      end: { type: 'until', date: '2026-12-18' },
    }
    const created = await createEvent(token, {
      date: '2026-12-14',
      repeat,
    })
    const patched = await patchEvent(token, created.id, {
      scope: 'all',
      occurrenceDate: '2026-12-18',
      input: input({
        date: '2026-12-28',
        repeat,
      }),
    })
    expect(patched.status).toBe(200)
    const { body, items } = await expandFromApi(
      token,
      '2026-12-01',
      '2026-12-31',
    )
    expect(items.map((item) => item.date)).toEqual([
      '2026-12-14',
      '2026-12-15',
      '2026-12-16',
      '2026-12-17',
      '2026-12-28',
    ])
    const event = body.events.find((item) => item.id === created.id)
    expect(event?.rule).toEqual({
      type: 'rrule',
      rrule:
        'FREQ=WEEKLY;INTERVAL=1;BYDAY=MO,TU,WE,TH,FR;WKST=MO;UNTIL=20261218',
    })
  })

  it('E28 只选一个星期几改日期，星期几跟着变成新的也还算没改重复', async () => {
    const token = await createSession('u1')
    const created = await createEvent(token, {
      date: '2026-12-01',
      repeat: {
        type: 'custom',
        n: 1,
        unit: 'week',
        weekdays: ['TU'],
        end: { type: 'never' },
      },
    })
    const completed = await request(
      'PUT',
      `/api/events/${created.id}/completion`,
      token,
      { occurrenceDate: '2026-12-08', completed: true },
    )
    expect(completed.status).toBe(200)
    const removed = await request(
      'DELETE',
      `/api/events/${created.id}?scope=one&occurrenceDate=2026-12-29`,
      token,
    )
    expect(removed.status).toBe(200)
    const patched = await patchEvent(token, created.id, {
      scope: 'all',
      occurrenceDate: '2026-12-22',
      input: input({
        date: '2026-12-23',
        repeat: {
          type: 'custom',
          n: 1,
          unit: 'week',
          weekdays: ['WE'],
          end: { type: 'never' },
        },
      }),
    })
    expect(patched.status).toBe(200)
    const { items } = await expandFromApi(token)
    expect(
      items.map((item) => ({ date: item.date, completed: item.completed })),
    ).toEqual([
      { date: '2026-12-02', completed: false },
      { date: '2026-12-09', completed: true },
      { date: '2026-12-16', completed: false },
      { date: '2026-12-23', completed: false },
    ])
  })

  it('E30 和 GET 接口：repeat 一律带 monthday，原样发回只改标题规则不变', async () => {
    const token = await createSession('u1')
    const id = newUuidV7()
    const createdRes = await request('POST', '/api/events', token, {
      id,
      saveId: newUuidV7(),
      ...input({
        date: '2026-01-22',
        repeat: { type: 'monthly' },
      }),
    })
    expect(createdRes.status).toBe(201)
    const createdBody = await json<{
      event: EventDtoLike & { rule?: { type: string; rrule?: string } }
    }>(createdRes)
    expect(createdBody.event.repeat).toEqual({
      type: 'monthly',
      monthday: 22,
    })

    const listed = await getEvents(token, '2026-12-01', '2026-12-31')
    const listedEvent = listed.events.find((item) => item.id === id)
    expect(listedEvent?.repeat).toEqual({
      type: 'monthly',
      monthday: 22,
    })

    const moved = await patchEvent(token, id, {
      scope: 'one',
      occurrenceDate: '2026-12-22',
      input: input({
        date: '2026-12-23',
        repeat: listedEvent?.repeat,
      }),
    })
    expect(moved.status).toBe(200)

    const listedAgain = await getEvents(token, '2026-12-01', '2026-12-31')
    const currentEvent = listedAgain.events.find((item) => item.id === id)
    expect(currentEvent?.repeat).toEqual({
      type: 'monthly',
      monthday: 22,
    })
    expect(
      listedAgain.overrides.find(
        (item) =>
          item.eventId === id && item.occurrenceDate === '2026-12-22',
      )?.patch,
    ).toEqual({ date: '2026-12-23' })

    const changed = await patchEvent(token, id, {
      scope: 'all',
      occurrenceDate: '2026-12-22',
      input: input({
        date: '2026-12-23',
        title: '新标题',
        repeat: currentEvent?.repeat,
      }),
    })
    expect(changed.status).toBe(200)
    const changedBody = await json<{
      event: EventDtoLike & { rule?: { type: string; rrule?: string } }
    }>(changed)
    expect(changedBody.event.repeat).toEqual({
      type: 'monthly',
      monthday: 22,
    })
    expect(changedBody.event.rule).toEqual({
      type: 'rrule',
      rrule: 'FREQ=MONTHLY;BYMONTHDAY=22',
    })
    const expanded = await expandFromApi(
      token,
      '2026-12-01',
      '2026-12-31',
    )
    expect(
      expanded.items
        .filter((item) => item.eventId === id)
        .map((item) => ({ date: item.date, title: item.title })),
    ).toEqual([{ date: '2026-12-23', title: '新标题' }])

    const completed = await request(
      'PUT',
      `/api/events/${id}/completion`,
      token,
      { occurrenceDate: '2026-12-22', completed: true },
    )
    expect(completed.status).toBe(200)
    expect(
      (await json<{ event: EventDtoLike }>(completed)).event.repeat,
    ).toEqual({ type: 'monthly', monthday: 22 })

    const deleted = await request(
      'DELETE',
      `/api/events/${id}?scope=all`,
      token,
    )
    expect(deleted.status).toBe(200)
    const restored = await request(
      'POST',
      `/api/events/${id}/restore`,
      token,
      { scope: 'all' },
    )
    expect(restored.status).toBe(200)
    expect(
      (await json<{ event: EventDtoLike }>(restored)).event.repeat,
    ).toEqual({ type: 'monthly', monthday: 22 })

    const monthly31 = await createEvent(token, {
      date: '2026-01-31',
      repeat: { type: 'monthly' },
    })
    const before31 = await getEvents(token, '2026-02-01', '2026-02-28')
    const event31 = before31.events.find((item) => item.id === monthly31.id)
    expect(event31?.repeat).toEqual({
      type: 'monthly',
      monthday: 31,
    })
    const changed31 = await patchEvent(token, monthly31.id, {
      scope: 'all',
      occurrenceDate: '2026-02-28',
      input: input({
        date: '2026-02-28',
        title: '改标题',
        repeat: event31?.repeat,
      }),
    })
    expect(changed31.status).toBe(200)
    const changed31Body = await json<{
      event: EventDtoLike & { rule?: { type: string; rrule?: string } }
    }>(changed31)
    expect(changed31Body.event.repeat).toEqual({
      type: 'monthly',
      monthday: 31,
    })
    expect(changed31Body.event.rule).toEqual({
      type: 'rrule',
      rrule: 'FREQ=MONTHLY;BYMONTHDAY=28,29,30,31;BYSETPOS=-1',
    })
    const expanded31 = await expandFromApi(
      token,
      '2026-01-01',
      '2026-05-31',
    )
    expect(
      expanded31.items
        .filter((item) => item.eventId === monthly31.id)
        .map((item) => item.date),
    ).toEqual([
      '2026-01-31',
      '2026-02-28',
      '2026-03-31',
      '2026-04-30',
      '2026-05-31',
    ])
  })
})

describe('第 3 次返工：newId 冲突、删除和 E31–E36', () => {
  async function snapshotTables(): Promise<{
    events: unknown[]
    overrides: unknown[]
    categories: unknown[]
  }> {
    return {
      events: await queryAll(`SELECT * FROM events ORDER BY id`),
      overrides: await queryAll(
        `SELECT * FROM event_overrides ORDER BY id`,
      ),
      categories: await queryAll(`SELECT * FROM categories ORDER BY id`),
    }
  }

  it('newId 是别人的日程：409，不泄露标题和编号，两边数据库一个字不变', async () => {
    const tokenA = await createSession('u1')
    const tokenB = await createSession('u2')
    const secretTitle = '乙的私密标题'
    const other = await createEvent(tokenB, {
      title: secretTitle,
      date: '2026-12-15',
    })
    expect(other.res.status).toBe(201)
    const own = await createEvent(tokenA, {
      date: '2026-12-01',
      repeat: WEEKLY_TUE,
    })
    expect(own.res.status).toBe(201)
    const before = await snapshotTables()
    const res = await request(
      'PATCH',
      `/api/events/${own.id}`,
      tokenA,
      {
        scope: 'after',
        occurrenceDate: '2026-12-15',
        baseSaveId: own.saveId,
        saveId: newUuidV7(),
        newId: other.id,
        input: input({
          date: '2026-12-15',
          title: '新标题',
          repeat: WEEKLY_TUE,
        }),
      },
    )
    expect(res.status).toBe(409)
    const bodyText = await res.text()
    expect(bodyText).not.toContain(secretTitle)
    expect(bodyText).not.toContain(other.id)
    const after = await snapshotTables()
    expect(after).toEqual(before)
  })

  it('newId 已经删掉：409，数据库不变', async () => {
    const token = await createSession('u1')
    const own = await createEvent(token, {
      date: '2026-12-01',
      repeat: WEEKLY_TUE,
    })
    expect(own.res.status).toBe(201)
    const removedEvent = await createEvent(token, {
      title: '将被删掉',
      date: '2026-12-15',
    })
    expect(removedEvent.res.status).toBe(201)
    const removed = await request(
      'DELETE',
      `/api/events/${removedEvent.id}?scope=all`,
      token,
    )
    expect(removed.status).toBe(200)
    const before = await snapshotTables()
    const res = await request(
      'PATCH',
      `/api/events/${own.id}`,
      token,
      {
        scope: 'after',
        occurrenceDate: '2026-12-15',
        baseSaveId: own.saveId,
        saveId: newUuidV7(),
        newId: removedEvent.id,
        input: input({
          date: '2026-12-15',
          title: '新标题',
          repeat: WEEKLY_TUE,
        }),
      },
    )
    expect(res.status).toBe(409)
    const after = await snapshotTables()
    expect(after).toEqual(before)
  })

  it('E31 接口走一遍：表单日期不在选中的星期几里又改重复，点开那次留在 12-23', async () => {
    const token = await createSession('u1')
    const created = await createEvent(token, {
      date: '2026-12-01',
      repeat: {
        type: 'custom',
        n: 1,
        unit: 'week',
        weekdays: ['TU'],
        end: { type: 'never' },
      },
    })
    expect(created.res.status).toBe(201)
    const moved = await patchEvent(token, created.id, {
      scope: 'one',
      occurrenceDate: '2026-12-22',
      input: input({
        date: '2026-12-23',
        repeat: {
          type: 'custom',
          n: 1,
          unit: 'week',
          weekdays: ['TU'],
          end: { type: 'never' },
        },
      }),
    })
    expect(moved.status).toBe(200)
    const newId = newUuidV7()
    const split = await patchEvent(token, created.id, {
      scope: 'after',
      occurrenceDate: '2026-12-22',
      newId,
      input: input({
        date: '2026-12-23',
        repeat: {
          type: 'custom',
          n: 1,
          unit: 'week',
          weekdays: ['TU'],
          end: { type: 'until', date: '2027-01-31' },
        },
      }),
    })
    expect(split.status).toBe(200)
    const splitBody = await json<{
      event: EventDtoLike & { updatedAt?: string }
      newEvent: EventDtoLike & { updatedAt?: string }
    }>(split)
    expect(splitBody.newEvent.date).toBe('2026-12-22')
    const { items } = await expandFromApi(
      token,
      '2026-12-01',
      '2027-02-01',
    )
    expect(
      items
        .filter(
          (item) =>
            item.eventId === created.id || item.eventId === newId,
        )
        .map((item) => item.date),
    ).toEqual([
      '2026-12-01',
      '2026-12-08',
      '2026-12-15',
      '2026-12-23',
      '2026-12-29',
      '2027-01-05',
      '2027-01-12',
      '2027-01-19',
      '2027-01-26',
    ])
  })

  it('两个一样的「这次和以后」几乎同时到：只成功一个，另一个 409', async () => {
    const token = await createSession('u1')
    const created = await createEvent(token, {
      date: '2026-12-01',
      repeat: {
        type: 'custom',
        n: 1,
        unit: 'week',
        weekdays: ['TU'],
        end: { type: 'count', count: 5 },
      },
    })
    expect(created.res.status).toBe(201)
    const newId = newUuidV7()
    const body = {
      scope: 'after',
      occurrenceDate: '2026-12-15',
      baseSaveId: created.saveId,
      saveId: newUuidV7(),
      newId,
      input: input({
        date: '2026-12-15',
        title: '同时发',
        repeat: {
          type: 'custom',
          n: 1,
          unit: 'week',
          weekdays: ['TU'],
          end: { type: 'count', count: 5 },
        },
      }),
    }

    const heldDb = createHeldSecondReadDb(
      'SELECT * FROM events WHERE id = ? AND user_id = ?',
    )
    const customEnv = testEnv({ DB: heldDb })
    const send = () =>
      app.request(
        `${BASE}/api/events/${created.id}`,
        {
          method: 'PATCH',
          headers: {
            cookie: cookie(token),
            origin: BASE,
            'content-type': 'application/json',
          },
          body: JSON.stringify(body),
        },
        customEnv,
      )
    const [one, two] = await Promise.all([send(), send()])
    expect([one.status, two.status].sort()).toEqual([200, 409])
    const successBody =
      one.status === 200
        ? await json<{
            event: EventDtoLike & {
              rule?: { type: string; rrule?: string }
              updatedAt?: string
            }
            newEvent: EventDtoLike
          }>(one)
        : await json<{
            event: EventDtoLike & {
              rule?: { type: string; rrule?: string }
              updatedAt?: string
            }
            newEvent: EventDtoLike
          }>(two)
    expect(successBody.event.rule).toEqual({
      type: 'rrule',
      rrule:
        'FREQ=WEEKLY;INTERVAL=1;BYDAY=TU;WKST=MO;UNTIL=20261214',
    })
    expect(successBody.event.updatedAt).not.toBe(created.updatedAt)
    const rows = await queryAll<{ count: number }>(
      `SELECT count(*) AS count FROM events WHERE user_id = 'u1'`,
    )
    expect(Number(rows[0].count)).toBe(2)
  })

})

describe('第 4 次返工：E37、E40、E41、E50 接口走一遍再取一次核对', () => {
  interface ApiCase {
    create: Record<string, unknown>
    overrides?: Array<{
      occurrenceDate: string
      action?: string
      patch?: unknown
      completedAt?: string | null
    }>
    occurrenceDate: string
    formDate: string
    repeat: Record<string, unknown>
    range: [string, string]
    expected: { all: string[]; after: string[] }
    expectedMoved: Array<{ occurrenceDate: string; date: string }>
  }

  const CASES: Record<string, ApiCase> = {
    E37: {
      create: { date: '2026-12-14', repeat: { type: 'workday' } },
      overrides: [
        {
          occurrenceDate: '2026-12-22',
          patch: { date: '2026-12-26' },
        },
      ],
      occurrenceDate: '2026-12-18',
      formDate: '2026-12-19',
      repeat: {
        type: 'custom',
        n: 1,
        unit: 'week',
        weekdays: ['MO', 'TU', 'WE', 'TH', 'FR'],
        end: { type: 'until', date: '2026-12-31' },
      },
      range: ['2026-12-01', '2026-12-31'],
      expected: {
        all: [
          '2026-12-14',
          '2026-12-15',
          '2026-12-16',
          '2026-12-17',
          '2026-12-19',
          '2026-12-21',
          '2026-12-23',
          '2026-12-24',
          '2026-12-25',
          '2026-12-26',
          '2026-12-28',
          '2026-12-29',
          '2026-12-30',
          '2026-12-31',
        ],
        after: [
          '2026-12-14',
          '2026-12-15',
          '2026-12-16',
          '2026-12-17',
          '2026-12-19',
          '2026-12-21',
          '2026-12-23',
          '2026-12-24',
          '2026-12-25',
          '2026-12-26',
          '2026-12-28',
          '2026-12-29',
          '2026-12-30',
          '2026-12-31',
        ],
      },
      expectedMoved: [
        { occurrenceDate: '2026-12-18', date: '2026-12-19' },
        { occurrenceDate: '2026-12-22', date: '2026-12-26' },
      ],
    },
    E40: {
      create: {
        date: '2026-12-14',
        repeat: {
          type: 'custom',
          n: 1,
          unit: 'week',
          weekdays: ['MO', 'TU', 'WE', 'TH', 'FR'],
          end: { type: 'until', date: '2026-12-18' },
        },
      },
      occurrenceDate: '2026-12-18',
      formDate: '2026-12-21',
      repeat: {
        type: 'custom',
        n: 1,
        unit: 'week',
        weekdays: ['MO', 'TU', 'WE', 'TH', 'FR'],
        end: { type: 'until', date: '2026-12-25' },
      },
      range: ['2026-12-01', '2026-12-31'],
      expected: {
        all: [
          '2026-12-14',
          '2026-12-15',
          '2026-12-16',
          '2026-12-17',
          '2026-12-21',
          '2026-12-21',
          '2026-12-22',
          '2026-12-23',
          '2026-12-24',
          '2026-12-25',
        ],
        after: [
          '2026-12-14',
          '2026-12-15',
          '2026-12-16',
          '2026-12-17',
          '2026-12-21',
          '2026-12-21',
          '2026-12-22',
          '2026-12-23',
          '2026-12-24',
          '2026-12-25',
        ],
      },
      expectedMoved: [
        { occurrenceDate: '2026-12-18', date: '2026-12-21' },
      ],
    },
    E41: {
      create: {
        date: '2026-12-01',
        repeat: {
          type: 'custom',
          n: 1,
          unit: 'week',
          weekdays: ['TU'],
          end: { type: 'never' },
        },
      },
      overrides: [
        {
          occurrenceDate: '2026-12-22',
          patch: { date: '2026-12-23' },
        },
      ],
      occurrenceDate: '2026-12-22',
      formDate: '2026-12-23',
      repeat: {
        type: 'custom',
        n: 1,
        unit: 'week',
        weekdays: ['TU', 'FR'],
        end: { type: 'never' },
      },
      range: ['2026-12-01', '2027-01-08'],
      expected: {
        all: [
          '2026-12-01',
          '2026-12-04',
          '2026-12-08',
          '2026-12-11',
          '2026-12-15',
          '2026-12-18',
          '2026-12-23',
          '2026-12-25',
          '2026-12-29',
          '2027-01-01',
          '2027-01-05',
          '2027-01-08',
        ],
        after: [
          '2026-12-01',
          '2026-12-08',
          '2026-12-15',
          '2026-12-23',
          '2026-12-25',
          '2026-12-29',
          '2027-01-01',
          '2027-01-05',
          '2027-01-08',
        ],
      },
      expectedMoved: [
        { occurrenceDate: '2026-12-22', date: '2026-12-23' },
      ],
    },
    E50: {
      create: {
        date: '2026-01-22',
        repeat: { type: 'monthly' },
      },
      overrides: [
        {
          occurrenceDate: '2026-12-22',
          patch: { date: '2026-12-23' },
        },
      ],
      occurrenceDate: '2026-12-22',
      formDate: '2026-12-23',
      repeat: {
        type: 'custom',
        n: 2,
        unit: 'month',
        monthday: 22,
        end: { type: 'never' },
      },
      range: ['2026-01-01', '2027-03-31'],
      expected: {
        all: [
          '2026-02-22',
          '2026-04-22',
          '2026-06-22',
          '2026-08-22',
          '2026-10-22',
          '2026-12-23',
          '2027-02-22',
        ],
        after: [
          '2026-01-22',
          '2026-02-22',
          '2026-03-22',
          '2026-04-22',
          '2026-05-22',
          '2026-06-22',
          '2026-07-22',
          '2026-08-22',
          '2026-09-22',
          '2026-10-22',
          '2026-11-22',
          '2026-12-23',
          '2027-02-22',
        ],
      },
      expectedMoved: [
        { occurrenceDate: '2026-12-22', date: '2026-12-23' },
      ],
    },
  }

  async function runApiCase(
    name: string,
    spec: ApiCase,
    scope: 'all' | 'after',
  ): Promise<void> {
    const token = await createSession('u1')
    const created = await createEvent(token, spec.create)
    expect(created.res.status, `${name} 创建`).toBe(201)
    for (const override of spec.overrides ?? []) {
      await insertOverrideDirect({
        eventId: created.id,
        userId: 'u1',
        occurrenceDate: override.occurrenceDate,
        action: override.action,
        patch: override.patch,
        completedAt: override.completedAt ?? null,
      })
    }
    const newId = newUuidV7()
    const body: Record<string, unknown> = {
      scope,
      occurrenceDate: spec.occurrenceDate,
      baseSaveId: created.saveId,
      saveId: newUuidV7(),
      input: input({
        date: spec.formDate,
        repeat: spec.repeat,
      }),
    }
    if (scope === 'after') body.newId = newId
    const res = await request(
      'PATCH',
      `/api/events/${created.id}`,
      token,
      body,
    )
    expect(res.status, `${name} ${scope} 保存`).toBe(200)
    const saved = await json<{
      event: EventDtoLike
      newEvent?: EventDtoLike
    }>(res)
    if (scope === 'after') {
      expect(saved.newEvent, `${name} ${scope} 返回新的一段`).toBeTruthy()
    }

    // 存完再取一次核对。
    const allItems: Awaited<
      ReturnType<typeof expandFromApi>
    >['items'] = []
    const allOverrides: OverrideDtoLike[] = []
    let chunkStart = spec.range[0]
    while (chunkStart <= spec.range[1]) {
      let chunkEnd = addDays(chunkStart, 299)
      if (chunkEnd > spec.range[1]) chunkEnd = spec.range[1]
      const { body: chunkBody, items: chunkItems } =
        await expandFromApi(token, chunkStart, chunkEnd)
      allItems.push(...chunkItems)
      allOverrides.push(...chunkBody.overrides)
      chunkStart = addDays(chunkEnd, 1)
    }
    const ids =
      scope === 'after' ? [created.id, newId] : [created.id]
    const dates = allItems
      .filter((item) => ids.includes(item.eventId))
      .map((item) => item.date)
      .sort()
    expect(dates, `${name} ${scope} 再取一次日期`).toEqual(
      spec.expected[scope],
    )
    const savedOverrides = allOverrides.filter((override) =>
      ids.includes(override.eventId),
    )
    for (const moved of spec.expectedMoved) {
      expect(
        savedOverrides.some(
          (override) =>
            override.occurrenceDate === moved.occurrenceDate &&
            override.patch.date === moved.date,
        ),
        `${name} ${scope} 再取一次单次改动 ${moved.occurrenceDate}`,
      ).toBe(true)
    }
  }

  for (const name of ['E37', 'E40', 'E41', 'E50'] as const) {
    it(`${name} 全部和这次和以后都保存后再取一次核对`, async () => {
      await runApiCase(name, CASES[name], 'all')
      await runApiCase(name, CASES[name], 'after')
    })
  }
})

describe('第 5 次返工：E53、E55 接口走一遍再取一次核对', () => {
  function consecutiveDates(from: string, count: number): string[] {
    const result: string[] = []
    for (let index = 0; index < count; index += 1) {
      result.push(addDays(from, index))
    }
    return result
  }

  async function expandIds(
    token: string,
    ids: readonly string[],
    from: string,
    to: string,
  ) {
    const all: Awaited<ReturnType<typeof expandFromApi>>['items'] = []
    let chunkStart = from
    while (chunkStart <= to) {
      let chunkEnd = addDays(chunkStart, 299)
      if (chunkEnd > to) chunkEnd = to
      const { items } = await expandFromApi(token, chunkStart, chunkEnd)
      all.push(...items)
      chunkStart = addDays(chunkEnd, 1)
    }
    return all.filter((item) => ids.includes(item.eventId))
  }

  it('E53 每天、12-08 完成；点开周三 12-16 改成每周二，全部和这次和以后都存完再取', async () => {
    const token = await createSession('u1')
    const repeat = {
      type: 'custom',
      n: 1,
      unit: 'week',
      weekdays: ['TU'],
      end: { type: 'never' },
    }

    const created = await createEvent(token, {
      date: '2026-12-01',
      repeat: { type: 'daily' },
    })
    expect(created.res.status).toBe(201)
    await insertOverrideDirect({
      eventId: created.id,
      userId: 'u1',
      occurrenceDate: '2026-12-08',
      patch: {},
      completedAt: '2026-12-08T12:00:00.000Z',
    })

    const all = await patchEvent(token, created.id, {
      scope: 'all',
      occurrenceDate: '2026-12-16',
      input: input({ date: '2026-12-16', repeat }),
    })
    expect(all.status).toBe(200)
    const allItems = await expandIds(
      token,
      [created.id],
      '2026-12-01',
      '2026-12-31',
    )
    expect(allItems.map((item) => item.date)).toEqual([
      '2026-12-01',
      '2026-12-08',
      '2026-12-15',
      '2026-12-22',
      '2026-12-29',
    ])
    expect(
      allItems.find((item) => item.date === '2026-12-08')?.completed,
    ).toBe(true)

    const created2 = await createEvent(token, {
      date: '2026-12-01',
      repeat: { type: 'daily' },
    })
    expect(created2.res.status).toBe(201)
    await insertOverrideDirect({
      eventId: created2.id,
      userId: 'u1',
      occurrenceDate: '2026-12-08',
      patch: {},
      completedAt: '2026-12-08T12:00:00.000Z',
    })
    const newId = newUuidV7()
    const after = await patchEvent(token, created2.id, {
      scope: 'after',
      occurrenceDate: '2026-12-16',
      newId,
      input: input({ date: '2026-12-16', repeat }),
    })
    expect(after.status).toBe(200)
    const afterItems = await expandIds(
      token,
      [created2.id, newId],
      '2026-12-01',
      '2026-12-31',
    )
    expect(afterItems.map((item) => item.date)).toEqual([
      ...consecutiveDates('2026-12-01', 15),
      '2026-12-22',
      '2026-12-29',
    ])
    expect(
      afterItems.find((item) => item.date === '2026-12-08')?.completed,
    ).toBe(true)
  })

  it('E55 每年 12-28、那次早先挪到 2027-01-02；点开改标题，全部和这次和以后都存完再取', async () => {
    const token = await createSession('u1')
    const yearlyRepeat = { type: 'yearly', monthday: 28 }

    const created = await createEvent(token, {
      date: '2025-12-28',
      repeat: { type: 'yearly' },
    })
    expect(created.res.status).toBe(201)
    await insertOverrideDirect({
      eventId: created.id,
      userId: 'u1',
      occurrenceDate: '2026-12-28',
      patch: { date: '2027-01-02' },
    })

    const all = await patchEvent(token, created.id, {
      scope: 'all',
      occurrenceDate: '2026-12-28',
      input: input({
        date: '2027-01-02',
        title: '新标题',
        repeat: yearlyRepeat,
      }),
    })
    expect(all.status).toBe(200)
    const allItems = await expandIds(
      token,
      [created.id],
      '2025-12-01',
      '2027-12-31',
    )
    expect(allItems.map((item) => item.date)).toEqual([
      '2025-12-28',
      '2027-01-02',
      '2027-12-28',
    ])
    expect(allItems.every((item) => item.title === '新标题')).toBe(true)

    const created2 = await createEvent(token, {
      date: '2025-12-28',
      repeat: { type: 'yearly' },
    })
    expect(created2.res.status).toBe(201)
    await insertOverrideDirect({
      eventId: created2.id,
      userId: 'u1',
      occurrenceDate: '2026-12-28',
      patch: { date: '2027-01-02' },
    })
    const newId = newUuidV7()
    const after = await patchEvent(token, created2.id, {
      scope: 'after',
      occurrenceDate: '2026-12-28',
      newId,
      input: input({
        date: '2027-01-02',
        title: '新标题',
        repeat: yearlyRepeat,
      }),
    })
    expect(after.status).toBe(200)
    const afterItems = await expandIds(
      token,
      [created2.id, newId],
      '2025-12-01',
      '2027-12-31',
    )
    expect(afterItems.map((item) => item.date)).toEqual([
      '2025-12-28',
      '2027-01-02',
      '2027-12-28',
    ])
    const oldItem = afterItems.find((item) => item.date === '2025-12-28')
    const newItems = afterItems.filter((item) => item.date !== '2025-12-28')
    expect(oldItem?.title).toBe('写作业')
    expect(newItems.every((item) => item.title === '新标题')).toBe(true)
  })
})

describe('第 6 次返工：保存编号 save_id、GET 单条、勾完成与修改同时到', () => {
  async function snapshotAll(): Promise<{
    events: unknown[]
    overrides: unknown[]
  }> {
    return {
      events: await queryAll(`SELECT * FROM events ORDER BY id`),
      overrides: await queryAll(`SELECT * FROM event_overrides ORDER BY id`),
    }
  }

  async function getOne(
    token: string,
    id: string,
  ): Promise<Response> {
    return request('GET', `/api/events/${id}`, token)
  }

  it('baseSaveId 对不上返回 409 且数据库一个字不变；勾完成不换编号、之后还能用原编号改', async () => {
    const token = await createSession('u1')
    const created = await createEvent(token, {
      title: '原标题',
      date: '2026-12-15',
    })
    expect(created.res.status).toBe(201)
    const before = await snapshotAll()
    const wrong = await patchEvent(token, created.id, {
      scope: 'all',
      occurrenceDate: '2026-12-15',
      baseSaveId: '不是这个编号',
      saveId: newUuidV7(),
      input: input({ title: '不该写进去', date: '2026-12-15' }),
    })
    expect(wrong.status).toBe(409)
    expect(
      (await json<{ error: { message: string } }>(wrong)).error.message,
    ).toBe('这条安排已经变了，刷新一下再改')
    expect(await snapshotAll()).toEqual(before)

    const completed = await request(
      'PUT',
      `/api/events/${created.id}/completion`,
      token,
      { occurrenceDate: '2026-12-15', completed: true },
    )
    expect(completed.status).toBe(200)
    expect(
      (await json<{ event: { saveId: string } }>(completed)).event.saveId,
    ).toBe(created.saveId)
    const unchecked = await request(
      'PUT',
      `/api/events/${created.id}/completion`,
      token,
      { occurrenceDate: '2026-12-15', completed: false },
    )
    expect(unchecked.status).toBe(200)
    expect(
      (await json<{ event: { saveId: string } }>(unchecked)).event.saveId,
    ).toBe(created.saveId)

    await request(
      'PUT',
      `/api/events/${created.id}/completion`,
      token,
      { occurrenceDate: '2026-12-15', completed: true },
    )
    const nextSaveId = newUuidV7()
    const ok = await patchEvent(token, created.id, {
      scope: 'all',
      occurrenceDate: '2026-12-15',
      baseSaveId: created.saveId,
      saveId: nextSaveId,
      input: input({ title: '改成新标题', date: '2026-12-15' }),
    })
    expect(ok.status).toBe(200)
    const okBody = await json<{ event: EventDtoLike & { completedAt: string | null } }>(
      ok,
    )
    expect(okBody.event.saveId).toBe(nextSaveId)
    expect(okBody.event.title).toBe('改成新标题')
    expect(okBody.event.completedAt).not.toBeNull()
  })

  it('只这一次也把新编号写在原日程上，返回和 GET 都是新编号', async () => {
    const token = await createSession('u1')
    const created = await createEvent(token, {
      title: '只这一次编号',
      date: '2026-12-01',
      repeat: WEEKLY_TUE,
    })
    expect(created.res.status).toBe(201)
    const nextSaveId = newUuidV7()
    const patched = await patchEvent(token, created.id, {
      scope: 'one',
      occurrenceDate: '2026-12-15',
      baseSaveId: created.saveId,
      saveId: nextSaveId,
      input: input({
        title: '只这一次改标题',
        date: '2026-12-15',
        repeat: WEEKLY_TUE,
      }),
    })
    expect(patched.status).toBe(200)
    const patchedBody = await json<{ event: EventDtoLike & { saveId: string } }>(
      patched,
    )
    expect(patchedBody.event.saveId).toBe(nextSaveId)
    const one = await getOne(token, created.id)
    expect(one.status).toBe(200)
    const oneBody = await json<{ event: EventDtoLike & { saveId: string } }>(one)
    expect(oneBody.event.saveId).toBe(nextSaveId)
  })

  it('新建同一个 id 内容一模一样也 409', async () => {
    const token = await createSession('u1')
    const id = newUuidV7()
    const first = await createEvent(token, { title: '一样', date: '2026-12-15' }, id)
    expect(first.res.status).toBe(201)
    const before = await snapshotAll()
    const again = await createEvent(token, { title: '一样', date: '2026-12-15' }, id)
    expect(again.res.status).toBe(409)
    expect(await snapshotAll()).toEqual(before)
  })

  it('删除和撤销删除都换编号，并返回改之前和改之后的编号', async () => {
    const token = await createSession('u1')
    const created = await createEvent(token, {
      title: '编号',
      date: '2026-12-01',
      repeat: WEEKLY_TUE,
    })
    expect(created.res.status).toBe(201)
    const del = await request(
      'DELETE',
      `/api/events/${created.id}?scope=one&occurrenceDate=2026-12-15`,
      token,
    )
    expect(del.status).toBe(200)
    const delBody = await json<{
      scope: string
      previousSaveId: string
      saveId: string
    }>(del)
    expect(delBody.previousSaveId).toBe(created.saveId)
    expect(delBody.saveId).not.toBe(created.saveId)

    const restore = await request(
      'POST',
      `/api/events/${created.id}/restore`,
      token,
      { scope: 'one', occurrenceDate: '2026-12-15' },
    )
    expect(restore.status).toBe(200)
    const restoreBody = await json<{
      event: { saveId: string }
      previousSaveId: string
      saveId: string
    }>(restore)
    expect(restoreBody.previousSaveId).toBe(delBody.saveId)
    expect(restoreBody.saveId).not.toBe(delBody.saveId)
    expect(restoreBody.event.saveId).toBe(restoreBody.saveId)
  })

  it('勾完成和修改同时到：修改自动重读重算仍然存上，完成记录也在', async () => {
    const token = await createSession('u1')
    const created = await createEvent(token, {
      title: '同时改',
      date: '2026-12-15',
    })
    expect(created.res.status).toBe(201)
    let release = (): void => undefined
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    let reached = (): void => undefined
    const reachedPromise = new Promise<void>((resolve) => {
      reached = resolve
    })
    const gatedDb = createGatedBatchDb(1, reached, gate)
    const customEnv = testEnv({ DB: gatedDb })
    const saveId = newUuidV7()
    const patchPromise = app.request(
      `${BASE}/api/events/${created.id}`,
      {
        method: 'PATCH',
        headers: {
          cookie: cookie(token),
          origin: BASE,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          scope: 'all',
          occurrenceDate: '2026-12-15',
          baseSaveId: created.saveId,
          saveId,
          input: input({ title: '同时改好了', date: '2026-12-15' }),
        }),
      },
      customEnv,
    )
    await reachedPromise
    const completion = await app.request(
      `${BASE}/api/events/${created.id}/completion`,
      {
        method: 'PUT',
        headers: {
          cookie: cookie(token),
          origin: BASE,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          occurrenceDate: '2026-12-15',
          completed: true,
        }),
      },
      testEnv(),
    )
    expect(completion.status).toBe(200)
    release()
    const patch = await patchPromise
    expect(patch.status).toBe(200)
    const saved = await json<{
      event: EventDtoLike & { saveId: string; completedAt: string | null }
    }>(patch)
    expect(saved.event.title).toBe('同时改好了')
    expect(saved.event.saveId).toBe(saveId)
    expect(saved.event.completedAt).not.toBeNull()
    const row = (
      await queryAll<{ title: string; completed_at: string | null; save_id: string }>(
        `SELECT title, completed_at, save_id FROM events WHERE id = ?`,
        [created.id],
      )
    )[0]
    expect(row?.title).toBe('同时改好了')
    expect(row?.completed_at).not.toBeNull()
    expect(row?.save_id).toBe(saveId)
  })

  it('GET /api/events/:id 返回全部单次改动、删掉的也返回、没有或别人的 404', async () => {
    const tokenA = await createSession('u1')
    const tokenB = await createSession('u2')
    const created = await createEvent(tokenA, {
      title: '单条',
      date: '2026-12-01',
      repeat: WEEKLY_TUE,
    })
    expect(created.res.status).toBe(201)
    const firstSave = newUuidV7()
    const one = await patchEvent(tokenA, created.id, {
      scope: 'one',
      occurrenceDate: '2026-12-15',
      baseSaveId: created.saveId,
      saveId: firstSave,
      input: input({
        title: '单次改',
        date: '2026-12-15',
        repeat: WEEKLY_TUE,
      }),
    })
    expect(one.status).toBe(200)
    const active = await getOne(tokenA, created.id)
    expect(active.status).toBe(200)
    const activeBody = await json<{
      event: EventDtoLike & { saveId: string }
      overrides: OverrideDtoLike[]
      deleted: boolean
    }>(active)
    expect(activeBody.deleted).toBe(false)
    expect(activeBody.event.id).toBe(created.id)
    expect(activeBody.event.saveId).toBe(firstSave)
    expect(activeBody.overrides).toHaveLength(1)
    expect(activeBody.overrides[0]?.occurrenceDate).toBe('2026-12-15')
    expect(activeBody.overrides[0]?.patch.title).toBe('单次改')

    const byB = await getOne(tokenB, created.id)
    expect(byB.status).toBe(404)
    const missing = await getOne(tokenA, newUuidV7())
    expect(missing.status).toBe(404)

    const del = await request(
      'DELETE',
      `/api/events/${created.id}?scope=all`,
      tokenA,
    )
    expect(del.status).toBe(200)
    const deleted = await getOne(tokenA, created.id)
    expect(deleted.status).toBe(200)
    const deletedBody = await json<{
      event: EventDtoLike & { saveId: string }
      overrides: OverrideDtoLike[]
      deleted: boolean
    }>(deleted)
    expect(deletedBody.deleted).toBe(true)
    expect(deletedBody.event.id).toBe(created.id)
    expect(deletedBody.event.saveId).not.toBe(firstSave)
    expect(deletedBody.overrides).toHaveLength(1)
  })
})

describe('截止的每天提醒：接口保存与 daily=1', () => {
  const daily = 366 * 1440 + 1200
  async function getOneEvent(
    token: string,
    id: string,
  ): Promise<{
    event: EventDtoLike & { saveId: string }
    overrides: OverrideDtoLike[]
  }> {
    const res = await request('GET', `/api/events/${id}`, token)
    expect(res.status).toBe(200)
    return json(res)
  }

  it('截止可保存合法的每天提醒，别的数接口拒绝；单次、这次和以后、全部都能开和关', async () => {
    const token = await createSession('u1')
    const created = await createEvent(token, {
      kind: 'deadline',
      title: '交作业',
      allDay: false,
      startTime: '23:59',
      endTime: null,
      remindMinutes: daily,
      date: '2027-01-01',
      repeat: { type: 'none' },
    })
    expect(created.res.status).toBe(201)
    const createdBody = await json<{ event: EventDtoLike }>(created.res)
    expect(createdBody.event.remindMinutes).toBe(daily)

    for (const bad of [15, 1440, 4 * 1440, 367 * 1440, 528240.5]) {
      const rejected = await createEvent(token, {
        kind: 'deadline',
        title: '不对的值',
        allDay: false,
        startTime: '23:59',
        endTime: null,
        remindMinutes: bad,
        date: '2027-01-01',
        repeat: { type: 'none' },
      })
      expect(rejected.res.status, String(bad)).toBe(400)
    }

    const series = await createEvent(token, {
      kind: 'deadline',
      title: '每周截止',
      allDay: false,
      startTime: '23:59',
      endTime: null,
      remindMinutes: null,
      date: '2027-01-01',
      repeat: { type: 'weekly' },
    })
    expect(series.res.status).toBe(201)
    const one = await patchEvent(token, series.id, {
      scope: 'one',
      occurrenceDate: '2027-01-01',
      input: input({
        kind: 'deadline',
        title: '每周截止',
        date: '2027-01-01',
        startTime: '23:59',
        endTime: null,
        remindMinutes: daily,
        repeat: { type: 'weekly' },
      }),
    })
    expect(one.status).toBe(200)
    const afterOne = await getEvents(token, '2027-01-01', '2027-01-31')
    const oneEvent = afterOne.events.find((item) => item.id === series.id)
    expect(oneEvent?.remindMinutes).toBeNull()
    expect(afterOne.overrides).toEqual([
      expect.objectContaining({
        eventId: series.id,
        occurrenceDate: '2027-01-01',
        patch: expect.objectContaining({ remindMinutes: daily }),
      }),
    ])

    const seriesAll = await createEvent(token, {
      kind: 'deadline',
      title: '全部开',
      allDay: false,
      startTime: '23:59',
      endTime: null,
      remindMinutes: null,
      date: '2027-01-01',
      repeat: { type: 'weekly' },
    })
    expect(seriesAll.res.status).toBe(201)
    const all = await patchEvent(token, seriesAll.id, {
      scope: 'all',
      occurrenceDate: '2027-01-01',
      baseSaveId: seriesAll.saveId,
      input: input({
        kind: 'deadline',
        title: '全部开',
        date: '2027-01-01',
        startTime: '23:59',
        endTime: null,
        remindMinutes: daily,
        repeat: { type: 'weekly' },
      }),
    })
    expect(all.status).toBe(200)
    const afterAll = await getOneEvent(token, seriesAll.id)
    expect(afterAll.event.remindMinutes).toBe(daily)

    const seriesAfter = await createEvent(token, {
      kind: 'deadline',
      title: '以后改',
      allDay: false,
      startTime: '23:59',
      endTime: null,
      remindMinutes: null,
      date: '2027-01-01',
      repeat: { type: 'weekly' },
    })
    expect(seriesAfter.res.status).toBe(201)
    const after = await patchEvent(token, seriesAfter.id, {
      scope: 'after',
      occurrenceDate: '2027-01-08',
      baseSaveId: seriesAfter.saveId,
      saveId: newUuidV7(),
      newId: newUuidV7(),
      input: input({
        kind: 'deadline',
        title: '以后改',
        date: '2027-01-08',
        startTime: '23:59',
        endTime: null,
        remindMinutes: daily,
        repeat: { type: 'weekly' },
      }),
    })
    expect(after.status).toBe(200)
    const afterSplit = await json<{ event: EventDtoLike; newEvent: EventDtoLike }>(
      after,
    )
    expect(afterSplit.event.remindMinutes).toBeNull()
    expect(afterSplit.newEvent.remindMinutes).toBe(daily)
  })

  it('daily=1 只返回可能开着每天提醒的截止，连单次改动一起；不带参数一样；只能拿自己的', async () => {
    const tokenA = await createSession('u1')
    const tokenB = await createSession('u2')

    const dailySingle = await createEvent(tokenA, {
      kind: 'deadline',
      title: '每天提醒的截止',
      allDay: false,
      startTime: '23:59',
      endTime: null,
      remindMinutes: daily,
      date: '2027-01-01',
      repeat: { type: 'none' },
    })
    const plainDeadline = await createEvent(tokenA, {
      kind: 'deadline',
      title: '普通截止',
      allDay: false,
      startTime: '23:59',
      endTime: null,
      remindMinutes: null,
      date: '2026-12-30',
      repeat: { type: 'none' },
    })
    const plainEvent = await createEvent(tokenA, {
      title: '普通日程',
      date: '2026-12-30',
      startTime: '14:00',
      endTime: '15:00',
      remindMinutes: 15,
      repeat: { type: 'none' },
    })
    const seriesToDaily = await createEvent(tokenA, {
      title: '某一次改截止',
      date: '2026-12-01',
      startTime: '14:00',
      endTime: '15:00',
      remindMinutes: 15,
      repeat: WEEKLY_TUE,
    })
    const patchedToDaily = await patchEvent(tokenA, seriesToDaily.id, {
      scope: 'one',
      occurrenceDate: '2026-12-15',
      baseSaveId: seriesToDaily.saveId,
      saveId: newUuidV7(),
      input: input({
        title: '某一次改截止',
        date: '2026-12-15',
        kind: 'deadline',
        startTime: '23:59',
        endTime: null,
        remindMinutes: daily,
        repeat: WEEKLY_TUE,
      }),
    })
    expect(patchedToDaily.status).toBe(200)
    const seriesOverrideDaily = await createEvent(tokenA, {
      kind: 'deadline',
      title: '某一次开每天提醒',
      allDay: false,
      startTime: '23:59',
      endTime: null,
      remindMinutes: null,
      date: '2026-12-01',
      repeat: WEEKLY_TUE,
    })
    const patchedOverride = await patchEvent(tokenA, seriesOverrideDaily.id, {
      scope: 'one',
      occurrenceDate: '2026-12-08',
      baseSaveId: seriesOverrideDaily.saveId,
      saveId: newUuidV7(),
      input: input({
        kind: 'deadline',
        title: '某一次开每天提醒',
        date: '2026-12-08',
        startTime: '23:59',
        endTime: null,
        remindMinutes: daily,
        repeat: WEEKLY_TUE,
      }),
    })
    expect(patchedOverride.status).toBe(200)
    const otherUserDaily = await createEvent(tokenB, {
      kind: 'deadline',
      title: '别人的截止',
      allDay: false,
      startTime: '23:59',
      endTime: null,
      remindMinutes: daily,
      date: '2027-01-01',
      repeat: { type: 'none' },
    })
    expect(otherUserDaily.res.status).toBe(201)

    const dailyRes = await request(
      'GET',
      '/api/events?from=2026-12-01&to=2027-01-31&daily=1',
      tokenA,
    )
    expect(dailyRes.status).toBe(200)
    const dailyBody = await json<EventsResponse>(dailyRes)
    expect(dailyBody.events.map((item) => item.id).sort()).toEqual(
      [
        dailySingle.id,
        seriesToDaily.id,
        seriesOverrideDaily.id,
      ].sort(),
    )
    expect(dailyBody.events.map((item) => item.id)).not.toContain(
      otherUserDaily.id,
    )
    expect(dailyBody.overrides.map((item) => item.eventId).sort()).toEqual(
      [seriesToDaily.id, seriesOverrideDaily.id].sort(),
    )
    expect(
      dailyBody.overrides.find((item) => item.eventId === seriesToDaily.id)
        ?.patch,
    ).toMatchObject({ kind: 'deadline', remindMinutes: daily })

    const normalRes = await request(
      'GET',
      '/api/events?from=2026-12-01&to=2027-01-31',
      tokenA,
    )
    expect(normalRes.status).toBe(200)
    const normalBody = await json<EventsResponse>(normalRes)
    expect(normalBody.events.map((item) => item.id).sort()).toEqual(
      [
        dailySingle.id,
        plainDeadline.id,
        plainEvent.id,
        seriesToDaily.id,
        seriesOverrideDaily.id,
      ].sort(),
    )
    expect(Object.keys(dailyBody.events[0] ?? {}).sort()).toEqual(
      Object.keys(normalBody.events[0] ?? {}).sort(),
    )

    // 最长 367 天；不带参数时还是 400 天的老规矩。
    expect(
      (
        await request(
          'GET',
          '/api/events?from=2026-01-01&to=2027-01-02&daily=1',
          tokenA,
        )
      ).status,
    ).toBe(200)
    expect(
      (
        await request(
          'GET',
          '/api/events?from=2026-01-01&to=2027-01-03&daily=1',
          tokenA,
        )
      ).status,
    ).toBe(400)
    expect(
      (
        await request(
          'GET',
          '/api/events?from=2026-01-01&to=2027-01-03',
          tokenA,
        )
      ).status,
    ).toBe(200)
  })
})
