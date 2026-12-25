/// <reference lib="dom" />
import { readFileSync } from 'node:fs'
import { expect, type Locator, type Page, type TestInfo } from '@playwright/test'
import { v7 as uuidv7 } from 'uuid'

export interface CalendarUser {
  username: string
  nickname: string
  password: string
}

interface TestInfoFile {
  calendarUsers: CalendarUser[]
}

export function readInfo(browserName: string): TestInfoFile {
  const dir = browserName === 'chromium' ? 'chromium' : 'webkit'
  return JSON.parse(
    readFileSync(`.wrangler/e2e/${dir}/test-info.json`, 'utf8'),
  ) as TestInfoFile
}

export function userFor(
  info: TestInfoFile,
  testInfo: TestInfo,
  offset = 0,
): CalendarUser {
  const index =
    (testInfo.workerIndex * 4 + testInfo.repeatEachIndex + offset) %
    info.calendarUsers.length
  const user = info.calendarUsers[index]
  if (!user) throw new Error('没有预置日历用户')
  return user
}

export async function installClock(
  page: Page,
  time = new Date('2026-12-24T09:00:00+08:00'),
): Promise<void> {
  await page.clock.install({ time })
}

export async function loginWith(page: Page, user: CalendarUser): Promise<void> {
  const statusRes = await page.request.get('/api/setup/status')
  const status = (await statusRes.json()) as { needed: boolean }
  if (status.needed) {
    const origin = new URL(statusRes.url()).origin
    const loginRes = await page.request.post('/api/auth/login', {
      headers: { origin },
      data: { username: user.username, password: user.password },
    })
    expect(loginRes.ok()).toBe(true)
    await page.goto('/')
  } else {
    await page.goto('/login')
    await page.getByLabel('用户名').fill(user.username)
    await page.getByLabel('密码', { exact: true }).fill(user.password)
    await page.getByRole('button', { name: '登录', exact: true }).click()
  }
  await expect(
    page.getByRole('heading', { name: '今天', level: 1 }),
  ).toBeVisible({ timeout: 15000 })
}

export async function resetCalendarData(page: Page): Promise<void> {
  await page.evaluate(async () => {
    for (const [from, to] of [
      ['2026-01-01', '2026-12-31'],
      ['2027-01-01', '2027-12-31'],
    ]) {
      const res = await fetch(`/api/events?from=${from}&to=${to}`)
      if (!res.ok) continue
      const data = (await res.json()) as { events: Array<{ id: string }> }
      for (const event of data.events) {
        await fetch(`/api/events/${event.id}?scope=all`, { method: 'DELETE' })
      }
    }
  })
}

export async function prepareUser(
  page: Page,
  testInfo: TestInfo,
  offset = 0,
): Promise<CalendarUser> {
  const info = readInfo(testInfo.project.name.includes('webkit') ? 'webkit' : 'chromium')
  const user = userFor(info, testInfo, offset)
  await loginWith(page, user)
  await resetCalendarData(page)
  return user
}

export async function logoutViaUi(page: Page): Promise<void> {
  await page.goto('/settings/account')
  await expect(
    page.getByRole('heading', { name: '账号与安全', level: 1 }),
  ).toBeVisible({ timeout: 15000 })
  await page.getByRole('button', { name: '退出登录' }).click()
  // chromium 的测试库没有管理员，退出后登录页会按设计跳到第一次设置；
  // webkit 有管理员，留在登录页。两种都算退出成功，不能再被自动跳转打断。
  await expect(page).toHaveURL(/\/(login|setup)$/)
}

export async function categoryIds(page: Page): Promise<Record<string, string>> {
  return page.evaluate(async () => {
    const res = await fetch('/api/categories')
    const data = (await res.json()) as {
      categories: Array<{ id: string; name: string }>
    }
    const map: Record<string, string> = {}
    for (const item of data.categories) map[item.name] = item.id
    return map
  })
}

export interface CreateEventInput {
  title: string
  date: string
  kind?: 'event' | 'deadline'
  allDay?: boolean
  startTime?: string | null
  endTime?: string | null
  categoryId?: string | null
  note?: string
  remindMinutes?: number | null
  repeat?: Record<string, unknown>
}

export async function createEvent(
  page: Page,
  input: CreateEventInput,
): Promise<string> {
  const id = uuidv7()
  const saveId = uuidv7()
  const body = {
    kind: input.kind ?? 'event',
    title: input.title,
    note: input.note ?? '',
    date: input.date,
    allDay: input.allDay ?? false,
    startTime: input.allDay ? null : (input.startTime ?? '09:00'),
    endTime: input.allDay ? null : (input.endTime ?? '10:00'),
    categoryId: input.categoryId ?? null,
    remindMinutes: input.remindMinutes ?? null,
    repeat: input.repeat ?? { type: 'none' },
  }
  if (body.kind === 'deadline' && input.endTime === undefined) {
    body.endTime = null
    body.startTime = input.startTime ?? '23:59'
  }
  const result = await page.evaluate(
    async ({ eventId, eventSaveId, payload }) => {
      const res = await fetch('/api/events', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ id: eventId, saveId: eventSaveId, ...payload }),
      })
      return { status: res.status, body: await res.json() }
    },
    { eventId: id, eventSaveId: saveId, payload: body },
  )
  expect(result.status, JSON.stringify(result.body)).toBe(201)
  return id
}

export async function completeOccurrence(
  page: Page,
  eventId: string,
  occurrenceDate: string,
  completed = true,
): Promise<void> {
  const status = await page.evaluate(
    async ({ id, date, value }) => {
      const res = await fetch(`/api/events/${id}/completion`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ occurrenceDate: date, completed: value }),
      })
      return res.status
    },
    { id: eventId, date: occurrenceDate, value: completed },
  )
  expect(status).toBe(200)
}

export async function patchOccurrenceTitle(
  page: Page,
  eventId: string,
  occurrenceDate: string,
  title: string,
): Promise<void> {
  const status = await page.evaluate(
    async ({ id, date, nextTitle, nextSaveId }) => {
      const listRes = await fetch(
        '/api/events?from=2026-11-01&to=2027-02-28',
      )
      const data = (await listRes.json()) as {
        events: Array<Record<string, unknown>>
      }
      const current = data.events.find((item) => item.id === id)
      if (!current) return 404
      const res = await fetch(`/api/events/${id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          scope: 'one',
          occurrenceDate: date,
          baseSaveId: current.saveId,
          saveId: nextSaveId,
          input: {
            kind: current.kind,
            title: nextTitle,
            note: current.note,
            date,
            allDay: current.allDay,
            startTime: current.startTime,
            endTime: current.endTime,
            categoryId: current.categoryId,
            remindMinutes: current.remindMinutes,
            repeat: current.repeat,
          },
        }),
      })
      return res.status
    },
    { id: eventId, date: occurrenceDate, nextTitle: title, nextSaveId: uuidv7() },
  )
  expect(status).toBe(200)
}

export function heading(page: Page, name: string): Locator {
  return page.getByRole('heading', { name, level: 1 })
}

export function nowPage(page: Page): Locator {
  return page.locator('.hd-page[data-at="now"]')
}

export function cell(page: Page, date: string): Locator {
  return nowPage(page).locator(`.hd-cell[data-date="${date}"]`)
}

export async function waitDaySettled(page: Page): Promise<void> {
  const days = nowPage(page).locator('.hd-days')
  await expect(days).toHaveAttribute('data-shown', '')
  await expect(days).not.toHaveAttribute('data-moving', '')
}

export async function openDay(page: Page, date: string): Promise<void> {
  const target = cell(page, date)
  if ((await target.getAttribute('aria-expanded')) !== 'true') {
    await target.click()
  }
  await expect(target).toHaveAttribute('aria-expanded', 'true')
  await waitDaySettled(page)
}

export async function closeDay(page: Page, date: string): Promise<void> {
  const target = cell(page, date)
  if ((await target.getAttribute('aria-expanded')) === 'true') {
    await target.click()
  }
  await expect(target).toHaveAttribute('aria-expanded', 'false')
  await expect(nowPage(page).locator('.hd-days')).not.toHaveAttribute(
    'data-shown',
    '',
  )
}

export function dayCard(page: Page): Locator {
  return page.locator('.hd-dayview')
}

export function dayRow(page: Page, title: string): Locator {
  return dayCard(page).locator('.hd-row').filter({ hasText: title })
}

export function swipeLocator(page: Page, title: string): Locator {
  return dayCard(page).locator('.hd-swipe').filter({ hasText: title })
}

export async function swipeLeftMouse(
  page: Page,
  swipe: Locator,
): Promise<void> {
  const box = await swipe.locator('.hd-swipe__content').boundingBox()
  if (!box) throw new Error('找不到可以左滑的行')
  const y = box.y + box.height / 2
  await page.mouse.move(box.x + box.width * 0.82, y)
  await page.mouse.down()
  for (let step = 1; step <= 8; step += 1) {
    await page.mouse.move(
      box.x + box.width * (0.82 - step * 0.07),
      y,
    )
    await page.waitForTimeout(6)
  }
  await page.mouse.up()
  await expect(swipe).toHaveAttribute('data-open', '')
}

export async function deleteViaSwipe(
  page: Page,
  title: string,
): Promise<void> {
  const swipe = swipeLocator(page, title)
  await swipeLeftMouse(page, swipe)
  await swipe
    .getByRole('button', { name: `删除：${title}`, exact: true })
    .click()
}

export async function dragMonth(
  page: Page,
  direction: 'left' | 'right',
): Promise<void> {
  const target = page.locator('.hd-cal .hd-pages')
  const box = await target.boundingBox()
  if (!box) throw new Error('找不到月历')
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

export function undoToast(page: Page): Locator {
  return page.locator('.hd-toast')
}

/** 用合成的触摸 PointerEvent 拖动（Chromium 和 WebKit 都能跑）。 */
export async function touchDrag(
  target: Locator,
  points: Array<{ x: number; y: number }>,
): Promise<void> {
  await target.evaluate((element, list) => {
    const rect = element.getBoundingClientRect()
    let index = 0
    for (const point of list) {
      const type = index === 0 ? 'pointerdown' : 'pointermove'
      element.dispatchEvent(
        new PointerEvent(type, {
          bubbles: true,
          cancelable: true,
          composed: true,
          pointerId: 41,
          pointerType: 'touch',
          isPrimary: true,
          button: 0,
          buttons: 1,
          clientX: rect.left + point.x,
          clientY: rect.top + point.y,
        }),
      )
      index += 1
    }
    element.dispatchEvent(
      new PointerEvent('pointerup', {
        bubbles: true,
        cancelable: true,
        composed: true,
        pointerId: 41,
        pointerType: 'touch',
        isPrimary: true,
        button: 0,
        buttons: 0,
        clientX: rect.left + (list[list.length - 1]?.x ?? 0),
        clientY: rect.top + (list[list.length - 1]?.y ?? 0),
      }),
    )
  }, points)
}
