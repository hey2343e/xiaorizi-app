/// <reference lib="dom" />
import { expect, test } from '@playwright/test'
import type { Locator, Page, TestInfo } from '@playwright/test'
import { v7 as uuidv7 } from 'uuid'
import {
  DEFAULT_EFFECTS,
  DEFAULT_NOTIFY,
  DEFAULT_PERIOD_ITEMS,
  DEFAULT_THEME,
  OVERLAP_MESSAGE,
} from '../../shared/schemas/index.ts'
import { accountAt, type E2eUser } from './accounts.ts'
import { gotoDesign } from './helpers.ts'
import { setDateField } from './calendar-edit-helpers.ts'

type PeriodUser = E2eUser

function shanghaiToday(): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date())
  const pick = (type: string): string =>
    parts.find((part) => part.type === type)?.value ?? ''
  return `${pick('year')}-${pick('month')}-${pick('day')}`
}

async function apiOrigin(page: Page): Promise<string> {
  const res = await page.request.get('/api/setup/status')
  expect(res.ok()).toBe(true)
  return new URL(res.url()).origin
}

async function loginApi(page: Page, origin: string, user: PeriodUser): Promise<void> {
  const res = await page.request.post(`${origin}/api/auth/login`, {
    headers: { origin },
    data: { username: user.username, password: user.password },
  })
  expect(res.ok(), `登录 ${user.username}`).toBe(true)
}

async function resetPrefs(
  page: Page,
  origin: string,
  overrides: {
    periodItems?: Partial<typeof DEFAULT_PERIOD_ITEMS>
    showPeriodDots?: boolean
  } = {},
): Promise<void> {
  const res = await page.request.patch(`${origin}/api/prefs`, {
    headers: { origin },
    data: {
      theme: DEFAULT_THEME,
      effects: { ...DEFAULT_EFFECTS, festival: false },
      notify: DEFAULT_NOTIFY,
      period_items: { ...DEFAULT_PERIOD_ITEMS, ...overrides.periodItems },
      calendar: {
        customTimes: [],
        customDates: [],
        showPeriodDots: overrides.showPeriodDots ?? true,
      },
    },
  })
  expect(res.ok(), await res.text()).toBe(true)
}

async function seedCycles(
  page: Page,
  origin: string,
  cycles: Array<[string, string | null]>,
  today = shanghaiToday(),
): Promise<void> {
  const listRes = await page.request.get(`${origin}/api/period`)
  expect(listRes.ok()).toBe(true)
  const list = (await listRes.json()) as {
    cycles: Array<{ id: string }>
  }
  for (const cycle of list.cycles) {
    const del = await page.request.delete(
      `${origin}/api/period/cycles/${cycle.id}`,
      { headers: { origin } },
    )
    expect(del.ok(), await del.text()).toBe(true)
  }
  for (const [startDate, endDate] of cycles) {
    const res = await page.request.post(`${origin}/api/period/cycles`, {
      headers: { origin },
      data: { id: uuidv7(), startDate, endDate, today },
    })
    expect(res.status(), await res.text()).toBe(201)
  }
}

async function prepare(
  page: Page,
  testInfo: TestInfo,
  slot: number,
  options: {
    browserToday?: string
    cycles?: Array<[string, string | null]>
    periodItems?: Partial<typeof DEFAULT_PERIOD_ITEMS>
    showPeriodDots?: boolean
  } = {},
): Promise<{ origin: string; serverToday: string }> {
  const serverToday = shanghaiToday()
  const browserToday = options.browserToday ?? serverToday
  await page.clock.install({
    time: new Date(`${browserToday}T09:00:00+08:00`),
  })
  const origin = await apiOrigin(page)
  const user = accountAt(testInfo, 'backKeyBrowserUsers', slot)
  await loginApi(page, origin, user)
  await resetPrefs(page, origin, options)
  await seedCycles(page, origin, options.cycles ?? [], serverToday)
  return { origin, serverToday }
}

async function serverPrefs(page: Page): Promise<Record<string, unknown>> {
  const res = await page.request.get('/api/prefs')
  return (await res.json()) as Record<string, unknown>
}

async function serverCycles(
  page: Page,
): Promise<Array<{ id: string; startDate: string; endDate: string | null }>> {
  const res = await page.request.get('/api/period')
  const body = (await res.json()) as {
    cycles: Array<{ id: string; startDate: string; endDate: string | null }>
  }
  return body.cycles
}

async function waitServerPrefs(
  page: Page,
  expected: Record<string, unknown>,
): Promise<void> {
  await expect.poll(async () => serverPrefs(page)).toMatchObject(expected)
}

function flowerSwitch(page: Page, name: string): Locator {
  return page.getByRole('switch', { name, exact: true })
}

async function expectNoOverflow(page: Page): Promise<void> {
  const metrics = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
    bodyScrollWidth: document.body.scrollWidth,
  }))
  expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.clientWidth + 1)
  expect(metrics.bodyScrollWidth).toBeLessThanOrEqual(metrics.clientWidth + 1)
}

async function openFlowerSettings(page: Page): Promise<void> {
  await page.goto('/settings/flower')
  await expect(
    page.getByRole('heading', { name: '花期', level: 1 }),
  ).toBeVisible({ timeout: 15000 })
  await expect(flowerSwitch(page, '用花期')).toBeVisible()
}

async function enterFlower(page: Page): Promise<void> {
  await page
    .getByRole('button', { name: '切换到花期', exact: true })
    .click()
  await expect(page.locator('.hd-flowerpage')).toBeVisible({ timeout: 15000 })
}

test('花期设置：每一样改了刷新还在，没碰过的天数不存 28、5', async ({
  page,
}, testInfo) => {
  const { serverToday } = await prepare(page, testInfo, 0)
  const patches: Array<Record<string, unknown>> = []
  page.on('request', (request) => {
    if (
      request.method() === 'PATCH' &&
      /\/api\/prefs$/.test(new URL(request.url()).pathname)
    ) {
      try {
        patches.push(JSON.parse(request.postData() ?? 'null') as Record<string, unknown>)
      } catch {
        // 不算进偏好 PATCH
      }
    }
  })

  await page.goto('/me')
  await expect(
    page.getByRole('heading', { name: '我的', level: 1 }),
  ).toBeVisible({ timeout: 15000 })
  const schedule = page.getByRole('link', { name: '日历和课表', exact: true })
  const flowerLink = page.getByRole('link', { name: '花期', exact: true })
  const account = page.getByRole('link', { name: '账号和数据', exact: true })
  await expect(flowerLink).toBeVisible()
  const scheduleBox = await schedule.boundingBox()
  const flowerBox = await flowerLink.boundingBox()
  const accountBox = await account.boundingBox()
  expect(scheduleBox && flowerBox && accountBox).toBeTruthy()
  expect(flowerBox!.y).toBeGreaterThan(scheduleBox!.y)
  expect(flowerBox!.y).toBeLessThan(accountBox!.y)
  await flowerLink.click()
  await expect(page).toHaveURL(/\/settings\/flower$/)
  await expect(
    page.getByRole('heading', { name: '花期', level: 1 }),
  ).toBeVisible()

  // 默认值；没碰过平时天数时，服务端还是 null，也没有存过 28、5。
  await expect(flowerSwitch(page, '用花期')).toBeChecked()
  await expect(flowerSwitch(page, '流量')).toBeChecked()
  await expect(flowerSwitch(page, '心情')).toBeChecked()
  await expect(flowerSwitch(page, '症状')).toBeChecked()
  await expect(flowerSwitch(page, '分泌物')).toBeChecked()
  await expect(flowerSwitch(page, '房事')).not.toBeChecked()
  await expect(flowerSwitch(page, '备注')).toBeChecked()
  await expect(page.getByText('打开才会出现')).toBeVisible()
  await expect(page.getByRole('group', { name: '多久来一次' })).toContainText('28 天')
  await expect(page.getByRole('group', { name: '一次来几天' })).toContainText('5 天')
  const initialPrefs = await serverPrefs(page)
  expect((initialPrefs.period_items as Record<string, unknown>).usualCycleDays).toBeNull()
  expect((initialPrefs.period_items as Record<string, unknown>).usualPeriodDays).toBeNull()
  const initialPatches = [...patches]
  expect(
    initialPatches.some((patch) => {
      const items = patch.period_items as Record<string, unknown> | undefined
      return items?.usualCycleDays !== undefined || items?.usualPeriodDays !== undefined
    }),
  ).toBe(false)

  await flowerSwitch(page, '心情').click()
  await waitServerPrefs(page, { period_items: { mood: false } })
  await flowerSwitch(page, '症状').click()
  await waitServerPrefs(page, { period_items: { symptoms: false } })
  await flowerSwitch(page, '分泌物').click()
  await waitServerPrefs(page, { period_items: { discharge: false } })
  await flowerSwitch(page, '房事').click()
  await waitServerPrefs(page, { period_items: { intimacy: true } })
  await flowerSwitch(page, '备注').click()
  await waitServerPrefs(page, { period_items: { note: false } })
  await page
    .getByRole('radiogroup', { name: '流量的把手' })
    .getByRole('radio', { name: '小云', exact: true })
    .click()
  await waitServerPrefs(page, { period_items: { flowHandle: 'cloud' } })
  await flowerSwitch(page, '经期那几天放小花').click()
  await waitServerPrefs(page, { calendar: { showPeriodDots: false } })

  await page.getByRole('button', { name: '多久来一次，多一天' }).click()
  await waitServerPrefs(page, { period_items: { usualCycleDays: 29 } })
  await page.getByRole('button', { name: '一次来几天，多一天' }).click()
  await waitServerPrefs(page, { period_items: { usualPeriodDays: 6 } })

  // 按住连着变，松手以后合起来只存一次。
  const cycleGroup = page.getByRole('group', { name: '多久来一次' })
  const plus = page.getByRole('button', { name: '多久来一次，多一天' })
  const box = await plus.boundingBox()
  expect(box).toBeTruthy()
  const beforeHold = patches.filter((patch) => {
    const items = patch.period_items as Record<string, unknown> | undefined
    return items?.usualCycleDays !== undefined
  }).length
  await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2)
  await page.mouse.down()
  await page.waitForTimeout(800)
  await page.mouse.up()
  await expect
    .poll(async () => {
      const text = await cycleGroup.locator('output').textContent()
      return Number(/(\d+)/.exec(text ?? '')?.[1] ?? 0)
    })
    .toBeGreaterThan(29)
  const shownCycle = Number(
    /(\d+)/.exec((await cycleGroup.locator('output').textContent()) ?? '')?.[1] ??
      0,
  )
  await waitServerPrefs(page, { period_items: { usualCycleDays: shownCycle } })
  const holdPatches = patches.filter((patch) => {
    const items = patch.period_items as Record<string, unknown> | undefined
    return items?.usualCycleDays !== undefined
  }).length
  expect(holdPatches - beforeHold).toBe(1)

  await page.reload()
  await expect(
    page.getByRole('heading', { name: '花期', level: 1 }),
  ).toBeVisible({ timeout: 15000 })
  await expect(flowerSwitch(page, '用花期')).toBeChecked()
  await expect(flowerSwitch(page, '流量')).toBeChecked()
  await expect(flowerSwitch(page, '心情')).not.toBeChecked()
  await expect(flowerSwitch(page, '症状')).not.toBeChecked()
  await expect(flowerSwitch(page, '分泌物')).not.toBeChecked()
  await expect(flowerSwitch(page, '房事')).toBeChecked()
  await expect(flowerSwitch(page, '备注')).not.toBeChecked()
  await expect(
    page
      .getByRole('radiogroup', { name: '流量的把手' })
      .getByRole('radio', { name: '小云', exact: true }),
  ).toHaveAttribute('data-state', 'checked')
  await expect(flowerSwitch(page, '经期那几天放小花')).not.toBeChecked()
  await expect(
    page.getByRole('group', { name: '多久来一次' }),
  ).toContainText(`${shownCycle} 天`)
  await expect(page.getByRole('group', { name: '一次来几天' })).toContainText('6 天')
  const finalPrefs = await serverPrefs(page)
  expect(finalPrefs.period_items).toMatchObject({
    enabled: true,
    flow: true,
    mood: false,
    symptoms: false,
    discharge: false,
    intimacy: true,
    note: false,
    flowHandle: 'cloud',
    usualCycleDays: shownCycle,
    usualPeriodDays: 6,
  })
  expect((finalPrefs.calendar as Record<string, unknown>).showPeriodDots).toBe(false)
  expect(serverToday).toMatch(/^\d{4}-\d{2}-\d{2}$/)
})

test('花期设置：关掉再打开，记录还在', async ({ page }, testInfo) => {
  await prepare(page, testInfo, 1, {
    cycles: [['2026-12-01', '2026-12-05']],
  })
  await openFlowerSettings(page)
  await flowerSwitch(page, '用花期').click()
  await waitServerPrefs(page, { period_items: { enabled: false } })
  const unfold = page.locator('.hd-unfold')
  await expect(unfold).not.toHaveAttribute('data-open')
  await expect(unfold).toHaveAttribute('inert', '')
  await page.reload()
  await expect(flowerSwitch(page, '用花期')).toBeVisible({ timeout: 15000 })
  await expect(flowerSwitch(page, '用花期')).not.toBeChecked()
  await expect(unfold).not.toHaveAttribute('data-open')
  await flowerSwitch(page, '用花期').click()
  await waitServerPrefs(page, { period_items: { enabled: true } })
  await expect(unfold).toHaveAttribute('data-open', 'true')
  await page.goto('/calendar/flower-stats')
  await expect(
    page.getByRole('heading', { name: '统计', level: 1 }),
  ).toBeVisible({ timeout: 15000 })
  await expect(page.getByText('记了 1 次')).toBeVisible()
  await expect(page.locator('.hd-cycle')).toHaveCount(1)
})

test('统计 P9：平均 28、最短 28、最长 29', async ({ page }, testInfo) => {
  await prepare(page, testInfo, 2, {
    browserToday: '2026-10-01',
    cycles: [
      ['2026-04-12', '2026-04-16'],
      ['2026-05-10', '2026-05-14'],
      ['2026-06-08', '2026-06-12'],
      ['2026-08-30', '2026-09-03'],
      ['2026-09-27', '2026-10-01'],
    ],
  })
  await page.goto('/calendar/flower-stats')
  await expect(
    page.getByRole('heading', { name: '统计', level: 1 }),
  ).toBeVisible({ timeout: 15000 })
  const nums = page.locator('.hd-nums')
  await expect(nums).toBeVisible()
  await expect(nums.locator('b').nth(0)).toHaveText('28天')
  await expect(nums.locator('b').nth(1)).toHaveText('5天')
  await expect(nums).toContainText('平均隔多久来一次')
  await expect(nums).toContainText('平均每次多久')
  await expect(nums).toContainText('按最近 3 段算，最短 28 天，最长 29 天')
  await expect(page.getByText('记了 5 次')).toBeVisible()
  await expect(page.locator('.hd-cycle')).toHaveCount(5)
  await expect(page.getByText('周期不规律，预测可能不准确')).toHaveCount(0)
})

test('统计 P13：没有平均每次几天', async ({ page }, testInfo) => {
  await prepare(page, testInfo, 3, {
    browserToday: '2026-11-30',
    cycles: [
      ['2026-11-01', null],
      ['2026-11-29', null],
    ],
  })
  await page.goto('/calendar/flower-stats')
  await expect(
    page.getByRole('heading', { name: '统计', level: 1 }),
  ).toBeVisible({ timeout: 15000 })
  const nums = page.locator('.hd-nums')
  await expect(nums.locator('b').nth(0)).toHaveText('28天')
  await expect(nums.locator('b').nth(1)).toHaveText('—天')
  await expect(nums).toContainText('按最近 1 段算')
  await expect(page.locator('.hd-cycle')).toHaveCount(2)
  await expect(page.locator('.hd-cycle').first()).toContainText('还没走')
  await expect(page.locator('.hd-cycle').first()).toContainText('到今天第 2 天')
  await expect(page.locator('.hd-cycle').nth(1)).toContainText('没记哪天走的')
  await expect(page.getByText('周期不规律，预测可能不准确')).toHaveCount(0)
})

test('统计 P16：用实际的 28、5', async ({ page }, testInfo) => {
  await prepare(page, testInfo, 4, {
    browserToday: '2026-12-10',
    periodItems: { usualCycleDays: 40, usualPeriodDays: 8 },
    cycles: [
      ['2026-11-01', '2026-11-05'],
      ['2026-11-29', '2026-12-03'],
    ],
  })
  const prefs = await serverPrefs(page)
  expect(prefs.period_items).toMatchObject({
    usualCycleDays: 40,
    usualPeriodDays: 8,
  })
  await page.goto('/calendar/flower-stats')
  await expect(
    page.getByRole('heading', { name: '统计', level: 1 }),
  ).toBeVisible({ timeout: 15000 })
  const nums = page.locator('.hd-nums')
  await expect(nums.locator('b').nth(0)).toHaveText('28天')
  await expect(nums.locator('b').nth(1)).toHaveText('5天')
  await expect(nums).toContainText('平均隔多久来一次')
  await expect(nums).not.toContainText('你填的')
  await expect(nums).toContainText('按最近 1 段算')
  await expect(page.locator('.hd-cycle')).toHaveCount(2)
  await expect(page.locator('.hd-cycle').first()).toContainText('5 天')
})

test('统计：补记、改、重叠被拦、删除再撤销', async ({ page }, testInfo) => {
  await prepare(page, testInfo, 5, {
    cycles: [['2026-12-01', '2026-12-05']],
  })
  await page.goto('/calendar/flower-stats')
  await expect(
    page.getByRole('heading', { name: '统计', level: 1 }),
  ).toBeVisible({ timeout: 15000 })
  await expect(page.locator('.hd-cycle')).toHaveCount(1)

  // 补记一次
  await page.getByRole('button', { name: '补记一次', exact: true }).click()
  const addDialog = page.getByRole('dialog', { name: '补记一次' })
  await expect(addDialog).toBeVisible()
  await addDialog.getByRole('button', { name: '保存', exact: true }).click()
  await expect(addDialog).toHaveCount(0)
  await expect.poll(async () => (await serverCycles(page)).length).toBe(2)
  await expect(page.locator('.hd-cycle')).toHaveCount(2)
  await expect(page.locator('.hd-toast')).toContainText('记下来了')
  await expect(page.locator('.hd-toast')).toContainText('撤销')

  // 重叠被拦，改了没存就关要先问
  await page.getByRole('button', { name: '补记一次', exact: true }).click()
  const overlapDialog = page.getByRole('dialog', { name: '补记一次' })
  await expect(overlapDialog).toBeVisible()
  await setDateField(page, overlapDialog, '哪天来的', '2026-12-02')
  await setDateField(page, overlapDialog, '最后一天', '2026-12-03')
  await overlapDialog.getByRole('button', { name: '保存', exact: true }).click()
  await expect(overlapDialog.getByText(OVERLAP_MESSAGE)).toBeVisible()
  await expect(overlapDialog).toBeVisible()
  expect((await serverCycles(page)).length).toBe(2)
  await overlapDialog.getByRole('button', { name: '取消', exact: true }).click()
  const leaveDialog = page.getByRole('dialog', { name: '写的不要了？' })
  await expect(leaveDialog).toBeVisible()
  await expect(leaveDialog).toContainText('还没保存，关掉就没有了。')
  await leaveDialog.getByRole('button', { name: '不要了', exact: true }).click()
  await expect(overlapDialog).toHaveCount(0)

  // 点开改：选「不记得哪天走的」，保存后最后一天留空
  await page.locator('.hd-cycle').filter({ hasText: '12月1日' }).click()
  const editDialog = page.getByRole('dialog', { name: '改这一次' })
  await expect(editDialog).toBeVisible()
  const unended = editDialog.getByRole('switch', { name: '不记得哪天走的' })
  await expect(unended).not.toBeChecked()
  await unended.click()
  await expect(editDialog.getByText('最后一天', { exact: true })).toHaveCount(0)
  await editDialog.getByRole('button', { name: '保存', exact: true }).click()
  await expect(editDialog).toHaveCount(0)
  await expect
    .poll(async () => {
      const cycles = await serverCycles(page)
      return cycles.find((cycle) => cycle.startDate === '2026-12-01')?.endDate
    })
    .toBeNull()
  await expect(
    page.locator('.hd-cycle').filter({ hasText: '12月1日' }),
  ).toContainText('没记哪天走的')

  // 删除后在 5 秒内撤销
  await page.locator('.hd-cycle').filter({ hasText: '12月1日' }).click()
  const deleteDialog = page.getByRole('dialog', { name: '改这一次' })
  await expect(deleteDialog).toBeVisible()
  await deleteDialog.getByRole('button', { name: '删除', exact: true }).click()
  await expect(deleteDialog).toHaveCount(0)
  await expect.poll(async () => (await serverCycles(page)).length).toBe(1)
  await expect(page.locator('.hd-toast')).toContainText('已删除')
  await page.locator('.hd-toast').getByRole('button', { name: '撤销', exact: true }).click()
  await expect.poll(async () => (await serverCycles(page)).length).toBe(2)
  await expect(
    page.locator('.hd-cycle').filter({ hasText: '12月1日' }),
  ).toBeVisible()
})

test('补记和别的日子的日期框：今天能选、明天以后不能选且读屏说得出', async ({
  page,
}, testInfo) => {
  const browserToday = '2026-12-16'
  await prepare(page, testInfo, 12, {
    browserToday,
    cycles: [['2026-12-14', null]],
  })
  await page.goto('/calendar/flower-stats')
  await expect(
    page.getByRole('heading', { name: '统计', level: 1 }),
  ).toBeVisible({ timeout: 15000 })
  await page.getByRole('button', { name: '补记一次', exact: true }).click()
  const add = page.getByRole('dialog', { name: '补记一次' })
  await expect(add).toBeVisible()

  // 补记一次的开始和最后一天都不能选明天以后
  for (const label of ['哪天来的', '最后一天']) {
    await add.getByRole('button', { name: new RegExp(`^${label}：`) }).click()
    const panel = page.getByRole('dialog', { name: '选日期' })
    await expect(panel).toBeVisible()
    await panel.getByRole('button', { name: '下个月' }).click()
    const now = panel.locator('.hd-page[data-at="now"]')
    await expect(
      now.locator(`.hd-day[data-date="${browserToday}"]`),
    ).toBeEnabled()
    const tomorrow = now.locator('.hd-day[data-date="2026-12-17"]')
    await expect(tomorrow).toBeDisabled()
    await expect(tomorrow).toHaveAttribute('aria-label', /不能选/)
    await panel.getByRole('button', { name: '取消', exact: true }).click()
    await expect(panel).toHaveCount(0)
  }
  await add.getByRole('button', { name: '取消', exact: true }).click()
  await expect(add).toHaveCount(0)

  // 「别的日子」：今天能选、明天以后不能选
  await page.goto('/calendar')
  await expect(
    page.getByRole('button', { name: '切换到花期', exact: true }),
  ).toBeVisible({ timeout: 15000 })
  await enterFlower(page)
  await page.getByRole('button', { name: '月经走了', exact: true }).click()
  const gone = page.getByRole('dialog', { name: '最后一天是哪天？' })
  await expect(gone).toBeVisible()
  await gone.getByRole('radio', { name: '别的日子' }).click()
  await gone.getByRole('button', { name: /^日期：/ }).click()
  const panel = page.getByRole('dialog', { name: '选日期' })
  await expect(panel).toBeVisible()
  const now = panel.locator('.hd-page[data-at="now"]')
  await expect(
    now.locator(`.hd-day[data-date="${browserToday}"]`),
  ).toBeEnabled()
  const tomorrow = now.locator('.hd-day[data-date="2026-12-17"]')
  await expect(tomorrow).toBeDisabled()
  await expect(tomorrow).toHaveAttribute('aria-label', /不能选/)
  await panel.getByRole('button', { name: '取消', exact: true }).click()
  await expect(panel).toHaveCount(0)
})

test('统计：一次都没有时的样子', async ({ page }, testInfo) => {
  await prepare(page, testInfo, 6)
  await page.goto('/calendar/flower-stats')
  await expect(
    page.getByRole('heading', { name: '统计', level: 1 }),
  ).toBeVisible({ timeout: 15000 })
  await expect(page.getByText('还没有记录')).toBeVisible()
  await expect(page.locator('.hd-empty__art')).toBeVisible()
  await expect(page.getByText('记下来的每一次都会列在这里')).toBeVisible()
  await page.getByRole('button', { name: '补记以前的', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '补记一次' })
  await expect(dialog).toBeVisible()
  await dialog.getByRole('button', { name: '取消', exact: true }).click()
  await expect(dialog).toHaveCount(0)
})

test('统计：不规律提示', async ({ page }, testInfo) => {
  await prepare(page, testInfo, 7, {
    browserToday: '2026-03-05',
    cycles: [
      ['2026-01-01', '2026-01-05'],
      ['2026-01-25', '2026-01-29'],
      ['2026-03-01', '2026-03-05'],
    ],
  })
  await page.goto('/calendar/flower-stats')
  await expect(
    page.getByRole('heading', { name: '统计', level: 1 }),
  ).toBeVisible({ timeout: 15000 })
  await expect(page.getByText('周期不规律，预测可能不准确')).toBeVisible()
  const nums = page.locator('.hd-nums')
  await expect(nums).toContainText('按最近 2 段算，最短 24 天，最长 35 天')
})

test('断网时花期设置不能改', async ({ page }, testInfo) => {
  await prepare(page, testInfo, 8)
  await openFlowerSettings(page)
  await page.context().setOffline(true)
  await expect(
    page.getByText('网络已断开，暂时不能修改').first(),
  ).toBeVisible()
  await expect(flowerSwitch(page, '用花期')).toBeDisabled()
  await expect(flowerSwitch(page, '心情')).toBeDisabled()
  await expect(
    page.getByRole('button', { name: '多久来一次，多一天' }),
  ).toBeDisabled()
  await expect(
    page
      .getByRole('radiogroup', { name: '流量的把手' })
      .getByRole('radio', { name: '小云', exact: true }),
  ).toBeDisabled()
  await page.context().setOffline(false)
  const prefs = await serverPrefs(page)
  expect(prefs.period_items).toMatchObject(DEFAULT_PERIOD_ITEMS)
})

test('断网时统计只能看不能点', async ({ page }, testInfo) => {
  await prepare(page, testInfo, 11, {
    cycles: [['2026-12-01', '2026-12-05']],
  })
  await page.goto('/calendar/flower-stats')
  await expect(
    page.getByRole('heading', { name: '统计', level: 1 }),
  ).toBeVisible({ timeout: 15000 })
  await expect(page.locator('.hd-cycle')).toHaveCount(1)
  await page.context().setOffline(true)
  await expect(
    page.getByText('网络已断开，暂时不能修改').first(),
  ).toBeVisible()
  await expect(page.getByRole('button', { name: '补记一次' })).toBeDisabled()
  await expect(page.locator('.hd-cycle')).toBeDisabled()
  await expect(page.locator('.hd-cycle')).toContainText('12月1日')
  await page.context().setOffline(false)
})

test('花期设置和统计：320、412 宽和 125% 字号不横向滚动', async ({
  page,
}, testInfo) => {
  await prepare(page, testInfo, 9, {
    cycles: [
      ['2026-11-01', '2026-11-05'],
      ['2026-11-29', '2026-12-03'],
    ],
  })
  for (const width of [320, 412]) {
    await page.setViewportSize({ width, height: 780 })
    await page.goto('/settings/flower')
    await expect(
      page.getByRole('heading', { name: '花期', level: 1 }),
    ).toBeVisible({ timeout: 15000 })
    await expect(flowerSwitch(page, '用花期')).toBeVisible()
    await page.evaluate(() => {
      document.documentElement.style.fontSize = '125%'
    })
    await page.waitForTimeout(60)
    await expectNoOverflow(page)

    await page.goto('/calendar/flower-stats')
    await expect(
      page.getByRole('heading', { name: '统计', level: 1 }),
    ).toBeVisible({ timeout: 15000 })
    await page.evaluate(() => {
      document.documentElement.style.fontSize = '125%'
    })
    await page.waitForTimeout(60)
    await expectNoOverflow(page)
    await page.getByRole('button', { name: '补记一次', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: '补记一次' })
    await expect(dialog).toBeVisible()
    await expectNoOverflow(page)
    await dialog.getByRole('button', { name: '取消', exact: true }).click()
  }
})

test('没点进花期页面时没有 /api/period 请求', async ({ page }, testInfo) => {
  await prepare(page, testInfo, 10)
  const periodRequests: string[] = []
  page.on('request', (request) => {
    const url = new URL(request.url())
    if (url.pathname.startsWith('/api/period')) {
      periodRequests.push(url.pathname)
    }
  })
  await page.goto('/')
  await expect(
    page.getByRole('heading', { name: '今天', level: 1 }),
  ).toBeVisible({ timeout: 15000 })
  await page.goto('/me')
  await expect(
    page.getByRole('heading', { name: '我的', level: 1 }),
  ).toBeVisible({ timeout: 15000 })
  await openFlowerSettings(page)
  await page.waitForTimeout(150)
  expect(periodRequests).toEqual([])
  await page.goto('/calendar/flower-stats')
  await expect(
    page.getByRole('heading', { name: '统计', level: 1 }),
  ).toBeVisible({ timeout: 15000 })
  await expect
    .poll(() => periodRequests.includes('/api/period'))
    .toBe(true)
})

test('三个弹窗：月经来了的各种选择', async ({ page }) => {
  await page.clock.install({
    time: new Date('2026-12-16T09:00:00+08:00'),
  })
  await gotoDesign(page)
  const section = page.locator('[data-showcase="period-log"]')
  await section.scrollIntoViewIfNeeded()
  await section.getByRole('button', { name: '打开月经来了' }).click()
  const dialog = page.getByRole('dialog', { name: '哪天来的？' })
  await expect(dialog).toBeVisible()
  await expect(dialog.getByRole('radio', { name: '今天' })).toBeVisible()
  await expect(dialog.getByRole('radio', { name: '昨天' })).toBeVisible()
  await expect(dialog.getByRole('radio', { name: '前天' })).toBeVisible()
  await expect(dialog.getByRole('radio', { name: '别的日子' })).toBeVisible()
  await expect(dialog).toContainText('离上次开始 8 天')
  await dialog.getByRole('button', { name: '记下来', exact: true }).click()
  const ask = page.getByRole('dialog', { name: '是不是点错了？' })
  await expect(ask).toBeVisible()
  await expect(ask).toContainText('离上次开始（12月8日）才 8 天。')
  await expect(ask.getByRole('button', { name: '上次还没走完，接着记' })).toBeVisible()
  await expect(ask.getByRole('button', { name: '没点错，是新的一次' })).toBeVisible()
  await expect(ask.getByRole('button', { name: '点错了，不记' })).toBeVisible()
  await ask.getByRole('button', { name: '点错了，不记' }).click()
  await expect(ask).toHaveCount(0)
  await expect(section.getByText(/记下来了|接着上次记了/)).toHaveCount(0)

  // 别的日子：不能选明天以后，不能和已有的一次重叠
  await section.getByRole('button', { name: '打开月经来了' }).click()
  await dialog.getByRole('radio', { name: '别的日子' }).click()
  await dialog.getByRole('button', { name: /^日期：/ }).click()
  const futurePanel = page.getByRole('dialog', { name: '选日期' })
  const futureDay = futurePanel.locator(
    'button.hd-day[data-date="2026-12-17"]',
  )
  await expect(futureDay).toBeDisabled()
  await expect(futureDay).toHaveAttribute('aria-label', /不能选/)
  await futurePanel.getByRole('button', { name: '取消', exact: true }).click()
  await expect(futurePanel).toHaveCount(0)
  await setDateField(page, dialog, '日期', '2026-12-09')
  await dialog.getByRole('button', { name: '记下来', exact: true }).click()
  await expect(dialog.getByText(OVERLAP_MESSAGE)).toBeVisible()
  await dialog.getByRole('button', { name: '取消', exact: true }).click()
  await expect(dialog).toHaveCount(0)

  await section.getByRole('button', { name: '打开月经来了' }).click()
  await dialog.getByRole('button', { name: '记下来', exact: true }).click()
  await ask.getByRole('button', { name: '上次还没走完，接着记' }).click()
  await expect(ask).toHaveCount(0)
  await expect(section.getByText('接着上次记了 2026-12-08')).toBeVisible()

  await section.getByRole('button', { name: '打开月经来了' }).click()
  await dialog.getByRole('button', { name: '记下来', exact: true }).click()
  await ask.getByRole('button', { name: '没点错，是新的一次' }).click()
  await expect(ask).toHaveCount(0)
  await expect(section.getByText('记下来了 2026-12-16')).toBeVisible()
})

test('三个弹窗：月经走了和改这一次的各种选择', async ({ page }) => {
  await page.clock.install({
    time: new Date('2026-12-16T09:00:00+08:00'),
  })
  await gotoDesign(page)
  const section = page.locator('[data-showcase="period-log"]')
  await section.scrollIntoViewIfNeeded()

  // 月经走了
  await section.getByRole('button', { name: '打开月经走了' }).click()
  const gone = page.getByRole('dialog', { name: '最后一天是哪天？' })
  await expect(gone).toBeVisible()
  await expect(gone).toContainText('12月14日 到 12月16日，一共 3 天')
  await gone.getByRole('radio', { name: '别的日子' }).click()
  await setDateField(page, gone, '日期', '2026-12-13')
  await gone.getByRole('button', { name: '记下来', exact: true }).click()
  await expect(gone.getByText('不能早于开始那天（12月14日）')).toBeVisible()
  await gone.getByRole('button', { name: /^日期：/ }).click()
  const futurePanel = page.getByRole('dialog', { name: '选日期' })
  const futureDay = futurePanel.locator(
    'button.hd-day[data-date="2026-12-17"]',
  )
  await expect(futureDay).toBeDisabled()
  await expect(futureDay).toHaveAttribute('aria-label', /不能选/)
  await futurePanel.getByRole('button', { name: '取消', exact: true }).click()
  await expect(futurePanel).toHaveCount(0)
  await setDateField(page, gone, '日期', '2026-12-15')
  await gone.getByRole('button', { name: '记下来', exact: true }).click()
  await expect(gone).toHaveCount(0)
  await expect(section.getByText('走了 2026-12-15')).toBeVisible()

  // 补记一次：没改直接关不问；改了没存要问
  await section.getByRole('button', { name: '打开补记一次' }).click()
  const add = page.getByRole('dialog', { name: '补记一次' })
  await expect(add).toBeVisible()
  await expect(add).toContainText('一共 5 天')
  await add.getByRole('button', { name: '取消', exact: true }).click()
  await expect(add).toHaveCount(0)

  await section.getByRole('button', { name: '打开补记一次' }).click()
  await add.getByRole('switch', { name: '不记得哪天走的' }).click()
  await expect(add.getByText('最后一天', { exact: true })).toHaveCount(0)
  await add.getByRole('button', { name: '取消', exact: true }).click()
  const leaveAdd = page.getByRole('dialog', { name: '写的不要了？' })
  await expect(leaveAdd).toBeVisible()
  await leaveAdd.getByRole('button', { name: '接着写', exact: true }).click()
  await expect(leaveAdd).toHaveCount(0)
  await expect(add).toBeVisible()
  await add.getByRole('button', { name: '取消', exact: true }).click()
  await expect(leaveAdd).toBeVisible()
  await leaveAdd.getByRole('button', { name: '不要了', exact: true }).click()
  await expect(add).toHaveCount(0)

  // 重叠被拦；隔不到 10 天先问「填对了吗？」
  await section.getByRole('button', { name: '打开补记一次' }).click()
  await setDateField(page, add, '哪天来的', '2026-11-21')
  await setDateField(page, add, '最后一天', '2026-11-23')
  await add.getByRole('button', { name: '保存', exact: true }).click()
  await expect(add.getByText(OVERLAP_MESSAGE)).toBeVisible()
  await setDateField(page, add, '哪天来的', '2026-12-01')
  await setDateField(page, add, '最后一天', '2026-12-03')
  await add.getByRole('button', { name: '保存', exact: true }).click()
  await expect(add).toContainText('和 12月8日 那次只隔 7 天，填对了吗？')
  await expect(add.getByRole('button', { name: '没填错，保存', exact: true })).toBeVisible()
  await add.getByRole('button', { name: '没填错，保存', exact: true }).click()
  await expect(add).toHaveCount(0)
  await expect(section.getByText('记下来了 2026-12-01')).toBeVisible()

  // 改这一次：改日期、删除
  await section.getByRole('button', { name: '打开改一次' }).click()
  const edit = page.getByRole('dialog', { name: '改这一次' })
  await expect(edit).toBeVisible()
  await expect(edit).toContainText('一共 3 天')
  await setDateField(page, edit, '最后一天', '2026-12-11')
  await expect(edit).toContainText('一共 4 天')
  await edit.getByRole('button', { name: '保存', exact: true }).click()
  await expect(edit).toContainText('和 12月1日 那次只隔 7 天，填对了吗？')
  await edit.getByRole('button', { name: '没填错，保存', exact: true }).click()
  await expect(edit).toHaveCount(0)
  await expect(section.getByText('改好了 2026-12-08')).toBeVisible()

  await section.getByRole('button', { name: '打开改一次' }).click()
  await edit.getByRole('button', { name: '删除', exact: true }).click()
  await expect(edit).toHaveCount(0)
  await expect(section.getByText('已删除')).toBeVisible()
})
