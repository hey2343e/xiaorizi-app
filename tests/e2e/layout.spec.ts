/// <reference lib="dom" />
import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { mockLoginOnly } from './helpers.ts'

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
  await page.route('**/api/auth/me', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ user }),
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
}

function nav(page: Page) {
  return page.getByRole('navigation', { name: '主导航' })
}

function heading(page: Page, name: string) {
  return page.getByRole('heading', { name, level: 1 })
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
      ['日历', '/calendar'],
      ['学习', '/study'],
      ['社交', '/social'],
      ['我的', '/me'],
      ['今天', '/'],
    ] as const
    for (const [label, path] of steps) {
      await nav(page)
        .getByRole('link', { name: label, exact: true })
        .click()
      await expect(page).toHaveURL(path)
      await expect(heading(page, label)).toBeVisible()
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
    await expect(tiles.first()).toContainText('即将推出')
  })

  test('表 4.1 的每个路径都能直接打开，标题和底部导航正确', async ({
    page,
  }) => {
    await mockSignedIn(page, ADMIN)
    const pages: [string, string, boolean][] = [
      ['/', '今天', true],
      ['/calendar', '日历', true],
      ['/study', '学习', true],
      ['/social', '社交', true],
      ['/me', '我的', true],
      ['/settings/categories', '分类', false],
      ['/settings/appearance', '外观', false],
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
    await expect(page.locator('.hd-note a.hd-row')).toHaveCount(4)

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
    await page.goto('/settings/appearance')
    await expect(heading(page, '外观')).toBeVisible()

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
    await expect(heading(page, '外观')).toBeVisible()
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
})
