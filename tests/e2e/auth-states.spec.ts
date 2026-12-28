import { expect, test } from '@playwright/test'
import { mockCalendarApi, mockLoginOnly } from './helpers.ts'

function mockMe(
  page: import('@playwright/test').Page,
  status: number,
  body: object,
): Promise<unknown> {
  return page.route('**/api/auth/me', (route) =>
    route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) }),
  )
}

test.describe('打开应用时的状态（仅 Chromium）', () => {
  test.skip(({ browserName }) => browserName !== 'chromium', '只在 Chromium 跑')

  test('503 没配置好时显示服务器给的文字', async ({ page }) => {
    await mockMe(page, 503, {
      error: { code: 'NOT_CONFIGURED', message: '服务器还没配置好，请稍后再试' },
    })
    await page.goto('/')
    await expect(page.getByText('服务器还没准备好')).toBeVisible()
    await expect(page.getByText('服务器还没配置好，请稍后再试')).toBeVisible()
  })

  test('500 时显示错误并可重试', async ({ page }) => {
    let fail = true
    await page.route('**/api/auth/me', (route) => {
      if (fail) {
        return route.fulfill({
          status: 500,
          contentType: 'application/json',
          body: '{"error":{"code":"INTERNAL","message":"服务器开小差了，请稍后再试"}}',
        })
      }
      return route.fulfill({
        status: 401,
        contentType: 'application/json',
        body: '{"error":{"code":"UNAUTHORIZED","message":"请先登录"}}',
      })
    })
    await page.route('**/api/setup/status', (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: '{"needed":false}' }),
    )
    await page.goto('/')
    await expect(page.getByText('加载失败，请稍后重试')).toBeVisible()
    fail = false
    await page.getByRole('button', { name: '重试' }).click()
    await expect(page).toHaveURL(/\/login$/)
  })

  test('断网时显示可重试', async ({ page }) => {
    await page.route('**/api/auth/me', (route) => route.abort('failed'))
    await page.goto('/')
    await expect(page.getByText('网络已断开，请检查网络后再试')).toBeVisible()
    await expect(page.getByRole('button', { name: '重试' })).toBeVisible()
  })
})

test.describe('登录页交互状态（仅 Chromium）', () => {
  test.skip(({ browserName }) => browserName !== 'chromium', '只在 Chromium 跑')

  test('正在登录时进入加载状态，不能重复提交', async ({ page }) => {
    await mockLoginOnly(page)
    let loginCalls = 0
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    let requestArrived!: () => void
    const arrived = new Promise<void>((resolve) => {
      requestArrived = resolve
    })
    await page.route('**/api/auth/login', async (route) => {
      loginCalls += 1
      requestArrived()
      await gate
      await route.fulfill({
        status: 401,
        contentType: 'application/json',
        body: '{"error":{"code":"INVALID_CREDENTIALS","message":"用户名或密码不对，再试一次"}}',
      })
    })
    await page.goto('/login')
    await page.getByLabel('用户名').fill('alice')
    await page.getByLabel('密码', { exact: true }).fill('wrong')
    await page.getByRole('button', { name: '登录' }).click()
    await arrived
    await expect(page.getByRole('button', { name: '正在登录' })).toBeVisible()
    // 连点不重复提交
    await page.getByRole('button', { name: '正在登录' }).click({ force: true })
    release()
    await expect(page.getByText('用户名或密码不对，再试一次')).toBeVisible()
    expect(loginCalls).toBe(1)
  })

  test('浏览器有网但请求连不上：提示条显示连不上服务器，不显示断网条', async ({
    page,
  }) => {
    await mockLoginOnly(page)
    await page.route('**/api/auth/login', (route) => route.abort('failed'))
    await page.goto('/login')
    await page.getByLabel('用户名').fill('alice')
    await page.getByLabel('密码', { exact: true }).fill('wrong')
    await page.getByRole('button', { name: '登录' }).click()
    await expect(page.getByText('连不上服务器，请稍后再试')).toBeVisible()
    await expect(page.getByText('网络已断开，暂时不能登录')).toHaveCount(0)
  })

  test('断网事件：显示断网条并禁用登录，恢复后可再点', async ({ page }) => {
    await mockLoginOnly(page)
    await page.goto('/login')
    await expect(page.getByRole('button', { name: '登录' })).toBeEnabled()
    await page.context().setOffline(true)
    await expect(page.getByText('网络已断开，暂时不能登录')).toBeVisible()
    await expect(page.getByRole('button', { name: '登录' })).toBeDisabled()
    await page.context().setOffline(false)
    await expect(page.getByText('网络已断开，暂时不能登录')).toHaveCount(0)
    await expect(page.getByRole('button', { name: '登录' })).toBeEnabled()
  })

  test('锁定倒计时到 0 自动可以再试', async ({ page }) => {
    await mockLoginOnly(page)
    await page.route('**/api/auth/login', (route) =>
      route.fulfill({
        status: 429,
        contentType: 'application/json',
        headers: { 'Retry-After': '2' },
        body: '{"error":{"code":"LOCKED","message":"输错太多次了，请稍后再试","retryAfterSeconds":2}}',
      }),
    )
    await page.goto('/login')
    await page.getByLabel('用户名').fill('alice')
    await page.getByLabel('密码', { exact: true }).fill('wrong')
    await page.getByRole('button', { name: '登录' }).click()
    const lockAlert = page
      .locator('.hd-alert')
      .filter({ hasText: '输错太多次了，还要等' })
    await expect(lockAlert).toBeVisible()
    await expect(lockAlert).toContainText('还要等 2 秒')
    await expect(page.locator('time')).toHaveText('2 秒')
    await expect(lockAlert).toBeFocused()
    // 到 0 后提示消失，可以再试
    await expect(page.getByText(/输错太多次了，还要等/)).toHaveCount(0, {
      timeout: 5000,
    })
    await expect(page.getByRole('button', { name: '登录' })).toBeEnabled()
    await expect(page.getByRole('button', { name: '登录' })).not.toBeFocused()
  })

  test('锁定 1 分钟以上显示「1 分 5 秒」', async ({ page }) => {
    await page.clock.install({ time: new Date('2026-12-22T09:00:00+08:00') })
    await page.clock.pauseAt(new Date('2026-12-22T09:00:00+08:00'))
    await mockLoginOnly(page)
    await page.route('**/api/auth/login', (route) =>
      route.fulfill({
        status: 429,
        contentType: 'application/json',
        headers: { 'Retry-After': '65' },
        body: '{"error":{"code":"LOCKED","message":"输错太多次了，请稍后再试","retryAfterSeconds":65}}',
      }),
    )
    await page.goto('/login')
    await page.getByLabel('用户名').fill('alice')
    await page.getByLabel('密码', { exact: true }).fill('wrong')
    await page.getByRole('button', { name: '登录' }).click()
    await expect(page.locator('time')).toHaveText('1 分 5 秒')
  })

  test('锁定只针对原用户名：改用户名取消显示，改回来继续显示', async ({
    page,
  }) => {
    await mockLoginOnly(page)
    await page.route('**/api/auth/login', (route) =>
      route.fulfill({
        status: 429,
        contentType: 'application/json',
        headers: { 'Retry-After': '5' },
        body: '{"error":{"code":"LOCKED","message":"输错太多次了，请稍后再试","retryAfterSeconds":5}}',
      }),
    )
    await page.goto('/login')
    await page.getByLabel('用户名').fill('alice')
    await page.getByLabel('密码', { exact: true }).fill('wrong')
    await page.getByRole('button', { name: '登录' }).click()
    await expect(page.getByText(/输错太多次了，还要等/)).toBeVisible()
    await expect(page.getByRole('button', { name: '登录' })).toBeDisabled()

    await page.getByLabel('用户名').fill('bob')
    await expect(page.getByText(/输错太多次了，还要等/)).toHaveCount(0)
    await expect(page.getByRole('button', { name: '登录' })).toBeEnabled()

    await page.getByLabel('用户名').fill('alice')
    await expect(page.getByText(/输错太多次了，还要等/)).toBeVisible()
    await expect(page.getByRole('button', { name: '登录' })).toBeDisabled()
  })

  test('账号界面外层有 .hd-paper 且铺满整屏', async ({ page }) => {
    await mockLoginOnly(page)
    await page.goto('/login')
    await expect(page.getByRole('button', { name: '登录' })).toBeVisible()
    const paper = page.locator('#root > .hd-paper')
    await expect(paper).toBeVisible()
    const box = await paper.boundingBox()
    const viewport = page.viewportSize()
    expect(box?.height ?? 0).toBeGreaterThanOrEqual((viewport?.height ?? 0) - 1)
    await expect(paper).toHaveCSS('background-image', /radial-gradient/)
  })

  test('恢复码页：标题获得焦点，勾选前后 beforeunload 监听正确', async ({
    page,
  }) => {
    // 创建完会进今天页；今天页会取日程和分类，先给假接口，免得打到真服务器拿 401 退回登录页。
    await mockCalendarApi(page)
    await page.route('**/api/auth/me', (route) =>
      route.fulfill({
        status: 401,
        contentType: 'application/json',
        body: '{"error":{"code":"UNAUTHORIZED","message":"请先登录"}}',
      }),
    )
    await page.route('**/api/setup/status', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: '{"needed":true}',
      }),
    )
    await page.route('**/api/setup', (route) =>
      route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify({
          user: { username: 'alice', nickname: '', role: 'admin' },
          recoveryCodes: [
            'AAAA-BBBB',
            'CCCC-DDDD',
            'EEEE-FFFF',
            'GGGG-HHHH',
            'JJJJ-KKKK',
            'MMMM-NNNN',
            'PPPP-QQQQ',
            'RRRR-SSSS',
          ],
        }),
      }),
    )
    await page.goto('/')
    await expect(page).toHaveURL(/\/setup$/)
    await page.getByLabel('初始化口令').fill('whatever')
    await page.getByLabel('用户名').fill('alice')
    await page.getByLabel('密码', { exact: true }).fill('password123')
    await page.getByLabel('再输一遍密码').fill('password123')
    await page.getByRole('button', { name: '创建账号' }).click()
    const heading = page.getByRole('heading', { name: '存好这 8 个恢复码' })
    await expect(heading).toBeFocused()
    const beforeUnloadPrevented = (): Promise<boolean> =>
      page.evaluate(() => {
        const event = new Event('beforeunload', { cancelable: true })
        window.dispatchEvent(event)
        return event.defaultPrevented
      })
    expect(await beforeUnloadPrevented()).toBe(true)
    await page.getByRole('checkbox', { name: '我已经存好了' }).check()
    expect(await beforeUnloadPrevented()).toBe(false)
    await page.getByRole('button', { name: '继续' }).click()
    await expect(page).toHaveURL('/')
    await expect(
      page.getByRole('heading', { name: '今天' }),
    ).toBeFocused()
  })
})

test.describe('恢复码页（仅 Chromium）', () => {
  test.skip(({ browserName }) => browserName !== 'chromium', '只在 Chromium 跑')

  test('复制失败提示', async ({ page }) => {
    await page.route('**/api/auth/me', (route) =>
      route.fulfill({
        status: 401,
        contentType: 'application/json',
        body: '{"error":{"code":"UNAUTHORIZED","message":"请先登录"}}',
      }),
    )
    await page.route('**/api/setup/status', (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: '{"needed":true}' }),
    )
    await page.route('**/api/setup', (route) =>
      route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify({
          user: { username: 'alice', nickname: '', role: 'admin' },
          recoveryCodes: [
            'AAAA-BBBB',
            'CCCC-DDDD',
            'EEEE-FFFF',
            'GGGG-HHHH',
            'JJJJ-KKKK',
            'MMMM-NNNN',
            'PPPP-QQQQ',
            'RRRR-SSSS',
          ],
        }),
      }),
    )
    await page.goto('/')
    await expect(page).toHaveURL(/\/setup$/)
    await page.getByLabel('初始化口令').fill('whatever')
    await page.getByLabel('用户名').fill('alice')
    await page.getByLabel('密码', { exact: true }).fill('password123')
    await page.getByLabel('再输一遍密码').fill('password123')
    await page.evaluate(() => {
      ;(navigator.clipboard as unknown as { writeText: () => Promise<never> }).writeText =
        () => Promise.reject(new Error('denied'))
    })
    await page.getByRole('button', { name: '创建账号' }).click()
    await expect(
      page.getByRole('heading', { name: '存好这 8 个恢复码' }),
    ).toBeVisible()
    await expect(
      page.getByRole('heading', { name: '存好这 8 个恢复码' }),
    ).toBeFocused()
    expect(
      await page.evaluate(() => {
        const event = new Event('beforeunload', { cancelable: true })
        window.dispatchEvent(event)
        return event.defaultPrevented
      }),
    ).toBe(true)
    await page.getByRole('button', { name: '复制全部' }).click()
    await expect(page.getByText('复制不了，请截图或者抄下来')).toBeVisible()
  })

  test('恢复码页：取设置、存时区 401、断网、500 都留着，不弹登录过期', async ({
    page,
  }) => {
    await page.addInitScript(() => {
      const original = Intl.DateTimeFormat.prototype.resolvedOptions
      Intl.DateTimeFormat.prototype.resolvedOptions = function (
        this: Intl.DateTimeFormat,
      ) {
        return {
          ...original.call(this),
          timeZone: 'America/Los_Angeles',
        }
      }
    })
    await page.route('**/api/auth/me', (route) =>
      route.fulfill({
        status: 401,
        contentType: 'application/json',
        body: '{"error":{"code":"UNAUTHORIZED","message":"请先登录"}}',
      }),
    )
    await page.route('**/api/setup/status', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: '{"needed":true}',
      }),
    )
    await page.route('**/api/setup', (route) =>
      route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify({
          user: { username: 'alice', nickname: '', role: 'admin' },
          recoveryCodes: [
            'AAAA-BBBB',
            'CCCC-DDDD',
            'EEEE-FFFF',
            'GGGG-HHHH',
            'JJJJ-KKKK',
            'MMMM-NNNN',
            'PPPP-QQQQ',
            'RRRR-SSSS',
          ],
        }),
      }),
    )
    let mode:
      | 'get-401'
      | 'get-network'
      | 'get-500'
      | 'patch-401'
      | 'patch-network'
      | 'patch-500' = 'get-401'
    const prefsBody = JSON.stringify({
      theme: { v: 1, marker: 'yellow', base: 'light' },
      effects: {},
      notify: { tz: 'Asia/Shanghai' },
      calendar: { customTimes: [], customDates: [] },
    })
    await page.route('**/api/prefs', async (route) => {
      const method = route.request().method()
      if (method === 'GET') {
        if (mode === 'get-401') {
          await route.fulfill({
            status: 401,
            contentType: 'application/json',
            body: '{"error":{"code":"UNAUTHORIZED","message":"请先登录"}}',
          })
          return
        }
        if (mode === 'get-500') {
          await route.fulfill({
            status: 500,
            contentType: 'application/json',
            body: '{"error":{"code":"INTERNAL","message":"服务器开小差了"}}',
          })
          return
        }
        if (mode === 'get-network') {
          await route.abort('failed')
          return
        }
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: prefsBody,
        })
        return
      }
      if (method === 'PATCH') {
        if (mode === 'patch-401') {
          await route.fulfill({
            status: 401,
            contentType: 'application/json',
            body: '{"error":{"code":"UNAUTHORIZED","message":"请先登录"}}',
          })
          return
        }
        if (mode === 'patch-500') {
          await route.fulfill({
            status: 500,
            contentType: 'application/json',
            body: '{"error":{"code":"INTERNAL","message":"服务器开小差了"}}',
          })
          return
        }
        await route.abort('failed')
        return
      }
      await route.fulfill({ status: 405, body: '' })
    })

    for (const nextMode of [
      'get-401',
      'get-network',
      'get-500',
      'patch-401',
      'patch-network',
      'patch-500',
    ] as const) {
      mode = nextMode
      await page.goto('/setup')
      await page.getByLabel('初始化口令').fill('whatever')
      await page.getByLabel('用户名').fill('alice')
      await page.getByLabel('密码', { exact: true }).fill('password123')
      await page.getByLabel('再输一遍密码').fill('password123')
      const method = nextMode.startsWith('get') ? 'GET' : 'PATCH'
      const prefsDone = page.waitForRequest(
        (request) =>
          request.url().includes('/api/prefs') &&
          request.method() === method,
      )
      await page.getByRole('button', { name: '创建账号' }).click()
      await prefsDone
      const heading = page.getByRole('heading', {
        name: '存好这 8 个恢复码',
      })
      await expect(heading, nextMode).toBeVisible()
      await page.waitForTimeout(150)
      await expect(heading, nextMode).toBeVisible()
      await expect(page, nextMode).toHaveURL(/\/setup$/)
      await expect(
        page.getByText('登录已过期，请重新登录'),
        nextMode,
      ).toHaveCount(0)
      await expect(
        page.getByText('存好这 8 个恢复码').first(),
        nextMode,
      ).toBeVisible()
    }
  })

  test('恢复码页：旧主题搬到服务器遇到 401 也留着，不弹登录过期', async ({
    page,
  }) => {
    await page.addInitScript(() => {
      localStorage.setItem(
        'xiaorizi.theme',
        JSON.stringify({ v: 1, marker: 'pink', base: 'dark' }),
      )
      localStorage.removeItem('xiaorizi.prefsSynced')
      const original = Intl.DateTimeFormat.prototype.resolvedOptions
      Intl.DateTimeFormat.prototype.resolvedOptions = function (
        this: Intl.DateTimeFormat,
      ) {
        return {
          ...original.call(this),
          timeZone: 'Asia/Shanghai',
        }
      }
    })
    await page.route('**/api/auth/me', (route) =>
      route.fulfill({
        status: 401,
        contentType: 'application/json',
        body: '{"error":{"code":"UNAUTHORIZED","message":"请先登录"}}',
      }),
    )
    await page.route('**/api/setup/status', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: '{"needed":true}',
      }),
    )
    await page.route('**/api/setup', (route) =>
      route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify({
          user: { username: 'alice', nickname: '', role: 'admin' },
          recoveryCodes: [
            'AAAA-BBBB',
            'CCCC-DDDD',
            'EEEE-FFFF',
            'GGGG-HHHH',
            'JJJJ-KKKK',
            'MMMM-NNNN',
            'PPPP-QQQQ',
            'RRRR-SSSS',
          ],
          prefs: { theme: null, effects: null },
        }),
      }),
    )
    const prefsBody = JSON.stringify({
      theme: null,
      effects: null,
      notify: { tz: 'Asia/Shanghai' },
      calendar: { customTimes: [], customDates: [] },
    })
    await page.route('**/api/prefs', async (route) => {
      if (route.request().method() === 'GET') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: prefsBody,
        })
        return
      }
      await route.fulfill({
        status: 401,
        contentType: 'application/json',
        body: '{"error":{"code":"UNAUTHORIZED","message":"请先登录"}}',
      })
    })
    await page.goto('/setup')
    await page.getByLabel('初始化口令').fill('whatever')
    await page.getByLabel('用户名').fill('alice')
    await page.getByLabel('密码', { exact: true }).fill('password123')
    await page.getByLabel('再输一遍密码').fill('password123')
    const patchDone = page.waitForRequest(
      (request) =>
        request.url().includes('/api/prefs') && request.method() === 'PATCH',
    )
    await page.getByRole('button', { name: '创建账号' }).click()
    const patchRequest = await patchDone
    expect(patchRequest.postDataJSON()).toEqual({
      theme: { v: 1, marker: 'pink', base: 'dark' },
    })
    const heading = page.getByRole('heading', { name: '存好这 8 个恢复码' })
    await expect(heading).toBeVisible()
    await page.waitForTimeout(150)
    await expect(heading).toBeVisible()
    await expect(page).toHaveURL(/\/setup$/)
    await expect(
      page.getByText('登录已过期，请重新登录'),
    ).toHaveCount(0)
  })
})

test.describe('第一次设置页交互（仅 Chromium）', () => {
  test.skip(({ browserName }) => browserName !== 'chromium', '只在 Chromium 跑')

  async function mockSetupStart(
    page: import('@playwright/test').Page,
  ): Promise<() => void> {
    let setupNeeded = true
    await page.route('**/api/auth/me', (route) =>
      route.fulfill({
        status: 401,
        contentType: 'application/json',
        body: '{"error":{"code":"UNAUTHORIZED","message":"请先登录"}}',
      }),
    )
    await page.route('**/api/setup/status', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ needed: setupNeeded }),
      }),
    )
    const closeSetup = (): void => {
      setupNeeded = false
    }
    return closeSetup
  }

  async function fillSetup(page: import('@playwright/test').Page): Promise<void> {
    await page.getByLabel('初始化口令').fill('setup-token-12345')
    await page.getByLabel('用户名').fill('alice')
    await page.getByLabel('密码', { exact: true }).fill('password123')
    await page.getByLabel('再输一遍密码').fill('password123')
  }

  test('断网时显示断网条并禁用创建，恢复后可再点', async ({ page }) => {
    await mockSetupStart(page)
    await page.goto('/setup')
    await expect(page.getByRole('button', { name: '创建账号' })).toBeEnabled()
    await page.context().setOffline(true)
    await expect(page.getByText('网络已断开，暂时不能登录')).toBeVisible()
    await expect(page.getByRole('button', { name: '创建账号' })).toBeDisabled()
    await page.context().setOffline(false)
    await expect(page.getByText('网络已断开，暂时不能登录')).toHaveCount(0)
    await expect(page.getByRole('button', { name: '创建账号' })).toBeEnabled()
  })

  test('请求连不上时提示条提示并聚焦，焦点移到提示条', async ({ page }) => {
    await mockSetupStart(page)
    await page.route('**/api/setup', (route) => route.abort('failed'))
    await page.goto('/setup')
    await fillSetup(page)
    await page.getByRole('button', { name: '创建账号' }).click()
    const alert = page.getByText('连不上服务器，请稍后再试')
    await expect(alert).toBeVisible()
    await expect(page.locator('.hd-alert')).toBeFocused()
  })

  test('用户名重名 409 显示在用户名框下面并把焦点移到用户名框', async ({
    page,
  }) => {
    await mockSetupStart(page)
    await page.route('**/api/setup', (route) =>
      route.fulfill({
        status: 409,
        contentType: 'application/json',
        body: '{"error":{"code":"USERNAME_TAKEN","message":"这个用户名已经有人用了"}}',
      }),
    )
    await page.goto('/setup')
    await fillSetup(page)
    await page.getByRole('button', { name: '创建账号' }).click()
    await expect(page.getByText('这个用户名已经有人用了')).toBeVisible()
    await expect(page.getByLabel('用户名')).toBeFocused()
  })

  test('SETUP_CLOSED 跳到登录页并提示，重新打开登录页不再提示', async ({
    page,
  }) => {
    const closeSetup = await mockSetupStart(page)
    await page.route('**/api/setup', async (route) => {
      closeSetup()
      await route.fulfill({
        status: 409,
        contentType: 'application/json',
        body: '{"error":{"code":"SETUP_CLOSED","message":"已经有管理员了，设置已关闭"}}',
      })
    })
    await page.goto('/setup')
    await fillSetup(page)
    await page.getByRole('button', { name: '创建账号' }).click()
    await expect(page).toHaveURL(/\/login$/)
    const notice = page.getByText(
      '管理员账号已经建好了，请直接登录。如果没看到恢复码，登录后去账号与安全里重新生成',
    )
    await expect(notice).toBeVisible()
    await page.reload()
    await expect(
      page.getByText(
        '管理员账号已经建好了，请直接登录。如果没看到恢复码，登录后去账号与安全里重新生成',
      ),
    ).toHaveCount(0)
  })
})
