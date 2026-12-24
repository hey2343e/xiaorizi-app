import { describe, expect, it } from 'vitest'
import { parseWeeks, teachingWeek, weeksBeyond } from './weeks'

const SEMESTER = { startDate: '2026-09-07', weeks: 18 }

describe('教学周（07 第 4 节）', () => {
  it('2026-09-06 不在学期内（显示年周数）', () => {
    expect(teachingWeek('2026-09-06', SEMESTER)).toBeNull()
  })

  it('2026-09-07 第 1 周', () => {
    expect(teachingWeek('2026-09-07', SEMESTER)).toBe(1)
  })

  it('2026-09-13 第 1 周', () => {
    expect(teachingWeek('2026-09-13', SEMESTER)).toBe(1)
  })

  it('2026-09-14 第 2 周', () => {
    expect(teachingWeek('2026-09-14', SEMESTER)).toBe(2)
  })

  it('2026-12-15 第 15 周', () => {
    expect(teachingWeek('2026-12-15', SEMESTER)).toBe(15)
  })

  it('2027-01-11 不在学期内（第 19 周已超出）', () => {
    expect(teachingWeek('2027-01-11', SEMESTER)).toBeNull()
  })

  it('学期最后一天是第 18 周，第二天起不在学期内', () => {
    expect(teachingWeek('2027-01-10', SEMESTER)).toBe(18)
    expect(teachingWeek('2027-01-11', SEMESTER)).toBeNull()
  })

  it('非法日期或非法开始日期返回 null', () => {
    expect(teachingWeek('2026-02-30', SEMESTER)).toBeNull()
    expect(teachingWeek('2026-09-07', { startDate: 'bad', weeks: 18 })).toBeNull()
    expect(teachingWeek('2026-09-07', { startDate: '2026-09-07', weeks: 0 })).toBeNull()
  })
})

describe('周次解析（07 第 6 节周次表）', () => {
  const range = (from: number, to: number): number[] => {
    const result: number[] = []
    for (let value = from; value <= to; value += 1) result.push(value)
    return result
  }

  it('`1-16` / `1-16周` → 1~16', () => {
    expect(parseWeeks('1-16')).toEqual({ ok: true, weeks: range(1, 16) })
    expect(parseWeeks('1-16周')).toEqual({ ok: true, weeks: range(1, 16) })
  })

  it('`1-8,10-16` → 1~8 与 10~16（无第 9 周）', () => {
    expect(parseWeeks('1-8,10-16')).toEqual({
      ok: true,
      weeks: [...range(1, 8), ...range(10, 16)],
    })
  })

  it('`3` → [3]', () => {
    expect(parseWeeks('3')).toEqual({ ok: true, weeks: [3] })
  })

  it('`1-15单` / `1-15(单)` → 1,3,5,…,15', () => {
    const odds = [1, 3, 5, 7, 9, 11, 13, 15]
    expect(parseWeeks('1-15单')).toEqual({ ok: true, weeks: odds })
    expect(parseWeeks('1-15(单)')).toEqual({ ok: true, weeks: odds })
  })

  it('`2-16双` → 2,4,…,16', () => {
    expect(parseWeeks('2-16双')).toEqual({
      ok: true,
      weeks: [2, 4, 6, 8, 10, 12, 14, 16],
    })
  })

  it('`1-20`（学期只有 18 周）→ 解析成功；超出部分由 weeksBeyond 提示', () => {
    const parsed = parseWeeks('1-20')
    expect(parsed).toEqual({ ok: true, weeks: range(1, 20) })
    if (parsed.ok) {
      expect(weeksBeyond(parsed.weeks, 18)).toEqual([19, 20])
    }
  })

  it('`16-1` → 错误，提示「周次「16-1」前后写反了」', () => {
    expect(parseWeeks('16-1')).toEqual({
      ok: false,
      message: '周次「16-1」前后写反了',
    })
  })
})

describe('周次解析：更多写法', () => {
  const range = (from: number, to: number): number[] => {
    const result: number[] = []
    for (let value = from; value <= to; value += 1) result.push(value)
    return result
  }
  const odds = [1, 3, 5, 7, 9, 11, 13, 15]

  it('`第3周` 与 `第 3 周` → [3]', () => {
    expect(parseWeeks('第3周')).toEqual({ ok: true, weeks: [3] })
    expect(parseWeeks('第 3 周')).toEqual({ ok: true, weeks: [3] })
  })

  it('`1-15单周`、`1-15（单）`、`1-15（单周）` → 单周', () => {
    expect(parseWeeks('1-15单周')).toEqual({ ok: true, weeks: odds })
    expect(parseWeeks('1-15（单）')).toEqual({ ok: true, weeks: odds })
    expect(parseWeeks('1-15（单周）')).toEqual({ ok: true, weeks: odds })
  })

  it('`2-16双周`、`2-16（双）` → 双周', () => {
    const evens = [2, 4, 6, 8, 10, 12, 14, 16]
    expect(parseWeeks('2-16双周')).toEqual({ ok: true, weeks: evens })
    expect(parseWeeks('2-16（双）')).toEqual({ ok: true, weeks: evens })
  })

  it('全角逗号「，」和顿号「、」都认', () => {
    const expected = { ok: true as const, weeks: [1, 2, 3, 5, 6] }
    expect(parseWeeks('1-3，5-6')).toEqual(expected)
    expect(parseWeeks('1-3、5-6')).toEqual(expected)
  })

  it('各种横线都认：－ – — ~ ～', () => {
    for (const dash of ['－', '–', '—', '~', '～']) {
      expect(parseWeeks(`1${dash}3`)).toEqual({
        ok: true,
        weeks: [1, 2, 3],
      })
    }
  })

  it('数字和符号前后有空格也能读', () => {
    expect(parseWeeks(' 1 - 3 , 5 - 6 ')).toEqual({
      ok: true,
      weeks: [1, 2, 3, 5, 6],
    })
    expect(parseWeeks('1 - 15 单')).toEqual({ ok: true, weeks: odds })
    expect(parseWeeks('第\t3\u3000周')).toEqual({ ok: true, weeks: [3] })
  })

  it('全角数字也认', () => {
    expect(parseWeeks('１－３')).toEqual({ ok: true, weeks: [1, 2, 3] })
    expect(parseWeeks('３')).toEqual({ ok: true, weeks: [3] })
  })

  it('「单」「双」只管它自己那一段', () => {
    expect(parseWeeks('1-8,10-16双')).toEqual({
      ok: true,
      weeks: [1, 2, 3, 4, 5, 6, 7, 8, 10, 12, 14, 16],
    })
    expect(parseWeeks('1-8双,10-12')).toEqual({
      ok: true,
      weeks: [2, 4, 6, 8, 10, 11, 12],
    })
  })

  it('从小到大、去重；重叠区间合并', () => {
    expect(parseWeeks('3,1,3,1-2')).toEqual({
      ok: true,
      weeks: [1, 2, 3],
    })
    expect(parseWeeks('5-6,1-3,2-4')).toEqual({
      ok: true,
      weeks: range(1, 6),
    })
  })

  it('1 到 60 的边界值都能用', () => {
    expect(parseWeeks('60')).toEqual({ ok: true, weeks: [60] })
    const all = parseWeeks('1-60')
    expect(all.ok).toBe(true)
    if (all.ok) expect(all.weeks).toEqual(range(1, 60))
  })
})

describe('周次解析：返工新增写法与空格', () => {
  const range = (from: number, to: number): number[] => {
    const result: number[] = []
    for (let value = from; value <= to; value += 1) result.push(value)
    return result
  }
  const odds = [1, 3, 5, 7, 9, 11, 13, 15]
  const evens = [2, 4, 6, 8, 10, 12, 14, 16]

  it('隔着空格的数字一律认不出来（多个空格、全角空格、Tab）', () => {
    for (const input of [
      '1  2',
      '1 2',
      '1   6-18',
      '1\t2',
      '1\u30002',
      '1 2-3',
      '1-2  3',
    ]) {
      const result = parseWeeks(input)
      expect(result.ok).toBe(false)
      if (!result.ok) expect(result.message).toContain(input)
    }
  })

  it('周后面带单双周、第…周、1周-16周都能认', () => {
    expect(parseWeeks('1-16周(单)')).toEqual({ ok: true, weeks: odds })
    expect(parseWeeks('1-15周（单）')).toEqual({ ok: true, weeks: odds })
    expect(parseWeeks('1-15周单')).toEqual({ ok: true, weeks: odds })
    expect(parseWeeks('1-15周单周')).toEqual({ ok: true, weeks: odds })
    expect(parseWeeks('1-16周(双)')).toEqual({ ok: true, weeks: evens })
    expect(parseWeeks('第1周-第16周')).toEqual({
      ok: true,
      weeks: range(1, 16),
    })
    expect(parseWeeks('1周-16周')).toEqual({
      ok: true,
      weeks: range(1, 16),
    })
  })

  it('横线再加 U+2010、U+2212、U+2011', () => {
    for (const dash of ['\u2010', '\u2212', '\u2011']) {
      expect(parseWeeks(`1${dash}3`)).toEqual({
        ok: true,
        weeks: [1, 2, 3],
      })
    }
  })

  it('`1-8 10-16`、`1-8;10`、`一`、`1e1` 照旧是错误；`(1-8)` 这次改成能认', () => {
    for (const input of ['1-8 10-16', '1-8;10', '一', '1e1']) {
      const result = parseWeeks(input)
      expect(result.ok).toBe(false)
      if (!result.ok) expect(result.message).toContain(input)
    }
    expect(parseWeeks('(1-8)')).toEqual({ ok: true, weeks: range(1, 8) })
  })
})

describe('周次解析：第 2 次返工新增写法', () => {
  const range = (from: number, to: number): number[] => {
    const result: number[] = []
    for (let value = from; value <= to; value += 1) result.push(value)
    return result
  }
  const odds = [1, 3, 5, 7, 9, 11, 13, 15]
  const evens = [2, 4, 6, 8, 10, 12, 14, 16]

  it('整段括号、末尾括号周、至/到、双横线都能认', () => {
    expect(parseWeeks('(1-16周)')).toEqual({ ok: true, weeks: range(1, 16) })
    expect(parseWeeks('(1-16)')).toEqual({ ok: true, weeks: range(1, 16) })
    expect(parseWeeks('1-16（周）')).toEqual({ ok: true, weeks: range(1, 16) })
    expect(parseWeeks('1——16')).toEqual({ ok: true, weeks: range(1, 16) })
    expect(parseWeeks('1至16周')).toEqual({ ok: true, weeks: range(1, 16) })
    expect(parseWeeks('1到16周')).toEqual({ ok: true, weeks: range(1, 16) })
  })

  it('单双周括号后带周（`1-15(单)周`）也能认', () => {
    expect(parseWeeks('1-15(单)周')).toEqual({ ok: true, weeks: odds })
    expect(parseWeeks('1-15（单）周')).toEqual({ ok: true, weeks: odds })
    expect(parseWeeks('1-16(双)周')).toEqual({ ok: true, weeks: evens })
  })

  it('`1-16周.` 写「无法识别」，只有数字中间有小数点的 `1.5` 才写「不是整数」', () => {
    expect(parseWeeks('1-16周.')).toEqual({
      ok: false,
      message: '周次「1-16周.」无法识别',
    })
    const decimal = parseWeeks('1.5')
    expect(decimal).toEqual({
      ok: false,
      message: '周次「1.5」不是整数',
    })
  })

  it('行首、行中的看不见字符都先去掉', () => {
    for (const invisible of ['\u200B', '\u200C', '\u200D', '\u2060', '\uFEFF']) {
      expect(parseWeeks(`${invisible}1-16`)).toEqual({
        ok: true,
        weeks: range(1, 16),
      })
      expect(parseWeeks(`1${invisible}-16`)).toEqual({
        ok: true,
        weeks: range(1, 16),
      })
    }
  })
})

describe('周次解析：超长重复字符性能', () => {
  it('数字、空格、横线、括号、逗号各 10 万个字都很快', () => {
    for (const char of ['1', ' ', '-', '(', ',']) {
      const text = char.repeat(100000)
      const startedAt = Date.now()
      const result = parseWeeks(text)
      const elapsed = Date.now() - startedAt
      expect(result.ok).toBe(false)
      expect(elapsed).toBeLessThan(1000)
    }
  }, 10000)

  it('第 2 次返工新增字符与写法各 10 万个字都很快', () => {
    const inputs: string[] = ['至', '到', '周', '单', '双', '.', '（', '）', '\u200B'].map(
      (char) => char.repeat(100000),
    )
    inputs.push(
      '1至16周'.repeat(20000),
      '1——16'.repeat(20000),
      '(1-16周)'.repeat(12000),
      '1-15(单)周'.repeat(10000),
    )
    for (const text of inputs) {
      const startedAt = Date.now()
      parseWeeks(text)
      expect(Date.now() - startedAt).toBeLessThan(1000)
    }
  }, 20000)
})

describe('周次解析：错误写法', () => {
  it('空的、只有空格的 → 错误', () => {
    for (const input of ['', '   ', '\u3000']) {
      const result = parseWeeks(input)
      expect(result.ok).toBe(false)
      if (!result.ok) expect(result.message).toContain('周次不能为空')
    }
  })

  it('只有逗号、中间多了逗号 → 错误并写出原文', () => {
    for (const input of [',', '，', '、', '1,,2', '1,2,', ',1,2', '1，、2']) {
      const result = parseWeeks(input)
      expect(result.ok).toBe(false)
      if (!result.ok) expect(result.message).toContain(input)
    }
  })

  it('0、负数、小数、超过 60 → 错误', () => {
    for (const input of ['0', '0-5', '00', '-1', '-3', '1.5', '1-2.5', '61', '1-61']) {
      const result = parseWeeks(input)
      expect(result.ok).toBe(false)
      if (!result.ok) expect(result.message).toContain('周次')
    }
  })

  it('超过 60 的大范围不会先展开成大数组', () => {
    const startedAt = Date.now()
    const result = parseWeeks('1-999999999')
    expect(result.ok).toBe(false)
    expect(Date.now() - startedAt).toBeLessThan(100)
  })

  it('`?` 和别的文字 → 错误并写出原文', () => {
    for (const input of ['?', '？', 'abc', '第1-2节', '1-2周周']) {
      const result = parseWeeks(input)
      expect(result.ok).toBe(false)
      if (!result.ok) expect(result.message).toContain(input)
    }
  })

  it('选了单双周以后一周都不剩 → 错误', () => {
    for (const input of ['2单', '1-1双', '2-2单', '60单']) {
      const result = parseWeeks(input)
      expect(result.ok).toBe(false)
      if (!result.ok) expect(result.message).toContain(input)
    }
  })

  it('负数、小数、超出范围、倒着写各自有一句人话', () => {
    expect(parseWeeks('16-1')).toEqual({
      ok: false,
      message: '周次「16-1」前后写反了',
    })
    const decimal = parseWeeks('1.5')
    expect(decimal.ok).toBe(false)
    if (!decimal.ok) expect(decimal.message).toContain('1.5')
    const zero = parseWeeks('0')
    expect(zero.ok).toBe(false)
    if (!zero.ok) expect(zero.message).toContain('0')
    const tooLarge = parseWeeks('61')
    expect(tooLarge.ok).toBe(false)
    if (!tooLarge.ok) expect(tooLarge.message).toContain('61')
  })
})

describe('超出学期周数（weeksBeyond）', () => {
  it('`1-20` 在 18 周的学期里 → [19, 20]', () => {
    const parsed = parseWeeks('1-20')
    expect(parsed.ok).toBe(true)
    if (parsed.ok) expect(weeksBeyond(parsed.weeks, 18)).toEqual([19, 20])
  })

  it('没有超出时返回空数组，不改原数组', () => {
    const weeks = Object.freeze([1, 2, 3]) as readonly number[]
    expect(weeksBeyond(weeks, 18)).toEqual([])
    expect(weeks).toEqual([1, 2, 3])
  })
})
