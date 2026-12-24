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

async function json<T = Record<string, unknown>>(res: Response): Promise<T> {
  return (await res.json()) as T
}

interface CategoryDto {
  id: string
  name: string
  color: string
  isDefault: boolean
  eventCount: number
}

async function listCategories(token: string): Promise<CategoryDto[]> {
  const res = await request('GET', '/api/categories', token)
  expect(res.status).toBe(200)
  return (await json<{ categories: CategoryDto[] }>(res)).categories
}

async function insertEvent(
  id: string,
  userId: string,
  categoryId: string | null,
  options: {
    ruleType?: string
    deletedAt?: string | null
  } = {},
): Promise<void> {
  await execSql(
    `INSERT INTO events (
      id, user_id, title, note, kind, category_id, date, all_day,
      start_time, end_time, rule_type, deleted_at
    ) VALUES (?, ?, '测试日程', '', 'event', ?, '2026-12-15', 0,
      '09:00', '10:00', ?, ?)`,
    [
      id,
      userId,
      categoryId,
      options.ruleType ?? 'none',
      options.deletedAt ?? null,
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

describe('分类接口权限与形状', () => {
  it('未登录 401，Origin 不对 403，多余字段 400', async () => {
    for (const [method, path] of [
      ['GET', '/api/categories'],
      ['POST', '/api/categories'],
      ['PATCH', '/api/categories/x'],
      ['DELETE', '/api/categories/x'],
    ] as const) {
      const res = await request(
        method,
        path,
        null,
        method === 'POST' || method === 'PATCH' ? { name: '新', color: 'red' } : undefined,
      )
      expect(res.status, `${method} ${path}`).toBe(401)
    }
    const token = await createSession('u1')
    const wrongOrigin = await app.request(
      `${BASE}/api/categories`,
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: 'https://evil.example',
          cookie: cookie(token),
        },
        body: JSON.stringify({ name: '新', color: 'red' }),
      },
      testEnv(),
    )
    expect(wrongOrigin.status).toBe(403)
    for (const [method, path, body] of [
      ['POST', '/api/categories', { name: '新', color: 'red' }],
      ['PATCH', '/api/categories/x', { name: '新' }],
      ['DELETE', '/api/categories/x', undefined],
    ] as const) {
      const res = await request(method, path, token, body, {
        origin: 'https://evil.example',
      })
      expect(res.status, `${method} ${path}`).toBe(403)
    }
    expect(
      (
        await request('POST', '/api/categories', token, {
          name: '新',
          color: 'red',
          userId: 'u2',
        })
      ).status,
    ).toBe(400)
    expect(
      (
        await request('POST', '/api/categories', token, {
          name: '新',
          color: 'red',
          extra: true,
        })
      ).status,
    ).toBe(400)
  })

  it('第一次 GET 建 8 个预设，顺序、颜色、默认「其他」都对', async () => {
    const token = await createSession('u1')
    const categories = await listCategories(token)
    expect(categories.map((item) => item.name)).toEqual([
      '学习',
      '课程',
      '作业考试',
      '生活',
      '运动',
      '娱乐',
      '社交',
      '其他',
    ])
    expect(categories.map((item) => item.color)).toEqual([
      'blue',
      'green',
      'orange',
      'amber',
      'teal',
      'pink',
      'purple',
      'gray',
    ])
    expect(categories.map((item) => item.isDefault)).toEqual([
      false,
      false,
      false,
      false,
      false,
      false,
      false,
      true,
    ])
    expect(categories.every((item) => item.eventCount === 0)).toBe(true)
  })

  it('列表的事件数用一条 SQL 查完，不按分类逐个查', async () => {
    const token = await createSession('u1')
    await listCategories(token)
    const counter = { prepare: 0, bind: 0, exec: 0, batch: 0 }
    const res = await app.request(
      `${BASE}/api/categories`,
      {
        method: 'GET',
        headers: { cookie: cookie(token) },
      },
      testEnv({ DB: createCountingDb(counter) }),
    )
    expect(res.status).toBe(200)
    // 鉴权查会话 1 条 + INSERT … SELECT（预设已存在时插 0 行）1 条
    // + 列表查询 1 条；不会随分类数量增加。
    expect(counter.prepare).toBeLessThanOrEqual(3)
    expect(counter.exec).toBeLessThanOrEqual(2)
  })

  it('两个请求同时到只有 8 个预设；删了几个以后不会再补', async () => {
    const token = await createSession('u1')
    const [first, second] = await Promise.all([
      request('GET', '/api/categories', token),
      request('GET', '/api/categories', token),
    ])
    expect(first.status).toBe(200)
    expect(second.status).toBe(200)
    const rows = await queryAll<{ count: number }>(
      `SELECT count(*) AS count FROM categories WHERE user_id = 'u1'`,
    )
    expect(Number(rows[0].count)).toBe(8)
    expect((await listCategories(token)).length).toBe(8)

    const categories = await listCategories(token)
    const study = categories.find((item) => item.name === '学习')
    const sport = categories.find((item) => item.name === '运动')
    expect(
      (await request('DELETE', `/api/categories/${study?.id}`, token)).status,
    ).toBe(200)
    expect(
      (await request('DELETE', `/api/categories/${sport?.id}`, token)).status,
    ).toBe(200)
    const after = await listCategories(token)
    expect(after.map((item) => item.name)).toEqual([
      '课程',
      '作业考试',
      '生活',
      '娱乐',
      '社交',
      '其他',
    ])
    const allRows = await queryAll<{ count: number }>(
      `SELECT count(*) AS count FROM categories WHERE user_id = 'u1'`,
    )
    expect(Number(allRows[0].count)).toBe(8)
  })
})

describe('分类增删改', () => {
  it('新增去空白、排在「其他」前面；重名（去空白）报错；并发同名只成一个', async () => {
    const token = await createSession('u1')
    const created = await request('POST', '/api/categories', token, {
      name: '  新分类  ',
      color: 'red',
    })
    expect(created.status).toBe(201)
    const body = await json<{ category: CategoryDto }>(created)
    expect(body.category).toMatchObject({
      name: '新分类',
      color: 'red',
      isDefault: false,
      eventCount: 0,
    })
    const list = await listCategories(token)
    expect(list.map((item) => item.name)).toEqual([
      '学习',
      '课程',
      '作业考试',
      '生活',
      '运动',
      '娱乐',
      '社交',
      '新分类',
      '其他',
    ])

    const duplicate = await request('POST', '/api/categories', token, {
      name: ' 新分类 ',
      color: 'blue',
    })
    expect(duplicate.status).toBe(400)
    expect(
      (await json<{ error: { message: string } }>(duplicate)).error.message,
    ).toBe('已经有「新分类」了，换一个')

    const [one, two] = await Promise.all([
      request('POST', '/api/categories', token, {
        name: '并发分类',
        color: 'teal',
      }),
      request('POST', '/api/categories', token, {
        name: '并发分类',
        color: 'pink',
      }),
    ])
    expect([one.status, two.status].sort()).toEqual([201, 400])
    const rows = await queryAll<{ count: number }>(
      `SELECT count(*) AS count FROM categories
       WHERE user_id = 'u1' AND deleted_at IS NULL AND name = '并发分类'`,
    )
    expect(Number(rows[0].count)).toBe(1)
  })

  it('改名改色；改成自己原来的名字可以；颜色可以重复；不能改成别人的名字', async () => {
    const token = await createSession('u1')
    const categories = await listCategories(token)
    const study = categories.find((item) => item.name === '学习')
    const created = await request('POST', '/api/categories', token, {
      name: '绘画',
      color: 'blue',
    })
    const painting = (await json<{ category: CategoryDto }>(created)).category
    expect(painting.color).toBe('blue')

    const sameName = await request(
      'PATCH',
      `/api/categories/${painting.id}`,
      token,
      { name: '绘画', color: 'purple' },
    )
    expect(sameName.status).toBe(200)
    expect((await json<{ category: CategoryDto }>(sameName)).category).toMatchObject({
      name: '绘画',
      color: 'purple',
    })
    const clash = await request(
      'PATCH',
      `/api/categories/${painting.id}`,
      token,
      { name: '学习', color: 'purple' },
    )
    expect(clash.status).toBe(400)
    expect(
      (await json<{ error: { message: string } }>(clash)).error.message,
    ).toBe('已经有「学习」了，换一个')
    const empty = await request(
      'PATCH',
      `/api/categories/${painting.id}`,
      token,
      { name: '   ' },
    )
    expect(empty.status).toBe(400)
    expect(
      (await json<{ error: { message: string } }>(empty)).error.message,
    ).toBe('写个名字吧')
    const other = categories.find((item) => item.name === '其他')
    expect(
      (
        await request('PATCH', `/api/categories/${other?.id}`, token, {
          name: '其他',
          color: 'blue',
        })
      ).status,
    ).toBe(200)
    expect(study).toBeDefined()
  })

  it('最多 30 个没删除的分类；删掉一个后又能新增', async () => {
    const token = await createSession('u1')
    await listCategories(token)
    for (let index = 0; index < 22; index += 1) {
      const res = await request('POST', '/api/categories', token, {
        name: `分类${index}`,
        color: 'red',
      })
      expect(res.status, String(index)).toBe(201)
    }
    const full = await request('POST', '/api/categories', token, {
      name: '多出来的',
      color: 'red',
    })
    expect(full.status).toBe(400)
    expect(
      (await json<{ error: { message: string } }>(full)).error.message,
    ).toContain('30')
    const list = await listCategories(token)
    const first = list.find((item) => item.name === '分类0')
    expect(
      (await request('DELETE', `/api/categories/${first?.id}`, token)).status,
    ).toBe(200)
    const again = await request('POST', '/api/categories', token, {
      name: '多出来的',
      color: 'red',
    })
    expect(again.status).toBe(201)
  })

  it('软删除：清掉名字占用，不删分类下的日程', async () => {
    const token = await createSession('u1')
    await listCategories(token)
    const created = await request('POST', '/api/categories', token, {
      name: '临时',
      color: 'lime',
    })
    const id = (await json<{ category: CategoryDto }>(created)).category.id
    await insertEvent('ev1', 'u1', id)
    const deleted = await request('DELETE', `/api/categories/${id}`, token)
    expect(deleted.status).toBe(200)
    const events = await queryAll<{ category_id: string }>(
      `SELECT category_id FROM events WHERE id = 'ev1'`,
    )
    expect(events[0].category_id).toBe(id)
    await insertEvent('ev2', 'u1', null, { deletedAt: '2026-12-14T00:00:00.000Z' })
    const after = await listCategories(token)
    expect(after.some((item) => item.id === id)).toBe(false)
    const other = after.find((item) => item.isDefault)
    expect(other?.eventCount).toBe(1)
    const recreated = await request('POST', '/api/categories', token, {
      name: '临时',
      color: 'lime',
    })
    expect(recreated.status).toBe(201)
  })
})

describe('「其他」认 is_default，不看名字', () => {
  it('不能删；改名改色后仍排最后、仍接住没分类和已删除分类的日程；可以另建叫「其他」的普通分类', async () => {
    const token = await createSession('u1')
    const categories = await listCategories(token)
    const other = categories.find((item) => item.isDefault)
    if (!other) throw new Error('缺少默认分类')

    const cannotDelete = await request(
      'DELETE',
      `/api/categories/${other.id}`,
      token,
    )
    expect(cannotDelete.status).toBe(400)
    expect(
      (await json<{ error: { message: string } }>(cannotDelete)).error.message,
    ).toBe('这一个删不掉。删了别的分类，里面的安排会放到这里。')

    const renamed = await request(
      'PATCH',
      `/api/categories/${other.id}`,
      token,
      { name: '杂事', color: 'orange' },
    )
    expect(renamed.status).toBe(200)
    expect(
      (await json<{ category: CategoryDto }>(renamed)).category,
    ).toMatchObject({
      id: other.id,
      name: '杂事',
      color: 'orange',
      isDefault: true,
    })
    expect(
      (
        await request('DELETE', `/api/categories/${other.id}`, token)
      ).status,
    ).toBe(400)

    const secondOther = await request('POST', '/api/categories', token, {
      name: '其他',
      color: 'gray',
    })
    expect(secondOther.status).toBe(201)
    const secondId = (
      await json<{ category: CategoryDto }>(secondOther)
    ).category.id
    expect(secondId).not.toBe(other.id)

    const temp = await request('POST', '/api/categories', token, {
      name: '临时',
      color: 'lime',
    })
    const tempId = (await json<{ category: CategoryDto }>(temp)).category.id
    await insertEvent('ev-default', 'u1', other.id)
    await insertEvent('ev-null', 'u1', null)
    await insertEvent('ev-deleted-cat', 'u1', tempId)
    await insertEvent('ev-repeat', 'u1', tempId, { ruleType: 'rrule' })
    await insertEvent('ev-deleted-event', 'u1', other.id, {
      deletedAt: '2026-12-14T00:00:00.000Z',
    })
    await request('DELETE', `/api/categories/${tempId}`, token)

    const after = await listCategories(token)
    expect(after[after.length - 1].id).toBe(other.id)
    expect(after[after.length - 1].name).toBe('杂事')
    expect(
      after.find((item) => item.id === secondId)?.name,
    ).toBe('其他')
    expect(after.find((item) => item.id === other.id)?.eventCount).toBe(4)
    expect(after.find((item) => item.id === secondId)?.eventCount).toBe(0)
  })
})

describe('看不到、改不了、删不了别人的分类', () => {
  it('只返回自己的；别人的 id 和不存在的 id 返回一样的 404', async () => {
    const tokenA = await createSession('u1')
    const tokenB = await createSession('u2')
    const categoriesA = await listCategories(tokenA)
    const categoriesB = await listCategories(tokenB)
    expect(categoriesA.map((item) => item.id).sort()).not.toEqual(
      categoriesB.map((item) => item.id).sort(),
    )
    expect(categoriesA).toHaveLength(8)
    expect(categoriesB).toHaveLength(8)

    const bId = categoriesB[0].id
    const otherPatch = await request(
      'PATCH',
      `/api/categories/${bId}`,
      tokenA,
      { name: '改了' },
    )
    const missingPatch = await request(
      'PATCH',
      '/api/categories/not-exist',
      tokenA,
      { name: '改了' },
    )
    expect(otherPatch.status).toBe(404)
    expect(missingPatch.status).toBe(404)
    expect(await json(otherPatch)).toEqual(await json(missingPatch))

    const otherDelete = await request(
      'DELETE',
      `/api/categories/${bId}`,
      tokenA,
    )
    const missingDelete = await request(
      'DELETE',
      '/api/categories/not-exist',
      tokenA,
    )
    expect(otherDelete.status).toBe(404)
    expect(await json(otherDelete)).toEqual(await json(missingDelete))
    const bAfter = await listCategories(tokenB)
    expect(bAfter.find((item) => item.id === bId)?.name).toBe('学习')
  })
})
