/// <reference lib="dom" />
import { expect, test, type Page } from '@playwright/test'
import {
  expectHomeAfterLeavingDesign,
  gotoDesign,
  trackFlowerImages,
  waitForFlowerImages,
} from './helpers.ts'

function switcher(page: Page) {
  return page.locator('#root [data-section="theme"]')
}

function modeGroup(page: Page) {
  return switcher(page).getByRole('radiogroup', { name: '模式' })
}

async function trackDrawnImages(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const drawn: string[] = []
    ;(
      window as unknown as { __flowerDrawnSources: string[] }
    ).__flowerDrawnSources = drawn
    const original = CanvasRenderingContext2D.prototype.drawImage
    CanvasRenderingContext2D.prototype.drawImage = function (
      this: CanvasRenderingContext2D,
      ...args: unknown[]
    ): void {
      const image = args[0]
      if (image instanceof HTMLImageElement) drawn.push(image.src)
      ;(original as (...params: unknown[]) => void).apply(this, args)
    } as CanvasRenderingContext2D['drawImage']
  })
}

test.describe('展示页花期切换动画', () => {
  test('默认设置：进入和返回都有临时元素、旧画面副本约 1.35 秒后消失、约 4 秒后全部清除，分别用粉花和黄花图集', async ({
    page,
  }) => {
    await trackFlowerImages(page)
    await trackDrawnImages(page)
    await gotoDesign(page)
    await waitForFlowerImages(page)

    const main = page.locator('#root main')
    const oldCopy = page.locator('[data-flower-transition="old"]')
    const temporary = page.locator('[data-flower-transition]')
    const canvas = page.locator(
      'canvas[data-flower-transition="flowers"]',
    )

    await page.locator('#root [data-section="flower"] .hd-flower-btn').click()
    await expect(main).toHaveAttribute('data-mode', 'flower')
    await expect(oldCopy).toHaveCount(1)
    await expect(canvas).toHaveCount(1)
    expect(
      await page.evaluate(
        () =>
          (
            window as unknown as { __flowerDrawnSources: string[] }
          ).__flowerDrawnSources.some((src) => src.includes('flowers-pink.webp')),
      ),
    ).toBe(true)

    await expect(oldCopy).toHaveCount(0, { timeout: 5000 })
    await expect(temporary).toHaveCount(0, { timeout: 8000 })

    await modeGroup(page).getByRole('radio', { name: '普通' }).click()
    await expect(main).not.toHaveAttribute('data-mode')
    await expect(oldCopy).toHaveCount(1)
    await expect(canvas).toHaveCount(1)
    expect(
      await page.evaluate(
        () =>
          (
            window as unknown as { __flowerDrawnSources: string[] }
          ).__flowerDrawnSources.some((src) =>
            src.includes('flowers-yellow.webp'),
          ),
      ),
    ).toBe(true)

    await expect(oldCopy).toHaveCount(0, { timeout: 5000 })
    await expect(temporary).toHaveCount(0, { timeout: 8000 })
  })

  test('减少动态效果：直接切换，不创建临时元素', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await gotoDesign(page)
    await page.evaluate(() => {
      const state = window as unknown as { __tempSeen: boolean }
      state.__tempSeen = false
      new MutationObserver(() => {
        if (document.querySelector('[data-flower-transition]')) {
          state.__tempSeen = true
        }
      }).observe(document.body, { childList: true, subtree: true })
    })

    const main = page.locator('#root main')
    await page.locator('#root [data-section="flower"] .hd-flower-btn').click()
    await expect(main).toHaveAttribute('data-mode', 'flower')
    await expect(page.locator('[data-flower-transition]')).toHaveCount(0)
    expect(
      await page.evaluate(
        () => (window as unknown as { __tempSeen: boolean }).__tempSeen,
      ),
    ).toBe(false)

    await modeGroup(page).getByRole('radio', { name: '普通' }).click()
    await expect(main).not.toHaveAttribute('data-mode')
    await expect(page.locator('[data-flower-transition]')).toHaveCount(0)
    expect(
      await page.evaluate(
        () => (window as unknown as { __tempSeen: boolean }).__tempSeen,
      ),
    ).toBe(false)
  })

  test('快速连点 5 次：每次都重新播放，最终模式正确，结束后没有残留', async ({
    page,
  }) => {
    await trackFlowerImages(page)
    await gotoDesign(page)
    await waitForFlowerImages(page)
    await page.evaluate(() => {
      const state = window as unknown as { __oldCopiesAdded: number }
      state.__oldCopiesAdded = 0
      new MutationObserver((records) => {
        for (const record of records) {
          for (const node of record.addedNodes) {
            if (
              node instanceof HTMLElement &&
              node.matches('[data-flower-transition="old"]')
            ) {
              state.__oldCopiesAdded += 1
            }
          }
        }
      }).observe(document.body, { childList: true })
    })

    await page.evaluate(() => {
      const button = document.querySelector<HTMLElement>(
        '[data-section="flower"] .hd-flower-btn',
      )
      if (!button) throw new Error('missing flower button')
      for (let i = 0; i < 5; i += 1) button.click()
    })
    await expect(page.locator('#root main')).toHaveAttribute('data-mode', 'flower')
    await expect(
      page.locator('#root [data-section="flower"] .hd-flower-btn'),
    ).toHaveAttribute('aria-pressed', 'true')
    await expect
      .poll(
        () =>
          page.evaluate(
            () =>
              (window as unknown as { __oldCopiesAdded: number })
                .__oldCopiesAdded,
          ),
        { timeout: 3000 },
      )
      .toBe(5)
    await expect(page.locator('[data-flower-transition="old"]')).toHaveCount(0, {
      timeout: 5000,
    })
    await expect(page.locator('[data-flower-transition]')).toHaveCount(0, {
      timeout: 8000,
    })
  })

  test('播放中离开展示页：没有残留', async ({ page }) => {
    await trackFlowerImages(page)
    await gotoDesign(page)
    await waitForFlowerImages(page)
    await page.locator('#root [data-section="flower"] .hd-flower-btn').click()
    await expect(page.locator('#root main')).toHaveAttribute('data-mode', 'flower')
    await expect(page.locator('[data-flower-transition="old"]')).toHaveCount(1)

    await page.evaluate(() => {
      window.history.pushState({}, '', '/left-design')
      window.dispatchEvent(new PopStateEvent('popstate'))
    })
    await expectHomeAfterLeavingDesign(page)
    await expect(page.locator('[data-flower-transition]')).toHaveCount(0)
    await expect(page.locator('canvas')).toHaveCount(0)
  })

  test('滚动到页面中间切换：滚动位置不变，展开和收起时副本里的吸顶条都与真的一致', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await trackFlowerImages(page)
    for (const collapsed of [false, true]) {
      await gotoDesign(page)
      await waitForFlowerImages(page)
      if (collapsed) {
        await switcher(page).getByRole('button', { name: '收起' }).click()
        await expect(
          switcher(page).getByRole('button', { name: '展开' }),
        ).toBeVisible()
      }
      await page.evaluate(() => {
        const max =
          document.documentElement.scrollHeight - window.innerHeight
        window.scrollTo(0, Math.round(max / 2))
      })
      const before = await page.evaluate(() => {
        const header = document.querySelector<HTMLElement>(
          '#root main [data-section="theme"]',
        )
        if (!header) throw new Error('missing header')
        const rect = header.getBoundingClientRect()
        return {
          scrollY: window.scrollY,
          top: rect.top,
          left: rect.left,
          width: rect.width,
          height: rect.height,
        }
      })
      expect(before.scrollY).toBeGreaterThan(100)
      expect(Math.abs(before.top)).toBeLessThanOrEqual(1)

      if (collapsed) {
        await page.evaluate(() => {
          const button = document.querySelector<HTMLElement>(
            '[data-section="flower"] .hd-flower-btn',
          )
          if (!button) throw new Error('missing flower button')
          button.click()
        })
      } else {
        const radio = modeGroup(page).getByRole('radio', { name: '花期' })
        const box = await radio.boundingBox()
        if (!box) throw new Error('missing mode radio')
        await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
      }
      await expect(page.locator('#root main')).toHaveAttribute('data-mode', 'flower')

      const after = await page.evaluate(() => {
        const wipe = document.querySelector<HTMLElement>(
          '[data-flower-transition="old"]',
        )
        const cloneHeaders = wipe
          ? [
              ...wipe.querySelectorAll<HTMLElement>(
                '[data-section="theme"]',
              ),
            ]
          : []
        const real = document.querySelector<HTMLElement>(
          '#root main [data-section="theme"]',
        )
        const rectOf = (element: HTMLElement) => {
          const rect = element.getBoundingClientRect()
          return {
            top: rect.top,
            left: rect.left,
            width: rect.width,
            height: rect.height,
          }
        }
        return {
          scrollY: window.scrollY,
          clones: cloneHeaders.map(rectOf),
          real: real ? rectOf(real) : null,
        }
      })
      expect(after.scrollY).toBe(before.scrollY)
      expect(after.clones).toHaveLength(1)
      const clone = after.clones[0]
      expect(clone).toBeDefined()
      expect(after.real).not.toBeNull()
      for (const key of ['top', 'left', 'width', 'height'] as const) {
        expect(Math.abs(clone![key] - before[key])).toBeLessThanOrEqual(1)
        expect(Math.abs(clone![key] - after.real![key])).toBeLessThanOrEqual(1)
      }
    }
  })
})
