/// <reference lib="dom" />
import { expect, test } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'
import {
  clickNav,
  createFakePrefs,
  expectTodayPage,
  mockCalendarApi,
  mockPrefsApi,
  type FakeCalendarEvent,
} from './helpers.ts'
import {
  dialog,
  fillEventTitle,
  setDateField,
  waitSheetIn,
} from './calendar-edit-helpers.ts'

const TODAY = '2026-12-24'

/** 假的登录、日程、分类接口；数据仍走浏览器里的 route，不连线上。 */
async function mockCalendarAccount(
  page: Page,
  options: { events?: readonly FakeCalendarEvent[] } = {},
): Promise<void> {
  const fake = createFakePrefs({
    theme: { v: 1, marker: 'yellow', base: 'light' },
  })
  await mockPrefsApi(page, fake)
  await mockCalendarApi(page, options)
  await page.route('**/api/auth/me', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        user: { username: 'xiaoman', nickname: '小满', role: 'user' },
        prefs: fake.authPrefs(),
      }),
    }),
  )
  await page.route('**/api/auth/recovery-codes', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: '{"remaining":7}',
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

async function gotoCalendar(
  page: Page,
  options: { events?: readonly FakeCalendarEvent[] } = {},
): Promise<void> {
  await page.clock.install({
    time: new Date('2026-12-24T09:00:00+08:00'),
  })
  await mockCalendarAccount(page, options)
  await page.goto('/calendar')
  await expect(heading(page, '12月')).toBeVisible({ timeout: 15000 })
  await waitZoomSettled(page, 'month')
}

async function gotoCalendarFromHome(
  page: Page,
  options: { events?: readonly FakeCalendarEvent[] } = {},
): Promise<void> {
  await page.clock.install({
    time: new Date('2026-12-24T09:00:00+08:00'),
  })
  await mockCalendarAccount(page, options)
  await page.goto('/')
  await expectTodayPage(page)
  await clickNav(page, '日历')
  await expect(heading(page, '12月')).toBeVisible({ timeout: 15000 })
  await waitZoomSettled(page, 'month')
}

function heading(page: Page, name: string): Locator {
  return page.getByRole('heading', { name, level: 1 })
}

function zoomRoot(page: Page): Locator {
  return page.locator('.hd-zoom')
}

function yearButton(page: Page): Locator {
  return page.getByRole('button', { name: /^看 \d{4} 年的年历$/ })
}

function topAddButton(page: Page): Locator {
  return page.locator('.hd-topbar__tools button[aria-label="添加日程"]')
}

function nowCell(page: Page, date: string): Locator {
  return page
    .locator('.hd-page[data-at="now"]')
    .locator(`.hd-cell[data-date="${date}"]`)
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
  await yearButton(page).click()
  await expect(heading(page, '年历')).toBeVisible({ timeout: 5000 })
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

async function dragHorizontal(
  page: Page,
  target: Locator,
  direction: 'left' | 'right',
): Promise<void> {
  const box = await target.boundingBox()
  if (!box) throw new Error('找不到可以滑动的月历')
  const y = box.y + box.height / 2
  const startX =
    direction === 'left' ? box.x + box.width * 0.82 : box.x + box.width * 0.18
  const endX =
    direction === 'left' ? box.x + box.width * 0.18 : box.x + box.width * 0.82
  await page.mouse.move(startX, y)
  await page.mouse.down()
  for (let step = 1; step <= 8; step += 1) {
    await page.mouse.move(startX + ((endX - startX) * step) / 8, y)
    await page.waitForTimeout(6)
  }
  await page.mouse.up()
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

async function drawnMiniCount(page: Page): Promise<number> {
  return page.evaluate(
    () =>
      [...document.querySelectorAll<HTMLCanvasElement>('.hd-mini canvas')].filter(
        (canvas) => canvas.width !== 300 || canvas.height !== 150,
      ).length,
  )
}

interface FiberLike {
  memoizedProps?: unknown
  memoizedState?: unknown
  return?: FiberLike | null
}

function readYearViewHooksScript(): void {
  // 在页面里执行：找到 .hd-year 所属的 YearView 组件 fiber，记下它的 hooks 链表头
  const el = document.querySelector<HTMLElement>('.hd-year')
  if (!el) throw new Error('找不到年历')
  const key = Object.keys(el).find((name) =>
    name.startsWith('__reactFiber$'),
  )
  if (!key) throw new Error('找不到 React fiber')
  let fiber = (el as unknown as Record<string, FiberLike | undefined>)[key]
  while (fiber) {
    const props = fiber.memoizedProps
    if (
      props &&
      typeof props === 'object' &&
      'year' in props &&
      'today' in props &&
      'inYear' in props
    ) {
      break
    }
    fiber = fiber.return ?? undefined
  }
  if (!fiber) throw new Error('找不到 YearView fiber')
  ;(
    window as unknown as { __yearViewHooks?: unknown }
  ).__yearViewHooks = fiber.memoizedState
}

async function captureYearViewHooks(page: Page): Promise<void> {
  await page.evaluate(readYearViewHooksScript)
}

async function yearViewDidNotRender(page: Page): Promise<boolean> {
  return page.evaluate(() => {
    const el = document.querySelector<HTMLElement>('.hd-year')
    if (!el) return false
    const key = Object.keys(el).find((name) =>
      name.startsWith('__reactFiber$'),
    )
    if (!key) return false
    let fiber = (el as unknown as Record<string, FiberLike | undefined>)[key]
    while (fiber) {
      const props = fiber.memoizedProps
      if (
        props &&
        typeof props === 'object' &&
        'year' in props &&
        'today' in props &&
        'inYear' in props
      ) {
        break
      }
      fiber = fiber.return ?? undefined
    }
    if (!fiber) return false
    return (
      fiber.memoizedState ===
      (window as unknown as { __yearViewHooks?: unknown }).__yearViewHooks
    )
  })
}

function sampleEvent(): FakeCalendarEvent {
  return {
    id: 'event-demo',
    kind: 'event',
    title: '开会',
    date: TODAY,
    startTime: '09:00',
    endTime: '10:00',
  }
}

test.describe('年视图（日历页）', () => {
  test('点年份进年历，点小月历进那个月，标题跟着变', async ({
    page,
  }) => {
    await gotoCalendar(page)
    await expect(heading(page, '12月')).toBeVisible()
    await expect(yearButton(page)).toBeVisible()

    await enterYear(page)
    await expect(heading(page, '年历')).toBeVisible()

    const may = page.locator('.hd-mini[data-ym="2026-5"]')
    await may.click()
    await expect(heading(page, '5月')).toBeVisible()
    await waitZoomSettled(page, 'month')
    await expect(page.locator('.hd-dayview')).toHaveAttribute(
      'aria-label',
      '5月1日的安排',
    )
  })

  test('按 Esc 进年历，键盘 Tab 到小月历按回车回月历', async ({
    page,
  }) => {
    await gotoCalendar(page)
    await waitZoomSettled(page, 'month')

    await page.keyboard.press('Escape')
    await expect(heading(page, '年历')).toBeVisible()
    await waitZoomSettled(page, 'year')

    await page
      .getByRole('button', { name: '今天', exact: true })
      .focus()
    await page.keyboard.press('Tab')
    await expect(
      page.getByRole('button', { name: '添加日程', exact: true }),
    ).toBeFocused()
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
      heading(page, `${monthNumber}月`),
    ).toBeVisible()
    await waitZoomSettled(page, 'month')
  })

  test('别的月份点今天先回年历再进本月；年历里点今天直接进本月，选中的是今天', async ({
    page,
  }) => {
    await gotoCalendar(page)
    await waitZoomSettled(page, 'month')
    await enterYear(page)

    await page.locator('.hd-mini[data-ym="2026-8"]').click()
    await expect(heading(page, '8月')).toBeVisible()
    await waitZoomSettled(page, 'month')
    await expect(page.locator('.hd-dayview')).toHaveAttribute(
      'aria-label',
      '8月1日的安排',
    )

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
    const today = page.getByRole('button', {
      name: '今天',
      exact: true,
    })
    await today.click()
    await expect(heading(page, '12月')).toBeVisible({ timeout: 5000 })
    await waitZoomSettled(page, 'month')
    await expect(page.locator('.hd-dayview')).toHaveAttribute(
      'aria-label',
      '12月24日的安排',
    )
    const seen = await page.evaluate(
      () =>
        (window as unknown as { __yearNearSeen?: string[] }).__yearNearSeen ??
        [],
    )
    expect(seen).toContain('year')

    // 再回到 8 月，从年历里点今天，应该直接放大进 12 月
    await enterYear(page)
    await page.locator('.hd-mini[data-ym="2026-8"]').click()
    await expect(heading(page, '8月')).toBeVisible()
    await waitZoomSettled(page, 'month')
    await enterYear(page)
    await today.click()
    await expect(heading(page, '12月')).toBeVisible({ timeout: 5000 })
    await waitZoomSettled(page, 'month')
    await expect(page.locator('.hd-dayview')).toHaveAttribute(
      'aria-label',
      '12月24日的安排',
    )
  })

  test('点开一天时按 Esc 先收起，再按才进年历', async ({ page }) => {
    await gotoCalendar(page)
    await nowCell(page, TODAY).click()
    await expect(nowCell(page, TODAY)).toHaveAttribute(
      'aria-expanded',
      'true',
    )
    await page.keyboard.press('Escape')
    await expect(nowCell(page, TODAY)).toHaveAttribute(
      'aria-expanded',
      'false',
    )
    await waitZoomSettled(page, 'month')
    await expect(heading(page, '12月')).toBeVisible()

    await page.keyboard.press('Escape')
    await expect(heading(page, '年历')).toBeVisible()
    await waitZoomSettled(page, 'year')
  })

  test('年历里按返回先回月历，再按才离开；点小月历出来按一次返回就离开', async ({
    page,
  }) => {
    await gotoCalendarFromHome(page)
    await waitZoomSettled(page, 'month')
    await enterYear(page)

    await page.goBack()
    await expect(heading(page, '12月')).toBeVisible()
    await waitZoomSettled(page, 'month')
    await expect.poll(() => guardPos(page)).toBeNull()

    await page.goBack()
    await expect(page).toHaveURL('/')
    await expect(
      page.getByRole('heading', { name: '今天', level: 1 }),
    ).toBeVisible({ timeout: 15000 })

    await clickNav(page, '日历')
    await expect(heading(page, '12月')).toBeVisible({ timeout: 15000 })
    await waitZoomSettled(page, 'month')
    await enterYear(page)
    await page.locator('.hd-mini[data-ym="2026-5"]').click()
    await expect(heading(page, '5月')).toBeVisible()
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
    await gotoCalendar(page)
    await waitZoomSettled(page, 'month')

    await yearButton(page).click()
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
    await expect(heading(page, '5月')).toBeVisible({ timeout: 5000 })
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
    await gotoCalendar(page)
    await waitZoomSettled(page, 'month')

    const inMonth = await zoomRoot(page).evaluate((element) => ({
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
    const inYear = await zoomRoot(page).evaluate((element) => ({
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

  test('换到周、日、列表、课表就没有年历，回到月又有', async ({
    page,
  }) => {
    await gotoCalendar(page)
    await expect(page.locator('.hd-year')).toHaveCount(1)
    const viewGroup = page.getByRole('radiogroup', { name: '看哪种' })
    for (const label of ['周', '日', '列表', '课表']) {
      await viewGroup
        .getByRole('radio', { name: label, exact: true })
        .click()
      await expect(heading(page, '日历')).toBeVisible()
      await expect(page.locator('.hd-year')).toHaveCount(0)
      await expect(page.locator('.hd-cal')).toHaveCount(0)
    }
    await viewGroup.getByRole('radio', { name: '月', exact: true }).click()
    await expect(heading(page, '12月')).toBeVisible()
    await expect(page.locator('.hd-year')).toHaveCount(1)
    await waitZoomSettled(page, 'month')
  })

  test('减少动态效果时直接切换', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await gotoCalendar(page)
    await waitZoomSettled(page, 'month')

    await yearButton(page).click()
    await expect(heading(page, '年历')).toBeVisible()
    expect(
      await zoomRoot(page).evaluate(
        (element) => element.hasAttribute('data-zooming'),
      ),
    ).toBe(false)
    await waitZoomSettled(page, 'year')

    await page.locator('.hd-mini[data-ym="2026-8"]').click()
    await expect(heading(page, '8月')).toBeVisible()
    expect(
      await zoomRoot(page).evaluate(
        (element) => element.hasAttribute('data-zooming'),
      ),
    ).toBe(false)
    await waitZoomSettled(page, 'month')

    await page
      .getByRole('button', { name: '今天', exact: true })
      .click()
    await expect(heading(page, '12月')).toBeVisible()
    await expect(page.locator('.hd-dayview')).toHaveAttribute(
      'aria-label',
      '12月24日的安排',
    )
    expect(
      await zoomRoot(page).evaluate(
        (element) => element.hasAttribute('data-zooming'),
      ),
    ).toBe(false)
    await waitZoomSettled(page, 'month')
  })

  test('320、360、390 宽和 100%/125% 字号，浅色和夜间，月历和年历都没有横向滚动；换底色后画布重画', async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await gotoCalendar(page)

    const assertNoOverflow = async (label: string): Promise<void> => {
      await nextFrames(page)
      const metrics = await page.evaluate(() => {
        const doc = document.documentElement
        const year = document.querySelector<HTMLElement>('.hd-year')
        const cal = document.querySelector<HTMLElement>('.hd-cal')
        return {
          scrollWidth: doc.scrollWidth,
          clientWidth: doc.clientWidth,
          bodyScrollWidth: document.body.scrollWidth,
          yearScrollWidth: year?.scrollWidth ?? 0,
          yearClientWidth: year?.clientWidth ?? 0,
          calScrollWidth: cal?.scrollWidth ?? 0,
          calClientWidth: cal?.clientWidth ?? 0,
        }
      })
      expect(metrics.scrollWidth, label).toBeLessThanOrEqual(
        metrics.clientWidth,
      )
      expect(metrics.bodyScrollWidth, label).toBeLessThanOrEqual(
        metrics.clientWidth,
      )
      expect(metrics.yearScrollWidth, label).toBeLessThanOrEqual(
        metrics.yearClientWidth + 1,
      )
      expect(metrics.calScrollWidth, label).toBeLessThanOrEqual(
        metrics.calClientWidth + 1,
      )
    }

    for (const base of ['light', 'dark'] as const) {
      await page.evaluate((paper) => {
        document.documentElement.setAttribute('data-paper', paper)
      }, base)
      for (const width of [320, 360, 390]) {
        await page.setViewportSize({ width, height: 844 })
        for (const fontSize of ['100%', '125%']) {
          await page.evaluate((size) => {
            document.documentElement.style.fontSize = size
          }, fontSize)
          await waitZoomSettled(page, 'month')
          await assertNoOverflow(`${base} ${width}px ${fontSize} 月历`)
          await enterYear(page)
          await assertNoOverflow(`${base} ${width}px ${fontSize} 年历`)
          await page.locator('.hd-mini[data-ym="2026-12"]').click()
          await expect(heading(page, '12月')).toBeVisible()
          await waitZoomSettled(page, 'month')
        }
      }
    }

    await page.setViewportSize({ width: 390, height: 844 })
    await page.evaluate(() => {
      document.documentElement.style.fontSize = '100%'
      document.documentElement.setAttribute('data-paper', 'light')
    })
    await waitZoomSettled(page, 'month')
    await enterYear(page)
    const october = page.locator('.hd-mini[data-ym="2026-10"]')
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

    await page.evaluate(() => {
      document.documentElement.setAttribute('data-paper', 'dark')
    })
    await expect(page.locator('html')).toHaveAttribute('data-paper', 'dark')
    await expect
      .poll(() => holidayPixelCount(page, '2026-10', 1, '#36501F'))
      .toBeGreaterThan(100)
    const darkChecksum = await canvasChecksum(page, '2026-10')
    expect(darkChecksum).not.toBe(lightChecksum)

    await page.evaluate(() => {
      document.documentElement.setAttribute('data-paper', 'light')
    })
    await expect(page.locator('html')).toHaveAttribute('data-paper', 'light')
    await expect
      .poll(() => holidayPixelCount(page, '2026-10', 1, '#C9EDA8'))
      .toBeGreaterThan(100)
    const lightAgain = await canvasChecksum(page, '2026-10')
    expect(lightAgain).not.toBe(darkChecksum)
  })

  test('本月小月历名字带本月，2026 年 10 月放假那几天画布上有颜色', async ({
    page,
  }) => {
    await gotoCalendar(page)
    await enterYear(page)

    await expect(
      page.locator('.hd-mini[data-ym="2026-12"]'),
    ).toHaveAttribute('aria-label', '2026年12月，本月')
    await expect(
      page.locator('.hd-mini[data-ym="2026-11"]'),
    ).toHaveAttribute('aria-label', '2026年11月')

    const october = page.locator('.hd-mini[data-ym="2026-10"]')
    await october.scrollIntoViewIfNeeded()
    await expect
      .poll(() => holidayPixelCount(page, '2026-10', 1))
      .toBeGreaterThan(100)
    const holiday = await holidayPixelCount(page, '2026-10', 1)
    const ordinary = await holidayPixelCount(page, '2026-10', 20)
    expect(holiday).toBeGreaterThan(100)
    expect(ordinary).toBeLessThan(10)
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
    await page.clock.install({
      time: new Date('2026-12-24T09:00:00+08:00'),
    })
    await mockCalendarAccount(page)
    await page.goto('/')
    await expectTodayPage(page)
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

    await clickNav(page, '日历')
    await expect(heading(page, '12月')).toBeVisible({ timeout: 15000 })
    await waitZoomSettled(page, 'month')
    const active = await readCounters()
    expect(active.stage! - baseline.stage!).toBe(6)
    expect(active.pages! - baseline.pages!).toBe(5)
    expect(active.zoom! - baseline.zoom!).toBe(17)

    await clickNav(page, '今天')
    await expect(page).toHaveURL('/')
    await expect(heading(page, '今天')).toBeVisible({ timeout: 15000 })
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

  test('年历里点「+」加的是月历选中的那天，存好以后回到月历能看到', async ({
    page,
  }) => {
    await gotoCalendar(page)
    await enterYear(page)
    await topAddButton(page).click()
    const sheet = dialog(page, '添加日程')
    await waitSheetIn(sheet)
    await expect(
      sheet.getByRole('button', { name: /^日期：12月24日/ }),
    ).toBeVisible()
    await fillEventTitle(sheet, '年历里加的')
    await sheet.getByRole('button', { name: '保存', exact: true }).click()
    await expect(sheet).toHaveCount(0)
    await expect(heading(page, '12月')).toBeVisible({ timeout: 5000 })
    await waitZoomSettled(page, 'month')
    await expect(page.locator('.hd-dayview')).toHaveAttribute(
      'aria-label',
      '12月24日的安排',
    )
    await expect(
      nowCell(page, TODAY).locator('.hd-bar').filter({ hasText: '年历里加的' }),
    ).toBeVisible()
  })

  test('年历里点「+」把日期改到别的月份，存好后放大进那个月并选中那天', async ({
    page,
  }) => {
    await gotoCalendar(page)
    await enterYear(page)
    await topAddButton(page).click()
    const sheet = dialog(page, '添加日程')
    await waitSheetIn(sheet)
    await fillEventTitle(sheet, '跨月加的')
    await setDateField(page, sheet, '日期', '2027-01-15')
    await sheet.getByRole('button', { name: '保存', exact: true }).click()
    await expect(sheet).toHaveCount(0)
    await expect(heading(page, '1月')).toBeVisible({ timeout: 5000 })
    await waitZoomSettled(page, 'month')
    await expect(nowCell(page, '2027-01-15')).toHaveAttribute(
      'data-selected',
      '',
    )
    await expect(
      nowCell(page, '2027-01-15')
        .locator('.hd-bar')
        .filter({ hasText: '跨月加的' }),
    ).toBeVisible()
  })

  test('点开一天时点年份先收起那一天，返回一次回到月历，再返回才离开', async ({
    page,
  }) => {
    await gotoCalendarFromHome(page)
    await nowCell(page, TODAY).click()
    await expect(nowCell(page, TODAY)).toHaveAttribute(
      'aria-expanded',
      'true',
    )
    await page
      .locator('.hd-page[data-at="now"] .hd-days')
      .waitFor({ state: 'attached' })
    await yearButton(page).click()
    await expect(nowCell(page, TODAY)).toHaveAttribute(
      'aria-expanded',
      'false',
    )
    await expect(heading(page, '年历')).toBeVisible({ timeout: 5000 })
    await waitZoomSettled(page, 'year')
    await page.goBack()
    await expect(heading(page, '12月')).toBeVisible()
    await waitZoomSettled(page, 'month')
    await expect(page).toHaveURL('/calendar')
    await expect(nowCell(page, TODAY)).toHaveAttribute(
      'aria-expanded',
      'false',
    )
    await page.goBack()
    await expect(page).toHaveURL('/')
    await expect(
      page.getByRole('heading', { name: '今天', level: 1 }),
    ).toBeVisible({ timeout: 15000 })
  })

  test('有弹窗开着时 Esc 和返回只管弹窗，系统返回一次只退一层', async ({
    page,
  }) => {
    await gotoCalendarFromHome(page)
    const addButton = topAddButton(page)
    await nowCell(page, TODAY).click()
    await expect(nowCell(page, TODAY)).toHaveAttribute(
      'aria-expanded',
      'true',
    )
    await addButton.click()
    await expect(dialog(page, '添加日程')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(dialog(page, '添加日程')).toHaveCount(0)
    await expect(nowCell(page, TODAY)).toHaveAttribute(
      'aria-expanded',
      'true',
    )
    await expect(heading(page, '12月')).toBeVisible()

    // 点开一天 + 弹窗，按返回先关弹窗，再按收起那一天
    await addButton.click()
    await expect(dialog(page, '添加日程')).toBeVisible()
    await page.goBack()
    await expect(dialog(page, '添加日程')).toHaveCount(0)
    await expect(page).toHaveURL('/calendar')
    await expect(nowCell(page, TODAY)).toHaveAttribute(
      'aria-expanded',
      'true',
    )
    await page.goBack()
    await expect(nowCell(page, TODAY)).toHaveAttribute(
      'aria-expanded',
      'false',
    )
    await expect(page).toHaveURL('/calendar')

    // 年历 + 弹窗，按返回先关弹窗，再按回月历，最后才离开
    await enterYear(page)
    await addButton.click()
    await expect(dialog(page, '添加日程')).toBeVisible()
    await page.goBack()
    await expect(dialog(page, '添加日程')).toHaveCount(0)
    await expect(heading(page, '年历')).toBeVisible()
    await expect(page).toHaveURL('/calendar')
    await page.goBack()
    await expect(heading(page, '12月')).toBeVisible()
    await waitZoomSettled(page, 'month')
    await expect(page).toHaveURL('/calendar')
    await page.goBack()
    await expect(page).toHaveURL('/')
    await expect(
      page.getByRole('heading', { name: '今天', level: 1 }),
    ).toBeVisible({ timeout: 15000 })
  })

  test('翻月、点开一天、勾完成时年历不重新渲染；打开日历页只画屏幕附近的小月历', async ({
    page,
  }) => {
    await gotoCalendar(page, { events: [sampleEvent()] })
    const total = await page.locator('.hd-mini').count()
    expect(total).toBe(252)
    const drawnFirst = await drawnMiniCount(page)
    expect(drawnFirst).toBeGreaterThan(0)
    expect(drawnFirst).toBeLessThan(total)
    const farSize = await page.evaluate(() => {
      const canvas = document.querySelector<HTMLCanvasElement>(
        '.hd-mini[data-ym="2036-12"] canvas',
      )
      return canvas ? [canvas.width, canvas.height] : null
    })
    expect(farSize).toEqual([300, 150])

    await captureYearViewHooks(page)
    const pages = page.locator('.hd-cal .hd-pages')
    await dragHorizontal(page, pages, 'left')
    await expect(heading(page, '1月')).toBeVisible()
    await expect(pages).not.toHaveAttribute('data-moving', '')
    expect(await yearViewDidNotRender(page)).toBe(true)

    await dragHorizontal(page, pages, 'right')
    await expect(heading(page, '12月')).toBeVisible()
    await expect(pages).not.toHaveAttribute('data-moving', '')
    expect(await yearViewDidNotRender(page)).toBe(true)

    await nowCell(page, TODAY).click()
    await expect(nowCell(page, TODAY)).toHaveAttribute(
      'aria-expanded',
      'true',
    )
    expect(await yearViewDidNotRender(page)).toBe(true)

    const row = page
      .locator('.hd-dayview .hd-row')
      .filter({ hasText: '开会' })
    const checkbox = row.getByRole('checkbox', { name: '完成：开会' })
    await checkbox.click()
    await expect(row).toHaveAttribute('data-done', '')
    expect(await yearViewDidNotRender(page)).toBe(true)

    await enterYear(page)
    await expect
      .poll(() =>
        page.evaluate(() => {
          const canvas = document.querySelector<HTMLCanvasElement>(
            '.hd-mini[data-ym="2026-12"] canvas',
          )
          return canvas ? canvas.width !== 300 || canvas.height !== 150 : false
        }),
      )
      .toBe(true)
  })

  test('进出年历、上下滚年历都不多请求日程；进了别的月份才照原来的规则取', async ({
    page,
  }) => {
    await gotoCalendarFromHome(page)
    const requests: string[] = []
    page.on('request', (request) => {
      if (
        request.method() === 'GET' &&
        /\/api\/events\?/.test(request.url())
      ) {
        requests.push(request.url())
      }
    })
    await page.waitForLoadState('networkidle')
    // 初次取本月范围可能在挂监听前已经发出，先触发一次稳定状态
    const before = requests.length
    await enterYear(page)
    await page.evaluate(() => {
      const year = document.querySelector<HTMLElement>('.hd-year')
      if (!year) return
      year.scrollTop = 0
      year.dispatchEvent(new Event('scroll'))
    })
    await page.waitForTimeout(150)
    await page.evaluate(() => {
      const year = document.querySelector<HTMLElement>('.hd-year')
      if (!year) return
      year.scrollTop = 6000
      year.dispatchEvent(new Event('scroll'))
    })
    await page.waitForTimeout(150)
    expect(requests.length).toBe(before)

    await page.goBack()
    await expect(heading(page, '12月')).toBeVisible()
    await waitZoomSettled(page, 'month')
    await page.waitForTimeout(200)
    expect(requests.length).toBe(before)

    await enterYear(page)
    await page.locator('.hd-mini[data-ym="2026-3"]').click()
    await expect(heading(page, '3月')).toBeVisible({ timeout: 5000 })
    await waitZoomSettled(page, 'month')
    await expect
      .poll(() => requests.some((url) => url.includes('from=2026-02-01')))
      .toBe(true)
    const march = requests.find((url) => url.includes('from=2026-02-01'))
    expect(march).toContain('to=2026-04-30')
  })

  test('12 月进年历，在 3 月小月历上轻捏一下再返回，回到 12 月', async ({
    page,
  }) => {
    await gotoCalendarFromHome(page)
    await enterYear(page)
    const mini = page.locator('.hd-mini[data-ym="2026-3"]')
    await mini.scrollIntoViewIfNeeded()
    await page.waitForTimeout(100)
    const box = await mini.locator('canvas').boundingBox()
    expect(box).not.toBeNull()
    if (box) {
      const cx = box.x + box.width / 2
      const cy = box.y + box.height / 2
      await page.evaluate(
        ({ cx, cy }) => {
          const target = document.elementFromPoint(cx, cy)
          if (!target) throw new Error('找不到 3 月小月历')
          const fire = (
            type: string,
            id: number,
            x: number,
            y: number,
            primary: boolean,
          ): void => {
            target.dispatchEvent(
              new PointerEvent(type, {
                bubbles: true,
                cancelable: true,
                pointerId: id,
                pointerType: 'touch',
                isPrimary: primary,
                clientX: x,
                clientY: y,
                button: 0,
                buttons: type === 'pointerup' ? 0 : 1,
              }),
            )
          }
          fire('pointerdown', 1, cx - 20, cy, true)
          fire('pointerdown', 2, cx + 20, cy, false)
          fire('pointermove', 1, cx - 21, cy, true)
          fire('pointermove', 2, cx + 21, cy, false)
          fire('pointerup', 1, cx - 21, cy, true)
          fire('pointerup', 2, cx + 21, cy, false)
        },
        { cx, cy },
      )
    }
    await waitZoomSettled(page, 'year')
    await expect(heading(page, '年历')).toBeVisible()
    await expect(page.locator('.hd-dayview')).toHaveAttribute(
      'aria-label',
      '3月1日的安排',
    )
    await page.goBack()
    await expect(heading(page, '12月')).toBeVisible()
    await waitZoomSettled(page, 'month')
    await expect(page).toHaveURL('/calendar')
    await expect(page.locator('.hd-dayview')).toHaveAttribute(
      'aria-label',
      '12月24日的安排',
    )
  })

  test('切到周视图再切回来，点开一天按 Esc 只收起，再按才进年历', async ({
    page,
  }) => {
    await gotoCalendar(page)
    const viewGroup = page.getByRole('radiogroup', { name: '看哪种' })
    await viewGroup.getByRole('radio', { name: '周', exact: true }).click()
    await expect(heading(page, '日历')).toBeVisible()
    await viewGroup.getByRole('radio', { name: '月', exact: true }).click()
    await expect(heading(page, '12月')).toBeVisible()
    await waitZoomSettled(page, 'month')

    await nowCell(page, TODAY).click()
    await expect(nowCell(page, TODAY)).toHaveAttribute(
      'aria-expanded',
      'true',
    )
    await page.keyboard.press('Escape')
    await expect(nowCell(page, TODAY)).toHaveAttribute(
      'aria-expanded',
      'false',
    )
    await waitZoomSettled(page, 'month')
    await expect(heading(page, '12月')).toBeVisible()

    await page.keyboard.press('Escape')
    await expect(heading(page, '年历')).toBeVisible()
    await waitZoomSettled(page, 'year')
  })

  test('读屏播报「年历」「2026年12月」在 .hd-cal 外面', async ({
    page,
  }) => {
    await gotoCalendar(page)
    const live = page.locator(
      '.hd-zoom__stage > [aria-live="polite"]',
    )
    await expect(live).toHaveText('2026年12月')
    await expect(
      page.locator('.hd-cal [aria-live="polite"]'),
    ).toHaveCount(0)
    await enterYear(page)
    await expect(live).toHaveText('年历')
    await expect(page.locator('.hd-cal')).toHaveAttribute('inert', '')
  })
})
