/// <reference lib="dom" />
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { chromium, expect, test } from '@playwright/test'
import type { BrowserContext, Locator, Page, Worker } from '@playwright/test'

interface CategoryUser {
  username: string
  nickname: string
  password: string
}

interface TestInfoFile {
  categoryUsers: CategoryUser[]
}

interface ChromeTabsApi {
  tabs: {
    query(query: Record<string, never>): Promise<
      Array<{ id?: number; url?: string }>
    >
    goBack(tabId: number): Promise<void>
    get(tabId: number): Promise<{ url?: string }>
  }
}

function readInfo(browserName: string): TestInfoFile {
  const dir = browserName === 'chromium' ? 'chromium' : 'webkit'
  return JSON.parse(
    readFileSync(`.wrangler/e2e/${dir}/test-info.json`, 'utf8'),
  ) as TestInfoFile
}

function userAt(
  info: TestInfoFile,
  repeatIndex: number,
  slot: number,
): CategoryUser {
  const user = info.categoryUsers[slot * 3 + repeatIndex]
  if (!user) throw new Error('预置的分类测试用户不够用')
  return user
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function getTabUrl(sw: Worker, tabId: number): Promise<string> {
  return sw.evaluate(async (id) => {
    const api = (
      globalThis as unknown as {
        chrome: ChromeTabsApi
      }
    ).chrome
    const tab = await api.tabs.get(id)
    return tab.url ?? ''
  }, tabId)
}

/** 通过扩展后台按一次浏览器返回，然后固定等半秒；中间不在页面里执行任何命令。 */
async function pressBack(sw: Worker, tabId: number): Promise<void> {
  await sw.evaluate(async (id) => {
    const api = (
      globalThis as unknown as {
        chrome: ChromeTabsApi
      }
    ).chrome
    await api.tabs.goBack(id)
  }, tabId)
  await sleep(500)
}

interface BackContext {
  context: BrowserContext
  page: Page
  sw: Worker
  tabId: number
}

async function launchBackContext(baseURL: string): Promise<BackContext> {
  const extensionPath = fileURLToPath(
    new URL('./fixtures/back-extension', import.meta.url),
  )
  const context = await chromium.launchPersistentContext('', {
    headless: false,
    baseURL,
    viewport: { width: 390, height: 844 },
    args: [
      '--headless=new',
      '--no-sandbox',
      `--disable-extensions-except=${extensionPath}`,
      `--load-extension=${extensionPath}`,
    ],
  })
  try {
    let [sw] = context.serviceWorkers()
    if (!sw) {
      sw = await context.waitForEvent('serviceworker', { timeout: 15000 })
    }
    const page = context.pages()[0] ?? (await context.newPage())
    const tabId = await sw.evaluate(
      async ({ origin }) => {
        const api = (
          globalThis as unknown as {
            chrome: ChromeTabsApi
          }
        ).chrome
        const tabs = await api.tabs.query({})
        const tab =
          tabs.find((item) => item.url?.startsWith(origin)) ?? tabs[0]
        if (!tab?.id) throw new Error('找不到用于返回键测试的标签页')
        return tab.id
      },
      { origin: baseURL },
    )
    return { context, page, sw, tabId }
  } catch (error) {
    await context.close()
    throw error
  }
}

async function loginApi(
  page: Page,
  baseURL: string,
  user: CategoryUser,
): Promise<void> {
  const statusRes = await page.request.get(`${baseURL}/api/setup/status`)
  expect(statusRes.ok()).toBe(true)
  const origin = new URL(statusRes.url()).origin
  const loginRes = await page.request.post(`${baseURL}/api/auth/login`, {
    headers: { origin },
    data: { username: user.username, password: user.password },
  })
  expect(loginRes.ok(), `登录 ${user.username}`).toBe(true)
}

async function gotoNewCategoryRoute(
  page: Page,
  baseURL: string,
  user: CategoryUser,
): Promise<void> {
  await loginApi(page, baseURL, user)
  await page.goto('/')
  await expect(
    page.getByRole('heading', { name: '今天', level: 1 }),
  ).toBeVisible({ timeout: 15000 })
  await page
    .getByRole('navigation', { name: '主导航' })
    .getByRole('link', { name: '我的', exact: true })
    .click()
  await expect(page).toHaveURL(/\/me$/)
  await expect(
    page.getByRole('heading', { name: '我的', level: 1 }),
  ).toBeVisible()
  await page.getByRole('link', { name: '分类', exact: true }).click()
  await expect(page).toHaveURL(/\/settings\/categories$/)
  await expect(
    page.getByRole('heading', { name: '分类', level: 1 }),
  ).toBeVisible({ timeout: 15000 })
  await expect(page.locator('.hd-card--list .hd-row')).toHaveCount(8, {
    timeout: 15000,
  })
}

function newDialog(page: Page): Locator {
  return page.getByRole('dialog', { name: '新分类' })
}

function sheetByTitle(page: Page, title: string): Locator {
  const escaped = title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return page.locator('.hd-sheet').filter({
    has: page.locator('.hd-sheet__head .hd-text-title', {
      hasText: new RegExp(`^${escaped}$`),
    }),
  })
}

async function waitSheetIn(dialog: Locator): Promise<void> {
  await expect(dialog).toBeVisible()
  await dialog.evaluate(async (element) => {
    await Promise.all(
      element
        .getAnimations()
        .map((animation) => animation.finished.catch(() => undefined)),
    )
  })
}

async function openNewCategory(page: Page): Promise<Locator> {
  await page.getByRole('button', { name: '新分类' }).click()
  const dialog = sheetByTitle(page, '新分类')
  await waitSheetIn(dialog)
  return dialog
}

function pathOf(url: string): string {
  return new URL(url).pathname
}

test('完整 Chromium 没写字按 2 次返回回到「我的」', async ({
  browserName,
  baseURL,
}, testInfo) => {
  test.skip(
    browserName !== 'chromium',
    '只在安卓 Chromium 的完整浏览器里跑',
  )
  if (!baseURL) throw new Error('缺少 baseURL')
  const info = readInfo(browserName)
  const { context, page, sw, tabId } = await launchBackContext(baseURL)
  try {
    await gotoNewCategoryRoute(
      page,
      baseURL,
      userAt(info, testInfo.repeatEachIndex, 40),
    )
    await openNewCategory(page)

    await pressBack(sw, tabId)
    await pressBack(sw, tabId)

    expect(pathOf(await getTabUrl(sw, tabId))).toBe('/me')
    await expect(
      page.getByRole('heading', { name: '我的', level: 1 }),
    ).toBeVisible()
    await expect(newDialog(page)).toHaveCount(0)
  } finally {
    await context.close()
  }
})

for (const presses of [1, 2, 3, 4, 5, 6]) {
  test(`完整 Chromium 写了字按 ${presses} 次返回：不离开分类页、字还在`, async ({
    browserName,
    baseURL,
  }, testInfo) => {
    test.skip(
      browserName !== 'chromium',
      '只在安卓 Chromium 的完整浏览器里跑',
    )
    if (!baseURL) throw new Error('缺少 baseURL')
    const info = readInfo(browserName)
    const { context, page, sw, tabId } = await launchBackContext(baseURL)
    try {
      await gotoNewCategoryRoute(
        page,
        baseURL,
        userAt(info, testInfo.repeatEachIndex, 40 + presses),
      )
      const dialog = await openNewCategory(page)
      const input = dialog.getByLabel('名字', { exact: true })
      await input.fill('兼职')
      const leave = page.getByRole('dialog', { name: '写的不要了？' })

      for (let index = 0; index < presses; index += 1) {
        await pressBack(sw, tabId)
      }

      expect(pathOf(await getTabUrl(sw, tabId))).toBe('/settings/categories')
      await expect(dialog).toBeVisible()
      await expect(input).toHaveValue('兼职')
      if (presses % 2 === 1) {
        await expect(leave).toBeVisible()
      } else {
        await expect(leave).toHaveCount(0)
      }
      await expect(page.locator('.hd-card--list .hd-row')).toHaveCount(8)
      await expect(
        page.locator('h1', { hasText: '分类' }),
      ).toBeVisible()
    } finally {
      await context.close()
    }
  })
}

test('完整 Chromium 正在保存时按 3 次返回弹窗还在', async ({
  browserName,
  baseURL,
}, testInfo) => {
  test.skip(browserName !== 'chromium', '只在安卓 Chromium 的完整浏览器里跑')
  if (!baseURL) throw new Error('缺少 baseURL')
  const info = readInfo(browserName)
  const { context, page, sw, tabId } = await launchBackContext(baseURL)
  try {
    await gotoNewCategoryRoute(
      page,
      baseURL,
      userAt(info, testInfo.repeatEachIndex, 47),
    )
    const dialog = await openNewCategory(page)
    const input = dialog.getByLabel('名字', { exact: true })
    await input.fill('兼职')

    let markStarted!: () => void
    const started = new Promise<void>((resolve) => {
      markStarted = resolve
    })
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    await page.route('**/api/categories', async (route) => {
      if (route.request().method() !== 'POST') {
        await route.continue()
        return
      }
      const response = await route.fetch()
      markStarted()
      await gate
      await route.fulfill({ response })
    })

    await dialog.getByRole('button', { name: '保存', exact: true }).click()
    await started

    await pressBack(sw, tabId)
    await pressBack(sw, tabId)
    await pressBack(sw, tabId)

    expect(pathOf(await getTabUrl(sw, tabId))).toBe('/settings/categories')
    await expect(dialog).toBeVisible()
    await expect(input).toHaveValue('兼职')

    release()
    await expect(dialog).toHaveCount(0)
  } finally {
    await context.close()
  }
})

test('完整 Chromium 按返回关掉弹窗后点一下屏幕再按返回，回到「我的」', async ({
  browserName,
  baseURL,
}, testInfo) => {
  test.skip(browserName !== 'chromium', '只在安卓 Chromium 的完整浏览器里跑')
  if (!baseURL) throw new Error('缺少 baseURL')
  const info = readInfo(browserName)
  const { context, page, sw, tabId } = await launchBackContext(baseURL)
  try {
    await gotoNewCategoryRoute(
      page,
      baseURL,
      userAt(info, testInfo.repeatEachIndex, 48),
    )
    await openNewCategory(page)

    await pressBack(sw, tabId)
    await expect(newDialog(page)).toHaveCount(0)
    await expect(
      page.getByRole('heading', { name: '分类', level: 1 }),
    ).toBeVisible()

    await page.getByRole('heading', { name: '分类', level: 1 }).click()
    await pressBack(sw, tabId)

    expect(pathOf(await getTabUrl(sw, tabId))).toBe('/me')
    await expect(
      page.getByRole('heading', { name: '我的', level: 1 }),
    ).toBeVisible()
  } finally {
    await context.close()
  }
})

test('完整 Chromium 用「取消」关掉弹窗后按 1 次返回，回到「我的」', async ({
  browserName,
  baseURL,
}, testInfo) => {
  test.skip(browserName !== 'chromium', '只在安卓 Chromium 的完整浏览器里跑')
  if (!baseURL) throw new Error('缺少 baseURL')
  const info = readInfo(browserName)
  const { context, page, sw, tabId } = await launchBackContext(baseURL)
  try {
    await gotoNewCategoryRoute(
      page,
      baseURL,
      userAt(info, testInfo.repeatEachIndex, 49),
    )
    const dialog = await openNewCategory(page)
    await dialog.getByRole('button', { name: '取消', exact: true }).click()
    await expect(dialog).toHaveCount(0)

    await pressBack(sw, tabId)

    expect(pathOf(await getTabUrl(sw, tabId))).toBe('/me')
    await expect(
      page.getByRole('heading', { name: '我的', level: 1 }),
    ).toBeVisible()
  } finally {
    await context.close()
  }
})

test('完整 Chromium 按过返回后碰一下屏幕，记录又补满 6 条', async ({
  browserName,
  baseURL,
}, testInfo) => {
  test.skip(browserName !== 'chromium', '只在安卓 Chromium 的完整浏览器里跑')
  if (!baseURL) throw new Error('缺少 baseURL')
  const info = readInfo(browserName)
  const { context, page, sw, tabId } = await launchBackContext(baseURL)
  try {
    await gotoNewCategoryRoute(
      page,
      baseURL,
      userAt(info, testInfo.repeatEachIndex, 51),
    )
    const dialog = await openNewCategory(page)
    const input = dialog.getByLabel('名字', { exact: true })
    await input.fill('兼职')
    const leave = page.getByRole('dialog', { name: '写的不要了？' })

    // 先用掉两条记录：第 1 次出询问，第 2 次关掉询问，主弹窗还在。
    await pressBack(sw, tabId)
    await pressBack(sw, tabId)
    await expect(leave).toHaveCount(0)
    await expect(dialog).toBeVisible()

    // 点一下输入框（用户碰了屏幕），应该把记录补满到 6 条。
    await input.click()
    for (let index = 0; index < 6; index += 1) {
      await pressBack(sw, tabId)
    }

    expect(pathOf(await getTabUrl(sw, tabId))).toBe('/settings/categories')
    await expect(dialog).toBeVisible()
    await expect(input).toHaveValue('兼职')
    await expect(leave).toHaveCount(0)
  } finally {
    await context.close()
  }
})

test('完整 Chromium 点开一天再进年历：返回回月历，再返回才离开日历', async ({
  browserName,
  baseURL,
}, testInfo) => {
  test.skip(browserName !== 'chromium', '只在安卓 Chromium 的完整浏览器里跑')
  if (!baseURL) throw new Error('缺少 baseURL')
  const info = readInfo(browserName)
  const { context, page, sw, tabId } = await launchBackContext(baseURL)
  try {
    await loginApi(page, baseURL, userAt(info, testInfo.repeatEachIndex, 50))
    await page.goto('/')
    await expect(
      page.getByRole('heading', { name: '今天', level: 1 }),
    ).toBeVisible({ timeout: 15000 })
    await page
      .getByRole('navigation', { name: '主导航' })
      .getByRole('link', { name: '日历', exact: true })
      .click()
    await expect(page).toHaveURL(/\/calendar$/)
    await expect(
      page.getByRole('heading', { name: /^\d+月$/, level: 1 }),
    ).toBeVisible({ timeout: 15000 })

    const todayCell = page.locator(
      '.hd-page[data-at="now"] .hd-cell[aria-current="date"]',
    )
    await todayCell.click()
    await expect(todayCell).toHaveAttribute('aria-expanded', 'true')
    await page
      .getByRole('button', { name: /^看 \d{4} 年的年历$/ })
      .click()
    const openedYear = new Date().getFullYear()
    await expect(
      page.getByRole('heading', { name: `${openedYear}年`, level: 1 }),
    ).toBeVisible({ timeout: 5000 })

    await pressBack(sw, tabId)
    await expect
      .poll(() =>
        page.locator('.hd-zoom').evaluate((element) => ({
          view: element.getAttribute('data-view'),
          zooming: element.hasAttribute('data-zooming'),
        })),
      )
      .toEqual({ view: 'month', zooming: false })
    await expect(
      page.getByRole('heading', { name: /^\d+月$/, level: 1 }),
    ).toBeVisible({ timeout: 5000 })
    await expect(page).toHaveURL(/\/calendar$/)
    await expect(todayCell).toHaveAttribute('aria-expanded', 'false')

    await pressBack(sw, tabId)
    expect(pathOf(await getTabUrl(sw, tabId))).toBe('/')
    await expect(
      page.getByRole('heading', { name: '今天', level: 1 }),
    ).toBeVisible({ timeout: 15000 })
  } finally {
    await context.close()
  }
})
