/// <reference lib="dom" />
import { expect, test } from '@playwright/test'
import {
  categoryIds,
  cell,
  closeDay,
  completeOccurrence,
  createEvent,
  dayCard,
  dayRow,
  deleteViaSwipe,
  dragMonth,
  heading,
  installClock,
  loginWith,
  nowPage,
  openDay,
  patchOccurrenceTitle,
  prepareUser,
  readInfo,
  resetCalendarData,
  userFor,
  undoToast,
  logoutViaUi,
  touchDrag,
  swipeLocator,
} from './calendar-data-helpers.ts'
import {
  runCompletionScenario,
  runDeleteFailureScenario,
  runLoadRetryAndStaleScenario,
} from './calendar-data-scenarios.ts'

test('1. 日程、截止、全天、跨半夜、每周重复显示和颜色、刷新、换月', async ({
  page,
}, testInfo) => {
  await installClock(page)
  await prepareUser(page, testInfo)
  const cats = await categoryIds(page)
  await createEvent(page, { title: '开会', date: '2026-12-24', categoryId: cats['学习'] })
  await createEvent(page, { title: '交报告', date: '2026-12-24', kind: 'deadline', startTime: '23:59', categoryId: cats['作业考试'] })
  await createEvent(page, { title: '生日', date: '2026-12-25', allDay: true, categoryId: cats['娱乐'] })
  await createEvent(page, { title: '跨年', date: '2026-12-31', startTime: '22:00', endTime: '00:30', categoryId: cats['社交'] })
  await createEvent(page, { title: '健身', date: '2026-12-01', startTime: '18:30', endTime: '19:30', categoryId: cats['运动'], repeat: { type: 'weekly' } })
  await page.goto('/calendar')
  await expect(heading(page, '12月')).toBeVisible({ timeout: 15000 })
  await expect(cell(page, '2026-12-24').locator('.hd-bar[data-cat="blue"]')).toContainText('开会')
  await expect(cell(page, '2026-12-24').locator('.hd-bar[data-cat="orange"]')).toContainText('交报告')
  await expect(cell(page, '2026-12-25').locator('.hd-bar[data-cat="pink"]')).toContainText('生日')
  await expect(cell(page, '2026-12-31').locator('.hd-bar[data-cat="purple"]')).toContainText('跨年')
  for (const date of ['2026-12-01', '2026-12-15', '2026-12-29']) {
    await expect(cell(page, date).locator('.hd-bar[data-cat="teal"]')).toContainText('健身')
  }
  await openDay(page, '2026-12-24')
  await expect(dayRow(page, '开会')).toContainText('09:00')
  await expect(dayRow(page, '交报告')).toContainText('截止')
  await expect(dayRow(page, '交报告')).toContainText('23:59')
  await cell(page, '2026-12-25').click()
  await expect(dayRow(page, '生日')).toContainText('全天')
  await closeDay(page, '2026-12-25')
  await openDay(page, '2026-12-31')
  await expect(dayRow(page, '跨年')).toContainText('到第二天 00:30')
  await page.reload()
  await expect(heading(page, '12月')).toBeVisible({ timeout: 15000 })
  await expect(cell(page, '2026-12-24').locator('.hd-bar[data-cat="blue"]')).toContainText('开会')
  await dragMonth(page, 'left')
  await expect(heading(page, '1月')).toBeVisible({ timeout: 5000 })
  await expect(cell(page, '2027-01-05').locator('.hd-bar[data-cat="teal"]')).toContainText('健身')
})

test('2. 勾完成：只划一次、刷新还在、失败弹回、连点排队、重取不冲掉', async ({ page }, testInfo) => {
  await runCompletionScenario(page, testInfo)
})
test('3. 删除三种范围再撤销：完成和单独改过的都回来', async ({ page }, testInfo) => {
  await installClock(page)
  await prepareUser(page, testInfo)
  const id = await createEvent(page, { title: '健身', date: '2026-12-01', startTime: '18:30', endTime: '19:30', repeat: { type: 'weekly' } })
  await completeOccurrence(page, id, '2026-12-08')
  await patchOccurrenceTitle(page, id, '2026-12-15', '健身改')
  await page.goto('/calendar')
  await expect(heading(page, '12月')).toBeVisible({ timeout: 15000 })
  await expect(cell(page, '2026-12-15').locator('.hd-bar')).toContainText('健身改')

  await openDay(page, '2026-12-01')
  await deleteViaSwipe(page, '健身')
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByText('删哪几次？')).toBeVisible()
  await expect(dialog.getByRole('radio', { name: '只这一次' })).toHaveAttribute('aria-checked', 'true')
  await expect(dialog.getByRole('status')).toHaveText('只删掉 12月1日 这一次，其他的不动')
  await dialog.getByRole('button', { name: '删除', exact: true }).click()
  await expect(cell(page, '2026-12-01').locator('.hd-bar')).toHaveCount(0)
  await expect(cell(page, '2026-12-29').locator('.hd-bar')).toContainText('健身')
  await expect(undoToast(page)).toContainText('已删除')
  await undoToast(page).getByRole('button', { name: '撤销' }).click()
  await expect(cell(page, '2026-12-01').locator('.hd-bar')).toContainText('健身')
  await closeDay(page, '2026-12-01')

  await openDay(page, '2026-12-22')
  await deleteViaSwipe(page, '健身')
  await page.getByRole('dialog').getByRole('radio', { name: '这次和以后' }).click()
  await expect(page.getByRole('dialog').getByRole('status')).toHaveText('从 12月22日 起都删掉，之前的不动')
  await page.getByRole('dialog').getByRole('button', { name: '删除', exact: true }).click()
  await expect(cell(page, '2026-12-15').locator('.hd-bar')).toContainText('健身改')
  await expect(cell(page, '2026-12-22').locator('.hd-bar')).toHaveCount(0)
  await undoToast(page).getByRole('button', { name: '撤销' }).click()
  await expect(cell(page, '2026-12-22').locator('.hd-bar')).toContainText('健身')
  await closeDay(page, '2026-12-22')

  await openDay(page, '2026-12-15')
  await deleteViaSwipe(page, '健身改')
  await page.getByRole('dialog').getByRole('radio', { name: '全部' }).click()
  await expect(page.getByRole('dialog').getByRole('status')).toHaveText('每一次都删掉，以前的也算')
  await page.getByRole('dialog').getByRole('button', { name: '删除', exact: true }).click()
  await expect(cell(page, '2026-12-01').locator('.hd-bar')).toHaveCount(0)
  await expect(cell(page, '2026-12-29').locator('.hd-bar')).toHaveCount(0)
  await undoToast(page).getByRole('button', { name: '撤销' }).click()
  await expect(cell(page, '2026-12-15').locator('.hd-bar')).toContainText('健身改')
  await expect(cell(page, '2026-12-08').locator('.hd-bar')).toHaveAttribute('data-done', '')
  await page.reload()
  await expect(heading(page, '12月')).toBeVisible({ timeout: 15000 })
  await expect(cell(page, '2026-12-15').locator('.hd-bar')).toContainText('健身改')
  await expect(cell(page, '2026-12-08').locator('.hd-bar')).toHaveAttribute('data-done', '')
})

test('4. 删除失败放回、回应丢了当删好、撤销失败能再点、连着删两条', async ({ page }, testInfo) => {
  await runDeleteFailureScenario(page, testInfo)
})
test('5. 没加载出来能重试；换月很快、旧的回应最后才到', async ({ page }, testInfo) => {
  await runLoadRetryAndStaleScenario(page, testInfo)
})
test('6. 退出换人看不到前一个人的；旧请求拖到后一个人登录后也看不到', async ({
  page,
}, testInfo) => {
  await installClock(page)
  const info = readInfo(testInfo.project.name.includes('webkit') ? 'webkit' : 'chromium')
  const userA = userFor(info, testInfo, 1)
  const userB = userFor(info, testInfo, 2)
  await loginWith(page, userA)
  await resetCalendarData(page)
  await createEvent(page, { title: '甲的秘密', date: '2026-12-24' })
  await page.goto('/calendar')
  await expect(heading(page, '12月')).toBeVisible({ timeout: 15000 })
  await expect(cell(page, '2026-12-24').locator('.hd-bar')).toContainText('甲的秘密')

  let release = () => {}
  const gate = new Promise<void>((resolve) => { release = resolve })
  let captured = () => {}
  const arrived = new Promise<void>((resolve) => { captured = resolve })
  let held = false
  await page.route(/\/api\/events\?/, async (route) => {
    if (held) {
      await route.continue()
      return
    }
    held = true
    const oldRes = await route.fetch()
    const oldBody = await oldRes.text()
    captured()
    await gate
    try {
      await route.fulfill({ status: 200, contentType: 'application/json', body: oldBody })
    } catch {
      // 退出登录时请求已经被中断
    }
  })
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  await arrived
  await logoutViaUi(page)
  await loginWith(page, userB)
  await page.unroute(/\/api\/events\?/)
  await resetCalendarData(page)
  await createEvent(page, { title: '乙的安排', date: '2026-12-24' })
  await page.goto('/calendar')
  await expect(heading(page, '12月')).toBeVisible({ timeout: 15000 })
  await expect(cell(page, '2026-12-24').locator('.hd-bar')).toContainText('乙的安排')
  release()
  await page.waitForTimeout(150)
  await expect(cell(page, '2026-12-24').locator('.hd-bar')).toContainText('乙的安排')
  await expect(cell(page, '2026-12-24').locator('.hd-bar')).not.toContainText('甲的秘密')
})

test('7. 断网时不能勾、不能删、撤销不能点；恢复后能', async ({ page }, testInfo) => {
  await installClock(page)
  await prepareUser(page, testInfo)
  await createEvent(page, { title: '断网测试', date: '2026-12-24' })
  await createEvent(page, { title: '撤销断网', date: '2026-12-25' })
  await page.goto('/calendar')
  await expect(heading(page, '12月')).toBeVisible({ timeout: 15000 })
  await openDay(page, '2026-12-25')
  await deleteViaSwipe(page, '撤销断网')
  await expect(undoToast(page)).toContainText('已删除')
  await openDay(page, '2026-12-24')
  await page.context().setOffline(true)
  await expect(undoToast(page).getByRole('button', { name: '撤销' })).toBeDisabled()
  const check = dayRow(page, '断网测试').getByRole('checkbox', { name: '完成：断网测试' })
  await expect(check).toBeDisabled()
  await expect(dayCard(page).locator('.hd-swipe')).toHaveCount(0)
  await page.context().setOffline(false)
  await expect(check).toBeEnabled()
  await expect(dayCard(page).locator('.hd-swipe')).toHaveCount(1)
  await check.click()
  await expect(dayRow(page, '断网测试')).toHaveAttribute('data-done', '')
  if ((await undoToast(page).count()) > 0) {
    await undoToast(page).getByRole('button', { name: '撤销' }).click()
  }
})

test('8. 左滑斜下 15 度能滑开且卡片不动；安排放得下时按在安排上下拉能收起（触摸）', async ({
  page,
}, testInfo) => {
  await installClock(page)
  await prepareUser(page, testInfo)
  await createEvent(page, { title: '安排一', date: '2026-12-24' })
  await createEvent(page, { title: '安排二', date: '2026-12-24' })
  await page.goto('/calendar')
  await expect(heading(page, '12月')).toBeVisible({ timeout: 15000 })
  await openDay(page, '2026-12-24')
  await page.evaluate(() => {
    Element.prototype.setPointerCapture = () => undefined
    Element.prototype.releasePointerCapture = () => undefined
  })
  const content = swipeLocator(page, '安排一').locator('.hd-swipe__content')
  const box = await content.boundingBox()
  if (!box) throw new Error('找不到安排行')
  const dx = -Math.min(160, box.width * 0.5)
  const dy = Math.abs(dx) * Math.tan((15 * Math.PI) / 180)
  const startX = box.width * 0.8
  const startY = box.height / 2 - dy / 2
  const points = Array.from({ length: 9 }, (_, index) => ({
    x: startX + (dx * index) / 8,
    y: startY + (dy * index) / 8,
  }))
  await touchDrag(content, points)
  const swipe = swipeLocator(page, '安排一')
  await expect(swipe).toHaveAttribute('data-open', '')
  await expect(swipe.getByRole('button', { name: '编辑：安排一' })).toBeVisible()
  await expect(swipe.getByRole('button', { name: '删除：安排一' })).toBeVisible()
  const days = nowPage(page).locator('.hd-days')
  await expect(days).not.toHaveAttribute('data-moving', '')
  await expect(days).toHaveAttribute('data-shown', '')

  await cell(page, '2026-12-24').click()
  await expect(cell(page, '2026-12-24')).toHaveAttribute('aria-expanded', 'false')
  await openDay(page, '2026-12-24')
  const pull = swipeLocator(page, '安排二').locator('.hd-swipe__content')
  const pullBox = await pull.boundingBox()
  if (!pullBox) throw new Error('找不到安排行')
  const downPoints = Array.from({ length: 9 }, (_, index) => ({
    x: pullBox.width / 2,
    y: pullBox.height / 2 + index * 18,
  }))
  await touchDrag(pull, downPoints)
  await expect(cell(page, '2026-12-24')).toHaveAttribute('aria-expanded', 'false', { timeout: 5000 })
})

test('9. 跨月过零点：标题 1月、圈在 1 日；翻页中过零点不多翻一个月', async ({
  page,
}, testInfo) => {
  await installClock(page, new Date('2026-12-31T23:59:00+08:00'))
  await prepareUser(page, testInfo)
  await page.goto('/calendar')
  await expect(heading(page, '12月')).toBeVisible({ timeout: 15000 })
  await expect(cell(page, '2026-12-31')).toHaveAttribute('aria-current', 'date')
  await page.clock.fastForward('00:02:00')
  await expect(heading(page, '1月')).toBeVisible({ timeout: 5000 })
  await expect(cell(page, '2027-01-01')).toHaveAttribute('aria-current', 'date')

  await page.reload()
  await expect(heading(page, '1月')).toBeVisible({ timeout: 15000 })
  await page.clock.install({ time: new Date('2026-12-31T23:59:00+08:00') })
  await page.goto('/calendar')
  await expect(heading(page, '12月')).toBeVisible({ timeout: 15000 })
  const pages = page.locator('.hd-cal .hd-pages')
  const box = await pages.boundingBox()
  if (!box) throw new Error('找不到月历')
  const y = box.height / 2
  await page.mouse.move(box.x + box.width * 0.82, y)
  await page.mouse.down()
  for (let step = 1; step <= 5; step += 1) {
    await page.mouse.move(box.x + box.width * (0.82 - step * 0.08), y)
    await page.waitForTimeout(5)
  }
  await expect(pages).toHaveAttribute('data-moving')
  await page.clock.fastForward('00:02:00')
  for (let step = 6; step <= 8; step += 1) {
    await page.mouse.move(box.x + box.width * (0.82 - step * 0.08), y)
    await page.waitForTimeout(5)
  }
  await page.mouse.up()
  await expect(heading(page, '1月')).toBeVisible({ timeout: 5000 })
  await expect(heading(page, '2月')).toHaveCount(0)
})

test('10. 320、360 宽和字号 125% 浅色、夜间都没有横向滚动', async ({ page }, testInfo) => {
  await installClock(page)
  await prepareUser(page, testInfo)
  await createEvent(page, { title: '把上周借的三本书还给图书馆，顺便问问能不能续借', date: '2026-12-24' })
  await page.goto('/calendar')
  await expect(heading(page, '12月')).toBeVisible({ timeout: 15000 })
  for (const base of ['light', 'dark'] as const) {
    await page.evaluate(async (nextBase) => {
      await fetch('/api/prefs', {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ theme: { v: 1, marker: 'yellow', base: nextBase } }),
      })
    }, base)
    await page.reload()
    await expect(heading(page, '12月')).toBeVisible({ timeout: 15000 })
    await expect(page.locator('html')).toHaveAttribute('data-paper', base)
    for (const width of [320, 360]) {
      await page.setViewportSize({ width, height: 700 })
      for (const fontSize of ['100%', '125%']) {
        await page.evaluate((size) => {
          document.documentElement.style.fontSize = size
        }, fontSize)
        const metrics = await page.evaluate(() => ({
          scrollWidth: document.documentElement.scrollWidth,
          clientWidth: document.documentElement.clientWidth,
          bodyScrollWidth: document.body.scrollWidth,
        }))
        const label = `${base} ${width} ${fontSize}`
        expect(metrics.scrollWidth, label).toBeLessThanOrEqual(metrics.clientWidth)
        expect(metrics.bodyScrollWidth, label).toBeLessThanOrEqual(metrics.clientWidth)
      }
    }
    await page.setViewportSize({ width: 360, height: 700 })
    await page.evaluate(() => {
      document.documentElement.style.fontSize = '125%'
    })
    await openDay(page, '2026-12-24')
    const opened = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
      bodyScrollWidth: document.body.scrollWidth,
    }))
    expect(opened.scrollWidth, `${base} open`).toBeLessThanOrEqual(opened.clientWidth)
    expect(opened.bodyScrollWidth, `${base} open`).toBeLessThanOrEqual(opened.clientWidth)
  }
})


test('11. 点开今天：09:05 的截止到 09:06 自己变「过期了」', async ({ page }, testInfo) => {
  await installClock(page)
  await prepareUser(page, testInfo)
  await createEvent(page, {
    title: '交作业',
    date: '2026-12-24',
    kind: 'deadline',
    startTime: '09:05',
  })
  await page.goto('/calendar')
  await expect(heading(page, '12月')).toBeVisible({ timeout: 15000 })
  await openDay(page, '2026-12-24')
  const row = dayRow(page, '交作业')
  await expect(row).toContainText('截止')
  await expect(row).not.toContainText('过期了')
  await page.clock.fastForward('00:06:01')
  await expect(row).toContainText('过期了')
})

test('12. 断网翻月保留已有内容；联网但请求失败一次也不清空别的月份', async ({ page }, testInfo) => {
  await installClock(page)
  await prepareUser(page, testInfo)
  await createEvent(page, { title: '十二月安排', date: '2026-12-24' })
  await createEvent(page, { title: '一月安排', date: '2027-01-05' })
  await page.goto('/calendar')
  await expect(heading(page, '12月')).toBeVisible({ timeout: 15000 })
  await expect(cell(page, '2026-12-24').locator('.hd-bar')).toContainText('十二月安排')

  await page.context().setOffline(true)
  await dragMonth(page, 'left')
  await expect(heading(page, '1月')).toBeVisible({ timeout: 5000 })
  await expect(page.getByText('安排没加载出来')).toBeVisible({ timeout: 5000 })
  await expect(cell(page, '2027-01-05').locator('.hd-bar')).toContainText('一月安排')
  await dragMonth(page, 'right')
  await expect(heading(page, '12月')).toBeVisible({ timeout: 5000 })
  await expect(cell(page, '2026-12-24').locator('.hd-bar')).toContainText('十二月安排')
  await expect(page.getByText('安排没加载出来')).toBeVisible()

  await page.context().setOffline(false)
  await expect(page.getByText('安排没加载出来')).toHaveCount(0, {
    timeout: 10000,
  })
  await page.unroute(/\/api\/events\?/)

  let failOnce = true
  await page.route(/\/api\/events\?/, async (route) => {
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
  await dragMonth(page, 'left')
  await expect(heading(page, '1月')).toBeVisible({ timeout: 5000 })
  await expect(page.getByText('安排没加载出来')).toBeVisible({ timeout: 5000 })
  await expect(cell(page, '2027-01-05').locator('.hd-bar')).toContainText('一月安排')
  await page.getByRole('button', { name: '重试', exact: true }).click()
  await expect(page.getByText('安排没加载出来')).toHaveCount(0)
  await dragMonth(page, 'right')
  await expect(heading(page, '12月')).toBeVisible({ timeout: 5000 })
  await expect(cell(page, '2026-12-24').locator('.hd-bar')).toContainText('十二月安排')
  await page.unroute(/\/api\/events\?/)
})

test('13. 回应丢了：删除 404、撤销和勾完成核对后按服务器为准，不说失败', async ({ page }, testInfo) => {
  await installClock(page)
  await prepareUser(page, testInfo)
  const restoreLostId = await createEvent(page, { title: '撤销丢了', date: '2026-12-24' })
  const completionId = await createEvent(page, { title: '勾完成丢了', date: '2026-12-24' })
  const deleteGoneId = await createEvent(page, { title: '删了报404', date: '2026-12-24' })
  await page.goto('/calendar')
  await expect(heading(page, '12月')).toBeVisible({ timeout: 15000 })
  await openDay(page, '2026-12-24')

  await page.evaluate(async (id) => {
    await fetch(`/api/events/${id}?scope=all`, { method: 'DELETE' })
  }, deleteGoneId)
  const deletePattern = new RegExp(`/api/events/${deleteGoneId}\\?scope=`)
  await page.route(deletePattern, (route) =>
    route.fulfill({
      status: 404,
      contentType: 'application/json',
      body: '{"error":{"code":"NOT_FOUND","message":"找不到这条安排"}}',
    }),
  )
  await deleteViaSwipe(page, '删了报404')
  await expect(dayRow(page, '删了报404')).toHaveCount(0)
  await expect(undoToast(page)).toContainText('已删除')
  await page.unroute(deletePattern)

  await deleteViaSwipe(page, '撤销丢了')
  await expect(undoToast(page)).toContainText('已删除')
  const restorePattern = new RegExp(`/api/events/${restoreLostId}/restore`)
  await page.route(restorePattern, async (route) => {
    await route.fetch()
    await route.abort('failed')
  })
  await undoToast(page).getByRole('button', { name: '撤销' }).click()
  await expect(dayRow(page, '撤销丢了')).toBeVisible()
  await expect(undoToast(page)).toHaveCount(0)
  await page.unroute(restorePattern)

  await page.evaluate(
    async ({ id, date }) => {
      const res = await fetch(`/api/events/${id}/completion`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ occurrenceDate: date, completed: true }),
      })
      if (!res.ok) throw new Error(`准备状态失败：${res.status}`)
    },
    { id: completionId, date: '2026-12-24' },
  )
  await page.route('**/api/events/*/completion', (route) =>
    route.abort('failed'),
  )
  const check = dayRow(page, '勾完成丢了').getByRole('checkbox', { name: '完成：勾完成丢了' })
  await check.click()
  await expect(dayRow(page, '勾完成丢了')).toHaveAttribute('data-done', '')
  await expect(undoToast(page)).toHaveCount(0)
  await page.unroute('**/api/events/*/completion')
  await page.reload()
  await expect(heading(page, '12月')).toBeVisible({ timeout: 15000 })
  await openDay(page, '2026-12-24')
  await expect(dayRow(page, '勾完成丢了')).toHaveAttribute('data-done', '')
})
