import { describe, expect, it } from 'vitest'
import { addDays, isValidDateString } from './dateTime'
import { canCheckIn, computeStreak } from './streak'

const TODAY = '2026-12-15'

describe('连续打卡（07 第 4 节 S1–S5）', () => {
  it('S1 12-13, 12-14, 12-15，无休息日 → 当前 3，最长 3', () => {
    expect(
      computeStreak({
        dates: ['2026-12-13', '2026-12-14', '2026-12-15'],
        restDays: [],
        today: TODAY,
      }),
    ).toEqual({ current: 3, longest: 3 })
  })

  it('S2 12-13, 12-14（今天未打）→ 当前 2（今天未过完，不算中断），最长 2', () => {
    expect(
      computeStreak({
        dates: ['2026-12-13', '2026-12-14'],
        restDays: [],
        today: TODAY,
      }),
    ).toEqual({ current: 2, longest: 2 })
  })

  it('S3 12-12, 12-13（昨天未打）→ 当前 0，最长 2', () => {
    expect(
      computeStreak({
        dates: ['2026-12-12', '2026-12-13'],
        restDays: [],
        today: TODAY,
      }),
    ).toEqual({ current: 0, longest: 2 })
  })

  it('S4 12-01~12-05、12-10~12-12 → 当前 0，最长 5', () => {
    expect(
      computeStreak({
        dates: [
          '2026-12-01',
          '2026-12-02',
          '2026-12-03',
          '2026-12-04',
          '2026-12-05',
          '2026-12-10',
          '2026-12-11',
          '2026-12-12',
        ],
        restDays: [],
        today: TODAY,
      }),
    ).toEqual({ current: 0, longest: 5 })
  })

  it('S5 12-13, 12-15，休息日 [12-14] → 当前 2（休息日跳过，不计入也不中断），最长 2', () => {
    expect(
      computeStreak({
        dates: ['2026-12-13', '2026-12-15'],
        restDays: ['2026-12-14'],
        today: TODAY,
      }),
    ).toEqual({ current: 2, longest: 2 })
  })
})

describe('连续打卡：补打（07 第 4 节 S6、S7）', () => {
  it('S6 补打 12-14 允许', () => {
    expect(canCheckIn('2026-12-14', TODAY)).toEqual({ ok: true })
  })

  it('S7 补打 12-13 拒绝，提示「只能补打前一天」', () => {
    expect(canCheckIn('2026-12-13', TODAY)).toEqual({
      ok: false,
      message: '只能补打前一天',
    })
  })

  it('今天可以打卡；以后不能打，提示「还没到这一天」', () => {
    expect(canCheckIn('2026-12-15', TODAY)).toEqual({ ok: true })
    expect(canCheckIn('2026-12-16', TODAY)).toEqual({
      ok: false,
      message: '还没到这一天',
    })
  })

  it('日期不对时提示「日期不对」', () => {
    for (const bad of ['', '2026-02-30', '2026-13-01', '2026-1-1', 'abc']) {
      expect(canCheckIn(bad, TODAY)).toEqual({
        ok: false,
        message: '日期不对',
      })
    }
  })
})

describe('连续打卡：补打跨月、跨年、闰年', () => {
  it('跨月：2026-01-01 可补打 2025-12-31，再早拒绝', () => {
    expect(canCheckIn('2025-12-31', '2026-01-01')).toEqual({ ok: true })
    expect(canCheckIn('2025-12-30', '2026-01-01')).toEqual({
      ok: false,
      message: '只能补打前一天',
    })
  })

  it('跨年：2027-01-01 可补打 2026-12-31，再早拒绝', () => {
    expect(canCheckIn('2026-12-31', '2027-01-01')).toEqual({ ok: true })
    expect(canCheckIn('2026-12-30', '2027-01-01')).toEqual({
      ok: false,
      message: '只能补打前一天',
    })
  })

  it('闰年 3 月 1 日可补打 2 月 29 日，再早拒绝', () => {
    expect(canCheckIn('2024-02-29', '2024-03-01')).toEqual({ ok: true })
    expect(canCheckIn('2024-02-28', '2024-03-01')).toEqual({
      ok: false,
      message: '只能补打前一天',
    })
  })

  it('非闰年 3 月 1 日可补打 2 月 28 日，再早拒绝', () => {
    expect(canCheckIn('2025-02-28', '2025-03-01')).toEqual({ ok: true })
    expect(canCheckIn('2025-02-27', '2025-03-01')).toEqual({
      ok: false,
      message: '只能补打前一天',
    })
  })
})

describe('连续打卡：开了补打卡后的范围（07 第 4 节 C4、C5、C6）', () => {
  it('C4 reach 7：往前 7 天以内可以，更早提示只能补最近 7 天', () => {
    const options = { makeupReach: 7, firstCheckinDate: '2026-12-01' }
    expect(canCheckIn('2026-12-08', TODAY, options)).toEqual({ ok: true })
    expect(canCheckIn('2026-12-07', TODAY, options)).toEqual({
      ok: false,
      message: '只能补最近 7 天',
    })
  })

  it('reach 30 时提示写 30；第一次打卡以前不能补（昨天除外）', () => {
    const options = { makeupReach: 30, firstCheckinDate: '2026-12-10' }
    expect(canCheckIn('2026-12-09', TODAY, options)).toEqual({
      ok: false,
      message: '第一次打卡以前的不能补',
    })
    expect(canCheckIn('2026-12-14', TODAY, options)).toEqual({ ok: true })
    expect(canCheckIn('2026-11-01', TODAY, options)).toEqual({
      ok: false,
      message: '只能补最近 30 天',
    })
  })

  it('一次都没打过只能打今天和昨天；今天永远可以', () => {
    const options = { makeupReach: 7, firstCheckinDate: null }
    expect(canCheckIn(TODAY, TODAY, options)).toEqual({ ok: true })
    expect(canCheckIn('2026-12-14', TODAY, options)).toEqual({ ok: true })
    expect(canCheckIn('2026-12-13', TODAY, options)).toEqual({
      ok: false,
      message: '第一次打卡以前的不能补',
    })
  })

  it('不传补打范围时和原来一字不差', () => {
    expect(canCheckIn('2026-12-14', TODAY)).toEqual({ ok: true })
    expect(canCheckIn('2026-12-13', TODAY)).toEqual({
      ok: false,
      message: '只能补打前一天',
    })
    expect(canCheckIn('2026-12-16', TODAY)).toEqual({
      ok: false,
      message: '还没到这一天',
    })
  })
})

describe('连续打卡：边界与容错', () => {
  it('休息日当天也打了，照样算 1 天', () => {
    expect(
      computeStreak({
        dates: ['2026-12-14', '2026-12-15'],
        restDays: ['2026-12-14', '2026-12-15'],
        today: TODAY,
      }),
    ).toEqual({ current: 2, longest: 2 })
  })

  it('只有休息日、一次没打 → 0 和 0', () => {
    expect(
      computeStreak({
        dates: [],
        restDays: ['2026-12-01', '2026-12-14', '2026-12-15'],
        today: TODAY,
      }),
    ).toEqual({ current: 0, longest: 0 })
  })

  it('乱序、重复、非法日期、晚于今天的日期都忽略，不报错', () => {
    expect(
      computeStreak({
        dates: [
          '2026-12-14',
          '不是日期',
          '2026-02-30',
          '2026-12-13',
          '2026-12-16',
          '2026-12-14',
          '2026-12-15',
        ],
        restDays: ['2026-12-14', '2026-99-99'],
        today: TODAY,
      }),
    ).toEqual({ current: 3, longest: 3 })
  })

  it('今天是休息日且没打，跳过今天接上昨天', () => {
    expect(
      computeStreak({
        dates: ['2026-12-13', '2026-12-14'],
        restDays: ['2026-12-15'],
        today: TODAY,
      }),
    ).toEqual({ current: 2, longest: 2 })
  })

  it('跨休息日的连续计入最长；非休息日缺一天就断开', () => {
    expect(
      computeStreak({
        dates: ['2026-12-01', '2026-12-03', '2026-12-04'],
        restDays: ['2026-12-02'],
        today: TODAY,
      }),
    ).toEqual({ current: 0, longest: 3 })
    expect(
      computeStreak({
        dates: ['2026-12-01', '2026-12-03', '2026-12-04'],
        restDays: [],
        today: TODAY,
      }),
    ).toEqual({ current: 0, longest: 2 })
  })

  it('最长不会小于当前', () => {
    const result = computeStreak({
      dates: ['2026-12-10', '2026-12-11', '2026-12-12', '2026-12-13', '2026-12-14'],
      restDays: [],
      today: TODAY,
    })
    expect(result).toEqual({ current: 5, longest: 5 })
    expect(result.longest).toBeGreaterThanOrEqual(result.current)
  })

  it('不改传进来的数组和对象', () => {
    const dates = Object.freeze([
      '2026-12-15',
      '2026-12-13',
      '2026-12-14',
    ]) as readonly string[]
    const restDays = Object.freeze(['2026-12-12']) as readonly string[]
    const input = Object.freeze({
      dates,
      restDays,
      today: TODAY,
    })
    expect(computeStreak(input)).toEqual({ current: 3, longest: 3 })
    expect(input.dates).toEqual(['2026-12-15', '2026-12-13', '2026-12-14'])
    expect(input.restDays).toEqual(['2026-12-12'])
  })

  it('连续打卡 20 年（约 7300 天）能很快算完', () => {
    const count = 7300
    const dates: string[] = []
    for (let index = count - 1; index >= 0; index -= 1) {
      dates.push(addDays(TODAY, -index))
    }
    const startedAt = Date.now()
    const result = computeStreak({ dates, restDays: [], today: TODAY })
    const elapsed = Date.now() - startedAt
    expect(result).toEqual({ current: count, longest: count })
    expect(elapsed).toBeLessThan(1000)
  })
})

describe('连续打卡：随机对照（另一种一天一天走的写法）', () => {
  function naiveCompute(
    dates: readonly string[],
    restDays: readonly string[],
    today: string,
  ): { current: number; longest: number } {
    const checkins = new Set(
      dates.filter((date) => isValidDateString(date) && date <= today),
    )
    const rests = new Set(
      restDays.filter((date) => isValidDateString(date) && date <= today),
    )
    const checkinList = [...checkins]
    if (checkinList.length === 0) return { current: 0, longest: 0 }

    // 当前连续：从今天往回一天一天走。
    let current = 0
    let day = today
    if (!checkins.has(day) && !rests.has(day)) day = addDays(day, -1)
    for (let guard = 0; guard < 4000; guard += 1) {
      if (checkins.has(day)) {
        current += 1
        day = addDays(day, -1)
        continue
      }
      if (rests.has(day)) {
        day = addDays(day, -1)
        continue
      }
      break
    }

    // 最长连续：从最早一次打卡走到今天，一天一天更新。
    let earliest = checkinList[0]
    for (const date of checkinList) {
      if (date < earliest) earliest = date
    }
    let longest = 0
    let run = 0
    let cursor = earliest
    for (let guard = 0; guard < 4000; guard += 1) {
      if (rests.has(cursor) && !checkins.has(cursor)) {
        // 休息日跳过，不计入也不中断。
      } else if (checkins.has(cursor)) {
        // 用 includes 查数组，故意和正式实现写法不同。
        if (checkinList.includes(cursor)) run += 1
        if (run > longest) longest = run
      } else {
        run = 0
      }
      if (cursor >= today) break
      cursor = addDays(cursor, 1)
    }
    return { current, longest: Math.max(longest, current) }
  }

  it('固定随机种子 5000 组，结果和一天一天走的写法一致', () => {
    let seed = 20261215
    const random = () => {
      seed = (seed * 1664525 + 1013904223) % 4294967296
      return seed / 4294967296
    }
    const pickInt = (max: number) => Math.floor(random() * max)

    for (let group = 0; group < 5000; group += 1) {
      const today = addDays('2026-12-15', pickInt(90) - 45)
      const span = 10 + pickInt(45)
      const dates: string[] = []
      const restDays: string[] = []
      for (let offset = 0; offset < span; offset += 1) {
        const date = addDays(today, -offset)
        if (random() < 0.55) dates.push(date)
        if (random() < 0.15) dates.push(date) // 重复日期
        if (random() < 0.18) restDays.push(date)
      }
      if (random() < 0.1) dates.push(addDays(today, 1)) // 晚于今天
      if (random() < 0.1) dates.push('2026-02-30') // 非法日期
      if (random() < 0.1) restDays.push('bad-date')
      // 打乱顺序
      for (let index = dates.length - 1; index > 0; index -= 1) {
        const swap = pickInt(index + 1)
        const temp = dates[index]
        dates[index] = dates[swap]
        dates[swap] = temp
      }
      expect(computeStreak({ dates, restDays, today })).toEqual(
        naiveCompute(dates, restDays, today),
      )
    }
  })
})
