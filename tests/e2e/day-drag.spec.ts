/// <reference lib="dom" />
import { expect, test } from '@playwright/test'
import type { Locator, Page, TestInfo } from '@playwright/test'
import {
  cell,
  closeDay,
  completeOccurrence,
  createEvent,
  dragMonth,
  heading,
  installClock,
  loginWith,
  openDay,
  patchOccurrenceTitle,
  resetCalendarData,
  swipeLeftMouse,
  undoToast,
  waitDaySettled,
} from './calendar-data-helpers.ts'
import {
  deleteEventViaApi,
  listAllEvents,
  patchEventAllViaApi,
  waitSheetIn,
} from './calendar-edit-helpers.ts'
import {
  clickNav,
  createFakePrefs,
  mockCalendarApi,
  mockPrefsApi,
} from './helpers.ts'
import { accountAt } from './accounts.ts'

async function prepareDragUser(
  page: Page,
  testInfo: TestInfo,
  slot: number,
): Promise<void> {
  const user = accountAt(testInfo, 'dayDragUsers', slot)
  await installClock(page, new Date('2026-12-24T09:00:00+08:00'))
  await loginWith(page, user)
  await resetCalendarData(page)
}

async function gotoCalendar(page: Page, month = '12月'): Promise<void> {
  await page.goto('/calendar')
  await expect(heading(page, month)).toBeVisible({ timeout: 15000 })
}

/** 新补的「拖完马上点」用例用假账号，不动账号池。 */
async function prepareMockDragCalendar(page: Page): Promise<void> {
  const fake = createFakePrefs()
  await mockPrefsApi(page, fake)
  await mockCalendarApi(page, {
    events: [
      {
        id: 'drag-tap-event',
        kind: 'event',
        title: '拖后点开',
        date: '2026-12-24',
        startTime: '09:00',
        endTime: '10:00',
      },
    ],
  })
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
  await installClock(page, new Date('2026-12-24T09:00:00+08:00'))
  await page.goto('/calendar')
  await expect(heading(page, '12月')).toBeVisible({ timeout: 15000 })
}

interface RealPointer {
  drag: (x: number, y: number, dx: number, dy: number) => Promise<void>
  tap: (x: number, y: number) => Promise<void>
  close: () => Promise<void>
}

/** 安卓用 CDP 真触摸，苹果用真鼠标。 */
async function makeRealPointer(
  page: Page,
  browserName: string,
): Promise<RealPointer> {
  if (browserName === 'chromium') {
    const client = await page.context().newCDPSession(page)
    const point = (x: number, y: number) => [
      { x, y, id: 1, radiusX: 2, radiusY: 2, force: 1 },
    ]
    const touch = async (
      type: 'touchStart' | 'touchMove' | 'touchEnd',
      points: ReturnType<typeof point>,
    ): Promise<void> => {
      await client.send('Input.dispatchTouchEvent', {
        type,
        touchPoints: points,
      })
    }
    return {
      drag: async (x, y, dx, dy) => {
        await touch('touchStart', point(x, y))
        for (let step = 1; step <= 4; step += 1) {
          await touch(
            'touchMove',
            point(x + (dx * step) / 4, y + (dy * step) / 4),
          )
          await page.waitForTimeout(8)
        }
        await touch('touchEnd', [])
      },
      tap: async (x, y) => {
        await touch('touchStart', point(x, y))
        await touch('touchEnd', [])
      },
      close: async () => {
        await client.detach()
      },
    }
  }
  return {
    drag: async (x, y, dx, dy) => {
      await page.mouse.move(x, y)
      await page.mouse.down()
      for (let step = 1; step <= 4; step += 1) {
        await page.mouse.move(x + (dx * step) / 4, y + (dy * step) / 4)
        await page.waitForTimeout(8)
      }
      await page.mouse.up()
    },
    tap: async (x, y) => {
      void x
      void y
      // 松手后鼠标已经停在行里：直接按下去，不再多花一次移动的时间。
      await page.mouse.down()
      await page.mouse.up()
    },
    close: async () => undefined,
  }
}

/** 等返回层把多余的备用历史记录退干净（回到基础记录）再按下一次返回。 */
async function waitHistoryBase(page: Page): Promise<void> {
  await expect
    .poll(() =>
      page.evaluate(() => {
        const state = window.history.state as Record<string, unknown> | null
        return (
          state === null ||
          typeof state !== 'object' ||
          !('__hdBackGuard' in state)
        )
      }),
    )
    .toBe(true)
}

function row(page: Page, title: string): Locator {
  return page
    .locator('.hd-dayview__list > div[data-title]')
    .filter({ has: page.locator('.hd-row__title', { hasText: title }) })
    .first()
}

function rowsWithTitle(page: Page, title: string): Locator {
  return page
    .locator('.hd-dayview__list > div[data-title]')
    .filter({ has: page.locator('.hd-row__title', { hasText: title }) })
}

function bar(page: Page, date: string, title: string): Locator {
  return cell(page, date)
    .locator('.hd-bar')
    .filter({ hasText: title })
    .first()
}

interface CapturedRequest {
  kind: 'get' | 'patch' | 'completion' | 'delete'
  eventId: string
  body: Record<string, unknown> | null
}

function trackRequests(page: Page): CapturedRequest[] {
  const list: CapturedRequest[] = []
  page.on('request', (request) => {
    if (request.method() === 'GET') return
    const url = new URL(request.url())
    if (!url.pathname.startsWith('/api/events')) return
    const parts = url.pathname.split('/')
    const eventId = decodeURIComponent(parts[3] ?? '')
    if (request.method() === 'PATCH' && parts.length === 4) {
      let body: Record<string, unknown> | null
      try {
        body = request.postDataJSON() as Record<string, unknown>
      } catch {
        body = null
      }
      list.push({ kind: 'patch', eventId, body })
    } else if (request.method() === 'PUT' && parts[4] === 'completion') {
      list.push({ kind: 'completion', eventId, body: null })
    } else if (request.method() === 'DELETE') {
      list.push({ kind: 'delete', eventId, body: null })
    }
  })
  return list
}

function patches(list: readonly CapturedRequest[]): CapturedRequest[] {
  return list.filter((item) => item.kind === 'patch')
}

async function beginDrag(
  page: Page,
  title: string,
  holdMs = 520,
): Promise<{ x: number; y: number }> {
  const target = row(page, title)
  await target.scrollIntoViewIfNeeded()
  await page.waitForTimeout(60)
  const box = await target.boundingBox()
  if (!box) throw new Error(`找不到可以拖的日程：${title}`)
  const x = box.x + Math.min(70, box.width * 0.25)
  const y = box.y + box.height / 2
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.waitForTimeout(holdMs)
  await expect(page.locator('.hd-cal')).toHaveAttribute(
    'data-dragging',
    '',
  )
  await expect(page.locator('.hd-drag')).toBeVisible()
  // 等原来那天的卡片收完，日期格不再移动，再按最终位置选目标格。
  await expect(
    page.locator('.hd-page[data-at="now"] .hd-days'),
  ).not.toHaveAttribute('data-shown', '')
  await expect(
    page.locator('.hd-page[data-at="now"] .hd-days'),
  ).not.toHaveAttribute('data-moving', '')
  return { x, y }
}

async function moveToCell(
  page: Page,
  date: string,
  steps = 8,
): Promise<void> {
  const target = cell(page, date)
  const box = await target.boundingBox()
  if (!box) throw new Error(`找不到日期格：${date}`)
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, {
    steps,
  })
}

/** 停在某一天上直到它展开；万一第一次手势落在收起动画里，再移一次重新挑。 */
async function hoverUntilExpanded(page: Page, date: string): Promise<void> {
  await expect
    .poll(
      async () => {
        if ((await cell(page, date).getAttribute('aria-expanded')) === 'true') {
          return true
        }
        await moveToCell(page, date)
        return false
      },
      { timeout: 6000, intervals: [200, 300, 400] },
    )
    .toBe(true)
}

async function dropAtCell(
  page: Page,
  fromTitle: string,
  toDate: string,
  options: { expand?: boolean } = {},
): Promise<void> {
  await beginDrag(page, fromTitle)
  await moveToCell(page, toDate)
  if (options.expand) {
    await expect(cell(page, toDate)).toHaveAttribute(
      'aria-expanded',
      'true',
      { timeout: 4000 },
    )
    await expect(page.locator('.hd-dayview')).toHaveAttribute(
      'data-date',
      toDate,
    )
  }
  await page.mouse.up()
  if (options.expand) await waitDaySettled(page)
}

function bodyInput(item: CapturedRequest): Record<string, unknown> {
  const body = item.body as { input?: Record<string, unknown> }
  if (!body?.input) throw new Error('PATCH 里没有 input')
  return body.input
}

async function eventByTitle(
  page: Page,
  title: string,
): Promise<Record<string, unknown> | undefined> {
  const { events } = await listAllEvents(page)
  return events.find((item) => item.title === title) as
    | Record<string, unknown>
    | undefined
}

function dayCard(page: Page): Locator {
  return page.locator('.hd-dayview')
}

function listRow(page: Page, title: string): Locator {
  return row(page, title).locator('.hd-row')
}

interface DragPointer {
  down: (x: number, y: number) => Promise<void>
  move: (x: number, y: number) => Promise<void>
  up: () => Promise<void>
  init: () => Promise<void>
}

/**
 * 测试用的手指：WebKit 用真鼠标；Chromium 用合成的触摸 PointerEvent，
 * 松手后按浏览器习惯补一个 click（Playwright 在目标节点被换掉时不一定会发）。
 */
function makeDragPointer(page: Page, useMouse: boolean): DragPointer {
  const pointerId = 41
  let at = { x: 0, y: 0 }
  const down = async (x: number, y: number): Promise<void> => {
    at = { x, y }
    if (useMouse) {
      await page.mouse.move(x, y)
      await page.mouse.down()
      return
    }
    await page.evaluate(
      ({ x: px, y: py, id }) => {
        const target = document.elementFromPoint(px, py) ?? document.body
        target.dispatchEvent(
          new PointerEvent('pointerdown', {
            bubbles: true,
            cancelable: true,
            composed: true,
            pointerId: id,
            pointerType: 'touch',
            isPrimary: true,
            button: 0,
            buttons: 1,
            clientX: px,
            clientY: py,
          }),
        )
      },
      { x, y, id: pointerId },
    )
  }
  const move = async (x: number, y: number): Promise<void> => {
    at = { x, y }
    if (useMouse) {
      await page.mouse.move(x, y, { steps: 2 })
      return
    }
    await page.evaluate(
      ({ x: px, y: py, id }) => {
        const target = document.elementFromPoint(px, py) ?? document.body
        target.dispatchEvent(
          new PointerEvent('pointermove', {
            bubbles: true,
            cancelable: true,
            composed: true,
            pointerId: id,
            pointerType: 'touch',
            isPrimary: true,
            button: 0,
            buttons: 1,
            clientX: px,
            clientY: py,
          }),
        )
      },
      { x, y, id: pointerId },
    )
  }
  const up = async (): Promise<void> => {
    const clicksBefore = await page.evaluate(
      () => (window as unknown as { __dragClicks?: number }).__dragClicks ?? 0,
    )
    if (useMouse) {
      await page.mouse.up()
    } else {
      await page.evaluate(
        ({ x: px, y: py, id }) => {
          const target = document.elementFromPoint(px, py) ?? document.body
          target.dispatchEvent(
            new PointerEvent('pointerup', {
              bubbles: true,
              cancelable: true,
              composed: true,
              pointerId: id,
              pointerType: 'touch',
              isPrimary: true,
              button: 0,
              buttons: 0,
              clientX: px,
              clientY: py,
            }),
          )
        },
        { x: at.x, y: at.y, id: pointerId },
      )
    }
    const clicksAfter = await page.evaluate(
      () => (window as unknown as { __dragClicks?: number }).__dragClicks ?? 0,
    )
    if (clicksAfter === clicksBefore) {
      await page.evaluate(
        ({ x: px, y: py }) => {
          const clickTarget =
            document.elementFromPoint(px, py) ?? document.body
          clickTarget.dispatchEvent(
            new MouseEvent('click', {
              bubbles: true,
              cancelable: true,
              composed: true,
              detail: 1,
              button: 0,
              clientX: px,
              clientY: py,
            }),
          )
        },
        { x: at.x, y: at.y },
      )
    }
  }
  const init = async (): Promise<void> => {
    await page.evaluate(() => {
      ;(window as unknown as { __dragClicks?: number }).__dragClicks = 0
      document.addEventListener(
        'click',
        () => {
          const w = window as unknown as { __dragClicks?: number }
          w.__dragClicks = (w.__dragClicks ?? 0) + 1
        },
        true,
      )
      document.addEventListener(
        'pointerdown',
        (event) => {
          ;(window as unknown as { __dragPid?: number }).__dragPid = (
            event as PointerEvent
          ).pointerId
        },
        true,
      )
    })
  }
  return { down, move, up, init }
}

test('1. 不重复的日程、截止、全天、跨半夜：界面、接口、刷新以后', async ({
  page,
}, testInfo) => {
  await prepareDragUser(page, testInfo, 0)
  await createEvent(page, {
    title: '开会',
    date: '2026-12-24',
    startTime: '09:00',
    endTime: '10:00',
  })
  await createEvent(page, {
    title: '交报告',
    date: '2026-12-24',
    kind: 'deadline',
    startTime: '23:59',
  })
  await createEvent(page, {
    title: '生日',
    date: '2026-12-25',
    allDay: true,
  })
  await createEvent(page, {
    title: '跨年',
    date: '2026-12-31',
    startTime: '22:00',
    endTime: '00:30',
  })
  await gotoCalendar(page)
  const requests = trackRequests(page)

  // 没展开就松手：直接挪过去，卡片不打开。
  await openDay(page, '2026-12-24')
  await dropAtCell(page, '开会', '2026-12-19')
  await expect(bar(page, '2026-12-19', '开会')).toBeVisible()
  await expect(bar(page, '2026-12-24', '开会')).toHaveCount(0)
  await expect(undoToast(page)).toContainText('已挪到 12月19日')
  await expect(undoToast(page)).toContainText('撤销')
  expect(await cell(page, '2026-12-19').getAttribute('aria-expanded')).toBe(
    'false',
  )
  await expect.poll(() => patches(requests).length).toBe(1)
  expect(patches(requests)[0]!.body).toMatchObject({
    scope: 'all',
    occurrenceDate: '2026-12-24',
  })
  expect(bodyInput(patches(requests)[0]!)).toMatchObject({
    title: '开会',
    date: '2026-12-19',
    startTime: '09:00',
    endTime: '10:00',
    kind: 'event',
    allDay: false,
  })

  // 展开以后松手：卡片开着，幽灵那一条正在列表里等着。
  await openDay(page, '2026-12-24')
  await beginDrag(page, '交报告')
  await moveToCell(page, '2026-12-19')
  await expect(cell(page, '2026-12-19')).toHaveAttribute(
    'aria-expanded',
    'true',
    { timeout: 4000 },
  )
  await expect(dayCard(page).locator('[data-ghost]')).toContainText('交报告')
  await page.mouse.up()
  await expect(row(page, '交报告')).toContainText('23:59')
  await expect(row(page, '开会')).toBeVisible()
  await expect.poll(() => patches(requests).length).toBe(2)
  expect(bodyInput(patches(requests)[1]!)).toMatchObject({
    title: '交报告',
    date: '2026-12-19',
    kind: 'deadline',
    startTime: '23:59',
    endTime: null,
  })

  // 全天。
  await closeDay(page, '2026-12-19')
  await openDay(page, '2026-12-25')
  await dropAtCell(page, '生日', '2026-12-26', { expand: true })
  await expect(row(page, '生日')).toContainText('全天')
  await expect.poll(() => patches(requests).length).toBe(3)
  expect(bodyInput(patches(requests)[2]!)).toMatchObject({
    title: '生日',
    date: '2026-12-26',
    allDay: true,
    startTime: null,
    endTime: null,
  })

  // 跨过半夜的整条一起挪，结束时间还是第二天。
  await closeDay(page, '2026-12-26')
  await openDay(page, '2026-12-31')
  await dropAtCell(page, '跨年', '2026-12-30', { expand: true })
  await expect(row(page, '跨年')).toContainText('到第二天 00:30')
  await expect.poll(() => patches(requests).length).toBe(4)
  expect(bodyInput(patches(requests)[3]!)).toMatchObject({
    title: '跨年',
    date: '2026-12-30',
    startTime: '22:00',
    endTime: '00:30',
  })

  // 刷新以后都还在新日子。
  await page.reload()
  await expect(heading(page, '12月')).toBeVisible({ timeout: 15000 })
  await expect(bar(page, '2026-12-19', '开会')).toBeVisible()
  await expect(bar(page, '2026-12-19', '交报告')).toBeVisible()
  await expect(bar(page, '2026-12-26', '生日')).toBeVisible()
  await expect(bar(page, '2026-12-30', '跨年')).toBeVisible()
  await expect(bar(page, '2026-12-24', '开会')).toHaveCount(0)
  await expect(bar(page, '2026-12-25', '生日')).toHaveCount(0)
})

test.describe('2. 重复的四种：挪到本来就有同一条的那天', () => {
  test.describe.configure({ mode: 'serial' })
  test('2a. 重复的每天和每周多选：挪到本来就有同一条的那天', async ({
    page,
  }, testInfo) => {
    await prepareDragUser(page, testInfo, 1)
    await createEvent(page, {
      title: '每天喝水',
      date: '2026-12-20',
      startTime: '08:00',
      endTime: '09:00',
      repeat: { type: 'daily' },
    })
    const weeklyId = await createEvent(page, {
      title: '例会',
      date: '2026-12-21',
      startTime: '09:00',
      endTime: '10:00',
      repeat: {
        type: 'custom',
        n: 1,
        unit: 'week',
        weekdays: ['MO', 'WE'],
        end: { type: 'never' },
      },
    })
    await gotoCalendar(page)
    const requests = trackRequests(page)

    // 每天重复：拖到本来就有同一条的那天，两条都在。
    await openDay(page, '2026-12-24')
    await dropAtCell(page, '每天喝水', '2026-12-22', { expand: true })
    await expect(rowsWithTitle(page, '每天喝水')).toHaveCount(2)
    await expect.poll(() => patches(requests).length).toBe(1)
    expect(patches(requests)[0]!.body).toMatchObject({
      scope: 'one',
      occurrenceDate: '2026-12-24',
    })
    expect(bodyInput(patches(requests)[0]!)).toMatchObject({
      title: '每天喝水',
      date: '2026-12-22',
    })
    let state = await listAllEvents(page)
    const byEvent = state.overrides.filter(
      (item) => item.eventId === patches(requests)[0]!.eventId,
    )
    expect(byEvent).toHaveLength(1)
    expect(byEvent[0]!.occurrenceDate).toBe('2026-12-24')
    expect(byEvent[0]!.patch).toEqual({ date: '2026-12-22' })
    // 别的日子照旧，24 日没有这一条了。
    await closeDay(page, '2026-12-22')
    await expect(bar(page, '2026-12-24', '每天喝水')).toHaveCount(0)
    await expect(bar(page, '2026-12-25', '每天喝水')).toHaveCount(1)

    // 每周多选星期几：只挪点开的这一次，原来的 occurrence_date 不变。
    await openDay(page, '2026-12-23')
    await dropAtCell(page, '例会', '2026-12-19', { expand: true })
    await expect.poll(() => patches(requests).length).toBe(2)
    expect(patches(requests)[1]!.body).toMatchObject({
      scope: 'one',
      occurrenceDate: '2026-12-23',
    })
    expect(bodyInput(patches(requests)[1]!)).toMatchObject({
      title: '例会',
      date: '2026-12-19',
    })
    state = await listAllEvents(page)
    const weeklyOverride = state.overrides.find(
      (item) => item.eventId === weeklyId,
    )!
    expect(weeklyOverride.occurrenceDate).toBe('2026-12-23')
    expect(weeklyOverride.patch).toEqual({ date: '2026-12-19' })
    await closeDay(page, '2026-12-19')
    await expect(bar(page, '2026-12-21', '例会')).toHaveCount(1)
    await expect(bar(page, '2026-12-28', '例会')).toHaveCount(1)

    await page.reload()
    await expect(heading(page, '12月')).toBeVisible({ timeout: 15000 })
    await openDay(page, '2026-12-22')
    await expect(rowsWithTitle(page, '每天喝水')).toHaveCount(2)
    await closeDay(page, '2026-12-22')
    await expect(bar(page, '2026-12-24', '每天喝水')).toHaveCount(0)
    await expect(bar(page, '2026-12-23', '例会')).toHaveCount(0)
  })

  test('2b. 重复的单独改过标题和勾过：挪到本来就有同一条的那天', async ({
    page,
  }, testInfo) => {
    await prepareDragUser(page, testInfo, 1)
    const editedId = await createEvent(page, {
      title: '周会',
      date: '2026-12-01',
      startTime: '14:00',
      endTime: '15:00',
      repeat: { type: 'weekly' },
    })
    const doneId = await createEvent(page, {
      title: '健身',
      date: '2026-12-01',
      startTime: '18:30',
      endTime: '19:30',
      repeat: { type: 'weekly' },
    })
    await patchOccurrenceTitle(page, editedId, '2026-12-15', '周会（改）')
    await completeOccurrence(page, doneId, '2026-12-08', true)
    const before = await listAllEvents(page)
    const doneBefore = before.overrides.find(
      (item) => item.eventId === doneId && item.occurrenceDate === '2026-12-08',
    )!
    expect(doneBefore.completedAt).not.toBeNull()
    await gotoCalendar(page)
    const requests = trackRequests(page)

    // 已经单独改过标题的那一次：patch 里原来的标题还在，只多一个 date。
    await openDay(page, '2026-12-15')
    await dropAtCell(page, '周会（改）', '2026-12-19', { expand: true })
    await expect(row(page, '周会（改）')).toBeVisible()
    await expect.poll(() => patches(requests).length).toBe(1)
    expect(patches(requests)[0]!.body).toMatchObject({
      scope: 'one',
      occurrenceDate: '2026-12-15',
    })
    expect(bodyInput(patches(requests)[0]!)).toMatchObject({
      title: '周会（改）',
      date: '2026-12-19',
    })
    let state = await listAllEvents(page)
    const editedOverride = state.overrides.find(
      (item) => item.eventId === editedId,
    )!
    expect(editedOverride.occurrenceDate).toBe('2026-12-15')
    expect(editedOverride.patch).toEqual({
      title: '周会（改）',
      date: '2026-12-19',
    })

    // 已经勾过的那一次：勾跟着走，完成时刻不变。
    await closeDay(page, '2026-12-19')
    await openDay(page, '2026-12-08')
    await dropAtCell(page, '健身', '2026-12-19', { expand: true })
    await expect(listRow(page, '健身')).toHaveAttribute('data-done', '')
    await expect.poll(() => patches(requests).length).toBe(2)
    expect(patches(requests)[1]!.body).toMatchObject({
      scope: 'one',
      occurrenceDate: '2026-12-08',
    })
    expect(bodyInput(patches(requests)[1]!)).toMatchObject({
      title: '健身',
      date: '2026-12-19',
    })
    state = await listAllEvents(page)
    const doneAfter = state.overrides.find(
      (item) => item.eventId === doneId,
    )!
    expect(doneAfter.occurrenceDate).toBe('2026-12-08')
    expect(doneAfter.patch).toEqual({ date: '2026-12-19' })
    expect(doneAfter.completedAt).toBe(doneBefore.completedAt)

    await page.reload()
    await expect(heading(page, '12月')).toBeVisible({ timeout: 15000 })
    await openDay(page, '2026-12-19')
    await expect(row(page, '周会（改）')).toBeVisible()
    await expect(listRow(page, '健身')).toHaveAttribute('data-done', '')
    await closeDay(page, '2026-12-19')
  })
})

test('3. 挪到以前的日子、没展开就松手、展开时幽灵按时间插进去', async ({
  page,
}, testInfo) => {
  await prepareDragUser(page, testInfo, 2)
  await createEvent(page, {
    title: '早课',
    date: '2026-12-24',
    startTime: '08:00',
    endTime: '09:00',
  })
  await createEvent(page, {
    title: '晚课',
    date: '2026-12-26',
    startTime: '18:00',
    endTime: '19:00',
  })
  await gotoCalendar(page)
  const requests = trackRequests(page)

  await openDay(page, '2026-12-24')
  await beginDrag(page, '早课')
  await moveToCell(page, '2026-12-10')
  // 刚拖出来的头 1.5 秒里，停在别的日子上不展开；这时松手照样挪过去。
  await page.waitForTimeout(900)
  await expect(cell(page, '2026-12-10')).not.toHaveAttribute(
    'aria-expanded',
    'true',
  )
  await page.mouse.up()
  await expect(bar(page, '2026-12-10', '早课')).toBeVisible()
  await expect(bar(page, '2026-12-24', '早课')).toHaveCount(0)
  await expect(cell(page, '2026-12-10')).not.toHaveAttribute(
    'aria-expanded',
    'true',
  )
  await expect.poll(() => patches(requests).length).toBe(1)
  expect(bodyInput(patches(requests)[0]!).date).toBe('2026-12-10')

  await openDay(page, '2026-12-26')
  await beginDrag(page, '晚课')
  await moveToCell(page, '2026-12-19')
  // 19 日本来没有安排，幽灵插进去以后列表不要显示空状态。
  await expect(cell(page, '2026-12-19')).toHaveAttribute(
    'aria-expanded',
    'true',
    { timeout: 4000 },
  )
  await expect(dayCard(page).locator('[data-ghost]')).toContainText('晚课')
  await expect(dayCard(page).getByText('这一天还没有安排')).toHaveCount(0)
  await page.mouse.up()
  await expect(row(page, '晚课')).toBeVisible()
  await expect(cell(page, '2026-12-19').locator('.hd-bar')).toHaveAttribute(
    'data-placed',
    '',
  )
  await expect.poll(() => patches(requests).length).toBe(2)
  expect(bodyInput(patches(requests)[1]!).date).toBe('2026-12-19')

  await page.reload()
  await expect(heading(page, '12月')).toBeVisible({ timeout: 15000 })
  await expect(bar(page, '2026-12-10', '早课')).toBeVisible()
  await expect(bar(page, '2026-12-19', '晚课')).toBeVisible()
})

test('4. 停在边上翻两个月再放下', async ({ page }, testInfo) => {
  await prepareDragUser(page, testInfo, 3)
  await createEvent(page, { title: '翻月', date: '2026-12-24' })
  await gotoCalendar(page)
  const requests = trackRequests(page)
  await openDay(page, '2026-12-24')
  await beginDrag(page, '翻月')
  const cal = await page.locator('.hd-cal').boundingBox()
  if (!cal) throw new Error('找不到月历')
  // 把页面时钟暂停，自己推着翻月：每翻一次要等 700ms，翻完动画 460ms，
  // 下一轮在 950ms 后；推到正好停在 2 月，不靠手快。
  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 100)
  // 先让拿起来后的 380ms 稳定计时走完，再移到边上，下面每一步才对得上。
  await page.clock.runFor(400)
  await page.mouse.move(cal.x + cal.width - 6, cal.y + cal.height / 2)
  await page.clock.runFor(700)
  await page.clock.runFor(600)
  await expect(heading(page, '1月')).toBeVisible({ timeout: 4000 })
  await page.clock.runFor(400)
  await page.clock.runFor(550)
  await expect(
    page.getByRole('heading', { name: '2月', level: 1, exact: true }),
  ).toBeVisible({ timeout: 5000 })
  // 移开边缘，别再往下翻第三个月。
  await page.mouse.move(5, 5, { steps: 2 })
  await page.waitForTimeout(300)
  await expect
    .poll(() =>
      page.locator('.hd-cal .hd-pages').getAttribute('data-moving'),
    )
    .toBeNull()
  await expect(
    page.getByRole('heading', { name: '2月', level: 1, exact: true }),
  ).toBeVisible({ timeout: 2000 })
  await moveToCell(page, '2027-02-10')
  await page.mouse.up()
  await page.clock.resume()
  await expect.poll(() => patches(requests).length).toBe(1)
  expect(bodyInput(patches(requests)[0]!).date).toBe('2027-02-10')
  await expect(bar(page, '2027-02-10', '翻月')).toBeVisible()
  // 回到 12 月，原来的 24 日已经空了。
  await dragMonth(page, 'right')
  await expect(heading(page, '1月')).toBeVisible({ timeout: 5000 })
  await dragMonth(page, 'right')
  await expect(heading(page, '12月')).toBeVisible({ timeout: 5000 })
  await expect(bar(page, '2026-12-24', '翻月')).toHaveCount(0)
  await page.reload()
  await expect(heading(page, '12月')).toBeVisible({ timeout: 15000 })
  await expect(bar(page, '2026-12-24', '翻月')).toHaveCount(0)
  await page.goto('/calendar')
  await expect(heading(page, '12月')).toBeVisible({ timeout: 15000 })
  await dragMonth(page, 'left')
  await expect(heading(page, '1月')).toBeVisible({ timeout: 5000 })
  await dragMonth(page, 'left')
  await expect(
    page.getByRole('heading', { name: '2月', level: 1, exact: true }),
  ).toBeVisible({ timeout: 5000 })
  await expect(bar(page, '2027-02-10', '翻月')).toBeVisible()
})

test.describe('5. 撤销：日期、勾、单次改动还原；又挪一条提示换新的；撤销没存上', () => {
  test.describe.configure({ mode: 'serial' })
  test('5a. 撤销：日期、勾、单次改动还原', async ({ page }, testInfo) => {
    await prepareDragUser(page, testInfo, 4)
    const recurringId = await createEvent(page, {
      title: '周会',
      date: '2026-12-01',
      startTime: '14:00',
      endTime: '15:00',
      repeat: { type: 'weekly' },
    })
    await patchOccurrenceTitle(page, recurringId, '2026-12-15', '单次标题')
    await completeOccurrence(page, recurringId, '2026-12-15', true)
    const before = await listAllEvents(page)
    const overrideBefore = before.overrides.find(
      (item) => item.eventId === recurringId,
    )!
    await gotoCalendar(page)
    const requests = trackRequests(page)

    await openDay(page, '2026-12-15')
    await dropAtCell(page, '单次标题', '2026-12-19', { expand: true })
    await expect(undoToast(page)).toContainText('已挪到 12月19日')
    await expect.poll(() => patches(requests).length).toBe(1)
    await undoToast(page).getByRole('button', { name: '撤销' }).click()
    await expect.poll(() => patches(requests).length).toBe(2)
    expect(bodyInput(patches(requests)[1]!).date).toBe('2026-12-15')
    await expect(bar(page, '2026-12-15', '单次标题')).toBeVisible()
    await expect(bar(page, '2026-12-19', '单次标题')).toHaveCount(0)
    // 撤销请求发出去后服务器还没写完：等到服务器上的单次改动真的还原了再比。
    await expect
      .poll(async () => {
        const afterUndo = await listAllEvents(page)
        const overrideAfter = afterUndo.overrides.find(
          (item) => item.eventId === recurringId,
        )
        return {
          patch: overrideAfter?.patch,
          completedAt: overrideAfter?.completedAt,
        }
      })
      .toEqual({
        patch: overrideBefore.patch,
        completedAt: overrideBefore.completedAt,
      })
    await closeDay(page, '2026-12-19')
    await openDay(page, '2026-12-15')
    await expect(listRow(page, '单次标题')).toHaveAttribute('data-done', '')
    await closeDay(page, '2026-12-15')
  })

  test('5b. 又挪一条提示换新的；撤销只撤最近一次', async ({
    page,
  }, testInfo) => {
    await prepareDragUser(page, testInfo, 4)
    await createEvent(page, { title: '甲', date: '2026-12-24' })
    await createEvent(page, { title: '乙', date: '2026-12-24' })
    await gotoCalendar(page)
    const requests = trackRequests(page)

    // 又挪了一条，提示换成新的；撤销只撤最近一次。
    await openDay(page, '2026-12-24')
    await dropAtCell(page, '甲', '2026-12-19', { expand: true })
    await expect(undoToast(page)).toContainText('已挪到 12月19日')
    await closeDay(page, '2026-12-19')
    await openDay(page, '2026-12-24')
    await dropAtCell(page, '乙', '2026-12-18', { expand: true })
    await expect(undoToast(page)).toContainText('已挪到 12月18日')
    await undoToast(page).getByRole('button', { name: '撤销' }).click()
    await expect.poll(() => patches(requests).length).toBe(3)
    await closeDay(page, '2026-12-18')
    await expect(bar(page, '2026-12-19', '甲')).toBeVisible()
    await expect(bar(page, '2026-12-18', '甲')).toHaveCount(0)
    await expect(bar(page, '2026-12-24', '乙')).toBeVisible()
    await expect(bar(page, '2026-12-18', '乙')).toHaveCount(0)
  })

  test('5c. 撤销没存上留在新日子，刷新后还在', async ({
    page,
  }, testInfo) => {
    await prepareDragUser(page, testInfo, 4)
    await createEvent(page, { title: '甲', date: '2026-12-24' })
    await createEvent(page, { title: '乙', date: '2026-12-24' })
    await gotoCalendar(page)
    const requests = trackRequests(page)

    // 撤销没存上：留在新日子，提示没存上。
    await openDay(page, '2026-12-24')
    await dropAtCell(page, '乙', '2026-12-19', { expand: true })
    await expect.poll(() => patches(requests).length).toBe(1)
    await page.route('**/api/events/*', async (route) => {
      if (route.request().method() === 'PATCH') {
        await route.fulfill({
          status: 500,
          contentType: 'application/json',
          body: '{"error":{"code":"INTERNAL","message":"坏了"}}',
        })
        return
      }
      await route.continue()
    })
    await undoToast(page).getByRole('button', { name: '撤销' }).click()
    await expect(undoToast(page)).toContainText('没存上')
    await expect(row(page, '乙')).toBeVisible()
    await page.unroute('**/api/events/*')
    const state = await listAllEvents(page)
    expect(state.events.find((item) => item.title === '乙')?.date).toBe(
      '2026-12-19',
    )
    await page.reload()
    await expect(heading(page, '12月')).toBeVisible({ timeout: 15000 })
    await expect(bar(page, '2026-12-19', '乙')).toBeVisible()
    await expect(bar(page, '2026-12-24', '甲')).toBeVisible()
  })
})

test('6. 出错：已经删了、日期在别处改过、只是别的变了', async ({
  page,
}, testInfo) => {
  await prepareDragUser(page, testInfo, 5)
  const deletedId = await createEvent(page, {
    title: '会删',
    date: '2026-12-24',
  })
  const movedId = await createEvent(page, {
    title: '会挪',
    date: '2026-12-24',
  })
  const editedId = await createEvent(page, {
    title: '改过',
    date: '2026-12-24',
    startTime: '09:00',
    endTime: '10:00',
  })
  await gotoCalendar(page)
  await openDay(page, '2026-12-24')
  await deleteEventViaApi(page, deletedId)
  await patchEventAllViaApi(page, movedId, {
    title: '别处挪过',
    date: '2026-12-25',
  })
  await patchEventAllViaApi(page, editedId, {
    title: '别处改的标题',
    startTime: '11:00',
    endTime: '12:00',
  })
  const requests = trackRequests(page)

  await dropAtCell(page, '会删', '2026-12-19')
  await expect(page.getByText('这条已经删掉了')).toBeVisible()
  await expect(bar(page, '2026-12-24', '会删')).toHaveCount(0)
  await expect(bar(page, '2026-12-19', '会删')).toHaveCount(0)
  expect(patches(requests)).toHaveLength(0)

  await openDay(page, '2026-12-24')
  await dropAtCell(page, '会挪', '2026-12-19')
  await expect(page.getByText('没存上，已经改回来了')).toBeVisible()
  await expect(bar(page, '2026-12-25', '别处挪过')).toBeVisible()
  await expect(bar(page, '2026-12-19', '会挪')).toHaveCount(0)
  expect(patches(requests)).toHaveLength(0)

  await openDay(page, '2026-12-24')
  await dropAtCell(page, '改过', '2026-12-19', { expand: true })
  await expect.poll(() => patches(requests).length).toBe(1)
  expect(bodyInput(patches(requests)[0]!)).toMatchObject({
    title: '别处改的标题',
    date: '2026-12-19',
    startTime: '11:00',
    endTime: '12:00',
  })
  await expect(row(page, '别处改的标题')).toBeVisible()
  const saved = await eventByTitle(page, '别处改的标题')
  expect(saved).toMatchObject({
    date: '2026-12-19',
    startTime: '11:00',
    endTime: '12:00',
  })
  await page.reload()
  await expect(heading(page, '12月')).toBeVisible({ timeout: 15000 })
  await expect(bar(page, '2026-12-19', '别处改的标题')).toBeVisible()
  await expect(bar(page, '2026-12-24', '会删')).toHaveCount(0)
  await expect(bar(page, '2026-12-25', '别处挪过')).toBeVisible()
})

test('7. 回应丢了核对算成功；真的没存上挪回原来那天；不重复挪', async ({
  page,
}, testInfo) => {
  await prepareDragUser(page, testInfo, 6)
  const lostSavedId = await createEvent(page, {
    title: '丢回应存上',
    date: '2026-12-24',
  })
  await createEvent(page, {
    title: '真没存上',
    date: '2026-12-25',
  })
  await gotoCalendar(page)
  const requests = trackRequests(page)

  await page.route(`**/api/events/${lostSavedId}`, async (route) => {
    if (route.request().method() === 'PATCH') {
      const response = await route.fetch()
      await response.text()
      await route.abort('failed')
      return
    }
    await route.continue()
  })
  await openDay(page, '2026-12-24')
  await dropAtCell(page, '丢回应存上', '2026-12-19', { expand: true })
  await expect(row(page, '丢回应存上')).toBeVisible()
  await expect.poll(() => patches(requests).length).toBe(1)
  await expect(undoToast(page)).toContainText('已挪到 12月19日')
  expect(patches(requests)).toHaveLength(1)
  const saved = await eventByTitle(page, '丢回应存上')
  expect(saved?.date).toBe('2026-12-19')
  await page.unroute(`**/api/events/${lostSavedId}`)
  await page.reload()
  await expect(heading(page, '12月')).toBeVisible({ timeout: 15000 })
  await expect(bar(page, '2026-12-19', '丢回应存上')).toBeVisible()
  await expect(bar(page, '2026-12-24', '丢回应存上')).toHaveCount(0)

  await page.route('**/api/events/*', async (route) => {
    if (route.request().method() === 'PATCH') {
      await route.abort('failed')
      return
    }
    await route.continue()
  })
  await openDay(page, '2026-12-25')
  await dropAtCell(page, '真没存上', '2026-12-19')
  await expect(undoToast(page)).toContainText('没存上，已经改回来了')
  await expect(bar(page, '2026-12-25', '真没存上')).toBeVisible()
  await expect(bar(page, '2026-12-19', '真没存上')).toHaveCount(0)
  await page.unroute('**/api/events/*')
  const unchanged = await eventByTitle(page, '真没存上')
  expect(unchanged?.date).toBe('2026-12-25')
  await page.reload()
  await expect(heading(page, '12月')).toBeVisible({ timeout: 15000 })
  await expect(bar(page, '2026-12-25', '真没存上')).toBeVisible()
})

test('8. 还在存的时候点撤销：等存完再撤，按顺序来', async ({
  page,
}, testInfo) => {
  await prepareDragUser(page, testInfo, 7)
  await createEvent(page, { title: '等存完', date: '2026-12-24' })
  await gotoCalendar(page)
  const requests = trackRequests(page)
  let release = (): void => undefined
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  let first = true
  await page.route('**/api/events/*', async (route) => {
    if (route.request().method() === 'PATCH' && first) {
      first = false
      await gate
    }
    await route.continue()
  })
  await openDay(page, '2026-12-24')
  await dropAtCell(page, '等存完', '2026-12-19', { expand: true })
  await expect(undoToast(page)).toContainText('已挪到 12月19日')
  await expect.poll(() => patches(requests).length).toBe(1)
  await undoToast(page).getByRole('button', { name: '撤销' }).click()
  await expect.poll(() => patches(requests).length).toBe(1)
  await expect(bar(page, '2026-12-19', '等存完')).toBeVisible()
  // 等撤销那一次 PATCH 的回应回来再查服务器，机器慢时不会查早。
  const secondPatch = page.waitForResponse((response) => {
    if (response.request().method() !== 'PATCH') return false
    const body = (response.request().postDataJSON() ?? {}) as {
      input?: { date?: string }
    }
    return body.input?.date === '2026-12-24'
  })
  release()
  const secondResponse = await secondPatch
  expect(secondResponse.ok()).toBe(true)
  await expect.poll(() => patches(requests).length).toBe(2)
  expect(bodyInput(patches(requests)[0]!).date).toBe('2026-12-19')
  expect(bodyInput(patches(requests)[1]!).date).toBe('2026-12-24')
  await page.unroute('**/api/events/*')
  await expect(bar(page, '2026-12-24', '等存完')).toBeVisible()
  await expect(bar(page, '2026-12-19', '等存完')).toHaveCount(0)
  const state = await eventByTitle(page, '等存完')
  expect(state?.date).toBe('2026-12-24')
})

test('9. 不挪的几种：放回原来、日历外、没动、Esc、打断、切后台、断网、翻月回来', async ({
  page,
}, testInfo) => {
  await prepareDragUser(page, testInfo, 8)
  await createEvent(page, { title: '不挪', date: '2026-12-24' })
  await gotoCalendar(page)
  const requests = trackRequests(page)
  await page.evaluate(() => {
    ;(window as unknown as { __clicks?: string[] }).__clicks = []
    document.addEventListener(
      'click',
      (event) => {
        const el = event.target as Element
        ;(window as unknown as { __clicks?: string[] }).__clicks?.push(
          `${el.tagName}.${el.className}`,
        )
      },
      true,
    )
    document.addEventListener(
      'pointerdown',
      (event) => {
        ;(
          window as unknown as { __dragPid?: number }
        ).__dragPid = (event as PointerEvent).pointerId
      },
      true,
    )
  })
  const expectBack = async (): Promise<void> => {
    await expect(heading(page, '12月')).toBeVisible({ timeout: 4000 })
    await expect(cell(page, '2026-12-24')).toHaveAttribute(
      'aria-expanded',
      'true',
    )
    await waitDaySettled(page)
    await expect(dayCard(page)).toHaveAttribute('data-date', '2026-12-24')
    await expect(row(page, '不挪')).toBeVisible()
    expect(patches(requests)).toHaveLength(0)
  }

  // 放回原来那天。
  await openDay(page, '2026-12-24')
  await beginDrag(page, '不挪')
  await moveToCell(page, '2026-12-24')
  await page.mouse.up()
  await expectBack()

  // 日历外面松手。
  await beginDrag(page, '不挪')
  await page.mouse.move(10, 20, { steps: 5 })
  await page.mouse.up()
  await expectBack()

  // 拿起来没动。
  await beginDrag(page, '不挪')
  await page.mouse.up()
  await expectBack()

  // Esc。
  await beginDrag(page, '不挪')
  await moveToCell(page, '2026-12-19')
  await page.keyboard.press('Escape')
  await page.mouse.up()
  await expectBack()

  // pointercancel。
  await beginDrag(page, '不挪')
  await moveToCell(page, '2026-12-19')
  await page.evaluate(() => {
    const pointerId =
      (window as unknown as { __dragPid?: number }).__dragPid ?? 1
    document.dispatchEvent(
      new PointerEvent('pointercancel', {
        pointerId,
        bubbles: true,
        cancelable: true,
      }),
    )
  })
  await page.mouse.up()
  await expectBack()

  // 切后台（visibilitychange hidden）。
  await beginDrag(page, '不挪')
  await moveToCell(page, '2026-12-19')
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => 'hidden',
    })
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await page.mouse.up()
  await expectBack()
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => 'visible',
    })
    document.dispatchEvent(new Event('visibilitychange'))
  })

  // 翻到别的月再取消，回到原来那个月。
  await beginDrag(page, '不挪')
  const cal = await page.locator('.hd-cal').boundingBox()
  if (!cal) throw new Error('找不到月历')
  await page.mouse.move(cal.x + cal.width - 6, cal.y + cal.height / 2)
  await expect(heading(page, '1月')).toBeVisible({ timeout: 4000 })
  await page.keyboard.press('Escape')
  await page.mouse.up()
  await expectBack()

  // 拖着时断网。
  await beginDrag(page, '不挪')
  await moveToCell(page, '2026-12-19')
  await page.context().setOffline(true)
  await expectBack()
  await page.mouse.up()
  await page.context().setOffline(false)
  await page.evaluate(() => window.dispatchEvent(new Event('online')))
})

test('10. 返回键：拖着只取消拖动；放下以后返回次数和点开一天一样', async ({
  page,
}, testInfo) => {
  await prepareDragUser(page, testInfo, 9)
  await createEvent(page, { title: '返回', date: '2026-12-24' })
  await page.goto('/')
  await expect(heading(page, '今天')).toBeVisible({ timeout: 15000 })
  await clickNav(page, '日历')
  await expect(heading(page, '12月')).toBeVisible({ timeout: 15000 })
  const requests = trackRequests(page)

  await openDay(page, '2026-12-24')
  await beginDrag(page, '返回')
  await moveToCell(page, '2026-12-19')
  await page.goBack()
  await expect(page).toHaveURL(/\/calendar$/)
  await expect(cell(page, '2026-12-24')).toHaveAttribute(
    'aria-expanded',
    'true',
  )
  await expect(dayCard(page)).toHaveAttribute('data-date', '2026-12-24')
  expect(patches(requests)).toHaveLength(0)
  await page.goBack()
  await expect(page).toHaveURL(/\/calendar$/)
  await expect(cell(page, '2026-12-24')).toHaveAttribute(
    'aria-expanded',
    'false',
  )
  await waitHistoryBase(page)
  await page.goBack()
  await expect(heading(page, '今天')).toBeVisible({ timeout: 15000 })

  // 和点开一天比较历史记录数：展开着放下，卡片开着。
  await clickNav(page, '日历')
  await expect(heading(page, '12月')).toBeVisible({ timeout: 15000 })
  await openDay(page, '2026-12-24')
  const openLength = await page.evaluate(() => window.history.length)
  await cell(page, '2026-12-24').click()
  await expect(cell(page, '2026-12-24')).toHaveAttribute(
    'aria-expanded',
    'false',
  )
  await openDay(page, '2026-12-24')
  await dropAtCell(page, '返回', '2026-12-19', { expand: true })
  await expect(cell(page, '2026-12-19')).toHaveAttribute(
    'aria-expanded',
    'true',
  )
  const dropLength = await page.evaluate(() => window.history.length)
  expect(dropLength).toBe(openLength)
  await page.goBack()
  await expect(page).toHaveURL(/\/calendar$/)
  await expect(cell(page, '2026-12-19')).toHaveAttribute(
    'aria-expanded',
    'false',
  )
  await waitHistoryBase(page)
  await page.goBack()
  await expect(heading(page, '今天')).toBeVisible({ timeout: 15000 })
})

test('11. 旧手势照旧：左滑、下拉、滚动、翻月、点开改、勾选框；左滑开着拿不起来', async ({
  page,
}, testInfo) => {
  await prepareDragUser(page, testInfo, 10)
  await createEvent(page, {
    title: '左滑',
    date: '2026-12-24',
    startTime: '09:00',
    endTime: '10:00',
  })
  await createEvent(page, {
    title: '勾选',
    date: '2026-12-24',
    startTime: '11:00',
    endTime: '12:00',
  })
  await gotoCalendar(page)
  const requests = trackRequests(page)
  await openDay(page, '2026-12-24')

  // 左滑开着时长按拿不起来。
  const swipe = dayCard(page).locator('.hd-swipe').filter({ hasText: '左滑' })
  await swipeLeftMouse(page, swipe)
  await expect(swipe).toHaveAttribute('data-open', '')
  const swipeBox = await row(page, '左滑').boundingBox()
  if (!swipeBox) throw new Error('找不到左滑的行')
  await page.mouse.move(
    swipeBox.x + swipeBox.width * 0.35,
    swipeBox.y + swipeBox.height / 2,
  )
  await page.mouse.down()
  await page.waitForTimeout(520)
  await expect(page.locator('.hd-cal')).not.toHaveAttribute(
    'data-dragging',
    '',
  )
  await expect(page.locator('.hd-drag')).toHaveCount(0)
  await page.mouse.up()
  expect(patches(requests)).toHaveLength(0)
  await page.reload()
  await expect(heading(page, '12月')).toBeVisible({ timeout: 15000 })
  await openDay(page, '2026-12-24')

  // 点勾选框只勾选，不打开改日程。
  const check = row(page, '勾选').getByRole('checkbox', {
    name: '完成：勾选',
  })
  // 点开的卡片里，隐藏的 .hd-days 被翻月周行撑大了可滚动高度；不让 Playwright
  // 为了点它而滚动这个容器，否则卡片会被滚到上面，后面的下拉会落到视图切换按钮上。
  await check.click({ scroll: 'none' })
  await expect(listRow(page, '勾选')).toHaveAttribute('data-done', '')
  await expect(page.getByRole('dialog', { name: '改日程' })).toHaveCount(0)

  // 点一行打开改日程；滚动、上下滑都不会拿起来。
  const box = await row(page, '左滑').boundingBox()
  if (!box) throw new Error('找不到行')
  await page.mouse.move(box.x + box.width * 0.3, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width * 0.3, box.y + box.height / 2 + 30, {
    steps: 4,
  })
  await page.waitForTimeout(500)
  await expect(page.locator('.hd-cal')).not.toHaveAttribute(
    'data-dragging',
    '',
  )
  await page.mouse.up()
  await row(page, '左滑')
    .getByRole('button', { name: '左滑，点开修改' })
    .click({ scroll: 'none' })
  const sheet = page.getByRole('dialog', { name: '改日程' })
  await waitSheetIn(sheet)
  await sheet.getByRole('button', { name: '取消', exact: true }).click()
  await expect(sheet).toHaveCount(0)

  // 下拉收起。
  const head = dayCard(page).locator('.hd-dayview__head')
  const headBox = await head.boundingBox()
  if (!headBox) throw new Error('找不到日期头')
  await page.mouse.move(
    headBox.x + headBox.width / 2,
    headBox.y + headBox.height / 2,
  )
  await page.mouse.down()
  await page.mouse.move(
    headBox.x + headBox.width / 2,
    headBox.y + headBox.height / 2 + 200,
    { steps: 8 },
  )
  await page.mouse.up()
  await expect(cell(page, '2026-12-24')).toHaveAttribute(
    'aria-expanded',
    'false',
  )
  await expect(
    page.locator('.hd-page[data-at="now"] .hd-days'),
  ).not.toHaveAttribute('data-shown', '')

  // 翻月照旧。
  await dragMonth(page, 'left')
  await expect(heading(page, '1月')).toBeVisible({ timeout: 5000 })
  await expect(page.locator('.hd-cal .hd-pages')).not.toHaveAttribute(
    'data-moving',
  )
  await dragMonth(page, 'right')
  await expect(heading(page, '12月')).toBeVisible({ timeout: 5000 })
  expect(patches(requests)).toHaveLength(0)
})

test('12. 断网不写 data-event 拿不起来；读屏播报；节日装扮能拖；导航上沿窄条不算日历', async ({
  page,
}, testInfo) => {
  await prepareDragUser(page, testInfo, 11)
  await createEvent(page, { title: '装扮', date: '2026-12-24' })
  await createEvent(page, { title: '窄条', date: '2026-12-24' })
  // 打开节日装扮。
  const origin = new URL(page.url()).origin
  const prefs = await page.request.patch(`${origin}/api/prefs`, {
    headers: { origin },
    data: { effects: { festival: true } },
  })
  expect(prefs.ok()).toBe(true)
  await gotoCalendar(page)
  await expect(page.locator('h1 .hd-fest-hat')).toHaveCount(1)
  await expect
    .poll(() => page.locator('.hd-nav .hd-fest-pile').count())
    .toBeGreaterThan(0)
  const requests = trackRequests(page)

  // 节日装扮在时也能拖。
  await openDay(page, '2026-12-24')
  await dropAtCell(page, '装扮', '2026-12-19', { expand: true })
  await expect(bar(page, '2026-12-19', '装扮')).toBeVisible()
  await expect.poll(() => patches(requests).length).toBe(1)
  expect(bodyInput(patches(requests)[0]!).date).toBe('2026-12-19')
  // 读屏用已有的 aria-live 播报。
  await expect(
    page.locator('.hd-zoom__stage > [aria-live="polite"]'),
  ).toHaveText('已挪到 12月19日 周六')

  // 导航上沿那一窄条不算日历里面：在那里松手不挪。
  await closeDay(page, '2026-12-19')
  await openDay(page, '2026-12-24')
  await beginDrag(page, '窄条')
  const navBox = await page.locator('nav.hd-nav').boundingBox()
  if (!navBox) throw new Error('找不到底部导航')
  await page.mouse.move(
    navBox.x + navBox.width / 2,
    navBox.y - 7,
    { steps: 8 },
  )
  await page.mouse.up()
  await expect(cell(page, '2026-12-24')).toHaveAttribute(
    'aria-expanded',
    'true',
  )
  await expect(dayCard(page)).toHaveAttribute('data-date', '2026-12-24')
  await expect(bar(page, '2026-12-19', '窄条')).toHaveCount(0)
  expect(patches(requests)).toHaveLength(1)

  // 断网时不写 data-event，拿不起来。
  await page.context().setOffline(true)
  await expect(row(page, '窄条')).toBeVisible()
  await expect(
    dayCard(page).locator('.hd-dayview__list > [data-event]'),
  ).toHaveCount(0)
  const box = await row(page, '窄条').boundingBox()
  if (!box) throw new Error('找不到行')
  await page.mouse.move(box.x + 40, box.y + box.height / 2)
  await page.mouse.down()
  await page.waitForTimeout(520)
  await expect(page.locator('.hd-cal')).not.toHaveAttribute(
    'data-dragging',
    '',
  )
  await page.mouse.up()
  await page.context().setOffline(false)
  await page.evaluate(() => window.dispatchEvent(new Event('online')))
  expect(patches(requests)).toHaveLength(1)
})

test('13. 320 宽、125% 字号、减少动态效果也能拖', async ({
  page,
}, testInfo) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.setViewportSize({ width: 320, height: 640 })
  await prepareDragUser(page, testInfo, 12)
  await page.evaluate(() => {
    document.documentElement.style.fontSize = '125%'
  })
  await createEvent(page, {
    title: '窄屏长标题要把日期拖过去',
    date: '2026-12-24',
    startTime: '09:00',
    endTime: '10:00',
  })
  await gotoCalendar(page)
  const requests = trackRequests(page)
  await openDay(page, '2026-12-24')
  await dropAtCell(page, '窄屏长标题要把日期拖过去', '2026-12-19', {
    expand: true,
  })
  await expect.poll(() => patches(requests).length).toBe(1)
  expect(bodyInput(patches(requests)[0]!).date).toBe('2026-12-19')
  await expect(
    page
      .locator('.hd-dayview__list > [data-event]')
      .filter({ hasText: '窄屏长标题要把日期拖过去' }),
  ).toBeVisible()
  const metrics = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }))
  expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.clientWidth)
  await page.reload()
  await expect(heading(page, '12月')).toBeVisible({ timeout: 15000 })
  await expect(bar(page, '2026-12-19', '窄屏长标题要把日期拖过去')).toBeVisible()
})

test.describe('14. 拖完马上操作：按顺序来', () => {
  test.describe.configure({ mode: 'serial' })
  test('14a. 拖完马上勾、马上删：排在拖动后面按顺序来', async ({
    page,
  }, testInfo) => {
    await prepareDragUser(page, testInfo, 13)
    const checkId = await createEvent(page, {
      title: '马上勾',
      date: '2026-12-24',
      startTime: '09:00',
      endTime: '10:00',
    })
    const deleteId = await createEvent(page, {
      title: '马上删',
      date: '2026-12-25',
      startTime: '09:00',
      endTime: '10:00',
    })
    await gotoCalendar(page)
    const requests = trackRequests(page)

    // 拖完马上勾：勾排在拖动后面，等拖动存完再用新日子勾。
    let releaseCheck = (): void => undefined
    const checkGate = new Promise<void>((resolve) => {
      releaseCheck = resolve
    })
    let holdCheck = true
    await page.route(`**/api/events/${checkId}`, async (route) => {
      if (route.request().method() === 'PATCH' && holdCheck) {
        holdCheck = false
        await checkGate
      }
      await route.continue()
    })
    await openDay(page, '2026-12-24')
    await dropAtCell(page, '马上勾', '2026-12-19', { expand: true })
    await expect.poll(() => patches(requests).length).toBe(1)
    await row(page, '马上勾')
      .getByRole('checkbox', { name: '完成：马上勾' })
      .click()
    await expect(listRow(page, '马上勾')).toHaveAttribute('data-done', '')
    expect(requests.filter((item) => item.kind === 'completion')).toHaveLength(0)
    releaseCheck()
    await expect.poll(() => patches(requests).length).toBe(1)
    await expect
      .poll(async () => {
        const state = await listAllEvents(page)
        const item = state.events.find((event) => event.title === '马上勾')
        return {
          date: item?.date,
          completed: Boolean(
            (item as Record<string, unknown> | undefined)?.completedAt,
          ),
        }
      })
      .toEqual({ date: '2026-12-19', completed: true })
    await page.unroute(`**/api/events/${checkId}`)

    // 拖完马上删：删除排在拖动后面，先把日子挪过去再删。
    let releaseDelete = (): void => undefined
    const deleteGate = new Promise<void>((resolve) => {
      releaseDelete = resolve
    })
    let holdDelete = true
    await page.route(`**/api/events/${deleteId}`, async (route) => {
      if (route.request().method() === 'PATCH' && holdDelete) {
        holdDelete = false
        await deleteGate
      }
      await route.continue()
    })
    await closeDay(page, '2026-12-19')
    await openDay(page, '2026-12-25')
    await dropAtCell(page, '马上删', '2026-12-20', { expand: true })
    await expect.poll(() => patches(requests).length).toBe(2)
    const swipe = dayCard(page).locator('.hd-swipe').filter({ hasText: '马上删' })
    await swipeLeftMouse(page, swipe)
    await page.waitForTimeout(320)
    await swipe
      .getByRole('button', { name: '删除：马上删', exact: true })
      .click()
    expect(requests.filter((item) => item.kind === 'delete')).toHaveLength(0)
    await expect(row(page, '马上删')).toHaveCount(0)
    releaseDelete()
    await expect
      .poll(async () => (await eventByTitle(page, '马上删')) === undefined)
      .toBe(true)
    await page.unroute(`**/api/events/${deleteId}`)
  })

  test('14b. 拖完马上点开改；同一条连着拖两次按顺序来', async ({
    page,
  }, testInfo) => {
    await prepareDragUser(page, testInfo, 13)
    const editId = await createEvent(page, {
      title: '马上改',
      date: '2026-12-27',
      startTime: '09:00',
      endTime: '10:00',
    })
    const twiceId = await createEvent(page, {
      title: '连拖',
      date: '2026-12-26',
      startTime: '09:00',
      endTime: '10:00',
    })
    await gotoCalendar(page)
    const requests = trackRequests(page)

    // 拖完马上点开改：弹窗取的最新一条排在拖动后面，拿到的是挪到的新日子。
    let releaseEdit = (): void => undefined
    const editGate = new Promise<void>((resolve) => {
      releaseEdit = resolve
    })
    let holdEdit = true
    await page.route(`**/api/events/${editId}`, async (route) => {
      if (route.request().method() === 'PATCH' && holdEdit) {
        holdEdit = false
        await editGate
      }
      await route.continue()
    })
    await openDay(page, '2026-12-27')
    await dropAtCell(page, '马上改', '2026-12-28', { expand: true })
    await expect.poll(() => patches(requests).length).toBe(1)
    await row(page, '马上改')
      .getByRole('button', { name: '马上改，点开修改' })
      .click()
    const sheet = page.getByRole('dialog', { name: '改日程' })
    await waitSheetIn(sheet)
    releaseEdit()
    await expect(sheet.getByLabel('标题', { exact: true })).toHaveValue('马上改')
    await expect(
      sheet
        .locator('.hd-field')
        .filter({ hasText: '日期' })
        .locator('button.hd-input--pick'),
    ).toHaveAccessibleName(/2026年12月28日|12月28日/)
    await sheet.getByLabel('标题', { exact: true }).fill('改好了')
    await sheet.getByRole('button', { name: '保存', exact: true }).click()
    await expect(sheet).toHaveCount(0)
    await expect
      .poll(async () => {
        const item = await eventByTitle(page, '改好了')
        return item?.date
      })
      .toBe('2026-12-28')
    await page.unroute(`**/api/events/${editId}`)

    // 同一条连着拖两次：第一次存完再存第二次，最后在新日子。
    let releaseTwice = (): void => undefined
    const twiceGate = new Promise<void>((resolve) => {
      releaseTwice = resolve
    })
    let holdTwice = true
    await page.route(`**/api/events/${twiceId}`, async (route) => {
      if (route.request().method() === 'PATCH' && holdTwice) {
        holdTwice = false
        await twiceGate
      }
      await route.continue()
    })
    await closeDay(page, '2026-12-28')
    await openDay(page, '2026-12-26')
    await dropAtCell(page, '连拖', '2026-12-19', { expand: true })
    await expect.poll(() => patches(requests).length).toBe(3)
    await dropAtCell(page, '连拖', '2026-12-20', { expand: true })
    await expect.poll(() => patches(requests).length).toBe(3)
    releaseTwice()
    await expect.poll(() => patches(requests).length).toBe(4)
    expect(bodyInput(patches(requests)[2]!).date).toBe('2026-12-19')
    expect(bodyInput(patches(requests)[3]!).date).toBe('2026-12-20')
    await expect
      .poll(async () => (await eventByTitle(page, '连拖'))?.date)
      .toBe('2026-12-20')
    await page.unroute(`**/api/events/${twiceId}`)
  })
})

test('15. 拖着时按系统返回：展开着也只取消拖动，之后返回次数照旧', async ({
  page,
}, testInfo) => {
  await prepareDragUser(page, testInfo, 14)
  await createEvent(page, { title: '返回拖动', date: '2026-12-24' })
  await page.goto('/')
  await expect(heading(page, '今天')).toBeVisible({ timeout: 15000 })
  await clickNav(page, '日历')
  await expect(heading(page, '12月')).toBeVisible({ timeout: 15000 })
  const requests = trackRequests(page)

  await openDay(page, '2026-12-24')
  await beginDrag(page, '返回拖动')
  await moveToCell(page, '2026-12-19')
  await expect(cell(page, '2026-12-19')).toHaveAttribute(
    'aria-expanded',
    'true',
    { timeout: 4000 },
  )
  await expect(dayCard(page)).toHaveAttribute('data-date', '2026-12-19')

  // 拖着时按一次系统返回：只取消拖动，回到原来那天和原来那个月，卡片开着。
  await page.goBack()
  await expect(page).toHaveURL(/\/calendar$/)
  await expect(cell(page, '2026-12-24')).toHaveAttribute(
    'aria-expanded',
    'true',
  )
  await waitDaySettled(page)
  await expect(dayCard(page)).toHaveAttribute('data-date', '2026-12-24')
  await expect(page.locator('.hd-drag')).toHaveCount(0)
  await expect(page.locator('.hd-cal')).not.toHaveAttribute(
    'data-dragging',
    '',
  )
  await page.mouse.up()
  await expect(cell(page, '2026-12-24')).toHaveAttribute(
    'aria-expanded',
    'true',
  )
  expect(patches(requests)).toHaveLength(0)

  // 再按一次收起卡片，再按一次离开日历。
  await page.goBack()
  await expect(cell(page, '2026-12-24')).toHaveAttribute(
    'aria-expanded',
    'false',
  )
  await waitHistoryBase(page)
  await page.goBack()
  await expect(heading(page, '今天')).toBeVisible({ timeout: 15000 })

  // 展开过几次又翻到别的月再按返回：照样只取消拖动，回到原来的 12 月 24 日。
  await clickNav(page, '日历')
  await expect(heading(page, '12月')).toBeVisible({ timeout: 15000 })
  await openDay(page, '2026-12-24')
  await beginDrag(page, '返回拖动')
  await moveToCell(page, '2026-12-19')
  await expect(cell(page, '2026-12-19')).toHaveAttribute(
    'aria-expanded',
    'true',
    { timeout: 4000 },
  )
  await moveToCell(page, '2026-12-22')
  await expect(cell(page, '2026-12-19')).toHaveAttribute(
    'aria-expanded',
    'false',
  )
  await expect(
    page.locator('.hd-page[data-at="now"] .hd-days'),
  ).not.toHaveAttribute('data-shown', '')
  await page.waitForTimeout(420)
  await hoverUntilExpanded(page, '2026-12-20')
  await moveToCell(page, '2026-12-24')
  await expect(cell(page, '2026-12-20')).toHaveAttribute(
    'aria-expanded',
    'false',
  )
  await expect(
    page.locator('.hd-page[data-at="now"] .hd-days'),
  ).not.toHaveAttribute('data-shown', '')
  await page.waitForTimeout(420)
  const cal = await page.locator('.hd-cal').boundingBox()
  if (!cal) throw new Error('找不到月历')
  await page.mouse.move(cal.x + cal.width - 6, cal.y + cal.height / 2, {
    steps: 8,
  })
  await expect(heading(page, '1月')).toBeVisible({ timeout: 5000 })
  await page.goBack()
  await expect(heading(page, '12月')).toBeVisible({ timeout: 5000 })
  await expect(cell(page, '2026-12-24')).toHaveAttribute(
    'aria-expanded',
    'true',
  )
  await waitDaySettled(page)
  await expect(dayCard(page)).toHaveAttribute('data-date', '2026-12-24')
  await expect(page.locator('.hd-drag')).toHaveCount(0)
  await page.mouse.up()
  expect(patches(requests)).toHaveLength(0)
  await page.goBack()
  await expect(cell(page, '2026-12-24')).toHaveAttribute(
    'aria-expanded',
    'false',
  )
  await waitHistoryBase(page)
  await page.goBack()
  await expect(heading(page, '今天')).toBeVisible({ timeout: 15000 })
})

test('16. 同一天有两条同一个安排：拖的是按到的那一次，各种标记和落点都只标它', async ({
  page,
}, testInfo) => {
  await prepareDragUser(page, testInfo, 15)
  const dailyId = await createEvent(page, {
    title: '喝水',
    date: '2026-12-20',
    startTime: '08:00',
    endTime: '09:00',
    repeat: { type: 'daily' },
  })
  await patchOccurrenceTitle(page, dailyId, '2026-12-24', '喝水（改）')
  await gotoCalendar(page)
  const requests = trackRequests(page)

  // 把 24 日改过标题的那次挪到 22 日，22 日就有两条同一个安排了。
  await openDay(page, '2026-12-24')
  await dropAtCell(page, '喝水（改）', '2026-12-22', { expand: true })
  await expect(dayCard(page).locator('.hd-dayview__list > div[data-title]')).toHaveCount(2)
  await expect(dayCard(page).locator('.hd-dayview__list > div[data-placed]')).toHaveCount(1)
  await expect(dayCard(page).locator('.hd-dayview__list > div[data-placed]')).toContainText('喝水（改）')
  await expect(cell(page, '2026-12-22').locator('.hd-bar[data-placed]')).toHaveCount(1)
  await expect(cell(page, '2026-12-22').locator('.hd-bar[data-placed]')).toContainText('喝水（改）')
  await expect.poll(() => patches(requests).length).toBe(1)
  // 等 22 日展开动画停稳，再长按另一条。
  await waitDaySettled(page)

  // 再把改过标题的那一条拖走：变淡、幽灵、小纸片、实际挪走的都只能是它。
  const target = row(page, '喝水（改）')
  await target.scrollIntoViewIfNeeded()
  await page.waitForTimeout(60)
  const box = await target.boundingBox()
  if (!box) throw new Error('找不到改过标题的那一条')
  await page.mouse.move(box.x + Math.min(70, box.width * 0.25), box.y + box.height / 2)
  await page.mouse.down()
  await page.waitForTimeout(520)
  await expect(page.locator('.hd-cal')).toHaveAttribute('data-dragging', '')
  await expect(page.locator('.hd-drag')).toContainText('喝水（改）')
  await expect(dayCard(page).locator('.hd-dayview__list > div[data-lifted]')).toHaveCount(1)
  await expect(dayCard(page).locator('.hd-dayview__list > div[data-lifted]')).toContainText('喝水（改）')
  await expect(cell(page, '2026-12-22').locator('.hd-bar[data-lifted]')).toHaveCount(1)
  await expect(cell(page, '2026-12-22').locator('.hd-bar[data-lifted]')).toContainText('喝水（改）')
  await expect(
    page.locator('.hd-page[data-at="now"] .hd-days'),
  ).not.toHaveAttribute('data-shown', '')
  await expect(
    page.locator('.hd-page[data-at="now"] .hd-days'),
  ).not.toHaveAttribute('data-moving', '')
  await moveToCell(page, '2026-12-19')
  await expect(cell(page, '2026-12-19')).toHaveAttribute('aria-expanded', 'true', {
    timeout: 4000,
  })
  await expect(dayCard(page).locator('[data-ghost]')).toHaveCount(1)
  await expect(dayCard(page).locator('[data-ghost]')).toContainText('喝水（改）')
  await page.mouse.up()
  await expect.poll(() => patches(requests).length).toBe(2)
  expect(patches(requests)[1]!.body).toMatchObject({
    scope: 'one',
    occurrenceDate: '2026-12-24',
  })
  expect(bodyInput(patches(requests)[1]!)).toMatchObject({
    title: '喝水（改）',
    date: '2026-12-19',
  })
  const state = await listAllEvents(page)
  const overrides = state.overrides.filter((item) => item.eventId === dailyId)
  expect(overrides).toHaveLength(1)
  expect(overrides[0]!.occurrenceDate).toBe('2026-12-24')
  expect(overrides[0]!.patch).toEqual({
    title: '喝水（改）',
    date: '2026-12-19',
  })
  // 变淡的月和落点只在 19 日那一条上。
  await expect(cell(page, '2026-12-19').locator('.hd-bar[data-placed]')).toHaveCount(1)
  await expect(cell(page, '2026-12-19').locator('.hd-bar[data-placed]')).toContainText('喝水（改）')
})

test('17. 刚切到月视图就拖着翻月：翻之前先补上前后两个月，翻的过程不是空的', async ({
  page,
}, testInfo) => {
  await prepareDragUser(page, testInfo, 16)
  await createEvent(page, { title: '马上翻月', date: '2026-12-24' })
  await gotoCalendar(page)
  // 先切到列表再切回月：让切视图的墨块停住，前后两个月一直挂不上。
  await page.getByRole('radio', { name: '列表', exact: true }).click()
  await expect(page.getByRole('radio', { name: '列表', exact: true })).toHaveAttribute(
    'data-state',
    'checked',
  )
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
  await page.getByRole('radio', { name: '月', exact: true }).click()
  await expect(page.locator('.hd-ink-drop')).toHaveCount(1)
  await expect(page.locator('.hd-cal .hd-page[data-at]')).toHaveCount(1)

  await openDay(page, '2026-12-24')
  await beginDrag(page, '马上翻月')
  const cal = await page.locator('.hd-cal').boundingBox()
  if (!cal) throw new Error('找不到月历')
  await page.mouse.move(cal.x + cal.width - 6, cal.y + cal.height / 2, {
    steps: 8,
  })
  await expect(page.locator('.hd-cal .hd-pages')).toHaveAttribute(
    'data-moving',
    /.+/,
    { timeout: 4000 },
  )
  await expect(page.locator('.hd-cal .hd-page[data-at]')).toHaveCount(3)
  await expect(page.locator('.hd-cal .hd-page[data-at="next"]')).toBeVisible()
  // 移开边缘，等停稳以后回到 12 月。
  await page.mouse.move(5, 5, { steps: 2 })
  await expect(heading(page, '1月')).toBeVisible({ timeout: 5000 })
  await page.keyboard.press('Escape')
  await page.mouse.up()
  await expect(heading(page, '12月')).toBeVisible({ timeout: 5000 })
  await expect(cell(page, '2026-12-24')).toHaveAttribute(
    'aria-expanded',
    'true',
  )
})

test('18. 拖着时切到别的视图：先取消拖动，切回月视图没有残留', async ({
  page,
}, testInfo) => {
  await prepareDragUser(page, testInfo, 17)
  await createEvent(page, { title: '切视图', date: '2026-12-24' })
  await gotoCalendar(page)
  const requests = trackRequests(page)
  await openDay(page, '2026-12-24')
  await beginDrag(page, '切视图')
  await moveToCell(page, '2026-12-19')
  await expect(cell(page, '2026-12-19')).toHaveAttribute(
    'aria-expanded',
    'true',
    { timeout: 4000 },
  )
  await expect(page.locator('.hd-drag')).toBeVisible()

  // 拖着时另一根手指点到「列表」（这里直接点单选按钮，和点击走同一条路）。
  await page.evaluate(() => {
    const radio = [
      ...document.querySelectorAll<HTMLElement>('[role="radio"]'),
    ].find((item) => item.textContent?.trim() === '列表')
    if (!radio) throw new Error('找不到列表按钮')
    radio.click()
  })
  await expect(page.getByRole('radio', { name: '列表', exact: true })).toHaveAttribute(
    'data-state',
    'checked',
  )
  await expect(page.locator('.hd-agenda')).toBeVisible()
  await expect(page.locator('.hd-page')).toHaveCount(0)
  await page.mouse.up()
  expect(patches(requests)).toHaveLength(0)

  // 切回月视图：没有变淡的行、虚线框、小纸片或拖动层残留。
  await page.getByRole('radio', { name: '月', exact: true }).click()
  await expect(heading(page, '12月')).toBeVisible({ timeout: 15000 })
  await expect(page.locator('.hd-cal')).toBeVisible()
  await page.waitForTimeout(380)
  await expect(page.locator('.hd-drag')).toHaveCount(0)
  await expect(page.locator('.hd-cal')).not.toHaveAttribute(
    'data-dragging',
    '',
  )
  await expect(page.locator('[data-lifted]')).toHaveCount(0)
  await expect(page.locator('[data-ghost]')).toHaveCount(0)
  expect(patches(requests)).toHaveLength(0)
})

test('19. 拖起来以后各种取消再松手：不点开改日程、不勾选、不发请求；返回次数照旧', async ({
  page,
}, testInfo) => {
  await prepareDragUser(page, testInfo, 18)
  await createEvent(page, {
    title: '拖动取消',
    date: '2026-12-24',
    startTime: '09:00',
    endTime: '10:00',
  })
  await createEvent(page, {
    title: '勾选取消',
    date: '2026-12-24',
    startTime: '11:00',
    endTime: '12:00',
  })
  await page.goto('/')
  await expect(heading(page, '今天')).toBeVisible({ timeout: 15000 })
  await clickNav(page, '日历')
  await expect(heading(page, '12月')).toBeVisible({ timeout: 15000 })
  const requests = trackRequests(page)

  const useMouse = testInfo.project.name.includes('webkit')
  const pointer = makeDragPointer(page, useMouse)
  await pointer.init()
  const pointerDown = pointer.down
  const pointerMove = pointer.move
  const pointerUp = pointer.up
  const moveToCellPoint = async (date: string): Promise<void> => {
    const box = await cell(page, date).boundingBox()
    if (!box) throw new Error(`找不到日期格：${date}`)
    await pointerMove(box.x + box.width / 2, box.y + box.height / 2)
  }
  const startDrag = async (title: string): Promise<void> => {
    const target = row(page, title)
    await target.scrollIntoViewIfNeeded()
    await page.waitForTimeout(60)
    const box = await target.boundingBox()
    if (!box) throw new Error(`找不到可以拖的日程：${title}`)
    await pointerDown(
      box.x + Math.min(70, box.width * 0.25),
      box.y + box.height / 2,
    )
    await page.waitForTimeout(520)
    await expect(page.locator('.hd-cal')).toHaveAttribute('data-dragging', '')
    await expect(page.locator('.hd-drag')).toBeVisible()
    await expect(
      page.locator('.hd-page[data-at="now"] .hd-days'),
    ).not.toHaveAttribute('data-shown', '')
    await expect(
      page.locator('.hd-page[data-at="now"] .hd-days'),
    ).not.toHaveAttribute('data-moving', '')
  }
  const expectBackOpen = async (): Promise<void> => {
    await expect(heading(page, '12月')).toBeVisible({ timeout: 4000 })
    await expect(cell(page, '2026-12-24')).toHaveAttribute(
      'aria-expanded',
      'true',
    )
    await waitDaySettled(page)
    await expect(dayCard(page)).toHaveAttribute('data-date', '2026-12-24')
  }
  const expectQuiet = async (): Promise<void> => {
    await page.waitForTimeout(100)
    await expect(page.locator('.hd-sheet')).toHaveCount(0)
    await expect(
      page.locator('.hd-dayview__list > [data-title="勾选取消"]'),
    ).not.toHaveAttribute('data-done', '')
    await expect(page.locator('.hd-drag')).toHaveCount(0)
    await expect(page.locator('.hd-cal')).not.toHaveAttribute(
      'data-dragging',
      '',
    )
    expect(patches(requests)).toHaveLength(0)
  }

  await openDay(page, '2026-12-24')

  // 系统返回：拖到 21 日还没展开就按返回，卡片重新打开以后松手。
  await startDrag('拖动取消')
  await moveToCellPoint('2026-12-21')
  await expect(cell(page, '2026-12-21')).not.toHaveAttribute(
    'aria-expanded',
    'true',
  )
  await page.goBack()
  await expect(page).toHaveURL(/\/calendar$/)
  await expectBackOpen()
  await pointerUp()
  await expectQuiet()
  await expectBackOpen()
  // 再按两次返回正好离开日历。
  await page.goBack()
  await expect(cell(page, '2026-12-24')).toHaveAttribute(
    'aria-expanded',
    'false',
  )
  await waitHistoryBase(page)
  await page.goBack()
  await expect(heading(page, '今天')).toBeVisible({ timeout: 15000 })
  await clickNav(page, '日历')
  await expect(heading(page, '12月')).toBeVisible({ timeout: 15000 })
  await openDay(page, '2026-12-24')

  // Esc。
  await startDrag('拖动取消')
  await moveToCellPoint('2026-12-21')
  await page.keyboard.press('Escape')
  await expectBackOpen()
  await pointerUp()
  await expectQuiet()
  await expectBackOpen()

  // pointercancel（手势被系统取消）。
  await startDrag('拖动取消')
  await moveToCellPoint('2026-12-21')
  await page.evaluate(() => {
    const id =
      (window as unknown as { __dragPid?: number }).__dragPid ?? 1
    document.dispatchEvent(
      new PointerEvent('pointercancel', {
        pointerId: id,
        bubbles: true,
        cancelable: true,
      }),
    )
  })
  await pointerUp()
  await expectQuiet()
  await expectBackOpen()

  // 切后台。
  await startDrag('拖动取消')
  await moveToCellPoint('2026-12-21')
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => 'hidden',
    })
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await expectBackOpen()
  await pointerUp()
  await expectQuiet()
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => 'visible',
    })
    document.dispatchEvent(new Event('visibilitychange'))
  })

  // 断网。
  await startDrag('拖动取消')
  await moveToCellPoint('2026-12-21')
  await page.context().setOffline(true)
  await expectBackOpen()
  await pointerUp()
  await expectQuiet()
  await page.context().setOffline(false)
  await page.evaluate(() => window.dispatchEvent(new Event('online')))
  await expectBackOpen()

  // 放回原处。
  await startDrag('拖动取消')
  await moveToCellPoint('2026-12-24')
  await pointerUp()
  await expectQuiet()
  await expectBackOpen()

  // 翻过月再取消，回到 12 月 24 日。
  await startDrag('拖动取消')
  const cal = await page.locator('.hd-cal').boundingBox()
  if (!cal) throw new Error('找不到月历')
  await pointerMove(cal.x + cal.width - 6, cal.y + cal.height / 2)
  await expect(heading(page, '1月')).toBeVisible({ timeout: 4000 })
  await page.keyboard.press('Escape')
  await expectBackOpen()
  await pointerUp()
  await expectQuiet()
  await expectBackOpen()

  // 正常点一下照样能点开修改。
  await row(page, '拖动取消')
    .getByRole('button', { name: '拖动取消，点开修改' })
    .click()
  const sheet = page.getByRole('dialog', { name: '改日程' })
  await waitSheetIn(sheet)
  await sheet.getByRole('button', { name: '取消', exact: true }).click()
  await expect(sheet).toHaveCount(0)

})

test('20. 放下和反复开关以后：不冒出改日程、不勾选，小纸片不越积越多', async ({
  page,
}, testInfo) => {
  await prepareDragUser(page, testInfo, 19)
  await createEvent(page, {
    title: '勾选取消',
    date: '2026-12-24',
    startTime: '11:00',
    endTime: '12:00',
  })
  await createEvent(page, {
    title: '拖动取消',
    date: '2026-12-24',
    startTime: '09:00',
    endTime: '10:00',
  })
  await gotoCalendar(page)
  const requests = trackRequests(page)
  const pointer = makeDragPointer(
    page,
    testInfo.project.name.includes('webkit'),
  )
  await pointer.init()
  const startDrag = async (title: string): Promise<void> => {
    const target = row(page, title)
    await target.scrollIntoViewIfNeeded()
    await page.waitForTimeout(60)
    const box = await target.boundingBox()
    if (!box) throw new Error(`找不到可以拖的日程：${title}`)
    await pointer.down(
      box.x + Math.min(70, box.width * 0.25),
      box.y + box.height / 2,
    )
    await page.waitForTimeout(520)
    await expect(page.locator('.hd-cal')).toHaveAttribute('data-dragging', '')
    await expect(page.locator('.hd-drag')).toBeVisible()
    await expect(
      page.locator('.hd-page[data-at="now"] .hd-days'),
    ).not.toHaveAttribute('data-shown', '')
    await expect(
      page.locator('.hd-page[data-at="now"] .hd-days'),
    ).not.toHaveAttribute('data-moving', '')
  }
  const moveToCellPoint = async (date: string): Promise<void> => {
    const box = await cell(page, date).boundingBox()
    if (!box) throw new Error(`找不到日期格：${date}`)
    await pointer.move(box.x + box.width / 2, box.y + box.height / 2)
  }

  // 放下（没展开就松手）：照常挪过去，但不冒出改日程、也不勾选。
  await openDay(page, '2026-12-24')
  await startDrag('勾选取消')
  await moveToCellPoint('2026-12-19')
  await pointer.up()
  await page.waitForTimeout(100)
  await expect(page.locator('.hd-sheet')).toHaveCount(0)
  expect(requests.filter((item) => item.kind === 'completion')).toHaveLength(0)
  await expect.poll(() => patches(requests).length).toBe(1)
  expect(bodyInput(patches(requests)[0]!).date).toBe('2026-12-19')

  // 开关 20 次不越积越多：再拖一次只出现一张小纸片，松手就收干净。
  if (
    (await cell(page, '2026-12-24').getAttribute('aria-expanded')) === 'true'
  ) {
    await closeDay(page, '2026-12-24')
  }
  for (let count = 0; count < 20; count += 1) {
    await cell(page, '2026-12-24').evaluate((element) => {
      ;(element as HTMLElement).click()
    })
    await expect(cell(page, '2026-12-24')).toHaveAttribute(
      'aria-expanded',
      'true',
    )
    await cell(page, '2026-12-24').evaluate((element) => {
      ;(element as HTMLElement).click()
    })
    await expect(cell(page, '2026-12-24')).toHaveAttribute(
      'aria-expanded',
      'false',
    )
  }
  await openDay(page, '2026-12-24')
  await startDrag('拖动取消')
  await expect(page.locator('.hd-drag')).toHaveCount(1)
  await pointer.up()
  await expect(page.locator('.hd-drag')).toHaveCount(0)
})

test('21. 拖完放下 100 毫秒内点那天就收起；松手那下不点东西', async ({
  page,
}, testInfo) => {
  await prepareDragUser(page, testInfo, 20)
  await createEvent(page, {
    title: '马上点',
    date: '2026-12-24',
    startTime: '09:00',
    endTime: '10:00',
  })
  await gotoCalendar(page)
  const requests = trackRequests(page)

  await openDay(page, '2026-12-24')
  await beginDrag(page, '马上点')
  await moveToCell(page, '2026-12-19')
  await expect(cell(page, '2026-12-19')).toHaveAttribute(
    'aria-expanded',
    'true',
    { timeout: 4000 },
  )
  await expect(dayCard(page)).toHaveAttribute('data-date', '2026-12-19')
  await expect(dayCard(page).locator('[data-ghost]')).toContainText('马上点')
  const targetBox = await cell(page, '2026-12-19').boundingBox()
  if (!targetBox) throw new Error('找不到 19 日的日期格')
  const x = targetBox.x + targetBox.width / 2
  const y = targetBox.y + targetBox.height / 2

  // 松手放下；松手那一下自己不能点到东西（否则后面再点一下会把它又打开）。
  await page.mouse.up()
  const releasedAt = Date.now()
  // 放下后 100 毫秒内，在 19 日正中间的真实坐标新点一下，那天收起。
  await page.mouse.click(x, y)
  expect(Date.now() - releasedAt).toBeLessThan(100)
  await expect(cell(page, '2026-12-19')).toHaveAttribute(
    'aria-expanded',
    'false',
  )
  await expect(page.locator('.hd-sheet')).toHaveCount(0)
  await expect.poll(() => patches(requests).length).toBe(1)
  expect(bodyInput(patches(requests)[0]!).date).toBe('2026-12-19')
})

test('22. 撤销提示条盖着最下一行时还能把日程拖过去，放完还能撤销', async ({
  page,
}, testInfo) => {
  await prepareDragUser(page, testInfo, 21)
  await createEvent(page, {
    title: '先挪',
    date: '2026-12-24',
    startTime: '09:00',
    endTime: '10:00',
  })
  await createEvent(page, {
    title: '盖住也拖',
    date: '2026-12-24',
    startTime: '11:00',
    endTime: '12:00',
  })
  await gotoCalendar(page)
  const requests = trackRequests(page)

  // 先挪一条，让「撤销」提示条出来。
  await openDay(page, '2026-12-24')
  await dropAtCell(page, '先挪', '2026-12-19')
  await expect(undoToast(page)).toContainText('已挪到 12月19日')
  await expect(undoToast(page).getByRole('button', { name: '撤销' })).toBeVisible()
  await expect.poll(() => patches(requests).length).toBe(1)

  // 提示条还在，长按另一条拖起来以后原日卡收起，最下一行的 31 日露在提示条下面。
  await openDay(page, '2026-12-24')
  await beginDrag(page, '盖住也拖')
  const toastBox = await undoToast(page).boundingBox()
  const target = cell(page, '2026-12-31')
  const targetBox = await target.boundingBox()
  if (!toastBox || !targetBox) throw new Error('找不到提示条或 31 日')
  const x = targetBox.x + targetBox.width / 2
  // 31 日正中间差一点没被盖住，取提示条正中间、31 日里面那一点
  const y = toastBox.y + toastBox.height / 2
  expect(x).toBeGreaterThanOrEqual(toastBox.x)
  expect(x).toBeLessThanOrEqual(toastBox.x + toastBox.width)
  expect(y).toBeGreaterThanOrEqual(toastBox.y)
  expect(y).toBeLessThanOrEqual(toastBox.y + toastBox.height)
  expect(x).toBeGreaterThanOrEqual(targetBox.x)
  expect(x).toBeLessThanOrEqual(targetBox.x + targetBox.width)
  expect(y).toBeGreaterThanOrEqual(targetBox.y)
  expect(y).toBeLessThanOrEqual(targetBox.y + targetBox.height)

  // 拖到被提示条盖住的 31 日：那天展开、能放下。
  await page.mouse.move(x, y, { steps: 8 })
  await expect(target).toHaveAttribute('aria-expanded', 'true', {
    timeout: 4000,
  })
  await expect(dayCard(page)).toHaveAttribute('data-date', '2026-12-31')
  await expect(dayCard(page).locator('[data-ghost]')).toContainText('盖住也拖')
  await expect(undoToast(page)).toContainText('已挪到 12月19日')
  await page.mouse.up()
  await expect.poll(() => patches(requests).length).toBe(2)
  expect(bodyInput(patches(requests)[1]!).date).toBe('2026-12-31')

  // 放下以后提示条还能点「撤销」。
  await expect(undoToast(page)).toContainText('已挪到 12月31日')
  await undoToast(page).getByRole('button', { name: '撤销' }).click()
  await expect.poll(() => patches(requests).length).toBe(3)
  expect(bodyInput(patches(requests)[2]!).date).toBe('2026-12-24')
  await closeDay(page, '2026-12-31')
  await expect(bar(page, '2026-12-24', '盖住也拖')).toBeVisible()
  await expect(bar(page, '2026-12-31', '盖住也拖')).toHaveCount(0)
  await expect(bar(page, '2026-12-19', '先挪')).toBeVisible()
})

test('23. 日程左右、上下拖一下松手，50 毫秒内点那一行能打开；松手带出的点击不算点', async ({
  page,
  browserName,
}) => {
  await prepareMockDragCalendar(page)
  await openDay(page, '2026-12-24')
  const title = '拖后点开'
  await expect(row(page, title)).toBeVisible()
  const sheet = page.getByRole('dialog', { name: '改日程' })
  const pointer = await makeRealPointer(page, browserName)
  await page.evaluate(() => {
    interface TapProbe {
      down: number[]
      up: number[]
      clicks: number
    }
    const probe: TapProbe = { down: [], up: [], clicks: 0 }
    ;(window as unknown as { __tapProbe?: TapProbe }).__tapProbe = probe
    document.addEventListener(
      'pointerdown',
      (event) => {
        if ((event as PointerEvent).isPrimary) probe.down.push(event.timeStamp)
      },
      true,
    )
    document.addEventListener(
      'pointerup',
      (event) => {
        if ((event as PointerEvent).isPrimary) probe.up.push(event.timeStamp)
      },
      true,
    )
    document.addEventListener(
      'click',
      () => {
        probe.clicks += 1
      },
      true,
    )
  })
  const resetProbe = (): Promise<void> =>
    page.evaluate(() => {
      const probe = (
        window as unknown as {
          __tapProbe?: { down: number[]; up: number[]; clicks: number }
        }
      ).__tapProbe
      if (probe) {
        probe.down = []
        probe.up = []
        probe.clicks = 0
      }
    })
  const readProbe = (): Promise<{
    down: number[]
    up: number[]
    clicks: number
  }> =>
    page.evaluate(() => {
      const probe = (
        window as unknown as {
          __tapProbe?: { down: number[]; up: number[]; clicks: number }
        }
      ).__tapProbe
      return probe
        ? { down: [...probe.down], up: [...probe.up], clicks: probe.clicks }
        : { down: [], up: [], clicks: 0 }
    })

  try {
    for (const direction of ['左右', '上下'] as const) {
      // 左右滑一下、上下拉一下，松手那一下带出的点击不能打开改日程。
      const firstBox = await row(page, title).boundingBox()
      if (!firstBox) throw new Error('找不到可以拖的行')
      const x = firstBox.x + firstBox.width * 0.45
      const y = firstBox.y + firstBox.height / 2
      const dx = direction === '左右' ? -12 : 0
      const dy = direction === '上下' ? -12 : 0
      await resetProbe()
      await pointer.drag(x, y, dx, dy)
      await page.waitForTimeout(420)
      await expect(
        sheet,
        `${direction}拖完松手不该弹窗`,
      ).toHaveCount(0)
      const released = await readProbe()
      expect(released.up.length).toBeGreaterThanOrEqual(1)
      if (browserName !== 'chromium') {
        expect(released.clicks).toBeGreaterThanOrEqual(1)
      }

      // 同一次拖动松手后 50 毫秒内，再新点一下那一行，弹窗要出来。
      const box = await row(page, title).boundingBox()
      if (!box) throw new Error('找不到操作后的行')
      const tapX = box.x + box.width * 0.45
      const tapY = box.y + box.height / 2
      await resetProbe()
      await pointer.drag(tapX, tapY, dx, dy)
      await pointer.tap(tapX + dx, tapY + dy)
      await waitSheetIn(sheet)
      const probe = await readProbe()
      expect(probe.down).toHaveLength(2)
      expect(probe.up).toHaveLength(2)
      const gap = probe.down[1]! - probe.up[0]!
      expect(gap, `${direction}松手到再点隔了 ${gap.toFixed(1)}ms`).toBeGreaterThanOrEqual(0)
      expect(gap, `${direction}松手到再点隔了 ${gap.toFixed(1)}ms`).toBeLessThan(50)
      await sheet.getByRole('button', { name: '取消', exact: true }).click()
      await expect(sheet).toHaveCount(0)
      await expect(row(page, title)).toBeVisible()
    }
  } finally {
    await pointer.close()
  }
})
