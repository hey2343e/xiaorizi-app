/// <reference lib="dom" />
import { expect, test } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'
import {
  DEFAULT_EFFECTS,
  DEFAULT_NOTIFY,
  type Effects,
  type Notify,
} from '../../shared/schemas/index.ts'
import {
  createFakePrefs,
  expectTodayPage,
  mockCalendarApi,
  mockPrefsApi,
} from './helpers.ts'
import type { FakeCalendarEvent, FakePrefs } from './helpers.ts'

test.use({ timezoneId: 'America/Los_Angeles' })

interface LocalAccountOptions {
  effects?: Effects
  notify?: Notify
  events?: readonly FakeCalendarEvent[]
}

async function mockLocalAccount(
  page: Page,
  options: LocalAccountOptions = {},
): Promise<FakePrefs> {
  const fake = createFakePrefs({
    effects: options.effects ?? { ...DEFAULT_EFFECTS, festival: false },
    notify: options.notify,
  })
  await mockPrefsApi(page, fake)
  await mockCalendarApi(page, { events: options.events ?? [] })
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
  await page.route('**/api/setup/status', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: '{"needed":false}',
    }),
  )
  return fake
}

function dateSubtitle(page: Page): Locator {
  return page.locator('.hd-topbar__titles .hd-text-sub')
}

function nowCell(page: Page, date: string): Locator {
  return page
    .locator('.hd-page[data-at="now"]')
    .locator(`.hd-cell[data-date="${date}"]`)
}

async function openToday(page: Page, time: string): Promise<void> {
  await page.clock.install({ time: new Date(time) })
  await mockLocalAccount(page)
  await page.goto('/')
  await expectTodayPage(page)
}

function fakeDeviceTimeZoneScript(timeZone: string): void {
  const win = window as unknown as { __fakeTz?: string; __originalRO?: () => Intl.ResolvedDateTimeFormatOptions }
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
  win.__fakeTz = timeZone
}

test('当地 23:59 到 0:00，今天页跟着换天', async ({ page }) => {
  // 洛杉矶 2026-12-23 23:59:30（北京已经是 12-24）
  await openToday(page, '2026-12-24T07:59:30Z')
  await expect(dateSubtitle(page)).toContainText('12月23日 周三')
  await page.clock.fastForward(60_000)
  await expect(dateSubtitle(page)).toContainText('12月24日 周四')
})

test('当地 23:59 到 0:00，日历页跟着换天', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-12-24T07:59:30Z') })
  await mockLocalAccount(page)
  await page.goto('/calendar')
  await expect(
    page.getByRole('heading', { name: '12月', level: 1 }),
  ).toBeVisible({ timeout: 15000 })
  await expect(nowCell(page, '2026-12-23')).toHaveAttribute(
    'aria-current',
    'date',
  )
  await page.clock.fastForward(60_000)
  await expect(nowCell(page, '2026-12-24')).toHaveAttribute(
    'aria-current',
    'date',
  )
})

test('当地早上 8 点（北京已过零点），今天页和日历页都不换', async ({
  page,
}) => {
  // 洛杉矶 2026-12-24 07:59:30（北京 12-24 23:59:30）
  await openToday(page, '2026-12-24T15:59:30Z')
  await expect(dateSubtitle(page)).toContainText('12月24日 周四')
  await page.clock.fastForward(120_000)
  // 洛杉矶 08:01:30，北京已经是 12-25 00:01:30；仍按当地 12-24 算。
  await expect(dateSubtitle(page)).toContainText('12月24日 周四')

  await page.goto('/calendar')
  await expect(
    page.getByRole('heading', { name: '12月', level: 1 }),
  ).toBeVisible({ timeout: 15000 })
  await expect(nowCell(page, '2026-12-24')).toHaveAttribute(
    'aria-current',
    'date',
  )
})

test('截止按当地 9:00 判断过期', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-12-24T16:59:30Z') })
  await mockLocalAccount(page, {
    events: [
      {
        id: 'deadline-local',
        kind: 'deadline',
        title: '当地截止',
        date: '2026-12-24',
        startTime: '09:00',
        endTime: null,
      },
    ],
  })
  await page.goto('/')
  await expectTodayPage(page)
  const row = page.locator('.hd-row').filter({ hasText: '当地截止' })
  await expect(row).toBeVisible()
  await expect(row).not.toContainText('过期了')
  // 洛杉矶 08:59:30 -> 09:01:30
  await page.clock.fastForward(120_000)
  await expect(row).toContainText('过期了')
})

test('圣诞节按当地日期：当地 12-19 晚不装扮，过了当地零点才装扮', async ({
  page,
}) => {
  // 洛杉矶 12-19 23:59:30（北京 12-20 15:59:30）
  await page.clock.install({ time: new Date('2026-12-20T07:59:30Z') })
  await mockLocalAccount(page, {
    effects: { ...DEFAULT_EFFECTS, festival: true },
  })
  await page.goto('/')
  await expectTodayPage(page)
  await expect(dateSubtitle(page)).toContainText('12月19日 周六')
  await expect(page.locator('.hd-fest')).toHaveCount(0)
  await page.clock.fastForward(60_000)
  await expect(dateSubtitle(page)).toContainText('12月20日 周日')
  await expect(page.locator('.hd-fest-line')).toBeVisible({ timeout: 15000 })
})

test('圣诞节按当地日期：当地 12-26 晚上还在，过了当地零点收掉', async ({
  page,
}) => {
  // 洛杉矶 12-26 23:59:30（北京 12-27 15:59:30）
  await page.clock.install({ time: new Date('2026-12-27T07:59:30Z') })
  await mockLocalAccount(page, {
    effects: { ...DEFAULT_EFFECTS, festival: true },
  })
  await page.goto('/')
  await expectTodayPage(page)
  await expect(dateSubtitle(page)).toContainText('12月26日 周六')
  await expect(page.locator('.hd-fest-line')).toBeVisible({ timeout: 15000 })
  await page.clock.fastForward(60_000)
  await expect(dateSubtitle(page)).toContainText('12月27日 周日')
  await expect(page.locator('.hd-fest')).toHaveCount(0)
})

test('跨年零点按当地放烟花；当地 12-31 早上 8 点（北京已过零点）不放', async ({
  page,
}) => {
  const effects: Effects = { ...DEFAULT_EFFECTS, festival: true }
  // 洛杉矶 12-31 08:00（北京 2027-01-01 00:00）
  await page.clock.install({ time: new Date('2026-12-31T16:00:00Z') })
  const fake = await mockLocalAccount(page, { effects })
  await page.goto('/')
  await expectTodayPage(page)
  await expect(dateSubtitle(page)).toContainText('12月31日 周四')
  await expect(page.locator('.hd-fest-line')).toBeVisible({ timeout: 15000 })
  await page.clock.runFor(2000)
  await expect(page.locator('.hd-fest-turn[data-turned]')).toHaveCount(0)
  await expect(
    page.locator('.hd-paper > .hd-fest-air[data-front]'),
  ).toHaveCount(1)
  await expect(page.locator('.hd-fest-greeting')).toHaveCount(0)
  expect(fake.state.effects?.festivalNewYear ?? 0).toBe(0)
})

test('跨年零点按当地放烟花：当地 12-31 23:59 到 0:00 放一阵并记下年份', async ({
  page,
}) => {
  // 洛杉矶 12-31 23:59:50
  await page.clock.install({ time: new Date('2027-01-01T07:59:50Z') })
  const fake = await mockLocalAccount(page, {
    effects: { ...DEFAULT_EFFECTS, festival: true },
  })
  await page.goto('/')
  await expectTodayPage(page)
  await expect(dateSubtitle(page)).toContainText('12月31日 周四')
  await expect(page.locator('.hd-fest-line')).toBeVisible({ timeout: 15000 })
  await page.clock.fastForward(11_000)
  await expect(dateSubtitle(page)).toContainText('1月1日 周五')
  await expect(
    page.locator('.hd-fest-turn[data-turned]').first(),
  ).toBeVisible()
  await expect
    .poll(() => fake.state.effects?.festivalNewYear ?? 0)
    .toBe(2027)
})

test('新建日程默认当地的今天和当地钟点', async ({ page }) => {
  // 洛杉矶 12-24 09:00（北京 12-25 01:00）
  await page.clock.install({ time: new Date('2026-12-24T17:00:00Z') })
  await mockLocalAccount(page)
  await page.goto('/')
  await expectTodayPage(page)
  await expect(dateSubtitle(page)).toContainText('12月24日 周四')
  await page
    .locator('.hd-topbar__tools button[aria-label="添加日程"]')
    .click()
  const sheet = page.getByRole('dialog', { name: '添加日程' })
  await expect(sheet).toBeVisible()
  await expect(
    sheet.getByRole('button', { name: /^日期：/ }),
  ).toHaveAccessibleName('日期：12月24日 周四')
  await expect(
    sheet.getByRole('button', { name: /^开始：/ }),
  ).toHaveAccessibleName('开始：10:00')
  await expect(
    sheet.getByRole('button', { name: /^结束：/ }),
  ).toHaveAccessibleName('结束：11:00')
  await sheet.getByLabel('标题').fill('当地新建')
  const saveRequest = page.waitForRequest(
    (request) =>
      request.url().endsWith('/api/events') &&
      request.method() === 'POST',
  )
  await sheet.getByRole('button', { name: '保存', exact: true }).click()
  const body = (await saveRequest).postDataJSON() as {
    date?: string
    startTime?: string
    endTime?: string
  }
  expect(body.date).toBe('2026-12-24')
  expect(body.startTime).toBe('10:00')
  expect(body.endTime).toBe('11:00')
})

test('手机换时区后切回来跟着变，日程上写的几点不变', async ({ page }) => {
  // 洛杉矶 12-24 09:00（东京 12-25 02:00）
  await page.clock.install({ time: new Date('2026-12-24T17:00:00Z') })
  await mockLocalAccount(page, {
    events: [
      {
        id: 'wall-event',
        kind: 'event',
        title: '墙上时间不变',
        date: '2026-12-25',
        startTime: '09:00',
        endTime: '10:00',
      },
    ],
  })
  await page.goto('/')
  await expectTodayPage(page)
  await expect(dateSubtitle(page)).toContainText('12月24日 周四')

  await page.evaluate(
    fakeDeviceTimeZoneScript,
    'Asia/Tokyo',
  )
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await expect(dateSubtitle(page)).toContainText('12月25日 周五')
  const row = page.locator('.hd-row').filter({ hasText: '墙上时间不变' })
  await expect(row).toBeVisible()
  await expect(row.locator('.hd-row__time')).toHaveText(/^09:00/)

  await page.evaluate(fakeDeviceTimeZoneScript, 'America/Los_Angeles')
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await expect(dateSubtitle(page)).toContainText('12月24日 周四')
})

test('时区悄悄存：只发一次请求、别的设置不变、断网不发', async ({
  page,
}) => {
  const care: Notify['clawbot'] = {
    word: '在',
    reply: '收到',
    ten: { enabled: true, at: 9, text: '还有 {几条} 条' },
    nudge: { enabled: false },
  }
  const notify: Notify = {
    ...DEFAULT_NOTIFY,
    summary: { enabled: true, time: '09:15', text: '早起' },
    clawbot: care,
    tz: 'Asia/Shanghai',
  }
  const fake = createFakePrefs({ notify })
  const patchBodies: string[] = []
  await page.route('**/api/prefs', async (route) => {
    const request = route.request()
    if (request.method() === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(fake.fullPrefs()),
      })
      return
    }
    if (request.method() === 'PATCH') {
      patchBodies.push(request.postData() ?? '')
      const body = request.postDataJSON()
      fake.applyPatch(body)
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(fake.fullPrefs()),
      })
      return
    }
    await route.fulfill({ status: 405, body: '' })
  })
  await mockCalendarApi(page)
  // 今天页会取习惯；这条测试自己搭假接口，补上空的习惯接口，免得真服务器回 401。
  await page.route('**/api/habits**', (route) =>
    route.request().method() === 'GET'
      ? route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: '{"habits":[],"cards":{"left":0,"lastClaimDate":null}}',
        })
      : route.fulfill({ status: 405, body: '' }),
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
  await page.route('**/api/setup/status', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: '{"needed":false}',
    }),
  )
  await page.goto('/')
  await expectTodayPage(page)
  await expect
    .poll(() => fake.state.notify.tz)
    .toBe('America/Los_Angeles')
  expect(patchBodies).toEqual([
    JSON.stringify({ notify: { tz: 'America/Los_Angeles' } }),
  ])
  expect(fake.state.notify.summary).toEqual({
    enabled: true,
    time: '09:15',
    text: '早起',
  })
  expect(fake.state.notify.clawbot).toEqual(care)

  const before = patchBodies.length
  await page.evaluate(fakeDeviceTimeZoneScript, 'Asia/Tokyo')
  await page.context().setOffline(true)
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await page.evaluate(
    () => new Promise<void>((resolve) => setTimeout(resolve, 0)),
  )
  expect(patchBodies.length).toBe(before)

  await page.context().setOffline(false)
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await expect.poll(() => fake.state.notify.tz).toBe('Asia/Tokyo')
  expect(patchBodies.length).toBe(before + 1)
  expect(patchBodies.at(-1)).toBe(
    JSON.stringify({ notify: { tz: 'Asia/Tokyo' } }),
  )
  expect(fake.state.notify.summary).toEqual({
    enabled: true,
    time: '09:15',
    text: '早起',
  })
  expect(fake.state.notify.clawbot).toEqual(care)
})
