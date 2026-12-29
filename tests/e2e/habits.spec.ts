/// <reference lib="dom" />
// 习惯管理页与取数的端到端测试：用假的登录和假的习惯接口，不占账号池。
import { expect, test } from '@playwright/test'
import type { Locator, Page, Route } from '@playwright/test'
import {
  DEFAULT_MAKEUP,
  duplicateHabitMessage,
  habitLimitMessage,
} from '../../shared/schemas/index.ts'
import type { Theme } from '../../shared/schemas/index.ts'
import {
  createFakePrefs,
  mockPrefsApi,
} from './helpers.ts'

type HabitStatus = 'active' | 'paused'

interface FakeHabit {
  id: string
  name: string
  status: HabitStatus
  dates: string[]
  recent: []
}

interface FakeCards {
  left: number
  lastClaimDate: string | null
}

interface FakeUser {
  username: string
  nickname: string
  role: 'user' | 'admin'
}

interface HabitSeed {
  id?: string
  name: string
  status?: HabitStatus
  dates?: string[]
}

interface SetupOptions {
  user?: FakeUser
  habits?: HabitSeed[]
  otherHabits?: HabitSeed[]
  makeupOn?: boolean
  cards?: FakeCards
  theme?: Theme
}

interface HabitsFixture {
  user: FakeUser
  otherUser: FakeUser
  calls: {
    list: number
    create: Array<{ id: string; name: string }>
    update: Array<{ id: string; input: Record<string, unknown> }>
    reorder: string[][]
    remove: string[]
    restore: string[]
  }
  listGate: Promise<void> | null
  failListRemaining: number
  dropCreateResponseOnce: boolean
  failUpdateRemaining: number
  rejectReorderOnce: boolean
  reorderGates: Promise<void>[]
  removeGates: Promise<void>[]
  addHabit(name: string, status?: HabitStatus, dates?: string[], user?: FakeUser): FakeHabit
  habits(): FakeHabit[]
  setHabits(next: FakeHabit[]): void
}

const ALICE: FakeUser = { username: 'alice', nickname: '小满', role: 'user' }
const BOB: FakeUser = { username: 'bob', nickname: '小满二号', role: 'user' }

function clone<T>(value: T): T {
  return structuredClone(value)
}

function seedHabit(seed: HabitSeed, index: number): FakeHabit {
  return {
    id: seed.id ?? `00000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`,
    name: seed.name,
    status: seed.status ?? 'active',
    dates: [...(seed.dates ?? [])],
    recent: [],
  }
}

function normalize(habits: FakeHabit[]): FakeHabit[] {
  return [
    ...habits.filter((habit) => habit.status === 'active'),
    ...habits.filter((habit) => habit.status === 'paused'),
  ]
}

function errorBody(code: string, message: string): string {
  return JSON.stringify({ error: { code, message } })
}

async function setupHabits(
  page: Page,
  options: SetupOptions = {},
): Promise<HabitsFixture> {
  const user = options.user ?? ALICE
  const otherUser = BOB
  const fakePrefs = createFakePrefs(
    options.theme ? { theme: options.theme } : {},
  )
  if (options.makeupOn) {
    const effects = fakePrefs.state.effects
    if (effects) {
      fakePrefs.state.effects = {
        ...effects,
        makeup: { ...DEFAULT_MAKEUP, on: true },
      }
    }
  }
  await mockPrefsApi(page, fakePrefs)

  const habitsByUser = new Map<string, FakeHabit[]>()
  const cardsByUser = new Map<string, FakeCards>()
  const deletedByUser = new Map<
    string,
    Array<{ habit: FakeHabit; index: number }>
  >()
  habitsByUser.set(
    user.username,
    normalize((options.habits ?? []).map(seedHabit)),
  )
  cardsByUser.set(
    user.username,
    options.cards ?? { left: 0, lastClaimDate: null },
  )
  habitsByUser.set(
    otherUser.username,
    normalize((options.otherHabits ?? []).map(seedHabit)),
  )
  cardsByUser.set(otherUser.username, { left: 0, lastClaimDate: null })

  const fixture: HabitsFixture = {
    user,
    otherUser,
    calls: {
      list: 0,
      create: [],
      update: [],
      reorder: [],
      remove: [],
      restore: [],
    },
    listGate: null,
    failListRemaining: 0,
    dropCreateResponseOnce: false,
    failUpdateRemaining: 0,
    rejectReorderOnce: false,
    reorderGates: [],
    removeGates: [],
    addHabit(name, status = 'active', dates = [], target = user) {
      const list = habitsByUser.get(target.username) ?? []
      const created: FakeHabit = {
        id: crypto.randomUUID(),
        name,
        status,
        dates: [...dates],
        recent: [],
      }
      habitsByUser.set(target.username, normalize([...list, created]))
      return created
    },
    habits() {
      return habitsByUser.get(fixture.user.username) ?? []
    },
    setHabits(next) {
      habitsByUser.set(fixture.user.username, normalize(next))
    },
  }

  const cardsOf = (username: string): FakeCards =>
    cardsByUser.get(username) ?? { left: 0, lastClaimDate: null }

  await page.route('**/api/auth/me', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        user: fixture.user,
        prefs: fakePrefs.authPrefs(),
      }),
    }),
  )
  await page.route('**/api/auth/login', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        user: fixture.user,
        prefs: fakePrefs.authPrefs(),
      }),
    }),
  )
  await page.route('**/api/auth/logout', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: '{"ok":true}',
    }),
  )
  await page.route('**/api/auth/recovery-codes', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: '{"remaining":7}',
    }),
  )
  await page.route('**/api/setup/status', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: '{"needed":false}',
    }),
  )

  const handleHabits = async (route: Route): Promise<void> => {
    const request = route.request()
    const method = request.method()
    const pathname = new URL(request.url()).pathname
    const username = fixture.user.username
    const list = () => habitsByUser.get(username) ?? []
    const saveList = (next: FakeHabit[]): void => {
      habitsByUser.set(username, normalize(next))
    }
    const body = (): Record<string, unknown> => {
      try {
        return request.postDataJSON() as Record<string, unknown>
      } catch {
        return {}
      }
    }

    if (pathname === '/api/habits' && method === 'GET') {
      fixture.calls.list += 1
      if (fixture.listGate) await fixture.listGate
      if (fixture.failListRemaining > 0) {
        fixture.failListRemaining -= 1
        await route.fulfill({
          status: 500,
          contentType: 'application/json',
          body: errorBody('INTERNAL', '服务器开小差了，请稍后再试'),
        })
        return
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          habits: clone(list()),
          cards: clone(cardsOf(username)),
        }),
      })
      return
    }

    if (pathname === '/api/habits' && method === 'POST') {
      const input = body()
      const id = typeof input.id === 'string' ? input.id : ''
      const name = typeof input.name === 'string' ? input.name : ''
      fixture.calls.create.push({ id, name })
      const current = list()
      const existing = current.find((habit) => habit.id === id)
      if (existing) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ habit: clone(existing) }),
        })
        return
      }
      if (current.some((habit) => habit.name === name)) {
        await route.fulfill({
          status: 400,
          contentType: 'application/json',
          body: errorBody('INVALID_INPUT', duplicateHabitMessage(name)),
        })
        return
      }
      if (current.length >= 10) {
        await route.fulfill({
          status: 400,
          contentType: 'application/json',
          body: errorBody('INVALID_INPUT', habitLimitMessage()),
        })
        return
      }
      const created: FakeHabit = {
        id,
        name,
        status: 'active',
        dates: [],
        recent: [],
      }
      const active = current.filter((habit) => habit.status === 'active')
      const paused = current.filter((habit) => habit.status === 'paused')
      habitsByUser.set(username, [...active, created, ...paused])
      if (fixture.dropCreateResponseOnce) {
        fixture.dropCreateResponseOnce = false
        await route.abort('failed')
        return
      }
      await route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify({ habit: clone(created) }),
      })
      return
    }

    if (pathname === '/api/habits/order' && method === 'PUT') {
      const input = body()
      const ids = Array.isArray(input.ids)
        ? input.ids.filter((item): item is string => typeof item === 'string')
        : []
      fixture.calls.reorder.push([...ids])
      const gate = fixture.reorderGates.shift()
      if (gate) await gate
      if (fixture.rejectReorderOnce) {
        fixture.rejectReorderOnce = false
        await route.fulfill({
          status: 409,
          contentType: 'application/json',
          body: errorBody('INVALID_INPUT', '习惯有变化，刷新一下再排'),
        })
        return
      }
      const current = list()
      const active = current.filter((habit) => habit.status === 'active')
      const paused = current.filter((habit) => habit.status === 'paused')
      const valid =
        active.length === ids.length &&
        ids.every((id) => active.some((habit) => habit.id === id))
      if (!valid) {
        await route.fulfill({
          status: 409,
          contentType: 'application/json',
          body: errorBody('INVALID_INPUT', '习惯有变化，刷新一下再排'),
        })
        return
      }
      const byId = new Map(active.map((habit) => [habit.id, habit]))
      const ordered = ids
        .map((id) => byId.get(id))
        .filter((habit): habit is FakeHabit => habit !== undefined)
      habitsByUser.set(username, [...ordered, ...paused])
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: '{"ok":true}',
      })
      return
    }

    const patchMatch = /^\/api\/habits\/([^/]+)$/.exec(pathname)
    if (patchMatch && method === 'PATCH') {
      const id = decodeURIComponent(patchMatch[1] ?? '')
      const input = body()
      fixture.calls.update.push({ id, input })
      if (fixture.failUpdateRemaining > 0) {
        fixture.failUpdateRemaining -= 1
        await route.fulfill({
          status: 500,
          contentType: 'application/json',
          body: errorBody('INTERNAL', '服务器开小差了，请稍后再试'),
        })
        return
      }
      const current = list()
      const target = current.find((habit) => habit.id === id)
      if (!target) {
        await route.fulfill({
          status: 404,
          contentType: 'application/json',
          body: errorBody('NOT_FOUND', '找不到这个习惯'),
        })
        return
      }
      const nextName =
        typeof input.name === 'string' ? input.name : target.name
      if (current.some((habit) => habit.id !== id && habit.name === nextName)) {
        await route.fulfill({
          status: 400,
          contentType: 'application/json',
          body: errorBody('INVALID_INPUT', duplicateHabitMessage(nextName)),
        })
        return
      }
      const nextStatus =
        input.status === 'active' || input.status === 'paused'
          ? input.status
          : target.status
      const next: FakeHabit = { ...target, name: nextName, status: nextStatus }
      const others = current.filter((habit) => habit.id !== id)
      if (nextStatus !== target.status) {
        saveList([...others, next])
      } else {
        saveList(current.map((habit) => (habit.id === id ? next : habit)))
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ habit: clone(next) }),
      })
      return
    }

    if (patchMatch && method === 'DELETE') {
      const id = decodeURIComponent(patchMatch[1] ?? '')
      fixture.calls.remove.push(id)
      const removeGate = fixture.removeGates.shift()
      if (removeGate) await removeGate
      const current = list()
      const index = current.findIndex((habit) => habit.id === id)
      if (index < 0) {
        await route.fulfill({
          status: 404,
          contentType: 'application/json',
          body: errorBody('NOT_FOUND', '找不到这个习惯'),
        })
        return
      }
      const [removed] = current.splice(index, 1)
      if (removed) {
        const deleted = deletedByUser.get(username) ?? []
        deleted.push({ habit: clone(removed), index })
        deletedByUser.set(username, deleted)
        habitsByUser.set(username, current)
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: '{"ok":true}',
      })
      return
    }

    const restoreMatch = /^\/api\/habits\/([^/]+)\/restore$/.exec(pathname)
    if (restoreMatch && method === 'POST') {
      const id = decodeURIComponent(restoreMatch[1] ?? '')
      fixture.calls.restore.push(id)
      const deleted = deletedByUser.get(username) ?? []
      const index = deleted.findIndex((item) => item.habit.id === id)
      if (index < 0) {
        await route.fulfill({
          status: 404,
          contentType: 'application/json',
          body: errorBody('NOT_FOUND', '找不到这个习惯'),
        })
        return
      }
      const [entry] = deleted.splice(index, 1)
      const current = list()
      if (!entry) {
        await route.fulfill({
          status: 404,
          contentType: 'application/json',
          body: errorBody('NOT_FOUND', '找不到这个习惯'),
        })
        return
      }
      if (current.some((habit) => habit.name === entry.habit.name)) {
        await route.fulfill({
          status: 400,
          contentType: 'application/json',
          body: errorBody(
            'INVALID_INPUT',
            duplicateHabitMessage(entry.habit.name),
          ),
        })
        return
      }
      if (current.length >= 10) {
        await route.fulfill({
          status: 400,
          contentType: 'application/json',
          body: errorBody('INVALID_INPUT', habitLimitMessage()),
        })
        return
      }
      deletedByUser.set(username, deleted)
      current.splice(Math.min(entry.index, current.length), 0, entry.habit)
      habitsByUser.set(username, normalize(current))
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ habit: clone(entry.habit) }),
      })
      return
    }

    const checkinMatch =
      /^\/api\/habits\/([^/]+)\/checkins\/([^/]+)$/.exec(pathname)
    if (checkinMatch && method === 'PUT') {
      const id = decodeURIComponent(checkinMatch[1] ?? '')
      const date = decodeURIComponent(checkinMatch[2] ?? '')
      const input = body()
      const done = input.done === true
      const current = list()
      const target = current.find((habit) => habit.id === id)
      if (!target) {
        await route.fulfill({
          status: 404,
          contentType: 'application/json',
          body: errorBody('NOT_FOUND', '找不到这个习惯'),
        })
        return
      }
      target.dates = done
        ? target.dates.includes(date)
          ? target.dates
          : [...target.dates, date].sort()
        : target.dates.filter((item) => item !== date)
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          date,
          done,
          cards: clone(cardsOf(username)),
        }),
      })
      return
    }

    await route.fulfill({
      status: 404,
      contentType: 'application/json',
      body: errorBody('NOT_FOUND', '找不到这个习惯'),
    })
  }

  await page.route('**/api/habits**', handleHabits)
  return fixture
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function heading(page: Page, name: string): Locator {
  return page.getByRole('heading', { name, level: 1 })
}

function editButton(page: Page, name: string): Locator {
  return page.getByRole('button', {
    name: `${name}，点开修改`,
    exact: true,
  })
}

function row(page: Page, name: string): Locator {
  return page.locator('.hd-row').filter({
    has: page.locator('.hd-row__title', {
      hasText: new RegExp(`^${escapeRegExp(name)}$`),
    }),
  })
}

function activeCard(page: Page): Locator {
  return page.locator('main > div.flex > .hd-card--list')
}

async function activeTitles(page: Page): Promise<string[]> {
  return activeCard(page).locator('.hd-row__title').allTextContents()
}

function pausedCard(page: Page): Locator {
  return page.locator('main > section .hd-card--list')
}

function pausedTitles(page: Page): Promise<string[]> {
  return pausedCard(page).locator('.hd-row__title').allTextContents()
}

function makeupCard(page: Page): Locator {
  return page.locator('main > .hd-card--list')
}

function dialog(page: Page, title: string): Locator {
  return page.locator('.hd-sheet').filter({
    has: page.locator('.hd-sheet__head .hd-text-title', {
      hasText: new RegExp(`^${escapeRegExp(title)}$`),
    }),
  })
}

function toast(page: Page): Locator {
  return page.locator('.hd-toast')
}

async function waitSheetIn(sheet: Locator): Promise<void> {
  await expect(sheet).toBeVisible()
  await sheet.evaluate(async (element) => {
    await Promise.all(
      element
        .getAnimations()
        .map((animation) => animation.finished.catch(() => undefined)),
    )
  })
}

async function gotoHabits(
  page: Page,
  expectedRows: number,
): Promise<void> {
  await page.goto('/study/habits')
  await expect(page).toHaveURL(/\/study\/habits$/)
  await expect(heading(page, '习惯')).toBeVisible({ timeout: 15000 })
  await expect(
    page.getByText(/^\d+ 个，最多 10 个$|^10 个，满了$/),
  ).toBeVisible({ timeout: 15000 })
  const total = expectedRows === 0 ? 0 : expectedRows + 1
  await expect(page.locator('.hd-row__title')).toHaveCount(total, {
    timeout: 15000,
  })
}

function handle(page: Page, name: string): Locator {
  return row(page, name).locator('button.hd-handle')
}

async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const metrics = await page.evaluate(() => {
    const sheetBody = document.querySelector<HTMLElement>('.hd-sheet__body')
    return {
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
      bodyScrollWidth: document.body.scrollWidth,
      sheetScrollWidth: sheetBody?.scrollWidth ?? null,
      sheetClientWidth: sheetBody?.clientWidth ?? null,
    }
  })
  expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.clientWidth)
  expect(metrics.bodyScrollWidth).toBeLessThanOrEqual(metrics.clientWidth)
  if (
    metrics.sheetScrollWidth !== null &&
    metrics.sheetClientWidth !== null
  ) {
    expect(metrics.sheetScrollWidth).toBeLessThanOrEqual(
      metrics.sheetClientWidth + 1,
    )
  }
}

function deferred(): { promise: Promise<void>; release: () => void } {
  let release = (): void => undefined
  const promise = new Promise<void>((resolve) => {
    release = resolve
  })
  return { promise, release }
}

interface RealPointer {
  drag: (
    x: number,
    y: number,
    dy: number,
    mid?: () => Promise<void>,
  ) => Promise<void>
  close: () => Promise<void>
}

/** 安卓用真触摸，苹果沿用现有拖动测试的鼠标办法。 */
async function makePointer(
  page: Page,
  browserName: string,
): Promise<RealPointer> {
  if (browserName === 'chromium') {
    const client = await page.context().newCDPSession(page)
    const touch = async (
      type: 'touchStart' | 'touchMove' | 'touchEnd',
      points: Array<{ x: number; y: number; id: number; radiusX: number; radiusY: number; force: number }>,
    ): Promise<void> => {
      await client.send('Input.dispatchTouchEvent', {
        type,
        touchPoints: points,
      })
    }
    return {
      drag: async (x, y, dy, mid) => {
        await touch('touchStart', [{ x, y, id: 1, radiusX: 2, radiusY: 2, force: 1 }])
        for (let step = 1; step <= 3; step += 1) {
          await touch('touchMove', [
            {
              x,
              y: y + (dy * step) / 6,
              id: 1,
              radiusX: 2,
              radiusY: 2,
              force: 1,
            },
          ])
          await page.waitForTimeout(10)
        }
        if (mid) await mid()
        for (let step = 4; step <= 6; step += 1) {
          await touch('touchMove', [
            {
              x,
              y: y + (dy * step) / 6,
              id: 1,
              radiusX: 2,
              radiusY: 2,
              force: 1,
            },
          ])
          await page.waitForTimeout(10)
        }
        await touch('touchEnd', [])
      },
      close: async () => {
        await client.detach()
      },
    }
  }
  return {
    drag: async (x, y, dy, mid) => {
      await page.mouse.move(x, y)
      await page.mouse.down()
      for (let step = 1; step <= 3; step += 1) {
        await page.mouse.move(x, y + (dy * step) / 6)
        await page.waitForTimeout(10)
      }
      if (mid) await mid()
      for (let step = 4; step <= 6; step += 1) {
        await page.mouse.move(x, y + (dy * step) / 6)
        await page.waitForTimeout(10)
      }
      await page.mouse.up()
    },
    close: async () => undefined,
  }
}

async function dragNameTo(
  page: Page,
  browserName: string,
  name: string,
  targetName: string,
): Promise<void> {
  const pointer = await makePointer(page, browserName)
  try {
    const grip = handle(page, name)
    const targetRow = row(page, targetName)
    const gripBox = await grip.boundingBox()
    const targetBox = await targetRow.boundingBox()
    if (!gripBox || !targetBox) throw new Error('找不到拖动的位置')
    const x = gripBox.x + gripBox.width / 2
    const y = gripBox.y + gripBox.height / 2
    const dy =
      targetBox.y + targetBox.height + 8 - y
    await pointer.drag(x, y, dy)
  } finally {
    await pointer.close()
  }
}

test('管理页：数量、分组、补打卡没开/2 张、空状态和满 10 个', async ({
  page,
}) => {
  await setupHabits(page, {
    habits: [
      { name: '背单词' },
      { name: '阅读' },
      { name: '练字', status: 'paused' },
    ],
  })
  await gotoHabits(page, 3)
  await expect(
    page.getByText('3 个，最多 10 个', { exact: true }),
  ).toBeVisible()
  expect(await activeTitles(page)).toEqual(['背单词', '阅读'])
  expect(await pausedTitles(page)).toEqual(['练字'])
  await expect(
    page.getByRole('heading', { name: '暂停的', level: 3 }),
  ).toBeVisible()
  const makeup = makeupCard(page)
  await expect(makeup).toContainText('补打卡')
  await expect(makeup.locator('.hd-row__end')).toContainText('没开')
  await expect(makeup.locator('.hd-row__end svg')).toHaveCount(1)
  await expect(makeup.getByRole('button')).toHaveCount(1)
  await makeup.getByRole('button').click()
  const sheet = dialog(page, '补打卡')
  await expect(sheet).toBeVisible()
  await sheet.getByRole('button', { name: '取消', exact: true }).click()
  await expect(sheet).toHaveCount(0)

  // 开了补打卡后右边写张数，同样有箭头、能点开设置。
  await setupHabits(page, {
    makeupOn: true,
    cards: { left: 2, lastClaimDate: null },
    habits: [{ name: '背单词' }],
  })
  await gotoHabits(page, 1)
  await expect(makeupCard(page).locator('.hd-row__end')).toContainText('2 张')
  await expect(makeupCard(page).locator('.hd-row__end svg')).toHaveCount(1)
  await expect(makeupCard(page).getByRole('button')).toHaveCount(1)
  await makeupCard(page).getByRole('button').click()
  await expect(dialog(page, '补打卡')).toBeVisible()
  await dialog(page, '补打卡')
    .getByRole('button', { name: '取消', exact: true })
    .click()
  await expect(dialog(page, '补打卡')).toHaveCount(0)

  // 空了的样子和「添加第一个习惯」。
  await setupHabits(page, { habits: [] })
  await gotoHabits(page, 0)
  await expect(page.getByText('想每天坚持点什么？')).toBeVisible()
  await expect(
    page.getByRole('button', { name: '添加第一个习惯' }),
  ).toBeVisible()
  await page.getByRole('button', { name: '添加第一个习惯' }).click()
  await expect(dialog(page, '新习惯')).toBeVisible()
  await dialog(page, '新习惯').getByRole('button', { name: '取消', exact: true }).click()
  await expect(dialog(page, '新习惯')).toHaveCount(0)

  // 满 10 个：副标题、提示和「+」不能点。
  await setupHabits(page, {
    habits: Array.from({ length: 10 }, (_, index) => ({
      name: `习惯 ${index + 1}`,
      status: index === 9 ? ('paused' as const) : ('active' as const),
    })),
  })
  await gotoHabits(page, 10)
  await expect(page.getByText('10 个，满了', { exact: true })).toBeVisible()
  await expect(
    page.getByText('暂停的也算在 10 个里，删掉一个才能再加。', {
      exact: true,
    }),
  ).toBeVisible()
  await expect(page.getByRole('button', { name: '新习惯' })).toBeDisabled()
})

test('加载中用骨架屏；没加载出来能重试', async ({ page }) => {
  const fixture = await setupHabits(page, {
    habits: [{ name: '背单词' }],
  })
  const gate = deferred()
  fixture.listGate = gate.promise
  await page.goto('/study/habits')
  await expect(heading(page, '习惯')).toBeVisible()
  await expect(page.locator('.hd-skeleton').first()).toBeVisible()
  await expect(page.locator('.hd-row')).toHaveCount(0)
  gate.release()
  await expect(editButton(page, '背单词')).toBeVisible({ timeout: 15000 })

  fixture.failListRemaining = 1
  await page.reload()
  await expect(heading(page, '习惯')).toBeVisible()
  const alert = page.locator('.hd-alert')
  await expect(alert).toContainText('习惯没加载出来', { timeout: 10000 })
  await expect(page.getByRole('button', { name: '新习惯' })).toBeDisabled()
  await page.getByRole('button', { name: '重试', exact: true }).click()
  await expect(editButton(page, '背单词')).toBeVisible({ timeout: 15000 })
  await expect(page.locator('.hd-alert')).toHaveCount(0)
  await expect(row(page, '背单词')).toBeVisible()
})

test('过了零点：今天跟着变，连续天数立刻跟着变', async ({ page }) => {
  await page.clock.install({
    time: new Date('2026-12-28T23:59:00+08:00'),
  })
  await setupHabits(page, {
    habits: [
      {
        name: '背单词',
        dates: ['2026-12-27'],
      },
    ],
  })
  await gotoHabits(page, 1)
  await expect(row(page, '背单词')).toContainText('连续 1 天 · 最长 1 天')
  await page.clock.fastForward(120000)
  await expect(row(page, '背单词')).toContainText('最长 1 天')
  await expect(row(page, '背单词')).not.toContainText('连续')
})

test('断网：+、把手、继续、行都不能点，能看；恢复后能点', async ({
  page,
}) => {
  await setupHabits(page, {
    habits: [
      { name: '背单词' },
      { name: '阅读' },
      { name: '练字', status: 'paused' },
    ],
  })
  await gotoHabits(page, 3)
  await page.context().setOffline(true)
  await expect(page.locator('.hd-offline')).toContainText(
    '网络已断开，暂时不能修改',
  )
  await expect(page.getByRole('button', { name: '新习惯' })).toBeDisabled()
  await expect(handle(page, '背单词')).toBeDisabled()
  await expect(
    page.getByRole('button', { name: '继续 练字' }),
  ).toBeDisabled()
  await expect(editButton(page, '背单词')).toHaveCount(0)
  await row(page, '背单词').click()
  await expect(page.getByRole('dialog')).toHaveCount(0)

  await page.context().setOffline(false)
  await expect(page.locator('.hd-offline')).toHaveCount(0)
  await expect(page.getByRole('button', { name: '新习惯' })).toBeEnabled()
  await editButton(page, '背单词').click()
  const sheet = dialog(page, '改习惯')
  await waitSheetIn(sheet)
  await sheet.getByRole('button', { name: '取消', exact: true }).click()
  await expect(sheet).toHaveCount(0)
})

test('新习惯：20 个表情能打进去、第 21 个打不进并提示；重名含暂停的、空格；输入法回车不保存', async ({
  page,
}) => {
  const fixture = await setupHabits(page, {
    habits: [
      { name: '阅读' },
      { name: '练字', status: 'paused' },
    ],
  })
  await gotoHabits(page, 2)
  await page.getByRole('button', { name: '新习惯' }).click()
  const sheet = dialog(page, '新习惯')
  await waitSheetIn(sheet)
  const input = sheet.getByLabel('名字', { exact: true })

  const twenty = '😀'.repeat(20)
  await input.fill(twenty)
  await expect(input).toHaveValue(twenty)
  await expect(sheet.locator('.hd-field__error')).toHaveCount(0)
  await input.focus()
  await page.keyboard.insertText('😀')
  await expect(input).toHaveValue(twenty)
  await expect(sheet.locator('.hd-field__error')).toContainText(
    '名字最多 20 个字',
  )

  // 前面有空格粘 21 个字：先去掉前导空格再截，留下 20 个字。
  await input.fill(`   ${'字'.repeat(21)}`)
  await expect(input).toHaveValue('字'.repeat(20))
  await expect(sheet.locator('.hd-field__error')).toContainText(
    '名字最多 20 个字',
  )

  await input.fill(' 阅读 ')
  await expect(sheet.locator('.hd-field__error')).toContainText(
    duplicateHabitMessage('阅读'),
  )
  await input.fill('练字')
  await expect(sheet.locator('.hd-field__error')).toContainText(
    duplicateHabitMessage('练字'),
  )
  await input.fill('   ')
  await sheet.getByRole('button', { name: '保存', exact: true }).click()
  await expect(sheet.locator('.hd-field__error')).toContainText('写个名字吧')
  expect(fixture.calls.create).toHaveLength(0)

  // 输入法组字时按回车：不保存、不关弹窗、内容还在。
  await input.fill('半截')
  await input.focus()
  await input.evaluate((element) => {
    element.dispatchEvent(
      new CompositionEvent('compositionstart', { bubbles: true }),
    )
    element.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'Enter',
        bubbles: true,
        cancelable: true,
        isComposing: true,
      }),
    )
    element.dispatchEvent(
      new CompositionEvent('compositionend', {
        bubbles: true,
        data: (element as HTMLInputElement).value,
      }),
    )
  })
  await expect(sheet).toBeVisible()
  await expect(input).toHaveValue('半截')
  expect(fixture.calls.create).toHaveLength(0)

  await input.fill(' 新习惯 ')
  await sheet.getByRole('button', { name: '保存', exact: true }).click()
  await expect(sheet).toHaveCount(0)
  await expect(editButton(page, '新习惯')).toBeVisible()
  expect(fixture.calls.create).toHaveLength(1)
  expect(fixture.calls.create[0]?.name).toBe('新习惯')
  expect(fixture.calls.create[0]?.id).toMatch(
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
  )
  expect(fixture.habits().some((habit) => habit.name === '新习惯')).toBe(true)

  await page.reload()
  await expect(editButton(page, '新习惯')).toBeVisible({ timeout: 15000 })
})

test('改习惯：暂停开关和文案；改名改成自己原来的能过；重名包含暂停的；没存上保留内容再点保存', async ({
  page,
}) => {
  const fixture = await setupHabits(page, {
    habits: [
      { name: '背单词' },
      { name: '练字', status: 'paused' },
    ],
  })
  await gotoHabits(page, 2)

  await editButton(page, '背单词').click()
  const sheet = dialog(page, '改习惯')
  await waitSheetIn(sheet)
  const input = sheet.getByLabel('名字', { exact: true })
  const pauseSwitch = sheet.getByRole('switch', { name: '暂停' })
  await expect(pauseSwitch).toHaveAttribute('aria-checked', 'false')
  await expect(sheet).toContainText('先不打了，以前的记录都留着')
  await pauseSwitch.click()
  await expect(pauseSwitch).toHaveAttribute('aria-checked', 'true')
  await expect(sheet).toContainText('停的日子算没打，连续天数会断')

  await input.fill('练字')
  await expect(sheet.locator('.hd-field__error')).toContainText(
    duplicateHabitMessage('练字'),
  )
  await input.fill(' 背单词 ')
  await sheet.getByRole('button', { name: '保存', exact: true }).click()
  await expect(sheet).toHaveCount(0)
  // 只切了暂停，名字没变，不发改名；保存后进了「暂停的」。
  expect(fixture.calls.update).toHaveLength(1)
  expect(fixture.calls.update[0]?.input).toEqual({ status: 'paused' })
  expect(await activeTitles(page)).toEqual([])
  expect(await pausedTitles(page)).toEqual(['练字', '背单词'])

  // 继续以后排到进行中的最后。
  await page.getByRole('button', { name: '继续 背单词' }).click()
  await expect(editButton(page, '背单词')).toBeVisible()
  await expect
    .poll(async () => pausedTitles(page))
    .toEqual(['练字'])
  expect(await activeTitles(page)).toEqual(['背单词'])

  // 没存上保留内容并提示，再点保存成功。
  await editButton(page, '背单词').click()
  const editSheet = dialog(page, '改习惯')
  await waitSheetIn(editSheet)
  const editInput = editSheet.getByLabel('名字', { exact: true })
  await editInput.fill('看完的')
  fixture.failUpdateRemaining = 1
  await editSheet.getByRole('button', { name: '保存', exact: true }).click()
  await expect(editSheet.locator('.hd-alert')).toContainText(
    '没存上，写的都还在，再点一次「保存」',
  )
  await expect(editSheet).toBeVisible()
  await expect(editInput).toHaveValue('看完的')
  await editSheet.getByRole('button', { name: '保存', exact: true }).click()
  await expect(editSheet).toHaveCount(0)
  await expect(editButton(page, '看完的')).toBeVisible()
})

test('删除：不先问，底部「已删除 · 撤销」，5 秒内又删另一个撤销最后那个', async ({
  page,
}) => {
  await setupHabits(page, {
    habits: [{ name: '甲' }, { name: '乙' }, { name: '丙' }],
  })
  await gotoHabits(page, 3)

  await editButton(page, '甲').click()
  const sheet = dialog(page, '改习惯')
  await waitSheetIn(sheet)
  await sheet.getByRole('button', { name: '删除', exact: true }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(editButton(page, '甲')).toHaveCount(0)
  await expect(toast(page)).toContainText('已删除')
  await expect(toast(page)).toContainText('撤销')

  // 撤销回到原来的位置。
  await toast(page).getByRole('button', { name: '撤销' }).click()
  await expect(editButton(page, '甲')).toBeVisible()
  await expect(toast(page)).toHaveCount(0)
  expect(await activeTitles(page)).toEqual(['甲', '乙', '丙'])

  // 5 秒内再删两个：两个都删掉，撤销的是最后那个。
  await editButton(page, '甲').click()
  await waitSheetIn(dialog(page, '改习惯'))
  await dialog(page, '改习惯')
    .getByRole('button', { name: '删除', exact: true })
    .click()
  await expect(editButton(page, '甲')).toHaveCount(0)
  await editButton(page, '乙').click()
  await waitSheetIn(dialog(page, '改习惯'))
  await dialog(page, '改习惯')
    .getByRole('button', { name: '删除', exact: true })
    .click()
  await expect(editButton(page, '乙')).toHaveCount(0)
  expect(await activeTitles(page)).toEqual(['丙'])
  await toast(page).getByRole('button', { name: '撤销' }).click()
  await expect(editButton(page, '乙')).toBeVisible()
  expect(await activeTitles(page)).toEqual(['乙', '丙'])
  await expect(editButton(page, '甲')).toHaveCount(0)

  // 不点撤销，5 秒后提示自己消失。
  await editButton(page, '丙').click()
  await waitSheetIn(dialog(page, '改习惯'))
  await dialog(page, '改习惯')
    .getByRole('button', { name: '删除', exact: true })
    .click()
  await expect(toast(page)).toContainText('已删除 · 撤销')
  await expect(toast(page)).toHaveCount(0, { timeout: 6500 })
  await expect(editButton(page, '丙')).toHaveCount(0)
})

test('撤销时满了 10 个或有了同名：把服务器的话显示出来', async ({ page }) => {
  const full = await setupHabits(page, {
    habits: Array.from({ length: 10 }, (_, index) => ({
      name: `习惯 ${index + 1}`,
    })),
  })
  await gotoHabits(page, 10)
  await editButton(page, '习惯 1').click()
  await waitSheetIn(dialog(page, '改习惯'))
  await dialog(page, '改习惯')
    .getByRole('button', { name: '删除', exact: true })
    .click()
  await expect(page.getByText('9 个，最多 10 个')).toBeVisible()
  full.addHabit('另一台加满')
  await toast(page).getByRole('button', { name: '撤销' }).click()
  await expect(toast(page)).toContainText(habitLimitMessage())
  await expect(editButton(page, '习惯 1')).toHaveCount(0)

  const duplicate = await setupHabits(page, {
    habits: [{ name: '背单词' }, { name: '阅读' }],
  })
  await gotoHabits(page, 2)
  await editButton(page, '背单词').click()
  await waitSheetIn(dialog(page, '改习惯'))
  await dialog(page, '改习惯')
    .getByRole('button', { name: '删除', exact: true })
    .click()
  await expect(editButton(page, '背单词')).toHaveCount(0)
  duplicate.addHabit('背单词')
  await toast(page).getByRole('button', { name: '撤销' }).click()
  await expect(toast(page)).toContainText(duplicateHabitMessage('背单词'))
  await expect(editButton(page, '背单词')).toHaveCount(0)
})

test('排序：鼠标、键盘、真触摸都能挪；只有一条进行中时没有三条线；继续以后排到最后', async ({
  page,
  browserName,
}) => {
  await setupHabits(page, {
    habits: [
      { name: '甲' },
      { name: '乙' },
      { name: '丙' },
      { name: '暂停一', status: 'paused' },
    ],
  })
  await gotoHabits(page, 4)
  await expect(page.locator('button.hd-handle')).toHaveCount(3)

  // 键盘上下键。
  await handle(page, '甲').focus()
  await page.keyboard.press('ArrowDown')
  await expect.poll(async () => activeTitles(page)).toEqual(['乙', '甲', '丙'])
  await expect(page.locator('.sr-only[aria-live="polite"]')).toContainText(
    '甲，挪到第 2 个',
  )

  // 鼠标拖。
  await dragNameTo(page, 'webkit', '甲', '丙')
  await expect.poll(async () => activeTitles(page)).toEqual(['乙', '丙', '甲'])

  // 真触摸（安卓 CDP 触摸，苹果沿用现有测试的鼠标）。
  const pointer = await makePointer(page, browserName)
  const beforeHistory = await page.evaluate(() => ({
    length: window.history.length,
    url: window.location.href,
  }))
  try {
    const gripBox = await handle(page, '乙').boundingBox()
    const targetBox = await row(page, '甲').boundingBox()
    if (!gripBox || !targetBox) throw new Error('找不到拖动的位置')
    await page.evaluate(() => {
      const state = window as unknown as { __habitPops?: number }
      state.__habitPops = 0
      window.addEventListener('popstate', () => {
        state.__habitPops = (state.__habitPops ?? 0) + 1
      })
    })
    await pointer.drag(
      gripBox.x + gripBox.width / 2,
      gripBox.y + gripBox.height / 2,
      targetBox.y + targetBox.height + 8 - (gripBox.y + gripBox.height / 2),
    )
  } finally {
    await pointer.close()
  }
  await expect.poll(async () => activeTitles(page)).toEqual(['丙', '甲', '乙'])

  // 拖动时没有选中文字、没有打开弹窗、没有系统返回。
  const during = await page.evaluate(() => ({
    selection: window.getSelection()?.toString() ?? '',
    pops:
      (window as unknown as { __habitPops?: number }).__habitPops ?? 0,
    url: window.location.href,
  }))
  expect(during.selection).toBe('')
  expect(during.pops).toBe(0)
  expect(page.url()).toBe(during.url)
  expect(
    await page.evaluate(() => ({
      length: window.history.length,
      url: window.location.href,
    })),
  ).toEqual(beforeHistory)
  await expect(page.getByRole('dialog')).toHaveCount(0)

  // 只剩一个进行中的：没有三条线；继续以后排到最后。
  await setupHabits(page, {
    habits: [
      { name: '甲' },
      { name: '暂停一', status: 'paused' },
      { name: '暂停二', status: 'paused' },
    ],
  })
  await gotoHabits(page, 3)
  await expect(page.locator('button.hd-handle')).toHaveCount(0)
  await expect(page.getByText('点名字能改', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: '继续 暂停一' }).click()
  await expect
    .poll(async () => activeTitles(page))
    .toEqual(['甲', '暂停一'])
  await expect(page.locator('button.hd-handle')).toHaveCount(2)
  await page.getByRole('button', { name: '继续 暂停二' }).click()
  await expect
    .poll(async () => activeTitles(page))
    .toEqual(['甲', '暂停一', '暂停二'])
  expect(await pausedTitles(page)).toEqual([])
})

test('排序失败（409 别的设备加了一个）回服务器顺序并提示；连着挪两次最后顺序对；刷新不跳', async ({
  page,
}) => {
  const fixture = await setupHabits(page, {
    habits: [{ name: '甲' }, { name: '乙' }, { name: '丙' }],
  })
  await gotoHabits(page, 3)
  fixture.rejectReorderOnce = true
  fixture.addHabit('丁')
  await handle(page, '甲').focus()
  await page.keyboard.press('ArrowDown')
  await expect(toast(page)).toContainText('没存上，已经改回来了')
  await expect.poll(async () => activeTitles(page)).toEqual([
    '甲',
    '乙',
    '丙',
    '丁',
  ])
  expect(fixture.calls.reorder).toEqual([
    [
      fixture.habits()[1]?.id,
      fixture.habits()[0]?.id,
      fixture.habits()[2]?.id,
    ],
  ])

  // 连着挪两次：第一次还没回来时再挪一次，最后服务器和界面都是最后的顺序。
  const gate = deferred()
  fixture.reorderGates.push(gate.promise)
  await handle(page, '甲').focus()
  await page.keyboard.press('ArrowDown')
  await expect.poll(async () => activeTitles(page)).toEqual([
    '乙',
    '甲',
    '丙',
    '丁',
  ])
  await handle(page, '甲').focus()
  await page.keyboard.press('ArrowDown')
  await expect.poll(async () => activeTitles(page)).toEqual([
    '乙',
    '丙',
    '甲',
    '丁',
  ])
  // 排序还在路上时刷新列表：服务器还是旧顺序，界面不能跳。
  await page.evaluate(() => {
    window.dispatchEvent(new Event('online'))
  })
  await expect.poll(() => fixture.calls.list).toBeGreaterThanOrEqual(2)
  expect(await activeTitles(page)).toEqual(['乙', '丙', '甲', '丁'])
  gate.release()
  await expect
    .poll(async () => fixture.calls.reorder.length)
    .toBe(3)
  await expect
    .poll(() => fixture.habits().map((habit) => habit.name))
    .toEqual(['乙', '丙', '甲', '丁'])
  expect(await activeTitles(page)).toEqual(['乙', '丙', '甲', '丁'])
})

test('拖动时列表刷新一次不跳不错位，拖动中不选中文字、不返回、不点开弹窗', async ({
  page,
  browserName,
}) => {
  const fixture = await setupHabits(page, {
    habits: [{ name: '甲' }, { name: '乙' }, { name: '丙' }],
  })
  await gotoHabits(page, 3)
  const pointer = await makePointer(page, browserName)
  try {
    const gripBox = await handle(page, '甲').boundingBox()
    const targetBox = await row(page, '丙').boundingBox()
    if (!gripBox || !targetBox) throw new Error('找不到拖动的位置')
    const x = gripBox.x + gripBox.width / 2
    const y = gripBox.y + gripBox.height / 2
    const listBefore = fixture.calls.list
    const historyBefore = await page.evaluate(() => window.history.length)
    await pointer.drag(
      x,
      y,
      targetBox.y + targetBox.height + 8 - y,
      async () => {
        await page.evaluate(() => {
          window.dispatchEvent(new Event('online'))
        })
        await expect.poll(() => fixture.calls.list).toBeGreaterThan(listBefore)
        expect(await activeTitles(page)).toEqual(['甲', '乙', '丙'])
        const state = await page.evaluate(() => ({
          lifted: document.querySelectorAll('[data-lifted]').length,
          sorting: document.querySelectorAll('[data-sorting]').length,
          selection: window.getSelection()?.toString() ?? '',
          dialogs: document.querySelectorAll('[role="dialog"]').length,
          history: window.history.length,
        }))
        expect(state.lifted).toBe(1)
        expect(state.sorting).toBe(1)
        expect(state.selection).toBe('')
        expect(state.dialogs).toBe(0)
        expect(state.history).toBe(historyBefore)
      },
    )
  } finally {
    await pointer.close()
  }
  await expect.poll(async () => activeTitles(page)).toEqual(['乙', '丙', '甲'])
  const metrics = await page.evaluate(() => ({
    selection: window.getSelection()?.toString() ?? '',
    dialogs: document.querySelectorAll('[role="dialog"]').length,
  }))
  expect(metrics.selection).toBe('')
  expect(metrics.dialogs).toBe(0)
})

test('断网重发新建不会多出一个：同一个 id、没存上再点、改了名字再点都对', async ({
  page,
}) => {
  const fixture = await setupHabits(page, { habits: [] })
  await gotoHabits(page, 0)
  await page.getByRole('button', { name: '添加第一个习惯' }).click()
  const sheet = dialog(page, '新习惯')
  await waitSheetIn(sheet)
  const input = sheet.getByLabel('名字', { exact: true })
  await input.fill('第一次')
  fixture.dropCreateResponseOnce = true
  await sheet.getByRole('button', { name: '保存', exact: true }).click()
  await expect(sheet.locator('.hd-alert')).toContainText(
    '没存上，写的都还在，再点一次「保存」',
  )
  await expect(sheet).toBeVisible()
  await expect(input).toHaveValue('第一次')
  const firstId = fixture.calls.create[0]?.id
  expect(firstId).toMatch(
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
  )
  await sheet.getByRole('button', { name: '保存', exact: true }).click()
  await expect(sheet).toHaveCount(0)
  await expect(editButton(page, '第一次')).toBeVisible()
  expect(fixture.calls.create.map((item) => item.id)).toEqual([
    firstId,
    firstId,
  ])
  expect(fixture.habits().filter((habit) => habit.name === '第一次')).toHaveLength(1)

  // 回应丢了以后改了名字再点：还是同一个 id，最后名字也对，不多出一个。
  await page.getByRole('button', { name: '新习惯' }).click()
  const secondSheet = dialog(page, '新习惯')
  await waitSheetIn(secondSheet)
  const secondInput = secondSheet.getByLabel('名字', { exact: true })
  await secondInput.fill('旧名字')
  fixture.dropCreateResponseOnce = true
  await secondSheet.getByRole('button', { name: '保存', exact: true }).click()
  await expect(secondSheet.locator('.hd-alert')).toContainText(
    '没存上，写的都还在，再点一次「保存」',
  )
  const secondId = fixture.calls.create[2]?.id
  expect(secondId).toMatch(
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
  )
  await secondInput.fill('新名字')
  await secondSheet.getByRole('button', { name: '保存', exact: true }).click()
  await expect(secondSheet).toHaveCount(0)
  await expect(editButton(page, '新名字')).toBeVisible()
  expect(fixture.calls.create.map((item) => item.id)).toEqual([
    firstId,
    firstId,
    secondId,
    secondId,
  ])
  expect(fixture.habits().filter((habit) => habit.name === '新名字')).toHaveLength(1)
  expect(fixture.habits().filter((habit) => habit.name === '旧名字')).toHaveLength(0)
})

test('中文输入法打到一半按回车不保存；键盘弹出时保存按钮看得到', async ({
  page,
}) => {
  const fixture = await setupHabits(page, { habits: [] })
  await gotoHabits(page, 0)
  await page.getByRole('button', { name: '添加第一个习惯' }).click()
  const sheet = dialog(page, '新习惯')
  await waitSheetIn(sheet)
  const input = sheet.getByLabel('名字', { exact: true })
  await input.fill('ni')
  await input.focus()
  await input.evaluate((element) => {
    const target = element as HTMLInputElement
    target.dispatchEvent(
      new CompositionEvent('compositionstart', { bubbles: true }),
    )
    const enter = new KeyboardEvent('keydown', {
      key: 'Enter',
      bubbles: true,
      cancelable: true,
    })
    Object.defineProperty(enter, 'isComposing', { value: true })
    Object.defineProperty(enter, 'keyCode', { value: 229 })
    target.dispatchEvent(enter)
    target.dispatchEvent(
      new CompositionEvent('compositionend', {
        bubbles: true,
        data: '你',
      }),
    )
  })
  await expect(sheet).toBeVisible()
  await expect(input).toHaveValue('ni')
  expect(fixture.calls.create).toHaveLength(0)
  await input.press('Enter')
  await expect(sheet).toBeVisible()
  expect(fixture.calls.create).toHaveLength(0)

  await page.setViewportSize({ width: 320, height: 340 })
  await page.evaluate(() => {
    document.documentElement.style.fontSize = '125%'
  })
  await input.fill('键盘')
  await input.focus()
  const save = sheet.getByRole('button', { name: '保存', exact: true })
  await save.scrollIntoViewIfNeeded()
  const box = await save.boundingBox()
  expect(box).not.toBeNull()
  expect(box!.y).toBeGreaterThanOrEqual(-1)
  expect(box!.y + box!.height).toBeLessThanOrEqual(341)
  expect(box!.x).toBeGreaterThanOrEqual(-1)
  expect(box!.x + box!.width).toBeLessThanOrEqual(321)
  await save.click()
  await expect(sheet).toHaveCount(0)
})

test('系统返回键：弹窗开着先关弹窗，改了没存先问，再按才离开', async ({
  page,
}) => {
  await setupHabits(page, { habits: [{ name: '背单词' }] })
  await page.goto('/')
  await expect(heading(page, '今天')).toBeVisible({ timeout: 15000 })
  await gotoHabits(page, 1)

  await page.getByRole('button', { name: '新习惯' }).click()
  const first = dialog(page, '新习惯')
  await waitSheetIn(first)
  await page.goBack()
  await expect(first).toHaveCount(0)
  await expect(page).toHaveURL(/\/study\/habits$/)

  await page.getByRole('button', { name: '新习惯' }).click()
  const second = dialog(page, '新习惯')
  await waitSheetIn(second)
  const input = second.getByLabel('名字', { exact: true })
  await input.fill('改一半')
  const leave = dialog(page, '写的不要了？')
  await page.goBack()
  await expect(leave).toBeVisible()
  await expect(second).toBeVisible()
  await expect(input).toHaveValue('改一半')
  await expect(page).toHaveURL(/\/study\/habits$/)

  await page.goBack()
  await expect(leave).toHaveCount(0)
  await expect(second).toBeVisible()
  await expect(page).toHaveURL(/\/study\/habits$/)

  await page.goBack()
  await expect(leave).toBeVisible()
  await leave.getByRole('button', { name: '不要了', exact: true }).click()
  await expect(second).toHaveCount(0)
  await expect(leave).toHaveCount(0)
  await expect(page).toHaveURL(/\/study\/habits$/)

  // 改习惯没存就关也先问「改的不要了？」。
  await editButton(page, '背单词').click()
  const edit = dialog(page, '改习惯')
  await waitSheetIn(edit)
  await edit.getByLabel('名字', { exact: true }).fill('看书')
  await page.goBack()
  await expect(dialog(page, '改的不要了？')).toBeVisible()
  await dialog(page, '改的不要了？')
    .getByRole('button', { name: '接着写', exact: true })
    .click()
  await expect(edit).toBeVisible()
  await page.goBack()
  await dialog(page, '改的不要了？')
    .getByRole('button', { name: '不要了', exact: true })
    .click()
  await expect(edit).toHaveCount(0)
  await expect(page).toHaveURL(/\/study\/habits$/)

  await page.goBack()
  await expect(page).toHaveURL('/')
})

test('换人登录、退出以后不留上一个人的习惯；日志和别人的页面不出现习惯名字', async ({
  page,
}) => {
  const logs: string[] = []
  page.on('console', (message) => {
    logs.push(message.text())
  })
  const secretName = '私密习惯甲'
  const fixture = await setupHabits(page, {
    user: ALICE,
    habits: [{ name: secretName }],
    otherHabits: [{ name: '另一个人的习惯' }],
  })
  await gotoHabits(page, 1)
  await expect(editButton(page, secretName)).toBeVisible()

  await editButton(page, secretName).click()
  const sheet = dialog(page, '改习惯')
  await waitSheetIn(sheet)
  await sheet.getByLabel('名字', { exact: true }).fill('私密习惯乙')
  await sheet.getByRole('button', { name: '保存', exact: true }).click()
  await expect(sheet).toHaveCount(0)
  await expect(editButton(page, '私密习惯乙')).toBeVisible()

  await page.goto('/me')
  await expect(heading(page, '我的')).toBeVisible({ timeout: 15000 })
  await page.getByRole('link', { name: '账号和数据' }).click()
  await page.getByRole('link', { name: '账号与安全' }).click()
  await expect(heading(page, '账号与安全')).toBeVisible({ timeout: 15000 })
  await page.getByRole('button', { name: '退出登录' }).click()
  await expect(page).toHaveURL(/\/login$/)

  fixture.user = BOB
  await page.getByLabel('用户名').fill('bob')
  await page.getByLabel('密码', { exact: true }).fill('password-123')
  await page.getByRole('button', { name: '登录', exact: true }).click()
  await expect(heading(page, '今天')).toBeVisible({ timeout: 15000 })
  await gotoHabits(page, 1)
  await expect(editButton(page, '私密习惯乙')).toHaveCount(0)
  await expect(editButton(page, '另一个人的习惯')).toBeVisible()
  expect(await page.locator('body').innerText()).not.toContain('私密习惯乙')
  expect(logs.join('\n')).not.toContain('私密习惯甲')
  expect(logs.join('\n')).not.toContain('私密习惯乙')
  expect(logs.join('\n')).not.toContain('另一个人的习惯')
})

test('同一个人退出再登录（页面不刷新）：旧列表、旧的已删除撤销、没发完的都没了，重新拿列表', async ({
  page,
}) => {
  const fixture = await setupHabits(page, {
    habits: [{ name: '旧习惯' }, { name: '要删的' }],
  })
  await gotoHabits(page, 2)
  await editButton(page, '要删的').click()
  const sheet = dialog(page, '改习惯')
  await waitSheetIn(sheet)
  await sheet.getByRole('button', { name: '删除', exact: true }).click()
  await expect(toast(page)).toContainText('已删除')
  await expect.poll(() => fixture.calls.remove.length).toBe(1)

  // 从别的页面退出，页面没有整个刷新。
  await page.getByRole('button', { name: '返回学习' }).click()
  await page.getByRole('navigation', { name: '主导航' })
    .getByRole('link', { name: '我的', exact: true })
    .click()
  await expect(heading(page, '我的')).toBeVisible({ timeout: 15000 })
  await page.getByRole('link', { name: '账号和数据' }).click()
  await page.getByRole('link', { name: '账号与安全' }).click()
  await expect(heading(page, '账号与安全')).toBeVisible({ timeout: 15000 })
  await page.getByRole('button', { name: '退出登录' }).click()
  await expect(page).toHaveURL(/\/login$/)

  // 退出以后服务器上变了；同一个人再登录，一定要重新拿一次。
  fixture.setHabits([
    {
      id: '00000000-0000-4000-8000-0000000000aa',
      name: '新来的',
      status: 'active',
      dates: [],
      recent: [],
    },
  ])
  const listBefore = fixture.calls.list
  const gate = deferred()
  fixture.listGate = gate.promise
  await page.getByLabel('用户名').fill('alice')
  await page.getByLabel('密码', { exact: true }).fill('password-123')
  await page.getByRole('button', { name: '登录', exact: true }).click()
  await expect(heading(page, '今天')).toBeVisible({ timeout: 15000 })
  await expect.poll(() => fixture.calls.list).toBeGreaterThan(listBefore)
  await expect(page.locator('body')).not.toContainText('旧习惯')
  await expect(page.locator('body')).not.toContainText('要删的')
  await expect(toast(page)).toHaveCount(0)
  gate.release()
  fixture.listGate = null
  await expect(page.getByText('新来的', { exact: true }).first()).toBeVisible()
  await expect(page.locator('body')).not.toContainText('旧习惯')
  await expect(toast(page)).toHaveCount(0)
})

test('删了还没回来时刷新，列表不能把它放回来；删成功了也不消失', async ({
  page,
}) => {
  const fixture = await setupHabits(page, {
    habits: [{ name: '甲' }, { name: '乙' }],
  })
  await gotoHabits(page, 2)
  const gate = deferred()
  fixture.removeGates.push(gate.promise)
  await editButton(page, '甲').click()
  const sheet = dialog(page, '改习惯')
  await waitSheetIn(sheet)
  await sheet.getByRole('button', { name: '删除', exact: true }).click()
  await expect.poll(() => fixture.calls.remove.length).toBe(1)
  await expect(editButton(page, '甲')).toHaveCount(0)

  // 删除请求还在路上，这时刷新拿到的还是带「甲」的旧列表。
  const firstList = fixture.calls.list
  await page.evaluate(() => {
    window.dispatchEvent(new Event('online'))
  })
  await expect.poll(() => fixture.calls.list).toBeGreaterThan(firstList)
  await expect(editButton(page, '甲')).toHaveCount(0)
  await expect(editButton(page, '乙')).toBeVisible()

  gate.release()
  await expect
    .poll(() => fixture.habits().some((habit) => habit.name === '甲'))
    .toBe(false)
  await expect(editButton(page, '甲')).toHaveCount(0)

  // 删除成功以后再刷新，也不能把「甲」放回来。
  const afterDelete = fixture.calls.list
  await page.evaluate(() => {
    window.dispatchEvent(new Event('online'))
  })
  await expect.poll(() => fixture.calls.list).toBeGreaterThan(afterDelete)
  await expect(editButton(page, '甲')).toHaveCount(0)
  await expect(editButton(page, '乙')).toBeVisible()
})

test('习惯管理页代码单独下载：首页不加载，下载失败显示现成的提示和重试', async ({
  page,
}) => {
  await setupHabits(page, {
    habits: [{ name: '背单词' }],
  })
  const requested: string[] = []
  page.on('request', (request) => requested.push(request.url()))
  await page.goto('/')
  await expect(page.getByRole('heading', { name: '今天', level: 1 })).toBeVisible()
  await expect(page.getByText('背单词', { exact: true }).first()).toBeVisible()
  expect(
    requested.some((url) => url.includes('/src/modules/habits/HabitsPage')),
  ).toBe(false)

  await page
    .getByRole('navigation', { name: '主导航' })
    .getByRole('link', { name: '学习', exact: true })
    .click()
  await expect(page.getByRole('heading', { name: '学习', level: 1 })).toBeVisible()
  expect(
    requested.some((url) => url.includes('/src/modules/habits/HabitsPage')),
  ).toBe(false)

  // 下载不到这一页的代码：用现成的加载失败提示，点重试能打开。
  let fail = true
  await page.route('**/src/modules/habits/HabitsPage*', async (route) => {
    if (fail) {
      fail = false
      await route.abort('failed')
      return
    }
    await route.continue()
  })
  await page.getByRole('button', { name: '管理习惯' }).click()
  await expect(page.getByText('加载失败，请稍后重试', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: '重试' }).click()
  await expect(heading(page, '习惯')).toBeVisible({ timeout: 15000 })
})

test('拖动时最前面多了别人加的一个：松手按编号算，发出去的顺序不错位', async ({
  page,
  browserName,
}) => {
  const fixture = await setupHabits(page, {
    habits: [{ name: '甲' }, { name: '乙' }, { name: '丙' }],
  })
  await gotoHabits(page, 3)
  const pointer = await makePointer(page, browserName)
  try {
    const gripBox = await handle(page, '甲').boundingBox()
    const targetBox = await row(page, '丙').boundingBox()
    if (!gripBox || !targetBox) throw new Error('找不到拖动的位置')
    const x = gripBox.x + gripBox.width / 2
    const y = gripBox.y + gripBox.height / 2
    const listBefore = fixture.calls.list
    await pointer.drag(
      x,
      y,
      targetBox.y + targetBox.height + 8 - y,
      async () => {
        fixture.setHabits([
          {
            id: '00000000-0000-4000-8000-000000000099',
            name: '丁',
            status: 'active',
            dates: [],
            recent: [],
          },
          ...fixture.habits(),
        ])
        await page.evaluate(() => {
          window.dispatchEvent(new Event('online'))
        })
        await expect.poll(() => fixture.calls.list).toBeGreaterThan(listBefore)
        await expect
          .poll(async () => activeTitles(page))
          .toContain('丁')
      },
    )
  } finally {
    await pointer.close()
  }
  await expect.poll(async () => activeTitles(page)).toEqual([
    '丁',
    '乙',
    '丙',
    '甲',
  ])
  await expect
    .poll(() => fixture.habits().map((habit) => habit.name))
    .toEqual(['丁', '乙', '丙', '甲'])
})

test('320 宽、125% 字号、夜间、20 个长字不出格；无障碍检查', async ({
  page,
}) => {
  const longName = '一二三四五六七八九十一二三四五六七八九十'
  await setupHabits(page, {
    theme: { v: 1, marker: 'yellow', base: 'dark' },
    habits: [
      { name: longName },
      { name: '阅读' },
      { name: '练字', status: 'paused' },
    ],
  })
  await page.setViewportSize({ width: 320, height: 780 })
  await page.evaluate(() => {
    document.documentElement.style.fontSize = '125%'
  })
  await gotoHabits(page, 3)
  await expect(page.locator('html')).toHaveAttribute('data-paper', 'dark')
  await expectNoHorizontalOverflow(page)
  await expect(heading(page, '习惯')).toBeVisible()
  const title = row(page, longName).locator('.hd-row__title')
  await expect(title).toBeVisible()
  const overflow = await title.evaluate((element) => ({
    scrollWidth: element.scrollWidth,
    clientWidth: element.clientWidth,
  }))
  expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.clientWidth + 1)

  const newButton = page.getByRole('button', { name: '新习惯' })
  const newBox = await newButton.boundingBox()
  expect(newBox).not.toBeNull()
  expect(newBox!.width).toBeGreaterThanOrEqual(44)
  expect(newBox!.height).toBeGreaterThanOrEqual(44)
  const grip = handle(page, longName)
  await expect(grip).toHaveAccessibleName(`挪动 ${longName}，按上下键`)
  const gripBox = await grip.boundingBox()
  expect(gripBox).not.toBeNull()
  expect(gripBox!.width).toBeGreaterThanOrEqual(44)
  expect(gripBox!.height).toBeGreaterThanOrEqual(44)
  await expect(editButton(page, longName)).toHaveAccessibleName(
    `${longName}，点开修改`,
  )
  const resume = page.getByRole('button', { name: '继续 练字' })
  await expect(resume).toBeVisible()
  const resumeBox = await resume.boundingBox()
  expect(resumeBox).not.toBeNull()
  expect(resumeBox!.height).toBeGreaterThanOrEqual(44)

  await grip.focus()
  await page.keyboard.press('ArrowDown')
  await expect(page.locator('.sr-only[aria-live="polite"]')).toContainText(
    `${longName}，挪到第 2 个`,
  )
  await editButton(page, longName).click()
  const sheet = dialog(page, '改习惯')
  await waitSheetIn(sheet)
  await expect(sheet).toHaveAttribute('role', 'dialog')
  await expect(sheet).toHaveAccessibleName('改习惯')
  const input = sheet.getByLabel('名字', { exact: true })
  await expect(input).toHaveValue(longName)
  const pause = sheet.getByRole('switch', { name: '暂停' })
  await expect(pause).toHaveAttribute('aria-checked', 'false')
  await expect(sheet.getByRole('button', { name: '删除', exact: true })).toBeVisible()
  await expect(sheet.getByRole('button', { name: '取消', exact: true })).toBeVisible()
  const saveBox = await sheet
    .getByRole('button', { name: '保存', exact: true })
    .boundingBox()
  expect(saveBox).not.toBeNull()
  expect(saveBox!.height).toBeGreaterThanOrEqual(44)
  await expectNoHorizontalOverflow(page)
  await input.fill('')
  await sheet.getByRole('button', { name: '保存', exact: true }).click()
  await expect(input).toHaveAttribute('aria-invalid', 'true')
  const errorId = await input.getAttribute('aria-describedby')
  expect(errorId).toBeTruthy()
  await expect(sheet.locator(`#${errorId}`)).toContainText('写个名字吧')
  await expect(input).toBeFocused()
  await sheet.getByRole('button', { name: '取消', exact: true }).click()
  await expect(dialog(page, '改的不要了？')).toBeVisible()
  await dialog(page, '改的不要了？')
    .getByRole('button', { name: '不要了', exact: true })
    .click()
  await expect(sheet).toHaveCount(0)
})
