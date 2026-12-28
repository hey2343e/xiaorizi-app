/// <reference lib="dom" />
import { expect, test } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'
import {
  createFakePrefs,
  mockCalendarApi,
  mockPrefsApi,
} from './helpers.ts'
import type { FakeCalendarEvent } from './helpers.ts'
import {
  dialog,
  fillEventTitle,
  setDateField,
  topAddButton,
  waitSheetIn,
} from './calendar-edit-helpers.ts'

const TODAY = '2026-12-24'
const LAST_DAY = '2027-01-30'
const EVENT_COUNT = 142

function dateAfter(start: string, days: number): string {
  return new Date(
    Date.parse(`${start}T00:00:00Z`) + days * 86_400_000,
  ).toISOString().slice(0, 10)
}

/** 142 条安排分在 38 天里：天天都有，第一屏只画得下一小部分 */
function manyEvents(): FakeCalendarEvent[] {
  const events: FakeCalendarEvent[] = []
  for (let day = 0; day < 38; day += 1) {
    const date = dateAfter(TODAY, day)
    const count = day < 28 ? 4 : 3
    for (let index = 0; index < count; index += 1) {
      events.push({
        id: `many-${day}-${index}`,
        kind: 'event',
        title: `第${day}天安排${index + 1}`,
        date,
        startTime: `${String(8 + index).padStart(2, '0')}:00`,
        endTime: `${String(9 + index).padStart(2, '0')}:00`,
      })
    }
  }
  return events
}

async function mockAccount(
  page: Page,
  events: readonly FakeCalendarEvent[],
): Promise<void> {
  const fake = createFakePrefs()
  await mockPrefsApi(page, fake)
  await mockCalendarApi(page, { events })
  await page.route('**/api/auth/me', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        user: { username: 'xiaoman', nickname: '小满', role: 'user' },
        prefs: fake.authPrefs(),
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
}

function viewGroup(page: Page): Locator {
  return page.getByRole('radiogroup', { name: '看哪种' })
}

function viewRadio(page: Page, name: string): Locator {
  return viewGroup(page)
    .getByRole('radio', { name, exact: true })
}

function heading(page: Page, name: string): Locator {
  return page.getByRole('heading', { name, level: 1 })
}

function scrollBox(page: Page): Locator {
  return page.locator('.hd-agenda__scroll')
}

function allRows(page: Page): Locator {
  return page.locator('.hd-agenda__scroll .hd-row')
}

function monthPages(page: Page): Locator {
  return page.locator('.hd-cal .hd-page[data-at]')
}

async function switchView(page: Page, name: string): Promise<void> {
  await viewRadio(page, name).click()
}

async function waitListComplete(page: Page): Promise<void> {
  await expect(scrollBox(page)).not.toHaveAttribute('data-chunking', '', {
    timeout: 10000,
  })
  await expect(allRows(page)).toHaveCount(EVENT_COUNT, { timeout: 10000 })
  await expect(
    page.locator('.hd-agenda__day[data-day]'),
  ).toHaveCount(38, { timeout: 10000 })
  await expect(
    page.locator(`.hd-agenda__day[data-day="${LAST_DAY}"]`),
  ).toContainText('第37天安排1')
}

async function openCalendar(page: Page): Promise<void> {
  await page.clock.install({
    time: new Date('2026-12-24T09:00:00+08:00'),
  })
  await mockAccount(page, manyEvents())
  await page.goto('/calendar')
  await expect(heading(page, '12月')).toBeVisible({ timeout: 15000 })
  await expect(
    page
      .locator('.hd-page[data-at="now"] .hd-cell[data-date="2026-12-24"]')
      .locator('.hd-bar')
      .first(),
  ).toContainText('第0天安排1')
  // 让取数成功的记录写进 loadedMonths
  await page.evaluate(
    () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())),
  )
}

/** 打开日历，但让第一次（今天所在月）的取数一直停着，模拟「今天所在的月还没取到」。 */
async function openCalendarWaitingFirstLoad(
  page: Page,
  events: readonly FakeCalendarEvent[],
): Promise<() => void> {
  await page.clock.install({
    time: new Date('2026-12-24T09:00:00+08:00'),
  })
  await mockAccount(page, events)
  let releaseInitial = (): void => undefined
  const initialGate = new Promise<void>((resolve) => {
    releaseInitial = resolve
  })
  let started = false
  await page.route('**/api/events**', async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    if (
      request.method() === 'GET' &&
      url.pathname === '/api/events' &&
      !started
    ) {
      started = true
      await initialGate
    }
    await route.fallback()
  })
  await page.goto('/calendar')
  await expect(viewGroup(page)).toBeVisible({ timeout: 15000 })
  await expect(heading(page, '12月')).toBeVisible({ timeout: 15000 })
  await expect.poll(() => started, { timeout: 5000 }).toBe(true)
  return () => releaseInitial()
}

function spyEventRequests(page: Page): string[] {
  const requests: string[] = []
  page.on('request', (request) => {
    const url = new URL(request.url())
    if (url.pathname === '/api/events' && request.method() === 'GET') {
      requests.push(
        `${url.searchParams.get('from')}..${url.searchParams.get('to')}`,
      )
    }
  })
  return requests
}

/** 先把列表的月份数据取齐，再停到指定视图（后续切换都属于「数据仓库里已有」） */
async function warmTo(page: Page, target: 'month' | 'list'): Promise<void> {
  await openCalendar(page)
  await switchView(page, '列表')
  await waitListComplete(page)
  // 第一次切列表会马上取 2 月，等这次响应合并并记录取过
  await expect
    .poll(() =>
      page.evaluate(() => {
        const list = document.querySelector('.hd-agenda__day[data-day]')
        return Boolean(list)
      }),
    )
    .toBe(true)
  await page.waitForTimeout(120)
  if (target === 'list') return
  await switchView(page, '月')
  await expect(heading(page, '12月')).toBeVisible()
  await page.waitForTimeout(700)
  await expect(monthPages(page)).toHaveCount(3)
  await page.waitForTimeout(80)
}

interface MotionProbe {
  label: string
  firstFrameRows: number
  firstFramePages: number
  dropSeen: boolean
  dropStart: { rows: number; pages: number; t: number } | null
  dropEnd: { rows: number; pages: number; t: number } | null
  dropSamples: Array<{ rows: number; pages: number; t: number }>
}

interface MotionWindow extends Window {
  __motionProbe?: MotionProbe
  __motionObserver?: MutationObserver
  __motionClick?: (event: Event) => void
  __eventFetchTimes?: number[]
  __fetchPatched?: boolean
}

async function armMotionProbe(page: Page, label: string): Promise<void> {
  await page.evaluate((nextLabel) => {
    const w = window as unknown as MotionWindow
    if (!w.__fetchPatched) {
      w.__fetchPatched = true
      const original = window.fetch.bind(window)
      window.fetch = (...args: Parameters<typeof fetch>) => {
        const input = args[0]
        const url =
          typeof input === 'string'
            ? input
            : input instanceof URL
              ? input.toString()
              : input.url
        if (url.includes('/api/events')) {
          w.__eventFetchTimes ??= []
          w.__eventFetchTimes.push(performance.now())
        }
        return original(...args)
      }
    }
    if (w.__motionObserver) w.__motionObserver.disconnect()
    if (w.__motionClick) {
      document.removeEventListener('click', w.__motionClick, true)
    }
    w.__eventFetchTimes = []
    const rowCount = (): number =>
      document.querySelectorAll('.hd-agenda__scroll .hd-row').length
    const pageCount = (): number =>
      document.querySelectorAll('.hd-cal .hd-page[data-at]').length
    const snap = () => ({
      rows: rowCount(),
      pages: pageCount(),
      t: performance.now(),
    })
    const probe: MotionProbe = {
      label: nextLabel,
      firstFrameRows: -1,
      firstFramePages: -1,
      dropSeen: false,
      dropStart: null,
      dropEnd: null,
      dropSamples: [],
    }
    w.__motionProbe = probe
    let sampling = false
    const sample = (): void => {
      if (!document.querySelector('.hd-ink-drop')) {
        sampling = false
        return
      }
      probe.dropSamples.push(snap())
      requestAnimationFrame(sample)
    }
    const observer = new MutationObserver(() => {
      const drop = document.querySelector('.hd-ink-drop')
      if (drop && !probe.dropSeen) {
        probe.dropSeen = true
        probe.dropStart = snap()
        if (!sampling) {
          sampling = true
          sample()
        }
      } else if (!drop && probe.dropSeen && probe.dropEnd === null) {
        probe.dropEnd = snap()
      }
    })
    observer.observe(document.body, { childList: true, subtree: true })
    w.__motionObserver = observer
    const onClick = (event: Event): void => {
      const target =
        event.target instanceof Element
          ? event.target.closest<HTMLElement>('[role="radio"]')
          : null
      if (!target || target.textContent?.trim() !== nextLabel) return
      requestAnimationFrame(() => {
        probe.firstFrameRows = rowCount()
        probe.firstFramePages = pageCount()
      })
    }
    document.addEventListener('click', onClick, true)
    w.__motionClick = onClick
  }, label)
}

async function readProbe(page: Page): Promise<MotionProbe & { fetchesDuringDrop: number }> {
  return page.evaluate(() => {
    const w = window as unknown as MotionWindow
    const probe = w.__motionProbe
    if (!probe) throw new Error('没有动画探针')
    w.__motionObserver?.disconnect()
    if (w.__motionClick) {
      document.removeEventListener('click', w.__motionClick, true)
    }
    const start = probe.dropStart?.t ?? Number.POSITIVE_INFINITY
    const end = probe.dropEnd?.t ?? Number.NEGATIVE_INFINITY
    const fetchesDuringDrop = (w.__eventFetchTimes ?? []).filter(
      (time) => time >= start && time <= end,
    ).length
    return { ...probe, fetchesDuringDrop }
  })
}

async function waitDropDone(page: Page): Promise<void> {
  await expect
    .poll(
      () =>
        page.evaluate(() => {
          const probe = (window as unknown as MotionWindow).__motionProbe
          return Boolean(probe?.dropSeen && probe.dropEnd !== null)
        }),
      { timeout: 4000 },
    )
    .toBe(true)
}

async function expectStableDuringDrop(page: Page): Promise<MotionProbe> {
  await waitDropDone(page)
  const probe = await readProbe(page)
  expect(probe.dropSeen).toBe(true)
  expect(probe.dropStart).not.toBeNull()
  expect(probe.dropEnd).not.toBeNull()
  if (probe.dropStart && probe.dropEnd) {
    expect(probe.dropEnd.rows).toBe(probe.dropStart.rows)
    expect(probe.dropEnd.pages).toBe(probe.dropStart.pages)
    for (const sample of probe.dropSamples) {
      expect(sample.rows).toBe(probe.dropStart.rows)
      expect(sample.pages).toBe(probe.dropStart.pages)
    }
  }
  expect(probe.fetchesDuringDrop).toBe(0)
  return probe
}

async function dragHorizontal(
  page: Page,
  target: Locator,
  direction: 'left' | 'right',
): Promise<void> {
  const box = await target.boundingBox()
  if (!box) throw new Error('找不到月历')
  const y = box.y + box.height / 2
  const startX =
    direction === 'left' ? box.x + box.width * 0.82 : box.x + box.width * 0.18
  const endX =
    direction === 'left' ? box.x + box.width * 0.18 : box.x + box.width * 0.82
  await page.mouse.move(startX, y)
  await page.mouse.down()
  for (let step = 1; step <= 8; step += 1) {
    await page.mouse.move(startX + ((endX - startX) * step) / 8, y)
    await page.waitForTimeout(6)
  }
  await page.mouse.up()
}

test.describe('日历切换墨块期间不卡', () => {
  test('月 → 列表：下一帧不超过 25 行，墨块期间不动、不请求，滑完全部挂齐', async ({
    page,
  }) => {
    await warmTo(page, 'month')
    await armMotionProbe(page, '列表')
    await switchView(page, '列表')
    const probe = await expectStableDuringDrop(page)
    expect(probe.firstFrameRows).toBeGreaterThan(0)
    expect(probe.firstFrameRows).toBeLessThanOrEqual(25)
    await waitListComplete(page)
    await expect(
      page.locator(`.hd-agenda__day[data-day="${TODAY}"]`),
    ).toContainText('第0天安排1')
  })

  test('列表 → 月：下一帧只画当前月，墨块期间不动、不请求，滑完补上前后两个月', async ({
    page,
  }) => {
    await warmTo(page, 'list')
    await armMotionProbe(page, '月')
    await switchView(page, '月')
    const probe = await expectStableDuringDrop(page)
    expect(probe.firstFramePages).toBe(1)
    await expect(monthPages(page)).toHaveCount(3, { timeout: 5000 })
    await expect(
      page
        .locator('.hd-page[data-at="now"] .hd-cell[data-date="2026-12-24"]')
        .locator('.hd-bar')
        .first(),
    ).toContainText('第0天安排1')
    await expect(
      page.locator('.hd-page[data-at="prev"] .hd-cell[data-date="2026-12-24"]'),
    ).toHaveCount(0)
    await expect(
      page
        .locator('.hd-page[data-at="next"] .hd-cell[data-date="2027-01-01"]'),
    ).toHaveCount(1)
  })

  test('周 → 列表：下一帧不超过 25 行，墨块期间不动、不请求，滑完全部挂齐', async ({
    page,
  }) => {
    await warmTo(page, 'month')
    await switchView(page, '周')
    await expect(heading(page, '12月')).toBeVisible()
    await expect(
      page.locator('.hd-cal.hd-time[data-kind="week"]'),
    ).toBeVisible()
    await armMotionProbe(page, '列表')
    await switchView(page, '列表')
    const probe = await expectStableDuringDrop(page)
    expect(probe.firstFrameRows).toBeGreaterThan(0)
    expect(probe.firstFrameRows).toBeLessThanOrEqual(25)
    await waitListComplete(page)
  })

  test('周 → 月：下一帧只画当前月，墨块期间不动、不请求，滑完补上前后两个月', async ({
    page,
  }) => {
    await warmTo(page, 'month')
    await switchView(page, '周')
    await expect(heading(page, '12月')).toBeVisible()
    await expect(
      page.locator('.hd-cal.hd-time[data-kind="week"]'),
    ).toBeVisible()
    await armMotionProbe(page, '月')
    await switchView(page, '月')
    const probe = await expectStableDuringDrop(page)
    expect(probe.firstFramePages).toBe(1)
    await expect(monthPages(page)).toHaveCount(3, { timeout: 5000 })
  })
})

test.describe('刚切过来马上操作', () => {
  test('马上下滑到底：不等墨块滑完就挂，不空着，后面的日子都在', async ({
    page,
  }) => {
    await warmTo(page, 'month')
    // 让墨块停在原处、时钟也不走：只靠下滑本身放行，不靠等时间
    await page.evaluate(() => {
      const original = Element.prototype.animate
      Element.prototype.animate = function (
        this: Element,
        ...args: Parameters<Element['animate']>
      ) {
        const animation = original.apply(this, args)
        if (this.closest('.hd-options')) animation.pause()
        return animation
      } as typeof Element.prototype.animate
    })
    await page.clock.pauseAt(
      (await page.evaluate(() => Date.now())) + 500,
    )
    await switchView(page, '列表')
    await expect(page.locator('.hd-ink-drop')).toHaveCount(1)
    const first = await allRows(page).count()
    expect(first).toBeGreaterThan(0)
    expect(first).toBeLessThan(EVENT_COUNT)
    await scrollBox(page).evaluate((element) => {
      element.scrollTop = element.scrollHeight
      element.dispatchEvent(new Event('scroll'))
    })
    // 不推时钟：滑到底就该把剩下的组一次挂上
    await expect(allRows(page)).toHaveCount(EVENT_COUNT, { timeout: 1000 })
    await expect(
      page.locator(`.hd-agenda__day[data-day="${LAST_DAY}"]`),
    ).toContainText('第37天安排1')
    await expect(page.locator('.hd-ink-drop')).toHaveCount(1)
  })

  test('马上点今天：立刻回今天、前后两个月都在', async ({ page }) => {
    await warmTo(page, 'list')
    await switchView(page, '月')
    await expect(monthPages(page)).toHaveCount(1)
    await page.getByRole('button', { name: '今天', exact: true }).click()
    await expect(monthPages(page)).toHaveCount(3)
    await expect(heading(page, '12月')).toBeVisible()
    await expect(
      page.locator('.hd-page[data-at="now"] .hd-cell[data-date="2026-12-24"]'),
    ).toBeVisible()
  })

  test('墨块还在时跳去别的月：翻页从头到尾都有内容，停在对的月和日', async ({
    page,
  }) => {
    await warmTo(page, 'list')
    await topAddButton(page).click()
    const sheet = dialog(page, '添加日程')
    await waitSheetIn(sheet)
    await fillEventTitle(sheet, '墨块里跳月')
    await setDateField(page, sheet, '日期', '2027-02-15')

    // 把时钟停住，并让选项墨块停在原处：切到月视图后的重活一直等不到 600 毫秒
    await page.evaluate(() => {
      const w = window as unknown as {
        __nativeAnimate?: typeof Element.prototype.animate
      }
      const original = Element.prototype.animate
      w.__nativeAnimate = original
      Element.prototype.animate = function (
        this: Element,
        ...args: Parameters<Element['animate']>
      ) {
        const animation = original.apply(this, args)
        if (this.closest('.hd-options')) animation.pause()
        return animation
      } as typeof Element.prototype.animate
    })
    await page.clock.pauseAt(
      (await page.evaluate(() => Date.now())) + 500,
    )
    await page.evaluate(() => {
      const radio = [
        ...document.querySelectorAll<HTMLElement>('[role="radio"]'),
      ].find((item) => item.textContent?.trim() === '月')
      if (!radio) throw new Error('找不到「月」切换按钮')
      radio.click()
    })
    await expect(page.locator('.hd-cal.hd-agenda')).toHaveCount(0)
    await expect(monthPages(page)).toHaveCount(1)
    await expect(page.locator('.hd-ink-drop')).toHaveCount(1)
    // 展开今天，保存后跳月时会先把这一天收起；借那一刻同步看页面有没有补齐
    await page.evaluate(() => {
      const cell = document.querySelector<HTMLElement>(
        '.hd-page[data-at="now"] .hd-cell[data-date="2026-12-24"]',
      )
      if (!cell) throw new Error('找不到今天这一格')
      cell.click()
    })
    await expect(page.locator('.hd-days[data-open]')).toHaveCount(1)

    await page.evaluate(() => {
      const state = window as unknown as {
        __goToProbe?: {
          start: {
            pages: number
            now: boolean
            target: boolean
            moving: boolean
          } | null
          frames: Array<{
            pages: number
            now: boolean
            target: boolean
            moving: boolean
          }>
          done: boolean
          syncPages: number | null
        }
      }
      const probe = {
        start: null,
        frames: [],
        done: false,
        syncPages: null,
      } as NonNullable<typeof state.__goToProbe>
      state.__goToProbe = probe
      const snap = () => ({
        pages: document.querySelectorAll('.hd-cal .hd-page[data-at]').length,
        now:
          document.querySelector(
            '.hd-page[data-at="now"] .hd-cell[data-date="2026-12-24"]',
          ) !== null,
        target:
          document.querySelector(
            '.hd-page[data-at="next"] .hd-cell[data-date="2027-02-15"]',
          ) !== null,
        moving:
          document
            .querySelector<HTMLElement>('.hd-cal .hd-pages')
            ?.hasAttribute('data-moving') ?? false,
      })
      const sample = (): void => {
        if (probe.done) return
        if (snap().moving) {
          probe.frames.push(snap())
          originalRaf(sample)
        }
      }
      const originalRaf = window.requestAnimationFrame.bind(window)
      const originalToggle = Element.prototype.toggleAttribute
      Element.prototype.toggleAttribute = function (
        this: Element,
        name: string,
        force?: boolean,
      ) {
        const result = originalToggle.call(this, name, force)
        if (
          probe.syncPages === null &&
          this.matches('.hd-days') &&
          name === 'data-shown'
        ) {
          probe.syncPages = document.querySelectorAll(
            '.hd-cal .hd-page[data-at]',
          ).length
        }
        return result
      }
      // 新翻页松手后用 element.animate 播放：第一次调用时（同一段同步代码里）
      // 就记下 DOM，不等下一帧，也不等 React 下一轮渲染
      const previousAnimate = Element.prototype.animate
      Element.prototype.animate = function (
        this: Element,
        ...args: Parameters<Element['animate']>
      ) {
        const animation = previousAnimate.apply(this, args)
        if (probe.start === null) {
          probe.start = snap()
          originalRaf(sample)
        }
        return animation
      } as typeof Element.prototype.animate
      ;(window as unknown as { __stopGoToProbe?: () => void }).__stopGoToProbe =
        () => {
          probe.done = true
          Element.prototype.toggleAttribute = originalToggle
          const w = window as unknown as {
            __nativeAnimate?: typeof Element.prototype.animate
          }
          Element.prototype.animate = w.__nativeAnimate ?? previousAnimate
        }
    })

    await sheet.getByRole('button', { name: '保存', exact: true }).click()
    await expect(sheet).toHaveCount(0)
    const pages = page.locator('.hd-cal .hd-pages')
    await expect(pages).toHaveAttribute('data-moving', /^.+$/)
    await page.clock.resume()
    await expect
      .poll(() => pages.getAttribute('data-moving'))
      .toBeNull()
    await expect(heading(page, '2月')).toBeVisible({ timeout: 5000 })
    await expect(
      page.locator(
        '.hd-page[data-at="now"] .hd-cell[data-date="2027-02-15"]',
      ),
    ).toHaveAttribute('data-selected', '')
    await expect(
      page
        .locator('.hd-page[data-at="now"] .hd-cell[data-date="2027-02-15"]')
        .locator('.hd-bar')
        .filter({ hasText: '墨块里跳月' }),
    ).toBeVisible()
    const probe = await page.evaluate(() => {
      ;(window as unknown as { __stopGoToProbe?: () => void }).__stopGoToProbe?.()
      const state = window as unknown as {
        __goToProbe?: {
          start: {
            pages: number
            now: boolean
            target: boolean
            moving: boolean
          } | null
          frames: Array<{
            pages: number
            now: boolean
            target: boolean
            moving: boolean
          }>
          syncPages: number | null
        }
      }
      return state.__goToProbe
    })
    expect(probe?.start).not.toBeNull()
    expect(probe?.start?.pages).toBe(3)
    expect(probe?.start?.now).toBe(true)
    expect(probe?.start?.target).toBe(true)
    expect(probe?.syncPages).toBe(3)
    expect(probe?.frames.length).toBeGreaterThan(0)
    for (const frame of probe?.frames ?? []) {
      expect(frame.pages).toBe(3)
      expect(frame.now).toBe(true)
      expect(frame.target).toBe(true)
    }
  })

  test('马上横划翻月：先把前后两个月补上再翻，翻到 1 月有内容', async ({
    page,
  }) => {
    await warmTo(page, 'list')
    await switchView(page, '月')
    await expect(monthPages(page)).toHaveCount(1)
    await dragHorizontal(page, monthPages(page).first(), 'left')
    await expect(heading(page, '1月')).toBeVisible({ timeout: 5000 })
    await expect
      .poll(() => page.locator('.hd-cal .hd-pages').getAttribute('data-moving'))
      .toBeNull()
    await expect(monthPages(page)).toHaveCount(3)
    await expect(
      page
        .locator('.hd-page[data-at="now"] .hd-cell[data-date="2027-01-05"]'),
    ).toBeVisible()
  })

  test('马上点年份进年历：前后两个月已补上，年历正常出现', async ({
    page,
  }) => {
    await warmTo(page, 'list')
    await switchView(page, '月')
    await expect(monthPages(page)).toHaveCount(1)
    await page
      .getByRole('button', { name: '看 2026 年的年历', exact: true })
      .click()
    await expect(heading(page, '2026年')).toBeVisible({ timeout: 5000 })
    await expect(monthPages(page)).toHaveCount(3)
    await expect
      .poll(() =>
        page.locator('.hd-zoom').evaluate((element) => ({
          view: element.getAttribute('data-view'),
          zooming: element.hasAttribute('data-zooming'),
        })),
      )
      .toEqual({ view: 'year', zooming: false })
  })

  test('600 毫秒里连着点三个视图：前一次等待作废，最后范围跟最后视图', async ({
    page,
  }) => {
    await warmTo(page, 'month')
    const requests: string[] = []
    page.on('request', (request) => {
      const url = new URL(request.url())
      if (url.pathname === '/api/events' && request.method() === 'GET') {
        requests.push(
          `${url.searchParams.get('from')}..${url.searchParams.get('to')}`,
        )
      }
    })
    await viewRadio(page, '列表').click()
    await viewRadio(page, '周').click()
    await viewRadio(page, '月').click()
    await page.waitForTimeout(750)
    expect(requests).toEqual([])
    await expect(heading(page, '12月')).toBeVisible()
    await expect(monthPages(page)).toHaveCount(3)

    // 再试一次最后停在列表：只设列表范围
    await viewRadio(page, '周').click()
    await viewRadio(page, '月').click()
    await viewRadio(page, '列表').click()
    await page.waitForTimeout(750)
    await expect(heading(page, '12月')).toBeVisible()
    await expect
      .poll(() => [...requests].sort())
      .toEqual(['2026-11-01..2027-01-31', '2027-02-01..2027-02-28'])
    await waitListComplete(page)
  })
})

test.describe('打开日历后第一次点列表', () => {
  test('月 → 列表（第一次）：墨块期间行数不变、不请求，滑完才取数并挂齐', async ({
    page,
  }) => {
    await openCalendar(page)
    const requests = spyEventRequests(page)
    await armMotionProbe(page, '列表')
    await switchView(page, '列表')
    const probe = await expectStableDuringDrop(page)
    expect(probe.firstFrameRows).toBeGreaterThan(0)
    expect(probe.firstFrameRows).toBeLessThan(EVENT_COUNT)
    await waitListComplete(page)
    await expect
      .poll(() => [...requests].sort())
      .toEqual(['2026-11-01..2027-01-31', '2027-02-01..2027-02-28'])
    await expect(
      page.locator(`.hd-agenda__day[data-day="${TODAY}"]`),
    ).toContainText('第0天安排1')
  })

  test('第一次点列表后马上往下滑到底：不空着，后面的月份会取回来', async ({
    page,
  }) => {
    await openCalendar(page)
    const requests = spyEventRequests(page)
    // 时钟停住：下滑放行不再靠等满 600 毫秒
    await page.clock.pauseAt(
      (await page.evaluate(() => Date.now())) + 500,
    )
    await switchView(page, '列表')
    await expect
      .poll(() => allRows(page).count(), { timeout: 1000 })
      .toBeGreaterThan(0)
    expect(await allRows(page).count()).toBeLessThan(EVENT_COUNT)
    await scrollBox(page).evaluate((element) => {
      element.scrollTop = element.scrollHeight
      element.dispatchEvent(new Event('scroll'))
    })
    await expect(allRows(page)).toHaveCount(EVENT_COUNT, { timeout: 1000 })
    await page.clock.resume()
    await expect
      .poll(() => requests.includes('2027-02-01..2027-02-28'), {
        timeout: 3000,
      })
      .toBe(true)
    await waitListComplete(page)
  })

  test('第一次点列表后马上点今天：不空着，后面的月份会取回来', async ({
    page,
  }) => {
    await openCalendar(page)
    const requests = spyEventRequests(page)
    await switchView(page, '列表')
    await page.getByRole('button', { name: '今天', exact: true }).click()
    await expect(
      page.locator(`.hd-agenda__day[data-day="${TODAY}"]`),
    ).toContainText('第0天安排1')
    await expect
      .poll(() => requests.includes('2027-02-01..2027-02-28'), {
        timeout: 3000,
      })
      .toBe(true)
    await waitListComplete(page)
  })

  test('日程很少、第一屏放不满：马上取后面的月份，不等墨块', async ({
    page,
  }) => {
    await page.clock.install({
      time: new Date('2026-12-24T09:00:00+08:00'),
    })
    await mockAccount(page, [
      {
        id: 'sparse-today',
        kind: 'event',
        title: '今天只有一条',
        date: TODAY,
        startTime: '09:00',
        endTime: '10:00',
      },
      {
        id: 'sparse-next',
        kind: 'event',
        title: '一月初一条',
        date: '2027-01-05',
        startTime: '09:00',
        endTime: '10:00',
      },
    ])
    await page.goto('/calendar')
    await expect(heading(page, '12月')).toBeVisible({ timeout: 15000 })
    await expect(
      page
        .locator('.hd-page[data-at="now"] .hd-cell[data-date="2026-12-24"]')
        .locator('.hd-bar')
        .first(),
    ).toContainText('今天只有一条')
    await page.evaluate(
      () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())),
    )
    await armMotionProbe(page, '列表')
    const started = Date.now()
    await switchView(page, '列表')
    await expect
      .poll(
        () =>
          page.evaluate(
            () =>
              (window as unknown as MotionWindow).__eventFetchTimes?.length ??
              0,
          ),
        { timeout: 500 },
      )
      .toBeGreaterThan(0)
    expect(Date.now() - started).toBeLessThan(500)
    await waitDropDone(page)
    const timing = await page.evaluate(() => {
      const w = window as unknown as MotionWindow
      const probe = w.__motionProbe
      return {
        seen: Boolean(probe?.dropSeen),
        fetchAt: w.__eventFetchTimes?.[0] ?? null,
        dropEndAt: probe?.dropEnd?.t ?? null,
      }
    })
    expect(timing.seen).toBe(true)
    expect(timing.fetchAt).not.toBeNull()
    expect(timing.dropEndAt).not.toBeNull()
    expect(timing.fetchAt ?? Number.POSITIVE_INFINITY).toBeLessThan(
      timing.dropEndAt ?? 0,
    )
    await expect(
      page.locator(`.hd-agenda__day[data-day="${TODAY}"]`),
    ).toContainText('今天只有一条')
  })
})

test.describe('今天所在的月还没取到', () => {
  test('点列表：500 毫秒内发请求、显示加载，墨块里回来的数据只先换第一屏', async ({
    page,
  }) => {
    const releaseInitial = await openCalendarWaitingFirstLoad(
      page,
      manyEvents(),
    )
    const requests = spyEventRequests(page)
    let listRequests = 0
    let releaseData = (): void => undefined
    const dataGate = new Promise<void>((resolve) => {
      releaseData = resolve
    })
    await page.route('**/api/events**', async (route) => {
      const request = route.request()
      const url = new URL(request.url())
      if (request.method() === 'GET' && url.pathname === '/api/events') {
        listRequests += 1
        // 等测试确认墨块还在、加载也出来了以后再让数据回来
        await dataGate
      }
      await route.fallback()
    })
    await page.evaluate(() => {
      const w = window as unknown as { __agendaLoadingSeen?: boolean }
      w.__agendaLoadingSeen = false
      const check = (): void => {
        if (document.querySelector('.hd-agenda .hd-skeleton')) {
          w.__agendaLoadingSeen = true
        }
      }
      new MutationObserver(check).observe(document.body, {
        childList: true,
        subtree: true,
      })
      check()
    })
    await page.evaluate(() => {
      const original = Element.prototype.animate
      const held: Animation[] = []
      ;(window as unknown as { __heldInk?: Animation[] }).__heldInk = held
      Element.prototype.animate = function (
        this: Element,
        ...args: Parameters<Element['animate']>
      ) {
        const animation = original.apply(this, args)
        if (this.closest('.hd-options')) {
          animation.pause()
          held.push(animation)
        }
        return animation
      } as typeof Element.prototype.animate
    })
    await armMotionProbe(page, '列表')
    const started = Date.now()
    await switchView(page, '列表')
    await expect
      .poll(() => listRequests, { timeout: 500 })
      .toBeGreaterThan(0)
    expect(Date.now() - started).toBeLessThan(500)
    await expect
      .poll(() =>
        page.evaluate(
          () =>
            (window as unknown as { __agendaLoadingSeen?: boolean })
              .__agendaLoadingSeen ?? false,
        ),
      )
      .toBe(true)
    await expect(page.locator('.hd-ink-drop')).toHaveCount(1)
    releaseData()
    await expect
      .poll(() => allRows(page).count(), { timeout: 1500 })
      .toBeGreaterThan(0)
    await page.evaluate(() => {
      ;(
        window as unknown as { __heldInk?: Animation[] }
      ).__heldInk?.forEach((animation) => animation.play())
    })
    await waitDropDone(page)
    const probe = await readProbe(page)
    const during = probe.dropSamples.filter((sample) => sample.rows > 0)
    expect(during.length).toBeGreaterThan(0)
    expect(during[0]?.rows).toBeGreaterThan(0)
    expect(during[0]?.rows).toBeLessThan(EVENT_COUNT)
    for (const sample of during) {
      expect(sample.rows).toBe(during[0]?.rows)
    }
    expect(probe.dropEnd?.rows).toBe(during[0]?.rows)
    await expect
      .poll(() => [...requests].sort())
      .toEqual(['2026-11-01..2027-01-31', '2027-02-01..2027-02-28'])
    await waitListComplete(page)
    releaseInitial()
  })
})

test.describe('没取到数据与减少动态效果', () => {
  test('第一次打开就是列表：不等，马上取数、马上显示骨架屏', async ({
    page,
  }) => {
    await page.addInitScript(() => {
      window.history.replaceState(
        {
          usr: {
            calendarFocus: { date: '2026-12-24', view: 'list' },
          },
          key: 'initial-list',
          idx: 0,
        },
        '',
        '/calendar',
      )
    })
    let started = 0
    let release = (): void => undefined
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    await page.clock.install({
      time: new Date('2026-12-24T09:00:00+08:00'),
    })
    await mockAccount(page, manyEvents())
    await page.route('**/api/events**', async (route) => {
      const request = route.request()
      const url = new URL(request.url())
      if (request.method() === 'GET' && url.pathname === '/api/events') {
        started += 1
        await gate
      }
      await route.fallback()
    })
    await page.goto('/calendar')
    await expect(viewGroup(page)).toBeVisible({ timeout: 15000 })
    await expect(viewRadio(page, '列表')).toBeChecked()
    await expect.poll(() => started, { timeout: 300 }).toBeGreaterThan(0)
    await expect(page.locator('.hd-skeleton').first()).toBeVisible()
    release()
    await waitListComplete(page)
  })

  test('断网：今天所在的月没取到时马上请求、马上写出错，不等 600 毫秒', async ({
    page,
  }) => {
    const releaseInitial = await openCalendarWaitingFirstLoad(
      page,
      manyEvents(),
    )
    let failed = 0
    await page.route('**/api/events**', async (route) => {
      const request = route.request()
      const url = new URL(request.url())
      if (request.method() === 'GET' && url.pathname === '/api/events') {
        failed += 1
        await route.abort()
        return
      }
      await route.fallback()
    })
    const started = Date.now()
    await switchView(page, '列表')
    await expect.poll(() => failed, { timeout: 500 }).toBeGreaterThan(0)
    await expect(page.getByText('安排没加载出来')).toBeVisible({
      timeout: 1000,
    })
    expect(Date.now() - started).toBeLessThan(600)
    releaseInitial()
  })

  test('取失败：今天所在的月没取到时马上请求、马上写出错，不等 600 毫秒', async ({
    page,
  }) => {
    const releaseInitial = await openCalendarWaitingFirstLoad(
      page,
      manyEvents(),
    )
    let failed = 0
    await page.route('**/api/events**', async (route) => {
      const request = route.request()
      const url = new URL(request.url())
      if (request.method() === 'GET' && url.pathname === '/api/events') {
        failed += 1
        await route.fulfill({
          status: 500,
          contentType: 'application/json',
          body: '{"error":{"code":"INTERNAL","message":"坏了"}}',
        })
        return
      }
      await route.fallback()
    })
    const started = Date.now()
    await switchView(page, '列表')
    await expect.poll(() => failed, { timeout: 500 }).toBeGreaterThan(0)
    await expect(page.getByText('安排没加载出来')).toBeVisible({
      timeout: 1000,
    })
    expect(Date.now() - started).toBeLessThan(600)
    releaseInitial()
  })

  test('减少动态效果：没有墨块，不等待，前后两个月和剩下的组马上做', async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await warmTo(page, 'list')
    await armMotionProbe(page, '月')
    await switchView(page, '月')
    await expect(monthPages(page)).toHaveCount(3)
    // 等下一帧探针记下来再读，免得还没跑到 rAF 就把探针拆掉
    await expect
      .poll(() =>
        page.evaluate(
          () =>
            (window as unknown as MotionWindow).__motionProbe
              ?.firstFramePages ?? -1,
        ),
      )
      .toBeGreaterThanOrEqual(0)
    const probe = await readProbe(page)
    expect(probe.dropSeen).toBe(false)
    expect(probe.firstFramePages).toBe(3)

    await armMotionProbe(page, '列表')
    // 把时钟停住：如果还要靠定时器或下一帧分批补，剩下的组就不会出来
    await page.clock.pauseAt(
      (await page.evaluate(() => Date.now())) + 500,
    )
    await switchView(page, '列表')
    await expect(allRows(page)).toHaveCount(EVENT_COUNT, { timeout: 1000 })
    await expect(
      page.locator('.hd-agenda__day[data-day]'),
    ).toHaveCount(38, { timeout: 1000 })
    await expect(
      page.locator(`.hd-agenda__day[data-day="${LAST_DAY}"]`),
    ).toContainText('第37天安排1')
    const listProbe = await readProbe(page)
    expect(listProbe.dropSeen).toBe(false)
  })
})

interface SwipeWindow extends Window {
  __swipeMeasures?: number
  __swipeObservers?: number
}

async function installSwipeProbe(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const desc = Object.getOwnPropertyDescriptor(
      HTMLElement.prototype,
      'offsetWidth',
    )
    if (desc?.get) {
      Object.defineProperty(HTMLElement.prototype, 'offsetWidth', {
        configurable: true,
        get(this: HTMLElement) {
          if (this.classList?.contains('hd-swipe__actions')) {
            const w = window as unknown as SwipeWindow
            w.__swipeMeasures = (w.__swipeMeasures ?? 0) + 1
          }
          return desc.get?.call(this) ?? 0
        },
      })
    }
    const NativeObserver = window.ResizeObserver
    if (NativeObserver) {
      window.ResizeObserver = class extends NativeObserver {
        observe(target: Element, options?: ResizeObserverOptions): void {
          if (target.classList?.contains('hd-swipe__actions')) {
            const w = window as unknown as SwipeWindow
            w.__swipeObservers = (w.__swipeObservers ?? 0) + 1
          }
          super.observe(target, options)
        }
      }
    }
  })
}

async function openListForSwipe(page: Page): Promise<void> {
  await installSwipeProbe(page)
  await page.clock.install({
    time: new Date('2026-12-24T09:00:00+08:00'),
  })
  await mockAccount(page, manyEvents())
  await page.goto('/calendar')
  await expect(heading(page, '12月')).toBeVisible({ timeout: 15000 })
  await switchView(page, '列表')
  await expect(
    page.locator(`.hd-agenda__day[data-day="${TODAY}"] .hd-swipe`).first(),
  ).toBeVisible({ timeout: 10000 })
  await page.evaluate(
    () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())),
  )
}

test.describe('左滑宽度用到再量', () => {
  test('没拉开时不量不监听；第一次就能拉开且宽度对；展开后字号变了跟着变', async ({
    page,
  }) => {
    await openListForSwipe(page)
    const counts = () =>
      page.evaluate(() => {
        const w = window as unknown as SwipeWindow
        return {
          measures: w.__swipeMeasures ?? 0,
          observers: w.__swipeObservers ?? 0,
        }
      })
    expect(await counts()).toEqual({ measures: 0, observers: 0 })

    const swipe = page
      .locator(`.hd-agenda__day[data-day="${TODAY}"] .hd-swipe`)
      .first()
    const content = swipe.locator('.hd-swipe__content')
    const box = await content.boundingBox()
    if (!box) throw new Error('找不到左滑行')
    const y = box.y + box.height / 2
    await page.mouse.move(box.x + box.width * 0.82, y)
    await page.mouse.down()
    for (let step = 1; step <= 8; step += 1) {
      await page.mouse.move(box.x + box.width * (0.82 - step * 0.07), y)
      await page.waitForTimeout(6)
    }
    await page.mouse.up()
    await expect(swipe).toHaveAttribute('data-open', '')
    const afterOpen = await counts()
    expect(afterOpen.measures).toBeGreaterThan(0)
    expect(afterOpen.observers).toBeGreaterThan(0)

    const widthOfActions = async (): Promise<number> => {
      const rect = await swipe
        .locator('.hd-swipe__actions')
        .evaluate((element) => element.getBoundingClientRect().width)
      return rect
    }
    const readOffset = async (): Promise<number> =>
      swipe.evaluate((element) =>
        Number.parseFloat(
          (element as HTMLElement).style.getPropertyValue('--hd-swipe'),
        ),
      )
    const firstWidth = await widthOfActions()
    expect(Math.abs((await readOffset()) + firstWidth)).toBeLessThanOrEqual(1)

    await page.evaluate(() => {
      document.documentElement.style.fontSize = '125%'
    })
    await expect
      .poll(async () => {
        const width = await widthOfActions()
        const offset = await readOffset()
        return Math.abs(offset + width) <= 1 && width !== firstWidth
      })
      .toBe(true)
  })

  test('键盘聚焦操作按钮能拉开，宽度对', async ({ page }) => {
    await openListForSwipe(page)
    const swipe = page
      .locator(`.hd-agenda__day[data-day="${TODAY}"] .hd-swipe`)
      .first()
    const before = await page.evaluate(() => {
      const w = window as unknown as SwipeWindow
      return { measures: w.__swipeMeasures ?? 0, observers: w.__swipeObservers ?? 0 }
    })
    expect(before).toEqual({ measures: 0, observers: 0 })
    await swipe.locator('button.hd-row__main').first().focus()
    await page.keyboard.press('Shift+Tab')
    await expect(swipe).toHaveAttribute('data-open', '')
    const width = await swipe
      .locator('.hd-swipe__actions')
      .evaluate((element) => element.getBoundingClientRect().width)
    const offset = await swipe.evaluate((element) =>
      Number.parseFloat(
        (element as HTMLElement).style.getPropertyValue('--hd-swipe'),
      ),
    )
    expect(Math.abs(offset + width)).toBeLessThanOrEqual(1)
  })
})

test('部分月份取到、部分失败：成功的月份算取到，墨块期间不请求，失败的可重试', async ({
  page,
}) => {
  await page.addInitScript(() => {
    window.history.replaceState(
      {
        usr: {
          calendarFocus: { date: '2026-12-24', view: 'list' },
        },
        key: 'partial-failed-list',
        idx: 0,
      },
      '',
      '/calendar',
    )
  })
  await page.clock.install({
    time: new Date('2026-12-24T09:00:00+08:00'),
  })
  await mockAccount(page, [
    {
      id: 'dec',
      kind: 'event',
      title: '十二月安排',
      date: '2026-12-24',
      startTime: '09:00',
      endTime: '10:00',
    },
    {
      id: 'feb',
      kind: 'event',
      title: '二月安排',
      date: '2027-02-10',
      startTime: '09:00',
      endTime: '10:00',
    },
  ])
  let failFeb = true
  await page.route('**/api/events**', async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    if (
      request.method() === 'GET' &&
      url.pathname === '/api/events' &&
      url.searchParams.get('from') === '2027-02-01' &&
      failFeb
    ) {
      await route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: '{"error":{"code":"INTERNAL","message":"坏了"}}',
      })
      return
    }
    await route.fallback()
  })
  await page.goto('/calendar')
  await expect(viewGroup(page)).toBeVisible({ timeout: 15000 })
  await expect(viewRadio(page, '列表')).toBeChecked()
  await expect(page.getByText('安排没加载出来')).toBeVisible({
    timeout: 15000,
  })
  await expect(
    page.getByRole('button', { name: '重试', exact: true }),
  ).toBeVisible()
  const decDay = page.locator('.hd-agenda__day[data-day="2026-12-24"]')
  await expect(decDay).toContainText('十二月安排')
  await expect(page.getByText('接下来没有安排')).toHaveCount(0)
  await expect(page.getByText('今天没有安排')).toHaveCount(0)

  // 切到月：成功的一段（11 月到 1 月）应该已经算取到，
  // 墨块还没滑完时不发请求；日程照常显示。
  const requests = spyEventRequests(page)
  // 取时间到 pauseAt 之间时钟还会往前走，往后放一点；同一文件里其他用例也这么做
  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 500)
  await switchView(page, '月')
  await expect(page.locator('.hd-ink-drop')).toHaveCount(1)
  await expect(monthPages(page)).toHaveCount(1)
  await page.waitForTimeout(150)
  expect(requests).toEqual([])
  await expect(heading(page, '12月')).toBeVisible()
  await expect(
    page
      .locator(
        '.hd-page[data-at="now"] .hd-cell[data-date="2026-12-24"] .hd-bar',
      ),
  ).toContainText('十二月安排')
  await page.clock.resume()
  await expect(monthPages(page)).toHaveCount(3, { timeout: 5000 })

  // 回到列表：失败的 2 月仍算没取到，能重试，不写成没有安排。
  await switchView(page, '列表')
  await expect(page.getByText('安排没加载出来')).toBeVisible({
    timeout: 15000,
  })
  await expect(
    page.getByRole('button', { name: '重试', exact: true }),
  ).toBeVisible()
  await expect(page.getByText('接下来没有安排')).toHaveCount(0)
  await expect(
    page.locator('.hd-agenda__day[data-day="2027-02-10"]'),
  ).toHaveCount(0)
  failFeb = false
  await page.getByRole('button', { name: '重试', exact: true }).click()
  await expect(
    page.locator('.hd-agenda__day[data-day="2027-02-10"]'),
  ).toContainText('二月安排', { timeout: 10000 })
  await expect(page.getByText('安排没加载出来')).toHaveCount(0)
  await page.unrouteAll({ behavior: 'ignoreErrors' })
})

test('跨月重复日程：取失败的月份不会因为有日程就被当成取到了，切月视图仍会重取', async ({
  page,
}) => {
  await page.addInitScript(() => {
    window.history.replaceState(
      {
        usr: {
          calendarFocus: { date: '2026-12-24', view: 'list' },
        },
        key: 'cross-month-recurring',
        idx: 0,
      },
      '',
      '/calendar',
    )
  })
  await page.clock.install({
    time: new Date('2026-12-24T09:00:00+08:00'),
  })
  const weekly: FakeCalendarEvent = {
    id: 'weekly-cross',
    kind: 'event',
    title: '跨月重复',
    note: '',
    categoryId: null,
    date: '2026-12-01',
    allDay: false,
    startTime: '09:00',
    endTime: '10:00',
    tz: 'Asia/Shanghai',
    remindMinutes: null,
    completedAt: null,
    repeat: { type: 'weekly' },
    rule: { type: 'rrule', rrule: 'FREQ=WEEKLY;BYDAY=TU;WKST=MO' },
    saveId: 'save-weekly-cross',
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
  }
  // 每天都有安排，让列表第一屏放满，不再自动往后加载更多天。
  const daily: FakeCalendarEvent = {
    ...weekly,
    id: 'daily-cross',
    title: '每天重复',
    repeat: { type: 'daily' },
    rule: { type: 'rrule', rrule: 'FREQ=DAILY' },
    saveId: 'save-daily-cross',
  }
  await mockAccount(page, [weekly, daily])
  let failFirstSegment = true
  await page.route('**/api/events**', async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    if (
      request.method() === 'GET' &&
      url.pathname === '/api/events' &&
      url.searchParams.get('from') === '2026-11-01' &&
      failFirstSegment
    ) {
      await route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: '{"error":{"code":"INTERNAL","message":"坏了"}}',
      })
      return
    }
    if (request.method() === 'GET' && url.pathname === '/api/events') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ events: [weekly, daily], overrides: [] }),
      })
      return
    }
    await route.fallback()
  })
  await page.goto('/calendar')
  await expect(viewGroup(page)).toBeVisible({ timeout: 15000 })
  await expect(viewRadio(page, '列表')).toBeChecked()
  await expect(page.getByText('安排没加载出来')).toBeVisible({
    timeout: 15000,
  })
  const requests = spyEventRequests(page)
  requests.length = 0
  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 500)
  await switchView(page, '月')
  await expect(page.locator('.hd-ink-drop')).toHaveCount(1)
  await expect(monthPages(page)).toHaveCount(1)
  // 11 月到 1 月这一段其实失败了：哪怕 2 月取到了同一条跨月重复日程，
  // 12 月仍算没取到，墨块没滑完也要马上重取。
  await expect
    .poll(
      () => requests.includes('2026-11-01..2027-01-31'),
      { timeout: 5000 },
    )
    .toBe(true)
  failFirstSegment = false
  await page.clock.resume()
  await page.unrouteAll({ behavior: 'ignoreErrors' })
})

test.describe('SwipeRow 真触摸和监听清理', () => {
  test('左滑一条后 100 毫秒内点另一条点得到，横向 touchmove 被拦住', async ({
    page,
    browserName,
  }) => {
    test.skip(browserName !== 'chromium', '真实触摸只有 Chromium 的 CDP 能模拟')
    const warnings: string[] = []
    page.on('console', (message) => {
      if (
        message.type() === 'warning' ||
        message.type() === 'error'
      ) {
        if (message.text().includes('preventDefault')) {
          warnings.push(message.text())
        }
      }
    })
    await openCalendar(page)
    await switchView(page, '列表')
    await waitListComplete(page)
    const rows = page.locator(
      `.hd-agenda__day[data-day="${TODAY}"] .hd-swipe`,
    )
    await expect(rows).toHaveCount(4)
    await rows.first().scrollIntoViewIfNeeded()
    const firstBox = await rows
      .first()
      .locator('.hd-swipe__content')
      .boundingBox()
    const targetBox = await rows
      .nth(1)
      .locator('button.hd-row__main')
      .boundingBox()
    if (!firstBox || !targetBox) throw new Error('找不到左滑行')
    await page.evaluate((today) => {
      const log = {
        moves: [] as Array<{
          cancelable: boolean
          prevented: boolean
          x: number
        }>,
        swipeEnd: 0,
        tapStart: 0,
        firstOpened: false,
      }
      ;(
        window as unknown as { __swipeTouchLog?: typeof log }
      ).__swipeTouchLog = log
      const firstRow = document.querySelector(
        `.hd-agenda__day[data-day="${today}"] .hd-swipe`,
      )
      if (firstRow) {
        new MutationObserver(() => {
          if (firstRow.hasAttribute('data-open')) log.firstOpened = true
        }).observe(firstRow, {
          attributes: true,
          attributeFilter: ['data-open'],
        })
      }
      document.addEventListener(
        'touchmove',
        (event) => {
          const touch = (event as TouchEvent).touches[0]
          log.moves.push({
            cancelable: event.cancelable,
            prevented: event.defaultPrevented,
            x: touch?.clientX ?? 0,
          })
        },
        false,
      )
      document.addEventListener(
        'touchend',
        () => {
          if (!log.swipeEnd) log.swipeEnd = performance.now()
        },
        true,
      )
      document.addEventListener(
        'touchstart',
        () => {
          if (log.swipeEnd && !log.tapStart) log.tapStart = performance.now()
        },
        true,
      )
    }, TODAY)

    const client = await page.context().newCDPSession(page)
    const y = firstBox.y + firstBox.height / 2
    const startX = firstBox.x + firstBox.width * 0.82
    const endX = firstBox.x + firstBox.width * 0.3
    await client.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [
        { x: startX, y, id: 1, radiusX: 2, radiusY: 2, force: 1 },
      ],
    })
    const steps = 5
    for (let step = 1; step <= steps; step += 1) {
      await client.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [
          {
            x: startX + ((endX - startX) * step) / steps,
            y,
            id: 1,
            radiusX: 2,
            radiusY: 2,
            force: 1,
          },
        ],
      })
      await page.waitForTimeout(6)
    }
    await client.send('Input.dispatchTouchEvent', {
      type: 'touchEnd',
      touchPoints: [],
    })
    // 不等，马上点另一条
    const tapX = targetBox.x + targetBox.width / 2
    const tapY = targetBox.y + targetBox.height / 2
    await client.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [
        { x: tapX, y: tapY, id: 1, radiusX: 2, radiusY: 2, force: 1 },
      ],
    })
    await client.send('Input.dispatchTouchEvent', {
      type: 'touchEnd',
      touchPoints: [],
    })
    await client.detach()

    await expect(page.getByRole('dialog', { name: '改日程' })).toBeVisible({
      timeout: 3000,
    })
    const log = await page.evaluate(
      () =>
        (
          window as unknown as {
            __swipeTouchLog?: {
              moves: Array<{
                cancelable: boolean
                prevented: boolean
                x: number
              }>
              swipeEnd: number
              tapStart: number
              firstOpened: boolean
            }
          }
        ).__swipeTouchLog,
    )
    expect(log).toBeDefined()
    expect(log!.firstOpened).toBe(true)
    expect(log!.swipeEnd).toBeGreaterThan(0)
    expect(log!.tapStart).toBeGreaterThan(0)
    expect(log!.tapStart - log!.swipeEnd).toBeLessThanOrEqual(100)
    expect(
      log!.moves.some((move) => move.cancelable && move.prevented),
    ).toBe(true)
    expect(warnings).toEqual([])
  })

  test('从日程条上开始上下滑，列表照样滚，touchmove 不被拦', async ({
    page,
    browserName,
  }) => {
    test.skip(browserName !== 'chromium', '真实触摸只有 Chromium 的 CDP 能模拟')
    await openCalendar(page)
    await switchView(page, '列表')
    await waitListComplete(page)
    const scroller = page.locator('.hd-agenda__scroll')
    const content = page
      .locator(`.hd-agenda__day[data-day="${TODAY}"] .hd-swipe__content`)
      .first()
    await content.scrollIntoViewIfNeeded()
    const box = await content.boundingBox()
    if (!box) throw new Error('找不到日程条')
    const before = await scroller.evaluate((element) => element.scrollTop)
    await page.evaluate(() => {
      const log = {
        moves: [] as Array<{
          cancelable: boolean
          prevented: boolean
          y: number
        }>,
      }
      ;(
        window as unknown as { __swipeVerticalLog?: typeof log }
      ).__swipeVerticalLog = log
      document.addEventListener(
        'touchmove',
        (event) => {
          const touch = (event as TouchEvent).touches[0]
          log.moves.push({
            cancelable: event.cancelable,
            prevented: event.defaultPrevented,
            y: touch?.clientY ?? 0,
          })
        },
        false,
      )
    })
    const client = await page.context().newCDPSession(page)
    const x = box.x + box.width / 2
    const startY = box.y + box.height / 2
    await client.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [
        { x, y: startY, id: 1, radiusX: 2, radiusY: 2, force: 1 },
      ],
    })
    await client.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: [
        { x, y: startY - 3, id: 1, radiusX: 2, radiusY: 2, force: 1 },
      ],
    })
    const steps = 8
    for (let step = 1; step <= steps; step += 1) {
      await client.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [
          {
            x,
            y: startY - 3 - step * 26,
            id: 1,
            radiusX: 2,
            radiusY: 2,
            force: 1,
          },
        ],
      })
      await page.waitForTimeout(12)
    }
    await client.send('Input.dispatchTouchEvent', {
      type: 'touchEnd',
      touchPoints: [],
    })
    await client.detach()
    await expect
      .poll(() => scroller.evaluate((element) => element.scrollTop), {
        timeout: 3000,
      })
      .toBeGreaterThan(before + 40)
    const log = await page.evaluate(
      () =>
        (
          window as unknown as {
            __swipeVerticalLog?: {
              moves: Array<{
                cancelable: boolean
                prevented: boolean
                y: number
              }>
            }
          }
        ).__swipeVerticalLog,
    )
    expect(log).toBeDefined()
    expect(log!.moves.length).toBeGreaterThan(0)
    expect(
      log!.moves.filter((move) => move.cancelable && move.prevented),
    ).toEqual([])
  })

  test('严格模式下每个左滑行只有一份 touchmove 监听，拆掉后都拆干净', async ({
    page,
  }) => {
    await page.addInitScript(() => {
      const counts = new Map<Element, number>()
      const prototype = EventTarget.prototype as object as {
        addEventListener: (...args: unknown[]) => void
        removeEventListener: (...args: unknown[]) => void
      }
      const add = prototype.addEventListener
      const remove = prototype.removeEventListener
      const targetOf = (target: EventTarget): Element | null =>
        target instanceof Element &&
        target.classList.contains('hd-swipe__content')
          ? target
          : null
      prototype.addEventListener = function (
        this: EventTarget,
        ...args: unknown[]
      ): void {
        if (args[0] === 'touchmove') {
          const target = targetOf(this)
          if (target) {
            counts.set(target, (counts.get(target) ?? 0) + 1)
          }
        }
        add.apply(this, args)
      }
      prototype.removeEventListener = function (
        this: EventTarget,
        ...args: unknown[]
      ): void {
        if (args[0] === 'touchmove') {
          const target = targetOf(this)
          if (target) {
            const next = (counts.get(target) ?? 0) - 1
            if (next <= 0) counts.delete(target)
            else counts.set(target, next)
          }
        }
        remove.apply(this, args)
      }
      ;(
        window as unknown as {
          __swipeTouchListenerCounts?: () => number[]
        }
      ).__swipeTouchListenerCounts = () => [...counts.values()]
    })
    await openCalendar(page)
    await switchView(page, '列表')
    await waitListComplete(page)
    await expect
      .poll(() =>
        page.evaluate(() => {
          const read = (
            window as unknown as {
              __swipeTouchListenerCounts?: () => number[]
            }
          ).__swipeTouchListenerCounts
          return read ? read() : null
        }),
      )
      .not.toBeNull()
    const counts = await page.evaluate(() => {
      const read = (
        window as unknown as {
          __swipeTouchListenerCounts?: () => number[]
        }
      ).__swipeTouchListenerCounts
      return read ? read() : []
    })
    expect(counts.length).toBeGreaterThan(0)
    expect(counts.every((count) => count === 1)).toBe(true)

    await page
      .getByRole('navigation', { name: '主导航' })
      .getByRole('link', { name: '我的', exact: true })
      .click()
    await expect(heading(page, '我的')).toBeVisible({ timeout: 15000 })
    await expect
      .poll(() =>
        page.evaluate(() => {
          const read = (
            window as unknown as {
              __swipeTouchListenerCounts?: () => number[]
            }
          ).__swipeTouchListenerCounts
          return read ? read().length : -1
        }),
      )
      .toBe(0)
  })
})

interface CalendarPerfSnapshot {
  cells: number
  weeks: number
  pages: number
  noteComputes: number
  holidayComputes: number
  highlightComputes: number
  deferredSteps: number
  uniqueCells: number
  uniqueWeeks: number
}

interface CalendarPerfWindow extends Window {
  __calendarPerf?: {
    reset: () => void
    snapshot: () => CalendarPerfSnapshot
  }
}

async function resetCalendarPerf(page: Page): Promise<void> {
  await page.evaluate(() => {
    const perf = (window as unknown as CalendarPerfWindow).__calendarPerf
    if (!perf) throw new Error('没有找到日历渲染计数')
    perf.reset()
  })
}

async function readCalendarPerf(page: Page): Promise<CalendarPerfSnapshot> {
  return page.evaluate(() => {
    const perf = (window as unknown as CalendarPerfWindow).__calendarPerf
    if (!perf) throw new Error('没有找到日历渲染计数')
    return perf.snapshot()
  })
}

async function waitMonthSettled(page: Page): Promise<void> {
  await expect
    .poll(
      () =>
        page
          .locator('.hd-cal > .hd-pages:not(.hd-strip)')
          .getAttribute('data-moving'),
      { timeout: 5000 },
    )
    .toBeNull()
}

test('翻完只重画新月份和选了的那几格，农历算过不再算，新月份分几次补上', async ({
  page,
}) => {
  await openCalendar(page)
  const root = page.locator('.hd-cal > .hd-pages:not(.hd-strip)')
  await expect(
    page.locator('.hd-page[data-at="now"] .hd-cell[data-date="2026-12-24"]'),
  ).toHaveCount(1)

  await resetCalendarPerf(page)
  await dragHorizontal(page, root, 'left')
  await expect(heading(page, '1月')).toBeVisible({ timeout: 5000 })
  await waitMonthSettled(page)
  await expect
    .poll(() => page.locator('.hd-page[data-at="next"] .hd-cell').count())
    .toBe(28)
  const forward = await readCalendarPerf(page)
  // 1 月的格子原来就在；只该重画新挂出来的 2 月 28 格和前后两天选中的那两格
  expect(forward.uniqueCells).toBeLessThanOrEqual(32)
  expect(forward.uniqueWeeks).toBeLessThanOrEqual(8)
  // 新的 2 月分几次补上，不是翻完一下全画完
  expect(forward.deferredSteps).toBeGreaterThanOrEqual(4)
  // 农历只给新出现的 2 月算，原来页上的格子不再算
  expect(forward.noteComputes).toBeLessThanOrEqual(28)

  // 翻回 12 月：新挂出来的 11 月农历一开始就算过，这次一次也不重算
  await resetCalendarPerf(page)
  await dragHorizontal(page, root, 'right')
  await expect(heading(page, '12月')).toBeVisible({ timeout: 5000 })
  await waitMonthSettled(page)
  await expect
    .poll(() => page.locator('.hd-page[data-at="prev"] .hd-cell').count())
    .toBe(30)
  const back = await readCalendarPerf(page)
  expect(back.noteComputes).toBe(0)
  expect(back.uniqueCells).toBeLessThanOrEqual(34)

  // 再到 1 月：2 月已经算过，仍旧不用再算农历，照样分几次补上
  await resetCalendarPerf(page)
  await dragHorizontal(page, root, 'left')
  await expect(heading(page, '1月')).toBeVisible({ timeout: 5000 })
  await waitMonthSettled(page)
  await expect
    .poll(() => page.locator('.hd-page[data-at="next"] .hd-cell').count())
    .toBe(28)
  const again = await readCalendarPerf(page)
  expect(again.noteComputes).toBe(0)
  expect(again.deferredSteps).toBeGreaterThanOrEqual(4)
})

test('连着快滑 5 下停在对的月份，放假、农历、选中的日子都对', async ({
  page,
}) => {
  await openCalendar(page)
  const root = page.locator('.hd-cal > .hd-pages:not(.hd-strip)')
  for (let index = 0; index < 5; index += 1) {
    await dragHorizontal(page, root, 'left')
  }
  await expect(heading(page, '5月')).toBeVisible({ timeout: 10000 })
  await waitMonthSettled(page)
  const payday = page.locator(
    '.hd-page[data-at="now"] .hd-cell[data-date="2027-05-01"]',
  )
  await expect(payday).toHaveAttribute('data-selected', '')
  await expect(payday).toHaveAttribute('data-holiday', 'wide')
  await expect(payday.locator('.hd-cell__lunar')).toHaveText('劳动节')
  await expect(page.locator('.hd-cell[aria-current="date"]')).toHaveCount(0)
  await expect(
    page.locator('.hd-cal .hd-leaf:not([data-idle])'),
  ).toHaveCount(0)
})
