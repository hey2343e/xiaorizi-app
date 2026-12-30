import { describe, expect, it } from 'vitest'
import type { HabitDto } from '../../../shared/schemas/habit.ts'
import { yesterdaySection } from './yesterday.ts'

function habit(
  id: string,
  overrides: Partial<HabitDto> = {},
): HabitDto {
  return {
    id,
    name: id,
    status: 'active',
    dates: [],
    recent: [],
    ...overrides,
  }
}

const TODAY = '2026-12-28'
const YDAY = '2026-12-27'
const TZ = 'Asia/Shanghai'

describe('补打昨天那一块该列谁', () => {
  it('昨天没打的列出来，左边的数字只数没打的', () => {
    const result = yesterdaySection(
      [
        habit('没打', { dates: [] }),
        habit('只打前天', { dates: ['2026-12-26'] }),
      ],
      TODAY,
      TZ,
    )
    expect(result.yday).toBe(YDAY)
    expect(result.items.map((item) => item.habit.id)).toEqual([
      '没打',
      '只打前天',
    ])
    expect(result.left).toBe(2)
  })

  it('昨天当天打的（创建时刻也在昨天）不列；今天才补的留着、勾着、不计入左边', () => {
    const result = yesterdaySection(
      [
        habit('昨天打的', {
          dates: [YDAY],
          recent: [
            { date: YDAY, createdAt: '2026-12-27T10:00:00+08:00' },
          ],
        }),
        habit('今天补的', {
          dates: [YDAY],
          recent: [
            { date: YDAY, createdAt: '2026-12-28T00:05:00+08:00' },
          ],
        }),
      ],
      TODAY,
      TZ,
    )
    expect(result.items.map((item) => item.habit.id)).toEqual(['今天补的'])
    expect(result.items[0]).toMatchObject({ done: true, madeToday: true })
    expect(result.left).toBe(0)
  })

  it('取消了的昨天打卡还是没打，会留在列表里等再打', () => {
    const result = yesterdaySection(
      [
        habit('取消了', {
          dates: [],
          recent: [
            { date: YDAY, createdAt: '2026-12-28T01:00:00+08:00' },
          ],
        }),
      ],
      TODAY,
      TZ,
    )
    expect(result.items.map((item) => item.habit.id)).toEqual(['取消了'])
    expect(result.items[0]).toMatchObject({ done: false, madeToday: false })
    expect(result.left).toBe(1)
  })

  it('暂停的不列，哪怕昨天没打', () => {
    const result = yesterdaySection(
      [habit('暂停', { status: 'paused', dates: [] })],
      TODAY,
      TZ,
    )
    expect(result.items).toEqual([])
    expect(result.left).toBe(0)
  })

  it('昨天才建、一次都没打过的习惯按后台规矩能补，列出来', () => {
    const result = yesterdaySection(
      [habit('新习惯', { dates: [], recent: [] })],
      TODAY,
      TZ,
    )
    expect(result.items.map((item) => item.habit.id)).toEqual(['新习惯'])
    expect(result.left).toBe(1)
  })

  it('过了零点按新的今天重新算：昨天的打卡成了前天，不再算「今天补的」；昨天没打的进列表', () => {
    const oldToday = '2026-12-28'
    const newToday = '2026-12-29'
    const habits = [
      // 12-28 当天打过，创建的也是 12-28：过零点后 12-28 成了昨天，不是今天补的
      habit('昨天打了', {
        dates: ['2026-12-28'],
        recent: [{ date: '2026-12-28', createdAt: '2026-12-28T10:00:00+08:00' }],
      }),
      // 12-28 没打：过零点后进「补打昨天」
      habit('昨天没打', { dates: [] }),
    ]
    const before = yesterdaySection(habits, oldToday, TZ)
    // 零点前，今天打的 12-28 不算昨天（12-27）的打卡，所以两条都要补昨天
    expect(before.items.map((item) => item.habit.id)).toEqual([
      '昨天打了',
      '昨天没打',
    ])
    const after = yesterdaySection(habits, newToday, TZ)
    expect(after.yday).toBe('2026-12-28')
    expect(after.items.map((item) => item.habit.id)).toEqual(['昨天没打'])
    expect(after.left).toBe(1)
  })

  it('换时区：同一个 UTC 创建时刻在有的时区算今天、有的时区算昨天', () => {
    const habits = [
      habit('打卡', {
        dates: [YDAY],
        // 上海 12-28 01:30，纽约 12-27 12:30
        recent: [{ date: YDAY, createdAt: '2026-12-27T17:30:00.000Z' }],
      }),
    ]
    expect(
      yesterdaySection(habits, TODAY, 'Asia/Shanghai').items.map(
        (item) => item.habit.id,
      ),
    ).toEqual(['打卡'])
    expect(
      yesterdaySection(habits, TODAY, 'America/New_York').items,
    ).toEqual([])
  })

  it('创建时刻坏掉时不当成今天补的', () => {
    const result = yesterdaySection(
      [
        habit('坏时刻', {
          dates: [YDAY],
          recent: [{ date: YDAY, createdAt: '不是时间' }],
        }),
      ],
      TODAY,
      TZ,
    )
    expect(result.items).toEqual([])
  })
})
