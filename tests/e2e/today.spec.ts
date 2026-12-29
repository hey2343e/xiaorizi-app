/// <reference lib="dom" />
import { expect, test } from '@playwright/test'
import type { Locator, Page, TestInfo } from '@playwright/test'
import { v7 as uuidv7 } from 'uuid'
import {
  clickNav,
  expectTodayPage,
  gotoAccountSettingsViaMe,
} from './helpers.ts'
import {
  dialog,
  fillEventTitle,
  setDateField,
  waitSheetIn,
} from './calendar-edit-helpers.ts'
import {
  installClock,
  undoToast,
} from './calendar-data-helpers.ts'
import { accountAt } from './accounts.ts'

const FIXED_TIME = new Date('2026-12-24T09:00:00+08:00')

interface TodayUser {
  username: string
  nickname: string
  password: string
}

/** 今天页用自己的账号池，不和分类、返回键用例共用。 */
function userFor(testInfo: TestInfo, slot: number): TodayUser {
  return accountAt(testInfo, 'todayUsers', slot)
}

async function apiOrigin(page: Page): Promise<string> {
  const res = await page.request.get('/api/setup/status')
  expect(res.ok()).toBe(true)
  return new URL(res.url()).origin
}

async function loginApi(
  page: Page,
  origin: string,
  user: TodayUser,
): Promise<void> {
  const res = await page.request.post(`${origin}/api/auth/login`, {
    headers: { origin },
    data: { username: user.username, password: user.password },
  })
  expect(res.ok(), `${user.username} 登录`).toBe(true)
}

async function patchPrefs(
  page: Page,
  origin: string,
  festival: boolean,
): Promise<void> {
  const res = await page.request.patch(`${origin}/api/prefs`, {
    headers: { origin },
    data: { effects: { festival } },
  })
  expect(res.ok()).toBe(true)
}

async function prepare(
  page: Page,
  testInfo: TestInfo,
  slot: number,
  options: {
    time?: Date
    festival?: boolean
    open?: boolean
  } = {},
): Promise<{ user: TodayUser; origin: string }> {
  const user = userFor(testInfo, slot)
  await installClock(page, options.time ?? FIXED_TIME)
  const origin = await apiOrigin(page)
  await loginApi(page, origin, user)
  await patchPrefs(page, origin, options.festival ?? false)
  if (options.open !== false) {
    await page.goto('/')
    await expectTodayPage(page)
  }
  return { user, origin }
}

interface CreateEventInput {
  title: string
  date: string
  kind?: 'event' | 'deadline'
  allDay?: boolean
  startTime?: string | null
  endTime?: string | null
  repeat?: Record<string, unknown>
}

async function createEventApi(
  page: Page,
  origin: string,
  input: CreateEventInput,
): Promise<string> {
  const id = uuidv7()
  const saveId = uuidv7()
  const body = {
    kind: input.kind ?? 'event',
    title: input.title,
    note: '',
    date: input.date,
    allDay: input.allDay ?? false,
    startTime: input.allDay ? null : (input.startTime ?? '09:00'),
    endTime: input.allDay ? null : (input.endTime ?? '10:00'),
    categoryId: null,
    remindMinutes: null,
    repeat: input.repeat ?? { type: 'none' },
  }
  if (body.kind === 'deadline' && input.endTime === undefined) {
    body.endTime = null
    body.startTime = input.allDay ? null : (input.startTime ?? '23:59')
  }
  const res = await page.request.post(`${origin}/api/events`, {
    headers: { origin, 'content-type': 'application/json' },
    data: { id, saveId, ...body },
  })
  expect(res.status(), await res.text()).toBe(201)
  return id
}

async function completeApi(
  page: Page,
  origin: string,
  eventId: string,
  date: string,
): Promise<void> {
  const res = await page.request.put(
    `${origin}/api/events/${eventId}/completion`,
    {
      headers: { origin, 'content-type': 'application/json' },
      data: { occurrenceDate: date, completed: true },
    },
  )
  expect(res.status()).toBe(200)
}

function listSection(page: Page, title: string): Locator {
  return page
    .locator('section')
    .filter({ has: page.getByRole('heading', { name: title, exact: true, level: 3 }) })
}

function row(scope: Locator, title: string): Locator {
  return scope.locator('.hd-row').filter({ hasText: title }).first()
}

function checkbox(scope: Locator, title: string): Locator {
  return scope.getByRole('checkbox', { name: `完成：${title}` })
}

function addButton(page: Page): Locator {
  return page.locator('.hd-topbar__tools button[aria-label="添加日程"]')
}

function refreshButton(page: Page): Locator {
  return page.locator('.hd-topbar__tools button[aria-label="刷新"]')
}

async function saveSheet(sheet: Locator): Promise<void> {
  await sheet.getByRole('button', { name: '保存', exact: true }).click()
  await expect(sheet).toHaveCount(0, { timeout: 10000 })
}

async function openAdd(page: Page): Promise<Locator> {
  await addButton(page).click()
  const sheet = dialog(page, '添加日程')
  await waitSheetIn(sheet)
  return sheet
}

async function swipeDelete(page: Page, scope: Locator, title: string): Promise<void> {
  const swipe = scope.locator('.hd-swipe').filter({ hasText: title }).first()
  const box = await swipe.locator('.hd-swipe__content').boundingBox()
  if (!box) throw new Error('找不到今天页可左滑的行')
  const y = box.y + box.height / 2
  await page.mouse.move(box.x + box.width * 0.82, y)
  await page.mouse.down()
  for (let step = 1; step <= 8; step += 1) {
    await page.mouse.move(box.x + box.width * (0.82 - step * 0.07), y)
    await page.waitForTimeout(6)
  }
  await page.mouse.up()
  await expect(swipe).toHaveAttribute('data-open', '')
  await swipe
    .getByRole('button', { name: `删除：${title}`, exact: true })
    .click()
}

interface SeenRequest {
  from: string | null
  to: string | null
}

function trackCalendarRequests(page: Page): {
  events: SeenRequest[]
  categories: number
} {
  const tracker = { events: [] as SeenRequest[], categories: 0 }
  page.on('request', (request) => {
    const url = new URL(request.url())
    if (request.method() !== 'GET') return
    if (url.pathname === '/api/events') {
      tracker.events.push({
        from: url.searchParams.get('from'),
        to: url.searchParams.get('to'),
      })
    }
    if (url.pathname === '/api/categories') tracker.categories += 1
  })
  return tracker
}

/** 逐帧记录页面上有没有骨架屏、指定内容有没有出现。 */
async function startFrameWatch(
  page: Page,
  contentText: string,
): Promise<void> {
  await page.evaluate((text) => {
    const state = window as unknown as {
      __todayFrames?: Array<{ skeleton: boolean; content: boolean }>
      __todayFrameStop?: boolean
    }
    state.__todayFrames = []
    state.__todayFrameStop = false
    const sample = (): void => {
      if (state.__todayFrameStop) return
      state.__todayFrames?.push({
        skeleton: document.querySelector('.hd-skeleton') !== null,
        content: (document.body.textContent ?? '').includes(text),
      })
      window.requestAnimationFrame(sample)
    }
    window.requestAnimationFrame(sample)
  }, contentText)
}

async function stopFrameWatch(
  page: Page,
): Promise<Array<{ skeleton: boolean; content: boolean }>> {
  return page.evaluate(() => {
    const state = window as unknown as {
      __todayFrames?: Array<{ skeleton: boolean; content: boolean }>
      __todayFrameStop?: boolean
    }
    state.__todayFrameStop = true
    return state.__todayFrames ?? []
  })
}

/** 让日程 / 分类的 GET 慢 1 秒，方便逐帧确认有没有闪骨架屏。 */
async function slowCalendarGets(
  page: Page,
  ms = 1000,
  options: { events?: boolean; categories?: boolean } = {},
): Promise<void> {
  const slowEvents = options.events ?? true
  const slowCategories = options.categories ?? false
  await page.route('**/api/events**', async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    if (
      slowEvents &&
      request.method() === 'GET' &&
      url.pathname === '/api/events'
    ) {
      await new Promise((resolve) => setTimeout(resolve, ms))
    }
    await route.continue()
  })
  await page.route('**/api/categories', async (route) => {
    if (slowCategories && route.request().method() === 'GET') {
      await new Promise((resolve) => setTimeout(resolve, ms))
    }
    await route.continue()
  })
}

async function expectNoSkeletonFrames(
  page: Page,
  frames: Array<{ skeleton: boolean; content: boolean }>,
): Promise<void> {
  expect(frames.length).toBeGreaterThan(0)
  expect(frames.some((frame) => frame.skeleton)).toBe(false)
  await expect(page.locator('.hd-skeleton')).toHaveCount(0)
}

async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const metrics = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
    bodyScrollWidth: document.body.scrollWidth,
  }))
  expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.clientWidth)
  expect(metrics.bodyScrollWidth).toBeLessThanOrEqual(metrics.clientWidth)
}

test('1. 没有安排：日期带小字、太阳空状态、只有 +，没有刷新按钮', async ({
  page,
}, testInfo) => {
  await prepare(page, testInfo, 30)
  await expect(
    page.locator('.hd-topbar__titles .hd-text-sub'),
  ).toHaveText('12月24日 周四 · 平安夜')
  await expect(page.locator('.hd-empty')).toBeVisible()
  await expect(page.locator('svg.hd-empty__art')).toHaveCount(1)
  await expect(page.getByText('今天很轻松', { exact: true })).toBeVisible()
  await expect(addButton(page)).toBeVisible()
  await expect(addButton(page)).toBeEnabled()
  await expect(refreshButton(page)).toHaveCount(0)
  await expect(
    page.getByRole('heading', { name: '以前没做完的' }),
  ).toHaveCount(0)
  await expect(page.getByRole('heading', { name: '日程' })).toHaveCount(0)
})

test('2. 今天的顺序：昨天跨半夜最前、全天、按钟点；勾的是昨天那一次，到点消失；截止写今天截止或过期了', async ({
  page,
}, testInfo) => {
  const { origin } = await prepare(page, testInfo, 31, {
    time: new Date('2026-12-24T00:15:00+08:00'),
    open: false,
  })
  const tailId = await createEventApi(page, origin, {
    title: '跨夜',
    date: '2026-12-23',
    startTime: '22:00',
    endTime: '00:30',
  })
  await createEventApi(page, origin, {
    title: '全天的事',
    date: '2026-12-24',
    allDay: true,
  })
  await createEventApi(page, origin, {
    title: '上午事',
    date: '2026-12-24',
    startTime: '09:00',
    endTime: '10:00',
  })
  await createEventApi(page, origin, {
    title: '下午事',
    date: '2026-12-24',
    startTime: '14:00',
    endTime: '15:00',
  })
  await createEventApi(page, origin, {
    title: '今晚截止',
    date: '2026-12-24',
    kind: 'deadline',
    startTime: '23:59',
  })
  await createEventApi(page, origin, {
    title: '已过期',
    date: '2026-12-24',
    kind: 'deadline',
    startTime: '00:10',
  })
  await page.goto('/')
  await expectTodayPage(page)

  const schedule = listSection(page, '日程')
  await expect(schedule).toBeVisible()
  await expect(schedule.locator('.hd-row__title')).toHaveText([
    '跨夜',
    '全天的事',
    '已过期',
    '上午事',
    '下午事',
    '今晚截止',
  ])
  const tailRow = row(schedule, '跨夜')
  await expect(tailRow.locator('.hd-row__time')).toContainText('昨天')
  await expect(tailRow.locator('.hd-row__time')).toContainText('22:00')
  await expect(tailRow).toContainText('到今天 00:30')
  await expect(row(schedule, '全天的事').locator('.hd-row__time')).toHaveText('全天')
  await expect(row(schedule, '今晚截止')).toContainText('今天截止')
  await expect(row(schedule, '已过期')).toContainText('过期了')
  await expect(row(schedule, '已过期').locator('.hd-tag svg')).toHaveCount(1)

  const requestPromise = page.waitForRequest(
    (request) =>
      request.url().includes('/completion') &&
      request.method() === 'PUT' &&
      request.url().includes(tailId),
  )
  const responsePromise = page.waitForResponse(
    (response) =>
      response.url().includes('/completion') &&
      response.request().method() === 'PUT',
  )
  await checkbox(schedule, '跨夜').click()
  const request = await requestPromise
  await responsePromise
  expect(request.postDataJSON()).toMatchObject({
    occurrenceDate: '2026-12-23',
    completed: true,
  })
  await expect(tailRow).toHaveAttribute('data-done', '')

  // 到了 00:30 那一刻就不再出现
  await page.clock.fastForward(15 * 60 * 1000 + 1000)
  await expect(row(schedule, '跨夜')).toHaveCount(0)
  await expect(row(schedule, '全天的事')).toBeVisible()
})

test('3. 以前没做完的：只找 30 天、近的在前、超过 3 条先露 2 条；勾了留着，刷新和离开页面才收走', async ({
  page,
}, testInfo) => {
  const { origin } = await prepare(page, testInfo, 32, { open: false })
  await createEventApi(page, origin, {
    title: '今天有安排',
    date: '2026-12-24',
    startTime: '09:00',
    endTime: '10:00',
  })
  await createEventApi(page, origin, {
    title: '太早',
    date: '2026-11-23',
    kind: 'deadline',
    startTime: '18:00',
  })
  const dates: [string, string][] = [
    ['甲', '2026-12-23'],
    ['乙', '2026-12-22'],
    ['丙', '2026-12-21'],
    ['丁', '2026-12-20'],
    ['戊', '2026-12-19'],
  ]
  for (const [title, date] of dates) {
    await createEventApi(page, origin, {
      title,
      date,
      kind: 'deadline',
      startTime: '18:00',
    })
  }
  const doneId = await createEventApi(page, origin, {
    title: '别显示的已做',
    date: '2026-12-18',
    kind: 'deadline',
    startTime: '18:00',
  })
  await completeApi(page, origin, doneId, '2026-12-18')
  await page.goto('/')
  await expectTodayPage(page)

  const late = listSection(page, '以前没做完的')
  await expect(late).toBeVisible()
  await expect(late.locator('.hd-row__title')).toHaveText(['甲', '乙'])
  await expect(late).not.toContainText('太早')
  await expect(late).not.toContainText('别显示的已做')
  await expect(row(late, '甲')).toContainText('12月23日 18:00')
  await expect(row(late, '甲')).toContainText('过期了')
  await expect(
    late.getByRole('button', { name: '还有 3 个', exact: true }),
  ).toBeVisible()
  await late.getByRole('button', { name: '还有 3 个', exact: true }).click()
  await expect(late.locator('.hd-row__title')).toHaveText([
    '甲',
    '乙',
    '丙',
    '丁',
    '戊',
  ])
  await late.getByRole('button', { name: '收起', exact: true }).click()
  await expect(late.locator('.hd-row__title')).toHaveText(['甲', '乙'])

  // 勾了留在原处划掉；点刷新才收走
  const saved = page.waitForResponse(
    (response) =>
      response.url().includes('/completion') &&
      response.request().method() === 'PUT',
  )
  await checkbox(late, '甲').click()
  await saved
  await expect(row(late, '甲')).toHaveAttribute('data-done', '')
  await expect(row(late, '甲')).toBeVisible()
  const refreshed = page.waitForResponse(
    (response) =>
      response.url().includes('/api/events') &&
      response.request().method() === 'GET',
  )
  await refreshButton(page).click()
  await refreshed
  await expect(row(late, '甲')).toHaveCount(0)
  await expect(late.locator('.hd-row__title')).toHaveText(['乙', '丙'])

  // 再勾一个，离开今天页再回来也收走
  const savedAgain = page.waitForResponse(
    (response) =>
      response.url().includes('/completion') &&
      response.request().method() === 'PUT',
  )
  await checkbox(late, '乙').click()
  await savedAgain
  await expect(row(late, '乙')).toHaveAttribute('data-done', '')
  await clickNav(page, '我的')
  await expect(page).toHaveURL('/me')
  await clickNav(page, '今天')
  await expectTodayPage(page)
  await expect(
    row(listSection(page, '以前没做完的'), '乙'),
  ).toHaveCount(0)
})

test('4. 加、改、删、撤销；加到或挪到别的日子提示去看看，点了去列表滑到那一天；以前的日子去月历选中；按返回一次回今天页', async ({
  page,
}, testInfo) => {
  const { origin } = await prepare(page, testInfo, 33, { open: false })
  await createEventApi(page, origin, {
    title: '原日常',
    date: '2026-12-24',
    startTime: '09:00',
    endTime: '10:00',
  })
  await createEventApi(page, origin, {
    title: '要删',
    date: '2026-12-24',
    startTime: '11:00',
    endTime: '12:00',
  })
  // 让日历的列表够长，能验证「去看看」真的滑到了那一天
  await createEventApi(page, origin, {
    title: '每天',
    date: '2026-12-24',
    startTime: '13:00',
    endTime: '14:00',
    repeat: { type: 'daily' },
  })
  await page.goto('/')
  await expectTodayPage(page)
  const schedule = listSection(page, '日程')
  await expect(row(schedule, '原日常')).toBeVisible()

  // 加到别的日子
  const addSheet = await openAdd(page)
  await fillEventTitle(addSheet, '加别天')
  await setDateField(page, addSheet, '日期', '2026-12-30')
  await saveSheet(addSheet)
  await expect(undoToast(page)).toContainText('加到 12月30日 周三 了')
  await undoToast(page).getByRole('button', { name: '去看看' }).click()
  await expect(page).toHaveURL('/calendar')
  await expect(
    page
      .getByRole('radiogroup', { name: '看哪种' })
      .getByRole('radio', { name: '列表', exact: true }),
  ).toBeChecked()
  const dec30 = page.locator('.hd-agenda__day[data-day="2026-12-30"]')
  await expect(dec30).toContainText('加别天')
  await expect
    .poll(async () => {
      const box = await page.locator('.hd-agenda__scroll').boundingBox()
      const target = await dec30.boundingBox()
      return box && target ? Math.round(target.y - box.y) : 999
    })
    .toBeLessThan(120)
  await page.goBack()
  await expectTodayPage(page)

  // 改日期挪到别的日子
  await row(listSection(page, '日程'), '原日常')
    .getByRole('button', { name: '原日常，点开修改' })
    .click()
  const editSheet = dialog(page, '改日程')
  await waitSheetIn(editSheet)
  await setDateField(page, editSheet, '日期', '2026-12-31')
  await saveSheet(editSheet)
  await expect(undoToast(page)).toContainText('挪到 12月31日 周四 了')
  await undoToast(page).getByRole('button', { name: '去看看' }).click()
  await expect(page).toHaveURL('/calendar')
  await expect(
    page.locator('.hd-agenda__day[data-day="2026-12-31"]'),
  ).toContainText('原日常')
  await page.goBack()
  await expectTodayPage(page)
  await expect(row(listSection(page, '日程'), '原日常')).toHaveCount(0)

  // 加到以前的日子：去月历选中那一天
  const pastSheet = await openAdd(page)
  await fillEventTitle(pastSheet, '过去加')
  await setDateField(page, pastSheet, '日期', '2026-12-20')
  await saveSheet(pastSheet)
  await expect(undoToast(page)).toContainText('加到 12月20日 周日 了')
  await undoToast(page).getByRole('button', { name: '去看看' }).click()
  await expect(page).toHaveURL('/calendar')
  await expect(
    page
      .getByRole('radiogroup', { name: '看哪种' })
      .getByRole('radio', { name: '月', exact: true }),
  ).toBeChecked()
  await expect(
    page.locator('.hd-page[data-at="now"] .hd-cell[data-date="2026-12-20"]'),
  ).toHaveAttribute('data-selected', '')
  await page.goBack()
  await expectTodayPage(page)

  // 左滑删除，撤销放回来
  await swipeDelete(page, listSection(page, '日程'), '要删')
  await expect(undoToast(page)).toContainText('已删除')
  await undoToast(page).getByRole('button', { name: '撤销', exact: true }).click()
  await expect(row(listSection(page, '日程'), '要删')).toBeVisible()
})

test('5. 今天页勾了去日历也是勾的；没存上两边都弹回', async ({
  page,
}, testInfo) => {
  const { origin } = await prepare(page, testInfo, 34, { open: false })
  await createEventApi(page, origin, {
    title: '一起勾',
    date: '2026-12-24',
    startTime: '09:00',
    endTime: '10:00',
  })
  await page.goto('/')
  await expectTodayPage(page)
  const schedule = listSection(page, '日程')
  const saved = page.waitForResponse(
    (response) =>
      response.url().includes('/completion') &&
      response.request().method() === 'PUT',
  )
  await checkbox(schedule, '一起勾').click()
  await saved
  await expect(row(schedule, '一起勾')).toHaveAttribute('data-done', '')

  await clickNav(page, '日历')
  await expect(page.getByRole('heading', { name: '12月', level: 1 })).toBeVisible()
  await page
    .getByRole('radiogroup', { name: '看哪种' })
    .getByRole('radio', { name: '列表', exact: true })
    .click()
  const calendarDay = page.locator('.hd-agenda__day[data-day="2026-12-24"]')
  await expect(calendarDay).toContainText('一起勾')
  await expect(row(calendarDay, '一起勾')).toHaveAttribute('data-done', '')
  await clickNav(page, '今天')
  await expectTodayPage(page)
  // 默认收成一行：重新打开页面时已经做完的直接收着
  const backSchedule = listSection(page, '日程')
  const fold = backSchedule.getByRole('button', { name: '做完的 1 个' })
  await expect(fold).toBeVisible()
  await expect(
    backSchedule.locator('.hd-row__title').filter({ hasText: '一起勾' }),
  ).toHaveCount(0)
  await fold.click()
  await expect(fold).toHaveAttribute('aria-expanded', 'true')
  await expect(row(backSchedule, '一起勾')).toHaveAttribute(
    'data-done',
    '',
  )

  // 存不上：今天和日历都弹回
  await page.route('**/api/events/*/completion', (route) =>
    route.fulfill({
      status: 500,
      contentType: 'application/json',
      body: '{"error":{"code":"INTERNAL","message":"坏了"}}',
    }),
  )
  await checkbox(backSchedule, '一起勾').click()
  await expect(undoToast(page)).toContainText('没存上，已经改回来了')
  await expect(row(backSchedule, '一起勾')).toHaveAttribute(
    'data-done',
    '',
  )
  await expect(checkbox(backSchedule, '一起勾')).toHaveAttribute(
    'aria-checked',
    'true',
  )
  await clickNav(page, '日历')
  await page
    .getByRole('radiogroup', { name: '看哪种' })
    .getByRole('radio', { name: '列表', exact: true })
    .click()
  await expect(row(page.locator('.hd-agenda__day[data-day="2026-12-24"]'), '一起勾')).toHaveAttribute(
    'data-done',
    '',
  )
  await page.unroute('**/api/events/*/completion')
})

test('6. 正在取只放一个骨架屏、+ 照常；没取到写提示条和重试，不写今天很轻松；已经有内容时安静刷新失败不打扰', async ({
  page,
}, testInfo) => {
  await prepare(page, testInfo, 35, { open: false })
  let releaseEvents = (): void => undefined
  const gate = new Promise<void>((resolve) => {
    releaseEvents = resolve
  })
  let held = false
  await page.route('**/api/events**', async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    if (request.method() === 'GET' && url.pathname === '/api/events') {
      held = true
      await gate
    }
    await route.continue()
  })
  await page.goto('/')
  await expectTodayPage(page)
  const scheduleLoading = page
    .locator('[role="status"]')
    .filter({ hasText: '正在加载安排' })
  await expect(scheduleLoading).toBeVisible()
  await expect(scheduleLoading.locator('.hd-skeleton')).toHaveCount(4)
  await expect(page.locator('.sr-only').filter({ hasText: '正在加载安排' })).toHaveCount(1)
  await expect(addButton(page)).toBeEnabled()
  await expect(page.getByText('今天很轻松', { exact: true })).toHaveCount(0)
  expect(held).toBe(true)
  releaseEvents()
  await expect(page.getByText('今天很轻松', { exact: true })).toBeVisible()
  await page.unroute('**/api/events**')

  // 新打开时第一段失败：提示条 + 重试，不能写今天很轻松
  await prepare(page, testInfo, 36, { open: false })
  let failOnce = true
  await page.route('**/api/events**', async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    if (
      failOnce &&
      request.method() === 'GET' &&
      url.pathname === '/api/events'
    ) {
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
  await page.goto('/')
  await expectTodayPage(page)
  await expect(page.getByText('安排没加载出来', { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: '重试', exact: true })).toBeVisible()
  await page.waitForLoadState('networkidle')
  await expect(page.getByText('今天很轻松', { exact: true })).toHaveCount(0)
  await expect(addButton(page)).toBeVisible()
  await page.getByRole('button', { name: '重试', exact: true }).click()
  await expect(page.getByText('安排没加载出来', { exact: true })).toHaveCount(0)
  await expect(page.getByText('今天很轻松', { exact: true })).toBeVisible()
  await page.unroute('**/api/events**')

  // 已经有内容时，刷新失败安静，不弹提示条
  const third = await prepare(page, testInfo, 38, { open: false })
  await createEventApi(page, third.origin, {
    title: '安静刷新',
    date: '2026-12-24',
    startTime: '09:00',
    endTime: '10:00',
  })
  await page.goto('/')
  await expectTodayPage(page)
  const schedule = listSection(page, '日程')
  await expect(row(schedule, '安静刷新')).toBeVisible()
  let failedRequests = 0
  await page.route('**/api/events**', async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    if (request.method() === 'GET' && url.pathname === '/api/events') {
      failedRequests += 1
      await route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: '{"error":{"code":"INTERNAL","message":"坏了"}}',
      })
      return
    }
    await route.continue()
  })
  await refreshButton(page).click()
  await expect.poll(() => failedRequests).toBeGreaterThanOrEqual(1)
  await expect(row(schedule, '安静刷新')).toBeVisible()
  await expect(page.getByText('安排没加载出来', { exact: true })).toHaveCount(0)
  await expect(page.locator('.hd-toast')).toHaveCount(0)

  // 切回前台、恢复联网时各安静刷新一次
  const before = failedRequests
  await page.evaluate(() => {
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await expect.poll(() => failedRequests).toBeGreaterThanOrEqual(before + 1)
  const afterVisible = failedRequests
  await page.evaluate(() => {
    window.dispatchEvent(new Event('online'))
  })
  await expect.poll(() => failedRequests).toBeGreaterThanOrEqual(afterVisible + 1)
  await expect(row(schedule, '安静刷新')).toBeVisible()
  await expect(page.getByText('安排没加载出来', { exact: true })).toHaveCount(0)
  await page.unroute('**/api/events**')
})

test('7. 断网能看不能改；恢复联网安静刷新', async ({ page }, testInfo) => {
  const { origin } = await prepare(page, testInfo, 39, { open: false })
  await createEventApi(page, origin, {
    title: '断网看',
    date: '2026-12-24',
    startTime: '09:00',
    endTime: '10:00',
  })
  await page.goto('/')
  await expectTodayPage(page)
  const schedule = listSection(page, '日程')
  await expect(row(schedule, '断网看')).toBeVisible()
  let onlineRefreshes = 0
  page.on('request', (request) => {
    const url = new URL(request.url())
    if (request.method() === 'GET' && url.pathname === '/api/events') {
      onlineRefreshes += 1
    }
  })
  await page.context().setOffline(true)
  await expect(page.locator('.hd-offline')).toContainText(
    '网络已断开，暂时不能修改',
  )
  await expect(row(schedule, '断网看')).toBeVisible()
  await expect(addButton(page)).toBeDisabled()
  await expect(checkbox(schedule, '断网看')).toBeDisabled()
  await expect(schedule.locator('.hd-swipe')).toHaveCount(0)
  await expect(schedule.locator('.hd-row__main button')).toHaveCount(0)
  await page.unroute('**/api/events**')

  await page.context().setOffline(false)
  await expect(page.locator('.hd-offline')).toHaveCount(0)
  await expect.poll(() => onlineRefreshes).toBeGreaterThanOrEqual(1)
  await expect(addButton(page)).toBeEnabled()
  await expect(checkbox(schedule, '断网看')).toBeEnabled()
})

test('8. 过半夜自动换天，日期小字和两块内容跟着换', async ({
  page,
}, testInfo) => {
  const { origin } = await prepare(page, testInfo, 40, {
    time: new Date('2026-12-23T23:59:30+08:00'),
    open: false,
  })
  await createEventApi(page, origin, {
    title: '昨晚事',
    date: '2026-12-23',
    startTime: '09:00',
    endTime: '10:00',
  })
  await createEventApi(page, origin, {
    title: '今天事',
    date: '2026-12-24',
    startTime: '09:00',
    endTime: '10:00',
  })
  await page.goto('/')
  await expectTodayPage(page)
  await expect(
    page.locator('.hd-topbar__titles .hd-text-sub'),
  ).toHaveText('12月23日 周三')
  await expect(row(listSection(page, '日程'), '昨晚事')).toBeVisible()
  await expect(row(listSection(page, '日程'), '今天事')).toHaveCount(0)

  await page.clock.setFixedTime(new Date('2026-12-24T00:00:30+08:00'))
  await page.evaluate(() => {
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await expect(
    page.locator('.hd-topbar__titles .hd-text-sub'),
  ).toHaveText('12月24日 周四 · 平安夜')
  await expect(row(listSection(page, '日程'), '今天事')).toBeVisible()
  await expect(row(listSection(page, '日程'), '昨晚事')).toHaveCount(0)
})

test('9. 和日历来回切用同一个仓库；每进一次页面同一段只取一次', async ({
  page,
}, testInfo) => {
  const { origin } = await prepare(page, testInfo, 41, { open: false })
  await createEventApi(page, origin, {
    title: '数请求',
    date: '2026-12-24',
    startTime: '09:00',
    endTime: '10:00',
  })
  const requests: string[] = []
  page.on('request', (request) => {
    const url = new URL(request.url())
    if (request.method() === 'GET' && url.pathname === '/api/events') {
      requests.push(`${url.searchParams.get('from')}..${url.searchParams.get('to')}`)
    }
  })
  await page.goto('/')
  await expectTodayPage(page)
  await expect(row(listSection(page, '日程'), '数请求')).toBeVisible()
  // 首页只多一个 daily=1 请求，取今天起往后一年的每日截止
  expect(requests).toEqual([
    '2026-11-01..2026-12-31',
    '2026-12-24..2027-12-25',
  ])

  requests.length = 0
  await clickNav(page, '日历')
  await expect(page.getByRole('heading', { name: '12月', level: 1 })).toBeVisible()
  await expect.poll(() => requests.length).toBe(1)
  await page.waitForTimeout(200)
  expect(requests).toEqual(['2026-11-01..2027-01-31'])

  requests.length = 0
  await clickNav(page, '今天')
  await expectTodayPage(page)
  await expect(row(listSection(page, '日程'), '数请求')).toBeVisible()
  await expect.poll(() => requests.length).toBe(2)
  await page.waitForTimeout(200)
  expect(requests).toEqual([
    '2026-11-01..2026-12-31',
    '2026-12-24..2027-12-25',
  ])

  requests.length = 0
  await clickNav(page, '日历')
  await expect(page.getByRole('heading', { name: '12月', level: 1 })).toBeVisible()
  await expect.poll(() => requests.length).toBe(1)
  await page.waitForTimeout(200)
  expect(requests).toEqual(['2026-11-01..2027-01-31'])
})

test('10. 换用户登录后不露出前一个人的安排', async ({
  page,
}, testInfo) => {
  const { user: userA } = await prepare(page, testInfo, 42, { open: false })
  const userB = userFor(testInfo, 43)
  await createEventApi(
    page,
    new URL((await page.request.get('/api/setup/status')).url()).origin,
    {
      title: '甲专属安排',
      date: '2026-12-24',
      startTime: '09:00',
      endTime: '10:00',
    },
  )
  await page.goto('/')
  await expectTodayPage(page)
  await expect(row(listSection(page, '日程'), '甲专属安排')).toBeVisible()
  await gotoAccountSettingsViaMe(page)
  await page.getByRole('button', { name: '退出登录' }).click()
  await expect(page).toHaveURL(/\/(login|setup)$/)

  const origin = await apiOrigin(page)
  const statusRes = await page.request.get('/api/setup/status')
  const { needed } = (await statusRes.json()) as { needed: boolean }
  if (needed) {
    await loginApi(page, origin, userB)
    await page.goto('/')
  } else {
    await page.getByLabel('用户名').fill(userB.username)
    await page.getByLabel('密码', { exact: true }).fill(userB.password)
    await page.getByRole('button', { name: '登录', exact: true }).click()
  }
  await expectTodayPage(page)
  await expect(page.locator('.hd-empty')).toBeVisible()
  await expect(page.getByText('今天很轻松', { exact: true })).toBeVisible()
  await expect(page.getByText('甲专属安排', { exact: true })).toHaveCount(0)
  expect(userA.username).not.toBe(userB.username)
})

test('11. 320 宽、125% 字号、超长标题没有横向滚动；减少动态效果照常使用', async ({
  page,
}, testInfo) => {
  const { origin } = await prepare(page, testInfo, 44, { open: false })
  await createEventApi(page, origin, {
    title:
      '这是一个特别特别特别长的标题用来检查窄屏幕和放大字号下会不会撑出横向滚动条以及自动换行是否正常显示',
    date: '2026-12-24',
    startTime: '09:00',
    endTime: '10:00',
  })
  await page.setViewportSize({ width: 320, height: 780 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/')
  await expectTodayPage(page)
  await page.evaluate(() => {
    document.documentElement.style.fontSize = '125%'
  })
  const schedule = listSection(page, '日程')
  const title = schedule.locator('.hd-row__title')
  await expect(title).toContainText('特别特别特别长')
  await expectNoHorizontalOverflow(page)
  const info = await title.evaluate((element) => {
    const style = getComputedStyle(element)
    return {
      whiteSpace: style.whiteSpace,
      textOverflow: style.textOverflow,
      scrollWidth: element.scrollWidth,
      clientWidth: element.clientWidth,
    }
  })
  expect(info.whiteSpace).not.toBe('nowrap')
  expect(info.textOverflow).not.toBe('ellipsis')
  expect(info.scrollWidth).toBeLessThanOrEqual(info.clientWidth + 1)

  // 减少动态效果时也能打开、关闭弹窗
  await schedule
    .locator('.hd-row')
    .filter({ hasText: '特别特别特别长' })
    .first()
    .getByRole('button', { name: /点开修改/ })
    .click()
  const sheet = dialog(page, '改日程')
  await waitSheetIn(sheet)
  await sheet.getByRole('button', { name: '取消', exact: true }).click()
  await expect(sheet).toHaveCount(0)
})

test('12. 节日装扮今天页照常：卡片上有堆积，每一行都点得到', async ({
  page,
}, testInfo) => {
  const { origin } = await prepare(page, testInfo, 45, {
    time: new Date('2026-12-25T10:00:00+08:00'),
    festival: true,
    open: false,
  })
  await createEventApi(page, origin, {
    title: '圣诞安排',
    date: '2026-12-25',
    startTime: '09:00',
    endTime: '10:00',
  })
  await createEventApi(page, origin, {
    title: '圣诞过期',
    date: '2026-12-20',
    kind: 'deadline',
    startTime: '18:00',
  })
  await page.goto('/')
  await expectTodayPage(page)
  await expect(page.locator('.hd-fest-line')).toBeVisible({ timeout: 15000 })
  await expect(page.locator('h1 .hd-fest-hat')).toHaveCount(1)
  await expect(page.locator('.hd-card .hd-fest-pile').first()).toBeVisible()
  const schedule = listSection(page, '日程')
  const late = listSection(page, '以前没做完的')
  await expect(row(schedule, '圣诞安排')).toBeVisible()
  await expect(row(late, '圣诞过期')).toBeVisible()

  const saved = page.waitForResponse(
    (response) =>
      response.url().includes('/completion') &&
      response.request().method() === 'PUT',
  )
  await checkbox(schedule, '圣诞安排').click()
  await saved
  await expect(row(schedule, '圣诞安排')).toHaveAttribute('data-done', '')

  for (const title of ['圣诞安排', '圣诞过期']) {
    const target = title === '圣诞安排' ? schedule : late
    await row(target, title)
      .getByRole('button', { name: `${title}，点开修改` })
      .click()
    const sheet = dialog(page, '改日程')
    await waitSheetIn(sheet)
    await sheet.getByRole('button', { name: '取消', exact: true }).click()
    await expect(sheet).toHaveCount(0)
  }
})


test('13. 再进今天页、日历页同一段各悄悄取一次，分类同批；慢时先显示已有的，取回来再换', async ({
  page,
}, testInfo) => {
  const { origin } = await prepare(page, testInfo, 46, { open: false })
  await createEventApi(page, origin, {
    title: '已有',
    date: '2026-12-24',
    startTime: '09:00',
    endTime: '10:00',
  })
  const tracker = trackCalendarRequests(page)
  await page.goto('/')
  await expectTodayPage(page)
  const schedule = listSection(page, '日程')
  await expect(row(schedule, '已有')).toBeVisible()
  tracker.events.length = 0
  tracker.categories = 0

  // 今天 → 我的 → 今天：同一段取一次，分类也一起取一次，先显示已有的
  await clickNav(page, '我的')
  await expect(page).toHaveURL('/me')
  await createEventApi(page, origin, {
    title: '别处加的',
    date: '2026-12-24',
    startTime: '11:00',
    endTime: '12:00',
  })
  await slowCalendarGets(page, 1000, { events: true, categories: true })
  await clickNav(page, '今天')
  await expectTodayPage(page)
  await expect(row(schedule, '已有')).toBeVisible()
  await expect(page.getByText('别处加的', { exact: true })).toHaveCount(0)
  await expect.poll(() => tracker.events.length).toBe(2)
  await expect.poll(() => tracker.categories).toBe(1)
  await expect(
    page.getByText('别处加的', { exact: true }),
  ).toBeVisible({ timeout: 5000 })
  await page.waitForTimeout(200)
  expect(tracker.events).toEqual([
    { from: '2026-11-01', to: '2026-12-31' },
    { from: '2026-12-24', to: '2027-12-25' },
  ])
  expect(tracker.categories).toBe(1)
  await page.unroute('**/api/events**')
  await page.unroute('**/api/categories')

  // 日历页进页面同样取一次，分类一起
  tracker.events.length = 0
  tracker.categories = 0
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
  await expect(
    page.getByRole('heading', { name: '12月', level: 1 }),
  ).toBeVisible()
  await calendarLoaded
  await expect.poll(() => tracker.events.length).toBe(1)
  await expect.poll(() => tracker.categories).toBe(1)
  await page.waitForTimeout(200)
  expect(tracker.events).toEqual([
    { from: '2026-11-01', to: '2027-01-31' },
  ])
  expect(tracker.categories).toBe(1)

  // 日历 → 设置 → 日历：同一段也正好一次，分类一起
  tracker.events.length = 0
  tracker.categories = 0
  await clickNav(page, '我的')
  await expect(page).toHaveURL('/me')
  await page.locator('.hd-note a[href="/settings/appearance"]').click()
  await expect(
    page.getByRole('heading', { name: '外观', level: 1 }),
  ).toBeVisible()
  await page.goBack()
  await expect(page).toHaveURL('/me')
  await slowCalendarGets(page, 1000, { events: true, categories: true })
  await clickNav(page, '日历')
  await expect(
    page.getByRole('heading', { name: '12月', level: 1 }),
  ).toBeVisible()
  await expect(page.locator('.hd-cal')).toBeVisible()
  await expect.poll(() => tracker.events.length).toBe(1)
  await expect.poll(() => tracker.categories).toBe(1)
  await page.waitForTimeout(1200)
  expect(tracker.events).toEqual([
    { from: '2026-11-01', to: '2027-01-31' },
  ])
  expect(tracker.categories).toBe(1)
  await page.unroute('**/api/events**')
  await page.unroute('**/api/categories')
})

test('14. 从日历切回今天页不闪骨架屏，先显示已有的；慢刷新失败也不打扰', async ({
  page,
}, testInfo) => {
  const { origin } = await prepare(page, testInfo, 47, { open: false })
  await createEventApi(page, origin, {
    title: '已经看过',
    date: '2026-12-24',
    startTime: '09:00',
    endTime: '10:00',
  })
  await page.goto('/')
  await expectTodayPage(page)
  const schedule = listSection(page, '日程')
  await expect(row(schedule, '已经看过')).toBeVisible()
  await clickNav(page, '日历')
  await expect(
    page.getByRole('heading', { name: '12月', level: 1 }),
  ).toBeVisible()
  await slowCalendarGets(page, 1000, { events: true, categories: true })
  await startFrameWatch(page, '已经看过')
  await clickNav(page, '今天')
  await expectTodayPage(page)
  await expect(row(schedule, '已经看过')).toBeVisible()
  await expect(page.locator('.hd-skeleton')).toHaveCount(0)
  await page.waitForTimeout(1200)
  const frames = await stopFrameWatch(page)
  await expectNoSkeletonFrames(page, frames)
  expect(frames.some((frame) => frame.content)).toBe(true)
  await expect(row(schedule, '已经看过')).toBeVisible()
  await page.unroute('**/api/events**')
  await page.unroute('**/api/categories')

  // 取过、但这次服务器出错：照常显示，不出提示条
  await clickNav(page, '日历')
  await expect(
    page.getByRole('heading', { name: '12月', level: 1 }),
  ).toBeVisible()
  let failed = 0
  await page.route('**/api/events**', async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    if (request.method() === 'GET' && url.pathname === '/api/events') {
      failed += 1
      await route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: '{"error":{"code":"INTERNAL","message":"坏了"}}',
      })
      return
    }
    await route.continue()
  })
  await startFrameWatch(page, '已经看过')
  await clickNav(page, '今天')
  await expectTodayPage(page)
  await expect(row(schedule, '已经看过')).toBeVisible()
  await expect.poll(() => failed).toBeGreaterThanOrEqual(1)
  await page.waitForTimeout(400)
  const failedFrames = await stopFrameWatch(page)
  await expectNoSkeletonFrames(page, failedFrames)
  await expect(page.getByText('安排没加载出来', { exact: true })).toHaveCount(0)
  await expect(row(schedule, '已经看过')).toBeVisible()
  await page.unroute('**/api/events**')
})

test('15. 今天没有安排时，切回今天页马上写今天很轻松，不闪骨架屏', async ({
  page,
}, testInfo) => {
  await prepare(page, testInfo, 48, { open: false })
  await page.goto('/')
  await expectTodayPage(page)
  await expect(page.getByText('今天很轻松', { exact: true })).toBeVisible()
  await clickNav(page, '日历')
  await expect(
    page.getByRole('heading', { name: '12月', level: 1 }),
  ).toBeVisible()
  await slowCalendarGets(page, 1000, { events: true, categories: true })
  await startFrameWatch(page, '今天很轻松')
  await clickNav(page, '今天')
  await expectTodayPage(page)
  await expect(
    page.getByText('今天很轻松', { exact: true }),
  ).toBeVisible({ timeout: 600 })
  await expect(page.locator('.hd-skeleton')).toHaveCount(0)
  await page.waitForTimeout(1200)
  const frames = await stopFrameWatch(page)
  await expectNoSkeletonFrames(page, frames)
  await expect(page.getByText('今天很轻松', { exact: true })).toBeVisible()
  await page.unroute('**/api/events**')
  await page.unroute('**/api/categories**')
})

test('16. 第一次打开还没取完就切到日历再切回来，还是骨架屏，不能写今天很轻松', async ({
  page,
}, testInfo) => {
  await prepare(page, testInfo, 49, { open: false })
  let release = (): void => undefined
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  await page.route('**/api/events**', async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    if (request.method() === 'GET' && url.pathname === '/api/events') {
      await gate
    }
    await route.continue()
  })
  await page.goto('/')
  await expectTodayPage(page)
  await expect(page.locator('.hd-skeleton').first()).toBeVisible()
  await expect(page.getByText('今天很轻松', { exact: true })).toHaveCount(0)
  await clickNav(page, '日历')
  await expect(
    page.getByRole('heading', { name: '12月', level: 1 }),
  ).toBeVisible()
  await clickNav(page, '今天')
  await expectTodayPage(page)
  await expect(page.locator('.hd-skeleton').first()).toBeVisible()
  await expect(page.getByText('今天很轻松', { exact: true })).toHaveCount(0)
  release()
  await expect(page.getByText('今天很轻松', { exact: true })).toBeVisible()
  await page.unroute('**/api/events**')
})

test('17. 取过以后断网再切回来，照常显示已有内容，不出安排没加载出来', async ({
  page,
}, testInfo) => {
  const { origin } = await prepare(page, testInfo, 50, { open: false })
  await createEventApi(page, origin, {
    title: '断网看',
    date: '2026-12-24',
    startTime: '09:00',
    endTime: '10:00',
  })
  await page.goto('/')
  await expectTodayPage(page)
  const schedule = listSection(page, '日程')
  await expect(row(schedule, '断网看')).toBeVisible()
  await clickNav(page, '日历')
  await expect(
    page.getByRole('heading', { name: '12月', level: 1 }),
  ).toBeVisible()
  await page.context().setOffline(true)
  await startFrameWatch(page, '断网看')
  await clickNav(page, '今天')
  await expectTodayPage(page)
  await expect(row(schedule, '断网看')).toBeVisible()
  await expect(page.locator('.hd-offline')).toContainText(
    '网络已断开，暂时不能修改',
  )
  await page.waitForTimeout(500)
  const frames = await stopFrameWatch(page)
  await expectNoSkeletonFrames(page, frames)
  await expect(page.getByText('安排没加载出来', { exact: true })).toHaveCount(0)
  await expect(page.getByText('今天很轻松', { exact: true })).toHaveCount(0)
  await expect(row(schedule, '断网看')).toBeVisible()
  await page.context().setOffline(false)
})

test('18. 甲看过退出，乙登录先看到骨架屏，不露甲的安排', async ({
  page,
}, testInfo) => {
  const { origin } = await prepare(page, testInfo, 51, { open: false })
  const userB = userFor(testInfo, 52)
  await createEventApi(page, origin, {
    title: '甲专属安排',
    date: '2026-12-24',
    startTime: '09:00',
    endTime: '10:00',
  })
  await page.goto('/')
  await expectTodayPage(page)
  await expect(
    row(listSection(page, '日程'), '甲专属安排'),
  ).toBeVisible()
  // 这条要在同一个页面里换人（不刷新页面），才能验到仓库清掉上一个人的月份记录。
  await page.route('**/api/setup/status', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: '{"needed":false}',
    }),
  )
  await gotoAccountSettingsViaMe(page)
  await page.getByRole('button', { name: '退出登录' }).click()
  await expect(page).toHaveURL(/\/login$/)

  await slowCalendarGets(page, 1000, { events: true, categories: true })
  await page.getByLabel('用户名').fill(userB.username)
  await page.getByLabel('密码', { exact: true }).fill(userB.password)
  await page.getByRole('button', { name: '登录', exact: true }).click()
  await expectTodayPage(page)
  await expect(page.locator('.hd-skeleton').first()).toBeVisible()
  await expect(page.getByText('今天很轻松', { exact: true })).toHaveCount(0)
  await expect(page.getByText('甲专属安排', { exact: true })).toHaveCount(0)
  await expect(page.getByText('今天很轻松', { exact: true })).toBeVisible({
    timeout: 5000,
  })
  await expect(page.getByText('甲专属安排', { exact: true })).toHaveCount(0)
})

test('19. 过了月底零点，新月份没取过还是骨架屏；取回来才显示', async ({
  page,
}, testInfo) => {
  const { origin } = await prepare(page, testInfo, 53, {
    time: new Date('2026-12-31T23:59:30+08:00'),
    open: false,
  })
  await createEventApi(page, origin, {
    title: '跨月',
    date: '2027-01-01',
    startTime: '09:00',
    endTime: '10:00',
  })
  await page.goto('/')
  await expectTodayPage(page)
  await expect(page.getByText('今天很轻松', { exact: true })).toBeVisible()
  await slowCalendarGets(page, 1000, { events: true, categories: true })
  await page.clock.setFixedTime(new Date('2027-01-01T00:00:30+08:00'))
  await page.evaluate(() => {
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await expect(
    page.locator('.hd-topbar__titles .hd-text-sub'),
  ).toContainText('1月1日 周五')
  await expect(page.locator('.hd-skeleton').first()).toBeVisible()
  await expect(page.getByText('今天很轻松', { exact: true })).toHaveCount(0)
  await expect(row(listSection(page, '日程'), '跨月')).toBeVisible({
    timeout: 5000,
  })
  await page.unroute('**/api/events**')
  await page.unroute('**/api/categories')
})

test('20. 农历代码没下载到，安排的行照常显示；小字失败不弹提示条，联网和切回前台各再试一次', async ({
  page,
}, testInfo) => {
  const { origin } = await prepare(page, testInfo, 54, { open: false })
  await createEventApi(page, origin, {
    title: '行不依赖农历',
    date: '2026-12-24',
    startTime: '09:00',
    endTime: '10:00',
  })
  let lunarAttempts = 0
  let allowLunar = false
  await page.route('**/*', async (route) => {
    const request = route.request()
    if (request.resourceType() === 'script' && /lunar/i.test(request.url())) {
      lunarAttempts += 1
      if (!allowLunar) {
        await route.abort()
        return
      }
    }
    await route.continue()
  })
  await page.goto('/')
  await expectTodayPage(page)
  const schedule = listSection(page, '日程')
  await expect(row(schedule, '行不依赖农历')).toBeVisible()
  await expect(
    page.locator('.hd-topbar__titles .hd-text-sub'),
  ).toHaveText('12月24日 周四')
  await expect.poll(() => lunarAttempts).toBeGreaterThanOrEqual(1)
  await expect(page.getByText('安排没加载出来', { exact: true })).toHaveCount(0)

  // 恢复联网再试一次（还是失败，只是不写小字，不出提示条）
  await page.evaluate(() => {
    window.dispatchEvent(new Event('online'))
  })
  await expect.poll(() => lunarAttempts).toBeGreaterThanOrEqual(2)
  await expect(
    page.locator('.hd-topbar__titles .hd-text-sub'),
  ).toHaveText('12月24日 周四')
  await expect(page.getByText('安排没加载出来', { exact: true })).toHaveCount(0)
  await expect(row(schedule, '行不依赖农历')).toBeVisible()

  // 切回前台再试一次，这次下载到了，补上小字，行一直在
  allowLunar = true
  await page.evaluate(() => {
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await expect(
    page.locator('.hd-topbar__titles .hd-text-sub'),
  ).toHaveText('12月24日 周四 · 平安夜')
  await expect(page.getByText('安排没加载出来', { exact: true })).toHaveCount(0)
  await expect(row(schedule, '行不依赖农历')).toBeVisible()
})

test('21. 核对先发后回、换段取数后发先回：没合并的 1 月不记取过，跨到 1 月 1 日先骨架屏再显示安排', async ({
  page,
}, testInfo) => {
  const { origin } = await prepare(page, testInfo, 55, { open: false })
  await createEventApi(page, origin, {
    title: '核对用',
    date: '2026-12-24',
    startTime: '09:00',
    endTime: '10:00',
  })
  await createEventApi(page, origin, {
    title: '新年安排',
    date: '2027-01-01',
    startTime: '10:00',
    endTime: '11:00',
  })
  await page.goto('/')
  await expectTodayPage(page)
  const schedule = listSection(page, '日程')
  await expect(row(schedule, '核对用')).toBeVisible()

  let calendarStarted: () => void = () => undefined
  const calendarGateSeen = new Promise<void>((resolve) => {
    calendarStarted = resolve
  })
  let releaseCalendar: () => void = () => undefined
  const calendarGate = new Promise<void>((resolve) => {
    releaseCalendar = resolve
  })
  let verifyStarted: () => void = () => undefined
  const verifyGateSeen = new Promise<void>((resolve) => {
    verifyStarted = resolve
  })
  let releaseVerify: () => void = () => undefined
  const verifyGate = new Promise<void>((resolve) => {
    releaseVerify = resolve
  })
  let calendarHeld = false
  let verifyHeld = false
  await page.route('**/api/events**', async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    if (
      request.method() === 'GET' &&
      url.pathname === '/api/events' &&
      url.searchParams.get('from') === '2026-11-01' &&
      url.searchParams.get('to') === '2027-01-31'
    ) {
      if (!calendarHeld) {
        calendarHeld = true
        calendarStarted()
        await calendarGate
      } else if (!verifyHeld) {
        verifyHeld = true
        verifyStarted()
        await verifyGate
      }
    }
    await route.continue()
  })
  await page.route('**/api/events/*/completion', (route) => route.abort())

  // 进日历页的取数先压着；页面先用今天页已有的 12 月安排画出来。
  await clickNav(page, '日历')
  await expect(
    page.getByRole('heading', { name: '12月', level: 1 }),
  ).toBeVisible()
  await calendarGateSeen
  const cell = page.locator(
    '.hd-page[data-at="now"] .hd-cell[data-date="2026-12-24"]',
  )
  await expect(cell).toContainText('核对用')
  await cell.click()
  const dayCard = page.locator('.hd-dayview')
  await expect(dayCard).toBeVisible()
  const check = dayCard
    .locator('.hd-row')
    .filter({ hasText: '核对用' })
    .getByRole('checkbox', { name: '完成：核对用' })
  await expect(check).toBeVisible()

  // 勾完成失败触发核对（12 月到 1 月），核对先发出去、压着。
  await check.click()
  await verifyGateSeen

  // 切回今天页：今天页取 11 月到 12 月，后发先回。
  const todayLoaded = page.waitForResponse((response) => {
    const request = response.request()
    if (request.method() !== 'GET') return false
    const url = new URL(response.url())
    return (
      url.pathname === '/api/events' &&
      url.searchParams.get('from') === '2026-11-01' &&
      url.searchParams.get('to') === '2026-12-31'
    )
  })
  await clickNav(page, '今天')
  await expectTodayPage(page)
  await todayLoaded

  // 压着的两次取数这时才回来：日历那批已被顶掉，核对序号也旧了。
  let novJanResponses = 0
  let bothResponses: () => void = () => undefined
  const bothReturned = new Promise<void>((resolve) => {
    bothResponses = resolve
  })
  page.on('response', (response) => {
    const request = response.request()
    if (request.method() !== 'GET') return
    const url = new URL(response.url())
    if (
      url.pathname === '/api/events' &&
      url.searchParams.get('from') === '2026-11-01' &&
      url.searchParams.get('to') === '2027-01-31'
    ) {
      novJanResponses += 1
      if (novJanResponses === 2) bothResponses()
    }
  })
  releaseCalendar()
  releaseVerify()
  await bothReturned
  await expect(undoToast(page)).toContainText('没存上，已经改回来了')
  await page.unroute('**/api/events/*/completion')
  await page.unroute('**/api/events**')

  // 跨到 1 月 1 日：取数放慢 3 秒。1 月没被误记成取过，要先骨架屏，不能先写今天很轻松。
  await page.route('**/api/events**', async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    if (request.method() === 'GET' && url.pathname === '/api/events') {
      await new Promise((resolve) => setTimeout(resolve, 3000))
    }
    await route.continue()
  })
  await startFrameWatch(page, '今天很轻松')
  await page.clock.setFixedTime(new Date('2027-01-01T00:00:30+08:00'))
  await page.evaluate(() => {
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await expect(
    page.locator('.hd-topbar__titles .hd-text-sub'),
  ).toContainText('1月1日')
  await expect(page.locator('.hd-skeleton').first()).toBeVisible()
  await expect(page.getByText('今天很轻松', { exact: true })).toHaveCount(0)
  const newYear = listSection(page, '日程')
  await expect(row(newYear, '新年安排')).toBeVisible({ timeout: 8000 })
  const frames = await stopFrameWatch(page)
  await page.unroute('**/api/events**')
  expect(frames.length).toBeGreaterThan(0)
  expect(frames.some((frame) => frame.skeleton)).toBe(true)
  expect(frames.some((frame) => frame.content)).toBe(false)
})
