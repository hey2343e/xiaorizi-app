/// <reference lib="dom" />
import { expect, test } from '@playwright/test'
import type { Locator, Page, Route } from '@playwright/test'
import { accountAt } from './accounts.ts'
import {
  createEvent,
  loginWith,
  logoutViaUi,
} from './calendar-data-helpers.ts'
import {
  dialog,
  prepareAgendaStyleUser,
} from './calendar-edit-helpers.ts'
import { DEFAULT_EFFECTS } from '../../shared/schemas/index.ts'

async function patchEffects(
  page: Page,
  effects: Record<string, unknown>,
): Promise<void> {
  const status = await page.evaluate(async (payload) => {
    const res = await fetch('/api/prefs', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ effects: payload }),
    })
    return res.status
  }, effects)
  expect(status).toBe(200)
}

async function readServerEffects(
  page: Page,
): Promise<Record<string, unknown>> {
  return page.evaluate(async () => {
    const res = await fetch('/api/prefs')
    const body = (await res.json()) as {
      effects: Record<string, unknown>
    }
    return body.effects
  })
}

async function switchView(page: Page, name: string): Promise<void> {
  await page
    .getByRole('radiogroup', { name: '看哪种' })
    .getByRole('radio', { name, exact: true })
    .click()
}

function styleRadio(page: Page): Locator {
  return page.getByRole('radiogroup', { name: '列表样子' })
}

test('1. 外观里换列表样子：预览能勾不发请求、选了两边一起变、刷新和换设备还在', async ({
  page,
  browser,
}, testInfo) => {
  const user = accountAt(testInfo, 'todayUsers', 1)
  await prepareAgendaStyleUser(page, testInfo, 'todayUsers', 1)
  await patchEffects(page, { ...DEFAULT_EFFECTS, festival: false })
  await page.goto('/settings/appearance')
  await expect(
    page.getByRole('heading', { name: '外观', level: 1 }),
  ).toBeVisible()
  // 第二级外观里「日历样子」在前三行，「节日装扮」在它后面
  const appearanceTitles = await page
    .locator('.hd-row--setting .hd-row__title')
    .allTextContents()
  expect(appearanceTitles.slice(0, 3)).toEqual(['颜色', '做完以后', '日历样子'])
  expect(appearanceTitles.indexOf('日历样子')).toBeLessThan(
    appearanceTitles.indexOf('节日装扮'),
  )
  await page.getByRole('link', { name: '日历样子' }).click()
  await expect(page).toHaveURL(/\/settings\/calendar-look$/)
  await expect(
    page.getByRole('heading', { name: '日历样子', level: 1 }),
  ).toBeVisible()
  await expect(
    styleRadio(page).getByRole('radio', { name: '卡片' }),
  ).toBeChecked()
  const styleRow = page
    .locator('.hd-row--pick')
    .filter({ hasText: '列表样子' })
  await expect(styleRow).toBeVisible()
  await expect(
    styleRow.getByRole('button', { name: '预览列表样子' }),
  ).toBeVisible()
  // 位置在翻页效果、日视图换天下面
  const rowTexts = await page
    .locator('.hd-row--pick')
    .evaluateAll((elements) =>
      elements.map((element) => element.textContent?.trim() ?? ''),
    )
  const styleIndex = rowTexts.findIndex((text) => text.includes('列表样子'))
  const turnIndex = rowTexts.findIndex((text) => text.includes('翻页效果'))
  const dayTurnIndex = rowTexts.findIndex((text) => text.includes('日视图换天'))
  expect(styleIndex).toBeGreaterThan(turnIndex)
  expect(styleIndex).toBeGreaterThan(dayTurnIndex)

  await styleRow.getByRole('button', { name: '预览列表样子' }).click()
  const sheet = dialog(page, '列表样子')
  await expect(sheet).toBeVisible()
  const sample = sheet.locator('.hd-agenda')
  const sampleDays = sample.locator('.hd-agenda__day')
  await expect(sample).toHaveAttribute('data-style', 'card')
  await expect(sampleDays).toHaveCount(2)
  await expect(sampleDays.nth(0)).toContainText('今天')
  await expect(sampleDays.nth(0)).toContainText('取快递')
  await expect(sampleDays.nth(0)).toContainText('交实验报告')
  await expect(sampleDays.nth(1)).toContainText('明天')
  await expect(sampleDays.nth(1)).toContainText('和朋友吃饭')
  // 小样不能点开、不能左滑，里面没有可点的修改按钮和左滑行
  await expect(sheet.locator('.hd-swipe')).toHaveCount(0)
  await expect(
    sheet.getByRole('button', { name: /点开修改/ }),
  ).toHaveCount(0)

  // 预览里勾选只在本弹窗有效，不发任何请求
  const requests: string[] = []
  page.on('request', (request) => {
    const url = new URL(request.url())
    if (url.pathname.startsWith('/api/')) {
      requests.push(`${request.method()} ${url.pathname}`)
    }
  })
  const doneBox = sampleDays
    .nth(0)
    .getByRole('checkbox', { name: '完成：取快递' })
  await expect(doneBox).toBeChecked()
  await doneBox.click()
  await expect(
    sampleDays
      .nth(0)
      .locator('.hd-row')
      .filter({ hasText: '取快递' }),
  ).not.toHaveAttribute('data-done', '')
  await doneBox.click()
  await expect(
    sampleDays
      .nth(0)
      .locator('.hd-row')
      .filter({ hasText: '取快递' }),
  ).toHaveAttribute('data-done', '')
  const rowClick = sampleDays
    .nth(0)
    .locator('.hd-row')
    .filter({ hasText: '取快递' })
  await rowClick.click()
  await expect(sheet).toBeVisible()
  await expect(sheet.locator('.hd-row').filter({ hasText: '取快递' })).toHaveCount(
    1,
  )
  expect(requests).toEqual([])

  // 弹窗里选日期在左：两边马上一起变，不发新请求以外的东西；存到服务器
  await sheet
    .getByRole('radiogroup', { name: '列表样子' })
    .getByRole('radio', { name: '日期在左' })
    .click()
  await expect(sample).toHaveAttribute('data-style', 'side')
  await expect(
    styleRadio(page).getByRole('radio', { name: '日期在左' }),
  ).toBeChecked()
  const sampleDate = sampleDays.nth(0).locator('.hd-agenda__date')
  await expect(sampleDate).toContainText('24')
  await expect(sampleDate).toContainText('周四')
  await expect(sampleDate.locator('svg')).toHaveCount(1)
  await expect(sampleDays.nth(0)).toContainText('今天')
  await expect.poll(async () => readServerEffects(page)).toMatchObject({
    listStyle: 'side',
  })
  await sheet.getByRole('button', { name: '好了', exact: true }).click()
  await expect(sheet).toHaveCount(0)
  await expect(
    styleRadio(page).getByRole('radio', { name: '日期在左' }),
  ).toBeChecked()

  // 刷新还在
  await page.reload()
  await expect(
    page.getByRole('heading', { name: '日历样子', level: 1 }),
  ).toBeVisible()
  await expect(
    styleRadio(page).getByRole('radio', { name: '日期在左' }),
  ).toBeChecked()

  // 换设备（新浏览器上下文）登录同一个人，列表也是日期在左
  const contextB = await browser.newContext({
    baseURL: testInfo.project.use.baseURL,
    viewport: { width: 390, height: 844 },
    timezoneId: 'Asia/Shanghai',
  })
  const pageB = await contextB.newPage()
  await loginWith(pageB, user)
  await pageB.goto('/calendar')
  await expect(
    pageB.getByRole('radiogroup', { name: '看哪种' }),
  ).toBeVisible({ timeout: 15000 })
  await switchView(pageB, '列表')
  await expect(pageB.locator('.hd-cal.hd-agenda')).toHaveAttribute(
    'data-style',
    'side',
  )
  await pageB.goto('/settings/calendar-look')
  await expect(
    pageB.getByRole('heading', { name: '日历样子', level: 1 }),
  ).toBeVisible()
  await expect(
    styleRadio(pageB).getByRole('radio', { name: '日期在左' }),
  ).toBeChecked()
  await contextB.close()
})

test('2. 旧数据没有列表样子、值不认识都按卡片显示，别的格子不受影响', async ({
  page,
}, testInfo) => {
  await prepareAgendaStyleUser(page, testInfo, 'todayUsers', 2)
  await patchEffects(page, {
    ...DEFAULT_EFFECTS,
    festival: false,
    strike: 'marker',
    listStyle: 'side',
    noteFlat: true,
  })
  let mode: 'missing' | 'unknown' = 'missing'
  interface PrefsLike {
    effects?: Record<string, unknown>
    prefs?: { effects?: Record<string, unknown> }
  }
  const alter = async (route: Route): Promise<void> => {
    if (route.request().method() !== 'GET') {
      await route.continue()
      return
    }
    const response = await route.fetch()
    const body = (await response.json()) as PrefsLike
    const effects = body.prefs?.effects ?? body.effects
    if (effects) {
      if (mode === 'missing') delete effects.listStyle
      else effects.listStyle = 'weird'
    }
    await route.fulfill({ response, body: JSON.stringify(body) })
  }
  await page.route('**/api/auth/me', alter)

  for (const next of ['missing', 'unknown'] as const) {
    mode = next
    await page.goto('/calendar')
    await expect(
      page.getByRole('radiogroup', { name: '看哪种' }),
    ).toBeVisible({ timeout: 15000 })
    await switchView(page, '列表')
    await expect(page.locator('.hd-cal.hd-agenda')).toHaveAttribute(
      'data-style',
      'card',
    )
    await page.goto('/settings/calendar-look')
    await expect(
      page.getByRole('heading', { name: '日历样子', level: 1 }),
    ).toBeVisible()
    await expect(
      styleRadio(page).getByRole('radio', { name: '卡片' }),
    ).toBeChecked()
    await page.goto('/settings/done-place')
    await expect(
      page.getByRole('heading', { name: '做完以后', level: 1 }),
    ).toBeVisible()
    await expect(
      page
        .getByRole('radiogroup', { name: '横线' })
        .getByRole('radio', { name: '马克笔' }),
    ).toBeChecked()
    await page.goto('/settings/appearance')
    await expect(
      page.getByRole('heading', { name: '外观', level: 1 }),
    ).toBeVisible()
    await expect(
      page.getByRole('switch', { name: '粘住便利贴的角' }),
    ).toBeChecked()
  }
  await page.unroute('**/api/auth/me')
})

test('3. 换人登录：甲选日期在左，乙看到默认卡片，甲再登录还是日期在左', async ({
  page,
}, testInfo) => {
  const userA = accountAt(testInfo, 'todayUsers', 3)
  const userB = accountAt(testInfo, 'todayUsers', 4)
  await prepareAgendaStyleUser(page, testInfo, 'todayUsers', 3)
  await patchEffects(page, { ...DEFAULT_EFFECTS, festival: false })
  await page.goto('/settings/calendar-look')
  await expect(
    page.getByRole('heading', { name: '日历样子', level: 1 }),
  ).toBeVisible()
  await styleRadio(page)
    .getByRole('radio', { name: '日期在左' })
    .click()
  await expect.poll(async () => readServerEffects(page)).toMatchObject({
    listStyle: 'side',
  })
  await logoutViaUi(page)

  await loginWith(page, userB)
  await page.goto('/calendar')
  await expect(
    page.getByRole('radiogroup', { name: '看哪种' }),
  ).toBeVisible({ timeout: 15000 })
  await switchView(page, '列表')
  await expect(page.locator('.hd-cal.hd-agenda')).toHaveAttribute(
    'data-style',
    'card',
  )
  await page.goto('/settings/calendar-look')
  await expect(
    page.getByRole('heading', { name: '日历样子', level: 1 }),
  ).toBeVisible()
  await expect(
    styleRadio(page).getByRole('radio', { name: '卡片' }),
  ).toBeChecked()
  await logoutViaUi(page)

  await loginWith(page, userA)
  await page.goto('/settings/calendar-look')
  await expect(
    page.getByRole('heading', { name: '日历样子', level: 1 }),
  ).toBeVisible()
  await expect(
    styleRadio(page).getByRole('radio', { name: '日期在左' }),
  ).toBeChecked()
})

test('4. 换了列表样子回到列表还停在同一天，展开的不收起，不多取数据', async ({
  page,
}, testInfo) => {
  await prepareAgendaStyleUser(page, testInfo, 'todayUsers', 5)
  await patchEffects(page, { ...DEFAULT_EFFECTS, festival: false })
  await createEvent(page, {
    title: '每天',
    date: '2026-12-24',
    startTime: '09:00',
    endTime: '10:00',
    repeat: { type: 'daily' },
  })
  for (const [index, date] of [
    '2026-12-23',
    '2026-12-22',
    '2026-12-21',
    '2026-12-20',
  ].entries()) {
    await createEvent(page, {
      title: `过期 ${index + 1}`,
      date,
      kind: 'deadline',
      startTime: '18:00',
    })
  }
  const requests: string[] = []
  page.on('request', (request) => {
    const url = new URL(request.url())
    if (url.pathname === '/api/events' && request.method() === 'GET') {
      requests.push(
        `${url.searchParams.get('from')}..${url.searchParams.get('to')}`,
      )
    }
  })
  await page.goto('/calendar')
  await expect(
    page.getByRole('radiogroup', { name: '看哪种' }),
  ).toBeVisible({ timeout: 15000 })
  await switchView(page, '列表')
  await expect(page.locator('.hd-cal.hd-agenda')).toHaveAttribute(
    'data-style',
    'card',
  )
  const late = page.locator('.hd-agenda__day[aria-label="以前没做完的"]')
  await expect(late).toBeVisible()
  await late.getByRole('button', { name: '还有 2 个', exact: true }).click()
  await expect(late.locator('.hd-row__title')).toHaveText([
    '过期 1',
    '过期 2',
    '过期 3',
    '过期 4',
  ])
  const scroll = page.locator('.hd-agenda__scroll')
  await expect(scroll).not.toHaveAttribute('data-chunking', '')
  const target = page.locator('.hd-agenda__day[data-day="2027-01-10"]')
  await expect(target).toHaveCount(1)
  await scroll.evaluate((element) => {
    const day = element.querySelector<HTMLElement>(
      '[data-day="2027-01-10"]',
    )
    if (!day) throw new Error('列表里还没有 1 月 10 日')
    element.scrollTop = day.offsetTop - 8
    element.dispatchEvent(new Event('scroll'))
  })
  await expect(
    page.getByRole('heading', { name: '1月', level: 1 }),
  ).toBeVisible()
  await expect
    .poll(() => [...new Set(requests)].sort())
    .toEqual(['2026-11-01..2027-01-31', '2027-02-01..2027-02-28'])
  requests.length = 0

  // 从列表去我的 → 外观，改成日期在左，再回来
  await page
    .getByRole('navigation', { name: '主导航' })
    .getByRole('link', { name: '我的' })
    .click()
  await expect(page).toHaveURL(/\/me$/)
  await page.getByRole('link', { name: '外观' }).click()
  await expect(
    page.getByRole('heading', { name: '外观', level: 1 }),
  ).toBeVisible()
  await page.getByRole('link', { name: '日历样子' }).click()
  await expect(
    page.getByRole('heading', { name: '日历样子', level: 1 }),
  ).toBeVisible()
  await styleRadio(page)
    .getByRole('radio', { name: '日期在左' })
    .click()
  await expect.poll(async () => readServerEffects(page)).toMatchObject({
    listStyle: 'side',
  })
  await page.getByRole('button', { name: '返回外观' }).click()
  await expect(page).toHaveURL(/\/settings\/appearance$/)
  await page.getByRole('button', { name: '返回我的' }).click()
  await expect(page).toHaveURL(/\/me$/)
  await page
    .getByRole('navigation', { name: '主导航' })
    .getByRole('link', { name: '日历' })
    .click()
  await expect(page).toHaveURL(/\/calendar$/)
  await expect(
    page.getByRole('radiogroup', { name: '看哪种' })
      .getByRole('radio', { name: '列表', exact: true }),
  ).toBeChecked()
  await expect(page.locator('.hd-cal.hd-agenda')).toHaveAttribute(
    'data-style',
    'side',
  )
  await expect(
    page.getByRole('heading', { name: '1月', level: 1 }),
  ).toBeVisible()
  const restored = page.locator('.hd-agenda__day[data-day="2027-01-10"]')
  await expect(restored).toBeVisible()
  await expect
    .poll(async () => {
      const box = await scroll.boundingBox()
      const day = await restored.boundingBox()
      return box && day ? Math.round(day.y - box.y) : 999
    })
    .toBeLessThan(120)
  const lateBack = page.locator(
    '.hd-agenda__day[aria-label="以前没做完的"]',
  )
  await expect(lateBack.locator('.hd-row__title')).toHaveText([
    '过期 1',
    '过期 2',
    '过期 3',
    '过期 4',
  ])
  await expect(
    lateBack.getByRole('button', { name: '收起', exact: true }),
  ).toBeVisible()
  // 回到列表只重取同一段，不多取别的月份
  expect([...new Set(requests)].sort()).toEqual([
    '2026-11-01..2027-01-31',
    '2027-02-01..2027-02-28',
  ])
})
