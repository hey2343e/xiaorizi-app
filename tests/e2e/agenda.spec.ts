/// <reference lib="dom" />
import { expect, test } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'
import { createFakePrefs, mockCalendarApi, mockPrefsApi } from './helpers.ts'
import type { FakeCalendarEvent } from './helpers.ts'
import {
  completeOccurrence,
  createEvent,
  installClock,
  undoToast,
} from './calendar-data-helpers.ts'
import {
  dialog,
  fillEventTitle,
  listAllEvents,
  prepareAgendaUser,
  prepareAgendaStyleUser,
  setDateField,
  setThemeBase,
  topAddButton,
  waitSheetIn,
} from './calendar-edit-helpers.ts'

function viewGroup(page: Page): Locator {
  return page.getByRole('radiogroup', { name: '看哪种' })
}

async function switchView(page: Page, name: string): Promise<void> {
  await viewGroup(page)
    .getByRole('radio', { name, exact: true })
    .click()
}

async function gotoCalendar(page: Page): Promise<void> {
  await page.goto('/calendar')
  await expect(viewGroup(page)).toBeVisible({ timeout: 15000 })
}

async function gotoList(
  page: Page,
  options: { waitForMonth?: boolean } = {},
): Promise<void> {
  if (options.waitForMonth) {
    // 先等月历首屏那一批取完再切列表：否则切视图会把月历那一批中途换掉，
    // 页面状态停在加载中，后一段慢时连前一段也不出来（其他用例故意卡住请求看骨架屏，不能都等）。
    const monthLoaded = page.waitForResponse((response) => {
      if (response.request().method() !== 'GET') return false
      const url = new URL(response.url())
      return (
        url.pathname === '/api/events' &&
        url.searchParams.get('from') === '2026-11-01' &&
        url.searchParams.get('to') === '2027-01-31'
      )
    })
    const categoriesLoaded = page.waitForResponse((response) => {
      if (response.request().method() !== 'GET') return false
      const url = new URL(response.url())
      return url.pathname === '/api/categories'
    })
    await gotoCalendar(page)
    await Promise.all([monthLoaded, categoriesLoaded])
    await page.evaluate(
      () =>
        new Promise<void>((resolve) => {
          window.requestAnimationFrame(() => resolve())
        }),
    )
  } else {
    await gotoCalendar(page)
  }
  await switchView(page, '列表')
  await expect(page.locator('.hd-cal.hd-agenda')).toBeVisible()
}

function day(page: Page, date: string): Locator {
  return page.locator(`.hd-agenda__day[data-day="${date}"]`)
}

function lateSection(page: Page): Locator {
  return page.locator('.hd-agenda__day[aria-label="以前没做完的"]')
}

function row(scope: Locator, title: string): Locator {
  return scope.locator('.hd-row').filter({ hasText: title }).first()
}

function checkbox(scope: Locator, title: string): Locator {
  return scope.getByRole('checkbox', { name: `完成：${title}` })
}

function dateAfter(start: string, days: number): string {
  const ms = Date.parse(`${start}T00:00:00Z`) + days * 86_400_000
  return new Date(ms).toISOString().slice(0, 10)
}

/** 等那一天挂上、分批挂完再滚，避免拿还没挂上的元素算成 0。 */
async function scrollToDay(
  page: Page,
  date: string,
  dispatchScroll = false,
): Promise<void> {
  const scroll = page.locator('.hd-agenda__scroll')
  await expect(day(page, date)).toHaveCount(1)
  await expect(scroll).not.toHaveAttribute('data-chunking', '')
  await scroll.evaluate(
    (element, { date: targetDate, dispatch }) => {
      const target = element.querySelector<HTMLElement>(
        `[data-day="${targetDate}"]`,
      )
      if (!target) throw new Error(`列表里还没有 ${targetDate}`)
      element.scrollTop = target.offsetTop - 20
      if (dispatch) element.dispatchEvent(new Event('scroll'))
    },
    { date, dispatch: dispatchScroll },
  )
}

function dailyEvents(count: number): FakeCalendarEvent[] {
  return Array.from({ length: count }, (_, index) => ({
    id: `day-${index}`,
    kind: 'event' as const,
    title: `第${index + 1}天`,
    date: dateAfter('2026-12-24', index),
    startTime: '09:00',
    endTime: '10:00',
  }))
}

function eventDto(event: FakeCalendarEvent): Record<string, unknown> {
  const stamp = '2026-12-01T00:00:00.000Z'
  return {
    note: '',
    categoryId: null,
    allDay: false,
    startTime: null,
    endTime: null,
    tz: 'Asia/Shanghai',
    remindMinutes: null,
    completedAt: null,
    repeat: { type: 'none' },
    rule: { type: 'none' },
    saveId: `save-${event.id}`,
    createdAt: stamp,
    updatedAt: stamp,
    ...event,
  }
}

async function openAdd(page: Page): Promise<Locator> {
  await topAddButton(page).click()
  const sheet = dialog(page, '添加日程')
  await waitSheetIn(sheet)
  return sheet
}

async function saveSheet(sheet: Locator): Promise<void> {
  await sheet.getByRole('button', { name: '保存', exact: true }).click()
  await expect(sheet).toHaveCount(0, { timeout: 10000 })
}

async function openEdit(page: Page, scope: Locator, title: string): Promise<Locator> {
  await row(scope, title)
    .getByRole('button', { name: `${title}，点开修改` })
    .click()
  const sheet = dialog(page, '改日程')
  await waitSheetIn(sheet)
  return sheet
}

async function swipeDelete(
  page: Page,
  scope: Locator,
  title: string,
): Promise<void> {
  const swipe = scope.locator('.hd-swipe').filter({ hasText: title }).first()
  await swipe.scrollIntoViewIfNeeded()
  const content = swipe.locator('.hd-swipe__content')
  const box = await content.boundingBox()
  if (!box) throw new Error('找不到列表里的左滑行')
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

async function mockAccount(
  page: Page,
  events: readonly FakeCalendarEvent[],
): Promise<void> {
  const fake = createFakePrefs()
  await mockPrefsApi(page, fake)
  await mockCalendarApi(page, { events })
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
}

test('1. 分段切换进出、页头月份跟着滚、点今天回最上面、加长天数位置不跳', async ({
  page,
}, testInfo) => {
  await prepareAgendaUser(page, testInfo, 0)
  await createEvent(page, {
    title: '每天',
    date: '2026-12-24',
    startTime: '09:00',
    endTime: '10:00',
    repeat: { type: 'daily' },
  })
  await gotoList(page)
  await expect(day(page, '2026-12-24')).toContainText('今天')
  await expect(day(page, '2026-12-25')).toContainText('明天')
  await expect(page.getByRole('heading', { name: '12月', level: 1 })).toBeVisible()
  await expect(page.locator('.hd-topbar__titles .hd-text-sub')).toHaveText('2026年')

  const scroll = page.locator('.hd-agenda__scroll')
  // 滚到 2027 年 1 月：页头跟着变，小字只是文字
  await scrollToDay(page, '2027-01-10')
  await expect(
    page.getByRole('heading', { name: '1月', level: 1 }),
  ).toBeVisible()
  await expect(page.locator('.hd-topbar__titles .hd-text-sub')).toHaveText('2027年')
  await expect(page.getByRole('button', { name: /2027年/ })).toHaveCount(0)

  // 滚动时只换页头，列表里每一天的内容不重画（没有 DOM 改动）
  await page.evaluate(() => {
    const box = document.querySelector('.hd-agenda__scroll')!
    const records: string[] = []
    const observer = new MutationObserver((list) => {
      for (const change of list) {
        const target =
          change.target instanceof Element
            ? change.target.closest('[data-day]')
            : null
        if (target) records.push(target.getAttribute('data-day') ?? '')
      }
    })
    observer.observe(box, { subtree: true, childList: true, attributes: true })
    ;(window as unknown as { __scrollDayMutations: string[] }).__scrollDayMutations =
      records
    ;(window as unknown as { __scrollObserver: MutationObserver }).__scrollObserver =
      observer
  })
  for (let step = 0; step < 3; step += 1) {
    await scroll.evaluate((element) => {
      element.scrollBy(0, 180)
    })
    await page.waitForTimeout(30)
  }
  await page.evaluate(() => {
    ;(window as unknown as { __scrollObserver: MutationObserver }).__scrollObserver.disconnect()
  })
  expect(
    await page.evaluate(
      () => (window as unknown as { __scrollDayMutations: string[] }).__scrollDayMutations,
    ),
  ).toEqual([])

  // 点「今天」滑回最上面，页头变回 12 月
  await page.getByRole('button', { name: '今天', exact: true }).click()
  await expect
    .poll(() => scroll.evaluate((element) => element.scrollTop))
    .toBe(0)
  await expect(
    page.getByRole('heading', { name: '12月', level: 1 }),
  ).toBeVisible()

  // 加长天数：滚到快到底时再加 60 天（60 → 120），位置不跳
  await scroll.evaluate((element) => {
    element.scrollTop = element.scrollHeight - element.clientHeight - 120
  })
  await expect(day(page, '2027-04-23')).toHaveCount(1, { timeout: 15000 })
  // 再加一次：滚到底触发 120 → 180 天，先记下位置
  const before = await scroll.evaluate((element) => {
    element.scrollTop = element.scrollHeight - element.clientHeight - 100
    const first = [...element.querySelectorAll<HTMLElement>('[data-day]')].find(
      (node) => node.getBoundingClientRect().bottom > element.getBoundingClientRect().top + 24,
    )
    return {
      scrollTop: Math.round(element.scrollTop),
      firstTop: Math.round(
        (first?.getBoundingClientRect().top ?? 0) - element.getBoundingClientRect().top,
      ),
      day: first?.dataset.day ?? '',
    }
  })
  await expect(day(page, '2027-06-22')).toHaveCount(1, { timeout: 15000 })
  const after = await scroll.evaluate((element) => {
    const first = [...element.querySelectorAll<HTMLElement>('[data-day]')].find(
      (node) => node.getBoundingClientRect().bottom > element.getBoundingClientRect().top + 24,
    )
    return {
      scrollTop: Math.round(element.scrollTop),
      firstTop: Math.round(
        (first?.getBoundingClientRect().top ?? 0) - element.getBoundingClientRect().top,
      ),
    }
  })
  expect(after.scrollTop).toBe(before.scrollTop)
  expect(Math.abs(after.firstTop - before.firstTop)).toBeLessThanOrEqual(1)
  expect(before.day).not.toBe('')

  // 换到月再回来，列表重新从今天开始、页头是 12 月
  await switchView(page, '月')
  await expect(page.getByRole('heading', { name: '12月', level: 1 })).toBeVisible()
  await switchView(page, '列表')
  await expect(page.getByRole('heading', { name: '12月', level: 1 })).toBeVisible()
  await expect
    .poll(() => scroll.evaluate((element) => element.scrollTop))
    .toBe(0)
})

test('2. 换到列表设列表范围，换回月历设回月历范围，不互相盖', async ({
  page,
}, testInfo) => {
  await prepareAgendaUser(page, testInfo, 1)
  await createEvent(page, {
    title: '每天',
    date: '2026-12-24',
    startTime: '09:00',
    endTime: '10:00',
    repeat: { type: 'daily' },
  })
  const requests: string[] = []
  page.on('request', (request) => {
    const url = new URL(request.url())
    if (url.pathname === '/api/events' && request.method() === 'GET') {
      requests.push(`${url.searchParams.get('from')}..${url.searchParams.get('to')}`)
    }
  })
  await gotoCalendar(page)
  await expect
    .poll(() => [...requests])
    .toContain('2026-11-01..2027-01-31')
  await expect(day(page, '2026-12-24')).toHaveCount(0)
  await expect(page.locator('.hd-page[data-at="now"]')).toBeVisible()
  requests.length = 0
  await switchView(page, '列表')
  await expect(day(page, '2026-12-24')).toBeVisible()
  await expect
    .poll(() => [...requests].sort())
    .toEqual([
      '2026-11-01..2027-01-31',
      '2027-02-01..2027-02-28',
    ])
  requests.length = 0
  await switchView(page, '月')
  await expect(page.locator('.hd-page[data-at="now"]')).toBeVisible()
  await expect
    .poll(() => [...requests].sort())
    .toEqual(['2026-11-01..2027-01-31'])
  await page.waitForTimeout(300)
  expect(requests).toEqual(['2026-11-01..2027-01-31'])
  requests.length = 0
  await switchView(page, '列表')
  await expect(day(page, '2026-12-24')).toBeVisible()
  await expect
    .poll(() => [...requests].sort())
    .toEqual([
      '2026-11-01..2027-01-31',
      '2027-02-01..2027-02-28',
    ])
})

test('3. 勾、取消、没存上弹回；昨天跨半夜那条勾的是昨天那一次，到点消失', async ({
  page,
}, testInfo) => {
  await prepareAgendaUser(page, testInfo, 2, new Date('2026-12-25T00:29:30+08:00'))
  const tailId = await createEvent(page, {
    title: '跨年',
    date: '2026-12-24',
    startTime: '22:00',
    endTime: '00:30',
  })
  await createEvent(page, { title: '今天事', date: '2026-12-25' })
  await gotoList(page)
  const today = day(page, '2026-12-25')
  await expect(today).toContainText('今天')
  const tailRow = row(today, '跨年')
  await expect(tailRow).toContainText('昨天')
  await expect(tailRow).toContainText('到今天 00:30')
  const firstRow = today.locator('.hd-row').first()
  await expect(firstRow).toContainText('跨年')

  const requestPromise = page.waitForRequest(
    (request) =>
      request.url().includes('/completion') &&
      request.method() === 'PUT' &&
      request.url().includes(tailId),
  )
  const tailResponse = page.waitForResponse(
    (response) =>
      response.url().includes('/completion') &&
      response.request().method() === 'PUT',
  )
  await checkbox(today, '跨年').click()
  const request = await requestPromise
  await tailResponse
  expect(request.postDataJSON()).toMatchObject({
    occurrenceDate: '2026-12-24',
    completed: true,
  })
  await expect(row(today, '跨年')).toHaveAttribute('data-done', '')

  // 00:30 那一刻不用刷新，昨天那条就从今天消失
  await page.clock.fastForward(60_000)
  await expect(today.locator('.hd-row').filter({ hasText: '跨年' })).toHaveCount(0)
  await expect(today).toBeVisible()

  // 今天的事：勾了再取消（等每次请求真的回来，再做下一步）
  const toggle = async (title: string): Promise<void> => {
    const saved = page.waitForResponse(
      (response) =>
        response.url().includes('/completion') &&
        response.request().method() === 'PUT',
    )
    await checkbox(today, title).click()
    await saved
  }
  await toggle('今天事')
  await expect(row(today, '今天事')).toHaveAttribute('data-done', '')
  await toggle('今天事')
  await expect(row(today, '今天事')).not.toHaveAttribute('data-done', '')

  // 没存上弹回
  await page.route('**/api/events/*/completion', (route) =>
    route.fulfill({
      status: 500,
      contentType: 'application/json',
      body: '{"error":{"code":"INTERNAL","message":"坏了"}}',
    }),
  )
  await checkbox(today, '今天事').click()
  await expect(undoToast(page)).toContainText('没存上，已经改回来了')
  await expect(row(today, '今天事')).not.toHaveAttribute('data-done', '')
  await page.unroute('**/api/events/*/completion')
})

test('4. 以前没做完的：顺序、30 天上限、展开收起、勾掉留着、换视图再回来收走', async ({
  page,
}, testInfo) => {
  await prepareAgendaUser(page, testInfo, 3)
  await createEvent(page, { title: '太早', date: '2026-11-23', kind: 'deadline', startTime: '18:00' })
  await createEvent(page, { title: '甲', date: '2026-12-23', kind: 'deadline', startTime: '18:00' })
  await createEvent(page, { title: '乙', date: '2026-12-22', kind: 'deadline', startTime: '18:00' })
  await createEvent(page, { title: '丙', date: '2026-12-21', kind: 'deadline', startTime: '18:00' })
  await createEvent(page, { title: '丁', date: '2026-12-20', kind: 'deadline', startTime: '18:00' })
  await createEvent(page, { title: '戊', date: '2026-12-19', kind: 'deadline', startTime: '18:00' })
  const doneId = await createEvent(page, { title: '别删的已做', date: '2026-12-18', kind: 'deadline', startTime: '18:00' })
  await completeOccurrence(page, doneId, '2026-12-18')
  await gotoList(page)

  const late = lateSection(page)
  await expect(late).toBeVisible()
  await expect(late).toContainText('以前没做完的')
  const titles = late.locator('.hd-row__title')
  await expect(titles).toHaveText(['甲', '乙'])
  await expect(late).not.toContainText('太早')
  await expect(late).not.toContainText('别删的已做')
  const expand = late.getByRole('button', { name: '还有 3 个', exact: true })
  await expect(expand).toBeVisible()
  await expand.click()
  await expect(late.locator('.hd-row__title')).toHaveText(['甲', '乙', '丙', '丁', '戊'])
  await late.getByRole('button', { name: '收起', exact: true }).click()
  await expect(late.locator('.hd-row__title')).toHaveText(['甲', '乙'])

  // 勾掉乙：留在原处划掉，可以取消
  await checkbox(late, '乙').click()
  await expect(row(late, '乙')).toHaveAttribute('data-done', '')
  await expect(late.locator('.hd-row__title')).toHaveText(['甲', '乙'])
  await checkbox(late, '乙').click()
  await expect(row(late, '乙')).not.toHaveAttribute('data-done', '')
  await expect(late.locator('.hd-row__title')).toHaveText(['甲', '乙'])

  // 再勾掉，然后换到月历再回来：收走了
  await checkbox(late, '乙').click()
  await expect(row(late, '乙')).toHaveAttribute('data-done', '')
  await switchView(page, '月')
  await expect(page.locator('.hd-page[data-at="now"]')).toBeVisible()
  await switchView(page, '列表')
  await expect(lateSection(page)).toBeVisible()
  await expect(lateSection(page).locator('.hd-row__title')).toHaveText(['甲', '丙'])
  await expect(lateSection(page)).not.toContainText('乙')
})

test('5.1 存好以后滑到那一天：日期没变不滑、改日期滑过去、90 天后加长再滑', async ({
  page,
}, testInfo) => {
  await prepareAgendaUser(page, testInfo, 12)
  await createEvent(page, {
    title: '每天',
    date: '2026-12-24',
    startTime: '09:00',
    endTime: '10:00',
    repeat: { type: 'daily' },
  })
  await createEvent(page, { title: '远处', date: '2027-01-15' })
  await gotoList(page)
  const scroll = page.locator('.hd-agenda__scroll')

  // 日期没变（只改标题）不滑：先滚到 1 月 15 日去改那条
  await scrollToDay(page, '2027-01-15')
  const jan15 = day(page, '2027-01-15')
  await expect(jan15).toBeVisible()
  const beforeSame = await scroll.evaluate((element) => Math.round(element.scrollTop))
  const sameSheet = await openEdit(page, jan15, '远处')
  await fillEventTitle(sameSheet, '远处改')
  await saveSheet(sameSheet)
  await expect(day(page, '2027-01-15')).toContainText('远处改')
  await page.waitForTimeout(150)
  expect(
    Math.abs(
      (await scroll.evaluate((element) => Math.round(element.scrollTop))) -
        beforeSame,
    ),
  ).toBeLessThanOrEqual(2)

  // 改日期到可见的别的日子：滑到那一天
  const moveSheet = await openEdit(page, day(page, '2027-01-15'), '远处改')
  await setDateField(page, moveSheet, '日期', '2027-01-20')
  await saveSheet(moveSheet)
  await expect(day(page, '2027-01-20')).toContainText('远处改')
  await expect
    .poll(async () => {
      const target = day(page, '2027-01-20')
      const box = await page.locator('.hd-agenda__scroll').boundingBox()
      const t = await target.boundingBox()
      return box && t ? t.y - box.y : 999
    })
    .toBeLessThan(80)

  // 存到 90 天以后：先加长再滑到那一天
  const sheet90 = await openAdd(page)
  await fillEventTitle(sheet90, '九十天后')
  await setDateField(page, sheet90, '日期', '2027-03-24')
  await saveSheet(sheet90)
  const farDay = day(page, '2027-03-24')
  await expect(farDay).toBeVisible({ timeout: 15000 })
  await expect(farDay).toContainText('九十天后')
  await expect
    .poll(async () => {
      const box = await page.locator('.hd-agenda__scroll').boundingBox()
      const t = await farDay.boundingBox()
      return box && t ? t.y - box.y : 999
    })
    .toBeLessThan(120)
})

test('5.2 加到以前提示去看看，改日期挪到以前写挪到', async ({
  page,
}, testInfo) => {
  await prepareAgendaUser(page, testInfo, 13)
  await createEvent(page, { title: '今天', date: '2026-12-24' })
  await createEvent(page, { title: '要挪', date: '2026-12-26' })
  await gotoList(page)

  // 加到以前的日子：底部提示「加到 … 了 · 去看看」，点了去月历选中那天
  const pastAdd = await openAdd(page)
  await fillEventTitle(pastAdd, '过去的事')
  await setDateField(page, pastAdd, '日期', '2026-12-20')
  await saveSheet(pastAdd)
  const toast = undoToast(page)
  await expect(toast).toContainText('加到 12月20日 周日 了')
  await expect(toast.getByRole('button', { name: '去看看' })).toBeVisible()
  await toast.getByRole('button', { name: '去看看' }).click()
  await expect(page.getByRole('heading', { name: '12月', level: 1 })).toBeVisible()
  await expect(
    page.locator('.hd-page[data-at="now"] .hd-cell[data-date="2026-12-20"]'),
  ).toHaveAttribute('data-selected', '')

  // 回到列表，改日期挪到以前：写「挪到 …」
  await switchView(page, '列表')
  const movePast = await openEdit(page, day(page, '2026-12-26'), '要挪')
  await setDateField(page, movePast, '日期', '2026-12-19')
  await saveSheet(movePast)
  await expect(undoToast(page)).toContainText('挪到 12月19日 周六 了')
})

test('5.3 存到一年以后提示去看看，点了去月历选中那天', async ({
  page,
}, testInfo) => {
  await prepareAgendaUser(page, testInfo, 14)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await createEvent(page, { title: '今天', date: '2026-12-24' })
  await gotoList(page)

  const future = await openAdd(page)
  await fillEventTitle(future, '一年以后')
  await setDateField(page, future, '日期', '2027-12-25')
  await saveSheet(future)
  await expect(undoToast(page)).toContainText('加到 2027年12月25日 周六 了')
  await undoToast(page).getByRole('button', { name: '去看看' }).click()
  await expect(page.getByRole('heading', { name: '12月', level: 1 })).toBeVisible()
  await expect(page.locator('.hd-topbar__titles .hd-text-sub')).toContainText('2027年')
  await expect(
    page.locator('.hd-page[data-at="now"] .hd-cell[data-date="2027-12-25"]'),
  ).toHaveAttribute('data-selected', '')
})

test('6. 删除、撤销；重复的先问范围；提示同时只有一条，换掉后不会偷偷撤销', async ({
  page,
}, testInfo) => {
  await prepareAgendaUser(page, testInfo, 5)
  await createEvent(page, { title: '删我', date: '2026-12-25' })
  await createEvent(page, {
    title: '重复',
    date: '2026-12-24',
    startTime: '18:30',
    endTime: '19:30',
    repeat: { type: 'weekly' },
  })
  await gotoList(page)

  // 普通删除再撤销
  await swipeDelete(page, day(page, '2026-12-25'), '删我')
  await expect(undoToast(page)).toContainText('已删除')
  await expect(day(page, '2026-12-25').locator('.hd-row').filter({ hasText: '删我' })).toHaveCount(0)
  await undoToast(page).getByRole('button', { name: '撤销' }).click()
  await expect(day(page, '2026-12-25')).toContainText('删我')

  // 重复的先问范围：默认只这一次
  await swipeDelete(page, day(page, '2026-12-24'), '重复')
  const scope = dialog(page, '删哪几次？')
  await waitSheetIn(scope)
  await expect(scope.getByRole('radio', { name: '只这一次' })).toHaveAttribute(
    'aria-checked',
    'true',
  )
  await expect(scope.getByRole('status')).toHaveText(
    '只删掉 12月24日 这一次，其他的不动',
  )
  await scope.getByRole('button', { name: '删除', exact: true }).click()
  await expect(undoToast(page)).toContainText('已删除')
  await expect(day(page, '2026-12-31')).toBeVisible()
  await expect(day(page, '2026-12-31').locator('.hd-row').filter({ hasText: '重复' })).toHaveCount(1)
  await undoToast(page).getByRole('button', { name: '撤销' }).click()
  await expect(day(page, '2026-12-24').locator('.hd-row').filter({ hasText: '重复' })).toHaveCount(1)

  // 删除提示被「去看看」换掉后，不会又偷偷撤销
  await swipeDelete(page, day(page, '2026-12-25'), '删我')
  await expect(undoToast(page)).toContainText('已删除')
  const past = await openAdd(page)
  await fillEventTitle(past, '换掉的提示')
  await setDateField(page, past, '日期', '2026-12-19')
  await saveSheet(past)
  await expect(page.locator('.hd-toast')).toHaveCount(1)
  await expect(undoToast(page)).toContainText('加到 12月19日 周六 了')
  await page.clock.fastForward(6000)
  await expect(page.locator('.hd-toast')).toHaveCount(0)
  const events = (await listAllEvents(page)).events.map((event) => event.title)
  expect(events).not.toContain('删我')
  expect(events).toContain('换掉的提示')
})

test('7. 没取到、正在取、一条都没有，各自写什么', async ({ page }, testInfo) => {
  await prepareAgendaUser(page, testInfo, 6)
  let fail = true
  await page.route(/\/api\/events\?/, async (route) => {
    if (fail) {
      await route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: '{"error":{"code":"INTERNAL","message":"坏了"}}',
      })
      return
    }
    await route.continue()
  })
  await gotoList(page)
  await expect(page.getByText('安排没加载出来')).toBeVisible({ timeout: 15000 })
  await expect(page.getByRole('button', { name: '重试', exact: true })).toBeVisible()
  await expect(page.getByText('接下来没有安排')).toHaveCount(0)
  await expect(page.getByText('今天没有安排')).toHaveCount(0)
  fail = false
  await page.getByRole('button', { name: '重试', exact: true }).click()
  await expect(page.getByText('接下来没有安排')).toBeVisible({ timeout: 10000 })
  await expect(page.getByText('好好休息吧')).toBeVisible()
  await expect(
    page.locator('.hd-empty').getByRole('button', { name: '添加日程', exact: true }),
  ).toBeVisible()
  await expect(page.getByText('今天没有安排')).toHaveCount(0)
  await page.unroute(/\/api\/events\?/)
})

test('8. 正在取时用骨架屏，不写「接下来没有安排」「今天没有安排」', async ({
  page,
}, testInfo) => {
  await prepareAgendaUser(page, testInfo, 7)
  await createEvent(page, { title: '加载后出现', date: '2026-12-24' })
  let release = (): void => undefined
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  const started = new Set<string>()
  let finished = 0
  await page.route(/\/api\/events\?/, async (route) => {
    const key = route.request().url()
    started.add(key)
    await gate
    try {
      await route.continue()
    } finally {
      finished += 1
    }
  })
  await gotoList(page)
  await expect(page.locator('.hd-skeleton').first()).toBeVisible({ timeout: 5000 })
  await expect(page.getByText('接下来没有安排')).toHaveCount(0)
  await expect(page.getByText('今天没有安排')).toHaveCount(0)
  release()
  await expect(day(page, '2026-12-24')).toContainText('加载后出现', {
    timeout: 10000,
  })
  await expect.poll(() => finished).toBeGreaterThanOrEqual(started.size)
  await page.waitForTimeout(200)
  await page.unrouteAll({ behavior: 'ignoreErrors' })
})

test('9. 断网：和月历一样只能看', async ({ page }, testInfo) => {
  await prepareAgendaUser(page, testInfo, 8)
  await createEvent(page, { title: '断网时看', date: '2026-12-24' })
  await gotoList(page)
  await page.waitForLoadState('networkidle')
  const today = day(page, '2026-12-24')
  await expect(today).toContainText('断网时看')
  await page.context().setOffline(true)
  await expect(page.locator('.hd-offline')).toBeVisible()
  await expect(
    page.locator('.hd-topbar__tools button[aria-label="添加日程"]'),
  ).toBeDisabled()
  const check = checkbox(today, '断网时看')
  await expect(check).toBeDisabled()
  await expect(today.locator('.hd-swipe')).toHaveCount(0)
  await row(today, '断网时看').click()
  await expect(dialog(page, '改日程')).toHaveCount(0)
  await page.context().setOffline(false)
  await expect(check).toBeEnabled()
  await expect(today.locator('.hd-swipe')).toHaveCount(1)
})

test('10. 过了北京时间半夜，今天、明天、以前没做完的跟着变，不用刷新', async ({
  page,
}, testInfo) => {
  await prepareAgendaUser(page, testInfo, 9, new Date('2026-12-24T23:59:30+08:00'))
  await createEvent(page, {
    title: '每天',
    date: '2026-12-24',
    startTime: '09:00',
    endTime: '10:00',
    repeat: { type: 'daily' },
  })
  await createEvent(page, { title: '快到期的截止', date: '2026-12-24', kind: 'deadline', startTime: '10:00' })
  await gotoList(page)
  await expect(day(page, '2026-12-24')).toHaveAttribute('aria-label', /^今天/)
  await expect(day(page, '2026-12-25')).toHaveAttribute('aria-label', /^明天/)
  await expect(lateSection(page)).toHaveCount(0)
  expect(await day(page, '2026-12-24').locator('.hd-tag').allTextContents()).toContain('过期了')

  await page.clock.fastForward(60_000)
  await expect(day(page, '2026-12-25')).toHaveAttribute('aria-label', /^今天/, {
    timeout: 5000,
  })
  await expect(day(page, '2026-12-24')).toHaveCount(0)
  const late = lateSection(page)
  await expect(late).toBeVisible()
  await expect(late).toContainText('快到期的截止')
  await expect(late).toContainText('过期了')
})

test('11. 点开一天时换到列表收好；按返回键回到上一页，不多不少一条记录', async ({
  page,
}, testInfo) => {
  await prepareAgendaUser(page, testInfo, 10)
  await createEvent(page, { title: '列表里', date: '2026-12-24' })
  await page.goto('/')
  await expect(page.getByRole('heading', { name: '今天', level: 1 })).toBeVisible({
    timeout: 15000,
  })
  await page
    .getByRole('navigation', { name: '主导航' })
    .getByRole('link', { name: '日历', exact: true })
    .click()
  await expect(page).toHaveURL(/\/calendar$/)
  await expect(viewGroup(page)).toBeVisible()
  const cell = page.locator(
    '.hd-page[data-at="now"] .hd-cell[data-date="2026-12-24"]',
  )
  await cell.click()
  await expect(cell).toHaveAttribute('aria-expanded', 'true')
  await switchView(page, '列表')
  await expect(page.locator('.hd-cal.hd-agenda')).toBeVisible()
  await switchView(page, '月')
  await expect(cell).toHaveAttribute('aria-expanded', 'false')
  await expect(page.locator('.hd-page[data-at="now"] .hd-days')).not.toHaveAttribute(
    'data-shown',
    '',
  )
  await switchView(page, '列表')
  await expect(page.locator('.hd-cal.hd-agenda')).toBeVisible()
  await expect
    .poll(() =>
      page.evaluate(() => {
        const state = window.history.state as Record<string, unknown> | null
        return state ? '__hdBackGuard' in state : false
      }),
    )
    .toBe(false)
  await page.goBack()
  await expect(page).toHaveURL('/')
  await expect(
    page.getByRole('heading', { name: '今天', level: 1 }),
  ).toBeVisible({ timeout: 10000 })
})

test('12. 320 宽、125% 字号、浅色和夜间：没有横向滚动，长标题会换行', async ({
  page,
}, testInfo) => {
  await prepareAgendaUser(page, testInfo, 11)
  await createEvent(page, {
    title: '这是一个特别特别长的安排标题用来看看在小屏幕上会不会好好换行而不是撑出屏幕外面去',
    date: '2026-12-24',
  })
  await page.setViewportSize({ width: 320, height: 640 })
  await page.goto('/calendar')
  await expect(viewGroup(page)).toBeVisible({ timeout: 15000 })
  for (const base of ['light', 'dark'] as const) {
    if (base === 'dark') {
      await setThemeBase(page, 'dark')
      await page.setViewportSize({ width: 320, height: 640 })
    } else {
      await setThemeBase(page, 'light')
      await page.setViewportSize({ width: 320, height: 640 })
    }
    await page.evaluate(() => {
      document.documentElement.style.fontSize = '125%'
    })
    await expect(page.locator('html')).toHaveAttribute('data-paper', base)
    await switchView(page, '列表')
    const today = day(page, '2026-12-24')
    await expect(today).toContainText('特别特别长')
    const metrics = await page.evaluate(() => {
      const box = document.querySelector<HTMLElement>('.hd-agenda__scroll')!
      const titleText = document.querySelector<HTMLElement>(
        '.hd-agenda__day[data-day="2026-12-24"] .hd-row__title',
      )!
      const lineHeight = parseFloat(getComputedStyle(titleText).lineHeight)
      return {
        docOverflow:
          document.documentElement.scrollWidth - window.innerWidth,
        boxOverflow: box.scrollWidth - box.clientWidth,
        titleHeight: titleText.getBoundingClientRect().height,
        lineHeight,
      }
    })
    expect(metrics.docOverflow).toBeLessThanOrEqual(1)
    expect(metrics.boxOverflow).toBeLessThanOrEqual(1)
    expect(metrics.titleHeight).toBeGreaterThan(metrics.lineHeight * 1.5)
  }
})

test('13. 列满 365 天、每天 3 条时，加长那一次的最长任务', async ({
  page,
  browserName,
}) => {
  const events: FakeCalendarEvent[] = []
  const start = Date.UTC(2026, 11, 24)
  for (let offset = 0; offset <= 365; offset += 1) {
    const date = new Date(start + offset * 86_400_000)
      .toISOString()
      .slice(0, 10)
    for (let index = 0; index < 3; index += 1) {
      events.push({
        id: `p-${offset}-${index}`,
        kind: 'event',
        title: `安排 ${offset}-${index}`,
        date,
        startTime: `${String(9 + index).padStart(2, '0')}:00`,
        endTime: `${String(10 + index).padStart(2, '0')}:00`,
      })
    }
  }
  await installClock(page)
  await mockAccount(page, events)
  await page.goto('/calendar')
  await expect(viewGroup(page)).toBeVisible({ timeout: 15000 })
  await switchView(page, '列表')
  await expect(day(page, '2026-12-24').locator('.hd-row')).toHaveCount(3, {
    timeout: 15000,
  })
  await page.evaluate(() => {
    const tasks: number[] = []
    ;(window as unknown as { __longTasks: number[] }).__longTasks = tasks
    const observer = new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) tasks.push(entry.duration)
    })
    observer.observe({ entryTypes: ['longtask'] })
    ;(window as unknown as { __longTaskObserver: PerformanceObserver }).__longTaskObserver =
      observer
  })

  const scroll = page.locator('.hd-agenda__scroll')
  // 一路加长到 365 天，量最后一次加长（305 → 365）期间最长的任务
  // 每次加长结束后的最后一天（60、120、180、240、300、360、365 天）
  const checkpoints = [
    '2027-02-22',
    '2027-04-23',
    '2027-06-22',
    '2027-08-21',
    '2027-10-20',
    '2027-12-19',
    '2027-12-24',
  ]
  let longest = 0
  let count = 0
  for (const [index, checkpoint] of checkpoints.entries()) {
    if (index > 0) {
      await page.evaluate(() => {
        ;(window as unknown as { __longTasks: number[] }).__longTasks.length = 0
      })
      await scroll.evaluate((element) => {
        element.scrollTop = element.scrollHeight - element.clientHeight - 100
      })
    }
    await expect(day(page, checkpoint)).toHaveCount(1, { timeout: 15000 })
    await page.waitForTimeout(80)
    const stats = await page.evaluate(() => {
      const tasks = (window as unknown as { __longTasks: number[] }).__longTasks
      return {
        max: tasks.length > 0 ? Math.max(...tasks) : 0,
        count: tasks.length,
      }
    })
    if (index >= checkpoints.length - 3) {
      longest = Math.max(longest, stats.max)
      count += stats.count
    }
  }
  // 在 CI 的 Chromium 里量出来写进报告；这里只守住不卡死的底线
  expect(longest).toBeLessThan(1000)
  console.log(`[agenda-longtask] ${browserName} longest=${longest}ms count=${count}`)
  if (browserName === 'chromium') {
    test.info().annotations.push({
      type: 'longtask',
      description: `chromium 最长任务 ${longest}ms，长任务 ${count} 个`,
    })
  }
})

test('14.1 列表两段：前一段好、后一段慢，取完前用骨架屏不写没有安排', async ({
  page,
}) => {
  await installClock(page)
  await mockAccount(page, [
    { id: 'feb', kind: 'event', title: '二月安排', date: '2027-02-10' },
  ])
  let release = (): void => undefined
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  let requested = false
  await page.route('**/api/events**', async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    if (
      request.method() === 'GET' &&
      url.pathname === '/api/events' &&
      url.searchParams.get('from') === '2027-02-01'
    ) {
      requested = true
      await gate
    }
    await route.fallback()
  })
  await page.goto('/calendar')
  await expect(viewGroup(page)).toBeVisible({ timeout: 15000 })
  await switchView(page, '列表')
  await expect.poll(() => requested).toBe(true)
  await expect(page.locator('.hd-skeleton').first()).toBeVisible()
  await expect(page.getByText('接下来没有安排')).toHaveCount(0)
  await expect(page.getByText('今天没有安排')).toHaveCount(0)
  release()
  await expect(day(page, '2027-02-10')).toContainText('二月安排', {
    timeout: 10000,
  })
  await page.unrouteAll({ behavior: 'ignoreErrors' })
})

test('14.2 前一段好、后一段 500：写没加载出来可重试，不写没有安排', async ({
  page,
}) => {
  await installClock(page)
  await mockAccount(page, [
    { id: 'feb', kind: 'event', title: '二月安排', date: '2027-02-10' },
  ])
  let fail = true
  await page.route('**/api/events**', async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    if (
      request.method() === 'GET' &&
      url.pathname === '/api/events' &&
      url.searchParams.get('from') === '2027-02-01' &&
      url.searchParams.get('to') === '2027-02-28' &&
      fail
    ) {
      await route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: '{"error":{"code":"INTERNAL","message":"坏了"}}',
      })
      return
    }
    await route.fallback()
  })
  await page.goto('/calendar')
  await expect(viewGroup(page)).toBeVisible({ timeout: 15000 })
  await switchView(page, '列表')
  await expect(page.getByText('安排没加载出来')).toBeVisible({
    timeout: 15000,
  })
  await expect(
    page.getByRole('button', { name: '重试', exact: true }),
  ).toBeVisible()
  await expect(page.getByText('接下来没有安排')).toHaveCount(0)
  await expect(page.getByText('今天没有安排')).toHaveCount(0)

  fail = false
  await page.getByRole('button', { name: '重试', exact: true }).click()
  await expect(day(page, '2027-02-10')).toContainText('二月安排', {
    timeout: 10000,
  })
  await page.unrouteAll({ behavior: 'ignoreErrors' })
})

test('14.3 前一段 500、后一段好：也写没加载出来，不写没有安排', async ({
  page,
}) => {
  await installClock(page)
  await mockAccount(page, [
    { id: 'feb', kind: 'event', title: '二月安排', date: '2027-02-10' },
  ])
  let fail = false
  await page.route('**/api/events**', async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    if (
      request.method() === 'GET' &&
      url.pathname === '/api/events' &&
      url.searchParams.get('from') === '2026-11-01' &&
      url.searchParams.get('to') === '2027-01-31' &&
      fail
    ) {
      await route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: '{"error":{"code":"INTERNAL","message":"坏了"}}',
      })
      return
    }
    await route.fallback()
  })
  await page.goto('/calendar')
  await expect(viewGroup(page)).toBeVisible({ timeout: 15000 })
  await page.waitForLoadState('networkidle')
  fail = true
  await switchView(page, '列表')
  await expect(page.getByText('安排没加载出来')).toBeVisible({
    timeout: 15000,
  })
  await expect(
    page.getByRole('button', { name: '重试', exact: true }),
  ).toBeVisible()
  await expect(page.getByText('接下来没有安排')).toHaveCount(0)
  await expect(page.getByText('今天没有安排')).toHaveCount(0)
  await expect(day(page, '2027-02-10')).toContainText('二月安排')
  await page.unrouteAll({ behavior: 'ignoreErrors' })
})

function gate(): { promise: Promise<void>; release: () => void } {
  let release: () => void = () => undefined
  const promise = new Promise<void>((resolve) => {
    release = resolve
  })
  return { promise, release }
}

const LIST_RANGES = [
  '2026-11-01..2027-01-31',
  '2027-02-01..2027-02-28',
]

function watchListRequests(page: Page): string[] {
  const requests: string[] = []
  page.on('request', (request) => {
    const url = new URL(request.url())
    if (request.method() === 'GET' && url.pathname === '/api/events') {
      requests.push(
        `${url.searchParams.get('from')}..${url.searchParams.get('to')}`,
      )
    }
  })
  return requests
}

function expectOnlyListRanges(requests: readonly string[]): void {
  for (const item of requests) expect(LIST_RANGES).toContain(item)
}

test('14.4 后一段慢时 online 刷新成功：不提前写没有安排，也不提前要 365 天', async ({
  page,
}) => {
  await installClock(page)
  await mockAccount(page, [
    { id: 'feb', kind: 'event', title: '二月安排', date: '2027-02-10' },
  ])
  const requests = watchListRequests(page)
  const first = gate()
  const refreshed = gate()
  let secondCalls = 0
  await page.route('**/api/events**', async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    if (
      request.method() === 'GET' &&
      url.pathname === '/api/events' &&
      url.searchParams.get('from') === '2027-02-01'
    ) {
      secondCalls += 1
      if (secondCalls === 1) await first.promise
      if (secondCalls === 2) await refreshed.promise
    }
    await route.fallback()
  })
  await gotoList(page)
  await expect.poll(() => secondCalls).toBe(1)
  await expect(page.locator('.hd-skeleton').first()).toBeVisible()
  await expect(page.getByText('接下来没有安排')).toHaveCount(0)
  await expect(page.getByText('今天没有安排')).toHaveCount(0)

  await page.evaluate(() => {
    window.dispatchEvent(new Event('online'))
  })
  await expect.poll(() => secondCalls).toBe(2)
  await expect(page.locator('.hd-skeleton').first()).toBeVisible()
  await expect(page.getByText('接下来没有安排')).toHaveCount(0)
  await expect(page.getByText('今天没有安排')).toHaveCount(0)
  expectOnlyListRanges(requests)

  refreshed.release()
  await expect(day(page, '2027-02-10')).toContainText('二月安排', {
    timeout: 10000,
  })
  await expect(page.getByText('接下来没有安排')).toHaveCount(0)
  first.release()
  await page.waitForTimeout(150)
  await page.unrouteAll({ behavior: 'ignoreErrors' })
})

test('14.5 后一段慢时 online 刷新失败：出现重试，点了能好，不提前写没有安排', async ({
  page,
}) => {
  await installClock(page)
  await mockAccount(page, [
    { id: 'feb', kind: 'event', title: '二月安排', date: '2027-02-10' },
  ])
  const requests = watchListRequests(page)
  const first = gate()
  let secondCalls = 0
  await page.route('**/api/events**', async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    if (
      request.method() === 'GET' &&
      url.pathname === '/api/events' &&
      url.searchParams.get('from') === '2027-02-01'
    ) {
      secondCalls += 1
      if (secondCalls === 1) await first.promise
      if (secondCalls === 2) {
        await route.fulfill({
          status: 500,
          contentType: 'application/json',
          body: '{"error":{"code":"INTERNAL","message":"坏了"}}',
        })
        return
      }
    }
    await route.fallback()
  })
  await gotoList(page)
  await expect.poll(() => secondCalls).toBe(1)
  await expect(page.locator('.hd-skeleton').first()).toBeVisible()
  await page.evaluate(() => {
    window.dispatchEvent(new Event('online'))
  })
  await expect(page.getByText('安排没加载出来')).toBeVisible({
    timeout: 15000,
  })
  await expect(
    page.getByRole('button', { name: '重试', exact: true }),
  ).toBeVisible()
  await expect(page.getByText('接下来没有安排')).toHaveCount(0)
  await expect(page.getByText('今天没有安排')).toHaveCount(0)
  expectOnlyListRanges(requests)
  first.release()

  await page.getByRole('button', { name: '重试', exact: true }).click()
  await expect(day(page, '2027-02-10')).toContainText('二月安排', {
    timeout: 10000,
  })
  await expect(page.getByText('安排没加载出来')).toHaveCount(0)
  await page.unrouteAll({ behavior: 'ignoreErrors' })
})

test('14.6 后一段慢时勾掉再取消以前没做完的：不提前写没有安排，也不要 365 天', async ({
  page,
}) => {
  await installClock(page)
  await mockAccount(page, [
    {
      id: 'late',
      kind: 'deadline',
      title: '没做完',
      date: '2026-12-22',
      startTime: '18:00',
      endTime: null,
    },
    { id: 'feb', kind: 'event', title: '二月安排', date: '2027-02-10' },
  ])
  const requests = watchListRequests(page)
  const slow = gate()
  let secondCalls = 0
  await page.route('**/api/events**', async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    if (
      request.method() === 'GET' &&
      url.pathname === '/api/events' &&
      url.searchParams.get('from') === '2027-02-01'
    ) {
      secondCalls += 1
      await slow.promise
    }
    await route.fallback()
  })
  await gotoList(page)
  await expect.poll(() => secondCalls).toBe(1)
  const late = lateSection(page)
  await expect(late).toContainText('没做完')
  await expect(page.locator('.hd-skeleton').first()).toBeVisible()
  const doneResponse = page.waitForResponse(
    (response) =>
      response.url().includes('/completion') &&
      response.request().method() === 'PUT',
  )
  await checkbox(late, '没做完').click()
  await doneResponse
  await expect(row(late, '没做完')).toHaveAttribute('data-done', '')
  await expect(page.locator('.hd-skeleton').first()).toBeVisible()
  await expect(page.getByText('接下来没有安排')).toHaveCount(0)
  await expect(page.getByText('今天没有安排')).toHaveCount(0)
  expectOnlyListRanges(requests)

  const undoResponse = page.waitForResponse(
    (response) =>
      response.url().includes('/completion') &&
      response.request().method() === 'PUT',
  )
  await checkbox(late, '没做完').click()
  await undoResponse
  await expect(row(late, '没做完')).not.toHaveAttribute('data-done', '')
  await expect(page.locator('.hd-skeleton').first()).toBeVisible()
  await expect(page.getByText('接下来没有安排')).toHaveCount(0)
  await expect(page.getByText('今天没有安排')).toHaveCount(0)
  expectOnlyListRanges(requests)

  slow.release()
  await expect(day(page, '2027-02-10')).toContainText('二月安排', {
    timeout: 10000,
  })
  await page.waitForTimeout(150)
  await page.unrouteAll({ behavior: 'ignoreErrors' })
})

test('14.7 后一段慢时删除再撤销：不提前写没有安排，也不要 365 天', async ({
  page,
}, testInfo) => {
  await prepareAgendaUser(page, testInfo, 15)
  await createEvent(page, { title: '删我再撤销', date: '2026-12-24' })
  await createEvent(page, { title: '二月安排', date: '2027-02-10' })
  const requests = watchListRequests(page)
  const slow = gate()
  let secondCalls = 0
  await page.route('**/api/events**', async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    if (
      request.method() === 'GET' &&
      url.pathname === '/api/events' &&
      url.searchParams.get('from') === '2027-02-01'
    ) {
      secondCalls += 1
      await slow.promise
    }
    await route.fallback()
  })
  await gotoList(page, { waitForMonth: true })
  await expect.poll(() => secondCalls).toBe(1)
  await expect(day(page, '2026-12-24')).toContainText('删我再撤销', {
    timeout: 10000,
  })
  await swipeDelete(page, day(page, '2026-12-24'), '删我再撤销')
  await expect(undoToast(page)).toContainText('已删除')
  await expect(
    day(page, '2026-12-24').locator('.hd-row').filter({ hasText: '删我再撤销' }),
  ).toHaveCount(0)
  await expect(page.locator('.hd-skeleton').first()).toBeVisible()
  await expect(page.getByText('接下来没有安排')).toHaveCount(0)
  await expect(page.getByText('今天没有安排')).toHaveCount(0)
  expectOnlyListRanges(requests)

  await undoToast(page).getByRole('button', { name: '撤销' }).click()
  await expect(day(page, '2026-12-24')).toContainText('删我再撤销', {
    timeout: 10000,
  })
  await expect(page.getByText('接下来没有安排')).toHaveCount(0)
  await expect(page.getByText('今天没有安排')).toHaveCount(0)
  expectOnlyListRanges(requests)

  slow.release()
  await expect(day(page, '2027-02-10')).toContainText('二月安排', {
    timeout: 10000,
  })
  await expect(day(page, '2026-12-24')).toContainText('删我再撤销')
  await page.waitForTimeout(150)
  await page.unrouteAll({ behavior: 'ignoreErrors' })
})

async function checkAddAtEndAndMiddle(
  page: Page,
  existingDays: number,
): Promise<void> {
  await installClock(page)
  await mockAccount(page, dailyEvents(existingDays))
  await page.goto('/calendar')
  await expect(viewGroup(page)).toBeVisible({ timeout: 15000 })
  await switchView(page, '列表')
  await expect(day(page, '2026-12-24')).toContainText('第1天')
  const scroll = page.locator('.hd-agenda__scroll')
  await scroll.evaluate((element) => {
    element.scrollTop = element.scrollHeight / 2
  })
  await expect
    .poll(() => scroll.evaluate((element) => Math.round(element.scrollTop)))
    .toBeGreaterThan(0)

  const addAt = async (date: string, title: string): Promise<void> => {
    const sheet = await openAdd(page)
    await fillEventTitle(sheet, title)
    await setDateField(page, sheet, '日期', date)
    await saveSheet(sheet)
    const target = day(page, date)
    await expect(target).toContainText(title, { timeout: 10000 })
    await expect
      .poll(async () => {
        const box = await scroll.boundingBox()
        const t = await target.boundingBox()
        if (!box || !t) return false
        return t.y >= box.y - 1 && t.y + t.height <= box.y + box.height + 1
      })
      .toBe(true)
    expect(
      await scroll.evaluate((element) => Math.round(element.scrollTop)),
    ).toBeGreaterThan(0)
  }

  // 最后面：第 28 天
  await addAt(dateAfter('2026-12-24', 28), '最后面')
  // 中间没有安排的日子：第 22 天
  await addAt(dateAfter('2026-12-24', 22), '中间空着')
  await page.unrouteAll({ behavior: 'ignoreErrors' })
}

test('15.1 原有 17 天：加在最后面和中间空着的日子都滑到那一天，不跳回最上面', async ({
  page,
}) => {
  await checkAddAtEndAndMiddle(page, 17)
})

test('15.2 原有 18 天：加在最后面和中间空着的日子都滑到那一天，不跳回最上面', async ({
  page,
}) => {
  await checkAddAtEndAndMiddle(page, 18)
})

test('16.1 只有一条在第 75 天：自动往后看时骨架屏，找到后今天仍在最上面、页头是今天的月份', async ({
  page,
}) => {
  await installClock(page)
  await mockAccount(page, [
    { id: 'far', kind: 'event', title: '七十五天后', date: '2027-03-09' },
  ])
  let release = (): void => undefined
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  let requested = false
  await page.route('**/api/events**', async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    if (
      request.method() === 'GET' &&
      url.pathname === '/api/events' &&
      url.searchParams.get('from') === '2027-02-01' &&
      url.searchParams.get('to') === '2027-04-30'
    ) {
      requested = true
      await gate
    }
    await route.fallback()
  })
  await page.goto('/calendar')
  await expect(viewGroup(page)).toBeVisible({ timeout: 15000 })
  await switchView(page, '列表')
  await expect.poll(() => requested).toBe(true)
  await expect(page.locator('.hd-skeleton').first()).toBeVisible()
  await expect(page.getByText('接下来没有安排')).toHaveCount(0)
  release()
  await expect(day(page, '2027-03-09')).toContainText('七十五天后', {
    timeout: 10000,
  })
  await expect(page.getByRole('heading', { name: '12月', level: 1 })).toBeVisible()
  await expect(page.locator('.hd-topbar__titles .hd-text-sub')).toHaveText(
    '2026年',
  )
  await expect(day(page, '2026-12-24')).toBeVisible()
  await expect(day(page, '2026-12-24')).toContainText('今天没有安排')
  expect(
    await page
      .locator('.hd-agenda__scroll')
      .evaluate((element) => Math.round(element.scrollTop)),
  ).toBe(0)
  await page.getByRole('button', { name: '今天', exact: true }).click()
  await expect
    .poll(() =>
      page
        .locator('.hd-agenda__scroll')
        .evaluate((element) => Math.round(element.scrollTop)),
    )
    .toBe(0)
  await expect(page.getByRole('heading', { name: '12月', level: 1 })).toBeVisible()
  await expect(page.locator('.hd-topbar__titles .hd-text-sub')).toHaveText(
    '2026年',
  )
  await page.unrouteAll({ behavior: 'ignoreErrors' })
})

test('16.2 只有一条在第 300 天：自动往后看找到后今天仍在最上面，页头是今天的月份', async ({
  page,
}) => {
  await installClock(page)
  await mockAccount(page, [
    { id: 'far', kind: 'event', title: '三百天后', date: '2027-10-20' },
  ])
  await page.goto('/calendar')
  await expect(viewGroup(page)).toBeVisible({ timeout: 15000 })
  await switchView(page, '列表')
  await expect(day(page, '2027-10-20')).toContainText('三百天后', {
    timeout: 15000,
  })
  await expect(
    page.getByRole('heading', { name: '12月', level: 1 }),
  ).toBeVisible()
  await expect(page.locator('.hd-topbar__titles .hd-text-sub')).toHaveText(
    '2026年',
  )
  await expect(page.getByText('接下来没有安排')).toHaveCount(0)
  await expect(day(page, '2026-12-24')).toBeVisible()
  await expect(day(page, '2026-12-24')).toContainText('今天没有安排')
  await page.unrouteAll({ behavior: 'ignoreErrors' })
})

test('16.3 往后看满一年都没有：才写接下来没有安排', async ({ page }) => {
  await installClock(page)
  await mockAccount(page, [])
  await page.goto('/calendar')
  await expect(viewGroup(page)).toBeVisible({ timeout: 15000 })
  await switchView(page, '列表')
  await expect(page.getByText('接下来没有安排')).toBeVisible({
    timeout: 20000,
  })
  await expect(page.getByText('好好休息吧')).toBeVisible()
  await expect(page.getByText('今天没有安排')).toHaveCount(0)
  await expect(page.getByText('安排没加载出来')).toHaveCount(0)
  await page.unrouteAll({ behavior: 'ignoreErrors' })
})

test('16.4 往后看的那一段没取到：写没加载出来，不写没有安排；重试后找到', async ({
  page,
}) => {
  await installClock(page)
  await mockAccount(page, [
    { id: 'far', kind: 'event', title: '七十五天后', date: '2027-03-09' },
  ])
  let fail = true
  await page.route('**/api/events**', async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    if (
      request.method() === 'GET' &&
      url.pathname === '/api/events' &&
      url.searchParams.get('from') === '2027-02-01' &&
      url.searchParams.get('to') === '2027-04-30' &&
      fail
    ) {
      await route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: '{"error":{"code":"INTERNAL","message":"坏了"}}',
      })
      return
    }
    await route.fallback()
  })
  await page.goto('/calendar')
  await expect(viewGroup(page)).toBeVisible({ timeout: 15000 })
  await switchView(page, '列表')
  await expect(page.getByText('安排没加载出来')).toBeVisible({
    timeout: 15000,
  })
  await expect(
    page.getByRole('button', { name: '重试', exact: true }),
  ).toBeVisible()
  await expect(page.getByText('接下来没有安排')).toHaveCount(0)
  await expect(page.getByText('今天没有安排')).toHaveCount(0)
  fail = false
  await page.getByRole('button', { name: '重试', exact: true }).click()
  await expect(day(page, '2027-03-09')).toContainText('七十五天后', {
    timeout: 10000,
  })
  await page.unrouteAll({ behavior: 'ignoreErrors' })
})

test('16.5 找到远处安排后页头跟着滚动变，点今天回到最上面', async ({
  page,
}) => {
  await installClock(page)
  const events: FakeCalendarEvent[] = [
    {
      id: 'far',
      kind: 'event',
      title: '七十五天后',
      date: '2027-03-09',
      startTime: '09:00',
      endTime: '10:00',
    },
    ...Array.from({ length: 45 }, (_, index) => ({
      id: `later-${index}`,
      kind: 'event' as const,
      title: `后面的${index}`,
      date: dateAfter('2027-03-10', index),
      startTime: '09:00',
      endTime: '10:00',
    })),
  ]
  await mockAccount(page, events)
  await page.goto('/calendar')
  await expect(viewGroup(page)).toBeVisible({ timeout: 15000 })
  await switchView(page, '列表')
  await expect(day(page, '2027-03-09')).toContainText('七十五天后', {
    timeout: 15000,
  })
  await expect(day(page, '2027-04-05')).toHaveCount(1, { timeout: 10000 })
  const scroll = page.locator('.hd-agenda__scroll')
  await scrollToDay(page, '2027-04-05', true)
  await expect(page.getByRole('heading', { name: '4月', level: 1 })).toBeVisible()
  await expect(page.locator('.hd-topbar__titles .hd-text-sub')).toHaveText(
    '2027年',
  )
  await page.getByRole('button', { name: '今天', exact: true }).click()
  await expect
    .poll(() => scroll.evaluate((element) => Math.round(element.scrollTop)))
    .toBe(0)
  await expect(page.getByRole('heading', { name: '12月', level: 1 })).toBeVisible()
  await expect(page.locator('.hd-topbar__titles .hd-text-sub')).toHaveText(
    '2026年',
  )
  await expect(day(page, '2026-12-24')).toBeVisible()
  await page.unrouteAll({ behavior: 'ignoreErrors' })
})

test('16.6 找到远处安排后在今天加一条、再删掉，今天和远处都还在', async ({
  page,
}, testInfo) => {
  await prepareAgendaUser(page, testInfo, 16)
  await createEvent(page, { title: '七十五天后', date: '2027-03-09' })
  await gotoList(page)
  await expect(day(page, '2027-03-09')).toContainText('七十五天后', {
    timeout: 15000,
  })
  await expect(day(page, '2026-12-24')).toContainText('今天没有安排')

  const sheet = await openAdd(page)
  await fillEventTitle(sheet, '今天加的')
  await saveSheet(sheet)
  await expect(day(page, '2026-12-24')).toContainText('今天加的', {
    timeout: 10000,
  })
  await expect(page.getByText('今天没有安排')).toHaveCount(0)

  await swipeDelete(page, day(page, '2026-12-24'), '今天加的')
  await expect(undoToast(page)).toContainText('已删除')
  await expect(
    day(page, '2026-12-24').locator('.hd-row').filter({ hasText: '今天加的' }),
  ).toHaveCount(0)
  await expect(day(page, '2026-12-24')).toBeVisible()
  await expect(day(page, '2026-12-24')).toContainText('今天没有安排')
  await expect(day(page, '2027-03-09')).toContainText('七十五天后')
  await expect(page.getByText('接下来没有安排')).toHaveCount(0)
  await expect(
    page.getByRole('heading', { name: '12月', level: 1 }),
  ).toBeVisible()
  await page.unrouteAll({ behavior: 'ignoreErrors' })
})

test('16.7 只有一条以前没做完的：显示以前没做完的、今天没有安排和最后一行，不写接下来没有安排', async ({
  page,
}) => {
  await installClock(page)
  await mockAccount(page, [
    {
      id: 'late',
      kind: 'deadline',
      title: '没做完',
      date: '2026-12-22',
      startTime: '18:00',
      endTime: null,
    },
  ])
  await page.goto('/calendar')
  await expect(viewGroup(page)).toBeVisible({ timeout: 15000 })
  await switchView(page, '列表')
  await expect(lateSection(page)).toContainText('没做完')
  await expect(page.getByText('一年以后的，在月历里看')).toBeVisible({
    timeout: 15000,
  })
  await expect(day(page, '2026-12-24')).toBeVisible()
  await expect(day(page, '2026-12-24')).toContainText('今天没有安排')
  await expect(page.getByText('接下来没有安排')).toHaveCount(0)
  await expect(
    page.getByRole('heading', { name: '12月', level: 1 }),
  ).toBeVisible()
  await page.unrouteAll({ behavior: 'ignoreErrors' })
})

test('17. 取回新数据时按那一刻重算：过了结束时间的昨天跨半夜不再显示', async ({
  page,
}) => {
  await installClock(page, new Date('2026-12-25T00:05:00+08:00'))
  await mockAccount(page, [
    {
      id: 'today',
      kind: 'event',
      title: '今天的事',
      date: '2026-12-25',
      startTime: '09:00',
      endTime: '10:00',
    },
  ])
  const tail: FakeCalendarEvent = {
    id: 'tail',
    kind: 'event',
    title: '跨年',
    date: '2026-12-24',
    startTime: '22:00',
    endTime: '00:30',
  }
  const refreshed: FakeCalendarEvent = {
    id: 'fresh',
    kind: 'event',
    title: '刷新来的',
    date: '2026-12-25',
    startTime: '11:00',
    endTime: '12:00',
  }
  let serveExtra = false
  let served = 0
  await page.route('**/api/events**', async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    if (
      request.method() === 'GET' &&
      url.pathname === '/api/events' &&
      serveExtra
    ) {
      served += 1
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          events: [
            eventDto(tail),
            eventDto({
              id: 'today',
              kind: 'event',
              title: '今天的事',
              date: '2026-12-25',
              startTime: '09:00',
              endTime: '10:00',
            }),
            eventDto(refreshed),
          ],
          overrides: [],
        }),
      })
      return
    }
    await route.fallback()
  })
  await page.goto('/calendar')
  await expect(viewGroup(page)).toBeVisible({ timeout: 15000 })
  await switchView(page, '列表')
  await expect(day(page, '2026-12-25')).toContainText('今天的事', {
    timeout: 10000,
  })
  await page.clock.fastForward(50 * 60 * 1000)
  serveExtra = true
  await page.evaluate(() => {
    window.dispatchEvent(new Event('online'))
  })
  await expect(day(page, '2026-12-25')).toContainText('刷新来的', {
    timeout: 10000,
  })
  await expect.poll(() => served).toBeGreaterThanOrEqual(2)
  await expect(day(page, '2026-12-25')).not.toContainText('跨年')
  await expect(page.getByText('昨天')).toHaveCount(0)
  await page.unrouteAll({ behavior: 'ignoreErrors' })
})

test('18. 删掉一天的安排，别的日子的卡片还是原来那些元素', async ({
  page,
}) => {
  await installClock(page)
  await mockAccount(page, dailyEvents(31))
  await page.goto('/calendar')
  await expect(viewGroup(page)).toBeVisible({ timeout: 15000 })
  await switchView(page, '列表')
  await expect(day(page, '2026-12-24')).toContainText('第1天')
  await expect(page.locator('.hd-agenda__day[data-day]')).toHaveCount(31)
  await page.evaluate(() => {
    const map = new Map<string, Element>()
    for (const node of document.querySelectorAll(
      '.hd-agenda__day[data-day]',
    )) {
      const date = node.getAttribute('data-day')
      if (date) map.set(date, node)
    }
    ;(
      window as unknown as { __agendaDayNodes?: Map<string, Element> }
    ).__agendaDayNodes = map
  })
  await swipeDelete(page, day(page, '2026-12-26'), '第3天')
  await expect(undoToast(page)).toContainText('已删除')
  await expect(day(page, '2026-12-26')).toHaveCount(0)
  const changed = await page.evaluate(() => {
    const map = (
      window as unknown as { __agendaDayNodes?: Map<string, Element> }
    ).__agendaDayNodes
    if (!map) return ['没有记下元素']
    const result: string[] = []
    for (const [date, node] of map) {
      if (date === '2026-12-26') continue
      if (!node.isConnected) {
        result.push(date)
        continue
      }
      const now = document.querySelector(
        `.hd-agenda__day[data-day="${date}"]`,
      )
      if (now !== node) result.push(date)
    }
    return result
  })
  expect(changed).toEqual([])
  await page.unrouteAll({ behavior: 'ignoreErrors' })
})

async function setListStyle(page: Page, style: 'card' | 'side'): Promise<void> {
  const status = await page.evaluate(async (value) => {
    const res = await fetch('/api/prefs', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ effects: { listStyle: value } }),
    })
    return res.status
  }, style)
  expect(status).toBe(200)
}

test('19. 日期在左：日期列、手绘圈、假期荧光笔、换月行和时间写法；勾、点开、左滑、撤销都能用', async ({
  page,
}, testInfo) => {
  await prepareAgendaStyleUser(
    page,
    testInfo,
    'agendaUsers',
    4,
    new Date('2026-12-25T00:29:30+08:00'),
  )
  await setListStyle(page, 'side')
  await createEvent(page, {
    title: '跨年',
    date: '2026-12-24',
    startTime: '22:00',
    endTime: '00:30',
  })
  await createEvent(page, {
    title: '今天事',
    date: '2026-12-25',
    startTime: '09:00',
    endTime: '10:00',
  })
  await createEvent(page, {
    title: '每天',
    date: '2026-12-24',
    startTime: '07:00',
    endTime: '07:30',
    repeat: { type: 'daily' },
  })
  await createEvent(page, { title: '全天事', date: '2026-12-26', allDay: true })
  await createEvent(page, {
    title: '截止事',
    date: '2026-12-26',
    kind: 'deadline',
    startTime: '23:59',
  })
  await createEvent(page, {
    title: '跨日',
    date: '2026-12-26',
    startTime: '22:00',
    endTime: '00:30',
  })
  await createEvent(page, {
    title: '组会',
    date: '2026-12-26',
    startTime: '14:00',
    endTime: '15:30',
  })
  await createEvent(page, {
    title: '元旦事',
    date: '2027-01-01',
    startTime: '08:00',
    endTime: '09:00',
  })
  for (const [index, date] of [
    '2026-12-23',
    '2026-12-22',
    '2026-12-21',
    '2026-12-20',
  ].entries()) {
    await createEvent(page, {
      title: `甲${index}`,
      date,
      kind: 'deadline',
      startTime: '18:00',
    })
  }

  await page.goto('/calendar')
  await expect(viewGroup(page)).toBeVisible({ timeout: 15000 })
  // 月视图今天的圈也用 todayCircle 画的
  const monthCircle = page.locator(
    '.hd-page[data-at="now"] .hd-cell[data-date="2026-12-25"] .hd-cell__circle path',
  )
  await expect(monthCircle).toHaveCount(1)
  const monthD = await monthCircle.getAttribute('d')
  expect(monthD?.length ?? 0).toBeGreaterThan(20)

  await switchView(page, '列表')
  await expect(page.locator('.hd-cal.hd-agenda')).toHaveAttribute(
    'data-style',
    'side',
  )
  const scroll = page.locator('.hd-agenda__scroll')
  await expect(scroll).not.toHaveAttribute('data-chunking', '')
  const today = day(page, '2026-12-25')
  const todayDate = today.locator('.hd-agenda__date')
  await expect(todayDate.locator('b')).toContainText('25')
  await expect(todayDate.locator('span')).toHaveText('周五')
  const listCircle = todayDate.locator('path')
  await expect(listCircle).toHaveCount(1)
  const listD = await listCircle.getAttribute('d')
  expect(listD?.length ?? 0).toBeGreaterThan(20)
  await expect(todayDate.locator('svg[data-drawn]')).toHaveCount(1)
  const todayRow = row(today, '今天事')
  await expect(todayRow.locator('.hd-row__time')).toHaveCount(0)
  await expect(todayRow.locator('.hd-row__sub')).toHaveText('09:00–10:00')
  await expect(row(today, '跨年').locator('.hd-row__sub')).toHaveText(
    '昨天 22:00 到今天 00:30',
  )

  const late = lateSection(page)
  await expect(late.locator('.hd-agenda__date svg')).toHaveCount(1)
  await expect(late.locator('.hd-agenda__date b')).toHaveCount(0)
  await expect(late.locator('.hd-agenda__note')).toHaveText('以前没做完的')
  await expect(row(late, '甲0').locator('.hd-row__sub')).toHaveText(
    '12月23日 18:00',
  )
  await late.getByRole('button', { name: '还有 2 个', exact: true }).click()
  await expect(late.locator('.hd-row__title')).toHaveText([
    '甲0',
    '甲1',
    '甲2',
    '甲3',
  ])

  const dec26 = day(page, '2026-12-26')
  await expect(row(dec26, '组会').locator('.hd-row__sub')).toHaveText(
    '14:00–15:30',
  )
  await expect(row(dec26, '全天事').locator('.hd-row__sub')).toHaveText(
    '全天',
  )
  await expect(row(dec26, '截止事').locator('.hd-row__sub')).toHaveText(
    '23:59',
  )
  await expect(row(dec26, '跨日').locator('.hd-row__sub')).toHaveText(
    '22:00 到第二天 00:30',
  )

  await scrollToDay(page, '2027-01-01')
  const jan1 = day(page, '2027-01-01')
  await expect(
    page.locator('.hd-agenda__month').filter({ hasText: '2027年1月' }),
  ).toHaveText('2027年1月')
  await expect(jan1.locator('.hd-agenda__date .hd-hl')).toHaveCount(1)
  await expect(
    jan1.locator('.hd-agenda__date .hd-hl'),
  ).toHaveAttribute('data-ink', 'green')
  await expect(jan1.locator('.hd-agenda__date b')).toContainText('1')
  await expect(jan1.locator('.hd-agenda__date span')).toHaveText('周五')

  // 勾：留在原处划掉
  const saved = page.waitForResponse(
    (response) =>
      response.url().includes('/completion') &&
      response.request().method() === 'PUT',
  )
  await checkbox(today, '今天事').click()
  await saved
  await expect(row(today, '今天事')).toHaveAttribute('data-done', '')

  // 点开修改
  await row(today, '今天事')
    .getByRole('button', { name: '今天事，点开修改' })
    .click()
  const editSheet = dialog(page, '改日程')
  await waitSheetIn(editSheet)
  await editSheet.getByRole('button', { name: '取消', exact: true }).click()
  await expect(editSheet).toHaveCount(0)

  // 左滑删除、撤销
  await swipeDelete(page, dec26, '组会')
  await expect(undoToast(page)).toContainText('已删除')
  await expect(row(dec26, '组会')).toHaveCount(0)
  await undoToast(page).getByRole('button', { name: '撤销' }).click()
  await expect(day(page, '2026-12-26')).toContainText('组会')

  // 加一个别的日子：存好以后滑到那一天
  const add = await openAdd(page)
  await fillEventTitle(add, '侧边加')
  await setDateField(page, add, '日期', '2027-02-10')
  await saveSheet(add)
  const far = day(page, '2027-02-10')
  await expect(far).toBeVisible({ timeout: 15000 })
  await expect(far).toContainText('侧边加')
  await expect
    .poll(async () => {
      const box = await page.locator('.hd-agenda__scroll').boundingBox()
      const target = await far.boundingBox()
      return box && target ? Math.round(target.y - box.y) : 999
    })
    .toBeLessThan(120)
  await page.unrouteAll({ behavior: 'ignoreErrors' })
})

test('20. 日期在左：320 宽、125% 字号、浅色和夜间，日期和安排不重叠不出框', async ({
  page,
}, testInfo) => {
  await prepareAgendaStyleUser(page, testInfo, 'todayUsers', 0)
  await setListStyle(page, 'side')
  await createEvent(page, {
    title:
      '这是一个特别特别长的安排标题用来看看在日期在左里面会不会好好换行而不是撑出屏幕外面去',
    date: '2026-12-24',
    startTime: '09:00',
    endTime: '10:00',
  })
  await createEvent(page, {
    title: '截止的事',
    date: '2026-12-24',
    kind: 'deadline',
    startTime: '23:59',
  })
  for (const style of ['card', 'side'] as const) {
    await setListStyle(page, style)
    await page.goto('/calendar')
    await expect(viewGroup(page)).toBeVisible({ timeout: 15000 })
    for (const base of ['light', 'dark'] as const) {
      await setThemeBase(page, base)
      await page.setViewportSize({ width: 320, height: 640 })
      await page.evaluate(() => {
        document.documentElement.style.fontSize = '125%'
      })
      await expect(page.locator('html')).toHaveAttribute('data-paper', base)
      await switchView(page, '列表')
      await expect(page.locator('.hd-cal.hd-agenda')).toHaveAttribute(
        'data-style',
        style,
      )
      const today = day(page, '2026-12-24')
      await expect(today).toContainText('特别特别长')
      const metrics = await page.evaluate(() => {
      const box = document.querySelector<HTMLElement>('.hd-agenda__scroll')!
      const boxRect = box.getBoundingClientRect()
      const problems: string[] = []
      for (const section of box.querySelectorAll<HTMLElement>(
        '.hd-agenda__day[data-day]',
      )) {
        const date = section.querySelector<HTMLElement>('.hd-agenda__date')
        const content = section.children[1]
        if (date && content instanceof HTMLElement) {
          const d = date.getBoundingClientRect()
          const c = content.getBoundingClientRect()
          if (d.right > c.left + 1) problems.push('日期列压到了右边')
          const b = date.querySelector('b')?.getBoundingClientRect()
          const span = date.querySelector('span')?.getBoundingClientRect()
          if (b && span && b.bottom > span.top + 1) {
            problems.push('日期数字和星期重叠')
          }
        }
        for (const row of section.querySelectorAll<HTMLElement>('.hd-row')) {
          const rect = row.getBoundingClientRect()
          if (rect.left < boxRect.left - 1 || rect.right > boxRect.right + 1) {
            problems.push('安排行出框')
          }
          const title = row
            .querySelector<HTMLElement>('.hd-row__title')
            ?.getBoundingClientRect()
          const sub = row
            .querySelector<HTMLElement>('.hd-row__sub')
            ?.getBoundingClientRect()
          if (title && sub && sub.top < title.bottom - 1.5) {
            problems.push('标题和时间重叠')
          }
        }
      }
      const titleText = box.querySelector<HTMLElement>(
        '.hd-agenda__day[data-day="2026-12-24"] .hd-row__title',
      )!
      return {
        docOverflow:
          document.documentElement.scrollWidth - window.innerWidth,
        boxOverflow: box.scrollWidth - box.clientWidth,
        problems,
        titleHeight: titleText.getBoundingClientRect().height,
        lineHeight: parseFloat(getComputedStyle(titleText).lineHeight),
      }
      })
      expect(metrics.docOverflow).toBeLessThanOrEqual(1)
      expect(metrics.boxOverflow).toBeLessThanOrEqual(1)
      expect(metrics.problems).toEqual([])
      expect(metrics.titleHeight).toBeGreaterThan(metrics.lineHeight * 1.5)
    }
  }
})
