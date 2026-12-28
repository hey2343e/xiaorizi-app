/// <reference lib="dom" />
import { expect, test } from '@playwright/test'
import type { Locator, Page, TestInfo } from '@playwright/test'
import { accountAt, type E2eUser } from './accounts.ts'
import {
  createEvent,
  installClock,
  loginWith,
} from './calendar-data-helpers.ts'

const HOLIDAY_TIME = new Date('2026-10-03T09:00:00+08:00')

async function prepareHolidayUser(
  page: Page,
  testInfo: TestInfo,
  slot: number,
): Promise<E2eUser> {
  const user = accountAt(testInfo, 'holidayMarkUsers', slot)
  await installClock(page, HOLIDAY_TIME)
  await loginWith(page, user)
  return user
}

async function openHolidayPage(page: Page): Promise<void> {
  await page.goto('/settings/holidays')
  await expect(
    page.getByRole('heading', { name: '放假标记', level: 1 }),
  ).toBeVisible({ timeout: 15000 })
}

function penGroup(page: Page): Locator {
  return page.getByRole('radiogroup', { name: '画法' })
}

function inkGroup(page: Page): Locator {
  return page.getByRole('radiogroup', { name: '颜色' })
}

function sample(page: Page): Locator {
  return page.locator('.hd-hl-sample')
}

function sampleSvg(page: Page): Locator {
  return sample(page).locator('svg.hd-hl')
}

function nowMonthPage(page: Page): Locator {
  return page.locator('.hd-cal:not(.hd-time):not(.hd-agenda) .hd-page[data-at="now"]')
}

function viewGroup(page: Page): Locator {
  return page.getByRole('radiogroup', { name: '看哪种' })
}

async function switchView(page: Page, name: string): Promise<void> {
  await viewGroup(page).getByRole('radio', { name, exact: true }).click()
}

async function readServerEffects(page: Page): Promise<Record<string, unknown>> {
  return page.evaluate(async () => {
    const res = await fetch('/api/prefs')
    const body = (await res.json()) as {
      effects: Record<string, unknown>
    }
    return body.effects
  })
}

async function patchServerEffects(
  page: Page,
  effects: Record<string, unknown>,
): Promise<void> {
  const status = await page.evaluate(async (payload) => {
    const res = await fetch('/api/prefs', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ effects: payload }),
    })
    return res.status
  }, effects)
  expect(status).toBe(200)
}

async function inkHeight(svg: Locator): Promise<number> {
  return svg
    .locator('.hd-hl__ink')
    .first()
    .evaluate((element) => (element as SVGGraphicsElement).getBBox().height)
}

async function expectNoHorizontalOverflow(
  page: Page,
  scope?: Locator,
): Promise<void> {
  const metrics = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
    bodyScrollWidth: document.body.scrollWidth,
  }))
  expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.clientWidth + 1)
  expect(metrics.bodyScrollWidth).toBeLessThanOrEqual(metrics.clientWidth + 1)
  if (scope) {
    const box = await scope.evaluate((element) => ({
      scrollWidth: element.scrollWidth,
      clientWidth: element.clientWidth,
    }))
    expect(box.scrollWidth).toBeLessThanOrEqual(box.clientWidth + 1)
  }
}

async function liveUpdateEffects(
  page: Page,
  effects: Record<string, string>,
): Promise<void> {
  await page.evaluate(async (payload) => {
    const modulePath = '/src/modules/prefs/prefsStore.ts'
    const mod = (await import(modulePath)) as unknown as {
      prefsStore: {
        updateEffects: (patch: Record<string, string>) => void
      }
    }
    mod.prefsStore.updateEffects(payload)
  }, effects)
}

async function waitPreparedMiniMonths(page: Page): Promise<void> {
  await expect
    .poll(() =>
      page.evaluate(() => {
        const byYear: Record<string, number> = {}
        for (const mini of document.querySelectorAll<HTMLElement>(
          '.hd-mini',
        )) {
          const canvas = mini.querySelector('canvas')
          if (!canvas || (canvas.width === 300 && canvas.height === 150)) {
            continue
          }
          const year = (mini.dataset.ym ?? '').split('-')[0] ?? ''
          byYear[year] = (byYear[year] ?? 0) + 1
        }
        return byYear
      }),
    )
    .toEqual({ '2025': 12, '2026': 12, '2027': 12 })
}

async function holidayPixelCount(
  page: Page,
  ym: string,
  day: number,
  hex: string,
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
      const match = /^#([0-9a-f]{6})$/i.exec(hex)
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

test('1. 设置页：默认宽笔绿、两行、小样和读屏文字，刚进来没有重涂', async ({
  page,
}, testInfo) => {
  await prepareHolidayUser(page, testInfo, 0)
  await page.goto('/me')
  await page.getByRole('link', { name: '日历和课表' }).click()
  await expect(
    page.getByRole('heading', { name: '日历和课表', level: 1 }),
  ).toBeVisible()
  const row = page.locator('.hd-row').filter({ hasText: '放假标记' })
  await expect(row).toBeVisible()
  await expect(row).not.toContainText('即将推出')
  await expect(row).toHaveAttribute('href', '/settings/holidays')
  await row.click()
  await expect(page).toHaveURL(/\/settings\/holidays$/)
  await expect(
    page.getByRole('heading', { name: '放假标记', level: 1 }),
  ).toBeVisible()
  await expect(
    page.getByRole('button', { name: '返回日历和课表' }),
  ).toBeVisible()
  await expect(page.locator('nav.hd-nav')).toHaveCount(0)

  await expect(
    penGroup(page).getByRole('radio', { name: '宽笔' }),
  ).toBeChecked()
  await expect(penGroup(page).getByRole('radio')).toHaveCount(2)
  await expect(
    inkGroup(page).getByRole('radio', { name: '绿' }),
  ).toBeChecked()
  await expect(inkGroup(page).getByRole('radio')).toHaveCount(5)
  for (const label of ['绿', '蓝', '黄', '橙', '紫']) {
    await expect(
      inkGroup(page).getByRole('radio', { name: label }),
    ).toBeVisible()
  }

  const box = sample(page)
  await expect(box).toHaveRole('img')
  await expect(box).toHaveAttribute(
    'aria-label',
    '示例：10月1日到7日放假，宽笔，绿色',
  )
  expect(
    await box.locator('.hd-weekhead span').allTextContents(),
  ).toEqual(['一', '二', '三', '四', '五', '六', '日'])
  expect(
    await box.locator('.hd-weekno').allTextContents(),
  ).toEqual(['40', '41'])
  await expect(box.locator('.hd-hl-sample__row')).toHaveCount(2)
  await expect(box.locator('.hd-cell')).toHaveCount(11)
  await expect(box.locator('.hd-cell[data-holiday="wide"]')).toHaveCount(7)
  await expect(
    box.locator('span.hd-cell[data-holiday]').filter({ hasText: '8' }),
  ).toHaveCount(0)
  await expect(sampleSvg(page)).toHaveCount(2)
  await expect(sampleSvg(page).nth(0)).toHaveAttribute('data-ink', 'green')
  await expect(sampleSvg(page).nth(1)).toHaveAttribute('data-ink', 'green')
  await expect(sampleSvg(page).nth(0)).not.toHaveAttribute(
    'data-draw',
    '',
  )
  await expect(sampleSvg(page).nth(1)).not.toHaveAttribute(
    'data-draw',
    '',
  )
  expect(
    await sampleSvg(page)
      .nth(1)
      .evaluate((element) => element.style.getPropertyValue('--hd-wait')),
  ).toBe('4')
  expect(await inkHeight(sampleSvg(page).nth(0))).toBeGreaterThan(28)
})

test('2. 换画法或颜色：小样重新涂，第二行等第一行涂完', async ({
  page,
}, testInfo) => {
  await prepareHolidayUser(page, testInfo, 1)
  await openHolidayPage(page)
  const firstBefore = await inkHeight(sampleSvg(page).nth(0))
  expect(firstBefore).toBeGreaterThan(28)
  const widePath = await sampleSvg(page)
    .nth(0)
    .locator('.hd-hl__ink')
    .getAttribute('d')
  expect(widePath).toBeTruthy()

  await penGroup(page).getByRole('radio', { name: '细笔' }).click()
  await expect(
    penGroup(page).getByRole('radio', { name: '细笔' }),
  ).toBeChecked()
  await expect(boxCellHoliday(page, 'thin')).toHaveCount(7)
  await expect(sampleSvg(page)).toHaveCount(2)
  for (const index of [0, 1]) {
    await expect(sampleSvg(page).nth(index)).toHaveAttribute('data-draw', '')
    expect(
      await sampleSvg(page)
        .nth(index)
        .evaluate((element) => getComputedStyle(element).animationName),
    ).toBe('hd-hl-draw')
  }
  const thinPath = await sampleSvg(page)
    .nth(0)
    .locator('.hd-hl__ink')
    .getAttribute('d')
  expect(thinPath).not.toBe(widePath)
  expect(await inkHeight(sampleSvg(page).nth(0))).toBeGreaterThan(6)
  expect(await inkHeight(sampleSvg(page).nth(0))).toBeLessThan(20)
  await expect.poll(() => readServerEffects(page)).toMatchObject({
    holidayPen: 'thin',
  })

  await sampleSvg(page)
    .nth(0)
    .evaluate((element) => {
      ;(
        window as unknown as { __oldHolidaySvg?: Element }
      ).__oldHolidaySvg = element
    })
  await inkGroup(page).getByRole('radio', { name: '蓝' }).click()
  await expect(sampleSvg(page).nth(0)).toHaveAttribute('data-ink', 'blue')
  await expect(sampleSvg(page).nth(1)).toHaveAttribute('data-ink', 'blue')
  await expect(sampleSvg(page)).toHaveCount(2)
  for (const index of [0, 1]) {
    await expect(sampleSvg(page).nth(index)).toHaveAttribute('data-draw', '')
  }
  expect(
    await page.evaluate(
      () =>
        !(
          window as unknown as { __oldHolidaySvg?: Element }
        ).__oldHolidaySvg?.isConnected,
    ),
  ).toBe(true)
  await expect.poll(() => readServerEffects(page)).toMatchObject({
    holidayPen: 'thin',
    holidayInk: 'blue',
  })
})

function boxCellHoliday(page: Page, value: string): Locator {
  return sample(page).locator(`.hd-cell[data-holiday="${value}"]`)
}

test('3. 连着快点几次：最后停在最后选的那个，服务器也是最后的', async ({
  page,
}, testInfo) => {
  await prepareHolidayUser(page, testInfo, 2)
  let patches = 0
  await page.route('**/api/prefs', async (route) => {
    if (route.request().method() === 'PATCH') {
      patches += 1
      await new Promise((resolve) => setTimeout(resolve, 180))
    }
    await route.continue()
  })
  await openHolidayPage(page)
  await penGroup(page).getByRole('radio', { name: '细笔' }).click()
  await inkGroup(page).getByRole('radio', { name: '蓝' }).click()
  await penGroup(page).getByRole('radio', { name: '宽笔' }).click()
  await inkGroup(page).getByRole('radio', { name: '紫' }).click()
  await penGroup(page).getByRole('radio', { name: '细笔' }).click()

  await expect(
    penGroup(page).getByRole('radio', { name: '细笔' }),
  ).toBeChecked()
  await expect(
    penGroup(page).getByRole('radio', { name: '宽笔' }),
  ).not.toBeChecked()
  await expect(
    inkGroup(page).getByRole('radio', { name: '紫' }),
  ).toBeChecked()
  await expect(
    inkGroup(page).getByRole('radio', { name: '蓝' }),
  ).not.toBeChecked()
  await expect(boxCellHoliday(page, 'thin')).toHaveCount(7)
  await expect(sampleSvg(page).nth(0)).toHaveAttribute('data-ink', 'purple')
  await expect(sampleSvg(page).nth(1)).toHaveAttribute('data-ink', 'purple')
  await expect(sampleSvg(page).nth(0)).toHaveAttribute('data-draw', '')
  expect(await inkHeight(sampleSvg(page).nth(0))).toBeLessThan(20)
  await expect.poll(() => patches).toBeGreaterThan(0)
  await expect.poll(() => readServerEffects(page)).toMatchObject({
    holidayPen: 'thin',
    holidayInk: 'purple',
  })
  await expect(page.locator('.hd-toast')).toHaveCount(0)
  await expect(
    penGroup(page).getByRole('radio', { name: '细笔' }),
  ).toBeChecked()
  await expect(
    inkGroup(page).getByRole('radio', { name: '紫' }),
  ).toBeChecked()
})

test('4. 没存上：变回原来的并提示，小样也重新涂', async ({
  page,
}, testInfo) => {
  await prepareHolidayUser(page, testInfo, 3)
  let patches = 0
  await page.route('**/api/prefs', async (route) => {
    if (route.request().method() === 'PATCH') {
      patches += 1
      await route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: '{"error":{"code":"INTERNAL","message":"服务器开小差了"}}',
      })
      return
    }
    await route.continue()
  })
  await openHolidayPage(page)
  await penGroup(page).getByRole('radio', { name: '细笔' }).click()
  await expect.poll(() => patches).toBe(1)
  const toast = page.locator('.hd-toast')
  await expect(toast).toContainText('没存上，已经改回来了')
  await expect(toast.getByRole('button', { name: '知道了' })).toBeVisible()
  await expect(
    penGroup(page).getByRole('radio', { name: '宽笔' }),
  ).toBeChecked()
  await expect(
    penGroup(page).getByRole('radio', { name: '细笔' }),
  ).not.toBeChecked()
  await expect(boxCellHoliday(page, 'wide')).toHaveCount(7)
  await expect(sampleSvg(page).nth(0)).toHaveAttribute('data-ink', 'green')
  await expect(sampleSvg(page).nth(0)).toHaveAttribute('data-draw', '')
  await expect(sampleSvg(page).nth(1)).toHaveAttribute('data-draw', '')
  expect(await inkHeight(sampleSvg(page).nth(0))).toBeGreaterThan(28)
  await expect.poll(() => readServerEffects(page)).toMatchObject({
    holidayPen: 'wide',
    holidayInk: 'green',
  })
})

test('5. 断网：顶部断网条，画法和颜色两行都不能选', async ({
  page,
}, testInfo) => {
  await prepareHolidayUser(page, testInfo, 4)
  await openHolidayPage(page)
  await page.context().setOffline(true)
  await expect(page.locator('.hd-offline')).toContainText(
    '网络已断开，暂时不能修改',
  )
  for (const label of ['宽笔', '细笔']) {
    await expect(
      penGroup(page).getByRole('radio', { name: label }),
    ).toBeDisabled()
  }
  for (const label of ['绿', '蓝', '黄', '橙', '紫']) {
    await expect(
      inkGroup(page).getByRole('radio', { name: label }),
    ).toBeDisabled()
  }
  await expect(
    penGroup(page).getByRole('radio', { name: '宽笔' }),
  ).toBeChecked()
  await expect(
    inkGroup(page).getByRole('radio', { name: '绿' }),
  ).toBeChecked()
  await expect(boxCellHoliday(page, 'wide')).toHaveCount(7)
  await page.context().setOffline(false)
  await expect(page.locator('.hd-offline')).toHaveCount(0)
  await expect(
    penGroup(page).getByRole('radio', { name: '细笔' }),
  ).toBeEnabled()
  await penGroup(page).getByRole('radio', { name: '细笔' }).click()
  await expect(
    penGroup(page).getByRole('radio', { name: '细笔' }),
  ).toBeChecked()
})

test('6. 减少动态效果：换了直接变，没有动画', async ({
  page,
}, testInfo) => {
  await prepareHolidayUser(page, testInfo, 5)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await openHolidayPage(page)
  await penGroup(page).getByRole('radio', { name: '细笔' }).click()
  await inkGroup(page).getByRole('radio', { name: '蓝' }).click()
  await expect(
    penGroup(page).getByRole('radio', { name: '细笔' }),
  ).toBeChecked()
  await expect(
    inkGroup(page).getByRole('radio', { name: '蓝' }),
  ).toBeChecked()
  await expect(boxCellHoliday(page, 'thin')).toHaveCount(7)
  await expect(sampleSvg(page).nth(0)).toHaveAttribute('data-ink', 'blue')
  await expect(sampleSvg(page).nth(1)).toHaveAttribute('data-ink', 'blue')
  for (const index of [0, 1]) {
    expect(
      await sampleSvg(page)
        .nth(index)
        .evaluate((element) => ({
          animation: getComputedStyle(element).animationName,
          running: element.getAnimations().length,
        })),
    ).toEqual({ animation: 'none', running: 0 })
  }
})

test('7. 日历：选细笔和蓝色后月、日、周、列表日期在左都变，日历里不重新涂', async ({
  page,
}, testInfo) => {
  await prepareHolidayUser(page, testInfo, 6)
  await patchServerEffects(page, { listStyle: 'side' })
  await createEvent(page, {
    title: '国庆安排',
    date: '2026-10-03',
    startTime: '10:00',
    endTime: '11:00',
  })
  await openHolidayPage(page)
  await penGroup(page).getByRole('radio', { name: '细笔' }).click()
  await inkGroup(page).getByRole('radio', { name: '蓝' }).click()
  await expect.poll(() => readServerEffects(page)).toMatchObject({
    holidayPen: 'thin',
    holidayInk: 'blue',
  })

  await page.goto('/calendar')
  await expect(
    page.getByRole('heading', { name: '10月', level: 1 }),
  ).toBeVisible({ timeout: 15000 })
  const month = nowMonthPage(page)
  await expect(month.locator('.hd-cell[data-holiday="thin"]')).toHaveCount(7)
  await expect(
    month.locator('.hd-cell[data-date="2026-10-01"]'),
  ).toHaveAttribute('data-holiday', 'thin')
  await expect(
    month.locator('.hd-cell[data-date="2026-10-08"]'),
  ).not.toHaveAttribute('data-holiday')
  await expect(month.locator('.hd-week .hd-hl')).toHaveCount(2)
  expect(
    await month
      .locator('.hd-week .hd-hl')
      .evaluateAll((elements) =>
        elements.map((element) => element.getAttribute('data-ink')),
      ),
  ).toEqual(['blue', 'blue'])
  await expect(month.locator('.hd-hl[data-draw]')).toHaveCount(0)
  expect(await inkHeight(month.locator('.hd-week .hd-hl').nth(0))).toBeLessThan(
    20,
  )
  expect(
    await month.locator('.hd-week .hd-hl').evaluateAll((elements) =>
      elements.every((element) => element.getAnimations().length === 0),
    ),
  ).toBe(true)

  await switchView(page, '日')
  await expect(page.locator('.hd-cal.hd-time[data-kind="day"]')).toBeVisible()
  const strip = page.locator('.hd-strip .hd-page[data-at="now"]')
  await expect(
    strip.locator('.hd-cell[data-date="2026-10-01"]'),
  ).toHaveAttribute('data-holiday', 'thin')
  await expect(strip.locator('.hd-hl')).toHaveCount(1)
  await expect(strip.locator('.hd-hl')).toHaveAttribute('data-ink', 'blue')
  await expect(strip.locator('.hd-hl[data-draw]')).toHaveCount(0)
  expect(await inkHeight(strip.locator('.hd-hl'))).toBeLessThan(20)

  await switchView(page, '周')
  await expect(page.locator('.hd-cal.hd-time[data-kind="week"]')).toBeVisible()
  const week = page.locator(
    '.hd-cal.hd-time > .hd-pages:not(.hd-strip) .hd-page[data-at="now"]',
  )
  await expect(
    week.locator('.hd-cell[data-date="2026-10-01"]'),
  ).toHaveAttribute('data-holiday', 'thin')
  await expect(week.locator('.hd-weekrow .hd-hl')).toHaveCount(1)
  await expect(week.locator('.hd-weekrow .hd-hl')).toHaveAttribute(
    'data-ink',
    'blue',
  )
  await expect(week.locator('.hd-hl[data-draw]')).toHaveCount(0)
  expect(
    await inkHeight(week.locator('.hd-weekrow .hd-hl')),
  ).toBeLessThan(20)

  await switchView(page, '列表')
  const agenda = page.locator('.hd-cal.hd-agenda[data-style="side"]')
  await expect(agenda).toBeVisible()
  const today = agenda.locator(
    '.hd-agenda__day[data-day="2026-10-03"]',
  )
  await expect(today).toBeVisible()
  const listHl = today.locator('.hd-agenda__date .hd-hl')
  await expect(listHl).toHaveCount(1)
  await expect(listHl).toHaveAttribute('data-ink', 'blue')
  await expect(listHl).not.toHaveAttribute('data-draw', '')
  expect(await inkHeight(listHl)).toBeLessThan(20)
})

test('8. 年历：只跟着换颜色，已经画好的小月历也会重画', async ({
  page,
}, testInfo) => {
  await prepareHolidayUser(page, testInfo, 7)
  await page.goto('/calendar')
  await expect(
    page.getByRole('heading', { name: '10月', level: 1 }),
  ).toBeVisible({ timeout: 15000 })
  await waitPreparedMiniMonths(page)
  await expect
    .poll(() => holidayPixelCount(page, '2026-10', 1, '#C9EDA8'))
    .toBeGreaterThan(100)
  await expect
    .poll(() => holidayPixelCount(page, '2026-10', 1, '#BDE5F7'))
    .toBeLessThan(10)
  const greenChecksum = await canvasChecksum(page, '2026-10')

  await liveUpdateEffects(page, { holidayPen: 'thin' })
  await expect.poll(() => readServerEffects(page)).toMatchObject({
    holidayPen: 'thin',
  })
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  )
  expect(await canvasChecksum(page, '2026-10')).toBe(greenChecksum)

  await page.evaluate(() => {
    const root = document.querySelector(
      '.hd-cal:not(.hd-time):not(.hd-agenda) .hd-page[data-at="now"]',
    )
    if (!root) throw new Error('找不到月历')
    const records: Array<{
      type: string
      attr: string | null
      holiday: boolean
    }> = []
    const observer = new MutationObserver((list) => {
      for (const record of list) {
        const target = record.target
        const element =
          target instanceof Element ? target : target.parentElement
        records.push({
          type: record.type,
          attr: record.type === 'attributes' ? record.attributeName : null,
          holiday:
            element !== null &&
            (element.classList.contains('hd-hl') ||
              element.closest('.hd-hl') !== null),
        })
      }
    })
    observer.observe(root, {
      subtree: true,
      attributes: true,
      childList: true,
      characterData: true,
    })
    ;(
      window as unknown as {
        __holidayMutations?: { observer: MutationObserver; records: typeof records }
      }
    ).__holidayMutations = { observer, records }
  })
  await liveUpdateEffects(page, { holidayInk: 'blue' })
  await expect.poll(() => readServerEffects(page)).toMatchObject({
    holidayInk: 'blue',
  })
  await expect
    .poll(() => holidayPixelCount(page, '2026-10', 1, '#BDE5F7'))
    .toBeGreaterThan(100)
  await expect
    .poll(() => holidayPixelCount(page, '2026-10', 1, '#C9EDA8'))
    .toBeLessThan(10)
  expect(await canvasChecksum(page, '2026-10')).not.toBe(greenChecksum)

  const mutations = await page.evaluate(() => {
    const state = (
      window as unknown as {
        __holidayMutations?: {
          observer: MutationObserver
          records: Array<{
            type: string
            attr: string | null
            holiday: boolean
          }>
        }
      }
    ).__holidayMutations
    if (!state) return []
    state.observer.disconnect()
    return [...state.records]
  })
  expect(mutations.length).toBeGreaterThan(0)
  expect(
    mutations.every(
      (record) =>
        record.type === 'attributes' &&
        record.attr === 'data-ink' &&
        record.holiday,
    ),
  ).toBe(true)

  await page.getByRole('button', { name: '看 2026 年的年历' }).click()
  await expect(
    page.getByRole('heading', { name: '2026年', level: 1 }),
  ).toBeVisible({ timeout: 5000 })
  await expect
    .poll(() => holidayPixelCount(page, '2026-10', 1, '#BDE5F7'))
    .toBeGreaterThan(100)
})

test('9. 重新打开、换一个上下文登录还在', async ({
  page,
  browser,
}, testInfo) => {
  const user = await prepareHolidayUser(page, testInfo, 8)
  await openHolidayPage(page)
  await penGroup(page).getByRole('radio', { name: '细笔' }).click()
  await inkGroup(page).getByRole('radio', { name: '蓝' }).click()
  await expect.poll(() => readServerEffects(page)).toMatchObject({
    holidayPen: 'thin',
    holidayInk: 'blue',
  })

  await page.reload()
  await expect(
    page.getByRole('heading', { name: '放假标记', level: 1 }),
  ).toBeVisible()
  await expect(
    penGroup(page).getByRole('radio', { name: '细笔' }),
  ).toBeChecked()
  await expect(
    inkGroup(page).getByRole('radio', { name: '蓝' }),
  ).toBeChecked()
  await expect(boxCellHoliday(page, 'thin')).toHaveCount(7)
  await expect(sampleSvg(page).nth(0)).toHaveAttribute('data-ink', 'blue')
  await expect(sampleSvg(page).nth(0)).not.toHaveAttribute(
    'data-draw',
    '',
  )

  const baseURL = testInfo.project.use.baseURL
  if (typeof baseURL !== 'string') throw new Error('测试项目缺少 baseURL')
  const contextB = await browser.newContext({
    baseURL,
    viewport: { width: 390, height: 844 },
    timezoneId: 'Asia/Shanghai',
  })
  const pageB = await contextB.newPage()
  await installClock(pageB, HOLIDAY_TIME)
  await loginWith(pageB, user)
  await openHolidayPage(pageB)
  await expect(
    penGroup(pageB).getByRole('radio', { name: '细笔' }),
  ).toBeChecked()
  await expect(
    inkGroup(pageB).getByRole('radio', { name: '蓝' }),
  ).toBeChecked()
  await expect(sampleSvg(pageB).nth(0)).toHaveAttribute('data-ink', 'blue')
  await expect(boxCellHoliday(pageB, 'thin')).toHaveCount(7)
  await pageB.goto('/calendar')
  await expect(
    pageB.getByRole('heading', { name: '10月', level: 1 }),
  ).toBeVisible({ timeout: 15000 })
  const monthB = nowMonthPage(pageB)
  await expect(
    monthB.locator('.hd-cell[data-date="2026-10-01"]'),
  ).toHaveAttribute('data-holiday', 'thin')
  await expect(monthB.locator('.hd-week .hd-hl').nth(0)).toHaveAttribute(
    'data-ink',
    'blue',
  )
  await contextB.close()
})

test('10. 320 宽、125% 字号、浅色和夜间没有横向滚动', async ({
  page,
}, testInfo) => {
  await prepareHolidayUser(page, testInfo, 9)
  await page.setViewportSize({ width: 320, height: 700 })
  await openHolidayPage(page)
  await page.evaluate(() => {
    document.documentElement.style.fontSize = '125%'
  })
  await expectNoHorizontalOverflow(page, sample(page))
  await page.goto('/settings/appearance')
  await expect(
    page.getByRole('heading', { name: '外观', level: 1 }),
  ).toBeVisible()
  await page
    .getByRole('radiogroup', { name: '底色' })
    .getByRole('radio', { name: '夜间手账' })
    .click()
  await expect(page.locator('html')).toHaveAttribute('data-paper', 'dark')
  await openHolidayPage(page)
  await page.evaluate(() => {
    document.documentElement.style.fontSize = '125%'
  })
  await expect(page.locator('html')).toHaveAttribute('data-paper', 'dark')
  await expectNoHorizontalOverflow(page, sample(page))
})

test('11. 默认值：月、日、周视图的放假画法、颜色和笔迹都和原来一样', async ({
  page,
}, testInfo) => {
  await prepareHolidayUser(page, testInfo, 10)
  await page.goto('/calendar')
  await expect(
    page.getByRole('heading', { name: '10月', level: 1 }),
  ).toBeVisible({ timeout: 15000 })
  const month = nowMonthPage(page)
  await expect(month.locator('.hd-cell[data-holiday="wide"]')).toHaveCount(7)
  await expect(month.locator('.hd-week .hd-hl')).toHaveCount(2)
  expect(
    await month
      .locator('.hd-week .hd-hl')
      .evaluateAll((elements) =>
        elements.map((element) => element.getAttribute('data-ink')),
      ),
  ).toEqual(['green', 'green'])
  await expect(month.locator('.hd-hl[data-draw]')).toHaveCount(0)
  expect(await inkHeight(month.locator('.hd-week .hd-hl').nth(0))).toBeGreaterThan(
    28,
  )

  await switchView(page, '日')
  const strip = page.locator('.hd-strip .hd-page[data-at="now"]')
  await expect(
    strip.locator('.hd-cell[data-date="2026-10-01"]'),
  ).toHaveAttribute('data-holiday', 'wide')
  await expect(strip.locator('.hd-hl')).toHaveAttribute('data-ink', 'green')
  await expect(strip.locator('.hd-hl')).not.toHaveAttribute('data-draw', '')
  expect(await inkHeight(strip.locator('.hd-hl'))).toBeGreaterThan(28)

  await switchView(page, '周')
  const week = page.locator(
    '.hd-cal.hd-time > .hd-pages:not(.hd-strip) .hd-page[data-at="now"]',
  )
  await expect(
    week.locator('.hd-cell[data-date="2026-10-01"]'),
  ).toHaveAttribute('data-holiday', 'wide')
  await expect(week.locator('.hd-weekrow .hd-hl')).toHaveAttribute(
    'data-ink',
    'green',
  )
  await expect(week.locator('.hd-hl[data-draw]')).toHaveCount(0)
})
