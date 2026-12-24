/// <reference lib="dom" />
import { gotoDesign } from './helpers.ts'
import { expect, test, type Page } from '@playwright/test'

function switcher(page: Page) {
  return page.locator('#root [data-section="theme"]')
}

function toggleButton(page: Page) {
  return switcher(page).locator('button[aria-controls]')
}

function toggleLabel(page: Page) {
  return toggleButton(page).locator('.hd-btn__label')
}

test.describe('展示页切换器收起', () => {
  test('默认展开，收起后不可见也不可聚焦，再展开保留当前值；刷新恢复展开', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await gotoDesign(page)

    const toggle = toggleButton(page)
    await expect(
      switcher(page).getByRole('button', { name: '收起', exact: true }),
    ).toBeVisible()
    await expect(toggleLabel(page)).toHaveText('收起')
    await expect(toggle).toHaveAttribute('aria-expanded', 'true')
    const controlsId = await toggle.getAttribute('aria-controls')
    expect(controlsId).toBeTruthy()
    expect(
      await page.evaluate(
        (id) => Boolean(document.getElementById(id)),
        controlsId!,
      ),
    ).toBe(true)

    await switcher(page)
      .getByRole('radiogroup', { name: '马克笔' })
      .getByRole('radio', { name: '蓝' })
      .check()
    await switcher(page)
      .getByRole('radiogroup', { name: '底色' })
      .getByRole('radio', { name: '夜间手账' })
      .check()
    await switcher(page)
      .getByRole('radiogroup', { name: '模式' })
      .getByRole('radio', { name: '花期' })
      .check()

    const expandedHeight = (await switcher(page).boundingBox())!.height
    const buttonBefore = (await toggle.boundingBox())!
    const expandedPadding = await page.evaluate(() =>
      parseFloat(document.documentElement.style.scrollPaddingTop),
    )

    await toggle.click()
    await expect(
      switcher(page).getByRole('button', { name: '展开', exact: true }),
    ).toBeVisible()
    await expect(toggleLabel(page)).toHaveText('展开')
    await expect(toggle).toHaveAttribute('aria-expanded', 'false')
    await expect(toggle).toHaveAttribute('aria-controls', controlsId!)

    const hidden = await page.evaluate((id) => {
      const element = document.getElementById(id)
      return element
        ? element.hidden && getComputedStyle(element).display === 'none'
        : false
    }, controlsId!)
    expect(hidden).toBe(true)
    await expect(switcher(page).getByRole('radiogroup')).toHaveCount(0)
    const focusable = await page.evaluate((id) => {
      const root = document.getElementById(id)
      if (!root) return null
      return [...root.querySelectorAll<HTMLElement>('[role="radio"]')].some(
        (element) => {
          element.focus()
          return document.activeElement === element
        },
      )
    }, controlsId!)
    expect(focusable).toBe(false)

    const collapsedHeight = (await switcher(page).boundingBox())!.height
    expect(collapsedHeight).toBeLessThan(expandedHeight * 0.6)
    expect(expandedHeight - collapsedHeight).toBeGreaterThan(60)
    const buttonAfter = (await toggle.boundingBox())!
    expect(Math.abs(buttonAfter.x - buttonBefore.x)).toBeLessThan(0.5)
    expect(Math.abs(buttonAfter.y - buttonBefore.y)).toBeLessThan(0.5)
    expect(Math.abs(buttonAfter.width - buttonBefore.width)).toBeLessThan(0.5)
    expect(Math.abs(buttonAfter.height - buttonBefore.height)).toBeLessThan(0.5)
    await expect
      .poll(() =>
        page.evaluate(() =>
          parseFloat(document.documentElement.style.scrollPaddingTop),
        ),
      )
      .toBeCloseTo(collapsedHeight, 1)
    expect(expandedHeight).toBeGreaterThan(collapsedHeight)
    expect(expandedPadding).not.toBeNaN()

    await toggle.click()
    await expect(toggleLabel(page)).toHaveText('收起')
    await expect(toggle).toHaveAttribute('aria-expanded', 'true')
    await expect(
      switcher(page)
        .getByRole('radiogroup', { name: '马克笔' })
        .getByRole('radio', { name: '蓝' }),
    ).toBeChecked()
    await expect(
      switcher(page)
        .getByRole('radiogroup', { name: '底色' })
        .getByRole('radio', { name: '夜间手账' }),
    ).toBeChecked()
    await expect(
      switcher(page)
        .getByRole('radiogroup', { name: '模式' })
        .getByRole('radio', { name: '花期' }),
    ).toBeChecked()
    const reopenedHeight = (await switcher(page).boundingBox())!.height
    expect(Math.abs(reopenedHeight - expandedHeight)).toBeLessThan(0.5)
    await expect
      .poll(() =>
        page.evaluate(() =>
          parseFloat(document.documentElement.style.scrollPaddingTop),
        ),
      )
      .toBeCloseTo(reopenedHeight, 1)

    await page.reload()
    await expect(
      page.getByRole('heading', { name: '小日子 · 组件展示页' }),
    ).toBeVisible()
    await expect(toggleLabel(page)).toHaveText('收起')
    await expect(toggleButton(page)).toHaveAttribute('aria-expanded', 'true')
    await expect(switcher(page).getByRole('radiogroup')).toHaveCount(3)
  })

  test('360 宽 125% 字号：标题和按钮不重叠、无横向溢出、点击区不小于 44', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 360, height: 640 })
    await gotoDesign(page)
    await page.evaluate(() => {
      document.documentElement.style.fontSize = '125%'
    })
    await page.waitForTimeout(80)

    const toggle = toggleButton(page)
    for (const text of ['收起', '展开']) {
      await expect(toggleLabel(page)).toHaveText(text)
      const metrics = await page.evaluate(() => {
        const section = document.querySelector<HTMLElement>(
          '[data-section="theme"]',
        )
        const heading = section?.querySelector<HTMLElement>('h1')
        const button = section?.querySelector<HTMLElement>(
          'button[aria-controls]',
        )
        if (!section || !heading || !button) {
          throw new Error('missing switcher elements')
        }
        const headingBox = heading.getBoundingClientRect()
        const buttonBox = button.getBoundingClientRect()
        const overlap =
          headingBox.left < buttonBox.right &&
          headingBox.right > buttonBox.left &&
          headingBox.top < buttonBox.bottom &&
          headingBox.bottom > buttonBox.top
        return {
          scrollWidth: document.documentElement.scrollWidth,
          clientWidth: document.documentElement.clientWidth,
          overlap,
          buttonWidth: buttonBox.width,
          buttonHeight: buttonBox.height,
        }
      })
      expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.clientWidth)
      expect(metrics.overlap).toBe(false)
      expect(metrics.buttonWidth).toBeGreaterThanOrEqual(44)
      expect(metrics.buttonHeight).toBeGreaterThanOrEqual(44)
      await toggle.click()
    }
  })

  test('滚动后收起、展开：按钮不动，页面内容不跳走', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await gotoDesign(page)
    await page
      .locator('[data-section="palette"]')
      .evaluate((element) => element.scrollIntoView({ block: 'center' }))
    await page.waitForTimeout(80)

    const readMetrics = () =>
      page.evaluate(() => {
        const header = document.querySelector<HTMLElement>(
          '[data-section="theme"]',
        )
        const button = header?.querySelector<HTMLElement>(
          'button[aria-controls]',
        )
        const anchor = document.querySelector<HTMLElement>(
          '[data-section="palette"]',
        )
        if (!button || !anchor) throw new Error('missing elements')
        const buttonBox = button.getBoundingClientRect()
        return {
          buttonTop: buttonBox.top,
          buttonLeft: buttonBox.left,
          anchorTop: anchor.getBoundingClientRect().top,
          scrollY: window.scrollY,
        }
      })

    const before = await readMetrics()
    expect(before.scrollY).toBeGreaterThan(0)
    const toggle = toggleButton(page)
    const tapToggle = async (): Promise<void> => {
      const box = await toggle.boundingBox()
      if (!box) throw new Error('missing toggle button')
      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
    }

    await tapToggle()
    await expect(toggleLabel(page)).toHaveText('展开')
    const collapsed = await readMetrics()
    expect(Math.abs(collapsed.buttonTop - before.buttonTop)).toBeLessThan(1)
    expect(Math.abs(collapsed.buttonLeft - before.buttonLeft)).toBeLessThan(1)
    expect(Math.abs(collapsed.anchorTop - before.anchorTop)).toBeLessThan(1)

    await tapToggle()
    await expect(toggleLabel(page)).toHaveText('收起')
    const expandedAgain = await readMetrics()
    expect(
      Math.abs(expandedAgain.buttonTop - collapsed.buttonTop),
    ).toBeLessThan(1)
    expect(
      Math.abs(expandedAgain.buttonLeft - collapsed.buttonLeft),
    ).toBeLessThan(1)
    expect(
      Math.abs(expandedAgain.anchorTop - collapsed.anchorTop),
    ).toBeLessThan(1)
  })

  test('列表示例「组会」右边的标签为「日程」', async ({ page }) => {
    await gotoDesign(page)
    const row = page
      .locator('[data-showcase="list"]')
      .getByRole('button', { name: /组会/ })
    await expect(row.locator('.hd-tag')).toHaveText('日程')
  })
})
