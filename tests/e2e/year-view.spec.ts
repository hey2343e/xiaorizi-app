/// <reference lib="dom" />
import { expect, test } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'
import {
  gotoDesign,
  mockAdminSession,
} from './helpers.ts'

function zoomSection(page: Page): Locator {
  return page.locator('section[aria-label="年视图"]')
}

function zoomRoot(page: Page): Locator {
  return zoomSection(page).locator('.hd-zoom')
}

async function waitZoomSettled(
  page: Page,
  view: 'year' | 'month',
): Promise<void> {
  await expect
    .poll(() =>
      zoomRoot(page).evaluate((element) => ({
        view: element.getAttribute('data-view'),
        near: element.getAttribute('data-near'),
        zooming: element.hasAttribute('data-zooming'),
      })),
    )
    .toEqual({ view, near: view, zooming: false })
}

async function enterYear(page: Page): Promise<void> {
  const section = zoomSection(page)
  await section.scrollIntoViewIfNeeded()
  await section
    .getByRole('button', { name: '看 2026 年的年历', exact: true })
    .click()
  await expect(
    section.getByRole('heading', { name: '年历', level: 1 }),
  ).toBeVisible({ timeout: 5000 })
  await waitZoomSettled(page, 'year')
}

async function nextFrames(page: Page): Promise<void> {
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        requestAnimationFrame(() => {
          requestAnimationFrame(() => resolve())
        })
      }),
  )
}

async function guardPos(page: Page): Promise<number | null> {
  return page.evaluate(() => {
    const state: unknown = window.history.state
    if (state === null || typeof state !== 'object') return null
    const value = (state as Record<string, unknown>).__hdBackGuard
    return typeof value === 'number' ? value : null
  })
}

async function holidayPixelCount(
  page: Page,
  ym: string,
  day: number,
  hex?: string,
): Promise<number> {
  const [yearText, monthText] = ym.split('-')
  const year = Number(yearText)
  const month = Number(monthText)
  return page.evaluate(
    ({ year, month, ym, day, hex }) => {
      const button = document.querySelector<HTMLButtonElement>(
        `.hd-zoom .hd-mini[data-ym="${ym}"]`,
      )
      const canvas = button?.querySelector('canvas')
      if (!canvas || !button) return -1
      const width = canvas.clientWidth
      const height = canvas.clientHeight
      if (!width || !height || !canvas.width) return -1
      const raw =
        hex ??
        getComputedStyle(canvas).getPropertyValue('--hl-green').trim()
      const match = /^#([0-9a-f]{6})$/i.exec(raw)
      if (!match) return -2
      const value = Number.parseInt(match[1] ?? '', 16)
      const targetR = (value >> 16) & 255
      const targetG = (value >> 8) & 255
      const targetB = value & 255
      const rem = Number.parseFloat(
        getComputedStyle(document.documentElement).fontSize,
      )
      const cell = width / 7
      const row = 0.906 * rem
      const lead =
        (new Date(Date.UTC(year, month - 1, 1)).getUTCDay() + 6) % 7
      const x = (((day + lead - 1) % 7) + 0.5) * cell
      const y = (Math.floor((day + lead - 1) / 7) + 0.5) * row + 1
      const context = canvas.getContext('2d')
      if (!context) return -3
      const sx = canvas.width / width
      const sy = canvas.height / height
      const x0 = Math.max(0, Math.floor((x - cell / 2) * sx))
      const x1 = Math.min(canvas.width, Math.ceil((x + cell / 2) * sx))
      const y0 = Math.max(0, Math.floor((y - row / 2) * sy))
      const y1 = Math.min(canvas.height, Math.ceil((y + row / 2) * sy))
      const data = context.getImageData(x0, y0, x1 - x0, y1 - y0).data
      let count = 0
      for (let index = 0; index < data.length; index += 4) {
        if ((data[index + 3] ?? 0) < 120) continue
        if (
          Math.abs((data[index] ?? 0) - targetR) <= 30 &&
          Math.abs((data[index + 1] ?? 0) - targetG) <= 30 &&
          Math.abs((data[index + 2] ?? 0) - targetB) <= 30
        ) {
          count += 1
        }
      }
      return count
    },
    { year, month, ym, day, hex },
  )
}

async function canvasChecksum(page: Page, ym: string): Promise<string> {
  return page.evaluate((value) => {
    const canvas = document.querySelector<HTMLCanvasElement>(
      `.hd-zoom .hd-mini[data-ym="${value}"] canvas`,
    )
    const context = canvas?.getContext('2d')
    if (!canvas || !context) return ''
    const data = context.getImageData(
      0,
      0,
      canvas.width,
      canvas.height,
    ).data
    let sum = 0
    for (let index = 0; index < data.length; index += 4) {
      sum =
        (sum +
          (data[index] ?? 0) +
          (data[index + 1] ?? 0) * 3 +
          (data[index + 2] ?? 0) * 7 +
          (data[index + 3] ?? 0) * 11) %
        1_000_000_007
    }
    return `${canvas.width}x${canvas.height}:${sum}`
  }, ym)
}

async function gotoDesignFromHome(page: Page): Promise<void> {
  await mockAdminSession(page, { oldServer: true })
  await page.goto('/')
  await expect(
    page.getByRole('heading', { name: '今天', level: 1 }),
  ).toBeVisible({ timeout: 15000 })
  await page.goto('/design')
  await expect(
    page.getByRole('heading', { name: '小日子 · 组件展示页' }),
  ).toBeVisible({ timeout: 15000 })
}

test.describe('年视图（展示页）', () => {
  test('点年份进年历，点小月历进那个月，标题跟着变', async ({ page }) => {
    await gotoDesign(page)
    const section = zoomSection(page)
    await section.scrollIntoViewIfNeeded()
    await waitZoomSettled(page, 'month')
    await expect(
      section.getByRole('heading', { name: '12月', level: 1 }),
    ).toBeVisible()

    await enterYear(page)
    await expect(
      section.getByRole('heading', { name: '年历', level: 1 }),
    ).toBeVisible()

    const may = section.getByRole('button', {
      name: '2026年5月',
      exact: true,
    })
    await may.click()
    await expect(
      section.getByRole('heading', { name: '5月', level: 1 }),
    ).toBeVisible()
    await waitZoomSettled(page, 'month')
  })

  test('按 Esc 进年历，键盘 Tab 到小月历按回车回月历', async ({ page }) => {
    await gotoDesign(page)
    const section = zoomSection(page)
    await section.scrollIntoViewIfNeeded()
    await waitZoomSettled(page, 'month')

    await page.keyboard.press('Escape')
    await expect(
      section.getByRole('heading', { name: '年历', level: 1 }),
    ).toBeVisible()
    await waitZoomSettled(page, 'year')

    await section
      .getByRole('button', { name: '今天', exact: true })
      .focus()
    await page.keyboard.press('Tab')
    await expect
      .poll(() =>
        page.evaluate(
          () => document.activeElement?.classList.contains('hd-mini') ?? false,
        ),
      )
      .toBe(true)
    const label = await page.evaluate(
      () => document.activeElement?.getAttribute('aria-label') ?? '',
    )
    const matched = /^(\d{4})年(\d{1,2})月$/.exec(label)
    expect(matched).not.toBeNull()
    const monthNumber = Number(matched?.[2] ?? '0')
    await page.keyboard.press('Enter')
    await expect(
      section.getByRole('heading', {
        name: `${monthNumber}月`,
        level: 1,
      }),
    ).toBeVisible()
    await waitZoomSettled(page, 'month')
  })

  test('别的月份点今天先回年历再进本月；年历里点今天直接进本月', async ({
    page,
  }) => {
    await gotoDesign(page)
    const section = zoomSection(page)
    await section.scrollIntoViewIfNeeded()
    await waitZoomSettled(page, 'month')
    await enterYear(page)

    await section
      .getByRole('button', { name: '2026年8月', exact: true })
      .click()
    await expect(
      section.getByRole('heading', { name: '8月', level: 1 }),
    ).toBeVisible()
    await waitZoomSettled(page, 'month')

    await page.evaluate(() => {
      const root = document.querySelector('.hd-zoom')
      if (!root) return
      const seen: string[] = []
      ;(window as unknown as { __yearNearSeen?: string[] }).__yearNearSeen =
        seen
      const observer = new MutationObserver(() => {
        const near = root.getAttribute('data-near')
        if (near && seen[seen.length - 1] !== near) seen.push(near)
      })
      observer.observe(root, {
        attributes: true,
        attributeFilter: ['data-near'],
      })
    })
    const today = section.getByRole('button', {
      name: '今天',
      exact: true,
    })
    await today.click()
    await expect(
      section.getByRole('heading', { name: '12月', level: 1 }),
    ).toBeVisible({ timeout: 5000 })
    await waitZoomSettled(page, 'month')
    const seen = await page.evaluate(
      () =>
        (window as unknown as { __yearNearSeen?: string[] }).__yearNearSeen ??
        [],
    )
    expect(seen).toContain('year')

    // 再回到 8 月，从年历里点今天，应该直接放大进 12 月
    await enterYear(page)
    await section
      .getByRole('button', { name: '2026年8月', exact: true })
      .click()
    await expect(
      section.getByRole('heading', { name: '8月', level: 1 }),
    ).toBeVisible()
    await waitZoomSettled(page, 'month')
    await enterYear(page)
    await today.click()
    await expect(
      section.getByRole('heading', { name: '12月', level: 1 }),
    ).toBeVisible({ timeout: 5000 })
    await waitZoomSettled(page, 'month')
  })

  test('年历里按返回先回月历，再按才离开；点小月历出来按一次返回就离开', async ({
    page,
  }) => {
    await gotoDesignFromHome(page)
    const section = zoomSection(page)
    await section.scrollIntoViewIfNeeded()
    await waitZoomSettled(page, 'month')
    await enterYear(page)

    await page.goBack()
    await expect(
      section.getByRole('heading', { name: '12月', level: 1 }),
    ).toBeVisible()
    await waitZoomSettled(page, 'month')
    await expect.poll(() => guardPos(page)).toBeNull()

    await page.goBack()
    await expect(page).toHaveURL('/')
    await expect(
      page.getByRole('heading', { name: '今天', level: 1 }),
    ).toBeVisible({ timeout: 15000 })

    await page.goto('/design')
    await expect(
      page.getByRole('heading', { name: '小日子 · 组件展示页' }),
    ).toBeVisible({ timeout: 15000 })
    await section.scrollIntoViewIfNeeded()
    await waitZoomSettled(page, 'month')
    await enterYear(page)
    await section
      .getByRole('button', { name: '2026年5月', exact: true })
      .click()
    await expect(
      section.getByRole('heading', { name: '5月', level: 1 }),
    ).toBeVisible()
    await waitZoomSettled(page, 'month')
    await expect.poll(() => guardPos(page)).toBeNull()
    await page.goBack()
    await expect(page).toHaveURL('/')
    await expect(
      page.getByRole('heading', { name: '今天', level: 1 }),
    ).toBeVisible({ timeout: 15000 })
  })

  test('动画中途反向，最后停在目标月，不留内联 transform 和 opacity', async ({
    page,
  }) => {
    await gotoDesign(page)
    const section = zoomSection(page)
    await section.scrollIntoViewIfNeeded()
    await waitZoomSettled(page, 'month')

    await section
      .getByRole('button', { name: '看 2026 年的年历', exact: true })
      .click()
    await page.waitForFunction(
      () => {
        const root = document.querySelector<HTMLElement>('.hd-zoom')
        if (!root || !root.hasAttribute('data-zooming')) return false
        if (root.getAttribute('data-near') !== 'year') return false
        const title = Number.parseFloat(
          root.style.getPropertyValue('--hd-title') || '0',
        )
        return title >= 0.7 && title < 1
      },
      undefined,
      { timeout: 3000 },
    )
    await page.evaluate(() => {
      document
        .querySelector<HTMLButtonElement>(
          '.hd-zoom .hd-mini[data-ym="2026-5"]',
        )
        ?.click()
    })
    await expect(
      section.getByRole('heading', { name: '5月', level: 1 }),
    ).toBeVisible({ timeout: 5000 })
    await waitZoomSettled(page, 'month')

    const leftover = await page.evaluate(() => {
      const nodes = [
        ...document.querySelectorAll<HTMLElement>(
          '.hd-zoom .hd-year, .hd-zoom .hd-days, .hd-zoom .hd-mini',
        ),
      ]
      return nodes.filter(
        (node) =>
          node.style.transform !== '' || node.style.opacity !== '',
      ).length
    })
    expect(leftover).toBe(0)
  })

  test('年历里月历不能被键盘碰到，月历里年历不能被键盘碰到', async ({
    page,
  }) => {
    await gotoDesign(page)
    const section = zoomSection(page)
    await section.scrollIntoViewIfNeeded()
    await waitZoomSettled(page, 'month')

    const inMonth = await section.evaluate((element) => ({
      yearInert:
        element.querySelector<HTMLElement>('.hd-year')?.inert ?? false,
      monthInert:
        element.querySelector<HTMLElement>('.hd-cal')?.inert ?? false,
      miniFocusable: (() => {
        const mini = element.querySelector<HTMLElement>(
          '.hd-mini[data-ym="2026-5"]',
        )
        mini?.focus()
        return mini !== null && document.activeElement === mini
      })(),
    }))
    expect(inMonth).toEqual({
      yearInert: true,
      monthInert: false,
      miniFocusable: false,
    })

    await enterYear(page)
    const inYear = await section.evaluate((element) => ({
      yearInert:
        element.querySelector<HTMLElement>('.hd-year')?.inert ?? false,
      monthInert:
        element.querySelector<HTMLElement>('.hd-cal')?.inert ?? false,
      selectorInert:
        element.querySelector<HTMLElement>('.hd-zoom__month')?.inert ?? false,
      miniFocusable: (() => {
        const mini = element.querySelector<HTMLElement>(
          '.hd-mini[data-ym="2026-5"]',
        )
        mini?.focus()
        return mini !== null && document.activeElement === mini
      })(),
      monthFocusable: (() => {
        const cell = element.querySelector<HTMLElement>(
          '.hd-page[data-at="now"] .hd-cell',
        )
        cell?.focus()
        return cell !== null && document.activeElement === cell
      })(),
    }))
    expect(inYear).toEqual({
      yearInert: false,
      monthInert: true,
      selectorInert: true,
      miniFocusable: true,
      monthFocusable: false,
    })
  })

  test('减少动态效果时直接切换', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await gotoDesign(page)
    const section = zoomSection(page)
    await section.scrollIntoViewIfNeeded()
    await waitZoomSettled(page, 'month')

    await section
      .getByRole('button', { name: '看 2026 年的年历', exact: true })
      .click()
    await expect(
      section.getByRole('heading', { name: '年历', level: 1 }),
    ).toBeVisible()
    expect(
      await zoomRoot(page).evaluate(
        (element) => element.hasAttribute('data-zooming'),
      ),
    ).toBe(false)
    await waitZoomSettled(page, 'year')

    await section
      .getByRole('button', { name: '2026年8月', exact: true })
      .click()
    await expect(
      section.getByRole('heading', { name: '8月', level: 1 }),
    ).toBeVisible()
    expect(
      await zoomRoot(page).evaluate(
        (element) => element.hasAttribute('data-zooming'),
      ),
    ).toBe(false)
    await waitZoomSettled(page, 'month')

    await section
      .getByRole('button', { name: '今天', exact: true })
      .click()
    await expect(
      section.getByRole('heading', { name: '12月', level: 1 }),
    ).toBeVisible()
    expect(
      await zoomRoot(page).evaluate(
        (element) => element.hasAttribute('data-zooming'),
      ),
    ).toBe(false)
    await waitZoomSettled(page, 'month')
  })

  test('本月小月历名字带本月，2026 年 10 月放假那几天画布上有颜色', async ({
    page,
  }) => {
    await gotoDesign(page)
    const section = zoomSection(page)
    await section.scrollIntoViewIfNeeded()
    await waitZoomSettled(page, 'month')
    await enterYear(page)

    await expect(
      section.locator('.hd-mini[data-ym="2026-12"]'),
    ).toHaveAttribute('aria-label', '2026年12月，本月')
    await expect(
      section.locator('.hd-mini[data-ym="2026-11"]'),
    ).toHaveAttribute('aria-label', '2026年11月')

    const october = section.locator(
      '.hd-mini[data-ym="2026-10"]',
    )
    await october.scrollIntoViewIfNeeded()
    await expect
      .poll(() => holidayPixelCount(page, '2026-10', 1))
      .toBeGreaterThan(100)
    const holiday = await holidayPixelCount(page, '2026-10', 1)
    const ordinary = await holidayPixelCount(page, '2026-10', 20)
    expect(holiday).toBeGreaterThan(100)
    expect(ordinary).toBeLessThan(10)
  })

  test('320、390 宽和 125% 字号不横向滚动；浅色和夜间换底色后画布重画', async ({
    page,
  }) => {
    await gotoDesign(page)
    const section = zoomSection(page)
    await section.scrollIntoViewIfNeeded()
    await waitZoomSettled(page, 'month')

    for (const width of [320, 390]) {
      await page.setViewportSize({ width, height: 844 })
      for (const fontSize of ['100%', '125%']) {
        await page.evaluate((size) => {
          document.documentElement.style.fontSize = size
        }, fontSize)
        await nextFrames(page)
        const metrics = await page.evaluate(() => {
          const doc = document.documentElement
          const year = document.querySelector<HTMLElement>('.hd-year')
          return {
            scrollWidth: doc.scrollWidth,
            clientWidth: doc.clientWidth,
            bodyScrollWidth: document.body.scrollWidth,
            yearScrollWidth: year?.scrollWidth ?? 0,
            yearClientWidth: year?.clientWidth ?? 0,
          }
        })
        const label = `${width}px ${fontSize}`
        expect(metrics.scrollWidth, label).toBeLessThanOrEqual(
          metrics.clientWidth,
        )
        expect(metrics.bodyScrollWidth, label).toBeLessThanOrEqual(
          metrics.clientWidth,
        )
        expect(metrics.yearScrollWidth, label).toBeLessThanOrEqual(
          metrics.yearClientWidth + 1,
        )
      }
    }

    await page.setViewportSize({ width: 390, height: 844 })
    await page.evaluate(() => {
      document.documentElement.style.fontSize = '100%'
    })
    await section.scrollIntoViewIfNeeded()
    await waitZoomSettled(page, 'month')
    await enterYear(page)
    const october = section.locator('.hd-mini[data-ym="2026-10"]')
    await october.scrollIntoViewIfNeeded()
    await expect
      .poll(() => holidayPixelCount(page, '2026-10', 1))
      .toBeGreaterThan(100)
    const lightChecksum = await canvasChecksum(page, '2026-10')
    const lightColor = await page.evaluate(() =>
      getComputedStyle(document.documentElement)
        .getPropertyValue('--hl-green')
        .trim(),
    )
    expect(lightColor.toUpperCase()).toBe('#C9EDA8')

    const theme = page.locator('#root [data-section="theme"]')
    await theme
      .getByRole('radiogroup', { name: '底色' })
      .getByRole('radio', { name: '夜间手账' })
      .click()
    await expect(page.locator('html')).toHaveAttribute('data-paper', 'dark')
    await expect
      .poll(() => holidayPixelCount(page, '2026-10', 1, '#36501F'))
      .toBeGreaterThan(100)
    const darkChecksum = await canvasChecksum(page, '2026-10')
    expect(darkChecksum).not.toBe(lightChecksum)

    await theme
      .getByRole('radiogroup', { name: '底色' })
      .getByRole('radio', { name: '浅色纸' })
      .click()
    await expect(page.locator('html')).toHaveAttribute('data-paper', 'light')
    await expect
      .poll(() => holidayPixelCount(page, '2026-10', 1, '#C9EDA8'))
      .toBeGreaterThan(100)
    const lightAgain = await canvasChecksum(page, '2026-10')
    expect(lightAgain).not.toBe(darkChecksum)
  })

  test('离开页面时销毁缩放和小月历，严格模式下只挂一份监听', async ({
    page,
  }) => {
    await page.addInitScript(() => {
      interface Counters {
        intersection: number
        resize: number
        mutation: number
        stage: number
        pages: number
        zoom: number
      }
      const counters: Counters = {
        intersection: 0,
        resize: 0,
        mutation: 0,
        stage: 0,
        pages: 0,
        zoom: 0,
      }
      ;(
        window as unknown as { __zoomCleanup?: Counters }
      ).__zoomCleanup = counters

      const patchObserver = (
        name: string,
        key: 'intersection' | 'resize' | 'mutation',
      ): void => {
        const constructor = (
          window as unknown as Record<string, unknown>
        )[name] as { prototype?: Record<string, unknown> } | undefined
        const prototype = constructor?.prototype
        if (!prototype) return
        const observe = prototype.observe as (
          this: object,
          ...args: unknown[]
        ) => void
        const disconnect = prototype.disconnect as (
          this: object,
        ) => void
        const active = new WeakSet<object>()
        prototype.observe = function (
          this: object,
          ...args: unknown[]
        ): void {
          if (!active.has(this)) {
            active.add(this)
            counters[key] += 1
          }
          observe.apply(this, args)
        }
        prototype.disconnect = function (this: object): void {
          if (active.has(this)) {
            active.delete(this)
            counters[key] -= 1
          }
          disconnect.call(this)
        }
      }
      patchObserver('IntersectionObserver', 'intersection')
      patchObserver('ResizeObserver', 'resize')
      patchObserver('MutationObserver', 'mutation')

      const prototype = EventTarget.prototype as object as {
        addEventListener: (...args: unknown[]) => void
        removeEventListener: (...args: unknown[]) => void
      }
      const add = prototype.addEventListener
      const remove = prototype.removeEventListener
      const adjust = (target: EventTarget, delta: number): void => {
        if (!(target instanceof Element)) return
        if (target.matches('.hd-zoom__stage')) counters.stage += delta
        if (
          target.matches('.hd-pages') &&
          target.closest('.hd-zoom__stage') !== null
        ) {
          counters.pages += delta
        }
        if (
          target.matches('.hd-zoom') ||
          target.matches('.hd-zoom__stage') ||
          target.closest('.hd-zoom') !== null
        ) {
          counters.zoom += delta
        }
      }
      prototype.addEventListener = function (
        this: EventTarget,
        ...args: unknown[]
      ): void {
        adjust(this, 1)
        add.apply(this, args)
      }
      prototype.removeEventListener = function (
        this: EventTarget,
        ...args: unknown[]
      ): void {
        adjust(this, -1)
        remove.apply(this, args)
      }
    })
    await mockAdminSession(page, { oldServer: true })
    await page.goto('/')
    await expect(
      page.getByRole('heading', { name: '今天', level: 1 }),
    ).toBeVisible({ timeout: 15000 })
    const readCounters = (): Promise<Record<string, number>> =>
      page.evaluate(
        () =>
          ({
            ...(window as unknown as { __zoomCleanup?: Record<string, number> })
              .__zoomCleanup,
          }) as Record<string, number>,
      )
    const baseline = await readCounters()

    await page.evaluate(() => {
      window.history.pushState({}, '', '/design')
      window.dispatchEvent(new PopStateEvent('popstate'))
    })
    await expect(
      page.getByRole('heading', { name: '小日子 · 组件展示页' }),
    ).toBeVisible({ timeout: 15000 })
    const section = zoomSection(page)
    await section.scrollIntoViewIfNeeded()
    await waitZoomSettled(page, 'month')
    const active = await readCounters()
    expect(active.stage! - baseline.stage!).toBe(6)
    expect(active.pages! - baseline.pages!).toBe(5)
    expect(active.zoom! - baseline.zoom!).toBe(11)

    await page.evaluate(() => {
      window.history.pushState({}, '', '/')
      window.dispatchEvent(new PopStateEvent('popstate'))
    })
    await expect(
      page.getByRole('heading', { name: '小日子 · 组件展示页' }),
    ).toHaveCount(0)
    await expect(
      page.getByRole('heading', { name: '今天', level: 1 }),
    ).toBeVisible({ timeout: 15000 })
    await expect
      .poll(async () => {
        const after = await readCounters()
        return {
          intersection: after.intersection! - baseline.intersection!,
          resize: after.resize! - baseline.resize!,
          stage: after.stage! - baseline.stage!,
          pages: after.pages! - baseline.pages!,
          zoom: after.zoom! - baseline.zoom!,
        }
      })
      .toEqual({
        intersection: 0,
        resize: 0,
        stage: 0,
        pages: 0,
        zoom: 0,
      })
    const finalCounters = await readCounters()
    // Playwright 自己会在页面里挂一个 MutationObserver，这里只确认没有多出我们的
    expect(
      finalCounters.mutation! - baseline.mutation!,
    ).toBeLessThanOrEqual(1)
  })
})
