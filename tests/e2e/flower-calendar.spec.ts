/// <reference lib="dom" />
import { expect, test } from '@playwright/test'
import type { Locator, Page, TestInfo } from '@playwright/test'
import {
  DEFAULT_EFFECTS,
  DEFAULT_NOTIFY,
  DEFAULT_PERIOD_ITEMS,
  DEFAULT_THEME,
} from '../../shared/schemas/index.ts'
import {
  addDays,
  parseDateParts,
  weekdayIndexMonday,
} from '../../shared/logic/dateTime.ts'
import { accountAt, type E2eUser } from './accounts.ts'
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

const WEEKDAYS = '一二三四五六日'

function monthDay(date: string, today: string): string {
  const parts = parseDateParts(date)!
  const now = parseDateParts(today)!
  return `${parts.year === now.year ? '' : `${parts.year}年`}${parts.month}月${parts.day}日`
}

function weekday(date: string): string {
  return `周${WEEKDAYS[weekdayIndexMonday(date)]}`
}

function daysBetween(later: string, earlier: string): number {
  const a = parseDateParts(later)!
  const b = parseDateParts(earlier)!
  return Math.round(
    (Date.UTC(a.year, a.month - 1, a.day) -
      Date.UTC(b.year, b.month - 1, b.day)) /
      86_400_000,
  )
}

async function apiOrigin(page: Page): Promise<string> {
  const res = await page.request.get('/api/setup/status')
  expect(res.ok()).toBe(true)
  return new URL(res.url()).origin
}

async function loginApi(
  page: Page,
  origin: string,
  user: PeriodUser,
): Promise<void> {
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
        showPeriodDots: true,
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
      data: { id: crypto.randomUUID(), startDate, endDate, today },
    })
    expect(res.status(), await res.text()).toBe(201)
  }
}

async function seedLog(
  page: Page,
  origin: string,
  date: string,
  flow: 'none' | 'light' | 'medium' | 'heavy',
  serverToday = shanghaiToday(),
): Promise<void> {
  const res = await page.request.patch(
    `${origin}/api/period/logs/${date}`,
    {
      headers: { origin },
      data: { flow, today: serverToday },
    },
  )
  expect(res.ok(), await res.text()).toBe(true)
}

async function prepare(
  page: Page,
  testInfo: TestInfo,
  slot: number,
  options: {
    browserToday?: string
    time?: string
    cycles?: Array<[string, string | null]>
    periodItems?: Partial<typeof DEFAULT_PERIOD_ITEMS>
    reducedMotion?: boolean
  } = {},
): Promise<{ origin: string; serverToday: string }> {
  const serverToday = shanghaiToday()
  const browserToday = options.browserToday ?? serverToday
  if (options.reducedMotion !== false) {
    await page.emulateMedia({ reducedMotion: 'reduce' })
  }
  await page.clock.install({
    time: new Date(
      options.time ?? `${browserToday}T09:00:00+08:00`,
    ),
  })
  const origin = await apiOrigin(page)
  const user = accountAt(testInfo, 'categoryUsers', slot)
  await loginApi(page, origin, user)
  await resetPrefs(page, origin, options.periodItems ? { periodItems: options.periodItems } : {})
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

async function gotoCalendar(page: Page): Promise<void> {
  await page.goto('/calendar')
  await expect(
    page.getByRole('button', { name: '切换到花期', exact: true }),
  ).toBeVisible({ timeout: 15000 })
}

async function enterFlower(page: Page): Promise<void> {
  await page.getByRole('button', { name: '切换到花期', exact: true }).click()
  await expect(page.locator('.hd-flowerpage')).toBeVisible({ timeout: 15000 })
}

function nowPage(page: Page): Locator {
  return page.locator('.hd-page[data-at="now"]')
}

function prevPage(page: Page): Locator {
  return page.locator('.hd-page[data-at="prev"]')
}

function nextPage(page: Page): Locator {
  return page.locator('.hd-page[data-at="next"]')
}

function cellIn(root: Locator, date: string): Locator {
  return root.locator(`.hd-cell[data-date="${date}"]`)
}

async function clickLeverAt(page: Page, ratio: number): Promise<void> {
  const slider = page.getByRole('slider', { name: /流量$/ })
  await slider.scrollIntoViewIfNeeded()
  const box = await slider.boundingBox()
  if (!box) throw new Error('找不到流量拨杆')
  await page.mouse.click(
    box.x + 20 + ratio * (box.width - 40),
    box.y + box.height / 2,
  )
}

async function expectNoOverflow(page: Page): Promise<void> {
  const metrics = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
    bodyScrollWidth: document.body.scrollWidth,
  }))
  expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.clientWidth + 1)
  expect(metrics.bodyScrollWidth).toBeLessThanOrEqual(
    metrics.clientWidth + 1,
  )
}

test('第一次填三样：失败保留、再点不存两条、成功后预测出来', async ({
  page,
}, testInfo) => {
  const { serverToday } = await prepare(page, testInfo, 51)
  const start = addDays(serverToday, -10)
  const end = addDays(start, 5)
  const nextStart = addDays(start, 30)
  const nextLabel = monthDay(nextStart, serverToday)
  const countdown = daysBetween(nextStart, serverToday)
  await gotoCalendar(page)
  let failCycle = 1
  let failPrefs = 1
  await page.route('**/api/period/cycles', async (route) => {
    if (route.request().method() === 'POST' && failCycle > 0) {
      failCycle -= 1
      await route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: '{"error":{"code":"ERROR","message":"服务器开小差了"}}',
      })
      return
    }
    await route.continue()
  })
  await page.route('**/api/prefs', async (route) => {
    if (route.request().method() === 'PATCH' && failPrefs > 0) {
      failPrefs -= 1
      await route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: '{"error":{"code":"ERROR","message":"服务器开小差了"}}',
      })
      return
    }
    await route.continue()
  })

  await enterFlower(page)
  const setup = page.locator('.hd-status[data-setup]')
  await expect(setup).toBeVisible()
  await expect(page.getByText('先填三样，马上就能预测')).toBeVisible()
  await setDateField(
    page,
    page.locator('.hd-flowerpage'),
    '最近一次哪天来的',
    start,
  )
  await page.getByRole('button', { name: '一般多久来一次，多一天' }).click()
  await page.getByRole('button', { name: '一般多久来一次，多一天' }).click()
  await page.getByRole('button', { name: '一次来几天，多一天' }).click()
  await expect(setup).toContainText(
    `预计下次 ${nextLabel} ${weekday(nextStart)}来`,
  )
  await expect(page.getByRole('button', { name: '填好了', exact: true })).toBeEnabled()

  // 第一次：周期没存上，填的还留着，提示没存上
  await page.getByRole('button', { name: '填好了', exact: true }).click()
  await expect(setup.locator('.hd-field__error')).toContainText('没存上')
  await expect(setup).toBeVisible()
  expect((await serverCycles(page)).length).toBe(0)

  // 第二次：周期存上了，两个天数没存上：还是留着，再点一次不会多出一条周期
  await page.getByRole('button', { name: '填好了', exact: true }).click()
  await expect(setup.locator('.hd-field__error')).toContainText('没存上', {
    timeout: 5000,
  })
  await expect(setup).toBeVisible()
  await expect.poll(async () => (await serverCycles(page)).length).toBe(1)

  // 第三次：补齐两个天数，换成平常的状态卡
  await page.getByRole('button', { name: '填好了', exact: true }).click()
  await expect(setup).toHaveCount(0, { timeout: 5000 })
  await expect(page.locator('.hd-status')).toContainText(
    `距下次约 ${countdown} 天`,
  )
  await expect(page.getByText('先按你填的 30 天估，下次来了会更准')).toBeVisible()
  const cycles = await serverCycles(page)
  expect(cycles).toHaveLength(1)
  expect(cycles[0]).toMatchObject({
    startDate: start,
    endDate: end,
  })
  await waitServerPrefs(page, {
    period_items: { usualCycleDays: 30, usualPeriodDays: 6 },
  })
  // 预计 6 天，在藏着的下个月里也画好了
  for (let offset = 0; offset < 6; offset += 1) {
    await expect(
      cellIn(nextPage(page), addDays(nextStart, offset)),
    ).toHaveAttribute('data-period', 'predicted')
  }
})

test('先不填、经期外记流量问是来了吗、来了撤销走了', async ({
  page,
}, testInfo) => {
  const { serverToday } = await prepare(page, testInfo, 52)
  await gotoCalendar(page)
  await enterFlower(page)

  const setup = page.locator('.hd-status[data-setup]')
  await expect(setup).toBeVisible()
  await page.getByRole('button', { name: '先不填', exact: true }).click()
  await expect(page.getByText('还没记过')).toBeVisible()
  await expect(
    page.getByRole('button', { name: '填上次的，先预测', exact: true }),
  ).toBeVisible()
  await page
    .getByRole('button', { name: '填上次的，先预测', exact: true })
    .click()
  await expect(setup).toBeVisible()
  await page.getByRole('button', { name: '先不填', exact: true }).click()

  // 经期外记了流量问「是来了吗？」，点了打开弹窗并把日期放在今天
  await clickLeverAt(page, 2 / 3)
  const ask = page.locator('.hd-log__ask')
  await expect(ask).toContainText('这天不在经期里，是来了吗？')
  await ask.getByRole('button', { name: '月经来了' }).click()
  const came = page.getByRole('dialog', { name: '哪天来的？' })
  await expect(came).toBeVisible()
  await expect(came.getByRole('radio', { name: '今天' })).toBeChecked()
  await came.getByRole('button', { name: '记下来', exact: true }).click()
  await expect(came).toHaveCount(0)
  await expect.poll(async () => (await serverCycles(page)).length).toBe(1)
  const toast = page.locator('.hd-toast')
  await expect(toast).toContainText('记下来了')
  await toast.getByRole('button', { name: '撤销', exact: true }).click()
  await expect.poll(async () => (await serverCycles(page)).length).toBe(0)

  // 再来一次，然后月经走了
  await page
    .locator('.hd-status')
    .getByRole('button', { name: '月经来了', exact: true })
    .click()
  await expect(came).toBeVisible()
  await came.getByRole('button', { name: '记下来', exact: true }).click()
  await expect.poll(async () => (await serverCycles(page)).length).toBe(1)
  await page
    .locator('.hd-status')
    .getByRole('button', { name: '月经走了', exact: true })
    .click()
  const gone = page.getByRole('dialog', { name: '最后一天是哪天？' })
  await expect(gone).toBeVisible()
  await gone.getByRole('button', { name: '记下来', exact: true }).click()
  await expect(gone).toHaveCount(0)
  await expect
    .poll(async () => (await serverCycles(page))[0]?.endDate)
    .toBe(serverToday)
  await expect(page.locator('.hd-status')).toContainText('经期第 1 天')
})

test('第 11 天起三个按钮、还没走当天不再问、过零点再问和备注存回原来那天', async ({
  page,
}, testInfo) => {
  // 用服务器今天的前一天做浏览器今天，过零点后的新一天仍在服务器接受的范围内
  const serverToday = shanghaiToday()
  const baseToday = addDays(serverToday, -1)
  const start = addDays(baseToday, -10)
  const { origin, serverToday: preparedToday } = await prepare(page, testInfo, 53, {
    browserToday: baseToday,
    time: `${baseToday}T23:59:00+08:00`,
    cycles: [[start, null]],
  })
  await gotoCalendar(page)
  await enterFlower(page)

  const status = page.locator('.hd-status')
  await expect(status).toContainText('第 11 天了，走了吗？')
  await expect(status).toContainText('日历上先涂到第 10 天')
  await expect(status.getByRole('button', { name: '月经走了' })).toBeVisible()
  await expect(status.getByRole('button', { name: '还没走' })).toBeVisible()
  await expect(status.getByRole('button', { name: '又来了' })).toBeVisible()
  await expect(cellIn(nowPage(page), start)).toHaveAttribute(
    'data-period',
    'recorded',
  )
  await expect(cellIn(nowPage(page), addDays(start, 9))).toHaveAttribute(
    'data-period',
    'recorded',
  )
  await expect(cellIn(nowPage(page), baseToday)).not.toHaveAttribute(
    'data-period',
  )

  // 还没走：当天不再问，刷新后同一天也不问
  await status.getByRole('button', { name: '还没走', exact: true }).click()
  await expect(status).toContainText('经期第 11 天')
  await expect(status.getByRole('button', { name: '还没走' })).toHaveCount(0)
  await page.reload()
  await gotoCalendar(page)
  await enterFlower(page)
  await expect(status).toContainText('经期第 11 天')
  await expect(status.getByRole('button', { name: '还没走' })).toHaveCount(0)

  // 过零点：备注存到原来那天，换成新的一天再问
  const note = page.locator('.hd-below').getByRole('textbox', {
    name: /备注$/,
  })
  await note.fill('旧的一天')
  await expect(note).toHaveValue('旧的一天')
  await page.clock.fastForward('00:02:00')
  await expect(page.locator('.hd-rechead')).toContainText(
    monthDay(addDays(baseToday, 1), baseToday),
  )
  await expect(
    page.locator('.hd-below').getByRole('textbox', { name: /备注$/ }),
  ).toHaveValue('')
  await expect(page.locator('.hd-status')).toContainText('第 12 天了，走了吗？')
  await expect
    .poll(async () => {
      const res = await page.request.get(
        `${origin}/api/period/logs?from=${baseToday}&to=${baseToday}`,
      )
      const body = (await res.json()) as {
        logs: Array<{ date: string; note: string | null }>
      }
      return body.logs.find((log) => log.date === baseToday)?.note ?? null
    })
    .toBe('旧的一天')
  expect(preparedToday).toBe(serverToday)
})

test('不规律、不足 3 个周期和 P1：不显示估算只显示提示', async ({
  page,
}, testInfo) => {
  const { origin } = await prepare(page, testInfo, 54, {
    browserToday: '2026-05-20',
    cycles: [['2026-05-10', '2026-05-14']],
  })
  const serverToday = shanghaiToday()

  // P1：一次记录按默认 28 天估，不显示易孕期和免责声明
  await gotoCalendar(page)
  await enterFlower(page)
  await expect(page.locator('.hd-status')).toContainText('距下次约 18 天')
  await expect(page.getByText('只记过一次，先按 28 天估')).toBeVisible()
  await expect(page.locator('.hd-legend')).toContainText(
    '记录满 3 个周期后显示估算',
  )
  await expect(page.locator('.hd-cell[data-fertile]')).toHaveCount(0)
  await expect(page.getByText(/易孕期和排卵日按历史周期估算/)).toHaveCount(0)
  await expect(cellIn(nextPage(page), '2026-06-07')).toHaveAttribute(
    'data-period',
    'predicted',
  )

  // 不足 3 个完整周期：有预测，还是不给估算
  await seedCycles(
    page,
    origin,
    [
      ['2026-03-01', '2026-03-05'],
      ['2026-03-29', '2026-04-02'],
      ['2026-04-27', '2026-05-01'],
    ],
    serverToday,
  )
  await page.reload()
  await gotoCalendar(page)
  await enterFlower(page)
  await expect(page.locator('.hd-legend')).toContainText(
    '记录满 3 个周期后显示估算',
  )
  await expect(page.locator('.hd-cell[data-fertile]')).toHaveCount(0)
  await expect(cellIn(nowPage(page), '2026-05-26')).toHaveAttribute(
    'data-period',
    'predicted',
  )

  // 不规律：alert 图标 + 周期不规律
  await seedCycles(
    page,
    origin,
    [
      ['2026-02-28', '2026-03-04'],
      ['2026-03-22', '2026-03-26'],
      ['2026-04-28', '2026-05-02'],
    ],
    serverToday,
  )
  await page.reload()
  await gotoCalendar(page)
  await enterFlower(page)
  await expect(
    page.getByText('周期不规律，预测可能不准确'),
  ).toBeVisible()
  await expect(page.locator('.hd-warnline')).toContainText(
    '周期不规律，预测可能不准确',
  )
})

test('P9 月历涂色：经期、流量圆点、预计虚线、易孕期、排卵日和免责声明', async ({
  page,
}, testInfo) => {
  const { origin } = await prepare(page, testInfo, 55, {
    browserToday: '2026-10-01',
    cycles: [
      ['2026-04-12', '2026-04-16'],
      ['2026-05-10', '2026-05-14'],
      ['2026-06-08', '2026-06-12'],
      ['2026-08-30', '2026-09-03'],
      ['2026-09-27', '2026-10-01'],
    ],
  })
  const serverToday = shanghaiToday()
  await seedLog(page, origin, '2026-09-27', 'light', serverToday)
  await seedLog(page, origin, '2026-09-28', 'medium', serverToday)
  await seedLog(page, origin, '2026-09-29', 'heavy', serverToday)
  await seedLog(page, origin, '2026-09-30', 'none', serverToday)
  await seedLog(page, origin, '2026-10-01', 'light', serverToday)

  await gotoCalendar(page)
  await enterFlower(page)
  await expect(page.locator('.hd-flowerpage')).toBeVisible()
  // 当前月：10 月 1 日是经期，25–29 日是预计
  await expect(cellIn(nowPage(page), '2026-10-01')).toHaveAttribute(
    'data-period',
    'recorded',
  )
  for (const day of [25, 26, 27, 28, 29]) {
    await expect(
      cellIn(nowPage(page), `2026-10-${String(day).padStart(2, '0')}`),
    ).toHaveAttribute('data-period', 'predicted')
  }
  await expect(cellIn(nowPage(page), '2026-10-24')).not.toHaveAttribute(
    'data-period',
  )
  await expect(cellIn(nowPage(page), '2026-10-30')).not.toHaveAttribute(
    'data-period',
  )
  await expect(nowPage(page).locator('.hd-hl__dash').first()).toBeVisible()
  // 易孕期 6–12，排卵日 11
  for (const day of [6, 7, 8, 9, 10, 11, 12]) {
    await expect(
      cellIn(nowPage(page), `2026-10-${String(day).padStart(2, '0')}`),
    ).toHaveAttribute('data-fertile', '')
  }
  await expect(cellIn(nowPage(page), '2026-10-05')).not.toHaveAttribute(
    'data-fertile',
  )
  await expect(cellIn(nowPage(page), '2026-10-13')).not.toHaveAttribute(
    'data-fertile',
  )
  await expect(
    cellIn(nowPage(page), '2026-10-11').locator(
      '.hd-cell__marks i[data-ovulation]',
    ),
  ).toHaveCount(1)
  await expect(
    nowPage(page).locator('.hd-cell__marks i[data-ovulation]'),
  ).toHaveCount(1)
  // 隐藏的上个月里，经期和流量圆点也画好了；跨周两段
  for (const date of [
    '2026-09-27',
    '2026-09-28',
    '2026-09-29',
    '2026-09-30',
  ]) {
    await expect(cellIn(prevPage(page), date)).toHaveAttribute(
      'data-period',
      'recorded',
    )
  }
  await expect(
    cellIn(nowPage(page), '2026-10-01').locator('.hd-cell__marks i'),
  ).toHaveCount(1)
  const recordedSegments = await prevPage(page)
    .locator('.hd-hl[data-ink="period"]')
    .evaluateAll((elements) =>
      elements.map((element) => ({
        from: element.style.getPropertyValue('--hd-from'),
        days: element.style.getPropertyValue('--hd-days'),
      })),
    )
  expect(recordedSegments).toEqual([
    { from: '1', days: '3' },
    { from: '6', days: '1' },
    { from: '0', days: '3' },
  ])
  // 图例和免责声明
  const legend = page.locator('.hd-legend')
  for (const name of ['经期', '预计', '易孕期（估算）', '排卵日（估算）']) {
    await expect(legend.getByText(name, { exact: true })).toBeVisible()
  }
  await expect(
    page.getByText(
      '易孕期和排卵日按历史周期估算，仅供参考，不能用于避孕或备孕判断。',
    ),
  ).toBeVisible()

  // 换到 9 月才取 9 月的每日记录，取到后圆点补上；之前先靠周期把经期画好
  await page
    .getByRole('button', { name: '看 2026 年的年历', exact: true })
    .click()
  await expect(page.locator('.hd-mini[data-ym="2026-9"]')).toBeVisible()
  await page.locator('.hd-mini[data-ym="2026-9"]').click()
  await expect(page.locator('.hd-topbar__titles h1')).toContainText('9月', {
    timeout: 5000,
  })
  await expect(
    cellIn(nowPage(page), '2026-09-27').locator('.hd-cell__marks i'),
  ).toHaveCount(1)
  await expect(
    cellIn(nowPage(page), '2026-09-28').locator('.hd-cell__marks i'),
  ).toHaveCount(2)
  await expect(
    cellIn(nowPage(page), '2026-09-29').locator('.hd-cell__marks i'),
  ).toHaveCount(3)
  await expect(
    cellIn(nowPage(page), '2026-09-30').locator('.hd-cell__marks i'),
  ).toHaveCount(0)
})

test('跨周跨月跨年涂色、点标题换月后颜色已经在、点今天回本月', async ({
  page,
}, testInfo) => {
  await prepare(page, testInfo, 56, {
    browserToday: '2026-01-10',
    cycles: [['2025-12-26', '2026-01-04']],
  })
  await gotoCalendar(page)
  await enterFlower(page)
  await expect(page.locator('.hd-topbar__titles h1')).toContainText('1月')
  await expect(page.locator('h1 .hd-flowertitle')).toHaveText('· 花期')
  for (const date of [
    '2025-12-26',
    '2025-12-27',
    '2025-12-28',
    '2025-12-29',
    '2025-12-30',
    '2025-12-31',
  ]) {
    await expect(cellIn(prevPage(page), date)).toHaveAttribute(
      'data-period',
      'recorded',
    )
  }
  for (const date of [
    '2026-01-01',
    '2026-01-02',
    '2026-01-03',
    '2026-01-04',
  ]) {
    await expect(cellIn(nowPage(page), date)).toHaveAttribute(
      'data-period',
      'recorded',
    )
  }
  const cross = await prevPage(page)
    .locator('.hd-hl[data-ink="period"]')
    .evaluateAll((elements) =>
      elements.map((element) => ({
        from: element.style.getPropertyValue('--hd-from'),
        days: element.style.getPropertyValue('--hd-days'),
      })),
    )
  expect(cross).toEqual([
    { from: '4', days: '3' },
    { from: '0', days: '3' },
  ])

  // 点年份进年历，选 2026 年 2 月；翻过去之前，藏着的 1 月已经涂好了
  await page
    .getByRole('button', { name: '看 2026 年的年历', exact: true })
    .click()
  await expect(page.locator('.hd-mini[data-ym="2026-2"]')).toBeVisible()
  await page.locator('.hd-mini[data-ym="2026-2"]').click()
  await expect(page.locator('.hd-topbar__titles h1')).toContainText('2月', {
    timeout: 5000,
  })
  await expect(cellIn(prevPage(page), '2026-01-04')).toHaveAttribute(
    'data-period',
    'recorded',
  )
  await expect(cellIn(prevPage(page), '2026-01-01')).toHaveAttribute(
    'data-period',
    'recorded',
  )
  await expect(cellIn(nowPage(page), '2026-02-01')).toHaveAttribute(
    'data-period',
    'predicted',
  )
  await expect(cellIn(nowPage(page), '2026-02-10')).not.toHaveAttribute(
    'data-period',
  )

  // 点今天回 1 月
  await page.getByRole('button', { name: '今天', exact: true }).click()
  await expect(page.locator('.hd-topbar__titles h1')).toContainText('1月', {
    timeout: 5000,
  })
  await expect(cellIn(nowPage(page), '2026-01-04')).toHaveAttribute(
    'data-period',
    'recorded',
  )
  await expect(cellIn(prevPage(page), '2025-12-31')).toHaveAttribute(
    'data-period',
    'recorded',
  )
})

test('切换动画、减少动态效果、返回键、连切 10 次只退一次、三个按钮位置一致', async ({
  page,
}, testInfo) => {
  await prepare(page, testInfo, 57, {
    browserToday: '2026-12-24',
    reducedMotion: false,
  })
  await gotoCalendar(page)
  const tools = page.locator('.hd-topbar__tools button')
  await expect(tools).toHaveCount(3)
  const normalBoxes = await tools.evaluateAll((elements) =>
    elements.map((element) => {
      const rect = element.getBoundingClientRect()
      return { x: rect.x, y: rect.y, width: rect.width, height: rect.height }
    }),
  )

  await enterFlower(page)
  await expect(page.getByText('已切换到花期模式')).toHaveCount(1)
  await expect(tools).toHaveCount(3)
  const flowerBoxes = await tools.evaluateAll((elements) =>
    elements.map((element) => {
      const rect = element.getBoundingClientRect()
      return { x: rect.x, y: rect.y, width: rect.width, height: rect.height }
    }),
  )
  for (let index = 0; index < 3; index += 1) {
    expect(flowerBoxes[index]!.x).toBeCloseTo(normalBoxes[index]!.x, 0)
    expect(flowerBoxes[index]!.y).toBeCloseTo(normalBoxes[index]!.y, 0)
    expect(flowerBoxes[index]!.width).toBeCloseTo(
      normalBoxes[index]!.width,
      0,
    )
    expect(flowerBoxes[index]!.height).toBeCloseTo(
      normalBoxes[index]!.height,
      0,
    )
  }
  await expect(
    page.getByRole('button', { name: '回到普通日历', exact: true }),
  ).toHaveAttribute('aria-pressed', 'true')
  await expect(
    page.locator('.hd-topbar__tools button[aria-label="统计"]'),
  ).toBeVisible()
  await expect(
    page.getByRole('button', { name: '添加日程', exact: true }),
  ).toHaveCount(0)

  // 系统返回键：花期里先回普通日历，还在日历页
  await page.goBack()
  await expect(page.locator('[data-flower-transition]')).toHaveCount(0, {
    timeout: 8000,
  })
  await expect(page.locator('.hd-flowerpage')).toHaveCount(0)
  await expect(page).toHaveURL(/\/calendar$/)
  await expect(
    page.getByRole('button', { name: '切换到花期', exact: true }),
  ).toBeVisible()
  await expect(page.getByText('已回到普通日历')).toHaveCount(1)

  // 减少动态效果：直接切换，不出现临时元素
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.evaluate(() => {
    const state = window as unknown as { __tempSeen: boolean }
    state.__tempSeen = false
    new MutationObserver(() => {
      if (document.querySelector('[data-flower-transition]')) {
        state.__tempSeen = true
      }
    }).observe(document.body, { childList: true, subtree: true })
  })
  await enterFlower(page)
  await expect(page.locator('[data-flower-transition]')).toHaveCount(0)
  expect(
    await page.evaluate(
      () => (window as unknown as { __tempSeen: boolean }).__tempSeen,
    ),
  ).toBe(false)

  // 来回切 10 次，仍停花期；按一次返回只回普通日历，不多走一步
  for (let index = 0; index < 10; index += 1) {
    const button = page.locator('.hd-topbar__tools .hd-flower-btn')
    await button.click()
    const expected = index % 2 === 0 ? 'false' : 'true'
    await expect(
      page.locator('.hd-topbar__tools .hd-flower-btn'),
    ).toHaveAttribute('aria-pressed', expected)
  }
  await expect(page.locator('.hd-flowerpage')).toBeVisible()
  await page.goBack()
  await expect(page.locator('.hd-flowerpage')).toHaveCount(0)
  await expect(page).toHaveURL(/\/calendar$/)
  await expect(
    page.getByRole('button', { name: '切换到花期', exact: true }),
  ).toBeVisible()
})

test('从统计设置返回还在花期、换标签回普通、关掉用花期没有按钮、没点小花不请求', async ({
  page,
}, testInfo) => {
  await prepare(page, testInfo, 58, { browserToday: '2026-12-24' })
  const periodRequests: string[] = []
  page.on('request', (request) => {
    const url = new URL(request.url())
    if (url.pathname.startsWith('/api/period')) {
      periodRequests.push(url.pathname)
    }
  })
  await gotoCalendar(page)
  // 普通月历上的小花只取周期那一份，不取每日记录
  await expect
    .poll(() => periodRequests.filter((path) => path === '/api/period').length)
    .toBe(1)
  expect(
    periodRequests.filter((path) => path.startsWith('/api/period/logs')),
  ).toEqual([])

  await enterFlower(page)
  await expect
    .poll(() => periodRequests.includes('/api/period'))
    .toBe(true)

  // 从统计返回还在花期
  await page.locator('.hd-topbar__tools button[aria-label="统计"]').click()
  await expect(page).toHaveURL(/\/calendar\/flower-stats$/)
  await expect(
    page.getByRole('heading', { name: '统计', level: 1 }),
  ).toBeVisible({ timeout: 15000 })
  await page.goBack()
  await expect(page).toHaveURL(/\/calendar$/)
  await expect(page.locator('.hd-flowerpage')).toBeVisible()
  await expect(
    page.getByRole('button', { name: '回到普通日历', exact: true }),
  ).toBeVisible()

  // 从设置返回还在花期
  await page.locator('.hd-row').filter({ hasText: '记哪些' }).click()
  await expect(page).toHaveURL(/\/settings\/flower$/)
  await expect(
    page.getByRole('heading', { name: '花期', level: 1 }),
  ).toBeVisible({ timeout: 15000 })
  await page.goBack()
  await expect(page).toHaveURL(/\/calendar$/)
  await expect(page.locator('.hd-flowerpage')).toBeVisible()

  // 换到底部别的标签再回日历：普通模式
  await page
    .getByRole('link', { name: '今天', exact: true })
    .click()
  await expect(
    page.getByRole('heading', { name: '今天', level: 1 }),
  ).toBeVisible({ timeout: 15000 })
  await page.waitForTimeout(150)
  await page
    .getByRole('link', { name: '日历', exact: true })
    .click()
  await expect(page).toHaveURL(/\/calendar$/)
  await expect(page.locator('.hd-flowerpage')).toHaveCount(0)
  await expect(
    page.getByRole('button', { name: '切换到花期', exact: true }),
  ).toBeVisible()

  // 花期里从设置关掉「用花期」，返回就是普通日历，没有小花按钮
  await enterFlower(page)
  await page.locator('.hd-row').filter({ hasText: '记哪些' }).click()
  await expect(page).toHaveURL(/\/settings\/flower$/)
  await expect(
    page.getByRole('heading', { name: '花期', level: 1 }),
  ).toBeVisible({ timeout: 15000 })
  await page.getByRole('switch', { name: '用花期', exact: true }).click()
  await waitServerPrefs(page, { period_items: { enabled: false } })
  await page.goBack()
  await expect(page).toHaveURL(/\/calendar$/)
  await expect(page.locator('.hd-flowerpage')).toHaveCount(0)
  await expect(
    page.getByRole('button', { name: '切换到花期', exact: true }),
  ).toHaveCount(0)
  await expect(
    page.getByRole('button', { name: '添加日程', exact: true }),
  ).toBeVisible()
  await page.reload()
  await expect(
    page.getByRole('button', { name: '添加日程', exact: true }),
  ).toBeVisible({ timeout: 15000 })
  await expect(
    page.getByRole('button', { name: '切换到花期', exact: true }),
  ).toHaveCount(0)
})

test('加载中不显示先填三样、没加载出来重试、断网能看不能点、没存上变回来、宽度字号不横向滚动', async ({
  page,
}, testInfo) => {
  const today = shanghaiToday()
  const { origin } = await prepare(page, testInfo, 59, {
    cycles: [[addDays(today, -10), addDays(today, -6)]],
  })
  let periodMode: 'delay' | 'fail' | 'pass' = 'delay'
  await page.route('**/api/period', async (route) => {
    const path = new URL(route.request().url()).pathname
    if (path !== '/api/period') {
      await route.continue()
      return
    }
    // 普通月历也会取周期给小花；这里只拦进花期以后的那一次
    if ((await page.locator('.hd-flowerpage').count()) === 0) {
      await route.continue()
      return
    }
    if (periodMode === 'delay') {
      periodMode = 'pass'
      await new Promise((resolve) => setTimeout(resolve, 900))
      await route.continue()
      return
    }
    if (periodMode === 'fail') {
      periodMode = 'pass'
      await route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: '{"error":{"code":"ERROR","message":"服务器开小差了"}}',
      })
      return
    }
    await route.continue()
  })

  await gotoCalendar(page)
  await enterFlower(page)
  // 还在加载：不能先闪一下「先填三样」
  expect(await page.getByText('先填三样').count()).toBe(0)
  expect(await page.locator('.hd-status[data-setup]').count()).toBe(0)
  await expect(
    page.getByRole('status').filter({ hasText: '在加载记录' }),
  ).toBeVisible()
  await expect(page.locator('.hd-status')).toBeVisible({ timeout: 5000 })
  await expect(page.getByText('先填三样')).toHaveCount(0)

  // 没加载出来：提示条 + 重试
  periodMode = 'fail'
  await page.reload()
  await gotoCalendar(page)
  await enterFlower(page)
  const alert = page.locator('.hd-alert').filter({
    hasText: '记录没加载出来',
  })
  await expect(alert).toBeVisible()
  await expect(page.locator('.hd-status')).toHaveCount(0)
  await expect(alert.getByRole('button', { name: '重试' })).toBeVisible()
  await alert.getByRole('button', { name: '重试' }).click()
  await expect(alert).toHaveCount(0, { timeout: 5000 })
  await expect(page.locator('.hd-status')).toBeVisible({ timeout: 5000 })

  // 断网：能看不能点
  await page.context().setOffline(true)
  await expect(page.locator('.hd-offline')).toBeVisible()
  await expect(page.locator('.hd-status')).toContainText('距下次约')
  await expect(
    page.locator('.hd-status').getByRole('button', { name: '月经来了' }),
  ).toBeDisabled()
  await expect(page.locator('.hd-lever')).toHaveAttribute('inert', '')
  await expect(
    page.locator('.hd-below').getByRole('textbox', { name: /备注$/ }),
  ).toBeDisabled()
  await page.context().setOffline(false)
  await expect(page.locator('.hd-offline')).toHaveCount(0)
  await expect(
    page.locator('.hd-status').getByRole('button', { name: '月经来了' }),
  ).toBeEnabled()

  // 没存上变回来
  let failLog = 1
  await page.route('**/api/period/logs/**', async (route) => {
    if (route.request().method() === 'PATCH' && failLog > 0) {
      failLog -= 1
      await route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: '{"error":{"code":"ERROR","message":"服务器开小差了"}}',
      })
      return
    }
    await route.continue()
  })
  await clickLeverAt(page, 2 / 3)
  const toast = page.locator('.hd-toast')
  await expect(toast).toContainText('没存上，已经改回来了')
  await expect(page.getByRole('slider', { name: /流量$/ })).toHaveAttribute(
    'aria-valuetext',
    '没记',
  )
  await expect(page.locator('.hd-log__ask')).toHaveCount(0)
  expect(origin.length).toBeGreaterThan(0)

  // 320、412 宽和最大字号没有横向滚动
  for (const width of [320, 412]) {
    await page.setViewportSize({ width, height: 720 })
    await page.evaluate(() => {
      document.documentElement.style.fontSize = '125%'
    })
    await page.waitForTimeout(60)
    await expectNoOverflow(page)
  }
})

test('第一次填三样的日期框：今天能选、明天以后不能选且读屏说得出', async ({
  page,
}, testInfo) => {
  const browserToday = '2026-12-16'
  const { origin } = await prepare(page, testInfo, 86, {
    browserToday,
  })
  expect(origin.length).toBeGreaterThan(0)
  await gotoCalendar(page)
  await enterFlower(page)
  const setup = page.locator('.hd-status[data-setup]')
  await expect(setup).toBeVisible()
  await setup
    .getByRole('button', { name: '最近一次哪天来的：未选' })
    .click()
  const panel = page.getByRole('dialog', { name: '选日期' })
  await expect(panel).toBeVisible()
  const now = panel.locator('.hd-page[data-at="now"]')
  const todayCell = now.locator(`.hd-day[data-date="${browserToday}"]`)
  const tomorrowCell = now.locator('.hd-day[data-date="2026-12-17"]')
  await expect(todayCell).toBeEnabled()
  await expect(tomorrowCell).toBeDisabled()
  await expect(tomorrowCell).toHaveAttribute('aria-disabled', 'true')
  await expect(tomorrowCell).toHaveAttribute('aria-label', /不能选/)
  const tomorrowChip = panel.getByRole('button', { name: '明天', exact: true })
  await expect(tomorrowChip).toBeDisabled()
  await expect(tomorrowChip).toHaveAttribute('data-disabled', '')
  // 点不能选的日子不会选中
  await tomorrowCell.evaluate((element) => {
    ;(element as HTMLButtonElement).click()
  })
  await expect(tomorrowCell).toHaveAttribute('aria-pressed', 'false')
  await expect(todayCell).toHaveAttribute('aria-pressed', 'true')
  await panel.getByRole('button', { name: '取消', exact: true }).click()
  await expect(panel).toHaveCount(0)
})
