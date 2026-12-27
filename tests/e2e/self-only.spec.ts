/// <reference lib="dom" />
import { readFileSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { DEFAULT_EFFECTS } from '../../shared/schemas/index.ts'
import {
  createFakePrefs,
  mockCalendarApi,
  mockPrefsApi,
  mockPushApi,
  trackFlowerImages,
  waitForFlowerImages,
} from './helpers.ts'
import type { FakePrefs } from './helpers.ts'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..')

interface MockUser {
  username: string
  nickname: string
  role: 'admin' | 'user'
}

const ADMIN: MockUser = {
  username: 'admin',
  nickname: '管理员',
  role: 'admin',
}

function readText(relativePath: string): string {
  return readFileSync(join(ROOT, relativePath), 'utf8')
}

function walkSourceFiles(relativeDir: string): string[] {
  const files: string[] = []
  for (const entry of readdirSync(join(ROOT, relativeDir), {
    withFileTypes: true,
  })) {
    const relative = `${relativeDir}/${entry.name}`
    if (entry.isDirectory()) {
      files.push(...walkSourceFiles(relative))
    } else if (/\.(?:ts|tsx)$/.test(entry.name)) {
      files.push(relative)
    }
  }
  return files
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** 通配子路由（例如 /settings/push/*）下代码里实际写到过的地址。 */
function wildcardPaths(base: string): string[] {
  const prefix = `${base}/`
  const quoteClass = "['\"`]"
  const pattern = new RegExp(
    `${quoteClass}(${escapeRegExp(prefix)}[A-Za-z0-9_/-]*)${quoteClass}`,
    'g',
  )
  const found = new Set<string>()
  for (const file of walkSourceFiles('src')) {
    const source = readText(file)
    for (const match of source.matchAll(pattern)) {
      const value = (match[1] ?? '').replace(/\/+$/, '')
      if (value.length > prefix.length) found.add(value)
    }
  }
  return [...found]
}

/**
 * 从路由代码里数出所有页面地址：
 * - src/app/nav.ts 里 PAGES 的 path；
 * - src/App.tsx 里直接写的路由（包括 /settings/push/* 这种通配子路由）。
 * 认不出来的路由写法直接报错，提醒把新页面补进这份测试。
 */
function collectCodeRoutes(): string[] {
  const navSource = readText('src/app/nav.ts')
  const pageIdToPath = new Map<string, string>()
  for (const match of navSource.matchAll(
    /\n {4}id: '([A-Za-z0-9_]+)',\n {4}path: '([^']+)'/g,
  )) {
    pageIdToPath.set(match[1], match[2])
  }
  if (pageIdToPath.size === 0) {
    throw new Error('没从 src/app/nav.ts 的 PAGES 里数出页面地址')
  }
  const routes = new Set<string>(pageIdToPath.values())

  const appSource = readText('src/App.tsx')
  let matchedPaths = 0
  const pathAttr = /path=(?:"([^"]*)"|\{`([^`]*)`\}|\{([^}\n]*)\})/g
  for (const match of appSource.matchAll(pathAttr)) {
    matchedPaths += 1
    const literal = match[1]
    const template = match[2]
    const expression = match[3]
    if (literal !== undefined) {
      // path="*" 是兜底跳回首页，不是页面。
      if (literal === '*') continue
      if (!literal.startsWith('/')) {
        throw new Error(`App.tsx 里有没认出来的路由地址：${literal}`)
      }
      routes.add(literal)
      continue
    }
    if (template !== undefined) {
      const wildcard = /^\$\{PAGES\.([A-Za-z0-9_]+)\.path\}\/\*$/.exec(template)
      if (!wildcard) {
        throw new Error(
          `App.tsx 里有没认出来的路由写法：path={\`${template}\`}`,
        )
      }
      const base = pageIdToPath.get(wildcard[1])
      if (!base) {
        throw new Error(`App.tsx 里的通配路由找不到页面：PAGES.${wildcard[1]}`)
      }
      routes.add(base)
      for (const subPath of wildcardPaths(base)) routes.add(subPath)
      continue
    }
    const value = (expression ?? '').trim()
    if (/^PAGES\.[A-Za-z0-9_]+\.path$/.test(value)) continue
    if (value === 'page.path') continue
    if (/^PAGES\[category\.id\]\.path$/.test(value)) continue
    throw new Error(`App.tsx 里有没认出来的路由写法：path={${value}}`)
  }
  if (matchedPaths === 0) {
    throw new Error('没从 src/app/App.tsx 里数出路由')
  }
  return [...routes].sort()
}

function baseURLOf(testInfo: {
  project: { use: { baseURL?: unknown } }
}): string {
  const value = testInfo.project.use.baseURL
  if (typeof value !== 'string') throw new Error('测试项目缺少 baseURL')
  return value
}

interface ExternalRequest {
  page: string
  url: string
}

interface RequestTracker {
  setPage: (label: string) => void
  check: () => void
}

/** 记录页面上发出的每个请求，只允许协议、主机、端口都和测试网站一样。 */
function trackRequestsOnlyToSelf(page: Page, baseURL: string): RequestTracker {
  const ownOrigin = new URL(baseURL).origin
  const external: ExternalRequest[] = []
  let currentPage = '打开页面前'

  page.on('request', (request) => {
    const url = request.url()
    if (url.startsWith('data:') || url.startsWith('blob:')) return
    let parsed: URL
    try {
      parsed = new URL(url)
    } catch {
      external.push({ page: currentPage, url })
      return
    }
    if (parsed.protocol === 'about:') return
    if (parsed.origin !== ownOrigin) {
      external.push({ page: currentPage, url })
    }
  })

  return {
    setPage(label) {
      currentPage = label
    },
    check() {
      const detail = external
        .map((item) => `页面「${item.page}」连了 ${item.url}`)
        .join('\n')
      expect(external, detail).toEqual([])
    },
  }
}

async function mockSignedIn(
  page: Page,
  user: MockUser,
  fakePrefs: FakePrefs,
): Promise<void> {
  await mockPrefsApi(page, fakePrefs)
  await mockCalendarApi(page)
  await mockPushApi(page)
  await page.route('**/api/auth/me', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ user, prefs: fakePrefs.authPrefs() }),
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
}

async function mockSignedOut(page: Page, setupNeeded: () => boolean): Promise<void> {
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
      body: JSON.stringify({ needed: setupNeeded() }),
    }),
  )
  await page.route('**/api/auth/recovery-codes', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: '{"remaining":7}',
    }),
  )
}

async function expectPageVisible(page: Page, label: string): Promise<void> {
  await expect(
    page.locator('#root main h1').first(),
    `页面「${label}」没有正常显示`,
  ).toBeVisible({ timeout: 15000 })
}

test.describe('网页只连自己网站', () => {
  test.describe.configure({ timeout: 120000 })

  test('没登录时打开每一个页面，都不连外面', async ({ page }, testInfo) => {
    const tracker = trackRequestsOnlyToSelf(page, baseURLOf(testInfo))
    let setupNeeded = false
    await mockSignedOut(page, () => setupNeeded)
    const routes = collectCodeRoutes()
    const visited: string[] = []

    for (const route of routes) {
      const label = `没登录 ${route}`
      tracker.setPage(label)
      setupNeeded = route === '/setup'
      await page.goto(route)
      visited.push(route)
      await expectPageVisible(page, label)
      tracker.check()
    }

    expect(visited.sort()).toEqual(routes)
  })

  test('登录后打开每一个页面，点开日历月/列表/年、推送绑定和教程图、花期模式，都不连外面', async ({
    page,
  }, testInfo) => {
    const tracker = trackRequestsOnlyToSelf(page, baseURLOf(testInfo))
    await trackFlowerImages(page)
    const fakePrefs = createFakePrefs()
    await mockSignedIn(page, ADMIN, fakePrefs)
    const routes = collectCodeRoutes()
    const visited: string[] = []

    for (const route of routes) {
      const label = `登录后 ${route}`
      tracker.setPage(label)
      await page.goto(route)
      visited.push(route)
      await expectPageVisible(page, label)
      tracker.check()
    }
    expect(visited.sort()).toEqual(routes)

    // 日历：月、列表、年。
    tracker.setPage('日历：列表')
    await page.goto('/calendar')
    const yearButton = page.getByRole('button', {
      name: /^看 \d{4} 年的年历$/,
    })
    await expect(yearButton).toBeVisible({ timeout: 15000 })
    await page
      .getByRole('radiogroup', { name: '看哪种' })
      .getByRole('radio', { name: '列表', exact: true })
      .click()
    await expect(
      page.getByRole('heading', { name: '日历', level: 1 }),
    ).toBeVisible()
    await expect(page.getByText('即将推出', { exact: true })).toBeVisible()
    tracker.check()

    tracker.setPage('日历：月')
    await page
      .getByRole('radiogroup', { name: '看哪种' })
      .getByRole('radio', { name: '月', exact: true })
      .click()
    await expect(yearButton).toBeVisible()
    tracker.check()

    tracker.setPage('日历：年历')
    const yearLabel = (await yearButton.getAttribute('aria-label')) ?? ''
    const year = /(\d{4})/.exec(yearLabel)?.[1]
    expect(year).toBeTruthy()
    await yearButton.click()
    await expect(
      page.getByRole('heading', { name: `${year}年`, level: 1 }),
    ).toBeVisible({ timeout: 8000 })
    tracker.check()

    // 微信推送：绑定页二维码、六张教程图和预览图。
    tracker.setPage('微信推送：扫码绑定')
    // 前面逐个打开页面时可能存过二维码的 pending，先清掉，这里要看到新二维码。
    await page.evaluate(() => sessionStorage.clear())
    await page.goto('/settings/push/clawbot/bind')
    await expect(
      page.getByRole('heading', { name: '绑定微信', level: 1 }),
    ).toBeVisible({ timeout: 15000 })
    await page.getByRole('radio', { name: '在另一台' }).click()
    await expect(
      page.getByRole('img', { name: '绑定微信的二维码' }),
    ).toBeVisible()
    tracker.check()

    tracker.setPage('微信推送：看 SendKey 教程')
    await page.goto('/settings/push/serverchan/bind')
    await expect(
      page.getByRole('heading', { name: 'Server酱', level: 1 }),
    ).toBeVisible({ timeout: 15000 })
    await page
      .locator('.hd-row')
      .filter({ hasText: '微信里搜「方糖」，点进去' })
      .first()
      .click()
    for (let step = 1; step <= 6; step += 1) {
      const dialog = page.getByRole('dialog', {
        name: `第 ${step} 步，共 7 步`,
      })
      await expect(dialog).toBeVisible()
      await expect(dialog.locator('img')).toBeVisible()
      if (step < 6) {
        await dialog.getByRole('button', { name: '下一步' }).click()
      }
    }
    await page
      .getByRole('dialog')
      .getByRole('button', { name: '看好了' })
      .click()
    tracker.check()

    tracker.setPage('微信推送：提醒长什么样')
    await page
      .locator('.hd-row')
      .filter({ hasText: '提醒长什么样' })
      .first()
      .click()
    const messageDialog = page.getByRole('dialog', {
      name: '提醒长什么样，往下滑有 2 张',
    })
    await expect(messageDialog).toBeVisible()
    await expect(messageDialog.locator('figure.hd-shot img')).toHaveCount(2)
    await messageDialog.getByRole('button', { name: '看好了' }).click()
    tracker.check()

    tracker.setPage('微信推送：在微信里长什么样')
    await page.goto('/settings/push')
    await expect(
      page.getByRole('heading', { name: '微信推送', level: 1 }),
    ).toBeVisible({ timeout: 15000 })
    await page
      .locator('.hd-row')
      .filter({ hasText: '在微信里长什么样' })
      .first()
      .click()
    const whereDialog = page.getByRole('dialog', { name: '在微信里长这样' })
    await expect(whereDialog).toBeVisible()
    await expect(whereDialog.locator('figure.hd-shot img')).toHaveCount(1)
    await whereDialog.getByRole('button', { name: '看好了' }).click()
    tracker.check()

    // 花朵模式。
    tracker.setPage('组件展示页：花期模式')
    await page.goto('/design')
    await expect(
      page.getByRole('heading', { name: '小日子 · 组件展示页', level: 1 }),
    ).toBeVisible({ timeout: 15000 })
    await page
      .locator('#root [data-section="flower"] .hd-flower-btn')
      .click()
    await expect(page.locator('#root main')).toHaveAttribute(
      'data-mode',
      'flower',
    )
    await waitForFlowerImages(page)
    tracker.check()
  })

  test('节日装扮开着的那几天（时间固定圣诞）打开每一个页面，也不连外面', async ({
    page,
  }, testInfo) => {
    const tracker = trackRequestsOnlyToSelf(page, baseURLOf(testInfo))
    await page.clock.install({
      time: new Date('2026-12-25T10:00:00+08:00'),
    })
    const fakePrefs = createFakePrefs({
      effects: { ...DEFAULT_EFFECTS, festival: true, festivalPile: 'off' },
    })
    await mockSignedIn(page, ADMIN, fakePrefs)
    const routes = collectCodeRoutes()
    const visited: string[] = []

    for (const route of routes) {
      const label = `节日装扮 ${route}`
      tracker.setPage(label)
      await page.goto(route)
      visited.push(route)
      await expectPageVisible(page, label)
      tracker.check()
    }
    expect(visited.sort()).toEqual(routes)

    tracker.setPage('节日装扮：今天页装饰')
    await page.goto('/')
    await expect(page.locator('.hd-fest-line')).toBeVisible({ timeout: 15000 })
    await expect(page.locator('h1 .hd-fest-hat')).toHaveCount(1)
    tracker.check()
  })
})
