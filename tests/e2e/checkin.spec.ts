/// <reference lib="dom" />
// 学习页和今天页的打卡端到端测试：假的登录、假的习惯接口，不占账号池。
import { expect, test } from '@playwright/test'
import type { Locator, Page, Route } from '@playwright/test'
import { addDays } from '../../shared/logic/dateTime.ts'
import { DEFAULT_MAKEUP } from '../../shared/schemas/index.ts'
import type { Theme } from '../../shared/schemas/index.ts'
import { createFakePrefs, mockCalendarApi, mockPrefsApi } from './helpers.ts'
import type { FakeCalendarEvent } from './helpers.ts'

type HabitStatus = 'active' | 'paused'

interface FakeRecent {
  date: string
  createdAt: string
}

interface FakeHabit {
  id: string
  name: string
  status: HabitStatus
  dates: string[]
  recent: FakeRecent[]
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
  converter?: never
  name: string
  status?: HabitStatus
  dates?: string[]
  recent?: FakeRecent[]
}

interface SetupOptions {
  habits?: HabitSeed[]
  otherHabits?: HabitSeed[]
  makeupOn?: boolean
  theme?: Theme
  time?: Date
  events?: ReadonlyArray<Omit<FakeCalendarEvent, 'id'>>
}

interface HabitsFixture {
  user: FakeUser
  calls: {
    list: number
    checkin: Array<{
      id: string
      date: string
      done: boolean
      today: string
    }>
    remove: string[]
    restore: string[]
  }
  listGate: Promise<void> | null
  failListRemaining: number
  checkinGate: Promise<void> | null
  failCheckinRemaining: number
  habits(): FakeHabit[]
  setHabits(next: FakeHabit[]): void
  addHabit(name: string, dates?: string[]): FakeHabit
}

const ALICE: FakeUser = { username: 'alice', nickname: '小满', role: 'user' }
const BOB: FakeUser = { username: 'bob', nickname: '小满二号', role: 'user' }
const FIXED = new Date('2026-12-28T09:00:00+08:00')
const TODAY = '2026-12-28'
const YDAY = '2026-12-27'

function clone<T>(value: T): T {
  return structuredClone(value)
}

function recentFor(date: string, createdAt?: string): FakeRecent {
  return { date, createdAt: createdAt ?? `${date}T10:00:00+08:00` }
}

function seedHabit(seed: HabitSeed, index: number): FakeHabit {
  const dates = [...(seed.dates ?? [])]
  return {
    id: `00000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`,
    name: seed.name,
    status: seed.status ?? 'active',
    dates,
    recent: seed.recent
      ? clone(seed.recent)
      : dates.map((date) => recentFor(date)),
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

function deferred(): { promise: Promise<void>; release: () => void } {
  let release = (): void => undefined
  const promise = new Promise<void>((resolve) => {
    release = resolve
  })
  return { promise, release }
}

async function setupHabits(
  page: Page,
  options: SetupOptions = {},
): Promise<HabitsFixture> {
  const time = options.time ?? FIXED
  await page.clock.install({ time })
  await page.clock.pauseAt(time)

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
  if (options.events) {
    await mockCalendarApi(page, {
      events: options.events.map((event, index) => ({
        ...event,
        id: `event-${index + 1}`,
      })),
    })
  }

  const user = ALICE
  const habitsByUser = new Map<string, FakeHabit[]>()
  const deletedByUser = new Map<
    string,
    Array<{ habit: FakeHabit; index: number }>
  >()
  habitsByUser.set(
    user.username,
    normalize((options.habits ?? []).map(seedHabit)),
  )
  habitsByUser.set(
    BOB.username,
    normalize((options.otherHabits ?? []).map(seedHabit)),
  )

  const fixture: HabitsFixture = {
    user,
    calls: { list: 0, checkin: [], remove: [], restore: [] },
    listGate: null,
    failListRemaining: 0,
    checkinGate: null,
    failCheckinRemaining: 0,
    habits() {
      return habitsByUser.get(fixture.user.username) ?? []
    },
    setHabits(next) {
      habitsByUser.set(fixture.user.username, normalize(next))
    },
    addHabit(name, dates = []) {
      const list = habitsByUser.get(fixture.user.username) ?? []
      const created: FakeHabit = {
        id: crypto.randomUUID(),
        name,
        status: 'active',
        dates: [...dates],
        recent: dates.map((date) => recentFor(date)),
      }
      habitsByUser.set(fixture.user.username, normalize([...list, created]))
      return created
    },
  }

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
    const list = (): FakeHabit[] => habitsByUser.get(username) ?? []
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
          cards: { left: 0, lastClaimDate: null } satisfies FakeCards,
        }),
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
      const today = typeof input.today === 'string' ? input.today : TODAY
      fixture.calls.checkin.push({ id, date, done, today })
      if (fixture.checkinGate) await fixture.checkinGate
      if (fixture.failCheckinRemaining > 0) {
        fixture.failCheckinRemaining -= 1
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
      if (target.status !== 'active') {
        await route.fulfill({
          status: 400,
          contentType: 'application/json',
          body: errorBody('INVALID_INPUT', '这个习惯暂停了'),
        })
        return
      }
      if (date !== today && date !== addDays(today, -1)) {
        await route.fulfill({
          status: 400,
          contentType: 'application/json',
          body: errorBody('INVALID_INPUT', '只能补打前一天'),
        })
        return
      }
      if (done) {
        if (!target.dates.includes(date)) {
          target.dates = [...target.dates, date].sort()
          target.recent = [
            ...target.recent.filter((entry) => entry.date !== date),
            recentFor(date, `${today}T12:00:00+08:00`),
          ].sort(
            (left, right) =>
              left.date.localeCompare(right.date) ||
              left.createdAt.localeCompare(right.createdAt),
          )
        }
      } else if (target.dates.includes(date)) {
        target.dates = target.dates.filter((item) => item !== date)
        target.recent = target.recent.filter((entry) => entry.date !== date)
      }
      saveList(current)
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          date,
          done,
          cards: { left: 0, lastClaimDate: null } satisfies FakeCards,
        }),
      })
      return
    }

    const removeMatch = /^\/api\/habits\/([^/]+)$/.exec(pathname)
    if (removeMatch && method === 'DELETE') {
      const id = decodeURIComponent(removeMatch[1] ?? '')
      fixture.calls.remove.push(id)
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
        saveList(current)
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
      deletedByUser.set(username, deleted)
      const current = list()
      if (entry) {
        current.splice(Math.min(entry.index, current.length), 0, entry.habit)
        saveList(current)
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          habit: clone(entry?.habit ?? seedHabit({ name: '' }, 0)),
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

async function waitCheckinPut(
  page: Page,
  action: () => Promise<void>,
  ok = true,
): Promise<Record<string, unknown>> {
  const responsePromise = page.waitForResponse((response) => {
    const url = new URL(response.url())
    return (
      response.request().method() === 'PUT' &&
      /^\/api\/habits\/[^/]+\/checkins\/[^/]+$/.test(url.pathname) &&
      (ok ? response.status() < 300 : response.status() >= 400)
    )
  })
  await action()
  const response = await responsePromise
  return response.request().postDataJSON() as Record<string, unknown>
}

/** 等一次取习惯的回应真正回来，不把「请求刚开始」当成已经拿完。 */
async function waitHabitsList(
  page: Page,
  action: () => Promise<void>,
): Promise<void> {
  const responsePromise = page.waitForResponse((response) => {
    const url = new URL(response.url())
    return (
      response.request().method() === 'GET' &&
      url.pathname === '/api/habits'
    )
  })
  await action()
  expect((await responsePromise).status()).toBe(200)
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function studyTodayCard(page: Page): Locator {
  return page.locator('section[aria-label="打卡"] .hd-settle')
}

function studyYesterdayCard(page: Page): Locator {
  return page.locator('main > .hd-card--list')
}

function todayHabitsSection(page: Page): Locator {
  return page.locator('section[aria-label="打卡"]')
}

function todayHabitsCard(page: Page): Locator {
  return todayHabitsSection(page).locator('.hd-settle')
}

function rowIn(page: Page, scope: Locator, name: string): Locator {
  return scope
    .locator(
      '.hd-row:not([data-leaving]):not([data-fold]):not([aria-expanded])',
    )
    .filter({
      has: page.locator('.hd-row__title', {
      hasText: new RegExp(`^${escapeRegExp(name)}$`),
    }),
  })
}

function checkboxIn(
  page: Page,
  scope: Locator,
  name: string,
): Locator {
  return rowIn(page, scope, name).getByRole('checkbox')
}

function foldButton(scope: Locator, count: number): Locator {
  return scope.getByRole('button', { name: `打完的 ${count} 个`, exact: true })
}

function toast(page: Page): Locator {
  return page.locator('.hd-toast')
}

function nav(page: Page) {
  return page.getByRole('navigation', { name: '主导航' })
}

async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const metrics = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
    bodyScrollWidth: document.body.scrollWidth,
  }))
  expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.clientWidth)
  expect(metrics.bodyScrollWidth).toBeLessThanOrEqual(metrics.clientWidth)
}

async function stubVibrate(page: Page): Promise<void> {
  await page.evaluate(() => {
    const store = window as unknown as { __vibrations?: number[] }
    store.__vibrations = []
    Object.defineProperty(navigator, 'vibrate', {
      configurable: true,
      value: (ms: number) => {
        store.__vibrations?.push(ms)
        return true
      },
    })
  })
}

async function vibrations(page: Page): Promise<number[]> {
  return page.evaluate(
    () => (window as unknown as { __vibrations?: number[] }).__vibrations ?? [],
  )
}

async function flameAnimation(page: Page, scope: Locator, name: string): Promise<string> {
  return rowIn(page, scope, name)
    .locator('.hd-streak > svg')
    .evaluate((element) => getComputedStyle(element).animationName)
}

test('1. 学习页：标题日期、火苗、最长、整行可点、震动、读屏和 2/5', async ({
  page,
}) => {
  const fixture = await setupHabits(page, {
    habits: [
      { name: '背单词', dates: ['2026-12-26', '2026-12-27', '2026-12-28'] },
      { name: '阅读', dates: ['2026-12-27'] },
      { name: '练字', dates: [] },
      { name: '跑步', status: 'paused', dates: ['2026-12-27'] },
    ],
  })
  await page.goto('/study')
  await expect(page.getByRole('heading', { name: '学习', level: 1 })).toBeVisible()
  await expect(page.locator('.hd-topbar__titles .hd-text-sub')).toHaveText(
    '12月28日 周一',
  )
  await expect(
    page.getByRole('heading', { name: /打卡\s+1\/3/ }),
  ).toBeVisible()
  const card = studyTodayCard(page)
  await expect(card.locator('.hd-row__title')).toHaveText([
    '阅读',
    '练字',
  ])
  await foldButton(card, 1).click()
  await expect(card.locator('.hd-row__title')).toHaveText([
    '阅读',
    '练字',
    '背单词',
  ])
  await expect(rowIn(page, card, '跑步')).toHaveCount(0)

  // 打开页面时已经点亮的火苗不跳；还没打的火苗是空心的。
  const doneRow = rowIn(page, card, '背单词')
  await expect(doneRow.locator('.hd-row__sub')).toHaveText('最长 3 天')
  await expect(doneRow.locator('.hd-streak')).toContainText('3 天')
  await expect(doneRow.locator('.hd-streak')).toHaveAttribute('data-lit', '')
  await expect(doneRow.locator('.hd-streak')).toHaveAttribute('data-still', '')
  expect(await flameAnimation(page, card, '背单词')).toBe('none')

  const reading = rowIn(page, card, '阅读')
  await expect(reading.locator('.hd-row__sub')).toHaveText('最长 1 天')
  await expect(reading.locator('.hd-streak')).toContainText('1 天')
  await expect(reading.locator('.hd-streak')).not.toHaveAttribute('data-lit')
  const writing = rowIn(page, card, '练字')
  await expect(writing.locator('.hd-row__sub')).toHaveText('还没开始')
  await expect(writing.locator('.hd-streak')).toHaveCount(0)

  // 整行和勾选框是同一件事；读屏只念勾选框那一个名字。
  await expect(reading.locator('.hd-row__main').first()).not.toHaveAttribute(
    'aria-label',
    /.*/,
  )
  await expect(reading.locator('.hd-row__main').first()).toHaveAttribute(
    'aria-hidden',
    'true',
  )
  await expect(reading.locator('.hd-row__main').first()).toHaveAttribute(
    'tabindex',
    '-1',
  )
  await expect(checkboxIn(page, card, '阅读')).toHaveAccessibleName('阅读')
  await stubVibrate(page)
  await waitCheckinPut(page, () => reading.locator('.hd-row__main').first().click())
  await expect(checkboxIn(page, card, '阅读')).toBeChecked()
  await expect(reading.locator('.hd-streak')).toHaveAttribute('data-lit', '')
  await expect(reading.locator('.hd-streak')).not.toHaveAttribute('data-still')
  await expect(reading.locator('.hd-streak')).toContainText('2 天')
  expect(await flameAnimation(page, card, '阅读')).not.toBe('none')
  expect(await vibrations(page)).toEqual([10])

  await waitCheckinPut(page, () => checkboxIn(page, card, '阅读').click())
  await expect(checkboxIn(page, card, '阅读')).not.toBeChecked()
  await expect(reading.locator('.hd-streak')).not.toHaveAttribute('data-lit')
  await expect(reading.locator('.hd-streak')).toContainText('1 天')
  expect(await vibrations(page)).toEqual([10])

  await waitCheckinPut(page, () => checkboxIn(page, card, '阅读').click())
  await expect(reading.locator('.hd-streak')).toHaveAttribute('data-lit', '')
  await expect(reading.locator('.hd-streak')).not.toHaveAttribute('data-still')
  expect(await vibrations(page)).toEqual([10, 10])

  // 连续 0 天的打了马上变数字。
  await waitCheckinPut(page, () => checkboxIn(page, card, '练字').click())
  await expect(writing.locator('.hd-streak')).toContainText('1 天')
  await expect(writing.locator('.hd-streak')).toHaveAttribute('data-lit', '')
  await expect(page.getByRole('heading', { name: /今天的都打完了/ })).toBeVisible()
  expect(await vibrations(page)).toEqual([10, 10, 10])

  await page.getByRole('button', { name: '管理习惯' }).click()
  await expect(page).toHaveURL(/\/study\/habits$/)
  await expect(page.getByRole('heading', { name: '习惯', level: 1 })).toBeVisible()
  expect(fixture.calls.list).toBeGreaterThanOrEqual(1)
})

test('2. 今天页：只有习惯时没有空页面、没有最长和补打、带圆点；两页同一份数据', async ({
  page,
}) => {
  const fixture = await setupHabits(page, {
    habits: [
      { name: '背单词', dates: ['2026-12-27'] },
      { name: '喝水', dates: [] },
      { name: '暂停的', status: 'paused', dates: ['2026-12-27'] },
    ],
  })
  await page.goto('/')
  await expect(page.getByRole('heading', { name: '今天', level: 1 })).toBeVisible()
  await expect(page.getByText('今天很轻松', { exact: true })).toHaveCount(0)
  const section = todayHabitsSection(page)
  await expect(section).toBeVisible()
  await expect(section.getByRole('heading', { name: /打卡\s+0\/2/ })).toBeVisible()
  const card = todayHabitsCard(page)
  await expect(card.locator('.hd-row__title')).toHaveText(['背单词', '喝水'])
  await expect(rowIn(page, card, '暂停的')).toHaveCount(0)
  await expect(
    rowIn(page, card, '背单词').locator('.hd-dot[data-type="checkin"]'),
  ).toHaveCount(1)
  await expect(rowIn(page, card, '喝水').locator('.hd-row__sub')).toHaveText(
    '还没开始',
  )
  await expect(section).not.toContainText('最长')
  await expect(page.getByRole('button', { name: /补打昨天的/ })).toHaveCount(0)
  await expect(page.getByRole('checkbox', { name: '昨天：背单词' })).toHaveCount(0)
  await expect(checkboxIn(page, card, '背单词')).toHaveAccessibleName('背单词')

  await waitCheckinPut(page, () =>
    checkboxIn(page, card, '背单词').click(),
  )
  await expect(
    section.getByRole('heading', { name: /打卡\s+1\/2/ }),
  ).toBeVisible()
  await waitCheckinPut(page, () =>
    rowIn(page, card, '喝水').locator('.hd-row__main').first().click(),
  )
  await expect(
    section.getByRole('heading', { name: '打卡 今天的都打完了' }),
  ).toBeVisible()
  await expect(section).toBeVisible()

  await nav(page).getByRole('link', { name: '学习', exact: true }).click()
  await expect(page.getByRole('heading', { name: '学习', level: 1 })).toBeVisible()
  const study = studyTodayCard(page)
  await foldButton(study, 2).click()
  await expect(checkboxIn(page, study, '背单词')).toBeChecked()
  await expect(checkboxIn(page, study, '喝水')).toBeChecked()
  await expect(
    page.getByRole('heading', { name: /今天的都打完了/ }),
  ).toBeVisible()

  // 全暂停：今天页整块不出现，学习页写「习惯都暂停了」。
  fixture.setHabits([
    {
      id: '00000000-0000-4000-8000-000000000099',
      name: '暂停的',
      status: 'paused',
      dates: [],
      recent: [],
    },
  ])
  await page.goto('/')
  await expect(page.getByRole('heading', { name: '今天', level: 1 })).toBeVisible()
  await expect(todayHabitsSection(page)).toHaveCount(0)
  await expect(page.getByText('今天很轻松', { exact: true })).toBeVisible()
})

test('3. 补打昨天：默认收着、该列谁、数字只数没打的、今天补的能取消、换页回来还在', async ({
  page,
}) => {
  const fixture = await setupHabits(page, {
    habits: [
      { name: '今天补的', dates: [YDAY], recent: [recentFor(YDAY, '2026-12-28T00:05:00+08:00')] },
      { name: '当天打的', dates: [YDAY], recent: [recentFor(YDAY, '2026-12-27T10:00:00+08:00')] },
      { name: '没打的', dates: [] },
      { name: '才建的', dates: [], recent: [] },
      { name: '暂停的', status: 'paused', dates: [] },
    ],
  })
  await page.goto('/study')
  await expect(page.getByRole('heading', { name: '学习', level: 1 })).toBeVisible()
  const yesterdayCard = studyYesterdayCard(page)
  const toggle = yesterdayCard.getByRole('button', { name: /^补打昨天的/ })
  await expect(toggle).toContainText('2 个')
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  await expect(yesterdayCard.locator('.hd-row__title')).toHaveCount(0)

  await toggle.click()
  await expect(toggle).toHaveAttribute('aria-expanded', 'true')
  await expect(yesterdayCard.locator('.hd-row__title')).toHaveText([
    '今天补的',
    '没打的',
    '才建的',
  ])
  await expect(page.getByRole('checkbox', { name: '昨天：暂停的' })).toHaveCount(0)
  await expect(page.getByRole('checkbox', { name: '昨天：当天打的' })).toHaveCount(0)
  await expect(page.getByRole('checkbox', { name: /12月26日/ })).toHaveCount(0)
  await expect(checkboxIn(page, yesterdayCard, '今天补的')).toBeChecked()
  await expect(rowIn(page, yesterdayCard, '今天补的')).toHaveAttribute('data-done', '')
  await expect(checkboxIn(page, yesterdayCard, '没打的')).not.toBeChecked()
  await expect(checkboxIn(page, yesterdayCard, '才建的')).not.toBeChecked()

  const body = await waitCheckinPut(page, () =>
    checkboxIn(page, yesterdayCard, '没打的').click(),
  )
  expect(body).toMatchObject({ done: true, today: TODAY })
  await expect(checkboxIn(page, yesterdayCard, '没打的')).toBeChecked()
  await expect(toggle).toContainText('1 个')
  await waitCheckinPut(page, () =>
    checkboxIn(page, yesterdayCard, '才建的').click(),
  )
  await expect(toggle).toContainText('都补上了')

  // 换页回来还在：走 SPA 再刷新一次，靠 recent 的创建时间留下。
  await page.reload()
  await expect(page.getByRole('heading', { name: '学习', level: 1 })).toBeVisible()
  const reloaded = studyYesterdayCard(page)
  const reloadedToggle = reloaded.getByRole('button', { name: /^补打昨天的/ })
  await expect(reloadedToggle).toContainText('都补上了')
  await reloadedToggle.click()
  await expect(checkboxIn(page, reloaded, '没打的')).toBeChecked()
  await expect(checkboxIn(page, reloaded, '才建的')).toBeChecked()
  await expect(checkboxIn(page, reloaded, '今天补的')).toBeChecked()

  // 取消今天补的：留在原处没勾，右边的数字变成 1 个。
  await waitCheckinPut(page, () =>
    checkboxIn(page, reloaded, '今天补的').click(),
  )
  await expect(checkboxIn(page, reloaded, '今天补的')).not.toBeChecked()
  await expect(reloadedToggle).toContainText('1 个')

  // 昨天全是当天打的：这一块整个没有。
  fixture.setHabits([
    {
      id: '00000000-0000-4000-8000-000000000001',
      name: '昨天全打了',
      status: 'active',
      dates: [YDAY],
      recent: [recentFor(YDAY, '2026-12-27T10:00:00+08:00')],
    },
  ])
  await page.reload()
  await expect(page.getByRole('heading', { name: '学习', level: 1 })).toBeVisible()
  await expect(page.getByRole('button', { name: /补打昨天的/ })).toHaveCount(0)
})

test('4. 连着打 5 个等 1.3 秒一起挪；取消、没存上弹回；补打卡开着不显示补打昨天', async ({
  page,
}) => {
  const fixture = await setupHabits(page, {
    habits: [
      { name: '甲' },
      { name: '乙' },
      { name: '丙' },
      { name: '丁' },
      { name: '戊' },
      { name: '己' },
    ],
  })
  await page.goto('/study')
  await expect(page.getByRole('heading', { name: '学习', level: 1 })).toBeVisible()
  const card = studyTodayCard(page)
  for (const name of ['甲', '乙', '丙', '丁', '戊']) {
    await checkboxIn(page, card, name).click()
  }
  await expect(
    page.getByRole('heading', { name: /打卡\s+5\/6/ }),
  ).toBeVisible()
  await expect(card.locator('button[data-fold]')).toHaveCount(0)
  await page.clock.fastForward(1299)
  await expect(card.locator('button[data-fold]')).toHaveCount(0)
  await page.clock.fastForward(2)
  const fold5 = foldButton(card, 5)
  await expect(fold5).toBeVisible()
  await expect(fold5).toHaveAttribute('aria-expanded', 'false')
  await expect(card.locator('.hd-row__title')).toHaveText(['己'])

  await fold5.click()
  await expect(card.locator('.hd-row__title')).toHaveText([
    '己',
    '甲',
    '乙',
    '丙',
    '丁',
    '戊',
  ])

  // 取消一个：等 1.3 秒，回到上面，收起来的少一个。
  await waitCheckinPut(page, () => checkboxIn(page, card, '甲').click())
  await page.clock.fastForward(1300)
  const fold4 = foldButton(card, 4)
  await expect(fold4).toBeVisible()
  await expect(rowIn(page, card, '甲')).toBeVisible()
  await expect(rowIn(page, card, '甲')).not.toHaveAttribute('data-done', '')
  await expect(fold4).toHaveAttribute('aria-expanded', 'true')

  // 打了又取消（还没到 1.3 秒）：不挪。
  await waitCheckinPut(page, () => checkboxIn(page, card, '甲').click())
  await page.clock.fastForward(800)
  await waitCheckinPut(page, () => checkboxIn(page, card, '甲').click())
  await page.clock.fastForward(1500)
  await expect(rowIn(page, card, '甲')).toBeVisible()
  await expect(rowIn(page, card, '甲')).not.toHaveAttribute('data-done', '')
  await expect(foldButton(card, 4)).toBeVisible()

  // 没存上：先挪下去，服务器说失败后整个弹回，只出一条提示。
  const gate = deferred()
  fixture.checkinGate = gate.promise
  fixture.failCheckinRemaining = 1
  await checkboxIn(page, card, '己').click()
  await expect(checkboxIn(page, card, '己')).toBeChecked()
  await page.clock.fastForward(1300)
  await expect(foldButton(card, 5)).toBeVisible()
  gate.release()
  fixture.checkinGate = null
  await expect(toast(page)).toContainText('没存上，已经改回来了')
  await expect(toast(page)).toHaveCount(1)
  await expect(rowIn(page, card, '己')).toBeVisible()
  await expect(checkboxIn(page, card, '己')).not.toBeChecked()
  await expect(foldButton(card, 4)).toBeVisible()
})

test('5. 勾了重新拿列表不提前跳；手指按着时不挪', async ({
  page,
}) => {
  const fixture = await setupHabits(page, {
    habits: [{ name: '甲' }, { name: '乙' }, { name: '丙' }],
  })
  await page.goto('/study')
  await expect(page.getByRole('heading', { name: '学习', level: 1 })).toBeVisible()
  const card = studyTodayCard(page)
  const before = fixture.calls.list
  await waitCheckinPut(page, () => checkboxIn(page, card, '甲').click())
  await waitHabitsList(page, async () => {
    await page.evaluate(() => {
      document.dispatchEvent(new Event('visibilitychange'))
    })
  })
  await expect.poll(() => fixture.calls.list).toBeGreaterThanOrEqual(before + 1)
  await expect(card.locator('button[data-fold]')).toHaveCount(0)
  await page.clock.fastForward(1299)
  await expect(card.locator('button[data-fold]')).toHaveCount(0)
  await page.clock.fastForward(2)
  await expect(foldButton(card, 1)).toBeVisible()

  // 手指按着另一行时到点也不挪，松手再挪。
  await waitCheckinPut(page, () => checkboxIn(page, card, '乙').click())
  const secondRowTitle = rowIn(page, card, '丙').locator('.hd-row__title')
  const box = await secondRowTitle.boundingBox()
  if (!box) throw new Error('找不到按住的列')
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  await page.clock.fastForward(1300)
  await expect(foldButton(card, 1)).toBeVisible()
  await expect(checkboxIn(page, card, '乙')).toBeChecked()
  await page.mouse.move(4, 4)
  await page.mouse.up()
  await expect(foldButton(card, 2)).toBeVisible()
})

test('6. 没存上时勾、火苗、天数、2/5、昨天数字一起弹回；断网能看不能点', async ({
  page,
}) => {
  const fixture = await setupHabits(page, {
    habits: [
      { name: '背单词', dates: ['2026-12-27'] },
      { name: '刷题', dates: [] },
    ],
  })
  await page.goto('/study')
  await expect(page.getByRole('heading', { name: '学习', level: 1 })).toBeVisible()
  const card = studyTodayCard(page)
  const heading = page.locator('section[aria-label="打卡"] h2')
  const row = rowIn(page, card, '背单词')
  await expect(heading).toContainText('0/2')
  await expect(row.locator('.hd-row__sub')).toHaveText('最长 1 天')

  fixture.failCheckinRemaining = 1
  const failToday = deferred()
  fixture.checkinGate = failToday.promise
  await checkboxIn(page, card, '背单词').click()
  await expect(checkboxIn(page, card, '背单词')).toBeChecked()
  await expect(row.locator('.hd-streak')).toHaveAttribute('data-lit', '')
  await expect(row.locator('.hd-streak')).toContainText('2 天')
  await expect(heading).toContainText('1/2')
  failToday.release()
  fixture.checkinGate = null
  await expect(toast(page)).toContainText('没存上，已经改回来了')
  await expect(checkboxIn(page, card, '背单词')).not.toBeChecked()
  await expect(row.locator('.hd-streak')).not.toHaveAttribute('data-lit')
  await expect(row.locator('.hd-streak')).toContainText('1 天')
  await expect(heading).toContainText('0/2')
  await expect(toast(page)).toHaveCount(1)

  const yesterdayCard = studyYesterdayCard(page)
  const toggle = yesterdayCard.getByRole('button', { name: /^补打昨天的/ })
  await expect(toggle).toContainText('1 个')
  await toggle.click()
  fixture.failCheckinRemaining = 1
  const failYesterday = deferred()
  fixture.checkinGate = failYesterday.promise
  await checkboxIn(page, yesterdayCard, '刷题').click()
  await expect(checkboxIn(page, yesterdayCard, '刷题')).toBeChecked()
  await expect(toggle).toContainText('都补上了')
  failYesterday.release()
  fixture.checkinGate = null
  await expect(toast(page)).toContainText('没存上，已经改回来了')
  await expect(checkboxIn(page, yesterdayCard, '刷题')).not.toBeChecked()
  await expect(toggle).toContainText('1 个')
  await expect(toast(page)).toHaveCount(1)

  // 断网：能看，勾选框和整行都不能点。
  const callsBefore = fixture.calls.checkin.length
  await page.context().setOffline(true)
  await expect(page.locator('.hd-offline')).toContainText('网络已断开，暂时不能修改')
  await expect(checkboxIn(page, card, '背单词')).toBeDisabled()
  await expect(checkboxIn(page, yesterdayCard, '刷题')).toBeDisabled()
  await rowIn(page, card, '背单词').locator('.hd-row__main').first().click()
  await expect.poll(() => fixture.calls.checkin.length).toBe(callsBefore)
  await expect(checkboxIn(page, card, '背单词')).not.toBeChecked()

  await nav(page).getByRole('link', { name: '今天', exact: true }).click()
  await expect(page.getByRole('heading', { name: '今天', level: 1 })).toBeVisible()
  await expect(checkboxIn(page, todayHabitsCard(page), '背单词')).toBeDisabled()
  await expect(rowIn(page, todayHabitsCard(page), '背单词')).toBeVisible()
  await page.context().setOffline(false)
})

test('7. 半夜过零点：今天全变没打、没打的进补打昨天、数字对、计时器清掉', async ({
  page,
}) => {
  const fixture = await setupHabits(page, {
    time: new Date('2026-12-28T23:59:59+08:00'),
    habits: [
      { name: '甲', dates: ['2026-12-27', '2026-12-28'] },
      { name: '乙', dates: ['2026-12-27', '2026-12-28'] },
      { name: '丙', dates: [] },
      { name: '丁', dates: [] },
    ],
  })
  await page.goto('/study')
  await expect(page.getByRole('heading', { name: '学习', level: 1 })).toBeVisible()
  const card = studyTodayCard(page)
  await expect(
    page.getByRole('heading', { name: /打卡\s+2\/4/ }),
  ).toBeVisible()
  await waitCheckinPut(page, () => checkboxIn(page, card, '丙').click())
  await expect(
    page.getByRole('heading', { name: /打卡\s+3\/4/ }),
  ).toBeVisible()
  // 刚过零点，还没到 1.3 秒的计时器要清掉。
  await page.clock.fastForward(1100)
  await expect(
    page.getByRole('heading', { name: /打卡\s+0\/4/ }),
  ).toBeVisible()
  await page.clock.fastForward(1500)
  await expect(card.locator('button[data-fold]')).toHaveCount(0)
  for (const name of ['甲', '乙', '丙', '丁']) {
    await expect(checkboxIn(page, card, name)).not.toBeChecked()
  }
  const yesterdayCard = studyYesterdayCard(page)
  const toggle = yesterdayCard.getByRole('button', { name: /^补打昨天的/ })
  await expect(toggle).toContainText('1 个')
  await toggle.click()
  await expect(checkboxIn(page, yesterdayCard, '丁')).not.toBeChecked()
  await expect(yesterdayCard.locator('.hd-row__title')).toHaveText(['丁'])
  await expect(page.getByRole('checkbox', { name: '昨天：甲' })).toHaveCount(0)
  expect(fixture.calls.checkin[0]).toMatchObject({
    date: TODAY,
    today: TODAY,
  })
})

test('8. 今天页刷新、切回前台、恢复联网都重新拿一次；两页同一份数据', async ({
  page,
}) => {
  const fixture = await setupHabits(page, {
    habits: [{ name: '背单词' }, { name: '刷题' }],
  })
  await page.goto('/')
  await expect(page.getByRole('heading', { name: '今天', level: 1 })).toBeVisible()
  const section = todayHabitsSection(page)
  await expect(checkboxIn(page, todayHabitsCard(page), '背单词')).toBeVisible()
  const initial = fixture.calls.list
  await waitCheckinPut(page, () =>
    checkboxIn(page, todayHabitsCard(page), '背单词').click(),
  )
  await expect(section.getByRole('heading', { name: /打卡\s+1\/2/ })).toBeVisible()

  const refresh = page.locator('.hd-topbar__tools button[aria-label="刷新"]')
  await waitHabitsList(page, () => refresh.click())
  await expect.poll(() => fixture.calls.list).toBeGreaterThanOrEqual(initial + 1)
  const afterRefresh = fixture.calls.list
  fixture.addHabit('新来的')
  await waitHabitsList(page, async () => {
    await page.evaluate(() => {
      document.dispatchEvent(new Event('visibilitychange'))
    })
  })
  await expect.poll(() => fixture.calls.list).toBeGreaterThanOrEqual(
    afterRefresh + 1,
  )
  await expect(rowIn(page, todayHabitsCard(page), '新来的')).toBeVisible()
  const afterVisible = fixture.calls.list
  await waitHabitsList(page, async () => {
    await page.evaluate(() => {
      window.dispatchEvent(new Event('online'))
    })
  })
  await expect.poll(() => fixture.calls.list).toBeGreaterThanOrEqual(
    afterVisible + 1,
  )

  await nav(page).getByRole('link', { name: '学习', exact: true }).click()
  await expect(page.getByRole('heading', { name: '学习', level: 1 })).toBeVisible()
  const studyCard = studyTodayCard(page)
  await foldButton(studyCard, 1).click()
  await expect(checkboxIn(page, studyCard, '背单词')).toBeChecked()
})

test('9. 管理页删除后的撤销提示换到两页不丢、不出两条；撤销能恢复', async ({
  page,
}) => {
  const fixture = await setupHabits(page, {
    habits: [{ name: '背单词' }, { name: '刷题' }],
  })
  await page.goto('/study/habits')
  await expect(page.getByRole('heading', { name: '习惯', level: 1 })).toBeVisible()
  await page.getByRole('button', { name: '背单词，点开修改' }).click()
  const sheet = page.locator('.hd-sheet').filter({
    has: page.locator('.hd-sheet__head .hd-text-title', { hasText: '改习惯' }),
  })
  await expect(sheet).toBeVisible()
  await sheet.getByRole('button', { name: '删除', exact: true }).click()
  await expect(toast(page)).toContainText('已删除')
  await expect(toast(page)).toHaveCount(1)
  await expect.poll(() => fixture.calls.remove.length).toBe(1)

  await page.getByRole('button', { name: '返回学习' }).click()
  await expect(page).toHaveURL(/\/study$/)
  await expect(page.getByRole('heading', { name: '学习', level: 1 })).toBeVisible()
  await expect(toast(page)).toContainText('已删除')
  await expect(toast(page)).toHaveCount(1)

  await nav(page).getByRole('link', { name: '今天', exact: true }).click()
  await expect(page.getByRole('heading', { name: '今天', level: 1 })).toBeVisible()
  await expect(toast(page)).toContainText('已删除')
  await expect(toast(page)).toHaveCount(1)
  await toast(page).getByRole('button', { name: '撤销', exact: true }).click()
  await expect(toast(page)).toHaveCount(0)
  await expect.poll(() => fixture.calls.restore.length).toBe(1)

  await nav(page).getByRole('link', { name: '学习', exact: true }).click()
  await expect(page.getByRole('heading', { name: '学习', level: 1 })).toBeVisible()
  await expect(checkboxIn(page, studyTodayCard(page), '背单词')).toBeVisible()
})

test('9b. 撤销还在时来的「没存上」先等着；点撤销以后习惯回来，再出没存上', async ({
  page,
}) => {
  const fixture = await setupHabits(page, {
    habits: [{ name: '背单词' }, { name: '刷题' }],
  })
  await page.goto('/study/habits')
  await expect(page.getByRole('heading', { name: '习惯', level: 1 })).toBeVisible()
  await page.getByRole('button', { name: '背单词，点开修改' }).click()
  const sheet = page.locator('.hd-sheet').filter({
    has: page.locator('.hd-sheet__head .hd-text-title', { hasText: '改习惯' }),
  })
  await expect(sheet).toBeVisible()
  await sheet.getByRole('button', { name: '删除', exact: true }).click()
  await expect(toast(page)).toContainText('已删除')
  await expect(toast(page).getByRole('button', { name: '撤销', exact: true })).toBeVisible()
  await expect.poll(() => fixture.calls.remove.length).toBe(1)

  await page.getByRole('button', { name: '返回学习' }).click()
  await expect(page).toHaveURL(/\/study$/)
  await expect(
    page.getByRole('heading', { name: '学习', level: 1 }),
  ).toBeVisible()

  // 撤销还在 5 秒里，另一次打卡没存上：不能把撤销顶掉。
  fixture.failCheckinRemaining = 1
  await waitCheckinPut(
    page,
    () => checkboxIn(page, studyTodayCard(page), '刷题').click(),
    false,
  )
  await expect(toast(page)).toContainText('已删除')
  await expect(toast(page)).not.toContainText('没存上')

  // 点撤销：习惯回来；等着的「没存上」这时才出。
  await toast(page)
    .getByRole('button', { name: '撤销', exact: true })
    .click()
  await expect.poll(() => fixture.calls.restore.length).toBe(1)
  await expect(toast(page)).toContainText('没存上，已经改回来了')
  await expect(checkboxIn(page, studyTodayCard(page), '背单词')).toBeVisible()
})

test('10. 换人登录不闪出上一个人的习惯；日志里没有习惯名字', async ({
  page,
}) => {
  const logs: string[] = []
  page.on('console', (message) => {
    logs.push(message.text())
  })
  const fixture = await setupHabits(page, {
    habits: [{ name: '私密习惯甲' }],
    otherHabits: [{ name: '另一个人的习惯' }],
  })
  await page.goto('/study')
  await expect(page.getByRole('heading', { name: '学习', level: 1 })).toBeVisible()
  await expect(checkboxIn(page, studyTodayCard(page), '私密习惯甲')).toBeVisible()

  await page.goto('/settings/account')
  await expect(
    page.getByRole('heading', { name: '账号与安全', level: 1 }),
  ).toBeVisible()
  await page.getByRole('button', { name: '退出登录' }).click()
  await expect(page).toHaveURL(/\/login$/)

  fixture.user = BOB
  const gate = deferred()
  fixture.listGate = gate.promise
  await page.getByLabel('用户名').fill('bob')
  await page.getByLabel('密码', { exact: true }).fill('password-123')
  await page.getByRole('button', { name: '登录', exact: true }).click()
  await expect(page.getByRole('heading', { name: '今天', level: 1 })).toBeVisible()
  await expect(page.locator('body')).not.toContainText('私密习惯甲')
  gate.release()
  fixture.listGate = null
  await expect(
    checkboxIn(page, todayHabitsCard(page), '另一个人的习惯'),
  ).toBeVisible()
  expect(await page.locator('body').innerText()).not.toContain('私密习惯甲')
  expect(logs.join('\n')).not.toContain('私密习惯甲')
  expect(logs.join('\n')).not.toContain('另一个人的习惯')
})

test('11. 加载中骨架、失败重试、空状态、全暂停、补打卡开着不显示补打昨天', async ({
  page,
}) => {
  const fixture = await setupHabits(page, {
    habits: [{ name: '背单词' }],
  })
  const gate = deferred()
  fixture.listGate = gate.promise
  await page.goto('/study')
  await expect(page.getByRole('heading', { name: '学习', level: 1 })).toBeVisible()
  await page.clock.fastForward(10)
  await expect(page.locator('.hd-skeleton').first()).toBeVisible()
  await expect(studyTodayCard(page)).toHaveCount(0)
  gate.release()
  fixture.listGate = null
  await expect(checkboxIn(page, studyTodayCard(page), '背单词')).toBeVisible()

  fixture.failListRemaining = 1
  await page.reload()
  await expect(page.getByRole('heading', { name: '学习', level: 1 })).toBeVisible()
  const alert = page.locator('.hd-alert').filter({ hasText: '习惯没加载出来' })
  await expect(alert).toBeVisible()
  await alert.getByRole('button', { name: '重试', exact: true }).click()
  await expect(checkboxIn(page, studyTodayCard(page), '背单词')).toBeVisible()
  await expect(alert).toHaveCount(0)

  // 全暂停
  fixture.setHabits([
    {
      id: '00000000-0000-4000-8000-000000000020',
      name: '暂停的',
      status: 'paused',
      dates: [],
      recent: [],
    },
  ])
  await page.reload()
  await expect(page.getByRole('heading', { name: '学习', level: 1 })).toBeVisible()
  await expect(page.getByText('习惯都暂停了', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: '去看看', exact: true }).click()
  await expect(page).toHaveURL(/\/study\/habits$/)

  // 一个都没有
  fixture.setHabits([])
  await page.goto('/study')
  await expect(page.getByRole('heading', { name: '学习', level: 1 })).toBeVisible()
  await expect(page.getByText('想每天坚持点什么？')).toBeVisible()
  await expect(
    page.getByRole('button', { name: '添加第一个习惯' }),
  ).toBeVisible()
})

test('12. 今天页习惯没加载出来只写这一块；日程没加载出来打卡照常', async ({
  page,
}) => {
  const fixture = await setupHabits(page, {
    habits: [{ name: '背单词' }],
    events: [
      {
        kind: 'event',
        title: '日程一',
        date: TODAY,
        startTime: '09:00',
        endTime: '10:00',
      },
    ],
  })
  fixture.failListRemaining = 1
  await page.goto('/')
  await expect(page.getByRole('heading', { name: '今天', level: 1 })).toBeVisible()
  const schedule = page
    .locator('section')
    .filter({ has: page.getByRole('heading', { name: '日程', level: 3 }) })
  await expect(rowIn(page, schedule, '日程一')).toBeVisible()
  const alert = page.locator('.hd-alert').filter({ hasText: '习惯没加载出来' })
  await expect(alert).toBeVisible()
  await alert.getByRole('button', { name: '重试', exact: true }).click()
  await expect(checkboxIn(page, todayHabitsCard(page), '背单词')).toBeVisible()
  await expect(rowIn(page, schedule, '日程一')).toBeVisible()
  await expect(page.getByText('今天很轻松', { exact: true })).toHaveCount(0)

  // 日程没加载出来：打卡照常能看能点，也不显示空页面。
  await page.route('**/api/events**', (route) => {
    const request = route.request()
    const url = new URL(request.url())
    if (request.method() === 'GET' && url.pathname === '/api/events') {
      return route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: errorBody('INTERNAL', '坏了'),
      })
    }
    return route.continue()
  })
  await page.reload()
  await expect(page.getByRole('heading', { name: '今天', level: 1 })).toBeVisible()
  await expect(
    page.locator('.hd-alert').filter({ hasText: '安排没加载出来' }),
  ).toBeVisible()
  await expect(checkboxIn(page, todayHabitsCard(page), '背单词')).toBeVisible()
  await waitCheckinPut(page, () =>
    checkboxIn(page, todayHabitsCard(page), '背单词').click(),
  )
  await expect(checkboxIn(page, todayHabitsCard(page), '背单词')).toBeChecked()
  await expect(page.getByText('今天很轻松', { exact: true })).toHaveCount(0)
})

test('13. 今天页第一次打开打卡慢到时日程位置不跳', async ({ page }) => {
  const fixture = await setupHabits(page, {
    habits: [{ name: '背单词' }],
    events: [
      {
        kind: 'event',
        title: '日程一',
        date: TODAY,
        startTime: '09:00',
        endTime: '10:00',
      },
    ],
  })
  const gate = deferred()
  fixture.listGate = gate.promise
  await page.goto('/')
  await expect(page.getByRole('heading', { name: '今天', level: 1 })).toBeVisible()
  const scheduleRow = rowIn(
    page,
    page
      .locator('section')
      .filter({ has: page.getByRole('heading', { name: '日程', level: 3 }) }),
    '日程一',
  )
  await expect(scheduleRow).toBeVisible()
  const before = await scheduleRow.boundingBox()
  await page.clock.fastForward(10)
  await expect(page.locator('.hd-skeleton').first()).toBeVisible()
  gate.release()
  fixture.listGate = null
  await expect(
    checkboxIn(page, todayHabitsCard(page), '背单词'),
  ).toBeVisible()
  const after = await scheduleRow.boundingBox()
  if (!before || !after) throw new Error('找不到日程的位置')
  expect(Math.abs(after.y - before.y)).toBeLessThanOrEqual(1)
})

test('14. 320 宽、125% 字号、夜间、20 个长字、10 个习惯不出格；无障碍和减少动态效果', async ({
  page,
}) => {
  const longName = '一二三四五六七八九十一二三四五六七八九十'
  const habits = [
    { name: longName, dates: [] },
    ...Array.from({ length: 9 }, (_, index) => ({
      name: `习惯 ${index + 2} 很长很长`,
      dates: [],
    })),
  ]
  await setupHabits(page, {
    habits,
    theme: { v: 1, marker: 'pink', base: 'dark' },
  })
  const errors: string[] = []
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text())
  })
  page.on('pageerror', (error) => errors.push(error.message))
  await page.setViewportSize({ width: 320, height: 780 })

  for (const path of ['/study', '/']) {
    await page.goto(path)
    await page.evaluate(() => {
      document.documentElement.style.fontSize = '125%'
    })
    await expect(page.locator('html')).toHaveAttribute('data-paper', 'dark')
    await expect(page.locator('h1')).toHaveCount(1)
    await expectNoHorizontalOverflow(page)
    const card =
      path === '/study'
        ? studyTodayCard(page)
        : todayHabitsCard(page)
    await expect(card.locator('.hd-row')).toHaveCount(10)
    await expectNoHorizontalOverflow(page)
    const longTitle = rowIn(page, card, longName).locator('.hd-row__title')
    await expect(longTitle).toBeVisible()
    const overflow = await longTitle.evaluate((element) => ({
      scrollWidth: element.scrollWidth,
      clientWidth: element.clientWidth,
    }))
    expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.clientWidth + 1)
    const audit = await page.evaluate(() => {
      const controls = [
        ...document.querySelectorAll(
          'button, a, input, select, textarea, [role="radio"], [role="switch"], [role="checkbox"]',
        ),
      ]
      const unnamed = controls
        .filter((element) => {
          const aria = element.getAttribute('aria-label')?.trim() ?? ''
          const labelBy = element.getAttribute('aria-labelledby')?.trim() ?? ''
          const text = (element.textContent ?? '').trim()
          return aria === '' && labelBy === '' && text === ''
        })
        .map((element) => element.outerHTML.slice(0, 80))
      return { unnamed }
    })
    expect(audit.unnamed, path).toEqual([])
    const box = await rowIn(page, card, longName)
      .getByRole('checkbox')
      .boundingBox()
    expect(box).not.toBeNull()
    expect(box!.width).toBeGreaterThanOrEqual(44)
    expect(box!.height).toBeGreaterThanOrEqual(44)
  }

  // 减少动态效果：火苗和列表挪动都没有动画。
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/study')
  const card = studyTodayCard(page)
  const moving = page.locator('section[aria-label="打卡"] .hd-card--list')
  await waitCheckinPut(page, () =>
    checkboxIn(page, card, longName).click(),
  )
  await expect(rowIn(page, card, longName).locator('.hd-streak')).toHaveAttribute(
    'data-lit',
    '',
  )
  expect(await flameAnimation(page, card, longName)).toBe('none')
  await page.clock.fastForward(1300)
  const animations = await moving.evaluate((element) => ({
    count: element.getAnimations({ subtree: true }).length,
    fold: element.querySelector('button[data-fold]') !== null,
  }))
  expect(animations.count).toBe(0)
  expect(animations.fold).toBe(true)
  expect(errors).toEqual([])
})

test('15. 学习页代码单独下载：只打开今天页不加载学习页代码', async ({
  page,
}) => {
  await setupHabits(page, {
    habits: [{ name: '背单词' }],
  })
  const requested: string[] = []
  page.on('request', (request) => requested.push(request.url()))
  await page.goto('/')
  await expect(page.getByRole('heading', { name: '今天', level: 1 })).toBeVisible()
  await expect(
    checkboxIn(page, todayHabitsCard(page), '背单词'),
  ).toBeVisible()
  expect(
    requested.some((url) => url.includes('/src/modules/study/')),
  ).toBe(false)
  await nav(page).getByRole('link', { name: '学习', exact: true }).click()
  await expect(page.getByRole('heading', { name: '学习', level: 1 })).toBeVisible()
  expect(requested.some((url) => url.includes('/src/modules/study/'))).toBe(true)
})

test('16. 补打卡开着时，学习页换成补打以前的这一块', async ({
  page,
}) => {
  await setupHabits(page, {
    makeupOn: true,
    habits: [{ name: '没打昨天', dates: [] }],
  })
  await page.goto('/study')
  await expect(page.getByRole('heading', { name: '学习', level: 1 })).toBeVisible()
  await expect(
    checkboxIn(page, studyTodayCard(page), '没打昨天'),
  ).toBeVisible()
  await expect(page.getByRole('button', { name: /补打昨天的/ })).toHaveCount(0)
  await expect(page.getByRole('button', { name: /补打以前的/ })).toBeVisible()
})

test('17. 手指按着时只来 touchcancel 没有 pointercancel 也能放开；多指一根放开还按着；失焦、切后台也能放开', async ({
  page,
}) => {
  await setupHabits(page, {
    habits: [{ name: '甲' }, { name: '乙' }, { name: '丙' }],
  })
  await page.goto('/study')
  await expect(page.getByRole('heading', { name: '学习', level: 1 })).toBeVisible()
  const card = studyTodayCard(page)

  // 甲先打卡；计时器到点前在丙那一行按下两根手指（同时发 touch 的 pointerdown 给旧写法）。
  await waitCheckinPut(page, () => checkboxIn(page, card, '甲').click())
  const target = rowIn(page, card, '丙').locator('.hd-row__title')
  await target.evaluate((element) => {
    const withTouches = (type: string, ids: number[]): void => {
      const event = new Event(type, { bubbles: true, cancelable: true })
      Object.defineProperty(event, 'changedTouches', {
        value: ids.map((identifier) => ({ identifier })),
      })
      element.dispatchEvent(event)
    }
    element.dispatchEvent(
      new PointerEvent('pointerdown', {
        bubbles: true,
        cancelable: true,
        pointerId: 7,
        pointerType: 'touch',
        isPrimary: true,
        button: 0,
        clientX: 10,
        clientY: 10,
      }),
    )
    withTouches('touchstart', [7, 8])
    ;(
      window as unknown as {
        __fireTouches?: (type: string, ids: number[]) => void
      }
    ).__fireTouches = withTouches
  })
  await page.clock.fastForward(1300)
  await expect(foldButton(card, 1)).toHaveCount(0)
  // 放开第一根，第二根还按着：还不挪。
  await target.evaluate((element) => {
    const fire = (
      window as unknown as {
        __fireTouches?: (type: string, ids: number[]) => void
      }
    ).__fireTouches
    fire?.('touchend', [7])
    void element
  })
  await expect(foldButton(card, 1)).toHaveCount(0)
  // 只来 touchcancel，没有 pointercancel：放开最后一根就挪。
  await target.evaluate(() => {
    const fire = (
      window as unknown as {
        __fireTouches?: (type: string, ids: number[]) => void
      }
    ).__fireTouches
    fire?.('touchcancel', [8])
  })
  await expect(foldButton(card, 1)).toBeVisible()

  // 鼠标按着列表时窗口失焦：马上放开，到点的就挪。
  await waitCheckinPut(page, () => checkboxIn(page, card, '乙').click())
  const rowBox = await rowIn(page, card, '丙').locator('.hd-row__title').boundingBox()
  if (!rowBox) throw new Error('找不到按住的列')
  await page.mouse.move(rowBox.x + rowBox.width / 2, rowBox.y + rowBox.height / 2)
  await page.mouse.down()
  await page.clock.fastForward(1300)
  await expect(foldButton(card, 1)).toBeVisible()
  await expect(foldButton(card, 2)).toHaveCount(0)
  await page.evaluate(() => {
    window.dispatchEvent(new Event('blur'))
  })
  await expect(foldButton(card, 2)).toBeVisible()
  await page.mouse.move(4, 4)
  await page.mouse.up()

  // 鼠标按着列表时切到后台：也能放开，回前台再挪。
  await waitCheckinPut(page, () => checkboxIn(page, card, '丙').click())
  const rowBox2 = await rowIn(page, card, '丙').locator('.hd-row__title').boundingBox()
  if (!rowBox2) throw new Error('找不到按住的列')
  await page.mouse.move(rowBox2.x + rowBox2.width / 2, rowBox2.y + rowBox2.height / 2)
  await page.mouse.down()
  await page.clock.fastForward(1300)
  await expect(foldButton(card, 2)).toBeVisible()
  await expect(foldButton(card, 3)).toHaveCount(0)
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => 'hidden',
    })
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => 'visible',
    })
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await page.clock.fastForward(1300)
  await expect(foldButton(card, 3)).toBeVisible()
  await page.mouse.move(4, 4)
  await page.mouse.up()
})

test('18. 直接打开日历页不取习惯', async ({ page }) => {
  const fixture = await setupHabits(page, {
    habits: [{ name: '背单词' }],
  })
  const requested: string[] = []
  page.on('request', (request) => requested.push(request.url()))
  await page.goto('/calendar')
  await expect(
    page.getByRole('heading', { name: '12月', level: 1 }),
  ).toBeVisible({ timeout: 15000 })
  expect(fixture.calls.list).toBe(0)
  expect(
    requested.some((url) => new URL(url).pathname.startsWith('/api/habits')),
  ).toBe(false)
})

test('19. 同一个人退出再登录，第一次去今天页重新取习惯', async ({ page }) => {
  const fixture = await setupHabits(page, {
    habits: [{ name: '旧习惯' }],
  })
  await page.goto('/study/habits')
  await expect(
    page.getByRole('heading', { name: '习惯', level: 1 }),
  ).toBeVisible()
  await expect(
    page.getByRole('button', { name: '旧习惯，点开修改' }),
  ).toBeVisible()

  // 从不用习惯的设置页退出：上一个人的习惯要马上作废。
  await page.goto('/settings/account')
  await expect(
    page.getByRole('heading', { name: '账号与安全', level: 1 }),
  ).toBeVisible()
  await page.getByRole('button', { name: '退出登录' }).click()
  await expect(page).toHaveURL(/\/login$/)
  const beforeLogin = fixture.calls.list

  fixture.setHabits([
    {
      id: '00000000-0000-4000-8000-0000000000aa',
      name: '新来的',
      status: 'active',
      dates: [],
      recent: [],
    },
  ])
  await page.getByLabel('用户名').fill('alice')
  await page.getByLabel('密码', { exact: true }).fill('password-123')
  await page.getByRole('button', { name: '登录', exact: true }).click()
  await expect(
    page.getByRole('heading', { name: '今天', level: 1 }),
  ).toBeVisible()
  await expect.poll(() => fixture.calls.list).toBeGreaterThan(beforeLogin)
  await expect(
    checkboxIn(page, todayHabitsCard(page), '新来的'),
  ).toBeVisible()
  await expect(page.locator('body')).not.toContainText('旧习惯')
})
