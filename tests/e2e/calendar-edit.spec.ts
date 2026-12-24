/// <reference lib="dom" />
import { expect, test, type Locator, type Page } from '@playwright/test'
import { clickNav } from './helpers.ts'
import {
  cell,
  closeDay,
  createEvent,
  dayCard,
  dayRow,
  dragMonth,
  heading,
  openDay,
  undoToast,
  waitDaySettled,
} from './calendar-data-helpers.ts'
import {
  chooseRadio,
  clickWheelValue,
  deleteEventViaApi,
  dialog,
  dragSheetDown,
  field,
  fillEventTitle,
  listAllEvents,
  openEditRow,
  patchEventAllViaApi,
  patchOccurrenceViaApi,
  prepareEditUser,
  setDateField,
  setThemeBase,
  setTimeField,
  topAddButton,
  waitSheetIn,
} from './calendar-edit-helpers.ts'

async function openAdd(page: Page): Promise<Locator> {
  await topAddButton(page).click()
  const sheet = dialog(page, '添加日程')
  await waitSheetIn(sheet)
  return sheet
}

async function gotoCalendar(page: Page, month = '12月'): Promise<void> {
  await page.goto('/calendar')
  await expect(heading(page, month)).toBeVisible({ timeout: 15000 })
}

async function saveMain(sheet: Locator): Promise<void> {
  await sheet.getByRole('button', { name: '保存', exact: true }).click()
}

async function saveScope(
  page: Page,
  scope: '只这一次' | '这次和以后' | '全部',
): Promise<void> {
  const sheet = dialog(page, '改哪几次？')
  await waitSheetIn(sheet)
  await chooseRadio(sheet, '改哪几次', scope)
  await sheet.getByRole('button', { name: '保存', exact: true }).click()
  await expect(sheet).toHaveCount(0)
}

function barTexts(page: Page, date: string): Locator {
  return cell(page, date).locator('.hd-bar')
}

function eventBar(page: Page, date: string, title: string): Locator {
  return cell(page, date).locator('.hd-bar').filter({ hasText: title }).first()
}

async function waitPagerSettled(page: Page): Promise<void> {
  await expect
    .poll(() => page.locator('.hd-cal .hd-pages').getAttribute('data-moving'), {
      timeout: 5000,
    })
    .toBeNull()
}

async function openDayAfterSwipe(page: Page, date: string): Promise<void> {
  await cell(page, date).evaluate((element) => {
    ;(element as HTMLElement).click()
  })
  await expect(cell(page, date)).toHaveAttribute('aria-expanded', 'true')
  await waitDaySettled(page)
}

async function showDay(page: Page, date: string): Promise<void> {
  const expanded = page.locator('.hd-cell[aria-expanded="true"]')
  if ((await expanded.count()) > 0) {
    await expanded.first().click()
    await expect(
      page.locator('.hd-cell[aria-expanded="true"]'),
    ).toHaveCount(0)
  }
  await openDay(page, date)
}

test('1. 从右上角 + 三步添加日程：月历马上看到、颜色对、刷新还在', async ({
  page,
}, testInfo) => {
  await prepareEditUser(page, testInfo, 0)
  await gotoCalendar(page)
  const sheet = await openAdd(page)
  await expect(sheet.getByLabel('标题', { exact: true })).not.toBeFocused()
  await saveMain(sheet)
  await expect(sheet.getByText('写个标题吧')).toBeVisible()
  await fillEventTitle(sheet, '开会')
  await sheet.locator('button.hd-row').filter({ hasText: '更多选项' }).click()
  await sheet
    .locator('button.hd-row')
    .filter({ hasText: /^分类/ })
    .click()
  const picker = dialog(page, '分类')
  await waitSheetIn(picker)
  await chooseRadio(picker, '分类', '学习')
  await picker.getByRole('button', { name: '确定', exact: true }).click()
  await expect(picker).toHaveCount(0)
  await saveMain(sheet)
  await expect(sheet).toHaveCount(0)
  await expect(
    cell(page, '2026-12-24').locator('.hd-bar[data-cat="blue"]'),
  ).toContainText('开会')
  await page.reload()
  await expect(heading(page, '12月')).toBeVisible({ timeout: 15000 })
  await expect(
    cell(page, '2026-12-24').locator('.hd-bar[data-cat="blue"]'),
  ).toContainText('开会')
  await openDay(page, '2026-12-24')
  await expect(dayRow(page, '开会')).toContainText('10:00')
  await expect(dayRow(page, '开会')).toContainText('11:00')
})

test('2. 三个入口：＋ 添加日程、点开一条改、点开一条加', async ({
  page,
}, testInfo) => {
  await prepareEditUser(page, testInfo, 1)
  await gotoCalendar(page)
  await openDay(page, '2026-12-24')
  await dayCard(page)
    .getByRole('button', { name: '添加日程', exact: true })
    .click()
  let sheet = dialog(page, '添加日程')
  await waitSheetIn(sheet)
  await fillEventTitle(sheet, '入口一')
  await saveMain(sheet)
  await expect(sheet).toHaveCount(0)
  await expect(barTexts(page, '2026-12-24')).toContainText(['入口一'])

  sheet = await openEditRow(page, '入口一')
  await expect(sheet.getByLabel('标题', { exact: true })).toHaveValue('入口一')
  await sheet.getByRole('button', { name: '取消', exact: true }).click()
  await expect(sheet).toHaveCount(0)

  await dayCard(page)
    .getByRole('button', { name: '＋ 添加日程', exact: true })
    .click()
  sheet = dialog(page, '添加日程')
  await waitSheetIn(sheet)
  await fillEventTitle(sheet, '入口二')
  await saveMain(sheet)
  await expect(sheet).toHaveCount(0)
  await expect
    .poll(async () => (await barTexts(page, '2026-12-24').allTextContents()).sort())
    .toEqual(['入口一', '入口二'])
})

test('3. 截止、全天、跨半夜各加一个，点开那天显示对', async ({
  page,
}, testInfo) => {
  await prepareEditUser(page, testInfo, 2)
  await gotoCalendar(page)

  let sheet = await openAdd(page)
  await chooseRadio(sheet, '类型', '截止')
  await fillEventTitle(sheet, '交报告')
  await expect(
    field(sheet, '几点截止').locator('button.hd-input--pick'),
  ).toHaveAccessibleName('几点截止：23:59')
  await saveMain(sheet)
  await expect(sheet).toHaveCount(0)

  sheet = await openAdd(page)
  await fillEventTitle(sheet, '生日')
  await sheet.getByRole('switch', { name: '全天' }).click()
  await setDateField(page, sheet, '日期', '2026-12-25')
  await saveMain(sheet)
  await expect(sheet).toHaveCount(0)

  sheet = await openAdd(page)
  await fillEventTitle(sheet, '跨年')
  await setDateField(page, sheet, '日期', '2026-12-31')
  await setTimeField(page, sheet, '开始', 14, 0)
  await expect(
    field(sheet, '结束').locator('button.hd-input--pick'),
  ).toHaveAccessibleName('结束：15:00')
  await setTimeField(page, sheet, '开始', 22, 0)
  await expect(
    field(sheet, '结束').locator('button.hd-input--pick'),
  ).toHaveAccessibleName('结束：23:00')
  await setTimeField(page, sheet, '结束', 0, 30)
  await expect(sheet.getByRole('status')).toContainText('第二天 00:30 结束')
  await saveMain(sheet)
  await expect(sheet).toHaveCount(0)

  await openDay(page, '2026-12-24')
  await expect(dayRow(page, '交报告')).toContainText('截止')
  await expect(dayRow(page, '交报告')).toContainText('23:59')
  await showDay(page, '2026-12-25')
  await expect(dayRow(page, '生日')).toContainText('全天')
  await showDay(page, '2026-12-31')
  await expect(dayRow(page, '跨年')).toContainText('到第二天 00:30')
})

test('4. 每周日程改标题的三种范围', async ({ page }, testInfo) => {
  await prepareEditUser(page, testInfo, 3)
  await createEvent(page, {
    title: '周会甲',
    date: '2026-12-01',
    startTime: '18:00',
    endTime: '19:00',
    repeat: { type: 'weekly' },
  })
  await createEvent(page, {
    title: '周会乙',
    date: '2026-12-02',
    startTime: '18:00',
    endTime: '19:00',
    repeat: { type: 'weekly' },
  })
  await createEvent(page, {
    title: '周会丙',
    date: '2026-12-03',
    startTime: '18:00',
    endTime: '19:00',
    repeat: { type: 'weekly' },
  })
  await gotoCalendar(page)

  await openDay(page, '2026-12-15')
  let sheet = await openEditRow(page, '周会甲')
  await fillEventTitle(sheet, '只改这次')
  await saveMain(sheet)
  let scope = dialog(page, '改哪几次？')
  await waitSheetIn(scope)
  await expect(
    scope.getByRole('radio', { name: '只这一次' }),
  ).toHaveAttribute('aria-checked', 'true')
  await expect(scope.getByRole('status')).toHaveText(
    '只改 12月15日 这一次，其他的不动',
  )
  await saveScope(page, '只这一次')
  await expect(eventBar(page, '2026-12-15', '只改这次')).toBeVisible()
  await expect(eventBar(page, '2026-12-22', '周会甲')).toBeVisible()

  await closeDay(page, '2026-12-15')
  await openDay(page, '2026-12-23')
  sheet = await openEditRow(page, '周会乙')
  await fillEventTitle(sheet, '以后改了')
  await saveMain(sheet)
  scope = dialog(page, '改哪几次？')
  await waitSheetIn(scope)
  await chooseRadio(scope, '改哪几次', '这次和以后')
  await expect(scope.getByRole('status')).toHaveText(
    '从 12月23日 起都改，之前的不动',
  )
  await saveScope(page, '这次和以后')
  await expect(eventBar(page, '2026-12-23', '以后改了')).toBeVisible()
  await expect(eventBar(page, '2026-12-30', '以后改了')).toBeVisible()
  await expect(eventBar(page, '2026-12-16', '周会乙')).toBeVisible()

  await closeDay(page, '2026-12-23')
  await openDay(page, '2026-12-17')
  sheet = await openEditRow(page, '周会丙')
  await fillEventTitle(sheet, '全都改了')
  await saveMain(sheet)
  scope = dialog(page, '改哪几次？')
  await waitSheetIn(scope)
  await chooseRadio(scope, '改哪几次', '全部')
  await expect(scope.getByRole('status')).toHaveText(
    '每一次都改，以前的也算',
  )
  await saveScope(page, '全部')
  for (const date of [
    '2026-12-03',
    '2026-12-10',
    '2026-12-17',
    '2026-12-24',
    '2026-12-31',
  ]) {
    await expect(eventBar(page, date, '全都改了')).toBeVisible()
  }
})

test('5. 多选星期几改日期：三种范围的小字和结果', async ({ page }, testInfo) => {
  await prepareEditUser(page, testInfo, 4)
  const custom = (weekdays: string[]) => ({
    type: 'custom',
    n: 1,
    unit: 'week',
    weekdays,
    end: { type: 'never' },
  })
  await createEvent(page, {
    title: '甲',
    date: '2026-12-01',
    startTime: '09:00',
    endTime: '10:00',
    repeat: custom(['TU', 'TH']),
  })
  await createEvent(page, {
    title: '乙',
    date: '2026-12-02',
    startTime: '11:00',
    endTime: '12:00',
    repeat: custom(['MO', 'WE']),
  })
  await createEvent(page, {
    title: '丙',
    date: '2026-12-04',
    startTime: '13:00',
    endTime: '14:00',
    repeat: custom(['FR', 'SA']),
  })
  await gotoCalendar(page)

  await openDay(page, '2026-12-22')
  let sheet = await openEditRow(page, '甲')
  await setDateField(page, sheet, '日期', '2026-12-23')
  await saveMain(sheet)
  let scope = dialog(page, '改哪几次？')
  await waitSheetIn(scope)
  await expect(scope.getByRole('status')).toHaveText(
    '只改 12月22日 这一次，其他的不动',
  )
  await saveScope(page, '只这一次')
  await expect(cell(page, '2026-12-22').locator('.hd-bar')).toHaveCount(0)
  await expect(eventBar(page, '2026-12-23', '甲')).toBeVisible()
  await expect(eventBar(page, '2026-12-24', '甲')).toBeVisible()

  await openDay(page, '2026-12-21')
  sheet = await openEditRow(page, '乙')
  await setDateField(page, sheet, '日期', '2026-12-22')
  await saveMain(sheet)
  scope = dialog(page, '改哪几次？')
  await waitSheetIn(scope)
  await chooseRadio(scope, '改哪几次', '这次和以后')
  await expect(scope.getByRole('status')).toHaveText(
    '日期只挪 12月21日 这一次，其他的不动',
  )
  await saveScope(page, '这次和以后')
  await expect(cell(page, '2026-12-21').locator('.hd-bar')).toHaveCount(0)
  await expect(eventBar(page, '2026-12-22', '乙')).toBeVisible()
  await expect(eventBar(page, '2026-12-23', '乙')).toBeVisible()
  await expect(eventBar(page, '2026-12-16', '乙')).toBeVisible()

  await openDay(page, '2026-12-18')
  sheet = await openEditRow(page, '丙')
  await fillEventTitle(sheet, '丙改')
  await setDateField(page, sheet, '日期', '2026-12-19')
  await saveMain(sheet)
  scope = dialog(page, '改哪几次？')
  await waitSheetIn(scope)
  await chooseRadio(scope, '改哪几次', '全部')
  await expect(scope.getByRole('status')).toHaveText(
    '每一次都改，以前的也算。日期只挪这一次',
  )
  await saveScope(page, '全部')
  await expect(cell(page, '2026-12-18').locator('.hd-bar')).toHaveCount(0)
  await expect(eventBar(page, '2026-12-19', '丙改')).toBeVisible()
  await expect(eventBar(page, '2026-12-25', '丙改')).toBeVisible()
  await expect(eventBar(page, '2026-12-12', '丙改')).toBeVisible()
})

test('6. 每月 31 日在 2 月 28 日点开：改标题、改间隔都还是 31 日', async ({
  page,
}, testInfo) => {
  await prepareEditUser(
    page,
    testInfo,
    5,
    new Date('2026-02-28T09:00:00+08:00'),
  )
  await createEvent(page, {
    title: '月底甲',
    date: '2026-01-31',
    startTime: '09:00',
    endTime: '10:00',
    repeat: { type: 'monthly' },
  })
  const idB = await createEvent(page, {
    title: '月底乙',
    date: '2026-01-31',
    startTime: '11:00',
    endTime: '12:00',
    repeat: { type: 'monthly' },
  })
  await gotoCalendar(page, '2月')
  await openDay(page, '2026-02-28')

  let sheet = await openEditRow(page, '月底甲')
  await expect(
    sheet.locator('.hd-row').filter({ hasText: '重复' }),
  ).toContainText('每月（31日）')
  await fillEventTitle(sheet, '月底甲改')
  await saveMain(sheet)
  await saveScope(page, '全部')
  await expect(dialog(page, '改日程')).toHaveCount(0)
  await closeDay(page, '2026-02-28')
  await dragMonth(page, 'left')
  await expect(heading(page, '3月')).toBeVisible({ timeout: 5000 })
  await waitPagerSettled(page)
  await openDayAfterSwipe(page, '2026-03-31')
  await expect(dayRow(page, '月底甲改')).toBeVisible()
  await closeDay(page, '2026-03-31')

  await dragMonth(page, 'right')
  await expect(heading(page, '2月')).toBeVisible({ timeout: 5000 })
  await waitPagerSettled(page)
  await openDayAfterSwipe(page, '2026-02-28')
  sheet = await openEditRow(page, '月底乙')
  await sheet.locator('button.hd-row').filter({ hasText: '重复' }).click()
  const repeat = dialog(page, '重复')
  await waitSheetIn(repeat)
  await chooseRadio(repeat, '重复', '自定义')
  await clickWheelValue(
    repeat.getByRole('spinbutton', { name: '单位' }),
    3,
    1,
  )
  await expect(repeat.getByRole('status')).toContainText('每 2 个月（31日）')
  await repeat.getByRole('button', { name: '确定', exact: true }).click()
  await expect(repeat).toHaveCount(0)
  await expect(
    sheet.locator('.hd-row').filter({ hasText: '重复' }),
  ).toContainText('每 2 个月（31日）')
  await saveMain(sheet)
  await saveScope(page, '全部')
  await expect(dialog(page, '改日程')).toHaveCount(0)
  const { events } = await listAllEvents(page)
  const saved = events.find((item) => item.id === idB)
  expect(saved?.repeat).toMatchObject({
    type: 'custom',
    n: 2,
    unit: 'month',
    monthday: 31,
  })
  expect(String(saved?.rule.rrule ?? '')).toContain('BYMONTHDAY=28,29,30,31')
})

test('7. 早先单独挪到 23 日的每月 22 日：只把间隔改成每 2 个月也能存，还在 23 日', async ({
  page,
}, testInfo) => {
  await prepareEditUser(page, testInfo, 6)
  const id = await createEvent(page, {
    title: '月会',
    date: '2026-01-22',
    startTime: '09:00',
    endTime: '10:00',
    repeat: { type: 'monthly' },
  })
  await patchOccurrenceViaApi(page, id, '2026-12-22', {
    date: '2026-12-23',
  })
  await gotoCalendar(page)
  await openDay(page, '2026-12-23')
  const sheet = await openEditRow(page, '月会')
  await expect(
    sheet.locator('.hd-row').filter({ hasText: '重复' }),
  ).toContainText('每月（22日）')
  await sheet.locator('button.hd-row').filter({ hasText: '重复' }).click()
  const repeat = dialog(page, '重复')
  await waitSheetIn(repeat)
  await chooseRadio(repeat, '重复', '自定义')
  await clickWheelValue(
    repeat.getByRole('spinbutton', { name: '单位' }),
    3,
    1,
  )
  await expect(repeat.getByRole('status')).toContainText('每 2 个月（22日）')
  await repeat.getByRole('button', { name: '确定', exact: true }).click()
  await expect(repeat).toHaveCount(0)
  await saveMain(sheet)
  await saveScope(page, '全部')
  await expect(dialog(page, '改日程')).toHaveCount(0)
  await expect(cell(page, '2026-12-23').locator('.hd-bar')).toContainText('月会')
  await expect(cell(page, '2026-12-22').locator('.hd-bar')).toHaveCount(0)
  const { events } = await listAllEvents(page)
  const saved = events.find((item) => item.id === id)
  expect(saved?.repeat).toMatchObject({
    type: 'custom',
    n: 2,
    unit: 'month',
    monthday: 22,
  })
})

test('8. 重复：每 2 周选两天、到某一天、重复 3 次都能设好并保存', async ({
  page,
}, testInfo) => {
  await prepareEditUser(page, testInfo, 7)
  await gotoCalendar(page)
  const sheet = await openAdd(page)
  await fillEventTitle(sheet, '双周')
  await sheet.locator('button.hd-row').filter({ hasText: '更多选项' }).click()
  await sheet.locator('button.hd-row').filter({ hasText: '重复' }).click()
  const repeat = dialog(page, '重复')
  await waitSheetIn(repeat)
  await chooseRadio(repeat, '重复', '自定义')
  await repeat
    .getByRole('group', { name: '星期几' })
    .getByRole('button', { name: '二', exact: true })
    .click()
  await expect(repeat.getByRole('status')).toContainText(
    '每 2 周（周二、周四）',
  )
  await chooseRadio(repeat, '到什么时候', '到某一天')
  await setDateField(page, repeat, '最后一天', '2026-12-31')
  await expect(repeat.getByRole('status')).toContainText(
    '每 2 周（周二、周四），到 12月31日 周四',
  )
  await chooseRadio(repeat, '到什么时候', '重复几次')
  await repeat.getByLabel('一共几次', { exact: true }).fill('3')
  await expect(repeat.getByRole('status')).toContainText(
    '每 2 周（周二、周四），一共 3 次',
  )
  await repeat.getByRole('button', { name: '确定', exact: true }).click()
  await expect(repeat).toHaveCount(0)
  await expect(
    sheet.locator('.hd-row').filter({ hasText: '重复' }),
  ).toContainText('每 2 周（周二、周四），一共 3 次')
  await saveMain(sheet)
  await expect(sheet).toHaveCount(0)
  const { events } = await listAllEvents(page)
  const saved = events.find((item) => item.title === '双周')
  expect(saved?.repeat).toMatchObject({
    type: 'custom',
    n: 2,
    unit: 'week',
    weekdays: ['TU', 'TH'],
    end: { type: 'count', count: 3 },
  })
  await expect(cell(page, '2026-12-24').locator('.hd-bar')).toContainText('双周')
})

test('9. 重复一次都轮不到时不让确定，写清提示', async ({ page }, testInfo) => {
  await prepareEditUser(page, testInfo, 8)
  await gotoCalendar(page)
  const sheet = await openAdd(page)
  await fillEventTitle(sheet, '轮不到')
  await sheet.locator('button.hd-row').filter({ hasText: '更多选项' }).click()
  await sheet.locator('button.hd-row').filter({ hasText: '重复' }).click()
  const repeat = dialog(page, '重复')
  await waitSheetIn(repeat)
  await chooseRadio(repeat, '重复', '自定义')
  const days = repeat.getByRole('group', { name: '星期几' })
  await days.getByRole('button', { name: '四', exact: true }).click()
  await days.getByRole('button', { name: '一', exact: true }).click()
  await chooseRadio(repeat, '到什么时候', '到某一天')
  await setDateField(page, repeat, '最后一天', '2026-12-25')
  await repeat.getByRole('button', { name: '确定', exact: true }).click()
  await expect(repeat).toBeVisible()
  await expect(
    repeat.getByText('这样一次都轮不到，换个星期或者晚一点结束'),
  ).toBeVisible()
  await repeat.getByRole('button', { name: '取消', exact: true }).click()
  await expect(repeat).toHaveCount(0)
  await expect(sheet).toBeVisible()
})

test('10. 没存上再点一次、连点两下保存、回应丢了再存：都只多一条', async ({
  page,
}, testInfo) => {
  await prepareEditUser(page, testInfo, 9)
  await gotoCalendar(page)

  let sheet = await openAdd(page)
  await fillEventTitle(sheet, '没存上')
  let failOnce = true
  await page.route('**/api/events', async (route) => {
    if (route.request().method() !== 'POST') {
      await route.continue()
      return
    }
    if (failOnce) {
      failOnce = false
      await route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: '{"error":{"code":"INTERNAL","message":"坏了"}}',
      })
      return
    }
    await route.continue()
  })
  await saveMain(sheet)
  await expect(sheet.getByText('没存上，写的都还在，再点一次「保存」')).toBeVisible()
  await expect(sheet.getByLabel('标题', { exact: true })).toHaveValue('没存上')
  await page.unroute('**/api/events')
  await saveMain(sheet)
  await expect(sheet).toHaveCount(0)
  let all = await listAllEvents(page)
  expect(all.events.filter((item) => item.title === '没存上')).toHaveLength(1)

  sheet = await openAdd(page)
  await fillEventTitle(sheet, '连点')
  let release = (): void => undefined
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  let postCount = 0
  let arrived = (): void => undefined
  const started = new Promise<void>((resolve) => {
    arrived = resolve
  })
  await page.route('**/api/events', async (route) => {
    if (route.request().method() !== 'POST') {
      await route.continue()
      return
    }
    postCount += 1
    arrived()
    await gate
    const response = await route.fetch()
    await route.fulfill({ response })
  })
  const saveButton = sheet.getByRole('button', { name: '保存', exact: true })
  await saveButton.evaluate((element) => {
    ;(element as HTMLButtonElement).click()
    ;(element as HTMLButtonElement).click()
  })
  await started
  await expect(sheet.locator('button[data-loading]')).toHaveCount(1)
  await expect(
    sheet.locator('button[data-loading] .hd-dots i'),
  ).toHaveCount(3)
  release()
  await expect(sheet).toHaveCount(0)
  expect(postCount).toBe(1)
  await page.unroute('**/api/events')
  all = await listAllEvents(page)
  expect(all.events.filter((item) => item.title === '连点')).toHaveLength(1)

  sheet = await openAdd(page)
  await fillEventTitle(sheet, '丢了回应')
  const ids: string[] = []
  let lost = true
  await page.route('**/api/events', async (route) => {
    if (route.request().method() !== 'POST') {
      await route.continue()
      return
    }
    ids.push((route.request().postDataJSON() as { id: string }).id)
    const response = await route.fetch()
    if (lost) {
      lost = false
      await route.fulfill({
        status: 502,
        contentType: 'application/json',
        body: '{"error":{"code":"INTERNAL","message":"坏了"}}',
      })
      return
    }
    await route.fulfill({ response })
  })
  await saveMain(sheet)
  await expect(sheet.getByText('没存上，写的都还在，再点一次「保存」')).toBeVisible()
  await saveMain(sheet)
  await expect(sheet).toHaveCount(0)
  await page.unroute('**/api/events')
  expect(ids).toHaveLength(2)
  expect(ids[0]).toBe(ids[1])
  all = await listAllEvents(page)
  expect(all.events.filter((item) => item.title === '丢了回应')).toHaveLength(1)
})

test('11. 自己勾了完成再马上改标题：能存上，不报已经变了', async ({
  page,
}, testInfo) => {
  await prepareEditUser(page, testInfo, 10)
  const id = await createEvent(page, { title: '勾完再改', date: '2026-12-24' })
  await gotoCalendar(page)
  await openDay(page, '2026-12-24')
  let release = (): void => undefined
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  let arrived = (): void => undefined
  const started = new Promise<void>((resolve) => {
    arrived = resolve
  })
  await page.route('**/api/events/*/completion', async (route) => {
    const response = await route.fetch()
    arrived()
    await gate
    await route.fulfill({ response })
  })
  await dayRow(page, '勾完再改')
    .getByRole('checkbox', { name: '完成：勾完再改' })
    .click()
  await started
  const sheet = await openEditRow(page, '勾完再改')
  await fillEventTitle(sheet, '改好了')
  await saveMain(sheet)
  release()
  await expect(sheet).toHaveCount(0, { timeout: 10000 })
  await page.unroute('**/api/events/*/completion')
  await expect(cell(page, '2026-12-24').locator('.hd-bar')).toContainText('改好了')
  const { events } = await listAllEvents(page)
  expect(events.find((item) => item.id === id)?.title).toBe('改好了')
})

test('12. 别的手机先改过：报这条安排已经变了，写的内容还在', async ({
  page,
}, testInfo) => {
  await prepareEditUser(page, testInfo, 11)
  const id = await createEvent(page, { title: '先改', date: '2026-12-24' })
  await gotoCalendar(page)
  await openDay(page, '2026-12-24')
  const sheet = await openEditRow(page, '先改')
  await fillEventTitle(sheet, '我的标题')
  await patchEventAllViaApi(page, id, { title: '别的手机' })
  await saveMain(sheet)
  await expect(
    sheet.getByText('这条安排已经变了，刷新一下再改'),
  ).toBeVisible()
  await expect(sheet.getByLabel('标题', { exact: true })).toHaveValue('我的标题')
  await expect(sheet.getByRole('button', { name: '保存', exact: true })).toBeEnabled()
})

test('13. 那条已经被删了：提示不能再改，保存不能点', async ({ page }, testInfo) => {
  await prepareEditUser(page, testInfo, 12)
  const id = await createEvent(page, { title: '删掉我', date: '2026-12-24' })
  await gotoCalendar(page)
  await openDay(page, '2026-12-24')
  const sheet = await openEditRow(page, '删掉我')
  await fillEventTitle(sheet, '改一改')
  await deleteEventViaApi(page, id)
  await saveMain(sheet)
  await expect(
    sheet.getByText('这个安排已经删掉了，不能再改'),
  ).toBeVisible()
  await expect(sheet.getByRole('button', { name: '保存', exact: true })).toBeDisabled()
  await expect(sheet.getByLabel('标题', { exact: true })).toHaveValue('改一改')
})

test('14. 没存就关的五种关法都要问，什么都没改直接关', async ({
  page,
}, testInfo) => {
  await prepareEditUser(page, testInfo, 13)
  await gotoCalendar(page)
  await topAddButton(page).click()
  let sheet = dialog(page, '添加日程')
  await waitSheetIn(sheet)
  await sheet.getByRole('button', { name: '取消', exact: true }).click()
  await expect(sheet).toHaveCount(0)
  await expect(dialog(page, '写的不要了？')).toHaveCount(0)

  sheet = await openAdd(page)
  await fillEventTitle(sheet, '别丢')
  const leave = dialog(page, '写的不要了？')
  const checkLeave = async (): Promise<void> => {
    await expect(leave).toBeVisible()
    await expect(leave.getByRole('button', { name: '不要了' })).toBeVisible()
    await leave.getByRole('button', { name: '接着写', exact: true }).click()
    await expect(leave).toHaveCount(0)
    await expect(sheet).toBeVisible()
    await expect(sheet.getByLabel('标题', { exact: true })).toHaveValue('别丢')
  }
  // 1 取消
  await sheet.getByRole('button', { name: '取消', exact: true }).click()
  await checkLeave()
  // 2 下滑
  await dragSheetDown(page, sheet)
  await checkLeave()
  // 3 点遮罩
  await page.locator('.hd-scrim').click({ position: { x: 10, y: 10 } })
  await checkLeave()
  // 4 Esc
  await page.keyboard.press('Escape')
  await checkLeave()
  // 5 系统返回
  await page.goBack()
  await checkLeave()
  await expect(page).toHaveURL(/\/calendar$/)
})

test('15. 弹窗叠三层时系统返回一层一层关，下面内容和滚动位置都在', async ({
  page,
}, testInfo) => {
  await prepareEditUser(page, testInfo, 14)
  await page.setViewportSize({ width: 390, height: 600 })
  await gotoCalendar(page)
  const sheet = await openAdd(page)
  await fillEventTitle(sheet, '三层')
  await sheet.locator('button.hd-row').filter({ hasText: '更多选项' }).click()
  await sheet.locator('button.hd-row').filter({ hasText: '重复' }).click()
  const repeat = dialog(page, '重复')
  await waitSheetIn(repeat)
  await chooseRadio(repeat, '重复', '自定义')
  await chooseRadio(repeat, '到什么时候', '到某一天')
  await field(repeat, '最后一天').locator('button.hd-input--pick').click()
  const datePanel = dialog(page, '选日期')
  await waitSheetIn(datePanel)
  const body = page
    .locator('.hd-sheet')
    .filter({
      has: page
        .locator('.hd-sheet__head .hd-text-title', { hasText: /^添加日程$/ }),
    })
    .locator('.hd-sheet__body')
  await body.evaluate((element) => {
    element.scrollTop = 60
  })
  const scrollBefore = await body.evaluate((element) => element.scrollTop)

  await page.goBack()
  await expect(datePanel).toHaveCount(0)
  await expect(repeat).toBeVisible()
  await expect(repeat.getByRole('radio', { name: '自定义' })).toHaveAttribute(
    'aria-checked',
    'true',
  )
  await page.goBack()
  await expect(repeat).toHaveCount(0)
  await expect(sheet).toBeVisible()
  await expect(sheet.getByLabel('标题', { exact: true })).toHaveValue('三层')
  const scrollAfter = await body.evaluate((element) => element.scrollTop)
  expect(scrollAfter).toBe(scrollBefore)
  await page.goBack()
  const leave = dialog(page, '写的不要了？')
  await expect(leave).toBeVisible()
  await leave.getByRole('button', { name: '不要了', exact: true }).click()
  await expect(sheet).toHaveCount(0)
  await expect(page).toHaveURL(/\/calendar$/)
})

test('16. 点开一天后去别的页面再回来、刷新：按一次返回就离开', async ({
  page,
}, testInfo) => {
  await prepareEditUser(page, testInfo, 15)
  await page.goto('/')
  await expect(heading(page, '今天')).toBeVisible({ timeout: 15000 })
  await clickNav(page, '日历')
  await expect(heading(page, '12月')).toBeVisible({ timeout: 15000 })
  await openDay(page, '2026-12-24')
  await clickNav(page, '学习')
  await expect(page).toHaveURL(/\/study$/)
  await expect(heading(page, '学习')).toBeVisible()
  await page.goBack()
  await expect(page).toHaveURL(/\/calendar$/)
  await expect(heading(page, '12月')).toBeVisible({ timeout: 15000 })
  await expect(cell(page, '2026-12-24')).toHaveAttribute('aria-expanded', 'false')
  await page.goBack()
  await expect(page).toHaveURL('/')
  await expect(heading(page, '今天')).toBeVisible({ timeout: 15000 })

  await clickNav(page, '日历')
  await expect(heading(page, '12月')).toBeVisible({ timeout: 15000 })
  await openDay(page, '2026-12-24')
  await page.reload()
  await expect(heading(page, '12月')).toBeVisible({ timeout: 15000 })
  await page.goBack()
  await expect(page).toHaveURL('/')
  await expect(heading(page, '今天')).toBeVisible({ timeout: 15000 })
})

test('17. 分类：加日程里新建分类并选中；点取消不影响；改色、删除后月历跟着变', async ({
  page,
}, testInfo) => {
  await prepareEditUser(page, testInfo, 16)
  await gotoCalendar(page)
  const sheet = await openAdd(page)
  await fillEventTitle(sheet, '兼职值班')
  await sheet.locator('button.hd-row').filter({ hasText: '更多选项' }).click()
  await sheet.locator('button.hd-row').filter({ hasText: '分类' }).click()
  let picker = dialog(page, '分类')
  await waitSheetIn(picker)
  await picker.getByRole('button', { name: '＋ 新分类' }).click()
  const create = dialog(page, '新分类')
  await waitSheetIn(create)
  await create.getByLabel('名字', { exact: true }).fill('兼职')
  await create.getByRole('button', { name: '保存', exact: true }).click()
  await expect(create).toHaveCount(0)
  await expect(picker.getByRole('radio', { name: '兼职' })).toHaveAttribute(
    'aria-checked',
    'true',
  )
  await picker.getByRole('button', { name: '取消', exact: true }).click()
  await expect(picker).toHaveCount(0)
  await expect(
    sheet.locator('.hd-row').filter({ hasText: '分类' }),
  ).toContainText('其他')

  await sheet.locator('button.hd-row').filter({ hasText: '分类' }).click()
  picker = dialog(page, '分类')
  await waitSheetIn(picker)
  await chooseRadio(picker, '分类', '兼职')
  await picker.getByRole('button', { name: '确定', exact: true }).click()
  await expect(picker).toHaveCount(0)
  await expect(
    sheet.locator('.hd-row').filter({ hasText: '分类' }),
  ).toContainText('兼职')
  await saveMain(sheet)
  await expect(sheet).toHaveCount(0)
  await expect(
    cell(page, '2026-12-24').locator('.hd-bar[data-cat="sky"]'),
  ).toContainText('兼职值班')

  await clickNav(page, '我的')
  await page.getByRole('link', { name: '分类', exact: true }).click()
  await expect(heading(page, '分类')).toBeVisible({ timeout: 15000 })
  await expect(page.locator('.hd-card--list .hd-row')).toHaveCount(9, {
    timeout: 15000,
  })
  const row = page.locator('.hd-row').filter({
    has: page.locator('.hd-row__title', { hasText: /^兼职$/ }),
  })
  await row.click()
  const edit = dialog(page, '改分类')
  await waitSheetIn(edit)
  await edit.getByRole('radio', { name: '红', exact: true }).click()
  await edit.getByRole('button', { name: '保存', exact: true }).click()
  await expect(edit).toHaveCount(0)
  await page.getByRole('button', { name: '返回我的' }).click()
  await expect(page).toHaveURL(/\/me$/)
  await clickNav(page, '日历')
  await expect(heading(page, '12月')).toBeVisible({ timeout: 15000 })
  await expect(
    cell(page, '2026-12-24').locator('.hd-bar[data-cat="red"]'),
  ).toContainText('兼职值班', { timeout: 15000 })

  await clickNav(page, '我的')
  await page.getByRole('link', { name: '分类', exact: true }).click()
  await expect(page.locator('.hd-card--list .hd-row')).toHaveCount(9, {
    timeout: 15000,
  })
  await page
    .locator('.hd-row')
    .filter({ has: page.locator('.hd-row__title', { hasText: /^兼职$/ }) })
    .click()
  const edit2 = dialog(page, '改分类')
  await waitSheetIn(edit2)
  await edit2.getByRole('button', { name: '删除', exact: true }).click()
  const confirm = dialog(page, '删掉「兼职」？')
  await waitSheetIn(confirm)
  await confirm.getByRole('button', { name: '删掉', exact: true }).click()
  await expect(edit2).toHaveCount(0)
  await page.getByRole('button', { name: '返回我的' }).click()
  await clickNav(page, '日历')
  await expect(heading(page, '12月')).toBeVisible({ timeout: 15000 })
  await expect(
    cell(page, '2026-12-24').locator('.hd-bar[data-cat="gray"]'),
  ).toContainText('兼职值班', { timeout: 15000 })
})

test('18. 断网打不开弹窗；开着弹窗时断网内容留着，保存不能点', async ({
  page,
}, testInfo) => {
  await prepareEditUser(page, testInfo, 17)
  await gotoCalendar(page)
  await page.context().setOffline(true)
  await expect(page.locator('.hd-offline')).toContainText(
    '网络已断开，暂时不能修改',
  )
  await expect(topAddButton(page)).toBeDisabled()
  await expect(dialog(page, '添加日程')).toHaveCount(0)
  await page.context().setOffline(false)
  await expect(page.locator('.hd-offline')).toHaveCount(0)
  const sheet = await openAdd(page)
  await fillEventTitle(sheet, '断网也留着')
  await page.context().setOffline(true)
  await expect(page.locator('.hd-offline')).toBeVisible()
  await expect(sheet.getByLabel('标题', { exact: true })).toHaveValue('断网也留着')
  await expect(
    sheet.getByRole('button', { name: '保存', exact: true }),
  ).toBeDisabled()
  await page.context().setOffline(false)
})

test('19. 320、360 宽和字号 125% 没有横向滚动，浅色和夜间各看一次', async ({
  page,
}, testInfo) => {
  await prepareEditUser(page, testInfo, 18)
  const checkOverflow = async (): Promise<void> => {
    const metrics = await page.evaluate(() => {
      const bodies = [
        ...document.querySelectorAll<HTMLElement>('.hd-sheet__body'),
      ]
      return {
        scrollWidth: document.documentElement.scrollWidth,
        clientWidth: document.documentElement.clientWidth,
        bodyScrollWidth: document.body.scrollWidth,
        sheets: bodies.map((item) => ({
          scrollWidth: item.scrollWidth,
          clientWidth: item.clientWidth,
        })),
      }
    })
    expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.clientWidth)
    expect(metrics.bodyScrollWidth).toBeLessThanOrEqual(metrics.clientWidth)
    for (const sheet of metrics.sheets) {
      expect(sheet.scrollWidth).toBeLessThanOrEqual(sheet.clientWidth + 1)
    }
  }
  const checkOnce = async (width: number, font: string): Promise<void> => {
    await page.setViewportSize({ width, height: 720 })
    await page.evaluate((size) => {
      document.documentElement.style.fontSize = size
    }, font)
    const sheet = await openAdd(page)
    await sheet.locator('button.hd-row').filter({ hasText: '更多选项' }).click()
    await checkOverflow()
    await sheet.locator('button.hd-row').filter({ hasText: '重复' }).click()
    const repeat = dialog(page, '重复')
    await waitSheetIn(repeat)
    await checkOverflow()
    await repeat.getByRole('button', { name: '取消', exact: true }).click()
    await expect(repeat).toHaveCount(0)
    await sheet.locator('button.hd-row').filter({ hasText: '分类' }).click()
    const picker = dialog(page, '分类')
    await waitSheetIn(picker)
    await checkOverflow()
    await picker.getByRole('button', { name: '取消', exact: true }).click()
    await expect(picker).toHaveCount(0)
    await sheet.getByRole('button', { name: '取消', exact: true }).click()
    await expect(sheet).toHaveCount(0)
  }
  await gotoCalendar(page)
  for (const width of [320, 360]) {
    for (const font of ['100%', '125%']) {
      await checkOnce(width, font)
    }
  }
  await setThemeBase(page, 'dark')
  await expect(heading(page, '12月')).toBeVisible({ timeout: 15000 })
  for (const width of [320, 360]) {
    for (const font of ['100%', '125%']) {
      await checkOnce(width, font)
    }
  }
})

test('20. 存好后日期改到别的日子，月历翻过去并选中那天', async ({
  page,
}, testInfo) => {
  await prepareEditUser(page, testInfo, 19)
  await createEvent(page, { title: '翻月', date: '2026-12-24' })
  await gotoCalendar(page)
  await openDay(page, '2026-12-24')
  const sheet = await openEditRow(page, '翻月')
  await setDateField(page, sheet, '日期', '2027-01-15')
  await saveMain(sheet)
  await expect(sheet).toHaveCount(0)
  await expect(heading(page, '1月')).toBeVisible({ timeout: 5000 })
  await expect(cell(page, '2027-01-15').locator('.hd-bar')).toContainText('翻月')
  await expect(cell(page, '2027-01-15')).toHaveAttribute('data-selected', '')
})

test('21. 这次和以后回应丢了、内容没改再存：不重复建新段，newId 不变', async ({
  page,
}, testInfo) => {
  await prepareEditUser(page, testInfo, 20)
  await createEvent(page, {
    title: '分段',
    date: '2026-12-01',
    startTime: '18:00',
    endTime: '19:00',
    repeat: { type: 'weekly' },
  })
  await gotoCalendar(page)
  await openDay(page, '2026-12-15')
  const sheet = await openEditRow(page, '分段')
  await fillEventTitle(sheet, '改一半')
  const bodies: Array<Record<string, unknown>> = []
  let createdNewId = ''
  let lost = true
  await page.route('**/api/events/*', async (route) => {
    if (
      route.request().method() !== 'PATCH' ||
      route.request().url().includes('/completion')
    ) {
      await route.continue()
      return
    }
    bodies.push(route.request().postDataJSON() as Record<string, unknown>)
    const response = await route.fetch()
    const json = (await response.json()) as {
      newEvent?: { id: string }
    }
    if (lost && json.newEvent) {
      lost = false
      createdNewId = json.newEvent.id
      await route.fulfill({
        status: 502,
        contentType: 'application/json',
        body: '{"error":{"code":"INTERNAL","message":"坏了"}}',
      })
      return
    }
    await route.fulfill({ response })
  })
  await saveMain(sheet)
  const scope = dialog(page, '改哪几次？')
  await waitSheetIn(scope)
  await chooseRadio(scope, '改哪几次', '这次和以后')
  await scope.getByRole('button', { name: '保存', exact: true }).click()
  await expect(sheet.getByText('没存上，写的都还在，再点一次「保存」')).toBeVisible()
  await saveMain(sheet)
  const scope2 = dialog(page, '改哪几次？')
  await waitSheetIn(scope2)
  await chooseRadio(scope2, '改哪几次', '这次和以后')
  await scope2.getByRole('button', { name: '保存', exact: true }).click()
  await expect(sheet).toHaveCount(0, { timeout: 10000 })
  await page.unroute('**/api/events/*')
  expect(bodies).toHaveLength(2)
  expect(bodies[0]?.newId).toBe(bodies[1]?.newId)
  if (createdNewId) expect(bodies[1]?.newId).toBe(createdNewId)
  const { events } = await listAllEvents(page)
  expect(events).toHaveLength(2)
  await expect(cell(page, '2026-12-08').locator('.hd-bar')).toContainText('分段')
  await expect(cell(page, '2026-12-15').locator('.hd-bar')).toContainText('改一半')
  await expect(cell(page, '2026-12-22').locator('.hd-bar')).toContainText('改一半')
})

test('22. 这次和以后 alreadySaved 且用户又改了：对新的一段发全部，只多一条', async ({
  page,
}, testInfo) => {
  await prepareEditUser(page, testInfo, 21)
  await createEvent(page, {
    title: '分段二',
    date: '2026-12-01',
    startTime: '18:00',
    endTime: '19:00',
    repeat: { type: 'weekly' },
  })
  await gotoCalendar(page)
  await openDay(page, '2026-12-15')
  const sheet = await openEditRow(page, '分段二')
  await fillEventTitle(sheet, '改一半')
  let newEventId = ''
  let newEventUpdatedAt = ''
  let lost = true
  const requests: Array<{ url: string; body: Record<string, unknown> }> = []
  await page.route('**/api/events/*', async (route) => {
    if (
      route.request().method() !== 'PATCH' ||
      route.request().url().includes('/completion')
    ) {
      await route.continue()
      return
    }
    requests.push({
      url: route.request().url(),
      body: route.request().postDataJSON() as Record<string, unknown>,
    })
    const response = await route.fetch()
    if (lost) {
      const json = (await response.json()) as {
        newEvent?: { id: string; updatedAt: string }
      }
      if (json.newEvent) {
        lost = false
        newEventId = json.newEvent.id
        newEventUpdatedAt = json.newEvent.updatedAt
        await route.fulfill({
          status: 502,
          contentType: 'application/json',
          body: '{"error":{"code":"INTERNAL","message":"坏了"}}',
        })
        return
      }
    }
    await route.fulfill({ response })
  })
  await saveMain(sheet)
  let scope = dialog(page, '改哪几次？')
  await waitSheetIn(scope)
  await chooseRadio(scope, '改哪几次', '这次和以后')
  await scope.getByRole('button', { name: '保存', exact: true }).click()
  await expect(sheet.getByText('没存上，写的都还在，再点一次「保存」')).toBeVisible()
  await fillEventTitle(sheet, '再改一次')
  await saveMain(sheet)
  scope = dialog(page, '改哪几次？')
  await waitSheetIn(scope)
  await chooseRadio(scope, '改哪几次', '这次和以后')
  await scope.getByRole('button', { name: '保存', exact: true }).click()
  await expect(sheet).toHaveCount(0, { timeout: 10000 })
  await page.unroute('**/api/events/*')
  expect(requests).toHaveLength(3)
  const third = requests[2]
  expect(third?.url).toContain(`/api/events/${newEventId}`)
  expect(third?.body.scope).toBe('all')
  expect(third?.body.updatedAt).toBe(newEventUpdatedAt)
  expect(
    (third?.body.input as { title?: string } | undefined)?.title,
  ).toBe('再改一次')
  const { events } = await listAllEvents(page)
  expect(events).toHaveLength(2)
  await expect(cell(page, '2026-12-08').locator('.hd-bar')).toContainText(
    '分段二',
  )
  await expect(cell(page, '2026-12-15').locator('.hd-bar')).toContainText(
    '再改一次',
  )
  await expect(cell(page, '2026-12-29').locator('.hd-bar')).toContainText(
    '再改一次',
  )
})

test('23. 改日程弹窗最下面的删除走删除和撤销', async ({ page }, testInfo) => {
  await prepareEditUser(page, testInfo, 22)
  await createEvent(page, { title: '删它', date: '2026-12-24' })
  await gotoCalendar(page)
  await openDay(page, '2026-12-24')
  const sheet = await openEditRow(page, '删它')
  await sheet.getByRole('button', { name: '删除', exact: true }).click()
  await expect(sheet).toHaveCount(0)
  await expect(dayRow(page, '删它')).toHaveCount(0)
  await expect(undoToast(page)).toContainText('已删除')
  await undoToast(page).getByRole('button', { name: '撤销' }).click()
  await expect(dayRow(page, '删它')).toBeVisible()
})

test('24. 重复弹窗滚轮还在转时点确定，先收下滚轮的值', async ({
  page,
}, testInfo) => {
  await prepareEditUser(page, testInfo, 23)
  await gotoCalendar(page)
  const sheet = await openAdd(page)
  await fillEventTitle(sheet, '滚轮')
  await sheet.locator('button.hd-row').filter({ hasText: '更多选项' }).click()
  await sheet.locator('button.hd-row').filter({ hasText: '重复' }).click()
  const repeat = dialog(page, '重复')
  await waitSheetIn(repeat)
  await chooseRadio(repeat, '重复', '自定义')
  const wheel = repeat.getByRole('spinbutton', { name: '隔几' })
  await wheel.evaluate((element) => {
    const wheelElement = element as HTMLElement
    const cellHeight =
      wheelElement.firstElementChild?.getBoundingClientRect().height ?? 44
    wheelElement.scrollTop = 3 * cellHeight
    const dialogElement = wheelElement.closest('[role="dialog"]')
    const confirm = dialogElement?.querySelector('button.hd-btn--primary')
    ;(confirm as HTMLButtonElement | null)?.click()
  })
  await expect(repeat).toHaveCount(0)
  await expect(
    sheet.locator('.hd-row').filter({ hasText: '重复' }),
  ).toContainText('每 4 周（周四）')
})


test('25. E50：每次 22 日、12-22 挪到 23 日后只改成每 2 个月、选全部，别的还是 22 日', async ({
  page,
}, testInfo) => {
  await prepareEditUser(page, testInfo, 24)
  const id = await createEvent(page, {
    title: '每月二十二',
    date: '2026-01-22',
    startTime: '09:00',
    endTime: '10:00',
    repeat: { type: 'monthly' },
  })
  await patchOccurrenceViaApi(page, id, '2026-12-22', {
    date: '2026-12-23',
  })
  await gotoCalendar(page)
  await openDay(page, '2026-12-23')
  const sheet = await openEditRow(page, '每月二十二')
  await sheet.locator('button.hd-row').filter({ hasText: '重复' }).click()
  const repeat = dialog(page, '重复')
  await waitSheetIn(repeat)
  await chooseRadio(repeat, '重复', '自定义')
  await clickWheelValue(repeat.getByRole('spinbutton', { name: '单位' }), 3, 1)
  await expect(repeat.getByRole('status')).toContainText('每 2 个月（22日）')
  await repeat.getByRole('button', { name: '确定', exact: true }).click()
  await expect(repeat).toHaveCount(0)
  await saveMain(sheet)
  await saveScope(page, '全部')
  await expect(dialog(page, '改日程')).toHaveCount(0)
  await expect(cell(page, '2026-12-23').locator('.hd-bar')).toContainText('每月二十二')
  await expect(cell(page, '2026-12-22').locator('.hd-bar')).toHaveCount(0)
  const { events } = await listAllEvents(page)
  const saved = events.find((item) => item.id === id)
  expect(saved?.repeat).toMatchObject({
    type: 'custom',
    n: 2,
    unit: 'month',
    monthday: 22,
  })

  await closeDay(page, '2026-12-23')
  await dragMonth(page, 'left')
  await expect(heading(page, '1月')).toBeVisible({ timeout: 5000 })
  await waitPagerSettled(page)
  await dragMonth(page, 'left')
  await expect(heading(page, '2月')).toBeVisible({ timeout: 5000 })
  await waitPagerSettled(page)
  await expect(cell(page, '2027-02-22').locator('.hd-bar')).toContainText('每月二十二')
  await expect(cell(page, '2027-02-23').locator('.hd-bar')).toHaveCount(0)
})

test('26. E55：每年 12 月 28 日、一次挪到次年 1 月 2 日，点开只改标题能存上', async ({
  page,
}, testInfo) => {
  await prepareEditUser(page, testInfo, 25)
  const id = await createEvent(page, {
    title: '年度纪念',
    date: '2025-12-28',
    startTime: '09:00',
    endTime: '10:00',
    repeat: { type: 'yearly' },
  })
  await patchOccurrenceViaApi(page, id, '2026-12-28', {
    date: '2027-01-02',
  })
  await gotoCalendar(page)
  await dragMonth(page, 'left')
  await expect(heading(page, '1月')).toBeVisible({ timeout: 5000 })
  await waitPagerSettled(page)
  await openDayAfterSwipe(page, '2027-01-02')
  const sheet = await openEditRow(page, '年度纪念')
  await fillEventTitle(sheet, '年度纪念改')
  await saveMain(sheet)
  await saveScope(page, '全部')
  await expect(dialog(page, '改日程')).toHaveCount(0)
  await expect(dayRow(page, '年度纪念改')).toBeVisible()
  const { events, overrides } = await listAllEvents(page)
  const saved = events.find((item) => item.id === id)
  expect(saved?.title).toBe('年度纪念改')
  expect(saved?.rule).toMatchObject({ type: 'rrule' })
  expect(String(saved?.rule.rrule ?? '')).toContain('FREQ=YEARLY')
  expect(
    overrides.find(
      (override) =>
        override.eventId === id && override.occurrenceDate === '2026-12-28',
    )?.patch,
  ).toMatchObject({ date: '2027-01-02' })
})
