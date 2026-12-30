/// <reference lib="dom" />
import { expect, test } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'
import { CATEGORY_PRESETS } from '../../shared/schemas/index.ts'
import { createFakePrefs, mockCalendarApi, mockLoginOnly, mockPrefsApi } from './helpers.ts'

interface TestUser {
  username: string
  nickname: string
  role: 'admin' | 'user'
}

const USER: TestUser = { username: 'xiaoman', nickname: '小满', role: 'user' }
const ADMIN: TestUser = {
  username: 'admin',
  nickname: '小满管理员',
  role: 'admin',
}

async function mockSignedIn(
  page: Page,
  user: TestUser = USER,
): Promise<void> {
  const fakePrefs = createFakePrefs()
  await mockPrefsApi(page, fakePrefs)
  await mockCalendarApi(page)
  await page.route('**/api/auth/me', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ user, prefs: fakePrefs.authPrefs() }),
    }),
  )
  await page.route('**/api/auth/recovery-codes', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: '{"remaining":7}',
    }),
  )
  await page.route('**/api/setup/status', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: '{"needed":false}',
    }),
  )
  await page.route('**/api/categories', (route) => {
    if (route.request().method() !== 'GET') {
      return route.fulfill({ status: 405, body: '' })
    }
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        categories: CATEGORY_PRESETS.map((preset, index) => ({
          id: `cat-${index}`,
          name: preset.name,
          color: preset.color,
          isDefault: preset.isDefault,
          eventCount: 0,
        })),
      }),
    })
  })
  await page.route('**/api/admin/people', (route) =>
    route.fulfill({
      status: user.role === 'admin' ? 200 : 403,
      contentType: 'application/json',
      body:
        user.role === 'admin'
          ? JSON.stringify({
              users: [
                {
                  id: 'u-admin',
                  username: user.username,
                  role: 'admin',
                  createdAt: '2026-12-01T00:00:00.000Z',
                },
              ],
              invites: [],
            })
          : '{"error":{"code":"FORBIDDEN","message":"没有权限"}}',
    }),
  )
}

function nav(page: Page) {
  return page.getByRole('navigation', { name: '主导航' })
}

function heading(page: Page, name: string) {
  return page.getByRole('heading', { name, level: 1 })
}

/** 日历页的大标题是当前月份，按默认时区（北京）算。 */
function calendarHeading(): string {
  const month = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Shanghai',
    month: 'numeric',
  }).format(new Date())
  return `${Number(month)}月`
}

async function expectToday(page: Page): Promise<void> {
  await expect(page).toHaveURL('/')
  await expect(heading(page, '今天')).toBeVisible({ timeout: 15000 })
  await expect(nav(page)).toBeVisible()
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

async function waitStickyReady(page: Page): Promise<void> {
  const grip = page.getByRole('button', { name: '拨一下便利贴的角' })
  await expect(grip).toBeVisible()
  await expect(grip).toHaveAttribute('style', /translate/)
}

async function waitSheetIn(dialog: Locator): Promise<void> {
  await expect(dialog).toBeVisible()
  await dialog.evaluate(async (element) => {
    await Promise.all(
      element
        .getAnimations()
        .map((animation) => animation.finished.catch(() => undefined)),
    )
  })
}

async function wheelColumnWidths(dialog: Locator): Promise<number[]> {
  return dialog.locator('.hd-wheel').evaluateAll((elements) =>
    elements.map((element) => element.getBoundingClientRect().width),
  )
}

function notificationRow(page: Page, title: string): Locator {
  return page.locator('.hd-row').filter({ hasText: title }).first()
}

test.describe('布局外框、底部导航、今天页、我的页', () => {
  test('底部导航 5 项的顺序、名字、网址、aria-current，切换时不重新挂载', async ({
    page,
  }) => {
    await mockSignedIn(page)
    await page.goto('/')
    await expectToday(page)

    const tabs = nav(page).getByRole('link')
    await expect(tabs).toHaveCount(5)
    await expect(tabs).toHaveText(['今天', '日历', '学习', '社交', '我的'])
    expect(
      await tabs.evaluateAll((elements) =>
        elements.map((element) => element.getAttribute('href')),
      ),
    ).toEqual(['/', '/calendar', '/study', '/social', '/me'])
    await expect(
      nav(page).locator('[aria-current="page"]'),
    ).toHaveCount(1)
    await expect(tabs.nth(0)).toHaveAttribute('aria-current', 'page')

    await nav(page).evaluate((element) => {
      ;(window as unknown as { __navNode?: Element }).__navNode = element
    })

    const steps = [
      ['日历', '/calendar', calendarHeading()],
      ['学习', '/study', '学习'],
      ['社交', '/social', '社交'],
      ['我的', '/me', '我的'],
      ['今天', '/', '今天'],
    ] as const
    for (const [label, path, title] of steps) {
      await nav(page)
        .getByRole('link', { name: label, exact: true })
        .click()
      await expect(page).toHaveURL(path)
      await expect(heading(page, title)).toBeVisible()
      await expect(
        nav(page).getByRole('link', { name: label, exact: true }),
      ).toHaveAttribute('aria-current', 'page')
      await expect(
        nav(page).locator('[aria-current="page"]'),
      ).toHaveCount(1)
      const sameNode = await page.evaluate(
        () =>
          document.querySelector('nav.hd-nav') ===
          (window as unknown as { __navNode?: Element }).__navNode,
      )
      expect(sameNode).toBe(true)
    }

    // 默认导航 5 项时，「功能」只有分类
    await nav(page)
      .getByRole('link', { name: '我的', exact: true })
      .click()
    await expect(page).toHaveURL('/me')
    const tiles = page.locator('.hd-tiles > .hd-tile')
    await expect(tiles).toHaveCount(1)
    await expect(tiles.first()).toContainText('分类')
    await expect(tiles.first()).not.toContainText('即将推出')
    await expect(tiles.first()).toHaveAttribute('href', '/settings/categories')
  })

  test('表 4.1 的每个路径都能直接打开，标题和底部导航正确', async ({
    page,
  }) => {
    await mockSignedIn(page, ADMIN)
    const pages: [string, string, boolean][] = [
      ['/', '今天', true],
      ['/calendar', calendarHeading(), true],
      ['/study', '学习', true],
      ['/study/habits', '习惯', false],
      ['/study/life', '生活记录', false],
      ['/study/pomodoro', '番茄钟', false],
      ['/study/review', '复习', false],
      ['/study/memo', '备忘', false],
      ['/social', '社交', true],
      ['/me', '我的', true],
      ['/settings/categories', '分类', false],
      ['/settings/appearance', '外观', false],
      ['/settings/colors', '颜色', false],
      ['/settings/done-place', '做完以后', false],
      ['/settings/calendar-look', '日历样子', false],
      ['/settings/reminders', '提醒', false],
      ['/settings/schedule', '日历和课表', false],
      ['/settings/account-data', '账号和数据', false],
      ['/admin', '管理', false],
      ['/settings/navigation', '导航栏', false],
      ['/settings/push', '微信推送', false],
      ['/settings/notifications', '消息提醒', false],
      ['/settings/semester', '学期与作息', false],
      ['/settings/timetable-import', '课表导入', false],
      ['/settings/holidays', '放假标记', false],
      ['/settings/account', '账号与安全', false],
      ['/settings/data', '数据导出', false],
      ['/admin/users', '邀请码和用户', false],
    ]
    for (const [path, title, hasNav] of pages) {
      await page.goto(path)
      await expect(page, path).toHaveURL(path)
      await expect(heading(page, title), path).toBeVisible({
        timeout: 15000,
      })
      await expect(page.locator('nav.hd-nav'), path).toHaveCount(
        hasNav ? 1 : 0,
      )
    }
  })

  test('未登录打开几个受保护路径会去 /login', async ({ page }) => {
    await mockLoginOnly(page)
    for (const path of [
      '/',
      '/me',
      '/calendar',
      '/admin',
      '/settings/push',
      '/settings/account',
    ]) {
      await page.goto(path)
      await expect(page, path).toHaveURL('/login')
      await expect(
        page.getByRole('button', { name: '登录', exact: true }),
      ).toBeVisible()
    }
  })

  test('普通用户的「我的」页没有管理，直接打开 /admin、/admin/users 显示没有权限', async ({
    page,
  }) => {
    await mockSignedIn(page, USER)
    await page.goto('/me')
    await expect(heading(page, '我的')).toBeVisible()
    await expect(page.getByText('管理', { exact: true })).toHaveCount(0)
    await expect(page.locator('a[href="/admin"]')).toHaveCount(0)
    const meRows = page.locator('.hd-note a.hd-row')
    await expect(meRows).toHaveCount(5)
    await expect(meRows).toHaveText([
      '外观',
      '提醒',
      '日历和课表',
      '花期',
      '账号和数据',
    ])

    for (const path of ['/admin', '/admin/users']) {
      await page.goto(path)
      await expect(
        page.getByRole('heading', { name: '没有权限' }),
      ).toBeVisible()
      await expect(page.locator('nav.hd-nav')).toHaveCount(0)
    }
  })

  test('返回：像手机返回键一样退一步；直接打开网址用 replace 返回上一级', async ({
    page,
  }) => {
    await mockSignedIn(page)
    await page.goto('/')
    await expectToday(page)
    await nav(page).getByRole('link', { name: '我的', exact: true }).click()
    await expect(page).toHaveURL('/me')
    await page.getByRole('link', { name: '外观' }).click()
    await expect(page).toHaveURL('/settings/appearance')
    await page.getByRole('link', { name: '导航栏' }).click()
    await expect(page).toHaveURL('/settings/navigation')
    await expect(heading(page, '导航栏')).toBeVisible()

    await page.getByRole('button', { name: '返回外观' }).click()
    await expect(page).toHaveURL('/settings/appearance')
    await expect(heading(page, '外观')).toBeVisible()
    await page.getByRole('button', { name: '返回我的' }).click()
    await expect(page).toHaveURL('/me')
    await expect(heading(page, '我的')).toBeVisible()

    await page.goBack()
    await expect(page).toHaveURL('/')
    await expect(heading(page, '今天')).toBeVisible()

    await page.goto('/settings/push')
    await expect(heading(page, '微信推送')).toBeVisible()
    await page.getByRole('button', { name: '返回提醒' }).click()
    await expect(page).toHaveURL('/settings/reminders')
    await expect(heading(page, '提醒')).toBeVisible()
    await page.getByRole('button', { name: '返回我的' }).click()
    await expect(page).toHaveURL('/me')
    await expect(heading(page, '我的')).toBeVisible()
  })

  test('便利贴：键盘拨 4 次还在，第 5 次掉下来；拖卷角也算一次；贴回去焦点在标题', async ({
    page,
  }) => {
    await mockSignedIn(page)
    await page.goto('/me')
    await waitStickyReady(page)

    // 开发模式 StrictMode 跑两遍 effect，不能多出卷角
    await expect(page.locator('.hd-note__grip')).toHaveCount(1)
    await expect(page.locator('.hd-note > svg')).toHaveCount(2)
    await expectNoHorizontalOverflow(page)

    const noteHeight = await page
      .locator('.hd-note')
      .evaluate((element) => (element as HTMLElement).offsetHeight)
    const grip = page.getByRole('button', { name: '拨一下便利贴的角' })
    await grip.focus()
    for (let index = 0; index < 4; index += 1) {
      await page.keyboard.press('Enter')
      await expect(page.locator('.hd-note')).toHaveCount(1)
      await expect(
        page.getByRole('heading', { name: '被你发现了' }),
      ).toHaveCount(0)
    }
    await expectNoHorizontalOverflow(page)

    await page.keyboard.press('Enter')
    const found = page.getByRole('heading', { name: '被你发现了' })
    await expect(found).toBeVisible({ timeout: 6000 })
    await expect(found).toBeFocused()
    await expect(page.locator('.hd-note')).toHaveCount(0)
    await expectNoHorizontalOverflow(page)

    const behind = page.locator('.hd-behind')
    await expect(behind).toBeVisible()
    const behindHeight = await behind.evaluate(
      (element) => element.getBoundingClientRect().height,
    )
    expect(Math.abs(behindHeight - noteHeight)).toBeLessThanOrEqual(2)

    const devButton = page.getByRole('button', {
      name: '开发者模式（先留着）',
    })
    await expect(devButton).toBeDisabled()
    expect(
      await devButton.evaluate(
        (element) => element instanceof HTMLButtonElement && element.disabled,
      ),
    ).toBe(true)

    await page.getByRole('button', { name: '把便利贴贴回去' }).click()
    await expect(page.locator('.hd-note')).toBeVisible()
    await expect(page.getByRole('heading', { name: '设置' })).toBeFocused()
    await expect(found).toHaveCount(0)
    await expectNoHorizontalOverflow(page)
    await page.getByRole('link', { name: '外观' }).click()
    await expect(page).toHaveURL('/settings/appearance')
    await expect(heading(page, '外观')).toBeVisible()

    // 鼠标拖一次卷角，算一次；再拨 3 次还在，第 4 次掉下来
    await page.goto('/me')
    await waitStickyReady(page)
    const grip2 = page.getByRole('button', { name: '拨一下便利贴的角' })
    // 多了一行花期以后便利贴变高，苹果视口里卷角中心会被底部导航盖住；
    // 先把卷角滚到屏幕中间再拖，免得按到导航上。
    await grip2.evaluate((element) =>
      element.scrollIntoView({ block: 'center', inline: 'center' }),
    )
    const box = await grip2.boundingBox()
    expect(box).not.toBeNull()
    await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2)
    await page.mouse.down()
    await page.mouse.move(
      box!.x + box!.width / 2 - 50,
      box!.y + box!.height / 2 - 60,
      { steps: 6 },
    )
    await page.mouse.up()
    await expect(page.locator('.hd-note')).toHaveCount(1)
    await expect(found).toHaveCount(0)
    await grip2.focus()
    for (let index = 0; index < 3; index += 1) {
      await page.keyboard.press('Enter')
      await expect(page.locator('.hd-note')).toHaveCount(1)
      await expect(found).toHaveCount(0)
    }
    await page.keyboard.press('Enter')
    await expect(found).toBeVisible({ timeout: 6000 })
    await expect(found).toBeFocused()
    await expectNoHorizontalOverflow(page)
  })

  test('减少动态效果下拨 5 次直接露出背后', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await mockSignedIn(page)
    await page.goto('/me')
    await waitStickyReady(page)
    const grip = page.getByRole('button', { name: '拨一下便利贴的角' })
    await grip.focus()
    for (let index = 0; index < 4; index += 1) {
      const before = await page.locator('.hd-note').getAttribute('style')
      await page.keyboard.press('Enter')
      await expect
        .poll(() => page.locator('.hd-note').getAttribute('style'))
        .not.toBe(before)
    }
    await page.keyboard.press('Enter')
    const found = page.getByRole('heading', { name: '被你发现了' })
    await expect(found).toBeVisible()
    await expect(found).toBeFocused()
    await expect(page.locator('.hd-note')).toHaveCount(0)
  })

  test('离开「我的」页时动画正在进行：不报错，页面里没有残留卷角元素', async ({
    page,
  }) => {
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(error.message))
    page.on('console', (message) => {
      if (message.type() === 'error') errors.push(message.text())
    })
    await mockSignedIn(page)
    await page.goto('/me')
    await waitStickyReady(page)
    const grip = page.getByRole('button', { name: '拨一下便利贴的角' })
    await grip.focus()
    for (let index = 0; index < 5; index += 1) {
      await page.keyboard.press('Enter')
    }
    await expect(page.locator('.hd-note')).toHaveAttribute(
      'data-falling',
      '',
    )
    await nav(page).getByRole('link', { name: '今天', exact: true }).click()
    await expectToday(page)
    await expect(page.locator('.hd-note')).toHaveCount(0)
    await expect(page.locator('.hd-note__grip')).toHaveCount(0)
    await expect(page.locator('.hd-note__tape')).toHaveCount(0)
    await expect(page.locator('.hd-note > svg')).toHaveCount(0)
    expect(errors).toEqual([])
  })

  test('粘住便利贴的角：打开后卷角不可见、刷新后还在，关掉后恢复', async ({
    page,
  }) => {
    await mockSignedIn(page)
    await page.goto('/me')
    await waitStickyReady(page)
    await page.getByRole('link', { name: '外观' }).click()
    await expect(page).toHaveURL('/settings/appearance')
    const toggle = page.getByRole('switch', { name: '粘住便利贴的角' })
    await expect(toggle).toHaveAttribute('aria-checked', 'false')
    await toggle.click()
    await expect(toggle).toHaveAttribute('aria-checked', 'true')
    expect(
      await page.evaluate(() => localStorage.getItem('xiaorizi.noteFlat')),
    ).toBe('1')

    await page.getByRole('button', { name: '返回我的' }).click()
    await expect(page).toHaveURL('/me')
    await expect(page.locator('.hd-note')).toHaveAttribute('data-flat', '')
    await expect(page.locator('.hd-note__grip')).toBeHidden()

    await page.reload()
    await expect(heading(page, '我的')).toBeVisible()
    await expect(page.locator('.hd-note')).toHaveAttribute('data-flat', '')
    await expect(page.locator('.hd-note__grip')).toBeHidden()

    await page.goto('/settings/appearance')
    const toggle2 = page.getByRole('switch', { name: '粘住便利贴的角' })
    await expect(toggle2).toHaveAttribute('aria-checked', 'true')
    await toggle2.click()
    await expect(toggle2).toHaveAttribute('aria-checked', 'false')
    await page.getByRole('button', { name: '返回我的' }).click()
    await expect(page).toHaveURL('/me')
    await expect(page.locator('.hd-note__grip')).toBeVisible()
    expect(
      await page.locator('.hd-note').getAttribute('data-flat'),
    ).toBeNull()
  })

  test('外观里换底色和马克笔立刻生效、刷新还在；离开 /design 预览后仍是外观里选的', async ({
    page,
  }) => {
    await mockSignedIn(page, ADMIN)
    await page.goto('/settings/colors')
    await expect(heading(page, '颜色')).toBeVisible()

    await page
      .getByRole('radiogroup', { name: '马克笔' })
      .getByRole('radio', { name: '粉' })
      .click()
    await expect(page.locator('html')).toHaveAttribute('data-marker', 'pink')
    await page
      .getByRole('radiogroup', { name: '底色' })
      .getByRole('radio', { name: '夜间手账' })
      .click()
    await expect(page.locator('html')).toHaveAttribute('data-paper', 'dark')

    await page.reload()
    await expect(heading(page, '颜色')).toBeVisible()
    await expect(page.locator('html')).toHaveAttribute('data-marker', 'pink')
    await expect(page.locator('html')).toHaveAttribute('data-paper', 'dark')

    await page.goto('/design?marker=green&base=light')
    await expect(
      page.getByRole('heading', { name: '小日子 · 组件展示页' }),
    ).toBeVisible({ timeout: 15000 })
    await expect(page.locator('html')).toHaveAttribute('data-marker', 'green')
    await expect(page.locator('html')).toHaveAttribute('data-paper', 'light')

    await page.evaluate(() => {
      window.history.pushState({}, '', '/left-design')
      window.dispatchEvent(new PopStateEvent('popstate'))
    })
    await expectToday(page)
    await expect(page.locator('html')).toHaveAttribute('data-marker', 'pink')
    await expect(page.locator('html')).toHaveAttribute('data-paper', 'dark')
  })

  test('滚到底最后一行不被导航挡住；点当前导航按钮滚回顶部且不加历史记录', async ({
    page,
  }) => {
    await mockSignedIn(page, ADMIN)
    await page.setViewportSize({ width: 390, height: 520 })
    await page.goto('/me')
    await expect(heading(page, '我的')).toBeVisible()
    await waitStickyReady(page)
    await page.evaluate(() => {
      window.scrollTo(0, document.documentElement.scrollHeight)
    })
    await expect
      .poll(() => page.evaluate(() => window.scrollY))
      .toBeGreaterThan(0)

    const layout = await page.evaluate(() => {
      const rows = [
        ...document.querySelectorAll<HTMLElement>('.hd-note .hd-row'),
      ]
      const last = rows[rows.length - 1]
      const navEl = document.querySelector<HTMLElement>('nav.hd-nav')
      if (!last || !navEl) throw new Error('missing row or nav')
      return {
        lastBottom: last.getBoundingClientRect().bottom,
        navTop: navEl.getBoundingClientRect().top,
      }
    })
    expect(layout.lastBottom).toBeLessThanOrEqual(layout.navTop + 0.5)

    const historyBefore = await page.evaluate(() => history.length)
    await nav(page)
      .getByRole('link', { name: '我的', exact: true })
      .click()
    await expect
      .poll(() => page.evaluate(() => window.scrollY), { timeout: 4000 })
      .toBe(0)
    expect(await page.evaluate(() => history.length)).toBe(historyBefore)
  })

  test('360 宽和系统字号 125% 不横向溢出，导航文字不截断，超长昵称换行', async ({
    page,
  }) => {
    const longName =
      '小满同学有一个特别特别长的名字，长到必须在页面里好好换行才不会跑出屏幕'
    await mockSignedIn(page, {
      username: 'xiaoman',
      nickname: longName,
      role: 'user',
    })
    await page.setViewportSize({ width: 360, height: 780 })
    for (const path of [
      '/',
      '/calendar',
      '/me',
      '/settings/appearance',
      '/settings/colors',
      '/settings/done-place',
      '/settings/calendar-look',
      '/settings/account-data',
      '/settings/account',
    ]) {
      await page.goto(path)
      await expect(page.locator('#root main')).toBeVisible({
        timeout: 15000,
      })
      await page.evaluate(() => {
        document.documentElement.style.fontSize = '125%'
      })
      await expectNoHorizontalOverflow(page)
      if ((await page.locator('nav.hd-nav').count()) > 0) {
        const spans = await page
          .locator('.hd-nav__item > span')
          .evaluateAll((elements) =>
            elements.map((element) => ({
              text: element.textContent ?? '',
              scrollWidth: element.scrollWidth,
              clientWidth: element.clientWidth,
            })),
          )
        expect(spans.length).toBe(5)
        for (const span of spans) {
          expect(span.text.length).toBeGreaterThan(0)
          expect(span.scrollWidth).toBeLessThanOrEqual(
            span.clientWidth + 1,
          )
        }
      }
    }

    await page.goto('/me')
    await expect(heading(page, '我的')).toBeVisible()
    await page.evaluate(() => {
      document.documentElement.style.fontSize = '125%'
    })
    const name = page.getByText(longName, { exact: true })
    await expect(name).toBeVisible()
    const info = await name.evaluate((element) => {
      const style = getComputedStyle(element)
      const rect = element.getBoundingClientRect()
      return {
        height: rect.height,
        lineHeight: Number.parseFloat(style.lineHeight),
        scrollWidth: element.scrollWidth,
        clientWidth: element.clientWidth,
        whiteSpace: style.whiteSpace,
        textOverflow: style.textOverflow,
      }
    })
    expect(info.height).toBeGreaterThan(info.lineHeight * 1.5)
    expect(info.scrollWidth).toBeLessThanOrEqual(info.clientWidth + 1)
    expect(info.whiteSpace).not.toBe('nowrap')
    expect(info.textOverflow).not.toBe('ellipsis')
    await expectNoHorizontalOverflow(page)
  })

  test('断网提示只有一条（我的页和账号与安全页）', async ({ page }) => {
    await mockSignedIn(page)
    await page.goto('/me')
    await expect(heading(page, '我的')).toBeVisible()
    await page.context().setOffline(true)
    await expect(page.locator('.hd-offline')).toHaveCount(1)
    await expect(page.locator('.hd-offline')).toContainText(
      '网络已断开，暂时不能修改',
    )
    await page.context().setOffline(false)
    await expect(page.locator('.hd-offline')).toHaveCount(0)

    await page.goto('/settings/account')
    await expect(heading(page, '账号与安全')).toBeVisible()
    await page.context().setOffline(true)
    await expect(page.locator('.hd-offline')).toHaveCount(1)
    await page.context().setOffline(false)
    await expect(page.locator('.hd-offline')).toHaveCount(0)
  })

  test('直接打开 /settings/push 点返回到提醒，再按浏览器后退不会回到微信推送', async ({
    page,
  }) => {
    await mockSignedIn(page)
    // 先打开一个别的页面垫一层历史，后退才有地方可去。
    await page.goto('/')
    await expectToday(page)
    await page.goto('/settings/push')
    await expect(heading(page, '微信推送')).toBeVisible({ timeout: 15000 })
    await page.getByRole('button', { name: '返回提醒' }).click()
    await expect(page).toHaveURL('/settings/reminders')
    await expect(heading(page, '提醒')).toBeVisible()
    await page.goBack()
    await expect(page).toHaveURL('/')
    await expect(heading(page, '今天')).toBeVisible()
  })

  test('从滚动的「我的」进入设置大类从顶部开始，新页能滚；后退回「我的」保留位置', async ({
    page,
  }) => {
    await mockSignedIn(page)
    await page.setViewportSize({ width: 390, height: 420 })
    await page.goto('/me')
    await expect(heading(page, '我的')).toBeVisible()
    await waitStickyReady(page)

    await page.evaluate(() => window.scrollTo(0, 140))
    await expect
      .poll(() => page.evaluate(() => window.scrollY))
      .toBeGreaterThan(100)
    const link = page.getByRole('link', { name: '外观' })
    await expect(link).toBeInViewport()
    const before = await page.evaluate(() => window.scrollY)

    await link.click()
    await expect(page).toHaveURL('/settings/appearance')
    await expect(heading(page, '外观')).toBeVisible()
    // 新页面从顶部开始。
    expect(await page.evaluate(() => window.scrollY)).toBe(0)
    // 新页面本身够高、确实能滚。
    const scrollable = await page.evaluate(
      () =>
        document.documentElement.scrollHeight - window.innerHeight,
    )
    expect(scrollable).toBeGreaterThan(0)
    await page.evaluate(() => window.scrollTo(0, 100))
    await expect
      .poll(() => page.evaluate(() => window.scrollY))
      .toBeGreaterThan(0)

    // 浏览器后退回「我的」：没有被强行滚到顶部，回到原来的位置附近。
    // 浏览器自己的历史滚动恢复可能盖住强行滚顶的结果，所以同时记录
    // 后退期间有没有人调用 window.scrollTo(0, …)。
    // 先等两帧，让之前在「外观」页滚动产生的 scroll 通知发完再开始记录，
    // 否则后退前的那次滚动也会被记进 backScrolls。
    await page.evaluate(
      () =>
        new Promise<void>((resolve) => {
          requestAnimationFrame(() => {
            requestAnimationFrame(() => resolve())
          })
        }),
    )
    await page.evaluate(() => {
      const state = window as unknown as {
        __backScrolls?: number[]
        __scrollTops?: number[]
      }
      state.__backScrolls = []
      state.__scrollTops = []
      window.addEventListener('scroll', () => {
        state.__backScrolls?.push(window.scrollY)
      })
      const original = window.scrollTo.bind(window) as (
        ...args: [ScrollToOptions | number, number?]
      ) => void
      const wrapped = (
        ...args: [ScrollToOptions | number, number?]
      ): void => {
        const first = args[0]
        const top = typeof first === 'number' ? first : (first.top ?? 0)
        state.__scrollTops?.push(top)
        original(...args)
      }
      window.scrollTo = wrapped as typeof window.scrollTo
    })
    await page.goBack()
    await expect(page).toHaveURL('/me')
    await expect(heading(page, '我的')).toBeVisible()
    await expect
      .poll(() => page.evaluate(() => window.scrollY))
      .toBeGreaterThan(before - 10)
    const after = await page.evaluate(() => window.scrollY)
    expect(Math.abs(after - before)).toBeLessThanOrEqual(20)
    // 后退过程中也不能先被滚到顶部再恢复。
    const backScrolls = await page.evaluate(
      () =>
        (window as unknown as { __backScrolls?: number[] }).__backScrolls ??
        [],
    )
    expect(backScrolls.every((value) => value > before - 20)).toBe(true)
    const scrollTops = await page.evaluate(
      () =>
        (window as unknown as { __scrollTops?: number[] }).__scrollTops ??
        [],
    )
    expect(scrollTops).not.toContain(0)
  })

  test('普通用户的「没有权限」页：/admin、/admin/users、/design 一致，只有一个 main 且不用滚', async ({
    page,
  }) => {
    await mockSignedIn(page, USER)
    await page.setViewportSize({ width: 390, height: 844 })
    const snapshots: Array<{
      path: string
      card: { x: number; y: number; width: number; height: number }
    }> = []
    for (const path of ['/admin', '/admin/users', '/design']) {
      await page.goto(path)
      await expect(
        page.getByRole('heading', { name: '没有权限' }),
      ).toBeVisible({ timeout: 15000 })
      const info = await page.evaluate(() => {
        const card = document.querySelector('main .hd-card')
        if (!card) throw new Error('missing forbidden card')
        const rect = card.getBoundingClientRect()
        return {
          mains: document.querySelectorAll('main').length,
          card: {
            x: rect.x,
            y: rect.y,
            width: rect.width,
            height: rect.height,
          },
          scrollHeight: document.documentElement.scrollHeight,
          clientHeight: document.documentElement.clientHeight,
          scrollWidth: document.documentElement.scrollWidth,
          clientWidth: document.documentElement.clientWidth,
        }
      })
      expect(info.mains, path).toBe(1)
      expect(info.scrollHeight, path).toBeLessThanOrEqual(
        info.clientHeight,
      )
      expect(info.scrollWidth, path).toBeLessThanOrEqual(info.clientWidth)
      snapshots.push({ path, card: info.card })
    }
    const first = snapshots[0].card
    for (const snapshot of snapshots.slice(1)) {
      for (const key of ['x', 'y', 'width', 'height'] as const) {
        expect(
          Math.abs(snapshot.card[key] - first[key]),
          `${snapshot.path} ${key}`,
        ).toBeLessThanOrEqual(1)
      }
    }
  })

  test('网址末尾有斜杠或大小写不同时仍有底部导航且 aria-current 正确；点当前按钮不加历史，返回用来源路径', async ({
    page,
  }) => {
    await mockSignedIn(page)
    for (const [path, label, title] of [
      ['/me/', '我的', '我的'],
      ['/calendar/', '日历', calendarHeading()],
      ['/ME', '我的', '我的'],
      ['/Calendar/', '日历', calendarHeading()],
    ] as const) {
      await page.goto(path)
      await expect(heading(page, title)).toBeVisible({ timeout: 15000 })
      await expect(nav(page)).toBeVisible()
      await expect(nav(page).locator('[aria-current="page"]')).toHaveCount(1)
      await expect(
        nav(page).getByRole('link', { name: label, exact: true }),
      ).toHaveAttribute('aria-current', 'page')
    }

    // 末尾斜杠下点当前导航按钮：不加历史记录，滚回顶部。
    await page.setViewportSize({ width: 390, height: 420 })
    await page.goto('/me/')
    await expect(heading(page, '我的')).toBeVisible({ timeout: 15000 })
    await waitStickyReady(page)
    await page.evaluate(() => window.scrollTo(0, 120))
    await expect
      .poll(() => page.evaluate(() => window.scrollY))
      .toBeGreaterThan(50)
    const historyBefore = await page.evaluate(() => history.length)
    await nav(page)
      .getByRole('link', { name: '我的', exact: true })
      .click()
    await expect(page).toHaveURL('/me/')
    await expect
      .poll(() => page.evaluate(() => window.scrollY), { timeout: 4000 })
      .toBe(0)
    expect(await page.evaluate(() => history.length)).toBe(historyBefore)

    // 从 /me/ 进「外观」，来源路径要算作「我的」：返回是历史后退，回到 /me/。
    await page.setViewportSize({ width: 390, height: 844 })
    const appearanceLink = page.getByRole('link', { name: '外观' })
    await expect(appearanceLink).toBeInViewport()
    await appearanceLink.click()
    await expect(page).toHaveURL('/settings/appearance')
    await expect(heading(page, '外观')).toBeVisible()
    await page.getByRole('button', { name: '返回我的' }).click()
    await expect(page).toHaveURL('/me/')
    await expect(heading(page, '我的')).toBeVisible()
  })

  test('断网时账号与安全页标题上方空隙与我的页一样，行内上边距不含安全区', async ({
    page,
  }) => {
    await mockSignedIn(page)
    const measure = async (
      path: string,
      title: string,
    ): Promise<{ gap: number; paddingTop: string }> => {
      await page.goto(path)
      await expect(heading(page, title)).toBeVisible({ timeout: 15000 })
      await page.context().setOffline(true)
      await expect(page.locator('.hd-offline')).toHaveCount(1)
      const result = await page.evaluate(() => {
        const bar = document.querySelector('.hd-offline')
        const titleElement = document.querySelector(
          'main [data-page-title]',
        )
        const main = document.querySelector('main')
        if (!bar || !titleElement || !(main instanceof HTMLElement)) {
          throw new Error('missing element')
        }
        return {
          gap:
            titleElement.getBoundingClientRect().top -
            bar.getBoundingClientRect().bottom,
          paddingTop: main.style.paddingTop,
        }
      })
      await page.context().setOffline(false)
      await expect(page.locator('.hd-offline')).toHaveCount(0)
      return result
    }
    const me = await measure('/me', '我的')
    const account = await measure('/settings/account', '账号与安全')
    // 账号与安全页右上角有返回按钮，页头底部对齐让标题顶部比「我的」页低几像素，
    // 这里允许这个固定的布局差；刘海没改掉会差一整个 safe-area。
    expect(Math.abs(account.gap - me.gap)).toBeLessThanOrEqual(6)
    expect(me.paddingTop).not.toContain('safe-area-inset-top')
    expect(account.paddingTop).not.toContain('safe-area-inset-top')
  })

  test('消息提醒三个弹窗的滚轮列宽和组件展示页选时间一致，320 宽每列不小于 44', async ({
    page,
  }) => {
    await mockSignedIn(page, ADMIN)
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 800 })
      await page.goto('/design')
      await expect(
        page.getByRole('heading', { name: '小日子 · 组件展示页' }),
      ).toBeVisible({ timeout: 15000 })
      await page
        .getByRole('button', { name: /^时间输入框：/ })
        .first()
        .click()
      const picker = page.getByRole('dialog', { name: '选时间' })
      await waitSheetIn(picker)
      const reference = await wheelColumnWidths(picker)
      expect(reference).toHaveLength(2)
      await picker.getByRole('button', { name: '取消', exact: true }).click()
      await expect(picker).toHaveCount(0)

      await page.goto('/settings/notifications')
      await expect(
        page.getByRole('heading', { name: '消息提醒', level: 1 }),
      ).toBeVisible({ timeout: 15000 })
      await expect(notificationRow(page, '每日汇总')).toBeVisible()
      for (const title of ['每日汇总', '打卡', '截止日期']) {
        await notificationRow(page, title).click()
        const dialog = page.getByRole('dialog', { name: title })
        await waitSheetIn(dialog)
        const columns = await wheelColumnWidths(dialog)
        expect(columns, `${width} ${title}`).toHaveLength(2)
        for (let index = 0; index < columns.length; index += 1) {
          expect(
            Math.abs(columns[index] - reference[index]),
            `${width} ${title} 第 ${index + 1} 列`,
          ).toBeLessThanOrEqual(1)
          if (width === 320) {
            expect(columns[index], `${title} 320 宽`).toBeGreaterThanOrEqual(44)
          }
        }
        await dialog.getByRole('button', { name: '取消', exact: true }).click()
        await expect(dialog).toHaveCount(0)
      }
    }
  })

  test('自己写：「用回原来的」和插入按钮在同一个会换行的容器里', async ({
    page,
  }) => {
    await mockSignedIn(page, ADMIN)
    await page.goto('/settings/notifications')
    await expect(
      page.getByRole('heading', { name: '消息提醒', level: 1 }),
    ).toBeVisible({ timeout: 15000 })
    await notificationRow(page, '每日汇总').click()
    const edit = page.getByRole('dialog', { name: '每日汇总' })
    await expect(edit).toBeVisible()
    await edit.getByRole('button', { name: '自己写', exact: true }).click()
    const write = page.getByRole('dialog', { name: '自己写' })
    await expect(write).toBeVisible()
    const group = write.getByRole('group', { name: '插入会变的内容' })
    await write.locator('textarea').fill('改一下')
    await expect(
      group.getByRole('button', { name: '用回原来的' }),
    ).toBeVisible()
    expect(await group.evaluate((element) => getComputedStyle(element).flexWrap)).toBe(
      'wrap',
    )

    await write.getByRole('button', { name: '取消', exact: true }).click()
    await edit.getByRole('button', { name: '取消', exact: true }).click()
    await page.setViewportSize({ width: 320, height: 780 })
    await page.evaluate(() => {
      document.documentElement.style.fontSize = '125%'
    })
    await notificationRow(page, '截止日期').click()
    const deadlineEdit = page.getByRole('dialog', { name: '截止日期' })
    await expect(deadlineEdit).toBeVisible()
    await deadlineEdit.getByRole('button', { name: '自己写', exact: true }).click()
    const deadlineWrite = page.getByRole('dialog', { name: '自己写' })
    await expect(deadlineWrite).toBeVisible()
    const deadlineGroup = deadlineWrite.getByRole('group', {
      name: '插入会变的内容',
    })
    await deadlineWrite.locator('textarea').fill('改一下')
    await expect(
      deadlineGroup.getByRole('button', { name: '＋ 备注', exact: true }),
    ).toBeVisible()
    const buttons = deadlineGroup.getByRole('button')
    await expect(buttons).toHaveCount(4)
    const rects = await buttons.evaluateAll((elements) =>
      elements.map((element) => {
        const rect = element.getBoundingClientRect()
        return {
          left: rect.left,
          right: rect.right,
          top: rect.top,
          bottom: rect.bottom,
        }
      }),
    )
    for (let index = 0; index < rects.length; index += 1) {
      const current = rects[index]
      expect(current.left).toBeGreaterThanOrEqual(0)
      expect(current.right).toBeLessThanOrEqual(320.5)
      for (let other = index + 1; other < rects.length; other += 1) {
        const candidate = rects[other]
        const overlap =
          current.left < candidate.right - 0.5 &&
          candidate.left < current.right - 0.5 &&
          current.top < candidate.bottom - 0.5 &&
          candidate.top < current.bottom - 0.5
        expect(overlap, `${index} 和 ${other} 按钮不重叠`).toBe(false)
      }
    }
  })
})

test.describe('今天页日期按手机当地时区（洛杉矶）', () => {
  test.use({ timezoneId: 'America/Los_Angeles' })

  test('当地零点前显示当天，拨过零点切回前台变成后一天', async ({
    page,
  }) => {
    await mockSignedIn(page)
    // 洛杉矶 2026-12-23 23:59:30（北京已经是 12-24 15:59:30）；
    // 拨过当地零点后洛杉矶是 12-24，按北京时间算会提前换天。
    await page.clock.install({
      time: new Date('2026-12-23T23:59:30-08:00'),
    })
    await page.goto('/')
    await expect(heading(page, '今天')).toBeVisible({ timeout: 15000 })
    await expect(
      page.getByText('12月23日 周三', { exact: true }),
    ).toBeVisible()

    await page.clock.setFixedTime(new Date('2026-12-24T00:00:30-08:00'))
    // 模拟从后台切回前台。
    await page.evaluate(() => {
      document.dispatchEvent(new Event('visibilitychange'))
    })
    await expect(
      page.getByText('12月24日 周四 · 平安夜', { exact: true }),
    ).toBeVisible()
  })
})
