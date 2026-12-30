/// <reference lib="dom" />
import { expect, test } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'
import { DEFAULT_EFFECTS } from '../../shared/schemas/index.ts'
import {
  clickNav,
  createFakePrefs,
  gotoDesign,
  mockCalendarApi,
  mockPrefsApi,
} from './helpers.ts'

type AccountInitial = Parameters<typeof createFakePrefs>[0]

const FIXED_TIME = new Date('2026-12-24T09:00:00+08:00')

async function mockCalendarAccount(
  page: Page,
  initial: AccountInitial = {},
): Promise<ReturnType<typeof createFakePrefs>> {
  const fake = createFakePrefs(initial)
  await mockPrefsApi(page, fake)
  await mockCalendarApi(page)
  // 普通日历会取经期小花数据；假账号给一份空的 PeriodListResult，免得打到真服务器拿 401。
  await page.route('**/api/period', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ cycles: [], symptoms: [] }),
    }),
  )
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
  return fake
}

async function installClock(
  page: Page,
  time: Date = FIXED_TIME,
): Promise<void> {
  await page.clock.install({ time })
}

function heading(page: Page, name: string): Locator {
  return page.getByRole('heading', { name, level: 1 })
}

function nowPage(page: Page): Locator {
  return page.locator('.hd-page[data-at="now"]')
}

function nowCell(page: Page, date: string): Locator {
  return nowPage(page).locator(`.hd-cell[data-date="${date}"]`)
}

async function waitPagerSettled(page: Page): Promise<void> {
  await expect
    .poll(
      () => page.locator('.hd-cal .hd-pages').getAttribute('data-moving'),
      { timeout: 5000 },
    )
    .toBeNull()
}

async function waitZoomSettled(page: Page): Promise<void> {
  await expect
    .poll(() =>
      page.locator('.hd-zoom').evaluate((element) => ({
        view: element.getAttribute('data-view'),
        near: element.getAttribute('data-near'),
        zooming: element.hasAttribute('data-zooming'),
      })),
    )
    .toEqual({ view: 'month', near: 'month', zooming: false })
}

async function dragHorizontal(
  page: Page,
  target: Locator,
  direction: 'left' | 'right',
  inspect?: (pages: Locator) => Promise<void>,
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
  if (inspect) await inspect(page.locator('.hd-cal .hd-pages'))
  await page.mouse.up()
}

async function dragDown(page: Page, target: Locator): Promise<void> {
  const box = await target.boundingBox()
  if (!box) throw new Error('找不到可以下拉的区域')
  const x = box.x + box.width / 2
  const startY = box.y + Math.min(24, box.height / 2)
  await page.mouse.move(x, startY)
  await page.mouse.down()
  for (let step = 1; step <= 10; step += 1) {
    await page.mouse.move(x, startY + step * 24)
    await page.waitForTimeout(8)
  }
  await page.mouse.up()
}

async function expectNoHistoryMarker(page: Page): Promise<void> {
  await expect
    .poll(() =>
      page.evaluate(() => {
        const state: unknown = window.history.state
        if (state === null || typeof state !== 'object') return null
        const record = state as Record<string, unknown>
        return '__xiaoriziCalendarDay' in record
          ? record.__xiaoriziCalendarDay
          : null
      }),
    )
    .toBeNull()
}

async function openDay(page: Page, date: string): Promise<void> {
  await nowCell(page, date).click()
  await expect(nowCell(page, date)).toHaveAttribute('aria-expanded', 'true')
}

async function waitDaySettled(page: Page): Promise<void> {
  const days = nowPage(page).locator('.hd-days')
  await expect(days).toHaveAttribute('data-shown', '')
  await expect(days).not.toHaveAttribute('data-moving', '')
}

async function expectTodayPage(page: Page): Promise<void> {
  await expect(page).toHaveURL('/')
  await expect(heading(page, '今天')).toBeVisible({ timeout: 15000 })
}

test.describe('日历页：月视图、放假荧光笔', () => {
  test('有「+」和「添加日程」；2026-12 小字和周数照 docs/07', async ({
    page,
  }) => {
    await installClock(page)
    await mockCalendarAccount(page)
    await page.goto('/calendar')
    await expect(heading(page, '12月')).toBeVisible({ timeout: 15000 })
    await expect(
      page.getByRole('button', { name: '看 2026 年的年历', exact: true }),
    ).toBeVisible()

    await expect(
      page.getByRole('button', { name: '添加日程', exact: true }).first(),
    ).toBeVisible()
    await openDay(page, '2026-12-24')
    await expect(page.getByText('添加日程', { exact: true })).toHaveCount(1)
    await expect(page.locator('.hd-topbar__tools button')).toHaveCount(3)

    await expect(nowPage(page).locator('.hd-weekno')).toHaveText([
      '49',
      '50',
      '51',
      '52',
      '53',
    ])

    const notes: Array<[string, string]> = [
      ['2026-12-01', '廿三'],
      ['2026-12-07', '大雪'],
      ['2026-12-08', '三十'],
      ['2026-12-09', '冬月'],
      ['2026-12-10', '初二'],
      ['2026-12-22', '冬至'],
      ['2026-12-24', '平安夜'],
      ['2026-12-25', '圣诞节'],
    ]
    for (const [date, text] of notes) {
      await expect(
        nowCell(page, date).locator('.hd-cell__lunar'),
        date,
      ).toHaveText(text)
    }
    await expect(
      page
        .locator('.hd-page[data-at="next"] .hd-cell[data-date="2027-01-01"] .hd-cell__lunar'),
    ).toHaveText('元旦')
    await expect(nowCell(page, '2026-12-24')).toHaveAttribute(
      'aria-current',
      'date',
    )
    await expect(nowCell(page, '2026-12-24')).toContainText('24')
  })

  test('2026-10 荧光笔盖住 1 到 7 日、跨两行；10-10 是调休上班', async ({
    page,
  }) => {
    await installClock(page, new Date('2026-10-03T09:00:00+08:00'))
    await mockCalendarAccount(page)
    await page.goto('/calendar')
    await expect(heading(page, '10月')).toBeVisible({ timeout: 15000 })

    const holidayCells = nowPage(page).locator(
      '.hd-cell[data-holiday="wide"]',
    )
    await expect(holidayCells).toHaveCount(7)
    for (let day = 1; day <= 7; day += 1) {
      const date = `2026-10-0${day}`
      await expect(nowCell(page, date)).toHaveAttribute(
        'data-holiday',
        'wide',
      )
      await expect(nowCell(page, date)).toHaveAttribute(
        'aria-label',
        /放假/,
      )
    }
    await expect(nowCell(page, '2026-10-08')).not.toHaveAttribute(
      'data-holiday',
      'wide',
    )
    await expect(nowCell(page, '2026-10-10')).toHaveAttribute(
      'aria-label',
      /调休上班/,
    )

    const highlights = nowPage(page).locator('.hd-week .hd-hl')
    await expect(highlights).toHaveCount(2)
    expect(
      await highlights.evaluateAll((elements) =>
        elements.every(
          (element) => element.getAttribute('data-ink') === 'green',
        ),
      ),
    ).toBe(true)
    const segments = await highlights.evaluateAll((elements) =>
      elements.map((element) => ({
        from: (element as HTMLElement).style.getPropertyValue('--hd-from'),
        days: (element as HTMLElement).style.getPropertyValue('--hd-days'),
      })),
    )
    expect(segments).toEqual([
      { from: '3', days: '4' },
      { from: '0', days: '3' },
    ])
    const svg1 = await highlights.nth(0).boundingBox()
    const svg2 = await highlights.nth(1).boundingBox()
    const day1 = await nowCell(page, '2026-10-01').boundingBox()
    const day4 = await nowCell(page, '2026-10-04').boundingBox()
    const day5 = await nowCell(page, '2026-10-05').boundingBox()
    const day7 = await nowCell(page, '2026-10-07').boundingBox()
    expect(svg1 && svg2 && day1 && day4 && day5 && day7).toBeTruthy()
    if (svg1 && svg2 && day1 && day4 && day5 && day7) {
      // 第一笔从 1 日盖到 4 日，第二笔从 5 日盖到 7 日，两笔在两行
      expect(svg1.x).toBeLessThanOrEqual(day1.x + day1.width)
      expect(svg1.x + svg1.width).toBeGreaterThanOrEqual(
        day4.x + day4.width - 1,
      )
      expect(svg2.x).toBeLessThanOrEqual(day5.x + day5.width)
      expect(svg2.x + svg2.width).toBeGreaterThanOrEqual(
        day7.x + day7.width - 1,
      )
      expect(svg2.y).toBeGreaterThan(svg1.y + 10)
    }
  })
})

test.describe('换月', () => {
  test('左右滑换月：翻页效果、连滑三个月、今天一次回来', async ({
    page,
  }) => {
    await installClock(page)
    await mockCalendarAccount(page)
    await page.goto('/calendar')
    await expect(heading(page, '12月')).toBeVisible({ timeout: 15000 })
    const pages = page.locator('.hd-cal .hd-pages')

    await dragHorizontal(page, pages, 'left', async () => {
      await expect(pages).toHaveAttribute('data-moving', 'turn')
    })
    await waitPagerSettled(page)
    await expect(heading(page, '1月')).toBeVisible()
    await expect(
      page.getByRole('button', { name: '看 2027 年的年历', exact: true }),
    ).toBeVisible()
    await expect(nowCell(page, '2027-01-01')).toHaveAttribute(
      'data-selected',
      '',
    )

    await dragHorizontal(page, pages, 'right')
    await waitPagerSettled(page)
    await expect(heading(page, '12月')).toBeVisible()
    await expect(page.locator('.hd-dayview')).toHaveAttribute(
      'aria-label',
      '12月24日的安排',
    )

    // 连续快速滑三个月，停在对的月份
    for (let index = 0; index < 3; index += 1) {
      await dragHorizontal(page, pages, 'left')
    }
    await waitPagerSettled(page)
    await expect(heading(page, '3月')).toBeVisible({ timeout: 5000 })
    await expect(
      page.getByRole('button', { name: '看 2027 年的年历', exact: true }),
    ).toBeVisible()
    await expect(page.locator('.hd-dayview')).toHaveAttribute(
      'aria-label',
      '3月1日的安排',
    )

    // 换月后点开一天仍然能用
    await openDay(page, '2027-03-05')
    await expect(page.locator('.hd-dayview')).toHaveAttribute(
      'aria-label',
      '3月5日的安排',
    )
    await expect(page.locator('.hd-dayview')).toBeVisible()
    await nowCell(page, '2027-03-05').click()
    await expect(nowCell(page, '2027-03-05')).toHaveAttribute(
      'aria-expanded',
      'false',
    )
    await expectNoHistoryMarker(page)

    // 在很远的月份点「今天」，一次回到本月并选中今天
    await page.getByRole('button', { name: '今天', exact: true }).click()
    await waitPagerSettled(page)
    await expect(heading(page, '12月')).toBeVisible()
    await expect(
      page.getByRole('button', { name: '看 2026 年的年历', exact: true }),
    ).toBeVisible()
    await expect(page.locator('.hd-dayview')).toHaveAttribute(
      'aria-label',
      '12月24日的安排',
    )
  })

  test('换月效果选平移时，滑动用平移', async ({ page }) => {
    await installClock(page)
    await mockCalendarAccount(page, {
      effects: { ...DEFAULT_EFFECTS, monthTurn: 'slide', festival: false },
    })
    await page.goto('/calendar')
    await expect(heading(page, '12月')).toBeVisible({ timeout: 15000 })
    const pages = page.locator('.hd-cal .hd-pages')
    await dragHorizontal(page, pages, 'left', async () => {
      await expect(pages).toHaveAttribute('data-moving', 'slide')
    })
    await waitPagerSettled(page)
    await expect(heading(page, '1月')).toBeVisible()
    await dragHorizontal(page, pages, 'right')
    await waitPagerSettled(page)
    await expect(heading(page, '12月')).toBeVisible()
  })
})

test.describe('点开一天', () => {
  test('点开、换同一周别的日子、再点收起、下拉收起、Esc 收起', async ({
    page,
  }) => {
    await installClock(page)
    await mockCalendarAccount(page)
    await page.goto('/calendar')
    await expect(heading(page, '12月')).toBeVisible({ timeout: 15000 })

    await openDay(page, '2026-12-24')
    const card = page.locator('.hd-dayview')
    await expect(card).toBeVisible()
    await expect(card).toHaveAttribute('aria-label', '12月24日的安排')
    await expect(card.locator('.hd-dayview__head')).toContainText(
      '12月24日 周四',
    )

    // 展开时点同一周的别的日期：只换卡片内容，不收起
    await nowCell(page, '2026-12-25').click()
    await expect(nowCell(page, '2026-12-24')).toHaveAttribute(
      'aria-expanded',
      'false',
    )
    await expect(nowCell(page, '2026-12-25')).toHaveAttribute(
      'aria-expanded',
      'true',
    )
    await expect(card).toHaveAttribute('aria-label', '12月25日的安排')
    await expect(card.locator('.hd-dayview__head')).toContainText(
      '12月25日 周五',
    )

    // 再点选中的那天收起
    await nowCell(page, '2026-12-25').click()
    await expect(nowCell(page, '2026-12-25')).toHaveAttribute(
      'aria-expanded',
      'false',
    )
    await expectNoHistoryMarker(page)

    // Esc 收起
    await openDay(page, '2026-12-24')
    await page.keyboard.press('Escape')
    await expect(nowCell(page, '2026-12-24')).toHaveAttribute(
      'aria-expanded',
      'false',
    )
    await expectNoHistoryMarker(page)

    // 下拉收起
    await openDay(page, '2026-12-24')
    await expect(card).toBeVisible()
    await waitDaySettled(page)
    await dragDown(page, card.locator('.hd-dayview__head'))
    await expect(nowCell(page, '2026-12-24')).toHaveAttribute(
      'aria-expanded',
      'false',
    )
    await expectNoHistoryMarker(page)
  })

  test('系统返回只收起不离开；展开收起五次后返回直接回上一页', async ({
    page,
  }) => {
    await installClock(page)
    await mockCalendarAccount(page)
    await page.goto('/')
    await expectTodayPage(page)
    await clickNav(page, '日历')
    await expect(heading(page, '12月')).toBeVisible({ timeout: 15000 })

    // 系统返回收起，还在日历页
    await openDay(page, '2026-12-24')
    await page.goBack()
    await expect(page).toHaveURL('/calendar')
    await expect(heading(page, '12月')).toBeVisible()
    await expect(nowCell(page, '2026-12-24')).toHaveAttribute(
      'aria-expanded',
      'false',
    )

    // 展开收起五次，历史里不留多余记录
    for (let index = 0; index < 5; index += 1) {
      await openDay(page, '2026-12-24')
      await nowCell(page, '2026-12-24').click()
      await expect(nowCell(page, '2026-12-24')).toHaveAttribute(
        'aria-expanded',
        'false',
      )
      await expectNoHistoryMarker(page)
    }
    await page.goBack()
    await expectTodayPage(page)
  })

  test('展开时点底部导航去别的页面，再按返回仍回到日历页', async ({
    page,
  }) => {
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(error.message))
    await installClock(page)
    await mockCalendarAccount(page)
    await page.goto('/')
    await expectTodayPage(page)
    await clickNav(page, '日历')
    await expect(heading(page, '12月')).toBeVisible({ timeout: 15000 })

    await openDay(page, '2026-12-24')
    await clickNav(page, '学习')
    await expect(page).toHaveURL('/study')
    await expect(heading(page, '学习')).toBeVisible()
    await page.goBack()
    await expect(page).toHaveURL('/calendar')
    await expect(heading(page, '12月')).toBeVisible({ timeout: 15000 })
    await expect(nowCell(page, '2026-12-24')).toHaveAttribute(
      'aria-expanded',
      'false',
    )
    await expect(
      page.getByRole('navigation', { name: '主导航' }),
    ).toBeVisible()
    expect(errors).toEqual([])
  })
})

test.describe('展示页的日历页', () => {
  test('色条和 +N，以及加号显示一行字', async ({ page }) => {
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(error.message))
    await installClock(page)
    await gotoDesign(page)
    const section = page.locator('[data-section="calendar"]')
    await section.scrollIntoViewIfNeeded()
    const status = section.locator('p[role="status"]')

    const day24 = section.locator(
      '.hd-page[data-at="now"] .hd-cell[data-date="2026-12-24"]',
    )
    await expect(day24.locator('.hd-bar')).toHaveCount(2)
    await expect(day24.locator('.hd-cell__more')).toHaveText('+2')
    await expect(day24.locator('.hd-bar[data-cat="gray"]')).toContainText(
      '取快递',
    )
    const day18 = section.locator(
      '.hd-page[data-at="now"] .hd-cell[data-date="2026-12-18"]',
    )
    await expect(day18.locator('.hd-bar > svg')).toHaveCount(1)

    await section
      .getByRole('button', { name: '添加日程', exact: true })
      .click()
    await expect(status).toHaveText('点了：添加 2026-12-24')
    expect(errors).toEqual([])
  })

  test('点开一天勾选划掉再取消；点勾选框不触发修改，点一行打开修改', async ({
    page,
  }) => {
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(error.message))
    await installClock(page)
    await gotoDesign(page)
    const section = page.locator('[data-section="calendar"]')
    await section.scrollIntoViewIfNeeded()
    const status = section.locator('p[role="status"]')
    const day24 = section.locator(
      '.hd-page[data-at="now"] .hd-cell[data-date="2026-12-24"]',
    )
    const card = section.locator('.hd-dayview')

    await day24.click()
    await expect(card).toBeVisible()
    await expect(card).toHaveAttribute('aria-label', '12月24日的安排')
    const hotpot = card.locator('.hd-row').filter({ hasText: '平安夜吃火锅' })
    const hotpotCheck = hotpot.getByRole('checkbox', {
      name: '完成：平安夜吃火锅',
    })
    await hotpotCheck.click()
    await expect(hotpot).toHaveAttribute('data-done', '')
    await expect(hotpotCheck).toHaveAttribute('aria-checked', 'true')
    await expect
      .poll(() =>
        hotpot
          .locator('.hd-strike > svg')
          .evaluateAll((svgs) =>
            svgs.some((svg) => Number(getComputedStyle(svg).opacity) === 1),
          ),
      )
      .toBe(true)
    await expect(status).toHaveText('')
    await hotpotCheck.click()
    await expect(hotpot).not.toHaveAttribute('data-done', '')
    await expect(hotpotCheck).toHaveAttribute('aria-checked', 'false')
    await expect(status).toHaveText('')

    await hotpot.locator('button.hd-row__main').click()
    await expect(status).toHaveText('点了：修改 平安夜吃火锅')
    expect(errors).toEqual([])
  })

  test('跨半夜写「到第二天」，左滑有编辑和删除', async ({ page }) => {
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(error.message))
    await installClock(page)
    await gotoDesign(page)
    const section = page.locator('[data-section="calendar"]')
    await section.scrollIntoViewIfNeeded()
    const status = section.locator('p[role="status"]')
    const card = section.locator('.hd-dayview')
    const day31 = section.locator(
      '.hd-page[data-at="now"] .hd-cell[data-date="2026-12-31"]',
    )

    await day31.click()
    await waitDaySettled(page)
    const newyear = card.locator('.hd-row').filter({ hasText: '跨年' })
    await expect(newyear).toContainText('到第二天 00:30')
    const swipe = card.locator('.hd-swipe').filter({ hasText: '跨年' })
    const swipeBox = await swipe.locator('.hd-swipe__content').boundingBox()
    expect(swipeBox).not.toBeNull()
    if (swipeBox) {
      const y = swipeBox.y + swipeBox.height / 2
      await page.mouse.move(swipeBox.x + swipeBox.width * 0.8, y)
      await page.mouse.down()
      for (let step = 1; step <= 8; step += 1) {
        await page.mouse.move(
          swipeBox.x + swipeBox.width * (0.8 - step * 0.07),
          y,
        )
        await page.waitForTimeout(6)
      }
      await page.mouse.up()
    }
    await expect(swipe).toHaveAttribute('data-open', '')
    await swipe
      .getByRole('button', { name: '编辑：跨年', exact: true })
      .click()
    await expect(status).toHaveText('点了：修改 跨年')

    const swipe2 = card.locator('.hd-swipe').filter({ hasText: '跨年' })
    const swipeBox2 = await swipe2.locator('.hd-swipe__content').boundingBox()
    if (swipeBox2) {
      const y = swipeBox2.y + swipeBox2.height / 2
      await page.mouse.move(swipeBox2.x + swipeBox2.width * 0.8, y)
      await page.mouse.down()
      for (let step = 1; step <= 8; step += 1) {
        await page.mouse.move(
          swipeBox2.x + swipeBox2.width * (0.8 - step * 0.07),
          y,
        )
        await page.waitForTimeout(6)
      }
      await page.mouse.up()
    }
    await expect(swipe2).toHaveAttribute('data-open', '')
    await swipe2
      .getByRole('button', { name: '删除：跨年', exact: true })
      .click()
    await expect(status).toHaveText('点了：删除 跨年')
    expect(errors).toEqual([])
  })

  test('截止过期：没勾写「过期了」，勾了消失，色条上的 alert 也去掉', async ({
    page,
  }) => {
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(error.message))
    await installClock(page)
    await gotoDesign(page)
    const section = page.locator('[data-section="calendar"]')
    await section.scrollIntoViewIfNeeded()
    const status = section.locator('p[role="status"]')
    const card = section.locator('.hd-dayview')
    const day18 = section.locator(
      '.hd-page[data-at="now"] .hd-cell[data-date="2026-12-18"]',
    )

    await day18.click()
    const paper = card.locator('.hd-row').filter({ hasText: '交论文' })
    await expect(paper).toContainText('过期了')
    await expect(day18.locator('.hd-bar > svg')).toHaveCount(1)
    const paperCheck = paper.getByRole('checkbox', { name: '完成：交论文' })
    await paperCheck.click()
    await expect(paper).not.toContainText('过期了')
    await expect(paper).toContainText('截止')
    await expect(paper).toHaveAttribute('data-done', '')
    await expect(day18.locator('.hd-bar > svg')).toHaveCount(0)
    await expect(status).toHaveText('')
    await day18.click()
    expect(errors).toEqual([])
  })

  test('没有安排、断网、出错重试', async ({ page }) => {
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(error.message))
    await installClock(page)
    await gotoDesign(page)
    const section = page.locator('[data-section="calendar"]')
    await section.scrollIntoViewIfNeeded()
    const status = section.locator('p[role="status"]')
    const day24 = section.locator(
      '.hd-page[data-at="now"] .hd-cell[data-date="2026-12-24"]',
    )
    const card = section.locator('.hd-dayview')

    // 没有安排
    await section
      .getByRole('radiogroup', { name: '日历页情况' })
      .getByRole('radio', { name: '没有安排' })
      .click()
    await expect(status).toHaveText('')
    await day24.click()
    await expect(card).toContainText('这一天还没有安排')
    await expect(
      card.getByRole('button', { name: '添加日程', exact: true }),
    ).toHaveCount(1)
    await day24.click()

    // 断网：加号、勾选框、行、左滑全部禁用
    await section
      .getByRole('radiogroup', { name: '日历页情况' })
      .getByRole('radio', { name: '断网' })
      .click()
    await expect(
      section.getByRole('button', { name: '添加日程', exact: true }),
    ).toBeDisabled()
    await day24.click()
    const parcel = card.locator('.hd-row').filter({ hasText: '取快递' })
    const parcelCheck = parcel.getByRole('checkbox', {
      name: '完成：取快递',
    })
    await expect(parcelCheck).toBeDisabled()
    await expect(card.locator('.hd-swipe')).toHaveCount(0)
    await expect(
      card.getByRole('button', { name: '添加日程', exact: true }),
    ).toHaveCount(0)
    await parcel.click()
    await expect(status).toHaveText('')
    await expect(day24).toHaveAttribute('aria-expanded', 'true')
    await day24.click()

    // 出错：提示条 + 重试
    await section
      .getByRole('radiogroup', { name: '日历页情况' })
      .getByRole('radio', { name: '没加载出来' })
      .click()
    await expect(section.locator('.hd-alert')).toContainText(
      '安排没加载出来',
    )
    await expect(day24).toBeVisible()
    await section
      .getByRole('button', { name: '重试', exact: true })
      .click()
    await expect(section.locator('.hd-alert')).toHaveCount(0)
    await expect(
      section
        .getByRole('radiogroup', { name: '日历页情况' })
        .getByRole('radio', { name: '平时' }),
    ).toHaveAttribute('aria-checked', 'true')
    await expect(day24.locator('.hd-bar')).toHaveCount(2)
    expect(errors).toEqual([])
  })
})

test.describe('四种视图、按需加载、适配、减少动态效果', () => {
  test('周显示周视图，课表写即将推出，日显示日视图，列表显示列表；再点月回来月份和选中的日子还在', async ({
    page,
  }) => {
    await installClock(page)
    await mockCalendarAccount(page)
    await page.goto('/calendar')
    await expect(heading(page, '12月')).toBeVisible({ timeout: 15000 })
    const pages = page.locator('.hd-cal .hd-pages')
    await dragHorizontal(page, pages, 'left')
    await waitPagerSettled(page)
    await expect(heading(page, '1月')).toBeVisible()
    await openDay(page, '2027-01-05')
    const viewGroup = page.getByRole('radiogroup', { name: '看哪种' })
    await viewGroup.getByRole('radio', { name: '周', exact: true }).click()
    await expect(heading(page, '1月')).toBeVisible()
    await expect(
      page.locator('.hd-cal.hd-time[data-kind="week"]'),
    ).toBeVisible()
    await expect(page.getByText('即将推出', { exact: true })).toHaveCount(0)
    await viewGroup.getByRole('radio', { name: '课表', exact: true }).click()
    await expect(heading(page, '日历')).toBeVisible()
    await expect(page.getByText('即将推出', { exact: true })).toBeVisible()
    await expect(page.locator('.hd-cal')).toHaveCount(0)
    await viewGroup.getByRole('radio', { name: '日', exact: true }).click()
    await expect(heading(page, '1月5日')).toBeVisible()
    await expect(page.getByText('即将推出', { exact: true })).toHaveCount(0)
    await expect(page.locator('.hd-cal.hd-time')).toHaveCount(1)
    await viewGroup.getByRole('radio', { name: '列表', exact: true }).click()
    await expect(heading(page, '12月')).toBeVisible()
    await expect(page.locator('.hd-cal.hd-agenda')).toHaveCount(1)
    await expect(page.getByText('即将推出', { exact: true })).toHaveCount(0)
    await viewGroup.getByRole('radio', { name: '月', exact: true }).click()
    await expect(heading(page, '1月')).toBeVisible()
    await expect(
      page.getByRole('button', { name: '看 2027 年的年历', exact: true }),
    ).toBeVisible()
    await expect(nowCell(page, '2027-01-05')).toHaveAttribute(
      'data-selected',
      '',
    )
    await expect(nowCell(page, '2027-01-05')).toHaveAttribute(
      'aria-expanded',
      'false',
    )
  })

  test('主包里没有农历代码，首页先显示出来再加载；日历页也能用；没有外部请求', async ({
    page,
  }) => {
    const external: string[] = []
    const errors: string[] = []
    page.on('request', (request) => {
      const url = request.url()
      if (!/^https?:/i.test(url)) return
      const parsed = new URL(url)
      if (parsed.hostname !== '127.0.0.1' && parsed.hostname !== 'localhost') {
        external.push(url)
      }
    })
    page.on('pageerror', (error) => errors.push(error.message))
    page.on('console', (message) => {
      if (message.type() === 'error') errors.push(message.text())
    })
    const isLunarText = (text: string): boolean =>
      text.includes('lunar-javascript') || text.includes('日期超出支持范围')

    // 首页 HTML 直接引用的主包脚本里没有农历代码。
    const html = await (await page.request.get('/')).text()
    const entryScripts = [
      ...html.matchAll(/<script[^>]+src="([^"]+)"/g),
    ].map((match) => match[1] ?? '')
    expect(entryScripts.length).toBeGreaterThan(0)
    for (const src of entryScripts) {
      const text = await (await page.request.get(src)).text()
      expect(isLunarText(text), src).toBe(false)
    }

    // 首页先显示日期；农历代码单独加载，加载完才补上「平安夜」。
    let releaseLunar = (): void => undefined
    const lunarGate = new Promise<void>((resolve) => {
      releaseLunar = resolve
    })
    let lunarRequests = 0
    await page.route('**/*', async (route) => {
      const request = route.request()
      if (
        request.resourceType() === 'script' &&
        /lunar/i.test(request.url())
      ) {
        lunarRequests += 1
        await lunarGate
      }
      await route.continue()
    })
    await installClock(page)
    await mockCalendarAccount(page)
    await page.goto('/', { waitUntil: 'domcontentloaded' })
    await expectTodayPage(page)
    // 农历没下载到，今天页两块内容（这里是没有安排时的空状态）照常显示，不卡在骨架屏。
    await expect(page.getByText('今天很轻松', { exact: true })).toBeVisible()
    await expect(page.locator('.hd-skeleton')).toHaveCount(0)
    const subtitle = page.locator('.hd-topbar__titles .hd-text-sub')
    await expect(subtitle).toHaveText('12月24日 周四')
    releaseLunar()
    await expect(subtitle).toHaveText('12月24日 周四 · 平安夜')
    expect(lunarRequests).toBeGreaterThan(0)

    await clickNav(page, '日历')
    await expect(heading(page, '12月')).toBeVisible({ timeout: 15000 })
    await expect(page.locator('.hd-cal')).toBeVisible()
    expect(external).toEqual([])
    expect(errors).toEqual([])
  })

  test('320、360、390 宽，100%/125% 字号，640/844 高，浅色和夜间都不溢出、不盖住导航', async ({
    page,
  }) => {
    const fake = await mockCalendarAccount(page, {
      theme: { v: 1, marker: 'yellow', base: 'light' },
    })
    await installClock(page)
    await page.goto('/calendar')
    await expect(heading(page, '12月')).toBeVisible({ timeout: 15000 })

    for (const base of ['light', 'dark'] as const) {
      if (base === 'dark') {
        fake.state.theme = { v: 1, marker: 'yellow', base: 'dark' }
        await page.reload()
        await expect(heading(page, '12月')).toBeVisible({ timeout: 15000 })
      }
      await expect(page.locator('html')).toHaveAttribute('data-paper', base)
      for (const width of [320, 360, 390]) {
        for (const height of [640, 844]) {
          for (const fontSize of ['100%', '125%']) {
            await page.setViewportSize({ width, height })
            await page.evaluate((size) => {
              document.documentElement.style.fontSize = size
            }, fontSize)
            await page.evaluate(
              () =>
                new Promise<void>((resolve) => {
                  requestAnimationFrame(() => {
                    requestAnimationFrame(() => resolve())
                  })
                }),
            )
            const metrics = await page.evaluate(() => {
              const doc = document.documentElement
              const nav = document.querySelector<HTMLElement>('nav.hd-nav')
              const cells = [
                ...document.querySelectorAll<HTMLElement>(
                  '.hd-page[data-at="now"] .hd-cell',
                ),
              ]
              const maxCellBottom = Math.max(
                ...cells.map((cell) => cell.getBoundingClientRect().bottom),
              )
              return {
                scrollWidth: doc.scrollWidth,
                clientWidth: doc.clientWidth,
                bodyScrollWidth: document.body.scrollWidth,
                scrollHeight: doc.scrollHeight,
                innerHeight: window.innerHeight,
                navTop: nav ? nav.getBoundingClientRect().top : 0,
                maxCellBottom,
              }
            })
            const label = `${base} ${width}x${height} ${fontSize}`
            expect(metrics.scrollWidth, label).toBeLessThanOrEqual(
              metrics.clientWidth,
            )
            expect(metrics.bodyScrollWidth, label).toBeLessThanOrEqual(
              metrics.clientWidth,
            )
            if (
              width >= 360 &&
              height === 844 &&
              fontSize === '100%'
            ) {
              expect(metrics.scrollHeight, label).toBeLessThanOrEqual(
                metrics.innerHeight + 1,
              )
            }
            // 滚到底时日期格在底部导航上面，不盖住导航
            await expect
              .poll(
                () =>
                  page.evaluate(() => {
                    window.scrollTo(
                      0,
                      document.documentElement.scrollHeight,
                    )
                    const nav =
                      document.querySelector<HTMLElement>('nav.hd-nav')
                    const cells = [
                      ...document.querySelectorAll<HTMLElement>(
                        '.hd-page[data-at="now"] .hd-cell',
                      ),
                    ]
                    const navTop = nav
                      ? nav.getBoundingClientRect().top
                      : 0
                    const maxCellBottom = Math.max(
                      ...cells.map(
                        (cell) =>
                          cell.getBoundingClientRect().bottom,
                      ),
                    )
                    return maxCellBottom <= navTop + 1
                  }),
                { timeout: 2000 },
              )
              .toBe(true)
            await page.evaluate(() => window.scrollTo(0, 0))
          }
        }
      }
    }
  })

  test('减少动态效果时，点开、收起、换月都直接到位', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await installClock(page)
    await mockCalendarAccount(page)
    await page.goto('/calendar')
    await expect(heading(page, '12月')).toBeVisible({ timeout: 15000 })

    await openDay(page, '2026-12-24')
    const days = nowPage(page).locator('.hd-days')
    await expect(days).toHaveAttribute('data-shown', '')
    await expect(days).not.toHaveAttribute('data-moving', '')
    expect(
      await days.evaluate(
        (element) =>
          element
            .getAnimations({ subtree: true })
            .filter((animation) => animation.playState === 'running').length,
      ),
    ).toBe(0)

    await nowCell(page, '2026-12-24').click()
    await expect(nowCell(page, '2026-12-24')).toHaveAttribute(
      'aria-expanded',
      'false',
    )
    await expect(days).not.toHaveAttribute('data-shown', '')
    await expectNoHistoryMarker(page)

    const pages = page.locator('.hd-cal .hd-pages')
    await dragHorizontal(page, pages, 'left')
    await expect(heading(page, '1月')).toBeVisible({ timeout: 3000 })
    await expect(pages).not.toHaveAttribute('data-moving', '')
    expect(
      await pages.evaluate(
        (element) =>
          element
            .getAnimations({ subtree: true })
            .filter((animation) => animation.playState === 'running').length,
      ),
    ).toBe(0)
  })
})

test.describe('今天按北京时间更新', () => {
  test('页面开着过了半夜，今天跟着变', async ({ page }) => {
    await installClock(page, new Date('2026-12-24T23:59:00+08:00'))
    await mockCalendarAccount(page)
    await page.goto('/calendar')
    await expect(heading(page, '12月')).toBeVisible({ timeout: 15000 })
    await expect(nowCell(page, '2026-12-24')).toHaveAttribute(
      'aria-current',
      'date',
    )
    await page.clock.fastForward('00:02:00')
    await expect(nowCell(page, '2026-12-25')).toHaveAttribute(
      'aria-current',
      'date',
    )
    await expect(nowCell(page, '2026-12-25')).toHaveAttribute(
      'aria-label',
      /今天/,
    )
    await expect(nowCell(page, '2026-12-24')).not.toHaveAttribute(
      'aria-current',
      'date',
    )
  })

  test('过了半夜选中框跟着今天换，不留在昨天', async ({ page }) => {
    await installClock(page, new Date('2026-12-24T23:59:00+08:00'))
    await mockCalendarAccount(page)
    await page.goto('/calendar')
    await expect(heading(page, '12月')).toBeVisible({ timeout: 15000 })
    const card = page.locator('.hd-dayview')
    await expect(card).toHaveAttribute('aria-label', '12月24日的安排')

    await page.clock.fastForward('00:02:00')
    await expect(nowCell(page, '2026-12-25')).toHaveAttribute(
      'aria-current',
      'date',
    )
    await expect(nowCell(page, '2026-12-24')).not.toHaveAttribute(
      'data-selected',
      '',
    )
    await expect(card).toHaveAttribute('aria-label', '12月25日的安排')
  })

  test('用户选了别的日子，过了半夜选中不动', async ({ page }) => {
    await installClock(page, new Date('2026-12-24T23:59:00+08:00'))
    await mockCalendarAccount(page)
    await page.goto('/calendar')
    await expect(heading(page, '12月')).toBeVisible({ timeout: 15000 })
    await openDay(page, '2026-12-20')
    await nowCell(page, '2026-12-20').click()
    await expect(nowCell(page, '2026-12-20')).toHaveAttribute(
      'aria-expanded',
      'false',
    )
    const card = page.locator('.hd-dayview')
    await expect(card).toHaveAttribute('aria-label', '12月20日的安排')

    await page.clock.fastForward('00:02:00')
    await expect(nowCell(page, '2026-12-25')).toHaveAttribute(
      'aria-current',
      'date',
    )
    await expect(nowCell(page, '2026-12-20')).toHaveAttribute(
      'data-selected',
      '',
    )
    await expect(card).toHaveAttribute('aria-label', '12月20日的安排')
  })

  test('正点开着今天的卡片，过了半夜选中不动', async ({ page }) => {
    await installClock(page, new Date('2026-12-24T23:59:00+08:00'))
    await mockCalendarAccount(page)
    await page.goto('/calendar')
    await expect(heading(page, '12月')).toBeVisible({ timeout: 15000 })
    await openDay(page, '2026-12-24')

    await page.clock.fastForward('00:02:00')
    await expect(nowCell(page, '2026-12-25')).toHaveAttribute(
      'aria-current',
      'date',
    )
    await expect(nowCell(page, '2026-12-24')).toHaveAttribute(
      'data-selected',
      '',
    )
    await expect(nowCell(page, '2026-12-24')).toHaveAttribute(
      'aria-expanded',
      'true',
    )
  })

  test('切回前台时更新今天', async ({ page }) => {
    await installClock(page, new Date('2026-12-24T23:59:30+08:00'))
    await mockCalendarAccount(page)
    await page.goto('/calendar')
    await expect(heading(page, '12月')).toBeVisible({ timeout: 15000 })
    await expect(nowCell(page, '2026-12-24')).toHaveAttribute(
      'aria-current',
      'date',
    )

    await page.clock.setFixedTime(new Date('2026-12-25T00:00:30+08:00'))
    await page.evaluate(() => {
      document.dispatchEvent(new Event('visibilitychange'))
    })
    await expect(nowCell(page, '2026-12-25')).toHaveAttribute(
      'aria-current',
      'date',
    )
    await expect(nowCell(page, '2026-12-24')).not.toHaveAttribute(
      'aria-current',
      'date',
    )
  })
})

test.describe('翻到一半的其他操作', () => {
  test('12 月、11 月往左滑都不等停稳点今天，月份、选中和范围都对', async ({
    page,
  }) => {
    await installClock(page)
    await gotoDesign(page)
    const section = page.locator('[data-section="calendar"]')
    await section.scrollIntoViewIfNeeded()
    const pages = section.locator('.hd-cal .hd-pages')
    const todayButton = section.getByRole('button', {
      name: '今天',
      exact: true,
    })
    const card = section.locator('.hd-dayview')
    const clickToday = async (): Promise<void> => {
      await todayButton.click({ force: true })
    }

    // 12 月往左滑，还没停稳就点今天
    await dragHorizontal(page, pages, 'left')
    await clickToday()
    await waitPagerSettled(page)
    await waitZoomSettled(page)
    await expect(heading(page, '12月')).toBeVisible()
    await expect(
      page.getByRole('button', { name: '看 2026 年的年历', exact: true }),
    ).toBeVisible()
    await expect(card).toHaveAttribute('aria-label', '12月24日的安排')
    await expect(
      section
        .locator('.hd-page[data-at="now"] .hd-cell[data-date="2026-12-24"]'),
    ).toHaveAttribute('aria-current', 'date')
    await expect(section).toHaveAttribute(
      'data-ranges',
      '2026-11-01..2027-01-31',
    )

    // 先到 11 月，再往左滑（去 12 月），不停稳点今天
    await dragHorizontal(page, pages, 'right')
    await waitPagerSettled(page)
    await expect(heading(page, '11月')).toBeVisible()
    await dragHorizontal(page, pages, 'left')
    await clickToday()
    await waitPagerSettled(page)
    await waitZoomSettled(page)
    await expect(heading(page, '12月')).toBeVisible()
    await expect(card).toHaveAttribute('aria-label', '12月24日的安排')
    await expect(section).toHaveAttribute(
      'data-ranges',
      '2026-11-01..2027-01-31',
    )
  })

  test('翻到一半点日期不选中，点加号用停稳后的选中日子', async ({
    page,
  }) => {
    await installClock(page)
    await gotoDesign(page)
    const section = page.locator('[data-section="calendar"]')
    await section.scrollIntoViewIfNeeded()
    const pages = section.locator('.hd-cal .hd-pages')
    const card = section.locator('.hd-dayview')
    const status = section.locator('p[role="status"]')
    const plus = section.getByRole('button', {
      name: '添加日程',
      exact: true,
    })

    // 翻到一半点 12 月 10 日，不选中也不展开
    const cell = section.locator(
      '.hd-page[data-at="now"] .hd-cell[data-date="2026-12-10"]',
    )
    const cellBox = await cell.boundingBox()
    expect(cellBox).not.toBeNull()
    await dragHorizontal(page, pages, 'left')
    if (cellBox) {
      await page.mouse.click(
        cellBox.x + cellBox.width / 2,
        cellBox.y + cellBox.height / 2,
      )
    }
    await waitPagerSettled(page)
    await expect(heading(page, '1月')).toBeVisible()
    await expect(card).toHaveAttribute('aria-label', '1月1日的安排')
    await expect(
      section
        .locator('.hd-page[data-at="now"] .hd-cell[data-date="2027-01-01"]'),
    ).toHaveAttribute('aria-expanded', 'false')

    // 回到 12 月，往左滑还没停稳就点加号：用停稳后的 1 月 1 日
    await section.getByRole('button', { name: '今天', exact: true }).click()
    await waitPagerSettled(page)
    await waitZoomSettled(page)
    await expect(heading(page, '12月')).toBeVisible()
    await dragHorizontal(page, pages, 'left')
    await plus.click({ force: true })
    await expect(status).toHaveText('点了：添加 2027-01-01')
    await waitPagerSettled(page)
    await expect(heading(page, '1月')).toBeVisible()
    await expect(card).toHaveAttribute('aria-label', '1月1日的安排')
    await expect(section).toHaveAttribute(
      'data-ranges',
      '2026-12-01..2027-02-28',
    )
  })

  test('翻到一半切换月和周，回到月时是停稳后的月份和选中', async ({
    page,
  }) => {
    await installClock(page)
    await gotoDesign(page)
    const section = page.locator('[data-section="calendar"]')
    await section.scrollIntoViewIfNeeded()
    const pages = section.locator('.hd-cal .hd-pages')
    const viewGroup = section.getByRole('radiogroup', { name: '看哪种' })

    await dragHorizontal(page, pages, 'left')
    await viewGroup.getByRole('radio', { name: '周', exact: true }).click()
    await expect(heading(page, '12月')).toBeVisible()
    await expect(
      section.locator('.hd-cal.hd-time[data-kind="week"]'),
    ).toBeVisible()
    await expect(section.getByText('即将推出', { exact: true })).toHaveCount(0)
    await viewGroup.getByRole('radio', { name: '月', exact: true }).click()
    await expect(heading(page, '1月')).toBeVisible()
    await expect(section.locator('.hd-dayview')).toHaveAttribute(
      'aria-label',
      '1月1日的安排',
    )
    await expect(
      section
        .locator('.hd-page[data-at="now"] .hd-cell[data-date="2027-01-01"]'),
    ).toHaveAttribute('data-selected', '')
  })
})

test.describe('点「今天」的翻页和乱点', () => {
  const clickToday = async (page: Page): Promise<void> => {
    await page.evaluate(() => {
      const button = [...document.querySelectorAll('button')].find(
        (item) =>
          item.querySelector('.hd-btn__label')?.textContent?.trim() === '今天',
      )
      if (!button) throw new Error('找不到今天')
      button.click()
    })
  }

  const openCalendar = async (page: Page): Promise<void> => {
    await installClock(page)
    await mockCalendarAccount(page)
    await page.goto('/calendar')
    await expect(heading(page, '12月')).toBeVisible({ timeout: 15000 })
    await waitPagerSettled(page)
    await waitZoomSettled(page)
  }

  const expectOnToday = async (page: Page): Promise<void> => {
    await expect(heading(page, '12月')).toBeVisible({ timeout: 5000 })
    await waitPagerSettled(page)
    await waitZoomSettled(page)
    await expect(nowCell(page, '2026-12-24')).toHaveAttribute(
      'aria-current',
      'date',
    )
    // 今天没展开时只画手绘圈，不写 data-selected；别的日子不应有选中框
    await expect(
      page.locator('.hd-page[data-at="now"] .hd-cell[data-selected]'),
    ).toHaveCount(0)
    await expect(page.locator('.hd-dayview')).toHaveAttribute(
      'aria-label',
      '12月24日的安排',
    )
    await expect(page.locator('.hd-leaf:not([data-idle])')).toHaveCount(0)
  }

  const goToMonth = async (
    page: Page,
    direction: 'left' | 'right',
    month: string,
  ): Promise<void> => {
    const pages = page.locator('.hd-cal .hd-pages')
    await dragHorizontal(page, pages, direction)
    await waitPagerSettled(page)
    await expect(heading(page, month)).toBeVisible({ timeout: 5000 })
  }

  test('翻到一半、连点两三下、翻完马上点、日子展开着点今天，都回到本月选中今天', async ({
    page,
  }) => {
    await openCalendar(page)
    const pages = page.locator('.hd-cal .hd-pages')

    // 正翻到一半点：12 月往左滑去 1 月，还在翻就点今天
    await dragHorizontal(page, pages, 'left')
    await expect(pages).toHaveAttribute('data-moving', /.+/)
    await clickToday(page)
    await expectOnToday(page)

    // 连点两三下：到 11 月，连点三下今天
    await goToMonth(page, 'right', '11月')
    await page.evaluate(() => {
      const button = [...document.querySelectorAll('button')].find(
        (item) =>
          item.querySelector('.hd-btn__label')?.textContent?.trim() === '今天',
      )
      if (!button) throw new Error('找不到今天')
      button.click()
      button.click()
      button.click()
    })
    await expectOnToday(page)

    // 翻完马上点：到 1 月，翻完立刻点今天
    await goToMonth(page, 'left', '1月')
    await clickToday(page)
    await expectOnToday(page)

    // 日子展开着点：到 11 月展开 15 日，再点今天
    await goToMonth(page, 'right', '11月')
    await openDay(page, '2026-11-15')
    await clickToday(page)
    await expectOnToday(page)
    await expect(page.locator('.hd-days[data-open]')).toHaveCount(0)
  })

  test('正缩放着连点今天：停在 12 月选中今天，不剩卡住的纸', async ({
    page,
  }) => {
    await openCalendar(page)
    await goToMonth(page, 'right', '11月')
    await goToMonth(page, 'right', '10月')
    await clickToday(page)
    await page.waitForFunction(
      () =>
        document
          .querySelector('.hd-zoom')
          ?.hasAttribute('data-zooming') === true,
    )
    await page.evaluate(() => {
      const button = [...document.querySelectorAll('button')].find(
        (item) =>
          item.querySelector('.hd-btn__label')?.textContent?.trim() === '今天',
      )
      if (!button) throw new Error('找不到今天')
      button.click()
      button.click()
    })
    await expectOnToday(page)
  })

  test('翻页效果选平移时，点今天也照常回到本月选中今天', async ({
    page,
  }) => {
    await installClock(page)
    await mockCalendarAccount(page, {
      effects: { ...DEFAULT_EFFECTS, monthTurn: 'slide', festival: false },
    })
    await page.goto('/calendar')
    await expect(heading(page, '12月')).toBeVisible({ timeout: 15000 })
    await waitPagerSettled(page)
    await waitZoomSettled(page)
    await goToMonth(page, 'right', '11月')
    await page.evaluate(() => {
      const pages = document.querySelector('.hd-cal .hd-pages')
      const state = { seen: [] as string[] }
      ;(
        window as unknown as {
          __todaySlide?: {
            seen: string[]
            stop: () => void
          }
        }
      ).__todaySlide = {
        seen: state.seen,
        stop: () => cancelAnimationFrame(raf),
      }
      const tick = (): void => {
        const moving = pages?.getAttribute('data-moving')
        if (moving && !state.seen.includes(moving)) state.seen.push(moving)
        raf = requestAnimationFrame(tick)
      }
      let raf = requestAnimationFrame(tick)
    })
    await clickToday(page)
    await expectOnToday(page)
    const seen = await page.evaluate(() => {
      const probe = (
        window as unknown as {
          __todaySlide?: { seen: string[]; stop: () => void }
        }
      ).__todaySlide
      probe?.stop()
      return probe?.seen ?? []
    })
    expect(seen).toContain('slide')
  })

  test('开了减少动态效果时，点今天直接回到本月选中今天', async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await openCalendar(page)
    await goToMonth(page, 'right', '11月')
    await clickToday(page)
    await expectOnToday(page)
    await goToMonth(page, 'right', '11月')
    await goToMonth(page, 'right', '10月')
    await clickToday(page)
    await expectOnToday(page)
  })
})

test.describe('点开一天的惰性区域', () => {
  test('点开一天时只有那一周可点，别的周都是 inert', async ({ page }) => {
    await installClock(page)
    await mockCalendarAccount(page)
    await page.goto('/calendar')
    await expect(heading(page, '12月')).toBeVisible({ timeout: 15000 })
    const rows = nowPage(page).locator('.hd-weekrow')
    await expect(rows).toHaveCount(5)
    expect(
      await rows.evaluateAll((elements) =>
        elements.map((element) => element.hasAttribute('inert')),
      ),
    ).toEqual([false, false, false, false, false])

    await openDay(page, '2026-12-24')
    expect(
      await rows.evaluateAll((elements) =>
        elements.map((element) => element.hasAttribute('inert')),
      ),
    ).toEqual([true, true, true, false, true])

    await nowCell(page, '2026-12-24').click()
    await expect(nowCell(page, '2026-12-24')).toHaveAttribute(
      'aria-expanded',
      'false',
    )
    expect(
      await rows.evaluateAll((elements) =>
        elements.map((element) => element.hasAttribute('inert')),
      ),
    ).toEqual([false, false, false, false, false])
  })
})

test.describe('展示页的截止过期按钟点', () => {
  test('到下一个截止时间自己更新，正好到点不算', async ({ page }) => {
    await installClock(page, new Date('2026-12-24T23:58:00+08:00'))
    await gotoDesign(page)
    const section = page.locator('[data-section="calendar"]')
    await section.scrollIntoViewIfNeeded()
    const day24 = section.locator(
      '.hd-page[data-at="now"] .hd-cell[data-date="2026-12-24"]',
    )
    await day24.click()
    const card = section.locator('.hd-dayview')
    const report = card.locator('.hd-row').filter({ hasText: '交实验报告' })
    await expect(report).toContainText('截止')
    await expect(report).not.toContainText('过期了')

    // 23:59 正好到点，还不算过期
    await page.clock.fastForward('00:01:00')
    await expect(report).toContainText('截止')
    await expect(report).not.toContainText('过期了')

    // 过了 23:59，到点自己变成过期
    await page.clock.fastForward('00:01:01')
    await expect(report).toContainText('过期了')
  })

  test('切回前台时更新过期', async ({ page }) => {
    await installClock(page)
    await gotoDesign(page)
    const section = page.locator('[data-section="calendar"]')
    await section.scrollIntoViewIfNeeded()
    const day24 = section.locator(
      '.hd-page[data-at="now"] .hd-cell[data-date="2026-12-24"]',
    )
    await day24.click()
    const report = section
      .locator('.hd-dayview .hd-row')
      .filter({ hasText: '交实验报告' })
    await expect(report).not.toContainText('过期了')

    await page.clock.setFixedTime(new Date('2026-12-25T00:00:30+08:00'))
    await page.evaluate(() => {
      document.dispatchEvent(new Event('visibilitychange'))
    })
    await expect(report).toContainText('过期了')
  })
})


test.describe('今天页切到日历、翻回看过的月份', () => {
  test('翻回看过的月份再切列表不闪骨架屏，取回前先显示已有', async ({
    page,
  }) => {
    const event = {
      id: 'seen-event',
      kind: 'event',
      title: '日历里看过',
      note: '',
      categoryId: null,
      date: '2026-12-24',
      allDay: false,
      startTime: '09:00',
      endTime: '10:00',
      tz: 'Asia/Shanghai',
      remindMinutes: null,
      completedAt: null,
      repeat: { type: 'none' },
      rule: { type: 'none' },
      saveId: 'save-seen',
      createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-01T00:00:00.000Z',
    }
    await installClock(page)
    await mockCalendarAccount(page)
    await page.route('**/api/events**', async (route) => {
      const request = route.request()
      const url = new URL(request.url())
      if (request.method() === 'GET' && url.pathname === '/api/events') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ events: [event], overrides: [] }),
        })
        return
      }
      await route.fallback()
    })
    await page.goto('/')
    await expectTodayPage(page)
    await expect(
      page.locator('.hd-row__title').filter({ hasText: '日历里看过' }),
    ).toBeVisible()

    const calendarLoaded = page.waitForResponse((response) => {
      const request = response.request()
      if (request.method() !== 'GET') return false
      const url = new URL(response.url())
      return (
        url.pathname === '/api/events' &&
        url.searchParams.get('from') === '2026-11-01' &&
        url.searchParams.get('to') === '2027-01-31'
      )
    })
    await clickNav(page, '日历')
    await expect(heading(page, '12月')).toBeVisible()
    await calendarLoaded
    const viewGroup = page.getByRole('radiogroup', { name: '看哪种' })
    const febLoaded = page.waitForResponse((response) => {
      const request = response.request()
      if (request.method() !== 'GET') return false
      const url = new URL(response.url())
      return (
        url.pathname === '/api/events' &&
        url.searchParams.get('from') === '2027-02-01'
      )
    })
    await viewGroup.getByRole('radio', { name: '列表', exact: true }).click()
    await expect(
      page.locator('.hd-agenda__day[data-day="2026-12-24"]'),
    ).toContainText('日历里看过')
    await febLoaded
    await viewGroup.getByRole('radio', { name: '月', exact: true }).click()
    await expect(heading(page, '12月')).toBeVisible()
    await page.waitForTimeout(100)

    // 再看一次列表：所有月份都取过，慢慢刷新时也不能闪骨架屏。
    await page.route('**/api/events**', async (route) => {
      const request = route.request()
      const url = new URL(request.url())
      if (request.method() === 'GET' && url.pathname === '/api/events') {
        await new Promise((resolve) => setTimeout(resolve, 1000))
      }
      await route.fallback()
    })
    await page.evaluate(() => {
      const state = window as unknown as {
        __calFrames?: Array<{ skeleton: boolean; content: boolean }>
        __calFrameStop?: boolean
      }
      state.__calFrames = []
      state.__calFrameStop = false
      const sample = (): void => {
        if (state.__calFrameStop) return
        state.__calFrames?.push({
          skeleton: document.querySelector('.hd-skeleton') !== null,
          content: (document.body.textContent ?? '').includes('日历里看过'),
        })
        window.requestAnimationFrame(sample)
      }
      window.requestAnimationFrame(sample)
    })
    await viewGroup.getByRole('radio', { name: '列表', exact: true }).click()
    await expect(
      page.locator('.hd-agenda__day[data-day="2026-12-24"]'),
    ).toContainText('日历里看过')
    await expect(page.locator('.hd-skeleton')).toHaveCount(0)
    await page.waitForTimeout(1200)
    const frames = await page.evaluate(() => {
      const state = window as unknown as {
        __calFrames?: Array<{ skeleton: boolean; content: boolean }>
        __calFrameStop?: boolean
      }
      state.__calFrameStop = true
      return state.__calFrames ?? []
    })
    expect(frames.length).toBeGreaterThan(0)
    expect(frames.some((frame) => frame.skeleton)).toBe(false)
    expect(frames.some((frame) => frame.content)).toBe(true)
    await expect(
      page.locator('.hd-agenda__day[data-day="2026-12-24"]'),
    ).toContainText('日历里看过')
  })

  test('列表第一次切过去，二月这段没取过时仍是骨架屏，不写没有安排', async ({
    page,
  }) => {
    await installClock(page)
    await mockCalendarAccount(page)
    await page.goto('/calendar')
    await expect(heading(page, '12月')).toBeVisible({ timeout: 15000 })
    await page.route('**/api/events**', async (route) => {
      const request = route.request()
      const url = new URL(request.url())
      if (
        request.method() === 'GET' &&
        url.pathname === '/api/events' &&
        url.searchParams.get('from') === '2027-02-01'
      ) {
        await new Promise((resolve) => setTimeout(resolve, 1000))
      }
      await route.fallback()
    })
    await page
      .getByRole('radiogroup', { name: '看哪种' })
      .getByRole('radio', { name: '列表', exact: true })
      .click()
    await expect(page.locator('.hd-skeleton').first()).toBeVisible()
    await expect(page.getByText('接下来没有安排')).toHaveCount(0)
    await expect(page.getByText('今天没有安排')).toHaveCount(0)
  })
})
