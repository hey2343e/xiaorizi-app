import { describe, expect, it } from 'vitest'
import {
  DEFAULT_THEME,
  parseStoredTheme,
  resolvePaper,
  wcagContrast,
} from './theme'

// ---------------------------------------------------------------------------
// 主题存储解析（docs/02 第 3 节、docs/06 0-06）
// ---------------------------------------------------------------------------
describe('parseStoredTheme：存储格式 { v: 1, marker, base }', () => {
  it('缺失或空字符串整份回退为 yellow + system', () => {
    expect(parseStoredTheme(null)).toEqual(DEFAULT_THEME)
    expect(parseStoredTheme('')).toEqual(DEFAULT_THEME)
  })

  it('损坏的 JSON 整份回退', () => {
    expect(parseStoredTheme('{bad json')).toEqual(DEFAULT_THEME)
    expect(parseStoredTheme('undefined')).toEqual(DEFAULT_THEME)
  })

  it('JSON 不是对象整份回退', () => {
    expect(parseStoredTheme('null')).toEqual(DEFAULT_THEME)
    expect(parseStoredTheme('42')).toEqual(DEFAULT_THEME)
    expect(parseStoredTheme('"yellow"')).toEqual(DEFAULT_THEME)
    expect(parseStoredTheme('[]')).toEqual(DEFAULT_THEME)
  })

  it('旧格式（没有 v）整份回退为 yellow + system', () => {
    expect(
      parseStoredTheme(
        JSON.stringify({ preset: 'blue-white', base: 'dark' }),
      ),
    ).toEqual({ v: 1, marker: 'yellow', base: 'system' })
  })

  it('v 不等于 1 时整份回退（即使字段合法）', () => {
    expect(
      parseStoredTheme(JSON.stringify({ v: 2, marker: 'pink', base: 'dark' })),
    ).toEqual({ v: 1, marker: 'yellow', base: 'system' })
    expect(
      parseStoredTheme(
        JSON.stringify({ v: '1', marker: 'pink', base: 'dark' }),
      ),
    ).toEqual({ v: 1, marker: 'yellow', base: 'system' })
    expect(
      parseStoredTheme(
        JSON.stringify({ v: [1], marker: 'pink', base: 'dark' }),
      ),
    ).toEqual({ v: 1, marker: 'yellow', base: 'system' })
    expect(
      parseStoredTheme(
        JSON.stringify({ v: null, marker: 'pink', base: 'dark' }),
      ),
    ).toEqual({ v: 1, marker: 'yellow', base: 'system' })
    expect(
      parseStoredTheme(
        JSON.stringify({ v: true, marker: 'pink', base: 'dark' }),
      ),
    ).toEqual({ v: 1, marker: 'yellow', base: 'system' })
  })

  it('v=1 且字段都合法时原样使用', () => {
    expect(
      parseStoredTheme(JSON.stringify({ v: 1, marker: 'pink', base: 'dark' })),
    ).toEqual({ v: 1, marker: 'pink', base: 'dark' })
    expect(
      parseStoredTheme(JSON.stringify({ v: 1, marker: 'green', base: 'light' })),
    ).toEqual({ v: 1, marker: 'green', base: 'light' })
    expect(
      parseStoredTheme(
        JSON.stringify({ v: 1, marker: 'yellow', base: 'system' }),
      ),
    ).toEqual({ v: 1, marker: 'yellow', base: 'system' })
  })

  it('v=1 但缺少字段：只回退缺失的字段', () => {
    expect(parseStoredTheme(JSON.stringify({ v: 1 }))).toEqual({
      v: 1,
      marker: 'yellow',
      base: 'system',
    })
    expect(
      parseStoredTheme(JSON.stringify({ v: 1, marker: 'blue' })),
    ).toEqual({ v: 1, marker: 'blue', base: 'system' })
    expect(parseStoredTheme(JSON.stringify({ v: 1, base: 'dark' }))).toEqual({
      v: 1,
      marker: 'yellow',
      base: 'dark',
    })
  })

  it('v=1 但字段非法：只回退该字段', () => {
    expect(
      parseStoredTheme(
        JSON.stringify({ v: 1, marker: 'purple', base: 'dark' }),
      ),
    ).toEqual({ v: 1, marker: 'yellow', base: 'dark' })
    expect(
      parseStoredTheme(
        JSON.stringify({ v: 1, marker: 'pink', base: 'white' }),
      ),
    ).toEqual({ v: 1, marker: 'pink', base: 'system' })
    expect(
      parseStoredTheme(
        JSON.stringify({ v: 1, marker: null, base: 'light' }),
      ),
    ).toEqual({ v: 1, marker: 'yellow', base: 'light' })
    expect(
      parseStoredTheme(
        JSON.stringify({ v: 1, marker: 'pink', base: 123 }),
      ),
    ).toEqual({ v: 1, marker: 'pink', base: 'system' })
  })
})

// ---------------------------------------------------------------------------
// 纸色解析
// ---------------------------------------------------------------------------
describe('resolvePaper：跟随系统先算出结果', () => {
  it('light/dark 直接使用对应纸色', () => {
    expect(resolvePaper('light', true)).toBe('light')
    expect(resolvePaper('dark', false)).toBe('dark')
  })

  it('system 按系统深浅色换算', () => {
    expect(resolvePaper('system', true)).toBe('dark')
    expect(resolvePaper('system', false)).toBe('light')
  })
})

describe('wcagContrast', () => {
  it('黑白对比度为 21', () => {
    expect(wcagContrast('#000000', '#FFFFFF')).toBeCloseTo(21, 5)
  })
})
