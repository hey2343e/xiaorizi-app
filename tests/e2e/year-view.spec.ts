/// <reference lib="dom" />
import { expect, test } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'
import {
  clickNav,
  createFakePrefs,
  expectTodayPage,
  mockCalendarApi,
  mockPrefsApi,
  type FakeCalendarEvent,
} from './helpers.ts'
import {
  dialog,
  field,
  fillEventTitle,
  setDateField,
  waitSheetIn,
} from './calendar-edit-helpers.ts'

const TODAY = '2026-12-24'

/** 假的登录、日程、分类接口；数据仍走浏览器里的 route，不连线上。 */
async function mockCalendarAccount(
  page: Page,
  options: { events?: readonly FakeCalendarEvent[] } = {},
): Promise<void> {
  const fake = createFakePrefs({
    theme: { v: 1, marker: 'yellow', base: 'light' },
  })
  await mockPrefsApi(page, fake)
  await mockCalendarApi(page, options)
  await page.route('**/api/period', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: '{"cycles":[],"symptoms":[]}',
    }),
  )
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
}

async function gotoCalendar(
  page: Page,
  options: { events?: readonly FakeCalendarEvent[] } = {},
): Promise<void> {
  await page.clock.install({
    time: new Date('2026-12-24T09:00:00+08:00'),
  })
  await mockCalendarAccount(page, options)
  await page.goto('/calendar')
  await expect(heading(page, '12月')).toBeVisible({ timeout: 15000 })
  await waitZoomSettled(page, 'month')
}

async function gotoCalendarFromHome(
  page: Page,
  options: { events?: readonly FakeCalendarEvent[] } = {},
): Promise<void> {
  await page.clock.install({
    time: new Date('2026-12-24T09:00:00+08:00'),
  })
  await mockCalendarAccount(page, options)
  await page.goto('/')
  await expectTodayPage(page)
  await clickNav(page, '日历')
  await expect(heading(page, '12月')).toBeVisible({ timeout: 15000 })
  await waitZoomSettled(page, 'month')
}

function heading(page: Page, name: string): Locator {
  return page.getByRole('heading', { name, level: 1 })
}

function zoomRoot(page: Page): Locator {
  return page.locator('.hd-zoom')
}

function yearButton(page: Page): Locator {
  return page.getByRole('button', { name: /^看 \d{4} 年的年历$/ })
}

function topAddButton(page: Page): Locator {
  return page.locator('.hd-topbar__tools button[aria-label="添加日程"]')
}

function nowCell(page: Page, date: string): Locator {
  return page
    .locator('.hd-page[data-at="now"]')
    .locator(`.hd-cell[data-date="${date}"]`)
}

async function waitZoomSettled(
  page: Page,
  view: 'year' | 'month',
): Promise<void> {
  await expect
    .poll(() =>
      zoomRoot(page).evaluate((element) => ({
        view: element.getAttribute('data-view'),
        near: element.getAttribute('data-near'),
        zooming: element.hasAttribute('data-zooming'),
      })),
    )
    .toEqual({ view, near: view, zooming: false })
}

async function waitPagerSettled(page: Page): Promise<void> {
  await expect
    .poll(
      () => page.locator('.hd-cal .hd-pages').getAttribute('data-moving'),
      { timeout: 5000 },
    )
    .toBeNull()
}

/** 逐帧记下点「今天」这段时间里翻页和缩放谁在动，用来区分相邻月份和隔两个月的走法。 */
async function startTodayPathProbe(page: Page): Promise<void> {
  await page.evaluate(() => {
    const state = {
      moving: false,
      zooming: false,
      nearYear: false,
      viewYear: false,
    }
    ;(
      window as unknown as { __todayPath?: typeof state }
    ).__todayPath = state
    const tick = (): void => {
      const pages = document.querySelector('.hd-cal .hd-pages')
      const root = document.querySelector('.hd-zoom')
      if (pages?.hasAttribute('data-moving')) state.moving = true
      if (root?.hasAttribute('data-zooming')) state.zooming = true
      if (root?.getAttribute('data-near') === 'year') state.nearYear = true
      if (root?.getAttribute('data-view') === 'year') state.viewYear = true
      raf = requestAnimationFrame(tick)
    }
    let raf = requestAnimationFrame(tick)
    ;(
      window as unknown as { __todayPathStop?: () => void }
    ).__todayPathStop = () => cancelAnimationFrame(raf)
  })
}

async function readTodayPathProbe(
  page: Page,
): Promise<{
  moving: boolean
  zooming: boolean
  nearYear: boolean
  viewYear: boolean
}> {
  return page.evaluate(() => {
    ;(
      window as unknown as { __todayPathStop?: () => void }
    ).__todayPathStop?.()
    return (
      (window as unknown as {
        __todayPath?: {
          moving: boolean
          zooming: boolean
          nearYear: boolean
          viewYear: boolean
        }
      }).__todayPath ?? {
        moving: false,
        zooming: false,
        nearYear: false,
        viewYear: false,
      }
    )
  })
}

async function enterYear(page: Page, expectedYear = 2026): Promise<void> {
  await yearButton(page).click()
  await expect(heading(page, `${expectedYear}年`)).toBeVisible({
    timeout: 5000,
  })
  await waitZoomSettled(page, 'year')
}

/** 拦住页面空闲时建年历，用来验证一打开就立刻操作也能正常进年历。 */
async function installHeldIdle(page: Page): Promise<void> {
  await page.addInitScript(() => {
    window.requestIdleCallback = ((
      callback: IdleRequestCallback,
    ): number => {
      ;(
        window as unknown as { __heldIdle?: IdleRequestCallback[] }
      ).__heldIdle ??= []
      ;(
        window as unknown as { __heldIdle: IdleRequestCallback[] }
      ).__heldIdle.push(callback)
      return 1
    }) as typeof window.requestIdleCallback
    window.cancelIdleCallback = (() => undefined) as typeof window.cancelIdleCallback
  })
}

/** 在页面里对某个小月历发两指事件；撑开或合拢在返回的钩子里继续操作。 */
async function pinchMini(
  page: Page,
  ym: string,
  startHalf: number,
  endHalf: number,
): Promise<void> {
  const mini = page.locator(`.hd-mini[data-ym="${ym}"]`)
  await mini.scrollIntoViewIfNeeded()
  await page.waitForTimeout(100)
  const box = await mini.locator('canvas').boundingBox()
  if (!box) throw new Error(`找不到 ${ym} 小月历`)
  const cx = box.x + box.width / 2
  const cy = box.y + box.height / 2
  await page.evaluate(
    ({ cx, cy, startHalf, endHalf }) => {
      const target = document.elementFromPoint(cx, cy)
      if (!target) throw new Error('找不到小月历')
      const fire = (
        type: string,
        id: number,
        x: number,
        y: number,
        primary: boolean,
      ): void => {
        target.dispatchEvent(
          new PointerEvent(type, {
            bubbles: true,
            cancelable: true,
            pointerId: id,
            pointerType: 'touch',
            isPrimary: primary,
            clientX: x,
            clientY: y,
            button: 0,
            buttons: type === 'pointerup' ? 0 : 1,
          }),
        )
      }
      const held = window as unknown as {
        __pinch?: {
          spread: () => void
          release: () => void
        }
      }
      fire('pointerdown', 1, cx - startHalf, cy, true)
      fire('pointerdown', 2, cx + startHalf, cy, false)
      held.__pinch = {
        spread: () => {
          fire('pointermove', 1, cx - endHalf, cy, true)
          fire('pointermove', 2, cx + endHalf, cy, false)
        },
        release: () => {
          fire('pointerup', 1, cx - endHalf, cy, true)
          fire('pointerup', 2, cx + endHalf, cy, false)
        },
      }
    },
    { cx, cy, startHalf, endHalf },
  )
}

async function nextFrames(page: Page): Promise<void> {
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        requestAnimationFrame(() => {
          requestAnimationFrame(() => resolve())
        })
      }),
  )
}

async function guardPos(page: Page): Promise<number | null> {
  return page.evaluate(() => {
    const state: unknown = window.history.state
    if (state === null || typeof state !== 'object') return null
    const value = (state as Record<string, unknown>).__hdBackGuard
    return typeof value === 'number' ? value : null
  })
}

async function dragHorizontal(
  page: Page,
  target: Locator,
  direction: 'left' | 'right',
): Promise<void> {
  const box = await target.boundingBox()
  if (!box) throw new Error('找不到可以滑动的月历')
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

async function holidayPixelCount(
  page: Page,
  ym: string,
  day: number,
  hex?: string,
): Promise<number> {
  const [yearText, monthText] = ym.split('-')
  const year = Number(yearText)
  const month = Number(monthText)
  return page.evaluate(
    ({ year, month, ym, day, hex }) => {
      const button = document.querySelector<HTMLButtonElement>(
        `.hd-zoom .hd-mini[data-ym="${ym}"]`,
      )
      const canvas = button?.querySelector('canvas')
      if (!canvas || !button) return -1
      const width = canvas.clientWidth
      const height = canvas.clientHeight
      if (!width || !height || !canvas.width) return -1
      const raw =
        hex ??
        getComputedStyle(canvas).getPropertyValue('--hl-green').trim()
      const match = /^#([0-9a-f]{6})$/i.exec(raw)
      if (!match) return -2
      const value = Number.parseInt(match[1] ?? '', 16)
      const targetR = (value >> 16) & 255
      const targetG = (value >> 8) & 255
      const targetB = value & 255
      const rem = Number.parseFloat(
        getComputedStyle(document.documentElement).fontSize,
      )
      const cell = width / 7
      const row = 0.906 * rem
      const lead =
        (new Date(Date.UTC(year, month - 1, 1)).getUTCDay() + 6) % 7
      const x = (((day + lead - 1) % 7) + 0.5) * cell
      const y = (Math.floor((day + lead - 1) / 7) + 0.5) * row + 1
      const context = canvas.getContext('2d')
      if (!context) return -3
      const sx = canvas.width / width
      const sy = canvas.height / height
      const x0 = Math.max(0, Math.floor((x - cell / 2) * sx))
      const x1 = Math.min(canvas.width, Math.ceil((x + cell / 2) * sx))
      const y0 = Math.max(0, Math.floor((y - row / 2) * sy))
      const y1 = Math.min(canvas.height, Math.ceil((y + row / 2) * sy))
      const data = context.getImageData(x0, y0, x1 - x0, y1 - y0).data
      let count = 0
      for (let index = 0; index < data.length; index += 4) {
        if ((data[index + 3] ?? 0) < 120) continue
        if (
          Math.abs((data[index] ?? 0) - targetR) <= 30 &&
          Math.abs((data[index + 1] ?? 0) - targetG) <= 30 &&
          Math.abs((data[index + 2] ?? 0) - targetB) <= 30
        ) {
          count += 1
        }
      }
      return count
    },
    { year, month, ym, day, hex },
  )
}

async function canvasChecksum(page: Page, ym: string): Promise<string> {
  return page.evaluate((value) => {
    const canvas = document.querySelector<HTMLCanvasElement>(
      `.hd-zoom .hd-mini[data-ym="${value}"] canvas`,
    )
    const context = canvas?.getContext('2d')
    if (!canvas || !context) return ''
    const data = context.getImageData(
      0,
      0,
      canvas.width,
      canvas.height,
    ).data
    let sum = 0
    for (let index = 0; index < data.length; index += 4) {
      sum =
        (sum +
          (data[index] ?? 0) +
          (data[index + 1] ?? 0) * 3 +
          (data[index + 2] ?? 0) * 7 +
          (data[index + 3] ?? 0) * 11) %
        1_000_000_007
    }
    return `${canvas.width}x${canvas.height}:${sum}`
  }, ym)
}

async function drawnMiniCount(page: Page): Promise<number> {
  return page.evaluate(
    () =>
      [...document.querySelectorAll<HTMLCanvasElement>('.hd-mini canvas')].filter(
        (canvas) => canvas.width !== 300 || canvas.height !== 150,
      ).length,
  )
}

interface MiniDrawProbeState {
  fillText: number
  widthSets: number
  heightSets: number
}

/** 数小月历画布被画笔写了多少次、宽高被设了多少次。 */
async function installMiniDrawProbe(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const state: MiniDrawProbeState = {
      fillText: 0,
      widthSets: 0,
      heightSets: 0,
    }
    ;(window as unknown as { __miniDrawProbe?: MiniDrawProbeState }).__miniDrawProbe =
      state
    const proto = window.CanvasRenderingContext2D.prototype
    const fillText = proto.fillText
    proto.fillText = function (
      this: CanvasRenderingContext2D,
      ...args: Parameters<CanvasRenderingContext2D['fillText']>
    ): void {
      if (this.canvas.closest('.hd-mini')) state.fillText += 1
      fillText.apply(this, args)
    } as typeof proto.fillText
    for (const key of ['width', 'height'] as const) {
      const descriptor = Object.getOwnPropertyDescriptor(
        HTMLCanvasElement.prototype,
        key,
      )
      if (!descriptor?.get || !descriptor.set) continue
      const get = descriptor.get
      const set = descriptor.set
      Object.defineProperty(HTMLCanvasElement.prototype, key, {
        configurable: descriptor.configurable,
        enumerable: descriptor.enumerable,
        get(): number {
          return get.call(this) as number
        },
        set(value: number): void {
          if ((this as HTMLCanvasElement).closest('.hd-mini')) {
            if (key === 'width') state.widthSets += 1
            else state.heightSets += 1
          }
          set.call(this, value)
        },
      })
    }
  })
}

async function readMiniDrawProbe(page: Page): Promise<MiniDrawProbeState> {
  return page.evaluate(() => {
    const state = (
      window as unknown as { __miniDrawProbe?: MiniDrawProbeState }
    ).__miniDrawProbe
    if (!state) throw new Error('没有安装画布探针')
    return { ...state }
  })
}

async function resetMiniDrawProbe(page: Page): Promise<void> {
  await page.evaluate(() => {
    const state = (
      window as unknown as { __miniDrawProbe?: MiniDrawProbeState }
    ).__miniDrawProbe
    if (!state) throw new Error('没有安装画布探针')
    state.fillText = 0
    state.widthSets = 0
    state.heightSets = 0
  })
}

async function waitMiniDrawsQuiet(page: Page): Promise<void> {
  let last = await readMiniDrawProbe(page)
  await expect
    .poll(async () => {
      await nextFrames(page)
      const now = await readMiniDrawProbe(page)
      const same =
        now.fillText === last.fillText &&
        now.widthSets === last.widthSets &&
        now.heightSets === last.heightSets
      last = now
      return same
    })
    .toBe(true)
}

/** 等今天那年和前后各一年（36 个）都在空闲时画好。 */
async function waitPreparedMiniMonths(page: Page): Promise<void> {
  await expect
    .poll(() =>
      page.evaluate(() => {
        const byYear: Record<string, number> = {}
        for (const mini of document.querySelectorAll<HTMLElement>(
          '.hd-mini',
        )) {
          const canvas = mini.querySelector('canvas')
          if (!canvas || (canvas.width === 300 && canvas.height === 150)) {
            continue
          }
          const year = (mini.dataset.ym ?? '').split('-')[0] ?? ''
          byYear[year] = (byYear[year] ?? 0) + 1
        }
        return byYear
      }),
    )
    .toEqual({ '2025': 12, '2026': 12, '2027': 12 })
}

async function drawnMiniCountInYear(page: Page, year: number): Promise<number> {
  return page.evaluate((target) => {
    return [
      ...document.querySelectorAll<HTMLElement>(
        `.hd-mini[data-ym^="${target}-"]`,
      ),
    ].filter((mini) => {
      const canvas = mini.querySelector('canvas')
      return canvas !== null && (canvas.width !== 300 || canvas.height !== 150)
    }).length
  }, year)
}

interface ZoomAuditState {
  frames: number
  badVars: string[]
  hiddenFarFrames: number
  hiddenAnyFrames: number
  running: boolean
  raf: number
}

interface ZoomAuditResult {
  frames: number
  badVars: string[]
  hiddenFarFrames: number
  hiddenAnyFrames: number
}

/** 逐帧盯着缩放：根上不能写 --hd- 变量，屏幕外的 2036 年要藏着。 */
async function startZoomAudit(page: Page): Promise<void> {
  await page.evaluate(() => {
    const state: ZoomAuditState = {
      frames: 0,
      badVars: [],
      hiddenFarFrames: 0,
      hiddenAnyFrames: 0,
      running: true,
      raf: 0,
    }
    ;(window as unknown as { __zoomAudit?: ZoomAuditState }).__zoomAudit =
      state
    const tick = (): void => {
      if (!state.running) return
      const root = document.querySelector<HTMLElement>('.hd-zoom')
      if (root?.hasAttribute('data-zooming')) {
        state.frames += 1
        for (const name of root.style) {
          if (name.startsWith('--hd-')) state.badVars.push(name)
        }
        const far = root.querySelector<HTMLElement>(
          '.hd-year > section[aria-label="2036年"]',
        )
        if (far && getComputedStyle(far).visibility === 'hidden') {
          state.hiddenFarFrames += 1
        }
        const hidden = [
          ...root.querySelectorAll<HTMLElement>('.hd-year > section'),
        ].filter(
          (section) => getComputedStyle(section).visibility === 'hidden',
        )
        if (hidden.length > 0) state.hiddenAnyFrames += 1
      }
      state.raf = requestAnimationFrame(tick)
    }
    state.raf = requestAnimationFrame(tick)
  })
}

async function stopZoomAudit(page: Page): Promise<ZoomAuditResult> {
  return page.evaluate(() => {
    const state = (
      window as unknown as { __zoomAudit?: ZoomAuditState }
    ).__zoomAudit
    if (!state) throw new Error('没有安装缩放探针')
    state.running = false
    cancelAnimationFrame(state.raf)
    return {
      frames: state.frames,
      badVars: [...state.badVars],
      hiddenFarFrames: state.hiddenFarFrames,
      hiddenAnyFrames: state.hiddenAnyFrames,
    }
  })
}

function expectZoomAudit(result: ZoomAuditResult): void {
  expect(result.badVars).toEqual([])
  expect(result.frames).toBeGreaterThan(0)
  expect(result.hiddenFarFrames).toBe(result.frames)
  expect(result.hiddenAnyFrames).toBe(result.frames)
}

async function expectZoomSettledClean(
  page: Page,
  view: 'year' | 'month',
): Promise<void> {
  const left = await page.evaluate(() => {
    const root = document.querySelector<HTMLElement>('.hd-zoom')
    if (!root) throw new Error('找不到缩放根')
    const vars: string[] = []
    for (const name of root.style) {
      if (name.startsWith('--hd-')) vars.push(name)
    }
    const all = [
      ...root.querySelectorAll<HTMLElement>(
        '.hd-topbar__titles, .hd-zoom__month, .hd-weekhead, .hd-days, .hd-mini, .hd-year, .hd-year__title',
      ),
    ]
    const leftovers = all.filter(
      (el) => el.style.opacity !== '' || el.style.transform !== '',
    ).length
    const faded = [
      ...root.querySelectorAll<HTMLElement>(
        '.hd-topbar__titles, .hd-zoom__month, .hd-weekhead, .hd-days, .hd-mini',
      ),
    ].filter((el) => getComputedStyle(el).opacity !== '1').length
    const sections = [
      ...root.querySelectorAll<HTMLElement>('.hd-year > section'),
    ]
    const hiddenInline = sections.filter(
      (section) => section.style.visibility !== '',
    ).length
    const hiddenComputed = sections.filter(
      (section) => getComputedStyle(section).visibility === 'hidden',
    ).length
    return { vars, leftovers, faded, hiddenInline, hiddenComputed }
  })
  expect(left.vars).toEqual([])
  expect(left.leftovers).toBe(0)
  expect(left.faded).toBe(0)
  expect(left.hiddenInline).toBe(0)
  if (view === 'year') expect(left.hiddenComputed).toBe(0)
}

interface IdleQueueState {
  next: number
  items: Map<number, IdleRequestCallback>
  run: (remaining: number) => boolean
  size: () => number
}

/** 把 requestIdleCallback 换成手动一条一条放行，用来停在准备到一半的地方。 */
async function installIdleStepper(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const state: IdleQueueState = {
      next: 1,
      items: new Map<number, IdleRequestCallback>(),
      run(remaining: number): boolean {
        const first = state.items.entries().next()
        if (!first.value) return false
        const [id, callback] = first.value
        state.items.delete(id)
        callback({
          didTimeout: false,
          timeRemaining: () => remaining,
        })
        return true
      },
      size(): number {
        return state.items.size
      },
    }
    ;(
      window as unknown as { __idleQueue?: IdleQueueState }
    ).__idleQueue = state
    window.requestIdleCallback = ((callback: IdleRequestCallback): number => {
      // 提前准备小花图集的空闲任务不算年历自己的任务；测试里跳过它。
      if (
        Function.prototype.toString
          .call(callback)
          .includes('cutOne')
      ) {
        return -1
      }
      const id = state.next
      state.next += 1
      state.items.set(id, callback)
      return id
    }) as typeof window.requestIdleCallback
    window.cancelIdleCallback = ((id: number): void => {
      state.items.delete(id)
    }) as typeof window.cancelIdleCallback
  })
}

async function idleQueueSize(page: Page): Promise<number> {
  return page.evaluate(() => {
    const state = (
      window as unknown as { __idleQueue?: IdleQueueState }
    ).__idleQueue
    if (!state) throw new Error('没有安装空闲队列')
    return state.size()
  })
}

async function runIdleOnce(page: Page, remaining: number): Promise<boolean> {
  return page.evaluate((value) => {
    const state = (
      window as unknown as { __idleQueue?: IdleQueueState }
    ).__idleQueue
    if (!state) throw new Error('没有安装空闲队列')
    return state.run(value)
  }, remaining)
}

interface FiberLike {
  memoizedProps?: unknown
  memoizedState?: unknown
  stateNode?: unknown
  alternate?: FiberLike | null
  return?: FiberLike | null
  child?: FiberLike | null
  sibling?: FiberLike | null
}

function readYearViewHooksScript(): void {
  // 在页面里执行：找到 .hd-year 所属的 YearView 组件 fiber，记下它的 hooks 链表头
  const el = document.querySelector<HTMLElement>('.hd-year')
  if (!el) throw new Error('找不到年历')
  const key = Object.keys(el).find((name) =>
    name.startsWith('__reactFiber$'),
  )
  if (!key) throw new Error('找不到 React fiber')
  // DOM 节点上记的是第一次挂载时的 fiber；更新后会换成 alternate。
  // 沿着 return 走到 HostRoot，再按 FiberRoot.current 认出真正在用的那一份。
  const node = (el as unknown as Record<string, FiberLike | undefined>)[key]
  let top = node
  while (top?.return) top = top.return
  const root = (top?.stateNode ?? null) as { current?: FiberLike } | null
  const stack: FiberLike[] = root?.current ? [root.current] : []
  let fiber: FiberLike | null = null
  while (stack.length > 0) {
    const current = stack.pop()
    if (!current) continue
    const props = current.memoizedProps
    if (
      props &&
      typeof props === 'object' &&
      'year' in props &&
      'today' in props &&
      'inYear' in props &&
      'active' in props
    ) {
      fiber = current
      break
    }
    if (current.sibling) stack.push(current.sibling)
    if (current.child) stack.push(current.child)
  }
  if (!fiber) throw new Error('找不到 YearView fiber')
  ;(
    window as unknown as { __yearViewHooks?: unknown }
  ).__yearViewHooks = fiber.memoizedState
}

async function captureYearViewHooks(page: Page): Promise<void> {
  await page.evaluate(readYearViewHooksScript)
}

async function yearViewDidNotRender(page: Page): Promise<boolean> {
  return page.evaluate(() => {
    const el = document.querySelector<HTMLElement>('.hd-year')
    if (!el) return false
    const key = Object.keys(el).find((name) =>
      name.startsWith('__reactFiber$'),
    )
    if (!key) return false
    const node = (el as unknown as Record<string, FiberLike | undefined>)[key]
    let top = node
    while (top?.return) top = top.return
    const root = (top?.stateNode ?? null) as { current?: FiberLike } | null
    const stack: FiberLike[] = root?.current ? [root.current] : []
    let fiber: FiberLike | null = null
    while (stack.length > 0) {
      const current = stack.pop()
      if (!current) continue
      const props = current.memoizedProps
      if (
        props &&
        typeof props === 'object' &&
        'year' in props &&
        'today' in props &&
        'inYear' in props &&
        'active' in props
      ) {
        fiber = current
        break
      }
      if (current.sibling) stack.push(current.sibling)
      if (current.child) stack.push(current.child)
    }
    if (!fiber) return false
    return (
      fiber.memoizedState ===
      (window as unknown as { __yearViewHooks?: unknown }).__yearViewHooks
    )
  })
}

/** 年历组件现在是不是醒着（active）。 */
async function yearViewActive(page: Page): Promise<boolean> {
  return page.evaluate(() => {
    const el = document.querySelector<HTMLElement>('.hd-year')
    if (!el) return false
    const key = Object.keys(el).find((name) =>
      name.startsWith('__reactFiber$'),
    )
    if (!key) return false
    const node = (el as unknown as Record<string, FiberLike | undefined>)[key]
    let top = node
    while (top?.return) top = top.return
    const root = (top?.stateNode ?? null) as { current?: FiberLike } | null
    const stack: FiberLike[] = root?.current ? [root.current] : []
    let active = false
    while (stack.length > 0) {
      const current = stack.pop()
      if (!current) continue
      const props = current.memoizedProps
      if (
        props &&
        typeof props === 'object' &&
        'year' in props &&
        'today' in props &&
        'inYear' in props &&
        'active' in props
      ) {
        active = (props as { active?: boolean }).active === true
        break
      }
      if (current.sibling) stack.push(current.sibling)
      if (current.child) stack.push(current.child)
    }
    return active
  })
}

async function miniCenter(
  page: Page,
  ym: string,
): Promise<{ x: number; y: number }> {
  const mini = page.locator(`.hd-mini[data-ym="${ym}"]`)
  await mini.scrollIntoViewIfNeeded()
  await page.waitForTimeout(100)
  const box = await mini.locator('canvas').boundingBox()
  if (!box) throw new Error(`找不到 ${ym} 小月历`)
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
}

/** 两指按在小月历上，只松开一根手指；另一根的松手事件故意不发。 */
async function touchMiniTwoDownOneUp(page: Page, ym: string): Promise<void> {
  const { x, y } = await miniCenter(page, ym)
  await page.evaluate(
    ({ x, y }) => {
      const target = document.elementFromPoint(x, y)
      if (!target) throw new Error('找不到小月历')
      const fire = (
        type: string,
        id: number,
        px: number,
        py: number,
        primary: boolean,
      ): void => {
        target.dispatchEvent(
          new PointerEvent(type, {
            bubbles: true,
            cancelable: true,
            pointerId: id,
            pointerType: 'touch',
            isPrimary: primary,
            clientX: px,
            clientY: py,
            button: 0,
            buttons: type === 'pointerup' ? 0 : 1,
          }),
        )
      }
      fire('pointerdown', 1, x - 20, y, true)
      fire('pointerdown', 2, x + 20, y, false)
      fire('pointerup', 2, x + 20, y, false)
    },
    { x, y },
  )
}

/** 单指在小月历上按一下再松开（不触发 click）。 */
async function touchMiniSinglePress(page: Page, ym: string): Promise<void> {
  const { x, y } = await miniCenter(page, ym)
  await page.evaluate(
    ({ x, y }) => {
      const target = document.elementFromPoint(x, y)
      if (!target) throw new Error('找不到小月历')
      const fire = (type: string): void => {
        target.dispatchEvent(
          new PointerEvent(type, {
            bubbles: true,
            cancelable: true,
            pointerId: 3,
            pointerType: 'touch',
            isPrimary: true,
            clientX: x,
            clientY: y,
            button: 0,
            buttons: type === 'pointerup' ? 0 : 1,
          }),
        )
      }
      fire('pointerdown')
      fire('pointerup')
    },
    { x, y },
  )
}

/** 在月历日期区用两指捏小，进入年历。 */
async function pinchMonthIntoYear(page: Page): Promise<void> {
  const days = page.locator('.hd-page[data-at="now"] .hd-days')
  const box = await days.boundingBox()
  if (!box) throw new Error('找不到月历')
  await page.evaluate(
    ({ cx, cy }) => {
      const target = document.elementFromPoint(cx, cy)
      if (!target) throw new Error('找不到月历')
      const fire = (
        type: string,
        id: number,
        x: number,
        y: number,
        primary: boolean,
      ): void => {
        target.dispatchEvent(
          new PointerEvent(type, {
            bubbles: true,
            cancelable: true,
            pointerId: id,
            pointerType: 'touch',
            isPrimary: primary,
            clientX: x,
            clientY: y,
            button: 0,
            buttons: type === 'pointerup' ? 0 : 1,
          }),
        )
      }
      fire('pointerdown', 1, cx - 60, cy, true)
      fire('pointerdown', 2, cx + 60, cy, false)
      fire('pointermove', 1, cx - 25, cy, true)
      fire('pointermove', 2, cx + 25, cy, false)
      fire('pointerup', 1, cx - 25, cy, true)
      fire('pointerup', 2, cx + 25, cy, false)
    },
    { cx: box.x + box.width / 2, cy: box.y + box.height / 2 },
  )
}

async function clickTodayByDom(page: Page): Promise<void> {
  await page.evaluate(() => {
    const button = [...document.querySelectorAll('button')].find(
      (item) =>
        item.querySelector('.hd-btn__label')?.textContent?.trim() === '今天',
    )
    if (!button) throw new Error('找不到今天')
    button.click()
  })
}

interface TitleProbeState {
  frames: string[]
  on: boolean
}

/** 从一开始就逐帧记下年历页头露出来时写着哪一年（只要 [data-when="year"] 没被藏起来就记）。 */
async function installTitleProbe(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const state: TitleProbeState = { frames: [], on: false }
    ;(
      window as unknown as { __yearTitleProbe?: TitleProbeState }
    ).__yearTitleProbe = state
    const read = (): string | null => {
      if (!state.on) return null
      const root = document.querySelector<HTMLElement>('.hd-zoom')
      const el = root?.querySelector<HTMLElement>('h1 [data-when="year"]')
      if (!el) return null
      const style = getComputedStyle(el)
      if (style.display === 'none' || style.visibility === 'hidden') return null
      if (el.getBoundingClientRect().width === 0) return null
      return (el.textContent ?? '').trim()
    }
    const tick = (): void => {
      const text = read()
      if (text !== null) state.frames.push(text)
      requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  })
}

async function startTitleProbe(page: Page): Promise<void> {
  await page.evaluate(() => {
    const state = (
      window as unknown as { __yearTitleProbe?: TitleProbeState }
    ).__yearTitleProbe
    if (!state) throw new Error('没有安装标题探针')
    state.frames = []
    state.on = true
  })
}

async function readTitleFrames(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const state = (
      window as unknown as { __yearTitleProbe?: TitleProbeState }
    ).__yearTitleProbe
    if (!state) throw new Error('没有安装标题探针')
    state.on = false
    return [...state.frames]
  })
}

async function scrollYearTo(page: Page, year: number): Promise<void> {
  await page.evaluate((target) => {
    const root = document.querySelector<HTMLElement>('.hd-year')
    const section = root?.querySelector<HTMLElement>(
      `section[aria-label="${target}年"]`,
    )
    if (!root || !section) throw new Error(`找不到 ${target} 年`)
    root.scrollTop = section.offsetTop
    root.dispatchEvent(new Event('scroll'))
  }, year)
}

async function yearHeadingState(
  page: Page,
  year: number,
): Promise<{
  top: boolean
  texts: string[]
  opacities: string[]
  widths: number[]
}> {
  return page.evaluate((target) => {
    const section = document.querySelector<HTMLElement>(
      `.hd-year > section[aria-label="${target}年"]`,
    )
    if (!section) throw new Error(`找不到 ${target} 年`)
    const spans = [
      ...section.querySelectorAll<HTMLElement>('.hd-year__title > span'),
    ]
    return {
      top: section.hasAttribute('data-top'),
      texts: spans.map((span) => (span.textContent ?? '').trim()),
      opacities: spans.map((span) => getComputedStyle(span).opacity),
      widths: spans.map((span) => span.getBoundingClientRect().width),
    }
  }, year)
}

async function yearTopInView(page: Page): Promise<number> {
  return page.evaluate(() => {
    const root = document.querySelector<HTMLElement>('.hd-year')
    if (!root) throw new Error('找不到年历')
    const line = root.scrollTop + 24
    let top: HTMLElement | null = null
    for (const section of root.querySelectorAll<HTMLElement>(
      ':scope > section',
    )) {
      if (!top || section.offsetTop <= line) top = section
      else break
    }
    const year = Number.parseInt(top?.getAttribute('aria-label') ?? '', 10)
    if (!Number.isFinite(year)) throw new Error('找不到最上面那一年')
    return year
  })
}

async function jumpDatePanel(page: Page, year: number, month: number): Promise<void> {
  const panel = dialog(page, '选日期')
  await waitSheetIn(panel)
  await page.evaluate(
    ({ targetYear, targetMonth }) => {
      for (let guard = 0; guard < 240; guard += 1) {
        const sheet = [...document.querySelectorAll<HTMLElement>('[role="dialog"]')].find(
          (item) => item.querySelector('.hd-pages > .hd-page[data-at]') !== null,
        )
        const title = sheet?.querySelector<HTMLElement>(
          '.hd-page[data-at="now"] .hd-page__title',
        )?.textContent
        const match = /(\d+)年(\d+)月/.exec(title ?? '')
        if (!sheet || !match) throw new Error('找不到选日期的月份')
        const currentYear = Number(match[1])
        const currentMonth = Number(match[2])
        if (currentYear === targetYear && currentMonth === targetMonth) return
        const forward =
          currentYear * 12 + currentMonth < targetYear * 12 + targetMonth
        const button = sheet.querySelector<HTMLButtonElement>(
          `button[aria-label="${forward ? '下个月' : '上个月'}"]`,
        )
        if (!button) throw new Error('找不到翻月按钮')
        button.click()
      }
      throw new Error('翻不到目标月份')
    },
    { targetYear: year, targetMonth: month },
  )
  await expect(
    panel.locator('.hd-page[data-at="now"] .hd-page__title'),
  ).toContainText(`${year}年${month}月`)
}

async function expectAddDefaultDate(
  page: Page,
  pattern: RegExp,
): Promise<void> {
  await topAddButton(page).click()
  const sheet = dialog(page, '添加日程')
  await waitSheetIn(sheet)
  await expect(
    sheet.getByRole('button', { name: pattern }),
  ).toBeVisible()
  await sheet.getByRole('button', { name: '取消', exact: true }).click()
  await expect(sheet).toHaveCount(0)
}

function sampleEvent(): FakeCalendarEvent {
  return {
    id: 'event-demo',
    kind: 'event',
    title: '开会',
    date: TODAY,
    startTime: '09:00',
    endTime: '10:00',
  }
}

function viewRadio(page: Page, name: '月' | '列表' | '周'): Locator {
  return page
    .getByRole('radiogroup', { name: '看哪种' })
    .getByRole('radio', { name, exact: true })
}

/** 量分段切换按钮的中心，并确认那个位置最上面就是它自己。 */
async function radioPoint(
  page: Page,
  name: '月' | '列表' | '周',
): Promise<{ x: number; y: number }> {
  const radio = viewRadio(page, name)
  await expect(radio).toBeVisible()
  const box = await radio.boundingBox()
  if (!box) throw new Error(`找不到「${name}」切换按钮`)
  const x = box.x + box.width / 2
  const y = box.y + box.height / 2
  const top = await page.evaluate(
    ({ x, y }) => {
      const element = document.elementFromPoint(x, y)
      const hit = element?.closest<HTMLElement>('[role="radio"]') ?? null
      return {
        text: hit?.textContent?.trim() ?? null,
        visibility: hit ? getComputedStyle(hit).visibility : null,
        tag: element?.tagName ?? null,
      }
    },
    { x, y },
  )
  expect(top.text, `「${name}」位置最上面是 ${top.tag}`).toBe(name)
  expect(top.visibility).not.toBe('hidden')
  return { x, y }
}

/** 等缩放走到分段切换露出来，在同一帧里确认它在最上面并点下去，确认点的那一刻还在动。 */
async function clickRadioDuringZoom(
  page: Page,
  name: '列表' | '周',
  options: { month?: string } = {},
): Promise<{ x: number; y: number }> {
  const clicked = await page.evaluate(
    ({ label, month }: { label: string; month: string }) =>
      new Promise<{ x: number; y: number; zooming: boolean }>(
        (resolve, reject) => {
          const started = performance.now()
          const wait = (): void => {
            const root = document.querySelector<HTMLElement>('.hd-zoom')
            const monthEl = root?.querySelector<HTMLElement>(
              '.hd-zoom__month',
            )
            const radio = root
              ? [...root.querySelectorAll<HTMLElement>('[role="radio"]')].find(
                  (item) => item.textContent?.trim() === label,
                )
              : undefined
            let ready =
              root?.hasAttribute('data-zooming') === true &&
              monthEl !== null &&
              monthEl !== undefined &&
              Number.parseFloat(getComputedStyle(monthEl).opacity) >= 0.3 &&
              radio !== undefined
            if (ready && month) {
              ready =
                root?.querySelector(
                  `.hd-page[data-at="now"] .hd-cell[data-date^="${month}-"]`,
                ) !== null
            }
            if (ready && radio) {
              const rect = radio.getBoundingClientRect()
              if (rect.width > 0 && rect.height > 0) {
                const style = getComputedStyle(radio)
                const x = rect.left + rect.width / 2
                const y = rect.top + rect.height / 2
                const top = document.elementFromPoint(x, y)
                const canClick =
                  style.visibility !== 'hidden' &&
                  style.pointerEvents !== 'none' &&
                  top?.closest('[role="radio"]') === radio
                if (canClick && top instanceof HTMLElement) {
                  let zooming = false
                  const listener = (): void => {
                    zooming =
                      document
                        .querySelector<HTMLElement>('.hd-zoom')
                        ?.hasAttribute('data-zooming') ?? false
                  }
                  document.addEventListener('click', listener, {
                    capture: true,
                    once: true,
                  })
                  top.click()
                  document.removeEventListener('click', listener, true)
                  resolve({ x, y, zooming })
                  return
                }
              }
            }
            if (performance.now() - started > 3000) {
              reject(new Error(`等不到「${label}」在缩放途中可点`))
              return
            }
            requestAnimationFrame(wait)
          }
          wait()
        },
      ),
    { label: name, month: options.month ?? '' },
  )
  expect(clicked.zooming, `点「${name}」那一刻动画还在走`).toBe(true)
  return { x: clicked.x, y: clicked.y }
}

/** 等真的列表内容出来，并确认分段切换看得见、点得到。 */
async function expectAgendaListReady(page: Page): Promise<void> {
  const list = page.locator('.hd-cal.hd-agenda')
  await expect(list).toBeVisible()
  await expect(
    list.getByRole('group', { name: '接下来的安排' }),
  ).toBeVisible()
  const todaySection = list.locator(
    `.hd-agenda__day[data-day="${TODAY}"]`,
  )
  await expect(todaySection).toContainText('今天')
  await expect(todaySection).toContainText('开会')
  await expect(page.locator('.hd-zoom__month')).not.toHaveAttribute(
    'inert',
    '',
  )
  await expect(viewRadio(page, '列表')).toBeVisible()
  await expect(viewRadio(page, '列表')).toBeChecked()
  await radioPoint(page, '列表')
}

test.describe('年视图（日历页）', () => {
  test('点年份进年历，点小月历进那个月，标题跟着变', async ({
    page,
  }) => {
    await gotoCalendar(page)
    await expect(heading(page, '12月')).toBeVisible()
    await expect(yearButton(page)).toBeVisible()

    await enterYear(page)
    await expect(heading(page, '2026年')).toBeVisible()

    const may = page.locator('.hd-mini[data-ym="2026-5"]')
    await may.click()
    await expect(heading(page, '5月')).toBeVisible()
    await waitZoomSettled(page, 'month')
    await expect(page.locator('.hd-dayview')).toHaveAttribute(
      'aria-label',
      '5月1日的安排',
    )
  })

  test('按 Esc 进年历，键盘 Tab 到小月历按回车回月历', async ({
    page,
  }) => {
    await gotoCalendar(page)
    await waitZoomSettled(page, 'month')

    await page.keyboard.press('Escape')
    await expect(heading(page, '2026年')).toBeVisible()
    await waitZoomSettled(page, 'year')

    await page
      .getByRole('button', { name: '今天', exact: true })
      .focus()
    await page.keyboard.press('Tab')
    await expect(
      page.getByRole('button', { name: '切换到花期', exact: true }),
    ).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(
      page.getByRole('button', { name: '添加日程', exact: true }),
    ).toBeFocused()
    await page.keyboard.press('Tab')
    await expect
      .poll(() =>
        page.evaluate(
          () => document.activeElement?.classList.contains('hd-mini') ?? false,
        ),
      )
      .toBe(true)
    const label = await page.evaluate(
      () => document.activeElement?.getAttribute('aria-label') ?? '',
    )
    const matched = /^(\d{4})年(\d{1,2})月$/.exec(label)
    expect(matched).not.toBeNull()
    const monthNumber = Number(matched?.[2] ?? '0')
    await page.keyboard.press('Enter')
    await expect(
      heading(page, `${monthNumber}月`),
    ).toBeVisible()
    await waitZoomSettled(page, 'month')
  })

  test('别的月份点今天先回年历再进本月；年历里点今天直接进本月，选中的是今天', async ({
    page,
  }) => {
    await gotoCalendar(page)
    await waitZoomSettled(page, 'month')
    await enterYear(page)

    await page.locator('.hd-mini[data-ym="2026-8"]').click()
    await expect(heading(page, '8月')).toBeVisible()
    await waitZoomSettled(page, 'month')
    await expect(page.locator('.hd-dayview')).toHaveAttribute(
      'aria-label',
      '8月1日的安排',
    )

    await page.evaluate(() => {
      const root = document.querySelector('.hd-zoom')
      if (!root) return
      const seen: string[] = []
      ;(window as unknown as { __yearNearSeen?: string[] }).__yearNearSeen =
        seen
      const observer = new MutationObserver(() => {
        const near = root.getAttribute('data-near')
        if (near && seen[seen.length - 1] !== near) seen.push(near)
      })
      observer.observe(root, {
        attributes: true,
        attributeFilter: ['data-near'],
      })
    })
    const today = page.getByRole('button', {
      name: '今天',
      exact: true,
    })
    await today.click()
    await expect(heading(page, '12月')).toBeVisible({ timeout: 5000 })
    await waitZoomSettled(page, 'month')
    await expect(page.locator('.hd-dayview')).toHaveAttribute(
      'aria-label',
      '12月24日的安排',
    )
    const seen = await page.evaluate(
      () =>
        (window as unknown as { __yearNearSeen?: string[] }).__yearNearSeen ??
        [],
    )
    expect(seen).toContain('year')

    // 再回到 8 月，从年历里点今天，应该直接放大进 12 月
    await enterYear(page)
    await page.locator('.hd-mini[data-ym="2026-8"]').click()
    await expect(heading(page, '8月')).toBeVisible()
    await waitZoomSettled(page, 'month')
    await enterYear(page)
    await today.click()
    await expect(heading(page, '12月')).toBeVisible({ timeout: 5000 })
    await waitZoomSettled(page, 'month')
    await expect(page.locator('.hd-dayview')).toHaveAttribute(
      'aria-label',
      '12月24日的安排',
    )
  })

  test('点开一天时按 Esc 先收起，再按才进年历', async ({ page }) => {
    await gotoCalendar(page)
    await nowCell(page, TODAY).click()
    await expect(nowCell(page, TODAY)).toHaveAttribute(
      'aria-expanded',
      'true',
    )
    await page.keyboard.press('Escape')
    await expect(nowCell(page, TODAY)).toHaveAttribute(
      'aria-expanded',
      'false',
    )
    await waitZoomSettled(page, 'month')
    await expect(heading(page, '12月')).toBeVisible()

    await page.keyboard.press('Escape')
    await expect(heading(page, '2026年')).toBeVisible()
    await waitZoomSettled(page, 'year')
  })

  test('年历里按返回先回月历，再按才离开；点小月历出来按一次返回就离开', async ({
    page,
  }) => {
    await gotoCalendarFromHome(page)
    await waitZoomSettled(page, 'month')
    await enterYear(page)

    await page.goBack()
    await expect(heading(page, '12月')).toBeVisible()
    await waitZoomSettled(page, 'month')
    await expect.poll(() => guardPos(page)).toBeNull()

    await page.goBack()
    await expect(page).toHaveURL('/')
    await expect(
      page.getByRole('heading', { name: '今天', level: 1 }),
    ).toBeVisible({ timeout: 15000 })

    await clickNav(page, '日历')
    await expect(heading(page, '12月')).toBeVisible({ timeout: 15000 })
    await waitZoomSettled(page, 'month')
    await enterYear(page)
    await page.locator('.hd-mini[data-ym="2026-5"]').click()
    await expect(heading(page, '5月')).toBeVisible()
    await waitZoomSettled(page, 'month')
    await expect.poll(() => guardPos(page)).toBeNull()
    await page.goBack()
    await expect(page).toHaveURL('/')
    await expect(
      page.getByRole('heading', { name: '今天', level: 1 }),
    ).toBeVisible({ timeout: 15000 })
  })

  test('动画中途反向，最后停在目标月，不留内联 transform 和 opacity', async ({
    page,
  }) => {
    await gotoCalendar(page)
    await waitZoomSettled(page, 'month')

    await yearButton(page).click()
    await page.waitForFunction(
      () => {
        const root = document.querySelector<HTMLElement>('.hd-zoom')
        if (!root || !root.hasAttribute('data-zooming')) return false
        if (root.getAttribute('data-near') !== 'year') return false
        const titles = root.querySelector<HTMLElement>('.hd-topbar__titles')
        if (!titles) return false
        const title = Number.parseFloat(getComputedStyle(titles).opacity)
        return title >= 0.7 && title < 1
      },
      undefined,
      { timeout: 3000 },
    )
    await page.evaluate(() => {
      document
        .querySelector<HTMLButtonElement>(
          '.hd-zoom .hd-mini[data-ym="2026-5"]',
        )
        ?.click()
    })
    await expect(heading(page, '5月')).toBeVisible({ timeout: 5000 })
    await waitZoomSettled(page, 'month')

    const leftover = await page.evaluate(() => {
      const nodes = [
        ...document.querySelectorAll<HTMLElement>(
          '.hd-zoom .hd-year, .hd-zoom .hd-days, .hd-zoom .hd-mini',
        ),
      ]
      return nodes.filter(
        (node) =>
          node.style.transform !== '' || node.style.opacity !== '',
      ).length
    })
    expect(leftover).toBe(0)
  })

  test('年历里月历不能被键盘碰到，月历里年历不能被键盘碰到', async ({
    page,
  }) => {
    await gotoCalendar(page)
    await waitZoomSettled(page, 'month')

    const inMonth = await zoomRoot(page).evaluate((element) => ({
      yearInert:
        element.querySelector<HTMLElement>('.hd-year')?.inert ?? false,
      monthInert:
        element.querySelector<HTMLElement>('.hd-cal')?.inert ?? false,
      miniFocusable: (() => {
        const mini = element.querySelector<HTMLElement>(
          '.hd-mini[data-ym="2026-5"]',
        )
        mini?.focus()
        return mini !== null && document.activeElement === mini
      })(),
    }))
    expect(inMonth).toEqual({
      yearInert: true,
      monthInert: false,
      miniFocusable: false,
    })

    await enterYear(page)
    const inYear = await zoomRoot(page).evaluate((element) => ({
      yearInert:
        element.querySelector<HTMLElement>('.hd-year')?.inert ?? false,
      monthInert:
        element.querySelector<HTMLElement>('.hd-cal')?.inert ?? false,
      selectorInert:
        element.querySelector<HTMLElement>('.hd-zoom__month')?.inert ?? false,
      miniFocusable: (() => {
        const mini = element.querySelector<HTMLElement>(
          '.hd-mini[data-ym="2026-5"]',
        )
        mini?.focus()
        return mini !== null && document.activeElement === mini
      })(),
      monthFocusable: (() => {
        const cell = element.querySelector<HTMLElement>(
          '.hd-page[data-at="now"] .hd-cell',
        )
        cell?.focus()
        return cell !== null && document.activeElement === cell
      })(),
    }))
    expect(inYear).toEqual({
      yearInert: false,
      monthInert: true,
      selectorInert: true,
      miniFocusable: true,
      monthFocusable: false,
    })
  })

  test('换到周、日、列表、课表就没有年历，回到月又有', async ({
    page,
  }) => {
    await gotoCalendar(page)
    await expect(page.locator('.hd-year')).toHaveCount(1)
    const viewGroup = page.getByRole('radiogroup', { name: '看哪种' })
    await viewGroup.getByRole('radio', { name: '周', exact: true }).click()
    await expect(heading(page, '12月')).toBeVisible()
    await expect(page.locator('.hd-year')).toHaveCount(0)
    await expect(
      page.locator('.hd-cal.hd-time[data-kind="week"]'),
    ).toHaveCount(1)
    await viewGroup.getByRole('radio', { name: '课表', exact: true }).click()
    await expect(heading(page, '日历')).toBeVisible()
    await expect(page.locator('.hd-year')).toHaveCount(0)
    await expect(page.locator('.hd-cal')).toHaveCount(0)
    await viewGroup
      .getByRole('radio', { name: '日', exact: true })
      .click()
    await expect(heading(page, '12月24日')).toBeVisible()
    await expect(page.locator('.hd-year')).toHaveCount(0)
    await expect(page.locator('.hd-cal.hd-time')).toHaveCount(1)
    await viewGroup
      .getByRole('radio', { name: '列表', exact: true })
      .click()
    await expect(heading(page, '12月')).toBeVisible()
    await expect(page.locator('.hd-year')).toHaveCount(0)
    await expect(page.locator('.hd-cal.hd-agenda')).toHaveCount(1)
    await viewGroup.getByRole('radio', { name: '月', exact: true }).click()
    await expect(heading(page, '12月')).toBeVisible()
    await expect(page.locator('.hd-year')).toHaveCount(1)
    await waitZoomSettled(page, 'month')
  })

  test('年历、日视图、周视图、列表来回切 10 次：离开的都停了，监听、定时器、重画次数不涨', async ({
    page,
  }) => {
    test.setTimeout(120_000)
    await installMiniDrawProbe(page)
    await gotoCalendar(page, { events: [sampleEvent()] })
    await waitPreparedMiniMonths(page)

    // 在页面里数清现在真正挂着的监听、定时器和下一帧回调；只比较同一阶段的前后差值
    await page.evaluate(() => {
      interface LeakState {
        listeners: Map<string, EventTarget>
        timeouts: Set<number>
        intervals: Set<number>
        rafs: Set<number>
      }
      const state: LeakState = {
        listeners: new Map(),
        timeouts: new Set(),
        intervals: new Set(),
        rafs: new Set(),
      }
      ;(
        window as unknown as { __leakProbe?: LeakState }
      ).__leakProbe = state
      const targetIds = new WeakMap<object, number>()
      let nextTargetId = 1
      const targetId = (target: object): number => {
        let id = targetIds.get(target)
        if (id === undefined) {
          id = nextTargetId
          nextTargetId += 1
          targetIds.set(target, id)
        }
        return id
      }
      const listenerIds = new WeakMap<object, number>()
      let nextListenerId = 1
      const listenerId = (listener: object): number => {
        let id = listenerIds.get(listener)
        if (id === undefined) {
          id = nextListenerId
          nextListenerId += 1
          listenerIds.set(listener, id)
        }
        return id
      }
      const captureOf = (options: unknown): boolean => {
        if (typeof options === 'boolean') return options
        if (options && typeof options === 'object') {
          return Boolean((options as { capture?: unknown }).capture)
        }
        return false
      }
      const listenerKey = (
        target: EventTarget,
        type: string,
        listener: EventListenerOrEventListenerObject,
        options: unknown,
      ): string =>
        `${targetId(target)}|${type}|${captureOf(options)}|${listenerId(
          listener as object,
        )}`

      const add = EventTarget.prototype.addEventListener
      const remove = EventTarget.prototype.removeEventListener
      EventTarget.prototype.addEventListener = function (
        this: EventTarget,
        type: string,
        listener: EventListenerOrEventListenerObject | null,
        options?: boolean | AddEventListenerOptions,
      ): void {
        if (
          listener &&
          (typeof listener === 'function' || typeof listener === 'object')
        ) {
          const key = listenerKey(this, type, listener, options)
          if (!state.listeners.has(key)) state.listeners.set(key, this)
        }
        add.call(this, type, listener, options)
      } as typeof EventTarget.prototype.addEventListener
      EventTarget.prototype.removeEventListener = function (
        this: EventTarget,
        type: string,
        listener: EventListenerOrEventListenerObject | null,
        options?: boolean | EventListenerOptions,
      ): void {
        if (
          listener &&
          (typeof listener === 'function' || typeof listener === 'object')
        ) {
          state.listeners.delete(listenerKey(this, type, listener, options))
        }
        remove.call(this, type, listener, options)
      } as typeof EventTarget.prototype.removeEventListener

      const rawSetTimeout = window.setTimeout as (
        this: Window,
        handler: TimerHandler,
        timeout?: number,
        ...args: unknown[]
      ) => number
      const rawClearTimeout = window.clearTimeout as (
        this: Window,
        id?: number,
      ) => void
      window.setTimeout = function (
        handler: TimerHandler,
        timeout?: number,
        ...args: unknown[]
      ): number {
        let id = 0
        const run =
          typeof handler === 'function'
            ? function (
                this: unknown,
                ...callbackArgs: unknown[]
              ): unknown {
                state.timeouts.delete(id)
                return (
                  handler as (...values: unknown[]) => unknown
                ).apply(this, callbackArgs)
              }
            : handler
        id = rawSetTimeout.call(window, run, timeout, ...args)
        state.timeouts.add(id)
        return id
      } as typeof window.setTimeout
      window.clearTimeout = function (id?: number): void {
        if (id !== undefined) state.timeouts.delete(id)
        rawClearTimeout.call(window, id)
      } as typeof window.clearTimeout

      const rawSetInterval = window.setInterval as (
        this: Window,
        handler: TimerHandler,
        timeout?: number,
        ...args: unknown[]
      ) => number
      const rawClearInterval = window.clearInterval as (
        this: Window,
        id?: number,
      ) => void
      window.setInterval = function (
        handler: TimerHandler,
        timeout?: number,
        ...args: unknown[]
      ): number {
        const id = rawSetInterval.call(window, handler, timeout, ...args)
        state.intervals.add(id)
        return id
      } as typeof window.setInterval
      window.clearInterval = function (id?: number): void {
        if (id !== undefined) state.intervals.delete(id)
        rawClearInterval.call(window, id)
      } as typeof window.clearInterval

      const rawRaf = window.requestAnimationFrame as (
        this: Window,
        callback: FrameRequestCallback,
      ) => number
      const rawCancelRaf = window.cancelAnimationFrame as (
        this: Window,
        id: number,
      ) => void
      window.requestAnimationFrame = function (
        callback: FrameRequestCallback,
      ): number {
        let id = 0
        const run = (time: number): void => {
          state.rafs.delete(id)
          callback(time)
        }
        id = rawRaf.call(window, run)
        state.rafs.add(id)
        return id
      } as typeof window.requestAnimationFrame
      window.cancelAnimationFrame = function (id: number): void {
        state.rafs.delete(id)
        rawCancelRaf.call(window, id)
      } as typeof window.cancelAnimationFrame
    })
    const leakSnapshot = (): Promise<{
      listeners: number
      timeouts: number
      intervals: number
      rafs: number
    }> =>
      page.evaluate(() => {
        const state = (
          window as unknown as {
            __leakProbe?: {
              listeners: Map<string, EventTarget>
              timeouts: Set<number>
              intervals: Set<number>
              rafs: Set<number>
            }
          }
        ).__leakProbe
        if (!state) throw new Error('没有安装泄漏探针')
        // 已经卸下来的节点连同它身上的监听一起被丢掉，不算还在的监听
        let listeners = 0
        for (const target of state.listeners.values()) {
          if (
            target === window ||
            target === document ||
            (target instanceof Element && target.isConnected)
          ) {
            listeners += 1
          }
        }
        return {
          listeners,
          timeouts: state.timeouts.size,
          intervals: state.intervals.size,
          rafs: state.rafs.size,
        }
      })

    const viewGroup = page.getByRole('radiogroup', { name: '看哪种' })
    const oneRound = async (check: boolean): Promise<void> => {
      await enterYear(page)
      if (check) await expect.poll(() => yearViewActive(page)).toBe(true)
      await page.locator('.hd-mini[data-ym="2026-12"]').click()
      await expect(heading(page, '12月')).toBeVisible({ timeout: 5000 })
      await waitZoomSettled(page, 'month')
      if (check) {
        await expect.poll(() => yearViewActive(page)).toBe(false)
        await waitMiniDrawsQuiet(page)
        const quiet = await readMiniDrawProbe(page)
        await page.evaluate(() => {
          document.documentElement.setAttribute('data-paper', 'dark')
        })
        await nextFrames(page)
        expect(await readMiniDrawProbe(page)).toEqual(quiet)
        await page.evaluate(() => {
          document.documentElement.setAttribute('data-paper', 'light')
        })
        await nextFrames(page)
        expect(await readMiniDrawProbe(page)).toEqual(quiet)
      }

      await viewGroup.getByRole('radio', { name: '日', exact: true }).click()
      await expect(heading(page, '12月24日')).toBeVisible()
      await expect(page.locator('.hd-year')).toHaveCount(0)
      await expect(
        page.locator('.hd-cal.hd-time[data-kind="day"]'),
      ).toHaveCount(1)

      await viewGroup.getByRole('radio', { name: '周', exact: true }).click()
      await expect(heading(page, '12月')).toBeVisible()
      await expect(page.locator('.hd-year')).toHaveCount(0)
      await expect(
        page.locator('.hd-cal.hd-time[data-kind="week"]'),
      ).toHaveCount(1)

      await viewGroup.getByRole('radio', { name: '列表', exact: true }).click()
      await expectAgendaListReady(page)
      await expect(page.locator('.hd-year')).toHaveCount(0)

      await viewGroup.getByRole('radio', { name: '月', exact: true }).click()
      await expect(heading(page, '12月')).toBeVisible()
      await waitZoomSettled(page, 'month')
      if (check) {
        await expect.poll(() => yearViewActive(page)).toBe(false)
      }
    }

    await oneRound(false)
    await waitPreparedMiniMonths(page)
    await page.waitForTimeout(700)
    await nextFrames(page)
    await resetMiniDrawProbe(page)
    const baseline = await leakSnapshot()

    for (let round = 0; round < 10; round += 1) {
      await oneRound(true)
    }
    await waitPreparedMiniMonths(page)
    await page.waitForTimeout(700)
    await nextFrames(page)
    expect(await leakSnapshot()).toEqual(baseline)
    // 回到月历后年历已睡下：再换底色也不该重画小月历
    await resetMiniDrawProbe(page)
    await page.evaluate(() => {
      document.documentElement.setAttribute('data-paper', 'dark')
    })
    await nextFrames(page)
    await page.evaluate(() => {
      document.documentElement.setAttribute('data-paper', 'light')
    })
    await nextFrames(page)
    expect(await readMiniDrawProbe(page)).toEqual({
      fillText: 0,
      widthSets: 0,
      heightSets: 0,
    })
  })

  test('减少动态效果时直接切换', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await gotoCalendar(page)
    await waitZoomSettled(page, 'month')

    await yearButton(page).click()
    await expect(heading(page, '2026年')).toBeVisible()
    expect(
      await zoomRoot(page).evaluate(
        (element) => element.hasAttribute('data-zooming'),
      ),
    ).toBe(false)
    await waitZoomSettled(page, 'year')

    await page.locator('.hd-mini[data-ym="2026-8"]').click()
    await expect(heading(page, '8月')).toBeVisible()
    expect(
      await zoomRoot(page).evaluate(
        (element) => element.hasAttribute('data-zooming'),
      ),
    ).toBe(false)
    await waitZoomSettled(page, 'month')

    await page
      .getByRole('button', { name: '今天', exact: true })
      .click()
    await expect(heading(page, '12月')).toBeVisible()
    await expect(page.locator('.hd-dayview')).toHaveAttribute(
      'aria-label',
      '12月24日的安排',
    )
    expect(
      await zoomRoot(page).evaluate(
        (element) => element.hasAttribute('data-zooming'),
      ),
    ).toBe(false)
    await waitZoomSettled(page, 'month')
  })

  test('320、360、390 宽和 100%/125% 字号，浅色和夜间，月历和年历都没有横向滚动；换底色后画布重画', async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await gotoCalendar(page)

    const assertNoOverflow = async (label: string): Promise<void> => {
      await nextFrames(page)
      const metrics = await page.evaluate(() => {
        const doc = document.documentElement
        const year = document.querySelector<HTMLElement>('.hd-year')
        const cal = document.querySelector<HTMLElement>('.hd-cal')
        return {
          scrollWidth: doc.scrollWidth,
          clientWidth: doc.clientWidth,
          bodyScrollWidth: document.body.scrollWidth,
          yearScrollWidth: year?.scrollWidth ?? 0,
          yearClientWidth: year?.clientWidth ?? 0,
          calScrollWidth: cal?.scrollWidth ?? 0,
          calClientWidth: cal?.clientWidth ?? 0,
        }
      })
      expect(metrics.scrollWidth, label).toBeLessThanOrEqual(
        metrics.clientWidth,
      )
      expect(metrics.bodyScrollWidth, label).toBeLessThanOrEqual(
        metrics.clientWidth,
      )
      expect(metrics.yearScrollWidth, label).toBeLessThanOrEqual(
        metrics.yearClientWidth + 1,
      )
      expect(metrics.calScrollWidth, label).toBeLessThanOrEqual(
        metrics.calClientWidth + 1,
      )
    }

    for (const base of ['light', 'dark'] as const) {
      await page.evaluate((paper) => {
        document.documentElement.setAttribute('data-paper', paper)
      }, base)
      for (const width of [320, 360, 390]) {
        await page.setViewportSize({ width, height: 844 })
        for (const fontSize of ['100%', '125%']) {
          await page.evaluate((size) => {
            document.documentElement.style.fontSize = size
          }, fontSize)
          await waitZoomSettled(page, 'month')
          await assertNoOverflow(`${base} ${width}px ${fontSize} 月历`)
          await enterYear(page)
          await assertNoOverflow(`${base} ${width}px ${fontSize} 年历`)
          await page.locator('.hd-mini[data-ym="2026-12"]').click()
          await expect(heading(page, '12月')).toBeVisible()
          await waitZoomSettled(page, 'month')
        }
      }
    }

    await page.setViewportSize({ width: 390, height: 844 })
    await page.evaluate(() => {
      document.documentElement.style.fontSize = '100%'
      document.documentElement.setAttribute('data-paper', 'light')
    })
    await waitZoomSettled(page, 'month')
    await enterYear(page)
    const october = page.locator('.hd-mini[data-ym="2026-10"]')
    await october.scrollIntoViewIfNeeded()
    await expect
      .poll(() => holidayPixelCount(page, '2026-10', 1))
      .toBeGreaterThan(100)
    const lightChecksum = await canvasChecksum(page, '2026-10')
    const lightColor = await page.evaluate(() =>
      getComputedStyle(document.documentElement)
        .getPropertyValue('--hl-green')
        .trim(),
    )
    expect(lightColor.toUpperCase()).toBe('#C9EDA8')

    await page.evaluate(() => {
      document.documentElement.setAttribute('data-paper', 'dark')
    })
    await expect(page.locator('html')).toHaveAttribute('data-paper', 'dark')
    await expect
      .poll(() => holidayPixelCount(page, '2026-10', 1, '#36501F'))
      .toBeGreaterThan(100)
    const darkChecksum = await canvasChecksum(page, '2026-10')
    expect(darkChecksum).not.toBe(lightChecksum)

    await page.evaluate(() => {
      document.documentElement.setAttribute('data-paper', 'light')
    })
    await expect(page.locator('html')).toHaveAttribute('data-paper', 'light')
    await expect
      .poll(() => holidayPixelCount(page, '2026-10', 1, '#C9EDA8'))
      .toBeGreaterThan(100)
    const lightAgain = await canvasChecksum(page, '2026-10')
    expect(lightAgain).not.toBe(darkChecksum)
  })

  test('本月小月历名字带本月，2026 年 10 月放假那几天画布上有颜色', async ({
    page,
  }) => {
    await gotoCalendar(page)
    await enterYear(page)

    await expect(
      page.locator('.hd-mini[data-ym="2026-12"]'),
    ).toHaveAttribute('aria-label', '2026年12月，本月')
    await expect(
      page.locator('.hd-mini[data-ym="2026-11"]'),
    ).toHaveAttribute('aria-label', '2026年11月')

    const october = page.locator('.hd-mini[data-ym="2026-10"]')
    await october.scrollIntoViewIfNeeded()
    await expect
      .poll(() => holidayPixelCount(page, '2026-10', 1))
      .toBeGreaterThan(100)
    const holiday = await holidayPixelCount(page, '2026-10', 1)
    const ordinary = await holidayPixelCount(page, '2026-10', 20)
    expect(holiday).toBeGreaterThan(100)
    expect(ordinary).toBeLessThan(10)
  })

  test('离开页面时销毁缩放和小月历，严格模式下只挂一份监听', async ({
    page,
  }) => {
    await page.addInitScript(() => {
      interface Counters {
        intersection: number
        resize: number
        mutation: number
        stage: number
        pages: number
        zoom: number
      }
      const counters: Counters = {
        intersection: 0,
        resize: 0,
        mutation: 0,
        stage: 0,
        pages: 0,
        zoom: 0,
      }
      ;(
        window as unknown as { __zoomCleanup?: Counters }
      ).__zoomCleanup = counters

      const patchObserver = (
        name: string,
        key: 'intersection' | 'resize' | 'mutation',
      ): void => {
        const constructor = (
          window as unknown as Record<string, unknown>
        )[name] as { prototype?: Record<string, unknown> } | undefined
        const prototype = constructor?.prototype
        if (!prototype) return
        const observe = prototype.observe as (
          this: object,
          ...args: unknown[]
        ) => void
        const disconnect = prototype.disconnect as (
          this: object,
        ) => void
        const active = new WeakSet<object>()
        prototype.observe = function (
          this: object,
          ...args: unknown[]
        ): void {
          if (!active.has(this)) {
            active.add(this)
            counters[key] += 1
          }
          observe.apply(this, args)
        }
        prototype.disconnect = function (this: object): void {
          if (active.has(this)) {
            active.delete(this)
            counters[key] -= 1
          }
          disconnect.call(this)
        }
      }
      patchObserver('IntersectionObserver', 'intersection')
      patchObserver('ResizeObserver', 'resize')
      patchObserver('MutationObserver', 'mutation')

      const prototype = EventTarget.prototype as object as {
        addEventListener: (...args: unknown[]) => void
        removeEventListener: (...args: unknown[]) => void
      }
      const add = prototype.addEventListener
      const remove = prototype.removeEventListener
      const adjust = (target: EventTarget, delta: number): void => {
        if (!(target instanceof Element)) return
        if (target.matches('.hd-zoom__stage')) counters.stage += delta
        if (
          target.matches('.hd-pages') &&
          target.closest('.hd-zoom__stage') !== null
        ) {
          counters.pages += delta
        }
        if (
          target.matches('.hd-zoom') ||
          target.matches('.hd-zoom__stage') ||
          target.closest('.hd-zoom') !== null
        ) {
          counters.zoom += delta
        }
      }
      prototype.addEventListener = function (
        this: EventTarget,
        ...args: unknown[]
      ): void {
        adjust(this, 1)
        add.apply(this, args)
      }
      prototype.removeEventListener = function (
        this: EventTarget,
        ...args: unknown[]
      ): void {
        adjust(this, -1)
        remove.apply(this, args)
      }
    })
    await page.clock.install({
      time: new Date('2026-12-24T09:00:00+08:00'),
    })
    await mockCalendarAccount(page)
    await page.goto('/')
    await expectTodayPage(page)
    await expect(
      page.getByRole('heading', { name: '今天', level: 1 }),
    ).toBeVisible({ timeout: 15000 })
    const readCounters = (): Promise<Record<string, number>> =>
      page.evaluate(
        () =>
          ({
            ...(window as unknown as { __zoomCleanup?: Record<string, number> })
              .__zoomCleanup,
          }) as Record<string, number>,
      )
    const baseline = await readCounters()

    await clickNav(page, '日历')
    await expect(heading(page, '12月')).toBeVisible({ timeout: 15000 })
    await waitZoomSettled(page, 'month')
    const active = await readCounters()
    expect(active.stage! - baseline.stage!).toBe(6)
    // 多出来的两份都在 .hd-zoom 里面：monthPager 在 .hd-pages 上新挂的 touchmove，
    // 和 dayOpen 在 .hd-days 上新挂的 touchmove（都算 pages 或 zoom）
    expect(active.pages! - baseline.pages!).toBe(6)
    expect(active.zoom! - baseline.zoom!).toBe(19)

    await clickNav(page, '今天')
    await expect(page).toHaveURL('/')
    await expect(heading(page, '今天')).toBeVisible({ timeout: 15000 })
    await expect
      .poll(async () => {
        const after = await readCounters()
        return {
          intersection: after.intersection! - baseline.intersection!,
          resize: after.resize! - baseline.resize!,
          stage: after.stage! - baseline.stage!,
          pages: after.pages! - baseline.pages!,
          zoom: after.zoom! - baseline.zoom!,
        }
      })
      .toEqual({
        intersection: 0,
        resize: 0,
        stage: 0,
        pages: 0,
        zoom: 0,
      })
    const finalCounters = await readCounters()
    // Playwright 自己会在页面里挂一个 MutationObserver，这里只确认没有多出我们的
    expect(
      finalCounters.mutation! - baseline.mutation!,
    ).toBeLessThanOrEqual(1)
  })

  test('年历里点「+」加的是月历选中的那天，存好以后回到月历能看到', async ({
    page,
  }) => {
    await gotoCalendar(page)
    await enterYear(page)
    await topAddButton(page).click()
    const sheet = dialog(page, '添加日程')
    await waitSheetIn(sheet)
    await expect(
      sheet.getByRole('button', { name: /^日期：12月24日/ }),
    ).toBeVisible()
    await fillEventTitle(sheet, '年历里加的')
    await sheet.getByRole('button', { name: '保存', exact: true }).click()
    await expect(sheet).toHaveCount(0)
    await expect(heading(page, '12月')).toBeVisible({ timeout: 5000 })
    await waitZoomSettled(page, 'month')
    await expect(page.locator('.hd-dayview')).toHaveAttribute(
      'aria-label',
      '12月24日的安排',
    )
    await expect(
      nowCell(page, TODAY).locator('.hd-bar').filter({ hasText: '年历里加的' }),
    ).toBeVisible()
  })

  test('年历里点「+」把日期改到别的月份，存好后放大进那个月并选中那天', async ({
    page,
  }) => {
    await gotoCalendar(page)
    await enterYear(page)
    await topAddButton(page).click()
    const sheet = dialog(page, '添加日程')
    await waitSheetIn(sheet)
    await fillEventTitle(sheet, '跨月加的')
    await setDateField(page, sheet, '日期', '2027-01-15')
    await sheet.getByRole('button', { name: '保存', exact: true }).click()
    await expect(sheet).toHaveCount(0)
    await expect(heading(page, '1月')).toBeVisible({ timeout: 5000 })
    await waitZoomSettled(page, 'month')
    await expect(nowCell(page, '2027-01-15')).toHaveAttribute(
      'data-selected',
      '',
    )
    await expect(
      nowCell(page, '2027-01-15')
        .locator('.hd-bar')
        .filter({ hasText: '跨月加的' }),
    ).toBeVisible()
  })

  test('年历里点「+」存到别的月份：放大途中新月历已经在缩放，控制台没有 flushSync 警告', async ({
    page,
  }) => {
    const warnings: string[] = []
    page.on('console', (message) => {
      const text = message.text()
      if (text.includes('flushSync was called from inside a lifecycle method')) {
        warnings.push(text)
      }
    })
    await gotoCalendar(page)
    await enterYear(page)
    await topAddButton(page).click()
    const sheet = dialog(page, '添加日程')
    await waitSheetIn(sheet)
    await fillEventTitle(sheet, '跨月放大')
    await setDateField(page, sheet, '日期', '2027-01-15')
    await sheet.getByRole('button', { name: '保存', exact: true }).click()
    await expect(sheet).toHaveCount(0)
    await page.waitForFunction(
      () => {
        const root = document.querySelector<HTMLElement>('.hd-zoom')
        if (!root || !root.hasAttribute('data-zooming')) return false
        const days = root.querySelector<HTMLElement>(
          '.hd-page[data-at="now"] .hd-days',
        )
        if (!days || !days.style.transform) return false
        const first = days.querySelector<HTMLElement>('.hd-cell')
        return first?.getAttribute('data-date')?.startsWith('2027-01-') ?? false
      },
      undefined,
      { timeout: 3000 },
    )
    await expect(heading(page, '1月')).toBeVisible({ timeout: 5000 })
    await waitZoomSettled(page, 'month')
    expect(warnings).toEqual([])
  })

  test('月历里点「+」存到别的月份：翻月动画照旧，控制台没有 flushSync 警告', async ({
    page,
  }) => {
    const warnings: string[] = []
    page.on('console', (message) => {
      const text = message.text()
      if (text.includes('flushSync was called from inside a lifecycle method')) {
        warnings.push(text)
      }
    })
    await gotoCalendar(page)
    await topAddButton(page).click()
    const sheet = dialog(page, '添加日程')
    await waitSheetIn(sheet)
    await fillEventTitle(sheet, '月历跨月')
    await setDateField(page, sheet, '日期', '2027-01-15')
    await sheet.getByRole('button', { name: '保存', exact: true }).click()
    await expect(sheet).toHaveCount(0)
    const pages = page.locator('.hd-cal .hd-pages')
    await page.waitForFunction(
      () => {
        const pages = document.querySelector<HTMLElement>(
          '.hd-cal .hd-pages',
        )
        return (
          pages?.hasAttribute('data-moving') === true &&
          pages.querySelector('.hd-page[data-at="next"] .hd-cell[data-date="2027-01-01"]') !==
            null
        )
      },
      undefined,
      { timeout: 3000 },
    )
    await expect(heading(page, '1月')).toBeVisible({ timeout: 5000 })
    await expect(pages).not.toHaveAttribute('data-moving', '')
    expect(warnings).toEqual([])
  })

  test('从年历返回还原进年历时选中的那天；点回原月份也选中那天，点别的月份照旧', async ({
    page,
  }) => {
    await gotoCalendarFromHome(page)
    await nowCell(page, '2026-12-18').click()
    await expect(nowCell(page, '2026-12-18')).toHaveAttribute(
      'aria-expanded',
      'true',
    )
    await enterYear(page)
    await page.goBack()
    await expect(heading(page, '12月')).toBeVisible({ timeout: 5000 })
    await waitZoomSettled(page, 'month')
    await expect(page.locator('.hd-dayview')).toHaveAttribute(
      'aria-label',
      '12月18日的安排',
    )
    await expect(nowCell(page, '2026-12-18')).toHaveAttribute(
      'data-selected',
      '',
    )

    await enterYear(page)
    await page.locator('.hd-mini[data-ym="2026-12"]').click()
    await expect(heading(page, '12月')).toBeVisible({ timeout: 5000 })
    await waitZoomSettled(page, 'month')
    await expect(page.locator('.hd-dayview')).toHaveAttribute(
      'aria-label',
      '12月18日的安排',
    )

    await enterYear(page)
    await page.locator('.hd-mini[data-ym="2026-3"]').click()
    await expect(heading(page, '3月')).toBeVisible({ timeout: 5000 })
    await waitZoomSettled(page, 'month')
    await expect(page.locator('.hd-dayview')).toHaveAttribute(
      'aria-label',
      '3月1日的安排',
    )
    await nowCell(page, '2026-03-15').click()
    await expect(nowCell(page, '2026-03-15')).toHaveAttribute(
      'aria-expanded',
      'true',
    )
    await enterYear(page)
    await page.goBack()
    await expect(heading(page, '3月')).toBeVisible({ timeout: 5000 })
    await waitZoomSettled(page, 'month')
    await expect(page.locator('.hd-dayview')).toHaveAttribute(
      'aria-label',
      '3月15日的安排',
    )

    await enterYear(page)
    await page.locator('.hd-mini[data-ym="2026-3"]').click()
    await expect(heading(page, '3月')).toBeVisible({ timeout: 5000 })
    await waitZoomSettled(page, 'month')
    await expect(page.locator('.hd-dayview')).toHaveAttribute(
      'aria-label',
      '3月15日的安排',
    )

    await enterYear(page)
    await page.locator('.hd-mini[data-ym="2026-12"]').click()
    await expect(heading(page, '12月')).toBeVisible({ timeout: 5000 })
    await waitZoomSettled(page, 'month')
    await expect(page.locator('.hd-dayview')).toHaveAttribute(
      'aria-label',
      '12月24日的安排',
    )
  })

  test('年历里两指碰一下没撑开：按着时不取日程，停稳后换回记下的月份和日子', async ({
    page,
  }) => {
    await gotoCalendarFromHome(page)
    await nowCell(page, '2026-12-18').click()
    await expect(nowCell(page, '2026-12-18')).toHaveAttribute(
      'aria-expanded',
      'true',
    )
    await enterYear(page)
    const requests: string[] = []
    page.on('request', (request) => {
      if (
        request.method() === 'GET' &&
        /\/api\/events\?/.test(request.url())
      ) {
        requests.push(request.url())
      }
    })
    await page.waitForLoadState('networkidle')
    const before = requests.length

    await pinchMini(page, '2026-3', 20, 21)
    await page.waitForTimeout(200)
    expect(requests.length).toBe(before)
    await page.evaluate(() => {
      ;(
        window as unknown as { __pinch: { release: () => void } }
      ).__pinch.release()
    })
    await waitZoomSettled(page, 'year')
    await expect(page.locator('.hd-dayview')).toHaveAttribute(
      'aria-label',
      '12月18日的安排',
    )
    await page.waitForTimeout(150)
    expect(requests.length).toBe(before)

    await topAddButton(page).click()
    const sheet = dialog(page, '添加日程')
    await waitSheetIn(sheet)
    await expect(
      sheet.getByRole('button', { name: /^日期：12月18日/ }),
    ).toBeVisible()
    await sheet.getByRole('button', { name: '取消', exact: true }).click()
    await expect(sheet).toHaveCount(0)

    await page.goBack()
    await expect(heading(page, '12月')).toBeVisible({ timeout: 5000 })
    await waitZoomSettled(page, 'month')
    await expect(page.locator('.hd-dayview')).toHaveAttribute(
      'aria-label',
      '12月18日的安排',
    )
    await expect(nowCell(page, '2026-12-18')).toHaveAttribute(
      'data-selected',
      '',
    )
  })

  test('年历里两指撑开进那个月：按着时不取日程，撑开就马上取', async ({
    page,
  }) => {
    await gotoCalendarFromHome(page)
    await enterYear(page)
    const requests: string[] = []
    page.on('request', (request) => {
      if (
        request.method() === 'GET' &&
        /\/api\/events\?/.test(request.url())
      ) {
        requests.push(request.url())
      }
    })
    await page.waitForLoadState('networkidle')
    const before = requests.length

    await pinchMini(page, '2026-3', 20, 40)
    await page.evaluate(() => {
      ;(
        window as unknown as { __pinch: { spread: () => void } }
      ).__pinch.spread()
    })
    await page.waitForTimeout(200)
    expect(requests.length).toBe(before)

    const marchRequest = page.waitForRequest(
      (request) =>
        request.method() === 'GET' &&
        /\/api\/events\?/.test(request.url()) &&
        request.url().includes('from=2026-02-01'),
      { timeout: 1500 },
    )
    await page.evaluate(() => {
      ;(
        window as unknown as { __pinch: { release: () => void } }
      ).__pinch.release()
    })
    await marchRequest
    expect(
      await zoomRoot(page).evaluate((element) =>
        element.hasAttribute('data-zooming'),
      ),
    ).toBe(true)
    await expect(heading(page, '3月')).toBeVisible({ timeout: 5000 })
    await waitZoomSettled(page, 'month')
    await expect(page.locator('.hd-dayview')).toHaveAttribute(
      'aria-label',
      '3月1日的安排',
    )
  })

  test('点开一天时点年份先收起那一天，返回一次回到月历，再返回才离开', async ({
    page,
  }) => {
    await gotoCalendarFromHome(page)
    await nowCell(page, TODAY).click()
    await expect(nowCell(page, TODAY)).toHaveAttribute(
      'aria-expanded',
      'true',
    )
    await page
      .locator('.hd-page[data-at="now"] .hd-days')
      .waitFor({ state: 'attached' })
    await yearButton(page).click()
    await expect(nowCell(page, TODAY)).toHaveAttribute(
      'aria-expanded',
      'false',
    )
    await expect(heading(page, '2026年')).toBeVisible({ timeout: 5000 })
    await waitZoomSettled(page, 'year')
    await page.goBack()
    await expect(heading(page, '12月')).toBeVisible()
    await waitZoomSettled(page, 'month')
    await expect(page).toHaveURL('/calendar')
    await expect(nowCell(page, TODAY)).toHaveAttribute(
      'aria-expanded',
      'false',
    )
    await page.goBack()
    await expect(page).toHaveURL('/')
    await expect(
      page.getByRole('heading', { name: '今天', level: 1 }),
    ).toBeVisible({ timeout: 15000 })
  })

  test('有弹窗开着时 Esc 和返回只管弹窗，系统返回一次只退一层', async ({
    page,
  }) => {
    await gotoCalendarFromHome(page)
    const addButton = topAddButton(page)
    await nowCell(page, TODAY).click()
    await expect(nowCell(page, TODAY)).toHaveAttribute(
      'aria-expanded',
      'true',
    )
    await addButton.click()
    await expect(dialog(page, '添加日程')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(dialog(page, '添加日程')).toHaveCount(0)
    await expect(nowCell(page, TODAY)).toHaveAttribute(
      'aria-expanded',
      'true',
    )
    await expect(heading(page, '12月')).toBeVisible()

    // 点开一天 + 弹窗，按返回先关弹窗，再按收起那一天
    await addButton.click()
    await expect(dialog(page, '添加日程')).toBeVisible()
    await page.goBack()
    await expect(dialog(page, '添加日程')).toHaveCount(0)
    await expect(page).toHaveURL('/calendar')
    await expect(nowCell(page, TODAY)).toHaveAttribute(
      'aria-expanded',
      'true',
    )
    await page.goBack()
    await expect(nowCell(page, TODAY)).toHaveAttribute(
      'aria-expanded',
      'false',
    )
    await expect(page).toHaveURL('/calendar')

    // 年历 + 弹窗，按返回先关弹窗，再按回月历，最后才离开
    await enterYear(page)
    await addButton.click()
    await expect(dialog(page, '添加日程')).toBeVisible()
    await page.goBack()
    await expect(dialog(page, '添加日程')).toHaveCount(0)
    await expect(heading(page, '2026年')).toBeVisible()
    await expect(page).toHaveURL('/calendar')
    await page.goBack()
    await expect(heading(page, '12月')).toBeVisible()
    await waitZoomSettled(page, 'month')
    await expect(page).toHaveURL('/calendar')
    await page.goBack()
    await expect(page).toHaveURL('/')
    await expect(
      page.getByRole('heading', { name: '今天', level: 1 }),
    ).toBeVisible({ timeout: 15000 })
  })

  test('翻月、点开一天、勾完成时年历不重新渲染；打开日历页只画屏幕附近的小月历', async ({
    page,
  }) => {
    await gotoCalendar(page, { events: [sampleEvent()] })
    await expect(page.locator('.hd-mini')).toHaveCount(252)
    const total = await page.locator('.hd-mini').count()
    expect(total).toBe(252)
    // 空闲时只先画今天那一年和前后各一年（最多 36 个），远处的年份不画
    await expect
      .poll(() =>
        page.evaluate(() => {
          const drawn = [
            ...document.querySelectorAll<HTMLElement>('.hd-mini'),
          ].filter((mini) => {
            const canvas = mini.querySelector('canvas')
            return canvas !== null && (canvas.width !== 300 || canvas.height !== 150)
          })
          const byYear: Record<string, number> = {}
          for (const mini of drawn) {
            const year = (mini.dataset.ym ?? '').split('-')[0] ?? ''
            byYear[year] = (byYear[year] ?? 0) + 1
          }
          return byYear
        }),
      )
      .toEqual({ '2025': 12, '2026': 12, '2027': 12 })
    const drawnFirst = await drawnMiniCount(page)
    expect(drawnFirst).toBeLessThanOrEqual(36)
    const farSize = await page.evaluate(() => {
      const canvas = document.querySelector<HTMLCanvasElement>(
        '.hd-mini[data-ym="2036-12"] canvas',
      )
      return canvas ? [canvas.width, canvas.height] : null
    })
    expect(farSize).toEqual([300, 150])

    await captureYearViewHooks(page)
    const pages = page.locator('.hd-cal .hd-pages')
    await dragHorizontal(page, pages, 'left')
    await expect(heading(page, '1月')).toBeVisible()
    await expect(pages).not.toHaveAttribute('data-moving', '')
    expect(await yearViewDidNotRender(page)).toBe(true)

    await dragHorizontal(page, pages, 'right')
    await expect(heading(page, '12月')).toBeVisible()
    await expect(pages).not.toHaveAttribute('data-moving', '')
    expect(await yearViewDidNotRender(page)).toBe(true)

    // 翻月松手后 350ms 内的点击会被当成滑动的余波忽略，等这段时间过去再点日期
    await page.clock.fastForward(400)
    await nowCell(page, TODAY).click()
    await expect(nowCell(page, TODAY)).toHaveAttribute(
      'aria-expanded',
      'true',
    )
    expect(await yearViewDidNotRender(page)).toBe(true)

    const row = page
      .locator('.hd-dayview .hd-row')
      .filter({ hasText: '开会' })
    const checkbox = row.getByRole('checkbox', { name: '完成：开会' })
    await checkbox.click()
    await expect(row).toHaveAttribute('data-done', '')
    expect(await yearViewDidNotRender(page)).toBe(true)

    await enterYear(page)
    expect(await drawnMiniCount(page)).toBeGreaterThan(0)
    expect(await drawnMiniCount(page)).toBeLessThan(total)
    await expect
      .poll(() =>
        page.evaluate(() => {
          const canvas = document.querySelector<HTMLCanvasElement>(
            '.hd-mini[data-ym="2026-12"] canvas',
          )
          return canvas ? canvas.width !== 300 || canvas.height !== 150 : false
        }),
      )
      .toBe(true)
  })

  test('还没等到页面空下来就点年份、按 Esc、两指捏、在别的月份点今天，都能进年历并画好小月历', async ({
    page,
  }) => {
    await page.clock.install({
      time: new Date('2026-12-24T09:00:00+08:00'),
    })
    await installHeldIdle(page)
    await mockCalendarAccount(page)
    const openCalendar = async (): Promise<void> => {
      await page.goto('/calendar')
      await expect(heading(page, '12月')).toBeVisible({ timeout: 15000 })
      await waitZoomSettled(page, 'month')
      await expect(page.locator('.hd-mini')).toHaveCount(0)
    }
    const expectYearReady = async (): Promise<void> => {
      await expect(heading(page, '2026年')).toBeVisible({ timeout: 5000 })
      await expect(page.locator('.hd-mini')).toHaveCount(252)
      await waitZoomSettled(page, 'year')
      await expect.poll(() => drawnMiniCount(page)).toBeGreaterThan(0)
    }

    await openCalendar()
    await yearButton(page).click()
    await expectYearReady()

    await openCalendar()
    await page.keyboard.press('Escape')
    await expectYearReady()

    await openCalendar()
    const days = page.locator('.hd-page[data-at="now"] .hd-days')
    const box = await days.boundingBox()
    if (!box) throw new Error('找不到月历')
    await page.evaluate(
      ({ cx, cy }) => {
        const target = document.elementFromPoint(cx, cy)
        if (!target) throw new Error('找不到月历')
        const fire = (
          type: string,
          id: number,
          x: number,
          y: number,
          primary: boolean,
        ): void => {
          target.dispatchEvent(
            new PointerEvent(type, {
              bubbles: true,
              cancelable: true,
              pointerId: id,
              pointerType: 'touch',
              isPrimary: primary,
              clientX: x,
              clientY: y,
              button: 0,
              buttons: type === 'pointerup' ? 0 : 1,
            }),
          )
        }
        fire('pointerdown', 1, cx - 50, cy, true)
        fire('pointerdown', 2, cx + 50, cy, false)
        fire('pointermove', 1, cx - 20, cy, true)
        fire('pointermove', 2, cx + 20, cy, false)
        fire('pointerup', 1, cx - 20, cy, true)
        fire('pointerup', 2, cx + 20, cy, false)
      },
      { cx: box.x + box.width / 2, cy: box.y + box.height / 2 },
    )
    await expectYearReady()

    await openCalendar()
    const pages = page.locator('.hd-cal .hd-pages')
    for (const month of ['1月', '2月', '3月']) {
      await dragHorizontal(page, pages, 'left')
      await expect(heading(page, month)).toBeVisible({ timeout: 5000 })
      await expect(pages).not.toHaveAttribute('data-moving', '')
    }
    await expect(page.locator('.hd-mini')).toHaveCount(0)
    await page.getByRole('button', { name: '今天', exact: true }).click()
    await expect(heading(page, '12月')).toBeVisible({ timeout: 5000 })
    await waitZoomSettled(page, 'month')
    await expect(page.locator('.hd-mini')).toHaveCount(252)
    await expect.poll(() => drawnMiniCount(page)).toBeGreaterThan(0)
  })

  test('进出年历、上下滚年历都不多请求日程；进了别的月份才照原来的规则取', async ({
    page,
  }) => {
    await gotoCalendarFromHome(page)
    const requests: string[] = []
    page.on('request', (request) => {
      if (
        request.method() === 'GET' &&
        /\/api\/events\?/.test(request.url())
      ) {
        requests.push(request.url())
      }
    })
    await page.waitForLoadState('networkidle')
    // 初次取本月范围可能在挂监听前已经发出，先触发一次稳定状态
    const before = requests.length
    await enterYear(page)
    await page.evaluate(() => {
      const year = document.querySelector<HTMLElement>('.hd-year')
      if (!year) return
      year.scrollTop = 0
      year.dispatchEvent(new Event('scroll'))
    })
    await page.waitForTimeout(150)
    await page.evaluate(() => {
      const year = document.querySelector<HTMLElement>('.hd-year')
      if (!year) return
      year.scrollTop = 6000
      year.dispatchEvent(new Event('scroll'))
    })
    await page.waitForTimeout(150)
    expect(requests.length).toBe(before)

    await page.goBack()
    await expect(heading(page, '12月')).toBeVisible()
    await waitZoomSettled(page, 'month')
    await page.waitForTimeout(200)
    expect(requests.length).toBe(before)

    await enterYear(page)
    await page.locator('.hd-mini[data-ym="2026-3"]').click()
    await expect(heading(page, '3月')).toBeVisible({ timeout: 5000 })
    await waitZoomSettled(page, 'month')
    await expect
      .poll(() => requests.some((url) => url.includes('from=2026-02-01')))
      .toBe(true)
    const march = requests.find((url) => url.includes('from=2026-02-01'))
    expect(march).toContain('to=2026-04-30')
  })

  test('12 月进年历，在 3 月小月历上轻捏一下再返回，回到 12 月', async ({
    page,
  }) => {
    await gotoCalendarFromHome(page)
    await enterYear(page)
    const mini = page.locator('.hd-mini[data-ym="2026-3"]')
    // 显式把年历滚到 2026 年开头，两个浏览器的 scrollIntoView 位置一致
    await scrollYearTo(page, 2026)
    await expect(heading(page, '2026年')).toBeVisible()
    await page.waitForTimeout(100)
    const box = await mini.locator('canvas').boundingBox()
    expect(box).not.toBeNull()
    if (box) {
      const cx = box.x + box.width / 2
      const cy = box.y + box.height / 2
      await page.evaluate(
        ({ cx, cy }) => {
          const target = document.elementFromPoint(cx, cy)
          if (!target) throw new Error('找不到 3 月小月历')
          const fire = (
            type: string,
            id: number,
            x: number,
            y: number,
            primary: boolean,
          ): void => {
            target.dispatchEvent(
              new PointerEvent(type, {
                bubbles: true,
                cancelable: true,
                pointerId: id,
                pointerType: 'touch',
                isPrimary: primary,
                clientX: x,
                clientY: y,
                button: 0,
                buttons: type === 'pointerup' ? 0 : 1,
              }),
            )
          }
          fire('pointerdown', 1, cx - 20, cy, true)
          fire('pointerdown', 2, cx + 20, cy, false)
          fire('pointermove', 1, cx - 21, cy, true)
          fire('pointermove', 2, cx + 21, cy, false)
          fire('pointerup', 1, cx - 21, cy, true)
          fire('pointerup', 2, cx + 21, cy, false)
        },
        { cx, cy },
      )
    }
    await waitZoomSettled(page, 'year')
    await expect(heading(page, '2026年')).toBeVisible()
    await expect(page.locator('.hd-dayview')).toHaveAttribute(
      'aria-label',
      '12月24日的安排',
    )
    await page.goBack()
    await expect(heading(page, '12月')).toBeVisible()
    await waitZoomSettled(page, 'month')
    await expect(page).toHaveURL('/calendar')
    await expect(page.locator('.hd-dayview')).toHaveAttribute(
      'aria-label',
      '12月24日的安排',
    )
  })

  test('进年历的动画没停时按返回：等停稳再缩回去，没离开日历页，再按一次才离开', async ({
    page,
  }) => {
    await gotoCalendarFromHome(page)
    await waitZoomSettled(page, 'month')
    await yearButton(page).click()
    await page.waitForTimeout(100)
    expect(
      await zoomRoot(page).evaluate((element) =>
        element.hasAttribute('data-zooming'),
      ),
    ).toBe(true)
    await page.goBack()
    await expect(heading(page, '12月')).toBeVisible({ timeout: 5000 })
    await waitZoomSettled(page, 'month')
    await expect(page).toHaveURL('/calendar')
    await page.goBack()
    await expect(page).toHaveURL('/')
    await expect(
      page.getByRole('heading', { name: '今天', level: 1 }),
    ).toBeVisible({ timeout: 15000 })
  })

  test('切到周视图再切回来，点开一天按 Esc 只收起，再按才进年历', async ({
    page,
  }) => {
    await gotoCalendar(page)
    const viewGroup = page.getByRole('radiogroup', { name: '看哪种' })
    await viewGroup.getByRole('radio', { name: '周', exact: true }).click()
    await expect(heading(page, '12月')).toBeVisible()
    await expect(
      page.locator('.hd-cal.hd-time[data-kind="week"]'),
    ).toBeVisible()
    await viewGroup.getByRole('radio', { name: '月', exact: true }).click()
    await expect(heading(page, '12月')).toBeVisible()
    await waitZoomSettled(page, 'month')

    await nowCell(page, TODAY).click()
    await expect(nowCell(page, TODAY)).toHaveAttribute(
      'aria-expanded',
      'true',
    )
    await page.keyboard.press('Escape')
    await expect(nowCell(page, TODAY)).toHaveAttribute(
      'aria-expanded',
      'false',
    )
    await waitZoomSettled(page, 'month')
    await expect(heading(page, '12月')).toBeVisible()

    await page.keyboard.press('Escape')
    await expect(heading(page, '2026年')).toBeVisible()
    await waitZoomSettled(page, 'year')
  })

  test('读屏播报「年历」「2026年12月」在 .hd-cal 外面', async ({
    page,
  }) => {
    await gotoCalendar(page)
    const live = page.locator(
      '.hd-zoom__stage > [aria-live="polite"]',
    )
    await expect(live).toHaveText('2026年12月')
    await expect(
      page.locator('.hd-cal [aria-live="polite"]'),
    ).toHaveCount(0)
    await enterYear(page)
    await expect(live).toHaveText('2026年，年历')
    await expect(page.locator('.hd-cal')).toHaveAttribute('inert', '')
  })

  test('从隔两个月的月份点今天后马上进年历：点年份或按 Esc 都不会把今天带到别的月份', async ({
    page,
  }) => {
    await gotoCalendar(page)
    const pages = page.locator('.hd-cal .hd-pages')
    for (const month of ['1月', '2月', '3月']) {
      await dragHorizontal(page, pages, 'left')
      await expect(heading(page, month)).toBeVisible({ timeout: 5000 })
      await expect(pages).not.toHaveAttribute('data-moving', '')
    }
    await waitZoomSettled(page, 'month')

    // 点今天以后 0.1 秒内点年份（同一段同步操作，动画还没走到 show）
    await page.evaluate(() => {
      const today = [...document.querySelectorAll('button')].find(
        (item) =>
          item.querySelector('.hd-btn__label')?.textContent?.trim() === '今天',
      )
      const year = [...document.querySelectorAll('button')].find((item) =>
        /^看 \d{4} 年的年历$/.test(item.getAttribute('aria-label') ?? ''),
      )
      if (!today || !year) throw new Error('找不到今天或年份按钮')
      today.click()
      year.click()
    })
    await expect(heading(page, '2027年')).toBeVisible({ timeout: 5000 })
    await waitZoomSettled(page, 'year')
    await page.locator('.hd-mini[data-ym="2027-3"]').click()
    await expect(heading(page, '3月')).toBeVisible({ timeout: 5000 })
    await waitZoomSettled(page, 'month')
    await expect(page.locator('.hd-dayview')).toHaveAttribute(
      'aria-label',
      '3月1日的安排',
    )
    await expectAddDefaultDate(page, /^日期：2027年3月1日/)

    // 还在隔两个月的 3 月，再试按 Esc
    await page.evaluate(() => {
      const today = [...document.querySelectorAll('button')].find(
        (item) =>
          item.querySelector('.hd-btn__label')?.textContent?.trim() === '今天',
      )
      if (!today) throw new Error('找不到今天')
      today.click()
      window.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'Escape',
          bubbles: true,
          cancelable: true,
        }),
      )
    })
    await expect(heading(page, '2027年')).toBeVisible({ timeout: 5000 })
    await waitZoomSettled(page, 'year')
    await page.locator('.hd-mini[data-ym="2027-1"]').click()
    await expect(heading(page, '1月')).toBeVisible({ timeout: 5000 })
    await waitZoomSettled(page, 'month')
    await expect(page.locator('.hd-dayview')).toHaveAttribute(
      'aria-label',
      '1月1日的安排',
    )
    await expectAddDefaultDate(page, /^日期：2027年1月1日/)
  })

  test('上个月、下个月、跨年相邻点今天直接翻页回来；隔两个月才缩回年历再放大', async ({
    page,
  }) => {
    await gotoCalendar(page)
    const pages = page.locator('.hd-cal .hd-pages')
    const today = page.getByRole('button', { name: '今天', exact: true })
    const expectTodaySelected = async (): Promise<void> => {
      await expect(heading(page, '12月')).toBeVisible({ timeout: 5000 })
      await waitPagerSettled(page)
      await waitZoomSettled(page, 'month')
      await expect(nowCell(page, TODAY)).toHaveAttribute('aria-current', 'date')
      await expect(
        page.locator('.hd-page[data-at="now"] .hd-cell[data-selected]'),
      ).toHaveCount(0)
      await expect(page.locator('.hd-dayview')).toHaveAttribute(
        'aria-label',
        '12月24日的安排',
      )
      await expect(page.locator('.hd-leaf:not([data-idle])')).toHaveCount(0)
    }

    // 上个月（11 月）：直接翻回 12 月
    await dragHorizontal(page, pages, 'right')
    await waitPagerSettled(page)
    await expect(heading(page, '11月')).toBeVisible({ timeout: 5000 })
    await waitZoomSettled(page, 'month')
    await startTodayPathProbe(page)
    await today.click()
    await expectTodaySelected()
    const previous = await readTodayPathProbe(page)
    expect(previous.moving).toBe(true)
    expect(previous.zooming).toBe(false)
    expect(previous.nearYear).toBe(false)
    expect(previous.viewYear).toBe(false)

    // 下个月（跨年的 2027 年 1 月）：直接翻回 2026 年 12 月
    await dragHorizontal(page, pages, 'left')
    await waitPagerSettled(page)
    await expect(heading(page, '1月')).toBeVisible({ timeout: 5000 })
    await expect(
      page.getByRole('button', { name: '看 2027 年的年历', exact: true }),
    ).toBeVisible()
    await waitZoomSettled(page, 'month')
    await startTodayPathProbe(page)
    await today.click()
    await expectTodaySelected()
    expect(
      page.getByRole('button', { name: '看 2026 年的年历', exact: true }),
    ).toBeVisible()
    const next = await readTodayPathProbe(page)
    expect(next.moving).toBe(true)
    expect(next.zooming).toBe(false)
    expect(next.nearYear).toBe(false)
    expect(next.viewYear).toBe(false)

    // 隔两个月（10 月）：先缩回年历，再放大进本月
    for (const month of ['11月', '10月']) {
      await dragHorizontal(page, pages, 'right')
      await waitPagerSettled(page)
      await expect(heading(page, month)).toBeVisible({ timeout: 5000 })
    }
    await waitZoomSettled(page, 'month')
    await startTodayPathProbe(page)
    await today.click()
    await expectTodaySelected()
    const far = await readTodayPathProbe(page)
    expect(far.zooming).toBe(true)
    expect(far.moving).toBe(false)
  })

  test('放大进 3 月还没完时点今天被忽略，放完再进年历点 5 月选 5月1日', async ({
    page,
  }) => {
    await gotoCalendar(page)
    await waitZoomSettled(page, 'month')
    await enterYear(page)

    await page.locator('.hd-mini[data-ym="2026-3"]').click()
    await page.waitForFunction(
      () =>
        document
          .querySelector('.hd-zoom')
          ?.hasAttribute('data-zooming') === true,
    )
    await clickTodayByDom(page)
    await expect(heading(page, '3月')).toBeVisible({ timeout: 5000 })
    await waitZoomSettled(page, 'month')
    await expect(page.locator('.hd-dayview')).toHaveAttribute(
      'aria-label',
      '3月1日的安排',
    )

    await enterYear(page)
    await page.locator('.hd-mini[data-ym="2026-5"]').click()
    await expect(heading(page, '5月')).toBeVisible({ timeout: 5000 })
    await waitZoomSettled(page, 'month')
    await expect(page.locator('.hd-dayview')).toHaveAttribute(
      'aria-label',
      '5月1日的安排',
    )
    await expectAddDefaultDate(page, /^日期：5月1日/)
  })

  test('进年历途中保存到别的月份：被忽略的放大不留下待用日期', async ({
    page,
  }) => {
    await gotoCalendar(page)
    await waitZoomSettled(page, 'month')
    await topAddButton(page).click()
    const sheet = dialog(page, '添加日程')
    await waitSheetIn(sheet)
    await fillEventTitle(sheet, '途中保存')
    await setDateField(page, sheet, '日期', '2027-01-15')

    // 进年历的缩放还没停时保存：这时放大进 1 月会被设计代码忽略
    await page.evaluate(() => {
      const year = [...document.querySelectorAll('button')].find((item) =>
        /^看 \d{4} 年的年历$/.test(item.getAttribute('aria-label') ?? ''),
      )
      const save = [...document.querySelectorAll('button')].find(
        (item) =>
          item.querySelector('.hd-btn__label')?.textContent?.trim() === '保存',
      )
      if (!year || !save) throw new Error('找不到年份或保存按钮')
      year.click()
      save.click()
    })
    await expect(sheet).toHaveCount(0)
    await expect(heading(page, '2026年')).toBeVisible({ timeout: 5000 })
    await waitZoomSettled(page, 'year')

    await page.locator('.hd-mini[data-ym="2026-5"]').click()
    await expect(heading(page, '5月')).toBeVisible({ timeout: 5000 })
    await waitZoomSettled(page, 'month')
    await expect(page.locator('.hd-dayview')).toHaveAttribute(
      'aria-label',
      '5月1日的安排',
    )
    await expectAddDefaultDate(page, /^日期：5月1日/)
  })

  test('丢了一根手指的松手以后，单指点月份照常，年历换回原来的日子', async ({
    page,
  }) => {
    await gotoCalendar(page)
    await nowCell(page, '2026-12-18').click()
    await expect(nowCell(page, '2026-12-18')).toHaveAttribute(
      'aria-expanded',
      'true',
    )
    await enterYear(page)

    await touchMiniTwoDownOneUp(page, '2026-3')
    await waitZoomSettled(page, 'year')
    // 新的一次主手指按下会把上一次没收到松手的手指清掉，年历换回原来的日子
    await touchMiniSinglePress(page, '2026-5')
    await expect
      .poll(() => page.locator('.hd-dayview').getAttribute('aria-label'))
      .toBe('12月18日的安排')

    await page.waitForTimeout(400)
    await page.locator('.hd-mini[data-ym="2026-5"]').click()
    await expect(heading(page, '5月')).toBeVisible({ timeout: 5000 })
    await waitZoomSettled(page, 'month')
    await expect(page.locator('.hd-dayview')).toHaveAttribute(
      'aria-label',
      '5月1日的安排',
    )
  })

  test('减少动态效果时两指捏进年历，换底色后小月历重画', async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await gotoCalendar(page)
    await waitZoomSettled(page, 'month')

    const days = page.locator('.hd-page[data-at="now"] .hd-days')
    const box = await days.boundingBox()
    if (!box) throw new Error('找不到月历')
    await page.evaluate(
      ({ cx, cy }) => {
        const target = document.elementFromPoint(cx, cy)
        if (!target) throw new Error('找不到月历')
        const fire = (
          type: string,
          id: number,
          x: number,
          y: number,
          primary: boolean,
        ): void => {
          target.dispatchEvent(
            new PointerEvent(type, {
              bubbles: true,
              cancelable: true,
              pointerId: id,
              pointerType: 'touch',
              isPrimary: primary,
              clientX: x,
              clientY: y,
              button: 0,
              buttons: type === 'pointerup' ? 0 : 1,
            }),
          )
        }
        fire('pointerdown', 1, cx - 60, cy, true)
        fire('pointerdown', 2, cx + 60, cy, false)
        fire('pointermove', 1, cx - 25, cy, true)
        fire('pointermove', 2, cx + 25, cy, false)
        ;(
          window as unknown as {
            __pinchMonth?: { release: () => void }
          }
        ).__pinchMonth = {
          release: () => {
            fire('pointerup', 1, cx - 25, cy, true)
            fire('pointerup', 2, cx + 25, cy, false)
          },
        }
      },
      { cx: box.x + box.width / 2, cy: box.y + box.height / 2 },
    )
    // 手指还按着、画面还没进 data-zooming，先让下一帧检查跑过
    await nextFrames(page)
    await nextFrames(page)
    await page.evaluate(() => {
      ;(
        window as unknown as { __pinchMonth: { release: () => void } }
      ).__pinchMonth.release()
    })
    await waitZoomSettled(page, 'year')

    const october = page.locator('.hd-mini[data-ym="2026-10"]')
    await october.scrollIntoViewIfNeeded()
    await expect
      .poll(() => holidayPixelCount(page, '2026-10', 1))
      .toBeGreaterThan(100)
    const lightChecksum = await canvasChecksum(page, '2026-10')

    await page.evaluate(() => {
      document.documentElement.setAttribute('data-paper', 'dark')
    })
    await expect(page.locator('html')).toHaveAttribute('data-paper', 'dark')
    await expect
      .poll(() => holidayPixelCount(page, '2026-10', 1, '#36501F'))
      .toBeGreaterThan(100)
    expect(await canvasChecksum(page, '2026-10')).not.toBe(lightChecksum)
  })

  test('点小月历回月历停稳后年历睡下去：换底色不重画，再进年历颜色是新的', async ({
    page,
  }) => {
    await gotoCalendar(page)
    await enterYear(page)
    const october = page.locator('.hd-mini[data-ym="2026-10"]')
    await october.scrollIntoViewIfNeeded()
    await expect
      .poll(() => holidayPixelCount(page, '2026-10', 1))
      .toBeGreaterThan(100)
    const lightChecksum = await canvasChecksum(page, '2026-10')

    await october.click()
    await expect(heading(page, '10月')).toBeVisible({ timeout: 5000 })
    await waitZoomSettled(page, 'month')
    await expect.poll(() => yearViewActive(page)).toBe(false)

    await page.evaluate(() => {
      document.documentElement.setAttribute('data-paper', 'dark')
    })
    await expect(page.locator('html')).toHaveAttribute('data-paper', 'dark')
    await nextFrames(page)
    expect(await canvasChecksum(page, '2026-10')).toBe(lightChecksum)

    await enterYear(page)
    await expect.poll(() => yearViewActive(page)).toBe(true)
    const octoberAgain = page.locator('.hd-mini[data-ym="2026-10"]')
    await octoberAgain.scrollIntoViewIfNeeded()
    await expect
      .poll(() => holidayPixelCount(page, '2026-10', 1, '#36501F'))
      .toBeGreaterThan(100)
    expect(await canvasChecksum(page, '2026-10')).not.toBe(lightChecksum)
  })

  test('年历页头写正在看的那一年，滚动时标题、播报和小标题跟着变', async ({
    page,
  }) => {
    await gotoCalendar(page)
    await enterYear(page)
    const live = page.locator('.hd-zoom__stage > [aria-live="polite"]')
    await expect(heading(page, '2026年')).toBeVisible()
    await expect(live).toHaveText('2026年，年历')

    const before = await yearHeadingState(page, 2026)
    expect(before.top).toBe(true)
    expect(before.texts).toEqual(['2026年', '丙午马年'])
    expect(before.opacities).toEqual(['0', '1'])
    expect(before.widths[0]).toBeLessThanOrEqual(0.5)

    await scrollYearTo(page, 2027)
    await expect(heading(page, '2027年')).toBeVisible()
    await expect(live).toHaveText('2027年，年历')
    const at2027 = await yearHeadingState(page, 2027)
    expect(at2027.top).toBe(true)
    expect(at2027.texts).toEqual(['2027年', '丁未羊年'])
    expect(at2027.opacities).toEqual(['0', '1'])
    expect(at2027.widths[0]).toBeLessThanOrEqual(0.5)
    const back2026 = await yearHeadingState(page, 2026)
    expect(back2026.top).toBe(false)
    expect(back2026.texts).toEqual(['2026年', '丙午马年'])
    expect(back2026.opacities).toEqual(['1', '1'])
    expect(back2026.widths[0]).toBeGreaterThan(0)

    await scrollYearTo(page, 2026)
    await expect(heading(page, '2026年')).toBeVisible()
    await expect(live).toHaveText('2026年，年历')
    const again2026 = await yearHeadingState(page, 2026)
    expect(again2026.top).toBe(true)
    expect(again2026.opacities).toEqual(['0', '1'])
    const again2027 = await yearHeadingState(page, 2027)
    expect(again2027.top).toBe(false)
    expect(again2027.opacities).toEqual(['1', '1'])
    expect(again2027.widths[0]).toBeGreaterThan(0)

    // 换一天让 YearView 重新渲染一次，小标题的 data-top 不能丢
    await page.clock.setFixedTime(new Date('2026-12-25T09:00:00+08:00'))
    await page.evaluate(() => {
      document.dispatchEvent(new Event('visibilitychange'))
    })
    await expect(heading(page, '2026年')).toBeVisible()
    const afterRerender = await yearHeadingState(page, 2026)
    expect(afterRerender.top).toBe(true)
    expect(afterRerender.opacities).toEqual(['0', '1'])

    await page.locator('.hd-mini[data-ym="2026-12"]').click()
    await expect(heading(page, '12月')).toBeVisible({ timeout: 5000 })
    await waitZoomSettled(page, 'month')
    await expect(live).toHaveText('2026年12月')
  })

  test('上下滚年历时 YearView 不重新渲染', async ({ page }) => {
    await gotoCalendar(page)
    await enterYear(page)
    await captureYearViewHooks(page)

    await scrollYearTo(page, 2027)
    await expect(heading(page, '2027年')).toBeVisible()
    expect(await yearViewDidNotRender(page)).toBe(true)

    await scrollYearTo(page, 2026)
    await expect(heading(page, '2026年')).toBeVisible()
    expect(await yearViewDidNotRender(page)).toBe(true)
  })

  test('从 2027年3月点年份、按 Esc 进年历，标题每一帧都是 2027年', async ({
    page,
  }) => {
    await installTitleProbe(page)
    await gotoCalendar(page)
    await enterYear(page)
    await page.locator('.hd-mini[data-ym="2027-3"]').click()
    await expect(heading(page, '3月')).toBeVisible({ timeout: 5000 })
    await waitZoomSettled(page, 'month')

    await startTitleProbe(page)
    await yearButton(page).click()
    await expect(heading(page, '2027年')).toBeVisible({ timeout: 5000 })
    await waitZoomSettled(page, 'year')
    const byButton = await readTitleFrames(page)
    expect(byButton.length).toBeGreaterThan(0)
    expect(byButton.every((text) => text === '2027年'), JSON.stringify(byButton)).toBe(
      true,
    )

    await page.locator('.hd-mini[data-ym="2027-3"]').click()
    await expect(heading(page, '3月')).toBeVisible({ timeout: 5000 })
    await waitZoomSettled(page, 'month')
    await startTitleProbe(page)
    await page.keyboard.press('Escape')
    await expect(heading(page, '2027年')).toBeVisible({ timeout: 5000 })
    await waitZoomSettled(page, 'year')
    const byEscape = await readTitleFrames(page)
    expect(byEscape.length).toBeGreaterThan(0)
    expect(
      byEscape.every((text) => text === '2027年'),
      JSON.stringify(byEscape),
    ).toBe(true)

    await page.locator('.hd-mini[data-ym="2027-3"]').click()
    await expect(heading(page, '3月')).toBeVisible({ timeout: 5000 })
    await waitZoomSettled(page, 'month')
    await startTitleProbe(page)
    await pinchMonthIntoYear(page)
    await expect(heading(page, '2027年')).toBeVisible({ timeout: 5000 })
    await waitZoomSettled(page, 'year')
    const byPinch = await readTitleFrames(page)
    expect(byPinch.length).toBeGreaterThan(0)
    expect(byPinch.every((text) => text === '2027年'), JSON.stringify(byPinch)).toBe(
      true,
    )
  })

  test('年份还没建好时从 2027年3月点进年历，标题每一帧都是 2027年', async ({
    page,
  }) => {
    await installTitleProbe(page)
    await page.clock.install({
      time: new Date('2026-12-24T09:00:00+08:00'),
    })
    await installHeldIdle(page)
    await mockCalendarAccount(page)
    await page.goto('/calendar')
    await expect(heading(page, '12月')).toBeVisible({ timeout: 15000 })
    await waitZoomSettled(page, 'month')
    await expect(page.locator('.hd-mini')).toHaveCount(0)
    const pages = page.locator('.hd-cal .hd-pages')
    for (const month of ['1月', '2月', '3月']) {
      await dragHorizontal(page, pages, 'left')
      await expect(heading(page, month)).toBeVisible({ timeout: 5000 })
      await expect(pages).not.toHaveAttribute('data-moving', '')
      await waitZoomSettled(page, 'month')
    }
    await expect(page.locator('.hd-mini')).toHaveCount(0)

    await startTitleProbe(page)
    await yearButton(page).click()
    await expect(heading(page, '2027年')).toBeVisible({ timeout: 5000 })
    await expect(page.locator('.hd-mini')).toHaveCount(252)
    await waitZoomSettled(page, 'year')
    const frames = await readTitleFrames(page)
    expect(frames.length).toBeGreaterThan(0)
    expect(frames.every((text) => text === '2027年'), JSON.stringify(frames)).toBe(
      true,
    )
  })

  test('从 2027年3月在别的月份点今天，年历标题露出来的第一帧就是 2027年', async ({
    page,
  }) => {
    await installTitleProbe(page)
    await gotoCalendar(page)
    await enterYear(page)
    await page.locator('.hd-mini[data-ym="2027-3"]').click()
    await expect(heading(page, '3月')).toBeVisible({ timeout: 5000 })
    await waitZoomSettled(page, 'month')

    await startTitleProbe(page)
    await page.getByRole('button', { name: '今天', exact: true }).click()
    await expect(heading(page, '12月')).toBeVisible({ timeout: 5000 })
    await waitZoomSettled(page, 'month')
    const frames = await readTitleFrames(page)
    expect(frames.length).toBeGreaterThan(0)
    expect(frames[0], JSON.stringify(frames)).toBe('2027年')
    const firstTodayYear = frames.indexOf('2026年')
    expect(firstTodayYear, JSON.stringify(frames)).toBeGreaterThan(0)
    expect(
      frames.slice(0, firstTodayYear).every((text) => text === '2027年'),
      JSON.stringify(frames),
    ).toBe(true)
    expect(
      frames.slice(firstTodayYear).every((text) => text === '2026年'),
      JSON.stringify(frames),
    ).toBe(true)
  })

  test('换到更远的年份（年份范围加长）以后，标题照样跟着滚', async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await gotoCalendar(page)
    await enterYear(page)
    await topAddButton(page).click()
    const sheet = dialog(page, '添加日程')
    await waitSheetIn(sheet)
    await fillEventTitle(sheet, '远处加的')
    await field(sheet, '日期').locator('button.hd-input--pick').click()
    await jumpDatePanel(page, 2015, 3)
    const day = dialog(page, '选日期').locator(
      'button.hd-day[data-date="2015-03-01"]',
    )
    await day.click()
    await dialog(page, '选日期')
      .getByRole('button', { name: '确定', exact: true })
      .click()
    await expect(dialog(page, '选日期')).toHaveCount(0)
    await sheet.getByRole('button', { name: '保存', exact: true }).click()
    await expect(sheet).toHaveCount(0)
    await expect(heading(page, '3月')).toBeVisible({ timeout: 5000 })
    await waitZoomSettled(page, 'month')
    await expect(nowCell(page, '2015-03-01')).toHaveAttribute(
      'data-selected',
      '',
    )

    await enterYear(page, 2015)
    await expect(page.locator('.hd-mini[data-ym="2015-12"]')).toHaveCount(1)
    await scrollYearTo(page, 2016)
    await expect(heading(page, '2016年')).toBeVisible()
    await scrollYearTo(page, 2015)
    await expect(heading(page, '2015年')).toBeVisible()
    const live = page.locator('.hd-zoom__stage > [aria-live="polite"]')
    await expect(live).toHaveText('2015年，年历')
  })

  test('往后滚到 2036 年：页头写的年份和贴在顶上的那一年都对', async ({
    page,
  }) => {
    await gotoCalendar(page)
    await enterYear(page)
    await scrollYearTo(page, 2036)
    await expect(heading(page, '2036年')).toBeVisible()
    const state = await yearHeadingState(page, 2036)
    expect(state.top).toBe(true)
    expect(state.opacities).toEqual(['0', '1'])
    expect(await yearTopInView(page)).toBe(2036)
    await expect(page.locator('.hd-zoom__stage > [aria-live="polite"]')).toHaveText(
      '2036年，年历',
    )
  })

  test('年份范围变了会拆掉旧的页头重新接，标题和小标题对到新的第一年', async ({
    page,
  }) => {
    await gotoCalendar(page)
    await nowCell(page, '2026-12-18').click()
    await enterYear(page)
    await scrollYearTo(page, 2016)
    await expect(heading(page, '2016年')).toBeVisible()
    expect((await yearHeadingState(page, 2016)).top).toBe(true)

    await page.clock.setFixedTime(new Date('2038-12-24T09:00:00+08:00'))
    await page.evaluate(() => {
      document.dispatchEvent(new Event('visibilitychange'))
    })
    await expect(heading(page, '2026年')).toBeVisible({ timeout: 5000 })
    await expect(page.locator('.hd-mini[data-ym="2016-5"]')).toHaveCount(0)
    await expect(page.locator('.hd-mini[data-ym="2048-12"]')).toHaveCount(1)
    const state = await yearHeadingState(page, 2026)
    expect(state.top).toBe(true)
    expect(state.opacities).toEqual(['0', '1'])
    const live = page.locator('.hd-zoom__stage > [aria-live="polite"]')
    await expect(live).toHaveText('2026年，年历')
  })

  test('从 2027年12月进年历，那一年放不下摆在中间时以 attachYearTitle 报的为准', async ({
    page,
  }) => {
    await installTitleProbe(page)
    await page.setViewportSize({ width: 390, height: 600 })
    await gotoCalendar(page)
    await enterYear(page)
    await page.locator('.hd-mini[data-ym="2027-12"]').click()
    await expect(heading(page, '12月')).toBeVisible({ timeout: 5000 })
    await waitZoomSettled(page, 'month')
    await page.emulateMedia({ reducedMotion: 'reduce' })

    await startTitleProbe(page)
    await yearButton(page).click()
    await waitZoomSettled(page, 'year')
    const top = await yearTopInView(page)
    await expect(heading(page, `${top}年`)).toBeVisible({ timeout: 5000 })
    const y2027 = await page.evaluate(() => {
      const root = document.querySelector<HTMLElement>('.hd-year')
      const section = root?.querySelector<HTMLElement>(
        'section[aria-label="2027年"]',
      )
      return root && section
        ? { scrollTop: root.scrollTop, offsetTop: section.offsetTop }
        : null
    })
    expect(y2027).not.toBeNull()
    expect(y2027?.scrollTop).toBeGreaterThan(y2027?.offsetTop ?? 0)
    const frames = await readTitleFrames(page)
    expect(frames.length).toBeGreaterThan(0)
    expect(
      frames.every((text) => text === `${top}年`),
      JSON.stringify(frames),
    ).toBe(true)
  })

  test('320 宽、125% 字号，浅色和夜间，标题不换行、没有横向滚动', async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.setViewportSize({ width: 320, height: 844 })
    await gotoCalendar(page)
    await page.evaluate(() => {
      document.documentElement.style.fontSize = '125%'
    })
    await enterYear(page)

    const metrics = async (): Promise<{
      text: string
      height: number
      lineHeight: number
      fontSize: number
      docScrollWidth: number
      docClientWidth: number
      bodyScrollWidth: number
      yearScrollWidth: number
      yearClientWidth: number
    }> =>
      page.evaluate(() => {
        const span = document.querySelector<HTMLElement>(
          '.hd-zoom h1 [data-when="year"]',
        )
        if (!span) throw new Error('找不到年历标题')
        const style = getComputedStyle(span)
        const fontSize = Number.parseFloat(style.fontSize)
        const rawLineHeight = Number.parseFloat(style.lineHeight)
        const lineHeight = Number.isFinite(rawLineHeight)
          ? rawLineHeight
          : fontSize * 1.2
        const year = document.querySelector<HTMLElement>('.hd-year')
        const doc = document.documentElement
        return {
          text: (span.textContent ?? '').trim(),
          height: span.getBoundingClientRect().height,
          lineHeight,
          fontSize,
          docScrollWidth: doc.scrollWidth,
          docClientWidth: doc.clientWidth,
          bodyScrollWidth: document.body.scrollWidth,
          yearScrollWidth: year?.scrollWidth ?? 0,
          yearClientWidth: year?.clientWidth ?? 0,
        }
      })

    const check = async (): Promise<void> => {
      await nextFrames(page)
      const result = await metrics()
      expect(
        Math.round(result.height / result.lineHeight),
        JSON.stringify(result),
      ).toBe(1)
      expect(result.height, JSON.stringify(result)).toBeLessThanOrEqual(
        result.lineHeight * 1.5,
      )
      expect(result.docScrollWidth, JSON.stringify(result)).toBeLessThanOrEqual(
        result.docClientWidth,
      )
      expect(
        result.bodyScrollWidth,
        JSON.stringify(result),
      ).toBeLessThanOrEqual(result.docClientWidth)
      expect(
        result.yearScrollWidth,
        JSON.stringify(result),
      ).toBeLessThanOrEqual(result.yearClientWidth + 1)
    }

    for (const base of ['light', 'dark'] as const) {
      await page.evaluate((paper) => {
        document.documentElement.setAttribute('data-paper', paper)
      }, base)
      await scrollYearTo(page, 2026)
      await expect(heading(page, '2026年')).toBeVisible()
      await expect.poll(async () => (await metrics()).text).toBe('2026年')
      await check()
      await scrollYearTo(page, 2027)
      await expect(heading(page, '2027年')).toBeVisible()
      await expect.poll(async () => (await metrics()).text).toBe('2027年')
      await check()
    }
  })

  test('缩放时根上不写 --hd- 变量、屏幕外的年份藏起来，停稳后都看得见且不留透明度和位移', async ({
    page,
  }) => {
    await gotoCalendar(page)
    await waitZoomSettled(page, 'month')

    // 月历进年历
    await startZoomAudit(page)
    await enterYear(page)
    expectZoomAudit(await stopZoomAudit(page))
    await expectZoomSettledClean(page, 'year')

    // 年历回月历
    await startZoomAudit(page)
    await page.locator('.hd-mini[data-ym="2026-12"]').click()
    await expect(heading(page, '12月')).toBeVisible({ timeout: 5000 })
    await waitZoomSettled(page, 'month')
    expectZoomAudit(await stopZoomAudit(page))
    await expectZoomSettledClean(page, 'month')

    // 动到一半反向
    await startZoomAudit(page)
    await yearButton(page).click()
    await page.waitForFunction(
      () => {
        const root = document.querySelector<HTMLElement>('.hd-zoom')
        if (!root || !root.hasAttribute('data-zooming')) return false
        if (root.getAttribute('data-near') !== 'year') return false
        const titles = root.querySelector<HTMLElement>('.hd-topbar__titles')
        if (!titles) return false
        const title = Number.parseFloat(getComputedStyle(titles).opacity)
        return title >= 0.7 && title < 1
      },
      undefined,
      { timeout: 3000 },
    )
    await page.evaluate(() => {
      document
        .querySelector<HTMLButtonElement>(
          '.hd-zoom .hd-mini[data-ym="2026-5"]',
        )
        ?.click()
    })
    await expect(heading(page, '5月')).toBeVisible({ timeout: 5000 })
    await waitZoomSettled(page, 'month')
    expectZoomAudit(await stopZoomAudit(page))
    await expectZoomSettledClean(page, 'month')

    // 别的月份回今天：先缩回年历、滚到本月、再放大
    await enterYear(page)
    await page.locator('.hd-mini[data-ym="2026-3"]').click()
    await expect(heading(page, '3月')).toBeVisible({ timeout: 5000 })
    await waitZoomSettled(page, 'month')
    await startZoomAudit(page)
    await page.getByRole('button', { name: '今天', exact: true }).click()
    await expect(heading(page, '12月')).toBeVisible({ timeout: 5000 })
    await waitZoomSettled(page, 'month')
    expectZoomAudit(await stopZoomAudit(page))
    await expectZoomSettledClean(page, 'month')
  })

  test('第二次进年历，小月历一个都不重画', async ({ page }) => {
    await installMiniDrawProbe(page)
    await gotoCalendar(page)
    await waitPreparedMiniMonths(page)
    const first = await readMiniDrawProbe(page)
    expect(first.fillText).toBeGreaterThan(0)
    expect(first.widthSets).toBeGreaterThan(0)

    await resetMiniDrawProbe(page)
    await enterYear(page)
    await waitMiniDrawsQuiet(page)
    await expectZoomSettledClean(page, 'year')

    await page.locator('.hd-mini[data-ym="2026-12"]').click()
    await expect(heading(page, '12月')).toBeVisible({ timeout: 5000 })
    await waitZoomSettled(page, 'month')
    await waitMiniDrawsQuiet(page)
    await nextFrames(page)
    await waitMiniDrawsQuiet(page)

    await resetMiniDrawProbe(page)
    await enterYear(page)
    await waitMiniDrawsQuiet(page)
    expect(await readMiniDrawProbe(page)).toEqual({
      fillText: 0,
      widthSets: 0,
      heightSets: 0,
    })
  })

  test('换放假颜色后进年历画的是新颜色，空闲先画的和进入后一致', async ({
    page,
  }) => {
    await gotoCalendar(page)
    await waitPreparedMiniMonths(page)
    for (const day of [1, 2, 3, 4, 5, 6, 7]) {
      await expect
        .poll(() => holidayPixelCount(page, '2026-10', day))
        .toBeGreaterThan(100)
    }
    const beforeChecksum = await canvasChecksum(page, '2026-10')

    await page.evaluate(() => {
      document.documentElement.style.setProperty('--hl-green', '#BDE5F7')
    })
    await enterYear(page)
    const october = page.locator('.hd-mini[data-ym="2026-10"]')
    await october.scrollIntoViewIfNeeded()
    for (const day of [1, 2, 3, 4, 5, 6, 7]) {
      await expect
        .poll(() => holidayPixelCount(page, '2026-10', day, '#BDE5F7'))
        .toBeGreaterThan(100)
    }
    expect(
      await holidayPixelCount(page, '2026-10', 1, '#C9EDA8'),
    ).toBeLessThan(10)
    expect(await canvasChecksum(page, '2026-10')).not.toBe(beforeChecksum)
  })

  test('换底色（浅色到夜间）后进年历，小月历画的是夜间样子', async ({
    page,
  }) => {
    await gotoCalendar(page)
    await waitPreparedMiniMonths(page)
    await expect
      .poll(() => holidayPixelCount(page, '2026-10', 1))
      .toBeGreaterThan(100)
    const lightChecksum = await canvasChecksum(page, '2026-10')

    await page.evaluate(() => {
      document.documentElement.setAttribute('data-paper', 'dark')
    })
    await expect(page.locator('html')).toHaveAttribute('data-paper', 'dark')
    await nextFrames(page)
    expect(await canvasChecksum(page, '2026-10')).toBe(lightChecksum)

    await enterYear(page)
    const october = page.locator('.hd-mini[data-ym="2026-10"]')
    await october.scrollIntoViewIfNeeded()
    await expect
      .poll(() => holidayPixelCount(page, '2026-10', 1, '#36501F'))
      .toBeGreaterThan(100)
    expect(await canvasChecksum(page, '2026-10')).not.toBe(lightChecksum)
  })

  test('过了零点以后，空闲先画和再进年历画的是新的今天', async ({
    page,
  }) => {
    await gotoCalendar(page)
    await waitPreparedMiniMonths(page)
    const before24 = await holidayPixelCount(
      page,
      '2026-12',
      24,
      '#1F1D1A',
    )
    const before25 = await holidayPixelCount(
      page,
      '2026-12',
      25,
      '#1F1D1A',
    )
    expect(before24).toBeGreaterThan(before25)

    await page.clock.setFixedTime(new Date('2026-12-25T00:05:00+08:00'))
    await page.evaluate(() => {
      document.dispatchEvent(new Event('visibilitychange'))
    })
    await expect
      .poll(() => holidayPixelCount(page, '2026-12', 25, '#1F1D1A'))
      .toBeGreaterThan(before25)
    await expect
      .poll(() => holidayPixelCount(page, '2026-12', 24, '#1F1D1A'))
      .toBeLessThan(before24)

    await enterYear(page)
    await page
      .locator('.hd-mini[data-ym="2026-12"]')
      .scrollIntoViewIfNeeded()
    await expect
      .poll(() => holidayPixelCount(page, '2026-12', 25, '#1F1D1A'))
      .toBeGreaterThan(before25)
    await expect
      .poll(() => holidayPixelCount(page, '2026-12', 24, '#1F1D1A'))
      .toBeLessThan(before24)
  })

  test('年历准备到一半就点进年历：没有报错，年历画得全', async ({
    page,
  }) => {
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(error.message))
    page.on('console', (message) => {
      if (message.type() === 'error') errors.push(message.text())
    })
    await page.clock.install({
      time: new Date('2026-12-24T09:00:00+08:00'),
    })
    await installIdleStepper(page)
    await mockCalendarAccount(page)
    await page.goto('/calendar')
    await expect(heading(page, '12月')).toBeVisible({ timeout: 15000 })
    await waitZoomSettled(page, 'month')
    await expect(page.locator('.hd-mini')).toHaveCount(0)
    expect(await runIdleOnce(page, 50)).toBe(true)
    await expect(page.locator('.hd-mini')).toHaveCount(252)
    await expect.poll(() => idleQueueSize(page)).toBe(1)
    expect(await runIdleOnce(page, 0)).toBe(true)
    await expect.poll(() => drawnMiniCount(page)).toBe(1)

    await yearButton(page).click()
    await expect(heading(page, '2026年')).toBeVisible({ timeout: 5000 })
    await waitZoomSettled(page, 'year')
    await expect.poll(() => drawnMiniCountInYear(page, 2026)).toBe(12)
    await scrollYearTo(page, 2027)
    await expect.poll(() => drawnMiniCountInYear(page, 2027)).toBe(12)
    await scrollYearTo(page, 2025)
    await expect.poll(() => drawnMiniCountInYear(page, 2025)).toBe(12)
    expect(errors).toEqual([])
  })

  test('年历准备到一半就离开日历页：没有报错，空闲任务停掉', async ({
    page,
  }) => {
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(error.message))
    page.on('console', (message) => {
      if (message.type() === 'error') errors.push(message.text())
    })
    await page.clock.install({
      time: new Date('2026-12-24T09:00:00+08:00'),
    })
    await installIdleStepper(page)
    await mockCalendarAccount(page)
    await page.goto('/calendar')
    await expect(heading(page, '12月')).toBeVisible({ timeout: 15000 })
    await waitZoomSettled(page, 'month')
    await expect(page.locator('.hd-mini')).toHaveCount(0)
    expect(await runIdleOnce(page, 50)).toBe(true)
    await expect(page.locator('.hd-mini')).toHaveCount(252)
    await expect.poll(() => idleQueueSize(page)).toBe(1)
    expect(await runIdleOnce(page, 0)).toBe(true)
    await expect.poll(() => drawnMiniCount(page)).toBe(1)

    await clickNav(page, '今天')
    await expect(page).toHaveURL('/')
    await expect(
      page.getByRole('heading', { name: '今天', level: 1 }),
    ).toBeVisible({ timeout: 15000 })
    await expect.poll(() => idleQueueSize(page)).toBe(0)
    expect(errors).toEqual([])
  })

  test('放大回月历途中切到列表：分段切换看得见、点得到，点「月」回到刚才那个月还能点开一天、翻月', async ({
    page,
  }) => {
    await gotoCalendar(page, { events: [sampleEvent()] })
    await enterYear(page)
    await page.locator('.hd-mini[data-ym="2026-5"]').click()
    await clickRadioDuringZoom(page, '列表')
    await expect(heading(page, '12月')).toBeVisible()
    await expectAgendaListReady(page)

    const monthPoint = await radioPoint(page, '月')
    await page.mouse.click(monthPoint.x, monthPoint.y)
    await expect(heading(page, '5月')).toBeVisible({ timeout: 5000 })
    await waitZoomSettled(page, 'month')
    await expect(page.locator('.hd-dayview')).toHaveAttribute(
      'aria-label',
      '5月1日的安排',
    )

    await nowCell(page, '2026-05-15').click()
    await expect(nowCell(page, '2026-05-15')).toHaveAttribute(
      'aria-expanded',
      'true',
    )
    await expect(page.locator('.hd-dayview')).toHaveAttribute(
      'aria-label',
      '5月15日的安排',
    )
    await nowCell(page, '2026-05-15').click()
    await expect(nowCell(page, '2026-05-15')).toHaveAttribute(
      'aria-expanded',
      'false',
    )

    const pages = page.locator('.hd-cal .hd-pages')
    await dragHorizontal(page, pages, 'left')
    await expect(heading(page, '6月')).toBeVisible({ timeout: 5000 })
    await expect(pages).not.toHaveAttribute('data-moving', '')
    await waitZoomSettled(page, 'month')

    // 放大途中切到「周」：切到周视图，不是原来的「即将推出」
    await enterYear(page)
    await page.locator('.hd-mini[data-ym="2026-5"]').click()
    await clickRadioDuringZoom(page, '周')
    await expect(heading(page, '4月')).toBeVisible()
    await expect(
      page.locator('.hd-cal.hd-time[data-kind="week"]'),
    ).toBeVisible()
    await expect(page.locator('.hd-empty')).toHaveCount(0)
    await expect(page.locator('.hd-zoom__month')).not.toHaveAttribute(
      'inert',
      '',
    )
    const weekMonthPoint = await radioPoint(page, '月')
    await page.mouse.click(weekMonthPoint.x, weekMonthPoint.y)
    await expect(heading(page, '5月')).toBeVisible({ timeout: 5000 })
    await waitZoomSettled(page, 'month')
  })

  test('放大途中切到列表再回月历后，年历睡下去；再进年历点一个月照常放大停稳', async ({
    page,
  }) => {
    await gotoCalendar(page, { events: [sampleEvent()] })
    await enterYear(page)
    await page.locator('.hd-mini[data-ym="2026-5"]').click()
    await clickRadioDuringZoom(page, '列表')
    await expect(heading(page, '12月')).toBeVisible()
    await expectAgendaListReady(page)

    const monthPoint = await radioPoint(page, '月')
    await page.mouse.click(monthPoint.x, monthPoint.y)
    await expect(heading(page, '5月')).toBeVisible({ timeout: 5000 })
    await waitZoomSettled(page, 'month')
    await expect.poll(() => yearViewActive(page)).toBe(false)

    await enterYear(page)
    await page.locator('.hd-mini[data-ym="2026-9"]').click()
    await expect(heading(page, '9月')).toBeVisible({ timeout: 5000 })
    await waitZoomSettled(page, 'month')
    await expect(page.locator('.hd-dayview')).toHaveAttribute(
      'aria-label',
      '9月1日的安排',
    )
    await expectZoomSettledClean(page, 'month')
    await expect.poll(() => yearViewActive(page)).toBe(false)
  })

  test('从别的月份点今天，在最后放大回本月途中切到列表：再点「月」回到本月、能点开一天、翻月', async ({
    page,
  }) => {
    await gotoCalendar(page, { events: [sampleEvent()] })
    await enterYear(page)
    await page.locator('.hd-mini[data-ym="2026-8"]').click()
    await expect(heading(page, '8月')).toBeVisible({ timeout: 5000 })
    await waitZoomSettled(page, 'month')

    await page.getByRole('button', { name: '今天', exact: true }).click()
    // 先缩回年历再滚到本月，最后一段才是往本月放大；月份换成 12 月后才在途中点
    await clickRadioDuringZoom(page, '列表', { month: '2026-12' })
    await expectAgendaListReady(page)

    const monthPoint = await radioPoint(page, '月')
    await page.mouse.click(monthPoint.x, monthPoint.y)
    await expect(heading(page, '12月')).toBeVisible({ timeout: 5000 })
    await waitZoomSettled(page, 'month')
    await expect(page.locator('.hd-dayview')).toHaveAttribute(
      'aria-label',
      '12月24日的安排',
    )
    await expect.poll(() => yearViewActive(page)).toBe(false)

    await nowCell(page, TODAY).click()
    await expect(nowCell(page, TODAY)).toHaveAttribute(
      'aria-expanded',
      'true',
    )
    await nowCell(page, TODAY).click()
    await expect(nowCell(page, TODAY)).toHaveAttribute(
      'aria-expanded',
      'false',
    )

    const pages = page.locator('.hd-cal .hd-pages')
    await dragHorizontal(page, pages, 'left')
    await expect(heading(page, '1月')).toBeVisible({ timeout: 5000 })
    await expect(pages).not.toHaveAttribute('data-moving', '')
    await waitZoomSettled(page, 'month')
  })

  test('放大途中切到列表以后按一次系统返回就离开日历，不用多按一次', async ({
    page,
  }) => {
    await gotoCalendarFromHome(page, { events: [sampleEvent()] })
    await enterYear(page)
    await page.locator('.hd-mini[data-ym="2026-5"]').click()
    await clickRadioDuringZoom(page, '列表')
    await expect(heading(page, '12月')).toBeVisible()
    await expectAgendaListReady(page)
    await expect.poll(() => guardPos(page)).toBeNull()
    await page.goBack()
    await expect(page).toHaveURL('/')
    await expect(
      page.getByRole('heading', { name: '今天', level: 1 }),
    ).toBeVisible({ timeout: 15000 })
  })
})
