/// <reference lib="dom" />
// 补打卡界面端到端测试：设置弹窗、学习页「补打以前的」、领卡、送卡、取数先显示后保存。
import { expect, test } from '@playwright/test'
import type { Locator, Page, Route } from '@playwright/test'
import { addDays, formatDateLabel, localToday } from '../../shared/logic/dateTime.ts'
import { canCheckIn, computeStreak } from '../../shared/logic/streak.ts'
import {
  DEFAULT_MAKEUP,
  MAKEUP_TASK_OPEN,
  effectiveMakeupEvery,
} from '../../shared/schemas/makeup.ts'
import type { MakeupCards, MakeupSettings } from '../../shared/schemas/makeup.ts'
import type { Theme } from '../../shared/schemas/index.ts'
import { createFakePrefs, mockPrefsApi } from './helpers.ts'

type HabitStatus = 'active' | 'paused'

interface FakeRecent {
  date: string
  createdAt: string
}

interface FakeHabit {
  id: string
  name: string
  status: HabitStatus
  dates: string[]
  recent: FakeRecent[]
}

type FakeCards = MakeupCards

interface FakeCard {
  id: number
  source: 'task' | 'streak'
  earnedDate: string
  earnedHabitId: string | null
  usedHabitId: string | null
  usedDate: string | null
}

interface FakeUser {
  username: string
  nickname: string
  role: 'user' | 'admin'
}

interface HabitSeed {
  name: string
  status?: HabitStatus
  dates?: string[]
  recent?: FakeRecent[]
}

interface SetupOptions {
  user?: FakeUser
  habits?: HabitSeed[]
  otherHabits?: HabitSeed[]
  cards?: FakeCards
  otherCards?: FakeCards
  makeup?: Partial<MakeupSettings>
  theme?: Theme
  time?: Date
}

interface FakeAccount {
  habits: FakeHabit[]
  cards: FakeCard[]
  cardSeq: number
}

interface HabitsFixture {
  user: FakeUser
  calls: {
    list: number
    create: Array<{ id: string; name: string }>
    checkin: Array<{ id: string; date: string; done: boolean; today: string }>
    claim: string[]
    prefsPatch: Array<Record<string, unknown>>
  }
  listGate: Promise<void> | null
  checkinGate: Promise<void> | null
  claimGate: Promise<void> | null
  failListRemaining: number
  failCheckinRemaining: number
  failClaimRemaining: number
  failPrefsPatchRemaining: number
  loseClaimResponseOnce: boolean
  rejectCheckinOnce: string | null
  consumeCardElsewhere(username?: string): void
  cardsSummary(username?: string): MakeupCards
  habits(username?: string): FakeHabit[]
  setMakeupPrefs(makeup: Partial<MakeupSettings>): void
}

const ALICE: FakeUser = { username: 'alice', nickname: '小满', role: 'user' }
const BOB: FakeUser = { username: 'bob', nickname: '小满二号', role: 'user' }
const FIXED = new Date('2026-12-28T09:00:00+08:00')
const TODAY = '2026-12-28'
const YDAY = '2026-12-27'

function clone<T>(value: T): T {
  return structuredClone(value)
}

function deferred(): { promise: Promise<void>; release: () => void } {
  let release = (): void => undefined
  const promise = new Promise<void>((resolve) => {
    release = resolve
  })
  return { promise, release }
}

function recentFor(date: string, createdAt?: string): FakeRecent {
  return { date, createdAt: createdAt ?? `${date}T10:00:00+08:00` }
}

function seedHabit(seed: HabitSeed, index: number): FakeHabit {
  const dates = [...(seed.dates ?? [])]
  return {
    id: `00000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`,
    name: seed.name,
    status: seed.status ?? 'active',
    dates: [...dates].sort(),
    recent: seed.recent
      ? clone(seed.recent)
      : dates.map((date) => recentFor(date)),
  }
}

function normalize(habits: FakeHabit[]): FakeHabit[] {
  return [
    ...habits.filter((habit) => habit.status === 'active'),
    ...habits.filter((habit) => habit.status === 'paused'),
  ]
}

function errorBody(code: string, message: string): string {
  return JSON.stringify({ error: { code, message } })
}

class RouteError extends Error {
  readonly status: number
  readonly code: string

  constructor(status: number, code: string, message: string) {
    super(message)
    this.status = status
    this.code = code
  }
}

function createAccount(seeds: HabitSeed[], cards: FakeCards): FakeAccount {
  const account: FakeAccount = {
    habits: normalize(seeds.map(seedHabit)),
    cards: [],
    cardSeq: 0,
  }
  for (let index = 0; index < cards.left; index += 1) {
    account.cardSeq += 1
    account.cards.push({
      id: account.cardSeq,
      source: 'streak',
      earnedDate: addDays(TODAY, -1),
      earnedHabitId: null,
      usedHabitId: null,
      usedDate: null,
    })
  }
  if (cards.lastClaimDate !== null) {
    account.cardSeq += 1
    account.cards.push({
      id: account.cardSeq,
      source: 'task',
      earnedDate: cards.lastClaimDate,
      earnedHabitId: null,
      usedHabitId: null,
      usedDate: addDays(TODAY, -1),
    })
  }
  return account
}

function summaryOf(account: FakeAccount): MakeupCards {
  const left = account.cards.filter((card) => card.usedDate === null).length
  const taskDates = account.cards
    .filter((card) => card.source === 'task')
    .map((card) => card.earnedDate)
    .sort()
  return {
    left,
    lastClaimDate:
      taskDates.length > 0 ? taskDates[taskDates.length - 1]! : null,
  }
}

function summaryOfRaw(account: FakeAccount): MakeupCards {
  return summaryOf(account)
}

async function setupMakeup(
  page: Page,
  options: SetupOptions = {},
): Promise<HabitsFixture> {
  const time = options.time ?? FIXED
  await page.clock.install({ time })
  await page.clock.pauseAt(time)

  const fakePrefs = createFakePrefs(
    options.theme ? { theme: options.theme } : {},
  )
  if (fakePrefs.state.effects) {
    fakePrefs.state.effects = {
      ...fakePrefs.state.effects,
      makeup: {
        ...DEFAULT_MAKEUP,
        ...options.makeup,
        on: options.makeup?.on ?? false,
      },
    }
  }
  await mockPrefsApi(page, fakePrefs)

  const user = options.user ?? ALICE
  const otherUser = BOB
  const accounts = new Map<string, FakeAccount>()
  accounts.set(
    user.username,
    createAccount(options.habits ?? [], options.cards ?? { left: 0, lastClaimDate: null }),
  )
  accounts.set(
    otherUser.username,
    createAccount(
      options.otherHabits ?? [],
      options.otherCards ?? { left: 0, lastClaimDate: null },
    ),
  )
  // 今天才补打的以前的日子，按后台规矩当初一定用掉了一张卡；种子里补上，
  // 这样取消时卡能还回来。
  const initialMakeup = fakePrefs.state.effects?.makeup
  if (initialMakeup?.on) {
    for (const account of accounts.values()) {
      for (const habit of account.habits) {
        for (const entry of habit.recent) {
          if (entry.date >= TODAY) continue
          if (localToday(Date.parse(entry.createdAt), 'Asia/Shanghai') !== TODAY) {
            continue
          }
          if (
            account.cards.some(
              (card) =>
                card.usedHabitId === habit.id &&
                card.usedDate === entry.date,
            )
          ) {
            continue
          }
          account.cardSeq += 1
          account.cards.push({
            id: account.cardSeq,
            source: 'streak',
            earnedDate: entry.date,
            earnedHabitId: habit.id,
            usedHabitId: habit.id,
            usedDate: entry.date,
          })
        }
      }
    }
  }

  const fixture: HabitsFixture = {
    user,
    calls: { list: 0, create: [], checkin: [], claim: [], prefsPatch: [] },
    listGate: null,
    checkinGate: null,
    claimGate: null,
    failListRemaining: 0,
    failCheckinRemaining: 0,
    failClaimRemaining: 0,
    failPrefsPatchRemaining: 0,
    loseClaimResponseOnce: false,
    rejectCheckinOnce: null,
    consumeCardElsewhere(username = fixture.user.username) {
      const account = accounts.get(username)
      if (!account) return
      const card = account.cards.find((item) => item.usedDate === null)
      if (!card) return
      card.usedHabitId = 'other-phone'
      card.usedDate = addDays(TODAY, -1)
    },
    cardsSummary(username = fixture.user.username) {
      const account = accounts.get(username)
      return account ? summaryOfRaw(account) : { left: 0, lastClaimDate: null }
    },
    habits(username = fixture.user.username) {
      return accounts.get(username)?.habits ?? []
    },
    setMakeupPrefs(makeup) {
      if (!fakePrefs.state.effects) return
      fakePrefs.state.effects = {
        ...fakePrefs.state.effects,
        makeup: {
          ...DEFAULT_MAKEUP,
          ...makeup,
          on: makeup.on ?? true,
        },
      }
    },
  }

  await page.route('**/api/auth/me', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        user: fixture.user,
        prefs: fakePrefs.authPrefs(),
      }),
    }),
  )
  await page.route('**/api/auth/login', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        user: fixture.user,
        prefs: fakePrefs.authPrefs(),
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
  await page.route('**/api/setup/status', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: '{"needed":false}',
    }),
  )

  // 覆盖默认偏好接口，记下 PATCH 内容，也能模拟没存上。
  await page.route('**/api/prefs', async (route) => {
    const request = route.request()
    if (request.method() === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(fakePrefs.fullPrefs()),
      })
      return
    }
    if (request.method() === 'PATCH') {
      let body: Record<string, unknown>
      try {
        body = request.postDataJSON() as Record<string, unknown>
      } catch {
        await route.fulfill({
          status: 400,
          contentType: 'application/json',
          body: errorBody('INVALID_INPUT', '请求内容不完整或格式不对'),
        })
        return
      }
      fixture.calls.prefsPatch.push(clone(body))
      if (fixture.failPrefsPatchRemaining > 0) {
        fixture.failPrefsPatchRemaining -= 1
        await route.fulfill({
          status: 500,
          contentType: 'application/json',
          body: errorBody('INTERNAL', '服务器开小差了，请稍后再试'),
        })
        return
      }
      fakePrefs.applyPatch(body)
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(fakePrefs.fullPrefs()),
      })
      return
    }
    await route.fulfill({ status: 405, body: '' })
  })

  const applyCheckin = (
    account: FakeAccount,
    id: string,
    date: string,
    done: boolean,
    today: string,
    makeup: MakeupSettings,
  ): {
    date: string
    done: boolean
    cards: MakeupCards
    awarded?: boolean
  } => {
    const awardEvery = effectiveMakeupEvery(makeup.every, MAKEUP_TASK_OPEN)
    const target = account.habits.find((habit) => habit.id === id)
    if (!target) throw new RouteError(404, 'NOT_FOUND', '找不到这个习惯')
    if (target.status !== 'active') {
      throw new RouteError(400, 'INVALID_INPUT', '这个习惯暂停了')
    }
    const yesterday = addDays(today, -1)
    const has = target.dates.includes(date)
    const addCheckin = (): void => {
      if (!target.dates.includes(date)) {
        target.dates = [...target.dates, date].sort()
      }
      if (!target.recent.some((entry) => entry.date === date)) {
        account.cardSeq += 1
        target.recent = [
          ...target.recent,
          {
            date,
            createdAt: `${today}T12:00:${String(account.cardSeq % 60).padStart(2, '0')}+08:00`,
          },
        ].sort(
          (left, right) =>
            left.date.localeCompare(right.date) ||
            left.createdAt.localeCompare(right.createdAt),
        )
      }
    }
    const refundUsed = (): void => {
      const card = account.cards.find(
        (item) =>
          item.usedHabitId === id &&
          item.usedDate === date &&
          item.usedDate !== null,
      )
      if (!card) return
      card.usedHabitId = null
      card.usedDate = null
    }
    const removeStreakCard = (): void => {
      const index = account.cards.findIndex(
        (card) =>
          card.source === 'streak' &&
          card.earnedHabitId === id &&
          card.earnedDate === date &&
          card.usedDate === null,
      )
      if (index >= 0) account.cards.splice(index, 1)
    }
    if (!done) {
      if (!makeup.on) {
        if (date !== today && date !== yesterday) {
          throw new RouteError(400, 'INVALID_INPUT', '只能补打前一天')
        }
        if (date < today) refundUsed()
        if (date === today) removeStreakCard()
      } else if (date === today || date === yesterday) {
        if (date < today) refundUsed()
        if (date === today) removeStreakCard()
      } else {
        const used = account.cards.some(
          (card) =>
            card.usedHabitId === id &&
            card.usedDate === date &&
            card.usedDate !== null,
        )
        if (!used) {
          throw new RouteError(400, 'INVALID_INPUT', '这一天不是用卡补的')
        }
        refundUsed()
      }
      if (has) {
        target.dates = target.dates.filter((item) => item !== date)
        target.recent = target.recent.filter((entry) => entry.date !== date)
      }
      return {
        date,
        done: false,
        cards: summaryOf(account),
      }
    }
    if (!makeup.on) {
      if (date !== today && date !== yesterday) {
        throw new RouteError(400, 'INVALID_INPUT', '只能补打前一天')
      }
      addCheckin()
      return {
        date,
        done: true,
        cards: summaryOf(account),
        awarded: false,
      }
    }
    const firstDate = [...target.dates].sort()[0] ?? null
    const check = canCheckIn(date, today, {
      makeupReach: makeup.reach,
      firstCheckinDate: firstDate,
    })
    if (!check.ok) {
      throw new RouteError(
        400,
        'INVALID_INPUT',
        check.message ?? '不能补',
      )
    }
    if (date === today) {
      const streakDates = has ? target.dates : [...target.dates, date]
      const streak = computeStreak({
        dates: streakDates,
        restDays: [],
        today: date,
      })
      addCheckin()
      const shouldAward =
        awardEvery !== 0 &&
        streak.current > 0 &&
        streak.current % awardEvery === 0
      let awarded = false
      if (
        shouldAward &&
        !account.cards.some(
          (card) =>
            card.source === 'streak' &&
            card.earnedHabitId === id &&
            card.earnedDate === date,
        )
      ) {
        account.cardSeq += 1
        account.cards.push({
          id: account.cardSeq,
          source: 'streak',
          earnedDate: date,
          earnedHabitId: id,
          usedHabitId: null,
          usedDate: null,
        })
        awarded = true
      }
      return {
        date,
        done: true,
        cards: summaryOf(account),
        awarded,
      }
    }
    if (has) {
      return {
        date,
        done: true,
        cards: summaryOf(account),
        awarded: false,
      }
    }
    const unused = account.cards
      .filter((card) => card.usedDate === null)
      .sort(
        (left, right) =>
          left.earnedDate.localeCompare(right.earnedDate) ||
          left.id - right.id,
      )[0]
    if (!unused) {
      throw new RouteError(400, 'INVALID_INPUT', '没有补打卡了')
    }
    unused.usedHabitId = id
    unused.usedDate = date
    addCheckin()
    return {
      date,
      done: true,
      cards: summaryOf(account),
      awarded: false,
    }
  }

  const handleHabits = async (route: Route): Promise<void> => {
    const request = route.request()
    const method = request.method()
    const pathname = new URL(request.url()).pathname
    const username = fixture.user.username
    const account = accounts.get(username)
    if (!account) {
      await route.fulfill({
        status: 404,
        contentType: 'application/json',
        body: errorBody('NOT_FOUND', '找不到'),
      })
      return
    }
    const makeup: MakeupSettings = {
      ...DEFAULT_MAKEUP,
      ...(fakePrefs.state.effects?.makeup ?? {}),
    }
    const body = (): Record<string, unknown> => {
      try {
        return request.postDataJSON() as Record<string, unknown>
      } catch {
        return {}
      }
    }
    if (pathname === '/api/habits' && method === 'GET') {
      fixture.calls.list += 1
      if (fixture.listGate) await fixture.listGate
      if (fixture.failListRemaining > 0) {
        fixture.failListRemaining -= 1
        await route.fulfill({
          status: 500,
          contentType: 'application/json',
          body: errorBody('INTERNAL', '服务器开小差了，请稍后再试'),
        })
        return
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          habits: clone(account.habits),
          cards: summaryOf(account),
        }),
      })
      return
    }
    if (pathname === '/api/habits' && method === 'POST') {
      const input = body()
      const id = typeof input.id === 'string' ? input.id : ''
      const name = typeof input.name === 'string' ? input.name : ''
      fixture.calls.create.push({ id, name })
      if (account.habits.some((habit) => habit.name === name)) {
        await route.fulfill({
          status: 400,
          contentType: 'application/json',
          body: errorBody('INVALID_INPUT', `已经有「${name}」了，换一个`),
        })
        return
      }
      const created: FakeHabit = {
        id,
        name,
        status: 'active',
        dates: [],
        recent: [],
      }
      const active = account.habits.filter((habit) => habit.status === 'active')
      const paused = account.habits.filter((habit) => habit.status === 'paused')
      account.habits = [...active, created, ...paused]
      await route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify({ habit: clone(created) }),
      })
      return
    }
    if (pathname === '/api/habits/order' && method === 'PUT') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: '{"ok":true}',
      })
      return
    }
    if (pathname === '/api/habits/cards/claim' && method === 'POST') {
      const input = body()
      const today = typeof input.today === 'string' ? input.today : TODAY
      fixture.calls.claim.push(today)
      if (fixture.claimGate) await fixture.claimGate
      if (fixture.failClaimRemaining > 0) {
        fixture.failClaimRemaining -= 1
        await route.fulfill({
          status: 500,
          contentType: 'application/json',
          body: errorBody('INTERNAL', '服务器开小差了，请稍后再试'),
        })
        return
      }
      if (!MAKEUP_TASK_OPEN) {
        await route.fulfill({
          status: 400,
          contentType: 'application/json',
          body: errorBody('INVALID_INPUT', '现在先靠坚持打卡送卡'),
        })
        return
      }
      if (
        !makeup.on ||
        makeup.task.trim() === ''
      ) {
        await route.fulfill({
          status: 400,
          contentType: 'application/json',
          body: errorBody('INVALID_INPUT', '这个没有开'),
        })
        return
      }
      if (
        !account.cards.some(
          (card) => card.source === 'task' && card.earnedDate === today,
        )
      ) {
        account.cardSeq += 1
        account.cards.push({
          id: account.cardSeq,
          source: 'task',
          earnedDate: today,
          earnedHabitId: null,
          usedHabitId: null,
          usedDate: null,
        })
      }
      if (fixture.loseClaimResponseOnce) {
        fixture.loseClaimResponseOnce = false
        await route.abort('failed')
        return
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ cards: summaryOf(account) }),
      })
      return
    }
    const checkinMatch =
      /^\/api\/habits\/([^/]+)\/checkins\/([^/]+)$/.exec(pathname)
    if (checkinMatch && method === 'PUT') {
      const id = decodeURIComponent(checkinMatch[1] ?? '')
      const date = decodeURIComponent(checkinMatch[2] ?? '')
      const input = body()
      const done = input.done === true
      const today = typeof input.today === 'string' ? input.today : TODAY
      fixture.calls.checkin.push({ id, date, done, today })
      if (fixture.checkinGate) await fixture.checkinGate
      if (fixture.failCheckinRemaining > 0) {
        fixture.failCheckinRemaining -= 1
        await route.fulfill({
          status: 500,
          contentType: 'application/json',
          body: errorBody('INTERNAL', '服务器开小差了，请稍后再试'),
        })
        return
      }
      if (fixture.rejectCheckinOnce !== null) {
        const message = fixture.rejectCheckinOnce
        fixture.rejectCheckinOnce = null
        await route.fulfill({
          status: 400,
          contentType: 'application/json',
          body: errorBody('INVALID_INPUT', message),
        })
        return
      }
      try {
        const result = applyCheckin(account, id, date, done, today, makeup)
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(result),
        })
      } catch (error) {
        if (error instanceof RouteError) {
          await route.fulfill({
            status: error.status,
            contentType: 'application/json',
            body: errorBody(error.code, error.message),
          })
          return
        }
        await route.fulfill({
          status: 500,
          contentType: 'application/json',
          body: errorBody('INTERNAL', '服务器开小差了，请稍后再试'),
        })
      }
      return
    }
    await route.fulfill({
      status: 404,
      contentType: 'application/json',
      body: errorBody('NOT_FOUND', '找不到这个习惯'),
    })
  }

  await page.route('**/api/habits**', handleHabits)
  return fixture
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function heading(page: Page, name: string): Locator {
  return page.getByRole('heading', { name, level: 1 })
}

function dialog(page: Page, title: string): Locator {
  return page.locator('.hd-sheet').filter({
    has: page.locator('.hd-sheet__head .hd-text-title', {
      hasText: new RegExp(`^${escapeRegExp(title)}$`),
    }),
  })
}

function toast(page: Page): Locator {
  return page.locator('.hd-toast')
}

function makeupCard(page: Page): Locator {
  return page.locator('main > .hd-card--list').filter({
    has: page.getByRole('button', { name: /补打以前的/ }),
  })
}

function studyTodayCard(page: Page): Locator {
  return page.locator('section[aria-label="打卡"] .hd-settle')
}

function todayHabitsCard(page: Page): Locator {
  return page.locator('section[aria-label="打卡"] .hd-settle')
}

function rowIn(scope: Locator, name: string): Locator {
  const page = scope.page()
  return scope.locator('.hd-row').filter({
    has: page.locator('.hd-row__title', {
      hasText: new RegExp(`^${escapeRegExp(name)}$`),
    }),
  })
}

function checkboxIn(scope: Locator, name: string): Locator {
  return rowIn(scope, name).getByRole('checkbox')
}

function makeupRow(page: Page): Locator {
  return page.locator('main > .hd-card--list').filter({
    has: page.locator('.hd-row__title', {
      hasText: /^补打卡$/,
    }),
  })
}

async function waitSheetIn(sheet: Locator): Promise<void> {
  await expect(sheet).toBeVisible()
  await sheet.evaluate(async (element) => {
    await Promise.all(
      element
        .getAnimations()
        .map((animation) => animation.finished.catch(() => undefined)),
    )
  })
}

async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const metrics = await page.evaluate(() => {
    const sheetBody = document.querySelector<HTMLElement>('.hd-sheet__body')
    return {
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
      bodyScrollWidth: document.body.scrollWidth,
      sheetScrollWidth: sheetBody?.scrollWidth ?? null,
      sheetClientWidth: sheetBody?.clientWidth ?? null,
    }
  })
  expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.clientWidth)
  expect(metrics.bodyScrollWidth).toBeLessThanOrEqual(metrics.clientWidth)
  if (
    metrics.sheetScrollWidth !== null &&
    metrics.sheetClientWidth !== null
  ) {
    expect(metrics.sheetScrollWidth).toBeLessThanOrEqual(
      metrics.sheetClientWidth + 1,
    )
  }
}

async function waitCheckinPut(
  page: Page,
  action: () => Promise<void>,
  ok = true,
): Promise<void> {
  const responsePromise = page.waitForResponse((response) => {
    const url = new URL(response.url())
    return (
      response.request().method() === 'PUT' &&
      /^\/api\/habits\/[^/]+\/checkins\/[^/]+$/.test(url.pathname) &&
      (ok ? response.status() < 300 : response.status() >= 400)
    )
  })
  await action()
  await responsePromise
}

async function openMakeupSheet(page: Page): Promise<Locator> {
  await makeupRow(page).getByRole('button').click()
  const sheet = dialog(page, '补打卡')
  await waitSheetIn(sheet)
  return sheet
}

// ---------------------------------------------------------------- 第 0 节
test('0. 一个习惯都没有：学习页「添加第一个习惯」直接打开新习惯弹窗；返回键先关弹窗', async ({
  page,
}) => {
  const fixture = await setupMakeup(page, { habits: [] })
  await page.goto('/study')
  await expect(heading(page, '学习')).toBeVisible({ timeout: 15000 })
  const add = page.getByRole('button', { name: '添加第一个习惯' })
  await expect(add).toBeVisible()
  await add.click()
  const sheet = dialog(page, '新习惯')
  await waitSheetIn(sheet)
  await expect(page).toHaveURL(/\/study$/)
  // 返回键先关弹窗，留在学习页。
  await page.goBack()
  await expect(sheet).toHaveCount(0)
  await expect(page).toHaveURL(/\/study$/)
  // 真的填一个名字保存：弹窗关了，留在学习页，新习惯出现在今天列表里。
  await add.click()
  const second = dialog(page, '新习惯')
  await waitSheetIn(second)
  await second.getByLabel('名字', { exact: true }).fill('背单词')
  const createResponse = page.waitForResponse(
    (response) =>
      response.request().method() === 'POST' &&
      new URL(response.url()).pathname === '/api/habits',
  )
  await second.getByRole('button', { name: '保存', exact: true }).click()
  await createResponse
  await expect(second).toHaveCount(0)
  await expect(page).toHaveURL(/\/study$/)
  await expect(
    checkboxIn(studyTodayCard(page), '背单词'),
  ).toBeVisible()
  expect(fixture.calls.create[0]?.name).toBe('背单词')
})

// ---------------------------------------------------------------- 第一节
test('1. 设置弹窗：只管开关、连着打几天和能补多久；不出现那件事和不送；关掉再开还在、没存上不关', async ({
  page,
}) => {
  const fixture = await setupMakeup(page, {
    makeup: { on: false, task: '跑步', minutes: 20, every: 7, reach: 7 },
    habits: [{ name: '背单词' }],
  })
  await page.goto('/study/habits')
  await expect(heading(page, '习惯')).toBeVisible({ timeout: 15000 })
  const row = makeupRow(page)
  await expect(row.locator('.hd-row__end')).toContainText('没开')
  await expect(row.locator('.hd-row__end svg')).toHaveCount(1)
  const sheet = await openMakeupSheet(page)

  const useSwitch = sheet.getByRole('switch', { name: '补打要用卡' })
  await expect(useSwitch).not.toBeChecked()
  await expect(
    rowIn(sheet, '补打要用卡').locator('.hd-row__sub'),
  ).toHaveText('现在只能补昨天，随便补')
  await expect(sheet.getByLabel('什么事', { exact: true })).toHaveCount(0)

  await useSwitch.click()
  await expect(
    rowIn(sheet, '补打要用卡').locator('.hd-row__sub'),
  ).toHaveText('补一天用 1 张，更早的也能补')
  // 自己挣那一块和「不送」都不出现，只剩连着打几天和能补多久。
  await expect(sheet.getByText('做完一件事，领 1 张')).toHaveCount(0)
  await expect(sheet.getByLabel('什么事', { exact: true })).toHaveCount(0)
  await expect(sheet.getByRole('radiogroup', { name: '做多久' })).toHaveCount(0)
  await expect(sheet.getByText('不送', { exact: true })).toHaveCount(0)
  await expect(sheet.getByRole('alert')).toHaveCount(0)
  const everyGroup = sheet.getByRole('radiogroup', { name: '每连着打几天' })
  await expect(everyGroup).toBeVisible()
  await expect(everyGroup.getByRole('radio')).toHaveCount(4)
  await expect(everyGroup.getByRole('radio', { name: '7 天' })).toBeChecked()
  const reachGroup = sheet.getByRole('radiogroup', { name: '能补多久以前的' })
  await expect(reachGroup).toBeVisible()

  // 改连着打几天和能补多久并保存：整份 effects.makeup 一起存，旧的那件事和多久原样带上。
  await everyGroup.getByRole('radio', { name: '14 天' }).click()
  await reachGroup.getByRole('radio', { name: '最近 30 天' }).click()
  const save = sheet.getByRole('button', { name: '保存', exact: true })
  await save.click()
  await expect(sheet).toHaveCount(0)
  await expect(makeupRow(page).locator('.hd-row__end')).toContainText('0 张')
  expect(fixture.calls.prefsPatch).toHaveLength(1)
  expect(fixture.calls.prefsPatch[0]).toEqual({
    effects: {
      makeup: {
        on: true,
        task: '跑步',
        minutes: 20,
        every: 14,
        reach: 30,
      },
    },
  })

  // 关掉再开：设置都还在，仍然没有那件事和不送。
  const reopened = await openMakeupSheet(page)
  await expect(reopened.getByRole('switch', { name: '补打要用卡' })).toBeChecked()
  await expect(
    reopened.getByRole('radio', { name: '14 天' }),
  ).toBeChecked()
  await expect(
    reopened.getByRole('radio', { name: '最近 30 天' }),
  ).toBeChecked()
  await expect(reopened.getByLabel('什么事', { exact: true })).toHaveCount(0)
  await expect(reopened.getByText('不送', { exact: true })).toHaveCount(0)

  // 改了没存就关先问；接着写回来；不要了关掉，再开还是上次存的。
  await reopened.getByRole('radio', { name: '21 天' }).click()
  await reopened.getByRole('button', { name: '取消', exact: true }).click()
  const leave = dialog(page, '改的不要了？')
  await expect(leave).toBeVisible()
  await leave.getByRole('button', { name: '接着写', exact: true }).click()
  await expect(leave).toHaveCount(0)
  await expect(reopened).toBeVisible()
  await expect(
    reopened.getByRole('radio', { name: '21 天' }),
  ).toBeChecked()
  await reopened.getByRole('button', { name: '取消', exact: true }).click()
  await dialog(page, '改的不要了？')
    .getByRole('button', { name: '不要了', exact: true })
    .click()
  await expect(reopened).toHaveCount(0)
  const third = await openMakeupSheet(page)
  await expect(
    third.getByRole('radio', { name: '14 天' }),
  ).toBeChecked()

  // 没存上：弹窗不关，选的还在；再点保存成功。
  fixture.failPrefsPatchRemaining = 1
  await third.getByRole('radio', { name: '21 天' }).click()
  await third.getByRole('button', { name: '保存', exact: true }).click()
  await expect(third.getByRole('alert')).toContainText(
    '没存上，写的都还在，再点一次「保存」',
  )
  await expect(third).toBeVisible()
  await expect(
    third.getByRole('radio', { name: '21 天' }),
  ).toBeChecked()
  await third.getByRole('button', { name: '保存', exact: true }).click()
  await expect(third).toHaveCount(0)
  await expect(makeupRow(page).locator('.hd-row__end')).toContainText('0 张')
  expect(fixture.calls.prefsPatch).toHaveLength(3)

  // 关掉开关也存整个对象；存过的那件事和多久仍在。
  const fourth = await openMakeupSheet(page)
  await fourth.getByRole('switch', { name: '补打要用卡' }).click()
  await fourth.getByRole('button', { name: '保存', exact: true }).click()
  await expect(fourth).toHaveCount(0)
  await expect(makeupRow(page).locator('.hd-row__end')).toContainText('没开')
  expect(fixture.calls.prefsPatch.at(-1)).toEqual({
    effects: {
      makeup: {
        on: false,
        task: '跑步',
        minutes: 20,
        every: 21,
        reach: 30,
      },
    },
  })
})

// ---------------------------------------------------------------- 第二节
test('2. 学习页补打以前的：数字、票、两天和再往前 5 天、今天补的能取消、暂停不列', async ({
  page,
}) => {
  await setupMakeup(page, {
    makeup: { on: true, task: '跑步', every: 7, reach: 7 },
    cards: { left: 1, lastClaimDate: null },
    habits: [
      {
        name: '阅读',
        dates: ['2026-12-20', '2026-12-25', '2026-12-26', '2026-12-27'],
        recent: [
          recentFor('2026-12-20'),
          recentFor('2026-12-25', `${TODAY}T10:00:00+08:00`),
          recentFor('2026-12-26', `${TODAY}T10:00:00+08:00`),
          recentFor('2026-12-27', `${TODAY}T10:00:00+08:00`),
        ],
      },
      { name: '练字', status: 'paused', dates: ['2026-12-20'] },
    ],
  })
  await page.goto('/study')
  await expect(heading(page, '学习')).toBeVisible({ timeout: 15000 })
  const card = makeupCard(page)
  await expect(card).toBeVisible()
  const toggle = card.getByRole('button', { name: /补打以前的/ })
  await expect(toggle).toContainText('最近 7 天有 4 次没打')
  const ticket = toggle.locator('.hd-streak')
  await expect(ticket).toContainText('1 张')
  await expect(ticket).toHaveAttribute('data-lit', '')
  await toggle.click()
  await expect(card.getByRole('group')).toHaveCount(2)
  await expect(
    card.getByRole('group', { name: formatDateLabel(YDAY, TODAY) }),
  ).toContainText('昨天')
  await expect(
    card.getByRole('checkbox', { name: `昨天：阅读` }),
  ).toBeChecked()
  const expand = card.getByRole('button', { name: '再往前 5 天' })
  await expect(expand).toHaveAttribute('aria-expanded', 'false')
  await expand.click()
  await expect(card.getByRole('group')).toHaveCount(7)
  await expect(card.getByRole('button', { name: '收起' })).toHaveAttribute(
    'aria-expanded',
    'true',
  )
  // 暂停的练字不出现。
  await expect(card.getByText('练字')).toHaveCount(0)
  // 还没打的能点（有 1 张卡）。
  const day24 = card.getByRole('group', { name: formatDateLabel('2026-12-24', TODAY) })
  const day24Check = day24.getByRole('checkbox', { name: /阅读$/ })
  await expect(day24Check).not.toBeChecked()
  await expect(day24Check).toBeEnabled()

  // 今天补的能取消：取消后马上多 1 张，勾没了。
  const ydayCheck = card.getByRole('checkbox', { name: '昨天：阅读' })
  await expect(ydayCheck).toBeChecked()
  await waitCheckinPut(page, () => ydayCheck.click())
  await expect(ydayCheck).not.toBeChecked()
  await expect(ticket).toContainText('2 张')
  // 再补回：张数减回 1。
  await waitCheckinPut(page, () => ydayCheck.click())
  await expect(ydayCheck).toBeChecked()
  await expect(ticket).toContainText('1 张')
})

test('2b. 补打以前的：第一次打卡以前的、一次都没打过的、没卡不能点、今天补的还能取消', async ({
  page,
}) => {
  const fixture = await setupMakeup(page, {
    makeup: { on: true, task: '跑步', every: 7, reach: 7 },
    cards: { left: 0, lastClaimDate: null },
    habits: [
      { name: '甲', dates: ['2026-12-23'] },
      {
        name: '乙',
        dates: ['2026-12-25', '2026-12-27'],
        recent: [
          recentFor('2026-12-25'),
          recentFor('2026-12-27', `${TODAY}T10:00:00+08:00`),
        ],
      },
      { name: '暂停的', status: 'paused', dates: ['2026-12-20'] },
      { name: '丁', dates: [] },
    ],
  })
  await page.goto('/study')
  await expect(heading(page, '学习')).toBeVisible({ timeout: 15000 })
  const card = makeupCard(page)
  const toggle = card.getByRole('button', { name: /补打以前的/ })
  await toggle.click()
  // 昨天：甲、乙今天补的、丁都列；没有卡，没打的甲和丁不能点，乙能取消。
  await expect(
    card.getByRole('checkbox', { name: '昨天：甲' }),
  ).toBeDisabled()
  await expect(
    card.getByRole('checkbox', { name: '昨天：丁' }),
  ).toBeDisabled()
  const ydayB = card.getByRole('checkbox', { name: '昨天：乙' })
  await expect(ydayB).toBeChecked()
  await expect(ydayB).toBeEnabled()
  await card.getByRole('button', { name: '再往前 2 天' }).click()
  // 第一次打卡 12-23 以前的 12-22 不列。
  await expect(
    card.getByRole('group', { name: formatDateLabel('2026-12-22', TODAY) }),
  ).toHaveCount(0)
  // 乙第一次是 12-25，12-24 不列。
  const day24 = card.getByRole('group', { name: formatDateLabel('2026-12-24', TODAY) })
  await expect(day24.getByText('乙')).toHaveCount(0)
  // 甲 12-24 在第一次之后，列出来但没卡不能点。
  await expect(day24.getByRole('checkbox', { name: /甲$/ })).toBeDisabled()
  await expect(card.getByText('暂停的')).toHaveCount(0)
  // 点不能点的行不发请求。
  const callsBefore = fixture.calls.checkin.length
  await day24.getByText('甲').click()
  await expect.poll(() => fixture.calls.checkin.length).toBe(callsBefore)
  // 今天补的乙还能取消（即使现在 0 张）。
  await waitCheckinPut(page, () => ydayB.click())
  await expect(ydayB).not.toBeChecked()
  // 取消补打，卡还回来（变回 1 张），这一行变成没打、可以点。
  await expect(card.locator('.hd-streak')).toContainText('1 张')
  await expect(ydayB).toBeEnabled()
})

test('2c. 把开关一换：学习页马上换成对应的那一块；刚开时 0 张', async ({
  page,
}) => {
  await setupMakeup(page, { habits: [{ name: '背单词' }] })
  await page.goto('/study')
  await expect(heading(page, '学习')).toBeVisible({ timeout: 15000 })
  await expect(page.getByRole('button', { name: /补打昨天的/ })).toBeVisible()
  await expect(page.getByRole('button', { name: /补打以前的/ })).toHaveCount(0)

  await page.getByRole('button', { name: '管理习惯' }).click()
  await expect(heading(page, '习惯')).toBeVisible({ timeout: 15000 })
  const sheet = await openMakeupSheet(page)
  await sheet.getByRole('switch', { name: '补打要用卡' }).click()
  await sheet.getByRole('button', { name: '保存', exact: true }).click()
  await expect(sheet).toHaveCount(0)
  await expect(makeupRow(page).locator('.hd-row__end')).toContainText('0 张')
  await page.clock.fastForward(50)
  await page.getByRole('button', { name: '返回学习' }).click()
  await expect(heading(page, '学习')).toBeVisible()
  await expect(page.getByRole('button', { name: /补打昨天的/ })).toHaveCount(0)
  const toggle = page.getByRole('button', { name: /补打以前的/ })
  await expect(toggle).toContainText('0 张')

  // 再关掉：换回补打昨天的。
  await page.getByRole('button', { name: '管理习惯' }).click()
  await expect(heading(page, '习惯')).toBeVisible({ timeout: 15000 })
  const offSheet = await openMakeupSheet(page)
  await offSheet.getByRole('switch', { name: '补打要用卡' }).click()
  await offSheet.getByRole('button', { name: '保存', exact: true }).click()
  await expect(offSheet).toHaveCount(0)
  await page.clock.fastForward(50)
  await page.getByRole('button', { name: '返回学习' }).click()
  await expect(page.getByRole('button', { name: /补打昨天的/ })).toBeVisible()
  await expect(page.getByRole('button', { name: /补打以前的/ })).toHaveCount(0)
})

// ---------------------------------------------------------------- 第三节
test('3. 以前存的「不送」当 7 天：设置、学习页提示、打卡送卡三处一致，真的送到卡', async ({
  page,
}) => {
  const fixture = await setupMakeup(page, {
    makeup: { on: true, task: '旧事', minutes: 45, every: 0, reach: 7 },
    cards: { left: 0, lastClaimDate: null },
    habits: [
      {
        name: '阅读',
        dates: [
          '2026-12-22',
          '2026-12-23',
          '2026-12-24',
          '2026-12-25',
          '2026-12-26',
          '2026-12-27',
        ],
      },
    ],
  })
  await page.goto('/study')
  await expect(heading(page, '学习')).toBeVisible({ timeout: 15000 })
  const card = makeupCard(page)
  await expect(card.locator('.hd-streak')).toContainText('0 张')
  await card.getByRole('button', { name: /补打以前的/ }).click()
  await expect(card).toContainText('每连着打卡 7 天')
  await expect(card).toContainText('「阅读」再打 1 天就送')
  await expect(card).not.toContainText('旧事')
  await expect(card.getByText('做完了', { exact: true })).toHaveCount(0)
  await expect(card.getByText('一天领一次', { exact: true })).toHaveCount(0)

  // 今天打满 7 天真的送卡。
  await waitCheckinPut(page, () =>
    checkboxIn(studyTodayCard(page), '阅读').click(),
  )
  await expect(toast(page)).toContainText('打满 7 天，送你 1 张补打卡')
  await expect(card.locator('.hd-streak')).toContainText('1 张')
  expect(fixture.cardsSummary().left).toBe(1)

  // 设置弹窗里也是 7 天，没有不送和那件事那一块。
  await page.goto('/study/habits')
  await expect(heading(page, '习惯')).toBeVisible({ timeout: 15000 })
  const sheet = await openMakeupSheet(page)
  await expect(
    sheet
      .getByRole('radiogroup', { name: '每连着打几天' })
      .getByRole('radio', { name: '7 天', exact: true }),
  ).toBeChecked()
  await expect(sheet.getByText('不送', { exact: true })).toHaveCount(0)
  await expect(sheet.getByLabel('什么事', { exact: true })).toHaveCount(0)
  await expect(sheet.getByText('做完一件事，领 1 张')).toHaveCount(0)
})

test('3b. 关着时学习页没有自己挣那一块；领卡接口回 400 那句、不多卡', async ({
  page,
}) => {
  const fixture = await setupMakeup(page, {
    makeup: { on: true, task: '跑步', minutes: 30, every: 7, reach: 7 },
    cards: { left: 0, lastClaimDate: null },
    habits: [{ name: '阅读', dates: ['2026-12-20'] }],
  })
  await page.goto('/study')
  await expect(heading(page, '学习')).toBeVisible({ timeout: 15000 })
  const card = makeupCard(page)
  await card.getByRole('button', { name: /补打以前的/ }).click()
  await expect(card).toContainText('每连着打卡 7 天')
  await expect(card).not.toContainText('跑步')
  await expect(card.getByText('做完了', { exact: true })).toHaveCount(0)
  await expect(card.getByText('一天领一次', { exact: true })).toHaveCount(0)

  // 旧版手机点「做完了」：接口回 400 那句话，没有多出卡。
  const result = await page.evaluate(async (today) => {
    const response = await fetch('/api/habits/cards/claim', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ today }),
    })
    const body = (await response.json()) as {
      error?: { message?: string }
    }
    return { status: response.status, message: body.error?.message ?? '' }
  }, TODAY)
  expect(result).toEqual({
    status: 400,
    message: '现在先靠坚持打卡送卡',
  })
  await expect(card.locator('.hd-streak')).toContainText('0 张')
  expect(fixture.cardsSummary().left).toBe(0)
})

// ---------------------------------------------------------------- 第四节
test('4. 只剩 1 张飞快点两个日子：第二个点的时候已经是 0 张，不能点', async ({
  page,
}) => {
  const fixture = await setupMakeup(page, {
    makeup: { on: true, task: '跑步', every: 7, reach: 7 },
    cards: { left: 1, lastClaimDate: null },
    habits: [
      { name: '甲', dates: ['2026-12-20'] },
      { name: '乙', dates: ['2026-12-20'] },
    ],
  })
  await page.goto('/study')
  await expect(heading(page, '学习')).toBeVisible({ timeout: 15000 })
  const card = makeupCard(page)
  await card.getByRole('button', { name: /补打以前的/ }).click()
  const gate = deferred()
  fixture.checkinGate = gate.promise
  const a = card.getByRole('checkbox', { name: '昨天：甲' })
  const b = card.getByRole('checkbox', { name: '昨天：乙' })
  await a.click()
  await expect(a).toBeChecked()
  await expect(card.locator('.hd-streak')).toContainText('0 张')
  await expect(b).toBeDisabled()
  await b.click({ force: true })
  await expect.poll(() => fixture.calls.checkin.length).toBe(1)
  await expect(b).not.toBeChecked()
  gate.release()
  fixture.checkinGate = null
  await expect.poll(() => fixture.calls.checkin.length).toBe(1)
  await expect(card.locator('.hd-streak')).toContainText('0 张')
  expect(fixture.cardsSummary().left).toBe(0)
})

test('4a. 两台手机同时用：后台说没有了，弹回并写「没有补打卡了」', async ({
  page,
}) => {
  const fixture = await setupMakeup(page, {
    makeup: { on: true, task: '跑步', every: 7, reach: 7 },
    cards: { left: 1, lastClaimDate: null },
    habits: [{ name: '甲', dates: ['2026-12-20'] }],
  })
  await page.goto('/study')
  await expect(heading(page, '学习')).toBeVisible({ timeout: 15000 })
  const card = makeupCard(page)
  await card.getByRole('button', { name: /补打以前的/ }).click()
  const ticket = card.locator('.hd-streak')
  expect(await ticket.textContent()).toContain('1 张')
  fixture.consumeCardElsewhere()
  const gate = deferred()
  fixture.checkinGate = gate.promise
  const check = card.getByRole('checkbox', { name: '昨天：甲' })
  await check.click()
  await expect(check).toBeChecked()
  await expect(ticket).toContainText('0 张')
  gate.release()
  fixture.checkinGate = null
  await expect(toast(page)).toContainText('没有补打卡了')
  await expect(check).not.toBeChecked()
  await expect.poll(async () => (await ticket.textContent())?.includes('0 张')).toBe(
    true,
  )
  await expect(check).toBeDisabled()
})

test('4b. 补了又马上取消、再补：按最后一次点的来，张数对，不多扣', async ({
  page,
}) => {
  const fixture = await setupMakeup(page, {
    makeup: { on: true, task: '跑步', every: 7, reach: 7 },
    cards: { left: 1, lastClaimDate: null },
    habits: [
      { name: '甲', dates: ['2026-12-20'] },
      { name: '乙', dates: ['2026-12-20'] },
    ],
  })
  await page.goto('/study')
  await expect(heading(page, '学习')).toBeVisible({ timeout: 15000 })
  const card = makeupCard(page)
  await card.getByRole('button', { name: /补打以前的/ }).click()
  const check = card.getByRole('checkbox', { name: '昨天：甲' })
  const gate = deferred()
  fixture.checkinGate = gate.promise
  await check.click()
  await expect(check).toBeChecked()
  await expect(card.locator('.hd-streak')).toContainText('0 张')
  await check.click()
  await expect(check).not.toBeChecked()
  await expect(card.locator('.hd-streak')).toContainText('1 张')
  await check.click()
  await expect(check).toBeChecked()
  await expect(card.locator('.hd-streak')).toContainText('0 张')
  gate.release()
  fixture.checkinGate = null
  await expect.poll(() => fixture.cardsSummary().left).toBe(0)
  await expect(check).toBeChecked()
  await expect(card.locator('.hd-streak')).toContainText('0 张')
  // 两次请求（中间取消被最后一次盖住），服务器只扣了 1 张。
  expect(fixture.calls.checkin.every((call) => call.done)).toBe(true)
  expect(fixture.cardsSummary().left).toBe(0)
})

test('4c. 后台回不行时用后台的话', async ({ page }) => {
  const fixture = await setupMakeup(page, {
    makeup: { on: true, task: '跑步', every: 7, reach: 7 },
    cards: { left: 1, lastClaimDate: null },
    habits: [{ name: '甲', dates: ['2026-12-20'] }],
  })
  fixture.rejectCheckinOnce = '第一次打卡以前的不能补'
  await page.goto('/study')
  await expect(heading(page, '学习')).toBeVisible({ timeout: 15000 })
  const card = makeupCard(page)
  await card.getByRole('button', { name: /补打以前的/ }).click()
  const check = card.getByRole('checkbox', { name: '昨天：甲' })
  await check.click()
  await expect(toast(page)).toContainText('第一次打卡以前的不能补')
  await expect(check).not.toBeChecked()
  await expect(card.locator('.hd-streak')).toContainText('1 张')
})

test('5. 取数先显示后保存：补一天马上少 1、取消马上加 1；没存上勾和张数一起弹回', async ({
  page,
}) => {
  const fixture = await setupMakeup(page, {
    makeup: { on: true, task: '跑步', every: 7, reach: 7 },
    cards: { left: 1, lastClaimDate: null },
    habits: [{ name: '阅读', dates: ['2026-12-20'] }],
  })
  await page.goto('/study')
  await expect(heading(page, '学习')).toBeVisible({ timeout: 15000 })
  const card = makeupCard(page)
  await card.getByRole('button', { name: /补打以前的/ }).click()
  const check = card.getByRole('checkbox', { name: '昨天：阅读' })
  const ticket = card.locator('.hd-streak')

  // 先显示：补一天马上少 1。
  const failGate = deferred()
  fixture.checkinGate = failGate.promise
  fixture.failCheckinRemaining = 1
  await check.click()
  await expect(check).toBeChecked()
  await expect(ticket).toContainText('0 张')
  failGate.release()
  fixture.checkinGate = null
  await expect(toast(page)).toContainText('没存上，已经改回来了')
  await expect(check).not.toBeChecked()
  await expect(ticket).toContainText('1 张')

  // 成功补上：还是先显示，安静以后和后台一样。
  const okGate = deferred()
  fixture.checkinGate = okGate.promise
  const response = page.waitForResponse(
    (res) =>
      res.request().method() === 'PUT' &&
      res.url().includes('/checkins/'),
  )
  await check.click()
  await expect(check).toBeChecked()
  await expect(ticket).toContainText('0 张')
  okGate.release()
  fixture.checkinGate = null
  await response
  await expect(check).toBeChecked()
  await expect(ticket).toContainText('0 张')
  expect(fixture.cardsSummary().left).toBe(0)

  // 取消补打：马上加 1；没存上弹回。
  const cancelGate = deferred()
  fixture.checkinGate = cancelGate.promise
  const cancelResponse = page.waitForResponse(
    (res) =>
      res.request().method() === 'PUT' &&
      res.url().includes('/checkins/'),
  )
  await check.click()
  await expect(check).not.toBeChecked()
  await expect(ticket).toContainText('1 张')
  cancelGate.release()
  fixture.checkinGate = null
  await cancelResponse
  await expect(check).not.toBeChecked()
  await expect(ticket).toContainText('1 张')
  expect(fixture.cardsSummary().left).toBe(1)
})

test('6. 打满送卡：学习页和今天页都出提示；马上取消卡收回、提示不再说送了；补打凑满不送', async ({
  page,
}) => {
  await setupMakeup(page, {
    makeup: { on: true, task: '', every: 7, reach: 7 },
    cards: { left: 0, lastClaimDate: null },
    habits: [
      {
        name: '阅读',
        dates: [
          '2026-12-22',
          '2026-12-23',
          '2026-12-24',
          '2026-12-25',
          '2026-12-26',
          '2026-12-27',
        ],
      },
    ],
  })
  await page.goto('/study')
  await expect(heading(page, '学习')).toBeVisible({ timeout: 15000 })
  const todayCard = studyTodayCard(page)
  await waitCheckinPut(page, () =>
    checkboxIn(todayCard, '阅读').click(),
  )
  await expect(toast(page)).toContainText('打满 7 天，送你 1 张补打卡')
  await expect(toast(page)).toContainText('知道了')
  const makeup = makeupCard(page)
  await expect(makeup.locator('.hd-streak')).toContainText('1 张')

  // 提示刚出来就取消：卡收回，提示不再说送了。
  await waitCheckinPut(page, () =>
    checkboxIn(todayCard, '阅读').click(),
  )
  await expect(toast(page)).toHaveCount(0)
  await expect(makeup.locator('.hd-streak')).toContainText('0 张')

  // 今天页也会送：去今天页再打上。
  await page.getByRole('navigation', { name: '主导航' })
    .getByRole('link', { name: '今天', exact: true })
    .click()
  await expect(heading(page, '今天')).toBeVisible({ timeout: 15000 })
  const todayPageCard = todayHabitsCard(page)
  await waitCheckinPut(page, () =>
    checkboxIn(todayPageCard, '阅读').click(),
  )
  await expect(toast(page)).toContainText('打满 7 天，送你 1 张补打卡')
})

test('6b. 补打凑满的不送（看后台的 awarded）', async ({ page }) => {
  await setupMakeup(page, {
    makeup: { on: true, task: '跑步', every: 7, reach: 7 },
    cards: { left: 1, lastClaimDate: null },
    habits: [
      {
        name: '阅读',
        dates: [
          '2026-12-21',
          '2026-12-22',
          '2026-12-23',
          '2026-12-24',
          '2026-12-25',
          '2026-12-26',
          TODAY,
        ],
      },
    ],
  })
  await page.goto('/study')
  await expect(heading(page, '学习')).toBeVisible({ timeout: 15000 })
  const card2 = makeupCard(page)
  await card2.getByRole('button', { name: /补打以前的/ }).click()
  await waitCheckinPut(page, () =>
    card2.getByRole('checkbox', { name: '昨天：阅读' }).click(),
  )
  await expect(card2.locator('.hd-streak')).toContainText('0 张')
  await expect(toast(page)).toHaveCount(0)
})

test('7. 30 天展开：10 个习惯乘 30 天不卡、不出格；过零点整体挪一天', async ({
  page,
}) => {
  const habits: HabitSeed[] = Array.from({ length: 10 }, (_, index) => ({
    name: `习惯一二三四五六七八${index}`,
    dates: ['2026-11-10'],
  }))
  await setupMakeup(page, {
    time: new Date('2026-12-28T23:59:59+08:00'),
    makeup: { on: true, task: '跑步', every: 7, reach: 30 },
    cards: { left: 1, lastClaimDate: null },
    habits,
  })
  await page.setViewportSize({ width: 320, height: 780 })
  await page.goto('/study')
  await expect(heading(page, '学习')).toBeVisible({ timeout: 15000 })
  await page.evaluate(() => {
    document.documentElement.style.fontSize = '125%'
  })
  const card = makeupCard(page)
  await card.getByRole('button', { name: /补打以前的/ }).click()
  const expand = card.getByRole('button', { name: '再往前 28 天' })
  await expect(expand).toBeVisible()
  const started = Date.now()
  await expand.click()
  await expect(card.getByRole('group')).toHaveCount(30)
  await expect(card.getByRole('button', { name: '收起' })).toBeVisible()
  expect(Date.now() - started).toBeLessThan(4000)
  const rows = await card.locator('.hd-row').count()
  expect(rows).toBeGreaterThanOrEqual(301)
  await expectNoHorizontalOverflow(page)
  const firstBefore = await card
    .getByRole('group')
    .first()
    .getAttribute('aria-label')
  expect(firstBefore).toBe(formatDateLabel('2026-12-27', '2026-12-28'))

  // 过零点：整组日子往后挪一天。
  await page.clock.fastForward(2000)
  await expect(card.getByRole('group')).toHaveCount(30)
  const firstAfter = await card
    .getByRole('group')
    .first()
    .getAttribute('aria-label')
  expect(firstAfter).toBe(formatDateLabel('2026-12-28', '2026-12-29'))
  const lastAfter = await card
    .getByRole('group')
    .last()
    .getAttribute('aria-label')
  expect(lastAfter).toBe(formatDateLabel('2026-11-29', '2026-12-29'))
  await expectNoHorizontalOverflow(page)
  await expect(card.locator('.hd-row__title').first()).toBeVisible()
})

// ---------------------------------------------------------------- 弹窗交互、窄屏和读屏
test('8. 弹窗系统返回键先后、改完没存先问、窄屏键盘弹出能点到保存；那件事和多久不改', async ({
  page,
}) => {
  const fixture = await setupMakeup(page, {
    makeup: { on: false, task: '跑步', minutes: 20, every: 7, reach: 7 },
    habits: [{ name: '背单词' }],
  })
  await page.goto('/study/habits')
  await expect(heading(page, '习惯')).toBeVisible({ timeout: 15000 })
  const sheet1 = await openMakeupSheet(page)
  await sheet1.getByRole('switch', { name: '补打要用卡' }).click()
  await page.goBack()
  const leave = dialog(page, '改的不要了？')
  await expect(leave).toBeVisible()
  await expect(sheet1).toBeVisible()
  await expect(page).toHaveURL(/\/study\/habits$/)
  await page.goBack()
  await expect(leave).toHaveCount(0)
  await expect(sheet1).toBeVisible()
  await page.goBack()
  await expect(leave).toBeVisible()
  await leave.getByRole('button', { name: '接着写', exact: true }).click()
  await expect(leave).toHaveCount(0)
  await expect(sheet1).toBeVisible()
  await sheet1.getByRole('button', { name: '取消', exact: true }).click()
  await dialog(page, '改的不要了？')
    .getByRole('button', { name: '不要了', exact: true })
    .click()
  await expect(sheet1).toHaveCount(0)

  // 没改就关：直接关弹窗，不先问。
  const clean = await openMakeupSheet(page)
  await page.goBack()
  await expect(clean).toHaveCount(0)
  await expect(page).toHaveURL(/\/study\/habits$/)

  // 窄屏键盘弹出时能点到保存；存的是整份设置，旧的那件事和多久带上。
  const sheet = await openMakeupSheet(page)
  await sheet.getByRole('switch', { name: '补打要用卡' }).click()
  await sheet.getByRole('radio', { name: '14 天' }).click()
  await sheet.getByRole('radio', { name: '最近 30 天' }).click()
  await page.setViewportSize({ width: 320, height: 340 })
  await page.evaluate(() => {
    document.documentElement.style.fontSize = '125%'
  })
  const save = sheet.getByRole('button', { name: '保存', exact: true })
  await save.scrollIntoViewIfNeeded()
  const box = await save.boundingBox()
  expect(box).not.toBeNull()
  expect(box!.y).toBeGreaterThanOrEqual(-1)
  expect(box!.y + box!.height).toBeLessThanOrEqual(341)
  expect(box!.x).toBeGreaterThanOrEqual(-1)
  expect(box!.x + box!.width).toBeLessThanOrEqual(321)
  await save.click()
  await expect(sheet).toHaveCount(0)
  expect(fixture.calls.prefsPatch).toHaveLength(1)
  expect(fixture.calls.prefsPatch[0]).toEqual({
    effects: {
      makeup: {
        on: true,
        task: '跑步',
        minutes: 20,
        every: 14,
        reach: 30,
      },
    },
  })
})

test('9. 320 宽、125% 字号、夜间、减少动态效果；无障碍检查', async ({
  page,
}) => {
  await setupMakeup(page, {
    theme: { v: 1, marker: 'pink', base: 'dark' },
    makeup: { on: true, task: '跑步', minutes: 30, every: 7, reach: 7 },
    cards: { left: 1, lastClaimDate: null },
    habits: [{ name: '阅读', dates: ['2026-12-20'] }],
  })
  const errors: string[] = []
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text())
  })
  page.on('pageerror', (error) => errors.push(error.message))
  await page.setViewportSize({ width: 320, height: 760 })
  await page.emulateMedia({ reducedMotion: 'reduce' })

  await page.goto('/study')
  await expect(heading(page, '学习')).toBeVisible({ timeout: 15000 })
  await page.evaluate(() => {
    document.documentElement.style.fontSize = '125%'
  })
  await expect(page.locator('html')).toHaveAttribute('data-paper', 'dark')
  const card = makeupCard(page)
  await card.getByRole('button', { name: /补打以前的/ }).click()
  await expect(card.getByRole('group')).toHaveCount(2)
  await expectNoHorizontalOverflow(page)
  const audit = await page.evaluate(() => {
    const controls = [
      ...document.querySelectorAll(
        'button, a, input, select, textarea, [role="radio"], [role="switch"], [role="checkbox"]',
      ),
    ]
    const unnamed = controls
      .filter((element) => {
        const aria = element.getAttribute('aria-label')?.trim() ?? ''
        const labelBy = element.getAttribute('aria-labelledby')?.trim() ?? ''
        const text = (element.textContent ?? '').trim()
        return aria === '' && labelBy === '' && text === ''
      })
      .map((element) => element.outerHTML.slice(0, 80))
    const groups = [...document.querySelectorAll('[role="radiogroup"]')]
    const unnamedGroups = groups.filter(
      (group) => (group.getAttribute('aria-label')?.trim() ?? '') === '',
    ).length
    return { h1: document.querySelectorAll('h1').length, unnamed, unnamedGroups }
  })
  expect(audit.h1).toBe(1)
  expect(audit.unnamed).toEqual([])
  expect(audit.unnamedGroups).toBe(0)
  const checkBox = await card.getByRole('checkbox').first().boundingBox()
  expect(checkBox).not.toBeNull()
  expect(checkBox!.width).toBeGreaterThanOrEqual(44)
  expect(checkBox!.height).toBeGreaterThanOrEqual(44)

  // 设置弹窗在窄屏、夜间、减少动态效果下也不出格，读屏有名字。
  await page.goto('/study/habits')
  await expect(heading(page, '习惯')).toBeVisible({ timeout: 15000 })
  await page.evaluate(() => {
    document.documentElement.style.fontSize = '125%'
  })
  const sheet = await openMakeupSheet(page)
  await expect(sheet).toHaveAttribute('role', 'dialog')
  await expect(sheet.getByRole('switch', { name: '补打要用卡' })).toBeChecked()
  await expect(sheet.getByRole('radiogroup', { name: '每连着打几天' })).toBeVisible()
  await expect(sheet.getByRole('radiogroup', { name: '能补多久以前的' })).toBeVisible()
  const sheetAudit = await page.evaluate(() => {
    const controls = [
      ...document.querySelectorAll(
        '.hd-sheet button, .hd-sheet input, .hd-sheet [role="radio"], .hd-sheet [role="switch"]',
      ),
    ]
    const unnamed = controls
      .filter((element) => {
        const aria = element.getAttribute('aria-label')?.trim() ?? ''
        const labelBy = element.getAttribute('aria-labelledby')?.trim() ?? ''
        const text = (element.textContent ?? '').trim()
        return aria === '' && labelBy === '' && text === ''
      })
      .map((element) => element.outerHTML.slice(0, 80))
    const groups = [
      ...document.querySelectorAll('.hd-sheet [role="radiogroup"]'),
    ]
    const unnamedGroups = groups.filter(
      (group) => (group.getAttribute('aria-label')?.trim() ?? '') === '',
    ).length
    const animation = getComputedStyle(
      document.querySelector('.hd-sheet')!,
    ).animationName
    return { unnamed, unnamedGroups, animation }
  })
  expect(sheetAudit.unnamed).toEqual([])
  expect(sheetAudit.unnamedGroups).toBe(0)
  expect(sheetAudit.animation).toBe('none')
  await expectNoHorizontalOverflow(page)
  await expect(sheet.getByRole('button', { name: '保存', exact: true })).toBeVisible()
  expect(errors).toEqual([])
})

test('10. 换人登录、退出再登录不留上一个人的张数；日志没有习惯和那件事的名字', async ({
  page,
}) => {
  const logs: string[] = []
  page.on('console', (message) => logs.push(message.text()))
  const secretHabit = '私密习惯甲'
  const secretTask = '私密那件事'
  const fixture = await setupMakeup(page, {
    user: ALICE,
    makeup: { on: true, task: secretTask, every: 7, reach: 7 },
    cards: { left: 2, lastClaimDate: null },
    habits: [{ name: secretHabit, dates: ['2026-12-20'] }],
    otherHabits: [{ name: '另一个人的习惯', dates: ['2026-12-20'] }],
  })
  await page.goto('/study')
  await expect(heading(page, '学习')).toBeVisible({ timeout: 15000 })
  const card = makeupCard(page)
  await card.getByRole('button', { name: /补打以前的/ }).click()
  await expect(card.locator('.hd-streak')).toContainText('2 张')
  // 关着自己挣时，存过的那件事不再显示在学习页。
  await expect(card).not.toContainText(secretTask)

  await page.goto('/me')
  await expect(heading(page, '我的')).toBeVisible({ timeout: 15000 })
  await page.getByRole('link', { name: '账号和数据' }).click()
  await page.getByRole('link', { name: '账号与安全' }).click()
  await expect(heading(page, '账号与安全')).toBeVisible({ timeout: 15000 })
  await page.getByRole('button', { name: '退出登录' }).click()
  await expect(page).toHaveURL(/\/login$/)

  fixture.user = BOB
  fixture.setMakeupPrefs({ on: true, task: '', every: 7, reach: 7 })
  await page.getByLabel('用户名').fill('bob')
  await page.getByLabel('密码', { exact: true }).fill('password-123')
  await page.getByRole('button', { name: '登录', exact: true }).click()
  await expect(heading(page, '今天')).toBeVisible({ timeout: 15000 })
  await page.goto('/study')
  await expect(heading(page, '学习')).toBeVisible({ timeout: 15000 })
  const bobCard = makeupCard(page)
  await bobCard.getByRole('button', { name: /补打以前的/ }).click()
  await expect(bobCard.locator('.hd-streak')).toContainText('0 张')
  await expect(page.locator('body')).not.toContainText(secretHabit)
  await expect(page.locator('body')).not.toContainText(secretTask)
  await expect(page.locator('body')).not.toContainText('2 张')
  expect(logs.join('\n')).not.toContain(secretHabit)
  expect(logs.join('\n')).not.toContain(secretTask)
  expect(logs.join('\n')).not.toContain('另一个人的习惯')
})

test('11. 关着时 320/412 宽、125% 字号：没有那件事、不送和做完了，没有空框和横向滚动', async ({
  page,
}) => {
  await setupMakeup(page, {
    makeup: { on: true, task: '跑步', minutes: 45, every: 7, reach: 7 },
    cards: { left: 1, lastClaimDate: null },
    habits: [{ name: '阅读', dates: ['2026-12-20'] }],
  })
  for (const width of [320, 412]) {
    await page.setViewportSize({ width, height: 760 })
    await page.goto('/study')
    await expect(heading(page, '学习')).toBeVisible({ timeout: 15000 })
    await page.evaluate(() => {
      document.documentElement.style.fontSize = '125%'
    })
    const card = makeupCard(page)
    await card.getByRole('button', { name: /补打以前的/ }).click()
    await expect(card).toContainText('每连着打卡 7 天')
    for (const text of [
      '做完了',
      '一天领一次',
      '跑步 45 分钟',
      '自己写',
      '两样都没有',
      '不送',
    ]) {
      await expect(card.getByText(text)).toHaveCount(0)
    }
    await expectNoHorizontalOverflow(page)
    const emptyCardBlocks = await card.evaluate((element) =>
      [...element.children].filter((child) => {
        const rect = child.getBoundingClientRect()
        return (
          (child.textContent ?? '').trim() !== '' &&
          (rect.width === 0 || rect.height === 0)
        )
      }).length,
    )
    expect(emptyCardBlocks).toBe(0)

    await page.goto('/study/habits')
    await expect(heading(page, '习惯')).toBeVisible({ timeout: 15000 })
    await page.evaluate(() => {
      document.documentElement.style.fontSize = '125%'
    })
    const sheet = await openMakeupSheet(page)
    for (const text of [
      '做完一件事，领 1 张',
      '什么事',
      '做多久',
      '做完了',
      '不送',
      '两样都没有，就领不到补打卡了',
      '自己写',
    ]) {
      await expect(sheet.getByText(text, { exact: true })).toHaveCount(0)
      await expect(sheet.getByLabel(text, { exact: true })).toHaveCount(0)
    }
    const everyGroup = sheet.getByRole('radiogroup', {
      name: '每连着打几天',
    })
    await expect(everyGroup).toBeVisible()
    await expect(everyGroup.getByRole('radio')).toHaveCount(4)
    await expect(
      sheet.getByRole('radiogroup', { name: '能补多久以前的' }),
    ).toBeVisible()
    await expect(sheet.getByRole('alert')).toHaveCount(0)
    await expectNoHorizontalOverflow(page)
    const emptySheetBlocks = await sheet
      .locator('.hd-sheet__body > div > *')
      .evaluateAll((children) =>
        children.filter((child) => {
          const rect = child.getBoundingClientRect()
          return (
            (child.textContent ?? '').trim() !== '' &&
            (rect.width === 0 || rect.height === 0)
          )
        }).length,
      )
    expect(emptySheetBlocks).toBe(0)
    await sheet.getByRole('button', { name: '取消', exact: true }).click()
    await expect(sheet).toHaveCount(0)
  }
})
