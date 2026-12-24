import { readFileSync } from 'node:fs'
import { expect, test } from '@playwright/test'

interface WebkitInfo {
  recoveryUsername: string
  recoveryPassword: string
  recoveryCodes: string[]
}

test.describe('0-09 WebKit 忘记密码与改密码（预先插入的用户）', () => {
  test.skip(({ browserName }) => browserName !== 'webkit', '只在 WebKit 跑')

  test('忘记密码 → 新密码登录 → 账号设置改密码 → 要求重新登录', async ({
    page,
  }) => {
    const info = JSON.parse(
      readFileSync('.wrangler/e2e/webkit/test-info.json', 'utf8'),
    ) as WebkitInfo
    const newPassword = 'webkit-reset-password-123'
    const finalPassword = 'webkit-final-password-456'

    await page.goto('/login')
    await page.getByLabel('用户名').fill(info.recoveryUsername)
    await page.getByRole('button', { name: '忘记密码' }).click()
    await expect(page).toHaveURL(/\/recover$/)
    await expect(page.getByLabel('用户名')).toHaveValue(info.recoveryUsername)
    await page.getByLabel('恢复码').fill(info.recoveryCodes[0])
    await page.getByLabel('新密码', { exact: true }).fill(newPassword)
    await page.getByLabel('再输一遍新密码').fill(newPassword)
    await page.getByRole('button', { name: '重设密码' }).click()
    await expect(page).toHaveURL(/\/login$/)
    await expect(
      page.getByText('密码改好了，请用新密码登录。恢复码还剩 7 个'),
    ).toBeVisible()

    await page.getByLabel('用户名').fill(info.recoveryUsername)
    await page.getByLabel('密码', { exact: true }).fill(newPassword)
    await page.getByRole('button', { name: '登录' }).click()
    await expect(
      page.getByRole('heading', { name: `你好，${info.recoveryUsername}` }),
    ).toBeVisible()

    await page.getByRole('button', { name: '账号设置' }).click()
    await expect(page).toHaveURL(/\/settings\/account$/)
    await expect(page.getByText('还剩 7 个没用过')).toBeVisible()

    await page.getByLabel('当前密码', { exact: true }).fill(newPassword)
    await page.getByLabel('新密码', { exact: true }).fill(finalPassword)
    await page.getByLabel('再输一遍新密码').fill(finalPassword)
    await page.getByRole('button', { name: '修改密码' }).click()
    await expect(page).toHaveURL(/\/login$/)
    await expect(
      page.getByText('密码改好了，请用新密码登录', { exact: true }),
    ).toBeVisible()

    // 改密码后直接用新密码登录，不刷新就能看到首页
    await page.evaluate(() => {
      ;(window as unknown as { __noReload?: boolean }).__noReload = true
    })
    await page.getByLabel('用户名').fill(info.recoveryUsername)
    await page.getByLabel('密码', { exact: true }).fill(finalPassword)
    await page.getByRole('button', { name: '登录' }).click()
    await expect(
      page.getByRole('heading', { name: `你好，${info.recoveryUsername}` }),
    ).toBeVisible()
    expect(
      await page.evaluate(
        () => (window as unknown as { __noReload?: boolean }).__noReload,
      ),
    ).toBe(true)

    await page.getByRole('button', { name: '退出登录' }).click()
    await expect(page).toHaveURL(/\/login$/)
    await page.goto('/settings/account')
    await expect(page).toHaveURL(/\/login$/)
    await page.getByLabel('用户名').fill(info.recoveryUsername)
    await page.getByLabel('密码', { exact: true }).fill(finalPassword)
    await page.getByRole('button', { name: '登录' }).click()
    await expect(
      page.getByRole('heading', { name: `你好，${info.recoveryUsername}` }),
    ).toBeVisible()
  })
})
