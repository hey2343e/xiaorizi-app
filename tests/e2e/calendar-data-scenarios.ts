/// <reference lib="dom" />
import { expect, type Page, type TestInfo } from '@playwright/test'
import { v7 as uuidv7 } from 'uuid'
import {
  categoryIds,
  cell,
  closeDay,
  createEvent,
  dayRow,
  deleteViaSwipe,
  dragMonth,
  heading,
  installClock,
  openDay,
  prepareUser,
  undoToast,
} from './calendar-data-helpers.ts'

export async function runCompletionScenario(
  page: Page,
  testInfo: TestInfo,
): Promise<void> {
  await installClock(page)
  await prepareUser(page, testInfo)
  await createEvent(page, { title: '写作业', date: '2026-12-24' })
  await createEvent(page, { title: '健身', date: '2026-12-01', startTime: '18:30', endTime: '19:30', repeat: { type: 'weekly' } })
  await page.goto('/calendar')
  await expect(heading(page, '12月')).toBeVisible({ timeout: 15000 })
  await openDay(page, '2026-12-24')
  const checkbox = dayRow(page, '写作业').getByRole('checkbox', { name: '完成：写作业' })
  await checkbox.click()
  await expect(dayRow(page, '写作业')).toHaveAttribute('data-done', '')
  await expect(cell(page, '2026-12-24').locator('.hd-bar[data-cat="gray"]')).toHaveAttribute('data-done', '')
  await page.reload()
  await expect(heading(page, '12月')).toBeVisible({ timeout: 15000 })
  await openDay(page, '2026-12-24')
  await expect(dayRow(page, '写作业')).toHaveAttribute('data-done', '')

  await closeDay(page, '2026-12-24')
  await openDay(page, '2026-12-15')
  const gym = dayRow(page, '健身').getByRole('checkbox', { name: '完成：健身' })
  await gym.click()
  await expect(cell(page, '2026-12-15').locator('.hd-bar[data-cat="gray"]')).toHaveAttribute('data-done', '')
  await expect(cell(page, '2026-12-22').locator('.hd-bar[data-cat="gray"]')).not.toHaveAttribute('data-done', '')
  await closeDay(page, '2026-12-15')
  await openDay(page, '2026-12-24')
  await page.route('**/api/events/*/completion', (route) =>
    route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":{"code":"INTERNAL","message":"坏了"}}' }),
  )
  await checkbox.click()
  await expect(undoToast(page)).toContainText('没存上，已经改回来了')
  await expect(undoToast(page)).toContainText('知道了')
  await expect(dayRow(page, '写作业')).toHaveAttribute('data-done', '')
  await page.unroute('**/api/events/*/completion')

  await createEvent(page, { title: '连点', date: '2026-12-25' })
  await expect(cell(page, '2026-12-25').locator('.hd-bar')).toHaveCount(0)
  await page.reload()
  await expect(heading(page, '12月')).toBeVisible({ timeout: 15000 })
  await openDay(page, '2026-12-25')
  let release = () => {}
  const gate = new Promise<void>((resolve) => { release = resolve })
  let active = 0
  let maxActive = 0
  let arrived = () => {}
  const firstRouted = new Promise<void>((resolve) => { arrived = resolve })
  await page.route('**/api/events/*/completion', async (route) => {
    active += 1
    maxActive = Math.max(maxActive, active)
    arrived()
    await gate
    const res = await route.fetch()
    await route.fulfill({ response: res })
    active -= 1
  })
  const rapid = dayRow(page, '连点').getByRole('checkbox', { name: '完成：连点' })
  await rapid.click()
  await firstRouted
  await rapid.click({ force: true })
  await rapid.click({ force: true })
  const saved = page.waitForResponse(
    (res) => res.url().includes('/completion') && res.request().method() === 'PUT',
  )
  release()
  await saved
  await expect(rapid).toHaveAttribute('aria-checked', 'true')
  expect(maxActive).toBe(1)
  await page.unroute('**/api/events/*/completion')

  await createEvent(page, { title: '前台', date: '2026-12-26' })
  await page.reload()
  await expect(heading(page, '12月')).toBeVisible({ timeout: 15000 })
  await openDay(page, '2026-12-26')
  let release2 = () => {}
  const gate2 = new Promise<void>((resolve) => { release2 = resolve })
  await page.route('**/api/events/*/completion', async (route) => {
    await gate2
    const res = await route.fetch()
    await route.fulfill({ response: res })
  })
  const front = dayRow(page, '前台').getByRole('checkbox', { name: '完成：前台' })
  await front.click()
  await expect(dayRow(page, '前台')).toHaveAttribute('data-done', '')
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  await page.waitForResponse((res) => res.url().includes('/api/events?') && res.request().method() === 'GET')
  await expect(dayRow(page, '前台')).toHaveAttribute('data-done', '')
  const saved2 = page.waitForResponse(
    (res) => res.url().includes('/completion') && res.request().method() === 'PUT',
  )
  release2()
  await saved2
  await page.unroute('**/api/events/*/completion')
  await page.reload()
  await expect(heading(page, '12月')).toBeVisible({ timeout: 15000 })
  await openDay(page, '2026-12-26')
  await expect(dayRow(page, '前台')).toHaveAttribute('data-done', '')
}

export async function runDeleteFailureScenario(
  page: Page,
  testInfo: TestInfo,
): Promise<void> {
  await installClock(page)
  await prepareUser(page, testInfo)
  await createEvent(page, { title: '没存上', date: '2026-12-24' })
  const lostId = await createEvent(page, { title: '丢了回应', date: '2026-12-25' })
  await createEvent(page, { title: '撤销失败', date: '2026-12-26' })
  await createEvent(page, { title: '甲', date: '2026-12-27' })
  await createEvent(page, { title: '乙', date: '2026-12-27' })
  await page.goto('/calendar')
  await expect(heading(page, '12月')).toBeVisible({ timeout: 15000 })

  await openDay(page, '2026-12-24')
  let releaseFail = () => {}
  const failGate = new Promise<void>((resolve) => { releaseFail = resolve })
  await page.route(/\/api\/events\/[^/]+\?scope=/, async (route) => {
    await failGate
    await route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":{"code":"INTERNAL","message":"坏了"}}' })
  })
  await deleteViaSwipe(page, '没存上')
  await expect(dayRow(page, '没存上')).toHaveCount(0)
  releaseFail()
  await expect(undoToast(page)).toContainText('没删掉，已经放回来了')
  await expect(undoToast(page)).toContainText('知道了')
  await expect(dayRow(page, '没存上')).toBeVisible()
  await page.unroute(/\/api\/events\/[^/]+\?scope=/)
  await closeDay(page, '2026-12-24')

  await openDay(page, '2026-12-25')
  const lostPattern = new RegExp(`/api/events/${lostId}\\?scope=`)
  await page.route(lostPattern, async (route) => {
    await route.fetch()
    await route.abort('failed')
  })
  await deleteViaSwipe(page, '丢了回应')
  await expect(undoToast(page)).toContainText('已删除')
  await expect(dayRow(page, '丢了回应')).toHaveCount(0)
  await undoToast(page).getByRole('button', { name: '撤销' }).click()
  await expect(dayRow(page, '丢了回应')).toBeVisible()
  await page.unroute(lostPattern)
  await closeDay(page, '2026-12-25')

  await openDay(page, '2026-12-26')
  await deleteViaSwipe(page, '撤销失败')
  await expect(undoToast(page)).toContainText('已删除')
  let restoreAttempts = 0
  await page.route('**/api/events/*/restore', async (route) => {
    restoreAttempts += 1
    if (restoreAttempts === 1) {
      await route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":{"code":"INTERNAL","message":"坏了"}}' })
      return
    }
    const res = await route.fetch()
    await route.fulfill({ response: res })
  })
  await undoToast(page).getByRole('button', { name: '撤销' }).click()
  await expect(undoToast(page)).toContainText('没撤销成，再试一次')
  await expect(dayRow(page, '撤销失败')).toHaveCount(0)
  await undoToast(page).getByRole('button', { name: '撤销' }).click()
  await expect(dayRow(page, '撤销失败')).toBeVisible()
  await page.unroute('**/api/events/*/restore')
  await closeDay(page, '2026-12-26')

  await openDay(page, '2026-12-27')
  await deleteViaSwipe(page, '甲')
  await expect(undoToast(page)).toContainText('已删除')
  await deleteViaSwipe(page, '乙')
  await expect(undoToast(page)).toContainText('已删除')
  await undoToast(page).getByRole('button', { name: '撤销' }).click()
  await expect(dayRow(page, '乙')).toBeVisible()
  await expect(dayRow(page, '甲')).toHaveCount(0)
}

export async function runLoadRetryAndStaleScenario(
  page: Page,
  testInfo: TestInfo,
): Promise<void> {
  await installClock(page)
  await prepareUser(page, testInfo)
  const cats = await categoryIds(page)
  await createEvent(page, { title: '十二月', date: '2026-12-24', categoryId: cats['学习'] })
  const janId = await createEvent(page, { title: '旧标题', date: '2027-01-05', categoryId: cats['学习'] })
  let failedOnce = false
  await page.route(/\/api\/events\?/, async (route) => {
    if (!failedOnce) {
      failedOnce = true
      await route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":{"code":"INTERNAL","message":"坏了"}}' })
      return
    }
    await route.continue()
  })
  await page.goto('/calendar')
  await expect(page.getByText('安排没加载出来')).toBeVisible({ timeout: 15000 })
  await page.getByRole('button', { name: '重试', exact: true }).click()
  await expect(cell(page, '2026-12-24').locator('.hd-bar')).toContainText('十二月')
  await page.unroute(/\/api\/events\?/)

  let release = () => {}
  const gate = new Promise<void>((resolve) => { release = resolve })
  let captured = () => {}
  const oldCaptured = new Promise<void>((resolve) => { captured = resolve })
  await page.route(/\/api\/events\?/, async (route) => {
    const url = new URL(route.request().url())
    if (url.searchParams.get('from') !== '2026-11-01') {
      await route.continue()
      return
    }
    const oldRes = await route.fetch()
    const oldBody = await oldRes.text()
    const list = await page.request.get('/api/events?from=2026-12-01&to=2027-01-31')
    const data = (await list.json()) as { events: Array<Record<string, unknown>> }
    const ev = data.events.find((item) => item.id === janId)
    if (ev) {
      const origin = new URL(page.url()).origin
      await page.request.patch(`/api/events/${janId}`, {
        headers: { origin },
        data: {
          scope: 'all',
          occurrenceDate: ev.date,
          baseSaveId: ev.saveId,
          saveId: uuidv7(),
          input: {
            kind: ev.kind, title: '新标题', note: ev.note, date: ev.date,
            allDay: ev.allDay, startTime: ev.startTime, endTime: ev.endTime,
            categoryId: ev.categoryId, remindMinutes: ev.remindMinutes,
            repeat: ev.repeat,
          },
        },
      })
    }
    captured()
    await gate
    await route.fulfill({ status: 200, contentType: 'application/json', body: oldBody })
  })
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  await oldCaptured
  await dragMonth(page, 'left')
  await expect(heading(page, '1月')).toBeVisible({ timeout: 5000 })
  await expect(cell(page, '2027-01-05').locator('.hd-bar')).toContainText('新标题')
  release()
  await page.waitForTimeout(150)
  await expect(cell(page, '2027-01-05').locator('.hd-bar')).toContainText('新标题')
  await page.unroute(/\/api\/events\?/)
}
