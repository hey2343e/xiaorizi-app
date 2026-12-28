/// <reference lib="dom" />
import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { createFakePrefs, mockPrefsApi } from './helpers.ts'
import {
  copiedText,
  localIso,
  mockAdminPage,
  originOf,
  shanghaiYear,
  stubClipboard,
} from './invite-helpers.ts'
import type { TestInfo } from '@playwright/test'

interface AdminUser {
  id: string
  username: string
  role: 'admin' | 'user'
  createdAt: string
}

interface AdminInvite {
  id: string
  createdAt: string
  expiresAt: string
  status: 'open' | 'used' | 'expired'
  usedByUsername: string | null
}

function baseUsers(year: number): AdminUser[] {
  return [
    {
      id: 'u-admin',
      username: 'admin',
      role: 'admin',
      createdAt: localIso(year, 12, 1, 10, 0),
    },
    {
      id: 'u-dandan',
      username: 'dandan',
      role: 'user',
      createdAt: localIso(year, 12, 19, 9, 30),
    },
  ]
}

async function mockPeople(
  page: Page,
  data: { users: AdminUser[]; invites: AdminInvite[] },
): Promise<void> {
  await page.route('**/api/admin/people', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(data),
    })
  })
}

test.describe('管理 › 邀请码和用户', () => {
  test('1. 生成邀请码、复制整段话 2.5 秒恢复、只留在内存，刷新换回生成按钮', async ({
    page,
  }, testInfo) => {
    const year = shanghaiYear()
    const createdAt = localIso(year, 12, 26, 20, 41)
    const expiresAt = localIso(year, 12, 31, 15, 20)
    const code = 'R6KW-3TYP'
    const data = {
      users: baseUsers(year).slice(0, 1),
      invites: [] as AdminInvite[],
    }
    await stubClipboard(page)
    await mockAdminPage(page)
    await mockPeople(page, data)
    await page.route('**/api/admin/invites', async (route) => {
      if (route.request().method() !== 'POST') {
        await route.fulfill({ status: 405, body: '' })
        return
      }
      const invite: AdminInvite = {
        id: 'inv-1',
        createdAt,
        expiresAt,
        status: 'open',
        usedByUsername: null,
      }
      data.invites.unshift(invite)
      await route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify({
          id: invite.id,
          code,
          createdAt,
          expiresAt,
        }),
      })
    })

    await page.goto('/admin/users')
    await expect(
      page.getByRole('heading', { name: '邀请码和用户' }),
    ).toBeVisible()
    await expect(
      page.getByText('发给朋友就能注册，用一次，7 天内有效'),
    ).toBeVisible()
    await expect(page.getByText('还没人用')).toHaveCount(0)
    await expect(page.getByText('用过和过期的')).toHaveCount(0)

    await page.getByRole('button', { name: '生成邀请码' }).click()
    await expect(page.locator('.hd-onecode')).toHaveText(code)
    await expect(
      page.getByText('12月31日 15:20 前有效，只能用一次'),
    ).toBeVisible()
    await expect(
      page.getByText('发给朋友就能注册，用一次，7 天内有效'),
    ).toHaveCount(0)
    await expect(page.getByText('还没人用')).toBeVisible()
    await expect(
      page.getByText('12月26日 20:41 生成，12月31日前有效'),
    ).toBeVisible()
    await expect(
      page.getByRole('button', { name: '再生成一个' }),
    ).toHaveCount(0)

    await page.getByRole('button', { name: '复制给朋友' }).click()
    await expect(
      page.getByRole('button', { name: '复制好了，去微信发吧' }),
    ).toBeVisible()
    const expectedText =
      `小日子的邀请码：${code}\n` +
      `点这里注册：${originOf(testInfo)}/register#${code}\n` +
      '12月31日 15:20 前有效，只能用一次。'
    expect(await copiedText(page)).toBe(expectedText)
    await expect(
      page.getByRole('button', { name: '再生成一个' }),
    ).toBeVisible()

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

    // 2.5 秒后按钮变回「复制给朋友」。
    await expect(
      page.getByRole('button', { name: '复制给朋友' }),
    ).toBeVisible({ timeout: 4000 })

    await page.reload()
    await expect(
      page.getByRole('button', { name: '生成邀请码' }),
    ).toBeVisible()
    await expect(page.locator('.hd-onecode')).toHaveCount(0)
    await expect(page.getByText(code)).toHaveCount(0)
    await expect(page.getByText('还没人用')).toBeVisible()
  })

  test('2. 复制不了：提示并摆出整段话；复制过才出现「再生成一个」', async ({
    page,
  }, testInfo) => {
    const year = shanghaiYear()
    const createdAt = localIso(year, 12, 26, 20, 41)
    const expiresAt = localIso(year, 12, 31, 15, 20)
    const code = 'R6KW-3TYP'
    await stubClipboard(page, true)
    await mockAdminPage(page)
    await mockPeople(page, {
      users: baseUsers(year).slice(0, 1),
      invites: [],
    })
    await page.route('**/api/admin/invites', (route) =>
      route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify({
          id: 'inv-1',
          code,
          createdAt,
          expiresAt,
        }),
      }),
    )
    await page.goto('/admin/users')
    await page.getByRole('button', { name: '生成邀请码' }).click()
    await expect(page.locator('.hd-onecode')).toHaveText(code)
    await page.getByRole('button', { name: '复制给朋友' }).click()
    await expect(
      page.getByText('复制不了，请按住下面的字自己复制'),
    ).toBeVisible()
    const text = page.locator('p.hd-text-body.select-all')
    await expect(text).toHaveText(
      `小日子的邀请码：${code}\n` +
        `点这里注册：${originOf(testInfo)}/register#${code}\n` +
        '12月31日 15:20 前有效，只能用一次。',
    )
    await expect(
      page.getByRole('button', { name: '再生成一个' }),
    ).toBeVisible()
  })

  test('3. 生成邀请码连点只发一次请求', async ({ page }) => {
    const year = shanghaiYear()
    const createdAt = localIso(year, 12, 26, 20, 41)
    const expiresAt = localIso(year, 12, 31, 15, 20)
    await mockAdminPage(page)
    await mockPeople(page, {
      users: baseUsers(year).slice(0, 1),
      invites: [],
    })
    let calls = 0
    let release = (): void => undefined
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    let arrived = (): void => undefined
    const requestArrived = new Promise<void>((resolve) => {
      arrived = resolve
    })
    await page.route('**/api/admin/invites', async (route) => {
      calls += 1
      arrived()
      await gate
      await route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify({
          id: 'inv-1',
          code: 'R6KW-3TYP',
          createdAt,
          expiresAt,
        }),
      })
    })
    await page.goto('/admin/users')
    const button = page.getByRole('button', { name: '生成邀请码' })
    await button.waitFor()
    await button.evaluate((element) => {
      const node = element as HTMLElement
      node.click()
      node.click()
      node.click()
    })
    await requestArrived
    expect(calls).toBe(1)
    release()
    await expect(page.locator('.hd-onecode')).toHaveText('R6KW-3TYP')
    expect(calls).toBe(1)
  })

  test('4. 列表：用过和过期的默认收着，点开写清谁用了/过期，小字写生成时间；日期按当地写、不是今年带年份', async ({
    page,
  }) => {
    const year = shanghaiYear()
    const prevYear = year - 1
    const data = {
      users: baseUsers(year),
      invites: [
        {
          id: 'inv-open',
          createdAt: localIso(year, 12, 26, 20, 41),
          expiresAt: localIso(year, 12, 31, 15, 20),
          status: 'open' as const,
          usedByUsername: null,
        },
        {
          id: 'inv-used',
          createdAt: localIso(year, 12, 20, 11, 5),
          expiresAt: localIso(year, 12, 27, 11, 5),
          status: 'used' as const,
          usedByUsername: 'dandan',
        },
        {
          id: 'inv-old',
          createdAt: localIso(prevYear, 12, 10, 16, 12),
          expiresAt: localIso(prevYear, 12, 17, 16, 12),
          status: 'expired' as const,
          usedByUsername: null,
        },
      ],
    }
    await mockAdminPage(page)
    await mockPeople(page, data)
    await page.goto('/admin/users')
    await expect(page.getByText('还没人用')).toBeVisible()
    await expect(
      page.getByText('12月26日 20:41 生成，12月31日前有效'),
    ).toBeVisible()

    const toggle = page.getByRole('button', { name: /用过和过期的/ })
    await expect(toggle).toHaveAttribute('aria-expanded', 'false')
    await expect(page.getByText('dandan 用了')).toHaveCount(0)
    await expect(page.getByText('过期了，没人用')).toHaveCount(0)
    await expect(toggle).toContainText('2 个')
    await toggle.click()
    await expect(toggle).toHaveAttribute('aria-expanded', 'true')
    await expect(page.getByText('dandan 用了')).toBeVisible()
    await expect(
      page.getByText('12月20日 11:05 生成'),
    ).toBeVisible()
    await expect(page.getByText('过期了，没人用')).toBeVisible()
    await expect(
      page.getByText(`${prevYear}年12月10日 16:12 生成`),
    ).toBeVisible()
    await toggle.click()
    await expect(page.getByText('dandan 用了')).toHaveCount(0)

    // 用户一块：自己第一，朋友按注册时间排，小字只写注册日期。
    const userRows = page.locator('.hd-card--list').last().locator('.hd-row')
    await expect(userRows.nth(0)).toContainText('admin')
    await expect(userRows.nth(0)).toContainText('你自己')
    await expect(userRows.nth(0)).toContainText('管理员')
    await expect(userRows.nth(1)).toContainText('dandan')
    await expect(userRows.nth(1)).toContainText('12月19日 注册')
    await expect(
      page.getByRole('button', { name: '给 dandan 重置密码' }),
    ).toBeVisible()
    await expect(page.getByText('还没有朋友注册')).toHaveCount(0)
  })

  test('5. 加载中用三行骨架屏；还没有朋友注册', async ({ page }) => {
    const year = shanghaiYear()
    await mockAdminPage(page)
    let release = (): void => undefined
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    let arrived = (): void => undefined
    const requestArrived = new Promise<void>((resolve) => {
      arrived = resolve
    })
    await page.route('**/api/admin/people', async (route) => {
      arrived()
      await gate
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          users: baseUsers(year).slice(0, 1),
          invites: [],
        }),
      })
    })
    await page.goto('/admin/users')
    await requestArrived
    await expect(page.getByRole('status')).toContainText('正在加载')
    await expect(page.locator('.hd-skeleton')).toHaveCount(3)
    release()
    await expect(page.getByText('还没有朋友注册')).toBeVisible()
    await expect(
      page.getByText('发给朋友就能注册，用一次，7 天内有效'),
    ).toBeVisible()
  })

  test('6. 没加载出来写「没加载出来」+「重试」，重试成功显示', async ({
    page,
  }) => {
    const year = shanghaiYear()
    await mockAdminPage(page)
    let fail = true
    await page.route('**/api/admin/people', async (route) => {
      if (fail) {
        await route.fulfill({
          status: 500,
          contentType: 'application/json',
          body: '{"error":{"code":"INTERNAL","message":"服务器开小差了"}}',
        })
        return
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          users: baseUsers(year),
          invites: [],
        }),
      })
    })
    await page.goto('/admin/users')
    await expect(page.getByText('没加载出来')).toBeVisible()
    fail = false
    await page.getByRole('button', { name: '重试' }).click()
    await expect(page.getByText('dandan')).toBeVisible()
    await expect(page.getByText('没加载出来')).toHaveCount(0)
  })

  test('7. 作废先问：取消不删；确认后从列表消失并出现小字', async ({
    page,
  }) => {
    const year = shanghaiYear()
    const data = {
      users: baseUsers(year),
      invites: [
        {
          id: 'inv-open',
          createdAt: localIso(year, 12, 26, 20, 41),
          expiresAt: localIso(year, 12, 31, 15, 20),
          status: 'open' as const,
          usedByUsername: null,
        },
      ],
    }
    await mockAdminPage(page)
    await mockPeople(page, data)
    let deleteCalls = 0
    await page.route('**/api/admin/invites/inv-open', async (route) => {
      if (route.request().method() === 'DELETE') {
        deleteCalls += 1
        data.invites.length = 0
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: '{"ok":true}',
        })
        return
      }
      await route.fulfill({ status: 405, body: '' })
    })
    await page.goto('/admin/users')
    const revoke = page.getByRole('button', {
      name: '作废 12月26日 20:41 生成的邀请码',
    })
    await revoke.click()
    let dialog = page.getByRole('dialog', { name: '作废这个邀请码？' })
    await expect(dialog).toBeVisible()
    await expect(dialog).toContainText(
      '12月26日 20:41 生成的。作废以后，拿着它的人就不能注册了。',
    )
    await dialog.getByRole('button', { name: '取消' }).click()
    await expect(dialog).toHaveCount(0)
    expect(deleteCalls).toBe(0)
    await expect(page.getByText('还没人用')).toBeVisible()

    await revoke.click()
    dialog = page.getByRole('dialog', { name: '作废这个邀请码？' })
    await dialog.getByRole('button', { name: '作废' }).click()
    await expect(dialog).toHaveCount(0)
    expect(deleteCalls).toBe(1)
    await expect(page.getByText('还没人用')).toHaveCount(0)
    await expect(
      page.getByText('发给朋友就能注册，用一次，7 天内有效'),
    ).toBeVisible()
  })

  test('8. 作废时码刚被用掉：告诉他「这个码刚被用掉了」，列表重新取', async ({
    page,
  }) => {
    const year = shanghaiYear()
    const data: { users: AdminUser[]; invites: AdminInvite[] } = {
      users: baseUsers(year),
      invites: [
        {
          id: 'inv-open',
          createdAt: localIso(year, 12, 26, 20, 41),
          expiresAt: localIso(year, 12, 31, 15, 20),
          status: 'open',
          usedByUsername: null,
        },
      ],
    }
    await mockAdminPage(page)
    let peopleCalls = 0
    await page.route('**/api/admin/people', async (route) => {
      peopleCalls += 1
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(data),
      })
    })
    await page.route('**/api/admin/invites/inv-open', (route) =>
      route.fulfill({
        status: 409,
        contentType: 'application/json',
        body: '{"error":{"code":"INVITE_USED","message":"这个邀请码已经用过了，不能作废"}}',
      }),
    )
    await page.goto('/admin/users')
    await expect(page.getByText('还没人用')).toBeVisible()
    await page
      .getByRole('button', { name: '作废 12月26日 20:41 生成的邀请码' })
      .click()
    const dialog = page.getByRole('dialog', { name: '作废这个邀请码？' })
    data.invites = [
      {
        id: 'inv-open',
        createdAt: localIso(year, 12, 26, 20, 41),
        expiresAt: localIso(year, 12, 31, 15, 20),
        status: 'used',
        usedByUsername: 'dandan',
      },
    ]
    await dialog.getByRole('button', { name: '作废' }).click()
    await expect(page.getByText('这个码刚被用掉了')).toBeVisible()
    await expect(dialog).toHaveCount(0)
    await expect
      .poll(() => peopleCalls)
      .toBeGreaterThanOrEqual(2)
    await expect(page.getByText('还没人用')).toHaveCount(0)
    const toggle = page.getByRole('button', { name: /用过和过期的/ })
    await toggle.click()
    await expect(page.getByText('dandan 用了')).toBeVisible()
  })

  test('9. 断网：不显示作废、重置密码，「生成邀请码」禁用；恢复后可以', async ({
    page,
  }) => {
    const year = shanghaiYear()
    await mockAdminPage(page)
    await mockPeople(page, {
      users: baseUsers(year),
      invites: [
        {
          id: 'inv-open',
          createdAt: localIso(year, 12, 26, 20, 41),
          expiresAt: localIso(year, 12, 31, 15, 20),
          status: 'open',
          usedByUsername: null,
        },
      ],
    })
    await page.goto('/admin/users')
    await expect(page.getByText('还没人用')).toBeVisible()
    await page.context().setOffline(true)
    await expect(
      page.getByText('网络已断开，暂时不能修改'),
    ).toBeVisible()
    await expect(
      page.getByRole('button', { name: '生成邀请码' }),
    ).toBeDisabled()
    await expect(
      page.getByRole('button', { name: /作废 .* 生成的邀请码/ }),
    ).toHaveCount(0)
    await expect(
      page.getByRole('button', { name: '给 dandan 重置密码' }),
    ).toHaveCount(0)
    await page.context().setOffline(false)
    await expect(
      page.getByRole('button', { name: '生成邀请码' }),
    ).toBeEnabled()
    await expect(
      page.getByRole('button', { name: /作废 .* 生成的邀请码/ }),
    ).toBeVisible()
    await expect(
      page.getByRole('button', { name: '给 dandan 重置密码' }),
    ).toBeVisible()
  })

  test('10. 帮朋友重置密码：两步弹窗、复制整段话、恢复码只在弹窗里，关掉就没了', async ({
    page,
  }, testInfo) => {
    const code = 'H4NB-8QXD'
    await stubClipboard(page)
    await mockAdminPage(page)
    await mockPeople(page, {
      users: baseUsers(shanghaiYear()),
      invites: [],
    })
    await page.route('**/api/admin/users/u-dandan/reset-password', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ username: 'dandan', recoveryCode: code }),
      }),
    )
    await page.goto('/admin/users')
    await page
      .getByRole('button', { name: '给 dandan 重置密码' })
      .click()
    let dialog = page.getByRole('dialog', { name: '给 dandan 重置密码？' })
    await expect(dialog).toBeVisible()
    await expect(dialog).toContainText(
      '你会拿到一个恢复码。发给朋友，对方用它自己设新密码。',
    )
    await expect(dialog).toContainText(
      '旧密码和以前的恢复码马上作废，对方的手机、电脑都会退出登录',
    )
    await dialog.getByRole('button', { name: '重置' }).click()
    dialog = page.getByRole('dialog', { name: '重置好了' })
    await expect(dialog).toBeVisible()
    await expect(dialog.locator('.hd-onecode')).toHaveText(code)
    await expect(
      dialog.getByText('dandan 的恢复码，只能用一次'),
    ).toBeVisible()
    await expect(
      dialog.getByText('关掉就看不到了。没发出去的话，再重置一次'),
    ).toBeVisible()
    await expect(page.getByText(code)).toHaveCount(1)
    expect(
      await page.evaluate(
        () =>
          JSON.stringify({
            local: { ...localStorage },
            session: { ...sessionStorage },
          }),
      ),
    ).not.toContain(code)

    await dialog.getByRole('button', { name: '复制给朋友' }).click()
    await expect(
      dialog.getByRole('button', { name: '复制好了，去微信发吧' }),
    ).toBeVisible()
    expect(await copiedText(page)).toBe(
      '小日子的密码重置好了。\n' +
        `打开 ${originOf(testInfo)}/recover\n` +
        '用户名：dandan\n' +
        `恢复码：${code}\n` +
        '填好就能设新密码，恢复码只能用一次。',
    )

    await dialog.getByRole('button', { name: '关掉' }).click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(page.getByText(code)).toHaveCount(0)
  })

  test('11. 重置密码没收到结果：写清「没收到结果，再重置一次」，再重置安全且只发一次', async ({
    page,
  }) => {
    await mockAdminPage(page)
    await mockPeople(page, {
      users: baseUsers(shanghaiYear()),
      invites: [],
    })
    let calls = 0
    await page.route(
      '**/api/admin/users/u-dandan/reset-password',
      async (route) => {
        calls += 1
        if (calls === 1) {
          await route.abort('failed')
          return
        }
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            username: 'dandan',
            recoveryCode: 'W3HT-9RBC',
          }),
        })
      },
    )
    await page.goto('/admin/users')
    await page
      .getByRole('button', { name: '给 dandan 重置密码' })
      .click()
    const dialog = page.getByRole('dialog', { name: '给 dandan 重置密码？' })
    await dialog.getByRole('button', { name: '重置' }).click()
    await expect(
      dialog.getByText('没收到结果，再重置一次'),
    ).toBeVisible()
    await expect(
      dialog.getByText('再来一次只会让前一个码作废，是安全的'),
    ).toBeVisible()
    await expect(
      dialog.getByRole('button', { name: '重置' }),
    ).toBeEnabled()
    await dialog.getByRole('button', { name: '重置' }).click()
    await expect(
      page.getByRole('dialog', { name: '重置好了' }),
    ).toBeVisible()
    await expect(page.locator('.hd-onecode')).toHaveText('W3HT-9RBC')
    expect(calls).toBe(2)
  })

  test('12. 重置和作废按钮连点只发一次请求', async ({ page }) => {
    const year = shanghaiYear()
    await mockAdminPage(page)
    await mockPeople(page, {
      users: baseUsers(year),
      invites: [
        {
          id: 'inv-open',
          createdAt: localIso(year, 12, 26, 20, 41),
          expiresAt: localIso(year, 12, 31, 15, 20),
          status: 'open',
          usedByUsername: null,
        },
      ],
    })
    let resetCalls = 0
    let releaseReset = (): void => undefined
    const resetGate = new Promise<void>((resolve) => {
      releaseReset = resolve
    })
    let resetArrived = (): void => undefined
    const resetArrival = new Promise<void>((resolve) => {
      resetArrived = resolve
    })
    await page.route(
      '**/api/admin/users/u-dandan/reset-password',
      async (route) => {
        resetCalls += 1
        resetArrived()
        await resetGate
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            username: 'dandan',
            recoveryCode: 'H4NB-8QXD',
          }),
        })
      },
    )
    let deleteCalls = 0
    let releaseDelete = (): void => undefined
    const deleteGate = new Promise<void>((resolve) => {
      releaseDelete = resolve
    })
    let deleteArrived = (): void => undefined
    const deleteArrival = new Promise<void>((resolve) => {
      deleteArrived = resolve
    })
    await page.route('**/api/admin/invites/inv-open', async (route) => {
      if (route.request().method() !== 'DELETE') {
        await route.fulfill({ status: 405, body: '' })
        return
      }
      deleteCalls += 1
      deleteArrived()
      await deleteGate
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: '{"ok":true}',
      })
    })
    await page.goto('/admin/users')
    await page
      .getByRole('button', { name: '给 dandan 重置密码' })
      .click()
    const resetDialog = page.getByRole('dialog', {
      name: '给 dandan 重置密码？',
    })
    const resetButton = resetDialog.getByRole('button', { name: '重置' })
    await resetButton.evaluate((element) => {
      const node = element as HTMLElement
      node.click()
      node.click()
    })
    await resetArrival
    expect(resetCalls).toBe(1)
    releaseReset()
    await expect(
      page.getByRole('dialog', { name: '重置好了' }),
    ).toBeVisible()
    await page.getByRole('dialog').getByRole('button', { name: '关掉' }).click()

    await page
      .getByRole('button', { name: '作废 12月26日 20:41 生成的邀请码' })
      .click()
    const killDialog = page.getByRole('dialog', { name: '作废这个邀请码？' })
    const killButton = killDialog.getByRole('button', { name: '作废' })
    await killButton.evaluate((element) => {
      const node = element as HTMLElement
      node.click()
      node.click()
    })
    await deleteArrival
    expect(deleteCalls).toBe(1)
    releaseDelete()
    await expect(killDialog).toHaveCount(0)
    expect(deleteCalls).toBe(1)
  })
})

test.describe('重置密码和今天页提示条', () => {
  test('13. 重置 → 朋友被退出 → 用恢复码设新密码 → 登录看到提示条 → 关掉刷新不再出现', async ({
    browser,
  }, testInfo: TestInfo) => {
    const baseURL = testInfo.project.use.baseURL
    if (typeof baseURL !== 'string') throw new Error('缺少 baseURL')
    const resetCode = 'H4NB-8QXD'
    const state = {
      password: 'old-password-123',
      sessionValid: true,
      recovery: { code: resetCode, used: false },
      alerts: [] as Array<{
        id: string
        kind: string
        message: string
        createdAt: string
      }>,
      dismissed: new Set<string>(),
      dismissCalls: 0,
    }

    const adminContext = await browser.newContext({
      baseURL,
      timezoneId: 'Asia/Shanghai',
      viewport: { width: 390, height: 844 },
    })
    const adminPage = await adminContext.newPage()
    await mockAdminPage(adminPage)
    await mockPeople(adminPage, {
      users: baseUsers(shanghaiYear()),
      invites: [],
    })
    await adminPage.route(
      '**/api/admin/users/u-dandan/reset-password',
      async (route) => {
        state.password = 'unusable-random-password'
        state.sessionValid = false
        state.recovery = { code: resetCode, used: false }
        state.alerts = [
          {
            id: 'alert-1',
            kind: 'password_reset',
            message: '你的密码已被管理员重置',
            createdAt: new Date().toISOString(),
          },
        ]
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            username: 'dandan',
            recoveryCode: resetCode,
          }),
        })
      },
    )

    const friendContext = await browser.newContext({
      baseURL,
      timezoneId: 'Asia/Shanghai',
      viewport: { width: 390, height: 844 },
    })
    const friendPage = await friendContext.newPage()
    await mockPrefsApi(friendPage, createFakePrefs())
    await friendPage.route('**/api/setup/status', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: '{"needed":false}',
      }),
    )
    await friendPage.route('**/api/auth/me', (route) => {
      if (!state.sessionValid) {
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
          user: { username: 'dandan', nickname: '', role: 'user' },
          prefs: { theme: null, effects: null },
        }),
      })
    })
    await friendPage.route('**/api/auth/login', async (route) => {
      const body = route.request().postDataJSON() as {
        username: string
        password: string
      }
      if (body.username !== 'dandan' || body.password !== state.password) {
        await route.fulfill({
          status: 401,
          contentType: 'application/json',
          body: '{"error":{"code":"INVALID_CREDENTIALS","message":"用户名或密码不对，再试一次"}}',
        })
        return
      }
      state.sessionValid = true
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          user: { username: 'dandan', nickname: '', role: 'user' },
          prefs: { theme: null, effects: null },
        }),
      })
    })
    await friendPage.route('**/api/auth/recover', async (route) => {
      const body = route.request().postDataJSON() as {
        username: string
        recoveryCode: string
        newPassword: string
      }
      const normalized = body.recoveryCode
        .replace(/[\s\-\u2010-\u2015\uFF0D]/g, '')
        .toUpperCase()
      const expected = resetCode.replace(/[\s-]/g, '').toUpperCase()
      if (
        body.username !== 'dandan' ||
        normalized !== expected ||
        state.recovery.used
      ) {
        await route.fulfill({
          status: 401,
          contentType: 'application/json',
          body: '{"error":{"code":"INVALID_RECOVERY","message":"用户名或恢复码不对，再试一次"}}',
        })
        return
      }
      state.recovery.used = true
      state.password = body.newPassword
      state.sessionValid = false
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ remaining: 0 }),
      })
    })
    await friendPage.route('**/api/alerts', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          alerts: state.alerts.filter(
            (alert) => !state.dismissed.has(alert.id),
          ),
        }),
      }),
    )
    await friendPage.route('**/api/alerts/*/dismiss', async (route) => {
      state.dismissCalls += 1
      const id = new URL(route.request().url()).pathname.split('/')[3] ?? ''
      state.dismissed.add(id)
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: '{"ok":true}',
      })
    })

    // 朋友一开始用旧密码登录着。
    await friendPage.goto('/')
    await expect(
      friendPage.getByRole('heading', { name: '今天', level: 1 }),
    ).toBeVisible()

    // 管理员重置密码，恢复码只在弹窗里；关掉就没了。
    await adminPage.goto('/admin/users')
    await adminPage
      .getByRole('button', { name: '给 dandan 重置密码' })
      .click()
    const adminDialog = adminPage.getByRole('dialog', {
      name: '给 dandan 重置密码？',
    })
    await adminDialog.getByRole('button', { name: '重置' }).click()
    await expect(
      adminPage.getByRole('dialog', { name: '重置好了' }),
    ).toBeVisible()
    await expect(adminPage.locator('.hd-onecode')).toHaveText(resetCode)
    await adminPage
      .getByRole('dialog')
      .getByRole('button', { name: '关掉' })
      .click()
    await expect(adminPage.getByText(resetCode)).toHaveCount(0)

    // 朋友那边被退出：刷新后回到登录页。
    await friendPage.reload()
    await expect(friendPage).toHaveURL(/\/login$/)
    await expect(
      friendPage.getByRole('button', { name: '登录', exact: true }),
    ).toBeVisible()

    // 用恢复码设新密码，剩 0 个时登录页用 8.7 的那句话。
    await friendPage.getByLabel('用户名').fill('dandan')
    await friendPage.getByRole('button', { name: '忘记密码' }).click()
    await expect(friendPage).toHaveURL(/\/recover$/)
    await expect(friendPage.getByLabel('用户名')).toHaveValue('dandan')
    await friendPage.getByLabel('恢复码').fill(resetCode)
    await friendPage.getByLabel('新密码', { exact: true }).fill(
      'new-password-456',
    )
    await friendPage.getByLabel('再输一遍新密码').fill('new-password-456')
    await friendPage.getByRole('button', { name: '重设密码' }).click()
    await expect(friendPage).toHaveURL(/\/login$/)
    await expect(
      friendPage.getByText(
        '密码改好了，请用新密码登录。恢复码用完了，登录后记得重新生成',
      ),
    ).toBeVisible()

    await friendPage.getByLabel('用户名').fill('dandan')
    await friendPage.getByLabel('密码', { exact: true }).fill(
      'new-password-456',
    )
    await friendPage.getByRole('button', { name: '登录' }).click()
    await expect(
      friendPage.getByRole('heading', { name: '今天', level: 1 }),
    ).toBeVisible()
    await expect(
      friendPage.getByText('你的密码已被管理员重置'),
    ).toBeVisible()
    await friendPage.getByRole('button', { name: '知道了' }).click()
    await expect(
      friendPage.getByText('你的密码已被管理员重置'),
    ).toHaveCount(0)
    expect(state.dismissCalls).toBe(1)

    await friendPage.reload()
    await expect(
      friendPage.getByRole('heading', { name: '今天', level: 1 }),
    ).toBeVisible()
    await expect(
      friendPage.getByText('你的密码已被管理员重置'),
    ).toHaveCount(0)

    await adminContext.close()
    await friendContext.close()
  })

  test('14. 今天页警告条取得慢不拖慢今天页；关掉失败下次还在', async ({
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
    let release = (): void => undefined
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    let arrived = (): void => undefined
    const requestArrived = new Promise<void>((resolve) => {
      arrived = resolve
    })
    await page.route('**/api/alerts', async (route) => {
      if (route.request().method() === 'POST') {
        await route.continue()
        return
      }
      arrived()
      await gate
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          alerts: [
            {
              id: 'alert-1',
              kind: 'password_reset',
              message: '你的密码已被管理员重置',
              createdAt: new Date().toISOString(),
            },
          ],
        }),
      })
    })
    let dismissCalls = 0
    await page.route('**/api/alerts/*/dismiss', async (route) => {
      dismissCalls += 1
      await route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: '{"error":{"code":"INTERNAL","message":"服务器开小差了"}}',
      })
    })

    const started = Date.now()
    await page.goto('/')
    await expect(
      page.getByRole('heading', { name: '今天', level: 1 }),
    ).toBeVisible()
    await expect(page.getByText('今天很轻松')).toBeVisible()
    expect(Date.now() - started).toBeLessThan(5000)
    await requestArrived
    await expect(
      page.getByText('你的密码已被管理员重置'),
    ).toHaveCount(0)
    release()
    await expect(
      page.getByText('你的密码已被管理员重置'),
    ).toBeVisible()

    await page.getByRole('button', { name: '知道了' }).click()
    await expect(
      page.getByText('你的密码已被管理员重置'),
    ).toHaveCount(0)
    await expect.poll(() => dismissCalls).toBe(1)

    // 关掉失败，下次打开还在。
    await page.reload()
    await expect(
      page.getByText('你的密码已被管理员重置'),
    ).toBeVisible()
  })

  test('15. 今天页取不到警告条就当没有，不打扰', async ({ page }) => {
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
    await page.route('**/api/alerts', (route) =>
      route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: '{"error":{"code":"INTERNAL","message":"服务器开小差了"}}',
      }),
    )
    await page.goto('/')
    await expect(
      page.getByRole('heading', { name: '今天', level: 1 }),
    ).toBeVisible()
    await expect(page.getByText('今天很轻松')).toBeVisible()
    await expect(page.locator('.hd-alert')).toHaveCount(0)
  })

  test('16. 普通用户打开 /admin/users 看到没有权限，也不发管理接口的请求', async ({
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
    const adminRequests: string[] = []
    const adminScripts: string[] = []
    page.on('request', (request) => {
      const url = request.url()
      const pathname = new URL(url).pathname
      if (pathname.startsWith('/api/admin/')) adminRequests.push(url)
      if (url.includes('/modules/admin/') || url.includes('AdminUsersPage')) {
        adminScripts.push(url)
      }
    })
    await page.goto('/admin/users')
    await expect(
      page.getByRole('heading', { name: '没有权限' }),
    ).toBeVisible()
    await expect(
      page.getByRole('heading', { name: '邀请码和用户' }),
    ).toHaveCount(0)
    expect(adminRequests).toEqual([])
    expect(adminScripts).toEqual([])
  })

  test('17. 管理页代码按需下载，不在首屏加载', async ({ page }) => {
    await mockAdminPage(page)
    const adminScripts: string[] = []
    page.on('request', (request) => {
      const url = request.url()
      if (url.includes('/modules/admin/') || url.includes('AdminUsersPage')) {
        adminScripts.push(url)
      }
    })
    await page.goto('/')
    await expect(
      page.getByRole('heading', { name: '今天', level: 1 }),
    ).toBeVisible()
    expect(adminScripts).toEqual([])
    await page.goto('/admin/users')
    await expect(
      page.getByRole('heading', { name: '邀请码和用户' }),
    ).toBeVisible()
    await expect.poll(() => adminScripts.length).toBeGreaterThan(0)
  })
})
