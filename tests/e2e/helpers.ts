/// <reference lib="dom" />
import { expect, type Page, type Route } from '@playwright/test'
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
  // 今天页的警告条也悄悄取；默认没有，避免旧测试打到真服务器拿 401。
  await page.route('**/api/alerts', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: '{"alerts":[]}',
    }),
  )
  // 今天页和学习页会取习惯；假登录的旧测试默认没有习惯。
  await page.route('**/api/habits**', (route) => {
    if (route.request().method() !== 'GET') {
      return route.fulfill({ status: 405, body: '' })
    }
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: '{"habits":[],"cards":{"left":0,"lastClaimDate":null}}',
    })
  })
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

// ===== 微信推送的假接口（只给推送相关的 E2E 测试用） =====

export interface FakePushRequest {
  method: string
  path: string
  body: unknown
}

export interface FakePushHttp {
  __fakeHttp: { status: number; body: unknown }
}

export interface FakePushNetworkError {
  __fakeNetworkError: true
}

export function fakePushHttp(
  status: number,
  body: unknown,
): FakePushHttp {
  return { __fakeHttp: { status, body } }
}

export function fakePushNetworkError(): FakePushNetworkError {
  return { __fakeNetworkError: true }
}

type FakePushHandler = (body: unknown) => unknown | Promise<unknown>

export interface FakePushHandlers {
  get?: FakePushHandler
  qr?: FakePushHandler
  check?: FakePushHandler
  hello?: FakePushHandler
  poll?: FakePushHandler
  bindServerchan?: FakePushHandler
  deleteClawbot?: FakePushHandler
  deleteServerchan?: FakePushHandler
  test?: FakePushHandler
}

export interface FakePushApi {
  state: {
    ready: boolean
    clawbot: {
      state: 'none' | 'ok' | 'paused' | 'broken'
      boundAt: string | null
      lastSpokeAt: string | null
      remaining: number
    }
    serverchan: {
      state: 'none' | 'ok' | 'broken'
      boundAt: string | null
      last4: string | null
    }
    assistant?: { state: 'ok' | 'paused' | 'failed' }
  }
  handlers: FakePushHandlers
  requests: FakePushRequest[]
  inflight: number
  maxInflight: number
}

function isFakeHttp(value: unknown): value is FakePushHttp {
  return (
    typeof value === 'object' &&
    value !== null &&
    '__fakeHttp' in value &&
    typeof (value as FakePushHttp).__fakeHttp === 'object' &&
    (value as FakePushHttp).__fakeHttp !== null
  )
}

function isFakeNetworkError(value: unknown): value is FakePushNetworkError {
  return (
    typeof value === 'object' &&
    value !== null &&
    '__fakeNetworkError' in value &&
    (value as FakePushNetworkError).__fakeNetworkError === true
  )
}

/**
 * 假的 /api/push**：记住状态和收到的请求，可以按需替换某一项。
 * 默认行为是「什么都没绑、扫码一直等着、发测试成功」。
 */
export async function mockPushApi(
  page: Page,
  initial: Partial<FakePushApi['state']> = {},
): Promise<FakePushApi> {
  const state: FakePushApi['state'] = {
    ready: initial.ready ?? true,
    clawbot: {
      state: initial.clawbot?.state ?? 'none',
      boundAt: initial.clawbot?.boundAt ?? null,
      lastSpokeAt: initial.clawbot?.lastSpokeAt ?? null,
      remaining: initial.clawbot?.remaining ?? 0,
    },
    serverchan: {
      state: initial.serverchan?.state ?? 'none',
      boundAt: initial.serverchan?.boundAt ?? null,
      last4: initial.serverchan?.last4 ?? null,
    },
  }
  if (initial.assistant) state.assistant = { state: initial.assistant.state }
  const api: FakePushApi = {
    state,
    handlers: {},
    requests: [],
    inflight: 0,
    maxInflight: 0,
  }
  let qrSeq = 0
  // 照服务器真的规矩：每个 pending 记着它是 qr 步骤还是 hello 步骤；
  // 拿 hello 的 pending 问 check、拿 qr 的 pending 问 hello，都算过期。
  const pendingSteps = new Map<string, 'qr' | 'hello'>()

  const rememberPending = (path: string, result: unknown): void => {
    if (
      result instanceof Response ||
      isFakeHttp(result) ||
      isFakeNetworkError(result)
    ) {
      return
    }
    if (typeof result !== 'object' || result === null) return
    const record = result as { status?: unknown; pending?: unknown }
    if (typeof record.pending !== 'string' || record.pending.length === 0) {
      return
    }
    if (path === '/api/push/clawbot/qr') {
      pendingSteps.set(record.pending, 'qr')
      return
    }
    if (path === '/api/push/clawbot/check') {
      if (record.status === 'hello') {
        pendingSteps.set(record.pending, 'hello')
      } else if (
        record.status === 'waiting' ||
        record.status === 'scanned' ||
        record.status === 'needCode' ||
        record.status === 'wrongCode'
      ) {
        pendingSteps.set(record.pending, 'qr')
      }
      return
    }
    if (path === '/api/push/clawbot/hello') {
      pendingSteps.set(record.pending, 'hello')
    }
  }

  const pendingStep = (body: unknown): 'qr' | 'hello' | null => {
    if (typeof body !== 'object' || body === null) return null
    const pending = (body as { pending?: unknown }).pending
    if (typeof pending !== 'string') return null
    return pendingSteps.get(pending) ?? null
  }

  const send = async (
    route: Route,
    result: unknown,
  ): Promise<void> => {
    try {
      if (result instanceof Response) {
        await route.fulfill({
          status: result.status,
          headers: { 'content-type': 'application/json' },
          body: await result.text(),
        })
        return
      }
      if (isFakeHttp(result)) {
        await route.fulfill({
          status: result.__fakeHttp.status,
          contentType: 'application/json',
          body: JSON.stringify(result.__fakeHttp.body),
        })
        return
      }
      if (isFakeNetworkError(result)) {
        await route.abort('failed')
        return
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(result),
      })
    } catch {
      // 浏览器把请求取消时（离开页面、切到后台），不再回应。
    }
  }

  await page.route('**/api/push**', async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    const path = url.pathname
    const method = request.method()
    let body: unknown = undefined
    if (method !== 'GET' && method !== 'HEAD') {
      try {
        body = request.postDataJSON()
      } catch {
        body = undefined
      }
    }
    api.requests.push({ method, path, body })
    api.inflight += 1
    api.maxInflight = Math.max(api.maxInflight, api.inflight)
    try {
      if (method === 'GET' && path === '/api/push') {
        const result = api.handlers.get
          ? await api.handlers.get(body)
          : api.state
        await send(route, result)
        return
      }
      if (method === 'POST' && path === '/api/push/clawbot/qr') {
        let result: unknown
        if (api.handlers.qr) {
          result = await api.handlers.qr(body)
        } else {
          qrSeq += 1
          result = {
            url: `https://weixin.qq.com/qr/fake-${qrSeq}`,
            pending: `FAKEPENDINGTOKENFORTEST${String(qrSeq).padStart(4, '0')}`,
            expiresAt: new Date(Date.now() + 5 * 60_000).toISOString(),
          }
        }
        rememberPending(path, result)
        await send(route, result)
        return
      }
      if (method === 'POST' && path === '/api/push/clawbot/check') {
        if (pendingStep(body) === 'hello') {
          await send(route, { status: 'expired' })
          return
        }
        const result = api.handlers.check
          ? await api.handlers.check(body)
          : {
              status: 'waiting',
              pending: (body as { pending?: string } | undefined)?.pending,
            }
        rememberPending(path, result)
        await send(route, result)
        return
      }
      if (method === 'POST' && path === '/api/push/clawbot/hello') {
        if (pendingStep(body) === 'qr') {
          await send(route, { status: 'expired' })
          return
        }
        const result = api.handlers.hello
          ? await api.handlers.hello(body)
          : {
              status: 'waiting',
              pending: (body as { pending?: string } | undefined)?.pending,
            }
        rememberPending(path, result)
        await send(route, result)
        return
      }
      if (method === 'POST' && path === '/api/push/clawbot/poll') {
        const result = api.handlers.poll
          ? await api.handlers.poll(body)
          : api.state
        await send(route, result)
        return
      }
      if (method === 'PUT' && path === '/api/push/serverchan') {
        let result: unknown
        if (api.handlers.bindServerchan) {
          result = await api.handlers.bindServerchan(body)
        } else {
          const key =
            (body as { sendKey?: string } | undefined)?.sendKey ?? ''
          api.state.serverchan = {
            state: 'ok',
            boundAt: new Date().toISOString(),
            last4: key.slice(-4) || null,
          }
          result = { push: api.state, result: 'sent' }
        }
        await send(route, result)
        return
      }
      if (method === 'DELETE' && path === '/api/push/clawbot') {
        let result: unknown
        if (api.handlers.deleteClawbot) {
          result = await api.handlers.deleteClawbot(body)
        } else {
          api.state.clawbot = {
            state: 'none',
            boundAt: null,
            lastSpokeAt: null,
            remaining: 0,
          }
          result = { push: api.state }
        }
        await send(route, result)
        return
      }
      if (method === 'DELETE' && path === '/api/push/serverchan') {
        let result: unknown
        if (api.handlers.deleteServerchan) {
          result = await api.handlers.deleteServerchan(body)
        } else {
          api.state.serverchan = {
            state: 'none',
            boundAt: null,
            last4: null,
          }
          result = { push: api.state }
        }
        await send(route, result)
        return
      }
      if (method === 'POST' && path === '/api/push/test') {
        let result: unknown
        if (api.handlers.test) {
          result = await api.handlers.test(body)
        } else {
          const via =
            api.state.clawbot.state === 'ok'
              ? 'clawbot'
              : api.state.serverchan.state === 'ok'
                ? 'serverchan'
                : null
          result = {
            result: via === null ? 'failed' : 'sent',
            via,
            fellBack: false,
            push: api.state,
          }
        }
        await send(route, result)
        return
      }
      await send(route, fakePushHttp(404, {
        error: { code: 'NOT_FOUND', message: '接口不存在' },
      }))
    } finally {
      api.inflight -= 1
    }
  })

  return api
}
