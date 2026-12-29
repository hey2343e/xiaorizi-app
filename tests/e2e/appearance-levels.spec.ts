/// <reference lib="dom" />
import { expect, test } from '@playwright/test'
import type { Locator, Page, TestInfo } from '@playwright/test'
import { v7 as uuidv7 } from 'uuid'
import { accountAt } from './accounts.ts'
import { clickNav, expectTodayPage } from './helpers.ts'
import { installClock } from './calendar-data-helpers.ts'
import {
  DEFAULT_EFFECTS,
  DEFAULT_THEME,
} from '../../shared/schemas/index.ts'

const FIXED = new Date('2026-12-24T09:00:00+08:00')

async function apiOrigin(page: Page): Promise<string> {
  const res = await page.request.get('/api/setup/status')
  expect(res.ok()).toBe(true)
  return new URL(res.url()).origin
}

async function prepare(
  page: Page,
  testInfo: TestInfo,
  slot: number,
  options: { theme?: typeof DEFAULT_THEME; effects?: Record<string, unknown> } = {},
): Promise<{ origin: string }> {
  await installClock(page, FIXED)
  await page.clock.pauseAt(FIXED)
  const origin = await apiOrigin(page)
  const user = accountAt(testInfo, 'todayUsers', slot)
  const login = await page.request.post(`${origin}/api/auth/login`, {
    headers: { origin },
    data: { username: user.username, password: user.password },
  })
  expect(login.ok(), `${user.username} 登录`).toBe(true)
  const reset = await page.request.patch(`${origin}/api/prefs`, {
    headers: { origin },
    data: {
      theme: options.theme ?? DEFAULT_THEME,
      effects: {
        ...DEFAULT_EFFECTS,
        festival: false,
        ...options.effects,
      },
    },
  })
  expect(reset.ok()).toBe(true)
  return { origin }
}

async function serverPrefs(page: Page): Promise<Record<string, unknown>> {
  return page.evaluate(async () => {
    const res = await fetch('/api/prefs')
    return (await res.json()) as Record<string, unknown>
  })
}

async function createEventApi(
  page: Page,
  origin: string,
  title: string,
  startTime: string,
  endTime: string,
): Promise<string> {
  const id = uuidv7()
  const saveId = uuidv7()
  const res = await page.request.post(`${origin}/api/events`, {
    headers: { origin, 'content-type': 'application/json' },
    data: {
      id,
      saveId,
      kind: 'event',
      title,
      note: '',
      date: '2026-12-24',
      allDay: false,
      startTime,
      endTime,
      categoryId: null,
      remindMinutes: null,
      repeat: { type: 'none' },
    },
  })
  expect(res.status(), await res.text()).toBe(201)
  return id
}

async function completeApi(
  page: Page,
  origin: string,
  eventId: string,
): Promise<void> {
  const res = await page.request.put(
    `${origin}/api/events/${eventId}/completion`,
    {
      headers: { origin, 'content-type': 'application/json' },
      data: { occurrenceDate: '2026-12-24', completed: true },
    },
  )
  expect(res.status()).toBe(200)
}

async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const metrics = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
    bodyScrollWidth: document.body.scrollWidth,
  }))
  expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.clientWidth)
  expect(metrics.bodyScrollWidth).toBeLessThanOrEqual(metrics.clientWidth)
}

function heading(page: Page, name: string): Locator {
  return page.getByRole('heading', { name, level: 1 })
}

async function appearanceRows(page: Page): Promise<Locator> {
  return page.locator('main .hd-card .hd-row')
}

test('1. 外观第二级七行，三个第三级能进、能改、刷新还在、返回对，系统返回一级一级退', async ({
  page,
}, testInfo) => {
  await prepare(page, testInfo, 24)
  await page.goto('/me')
  await expect(heading(page, '我的')).toBeVisible()
  await page.getByRole('link', { name: '外观' }).click()
  await expect(page).toHaveURL(/\/settings\/appearance$/)
  await expect(heading(page, '外观')).toBeVisible()
  await expect(page.locator('nav.hd-nav')).toHaveCount(0)

  const rows = await appearanceRows(page)
  await expect(rows).toHaveCount(7)
  await expect(rows.locator('.hd-row__title')).toHaveText([
    '颜色',
    '做完以后',
    '日历样子',
    '节日装扮',
    '导航栏',
    '粘住便利贴的角',
    '添加到桌面',
  ])
  await expect(rows.locator('.hd-row__sub')).toHaveText([
    '底色、马克笔',
    '横线、收起来、排到下面',
    '翻页、换天、列表',
  ])
  for (const title of ['颜色', '做完以后', '日历样子']) {
    const entry = rows.filter({ hasText: title }).first()
    await expect(entry.locator('svg.hd-row__icon')).toHaveCount(1)
  }

  // 颜色
  await page.getByRole('link', { name: '颜色' }).click()
  await expect(page).toHaveURL(/\/settings\/colors$/)
  await expect(heading(page, '颜色')).toBeVisible()
  await expect(
    page.getByRole('button', { name: '返回外观', exact: true }),
  ).toBeVisible()
  await expect(page.locator('nav.hd-nav')).toHaveCount(0)
  await expect(
    page.getByRole('radiogroup', { name: '底色' }).getByRole('radio', { name: '跟随系统' }),
  ).toBeChecked()
  await expect(
    page.getByRole('radiogroup', { name: '马克笔' }).getByRole('radio', { name: '黄' }),
  ).toBeChecked()
  await page
    .getByRole('radiogroup', { name: '底色' })
    .getByRole('radio', { name: '夜间手账' })
    .click()
  await page
    .getByRole('radiogroup', { name: '马克笔' })
    .getByRole('radio', { name: '粉' })
    .click()
  await expect(page.locator('html')).toHaveAttribute('data-paper', 'dark')
  await expect(page.locator('html')).toHaveAttribute('data-marker', 'pink')
  await expect.poll(async () => serverPrefs(page)).toMatchObject({
    theme: { v: 1, marker: 'pink', base: 'dark' },
  })
  await page.reload()
  await expect(heading(page, '颜色')).toBeVisible()
  await expect(
    page.getByRole('radiogroup', { name: '底色' }).getByRole('radio', { name: '夜间手账' }),
  ).toBeChecked()
  await expect(
    page.getByRole('radiogroup', { name: '马克笔' }).getByRole('radio', { name: '粉' }),
  ).toBeChecked()
  await page.getByRole('button', { name: '返回外观', exact: true }).click()
  await expect(page).toHaveURL(/\/settings\/appearance$/)
  await expect(heading(page, '外观')).toBeVisible()

  // 做完以后
  await page.getByRole('link', { name: '做完以后' }).click()
  await expect(page).toHaveURL(/\/settings\/done-place$/)
  await expect(heading(page, '做完以后')).toBeVisible()
  await expect(
    page.getByRole('button', { name: '返回外观', exact: true }),
  ).toBeVisible()
  await expect(
    page.locator('.hd-row--pick > .hd-text-strong'),
  ).toHaveText(['横线', '打完的卡', '今天页做完的日程'])
  await expect(
    page.getByRole('radiogroup', { name: '横线' }).getByRole('radio', { name: '细笔' }),
  ).toBeChecked()
  await expect(
    page.getByRole('radiogroup', { name: '横线' }).getByRole('radio', { name: '马克笔' }),
  ).not.toBeChecked()
  const tuck = page.getByRole('radiogroup', { name: '打完的卡' })
  const plan = page.getByRole('radiogroup', { name: '今天页做完的日程' })
  await expect(tuck.getByRole('radio', { name: '收成一行' })).toBeChecked()
  await expect(plan.getByRole('radio', { name: '收成一行' })).toBeChecked()
  await expect(
    page.getByText('全收成一行，点开能看', { exact: true }),
  ).toHaveCount(2)
  await page
    .getByRole('radiogroup', { name: '横线' })
    .getByRole('radio', { name: '马克笔' })
    .click()
  await tuck.getByRole('radio', { name: '排到下面' }).click()
  await expect(
    page.getByText('划掉，排到没打的下面', { exact: true }),
  ).toBeVisible()
  await plan.getByRole('radio', { name: '排到下面' }).click()
  await expect(
    page.getByText('划掉，排到没做的下面', { exact: true }),
  ).toBeVisible()
  await plan.getByRole('radio', { name: '留在原处' }).click()
  await expect(
    page.getByText('不排序，一直按时间排', { exact: true }),
  ).toBeVisible()
  await expect.poll(async () => serverPrefs(page)).toMatchObject({
    effects: {
      strike: 'marker',
      doneHabits: 'sink',
      doneToday: 'stay',
    },
  })
  await page.reload()
  await expect(heading(page, '做完以后')).toBeVisible()
  await expect(
    page.getByRole('radiogroup', { name: '横线' }).getByRole('radio', { name: '马克笔' }),
  ).toBeChecked()
  await expect(tuck.getByRole('radio', { name: '排到下面' })).toBeChecked()
  await expect(plan.getByRole('radio', { name: '留在原处' })).toBeChecked()
  await expect(
    page.getByText('不排序，一直按时间排', { exact: true }),
  ).toBeVisible()
  await page.getByRole('button', { name: '返回外观', exact: true }).click()
  await expect(page).toHaveURL(/\/settings\/appearance$/)

  // 日历样子
  await page.getByRole('link', { name: '日历样子' }).click()
  await expect(page).toHaveURL(/\/settings\/calendar-look$/)
  await expect(heading(page, '日历样子')).toBeVisible()
  await expect(
    page.locator('.hd-row--pick > .hd-text-strong'),
  ).toHaveText(['翻页效果', '日视图换天', '列表样子'])
  await expect(
    page.getByRole('radiogroup', { name: '翻页效果' }).getByRole('radio', { name: '翻页' }),
  ).toBeChecked()
  await expect(
    page.getByRole('radiogroup', { name: '日视图换天' }).getByRole('radio', { name: '按钮' }),
  ).toBeChecked()
  await expect(
    page.getByRole('radiogroup', { name: '列表样子' }).getByRole('radio', { name: '卡片' }),
  ).toBeChecked()
  await expect(
    page.getByText('点右下角的箭头，左右滑只动画布', { exact: true }),
  ).toBeVisible()
  await page
    .getByRole('radiogroup', { name: '翻页效果' })
    .getByRole('radio', { name: '平移' })
    .click()
  await page
    .getByRole('radiogroup', { name: '日视图换天' })
    .getByRole('radio', { name: '平移' })
    .click()
  await expect(
    page.getByText('左右滑，画布到头了再滑一次就换天', { exact: true }),
  ).toBeVisible()
  await page
    .getByRole('radiogroup', { name: '列表样子' })
    .getByRole('radio', { name: '日期在左' })
    .click()
  await expect.poll(async () => serverPrefs(page)).toMatchObject({
    effects: { monthTurn: 'slide', dayTurn: 'slide', listStyle: 'side' },
  })
  await page.reload()
  await expect(heading(page, '日历样子')).toBeVisible()
  await expect(
    page.getByRole('radiogroup', { name: '翻页效果' }).getByRole('radio', { name: '平移' }),
  ).toBeChecked()
  await expect(
    page.getByRole('radiogroup', { name: '日视图换天' }).getByRole('radio', { name: '平移' }),
  ).toBeChecked()
  await expect(
    page.getByRole('radiogroup', { name: '列表样子' }).getByRole('radio', { name: '日期在左' }),
  ).toBeChecked()
  await page.getByRole('button', { name: '返回外观', exact: true }).click()
  await expect(page).toHaveURL(/\/settings\/appearance$/)

  // 系统返回键一级一级退：外观 → 颜色 → 返回外观 → 返回我的
  await page.getByRole('link', { name: '颜色' }).click()
  await expect(heading(page, '颜色')).toBeVisible()
  await page.goBack()
  await expect(page).toHaveURL(/\/settings\/appearance$/)
  await expect(heading(page, '外观')).toBeVisible()
  await page.getByRole('link', { name: '做完以后' }).click()
  await expect(heading(page, '做完以后')).toBeVisible()
  await page.goBack()
  await expect(page).toHaveURL(/\/settings\/appearance$/)
  await page.goBack()
  await expect(page).toHaveURL(/\/me$/)
  await expect(heading(page, '我的')).toBeVisible()

  // 直接打开第三级网址：返回外观（replace）
  await page.goto('/settings/colors')
  await expect(heading(page, '颜色')).toBeVisible()
  await page.getByRole('button', { name: '返回外观', exact: true }).click()
  await expect(page).toHaveURL(/\/settings\/appearance$/)
  await expect(heading(page, '外观')).toBeVisible()
})

test('2. 外观三级：320 宽、125% 字号、夜间不出格；无障碍检查', async ({
  page,
}, testInfo) => {
  await prepare(page, testInfo, 25, {
    theme: { v: 1, marker: 'pink', base: 'dark' },
  })
  const errors: string[] = []
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text())
  })
  page.on('pageerror', (error) => errors.push(error.message))
  await page.setViewportSize({ width: 320, height: 760 })

  const pages: Array<[string, string, string]> = [
    ['/settings/appearance', '外观', '返回我的'],
    ['/settings/colors', '颜色', '返回外观'],
    ['/settings/done-place', '做完以后', '返回外观'],
    ['/settings/calendar-look', '日历样子', '返回外观'],
  ]
  for (const [path, title, backName] of pages) {
    await page.goto(path)
    await expect(heading(page, title)).toBeVisible({ timeout: 15000 })
    await expect(page.locator('html')).toHaveAttribute('data-paper', 'dark')
    await page.evaluate(() => {
      document.documentElement.style.fontSize = '125%'
    })
    await expectNoHorizontalOverflow(page)
    const cardOverflow = await page.locator('main .hd-card').evaluate((card) => ({
      scrollWidth: card.scrollWidth,
      clientWidth: card.clientWidth,
    }))
    expect(cardOverflow.scrollWidth, path).toBeLessThanOrEqual(
      cardOverflow.clientWidth + 1,
    )
    const audit = await page.evaluate(() => {
      const h1 = [...document.querySelectorAll('h1')]
      const controls = [
        ...document.querySelectorAll(
          'button, a, input, select, textarea, [role="radio"], [role="switch"], [role="checkbox"]',
        ),
      ]
      const unnamed = controls
        .filter((element) => {
          const aria = element.getAttribute('aria-label')?.trim() ?? ''
          const labelBy = element.getAttribute('aria-labelledby')?.trim() ?? ''
          const text = (element.textContent ?? '').trim()
          return aria === '' && labelBy === '' && text === ''
        })
        .map((element) => element.outerHTML.slice(0, 80))
      const groups = [...document.querySelectorAll('[role="radiogroup"]')]
      const unnamedGroups = groups.filter(
        (group) => (group.getAttribute('aria-label')?.trim() ?? '') === '',
      ).length
      const back = document.querySelector('button[aria-label^="返回"]')
      return {
        h1Count: h1.length,
        h1Text: h1[0]?.textContent?.trim() ?? '',
        unnamed,
        unnamedGroups,
        backLabel: back?.getAttribute('aria-label') ?? '',
        backDisabled:
          back instanceof HTMLButtonElement ? back.disabled : true,
      }
    })
    expect(audit.h1Count, path).toBe(1)
    expect(audit.h1Text, path).toBe(title)
    expect(audit.unnamed, path).toEqual([])
    expect(audit.unnamedGroups, path).toBe(0)
    expect(audit.backLabel, path).toBe(backName)
    expect(audit.backDisabled, path).toBe(false)
    const back = page.getByRole('button', { name: backName, exact: true })
    await back.focus()
    await expect(back, path).toBeFocused()
  }
  expect(errors).toEqual([])
})

test('3. 设置在第三级里改了，回今天页马上按新的放', async ({
  page,
}, testInfo) => {
  const { origin } = await prepare(page, testInfo, 26, {
    effects: { doneToday: 'fold' },
  })
  const firstId = await createEventApi(
    page,
    origin,
    '第一件',
    '09:00',
    '10:00',
  )
  await createEventApi(page, origin, '第二件', '10:00', '11:00')
  await createEventApi(page, origin, '第三件', '11:00', '12:00')
  await completeApi(page, origin, firstId)
  await page.goto('/')
  await expectTodayPage(page)
  const schedule = page
    .locator('section')
    .filter({
      has: page.getByRole('heading', { name: '日程', exact: true, level: 3 }),
    })
  await expect(
    schedule.getByRole('button', { name: '做完的 1 个' }),
  ).toBeVisible()
  await expect(schedule.locator('.hd-row__title')).toHaveText(['第二件', '第三件'])

  const openDoneSettings = async (): Promise<void> => {
    await clickNav(page, '我的')
    await expect(page).toHaveURL('/me')
    await page.getByRole('link', { name: '外观' }).click()
    await expect(heading(page, '外观')).toBeVisible()
    await page.getByRole('link', { name: '做完以后' }).click()
    await expect(heading(page, '做完以后')).toBeVisible()
  }
  const backToToday = async (): Promise<void> => {
    await page.getByRole('button', { name: '返回外观', exact: true }).click()
    await expect(heading(page, '外观')).toBeVisible()
    await page.getByRole('button', { name: '返回我的', exact: true }).click()
    await expect(page).toHaveURL('/me')
    await clickNav(page, '今天')
    await expectTodayPage(page)
  }

  // 换成留在原处：回今天页马上按时间排，不等
  await openDoneSettings()
  await page
    .getByRole('radiogroup', { name: '今天页做完的日程' })
    .getByRole('radio', { name: '留在原处' })
    .click()
  await expect.poll(async () => serverPrefs(page)).toMatchObject({
    effects: { doneToday: 'stay' },
  })
  await backToToday()
  await expect(schedule.locator('button[data-fold]')).toHaveCount(0)
  await expect(schedule.locator('.hd-row__title')).toHaveText([
    '第一件',
    '第二件',
    '第三件',
  ])
  await expect(
    schedule
      .locator('.hd-row')
      .filter({ hasText: '第一件' })
      .first(),
  ).toHaveAttribute('data-done', '')

  // 换成排到下面：做完的排到没做的下面
  await openDoneSettings()
  await page
    .getByRole('radiogroup', { name: '今天页做完的日程' })
    .getByRole('radio', { name: '排到下面' })
    .click()
  await expect.poll(async () => serverPrefs(page)).toMatchObject({
    effects: { doneToday: 'sink' },
  })
  await backToToday()
  await expect(schedule.locator('button[data-fold]')).toHaveCount(0)
  await expect(schedule.locator('.hd-row__title')).toHaveText([
    '第二件',
    '第三件',
    '第一件',
  ])

  // 换回收成一行：又收起来
  await openDoneSettings()
  await page
    .getByRole('radiogroup', { name: '今天页做完的日程' })
    .getByRole('radio', { name: '收成一行' })
    .click()
  await expect.poll(async () => serverPrefs(page)).toMatchObject({
    effects: { doneToday: 'fold' },
  })
  await backToToday()
  await expect(
    schedule.getByRole('button', { name: '做完的 1 个' }),
  ).toBeVisible()
  await expect(schedule.locator('.hd-row__title')).toHaveText(['第二件', '第三件'])
})
