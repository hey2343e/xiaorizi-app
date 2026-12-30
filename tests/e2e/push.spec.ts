/// <reference lib="dom" />
import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import qrcode from 'qrcode-generator'
import {
  createFakePrefs,
  fakePushHttp,
  fakePushNetworkError,
  mockPrefsApi,
  mockPushApi,
} from './helpers.ts'
import type { FakePrefs, FakePushApi, FakePushRequest } from './helpers.ts'

const FIXED_NOW = new Date('2026-12-24T09:00:00+08:00')
const FIXED_NOW_MS = FIXED_NOW.getTime()
const BOUND_AT = '2026-12-24T02:00:00.000Z'
const OLD_BOUND_AT = '2025-12-24T02:00:00.000Z'
const FAKE_SENDKEY = 'SCTFAKEKEYFORTEST0000000001'
const FAKE_PENDING = 'FAKEPENDINGTOKENFORTEST0000000001'
const FAKE_QR_URL = 'https://weixin.qq.com/qr/fake-scan-check'
const TEN_NORMAL_BASE =
  '你回一句，它最多发你约 10 条。发完了，或大约一天没跟它说话，就可能收不到提醒，再回一句才能接着发。记得每天随手回一下'
const TEN_SPARE_BASE =
  '你回一句，它最多发你约 10 条。发完了，或大约一天没跟它说话，就先改用 Server酱 发，再回一句就换回来。记得每天随手回一下'
const TEN_NORMAL = `${TEN_NORMAL_BASE}，不想聊就发「/」`
const TEN_NORMAL_ALONE = `${TEN_NORMAL}。建议两种都绑上`
const TEN_SPARE = `${TEN_SPARE_BASE}，不想聊就发「/」`
const TEN_ASSISTANT_NORMAL = TEN_NORMAL_BASE
const TEN_ASSISTANT_NORMAL_ALONE = `${TEN_ASSISTANT_NORMAL}，建议两种都绑上`
const TEN_ASSISTANT_SPARE = TEN_SPARE_BASE
const UNBIND_CLAW_SPARE =
  '以后提醒只用 Server酱 发，免费的每天只有 5 条。设好的提醒都还在。'
const UNBIND_SC_SPARE =
  '以后就没有备用了，ClawBot 发不出去时，会收不到提醒。设好的提醒都还在。'

interface TestUser {
  username: string
  nickname: string
  role: 'admin' | 'user'
}

interface SetupResult {
  fake: FakePushApi
  prefs: FakePrefs
  setUser: (user: TestUser) => void
  consoleMessages: string[]
}

async function setupPush(
  page: Page,
  initial: Partial<FakePushApi['state']> = {},
  options: { user?: TestUser; withClock?: boolean } = {},
): Promise<SetupResult> {
  if (options.withClock !== false) {
    await page.clock.install({ time: FIXED_NOW })
  }
  const fake = await mockPushApi(page, initial)
  const fakePrefs = createFakePrefs()
  await mockPrefsApi(page, fakePrefs)
  let currentUser: TestUser = options.user ?? {
    username: 'xiaoman',
    nickname: '小满',
    role: 'user',
  }
  await page.route('**/api/auth/me', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        user: currentUser,
        prefs: fakePrefs.authPrefs(),
      }),
    }),
  )
  await page.route('**/api/auth/recovery-codes', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: '{"remaining":7}',
    }),
  )
  await page.route('**/api/auth/password', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: '{"ok":true}',
    }),
  )
  await page.route('**/api/auth/logout', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: '{"ok":true}',
    }),
  )
  await page.route('**/api/setup/status', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: '{"needed":false}',
    }),
  )
  const consoleMessages: string[] = []
  page.on('console', (message) => consoleMessages.push(message.text()))
  return {
    fake,
    prefs: fakePrefs,
    setUser: (user) => {
      currentUser = user
    },
    consoleMessages,
  }
}

function heading(page: Page, name: string) {
  return page.getByRole('heading', { name, level: 1 })
}

function requestCount(
  fake: FakePushApi,
  path: string,
  method?: string,
): number {
  return fake.requests.filter(
    (request) =>
      request.path === path &&
      (method === undefined || request.method === method),
  ).length
}

function requestsFor(
  fake: FakePushApi,
  path: string,
  method?: string,
): FakePushRequest[] {
  return fake.requests.filter(
    (request) =>
      request.path === path &&
      (method === undefined || request.method === method),
  )
}

interface FakeWechatCounts {
  qr: number
  check: number
  hello: number
  bound: number
  activeHello: number
}

interface FakeWechatBridge {
  confirm: () => void
  addMessage: (text: string) => void
  cancelActiveHello: () => number
  counts: () => FakeWechatCounts
  resetLogs: () => void
  storageEvents: () => Array<{ type: string; key: string; value: string | null }>
  historyCalls: () => string[]
  abortedHellos: () => number
}

/**
 * 假微信 + 假服务器：没消息时等满 38 秒才回空结果和新进度；
 * 进度是空的时候，只给请求开始以后的消息。
 */
async function installFakeWechat(
  page: Page,
  options: {
    waitMs?: number
    confirmed?: boolean
    messageOnHello?: { text: string; delayMs: number } | null
  } = {},
): Promise<void> {
  await page.addInitScript((opts) => {
    const pendingKey = 'xiaorizi:push:clawbot-pending'
    const storageEvents: Array<{
      type: string
      key: string
      value: string | null
    }> = []
    const originalSet = Storage.prototype.setItem
    const originalRemove = Storage.prototype.removeItem
    Storage.prototype.setItem = function (key, value) {
      if (key === pendingKey) {
        storageEvents.push({ type: 'set', key, value: String(value) })
      }
      return originalSet.call(this, key, value)
    }
    Storage.prototype.removeItem = function (key) {
      if (key === pendingKey) {
        storageEvents.push({ type: 'remove', key, value: null })
      }
      return originalRemove.call(this, key)
    }
    const historyCalls: string[] = []
    const originalGo = history.go.bind(history)
    history.go = (delta?: number) => {
      historyCalls.push(`go:${delta ?? 0}`)
      return originalGo(delta)
    }
    const originalBack = history.back.bind(history)
    history.back = () => {
      historyCalls.push('back')
      return originalBack()
    }

    const waitMs = opts.waitMs ?? 38_000
    let tokenSeq = 0
    let messageSeq = 0
    const qrPending = new Set<string>()
    const helloPending = new Map<string, string>()
    const progressSeq = new Map<string, number>()
    const messages: Array<{ seq: number; text: string }> = []
    interface ActiveHello {
      baselineSeq: number
      timer: number | null
      settled: boolean
      resolve: (value: unknown) => void
      reject: (reason: unknown) => void
    }
    const activeHello: ActiveHello[] = []
    let confirmed = opts.confirmed === true
    let messageOnHelloScheduled = false
    let qrCount = 0
    let checkCount = 0
    let helloCount = 0
    let boundCount = 0
    let abortedHelloCount = 0

    const boundPush = () => ({
      ready: true,
      clawbot: {
        state: 'ok',
        boundAt: new Date().toISOString(),
        lastSpokeAt: new Date().toISOString(),
        remaining: 10,
      },
      serverchan: { state: 'none', boundAt: null, last4: null },
    })
    const notBoundPush = () => ({
      ready: true,
      clawbot: {
        state: 'none',
        boundAt: null,
        lastSpokeAt: null,
        remaining: 0,
      },
      serverchan: { state: 'none', boundAt: null, last4: null },
    })
    const newProgress = (upToSeq: number): string => {
      const token = `progress-${++tokenSeq}`
      progressSeq.set(token, upToSeq)
      return token
    }
    const newHelloPending = (progress: string): string => {
      const pending = `hello-${++tokenSeq}`
      helloPending.set(pending, progress)
      return pending
    }
    const removeActive = (entry: ActiveHello): void => {
      const index = activeHello.indexOf(entry)
      if (index >= 0) activeHello.splice(index, 1)
    }
    const settleHello = (
      entry: ActiveHello,
      eligible: Array<{ seq: number; text: string }>,
    ): void => {
      if (entry.settled) return
      entry.settled = true
      if (entry.timer !== null) {
        clearTimeout(entry.timer)
        entry.timer = null
      }
      removeActive(entry)
      if (eligible.length > 0) {
        boundCount += 1
        entry.resolve({ status: 'bound', push: boundPush() })
        return
      }
      const progress = newProgress(entry.baselineSeq)
      const pending = newHelloPending(progress)
      entry.resolve({ status: 'waiting', pending })
    }
    const eligibleFor = (
      baselineSeq: number,
    ): Array<{ seq: number; text: string }> =>
      messages.filter((message) => message.seq > baselineSeq)

    const api: FakeWechatBridge = {
      confirm: () => {
        confirmed = true
      },
      addMessage: (text) => {
        messageSeq += 1
        messages.push({ seq: messageSeq, text })
        for (const entry of [...activeHello]) {
          const eligible = eligibleFor(entry.baselineSeq)
          if (eligible.length > 0) settleHello(entry, eligible)
        }
      },
      cancelActiveHello: () => {
        const entries = [...activeHello]
        for (const entry of entries) {
          if (entry.settled) continue
          entry.settled = true
          if (entry.timer !== null) {
            clearTimeout(entry.timer)
            entry.timer = null
          }
          removeActive(entry)
          entry.reject(new TypeError('Failed to fetch'))
        }
        return entries.length
      },
      counts: () => ({
        qr: qrCount,
        check: checkCount,
        hello: helloCount,
        bound: boundCount,
        activeHello: activeHello.length,
      }),
      resetLogs: () => {
        storageEvents.length = 0
        historyCalls.length = 0
      },
      storageEvents: () => [...storageEvents],
      historyCalls: () => [...historyCalls],
      abortedHellos: () => abortedHelloCount,
    }
    ;(
      window as unknown as { __fakeWechat: FakeWechatBridge }
    ).__fakeWechat = api

    const originalFetch = window.fetch.bind(window)
    window.fetch = async (input, init) => {
      const rawUrl =
        typeof input === 'string'
          ? input
          : input instanceof URL
            ? input.toString()
            : input.url
      const path = new URL(rawUrl, location.href).pathname
      const method = init?.method ?? 'GET'
      const reply = (body: unknown, status = 200): Response =>
        new Response(JSON.stringify(body), {
          status,
          headers: { 'content-type': 'application/json' },
        })
      if (path === '/api/push/clawbot/qr' && method === 'POST') {
        qrCount += 1
        const pending = `qr-${++tokenSeq}`
        qrPending.add(pending)
        return reply({
          url: `https://weixin.qq.com/qr/fake-wechat-${qrCount}`,
          pending,
          expiresAt: new Date(Date.now() + 60 * 60_000).toISOString(),
        })
      }
      if (path === '/api/push/clawbot/check' && method === 'POST') {
        checkCount += 1
        const body = JSON.parse(String(init?.body ?? '{}')) as {
          pending?: string
        }
        const pending = body.pending ?? ''
        if (!qrPending.has(pending)) return reply({ status: 'expired' })
        if (!confirmed) return reply({ status: 'waiting', pending })
        if (opts.messageOnHello && !messageOnHelloScheduled) {
          messageOnHelloScheduled = true
          const message = opts.messageOnHello
          window.setTimeout(() => api.addMessage(message.text), message.delayMs)
        }
        const helloToken = newHelloPending('')
        return reply({ status: 'hello', pending: helloToken })
      }
      if (path === '/api/push/clawbot/hello' && method === 'POST') {
        helloCount += 1
        const signal = init?.signal
        if (signal) {
          if (signal.aborted) {
            abortedHelloCount += 1
          } else {
            signal.addEventListener(
              'abort',
              () => {
                abortedHelloCount += 1
              },
              { once: true },
            )
          }
        }
        const body = JSON.parse(String(init?.body ?? '{}')) as {
          pending?: string
        }
        const pending = body.pending ?? ''
        const progress = helloPending.get(pending)
        if (progress === undefined) return reply({ status: 'expired' })
        const baselineSeq =
          progress === '' ? messageSeq : (progressSeq.get(progress) ?? 0)
        return await new Promise<unknown>((resolve, reject) => {
          const entry: ActiveHello = {
            baselineSeq,
            timer: null,
            settled: false,
            resolve,
            reject,
          }
          const eligible = eligibleFor(baselineSeq)
          if (eligible.length > 0) {
            settleHello(entry, eligible)
            return
          }
          activeHello.push(entry)
          entry.timer = window.setTimeout(
            () => settleHello(entry, []),
            waitMs,
          )
        }).then((result) => reply(result))
      }
      if (path === '/api/push' && method === 'GET') {
        return reply(boundCount > 0 ? boundPush() : notBoundPush())
      }
      return originalFetch(input, init)
    }
  }, options)
}

async function wechatCounts(page: Page): Promise<FakeWechatCounts> {
  return page.evaluate(() =>
    (
      window as unknown as {
        __fakeWechat: { counts: () => FakeWechatCounts }
      }
    ).__fakeWechat.counts(),
  )
}

async function setPageHidden(page: Page, hidden: boolean): Promise<void> {
  await page.evaluate((nextHidden) => {
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => (nextHidden ? 'hidden' : 'visible'),
    })
    document.dispatchEvent(new Event('visibilitychange'))
  }, hidden)
}

async function storedClawbotPending(page: Page): Promise<string | null> {
  return page.evaluate(() => {
    const raw = sessionStorage.getItem('xiaorizi:push:clawbot-pending')
    if (raw === null) return null
    try {
      const parsed = JSON.parse(raw) as { pending?: unknown }
      return typeof parsed.pending === 'string' ? parsed.pending : null
    } catch {
      return null
    }
  })
}

function mainRows(page: Page) {
  return page
    .locator('.hd-card--list')
    .filter({
      has: page.locator('.hd-row__title', {
        hasText: /^微信ClawBot$/,
      }),
    })
    .first()
    .locator('.hd-row')
}

function rowByTitle(page: Page, title: string) {
  return page
    .locator('.hd-row')
    .filter({
      has: page.locator('.hd-row__title', {
        hasText: new RegExp(`^${title}$`),
      }),
    })
    .first()
}

async function expectNoOverflow(page: Page): Promise<void> {
  const metrics = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
    bodyScrollWidth: document.body.scrollWidth,
  }))
  expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.clientWidth)
  expect(metrics.bodyScrollWidth).toBeLessThanOrEqual(metrics.clientWidth)
}

async function gotoPush(
  page: Page,
  path = '/settings/push',
  title = '微信推送',
): Promise<void> {
  await page.goto(path)
  await expect(heading(page, title)).toBeVisible({ timeout: 15000 })
}

function notBoundState(): Partial<FakePushApi['state']> {
  return {
    ready: true,
    clawbot: {
      state: 'none',
      boundAt: null,
      lastSpokeAt: null,
      remaining: 0,
    },
    serverchan: { state: 'none', boundAt: null, last4: null },
  }
}

test.describe('微信推送：组合文案与页面进出', () => {
  test('外面都没绑：两行文字、预览弹窗打开后才加载截图、预览可看', async ({
    page,
  }) => {
    await setupPush(page, notBoundState())
    const imageRequests: string[] = []
    page.on('request', (request) => {
      if (request.url().includes('/assets/')) imageRequests.push(request.url())
    })
    await gotoPush(page)
    await expect(page.locator('nav.hd-nav')).toHaveCount(0)
    await expect(
      page.getByText('先绑一种，提醒会发到你的微信', { exact: true }),
    ).toBeVisible()
    const rows = mainRows(page)
    await expect(rows).toHaveCount(2)
    await expect(rows.nth(0).locator('.hd-row__title')).toHaveText('微信ClawBot')
    await expect(rows.nth(0).locator('.hd-row__sub')).toHaveText(
      '扫码就行。收满约 10 条，或大约一天没跟它说话，就可能收不到，要随手回它一下，才能接着收',
    )
    await expect(rows.nth(0).locator('.hd-row__end')).toHaveText('')
    await expect(rows.nth(1).locator('.hd-row__title')).toHaveText('Server酱')
    await expect(rows.nth(1).locator('.hd-row__sub')).toHaveText(
      '免费每天 5 条，想多发要付费',
    )
    await expect(rows.nth(1).locator('.hd-row__end')).toHaveText('')
    await expect(
      page.getByText(
        '两种都绑更稳：ClawBot 发不出去时，自动改用 Server酱。',
        { exact: true },
      ),
    ).toBeVisible()
    expect(
      imageRequests.filter((url) => url.includes('wechat-list')),
    ).toHaveLength(0)

    const preview = rowByTitle(page, '在微信里长什么样')
    await preview.click()
    const dialog = page.getByRole('dialog', { name: '在微信里长这样' })
    await expect(dialog).toBeVisible()
    await expect(
      dialog.getByText(
        '像一个聊天的人。头像和名字可以自己改，图里是改过的',
        { exact: true },
      ),
    ).toBeVisible()
    await expect(
      dialog.getByText('收在「服务号」里，写着「方糖Connect」', {
        exact: true,
      }),
    ).toBeVisible()
    const image = dialog.locator('figure.hd-shot img')
    await expect(image).toHaveAttribute('width', '840')
    await expect(image).toHaveAttribute('height', '1867')
    await expect
      .poll(() =>
        imageRequests.filter((url) => url.includes('wechat-list')).length,
      )
      .toBeGreaterThan(0)
    await dialog.getByRole('button', { name: '看好了' }).click()
    await expect(dialog).toHaveCount(0)
  })

  test('没绑点行进扫码/填 SendKey；打开 /clawbot 自动去扫码；返回是上一层', async ({
    page,
  }) => {
    const setup = await setupPush(page, notBoundState())
    await gotoPush(page)
    await mainRows(page).nth(0).click()
    await expect(page).toHaveURL('/settings/push/clawbot/bind')
    await expect(heading(page, '绑定微信')).toBeVisible()
    await expect
      .poll(() => requestCount(setup.fake, '/api/push/clawbot/qr', 'POST'))
      .toBe(1)
    await expect(
      page.getByText('连好以后，这里会自己变', { exact: true }),
    ).toBeVisible()
    await expect(
      page.getByRole('button', { name: '复制链接' }),
    ).toBeVisible()
    await page.getByRole('button', { name: '返回微信推送' }).click()
    await expect(page).toHaveURL('/settings/push')
    await expect(heading(page, '微信推送')).toBeVisible()

    await mainRows(page).nth(1).click()
    await expect(page).toHaveURL('/settings/push/serverchan/bind')
    await expect(heading(page, 'Server酱')).toBeVisible()
    await expect(page.getByLabel('SendKey', { exact: true })).toBeVisible()
    await page.getByRole('button', { name: '返回微信推送' }).click()
    await expect(page).toHaveURL('/settings/push')

    // 没绑的人直接打开 /clawbot：自动转到扫码页，返回不再回 /clawbot。
    await page.goto('/settings/push/clawbot')
    await expect(page).toHaveURL('/settings/push/clawbot/bind')
    await expect(heading(page, '绑定微信')).toBeVisible()
    await page.getByRole('button', { name: '返回微信推送' }).click()
    await expect(page).toHaveURL('/settings/push')
  })

  test('五个地址都能直接打开；绑过的点进行自己的页面', async ({ page }) => {
    await setupPush(page, {
      ready: true,
      clawbot: {
        state: 'ok',
        boundAt: BOUND_AT,
        lastSpokeAt: null,
        remaining: 10,
      },
      serverchan: { state: 'ok', boundAt: BOUND_AT, last4: 'x7Kd' },
    })
    for (const [path, title] of [
      ['/settings/push', '微信推送'],
      ['/settings/push/clawbot', '微信ClawBot'],
      ['/settings/push/serverchan', 'Server酱'],
      ['/settings/push/clawbot/bind', '绑定微信'],
      ['/settings/push/serverchan/bind', 'Server酱'],
    ] as const) {
      await gotoPush(page, path, title)
      await expect(page.locator('.hd-paper')).toBeVisible()
    }
    await gotoPush(page)
    await mainRows(page).nth(0).click()
    await expect(page).toHaveURL('/settings/push/clawbot')
    await expect(heading(page, '微信ClawBot')).toBeVisible()
    await page.getByRole('button', { name: '返回微信推送' }).click()
    await expect(page).toHaveURL('/settings/push')
    await mainRows(page).nth(1).click()
    await expect(page).toHaveURL('/settings/push/serverchan')
    await expect(heading(page, 'Server酱')).toBeVisible()
  })

  test('没绑时直接打开 /clawbot 或 /serverchan，自动转过去后返回用 replace 回微信推送', async ({
    page,
  }) => {
    await setupPush(page, notBoundState())
    for (const [path, title] of [
      ['/settings/push/clawbot', '绑定微信'],
      ['/settings/push/serverchan', 'Server酱'],
    ] as const) {
      await page.goto('/settings/reminders')
      await expect(heading(page, '提醒')).toBeVisible({ timeout: 15000 })
      await page.evaluate(() => sessionStorage.clear())
      await page.goto(path)
      await expect(page).toHaveURL(`${path}/bind`)
      await expect(heading(page, title)).toBeVisible({ timeout: 15000 })
      await page.getByRole('button', { name: '返回微信推送' }).click()
      await expect(page).toHaveURL('/settings/push')
      await expect(heading(page, '微信推送')).toBeVisible()
      await expect(page.locator('.hd-paper')).toBeVisible()
      // 替换掉的是绑定页那条记录，再按返回回到「提醒」，不是空白页。
      await page.goBack()
      await expect(page).toHaveURL('/settings/reminders')
      await expect(heading(page, '提醒')).toBeVisible()
    }
  })

  test('12 格组合外面那一页的提示、两行、按钮、10 条提示都对', async ({
    page,
  }) => {
    test.setTimeout(90000)
    const setup = await setupPush(page, notBoundState())
    type ClawState = 'none' | 'ok' | 'paused' | 'broken'
    type ScState = 'none' | 'ok' | 'broken'
    interface Expected {
      claw: ClawState
      sc: ScState
      alert: { tone: string; text: string } | null
      clawSub: string
      clawEnd: string
      scSub: string
      scEnd: string
      action: string | null
      note: boolean
      ten: string | null
      unbound: boolean
    }
    const unboundClaw =
      '扫码就行。收满约 10 条，或大约一天没跟它说话，就可能收不到，要随手回它一下，才能接着收'
    const boundClaw =
      '扫码就行。绑上以后平时用它发，发不出去再用 Server酱'
    const unboundSc = '免费每天 5 条，想多发要付费'
    const boundSc =
      '绑上它当备用，ClawBot 发不出去时自动改用它。免费每天 5 条'
    const expected: Expected[] = [
      {
        claw: 'none',
        sc: 'none',
        alert: null,
        clawSub: unboundClaw,
        clawEnd: '',
        scSub: unboundSc,
        scEnd: '',
        action: null,
        note: false,
        ten: null,
        unbound: true,
      },
      {
        claw: 'none',
        sc: 'ok',
        alert: null,
        clawSub: boundClaw,
        clawEnd: '没绑',
        scSub: 'SendKey 最后 4 位是 x7Kd',
        scEnd: '在用',
        action: '发一条测试',
        note: false,
        ten: null,
        unbound: false,
      },
      {
        claw: 'none',
        sc: 'broken',
        alert: { tone: '', text: 'SendKey 用不了了，提醒发不出去' },
        clawSub: boundClaw,
        clawEnd: '没绑',
        scSub: '要重新填一次 SendKey',
        scEnd: '用不了了',
        action: '重新填 SendKey',
        note: true,
        ten: null,
        unbound: false,
      },
      {
        claw: 'ok',
        sc: 'none',
        alert: null,
        clawSub: '12月24日绑的',
        clawEnd: '在用',
        scSub: boundSc,
        scEnd: '没绑',
        action: '发一条测试',
        note: false,
        ten: TEN_NORMAL_ALONE,
        unbound: false,
      },
      {
        claw: 'ok',
        sc: 'ok',
        alert: null,
        clawSub: '平时用它发',
        clawEnd: '在用',
        scSub: 'ClawBot 发不出去时，自动改用它',
        scEnd: '备用',
        action: '发一条测试',
        note: false,
        ten: TEN_SPARE,
        unbound: false,
      },
      {
        claw: 'ok',
        sc: 'broken',
        alert: {
          tone: 'warning',
          text: '提醒照常发，但备用的 Server酱 用不了了',
        },
        clawSub: '平时用它发',
        clawEnd: '在用',
        scSub: '要重新填一次 SendKey',
        scEnd: '用不了了',
        action: '重新填 SendKey',
        note: true,
        ten: null,
        unbound: false,
      },
      {
        claw: 'paused',
        sc: 'none',
        alert: { tone: 'warning', text: '提醒停了，去微信里说一句就好' },
        clawSub: '跟它说一句就好',
        clawEnd: '停了',
        scSub: boundSc,
        scEnd: '没绑',
        action: null,
        note: false,
        ten: TEN_NORMAL_ALONE,
        unbound: false,
      },
      {
        claw: 'paused',
        sc: 'ok',
        alert: {
          tone: 'info',
          text: 'ClawBot 发不出去，先改用 Server酱 发。它收到你的消息，恢复以后会换回来',
        },
        clawSub: '跟它说一句就好',
        clawEnd: '停了',
        scSub: 'ClawBot 发不出去时，自动改用它',
        scEnd: '在用',
        action: null,
        note: false,
        ten: TEN_SPARE,
        unbound: false,
      },
      {
        claw: 'paused',
        sc: 'broken',
        alert: { tone: 'warning', text: '提醒停了，去微信里说一句就好' },
        clawSub: '跟它说一句就好',
        clawEnd: '停了',
        scSub: '要重新填一次 SendKey',
        scEnd: '用不了了',
        action: null,
        note: false,
        ten: TEN_NORMAL,
        unbound: false,
      },
      {
        claw: 'broken',
        sc: 'none',
        alert: { tone: '', text: '微信断开了，提醒发不出去' },
        clawSub: '要重新绑一次',
        clawEnd: '断开了',
        scSub: boundSc,
        scEnd: '没绑',
        action: '重新绑定',
        note: true,
        ten: null,
        unbound: false,
      },
      {
        claw: 'broken',
        sc: 'ok',
        alert: {
          tone: 'info',
          text: 'ClawBot 断开了，先改用 Server酱 发。重新绑好以后会换回来',
        },
        clawSub: '要重新绑一次',
        clawEnd: '断开了',
        scSub: 'ClawBot 发不出去时，自动改用它',
        scEnd: '在用',
        action: '重新绑定',
        note: true,
        ten: null,
        unbound: false,
      },
      {
        claw: 'broken',
        sc: 'broken',
        alert: { tone: '', text: '两种都用不了了，提醒发不出去' },
        clawSub: '要重新绑一次',
        clawEnd: '断开了',
        scSub: '要重新填一次 SendKey',
        scEnd: '用不了了',
        action: '重新绑定',
        note: true,
        ten: null,
        unbound: false,
      },
    ]

    for (const item of expected) {
      setup.fake.state.clawbot = {
        state: item.claw,
        boundAt: item.claw === 'none' ? null : BOUND_AT,
        lastSpokeAt: null,
        remaining: 10,
      }
      setup.fake.state.serverchan = {
        state: item.sc,
        boundAt: item.sc === 'none' ? null : BOUND_AT,
        last4: item.sc === 'none' ? null : 'x7Kd',
      }
      await gotoPush(page)
      const rows = mainRows(page)
      await expect(rows).toHaveCount(2)
      await expect(rows.nth(0).locator('.hd-row__sub')).toHaveText(
        item.clawSub,
      )
      await expect(rows.nth(0).locator('.hd-row__end')).toHaveText(
        item.clawEnd,
      )
      await expect(rows.nth(1).locator('.hd-row__sub')).toHaveText(
        item.scSub,
      )
      await expect(rows.nth(1).locator('.hd-row__end')).toHaveText(
        item.scEnd,
      )
      if (item.alert) {
        const alert = page.locator('.hd-alert').filter({
          hasText: item.alert.text,
        })
        await expect(alert).toHaveCount(1)
        if (item.alert.tone) {
          await expect(alert).toHaveAttribute(
            'data-tone',
            item.alert.tone,
          )
        } else {
          await expect(alert).not.toHaveAttribute('data-tone', /.*/)
        }
      }
      if (item.ten) {
        await expect(
          page.locator('.hd-alert').filter({ hasText: item.ten }),
        ).toHaveCount(1)
      } else {
        await expect(
          page.locator('.hd-alert').filter({ hasText: TEN_NORMAL }),
        ).toHaveCount(0)
        await expect(
          page.locator('.hd-alert').filter({ hasText: TEN_SPARE }),
        ).toHaveCount(0)
      }
      if (item.action) {
        await expect(
          page.getByRole('button', { name: item.action, exact: true }),
        ).toBeVisible()
      } else {
        for (const name of ['发一条测试', '重新绑定', '重新填 SendKey']) {
          await expect(
            page.getByRole('button', { name, exact: true }),
          ).toHaveCount(0)
        }
      }
      await expect(
        page.getByText('设好的提醒都还在', { exact: true }),
      ).toHaveCount(item.note ? 1 : 0)
      await expect(
        page.getByText(
          '先绑一种，提醒会发到你的微信',
          { exact: true },
        ),
      ).toHaveCount(item.unbound ? 1 : 0)
      await expect(
        rowByTitle(page, '在微信里长什么样'),
      ).toHaveCount(item.unbound ? 1 : 0)
    }
  })

  test('提醒页右边 12 格写法；没取到就空着、不挡别的行', async ({
    page,
  }) => {
    const setup = await setupPush(page, notBoundState())
    type ClawState = 'none' | 'ok' | 'paused' | 'broken'
    type ScState = 'none' | 'ok' | 'broken'
    const tags: Array<[ClawState, ScState, string]> = [
      ['none', 'none', '还没绑定'],
      ['none', 'ok', '已绑定'],
      ['none', 'broken', '要重新填'],
      ['ok', 'none', '已绑定'],
      ['ok', 'ok', '已绑定'],
      ['ok', 'broken', '备用的要重新填'],
      ['paused', 'none', '要说句话'],
      ['paused', 'ok', '先用 Server酱'],
      ['paused', 'broken', '要说句话'],
      ['broken', 'none', '断开了'],
      ['broken', 'ok', '先用 Server酱'],
      ['broken', 'broken', '断开了'],
    ]
    for (const [clawState, scState, label] of tags) {
      setup.fake.state.clawbot = {
        state: clawState,
        boundAt: clawState === 'none' ? null : BOUND_AT,
        lastSpokeAt: null,
        remaining: 10,
      }
      setup.fake.state.serverchan = {
        state: scState,
        boundAt: scState === 'none' ? null : BOUND_AT,
        last4: scState === 'none' ? null : 'x7Kd',
      }
      await page.goto('/settings/reminders')
      await expect(heading(page, '提醒')).toBeVisible({ timeout: 15000 })
      const pushRow = rowByTitle(page, '微信推送')
      await expect(pushRow.locator('.hd-row__end')).toHaveText(label, {
        timeout: 5000,
      })
    }

    // 取不到时右边保持空，不写「还没绑定」，也不影响下面别的行。
    setup.fake.handlers.get = () =>
      fakePushHttp(500, {
        error: { code: 'ERROR', message: '服务器开小差了' },
      })
    await page.goto('/settings/reminders')
    await expect(heading(page, '提醒')).toBeVisible({ timeout: 15000 })
    const pushRow = rowByTitle(page, '微信推送')
    await expect(pushRow).toBeVisible()
    await page.waitForTimeout(300)
    await expect(pushRow.locator('.hd-row__end')).toHaveText('')
    await expect(page.getByText('还没绑定', { exact: true })).toHaveCount(0)
    const notifications = rowByTitle(page, '消息提醒')
    await expect(notifications).toBeVisible()
    await notifications.click()
    await expect(page).toHaveURL('/settings/notifications')
  })

  test('绑定日期按北京时间，不今年带上年份', async ({ page }) => {
    const setup = await setupPush(page, {
      ready: true,
      clawbot: {
        state: 'ok',
        boundAt: OLD_BOUND_AT,
        lastSpokeAt: null,
        remaining: 10,
      },
      serverchan: { state: 'none', boundAt: null, last4: null },
    })
    await gotoPush(page)
    const rows = mainRows(page)
    await expect(rows.nth(0).locator('.hd-row__sub')).toHaveText(
      '2025年12月24日绑的',
    )
    setup.fake.state.clawbot.boundAt = BOUND_AT
    await gotoPush(page)
    await expect(mainRows(page).nth(0).locator('.hd-row__sub')).toHaveText(
      '12月24日绑的',
    )
  })
})

test.describe('微信推送：扫码绑定', () => {
  test('从没绑到扫码：自动换新、扫到了、要数字、填错、确认、说话、绑好', async ({
    page,
  }) => {
    const setup = await setupPush(page, notBoundState())
    let qrSeq = 0
    setup.fake.handlers.qr = () => {
      qrSeq += 1
      return {
        url: `https://weixin.qq.com/qr/fake-${qrSeq}`,
        pending: `FAKEPENDINGTOKENFORTEST00000${qrSeq}`,
        expiresAt: new Date(FIXED_NOW_MS + 60 * 60_000).toISOString(),
      }
    }
    const checkSequence = [
      { status: 'expired' },
      {
        status: 'waiting',
        pending: 'FAKEPENDINGTOKENFORTEST000002',
      },
      {
        status: 'scanned',
        pending: 'FAKEPENDINGTOKENFORTEST000002',
      },
      {
        status: 'needCode',
        pending: 'FAKEPENDINGTOKENFORTEST000002',
      },
    ]
    let codeAttempts = 0
    setup.fake.handlers.check = (body) => {
      const payload = body as { pending: string; code?: string }
      if (payload.code !== undefined) {
        codeAttempts += 1
        return codeAttempts === 1
          ? {
              status: 'wrongCode',
              pending: 'FAKEPENDINGTOKENFORTEST000002',
            }
          : {
              status: 'hello',
              pending: 'FAKEPENDINGTOKENFORTEST000003',
            }
      }
      return (
        checkSequence.shift() ?? {
          status: 'waiting',
          pending: payload.pending,
        }
      )
    }
    let helloAttempts = 0
    const boundPush = {
      ready: true,
      clawbot: {
        state: 'ok' as const,
        boundAt: BOUND_AT,
        lastSpokeAt: null,
        remaining: 10,
      },
      serverchan: { state: 'none' as const, boundAt: null, last4: null },
    }
    setup.fake.handlers.hello = (body) => {
      helloAttempts += 1
      if (helloAttempts === 1) {
        return {
          status: 'waiting',
          pending: (body as { pending: string }).pending,
        }
      }
      return { status: 'bound', push: boundPush }
    }

    await gotoPush(page)
    await mainRows(page).nth(0).click()
    await expect(page).toHaveURL('/settings/push/clawbot/bind')
    await expect(heading(page, '绑定微信')).toBeVisible()

    // 第一次 check 说 expired，自动换新，不显「过期了」。
    await expect
      .poll(() => requestCount(setup.fake, '/api/push/clawbot/qr', 'POST'))
      .toBe(2)
    await expect(
      page.getByRole('button', { name: '复制链接' }),
    ).toBeVisible()
    await expect(page.getByText('链接过期了', { exact: true })).toHaveCount(0)
    await expect(page.getByText('这张过期了', { exact: true })).toHaveCount(0)
    await expect
      .poll(() => requestCount(setup.fake, '/api/push/clawbot/check', 'POST'))
      .toBeGreaterThanOrEqual(3)

    // 扫到了。
    await expect(
      page.getByText('扫到了，在微信里点确认', { exact: true }),
    ).toBeVisible({ timeout: 5000 })
    await expect(
      page.getByText('连好以后，这里会自己变', { exact: true }),
    ).toBeVisible()

    // 要填数字；填数字时不在背后换二维码、不再问 check。
    const input = page.getByLabel('微信上显示的数字', { exact: true })
    await expect(input).toBeVisible({ timeout: 5000 })
    const checkCountBeforeCode = requestCount(
      setup.fake,
      '/api/push/clawbot/check',
      'POST',
    )
    await page.clock.fastForward(5000)
    expect(
      requestCount(setup.fake, '/api/push/clawbot/check', 'POST'),
    ).toBe(checkCountBeforeCode)
    expect(
      requestCount(setup.fake, '/api/push/clawbot/qr', 'POST'),
    ).toBe(2)
    await expect(input).toHaveAccessibleDescription(
      '看一眼微信，把数字填到这里',
    )

    // 填错：焦点回到输入框，不重新扫码。
    await input.fill('000000')
    await page.getByRole('button', { name: '填好了' }).click()
    await expect(page.getByText('数字不对', { exact: true })).toBeVisible()
    await expect(input).toBeFocused()
    expect(codeAttempts).toBe(1)
    expect(
      requestCount(setup.fake, '/api/push/clawbot/qr', 'POST'),
    ).toBe(2)

    // 填对：到差一句话，标题变回微信推送。
    await input.fill('abc123456')
    await expect(input).toHaveValue('123456')
    await page.getByRole('button', { name: '填好了' }).click()
    await expect(heading(page, '微信推送')).toBeVisible()
    await expect(
      page.getByText('连上了，还差一句话', { exact: true }),
    ).toBeVisible()
    await expect(page).toHaveURL('/settings/push/clawbot/bind')
    await expect(
      page.getByText('打开微信里的「微信ClawBot」', { exact: true }),
    ).toBeVisible()
    await expect(
      page.getByText('跟它说一句「你好」', { exact: true }),
    ).toBeVisible()
    await expect(
      page.getByText('它收到了，才能给你发提醒', { exact: true }),
    ).toBeVisible()
    await expect(
      page.getByText(TEN_NORMAL_ALONE, { exact: true }),
    ).toBeVisible()
    await expect(
      page.getByText('说完以后，这里会自己变', { exact: true }),
    ).toBeVisible()

    // 说了一句话，绑好，回到外面。
    await expect
      .poll(() => requestCount(setup.fake, '/api/push/clawbot/hello', 'POST'))
      .toBeGreaterThanOrEqual(1)
    await page.clock.fastForward(1200)
    await expect(page).toHaveURL('/settings/push', { timeout: 5000 })
    await expect(heading(page, '微信推送')).toBeVisible()
    const rows = mainRows(page)
    await expect(rows.nth(0).locator('.hd-row__sub')).toHaveText(
      '12月24日绑的',
    )
    await expect(rows.nth(0).locator('.hd-row__end')).toHaveText('在用')
    await expect(
      page.getByRole('button', { name: '发一条测试' }),
    ).toBeVisible()
    await expect(page.getByText(TEN_NORMAL_ALONE, { exact: true })).toBeVisible()
    await expect(heading(page, '绑定微信')).toHaveCount(0)

    // pending 删掉了；网址、localStorage、console 里没有假令牌。
    const storageDump = await page.evaluate(() => ({
      session: Object.values(sessionStorage),
      local: Object.values(localStorage),
      href: location.href,
    }))
    expect(storageDump.session.join('|')).not.toContain('FAKEPENDINGTOKEN')
    expect(storageDump.local.join('|')).not.toContain('FAKEPENDINGTOKEN')
    expect(storageDump.local.join('|')).not.toContain(FAKE_SENDKEY)
    expect(storageDump.href).not.toContain('FAKEPENDINGTOKEN')
    for (const message of setup.consoleMessages) {
      expect(message).not.toContain('FAKEPENDINGTOKEN')
      expect(message).not.toContain(FAKE_SENDKEY)
    }
    await page.getByRole('button', { name: '返回提醒' }).click()
    await expect(page).toHaveURL('/settings/reminders')
    await expect(heading(page, '提醒')).toBeVisible()
    await page.goBack()
    await expect(page).not.toHaveURL('/settings/push/clawbot/bind')
  })

  test('新码在同一拍里回来，轮询也会跟着重跑查新码', async ({ page }) => {
    await setupPush(page, notBoundState())
    await page.addInitScript(() => {
      const state = {
        qrCount: 0,
        checkPending: [] as string[],
        expiredOnce: false,
      }
      ;(
        window as unknown as { __qrRace: typeof state }
      ).__qrRace = state
      const original = window.fetch.bind(window)
      window.fetch = async (input, init) => {
        const url =
          typeof input === 'string'
            ? input
            : input instanceof URL
              ? input.toString()
              : input.url
        const path = new URL(url, location.href).pathname
        const method = init?.method ?? 'GET'
        const reply = (body: unknown): Response =>
          new Response(JSON.stringify(body), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          })
        if (path === '/api/push/clawbot/qr' && method === 'POST') {
          state.qrCount += 1
          const n = state.qrCount
          return reply({
            url: `https://weixin.qq.com/qr/fake-race-${n}`,
            pending: `FAKEPENDINGRACE${n}`,
            expiresAt: new Date(Date.now() + 60 * 60_000).toISOString(),
          })
        }
        if (path === '/api/push/clawbot/check' && method === 'POST') {
          const body = JSON.parse(String(init?.body ?? '{}')) as {
            pending?: string
          }
          const pending = body.pending ?? ''
          state.checkPending.push(pending)
          if (pending === 'FAKEPENDINGRACE1' && !state.expiredOnce) {
            state.expiredOnce = true
            return reply({ status: 'expired' })
          }
          return reply({ status: 'waiting', pending })
        }
        return original(input, init)
      }
    })
    await page.goto('/settings/push/clawbot/bind')
    await expect(
      page.getByRole('heading', { name: '绑定微信', level: 1 }),
    ).toBeVisible({ timeout: 15000 })
    await expect
      .poll(() =>
        page.evaluate(
          () =>
            (window as unknown as { __qrRace: { qrCount: number } }).__qrRace
              .qrCount,
        ),
      )
      .toBe(2)
    await page.clock.fastForward(1500)
    const checked = await page.evaluate(
      () =>
        (window as unknown as { __qrRace: { checkPending: string[] } })
          .__qrRace.checkPending,
    )
    expect(checked).toContain('FAKEPENDINGRACE2')
  })

  test('过期自动换新最多 3 次，换满才写过期；手动换一张重新开始', async ({
    page,
  }) => {
    const setup = await setupPush(page, notBoundState())
    let qrSeq = 0
    setup.fake.handlers.qr = () => {
      qrSeq += 1
      return {
        url: `https://weixin.qq.com/qr/fake-expire-${qrSeq}`,
        pending: `FAKEPENDINGEXPIRED${qrSeq}`,
        expiresAt: new Date(FIXED_NOW_MS + 60 * 60_000).toISOString(),
      }
    }
    setup.fake.handlers.check = () => ({ status: 'expired' })
    await page.goto('/settings/push/clawbot/bind')
    await expect(heading(page, '绑定微信')).toBeVisible({
      timeout: 15000,
    })
    const expiredText = page.getByText('链接过期了', { exact: true })
    await expect(expiredText).toBeVisible({ timeout: 5000 })
    expect(
      requestCount(setup.fake, '/api/push/clawbot/qr', 'POST'),
    ).toBe(4)
    expect(
      requestCount(setup.fake, '/api/push/clawbot/check', 'POST'),
    ).toBe(4)
    expect(
      await page.evaluate(() => Object.values(sessionStorage).join('|')),
    ).not.toContain('FAKEPENDINGEXPIRED')
    await expect(
      page.getByRole('button', { name: '换一个' }),
    ).toBeVisible()

    // 在另一台：过期的码变淡，盖一行「这张过期了」和「换一张」。
    await page.getByRole('radio', { name: '在另一台' }).click()
    await expect(page.locator('.hd-qr[data-old]')).toBeVisible()
    await expect(
      page.getByText('这张过期了', { exact: true }),
    ).toBeVisible()
    setup.fake.handlers.check = (body) => ({
      status: 'waiting',
      pending: (body as { pending: string }).pending,
    })
    await page.getByRole('button', { name: '换一张' }).click()
    await expect
      .poll(() => requestCount(setup.fake, '/api/push/clawbot/qr', 'POST'))
      .toBe(5)
    await expect(
      page.getByText('用微信扫一扫，再点确认', { exact: true }),
    ).toBeVisible()
    await expect(page.locator('.hd-qr[data-old]')).toHaveCount(0)
    await expect(page.getByText('这张过期了', { exact: true })).toHaveCount(0)
    await expect(page.locator('.hd-qr svg')).toBeVisible()
  })

  test('二维码到期时间到了也自动换新', async ({ page }) => {
    const setup = await setupPush(page, notBoundState())
    let qrSeq = 0
    setup.fake.handlers.qr = () => {
      qrSeq += 1
      return {
        url: `https://weixin.qq.com/qr/fake-timed-${qrSeq}`,
        pending: `FAKEPENDINGTIMED${qrSeq}`,
        expiresAt: new Date(
          FIXED_NOW_MS + (qrSeq === 1 ? 5000 : 60 * 60_000),
        ).toISOString(),
      }
    }
    setup.fake.handlers.check = (body) => ({
      status: 'waiting',
      pending: (body as { pending: string }).pending,
    })
    await page.goto('/settings/push/clawbot/bind')
    await expect(heading(page, '绑定微信')).toBeVisible({
      timeout: 15000,
    })
    await expect
      .poll(() => requestCount(setup.fake, '/api/push/clawbot/check', 'POST'))
      .toBeGreaterThanOrEqual(1)
    await page.clock.fastForward(6000)
    await expect
      .poll(() => requestCount(setup.fake, '/api/push/clawbot/qr', 'POST'))
      .toBe(2)
    await expect(page.getByText('链接过期了', { exact: true })).toHaveCount(0)
  })

  test('连着 3 次没连上才出错，重试接着用现在的 pending', async ({
    page,
  }) => {
    const setup = await setupPush(page, notBoundState())
    setup.fake.handlers.qr = () => ({
      url: FAKE_QR_URL,
      pending: FAKE_PENDING,
      expiresAt: new Date(FIXED_NOW_MS + 60 * 60_000).toISOString(),
    })
    let calls = 0
    setup.fake.handlers.check = (body) => {
      calls += 1
      if (calls === 1) return { status: 'failed' }
      if (calls === 2) return fakePushNetworkError()
      if (calls === 3) return { status: 'failed' }
      return {
        status: 'waiting',
        pending: (body as { pending: string }).pending,
      }
    }
    await page.goto('/settings/push/clawbot/bind')
    await expect(heading(page, '绑定微信')).toBeVisible({
      timeout: 15000,
    })
    const errorText = page.getByText('没连上，点重试接着来', { exact: true })
    await expect(errorText).toHaveCount(0)
    await expect(errorText).toBeVisible({ timeout: 6000 })
    expect(
      requestCount(setup.fake, '/api/push/clawbot/qr', 'POST'),
    ).toBe(1)
    expect(
      requestCount(setup.fake, '/api/push/clawbot/check', 'POST'),
    ).toBe(3)
    await expect(page.getByText('链接过期了', { exact: true })).toHaveCount(0)
    await expect(
      page.getByRole('button', { name: '重试', exact: true }),
    ).toBeVisible()

    await page.getByRole('button', { name: '重试', exact: true }).click()
    await expect
      .poll(() => requestCount(setup.fake, '/api/push/clawbot/check', 'POST'))
      .toBe(4)
    const checks = requestsFor(
      setup.fake,
      '/api/push/clawbot/check',
      'POST',
    )
    expect(checks[checks.length - 1]?.body).toEqual({
      pending: FAKE_PENDING,
    })
    expect(
      requestCount(setup.fake, '/api/push/clawbot/qr', 'POST'),
    ).toBe(1)
    await expect(errorText).toHaveCount(0)
    await expect(
      page.getByText('连好以后，这里会自己变', { exact: true }),
    ).toBeVisible()
  })

  test('前 2 次在台前失败、第 3 次在后台回来失败：不算次数，按后台越等越久', async ({
    page,
  }) => {
    const setup = await setupPush(page, notBoundState())
    setup.fake.handlers.qr = () => ({
      url: FAKE_QR_URL,
      pending: FAKE_PENDING,
      expiresAt: new Date(FIXED_NOW_MS + 60 * 60_000).toISOString(),
    })
    let releaseThird = (): void => undefined
    const thirdGate = new Promise<void>((resolve) => {
      releaseThird = resolve
    })
    let calls = 0
    setup.fake.handlers.check = async () => {
      calls += 1
      if (calls === 3) await thirdGate
      return { status: 'failed' }
    }
    const errorText = page.getByText('没连上，点重试接着来', {
      exact: true,
    })
    await page.goto('/settings/push/clawbot/bind')
    await expect(heading(page, '绑定微信')).toBeVisible({ timeout: 15000 })
    await expect.poll(() => calls).toBe(3)
    await expect(errorText).toHaveCount(0)
    // 取时间到 pauseAt 之间页面时钟还会往前走，往后放一点，避免 Cannot fast-forward to the past
    await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 500)

    // 第 3 次请求还在路上时切到后台，它在后台回失败：不算进台前那 3 次。
    await setPageHidden(page, true)
    releaseThird()
    await expect
      .poll(() => requestCount(setup.fake, '/api/push/clawbot/check', 'POST'))
      .toBe(3)
    await page.waitForTimeout(20)
    await expect(errorText).toHaveCount(0)

    // 后台失败：等 1 秒再试；再失败等 2 秒；再失败等 5 秒。
    await page.clock.runFor(999)
    await page.waitForTimeout(20)
    expect(
      requestCount(setup.fake, '/api/push/clawbot/check', 'POST'),
    ).toBe(3)
    await page.clock.runFor(1)
    await expect
      .poll(() => requestCount(setup.fake, '/api/push/clawbot/check', 'POST'))
      .toBe(4)
    await page.waitForTimeout(20)
    await page.clock.runFor(1999)
    await page.waitForTimeout(20)
    expect(
      requestCount(setup.fake, '/api/push/clawbot/check', 'POST'),
    ).toBe(4)
    await page.clock.runFor(1)
    await expect
      .poll(() => requestCount(setup.fake, '/api/push/clawbot/check', 'POST'))
      .toBe(5)
    await page.waitForTimeout(20)
    await page.clock.runFor(4999)
    await page.waitForTimeout(20)
    expect(
      requestCount(setup.fake, '/api/push/clawbot/check', 'POST'),
    ).toBe(5)
    await page.clock.runFor(1)
    await expect
      .poll(() => requestCount(setup.fake, '/api/push/clawbot/check', 'POST'))
      .toBe(6)
    await expect(errorText).toHaveCount(0)
    expect(
      requestCount(setup.fake, '/api/push/clawbot/qr', 'POST'),
    ).toBe(1)
  })

  test('hello 返回 failed 也算没连上，3 次后重试还接着用现在的 pending', async ({
    page,
  }) => {
    const setup = await setupPush(page, notBoundState())
    setup.fake.handlers.qr = () => ({
      url: FAKE_QR_URL,
      pending: FAKE_PENDING,
      expiresAt: new Date(FIXED_NOW_MS + 60 * 60_000).toISOString(),
    })
    setup.fake.handlers.check = () => ({
      status: 'hello',
      pending: 'FAKEPENDINGHELLO0000000001',
    })
    let helloCalls = 0
    setup.fake.handlers.hello = (body) => {
      helloCalls += 1
      if (helloCalls <= 3) return { status: 'failed' }
      return {
        status: 'waiting',
        pending: (body as { pending: string }).pending,
      }
    }
    await page.goto('/settings/push/clawbot/bind')
    await expect(heading(page, '微信推送')).toBeVisible({
      timeout: 15000,
    })
    const errorText = page.getByText('没连上，点重试接着来', { exact: true })
    await expect(errorText).toBeVisible({ timeout: 6000 })
    expect(
      requestCount(setup.fake, '/api/push/clawbot/qr', 'POST'),
    ).toBe(1)
    expect(
      requestCount(setup.fake, '/api/push/clawbot/hello', 'POST'),
    ).toBe(3)
    await expect(page.getByText('链接过期了', { exact: true })).toHaveCount(0)
    await expect(page.getByText('这张过期了', { exact: true })).toHaveCount(0)

    await page.getByRole('button', { name: '重试', exact: true }).click()
    await expect
      .poll(() => requestCount(setup.fake, '/api/push/clawbot/hello', 'POST'))
      .toBe(4)
    const hellos = requestsFor(
      setup.fake,
      '/api/push/clawbot/hello',
      'POST',
    )
    expect(hellos[hellos.length - 1]?.body).toEqual({
      pending: 'FAKEPENDINGHELLO0000000001',
    })
    expect(
      requestCount(setup.fake, '/api/push/clawbot/qr', 'POST'),
    ).toBe(1)
    await expect(errorText).toHaveCount(0)
    await expect(
      page.getByText('说完以后，这里会自己变', { exact: true }),
    ).toBeVisible()
  })

  test('填数字时前 2 次没连上不写出错，保持原样；第 3 次才写并给重试', async ({
    page,
  }) => {
    test.setTimeout(60000)
    const setup = await setupPush(page, notBoundState())
    const codePending = 'FAKEPENDINGCODERETRY000001'
    const helloPending = 'FAKEPENDINGHELLORETRY000001'
    setup.fake.handlers.qr = () => ({
      url: FAKE_QR_URL,
      pending: codePending,
      expiresAt: new Date(FIXED_NOW_MS + 60 * 60_000).toISOString(),
    })
    let attempts = 0
    setup.fake.handlers.check = (body) => {
      const payload = body as { pending: string; code?: string }
      if (payload.code === undefined) {
        return { status: 'needCode', pending: payload.pending }
      }
      attempts += 1
      if (attempts === 1) return { status: 'failed' }
      if (attempts === 2) return fakePushNetworkError()
      if (attempts === 3) return { status: 'failed' }
      return { status: 'hello', pending: helloPending }
    }
    await page.goto('/settings/push/clawbot/bind')
    await expect(heading(page, '绑定微信')).toBeVisible({ timeout: 15000 })
    const input = page.getByLabel('微信上显示的数字', { exact: true })
    await expect(input).toBeVisible()
    const submit = page.getByRole('button', { name: '填好了' })
    const errorText = page.getByText('没连上，点重试接着来', {
      exact: true,
    })
    await input.fill('123456')

    await submit.click()
    await expect.poll(() => attempts).toBe(1)
    await expect(errorText).toHaveCount(0)
    await expect(input).toHaveValue('123456')
    await expect(input).toBeEnabled()
    await expect(submit).toBeVisible()

    await submit.click()
    await expect.poll(() => attempts).toBe(2)
    await expect(errorText).toHaveCount(0)
    await expect(input).toHaveValue('123456')
    await expect(input).toBeEnabled()
    await expect(submit).toBeVisible()

    await submit.click()
    await expect.poll(() => attempts).toBe(3)
    await expect(errorText).toBeVisible()
    await expect(
      page.getByRole('button', { name: '重试', exact: true }),
    ).toBeVisible()
    const codeRequests = requestsFor(
      setup.fake,
      '/api/push/clawbot/check',
      'POST',
    ).filter((item) => (item.body as { code?: string }).code !== undefined)
    expect(codeRequests).toHaveLength(3)
    for (const request of codeRequests) {
      expect(request.body).toEqual({ pending: codePending, code: '123456' })
    }

    await page.getByRole('button', { name: '重试', exact: true }).click()
    await expect(errorText).toHaveCount(0)
    await expect(input).toHaveValue('123456')
    await submit.click()
    await expect(heading(page, '微信推送')).toBeVisible()
    await expect.poll(() => attempts).toBe(4)
    expect(
      requestCount(setup.fake, '/api/push/clawbot/qr', 'POST'),
    ).toBe(1)
  })

  test('扫码到一半刷新页面，用存着的 pending 接着问，不重新要二维码', async ({
    page,
  }) => {
    const setup = await setupPush(page, notBoundState())
    setup.fake.handlers.qr = () => ({
      url: FAKE_QR_URL,
      pending: FAKE_PENDING,
      expiresAt: new Date(FIXED_NOW_MS + 60 * 60_000).toISOString(),
    })
    setup.fake.handlers.check = (body) => ({
      status: 'waiting',
      pending: (body as { pending: string }).pending,
    })
    await page.goto('/settings/push/clawbot/bind')
    await expect(heading(page, '绑定微信')).toBeVisible({
      timeout: 15000,
    })
    await expect(
      page.getByRole('button', { name: '复制链接' }),
    ).toBeVisible()
    await expect
      .poll(() => requestCount(setup.fake, '/api/push/clawbot/check', 'POST'))
      .toBeGreaterThanOrEqual(1)
    expect(
      await page.evaluate(() => Object.values(sessionStorage).join('|')),
    ).toContain(FAKE_PENDING)

    setup.fake.handlers.check = (body) => ({
      status: 'needCode',
      pending: (body as { pending: string }).pending,
    })
    const checksBefore = requestCount(
      setup.fake,
      '/api/push/clawbot/check',
      'POST',
    )
    await page.reload()
    await expect(heading(page, '绑定微信')).toBeVisible({
      timeout: 15000,
    })
    await expect(
      page.getByLabel('微信上显示的数字', { exact: true }),
    ).toBeVisible()
    expect(
      requestCount(setup.fake, '/api/push/clawbot/qr', 'POST'),
    ).toBe(1)
    const checks = requestsFor(
      setup.fake,
      '/api/push/clawbot/check',
      'POST',
    )
    expect(checks.length).toBeGreaterThan(checksBefore)
    expect(checks[checks.length - 1]?.body).toEqual({
      pending: FAKE_PENDING,
    })
  })

  test('五种步骤各自刷新都接着走：等扫、扫到了、要填数字、差一句话、没连上', async ({
    page,
  }) => {
    test.setTimeout(60000)
    const setup = await setupPush(page, notBoundState())
    const expiresAt = new Date(FIXED_NOW_MS + 60 * 60_000).toISOString()
    const pendingKey = 'xiaorizi:push:clawbot-pending'
    const stored = () =>
      page.evaluate((key) => {
        const raw = sessionStorage.getItem(key)
        return raw === null ? null : (JSON.parse(raw) as unknown)
      }, pendingKey)

    // 1. 等扫
    const waitPending = 'FAKEPENDINGREFRESHWAIT0001'
    setup.fake.requests.length = 0
    setup.fake.handlers.qr = () => ({
      url: FAKE_QR_URL,
      pending: waitPending,
      expiresAt,
    })
    setup.fake.handlers.check = (body) => ({
      status: 'waiting',
      pending: (body as { pending: string }).pending,
    })
    await page.goto('/settings/push/clawbot/bind')
    await expect(heading(page, '绑定微信')).toBeVisible({ timeout: 15000 })
    await expect
      .poll(() => requestCount(setup.fake, '/api/push/clawbot/check', 'POST'))
      .toBeGreaterThanOrEqual(1)
    const waitChecksBefore = requestCount(
      setup.fake,
      '/api/push/clawbot/check',
      'POST',
    )
    await page.reload()
    await expect(heading(page, '绑定微信')).toBeVisible({ timeout: 15000 })
    await expect
      .poll(() => requestCount(setup.fake, '/api/push/clawbot/check', 'POST'))
      .toBeGreaterThan(waitChecksBefore)
    expect(
      requestCount(setup.fake, '/api/push/clawbot/qr', 'POST'),
    ).toBe(1)
    expect(
      requestsFor(setup.fake, '/api/push/clawbot/check', 'POST').at(-1)?.body,
    ).toEqual({ pending: waitPending })
    await expect(
      page.getByText('连好以后，这里会自己变', { exact: true }),
    ).toBeVisible()
    expect(await stored()).toEqual({ pending: waitPending, step: 'waiting' })

    // 2. 扫到了
    const scannedPending = 'FAKEPENDINGREFRESHSCANNED0002'
    // 先离开旧页面，等旧页面的轮询停下来再清，避免旧页面又把 pending 写回去。
    await page.goto('about:blank')
    await page.goto('/settings/push')
    await page.evaluate(() => sessionStorage.clear())
    setup.fake.requests.length = 0
    setup.fake.handlers.qr = () => ({
      url: FAKE_QR_URL,
      pending: scannedPending,
      expiresAt,
    })
    setup.fake.handlers.check = (body) => ({
      status: 'scanned',
      pending: (body as { pending: string }).pending,
    })
    await page.goto('/settings/push/clawbot/bind')
    await expect(heading(page, '绑定微信')).toBeVisible({ timeout: 15000 })
    await expect(
      page.getByText('扫到了，在微信里点确认', { exact: true }),
    ).toBeVisible()
    const scannedChecksBefore = requestCount(
      setup.fake,
      '/api/push/clawbot/check',
      'POST',
    )
    await page.reload()
    await expect(heading(page, '绑定微信')).toBeVisible({ timeout: 15000 })
    await expect(
      page.getByText('扫到了，在微信里点确认', { exact: true }),
    ).toBeVisible()
    await expect
      .poll(() => requestCount(setup.fake, '/api/push/clawbot/check', 'POST'))
      .toBeGreaterThan(scannedChecksBefore)
    expect(
      requestCount(setup.fake, '/api/push/clawbot/qr', 'POST'),
    ).toBe(1)
    expect(
      requestsFor(setup.fake, '/api/push/clawbot/check', 'POST').at(-1)?.body,
    ).toEqual({ pending: scannedPending })
    expect(await stored()).toEqual({
      pending: scannedPending,
      step: 'scanned',
    })

    // 3. 要填数字：刷新后直接停在输入框，不重新问 check 直到填好
    const codePending = 'FAKEPENDINGREFRESHCODE0003'
    const helloAfterCode = 'FAKEPENDINGREFRESHHELLO0003'
    // 先离开旧页面，等旧页面的轮询停下来再清，避免旧页面又把 pending 写回去。
    await page.goto('about:blank')
    await page.goto('/settings/push')
    await page.evaluate(() => sessionStorage.clear())
    setup.fake.requests.length = 0
    setup.fake.handlers.qr = () => ({
      url: FAKE_QR_URL,
      pending: codePending,
      expiresAt,
    })
    setup.fake.handlers.check = (body) => ({
      status: 'needCode',
      pending: (body as { pending: string }).pending,
    })
    await page.goto('/settings/push/clawbot/bind')
    await expect(heading(page, '绑定微信')).toBeVisible({ timeout: 15000 })
    await expect(
      page.getByLabel('微信上显示的数字', { exact: true }),
    ).toBeVisible()
    const codeChecksBefore = requestCount(
      setup.fake,
      '/api/push/clawbot/check',
      'POST',
    )
    await page.reload()
    await expect(heading(page, '绑定微信')).toBeVisible({ timeout: 15000 })
    const codeInput = page.getByLabel('微信上显示的数字', { exact: true })
    await expect(codeInput).toBeVisible()
    await page.clock.fastForward(2000)
    expect(
      requestCount(setup.fake, '/api/push/clawbot/check', 'POST'),
    ).toBe(codeChecksBefore)
    expect(
      requestCount(setup.fake, '/api/push/clawbot/qr', 'POST'),
    ).toBe(1)
    expect(await stored()).toEqual({ pending: codePending, step: 'code' })
    setup.fake.handlers.check = (body) => {
      const payload = body as { pending: string; code?: string }
      if (payload.code !== undefined) {
        return { status: 'hello', pending: helloAfterCode }
      }
      return { status: 'needCode', pending: payload.pending }
    }
    await codeInput.fill('123456')
    await page.getByRole('button', { name: '填好了' }).click()
    await expect(heading(page, '微信推送')).toBeVisible()
    const codeCheck = requestsFor(
      setup.fake,
      '/api/push/clawbot/check',
      'POST',
    ).find((item) => (item.body as { code?: string }).code === '123456')
    expect(codeCheck?.body).toEqual({
      pending: codePending,
      code: '123456',
    })

    // 4. 差一句话：刷新后直接问 hello，不问 check，不换码
    const helloQrPending = 'FAKEPENDINGREFRESHHELLOQR0004'
    const helloPending = 'FAKEPENDINGREFRESHHELLO0004'
    // 先离开旧页面，等旧页面的轮询停下来再清，避免旧页面又把 pending 写回去。
    await page.goto('about:blank')
    await page.goto('/settings/push')
    await page.evaluate(() => sessionStorage.clear())
    setup.fake.requests.length = 0
    setup.fake.handlers.qr = () => ({
      url: FAKE_QR_URL,
      pending: helloQrPending,
      expiresAt,
    })
    setup.fake.handlers.check = () => ({
      status: 'hello',
      pending: helloPending,
    })
    setup.fake.handlers.hello = (body) => ({
      status: 'waiting',
      pending: (body as { pending: string }).pending,
    })
    await page.goto('/settings/push/clawbot/bind')
    await expect(heading(page, '微信推送')).toBeVisible({ timeout: 15000 })
    await expect(
      page.getByText('连上了，还差一句话', { exact: true }),
    ).toBeVisible()
    await expect
      .poll(() => requestCount(setup.fake, '/api/push/clawbot/hello', 'POST'))
      .toBeGreaterThanOrEqual(1)
    const helloChecksBefore = requestCount(
      setup.fake,
      '/api/push/clawbot/check',
      'POST',
    )
    const hellosBefore = requestCount(
      setup.fake,
      '/api/push/clawbot/hello',
      'POST',
    )
    await page.reload()
    await expect(heading(page, '微信推送')).toBeVisible({ timeout: 15000 })
    await expect(
      page.getByText('连上了，还差一句话', { exact: true }),
    ).toBeVisible()
    await expect
      .poll(() => requestCount(setup.fake, '/api/push/clawbot/hello', 'POST'))
      .toBeGreaterThan(hellosBefore)
    expect(
      requestCount(setup.fake, '/api/push/clawbot/qr', 'POST'),
    ).toBe(1)
    expect(
      requestCount(setup.fake, '/api/push/clawbot/check', 'POST'),
    ).toBe(helloChecksBefore)
    expect(
      requestsFor(setup.fake, '/api/push/clawbot/hello', 'POST').at(-1)?.body,
    ).toEqual({ pending: helloPending })
    expect(await stored()).toEqual({ pending: helloPending, step: 'hello' })

    // 5. 连着没连上：刷新后停在出错页，重试继续用原来的 pending
    const failedPending = 'FAKEPENDINGREFRESHFAILED0005'
    // 先离开旧页面，等旧页面的轮询停下来再清，避免旧页面又把 pending 写回去。
    await page.goto('about:blank')
    await page.goto('/settings/push')
    await page.evaluate(() => sessionStorage.clear())
    setup.fake.requests.length = 0
    setup.fake.handlers.qr = () => ({
      url: FAKE_QR_URL,
      pending: failedPending,
      expiresAt,
    })
    setup.fake.handlers.check = () => ({ status: 'failed' })
    await page.goto('/settings/push/clawbot/bind')
    await expect(heading(page, '绑定微信')).toBeVisible({ timeout: 15000 })
    const errorText = page.getByText('没连上，点重试接着来', {
      exact: true,
    })
    await expect(errorText).toBeVisible({ timeout: 6000 })
    expect(await stored()).toEqual({
      pending: failedPending,
      step: 'failed-scan',
    })
    const failedQrCount = requestCount(
      setup.fake,
      '/api/push/clawbot/qr',
      'POST',
    )
    const failedChecksBefore = requestCount(
      setup.fake,
      '/api/push/clawbot/check',
      'POST',
    )
    await page.reload()
    await expect(heading(page, '绑定微信')).toBeVisible({ timeout: 15000 })
    await expect(errorText).toBeVisible()
    await page.clock.fastForward(2000)
    expect(
      requestCount(setup.fake, '/api/push/clawbot/check', 'POST'),
    ).toBe(failedChecksBefore)
    expect(
      requestCount(setup.fake, '/api/push/clawbot/qr', 'POST'),
    ).toBe(failedQrCount)
    setup.fake.handlers.check = (body) => ({
      status: 'waiting',
      pending: (body as { pending: string }).pending,
    })
    await page.getByRole('button', { name: '重试', exact: true }).click()
    await expect
      .poll(() => requestCount(setup.fake, '/api/push/clawbot/check', 'POST'))
      .toBeGreaterThan(failedChecksBefore)
    expect(
      requestsFor(setup.fake, '/api/push/clawbot/check', 'POST').at(-1)?.body,
    ).toEqual({ pending: failedPending })
    expect(
      requestCount(setup.fake, '/api/push/clawbot/qr', 'POST'),
    ).toBe(failedQrCount)
    await expect(
      page.getByText('连好以后，这里会自己变', { exact: true }),
    ).toBeVisible()
  })

  test('存的 pending 坏了、旧格式、已经过期都当成没有，从头要码', async ({
    page,
  }) => {
    test.setTimeout(60000)
    const setup = await setupPush(page, notBoundState())
    const pendingKey = 'xiaorizi:push:clawbot-pending'
    const expiresAt = new Date(FIXED_NOW_MS + 60 * 60_000).toISOString()
    let seq = 0
    setup.fake.handlers.qr = () => {
      seq += 1
      return {
        url: `https://weixin.qq.com/qr/fake-resume-${seq}`,
        pending: `FAKEPENDINGFRESHFROMBROKEN0${seq}`,
        expiresAt,
      }
    }
    setup.fake.handlers.check = (body) => ({
      status: 'waiting',
      pending: (body as { pending: string }).pending,
    })
    const badValues = [
      'FAKEPENDINGOLDFORMAT',
      '{bad json',
      JSON.stringify({ pending: '', step: 'waiting' }),
      JSON.stringify({ pending: 'FAKEPENDINGBADSTEP', step: 'unknown' }),
    ]
    for (const raw of badValues) {
      await page.goto('/settings/push')
      await expect(heading(page, '微信推送')).toBeVisible({ timeout: 15000 })
      await page.evaluate(
        ([key, value]) => sessionStorage.setItem(key, value),
        [pendingKey, raw] as const,
      )
      setup.fake.requests.length = 0
      await page.goto('/settings/push/clawbot/bind')
      await expect(heading(page, '绑定微信')).toBeVisible({ timeout: 15000 })
      await expect
        .poll(() => requestCount(setup.fake, '/api/push/clawbot/qr', 'POST'))
        .toBe(1)
      await expect
        .poll(() => requestCount(setup.fake, '/api/push/clawbot/check', 'POST'))
        .toBeGreaterThanOrEqual(1)
      expect(
        requestsFor(setup.fake, '/api/push/clawbot/check', 'POST')[0]?.body,
      ).toEqual({ pending: `FAKEPENDINGFRESHFROMBROKEN0${seq}` })
    }

    // 存着的 pending 在服务器那边已经过期：不显示过期页，直接要新码。
    const expiredPending = 'FAKEPENDINGEXPIREDFROMBEFORE'
    await page.goto('/settings/push')
    await expect(heading(page, '微信推送')).toBeVisible({ timeout: 15000 })
    await page.evaluate(
      ([key, value]) => sessionStorage.setItem(key, value),
      [pendingKey, JSON.stringify({ pending: expiredPending, step: 'waiting' })] as const,
    )
    setup.fake.requests.length = 0
    setup.fake.handlers.check = (body) => {
      const pending = (body as { pending: string }).pending
      if (pending === expiredPending) return { status: 'expired' }
      return { status: 'waiting', pending }
    }
    await page.goto('/settings/push/clawbot/bind')
    await expect(heading(page, '绑定微信')).toBeVisible({ timeout: 15000 })
    await expect
      .poll(() => requestCount(setup.fake, '/api/push/clawbot/qr', 'POST'))
      .toBe(1)
    await expect(
      page.getByText('链接过期了', { exact: true }),
    ).toHaveCount(0)
    await expect(
      page.getByText('连好以后，这里会自己变', { exact: true }),
    ).toBeVisible()
    const checks = requestsFor(setup.fake, '/api/push/clawbot/check', 'POST')
    expect(checks[0]?.body).toEqual({ pending: expiredPending })
    await expect
      .poll(() =>
        requestsFor(setup.fake, '/api/push/clawbot/check', 'POST').some(
          (item) =>
            (item.body as { pending: string }).pending ===
            `FAKEPENDINGFRESHFROMBROKEN0${seq}`,
        ),
      )
      .toBe(true)
  })

  test('整个标签页关掉再从头打开 /clawbot/bind，sessionStorage 没了就从头要码', async ({
    page,
  }) => {
    const firstSetup = await setupPush(page, notBoundState())
    const expiresAt = new Date(FIXED_NOW_MS + 60 * 60_000).toISOString()
    const firstPending = 'FAKEPENDINGCLOSEDTAB0000001'
    firstSetup.fake.handlers.qr = () => ({
      url: FAKE_QR_URL,
      pending: firstPending,
      expiresAt,
    })
    firstSetup.fake.handlers.check = (body) => ({
      status: 'waiting',
      pending: (body as { pending: string }).pending,
    })
    await page.goto('/settings/push/clawbot/bind')
    await expect(heading(page, '绑定微信')).toBeVisible({ timeout: 15000 })
    await expect
      .poll(() =>
        page.evaluate(() => Object.values(sessionStorage).join('|')),
      )
      .toContain(firstPending)

    const secondPage = await page.context().newPage()
    const secondSetup = await setupPush(secondPage, notBoundState())
    const secondPending = 'FAKEPENDINGNEWTAB000000002'
    secondSetup.fake.handlers.qr = () => ({
      url: FAKE_QR_URL,
      pending: secondPending,
      expiresAt,
    })
    secondSetup.fake.handlers.check = (body) => ({
      status: 'waiting',
      pending: (body as { pending: string }).pending,
    })
    await secondPage.goto('/settings/push/clawbot/bind')
    await expect(heading(secondPage, '绑定微信')).toBeVisible({
      timeout: 15000,
    })
    await expect
      .poll(() =>
        requestCount(secondSetup.fake, '/api/push/clawbot/qr', 'POST'),
      )
      .toBe(1)
    await expect
      .poll(() =>
        requestCount(secondSetup.fake, '/api/push/clawbot/check', 'POST'),
      )
      .toBeGreaterThanOrEqual(1)
    expect(
      requestsFor(
        secondSetup.fake,
        '/api/push/clawbot/check',
        'POST',
      )[0]?.body,
    ).toEqual({ pending: secondPending })
    await secondPage.close()
  })

  test('切到后台也接着查，切回来接着查', async ({ page }) => {
    const setup = await setupPush(page, notBoundState())
    setup.fake.handlers.qr = () => ({
      url: FAKE_QR_URL,
      pending: FAKE_PENDING,
      expiresAt: new Date(FIXED_NOW_MS + 60 * 60_000).toISOString(),
    })
    setup.fake.handlers.check = (body) => ({
      status: 'waiting',
      pending: (body as { pending: string }).pending,
    })
    await page.goto('/settings/push/clawbot/bind')
    await expect(heading(page, '绑定微信')).toBeVisible({
      timeout: 15000,
    })
    await expect
      .poll(() => requestCount(setup.fake, '/api/push/clawbot/check', 'POST'))
      .toBeGreaterThanOrEqual(1)
    const beforeHide = requestCount(
      setup.fake,
      '/api/push/clawbot/check',
      'POST',
    )
    await page.evaluate(() => {
      Object.defineProperty(document, 'visibilityState', {
        configurable: true,
        get: () => 'hidden',
      })
      document.dispatchEvent(new Event('visibilitychange'))
    })
    for (let step = 0; step < 5; step += 1) {
      await page.clock.runFor(1000)
    }
    const afterHidden = requestCount(
      setup.fake,
      '/api/push/clawbot/check',
      'POST',
    )
    expect(afterHidden).toBeGreaterThan(beforeHide)

    await page.evaluate(() => {
      Object.defineProperty(document, 'visibilityState', {
        configurable: true,
        get: () => 'visible',
      })
      document.dispatchEvent(new Event('visibilitychange'))
    })
    for (let step = 0; step < 4; step += 1) {
      await page.clock.runFor(1000)
      await page.waitForTimeout(10)
      if (
        requestCount(setup.fake, '/api/push/clawbot/check', 'POST') >
        afterHidden
      ) {
        break
      }
    }
    await expect
      .poll(() => requestCount(setup.fake, '/api/push/clawbot/check', 'POST'), {
        timeout: 800,
      })
      .toBeGreaterThan(afterHidden)
    expect(
      requestCount(setup.fake, '/api/push/clawbot/qr', 'POST'),
    ).toBe(1)
  })

  test('快速进出扫码页 5 次，同时只有一个请求在等', async ({ page }) => {
    const setup = await setupPush(page, notBoundState())
    await page.addInitScript(() => {
      const state = { active: 0, max: 0 }
      ;(
        window as unknown as {
          __fetchState: { active: number; max: number }
        }
      ).__fetchState = state
      const original = window.fetch.bind(window)
      window.fetch = async (input, init) => {
        const rawUrl =
          typeof input === 'string'
            ? input
            : input instanceof URL
              ? input.toString()
              : input.url
        const path = new URL(rawUrl, location.href).pathname
        // 只数扫码、绑定用的请求；首页自己的 GET /api/push 不算。
        const isScanOrBind =
          path.startsWith('/api/push/clawbot') ||
          path.startsWith('/api/push/serverchan')
        if (!isScanOrBind) return original(input, init)
        state.active += 1
        state.max = Math.max(state.max, state.active)
        try {
          return await original(input, init)
        } finally {
          state.active -= 1
        }
      }
    })
    setup.fake.handlers.qr = () =>
      new Promise((resolve) => {
        setTimeout(() => {
          resolve({
            url: FAKE_QR_URL,
            pending: FAKE_PENDING,
            expiresAt: new Date(FIXED_NOW_MS + 60 * 60_000).toISOString(),
          })
        }, 200)
      })
    await gotoPush(page)
    await expect
      .poll(() =>
        page.evaluate(
          () =>
            (
              window as unknown as {
                __fetchState: { active: number }
              }
            ).__fetchState.active,
        ),
      )
      .toBe(0)
    await page.evaluate(() => {
      const state = (
        window as unknown as {
          __fetchState: { active: number; max: number }
        }
      ).__fetchState
      state.max = state.active
    })
    for (let index = 1; index <= 5; index += 1) {
      await mainRows(page).nth(0).click()
      await expect(page).toHaveURL('/settings/push/clawbot/bind')
      await expect
        .poll(() => requestCount(setup.fake, '/api/push/clawbot/qr', 'POST'))
        .toBe(index)
      await page.getByRole('button', { name: '返回微信推送' }).click()
      await expect(page).toHaveURL('/settings/push')
      await expect
        .poll(() =>
          page.evaluate(
            () =>
              (
                window as unknown as {
                  __fetchState: { active: number }
                }
              ).__fetchState.active,
          ),
        )
        .toBe(0)
    }
    const maxActive = await page.evaluate(
      () =>
        (
          window as unknown as {
            __fetchState: { max: number }
          }
        ).__fetchState.max,
    )
    expect(maxActive).toBeLessThanOrEqual(1)
  })

  test('离开扫码页以后不再问', async ({ page }) => {
    const setup = await setupPush(page, notBoundState())
    setup.fake.handlers.qr = () => ({
      url: FAKE_QR_URL,
      pending: FAKE_PENDING,
      expiresAt: new Date(FIXED_NOW_MS + 60 * 60_000).toISOString(),
    })
    setup.fake.handlers.check = (body) => ({
      status: 'waiting',
      pending: (body as { pending: string }).pending,
    })
    await page.goto('/settings/push/clawbot/bind')
    await expect(heading(page, '绑定微信')).toBeVisible({
      timeout: 15000,
    })
    await expect
      .poll(() => requestCount(setup.fake, '/api/push/clawbot/check', 'POST'))
      .toBeGreaterThanOrEqual(1)
    await expect(
      page.getByText('连好以后，这里会自己变', { exact: true }),
    ).toBeVisible()
    await page.getByRole('button', { name: '返回微信推送' }).click()
    await expect(page).toHaveURL('/settings/push')
    await expect(
      page.getByText('先绑一种，提醒会发到你的微信', { exact: true }),
    ).toBeVisible()
    await page.waitForTimeout(50)
    const checks = requestCount(
      setup.fake,
      '/api/push/clawbot/check',
      'POST',
    )
    const qrs = requestCount(setup.fake, '/api/push/clawbot/qr', 'POST')
    await page.clock.fastForward(5000)
    await page.waitForTimeout(100)
    expect(
      requestCount(setup.fake, '/api/push/clawbot/check', 'POST'),
    ).toBe(checks)
    expect(requestCount(setup.fake, '/api/push/clawbot/qr', 'POST')).toBe(qrs)
  })
})

test.describe('微信推送：填 SendKey', () => {
  test('费用、七步教程、预览、四种错和三种结果、输入框属性、绑好离开填 SendKey 页', async ({
    page,
  }) => {
    test.setTimeout(60000)
    const setup = await setupPush(page, {
      ready: true,
      clawbot: {
        state: 'ok',
        boundAt: BOUND_AT,
        lastSpokeAt: null,
        remaining: 10,
      },
      serverchan: { state: 'none', boundAt: null, last4: null },
    })
    const imageRequests: string[] = []
    page.on('request', (request) => {
      if (request.url().includes('/assets/')) imageRequests.push(request.url())
    })

    await page.goto('/settings/push/serverchan/bind')
    await expect(heading(page, 'Server酱')).toBeVisible({ timeout: 15000 })
    await expect(
      page.getByText(
        '绑上它当备用。平时还是用 ClawBot，发不出去时自动改用它',
        { exact: true },
      ),
    ).toBeVisible()
    await expect(page.getByText('0 元', { exact: true })).toBeVisible()
    await expect(page.getByText(/8 元一个月/)).toBeVisible()
    await expect(page.getByText(/39 元一年/)).toBeVisible()
    await expect(
      page.getByText(/新用户头 7 天，免费也有每天 1000 条/),
    ).toBeVisible()
    await expect(
      page.getByText('用电脑的，打开 sct.ftqq.com 扫码，后面一样。', {
        exact: true,
      }),
    ).toBeVisible()
    const guideRows = page.locator('.hd-card--list').filter({
      hasText: '微信里搜「方糖」，点进去',
    })
    await expect(guideRows.locator('.hd-row')).toHaveCount(7)
    await expect(
      rowByTitle(page, '关掉「消息免打扰」').locator('.hd-row__end svg'),
    ).toHaveCount(0)

    // 截图在弹窗打开后才加载；看图教程只有一个弹窗，换步时滚回最上面。
    expect(
      imageRequests.filter((url) => url.includes('sendkey-')),
    ).toHaveLength(0)
    await rowByTitle(page, '微信里搜「方糖」，点进去').click()
    const guide = page.getByRole('dialog', { name: '第 1 步，共 7 步' })
    await expect(guide).toBeVisible()
    await expect(
      guide.getByRole('button', { name: '上一步' }),
    ).toBeDisabled()
    const firstImage = guide.locator('img')
    await expect(firstImage).toHaveAttribute('width', '840')
    await expect(firstImage).toHaveAttribute('height', '1867')
    await expect
      .poll(() =>
        imageRequests.filter((url) => url.includes('sendkey-1')).length,
      )
      .toBeGreaterThan(0)
    await guide.getByRole('button', { name: '下一步' }).click()
    await expect(
      page.getByRole('dialog', { name: '第 2 步，共 7 步' }),
    ).toBeVisible()
    await expect(page.getByRole('dialog')).toHaveCount(1)
    for (let step = 2; step < 6; step += 1) {
      await page
        .getByRole('dialog')
        .getByRole('button', { name: '下一步' })
        .click()
    }
    const lastGuide = page.getByRole('dialog', { name: '第 6 步，共 7 步' })
    await expect(lastGuide).toBeVisible()
    await expect(
      lastGuide.getByRole('button', { name: '看好了' }),
    ).toBeVisible()
    await lastGuide.getByRole('button', { name: '看好了' }).click()
    await expect(page.getByRole('dialog')).toHaveCount(0)

    expect(
      imageRequests.filter((url) => url.includes('serverchan-')),
    ).toHaveLength(0)
    await rowByTitle(page, '提醒长什么样').click()
    const messageDialog = page.getByRole('dialog', {
      name: '提醒长什么样，往下滑有 2 张',
    })
    await expect(messageDialog).toBeVisible()
    await expect(messageDialog.locator('figure.hd-shot img')).toHaveCount(2)
    await expect(
      messageDialog.getByText('微信里收到的，看最下面那张卡片', {
        exact: true,
      }),
    ).toBeVisible()
    await expect(
      messageDialog.getByText('点「查看详情」，看到全文', { exact: true }),
    ).toBeVisible()
    await messageDialog.getByRole('button', { name: '看好了' }).click()
    await expect(messageDialog).toHaveCount(0)

    const input = page.getByLabel('SendKey', { exact: true })
    await expect(input).toHaveAttribute('placeholder', 'SCT 开头的一长串')
    await expect(input).toHaveAttribute('autocomplete', 'off')
    await expect(input).toHaveAttribute('autocapitalize', 'none')
    await expect(input).toHaveAttribute('autocorrect', 'off')
    await expect(input).toHaveAttribute('spellcheck', 'false')
    await expect(
      page.getByText(
        '它像密码一样，别发给别人。存好以后只显示最后 4 位',
        { exact: true },
      ),
    ).toBeVisible()
    const submit = page.getByRole('button', { name: '绑定，发一条试试' })

    const putCount = () =>
      requestCount(setup.fake, '/api/push/serverchan', 'PUT')
    // 没填
    await submit.click()
    await expect(
      page.getByText('还没填 SendKey', { exact: true }),
    ).toBeVisible()
    await expect(input).toBeFocused()
    expect(putCount()).toBe(0)

    // Server酱 Max
    await input.fill('sctp12345678901234567890')
    await submit.click()
    await expect(
      page.getByText(
        '这是 Server酱 Max 的，发不到微信，要 SCT 开头的那种',
        { exact: true },
      ),
    ).toBeVisible()
    await expect(input).toBeFocused()
    expect(putCount()).toBe(0)

    // 不像
    await input.fill('SCTshort')
    await submit.click()
    await expect(
      page.getByText(
        '不太像，SendKey 是 SCT 开头的一长串，重新复制一遍',
        { exact: true },
      ),
    ).toBeVisible()
    await expect(input).toBeFocused()
    expect(putCount()).toBe(0)

    // 对方说不对
    setup.fake.handlers.bindServerchan = () =>
      fakePushHttp(400, {
        error: {
          code: 'INVALID_INPUT',
          message: '这个 SendKey 不对，回去重新复制一遍',
        },
      })
    await input.fill(FAKE_SENDKEY)
    await submit.click()
    await expect(
      page.getByText('这个 SendKey 不对，回去重新复制一遍', {
        exact: true,
      }),
    ).toBeVisible()
    await expect(input).toBeFocused()
    expect(putCount()).toBe(1)
    expect(requestsFor(setup.fake, '/api/push/serverchan', 'PUT')[0]?.body).toEqual({
      sendKey: FAKE_SENDKEY,
    })
    await expect(
      page.getByText('已经绑好 Server酱', { exact: true }),
    ).toHaveCount(0)

    const results = [
      {
        result: 'sent' as const,
        tone: 'success',
        text: '发出去了，去微信看看',
      },
      {
        result: 'failed' as const,
        tone: '',
        text: '没发出去，过一会儿再试',
      },
      {
        result: 'quota' as const,
        tone: '',
        text: '没发出去，今天的条数用完了，明天再试',
      },
    ]
    for (const [index, item] of results.entries()) {
      const boundState: FakePushApi['state'] = {
        ready: true,
        clawbot: {
          state: 'ok',
          boundAt: BOUND_AT,
          lastSpokeAt: null,
          remaining: 10,
        },
        serverchan: {
          state: 'ok',
          boundAt: BOUND_AT,
          last4: FAKE_SENDKEY.slice(-4),
        },
      }
      setup.fake.handlers.bindServerchan = () => ({
        push: boundState,
        result: item.result,
      })
      if (index === 0) {
        setup.fake.state.clawbot = boundState.clawbot
        setup.fake.state.serverchan = {
          state: 'none',
          boundAt: null,
          last4: null,
        }
        await gotoPush(page)
        await mainRows(page).nth(1).click()
        await expect(page).toHaveURL('/settings/push/serverchan/bind')
      } else {
        setup.fake.state.clawbot = boundState.clawbot
        setup.fake.state.serverchan = boundState.serverchan
        await page.goto('/settings/push/serverchan/bind')
      }
      await expect(heading(page, 'Server酱')).toBeVisible({
        timeout: 15000,
      })
      await page.getByLabel('SendKey', { exact: true }).fill(FAKE_SENDKEY)
      await page.getByRole('button', { name: '绑定，发一条试试' }).click()
      await expect(page).toHaveURL('/settings/push/serverchan')
      await expect(heading(page, 'Server酱')).toBeVisible()
      const notice = page.locator('.hd-alert').filter({ hasText: item.text })
      await expect(notice).toHaveCount(1)
      if (item.tone) {
        await expect(notice).toHaveAttribute('data-tone', item.tone)
      } else {
        await expect(notice).not.toHaveAttribute('data-tone', /.*/)
      }
      await expect(
        page.getByText('微信里没收到？', { exact: true }),
      ).toBeVisible()
      await expect(
        page.getByText('已经绑好 Server酱', { exact: true }),
      ).toBeVisible()
      await expect(
        page.getByText('SendKey 最后 4 位是 0001', { exact: true }),
      ).toBeVisible()
      await expect(page.getByLabel('SendKey', { exact: true })).toHaveCount(0)
      const leaks = await page.evaluate((key) => ({
        local: Object.values(localStorage).join('|'),
        href: location.href,
        body: document.body.innerHTML,
        key,
      }), FAKE_SENDKEY)
      expect(leaks.local).not.toContain(FAKE_SENDKEY)
      expect(leaks.href).not.toContain(FAKE_SENDKEY)
      expect(leaks.body).not.toContain(FAKE_SENDKEY)
      for (const message of setup.consoleMessages) {
        expect(message).not.toContain(FAKE_SENDKEY)
      }
      if (index === 0) {
        await page.getByRole('button', { name: '返回微信推送' }).click()
        await expect(page).toHaveURL('/settings/push')
        await expect(page).not.toHaveURL('/settings/push/serverchan/bind')
        await page.goBack()
        await expect(page).not.toHaveURL('/settings/push/serverchan/bind')
      }
    }
  })
})

test.describe('微信推送：两种都绑、停了、断开和解除', () => {
  test('两种都绑：发测试先 ClawBot、回退 Server酱、429、按钮点过不能再点', async ({
    page,
  }) => {
    const setup = await setupPush(page, {
      ready: true,
      clawbot: {
        state: 'ok',
        boundAt: BOUND_AT,
        lastSpokeAt: null,
        remaining: 10,
      },
      serverchan: { state: 'ok', boundAt: BOUND_AT, last4: 'x7Kd' },
    })
    await gotoPush(page)
    const rows = mainRows(page)
    await expect(rows.nth(0).locator('.hd-row__sub')).toHaveText(
      '平时用它发',
    )
    await expect(rows.nth(1).locator('.hd-row__sub')).toHaveText(
      'ClawBot 发不出去时，自动改用它',
    )
    await expect(rows.nth(1).locator('.hd-row__end')).toHaveText('备用')
    await expect(page.getByText(TEN_SPARE, { exact: true })).toBeVisible()

    let resolveFirst: (
      value: {
        result: 'sent'
        via: 'clawbot'
        fellBack: boolean
        push: FakePushApi['state']
      },
    ) => void = () => undefined
    setup.fake.handlers.test = () =>
      new Promise((resolve) => {
        resolveFirst = resolve
      })
    const testButton = page
      .locator('button.hd-btn--primary')
      .filter({ hasText: '发一条测试' })
    await testButton.click()
    await expect
      .poll(() => requestCount(setup.fake, '/api/push/test', 'POST'))
      .toBe(1)
    await expect(testButton).toHaveAttribute('data-loading', '', {
      timeout: 1000,
    })
    await testButton.evaluate((element) => {
      ;(element as HTMLElement).click()
    })
    expect(requestCount(setup.fake, '/api/push/test', 'POST')).toBe(1)
    resolveFirst({
      result: 'sent',
      via: 'clawbot',
      fellBack: false,
      push: setup.fake.state,
    })
    await expect(
      page.getByText('用 ClawBot 发出去了，去微信看看', {
        exact: true,
      }),
    ).toBeVisible()

    setup.fake.handlers.test = () => ({
      result: 'sent',
      via: 'serverchan',
      fellBack: true,
      push: setup.fake.state,
    })
    await testButton.click()
    await expect(
      page.getByText(
        'ClawBot 没发出去，改用 Server酱 发了，去微信看看',
        { exact: true },
      ),
    ).toBeVisible()

    setup.fake.handlers.test = () =>
      fakePushHttp(429, {
        error: {
          code: 'RATE_LIMITED',
          message: '测试发得太多了，过一会儿再试',
        },
      })
    await testButton.click()
    await expect(
      page.getByText('点得太快了，等一会儿再试', { exact: true }),
    ).toBeVisible()
    await expect(testButton).not.toHaveAttribute('data-loading', /.*/)

    setup.fake.handlers.test = () => ({
      result: 'quota',
      via: 'serverchan',
      fellBack: true,
      push: setup.fake.state,
    })
    await testButton.click()
    await expect(
      page.getByText('没发出去，今天的条数用完了，明天再试', {
        exact: true,
      }),
    ).toBeVisible()
  })

  test('停了：等待提示照放，每 5 秒问一次，说一句话后自己变回正常', async ({
    page,
  }) => {
    const pausedPush: FakePushApi['state'] = {
      ready: true,
      clawbot: {
        state: 'paused',
        boundAt: BOUND_AT,
        lastSpokeAt: null,
        remaining: 0,
      },
      serverchan: { state: 'ok', boundAt: BOUND_AT, last4: 'x7Kd' },
    }
    const okPush: FakePushApi['state'] = {
      ready: true,
      clawbot: {
        state: 'ok',
        boundAt: BOUND_AT,
        lastSpokeAt: new Date(FIXED_NOW_MS).toISOString(),
        remaining: 10,
      },
      serverchan: { state: 'ok', boundAt: BOUND_AT, last4: 'x7Kd' },
    }
    const setup = await setupPush(page, pausedPush)
    let polls = 0
    setup.fake.handlers.poll = () => {
      polls += 1
      return polls === 1 ? pausedPush : okPush
    }
    await gotoPush(page)
    await expect(
      page.getByText(
        'ClawBot 发不出去，先改用 Server酱 发。它收到你的消息，恢复以后会换回来',
        { exact: true },
      ),
    ).toBeVisible()
    await expect(
      page.getByText('打开微信里的「微信ClawBot」', { exact: true }),
    ).toBeVisible()
    await expect(page.getByText('随便说一句', { exact: true })).toBeVisible()
    await expect(
      page.getByText('就会换回来，不用重新绑', { exact: true }),
    ).toBeVisible()
    await expect(
      page.getByText('说完以后，这里会自己变', { exact: true }),
    ).toBeVisible()
    await expect(page.getByText(TEN_SPARE, { exact: true })).toBeVisible()
    await expect(
      page.getByRole('button', { name: '发一条测试' }),
    ).toHaveCount(0)
    await expect
      .poll(() => requestCount(setup.fake, '/api/push/clawbot/poll', 'POST'))
      .toBe(1)
    expect(
      requestsFor(setup.fake, '/api/push/clawbot/poll', 'POST')[0]?.method,
    ).toBe('POST')
    await page.clock.fastForward(5000)
    await expect
      .poll(() => requestCount(setup.fake, '/api/push/clawbot/poll', 'POST'))
      .toBe(2)
    await expect(
      page.getByRole('button', { name: '发一条测试' }),
    ).toBeVisible()
    await expect(
      page.getByText('随便说一句', { exact: true }),
    ).toHaveCount(0)
    await expect(
      page.getByText(
        'ClawBot 发不出去，先改用 Server酱 发。它收到你的消息，恢复以后会换回来',
        { exact: true },
      ),
    ).toHaveCount(0)
    await expect(mainRows(page).nth(0).locator('.hd-row__end')).toHaveText(
      '在用',
    )
  })

  test('点进去：停了、断开、用不了各照 8.5 节，重新绑定/重填回自己页面', async ({
    page,
  }) => {
    const setup = await setupPush(page, {
      ready: true,
      clawbot: {
        state: 'paused',
        boundAt: BOUND_AT,
        lastSpokeAt: null,
        remaining: 0,
      },
      serverchan: { state: 'none', boundAt: null, last4: null },
    })
    await gotoPush(page, '/settings/push/clawbot', '微信ClawBot')
    await expect(
      page.getByText('它停了，去微信里说一句就好', { exact: true }),
    ).toBeVisible()
    await expect(
      page.getByText('就能继续收到提醒，不用重新绑', { exact: true }),
    ).toBeVisible()
    await expect(
      page.getByText('已经绑好微信ClawBot', { exact: true }),
    ).toBeVisible()
    await expect(
      page.getByText('12月24日绑的', { exact: true }),
    ).toBeVisible()
    await expect(
      page.getByText('换一个微信', { exact: true }),
    ).toBeVisible()
    await expect(page.getByText(TEN_NORMAL_ALONE, { exact: true })).toBeVisible()
    await expect(
      page.getByRole('button', { name: '发一条测试' }),
    ).toHaveCount(0)

    setup.fake.state.clawbot = {
      state: 'broken',
      boundAt: BOUND_AT,
      lastSpokeAt: null,
      remaining: 0,
    }
    await gotoPush(page, '/settings/push/clawbot', '微信ClawBot')
    await expect(
      page.getByText('微信断开了，要重新绑一次', { exact: true }),
    ).toBeVisible()
    await expect(
      page.getByRole('button', { name: '重新绑定' }),
    ).toBeVisible()
    await expect(page.getByText('换一个微信', { exact: true })).toHaveCount(0)
    await expect(page.getByText(TEN_NORMAL, { exact: true })).toHaveCount(0)
    await expect(
      page.getByRole('button', { name: '发一条测试' }),
    ).toHaveCount(0)
    await page.getByRole('button', { name: '重新绑定' }).click()
    await expect(page).toHaveURL('/settings/push/clawbot/bind')
    await expect(heading(page, '绑定微信')).toBeVisible()
    await page.getByRole('button', { name: '返回微信ClawBot' }).click()
    await expect(page).toHaveURL('/settings/push/clawbot')

    setup.fake.state.clawbot = {
      state: 'ok',
      boundAt: BOUND_AT,
      lastSpokeAt: null,
      remaining: 10,
    }
    setup.fake.state.serverchan = {
      state: 'broken',
      boundAt: BOUND_AT,
      last4: 'x7Kd',
    }
    await gotoPush(
      page,
      '/settings/push/serverchan',
      'Server酱',
    )
    await expect(
      page.getByText('SendKey 用不了了，要重新填一次', { exact: true }),
    ).toBeVisible()
    await expect(
      page.getByRole('button', { name: '重新填 SendKey' }),
    ).toBeVisible()
    await expect(
      page.getByText('换一个 SendKey', { exact: true }),
    ).toHaveCount(0)
    await expect(
      page.getByText('微信里没收到？', { exact: true }),
    ).toBeVisible()
    await expect(page.getByText(/8 元一个月/)).toBeVisible()
    await page.getByRole('button', { name: '重新填 SendKey' }).click()
    await expect(page).toHaveURL('/settings/push/serverchan/bind')
    await page.getByRole('button', { name: '返回Server酱' }).click()
    await expect(page).toHaveURL('/settings/push/serverchan')
  })

  test('解除绑定：说明、先留着、解除后回外面、返回不回已解除那一页', async ({
    page,
  }) => {
    const setup = await setupPush(page, {
      ready: true,
      clawbot: {
        state: 'ok',
        boundAt: BOUND_AT,
        lastSpokeAt: null,
        remaining: 10,
      },
      serverchan: { state: 'ok', boundAt: BOUND_AT, last4: 'x7Kd' },
    })
    await gotoPush(page, '/settings/push/clawbot', '微信ClawBot')
    const dropButton = page.getByRole('button', { name: '解除绑定' })
    await dropButton.click()
    const clawSheet = page.getByRole('dialog', {
      name: '解除微信ClawBot？',
    })
    await expect(clawSheet).toBeVisible()
    await expect(
      clawSheet.getByText(UNBIND_CLAW_SPARE, { exact: true }),
    ).toBeVisible()
    await expect(
      clawSheet.getByRole('button', { name: '解除', exact: true }),
    ).toHaveClass(/hd-btn--danger/)
    await expect(
      clawSheet.getByRole('button', { name: '先留着', exact: true }),
    ).toHaveClass(/hd-btn--primary/)
    await clawSheet.getByRole('button', { name: '先留着' }).click()
    await expect(clawSheet).toHaveCount(0)
    expect(
      requestCount(setup.fake, '/api/push/clawbot', 'DELETE'),
    ).toBe(0)

    await page.evaluate(() => {
      sessionStorage.setItem(
        'xiaorizi:push:clawbot-pending',
        'FAKEPENDINGONUNBIND',
      )
    })
    await dropButton.click()
    await page
      .getByRole('dialog', { name: '解除微信ClawBot？' })
      .getByRole('button', { name: '解除', exact: true })
      .click()
    await expect(page).toHaveURL('/settings/push')
    await expect(heading(page, '微信推送')).toBeVisible()
    const rowsAfterClaw = mainRows(page)
    await expect(rowsAfterClaw.nth(0).locator('.hd-row__end')).toHaveText(
      '没绑',
    )
    await expect(rowsAfterClaw.nth(1).locator('.hd-row__end')).toHaveText(
      '在用',
    )
    await expect(
      page.getByText(TEN_NORMAL, { exact: true }),
    ).toHaveCount(0)
    expect(
      await page.evaluate(() => Object.values(sessionStorage).join('|')),
    ).not.toContain('FAKEPENDINGONUNBIND')
    await page.getByRole('button', { name: '返回提醒' }).click()
    await expect(page).toHaveURL('/settings/reminders')
    await expect(heading(page, '提醒')).toBeVisible()
    await page.goBack()
    await expect(page).not.toHaveURL('/settings/push/clawbot')

    setup.fake.state.clawbot = {
      state: 'ok',
      boundAt: BOUND_AT,
      lastSpokeAt: null,
      remaining: 10,
    }
    setup.fake.state.serverchan = {
      state: 'ok',
      boundAt: BOUND_AT,
      last4: 'x7Kd',
    }
    await gotoPush(page, '/settings/push/serverchan', 'Server酱')
    await page.getByRole('button', { name: '解除绑定' }).click()
    const scSheet = page.getByRole('dialog', { name: '解除 Server酱？' })
    await expect(scSheet).toBeVisible()
    await expect(
      scSheet.getByText(UNBIND_SC_SPARE, { exact: true }),
    ).toBeVisible()
    await page.evaluate(() => {
      sessionStorage.setItem(
        'xiaorizi:push:clawbot-pending',
        'FAKEPENDINGONUNBIND2',
      )
    })
    await scSheet.getByRole('button', { name: '解除', exact: true }).click()
    await expect(page).toHaveURL('/settings/push')
    await expect(heading(page, '微信推送')).toBeVisible()
    const rowsAfterSc = mainRows(page)
    await expect(rowsAfterSc.nth(0).locator('.hd-row__end')).toHaveText(
      '在用',
    )
    await expect(rowsAfterSc.nth(1).locator('.hd-row__end')).toHaveText(
      '没绑',
    )
    await expect(page.getByText(TEN_NORMAL_ALONE, { exact: true })).toBeVisible()
    expect(
      await page.evaluate(() => Object.values(sessionStorage).join('|')),
    ).not.toContain('FAKEPENDINGONUNBIND2')
    await page.goBack()
    await expect(page).not.toHaveURL('/settings/push/serverchan')
  })

  test('解除以后真的按浏览器返回，两种绑定各连跑 10 次都回到提醒', async ({
    page,
  }) => {
    test.setTimeout(120000)
    const setup = await setupPush(page, {
      ready: true,
      clawbot: {
        state: 'ok',
        boundAt: BOUND_AT,
        lastSpokeAt: null,
        remaining: 10,
      },
      serverchan: { state: 'ok', boundAt: BOUND_AT, last4: 'x7Kd' },
    })
    for (let round = 0; round < 10; round += 1) {
      const which = round % 2 === 0 ? 'clawbot' : 'serverchan'
      setup.fake.state.clawbot = {
        state: 'ok',
        boundAt: BOUND_AT,
        lastSpokeAt: null,
        remaining: 10,
      }
      setup.fake.state.serverchan = {
        state: 'ok',
        boundAt: BOUND_AT,
        last4: 'x7Kd',
      }
      await page.goto('/settings/reminders')
      await expect(heading(page, '提醒')).toBeVisible({ timeout: 15000 })
      await rowByTitle(page, '微信推送').click()
      await expect(page).toHaveURL('/settings/push')
      await expect(heading(page, '微信推送')).toBeVisible({
        timeout: 15000,
      })
      if (which === 'clawbot') {
        await mainRows(page).nth(0).click()
        await expect(page).toHaveURL('/settings/push/clawbot')
        await expect(heading(page, '微信ClawBot')).toBeVisible()
      } else {
        await mainRows(page).nth(1).click()
        await expect(page).toHaveURL('/settings/push/serverchan')
        await expect(heading(page, 'Server酱')).toBeVisible()
      }
      await page.getByRole('button', { name: '解除绑定' }).click()
      const dialog = page.getByRole('dialog', {
        name: which === 'clawbot' ? '解除微信ClawBot？' : '解除 Server酱？',
      })
      await expect(dialog).toBeVisible()
      await dialog
        .getByRole('button', { name: '解除', exact: true })
        .click()
      await expect(page).toHaveURL('/settings/push')
      await expect(heading(page, '微信推送')).toBeVisible()
      await expect(dialog).toHaveCount(0)
      const rows = mainRows(page)
      await expect(
        rows.nth(which === 'clawbot' ? 0 : 1).locator('.hd-row__end'),
      ).toHaveText('没绑')
      await expect(
        rows.nth(which === 'clawbot' ? 1 : 0).locator('.hd-row__end'),
      ).toHaveText('在用')
      // 真的按浏览器返回：一次就回到「提醒」，不再回到解除的那一页或扫码页。
      await page.goBack()
      await expect(page).toHaveURL('/settings/reminders')
      await expect(heading(page, '提醒')).toBeVisible()
      await expect(page).not.toHaveURL('/settings/push/clawbot')
      await expect(page).not.toHaveURL('/settings/push/clawbot/bind')
      await expect(page).not.toHaveURL('/settings/push/serverchan')
    }
  })

  test('解除失败、断网、点两下、弹窗忙时和正在关时按返回都不乱跳', async ({
    page,
  }) => {
    test.setTimeout(60000)
    const setup = await setupPush(page, {
      ready: true,
      clawbot: {
        state: 'ok',
        boundAt: BOUND_AT,
        lastSpokeAt: null,
        remaining: 10,
      },
      serverchan: { state: 'ok', boundAt: BOUND_AT, last4: 'x7Kd' },
    })
    await page.goto('/settings/reminders')
    await expect(heading(page, '提醒')).toBeVisible({ timeout: 15000 })
    await rowByTitle(page, '微信推送').click()
    await expect(page).toHaveURL('/settings/push')
    await mainRows(page).nth(0).click()
    await expect(page).toHaveURL('/settings/push/clawbot')
    const dropButton = page.getByRole('button', { name: '解除绑定' })
    await dropButton.click()
    const dialog = page.getByRole('dialog', {
      name: '解除微信ClawBot？',
    })
    await expect(dialog).toBeVisible()
    const confirm = dialog.getByRole('button', { name: '解除', exact: true })
    const deleteCount = () =>
      requestCount(setup.fake, '/api/push/clawbot', 'DELETE')

    let release: (value: unknown) => void = () => undefined
    setup.fake.handlers.deleteClawbot = () =>
      new Promise((resolve) => {
        release = resolve
      })
    await confirm.click()
    await expect.poll(deleteCount).toBe(1)
    // 点两下只发一次。
    await confirm.evaluate((element) => {
      ;(element as HTMLElement).click()
    })
    expect(deleteCount()).toBe(1)
    // 弹窗还在处理时按系统返回：弹窗不关，还在这一页。
    await page.goBack()
    await expect(dialog).toBeVisible()
    await expect(page).toHaveURL('/settings/push/clawbot')
    // 失败：写原因，留在弹窗里。
    release(
      fakePushHttp(500, {
        error: { code: 'ERROR', message: '服务器开小差了' },
      }),
    )
    await expect(
      dialog.getByText('服务器开小差了', { exact: true }),
    ).toBeVisible()
    await expect(dialog).toBeVisible()
    await expect(page).toHaveURL('/settings/push/clawbot')
    // 断网发不出去：也写原因，留在弹窗里。
    setup.fake.handlers.deleteClawbot = () => fakePushNetworkError()
    await confirm.click()
    await expect.poll(deleteCount).toBe(2)
    await expect(
      dialog.getByText('解除失败，过一会儿再试', { exact: true }),
    ).toBeVisible()
    await page.context().setOffline(true)
    await expect(confirm).toBeDisabled()
    await page.context().setOffline(false)
    await expect(confirm).toBeEnabled()
    // 成功后，弹窗正在关时按系统返回：仍回到外面，不回到这一页或扫码页。
    delete setup.fake.handlers.deleteClawbot
    await page.evaluate(() => {
      const observer = new MutationObserver(() => {
        if (!document.querySelector('.hd-sheet')) {
          observer.disconnect()
          window.history.back()
        }
      })
      observer.observe(document.body, { childList: true, subtree: true })
    })
    await confirm.click()
    await expect
      .poll(() => new URL(page.url()).pathname)
      .toMatch(/^\/settings\/(push|reminders)$/)
    // 浏览器可能在退完弹窗垫的记录后才处理刚才那次系统返回。
    await page.waitForTimeout(200)
    expect(new URL(page.url()).pathname).toMatch(
      /^\/settings\/(push|reminders)$/,
    )
    await expect(page).not.toHaveURL('/settings/push/clawbot')
    await expect(page).not.toHaveURL('/settings/push/clawbot/bind')
    if (new URL(page.url()).pathname === '/settings/push') {
      await expect(heading(page, '微信推送')).toBeVisible()
      await page.goBack()
    }
    await expect(page).toHaveURL('/settings/reminders')
    await expect(heading(page, '提醒')).toBeVisible()
  })
})

test.describe('微信推送：加载、失败、断网、复制链接', () => {
  test('还没配好：出错样式写服务器还没配好；加载中骨架屏、失败重试', async ({
    page,
  }) => {
    const setup = await setupPush(page, {
      ready: false,
      clawbot: {
        state: 'none',
        boundAt: null,
        lastSpokeAt: null,
        remaining: 0,
      },
      serverchan: { state: 'none', boundAt: null, last4: null },
    })
    await gotoPush(page)
    const alert = page.locator('.hd-alert').filter({
      hasText: '服务器还没配好微信推送',
    })
    await expect(alert).toHaveCount(1)
    await expect(alert).not.toHaveAttribute('data-tone', /.*/)
    await expect(page.locator('.hd-card--list .hd-row')).toHaveCount(0)
    await expect(
      page.getByText('先绑一种，提醒会发到你的微信'),
    ).toHaveCount(0)
    await gotoPush(page, '/settings/push/clawbot/bind', '绑定微信')
    await expect(
      page.getByText('服务器还没配好微信推送', { exact: true }),
    ).toBeVisible()
    await expect(page.locator('.hd-field')).toHaveCount(0)

    setup.fake.state.ready = true
    let release: (value: unknown) => void = () => undefined
    setup.fake.handlers.get = () =>
      new Promise((resolve) => {
        release = resolve
      })
    await page.goto('/settings/push')
    await expect(heading(page, '微信推送')).toBeVisible({
      timeout: 15000,
    })
    await page.waitForTimeout(400)
    await expect(page.locator('.hd-skeleton').first()).toBeVisible()
    release(
      fakePushHttp(500, {
        error: { code: 'ERROR', message: '服务器开小差了' },
      }),
    )
    await expect(
      page.getByText('加载失败，请稍后重试', { exact: true }),
    ).toBeVisible()
    setup.fake.handlers.get = () => setup.fake.state
    await page.getByRole('button', { name: '重试', exact: true }).click()
    await expect(
      page.getByText('先绑一种，提醒会发到你的微信', { exact: true }),
    ).toBeVisible()
  })

  test('断网：行收起箭头点不开、按钮输入框禁用、预览照看、扫码停', async ({
    page,
  }) => {
    const setup = await setupPush(page, notBoundState())
    await gotoPush(page)
    await page.context().setOffline(true)
    await expect(page.locator('.hd-offline')).toContainText(
      '网络已断开，暂时不能修改',
    )
    const rows = mainRows(page)
    await expect(rows.nth(0).locator('.hd-row__end svg')).toHaveCount(0)
    await expect(rows.nth(1).locator('.hd-row__end svg')).toHaveCount(0)
    await rows.nth(0).click()
    await expect(page).toHaveURL('/settings/push')
    await rowByTitle(page, '在微信里长什么样').click()
    const preview = page.getByRole('dialog', { name: '在微信里长这样' })
    await expect(preview).toBeVisible()
    await preview.getByRole('button', { name: '看好了' }).click()
    await expect(preview).toHaveCount(0)
    await page.context().setOffline(false)
    await expect(page.locator('.hd-offline')).toHaveCount(0)

    // 扫码页断网就停，回来马上接着问。
    setup.fake.handlers.qr = () => ({
      url: FAKE_QR_URL,
      pending: FAKE_PENDING,
      expiresAt: new Date(FIXED_NOW_MS + 60 * 60_000).toISOString(),
    })
    setup.fake.handlers.check = (body) => ({
      status: 'waiting',
      pending: (body as { pending: string }).pending,
    })
    await page.goto('/settings/push/clawbot/bind')
    await expect(heading(page, '绑定微信')).toBeVisible({
      timeout: 15000,
    })
    await expect
      .poll(() => requestCount(setup.fake, '/api/push/clawbot/check', 'POST'))
      .toBeGreaterThanOrEqual(1)
    await page.context().setOffline(true)
    await expect(page.locator('.hd-offline')).toBeVisible()
    await expect(
      page.getByRole('radiogroup', { name: '微信在哪' }),
    ).toHaveAttribute('aria-disabled', 'true')
    await expect(
      page.getByRole('button', { name: '复制链接' }),
    ).toBeDisabled()
    const checksBefore = requestCount(
      setup.fake,
      '/api/push/clawbot/check',
      'POST',
    )
    await page.clock.fastForward(3000)
    expect(
      requestCount(setup.fake, '/api/push/clawbot/check', 'POST'),
    ).toBe(checksBefore)
    await page.context().setOffline(false)
    await expect
      .poll(() => requestCount(setup.fake, '/api/push/clawbot/check', 'POST'), {
        timeout: 800,
      })
      .toBeGreaterThan(checksBefore)
    await expect(
      page.getByRole('button', { name: '复制链接' }),
    ).toBeEnabled()

    // 填 SendKey 的输入框和按钮也禁用，教程照样能看。
    await page.goto('/settings/push/serverchan/bind')
    await expect(heading(page, 'Server酱')).toBeVisible({
      timeout: 15000,
    })
    await page.context().setOffline(true)
    await expect(
      page.getByLabel('SendKey', { exact: true }),
    ).toBeDisabled()
    await expect(
      page.getByRole('button', { name: '绑定，发一条试试' }),
    ).toBeDisabled()
    await rowByTitle(page, '微信里搜「方糖」，点进去').click()
    await expect(
      page.getByRole('dialog', { name: '第 1 步，共 7 步' }),
    ).toBeVisible()
    await page.context().setOffline(false)
  })

  test('提醒页断网时微信推送那一行收起箭头、点不开', async ({ page }) => {
    await setupPush(page, notBoundState())
    await page.goto('/settings/reminders')
    await expect(heading(page, '提醒')).toBeVisible({ timeout: 15000 })
    const pushRow = rowByTitle(page, '微信推送')
    await expect(pushRow.locator('.hd-row__end svg')).toHaveCount(1)
    await expect(pushRow).toHaveAttribute('href', '/settings/push')
    await page.context().setOffline(true)
    await expect(page.locator('.hd-offline')).toBeVisible()
    await expect(pushRow.locator('.hd-row__end svg')).toHaveCount(0)
    await expect(pushRow).not.toHaveAttribute('href', /.*/)
    await pushRow.click()
    await expect(page).toHaveURL('/settings/reminders')
    await expect(heading(page, '提醒')).toBeVisible()
    await page.context().setOffline(false)
    await expect(pushRow.locator('.hd-row__end svg')).toHaveCount(1)
    await pushRow.click()
    await expect(page).toHaveURL('/settings/push')
  })

  test('复制链接：成功 2.5 秒变回；失败露出可选中链接，不写复制好了', async ({
    page,
  }) => {
    const setup = await setupPush(page, notBoundState())
    await page.addInitScript(() => {
      const win = window as unknown as {
        __copyMode: 'ok' | 'fail'
        __copied: string
      }
      win.__copyMode = 'ok'
      win.__copied = ''
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: {
          writeText: async (text: string) => {
            if (win.__copyMode === 'fail') throw new Error('copy failed')
            win.__copied = text
          },
        },
      })
    })
    setup.fake.handlers.qr = () => ({
      url: FAKE_QR_URL,
      pending: FAKE_PENDING,
      expiresAt: new Date(FIXED_NOW_MS + 60 * 60_000).toISOString(),
    })
    await page.goto('/settings/push/clawbot/bind')
    await expect(heading(page, '绑定微信')).toBeVisible({
      timeout: 15000,
    })
    const copyButton = page.getByRole('button', { name: '复制链接' })
    await expect(copyButton).toBeVisible()
    await copyButton.click()
    await expect(
      page.getByRole('button', { name: '复制好了，去微信吧' }),
    ).toBeVisible()
    expect(
      await page.evaluate(
        () => (window as unknown as { __copied: string }).__copied,
      ),
    ).toBe(FAKE_QR_URL)
    await page.clock.fastForward(2500)
    await expect(
      page.getByRole('button', { name: '复制链接' }),
    ).toBeVisible()

    await page.evaluate(() => {
      ;(
        window as unknown as { __copyMode: 'ok' | 'fail' }
      ).__copyMode = 'fail'
    })
    await page.getByRole('button', { name: '复制链接' }).click()
    await expect(
      page.getByText('复制好了，去微信吧', { exact: true }),
    ).toHaveCount(0)
    const fallback = page.locator('[data-copy-fallback]')
    await expect(fallback).toHaveText(FAKE_QR_URL)
    const selectable = await fallback.evaluate((element) => {
      const style = getComputedStyle(element)
      return {
        userSelect: style.userSelect,
        webkitUserSelect: style.webkitUserSelect,
      }
    })
    expect(
      selectable.userSelect === 'text' ||
        selectable.webkitUserSelect === 'text',
    ).toBe(true)
  })
})

test.describe('微信推送：按需加载、二维码、适配和换人', () => {
  test('首页不加载这块；二维码代码只在选「在另一台」时加载', async ({
    page,
  }) => {
    const setup = await setupPush(page, notBoundState())
    const scripts: string[] = []
    page.on('request', (request) => {
      if (request.resourceType() === 'script') scripts.push(request.url())
    })
    await page.goto('/me')
    await expect(heading(page, '我的')).toBeVisible({ timeout: 15000 })
    expect(
      scripts.filter((url) => url.includes('/modules/push/')),
    ).toHaveLength(0)
    await gotoPush(page)
    expect(
      scripts.filter((url) => url.includes('/modules/push/')).length,
    ).toBeGreaterThan(0)
    setup.fake.handlers.qr = () => ({
      url: FAKE_QR_URL,
      pending: FAKE_PENDING,
      expiresAt: new Date(FIXED_NOW_MS + 60 * 60_000).toISOString(),
    })
    setup.fake.handlers.check = (body) => ({
      status: 'waiting',
      pending: (body as { pending: string }).pending,
    })
    await page.goto('/settings/push/clawbot/bind')
    await expect(page.getByRole('button', { name: '复制链接' })).toBeVisible({
      timeout: 15000,
    })
    expect(
      scripts.filter(
        (url) =>
          url.includes('QrCode.tsx') ||
          url.includes('qrcode-generator'),
      ),
    ).toHaveLength(0)
    await page.getByRole('radio', { name: '在另一台' }).click()
    await expect(page.locator('.hd-qr svg')).toBeVisible()
    expect(
      scripts.filter(
        (url) =>
          url.includes('QrCode.tsx') ||
          url.includes('qrcode-generator'),
      ).length,
    ).toBeGreaterThan(0)
  })

  test('二维码一格一格对得上，四周 4 格空白；夜间还是浅底', async ({
    page,
  }) => {
    const setup = await setupPush(page, notBoundState())
    setup.fake.handlers.qr = () => ({
      url: FAKE_QR_URL,
      pending: FAKE_PENDING,
      expiresAt: new Date(FIXED_NOW_MS + 60 * 60_000).toISOString(),
    })
    setup.fake.handlers.check = (body) => ({
      status: 'waiting',
      pending: (body as { pending: string }).pending,
    })
    await page.goto('/settings/push/clawbot/bind')
    await expect(heading(page, '绑定微信')).toBeVisible({
      timeout: 15000,
    })
    await page.getByRole('radio', { name: '在另一台' }).click()
    const svg = page.locator('.hd-qr svg')
    await expect(svg).toBeVisible()
    const geometry = await svg.evaluate((element) => ({
      viewBox: element.getAttribute('viewBox'),
      path: element.querySelector('path')?.getAttribute('d') ?? '',
    }))
    const qr = qrcode(0, 'M')
    qr.addData(FAKE_QR_URL)
    qr.make()
    const count = qr.getModuleCount()
    const expected: string[] = []
    for (let row = 0; row < count; row += 1) {
      for (let col = 0; col < count; col += 1) {
        if (qr.isDark(row, col)) expected.push(`${col + 4},${row + 4}`)
      }
    }
    const actual: string[] = []
    for (const match of geometry.path.matchAll(/M(\d+) (\d+)h1v1h-1z/g)) {
      actual.push(`${Number(match[1])},${Number(match[2])}`)
    }
    const sortKey = (value: string): string => {
      const [x, y] = value.split(',').map(Number)
      return `${String(y).padStart(4, '0')}:${String(x).padStart(4, '0')}`
    }
    expect(actual.sort((a, b) => sortKey(a).localeCompare(sortKey(b)))).toEqual(
      expected.sort((a, b) => sortKey(a).localeCompare(sortKey(b))),
    )
    expect(geometry.viewBox).toBe(`0 0 ${count + 8} ${count + 8}`)
    const coords = actual.map((value) => value.split(',').map(Number))
    expect(Math.min(...coords.map(([x]) => x ?? 0))).toBeGreaterThanOrEqual(4)
    expect(Math.min(...coords.map(([, y]) => y ?? 0))).toBeGreaterThanOrEqual(
      4,
    )
    expect(Math.max(...coords.map(([x]) => x ?? 0))).toBeLessThanOrEqual(
      count + 3,
    )
    expect(Math.max(...coords.map(([, y]) => y ?? 0))).toBeLessThanOrEqual(
      count + 3,
    )

    await page.evaluate(() => {
      document.documentElement.dataset.paper = 'dark'
    })
    const colors = await page.evaluate(() => {
      const card = document.querySelector<HTMLElement>('.hd-qr')
      const path = document.querySelector<SVGPathElement>('.hd-qr svg path')
      if (!card || !path) return null
      const cardStyle = getComputedStyle(card)
      return {
        paper: card.dataset.paper,
        background: cardStyle.backgroundColor,
        color: getComputedStyle(path).fill,
        cardColor: cardStyle.color,
      }
    })
    expect(colors).not.toBeNull()
    expect(colors?.paper).toBe('light')
    expect(colors?.background).toBe('rgb(251, 248, 241)')
    expect(colors?.cardColor).toBe('rgb(31, 29, 26)')
  })

  test('320 宽 125% 字号不横向滚动；弹窗里截图一屏放得下', async ({
    page,
  }) => {
    const setup = await setupPush(page, notBoundState())
    setup.fake.handlers.qr = () => ({
      url: FAKE_QR_URL,
      pending: FAKE_PENDING,
      expiresAt: new Date(FIXED_NOW_MS + 60 * 60_000).toISOString(),
    })
    setup.fake.handlers.check = (body) => ({
      status: 'waiting',
      pending: (body as { pending: string }).pending,
    })
    await page.setViewportSize({ width: 320, height: 720 })
    await page.goto('/settings/push/clawbot/bind')
    await expect(heading(page, '绑定微信')).toBeVisible({
      timeout: 15000,
    })
    await page.evaluate(() => {
      document.documentElement.style.fontSize = '125%'
    })
    await expectNoOverflow(page)
    await page.getByRole('radio', { name: '在另一台' }).click()
    await expect(page.locator('.hd-qr svg')).toBeVisible()
    await expectNoOverflow(page)

    await page.goto('/settings/push/serverchan/bind')
    await expect(heading(page, 'Server酱')).toBeVisible({
      timeout: 15000,
    })
    await page.evaluate(() => {
      document.documentElement.style.fontSize = '125%'
    })
    await expectNoOverflow(page)
    await rowByTitle(page, '微信里搜「方糖」，点进去').click()
    const guide = page.getByRole('dialog', { name: '第 1 步，共 7 步' })
    await expect(guide).toBeVisible()
    await expectNoOverflow(page)

    await guide.evaluate(async (element) => {
      await Promise.all(
        element
          .getAnimations()
          .map((animation) => animation.finished.catch(() => undefined)),
      )
    })
    await page.setViewportSize({ width: 390, height: 844 })
    const fit = await guide.evaluate((element) => {
      const img = element.querySelector<HTMLImageElement>(
        '.hd-shot__pic[data-fit] img',
      )
      const sheet = element.querySelector<HTMLElement>('.hd-sheet__body')
      const footer = element.querySelector<HTMLElement>('.hd-sheet__foot')
      if (!img || !sheet || !footer) return null
      const imgRect = img.getBoundingClientRect()
      const sheetRect = element.getBoundingClientRect()
      const footerRect = footer.getBoundingClientRect()
      return {
        imgTop: imgRect.top,
        imgBottom: imgRect.bottom,
        sheetTop: sheetRect.top,
        footerTop: footerRect.top,
        viewportHeight: window.innerHeight,
        overflow: sheet.scrollWidth - sheet.clientWidth,
      }
    })
    expect(fit).not.toBeNull()
    expect(fit?.imgTop).toBeGreaterThanOrEqual(fit?.sheetTop ?? 0)
    expect(fit?.imgBottom).toBeLessThanOrEqual(fit?.footerTop ?? 0)
    expect(fit?.imgBottom).toBeLessThanOrEqual(fit?.viewportHeight ?? 0)
    expect(fit?.overflow ?? 0).toBeLessThanOrEqual(1)
  })

  test('换用户登录看不到前一个人的 pending', async ({ page }) => {
    const setup = await setupPush(page, notBoundState())
    setup.fake.handlers.qr = () => ({
      url: FAKE_QR_URL,
      pending: FAKE_PENDING,
      expiresAt: new Date(FIXED_NOW_MS + 60 * 60_000).toISOString(),
    })
    setup.fake.handlers.check = (body) => ({
      status: 'waiting',
      pending: (body as { pending: string }).pending,
    })
    await page.goto('/settings/push/clawbot/bind')
    await expect(heading(page, '绑定微信')).toBeVisible({
      timeout: 15000,
    })
    await expect
      .poll(async () =>
        page.evaluate(() => Object.values(sessionStorage).join('|')),
      )
      .toContain(FAKE_PENDING)

    await page.goto('/settings/account')
    await expect(heading(page, '账号与安全')).toBeVisible({
      timeout: 15000,
    })
    await page.getByRole('button', { name: '退出登录' }).click()
    await expect(page).toHaveURL('/login')
    expect(
      await page.evaluate(() => Object.values(sessionStorage).join('|')),
    ).not.toContain(FAKE_PENDING)

    setup.fake.requests.length = 0
    setup.fake.handlers.qr = () => ({
      url: FAKE_QR_URL,
      pending: 'FAKEPENDINGTOKENFORTEST0000000009',
      expiresAt: new Date(FIXED_NOW_MS + 60 * 60_000).toISOString(),
    })
    setup.setUser({ username: 'xiaobo', nickname: '小波', role: 'user' })
    await page.goto('/settings/push/clawbot/bind')
    await expect(heading(page, '绑定微信')).toBeVisible({
      timeout: 15000,
    })
    await expect
      .poll(() => requestCount(setup.fake, '/api/push/clawbot/qr', 'POST'))
      .toBeGreaterThanOrEqual(1)
    const checks = requestsFor(
      setup.fake,
      '/api/push/clawbot/check',
      'POST',
    )
    for (const check of checks) {
      expect((check.body as { pending?: string }).pending).not.toBe(
        FAKE_PENDING,
      )
    }
  })
})


test.describe('微信推送：由微信助理代发', () => {
  const ASSISTANT_NOTE =
    '去微信助理的设置页，看「最近一次出错」写了什么。'
  const ASSISTANT_ROW_SUB_UNBOUND =
    '绑上它当备用，微信助理发不出去时自动改用它。免费每天 5 条'

  function assistantState(
    state: 'ok' | 'paused' | 'failed',
    sc: 'none' | 'ok' | 'broken' = 'none',
  ): FakePushApi['state'] {
    return {
      ready: true,
      clawbot: {
        state: 'none',
        boundAt: null,
        lastSpokeAt: null,
        remaining: 0,
      },
      serverchan: {
        state: sc,
        boundAt: sc === 'none' ? null : '2026-12-24T02:00:00.000Z',
        last4: sc === 'none' ? null : 'x7Kd',
      },
      assistant: { state },
    }
  }

  test('微信助理 9 格：外面、点进去、提醒页，320/390 宽和浅色/夜间都不溢出', async ({
    page,
  }) => {
    test.setTimeout(90000)
    const setup = await setupPush(page, assistantState('ok', 'none'))
    type AState = 'ok' | 'paused' | 'failed'
    type ScState = 'none' | 'ok' | 'broken'
    const cases: Array<{
      a: AState
      sc: ScState
      alert: string | null
      alertTone: string
      clawSub: string
      clawEnd: string
      scSub: string
      scEnd: string
      action: string | null
      ten: string | null
      testNote: boolean
      tag: string
      detailAlert: string | null
      detailSteps: boolean
    }> = [
      {
        a: 'ok',
        sc: 'none',
        alert: null,
        alertTone: '',
        clawSub: '由它代发，不用扫码',
        clawEnd: '在用',
        scSub: ASSISTANT_ROW_SUB_UNBOUND,
        scEnd: '没绑',
        action: '发一条测试',
        ten: TEN_ASSISTANT_NORMAL_ALONE,
        testNote: false,
        tag: '已绑定',
        detailAlert: null,
        detailSteps: false,
      },
      {
        a: 'ok',
        sc: 'ok',
        alert: null,
        alertTone: '',
        clawSub: '平时用它发',
        clawEnd: '在用',
        scSub: '微信助理发不出去时，自动改用它',
        scEnd: '备用',
        action: '发一条测试',
        ten: TEN_ASSISTANT_SPARE,
        testNote: false,
        tag: '已绑定',
        detailAlert: null,
        detailSteps: false,
      },
      {
        a: 'ok',
        sc: 'broken',
        alert: '提醒照常发，但备用的 Server酱 用不了了',
        alertTone: 'warning',
        clawSub: '平时用它发',
        clawEnd: '在用',
        scSub: '要重新填一次 SendKey',
        scEnd: '用不了了',
        action: '重新填 SendKey',
        ten: TEN_ASSISTANT_NORMAL,
        testNote: false,
        tag: '备用的要重新填',
        detailAlert: null,
        detailSteps: false,
      },
      {
        a: 'paused',
        sc: 'none',
        alert: '提醒停了，去跟微信助理说一句就好',
        alertTone: 'warning',
        clawSub: '跟它说一句就好',
        clawEnd: '停了',
        scSub: ASSISTANT_ROW_SUB_UNBOUND,
        scEnd: '没绑',
        action: '发一条测试',
        ten: TEN_ASSISTANT_NORMAL_ALONE,
        testNote: false,
        tag: '要说句话',
        detailAlert: '它停了，去微信里说一句就好',
        detailSteps: true,
      },
      {
        a: 'paused',
        sc: 'ok',
        alert:
          '微信助理发不出去，先改用 Server酱 发。它收到你的消息，恢复以后会换回来',
        alertTone: 'info',
        clawSub: '跟它说一句就好',
        clawEnd: '停了',
        scSub: '微信助理发不出去时，自动改用它',
        scEnd: '在用',
        action: '发一条测试',
        ten: TEN_ASSISTANT_SPARE,
        testNote: false,
        tag: '先用 Server酱',
        detailAlert: '它停了，去微信里说一句就好',
        detailSteps: true,
      },
      {
        a: 'paused',
        sc: 'broken',
        alert: '提醒停了，去跟微信助理说一句就好',
        alertTone: 'warning',
        clawSub: '跟它说一句就好',
        clawEnd: '停了',
        scSub: '要重新填一次 SendKey',
        scEnd: '用不了了',
        action: '发一条测试',
        ten: TEN_ASSISTANT_NORMAL,
        testNote: false,
        tag: '要说句话',
        detailAlert: '它停了，去微信里说一句就好',
        detailSteps: true,
      },
      {
        a: 'failed',
        sc: 'none',
        alert: '微信助理出错了，提醒发不出去',
        alertTone: '',
        clawSub: '去它的设置页看看',
        clawEnd: '出错了',
        scSub: ASSISTANT_ROW_SUB_UNBOUND,
        scEnd: '没绑',
        action: '发一条测试',
        ten: null,
        testNote: true,
        tag: '发不出去',
        detailAlert: '它自己出错了，去它的设置页看「最近一次出错」',
        detailSteps: false,
      },
      {
        a: 'failed',
        sc: 'ok',
        alert:
          '微信助理出错了，先改用 Server酱 发。它恢复以后会换回来',
        alertTone: 'info',
        clawSub: '去它的设置页看看',
        clawEnd: '出错了',
        scSub: '微信助理发不出去时，自动改用它',
        scEnd: '在用',
        action: '发一条测试',
        ten: null,
        testNote: true,
        tag: '先用 Server酱',
        detailAlert: '它自己出错了，去它的设置页看「最近一次出错」',
        detailSteps: false,
      },
      {
        a: 'failed',
        sc: 'broken',
        alert: '两种都用不了了，提醒发不出去',
        alertTone: '',
        clawSub: '去它的设置页看看',
        clawEnd: '出错了',
        scSub: '要重新填一次 SendKey',
        scEnd: '用不了了',
        action: '发一条测试',
        ten: null,
        testNote: true,
        tag: '发不出去',
        detailAlert: '它自己出错了，去它的设置页看「最近一次出错」',
        detailSteps: false,
      },
    ]

    for (const item of cases) {
      setup.fake.state.assistant = { state: item.a }
      setup.fake.state.serverchan = {
        state: item.sc,
        boundAt: item.sc === 'none' ? null : BOUND_AT,
        last4: item.sc === 'none' ? null : 'x7Kd',
      }
      await gotoPush(page)
      const clawRow = rowByTitle(page, '微信助理')
      const scRow = rowByTitle(page, 'Server酱')
      await expect(clawRow.locator('.hd-row__sub')).toHaveText(item.clawSub)
      await expect(clawRow.locator('.hd-row__end')).toHaveText(item.clawEnd)
      await expect(scRow.locator('.hd-row__sub')).toHaveText(item.scSub)
      await expect(scRow.locator('.hd-row__end')).toHaveText(item.scEnd)
      if (item.alert) {
        const alert = page.locator('.hd-alert').filter({ hasText: item.alert })
        await expect(alert).toHaveCount(1)
        if (item.alertTone) {
          await expect(alert).toHaveAttribute('data-tone', item.alertTone)
        }
      } else {
        await expect(
          page.locator('.hd-alert').filter({
            hasText: /微信助理出错|提醒停了|提醒照常发|两种都用不了/,
          }),
        ).toHaveCount(0)
      }
      if (item.action) {
        await expect(
          page.getByRole('button', { name: item.action, exact: true }),
        ).toBeVisible()
      } else {
        for (const name of ['发一条测试', '重新绑定', '重新填 SendKey']) {
          await expect(
            page.getByRole('button', { name, exact: true }),
          ).toHaveCount(0)
        }
      }
      if (item.ten) {
        await expect(
          page.locator('.hd-alert').filter({ hasText: item.ten }),
        ).toHaveCount(1)
      } else {
        await expect(
          page.locator('.hd-alert').filter({ hasText: TEN_ASSISTANT_NORMAL }),
        ).toHaveCount(0)
        await expect(
          page.locator('.hd-alert').filter({ hasText: TEN_ASSISTANT_SPARE }),
        ).toHaveCount(0)
      }
      if (item.testNote) {
        await expect(page.getByText(ASSISTANT_NOTE, { exact: true })).toBeVisible()
      } else {
        await expect(page.getByText(ASSISTANT_NOTE, { exact: true })).toHaveCount(0)
      }
      await expect(page.getByText('先绑一种，提醒会发到你的微信')).toHaveCount(0)

      // 320/390 宽 × 浅色/夜间都不横向滚动。
      for (const width of [390, 320]) {
        await page.setViewportSize({ width, height: 800 })
        for (const paper of ['light', 'dark']) {
          await page.evaluate((value) => {
            document.documentElement.dataset.paper = value
          }, paper)
          await expectNoOverflow(page)
          await expect(clawRow).toBeVisible()
          if (item.alert) {
            await expect(
              page.locator('.hd-alert').filter({ hasText: item.alert }),
            ).toBeVisible()
          }
        }
      }
      await page.setViewportSize({ width: 390, height: 844 })

      // 点进去：标题、第一行、提示、两步、测试按钮，没有换一个/解除绑定。
      setup.fake.state.assistant = { state: item.a }
      await gotoPush(page, '/settings/push/clawbot', '微信助理')
      await expect(
        page.getByText('你的提醒由微信助理代发', { exact: true }),
      ).toBeVisible()
      await expect(
        page.getByText('不用扫码。是部署时填好的，在这里改不了', {
          exact: true,
        }),
      ).toBeVisible()
      if (item.detailAlert) {
        await expect(
          page.locator('.hd-alert').filter({ hasText: item.detailAlert }),
        ).toHaveCount(1)
      }
      if (item.detailSteps) {
        await expect(
          page.getByText('打开微信里跟微信助理的聊天', { exact: true }),
        ).toBeVisible()
        await expect(
          page.getByText('说完点「发一条测试」，看好了没有', { exact: true }),
        ).toBeVisible()
        await expect(
          page.getByText('说完以后，这里会自己变', { exact: true }),
        ).toHaveCount(0)
      }
      await expect(
        page.getByRole('button', { name: '发一条测试', exact: true }),
      ).toBeVisible()
      await expect(page.getByText('换一个微信', { exact: true })).toHaveCount(0)
      await expect(page.getByRole('button', { name: '解除绑定' })).toHaveCount(0)
      const assistantCareNote =
        '刷新用的话、快满一天的提醒，在微信助理的设置页里改。'
      if (item.a === 'failed') {
        await expect(
          page.getByText(assistantCareNote, { exact: true }),
        ).toHaveCount(0)
      } else {
        await expect(
          page.getByText(assistantCareNote, { exact: true }),
        ).toBeVisible()
      }
      if (item.a === 'failed') {
        await expect(page.getByText(ASSISTANT_NOTE, { exact: true })).toHaveCount(0)
        await expect(page.getByText(TEN_ASSISTANT_NORMAL, { exact: true })).toHaveCount(0)
        await expect(page.getByText(TEN_ASSISTANT_NORMAL_ALONE, { exact: true })).toHaveCount(0)
        await expect(page.getByText(TEN_ASSISTANT_SPARE, { exact: true })).toHaveCount(0)
      } else if (item.sc === 'none') {
        await expect(page.getByText(TEN_ASSISTANT_NORMAL_ALONE, { exact: true })).toBeVisible()
      } else if (item.sc === 'ok') {
        await expect(page.getByText(TEN_ASSISTANT_SPARE, { exact: true })).toBeVisible()
      } else {
        await expect(page.getByText(TEN_ASSISTANT_NORMAL, { exact: true })).toBeVisible()
      }

      // 提醒页那一行。
      setup.fake.state.assistant = { state: item.a }
      setup.fake.state.serverchan = {
        state: item.sc,
        boundAt: item.sc === 'none' ? null : BOUND_AT,
        last4: item.sc === 'none' ? null : 'x7Kd',
      }
      await page.goto('/settings/reminders')
      await expect(heading(page, '提醒')).toBeVisible({ timeout: 15000 })
      await expect(rowByTitle(page, '微信推送').locator('.hd-row__end')).toHaveText(
        item.tag,
      )
    }
  })

  test('直接打开扫码地址转到点进去那一页，不去要二维码；停了出错了不自动问', async ({
    page,
  }) => {
    const setup = await setupPush(page, assistantState('paused', 'none'))
    await page.goto('/settings/push/clawbot/bind')
    await expect(page).toHaveURL('/settings/push/clawbot')
    await expect(heading(page, '微信助理')).toBeVisible({ timeout: 15000 })
    expect(requestCount(setup.fake, '/api/push/clawbot/qr', 'POST')).toBe(0)
    await expect(
      page.getByText('打开微信里跟微信助理的聊天', { exact: true }),
    ).toBeVisible()
    await expect(
      page.getByText('说完以后，这里会自己变', { exact: true }),
    ).toHaveCount(0)
    await page.clock.fastForward(15000)
    expect(requestCount(setup.fake, '/api/push/clawbot/poll', 'POST')).toBe(0)

    // 出错了也不自动问。
    setup.fake.state.assistant = { state: 'failed' }
    await gotoPush(page, '/settings/push/clawbot', '微信助理')
    await page.clock.fastForward(15000)
    expect(requestCount(setup.fake, '/api/push/clawbot/poll', 'POST')).toBe(0)
    await expect(
      page.locator('.hd-alert').filter({
        hasText: '它自己出错了，去它的设置页看「最近一次出错」',
      }),
    ).toHaveCount(1)
  })

  test('停了、出错了也留着发一条测试；结果顶替最上面提示；发出去了马上变回正常', async ({
    page,
  }) => {
    const setup = await setupPush(page, assistantState('paused', 'none'))
    await gotoPush(page)
    await expect(
      page.locator('.hd-alert').filter({
        hasText: '提醒停了，去跟微信助理说一句就好',
      }),
    ).toHaveCount(1)

    // 停了点测试，返回 paused：写「先去跟微信助理说一句」，顶替原来的提示。
    setup.fake.handlers.test = () => ({
      result: 'paused' as const,
      via: 'assistant' as const,
      fellBack: false,
      push: assistantState('paused', 'none'),
    })
    await page.getByRole('button', { name: '发一条测试' }).click()
    await expect(
      page.getByText('没发出去，先去跟微信助理说一句，再试一次', {
        exact: true,
      }),
    ).toBeVisible()
    await expect(
      page.locator('.hd-alert').filter({
        hasText: '提醒停了，去跟微信助理说一句就好',
      }),
    ).toHaveCount(0)

    // 出错了点测试，返回 failed：写「没发出去，过一会儿再试」，顶替原来的提示。
    setup.fake.state.assistant = { state: 'failed' }
    await gotoPush(page)
    await expect(
      page.locator('.hd-alert').filter({
        hasText: '微信助理出错了，提醒发不出去',
      }),
    ).toHaveCount(1)
    await expect(page.getByText(ASSISTANT_NOTE, { exact: true })).toBeVisible()
    setup.fake.handlers.test = () => ({
      result: 'failed' as const,
      via: 'assistant' as const,
      fellBack: false,
      push: assistantState('failed', 'none'),
    })
    await page.getByRole('button', { name: '发一条测试' }).click()
    await expect(
      page.getByText('没发出去，过一会儿再试', { exact: true }),
    ).toBeVisible()
    await expect(
      page.locator('.hd-alert').filter({
        hasText: '微信助理出错了，提醒发不出去',
      }),
    ).toHaveCount(0)

    // 发出去了：马上变回正常，提示写「用微信助理发出去了」。
    setup.fake.state.assistant = { state: 'ok' }
    setup.fake.state.serverchan = {
      state: 'ok',
      boundAt: BOUND_AT,
      last4: 'x7Kd',
    }
    await gotoPush(page)
    setup.fake.handlers.test = () => {
      const push = assistantState('ok', 'ok')
      setup.fake.state.assistant = { state: 'ok' }
      return {
        result: 'sent' as const,
        via: 'assistant' as const,
        fellBack: false,
        push,
      }
    }
    await page.getByRole('button', { name: '发一条测试' }).click()
    await expect(
      page.getByText('用微信助理发出去了，去微信看看', { exact: true }),
    ).toBeVisible()
    await expect(
      page.getByText('微信助理出错了，提醒发不出去', { exact: true }),
    ).toHaveCount(0)

    // 两种都绑，没发出去改用 Server酱。
    setup.fake.handlers.test = () => ({
      result: 'sent' as const,
      via: 'serverchan' as const,
      fellBack: true,
      push: assistantState('paused', 'ok'),
    })
    await page.getByRole('button', { name: '发一条测试' }).click()
    await expect(
      page.getByText('微信助理没发出去，改用 Server酱 发了，去微信看看', {
        exact: true,
      }),
    ).toBeVisible()
  })

  test('点进去带 via=assistant；Server酱 备用说明和解除说明换成微信助理', async ({
    page,
  }) => {
    const setup = await setupPush(page, assistantState('ok', 'none'))
    await gotoPush(page, '/settings/push/clawbot', '微信助理')
    let testVia: unknown = null
    setup.fake.handlers.test = (body) => {
      testVia = (body as { via?: string } | undefined)?.via
      return {
        result: 'sent' as const,
        via: 'assistant' as const,
        fellBack: false,
        push: assistantState('ok', 'none'),
      }
    }
    await page.getByRole('button', { name: '发一条测试' }).click()
    await expect(
      page.getByText('发出去了，去微信看看', { exact: true }),
    ).toBeVisible()
    expect(testVia).toBe('assistant')

    setup.fake.state.serverchan = {
      state: 'none',
      boundAt: null,
      last4: null,
    }
    await page.goto('/settings/push/serverchan/bind')
    await expect(heading(page, 'Server酱')).toBeVisible({ timeout: 15000 })
    await expect(
      page.getByText(
        '绑上它当备用。平时还是用微信助理，发不出去时自动改用它',
        { exact: true },
      ),
    ).toBeVisible()

    setup.fake.state.serverchan = {
      state: 'ok',
      boundAt: BOUND_AT,
      last4: 'x7Kd',
    }
    await gotoPush(page, '/settings/push/serverchan', 'Server酱')
    await page.getByRole('button', { name: '解除绑定' }).click()
    const sheet = page.getByRole('dialog', { name: '解除 Server酱？' })
    await expect(
      sheet.getByText(
        '以后就没有备用了，微信助理发不出去时，会收不到提醒。设好的提醒都还在。',
        { exact: true },
      ),
    ).toBeVisible()
  })
})

test.describe('微信推送：省条数', () => {
  const boundClawOk = {
    ready: true,
    clawbot: {
      state: 'ok' as const,
      boundAt: BOUND_AT,
      lastSpokeAt: '2026-12-24T01:00:00.000Z',
      remaining: 10,
    },
    serverchan: { state: 'none' as const, boundAt: null, last4: null },
  }

  async function openClawbotDetail(page: Page): Promise<void> {
    await gotoPush(page, '/settings/push/clawbot', '微信ClawBot')
    await expect(page.getByRole('heading', { name: '省条数' })).toBeVisible({
      timeout: 15000,
    })
  }

  test('省条数三行和三个弹窗：每个选项、拦词、空着、插字、取消不存、确定才存', async ({
    page,
  }) => {
    test.setTimeout(90000)
    const setup = await setupPush(page, boundClawOk)
    await openClawbotDetail(page)

    const refreshRow = rowByTitle(page, '刷新用的话')
    const tenRow = rowByTitle(page, '几条没回提醒我')
    const nudgeRow = rowByTitle(page, '快满一天提醒我')
    await expect(refreshRow.locator('.hd-row__sub')).toHaveText(
      '发「/」就重新算条数，它不回',
    )
    await expect(tenRow.locator('.hd-row__sub')).toHaveText(
      '连着 8 条没回，顺带提醒你回一句',
    )
    await expect(tenRow.locator('.hd-row__end')).toHaveText('开')
    await expect(nudgeRow.locator('.hd-row__sub')).toHaveText(
      '约 20 小时没说话，提醒你回一句',
    )
    await expect(nudgeRow.locator('.hd-row__end')).toHaveText('开')
    await expect(page.getByText(TEN_NORMAL_ALONE, { exact: true })).toBeVisible()

    // 刷新用的话：说明、默认值、两个选项
    await refreshRow.click()
    let dialog = page.getByRole('dialog', { name: '刷新用的话' })
    await expect(dialog).toBeVisible()
    await expect(
      dialog.getByText('跟 ClawBot 说什么都能重新算条数。不想聊，就发这句。', {
        exact: true,
      }),
    ).toBeVisible()
    const wordInput = dialog.getByLabel('发这句', { exact: true })
    await expect(wordInput).toHaveValue('/')
    await expect(wordInput).toHaveAttribute('maxlength', '20')
    await expect(
      dialog.getByText('要一字不差。可以换成顺手的，比如「在」', {
        exact: true,
      }),
    ).toBeVisible()
    await expect(dialog.getByRole('radio', { name: '不回' })).toBeChecked()
    await expect(dialog.getByText('不占条数', { exact: true })).toBeVisible()
    await expect(dialog.getByLabel('回什么', { exact: true })).toHaveCount(0)

    await dialog.getByRole('radio', { name: '回一句' }).click()
    await expect(dialog.getByText('回的这句也算 1 条', { exact: true })).toBeVisible()
    const replyInput = dialog.getByLabel('回什么', { exact: true })
    await expect(replyInput).toHaveValue('收到，接着给你发提醒')
    await expect(replyInput).toHaveAttribute('maxlength', '40')
    await expect(dialog.getByText('微信里会看到', { exact: true })).toBeVisible()
    await expect(
      dialog.getByText('【小日子】收到，接着给你发提醒', { exact: true }),
    ).toBeVisible()

    // 空着和拦词
    await wordInput.fill('   ')
    await dialog.getByRole('button', { name: '确定', exact: true }).click()
    await expect(dialog.getByText('写一句，不能空着', { exact: true })).toBeVisible()
    await expect(dialog).toBeVisible()
    await wordInput.fill('月 经')
    await expect(
      dialog.getByText('微信通知别人也看得到，换个说法吧，比如「特殊日子」', {
        exact: true,
      }),
    ).toBeVisible()
    await dialog.getByRole('button', { name: '确定', exact: true }).click()
    await expect(dialog).toBeVisible()
    await expect(refreshRow.locator('.hd-row__sub')).toHaveText(
      '发「/」就重新算条数，它不回',
    )

    // 改了再取消不存
    await wordInput.fill('在')
    await replyInput.fill('收到啦')
    await dialog.getByRole('button', { name: '取消', exact: true }).click()
    await expect(dialog).toHaveCount(0)
    expect(setup.prefs.state.notify.clawbot).toEqual({
      word: '/',
      reply: null,
      ten: { enabled: true, at: 8 },
      nudge: { enabled: true },
    })

    // 点确定才存：刷新用的话跟着变，10 条的提示也跟着变
    await refreshRow.click()
    dialog = page.getByRole('dialog', { name: '刷新用的话' })
    await dialog.getByLabel('发这句', { exact: true }).fill('在')
    await dialog.getByRole('radio', { name: '回一句' }).click()
    const reply2 = dialog.getByLabel('回什么', { exact: true })
    await reply2.fill('收到啦')
    await dialog.getByRole('button', { name: '确定', exact: true }).click()
    await expect(dialog).toHaveCount(0)
    await expect(refreshRow.locator('.hd-row__sub')).toHaveText(
      '发「在」就重新算条数，它回一句',
    )
    await expect(
      page.getByText(
        `${TEN_NORMAL_BASE}，不想聊就发「在」。建议两种都绑上`,
        { exact: true },
      ),
    ).toBeVisible()
    expect(setup.prefs.state.notify.clawbot).toEqual({
      word: '在',
      reply: '收到啦',
      ten: { enabled: true, at: 8 },
      nudge: { enabled: true },
    })
    // 回来默认选回一句时用存着的回来
    await refreshRow.click()
    dialog = page.getByRole('dialog', { name: '刷新用的话' })
    await expect(dialog.getByLabel('发这句', { exact: true })).toHaveValue('在')
    await expect(dialog.getByRole('radio', { name: '回一句' })).toBeChecked()
    await expect(dialog.getByLabel('回什么', { exact: true })).toHaveValue('收到啦')
    await dialog.getByRole('radio', { name: '不回' }).click()
    await dialog.getByRole('button', { name: '确定', exact: true }).click()
    await expect(dialog).toHaveCount(0)
    expect(setup.prefs.state.notify.clawbot.reply).toBeNull()
    await expect(refreshRow.locator('.hd-row__sub')).toHaveText(
      '发「在」就重新算条数，它不回',
    )

    // 几条没回：默认文字、三种条数、说明跟着变
    await tenRow.click()
    dialog = page.getByRole('dialog', { name: '几条没回提醒我' })
    await expect(dialog).toBeVisible()
    await expect(dialog.getByRole('switch', { name: '提醒我' })).toBeChecked()
    await expect(dialog.getByText('连着几条没回', { exact: true })).toBeVisible()
    const tenBox = dialog.getByLabel('提醒的话', { exact: true })
    await expect(tenBox).toHaveValue(
      '连着 {几条} 条没回了，回我一个「{刷新用的话}」，就能接着收提醒',
    )
    await expect(tenBox).toHaveAttribute('maxlength', '40')
    await expect(dialog.getByRole('radio', { name: '8 条' })).toBeChecked()
    await expect(
      dialog.getByText(
        '发到第 8 条就说，最稳。这句跟在那条提醒后面，不多占条数。你回了，就重新数。',
        { exact: true },
      ),
    ).toBeVisible()
    await expect(dialog.getByText('微信里会看到', { exact: true })).toBeVisible()
    await expect(dialog.locator('.hd-card')).toContainText(
      '连着 8 条没回了，回我一个「在」，就能接着收提醒',
    )
    await dialog.getByRole('radio', { name: '9 条' }).click()
    await expect(
      dialog.getByText(
        '发到第 9 条才说，后面大约只剩 1 条。这句跟在那条提醒后面，不多占条数。你回了，就重新数。',
        { exact: true },
      ),
    ).toBeVisible()
    await dialog.getByRole('radio', { name: '10 条' }).click()
    await expect(
      dialog.getByText(
        '发到第 10 条才说。大约就是最后一条，偶尔会来不及。这句跟在那条提醒后面，不多占条数。你回了，就重新数。',
        { exact: true },
      ),
    ).toBeVisible()
    await expect(dialog.locator('.hd-card')).toContainText(
      '连着 10 条没回了，回我一个「在」，就能接着收提醒',
    )

    // 插入按钮插到光标处；满字数时不插
    await tenBox.fill('ab')
    await tenBox.evaluate((element: HTMLTextAreaElement) => {
      element.focus()
      element.setSelectionRange(1, 1)
    })
    await dialog.getByRole('button', { name: '＋ 几条' }).click()
    await expect(tenBox).toHaveValue('a{几条}b')
    await tenBox.fill('a'.repeat(39))
    await dialog.getByRole('button', { name: '＋ 几条' }).click()
    await expect(tenBox).toHaveValue('a'.repeat(39))
    await tenBox.fill('a'.repeat(40))
    await dialog.getByRole('button', { name: '＋ 刷新用的话' }).click()
    await expect(tenBox).toHaveValue('a'.repeat(40))
    await dialog.getByRole('button', { name: '用回原来的' }).click()
    await expect(tenBox).toHaveValue(
      '连着 {几条} 条没回了，回我一个「{刷新用的话}」，就能接着收提醒',
    )
    // 拦词不能存
    await tenBox.fill('月经')
    await expect(
      dialog.getByText('微信通知别人也看得到，换个说法吧，比如「特殊日子」', {
        exact: true,
      }),
    ).toBeVisible()
    await dialog.getByRole('button', { name: '确定', exact: true }).click()
    await expect(dialog).toBeVisible()
    await tenBox.fill('还有 {几条} 条，回「{刷新用的话}」')
    await expect(dialog.locator('.hd-card')).toContainText(
      '还有 10 条，回「在」',
    )
    await dialog.getByRole('button', { name: '确定', exact: true }).click()
    await expect(dialog).toHaveCount(0)
    await expect(tenRow.locator('.hd-row__sub')).toHaveText(
      '连着 10 条没回，顺带提醒你回一句',
    )
    expect(setup.prefs.state.notify.clawbot.ten).toEqual({
      enabled: true,
      at: 10,
      text: '还有 {几条} 条，回「{刷新用的话}」',
    })

    // 关了提醒我：下面收起，存成关
    await tenRow.click()
    dialog = page.getByRole('dialog', { name: '几条没回提醒我' })
    await dialog.getByRole('switch', { name: '提醒我' }).click()
    await expect(dialog.getByText('连着几条没回', { exact: true })).toHaveCount(0)
    await expect(dialog.getByLabel('提醒的话', { exact: true })).toHaveCount(0)
    await dialog.getByRole('button', { name: '确定', exact: true }).click()
    await expect(dialog).toHaveCount(0)
    await expect(tenRow.locator('.hd-row__end')).toHaveText('关')
    expect(setup.prefs.state.notify.clawbot.ten.enabled).toBe(false)

    // 快满一天的弹窗：默认文字、说明、只有刷新用的话按钮；没改存成空的
    await nudgeRow.click()
    dialog = page.getByRole('dialog', { name: '快满一天提醒我' })
    await expect(dialog).toBeVisible()
    await expect(dialog.getByRole('switch', { name: '提醒我' })).toBeChecked()
    await expect(
      dialog.getByText(
        '约 20 小时没跟 ClawBot 说话，就提醒一次，也算 1 条。你不回，它就不再催。晚上 11 点到早上 8 点不发，会提前到 11 点以前，按你手机的时间算。',
        { exact: true },
      ),
    ).toBeVisible()
    const nudgeBox = dialog.getByLabel('提醒的话', { exact: true })
    await expect(nudgeBox).toHaveValue(
      '快一天没说话了，回我一个「{刷新用的话}」，就能接着收提醒',
    )
    await expect(dialog.getByRole('button', { name: '＋ 几条' })).toHaveCount(0)
    await expect(dialog.getByRole('button', { name: '＋ 刷新用的话' })).toBeVisible()
    await expect(dialog.locator('.hd-card')).toContainText(
      '快一天没说话了，回我一个「在」，就能接着收提醒',
    )
    await nudgeBox.fill('快一天了，回「{刷新用的话}」')
    await dialog.getByRole('button', { name: '用回原来的' }).click()
    await expect(nudgeBox).toHaveValue(
      '快一天没说话了，回我一个「{刷新用的话}」，就能接着收提醒',
    )
    await nudgeBox.fill('   ')
    await dialog.getByRole('button', { name: '确定', exact: true }).click()
    await expect(dialog).toHaveCount(0)
    expect(setup.prefs.state.notify.clawbot.nudge).toEqual({ enabled: true })
    expect('text' in setup.prefs.state.notify.clawbot.nudge).toBe(false)
    // 关掉快满一天
    await nudgeRow.click()
    dialog = page.getByRole('dialog', { name: '快满一天提醒我' })
    await dialog.getByRole('switch', { name: '提醒我' }).click()
    await expect(dialog.getByLabel('提醒的话', { exact: true })).toHaveCount(0)
    await dialog.getByRole('button', { name: '确定', exact: true }).click()
    await expect(nudgeRow.locator('.hd-row__end')).toHaveText('关')
    expect(setup.prefs.state.notify.clawbot.nudge).toEqual({ enabled: false })
  })

  test('关掉提醒我时存打开弹窗时原来的那句，不带没通过的字', async ({
    page,
  }) => {
    const setup = await setupPush(page, boundClawOk)
    setup.prefs.applyPatch({
      notify: {
        clawbot: {
          word: '/',
          reply: null,
          ten: { enabled: true, at: 9, text: '原来几条的话' },
          nudge: { enabled: true, text: '原来快满的话' },
        },
      },
    })
    await openClawbotDetail(page)
    const tenRow = rowByTitle(page, '几条没回提醒我')
    const nudgeRow = rowByTitle(page, '快满一天提醒我')

    await nudgeRow.click()
    let dialog = page.getByRole('dialog', { name: '快满一天提醒我' })
    await dialog.getByLabel('提醒的话', { exact: true }).fill('月经')
    await dialog.getByRole('switch', { name: '提醒我' }).click()
    await dialog.getByRole('button', { name: '确定', exact: true }).click()
    await expect(dialog).toHaveCount(0)
    expect(setup.prefs.state.notify.clawbot.nudge).toEqual({
      enabled: false,
      text: '原来快满的话',
    })

    await tenRow.click()
    dialog = page.getByRole('dialog', { name: '几条没回提醒我' })
    await dialog.getByLabel('提醒的话', { exact: true }).fill('排卵')
    await dialog.getByRole('switch', { name: '提醒我' }).click()
    await dialog.getByRole('button', { name: '确定', exact: true }).click()
    await expect(dialog).toHaveCount(0)
    expect(setup.prefs.state.notify.clawbot.ten).toEqual({
      enabled: false,
      at: 9,
      text: '原来几条的话',
    })
  })

  test('省条数：320/390 宽、浅色夜间 125% 不溢出；断网点不开；没存上回升并提示', async ({
    page,
  }) => {
    test.setTimeout(90000)
    const setup = await setupPush(page, boundClawOk)
    await openClawbotDetail(page)

    for (const width of [320, 390]) {
      await page.setViewportSize({ width, height: 800 })
      for (const paper of ['light', 'dark']) {
        await page.evaluate(
          ([value]) => {
            document.documentElement.dataset.paper = value
            document.documentElement.style.fontSize = '125%'
          },
          [paper],
        )
        await expectNoOverflow(page)
        for (const title of ['刷新用的话', '几条没回提醒我', '快满一天提醒我']) {
          await rowByTitle(page, title).click()
          const dialog = page.getByRole('dialog', { name: title })
          await expect(dialog).toBeVisible()
          await expectNoOverflow(page)
          await dialog.getByRole('button', { name: '取消', exact: true }).click()
          await expect(dialog).toHaveCount(0)
        }
      }
    }
    await page.evaluate(() => {
      document.documentElement.style.fontSize = ''
    })
    await page.setViewportSize({ width: 390, height: 844 })

    // 断网：三行收起箭头，点不开
    await page.context().setOffline(true)
    await expect(page.locator('.hd-offline')).toBeVisible()
    for (const title of ['刷新用的话', '几条没回提醒我', '快满一天提醒我']) {
      const row = rowByTitle(page, title)
      await expect(row.locator('.hd-row__end svg')).toHaveCount(0)
      await row.click()
      await expect(page.getByRole('dialog')).toHaveCount(0)
    }
    await page.context().setOffline(false)
    await expect(page.locator('.hd-offline')).toHaveCount(0)

    // 没存上：弹窗关闭、底部提示、回到原来的值
    await page.unroute('**/api/prefs')
    await page.route('**/api/prefs', async (route) => {
      if (route.request().method() === 'PATCH') {
        await route.fulfill({
          status: 500,
          contentType: 'application/json',
          body: '{"error":{"code":"INTERNAL","message":"坏了"}}',
        })
        return
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(setup.prefs.fullPrefs()),
      })
    })
    await rowByTitle(page, '快满一天提醒我').click()
    const nudgeDialog = page.getByRole('dialog', { name: '快满一天提醒我' })
    await nudgeDialog.getByRole('switch', { name: '提醒我' }).click()
    await nudgeDialog.getByRole('button', { name: '确定', exact: true }).click()
    await expect(nudgeDialog).toHaveCount(0)
    const toast = page.locator('.hd-toast')
    await expect(toast).toContainText('没存上，已经改回来了')
    await expect(toast.getByRole('button', { name: '知道了' })).toBeVisible()
    await expect(rowByTitle(page, '快满一天提醒我').locator('.hd-row__end')).toHaveText(
      '开',
    )
    expect(setup.prefs.state.notify.clawbot.nudge).toEqual({ enabled: true })
  })
})

test.describe('微信推送：绑定页后台续查与收消息', () => {
  test('① 在后台点同意、说「你好」，回来已经绑好；一确认立刻开始收', async ({
    page,
  }) => {
    await setupPush(page, notBoundState())
    await installFakeWechat(page)
    await page.goto('/settings/push/clawbot/bind')
    await expect(heading(page, '绑定微信')).toBeVisible({ timeout: 15000 })
    await expect
      .poll(async () => (await wechatCounts(page)).check)
      .toBe(1)

    // 切后台后点同意：check 在后台拿到 hello，紧接着就发收消息请求，不能空等 1 秒。
    await setPageHidden(page, true)
    await page.evaluate(() => {
      ;(
        window as unknown as { __fakeWechat: { confirm: () => void } }
      ).__fakeWechat.confirm()
    })
    await page.clock.runFor(1000)
    await page.clock.runFor(1)
    expect((await wechatCounts(page)).hello).toBe(1)
    await expect
      .poll(async () => (await wechatCounts(page)).activeHello)
      .toBe(1)
    // 还在后台就说「你好」：进度为空时只给请求开始以后的消息，必须收到并绑好。
    await page.evaluate(() => {
      ;(
        window as unknown as {
          __fakeWechat: { addMessage: (text: string) => void }
        }
      ).__fakeWechat.addMessage('你好')
    })
    await setPageHidden(page, false)
    await page.clock.runFor(20)

    await expect(page).toHaveURL('/settings/push', { timeout: 5000 })
    await expect(heading(page, '微信推送')).toBeVisible()
    const counts = await wechatCounts(page)
    expect(counts.hello).toBe(1)
    expect(counts.bound).toBe(1)
  })

  test('② 等满一次拿到新进度，切到后台说话，回来补收到', async ({
    page,
  }) => {
    await setupPush(page, notBoundState())
    await installFakeWechat(page, { confirmed: true })
    await page.goto('/settings/push/clawbot/bind')
    await expect(heading(page, '微信推送')).toBeVisible({ timeout: 15000 })
    await expect
      .poll(async () => (await wechatCounts(page)).activeHello)
      .toBe(1)
    const initialPending = await storedClawbotPending(page)
    expect(initialPending).toBeTruthy()

    // 没消息：等满 38 秒，回空结果和新进度；新进度一定要存下来。
    await page.clock.runFor(38_000)
    await expect.poll(() => storedClawbotPending(page)).not.toBe(initialPending)
    const progressedPending = await storedClawbotPending(page)
    expect(progressedPending).toBeTruthy()

    await setPageHidden(page, true)
    await page.evaluate(() => {
      ;(
        window as unknown as {
          __fakeWechat: { addMessage: (text: string) => void }
        }
      ).__fakeWechat.addMessage('你好')
    })
    await setPageHidden(page, false)
    await page.clock.runFor(20)

    await expect(page).toHaveURL('/settings/push', { timeout: 5000 })
    const counts = await wechatCounts(page)
    expect(counts.hello).toBe(2)
    expect(counts.bound).toBe(1)
  })

  test('③ 请求被浏览器掐掉，回来接着查，不出错误条', async ({ page }) => {
    await setupPush(page, notBoundState())
    await installFakeWechat(page, { confirmed: true })
    await page.goto('/settings/push/clawbot/bind')
    await expect(heading(page, '微信推送')).toBeVisible({ timeout: 15000 })
    await expect
      .poll(async () => (await wechatCounts(page)).activeHello)
      .toBe(1)

    for (let round = 0; round < 3; round += 1) {
      await setPageHidden(page, true)
      const cancelled = await page.evaluate(() =>
        (
          window as unknown as {
            __fakeWechat: { cancelActiveHello: () => number }
          }
        ).__fakeWechat.cancelActiveHello(),
      )
      expect(cancelled).toBe(1)
      await page.clock.runFor(20)
      await setPageHidden(page, false)
      await page.clock.runFor(20)
      await expect
        .poll(async () => (await wechatCounts(page)).activeHello)
        .toBe(1)
      await expect(
        page.getByText('没连上，点重试接着来', { exact: true }),
      ).toHaveCount(0)
    }
    expect((await wechatCounts(page)).hello).toBeGreaterThanOrEqual(4)

    await page.clock.runFor(20)
    await page.evaluate(() => {
      ;(
        window as unknown as {
          __fakeWechat: { addMessage: (text: string) => void }
        }
      ).__fakeWechat.addMessage('你好')
    })
    await page.clock.runFor(20)
    await expect(page).toHaveURL('/settings/push', { timeout: 5000 })
  })

  test('④ 回到前台不重发请求，结果只写一次', async ({ page }) => {
    await setupPush(page, notBoundState())
    await installFakeWechat(page, { confirmed: true })
    await page.goto('/settings/push/clawbot/bind')
    await expect(heading(page, '微信推送')).toBeVisible({ timeout: 15000 })
    await expect
      .poll(async () => (await wechatCounts(page)).activeHello)
      .toBe(1)

    // 切后台再回来：旧请求还在，不另发新的。
    await setPageHidden(page, true)
    await setPageHidden(page, false)
    await page.clock.runFor(20)
    expect((await wechatCounts(page)).hello).toBe(1)
    expect((await wechatCounts(page)).activeHello).toBe(1)
    await page.evaluate(() => {
      ;(
        window as unknown as {
          __fakeWechat: { resetLogs: () => void }
        }
      ).__fakeWechat.resetLogs()
    })
    await page.evaluate(() => {
      ;(
        window as unknown as {
          __fakeWechat: { addMessage: (text: string) => void }
        }
      ).__fakeWechat.addMessage('你好')
    })
    await page.clock.runFor(20)

    await expect(page).toHaveURL('/settings/push', { timeout: 5000 })
    const counts = await wechatCounts(page)
    expect(counts.hello).toBe(1)
    expect(counts.bound).toBe(1)
    const events = await page.evaluate(() =>
      (
        window as unknown as {
          __fakeWechat: {
            storageEvents: () => Array<{
              type: string
              key: string
              value: string | null
            }>
          }
        }
      ).__fakeWechat.storageEvents(),
    )
    const pendingEvents = events.filter(
      (event) => event.key === 'xiaorizi:push:clawbot-pending',
    )
    expect(
      pendingEvents.filter((event) => event.type === 'remove'),
    ).toHaveLength(1)
    expect(pendingEvents.filter((event) => event.type === 'set')).toHaveLength(0)
    const historyCalls = await page.evaluate(() =>
      (
        window as unknown as {
          __fakeWechat: { historyCalls: () => string[] }
        }
      ).__fakeWechat.historyCalls(),
    )
    expect(historyCalls.filter((call) => call === 'go:-1')).toHaveLength(0)
  })

  test('⑥ 响应在页面隐藏时到达，回前台后结果被用上', async ({ page }) => {
    await setupPush(page, notBoundState())
    await installFakeWechat(page, { confirmed: true })
    await page.goto('/settings/push/clawbot/bind')
    await expect(heading(page, '微信推送')).toBeVisible({ timeout: 15000 })
    await expect
      .poll(async () => (await wechatCounts(page)).activeHello)
      .toBe(1)

    // 在同一个任务里：切后台 -> 回应到达 -> 切回前台，旧请求还没来得及被处理。
    await page.evaluate(() => {
      const bridge = (
        window as unknown as {
          __fakeWechat: { addMessage: (text: string) => void }
        }
      ).__fakeWechat
      Object.defineProperty(document, 'visibilityState', {
        configurable: true,
        get: () => 'hidden',
      })
      document.dispatchEvent(new Event('visibilitychange'))
      bridge.addMessage('你好')
      Object.defineProperty(document, 'visibilityState', {
        configurable: true,
        get: () => 'visible',
      })
      document.dispatchEvent(new Event('visibilitychange'))
    })
    await page.clock.runFor(20)

    await expect(page).toHaveURL('/settings/push', { timeout: 5000 })
    const counts = await wechatCounts(page)
    expect(counts.hello).toBe(1)
    expect(counts.bound).toBe(1)
  })

  test('⑦ 请求被冻住时回前台等 3 秒才换新的，期间只有一个请求', async ({
    page,
  }) => {
    await setupPush(page, notBoundState())
    await installFakeWechat(page, { confirmed: true })
    await page.goto('/settings/push/clawbot/bind')
    await expect(heading(page, '微信推送')).toBeVisible({ timeout: 15000 })
    await expect
      .poll(async () => (await wechatCounts(page)).activeHello)
      .toBe(1)

    // 取时间到 pauseAt 之间页面时钟还会往前走，往后放一点，避免 Cannot fast-forward to the past
    await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 500)
    await setPageHidden(page, true)
    await setPageHidden(page, false)
    await page.clock.runFor(2999)
    let counts = await wechatCounts(page)
    let aborted = await page.evaluate(() =>
      (
        window as unknown as {
          __fakeWechat: { abortedHellos: () => number }
        }
      ).__fakeWechat.abortedHellos(),
    )
    expect(counts.hello).toBe(1)
    expect(counts.activeHello).toBe(1)
    expect(aborted).toBe(0)

    await page.clock.runFor(1)
    await page.clock.runFor(1)
    await expect
      .poll(async () => (await wechatCounts(page)).hello)
      .toBe(2)
    counts = await wechatCounts(page)
    aborted = await page.evaluate(() =>
      (
        window as unknown as {
          __fakeWechat: { abortedHellos: () => number }
        }
      ).__fakeWechat.abortedHellos(),
    )
    expect(counts.hello).toBe(2)
    expect(aborted).toBe(1)
  })

  test('⑧ 后台一直失败时越等越久：1、2、5、10、30 秒，不出错误条', async ({
    page,
  }) => {
    await setupPush(page, notBoundState())
    await page.addInitScript(
      ({ qrUrl, pending, expiresAt }) => {
        const state = {
          mode: 'waiting',
          times: [] as number[],
          delays: [] as number[],
          recording: false,
        }
        ;(window as unknown as { __checkFake: typeof state }).__checkFake =
          state
        const originalSetTimeout = window.setTimeout.bind(window)
        const tracked = new Set([1000, 2000, 5000, 10000, 30000])
        window.setTimeout = ((
          handler: TimerHandler,
          timeout?: number,
          ...args: unknown[]
        ) => {
          const ms = Number(timeout)
          if (state.recording && tracked.has(ms)) state.delays.push(ms)
          return originalSetTimeout(handler, timeout, ...args)
        }) as typeof window.setTimeout
        const original = window.fetch.bind(window)
        window.fetch = async (input, init) => {
          const rawUrl =
            typeof input === 'string'
              ? input
              : input instanceof URL
                ? input.toString()
                : input.url
          const path = new URL(rawUrl, location.href).pathname
          const method = init?.method ?? 'GET'
          if (path === '/api/push/clawbot/qr' && method === 'POST') {
            return new Response(
              JSON.stringify({ url: qrUrl, pending, expiresAt }),
              { status: 200, headers: { 'content-type': 'application/json' } },
            )
          }
          if (path === '/api/push/clawbot/check' && method === 'POST') {
            state.times.push(Date.now())
            const body = JSON.parse(String(init?.body ?? '{}')) as {
              pending?: string
            }
            const result =
              state.mode === 'waiting'
                ? { status: 'waiting', pending: body.pending }
                : { status: 'failed' }
            return new Response(JSON.stringify(result), {
              status: 200,
              headers: { 'content-type': 'application/json' },
            })
          }
          return original(input, init)
        }
      },
      {
        qrUrl: FAKE_QR_URL,
        pending: FAKE_PENDING,
        expiresAt: new Date(FIXED_NOW_MS + 60 * 60_000).toISOString(),
      },
    )
    await page.goto('/settings/push/clawbot/bind')
    await expect(heading(page, '绑定微信')).toBeVisible({ timeout: 15000 })
    await expect(page.getByText('连好以后，这里会自己变', { exact: true })).toBeVisible()
    // 取时间到 pauseAt 之间页面时钟还会往前走，往后放一点，避免 Cannot fast-forward to the past
    await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 500)
    await page.evaluate(() => {
      const fake = (
        window as unknown as {
          __checkFake: { mode: string; recording: boolean }
        }
      ).__checkFake
      fake.mode = 'failed'
      fake.recording = true
    })
    await setPageHidden(page, true)
    const getFake = () =>
      page.evaluate(
        () =>
          (
            window as unknown as {
              __checkFake: { times: number[]; delays: number[] }
            }
          ).__checkFake,
      )
    for (let step = 0; step < 60; step += 1) {
      await page.clock.runFor(1000)
      await page.evaluate(() => undefined)
    }
    const fake = await getFake()
    expect(fake.times).toHaveLength(7)
    expect(fake.delays).toEqual([1000, 2000, 5000, 10000, 30000, 30000])
    await expect(
      page.getByText('没连上，点重试接着来', { exact: true }),
    ).toHaveCount(0)
  })

  test('⑨ 后台失败成功一次或回到前台就从头来', async ({ page }) => {
    await setupPush(page, notBoundState())
    await page.addInitScript(
      ({ qrUrl, pending, expiresAt }) => {
        const state = {
          mode: 'waiting',
          times: [] as number[],
          delays: [] as number[],
          recording: false,
        }
        ;(window as unknown as { __checkFake: typeof state }).__checkFake =
          state
        const originalSetTimeout = window.setTimeout.bind(window)
        const tracked = new Set([1000, 2000, 5000, 10000, 30000])
        window.setTimeout = ((
          handler: TimerHandler,
          timeout?: number,
          ...args: unknown[]
        ) => {
          const ms = Number(timeout)
          if (state.recording && tracked.has(ms)) state.delays.push(ms)
          return originalSetTimeout(handler, timeout, ...args)
        }) as typeof window.setTimeout
        const original = window.fetch.bind(window)
        window.fetch = async (input, init) => {
          const rawUrl =
            typeof input === 'string'
              ? input
              : input instanceof URL
                ? input.toString()
                : input.url
          const path = new URL(rawUrl, location.href).pathname
          const method = init?.method ?? 'GET'
          if (path === '/api/push/clawbot/qr' && method === 'POST') {
            return new Response(
              JSON.stringify({ url: qrUrl, pending, expiresAt }),
              { status: 200, headers: { 'content-type': 'application/json' } },
            )
          }
          if (path === '/api/push/clawbot/check' && method === 'POST') {
            state.times.push(Date.now())
            const body = JSON.parse(String(init?.body ?? '{}')) as {
              pending?: string
            }
            const result =
              state.mode === 'waiting'
                ? { status: 'waiting', pending: body.pending }
                : { status: 'failed' }
            return new Response(JSON.stringify(result), {
              status: 200,
              headers: { 'content-type': 'application/json' },
            })
          }
          return original(input, init)
        }
      },
      {
        qrUrl: FAKE_QR_URL,
        pending: FAKE_PENDING,
        expiresAt: new Date(FIXED_NOW_MS + 60 * 60_000).toISOString(),
      },
    )
    await page.goto('/settings/push/clawbot/bind')
    await expect(heading(page, '绑定微信')).toBeVisible({ timeout: 15000 })
    await expect(page.getByText('连好以后，这里会自己变', { exact: true })).toBeVisible()
    // 取时间到 pauseAt 之间页面时钟还会往前走，往后放一点，避免 Cannot fast-forward to the past
    await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 500)
    const setMode = (mode: 'waiting' | 'failed') =>
      page.evaluate((value) => {
        ;(
          window as unknown as { __checkFake: { mode: string } }
        ).__checkFake.mode = value
      }, mode)
    const getTimes = () =>
      page.evaluate(
        () =>
          (
            window as unknown as { __checkFake: { times: number[] } }
          ).__checkFake.times,
      )

    await setPageHidden(page, true)
    await page.evaluate(() => {
      ;(
        window as unknown as { __checkFake: { recording: boolean } }
      ).__checkFake.recording = true
    })
    await setMode('failed')
    await page.clock.runFor(1000)
    await page.evaluate(() => undefined)
    let times = await getTimes()
    expect(times).toHaveLength(2)
    await page.clock.runFor(1000)
    await page.evaluate(() => undefined)
    times = await getTimes()
    expect(times).toHaveLength(3)

    // 成功一次：之前的等待清零，下一次失败又从 1 秒开始。
    await setMode('waiting')
    await page.clock.runFor(2000)
    await page.evaluate(() => undefined)
    times = await getTimes()
    expect(times).toHaveLength(4)
    await setMode('failed')
    await page.clock.runFor(1000)
    await page.evaluate(() => undefined)
    times = await getTimes()
    expect(times).toHaveLength(5)
    await page.clock.runFor(1000)
    await page.evaluate(() => undefined)
    times = await getTimes()
    expect(times).toHaveLength(6)

    // 回到前台：不等原来的 2 秒，马上问一次，之后失败又从 1 秒开始。
    await setPageHidden(page, false)
    await page.clock.runFor(1)
    await page.evaluate(() => undefined)
    times = await getTimes()
    expect(times).toHaveLength(7)
    await setPageHidden(page, true)
    await page.clock.runFor(1000)
    await page.evaluate(() => undefined)
    times = await getTimes()
    expect(times).toHaveLength(8)
    await page.clock.runFor(1000)
    await page.evaluate(() => undefined)
    times = await getTimes()
    expect(times).toHaveLength(9)
    const delays = await page.evaluate(
      () =>
        (window as unknown as { __checkFake: { delays: number[] } })
          .__checkFake.delays,
    )
    expect(delays).toEqual([
      1000, 2000, 1000, 1000, 2000, 1000, 1000, 2000,
    ])
  })

  test('⑤ 离开绑定页以后就不再有请求', async ({ page }) => {
    await setupPush(page, notBoundState())
    await installFakeWechat(page, { confirmed: true })
    await page.goto('/settings/push/clawbot/bind')
    await expect(heading(page, '微信推送')).toBeVisible({ timeout: 15000 })
    await expect
      .poll(async () => (await wechatCounts(page)).hello)
      .toBeGreaterThanOrEqual(1)

    await page.getByRole('button', { name: '返回微信推送' }).click()
    await expect(page).toHaveURL('/settings/push')
    const before = await wechatCounts(page)
    await page.clock.runFor(40_000)
    const after = await wechatCounts(page)
    expect(after.hello).toBe(before.hello)
    expect(after.qr).toBe(before.qr)
    expect(after.check).toBe(before.check)
  })
})
