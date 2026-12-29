/// <reference lib="dom" />
import { expect, test, type Locator, type Page, type TestInfo } from '@playwright/test'
import { accountAt } from './accounts.ts'
import {
  createEvent,
  installClock,
  loginWith,
  openDay,
  resetCalendarData,
  undoToast,
} from './calendar-data-helpers.ts'
import {
  chooseRadio,
  clickWheelValue,
  dialog,
  dragSheetDown,
  fillEventTitle,
  listAllEvents,
  openEditRow,
  prepareEditUser,
  setDateField,
  setThemeBase,
  setTimeField,
  topAddButton,
  waitSheetIn,
} from './calendar-edit-helpers.ts'
import { clickNav, expectTodayPage } from './helpers.ts'

const FIXED = new Date('2026-12-28T14:00:00+08:00')
const DAILY_NOW = 366 * 1440 + 20 * 60

async function gotoCalendar(page: Page): Promise<void> {
  await page.goto('/calendar')
  await expect(
    page.getByRole('heading', { name: '12月', level: 1 }),
  ).toBeVisible({ timeout: 15000 })
}

async function openAdd(page: Page): Promise<Locator> {
  await topAddButton(page).click()
  const sheet = dialog(page, '添加日程')
  await waitSheetIn(sheet)
  return sheet
}

async function saveMain(sheet: Locator): Promise<void> {
  await sheet.getByRole('button', { name: '保存', exact: true }).click()
}

async function prepareTodayUser(
  page: Page,
  testInfo: TestInfo,
  slot: number,
  time: Date,
  options: { initScript?: () => void } = {},
): Promise<void> {
  const user = accountAt(testInfo, 'todayUsers', slot)
  if (options.initScript) await page.addInitScript(options.initScript)
  await installClock(page, time)
  await loginWith(page, user)
  await resetCalendarData(page)
}

function listSection(page: Page, title: string): Locator {
  return page
    .locator('section')
    .filter({
      has: page.getByRole('heading', { name: title, exact: true, level: 3 }),
    })
}

function row(scope: Locator, title: string): Locator {
  return scope.locator('.hd-row').filter({ hasText: title }).first()
}

function checkbox(scope: Locator, title: string): Locator {
  return scope.getByRole('checkbox', { name: `完成：${title}` })
}

function refreshButton(page: Page): Locator {
  return page.locator('.hd-topbar__tools button[aria-label="刷新"]')
}

async function waitCompletion(
  page: Page,
  action: () => Promise<void>,
): Promise<void> {
  const done = page.waitForResponse(
    (response) =>
      response.request().method() === 'PUT' &&
      response.url().includes('/completion') &&
      response.status() < 300,
  )
  await action()
  await done
}

function isDailyRequest(url: URL): boolean {
  return (
    url.pathname === '/api/events' && url.searchParams.get('daily') === '1'
  )
}

test('1. 加一条截止：开关和每天提醒弹窗、取消和下滑不改、关了再开还在、改日期和重复跟着变、切换不串、保存再打开不用展开更多选项', async ({
  page,
}, testInfo) => {
  await prepareEditUser(page, testInfo, 45, FIXED)
  await gotoCalendar(page)
  let sheet = await openAdd(page)
  await chooseRadio(sheet, '类型', '截止')
  await fillEventTitle(sheet, '交论文')
  await setDateField(page, sheet, '哪天截止', '2026-12-31')
  const dailySwitch = sheet.getByRole('switch', {
    name: '每天提醒，直到截止',
  })
  await expect(dailySwitch).toHaveAttribute('aria-checked', 'false')
  await expect(
    sheet.getByText('关着时，提前 1 天 20:00 提醒一次', { exact: true }),
  ).toBeVisible()
  await expect(
    sheet.locator('button.hd-row').filter({ hasText: '更多选项' }),
  ).toContainText('重复截止、分类、备注')

  await dailySwitch.click()
  await expect(dailySwitch).toHaveAttribute('aria-checked', 'true')
  let second = sheet
    .locator('button.hd-row')
    .filter({ hasText: '每天 20:00' })
  await expect(second).toContainText('从今天到 12月31日，共 4 条，勾了完成就停')

  await second.click()
  let daily = dialog(page, '每天提醒')
  await waitSheetIn(daily)
  await expect(
    daily.getByRole('button', { name: /^每天几点：/ }),
  ).toHaveAccessibleName('每天几点：20:00')
  await expect(
    daily.getByRole('radio', { name: '现在就开始' }),
  ).toHaveAttribute('aria-checked', 'true')
  await expect(daily.getByRole('status')).toHaveText(
    '从今天到 12月31日，共 4 条，勾了完成就停',
  )
  await expect(daily.getByText('微信里会看到', { exact: true })).toBeVisible()
  await expect(daily).toContainText('【小日子】📌 3 天后截止：交论文')
  await expect(
    daily.getByText('和别的提醒选同一个时间，会合成一条发，省条数', {
      exact: true,
    }),
  ).toBeVisible()

  // 取消不改
  await setTimeField(page, daily, '每天几点', 8, 30)
  await expect(daily.getByRole('status')).toHaveText(
    '从明天到 12月31日，共 3 条，勾了完成就停',
  )
  await daily.getByRole('button', { name: '取消', exact: true }).click()
  await expect(daily).toHaveCount(0)
  await expect(second).toContainText('从今天到 12月31日，共 4 条，勾了完成就停')

  // 下滑不改
  await second.click()
  daily = dialog(page, '每天提醒')
  await waitSheetIn(daily)
  await chooseRadio(daily, '从哪天开始', '提前 3 天')
  await dragSheetDown(page, daily)
  await expect(daily).toHaveCount(0)
  await expect(second).toContainText('从今天到 12月31日，共 4 条，勾了完成就停')

  // 确定才改：08:30、提前 3 天
  await second.click()
  daily = dialog(page, '每天提醒')
  await waitSheetIn(daily)
  await setTimeField(page, daily, '每天几点', 8, 30)
  await chooseRadio(daily, '从哪天开始', '提前 3 天')
  await expect(daily.getByRole('status')).toHaveText(
    '从明天到 12月31日，共 3 条，勾了完成就停',
  )
  await expect(daily).toContainText('【小日子】📌 2 天后截止：交论文')
  await daily.getByRole('button', { name: '确定', exact: true }).click()
  await expect(daily).toHaveCount(0)
  second = sheet
    .locator('button.hd-row')
    .filter({ hasText: '每天 08:30' })
  await expect(second).toContainText('从明天到 12月31日，共 3 条，勾了完成就停')

  // 关了再开，刚才选的都还在
  await dailySwitch.click()
  await expect(
    sheet.locator('button.hd-row').filter({ hasText: '每天 08:30' }),
  ).toHaveCount(0)
  await expect(
    sheet.getByText('关着时，提前 1 天 20:00 提醒一次', { exact: true }),
  ).toBeVisible()
  await dailySwitch.click()
  second = sheet
    .locator('button.hd-row')
    .filter({ hasText: '每天 08:30' })
  await expect(second).toContainText('从明天到 12月31日，共 3 条，勾了完成就停')

  // 改日期，小字跟着变
  await setDateField(page, sheet, '哪天截止', '2026-12-30')
  await expect(second).toContainText('从明天到 12月30日，共 2 条，勾了完成就停')
  await setDateField(page, sheet, '哪天截止', '2026-12-31')
  await expect(second).toContainText('从明天到 12月31日，共 3 条，勾了完成就停')

  // 改截止钟点，和每天钟点一样或更早时弹窗里接上那天不发
  await setTimeField(page, sheet, '几点截止', 8, 0)
  await expect(second).toContainText('从明天到 12月30日，共 2 条，勾了完成就停')
  await second.click()
  daily = dialog(page, '每天提醒')
  await waitSheetIn(daily)
  await expect(daily.getByRole('status')).toHaveText(
    '从明天到 12月30日，共 2 条，勾了完成就停。12月31日 08:00 就截止了，那天不发',
  )
  await daily.getByRole('button', { name: '取消', exact: true }).click()
  await expect(daily).toHaveCount(0)
  await setTimeField(page, sheet, '几点截止', 23, 59)
  await expect(second).toContainText('从明天到 12月31日，共 3 条，勾了完成就停')

  // 改重复，小字跟着变
  await sheet.locator('button.hd-row').filter({ hasText: '更多选项' }).click()
  await sheet.locator('button.hd-row').filter({ hasText: '重复截止' }).click()
  let repeat = dialog(page, '重复截止')
  await waitSheetIn(repeat)
  await chooseRadio(repeat, '重复', '每天')
  await expect(repeat.getByRole('status')).toHaveText(
    '12月31日截止一次，之后每天都有一个新的截止',
  )
  await repeat.getByRole('button', { name: '确定', exact: true }).click()
  await expect(repeat).toHaveCount(0)
  await expect(
    sheet.locator('button.hd-row').filter({ hasText: /^每天 08:30/ }),
  ).toContainText('每次截止前都这样提醒，勾了这次就停，等下一次')
  await sheet.locator('button.hd-row').filter({ hasText: '重复截止' }).click()
  repeat = dialog(page, '重复截止')
  await waitSheetIn(repeat)
  await chooseRadio(repeat, '重复', '不重复')
  await repeat.getByRole('button', { name: '确定', exact: true }).click()
  await expect(repeat).toHaveCount(0)
  await expect(
    sheet.locator('button.hd-row').filter({ hasText: /^每天 08:30/ }),
  ).toContainText('从明天到 12月31日，共 3 条，勾了完成就停')

  // 日程和截止来回切，两边提醒不串
  await chooseRadio(sheet, '类型', '日程')
  await expect(
    sheet.getByRole('switch', { name: '每天提醒，直到截止' }),
  ).toHaveCount(0)
  await chooseRadio(sheet, '类型', '截止')
  await expect(dailySwitch).toHaveAttribute('aria-checked', 'true')
  await expect(
    sheet.locator('button.hd-row').filter({ hasText: /^每天 08:30/ }),
  ).toContainText('从明天到 12月31日，共 3 条，勾了完成就停')

  await saveMain(sheet)
  await expect(sheet).toHaveCount(0)

  // 再打开：只开了每天提醒，不用展开更多选项；设置都在
  await openDay(page, '2026-12-31')
  sheet = await openEditRow(page, '交论文')
  await expect(
    sheet.locator('button.hd-row').filter({ hasText: '更多选项' }),
  ).toBeVisible()
  const reopenedSwitch = sheet.getByRole('switch', {
    name: '每天提醒，直到截止',
  })
  await expect(reopenedSwitch).toHaveAttribute('aria-checked', 'true')
  const reopenedRow = sheet
    .locator('button.hd-row')
    .filter({ hasText: '每天 08:30' })
  await expect(reopenedRow).toContainText(
    '从明天到 12月31日，共 3 条，勾了完成就停',
  )
  await reopenedRow.click()
  daily = dialog(page, '每天提醒')
  await waitSheetIn(daily)
  await expect(
    daily.getByRole('radio', { name: '提前 3 天' }),
  ).toHaveAttribute('aria-checked', 'true')
  await expect(
    daily.getByRole('button', { name: /^每天几点：/ }),
  ).toHaveAccessibleName('每天几点：08:30')
  await daily.getByRole('button', { name: '取消', exact: true }).click()
  await expect(daily).toHaveCount(0)

  // 关掉保存，再打开就是关着；关着时写「关着时…」
  await reopenedSwitch.click()
  await expect(
    sheet.locator('button.hd-row').filter({ hasText: '每天 08:30' }),
  ).toHaveCount(0)
  await saveMain(sheet)
  await expect(sheet).toHaveCount(0)
  await openDay(page, '2026-12-31')
  sheet = await openEditRow(page, '交论文')
  await expect(
    sheet.getByRole('switch', { name: '每天提醒，直到截止' }),
  ).toHaveAttribute('aria-checked', 'false')
  await expect(
    sheet.getByText('关着时，提前 1 天 20:00 提醒一次', { exact: true }),
  ).toBeVisible()
})

test('2. 重复截止：小字跟着变，「改成每天提醒」要再点保存才存', async ({
  page,
}, testInfo) => {
  await prepareEditUser(page, testInfo, 46, FIXED)
  await gotoCalendar(page)
  let sheet = await openAdd(page)
  await chooseRadio(sheet, '类型', '截止')
  await fillEventTitle(sheet, '重复交')
  await setDateField(page, sheet, '哪天截止', '2026-12-31')
  await sheet.locator('button.hd-row').filter({ hasText: '更多选项' }).click()
  await sheet.locator('button.hd-row').filter({ hasText: '重复截止' }).click()
  let repeat = dialog(page, '重复截止')
  await waitSheetIn(repeat)
  await expect(repeat.getByRole('status')).toHaveCount(0)
  await chooseRadio(repeat, '重复', '每天')
  await expect(repeat.getByRole('status')).toHaveText(
    '12月31日截止一次，之后每天都有一个新的截止',
  )
  await expect(
    repeat.getByText('只是想在 12月31日 之前，每天提醒你一次？', {
      exact: true,
    }),
  ).toBeVisible()
  await chooseRadio(repeat, '重复', '每周（周四）')
  await expect(repeat.getByRole('status')).toHaveText(
    '12月31日截止一次，之后每周（周四）都有一个新的截止',
  )
  await chooseRadio(repeat, '重复', '自定义')
  await clickWheelValue(
    repeat.getByRole('spinbutton', { name: '单位' }),
    1,
    1,
  )
  await expect(
    repeat.getByRole('button', { name: '改成每天提醒', exact: true }),
  ).toBeVisible()
  await chooseRadio(repeat, '重复', '每天')
  await repeat.getByRole('button', { name: '改成每天提醒', exact: true }).click()
  await expect(repeat).toHaveCount(0)
  await expect(sheet).toBeVisible()
  await expect(
    sheet.locator('.hd-row').filter({ hasText: '重复截止' }),
  ).toContainText('不重复')
  await expect(
    sheet.getByRole('switch', { name: '每天提醒，直到截止' }),
  ).toHaveAttribute('aria-checked', 'true')
  expect((await listAllEvents(page)).events).toHaveLength(0)

  // 不保存就关掉，不存
  await sheet.getByRole('button', { name: '取消', exact: true }).click()
  const leave = dialog(page, '写的不要了？')
  await expect(leave).toBeVisible()
  await leave.getByRole('button', { name: '不要了', exact: true }).click()
  await expect(sheet).toHaveCount(0)
  expect((await listAllEvents(page)).events).toHaveLength(0)

  // 再来一次，点保存才存
  sheet = await openAdd(page)
  await chooseRadio(sheet, '类型', '截止')
  await fillEventTitle(sheet, '重复交')
  await setDateField(page, sheet, '哪天截止', '2026-12-31')
  await sheet.locator('button.hd-row').filter({ hasText: '更多选项' }).click()
  await sheet.locator('button.hd-row').filter({ hasText: '重复截止' }).click()
  repeat = dialog(page, '重复截止')
  await waitSheetIn(repeat)
  await chooseRadio(repeat, '重复', '每天')
  await repeat.getByRole('button', { name: '改成每天提醒', exact: true }).click()
  await expect(repeat).toHaveCount(0)
  await saveMain(sheet)
  await expect(sheet).toHaveCount(0)
  const saved = (await listAllEvents(page)).events
  expect(saved).toHaveLength(1)
  expect(saved[0]).toMatchObject({
    title: '重复交',
    kind: 'deadline',
    repeat: { type: 'none' },
    remindMinutes: DAILY_NOW,
  })
  await page.reload()
  await gotoCalendar(page)
  await openDay(page, '2026-12-31')
  sheet = await openEditRow(page, '重复交')
  await expect(
    sheet.getByRole('switch', { name: '每天提醒，直到截止' }),
  ).toHaveAttribute('aria-checked', 'true')
  await expect(
    sheet.locator('button.hd-row').filter({ hasText: '每天 20:00' }),
  ).toContainText('从今天到 12月31日，共 4 条，勾了完成就停')
})

test('3. 重复截止只改这一次：每天提醒留在原处，没动它的别清掉', async ({
  page,
}, testInfo) => {
  await prepareEditUser(page, testInfo, 47, FIXED)
  const id = await createEvent(page, {
    title: '每周交',
    kind: 'deadline',
    date: '2026-12-03',
    startTime: '23:59',
    remindMinutes: DAILY_NOW,
    repeat: { type: 'weekly' },
  })
  await gotoCalendar(page)
  await openDay(page, '2026-12-17')
  let sheet = await openEditRow(page, '每周交')
  await expect(
    sheet.getByRole('switch', { name: '每天提醒，直到截止' }),
  ).toHaveAttribute('aria-checked', 'true')
  await fillEventTitle(sheet, '只改这次')
  await saveMain(sheet)
  const scope = dialog(page, '改哪几次？')
  await waitSheetIn(scope)
  await chooseRadio(scope, '改哪几次', '只这一次')
  await scope.getByRole('button', { name: '保存', exact: true }).click()
  await expect(scope).toHaveCount(0)
  await expect(sheet).toHaveCount(0)
  await expect
    .poll(async () => {
      const data = await listAllEvents(page)
      return {
        remind: data.events.find((item) => item.id === id)?.remindMinutes,
        override: data.overrides.find(
          (item) => item.eventId === id && item.occurrenceDate === '2026-12-17',
        )?.patch,
      }
    })
    .toEqual({
      remind: DAILY_NOW,
      override: { title: '只改这次' },
    })
  await page.reload()
  await gotoCalendar(page)
  await openDay(page, '2026-12-24')
  sheet = await openEditRow(page, '每周交')
  await expect(
    sheet.getByRole('switch', { name: '每天提醒，直到截止' }),
  ).toHaveAttribute('aria-checked', 'true')
  await expect(
    sheet.locator('button.hd-row').filter({ hasText: '每天 20:00' }),
  ).toContainText('每次截止前都这样提醒，勾了这次就停，等下一次')
})

test('4. 每天提醒的截止：断网重发和删除撤销后都留得住', async ({
  page,
}, testInfo) => {
  await prepareEditUser(page, testInfo, 48, FIXED)
  await gotoCalendar(page)
  let sheet = await openAdd(page)
  await chooseRadio(sheet, '类型', '截止')
  await fillEventTitle(sheet, '断网截止')
  await setDateField(page, sheet, '哪天截止', '2026-12-31')
  await sheet.getByRole('switch', { name: '每天提醒，直到截止' }).click()
  let failed = true
  await page.route('**/api/events', async (route) => {
    if (route.request().method() === 'POST' && failed) {
      failed = false
      await route.fulfill({
        status: 502,
        contentType: 'application/json',
        body: '{"error":{"code":"INTERNAL","message":"坏了"}}',
      })
      return
    }
    await route.continue()
  })
  await saveMain(sheet)
  await expect(
    sheet.getByText('没存上，写的都还在，再点一次「保存」'),
  ).toBeVisible()
  await page.unroute('**/api/events')
  await saveMain(sheet)
  await expect(sheet).toHaveCount(0, { timeout: 10000 })
  const event = (await listAllEvents(page)).events.find(
    (item) => item.title === '断网截止',
  )
  expect(event).toMatchObject({ remindMinutes: DAILY_NOW })
  await page.reload()
  await gotoCalendar(page)
  await openDay(page, '2026-12-31')
  sheet = await openEditRow(page, '断网截止')
  await expect(
    sheet.getByRole('switch', { name: '每天提醒，直到截止' }),
  ).toHaveAttribute('aria-checked', 'true')
  await sheet.getByRole('button', { name: '删除', exact: true }).click()
  await expect(sheet).toHaveCount(0)
  await expect(undoToast(page)).toContainText('已删除')
  await undoToast(page).getByRole('button', { name: '撤销' }).click()
  await expect
    .poll(async () => {
      const data = await listAllEvents(page)
      return data.events.find((item) => item.title === '断网截止')
        ?.remindMinutes
    })
    .toBe(DAILY_NOW)
  await expect
    .poll(async () => {
      const list = await page
        .locator('.hd-dayview .hd-row')
        .filter({ hasText: '断网截止' })
        .count()
      return list
    })
    .toBe(1)
})

test('5. 新弹窗 320 宽、125% 字号、夜间、键盘高度下按钮够得到，读屏和返回键照旧', async ({
  page,
}, testInfo) => {
  await prepareEditUser(page, testInfo, 49, FIXED)
  await setThemeBase(page, 'dark')
  await page.setViewportSize({ width: 320, height: 480 })
  await page.evaluate(() => {
    document.documentElement.style.fontSize = '125%'
  })
  await gotoCalendar(page)
  const sheet = await openAdd(page)
  await chooseRadio(sheet, '类型', '截止')
  await fillEventTitle(sheet, '窄屏截止')
  const dailySwitch = sheet.getByRole('switch', {
    name: '每天提醒，直到截止',
  })
  await dailySwitch.click()
  await sheet
    .locator('button.hd-row')
    .filter({ hasText: '每天 20:00' })
    .click()
  const daily = dialog(page, '每天提醒')
  await waitSheetIn(daily)
  await expect(daily).toHaveAttribute('role', 'dialog')
  await expect(daily.getByRole('radiogroup', { name: '从哪天开始' })).toBeVisible()
  const buttons = daily.getByRole('button', { name: /^(取消|确定)$/ })
  await expect(buttons).toHaveCount(2)
  for (let index = 0; index < 2; index += 1) {
    const box = await buttons.nth(index).boundingBox()
    expect(box).not.toBeNull()
    expect(box!.y).toBeGreaterThanOrEqual(0)
    expect(box!.y + box!.height).toBeLessThanOrEqual(480)
  }
  const overflow = await daily.evaluate((element) => ({
    scrollWidth: element.scrollWidth,
    clientWidth: element.clientWidth,
  }))
  expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.clientWidth)
  // 系统返回先关这一层，下面的改日程还在
  await page.goBack()
  await expect(daily).toHaveCount(0)
  await expect(sheet).toBeVisible()
  await sheet.locator('button.hd-row').filter({ hasText: '更多选项' }).click()
  await sheet.locator('button.hd-row').filter({ hasText: '重复截止' }).click()
  const repeat = dialog(page, '重复截止')
  await waitSheetIn(repeat)
  const repeatOverflow = await repeat.evaluate((element) => ({
    scrollWidth: element.scrollWidth,
    clientWidth: element.clientWidth,
  }))
  expect(repeatOverflow.scrollWidth).toBeLessThanOrEqual(
    repeatOverflow.clientWidth,
  )
  await page.keyboard.press('Escape')
  await expect(repeat).toHaveCount(0)
  await expect(sheet).toBeVisible()
})

test('6. 今天页：每天提醒的截止排在今天后面、去重、首页只多一个请求、勾了留着刷新收走、取消勾选改日期删除撤销马上对', async ({
  page,
}, testInfo) => {
  await prepareTodayUser(page, testInfo, 56, FIXED)
  await createEvent(page, {
    title: '今天的事',
    date: '2026-12-28',
    startTime: '09:00',
    endTime: '10:00',
  })
  await createEvent(page, {
    title: '今天到期',
    kind: 'deadline',
    date: '2026-12-28',
    startTime: '23:59',
    remindMinutes: DAILY_NOW,
  })
  await createEvent(page, {
    title: '每日截止',
    kind: 'deadline',
    date: '2027-01-01',
    startTime: '23:59',
    remindMinutes: DAILY_NOW,
  })
  await createEvent(page, {
    title: '删除我',
    kind: 'deadline',
    date: '2027-01-04',
    startTime: '12:00',
    remindMinutes: DAILY_NOW,
  })
  await createEvent(page, {
    title: '后一条',
    kind: 'deadline',
    date: '2027-01-05',
    startTime: '12:00',
    remindMinutes: DAILY_NOW,
  })
  await createEvent(page, {
    title: '不开每天',
    kind: 'deadline',
    date: '2027-01-03',
    startTime: '12:00',
  })
  await createEvent(page, {
    title: '还没开始',
    kind: 'deadline',
    date: '2027-01-20',
    startTime: '12:00',
    remindMinutes: 7 * 1440 + 20 * 60,
  })
  const requests: URL[] = []
  page.on('request', (request) => {
    if (request.method() !== 'GET') return
    const url = new URL(request.url())
    if (url.pathname === '/api/events') requests.push(url)
  })
  await page.goto('/')
  await expectTodayPage(page)
  const schedule = listSection(page, '日程')
  await expect(row(schedule, '每日截止')).toBeVisible()
  // 首页只多一个 daily=1 请求
  expect(requests).toHaveLength(2)
  expect(requests.filter(isDailyRequest)).toHaveLength(1)
  expect(
    requests.some(
      (url) =>
        isDailyRequest(url) &&
        url.searchParams.get('from') === '2026-12-28' &&
        url.searchParams.get('to') === '2027-12-29',
    ),
  ).toBe(true)

  // 今天到期的只出现一次，每天提醒的截止排在今天的后面、按日期先后
  await expect(row(schedule, '今天到期')).toHaveCount(1)
  await expect(row(schedule, '不开每天')).toHaveCount(0)
  await expect(row(schedule, '还没开始')).toHaveCount(0)
  await expect
    .poll(() =>
      schedule.locator('.hd-row .hd-row__title').allTextContents(),
    )
    .toEqual(['今天的事', '今天到期', '每日截止', '删除我', '后一条'])
  await expect(row(schedule, '每日截止')).toContainText('4 天后')
  await expect(row(schedule, '每日截止')).toContainText('1月1日 23:59')
  await expect(row(schedule, '每日截止')).toContainText('截止')
  await expect(row(schedule, '后一条')).toContainText('8 天后')
  await expect(row(schedule, '后一条')).toContainText('1月5日 12:00')
  await expect(row(schedule, '今天到期')).toContainText('今天截止')

  // 默认收成一行：勾了先划掉，等 1.3 秒再收进「做完的 1 个」
  await waitCompletion(page, () =>
    checkbox(schedule, '每日截止').click(),
  )
  await expect(row(schedule, '每日截止')).toHaveAttribute('data-done', '')
  await expect(checkbox(schedule, '每日截止')).toBeChecked()
  await expect(
    schedule.getByRole('button', { name: '做完的 1 个' }),
  ).toHaveCount(0)
  await page.clock.fastForward(1300)
  const fold = schedule.getByRole('button', { name: '做完的 1 个' })
  await expect(fold).toBeVisible()
  await expect(row(schedule, '每日截止')).toHaveCount(0)
  await fold.click()
  await expect(row(schedule, '每日截止')).toHaveAttribute('data-done', '')
  // 取消勾选：等 1.3 秒回到原来的位置
  await waitCompletion(page, () =>
    checkbox(schedule, '每日截止').click(),
  )
  await expect(row(schedule, '每日截止')).not.toHaveAttribute('data-done', '')
  await expect(checkbox(schedule, '每日截止')).not.toBeChecked()
  await page.clock.fastForward(1300)
  await expect(fold).toHaveCount(0)
  await expect(row(schedule, '每日截止')).toBeVisible()
  await waitCompletion(page, () =>
    checkbox(schedule, '每日截止').click(),
  )
  await expect(row(schedule, '每日截止')).toHaveAttribute('data-done', '')
  // 点刷新才收走
  await refreshButton(page).click()
  await expect(row(schedule, '每日截止')).toHaveCount(0)

  // 改日期马上对
  await row(schedule, '后一条')
    .getByRole('button', { name: '后一条，点开修改' })
    .click()
  let sheet = dialog(page, '改日程')
  await waitSheetIn(sheet)
  await setDateField(page, sheet, '哪天截止', '2027-01-06')
  await saveMain(sheet)
  await expect(sheet).toHaveCount(0)
  await expect(row(schedule, '后一条')).toContainText('9 天后')
  await expect(row(schedule, '后一条')).toContainText('1月6日 12:00')

  // 删除、撤销马上对
  await row(schedule, '删除我')
    .getByRole('button', { name: '删除我，点开修改' })
    .click()
  sheet = dialog(page, '改日程')
  await waitSheetIn(sheet)
  await sheet.getByRole('button', { name: '删除', exact: true }).click()
  await expect(sheet).toHaveCount(0)
  await expect(row(schedule, '删除我')).toHaveCount(0)
  await expect(undoToast(page)).toContainText('已删除')
  await undoToast(page).getByRole('button', { name: '撤销' }).click()
  await expect(row(schedule, '删除我')).toBeVisible()

  // 勾了后离开这一页再回来收走
  await waitCompletion(page, () =>
    checkbox(schedule, '后一条').click(),
  )
  await expect(row(schedule, '后一条')).toHaveAttribute('data-done', '')
  await clickNav(page, '日历')
  await expect(
    page.getByRole('heading', { name: '12月', level: 1 }),
  ).toBeVisible({ timeout: 15000 })
  await clickNav(page, '今天')
  await expectTodayPage(page)
  const again = listSection(page, '日程')
  await expect(row(again, '后一条')).toHaveCount(0)
})

test('7. 今天页：daily=1 拿不到今天照常显示；断网看上次看过的', async ({
  page,
}, testInfo) => {
  await prepareTodayUser(page, testInfo, 57, FIXED)
  await createEvent(page, {
    title: '今天还在',
    date: '2026-12-28',
    startTime: '09:00',
    endTime: '10:00',
  })
  await createEvent(page, {
    title: '每日截止',
    kind: 'deadline',
    date: '2027-01-01',
    startTime: '23:59',
    remindMinutes: DAILY_NOW,
  })
  await page.route('**/api/events**', async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    if (
      request.method() === 'GET' &&
      isDailyRequest(url)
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
  await page.goto('/')
  await expectTodayPage(page)
  const schedule = listSection(page, '日程')
  await expect(row(schedule, '今天还在')).toBeVisible()
  await expect(row(schedule, '每日截止')).toHaveCount(0)
  await expect(page.getByText('安排没加载出来', { exact: true })).toHaveCount(0)
  await page.unroute('**/api/events**')
  await refreshButton(page).click()
  await expect(row(schedule, '每日截止')).toBeVisible()

  // 断网时切回来照常显示上次看过的
  await clickNav(page, '日历')
  await expect(
    page.getByRole('heading', { name: '12月', level: 1 }),
  ).toBeVisible({ timeout: 15000 })
  await page.context().setOffline(true)
  await exitOffline(page)
  await clickNav(page, '今天')
  await expectTodayPage(page)
  await expect(row(schedule, '今天还在')).toBeVisible()
  await expect(row(schedule, '每日截止')).toBeVisible()
  await expect(checkbox(schedule, '每日截止')).toBeDisabled()
  await page.context().setOffline(false)
  await expect(page.locator('.hd-offline')).toHaveCount(0)
  await expect(checkbox(schedule, '每日截止')).toBeEnabled()
})

async function exitOffline(page: Page): Promise<void> {
  await expect(page.locator('.hd-offline')).toContainText(
    '网络已断开，暂时不能修改',
  )
}

test('8. 今天页：过零点换天，到了截止那天和平常的截止一样；换时区重算', async ({
  page,
}, testInfo) => {
  await prepareTodayUser(
    page,
    testInfo,
    58,
    new Date('2026-12-28T23:59:30+08:00'),
    {
      initScript: () => {
        const original = Intl.DateTimeFormat.prototype.resolvedOptions
        ;(
          window as unknown as {
            __originalRO?: () => Intl.ResolvedDateTimeFormatOptions
          }
        ).__originalRO = original
        Intl.DateTimeFormat.prototype.resolvedOptions = function (
          this: Intl.DateTimeFormat,
        ): Intl.ResolvedDateTimeFormatOptions {
          const result = original.call(this)
          const fake = (window as unknown as { __fakeTz?: string }).__fakeTz
          return fake ? { ...result, timeZone: fake } : result
        }
      },
    },
  )
  await createEvent(page, {
    title: '每日截止',
    kind: 'deadline',
    date: '2027-01-01',
    startTime: '23:59',
    remindMinutes: DAILY_NOW,
  })
  await createEvent(page, {
    title: '明天截止',
    kind: 'deadline',
    date: '2026-12-29',
    startTime: '23:59',
    remindMinutes: DAILY_NOW,
  })
  await page.goto('/')
  await expectTodayPage(page)
  let schedule = listSection(page, '日程')
  await expect(row(schedule, '每日截止')).toContainText('4 天后')
  await expect(row(schedule, '明天截止')).toContainText('明天')
  await expect(row(schedule, '明天截止')).toContainText('截止')

  // 过当地零点：到了截止那天就和平常的截止一样，只出现一次
  await page.clock.setFixedTime(new Date('2026-12-29T00:00:30+08:00'))
  await page.evaluate(() => {
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await expect(
    page.locator('.hd-topbar__titles .hd-text-sub'),
  ).toContainText('12月29日')
  schedule = listSection(page, '日程')
  await expect(row(schedule, '每日截止')).toContainText('3 天后')
  await expect(row(schedule, '明天截止')).toHaveCount(1)
  await expect(row(schedule, '明天截止')).toContainText('今天截止')
  await expect(row(schedule, '明天截止')).toContainText('23:59')

  // 换时区：上海 12 月 29 日晚上，换到 +14 时区当地已经是 12 月 30 日，按新时区重算
  await page.clock.setFixedTime(new Date('2026-12-29T20:00:00+08:00'))
  await page.evaluate(() => {
    ;(window as unknown as { __fakeTz?: string }).__fakeTz =
      'Pacific/Kiritimati'
    window.dispatchEvent(new Event('focus'))
  })
  await expect(
    page.locator('.hd-topbar__titles .hd-text-sub'),
  ).toContainText('12月30日')
  schedule = listSection(page, '日程')
  await expect(row(schedule, '每日截止')).toContainText('2 天后')
  await expect(row(schedule, '明天截止')).toHaveCount(0)

  // 恢复 UTC+8 继续测试也不留问题
  await page.evaluate(() => {
    const win = window as unknown as { __fakeTz?: string }
    delete win.__fakeTz
    window.dispatchEvent(new Event('focus'))
  })
  await expect(
    page.locator('.hd-topbar__titles .hd-text-sub'),
  ).toContainText('12月29日')
})

test('每天提醒里「微信里会看到」照用户写的文字显示，不再多加开头', async ({
  page,
}, testInfo) => {
  await prepareEditUser(page, testInfo, 50, FIXED)
  const patchStatus = await page.evaluate(async () => {
    const res = await fetch('/api/prefs', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        notify: {
          deadline: {
            enabled: true,
            daysBefore: 1,
            time: '20:00',
            text: '记得{几天后}：{名字}',
            full: true,
          },
        },
      }),
    })
    return res.status
  })
  expect(patchStatus).toBe(200)
  await page.reload()
  await gotoCalendar(page)
  const sheet = await openAdd(page)
  await chooseRadio(sheet, '类型', '截止')
  await fillEventTitle(sheet, '交论文')
  await setDateField(page, sheet, '哪天截止', '2026-12-31')
  await sheet.getByRole('switch', { name: '每天提醒，直到截止' }).click()
  await sheet
    .locator('button.hd-row')
    .filter({ hasText: '每天 20:00' })
    .click()
  const daily = dialog(page, '每天提醒')
  await waitSheetIn(daily)
  const preview = daily.locator('.hd-card p.hd-text-body')
  await expect(preview).toHaveText('记得3 天后：交论文')
  await expect(preview).not.toContainText('【小日子】')
})
