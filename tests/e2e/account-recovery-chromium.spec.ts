/// <reference lib="dom" />
import { readFileSync } from 'node:fs'
import { expect, test } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'
import { mockLoginOnly } from './helpers.ts'

interface ChromiumInfo {
  setupToken: string
}

const SETUP_PASSWORD = 'admin-password-123'

async function tabTo(page: Page, target: Locator): Promise<void> {
  for (let i = 0; i < 16; i++) {
    if (await target.evaluate((el) => el === document.activeElement)) return
    await page.keyboard.press('Tab')
  }
  await expect(target).toBeFocused()
}

async function mockSignedIn(
  page: Page,
  options: {
    remaining?: number
    remainingAfterRegenerate?: number
    onRegenerate?: (
      route: import('@playwright/test').Route,
    ) => Promise<void>
  } = {},
): Promise<void> {
  let remaining = options.remaining ?? 7
  await page.route('**/api/auth/me', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        user: { username: 'alice', nickname: '爱丽丝', role: 'user' },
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
    if (options.remainingAfterRegenerate !== undefined) {
      remaining = options.remainingAfterRegenerate
    }
    if (options.onRegenerate) {
      await options.onRegenerate(route)
      return
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ recoveryCodes: [] }),
    })
  })
}

const GENERATED_CODES = [
  'AAAA-BBBB',
  'CCCC-DDDD',
  'EEEE-FFFF',
  'GGGG-HHHH',
  'JJJJ-KKKK',
  'MMMM-NNNN',
  'PPPP-QQQQ',
  'RRRR-SSSS',
]

function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve!: () => void
  const promise = new Promise<void>((res) => {
    resolve = res
  })
  return { promise, resolve }
}

async function trackReactCommits(page: Page): Promise<void> {
  await page.addInitScript(() => {
    ;(window as unknown as { __reactCommits: number }).__reactCommits = 0
    const hook = {
      supportsFiber: true,
      renderers: new Map<number, unknown>(),
      inject(this: { renderers: Map<number, unknown> }, renderer: unknown) {
        const id = this.renderers.size + 1
        this.renderers.set(id, renderer)
        return id
      },
      onCommitFiberRoot() {
        ;(window as unknown as { __reactCommits: number }).__reactCommits += 1
      },
      onCommitFiberUnmount() {},
      onPostCommitFiberRoot() {},
      checkDCE() {},
    }
    ;(
      window as unknown as { __REACT_DEVTOOLS_GLOBAL_HOOK__?: unknown }
    ).__REACT_DEVTOOLS_GLOBAL_HOOK__ = hook
  })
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

test.describe('0-09 Chromium 完整流程（独立空数据库）', () => {
  test('设置管理员并记下恢复码 → 退出 → 忘记密码 → 重设 → 新密码登录 → 同一个码再用失败 → 账号设置还剩 7 → 重新生成 → 旧码失败新码成功 → 改密码要求重新登录', async ({
    page,
  }) => {
    const info = JSON.parse(
      readFileSync('.wrangler/e2e/recovery-chromium/test-info.json', 'utf8'),
    ) as ChromiumInfo
    const username = 'recoveryadmin'
    const resetPassword = 'reset-password-12345'
    const resetPassword2 = 'reset-password-67890'
    const finalPassword = 'final-password-24680'

    // 设置管理员，记下 8 个恢复码
    await page.goto('/')
    await expect(page).toHaveURL(/\/setup$/)
    await page.getByLabel('初始化口令').fill(info.setupToken)
    await page.getByLabel('用户名').fill('RecoveryAdmin')
    await page.getByLabel('密码', { exact: true }).fill(SETUP_PASSWORD)
    await page.getByLabel('再输一遍密码').fill(SETUP_PASSWORD)
    await page.getByRole('button', { name: '创建账号' }).click()
    await expect(
      page.getByRole('heading', { name: '存好这 8 个恢复码' }),
    ).toBeVisible()
    const codes = (await page.locator('.hd-codes li').allTextContents()).map(
      (code) => code.trim(),
    )
    expect(codes).toHaveLength(8)
    expect(new Set(codes).size).toBe(8)
    await page.getByRole('checkbox', { name: '我已经存好了' }).check()
    await page.getByRole('button', { name: '继续' }).click()
    await expect(
      page.getByRole('heading', { name: `你好，${username}` }),
    ).toBeVisible()

    // 退出
    await page.getByRole('button', { name: '退出登录' }).click()
    await expect(page).toHaveURL(/\/login$/)

    // 忘记密码：带着已填用户名去 /recover，网址里没有用户名
    await page.getByLabel('用户名').fill(username)
    await page.getByRole('button', { name: '忘记密码' }).click()
    await expect(page).toHaveURL(/\/recover$/)
    await expect(page.getByRole('heading', { name: '重设密码' })).toBeVisible()
    await expect(page.getByLabel('用户名')).toHaveValue(username)
    expect(page.url()).not.toContain(username)

    // 用小写、空格、无横线的恢复码重设密码
    const code0 = codes[0]
    await page
      .getByLabel('恢复码')
      .fill(`${code0.slice(0, 4)} ${code0.slice(5)}`.toLowerCase())
    await page.getByLabel('新密码', { exact: true }).fill(resetPassword)
    await page.getByLabel('再输一遍新密码').fill(resetPassword)
    await page.getByRole('button', { name: '重设密码' }).click()
    await expect(page).toHaveURL(/\/login$/)
    await expect(
      page.getByText(
        '密码改好了，请用新密码登录。恢复码还剩 7 个',
      ),
    ).toBeVisible()

    // 同一个恢复码再用失败
    await page.getByLabel('用户名').fill(username)
    await page.getByRole('button', { name: '忘记密码' }).click()
    await expect(page).toHaveURL(/\/recover$/)
    await page.getByLabel('恢复码').fill(code0)
    await page.getByLabel('新密码', { exact: true }).fill(resetPassword2)
    await page.getByLabel('再输一遍新密码').fill(resetPassword2)
    await page.getByRole('button', { name: '重设密码' }).click()
    await expect(
      page.getByText('用户名或恢复码不对，再试一次'),
    ).toBeVisible()
    await expect(page).toHaveURL(/\/recover$/)
    await expect(page.getByLabel('恢复码')).toBeFocused()
    await page.getByRole('button', { name: '返回登录' }).click()
    await expect(page).toHaveURL(/\/login$/)
    await expect(
      page.getByRole('button', { name: '登录', exact: true }),
    ).toBeVisible()

    // 新密码登录
    await page.getByLabel('用户名').fill(username)
    await expect(page.getByLabel('用户名')).toHaveValue(username)
    await page.getByLabel('密码', { exact: true }).fill(resetPassword)
    await expect(page.getByLabel('用户名')).toHaveValue(username)
    await page.getByRole('button', { name: '登录' }).click()
    await expect(
      page.getByRole('heading', { name: `你好，${username}` }),
    ).toBeVisible()

    // 退出后再登录，不刷新也直接看到首页
    await page.evaluate(() => {
      ;(window as unknown as { __noReload?: boolean }).__noReload = true
    })
    await page.getByRole('button', { name: '退出登录' }).click()
    await expect(page).toHaveURL(/\/login$/)
    await page.getByLabel('用户名').fill(username)
    await page.getByLabel('密码', { exact: true }).fill(resetPassword)
    await page.getByRole('button', { name: '登录' }).click()
    await expect(
      page.getByRole('heading', { name: `你好，${username}` }),
    ).toBeVisible()
    expect(
      await page.evaluate(
        () => (window as unknown as { __noReload?: boolean }).__noReload,
      ),
    ).toBe(true)

    // 账号设置里看到还剩 7 个
    await page.getByRole('button', { name: '账号设置' }).click()
    await expect(page).toHaveURL(/\/settings\/account$/)
    await expect(page.getByText('还剩 7 个没用过')).toBeVisible()

    // 重新生成恢复码
    await page.getByRole('button', { name: '重新生成' }).click()
    const dialog = page.getByRole('dialog', { name: '重新生成恢复码' })
    await expect(dialog).toBeVisible()
    await expect(dialog.getByText('旧的恢复码会全部作废')).toBeVisible()
    await dialog.getByLabel('当前密码', { exact: true }).fill(resetPassword)
    await dialog.getByRole('button', { name: '重新生成' }).click()
    await expect(
      page.getByRole('heading', { name: '存好这 8 个恢复码' }),
    ).toBeVisible()
    const newCodes = (
      await page.locator('.hd-codes li').allTextContents()
    ).map((code) => code.trim())
    expect(newCodes).toHaveLength(8)
    expect(new Set(newCodes).size).toBe(8)
    await page.getByRole('checkbox', { name: '我已经存好了' }).check()
    await page.getByRole('button', { name: '继续' }).click()
    await expect(page).toHaveURL(/\/settings\/account$/)
    await expect(page.getByText('还剩 8 个没用过')).toBeVisible()

    // 退出后测旧码失败、新码成功
    await page.getByRole('button', { name: '退出登录' }).click()
    await expect(page).toHaveURL(/\/login$/)
    await page.getByLabel('用户名').fill(username)
    await page.getByRole('button', { name: '忘记密码' }).click()
    await expect(page).toHaveURL(/\/recover$/)
    await expect(page.getByLabel('用户名')).toHaveValue(username)
    await page.getByLabel('恢复码').fill(codes[1])
    await page.getByLabel('新密码', { exact: true }).fill(resetPassword2)
    await page.getByLabel('再输一遍新密码').fill(resetPassword2)
    await page.getByRole('button', { name: '重设密码' }).click()
    await expect(
      page.getByText('用户名或恢复码不对，再试一次'),
    ).toBeVisible()
    await expect(page).toHaveURL(/\/recover$/)

    await page.getByLabel('恢复码').fill(newCodes[0])
    await page.getByRole('button', { name: '重设密码' }).click()
    await expect(page).toHaveURL(/\/login$/)
    await expect(
      page.getByText(
        '密码改好了，请用新密码登录。恢复码还剩 7 个',
      ),
    ).toBeVisible()

    // 用新码设的密码登录，然后修改密码
    await page.getByLabel('用户名').fill(username)
    await page.getByLabel('密码', { exact: true }).fill(resetPassword2)
    await page.getByRole('button', { name: '登录' }).click()
    await expect(
      page.getByRole('heading', { name: `你好，${username}` }),
    ).toBeVisible()
    await page.getByRole('button', { name: '账号设置' }).click()
    await expect(page).toHaveURL(/\/settings\/account$/)
    await page.getByLabel('当前密码', { exact: true }).fill(resetPassword2)
    await page.getByLabel('新密码', { exact: true }).fill(finalPassword)
    await page.getByLabel('再输一遍新密码').fill(finalPassword)
    await page.getByRole('button', { name: '修改密码' }).click()
    await expect(page).toHaveURL(/\/login$/)
    await expect(
      page.getByText('密码改好了，请用新密码登录', { exact: true }),
    ).toBeVisible()

    // 改密码后直接用新密码登录，不刷新就能看到首页；旧密码不行
    await page.evaluate(() => {
      ;(window as unknown as { __noReload?: boolean }).__noReload = true
    })
    await page.getByLabel('用户名').fill(username)
    await page.getByLabel('密码', { exact: true }).fill(resetPassword2)
    await page.getByRole('button', { name: '登录' }).click()
    await expect(page.getByText('用户名或密码不对，再试一次')).toBeVisible()
    await page.getByLabel('密码', { exact: true }).fill(finalPassword)
    await page.getByRole('button', { name: '登录' }).click()
    await expect(
      page.getByRole('heading', { name: `你好，${username}` }),
    ).toBeVisible()
    expect(
      await page.evaluate(
        () => (window as unknown as { __noReload?: boolean }).__noReload,
      ),
    ).toBe(true)

    // 退出后直接访问账号设置回登录页；新密码可以登录
    await page.getByRole('button', { name: '退出登录' }).click()
    await expect(page).toHaveURL(/\/login$/)
    await page.goto('/settings/account')
    await expect(page).toHaveURL(/\/login$/)
    await page.getByLabel('用户名').fill(username)
    await page.getByLabel('密码', { exact: true }).fill(finalPassword)
    await page.getByRole('button', { name: '登录' }).click()
    await expect(
      page.getByRole('heading', { name: `你好，${username}` }),
    ).toBeVisible()
  })
})

test.describe('0-09 界面状态（Chromium，模拟接口）', () => {
  test('登录页「忘记密码」在登录按钮下方，带着已填用户名去 /recover（不放网址）', async ({
    page,
  }) => {
    await mockLoginOnly(page)
    await page.goto('/login')
    const loginButton = page.getByRole('button', { name: '登录' })
    const forgotButton = page.getByRole('button', { name: '忘记密码' })
    const loginBox = await loginButton.boundingBox()
    const forgotBox = await forgotButton.boundingBox()
    expect(loginBox).not.toBeNull()
    expect(forgotBox).not.toBeNull()
    expect(forgotBox!.y).toBeGreaterThan(loginBox!.y + loginBox!.height - 1)

    await page.getByLabel('用户名').fill(' Alice ')
    await forgotButton.click()
    await expect(page).toHaveURL(/\/recover$/)
    await expect(page.getByLabel('用户名')).toHaveValue(' Alice ')
    expect(page.url()).not.toContain('Alice')
    expect(page.url()).not.toContain('alice')
    await page.getByRole('button', { name: '返回登录' }).click()
    await expect(page).toHaveURL(/\/login$/)
  })

  test('390 和 320 宽：重设密码页（含报错）不横向溢出', async ({ page }) => {
    await mockLoginOnly(page)
    await page.route('**/api/auth/recover', (route) =>
      route.fulfill({
        status: 401,
        contentType: 'application/json',
        body: '{"error":{"code":"INVALID_RECOVERY","message":"用户名或恢复码不对，再试一次"}}',
      }),
    )
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 740 })
      await page.goto('/recover')
      await expect(page.getByRole('heading', { name: '重设密码' })).toBeVisible()
      await expectNoHorizontalOverflow(page)
      await page.getByLabel('用户名').fill('alice')
      await page.getByLabel('恢复码').fill('AAAA-BBBB')
      await page.getByLabel('新密码', { exact: true }).fill('new-password-123')
      await page.getByLabel('再输一遍新密码').fill('new-password-123')
      await page.getByRole('button', { name: '重设密码' }).click()
      await expect(
        page.getByText('用户名或恢复码不对，再试一次'),
      ).toBeVisible()
      await expectNoHorizontalOverflow(page)
    }
  })

  test('390 和 320 宽：账号设置页和底部弹窗不横向溢出', async ({ page }) => {
    await mockSignedIn(page)
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 740 })
      await page.goto('/settings/account')
      await expect(page.getByRole('heading', { name: '账号设置' })).toBeVisible()
      await expect(page.getByText('还剩 7 个没用过')).toBeVisible()
      await expectNoHorizontalOverflow(page)
      await page.getByRole('button', { name: '重新生成' }).click()
      const dialog = page.getByRole('dialog', { name: '重新生成恢复码' })
      await expect(dialog).toBeVisible()
      await expectNoHorizontalOverflow(page)
      await dialog.getByRole('button', { name: '取消' }).click()
      await expect(dialog).toHaveCount(0)
    }
  })

  test('重设密码：键盘能走完整个表单并提交', async ({ page }) => {
    await mockLoginOnly(page)
    await page.route('**/api/auth/recover', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: '{"remaining":7}',
      }),
    )
    await page.goto('/recover')
    const username = page.getByLabel('用户名')
    await username.focus()
    await page.keyboard.type('alice')
    await page.keyboard.press('Tab')
    await expect(page.getByLabel('恢复码')).toBeFocused()
    await page.keyboard.type('AAAA-BBBB')
    await page.keyboard.press('Tab')
    await expect(page.getByLabel('新密码', { exact: true })).toBeFocused()
    await page.keyboard.type('new-password-123')
    await page.keyboard.press('Tab')
    await expect(page.getByRole('button', { name: '显示密码' }).first()).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(page.getByLabel('再输一遍新密码')).toBeFocused()
    await page.keyboard.type('new-password-123')
    await page.keyboard.press('Tab')
    await page.keyboard.press('Tab')
    await expect(page.getByRole('button', { name: '重设密码' })).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(page).toHaveURL(/\/login$/)
    await expect(
      page.getByText('密码改好了，请用新密码登录。恢复码还剩 7 个'),
    ).toBeVisible()
  })

  test('重设密码报错时焦点到第一个有错的框（客户端 + 服务端错误）', async ({ page }) => {
    await mockLoginOnly(page)
    let call = 0
    await page.route('**/api/auth/recover', (route) => {
      call += 1
      if (call === 1) {
        return route.fulfill({
          status: 401,
          contentType: 'application/json',
          body: '{"error":{"code":"INVALID_RECOVERY","message":"用户名或恢复码不对，再试一次"}}',
        })
      }
      if (call === 2) {
        return route.fulfill({
          status: 400,
          contentType: 'application/json',
          body: '{"error":{"code":"INVALID_PASSWORD","message":"密码至少 10 个字符"}}',
        })
      }
      return route.fulfill({
        status: 429,
        contentType: 'application/json',
        headers: { 'Retry-After': '2' },
        body: '{"error":{"code":"LOCKED","message":"输错太多次了，请稍后再试","retryAfterSeconds":2}}',
      })
    })
    await page.goto('/recover')
    const username = page.getByLabel('用户名')
    const code = page.getByLabel('恢复码')
    const newPassword = page.getByLabel('新密码', { exact: true })
    const newPassword2 = page.getByLabel('再输一遍新密码')
    const submit = page.getByRole('button', { name: '重设密码' })

    await submit.click()
    await expect(username).toBeFocused()

    await username.fill('alice')
    await submit.click()
    await expect(code).toBeFocused()

    await code.fill('AAAA-BBBB')
    await submit.click()
    await expect(newPassword).toBeFocused()

    await newPassword.fill('short')
    await submit.click()
    await expect(newPassword).toBeFocused()
    await expect(page.getByText(/密码至少 10 位/)).toBeVisible()

    await newPassword.fill('new-password-123')
    await newPassword2.fill('different-password')
    await submit.click()
    await expect(newPassword2).toBeFocused()
    await expect(page.getByText('两次输入的密码不一样')).toBeVisible()

    await newPassword2.fill('new-password-123')
    await submit.click()
    await expect(code).toBeFocused()
    await expect(
      page.getByText('用户名或恢复码不对，再试一次'),
    ).toBeVisible()
    await expect(code).toHaveValue('')

    await code.fill('AAAA-BBBB')
    await submit.click()
    await expect(newPassword).toBeFocused()
    await expect(page.getByText('密码至少 10 个字符')).toBeVisible()

    await newPassword.fill('new-password-123')
    await newPassword2.fill('new-password-123')
    await submit.click()
    const lockAlert = page.locator('.hd-alert').filter({
      hasText: '输错太多次了，还要等',
    })
    await expect(lockAlert).toBeFocused()
    await expect(submit).toBeDisabled()
  })

  test('账号设置：修改密码报错焦点正确，WRONG_PASSWORD 不跳登录页；锁定时显示倒计时', async ({
    page,
  }) => {
    await mockSignedIn(page)
    let call = 0
    await page.route('**/api/auth/password', (route) => {
      call += 1
      if (call === 1) {
        return route.fulfill({
          status: 401,
          contentType: 'application/json',
          body: '{"error":{"code":"WRONG_PASSWORD","message":"当前密码不对"}}',
        })
      }
      return route.fulfill({
        status: 429,
        contentType: 'application/json',
        headers: { 'Retry-After': '3' },
        body: '{"error":{"code":"LOCKED","message":"输错太多次了，请稍后再试","retryAfterSeconds":3}}',
      })
    })
    await page.goto('/settings/account')
    const current = page.getByLabel('当前密码', { exact: true })
    const newPassword = page.getByLabel('新密码', { exact: true })
    const newPassword2 = page.getByLabel('再输一遍新密码')
    const submit = page.getByRole('button', { name: '修改密码' })

    await submit.click()
    await expect(current).toBeFocused()

    await current.fill('old-password-123')
    await newPassword.fill('short')
    await newPassword2.fill('short')
    await submit.click()
    await expect(newPassword).toBeFocused()
    await expect(page.getByText(/密码至少 10 位/)).toBeVisible()

    await current.fill('wrong-password')
    await newPassword.fill('new-password-123')
    await newPassword2.fill('new-password-123')
    await submit.click()
    await expect(current).toBeFocused()
    await expect(page.getByText('当前密码不对')).toBeVisible()
    await expect(page).toHaveURL(/\/settings\/account$/)
    await expect(page.getByRole('heading', { name: '账号设置' })).toBeVisible()

    await current.fill('old-password-123')
    await newPassword.fill('new-password-456')
    await newPassword2.fill('new-password-456')
    await submit.click()
    const lockAlert = page.locator('.hd-alert').filter({
      hasText: '输错太多次了，还要等',
    })
    await expect(lockAlert).toBeFocused()
    await expect(submit).toBeDisabled()
  })

  test('账号设置：底部弹窗重新生成恢复码，键盘可完成，成功后显示恢复码页，继续回账号设置', async ({
    page,
  }) => {
    const generated = [
      'AAAA-BBBB',
      'CCCC-DDDD',
      'EEEE-FFFF',
      'GGGG-HHHH',
      'JJJJ-KKKK',
      'MMMM-NNNN',
      'PPPP-QQQQ',
      'RRRR-SSSS',
    ]
    await mockSignedIn(page, {
      remaining: 7,
      remainingAfterRegenerate: 8,
      onRegenerate: (route) =>
        route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ recoveryCodes: generated }),
        }),
    })
    await page.goto('/settings/account')
    await expect(page.getByText('还剩 7 个没用过')).toBeVisible()
    const openButton = page.getByRole('button', { name: '重新生成' })
    await openButton.focus()
    await page.keyboard.press('Enter')
    const dialog = page.getByRole('dialog', { name: '重新生成恢复码' })
    await expect(dialog).toBeVisible()
    await expect(dialog.getByRole('heading', { name: '重新生成恢复码' })).toBeFocused()
    await expect(dialog.getByText('旧的恢复码会全部作废')).toBeVisible()
    await page.keyboard.press('Tab')
    const input = dialog.getByLabel('当前密码', { exact: true })
    await expect(input).toBeFocused()
    await page.keyboard.type('old-password-123')
    await tabTo(page, dialog.getByRole('button', { name: '重新生成' }))
    await page.keyboard.press('Enter')
    await expect(
      page.getByRole('heading', { name: '存好这 8 个恢复码' }),
    ).toBeVisible()
    await expect(page.locator('.hd-codes li')).toHaveCount(8)
    const beforeUnloadPrevented = await page.evaluate(() => {
      const event = new Event('beforeunload', { cancelable: true })
      window.dispatchEvent(event)
      return event.defaultPrevented
    })
    expect(beforeUnloadPrevented).toBe(true)
    await page.getByRole('checkbox', { name: '我已经存好了' }).check()
    expect(
      await page.evaluate(() => {
        const event = new Event('beforeunload', { cancelable: true })
        window.dispatchEvent(event)
        return event.defaultPrevented
      }),
    ).toBe(false)
    await page.getByRole('button', { name: '继续' }).click()
    await expect(page).toHaveURL(/\/settings\/account$/)
    await expect(page.getByText('还剩 8 个没用过')).toBeVisible()
    await expect(
      page.getByRole('heading', { name: '账号设置' }),
    ).toBeFocused()
  })

  test('改密码/重设后不刷新登录、退出后再登录、停在登录页渲染次数不增长', async ({
    page,
  }) => {
    await trackReactCommits(page)
    await page.addInitScript(() => {
      ;(window as unknown as { __loads?: number }).__loads =
        ((window as unknown as { __loads?: number }).__loads ?? 0) + 1
    })
    await mockSignedIn(page)
    const loginBody = JSON.stringify({
      user: { username: 'alice', nickname: '爱丽丝', role: 'user' },
    })
    await page.route('**/api/auth/password', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: '{"ok":true}',
      }),
    )
    await page.route('**/api/auth/login', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: loginBody,
      }),
    )
    await page.route('**/api/auth/logout', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: '{"ok":true}',
      }),
    )
    await page.route('**/api/auth/recover', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: '{"remaining":7}',
      }),
    )

    const loads = (): Promise<number> =>
      page.evaluate(
        () =>
          (window as unknown as { __loads?: number }).__loads ?? 0,
      )
    const login = async (password: string): Promise<void> => {
      await page.getByLabel('用户名').fill('alice')
      await page.getByLabel('密码', { exact: true }).fill(password)
      await page.getByRole('button', { name: '登录' }).click()
      await expect(
        page.getByRole('heading', { name: '你好，爱丽丝' }),
      ).toBeVisible()
    }

    await page.goto('/settings/account')
    await expect(page.getByRole('heading', { name: '账号设置' })).toBeVisible()
    expect(await loads()).toBe(1)

    await page.getByLabel('当前密码', { exact: true }).fill('old-password-123')
    await page.getByLabel('新密码', { exact: true }).fill('new-password-123')
    await page.getByLabel('再输一遍新密码').fill('new-password-123')
    await page.getByRole('button', { name: '修改密码' }).click()
    await expect(page).toHaveURL(/\/login$/)
    await expect(
      page.getByText('密码改好了，请用新密码登录', { exact: true }),
    ).toBeVisible()
    await expect(
      page.locator('.hd-alert[data-tone="success"]'),
    ).toContainText('密码改好了，请用新密码登录')

    // 停在登录页 1 秒，渲染次数不能一直增长
    await expect(page.getByRole('button', { name: '登录' })).toBeVisible()
    await page.waitForTimeout(200)
    const commitsBefore = await page.evaluate(
      () => (window as unknown as { __reactCommits: number }).__reactCommits,
    )
    await page.waitForTimeout(1000)
    const commitsAfter = await page.evaluate(
      () => (window as unknown as { __reactCommits: number }).__reactCommits,
    )
    expect(commitsAfter - commitsBefore).toBeLessThanOrEqual(1)

    // 改密码后不刷新登录
    await login('new-password-123')
    expect(await loads()).toBe(1)

    // 退出后再登录
    await page.getByRole('button', { name: '退出登录' }).click()
    await expect(page).toHaveURL(/\/login$/)
    await login('new-password-123')
    expect(await loads()).toBe(1)

    // 重设密码后登录
    await page.getByRole('button', { name: '退出登录' }).click()
    await expect(page).toHaveURL(/\/login$/)
    await page.getByLabel('用户名').fill('alice')
    await page.getByRole('button', { name: '忘记密码' }).click()
    await expect(page).toHaveURL(/\/recover$/)
    await page.getByLabel('恢复码').fill('AAAA-BBBB')
    await page.getByLabel('新密码', { exact: true }).fill('reset-password-123')
    await page.getByLabel('再输一遍新密码').fill('reset-password-123')
    await page.getByRole('button', { name: '重设密码' }).click()
    await expect(page).toHaveURL(/\/login$/)
    await expect(
      page.getByText('密码改好了，请用新密码登录。恢复码还剩 7 个'),
    ).toBeVisible()
    await login('reset-password-123')
    expect(await loads()).toBe(1)
  })

  test('恢复码页按返回、前进码还在；继续后从内存清掉，再返回看不到', async ({
    page,
  }) => {
    await mockSignedIn(page, {
      remaining: 7,
      remainingAfterRegenerate: 8,
      onRegenerate: (route) =>
        route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ recoveryCodes: GENERATED_CODES }),
        }),
    })
    await page.goto('/')
    await expect(
      page.getByRole('heading', { name: '你好，爱丽丝' }),
    ).toBeVisible()
    await page.getByRole('button', { name: '账号设置' }).click()
    await expect(page).toHaveURL(/\/settings\/account$/)
    await page.getByRole('button', { name: '重新生成' }).click()
    const dialog = page.getByRole('dialog', { name: '重新生成恢复码' })
    await dialog.getByLabel('当前密码', { exact: true }).fill('old-password-123')
    await dialog.getByRole('button', { name: '重新生成' }).click()
    const heading = page.getByRole('heading', { name: '存好这 8 个恢复码' })
    await expect(heading).toBeVisible()

    await page.goBack()
    await expect(page).toHaveURL('/')
    await expect(heading).toBeVisible()
    await expect(page.locator('.hd-codes li')).toHaveCount(8)

    await page.goForward()
    await expect(page).toHaveURL(/\/settings\/account$/)
    await expect(heading).toBeVisible()
    await expect(page.locator('.hd-codes li')).toHaveCount(8)

    await page.getByRole('checkbox', { name: '我已经存好了' }).check()
    await page.getByRole('button', { name: '继续' }).click()
    await expect(page).toHaveURL(/\/settings\/account$/)
    await expect(heading).toHaveCount(0)
    await expect(
      page.getByRole('heading', { name: '账号设置' }),
    ).toBeFocused()

    await page.goBack()
    await expect(page).toHaveURL('/')
    await expect(heading).toHaveCount(0)
    await expect(
      page.getByRole('heading', { name: '你好，爱丽丝' }),
    ).toBeVisible()
  })

  test('生成途中关弹窗回首页：响应回来后仍显示恢复码，继续后聚焦首页标题', async ({
    page,
  }) => {
    const started = deferred()
    const release = deferred()
    await mockSignedIn(page, {
      remaining: 7,
      remainingAfterRegenerate: 8,
      onRegenerate: async (route) => {
        started.resolve()
        await release.promise
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ recoveryCodes: GENERATED_CODES }),
        })
      },
    })
    await page.goto('/settings/account')
    await expect(page.getByText('还剩 7 个没用过')).toBeVisible()
    await page.getByRole('button', { name: '重新生成' }).click()
    const dialog = page.getByRole('dialog', { name: '重新生成恢复码' })
    await dialog.getByLabel('当前密码', { exact: true }).fill('old-password-123')
    await dialog.getByRole('button', { name: '重新生成' }).click()
    await started.promise

    await dialog.getByRole('button', { name: '取消' }).click()
    await expect(dialog).toHaveCount(0)
    await page.getByRole('button', { name: '返回首页' }).click()
    await expect(page).toHaveURL('/')
    await expect(
      page.getByRole('heading', { name: '你好，爱丽丝' }),
    ).toBeVisible()

    release.resolve()
    const heading = page.getByRole('heading', { name: '存好这 8 个恢复码' })
    await expect(heading).toBeVisible()
    await expect(page.locator('.hd-codes li')).toHaveCount(8)
    await page.getByRole('checkbox', { name: '我已经存好了' }).check()
    await page.getByRole('button', { name: '继续' }).click()
    await expect(page).toHaveURL('/')
    await expect(heading).toHaveCount(0)
    await expect(
      page.getByRole('heading', { name: '你好，爱丽丝' }),
    ).toBeFocused()

    await page.goBack()
    await expect(page).toHaveURL(/\/settings\/account$/)
    await expect(heading).toHaveCount(0)
  })

  test('会话在别处失效：账号设置和首页退出都清登录态并回登录页提示', async ({
    page,
  }) => {
    await mockSignedIn(page)
    await page.route('**/api/auth/recovery-codes', (route) => {
      if (route.request().method() === 'GET') {
        return route.fulfill({
          status: 401,
          contentType: 'application/json',
          body: '{"error":{"code":"UNAUTHORIZED","message":"请先登录"}}',
        })
      }
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: '{"recoveryCodes":[]}',
      })
    })
    await page.goto('/settings/account')
    await expect(page).toHaveURL(/\/login$/)
    await expect(
      page.locator('.hd-alert[data-tone="info"]'),
    ).toContainText('登录已过期，请重新登录')
    // 登录态已清掉：再回首页不会显示成已登录
    await page.evaluate(() => {
      window.history.pushState({}, '', '/')
      window.dispatchEvent(new PopStateEvent('popstate'))
    })
    await expect(page).toHaveURL(/\/login$/)
    await expect(
      page.getByRole('heading', { name: '你好，爱丽丝' }),
    ).toHaveCount(0)

    await page.unroute('**/api/auth/recovery-codes')
    await page.unroute('**/api/auth/me')
    await mockSignedIn(page)
    await page.route('**/api/auth/logout', (route) =>
      route.fulfill({
        status: 401,
        contentType: 'application/json',
        body: '{"error":{"code":"UNAUTHORIZED","message":"请先登录"}}',
      }),
    )
    await page.goto('/')
    await expect(
      page.getByRole('heading', { name: '你好，爱丽丝' }),
    ).toBeVisible()
    await page.getByRole('button', { name: '退出登录' }).click()
    await expect(page).toHaveURL(/\/login$/)
    await expect(
      page.locator('.hd-alert[data-tone="info"]'),
    ).toContainText('登录已过期，请重新登录')
    await page.evaluate(() => {
      window.history.pushState({}, '', '/')
      window.dispatchEvent(new PopStateEvent('popstate'))
    })
    await expect(page).toHaveURL(/\/login$/)
    await expect(
      page.getByRole('heading', { name: '你好，爱丽丝' }),
    ).toHaveCount(0)
  })

  test('请求发出后连接断了：改密码、重新生成、重设密码都给出对应提示并重查数量', async ({
    page,
  }) => {
    await mockSignedIn(page, {
      remaining: 7,
      onRegenerate: (route) => route.abort('failed'),
    })
    let recoveryCodeGets = 0
    page.on('request', (request) => {
      if (
        request.method() === 'GET' &&
        request.url().includes('/api/auth/recovery-codes')
      ) {
        recoveryCodeGets += 1
      }
    })
    await page.route('**/api/auth/password', (route) => route.abort('failed'))
    await page.goto('/settings/account')
    await expect(page.getByText('还剩 7 个没用过')).toBeVisible()

    await page.getByLabel('当前密码', { exact: true }).fill('old-password-123')
    await page.getByLabel('新密码', { exact: true }).fill('new-password-123')
    await page.getByLabel('再输一遍新密码').fill('new-password-123')
    await page.getByRole('button', { name: '修改密码' }).click()
    await expect(
      page.getByText(
        '没收到结果，密码可能已经改好了。先退出，用新密码登录试试',
      ),
    ).toBeVisible()

    await page.getByRole('button', { name: '重新生成' }).click()
    const dialog = page.getByRole('dialog', { name: '重新生成恢复码' })
    await dialog.getByLabel('当前密码', { exact: true }).fill('old-password-123')
    const getsBeforeRegenerate = recoveryCodeGets
    await dialog.getByRole('button', { name: '重新生成' }).click()
    await expect(
      dialog.getByText('没收到结果，恢复码可能已经换了。请再生成一次'),
    ).toBeVisible()
    await expect.poll(() => recoveryCodeGets).toBeGreaterThan(
      getsBeforeRegenerate,
    )

    await page.route('**/api/auth/recover', (route) => route.abort('failed'))
    await page.goto('/recover')
    await page.getByLabel('用户名').fill('alice')
    await page.getByLabel('恢复码').fill('AAAA-BBBB')
    await page.getByLabel('新密码', { exact: true }).fill('new-password-123')
    await page.getByLabel('再输一遍新密码').fill('new-password-123')
    await page.getByRole('button', { name: '重设密码' }).click()
    await expect(
      page.getByText(
        '没收到结果，密码可能已经改好了。先用新密码登录试试',
      ),
    ).toBeVisible()
  })
})
