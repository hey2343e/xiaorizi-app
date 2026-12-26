/// <reference lib="dom" />
import { expect, test } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'
import {
  createFakePrefs,
  mockCalendarApi,
  mockPrefsApi,
  type FakeCalendarEvent,
} from './helpers.ts'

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

function heading(page: Page, name: string): Locator {
  return page.getByRole('heading', { name, level: 1 })
}

function zoomRoot(page: Page): Locator {
  return page.locator('.hd-zoom')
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

async function gotoYearView(page: Page): Promise<void> {
  await page.clock.install({
    time: new Date('2026-12-24T09:00:00+08:00'),
  })
  await mockCalendarAccount(page)
  await page.goto('/calendar')
  await expect(heading(page, '12月')).toBeVisible({ timeout: 15000 })
  await waitZoomSettled(page, 'month')
  await page.getByRole('button', { name: /^看 \d{4} 年的年历$/ }).click()
  await expect(heading(page, '2026年')).toBeVisible({ timeout: 5000 })
  await waitZoomSettled(page, 'year')
}

async function scrollYearTo(page: Page, year: number): Promise<void> {
  await page.evaluate((target) => {
    const root = document.querySelector<HTMLElement>('.hd-year')
    const section = root?.querySelector<HTMLElement>(
      `section[aria-label="${target}年"]`,
    )
    if (!root || !section) throw new Error(`找不到 ${target} 年`)
    root.scrollTop = section.offsetTop
    root.dispatchEvent(new Event('scroll'))
  }, year)
}

/** 用真的位置（getBoundingClientRect）看现在最上面是哪一年，以及 data-top 贴在哪一年。 */
async function visibleTopState(page: Page): Promise<{
  topYear: number
  dataTopYear: number
}> {
  return page.evaluate(() => {
    const root = document.querySelector<HTMLElement>('.hd-year')
    if (!root) throw new Error('找不到年历')
    const line = root.getBoundingClientRect().top + 24
    let top: HTMLElement | null = null
    for (const section of root.querySelectorAll<HTMLElement>(
      ':scope > section',
    )) {
      if (section.getBoundingClientRect().top <= line) top = section
      else break
    }
    const topYear = Number.parseInt(
      top?.getAttribute('aria-label') ?? '',
      10,
    )
    if (!Number.isFinite(topYear)) throw new Error('找不到最上面那一年')
    const marked = root.querySelector<HTMLElement>(':scope > [data-top]')
    const dataTopYear = Number.parseInt(
      marked?.getAttribute('aria-label') ?? '',
      10,
    )
    return { topYear, dataTopYear }
  })
}

async function expectHeaderMatchesVisibleTop(page: Page): Promise<number> {
  const expected = await visibleTopState(page)
  await expect(heading(page, `${expected.topYear}年`)).toBeVisible({
    timeout: 5000,
  })
  await expect
    .poll(async () => (await visibleTopState(page)).dataTopYear)
    .toBe(expected.topYear)
  return expected.topYear
}

test('当年历字号从 16px 改成 22px 时，页头和 data-top 跟着最上面那一年重新算', async ({
  page,
}) => {
  await gotoYearView(page)
  await scrollYearTo(page, 2029)
  await expect(heading(page, '2029年')).toBeVisible({ timeout: 5000 })
  expect((await visibleTopState(page)).topYear).toBe(2029)

  await page.evaluate(() => {
    // 浏览器滚动锚定会自动挪 scrollTop；这里关掉它，复现报告里字号变了但没再滚的情况
    const root = document.querySelector<HTMLElement>('.hd-year')
    if (root) root.style.overflowAnchor = 'none'
    document.documentElement.style.fontSize = '22px'
  })
  const topYear = await expectHeaderMatchesVisibleTop(page)
  expect(topYear).toBe(2026)
})

test('当年历的窗口宽度变了时，页头和 data-top 跟着最上面那一年重新算', async ({
  page,
}) => {
  await gotoYearView(page)
  await scrollYearTo(page, 2029)
  await expect(heading(page, '2029年')).toBeVisible({ timeout: 5000 })
  expect((await visibleTopState(page)).topYear).toBe(2029)

  await page.setViewportSize({ width: 320, height: 640 })
  const topYear = await expectHeaderMatchesVisibleTop(page)
  expect(topYear).toBe(2029)
})
