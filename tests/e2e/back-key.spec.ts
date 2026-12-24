/// <reference lib="dom" />
import { readFileSync } from 'node:fs'
import { expect, test } from '@playwright/test'
import type { Locator, Page, Route } from '@playwright/test'
import {
  createFakePrefs,
  gotoAccountSettingsViaMe,
  mockPrefsApi,
} from './helpers.ts'

interface CategoryUser {
  username: string
  nickname: string
  password: string
}

interface TestInfoFile {
  categoryUsers: CategoryUser[]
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

async function loginApi(page: Page, user: CategoryUser): Promise<void> {
  const statusRes = await page.request.get('/api/setup/status')
  expect(statusRes.ok()).toBe(true)
  const origin = new URL(statusRes.url()).origin
  const loginRes = await page.request.post('/api/auth/login', {
    headers: { origin },
    data: { username: user.username, password: user.password },
  })
  expect(loginRes.ok(), `登录 ${user.username}`).toBe(true)
}

async function loginAndGotoCategoriesViaMe(
  page: Page,
  user: CategoryUser,
): Promise<void> {
  await loginApi(page, user)
  await page.goto('/me')
  await expect(
    page.getByRole('heading', { name: '我的', level: 1 }),
  ).toBeVisible({ timeout: 15000 })
  await page.getByRole('link', { name: '分类', exact: true }).click()
  await expect(page).toHaveURL(/\/settings\/categories$/)
  await expect(
    page.getByRole('heading', { name: '分类', level: 1 }),
  ).toBeVisible({ timeout: 15000 })
  await expect(page.locator('.hd-card--list .hd-row')).toHaveCount(8, {
    timeout: 15000,
  })
}

function categoryRow(page: Page, name: string): Locator {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return page.locator('.hd-row').filter({
    has: page.locator('.hd-row__title', {
      hasText: new RegExp(`^${escaped}$`),
    }),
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

async function dragSheetDown(page: Page, dialog: Locator): Promise<void> {
  await waitSheetIn(dialog)
  const head = dialog.locator('.hd-sheet__head')
  const box = await head.boundingBox()
  if (!box) throw new Error('missing sheet head')
  const x = box.x + box.width / 2
  const y = box.y + box.height / 2
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x, y + 180, { steps: 8 })
  await page.mouse.up()
}

async function mockSignedIn(
  page: Page,
  options: {
    remaining?: number
    onRegenerate?: (route: Route) => Promise<void>
  } = {},
): Promise<void> {
  const fakePrefs = createFakePrefs()
  const remaining = options.remaining ?? 7
  await mockPrefsApi(page, fakePrefs)
  await page.route('**/api/auth/me', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        user: { username: 'alice', nickname: '爱丽丝', role: 'user' },
        prefs: fakePrefs.authPrefs(),
      }),
    }),
  )
  await page.route('**/api/setup/status', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: '{"needed":false}',
    }),
  )
  await page.route('**/api/auth/recovery-codes', async (route) => {
    if (route.request().method() === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ remaining }),
      })
      return
    }
    if (options.onRegenerate) {
      await options.onRegenerate(route)
      return
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ recoveryCodes: ['AAAA-BBBB'] }),
    })
  })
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
}

async function expectNoPopState(page: Page): Promise<void> {
  await page.evaluate(() => {
    const tracked = window as unknown as { __backKeyPops?: number }
    tracked.__backKeyPops = 0
    window.addEventListener('popstate', () => {
      tracked.__backKeyPops = (tracked.__backKeyPops ?? 0) + 1
    })
  })
}

async function popStateCount(page: Page): Promise<number> {
  return page.evaluate(
    () => (window as unknown as { __backKeyPops?: number }).__backKeyPops ?? 0,
  )
}

test('单层新分类按返回：没写直接关；写了先问，再按返回只关上层，反复按不离开页面', async ({
  page,
  browserName,
}, testInfo) => {
  const info = readInfo(browserName)
  await loginAndGotoCategoriesViaMe(
    page,
    userAt(info, testInfo.repeatEachIndex, 30),
  )

  await page.getByRole('button', { name: '新分类' }).click()
  const first = newDialog(page)
  await waitSheetIn(first)
  await page.goBack()
  await expect(first).toHaveCount(0)
  await expect(page).toHaveURL(/\/settings\/categories$/)
  await expect(
    page.getByRole('heading', { name: '分类', level: 1 }),
  ).toBeVisible()

  await page.getByRole('button', { name: '新分类' }).click()
  const dialog = sheetByTitle(page, '新分类')
  await waitSheetIn(dialog)
  const input = dialog.locator('input')
  await input.fill('兼职')
  const leave = page.getByRole('dialog', { name: '写的不要了？' })

  await page.goBack()
  await expect(leave).toBeVisible()
  await expect(dialog).toBeVisible()
  await expect(input).toHaveValue('兼职')
  await expect(page).toHaveURL(/\/settings\/categories$/)

  await page.goBack()
  await expect(leave).toHaveCount(0)
  await expect(dialog).toBeVisible()
  await expect(input).toHaveValue('兼职')
  await expect(page).toHaveURL(/\/settings\/categories$/)

  await page.goBack()
  await expect(leave).toBeVisible()
  await expect(dialog).toBeVisible()
  await expect(page).toHaveURL(/\/settings\/categories$/)

  await leave.getByRole('button', { name: '接着写', exact: true }).click()
  await expect(leave).toHaveCount(0)
  await expect(dialog).toBeVisible()
  await expect(input).toHaveValue('兼职')

  await page.goBack()
  await expect(leave).toBeVisible()
  await leave.getByRole('button', { name: '不要了', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  await expect(leave).toHaveCount(0)
  await expect(page).toHaveURL(/\/settings\/categories$/)
  await page.goBack()
  await expect(page).toHaveURL(/\/me$/)
})

test('弹窗上再开弹窗：改分类→删掉确认按返回只关上面，下面的内容和滚动位置都在', async ({
  page,
  browserName,
}, testInfo) => {
  const info = readInfo(browserName)
  await loginAndGotoCategoriesViaMe(
    page,
    userAt(info, testInfo.repeatEachIndex, 31),
  )
  await page.setViewportSize({ width: 390, height: 360 })
  await page.evaluate(() => {
    document.documentElement.style.fontSize = '125%'
  })

  await categoryRow(page, '学习').click()
  const edit = sheetByTitle(page, '改分类')
  await waitSheetIn(edit)
  const input = edit.locator('input')
  await input.fill('读书')
  await edit.getByRole('button', { name: '删除', exact: true }).click()
  const confirm = page.getByRole('dialog', { name: '删掉「学习」？' })
  await waitSheetIn(confirm)
  const editBody = edit.locator('.hd-sheet__body')
  const scrollBefore = await editBody.evaluate((element) => element.scrollTop)
  expect(scrollBefore).toBeGreaterThan(0)

  await page.goBack()
  await expect(confirm).toHaveCount(0)
  await expect(edit).toBeVisible()
  await expect(input).toHaveValue('读书')
  expect(
    await editBody.evaluate((element) => element.scrollTop),
  ).toBe(scrollBefore)
  await expect(page).toHaveURL(/\/settings\/categories$/)

  await page.goBack()
  const leave = page.getByRole('dialog', { name: '改的不要了？' })
  await expect(leave).toBeVisible()
  await expect(edit).toBeVisible()
  await expect(input).toHaveValue('读书')
  expect(
    await editBody.evaluate((element) => element.scrollTop),
  ).toBe(scrollBefore)

  await page.goBack()
  await expect(leave).toHaveCount(0)
  await expect(edit).toBeVisible()
  await expect(page).toHaveURL(/\/settings\/categories$/)
})

test('正在保存时按返回不关弹窗，写的内容留着，记录补回；存好后再按一次返回才离开', async ({
  page,
  browserName,
}, testInfo) => {
  const info = readInfo(browserName)
  await loginAndGotoCategoriesViaMe(
    page,
    userAt(info, testInfo.repeatEachIndex, 32),
  )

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

  await page.getByRole('button', { name: '新分类' }).click()
  const dialog = newDialog(page)
  await waitSheetIn(dialog)
  const input = dialog.getByLabel('名字', { exact: true })
  await input.fill('兼职')
  await dialog.getByRole('button', { name: '保存', exact: true }).click()
  await started

  await page.goBack()
  await expect(dialog).toBeVisible()
  await expect(input).toHaveValue('兼职')
  await expect(page).toHaveURL(/\/settings\/categories$/)

  await page.goBack()
  await expect(dialog).toBeVisible()
  await expect(input).toHaveValue('兼职')
  await expect(page).toHaveURL(/\/settings\/categories$/)

  release()
  await expect(dialog).toHaveCount(0)
  await expect(categoryRow(page, '兼职')).toBeVisible()
  await expect(page).toHaveURL(/\/settings\/categories$/)
  await page.goBack()
  await expect(page).toHaveURL(/\/me$/)
})

test('正在删除时按返回不关删除确认，删完后返回记录不积压', async ({
  page,
  browserName,
}, testInfo) => {
  const info = readInfo(browserName)
  await loginAndGotoCategoriesViaMe(
    page,
    userAt(info, testInfo.repeatEachIndex, 36),
  )

  let markStarted!: () => void
  const started = new Promise<void>((resolve) => {
    markStarted = resolve
  })
  let release!: () => void
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  await page.route('**/api/categories/*', async (route) => {
    if (route.request().method() !== 'DELETE') {
      await route.continue()
      return
    }
    const response = await route.fetch()
    markStarted()
    await gate
    await route.fulfill({ response })
  })

  await categoryRow(page, '运动').click()
  const edit = sheetByTitle(page, '改分类')
  await waitSheetIn(edit)
  await edit.getByRole('button', { name: '删除', exact: true }).click()
  const confirm = page.getByRole('dialog', { name: '删掉「运动」？' })
  await waitSheetIn(confirm)
  await confirm.getByRole('button', { name: '删掉', exact: true }).click()
  await started

  await page.goBack()
  await expect(confirm).toBeVisible()
  await expect(edit).toBeVisible()
  await expect(page).toHaveURL(/\/settings\/categories$/)

  release()
  await expect(confirm).toHaveCount(0)
  await expect(edit).toHaveCount(0)
  await expect(categoryRow(page, '运动')).toHaveCount(0)
  await expect(page).toHaveURL(/\/settings\/categories$/)
  await page.goBack()
  await expect(page).toHaveURL(/\/me$/)
})

test('很快地开、关、再开；连按两次返回不会离开页面，之后一次返回才离开', async ({
  page,
  browserName,
}, testInfo) => {
  const info = readInfo(browserName)
  await loginAndGotoCategoriesViaMe(
    page,
    userAt(info, testInfo.repeatEachIndex, 33),
  )

  await page.getByRole('button', { name: '新分类' }).click()
  const first = newDialog(page)
  await waitSheetIn(first)
  await first.getByRole('button', { name: '取消', exact: true }).click()
  await expect(first).toHaveCount(0)

  await page.getByRole('button', { name: '新分类' }).click()
  const second = newDialog(page)
  await waitSheetIn(second)
  await page.evaluate(() => {
    window.history.back()
    window.history.back()
  })
  await expect(second).toHaveCount(0)
  await expect(page).toHaveURL(/\/settings\/categories$/)
  await expect(
    page.getByRole('heading', { name: '分类', level: 1 }),
  ).toBeVisible()
  await page.goBack()
  await expect(page).toHaveURL(/\/me$/)
})

test('开着弹窗按前进、刷新都不出错；刷新后按一次返回就正常离开', async ({
  page,
  browserName,
}, testInfo) => {
  const info = readInfo(browserName)
  await loginAndGotoCategoriesViaMe(
    page,
    userAt(info, testInfo.repeatEachIndex, 34),
  )

  await page.getByRole('button', { name: '新分类' }).click()
  const dialog = newDialog(page)
  await waitSheetIn(dialog)
  await page.goForward()
  await expect(dialog).toBeVisible()
  await expect(page).toHaveURL(/\/settings\/categories$/)

  await page.reload()
  await expect(
    page.getByRole('heading', { name: '分类', level: 1 }),
  ).toBeVisible({ timeout: 15000 })
  await expect(page.locator('.hd-card--list .hd-row')).toHaveCount(8, {
    timeout: 15000,
  })
  await expect(newDialog(page)).toHaveCount(0)
  await page.goBack()
  await expect(page).toHaveURL(/\/me$/)
})

test('按返回后弹窗还开着时按前进：不关上面的询问，也不重开下面的弹窗', async ({
  page,
  browserName,
}, testInfo) => {
  const info = readInfo(browserName)
  await loginAndGotoCategoriesViaMe(
    page,
    userAt(info, testInfo.repeatEachIndex, 38),
  )

  await page.getByRole('button', { name: '新分类' }).click()
  const dialog = sheetByTitle(page, '新分类')
  await waitSheetIn(dialog)
  const input = dialog.locator('input')
  await input.fill('兼职')
  await page.goBack()
  const leave = page.getByRole('dialog', { name: '写的不要了？' })
  await expect(leave).toBeVisible()
  await expect(dialog).toBeVisible()
  await expect(input).toHaveValue('兼职')

  await page.goForward()
  await expect(leave).toBeVisible()
  await expect(dialog).toBeVisible()
  await expect(input).toHaveValue('兼职')
  await expect(page).toHaveURL(/\/settings\/categories$/)
})

test('按钮或下滑关掉后按前进不会重开弹窗；用按钮开关五次后按一次返回就回上一页', async ({
  page,
  browserName,
}, testInfo) => {
  const info = readInfo(browserName)
  await loginAndGotoCategoriesViaMe(
    page,
    userAt(info, testInfo.repeatEachIndex, 35),
  )

  const historyBefore = await page.evaluate(() => window.history.length)
  await page.getByRole('button', { name: '新分类' }).click()
  const firstDialog = newDialog(page)
  await waitSheetIn(firstDialog)
  expect(await page.evaluate(() => window.history.length)).toBe(
    historyBefore + 6,
  )
  await firstDialog.getByRole('button', { name: '取消', exact: true }).click()
  await expect(firstDialog).toHaveCount(0)

  for (const method of ['escape', 'scrim', 'drag', 'cancel'] as const) {
    await page.getByRole('button', { name: '新分类' }).click()
    const dialog = newDialog(page)
    await waitSheetIn(dialog)
    if (method === 'cancel') {
      await dialog.getByRole('button', { name: '取消', exact: true }).click()
    } else if (method === 'escape') {
      await page.keyboard.press('Escape')
    } else if (method === 'scrim') {
      await page.locator('.hd-scrim').last().click({ position: { x: 8, y: 8 } })
    } else {
      await dragSheetDown(page, dialog)
    }
    await expect(dialog).toHaveCount(0)
  }

  await page.goForward()
  await expect(newDialog(page)).toHaveCount(0)
  await expect(page).toHaveURL(/\/settings\/categories$/)
  await page.goBack()
  await expect(page).toHaveURL(/\/me$/)
})

test('「我的账号」的弹窗也跟着返回键走：按返回关弹窗，不离开账号页', async ({
  page,
}) => {
  await mockSignedIn(page)
  await page.goto('/')
  await gotoAccountSettingsViaMe(page)
  await expect(page.getByText('还剩 7 个没用过')).toBeVisible()
  await page.getByRole('button', { name: '重新生成' }).click()
  const dialog = page.getByRole('dialog', { name: '重新生成恢复码' })
  await expect(dialog).toBeVisible()
  await page.goBack()
  await expect(dialog).toHaveCount(0)
  await expect(page).toHaveURL(/\/settings\/account$/)
  await page.goBack()
  await expect(page).toHaveURL(/\/settings\/account-data$/)
})

test('退出登录时弹窗还开着：到登录页，不被退记录带回来', async ({ page }) => {
  await mockSignedIn(page)
  await page.goto('/me')
  await page.goto('/settings/account')
  await expect(page.getByText('还剩 7 个没用过')).toBeVisible()
  await page.getByRole('button', { name: '重新生成' }).click()
  await expect(
    page.getByRole('dialog', { name: '重新生成恢复码' }),
  ).toBeVisible()
  await expectNoPopState(page)
  await page
    .locator('button')
    .filter({ hasText: '退出登录' })
    .evaluate((element) => (element as HTMLButtonElement).click())
  await expect(page).toHaveURL(/\/login$/)
  await expect(page.getByRole('button', { name: '登录' })).toBeVisible()
  await page.waitForTimeout(120)
  await expect(page).toHaveURL(/\/login$/)
  expect(await popStateCount(page)).toBe(0)
  await expect(page.getByRole('dialog')).toHaveCount(0)
})

test('改密码时弹窗还开着：到登录页，不被退记录带回来', async ({ page }) => {
  await mockSignedIn(page)
  await page.goto('/me')
  await page.goto('/settings/account')
  await expect(page.getByText('还剩 7 个没用过')).toBeVisible()
  await page.getByLabel('当前密码', { exact: true }).fill('old-password-123')
  await page.getByLabel('新密码', { exact: true }).fill('new-password-123')
  await page.getByLabel('再输一遍新密码').fill('new-password-123')
  await page.getByRole('button', { name: '重新生成' }).click()
  await expect(
    page.getByRole('dialog', { name: '重新生成恢复码' }),
  ).toBeVisible()
  await expectNoPopState(page)
  await page
    .locator('button')
    .filter({ hasText: '修改密码' })
    .evaluate((element) => (element as HTMLButtonElement).click())
  await expect(page).toHaveURL(/\/login$/)
  await expect(
    page.getByText('密码改好了，请用新密码登录', { exact: true }),
  ).toBeVisible()
  await page.waitForTimeout(120)
  await expect(page).toHaveURL(/\/login$/)
  expect(await popStateCount(page)).toBe(0)
  await expect(page.getByRole('dialog')).toHaveCount(0)
})

test('登录过期时弹窗还开着：到登录页，不被退记录带回来', async ({ page }) => {
  await mockSignedIn(page, {
    onRegenerate: async (route) => {
      await route.fulfill({
        status: 401,
        contentType: 'application/json',
        body: '{"error":{"code":"UNAUTHORIZED","message":"请先登录"}}',
      })
    },
  })
  await page.goto('/me')
  await page.goto('/settings/account')
  await expect(page.getByText('还剩 7 个没用过')).toBeVisible()
  await page.getByRole('button', { name: '重新生成' }).click()
  const dialog = page.getByRole('dialog', { name: '重新生成恢复码' })
  await expect(dialog).toBeVisible()
  await dialog.getByLabel('当前密码', { exact: true }).fill('old-password-123')
  await expectNoPopState(page)
  await dialog.getByRole('button', { name: '重新生成' }).click()
  await expect(page).toHaveURL(/\/login$/)
  await expect(
    page.getByText('登录已过期，请重新登录', { exact: true }),
  ).toBeVisible()
  await page.waitForTimeout(120)
  await expect(page).toHaveURL(/\/login$/)
  expect(await popStateCount(page)).toBe(0)
  await expect(page.getByRole('dialog')).toHaveCount(0)
})
