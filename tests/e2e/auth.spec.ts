import { readFileSync } from 'node:fs'
import { expect, test } from '@playwright/test'

interface ChromiumInfo {
  setupToken: string
}
interface WebkitInfo {
  username: string
  password: string
}

const SETUP_PASSWORD = 'admin-password-123'

test.describe('第一次设置（仅 Chromium）', () => {
  test.skip(({ browserName }) => browserName !== 'chromium', '只在 Chromium 跑')

  test('设置 → 恢复码 → 首页 → 刷新 → 退出 → 登录 → 连错 5 次锁定', async ({
    page,
  }) => {
    const info = JSON.parse(
      readFileSync('.wrangler/e2e/chromium/test-info.json', 'utf8'),
    ) as ChromiumInfo

    await page.goto('/')
    await expect(page).toHaveURL(/\/setup$/)

    await page.getByLabel('初始化口令').fill(info.setupToken)
    await page.getByLabel('用户名').fill('TestUser')
    await page.getByLabel('密码', { exact: true }).fill(SETUP_PASSWORD)
    await page.getByLabel('再输一遍密码').fill(SETUP_PASSWORD)
    await page.getByRole('button', { name: '创建账号' }).click()

    // 8 个恢复码
    await expect(
      page.getByRole('heading', { name: '存好这 8 个恢复码' }),
    ).toBeVisible()
    const codes = await page.locator('.hd-codes li').allTextContents()
    expect(codes).toHaveLength(8)
    expect(new Set(codes.map((code) => code.trim())).size).toBe(8)
    for (const code of codes) {
      expect(code.trim()).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/)
    }

    await page.getByRole('checkbox', { name: '我已经存好了' }).check()
    await page.getByRole('button', { name: '继续' }).click()

    // 首页（昵称为空显示用户名，已转小写）
    await expect(page).toHaveURL('/')
    await expect(page.getByRole('heading', { name: '你好，testuser' })).toBeVisible()

    // 刷新仍登录
    await page.reload()
    await expect(page.getByRole('heading', { name: '你好，testuser' })).toBeVisible()

    // 退出
    await page.getByRole('button', { name: '退出登录' }).click()
    await expect(page).toHaveURL(/\/login$/)

    // 登录（正确密码）
    await page.getByLabel('用户名').fill('testuser')
    await page.getByLabel('密码', { exact: true }).fill(SETUP_PASSWORD)
    await page.getByRole('button', { name: '登录' }).click()
    await expect(page.getByRole('heading', { name: '你好，testuser' })).toBeVisible()

    // 退出后连错 5 次
    await page.getByRole('button', { name: '退出登录' }).click()
    await expect(page).toHaveURL(/\/login$/)
    await page.getByLabel('用户名').fill('testuser')
    for (let i = 1; i <= 5; i++) {
      await page.getByLabel('密码', { exact: true }).fill('wrong-password')
      await page.getByRole('button', { name: '登录' }).click()
      if (i < 5) {
        await expect(page.getByLabel('密码', { exact: true })).toHaveValue('')
      }
    }
    await expect(page.getByText(/输错太多次了，还要等/)).toBeVisible()
    await expect(page.locator('time')).toHaveText(/^\d+ 秒$/)
  })
})

test.describe('登录（仅 WebKit，预先插入普通用户）', () => {
  test.skip(({ browserName }) => browserName !== 'webkit', '只在 WebKit 跑')

  test('登录 → 刷新仍登录 → 看不了 /design → 退出 → 连错 5 次锁定 → 等倒计时走完再正确登录', async ({
    page,
  }) => {
    const info = JSON.parse(
      readFileSync('.wrangler/e2e/webkit/test-info.json', 'utf8'),
    ) as WebkitInfo

    await page.goto('/login')
    await page.getByLabel('用户名').fill(info.username)
    await page.getByLabel('密码', { exact: true }).fill(info.password)
    await page.getByRole('button', { name: '登录' }).click()
    await expect(
      page.getByRole('heading', { name: `你好，${info.username}` }),
    ).toBeVisible()

    // 刷新仍登录
    await page.reload()
    await expect(
      page.getByRole('heading', { name: `你好，${info.username}` }),
    ).toBeVisible()

    // 普通用户看不了 /design
    await page.goto('/design')
    await expect(page.getByRole('heading', { name: '没有权限' })).toBeVisible()
    await page.getByRole('button', { name: '回首页' }).click()
    await expect(
      page.getByRole('heading', { name: `你好，${info.username}` }),
    ).toBeVisible()

    // 退出
    await page.getByRole('button', { name: '退出登录' }).click()
    await expect(page).toHaveURL(/\/login$/)

    // 连错 5 次
    await page.getByLabel('用户名').fill(info.username)
    for (let i = 1; i <= 5; i++) {
      await page.getByLabel('密码', { exact: true }).fill('wrong-password')
      await page.getByRole('button', { name: '登录' }).click()
      if (i < 5) {
        await expect(page.getByLabel('密码', { exact: true })).toHaveValue('')
      }
    }
    await expect(page.getByText(/输错太多次了，还要等/)).toBeVisible()
    await expect(page.locator('time')).toHaveText(/^\d+ 秒$/)
    await expect(page.getByText(/输错太多次了，还要等/)).toHaveCount(0, {
      timeout: 15000,
    })
    await expect(page.getByRole('button', { name: '登录' })).toBeEnabled()
    await page.getByLabel('密码', { exact: true }).fill(info.password)
    await page.getByRole('button', { name: '登录' }).click()
    await expect(
      page.getByRole('heading', { name: `你好，${info.username}` }),
    ).toBeVisible()
  })
})
