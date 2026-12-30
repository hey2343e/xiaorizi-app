/// <reference lib="dom" />
import { expect, test } from '@playwright/test'
import type { Browser, BrowserContext, Locator, Page, TestInfo } from '@playwright/test'
import { accountsAt, type E2eUser } from './accounts.ts'
import { DEFAULT_EFFECTS, DEFAULT_THEME } from '../../shared/schemas/index.ts'
import type { Effects } from '../../shared/schemas/index.ts'

type FestUser = E2eUser

/** 每条测试、每一轮重复、每个角色都拿登记好的独立账号。 */
function usersFor(slot: number, testInfo: TestInfo, count = 1): FestUser[] {
  return accountsAt(testInfo, 'festivalUsers', slot, count)
}

function baseUrl(testInfo: { project: { use: { baseURL?: unknown } } }): string {
  const value = testInfo.project.use.baseURL
  return typeof value === 'string' ? value : 'http://127.0.0.1:5173'
}

async function resetPrefs(
  request: BrowserContext['request'],
  origin: string,
  effects: Effects = DEFAULT_EFFECTS,
): Promise<void> {
  const loginRes = await request.patch(`${origin}/api/prefs`, {
    headers: { origin },
    data: { theme: DEFAULT_THEME, effects },
  })
  expect(loginRes.ok()).toBe(true)
}

async function loginApi(
  request: BrowserContext['request'],
  origin: string,
  user: FestUser,
): Promise<void> {
  const res = await request.post(`${origin}/api/auth/login`, {
    headers: { origin },
    data: { username: user.username, password: user.password },
  })
  expect(res.ok()).toBe(true)
}

/** 测试服务器可能还没有管理员；挡住 setup/status，登录页才不会被带去 /setup。 */
async function mockSetupNotNeeded(page: Page): Promise<void> {
  await page.route('**/api/setup/status', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: '{"needed":false}',
    }),
  )
}

async function openSignedIn(
  page: Page,
  origin: string,
  user: FestUser,
  time: string,
  effects: Effects = DEFAULT_EFFECTS,
): Promise<void> {
  await loginApi(page.context().request, origin, user)
  await resetPrefs(page.context().request, origin, effects)
  await mockSetupNotNeeded(page)
  await page.clock.install({ time: new Date(time) })
  await page.goto('/')
  await expect(
    page.getByRole('heading', { name: '今天', level: 1 }),
  ).toBeVisible({ timeout: 15000 })
}

async function newSignedInContext(
  browser: Browser,
  origin: string,
  user: FestUser,
  time: string,
  effects: Effects = DEFAULT_EFFECTS,
): Promise<{ context: BrowserContext; page: Page }> {
  const context = await browser.newContext({
    baseURL: origin,
    viewport: { width: 390, height: 844 },
    timezoneId: FEST_TZ,
  })
  const page = await context.newPage()
  await loginApi(context.request, origin, user)
  await resetPrefs(context.request, origin, effects)
  await mockSetupNotNeeded(page)
  await page.clock.install({ time: new Date(time) })
  return { context, page }
}

function heading(page: Page, name: string | RegExp): Locator {
  return page.getByRole('heading', { name, level: 1 })
}

function nav(page: Page): Locator {
  return page.getByRole('navigation', { name: '主导航' })
}

async function waitFestival(page: Page): Promise<void> {
  await expect(page.locator('.hd-fest-line')).toBeVisible({ timeout: 15000 })
  // 堆积效果会在后面再加一层 data-front 的前景层，这里只数 air 自己的那个空位置。
  await expect(
    page.locator('.hd-paper > .hd-fest-air:not([data-front])'),
  ).toHaveCount(1)
  await expect(page.locator('h1 .hd-fest-hat')).toHaveCount(1)
}

async function frontLayers(page: Page): Promise<number> {
  return page.locator('.hd-paper > .hd-fest-air[data-front]').count()
}

async function expectNoFestival(page: Page): Promise<void> {
  await expect(page.locator('.hd-fest')).toHaveCount(0)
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

async function serverEffects(page: Page): Promise<Effects> {
  return page.evaluate(async () => {
    const res = await fetch('/api/prefs')
    const body = (await res.json()) as { effects: Effects }
    return body.effects
  })
}

async function waitStickyReady(page: Page): Promise<void> {
  const grip = page.getByRole('button', { name: '拨一下便利贴的角' })
  await expect(grip).toBeVisible()
  await expect(grip).toHaveAttribute('style', /translate/)
}

async function openStickyBehind(page: Page): Promise<void> {
  await waitStickyReady(page)
  const grip = page.getByRole('button', { name: '拨一下便利贴的角' })
  await grip.focus()
  for (let index = 0; index < 5; index += 1) {
    await page.keyboard.press('Enter')
  }
  await expect(
    page.getByRole('heading', { name: '被你发现了' }),
  ).toBeVisible({ timeout: 6000 })
}

function isHolidayRequest(url: string): boolean {
  return (
    /\/design\/assets\/holiday\/holiday(\.ts|\.js)?(\?|$)/.test(url) ||
    /\/design\/assets\/holiday\/kits(\.ts|\.js)?(\?|$)/.test(url)
  )
}

const CHRISTMAS = '2026-12-25T10:00:00-08:00'
/** 故意用和默认时区不同的时区，确认今天和节日都按手机当地日期算。 */
const FEST_TZ = 'America/Los_Angeles'

type PileKindName = 'bits' | 'snow'

const PILE_DATES: readonly { kind: PileKindName; time: string }[] = [
  // 12月31日：一种一种的小东西（彩纸）。
  { kind: 'bits', time: '2026-12-31T10:00:00-08:00' },
  // 12月25日：连成片的雪，没有个数，看画出来的线的高度。
  { kind: 'snow', time: CHRISTMAS },
]

interface PileMeasure {
  cards: number
  piles: number
  landed: number
  loose: number
  height: number
}

interface PileFrame extends PileMeasure {
  path: string
  heading: string
  oldPileLeft: number
  oldLooseLeft: number
  running: number
  /** 每条边上的堆积各自的值（按边记），用来确认已有的堆积没有变。 */
  pileBlocks: Record<string, number>
  /** 雪的形状（路径 d）。直接比几何，避免 getBBox 浮点舍入后差 0.001。 */
  pilePaths: Record<string, string>
}

interface PileRecorderState {
  __pileFrames?: PileFrame[]
  __pileStopped?: boolean
  __pileKind?: PileKindName
  __pileMark?: number
  __oldPileEls?: Element[]
  __oldLooseEls?: Element[]
  __oldPath?: string
  __pileQueued?: boolean
  __pileObserver?: MutationObserver
  __pileRecordNow?: () => void
}

function pileValue(frame: PileMeasure, kind: PileKindName): number {
  return kind === 'bits' ? frame.landed : frame.height
}

/** 逐帧记录：用页面里的 requestAnimationFrame，等这一帧的 rAF 回调跑完再记。 */
async function startPileRecorder(
  page: Page,
  kind: PileKindName,
): Promise<void> {
  await page.evaluate((kind) => {
    const state = window as unknown as PileRecorderState
    state.__pileKind = kind
    state.__pileFrames = []
    state.__pileStopped = false
    state.__pileMark = 0
    state.__pileQueued = false
    const hostIds = new WeakMap<Element, number>()
    let nextHostId = 1
    const record = (): void => {
      const piles = document.querySelectorAll<HTMLElement>('.hd-fest-pile')
      let landed = 0
      let height = 0
      const pileBlocks: Record<string, number> = {}
      const pilePaths: Record<string, string> = {}
      for (const pile of piles) {
        const count = pile.querySelectorAll(':scope > i').length
        landed += count
        let pileHeight = 0
        let pilePath = ''
        if (kind === 'snow') {
          const line = pile.querySelector<SVGGraphicsElement>('svg path')
          if (line) {
            pilePath = line.getAttribute('d') ?? ''
            try {
              // 只把浮点抖动归一，真在动的高度变化远大于 0.001px
              pileHeight = Math.round(line.getBBox().height * 1000) / 1000
            } catch {
              // 空线没有盒子，高度就是 0。
            }
          }
          height = Math.max(height, pileHeight)
        }
        const host = pile.parentElement
        let hostId = host ? hostIds.get(host) : undefined
        if (host && hostId === undefined) {
          hostId = nextHostId
          nextHostId += 1
          hostIds.set(host, hostId)
        }
        pileBlocks[String(hostId ?? 0)] = kind === 'snow' ? pileHeight : count
        if (kind === 'snow') pilePaths[String(hostId ?? 0)] = pilePath
      }
      // 只在换到新路径以后检查老页面留下的东西，换页前不查。
      const oldPath = state.__oldPath
      const checkOld = oldPath !== undefined && location.pathname !== oldPath
      const oldPile = checkOld ? (state.__oldPileEls ?? []) : []
      const oldLoose = checkOld ? (state.__oldLooseEls ?? []) : []
      let running = 0
      for (const animation of document.getAnimations()) {
        if (animation.playState !== 'running') continue
        const effect = animation.effect as KeyframeEffect | null
        const target = effect?.target
        if (target instanceof Element && target.closest('.hd-fest')) running += 1
      }
      state.__pileFrames?.push({
        path: location.pathname,
        heading:
          document.querySelector('h1')?.textContent?.trim() ?? '',
        cards: document.querySelectorAll(
          '.hd-paper > main :is(.hd-card, .hd-alert, .hd-note):not(.hd-dayview)',
        ).length,
        piles: piles.length,
        landed,
        loose: document.querySelectorAll('.hd-fest-loose').length,
        height,
        oldPileLeft: oldPile.filter((el) => el.isConnected).length,
        oldLooseLeft: oldLoose.filter((el) => el.isConnected).length,
        running,
        pileBlocks,
        pilePaths,
      })
    }
    // 堆积自己有一个 MutationObserver，换页那一下它的 rAF 先跑；我们的排在它后面，
    // 这样记到的是这一帧真正画出来的样子（清空后的新页面）。
    const observer = new MutationObserver(() => {
      if (state.__pileStopped || state.__pileQueued) return
      state.__pileQueued = true
      // 放进微任务里再约下一帧：确保排在堆积自己的 rAF 之后。
      window.queueMicrotask(() => {
        window.requestAnimationFrame(() => {
          state.__pileQueued = false
          if (!state.__pileStopped) record()
        })
      })
    })
    observer.observe(document.body, { childList: true, subtree: true })
    state.__pileObserver = observer
    state.__pileRecordNow = record
    const tick = (): void => {
      if (state.__pileStopped) return
      window.requestAnimationFrame(() => {
        if (state.__pileStopped) return
        // 这一帧有 DOM 变化时，等排在堆积 sync 后面的那次 rAF 记；没变化就现在记。
        if (!state.__pileQueued) record()
        tick()
      })
    }
    tick()
    // 记下当前这一页，保证换页前至少已经有一帧
    record()
  }, kind)
}

async function stopPileRecorder(
  page: Page,
): Promise<{ frames: PileFrame[]; mark: number }> {
  return page.evaluate(() => {
    const state = window as unknown as PileRecorderState
    state.__pileStopped = true
    state.__pileObserver?.disconnect()
    return {
      frames: state.__pileFrames ?? [],
      mark: state.__pileMark ?? 0,
    }
  })
}

async function markPileFrames(page: Page): Promise<void> {
  await page.evaluate(() => {
    const state = window as unknown as PileRecorderState
    state.__pileMark = state.__pileFrames?.length ?? 0
  })
}

/** 换页前把老页面上的堆积记下来，换页后确认它们不在页面上了。 */
async function markOldPileEls(page: Page): Promise<void> {
  await page.evaluate(() => {
    const state = window as unknown as PileRecorderState
    state.__oldPileEls = [...document.querySelectorAll('.hd-fest-pile')]
    state.__oldLooseEls = [...document.querySelectorAll('.hd-fest-loose')]
    state.__oldPath = location.pathname
    // 换页前把当前这一页同步记下来，快得来不及等到下一帧也不会漏掉一次换页
    state.__pileRecordNow?.()
  })
}

async function waitPileFrame(page: Page): Promise<void> {
  await page.waitForFunction(
    () =>
      ((window as unknown as PileRecorderState).__pileFrames?.length ?? 0) >
      0,
    undefined,
    { polling: 'raf' },
  )
}

async function measurePile(
  page: Page,
  kind: PileKindName,
): Promise<PileMeasure> {
  return page.evaluate((kind) => {
    const piles = document.querySelectorAll<HTMLElement>('.hd-fest-pile')
    let landed = 0
    for (const pile of piles) {
      landed += pile.querySelectorAll(':scope > i').length
    }
    let height = 0
    if (kind === 'snow') {
      for (const pile of piles) {
        const line = pile.querySelector<SVGGraphicsElement>('svg path')
        if (!line) continue
        try {
          height = Math.max(height, Math.round(line.getBBox().height * 1000) / 1000)
        } catch {
          // 空线没有盒子，高度就是 0。
        }
      }
    }
    return {
      cards: document.querySelectorAll(
        '.hd-paper > main :is(.hd-card, .hd-alert, .hd-note):not(.hd-dayview)',
      ).length,
      piles: piles.length,
      landed,
      loose: document.querySelectorAll('.hd-fest-loose').length,
      height,
    }
  }, kind)
}

/** 用页面的 rAF 等到堆积出现（小东西看落下的个数，雪看画出来的线的高度）。 */
async function waitPileSome(
  page: Page,
  kind: PileKindName,
  minBits: number,
  minHeight: number,
): Promise<void> {
  await page.waitForFunction(
    ({ kind, minBits, minHeight }) => {
      const piles = document.querySelectorAll<HTMLElement>('.hd-fest-pile')
      if (kind === 'bits') {
        let landed = 0
        for (const pile of piles) {
          landed += pile.querySelectorAll(':scope > i').length
        }
        return landed >= minBits
      }
      for (const pile of piles) {
        const line = pile.querySelector<SVGGraphicsElement>('svg path')
        if (!line) continue
        try {
          if (line.getBBox().height >= minHeight) return true
        } catch {
          // 空线还没堆起来。
        }
      }
      return false
    },
    { kind, minBits, minHeight },
    { polling: 'raf', timeout: 15000 },
  )
}

async function waitAnimationFrames(page: Page, frames: number): Promise<void> {
  await page.evaluate(
    (frames) =>
      new Promise<void>((resolve) => {
        let seen = 0
        const step = (): void => {
          seen += 1
          if (seen >= frames) resolve()
          else window.requestAnimationFrame(step)
        }
        window.requestAnimationFrame(step)
      }),
    frames,
  )
}

function headingMatches(frame: PileFrame, allowEmpty: boolean): boolean {
  if (frame.path === '/') {
    return frame.heading === '今天' || (allowEmpty && frame.heading === '')
  }
  if (frame.path === '/me') {
    return frame.heading === '我的' || (allowEmpty && frame.heading === '')
  }
  if (frame.path === '/calendar') {
    return /^\d+月/.test(frame.heading) || (allowEmpty && frame.heading === '')
  }
  return true
}

function switchSegments(frames: readonly PileFrame[]): PileFrame[][] {
  // 路径先变、DOM 还是旧页面那一瞬间不算画出来的帧；搭配不上的标题过滤掉。
  const rendered = frames.filter((frame) => headingMatches(frame, true))
  const starts: number[] = []
  for (let index = 1; index < rendered.length; index += 1) {
    if (rendered[index]!.path !== rendered[index - 1]!.path) starts.push(index)
  }
  return starts.map((start, index) =>
    rendered.slice(start, starts[index + 1] ?? rendered.length),
  )
}

async function runPileSwitchRapid(
  browser: Browser,
  origin: string,
  user: FestUser,
  kind: PileKindName,
  time: string,
): Promise<void> {
  const { context, page } = await newSignedInContext(
    browser,
    origin,
    user,
    time,
  )
  await page.goto('/')
  await expect(heading(page, '今天')).toBeVisible({ timeout: 15000 })
  await waitFestival(page)
  // 用时钟把第一次落下的定时器推前，不真的等那几百毫秒
  await page.clock.runFor(600)
  await waitPileSome(page, kind, 1, 0.3)
  await startPileRecorder(page, kind)
  await waitPileFrame(page)
  const go = async (
    label: string,
    expected: string | RegExp,
  ): Promise<void> => {
    await markOldPileEls(page)
    await nav(page).getByRole('link', { name: label, exact: true }).click()
    await expect(heading(page, expected)).toBeVisible({ timeout: 15000 })
    // 等老页面的堆积真的清掉、新页面的堆积挂上再换下一页：
    // 底部的导航不重新挂，只看 .hd-fest-pile 存在会误把老页面的当成新的。
    await page.waitForFunction(
      () => {
        const state = window as unknown as PileRecorderState
        const oldPiles = state.__oldPileEls ?? []
        const oldLoose = state.__oldLooseEls ?? []
        if (document.querySelector('.hd-fest-pile') === null) return false
        return (
          oldPiles.every((element) => !element.isConnected) &&
          oldLoose.every((element) => !element.isConnected)
        )
      },
      undefined,
      { polling: 'raf', timeout: 3000 },
    )
  }

  // 今天堆了一些以后，去日历、再回今天。
  await go('日历', /月$/)
  await go('今天', '今天')
  // 今天、日历、我的之间快速来回 6 次。
  const rapid = [
    ['日历', /月$/],
    ['我的', '我的'],
    ['今天', '今天'],
    ['日历', /月$/],
    ['我的', '我的'],
    ['今天', '今天'],
  ] as const
  for (const [label, expected] of rapid) await go(label, expected)
  // 最后回到今天页，用时钟马上安排下一次落下，确认又会慢慢落起来。
  await page.clock.runFor(600)
  await page.waitForFunction(
    (kind) => {
      const state = window as unknown as PileRecorderState
      const frames = state.__pileFrames ?? []
      const last = frames[frames.length - 1]
      if (!last) return false
      return kind === 'bits' ? last.landed >= 1 : last.height > 0.001
    },
    kind,
    { polling: 'raf', timeout: 15000 },
  )
  const { frames } = await stopPileRecorder(page)
  await context.close()

  const segments = switchSegments(frames)
  expect(segments.length, `${kind} 换页次数`).toBeGreaterThanOrEqual(8)
  for (const segment of segments) {
    // 堆积自己清空的那一帧可能和旧页面的残留元素同帧，从旧元素都不在的那帧算起。
    const cleanIndex = segment.findIndex(
      (frame) => frame.oldPileLeft === 0 && frame.oldLooseLeft === 0,
    )
    expect(
      cleanIndex,
      `${kind} 旧页面的堆积一直没有从页面上去掉`,
    ).toBeGreaterThanOrEqual(0)
    const first = segment[cleanIndex]!
    if (kind === 'bits') {
      expect(pileValue(first, kind), `${kind} 换页头一帧不是从 0 开始`).toBe(0)
    } else {
      expect(pileValue(first, kind), `${kind} 换页头一帧不是平的`).toBeLessThan(
        0.001,
      )
    }
    for (let index = cleanIndex; index < segment.length; index += 1) {
      const frame = segment[index]!
      expect(frame.oldPileLeft, `${kind} 老堆积留在页面上`).toBe(0)
      expect(frame.oldLooseLeft, `${kind} 落到一半的东西留在页面上`).toBe(0)
      if (index === cleanIndex) continue
      const before = pileValue(segment[index - 1]!, kind)
      const now = pileValue(frame, kind)
      if (kind === 'bits') {
        expect(now - before, `${kind} 一帧多出太多`).toBeGreaterThanOrEqual(0)
        expect(now - before, `${kind} 一帧多出太多`).toBeLessThanOrEqual(3)
      } else {
        expect(now + 1e-6, `${kind} 线矮回去了`).toBeGreaterThanOrEqual(before)
      }
    }
  }
  const lastSegment = segments[segments.length - 1]!
  expect(
    pileValue(lastSegment[lastSegment.length - 1]!, kind),
    `${kind} 回到今天页没有再落起来`,
  ).toBeGreaterThan(0)
}

test.describe('节日装扮', () => {
  test.use({ timezoneId: FEST_TZ })

  test('平常日子不请求节日代码；12月19日、20日、26日、27日的边界', async ({
    browser,
  }, testInfo) => {
    const [user] = usersFor(0, testInfo)
    const origin = baseUrl(testInfo)
    const cases: [string, boolean][] = [
      // 取洛杉矶当地刚过零点的时刻。
      ['2026-12-19T00:30:00-08:00', false],
      ['2026-12-20T00:30:00-08:00', true],
      ['2026-12-26T23:30:00-08:00', true],
      ['2026-12-27T00:30:00-08:00', false],
    ]
    for (const [time, decorated] of cases) {
      const { context, page } = await newSignedInContext(
        browser,
        origin,
        user,
        time,
      )
      let holidayRequests = 0
      page.on('request', (request) => {
        if (isHolidayRequest(request.url())) holidayRequests += 1
      })
      await page.goto('/')
      await expect(heading(page, '今天')).toBeVisible({ timeout: 15000 })
      if (decorated) {
        await waitFestival(page)
        expect(holidayRequests, time).toBeGreaterThan(0)
      } else {
        await expectNoFestival(page)
        expect(holidayRequests, time).toBe(0)
      }
      await context.close()
    }
  })

  test('三个位置都在对的地方；今天、日历、我的之间切换不重挂顶上一串，帽子跟着标题；登录页、别的设置页没有', async ({
    page,
  }, testInfo) => {
    const [user] = usersFor(1, testInfo)
    const origin = baseUrl(testInfo)
    await openSignedIn(page, origin, user, CHRISTMAS)
    await waitFestival(page)

    const positions = await page.evaluate(() => {
      const paper = document.querySelector('.hd-paper')!
      const line = paper.querySelector(':scope > .hd-fest-line')
      const airs = [
        ...paper.querySelectorAll(':scope > .hd-fest-air'),
      ]
      const air = airs.find((el) => !el.hasAttribute('data-front'))
      const h1 = document.querySelector('h1')!
      const hat = h1.lastElementChild
      const children = [...paper.children]
      const airIndex = air ? children.indexOf(air) : -1
      const afterAir = airIndex >= 0 ? children.slice(airIndex + 1) : []
      return {
        lineFirst: paper.firstElementChild === line,
        airSlotCount: airs.filter((el) => !el.hasAttribute('data-front'))
          .length,
        airLast: air !== undefined && afterAir.every((el) =>
          el.classList.contains('hd-fest-air') &&
          el.hasAttribute('data-front'),
        ),
        airAfterNav: air?.previousElementSibling?.matches('nav.hd-nav') ?? false,
        hatLast: hat?.classList.contains('hd-fest-hat') ?? false,
        lineCount: document.querySelectorAll('.hd-paper > .hd-fest-line').length,
      }
    })
    expect(positions).toEqual({
      lineFirst: true,
      airSlotCount: 1,
      airLast: true,
      airAfterNav: true,
      hatLast: true,
      lineCount: 1,
    })

    await page.evaluate(() => {
      const state = window as unknown as {
        __line?: Element | null
        __hang?: Element | null
      }
      state.__line = document.querySelector('.hd-fest-line')
      state.__hang = document.querySelector('.hd-fest-hang')
    })

    for (const [label, expectedTitle] of [
      ['日历', /月$/],
      ['我的', '我的'],
      ['今天', '今天'],
    ] as const) {
      await nav(page).getByRole('link', { name: label, exact: true }).click()
      await expect(heading(page, expectedTitle)).toBeVisible({ timeout: 15000 })
      await expect(
        page.locator('h1 .hd-fest-hat'),
      ).toHaveCount(1)
      const same = await page.evaluate(() => {
        const state = window as unknown as {
          __line?: Element | null
          __hang?: Element | null
        }
        const h1 = document.querySelector('h1')!
        return {
          line: state.__line === document.querySelector('.hd-fest-line'),
          hang: state.__hang === document.querySelector('.hd-fest-hang'),
          hatInTitle:
            h1.lastElementChild?.classList.contains('hd-fest-hat') ?? false,
        }
      })
      expect(same, label).toEqual({ line: true, hang: true, hatInTitle: true })
    }

    // 我的页再点一下，确保换页后帽子确实在新页面的标题里。
    await nav(page).getByRole('link', { name: '我的', exact: true }).click()
    await expect(heading(page, '我的')).toBeVisible()
    await expect(page.locator('h1 .hd-fest-hat')).toHaveCount(1)

    await page.goto('/settings/appearance')
    await expect(heading(page, '外观')).toBeVisible()
    await expectNoFestival(page)

    await page.goto('/settings/notifications')
    await expect(heading(page, '消息提醒')).toBeVisible()
    await expectNoFestival(page)

    await page.context().clearCookies()
    await page.goto('/login')
    await expect(page.getByRole('button', { name: '登录', exact: true })).toBeVisible()
    await expectNoFestival(page)
  })

  test('开着页面过零点：12月31日到1月1日旗子翻过去、放一阵、不拆掉重挂，今天页日期跟着变，并记下年份', async ({
    page,
  }, testInfo) => {
    const [user] = usersFor(2, testInfo)
    const origin = baseUrl(testInfo)
    await openSignedIn(
      page,
      origin,
      user,
      '2026-12-31T23:59:50-08:00',
    )
    await waitFestival(page)
    await expect(page.getByText('12月31日 周四', { exact: true })).toBeVisible()
    await expect(page.locator('.hd-fest-turn[data-turned]')).toHaveCount(0)
    await page.evaluate(() => {
      const state = window as unknown as {
        __line?: Element | null
        __air?: Element | null
        __hang?: Element | null
      }
      state.__line = document.querySelector('.hd-fest-line')
      state.__air = document.querySelector(
        '.hd-paper > .hd-fest-air:not([data-front])',
      )
      state.__hang = document.querySelector('.hd-fest-hang')
    })

    // 从 23:59:50 走到 00:00:01：日期已经变了，但装扮不能拆掉重挂。
    await page.clock.fastForward(11_000)
    await expect(
      page.getByText('1月1日 周五 · 元旦放假 第 1 天', { exact: true }),
    ).toBeVisible()
    await expect(
      page.locator('.hd-fest-turn[data-turned]').first(),
    ).toBeVisible()
    // 前景层从 1 层（堆积自己的）变成 2 层（加上了零点那一阵）。
    await expect.poll(() => frontLayers(page)).toBe(2)

    const same = await page.evaluate(() => {
      const state = window as unknown as {
        __line?: Element | null
        __air?: Element | null
        __hang?: Element | null
      }
      return {
        line: state.__line === document.querySelector('.hd-fest-line'),
        air:
          state.__air ===
          document.querySelector(
            '.hd-paper > .hd-fest-air:not([data-front])',
          ),
        hang: state.__hang === document.querySelector('.hd-fest-hang'),
      }
    })
    expect(same).toEqual({ line: true, air: true, hang: true })
    // 开始放的那一刻就悄悄记下，进度条都没弹；这时还没到写字的时刻。
    await expect
      .poll(async () => (await serverEffects(page)).festivalNewYear)
      .toBe(2027)
    await expect(page.locator('.hd-toast')).toHaveCount(0)

    // 放一阵，最后写出「Happy New Year」。
    await page.clock.runFor(6500)
    await expect(page.locator('.hd-fest-greeting')).toBeVisible()
    await expect(page.locator('.hd-fest-greeting svg')).toHaveCount(1)
    // 记了年份也不能换成 newYear(2027)（那套没有可翻的旗子）。
    await expect(page.locator('.hd-fest-turn[data-turned]').first()).toBeVisible()

    // 放完以后这一阵收掉，但装扮本身还在，也没有拆掉重挂。
    await page.clock.runFor(7000)
    await expect(page.locator('.hd-fest-greeting')).toHaveCount(0)
    await expect.poll(() => frontLayers(page)).toBe(1)
    await expect(page.locator('.hd-fest-line')).toBeVisible()
    const stillSame = await page.evaluate(() => {
      const state = window as unknown as {
        __line?: Element | null
        __air?: Element | null
        __hang?: Element | null
      }
      return {
        line: state.__line === document.querySelector('.hd-fest-line'),
        air:
          state.__air ===
          document.querySelector(
            '.hd-paper > .hd-fest-air:not([data-front])',
          ),
        hang: state.__hang === document.querySelector('.hd-fest-hang'),
      }
    })
    expect(stillSame).toEqual({ line: true, air: true, hang: true })

    // 离开这一页再进别的页面，就换成 newYear(今年)（没有可翻的旗子）。
    await nav(page).getByRole('link', { name: '日历', exact: true }).click()
    await expect(heading(page, /月$/)).toBeVisible({ timeout: 15000 })
    await waitFestival(page)
    await expect(page.locator('.hd-fest-turn')).toHaveCount(0)
  })

  test('选了过元旦一辈子：别的日子用 newYear(今年)，12月30日到1月3日换成带翻面的那一套', async ({
    page,
  }, testInfo) => {
    const [user] = usersFor(13, testInfo)
    const origin = baseUrl(testInfo)
    await openSignedIn(
      page,
      origin,
      user,
      '2026-12-29T10:00:00-08:00',
      { ...DEFAULT_EFFECTS, festivalForever: 'newyear' },
    )
    await waitFestival(page)
    await expect(page.locator('.hd-fest-turn')).toHaveCount(0)

    await page.clock.setFixedTime(new Date('2026-12-30T10:00:00-08:00'))
    await page.evaluate(() => {
      document.dispatchEvent(new Event('visibilitychange'))
    })
    await expect(page.getByText('12月30日 周三', { exact: true })).toBeVisible()
    await expect(page.locator('.hd-fest-turn')).toHaveCount(1, {
      timeout: 15000,
    })
    await expect(page.locator('.hd-fest-line')).toBeVisible()
  })

  test('1月3日到4日自己收掉，页面上一个 .hd-fest 都不剩', async ({
    page,
  }, testInfo) => {
    const [user] = usersFor(3, testInfo)
    const origin = baseUrl(testInfo)
    await openSignedIn(page, origin, user, '2027-01-03T23:59:50-08:00', {
      ...DEFAULT_EFFECTS,
      festivalNewYear: 2027,
    })
    await waitFestival(page)
    await expect(page.locator('.hd-fest-turn')).toHaveCount(0)

    await page.clock.fastForward('00:00:20')
    await expect(page.getByText('1月4日 周一', { exact: true })).toBeVisible()
    await expectNoFestival(page)
  })

  test('元旦没看零点：1月1日第一次打开放一遍；再打开不放；换浏览器同账号不放；换账号会放', async ({
    browser,
  }, testInfo) => {
    const [userA, userB] = usersFor(4, testInfo, 2)
    const origin = baseUrl(testInfo)
    const jan1 = '2027-01-01T10:00:00-08:00'

    const first = await newSignedInContext(browser, origin, userA!, jan1)
    const firstPage = first.page
    await firstPage.goto('/')
    await waitFestival(firstPage)
    await expect.poll(() => frontLayers(firstPage)).toBe(1)
    await firstPage.clock.runFor(1200)
    await expect(
      firstPage.locator('.hd-fest-turn[data-turned]').first(),
    ).toBeVisible()
    await expect.poll(() => frontLayers(firstPage)).toBe(2)
    await expect
      .poll(async () => (await serverEffects(firstPage)).festivalNewYear)
      .toBe(2027)

    // 再打开（刷新）不再放：已经是 newYear(2027)，没有可翻的旗子。
    await firstPage.reload()
    await waitFestival(firstPage)
    await expect(firstPage.locator('.hd-fest-turn')).toHaveCount(0)
    await firstPage.clock.runFor(2000)
    await expect.poll(() => frontLayers(firstPage)).toBe(1)
    await expect(firstPage.locator('.hd-fest-greeting')).toHaveCount(0)

    // 换一个浏览器（新上下文）登录同一个账号也不放。
    const second = await newSignedInContext(browser, origin, userA!, jan1)
    await second.page.goto('/')
    await waitFestival(second.page)
    await expect(second.page.locator('.hd-fest-turn')).toHaveCount(0)
    await second.page.clock.runFor(2000)
    await expect.poll(() => frontLayers(second.page)).toBe(1)
    await expect(second.page.locator('.hd-fest-greeting')).toHaveCount(0)

    // 换另一个账号会放。
    const third = await newSignedInContext(browser, origin, userB!, jan1)
    await third.page.goto('/')
    await waitFestival(third.page)
    await third.page.clock.runFor(1200)
    await expect(
      third.page.locator('.hd-fest-turn[data-turned]').first(),
    ).toBeVisible()
    await expect.poll(() => frontLayers(third.page)).toBe(2)
    await expect
      .poll(async () => (await serverEffects(third.page)).festivalNewYear)
      .toBe(2027)

    await first.context.close()
    await second.context.close()
    await third.context.close()
  })

  test('外观 → 节日装扮：位置、图标、自己打扮、副标题、每项设置、关掉马上全没', async ({
    page,
  }, testInfo) => {
    const [user] = usersFor(5, testInfo)
    const origin = baseUrl(testInfo)
    await openSignedIn(page, origin, user, CHRISTMAS)

    await page.goto('/settings/appearance')
    await expect(heading(page, '外观')).toBeVisible()
    const appearanceRows = page.locator('.hd-card .hd-row')
    const labels = await appearanceRows.locator('.hd-row__title').allTextContents()
    expect(labels.indexOf('节日装扮')).toBeLessThan(labels.indexOf('导航栏'))
    const entry = appearanceRows.filter({ hasText: '节日装扮' }).first()
    await expect(entry).toHaveAttribute('href', '/settings/festival')
    await expect(entry).not.toContainText('即将推出')
    await expect(entry.locator('svg.hd-row__icon')).toHaveCount(1)
    await entry.click()
    await expect(page).toHaveURL('/settings/festival')
    await expect(heading(page, '节日装扮')).toBeVisible()
    await expect(page.locator('nav.hd-nav')).toHaveCount(0)
    await expect(
      page.getByRole('button', { name: '返回外观' }),
    ).toBeVisible()
    await waitFestival(page)
    await expect(
      page.getByText('现在看到的是「圣诞」', { exact: true }),
    ).toBeVisible()

    const festivalSwitch = page.getByRole('switch', { name: '节日装扮' })
    await expect(festivalSwitch).toBeChecked()
    await festivalSwitch.click()
    await expectNoFestival(page)
    await expect(
      page.getByText('过节也不打扮', { exact: true }),
    ).toBeVisible()
    await expect(page.getByRole('switch', { name: '挂饰晃动' })).toHaveCount(0)
    await expect(
      page.getByText('手机开了「减少动态效果」时，这些都会停住。', {
        exact: true,
      }),
    ).toHaveCount(0)
    await expect
      .poll(async () => (await serverEffects(page)).festival)
      .toBe(false)

    await festivalSwitch.click()
    await waitFestival(page)
    await expect(
      page.getByText('现在看到的是「圣诞」', { exact: true }),
    ).toBeVisible()

    const sway = page.getByRole('switch', { name: '挂饰晃动' })
    await sway.click()
    await expect(page.locator('.hd-fest-line')).toHaveAttribute('data-still', '')
    await expect(sway).not.toBeChecked()
    await sway.click()
    await expect(page.locator('.hd-fest-line')).not.toHaveAttribute('data-still')

    const drift = page.getByRole('switch', { name: '飘动' })
    await expect(page.locator('.hd-fest-bit').first()).toBeVisible()
    await drift.click()
    await expect(page.locator('.hd-fest-bit')).toHaveCount(0)
    await drift.click()
    await expect(page.locator('.hd-fest-bit').first()).toBeVisible()

    const fireworks = page.getByRole('switch', { name: '烟花' })
    await fireworks.click()
    await expect(fireworks).not.toBeChecked()
    await fireworks.click()
    await expect(fireworks).toBeChecked()

    const pile = page.getByRole('radiogroup', { name: '堆积' })
    await expect(page.locator('.hd-fest-pile').first()).toBeVisible()
    await pile.getByRole('radio', { name: '不堆' }).click()
    await expect(page.locator('.hd-fest-pile')).toHaveCount(0)
    for (const [label, value] of [
      ['慢', 'slow'],
      ['快', 'fast'],
      ['正常', 'normal'],
    ] as const) {
      await pile.getByRole('radio', { name: label }).click()
      await expect
        .poll(async () => (await serverEffects(page)).festivalPile)
        .toBe(value)
    }
    await expect(pile.getByRole('radio', { name: '正常' })).toBeChecked()
    await expect(page.locator('.hd-fest-pile').first()).toBeVisible()
  })

  test('设置没存上弹回去并提示；断网时开关和选项不能点', async ({
    page,
  }, testInfo) => {
    const [user] = usersFor(6, testInfo)
    const origin = baseUrl(testInfo)
    await openSignedIn(page, origin, user, CHRISTMAS)
    await page.goto('/settings/festival')
    await expect(heading(page, '节日装扮')).toBeVisible()
    await waitFestival(page)

    let releaseFailure!: () => void
    const firstFailureGate = new Promise<void>((resolve) => {
      releaseFailure = resolve
    })
    let patchCount = 0
    await page.route('**/api/prefs', async (route) => {
      if (route.request().method() !== 'PATCH') {
        await route.continue()
        return
      }
      patchCount += 1
      if (patchCount === 1) await firstFailureGate
      await route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: '{"error":{"code":"INTERNAL","message":"服务器开小差了，请稍后再试"}}',
      })
    })

    const sway = page.getByRole('switch', { name: '挂饰晃动' })
    await sway.click()
    await expect(sway).not.toBeChecked()
    releaseFailure()
    await expect(sway).toBeChecked()
    await expect(page.locator('.hd-toast')).toContainText('没存上，已经改回来了')
    await page.locator('.hd-toast').getByRole('button', { name: '知道了' }).click()

    const pile = page.getByRole('radiogroup', { name: '堆积' })
    await pile.getByRole('radio', { name: '不堆' }).click()
    await expect(pile.getByRole('radio', { name: '正常' })).toBeChecked()
    await expect(page.locator('.hd-toast')).toContainText('没存上，已经改回来了')
    await page.locator('.hd-toast').getByRole('button', { name: '知道了' }).click()
    await page.unroute('**/api/prefs')

    await page.context().setOffline(true)
    await expect(page.locator('.hd-offline')).toContainText(
      '网络已断开，暂时不能修改',
    )
    await expect(page.getByRole('switch', { name: '节日装扮' })).toBeDisabled()
    await expect(page.getByRole('switch', { name: '挂饰晃动' })).toBeDisabled()
    await expect(pile.getByRole('radio', { name: '快' })).toBeDisabled()
    await page.context().setOffline(false)
    await expect(pile.getByRole('radio', { name: '快' })).toBeEnabled()
  })

  test('便利贴后面两个彩蛋：一辈子、换一个、恢复正常、关着时选了顺便打开；焦点留在这一块里，露出变高时往下让', async ({
    page,
  }, testInfo) => {
    const [user] = usersFor(7, testInfo)
    const origin = baseUrl(testInfo)
    await openSignedIn(page, origin, user, CHRISTMAS)
    await page.goto('/me')
    await expect(heading(page, '我的')).toBeVisible()
    await openStickyBehind(page)

    const behind = page.locator('.hd-behind')
    await expect(
      behind.getByRole('button', { name: '我要过 xx 节日一辈子！' }),
    ).toBeVisible()
    await expect(
      behind.getByRole('button', { name: '单身狗保护计划' }),
    ).toBeVisible()
    const devButton = behind.getByRole('button', { name: '开发者模式（先留着）' })
    const beforeTop = (await devButton.boundingBox())!.y

    await behind.getByRole('button', { name: '我要过 xx 节日一辈子！' }).click()
    await expect(
      behind.getByText('我要过哪个节日一辈子？', { exact: true }),
    ).toBeVisible()
    const radio = behind.getByRole('radiogroup', { name: '我要过哪个节日一辈子' })
    await expect(radio.getByRole('radio')).toHaveCount(11)
    for (const label of [
      '圣诞节',
      '元旦',
      '春节',
      '元宵节',
      '情人节',
      '儿童节',
      '端午节',
      '七夕',
      '中秋节',
      '国庆节',
      '万圣节',
    ]) {
      await expect(radio.getByRole('radio', { name: label })).toBeVisible()
    }
    const afterTop = (await devButton.boundingBox())!.y
    expect(afterTop).toBeGreaterThan(beforeTop + 20)
    const overlap = await page.evaluate(() => {
      const egg = document.querySelector('.hd-behind > div')!
      const dev = [...document.querySelectorAll('.hd-behind button')].find(
        (b) => b.textContent?.includes('开发者模式'),
      )!
      const eggBox = egg.getBoundingClientRect()
      const devBox = dev.getBoundingClientRect()
      return eggBox.bottom <= devBox.top + 1
    })
    expect(overlap).toBe(true)
    expect(
      await page.evaluate(() =>
        (document.querySelector('.hd-behind') as HTMLElement).contains(
          document.activeElement,
        ),
      ),
    ).toBe(true)

    // 断网时彩蛋按钮不能点。
    await page.context().setOffline(true)
    await expect(radio.getByRole('radio', { name: '春节' })).toBeDisabled()
    await expect(behind.getByRole('button', { name: '算了' })).toBeDisabled()
    await page.context().setOffline(false)

    await radio.getByRole('radio', { name: '春节' }).click()
    await expect(
      behind.getByText('我要过春节一辈子！', { exact: true }),
    ).toBeVisible()
    await expect(behind.getByRole('button', { name: '换一个' })).toBeVisible()
    await expect(
      behind.getByRole('button', { name: '不过了，恢复正常' }),
    ).toBeVisible()
    expect(
      await page.evaluate(() =>
        (document.querySelector('.hd-behind') as HTMLElement).contains(
          document.activeElement,
        ),
      ),
    ).toBe(true)
    await expect
      .poll(async () => (await serverEffects(page)).festivalForever)
      .toBe('spring')
    // 选的那一下，新的一套接上以后放一阵。
    await expect
      .poll(() => frontLayers(page), { timeout: 5000 })
      .toBe(2)

    await behind.getByRole('button', { name: '换一个' }).click()
    await expect(
      behind.getByText('我要过哪个节日一辈子？', { exact: true }),
    ).toBeVisible()
    await behind.getByRole('radio', { name: '万圣节' }).click()
    await expect(
      behind.getByText('我要过万圣节一辈子！', { exact: true }),
    ).toBeVisible()
    await expect
      .poll(async () => (await serverEffects(page)).festivalForever)
      .toBe('ween')

    await behind.getByRole('button', { name: '不过了，恢复正常' }).click()
    await expect(
      behind.getByRole('button', { name: '我要过 xx 节日一辈子！' }),
    ).toBeVisible()
    expect(
      await page.evaluate(() =>
        (document.querySelector('.hd-behind') as HTMLElement).contains(
          document.activeElement,
        ),
      ),
    ).toBe(true)
    await expect
      .poll(async () => (await serverEffects(page)).festivalForever)
      .toBe('none')

    // 关着总开关时选了，顺便打开。
    await page.goto('/settings/festival')
    await expect(heading(page, '节日装扮')).toBeVisible()
    await page.getByRole('switch', { name: '节日装扮' }).click()
    await expectNoFestival(page)
    await page.goto('/me')
    await openStickyBehind(page)
    await page
      .locator('.hd-behind')
      .getByRole('button', { name: '我要过 xx 节日一辈子！' })
      .click()
    await page
      .locator('.hd-behind')
      .getByRole('radio', { name: '儿童节' })
      .click()
    await expect
      .poll(async () => {
        const effects = await serverEffects(page)
        return { festival: effects.festival, forever: effects.festivalForever }
      })
      .toEqual({ festival: true, forever: 'kids' })
    await waitFestival(page)
    await page.goto('/settings/festival')
    await expect(heading(page, '节日装扮')).toBeVisible()
    await expect(
      page.getByText('现在看到的是「儿童节」', { exact: true }),
    ).toBeVisible()
    const foreverRow = page.locator('.hd-row').filter({
      hasText: '我要过儿童节一辈子！',
    })
    await expect(foreverRow).toContainText('天天都是这个节日')
    await foreverRow.getByRole('button', { name: '恢复正常' }).click()
    await expect(
      page.getByText('现在看到的是「圣诞」', { exact: true }),
    ).toBeVisible()
    await expect
      .poll(async () => (await serverEffects(page)).festivalForever)
      .toBe('none')
  })

  test('选了节日以后两个文字按钮：读屏名字不变、只有它们带大于号图标，390 和 320 宽都不换行不横向滚动、高不小于 44', async ({
    page,
  }, testInfo) => {
    const [user] = usersFor(18, testInfo)
    const origin = baseUrl(testInfo)
    await openSignedIn(page, origin, user, CHRISTMAS)
    await page.goto('/me')
    await expect(heading(page, '我的')).toBeVisible()
    await openStickyBehind(page)
    const behind = page.locator('.hd-behind')
    await behind.getByRole('button', { name: '我要过 xx 节日一辈子！' }).click()
    await behind.getByRole('radio', { name: '春节' }).click()
    await expect(
      behind.getByText('我要过春节一辈子！', { exact: true }),
    ).toBeVisible()

    const change = behind.getByRole('button', { name: '换一个', exact: true })
    const restore = behind.getByRole('button', {
      name: '不过了，恢复正常',
      exact: true,
    })
    await expect(change).toHaveCount(1)
    await expect(restore).toHaveCount(1)
    // 两个按钮的图标只是装饰，读屏名字还是原来的字；其他按钮都没有图标。
    await expect(change.locator('svg')).toHaveCount(1)
    await expect(restore.locator('svg')).toHaveCount(1)
    await expect(change.locator('svg')).toHaveAttribute('aria-hidden', 'true')
    await expect(restore.locator('svg')).toHaveAttribute('aria-hidden', 'true')
    const allButtons = await behind.locator('button').evaluateAll((buttons) =>
      buttons.map((button) => ({
        text:
          button.querySelector('.hd-btn__label')?.textContent?.trim() ?? '',
        icons: button.querySelectorAll('svg').length,
      })),
    )
    const otherButtons = allButtons.filter(
      (button) => !['换一个', '不过了，恢复正常'].includes(button.text),
    )
    expect(otherButtons.length).toBeGreaterThan(0)
    expect(otherButtons, JSON.stringify(allButtons)).toEqual(
      otherButtons.map((button) => ({ ...button, icons: 0 })),
    )

    // 换一个、算了、退出计划、设置页里都不加图标。
    await change.click()
    const cancel = behind.getByRole('button', { name: '算了', exact: true })
    await expect(cancel.locator('svg')).toHaveCount(0)
    await cancel.click()
    await behind.getByRole('button', { name: '单身狗保护计划' }).click()
    const quit = behind.getByRole('button', { name: '退出计划', exact: true })
    await expect(quit.locator('svg')).toHaveCount(0)
    await page.goto('/settings/festival')
    await expect(heading(page, '节日装扮')).toBeVisible()
    const foreverRow = page.locator('.hd-row').filter({
      hasText: '我要过春节一辈子！',
    })
    await expect(
      foreverRow.getByRole('button', { name: '恢复正常', exact: true }).locator('svg'),
    ).toHaveCount(0)
    await page.goto('/me')
    await expect(heading(page, '我的')).toBeVisible()
    await openStickyBehind(page)
    const buttons = {
      change: page
        .locator('.hd-behind')
        .getByRole('button', { name: '换一个', exact: true }),
      restore: page
        .locator('.hd-behind')
        .getByRole('button', { name: '不过了，恢复正常', exact: true }),
    }
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 780 })
      for (const [name, button] of Object.entries(buttons)) {
        await expect(button, `${width} ${name}`).toBeVisible()
        const result = await button.evaluate((element) => {
          const label = element.querySelector('.hd-btn__label')!
          const range = document.createRange()
          let lines = 0
          for (const node of label.childNodes) {
            if (
              node.nodeType === Node.TEXT_NODE &&
              (node.textContent ?? '').trim()
            ) {
              range.selectNodeContents(node)
              lines += range.getClientRects().length
            }
          }
          return {
            lines,
            height: element.getBoundingClientRect().height,
            label: label.textContent?.trim() ?? '',
          }
        })
        expect(result.label, `${width} ${name}`).toBe(
          name === 'change' ? '换一个' : '不过了，恢复正常',
        )
        expect(result.lines, `${width} ${name}`).toBe(1)
        expect(result.height, `${width} ${name}`).toBeGreaterThanOrEqual(44)
      }
      await expectNoHorizontalOverflow(page)
    }
  })

  test('单身狗保护计划：启动、退出、2月14日没有情人节装扮、选情人节一辈子按一辈子的来', async ({
    page,
  }, testInfo) => {
    const [user] = usersFor(8, testInfo)
    const origin = baseUrl(testInfo)
    await openSignedIn(page, origin, user, '2027-02-13T10:00:00-08:00')

    await page.goto('/me')
    await openStickyBehind(page)
    const behind = page.locator('.hd-behind')
    await behind.getByRole('button', { name: '单身狗保护计划' }).click()
    await expect(
      behind.getByText('单身狗保护计划已启动', { exact: true }),
    ).toBeVisible()
    await expect(
      behind.getByText('情人节和七夕都和平常一样', { exact: true }),
    ).toBeVisible()
    await expect(
      behind
        .getByRole('status')
        .filter({ hasText: '单身狗保护计划已启动' })
        .locator('svg'),
    ).toHaveCount(1)
    await expect(behind.getByRole('button', { name: '退出计划' })).toBeVisible()
    expect(
      await page.evaluate(() =>
        (document.querySelector('.hd-behind') as HTMLElement).contains(
          document.activeElement,
        ),
      ),
    ).toBe(true)
    await expect
      .poll(async () => (await serverEffects(page)).festivalSolo)
      .toBe(true)

    // 2 月 14 日：情人节被保护计划当成没有，今天页不打扮，也不请求节日代码。
    await page.clock.setFixedTime(new Date('2027-02-14T10:00:00-08:00'))
    let holidayRequests = 0
    page.on('request', (request) => {
      if (isHolidayRequest(request.url())) holidayRequests += 1
    })
    await page.goto('/')
    await expect(heading(page, '今天')).toBeVisible()
    await expectNoFestival(page)
    expect(holidayRequests).toBe(0)

    await page.goto('/settings/festival')
    await expect(heading(page, '节日装扮')).toBeVisible()
    await waitFestival(page)
    await expect(
      page.getByText('现在看到的是「圣诞」', { exact: true }),
    ).toBeVisible()
    const soloRow = page.locator('.hd-row').filter({
      hasText: '单身狗保护计划',
    })
    await expect(soloRow).toContainText('情人节和七夕都和平常一样')
    await soloRow.getByRole('button', { name: '退出' }).click()
    await expect
      .poll(async () => (await serverEffects(page)).festivalSolo)
      .toBe(false)
    await expect(
      page.getByText('现在看到的是「情人节」', { exact: true }),
    ).toBeVisible()
    await expect(page.locator('.hd-fest-line')).toBeVisible()

    // 同时选了过情人节一辈子：按一辈子的来，保护计划不挡。
    await resetPrefs(page.context().request, origin, {
      ...DEFAULT_EFFECTS,
      festivalSolo: true,
      festivalForever: 'love',
    })
    await page.goto('/')
    await expect(heading(page, '今天')).toBeVisible()
    await waitFestival(page)
  })

  test('没存上弹回时焦点留在彩蛋这一块：选一辈子（总开关开、关）、恢复正常、保护计划启动和退出', async ({
    page,
  }, testInfo) => {
    const [userOn, userOff, userNormal] = usersFor(14, testInfo, 3)
    const origin = baseUrl(testInfo)
    const behind = page.locator('.hd-behind')
    const failPatch = async (): Promise<void> => {
      await page.route('**/api/prefs', async (route) => {
        if (route.request().method() !== 'PATCH') {
          await route.continue()
          return
        }
        await route.fulfill({
          status: 500,
          contentType: 'application/json',
          body: '{"error":{"code":"INTERNAL","message":"服务器开小差了，请稍后再试"}}',
        })
      })
    }
    const focusInsideEgg = async (): Promise<boolean> =>
      page.evaluate(() => {
        const egg = document.querySelector('.hd-behind > div')
        return (
          egg !== null &&
          document.activeElement instanceof Node &&
          egg.contains(document.activeElement)
        )
      })

    // 总开关开着：选春节一辈子没存上，回到原来的按钮，焦点在按钮上。
    await openSignedIn(page, origin, userOn!, CHRISTMAS)
    await page.goto('/me')
    await openStickyBehind(page)
    await behind.getByRole('button', { name: '我要过 xx 节日一辈子！' }).click()
    await failPatch()
    await behind.getByRole('radio', { name: '春节' }).click()
    await expect(
      behind.getByRole('button', { name: '我要过 xx 节日一辈子！' }),
    ).toBeVisible()
    await expect(
      behind.getByRole('button', { name: '我要过 xx 节日一辈子！' }),
    ).toBeFocused()
    await expect.poll(focusInsideEgg).toBe(true)
    await expect
      .poll(async () => (await serverEffects(page)).festivalForever)
      .toBe('none')
    await page.unroute('**/api/prefs')

    // 总开关关着：选了会顺便打开，两个请求都没存上，同样回到原处。
    await loginApi(page.context().request, origin, userOff!)
    await resetPrefs(page.context().request, origin, {
      ...DEFAULT_EFFECTS,
      festival: false,
    })
    await page.goto('/me')
    await expect(heading(page, '我的')).toBeVisible()
    await openStickyBehind(page)
    await behind.getByRole('button', { name: '我要过 xx 节日一辈子！' }).click()
    await failPatch()
    await behind.getByRole('radio', { name: '春节' }).click()
    await expect(
      behind.getByRole('button', { name: '我要过 xx 节日一辈子！' }),
    ).toBeVisible()
    await expect(
      behind.getByRole('button', { name: '我要过 xx 节日一辈子！' }),
    ).toBeFocused()
    await expect
      .poll(async () => {
        const effects = await serverEffects(page)
        return { festival: effects.festival, forever: effects.festivalForever }
      })
      .toEqual({ festival: false, forever: 'none' })
    await page.unroute('**/api/prefs')

    // 已经是春节一辈子：点「不过了，恢复正常」没存上，弹回后焦点回到最合适的按钮。
    await loginApi(page.context().request, origin, userNormal!)
    await resetPrefs(page.context().request, origin, {
      ...DEFAULT_EFFECTS,
      festivalForever: 'spring',
    })
    await page.goto('/me')
    await expect(heading(page, '我的')).toBeVisible()
    await openStickyBehind(page)
    await failPatch()
    await behind.getByRole('button', { name: '不过了，恢复正常' }).click()
    await expect(
      behind.getByText('我要过春节一辈子！', { exact: true }),
    ).toBeVisible()
    await expect(
      behind.getByRole('button', { name: '换一个' }),
    ).toBeFocused()
    await page.unroute('**/api/prefs')

    // 保护计划启动没存上：回到启动按钮，焦点留在它上面。
    await resetPrefs(page.context().request, origin, DEFAULT_EFFECTS)
    await page.reload()
    await openStickyBehind(page)
    await failPatch()
    await behind.getByRole('button', { name: '单身狗保护计划' }).click()
    await expect(
      behind.getByRole('button', { name: '单身狗保护计划' }),
    ).toBeFocused()
    await page.unroute('**/api/prefs')

    // 保护计划退出没存上：回到退出计划按钮。
    await resetPrefs(page.context().request, origin, {
      ...DEFAULT_EFFECTS,
      festivalSolo: true,
    })
    await page.reload()
    await openStickyBehind(page)
    await failPatch()
    await behind.getByRole('button', { name: '退出计划' }).click()
    await expect(
      behind.getByRole('button', { name: '退出计划' }),
    ).toBeFocused()
    await page.unroute('**/api/prefs')
  })

  test('弹回之前用户自己把焦点移到别处，不抢回来', async ({
    page,
  }, testInfo) => {
    const [user] = usersFor(15, testInfo)
    const origin = baseUrl(testInfo)
    await openSignedIn(page, origin, user!, CHRISTMAS)
    await page.goto('/me')
    await openStickyBehind(page)
    const behind = page.locator('.hd-behind')
    await behind.getByRole('button', { name: '我要过 xx 节日一辈子！' }).click()

    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    await page.route('**/api/prefs', async (route) => {
      if (route.request().method() !== 'PATCH') {
        await route.continue()
        return
      }
      await gate
      await route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: '{"error":{"code":"INTERNAL","message":"服务器开小差了，请稍后再试"}}',
      })
    })
    await behind.getByRole('radio', { name: '春节' }).click()
    await expect(
      behind.getByText('我要过春节一辈子！', { exact: true }),
    ).toBeVisible()
    const elsewhere = behind.getByRole('button', { name: '把便利贴贴回去' })
    await elsewhere.focus()
    await expect(elsewhere).toBeFocused()
    release()
    await expect(
      behind.getByRole('button', { name: '我要过 xx 节日一辈子！' }),
    ).toBeVisible()
    await expect(elsewhere).toBeFocused()
  })

  test('节日装扮设置页卡片的「恢复正常」「退出」存好后，焦点落到第一个开关', async ({
    page,
  }, testInfo) => {
    const [user] = usersFor(16, testInfo)
    const origin = baseUrl(testInfo)
    await openSignedIn(page, origin, user!, CHRISTMAS, {
      ...DEFAULT_EFFECTS,
      festivalForever: 'spring',
      festivalSolo: true,
    })
    await page.goto('/settings/festival')
    await expect(heading(page, '节日装扮')).toBeVisible()
    await waitFestival(page)
    const festivalSwitch = page.getByRole('switch', { name: '节日装扮' })

    await page.getByRole('button', { name: '恢复正常' }).click()
    await expect(
      page.locator('.hd-row').filter({ hasText: '我要过春节一辈子！' }),
    ).toHaveCount(0)
    await expect(festivalSwitch).toBeFocused()

    await page.getByRole('button', { name: '退出', exact: true }).click()
    await expect(
      page.locator('.hd-row').filter({ hasText: '单身狗保护计划' }),
    ).toHaveCount(0)
    await expect(festivalSwitch).toBeFocused()
  })

  test('加载失败页面照常用；加载完成时页面已经离开或节日已经换了，不能再挂上去', async ({
    browser,
  }, testInfo) => {
    const [user] = usersFor(9, testInfo)
    const origin = baseUrl(testInfo)

    // 1) 把 holiday.ts / kits.ts 拦掉：页面照常用。
    const broken = await newSignedInContext(browser, origin, user, CHRISTMAS)
    const errors: string[] = []
    broken.page.on('pageerror', (error) => errors.push(error.message))
    await broken.page.route(
      /\/design\/assets\/holiday\/(holiday|kits)(\.ts|\.js)?(\?|$)/,
      (route) => route.abort(),
    )
    await broken.page.goto('/')
    await expect(heading(broken.page, '今天')).toBeVisible({ timeout: 15000 })
    await expectNoFestival(broken.page)
    await broken.page
      .getByRole('navigation', { name: '主导航' })
      .getByRole('link', { name: '我的', exact: true })
      .click()
    await expect(heading(broken.page, '我的')).toBeVisible()
    expect(errors).toEqual([])
    await broken.context.close()

    // 2) 加载还没回来就离开有装扮的页面。
    const left = await newSignedInContext(browser, origin, user, CHRISTMAS)
    let releaseHoliday!: () => void
    const holidayGate = new Promise<void>((resolve) => {
      releaseHoliday = resolve
    })
    let holidayRequested!: () => void
    const requested = new Promise<void>((resolve) => {
      holidayRequested = resolve
    })
    await left.page.route(
      /\/design\/assets\/holiday\/(holiday|kits)(\.ts|\.js)?(\?|$)/,
      async (route) => {
        holidayRequested()
        await holidayGate
        await route.continue()
      },
    )
    await left.page.goto('/')
    await expect(heading(left.page, '今天')).toBeVisible({ timeout: 15000 })
    await requested
    // 不刷新页面，从有装扮的页面切到别的设置页。
    await left.page
      .getByRole('navigation', { name: '主导航' })
      .getByRole('link', { name: '我的', exact: true })
      .click()
    await expect(heading(left.page, '我的')).toBeVisible()
    await left.page.locator('.hd-note a[href="/settings/appearance"]').click()
    await expect(heading(left.page, '外观')).toBeVisible()
    releaseHoliday()
    await left.page.waitForTimeout(300)
    await expectNoFestival(left.page)
    await left.context.close()

    // 3) 加载还没回来节日已经换了（圣诞 → 平常日子）。
    const changed = await newSignedInContext(browser, origin, user, CHRISTMAS)
    let releaseChanged!: () => void
    const changedGate = new Promise<void>((resolve) => {
      releaseChanged = resolve
    })
    let changedRequested!: () => void
    const changedReady = new Promise<void>((resolve) => {
      changedRequested = resolve
    })
    await changed.page.route(
      /\/design\/assets\/holiday\/(holiday|kits)(\.ts|\.js)?(\?|$)/,
      async (route) => {
        changedRequested()
        await changedGate
        await route.continue()
      },
    )
    await changed.page.goto('/')
    await expect(heading(changed.page, '今天')).toBeVisible({ timeout: 15000 })
    await changedReady
    await changed.page.clock.setFixedTime(
      new Date('2026-12-27T10:00:00-08:00'),
    )
    await changed.page.evaluate(() => {
      document.dispatchEvent(new Event('visibilitychange'))
    })
    await expect(changed.page.getByText('12月27日 周日', { exact: true })).toBeVisible()
    releaseChanged()
    await changed.page.waitForTimeout(300)
    await expectNoFestival(changed.page)
    await changed.context.close()

    // 4) 加载还没回来就退出登录。
    const out = await newSignedInContext(browser, origin, user, CHRISTMAS)
    let releaseOut!: () => void
    const outGate = new Promise<void>((resolve) => {
      releaseOut = resolve
    })
    let outRequested!: () => void
    const outReady = new Promise<void>((resolve) => {
      outRequested = resolve
    })
    await out.page.route(
      /\/design\/assets\/holiday\/(holiday|kits)(\.ts|\.js)?(\?|$)/,
      async (route) => {
        outRequested()
        await outGate
        await route.continue()
      },
    )
    await out.page.goto('/')
    await expect(heading(out.page, '今天')).toBeVisible({ timeout: 15000 })
    await outReady
    await out.page
      .getByRole('navigation', { name: '主导航' })
      .getByRole('link', { name: '我的', exact: true })
      .click()
    await expect(heading(out.page, '我的')).toBeVisible()
    await out.page.locator('.hd-note a[href="/settings/account-data"]').click()
    await expect(heading(out.page, '账号和数据')).toBeVisible()
    await out.page.locator('a[href="/settings/account"]').click()
    await expect(heading(out.page, '账号与安全')).toBeVisible()
    await out.page
      .getByRole('button', { name: '退出登录', exact: true })
      .click()
    await expect(out.page).toHaveURL('/login')
    await expect(
      out.page.getByRole('button', { name: '登录', exact: true }),
    ).toBeVisible()
    releaseOut()
    await out.page.waitForTimeout(300)
    await expectNoFestival(out.page)
    await out.context.close()
  })

  test('减少动态效果：节日装扮里没有东西在动', async ({
    page,
  }, testInfo) => {
    const [user] = usersFor(10, testInfo)
    const origin = baseUrl(testInfo)
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await openSignedIn(page, origin, user, CHRISTMAS)
    await waitFestival(page)

    const running = await page.evaluate(() => {
      const runningInsideFest: Element[] = []
      for (const animation of document.getAnimations()) {
        if (animation.playState !== 'running') continue
        const effect = animation.effect as KeyframeEffect | null
        const target = effect?.target
        if (
          target instanceof Element &&
          target.closest('.hd-fest')
        ) {
          runningInsideFest.push(target)
        }
      }
      return runningInsideFest.length
    })
    expect(running).toBe(0)
    const hang = await page
      .locator('.hd-fest-hang')
      .first()
      .evaluate((element) => {
        const style = getComputedStyle(element)
        return { name: style.animationName, state: style.animationPlayState }
      })
    expect(hang.name === 'none' || hang.state === 'paused').toBe(true)
    const bit = page.locator('.hd-fest-bit').first()
    if ((await bit.count()) > 0) {
      const state = await bit
        .locator('i')
        .first()
        .evaluate((element) => getComputedStyle(element).animationPlayState)
      expect(state).toBe('paused')
    }
    // 烟花不放、不冒出新的一层。
    await page.clock.runFor(3000)
    await expect(
      page.locator('.hd-paper > .hd-fest-air[data-front]'),
    ).toHaveCount(0)
  })

  test('装扮在的时候：今天页、日历页的按钮都点得到，日历翻月、点开一天、打开加日程；320 宽 125% 字号不横向滚动', async ({
    page,
  }, testInfo) => {
    const [user] = usersFor(11, testInfo)
    const origin = baseUrl(testInfo)
    await openSignedIn(page, origin, user, CHRISTMAS)
    await waitFestival(page)
    await expectNoHorizontalOverflow(page)

    await nav(page).getByRole('link', { name: '日历', exact: true }).click()
    await expect(heading(page, '12月')).toBeVisible({ timeout: 15000 })
    await waitFestival(page)

    const pages = page.locator('.hd-cal .hd-pages')
    const box = await pages.boundingBox()
    expect(box).not.toBeNull()
    const y = box!.y + box!.height / 2
    const startX = box!.x + box!.width * 0.82
    const endX = box!.x + box!.width * 0.18
    await page.mouse.move(startX, y)
    await page.mouse.down()
    for (let step = 1; step <= 8; step += 1) {
      await page.mouse.move(startX + ((endX - startX) * step) / 8, y)
      await page.waitForTimeout(6)
    }
    await page.mouse.up()
    await expect(heading(page, '1月')).toBeVisible({ timeout: 3000 })
    await expect
      .poll(() => pages.getAttribute('data-moving'), { timeout: 5000 })
      .toBeNull()

    const cell = page.locator(
      '.hd-page[data-at="now"] .hd-cell[data-date="2027-01-05"]',
    )
    await cell.click()
    await expect(cell).toHaveAttribute('aria-expanded', 'true')
    await expect(page.locator('.hd-dayview')).toBeVisible()

    // 打开「添加日程」弹窗，不挡点按。
    await page
      .getByRole('button', { name: '添加日程', exact: true })
      .first()
      .click()
    const dialog = page.getByRole('dialog', { name: '添加日程' })
    await expect(dialog).toBeVisible()
    await dialog.getByRole('button', { name: '取消', exact: true }).click()
    await expect(dialog).toHaveCount(0)

    // 320 宽、125% 字号：今天页和日历页都不横向滚动。
    await page.setViewportSize({ width: 320, height: 780 })
    await page.evaluate(() => {
      document.documentElement.style.fontSize = '125%'
    })
    await expectNoHorizontalOverflow(page)
    await nav(page).getByRole('link', { name: '今天', exact: true }).click()
    await expect(heading(page, '今天')).toBeVisible()
    await expectNoHorizontalOverflow(page)
  })

  test('换人登录换成新的人的节日设置', async ({
    page,
  }, testInfo) => {
    const [userA, userB] = usersFor(12, testInfo, 2)
    const origin = baseUrl(testInfo)
    await openSignedIn(page, origin, userA!, CHRISTMAS, {
      ...DEFAULT_EFFECTS,
      festivalForever: 'spring',
    })
    await page.goto('/settings/festival')
    await expect(heading(page, '节日装扮')).toBeVisible()
    await expect(
      page.getByText('现在看到的是「春节」', { exact: true }),
    ).toBeVisible()

    await loginApi(page.context().request, origin, userB!)
    await resetPrefs(page.context().request, origin, DEFAULT_EFFECTS)
    await page.goto('/settings/festival')
    await expect(heading(page, '节日装扮')).toBeVisible()
    await waitFestival(page)
    await expect(
      page.getByText('现在看到的是「圣诞」', { exact: true }),
    ).toBeVisible()
    await expect(
      page.locator('.hd-row').filter({ hasText: '我要过春节一辈子！' }),
    ).toHaveCount(0)
  })

  test('圣诞装扮开着：日历翻月、点开一天收起、进年历点月份回来、按返回，每步都停稳、不横向滚动，最后今天页还有装扮', async ({
    page,
  }, testInfo) => {
    const [user] = usersFor(17, testInfo)
    const origin = baseUrl(testInfo)
    await openSignedIn(page, origin, user!, CHRISTMAS)
    await waitFestival(page)
    await expectNoHorizontalOverflow(page)

    await nav(page).getByRole('link', { name: '日历', exact: true }).click()
    await expect(heading(page, '12月')).toBeVisible({ timeout: 15000 })
    await waitFestival(page)
    await expectNoHorizontalOverflow(page)

    const pages = page.locator('.hd-cal .hd-pages')
    const dragMonth = async (direction: 'left' | 'right'): Promise<void> => {
      const box = await pages.boundingBox()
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
    const waitPagerSettled = async (): Promise<void> => {
      await expect
        .poll(() => pages.getAttribute('data-moving'), { timeout: 5000 })
        .toBeNull()
    }

    await dragMonth('left')
    await expect(heading(page, '1月')).toBeVisible({ timeout: 5000 })
    await waitPagerSettled()
    await expectNoHorizontalOverflow(page)
    await dragMonth('right')
    await expect(heading(page, '12月')).toBeVisible({ timeout: 5000 })
    await waitPagerSettled()
    await expectNoHorizontalOverflow(page)

    const cell = page.locator(
      '.hd-page[data-at="now"] .hd-cell[data-date="2026-12-24"]',
    )
    await cell.click()
    await expect(cell).toHaveAttribute('aria-expanded', 'true')
    await expect(page.locator('.hd-dayview')).toBeVisible()
    await expect(page.locator('.hd-page[data-at="now"] .hd-days')).toHaveAttribute(
      'data-shown',
      '',
    )
    await expect(
      page.locator('.hd-page[data-at="now"] .hd-days'),
    ).not.toHaveAttribute('data-moving', '')
    await expectNoHorizontalOverflow(page)
    await cell.click()
    await expect(cell).toHaveAttribute('aria-expanded', 'false')
    await expect(
      page.locator('.hd-page[data-at="now"] .hd-days'),
    ).not.toHaveAttribute('data-shown', '')
    await expect
      .poll(() =>
        page.evaluate(() => {
          const state = window.history.state as Record<string, unknown> | null
          if (state === null) return null
          const value = state.__hdBackGuard
          return typeof value === 'number' ? value : null
        }),
      )
      .toBeNull()

    const zoom = page.locator('.hd-zoom')
    const waitZoomSettled = async (
      view: 'month' | 'year',
    ): Promise<void> => {
      await expect
        .poll(
          () =>
            zoom.evaluate((element) => ({
              view: element.getAttribute('data-view'),
              near: element.getAttribute('data-near'),
              zooming: element.hasAttribute('data-zooming'),
            })),
          { timeout: 8000 },
        )
        .toEqual({ view, near: view, zooming: false })
    }
    await page
      .getByRole('button', { name: '看 2026 年的年历', exact: true })
      .click()
    await expect(heading(page, '2026年')).toBeVisible({ timeout: 8000 })
    await waitZoomSettled('year')
    await expectNoHorizontalOverflow(page)

    await page.locator('.hd-mini[data-ym="2026-5"]').click()
    await expect(heading(page, '5月')).toBeVisible({ timeout: 8000 })
    await waitZoomSettled('month')
    await expectNoHorizontalOverflow(page)

    await page.goBack()
    await expect(page).toHaveURL('/')
    await expect(heading(page, '今天')).toBeVisible({ timeout: 15000 })
    await waitFestival(page)
    await expectNoHorizontalOverflow(page)
  })

  test('堆积：换页清空、从头一个一个落，彩纸快速来回 6 次也不突然冒出一堆', async ({
    browser,
  }, testInfo) => {
    const [user] = usersFor(19, testInfo)
    const origin = baseUrl(testInfo)
    await runPileSwitchRapid(
      browser,
      origin,
      user,
      'bits',
      '2026-12-31T10:00:00-08:00',
    )
  })

  test('堆积：换页清空、从头一个一个落，下雪快速来回 6 次也不突然冒出一堆', async ({
    browser,
  }, testInfo) => {
    const [user] = usersFor(22, testInfo)
    const origin = baseUrl(testInfo)
    await runPileSwitchRapid(browser, origin, user, 'snow', CHRISTMAS)
  })

  test('堆积：切到后台再回来不清空，数目不变少，接着落', async ({
    browser,
  }, testInfo) => {
    const [user] = usersFor(20, testInfo)
    const origin = baseUrl(testInfo)
    for (const { kind, time } of PILE_DATES) {
      const { context, page } = await newSignedInContext(
        browser,
        origin,
        user,
        time,
      )
      await page.goto('/')
      await expect(heading(page, '今天')).toBeVisible({ timeout: 15000 })
      await waitFestival(page)
      await waitPileSome(page, kind, 1, 0.3)
      await startPileRecorder(page, kind)
      await page.waitForFunction(
        () =>
          ((window as unknown as PileRecorderState).__pileFrames?.length ?? 0) >
          0,
        undefined,
        { polling: 'raf' },
      )
      const before = await measurePile(page, kind)
      const beforeValue = pileValue(before, kind)
      expect(beforeValue, `${kind} 切后台前还没有堆积`).toBeGreaterThan(0)
      await markPileFrames(page)
      await page.evaluate(() => {
        Object.defineProperty(document, 'hidden', {
          configurable: true,
          get: () => true,
        })
        Object.defineProperty(document, 'visibilityState', {
          configurable: true,
          get: () => 'hidden',
        })
        document.dispatchEvent(new Event('visibilitychange'))
      })
      // 按页面里的帧数等一会儿，跨过定时落下的机会。
      await waitAnimationFrames(page, 24)
      const during = await measurePile(page, kind)
      expect(
        pileValue(during, kind),
        `${kind} 切到后台后变少了`,
      ).toBeGreaterThanOrEqual(beforeValue)
      await page.evaluate(() => {
        Reflect.deleteProperty(document, 'hidden')
        Reflect.deleteProperty(document, 'visibilityState')
        document.dispatchEvent(new Event('visibilitychange'))
      })
      await markPileFrames(page)
      await page.waitForFunction(
        ({ kind, beforeValue }) => {
          const state = window as unknown as PileRecorderState
          const frames = (state.__pileFrames ?? []).slice(
            state.__pileMark ?? 0,
          )
          return frames.some((frame) => {
            const value =
              kind === 'bits'
                ? frame.landed
                : frame.height
            return value > beforeValue + 1e-6
          })
        },
        { kind, beforeValue },
        { polling: 'raf', timeout: 15000 },
      )
      const { frames, mark } = await stopPileRecorder(page)
      await context.close()
      const afterHide = frames.slice(mark)
      expect(afterHide.length, `${kind} 切后台后没有记录到帧`).toBeGreaterThan(0)
      for (const frame of afterHide) {
        expect(
          pileValue(frame, kind),
          `${kind} 切后台回来变少了`,
        ).toBeGreaterThanOrEqual(beforeValue - 1e-6)
      }
      const last = afterHide[afterHide.length - 1]!
      expect(pileValue(last, kind), `${kind} 回来没有接着落`).toBeGreaterThan(
        beforeValue,
      )
    }
  })

  test('堆积：减少动态效果时切过去和卡片一起出现，没有东西在动', async ({
    browser,
  }, testInfo) => {
    const [user] = usersFor(21, testInfo)
    const origin = baseUrl(testInfo)
    for (const { kind, time } of PILE_DATES) {
      const { context, page } = await newSignedInContext(
        browser,
        origin,
        user,
        time,
      )
      await page.emulateMedia({ reducedMotion: 'reduce' })
      await page.goto('/me')
      await expect(heading(page, '我的')).toBeVisible({ timeout: 15000 })
      await waitFestival(page)
      await waitPileSome(page, kind, 1, 0.3)
      await startPileRecorder(page, kind)
      await waitPileFrame(page)
      const go = async (
        label: string,
        expected: string | RegExp,
      ): Promise<void> => {
        await markOldPileEls(page)
        await nav(page).getByRole('link', { name: label, exact: true }).click()
        await expect(heading(page, expected)).toBeVisible({ timeout: 15000 })
      }
      await go('日历', /月$/)
      await waitAnimationFrames(page, 12)
      await go('我的', '我的')
      await waitAnimationFrames(page, 12)
      const { frames } = await stopPileRecorder(page)
      await context.close()

      const segments = switchSegments(frames)
      expect(segments.length, `${kind} 换页次数`).toBeGreaterThanOrEqual(2)
      let sawCards = false
      for (const segment of segments) {
        const cleanIndex = segment.findIndex(
          (frame) => frame.oldPileLeft === 0 && frame.oldLooseLeft === 0,
        )
        expect(
          cleanIndex,
          `${kind} 旧页面的堆积一直没有从页面上去掉`,
        ).toBeGreaterThanOrEqual(0)
        const contentIndex = segment.findIndex(
          (frame, index) => index >= cleanIndex && headingMatches(frame, false),
        )
        expect(contentIndex, `${kind} 切过去没有画出新页面`).toBeGreaterThanOrEqual(
          0,
        )
        const content = segment[contentIndex]!
        const base = pileValue(content, kind)
        expect(content.piles, `${kind} 切过去没有堆积层`).toBeGreaterThan(0)
        expect(base, `${kind} 切过去堆积没有一起出现`).toBeGreaterThan(0)
        if (content.cards > 0) {
          sawCards = true
          expect(base, `${kind} 有卡片却没有堆积`).toBeGreaterThan(0)
        }
        for (const frame of segment.slice(cleanIndex)) {
          expect(frame.oldPileLeft).toBe(0)
          expect(frame.oldLooseLeft).toBe(0)
        }
        const firstSeen: Record<string, number> = {}
        const firstShape: Record<string, string> = {}
        const baseIds = Object.keys(content.pileBlocks)
        for (const frame of segment.slice(contentIndex)) {
          for (const hostId of baseIds) {
            expect(
              frame.pileBlocks[hostId],
              `${kind} 堆积不见了`,
            ).toBeDefined()
          }
          for (const [hostId, value] of Object.entries(frame.pileBlocks)) {
            const previous = firstSeen[hostId]
            if (previous === undefined) {
              firstSeen[hostId] = value
            } else if (kind === 'bits') {
              expect(
                Math.abs(value - previous),
                `${kind} 堆积在动`,
              ).toBeLessThan(1e-6)
            }
          }
          for (const [hostId, shape] of Object.entries(frame.pilePaths)) {
            const previous = firstShape[hostId]
            if (previous === undefined) {
              firstShape[hostId] = shape
            } else {
              expect(shape, `${kind} 堆积在动`).toBe(previous)
            }
          }
        }
        for (const frame of segment.slice(contentIndex)) {
          expect(frame.running, `${kind} 还有东西在动`).toBe(0)
          expect(frame.loose, `${kind} 还有东西在落`).toBe(0)
          expect(frame.oldPileLeft).toBe(0)
          expect(frame.oldLooseLeft).toBe(0)
        }
      }
      expect(sawCards, `${kind} 没有看到卡片和堆积一起出现`).toBe(true)
    }
  })
})
