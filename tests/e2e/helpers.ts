/// <reference lib="dom" />
import { expect, type Page } from '@playwright/test'
import {
  DEFAULT_EFFECTS,
  DEFAULT_NOTIFY,
  DEFAULT_THEME,
  type Effects,
  type Notify,
  type Theme,
} from '../../shared/schemas/index.ts'

export interface FakePrefs {
  state: {
    theme: Theme | null
    effects: Effects | null
    notify: Notify
    customTimes: string[]
    customDates: Array<{ n: number; unit: 'day' | 'week' | 'month' }>
  }
  authPrefs: () => { theme: Theme | null; effects: Effects | null }
  fullPrefs: () => {
    theme: Theme
    effects: Effects
    notify: Notify
    calendar: {
      customTimes: string[]
      customDates: Array<{ n: number; unit: 'day' | 'week' | 'month' }>
    }
  }
  applyPatch: (body: unknown) => void
}

export function createFakePrefs(
  initial: Partial<{
    theme: Theme | null
    effects: Effects | null
    notify: Notify
    customTimes: string[]
    customDates: Array<{ n: number; unit: 'day' | 'week' | 'month' }>
  }> = {},
): FakePrefs {
  // 旧日历等测试固定在北京时间 12 月 24 日左右，关掉节日装扮，只测各自的功能。
  const defaultEffects: Effects = { ...DEFAULT_EFFECTS, festival: false }
  const state = {
    theme: initial.theme ?? null,
    effects: initial.effects === undefined ? defaultEffects : initial.effects,
    notify: initial.notify ? structuredClone(initial.notify) : structuredClone(DEFAULT_NOTIFY),
    customTimes: initial.customTimes ? [...initial.customTimes] : [],
    customDates: initial.customDates ? [...initial.customDates] : [],
  }
  const fake: FakePrefs = {
    state,
    authPrefs: () => ({ theme: state.theme, effects: state.effects }),
    fullPrefs: () => ({
      theme: state.theme ?? DEFAULT_THEME,
      effects: state.effects ?? defaultEffects,
      notify: state.notify,
      calendar: {
        customTimes: state.customTimes,
        customDates: state.customDates,
      },
    }),
    applyPatch: (body: unknown) => {
      if (typeof body !== 'object' || body === null) return
      const patch = body as {
        theme?: Theme
        effects?: Partial<Effects>
        notify?: Partial<Notify>
        calendar?: {
          customTimes?: string[]
          customDates?: Array<{ n: number; unit: 'day' | 'week' | 'month' }>
        }
      }
      if (patch.theme) state.theme = patch.theme
      if (patch.effects) {
        state.effects = { ...(state.effects ?? DEFAULT_EFFECTS), ...patch.effects }
      }
      if (patch.notify) {
        state.notify = { ...state.notify, ...patch.notify }
      }
      if (patch.calendar?.customTimes) {
        state.customTimes = [...patch.calendar.customTimes].sort()
      }
      if (patch.calendar?.customDates) {
        state.customDates = [...patch.calendar.customDates]
      }
    },
  }
  return fake
}

/** 假的 /api/prefs：能记住 PATCH 的内容，GET 和 me 返回同一份。 */
export async function mockPrefsApi(page: Page, fake: FakePrefs): Promise<void> {
  await page.route('**/api/prefs', async (route) => {
    const request = route.request()
    if (request.method() === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(fake.fullPrefs()),
      })
      return
    }
    if (request.method() === 'PATCH') {
      let body: unknown
      try {
        body = request.postDataJSON()
      } catch {
        body = null
      }
      if (body === null) {
        await route.fulfill({
          status: 400,
          contentType: 'application/json',
          body: '{"error":{"code":"INVALID_INPUT","message":"请求内容不完整或格式不对"}}',
        })
        return
      }
      fake.applyPatch(body)
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(fake.fullPrefs()),
      })
      return
    }
    await route.fulfill({ status: 405, body: '' })
  })
  // 假登录的旧测试也会打开今天页：先补上一份空的日程和分类假接口，免得打到真服务器拿 401。
  // 之后显式调用 mockCalendarApi 的测试会覆盖这一份。
  await mockCalendarApi(page)
}

export interface FakeCalendarEvent {
  id: string
  kind: 'event' | 'deadline'
  title: string
  note?: string
  categoryId?: string | null
  date: string
  allDay?: boolean
  startTime?: string | null
  endTime?: string | null
  tz?: string
  remindMinutes?: number | null
  completedAt?: string | null
  repeat?: unknown
  rule?: unknown
  saveId?: string
  createdAt?: string
  updatedAt?: string
}

/** 假的日程和分类接口：旧测试用假登录打开日历页时默认用空数据。 */
export async function mockCalendarApi(
  page: Page,
  options: { events?: readonly FakeCalendarEvent[] } = {},
): Promise<void> {
  const stamp = '2026-12-01T00:00:00.000Z'
  const events = (options.events ?? []).map((event) => ({
    note: '',
    categoryId: null,
    allDay: false,
    startTime: null,
    endTime: null,
    tz: 'Asia/Shanghai',
    remindMinutes: null,
    completedAt: null,
    repeat: { type: 'none' },
    rule: { type: 'none' },
    saveId: `save-${event.id}`,
    createdAt: stamp,
    updatedAt: stamp,
    ...event,
  }))
  await page.route('**/api/events**', async (route) => {
    const url = new URL(route.request().url())
    const method = route.request().method()
    if (url.pathname === '/api/events' && method === 'GET') {
      const from = url.searchParams.get('from')
      const to = url.searchParams.get('to')
      const list = events.filter(
        (event) =>
          (!from || event.date >= from) && (!to || event.date <= to),
      )
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ events: list, overrides: [] }),
      })
      return
    }
    if (url.pathname === '/api/events' && method === 'POST') {
      const body = route.request().postDataJSON() as Record<string, unknown>
      const id = typeof body.id === 'string' ? body.id : 'new-event'
      const event = {
        note: '',
        categoryId: null,
        allDay: false,
        startTime: null,
        endTime: null,
        tz: 'Asia/Shanghai',
        remindMinutes: null,
        completedAt: null,
        repeat: { type: 'none' },
        rule: { type: 'none' },
        saveId: 'save-new',
        createdAt: stamp,
        updatedAt: stamp,
        ...body,
        id,
      }
      events.push(event as (typeof events)[number])
      await route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify({ event }),
      })
      return
    }
    if (
      method === 'GET' &&
      /^\/api\/events\/[^/]+$/.test(url.pathname)
    ) {
      const id = decodeURIComponent(url.pathname.split('/')[3] ?? '')
      const event = events.find((item) => item.id === id)
      if (!event) {
        await route.fulfill({
          status: 404,
          contentType: 'application/json',
          body: '{"error":{"code":"NOT_FOUND","message":"找不到这条安排"}}',
        })
        return
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ event, overrides: [], deleted: false }),
      })
      return
    }
    if (url.pathname.endsWith('/completion') && method === 'PUT') {
      const parts = url.pathname.split('/')
      const id = decodeURIComponent(parts[parts.length - 2] ?? '')
      const body = route.request().postDataJSON() as {
        completed?: boolean
      }
      const event = events.find((item) => item.id === id)
      if (event) {
        event.completedAt = body.completed ? stamp : null
        event.updatedAt = stamp
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ event }),
      })
      return
    }
    if (method === 'PATCH' && /^\/api\/events\/[^/]+$/.test(url.pathname)) {
      const id = decodeURIComponent(url.pathname.split('/')[3] ?? '')
      const body = route.request().postDataJSON() as {
        input?: Record<string, unknown>
        saveId?: string
      }
      const index = events.findIndex((item) => item.id === id)
      const current = index >= 0 ? events[index] : undefined
      const event = {
        ...current,
        ...body.input,
        id,
        saveId: body.saveId ?? current?.saveId,
        updatedAt: stamp,
      }
      if (index >= 0) events[index] = event as (typeof events)[number]
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ event }),
      })
      return
    }
    if (method === 'DELETE' && /^\/api\/events\/[^/]+$/.test(url.pathname)) {
      const id = decodeURIComponent(url.pathname.split('/')[3] ?? '')
      const index = events.findIndex((item) => item.id === id)
      const current = index >= 0 ? events[index] : undefined
      if (index >= 0) events.splice(index, 1)
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          scope: 'all',
          previousSaveId: current?.saveId ?? 'save-deleted',
          saveId: 'save-deleted',
        }),
      })
      return
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: '{"scope":"all"}',
    })
  })
  await page.route('**/api/categories', async (route) => {
    if (route.request().method() !== 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: '{}',
      })
      return
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        categories: [
          {
            id: 'other',
            name: '其他',
            color: 'gray',
            isDefault: true,
            eventCount: 0,
          },
        ],
      }),
    })
  })
}

/** 拦截 /api/auth/me，模拟「管理员已登录」。展示页测试用它，不给产品代码开后门。 */
export async function mockAdminSession(
  page: Page,
  options: { oldServer?: boolean } = {},
): Promise<void> {
  const fake = createFakePrefs()
  await mockPrefsApi(page, fake)
  await page.route('**/api/auth/me', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        options.oldServer
          ? {
              user: { username: 'admin', nickname: '管理员', role: 'admin' },
            }
          : {
              user: { username: 'admin', nickname: '管理员', role: 'admin' },
              prefs: fake.authPrefs(),
            },
      ),
    })
  })
}

export async function gotoDesign(page: Page, search = ''): Promise<void> {
  // 展示页测试按旧版本服务器（me 不带 prefs）保持浏览器里的预览主题不变。
  await mockAdminSession(page, { oldServer: true })
  await page.goto(`/design${search}`)
  await expect(
    page.getByRole('heading', { name: '小日子 · 组件展示页' }),
  ).toBeVisible({ timeout: 15000 })
}

/** 确认到了今天页（标题「今天」+ 底部导航）。 */
export async function expectTodayPage(page: Page): Promise<void> {
  await expect(page).toHaveURL('/')
  await expect(
    page.getByRole('heading', { name: '今天', level: 1 }),
  ).toBeVisible({ timeout: 15000 })
  await expect(
    page.getByRole('navigation', { name: '主导航' }),
  ).toBeVisible()
}

/** 像真人一样点底部导航。 */
export async function clickNav(
  page: Page,
  name: '今天' | '日历' | '学习' | '社交' | '我的',
): Promise<void> {
  await page
    .getByRole('navigation', { name: '主导航' })
    .getByRole('link', { name, exact: true })
    .click()
}

/** 去「我的」页确认显示的名字（原「你好，某某」的验证）。 */
export async function expectTodayAndMeName(
  page: Page,
  name: string,
): Promise<void> {
  await expectTodayPage(page)
  await clickNav(page, '我的')
  await expect(page).toHaveURL('/me')
  await expect(
    page.getByRole('heading', { name: '我的', level: 1 }),
  ).toBeVisible()
  await expect(page.getByText(name, { exact: true })).toBeVisible()
}

/** 登录后：先看今天页，再去「我的」确认名字，最后回到今天页。 */
export async function expectLoggedInAs(
  page: Page,
  name: string,
): Promise<void> {
  await expectTodayAndMeName(page, name)
  await clickNav(page, '今天')
  await expectTodayPage(page)
}

/** 像真人一样点「我的 → 账号和数据 → 账号与安全」。 */
export async function gotoAccountSettingsViaMe(page: Page): Promise<void> {
  await clickNav(page, '我的')
  await expect(page).toHaveURL('/me')
  await expect(
    page.getByRole('heading', { name: '我的', level: 1 }),
  ).toBeVisible()
  await page.getByRole('link', { name: '账号和数据' }).click()
  await expect(page).toHaveURL('/settings/account-data')
  await page.getByRole('link', { name: '账号与安全' }).click()
  await expect(page).toHaveURL('/settings/account')
  await expect(
    page.getByRole('heading', { name: '账号与安全', level: 1 }),
  ).toBeVisible()
}

/** 像真人一样点「我的 → 账号和数据 → 账号与安全 → 退出登录」。 */
export async function logoutViaMe(page: Page): Promise<void> {
  await gotoAccountSettingsViaMe(page)
  await page.getByRole('button', { name: '退出登录' }).click()
}

/** 离开展示页后先等今天页出现，再确认展示页自己的标题和内容都已卸载。 */
export async function expectHomeAfterLeavingDesign(page: Page): Promise<void> {
  await expect(page).toHaveURL('/')
  await expect(
    page.getByRole('heading', { name: '今天', level: 1 }),
  ).toBeVisible({ timeout: 15000 })
  await expect(
    page.getByRole('navigation', { name: '主导航' }),
  ).toBeVisible()
  await expect(
    page.getByRole('heading', { name: '小日子 · 组件展示页' }),
  ).toHaveCount(0)
  await expect(page.locator('#root [data-section]')).toHaveCount(0)
}

/** 模拟「未登录、且已完成第一次设置」，让首页稳定落在登录页。 */
export async function mockLoginOnly(page: Page): Promise<void> {
  await page.route('**/api/auth/me', (route) =>
    route.fulfill({
      status: 401,
      contentType: 'application/json',
      body: '{"error":{"code":"UNAUTHORIZED","message":"请先登录"}}',
    }),
  )
  await page.route('**/api/setup/status', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: '{"needed":false}',
    }),
  )
}

export async function trackFlowerImages(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const NativeImage = window.Image
    const images: HTMLImageElement[] = []
    ;(
      window as unknown as { __flowerImages: HTMLImageElement[] }
    ).__flowerImages = images
    window.Image = class extends NativeImage {
      constructor(width?: number, height?: number) {
        super(width, height)
        images.push(this)
      }
    } as typeof Image
  })
}

export async function waitForFlowerImages(page: Page): Promise<void> {
  await page.waitForFunction(
    () => {
      const images =
        (window as unknown as { __flowerImages?: HTMLImageElement[] })
          .__flowerImages ?? []
      const loaded = (name: string): boolean =>
        images.some(
          (img) =>
            img.src.includes(name) && img.complete && img.naturalWidth > 0,
        )
      return loaded('flowers-pink') && loaded('flowers-yellow')
    },
    undefined,
    { timeout: 15000 },
  )
}

export async function gotoHarness(page: Page, scenario: string): Promise<void> {
  await page.goto(`/tests/e2e/harness.html?case=${scenario}`)
  await expect(page.locator('#root .hd-paper')).toBeVisible({ timeout: 15000 })
}
