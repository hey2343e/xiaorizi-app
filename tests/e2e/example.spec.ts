import { gotoDesign, mockLoginOnly } from './helpers.ts'
import { expect, test } from '@playwright/test'

test('未登录访问首页跳到登录页', async ({ page }) => {
  await mockLoginOnly(page)
  await page.goto('/')
  await expect(page).toHaveURL('/login')
  await expect(page).toHaveTitle('小日子')
  await expect(page.getByRole('heading', { name: '小日子' })).toBeVisible()
})

test('直接打开 /design 管理员能看到展示页', async ({ page }) => {
  await gotoDesign(page)
  await expect(page).toHaveURL('/design')
  await expect(page.getByRole('heading', { name: '小日子 · 组件展示页' })).toBeVisible()
})
