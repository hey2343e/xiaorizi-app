import { describe, expect, it } from 'vitest'
import { addDays } from '../../../shared/logic/dateTime.ts'
import { canCheckIn, computeStreak } from '../../../shared/logic/streak.ts'
import { DEFAULT_MAKEUP } from '../../../shared/schemas/makeup.ts'
import type { MakeupCards, MakeupSettings } from '../../../shared/schemas/makeup.ts'
import type { HabitDto, HabitStatus } from '../../../shared/schemas/habit.ts'
import {
  canClaimTask,
  canToggleMakeupDay,
  clampMakeupTaskInput,
  firstCheckinDate,
  isMakeupDirty,
  makeupSection,
  nextMakeupAward,
} from './makeupLogic.ts'

function mulberry32(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let value = Math.imul(state ^ (state >>> 15), 1 | state)
    value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296
  }
}

function int(rng: () => number, min: number, max: number): number {
  return min + Math.floor(rng() * (max - min + 1))
}

function pick<T>(rng: () => number, items: readonly T[]): T {
  return items[Math.floor(rng() * items.length)]!
}

function habit(
  id: string,
  dates: string[],
  status: HabitStatus = 'active',
  recent?: HabitDto['recent'],
): HabitDto {
  const sorted = [...new Set(dates)].sort()
  return {
    id,
    name: `习惯${id}`,
    status,
    dates: sorted,
    recent:
      recent ?? sorted.map((date) => ({ date, createdAt: `${date}T10:00:00+08:00` })),
  }
}

describe('补打卡纯逻辑：列哪些天、哪些能点、还差几天送', () => {
  it('补打以前的天：昨天必列，更早看第一次打卡和范围，暂停不列，今天补的留着能取消', () => {
    const today = '2026-12-15'
    const makeup: MakeupSettings = {
      ...DEFAULT_MAKEUP,
      on: true,
      task: '跑步',
      reach: 30,
      every: 7,
    }
    const cards: MakeupCards = { left: 2, lastClaimDate: null }
    const h1 = habit('a', ['2026-12-10', '2026-12-12'], 'active', [
      { date: '2026-12-10', createdAt: '2026-12-10T09:00:00+08:00' },
      { date: '2026-12-12', createdAt: '2026-12-15T09:00:00+08:00' },
    ])
    const h2 = habit('b', [], 'active')
    const h3 = habit('c', ['2026-12-01', '2026-12-14'], 'paused')
    const section = makeupSection({
      habits: [h1, h2, h3],
      cards,
      makeup,
      today,
      timeZone: 'Asia/Shanghai',
    })
    const dates = section.days.map((day) => day.date)
    expect(dates).toContain('2026-12-14')
    expect(dates).toContain('2026-12-12') // 今天补的，留着能取消
    expect(dates).not.toContain('2026-12-10') // 12-12 当天打的，不列
    expect(dates).not.toContain('2026-12-09') // 第一次打卡 12-10 以前不列
    expect(dates).toContain('2026-12-11')
    expect(dates).not.toContain('2026-11-15') // 超过 30 天
    expect(dates).toContain('2026-12-13')
    const yesterdayGroup = section.days.find((day) => day.date === '2026-12-14')
    expect(yesterdayGroup?.label).toBe('昨天')
    expect(yesterdayGroup?.items.map((item) => item.habit.id).sort()).toEqual([
      'a',
      'b',
    ])
    const madeToday = section.days
      .find((day) => day.date === '2026-12-12')
      ?.items.find((item) => item.habit.id === 'a')
    expect(madeToday).toMatchObject({ done: true, madeToday: true, canToggle: true })
    // 停下 h3 不列，即使暂停前有记录。
    expect(
      section.days.some((day) => day.items.some((item) => item.habit.id === 'c')),
    ).toBe(false)
  })

  it('今天补的还能取消；没有卡时没打的不能点', () => {
    const today = '2026-12-15'
    const makeup: MakeupSettings = {
      ...DEFAULT_MAKEUP,
      on: true,
      reach: 7,
      every: 7,
    }
    const h = habit('a', ['2026-12-10', '2026-12-14'], 'active', [
      { date: '2026-12-10', createdAt: '2026-12-10T09:00:00+08:00' },
      { date: '2026-12-14', createdAt: '2026-12-15T09:00:00+08:00' },
    ])
    const noCards = makeupSection({
      habits: [h],
      cards: { left: 0, lastClaimDate: null },
      makeup,
      today,
      timeZone: 'Asia/Shanghai',
    })
    const yday = noCards.days.find((day) => day.date === '2026-12-14')!
    expect(yday.items[0]).toMatchObject({ done: true, canToggle: true })
    const missing = noCards.days.find((day) => day.date === '2026-12-13')!
    expect(missing.items[0]).toMatchObject({ done: false, canToggle: false })
    const withCard = makeupSection({
      habits: [h],
      cards: { left: 1, lastClaimDate: null },
      makeup,
      today,
      timeZone: 'Asia/Shanghai',
    })
    expect(
      withCard.days
        .find((day) => day.date === '2026-12-13')!
        .items[0],
    ).toMatchObject({ done: false, canToggle: true })
  })

  it('还差几天送：按当前连续天数和 every 算，0 天不参与', () => {
    const today = '2026-12-15'
    const h1 = habit('a', ['2026-12-13', '2026-12-14', '2026-12-15'])
    const h2 = habit('b', ['2026-12-14', '2026-12-15'])
    const h3 = habit('c', [])
    expect(nextMakeupAward([h1, h2, h3], 7, today)).toEqual({
      habit: h1,
      daysLeft: 4,
    })
    const seven = habit('d', [
      '2026-12-09',
      '2026-12-10',
      '2026-12-11',
      '2026-12-12',
      '2026-12-13',
      '2026-12-14',
      '2026-12-15',
    ])
    expect(nextMakeupAward([seven], 7, today)).toEqual({
      habit: seven,
      daysLeft: 7,
    })
    expect(nextMakeupAward([seven], 0, today)).toBeNull()
  })

  it('任务输入一个表情算一个字，最多 10 个；两样都空才不能存', () => {
    expect(clampMakeupTaskInput('😀'.repeat(10)).value).toBe('😀'.repeat(10))
    expect(clampMakeupTaskInput('😀'.repeat(10)).overLimit).toBe(false)
    const over = clampMakeupTaskInput('😀'.repeat(11))
    expect(over.value).toBe('😀'.repeat(10))
    expect(over.overLimit).toBe(true)
    expect(
      isMakeupDirty(DEFAULT_MAKEUP, { ...DEFAULT_MAKEUP, task: '  跑步  ' }),
    ).toBe(true)
    expect(
      isMakeupDirty(DEFAULT_MAKEUP, { ...DEFAULT_MAKEUP, on: false, task: '' }),
    ).toBe(false)
    const makeup: MakeupSettings = {
      ...DEFAULT_MAKEUP,
      on: true,
      task: '跑步',
    }
    expect(
      canClaimTask(makeup, { left: 0, lastClaimDate: null }, '2026-12-15'),
    ).toBe(false)
    expect(
      canClaimTask(
        makeup,
        { left: 0, lastClaimDate: null },
        '2026-12-15',
        true,
      ),
    ).toBe(true)
    expect(
      canClaimTask(
        makeup,
        { left: 1, lastClaimDate: '2026-12-15' },
        '2026-12-15',
        true,
      ),
    ).toBe(false)
    expect(
      canClaimTask(
        makeup,
        { left: 0, lastClaimDate: '2026-12-14' },
        '2026-12-15',
        true,
      ),
    ).toBe(true)
  })
})

describe('和后台 canCheckIn 用同一批随机数据比（400 组）', () => {
  it('哪些天能补、要不要卡、列出来的天，两边一致', () => {
    const rng = mulberry32(20261228)
    for (let group = 0; group < 400; group += 1) {
      const today = addDays('2026-12-15', int(rng, -60, 60))
      const reach = pick(rng, [7, 30] as const)
      const every = pick(rng, [0, 7, 14, 21, 30] as const)
      const makeup: MakeupSettings = {
        on: pick(rng, [true, true, true, false]),
        task: pick(rng, ['', '跑步', '阅读']),
        minutes: pick(rng, [10, 20, 30, 45, 60] as const),
        every,
        reach,
      }
      const cards: MakeupCards = {
        left: int(rng, 0, 3),
        lastClaimDate: pick(rng, [null, today, addDays(today, -1)]),
      }
      const habits: HabitDto[] = []
      const habitCount = int(rng, 1, 4)
      for (let index = 0; index < habitCount; index += 1) {
        const dates: string[] = []
        if (rng() < 0.85) {
          const first = addDays(today, -int(rng, 1, 60))
          dates.push(first)
          for (let day = int(rng, 0, 12); day > 0; day -= 1) {
            if (rng() < 0.35) dates.push(addDays(today, -int(rng, 0, 60)))
          }
        }
        const status: HabitStatus = rng() < 0.15 ? 'paused' : 'active'
        const recent = dates.map((date) => ({
          date,
          createdAt:
            rng() < 0.25
              ? `${today}T09:00:00+08:00`
              : `${date}T09:00:00+08:00`,
        }))
        habits.push(habit(`h${index}`, dates, status, recent))
      }
      const section = makeupSection({
        habits,
        cards,
        makeup,
        today,
        timeZone: 'Asia/Shanghai',
        online: true,
      })
      const context = `组 ${group} today=${today} on=${makeup.on} reach=${reach} every=${every} left=${cards.left}`

      // 1) 补打卡面板里每个列出/可点的条目和后台规矩逐天比。
      if (makeup.on) {
        for (const habitItem of habits) {
          if (habitItem.status !== 'active') continue
          for (let offset = 1; offset <= reach; offset += 1) {
            const date = addDays(today, -offset)
            const done = habitItem.dates.includes(date)
            const madeToday =
              done &&
              habitItem.recent.some(
                (entry) =>
                  entry.date === date &&
                  entry.createdAt.startsWith(`${today}T`),
              )
            const listItem = section.days
              .find((day) => day.date === date)
              ?.items.find((item) => item.habit.id === habitItem.id)
            const expectedListed = done ? madeToday : canCheckIn(
              date,
              today,
              {
                makeupReach: reach,
                firstCheckinDate: firstCheckinDate(habitItem),
              },
            ).ok
            expect(Boolean(listItem), `${context} ${date} 列没列`).toBe(
              expectedListed,
            )
            if (!listItem) continue
            const rule = canCheckIn(date, today, {
              makeupReach: reach,
              firstCheckinDate: firstCheckinDate(habitItem),
            })
            const expectedCanToggle = done
              ? true
              : rule.ok && cards.left > 0
            expect(
              listItem.canToggle,
              `${context} ${habitItem.id} ${date} 能不能点`,
            ).toBe(expectedCanToggle)
            expect(
              canToggleMakeupDay({
                habit: habitItem,
                date,
                today,
                makeup,
                cards,
                online: true,
                done,
              }),
              `${context} ${habitItem.id} ${date} 能点函数`,
            ).toBe(expectedCanToggle)
          }
        }
      } else {
        // 没开时只能补昨天，随便补，不用卡。
        for (const habitItem of habits) {
          expect(
            canToggleMakeupDay({
              habit: habitItem,
              date: addDays(today, -1),
              today,
              makeup,
              cards: { left: 0, lastClaimDate: null },
              online: true,
              done: false,
            }),
            `${context} 没开补昨天`,
          ).toBe(habitItem.status === 'active')
          expect(
            canToggleMakeupDay({
              habit: habitItem,
              date: addDays(today, -2),
              today,
              makeup,
              cards: { left: 9, lastClaimDate: null },
              online: true,
              done: false,
            }),
            `${context} 没开更早不能补`,
          ).toBe(false)
        }
      }

      // 2) 还差几天送和 computeStreak 对得上。
      const near = nextMakeupAward(habits, makeup.every, today)
      if (makeup.every === 0) {
        expect(near, `${context} every=0`).toBeNull()
      } else {
        const candidates = habits
          .filter((item) => item.status === 'active')
          .map((item) => ({
            item,
            current: computeStreak({
              dates: item.dates,
              restDays: [],
              today,
            }).current,
          }))
          .filter((entry) => entry.current > 0)
          .map((entry) => ({
            item: entry.item,
            daysLeft: makeup.every - (entry.current % makeup.every),
          }))
          .sort((a, b) => a.daysLeft - b.daysLeft)
        const expected = candidates[0] ?? null
        if (expected === null) {
          expect(near, `${context} 没有快满的`).toBeNull()
        } else {
          expect(near?.daysLeft, `${context} 还差几天`).toBe(expected.daysLeft)
          expect(
            computeStreak({
              dates: near!.habit.dates,
              restDays: [],
              today,
            }).current,
            `${context} 选中的习惯有连续`,
          ).toBeGreaterThan(0)
        }
      }

      // 3) 领卡条件和后台 claimTaskCard 一样：开着且写了那件事，一天一次。
      const expectedClaim =
        makeup.on &&
        makeup.task.trim() !== '' &&
        cards.lastClaimDate !== today
      expect(
        canClaimTask(makeup, cards, today, true),
        `${context} 能不能领`,
      ).toBe(expectedClaim)
      expect(
        canClaimTask(makeup, cards, today),
        `${context} 关着时不能领`,
      ).toBe(false)
    }
  })
})
