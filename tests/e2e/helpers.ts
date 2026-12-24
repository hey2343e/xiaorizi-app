/// <reference lib="dom" />
import { expect, type Page } from '@playwright/test'

/** 拦截 /api/auth/me，模拟「管理员已登录」。展示页测试用它，不给产品代码开后门。 */
export async function mockAdminSession(page: Page): Promise<void> {
  await page.route('**/api/auth/me', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        user: { username: 'admin', nickname: '管理员', role: 'admin' },
      }),
    })
  })
}

export async function gotoDesign(page: Page, search = ''): Promise<void> {
  await mockAdminSession(page)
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
