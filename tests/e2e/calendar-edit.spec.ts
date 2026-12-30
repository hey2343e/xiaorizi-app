/// <reference lib="dom" />
import { expect, test, type Locator, type Page } from '@playwright/test'
import {
  clickNav,
  createFakePrefs,
  mockCalendarApi,
  mockPrefsApi,
} from './helpers.ts'
import {
  cell,
  closeDay,
  completeOccurrence,
  createEvent,
  dayCard,
  dayRow,
  dragMonth,
  heading,
  installClock,
  openDay,
  patchOccurrenceTitle,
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
  prepareExtraEditUser,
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

/** 新补的「刚打开日历按住农历小字」用例用假账号，推迟第一批日程数据到达。 */
async function prepareMockCalendarWithHeldEvents(
  page: Page,
): Promise<{ release: () => void; started: Promise<void> }> {
  const fake = createFakePrefs()
  await mockPrefsApi(page, fake)
  await mockCalendarApi(page, {
    events: [
      {
        id: 'arrived-event',
        kind: 'event',
        title: '数据到了',
        date: '2026-12-24',
        startTime: '09:00',
        endTime: '10:00',
      },
    ],
  })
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
  let release = (): void => undefined
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  let markStarted = (): void => undefined
  const started = new Promise<void>((resolve) => {
    markStarted = resolve
  })
  await page.route(
    (url) => url.pathname === '/api/events',
    async (route) => {
      if (route.request().method() !== 'GET') {
        await route.fallback()
        return
      }
      markStarted()
      await gate
      await route.fallback()
    },
  )
  await installClock(page, new Date('2026-12-24T09:00:00+08:00'))
  await page.goto('/calendar')
  await expect(heading(page, '12月')).toBeVisible({ timeout: 15000 })
  return { release, started }
}

/** 等返回层把多余的备用历史记录退干净（回到基础记录）再按下一次返回。 */
async function waitHistoryBase(page: Page): Promise<void> {
  await expect
    .poll(() =>
      page.evaluate(() => {
        const state = window.history.state as Record<string, unknown> | null
        return (
          state === null ||
          typeof state !== 'object' ||
          !('__hdBackGuard' in state)
        )
      }),
    )
    .toBe(true)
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

/**
 * 等日历自己把选中日期和展开日期挪到位：
 * 保存改日期后页面会异步把选中切到新日期并收起旧日期，
 * 连续两次读到同样的状态才继续，避免拿着转瞬即逝的展开日期去点。
 */
async function waitDayStateStable(page: Page): Promise<void> {
  let previous = ''
  await expect
    .poll(async () => {
      const state = await page.locator('.hd-cal').evaluate((root) => {
        const selected =
          root
            .querySelector('.hd-page[data-at] .hd-cell[data-selected]')
            ?.getAttribute('data-date') ?? ''
        const expanded = Array.from(
          root.querySelectorAll(
            '.hd-page[data-at] .hd-cell[aria-expanded="true"]',
          ),
          (element) => element.getAttribute('data-date') ?? '',
        ).join(',')
        return `${selected}|${expanded}`
      })
      const stable = state === previous
      previous = state
      return stable
    })
    .toBe(true)
}

async function showDay(page: Page, date: string): Promise<void> {
  await waitDayStateStable(page)
  if ((await cell(page, date).getAttribute('aria-expanded')) === 'true') {
    await waitDaySettled(page)
    return
  }
  const expanded = page.locator(
    '.hd-cal .hd-page[data-at] .hd-cell[aria-expanded="true"]',
  )
  const openDate = await page.locator('.hd-cal').evaluate((root) => {
    return (
      root
        .querySelector('.hd-page[data-at] .hd-cell[aria-expanded="true"]')
        ?.getAttribute('data-date') ?? null
    )
  })
  if (openDate !== null) {
    const openCell = page.locator(
      `.hd-cal .hd-page[data-at="now"] .hd-cell[data-date="${openDate}"]`,
    )
    // 只在它确实还开着时同步点一下；如果刚好被页面自己收起，不会再把它点开。
    await openCell.evaluate((element) => {
      if (element.getAttribute('aria-expanded') === 'true') {
        ;(element as HTMLElement).click()
      }
    })
    await expect(expanded).toHaveCount(0)
  }
  await openDay(page, date)
}

test('1. 从右上角 + 三步添加日程：月历马上看到、颜色对、刷新还在', async ({
  page,
}, testInfo) => {
  await prepareEditUser(page, testInfo, 0)
  await gotoCalendar(page)
  const sheet = await openAdd(page)
  const titleInput = sheet.getByLabel('标题', { exact: true })
  await expect(titleInput).not.toBeFocused()
  await titleInput.focus()
  await titleInput.blur()
  await expect(sheet.getByText('写个标题吧')).toHaveCount(0)
  await saveMain(sheet)
  await expect(sheet.getByText('写个标题吧')).toBeVisible()
  await fillEventTitle(sheet, '开会')
  await expect(sheet.getByText('写个标题吧')).toHaveCount(0)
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

  // 输入法：标题点「完成」只收键盘，不保存、不关弹窗、不改内容；拼音选字时不能收。
  let eventPosts = 0
  page.on('request', (request) => {
    if (
      request.method() === 'POST' &&
      new URL(request.url()).pathname === '/api/events'
    ) {
      eventPosts += 1
    }
  })
  const imeSheet = await openAdd(page)
  const imeTitle = imeSheet.getByLabel('标题', { exact: true })
  await imeTitle.fill('输入法')
  await imeTitle.focus()
  await imeTitle.evaluate((input) => {
    input.dispatchEvent(
      new CompositionEvent('compositionstart', { bubbles: true }),
    )
    input.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'Enter',
        bubbles: true,
        cancelable: true,
        isComposing: true,
      }),
    )
    input.dispatchEvent(
      new CompositionEvent('compositionend', { bubbles: true }),
    )
  })
  await expect(imeTitle).toBeFocused()
  await expect(imeTitle).toHaveValue('输入法')
  await imeTitle.evaluate((input) => {
    const event = new KeyboardEvent('keydown', {
      key: 'Enter',
      bubbles: true,
      cancelable: true,
    })
    Object.defineProperty(event, 'keyCode', { value: 229 })
    input.dispatchEvent(event)
  })
  await expect(imeTitle).toBeFocused()
  await imeTitle.press('Enter')
  await expect(imeTitle).not.toBeFocused()
  await expect(imeTitle).toHaveValue('输入法')
  await expect(imeSheet).toBeVisible()
  await expect(page.getByRole('dialog')).toHaveCount(1)
  expect(eventPosts).toBe(0)

  // 点标题、标签旁边空白收键盘，弹窗不关。
  await imeTitle.focus()
  await imeSheet.locator('.hd-text-title').click()
  await expect(imeTitle).not.toBeFocused()
  await expect(imeSheet).toBeVisible()
  await imeTitle.focus()
  const imeSheetBox = await imeSheet.boundingBox()
  expect(imeSheetBox).not.toBeNull()
  await imeSheet
    .locator('.hd-sheet__head')
    .click({ position: { x: 6, y: 6 } })
  await expect(imeTitle).not.toBeFocused()
  await expect(imeSheet).toBeVisible()

  // 上下滑动、横向拖动不算点，不收起键盘。
  await imeTitle.focus()
  const imeHeadBox = await imeSheet.locator('.hd-sheet__head').boundingBox()
  expect(imeHeadBox).not.toBeNull()
  await page.mouse.move(
    imeHeadBox!.x + imeHeadBox!.width / 2,
    imeHeadBox!.y + imeHeadBox!.height / 2,
  )
  await page.mouse.down()
  await page.mouse.move(
    imeHeadBox!.x + imeHeadBox!.width / 2 - 40,
    imeHeadBox!.y + imeHeadBox!.height / 2 + 20,
    { steps: 5 },
  )
  await page.mouse.up()
  await expect(imeTitle).toBeFocused()
  await expect(imeSheet).toBeVisible()

  // 按住超过 500 毫秒再松手算长按，不收起键盘。
  await imeTitle.focus()
  const longPressPoint = {
    x: imeHeadBox!.x + 6,
    y: imeHeadBox!.y + 6,
  }
  await page.mouse.move(longPressPoint.x, longPressPoint.y)
  await page.mouse.down()
  await page.clock.runFor(700)
  await page.mouse.up()
  await expect(imeTitle).toBeFocused()
  await expect(imeSheet).toBeVisible()

  // 按住时弹出过系统菜单，松手也不算点。
  await imeTitle.focus()
  await page.mouse.move(longPressPoint.x, longPressPoint.y)
  await page.mouse.down()
  await page.clock.runFor(100)
  await page.evaluate(({ x, y }) => {
    const element = document.elementFromPoint(x, y)
    element?.dispatchEvent(
      new MouseEvent('contextmenu', {
        bubbles: true,
        cancelable: true,
        clientX: x,
        clientY: y,
      }),
    )
  }, longPressPoint)
  await page.mouse.up()
  await expect(imeTitle).toBeFocused()
  await expect(imeSheet).toBeVisible()

  // 按住期间选中过文字，松手也不算点。
  await imeTitle.focus()
  await page.mouse.move(longPressPoint.x, longPressPoint.y)
  await page.mouse.down()
  await page.evaluate(() => {
    const title = document.querySelector('.hd-text-title')
    const text = title?.firstChild
    if (text) {
      title?.dispatchEvent(
        new Event('selectstart', { bubbles: true, cancelable: true }),
      )
      const range = document.createRange()
      range.selectNodeContents(text)
      const selection = window.getSelection()
      selection?.removeAllRanges()
      selection?.addRange(range)
    }
  })
  await page.evaluate(() => {
    window.getSelection()?.removeAllRanges()
  })
  await page.mouse.up()
  await expect(imeTitle).toBeFocused()
  await expect(imeSheet).toBeVisible()

  // 多行备注：回车换行，点空白收键盘；焦点直接点到另一个输入框只点一次。
  await imeSheet.locator('button.hd-row').filter({ hasText: '更多选项' }).click()
  const noteInput = imeSheet.getByLabel('备注', { exact: true })
  await imeTitle.focus()
  await noteInput.click()
  await expect(noteInput).toBeFocused()
  await expect(imeTitle).not.toBeFocused()
  await page.keyboard.type('第一行')
  await page.keyboard.press('Enter')
  await page.keyboard.type('第二行')
  await expect(noteInput).toHaveValue('第一行\n第二行')
  await expect(noteInput).toBeFocused()
  await imeSheet.locator('.hd-text-title').click()
  await expect(noteInput).not.toBeFocused()
  await expect(imeSheet).toBeVisible()
  await expect(page.getByRole('dialog', { name: '写的不要了？' })).toHaveCount(0)

  // 点选项、开关、按钮一次就中：点「全天」一次、点「保存」一次。
  await imeTitle.focus()
  const allDaySwitch = imeSheet.getByRole('switch', { name: '全天' })
  await allDaySwitch.click()
  await expect(allDaySwitch).toHaveAttribute('aria-checked', 'true')
  await expect(imeSheet).toBeVisible()
  await imeTitle.focus()
  await imeSheet.getByRole('button', { name: '保存', exact: true }).click()
  await expect(imeSheet).toHaveCount(0)
  expect(eventPosts).toBe(1)
  await expect(
    cell(page, '2026-12-24').locator('.hd-bar').filter({ hasText: '输入法' }),
  ).toHaveCount(1)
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
  await createEvent(page, {
    title: '周会丁',
    date: '2026-12-02',
    startTime: '20:00',
    endTime: '21:00',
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

  await closeDay(page, '2026-12-17')
  await openDay(page, '2026-12-09')
  sheet = await openEditRow(page, '周会丁')
  await sheet.locator('button.hd-row').filter({ hasText: '重复' }).click()
  const repeat = dialog(page, '重复')
  await waitSheetIn(repeat)
  await chooseRadio(repeat, '重复', '每天')
  await repeat.getByRole('button', { name: '确定', exact: true }).click()
  await expect(repeat).toHaveCount(0)
  await expect(
    sheet.locator('.hd-row').filter({ hasText: '重复' }),
  ).toContainText('每天')
  await saveMain(sheet)
  scope = dialog(page, '改哪几次？')
  await waitSheetIn(scope)
  await expect(scope.getByRole('radio', { name: '只这一次' })).toHaveCount(0)
  await expect(
    scope.getByRole('radio', { name: '这次和以后' }),
  ).toHaveAttribute('aria-checked', 'true')
  await expect(scope.getByRole('status')).toHaveText(
    '从 12月9日 起都改，之前的不动',
  )
  await saveScope(page, '这次和以后')
  await expect(sheet).toHaveCount(0)
  await expect(eventBar(page, '2026-12-10', '周会丁')).toBeVisible()
  await expect(eventBar(page, '2026-12-07', '周会丁')).toHaveCount(0)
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
  await setDateField(page, sheet, '日期', '2026-03-30')
  await expect(
    sheet.locator('.hd-row').filter({ hasText: '重复' }),
  ).toContainText('每 2 个月（30日）')
  await setDateField(page, sheet, '日期', '2026-02-28')
  await expect(
    sheet.locator('.hd-row').filter({ hasText: '重复' }),
  ).toContainText('每 2 个月（31日）')
  await expect(
    sheet.locator('.hd-row').filter({ hasText: '重复' }),
  ).not.toContainText('每 2 个月（28日）')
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
  expect(ids).toHaveLength(1)
  all = await listAllEvents(page)
  expect(all.events.filter((item) => item.title === '丢了回应')).toHaveLength(1)

  sheet = await openAdd(page)
  await fillEventTitle(sheet, '新建被改')
  await page.route('**/api/events', async (route) => {
    if (route.request().method() !== 'POST') {
      await route.continue()
      return
    }
    await route.fetch()
    await route.fulfill({
      status: 502,
      contentType: 'application/json',
      body: '{"error":{"code":"INTERNAL","message":"坏了"}}',
    })
  })
  await saveMain(sheet)
  await expect(sheet.getByText('没存上，写的都还在，再点一次「保存」')).toBeVisible()
  await page.unroute('**/api/events')
  const created = (await listAllEvents(page)).events.find(
    (item) => item.title === '新建被改',
  )
  expect(created).toBeDefined()
  if (!created) throw new Error('新建的日程没存上')
  await patchEventAllViaApi(page, created.id, { note: '另一台手机的备注' })
  await saveMain(sheet)
  await expect(
    sheet.getByText('这条安排已经变了，刷新一下再改'),
  ).toBeVisible()
  await expect(
    sheet.getByRole('button', { name: '保存', exact: true }),
  ).toBeDisabled()
  await expect(sheet.getByLabel('标题', { exact: true })).toHaveValue('新建被改')
  const afterOther = (await listAllEvents(page)).events.filter(
    (item) => item.title === '新建被改',
  )
  expect(afterOther).toHaveLength(1)
  expect(afterOther[0]?.note).toBe('另一台手机的备注')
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

test('12. 别的手机先改过：报这条安排已经变了，内容还在、保存不能点、关掉再开是新的', async ({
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
  await expect(
    sheet.getByRole('button', { name: '保存', exact: true }),
  ).toBeDisabled()
  await sheet.getByRole('button', { name: '取消', exact: true }).click()
  let leave = dialog(page, '改的不要了？')
  await expect(leave).toBeVisible()
  await leave.getByRole('button', { name: '接着写', exact: true }).click()
  await expect(sheet).toBeVisible()
  await sheet.getByRole('button', { name: '取消', exact: true }).click()
  leave = dialog(page, '改的不要了？')
  await expect(leave).toBeVisible()
  await leave.getByRole('button', { name: '不要了', exact: true }).click()
  await expect(sheet).toHaveCount(0)
  await expect(dayRow(page, '别的手机')).toBeVisible()
  await expect(dayRow(page, '我的标题')).toHaveCount(0)
  const reopened = await openEditRow(page, '别的手机')
  await expect(reopened.getByLabel('标题', { exact: true })).toHaveValue(
    '别的手机',
  )
  await reopened.getByRole('button', { name: '取消', exact: true }).click()
  await expect(reopened).toHaveCount(0)

  const weeklyId = await createEvent(page, {
    title: '周会冲突',
    date: '2026-12-01',
    startTime: '18:00',
    endTime: '19:00',
    repeat: { type: 'weekly' },
  })
  await page.reload()
  await expect(heading(page, '12月')).toBeVisible({ timeout: 15000 })
  await openDay(page, '2026-12-15')
  const weeklySheet = await openEditRow(page, '周会冲突')
  await fillEventTitle(weeklySheet, '周会冲突改')
  await completeOccurrence(page, weeklyId, '2026-12-08')
  await saveMain(weeklySheet)
  await saveScope(page, '全部')
  await expect(weeklySheet).toHaveCount(0, { timeout: 10000 })
  const weeklyAfter = await listAllEvents(page)
  expect(weeklyAfter.events.find((item) => item.id === weeklyId)?.title).toBe(
    '周会冲突改',
  )
  expect(
    weeklyAfter.overrides.some(
      (item) =>
        item.eventId === weeklyId &&
        item.occurrenceDate === '2026-12-08' &&
        item.completedAt !== null,
    ),
  ).toBe(true)
  await closeDay(page, '2026-12-15')
  await expect(
    cell(page, '2026-12-08')
      .locator('.hd-bar')
      .filter({ hasText: '周会冲突改' }),
  ).toHaveAttribute('data-done', '')

  await createEvent(page, { title: '丢了又被改', date: '2026-12-24' })
  await gotoCalendar(page)
  await openDay(page, '2026-12-24')
  const lostSheet = await openEditRow(page, '丢了又被改')
  await fillEventTitle(lostSheet, '我改的')
  let lost = true
  await page.route('**/api/events/*', async (route) => {
    if (
      route.request().method() !== 'PATCH' ||
      route.request().url().includes('/completion')
    ) {
      await route.continue()
      return
    }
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
  await saveMain(lostSheet)
  await expect(
    lostSheet.getByText('没存上，写的都还在，再点一次「保存」'),
  ).toBeVisible()
  await page.unroute('**/api/events/*')
  const lostSaved = (await listAllEvents(page)).events.find(
    (item) => item.title === '我改的',
  )
  expect(lostSaved).toBeDefined()
  if (!lostSaved) throw new Error('回应丢了以后没存上')
  await patchEventAllViaApi(page, lostSaved.id, { note: '另一台手机后来的备注' })
  await saveMain(lostSheet)
  await expect(
    lostSheet.getByText('这条安排已经变了，刷新一下再改'),
  ).toBeVisible()
  await expect(
    lostSheet.getByRole('button', { name: '保存', exact: true }),
  ).toBeDisabled()
  await expect(
    lostSheet.getByLabel('标题', { exact: true }),
  ).toHaveValue('我改的')
  const kept = (await listAllEvents(page)).events.find(
    (item) => item.id === lostSaved.id,
  )
  expect(kept?.title).toBe('我改的')
  expect(kept?.note).toBe('另一台手机后来的备注')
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

  await createEvent(page, { title: '远日期', date: '2026-12-24' })
  await gotoCalendar(page)
  await openDay(page, '2026-12-24')
  const farSheet = await openEditRow(page, '远日期')
  await setDateField(page, farSheet, '日期', '2027-02-15')
  let lost = true
  await page.route('**/api/events/*', async (route) => {
    if (
      route.request().method() !== 'PATCH' ||
      route.request().url().includes('/completion')
    ) {
      await route.continue()
      return
    }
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
  await saveMain(farSheet)
  await expect(
    farSheet.getByText('没存上，写的都还在，再点一次「保存」'),
  ).toBeVisible()
  await page.unroute('**/api/events/*')
  await saveMain(farSheet)
  await expect(farSheet).toHaveCount(0, { timeout: 10000 })
  await expect(heading(page, '2月')).toBeVisible({ timeout: 5000 })
  const far = (await listAllEvents(page)).events.find(
    (item) => item.title === '远日期',
  )
  expect(far).toMatchObject({ date: '2027-02-15' })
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
  await sheet.locator('button.hd-row').filter({ hasText: '更多选项' }).click()
  await sheet.getByLabel('备注', { exact: true }).fill('只写了备注')
  await sheet.getByRole('button', { name: '取消', exact: true }).click()
  const noteLeave = dialog(page, '写的不要了？')
  await expect(noteLeave).toBeVisible()
  await noteLeave.getByRole('button', { name: '不要了', exact: true }).click()
  await expect(sheet).toHaveCount(0)

  sheet = await openAdd(page)
  await setDateField(page, sheet, '日期', '2026-12-25')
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
  await sheet.getByRole('button', { name: '取消', exact: true }).click()
  const lastLeave = dialog(page, '写的不要了？')
  await expect(lastLeave).toBeVisible()
  await lastLeave.getByRole('button', { name: '不要了', exact: true }).click()
  await expect(sheet).toHaveCount(0)

  await createEvent(page, { title: '已有', date: '2026-12-24' })
  await page.reload()
  await expect(heading(page, '12月')).toBeVisible({ timeout: 15000 })
  await openDay(page, '2026-12-24')
  let editSheet = await openEditRow(page, '已有')
  await editSheet.getByRole('button', { name: '取消', exact: true }).click()
  await expect(editSheet).toHaveCount(0)
  await expect(dialog(page, '改的不要了？')).toHaveCount(0)
  editSheet = await openEditRow(page, '已有')
  await fillEventTitle(editSheet, '改了')
  await editSheet.getByRole('button', { name: '取消', exact: true }).click()
  const editLeave = dialog(page, '改的不要了？')
  await expect(editLeave).toBeVisible()
  await editLeave.getByRole('button', { name: '不要了', exact: true }).click()
  await expect(editSheet).toHaveCount(0)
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
  await waitHistoryBase(page)
  await page.goBack()
  await expect(page).toHaveURL('/')
  await expect(heading(page, '今天')).toBeVisible({ timeout: 15000 })

  await clickNav(page, '日历')
  await expect(heading(page, '12月')).toBeVisible({ timeout: 15000 })
  await openDay(page, '2026-12-24')
  await page.reload()
  await expect(heading(page, '12月')).toBeVisible({ timeout: 15000 })
  await waitHistoryBase(page)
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
  await sheet.getByRole('button', { name: '取消', exact: true }).click()
  const leave = dialog(page, '写的不要了？')
  await expect(leave).toBeVisible()
  await leave.getByRole('button', { name: '不要了', exact: true }).click()
  await expect(sheet).toHaveCount(0)

  await createEvent(page, {
    title: '断网删除',
    date: '2026-12-01',
    startTime: '18:00',
    endTime: '19:00',
    repeat: { type: 'weekly' },
  })
  await page.reload()
  await expect(heading(page, '12月')).toBeVisible({ timeout: 15000 })
  await openDay(page, '2026-12-01')
  const editSheet = await openEditRow(page, '断网删除')
  await fillEventTitle(editSheet, '改了再删')
  await editSheet.getByRole('button', { name: '删除', exact: true }).click()
  const scope = dialog(page, '删哪几次？')
  await waitSheetIn(scope)
  await page.context().setOffline(true)
  await expect(scope.getByRole('button', { name: '删除', exact: true })).toBeDisabled()
  await scope
    .getByRole('button', { name: '删除', exact: true })
    .evaluate((element) => {
      ;(element as HTMLButtonElement).click()
    })
  await expect(scope).toBeVisible()
  await expect(
    page.locator('.hd-sheet').filter({
      has: page.locator('.hd-sheet__head .hd-text-title', {
        hasText: /^改日程$/,
      }),
    }),
  ).toHaveCount(1)
  await page.context().setOffline(false)
  await expect(
    scope.getByRole('button', { name: '删除', exact: true }),
  ).toBeEnabled()
  await scope.getByRole('button', { name: '取消', exact: true }).click()
  await expect(scope).toHaveCount(0)
  await expect(editSheet.getByLabel('标题', { exact: true })).toHaveValue(
    '改了再删',
  )
  await editSheet.getByRole('button', { name: '取消', exact: true }).click()
  const editLeave = dialog(page, '改的不要了？')
  await expect(editLeave).toBeVisible()
  await editLeave.getByRole('button', { name: '不要了', exact: true }).click()
  await expect(editSheet).toHaveCount(0)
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

test('21. 这次和以后回应丢了、内容没改再存：不重复建新段，新段还是自己的 3 次', async ({
  page,
}, testInfo) => {
  await prepareEditUser(page, testInfo, 20)
  const originalId = await createEvent(page, {
    title: '分段',
    date: '2026-12-01',
    startTime: '18:00',
    endTime: '19:00',
    repeat: {
      type: 'custom',
      n: 1,
      unit: 'week',
      weekdays: ['TU'],
      end: { type: 'count', count: 5 },
    },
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
  expect(bodies).toHaveLength(1)
  if (createdNewId) expect(bodies[0]?.newId).toBe(createdNewId)
  const { events } = await listAllEvents(page)
  expect(events).toHaveLength(2)
  const newEvent = events.find((item) => item.id !== originalId)
  expect(newEvent?.repeat).toMatchObject({
    type: 'custom',
    n: 1,
    unit: 'week',
    weekdays: ['TU'],
    end: { type: 'count', count: 3 },
  })
  expect(String(newEvent?.rule.rrule ?? '')).toContain('COUNT=3')
  await expect(cell(page, '2026-12-08').locator('.hd-bar')).toContainText('分段')
  await expect(cell(page, '2026-12-15').locator('.hd-bar')).toContainText('改一半')
  await expect(cell(page, '2026-12-22').locator('.hd-bar')).toContainText('改一半')
  await expect(cell(page, '2026-12-29').locator('.hd-bar')).toContainText('改一半')

  const weeklyId = await createEvent(page, {
    title: '周会一',
    date: '2026-12-01',
    startTime: '18:00',
    endTime: '19:00',
    repeat: { type: 'weekly' },
  })
  await gotoCalendar(page)
  await openDay(page, '2026-12-15')
  const firstSheet = await openEditRow(page, '周会一')
  await fillEventTitle(firstSheet, '第一版')
  let splitLost = true
  await page.route('**/api/events/*', async (route) => {
    if (
      route.request().method() !== 'PATCH' ||
      route.request().url().includes('/completion')
    ) {
      await route.continue()
      return
    }
    const response = await route.fetch()
    if (splitLost) {
      const json = (await response.json()) as { newEvent?: { id: string } }
      if (json.newEvent) {
        splitLost = false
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
  await saveMain(firstSheet)
  const lostScope = dialog(page, '改哪几次？')
  await waitSheetIn(lostScope)
  await chooseRadio(lostScope, '改哪几次', '这次和以后')
  await lostScope.getByRole('button', { name: '保存', exact: true }).click()
  await expect(
    firstSheet.getByText('没存上，写的都还在，再点一次「保存」'),
  ).toBeVisible()
  await page.unroute('**/api/events/*')
  const splitEvents = (await listAllEvents(page)).events
  const newSegment = splitEvents.find(
    (item) => item.id !== weeklyId && item.title === '第一版',
  )
  expect(newSegment).toBeDefined()
  if (!newSegment) throw new Error('新的一段没存上')
  await patchEventAllViaApi(page, newSegment.id, {
    note: '另一台手机的备注',
    startTime: '15:00',
    endTime: '16:00',
  })
  await fillEventTitle(firstSheet, '第二版')
  await saveMain(firstSheet)
  const againScope = dialog(page, '改哪几次？')
  await waitSheetIn(againScope)
  await chooseRadio(againScope, '改哪几次', '这次和以后')
  await againScope.getByRole('button', { name: '保存', exact: true }).click()
  await expect(
    firstSheet.getByText('这条安排已经变了，刷新一下再改'),
  ).toBeVisible()
  await expect(
    firstSheet.getByRole('button', { name: '保存', exact: true }),
  ).toBeDisabled()
  await expect(
    firstSheet.getByLabel('标题', { exact: true }),
  ).toHaveValue('第二版')
  const afterLock = (await listAllEvents(page)).events.find(
    (item) => item.id === newSegment.id,
  )
  expect(afterLock?.title).toBe('第一版')
  expect(afterLock?.note).toBe('另一台手机的备注')
  expect(afterLock?.startTime).toBe('15:00')
  expect(afterLock?.endTime).toBe('16:00')
})

test('22. 这次和以后回应丢了、用户又改了：对新的一段发全部，只多一条', async ({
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
  let newEventSaveId = ''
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
        newEvent?: { id: string; saveId: string }
      }
      if (json.newEvent) {
        lost = false
        newEventId = json.newEvent.id
        newEventSaveId = json.newEvent.saveId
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
  expect(requests).toHaveLength(2)
  const second = requests[1]
  expect(second?.url).toContain(`/api/events/${newEventId}`)
  expect(second?.body.scope).toBe('all')
  expect(second?.body.baseSaveId).toBe(newEventSaveId)
  expect(
    (second?.body.input as { title?: string } | undefined)?.title,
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
  await expect(
    sheet.locator('.hd-row').filter({ hasText: '重复' }),
  ).toContainText('每月（22日）')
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
  await expect(
    sheet.locator('.hd-row').filter({ hasText: '重复' }),
  ).toContainText('每年（12月28日）')
  await fillEventTitle(sheet, '年度纪念改')
  await saveMain(sheet)
  await saveScope(page, '全部')
  await expect(dialog(page, '改日程')).toHaveCount(0)
  await expect(dayRow(page, '年度纪念改')).toBeVisible()
  const { events, overrides } = await listAllEvents(page)
  const saved = events.find((item) => item.id === id)
  expect(saved?.title).toBe('年度纪念改')
  expect(saved?.date).toBe('2025-12-28')
  expect(saved?.rule).toMatchObject({ type: 'rrule' })
  expect(String(saved?.rule.rrule ?? '')).toContain('FREQ=YEARLY')
  expect(String(saved?.rule.rrule ?? '')).toContain('BYMONTH=12')
  expect(String(saved?.rule.rrule ?? '')).toContain('BYMONTHDAY=28')
  expect(
    overrides.find(
      (override) =>
        override.eventId === id && override.occurrenceDate === '2026-12-28',
    )?.patch,
  ).toMatchObject({ date: '2027-01-02' })

  const weeklyId = await createEvent(page, {
    title: '单次改过',
    date: '2026-12-01',
    startTime: '18:00',
    endTime: '19:00',
    repeat: { type: 'weekly' },
  })
  await patchOccurrenceTitle(page, weeklyId, '2026-12-15', '单次标题')
  await gotoCalendar(page)
  await openDay(page, '2026-12-15')
  const weeklySheet = await openEditRow(page, '单次标题')
  await weeklySheet.getByLabel('备注', { exact: true }).fill('加个备注')
  let lost = true
  await page.route('**/api/events/*', async (route) => {
    if (
      route.request().method() !== 'PATCH' ||
      route.request().url().includes('/completion')
    ) {
      await route.continue()
      return
    }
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
  await saveMain(weeklySheet)
  let weeklyScope = dialog(page, '改哪几次？')
  await waitSheetIn(weeklyScope)
  await chooseRadio(weeklyScope, '改哪几次', '全部')
  await weeklyScope.getByRole('button', { name: '保存', exact: true }).click()
  await expect(
    weeklySheet.getByText('没存上，写的都还在，再点一次「保存」'),
  ).toBeVisible()
  await page.unroute('**/api/events/*')
  await saveMain(weeklySheet)
  weeklyScope = dialog(page, '改哪几次？')
  await waitSheetIn(weeklyScope)
  await chooseRadio(weeklyScope, '改哪几次', '全部')
  await weeklyScope.getByRole('button', { name: '保存', exact: true }).click()
  await expect(weeklySheet).toHaveCount(0, { timeout: 10000 })
  await expect(
    weeklySheet.getByText('这条安排已经变了，刷新一下再改'),
  ).toHaveCount(0)
  await expect(dayRow(page, '单次标题')).toBeVisible()
  const reopened = await openEditRow(page, '单次标题')
  await expect(reopened.getByLabel('备注', { exact: true })).toHaveValue(
    '加个备注',
  )
  await reopened.getByRole('button', { name: '取消', exact: true }).click()
  await expect(reopened).toHaveCount(0)
})

test('27. E31、E32：挪过日子的每周重复改自定义到某天，星期几按原来那天算', async ({
  page,
}, testInfo) => {
  await prepareEditUser(page, testInfo, 26)
  const idA = await createEvent(page, {
    title: '周会甲',
    date: '2026-12-01',
    startTime: '09:00',
    endTime: '10:00',
    repeat: { type: 'weekly' },
  })
  await patchOccurrenceViaApi(page, idA, '2026-12-22', {
    date: '2026-12-23',
  })
  const idB = await createEvent(page, {
    title: '周会乙',
    date: '2026-12-01',
    startTime: '11:00',
    endTime: '12:00',
    repeat: { type: 'weekly' },
  })
  await patchOccurrenceViaApi(page, idB, '2026-12-22', {
    date: '2026-12-23',
  })
  await gotoCalendar(page)
  await openDay(page, '2026-12-23')

  let sheet = await openEditRow(page, '周会甲')
  await expect(
    sheet.locator('.hd-row').filter({ hasText: '重复' }),
  ).toContainText('每周（周二）')
  await sheet.locator('button.hd-row').filter({ hasText: '重复' }).click()
  let repeat = dialog(page, '重复')
  await waitSheetIn(repeat)
  await expect(
    repeat.getByRole('radio', { name: '每周（周二）', exact: true }),
  ).toBeVisible()
  await chooseRadio(repeat, '重复', '自定义')
  await expect(repeat.getByRole('status')).toContainText('周二')
  await clickWheelValue(repeat.getByRole('spinbutton', { name: '隔几' }), 1, 1)
  await chooseRadio(repeat, '到什么时候', '到某一天')
  await setDateField(page, repeat, '最后一天', '2027-01-31')
  await expect(repeat.getByRole('status')).toContainText('每周（周二）')
  await expect(repeat.getByRole('status')).toContainText('1月31日')
  await repeat.getByRole('button', { name: '确定', exact: true }).click()
  await expect(repeat).toHaveCount(0)
  await expect(
    sheet.locator('.hd-row').filter({ hasText: '重复' }),
  ).toContainText('每周（周二）')
  await saveMain(sheet)
  await saveScope(page, '这次和以后')
  await expect(sheet).toHaveCount(0)
  await closeDay(page, '2026-12-23')
  for (const date of [
    '2026-12-01',
    '2026-12-08',
    '2026-12-15',
    '2026-12-23',
    '2026-12-29',
  ]) {
    await expect(
      cell(page, date).locator('.hd-bar').filter({ hasText: '周会甲' }),
    ).toBeVisible()
  }
  await dragMonth(page, 'left')
  await expect(heading(page, '1月')).toBeVisible({ timeout: 5000 })
  await waitPagerSettled(page)
  for (const date of [
    '2027-01-05',
    '2027-01-12',
    '2027-01-19',
    '2027-01-26',
  ]) {
    await expect(
      cell(page, date).locator('.hd-bar').filter({ hasText: '周会甲' }),
    ).toBeVisible()
  }
  await expect(
    cell(page, '2027-01-02').locator('.hd-bar').filter({ hasText: '周会甲' }),
  ).toHaveCount(0)

  await dragMonth(page, 'right')
  await expect(heading(page, '12月')).toBeVisible({ timeout: 5000 })
  await waitPagerSettled(page)
  await openDayAfterSwipe(page, '2026-12-23')
  sheet = await openEditRow(page, '周会乙')
  await expect(
    sheet.locator('.hd-row').filter({ hasText: '重复' }),
  ).toContainText('每周（周二）')
  await sheet.locator('button.hd-row').filter({ hasText: '重复' }).click()
  repeat = dialog(page, '重复')
  await waitSheetIn(repeat)
  await chooseRadio(repeat, '重复', '自定义')
  await expect(repeat.getByRole('status')).toContainText('周二')
  await clickWheelValue(repeat.getByRole('spinbutton', { name: '隔几' }), 1, 1)
  await chooseRadio(repeat, '到什么时候', '到某一天')
  await setDateField(page, repeat, '最后一天', '2027-01-31')
  await expect(repeat.getByRole('status')).toContainText('每周（周二）')
  await repeat.getByRole('button', { name: '确定', exact: true }).click()
  await expect(repeat).toHaveCount(0)
  await saveMain(sheet)
  await saveScope(page, '全部')
  await expect(sheet).toHaveCount(0)
  await closeDay(page, '2026-12-23')
  for (const date of [
    '2026-12-01',
    '2026-12-08',
    '2026-12-15',
    '2026-12-23',
    '2026-12-29',
  ]) {
    await expect(
      cell(page, date).locator('.hd-bar').filter({ hasText: '周会乙' }),
    ).toBeVisible()
  }
  await dragMonth(page, 'left')
  await expect(heading(page, '1月')).toBeVisible({ timeout: 5000 })
  await waitPagerSettled(page)
  for (const date of [
    '2027-01-05',
    '2027-01-12',
    '2027-01-19',
    '2027-01-26',
  ]) {
    await expect(
      cell(page, date).locator('.hd-bar').filter({ hasText: '周会乙' }),
    ).toBeVisible()
  }
  await expect(
    cell(page, '2027-01-02').locator('.hd-bar').filter({ hasText: '周会乙' }),
  ).toHaveCount(0)
})

test('28. E56：每年一次挪到次年 1 月 2 日，加结束日期仍按 12 月 28 日', async ({
  page,
}, testInfo) => {
  await prepareEditUser(page, testInfo, 27)
  const id = await createEvent(page, {
    title: '年度乙',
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
  const sheet = await openEditRow(page, '年度乙')
  await expect(
    sheet.locator('.hd-row').filter({ hasText: '重复' }),
  ).toContainText('每年（12月28日）')
  await sheet.locator('button.hd-row').filter({ hasText: '重复' }).click()
  const repeat = dialog(page, '重复')
  await waitSheetIn(repeat)
  await expect(
    repeat.getByRole('radio', { name: '每年（12月28日）', exact: true }),
  ).toBeVisible()
  await chooseRadio(repeat, '重复', '自定义')
  await clickWheelValue(repeat.getByRole('spinbutton', { name: '隔几' }), 1, 1)
  await clickWheelValue(repeat.getByRole('spinbutton', { name: '单位' }), 4, 1)
  await chooseRadio(repeat, '到什么时候', '到某一天')
  await setDateField(page, repeat, '最后一天', '2028-12-31')
  await expect(repeat.getByRole('status')).toContainText('每年（12月28日）')
  await expect(repeat.getByRole('status')).toContainText('2028年12月31日')
  await repeat.getByRole('button', { name: '确定', exact: true }).click()
  await expect(repeat).toHaveCount(0)
  await expect(
    sheet.locator('.hd-row').filter({ hasText: '重复' }),
  ).toContainText('每年（12月28日）')
  await saveMain(sheet)
  await saveScope(page, '全部')
  await expect(sheet).toHaveCount(0)
  await expect(dayRow(page, '年度乙')).toBeVisible()
  const { events, overrides } = await listAllEvents(page)
  const saved = events.find((item) => item.id === id)
  expect(saved?.date).toBe('2025-12-28')
  expect(String(saved?.rule.rrule ?? '')).toContain('FREQ=YEARLY')
  expect(String(saved?.rule.rrule ?? '')).toContain('BYMONTH=12')
  expect(String(saved?.rule.rrule ?? '')).toContain('BYMONTHDAY=28')
  expect(String(saved?.rule.rrule ?? '')).toContain('UNTIL=20281231')
  expect(
    overrides.find(
      (override) =>
        override.eventId === id && override.occurrenceDate === '2026-12-28',
    )?.patch,
  ).toMatchObject({ date: '2027-01-02' })
})

test('29. 全天开关清成不提醒；日程和截止互切时两边的提醒各留各的，时间不丢', async ({
  page,
}, testInfo) => {
  await prepareEditUser(page, testInfo, 28)
  const allDayId = await createEvent(page, {
    title: '全天提醒',
    date: '2026-12-24',
    allDay: true,
    remindMinutes: 240,
  })
  const timedId = await createEvent(page, {
    title: '定时提醒',
    date: '2026-12-25',
    startTime: '14:00',
    endTime: '15:00',
    remindMinutes: 15,
  })
  await gotoCalendar(page)
  await openDay(page, '2026-12-24')
  let sheet = await openEditRow(page, '全天提醒')
  await expect(
    sheet.locator('.hd-row').filter({ hasText: '提醒' }),
  ).toContainText('前一天 20:00')
  await sheet.getByRole('switch', { name: '全天' }).click()
  await expect(
    sheet.locator('.hd-row').filter({ hasText: '提醒' }),
  ).toContainText('不提醒')
  await saveMain(sheet)
  await expect(sheet).toHaveCount(0)
  let all = await listAllEvents(page)
  const savedAllDay = all.events.find((item) => item.id === allDayId)
  expect(savedAllDay).toMatchObject({
    allDay: false,
    remindMinutes: null,
    startTime: '10:00',
    endTime: '11:00',
  })

  await closeDay(page, '2026-12-24')
  await openDay(page, '2026-12-25')
  sheet = await openEditRow(page, '定时提醒')
  await expect(
    sheet.locator('.hd-row').filter({ hasText: '提醒' }),
  ).toContainText('15 分钟前')
  await sheet.getByRole('switch', { name: '全天' }).click()
  await expect(
    sheet.locator('.hd-row').filter({ hasText: '提醒' }),
  ).toContainText('不提醒')
  await sheet.getByRole('switch', { name: '全天' }).click()
  await expect(
    field(sheet, '开始').locator('button.hd-input--pick'),
  ).toHaveAccessibleName('开始：14:00')
  await expect(
    field(sheet, '结束').locator('button.hd-input--pick'),
  ).toHaveAccessibleName('结束：15:00')
  await sheet.locator('button.hd-row').filter({ hasText: '提醒' }).click()
  const remind = dialog(page, '提醒')
  await waitSheetIn(remind)
  await chooseRadio(remind, '提醒', '30 分钟前')
  await remind.getByRole('button', { name: '确定', exact: true }).click()
  await expect(remind).toHaveCount(0)
  await expect(
    sheet.locator('.hd-row').filter({ hasText: '提醒' }),
  ).toContainText('30 分钟前')
  await chooseRadio(sheet, '类型', '截止')
  await expect(sheet.getByRole('switch', { name: '每天提醒，直到截止' })).toHaveAttribute('aria-checked', 'false')
  await chooseRadio(sheet, '类型', '日程')
  await expect(
    sheet.locator('.hd-row').filter({ hasText: '提醒' }),
  ).toContainText('30 分钟前')
  await expect(
    field(sheet, '开始').locator('button.hd-input--pick'),
  ).toHaveAccessibleName('开始：14:00')
  await expect(
    field(sheet, '结束').locator('button.hd-input--pick'),
  ).toHaveAccessibleName('结束：15:00')
  await saveMain(sheet)
  await expect(sheet).toHaveCount(0)
  all = await listAllEvents(page)
  expect(all.events.find((item) => item.id === timedId)).toMatchObject({
    kind: 'event',
    allDay: false,
    startTime: '14:00',
    endTime: '15:00',
    remindMinutes: 30,
  })
})

test('30. 上次存好了没发到也能接着存（换日期换标题）；放弃后悄悄重取把服务器上有的显示出来', async ({
  page,
}, testInfo) => {
  await prepareEditUser(page, testInfo, 29)
  const id = await createEvent(page, { title: '自己的', date: '2026-12-24' })
  await gotoCalendar(page)
  await page.reload()
  await expect(heading(page, '12月')).toBeVisible({ timeout: 15000 })
  await openDay(page, '2026-12-24')

  let sheet = await openEditRow(page, '自己的')
  await fillEventTitle(sheet, '第一改')
  await setDateField(page, sheet, '日期', '2026-12-25')
  let patchCount = 0
  let lost = true
  const sentBodies: Array<Record<string, unknown>> = []
  await page.route('**/api/events/*', async (route) => {
    if (
      route.request().method() !== 'PATCH' ||
      route.request().url().includes('/completion')
    ) {
      await route.continue()
      return
    }
    patchCount += 1
    sentBodies.push(route.request().postDataJSON() as Record<string, unknown>)
    if (patchCount === 2) {
      await route.fulfill({
        status: 502,
        contentType: 'application/json',
        body: '{"error":{"code":"INTERNAL","message":"坏了"}}',
      })
      return
    }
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
  await expect(
    sheet.getByText('没存上，写的都还在，再点一次「保存」'),
  ).toBeVisible()
  await fillEventTitle(sheet, '第二改')
  await saveMain(sheet)
  await expect.poll(() => patchCount).toBe(2)
  await expect(
    sheet.getByText('没存上，写的都还在，再点一次「保存」'),
  ).toBeVisible()
  await expect(
    sheet.getByRole('button', { name: '保存', exact: true }),
  ).toBeEnabled()
  await expect(
    sheet.getByText('这条安排已经变了，刷新一下再改'),
  ).toHaveCount(0)
  await expect(sheet.getByLabel('标题', { exact: true })).toHaveValue('第二改')
  await fillEventTitle(sheet, '第三改')
  await saveMain(sheet)
  await expect(sheet).toHaveCount(0, { timeout: 10000 })
  await page.unroute('**/api/events/*')
  expect(patchCount).toBe(3)
  expect(sentBodies[2]?.occurrenceDate).toBe('2026-12-25')
  expect(sentBodies[2]?.scope).toBe('all')
  expect(
    (sentBodies[2]?.input as { title?: string } | undefined)?.title,
  ).toBe('第三改')
  const savedEvent = (await listAllEvents(page)).events.find(
    (item) => item.id === id,
  )
  expect(savedEvent?.title).toBe('第三改')
  expect(savedEvent?.date).toBe('2026-12-25')
  await expect(heading(page, '12月')).toBeVisible({ timeout: 5000 })

  await topAddButton(page).click()
  sheet = dialog(page, '添加日程')
  await waitSheetIn(sheet)
  await fillEventTitle(sheet, '放弃新建')
  await setDateField(page, sheet, '日期', '2026-12-24')
  await page.route('**/api/events', async (route) => {
    if (route.request().method() !== 'POST') {
      await route.continue()
      return
    }
    await route.fetch()
    await route.fulfill({
      status: 502,
      contentType: 'application/json',
      body: '{"error":{"code":"INTERNAL","message":"坏了"}}',
    })
  })
  await saveMain(sheet)
  await expect(
    sheet.getByText('没存上，写的都还在，再点一次「保存」'),
  ).toBeVisible()
  await sheet.getByRole('button', { name: '取消', exact: true }).click()
  let leave = dialog(page, '写的不要了？')
  await expect(leave).toBeVisible()
  await leave.getByRole('button', { name: '不要了', exact: true }).click()
  await expect(sheet).toHaveCount(0)
  await page.unroute('**/api/events')
  await closeDay(page, '2026-12-24')
  await expect(
    cell(page, '2026-12-24')
      .locator('.hd-bar')
      .filter({ hasText: '放弃新建' }),
  ).toBeVisible({ timeout: 10000 })

  await openDay(page, '2026-12-25')
  sheet = await openEditRow(page, '第三改')
  await fillEventTitle(sheet, '编辑丢回应')
  await page.route('**/api/events/*', async (route) => {
    if (
      route.request().method() !== 'PATCH' ||
      route.request().url().includes('/completion')
    ) {
      await route.continue()
      return
    }
    await route.fetch()
    await route.fulfill({
      status: 502,
      contentType: 'application/json',
      body: '{"error":{"code":"INTERNAL","message":"坏了"}}',
    })
  })
  await saveMain(sheet)
  await expect(
    sheet.getByText('没存上，写的都还在，再点一次「保存」'),
  ).toBeVisible()
  await sheet.getByRole('button', { name: '取消', exact: true }).click()
  leave = dialog(page, '改的不要了？')
  await expect(leave).toBeVisible()
  await leave.getByRole('button', { name: '不要了', exact: true }).click()
  await expect(sheet).toHaveCount(0)
  await page.unroute('**/api/events/*')
  await closeDay(page, '2026-12-25')
  await expect(
    cell(page, '2026-12-25')
      .locator('.hd-bar')
      .filter({ hasText: '编辑丢回应' }),
  ).toBeVisible({ timeout: 10000 })
})

test('31. 第 6 节 1：每周二全部回应丢了或没发到，另一台手机改了一次，再存全部要锁住', async ({
  page,
}, testInfo) => {
  await prepareExtraEditUser(page, testInfo, 0)
  const lostId = await createEvent(page, {
    title: '周二全部丢回应',
    date: '2026-12-01',
    startTime: '18:00',
    endTime: '19:00',
    repeat: { type: 'weekly' },
  })
  await gotoCalendar(page)
  await page.reload()
  await expect(heading(page, '12月')).toBeVisible({ timeout: 15000 })
  await openDay(page, '2026-12-15')
  let sheet = await openEditRow(page, '周二全部丢回应')
  await fillEventTitle(sheet, '甲第一次改')
  let lost = true
  await page.route('**/api/events/*', async (route) => {
    if (
      route.request().method() !== 'PATCH' ||
      route.request().url().includes('/completion')
    ) {
      await route.continue()
      return
    }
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
  await saveScope(page, '全部')
  await expect(
    sheet.getByText('没存上，写的都还在，再点一次「保存」'),
  ).toBeVisible()
  await page.unroute('**/api/events/*')
  await patchOccurrenceViaApi(page, lostId, '2026-12-22', {
    title: '另一台改22',
  })
  await fillEventTitle(sheet, '甲第二次改')
  await saveMain(sheet)
  await saveScope(page, '全部')
  await expect(
    sheet.getByText('这条安排已经变了，刷新一下再改'),
  ).toBeVisible()
  await expect(
    sheet.getByRole('button', { name: '保存', exact: true }),
  ).toBeDisabled()
  await expect(sheet.getByLabel('标题', { exact: true })).toHaveValue('甲第二次改')
  let all = await listAllEvents(page)
  const lostEvent = all.events.find((item) => item.id === lostId)
  expect(lostEvent?.title).toBe('甲第一次改')
  expect(
    all.overrides.find(
      (item) => item.eventId === lostId && item.occurrenceDate === '2026-12-22',
    )?.patch.title,
  ).toBe('另一台改22')
  await sheet.getByRole('button', { name: '取消', exact: true }).click()
  const leave = dialog(page, '改的不要了？')
  await leave.getByRole('button', { name: '不要了', exact: true }).click()
  await expect(sheet).toHaveCount(0)

  const unsentId = await createEvent(page, {
    title: '周二没发到',
    date: '2026-12-01',
    startTime: '18:00',
    endTime: '19:00',
    repeat: { type: 'weekly' },
  })
  await page.reload()
  await expect(heading(page, '12月')).toBeVisible({ timeout: 15000 })
  await openDay(page, '2026-12-15')
  sheet = await openEditRow(page, '周二没发到')
  await fillEventTitle(sheet, '甲没发到改')
  await page.route('**/api/events/*', async (route) => {
    if (
      route.request().method() !== 'PATCH' ||
      route.request().url().includes('/completion')
    ) {
      await route.continue()
      return
    }
    await route.fulfill({
      status: 502,
      contentType: 'application/json',
      body: '{"error":{"code":"INTERNAL","message":"坏了"}}',
    })
  })
  await saveMain(sheet)
  await saveScope(page, '全部')
  await expect(
    sheet.getByText('没存上，写的都还在，再点一次「保存」'),
  ).toBeVisible()
  await page.unroute('**/api/events/*')
  await patchOccurrenceViaApi(page, unsentId, '2026-12-22', {
    title: '另一台改22没发',
  })
  await fillEventTitle(sheet, '甲再改')
  await saveMain(sheet)
  await saveScope(page, '全部')
  await expect(
    sheet.getByText('这条安排已经变了，刷新一下再改'),
  ).toBeVisible()
  await expect(
    sheet.getByRole('button', { name: '保存', exact: true }),
  ).toBeDisabled()
  all = await listAllEvents(page)
  expect(all.events.find((item) => item.id === unsentId)?.title).toBe(
    '周二没发到',
  )
  expect(
    all.overrides.find(
      (item) => item.eventId === unsentId && item.occurrenceDate === '2026-12-22',
    )?.patch.title,
  ).toBe('另一台改22没发')
})

test('32. 第 6 节 2：新建回应丢了，另一台手机挪走写备注要锁住；删掉了就说已经删掉了', async ({
  page,
}, testInfo) => {
  await prepareExtraEditUser(page, testInfo, 1)
  await gotoCalendar(page)
  let sheet = await openAdd(page)
  await fillEventTitle(sheet, '新建丢回应')
  await setDateField(page, sheet, '日期', '2026-12-15')
  let lost = true
  await page.route('**/api/events', async (route) => {
    if (route.request().method() !== 'POST') {
      await route.continue()
      return
    }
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
  await expect(
    sheet.getByText('没存上，写的都还在，再点一次「保存」'),
  ).toBeVisible()
  await page.unroute('**/api/events')
  const created = (await listAllEvents(page)).events.find(
    (item) => item.title === '新建丢回应',
  )
  expect(created).toBeDefined()
  if (!created) throw new Error('新建的日程没存上')
  await patchEventAllViaApi(page, created.id, {
    date: '2027-03-10',
    note: '另一台挪过去写的备注',
  })
  await saveMain(sheet)
  await expect(
    sheet.getByText('这条安排已经变了，刷新一下再改'),
  ).toBeVisible()
  await expect(
    sheet.getByRole('button', { name: '保存', exact: true }),
  ).toBeDisabled()
  let all = await listAllEvents(page)
  const moved = all.events.find((item) => item.id === created.id)
  expect(moved?.date).toBe('2027-03-10')
  expect(moved?.note).toBe('另一台挪过去写的备注')
  await sheet.getByRole('button', { name: '取消', exact: true }).click()
  const leave = dialog(page, '写的不要了？')
  await leave.getByRole('button', { name: '不要了', exact: true }).click()
  await expect(sheet).toHaveCount(0)

  sheet = await openAdd(page)
  await fillEventTitle(sheet, '新建被删')
  await setDateField(page, sheet, '日期', '2026-12-15')
  lost = true
  await page.route('**/api/events', async (route) => {
    if (route.request().method() !== 'POST') {
      await route.continue()
      return
    }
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
  await expect(
    sheet.getByText('没存上，写的都还在，再点一次「保存」'),
  ).toBeVisible()
  await page.unroute('**/api/events')
  const toDelete = (await listAllEvents(page)).events.find(
    (item) => item.title === '新建被删',
  )
  expect(toDelete).toBeDefined()
  if (!toDelete) throw new Error('第二条新建没存上')
  await deleteEventViaApi(page, toDelete.id)
  await saveMain(sheet)
  await expect(
    sheet.getByText('这个安排已经删掉了，不能再改'),
  ).toBeVisible()
  await expect(
    sheet.getByRole('button', { name: '保存', exact: true }),
  ).toBeDisabled()
  all = await listAllEvents(page)
  expect(all.events.some((item) => item.id === toDelete.id)).toBe(false)
})

test('33. 第 6 节 3：点开后另一台手机改了，本地重取过，第一次没发到或直接发到都锁住', async ({
  page,
}, testInfo) => {
  await prepareExtraEditUser(page, testInfo, 2)
  const id = await createEvent(page, {
    title: '断网重取',
    date: '2026-12-24',
    startTime: '09:00',
    endTime: '10:00',
  })
  await gotoCalendar(page)
  await page.reload()
  await expect(heading(page, '12月')).toBeVisible({ timeout: 15000 })
  await openDay(page, '2026-12-24')
  let sheet = await openEditRow(page, '断网重取')
  await patchEventAllViaApi(page, id, {
    note: '另一台写的备注',
    startTime: '15:00',
    endTime: '16:00',
  })
  await page.context().setOffline(true)
  await page.evaluate(() => {
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await page.waitForTimeout(100)
  await page.context().setOffline(false)
  const onlineRefresh = page.waitForResponse(
    (res) =>
      res.url().includes('/api/events?') &&
      res.request().method() === 'GET' &&
      res.ok(),
  )
  await page.evaluate(() => {
    window.dispatchEvent(new Event('online'))
  })
  await onlineRefresh
  await fillEventTitle(sheet, '甲第一次没发到')
  let unsent = true
  await page.route('**/api/events/*', async (route) => {
    if (
      route.request().method() !== 'PATCH' ||
      route.request().url().includes('/completion')
    ) {
      await route.continue()
      return
    }
    if (unsent) {
      unsent = false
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
  await page.unroute('**/api/events/*')
  await saveMain(sheet)
  await expect(
    sheet.getByText('这条安排已经变了，刷新一下再改'),
  ).toBeVisible()
  await expect(
    sheet.getByRole('button', { name: '保存', exact: true }),
  ).toBeDisabled()
  let kept = (await listAllEvents(page)).events.find((item) => item.id === id)
  expect(kept?.title).toBe('断网重取')
  expect(kept?.note).toBe('另一台写的备注')
  expect(kept?.startTime).toBe('15:00')
  await sheet.getByRole('button', { name: '取消', exact: true }).click()
  const leave = dialog(page, '改的不要了？')
  await leave.getByRole('button', { name: '不要了', exact: true }).click()

  const secondId = await createEvent(page, {
    title: '断网重取二',
    date: '2026-12-24',
    startTime: '09:00',
    endTime: '10:00',
  })
  await page.reload()
  await expect(heading(page, '12月')).toBeVisible({ timeout: 15000 })
  await openDay(page, '2026-12-24')
  sheet = await openEditRow(page, '断网重取二')
  await patchEventAllViaApi(page, secondId, {
    note: '另一台第二次备注',
    startTime: '15:00',
    endTime: '16:00',
  })
  await page.context().setOffline(true)
  await page.evaluate(() => {
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await page.waitForTimeout(100)
  await page.context().setOffline(false)
  const refresh2 = page.waitForResponse(
    (res) =>
      res.url().includes('/api/events?') &&
      res.request().method() === 'GET' &&
      res.ok(),
  )
  await page.evaluate(() => {
    window.dispatchEvent(new Event('online'))
  })
  await refresh2
  await fillEventTitle(sheet, '甲直接发到也锁')
  await saveMain(sheet)
  await expect(
    sheet.getByText('这条安排已经变了，刷新一下再改'),
  ).toBeVisible()
  await expect(
    sheet.getByRole('button', { name: '保存', exact: true }),
  ).toBeDisabled()
  kept = (await listAllEvents(page)).events.find((item) => item.id === secondId)
  expect(kept?.title).toBe('断网重取二')
  expect(kept?.note).toBe('另一台第二次备注')
  expect(kept?.startTime).toBe('15:00')
})

test('34. 第 6 节 4：重复日程另一台手机单独写备注，本地重取后改标题要锁住，备注还在', async ({
  page,
}, testInfo) => {
  await prepareExtraEditUser(page, testInfo, 3)
  const id = await createEvent(page, {
    title: '单次备注冲突',
    date: '2026-12-01',
    startTime: '18:00',
    endTime: '19:00',
    repeat: { type: 'weekly' },
  })
  await gotoCalendar(page)
  await page.reload()
  await expect(heading(page, '12月')).toBeVisible({ timeout: 15000 })
  await openDay(page, '2026-12-15')
  const sheet = await openEditRow(page, '单次备注冲突')
  await patchOccurrenceViaApi(page, id, '2026-12-15', {
    note: '另一台单独备注',
  })
  await page.context().setOffline(true)
  await page.evaluate(() => {
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await page.waitForTimeout(100)
  await page.context().setOffline(false)
  const refreshed = page.waitForResponse(
    (res) =>
      res.url().includes('/api/events?') &&
      res.request().method() === 'GET' &&
      res.ok(),
  )
  await page.evaluate(() => {
    window.dispatchEvent(new Event('online'))
  })
  await refreshed
  await fillEventTitle(sheet, '甲改标题')
  await saveMain(sheet)
  await saveScope(page, '全部')
  await expect(
    sheet.getByText('这条安排已经变了，刷新一下再改'),
  ).toBeVisible()
  await expect(
    sheet.getByRole('button', { name: '保存', exact: true }),
  ).toBeDisabled()
  const all = await listAllEvents(page)
  expect(all.events.find((item) => item.id === id)?.title).toBe('单次备注冲突')
  expect(
    all.overrides.find(
      (item) => item.eventId === id && item.occurrenceDate === '2026-12-15',
    )?.patch.note,
  ).toBe('另一台单独备注')
})

test('35. 第 6 节 5：只这一次存好了但回应丢了，再点保存选全部要锁住不能算存好', async ({
  page,
}, testInfo) => {
  await prepareExtraEditUser(page, testInfo, 4)
  const id = await createEvent(page, {
    title: '只一锁住',
    date: '2026-12-01',
    startTime: '18:00',
    endTime: '19:00',
    repeat: { type: 'weekly' },
  })
  await gotoCalendar(page)
  await page.reload()
  await expect(heading(page, '12月')).toBeVisible({ timeout: 15000 })
  await openDay(page, '2026-12-15')
  const sheet = await openEditRow(page, '只一锁住')
  await fillEventTitle(sheet, '只一改')
  let lost = true
  await page.route('**/api/events/*', async (route) => {
    if (
      route.request().method() !== 'PATCH' ||
      route.request().url().includes('/completion')
    ) {
      await route.continue()
      return
    }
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
  await saveScope(page, '只这一次')
  await expect(
    sheet.getByText('没存上，写的都还在，再点一次「保存」'),
  ).toBeVisible()
  await page.unroute('**/api/events/*')
  await saveMain(sheet)
  await saveScope(page, '全部')
  await expect(
    sheet.getByText('这条安排已经变了，刷新一下再改'),
  ).toBeVisible()
  await expect(
    sheet.getByRole('button', { name: '保存', exact: true }),
  ).toBeDisabled()
  const all = await listAllEvents(page)
  expect(all.events.find((item) => item.id === id)?.title).toBe('只一锁住')
  expect(
    all.overrides.find(
      (item) => item.eventId === id && item.occurrenceDate === '2026-12-15',
    )?.patch.title,
  ).toBe('只一改')
})

test('36. 第 6 节 6：这次和以后没发到，另一台手机改了标题，再存说已经变了不是已经删掉了', async ({
  page,
}, testInfo) => {
  await prepareExtraEditUser(page, testInfo, 5)
  const id = await createEvent(page, {
    title: '以后没发到',
    date: '2026-12-01',
    startTime: '18:00',
    endTime: '19:00',
    repeat: { type: 'weekly' },
  })
  await gotoCalendar(page)
  await page.reload()
  await expect(heading(page, '12月')).toBeVisible({ timeout: 15000 })
  await openDay(page, '2026-12-15')
  const sheet = await openEditRow(page, '以后没发到')
  await fillEventTitle(sheet, '以后改')
  let unsent = true
  await page.route('**/api/events/*', async (route) => {
    if (
      route.request().method() !== 'PATCH' ||
      route.request().url().includes('/completion')
    ) {
      await route.continue()
      return
    }
    if (unsent) {
      unsent = false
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
  await saveScope(page, '这次和以后')
  await expect(
    sheet.getByText('没存上，写的都还在，再点一次「保存」'),
  ).toBeVisible()
  await page.unroute('**/api/events/*')
  await patchEventAllViaApi(page, id, { title: '另一台改的标题' })
  await saveMain(sheet)
  await saveScope(page, '这次和以后')
  await expect(
    sheet.getByText('这条安排已经变了，刷新一下再改'),
  ).toBeVisible()
  await expect(
    sheet.getByText('这个安排已经删掉了，不能再改'),
  ).toHaveCount(0)
  await expect(
    sheet.getByRole('button', { name: '保存', exact: true }),
  ).toBeDisabled()
  const all = await listAllEvents(page)
  expect(all.events.find((item) => item.id === id)?.title).toBe('另一台改的标题')
  expect(all.events).toHaveLength(1)
})


test('37. 第 6 节 1：月份取数失败后本地是旧的，点开时取回最新的时间和备注，只改标题存这次都还在', async ({
  page,
}, testInfo) => {
  await prepareExtraEditUser(page, testInfo, 6)
  const id = await createEvent(page, {
    title: '周二备注',
    date: '2026-12-01',
    startTime: '18:00',
    endTime: '19:00',
    repeat: { type: 'weekly' },
  })
  await patchOccurrenceViaApi(page, id, '2027-02-09', {
    date: '2027-02-09',
    note: '二月备注',
    startTime: '15:00',
    endTime: '16:00',
  })
  await gotoCalendar(page)
  const failFebruaryList = async (route: import('@playwright/test').Route) => {
    if (route.request().method() !== 'GET') {
      await route.continue()
      return
    }
    const url = new URL(route.request().url())
    const from = url.searchParams.get('from') ?? ''
    const to = url.searchParams.get('to') ?? ''
    if (from <= '2027-02-28' && to >= '2027-02-01') {
      await route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: '{"error":{"code":"INTERNAL","message":"坏了"}}',
      })
      return
    }
    await route.continue()
  }
  await page.route(/\/api\/events\?/, failFebruaryList)
  await dragMonth(page, 'left')
  await expect(heading(page, '1月')).toBeVisible({ timeout: 5000 })
  await waitPagerSettled(page)
  await dragMonth(page, 'left')
  await expect(heading(page, '2月')).toBeVisible({ timeout: 5000 })
  await waitPagerSettled(page)
  await page.unroute(/\/api\/events\?/, failFebruaryList)
  await openDayAfterSwipe(page, '2027-02-09')
  await expect(dayRow(page, '周二备注')).toContainText('18:00')
  await expect(dayRow(page, '周二备注')).not.toContainText('15:00')
  const sheet = await openEditRow(page, '周二备注')
  await expect(field(sheet, '开始')).toContainText('15:00')
  await expect(sheet.getByLabel('备注', { exact: true })).toHaveValue(
    '二月备注',
  )
  await fillEventTitle(sheet, '只改标题')
  await saveMain(sheet)
  await saveScope(page, '只这一次')
  await expect(sheet).toHaveCount(0, { timeout: 10000 })
  const all = await listAllEvents(page)
  const override = all.overrides.find(
    (item) => item.eventId === id && item.occurrenceDate === '2027-02-09',
  )
  expect(override?.patch).toMatchObject({
    title: '只改标题',
    note: '二月备注',
    startTime: '15:00',
    endTime: '16:00',
  })
})

test('38. 第 6 节 2：删了这次和以后、之后重取失败，再改之前那一次的全部，后面不能回来', async ({
  page,
}, testInfo) => {
  await prepareExtraEditUser(page, testInfo, 7)
  const id = await createEvent(page, {
    title: '删以后',
    date: '2026-12-01',
    startTime: '18:00',
    endTime: '19:00',
    repeat: { type: 'weekly' },
  })
  await gotoCalendar(page)
  await openDay(page, '2026-12-22')
  const sheet = await openEditRow(page, '删以后')
  let failList = true
  const listHandler = async (route: import('@playwright/test').Route) => {
    if (failList && route.request().method() === 'GET') {
      await route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: '{"error":{"code":"INTERNAL","message":"坏了"}}',
      })
      return
    }
    await route.continue()
  }
  await page.route(/\/api\/events\?/, listHandler)
  await sheet.getByRole('button', { name: '删除', exact: true }).click()
  const scope = dialog(page, '删哪几次？')
  await waitSheetIn(scope)
  await chooseRadio(scope, '删哪几次', '这次和以后')
  await scope.getByRole('button', { name: '删除', exact: true }).click()
  await expect(sheet).toHaveCount(0)
  await expect(undoToast(page)).toContainText('已删除')
  failList = false
  await page.unroute(/\/api\/events\?/, listHandler)
  await closeDay(page, '2026-12-22')
  await openDay(page, '2026-12-15')
  const edit = await openEditRow(page, '删以后')
  await fillEventTitle(edit, '往前改')
  await saveMain(edit)
  await saveScope(page, '全部')
  await expect(edit).toHaveCount(0, { timeout: 10000 })
  const all = await listAllEvents(page)
  const saved = all.events.find((item) => item.id === id)
  expect(saved?.title).toBe('往前改')
  expect(String(saved?.rule.rrule ?? '')).toContain('UNTIL=20261221')
  expect(
    all.overrides.some(
      (item) => item.eventId === id && item.patch.title === '往前改',
    ),
  ).toBe(false)
  await expect(
    cell(page, '2026-12-22').locator('.hd-bar').filter({ hasText: '往前改' }),
  ).toHaveCount(0)
})

test('39. 第 6 节 3：删这次回应丢了，另一台手机在别的一次写备注，点开时备注还在也存得上', async ({
  page,
}, testInfo) => {
  await prepareExtraEditUser(page, testInfo, 8)
  const id = await createEvent(page, {
    title: '删丢回应',
    date: '2026-12-01',
    startTime: '18:00',
    endTime: '19:00',
    repeat: { type: 'weekly' },
  })
  await gotoCalendar(page)
  await openDay(page, '2026-12-15')
  const sheet = await openEditRow(page, '删丢回应')
  let lost = true
  await page.route(
    (url) => url.pathname === `/api/events/${id}`,
    async (route) => {
      if (route.request().method() !== 'DELETE') {
        await route.continue()
        return
      }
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
    },
  )
  await sheet.getByRole('button', { name: '删除', exact: true }).click()
  const scope = dialog(page, '删哪几次？')
  await waitSheetIn(scope)
  await chooseRadio(scope, '删哪几次', '只这一次')
  await scope.getByRole('button', { name: '删除', exact: true }).click()
  await expect(sheet).toHaveCount(0)
  await expect(undoToast(page)).toContainText('没删掉，已经放回来了')
  await page.unroute((url) => url.pathname === `/api/events/${id}`)
  await patchOccurrenceViaApi(page, id, '2026-12-22', {
    date: '2026-12-22',
    note: '另一台在 22 写的备注',
  })
  await closeDay(page, '2026-12-15')
  await openDay(page, '2026-12-22')
  const edit = await openEditRow(page, '删丢回应')
  await expect(
    edit.getByLabel('备注', { exact: true }),
  ).toHaveValue('另一台在 22 写的备注')
  await fillEventTitle(edit, '只改标题')
  await saveMain(edit)
  await saveScope(page, '只这一次')
  await expect(edit).toHaveCount(0, { timeout: 10000 })
  const all = await listAllEvents(page)
  const override = all.overrides.find(
    (item) => item.eventId === id && item.occurrenceDate === '2026-12-22',
  )
  expect(override?.patch).toMatchObject({
    title: '只改标题',
    note: '另一台在 22 写的备注',
  })
})

test('40. 第 6 节 4：另一台手机先写备注，A 删了又撤销且重取失败，点开别的一次备注还在', async ({
  page,
}, testInfo) => {
  await prepareExtraEditUser(page, testInfo, 9)
  const id = await createEvent(page, {
    title: '撤销后备注',
    date: '2026-12-01',
    startTime: '18:00',
    endTime: '19:00',
    repeat: { type: 'weekly' },
  })
  await gotoCalendar(page)
  await patchOccurrenceViaApi(page, id, '2026-12-22', {
    date: '2026-12-22',
    note: 'B 的备注',
  })
  let failList = true
  const listHandler = async (route: import('@playwright/test').Route) => {
    if (failList && route.request().method() === 'GET') {
      await route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: '{"error":{"code":"INTERNAL","message":"坏了"}}',
      })
      return
    }
    await route.continue()
  }
  await page.route(/\/api\/events\?/, listHandler)
  await openDay(page, '2026-12-15')
  const sheet = await openEditRow(page, '撤销后备注')
  await sheet.getByRole('button', { name: '删除', exact: true }).click()
  const scope = dialog(page, '删哪几次？')
  await waitSheetIn(scope)
  await chooseRadio(scope, '删哪几次', '只这一次')
  await scope.getByRole('button', { name: '删除', exact: true }).click()
  await expect(sheet).toHaveCount(0)
  await expect(undoToast(page)).toContainText('已删除')
  await undoToast(page).getByRole('button', { name: '撤销' }).click()
  await expect(undoToast(page)).toHaveCount(0, { timeout: 10000 })
  failList = false
  await page.unroute(/\/api\/events\?/, listHandler)
  await closeDay(page, '2026-12-15')
  await openDay(page, '2026-12-22')
  const edit = await openEditRow(page, '撤销后备注')
  await expect(edit.getByLabel('备注', { exact: true })).toHaveValue(
    'B 的备注',
  )
  await fillEventTitle(edit, '备注还在')
  await saveMain(edit)
  await saveScope(page, '只这一次')
  await expect(edit).toHaveCount(0, { timeout: 10000 })
  const all = await listAllEvents(page)
  const override = all.overrides.find(
    (item) => item.eventId === id && item.occurrenceDate === '2026-12-22',
  )
  expect(override?.patch).toMatchObject({
    title: '备注还在',
    note: 'B 的备注',
  })
})

test('41. 第 6 节 5：点开第一次选这次和以后，回应丢了再改标题，能接着存上不锁', async ({
  page,
}, testInfo) => {
  await prepareExtraEditUser(page, testInfo, 10)
  const id = await createEvent(page, {
    title: '第一次以后',
    date: '2026-12-01',
    startTime: '18:00',
    endTime: '19:00',
    repeat: { type: 'weekly' },
  })
  await gotoCalendar(page)
  await openDay(page, '2026-12-01')
  const sheet = await openEditRow(page, '第一次以后')
  let lost = true
  const bodies: Array<Record<string, unknown>> = []
  await page.route(
    (url) => url.pathname === `/api/events/${id}`,
    async (route) => {
      if (route.request().method() !== 'PATCH') {
        await route.continue()
        return
      }
      bodies.push(route.request().postDataJSON() as Record<string, unknown>)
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
    },
  )
  await fillEventTitle(sheet, '第一版')
  await saveMain(sheet)
  await saveScope(page, '这次和以后')
  await expect(
    sheet.getByText('没存上，写的都还在，再点一次「保存」'),
  ).toBeVisible()
  await fillEventTitle(sheet, '第二版')
  await saveMain(sheet)
  await saveScope(page, '这次和以后')
  await expect(sheet).toHaveCount(0, { timeout: 10000 })
  await expect(
    sheet.getByText('这条安排已经变了，刷新一下再改'),
  ).toHaveCount(0)
  await page.unroute((url) => url.pathname === `/api/events/${id}`)
  expect(bodies).toHaveLength(2)
  expect(bodies[1]?.scope).toBe('all')
  expect(bodies[1]?.baseSaveId).not.toBe(bodies[0]?.baseSaveId)
  expect(
    (bodies[1]?.input as { title?: string } | undefined)?.title,
  ).toBe('第二版')
  const { events } = await listAllEvents(page)
  expect(events).toHaveLength(1)
  expect(events[0]?.title).toBe('第二版')
})

test('42. 第 6 节 6：改回原来的字再存，晚到的上一版会被拒绝，服务器还是原来的字', async ({
  page,
}, testInfo) => {
  await prepareExtraEditUser(page, testInfo, 11)
  const id = await createEvent(page, {
    title: '旧请求晚到',
    date: '2026-12-24',
  })
  await gotoCalendar(page)
  await openDay(page, '2026-12-24')
  const sheet = await openEditRow(page, '旧请求晚到')
  let lateBody: Record<string, unknown> | null = null
  let patchCount = 0
  await page.route(
    (url) => url.pathname === `/api/events/${id}`,
    async (route) => {
      if (route.request().method() !== 'PATCH') {
        await route.continue()
        return
      }
      patchCount += 1
      if (patchCount === 2) {
        lateBody = route.request().postDataJSON() as Record<string, unknown>
        await route.fulfill({
          status: 502,
          contentType: 'application/json',
          body: '{"error":{"code":"INTERNAL","message":"坏了"}}',
        })
        return
      }
      const response = await route.fetch()
      if (patchCount === 1) {
        await route.fulfill({
          status: 502,
          contentType: 'application/json',
          body: '{"error":{"code":"INTERNAL","message":"坏了"}}',
        })
        return
      }
      await route.fulfill({ response })
    },
  )
  await fillEventTitle(sheet, '甲')
  await saveMain(sheet)
  await expect(
    sheet.getByText('没存上，写的都还在，再点一次「保存」'),
  ).toBeVisible()
  await fillEventTitle(sheet, '乙')
  await saveMain(sheet)
  await expect(
    sheet.getByText('没存上，写的都还在，再点一次「保存」'),
  ).toBeVisible()
  await expect.poll(() => patchCount).toBe(2)
  await fillEventTitle(sheet, '甲')
  await saveMain(sheet)
  await expect(sheet).toHaveCount(0, { timeout: 10000 })
  await page.unroute((url) => url.pathname === `/api/events/${id}`)
  expect(patchCount).toBe(3)
  expect(lateBody).not.toBeNull()
  if (!lateBody) throw new Error('没记下晚到的请求')
  const replay = await page.evaluate(
    async ({ eventId, body }) => {
      const res = await fetch(`/api/events/${eventId}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      })
      return res.status
    },
    { eventId: id, body: lateBody },
  )
  expect(replay).toBe(409)
  const { events } = await listAllEvents(page)
  expect(events.find((item) => item.id === id)?.title).toBe('甲')
})

test('43. 第 6 节 7：存全部把日期往前挪一周，没看过月份的备注挪进眼前，重取没回来就点开改标题备注还在', async ({
  page,
}, testInfo) => {
  await prepareExtraEditUser(page, testInfo, 12)
  const id = await createEvent(page, {
    title: '跨月备注',
    date: '2026-12-01',
    startTime: '18:00',
    endTime: '19:00',
    repeat: { type: 'weekly' },
  })
  await patchOccurrenceViaApi(page, id, '2027-01-05', {
    date: '2027-01-05',
    note: '一月单独备注',
  })
  await gotoCalendar(page)
  await openDay(page, '2026-12-15')
  const sheet = await openEditRow(page, '跨月备注')
  await setDateField(page, sheet, '日期', '2026-12-08')
  let releaseHold = (): void => undefined
  const hold = new Promise<void>((resolve) => {
    releaseHold = resolve
  })
  let holdList = true
  const listHandler = async (route: import('@playwright/test').Route) => {
    if (holdList && route.request().method() === 'GET') {
      await hold
      try {
        await route.continue()
      } catch {
        // 测试结束时页面已经关掉，挂起的请求不用再管
      }
      return
    }
    await route.continue()
  }
  await page.route(/\/api\/events\?/, listHandler)
  await saveMain(sheet)
  await saveScope(page, '全部')
  await expect(sheet).toHaveCount(0, { timeout: 10000 })
  await expect(cell(page, '2026-12-29').locator('.hd-bar')).toContainText(
    '跨月备注',
  )
  // 存「全部」改了日期后，页面会把选中挪到新日期 12 月 8 日，并自动收起原来点开的 12 月 15 日。
  await expect(cell(page, '2026-12-08')).toHaveAttribute('data-selected', '')
  await showDay(page, '2026-12-29')
  await expect(dayRow(page, '跨月备注')).toBeVisible({ timeout: 10000 })
  await page
    .locator('.hd-dayview .hd-row')
    .filter({ hasText: '跨月备注' })
    .first()
    .locator('button.hd-row__main')
    .evaluate((element) => {
      ;(element as HTMLElement).click()
    })
  const edit = dialog(page, '改日程')
  await waitSheetIn(edit)
  await expect(edit.getByLabel('备注', { exact: true })).toHaveValue(
    '一月单独备注',
  )
  await fillEventTitle(edit, '跨月改标题')
  await saveMain(edit)
  await saveScope(page, '只这一次')
  await expect(edit).toHaveCount(0, { timeout: 10000 })
  holdList = false
  releaseHold()
  await page.unroute(/\/api\/events\?/, listHandler)
  const all = await listAllEvents(page)
  const override = all.overrides.find(
    (item) =>
      item.eventId === id && item.patch.note === '一月单独备注',
  )
  expect(override?.patch).toMatchObject({
    title: '跨月改标题',
    note: '一月单独备注',
  })
})

test('44. 第 6 节 8：取得慢时先动手，一样能存、不一样锁住、取不到能重试；关了弹窗回来的不再动弹窗', async ({
  page,
}, testInfo) => {
  await prepareExtraEditUser(page, testInfo, 13)
  const sameId = await createEvent(page, {
    title: '慢取一样',
    date: '2026-12-24',
  })
  await gotoCalendar(page)
  await openDay(page, '2026-12-24')
  let releaseSame = (): void => undefined
  const sameGate = new Promise<void>((resolve) => {
    releaseSame = resolve
  })
  let arrivedSame = (): void => undefined
  const sameStarted = new Promise<void>((resolve) => {
    arrivedSame = resolve
  })
  const sameRoute = async (route: import('@playwright/test').Route) => {
    if (route.request().method() !== 'GET') {
      await route.continue()
      return
    }
    arrivedSame()
    await sameGate
    const response = await route.fetch()
    await route.fulfill({ response })
  }
  await page.route(
    (url) => url.pathname === `/api/events/${sameId}`,
    sameRoute,
  )
  const sameCard = page.locator('.hd-dayview')
  const sameRow = sameCard.locator('.hd-row').filter({ hasText: '慢取一样' }).first()
  await sameRow.locator('button.hd-row__main').click()
  const sameSheet = dialog(page, '改日程')
  await waitSheetIn(sameSheet)
  await sameStarted
  await expect(sameSheet.locator('button[data-loading]')).toContainText(
    '加载中',
  )
  await expect(
    sameSheet.getByRole('button', { name: '删除', exact: true }),
  ).toBeDisabled()
  await fillEventTitle(sameSheet, '先改的')
  releaseSame()
  await expect(
    sameSheet.locator('button[data-loading]'),
  ).toHaveCount(0, { timeout: 10000 })
  await saveMain(sameSheet)
  await expect(sameSheet).toHaveCount(0, { timeout: 10000 })
  await page.unroute((url) => url.pathname === `/api/events/${sameId}`)
  expect(
    (await listAllEvents(page)).events.find((item) => item.id === sameId)
      ?.title,
  ).toBe('先改的')

  const diffId = await createEvent(page, {
    title: '慢取变了',
    date: '2026-12-24',
  })
  await page.reload()
  await expect(heading(page, '12月')).toBeVisible({ timeout: 15000 })
  await openDay(page, '2026-12-24')
  let releaseDiff = (): void => undefined
  const diffGate = new Promise<void>((resolve) => {
    releaseDiff = resolve
  })
  let arrivedDiff = (): void => undefined
  const diffStarted = new Promise<void>((resolve) => {
    arrivedDiff = resolve
  })
  const diffRoute = async (route: import('@playwright/test').Route) => {
    if (route.request().method() !== 'GET') {
      await route.continue()
      return
    }
    arrivedDiff()
    await diffGate
    const response = await route.fetch()
    await route.fulfill({ response })
  }
  await page.route(
    (url) => url.pathname === `/api/events/${diffId}`,
    diffRoute,
  )
  const diffRow = page
    .locator('.hd-dayview .hd-row')
    .filter({ hasText: '慢取变了' })
    .first()
  await diffRow.locator('button.hd-row__main').click()
  const diffSheet = dialog(page, '改日程')
  await waitSheetIn(diffSheet)
  await diffStarted
  await fillEventTitle(diffSheet, '我改的')
  await patchEventAllViaApi(page, diffId, { note: '别的手机改的' })
  releaseDiff()
  await expect(
    diffSheet.getByText('这条安排已经变了，刷新一下再改'),
  ).toBeVisible({ timeout: 10000 })
  await expect(
    diffSheet.getByRole('button', { name: '保存', exact: true }),
  ).toBeDisabled()
  await expect(diffSheet.getByLabel('标题', { exact: true })).toHaveValue(
    '我改的',
  )
  await diffSheet.getByRole('button', { name: '取消', exact: true }).click()
  const leaveDiff = dialog(page, '改的不要了？')
  await expect(leaveDiff).toBeVisible()
  await leaveDiff.getByRole('button', { name: '不要了', exact: true }).click()
  await expect(diffSheet).toHaveCount(0)
  await page.unroute((url) => url.pathname === `/api/events/${diffId}`)

  const retryId = await createEvent(page, {
    title: '取不到重试',
    date: '2026-12-25',
  })
  await page.reload()
  await expect(heading(page, '12月')).toBeVisible({ timeout: 15000 })
  await openDay(page, '2026-12-25')
  let failGet = true
  const retryRoute = async (route: import('@playwright/test').Route) => {
    if (route.request().method() !== 'GET') {
      await route.continue()
      return
    }
    if (failGet) {
      failGet = false
      await route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: '{"error":{"code":"INTERNAL","message":"坏了"}}',
      })
      return
    }
    await route.continue()
  }
  await page.route(
    (url) => url.pathname === `/api/events/${retryId}`,
    retryRoute,
  )
  const retryRow = page
    .locator('.hd-dayview .hd-row')
    .filter({ hasText: '取不到重试' })
    .first()
  await retryRow.locator('button.hd-row__main').click()
  const retrySheet = dialog(page, '改日程')
  await waitSheetIn(retrySheet)
  await expect(
    retrySheet.getByText('安排没加载出来'),
  ).toBeVisible({ timeout: 10000 })
  await fillEventTitle(retrySheet, '重试后改')
  await expect(
    retrySheet.getByRole('button', { name: '保存', exact: true }),
  ).toBeDisabled()
  const retryLoaded = page.waitForResponse(
    (res) =>
      res.url().endsWith(`/api/events/${retryId}`) &&
      res.request().method() === 'GET' &&
      res.ok(),
  )
  await retrySheet.getByRole('button', { name: '重试', exact: true }).click()
  await retryLoaded
  await expect(
    retrySheet.getByText('安排没加载出来'),
  ).toHaveCount(0, { timeout: 10000 })
  await expect(
    retrySheet.locator('button[data-loading]'),
  ).toHaveCount(0, { timeout: 10000 })
  await saveMain(retrySheet)
  await expect(retrySheet).toHaveCount(0, { timeout: 10000 })
  await page.unroute((url) => url.pathname === `/api/events/${retryId}`)
  expect(
    (await listAllEvents(page)).events.find((item) => item.id === retryId)
      ?.title,
  ).toBe('重试后改')

  const closedId = await createEvent(page, {
    title: '关掉才回来',
    date: '2026-12-26',
  })
  await page.reload()
  await expect(heading(page, '12月')).toBeVisible({ timeout: 15000 })
  await openDay(page, '2026-12-26')
  let releaseClosed = (): void => undefined
  const closedGate = new Promise<void>((resolve) => {
    releaseClosed = resolve
  })
  let arrivedClosed = (): void => undefined
  const closedStarted = new Promise<void>((resolve) => {
    arrivedClosed = resolve
  })
  const closedRoute = async (route: import('@playwright/test').Route) => {
    if (route.request().method() !== 'GET') {
      await route.continue()
      return
    }
    arrivedClosed()
    await closedGate
    const response = await route.fetch()
    await route.fulfill({ response })
  }
  await page.route(
    (url) => url.pathname === `/api/events/${closedId}`,
    closedRoute,
  )
  const closedRow = page
    .locator('.hd-dayview .hd-row')
    .filter({ hasText: '关掉才回来' })
    .first()
  await closedRow.locator('button.hd-row__main').click()
  const closedSheet = dialog(page, '改日程')
  await waitSheetIn(closedSheet)
  await closedStarted
  await closedSheet.getByRole('button', { name: '取消', exact: true }).click()
  await expect(closedSheet).toHaveCount(0)
  await patchEventAllViaApi(page, closedId, { title: '关掉后服务器' })
  releaseClosed()
  await expect(dayRow(page, '关掉后服务器')).toBeVisible({ timeout: 10000 })
  await page.unroute((url) => url.pathname === `/api/events/${closedId}`)
})

test('45. 刚打开日历按住今天那格的农历小字，松手前数据到了换掉字，仍然展开那一天', async ({
  page,
  browserName,
}) => {
  const { release, started } =
    await prepareMockCalendarWithHeldEvents(page)
  await started
  const todayCell = cell(page, '2026-12-24')
  const lunar = todayCell.locator('.hd-cell__lunar')
  await expect(lunar).toHaveText('平安夜')
  const oldLunar = await lunar.elementHandle()
  if (!oldLunar) throw new Error('找不到今天那格的农历小字')
  const box = await lunar.boundingBox()
  if (!box) throw new Error('找不到今天那格的小字位置')
  const x = box.x + box.width / 2
  const y = box.y + box.height / 2

  // 安卓用 CDP 真触摸，苹果用真鼠标：按在农历小字上，先别松手。
  const touchClient =
    browserName === 'chromium'
      ? await page.context().newCDPSession(page)
      : null
  if (touchClient) {
    await touchClient.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [{ x, y, id: 1, radiusX: 2, radiusY: 2, force: 1 }],
    })
  } else {
    await page.mouse.move(x, y)
    await page.mouse.down()
  }

  // 松手前数据到了：格子里整块换掉，原来那个小字节点被换走。
  release()
  await expect(
    todayCell.locator('.hd-bar').filter({ hasText: '数据到了' }),
  ).toBeVisible()
  expect(await oldLunar.evaluate((element) => element.isConnected)).toBe(false)
  await expect(todayCell).toHaveAttribute('aria-current', 'date')

  // 松手：仍然点中今天那格，展开那一天。
  if (touchClient) {
    await touchClient.send('Input.dispatchTouchEvent', {
      type: 'touchEnd',
      touchPoints: [],
    })
    await touchClient.detach()
  } else {
    await page.mouse.up()
  }
  await expect(todayCell).toHaveAttribute('aria-expanded', 'true')
  await waitDaySettled(page)
  await expect(dayCard(page)).toHaveAttribute('data-date', '2026-12-24')
})
