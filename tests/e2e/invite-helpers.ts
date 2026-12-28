/// <reference lib="dom" />
import { expect } from '@playwright/test'
import type { Page, TestInfo } from '@playwright/test'
import { createFakePrefs, mockPrefsApi } from './helpers.ts'
import type { FakePrefs } from './helpers.ts'

export const ADMIN_USER = {
  username: 'admin',
  nickname: '管理员',
  role: 'admin' as const,
}

export const GUEST_USER = {
  username: 'xiaoyu',
  nickname: '',
  role: 'user' as const,
}

export function baseURLOf(testInfo: TestInfo): string {
  const value = testInfo.project.use.baseURL
  if (typeof value !== 'string') throw new Error('测试项目缺少 baseURL')
  return value
}

export function originOf(testInfo: TestInfo): string {
  return new URL(baseURLOf(testInfo)).origin
}

/** 按浏览器里的手机当地时间（测试固定 Asia/Shanghai）拼一个本地钟点。 */
export function localIso(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
): string {
  const pad = (value: number): string => String(value).padStart(2, '0')
  return new Date(
    `${year}-${pad(month)}-${pad(day)}T${pad(hour)}:${pad(minute)}:00+08:00`,
  ).toISOString()
}

export function shanghaiYear(now = new Date()): number {
  return Number(
    new Intl.DateTimeFormat('en-US', {
      timeZone: 'Asia/Shanghai',
      year: 'numeric',
    }).format(now),
  )
}

export function shanghaiToday(now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now)
}

/** 把 navigator.clipboard.writeText 换成本地记录；fail=true 时总是失败。 */
export async function stubClipboard(
  page: Page,
  fail = false,
): Promise<void> {
  await page.addInitScript((shouldFail: boolean) => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: async (text: string) => {
          if (shouldFail) throw new Error('denied')
          ;(
            window as unknown as { __copiedText?: string }
          ).__copiedText = text
        },
      },
    })
  }, fail)
}

export async function copiedText(page: Page): Promise<string> {
  return page.evaluate(
    () =>
      (window as unknown as { __copiedText?: string }).__copiedText ?? '',
  )
}

/** 未登录、已完成第一次设置的页面：假接口 + 空的偏好/日程。 */
export async function mockGuestPage(
  page: Page,
  fakePrefs: FakePrefs = createFakePrefs(),
): Promise<FakePrefs> {
  await mockPrefsApi(page, fakePrefs)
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
  return fakePrefs
}

export async function mockAdminPage(
  page: Page,
  fakePrefs: FakePrefs = createFakePrefs(),
): Promise<FakePrefs> {
  await mockPrefsApi(page, fakePrefs)
  await page.route('**/api/auth/me', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        user: ADMIN_USER,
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
  return fakePrefs
}

export async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const metrics = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
    bodyScrollWidth: document.body.scrollWidth,
  }))
  expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.clientWidth)
  expect(metrics.bodyScrollWidth).toBeLessThanOrEqual(metrics.clientWidth)
}

export async function expectButtonInViewport(
  page: Page,
  button: ReturnType<Page['getByRole']>,
): Promise<void> {
  await button.scrollIntoViewIfNeeded()
  const box = await button.boundingBox()
  const viewport = page.viewportSize()
  expect(box).not.toBeNull()
  expect(viewport).not.toBeNull()
  expect(box!.x).toBeGreaterThanOrEqual(-1)
  expect(box!.x + box!.width).toBeLessThanOrEqual(viewport!.width + 1)
  expect(box!.y).toBeGreaterThanOrEqual(-1)
  expect(box!.y + box!.height).toBeLessThanOrEqual(viewport!.height + 1)
}
