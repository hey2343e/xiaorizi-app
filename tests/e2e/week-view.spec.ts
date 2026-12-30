/// <reference lib="dom" />
import { expect, test } from '@playwright/test'
import type { Locator, Page, TestInfo } from '@playwright/test'
import { accountAt } from './accounts.ts'
import {
  categoryIds,
  completeOccurrence,
  createEvent,
  installClock,
  loginWith,
  resetCalendarData,
} from './calendar-data-helpers.ts'
import {
  dialog,
  fillEventTitle,
  setThemeBase,
  topAddButton,
  waitSheetIn,
} from './calendar-edit-helpers.ts'

const DEFAULT_TIME = new Date('2026-12-24T14:20:00+08:00')

async function prepareWeekUser(
  page: Page,
  testInfo: TestInfo,
  slot: number,
  time: Date = DEFAULT_TIME,
): Promise<void> {
  const user = accountAt(testInfo, 'weekViewUsers', slot)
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

function title(page: Page): Locator {
  return page.getByRole('heading', { level: 1 })
}

function weekRoot(page: Page): Locator {
  return page.locator('.hd-cal.hd-time[data-kind="week"]')
}

function mainPages(page: Page): Locator {
  return page.locator('.hd-cal.hd-time > .hd-pages:not(.hd-strip)')
}

function nowPage(page: Page): Locator {
  return page.locator('.hd-page[data-at="now"]')
}

function nowScroll(page: Page): Locator {
  return nowPage(page).locator('.hd-scroll')
}

function weekSubtitle(page: Page): Locator {
  return page.locator('.hd-topbar__titles .hd-text-sub')
}

function monthTitle(page: Page): Locator {
  return page.locator('.hd-topbar__titles h1 [data-when="month"]')
}

function col(page: Page, date: string): Locator {
  return nowPage(page).locator(`.hd-col[data-date="${date}"]`)
}

async function gotoDay(page: Page): Promise<void> {
  await page.goto('/calendar')
  await expect(viewGroup(page)).toBeVisible({ timeout: 15000 })
  await viewGroup(page)
    .getByRole('radio', { name: '日', exact: true })
    .click()
  await expect(page.locator('.hd-cal.hd-time[data-kind="day"]')).toBeVisible()
  await expect(nowScroll(page)).toBeVisible()
}

async function gotoWeek(page: Page): Promise<void> {
  await page.goto('/calendar')
  await expect(viewGroup(page)).toBeVisible({ timeout: 15000 })
  await viewGroup(page)
    .getByRole('radio', { name: '周', exact: true })
    .click()
  await expect(weekRoot(page)).toBeVisible()
  await expect(nowScroll(page)).toBeVisible()
}

async function waitMainSettled(page: Page): Promise<void> {
  await expect
    .poll(() => mainPages(page).getAttribute('data-moving'), {
      timeout: 5000,
    })
    .toBeNull()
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

async function clickBlankWeek(
  page: Page,
  date: string,
  minute: number,
): Promise<void> {
  await col(page, date).evaluate((element, targetMinute) => {
    const rect = element.getBoundingClientRect()
    element.dispatchEvent(
      new MouseEvent('click', {
        bubbles: true,
        cancelable: true,
        clientX: rect.left + rect.width / 2,
        clientY: rect.top + (rect.height * targetMinute) / 1440,
      }),
    )
  }, minute)
}

function blockIn(page: Page, date: string, text: string): Locator {
  return col(page, date).locator('.hd-block').filter({ hasText: text }).first()
}

function dayBlock(page: Page, text: string): Locator {
  return page
    .locator('.hd-page[data-at="now"] .hd-col > .hd-block')
    .filter({ hasText: text })
    .first()
}

test('1. 日视图色块第三行：分类 · 备注，换行变空格、太长截断、没备注只写分类', async ({
  page,
}, testInfo) => {
  await prepareWeekUser(page, testInfo, 0, new Date('2026-12-24T09:00:00+08:00'))
  const cats = await categoryIds(page)
  await createEvent(page, {
    title: '有备注',
    date: '2026-12-24',
    startTime: '10:00',
    endTime: '11:00',
    categoryId: cats['学习'],
    note: '带垫子',
  })
  await createEvent(page, {
    title: '两行备注',
    date: '2026-12-24',
    startTime: '12:00',
    endTime: '13:00',
    categoryId: cats['生活'],
    note: '第一行\n第二行',
  })
  await createEvent(page, {
    title: '长备注',
    date: '2026-12-24',
    startTime: '14:00',
    endTime: '15:00',
    categoryId: cats['学习'],
    note: '甲乙丙丁戊己庚辛壬癸'.repeat(4),
  })
  await createEvent(page, {
    title: '没备注',
    date: '2026-12-24',
    startTime: '16:00',
    endTime: '17:00',
    categoryId: cats['运动'],
    note: '',
  })
  await gotoDay(page)
  await expect(title(page)).toHaveText('12月24日')
  const detail = (text: string): Locator =>
    dayBlock(page, text).locator(
      '.hd-block__main > .hd-block__sub.hd-block__note',
    )
  await expect(detail('有备注')).toHaveText('学习 · 带垫子')
  await expect(detail('两行备注')).toHaveText('生活 · 第一行 第二行')
  await expect(detail('长备注')).toHaveText(
    `学习 · ${'甲乙丙丁戊己庚辛壬癸'.repeat(3)}…`,
  )
  await expect(detail('没备注')).toHaveText('运动')

  // 高度不够时整行藏起来，不露半行
  await page.evaluate(() =>
    localStorage.setItem('xiaorizi.dayHour', '36'),
  )
  await page.goto('/calendar')
  await expect(viewGroup(page)).toBeVisible({ timeout: 15000 })
  await viewGroup(page)
    .getByRole('radio', { name: '日', exact: true })
    .click()
  await expect(dayBlock(page, '有备注')).toBeVisible()
  const display = await detail('有备注').evaluate(
    (element) => getComputedStyle(element).display,
  )
  expect(display).toBe('none')
})

test('2. 周视图：页头、周一开头、日期条色条最多两条和 +2，点日期或 +2 去日视图再按返回回到同一周同一钟点', async ({
  page,
}, testInfo) => {
  // 临时把 2026-12-22 和 2026-12-26 都设成放假，验证一周两段放假分开画荧光笔。
  await page.route('**/shared/data/holidays-cn.json*', async (route) => {
    const response = await route.fetch()
    const text = await response.text()
    if (!text.startsWith('export default')) {
      await route.fulfill({ response, body: text })
      return
    }
    const data = JSON.parse(
      text.replace(/^export default\s*/, '').replace(/;?\s*$/, ''),
    ) as {
      '2026': {
        off: Array<{ name: string; from: string; to: string }>
        work: string[]
      }
    }
    data['2026'].off.push(
      { name: '测试假', from: '2026-12-22', to: '2026-12-22' },
      { name: '测试假', from: '2026-12-26', to: '2026-12-26' },
    )
    await route.fulfill({
      status: 200,
      contentType: 'application/javascript',
      body: `export default ${JSON.stringify(data)};`,
    })
  })
  await prepareWeekUser(page, testInfo, 1, new Date('2026-12-24T09:00:00+08:00'))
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
  await createEvent(page, {
    title: '再交一份',
    date: '2026-12-24',
    kind: 'deadline',
    startTime: '22:00',
  })
  await createEvent(page, { title: '生日', date: '2026-12-25', allDay: true })
  await createEvent(page, {
    title: '交水电费',
    date: '2026-12-25',
    kind: 'deadline',
    startTime: '20:00',
  })
  await createEvent(page, {
    title: '剪头发',
    date: '2026-12-26',
    startTime: '14:00',
    endTime: '15:00',
  })
  await gotoWeek(page)
  await expect(title(page)).toHaveText('12月')
  await expect(weekSubtitle(page)).toHaveText('12月21日 – 27日')
  await expect(
    nowPage(page).locator('.hd-weekrow .hd-cell[data-date]'),
  ).toHaveCount(7)
  expect(
    await nowPage(page)
      .locator('.hd-weekrow .hd-cell[data-date]')
      .evaluateAll((elements) =>
        elements.map((element) => element.getAttribute('data-date')),
      ),
  ).toEqual([
    '2026-12-21',
    '2026-12-22',
    '2026-12-23',
    '2026-12-24',
    '2026-12-25',
    '2026-12-26',
    '2026-12-27',
  ])
  const todayCell = nowPage(page).locator(
    '.hd-cell[data-date="2026-12-24"]',
  )
  await expect(todayCell).toHaveAttribute('aria-current', 'date')
  await expect(
    nowPage(page).locator('.hd-weekrow .hd-cell[aria-pressed]'),
  ).toHaveCount(0)

  // 一周里两段放假（22 日、26 日）分开画两段荧光笔，不连成一段
  await expect(
    nowPage(page).locator('.hd-cell[data-date="2026-12-22"]'),
  ).toHaveAttribute('data-holiday', 'wide')
  await expect(
    nowPage(page).locator('.hd-cell[data-date="2026-12-26"]'),
  ).toHaveAttribute('data-holiday', 'wide')
  const highlights = nowPage(page).locator('.hd-weekrow .hd-hl')
  await expect(highlights).toHaveCount(2)
  expect(
    await highlights.evaluateAll((elements) =>
      elements.map((element) => ({
        from: (element as HTMLElement).style.getPropertyValue('--hd-from'),
        days: (element as HTMLElement).style.getPropertyValue('--hd-days'),
      })),
    ),
  ).toEqual([
    { from: '1', days: '1' },
    { from: '5', days: '1' },
  ])
  await expect(todayCell.locator('.hd-cell__circle')).toHaveCount(1)
  await expect(todayCell.locator('.hd-cell__circle')).not.toHaveAttribute(
    'data-viewing',
    '',
  )
  await expect(
    nowPage(page).locator('.hd-cell[data-selected]'),
  ).toHaveCount(0)

  // 日期下面的色条：3 条只露 1 条和 +2，2 条都露
  const day24 = nowPage(page).locator(
    '.hd-tops[data-week] > button[data-date="2026-12-24"]',
  )
  const day25 = nowPage(page).locator(
    '.hd-tops[data-week] > button[data-date="2026-12-25"]',
  )
  await expect(day24.locator('.hd-bar')).toHaveCount(1)
  await expect(day24.locator('.hd-cell__more')).toHaveText('+2')
  const day24Label = await day24.getAttribute('aria-label')
  expect(day24Label).toContain('12月24日')
  expect(day24Label).toContain('整天，全天')
  expect(day24Label).toContain('再交一份，截止')
  expect(day24Label).toContain('交报告，截止')
  expect(day24Label).toContain('看这一天')
  await expect(day25.locator('.hd-bar')).toHaveCount(2)
  await expect(day25.locator('.hd-cell__more')).toHaveCount(0)

  // 滚到别的钟点后点日期去日视图，按返回回到同一周、同一个钟点
  await nowScroll(page).evaluate((element) => {
    element.scrollTop = 500
  })
  const before = await nowScroll(page).evaluate((element) => element.scrollTop)
  expect(before).toBe(500)
  await nowPage(page)
    .locator('.hd-cell[data-date="2026-12-26"]')
    .click()
  await expect(title(page)).toHaveText('12月26日')
  await expect(page.locator('.hd-cal.hd-time[data-kind="day"]')).toBeVisible()
  await expect(
    page.locator(
      '.hd-strip .hd-page[data-at="now"] .hd-cell[data-date="2026-12-26"]',
    ),
  ).toHaveAttribute('aria-pressed', 'true')
  await page.goBack()
  await expect(weekRoot(page)).toBeVisible()
  await expect(title(page)).toHaveText('12月')
  await expect(weekSubtitle(page)).toHaveText('12月21日 – 27日')
  await expect
    .poll(() => nowScroll(page).evaluate((element) => element.scrollTop))
    .toBeGreaterThan(495)
  expect(
    Math.abs(
      (await nowScroll(page).evaluate((element) => element.scrollTop)) - before,
    ),
  ).toBeLessThanOrEqual(2)

  // 点 +2 也去那一天，返回还是同一周：393 和 320 宽都点「+2」正中间
  for (const width of [393, 320]) {
    await page.setViewportSize({ width, height: 852 })
    const more = nowPage(page).locator(
      '.hd-tops[data-week] > button[data-date="2026-12-24"] .hd-cell__more',
    )
    await expect(more).toHaveText('+2')
    const moreBox = await more.boundingBox()
    if (!moreBox) throw new Error('找不到 +2')
    await page.mouse.click(
      moreBox.x + moreBox.width / 2,
      moreBox.y + moreBox.height / 2,
    )
    await expect(title(page)).toHaveText('12月24日')
    await expect(
      page.locator('.hd-cal.hd-time[data-kind="day"]'),
    ).toBeVisible()
    await page.goBack()
    await expect(weekRoot(page)).toBeVisible()
    await expect(weekSubtitle(page)).toHaveText('12月21日 – 27日')
  }
})

test('3. 周视图：正好两条并排、三条及以上画竖线、只挨着的不算，点竖线去日视图再返回', async ({
  page,
}, testInfo) => {
  await prepareWeekUser(page, testInfo, 2, new Date('2026-12-24T09:00:00+08:00'))
  await createEvent(page, {
    title: '并排甲',
    date: '2026-12-22',
    startTime: '09:00',
    endTime: '10:00',
  })
  await createEvent(page, {
    title: '并排乙',
    date: '2026-12-22',
    startTime: '09:30',
    endTime: '10:30',
  })
  for (const [text, start, end] of [
    ['挤甲', '10:00', '11:00'],
    ['挤乙', '10:00', '11:00'],
    ['挤丙', '10:30', '11:30'],
  ] as const) {
    await createEvent(page, {
      title: text,
      date: '2026-12-23',
      startTime: start,
      endTime: end,
    })
  }
  const doneId = await createEvent(page, {
    title: '挤丁',
    date: '2026-12-23',
    startTime: '10:00',
    endTime: '10:30',
  })
  await completeOccurrence(page, doneId, '2026-12-23')
  await createEvent(page, {
    title: '挨甲',
    date: '2026-12-26',
    startTime: '10:00',
    endTime: '11:00',
  })
  await createEvent(page, {
    title: '挨乙',
    date: '2026-12-26',
    startTime: '11:00',
    endTime: '12:00',
  })
  await gotoWeek(page)

  // 正好两条：两块并排，两列
  const two = col(page, '2026-12-22').locator('.hd-block')
  await expect(two).toHaveCount(2)
  await expect(col(page, '2026-12-22').locator('.hd-lines')).toHaveCount(0)
  expect(
    await two.evaluateAll((elements) =>
      elements.map((element) => ({
        lanes: (element as HTMLElement).style.getPropertyValue('--hd-lanes'),
        lane: (element as HTMLElement).style.getPropertyValue('--hd-lane'),
      })),
    ),
  ).toEqual([
    { lanes: '2', lane: '0' },
    { lanes: '2', lane: '1' },
  ])

  // 三条及以上挤在一起：不画色块，整组一个按钮，读屏念全每一条
  const groupCol = col(page, '2026-12-23')
  await expect(groupCol.locator('.hd-block')).toHaveCount(0)
  const lines = groupCol.locator('.hd-lines')
  await expect(lines).toHaveCount(1)
  await expect(lines.locator('i')).toHaveCount(4)
  await expect(lines.locator('i[data-done]')).toHaveCount(1)
  const label = await lines.getAttribute('aria-label')
  expect(label).toContain('12月23日，4 条挤在一起')
  for (const piece of [
    '10:00–11:00 挤甲',
    '10:00–11:00 挤乙',
    '10:30–11:30 挤丙',
    '10:00–10:30 挤丁，完成了',
  ]) {
    expect(label).toContain(piece)
  }
  await lines.click()
  await expect(title(page)).toHaveText('12月23日')
  await expect(page.locator('.hd-cal.hd-time[data-kind="day"]')).toBeVisible()
  await page.goBack()
  await expect(weekRoot(page)).toBeVisible()
  await expect(weekSubtitle(page)).toHaveText('12月21日 – 27日')

  // 只挨着的不算同一组：两块各自一列
  const touching = col(page, '2026-12-26').locator('.hd-block')
  await expect(touching).toHaveCount(2)
  await expect(col(page, '2026-12-26').locator('.hd-lines')).toHaveCount(0)
  expect(
    await touching.evaluateAll((elements) =>
      elements.map((element) =>
        (element as HTMLElement).style.getPropertyValue('--hd-lanes'),
      ),
    ),
  ).toEqual(['1', '1'])
})

test('4. 周视图：点色块打开改日程改标题，不能勾、勾了划掉，跨半夜两天打开都是开始那天', async ({
  page,
}, testInfo) => {
  await prepareWeekUser(page, testInfo, 3, new Date('2026-12-24T09:00:00+08:00'))
  await createEvent(page, {
    title: '要改',
    date: '2026-12-24',
    startTime: '10:00',
    endTime: '11:00',
  })
  const doneId = await createEvent(page, {
    title: '已完成',
    date: '2026-12-24',
    startTime: '12:00',
    endTime: '13:00',
  })
  await completeOccurrence(page, doneId, '2026-12-24')
  await createEvent(page, {
    title: '跨夜',
    date: '2026-12-24',
    startTime: '22:00',
    endTime: '00:30',
    repeat: { type: 'weekly' },
  })
  await gotoWeek(page)
  await expect(
    page.locator('.hd-cal[data-kind="week"] [role="checkbox"]'),
  ).toHaveCount(0)

  const done = blockIn(page, '2026-12-24', '已完成')
  await expect(done).toHaveAttribute('data-done', '')
  expect(
    await done.evaluate((element) => getComputedStyle(element).textDecorationLine),
  ).toContain('line-through')

  const block = blockIn(page, '2026-12-24', '要改')
  await expect(block).toBeVisible()
  await block.click()
  let sheet = dialog(page, '改日程')
  await waitSheetIn(sheet)
  await fillEventTitle(sheet, '改好了')
  const saved = page.waitForRequest(
    (request) =>
      request.url().includes('/api/events/') &&
      request.method() === 'PATCH',
  )
  await sheet.getByRole('button', { name: '保存', exact: true }).click()
  await saved
  await expect(sheet).toHaveCount(0, { timeout: 10000 })
  await expect(blockIn(page, '2026-12-24', '改好了')).toBeVisible()
  await expect(blockIn(page, '2026-12-24', '要改')).toHaveCount(0)

  // 跨半夜第二天那一段，点开的是昨天（开始那天）那一次
  const tail = blockIn(page, '2026-12-25', '跨夜')
  await expect(tail).toBeVisible()
  await expect(tail).toHaveAttribute('data-part', 'tail')
  await tail.click()
  sheet = dialog(page, '改日程')
  await waitSheetIn(sheet)
  await expect(
    sheet.getByRole('button', { name: /^日期：/ }),
  ).toHaveAccessibleName(/12月24日/)
  await sheet.getByRole('button', { name: '取消', exact: true }).click()
  await expect(sheet).toHaveCount(0)

  const head = blockIn(page, '2026-12-24', '跨夜')
  await expect(head).toHaveAttribute('data-part', 'head')
  await head.click()
  sheet = dialog(page, '改日程')
  await waitSheetIn(sheet)
  await expect(
    sheet.getByRole('button', { name: /^日期：/ }),
  ).toHaveAccessibleName(/12月24日/)
  await sheet.getByRole('button', { name: '取消', exact: true }).click()
  await expect(sheet).toHaveCount(0)
})

test('5. 周视图：左右滑换一周跟翻页效果不跟日视图换天；换到别的周选中周一，回到本周选中今天', async ({
  page,
}, testInfo) => {
  await prepareWeekUser(page, testInfo, 4, new Date('2026-12-24T09:00:00+08:00'))
  await gotoWeek(page)
  await expect(weekSubtitle(page)).toHaveText('12月21日 – 27日')
  await dragHorizontal(page, mainPages(page), 'left', async (pages) => {
    await expect(pages).toHaveAttribute('data-moving', 'turn')
  })
  await waitMainSettled(page)
  await expect(weekSubtitle(page)).toHaveText(
    '2026年12月28日 – 2027年1月3日',
  )
  expect(
    await nowPage(page)
      .locator('.hd-weekrow .hd-cell[data-date]')
      .evaluateAll((elements) =>
        elements.map((element) => element.getAttribute('data-date')),
      ),
  ).toEqual([
    '2026-12-28',
    '2026-12-29',
    '2026-12-30',
    '2026-12-31',
    '2027-01-01',
    '2027-01-02',
    '2027-01-03',
  ])
  // 别的周选中周一
  await viewGroup(page)
    .getByRole('radio', { name: '月', exact: true })
    .click()
  await expect(monthTitle(page)).toHaveText('12月')
  await expect(
    page.locator(
      '.hd-page[data-at="now"] .hd-cell[data-date="2026-12-28"]',
    ),
  ).toHaveAttribute('data-selected', '')
  await viewGroup(page)
    .getByRole('radio', { name: '周', exact: true })
    .click()
  await expect(weekRoot(page)).toBeVisible()
  await dragHorizontal(page, mainPages(page), 'right')
  await waitMainSettled(page)
  await expect(weekSubtitle(page)).toHaveText('12月21日 – 27日')
  // 回到本周选中今天
  await viewGroup(page)
    .getByRole('radio', { name: '日', exact: true })
    .click()
  await expect(title(page)).toHaveText('12月24日')

  // 平移效果：日视图换天选翻页，周视图还是跟翻页效果走平移
  await patchEffects(page, { monthTurn: 'slide', dayTurn: 'turn' })
  await page.reload()
  await expect(viewGroup(page)).toBeVisible({ timeout: 15000 })
  await viewGroup(page)
    .getByRole('radio', { name: '周', exact: true })
    .click()
  await expect(weekRoot(page)).toBeVisible()
  await dragHorizontal(page, mainPages(page), 'left', async (pages) => {
    await expect(pages).toHaveAttribute('data-moving', 'slide')
  })
  await waitMainSettled(page)
  await expect(weekSubtitle(page)).toHaveText(
    '2026年12月28日 – 2027年1月3日',
  )
})

test('周视图：拍好后翻一周，翻完能点开安排', async ({ page }, testInfo) => {
  const user = accountAt(testInfo, 'categoryUsers', 67)
  await installClock(page)
  await loginWith(page, user)
  await resetCalendarData(page)
  await createEvent(page, {
    title: '下周的安排',
    date: '2026-12-28',
    startTime: '10:00',
    endTime: '11:00',
  })
  await patchEffects(page, { monthTurn: 'turn' })
  await gotoWeek(page)
  await expect(weekSubtitle(page)).toHaveText('12月21日 – 27日')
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
  await dragHorizontal(page, mainPages(page), 'left', async (pages) => {
    await expect(pages).toHaveAttribute('data-moving', 'turn')
  })
  await waitMainSettled(page)
  await expect(weekSubtitle(page)).toHaveText(
    '2026年12月28日 – 2027年1月3日',
    { timeout: 5000 },
  )
  const block = page
    .locator('.hd-page[data-at="now"] .hd-col > .hd-block')
    .filter({ hasText: '下周的安排' })
    .first()
  await block.click()
  const sheet = dialog(page, '改日程')
  await waitSheetIn(sheet)
  await expect(sheet.getByLabel('标题', { exact: true })).toHaveValue(
    '下周的安排',
  )
})

test('6. 周视图：今天的线和别的日子的线，每分钟更新，别的周没有线', async ({
  page,
}, testInfo) => {
  await prepareWeekUser(page, testInfo, 5, new Date('2026-12-24T14:20:00+08:00'))
  await createEvent(page, {
    title: '别的日子',
    date: '2026-12-25',
    startTime: '10:00',
    endTime: '11:00',
  })
  await createEvent(page, {
    title: '今天的事',
    date: '2026-12-24',
    startTime: '10:00',
    endTime: '11:00',
  })
  await gotoWeek(page)
  await expect(
    page.locator('.hd-page[data-at="now"] .hd-now b'),
  ).toHaveAttribute(
    'aria-label',
    '现在 14:20',
  )
  await expect(page.locator('.hd-page[data-at] .hd-now__line')).toHaveCount(21)
  await expect(page.locator('.hd-page[data-at] .hd-now__dot')).toHaveCount(1)
  await expect(
    col(page, '2026-12-24').locator('.hd-now__dot'),
  ).toHaveCount(1)
  const lineStyle = (date: string): Promise<{ opacity: string; color: string }> =>
    col(page, date)
      .locator('.hd-now__line')
      .evaluate((element) => {
        const style = getComputedStyle(element)
        return { opacity: style.opacity, color: style.color }
      })
  const todayLine = await lineStyle('2026-12-24')
  const otherLine = await lineStyle('2026-12-25')
  expect(todayLine.opacity).toBe('1')
  expect(otherLine.opacity).toBe('0.5')
  expect(todayLine.color).not.toBe(otherLine.color)
  // 别的日子经过色块还是淡灰色实线
  const otherOverBlock = await blockIn(page, '2026-12-25', '别的日子').evaluate(
    (element) => {
      const style = getComputedStyle(element, '::after')
      return { opacity: style.opacity, mask: style.maskImage }
    },
  )
  expect(otherOverBlock.opacity).toBe('0.5')
  expect(otherOverBlock.mask).not.toContain('repeating-linear-gradient')

  await page.clock.fastForward(60_000)
  await expect(
    page.locator('.hd-page[data-at="now"] .hd-now b'),
  ).toHaveAttribute(
    'aria-label',
    '现在 14:21',
  )

  // 别的周也有现在的线，灰色的，没有圆点，读屏不念「现在」
  await dragHorizontal(page, mainPages(page), 'left')
  await waitMainSettled(page)
  await expect(weekSubtitle(page)).toHaveText(
    '2026年12月28日 – 2027年1月3日',
  )
  await expect(nowPage(page).locator('.hd-now')).toHaveAttribute(
    'data-away',
    '',
  )
  await expect(nowPage(page).locator('.hd-cols')).toHaveAttribute(
    'data-now',
    'away',
  )
  await expect(nowPage(page).locator('.hd-now__line')).toHaveCount(7)
  await expect(
    col(page, '2026-12-28').locator('.hd-now__line'),
  ).toHaveCSS('opacity', '0.8')
  await expect(nowPage(page).locator('.hd-now__dot')).toHaveCount(0)
  await expect(nowPage(page).locator('.hd-now b')).not.toHaveAttribute(
    'aria-label',
    /现在/,
  )
})

test.describe('当地时间', () => {
  test.use({ timezoneId: 'America/Los_Angeles' })

  test('7. 当地时间：周视图的今天、现在、这一周按手机当地时间，过当地零点换天', async ({
    page,
  }, testInfo) => {
    await prepareWeekUser(
      page,
      testInfo,
      6,
      new Date('2026-12-24T07:59:00Z'),
    )
    await gotoWeek(page)
    await expect(title(page)).toHaveText('12月')
    await expect(weekSubtitle(page)).toHaveText('12月21日 – 27日')
    const todayCell = nowPage(page).locator(
      '.hd-cell[data-date="2026-12-23"]',
    )
    await expect(todayCell).toHaveAttribute('aria-current', 'date')
    await expect(todayCell.locator('.hd-cell__circle')).toHaveCount(1)
    await expect(
      page.locator('.hd-page[data-at="now"] .hd-now b'),
    ).toHaveAttribute(
      'aria-label',
      '现在 23:59',
    )
    await page.clock.fastForward(60_000)
    await expect(
      page.locator('.hd-page[data-at="now"] .hd-now b'),
    ).toHaveAttribute(
      'aria-label',
      '现在 00:00',
      { timeout: 5000 },
    )
    await expect(
      nowPage(page).locator('.hd-cell[data-date="2026-12-24"]'),
    ).toHaveAttribute('aria-current', 'date')
    await expect(
      nowPage(page).locator('.hd-cell[data-date="2026-12-23"]').locator('.hd-cell__circle'),
    ).toHaveCount(0)
    await expect(weekSubtitle(page)).toHaveText('12月21日 – 27日')
  })

  test('8. 夏令时春季那天：周视图画布仍是 0:00 到 24:00', async ({
    page,
  }, testInfo) => {
    await prepareWeekUser(
      page,
      testInfo,
      7,
      new Date('2026-03-08T19:00:00Z'),
    )
    await createEvent(page, {
      title: '春季安排',
      date: '2026-03-08',
      startTime: '10:00',
      endTime: '11:00',
    })
    await gotoWeek(page)
    await expect(title(page)).toHaveText('3月')
    await expect(weekSubtitle(page)).toHaveText('3月2日 – 8日')
    await expect(
      nowPage(page).locator('.hd-cell[data-date="2026-03-08"]'),
    ).toHaveAttribute('aria-current', 'date')
    const hours = nowPage(page).locator('.hd-hour')
    await expect(hours).toHaveCount(25)
    await expect(hours.first()).toHaveText('0:00')
    await expect(hours.last()).toHaveText('24:00')
    const spring = blockIn(page, '2026-03-08', '春季安排')
    await expect(spring).toHaveAttribute('data-from', '600')
    await expect(spring).toHaveAttribute('data-to', '660')
  })

  test('9. 夏令时秋季那天：周视图画布仍是 0:00 到 24:00', async ({
    page,
  }, testInfo) => {
    await prepareWeekUser(
      page,
      testInfo,
      8,
      new Date('2026-11-01T20:00:00Z'),
    )
    await createEvent(page, {
      title: '秋季安排',
      date: '2026-11-01',
      startTime: '10:00',
      endTime: '11:00',
    })
    await gotoWeek(page)
    await expect(title(page)).toHaveText('10月')
    await expect(weekSubtitle(page)).toHaveText('10月26日 – 11月1日')
    await expect(
      nowPage(page).locator('.hd-cell[data-date="2026-11-01"]'),
    ).toHaveAttribute('aria-current', 'date')
    const hours = nowPage(page).locator('.hd-hour')
    await expect(hours).toHaveCount(25)
    await expect(hours.first()).toHaveText('0:00')
    await expect(hours.last()).toHaveText('24:00')
    const fall = blockIn(page, '2026-11-01', '秋季安排')
    await expect(fall).toHaveAttribute('data-from', '600')
    await expect(fall).toHaveAttribute('data-to', '660')
  })
})

test('10. 周视图：过周日零点自动换到下一周，今天和现在跟着变', async ({
  page,
}, testInfo) => {
  await prepareWeekUser(
    page,
    testInfo,
    9,
    new Date('2026-12-27T23:59:30+08:00'),
  )
  await createEvent(page, {
    title: '新的一周',
    date: '2026-12-28',
    startTime: '09:00',
    endTime: '10:00',
  })
  await gotoWeek(page)
  await expect(weekSubtitle(page)).toHaveText('12月21日 – 27日')
  await expect(
    nowPage(page).locator('.hd-cell[data-date="2026-12-27"]'),
  ).toHaveAttribute('aria-current', 'date')
  await expect(
    page.locator('.hd-page[data-at="now"] .hd-now b'),
  ).toHaveAttribute(
    'aria-label',
    '现在 23:59',
  )
  // 先等这一周初次取数真的结束：还没回来就快进时钟会撞上取数的超时计时器。
  await expect(
    nowPage(page).getByText(/这一周还没有安排/),
  ).toBeVisible({ timeout: 15000 })
  await page.clock.fastForward(60_000)
  await expect(weekSubtitle(page)).toHaveText(
    '2026年12月28日 – 2027年1月3日',
    { timeout: 5000 },
  )
  await expect(
    nowPage(page).locator('.hd-cell[data-date="2026-12-28"]'),
  ).toHaveAttribute('aria-current', 'date')
  await expect(
    page.locator('.hd-page[data-at="now"] .hd-now b'),
  ).toHaveAttribute(
    'aria-label',
    '现在 00:00',
  )
  await expect(
    col(page, '2026-12-28').locator('.hd-now__dot'),
  ).toHaveCount(1)
  await expect(blockIn(page, '2026-12-28', '新的一周')).toBeVisible()
})

test('11. 记住的视图：周视图过了零点、过了周日回到原来那一周', async ({
  page,
}, testInfo) => {
  await prepareWeekUser(
    page,
    testInfo,
    10,
    new Date('2026-12-24T23:59:30+08:00'),
  )
  await createEvent(page, {
    title: '那天的事',
    date: '2026-12-26',
    startTime: '10:00',
    endTime: '11:00',
  })
  await gotoWeek(page)
  await expect(weekSubtitle(page)).toHaveText('12月21日 – 27日')
  await expect(blockIn(page, '2026-12-26', '那天的事')).toBeVisible()

  const goMe = async (): Promise<void> => {
    await page
      .getByRole('navigation', { name: '主导航' })
      .getByRole('link', { name: '我的' })
      .click()
    await expect(page).toHaveURL(/\/me$/)
  }
  const goCalendar = async (): Promise<void> => {
    await page
      .getByRole('navigation', { name: '主导航' })
      .getByRole('link', { name: '日历' })
      .click()
    await expect(page).toHaveURL(/\/calendar$/)
    await expect(weekRoot(page)).toBeVisible({ timeout: 15000 })
  }

  // 离开日历；过了零点（还在这一周）
  await goMe()
  await page.clock.fastForward(60_000)
  await goCalendar()
  await expect(weekSubtitle(page)).toHaveText('12月21日 – 27日')
  await expect(
    nowPage(page).locator('.hd-cell[data-date="2026-12-25"]'),
  ).toHaveAttribute('aria-current', 'date')
  await expect(blockIn(page, '2026-12-26', '那天的事')).toBeVisible()

  // 再离开；过了周日零点到下一周，回来还是原来那一周
  await goMe()
  await page.clock.fastForward(3 * 86_400_000)
  await goCalendar()
  await expect(weekSubtitle(page)).toHaveText('12月21日 – 27日')
  expect(
    await nowPage(page)
      .locator('.hd-weekrow .hd-cell[data-date]')
      .evaluateAll((elements) =>
        elements.map((element) => element.getAttribute('data-date')),
      ),
  ).toEqual([
    '2026-12-21',
    '2026-12-22',
    '2026-12-23',
    '2026-12-24',
    '2026-12-25',
    '2026-12-26',
    '2026-12-27',
  ])
  await expect(
    nowPage(page).locator('.hd-cell[aria-current="date"]'),
  ).toHaveCount(0)
  await viewGroup(page)
    .getByRole('radio', { name: '月', exact: true })
    .click()
  await expect(monthTitle(page)).toHaveText('12月')
  await expect(
    page.locator(
      '.hd-page[data-at="now"] .hd-cell[data-date="2026-12-21"]',
    ),
  ).toHaveAttribute('data-selected', '')
})

test('12. 周视图：空的一周、没取到、断网各自写什么', async ({
  page,
}, testInfo) => {
  await prepareWeekUser(page, testInfo, 11, new Date('2026-12-24T09:00:00+08:00'))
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
  await gotoWeek(page)
  await expect(page.getByText('安排没加载出来')).toBeVisible({
    timeout: 15000,
  })
  await expect(
    page.getByRole('button', { name: '重试', exact: true }),
  ).toBeVisible()
  await expect(
    nowPage(page).getByText('这一周还没有安排'),
  ).toHaveCount(0)
  await expect(
    nowPage(page).getByText('这一周还没有安排，点一下空白的地方就能加'),
  ).toHaveCount(0)

  fail = false
  await page.getByRole('button', { name: '重试', exact: true }).click()
  await expect(blockIn(page, '2026-12-24', '有空')).toBeVisible({
    timeout: 10000,
  })
  await page.unroute('**/api/events**')

  // 空的一周
  await dragHorizontal(page, mainPages(page), 'left')
  await waitMainSettled(page)
  await expect(weekSubtitle(page)).toHaveText(
    '2026年12月28日 – 2027年1月3日',
  )
  await expect(
    nowPage(page).getByText('这一周还没有安排，点一下空白的地方就能加'),
  ).toBeVisible({ timeout: 10000 })

  // 断网：空的一周只写前半句，点空白没反应，加号不能点，点色块打不开
  await page.context().setOffline(true)
  await expect(page.locator('.hd-offline')).toBeVisible()
  await expect(
    nowPage(page).getByText('这一周还没有安排', { exact: true }),
  ).toBeVisible()
  await expect(
    nowPage(page).getByText('这一周还没有安排，点一下空白的地方就能加'),
  ).toHaveCount(0)
  await clickBlankWeek(page, '2026-12-28', 10 * 60)
  await expect(page.locator('.hd-slot')).toHaveCount(0)
  await expect(topAddButton(page)).toBeDisabled()

  await dragHorizontal(page, mainPages(page), 'right')
  await waitMainSettled(page)
  await expect(weekSubtitle(page)).toHaveText('12月21日 – 27日')
  const offlineBlock = blockIn(page, '2026-12-24', '有空')
  await expect(offlineBlock).toBeVisible({ timeout: 10000 })
  await offlineBlock.click()
  await expect(dialog(page, '改日程')).toHaveCount(0)
  await page.context().setOffline(false)
  await expect(page.locator('.hd-offline')).toHaveCount(0)
  await offlineBlock.click()
  const sheet = dialog(page, '改日程')
  await waitSheetIn(sheet)
  await sheet.getByRole('button', { name: '取消', exact: true }).click()
  await expect(sheet).toHaveCount(0)
})

test('13. 周视图：取数范围是看的那一周前后各一周所在的月份，换视图换范围已有的不闪，换周跟着换，周日月来回切换', async ({
  page,
}, testInfo) => {
  await prepareWeekUser(
    page,
    testInfo,
    12,
    new Date('2027-01-11T09:00:00+08:00'),
  )
  await createEvent(page, {
    title: '范围',
    date: '2027-01-11',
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
  await expect(monthTitle(page)).toHaveText('1月')
  await expect
    .poll(() => [...requests].sort())
    .toEqual(['2026-12-01..2027-02-28'])
  await expect(
    page.locator(
      '.hd-page[data-at="now"] .hd-cell[data-date="2027-01-11"] .hd-bar',
    ),
  ).toContainText('范围')
  requests.length = 0

  // 换到周视图：取看的那一周前后各一周所在的月份（只有 1 月）
  let releaseWeek = (): void => undefined
  const weekGate = new Promise<void>((resolve) => {
    releaseWeek = resolve
  })
  let heldWeek = false
  await page.route('**/api/events**', async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    if (
      !heldWeek &&
      request.method() === 'GET' &&
      url.pathname === '/api/events' &&
      url.searchParams.get('from') === '2027-01-01' &&
      url.searchParams.get('to') === '2027-01-31'
    ) {
      heldWeek = true
      await weekGate
    }
    await route.continue()
  })
  await viewGroup(page)
    .getByRole('radio', { name: '周', exact: true })
    .click()
  await expect(weekRoot(page)).toBeVisible()
  // 已有的内容不能闪：新的取数还没回来，这一周的内容照样在
  await expect(blockIn(page, '2027-01-11', '范围')).toBeVisible()
  await expect(
    nowPage(page).getByText('这一周还没有安排'),
  ).toHaveCount(0)
  await expect
    .poll(() => requests.includes('2027-01-01..2027-01-31'), {
      timeout: 5000,
    })
    .toBe(true)
  releaseWeek()
  await expect
    .poll(() => requests.includes('2027-01-01..2027-01-31'))
    .toBe(true)
  await page.unroute('**/api/events**')
  requests.length = 0

  // 换周：先换到 1 月 18 日（范围还是 1 月），再换到 1 月 25 日（前后各一周跨到 2 月）
  await dragHorizontal(page, mainPages(page), 'left')
  await waitMainSettled(page)
  await expect(weekSubtitle(page)).toHaveText('1月18日 – 24日')
  await dragHorizontal(page, mainPages(page), 'left')
  await waitMainSettled(page)
  await expect(weekSubtitle(page)).toHaveText('1月25日 – 31日')
  await expect
    .poll(() => [...requests])
    .toContain('2027-01-01..2027-02-28')

  // 周、日、月来回切换
  await nowPage(page)
    .locator('.hd-cell[data-date="2027-01-25"]')
    .click()
  await expect(title(page)).toHaveText('1月25日')
  await viewGroup(page)
    .getByRole('radio', { name: '月', exact: true })
    .click()
  await expect(monthTitle(page)).toHaveText('1月')
  await expect(
    page.locator('.hd-cal .hd-pages'),
  ).toBeVisible()
  await viewGroup(page)
    .getByRole('radio', { name: '周', exact: true })
    .click()
  await expect(weekRoot(page)).toBeVisible()
  await expect(weekSubtitle(page)).toHaveText('1月25日 – 31日')
})

test('14. 周视图：320 宽、125% 字号、浅色和夜间没有页面横向滚动', async ({
  page,
}, testInfo) => {
  await prepareWeekUser(page, testInfo, 13, new Date('2026-12-24T09:00:00+08:00'))
  await createEvent(page, {
    title:
      '把上周借的三本书还给图书馆，顺便问问能不能续借，再把周末要用的东西都买齐',
    date: '2026-12-24',
    startTime: '10:00',
    endTime: '11:00',
  })
  for (const [text, start, end] of [
    ['并排一', '10:00', '11:00'],
    ['并排二', '10:00', '11:00'],
    ['并排三', '10:30', '11:30'],
  ] as const) {
    await createEvent(page, {
      title: text,
      date: '2026-12-24',
      startTime: start,
      endTime: end,
    })
  }
  await page.setViewportSize({ width: 320, height: 720 })
  await gotoWeek(page)
  await expect(title(page)).toHaveText('12月')
  const checkNoOverflow = async (): Promise<void> => {
    await page.evaluate(() => {
      document.documentElement.style.fontSize = '125%'
    })
    await expect(
      col(page, '2026-12-24').locator('.hd-lines'),
    ).toBeVisible()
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
    .getByRole('radio', { name: '周', exact: true })
    .click()
  await expect(weekRoot(page)).toBeVisible()
  await checkNoOverflow()
})

test('15. 周视图：放大缩小和翻页时不重新渲染，改一条只重新渲染它所在的那几天', async ({
  page,
}, testInfo) => {
  await prepareWeekUser(page, testInfo, 14, new Date('2026-12-24T09:00:00+08:00'))
  await createEvent(page, {
    title: '要改',
    date: '2026-12-24',
    startTime: '10:00',
    endTime: '11:00',
  })
  await createEvent(page, {
    title: '别的天',
    date: '2026-12-25',
    startTime: '12:00',
    endTime: '13:00',
  })
  await createEvent(page, {
    title: '跨夜',
    date: '2026-12-24',
    startTime: '22:00',
    endTime: '00:30',
  })
  await gotoWeek(page)
  await expect(blockIn(page, '2026-12-24', '要改')).toBeVisible()

  const armObserver = async (): Promise<void> => {
    await page.evaluate(() => {
      const target = window as unknown as {
        __weekMutations?: Record<string, number>
        __weekObserver?: MutationObserver
      }
      const counts: Record<string, number> = {}
      const cells =
        document.querySelectorAll<HTMLElement>(
          '.hd-cal.hd-time[data-kind="week"] > .hd-pages:not(.hd-strip) .hd-col[data-date]',
        )
      for (const cell of cells) counts[cell.dataset.date ?? ''] = 0
      target.__weekMutations = counts
      target.__weekObserver?.disconnect()
      const observer = new MutationObserver((records) => {
        for (const record of records) {
          const closest = (
            record.target instanceof Element
              ? record.target
              : record.target.parentElement
          )?.closest<HTMLElement>('.hd-col[data-date]')
          const date = closest?.dataset.date
          const inMain =
            closest?.closest<HTMLElement>('.hd-time')?.dataset.kind === 'week'
          if (date && inMain && target.__weekMutations) {
            target.__weekMutations[date] =
              (target.__weekMutations[date] ?? 0) + 1
          }
        }
      })
      for (const cell of cells) {
        observer.observe(cell, {
          subtree: true,
          childList: true,
          attributes: true,
          characterData: true,
        })
      }
      target.__weekObserver = observer
    })
  }
  const resetCounts = async (): Promise<void> => {
    await page.evaluate(() => {
      const target = window as unknown as {
        __weekMutations?: Record<string, number>
      }
      if (!target.__weekMutations) return
      for (const key of Object.keys(target.__weekMutations)) {
        target.__weekMutations[key] = 0
      }
    })
  }
  const counts = async (): Promise<Record<string, number>> =>
    page.evaluate(
      () =>
        (
          window as unknown as {
            __weekMutations?: Record<string, number>
          }
        ).__weekMutations ?? {},
    )

  // 放大一档：只改根上的 --hd-hour，页面里的列不重画
  await armObserver()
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
  await expect
    .poll(() =>
      weekRoot(page).evaluate((element) =>
        element.style.getPropertyValue('--hd-hour'),
      ),
    )
    .toBe('72px')
  let observed = await counts()
  expect(Object.values(observed).every((value) => value === 0)).toBe(true)

  // 翻页时不重新渲染：手指还按着时页面里的列一个都没动
  await resetCounts()
  await dragHorizontal(page, mainPages(page), 'left', async (pages) => {
    await expect(pages).toHaveAttribute('data-moving', 'turn')
    await page.waitForTimeout(30)
    const during = await counts()
    expect(Object.values(during).every((value) => value === 0)).toBe(true)
  })
  await waitMainSettled(page)
  await expect(weekSubtitle(page)).toHaveText(
    '2026年12月28日 – 2027年1月3日',
  )
  await dragHorizontal(page, mainPages(page), 'right')
  await waitMainSettled(page)
  await expect(weekSubtitle(page)).toHaveText('12月21日 – 27日')

  // 改一条普通日程：只有它那一天的那一列动了
  await armObserver()
  await blockIn(page, '2026-12-24', '要改').click()
  let sheet = dialog(page, '改日程')
  await waitSheetIn(sheet)
  await fillEventTitle(sheet, '改好了')
  await sheet.getByRole('button', { name: '保存', exact: true }).click()
  await expect(sheet).toHaveCount(0, { timeout: 10000 })
  await expect(blockIn(page, '2026-12-24', '改好了')).toBeVisible()
  observed = await counts()
  expect(observed['2026-12-24'] ?? 0).toBeGreaterThan(0)
  expect(observed['2026-12-25'] ?? 0).toBe(0)
  expect(observed['2026-12-21'] ?? 0).toBe(0)
  expect(observed['2026-12-28'] ?? 0).toBe(0)

  // 改跨半夜那一条：它所在的两天都动，别的天不动
  await armObserver()
  await blockIn(page, '2026-12-25', '跨夜').click()
  sheet = dialog(page, '改日程')
  await waitSheetIn(sheet)
  await fillEventTitle(sheet, '跨夜改')
  await sheet.getByRole('button', { name: '保存', exact: true }).click()
  await expect(sheet).toHaveCount(0, { timeout: 10000 })
  await expect(blockIn(page, '2026-12-24', '跨夜改')).toBeVisible()
  await expect(blockIn(page, '2026-12-25', '跨夜改')).toBeVisible()
  observed = await counts()
  expect(observed['2026-12-24'] ?? 0).toBeGreaterThan(0)
  expect(observed['2026-12-25'] ?? 0).toBeGreaterThan(0)
  expect(observed['2026-12-21'] ?? 0).toBe(0)
})
