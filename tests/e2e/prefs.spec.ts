/// <reference lib="dom" />
import { expect, request, test } from '@playwright/test'
import type { Browser, BrowserContext, Locator, Page } from '@playwright/test'
import { accountAt, type E2eUser } from './accounts.ts'
import {
  DEFAULT_EFFECTS,
  DEFAULT_NOTIFY,
  DEFAULT_THEME,
} from '../../shared/schemas/index.ts'

type PrefsUser = E2eUser

async function loginWith(
  page: Page,
  user: PrefsUser,
): Promise<void> {
  const statusRes = await page.request.get('/api/setup/status')
  const status = (await statusRes.json()) as { needed: boolean }
  if (status.needed) {
    const origin = new URL(statusRes.url()).origin
    const loginRes = await page.request.post('/api/auth/login', {
      headers: { origin },
      data: { username: user.username, password: user.password },
    })
    expect(loginRes.ok()).toBe(true)
    await page.goto('/')
  } else {
    await page.goto('/login')
    await page.getByLabel('用户名').fill(user.username)
    await page.getByLabel('密码', { exact: true }).fill(user.password)
    await page.getByRole('button', { name: '登录', exact: true }).click()
  }
  await expect(
    page.getByRole('heading', { name: '今天', level: 1 }),
  ).toBeVisible({ timeout: 15000 })
}

async function logoutViaApiAndUi(page: Page): Promise<void> {
  await page.goto('/settings/account')
  await expect(
    page.getByRole('heading', { name: '账号与安全', level: 1 }),
  ).toBeVisible()
  await page.getByRole('button', { name: '退出登录' }).click()
  await expect(page).toHaveURL(/\/login$/)
}

const DEFAULTS_PATCH = {
  theme: DEFAULT_THEME,
  effects: DEFAULT_EFFECTS,
  notify: DEFAULT_NOTIFY,
  calendar: { customTimes: [] },
}

async function resetPrefs(page: Page, user: PrefsUser): Promise<void> {
  await loginWith(page, user)
  const status = await page.evaluate(async (body) => {
    const res = await fetch('/api/prefs', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
    return res.status
  }, DEFAULTS_PATCH)
  expect(status).toBe(200)
  await page.reload()
  await expect(
    page.getByRole('heading', { name: '今天', level: 1 }),
  ).toBeVisible({ timeout: 15000 })
}

async function readServerPrefs(page: Page): Promise<Record<string, unknown>> {
  return page.evaluate(async () => {
    const res = await fetch('/api/prefs')
    return (await res.json()) as Record<string, unknown>
  })
}

async function readAuthPrefs(page: Page): Promise<Record<string, unknown>> {
  return page.evaluate(async () => {
    const res = await fetch('/api/auth/me')
    const body = (await res.json()) as { prefs: Record<string, unknown> }
    return body.prefs
  })
}

async function expectServerPrefs(
  page: Page,
  expected: Record<string, unknown>,
): Promise<void> {
  await expect
    .poll(async () => readServerPrefs(page))
    .toMatchObject(expected)
}

/** 换人登录时只允许新行为里的「悄悄存时区」那一笔，不能带旧用户的其他设置。 */
function otherThanTimezoneSync(patches: readonly string[]): string[] {
  const rest: string[] = []
  for (const raw of patches) {
    try {
      const parsed = JSON.parse(raw) as {
        notify?: Record<string, unknown>
        [key: string]: unknown
      }
      const topKeys = Object.keys(parsed)
      const notifyKeys =
        parsed.notify && typeof parsed.notify === 'object'
          ? Object.keys(parsed.notify)
          : []
      if (
        topKeys.length === 1 &&
        topKeys[0] === 'notify' &&
        notifyKeys.length === 1 &&
        notifyKeys[0] === 'tz'
      ) {
        continue
      }
    } catch {
      // 解析不了的原样算进去
    }
    rest.push(raw)
  }
  return rest
}

function notificationRow(page: Page, title: string): Locator {
  return page.locator('.hd-row').filter({ hasText: title }).first()
}

async function openNotificationRow(page: Page, title: string): Promise<Locator> {
  await notificationRow(page, title).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toBeVisible()
  await waitSheetStable(dialog)
  return dialog
}

async function waitSheetStable(dialog: Locator): Promise<void> {
  await expect(dialog).toBeVisible()
  await dialog.evaluate(async (element) => {
    await Promise.all(
      element
        .getAnimations()
        .map((animation) => animation.finished.catch(() => undefined)),
    )
    await new Promise<void>((resolve) => {
      let previous: number | null = null
      const tick = (): void => {
        const top = element.getBoundingClientRect().top
        if (previous !== null && Math.abs(top - previous) <= 0.5) {
          resolve()
          return
        }
        previous = top
        requestAnimationFrame(tick)
      }
      requestAnimationFrame(tick)
    })
  })
}

async function logoutViaUiWithoutReload(page: Page): Promise<void> {
  for (let step = 0; step < 4; step += 1) {
    if (/\/me$/.test(new URL(page.url()).pathname)) break
    const back = page.getByRole('button', { name: /^返回/ })
    if ((await back.count()) > 0 && (await back.first().isVisible())) {
      await back.first().click()
      continue
    }
    await page
      .getByRole('navigation', { name: '主导航' })
      .getByRole('link', { name: '我的' })
      .click()
    break
  }
  await expect(page).toHaveURL(/\/me$/)
  await page.getByRole('link', { name: '账号和数据' }).click()
  await expect(page).toHaveURL(/\/settings\/account-data$/)
  await page.getByRole('link', { name: '账号与安全' }).click()
  await expect(page).toHaveURL(/\/settings\/account$/)
  await page.getByRole('button', { name: '退出登录' }).click()
  await expect(page).toHaveURL(/\/login$/)
}

async function mockSetupNotNeeded(page: Page): Promise<void> {
  await page.route('**/api/setup/status', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: '{"needed":false}',
    }),
  )
}

async function loginInPlace(page: Page, user: PrefsUser): Promise<void> {
  await expect(page).toHaveURL(/\/login$/)
  await page.getByLabel('用户名').fill(user.username)
  await page.getByLabel('密码', { exact: true }).fill(user.password)
  await page.getByRole('button', { name: '登录', exact: true }).click()
  await expect(
    page.getByRole('heading', { name: '今天', level: 1 }),
  ).toBeVisible({ timeout: 15000 })
}

async function openAppearanceInApp(page: Page): Promise<void> {
  await page
    .getByRole('navigation', { name: '主导航' })
    .getByRole('link', { name: '我的' })
    .click()
  await expect(page).toHaveURL(/\/me$/)
  await page.getByRole('link', { name: '外观' }).click()
  await expect(page).toHaveURL(/\/settings\/appearance$/)
  await expect(
    page.getByRole('heading', { name: '外观', level: 1 }),
  ).toBeVisible()
  await page.getByRole('link', { name: '颜色' }).click()
  await expect(page).toHaveURL(/\/settings\/colors$/)
  await expect(
    page.getByRole('heading', { name: '颜色', level: 1 }),
  ).toBeVisible()
}

async function openAppearanceFromAccountWithoutReload(
  page: Page,
): Promise<void> {
  const backToAccountData = page.getByRole('button', { name: '返回账号和数据' })
  await expect(backToAccountData).toBeVisible()
  await backToAccountData.click()
  await expect(page).toHaveURL(/\/settings\/account-data$/)
  const backToMe = page.getByRole('button', { name: '返回我的' })
  await expect(backToMe).toBeVisible()
  await backToMe.click()
  await expect(page).toHaveURL(/\/me$/)
  await page.getByRole('link', { name: '外观' }).click()
  await expect(page).toHaveURL(/\/settings\/appearance$/)
  await expect(
    page.getByRole('heading', { name: '外观', level: 1 }),
  ).toBeVisible()
  await page.getByRole('link', { name: '颜色' }).click()
  await expect(page).toHaveURL(/\/settings\/colors$/)
  await expect(
    page.getByRole('heading', { name: '颜色', level: 1 }),
  ).toBeVisible()
}

async function seedOldPrefs(page: Page): Promise<void> {
  await page.addInitScript(() => {
    if (!location.protocol.startsWith('http')) return
    if (sessionStorage.getItem('__oldPrefsSeeded')) return
    localStorage.setItem(
      'xiaorizi.theme',
      JSON.stringify({ v: 1, marker: 'pink', base: 'dark' }),
    )
    localStorage.setItem('xiaorizi.noteFlat', '1')
    localStorage.removeItem('xiaorizi.prefsSynced')
    sessionStorage.setItem('__oldPrefsSeeded', '1')
  })
}

async function waitUiTurn(page: Page): Promise<void> {
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        requestAnimationFrame(() => {
          requestAnimationFrame(() => {
            window.setTimeout(resolve, 0)
          })
        })
      }),
  )
}

async function expectToastVisibleInScreen(page: Page): Promise<Locator> {
  const toast = page.locator('.hd-toast')
  await expect(toast).toContainText('没存上，已经改回来了')
  await expect(toast).toBeInViewport()
  expect(
    await toast.evaluate((element) => {
      const rect = element.getBoundingClientRect()
      const top = document.elementFromPoint(
        rect.left + rect.width / 2,
        rect.top + rect.height / 2,
      )
      return top === null || !(element === top || element.contains(top))
    }),
  ).toBe(false)
  return toast
}

async function dragSheetDown(page: Page, dialog: Locator): Promise<void> {
  await waitSheetStable(dialog)
  const head = dialog.locator('.hd-sheet__head')
  const box = await head.boundingBox()
  if (!box) throw new Error('missing sheet head')
  const x = box.x + box.width / 2
  const y = box.y + box.height / 2
  const pointInHead = await dialog.evaluate(
    (sheet, point) => {
      const headElement = sheet.querySelector('.hd-sheet__head')
      if (!(headElement instanceof HTMLElement)) return false
      const rect = headElement.getBoundingClientRect()
      const inRect =
        point.x >= rect.left &&
        point.x <= rect.right &&
        point.y >= rect.top &&
        point.y <= rect.bottom
      const atPoint = document.elementFromPoint(point.x, point.y)
      return (
        inRect &&
        atPoint !== null &&
        (headElement === atPoint || headElement.contains(atPoint))
      )
    },
    { x, y },
  )
  expect(pointInHead).toBe(true)
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x, y + 180, { steps: 8 })
  await page.mouse.up()
}

async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const metrics = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
    bodyScrollWidth: document.body.scrollWidth,
  }))
  expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.clientWidth + 1)
  expect(metrics.bodyScrollWidth).toBeLessThanOrEqual(metrics.clientWidth + 1)
}

async function trackThemeTimeline(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const state = window as unknown as {
      __markerTimeline?: Array<{ marker: string; hasTitle: boolean }>
    }
    state.__markerTimeline = []
    const record = (): void => {
      const marker = document.documentElement.getAttribute('data-marker') ?? ''
      const hasTitle = document.querySelector('[data-page-title]') !== null
      const last = state.__markerTimeline?.[state.__markerTimeline.length - 1]
      if (!last || last.marker !== marker || last.hasTitle !== hasTitle) {
        state.__markerTimeline?.push({ marker, hasTitle })
      }
    }
    const start = (): void => {
      const observer = new MutationObserver(record)
      observer.observe(document.documentElement, {
        attributes: true,
        attributeFilter: ['data-marker'],
      })
      observer.observe(document.body, { childList: true, subtree: true })
      record()
    }
    if (document.body) start()
    else document.addEventListener('DOMContentLoaded', start)
  })
}

function makeContext(browser: Browser, baseURL: string): Promise<BrowserContext> {
  return browser.newContext({
    baseURL,
    viewport: { width: 390, height: 844 },
  })
}

test.beforeEach(() => {
  // 整个文件串行，避免同一重复轮次互相抢同一个测试账号。
})
test.describe.configure({ mode: 'serial' })

test('换人登录：甲改过、不刷新直接退出，乙登录看到默认值且不替乙保存', async ({
  page,
}, testInfo) => {
  const userA = accountAt(testInfo, 'prefsUsers', 0)
  const userB = accountAt(testInfo, 'otherUsers', 0)
  await loginWith(page, userA)

  let checkingB = false
  const patchesForB: string[] = []
  await page.route('**/api/prefs', async (route) => {
    if (route.request().method() === 'PATCH' && checkingB) {
      patchesForB.push(route.request().postData() ?? '')
    }
    await route.continue()
  })

  await page.goto('/settings/colors')
  await expect(
    page.getByRole('heading', { name: '颜色', level: 1 }),
  ).toBeVisible()
  await page
    .getByRole('radiogroup', { name: '底色' })
    .getByRole('radio', { name: '夜间手账' })
    .click()
  await page
    .getByRole('radiogroup', { name: '马克笔' })
    .getByRole('radio', { name: '粉' })
    .click()
  await page.goto('/settings/appearance')
  await expect(
    page.getByRole('heading', { name: '外观', level: 1 }),
  ).toBeVisible()
  await page.getByRole('switch', { name: '粘住便利贴的角' }).click()
  await expectServerPrefs(page, {
    theme: { v: 1, marker: 'pink', base: 'dark' },
    effects: { noteFlat: true },
  })

  await mockSetupNotNeeded(page)
  await logoutViaUiWithoutReload(page)
  checkingB = true
  await loginWith(page, userB)
  await expect(
    page.getByRole('heading', { name: '今天', level: 1 }),
  ).toBeVisible({ timeout: 15000 })

  await expect(page.locator('html')).toHaveAttribute('data-marker', 'yellow')
  await expect(page.locator('html')).toHaveAttribute('data-paper', 'light')
  expect(otherThanTimezoneSync(patchesForB)).toEqual([])
  expect(patchesForB.length).toBeLessThanOrEqual(1)
  await expect.poll(async () => readAuthPrefs(page)).toEqual({
    theme: null,
    effects: null,
  })
  await page.goto('/settings/colors')
  await expect(
    page.getByRole('heading', { name: '颜色', level: 1 }),
  ).toBeVisible()
  await expect(
    page.getByRole('radiogroup', { name: '底色' }).getByRole('radio', { name: '跟随系统' }),
  ).toBeChecked()
  await expect(
    page.getByRole('radiogroup', { name: '马克笔' }).getByRole('radio', { name: '黄' }),
  ).toBeChecked()
  await page.unroute('**/api/prefs')
})

test('真服务器：甲改的设置乙登录后全部一致，首屏颜色不闪', async ({
  browser,
}, testInfo) => {
  const user = accountAt(testInfo, 'prefsUsers', 1)
  const baseURL = testInfo.project.use.baseURL ?? ''
  const contextA = await makeContext(browser, baseURL)
  const pageA = await contextA.newPage()
  await resetPrefs(pageA, user)
  await pageA.goto('/settings/colors')
  await expect(
    pageA.getByRole('heading', { name: '颜色', level: 1 }),
  ).toBeVisible()
  await pageA
    .getByRole('radiogroup', { name: '底色' })
    .getByRole('radio', { name: '夜间手账' })
    .click()
  await pageA
    .getByRole('radiogroup', { name: '马克笔' })
    .getByRole('radio', { name: '粉' })
    .click()
  await pageA.goto('/settings/done-place')
  await expect(
    pageA.getByRole('heading', { name: '做完以后', level: 1 }),
  ).toBeVisible()
  await pageA
    .getByRole('radiogroup', { name: '横线' })
    .getByRole('radio', { name: '马克笔' })
    .click()
  await pageA.goto('/settings/calendar-look')
  await expect(
    pageA.getByRole('heading', { name: '日历样子', level: 1 }),
  ).toBeVisible()
  await pageA
    .getByRole('radiogroup', { name: '翻页效果' })
    .getByRole('radio', { name: '平移' })
    .click()
  await pageA.goto('/settings/appearance')
  await expect(
    pageA.getByRole('heading', { name: '外观', level: 1 }),
  ).toBeVisible()
  await pageA.getByRole('switch', { name: '粘住便利贴的角' }).click()
  await expectServerPrefs(pageA, {
    theme: { v: 1, marker: 'pink', base: 'dark' },
    effects: { strike: 'marker', monthTurn: 'slide', noteFlat: true },
  })

  await pageA.goto('/settings/notifications')
  await expect(
    pageA.getByRole('heading', { name: '消息提醒', level: 1 }),
  ).toBeVisible()
  const summaryDialog = await openNotificationRow(pageA, '每日汇总')
  await summaryDialog.getByRole('button', { name: '18:00', exact: true }).click()
  await summaryDialog.getByRole('button', { name: '确定', exact: true }).click()
  await expect(summaryDialog).toHaveCount(0)
  await expectServerPrefs(pageA, {
    notify: { summary: { enabled: true, time: '18:00' } },
  })

  const contextB = await makeContext(browser, baseURL)
  const pageB = await contextB.newPage()
  await trackThemeTimeline(pageB)
  await loginWith(pageB, user)
  await expect(pageB.locator('html')).toHaveAttribute('data-marker', 'pink')
  await expect(pageB.locator('html')).toHaveAttribute('data-paper', 'dark')
  const timeline = await pageB.evaluate(
    () =>
      (
        window as unknown as {
          __markerTimeline?: Array<{ marker: string; hasTitle: boolean }>
        }
      ).__markerTimeline ?? [],
  )
  const pageEntries = timeline.filter((entry) => entry.hasTitle)
  expect(pageEntries.length).toBeGreaterThan(0)
  expect(pageEntries.every((entry) => entry.marker === 'pink')).toBe(true)
  expect(pageEntries[0].marker).toBe('pink')

  await pageB.goto('/settings/colors')
  await expect(
    pageB.getByRole('heading', { name: '颜色', level: 1 }),
  ).toBeVisible()
  await expect(
    pageB.getByRole('radiogroup', { name: '底色' }).getByRole('radio', { name: '夜间手账' }),
  ).toBeChecked()
  await expect(
    pageB.getByRole('radiogroup', { name: '马克笔' }).getByRole('radio', { name: '粉' }),
  ).toBeChecked()
  await pageB.goto('/settings/done-place')
  await expect(
    pageB.getByRole('radiogroup', { name: '横线' }).getByRole('radio', { name: '马克笔' }),
  ).toBeChecked()
  await pageB.goto('/settings/calendar-look')
  await expect(
    pageB.getByRole('radiogroup', { name: '翻页效果' }).getByRole('radio', { name: '平移' }),
  ).toBeChecked()
  await pageB.goto('/settings/appearance')
  await expect(pageB.getByRole('switch', { name: '粘住便利贴的角' })).toBeChecked()
  await pageB.goto('/settings/notifications')
  await expect(
    pageB.getByRole('heading', { name: '消息提醒', level: 1 }),
  ).toBeVisible()
  await expect(notificationRow(pageB, '每日汇总')).toContainText('18:00')
  await contextA.close()
  await contextB.close()
})

test('搬一次：浏览器旧颜色搬到服务器；换没存过的人登录是默认颜色', async ({
  page,
}, testInfo) => {
  const fresh = accountAt(testInfo, 'migrateUsers', 0)
  await page.addInitScript(() => {
    if (!location.protocol.startsWith('http')) return
    if (sessionStorage.getItem('__oldPrefsSeeded')) return
    localStorage.setItem(
      'xiaorizi.theme',
      JSON.stringify({ v: 1, marker: 'pink', base: 'dark' }),
    )
    localStorage.setItem('xiaorizi.noteFlat', '1')
    localStorage.removeItem('xiaorizi.prefsSynced')
    sessionStorage.setItem('__oldPrefsSeeded', '1')
  })
  await loginWith(page, fresh)
  await expect(page.locator('html')).toHaveAttribute('data-marker', 'pink')
  await expect(page.locator('html')).toHaveAttribute('data-paper', 'dark')
  await expectServerPrefs(page, {
    theme: { v: 1, marker: 'pink', base: 'dark' },
    effects: { strike: 'pen', monthTurn: 'turn', noteFlat: true },
  })
  const storage = await page.evaluate(() => ({
    synced: localStorage.getItem('xiaorizi.prefsSynced'),
    theme: localStorage.getItem('xiaorizi.theme'),
  }))
  expect(storage.synced).not.toBeNull()
  expect(JSON.parse(storage.theme ?? 'null')).toEqual({
    v: 1,
    marker: 'pink',
    base: 'dark',
  })

  await mockSetupNotNeeded(page)
  await logoutViaApiAndUi(page)
  const other = accountAt(testInfo, 'otherUsers', 1)
  await loginWith(page, other)
  await expect(page.locator('html')).toHaveAttribute('data-marker', 'yellow')
  await expect(page.locator('html')).toHaveAttribute('data-paper', 'light')
  await expect.poll(async () => readAuthPrefs(page)).toEqual({
    theme: null,
    effects: null,
  })
  await page.goto('/settings/colors')
  await expect(
    page.getByRole('radiogroup', { name: '底色' }).getByRole('radio', { name: '跟随系统' }),
  ).toBeChecked()
  await expect(
    page.getByRole('radiogroup', { name: '马克笔' }).getByRole('radio', { name: '黄' }),
  ).toBeChecked()
})

test('重现一：搬一次失败后甲不刷新退出，乙登录不会拿到旧颜色也不替乙保存', async ({
  page,
}, testInfo) => {
  const fresh = accountAt(testInfo, 'migrateUsers', 1)
  const userB = accountAt(testInfo, 'migrateUsers', 4)
  await seedOldPrefs(page)

  let failMigration = true
  let checkingB = false
  const patchesForB: string[] = []
  const migrationResponse = page.waitForResponse(
    (response) =>
      response.url().includes('/api/prefs') &&
      response.request().method() === 'PATCH',
  )
  await page.route('**/api/prefs', async (route) => {
    if (route.request().method() !== 'PATCH') {
      await route.continue()
      return
    }
    if (failMigration) {
      failMigration = false
      await route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: '{"error":{"code":"INTERNAL","message":"服务器开小差了，请稍后再试"}}',
      })
      return
    }
    if (checkingB) patchesForB.push(route.request().postData() ?? '')
    await route.continue()
  })

  await loginWith(page, fresh)
  await migrationResponse
  await waitUiTurn(page)
  await expect(page.locator('html')).toHaveAttribute('data-marker', 'pink')
  await expect(page.locator('html')).toHaveAttribute('data-paper', 'dark')
  await expect(page.locator('.hd-toast')).toHaveCount(0)

  await mockSetupNotNeeded(page)
  await logoutViaUiWithoutReload(page)
  checkingB = true
  await loginInPlace(page, userB)
  await expect(page.locator('html')).toHaveAttribute('data-marker', 'yellow')
  await expect(page.locator('html')).toHaveAttribute('data-paper', 'light')
  await waitUiTurn(page)
  expect(otherThanTimezoneSync(patchesForB)).toEqual([])
  expect(patchesForB.length).toBeLessThanOrEqual(1)
  await expect.poll(async () => readAuthPrefs(page)).toEqual({
    theme: null,
    effects: null,
  })
  await page.goto('/settings/colors')
  await expect(
    page.getByRole('heading', { name: '颜色', level: 1 }),
  ).toBeVisible()
  await expect(
    page
      .getByRole('radiogroup', { name: '底色' })
      .getByRole('radio', { name: '跟随系统' }),
  ).toBeChecked()
  await expect(
    page
      .getByRole('radiogroup', { name: '马克笔' })
      .getByRole('radio', { name: '黄' }),
  ).toBeChecked()
  await page.unroute('**/api/prefs')
})

test('重新生成恢复码时关弹窗又退出：仍显示 8 个新码，能用新码重设密码', async ({
  page,
}, testInfo) => {
  const user = accountAt(testInfo, 'regenUsers', 0)
  await loginWith(page, user)
  await page.goto('/settings/account')
  await expect(
    page.getByRole('heading', { name: '账号与安全', level: 1 }),
  ).toBeVisible()
  await expect(page.getByRole('button', { name: '重新生成' })).toBeVisible()

  let markResponseReady: (() => void) | null = null
  let releaseResponse!: () => void
  const responseReady = new Promise<void>((resolve) => {
    markResponseReady = resolve
  })
  const holdResponse = new Promise<void>((resolve) => {
    releaseResponse = resolve
  })
  await page.route('**/api/auth/recovery-codes', async (route) => {
    if (route.request().method() !== 'POST') {
      await route.continue()
      return
    }
    // 先让真服务器把新码换出来，把回应卡在浏览器这头。
    const response = await route.fetch()
    markResponseReady?.()
    await holdResponse
    await route.fulfill({ response })
  })

  await page.getByRole('button', { name: '重新生成' }).click()
  const dialog = page.getByRole('dialog', { name: '重新生成恢复码' })
  await expect(dialog).toBeVisible()
  await dialog.getByLabel('当前密码', { exact: true }).fill(user.password)
  await dialog.getByRole('button', { name: '重新生成' }).click()
  await responseReady

  await dialog.getByRole('button', { name: '取消', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  await mockSetupNotNeeded(page)
  await page.getByRole('button', { name: '退出登录' }).click()
  await expect(page).toHaveURL(/\/login$/)

  releaseResponse()
  const heading = page.getByRole('heading', { name: '存好这 8 个恢复码' })
  await expect(heading).toBeVisible()
  const codes = (await page.locator('.hd-codes li').allTextContents()).map(
    (code) => code.trim(),
  )
  expect(codes).toHaveLength(8)
  expect(new Set(codes).size).toBe(8)

  await page.getByRole('checkbox', { name: '我已经存好了' }).check()
  await page.getByRole('button', { name: '继续' }).click()
  await expect(page).toHaveURL(/\/login$/)
  await expect(heading).toHaveCount(0)

  await page.getByLabel('用户名').fill(user.username)
  await page.getByRole('button', { name: '忘记密码' }).click()
  await expect(page).toHaveURL(/\/recover$/)
  await page.getByLabel('用户名').fill(user.username)
  await page.getByLabel('恢复码').fill(codes[0] ?? '')
  await page.getByLabel('新密码', { exact: true }).fill('regen-reset-password-123')
  await page.getByLabel('再输一遍新密码').fill('regen-reset-password-123')
  await page.getByRole('button', { name: '重设密码' }).click()
  await expect(page).toHaveURL(/\/login$/)
  await expect(
    page.getByText('密码改好了，请用新密码登录。恢复码还剩 7 个'),
  ).toBeVisible()
})

test('换人登录（退出）：甲卡住的重新生成回应到乙登录后才到，乙看不到新码、Cookie 还在且能存设置', async ({
  page,
}, testInfo) => {
  const userA = accountAt(testInfo, 'switchAUsers', 0)
  const userB = accountAt(testInfo, 'switchBUsers', 0)
  await loginWith(page, userA)
  await page.goto('/settings/account')
  await expect(
    page.getByRole('heading', { name: '账号与安全', level: 1 }),
  ).toBeVisible()
  await expect(page.getByRole('button', { name: '重新生成' })).toBeVisible()

  let markResponseReady: (() => void) | null = null
  let releaseResponse!: () => void
  let markReleased: (() => void) | null = null
  const responseReady = new Promise<void>((resolve) => {
    markResponseReady = resolve
  })
  const holdResponse = new Promise<void>((resolve) => {
    releaseResponse = resolve
  })
  const released = new Promise<void>((resolve) => {
    markReleased = resolve
  })
  await page.route('**/api/auth/recovery-codes', async (route) => {
    if (route.request().method() !== 'POST') {
      await route.continue()
      return
    }
    // 真服务器先把甲的新码换出来，把成功回应卡在浏览器这头。
    const response = await route.fetch()
    expect(response.status()).toBe(200)
    markResponseReady?.()
    await holdResponse
    try {
      await route.fulfill({ response })
    } catch {
      // 换人登录时浏览器已经中断了这条请求，回应不再送到页面。
    } finally {
      markReleased?.()
    }
  })

  await page.getByRole('button', { name: '重新生成' }).click()
  const dialog = page.getByRole('dialog', { name: '重新生成恢复码' })
  await expect(dialog).toBeVisible()
  await dialog.getByLabel('当前密码', { exact: true }).fill(userA.password)
  await dialog.getByRole('button', { name: '重新生成' }).click()
  await responseReady
  await dialog.getByRole('button', { name: '取消', exact: true }).click()
  await expect(dialog).toHaveCount(0)

  await mockSetupNotNeeded(page)
  await page.getByRole('button', { name: '退出登录' }).click()
  await expect(page).toHaveURL(/\/login$/)
  await loginInPlace(page, userB)
  const cookieB = (await page.context().cookies()).find(
    (cookie) => cookie.name === 'xrz_session',
  )
  expect(cookieB?.value).toBeTruthy()
  const cookieBValue = cookieB?.value ?? ''

  releaseResponse()
  await released
  await waitUiTurn(page)
  await expect(
    page.getByRole('heading', { name: '存好这 8 个恢复码' }),
  ).toHaveCount(0)
  const cookiesAfter = await page.context().cookies()
  expect(
    cookiesAfter.find((cookie) => cookie.name === 'xrz_session')?.value,
  ).toBe(cookieBValue)

  await openAppearanceInApp(page)
  const patchResponse = page.waitForResponse(
    (response) =>
      response.url().includes('/api/prefs') &&
      response.request().method() === 'PATCH',
  )
  await page
    .getByRole('radiogroup', { name: '马克笔' })
    .getByRole('radio', { name: '绿' })
    .click()
  expect((await patchResponse).status()).toBe(200)
  await expect(page).toHaveURL(/\/settings\/colors$/)
  await expect(page.getByText('登录已过期，请重新登录')).toHaveCount(0)
  await expectServerPrefs(page, {
    theme: { v: 1, marker: 'green', base: 'system' },
  })
  const cookiesSaved = await page.context().cookies()
  expect(
    cookiesSaved.find((cookie) => cookie.name === 'xrz_session')?.value,
  ).toBe(cookieBValue)
  await page.unroute('**/api/auth/recovery-codes')
})

test('换人登录（登录过期）：甲卡住的 401 回应（带删 Cookie 那一行）到乙登录后才到，乙看不到新码、Cookie 还在且能存设置', async ({
  page,
}, testInfo) => {
  const userA = accountAt(testInfo, 'expireAUsers', 0)
  const userB = accountAt(testInfo, 'expireBUsers', 0)
  await loginWith(page, userA)
  await page.goto('/settings/account')
  await expect(
    page.getByRole('heading', { name: '账号与安全', level: 1 }),
  ).toBeVisible()
  await expect(page.getByRole('button', { name: '重新生成' })).toBeVisible()

  // 用另一个请求上下文拿着甲的凭证退出，让服务器删掉甲的会话；
  // 浏览器里的旧凭证还在，重新生成请求才会收到真服务器的 401。
  const baseURL = testInfo.project.use.baseURL ?? ''
  const cookiesA = await page.context().cookies()
  const sessionA = cookiesA.find((cookie) => cookie.name === 'xrz_session')
  expect(sessionA).toBeDefined()
  const apiContext = await request.newContext({ baseURL })
  const logoutRes = await apiContext.post('/api/auth/logout', {
    headers: {
      origin: baseURL,
      cookie: `xrz_session=${sessionA?.value ?? ''}`,
    },
  })
  expect(logoutRes.ok()).toBe(true)
  await apiContext.dispose()

  let markResponseReady: (() => void) | null = null
  let releaseResponse!: () => void
  let markReleased: (() => void) | null = null
  const responseReady = new Promise<void>((resolve) => {
    markResponseReady = resolve
  })
  const holdResponse = new Promise<void>((resolve) => {
    releaseResponse = resolve
  })
  const released = new Promise<void>((resolve) => {
    markReleased = resolve
  })
  await page.route('**/api/auth/recovery-codes', async (route) => {
    if (route.request().method() !== 'POST') {
      await route.continue()
      return
    }
    // 真服务器返回 401（不再清登录），把回应卡在浏览器这头。
    const response = await route.fetch()
    expect(response.status()).toBe(401)
    expect(response.headers()['set-cookie']).toBeUndefined()
    markResponseReady?.()
    await holdResponse
    try {
      await route.fulfill({ response })
    } catch {
      // 换人登录时浏览器已经中断了这条请求，回应不再送到页面。
    } finally {
      markReleased?.()
    }
  })

  await page.getByRole('button', { name: '重新生成' }).click()
  const dialog = page.getByRole('dialog', { name: '重新生成恢复码' })
  await expect(dialog).toBeVisible()
  await dialog.getByLabel('当前密码', { exact: true }).fill(userA.password)
  await dialog.getByRole('button', { name: '重新生成' }).click()
  await responseReady
  await dialog.getByRole('button', { name: '取消', exact: true }).click()
  await expect(dialog).toHaveCount(0)

  // 登录页挂载前先挡住 setup/status，免得测试服务器被带去 /setup。
  await mockSetupNotNeeded(page)
  // 不刷新页面，点一下外观让旧会话收到 401，进入「登录已过期」。
  await openAppearanceFromAccountWithoutReload(page)
  await page
    .getByRole('radiogroup', { name: '马克笔' })
    .getByRole('radio', { name: '粉' })
    .click()
  await expect(page).toHaveURL(/\/login$/)
  await expect(page.locator('.hd-alert[data-tone="info"]')).toContainText(
    '登录已过期，请重新登录',
  )
  // 等登录页把一次性提示的 history state 清掉并稳定，再填乙的账号。
  await waitUiTurn(page)

  await loginInPlace(page, userB)
  const cookieB = (await page.context().cookies()).find(
    (cookie) => cookie.name === 'xrz_session',
  )
  expect(cookieB?.value).toBeTruthy()
  const cookieBValue = cookieB?.value ?? ''

  releaseResponse()
  await released
  await waitUiTurn(page)
  await expect(
    page.getByRole('heading', { name: '存好这 8 个恢复码' }),
  ).toHaveCount(0)
  const cookiesAfter = await page.context().cookies()
  expect(
    cookiesAfter.find((cookie) => cookie.name === 'xrz_session')?.value,
  ).toBe(cookieBValue)

  await openAppearanceInApp(page)
  const patchResponse = page.waitForResponse(
    (response) =>
      response.url().includes('/api/prefs') &&
      response.request().method() === 'PATCH',
  )
  await page
    .getByRole('radiogroup', { name: '马克笔' })
    .getByRole('radio', { name: '绿' })
    .click()
  expect((await patchResponse).status()).toBe(200)
  await expect(page).toHaveURL(/\/settings\/colors$/)
  await expect(page.getByText('登录已过期，请重新登录')).toHaveCount(0)
  await expectServerPrefs(page, {
    theme: { v: 1, marker: 'green', base: 'system' },
  })
  const cookiesSaved = await page.context().cookies()
  expect(
    cookiesSaved.find((cookie) => cookie.name === 'xrz_session')?.value,
  ).toBe(cookieBValue)
  await page.unroute('**/api/auth/recovery-codes')
})

test('同一个人重新登录：甲退出后自己再登录，卡住的重新生成回应到了仍显示 8 个新码', async ({
  page,
}, testInfo) => {
  const user = accountAt(testInfo, 'reloginUsers', 0)
  await loginWith(page, user)
  await page.goto('/settings/account')
  await expect(
    page.getByRole('heading', { name: '账号与安全', level: 1 }),
  ).toBeVisible()
  await expect(page.getByRole('button', { name: '重新生成' })).toBeVisible()

  let markResponseReady: (() => void) | null = null
  let releaseResponse!: () => void
  let markReleased: (() => void) | null = null
  const responseReady = new Promise<void>((resolve) => {
    markResponseReady = resolve
  })
  const holdResponse = new Promise<void>((resolve) => {
    releaseResponse = resolve
  })
  const released = new Promise<void>((resolve) => {
    markReleased = resolve
  })
  await page.route('**/api/auth/recovery-codes', async (route) => {
    if (route.request().method() !== 'POST') {
      await route.continue()
      return
    }
    const response = await route.fetch()
    expect(response.status()).toBe(200)
    markResponseReady?.()
    await holdResponse
    try {
      await route.fulfill({ response })
    } finally {
      markReleased?.()
    }
  })

  await page.getByRole('button', { name: '重新生成' }).click()
  const dialog = page.getByRole('dialog', { name: '重新生成恢复码' })
  await expect(dialog).toBeVisible()
  await dialog.getByLabel('当前密码', { exact: true }).fill(user.password)
  await dialog.getByRole('button', { name: '重新生成' }).click()
  await responseReady
  await dialog.getByRole('button', { name: '取消', exact: true }).click()
  await expect(dialog).toHaveCount(0)

  await mockSetupNotNeeded(page)
  await page.getByRole('button', { name: '退出登录' }).click()
  await expect(page).toHaveURL(/\/login$/)
  await loginInPlace(page, user)

  releaseResponse()
  await released
  const heading = page.getByRole('heading', { name: '存好这 8 个恢复码' })
  await expect(heading).toBeVisible()
  const codes = (await page.locator('.hd-codes li').allTextContents()).map(
    (code) => code.trim(),
  )
  expect(codes).toHaveLength(8)
  expect(new Set(codes).size).toBe(8)
  await page.unroute('**/api/auth/recovery-codes')
})

test('消息提醒页弹窗开着时按浏览器返回先关弹窗，再返回离开；到外观页存颜色失败，提示条要出现在屏幕里', async ({
  page,
}, testInfo) => {
  await resetPrefs(page, accountAt(testInfo, 'prefsUsers', 2))
  await page.route('**/api/prefs', async (route) => {
    if (route.request().method() !== 'PATCH') {
      await route.continue()
      return
    }
    await route.fulfill({
      status: 500,
      contentType: 'application/json',
      body: '{"error":{"code":"INTERNAL","message":"服务器开小差了，请稍后再试"}}',
    })
  })

  await page
    .getByRole('navigation', { name: '主导航' })
    .getByRole('link', { name: '我的', exact: true })
    .click()
  await expect(page).toHaveURL(/\/me$/)
  await page.getByRole('link', { name: '提醒' }).click()
  await expect(page).toHaveURL(/\/settings\/reminders$/)
  await page.getByRole('link', { name: '消息提醒' }).click()
  await expect(page).toHaveURL(/\/settings\/notifications$/)
  await expect(
    page.getByRole('heading', { name: '消息提醒', level: 1 }),
  ).toBeVisible()

  const dialog = await openNotificationRow(page, '每日汇总')
  await expect(dialog).toBeVisible()
  await page.goBack()
  await expect(page).toHaveURL(/\/settings\/notifications$/)
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await page.goBack()
  await expect(page).toHaveURL(/\/settings\/reminders$/)
  await expect(
    page.getByRole('heading', { name: '提醒', level: 1 }),
  ).toBeVisible()

  await page.getByRole('button', { name: '返回我的' }).click()
  await expect(page).toHaveURL(/\/me$/)
  await page.getByRole('link', { name: '外观' }).click()
  await expect(page).toHaveURL(/\/settings\/appearance$/)
  await expect(
    page.getByRole('heading', { name: '外观', level: 1 }),
  ).toBeVisible()
  await page.getByRole('link', { name: '颜色' }).click()
  await expect(page).toHaveURL(/\/settings\/colors$/)

  await page
    .getByRole('radiogroup', { name: '马克笔' })
    .getByRole('radio', { name: '粉' })
    .click()
  await expect(page.locator('html')).toHaveAttribute('data-marker', 'yellow')
  const toast = await expectToastVisibleInScreen(page)
  await expect(toast).toBeVisible()
  await page.unroute('**/api/prefs')
})

test('重现二：搬一次失败后甲改绿存成功再退出，乙登录仍是默认值也不替乙保存', async ({
  page,
}, testInfo) => {
  const fresh = accountAt(testInfo, 'migrateUsers', 2)
  const userB = accountAt(testInfo, 'migrateUsers', 5)
  await seedOldPrefs(page)

  let failMigration = true
  let checkingB = false
  const patchesForB: string[] = []
  const migrationResponse = page.waitForResponse(
    (response) =>
      response.url().includes('/api/prefs') &&
      response.request().method() === 'PATCH',
  )
  await page.route('**/api/prefs', async (route) => {
    if (route.request().method() !== 'PATCH') {
      await route.continue()
      return
    }
    if (failMigration) {
      failMigration = false
      await route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: '{"error":{"code":"INTERNAL","message":"服务器开小差了，请稍后再试"}}',
      })
      return
    }
    if (checkingB) patchesForB.push(route.request().postData() ?? '')
    await route.continue()
  })

  await loginWith(page, fresh)
  await migrationResponse
  await waitUiTurn(page)
  await expect(page.locator('html')).toHaveAttribute('data-marker', 'pink')
  await expect(page.locator('html')).toHaveAttribute('data-paper', 'dark')
  await expect(page.locator('.hd-toast')).toHaveCount(0)

  await openAppearanceInApp(page)
  await page
    .getByRole('radiogroup', { name: '马克笔' })
    .getByRole('radio', { name: '绿' })
    .click()
  await expectServerPrefs(page, {
    theme: { v: 1, marker: 'green', base: 'dark' },
  })

  await mockSetupNotNeeded(page)
  await logoutViaUiWithoutReload(page)
  checkingB = true
  await loginInPlace(page, userB)
  await expect(page.locator('html')).toHaveAttribute('data-marker', 'yellow')
  await expect(page.locator('html')).toHaveAttribute('data-paper', 'light')
  await waitUiTurn(page)
  expect(otherThanTimezoneSync(patchesForB)).toEqual([])
  expect(patchesForB.length).toBeLessThanOrEqual(1)
  await expect.poll(async () => readAuthPrefs(page)).toEqual({
    theme: null,
    effects: null,
  })
  await page.goto('/settings/colors')
  await expect(
    page.getByRole('heading', { name: '颜色', level: 1 }),
  ).toBeVisible()
  await expect(
    page
      .getByRole('radiogroup', { name: '底色' })
      .getByRole('radio', { name: '跟随系统' }),
  ).toBeChecked()
  await expect(
    page
      .getByRole('radiogroup', { name: '马克笔' })
      .getByRole('radio', { name: '黄' }),
  ).toBeChecked()
  await page.unroute('**/api/prefs')
})

test('外观：弹窗里选了两边一起变，换月小样能换月，示例打卡能划掉', async ({
  page,
}, testInfo) => {
  await resetPrefs(page, accountAt(testInfo, 'prefsUsers', 3))
  await page.goto('/settings/done-place')
  await expect(
    page.getByRole('heading', { name: '做完以后', level: 1 }),
  ).toBeVisible()

  await page.getByRole('button', { name: '预览打卡横线' }).click()
  const strikeDialog = page.getByRole('dialog', { name: '打卡横线' })
  await expect(strikeDialog).toBeVisible()
  await strikeDialog
    .getByRole('radiogroup', { name: '横线' })
    .getByRole('radio', { name: '马克笔' })
    .click()
  await expect(
    page
      .getByRole('radiogroup', { name: '横线' })
      .getByRole('radio', { name: '马克笔' }),
  ).toBeChecked()
  const sampleRows = strikeDialog.locator('.hd-row')
  await expect(sampleRows).toHaveCount(3)
  await expect(sampleRows.nth(0)).toHaveAttribute('data-done', '')
  await expect(sampleRows.nth(1)).not.toHaveAttribute('data-done')
  await strikeDialog.getByRole('checkbox', { name: '晨跑' }).click()
  await expect(sampleRows.nth(1)).toHaveAttribute('data-done', '')
  await strikeDialog.getByRole('button', { name: '好了', exact: true }).click()
  await expect(strikeDialog).toHaveCount(0)
  await expect(
    page
      .getByRole('radiogroup', { name: '横线' })
      .getByRole('radio', { name: '马克笔' }),
  ).toBeChecked()
  // 示例打卡的勾选不存：重开后只有第一条是划掉的。
  await page.getByRole('button', { name: '预览打卡横线' }).click()
  const strikeDialog2 = page.getByRole('dialog', { name: '打卡横线' })
  await expect(strikeDialog2.locator('.hd-row').nth(0)).toHaveAttribute(
    'data-done',
    '',
  )
  await expect(strikeDialog2.locator('.hd-row').nth(1)).not.toHaveAttribute(
    'data-done',
  )
  await strikeDialog2.getByRole('button', { name: '好了', exact: true }).click()

  await page.goto('/settings/calendar-look')
  await expect(
    page.getByRole('heading', { name: '日历样子', level: 1 }),
  ).toBeVisible()
  await page.getByRole('button', { name: '预览翻页效果' }).click()
  const turnDialog = page.getByRole('dialog', { name: '翻页效果' })
  await expect(turnDialog).toBeVisible()
  await turnDialog
    .getByRole('radiogroup', { name: '翻页效果' })
    .getByRole('radio', { name: '平移' })
    .click()
  await expect(
    page
      .getByRole('radiogroup', { name: '翻页效果' })
      .getByRole('radio', { name: '平移' }),
  ).toBeChecked()
  const nowTitle = turnDialog.locator('.hd-page[data-at="now"] .hd-page__title')
  await expect(nowTitle).toHaveText(/^\d{4}年\d{1,2}月$/)
  const titleBefore = await nowTitle.textContent()
  const nowPage = turnDialog.locator('.hd-page[data-at="now"]')
  await expect(nowPage.locator('button.hd-day')).toHaveCount(0)
  await expect(nowPage.locator('.hd-day')).toHaveCount(42)
  await expect(nowPage.locator('.hd-cell__circle')).toHaveCount(1)
  await turnDialog.getByRole('button', { name: '下个月' }).click()
  await expect(nowTitle).not.toHaveText(titleBefore ?? '')
  await turnDialog.getByRole('button', { name: '上个月' }).click()
  await expect(nowTitle).toHaveText(titleBefore ?? '')
  await turnDialog.getByRole('button', { name: '好了', exact: true }).click()
  await expect(turnDialog).toHaveCount(0)
  await expect(
    page
      .getByRole('radiogroup', { name: '翻页效果' })
      .getByRole('radio', { name: '平移' }),
  ).toBeChecked()
})

test('消息提醒：右边文字、改时间、截止 3 天、取消与下滑不存、开关确认、全部关掉再打开', async ({
  page,
}, testInfo) => {
  await resetPrefs(page, accountAt(testInfo, 'prefsUsers', 4))
  await page.goto('/settings/notifications')
  await expect(
    page.getByRole('heading', { name: '消息提醒', level: 1 }),
  ).toBeVisible()
  await expect(
    page.getByText('现在还不会真的发，可以先设好'),
  ).toHaveCount(0)

  await expect(notificationRow(page, '每日汇总')).toContainText('07:30')
  await expect(notificationRow(page, '打卡')).toContainText('21:00')
  await expect(notificationRow(page, '截止日期')).toContainText(
    '提前 1 天 20:00',
  )
  await expect(notificationRow(page, '日程')).toContainText('提前多久，添加时再选')
  await expect(notificationRow(page, '日程')).toContainText('开')
  await expect(notificationRow(page, '课程')).toContainText('课表做好以后才会发')
  await expect(notificationRow(page, '课程')).toContainText('开')
  await expect(notificationRow(page, '特殊日子')).toContainText('提前 2 天')
  await expect(notificationRow(page, '节日祝福')).toContainText('关')
  await expect(page.getByRole('switch', { name: '备份数据' })).toBeChecked()
  await expect(page.getByRole('switch', { name: '更新放假安排' })).toBeChecked()
  await expect(page.getByRole('switch', { name: '系统警告' })).toBeChecked()

  // 改每日汇总的时间。
  const summaryDialog = await openNotificationRow(page, '每日汇总')
  await summaryDialog.getByRole('button', { name: '18:00', exact: true }).click()
  await summaryDialog.getByRole('button', { name: '确定', exact: true }).click()
  await expect(summaryDialog).toHaveCount(0)
  await expect(notificationRow(page, '每日汇总')).toContainText('18:00')

  // 截止提前 3 天，示例变成 3 天后截止。
  const deadlineDialog = await openNotificationRow(page, '截止日期')
  await deadlineDialog
    .getByRole('radiogroup', { name: '提前几天' })
    .getByRole('radio', { name: '3 天' })
    .click()
  await expect(deadlineDialog.locator('.hd-card')).toContainText(
    '【小日子】📌 3 天后截止：高数作业',
  )
  await deadlineDialog.getByRole('button', { name: '确定', exact: true }).click()
  await expect(notificationRow(page, '截止日期')).toContainText(
    '提前 3 天 20:00',
  )

  // 取消不存。
  const cancelDialog = await openNotificationRow(page, '截止日期')
  await cancelDialog
    .getByRole('radiogroup', { name: '提前几天' })
    .getByRole('radio', { name: '7 天' })
    .click()
  await cancelDialog.getByRole('button', { name: '取消', exact: true }).click()
  await expect(notificationRow(page, '截止日期')).toContainText(
    '提前 3 天 20:00',
  )
  await expectServerPrefs(page, {
    notify: { summary: { time: '18:00' }, deadline: { daysBefore: 3 } },
  })

  // 下滑不存。
  const swipeDialog = await openNotificationRow(page, '每日汇总')
  await swipeDialog.getByRole('button', { name: '23:59', exact: true }).click()
  await dragSheetDown(page, swipeDialog)
  await expect(swipeDialog).toHaveCount(0)
  await expect(notificationRow(page, '每日汇总')).toContainText('18:00')

  // 系统警告：先留着、关掉；再打开不用确认。
  const systemSwitch = page.getByRole('switch', { name: '系统警告' })
  await systemSwitch.click()
  const alertConfirm = page.getByRole('dialog', { name: '关掉系统警告？' })
  await expect(alertConfirm).toBeVisible()
  await expect(alertConfirm).toContainText('「今天」页顶上的警告还是会出现。')
  await alertConfirm.getByRole('button', { name: '先留着', exact: true }).click()
  await expect(alertConfirm).toHaveCount(0)
  await expect(systemSwitch).toBeChecked()
  await systemSwitch.click()
  const alertConfirm2 = page.getByRole('dialog', { name: '关掉系统警告？' })
  await alertConfirm2.getByRole('button', { name: '关掉', exact: true }).click()
  await expect(alertConfirm2).toHaveCount(0)
  await expect(systemSwitch).not.toBeChecked()
  await systemSwitch.click()
  await expect(systemSwitch).toBeChecked()

  // 全部提醒：下滑等于先留着；关掉后收起；再打开原来的都在。
  const masterSwitch = page.getByRole('switch', { name: '全部提醒' })
  await masterSwitch.click()
  const allConfirm = page.getByRole('dialog', { name: '关掉全部提醒？' })
  await expect(allConfirm).toBeVisible()
  await expect(allConfirm).toContainText('系统警告也会一起关掉。')
  await dragSheetDown(page, allConfirm)
  await expect(allConfirm).toHaveCount(0)
  await expect(masterSwitch).toBeChecked()
  await expect(notificationRow(page, '每日汇总')).toBeVisible()

  await masterSwitch.click()
  const allConfirm2 = page.getByRole('dialog', { name: '关掉全部提醒？' })
  await allConfirm2.getByRole('button', { name: '关掉', exact: true }).click()
  await expect(allConfirm2).toHaveCount(0)
  await expect(masterSwitch).not.toBeChecked()
  await expect(page.getByText('关着，一条都不会发')).toBeVisible()
  await expect(notificationRow(page, '每日汇总')).toHaveCount(0)
  await masterSwitch.click()
  await expect(masterSwitch).toBeChecked()
  await expect(notificationRow(page, '每日汇总')).toContainText('18:00')
  await expect(notificationRow(page, '截止日期')).toContainText(
    '提前 3 天 20:00',
  )

  // 节日祝福：示例是真句子；换一句只在选了的类里换；保存后别的设置没变。
  const beforeWish = (await readServerPrefs(page)) as {
    notify: Record<string, unknown>
    [key: string]: unknown
  }
  const wishDialog = await openNotificationRow(page, '节日祝福')
  await wishDialog.getByRole('switch', { name: '给我发' }).click()
  const wishPreview = wishDialog.locator('.hd-card .hd-text-body')
  await expect(wishPreview).toHaveText(
    '【小日子】今年最后一顿饭，慢慢吃。明年见。',
  )
  await wishDialog.getByRole('button', { name: '换一句', exact: true }).click()
  await expect(wishPreview).toHaveText(
    '【小日子】除夕啦。这一年辛苦了，今晚什么都不用做。',
  )
  // 去掉传统类，只剩现代类：从元旦第一句开始，换一句也只出现现代类。
  await wishDialog
    .getByRole('button', { name: '春节、中秋这些', exact: true })
    .click()
  await expect(wishPreview).toHaveText(
    '【小日子】新年好！今天写日期的时候，记得年份加一。',
  )
  const modernSamples = [
    '【小日子】新的一年第一天，不急着立目标，先吃顿好的。',
    '【小日子】新年快乐，愿你今年少熬夜，多笑几回。',
    '【小日子】日历换新的了，每一格都还空着，慢慢填。',
    '【小日子】情人节快乐。花不花钱都行，话说好听一点。',
  ]
  for (const sample of modernSamples) {
    await wishDialog.getByRole('button', { name: '换一句', exact: true }).click()
    await expect(wishPreview).toHaveText(sample)
  }
  await wishDialog.getByRole('button', { name: '确定', exact: true }).click()
  await expect(wishDialog).toHaveCount(0)
  await expect(notificationRow(page, '节日祝福')).toContainText('开')
  await expect
    .poll(async () => await readServerPrefs(page))
    .toEqual({
      ...beforeWish,
      notify: {
        ...beforeWish.notify,
        wish: { enabled: true, kinds: ['modern'] },
      },
    })
})

test('自己写：插入、40 字、拦词、用回原来的、清空、写好了以后取消不存', async ({
  page,
}, testInfo) => {
  await resetPrefs(page, accountAt(testInfo, 'prefsUsers', 5))
  await page.goto('/settings/notifications')
  await expect(
    page.getByRole('heading', { name: '消息提醒', level: 1 }),
  ).toBeVisible()

  // 插入到光标处、光标停在后面，可以继续打字不吞字。
  const summaryDialog = await openNotificationRow(page, '每日汇总')
  await summaryDialog.getByRole('button', { name: '自己写', exact: true }).click()
  const writeDialog = page.getByRole('dialog', { name: '自己写' })
  await expect(writeDialog).toBeVisible()
  const textarea = writeDialog.locator('textarea')
  await expect(textarea).not.toHaveAttribute('maxlength')
  await textarea.fill('a'.repeat(41))
  await expect(textarea).toHaveValue('a'.repeat(40))
  await textarea.fill('')
  await writeDialog.getByRole('button', { name: '＋ 今天的安排' }).click()
  await expect(textarea).toHaveValue('{今天的安排}')
  expect(
    await textarea.evaluate((element) => {
      const el = element as HTMLTextAreaElement
      return { start: el.selectionStart, end: el.selectionEnd }
    }),
  ).toEqual({ start: '{今天的安排}'.length, end: '{今天的安排}'.length })
  await page.keyboard.insertText('！')
  await expect(textarea).toHaveValue('{今天的安排}！')
  await expect(writeDialog.locator('.hd-card')).toContainText(
    '2 节课 · 1 个截止 · 3 个习惯待打卡！',
  )

  // 刚好 40 字可以；会超过 40 就不插。
  await textarea.fill('a'.repeat(40))
  await expect(textarea).toHaveValue('a'.repeat(40))
  const insertButtons = writeDialog.getByRole('group', {
    name: '插入会变的内容',
  })
  await insertButtons.getByRole('button', { name: '＋ 今天的安排' }).click()
  await expect(textarea).toHaveValue('a'.repeat(40))

  // 用回原来的。
  await writeDialog.getByRole('button', { name: '用回原来的' }).click()
  await expect(textarea).toHaveValue('【小日子】今天：{今天的安排}')
  await writeDialog.getByRole('button', { name: '写好了', exact: true }).click()
  await expect(page.getByRole('dialog', { name: '自己写' })).toHaveCount(0)
  await expect(summaryDialog.locator('.hd-card')).toContainText(
    '【小日子】今天：2 节课 · 1 个截止 · 3 个习惯待打卡',
  )
  await summaryDialog.getByRole('button', { name: '取消', exact: true }).click()

  // 清空等于用回原来的。
  const clearDialog = await openNotificationRow(page, '每日汇总')
  await clearDialog.getByRole('button', { name: '自己写', exact: true }).click()
  const writeDialog2 = page.getByRole('dialog', { name: '自己写' })
  const textarea2 = writeDialog2.locator('textarea')
  await textarea2.fill('')
  await expect(writeDialog2.locator('.hd-card')).toContainText(
    '【小日子】今天：2 节课 · 1 个截止 · 3 个习惯待打卡',
  )
  await writeDialog2.getByRole('button', { name: '写好了', exact: true }).click()
  await clearDialog.getByRole('button', { name: '确定', exact: true }).click()
  await expectServerPrefs(page, {
    notify: { summary: { enabled: true, time: '07:30' } },
  })

  // 特殊日子拦词。
  const periodDialog = await openNotificationRow(page, '特殊日子')
  await periodDialog.getByRole('button', { name: '自己写', exact: true }).click()
  const periodWrite = page.getByRole('dialog', { name: '自己写' })
  const periodTextarea = periodWrite.locator('textarea')
  await periodTextarea.fill('月 经')
  await expect(periodTextarea).toHaveAttribute('aria-invalid', 'true')
  await expect(periodWrite.locator('.hd-field__error')).toContainText(
    '微信通知别人也看得到，换个说法吧，比如「特殊日子」',
  )
  await periodWrite.getByRole('button', { name: '写好了', exact: true }).click()
  await expect(page.getByRole('dialog', { name: '自己写' })).toBeVisible()
  await periodWrite.getByRole('button', { name: '取消', exact: true }).click()
  await expect(periodWrite).toHaveCount(0)
  await periodDialog.getByRole('button', { name: '取消', exact: true }).click()

  // 打卡拦词。
  const habitDialog = await openNotificationRow(page, '打卡')
  await habitDialog.getByRole('button', { name: '自己写', exact: true }).click()
  const habitWrite = page.getByRole('dialog', { name: '自己写' })
  const habitTextarea = habitWrite.locator('textarea')
  await habitTextarea.fill('姨妈')
  await expect(habitTextarea).toHaveAttribute('aria-invalid', 'true')
  await habitWrite.getByRole('button', { name: '写好了', exact: true }).click()
  await expect(page.getByRole('dialog', { name: '自己写' })).toBeVisible()
  await habitWrite.locator('textarea').fill('新的打卡文字')
  await expect(habitWrite.locator('textarea')).not.toHaveAttribute(
    'aria-invalid',
  )
  await habitWrite.getByRole('button', { name: '写好了', exact: true }).click()
  await expect(habitDialog.locator('.hd-card')).toContainText(
    '新的打卡文字',
  )
  // 「写好了」以后再「取消」不存。
  await habitDialog.getByRole('button', { name: '取消', exact: true }).click()
  await expect(habitDialog).toHaveCount(0)
  const habitReopen = await openNotificationRow(page, '打卡')
  await expect(habitReopen.locator('.hd-card')).toContainText(
    '【小日子】🌙 还有 2 个习惯未打卡：背单词、刷题',
  )
  await habitReopen.getByRole('button', { name: '取消', exact: true }).click()
  await expectServerPrefs(page, {
    notify: { habit: { enabled: true, time: '21:00' } },
  })

  // 自己写里切走再回来，时间、天数、开关都还在。
  const deadlineDialog = await openNotificationRow(page, '截止日期')
  await deadlineDialog
    .getByRole('radiogroup', { name: '提前几天' })
    .getByRole('radio', { name: '3 天' })
    .click()
  // 滚轮还在惯性滚动（没停稳）时马上点「自己写」，先把滚轮时间收下来。
  await deadlineDialog
    .getByRole('spinbutton', { name: '小时' })
    .evaluate((element) => {
      const wheel = element as HTMLElement
      wheel.scrollTop = 10 * 44
      wheel.dispatchEvent(new Event('scroll', { bubbles: true }))
      const dialog = wheel.closest('[role="dialog"]')
      const button = [...(dialog?.querySelectorAll('button') ?? [])].find(
        (item) =>
          item.querySelector('.hd-btn__label')?.textContent?.trim() === '自己写',
      )
      ;(button as HTMLButtonElement | undefined)?.click()
    })
  const deadlineWrite = page.getByRole('dialog', { name: '自己写' })
  await expect(deadlineWrite).toBeVisible()
  await deadlineWrite.getByRole('button', { name: '取消', exact: true }).click()
  await expect(deadlineWrite).toHaveCount(0)
  await expect(
    deadlineDialog
      .getByRole('radiogroup', { name: '提前几天' })
      .getByRole('radio', { name: '3 天' }),
  ).toBeChecked()
  await expect(
    deadlineDialog.getByRole('spinbutton', { name: '小时' }),
  ).toHaveAttribute('aria-valuenow', '10')
  await expect(
    deadlineDialog.getByRole('switch', { name: '提醒我' }),
  ).toBeChecked()

  // 备注：＋ 备注 插到光标处，示例真的换行；删掉没有第二行；存好刷新再打开都对。
  await deadlineDialog.getByRole('button', { name: '取消', exact: true }).click()
  await expect(deadlineDialog).toHaveCount(0)
  const noteDialog = await openNotificationRow(page, '截止日期')
  const noteCard = noteDialog.locator('.hd-card p.hd-text-body')
  expect((await noteCard.innerText()).split('\n')).toEqual([
    '【小日子】📌 明天截止：高数作业',
    '写完第三章习题',
  ])
  await noteDialog.getByRole('button', { name: '自己写', exact: true }).click()
  const noteWrite = page.getByRole('dialog', { name: '自己写' })
  await expect(noteWrite).toBeVisible()
  const noteTextarea = noteWrite.locator('textarea')
  const noteCardWrite = noteWrite.locator('.hd-card p.hd-text-body')
  await expect(noteTextarea).toHaveValue(
    '【小日子】📌 {几天后}截止：{名字}{备注}',
  )
  expect((await noteCardWrite.innerText()).split('\n')).toEqual([
    '【小日子】📌 明天截止：高数作业',
    '写完第三章习题',
  ])

  await noteTextarea.fill('记得：{名字}')
  await noteTextarea.evaluate((element) => {
    const textarea = element as HTMLTextAreaElement
    textarea.focus()
    textarea.setSelectionRange(3, 3)
  })
  await noteWrite.getByRole('button', { name: '＋ 备注', exact: true }).click()
  await expect(noteTextarea).toHaveValue('记得：{备注}{名字}')
  expect(
    await noteTextarea.evaluate((element) => {
      const textarea = element as HTMLTextAreaElement
      return { start: textarea.selectionStart, end: textarea.selectionEnd }
    }),
  ).toEqual({ start: 7, end: 7 })
  expect((await noteCardWrite.innerText()).split('\n')).toEqual([
    '记得：',
    '写完第三章习题',
    '高数作业',
  ])

  await noteTextarea.fill('记得：{名字}')
  expect(await noteCardWrite.innerText()).toBe('记得：高数作业')

  // 写满 40 字时还能插 {备注}，不能插别的；41 字被输入框的同一个算法截住。
  await noteTextarea.fill('a'.repeat(40))
  await noteWrite.getByRole('button', { name: '＋ 备注', exact: true }).click()
  await expect(noteTextarea).toHaveValue(`${'a'.repeat(40)}{备注}`)
  await noteWrite.getByRole('button', { name: '＋ 名字', exact: true }).click()
  await expect(noteTextarea).toHaveValue(`${'a'.repeat(40)}{备注}`)
  await noteTextarea.fill('a'.repeat(41))
  await expect(noteTextarea).toHaveValue('a'.repeat(40))

  // 删掉 {备注} 存好：带 noNote 记号，刷新再打开还是没有第二行。
  await noteTextarea.fill('记得：{名字}')
  await noteWrite.getByRole('button', { name: '写好了', exact: true }).click()
  await expect(page.getByRole('dialog', { name: '自己写' })).toHaveCount(0)
  expect(await noteCard.innerText()).toBe('记得：高数作业')
  await noteDialog.getByRole('button', { name: '确定', exact: true }).click()
  await expect(noteDialog).toHaveCount(0)
  await expectServerPrefs(page, {
    notify: {
      deadline: {
        enabled: true,
        daysBefore: 1,
        time: '20:00',
        text: '记得：{名字}',
        noNote: true,
      },
    },
  })

  await page.reload()
  await expect(
    page.getByRole('heading', { name: '消息提醒', level: 1 }),
  ).toBeVisible()
  const reopenedNote = await openNotificationRow(page, '截止日期')
  expect(await reopenedNote.locator('.hd-card p.hd-text-body').innerText()).toBe(
    '记得：高数作业',
  )
  await reopenedNote
    .getByRole('button', { name: '自己写', exact: true })
    .click()
  const reopenedWrite = page.getByRole('dialog', { name: '自己写' })
  const reopenedArea = reopenedWrite.locator('textarea')
  await expect(reopenedArea).toHaveValue('记得：{名字}')

  // 插回 {备注} 存好：刷新再打开带备注，不留 noNote。
  await reopenedArea.evaluate((element) => {
    const textarea = element as HTMLTextAreaElement
    textarea.focus()
    textarea.setSelectionRange(textarea.value.length, textarea.value.length)
  })
  await reopenedWrite
    .getByRole('button', { name: '＋ 备注', exact: true })
    .click()
  await expect(reopenedArea).toHaveValue('记得：{名字}{备注}')
  expect(
    (
      await reopenedWrite
        .locator('.hd-card p.hd-text-body')
        .innerText()
    ).split('\n'),
  ).toEqual(['记得：高数作业', '写完第三章习题'])
  await reopenedWrite
    .getByRole('button', { name: '写好了', exact: true })
    .click()
  await reopenedNote.getByRole('button', { name: '确定', exact: true }).click()
  await expect(reopenedNote).toHaveCount(0)
  await expectServerPrefs(page, {
    notify: {
      deadline: {
        enabled: true,
        daysBefore: 1,
        time: '20:00',
        text: '记得：{名字}{备注}',
      },
    },
  })
  const savedPrefs = await readServerPrefs(page)
  expect(
    (savedPrefs.notify as { deadline: Record<string, unknown> }).deadline,
  ).toEqual({
    enabled: true,
    daysBefore: 1,
    time: '20:00',
    text: '记得：{名字}{备注}',
    full: true,
  })

  await page.reload()
  await expect(
    page.getByRole('heading', { name: '消息提醒', level: 1 }),
  ).toBeVisible()
  const reopenedAgain = await openNotificationRow(page, '截止日期')
  expect(
    (
      await reopenedAgain.locator('.hd-card p.hd-text-body').innerText()
    ).split('\n'),
  ).toEqual(['记得：高数作业', '写完第三章习题'])
  await reopenedAgain
    .getByRole('button', { name: '自己写', exact: true })
    .click()
  const reopenedAgainWrite = page.getByRole('dialog', { name: '自己写' })
  await expect(reopenedAgainWrite.locator('textarea')).toHaveValue(
    '记得：{名字}{备注}',
  )
  await reopenedAgainWrite
    .getByRole('button', { name: '取消', exact: true })
    .click()
  await reopenedAgain
    .getByRole('button', { name: '取消', exact: true })
    .click()

  // 日程也有 ＋ 备注，示例写「交材料」加备注。
  const eventDialog = await openNotificationRow(page, '日程')
  expect(
    (
      await eventDialog.locator('.hd-card p.hd-text-body').innerText()
    ).split('\n'),
  ).toEqual(['【小日子】⏰ 15 分钟后：交材料', '带身份证和两张照片'])
  await eventDialog
    .getByRole('button', { name: '自己写', exact: true })
    .click()
  const eventWrite = page.getByRole('dialog', { name: '自己写' })
  await expect(
    eventWrite.getByRole('button', { name: '＋ 备注', exact: true }),
  ).toBeVisible()
  await expect(eventWrite.locator('textarea')).toHaveValue(
    '【小日子】⏰ {多久}后：{名字}{备注}',
  )
  expect(
    (
      await eventWrite.locator('.hd-card p.hd-text-body').innerText()
    ).split('\n'),
  ).toEqual(['【小日子】⏰ 15 分钟后：交材料', '带身份证和两张照片'])
  await eventWrite
    .getByRole('button', { name: '取消', exact: true })
    .click()
  await eventDialog
    .getByRole('button', { name: '取消', exact: true })
    .click()
})

test('自己写：只改提醒开关保留文字；用回原来的能清掉已存的文字', async ({
  page,
}, testInfo) => {
  await resetPrefs(page, accountAt(testInfo, 'backKeyBrowserUsers', 13))
  await page.goto('/settings/notifications')
  await expect(
    page.getByRole('heading', { name: '消息提醒', level: 1 }),
  ).toBeVisible()

  const dialog = await openNotificationRow(page, '每日汇总')
  await dialog.getByRole('button', { name: '自己写', exact: true }).click()
  const write = page.getByRole('dialog', { name: '自己写' })
  await write.locator('textarea').fill('只写这句{今天的安排}')
  await write.getByRole('button', { name: '写好了', exact: true }).click()
  await dialog.getByRole('button', { name: '确定', exact: true }).click()
  await expectServerPrefs(page, {
    notify: {
      summary: {
        enabled: true,
        time: '07:30',
        text: '只写这句{今天的安排}',
      },
    },
  })

  // 只改开关，不清掉自己写的文字
  const again = await openNotificationRow(page, '每日汇总')
  await again.getByRole('switch', { name: '提醒我' }).click()
  await again.getByRole('button', { name: '确定', exact: true }).click()
  await expectServerPrefs(page, {
    notify: {
      summary: {
        enabled: false,
        time: '07:30',
        text: '只写这句{今天的安排}',
      },
    },
  })

  // 用回原来的，明确清掉已存的文字
  const reset = await openNotificationRow(page, '每日汇总')
  await reset.getByRole('switch', { name: '提醒我' }).click()
  await reset.getByRole('button', { name: '自己写', exact: true }).click()
  const resetWrite = page.getByRole('dialog', { name: '自己写' })
  await resetWrite.getByRole('button', { name: '用回原来的' }).click()
  await resetWrite.getByRole('button', { name: '写好了', exact: true }).click()
  await reset.getByRole('button', { name: '确定', exact: true }).click()
  await expect
    .poll(async () => {
      const prefs = await readServerPrefs(page)
      const summary = (
        prefs.notify as { summary: Record<string, unknown> }
      ).summary
      return {
        enabled: summary.enabled,
        hasText: 'text' in summary,
      }
    })
    .toEqual({ enabled: true, hasText: false })
})

test('存失败：颜色、开关、文字都弹回来并提示；断网时禁用、箭头收起', async ({
  page,
}, testInfo) => {
  await resetPrefs(page, accountAt(testInfo, 'prefsUsers', 6))

  await page.route('**/api/prefs', async (route) => {
    if (route.request().method() !== 'PATCH') {
      await route.continue()
      return
    }
    await new Promise((resolve) => setTimeout(resolve, 150))
    await route.fulfill({
      status: 500,
      contentType: 'application/json',
      body: '{"error":{"code":"INTERNAL","message":"服务器开小差了，请稍后再试"}}',
    })
  })

  await page.goto('/settings/colors')
  await expect(
    page.getByRole('heading', { name: '颜色', level: 1 }),
  ).toBeVisible()
  await page
    .getByRole('radiogroup', { name: '马克笔' })
    .getByRole('radio', { name: '粉' })
    .click()
  await expect(page.locator('html')).toHaveAttribute('data-marker', 'pink')
  await expect(page.locator('html')).toHaveAttribute('data-marker', 'yellow')
  const toast = page.locator('.hd-toast')
  await expect(toast).toContainText('没存上，已经改回来了')
  await expect(
    page
      .getByRole('radiogroup', { name: '马克笔' })
      .getByRole('radio', { name: '黄' }),
  ).toBeChecked()
  await toast.getByRole('button', { name: '知道了' }).click()
  await expect(toast).toHaveCount(0)

  await page.goto('/settings/appearance')
  await expect(
    page.getByRole('heading', { name: '外观', level: 1 }),
  ).toBeVisible()
  const flatSwitch = page.getByRole('switch', { name: '粘住便利贴的角' })
  await flatSwitch.click()
  await expect(flatSwitch).toBeChecked()
  await expect(flatSwitch).not.toBeChecked()
  await expect(page.locator('.hd-toast')).toContainText('没存上，已经改回来了')
  await page.locator('.hd-toast').getByRole('button', { name: '知道了' }).click()

  await page.goto('/settings/notifications')
  const summaryDialog = await openNotificationRow(page, '每日汇总')
  await summaryDialog.getByRole('button', { name: '自己写', exact: true }).click()
  const writeDialog = page.getByRole('dialog', { name: '自己写' })
  await writeDialog.locator('textarea').fill('测试文字')
  await writeDialog.getByRole('button', { name: '写好了', exact: true }).click()
  await summaryDialog.getByRole('button', { name: '确定', exact: true }).click()
  await expect(page.locator('.hd-toast')).toContainText('没存上，已经改回来了')
  await page.locator('.hd-toast').getByRole('button', { name: '知道了' }).click()
  const reopened = await openNotificationRow(page, '每日汇总')
  await expect(reopened.locator('.hd-card')).toContainText(
    '【小日子】今天：2 节课 · 1 个截止 · 3 个习惯待打卡',
  )
  await expect(reopened.locator('.hd-card')).not.toContainText('测试文字')
  await reopened.getByRole('button', { name: '取消', exact: true }).click()

  await page.unroute('**/api/prefs')

  // 断网时禁用、箭头收起。
  await page.context().setOffline(true)
  await expect(page.locator('.hd-offline')).toContainText(
    '网络已断开，暂时不能修改',
  )
  await expect(page.getByRole('switch', { name: '全部提醒' })).toBeDisabled()
  await expect(page.getByRole('switch', { name: '备份数据' })).toBeDisabled()
  const summaryRow = notificationRow(page, '每日汇总')
  await expect(summaryRow.locator('.hd-row__end svg')).toHaveCount(0)
  await summaryRow.click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await page.context().setOffline(false)

  await page.goto('/settings/colors')
  await expect(
    page.getByRole('heading', { name: '颜色', level: 1 }),
  ).toBeVisible()
  await page.context().setOffline(true)
  await expect(
    page.getByRole('radiogroup', { name: '马克笔' }).getByRole('radio', {
      name: '粉',
    }),
  ).toBeDisabled()
  await page.getByRole('button', { name: '返回外观', exact: true }).click()
  await expect(
    page.getByRole('heading', { name: '外观', level: 1 }),
  ).toBeVisible()
  await expect(
    page.getByRole('switch', { name: '粘住便利贴的角' }),
  ).toBeDisabled()
  await page.context().setOffline(false)
})

test('旧浏览器没有 Intl.Segmenter：首页照常打开，「自己写」能写能存', async ({
  page,
}, testInfo) => {
  await page.addInitScript(() => {
    const intl = Intl as unknown as { Segmenter?: unknown }
    delete intl.Segmenter
  })
  await resetPrefs(page, accountAt(testInfo, 'prefsUsers', 14))
  expect(
    await page.evaluate(
      () => typeof (Intl as unknown as { Segmenter?: unknown }).Segmenter,
    ),
  ).toBe('undefined')
  await page.goto('/settings/notifications')
  await expect(
    page.getByRole('heading', { name: '消息提醒', level: 1 }),
  ).toBeVisible()
  const dialog = await openNotificationRow(page, '每日汇总')
  await dialog.getByRole('button', { name: '自己写', exact: true }).click()
  const write = page.getByRole('dialog', { name: '自己写' })
  const textarea = write.locator('textarea')
  await textarea.fill('没有分段器也能保存')
  await write.getByRole('button', { name: '写好了', exact: true }).click()
  await dialog.getByRole('button', { name: '确定', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  await expectServerPrefs(page, {
    notify: { summary: { text: '没有分段器也能保存' } },
  })
  await page.reload()
  await expect(
    page.getByRole('heading', { name: '消息提醒', level: 1 }),
  ).toBeVisible()
  const reopened = await openNotificationRow(page, '每日汇总')
  await expect(reopened.locator('.hd-card')).toContainText(
    '没有分段器也能保存',
  )
})

test('自己写输入：组字不吞字、粘贴不切表情、{备注} 不被吃掉', async ({
  page,
}, testInfo) => {
  await resetPrefs(page, accountAt(testInfo, 'prefsUsers', 15))
  await page.goto('/settings/notifications')
  const dialog = await openNotificationRow(page, '截止日期')
  await dialog.getByRole('button', { name: '自己写', exact: true }).click()
  const write = page.getByRole('dialog', { name: '自己写' })
  const textarea = write.locator('textarea')

  const compose = async (
    start: number,
    pinyin: string,
    commit: string,
    order: 'input-first' | 'end-first',
  ): Promise<void> => {
    await textarea.evaluate(
      (element, args) => {
        const ta = element as HTMLTextAreaElement
        const original = ta.value
        const end = args.start
        const setValue = (value: string): void => {
          const setter = Object.getOwnPropertyDescriptor(
            HTMLTextAreaElement.prototype,
            'value',
          )?.set
          if (setter) setter.call(ta, value)
          else ta.value = value
        }
        ta.focus()
        ta.setSelectionRange(args.start, end)
        ta.dispatchEvent(
          new CompositionEvent('compositionstart', { bubbles: true, data: '' }),
        )
        setValue(
          `${original.slice(0, end)}${args.pinyin}${original.slice(end)}`,
        )
        ta.setSelectionRange(
          args.start + args.pinyin.length,
          args.start + args.pinyin.length,
        )
        ta.dispatchEvent(
          new InputEvent('input', {
            bubbles: true,
            data: args.pinyin,
            inputType: 'insertCompositionText',
            isComposing: true,
          }),
        )
        const finalValue = `${original.slice(0, end)}${args.commit}${original.slice(end)}`
        const dispatchFinalInput = (): void => {
          setValue(finalValue)
          ta.setSelectionRange(
            args.start + args.commit.length,
            args.start + args.commit.length,
          )
          ta.dispatchEvent(
            new InputEvent('input', {
              bubbles: true,
              data: args.commit,
              inputType: 'insertCompositionText',
              isComposing: true,
            }),
          )
        }
        if (args.order === 'input-first') {
          dispatchFinalInput()
          ta.dispatchEvent(
            new CompositionEvent('compositionend', {
              bubbles: true,
              data: args.commit,
            }),
          )
        } else {
          setValue(finalValue)
          ta.setSelectionRange(
            args.start + args.commit.length,
            args.start + args.commit.length,
          )
          ta.dispatchEvent(
            new CompositionEvent('compositionend', {
              bubbles: true,
              data: args.commit,
            }),
          )
          ta.dispatchEvent(
            new InputEvent('input', {
              bubbles: true,
              data: args.commit,
              inputType: 'insertText',
              isComposing: false,
            }),
          )
        }
      },
      { start, pinyin, commit, order },
    )
  }

  // 40 字加 {备注}，光标在中间打拼音选「你」：原来的内容一个不少。
  await textarea.fill('a'.repeat(40))
  await write.getByRole('button', { name: '＋ 备注', exact: true }).click()
  await expect(textarea).toHaveValue(`${'a'.repeat(40)}{备注}`)
  await compose(20, 'ni', '你', 'input-first')
  await expect(textarea).toHaveValue(`${'a'.repeat(40)}{备注}`)
  expect(
    await textarea.evaluate((element) => {
      const ta = element as HTMLTextAreaElement
      return { start: ta.selectionStart, end: ta.selectionEnd }
    }),
  ).toEqual({ start: 20, end: 20 })

  // 39 字加拼音选「张」：正好 40 字，能写进去。
  await textarea.fill('a'.repeat(39))
  await write.getByRole('button', { name: '＋ 备注', exact: true }).click()
  await compose(39, 'zhang', '张', 'end-first')
  await expect(textarea).toHaveValue(`${'a'.repeat(39)}张{备注}`)

  // 粘贴 39 字加一个表情：表情不切成半个。
  await textarea.fill('')
  await textarea.focus()
  await page.keyboard.insertText(`${'a'.repeat(39)}😀`)
  await expect(textarea).toHaveValue('a'.repeat(39))

  // 粘贴到一半满：只截粘进来的那段，后面的原来的字不动，光标停在新内容后。
  await textarea.fill(`${'a'.repeat(10)}${'b'.repeat(10)}`)
  await textarea.evaluate((element) => {
    const ta = element as HTMLTextAreaElement
    ta.focus()
    ta.setSelectionRange(10, 10)
  })
  await page.keyboard.insertText('c'.repeat(30))
  await expect(textarea).toHaveValue(
    `${'a'.repeat(10)}${'c'.repeat(20)}${'b'.repeat(10)}`,
  )
  expect(
    await textarea.evaluate((element) => {
      const ta = element as HTMLTextAreaElement
      return { start: ta.selectionStart, end: ta.selectionEnd }
    }),
  ).toEqual({ start: 30, end: 30 })

  const select = async (start: number, end = start): Promise<void> => {
    await textarea.evaluate(
      (element, range) => {
        const ta = element as HTMLTextAreaElement
        ta.focus()
        ta.setSelectionRange(range.start, range.end)
      },
      { start, end },
    )
  }
  const caret = async (): Promise<{ start: number; end: number }> =>
    textarea.evaluate((element) => {
      const ta = element as HTMLTextAreaElement
      return { start: ta.selectionStart, end: ta.selectionEnd }
    })

  // 光标点进 {备注}、{名字} 里打字、粘贴、回车，都放到整个记号后面。
  await textarea.fill('记得{备注}')
  await select(3)
  await page.keyboard.insertText('你')
  await expect(textarea).toHaveValue('记得{备注}你')
  expect(await caret()).toEqual({ start: 7, end: 7 })

  await textarea.fill('记得{名字}交')
  await select(4)
  await page.keyboard.type('x')
  await expect(textarea).toHaveValue('记得{名字}x交')
  expect(await caret()).toEqual({ start: 7, end: 7 })

  await textarea.fill('记得{备注}')
  await select(3)
  await page.keyboard.press('Enter')
  await expect(textarea).toHaveValue('记得{备注}\n')
  expect(await caret()).toEqual({ start: 7, end: 7 })

  // 选中一段正好切到记号一半：整个记号一起换掉。
  await textarea.fill('记得{名字}交')
  await select(3, 5)
  await page.keyboard.insertText('你')
  await expect(textarea).toHaveValue('记得你交')

  // 组字选字时先不抢着改文字，选好字以后放到记号后面；两种事件先后都对。
  await textarea.fill('记得{名字}交')
  await compose(3, 'ni', '你', 'input-first')
  await expect(textarea).toHaveValue('记得{名字}你交')
  expect(await caret()).toEqual({ start: 7, end: 7 })
  await textarea.fill('记得{备注}交')
  await compose(3, 'hao', '好', 'end-first')
  await expect(textarea).toHaveValue('记得{备注}好交')

  // 删除键碰到记号：光标在里面、紧贴在后面/前面，一次删掉整个记号，光标停在原处。
  const checkDelete = async (
    value: string,
    position: number,
    key: 'Backspace' | 'Delete',
    expectedCaret: number,
  ): Promise<void> => {
    await textarea.fill(value)
    await select(position)
    await page.keyboard.press(key)
    await expect(textarea).toHaveValue('abcd')
    expect(await caret()).toEqual({ start: expectedCaret, end: expectedCaret })
  }
  await checkDelete('ab{备注}cd', 6, 'Backspace', 2)
  await checkDelete('ab{备注}cd', 3, 'Backspace', 2)
  await checkDelete('ab{备注}cd', 2, 'Delete', 2)
  await checkDelete('ab{备注}cd', 3, 'Delete', 2)

  // 只认这个输入框认得的记号；用户自己打的别的大括号当普通字。
  await textarea.fill('ab{自定}cd')
  await select(4)
  await page.keyboard.insertText('你')
  await expect(textarea).toHaveValue('ab{自你定}cd')
  await textarea.fill('ab{自定}cd')
  await select(5)
  await page.keyboard.press('Backspace')
  await expect(textarea).toHaveValue('ab{自}cd')

  // 撤销不出错：记号还在，值不乱。
  await textarea.fill('记得{备注}')
  await select(3)
  await page.keyboard.type('x')
  await expect(textarea).toHaveValue('记得{备注}x')
  await page.keyboard.press('Control+z')
  await expect(textarea).not.toHaveValue(/{[^}]*x/)
})

test('自己写换行：回车换行、示例跟着换、5 行上限、粘贴 6 行、输入法回车、保存刷新、320 宽键盘', async ({
  page,
}, testInfo) => {
  await resetPrefs(page, accountAt(testInfo, 'prefsUsers', 16))
  await page.goto('/settings/notifications')
  const dialog = await openNotificationRow(page, '每日汇总')
  await dialog.getByRole('button', { name: '自己写', exact: true }).click()
  const write = page.getByRole('dialog', { name: '自己写' })
  const textarea = write.locator('textarea')
  const preview = write.locator('.hd-card p.hd-text-body')

  // 按回车就换行；示例跟着分行显示，开头和第一行在一起。
  await textarea.fill('')
  await textarea.focus()
  await page.keyboard.insertText('第一行')
  await page.keyboard.press('Enter')
  await page.keyboard.insertText('第二行')
  await expect(textarea).toHaveValue('第一行\n第二行')
  expect((await preview.innerText()).split('\n')).toEqual([
    '第一行',
    '第二行',
  ])

  // 用户自己打的空行也看得到，连续空行整理成一行。
  await textarea.fill('第一行\n\n\n第二行')
  await expect(textarea).toHaveValue('第一行\n\n\n第二行')
  expect((await preview.innerText()).split('\n')).toEqual([
    '第一行',
    '',
    '第二行',
  ])

  // 第 5 行再按回车没有反应。
  await textarea.fill('一\n二\n三\n四\n五')
  await textarea.focus()
  await textarea.evaluate((element) => {
    const ta = element as HTMLTextAreaElement
    ta.setSelectionRange(ta.value.length, ta.value.length)
  })
  await page.keyboard.press('Enter')
  await expect(textarea).toHaveValue('一\n二\n三\n四\n五')

  // 粘贴 6 行只留前 5 行。
  await textarea.fill('')
  await textarea.focus()
  await page.keyboard.insertText('1\n2\n3\n4\n5\n6')
  await expect(textarea).toHaveValue('1\n2\n3\n4\n5')

  // 输入法选字时按回车：交给输入法，不多出一行。
  await textarea.fill('第一行')
  await textarea.focus()
  const prevented = await textarea.evaluate((element) => {
    const ta = element as HTMLTextAreaElement
    ta.setSelectionRange(ta.value.length, ta.value.length)
    ta.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }))
    const setter = Object.getOwnPropertyDescriptor(
      HTMLTextAreaElement.prototype,
      'value',
    )?.set
    setter?.call(ta, '第一行ni')
    ta.setSelectionRange(ta.value.length, ta.value.length)
    ta.dispatchEvent(
      new InputEvent('input', {
        bubbles: true,
        data: 'ni',
        inputType: 'insertCompositionText',
        isComposing: true,
      }),
    )
    const enter = new KeyboardEvent('keydown', {
      key: 'Enter',
      bubbles: true,
      cancelable: true,
    })
    Object.defineProperty(enter, 'isComposing', { value: true })
    Object.defineProperty(enter, 'keyCode', { value: 229 })
    ta.dispatchEvent(enter)
    return enter.defaultPrevented
  })
  expect(prevented).toBe(false)
  await textarea.evaluate((element) => {
    const ta = element as HTMLTextAreaElement
    const setter = Object.getOwnPropertyDescriptor(
      HTMLTextAreaElement.prototype,
      'value',
    )?.set
    setter?.call(ta, '第一行你')
    ta.setSelectionRange(ta.value.length, ta.value.length)
    ta.dispatchEvent(
      new CompositionEvent('compositionend', { bubbles: true, data: '你' }),
    )
    ta.dispatchEvent(
      new InputEvent('input', {
        bubbles: true,
        data: '你',
        inputType: 'insertText',
        isComposing: false,
      }),
    )
  })
  await expect(textarea).toHaveValue('第一行你')

  // 存好、刷新、再打开：文字和空行都还在。
  await textarea.fill('第一行\n\n第二行')
  await write.getByRole('button', { name: '写好了', exact: true }).click()
  await expect(write).toHaveCount(0)
  expect(
    (await dialog.locator('.hd-card p.hd-text-body').innerText()).split('\n'),
  ).toEqual(['第一行', '', '第二行'])
  await dialog.getByRole('button', { name: '确定', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  await expectServerPrefs(page, {
    notify: { summary: { text: '第一行\n\n第二行' } },
  })
  await page.reload()
  await expect(
    page.getByRole('heading', { name: '消息提醒', level: 1 }),
  ).toBeVisible()
  const reopened = await openNotificationRow(page, '每日汇总')
  expect(
    (
      await reopened.locator('.hd-card p.hd-text-body').innerText()
    ).split('\n'),
  ).toEqual(['第一行', '', '第二行'])
  await reopened.getByRole('button', { name: '自己写', exact: true }).click()
  const reopenedWrite = page.getByRole('dialog', { name: '自己写' })
  await expect(reopenedWrite.locator('textarea')).toHaveValue(
    '第一行\n\n第二行',
  )

  // 320 宽、125% 字号、键盘弹出时「写好了」够得到。
  await page.setViewportSize({ width: 320, height: 568 })
  await page.evaluate(() => {
    document.documentElement.style.fontSize = '125%'
  })
  await page.setViewportSize({ width: 320, height: 340 })
  const done = reopenedWrite.getByRole('button', {
    name: '写好了',
    exact: true,
  })
  await done.scrollIntoViewIfNeeded()
  const box = await done.boundingBox()
  const viewport = page.viewportSize()
  expect(box).not.toBeNull()
  expect(viewport).not.toBeNull()
  expect(box!.y).toBeGreaterThanOrEqual(-1)
  expect(box!.y + box!.height).toBeLessThanOrEqual(viewport!.height + 1)
  expect(box!.x).toBeGreaterThanOrEqual(-1)
  expect(box!.x + box!.width).toBeLessThanOrEqual(viewport!.width + 1)
  const overflow = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }))
  expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.clientWidth)
  await done.click()
  await expect(reopenedWrite).toHaveCount(0)
})

test('加载失败能重试；360 宽和 125% 字号浅色、夜间都不横向溢出', async ({
  page,
}, testInfo) => {
  await resetPrefs(page, accountAt(testInfo, 'prefsUsers', 7))

  let failGet = true
  let holdNext = false
  let releaseHeld: () => void = () => undefined
  let heldArrivedResolve: (() => void) | null = null
  const heldArrived = new Promise<void>((resolve) => {
    heldArrivedResolve = resolve
  })
  await page.route('**/api/prefs', async (route) => {
    if (route.request().method() !== 'GET') {
      await route.continue()
      return
    }
    if (failGet) {
      await route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: '{"error":{"code":"INTERNAL","message":"服务器开小差了，请稍后再试"}}',
      })
      return
    }
    if (holdNext) {
      holdNext = false
      heldArrivedResolve?.()
      await new Promise<void>((resolve) => {
        releaseHeld = resolve
      })
    }
    await route.continue()
  })
  await page.goto('/settings/notifications')
  await expect(page.getByText('加载失败，请稍后重试')).toBeVisible()
  failGet = false
  holdNext = true
  await page.getByRole('button', { name: '重试', exact: true }).click()
  await heldArrived
  await expect(page.locator('.hd-skeleton').first()).toBeVisible()
  releaseHeld()
  await expect(
    page.getByRole('heading', { name: '消息提醒', level: 1 }),
  ).toBeVisible()
  await expect(notificationRow(page, '每日汇总')).toContainText('07:30')
  await page.unroute('**/api/prefs')

  const checkPagesAt = async (width: number): Promise<void> => {
    await page.setViewportSize({ width, height: 780 })
    await page.goto('/settings/done-place')
    await expect(
      page.getByRole('heading', { name: '做完以后', level: 1 }),
    ).toBeVisible()
    await page.evaluate(() => {
      document.documentElement.style.fontSize = '125%'
    })
    await expectNoHorizontalOverflow(page)
    await page.getByRole('button', { name: '预览打卡横线' }).click()
    const dialog = page.getByRole('dialog', { name: '打卡横线' })
    await expect(dialog).toBeVisible()
    const dialogMetrics = await dialog.evaluate((element) => ({
      scrollWidth: element.scrollWidth,
      clientWidth: element.clientWidth,
    }))
    expect(dialogMetrics.scrollWidth).toBeLessThanOrEqual(
      dialogMetrics.clientWidth + 1,
    )
    await dialog.getByRole('button', { name: '好了', exact: true }).click()
    await page.goto('/settings/notifications')
    await expect(notificationRow(page, '每日汇总')).toBeVisible()
    await page.evaluate(() => {
      document.documentElement.style.fontSize = '125%'
    })
    await expectNoHorizontalOverflow(page)
  }

  for (const width of [320, 360, 390]) {
    await checkPagesAt(width)
  }

  await page.goto('/settings/colors')
  await page.evaluate(() => {
    document.documentElement.style.fontSize = '125%'
  })
  await page
    .getByRole('radiogroup', { name: '底色' })
    .getByRole('radio', { name: '夜间手账' })
    .click()
  await expect(page.locator('html')).toHaveAttribute('data-paper', 'dark')
  await expectNoHorizontalOverflow(page)
  await page.goto('/settings/notifications')
  await expect(notificationRow(page, '每日汇总')).toBeVisible()
  await page.evaluate(() => {
    document.documentElement.style.fontSize = '125%'
  })
  await expectNoHorizontalOverflow(page)
})

test('换人后甲的请求迟到 401 不会把乙踢回登录页', async ({
  page,
}, testInfo) => {
  const userA = accountAt(testInfo, 'prefsUsers', 8)
  const userB = accountAt(testInfo, 'migrateUsers', 6)
  await loginWith(page, userA)
  await page.goto('/settings/colors')
  await expect(
    page.getByRole('heading', { name: '颜色', level: 1 }),
  ).toBeVisible()

  let releasePatch: (() => void) | null = null
  let seenPatch: (() => void) | null = null
  let holdPatch = true
  const patchSeen = new Promise<void>((resolve) => {
    seenPatch = resolve
  })
  await page.route('**/api/prefs', async (route) => {
    if (route.request().method() !== 'PATCH') {
      await route.continue()
      return
    }
    if (!holdPatch) {
      await route.continue()
      return
    }
    holdPatch = false
    seenPatch?.()
    await new Promise<void>((resolve) => {
      releasePatch = resolve
    })
    await route.fulfill({
      status: 401,
      headers: {
        'content-type': 'application/json',
        // 和 worker/middleware.ts 里 clearSessionCookie 清 Cookie 的那一行一致。
        'set-cookie': 'xrz_session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0',
      },
      body: '{"error":{"code":"UNAUTHORIZED","message":"请先登录"}}',
    })
  })

  await page
    .getByRole('radiogroup', { name: '马克笔' })
    .getByRole('radio', { name: '粉' })
    .click()
  await patchSeen
  await mockSetupNotNeeded(page)
  await logoutViaUiWithoutReload(page)
  await loginInPlace(page, userB)
  await openAppearanceInApp(page)
  const cookiesB = await page.context().cookies()
  const cookieB = cookiesB.find((cookie) => cookie.name === 'xrz_session')
  expect(cookieB?.value).toBeTruthy()
  const cookieBValue = cookieB?.value ?? ''

  expect(releasePatch).not.toBeNull()
  const lateResponse = page.waitForResponse(
    (response) =>
      response.url().includes('/api/prefs') &&
      response.request().method() === 'PATCH',
    { timeout: 800 },
  )
  ;(releasePatch as unknown as () => void)()
  await lateResponse.catch(() => null)
  await waitUiTurn(page)

  const bPatchResponse = page.waitForResponse(
    (response) =>
      response.url().includes('/api/prefs') &&
      response.request().method() === 'PATCH',
  )
  await page
    .getByRole('radiogroup', { name: '马克笔' })
    .getByRole('radio', { name: '绿' })
    .click()
  expect((await bPatchResponse).status()).toBe(200)
  await expect(page).toHaveURL(/\/settings\/colors$/)
  await expect(page.getByText('登录已过期，请重新登录')).toHaveCount(0)
  await expectServerPrefs(page, {
    theme: { v: 1, marker: 'green', base: 'system' },
  })
  const cookiesAfter = await page.context().cookies()
  expect(
    cookiesAfter.find((cookie) => cookie.name === 'xrz_session')?.value,
  ).toBe(cookieBValue)
  await page.unroute('**/api/prefs')
})

test('同一次登录里的请求返回 401 仍然回登录页并提示登录已过期', async ({
  page,
}, testInfo) => {
  await loginWith(page, accountAt(testInfo, 'prefsUsers', 9))
  await page.goto('/settings/colors')
  await expect(
    page.getByRole('heading', { name: '颜色', level: 1 }),
  ).toBeVisible()
  await page.route('**/api/prefs', async (route) => {
    if (route.request().method() !== 'PATCH') {
      await route.continue()
      return
    }
    await route.fulfill({
      status: 401,
      contentType: 'application/json',
      body: '{"error":{"code":"UNAUTHORIZED","message":"请先登录"}}',
    })
  })
  await mockSetupNotNeeded(page)
  await page
    .getByRole('radiogroup', { name: '马克笔' })
    .getByRole('radio', { name: '粉' })
    .click()
  await expect(page).toHaveURL(/\/login$/)
  await expect(page.locator('.hd-alert[data-tone="info"]')).toContainText(
    '登录已过期，请重新登录',
  )
})

test('退出登录的请求不会被自己中断：退出后 Cookie 清掉，旧会话失效', async ({
  page,
}, testInfo) => {
  const user = accountAt(testInfo, 'prefsUsers', 10)
  await loginWith(page, user)
  const cookies = await page.context().cookies()
  const oldToken = cookies.find((cookie) => cookie.name === 'xrz_session')?.value
  expect(oldToken).toBeTruthy()

  let logoutStatus = 0
  page.on('response', (response) => {
    if (response.url().endsWith('/api/auth/logout')) {
      logoutStatus = response.status()
    }
  })
  await mockSetupNotNeeded(page)
  await logoutViaUiWithoutReload(page)

  await expect
    .poll(async () => logoutStatus)
    .toBe(200)
  const after = await page.context().cookies()
  expect(after.find((cookie) => cookie.name === 'xrz_session')).toBeUndefined()

  const baseURL = testInfo.project.use.baseURL ?? ''
  const apiContext = await request.newContext({ baseURL })
  const meRes = await apiContext.get('/api/auth/me', {
    headers: { cookie: `xrz_session=${oldToken ?? ''}` },
  })
  expect(meRes.status()).toBe(401)
  await apiContext.dispose()
})

test('弹窗里存常用时间失败：弹窗开着显示行内提示，关掉弹窗后才弹提示条', async ({
  page,
}, testInfo) => {
  await resetPrefs(page, accountAt(testInfo, 'prefsUsers', 11))
  await page.goto('/settings/notifications')
  await expect(
    page.getByRole('heading', { name: '消息提醒', level: 1 }),
  ).toBeVisible()

  let failNext = false
  let releaseFailure: (() => void) | null = null
  let seenPatch: (() => void) | null = null
  await page.route('**/api/prefs', async (route) => {
    if (route.request().method() !== 'PATCH' || !failNext) {
      await route.continue()
      return
    }
    failNext = false
    seenPatch?.()
    await new Promise<void>((resolve) => {
      releaseFailure = resolve
    })
    await route.fulfill({
      status: 500,
      contentType: 'application/json',
      body: '{"error":{"code":"INTERNAL","message":"服务器开小差了，请稍后再试"}}',
    })
  })
  const primeFailure = (): { seen: Promise<void>; release: () => void } => {
    failNext = true
    releaseFailure = null
    const seen = new Promise<void>((resolve) => {
      seenPatch = resolve
    })
    return {
      seen,
      release: () => {
        expect(releaseFailure).not.toBeNull()
        releaseFailure?.()
      },
    }
  }

  const dialog = await openNotificationRow(page, '每日汇总')
  const firstFailure = primeFailure()
  await dialog.getByRole('button', { name: '＋ 自定义', exact: true }).click()
  await dialog
    .getByRole('button', { name: '存 07:30', exact: true })
    .click()
  await firstFailure.seen
  firstFailure.release()
  const errorLine = dialog
    .getByRole('alert')
    .filter({ hasText: '没存上，已经改回来了' })
  await expect(errorLine).toBeVisible()
  await expect(errorLine.locator('svg')).toHaveCount(1)
  await expect(errorLine).toBeInViewport()
  expect(
    await errorLine.evaluate((element) => {
      const rect = element.getBoundingClientRect()
      const top = document.elementFromPoint(
        rect.left + rect.width / 2,
        rect.top + rect.height / 2,
      )
      return top === null || !(element === top || element.contains(top))
    }),
  ).toBe(false)
  await expect(page.locator('.hd-toast')).toHaveCount(0)
  const position = await dialog.evaluate((sheet) => {
    const quick = sheet.querySelector('.hd-quick')!.getBoundingClientRect()
    const error = sheet.querySelector('.hd-field__error')!.getBoundingClientRect()
    const wheels = sheet.querySelector('.hd-wheels')!.getBoundingClientRect()
    return {
      belowQuick: error.top >= quick.bottom - 1,
      aboveWheels: error.bottom <= wheels.top + 1,
    }
  })
  expect(position).toEqual({ belowQuick: true, aboveWheels: true })
  await expect(
    dialog.locator('.hd-quick').getByRole('button', { name: '07:30', exact: true }),
  ).toHaveCount(0)

  await dialog.getByRole('button', { name: '＋ 自定义', exact: true }).click()
  await expect(errorLine).toBeVisible()
  await dialog
    .getByRole('button', { name: '存 07:30', exact: true })
    .click()
  await expect(errorLine).toHaveCount(0)
  await expect(
    dialog.locator('.hd-quick').getByRole('button', { name: '07:30', exact: true }),
  ).toBeVisible()
  await dialog.getByRole('button', { name: '取消', exact: true }).click()
  await expect(dialog).toHaveCount(0)

  // 关掉弹窗后才失败：照旧弹提示条。
  const reopened = await openNotificationRow(page, '每日汇总')
  await reopened.getByRole('button', { name: '＋ 自定义', exact: true }).click()
  const secondFailure = primeFailure()
  await reopened
    .getByRole('button', { name: '删除 07:30', exact: true })
    .click()
  await secondFailure.seen
  await reopened.getByRole('button', { name: '取消', exact: true }).click()
  await expect(reopened).toHaveCount(0)
  secondFailure.release()
  await expect(page.locator('.hd-toast')).toContainText('没存上，已经改回来了')
  await expect(page.locator('.hd-field__error')).toHaveCount(0)
})

test('弹窗里存常用时间失败：换了或重开弹窗都不显示红字，关掉弹窗后提示条才出现并留在屏幕里', async ({
  page,
}, testInfo) => {
  await resetPrefs(page, accountAt(testInfo, 'prefsUsers', 12))
  await page.goto('/settings/notifications')
  await expect(
    page.getByRole('heading', { name: '消息提醒', level: 1 }),
  ).toBeVisible()

  let failNext = false
  let releaseFailure: (() => void) | null = null
  let seenPatch: (() => void) | null = null
  await page.route('**/api/prefs', async (route) => {
    if (route.request().method() !== 'PATCH' || !failNext) {
      await route.continue()
      return
    }
    failNext = false
    seenPatch?.()
    await new Promise<void>((resolve) => {
      releaseFailure = resolve
    })
    await route.fulfill({
      status: 500,
      contentType: 'application/json',
      body: '{"error":{"code":"INTERNAL","message":"服务器开小差了，请稍后再试"}}',
    })
  })
  const primeFailure = (): {
    seen: Promise<void>
    response: Promise<unknown>
    release: () => void
  } => {
    failNext = true
    releaseFailure = null
    const seen = new Promise<void>((resolve) => {
      seenPatch = resolve
    })
    const response = page.waitForResponse(
      (candidate) =>
        candidate.url().includes('/api/prefs') &&
        candidate.request().method() === 'PATCH' &&
        candidate.status() === 500,
    )
    return {
      seen,
      response,
      release: () => {
        expect(releaseFailure).not.toBeNull()
        releaseFailure?.()
      },
    }
  }
  const dismissToast = async (): Promise<void> => {
    await page.locator('.hd-toast').getByRole('button', { name: '知道了' }).click()
    await expect(page.locator('.hd-toast')).toHaveCount(0)
  }

  // 换开特殊日子。
  const summary = await openNotificationRow(page, '每日汇总')
  const firstFailure = primeFailure()
  await summary.getByRole('button', { name: '＋ 自定义', exact: true }).click()
  await summary
    .getByRole('button', { name: '存 07:30', exact: true })
    .click()
  await firstFailure.seen
  await summary.getByRole('button', { name: '取消', exact: true }).click()
  await expect(summary).toHaveCount(0)
  const period = await openNotificationRow(page, '特殊日子')
  firstFailure.release()
  await firstFailure.response
  await waitUiTurn(page)
  await expect(page.locator('.hd-field__error')).toHaveCount(0)
  await expect(page.locator('.hd-toast')).toHaveCount(0)
  // 弹窗还开着时等超过提示条时长，确认没有在看不见的时候把时间走完。
  await page.waitForTimeout(5200)
  await expect(page.locator('.hd-toast')).toHaveCount(0)
  await period.getByRole('button', { name: '取消', exact: true }).click()
  await expect(period).toHaveCount(0)
  const firstToast = await expectToastVisibleInScreen(page)
  await page.waitForTimeout(300)
  await expect(firstToast).toBeVisible()
  await dismissToast()

  // 换开截止日期：里面没有红字。
  const summaryAgain = await openNotificationRow(page, '每日汇总')
  const secondFailure = primeFailure()
  await summaryAgain
    .getByRole('button', { name: '＋ 自定义', exact: true })
    .click()
  await summaryAgain
    .getByRole('button', { name: '存 07:30', exact: true })
    .click()
  await secondFailure.seen
  await summaryAgain.getByRole('button', { name: '取消', exact: true }).click()
  await expect(summaryAgain).toHaveCount(0)
  const deadline = await openNotificationRow(page, '截止日期')
  secondFailure.release()
  await secondFailure.response
  await waitUiTurn(page)
  await expect(deadline.locator('.hd-field__error')).toHaveCount(0)
  await expect(deadline.getByText('没存上，已经改回来了')).toHaveCount(0)
  await expect(page.locator('.hd-toast')).toHaveCount(0)
  await deadline.getByRole('button', { name: '取消', exact: true }).click()
  await expect(deadline).toHaveCount(0)
  const secondToast = await expectToastVisibleInScreen(page)
  await page.waitForTimeout(300)
  await expect(secondToast).toBeVisible()
  await dismissToast()

  // 关掉再打开每日汇总：也算另一次打开的弹窗，里面没有红字。
  const summaryReopenSource = await openNotificationRow(page, '每日汇总')
  const thirdFailure = primeFailure()
  await summaryReopenSource
    .getByRole('button', { name: '＋ 自定义', exact: true })
    .click()
  await summaryReopenSource
    .getByRole('button', { name: '存 07:30', exact: true })
    .click()
  await thirdFailure.seen
  await summaryReopenSource
    .getByRole('button', { name: '取消', exact: true })
    .click()
  await expect(summaryReopenSource).toHaveCount(0)
  const summaryReopened = await openNotificationRow(page, '每日汇总')
  thirdFailure.release()
  await thirdFailure.response
  await waitUiTurn(page)
  await expect(summaryReopened.locator('.hd-field__error')).toHaveCount(0)
  await expect(
    summaryReopened.getByText('没存上，已经改回来了'),
  ).toHaveCount(0)
  await expect(page.locator('.hd-toast')).toHaveCount(0)
  await summaryReopened.getByRole('button', { name: '取消', exact: true }).click()
  await expect(summaryReopened).toHaveCount(0)
  const thirdToast = await expectToastVisibleInScreen(page)
  await page.waitForTimeout(300)
  await expect(thirdToast).toBeVisible()
  await dismissToast()
  await page.unroute('**/api/prefs')
})

test('登录过期时也写标记：搬失败后甲真过期，不刷新换乙登录是默认值且没替乙保存', async ({
  page,
}, testInfo) => {
  const fresh = accountAt(testInfo, 'migrateUsers', 3)
  const userB = accountAt(testInfo, 'migrateUsers', 7)
  await seedOldPrefs(page)

  let failMigration = true
  let checkingB = false
  const patchesForB: string[] = []
  const migrationResponse = page.waitForResponse(
    (response) =>
      response.url().includes('/api/prefs') &&
      response.request().method() === 'PATCH',
  )
  await page.route('**/api/prefs', async (route) => {
    if (route.request().method() !== 'PATCH') {
      await route.continue()
      return
    }
    if (failMigration) {
      failMigration = false
      await route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: '{"error":{"code":"INTERNAL","message":"服务器开小差了，请稍后再试"}}',
      })
      return
    }
    if (checkingB) patchesForB.push(route.request().postData() ?? '')
    await route.continue()
  })

  await loginWith(page, fresh)
  await migrationResponse
  await waitUiTurn(page)
  await expect(page.locator('html')).toHaveAttribute('data-marker', 'pink')
  await expect(page.locator('html')).toHaveAttribute('data-paper', 'dark')
  await expect(page.locator('.hd-toast')).toHaveCount(0)

  await openAppearanceInApp(page)
  await mockSetupNotNeeded(page)

  // 用另一个请求上下文拿着甲的旧凭证退出，让服务器删掉甲的会话；
  // 浏览器里的旧 Cookie 还在，下一次请求会收到真服务器的 401 和清 Cookie 头。
  const baseURL = testInfo.project.use.baseURL ?? ''
  const cookiesA = await page.context().cookies()
  const sessionA = cookiesA.find((cookie) => cookie.name === 'xrz_session')
  expect(sessionA).toBeDefined()
  const apiContext = await request.newContext({ baseURL })
  const logoutRes = await apiContext.post('/api/auth/logout', {
    headers: {
      origin: baseURL,
      cookie: `xrz_session=${sessionA?.value ?? ''}`,
    },
  })
  expect(logoutRes.ok()).toBe(true)
  await apiContext.dispose()

  await page
    .getByRole('radiogroup', { name: '马克笔' })
    .getByRole('radio', { name: '绿' })
    .click()
  await expect(page).toHaveURL(/\/login$/)
  await expect(page.locator('.hd-alert[data-tone="info"]')).toContainText(
    '登录已过期，请重新登录',
  )

  checkingB = true
  await loginInPlace(page, userB)
  await expect(page.locator('html')).toHaveAttribute('data-marker', 'yellow')
  await expect(page.locator('html')).toHaveAttribute('data-paper', 'light')
  await waitUiTurn(page)
  expect(otherThanTimezoneSync(patchesForB)).toEqual([])
  expect(patchesForB.length).toBeLessThanOrEqual(1)
  await expect.poll(async () => readAuthPrefs(page)).toEqual({
    theme: null,
    effects: null,
  })
  await page.goto('/settings/colors')
  await expect(
    page.getByRole('heading', { name: '颜色', level: 1 }),
  ).toBeVisible()
  await expect(
    page
      .getByRole('radiogroup', { name: '底色' })
      .getByRole('radio', { name: '跟随系统' }),
  ).toBeChecked()
  await expect(
    page
      .getByRole('radiogroup', { name: '马克笔' })
      .getByRole('radio', { name: '黄' }),
  ).toBeChecked()
  await page.unroute('**/api/prefs')
})

test('时区悄悄存：登录后和切回来时只改时区、别的设置不变、断网不发、没存上不打扰', async ({
  browser,
}, testInfo) => {
  const user = accountAt(testInfo, 'prefsUsers', 13)
  const baseURL = testInfo.project.use.baseURL as string

  const contextA = await browser.newContext({ baseURL, timezoneId: 'Asia/Shanghai' })
  const pageA = await contextA.newPage()
  await resetPrefs(pageA, user)
  const customCare = {
    word: '在',
    reply: '收到',
    ten: { enabled: true, at: 9, text: '还有 {几条} 条' },
    nudge: { enabled: false },
  }
  const seedRes = await pageA.evaluate(async (care) => {
    const res = await fetch('/api/prefs', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        notify: {
          summary: { enabled: true, time: '09:15', text: '早起' },
          clawbot: care,
          tz: 'Asia/Shanghai',
        },
      }),
    })
    return res.status
  }, customCare)
  expect(seedRes).toBe(200)
  await contextA.close()

  const contextB = await browser.newContext({
    baseURL,
    timezoneId: 'America/Los_Angeles',
  })
  const pageB = await contextB.newPage()
  const patchBodies: string[] = []
  await pageB.route('**/api/prefs', async (route) => {
    if (route.request().method() === 'PATCH') {
      patchBodies.push(route.request().postData() ?? '')
    }
    await route.continue()
  })
  await loginWith(pageB, user)
  await expect
    .poll(async () => {
      const prefs = await readServerPrefs(pageB)
      return (prefs.notify as { tz?: string }).tz
    })
    .toBe('America/Los_Angeles')
  // 只发一次修改，只带 tz；别的设置一个字不变
  expect(patchBodies).toEqual([
    JSON.stringify({ notify: { tz: 'America/Los_Angeles' } }),
  ])
  await expectServerPrefs(pageB, {
    notify: {
      tz: 'America/Los_Angeles',
      summary: { enabled: true, time: '09:15', text: '【小日子】早起' },
      clawbot: customCare,
    },
  })
  await expect(pageB.locator('.hd-toast')).toHaveCount(0)
  await expect(pageB.getByText('已保存')).toHaveCount(0)

  // 切回来时手机时区变了：只改时区；断网不发，联网后再补
  await pageB.evaluate(() => {
    const original = Intl.DateTimeFormat.prototype.resolvedOptions
    ;(window as unknown as { __fakeTz: string }).__fakeTz = 'Asia/Tokyo'
    Intl.DateTimeFormat.prototype.resolvedOptions = function (
      this: Intl.DateTimeFormat,
    ) {
      const result = original.call(this)
      const fake = (window as unknown as { __fakeTz?: string }).__fakeTz
      return fake ? { ...result, timeZone: fake } : result
    }
  })
  const patchesBefore = patchBodies.length
  await contextB.setOffline(true)
  await pageB.evaluate(() => window.dispatchEvent(new Event('focus')))
  await waitUiTurn(pageB)
  expect(patchBodies.length).toBe(patchesBefore)
  await contextB.setOffline(false)

  await pageB.evaluate(() => window.dispatchEvent(new Event('focus')))
  await expect
    .poll(async () => {
      const prefs = await readServerPrefs(pageB)
      return (prefs.notify as { tz?: string }).tz
    })
    .toBe('Asia/Tokyo')
  expect(patchBodies.length).toBe(patchesBefore + 1)
  expect(patchBodies.at(-1)).toBe(
    JSON.stringify({ notify: { tz: 'Asia/Tokyo' } }),
  )
  const after = await readServerPrefs(pageB)
  expect(after.notify).toMatchObject({
    tz: 'Asia/Tokyo',
    summary: { enabled: true, time: '09:15', text: '【小日子】早起' },
    clawbot: customCare,
  })
  await expect(pageB.locator('.hd-toast')).toHaveCount(0)

  // 没存上不打扰、下次再试
  await pageB.unroute('**/api/prefs')
  let failNext = true
  const retryPatches: string[] = []
  await pageB.route('**/api/prefs', async (route) => {
    if (route.request().method() === 'PATCH' && failNext) {
      failNext = false
      await route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: '{"error":{"code":"INTERNAL","message":"坏了"}}',
      })
      return
    }
    if (route.request().method() === 'PATCH') {
      retryPatches.push(route.request().postData() ?? '')
    }
    await route.continue()
  })
  await pageB.evaluate(() => {
    ;(window as unknown as { __fakeTz: string }).__fakeTz = 'Europe/London'
    window.dispatchEvent(new Event('focus'))
  })
  await waitUiTurn(pageB)
  await expect(pageB.locator('.hd-toast')).toHaveCount(0)
  await pageB.evaluate(() => window.dispatchEvent(new Event('focus')))
  await expect
    .poll(async () => {
      const prefs = await readServerPrefs(pageB)
      return (prefs.notify as { tz?: string }).tz
    })
    .toBe('Europe/London')
  expect(retryPatches).toEqual([
    JSON.stringify({ notify: { tz: 'Europe/London' } }),
  ])
  await pageB.unroute('**/api/prefs')
  await contextB.close()
})

test('开头写在框里：日程课程各改各的、删掉改成别的清空、旧文字自动补、插入按钮各自对', async ({
  page,
}, testInfo) => {
  await resetPrefs(page, accountAt(testInfo, 'migrateUsers', 8))
  await page.goto('/settings/notifications')
  await expect(
    page.getByRole('heading', { name: '消息提醒', level: 1 }),
  ).toBeVisible()

  // 日程小节：截止日期、日程、课程三行，副文字和右边文字照规范。
  await expect(notificationRow(page, '截止日期')).toContainText(
    '提前 1 天 20:00',
  )
  await expect(notificationRow(page, '日程').locator('.hd-row__sub')).toHaveText(
    '提前多久，添加时再选',
  )
  await expect(notificationRow(page, '日程')).toContainText('开')
  await expect(
    notificationRow(page, '课程').locator('.hd-row__sub'),
  ).toHaveText('课表做好以后才会发')
  await expect(notificationRow(page, '课程')).toContainText('开')
  await expect(page.getByText('日程和课程', { exact: true })).toHaveCount(0)

  // 截止日期照旧：提醒我、提前几天、自己写，默认文字带开头。
  const deadlineDialog = await openNotificationRow(page, '截止日期')
  await expect(
    deadlineDialog.getByRole('switch', { name: '提醒我' }),
  ).toBeChecked()
  await expect(
    deadlineDialog
      .getByRole('radiogroup', { name: '提前几天' })
      .getByRole('radio', { name: /天$/ }),
  ).toHaveCount(4)
  await deadlineDialog
    .getByRole('button', { name: '自己写', exact: true })
    .click()
  const deadlineWrite = page.getByRole('dialog', { name: '自己写' })
  await expect(deadlineWrite.locator('textarea')).toHaveValue(
    '【小日子】📌 {几天后}截止：{名字}{备注}',
  )
  await deadlineWrite
    .getByRole('button', { name: '取消', exact: true })
    .click()
  await deadlineDialog
    .getByRole('button', { name: '取消', exact: true })
    .click()

  // 日程：打开就看得到开头，框、预览和示例一致；插入按钮是多久、名字、备注。
  const eventDialog = await openNotificationRow(page, '日程')
  expect(
    (
      await eventDialog.locator('.hd-card p.hd-text-body').innerText()
    ).split('\n'),
  ).toEqual(['【小日子】⏰ 15 分钟后：交材料', '带身份证和两张照片'])
  await eventDialog
    .getByRole('button', { name: '自己写', exact: true })
    .click()
  let write = page.getByRole('dialog', { name: '自己写' })
  let area = write.locator('textarea')
  const preview = write.locator('.hd-card p.hd-text-body')
  await expect(area).toHaveValue('【小日子】⏰ {多久}后：{名字}{备注}')
  expect((await preview.innerText()).split('\n')).toEqual([
    '【小日子】⏰ 15 分钟后：交材料',
    '带身份证和两张照片',
  ])
  const eventChips = write.getByRole('group', { name: '插入会变的内容' })
  await expect(eventChips.getByRole('button')).toHaveCount(3)
  for (const field of ['多久', '名字', '备注']) {
    await expect(
      eventChips.getByRole('button', { name: `＋ ${field}`, exact: true }),
    ).toBeVisible()
  }
  await expect(
    eventChips.getByRole('button', { name: '＋ 地点', exact: true }),
  ).toHaveCount(0)

  // 开头只是普通文字：只删一半不会整块删掉。
  await area.evaluate((element) => {
    const textarea = element as HTMLTextAreaElement
    textarea.focus()
    textarea.setSelectionRange(4, 4)
  })
  await page.keyboard.press('Backspace')
  await expect(area).toHaveValue('【小日】⏰ {多久}后：{名字}{备注}')
  expect((await preview.innerText()).split('\n')).toEqual([
    '【小日】⏰ 15 分钟后：交材料',
    '带身份证和两张照片',
  ])

  // 删掉开头、存好再打开还是没有；插入按钮仍各自正确。
  await area.fill('⏰ {多久}后：{名字}{备注}')
  expect((await preview.innerText()).split('\n')).toEqual([
    '⏰ 15 分钟后：交材料',
    '带身份证和两张照片',
  ])
  await write.getByRole('button', { name: '写好了', exact: true }).click()
  await expect(write).toHaveCount(0)
  expect(
    (
      await eventDialog.locator('.hd-card p.hd-text-body').innerText()
    ).split('\n'),
  ).toEqual(['⏰ 15 分钟后：交材料', '带身份证和两张照片'])
  await eventDialog
    .getByRole('button', { name: '确定', exact: true })
    .click()
  await expect(eventDialog).toHaveCount(0)
  await expectServerPrefs(page, {
    notify: {
      itemReminder: {
        enabled: true,
        text: '⏰ {多久}后：{名字}{备注}',
        full: true,
      },
      course: { enabled: true },
    },
  })

  // 刷新再打开，日程还是没有开头；课程还是默认带开头。
  await page.reload()
  await expect(
    page.getByRole('heading', { name: '消息提醒', level: 1 }),
  ).toBeVisible()
  const reopenedEvent = await openNotificationRow(page, '日程')
  expect(
    (
      await reopenedEvent.locator('.hd-card p.hd-text-body').innerText()
    ).split('\n'),
  ).toEqual(['⏰ 15 分钟后：交材料', '带身份证和两张照片'])
  await reopenedEvent
    .getByRole('button', { name: '自己写', exact: true })
    .click()
  write = page.getByRole('dialog', { name: '自己写' })
  await expect(write.locator('textarea')).toHaveValue(
    '⏰ {多久}后：{名字}{备注}',
  )
  // 换成别的开头，预览跟着改。
  await write.locator('textarea').fill('小本本 ⏰ {多久}后：{名字}{备注}')
  expect(
    (
      await write.locator('.hd-card p.hd-text-body').innerText()
    ).split('\n'),
  ).toEqual(['小本本 ⏰ 15 分钟后：交材料', '带身份证和两张照片'])
  await write.getByRole('button', { name: '写好了', exact: true }).click()
  await reopenedEvent
    .getByRole('button', { name: '确定', exact: true })
    .click()
  await expectServerPrefs(page, {
    notify: {
      itemReminder: {
        enabled: true,
        text: '小本本 ⏰ {多久}后：{名字}{备注}',
        full: true,
      },
      course: { enabled: true },
    },
  })

  // 课程：插入按钮是多久、名字、地点，没有备注；改课程不动日程。
  const courseDialog = await openNotificationRow(page, '课程')
  await expect(
    courseDialog.locator('.hd-card p.hd-text-body'),
  ).toHaveText('【小日子】⏰ 15 分钟后：大学英语 @B205')
  await courseDialog
    .getByRole('button', { name: '自己写', exact: true })
    .click()
  write = page.getByRole('dialog', { name: '自己写' })
  area = write.locator('textarea')
  await expect(area).toHaveValue('【小日子】⏰ {多久}后：{名字} {地点}')
  const courseChips = write.getByRole('group', { name: '插入会变的内容' })
  await expect(courseChips.getByRole('button')).toHaveCount(3)
  for (const field of ['多久', '名字', '地点']) {
    await expect(
      courseChips.getByRole('button', { name: `＋ ${field}`, exact: true }),
    ).toBeVisible()
  }
  await expect(
    courseChips.getByRole('button', { name: '＋ 备注', exact: true }),
  ).toHaveCount(0)
  await area.fill('📚 {名字} {地点}')
  await expect(write.locator('.hd-card p.hd-text-body')).toHaveText(
    '📚 大学英语 @B205',
  )
  await write.getByRole('button', { name: '写好了', exact: true }).click()
  await expect(courseDialog.locator('.hd-card p.hd-text-body')).toHaveText(
    '📚 大学英语 @B205',
  )
  await courseDialog
    .getByRole('button', { name: '确定', exact: true })
    .click()
  await expectServerPrefs(page, {
    notify: {
      course: { enabled: true, text: '📚 {名字} {地点}', full: true },
      itemReminder: {
        enabled: true,
        text: '小本本 ⏰ {多久}后：{名字}{备注}',
        full: true,
      },
    },
  })

  // 刷新后两行各是各的。
  await page.reload()
  await expect(
    page.getByRole('heading', { name: '消息提醒', level: 1 }),
  ).toBeVisible()
  const eventAfter = await openNotificationRow(page, '日程')
  expect(
    (
      await eventAfter.locator('.hd-card p.hd-text-body').innerText()
    ).split('\n'),
  ).toEqual(['小本本 ⏰ 15 分钟后：交材料', '带身份证和两张照片'])
  await eventAfter.getByRole('button', { name: '取消', exact: true }).click()
  const courseAfter = await openNotificationRow(page, '课程')
  await expect(courseAfter.locator('.hd-card p.hd-text-body')).toHaveText(
    '📚 大学英语 @B205',
  )

  // 整框清空等于用回原来的（带开头），日程不受影响。
  await courseAfter
    .getByRole('button', { name: '自己写', exact: true })
    .click()
  write = page.getByRole('dialog', { name: '自己写' })
  await write.locator('textarea').fill('')
  await expect(write.locator('.hd-card p.hd-text-body')).toHaveText(
    '【小日子】⏰ 15 分钟后：大学英语 @B205',
  )
  await write.getByRole('button', { name: '写好了', exact: true }).click()
  await expect(courseAfter.locator('.hd-card p.hd-text-body')).toHaveText(
    '【小日子】⏰ 15 分钟后：大学英语 @B205',
  )
  await courseAfter
    .getByRole('button', { name: '确定', exact: true })
    .click()
  await expect
    .poll(async () => {
      const prefs = (await readServerPrefs(page)) as {
        notify: { course: unknown; itemReminder: unknown }
      }
      return {
        course: prefs.notify.course,
        event: prefs.notify.itemReminder,
      }
    })
    .toEqual({
      course: { enabled: true },
      event: {
        enabled: true,
        text: '小本本 ⏰ {多久}后：{名字}{备注}',
        full: true,
      },
    })

  // 以前存的文字没有开头：打开时自动带上开头。
  const legacyStatus = await page.evaluate(async () => {
    const res = await fetch('/api/prefs', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        notify: {
          habit: {
            enabled: true,
            time: '21:00',
            text: '以前写的 {几个} 个：{习惯}',
          },
        },
      }),
    })
    return res.status
  })
  expect(legacyStatus).toBe(200)
  await page.reload()
  await expect(
    page.getByRole('heading', { name: '消息提醒', level: 1 }),
  ).toBeVisible()
  const legacyDialog = await openNotificationRow(page, '打卡')
  await legacyDialog
    .getByRole('button', { name: '自己写', exact: true })
    .click()
  write = page.getByRole('dialog', { name: '自己写' })
  await expect(write.locator('textarea')).toHaveValue(
    '【小日子】以前写的 {几个} 个：{习惯}',
  )
  await expect(write.locator('.hd-card p.hd-text-body')).toHaveText(
    '【小日子】以前写的 2 个：背单词、刷题',
  )
  await write.getByRole('button', { name: '取消', exact: true }).click()
  await legacyDialog
    .getByRole('button', { name: '取消', exact: true })
    .click()

  // 有开头时换行照框里显示。
  const summaryDialog = await openNotificationRow(page, '每日汇总')
  await summaryDialog
    .getByRole('button', { name: '自己写', exact: true })
    .click()
  write = page.getByRole('dialog', { name: '自己写' })
  await write.locator('textarea').fill('【小日子】第一行\n第二行')
  expect(
    (
      await write.locator('.hd-card p.hd-text-body').innerText()
    ).split('\n'),
  ).toEqual(['【小日子】第一行', '第二行'])
  await write.getByRole('button', { name: '取消', exact: true }).click()
  await summaryDialog
    .getByRole('button', { name: '取消', exact: true })
    .click()
})

test('日程和课程分开存：改一个不动另一个；存到一半断网再打开都不丢', async ({
  page,
}, testInfo) => {
  await resetPrefs(page, accountAt(testInfo, 'migrateUsers', 9))
  await page.goto('/settings/notifications')
  await expect(
    page.getByRole('heading', { name: '消息提醒', level: 1 }),
  ).toBeVisible()

  // 先改日程存好。
  let eventDialog = await openNotificationRow(page, '日程')
  await eventDialog
    .getByRole('button', { name: '自己写', exact: true })
    .click()
  let write = page.getByRole('dialog', { name: '自己写' })
  await write.locator('textarea').fill('日程新字 {名字}{备注}')
  await write.getByRole('button', { name: '写好了', exact: true }).click()
  await eventDialog
    .getByRole('button', { name: '确定', exact: true })
    .click()
  await expectServerPrefs(page, {
    notify: {
      itemReminder: {
        enabled: true,
        text: '日程新字 {名字}{备注}',
        full: true,
      },
      course: { enabled: true },
    },
  })

  // 再改课程时断网：课程弹回原来的，日程没丢。
  await page.route('**/api/prefs', async (route) => {
    if (route.request().method() === 'PATCH') {
      await route.abort('failed')
      return
    }
    await route.continue()
  })
  let courseDialog = await openNotificationRow(page, '课程')
  await courseDialog
    .getByRole('button', { name: '自己写', exact: true })
    .click()
  write = page.getByRole('dialog', { name: '自己写' })
  await write.locator('textarea').fill('课程新字 {名字} {地点}')
  await write.getByRole('button', { name: '写好了', exact: true }).click()
  await courseDialog
    .getByRole('button', { name: '确定', exact: true })
    .click()
  await expect(page.locator('.hd-toast')).toContainText('没存上，已经改回来了')
  await page
    .locator('.hd-toast')
    .getByRole('button', { name: '知道了' })
    .click()
  await page.unroute('**/api/prefs')
  await expectServerPrefs(page, {
    notify: {
      itemReminder: {
        enabled: true,
        text: '日程新字 {名字}{备注}',
        full: true,
      },
      course: { enabled: true },
    },
  })

  // 重新打开：日程是新的，课程还是原来的默认。
  await page.reload()
  await expect(
    page.getByRole('heading', { name: '消息提醒', level: 1 }),
  ).toBeVisible()
  eventDialog = await openNotificationRow(page, '日程')
  expect(
    (
      await eventDialog.locator('.hd-card p.hd-text-body').innerText()
    ).split('\n'),
  ).toEqual(['日程新字 交材料', '带身份证和两张照片'])
  await eventDialog.getByRole('button', { name: '取消', exact: true }).click()
  courseDialog = await openNotificationRow(page, '课程')
  await expect(courseDialog.locator('.hd-card p.hd-text-body')).toHaveText(
    '【小日子】⏰ 15 分钟后：大学英语 @B205',
  )
  await courseDialog.getByRole('button', { name: '取消', exact: true }).click()

  // 课程存好后再断网改日程：课程没丢，日程还是上一次存好的。
  courseDialog = await openNotificationRow(page, '课程')
  await courseDialog
    .getByRole('button', { name: '自己写', exact: true })
    .click()
  write = page.getByRole('dialog', { name: '自己写' })
  await write.locator('textarea').fill('课程新字 {名字} {地点}')
  await write.getByRole('button', { name: '写好了', exact: true }).click()
  await courseDialog
    .getByRole('button', { name: '确定', exact: true })
    .click()
  await expectServerPrefs(page, {
    notify: {
      itemReminder: {
        enabled: true,
        text: '日程新字 {名字}{备注}',
        full: true,
      },
      course: { enabled: true, text: '课程新字 {名字} {地点}', full: true },
    },
  })

  await page.route('**/api/prefs', async (route) => {
    if (route.request().method() === 'PATCH') {
      await route.abort('failed')
      return
    }
    await route.continue()
  })
  eventDialog = await openNotificationRow(page, '日程')
  await eventDialog
    .getByRole('button', { name: '自己写', exact: true })
    .click()
  write = page.getByRole('dialog', { name: '自己写' })
  await write.locator('textarea').fill('日程又改 {名字}{备注}')
  await write.getByRole('button', { name: '写好了', exact: true }).click()
  await eventDialog
    .getByRole('button', { name: '确定', exact: true })
    .click()
  await expect(page.locator('.hd-toast')).toContainText('没存上，已经改回来了')
  await page
    .locator('.hd-toast')
    .getByRole('button', { name: '知道了' })
    .click()
  await page.unroute('**/api/prefs')

  // 再打开两条都还是最后存好的，谁也没盖掉谁。
  await page.reload()
  await expect(
    page.getByRole('heading', { name: '消息提醒', level: 1 }),
  ).toBeVisible()
  eventDialog = await openNotificationRow(page, '日程')
  expect(
    (
      await eventDialog.locator('.hd-card p.hd-text-body').innerText()
    ).split('\n'),
  ).toEqual(['日程新字 交材料', '带身份证和两张照片'])
  await eventDialog.getByRole('button', { name: '取消', exact: true }).click()
  courseDialog = await openNotificationRow(page, '课程')
  await expect(courseDialog.locator('.hd-card p.hd-text-body')).toHaveText(
    '课程新字 大学英语 @B205',
  )
  await courseDialog.getByRole('button', { name: '取消', exact: true }).click()
})
