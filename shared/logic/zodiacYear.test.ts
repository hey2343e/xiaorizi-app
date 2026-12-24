import { describe, expect, it } from 'vitest'
import { zodiacYear } from './zodiacYear'

describe('干支生肖', () => {
  it('按公历年份算出干支和生肖', () => {
    expect(zodiacYear(1984)).toBe('甲子鼠年')
    expect(zodiacYear(2024)).toBe('甲辰龙年')
    expect(zodiacYear(2025)).toBe('乙巳蛇年')
    expect(zodiacYear(2026)).toBe('丙午马年')
    expect(zodiacYear(2027)).toBe('丁未羊年')
    expect(zodiacYear(1900)).toBe('庚子鼠年')
    expect(zodiacYear(2100)).toBe('庚申猴年')
  })

  it('更早的年份也有干支生肖，不会是 undefined', () => {
    for (const year of [1800, 1899, 1900, 1000, 0, -1]) {
      const text = zodiacYear(year)
      expect(typeof text).toBe('string')
      expect(text).not.toContain('undefined')
      expect(text).toMatch(/^[甲乙丙丁戊己庚辛壬癸][子丑寅卯辰巳午未申酉戌亥][鼠牛虎兔龙蛇马羊猴鸡狗猪]年$/)
    }
  })
})
