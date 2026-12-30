/// <reference lib="dom" />
import { expect, test } from '@playwright/test'
import type { Locator, Page, TestInfo } from '@playwright/test'
import { v7 as uuidv7 } from 'uuid'
import { accountAt } from './accounts.ts'
import { clickNav, expectTodayPage } from './helpers.ts'
import { installClock, undoToast } from './calendar-data-helpers.ts'
import { dialog, waitSheetIn } from './calendar-edit-helpers.ts'

const FIXED = new Date('2026-12-24T09:00:00+08:00')

interface EventInput {
  title: string
  date: string
  kind?: 'event' | 'deadline'
  allDay?: boolean
  startTime?: string | null
  endTime?: string | null
  repeat?: Record<string, unknown>
}

async function apiOrigin(page: Page): Promise<string> {
  const res = await page.request.get('/api/setup/status')
  expect(res.ok()).toBe(true)
  return new URL(res.url()).origin
}

async function loginApi(
  page: Page,
  origin: string,
  testInfo: TestInfo,
  slot: number,
): Promise<{ username: string; nickname: string; password: string }> {
  const user = accountAt(testInfo, 'todayUsers', slot)
  const res = await page.request.post(`${origin}/api/auth/login`, {
    headers: { origin },
    data: { username: user.username, password: user.password },
  })
  expect(res.ok(), `${user.username} 登录`).toBe(true)
  return user
}

async function patchEffects(
  page: Page,
  origin: string,
  effects: Record<string, unknown>,
): Promise<void> {
  const res = await page.request.patch(`${origin}/api/prefs`, {
    headers: { origin },
    data: { effects },
  })
  expect(res.ok()).toBe(true)
}

async function prepare(
  page: Page,
  testInfo: TestInfo,
  slot: number,
  options: {
    time?: Date
    effects?: Record<string, unknown>
    open?: boolean
  } = {},
): Promise<{ origin: string; user: { username: string; password: string } }> {
  const time = options.time ?? FIXED
  await installClock(page, time)
  await page.clock.pauseAt(time)
  const origin = await apiOrigin(page)
  const user = await loginApi(page, origin, testInfo, slot)
  await patchEffects(page, origin, {
    festival: false,
    doneHabits: 'fold',
    doneToday: 'fold',
    ...options.effects,
  })
  if (options.open !== false) {
    await page.goto('/')
    await expectTodayPage(page)
  }
  return { origin, user }
}

async function createEventApi(
  page: Page,
  origin: string,
  input: EventInput,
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
    body.startTime = input.startTime ?? '23:59'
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
  completed = true,
): Promise<void> {
  const res = await page.request.put(
    `${origin}/api/events/${eventId}/completion`,
    {
      headers: { origin, 'content-type': 'application/json' },
      data: { occurrenceDate: date, completed },
    },
  )
  expect(res.status()).toBe(200)
}

function listSection(page: Page, title: string): Locator {
  return page
    .locator('section')
    .filter({
      has: page.getByRole('heading', { name: title, exact: true, level: 3 }),
    })
}

function schedule(page: Page): Locator {
  return listSection(page, '日程')
}

function liveChildren(scope: Locator): Locator {
  return scope.locator(
    '.hd-settle > :not([data-leaving]):not([aria-hidden])',
  )
}

function row(scope: Locator, title: string, index = 0): Locator {
  return scope
    .locator(
      '.hd-settle > :not([data-leaving]):not([aria-hidden]) .hd-row',
    )
    .filter({ hasText: title })
    .nth(index)
}

function checkbox(scope: Locator, title: string, index = 0): Locator {
  return row(scope, title, index).getByRole('checkbox', {
    name: `完成：${title}`,
  })
}

function foldButton(scope: Locator, count: number): Locator {
  return scope.getByRole('button', { name: `做完的 ${count} 个` })
}

function refreshButton(page: Page): Locator {
  return page.locator('.hd-topbar__tools button[aria-label="刷新"]')
}

async function titles(scope: Locator): Promise<string[]> {
  return liveChildren(scope).locator('.hd-row__title').allTextContents()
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

async function hidePage(page: Page): Promise<void> {
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => 'hidden',
    })
    document.dispatchEvent(new Event('visibilitychange'))
  })
}

async function showPage(page: Page): Promise<void> {
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => 'visible',
    })
    document.dispatchEvent(new Event('visibilitychange'))
  })
}

async function openSwipe(page: Page, scope: Locator, title: string): Promise<void> {
  const swipe = scope.locator('.hd-swipe').filter({ hasText: title }).first()
  const box = await swipe.locator('.hd-swipe__content').boundingBox()
  if (!box) throw new Error('找不到可左滑的行')
  const y = box.y + box.height / 2
  await page.mouse.move(box.x + box.width * 0.82, y)
  await page.mouse.down()
  for (let step = 1; step <= 8; step += 1) {
    await page.mouse.move(box.x + box.width * (0.82 - step * 0.07), y)
    await page.waitForTimeout(6)
  }
  await page.mouse.up()
  await expect(swipe).toHaveAttribute('data-open', '')
}

async function movingAnimations(scope: Locator): Promise<number> {
  return scope.locator('.hd-settle').evaluate((card) =>
    card
      .getAnimations({ subtree: true })
      .filter((animation) => {
        const effect = animation.effect
        if (!effect || !('getComputedTiming' in effect)) return false
        const timing = (
          effect as KeyframeEffect
        ).getComputedTiming()
        return timing.duration === 360
      }).length,
  )
}

test('1. 收成一行：勾了等 1.3 秒再挪；展开时再做完按时间顺序；取消最后一个那一行消失；全做完只剩一行', async ({
  page,
}, testInfo) => {
  const { origin } = await prepare(page, testInfo, 16, { open: false })
  await createEventApi(page, origin, {
    title: '第一件',
    date: '2026-12-24',
    startTime: '09:00',
    endTime: '10:00',
  })
  await createEventApi(page, origin, {
    title: '第二件',
    date: '2026-12-24',
    startTime: '10:00',
    endTime: '11:00',
  })
  await createEventApi(page, origin, {
    title: '第三件',
    date: '2026-12-24',
    startTime: '11:00',
    endTime: '12:00',
  })
  await createEventApi(page, origin, {
    title: '第四件',
    date: '2026-12-24',
    startTime: '12:00',
    endTime: '13:00',
  })
  await page.goto('/')
  await expectTodayPage(page)
  const list = schedule(page)
  await expect
    .poll(async () => titles(list))
    .toEqual(['第一件', '第二件', '第三件', '第四件'])
  // 一个都没做完：没有「做完的」这一行
  await expect(list.locator('button[data-fold]')).toHaveCount(0)

  await waitCompletion(page, () => checkbox(list, '第三件').click())
  await expect(row(list, '第三件')).toHaveAttribute('data-done', '')
  // 还没到 1.3 秒，不提前挪
  expect(await titles(list)).toEqual(['第一件', '第二件', '第三件', '第四件'])
  await page.clock.fastForward(1299)
  await expect(list.locator('button[data-fold]')).toHaveCount(0)
  await page.clock.fastForward(2)
  const fold = foldButton(list, 1)
  await expect(fold).toBeVisible()
  await expect(row(list, '第三件')).toHaveCount(0)
  expect(await titles(list)).toEqual(['第一件', '第二件', '第四件'])

  // 展开后列在这一行下面
  await fold.click()
  await expect(fold).toHaveAttribute('aria-expanded', 'true')
  expect(await titles(list)).toEqual(['第一件', '第二件', '第四件', '第三件'])

  // 展开着的时候又做完一个：排进展开的里面，按原来的时间顺序（第二件在第三件前）
  await waitCompletion(page, () => checkbox(list, '第二件').click())
  await page.clock.fastForward(1300)
  await expect(foldButton(list, 2)).toHaveAttribute('aria-expanded', 'true')
  expect(await titles(list)).toEqual(['第一件', '第四件', '第二件', '第三件'])

  // 取消一个不是最后一个：还收着，数量变少
  await waitCompletion(page, () => checkbox(list, '第三件').click())
  await page.clock.fastForward(1300)
  await expect(foldButton(list, 1)).toBeVisible()
  expect(await titles(list)).toEqual(['第一件', '第三件', '第四件', '第二件'])
  await expect(foldButton(list, 1)).toHaveAttribute('aria-expanded', 'true')

  // 取消最后一个：这一行消失，回到原来的位置
  await waitCompletion(page, () => checkbox(list, '第二件').click())
  await page.clock.fastForward(1300)
  await expect(list.locator('button[data-fold]')).toHaveCount(0)
  expect(await titles(list)).toEqual(['第一件', '第二件', '第三件', '第四件'])

  // 重新打开页面：收起来的那一行是收着的；连着点完所有，最后一起挪，只剩「做完的 4 个」一行
  await page.reload()
  await expectTodayPage(page)
  const fresh = schedule(page)
  await expect.poll(async () => titles(fresh)).toEqual([
    '第一件',
    '第二件',
    '第三件',
    '第四件',
  ])
  for (const title of ['第一件', '第二件', '第三件', '第四件']) {
    await waitCompletion(page, () => checkbox(fresh, title).click())
  }
  await page.clock.fastForward(1300)
  const all = foldButton(fresh, 4)
  await expect(all).toBeVisible()
  await expect(all).toHaveAttribute('aria-expanded', 'false')
  expect(await titles(fresh)).toEqual([])
  await all.click()
  expect(await titles(fresh)).toEqual(['第一件', '第二件', '第三件', '第四件'])
})

test('2. 1.3 秒里又勾一个：重新等，最后一起挪；又取消：不挪；没存上：弹回没做完，留在上面', async ({
  page,
}, testInfo) => {
  const { origin } = await prepare(page, testInfo, 17, { open: false })
  for (const [title, startTime, endTime] of [
    ['甲', '09:00', '10:00'],
    ['乙', '10:00', '11:00'],
    ['丙', '11:00', '12:00'],
    ['丁', '12:00', '13:00'],
  ] as const) {
    await createEventApi(page, origin, {
      title,
      date: '2026-12-24',
      startTime,
      endTime,
    })
  }
  await page.goto('/')
  await expectTodayPage(page)
  const list = schedule(page)

  await waitCompletion(page, () => checkbox(list, '甲').click())
  await page.clock.fastForward(800)
  await waitCompletion(page, () => checkbox(list, '乙').click())
  await page.clock.fastForward(600)
  // 离最后一次点完才 600 毫秒，还没挪
  await expect(list.locator('button[data-fold]')).toHaveCount(0)
  expect(await titles(list)).toEqual(['甲', '乙', '丙', '丁'])
  await page.clock.fastForward(700)
  await expect(foldButton(list, 2)).toBeVisible()
  expect(await titles(list)).toEqual(['丙', '丁'])
  await foldButton(list, 2).click()
  expect(await titles(list)).toEqual(['丙', '丁', '甲', '乙'])

  // 1.3 秒里又取消了：不挪，留在原来的位置
  await waitCompletion(page, () => checkbox(list, '丙').click())
  await page.clock.fastForward(800)
  await waitCompletion(page, () => checkbox(list, '丙').click())
  await page.clock.fastForward(1500)
  await expect(row(list, '丙')).toBeVisible()
  await expect(row(list, '丙')).not.toHaveAttribute('data-done', '')
  await expect(foldButton(list, 2)).toBeVisible()
  expect(await titles(list)).toEqual(['丙', '丁', '甲', '乙'])

  // 没存上：等挪下去以后服务器才说失败，也要弹回没做完、留在上面
  let releaseFail = (): void => undefined
  let failSeen: () => void = () => undefined
  const failed = new Promise<void>((resolve) => {
    failSeen = resolve
  })
  const completionAnswered = page.waitForResponse(
    (response) =>
      response.request().method() === 'PUT' &&
      response.url().includes('/completion'),
  )
  await page.route('**/api/events/*/completion', async (route) => {
    if (route.request().method() !== 'PUT') {
      await route.continue()
      return
    }
    failSeen()
    await new Promise<void>((resolve) => {
      releaseFail = resolve
    })
    await route.fulfill({
      status: 500,
      contentType: 'application/json',
      body: '{"error":{"code":"INTERNAL","message":"坏了"}}',
    })
  })
  await checkbox(list, '丁').click()
  await failed
  await expect(row(list, '丁')).toBeVisible()
  await page.clock.fastForward(1300)
  await expect(foldButton(list, 3)).toBeVisible()
  expect(await titles(list)).toEqual(['丙', '甲', '乙', '丁'])
  releaseFail()
  await completionAnswered
  await expect(undoToast(page)).toContainText('没存上，已经改回来了')
  await expect(row(list, '丁')).toBeVisible()
  await expect(row(list, '丁')).not.toHaveAttribute('data-done', '')
  await expect(foldButton(list, 2)).toBeVisible()
  expect(await titles(list)).toEqual(['丙', '丁', '甲', '乙'])
  await page.unroute('**/api/events/*/completion')
})

test('3. 勾了以后重新拿一次列表不会提前跳；别的设备改的、手动刷新直接按新的放', async ({
  page,
}, testInfo) => {
  const { origin } = await prepare(page, testInfo, 18, { open: false })
  await createEventApi(page, origin, {
    title: '第一件',
    date: '2026-12-24',
    startTime: '09:00',
    endTime: '10:00',
  })
  const secondId = await createEventApi(page, origin, {
    title: '第二件',
    date: '2026-12-24',
    startTime: '10:00',
    endTime: '11:00',
  })
  await page.goto('/')
  await expectTodayPage(page)
  const list = schedule(page)
  // 先等页面第一次取列表结束，免得把它当成后面核对的那一次。
  await expect(row(list, '第一件')).toBeVisible()

  // 勾完的回应丢了，手机会重新拿一次列表核对；这一次不能让它提前挪
  let loseOnce = true
  await page.route('**/api/events/*/completion', async (route) => {
    if (route.request().method() === 'PUT' && loseOnce) {
      loseOnce = false
      await route.fetch()
      await route.abort('failed')
      return
    }
    await route.continue()
  })
  const refetched = page.waitForResponse(
    (response) => {
      if (response.request().method() !== 'GET') return false
      const url = new URL(response.url())
      return (
        url.pathname === '/api/events' && !url.searchParams.has('daily')
      )
    },
  )
  await checkbox(list, '第一件').click()
  expect((await refetched).status()).toBe(200)
  await expect(row(list, '第一件')).toHaveAttribute('data-done', '')
  await expect(row(list, '第一件')).toHaveCount(1)
  await expect(list.locator('button[data-fold]')).toHaveCount(0)
  await page.clock.fastForward(1299)
  await expect(list.locator('button[data-fold]')).toHaveCount(0)
  expect(await titles(list)).toEqual(['第一件', '第二件'])
  await page.clock.fastForward(2)
  await expect(foldButton(list, 1)).toBeVisible()
  await page.unroute('**/api/events/*/completion')

  // 别的设备做完第二件，点刷新：直接按新的放，不用等
  await completeApi(page, origin, secondId, '2026-12-24')
  const refreshed = page.waitForResponse(
    (response) =>
      response.request().method() === 'GET' &&
      new URL(response.url()).pathname === '/api/events',
  )
  await refreshButton(page).click()
  await refreshed
  await expect(foldButton(list, 2)).toBeVisible()
  await expect(list.locator('.hd-row__title')).toHaveCount(0)
})

test('4. 时间到了，手指正按着列表、正在左滑、弹窗开着：先不挪，松手、收回、关掉以后再挪', async ({
  page,
}, testInfo) => {
  const { origin } = await prepare(page, testInfo, 19, { open: false })
  for (const [title, startTime, endTime] of [
    ['一', '09:00', '10:00'],
    ['二', '10:00', '11:00'],
    ['三', '11:00', '12:00'],
    ['四', '12:00', '13:00'],
  ] as const) {
    await createEventApi(page, origin, {
      title,
      date: '2026-12-24',
      startTime,
      endTime,
    })
  }
  await page.goto('/')
  await expectTodayPage(page)
  const list = schedule(page)

  // 手指按着列表里的东西
  await waitCompletion(page, () => checkbox(list, '一').click())
  const secondRow = row(list, '二')
  const box = await secondRow.locator('.hd-row__title').boundingBox()
  if (!box) throw new Error('找不到按住的列')
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  await page.clock.fastForward(1300)
  await expect(list.locator('button[data-fold]')).toHaveCount(0)
  await expect(row(list, '一')).toHaveAttribute('data-done', '')
  await page.mouse.move(4, 4)
  await page.mouse.up()
  await expect(foldButton(list, 1)).toBeVisible()

  // 正在左滑（左滑操作还开着）
  await waitCompletion(page, () => checkbox(list, '二').click())
  await openSwipe(page, list, '三')
  await page.clock.fastForward(1300)
  await expect(foldButton(list, 1)).toBeVisible()
  await expect(row(list, '二')).toHaveAttribute('data-done', '')
  await page.getByRole('heading', { name: '今天', level: 1 }).click()
  await expect(list.locator('.hd-swipe[data-open]')).toHaveCount(0)
  await expect(foldButton(list, 2)).toBeVisible()

  // 弹窗开着
  await waitCompletion(page, () => checkbox(list, '四').click())
  await row(list, '四')
    .getByRole('button', { name: '四，点开修改' })
    .click()
  const sheet = dialog(page, '改日程')
  await waitSheetIn(sheet)
  await page.clock.fastForward(1300)
  await expect(page.locator('.hd-settle button[data-fold]')).toHaveAttribute(
    'aria-label',
    '做完的 2 个',
  )
  await expect(
    page
      .locator('.hd-settle > :not([data-leaving]) .hd-row[data-done]')
      .filter({ hasText: '四' }),
  ).toHaveCount(1)
  await sheet.getByRole('button', { name: '取消', exact: true }).click()
  await expect(sheet).toHaveCount(0)
  await expect(foldButton(list, 3)).toBeVisible()
})

test('5. 焦点在被收起来的那一行上：移到「做完的 N 个」，有 aria-expanded，键盘能展开', async ({
  page,
}, testInfo) => {
  const { origin } = await prepare(page, testInfo, 20, { open: false })
  await createEventApi(page, origin, {
    title: '第一件',
    date: '2026-12-24',
    startTime: '09:00',
    endTime: '10:00',
  })
  await createEventApi(page, origin, {
    title: '第二件',
    date: '2026-12-24',
    startTime: '10:00',
    endTime: '11:00',
  })
  await page.goto('/')
  await expectTodayPage(page)
  const list = schedule(page)
  const box = checkbox(list, '第一件')
  await box.focus()
  await waitCompletion(page, () => page.keyboard.press('Space'))
  await expect(row(list, '第一件')).toHaveAttribute('data-done', '')
  await page.clock.fastForward(1300)
  const fold = foldButton(list, 1)
  await expect(fold).toBeVisible()
  await expect(fold).toHaveAttribute('data-fold', '')
  await expect(fold).toHaveAttribute('aria-expanded', 'false')
  await expect(fold).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(fold).toHaveAttribute('aria-expanded', 'true')
  await expect(row(list, '第一件')).toHaveAttribute('data-done', '')
  // 焦点在收起来的行上时，取消最后一个也要回到上面
  const inner = checkbox(list, '第一件')
  await inner.focus()
  await waitCompletion(page, () => page.keyboard.press('Space'))
  await page.clock.fastForward(1300)
  await expect(list.locator('button[data-fold]')).toHaveCount(0)
  await expect(row(list, '第一件')).toBeVisible()
  await expect(row(list, '第一件')).not.toHaveAttribute('data-done', '')
  await expect(checkbox(list, '第一件')).toBeFocused()
})

test('6. 重复日程同一天出现、跨夜、同名、同一时间：key 不撞，顺序和原来一样', async ({
  page,
}, testInfo) => {
  const time = new Date('2026-12-24T00:15:00+08:00')
  const { origin } = await prepare(page, testInfo, 21, {
    time,
    open: false,
  })
  await createEventApi(page, origin, {
    title: '跨夜重复',
    date: '2026-12-23',
    startTime: '22:00',
    endTime: '00:30',
    repeat: { type: 'daily' },
  })
  await createEventApi(page, origin, {
    title: '同名的',
    date: '2026-12-24',
    startTime: '09:00',
    endTime: '10:00',
  })
  await createEventApi(page, origin, {
    title: '同名的',
    date: '2026-12-24',
    startTime: '09:00',
    endTime: '10:00',
  })
  await createEventApi(page, origin, {
    title: '全天事',
    date: '2026-12-24',
    allDay: true,
  })
  const consoleErrors: string[] = []
  page.on('console', (message) => {
    if (message.type() === 'error') consoleErrors.push(message.text())
  })
  const pageErrors: string[] = []
  page.on('pageerror', (error) => pageErrors.push(error.message))
  await page.goto('/')
  await expectTodayPage(page)
  const list = schedule(page)
  const initial = ['跨夜重复', '全天事', '同名的', '同名的', '跨夜重复']
  await expect.poll(async () => titles(list)).toEqual(initial)

  // 先收起同名的一条，再收起最早那条跨夜（同一编号的另一次还在）
  const sameRows = liveChildren(list).filter({ hasText: '同名的' })
  await expect(sameRows).toHaveCount(2)
  await waitCompletion(page, () =>
    sameRows.nth(0).getByRole('checkbox', { name: '完成：同名的' }).click(),
  )
  await page.clock.fastForward(1300)
  await expect(foldButton(list, 1)).toBeVisible()
  expect(await titles(list)).toEqual([
    '跨夜重复',
    '全天事',
    '同名的',
    '跨夜重复',
  ])
  const crossRows = liveChildren(list).filter({ hasText: '跨夜重复' })
  await expect(crossRows).toHaveCount(2)
  await waitCompletion(page, () =>
    crossRows
      .nth(0)
      .getByRole('checkbox', { name: '完成：跨夜重复' })
      .click(),
  )
  await page.clock.fastForward(1300)
  await expect(foldButton(list, 2)).toBeVisible()
  // 收着的时候上面剩下的顺序不变：全天事、另一条同名、今天自己那条跨夜
  expect(await titles(list)).toEqual(['全天事', '同名的', '跨夜重复'])
  // 展开后，收起来的两条也按原来的先后（跨夜重复在更前）
  await foldButton(list, 2).click()
  await expect(foldButton(list, 2)).toHaveAttribute('aria-expanded', 'true')
  expect(await titles(list)).toEqual([
    '全天事',
    '同名的',
    '跨夜重复',
    '跨夜重复',
    '同名的',
  ])

  // 取消这两条：全部回到原来的顺序
  const lowCross = liveChildren(list)
    .filter({ hasText: '跨夜重复' })
    .last()
  await waitCompletion(page, () =>
    lowCross.getByRole('checkbox', { name: '完成：跨夜重复' }).click(),
  )
  await page.clock.fastForward(1300)
  const lowSame = liveChildren(list)
    .filter({ hasText: '同名的' })
    .last()
  await waitCompletion(page, () =>
    lowSame.getByRole('checkbox', { name: '完成：同名的' }).click(),
  )
  await page.clock.fastForward(1300)
  await expect(list.locator('button[data-fold]')).toHaveCount(0)
  expect(await titles(list)).toEqual(initial)
  expect(
    consoleErrors.filter((text) => /same key|Encountered two children/i.test(text)),
  ).toEqual([])
  expect(pageErrors).toEqual([])
})

test('7. 留在原处和现在一样不等不动没动画；减少动态效果时直接换', async ({
  page,
}, testInfo) => {
  const { origin } = await prepare(page, testInfo, 22, {
    open: false,
    effects: { doneToday: 'stay' },
  })
  for (const [title, startTime, endTime] of [
    ['甲', '09:00', '10:00'],
    ['乙', '10:00', '11:00'],
    ['丙', '11:00', '12:00'],
  ] as const) {
    await createEventApi(page, origin, {
      title,
      date: '2026-12-24',
      startTime,
      endTime,
    })
  }
  await page.goto('/')
  await expectTodayPage(page)
  const list = schedule(page)
  const initial = ['甲', '乙', '丙']
  await expect.poll(async () => titles(list)).toEqual(initial)

  await waitCompletion(page, () => checkbox(list, '乙').click())
  await expect(row(list, '乙')).toHaveAttribute('data-done', '')
  // 不等：马上还在原位，没有「做完的」这一行，也没有挪动的动画
  expect(await titles(list)).toEqual(initial)
  await expect(list.locator('button[data-fold]')).toHaveCount(0)
  await expect(list.locator('[data-leaving]')).toHaveCount(0)
  expect(await movingAnimations(list)).toBe(0)
  await page.clock.fastForward(5000)
  expect(await titles(list)).toEqual(initial)
  await expect(list.locator('button[data-fold]')).toHaveCount(0)

  // 换成收成一行 + 减少动态效果：等满 1.3 秒后直接换，不留影子、不播挪动动画
  await patchEffects(page, origin, { doneToday: 'fold' })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.reload()
  await expectTodayPage(page)
  const folded = schedule(page)
  await expect(foldButton(folded, 1)).toBeVisible()
  await waitCompletion(page, () => checkbox(folded, '甲').click())
  await expect(row(folded, '甲')).toHaveAttribute('data-done', '')
  await page.clock.fastForward(1300)
  await expect(foldButton(folded, 2)).toBeVisible()
  await expect(row(folded, '甲')).toHaveCount(0)
  await expect(folded.locator('[data-leaving]')).toHaveCount(0)
  expect(await movingAnimations(folded)).toBe(0)
})

test('8. 离开页面、切后台、换天：没到点的计时器要清掉，换天直接按新的放', async ({
  page,
}, testInfo) => {
  const { origin } = await prepare(page, testInfo, 23, {
    time: new Date('2026-12-24T22:00:00+08:00'),
    open: false,
  })
  await createEventApi(page, origin, {
    title: '记住',
    date: '2026-12-24',
    startTime: '21:00',
    endTime: '21:30',
  })
  await createEventApi(page, origin, {
    title: '离开',
    date: '2026-12-24',
    startTime: '20:00',
    endTime: '20:30',
  })
  await createEventApi(page, origin, {
    title: '跨零点',
    date: '2026-12-24',
    startTime: '19:00',
    endTime: '19:30',
  })
  const tomorrowId = await createEventApi(page, origin, {
    title: '明天做完',
    date: '2026-12-25',
    startTime: '09:00',
    endTime: '10:00',
  })
  await completeApi(page, origin, tomorrowId, '2026-12-25')
  await page.goto('/')
  await expectTodayPage(page)
  let list = schedule(page)
  await expect.poll(async () => titles(list)).toEqual([
    '跨零点',
    '离开',
    '记住',
  ])

  // 离开页面：还没到 1.3 秒就走，回来已经做完的直接收起
  await waitCompletion(page, () => checkbox(list, '记住').click())
  await clickNav(page, '我的')
  await expect(page).toHaveURL('/me')
  await page.clock.fastForward(3000)
  await clickNav(page, '今天')
  await expectTodayPage(page)
  list = schedule(page)
  await expect(foldButton(list, 1)).toBeVisible()
  await expect(row(list, '记住')).toHaveCount(0)

  // 切后台：计时器清掉，后台时不挪；回到前台再等 1.3 秒才挪
  await waitCompletion(page, () => checkbox(list, '离开').click())
  await hidePage(page)
  await page.clock.fastForward(1300)
  await expect(foldButton(list, 1)).toBeVisible()
  await expect(row(list, '离开')).toHaveAttribute('data-done', '')
  await showPage(page)
  await page.clock.fastForward(1299)
  await expect(foldButton(list, 1)).toBeVisible()
  await expect(row(list, '离开')).toHaveCount(1)
  await page.clock.fastForward(2)
  await expect(foldButton(list, 2)).toBeVisible()
  await expect(row(list, '离开')).toHaveCount(0)

  // 换天：没到点的旧计时器清掉，新一天已经做完的直接收起，不会被旧计时器翻回来
  await waitCompletion(page, () => checkbox(list, '跨零点').click())
  await page.clock.setFixedTime(new Date('2026-12-25T00:00:20+08:00'))
  await page.evaluate(() => {
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await expect(
    page.locator('.hd-topbar__titles .hd-text-sub'),
  ).toContainText('12月25日')
  const nextDay = schedule(page)
  await expect(foldButton(nextDay, 1)).toBeVisible()
  await expect(row(nextDay, '明天做完')).toHaveCount(0)
  await page.clock.fastForward(3000)
  await expect(foldButton(nextDay, 1)).toBeVisible()
  await expect(row(nextDay, '明天做完')).toHaveCount(0)
})
