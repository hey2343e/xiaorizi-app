/// <reference lib="dom" />
// 花期里点开一天、普通日历上的小花和「点点小花」首次提示。
import { expect, test } from '@playwright/test'
import type { Locator, Page, TestInfo } from '@playwright/test'
import {
  addDays,
  parseDateParts,
} from '../../shared/logic/dateTime.ts'
import {
  DEFAULT_EFFECTS,
  DEFAULT_NOTIFY,
  DEFAULT_PERIOD_ITEMS,
  DEFAULT_THEME,
  type PeriodItems,
} from '../../shared/schemas/index.ts'
import {
} from '../../shared/logic/dateTime.ts'
import { predictPeriod } from '../../shared/logic/period.ts'
import { accountAt, type E2eUser } from './accounts.ts'
import { setDateField } from './calendar-edit-helpers.ts'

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

/** 和后台一样：手机传来的 today 必须正好是此刻地球上某个地方的今天。 */
function isEarthDay(date: string): boolean {
  const now = Date.now()
  const earliest = new Date(now - 12 * 60 * 60 * 1000)
    .toISOString()
    .slice(0, 10)
  const latest = new Date(now + 14 * 60 * 60 * 1000)
    .toISOString()
    .slice(0, 10)
  return date >= earliest && date <= latest
}

async function apiOrigin(page: Page): Promise<string> {
  const res = await page.request.get('/api/setup/status')
  expect(res.ok()).toBe(true)
  return new URL(res.url()).origin
}

async function loginApi(
  page: Page,
  origin: string,
  user: E2eUser,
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
    periodItems?: Partial<PeriodItems>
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
  const list = (await listRes.json()) as { cycles: Array<{ id: string }> }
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
  const res = await page.request.patch(`${origin}/api/period/logs/${date}`, {
    headers: { origin },
    data: { flow, today: serverToday },
  })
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
    periodItems?: Partial<PeriodItems>
    showPeriodDots?: boolean
    reducedMotion?: boolean
  } = {},
): Promise<{ origin: string; serverToday: string; browserToday: string }> {
  const serverToday = shanghaiToday()
  const browserToday = options.browserToday ?? serverToday
  if (options.reducedMotion !== false) {
    await page.emulateMedia({ reducedMotion: 'reduce' })
  }
  await page.clock.install({
    time: new Date(options.time ?? `${browserToday}T09:00:00+08:00`),
  })
  const origin = await apiOrigin(page)
  const user = accountAt(testInfo, 'categoryUsers', slot)
  await loginApi(page, origin, user)
  await resetPrefs(page, origin, {
    periodItems: options.periodItems,
    showPeriodDots: options.showPeriodDots,
  })
  await seedCycles(page, origin, options.cycles ?? [], serverToday)
  return { origin, serverToday, browserToday }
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
  await expect(page.locator('.hd-status')).toBeVisible({ timeout: 10000 })
}

function nowPage(page: Page): Locator {
  return page.locator('.hd-page[data-at="now"]')
}

function cellIn(root: Locator, date: string): Locator {
  return root.locator(`.hd-cell[data-date="${date}"]`)
}

async function serverNote(
  page: Page,
  origin: string,
  date: string,
): Promise<string | null> {
  const res = await page.request.get(
    `${origin}/api/period/logs?from=${date}&to=${date}`,
  )
  const body = (await res.json()) as {
    logs: Array<{ date: string; note: string | null }>
  }
  return body.logs.find((log) => log.date === date)?.note ?? null
}

async function expectServerNote(
  page: Page,
  origin: string,
  date: string,
  expected: string,
): Promise<void> {
  await expect
    .poll(() => serverNote(page, origin, date), { timeout: 5000 })
    .toBe(expected)
}


function dateInMonth(year: number, month: number, day: number): string {
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

/** 某天所在那一周（周一到周日）里，和它同月的所有日期。 */
function weekDatesInMonth(date: string): string[] {
  const parts = parseDateParts(date)!
  const weekday = new Date(`${date}T00:00:00Z`).getUTCDay()
  const mondayOffset = (weekday + 6) % 7
  const monday = addDays(date, -mondayOffset)
  const dates: string[] = []
  for (let index = 0; index < 7; index += 1) {
    const candidate = addDays(monday, index)
    const candidateParts = parseDateParts(candidate)!
    if (
      candidateParts.year === parts.year &&
      candidateParts.month === parts.month
    ) {
      dates.push(candidate)
    }
  }
  return dates
}

/** 选一对同月相邻的日子，而且前一天的同一周里还有别的日子。 */
function pickOpenedAndNext(today: string): { opened: string; next: string } {
  for (let back = 0; back < 45; back += 1) {
    const opened = addDays(today, -back)
    const next = addDays(opened, 1)
    const openedParts = parseDateParts(opened)!
    const nextParts = parseDateParts(next)!
    if (
      openedParts.year === nextParts.year &&
      openedParts.month === nextParts.month &&
      weekDatesInMonth(opened).length >= 2
    ) {
      return { opened, next }
    }
  }
  throw new Error('找不到同一周里还有别的日子的相邻两天')
}

/** 今天 4 号以后用本月最近四天，1~3 号用上个月最后四天，保证四个不重复、同月、不跨月。 */
function recentFourDates(today: string): {
  d1: string
  d2: string
  d3: string
  d4: string
} {
  const day = parseDateParts(today)!.day
  if (day >= 4) {
    return {
      d1: addDays(today, -3),
      d2: addDays(today, -2),
      d3: addDays(today, -1),
      d4: today,
    }
  }
  const lastPrev = addDays(today, -day)
  return {
    d1: addDays(lastPrev, -3),
    d2: addDays(lastPrev, -2),
    d3: addDays(lastPrev, -1),
    d4: lastPrev,
  }
}

/** 花期里如果不在目标那天所在的月，用年历翻过去。 */
async function showFlowerMonth(page: Page, date: string): Promise<void> {
  const parts = parseDateParts(date)!
  const title = page.locator('.hd-topbar__titles h1')
  const text = (await title.textContent()) ?? ''
  if (text.includes(`${parts.month}月`)) return
  await page
    .getByRole('button', { name: /^看 \d{4} 年的年历$/ })
    .click()
  const key = `${parts.year}-${parts.month}`
  await page.locator(`.hd-mini[data-ym="${key}"]`).click()
  await expect(title).toContainText(`${parts.month}月`, { timeout: 5000 })
}

async function dragHorizontal(
  page: Page,
  target: Locator,
  direction: 'left' | 'right',
): Promise<void> {
  const box = await target.boundingBox()
  if (!box) throw new Error('找不到可以左右滑的区域')
  const y = box.y + box.height / 2
  const fromX = direction === 'left' ? box.x + box.width * 0.8 : box.x + box.width * 0.2
  const toX = direction === 'left' ? box.x + box.width * 0.2 : box.x + box.width * 0.8
  await page.mouse.move(fromX, y)
  await page.mouse.down()
  for (let step = 1; step <= 8; step += 1) {
    await page.mouse.move(fromX + ((toX - fromX) * step) / 8, y)
  }
  await page.mouse.up()
}

/** 不抢焦点地横滑一下，模拟手指在展开的卡片上滑到另一天。 */
async function swipeCardWithoutBlur(
  page: Page,
  direction: 'left' | 'right',
): Promise<void> {
  await page.evaluate((dir) => {
    const days = document.querySelector<HTMLElement>(
      '.hd-page[data-at="now"] .hd-days',
    )
    const head = document.querySelector<HTMLElement>('.hd-dayview__head')
    if (!days || !head) throw new Error('找不到展开的卡片')
    const box = head.getBoundingClientRect()
    const x = box.left + box.width / 2
    const y = box.top + box.height / 2
    const from = dir === 'left' ? x + 40 : x - 40
    const to = dir === 'left' ? x - 40 : x + 40
    const fire = (type: string, clientX: number): void => {
      days.dispatchEvent(
        new PointerEvent(type, {
          bubbles: true,
          pointerId: 1,
          isPrimary: true,
          button: 0,
          clientX,
          clientY: y,
        }),
      )
    }
    fire('pointerdown', from)
    fire('pointermove', to)
    fire('pointerup', to)
  }, direction)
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

test('花期展开、左右滑换一天、点同周别的日子、返回四步顺序、上下让开和滚动位置不变', async ({
  page,
}, testInfo) => {
  const serverToday = shanghaiToday()
  const { opened, next } = pickOpenedAndNext(serverToday)
  const { origin } = await prepare(page, testInfo, 70, {
    browserToday: serverToday,
    cycles: [[addDays(serverToday, -40), addDays(serverToday, -36)]],
  })
  const today = opened
  await seedLog(page, origin, opened, 'light', serverToday)
  await page.goto('/')
  await expect(
    page.getByRole('heading', { name: '今天', level: 1 }),
  ).toBeVisible({ timeout: 15000 })
  await page
    .getByRole('navigation', { name: '主导航' })
    .getByRole('link', { name: '日历', exact: true })
    .click()
  await expect(
    page.getByRole('heading', {
      name: `${parseDateParts(serverToday)!.month}月`,
      level: 1,
    }),
  ).toBeVisible({ timeout: 15000 })
  await enterFlower(page)
  await showFlowerMonth(page, opened)

  const pageRoot = page.locator('.hd-flowerpage')
  const scrollBefore = await page.evaluate(() => window.scrollY)
  await cellIn(nowPage(page), today).click()
  await expect(pageRoot).toHaveAttribute('data-day', '')
  await expect(page.locator('.hd-above')).toHaveAttribute('inert', '')
  await expect(page.locator('.hd-below')).toHaveAttribute('inert', '')
  await expect(page.locator('.hd-flowerpage > .hd-cal')).toHaveAttribute(
    'data-room',
    '',
  )
  await expect(
    page.locator('.hd-flowerpage > .hd-cal'),
  ).toHaveAttribute('style', /--hd-room:\s*\d/ )
  const card = page.locator('.hd-dayview')
  await expect(card).toBeVisible()
  await expect(card).toHaveAttribute('data-date', today)
  await expect(cellIn(nowPage(page), today)).toHaveAttribute(
    'aria-expanded',
    'true',
  )
  await expect(cellIn(nowPage(page), today)).toHaveAttribute(
    'data-selected',
    '',
  )

  // 左右滑换一天
  await dragHorizontal(page, card.locator('.hd-dayview__head'), 'left')
  await expect(card).toHaveAttribute('data-date', next)
  await expect(cellIn(nowPage(page), next)).toHaveAttribute(
    'aria-expanded',
    'true',
  )
  await expect(cellIn(nowPage(page), today)).toHaveAttribute(
    'aria-expanded',
    'false',
  )
  await dragHorizontal(page, card.locator('.hd-dayview__head'), 'right')
  await expect(card).toHaveAttribute('data-date', today)

  // 点同一周别的日子：只换卡片内容，不收起
  const row = page.locator('.hd-weekrow[data-pos="on"]')
  const otherDate = await row
    .locator('.hd-cell[data-date]')
    .evaluateAll((elements, current) => {
      const dates = elements
        .map((element) => (element as HTMLElement).dataset.date ?? '')
        .filter((date) => date !== current)
      return dates[0] ?? ''
    }, today)
  expect(otherDate).not.toBe('')
  await cellIn(nowPage(page), otherDate).click()
  await expect(card).toHaveAttribute('data-date', otherDate)
  await expect(pageRoot).toHaveAttribute('data-day', '')
  await cellIn(nowPage(page), otherDate).click()
  await expect(pageRoot).not.toHaveAttribute('data-day', '')
  await expect(card).toHaveAttribute('data-date', otherDate)
  await expect(page.locator('.hd-dayview')).toHaveCount(1)
  await expect(pageRoot).not.toHaveAttribute('data-day', '')
  await expect(cellIn(nowPage(page), otherDate)).toHaveAttribute(
    'aria-expanded',
    'false',
  )
  await expect(page.locator('.hd-cell[data-selected]')).toHaveCount(0)
  await expect(page.locator('.hd-above')).not.toHaveAttribute('inert', '')
  await expect(page.locator('.hd-cal')).not.toHaveAttribute('data-room', '')
  // 收回后滚动位置不变
  expect(await page.evaluate(() => window.scrollY)).toBe(scrollBefore)

  // 展开今天，从卡片里点「月经来了」打开弹窗
  await cellIn(nowPage(page), today).click()
  await expect(card).toHaveAttribute('data-date', today)
  await card
    .locator('.hd-log__ask')
    .getByRole('button', { name: '月经来了', exact: true })
    .click()
  const sheet = page.getByRole('dialog', { name: '哪天来的？' })
  await expect(sheet).toBeVisible()

  // 手机返回四步：弹窗 → 收起那一天 → 回普通日历 → 离开日历
  await page.goBack()
  await expect(sheet).toHaveCount(0)
  await expect(pageRoot).toHaveAttribute('data-day', '')
  await expect(page).toHaveURL(/\/calendar$/)
  await expect(card).toBeVisible()
  await page.goBack()
  await expect(pageRoot).not.toHaveAttribute('data-day', '')
  await expect(page).toHaveURL(/\/calendar$/)
  await expect(page.locator('.hd-flowerpage')).toBeVisible()
  await page.goBack()
  await expect(page.locator('.hd-flowerpage')).toHaveCount(0)
  await expect(page).toHaveURL(/\/calendar$/)
  await expect(
    page.getByRole('button', { name: '切换到花期', exact: true }),
  ).toBeVisible()
  await page.goBack()
  await expect(page).not.toHaveURL(/\/calendar$/)
  await expect(
    page.getByRole('heading', { name: '今天', level: 1 }),
  ).toBeVisible({ timeout: 15000 })
})

test('今天卡片和下面两边同步；从展开的那天点月经来了日期先放那一天、存好一起更新且卡片不关', async ({
  page,
}, testInfo) => {
  const serverToday = shanghaiToday()
  const { origin } = await prepare(page, testInfo, 71, {
    browserToday: serverToday,
    cycles: [[addDays(serverToday, -12), addDays(serverToday, -8)]],
  })
  const day = addDays(serverToday, -1)
  await gotoCalendar(page)
  await enterFlower(page)
  const card = page.locator('.hd-dayview')

  // 先展开今天：卡片和下面的今日记录是同一份数据，两边同时变
  await cellIn(nowPage(page), serverToday).click()
  await expect(card).toHaveAttribute('data-date', serverToday)
  const cardForm = card.locator('.hd-log')
  await expect(cardForm).toBeVisible()
  const cardTextarea = card.locator('textarea')
  const bottomTextarea = page.locator('.hd-below .hd-log textarea')
  await expect(cardTextarea).toHaveValue('')
  // 同一天两处的读屏名字要分得开；花期里的备注带日期，不只是光秃秃的「备注」。
  await expect(card.getByRole('group', { name: '点开的这天' })).toBeVisible()
  await expect(
    card.getByRole('textbox', { name: /^点开的这天，.+，备注$/ }),
  ).toHaveCount(1)
  await expect(
    page.locator('.hd-below').getByRole('textbox', { name: /，备注$/ }),
  ).toHaveCount(1)

  // 在卡片里点症状，下面今天那张也同步（在 DOM 里同时变）
  await cardForm.getByRole('button', { name: /痛经/ }).click()
  await expect(
    page
      .locator('.hd-below')
      .getByRole('button', { name: /痛经$/ }),
  ).toHaveAttribute('aria-pressed', 'true')
  // 在卡片里打备注，下面那张也变成同一句
  await cardTextarea.fill('同步一句')
  await page.evaluate(() => {
    ;(document.activeElement as HTMLElement | null)?.blur()
  })
  await expect(bottomTextarea).toHaveValue('同步一句')
  // 在卡片里拨流量，下面的拨杆也变
  const cardSlider = cardForm.getByRole('slider', { name: /流量/ })
  await cardSlider.scrollIntoViewIfNeeded()
  const box = await cardSlider.boundingBox()
  if (!box) throw new Error('找不到卡片里的流量拨杆')
  await page.mouse.click(
    box.x + 20 + (2 / 3) * (box.width - 40),
    box.y + box.height / 2,
  )
  await expect(
    page.locator('.hd-below').getByRole('slider', { name: /流量$/ }),
  ).toHaveAttribute('aria-valuetext', '中')
  // 收起今天，改展开昨天来试「从展开的那天点月经来了」
  await cellIn(nowPage(page), serverToday).click()
  await expect(page.locator('.hd-flowerpage')).not.toHaveAttribute(
    'data-day',
    '',
  )
  await showFlowerMonth(page, day)

  await cellIn(nowPage(page), day).click()
  await expect(card).toHaveAttribute('data-date', day)
  const daySlider = card.locator('.hd-log').getByRole('slider', { name: /流量/ })
  await daySlider.scrollIntoViewIfNeeded()
  const dayBox = await daySlider.boundingBox()
  if (!dayBox) throw new Error('找不到那天卡片里的流量拨杆')
  await page.mouse.click(
    dayBox.x + 20 + (2 / 3) * (dayBox.width - 40),
    dayBox.y + dayBox.height / 2,
  )
  const ask = card.locator('.hd-log__ask')
  await expect(ask).toContainText('这天不在经期里，是来了吗？')

  // 从展开的这一天点月经来了：日期先放那一天（相对今天是昨天）
  await ask.getByRole('button', { name: '月经来了', exact: true }).click()
  const came = page.getByRole('dialog', { name: '哪天来的？' })
  await expect(came).toBeVisible()
  await expect(came.getByRole('radio', { name: '昨天' })).toBeChecked()
  await came.getByRole('button', { name: '记下来', exact: true }).click()
  await expect(came).toHaveCount(0)
  // 卡片不自己关；状态卡和涂色一起更新
  await expect(page.locator('.hd-flowerpage')).toHaveAttribute('data-day', '')
  await expect(card).toHaveAttribute('data-date', day)
  await expect(page.locator('.hd-status')).toContainText('经期第 2 天')
  await expect(cellIn(nowPage(page), day)).toHaveAttribute(
    'data-period',
    'recorded',
  )
  await expect
    .poll(async () => {
      const res = await page.request.get(`${origin}/api/period`)
      const body = (await res.json()) as {
        cycles: Array<{ startDate: string }>
      }
      return body.cycles.some((cycle) => cycle.startDate === day)
    })
    .toBe(true)
})

test('打着备注时收起、换一天、切回普通、离开页面：字都存到原来那一天', async ({
  page,
}, testInfo) => {
  const serverToday = shanghaiToday()
  const { d1, d2, d3, d4 } = recentFourDates(serverToday)
  const { origin } = await prepare(page, testInfo, 72, {
    browserToday: serverToday,
  })
  await gotoCalendar(page)
  await enterFlower(page)
  await showFlowerMonth(page, d1)
  const card = page.locator('.hd-dayview')

  // 1. 收起
  await cellIn(nowPage(page), d1).click()
  await expect(card).toHaveAttribute('data-date', d1)
  let textarea = card.locator('textarea')
  await textarea.fill('收起保存')
  await page.evaluate(() => {
    ;(document.activeElement as HTMLElement | null)?.blur()
  })
  await cellIn(nowPage(page), d1).click()
  await expect(page.locator('.hd-flowerpage')).not.toHaveAttribute(
    'data-day',
    '',
  )
  await expectServerNote(page, origin, d1, '收起保存')
  expect(await serverNote(page, origin, d2)).toBeNull()

  // 2. 换一天（不先抢走输入框焦点，直接滑到第二天）
  await cellIn(nowPage(page), d1).click()
  await expect(card).toHaveAttribute('data-date', d1)
  textarea = card.locator('textarea')
  await textarea.fill('换天保存')
  await swipeCardWithoutBlur(page, 'left')
  await expect(card).toHaveAttribute('data-date', d2)
  await expectServerNote(page, origin, d1, '换天保存')
  await expect.poll(() => serverNote(page, origin, d2)).toBeNull()
  await expect(card.locator('textarea')).toHaveValue('')
  await cellIn(nowPage(page), d2).click()
  await expect(page.locator('.hd-flowerpage')).not.toHaveAttribute(
    'data-day',
    '',
  )

  // 3. 切回普通日历
  await cellIn(nowPage(page), d3).click()
  await expect(card).toHaveAttribute('data-date', d3)
  textarea = card.locator('textarea')
  await textarea.fill('切普通保存')
  await page
    .getByRole('button', { name: '回到普通日历', exact: true })
    .dispatchEvent('click')
  await expect(page.locator('.hd-flowerpage')).toHaveCount(0)
  await expectServerNote(page, origin, d3, '切普通保存')

  // 4. 离开页面
  await enterFlower(page)
  await showFlowerMonth(page, d4)
  await cellIn(nowPage(page), d4).click()
  await expect(card).toHaveAttribute('data-date', d4)
  textarea = card.locator('textarea')
  await textarea.fill('离开保存')
  await page
    .getByRole('navigation', { name: '主导航' })
    .getByRole('link', { name: '今天', exact: true })
    .dispatchEvent('click')
  await expect(page).toHaveURL('/')
  await expect(
    page.getByRole('heading', { name: '今天', level: 1 }),
  ).toBeVisible({ timeout: 15000 })
  await expectServerNote(page, origin, d4, '离开保存')
})

test('日子固定：跨周换天和月底最后一行、月初第一行，收起再点开三次都能打开', async ({
  page,
}, testInfo) => {
  await prepare(page, testInfo, 90, {
    browserToday: '2026-12-31',
  })
  await gotoCalendar(page)
  await enterFlower(page)
  const card = page.locator('.hd-dayview')
  const root = page.locator('.hd-flowerpage')

  const openAndCloseThree = async (date: string): Promise<void> => {
    for (let round = 0; round < 3; round += 1) {
      await cellIn(nowPage(page), date).click()
      await expect(root).toHaveAttribute('data-day', '')
      await expect(card).toHaveAttribute('data-date', date)
      await cellIn(nowPage(page), date).click()
      await expect(root).not.toHaveAttribute('data-day', '')
    }
  }

  // 跨周换天：6 日周日滑到 7 日周一；27 日周日滑到 28 日周一（月底最后一行）
  for (const [from, to] of [
    ['2026-12-06', '2026-12-07'],
    ['2026-12-27', '2026-12-28'],
  ] as const) {
    await cellIn(nowPage(page), from).click()
    await expect(card).toHaveAttribute('data-date', from)
    await swipeCardWithoutBlur(page, 'left')
    await expect(card).toHaveAttribute('data-date', to)
    // 换到下一周后，点选中的那天收起，再点开、收起三次
    await cellIn(nowPage(page), to).click()
    await expect(root).not.toHaveAttribute('data-day', '')
    await openAndCloseThree(to)
  }

  // 月底最后一行滑到月初第一行：30 日 -> 31 日 -> 下个月 1 日
  await cellIn(nowPage(page), '2026-12-30').click()
  await expect(card).toHaveAttribute('data-date', '2026-12-30')
  await swipeCardWithoutBlur(page, 'left')
  await expect(card).toHaveAttribute('data-date', '2026-12-31')
  await swipeCardWithoutBlur(page, 'left')
  await expect(card).toHaveAttribute('data-date', '2027-01-01')
  await expect(page.locator('.hd-topbar__titles h1')).toContainText('1月')
  await cellIn(nowPage(page), '2027-01-01').click()
  await expect(root).not.toHaveAttribute('data-day', '')
  await openAndCloseThree('2027-01-01')

  // 月初第一行：回到 12 月 1 日，点开、收起三次
  await page
    .getByRole('button', { name: /^看 \d{4} 年的年历$/ })
    .click()
  await page.locator('.hd-mini[data-ym="2026-12"]').click()
  await expect(page.locator('.hd-topbar__titles h1')).toContainText('12月')
  await openAndCloseThree('2026-12-01')
})

test('展开时换月备注存到原来那天；没到的日子只写提示', async ({
  page,
}, testInfo) => {
  const serverToday = shanghaiToday()
  const yesterday = addDays(serverToday, -1)
  // 昨天在地球上某个地方是今天时用它；否则用服务器今天，免得手机日期被后台当成不对。
  const today = isEarthDay(yesterday) ? yesterday : serverToday
  const nowParts = parseDateParts(today)!
  const futureDate = addDays(today, 1)
  const futureParts = parseDateParts(futureDate)!
  const prevYear = nowParts.month === 1 ? nowParts.year - 1 : nowParts.year
  const prevMonth = nowParts.month === 1 ? 12 : nowParts.month - 1
  const prevDate = dateInMonth(prevYear, prevMonth, 18)
  const { origin } = await prepare(page, testInfo, 73, {
    browserToday: today,
  })
  await gotoCalendar(page)
  await enterFlower(page)
  // 用年历换到上个月
  await page
    .getByRole('button', { name: `看 ${nowParts.year} 年的年历`, exact: true })
    .click()
  const prevKey = `${prevYear}-${prevMonth}`
  await expect(page.locator(`.hd-mini[data-ym="${prevKey}"]`)).toBeVisible()
  await page.locator(`.hd-mini[data-ym="${prevKey}"]`).click()
  await expect(page.locator('.hd-topbar__titles h1')).toContainText(
    `${prevMonth}月`,
    { timeout: 5000 },
  )
  const card = page.locator('.hd-dayview')
  await cellIn(nowPage(page), prevDate).click()
  await expect(card).toHaveAttribute('data-date', prevDate)
  await card.locator('textarea').fill('换月保存')
  // 不抢焦点直接点「今天」，从上个月翻回本月
  await page
    .getByRole('button', { name: '今天', exact: true })
    .dispatchEvent('click')
  await expect(page.locator('.hd-topbar__titles h1')).toContainText(
    `${nowParts.month}月`,
    { timeout: 5000 },
  )
  await expectServerNote(page, origin, prevDate, '换月保存')
  expect(await serverNote(page, origin, today)).toBeNull()

  // 没到的日子：明天
  await expect(page.locator('.hd-flowerpage')).not.toHaveAttribute(
    'data-day',
    '',
  )
  if (
    futureParts.year !== nowParts.year ||
    futureParts.month !== nowParts.month
  ) {
    await page
      .getByRole('button', { name: `看 ${nowParts.year} 年的年历`, exact: true })
      .click()
    const futureKey = `${futureParts.year}-${futureParts.month}`
    await expect(page.locator(`.hd-mini[data-ym="${futureKey}"]`)).toBeVisible()
    await page.locator(`.hd-mini[data-ym="${futureKey}"]`).click()
    await expect(page.locator('.hd-topbar__titles h1')).toContainText(
      `${futureParts.month}月`,
      { timeout: 5000 },
    )
  }
  await expect(cellIn(nowPage(page), futureDate)).toBeVisible()
  await cellIn(nowPage(page), futureDate).click()
  await expect(card).toHaveAttribute('data-date', futureDate)
  await expect(card).toContainText('还没到这一天，到了再记。')
  await expect(card.locator('.hd-log')).toHaveCount(0)
})

test('普通日历小花在哪几天写死、没有可读文字、关两个开关没有也不请求', async ({
  page,
}, testInfo) => {
  const { origin } = await prepare(page, testInfo, 74, {
    browserToday: '2026-12-20',
    cycles: [
      ['2026-10-08', '2026-10-12'],
      ['2026-11-05', '2026-11-09'],
      ['2026-12-03', '2026-12-07'],
    ],
  })
  const periodRequests: string[] = []
  page.on('request', (request) => {
    const path = new URL(request.url()).pathname
    if (path.startsWith('/api/period')) periodRequests.push(path)
  })
  await gotoCalendar(page)
  await expect(
    cellIn(nowPage(page), '2026-12-03').locator('.hd-cell__flower'),
  ).toBeVisible({ timeout: 10000 })
  await page.waitForTimeout(150)
  expect(periodRequests.filter((path) => path === '/api/period')).toEqual([
    '/api/period',
  ])
  expect(
    periodRequests.filter((path) => path.startsWith('/api/period/logs')),
  ).toEqual([])

  // 已记录的经期 12 月 3 日到 7 日，一共 5 天各一朵
  for (let day = 3; day <= 7; day += 1) {
    const date = `2026-12-${String(day).padStart(2, '0')}`
    const cell = cellIn(nowPage(page), date)
    const flower = cell.locator('.hd-cell__flower')
    await expect(flower).toHaveCount(1)
    await expect(flower).toHaveClass(/hd-flower--pink/)
    await expect(flower).toHaveAttribute('aria-hidden', 'true')
    expect(await flower.getAttribute('aria-label')).toBeNull()
    expect(await flower.textContent()).toBe('')
    await expect(flower.locator('img')).toHaveCount(0)
    expect(await flower.evaluate((element) => element.children.length)).toBe(0)
    const box = await flower.boundingBox()
    expect(box?.width).toBeCloseTo(14, 0)
    expect(box?.height).toBeCloseTo(14, 0)
    const style = await flower.evaluate((element) => {
      const computed = getComputedStyle(element)
      const rect = element.getBoundingClientRect()
      const cellRect = element.closest('.hd-cell')!.getBoundingClientRect()
      return {
        image: computed.backgroundImage,
        right: cellRect.right - rect.right,
        top: rect.top - cellRect.top,
      }
    })
    expect(style.image).toMatch(/flower-pink/)
    expect(style.right).toBeLessThanOrEqual(12)
    expect(style.top).toBeLessThan(12)
    // 读屏名字里不含经期、小花、月经字样
    const label = (await cell.getAttribute('aria-label')) ?? ''
    expect(label).not.toMatch(/经期|小花|月经/)
  }
  for (const date of ['2026-12-02', '2026-12-08', '2026-12-31']) {
    await expect(
      cellIn(nowPage(page), date).locator('.hd-cell__flower'),
    ).toHaveCount(0)
  }
  // 12 月 31 日是预计经期，不放小花
  const prediction = predictPeriod(
    [
      { startDate: '2026-10-08', endDate: '2026-10-12' },
      { startDate: '2026-11-05', endDate: '2026-11-09' },
      { startDate: '2026-12-03', endDate: '2026-12-07' },
    ],
    '2026-12-20',
    { cycleDays: null, periodDays: null },
  )
  expect(prediction?.nextStart).toBe('2026-12-31')
  // 翻过去的 11 月页里，11 月 5 日到 9 日也画好了小花
  for (let day = 5; day <= 9; day += 1) {
    await expect(
      cellIn(page.locator('.hd-page[data-at="prev"]'), `2026-11-${String(day).padStart(2, '0')}`).locator('.hd-cell__flower'),
    ).toHaveCount(1)
  }
  // 只有月视图有，周视图没有
  await page.getByRole('radio', { name: '周' }).click()
  await expect(page.locator('.hd-cell__flower')).toHaveCount(0)
  await page.getByRole('radio', { name: '月' }).click()
  await expect(
    cellIn(nowPage(page), '2026-12-03').locator('.hd-cell__flower'),
  ).toHaveCount(1)

  // 关掉「用花期」：一朵都没有，一次 /api/period 都不请求
  await resetPrefs(page, origin, { periodItems: { enabled: false } })
  periodRequests.length = 0
  await page.reload()
  await expect(
    page.getByRole('button', { name: '添加日程', exact: true }),
  ).toBeVisible({ timeout: 15000 })
  await expect(
    page.getByRole('button', { name: '切换到花期', exact: true }),
  ).toHaveCount(0)
  await page.waitForTimeout(200)
  await expect(page.locator('.hd-cell__flower')).toHaveCount(0)
  expect(periodRequests).toEqual([])

  // 只关掉「经期那几天放小花」：也没有小花
  await resetPrefs(page, origin, { showPeriodDots: false })
  periodRequests.length = 0
  await page.reload()
  await expect(
    page.getByRole('button', { name: '切换到花期', exact: true }),
  ).toBeVisible({ timeout: 15000 })
  await page.waitForTimeout(200)
  await expect(page.locator('.hd-cell__flower')).toHaveCount(0)
  expect(periodRequests).toEqual([])
})

test('翻页的图拍过以后小花才到，翻过去也要有', async ({
  page,
}, testInfo) => {
  await page.addInitScript(() => {
    const w = window as unknown as { __paperUploads?: number }
    w.__paperUploads = 0
    if (typeof WebGL2RenderingContext === 'undefined') return
    const proto = WebGL2RenderingContext.prototype as unknown as {
      texImage2D: (...args: unknown[]) => unknown
    }
    const original = proto.texImage2D
    proto.texImage2D = function (
      this: WebGL2RenderingContext,
      ...args: unknown[]
    ): unknown {
      w.__paperUploads = (w.__paperUploads ?? 0) + 1
      return original.apply(this, args)
    }
  })
  const { origin } = await prepare(page, testInfo, 75, {
    browserToday: '2026-12-20',
    cycles: [['2026-11-28', '2026-12-02']],
    reducedMotion: false,
  })
  let release!: () => void
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  await page.route('**/api/period', async (route) => {
    if (route.request().method() !== 'GET') {
      await route.continue()
      return
    }
    await gate
    await route.continue()
  })
  await gotoCalendar(page)
  await expect(
    page.getByRole('button', { name: '切换到花期', exact: true }),
  ).toBeVisible({ timeout: 15000 })
  // 先让翻页的图拍好（已经拍过但没有小花）
  await page.waitForTimeout(900)
  const before = await page.evaluate(
    () => (window as unknown as { __paperUploads?: number }).__paperUploads ?? 0,
  )
  release()
  await expect(
    cellIn(nowPage(page), '2026-12-02').locator('.hd-cell__flower'),
  ).toHaveCount(1, { timeout: 10000 })
  await expect(
    cellIn(page.locator('.hd-page[data-at="prev"]'), '2026-11-28').locator(
      '.hd-cell__flower',
    ),
  ).toHaveCount(1)
  // 小花到后图会重拍；拍过的图上也有小花，翻到上个月也是
  if (before > 0) {
    await expect
      .poll(
        () =>
          page.evaluate(
            () =>
              (window as unknown as { __paperUploads?: number })
                .__paperUploads ?? 0,
          ),
        { timeout: 10000 },
      )
      .toBeGreaterThan(before)
  } else {
    await page.waitForTimeout(500)
  }
  const pages = page.locator('.hd-cal .hd-pages')
  await dragHorizontal(page, pages, 'right')
  await expect(
    page.locator('.hd-topbar__titles h1'),
  ).toContainText('11月', { timeout: 5000 })
  await expect(
    cellIn(nowPage(page), '2026-11-28').locator('.hd-cell__flower'),
  ).toHaveCount(1)
  expect(origin.length).toBeGreaterThan(0)
})

test('点点小花只出现一次、换账号重新算；320 和 412 宽、字最大不出屏也不挡今天和加号', async ({
  page,
}, testInfo) => {
  const { origin } = await prepare(page, testInfo, 76, {
    browserToday: '2026-12-20',
  })
  await gotoCalendar(page)
  const hint = page.locator('.hd-flowerhint')
  await expect(hint).toBeVisible()
  await expect(hint).toContainText('点点小花')
  await expect(hint.locator('svg')).toHaveCount(1)

  for (const width of [320, 412]) {
    await page.setViewportSize({ width, height: 760 })
    await page.evaluate(() => {
      document.documentElement.style.fontSize = '125%'
    })
    await page.waitForTimeout(60)
    await expectNoOverflow(page)
    const box = await hint.boundingBox()
    expect(box).not.toBeNull()
    if (box) {
      expect(box.x).toBeGreaterThanOrEqual(0)
      expect(box.x + box.width).toBeLessThanOrEqual(width + 0.5)
      expect(box.y).toBeGreaterThanOrEqual(0)
    }
    // 不挡「今天」和「+」：点下去照常生效
    const hit = await page.evaluate(() => {
      const hint = document.querySelector('.hd-flowerhint')!
      return getComputedStyle(hint).pointerEvents
    })
    expect(hit).toBe('none')
  }
  await page.getByRole('button', { name: '今天', exact: true }).click()
  await expect(hint).toBeVisible()
  await page.getByRole('button', { name: '添加日程', exact: true }).click()
  await expect(page.getByRole('dialog').first()).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(hint).toBeVisible()

  // 点过小花以后永远不再出现
  await page
    .setViewportSize({ width: 390, height: 844 })
  await enterFlower(page)
  await page
    .getByRole('button', { name: '回到普通日历', exact: true })
    .click()
  await expect(page.locator('.hd-flowerpage')).toHaveCount(0)
  await expect(hint).toHaveCount(0)
  await page.reload()
  await expect(
    page.getByRole('button', { name: '切换到花期', exact: true }),
  ).toBeVisible({ timeout: 15000 })
  await expect(hint).toHaveCount(0)

  // 换一个账号：同一个浏览器里重新出现
  const logout = await page.request.post(`${origin}/api/auth/logout`, {
    headers: { origin },
  })
  expect(logout.ok()).toBe(true)
  const other = accountAt(testInfo, 'categoryUsers', 77)
  await loginApi(page, origin, other)
  await gotoCalendar(page)
  await expect(hint).toBeVisible()
  await expect(hint).toContainText('点点小花')
})

function ymKeyOfDate(date: string): string {
  return date.slice(0, 7)
}

function shiftYm(ym: string, delta: number): string {
  const year = Number(ym.slice(0, 4))
  const month = Number(ym.slice(5, 7))
  const total = year * 12 + (month - 1) + delta
  return `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, '0')}`
}

function yearMonthPairKey(ym: string): string {
  return `${Number(ym.slice(0, 4))}-${Number(ym.slice(5, 7))}`
}

test('没存上的备注：断网换天切回草稿还在，联网存回原来那天；跨零点也存回原来那天', async ({
  page,
}, testInfo) => {
  const serverToday = shanghaiToday()
  const yesterday = addDays(serverToday, -1)
  // 昨天在地球上某个地方是今天时用它；否则用服务器今天。
  const baseToday = isEarthDay(yesterday) ? yesterday : serverToday
  const nextDay = addDays(baseToday, 1)
  const otherDay = addDays(baseToday, -1)
  const otherParts = parseDateParts(otherDay)!
  const baseParts = parseDateParts(baseToday)!
  const otherKey = `${otherParts.year}-${otherParts.month}`
  const { origin } = await prepare(page, testInfo, 78, {
    browserToday: baseToday,
    time: `${baseToday}T23:58:00+08:00`,
    cycles: [[addDays(baseToday, -12), addDays(baseToday, -8)]],
  })
  await gotoCalendar(page)
  await enterFlower(page)
  const now = nowPage(page)
  const card = page.locator('.hd-dayview')
  await cellIn(now, baseToday).click()
  await expect(card).toHaveAttribute('data-date', baseToday)
  const note = card.locator('textarea')
  await expect(note).toHaveValue('')

  // 断网时打了字：写着没存上，换到另一天再切回来框里还是草稿。
  await note.fill('断网换天的草稿')
  await page.context().setOffline(true)
  await expect(card.getByText('没存上')).toBeVisible({ timeout: 5000 })
  await cellIn(now, baseToday).click()
  await expect(page.locator('.hd-flowerpage')).not.toHaveAttribute(
    'data-day',
    '',
  )
  if (otherParts.month === baseParts.month) {
    await cellIn(now, otherDay).click()
    await expect(card).toHaveAttribute('data-date', otherDay)
    await expect(card.locator('textarea')).toHaveValue('')
    await cellIn(now, otherDay).click()
    await expect(page.locator('.hd-flowerpage')).not.toHaveAttribute(
      'data-day',
      '',
    )
  } else {
    // 今天是 1 号：上一天在上个月，用年历翻过去。
    await page
      .getByRole('button', { name: /^看 \d{4} 年的年历$/ })
      .click()
    await page.locator(`.hd-mini[data-ym="${otherKey}"]`).click()
    await cellIn(now, otherDay).click()
    await expect(card).toHaveAttribute('data-date', otherDay)
    await expect(card.locator('textarea')).toHaveValue('')
    await page.getByRole('button', { name: '今天', exact: true }).click()
    await expect(card).toHaveAttribute('data-date', baseToday)
  }
  await cellIn(now, baseToday).click()
  await expect(card).toHaveAttribute('data-date', baseToday)
  await expect(card.locator('textarea')).toHaveValue('断网换天的草稿')
  await expect(card.getByText('没存上')).toBeVisible()

  // 联网后自己存回原来那天，另一天没有。
  await page.context().setOffline(false)
  await expectServerNote(page, origin, baseToday, '断网换天的草稿')
  expect(await serverNote(page, origin, otherDay)).toBeNull()
  await expect(card.getByText('没存上')).toHaveCount(0)

  // 23:59:40 再打一段，断网跨过零点再联网：还是存回旧的一天。
  await card.locator('textarea').fill('跨零点的草稿')
  await page.context().setOffline(true)
  await expect(card.getByText('没存上')).toBeVisible({ timeout: 5000 })
  await page.clock.fastForward('00:03:00')
  await expect(page.locator('.hd-dayview')).toHaveAttribute(
    'data-date',
    nextDay,
  )
  await page.context().setOffline(false)
  await expectServerNote(page, origin, baseToday, '跨零点的草稿')
  expect(await serverNote(page, origin, nextDay)).toBeNull()
})

test('没存上的备注：同一天两处看到同一份草稿；换账号后草稿清掉', async ({
  page,
}, testInfo) => {
  const serverToday = shanghaiToday()
  const { origin } = await prepare(page, testInfo, 79, {
    browserToday: serverToday,
    cycles: [[addDays(serverToday, -12), addDays(serverToday, -8)]],
  })
  await gotoCalendar(page)
  await enterFlower(page)
  const now = nowPage(page)
  await cellIn(now, serverToday).click()
  const card = page.locator('.hd-dayview')
  await expect(card).toHaveAttribute('data-date', serverToday)
  const cardNote = card.locator('textarea')
  const bottomNote = page.locator('.hd-below .hd-log textarea')

  // 同一天两处：一边打字另一边马上也是同一份草稿。
  await cardNote.fill('两处同一份')
  await expect(bottomNote).toHaveValue('两处同一份')
  // 收起卡片，在下面那份接着改；再点开同一天，卡片里也是同一份。
  await cellIn(now, serverToday).click()
  await expect(page.locator('.hd-flowerpage')).not.toHaveAttribute(
    'data-day',
    '',
  )
  await bottomNote.fill('两处改另一份')
  await cellIn(now, serverToday).click()
  await expect(card).toHaveAttribute('data-date', serverToday)
  await expect(card.locator('textarea')).toHaveValue('两处改另一份')

  // 备注没存上（服务器出错），草稿留着。
  await page.route('**/api/period/logs/**', async (route) => {
    const body =
      route.request().method() === 'PATCH'
        ? ((route.request().postDataJSON() ?? {}) as { note?: string })
        : {}
    if (
      route.request().method() === 'PATCH' &&
      body.note === '换账号前的草稿'
    ) {
      await route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: '{"error":{"code":"ERROR","message":"服务器开小差了"}}',
      })
      return
    }
    await route.continue()
  })
  await card.locator('textarea').fill('换账号前的草稿')
  await card.locator('textarea').blur()
  await expect(card.getByText('没存上')).toBeVisible({ timeout: 5000 })
  await expect(bottomNote).toHaveValue('换账号前的草稿')

  // 不刷新页面：退出甲，登录乙，乙看不到甲的草稿，也没有把草的稿存到乙名下。
  const userB = accountAt(testInfo, 'categoryUsers', 83)
  await page.route('**/api/setup/status', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: '{"needed":false}',
    }),
  )
  await page
    .getByRole('navigation', { name: '主导航' })
    .getByRole('link', { name: '我的' })
    .click()
  await expect(page).toHaveURL(/\/me$/)
  await page.getByRole('link', { name: '账号和数据' }).click()
  await page.getByRole('link', { name: '账号与安全' }).click()
  await page.getByRole('button', { name: '退出登录' }).click()
  await expect(page).toHaveURL(/\/login$/)
  await page.getByLabel('用户名').fill(userB.username)
  await page.getByLabel('密码', { exact: true }).fill(userB.password)
  await page.getByRole('button', { name: '登录', exact: true }).click()
  await expect(
    page.getByRole('heading', { name: '今天', level: 1 }),
  ).toBeVisible({ timeout: 15000 })
  await page
    .getByRole('navigation', { name: '主导航' })
    .getByRole('link', { name: '日历' })
    .click()
  await expect(
    page.getByRole('button', { name: '切换到花期', exact: true }),
  ).toBeVisible({ timeout: 15000 })
  await enterFlower(page)
  await cellIn(nowPage(page), serverToday).click()
  const cardB = page.locator('.hd-dayview')
  await expect(cardB.locator('textarea')).toHaveValue('')
  await expect(page.locator('.hd-below .hd-log textarea')).toHaveValue('')
  await page.waitForTimeout(300)
  expect(await serverNote(page, origin, serverToday)).toBeNull()
})

test('第一次填三样：两个天数存上了但回应丢了，表单关掉后马上按填的天数预测', async ({
  page,
}, testInfo) => {
  const serverToday = shanghaiToday()
  const start = addDays(serverToday, -10)
  const { origin } = await prepare(page, testInfo, 80, {
    browserToday: serverToday,
  })
  let dropPrefs = 1
  await page.route('**/api/prefs', async (route) => {
    if (route.request().method() === 'PATCH' && dropPrefs > 0) {
      dropPrefs -= 1
      const response = await route.fetch()
      expect(response.ok()).toBe(true)
      await route.abort('failed')
      return
    }
    await route.continue()
  })
  await gotoCalendar(page)
  await enterFlower(page)
  const setup = page.locator('.hd-status[data-setup]')
  await expect(setup).toBeVisible()
  await setDateField(
    page,
    page.locator('.hd-flowerpage'),
    '最近一次哪天来的',
    start,
  )
  await page.getByRole('button', { name: '一般多久来一次，多一天' }).click()
  await page.getByRole('button', { name: '一般多久来一次，多一天' }).click()
  await page.getByRole('button', { name: '一次来几天，多一天' }).click()
  await page.getByRole('button', { name: '填好了', exact: true }).click()
  await expect(setup).toHaveCount(0, { timeout: 8000 })
  await expect(page.locator('.hd-status')).toContainText('距下次约 20 天')
  await expect(
    page.getByText('先按你填的 30 天估，下次来了会更准'),
  ).toBeVisible()
  const res = await page.request.get(`${origin}/api/prefs`)
  expect(res.ok()).toBe(true)
  const prefs = (await res.json()) as {
    period_items?: { usualCycleDays?: number; usualPeriodDays?: number }
  }
  expect(prefs.period_items).toMatchObject({
    usualCycleDays: 30,
    usualPeriodDays: 6,
  })
})

test('相邻两个月每日记录趁空闲先取好，不挡翻页，断网不取', async ({
  page,
}, testInfo) => {
  const serverToday = shanghaiToday()
  const browserToday = addDays(serverToday, -40)
  const currentYm = ymKeyOfDate(browserToday)
  const prevYm = shiftYm(currentYm, -1)
  const nextYm = shiftYm(currentYm, 1)
  const { origin } = await prepare(page, testInfo, 81, {
    browserToday,
    cycles: [[addDays(browserToday, -12), addDays(browserToday, -8)]],
  })
  const nextDay =
    nextYm === ymKeyOfDate(serverToday)
      ? Math.min(15, parseDateParts(serverToday)!.day)
      : 15
  const nextDate = `${nextYm}-${String(nextDay).padStart(2, '0')}`
  await seedLog(page, origin, nextDate, 'heavy', serverToday)

  const requestedMonths: string[] = []
  let releaseNext!: () => void
  const nextGate = new Promise<void>((resolve) => {
    releaseNext = resolve
  })
  await page.route('**/api/period/logs**', async (route) => {
    const url = new URL(route.request().url())
    const month = (url.searchParams.get('from') ?? '').slice(0, 7)
    requestedMonths.push(month)
    if (month === nextYm) await nextGate
    await route.continue()
  })
  await gotoCalendar(page)
  await enterFlower(page)
  await expect
    .poll(() => requestedMonths.includes(prevYm), { timeout: 8000 })
    .toBe(true)
  await expect
    .poll(() => requestedMonths.includes(nextYm), { timeout: 8000 })
    .toBe(true)

  // 邻月取数卡着也照样能翻过去；取回来以后圆点补上。
  await dragHorizontal(page, page.locator('.hd-cal .hd-pages'), 'left')
  const nextMonth = Number(nextYm.slice(5, 7))
  await expect(page.locator('.hd-topbar__titles h1')).toContainText(
    `${nextMonth}月`,
    { timeout: 5000 },
  )
  releaseNext()
  await expect(
    cellIn(nowPage(page), nextDate).locator('.hd-cell__marks i'),
  ).toHaveCount(3)

  // 断网不取：切到隔三个月的月份，不发这一页的日志请求。
  const targetYm = shiftYm(nextYm, 3)
  await page.context().setOffline(true)
  await expect(page.locator('.hd-offline')).toBeVisible()
  requestedMonths.length = 0
  await page.locator('.hd-back').click()
  const targetPair = yearMonthPairKey(targetYm)
  await page.locator(`.hd-mini[data-ym="${targetPair}"]`).click()
  const targetMonth = Number(targetYm.slice(5, 7))
  await expect(page.locator('.hd-topbar__titles h1')).toContainText(
    `${targetMonth}月`,
    { timeout: 5000 },
  )
  await page.waitForTimeout(300)
  expect(requestedMonths.includes(targetYm)).toBe(false)
})

test('普通日历翻到别的月，进花期先看同一个月，切回来还在那个月', async ({
  page,
}, testInfo) => {
  const serverToday = shanghaiToday()
  const { origin } = await prepare(page, testInfo, 82, {
    browserToday: serverToday,
    cycles: [[addDays(serverToday, -12), addDays(serverToday, -8)]],
  })
  const currentYm = ymKeyOfDate(serverToday)
  const prevYm = shiftYm(currentYm, -1)
  const prevPair = yearMonthPairKey(prevYm)
  const prevMonth = Number(prevYm.slice(5, 7))
  await gotoCalendar(page)
  await page.getByRole('button', { name: /^看 \d{4} 年的年历$/ }).click()
  await page.locator(`.hd-mini[data-ym="${prevPair}"]`).click()
  await expect(
    page.getByRole('heading', { name: `${prevMonth}月`, level: 1 }),
  ).toBeVisible({ timeout: 5000 })
  await enterFlower(page)
  await expect(page.locator('.hd-topbar__titles h1')).toContainText(
    `${prevMonth}月`,
  )
  await page
    .getByRole('button', { name: '回到普通日历', exact: true })
    .click()
  await expect(
    page.getByRole('heading', { name: `${prevMonth}月`, level: 1 }),
  ).toBeVisible({ timeout: 5000 })
  await enterFlower(page)
  await expect(page.locator('.hd-topbar__titles h1')).toContainText(
    `${prevMonth}月`,
  )
  expect(origin.length).toBeGreaterThan(0)
})

test('花期往下滚一段再点开一天收回：回到点开前的滚动位置', async ({
  page,
}, testInfo) => {
  const serverToday = shanghaiToday()
  const { origin } = await prepare(page, testInfo, 84, {
    browserToday: serverToday,
    cycles: [[addDays(serverToday, -12), addDays(serverToday, -8)]],
  })
  expect(origin.length).toBeGreaterThan(0)
  await gotoCalendar(page)
  await enterFlower(page)
  const target = serverToday
  const cell = cellIn(nowPage(page), target)
  await cell.evaluate((element) => {
    const top = element.getBoundingClientRect().top + window.scrollY
    window.scrollTo(0, Math.max(120, top - 120))
  })
  const scrollBefore = await page.evaluate(() => Math.round(window.scrollY))
  expect(scrollBefore).toBeGreaterThan(80)
  await cell.click()
  await expect(page.locator('.hd-flowerpage')).toHaveAttribute('data-day', '')
  await expect(page.locator('.hd-dayview')).toBeVisible()
  // 展开时月历回到最上面，收起后回到原来滚到的位置
  await cell.click()
  await expect(page.locator('.hd-flowerpage')).not.toHaveAttribute(
    'data-day',
    '',
  )
  await expect
    .poll(() => page.evaluate(() => Math.round(window.scrollY)))
    .toBe(scrollBefore)
})

test('备注回应丢了写没存上：焦点、切回这一天、回前台各重存一次后消掉', async ({
  page,
}, testInfo) => {
  const serverToday = shanghaiToday()
  const { origin } = await prepare(page, testInfo, 85, {
    browserToday: serverToday,
    cycles: [[addDays(serverToday, -12), addDays(serverToday, -8)]],
  })
  const drop = new Set<string>()
  let noteRequests = 0
  await page.route('**/api/period/logs/**', async (route) => {
    if (route.request().method() !== 'PATCH') {
      await route.continue()
      return
    }
    const body = (route.request().postDataJSON() ?? {}) as { note?: string }
    if (typeof body.note === 'string' && body.note.includes('重存')) {
      noteRequests += 1
    }
    if (typeof body.note === 'string' && drop.has(body.note)) {
      drop.delete(body.note)
      const response = await route.fetch()
      expect(response.ok()).toBe(true)
      await route.abort('failed')
      return
    }
    await route.continue()
  })
  await gotoCalendar(page)
  await enterFlower(page)
  const now = nowPage(page)
  const card = page.locator('.hd-dayview')
  await cellIn(now, serverToday).click()
  await expect(card).toHaveAttribute('data-date', serverToday)
  const note = card.locator('textarea')

  // 1. 回应丢了：服务器其实存上了，框里写「没存上」；重新点进输入框再存一次就消掉。
  drop.add('焦点重存')
  await note.fill('焦点重存')
  await note.blur()
  await expect(card.getByText('没存上')).toBeVisible({ timeout: 5000 })
  await note.focus()
  await expect(card.getByText('没存上')).toHaveCount(0, { timeout: 5000 })
  expect(await serverNote(page, origin, serverToday)).toBe('焦点重存')

  // 2. 切回这一天：收起再点开同一天，自动再存一次。
  drop.add('切回重存')
  await note.fill('切回重存')
  await note.blur()
  await expect(card.getByText('没存上')).toBeVisible({ timeout: 5000 })
  await cellIn(now, serverToday).click()
  await expect(page.locator('.hd-flowerpage')).not.toHaveAttribute(
    'data-day',
    '',
  )
  await cellIn(now, serverToday).click()
  await expect(card.getByText('没存上')).toHaveCount(0, { timeout: 5000 })
  expect(await serverNote(page, origin, serverToday)).toBe('切回重存')

  // 3. 回到前台：切回可见时再存一次。
  drop.add('前台重存')
  await card.locator('textarea').fill('前台重存')
  await card.locator('textarea').blur()
  await expect(card.getByText('没存上')).toBeVisible({ timeout: 5000 })
  await page.evaluate(() => {
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await expect(card.getByText('没存上')).toHaveCount(0, { timeout: 5000 })
  expect(await serverNote(page, origin, serverToday)).toBe('前台重存')
  // 服务器上已经是这份草稿：只看一眼就消掉，不再重存一次。
  expect(noteRequests).toBe(3)
})

test('自动重存前先看服务器：另一台设备改过，不盖掉；自己改字才存', async ({
  page,
  browser,
}, testInfo) => {
  const serverToday = shanghaiToday()
  const { origin } = await prepare(page, testInfo, 87, {
    browserToday: serverToday,
    cycles: [[addDays(serverToday, -12), addDays(serverToday, -8)]],
  })
  const user = accountAt(testInfo, 'categoryUsers', 87)
  const contextB = await browser.newContext({
    baseURL: origin,
    timezoneId: 'Asia/Shanghai',
    viewport: { width: 390, height: 844 },
  })
  try {
    const pageB = await contextB.newPage()
    await loginApi(pageB, origin, user)

    await gotoCalendar(page)
    await enterFlower(page)
    const now = nowPage(page)
    const card = page.locator('.hd-dayview')
    await cellIn(now, serverToday).click()
    await expect(card).toHaveAttribute('data-date', serverToday)
    const note = card.locator('textarea')

    // 甲断网打字：没存上，草稿留在框里。
    await note.fill('甲断网写的')
    await page.context().setOffline(true)
    await expect(card.getByText('没存上')).toBeVisible({ timeout: 5000 })
    await expect(note).toHaveValue('甲断网写的')

    // 乙用同一个账号登录（另一个浏览器上下文），把同一天的备注改成新的。
    const patched = await pageB.request.patch(
      `${origin}/api/period/logs/${serverToday}`,
      {
        headers: { origin },
        data: { note: '乙改的', today: serverToday },
      },
    )
    expect(patched.ok(), await patched.text()).toBe(true)
    expect(await serverNote(page, origin, serverToday)).toBe('乙改的')

    const exactNoteGet = () =>
      page.waitForResponse((response) => {
        const url = new URL(response.url())
        return (
          response.request().method() === 'GET' &&
          url.pathname === '/api/period/logs' &&
          url.searchParams.get('from') === serverToday &&
          url.searchParams.get('to') === serverToday
        )
      })
    const expectStillB = async (): Promise<void> => {
      await expect(note).toHaveValue('甲断网写的')
      await expect(card.getByText('没存上')).toBeVisible()
      expect(await serverNote(page, origin, serverToday)).toBe('乙改的')
    }

    // 甲联网：先取服务器，发现是乙写的，不自动存。
    const onlineGet = exactNoteGet()
    await page.context().setOffline(false)
    expect((await onlineGet).ok()).toBe(true)
    await expectStillB()

    // 点进框：先取服务器，还是不自动存。
    const focusGet = exactNoteGet()
    await note.focus()
    expect((await focusGet).ok()).toBe(true)
    await expectStillB()

    // 切后台再回前台：先取服务器，还是不自动存。
    await page.evaluate(() => {
      Object.defineProperty(document, 'visibilityState', {
        configurable: true,
        get: () => 'hidden',
      })
      document.dispatchEvent(new Event('visibilitychange'))
    })
    const visibleGet = exactNoteGet()
    await page.evaluate(() => {
      Object.defineProperty(document, 'visibilityState', {
        configurable: true,
        get: () => 'visible',
      })
      document.dispatchEvent(new Event('visibilitychange'))
    })
    expect((await visibleGet).ok()).toBe(true)
    await expectStillB()

    // 甲自己再动手改字：按他最后写的存。
    await note.fill('甲最后写的')
    await note.blur()
    await expect
      .poll(() => serverNote(page, origin, serverToday), { timeout: 5000 })
      .toBe('甲最后写的')
    await expect(card.getByText('没存上')).toHaveCount(0, { timeout: 5000 })
    await expect(note).toHaveValue('甲最后写的')
  } finally {
    await contextB.close()
  }
})

test('退出花期后备注自己存：回普通日历或去我的页联网都存回原来那天', async ({
  page,
}, testInfo) => {
  const serverToday = shanghaiToday()
  const { origin } = await prepare(page, testInfo, 88, {
    browserToday: serverToday,
    cycles: [[addDays(serverToday, -12), addDays(serverToday, -8)]],
  })
  const notePatches: Array<{ date: string; note: string }> = []
  page.on('request', (request) => {
    if (
      request.method() !== 'PATCH' ||
      !request.url().includes('/api/period/logs/')
    ) {
      return
    }
    const body = (request.postDataJSON() ?? {}) as { note?: string }
    if (typeof body.note === 'string') {
      const date = decodeURIComponent(
        new URL(request.url()).pathname.split('/').pop() ?? '',
      )
      notePatches.push({ date, note: body.note })
    }
  })

  await gotoCalendar(page)
  await enterFlower(page)
  const now = nowPage(page)
  const card = page.locator('.hd-dayview')
  await cellIn(now, serverToday).click()
  await expect(card).toHaveAttribute('data-date', serverToday)

  // 1. 断网打字，退出花期回到普通日历，再联网：自己存回原来那天。
  await card.locator('textarea').fill('退出花期后自己存')
  await page.context().setOffline(true)
  await expect(card.getByText('没存上')).toBeVisible({ timeout: 5000 })
  await page
    .getByRole('button', { name: '回到普通日历', exact: true })
    .dispatchEvent('click')
  await expect(page.locator('.hd-flowerpage')).toHaveCount(0)
  expect(await serverNote(page, origin, serverToday)).toBeNull()
  const beforeFirstOnline = notePatches.length
  await page.context().setOffline(false)
  await expectServerNote(page, origin, serverToday, '退出花期后自己存')
  await expect
    .poll(() => notePatches.length)
    .toBe(beforeFirstOnline + 1)

  // 2. 再断网打字，离开日历去「我的」页，再联网：也自己存。
  await enterFlower(page)
  await cellIn(now, serverToday).click()
  await expect(card).toHaveAttribute('data-date', serverToday)
  await card.locator('textarea').fill('去我的页后自己存')
  await page.context().setOffline(true)
  await expect(card.getByText('没存上')).toBeVisible({ timeout: 5000 })
  await page
    .getByRole('navigation', { name: '主导航' })
    .getByRole('link', { name: '我的' })
    .click()
  await expect(page).toHaveURL(/\/me$/)
  await expect(
    page.getByRole('heading', { name: '我的', level: 1 }),
  ).toBeVisible({ timeout: 15000 })
  expect(await serverNote(page, origin, serverToday)).toBe('退出花期后自己存')
  const beforeSecondOnline = notePatches.length
  await page.context().setOffline(false)
  await expectServerNote(page, origin, serverToday, '去我的页后自己存')
  await expect
    .poll(() => notePatches.length)
    .toBe(beforeSecondOnline + 1)
  expect(notePatches.at(-1)).toEqual({
    date: serverToday,
    note: '去我的页后自己存',
  })
})

test('没有没存上的备注时联网和回前台不发任何月经请求', async ({
  page,
}, testInfo) => {
  const serverToday = shanghaiToday()
  await prepare(page, testInfo, 89, {
    browserToday: serverToday,
    cycles: [[addDays(serverToday, -12), addDays(serverToday, -8)]],
  })
  await gotoCalendar(page)
  await enterFlower(page)
  await page
    .getByRole('button', { name: '回到普通日历', exact: true })
    .dispatchEvent('click')
  await expect(page.locator('.hd-flowerpage')).toHaveCount(0)
  await page
    .getByRole('navigation', { name: '主导航' })
    .getByRole('link', { name: '我的' })
    .click()
  await expect(page).toHaveURL(/\/me$/)
  await expect(
    page.getByRole('heading', { name: '我的', level: 1 }),
  ).toBeVisible({ timeout: 15000 })

  const periodRequests: string[] = []
  page.on('request', (request) => {
    const url = new URL(request.url())
    if (url.pathname.startsWith('/api/period')) periodRequests.push(url.pathname)
  })
  await page.context().setOffline(true)
  await page.context().setOffline(false)
  await page.evaluate(() => {
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await page.waitForTimeout(400)
  expect(periodRequests).toEqual([])
})
