/// <reference lib="dom" />
import { expect, test, type Page } from '@playwright/test'
import {
  expectHomeAfterLeavingDesign,
  gotoDesign,
  trackFlowerImages,
  waitForFlowerImages,
} from './helpers.ts'

const RGB = {
  light: {
    paper: 'rgb(244, 240, 230)',
    flowerPaper: 'rgb(248, 234, 237)',
    flowerCard: 'rgb(253, 245, 247)',
    themeColor: '#F4F0E6',
    flowerThemeColor: '#F8EAED',
    flowerMarker: '#F4B6C8',
    danger: '#B3261E',
  },
  dark: {
    paper: 'rgb(34, 33, 30)',
    flowerPaper: 'rgb(42, 33, 36)',
    flowerCard: 'rgb(51, 40, 44)',
    themeColor: '#22211E',
    flowerThemeColor: '#2A2124',
    flowerMarker: '#E58FAA',
    danger: '#F5A28A',
  },
} as const

function switcher(page: Page) {
  return page.locator('#root [data-section="theme"]')
}

function modeGroup(page: Page) {
  return switcher(page).getByRole('radiogroup', { name: '模式' })
}

function readThemeColor(page: Page): Promise<string | null> {
  return page.evaluate(() => {
    const meta = document.querySelector('meta[name="theme-color"]')
    return meta ? meta.getAttribute('content') : null
  })
}

test.describe('花期模式', () => {
  test('FlowerModeButton：黄花/粉花、aria-pressed/aria-label、点击区 44×44、与模式切换器共享状态', async ({
    page,
  }) => {
    await gotoDesign(page)
    const flowerSection = page.locator('#root [data-section="flower"]')
    const button = flowerSection.locator('.hd-flower-btn')
    await expect(button).toHaveAttribute('aria-pressed', 'false')
    await expect(button).toHaveAttribute('aria-label', '切换到花期')
    const box = await button.boundingBox()
    expect(box!.width).toBeGreaterThanOrEqual(44)
    expect(box!.height).toBeGreaterThanOrEqual(44)
    const flower = button.locator('.hd-flower')
    const normalBg = await flower.evaluate(
      (element) => getComputedStyle(element).backgroundImage,
    )
    expect(normalBg).toMatch(/flower-yellow\.webp/)

    await expect(
      modeGroup(page).getByRole('radio', { name: '普通' }),
    ).toHaveAttribute('aria-checked', 'true')
    await expect(
      modeGroup(page).getByRole('radio', { name: '花期' }),
    ).toHaveAttribute('aria-checked', 'false')

    await button.focus()
    await page.keyboard.press('Enter')
    const main = page.locator('#root main')
    await expect(main).toHaveAttribute('data-mode', 'flower')
    await expect(switcher(page)).toHaveAttribute('data-mode', 'flower')
    await expect(button).toHaveAttribute('aria-pressed', 'true')
    await expect(button).toHaveAttribute('aria-label', '回到普通日历')
    await expect(
      modeGroup(page).getByRole('radio', { name: '花期' }),
    ).toHaveAttribute('aria-checked', 'true')
    const pinkBg = await flower.evaluate(
      (element) => getComputedStyle(element).backgroundImage,
    )
    expect(pinkBg).toMatch(/flower-pink\.webp/)
    await expect(page.locator('nav.hd-nav[data-mode="flower"]')).toHaveCount(2)
    expect(
      await page.evaluate(() => ({
        html: document.documentElement.hasAttribute('data-mode'),
        body: document.body.hasAttribute('data-mode'),
        live: document.querySelector('#root main [aria-live="polite"]')?.textContent,
        mainBg: getComputedStyle(document.querySelector('#root main')!).backgroundColor,
        bodyBg: getComputedStyle(document.body).backgroundColor,
      })),
    ).toEqual({
      html: false,
      body: false,
      live: '已切换到花期模式',
      mainBg: RGB.light.flowerPaper,
      bodyBg: RGB.light.flowerPaper,
    })
    expect(await readThemeColor(page)).toBe(RGB.light.flowerThemeColor)

    await modeGroup(page).getByRole('radio', { name: '普通' }).click()
    await expect(main).not.toHaveAttribute('data-mode')
    await expect(switcher(page)).not.toHaveAttribute('data-mode')
    await expect(button).toHaveAttribute('aria-pressed', 'false')
    await expect(button).toHaveAttribute('aria-label', '切换到花期')
    await expect(
      modeGroup(page).getByRole('radio', { name: '普通' }),
    ).toHaveAttribute('aria-checked', 'true')
    expect(
      await page.evaluate(() => ({
        live: document.querySelector('#root main [aria-live="polite"]')?.textContent,
        mainBg: getComputedStyle(document.querySelector('#root main')!).backgroundColor,
        bodyBg: getComputedStyle(document.body).backgroundColor,
      })),
    ).toEqual({
      live: '已回到普通日历',
      mainBg: RGB.light.paper,
      bodyBg: RGB.light.paper,
    })
    expect(await readThemeColor(page)).toBe(RGB.light.themeColor)
  })

  for (const base of ['light', 'dark'] as const) {
    test(`花期配色（${base}）：纸色、卡片、马克笔、theme-color、--danger、弹窗；不请求、不写存储、刷新和离开恢复`, async ({
      page,
    }) => {
      const colors = RGB[base]
      const storedRaw = JSON.stringify({ v: 1, marker: 'blue', base })
      await page.addInitScript((raw) => {
        localStorage.setItem('xiaorizi.theme', raw)
        const targets: unknown[] = []
        ;(window as unknown as { __themeWrites: unknown[] }).__themeWrites =
          targets
        const originalSetItem = Storage.prototype.setItem
        Storage.prototype.setItem = function (key, value) {
          targets.push([key, value])
          return originalSetItem.call(this, key, value)
        }
      }, storedRaw)
      const errors: string[] = []
      page.on('pageerror', (error) => errors.push(error.message))
      page.on('console', (message) => {
        if (message.type() === 'error') errors.push(message.text())
      })

      await gotoDesign(page, `?marker=blue&base=${base}`)
      // 登录后悄悄存时区的请求先走完，再开始记花期切换时有没有请求。
      await page.waitForLoadState('networkidle')
      const apiRequests: string[] = []
      page.on('request', (request) => {
        // 鉴权检查不算花期切换的请求。
        if (/\/api\//.test(request.url()) && !/\/api\/auth\/me/.test(request.url())) {
          apiRequests.push(request.url())
        }
      })
      const beforeDanger = await page.evaluate(() =>
        getComputedStyle(document.documentElement)
          .getPropertyValue('--danger')
          .trim()
          .toUpperCase(),
      )
      expect(beforeDanger).toBe(colors.danger)

      await modeGroup(page).getByRole('radio', { name: '花期' }).click()
      const main = page.locator('#root main')
      await expect(main).toHaveAttribute('data-mode', 'flower')

      const values = await page.evaluate(() => {
        const mainElement = document.querySelector('#root main')!
        const mainStyle = getComputedStyle(mainElement)
        const bodyStyle = getComputedStyle(document.body)
        const card = mainElement.querySelector<HTMLElement>('.hd-card')!
        const meta = document.querySelector('meta[name="theme-color"]')
        return {
          mainBg: mainStyle.backgroundColor,
          mainMarker: mainStyle.getPropertyValue('--marker').trim().toUpperCase(),
          mainDanger: mainStyle.getPropertyValue('--danger').trim().toUpperCase(),
          cardBg: getComputedStyle(card).backgroundColor,
          bodyBg: bodyStyle.backgroundColor,
          themeColor: meta?.getAttribute('content'),
          htmlMode: document.documentElement.hasAttribute('data-mode'),
          bodyMode: document.body.hasAttribute('data-mode'),
          bodyDataMode: document.body.dataset.mode ?? null,
        }
      })
      expect(values).toEqual({
        mainBg: colors.flowerPaper,
        mainMarker: colors.flowerMarker,
        mainDanger: colors.danger,
        cardBg: colors.flowerCard,
        bodyBg: colors.flowerPaper,
        themeColor: colors.flowerThemeColor,
        htmlMode: false,
        bodyMode: false,
        bodyDataMode: null,
      })

      // 弹窗和遮罩自己带 data-mode，颜色正确
      await page
        .getByRole('button', { name: '查看弹窗效果', exact: true })
        .click()
      const sheet = page.locator('.hd-sheet')
      const scrim = page.locator('.hd-scrim')
      await expect(sheet).toBeVisible()
      await expect(sheet).toHaveAttribute('data-mode', 'flower')
      await expect(scrim).toHaveAttribute('data-mode', 'flower')
      const sheetValues = await page.evaluate(() => {
        const sheetElement = document.querySelector<HTMLElement>('.hd-sheet')!
        const input = sheetElement.querySelector<HTMLElement>('input')!
        const style = getComputedStyle(sheetElement)
        return {
          bg: style.backgroundColor,
          marker: style.getPropertyValue('--marker').trim().toUpperCase(),
          danger: style.getPropertyValue('--danger').trim().toUpperCase(),
          inputBg: getComputedStyle(input).backgroundColor,
        }
      })
      expect(sheetValues).toEqual({
        bg: colors.flowerPaper,
        marker: colors.flowerMarker,
        danger: colors.danger,
        inputBg: colors.flowerCard,
      })
      await page.keyboard.press('Escape')
      await expect(sheet).toHaveCount(0)

      expect(apiRequests).toEqual([])
      expect(
        await page.evaluate(
          () =>
            (window as unknown as { __themeWrites: unknown[] }).__themeWrites
              .length,
        ),
      ).toBe(0)
      expect(
        await page.evaluate(() => localStorage.getItem('xiaorizi.theme')),
      ).toBe(storedRaw)

      // 刷新回到普通
      await page.reload()
      await expect(
        page.getByRole('heading', { name: '小日子 · 组件展示页' }),
      ).toBeVisible({ timeout: 15000 })
      await expect(page.locator('#root main')).not.toHaveAttribute('data-mode')
      await expect(
        modeGroup(page).getByRole('radio', { name: '普通' }),
      ).toHaveAttribute('aria-checked', 'true')
      expect(
        await page.evaluate(() => ({
          mainBg: getComputedStyle(document.querySelector('#root main')!).backgroundColor,
          bodyBg: getComputedStyle(document.body).backgroundColor,
        })),
      ).toEqual({ mainBg: colors.paper, bodyBg: colors.paper })
      expect(await readThemeColor(page)).toBe(colors.themeColor)

      // 再次进入花期后离开展示页，恢复普通和存储主题
      await modeGroup(page).getByRole('radio', { name: '花期' }).click()
      await expect(page.locator('#root main')).toHaveAttribute('data-mode', 'flower')
      await page.evaluate(() => {
        window.history.pushState({}, '', '/left-design')
        window.dispatchEvent(new PopStateEvent('popstate'))
      })
      await expectHomeAfterLeavingDesign(page)
      await expect(page.locator('[data-flower-transition]')).toHaveCount(0)
      await expect(page.locator('canvas')).toHaveCount(0)
      expect(
        await page.evaluate(() => ({
          htmlMode: document.documentElement.hasAttribute('data-mode'),
          bodyMode: document.body.hasAttribute('data-mode'),
          bodyBg: getComputedStyle(document.body).backgroundColor,
          htmlPaper: getComputedStyle(document.documentElement)
            .getPropertyValue('--paper')
            .trim()
            .toUpperCase(),
          rootMarker: getComputedStyle(document.documentElement)
            .getPropertyValue('--marker')
            .trim()
            .toUpperCase(),
        })),
      ).toMatchObject({
        htmlMode: false,
        bodyMode: false,
        bodyBg: colors.paper,
      })
      expect(await readThemeColor(page)).toBe(colors.themeColor)
      expect(
        await page.evaluate(
          () =>
            (window as unknown as { __themeWrites: unknown[] }).__themeWrites
              .length,
        ),
      ).toBe(0)
      expect(errors).toEqual([])
    })
  }

  test('花期模式下的月视图：隐藏色条和放假涂色，显示经期、预计、易孕期、排卵日和图例', async ({
    page,
  }) => {
    await gotoDesign(page)
    const month = page.locator('#root [data-example="month"]')
    await expect(month.locator('.hd-bar').first()).toBeVisible()
    expect(await month.locator('button.hd-cell[data-holiday]').count()).toBe(7)

    await modeGroup(page).getByRole('radio', { name: '花期' }).click()
    await expect(page.locator('#root main')).toHaveAttribute('data-mode', 'flower')

    await expect(month.locator('.hd-bar')).toHaveCount(0)
    await expect(month.locator('.hd-cell__more')).toHaveCount(0)
    await expect(month.locator('button.hd-cell[data-holiday]')).toHaveCount(0)
    await expect(month.locator('.hd-hl[data-ink="green"]')).toHaveCount(0)
    await expect(month.locator('.hd-cell__flower')).toHaveCount(0)
    await expect(month.getByRole('radiogroup', { name: '放假笔迹画法' })).toHaveCount(0)
    await expect(month.getByRole('radiogroup', { name: '放假笔迹颜色' })).toHaveCount(0)
    await expect(month.getByText('示例数据')).toBeVisible()

    // 已记录经期：跨周粉色宽笔 + 流量圆点
    for (const day of [4, 5, 6, 7, 8, 9]) {
      await expect(
        month.locator(`button[aria-label*="10月${day}日"]`),
      ).toHaveAttribute('data-period', 'recorded')
    }
    const periodHl = month.locator('.hd-hl[data-ink="period"]')
    await expect(periodHl).toHaveCount(2)
    const periodSegments = await periodHl.evaluateAll((elements) =>
      elements.map((element) => ({
        from: element.style.getPropertyValue('--hd-from'),
        days: element.style.getPropertyValue('--hd-days'),
        path: element.querySelector('.hd-hl__ink')?.getAttribute('d') ?? '',
      })),
    )
    expect(periodSegments.map(({ from, days }) => ({ from, days }))).toEqual([
      { from: '6', days: '1' },
      { from: '0', days: '5' },
    ])
    expect(periodSegments.every((segment) => segment.path.length > 0)).toBe(true)
    await expect(
      month.locator('button[aria-label*="10月5日"] .hd-cell__marks i'),
    ).toHaveCount(3)
    await expect(
      month.locator('button[aria-label*="10月4日"] .hd-cell__marks i'),
    ).toHaveCount(2)
    const flowerLabels = await month.locator('button.hd-cell').evaluateAll(
      (elements) =>
        elements.map((element) => ({
          day: Number(
            element.querySelector('.hd-cell__num')?.textContent ?? '0',
          ),
          label: element.getAttribute('aria-label') ?? '',
        })),
    )
    for (const item of flowerLabels) {
      expect(item.label, `10月${item.day}日`).not.toMatch(/放假|调休|日程/)
    }
    const labelByDay = new Map(
      flowerLabels.map((item) => [item.day, item.label]),
    )
    expect(labelByDay.get(4)).toContain('已记录经期第 1 天')
    expect(labelByDay.get(6)).toContain('已记录经期第 3 天')
    expect(labelByDay.get(6)).toContain('易孕期（估算）')
    expect(labelByDay.get(9)).toContain('已记录经期第 6 天')
    expect(labelByDay.get(25)).toContain('预计经期')
    expect(labelByDay.get(11)).toContain('易孕期（估算）')
    expect(labelByDay.get(11)).toContain('排卵日（估算）')

    // 预计经期：跨周手绘虚线框
    for (const day of [25, 26, 27, 28, 29]) {
      await expect(
        month.locator(`button[aria-label*="10月${day}日"]`),
      ).toHaveAttribute('data-period', 'predicted')
    }
    const dashPaths = month.locator('.hd-hl__dash')
    await expect(dashPaths).toHaveCount(2)
    const dashInfo = await dashPaths.evaluateAll((paths) =>
      paths.map((path) => ({
        d: path.getAttribute('d') ?? '',
        vectorEffect: path.getAttribute('vector-effect'),
      })),
    )
    expect(dashInfo.every((item) => item.d.length > 0)).toBe(true)
    expect(dashInfo.every((item) => item.vectorEffect === 'non-scaling-stroke')).toBe(
      true,
    )

    // 易孕期点线 + 排卵日圆点：下次预计 10 月 25 日，排卵日 11 日，易孕期 6–12 日
    await expect(month.locator('button.hd-cell[data-fertile]')).toHaveCount(7)
    for (const day of [6, 7, 8, 9, 10, 11, 12]) {
      await expect(
        month.locator(`button[aria-label*="10月${day}日"]`),
      ).toHaveAttribute('data-fertile', '')
    }
    const oct11 = month.locator('button[aria-label*="10月11日"]')
    await expect(
      oct11.locator('.hd-cell__marks i[data-ovulation]'),
    ).toHaveCount(1)
    const oct14 = month.locator('button[aria-label*="10月14日"]')
    await expect(oct14).not.toHaveAttribute('data-fertile')
    await expect(
      month.locator('button[aria-label*="10月13日"]'),
    ).not.toHaveAttribute('data-fertile')
    await expect(month.locator('.hd-cell__marks i[data-ovulation]')).toHaveCount(1)
    await expect(oct14.locator('.hd-cell__circle')).toHaveCount(1)
    await expect(
      month.locator('button[aria-label*="10月6日"]'),
    ).toHaveAttribute('data-selected', '')

    // 图例
    for (const name of ['经期', '预计', '易孕期（估算）', '排卵日（估算）']) {
      await expect(month.getByText(name, { exact: true })).toBeVisible()
    }

    // 切回普通
    await modeGroup(page).getByRole('radio', { name: '普通' }).click()
    await expect(month.locator('.hd-bar').first()).toBeVisible()
    await expect(month.locator('button.hd-cell[data-holiday="wide"]')).toHaveCount(7)
    await expect(month.locator('button[data-period]')).toHaveCount(0)
    await expect(month.locator('.hd-hl__dash')).toHaveCount(0)
    await expect(month.locator('button.hd-cell[data-fertile]')).toHaveCount(0)
    await expect(month.locator('.hd-cell__flower')).toHaveCount(6)
  })

  test('整页在 4 种马克笔、浅色/夜间、普通/花期下无控制台报错和横向滚动', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(error.message))
    page.on('console', (message) => {
      if (message.type() === 'error') errors.push(message.text())
    })
    const markerNames = {
      yellow: '黄',
      pink: '粉',
      blue: '蓝',
      green: '绿',
    } as const

    for (const base of ['light', 'dark'] as const) {
      await gotoDesign(page, `?base=${base}`)
      for (const marker of ['yellow', 'pink', 'blue', 'green'] as const) {
        await switcher(page)
          .getByRole('radiogroup', { name: '马克笔' })
          .getByRole('radio', { name: markerNames[marker] })
          .click()
        await expect(page.locator('html')).toHaveAttribute('data-marker', marker)
        for (const mode of ['普通', '花期'] as const) {
          await modeGroup(page).getByRole('radio', { name: mode }).click()
          if (mode === '花期') {
            await expect(page.locator('#root main')).toHaveAttribute('data-mode', 'flower')
          } else {
            await expect(page.locator('#root main')).not.toHaveAttribute('data-mode')
          }
          const metrics = await page.evaluate(() => ({
            scrollWidth: document.documentElement.scrollWidth,
            clientWidth: document.documentElement.clientWidth,
            bodyScrollWidth: document.body.scrollWidth,
          }))
          expect(
            metrics.scrollWidth,
            `${base}/${marker}/${mode} html`,
          ).toBeLessThanOrEqual(metrics.clientWidth)
          expect(
            metrics.bodyScrollWidth,
            `${base}/${marker}/${mode} body`,
          ).toBeLessThanOrEqual(metrics.clientWidth)
        }
      }
    }
    expect(errors).toEqual([])
  })

  test('切换花期接入 flowerTransition：出现飘花临时元素，结束后全部清除', async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await trackFlowerImages(page)
    await gotoDesign(page)
    await waitForFlowerImages(page)
    // 年历里的小月历本来就画在 canvas 上，这里只看年历以外的画布
    const canvasesBefore = await page.evaluate(
      () =>
        [...document.querySelectorAll('canvas')].filter(
          (canvas) => canvas.closest('.hd-year') === null,
        ).length,
    )
    await page.locator('#root [data-section="flower"] .hd-flower-btn').click()
    await expect(page.locator('#root main')).toHaveAttribute('data-mode', 'flower')
    await expect(page.locator('[data-flower-transition="old"]')).toHaveCount(1)
    await expect(
      page.locator('canvas[data-flower-transition="flowers"]'),
    ).toHaveCount(1)
    const state = await page.evaluate(() => {
      const main = document.querySelector('#root main')!
      const mainStyle = getComputedStyle(main)
      const bodyStyle = getComputedStyle(document.body)
      return {
        canvases: document.querySelectorAll('canvas').length,
        mainTransition: mainStyle.transitionDuration,
        bodyTransition: bodyStyle.transitionDuration,
        mainAnimation: mainStyle.animationName,
        bodyAnimation: bodyStyle.animationName,
        mainOpacity: mainStyle.opacity,
        bodyOpacity: bodyStyle.opacity,
      }
    })
    expect(canvasesBefore).toBe(0)
    expect(state).toMatchObject({
      mainTransition: '0s',
      bodyTransition: '0s',
      mainAnimation: 'none',
      bodyAnimation: 'none',
      mainOpacity: '1',
      bodyOpacity: '1',
    })
    await expect(page.locator('[data-flower-transition="old"]')).toHaveCount(0, {
      timeout: 5000,
    })
    await expect(page.locator('[data-flower-transition]')).toHaveCount(0, {
      timeout: 8000,
    })
  })
})
