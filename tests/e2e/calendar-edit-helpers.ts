/// <reference lib="dom" />
import { readFileSync } from 'node:fs'
import { v7 as uuidv7 } from 'uuid'
import { expect, type Locator, type Page, type TestInfo } from '@playwright/test'
import { installClock, loginWith, resetCalendarData } from './calendar-data-helpers.ts'

export interface CalendarEditUser {
  username: string
  nickname: string
  password: string
}

interface TestInfoFile {
  calendarEditUsers: CalendarEditUser[]
}

export function readEditInfo(browserName: string): TestInfoFile {
  const dir = browserName === 'chromium' ? 'chromium' : 'webkit'
  return JSON.parse(
    readFileSync(`.wrangler/e2e/${dir}/test-info.json`, 'utf8'),
  ) as TestInfoFile
}

export function editUserAt(
  info: TestInfoFile,
  slot: number,
  repeatIndex: number,
): CalendarEditUser {
  const user = info.calendarEditUsers[slot * 3 + repeatIndex]
  if (!user) throw new Error('没有预置的日程编辑测试用户')
  return user
}

export async function prepareEditUser(
  page: Page,
  testInfo: TestInfo,
  slot: number,
  time: Date = new Date('2026-12-24T09:00:00+08:00'),
): Promise<void> {
  const info = readEditInfo(
    testInfo.project.name.includes('webkit') ? 'webkit' : 'chromium',
  )
  const user = editUserAt(info, slot, testInfo.repeatEachIndex)
  await installClock(page, time)
  await loginWith(page, user)
  await resetCalendarData(page)
  await turnOffFestivalForCalendarEdit(page)
}
/** 给新增的返工用例用每个槽位里没被占用的第三个预置用户。 */
export async function prepareExtraEditUser(
  page: Page,
  testInfo: TestInfo,
  order: number,
  time: Date = new Date('2026-12-24T09:00:00+08:00'),
): Promise<void> {
  const info = readEditInfo(
    testInfo.project.name.includes('webkit') ? 'webkit' : 'chromium',
  )
  const index = 3 * (order * 2 + testInfo.repeatEachIndex) + 2
  const user = info.calendarEditUsers[index]
  if (!user) throw new Error('没有预置的日程编辑测试用户')
  await installClock(page, time)
  await loginWith(page, user)
  await resetCalendarData(page)
  await turnOffFestivalForCalendarEdit(page)
}

/**
 * 这些用例固定在北京时间 12 月 24 日跑，节日装扮会占掉顶部 32px，
 * 让月视图格子变矮、少显示一条安排。这里关掉装扮，只测日历编辑本身；
 * 装扮和日历一起用的场景由 tests/e2e/festival.spec.ts 管。
 */
async function turnOffFestivalForCalendarEdit(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const res = await fetch('/api/prefs', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ effects: { festival: false } }),
    })
    if (!res.ok) throw new Error('关闭节日装扮失败')
  })
}


export function topAddButton(page: Page): Locator {
  return page.locator('.hd-topbar__tools button[aria-label="添加日程"]')
}

export function dialog(page: Page, title: string): Locator {
  return page.getByRole('dialog', { name: title, exact: true })
}

export async function waitSheetIn(sheet: Locator): Promise<void> {
  await expect(sheet).toBeVisible()
  await sheet.evaluate(async (element) => {
    await Promise.all(
      element
        .getAnimations()
        .map((animation) => animation.finished.catch(() => undefined)),
    )
  })
}

export function field(root: Locator, label: string): Locator {
  const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return root.locator('.hd-field').filter({
    has: root.page().locator('.hd-field__label', {
      hasText: new RegExp(`^${escaped}$`),
    }),
  })
}

export async function pickDateInPanel(
  page: Page,
  date: string,
): Promise<void> {
  const panel = dialog(page, '选日期')
  await waitSheetIn(panel)
  const title = panel.locator('.hd-page[data-at="now"] .hd-page__title')
  const targetYear = Number(date.slice(0, 4))
  const targetMonth = Number(date.slice(5, 7))
  for (let guard = 0; guard < 36; guard += 1) {
    const text = await title.textContent()
    const match = /(\d+)年(\d+)月/.exec(text ?? '')
    if (!match) break
    const year = Number(match[1])
    const month = Number(match[2])
    if (year === targetYear && month === targetMonth) break
    const forward =
      year * 12 + month < targetYear * 12 + targetMonth
    await panel
      .getByRole('button', { name: forward ? '下个月' : '上个月' })
      .click()
    await expect(title).not.toHaveText(text ?? '')
  }
  const day = panel.locator(`button.hd-day[data-date="${date}"]`)
  await day.click()
  await expect(day).toHaveAttribute('aria-pressed', 'true')
  await panel.getByRole('button', { name: '确定', exact: true }).click()
  await expect(panel).toHaveCount(0)
}

export async function setDateField(
  page: Page,
  root: Locator,
  label: string,
  date: string,
): Promise<void> {
  await field(root, label).locator('button.hd-input--pick').click()
  await pickDateInPanel(page, date)
}

export async function clickWheelValue(
  wheel: Locator,
  value: number,
  min = 0,
): Promise<void> {
  await wheel
    .locator('> div')
    .nth(value - min)
    .evaluate((element) => {
      ;(element as HTMLElement).click()
    })
  await expect(wheel).toHaveAttribute('aria-valuenow', String(value))
}

export async function setTimeField(
  page: Page,
  root: Locator,
  label: string,
  hour: number,
  minute: number,
): Promise<void> {
  await field(root, label).locator('button.hd-input--pick').click()
  const panel = dialog(page, '选时间')
  await waitSheetIn(panel)
  await clickWheelValue(panel.getByRole('spinbutton', { name: '小时' }), hour)
  await clickWheelValue(panel.getByRole('spinbutton', { name: '分钟' }), minute)
  await panel.getByRole('button', { name: '确定', exact: true }).click()
  await expect(panel).toHaveCount(0)
}

export async function dragSheetDown(page: Page, sheet: Locator): Promise<void> {
  await waitSheetIn(sheet)
  const head = sheet.locator('.hd-sheet__head')
  const box = await head.boundingBox()
  if (!box) throw new Error('找不到弹窗标题栏')
  const x = box.x + box.width / 2
  const y = box.y + box.height / 2
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x, y + 180, { steps: 8 })
  await page.mouse.up()
}

export async function chooseRadio(
  root: Locator,
  groupName: string,
  optionName: string,
): Promise<void> {
  await root
    .getByRole('radiogroup', { name: groupName })
    .getByRole('radio', { name: optionName, exact: true })
    .click()
}

export interface RawEvent {
  id: string
  kind: 'event' | 'deadline'
  title: string
  note: string
  categoryId: string | null
  date: string
  allDay: boolean
  startTime: string | null
  endTime: string | null
  remindMinutes: number | null
  repeat: Record<string, unknown>
  rule: { type: string; rrule?: string }
  saveId: string
  updatedAt: string
}

export interface RawOverride {
  id: string
  eventId: string
  occurrenceDate: string
  action: 'cancel' | 'modify'
  patch: Record<string, unknown>
  completedAt: string | null
}

export async function listAllEvents(
  page: Page,
): Promise<{ events: RawEvent[]; overrides: RawOverride[] }> {
  return page.evaluate(async () => {
    const events: RawEvent[] = []
    const overrides: RawOverride[] = []
    for (const [from, to] of [
      ['2026-01-01', '2026-12-31'],
      ['2027-01-01', '2027-12-31'],
    ]) {
      const res = await fetch(`/api/events?from=${from}&to=${to}`)
      const body = (await res.json()) as {
        events: RawEvent[]
        overrides: RawOverride[]
      }
      events.push(...body.events)
      overrides.push(...body.overrides)
    }
    const seen = new Set<string>()
    const uniqueEvents = events.filter((item) => {
      if (seen.has(item.id)) return false
      seen.add(item.id)
      return true
    })
    const seenOverrides = new Set<string>()
    const uniqueOverrides = overrides.filter((item) => {
      if (seenOverrides.has(item.id)) return false
      seenOverrides.add(item.id)
      return true
    })
    return { events: uniqueEvents, overrides: uniqueOverrides }
  })
}

export function eventInputFrom(
  event: RawEvent,
  changes: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    kind: event.kind,
    title: event.title,
    note: event.note,
    date: event.date,
    allDay: event.allDay,
    startTime: event.startTime,
    endTime: event.endTime,
    categoryId: event.categoryId,
    remindMinutes: event.remindMinutes,
    repeat: event.repeat,
    ...changes,
  }
}

export async function patchEventViaApi(
  page: Page,
  eventId: string,
  body: Record<string, unknown>,
): Promise<{ status: number; body: Record<string, unknown> }> {
  return page.evaluate(
    async ({ id, payload }) => {
      const res = await fetch(`/api/events/${id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      })
      let body: Record<string, unknown>
      try {
        body = (await res.json()) as Record<string, unknown>
      } catch {
        body = {}
      }
      return { status: res.status, body }
    },
    { id: eventId, payload: body },
  )
}

export async function patchEventAllViaApi(
  page: Page,
  eventId: string,
  changes: Record<string, unknown>,
): Promise<void> {
  const { events } = await listAllEvents(page)
  const current = events.find((item) => item.id === eventId)
  if (!current) throw new Error('找不到要改的日程')
  const result = await patchEventViaApi(page, eventId, {
    scope: 'all',
    occurrenceDate: current.date,
    baseSaveId: current.saveId,
    saveId: uuidv7(),
    input: eventInputFrom(current, changes),
  })
  expect(result.status, JSON.stringify(result.body)).toBe(200)
}

export async function patchOccurrenceViaApi(
  page: Page,
  eventId: string,
  occurrenceDate: string,
  changes: Record<string, unknown>,
): Promise<void> {
  const { events } = await listAllEvents(page)
  const current = events.find((item) => item.id === eventId)
  if (!current) throw new Error('找不到要改的日程')
  const result = await patchEventViaApi(page, eventId, {
    scope: 'one',
    occurrenceDate,
    baseSaveId: current.saveId,
    saveId: uuidv7(),
    input: eventInputFrom(current, changes),
  })
  expect(result.status, JSON.stringify(result.body)).toBe(200)
}

export async function deleteEventViaApi(
  page: Page,
  eventId: string,
): Promise<void> {
  const status = await page.evaluate(async (id) => {
    const res = await fetch(`/api/events/${id}?scope=all`, {
      method: 'DELETE',
    })
    return res.status
  }, eventId)
  expect(status).toBe(200)
}

export async function setThemeBase(
  page: Page,
  base: 'light' | 'dark',
): Promise<void> {
  const status = await page.evaluate(async (themeBase) => {
    const res = await fetch('/api/prefs', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        theme: { v: 1, marker: 'yellow', base: themeBase },
      }),
    })
    return res.status
  }, base)
  expect(status).toBe(200)
  await page.reload()
  await expect(page.locator('html')).toHaveAttribute('data-paper', base)
}

export async function openEditRow(
  page: Page,
  title: string,
): Promise<Locator> {
  const card = page.locator('.hd-dayview')
  const row = card.locator('.hd-row').filter({ hasText: title }).first()
  await row.locator('button.hd-row__main').click()
  const sheet = dialog(page, '改日程')
  await waitSheetIn(sheet)
  return sheet
}

export async function fillEventTitle(
  sheet: Locator,
  title: string,
): Promise<void> {
  await sheet.getByLabel('标题', { exact: true }).fill(title)
}
