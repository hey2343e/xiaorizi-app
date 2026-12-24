import { gotoDesign } from './helpers.ts'
import { expect, test } from '@playwright/test'

test('按住遮罩稍久再松手：只关弹窗，不误点后面的按钮', async ({
  page,
  browserName,
}) => {
  test.skip(browserName !== 'chromium', '真实触摸只有 Chromium 的 CDP 能模拟')
  await gotoDesign(page, '?marker=yellow')
  await page.locator('.hd-input--pick').first().click()
  await expect(page.getByRole('dialog')).toBeVisible()
  const behind = page
    .getByRole('radio', { name: '粉', exact: true, includeHidden: true })
    .first()
  const box = await behind.boundingBox()
  expect(box).not.toBeNull()
  const point = { x: box!.x + box!.width / 2, y: box!.y + box!.height / 2 }
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Input.dispatchTouchEvent', {
    type: 'touchStart',
    touchPoints: [point],
  })
  await page.waitForTimeout(500)
  await cdp.send('Input.dispatchTouchEvent', {
    type: 'touchEnd',
    touchPoints: [],
  })
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.locator('html')).toHaveAttribute('data-marker', 'yellow')
})
