/// <reference lib="dom" />
import { expect, test } from '@playwright/test'
import type { Locator, Page, TestInfo } from '@playwright/test'
import { accountAt } from './accounts.ts'
import {
  createEvent,
  installClock,
  loginWith,
  resetCalendarData,
} from './calendar-data-helpers.ts'
import {
  dialog,
  fillEventTitle,
  setDateField,
  setThemeBase,
  topAddButton,
  waitSheetIn,
} from './calendar-edit-helpers.ts'

const DEFAULT_TIME = new Date('2026-12-24T14:20:00+08:00')

async function prepareDayUser(
  page: Page,
  testInfo: TestInfo,
  slot: number,
  time: Date = DEFAULT_TIME,
): Promise<void> {
  const user = accountAt(testInfo, 'dayViewUsers', slot)
  await installClock(page, time)
  await loginWith(page, user)
  await resetCalendarData(page)
}

async function patchEffects(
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

async function readServerEffects(
  page: Page,
): Promise<Record<string, unknown>> {
  return page.evaluate(async () => {
    const res = await fetch('/api/prefs')
    const body = (await res.json()) as {
      effects: Record<string, unknown>
    }
    return body.effects
  })
}

function viewGroup(page: Page): Locator {
  return page.getByRole('radiogroup', { name: '看哪种' })
}

function title(page: Page): Locator {
  return page.getByRole('heading', { level: 1 })
}

function mainPages(page: Page): Locator {
  return page.locator('.hd-cal.hd-time > .hd-pages:not(.hd-strip)')
}

function nowScroll(page: Page): Locator {
  return page.locator('.hd-page[data-at="now"] .hd-scroll')
}

function nowCols(page: Page): Locator {
  return page.locator('.hd-page[data-at="now"] .hd-cols')
}

async function gotoDay(
  page: Page,
  options: { dayTurn?: 'button' | 'turn' | 'slide' } = {},
): Promise<void> {
  if (options.dayTurn) {
    await patchEffects(page, { dayTurn: options.dayTurn })
  }
  await page.goto('/calendar')
  await expect(viewGroup(page)).toBeVisible({ timeout: 15000 })
  await viewGroup(page)
    .getByRole('radio', { name: '日', exact: true })
    .click()
  await expect(page.locator('.hd-cal.hd-time')).toBeVisible()
  await expect(nowScroll(page)).toBeVisible()
}

async function waitMainSettled(page: Page): Promise<void> {
  await expect
    .poll(
      () => mainPages(page).getAttribute('data-moving'),
      { timeout: 5000 },
    )
    .toBeNull()
}

async function waitHeading(page: Page, name: string): Promise<void> {
  await expect(title(page)).toHaveText(name, { timeout: 5000 })
}

async function dragHorizontal(
  page: Page,
  target: Locator,
  direction: 'left' | 'right',
  inspect?: (pages: Locator) => Promise<void>,
): Promise<void> {
  const box = await target.boundingBox()
  if (!box) throw new Error('找不到可以滑动的区域')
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
  if (inspect) await inspect(mainPages(page))
  await page.mouse.up()
}

async function dragTo(
  page: Page,
  from: { x: number; y: number },
  to: { x: number; y: number },
): Promise<void> {
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  for (let step = 1; step <= 8; step += 1) {
    await page.mouse.move(
      from.x + ((to.x - from.x) * step) / 8,
      from.y + ((to.y - from.y) * step) / 8,
    )
    await page.waitForTimeout(6)
  }
  await page.mouse.up()
}

async function createParallelEvents(
  page: Page,
  date: string,
  count = 4,
): Promise<void> {
  for (let index = 0; index < count; index += 1) {
    await createEvent(page, {
      title: `并排${index + 1}`,
      date,
      startTime: '10:00',
      endTime: '11:00',
    })
  }
}

async function clickBlankAt(page: Page, minute: number): Promise<void> {
  await nowCols(page).evaluate((element, targetMinute) => {
    const col = element.querySelector<HTMLElement>('.hd-col')
    if (!col) throw new Error('找不到那一列')
    const rect = col.getBoundingClientRect()
    col.dispatchEvent(
      new MouseEvent('click', {
        bubbles: true,
        cancelable: true,
        clientX: rect.left + 30,
        clientY: rect.top + (rect.height * targetMinute) / 1440,
      }),
    )
  }, minute)
}

async function turnDay(
  page: Page,
  direction: 'prev' | 'next',
): Promise<void> {
  await page
    .getByRole('button', { name: direction === 'prev' ? '前一天' : '后一天' })
    .click()
  await waitMainSettled(page)
}

function nowPage(page: Page): Locator {
  return page.locator('.hd-page[data-at="now"]')
}

function emptyHint(page: Page): Locator {
  return nowPage(page).getByText('这一天还没有安排，点一下空白的地方就能加')
}

function blockTexts(page: Page): Locator {
  return page.locator('.hd-page[data-at="now"] .hd-col > .hd-block')
}

function blockByTitle(page: Page, text: string): Locator {
  return blockTexts(page).filter({ hasText: text }).first()
}

function appendDayNote(page: Page, text: string): Locator {
  return page.locator('.hd-topbar__titles').getByText(text)
}

test('1. 日视图：标题小字、日期条、跨半夜、并排、全天截止', async ({
  page,
}, testInfo) => {
  await prepareDayUser(page, testInfo, 0)
  await createEvent(page, {
    title: '跨年',
    date: '2026-12-24',
    startTime: '22:00',
    endTime: '00:30',
  })
  await createEvent(page, {
    title: '整天',
    date: '2026-12-24',
    allDay: true,
  })
  await createEvent(page, {
    title: '交报告',
    date: '2026-12-24',
    kind: 'deadline',
    startTime: '23:59',
  })
  for (const [titleText, start, end] of [
    ['甲', '10:00', '11:00'],
    ['乙', '10:00', '11:00'],
    ['丙', '10:30', '11:30'],
  ] as const) {
    await createEvent(page, {
      title: titleText,
      date: '2026-12-24',
      startTime: start,
      endTime: end,
    })
  }

  await gotoDay(page)
  await waitHeading(page, '12月24日')
  await expect(
    page.locator('.hd-topbar__titles .hd-text-sub'),
  ).toHaveText('周四 · 平安夜')

  // 日期条：今天的墨色圈，有周数，今天的圈在日视图里不换
  const todayCell = page.locator(
    '.hd-strip .hd-page[data-at="now"] .hd-cell[data-date="2026-12-24"]',
  )
  await expect(todayCell).toHaveAttribute('aria-current', 'date')
  await expect(todayCell).toHaveAttribute('data-selected', '')
  await expect(todayCell.locator('.hd-cell__circle')).toHaveCount(1)
  await expect(todayCell.locator('.hd-cell__circle')).not.toHaveAttribute(
    'data-viewing',
    '',
  )
  const circleBefore = await todayCell.locator('.hd-cell__circle path').getAttribute('d')
  expect(circleBefore).toBeTruthy()
  await expect(
    page.locator('.hd-strip .hd-page[data-at="now"] .hd-weekno'),
  ).toHaveAttribute('aria-label', /^第 \d+ 周$/)

  // 最上面：全天和截止，截止写今天截止
  const tops = page.locator('.hd-page[data-at="now"] .hd-tops .hd-top')
  await expect(tops).toHaveCount(2)
  await expect(tops.locator('.hd-tops__label')).toHaveText(['全天', '23:59'])
  await expect(tops.nth(0)).toContainText('整天')
  await expect(tops.nth(1)).toContainText('交报告')
  await expect(tops.nth(1)).toContainText('今天截止')

  // 按钟点排：跨半夜头一段 + 三条并排，时间与一共多久写全
  await expect(blockTexts(page)).toHaveCount(4)
  const cross = blockByTitle(page, '跨年')
  await expect(cross).toContainText('22:00 到第二天 00:30')
  await expect(cross).toHaveAttribute('data-part', 'head')
  await expect(cross).toHaveAttribute('data-from', '1320')
  await expect(cross).toHaveAttribute('data-to', '1440')
  const alpha = blockByTitle(page, '甲')
  await expect(alpha).toContainText('10:00–11:00 · 1 小时')
  const laneInfo = await blockTexts(page).evaluateAll((elements) =>
    elements
      .filter((element) => element.textContent?.includes('并排') === false)
      .filter((element) =>
        ['甲', '乙', '丙'].some((name) =>
          element.textContent?.includes(name),
        ),
      )
      .map((element) => ({
        lane: (element as HTMLElement).style.getPropertyValue('--hd-lane'),
        lanes: (element as HTMLElement).style.getPropertyValue('--hd-lanes'),
      })),
  )
  expect(laneInfo).toHaveLength(3)
  expect(new Set(laneInfo.map((entry) => entry.lane)).size).toBe(3)
  expect(laneInfo.every((entry) => entry.lanes === '3')).toBe(true)

  // 第二天：从昨天跨过来的尾一段，勾的是开始那天；日期条换灰虚线圈
  await turnDay(page, 'next')
  await waitHeading(page, '12月25日')
  await expect(appendDayNote(page, '周五')).toBeVisible()
  const tail = blockByTitle(page, '跨年')
  await expect(tail).toContainText('昨天 22:00 到 00:30')
  await expect(tail).toHaveAttribute('data-part', 'tail')
  await expect(tail).toHaveAttribute('data-from', '0')
  await expect(tail).toHaveAttribute('data-to', '30')
  const viewing = page.locator(
    '.hd-strip .hd-page[data-at="now"] .hd-cell[data-date="2026-12-25"] .hd-cell__circle',
  )
  await expect(viewing).toHaveAttribute('data-viewing', '')
  await expect(
    page.locator(
      '.hd-strip .hd-page[data-at="now"] .hd-cell[data-date="2026-12-24"]',
    ),
  ).toHaveAttribute('aria-current', 'date')
  await expect(
    page.locator(
      '.hd-strip .hd-page[data-at="now"] .hd-cell[data-date="2026-12-24"] .hd-cell__circle',
    ),
  ).not.toHaveAttribute('data-viewing', '')

  // 回今天：今天的圈还是原来那个
  await turnDay(page, 'prev')
  await waitHeading(page, '12月24日')
  expect(
    await todayCell.locator('.hd-cell__circle path').getAttribute('d'),
  ).toBe(circleBefore)
})

test('2. 日视图换天：按钮模式箭头换天，左右滑只拖画布绝不换天', async ({
  page,
}, testInfo) => {
  await prepareDayUser(page, testInfo, 1)
  await createParallelEvents(page, '2026-12-24')
  await gotoDay(page)
  await waitHeading(page, '12月24日')
  await expect(page.locator('.hd-turner')).toBeVisible()
  await expect(page.getByRole('button', { name: '前一天' })).toBeVisible()
  await expect(page.getByRole('button', { name: '后一天' })).toBeVisible()

  await turnDay(page, 'next')
  await waitHeading(page, '12月25日')
  await expect(page.locator('.hd-turner')).toBeVisible()
  await turnDay(page, 'prev')
  await waitHeading(page, '12月24日')

  const cols = nowCols(page)
  const before = await cols.evaluate((element) => element.scrollLeft)
  await dragHorizontal(page, nowScroll(page), 'left')
  await expect.poll(() => cols.evaluate((element) => element.scrollLeft)).toBeGreaterThan(
    before,
  )
  await waitHeading(page, '12月24日')
  // 已经到头了再往左滑，按钮模式下还是只拖画布
  await cols.evaluate((element) => {
    element.scrollLeft = element.scrollWidth
  })
  await dragHorizontal(page, nowScroll(page), 'left')
  await waitHeading(page, '12月24日')

  // 拖完松手马上点「后一天」：不用等，日期要换
  await cols.evaluate((element) => {
    element.scrollLeft = 0
  })
  const nextButton = page.getByRole('button', { name: '后一天' })
  const nextBox = await nextButton.boundingBox()
  if (!nextBox) throw new Error('找不到后一天按钮')
  await dragHorizontal(page, nowScroll(page), 'left')
  await page.mouse.click(
    nextBox.x + nextBox.width / 2,
    nextBox.y + nextBox.height / 2,
  )
  await waitHeading(page, '12月25日')

  // 再拖一次，松手马上点日期条上的另一天：也要换
  const otherCell = page.locator(
    '.hd-strip .hd-page[data-at="now"] .hd-cell[data-date="2026-12-27"]',
  )
  const otherBox = await otherCell.boundingBox()
  if (!otherBox) throw new Error('找不到日期条上的另一天')
  await dragHorizontal(page, nowScroll(page), 'left')
  await page.mouse.click(
    otherBox.x + otherBox.width / 2,
    otherBox.y + otherBox.height / 2,
  )
  await waitHeading(page, '12月27日')

  // 拖到箭头上才松手：不算点箭头，不换天
  const arrowBox = await nextButton.boundingBox()
  if (!arrowBox) throw new Error('找不到后一天按钮')
  const arrowX = arrowBox.x + arrowBox.width / 2
  const arrowY = arrowBox.y + arrowBox.height / 2
  await dragTo(
    page,
    { x: arrowX - 120, y: arrowY },
    { x: arrowX, y: arrowY },
  )
  await page.waitForTimeout(400)
  await waitMainSettled(page)
  await waitHeading(page, '12月27日')
})

test('3. 日视图换天：翻页模式没到头不换天，到头才换', async ({
  page,
}, testInfo) => {
  await prepareDayUser(page, testInfo, 2)
  await createParallelEvents(page, '2026-12-24')
  await gotoDay(page, { dayTurn: 'turn' })
  await waitHeading(page, '12月24日')
  await expect(page.locator('.hd-turner')).toHaveCount(0)

  const cols = nowCols(page)
  await dragHorizontal(page, nowScroll(page), 'left')
  await expect.poll(() => cols.evaluate((element) => element.scrollLeft)).toBeGreaterThan(
    0,
  )
  await waitHeading(page, '12月24日')

  await cols.evaluate((element) => {
    element.scrollLeft = element.scrollWidth
  })
  await expect
    .poll(() => cols.evaluate((element) => element.scrollLeft))
    .toBeGreaterThan(0)
  await dragHorizontal(page, nowScroll(page), 'left', async (pages) => {
    await expect(pages).toHaveAttribute('data-moving', 'turn')
  })
  await waitMainSettled(page)
  await waitHeading(page, '12月25日')
})

test('日视图：拍好后翻一天，翻完能点开安排', async ({ page }, testInfo) => {
  const user = accountAt(testInfo, 'categoryUsers', 66)
  await installClock(page)
  await loginWith(page, user)
  await resetCalendarData(page)
  await createEvent(page, {
    title: '翻过来的安排',
    date: '2026-12-25',
    startTime: '10:00',
    endTime: '11:00',
  })
  await patchEffects(page, { dayTurn: 'turn' })
  await page.goto('/calendar')
  await expect(viewGroup(page)).toBeVisible({ timeout: 15000 })
  await viewGroup(page)
    .getByRole('radio', { name: '日', exact: true })
    .click()
  await expect(nowScroll(page)).toBeVisible()
  await expect(title(page)).toHaveText('12月24日')
  await expect
    .poll(() =>
      page.evaluate(() =>
        Boolean(
          document.querySelector(
            'canvas.hd-paper-flip, .hd-leaf[data-idle]',
          ),
        ),
      ),
    )
    .toBe(true)
  await nowCols(page).evaluate((element) => {
    element.scrollLeft = element.scrollWidth
  })
  await dragHorizontal(page, nowScroll(page), 'left', async (pages) => {
    await expect(pages).toHaveAttribute('data-moving', 'turn')
  })
  await waitMainSettled(page)
  await waitHeading(page, '12月25日')
  const block = page
    .locator('.hd-page[data-at="now"] .hd-col > .hd-block')
    .filter({ hasText: '翻过来的安排' })
    .first()
  await block.locator('.hd-block__main').click()
  const sheet = dialog(page, '改日程')
  await waitSheetIn(sheet)
  await expect(sheet.getByLabel('标题', { exact: true })).toHaveValue(
    '翻过来的安排',
  )
})

test('4. 日视图换天：平移模式；日期条点一天、左右滑换一周', async ({
  page,
}, testInfo) => {
  await prepareDayUser(page, testInfo, 3)
  await createEvent(page, {
    title: '要点',
    date: '2026-12-24',
    startTime: '10:00',
    endTime: '11:00',
  })
  await createParallelEvents(page, '2026-12-24', 3)
  await gotoDay(page, { dayTurn: 'slide' })
  await waitHeading(page, '12月24日')
  await expect(page.locator('.hd-turner')).toHaveCount(0)

  const strip = page.locator('.hd-strip')
  await page
    .locator('.hd-strip .hd-page[data-at="now"] .hd-cell[data-date="2026-12-26"]')
    .click()
  await waitHeading(page, '12月26日')
  await expect(
    page.locator('.hd-strip .hd-page[data-at="now"] .hd-cell[data-date="2026-12-26"]'),
  ).toHaveAttribute('data-selected', '')
  await expect(
    page.locator(
      '.hd-strip .hd-page[data-at="now"] .hd-cell[data-date="2026-12-26"] .hd-cell__circle',
    ),
  ).toHaveAttribute('data-viewing', '')

  await dragHorizontal(page, strip, 'left', async () => {
    await expect(strip).toHaveAttribute('data-moving', 'slide')
  })
  await expect
    .poll(() => strip.getAttribute('data-moving'))
    .toBeNull()
  await waitHeading(page, '1月2日')
  await expect(
    page.locator('.hd-topbar__titles .hd-text-sub'),
  ).toContainText('2027年')
  await expect(
    page.locator('.hd-topbar__titles .hd-text-sub'),
  ).toContainText('元旦放假 第 2 天')

  await dragHorizontal(page, strip, 'right')
  await expect
    .poll(() => strip.getAttribute('data-moving'))
    .toBeNull()
  await waitHeading(page, '12月26日')

  await page
    .locator('.hd-strip .hd-page[data-at="now"] .hd-cell[data-date="2026-12-24"]')
    .click()
  await waitMainSettled(page)
  await waitHeading(page, '12月24日')
  const cols = nowCols(page)
  await cols.evaluate((element) => {
    element.scrollLeft = element.scrollWidth
  })
  await dragHorizontal(page, nowScroll(page), 'left', async (pages) => {
    await expect(pages).toHaveAttribute('data-moving', 'slide')
  })
  await waitMainSettled(page)
  await waitHeading(page, '12月25日')
})

test('5. 点空白冒框再点打开，开始时间是那半个钟头，23:30 到第二天 00:30', async ({
  page,
}, testInfo) => {
  await prepareDayUser(page, testInfo, 4)
  await gotoDay(page)
  await expect(
    emptyHint(page),
  ).toBeVisible({ timeout: 10000 })

  // 点在 14:45 = 半个钟头取整到 14:30
  await clickBlankAt(page, 14 * 60 + 45)
  const slot = page.locator('.hd-page[data-at="now"] .hd-slot')
  await expect(slot).toBeVisible()
  await expect(slot).toHaveText('14:30')
  await expect(slot).toHaveAttribute('aria-label', '添加 14:30 的日程')
  await slot.click()
  const sheet = dialog(page, '添加日程')
  await waitSheetIn(sheet)
  await expect(
    sheet.getByRole('button', { name: /^开始：/ }),
  ).toHaveAccessibleName('开始：14:30')
  await expect(
    sheet.getByRole('button', { name: /^结束：/ }),
  ).toHaveAccessibleName('结束：15:30')
  await fillEventTitle(sheet, '下午的事')
  const saved = page.waitForRequest(
    (request) =>
      request.url().endsWith('/api/events') &&
      request.method() === 'POST',
  )
  await sheet.getByRole('button', { name: '保存', exact: true }).click()
  const body = (await saved).postDataJSON() as {
    date?: string
    startTime?: string
    endTime?: string
  }
  expect(body.date).toBe('2026-12-24')
  expect(body.startTime).toBe('14:30')
  expect(body.endTime).toBe('15:30')
  await expect(sheet).toHaveCount(0, { timeout: 10000 })
  const afternoon = blockByTitle(page, '下午的事')
  await expect(afternoon).toContainText('14:30–15:30 · 1 小时')
  await expect(afternoon).toHaveAttribute('data-from', '870')
  await expect(afternoon).toHaveAttribute('data-to', '930')

  // 23:50 取整到 23:30，长 1 小时到第二天 00:30
  await clickBlankAt(page, 23 * 60 + 50)
  await expect(slot).toHaveText('23:30')
  await expect(slot).toHaveAttribute('aria-label', '添加 23:30 的日程')
  await slot.click()
  const lateSheet = dialog(page, '添加日程')
  await waitSheetIn(lateSheet)
  await expect(
    lateSheet.getByRole('button', { name: /^开始：/ }),
  ).toHaveAccessibleName('开始：23:30')
  await expect(
    lateSheet.getByRole('button', { name: /^结束：/ }),
  ).toHaveAccessibleName('结束：00:30')
  await expect(lateSheet.getByRole('status')).toHaveText(
    '第二天 00:30 结束',
  )
  await lateSheet.getByRole('button', { name: '取消', exact: true }).click()
  await expect(lateSheet).toHaveCount(0)
})

test('6. 点空白添加后改到别的日子，存好日视图换到那一天', async ({
  page,
}, testInfo) => {
  await prepareDayUser(page, testInfo, 5)
  await gotoDay(page)
  await waitHeading(page, '12月24日')
  await expect(
    emptyHint(page),
  ).toBeVisible({ timeout: 10000 })
  await clickBlankAt(page, 14 * 60 + 45)
  await page.locator('.hd-page[data-at="now"] .hd-slot').click()
  const sheet = dialog(page, '添加日程')
  await waitSheetIn(sheet)
  await fillEventTitle(sheet, '换到那天')
  await setDateField(page, sheet, '日期', '2026-12-26')
  await sheet.getByRole('button', { name: '保存', exact: true }).click()
  await expect(sheet).toHaveCount(0, { timeout: 10000 })
  await waitHeading(page, '12月26日')
  await expect(blockByTitle(page, '换到那天')).toBeVisible({ timeout: 10000 })
  await expect(
    page.locator('.hd-strip .hd-page[data-at="now"] .hd-cell[data-date="2026-12-26"]'),
  ).toHaveAttribute('data-selected', '')
})

test('7. 跨半夜在第二天勾，请求发给开始那天；点开改也是开始那天', async ({
  page,
}, testInfo) => {
  await prepareDayUser(page, testInfo, 6, new Date('2026-12-25T08:00:00+08:00'))
  const id = await createEvent(page, {
    title: '跨夜',
    date: '2026-12-24',
    startTime: '22:00',
    endTime: '00:30',
    repeat: { type: 'weekly' },
  })
  await gotoDay(page)
  await waitHeading(page, '12月25日')
  const tail = blockByTitle(page, '跨夜')
  await expect(tail).toContainText('昨天 22:00 到 00:30')
  const requestPromise = page.waitForRequest(
    (request) =>
      request.url().includes('/completion') &&
      request.method() === 'PUT' &&
      request.url().includes(id),
  )
  const responsePromise = page.waitForResponse(
    (response) =>
      response.url().includes('/completion') &&
      response.request().method() === 'PUT',
  )
  await page.getByRole('checkbox', { name: '完成：跨夜' }).click()
  const request = await requestPromise
  await responsePromise
  expect(request.postDataJSON()).toMatchObject({
    occurrenceDate: '2026-12-24',
    completed: true,
  })
  await expect(tail).toHaveAttribute('data-done', '')

  await tail.locator('.hd-block__main').click()
  const sheet = dialog(page, '改日程')
  await waitSheetIn(sheet)
  await expect(
    sheet.getByRole('button', { name: /^日期：/ }),
  ).toHaveAccessibleName(/12月24日/)
  await sheet.getByRole('button', { name: '取消', exact: true }).click()
  await expect(sheet).toHaveCount(0)
})

test('8. 现在的线每分钟更新，过零点换到新的一天', async ({
  page,
}, testInfo) => {
  await prepareDayUser(page, testInfo, 7, new Date('2026-12-24T23:58:30+08:00'))
  await gotoDay(page)
  await waitHeading(page, '12月24日')
  await expect(
    page.locator('.hd-page[data-at="now"] .hd-now b'),
  ).toHaveAttribute(
    'aria-label',
    '现在 23:58',
  )
  await expect(page.locator('.hd-page[data-at] .hd-now__line')).toHaveCount(3)
  await page.clock.fastForward(60_000)
  await expect(
    page.locator('.hd-page[data-at="now"] .hd-now b'),
  ).toHaveAttribute(
    'aria-label',
    '现在 23:59',
  )
  await page.clock.fastForward(120_000)
  await expect(
    page.locator('.hd-page[data-at="now"] .hd-now b'),
  ).toHaveAttribute(
    'aria-label',
    '现在 00:01',
    { timeout: 5000 },
  )
  await waitHeading(page, '12月25日')
  await expect(page.locator('.hd-page[data-at] .hd-now__line')).toHaveCount(3)
  await expect(
    page.locator('.hd-strip .hd-page[data-at="now"] .hd-cell[data-date="2026-12-25"]'),
  ).toHaveAttribute('aria-current', 'date')
})

test('9. 一条都看不见时下面还有几个，点了滚过去', async ({
  page,
}, testInfo) => {
  await prepareDayUser(page, testInfo, 8, new Date('2026-12-24T09:00:00+08:00'))
  for (const [titleText, start, end] of [
    ['晚上1', '18:00', '19:00'],
    ['晚上2', '20:00', '21:00'],
    ['晚上3', '22:00', '23:00'],
  ] as const) {
    await createEvent(page, {
      title: titleText,
      date: '2026-12-24',
      startTime: start,
      endTime: end,
    })
  }
  await gotoDay(page)
  await waitHeading(page, '12月24日')
  const beyond = page.locator('.hd-beyond')
  await expect(beyond).toBeVisible({ timeout: 10000 })
  await expect(beyond).toContainText('下面还有 3 个')
  const scroll = nowScroll(page)
  const before = await scroll.evaluate((element) => element.scrollTop)
  await beyond.click()
  await expect
    .poll(() => scroll.evaluate((element) => element.scrollTop))
    .toBeGreaterThan(before)
  await expect(page.locator('.hd-beyond')).toHaveCount(0)
})

test('10. 放大一档后重新打开还在，勾一条只重画现在那一页', async ({
  page,
}, testInfo) => {
  await prepareDayUser(page, testInfo, 9, new Date('2026-12-24T09:00:00+08:00'))
  const id = await createEvent(page, {
    title: '要勾',
    date: '2026-12-24',
    startTime: '10:00',
    endTime: '11:00',
  })
  await gotoDay(page)
  await waitHeading(page, '12月24日')
  await expect(blockByTitle(page, '要勾')).toBeVisible()

  await nowScroll(page).evaluate((element) => {
    element.dispatchEvent(
      new WheelEvent('wheel', {
        bubbles: true,
        cancelable: true,
        ctrlKey: true,
        deltaY: -100,
      }),
    )
  })
  await expect
    .poll(() =>
      page.evaluate(() => localStorage.getItem('xiaorizi.dayHour')),
    )
    .toBe('72')
  await expect
    .poll(() =>
      page.locator('.hd-cal.hd-time').evaluate((element) =>
        element.style.getPropertyValue('--hd-hour'),
      ),
    )
    .toBe('72px')

  // 切到月再切回日，重新接一遍还是这一档
  await viewGroup(page)
    .getByRole('radio', { name: '月', exact: true })
    .click()
  await expect(
    page.getByRole('heading', { name: '12月', level: 1 }),
  ).toBeVisible()
  await viewGroup(page)
    .getByRole('radio', { name: '日', exact: true })
    .click()
  await expect(page.locator('.hd-cal.hd-time')).toBeVisible()
  await expect
    .poll(() =>
      page.locator('.hd-cal.hd-time').evaluate((element) =>
        element.style.getPropertyValue('--hd-hour'),
      ),
    )
    .toBe('72px')

  // 勾一条：只改现在那一页，前一天、后一天不重新渲染
  await page.evaluate(() => {
    const pages = [
      ...document.querySelectorAll<HTMLElement>(
        '.hd-cal.hd-time > .hd-pages:not(.hd-strip) > .hd-page',
      ),
    ]
    const counts: Record<string, number> = {}
    for (const pageElement of pages) counts[pageElement.dataset.at ?? ''] = 0
    const target = window as unknown as {
      __dayMutations?: Record<string, number>
      __dayObserver?: MutationObserver
    }
    target.__dayMutations = counts
    target.__dayObserver?.disconnect()
    const observer = new MutationObserver((records) => {
      for (const record of records) {
        const closest = (
          record.target instanceof Element ? record.target : record.target.parentElement
        )?.closest<HTMLElement>('.hd-page')
        const at = closest?.closest('.hd-pages:not(.hd-strip)')?.parentElement
          ? closest.dataset.at
          : undefined
        if (at && target.__dayMutations) {
          target.__dayMutations[at] = (target.__dayMutations[at] ?? 0) + 1
        }
      }
    })
    for (const pageElement of pages) {
      observer.observe(pageElement, {
        subtree: true,
        childList: true,
        attributes: true,
        characterData: true,
      })
    }
    target.__dayObserver = observer
  })
  const responsePromise = page.waitForResponse(
    (response) =>
      response.url().includes('/completion') &&
      response.request().method() === 'PUT' &&
      response.url().includes(id),
  )
  await page.getByRole('checkbox', { name: '完成：要勾' }).click()
  await responsePromise
  await expect(blockByTitle(page, '要勾')).toHaveAttribute('data-done', '')
  const counts = await page.evaluate(
    () =>
      (
        window as unknown as {
          __dayMutations?: Record<string, number>
        }
      ).__dayMutations ?? {},
  )
  expect(counts.prev).toBe(0)
  expect(counts.next).toBe(0)
  expect(counts.now ?? 0).toBeGreaterThan(0)
})

test('11. 没取到、断网、空的一天各自写什么', async ({
  page,
}, testInfo) => {
  await prepareDayUser(page, testInfo, 10, new Date('2026-12-24T09:00:00+08:00'))
  await createEvent(page, {
    title: '有空',
    date: '2026-12-24',
    startTime: '10:00',
    endTime: '11:00',
  })
  let fail = true
  await page.route('**/api/events**', async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    if (
      fail &&
      request.method() === 'GET' &&
      url.pathname === '/api/events'
    ) {
      await route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: '{"error":{"code":"INTERNAL","message":"坏了"}}',
      })
      return
    }
    await route.continue()
  })
  await gotoDay(page)
  await waitHeading(page, '12月24日')
  await expect(page.getByText('安排没加载出来')).toBeVisible({
    timeout: 15000,
  })
  await expect(
    page.getByRole('button', { name: '重试', exact: true }),
  ).toBeVisible()
  await expect(nowPage(page).getByText('这一天还没有安排')).toHaveCount(0)
  await expect(emptyHint(page)).toHaveCount(0)

  fail = false
  await page.getByRole('button', { name: '重试', exact: true }).click()
  await expect(blockByTitle(page, '有空')).toBeVisible({ timeout: 10000 })
  await page.unroute('**/api/events**')

  // 空的一天：那一句提示
  const strip = page.locator('.hd-strip')
  await dragHorizontal(page, strip, 'right')
  await expect
    .poll(() => strip.getAttribute('data-moving'))
    .toBeNull()
  await waitHeading(page, '12月17日')
  await page
    .locator('.hd-strip .hd-page[data-at="now"] .hd-cell[data-date="2026-12-20"]')
    .click()
  await waitMainSettled(page)
  await waitHeading(page, '12月20日')
  await expect(
    emptyHint(page),
  ).toBeVisible({ timeout: 10000 })

  // 断网：空的一天只写前半句，点空白没反应，加号点了也没用
  await page.context().setOffline(true)
  await expect(page.locator('.hd-offline')).toBeVisible()
  await expect(
    nowPage(page).getByText('这一天还没有安排', { exact: true }),
  ).toBeVisible()
  await expect(emptyHint(page)).toHaveCount(0)
  await clickBlankAt(page, 10 * 60)
  await expect(page.locator('.hd-slot')).toHaveCount(0)
  await expect(topAddButton(page)).toBeDisabled()
  await page.context().setOffline(false)
  await expect(
    emptyHint(page),
  ).toBeVisible()

  // 有安排的那天断网：能看不能改
  await dragHorizontal(page, strip, 'left')
  await expect
    .poll(() => strip.getAttribute('data-moving'))
    .toBeNull()
  await page
    .locator('.hd-strip .hd-page[data-at="now"] .hd-cell[data-date="2026-12-24"]')
    .click()
  await waitMainSettled(page)
  await waitHeading(page, '12月24日')
  const block = blockByTitle(page, '有空')
  await expect(block).toBeVisible({ timeout: 10000 })
  await page.context().setOffline(true)
  await expect(page.locator('.hd-offline')).toBeVisible()
  await expect(
    page.getByRole('checkbox', { name: '完成：有空' }),
  ).toBeDisabled()
  await block.locator('.hd-block__main').click()
  await expect(dialog(page, '改日程')).toHaveCount(0)
  await clickBlankAt(page, 12 * 60)
  await expect(page.locator('.hd-slot')).toHaveCount(0)
  await page.context().setOffline(false)
  await expect(
    page.getByRole('checkbox', { name: '完成：有空' }),
  ).toBeEnabled()
})

test('12. 320 宽、125% 字号、浅色和夜间没有页面横向滚动', async ({
  page,
}, testInfo) => {
  await prepareDayUser(page, testInfo, 11, new Date('2026-12-24T09:00:00+08:00'))
  await createEvent(page, {
    title:
      '把上周借的三本书还给图书馆，顺便问问能不能续借，再把周末要用的东西都买齐',
    date: '2026-12-24',
    startTime: '10:00',
    endTime: '11:00',
  })
  await createParallelEvents(page, '2026-12-24', 2)
  await page.setViewportSize({ width: 320, height: 720 })
  await gotoDay(page)
  await waitHeading(page, '12月24日')
  const checkNoOverflow = async (): Promise<void> => {
    await page.evaluate(() => {
      document.documentElement.style.fontSize = '125%'
    })
    await expect(blockByTitle(page, '把上周借的三本书')).toBeVisible()
    const metrics = await page.evaluate(() => ({
      doc: document.documentElement.scrollWidth,
      client: document.documentElement.clientWidth,
      body: document.body.scrollWidth,
    }))
    expect(metrics.doc).toBeLessThanOrEqual(metrics.client)
    expect(metrics.body).toBeLessThanOrEqual(metrics.client)
  }
  await checkNoOverflow()

  await setThemeBase(page, 'dark')
  await expect(page.locator('html')).toHaveAttribute('data-paper', 'dark')
  await viewGroup(page)
    .getByRole('radio', { name: '日', exact: true })
    .click()
  await expect(page.locator('.hd-cal.hd-time')).toBeVisible()
  await checkNoOverflow()
})

test('13. 外观：翻页效果改名，日视图换天三档，存服务器', async ({
  page,
}, testInfo) => {
  await prepareDayUser(page, testInfo, 12)
  await page.goto('/settings/calendar-look')
  await expect(
    page.getByRole('heading', { name: '日历样子', level: 1 }),
  ).toBeVisible()
  await expect(page.getByText('换月效果')).toHaveCount(0)
  const turnGroup = page.getByRole('radiogroup', { name: '翻页效果' })
  await expect(turnGroup).toBeVisible()
  await expect(page.getByRole('button', { name: '预览翻页效果' })).toBeVisible()
  const rowTexts = await page
    .locator('.hd-row--pick, .hd-row--setting')
    .evaluateAll((elements) =>
      elements.map((element) => element.textContent?.trim() ?? ''),
    )
  const turnIndex = rowTexts.findIndex((text) => text.includes('翻页效果'))
  const dayTurnIndex = rowTexts.findIndex((text) => text.includes('日视图换天'))
  const listIndex = rowTexts.findIndex((text) => text.includes('列表样子'))
  expect(dayTurnIndex).toBeGreaterThan(turnIndex)
  expect(listIndex).toBeGreaterThan(dayTurnIndex)

  const dayGroup = page.getByRole('radiogroup', { name: '日视图换天' })
  await expect(
    dayGroup.getByRole('radio', { name: '按钮' }),
  ).toBeChecked()
  await expect(
    page.getByText('点右下角的箭头，左右滑只动画布'),
  ).toBeVisible()
  for (const [label, value] of [
    ['翻页', 'turn'],
    ['平移', 'slide'],
    ['按钮', 'button'],
  ] as const) {
    await dayGroup.getByRole('radio', { name: label, exact: true }).click()
    await expect(
      dayGroup.getByRole('radio', { name: label, exact: true }),
    ).toBeChecked()
    if (label === '按钮') {
      await expect(
        page.getByText('点右下角的箭头，左右滑只动画布'),
      ).toBeVisible()
    } else {
      await expect(
        page.getByText('左右滑，画布到头了再滑一次就换天'),
      ).toBeVisible()
    }
    await expect
      .poll(async () => (await readServerEffects(page)).dayTurn)
      .toBe(value)
  }

  await page.getByRole('button', { name: '预览翻页效果' }).click()
  const preview = page.getByRole('dialog', { name: '翻页效果' })
  await expect(preview).toBeVisible()
  await expect(
    preview.getByRole('radiogroup', { name: '翻页效果' }),
  ).toBeVisible()
  await preview.getByRole('button', { name: '好了', exact: true }).click()
  await expect(preview).toHaveCount(0)
})

test('14. 会话：从设置回来还在原来那天，过零点回来也不出错', async ({
  page,
}, testInfo) => {
  await prepareDayUser(page, testInfo, 13, new Date('2026-12-24T23:59:30+08:00'))
  await createEvent(page, {
    title: '那天的事',
    date: '2026-12-26',
    startTime: '10:00',
    endTime: '11:00',
  })
  await gotoDay(page)
  await waitHeading(page, '12月24日')
  await page
    .locator('.hd-strip .hd-page[data-at="now"] .hd-cell[data-date="2026-12-26"]')
    .click()
  await waitMainSettled(page)
  await waitHeading(page, '12月26日')
  await expect(blockByTitle(page, '那天的事')).toBeVisible({ timeout: 10000 })

  // 离开日历去设置；期间过了零点
  await page
    .getByRole('navigation', { name: '主导航' })
    .getByRole('link', { name: '我的' })
    .click()
  await expect(page).toHaveURL(/\/me$/)
  await page.getByRole('link', { name: '外观' }).click()
  await expect(page).toHaveURL(/\/settings\/appearance$/)
  await page.clock.fastForward(60_000)
  await page.getByRole('button', { name: '返回我的' }).click()
  await expect(page).toHaveURL(/\/me$/)
  await page
    .getByRole('navigation', { name: '主导航' })
    .getByRole('link', { name: '日历' })
    .click()
  await expect(page).toHaveURL(/\/calendar$/)
  await waitHeading(page, '12月26日')
  await expect(blockByTitle(page, '那天的事')).toBeVisible({ timeout: 10000 })

  // 换到明年的日子再离开回来也回到那天
  const strip = page.locator('.hd-strip')
  await dragHorizontal(page, strip, 'left')
  await expect
    .poll(() => strip.getAttribute('data-moving'))
    .toBeNull()
  await waitHeading(page, '1月2日')
  await page
    .getByRole('navigation', { name: '主导航' })
    .getByRole('link', { name: '我的' })
    .click()
  await expect(page).toHaveURL(/\/me$/)
  await page
    .getByRole('navigation', { name: '主导航' })
    .getByRole('link', { name: '日历' })
    .click()
  await expect(page).toHaveURL(/\/calendar$/)
  await waitHeading(page, '1月2日')
})

test.describe('当地时间', () => {
  test.use({ timezoneId: 'America/Los_Angeles' })

  test('15. 当地时区不是北京时间：今天、现在按手机当地时间，过当地零点换天', async ({
    page,
  }, testInfo) => {
    await prepareDayUser(
      page,
      testInfo,
      14,
      new Date('2026-12-24T07:59:00Z'),
    )
    await gotoDay(page)
    await waitHeading(page, '12月23日')
    await expect(
      page.locator('.hd-topbar__titles .hd-text-sub'),
    ).toContainText('周三')
    await expect(
      page.locator('.hd-page[data-at="now"] .hd-now b'),
    ).toHaveAttribute(
      'aria-label',
      '现在 23:59',
    )
    await expect(
      page.locator('.hd-strip .hd-page[data-at="now"] .hd-cell[data-date="2026-12-23"]'),
    ).toHaveAttribute('aria-current', 'date')

    await page.clock.fastForward(60_000)
    await expect(
      page.locator('.hd-page[data-at="now"] .hd-now b'),
    ).toHaveAttribute(
      'aria-label',
      '现在 00:00',
      { timeout: 5000 },
    )
    await waitHeading(page, '12月24日')
    await expect(
      page.locator('.hd-strip .hd-page[data-at="now"] .hd-cell[data-date="2026-12-24"]'),
    ).toHaveAttribute('aria-current', 'date')
  })
})

test('16. 流畅：勾一条只重新渲染那一条所在的那一页，拖画布不重画页', async ({
  page,
}, testInfo) => {
  await prepareDayUser(page, testInfo, 15, new Date('2026-12-24T09:00:00+08:00'))
  await createParallelEvents(page, '2026-12-24')
  const id = await createEvent(page, {
    title: '要勾的事',
    date: '2026-12-24',
    startTime: '14:00',
    endTime: '15:00',
  })
  await gotoDay(page)
  await waitHeading(page, '12月24日')
  await expect(blockByTitle(page, '要勾的事')).toBeVisible()

  await page.evaluate(() => {
    const pages = [
      ...document.querySelectorAll<HTMLElement>(
        '.hd-cal.hd-time > .hd-pages:not(.hd-strip) > .hd-page',
      ),
    ]
    const counts: Record<string, number> = {}
    for (const pageElement of pages) counts[pageElement.dataset.at ?? ''] = 0
    const target = window as unknown as {
      __dayMutations?: Record<string, number>
      __dayObserver?: MutationObserver
    }
    target.__dayMutations = counts
    target.__dayObserver?.disconnect()
    const observer = new MutationObserver((records) => {
      for (const record of records) {
        const closest = (
          record.target instanceof Element ? record.target : record.target.parentElement
        )?.closest<HTMLElement>('.hd-page')
        const at = closest?.closest('.hd-pages:not(.hd-strip)')?.parentElement
          ? closest.dataset.at
          : undefined
        if (at && target.__dayMutations) {
          target.__dayMutations[at] = (target.__dayMutations[at] ?? 0) + 1
        }
      }
    })
    for (const pageElement of pages) {
      observer.observe(pageElement, {
        subtree: true,
        childList: true,
        attributes: true,
        characterData: true,
      })
    }
    target.__dayObserver = observer
  })
  const responsePromise = page.waitForResponse(
    (response) =>
      response.url().includes('/completion') &&
      response.request().method() === 'PUT' &&
      response.url().includes(id),
  )
  await page.getByRole('checkbox', { name: '完成：要勾的事' }).click()
  await responsePromise
  await expect(blockByTitle(page, '要勾的事')).toHaveAttribute('data-done', '')
  let counts = await page.evaluate(
    () =>
      (
        window as unknown as {
          __dayMutations?: Record<string, number>
        }
      ).__dayMutations ?? {},
  )
  expect(counts.prev).toBe(0)
  expect(counts.next).toBe(0)
  expect(counts.now ?? 0).toBeGreaterThan(0)

  // 拖画布（按钮模式）只滚动，不碰这三页的 DOM
  await page.evaluate(() => {
    const targetEl = window as unknown as {
      __dayMutations?: Record<string, number>
    }
    if (targetEl.__dayMutations) {
      for (const key of Object.keys(targetEl.__dayMutations)) {
        targetEl.__dayMutations[key] = 0
      }
    }
  })
  await dragHorizontal(page, nowScroll(page), 'left')
  await waitHeading(page, '12月24日')
  await page.waitForTimeout(50)
  counts = await page.evaluate(
    () =>
      (
        window as unknown as {
          __dayMutations?: Record<string, number>
        }
      ).__dayMutations ?? {},
  )
  expect(counts.prev).toBe(0)
  expect(counts.next).toBe(0)
  expect(counts.now).toBe(0)
})

test('17. 换到日视图按整月取正在看的那天前后各一周，换回月视图换回月范围', async ({
  page,
}, testInfo) => {
  await prepareDayUser(page, testInfo, 16, new Date('2026-12-24T09:00:00+08:00'))
  await createEvent(page, {
    title: '范围',
    date: '2026-12-24',
    startTime: '10:00',
    endTime: '11:00',
  })
  const requests: string[] = []
  page.on('request', (request) => {
    const url = new URL(request.url())
    if (url.pathname === '/api/events' && request.method() === 'GET') {
      requests.push(
        `${url.searchParams.get('from')}..${url.searchParams.get('to')}`,
      )
    }
  })
  await page.goto('/calendar')
  await expect(viewGroup(page)).toBeVisible({ timeout: 15000 })
  await expect
    .poll(() => [...requests])
    .toContain('2026-11-01..2027-01-31')
  await expect(
    page.locator('.hd-page[data-at="now"] .hd-cell[data-date="2026-12-24"] .hd-bar'),
  ).toContainText('范围')
  await page.waitForTimeout(100)
  requests.length = 0

  await viewGroup(page)
    .getByRole('radio', { name: '日', exact: true })
    .click()
  await expect(page.locator('.hd-cal.hd-time')).toBeVisible()
  await expect(blockByTitle(page, '范围')).toBeVisible()
  await expect(nowPage(page).getByText('这一天还没有安排')).toHaveCount(0)
  await expect
    .poll(() => [...requests])
    .toEqual(['2026-12-01..2026-12-31'])
  await expect(blockByTitle(page, '范围')).toBeVisible()

  requests.length = 0
  await viewGroup(page)
    .getByRole('radio', { name: '月', exact: true })
    .click()
  await expect(page.locator('.hd-cal .hd-pages')).toBeVisible()
  await expect
    .poll(() => [...requests])
    .toEqual(['2026-11-01..2027-01-31'])
  await expect(
    page.locator('.hd-page[data-at="now"] .hd-cell[data-date="2026-12-24"] .hd-bar'),
  ).toContainText('范围')
})
