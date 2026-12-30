/// <reference lib="dom" />
import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { createFakePrefs, mockPrefsApi } from './helpers.ts'
import {
  baseURLOf,
  copiedText,
  expectButtonInViewport,
  expectNoHorizontalOverflow,
  localIso,
  mockGuestPage,
  originOf,
  shanghaiToday,
  shanghaiYear,
  stubClipboard,
} from './invite-helpers.ts'

const RECOVERY_CODES = [
  'K7QM-4XDP',
  'W3HT-9RBC',
  'P6NJ-2VFY',
  'D8GX-7MKA',
  'T4CR-5WQH',
  'F9BY-3NJE',
  'H2VK-8PTD',
  'M5AW-6GXR',
]

async function fillRegisterForm(
  page: Page,
  values: { username: string; password: string; password2?: string },
): Promise<void> {
  await page.getByLabel('用户名').fill(values.username)
  await page.getByLabel('密码', { exact: true }).fill(values.password)
  await page
    .getByLabel('再输一遍密码')
    .fill(values.password2 ?? values.password)
}

function successBody(username: string) {
  return JSON.stringify({
    user: { username, nickname: '', role: 'user' },
    recoveryCodes: RECOVERY_CODES,
    prefs: { theme: null, effects: null },
  })
}

async function expectRecoveryCodes(page: Page): Promise<void> {
  await expect(
    page.getByRole('heading', { name: '存好这 8 个恢复码' }),
  ).toBeVisible()
  await expect(page.locator('.hd-codes li')).toHaveCount(8)
}

interface FakeInvite {
  id: string
  code: string
  createdAt: string
  expiresAt: string
  usedByUsername: string | null
}

interface FakeBackendState {
  users: Array<{
    id: string
    username: string
    role: 'admin' | 'user'
    createdAt: string
    password?: string
  }>
  invites: FakeInvite[]
  registered: Map<string, string>
}

async function attachFriendPage(
  page: Page,
  state: FakeBackendState,
  contextKey: string,
): Promise<void> {
  const fakePrefs = createFakePrefs()
  await mockPrefsApi(page, fakePrefs)
  await page.route('**/api/setup/status', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: '{"needed":false}',
    }),
  )
  await page.route('**/api/auth/me', async (route) => {
    const username = state.registered.get(contextKey)
    if (!username) {
      await route.fulfill({
        status: 401,
        contentType: 'application/json',
        body: '{"error":{"code":"UNAUTHORIZED","message":"请先登录"}}',
      })
      return
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        user: { username, nickname: '', role: 'user' },
        prefs: { theme: null, effects: null },
      }),
    })
  })
  await page.route('**/api/auth/register', async (route) => {
    const body = route.request().postDataJSON() as {
      inviteCode: string
      username: string
      password: string
    }
    const normalized = body.inviteCode
      .replace(/[\s\-\u2010-\u2015\uFF0D]/g, '')
      .toUpperCase()
    const invite = state.invites.find(
      (item) =>
        item.code.replace(/[\s-]/g, '').toUpperCase() === normalized,
    )
    if (!invite) {
      await route.fulfill({
        status: 400,
        contentType: 'application/json',
        body: '{"error":{"code":"INVALID_INVITE","message":"邀请码不对，看看有没有漏字"}}',
      })
      return
    }
    if (
      invite.usedByUsername !== null ||
      Date.parse(invite.expiresAt) <= Date.now()
    ) {
      await route.fulfill({
        status: 400,
        contentType: 'application/json',
        body: '{"error":{"code":"INVITE_USED","message":"这个邀请码用过了，请朋友再发一个"}}',
      })
      return
    }
    const username = body.username.trim().toLowerCase()
    if (state.users.some((user) => user.username === username)) {
      await route.fulfill({
        status: 409,
        contentType: 'application/json',
        body: '{"error":{"code":"USERNAME_TAKEN","message":"这个用户名已经有人用了，换一个"}}',
      })
      return
    }
    invite.usedByUsername = username
    state.users.push({
      id: `u-${username}`,
      username,
      role: 'user',
      createdAt: new Date().toISOString(),
      password: body.password,
    })
    state.registered.set(contextKey, username)
    await route.fulfill({
      status: 201,
      contentType: 'application/json',
      body: successBody(username),
    })
  })
}

test('1. 管理员生成 → 复制整段话 → 另一个浏览器打开链接注册 → 恢复码 → 今天页；同一个码再用显示用过了', async ({
  browser,
}, testInfo) => {
  const baseURL = baseURLOf(testInfo)
  const origin = originOf(testInfo)
  const year = shanghaiYear()
  const createdAt = localIso(year, 12, 26, 20, 41)
  const expiresAt = localIso(year, 12, 31, 15, 20)
  const code = 'R6KW-3TYP'
  const state: FakeBackendState = {
    users: [
      {
        id: 'u-admin',
        username: 'admin',
        role: 'admin',
        createdAt: localIso(year, 12, 1, 10, 0),
      },
    ],
    invites: [],
    registered: new Map(),
  }

  const adminContext = await browser.newContext({
    baseURL,
    timezoneId: 'Asia/Shanghai',
    viewport: { width: 390, height: 844 },
  })
  const adminPage = await adminContext.newPage()
  await stubClipboard(adminPage)
  const adminPrefs = createFakePrefs()
  await mockPrefsApi(adminPage, adminPrefs)
  await adminPage.route('**/api/auth/me', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        user: { username: 'admin', nickname: '管理员', role: 'admin' },
        prefs: adminPrefs.authPrefs(),
      }),
    }),
  )
  await adminPage.route('**/api/setup/status', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: '{"needed":false}',
    }),
  )
  await adminPage.route('**/api/admin/people', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        users: state.users.map((user) => ({
          id: user.id,
          username: user.username,
          role: user.role,
          createdAt: user.createdAt,
        })),
        invites: state.invites.map((invite) => ({
          id: invite.id,
          createdAt: invite.createdAt,
          expiresAt: invite.expiresAt,
          status: invite.usedByUsername ? 'used' : 'open',
          usedByUsername: invite.usedByUsername,
        })),
      }),
    })
  })
  await adminPage.route('**/api/admin/invites', async (route) => {
    if (route.request().method() === 'POST') {
      const invite: FakeInvite = {
        id: 'inv-1',
        code,
        createdAt,
        expiresAt,
        usedByUsername: null,
      }
      state.invites.unshift(invite)
      await route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify({
          id: invite.id,
          code: invite.code,
          createdAt: invite.createdAt,
          expiresAt: invite.expiresAt,
        }),
      })
      return
    }
    await route.fulfill({ status: 405, body: '' })
  })

  await adminPage.goto('/admin/users')
  await expect(
    adminPage.getByRole('heading', { name: '邀请码和用户' }),
  ).toBeVisible()
  await adminPage.getByRole('button', { name: '生成邀请码' }).click()
  await expect(adminPage.locator('.hd-onecode')).toHaveText(code)
  await expect(
    adminPage.getByText('12月31日 15:20 前有效，只能用一次'),
  ).toBeVisible()
  await adminPage.getByRole('button', { name: '复制给朋友' }).click()
  await expect(
    adminPage.getByRole('button', { name: '复制好了，去微信发吧' }),
  ).toBeVisible()
  expect(await copiedText(adminPage)).toBe(
    `小日子的邀请码：${code}\n` +
      `点这里注册：${origin}/register#${code}\n` +
      '12月31日 15:20 前有效，只能用一次。',
  )
  await expect(
    adminPage.getByRole('button', { name: '再生成一个' }),
  ).toBeVisible()

  const friendContext = await browser.newContext({
    baseURL,
    timezoneId: 'Asia/Shanghai',
    viewport: { width: 390, height: 844 },
  })
  const friendPage = await friendContext.newPage()
  await attachFriendPage(friendPage, state, 'friendA')
  await friendPage.goto(`/register#${code}`)
  await expect(
    friendPage.getByRole('heading', { name: '注册账号' }),
  ).toBeVisible()
  await expect(friendPage.getByLabel('邀请码')).toHaveValue(code)
  await expect(friendPage.getByText('已经帮你填好了')).toBeVisible()
  await fillRegisterForm(friendPage, {
    username: 'friend1',
    password: 'friend-password-123',
  })
  await friendPage.getByRole('button', { name: '注册' }).click()
  await expectRecoveryCodes(friendPage)
  await friendPage.getByRole('checkbox', { name: '我已经存好了' }).check()
  await friendPage.getByRole('button', { name: '继续' }).click()
  await expect(friendPage).toHaveURL('/')
  await expect(
    friendPage.getByRole('heading', { name: '今天', level: 1 }),
  ).toBeVisible()

  // 同一个码再来一次：用过了。
  const secondContext = await browser.newContext({
    baseURL,
    timezoneId: 'Asia/Shanghai',
    viewport: { width: 390, height: 844 },
  })
  const secondPage = await secondContext.newPage()
  await attachFriendPage(secondPage, state, 'friendB')
  await secondPage.goto(`/register#${code}`)
  await fillRegisterForm(secondPage, {
    username: 'friend2',
    password: 'friend-password-456',
  })
  await secondPage.getByRole('button', { name: '注册' }).click()
  await expect(
    secondPage.getByText('这个邀请码用过了，请朋友再发一个'),
  ).toBeVisible()
  await expect(secondPage).toHaveURL(new RegExp(`/register#${code}$`))
  await expect(
    secondPage.getByRole('heading', { name: '注册账号' }),
  ).toBeVisible()

  await adminContext.close()
  await friendContext.close()
  await secondContext.close()
})

test('1b. 登录页「用邀请码注册」在忘记密码旁边；恢复码用完时提示换一句', async ({
  page,
}) => {
  await mockGuestPage(page)
  await page.route('**/api/auth/recover', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: '{"remaining":0}',
    }),
  )
  await page.goto('/login')
  const forgot = page.getByRole('button', { name: '忘记密码' })
  const register = page.getByRole('button', { name: '用邀请码注册' })
  await expect(forgot).toBeVisible()
  await expect(register).toBeVisible()
  const forgotBox = await forgot.boundingBox()
  const registerBox = await register.boundingBox()
  expect(forgotBox).not.toBeNull()
  expect(registerBox).not.toBeNull()
  expect(Math.abs(forgotBox!.y - registerBox!.y)).toBeLessThan(8)
  expect(registerBox!.x).toBeGreaterThan(forgotBox!.x)

  await register.click()
  await expect(page).toHaveURL(/\/register$/)
  await expect(
    page.getByRole('heading', { name: '注册账号' }),
  ).toBeVisible()
  await page.goBack()
  await expect(page).toHaveURL(/\/login$/)

  await page.getByLabel('用户名').fill('alice')
  await forgot.click()
  await expect(page).toHaveURL(/\/recover$/)
  await page.getByLabel('恢复码').fill('AAAA-BBBB')
  await page.getByLabel('新密码', { exact: true }).fill('new-password-123')
  await page.getByLabel('再输一遍新密码').fill('new-password-123')
  await page.getByRole('button', { name: '重设密码' }).click()
  await expect(page).toHaveURL(/\/login$/)
  await expect(
    page.getByText(
      '密码改好了，请用新密码登录。恢复码用完了，登录后记得重新生成',
    ),
  ).toBeVisible()
})

test('2. 从链接进来已填好；自己打开、超长截掉、忽略 ? 参数', async ({
  page,
}) => {
  await mockGuestPage(page)
  await page.goto('/register#R6KW-3TYP')
  await expect(page.getByLabel('邀请码')).toHaveValue('R6KW-3TYP')
  await expect(page.getByText('已经帮你填好了')).toBeVisible()

  await page.goto('/register?from=wechat#R6KW-3TYP?from=wechat&scene=1')
  await expect(page.getByLabel('邀请码')).toHaveValue('R6KW-3TYP')
  await page.goto('/register#R6KW-3TYP#frag')
  await expect(page.getByLabel('邀请码')).toHaveValue('R6KW-3TYP')

  await page.goto('/register')
  await expect(page.getByLabel('邀请码')).toHaveValue('')
  await expect(page.getByText('8 位，大小写都行')).toBeVisible()

  await page.goto('/register?invite=R6KW-3TYP')
  await expect(page.getByLabel('邀请码')).toHaveValue('')
  await expect(page.getByText('8 位，大小写都行')).toBeVisible()

  await page.goto(`/register#${'A'.repeat(100)}`)
  await expect(page.getByLabel('邀请码')).toHaveValue('A'.repeat(32))
  const hashLength = await page.evaluate(() => window.location.hash.length)
  expect(hashLength).toBe(101)
})

test('2b. 邀请码里空格、横线、大小写不管', async ({ page }) => {
  await mockGuestPage(page)
  let sentCode = ''
  await page.route('**/api/auth/register', async (route) => {
    const body = route.request().postDataJSON() as { inviteCode: string }
    sentCode = body.inviteCode
    await route.fulfill({
      status: 201,
      contentType: 'application/json',
      body: successBody('friend1'),
    })
  })
  await page.goto('/register#r6kw 3typ')
  await expect(page.getByLabel('邀请码')).toHaveValue('r6kw 3typ')
  await fillRegisterForm(page, {
    username: 'friend1',
    password: 'friend-password-123',
  })
  await page.getByRole('button', { name: '注册' }).click()
  await expectRecoveryCodes(page)
  expect(sentCode).toBe('r6kw 3typ')
})

test('3. 注册成功后的恢复码页：按返回、前进码还在；刷新后登录状态还在，码不再出现', async ({
  page,
}) => {
  await mockGuestPage(page)
  let registered = false
  await page.route('**/api/auth/me', (route) => {
    if (!registered) {
      return route.fulfill({
        status: 401,
        contentType: 'application/json',
        body: '{"error":{"code":"UNAUTHORIZED","message":"请先登录"}}',
      })
    }
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        user: { username: 'friend1', nickname: '', role: 'user' },
        prefs: { theme: null, effects: null },
      }),
    })
  })
  await page.route('**/api/auth/register', async (route) => {
    registered = true
    await route.fulfill({
      status: 201,
      contentType: 'application/json',
      body: successBody('friend1'),
    })
  })
  await page.goto('/login')
  await page.getByRole('button', { name: '用邀请码注册' }).click()
  await expect(page).toHaveURL(/\/register$/)
  await page.getByLabel('邀请码').fill('R6KW-3TYP')
  await fillRegisterForm(page, {
    username: 'friend1',
    password: 'friend-password-123',
  })
  await page.getByRole('button', { name: '注册' }).click()
  await expectRecoveryCodes(page)
  await expect(page).toHaveURL('/')

  await page.goBack()
  await expectRecoveryCodes(page)
  await page.goForward()
  await expectRecoveryCodes(page)

  await page.reload()
  await expect(
    page.getByRole('heading', { name: '今天', level: 1 }),
  ).toBeVisible()
  await expect(
    page.getByRole('heading', { name: '存好这 8 个恢复码' }),
  ).toHaveCount(0)
})

test('4. 没填、格式不对：提示写在对应框下面，不发请求', async ({
  page,
}) => {
  await mockGuestPage(page)
  let registerCalls = 0
  await page.route('**/api/auth/register', async (route) => {
    registerCalls += 1
    await route.fulfill({ status: 500, body: '' })
  })
  await page.goto('/register')
  await page.getByRole('button', { name: '注册' }).click()
  await expect(page.getByText('还没填邀请码')).toBeVisible()
  await expect(page.getByText('还没起用户名')).toBeVisible()
  await expect(page.getByText('密码至少 10 位，现在 0 位')).toBeVisible()

  await page.getByLabel('邀请码').fill('R6KW-3TYP')
  await page.getByLabel('用户名').fill('ab')
  await page.getByLabel('密码', { exact: true }).fill('123456')
  await page.getByLabel('再输一遍密码').fill('123456')
  await page.getByRole('button', { name: '注册' }).click()
  await expect(
    page.getByText('要 3 到 20 位字母、数字或下划线'),
  ).toBeVisible()
  await expect(page.getByText('密码至少 10 位，现在 6 位')).toBeVisible()
  expect(registerCalls).toBe(0)
})

test('5. 两次输入的密码不一样', async ({ page }) => {
  await mockGuestPage(page)
  let registerCalls = 0
  await page.route('**/api/auth/register', async (route) => {
    registerCalls += 1
    await route.fulfill({ status: 500, body: '' })
  })
  await page.goto('/register#R6KW-3TYP')
  await fillRegisterForm(page, {
    username: 'friend1',
    password: 'password-1234',
    password2: 'password-5678',
  })
  await page.getByRole('button', { name: '注册' }).click()
  await expect(page.getByText('两次输入的密码不一样')).toBeVisible()
  expect(registerCalls).toBe(0)
})

test('5b. 正在注册：按钮文字换成正在注册，花摇，连点只发一次', async ({
  page,
}) => {
  await mockGuestPage(page)
  let calls = 0
  let release = (): void => undefined
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  let arrived = (): void => undefined
  const requestArrived = new Promise<void>((resolve) => {
    arrived = resolve
  })
  await page.route('**/api/auth/register', async (route) => {
    calls += 1
    arrived()
    await gate
    await route.fulfill({
      status: 201,
      contentType: 'application/json',
      body: successBody('friend1'),
    })
  })
  await page.goto('/register#R6KW-3TYP')
  await fillRegisterForm(page, {
    username: 'friend1',
    password: 'friend-password-123',
  })
  const submit = page.getByRole('button', { name: '注册' })
  await submit.evaluate((element) => {
    const node = element as HTMLElement
    node.click()
    node.click()
  })
  await requestArrived
  expect(calls).toBe(1)
  await expect(page.locator('main.hd-cover')).toHaveAttribute(
    'data-busy',
    'true',
  )
  await expect(
    page.getByRole('button', { name: /正在注册/ }),
  ).toBeVisible()
  release()
  await expectRecoveryCodes(page)
  expect(calls).toBe(1)
})

test('6a. 码不对', async ({ page }) => {
  await mockGuestPage(page)
  let registerCalls = 0
  await page.route('**/api/auth/register', async (route) => {
    registerCalls += 1
    await route.fulfill({
      status: 400,
      contentType: 'application/json',
      body: '{"error":{"code":"INVALID_INVITE","message":"邀请码不对，看看有没有漏字"}}',
    })
  })
  await page.goto('/register#R6KW-3TYP')
  await fillRegisterForm(page, {
    username: 'friend1',
    password: 'friend-password-123',
  })
  await page.getByRole('button', { name: '注册' }).click()
  await expect(
    page.getByText('邀请码不对，看看有没有漏字'),
  ).toBeVisible()
  await expect(page.getByLabel('用户名')).toHaveValue('friend1')
  await expect(page.getByLabel('密码', { exact: true })).toHaveValue(
    'friend-password-123',
  )
  await expect(page).toHaveURL(/\/register#R6KW-3TYP$/)
  expect(registerCalls).toBe(1)
})

test('6b. 码过期', async ({ page }) => {
  await mockGuestPage(page)
  await page.route('**/api/auth/register', (route) =>
    route.fulfill({
      status: 400,
      contentType: 'application/json',
      body: '{"error":{"code":"INVITE_EXPIRED","message":"这个邀请码过期了，请朋友再发一个"}}',
    }),
  )
  await page.goto('/register#R6KW-3TYP')
  await fillRegisterForm(page, {
    username: 'friend1',
    password: 'friend-password-123',
  })
  await page.getByRole('button', { name: '注册' }).click()
  await expect(
    page.getByText('这个邀请码过期了，请朋友再发一个'),
  ).toBeVisible()
})

test('6c. 用户名被占：码和别的内容都留着', async ({ page }) => {
  await mockGuestPage(page)
  await page.route('**/api/auth/register', (route) =>
    route.fulfill({
      status: 409,
      contentType: 'application/json',
      body: '{"error":{"code":"USERNAME_TAKEN","message":"这个用户名已经有人用了，换一个"}}',
    }),
  )
  await page.goto('/register#R6KW-3TYP')
  await fillRegisterForm(page, {
    username: 'friend1',
    password: 'friend-password-123',
  })
  await page.getByRole('button', { name: '注册' }).click()
  await expect(
    page.getByText('这个用户名已经有人用了，换一个'),
  ).toBeVisible()
  await expect(page.getByLabel('邀请码')).toHaveValue('R6KW-3TYP')
  await expect(page.getByLabel('用户名')).toHaveValue('friend1')
  await expect(page.getByLabel('密码', { exact: true })).toHaveValue(
    'friend-password-123',
  )
  await expect(page).toHaveURL(/\/register#R6KW-3TYP$/)
})

test('6d. 锁定倒计时和登录页一样，按钮禁用', async ({ page }) => {
  await page.clock.install({
    time: new Date('2026-12-28T15:20:00+08:00'),
  })
  await mockGuestPage(page)
  await page.route('**/api/auth/register', (route) =>
    route.fulfill({
      status: 429,
      contentType: 'application/json',
      body: '{"error":{"code":"LOCKED","message":"输错太多次了，请稍后再试","retryAfterSeconds":60}}',
    }),
  )
  await page.goto('/register#R6KW-3TYP')
  await fillRegisterForm(page, {
    username: 'friend1',
    password: 'friend-password-123',
  })
  await page.getByRole('button', { name: '注册' }).click()
  await expect(
    page.getByText('输错太多次了，还要等'),
  ).toBeVisible()
  await expect(page.locator('.hd-alert time')).toHaveText('1 分 0 秒')
  await expect(page.getByRole('button', { name: '注册' })).toBeDisabled()
  await page.clock.runFor(1000)
  await expect(page.locator('.hd-alert time')).toHaveText('59 秒')
  await expect(page.getByRole('button', { name: '注册' })).toBeDisabled()
})

test('6e. 断网：顶部断网条，注册按钮禁用，恢复后可点', async ({
  page,
}) => {
  await mockGuestPage(page)
  let registerCalls = 0
  await page.route('**/api/auth/register', async (route) => {
    registerCalls += 1
    await route.fulfill({ status: 500, body: '' })
  })
  await page.goto('/register#R6KW-3TYP')
  await page.context().setOffline(true)
  await expect(
    page.getByText('网络已断开，暂时不能注册'),
  ).toBeVisible()
  const submit = page.getByRole('button', { name: '注册' })
  await expect(submit).toBeDisabled()
  await page.context().setOffline(false)
  await expect(page.getByText('网络已断开，暂时不能注册')).toHaveCount(0)
  await expect(submit).toBeEnabled()
  expect(registerCalls).toBe(0)
})

test('6f. 没收到结果：写清提示，不自动重发，网址里的 # 还在', async ({
  page,
}) => {
  await mockGuestPage(page)
  let registerCalls = 0
  await page.route('**/api/auth/register', async (route) => {
    registerCalls += 1
    await route.abort('failed')
  })
  await page.goto('/register#R6KW-3TYP')
  await fillRegisterForm(page, {
    username: 'friend1',
    password: 'friend-password-123',
  })
  await page.getByRole('button', { name: '注册' }).click()
  await expect(
    page.getByText(
      '没收到结果，账号可能已经建好了。先去登录试试，能进去的话，到「账号与安全」重新生成恢复码',
    ),
  ).toBeVisible()
  await expect(page).toHaveURL(/\/register#R6KW-3TYP$/)
  await page.waitForTimeout(800)
  expect(registerCalls).toBe(1)
})

test('6g. 超时也算没收到结果，不自动重发', async ({ page }) => {
  await page.clock.install({
    time: new Date('2026-12-28T15:20:00+08:00'),
  })
  await mockGuestPage(page)
  let registerCalls = 0
  let releaseRoute = (): void => undefined
  const gate = new Promise<void>((resolve) => {
    releaseRoute = resolve
  })
  await page.route('**/api/auth/register', async (route) => {
    registerCalls += 1
    // 先不回：等客户端超时。
    await gate
    await route.abort('failed').catch(() => undefined)
  })
  await page.goto('/register#R6KW-3TYP')
  await fillRegisterForm(page, {
    username: 'friend1',
    password: 'friend-password-123',
  })
  await page.getByRole('button', { name: '注册' }).click()
  await page.clock.runFor(20000)
  await expect(
    page.getByText(
      '没收到结果，账号可能已经建好了。先去登录试试，能进去的话，到「账号与安全」重新生成恢复码',
    ),
  ).toBeVisible()
  await page.clock.runFor(5000)
  expect(registerCalls).toBe(1)
  releaseRoute()
})

test('6j. 页面开着时网址 # 后面的码换了会跟着换，自己改过的不覆盖；改码收掉没收到结果', async ({
  page,
}) => {
  await mockGuestPage(page)
  await page.route('**/api/auth/register', async (route) => {
    await route.abort('failed')
  })
  await page.goto('/register#R6KW-3TYP')
  const code = page.getByLabel('邀请码')
  await expect(code).toHaveValue('R6KW-3TYP')
  await expect(page.getByText('已经帮你填好了')).toBeVisible()

  await page.evaluate(() => {
    window.location.hash = '#NEW-CODE2'
  })
  await expect(code).toHaveValue('NEW-CODE2')
  await expect(page.getByText('已经帮你填好了')).toBeVisible()

  await fillRegisterForm(page, {
    username: 'friend1',
    password: 'friend-password-123',
  })
  await page.getByRole('button', { name: '注册' }).click()
  const lost = page.getByText(
    '没收到结果，账号可能已经建好了。先去登录试试，能进去的话，到「账号与安全」重新生成恢复码',
  )
  await expect(lost).toBeVisible()

  await page.evaluate(() => {
    window.location.hash = '#THIRD-CODE'
  })
  await expect(code).toHaveValue('THIRD-CODE')
  await expect(lost).toHaveCount(0)

  await code.fill('MINE-CODE')
  await page.getByRole('button', { name: '注册' }).click()
  await expect(lost).toBeVisible()
  await code.fill('ANOTHER-CODE')
  await expect(lost).toHaveCount(0)
  await page.evaluate(() => {
    window.location.hash = '#FOURTH-CODE'
  })
  await expect(code).toHaveValue('ANOTHER-CODE')
})

test('6h. 已经登录：不显示表单，显示登录的是谁和回首页', async ({
  page,
}) => {
  const fakePrefs = createFakePrefs()
  await mockPrefsApi(page, fakePrefs)
  await page.route('**/api/auth/me', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        user: { username: 'xiaoyu', nickname: '', role: 'user' },
        prefs: fakePrefs.authPrefs(),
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
  await page.goto('/register#R6KW-3TYP')
  await expect(
    page.getByRole('heading', { name: '你已经登录了' }),
  ).toBeVisible()
  await expect(
    page.getByText(
      '这台手机上登录的是 xiaoyu。要注册新账号，先退出登录。',
    ),
  ).toBeVisible()
  await expect(page.getByLabel('邀请码')).toHaveCount(0)
  await page.getByRole('button', { name: '回到小日子' }).click()
  await expect(page).toHaveURL('/')
  await expect(
    page.getByRole('heading', { name: '今天', level: 1 }),
  ).toBeVisible()
})

test('6i. 在微信里打开：提示去浏览器打开，照样能填，不叠装到桌面的提示', async ({
  browser,
}, testInfo) => {
  const context = await browser.newContext({
    baseURL: baseURLOf(testInfo),
    timezoneId: 'Asia/Shanghai',
    viewport: { width: 390, height: 844 },
    userAgent:
      'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36 MicroMessenger/8.0',
  })
  const page = await context.newPage()
  await mockGuestPage(page)
  await page.goto('/register#R6KW-3TYP')
  await expect(
    page.getByText(
      '点右上角「···」，选「在浏览器打开」再注册，以后才好找回来',
    ),
  ).toBeVisible()
  await expect(page.getByText('把小日子放到桌面')).toHaveCount(0)
  await expect(page.getByText('添加到桌面')).toHaveCount(0)
  await page.getByLabel('用户名').fill('friend1')
  await page.getByLabel('密码', { exact: true }).fill('friend-password-123')
  await expect(page.getByLabel('用户名')).toHaveValue('friend1')
  await context.close()
})

test('8. 换人注册后，这台手机里上一个人的本机缓存不能露出来', async ({
  page,
}) => {
  await page.addInitScript(() => {
    localStorage.setItem(
      'xiaorizi.theme',
      JSON.stringify({ v: 1, marker: 'pink', base: 'dark' }),
    )
  })
  const fakePrefs = createFakePrefs()
  await mockPrefsApi(page, fakePrefs)
  const today = shanghaiToday()
  const stamp = '2026-12-01T00:00:00.000Z'
  let events = [
    {
      id: 'evt-a',
      kind: 'event',
      title: '甲的秘密',
      note: '',
      categoryId: null,
      date: today,
      allDay: false,
      startTime: '09:00',
      endTime: '10:00',
      tz: 'Asia/Shanghai',
      remindMinutes: null,
      completedAt: null,
      repeat: { type: 'none' },
      rule: { type: 'none' },
      saveId: 'save-a',
      createdAt: stamp,
      updatedAt: stamp,
    },
  ]
  await page.route('**/api/events**', async (route) => {
    if (route.request().method() === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ events, overrides: [] }),
      })
      return
    }
    await route.fulfill({ status: 405, body: '' })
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
      body: '{"needed":false}',
    }),
  )
  await page.route('**/api/auth/login', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        user: { username: 'alice', nickname: '', role: 'user' },
        prefs: {
          theme: { v: 1, marker: 'pink', base: 'dark' },
          effects: null,
        },
      }),
    }),
  )
  await page.route('**/api/auth/logout', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: '{"ok":true}',
    }),
  )
  await page.route('**/api/auth/recovery-codes', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: '{"remaining":7}',
    }),
  )
  await page.route('**/api/auth/register', (route) =>
    route.fulfill({
      status: 201,
      contentType: 'application/json',
      body: successBody('friend1'),
    }),
  )

  await page.goto('/login')
  await page.getByLabel('用户名').fill('alice')
  await page.getByLabel('密码', { exact: true }).fill('alice-password-123')
  await page.getByRole('button', { name: '登录' }).click()
  await expect(
    page.getByRole('heading', { name: '今天', level: 1 }),
  ).toBeVisible()
  await expect(page.locator('html')).toHaveAttribute('data-marker', 'pink')
  await expect(page.locator('html')).toHaveAttribute('data-paper', 'dark')
  await expect(page.getByText('甲的秘密').first()).toBeVisible()

  // 退出登录（会清掉内存里的安排和当前登录态，但本机主题缓存还在）。
  await page
    .getByRole('navigation', { name: '主导航' })
    .getByRole('link', { name: '我的', exact: true })
    .click()
  await page.getByRole('link', { name: '账号和数据' }).click()
  await page.getByRole('link', { name: '账号与安全' }).click()
  await page.getByRole('button', { name: '退出登录' }).click()
  await expect(page).toHaveURL(/\/login$/)
  events = []

  await page.goto('/register#R6KW-3TYP')
  await fillRegisterForm(page, {
    username: 'friend1',
    password: 'friend-password-123',
  })
  await page.getByRole('button', { name: '注册' }).click()
  await expectRecoveryCodes(page)
  await page.getByRole('checkbox', { name: '我已经存好了' }).check()
  await page.getByRole('button', { name: '继续' }).click()
  await expect(
    page.getByRole('heading', { name: '今天', level: 1 }),
  ).toBeVisible()
  // 新用户的默认外观，不露上一个人的深色/粉马克笔，也不露上一个人的安排。
  await expect(page.locator('html')).toHaveAttribute('data-marker', 'yellow')
  await expect(page.locator('html')).toHaveAttribute('data-paper', 'light')
  await expect(page.getByText('甲的秘密')).toHaveCount(0)
  await expect(page.getByText('今天很轻松')).toBeVisible()
})

test('9. 码和密码不出现在请求网址、本机存储和控制台里', async ({
  page,
}) => {
  const code = 'R6KW-3TYP'
  const password = 'very-secret-password-987'
  await mockGuestPage(page)
  let registered = false
  await page.route('**/api/auth/me', (route) => {
    if (!registered) {
      return route.fulfill({
        status: 401,
        contentType: 'application/json',
        body: '{"error":{"code":"UNAUTHORIZED","message":"请先登录"}}',
      })
    }
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        user: { username: 'friend1', nickname: '', role: 'user' },
        prefs: { theme: null, effects: null },
      }),
    })
  })
  await page.route('**/api/auth/register', async (route) => {
    registered = true
    await route.fulfill({
      status: 201,
      contentType: 'application/json',
      body: successBody('friend1'),
    })
  })
  const requestUrls: string[] = []
  const consoleText: string[] = []
  page.on('request', (request) => requestUrls.push(request.url()))
  page.on('console', (message) => consoleText.push(message.text()))
  page.on('pageerror', (error) => consoleText.push(error.message))

  await page.goto(`/register#${code}`)
  await fillRegisterForm(page, {
    username: 'friend1',
    password,
  })
  await page.getByRole('button', { name: '注册' }).click()
  await expectRecoveryCodes(page)
  await page.getByRole('checkbox', { name: '我已经存好了' }).check()
  await page.getByRole('button', { name: '继续' }).click()
  await expect(
    page.getByRole('heading', { name: '今天', level: 1 }),
  ).toBeVisible()

  for (const url of requestUrls) {
    expect(url, url).not.toContain(code)
    expect(url, url).not.toContain(password)
  }
  const storageText = await page.evaluate(() => {
    const local: Record<string, string | null> = {}
    for (let index = 0; index < localStorage.length; index += 1) {
      const key = localStorage.key(index)
      if (key !== null) local[key] = localStorage.getItem(key)
    }
    const session: Record<string, string | null> = {}
    for (let index = 0; index < sessionStorage.length; index += 1) {
      const key = sessionStorage.key(index)
      if (key !== null) session[key] = sessionStorage.getItem(key)
    }
    return JSON.stringify({ local, session })
  })
  expect(storageText).not.toContain(code)
  expect(storageText).not.toContain(password)
  for (const text of consoleText) {
    expect(text, text).not.toContain(code)
    expect(text, text).not.toContain(password)
  }
})

test('10. 320px 宽、字号 125%、夜间：注册页不横着滚，键盘弹出时注册按钮够得到', async ({
  page,
}) => {
  await page.addInitScript(() => {
    localStorage.setItem(
      'xiaorizi.theme',
      JSON.stringify({ v: 1, marker: 'yellow', base: 'dark' }),
    )
  })
  await page.setViewportSize({ width: 320, height: 568 })
  await mockGuestPage(page)
  await page.goto('/register#R6KW-3TYP')
  await expect(
    page.getByRole('heading', { name: '注册账号' }),
  ).toBeVisible()
  await page.evaluate(() => {
    document.documentElement.style.fontSize = '125%'
  })
  await page.getByLabel('用户名').fill('a')
  await page.getByLabel('密码', { exact: true }).fill('123')
  await page.getByLabel('再输一遍密码').fill('456')
  await page.getByRole('button', { name: '注册' }).click()
  await expect(
    page.getByText('要 3 到 20 位字母、数字或下划线'),
  ).toBeVisible()
  await expectNoHorizontalOverflow(page)

  // 模拟键盘弹出：可视高度变矮，滚到按钮后按钮完整在屏幕里，也点得到。
  await page.setViewportSize({ width: 320, height: 340 })
  const submit = page.getByRole('button', { name: '注册' })
  await expectButtonInViewport(page, submit)
  await submit.click()
  await expect(
    page.getByText('要 3 到 20 位字母、数字或下划线'),
  ).toBeVisible()
  await expectNoHorizontalOverflow(page)
})

test('10b. 320px 宽、字号 125%、夜间：管理页不横着滚，按钮不被挡', async ({
  page,
}) => {
  const year = shanghaiYear()
  const fakePrefs = createFakePrefs({
    theme: { v: 1, marker: 'yellow', base: 'dark' },
  })
  await mockPrefsApi(page, fakePrefs)
  await page.setViewportSize({ width: 320, height: 568 })
  await page.route('**/api/auth/me', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        user: { username: 'admin', nickname: '管理员', role: 'admin' },
        prefs: fakePrefs.authPrefs(),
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
  await page.route('**/api/admin/people', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        users: [
          {
            id: 'u-admin',
            username: 'admin',
            role: 'admin',
            createdAt: localIso(year, 12, 1, 10, 0),
          },
          {
            id: 'u-long',
            username: 'a_very_long_user_name_for_wrap',
            role: 'user',
            createdAt: localIso(year, 12, 20, 10, 0),
          },
        ],
        invites: [
          {
            id: 'inv-1',
            createdAt: localIso(year, 12, 26, 20, 41),
            expiresAt: localIso(year, 12, 31, 15, 20),
            status: 'open',
            usedByUsername: null,
          },
        ],
      }),
    }),
  )
  await page.goto('/admin/users')
  await expect(
    page.getByRole('heading', { name: '邀请码和用户' }),
  ).toBeVisible()
  await expect(page.getByText('a_very_long_user_name_for_wrap')).toBeVisible()
  await expect(page.locator('html')).toHaveAttribute('data-paper', 'dark')
  await page.evaluate(() => {
    document.documentElement.style.fontSize = '125%'
  })
  await expectNoHorizontalOverflow(page)
  const generate = page.getByRole('button', { name: '生成邀请码' })
  await expectButtonInViewport(page, generate)
  await page.getByRole('button', { name: /^给 a_very_long_user_name_for_wrap 重置密码$/ }).scrollIntoViewIfNeeded()
  await expectButtonInViewport(
    page,
    page.getByRole('button', {
      name: '给 a_very_long_user_name_for_wrap 重置密码',
    }),
  )
  await expectNoHorizontalOverflow(page)
})
