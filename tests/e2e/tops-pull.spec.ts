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
import { dialog, setThemeBase, waitSheetIn } from './calendar-edit-helpers.ts'

const DEFAULT_TIME = new Date('2026-12-24T14:05:30+08:00')

async function prepareTopsUser(
  page: Page,
  testInfo: TestInfo,
  slot: number,
  time: Date = DEFAULT_TIME,
): Promise<void> {
  const user = accountAt(testInfo, 'topsPullUsers', slot)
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

function viewGroup(page: Page): Locator {
  return page.getByRole('radiogroup', { name: '看哪种' })
}

function heading(page: Page): Locator {
  return page.getByRole('heading', { level: 1 })
}

function timeRoot(page: Page): Locator {
  return page.locator('.hd-cal.hd-time')
}

function mainPages(page: Page): Locator {
  return page.locator(
    '.hd-cal.hd-time > .hd-pages:not(.hd-strip) > .hd-page[data-at]',
  )
}

function mainPagesRoot(page: Page): Locator {
  return page.locator(
    '.hd-cal.hd-time > .hd-pages:not(.hd-strip)',
  )
}

function nowPage(page: Page): Locator {
  return page.locator(
    '.hd-cal.hd-time > .hd-pages:not(.hd-strip) > .hd-page[data-at="now"]',
  )
}

function nowScroll(page: Page): Locator {
  return nowPage(page).locator('.hd-scroll')
}

function nowCols(page: Page): Locator {
  return nowPage(page).locator('.hd-cols')
}

function weekSubtitle(page: Page): Locator {
  return page.locator('.hd-topbar__titles .hd-text-sub')
}

async function gotoDay(page: Page): Promise<void> {
  await page.goto('/calendar')
  await expect(viewGroup(page)).toBeVisible({ timeout: 15000 })
  await viewGroup(page)
    .getByRole('radio', { name: '日', exact: true })
    .click()
  await expect(
    page.locator('.hd-cal.hd-time[data-kind="day"]'),
  ).toBeVisible()
  await expect(nowScroll(page)).toBeVisible()
}

async function gotoWeek(page: Page): Promise<void> {
  await page.goto('/calendar')
  await expect(viewGroup(page)).toBeVisible({ timeout: 15000 })
  await viewGroup(page)
    .getByRole('radio', { name: '周', exact: true })
    .click()
  await expect(
    page.locator('.hd-cal.hd-time[data-kind="week"]'),
  ).toBeVisible()
  await expect(nowScroll(page)).toBeVisible()
}

async function waitMainSettled(page: Page): Promise<void> {
  await expect
    .poll(() => mainPagesRoot(page).getAttribute('data-moving'), {
      timeout: 5000,
    })
    .toBeNull()
}

async function dragHorizontal(
  page: Page,
  target: Locator,
  direction: 'left' | 'right',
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
  await page.mouse.up()
}

async function createTops(
  page: Page,
  date: string,
  count: number,
  prefix = '顶',
): Promise<void> {
  for (let index = 1; index <= count; index += 1) {
    await createEvent(page, {
      title: `${prefix}${index}`,
      date,
      kind: 'deadline',
      startTime: '23:59',
    })
  }
}

async function foldProp(page: Page): Promise<string> {
  return timeRoot(page).evaluate((element) =>
    element.style.getPropertyValue('--hd-fold'),
  )
}

async function dragGrip(
  page: Page,
  options: {
    dx?: number
    dy?: number
    inspect?: () => Promise<void>
  } = {},
): Promise<void> {
  const grip = nowPage(page).locator('.hd-grip')
  const box = await grip.boundingBox()
  if (!box) throw new Error('找不到短横线')
  const startX = box.x + box.width / 2
  const startY = box.y + box.height / 2
  const dx = options.dx ?? 0
  const dy = options.dy ?? 0
  await page.mouse.move(startX, startY)
  await page.mouse.down()
  for (let step = 1; step <= 8; step += 1) {
    await page.mouse.move(
      startX + (dx * step) / 8,
      startY + (dy * step) / 8,
    )
    await page.waitForTimeout(6)
  }
  if (options.inspect) await options.inspect()
  await page.mouse.up()
}

function gripSpan(page: Page): Locator {
  return nowPage(page).locator('.hd-grip > span')
}

function nowLabel(page: Page): Locator {
  return nowPage(page).locator('.hd-now b')
}

test('1. 日视图最上面 0、1、3 条：折叠和短横线、右边写的字', async ({
  page,
}, testInfo) => {
  await prepareTopsUser(page, testInfo, 0)
  await gotoDay(page)

  // 0 条：每一页都有 .hd-fold > .hd-tops，里面空着，没有短横线
  await expect(
    mainPages(page).locator(':scope > .hd-fold > .hd-tops'),
  ).toHaveCount(3)
  await expect(timeRoot(page).locator('.hd-grip')).toHaveCount(0)
  await expect(
    nowPage(page).getByText('这一天还没有安排，点一下空白的地方就能加'),
  ).toBeVisible()

  // 1 条：只有现在这一页有短横线，右边不写字
  await createTops(page, '2026-12-24', 1)
  await gotoDay(page)
  await expect(
    mainPages(page).locator(':scope > .hd-fold > .hd-tops'),
  ).toHaveCount(3)
  await expect(timeRoot(page).locator('.hd-grip')).toHaveCount(1)
  await expect(gripSpan(page)).toHaveText('')
  await expect(nowPage(page).locator('.hd-grip')).toHaveAttribute(
    'aria-label',
    '全天的和截止的，1 条都露着',
  )
  await expect(nowPage(page).locator('.hd-grip')).toHaveAttribute(
    'aria-expanded',
    'true',
  )
  await expect.poll(() => foldProp(page)).toBe('124px')

  // 3 条：第一次刚好露三条，右边不写字
  await createTops(page, '2026-12-24', 2, '再顶')
  await gotoDay(page)
  await expect(nowPage(page).locator('.hd-top')).toHaveCount(3)
  await expect(timeRoot(page).locator('.hd-grip')).toHaveCount(1)
  await expect(gripSpan(page)).toHaveText('')
  await expect(nowPage(page).locator('.hd-grip')).toHaveAttribute(
    'aria-label',
    '全天的和截止的，3 条都露着',
  )
  await expect.poll(() => foldProp(page)).toBe('124px')
  await expect
    .poll(() =>
      nowPage(page)
        .locator('.hd-fold')
        .evaluate((element) => element.clientHeight),
    )
    .toBe(124)
  // 最下面那一条：在它正中间点一下能点开，点勾选框能勾
  const bottomItem = nowPage(page).locator('.hd-top').last()
  await expect(bottomItem).toContainText('再顶2')
  const itemBox = await bottomItem.boundingBox()
  if (!itemBox) throw new Error('找不到最下面那条')
  await page.mouse.click(
    itemBox.x + itemBox.width / 2,
    itemBox.y + itemBox.height / 2,
  )
  const sheet = dialog(page, '改日程')
  await waitSheetIn(sheet)
  await expect(sheet.getByLabel('标题', { exact: true })).toHaveValue('再顶2')
  await sheet.getByRole('button', { name: '取消', exact: true }).click()
  await expect(sheet).toHaveCount(0)
  const bottomCheck = nowPage(page).getByRole('checkbox', {
    name: '完成：再顶2',
  })
  const checkBox = await bottomCheck.boundingBox()
  if (!checkBox) throw new Error('找不到最下面那条的勾选框')
  await page.mouse.click(
    checkBox.x + checkBox.width / 2,
    checkBox.y + checkBox.height / 2,
  )
  await expect(bottomCheck).toBeChecked()
})

test('2. 日视图 8 条：拖到一半和两头、轻点收放、键盘、拖完不点到底下、放大和滚到现在照旧', async ({
  page,
}, testInfo) => {
  await prepareTopsUser(page, testInfo, 1)
  await createTops(page, '2026-12-24', 8)
  await gotoDay(page)

  await expect(nowPage(page).locator('.hd-top')).toHaveCount(8)
  await expect(gripSpan(page)).toHaveText('还有 5 条')
  await expect(nowPage(page).locator('.hd-grip')).toHaveAttribute(
    'aria-label',
    '全天的和截止的，还有 5 条',
  )
  await expect(nowPage(page).locator('.hd-grip')).toHaveAttribute(
    'aria-expanded',
    'true',
  )
  await expect.poll(() => foldProp(page)).toBe('124px')

  // 拖到一半：124 - 40 = 84
  await dragGrip(page, { dy: -40 })
  await expect.poll(() => foldProp(page)).toBe('84px')
  await expect(gripSpan(page)).toHaveText('还有 6 条')
  await expect(nowPage(page).locator('.hd-grip')).toHaveAttribute(
    'aria-label',
    '全天的和截止的，还有 6 条',
  )
  await expect
    .poll(() => page.evaluate(() => localStorage.getItem('xiaorizi.dayTops')))
    .toBe('84')
  await expect(page.locator('.hd-sheet')).toHaveCount(0)
  await expect(page.locator('.hd-slot')).toHaveCount(0)

  // 再往下拉一点到 110，露三条；避开正好卡在第三条正中间的 104，免得小数像素时多算一条
  await dragGrip(page, { dy: 26 })
  await expect.poll(() => foldProp(page)).toBe('110px')
  await expect(gripSpan(page)).toHaveText('还有 5 条')

  // 拖到头：全收
  await dragGrip(page, { dy: -400 })
  await expect.poll(() => foldProp(page)).toBe('0px')
  await expect(gripSpan(page)).toHaveText('收着 8 条')
  await expect(nowPage(page).locator('.hd-grip')).toHaveAttribute(
    'aria-expanded',
    'false',
  )
  await expect(nowPage(page).locator('.hd-grip')).toHaveAttribute(
    'aria-label',
    '全天的和截止的，收着 8 条',
  )
  await expect
    .poll(() => page.evaluate(() => localStorage.getItem('xiaorizi.dayTops')))
    .toBe('0')

  // 拖到另一头：最多半屏，存成 null（全露）
  await dragGrip(page, { dy: 700 })
  await expect.poll(() => foldProp(page)).toBe('')
  await expect(nowPage(page).locator('.hd-grip')).toHaveAttribute(
    'aria-expanded',
    'true',
  )
  await expect(nowPage(page).locator('.hd-grip')).not.toHaveAttribute(
    'aria-label',
    /收着/,
  )
  await expect
    .poll(() => page.evaluate(() => localStorage.getItem('xiaorizi.dayTops')))
    .toBe('null')

  // 轻点收放：从全露点一下全收，再点一下全露
  await nowPage(page).locator('.hd-grip').click()
  await expect.poll(() => foldProp(page)).toBe('0px')
  await expect(gripSpan(page)).toHaveText('收着 8 条')
  await expect
    .poll(() => page.evaluate(() => localStorage.getItem('xiaorizi.dayTops')))
    .toBe('0')
  await nowPage(page).locator('.hd-grip').click()
  await expect.poll(() => foldProp(page)).toBe('')
  await expect
    .poll(() => page.evaluate(() => localStorage.getItem('xiaorizi.dayTops')))
    .toBe('null')

  // 键盘上下键：从 124 开始，上 84，下回 124
  await page.evaluate(() => {
    localStorage.setItem('xiaorizi.dayTops', '124')
  })
  await gotoDay(page)
  await expect.poll(() => foldProp(page)).toBe('124px')
  const grip = nowPage(page).locator('.hd-grip')
  await grip.focus()
  await page.keyboard.press('ArrowUp')
  await expect.poll(() => foldProp(page)).toBe('84px')
  await expect(gripSpan(page)).toHaveText('还有 6 条')
  await page.keyboard.press('ArrowDown')
  await expect.poll(() => foldProp(page)).toBe('124px')
  await expect(gripSpan(page)).toHaveText('还有 5 条')
  // 拖完那一下和轻点都不会冒出来改日程或加日程的框
  await expect(page.locator('.hd-sheet')).toHaveCount(0)
  await expect(page.locator('.hd-slot')).toHaveCount(0)
})

test('3. 周视图：全露、+2 的条数、拖和点、日周分开记、重开还在', async ({
  page,
}, testInfo) => {
  await prepareTopsUser(page, testInfo, 2)
  await createTops(page, '2026-12-24', 3)
  await gotoWeek(page)

  const more = nowPage(page).locator(
    '.hd-tops[data-week] > button[data-date="2026-12-24"] .hd-cell__more',
  )
  await expect(more).toHaveText('+2')
  await expect(more).toHaveAttribute('data-n', '2')
  await expect(
    mainPages(page).locator(':scope > .hd-fold > .hd-tops'),
  ).toHaveCount(3)
  await expect(timeRoot(page).locator('.hd-grip')).toHaveCount(1)
  await expect(nowPage(page).locator('.hd-grip')).toHaveAttribute(
    'aria-label',
    '全天的和截止的，3 条都露着',
  )
  await expect.poll(() => foldProp(page)).toBe('')
  await expect(gripSpan(page)).toHaveText('')

  // 轻点全收：+2 按 2 条算
  await nowPage(page).locator('.hd-grip').click()
  await expect.poll(() => foldProp(page)).toBe('0px')
  await expect(gripSpan(page)).toHaveText('收着 3 条')
  await expect(nowPage(page).locator('.hd-grip')).toHaveAttribute(
    'aria-label',
    '全天的和截止的，收着 3 条',
  )
  await expect
    .poll(() => page.evaluate(() => localStorage.getItem('xiaorizi.weekTops')))
    .toBe('0')
  await expect
    .poll(() => page.evaluate(() => localStorage.getItem('xiaorizi.dayTops')))
    .toBeNull()

  // 重开还是收着
  await gotoWeek(page)
  await expect.poll(() => foldProp(page)).toBe('0px')
  await expect(gripSpan(page)).toHaveText('收着 3 条')

  // 再轻点全露，存成 null，重开还是全露
  await nowPage(page).locator('.hd-grip').click()
  await expect.poll(() => foldProp(page)).toBe('')
  await expect(gripSpan(page)).toHaveText('')
  await expect
    .poll(() => page.evaluate(() => localStorage.getItem('xiaorizi.weekTops')))
    .toBe('null')
  await gotoWeek(page)
  await expect.poll(() => foldProp(page)).toBe('')
  await expect(gripSpan(page)).toHaveText('')
  await expect(nowPage(page).locator('.hd-grip')).toHaveAttribute(
    'aria-expanded',
    'true',
  )

  // 拖一下也照常记
  await dragGrip(page, { dy: -20 })
  await expect.poll(() => foldProp(page)).toBe('32px')
  await expect
    .poll(() => page.evaluate(() => localStorage.getItem('xiaorizi.weekTops')))
    .toBe('32')
})

test('4. 记住拉到哪：换天换周都在，坏值当没存过，全露和没存过分开', async ({
  page,
}, testInfo) => {
  await prepareTopsUser(page, testInfo, 3)
  await createTops(page, '2026-12-24', 8)
  await gotoDay(page)

  await dragGrip(page, { dy: -40 })
  await expect.poll(() => foldProp(page)).toBe('84px')
  await expect(gripSpan(page)).toHaveText('还有 6 条')
  await expect
    .poll(() => page.evaluate(() => localStorage.getItem('xiaorizi.dayTops')))
    .toBe('84')

  // 换到周：周是第一次，全露；收起来只改周，不改日
  await viewGroup(page)
    .getByRole('radio', { name: '周', exact: true })
    .click()
  await expect(timeRoot(page)).toHaveAttribute('data-kind', 'week')
  await expect.poll(() => foldProp(page)).toBe('')
  await nowPage(page).locator('.hd-grip').click()
  await expect.poll(() => foldProp(page)).toBe('0px')
  await expect(gripSpan(page)).toHaveText('收着 8 条')
  await expect
    .poll(() => page.evaluate(() => localStorage.getItem('xiaorizi.weekTops')))
    .toBe('0')
  await expect
    .poll(() => page.evaluate(() => localStorage.getItem('xiaorizi.dayTops')))
    .toBe('84')

  // 日周来回切：各记各的
  await viewGroup(page)
    .getByRole('radio', { name: '日', exact: true })
    .click()
  await expect(timeRoot(page)).toHaveAttribute('data-kind', 'day')
  await expect.poll(() => foldProp(page)).toBe('84px')
  await expect(gripSpan(page)).toHaveText('还有 6 条')
  await viewGroup(page)
    .getByRole('radio', { name: '周', exact: true })
    .click()
  await expect(timeRoot(page)).toHaveAttribute('data-kind', 'week')
  await expect.poll(() => foldProp(page)).toBe('0px')
  await expect(gripSpan(page)).toHaveText('收着 8 条')

  // 换天：还是 84
  await viewGroup(page)
    .getByRole('radio', { name: '日', exact: true })
    .click()
  await expect(timeRoot(page)).toHaveAttribute('data-kind', 'day')
  await page.getByRole('button', { name: '后一天' }).click()
  await expect(heading(page)).toHaveText('12月25日')
  await waitMainSettled(page)
  await expect.poll(() => foldProp(page)).toBe('84px')
  await page.getByRole('button', { name: '前一天' }).click()
  await expect(heading(page)).toHaveText('12月24日')
  await waitMainSettled(page)
  await expect(gripSpan(page)).toHaveText('还有 6 条')

  // 换周：还是 0
  await viewGroup(page)
    .getByRole('radio', { name: '周', exact: true })
    .click()
  await expect(timeRoot(page)).toHaveAttribute('data-kind', 'week')
  await dragHorizontal(page, mainPagesRoot(page), 'left')
  await waitMainSettled(page)
  await expect(weekSubtitle(page)).toHaveText(
    '2026年12月28日 – 2027年1月3日',
  )
  await expect.poll(() => foldProp(page)).toBe('0px')
  await dragHorizontal(page, mainPagesRoot(page), 'right')
  await waitMainSettled(page)
  await expect(weekSubtitle(page)).toHaveText('12月21日 – 27日')
  await expect(gripSpan(page)).toHaveText('收着 8 条')

  // 重开：都还在
  await gotoDay(page)
  await expect.poll(() => foldProp(page)).toBe('84px')
  await expect(gripSpan(page)).toHaveText('还有 6 条')
  await gotoWeek(page)
  await expect.poll(() => foldProp(page)).toBe('0px')
  await expect(gripSpan(page)).toHaveText('收着 8 条')

  // 坏的存值当没存过：日回到 124，周全露
  await page.evaluate(() => {
    localStorage.setItem('xiaorizi.dayTops', '坏了')
    localStorage.setItem('xiaorizi.weekTops', '-12')
  })
  await gotoDay(page)
  await expect.poll(() => foldProp(page)).toBe('124px')
  await expect(gripSpan(page)).toHaveText('还有 5 条')
  await gotoWeek(page)
  await expect.poll(() => foldProp(page)).toBe('')
  await expect(gripSpan(page)).toHaveText('')

  // 存过的 null 是全露，不是没存过（日的没存过是 124）
  await page.evaluate(() => {
    localStorage.setItem('xiaorizi.dayTops', 'null')
  })
  await gotoDay(page)
  await expect.poll(() => foldProp(page)).toBe('')
  await expect(nowPage(page).locator('.hd-grip')).toHaveAttribute(
    'aria-expanded',
    'true',
  )
})

test('5. 存不了的时候这次打开期间照样管用', async ({
  page,
}, testInfo) => {
  await prepareTopsUser(page, testInfo, 4)
  await createTops(page, '2026-12-24', 8)
  await gotoDay(page)
  await page.evaluate(() => {
    const original = Storage.prototype.setItem
    Storage.prototype.setItem = function (key, value) {
      if (key === 'xiaorizi.dayTops' || key === 'xiaorizi.weekTops') {
        throw new DOMException('存不了', 'QuotaExceededError')
      }
      return original.call(this, key, value)
    }
  })

  await dragGrip(page, { dy: -40 })
  await expect.poll(() => foldProp(page)).toBe('84px')
  await expect(gripSpan(page)).toHaveText('还有 6 条')
  await expect
    .poll(() =>
      page.evaluate(() => localStorage.getItem('xiaorizi.dayTops')),
    )
    .toBeNull()

  // 换天回来还在
  await page.getByRole('button', { name: '后一天' }).click()
  await expect(heading(page)).toHaveText('12月25日')
  await waitMainSettled(page)
  await expect.poll(() => foldProp(page)).toBe('84px')
  await page.getByRole('button', { name: '前一天' }).click()
  await expect(heading(page)).toHaveText('12月24日')
  await waitMainSettled(page)
  await expect(gripSpan(page)).toHaveText('还有 6 条')

  // 日周来回切也还在
  await viewGroup(page)
    .getByRole('radio', { name: '周', exact: true })
    .click()
  await expect(timeRoot(page)).toHaveAttribute('data-kind', 'week')
  await nowPage(page).locator('.hd-grip').click()
  await expect.poll(() => foldProp(page)).toBe('0px')
  await expect(gripSpan(page)).toHaveText('收着 8 条')
  await viewGroup(page)
    .getByRole('radio', { name: '日', exact: true })
    .click()
  await expect(timeRoot(page)).toHaveAttribute('data-kind', 'day')
  await expect.poll(() => foldProp(page)).toBe('84px')
  await expect(gripSpan(page)).toHaveText('还有 6 条')
  await viewGroup(page)
    .getByRole('radio', { name: '周', exact: true })
    .click()
  await expect(timeRoot(page)).toHaveAttribute('data-kind', 'week')
  await expect.poll(() => foldProp(page)).toBe('0px')
  await expect(gripSpan(page)).toHaveText('收着 8 条')
})

test('6. 现在的线：别的日子灰线同一钟点没有圆点，翻回今天墨色，读屏不念现在', async ({
  page,
}, testInfo) => {
  await prepareTopsUser(page, testInfo, 5)
  await gotoDay(page)

  const hourNow = (): Promise<string[]> =>
    mainPages(page)
      .locator('.hd-cols')
      .evaluateAll((elements) =>
        elements.map((element) =>
          (element as HTMLElement).style.getPropertyValue('--hd-now'),
        ),
      )
  const lineTops = (): Promise<number[]> =>
    mainPages(page).evaluateAll((pages) =>
      pages.map((pageElement) => {
        const line = pageElement.querySelector<HTMLElement>('.hd-now__line')
        const hours = pageElement.querySelector<HTMLElement>('.hd-hours')
        if (!line || !hours) throw new Error('找不到现在的线')
        return Number.parseFloat(getComputedStyle(line).top)
      }),
    )

  // 14:05 三条线都在同一个钟点
  expect(await hourNow()).toEqual(['845', '845', '845'])
  for (const top of await lineTops()) expect(top).toBeCloseTo(760.5, 1)
  await expect(nowCols(page)).toHaveAttribute('data-now', '')
  await expect(nowPage(page).locator('.hd-now')).not.toHaveAttribute(
    'data-away',
  )
  await expect(nowLabel(page)).toHaveAttribute('aria-label', '现在 14:05')
  await expect(nowPage(page).locator('.hd-now__dot')).toHaveCount(1)
  await expect(nowPage(page).locator('.hd-now__line')).toHaveCSS(
    'opacity',
    '1',
  )
  // data-near-now 每一页都算
  for (const at of ['prev', 'now', 'next']) {
    await expect(
      page.locator(
        `.hd-cal.hd-time > .hd-pages:not(.hd-strip) .hd-page[data-at="${at}"] .hd-hour[data-near-now]`,
      ),
    ).toHaveCount(1)
  }
  for (const at of ['prev', 'next']) {
    const away = page.locator(
      `.hd-cal.hd-time > .hd-pages:not(.hd-strip) .hd-page[data-at="${at}"]`,
    )
    await expect(away.locator('.hd-cols')).toHaveAttribute(
      'data-now',
      'away',
    )
    await expect(away.locator('.hd-now')).toHaveAttribute('data-away', '')
    await expect(away.locator('.hd-now__line')).toHaveCount(1)
    await expect(away.locator('.hd-now__line')).toHaveCSS('opacity', '0.8')
    await expect(away.locator('.hd-now__dot')).toHaveCount(0)
    await expect(away.locator('.hd-now b')).toHaveText('14:05')
    expect(
      await away.locator('.hd-now b').getAttribute('aria-label'),
    ).toBeNull()
  }

  // 每分钟更新
  await page.clock.fastForward(60_000)
  expect(await hourNow()).toEqual(['846', '846', '846'])
  await expect(nowLabel(page)).toHaveAttribute('aria-label', '现在 14:06')
  for (const at of ['prev', 'next']) {
    await expect(
      page.locator(
        `.hd-cal.hd-time > .hd-pages:not(.hd-strip) .hd-page[data-at="${at}"] .hd-now b`,
      ),
    ).toHaveText('14:06')
  }

  // 换到明天：没有今天的页没有圆点，灰线；昨天那页的今天列还是墨色
  await page.getByRole('button', { name: '后一天' }).click()
  await expect(heading(page)).toHaveText('12月25日')
  await waitMainSettled(page)
  await expect(nowCols(page)).toHaveAttribute('data-now', 'away')
  await expect(nowPage(page).locator('.hd-now__dot')).toHaveCount(0)
  await expect(nowPage(page).locator('.hd-now__line')).toHaveCSS(
    'opacity',
    '0.8',
  )
  expect(await nowLabel(page).getAttribute('aria-label')).toBeNull()
  const prev = page.locator(
    '.hd-cal.hd-time > .hd-pages:not(.hd-strip) .hd-page[data-at="prev"]',
  )
  await expect(prev.locator('.hd-now__dot')).toHaveCount(1)
  await expect(prev.locator('.hd-col[data-today] .hd-now__dot')).toHaveCount(1)
  await expect(
    prev.locator('.hd-col[data-today] .hd-now__line'),
  ).toHaveCSS('opacity', '1')

  // 翻回今天：又是墨色和圆点
  await page.getByRole('button', { name: '前一天' }).click()
  await expect(heading(page)).toHaveText('12月24日')
  await waitMainSettled(page)
  await expect(nowCols(page)).toHaveAttribute('data-now', '')
  await expect(nowPage(page).locator('.hd-now__dot')).toHaveCount(1)
  await expect(nowPage(page).locator('.hd-now__line')).toHaveCSS(
    'opacity',
    '1',
  )
  await expect(nowLabel(page)).toHaveAttribute('aria-label', '现在 14:06')

  // 周视图换一周：七条灰线，同一个钟点，没有圆点
  await viewGroup(page)
    .getByRole('radio', { name: '周', exact: true })
    .click()
  await expect(timeRoot(page)).toHaveAttribute('data-kind', 'week')
  await expect(nowCols(page)).toHaveAttribute('data-now', '')
  await expect(nowPage(page).locator('.hd-now__dot')).toHaveCount(1)
  await dragHorizontal(page, mainPagesRoot(page), 'left')
  await waitMainSettled(page)
  await expect(weekSubtitle(page)).toHaveText(
    '2026年12月28日 – 2027年1月3日',
  )
  await expect(nowCols(page)).toHaveAttribute('data-now', 'away')
  await expect(nowPage(page).locator('.hd-now__line')).toHaveCount(7)
  await expect(nowPage(page).locator('.hd-now__dot')).toHaveCount(0)
  await expect(nowPage(page).locator('.hd-now')).toHaveAttribute(
    'data-away',
    '',
  )
  expect(await nowLabel(page).getAttribute('aria-label')).toBeNull()
  expect(
    await nowPage(page)
      .locator('.hd-now__line')
      .first()
      .evaluate((element) => Number.parseFloat(getComputedStyle(element).top)),
  ).toBeCloseTo(761.4, 1)

  // 翻回本周：今天那一列又是墨色和圆点
  await dragHorizontal(page, mainPagesRoot(page), 'right')
  await waitMainSettled(page)
  await expect(weekSubtitle(page)).toHaveText('12月21日 – 27日')
  await expect(nowCols(page)).toHaveAttribute('data-now', '')
  await expect(nowPage(page).locator('.hd-now__dot')).toHaveCount(1)
  await expect(
    nowPage(page).locator('.hd-col[data-today] .hd-now__line'),
  ).toHaveCSS('opacity', '1')
})

test.describe('当地时间', () => {
  test.use({ timezoneId: 'America/Los_Angeles' })

  test('7. 当地时区换了以后现在的线跟着变', async ({
    page,
  }, testInfo) => {
    await prepareTopsUser(
      page,
      testInfo,
      6,
      new Date('2026-12-24T17:00:00Z'),
    )
    await gotoDay(page)
    await expect(heading(page)).toHaveText('12月24日')
    await expect(nowLabel(page)).toHaveAttribute('aria-label', '现在 09:00')
    await expect(nowPage(page).locator('.hd-now__dot')).toHaveCount(1)
    expect(
      await timeRoot(page)
        .locator('.hd-cols')
        .evaluateAll((elements) =>
          elements.map((element) =>
            (element as HTMLElement).style.getPropertyValue('--hd-now'),
          ),
        ),
    ).toEqual(['540', '540', '540'])

    // 换成东京时间：已经是 12 月 25 日 02:00
    await page.evaluate(() => {
      const win = window as unknown as {
        __fakeTz?: string
        __originalRO?: () => Intl.ResolvedDateTimeFormatOptions
      }
      if (!win.__originalRO) {
        const original = Intl.DateTimeFormat.prototype.resolvedOptions
        win.__originalRO = original
        Intl.DateTimeFormat.prototype.resolvedOptions = function (
          this: Intl.DateTimeFormat,
        ): Intl.ResolvedDateTimeFormatOptions {
          const result = original.call(this)
          const fake = (window as unknown as { __fakeTz?: string }).__fakeTz
          return fake ? { ...result, timeZone: fake } : result
        }
      }
      win.__fakeTz = 'Asia/Tokyo'
    })
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await expect(heading(page)).toHaveText('12月25日', { timeout: 5000 })
    await expect(nowLabel(page)).toHaveAttribute('aria-label', '现在 02:00')
    await expect(nowPage(page).locator('.hd-now__dot')).toHaveCount(1)
    expect(
      await nowPage(page)
        .locator('.hd-cols')
        .evaluate((element) =>
          (element as HTMLElement).style.getPropertyValue('--hd-now'),
        ),
    ).toBe('120')
    const oldToday = page.locator(
      '.hd-cal.hd-time > .hd-pages:not(.hd-strip) .hd-page[data-at="prev"]',
    )
    await expect(oldToday.locator('.hd-cols')).toHaveAttribute(
      'data-now',
      'away',
    )
    await expect(oldToday.locator('.hd-now')).toHaveAttribute(
      'data-away',
      '',
    )
    await expect(oldToday.locator('.hd-now__dot')).toHaveCount(0)
    expect(
      await oldToday.locator('.hd-now b').getAttribute('aria-label'),
    ).toBeNull()

    // 再换回洛杉矶：回到 12 月 24 日 09:00
    await page.evaluate(() => {
      ;(window as unknown as { __fakeTz?: string }).__fakeTz =
        'America/Los_Angeles'
    })
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await expect(heading(page)).toHaveText('12月24日', { timeout: 5000 })
    await expect(nowLabel(page)).toHaveAttribute('aria-label', '现在 09:00')
    await expect(nowPage(page).locator('.hd-now__dot')).toHaveCount(1)
  })
})

test('8. 拖短横线不翻页不改日程，勾选、点开和上下还有几个照旧能用', async ({
  page,
}, testInfo) => {
  await prepareTopsUser(
    page,
    testInfo,
    7,
    new Date('2026-12-24T09:00:00+08:00'),
  )
  await createTops(page, '2026-12-24', 3)
  for (const [title, start, end] of [
    ['一早', '01:00', '02:00'],
    ['二早', '02:00', '03:00'],
    ['晚上一', '20:00', '21:00'],
    ['晚上二', '21:00', '22:00'],
    ['晚上三', '22:00', '23:00'],
    ['明天一早', '08:00', '09:00'],
    ['明天二早', '09:00', '10:00'],
  ] as const) {
    await createEvent(page, {
      title,
      date: title.startsWith('明天') ? '2026-12-25' : '2026-12-24',
      startTime: start,
      endTime: end,
    })
  }
  await gotoDay(page)
  await expect(heading(page)).toHaveText('12月24日')
  const checkbox = nowPage(page).getByRole('checkbox', {
    name: '完成：顶1',
  })
  await expect(checkbox).not.toBeChecked()

  // 拖短横线左右、上下都不翻页、不拖画布
  const canvasBefore = await nowCols(page).evaluate(
    (element) => element.scrollLeft,
  )
  await dragGrip(page, {
    dx: -180,
    dy: -30,
    inspect: async () => {
      await expect(mainPagesRoot(page)).not.toHaveAttribute(
        'data-moving',
      )
      await expect(heading(page)).toHaveText('12月24日')
    },
  })
  await expect(heading(page)).toHaveText('12月24日')
  await expect(mainPagesRoot(page)).not.toHaveAttribute(
    'data-moving',
  )
  expect(
    await nowCols(page).evaluate((element) => element.scrollLeft),
  ).toBe(canvasBefore)
  await expect(page.locator('.hd-sheet')).toHaveCount(0)
  await expect(checkbox).not.toBeChecked()

  // 从短横线拖到下面的几条上松手，不会点到底下的东西
  await dragGrip(page, { dy: 120 })
  await expect(heading(page)).toHaveText('12月24日')
  await expect(page.locator('.hd-sheet')).toHaveCount(0)
  await expect(checkbox).not.toBeChecked()
  await expect(page.locator('.hd-slot')).toHaveCount(0)

  // 拖完以后：下面还有 N 个照旧，点一下滚过去，上面还有 N 个照旧
  const beyond = page.locator('.hd-beyond')
  await expect(beyond).toContainText('下面还有 3 个')
  // 放大一档，数还是对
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
    .poll(() => page.evaluate(() => localStorage.getItem('xiaorizi.dayHour')))
    .toBe('72')
  await expect(beyond).toContainText('下面还有 3 个')
  await beyond.click()
  await expect(beyond).toHaveCount(0)
  await expect
    .poll(() => nowScroll(page).evaluate((element) => element.scrollTop))
    .toBeGreaterThan(0)
  // 点今天滚回现在的位置
  await page.getByRole('button', { name: '今天', exact: true }).click()
  await expect
    .poll(() =>
      nowPage(page).evaluate((pageElement) => {
        const scroll = pageElement.querySelector<HTMLElement>('.hd-scroll')
        const line = pageElement.querySelector<HTMLElement>('.hd-now__line')
        if (!scroll || !line) return false
        const a = scroll.getBoundingClientRect()
        const b = line.getBoundingClientRect()
        return b.top >= a.top && b.bottom <= a.bottom
      }),
    )
    .toBe(true)

  // 上面几条的勾选、点开照旧能用
  await checkbox.click()
  await expect(checkbox).toBeChecked()
  await expect(
    nowPage(page)
      .locator('.hd-top')
      .filter({ hasText: '顶1' })
      .locator('.hd-block'),
  ).toHaveAttribute('data-done', '')
  await nowPage(page)
    .locator('.hd-top')
    .filter({ hasText: '顶2' })
    .locator('.hd-block__main')
    .click()
  const sheet = dialog(page, '改日程')
  await waitSheetIn(sheet)
  await sheet.getByRole('button', { name: '取消', exact: true }).click()
  await expect(sheet).toHaveCount(0)

  // 上面还有 N 个：换到明天，滚到最下面，两条安排都在上面
  await page.getByRole('button', { name: '后一天' }).click()
  await expect(heading(page)).toHaveText('12月25日')
  await waitMainSettled(page)
  await nowScroll(page).evaluate((element) => {
    element.scrollTop = element.scrollHeight
  })
  await expect(page.locator('.hd-beyond')).toContainText('上面还有 2 个')

  // 周视图：拖短横线不换周，点上面的条去那一天照旧
  await viewGroup(page)
    .getByRole('radio', { name: '周', exact: true })
    .click()
  await expect(timeRoot(page)).toHaveAttribute('data-kind', 'week')
  await expect(weekSubtitle(page)).toHaveText('12月21日 – 27日')
  await dragGrip(page, {
    dx: -160,
    dy: 12,
    inspect: async () => {
      await expect(weekSubtitle(page)).toHaveText('12月21日 – 27日')
    },
  })
  await expect(weekSubtitle(page)).toHaveText('12月21日 – 27日')
  await nowPage(page)
    .locator('.hd-tops[data-week] > button[data-date="2026-12-24"]')
    .click()
  await expect(heading(page)).toHaveText('12月24日')
  await expect(
    page.locator('.hd-cal.hd-time[data-kind="day"]'),
  ).toBeVisible()
})

test('9. 320 宽、125% 字号、浅色和夜间没有横向滚动；翻书的复印件里短横线和线都在，翻完清干净', async ({
  page,
}, testInfo) => {
  await prepareTopsUser(
    page,
    testInfo,
    8,
    new Date('2026-12-24T09:00:00+08:00'),
  )
  await patchEffects(page, { dayTurn: 'turn' })
  await createTops(page, '2026-12-24', 4)
  await createEvent(page, {
    title:
      '把上周借的三本书还给图书馆，顺便问问能不能续借，再把周末要用的东西都买齐',
    date: '2026-12-24',
    startTime: '10:00',
    endTime: '11:00',
  })
  await page.setViewportSize({ width: 320, height: 720 })

  const checkNoOverflow = async (): Promise<void> => {
    await page.evaluate(() => {
      document.documentElement.style.fontSize = '125%'
    })
    const metrics = await page.evaluate(() => ({
      doc: document.documentElement.scrollWidth,
      client: document.documentElement.clientWidth,
      body: document.body.scrollWidth,
    }))
    expect(metrics.doc).toBeLessThanOrEqual(metrics.client)
    expect(metrics.body).toBeLessThanOrEqual(metrics.client)
  }

  await gotoDay(page)
  await checkNoOverflow()
  await gotoWeek(page)
  await expect(timeRoot(page)).toHaveAttribute('data-kind', 'week')
  await checkNoOverflow()

  await setThemeBase(page, 'dark')
  await expect(page.locator('html')).toHaveAttribute('data-paper', 'dark')
  await viewGroup(page)
    .getByRole('radio', { name: '日', exact: true })
    .click()
  await expect(timeRoot(page)).toHaveAttribute('data-kind', 'day')
  await checkNoOverflow()
  await viewGroup(page)
    .getByRole('radio', { name: '周', exact: true })
    .click()
  await expect(timeRoot(page)).toHaveAttribute('data-kind', 'week')
  await checkNoOverflow()

  // 翻书的复印件里短横线和现在的线都在，翻完清干净
  await gotoDay(page)
  await expect(timeRoot(page).locator('.hd-grip')).toBeVisible()
  await nowCols(page).evaluate((element) => {
    element.scrollLeft = element.scrollWidth
  })
  await page.evaluate(() => {
    const win = window as unknown as {
      __leafAnims?: Animation[]
      __previousAnimate?: typeof Element.prototype.animate
    }
    const original = win.__previousAnimate ?? Element.prototype.animate
    win.__previousAnimate = original
    win.__leafAnims = []
    Element.prototype.animate = function (
      this: Element,
      ...args: Parameters<Element['animate']>
    ) {
      const animation = original.apply(this, args)
      if (
        this.closest('.hd-leaf') ||
        (this.matches('.hd-page[data-at]') && this.closest('.hd-pages'))
      ) {
        animation.pause()
        win.__leafAnims?.push(animation)
      }
      return animation
    } as typeof Element.prototype.animate
  })
  const scrollBox = await nowScroll(page).boundingBox()
  if (!scrollBox) throw new Error('找不到能滚的钟点')
  const y = scrollBox.y + scrollBox.height / 2
  const startX = scrollBox.x + scrollBox.width * 0.82
  const endX = scrollBox.x + scrollBox.width * 0.18
  await page.mouse.move(startX, y)
  await page.mouse.down()
  for (let step = 1; step <= 8; step += 1) {
    await page.mouse.move(startX + ((endX - startX) * step) / 8, y)
    await page.waitForTimeout(6)
  }
  await page.mouse.up()
  const leaf = page.locator('.hd-leaf:not([data-idle])')
  await expect
    .poll(() => leaf.count(), { timeout: 5000 })
    .toBeGreaterThan(0)
  await expect(leaf.locator('.hd-grip').first()).toBeAttached()
  await expect(leaf.locator('.hd-grip > i').first()).toBeAttached()
  await expect(leaf.locator('.hd-now__line').first()).toBeAttached()
  expect(await leaf.locator('.hd-grip').count()).toBeGreaterThan(0)
  expect(await leaf.locator('.hd-now__line').count()).toBeGreaterThan(0)

  await page.evaluate(() => {
    const win = window as unknown as {
      __leafAnims?: Animation[]
      __previousAnimate?: typeof Element.prototype.animate
    }
    const lead = win.__leafAnims?.[0]
    if (!lead) throw new Error('没有翻页动画')
    try {
      lead.finish()
    } catch {
      lead.play()
    }
    if (win.__previousAnimate) {
      Element.prototype.animate = win.__previousAnimate
      win.__previousAnimate = undefined
    }
  })
  await expect(heading(page)).toHaveText('12月25日', { timeout: 5000 })
  await waitMainSettled(page)
  await expect(leaf).toHaveCount(0)
  await expect(page.locator('[data-leaf]')).toHaveCount(0)
  await expect(mainPages(page)).toHaveCount(3)
})

test('10. 125% 字号 320 宽三条截止：第一次就露三条，点最后一条正中间打开改日程', async ({
  page,
}, testInfo) => {
  await prepareTopsUser(page, testInfo, 9)
  await createTops(page, '2026-12-24', 3)
  await page.setViewportSize({ width: 320, height: 720 })
  // 在第一次打开日视图之前把字号调到 125%
  await page.goto('/calendar')
  await expect(viewGroup(page)).toBeVisible({ timeout: 15000 })
  await page.evaluate(() => {
    document.documentElement.style.fontSize = '125%'
  })
  await viewGroup(page)
    .getByRole('radio', { name: '日', exact: true })
    .click()
  await expect(
    page.locator('.hd-cal.hd-time[data-kind="day"]'),
  ).toBeVisible()
  await expect(nowScroll(page)).toBeVisible()

  // 125% 字号：三条 2.25rem 加 16px 间隙，第一次打开正好露 151px
  await expect(nowPage(page).locator('.hd-top')).toHaveCount(3)
  await expect(timeRoot(page).locator('.hd-grip')).toHaveCount(1)
  await expect(nowPage(page).locator('.hd-grip')).toHaveAttribute(
    'aria-label',
    '全天的和截止的，3 条都露着',
  )
  await expect(nowPage(page).locator('.hd-grip')).toHaveAttribute(
    'aria-expanded',
    'true',
  )
  await expect(gripSpan(page)).toHaveText('')
  await expect.poll(() => foldProp(page)).toBe('151px')
  await expect
    .poll(() =>
      nowPage(page)
        .locator('.hd-fold')
        .evaluate((element) => element.clientHeight),
    )
    .toBe(151)

  const lastTop = nowPage(page).locator('.hd-top').last()
  await expect(lastTop).toContainText('顶3')
  const lastBox = await lastTop.boundingBox()
  const foldBox = await nowPage(page).locator('.hd-fold').boundingBox()
  if (!lastBox || !foldBox) throw new Error('找不到最后一条截止或折叠区域')
  // 第三条整个在折叠区域里露着
  expect(lastBox.y + lastBox.height).toBeLessThanOrEqual(
    foldBox.y + foldBox.height + 0.5,
  )
  // 在最后一条正中间的真实坐标点一下，打开改日程
  await page.mouse.click(
    lastBox.x + lastBox.width / 2,
    lastBox.y + lastBox.height / 2,
  )
  const sheet = dialog(page, '改日程')
  await waitSheetIn(sheet)
  await expect(sheet.getByLabel('标题', { exact: true })).toHaveValue('顶3')
  await sheet.getByRole('button', { name: '取消', exact: true }).click()
  await expect(sheet).toHaveCount(0)
})

test('11. 字号从 100% 改到 125% 不刷新：还是露三条；拉过的高度不变', async ({
  page,
}, testInfo) => {
  await prepareTopsUser(page, testInfo, 10)
  await createTops(page, '2026-12-24', 3)
  await page.setViewportSize({ width: 320, height: 720 })
  await gotoDay(page)

  // 100% 时第一次打开露 124px，三条都露着
  await expect(nowPage(page).locator('.hd-top')).toHaveCount(3)
  await expect.poll(() => foldProp(page)).toBe('124px')
  await expect
    .poll(() =>
      nowPage(page)
        .locator('.hd-fold')
        .evaluate((element) => element.clientHeight),
    )
    .toBe(124)
  await expect(nowPage(page).locator('.hd-grip')).toHaveAttribute(
    'aria-label',
    '全天的和截止的，3 条都露着',
  )
  await expect(gripSpan(page)).toHaveText('')

  // 页面开着改到 125%，不刷新，按三条重算成 151px
  await page.evaluate(() => {
    document.documentElement.style.fontSize = '125%'
  })
  await expect.poll(() => foldProp(page)).toBe('151px')
  await expect
    .poll(() =>
      nowPage(page)
        .locator('.hd-fold')
        .evaluate((element) => element.clientHeight),
    )
    .toBe(151)
  await expect(nowPage(page).locator('.hd-top')).toHaveCount(3)
  await expect(nowPage(page).locator('.hd-grip')).toHaveAttribute(
    'aria-label',
    '全天的和截止的，3 条都露着',
  )
  await expect(nowPage(page).locator('.hd-grip')).toHaveAttribute(
    'aria-expanded',
    'true',
  )
  await expect(gripSpan(page)).toHaveText('')

  // 100% 时拉过的高度存成 84px；改到 125% 后存着和露着都还是 84px
  await page.evaluate(() => {
    document.documentElement.style.fontSize = '100%'
  })
  await expect.poll(() => foldProp(page)).toBe('124px')
  await dragGrip(page, { dy: -40 })
  await expect.poll(() => foldProp(page)).toBe('84px')
  await expect
    .poll(() => page.evaluate(() => localStorage.getItem('xiaorizi.dayTops')))
    .toBe('84')
  await page.evaluate(() => {
    document.documentElement.style.fontSize = '125%'
  })
  await expect.poll(() => foldProp(page)).toBe('84px')
  await expect
    .poll(() =>
      nowPage(page)
        .locator('.hd-fold')
        .evaluate((element) => element.clientHeight),
    )
    .toBe(84)
  await expect
    .poll(() => page.evaluate(() => localStorage.getItem('xiaorizi.dayTops')))
    .toBe('84')
})
