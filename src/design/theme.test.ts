// tsconfig.app 不含 node 类型；该测试在 Vitest 的 Node 环境中运行。
// @ts-expect-error 读取项目内真实的 tokens.css 与 index.html 源文件
import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { parseStoredTheme, resolvePaper, wcagContrast } from '../../shared/logic/theme'
import {
  applyPreviewTheme,
  resolvePreviewTheme,
  saveAndApplyTheme,
  saveTheme,
  setFlowerMode,
} from './themes'

const tokensCss = readFileSync(new URL('./tokens.css', import.meta.url), 'utf8')
const indexHtml = readFileSync(
  new URL('../../index.html', import.meta.url),
  'utf8',
)
const designDoc = readFileSync(
  new URL('../../docs/02-设计规范.md', import.meta.url),
  'utf8',
)

afterEach(() => {
  try {
    setFlowerMode(false)
  } catch {
    // 未安装 DOM mock 时忽略，flowerMode 已重置
  }
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

// ---------------------------------------------------------------------------
// 从 tokens.css 读取真实颜色值（不另抄一份颜色表）
// ---------------------------------------------------------------------------
type Palette = Record<string, string>

function parseBlocks(css: string): Map<string, Palette> {
  const cleaned = css.replace(/\/\*[\s\S]*?\*\//g, '')
  const blocks = new Map<string, Palette>()
  const blockRe = /([^{}]+)\{([^{}]*)\}/g
  let match: RegExpExecArray | null
  while ((match = blockRe.exec(cleaned))) {
    const vars: Palette = {}
    const varRe = /--([\w-]+)\s*:\s*([^;}]+)/g
    let varMatch: RegExpExecArray | null
    while ((varMatch = varRe.exec(match[2]))) {
      const value = varMatch[2].trim()
      vars[`--${varMatch[1]}`] = /^#[0-9a-fA-F]{6}$/.test(value)
        ? value.toUpperCase()
        : value
    }
    if (Object.keys(vars).length > 0) {
      const selectors = match[1]
        .split(',')
        .map((selector) => selector.trim().replace(/\s+/g, ' '))
        .filter(Boolean)
      for (const selector of selectors) {
        blocks.set(selector, { ...(blocks.get(selector) ?? {}), ...vars })
      }
    }
  }
  return blocks
}

const blocks = parseBlocks(tokensCss)

function getBlock(selector: string): Palette {
  const block = blocks.get(selector)
  if (!block) throw new Error(`tokens.css 缺少选择器块：${selector}`)
  return block
}

const lightBase = getBlock(':root')
const darkBase = { ...lightBase, ...getBlock(':root[data-paper="dark"]') }

const MARKERS = ['yellow', 'pink', 'blue', 'green'] as const
const CATEGORIES = [
  'blue',
  'sky',
  'teal',
  'green',
  'lime',
  'amber',
  'orange',
  'red',
  'pink',
  'purple',
  'indigo',
  'gray',
] as const
const TYPE_KEYS = ['event', 'deadline', 'class', 'checkin'] as const
const HL_KEYS = ['green', 'blue', 'yellow', 'orange', 'purple'] as const

function valueOf(palette: Palette, name: string): string {
  const value = palette[`--${name}`]
  if (!value) throw new Error(`tokens.css 缺少颜色令牌：--${name}`)
  return value
}

function withMarker(paper: 'light' | 'dark', marker: string): Palette {
  const palette = paper === 'light' ? { ...lightBase } : { ...darkBase }
  if (marker === 'yellow') return palette
  const selector =
    paper === 'light'
      ? `:root[data-marker="${marker}"]`
      : `:root[data-paper="dark"][data-marker="${marker}"]`
  return { ...palette, ...getBlock(selector) }
}

interface Pair {
  label: string
  fg: string
  bg: string
  min: number
}

function assertPairs(pairs: Pair[]): void {
  const failures = pairs
    .map((pair) => ({ ...pair, ratio: wcagContrast(pair.fg, pair.bg) }))
    .filter((pair) => pair.ratio < pair.min)
  const message = failures
    .map(
      (pair) =>
        `${pair.label}: ${pair.fg} on ${pair.bg} = ${pair.ratio.toFixed(3)} < ${pair.min}`,
    )
    .join('\n')
  expect(failures, message).toEqual([])
}

// ---------------------------------------------------------------------------
// T6：对比度遍历（读取 tokens.css 真实值）
// ---------------------------------------------------------------------------
const textPairs: Pair[] = []
const categoryPairs: Pair[] = []
const graphicPairs: Pair[] = []

for (const [paper, palette] of [
  ['light', lightBase],
  ['dark', darkBase],
] as const) {
  const addText = (fg: string, bg: string, min = 4.5, label?: string) => {
    textPairs.push({
      label: label ?? `${paper}: ${fg} on ${bg}`,
      fg: valueOf(palette, fg),
      bg: valueOf(palette, bg),
      min,
    })
  }

  const textForegrounds = [
    'ink',
    'ink-2',
    'placeholder',
    'success',
    'warning',
    'danger',
    'info',
    ...TYPE_KEYS.map((type) => `type-${type}-text`),
    'period-text',
  ]
  for (const fg of textForegrounds) {
    for (const bg of ['paper', 'card', 'flower-paper', 'flower-card']) {
      addText(fg, bg)
    }
  }
  for (const fg of ['ink', 'ink-2']) {
    addText(fg, 'photo')
  }
  for (const bg of ['ink', 'ink-2']) {
    addText('on-ink', bg)
  }
  addText('ink', 'period-band')

  for (const hl of HL_KEYS) {
    if (paper === 'light') {
      addText('ink', `hl-${hl}`)
      addText('ink-2', `hl-${hl}`)
    } else {
      addText('ink', `hl-${hl}`)
    }
  }

  for (const category of CATEGORIES) {
    categoryPairs.push({
      label: `${paper}: cat-${category}-text on cat-${category}-bg`,
      fg: valueOf(palette, `cat-${category}-text`),
      bg: valueOf(palette, `cat-${category}-bg`),
      min: 5,
    })
  }

  for (const type of TYPE_KEYS) {
    for (const bg of ['paper', 'card', 'flower-paper', 'flower-card']) {
      graphicPairs.push({
        label: `${paper}: type-${type} on ${bg}`,
        fg: valueOf(palette, `type-${type}`),
        bg: valueOf(palette, bg),
        min: 3,
      })
    }
  }
  for (const fg of ['period-predict', 'fertile']) {
    for (const bg of ['flower-paper', 'flower-card']) {
      graphicPairs.push({
        label: `${paper}: ${fg} on ${bg}`,
        fg: valueOf(palette, fg),
        bg: valueOf(palette, bg),
        min: 3,
      })
    }
  }

  if (paper === 'light') {
    for (const marker of MARKERS) {
      const paletteWithMarker = withMarker('light', marker)
      textPairs.push({
        label: `light: ink on marker ${marker}`,
        fg: valueOf(paletteWithMarker, 'ink'),
        bg: valueOf(paletteWithMarker, 'marker'),
        min: 4.5,
      })
    }
    textPairs.push({
      label: 'light: ink on flower-marker',
      fg: valueOf(palette, 'ink'),
      bg: valueOf(palette, 'flower-marker'),
      min: 4.5,
    })
  } else {
    for (const marker of MARKERS) {
      const paletteWithMarker = withMarker('dark', marker)
      graphicPairs.push({
        label: `dark: marker ${marker} on paper`,
        fg: valueOf(paletteWithMarker, 'marker'),
        bg: valueOf(paletteWithMarker, 'paper'),
        min: 3,
      })
    }
    graphicPairs.push({
      label: 'dark: flower-marker on flower-paper',
      fg: valueOf(palette, 'flower-marker'),
      bg: valueOf(palette, 'flower-paper'),
      min: 3,
    })
  }
}

describe('T6 · 文字对比度（颜色读取自 tokens.css）', () => {
  it('文字组合 ≥ 4.5（浅色和夜间）', () => {
    assertPairs(textPairs)
  })

  it('分类色条文字对各自的底 ≥ 5（浅色和夜间）', () => {
    assertPairs(categoryPairs)
  })
})

describe('T6 · 图形对比度（颜色读取自 tokens.css）', () => {
  it('图形组合 ≥ 3（浅色和夜间）', () => {
    assertPairs(graphicPairs)
  })
})

// ---------------------------------------------------------------------------
// docs/02 第 2 节颜色表格与 tokens.css 逐项比对
// ---------------------------------------------------------------------------
interface DocColors {
  light: Record<string, string>
  dark: Record<string, string>
  markers: {
    light: Record<string, string>
    dark: Record<string, string>
  }
}

const TYPE_NAME_MAP: Record<string, string> = {
  日程: 'event',
  截止: 'deadline',
  课表: 'class',
  打卡: 'checkin',
}

const CATEGORY_NAME_MAP: Record<string, string> = {
  蓝: 'blue',
  天蓝: 'sky',
  青: 'teal',
  绿: 'green',
  黄绿: 'lime',
  琥珀: 'amber',
  橙: 'orange',
  红: 'red',
  粉: 'pink',
  紫: 'purple',
  靛: 'indigo',
  灰: 'gray',
}

function extractHexes(cell: string): string[] {
  return (cell.match(/#[0-9a-fA-F]{6}/g) ?? []).map((hex) => hex.toUpperCase())
}

function parseDesignDocColors(markdown: string): DocColors {
  const start = markdown.indexOf('## 2. 颜色令牌')
  const end = markdown.indexOf('\n## 3. ', start)
  if (start < 0 || end < 0) throw new Error('docs/02 缺少第 2 节颜色令牌')
  const lines = markdown.slice(start, end).split(/\r?\n/)
  const result: DocColors = {
    light: {},
    dark: {},
    markers: { light: {}, dark: {} },
  }
  let kind: 'token' | 'marker' | 'type' | 'category' | null = null

  for (const rawLine of lines) {
    const line = rawLine.trim()
    if (!line.startsWith('|')) {
      kind = null
      continue
    }
    const cells = line
      .replace(/^\|/, '')
      .replace(/\|$/, '')
      .split('|')
      .map((cell) => cell.replace(/`/g, '').trim())
    if (cells.every((cell) => /^:?-+:?$/.test(cell))) continue

    if (
      cells[0] === '令牌' &&
      cells[1] === '浅色纸' &&
      cells[2] === '夜间手账'
    ) {
      kind = 'token'
      continue
    }
    if (cells[0] === '名称' && cells.length === 3) {
      kind = 'marker'
      continue
    }
    if (cells[0] === '类型') {
      kind = 'type'
      continue
    }
    if (cells[0] === '名称' && cells.length === 5) {
      kind = 'category'
      continue
    }
    if (!kind) continue

    if (kind === 'token') {
      if (!cells[0].startsWith('--')) {
        throw new Error(`docs/02 第 2 节无法识别的令牌行：${cells[0]}`)
      }
      const lightColors = extractHexes(cells[1])
      const darkColors = extractHexes(cells[2])
      if (lightColors.length === 0 || darkColors.length === 0) {
        throw new Error(`docs/02 令牌 ${cells[0]} 缺少颜色`)
      }
      result.light[cells[0]] = lightColors[0]
      result.dark[cells[0]] = darkColors[0]
      continue
    }

    if (kind === 'marker') {
      const markerKey = cells[0].startsWith('黄')
        ? 'yellow'
        : cells[0] === '粉'
          ? 'pink'
          : cells[0] === '蓝'
            ? 'blue'
            : cells[0] === '绿'
              ? 'green'
              : null
      if (!markerKey) throw new Error(`docs/02 马克笔名称无法识别：${cells[0]}`)
      const lightColor = extractHexes(cells[1])[0]
      const darkColor = extractHexes(cells[2])[0]
      if (!lightColor || !darkColor) {
        throw new Error(`docs/02 马克笔 ${cells[0]} 缺少颜色`)
      }
      result.markers.light[markerKey] = lightColor
      result.markers.dark[markerKey] = darkColor
      continue
    }

    if (kind === 'type') {
      const typeKey = TYPE_NAME_MAP[cells[0]]
      if (!typeKey) throw new Error(`docs/02 类型名称无法识别：${cells[0]}`)
      const lightDot = extractHexes(cells[1])[0]
      const lightText = extractHexes(cells[2])[0]
      const darkDot = extractHexes(cells[3])[0]
      const darkText = extractHexes(cells[4])[0]
      if (!lightDot || !lightText || !darkDot || !darkText) {
        throw new Error(`docs/02 类型 ${cells[0]} 缺少颜色`)
      }
      result.light[`--type-${typeKey}`] = lightDot
      result.light[`--type-${typeKey}-text`] = lightText
      result.dark[`--type-${typeKey}`] = darkDot
      result.dark[`--type-${typeKey}-text`] = darkText
      continue
    }

    const categoryKey = CATEGORY_NAME_MAP[cells[0]]
    if (!categoryKey) throw new Error(`docs/02 分类名称无法识别：${cells[0]}`)
    const lightBg = extractHexes(cells[1])[0]
    const lightText = extractHexes(cells[2])[0]
    const darkBg = extractHexes(cells[3])[0]
    const darkText = extractHexes(cells[4])[0]
    if (!lightBg || !lightText || !darkBg || !darkText) {
      throw new Error(`docs/02 分类 ${cells[0]} 缺少颜色`)
    }
    result.light[`--cat-${categoryKey}-bg`] = lightBg
    result.light[`--cat-${categoryKey}-text`] = lightText
    result.dark[`--cat-${categoryKey}-bg`] = darkBg
    result.dark[`--cat-${categoryKey}-text`] = darkText
  }

  return result
}

describe('tokens.css 与 docs/02 第 2 节颜色表格逐项一致', () => {
  it('全部颜色令牌与 docs/02 表格相同', () => {
    const docColors = parseDesignDocColors(designDoc)
    expect(Object.keys(docColors.light).length).toBe(56)
    expect(Object.keys(docColors.dark).length).toBe(56)
    expect(Object.keys(docColors.markers.light).sort()).toEqual(
      [...MARKERS].sort(),
    )
    expect(Object.keys(docColors.markers.dark).sort()).toEqual(
      [...MARKERS].sort(),
    )

    const mismatches: string[] = []
    const check = (
      label: string,
      expected: string | undefined,
      actual: string | undefined,
    ) => {
      if (expected !== actual) {
        mismatches.push(
          `${label}: docs/02=${expected ?? '缺失'} tokens.css=${actual ?? '缺失'}`,
        )
      }
    }

    for (const [token, expected] of Object.entries(docColors.light)) {
      check(`浅色 ${token}`, expected, lightBase[token])
    }
    for (const [token, expected] of Object.entries(docColors.dark)) {
      check(`夜间 ${token}`, expected, darkBase[token])
    }
    for (const marker of MARKERS) {
      const actualLight =
        marker === 'yellow'
          ? lightBase['--marker']
          : getBlock(`:root[data-marker="${marker}"]`)['--marker']
      const actualDark =
        marker === 'yellow'
          ? darkBase['--marker']
          : getBlock(`:root[data-paper="dark"][data-marker="${marker}"]`)[
              '--marker'
            ]
      check(
        `浅色 marker ${marker}`,
        docColors.markers.light[marker],
        actualLight,
      )
      check(`夜间 marker ${marker}`, docColors.markers.dark[marker], actualDark)
    }

    expect(mismatches, mismatches.join('\n')).toEqual([])
  })
})

describe('tokens.css 无 JS 夜间令牌块', () => {
  it('与 data-paper="dark" 块的全部令牌完全相同', () => {
    const darkBlock = getBlock(':root[data-paper="dark"]')
    const noJsDarkBlock = getBlock(':root:not([data-paper])')
    expect(noJsDarkBlock).toEqual(darkBlock)

    for (const marker of ['pink', 'blue', 'green']) {
      expect(
        getBlock(`:root:not([data-paper])[data-marker="${marker}"]`),
        `无 JS 的 ${marker} 马克笔块与 data-paper="dark" 块不一致`,
      ).toEqual(getBlock(`:root[data-paper="dark"][data-marker="${marker}"]`))
    }
  })
})

// ---------------------------------------------------------------------------
// 令牌完整性（02 第 2、5 节）
// ---------------------------------------------------------------------------
describe('tokens.css 令牌', () => {
  it('浅色与夜间都定义第 2 节全部颜色令牌', () => {
    const required = [
      'paper',
      'paper-dot',
      'card',
      'photo',
      'ink',
      'ink-2',
      'placeholder',
      'on-ink',
      'marker',
      'success',
      'warning',
      'danger',
      'info',
      'type-event',
      'type-event-text',
      'type-deadline',
      'type-deadline-text',
      'type-class',
      'type-class-text',
      'type-checkin',
      'type-checkin-text',
      'flower-paper',
      'flower-card',
      'period-band',
      'period-predict',
      'period-text',
      'fertile',
      'flower-marker',
      ...HL_KEYS.map((hl) => `hl-${hl}`),
      ...CATEGORIES.flatMap((c) => [`cat-${c}-bg`, `cat-${c}-text`]),
    ]
    for (const name of required) {
      expect(lightBase[`--${name}`], `浅色缺少 --${name}`).toBeTruthy()
      expect(darkBase[`--${name}`], `夜间缺少 --${name}`).toBeTruthy()
    }
  })

  it('字号令牌使用 rem，名称与第 5 节一致', () => {
    const sizes: Record<string, string> = {
      display: '2.125rem',
      title: '1.25rem',
      headline: '1.0625rem',
      'body-strong': '1rem',
      body: '1rem',
      label: '0.875rem',
      date: '0.9375rem',
      sub: '0.8125rem',
      small: '0.75rem',
      micro: '0.625rem',
    }
    for (const [name, value] of Object.entries(sizes)) {
      expect(tokensCss).toMatch(
        new RegExp(`--text-${name}:\\s*${value.replace('.', '\\.')}`),
      )
    }
    expect(tokensCss).toMatch(/--text-label--line-height:\s*var\(--leading-label\)/)
    expect(tokensCss).toMatch(/--text-label--font-weight:\s*var\(--weight-label\)/)
    expect(tokensCss).toMatch(/--leading-label:\s*1\.4/)
    expect(tokensCss).toMatch(/--weight-label:\s*600/)
  })

  it('Tailwind 颜色映射使用 @theme inline 并引用原始令牌', () => {
    const inlineStart = tokensCss.indexOf('@theme inline')
    expect(inlineStart).toBeGreaterThanOrEqual(0)
    const inlineBlock = tokensCss.slice(inlineStart)
    expect(inlineBlock).toContain('--color-paper: var(--paper)')
    expect(inlineBlock).toContain('--color-marker: var(--marker)')
    expect(inlineBlock).toContain('--color-type-event-text: var(--type-event-text)')
    expect(inlineBlock).toContain('--color-cat-blue-bg: var(--cat-blue-bg)')
    expect(inlineBlock).toContain('--color-flower-paper: var(--flower-paper)')
  })

  it('旧版主色/旧分类编号/旧字号/未使用令牌已移除', () => {
    expect(tokensCss).not.toMatch(/--primary\b/)
    expect(tokensCss).not.toMatch(/--bg\b/)
    expect(tokensCss).not.toMatch(/--cat-1\b/)
    expect(tokensCss).not.toMatch(/--font-size-/)
    expect(tokensCss).not.toMatch(/--font-numeric\b/)
    expect(tokensCss).not.toMatch(/--weight-date-today\b/)
    expect(tokensCss).not.toMatch(/--weight-small-selected\b/)
    expect(tokensCss).not.toMatch(/--weight-micro-strong\b/)
    expect(tokensCss).not.toMatch(/--flower-fill\b/)
    expect(tokensCss).not.toMatch(/--flower-fill-flower\b/)
  })

  it('局部主题选择器与 html 主题令牌一致', () => {
    expect(getBlock('[data-paper="light"]')).toEqual(getBlock(':root'))
    expect(getBlock('[data-paper="dark"]')).toEqual(
      getBlock(':root[data-paper="dark"]'),
    )
    expect(
      getBlock('[data-paper="light"][data-marker="pink"]')['--marker'],
    ).toBe('#F4B6C8')
    expect(
      getBlock('[data-paper="dark"][data-marker="pink"]')['--marker'],
    ).toBe('#E58FAA')
  })
})

// ---------------------------------------------------------------------------
// index.html 防闪屏脚本与运行时解析函数一致
// ---------------------------------------------------------------------------
interface RunEnv {
  raw: string | null
  systemDark: boolean
  throwOnGet?: boolean
}

interface MockElement {
  setAttribute(name: string, value: string): void
  getAttribute(name: string): string | null
}

const inlineScriptMatch = indexHtml.match(/<script>([\s\S]*?)<\/script>/)
if (!inlineScriptMatch) throw new Error('index.html 缺少防闪屏内联脚本')
const inlineScript = inlineScriptMatch[1]

function makeElement(attrs: Record<string, string>): MockElement {
  return {
    setAttribute(name, value) {
      attrs[name] = value
    },
    getAttribute(name) {
      return attrs[name] ?? null
    },
  }
}

function runHeadScript(env: RunEnv): {
  attrs: Record<string, string>
  themeColors: string[]
} {
  const rootAttrs: Record<string, string> = {}
  const metaAttrsList: Record<string, string>[] = [
    {
      name: 'theme-color',
      media: '(prefers-color-scheme: light)',
      content: '#F4F0E6',
    },
    {
      name: 'theme-color',
      media: '(prefers-color-scheme: dark)',
      content: '#22211E',
    },
  ]
  const metaEls = metaAttrsList.map(makeElement)
  const documentMock = {
    documentElement: makeElement(rootAttrs),
    querySelector(selector: string) {
      return selector === 'meta[name="theme-color"]' ? metaEls[0] : null
    },
    querySelectorAll(selector: string) {
      return selector === 'meta[name="theme-color"]' ? metaEls : []
    },
    createElement() {
      return makeElement({})
    },
    head: {
      appendChild() {
        // 两个 meta 已存在时不会走到这里
      },
    },
  }
  const localStorageMock = {
    getItem(key: string) {
      if (env.throwOnGet) throw new Error('storage blocked')
      return key === 'xiaorizi.theme' ? env.raw : null
    },
  }
  const windowMock = {
    matchMedia() {
      return { matches: env.systemDark }
    },
  }
  const run = new Function(
    'window',
    'document',
    'localStorage',
    inlineScript,
  ) as (w: unknown, d: unknown, s: unknown) => void
  run(windowMock, documentMock, localStorageMock)
  return {
    attrs: rootAttrs,
    themeColors: metaAttrsList.map((attrs) => attrs.content),
  }
}

describe('index.html 防闪屏脚本与 parseStoredTheme/resolvePaper 一致', () => {
  const cases: { name: string; env: RunEnv }[] = [
    { name: '无存储，系统浅色', env: { raw: null, systemDark: false } },
    { name: '无存储，系统深色', env: { raw: null, systemDark: true } },
    {
      name: '旧格式没有 v',
      env: {
        raw: JSON.stringify({ preset: 'blue-white', base: 'dark' }),
        systemDark: false,
      },
    },
    { name: '损坏的 JSON', env: { raw: '{bad', systemDark: true } },
    {
      name: 'v=1 合法 pink + dark',
      env: {
        raw: JSON.stringify({ v: 1, marker: 'pink', base: 'dark' }),
        systemDark: false,
      },
    },
    {
      name: 'v=1 合法 light + 系统深色，用户选择优先',
      env: {
        raw: JSON.stringify({ v: 1, marker: 'green', base: 'light' }),
        systemDark: true,
      },
    },
    {
      name: 'v=1 合法 dark + 系统浅色，用户选择优先',
      env: {
        raw: JSON.stringify({ v: 1, marker: 'blue', base: 'dark' }),
        systemDark: false,
      },
    },
    {
      name: 'v=1 非法 marker 只回退 marker',
      env: {
        raw: JSON.stringify({ v: 1, marker: 'purple', base: 'dark' }),
        systemDark: false,
      },
    },
    {
      name: 'v=1 非法 base 只回退 base',
      env: {
        raw: JSON.stringify({ v: 1, marker: 'blue', base: 'white' }),
        systemDark: true,
      },
    },
    {
      name: 'v=2 整份回退',
      env: {
        raw: JSON.stringify({ v: 2, marker: 'green', base: 'light' }),
        systemDark: true,
      },
    },
    {
      name: 'v 为字符串 "1" 整份回退',
      env: {
        raw: JSON.stringify({ v: '1', marker: 'pink', base: 'dark' }),
        systemDark: true,
      },
    },
    {
      name: 'v 为数组 [1] 整份回退',
      env: {
        raw: JSON.stringify({ v: [1], marker: 'pink', base: 'dark' }),
        systemDark: true,
      },
    },
    {
      name: 'v 为 null 整份回退',
      env: {
        raw: JSON.stringify({ v: null, marker: 'pink', base: 'dark' }),
        systemDark: true,
      },
    },
    {
      name: 'v 为 true 整份回退',
      env: {
        raw: JSON.stringify({ v: true, marker: 'pink', base: 'dark' }),
        systemDark: true,
      },
    },
    {
      name: '存储读取抛异常',
      env: { raw: null, systemDark: true, throwOnGet: true },
    },
  ]

  for (const testCase of cases) {
    it(testCase.name, () => {
      const parsed = parseStoredTheme(testCase.env.raw)
      const expectedPaper = resolvePaper(parsed.base, testCase.env.systemDark)
      const result = runHeadScript(testCase.env)
      expect(result.attrs['data-paper']).toBe(expectedPaper)
      expect(result.attrs['data-marker']).toBe(parsed.marker)
      const expectedColor =
        expectedPaper === 'dark' ? darkBase['--paper'] : lightBase['--paper']
      expect(result.themeColors).toEqual([expectedColor, expectedColor])
    })
  }
})

// ---------------------------------------------------------------------------
// 主题存储：saveTheme
// ---------------------------------------------------------------------------
describe('saveTheme', () => {
  it('写入成功：key 与 JSON 格式正确', () => {
    const setItem = vi.fn()
    vi.stubGlobal('localStorage', { setItem })
    const theme = { v: 1 as const, marker: 'blue' as const, base: 'system' as const }
    saveTheme(theme)
    expect(setItem).toHaveBeenCalledTimes(1)
    expect(setItem).toHaveBeenCalledWith(
      'xiaorizi.theme',
      '{"v":1,"marker":"blue","base":"system"}',
    )
  })

  it('写入抛异常时不抛出', () => {
    const setItem = vi.fn(() => {
      throw new Error('storage blocked')
    })
    vi.stubGlobal('localStorage', { setItem })
    expect(() => saveTheme({ v: 1, marker: 'yellow', base: 'system' })).not.toThrow()
    expect(setItem).toHaveBeenCalledTimes(1)
  })
})

describe('saveAndApplyTheme', () => {
  it('保存到 xiaorizi.theme 并立刻改 html 上的 data-paper / data-marker', () => {
    const { rootAttrs, metaAttrsList } = installDomMock()
    const store = new Map<string, string>()
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => {
        store.set(key, value)
      },
    })
    saveAndApplyTheme({ v: 1, marker: 'green', base: 'dark' })
    expect(store.get('xiaorizi.theme')).toBe(
      '{"v":1,"marker":"green","base":"dark"}',
    )
    expect(rootAttrs['data-paper']).toBe('dark')
    expect(rootAttrs['data-marker']).toBe('green')
    expect(metaAttrsList.map((meta) => meta.content)).toEqual([
      '#22211E',
      '#22211E',
    ])

    saveAndApplyTheme({ v: 1, marker: 'pink', base: 'light' })
    expect(rootAttrs['data-paper']).toBe('light')
    expect(rootAttrs['data-marker']).toBe('pink')
  })
})

// ---------------------------------------------------------------------------
// 页面级花期 theme-color 函数与预览纸色
// ---------------------------------------------------------------------------
function installDomMock(): {
  rootAttrs: Record<string, string>
  metaAttrsList: Record<string, string>[]
} {
  const rootAttrs: Record<string, string> = {}
  const metaAttrsList: Record<string, string>[] = [
    {
      name: 'theme-color',
      media: '(prefers-color-scheme: light)',
      content: '#F4F0E6',
    },
    {
      name: 'theme-color',
      media: '(prefers-color-scheme: dark)',
      content: '#22211E',
    },
  ]
  const rootEl = makeElement(rootAttrs)
  const metaEls = metaAttrsList.map(makeElement)
  const documentMock = {
    documentElement: rootEl,
    querySelector(selector: string) {
      return selector === 'meta[name="theme-color"]' ? metaEls[0] : null
    },
    querySelectorAll(selector: string) {
      return selector === 'meta[name="theme-color"]' ? metaEls : []
    },
    createElement() {
      return makeElement({})
    },
    head: {
      appendChild() {
        // 两个 meta 已存在时不会走到这里
      },
    },
  }
  const getComputedStyleMock = (el: unknown) => ({
    getPropertyValue(name: string): string {
      if (el !== rootEl) return ''
      const dark = rootAttrs['data-paper'] === 'dark'
      if (name === '--paper') return dark ? '#22211E' : '#F4F0E6'
      if (name === '--flower-paper') return dark ? '#2A2124' : '#F8EAED'
      return ''
    },
  })
  vi.stubGlobal('document', documentMock)
  vi.stubGlobal('getComputedStyle', getComputedStyleMock)
  return { rootAttrs, metaAttrsList }
}

describe('applyPreviewTheme：base 为 system/light/dark', () => {
  it('system 按系统深浅色算出实际纸色，light/dark 固定', () => {
    const { rootAttrs, metaAttrsList } = installDomMock()
    applyPreviewTheme({ marker: 'yellow', base: 'system' }, true)
    expect(rootAttrs['data-paper']).toBe('dark')
    expect(rootAttrs['data-marker']).toBe('yellow')
    expect(metaAttrsList.map((meta) => meta.content)).toEqual([
      '#22211E',
      '#22211E',
    ])

    applyPreviewTheme({ marker: 'yellow', base: 'system' }, false)
    expect(rootAttrs['data-paper']).toBe('light')
    expect(metaAttrsList.map((meta) => meta.content)).toEqual([
      '#F4F0E6',
      '#F4F0E6',
    ])

    applyPreviewTheme({ marker: 'pink', base: 'dark' }, false)
    expect(rootAttrs['data-paper']).toBe('dark')
    expect(rootAttrs['data-marker']).toBe('pink')

    applyPreviewTheme({ marker: 'pink', base: 'light' }, true)
    expect(rootAttrs['data-paper']).toBe('light')
  })
})

describe('T7 · 页面级花期函数决定 theme-color', () => {
  it('setFlowerMode(true) 用 --flower-paper，关闭回到 --paper（浅色与夜间）', () => {
    const { rootAttrs, metaAttrsList } = installDomMock()

    applyPreviewTheme({ marker: 'blue', base: 'light' }, false)
    expect(rootAttrs['data-paper']).toBe('light')
    expect(metaAttrsList.map((meta) => meta.content)).toEqual([
      '#F4F0E6',
      '#F4F0E6',
    ])
    setFlowerMode(true)
    expect(metaAttrsList.map((meta) => meta.content)).toEqual([
      '#F8EAED',
      '#F8EAED',
    ])
    setFlowerMode(false)
    expect(metaAttrsList.map((meta) => meta.content)).toEqual([
      '#F4F0E6',
      '#F4F0E6',
    ])

    applyPreviewTheme({ marker: 'blue', base: 'dark' }, false)
    expect(rootAttrs['data-paper']).toBe('dark')
    expect(metaAttrsList.map((meta) => meta.content)).toEqual([
      '#22211E',
      '#22211E',
    ])
    setFlowerMode(true)
    expect(metaAttrsList.map((meta) => meta.content)).toEqual([
      '#2A2124',
      '#2A2124',
    ])
    setFlowerMode(false)
    expect(metaAttrsList.map((meta) => meta.content)).toEqual([
      '#22211E',
      '#22211E',
    ])
  })
})

// ---------------------------------------------------------------------------
// /design 网址参数解析
// ---------------------------------------------------------------------------
describe('resolvePreviewTheme：/design 网址参数，非法值忽略', () => {
  const stored = {
    v: 1 as const,
    marker: 'pink' as const,
    base: 'light' as const,
  }

  it('合法参数覆盖存储值（base 保留 system）', () => {
    expect(resolvePreviewTheme('?marker=blue&base=dark', stored)).toEqual({
      marker: 'blue',
      base: 'dark',
    })
    expect(resolvePreviewTheme('?marker=blue&base=system', stored)).toEqual({
      marker: 'blue',
      base: 'system',
    })
  })

  it('非法参数被忽略，回退到存储值', () => {
    expect(resolvePreviewTheme('?marker=purple&base=white', stored)).toEqual({
      marker: 'pink',
      base: 'light',
    })
  })

  it('只有合法字段生效', () => {
    expect(resolvePreviewTheme('?marker=green&base=nope', stored)).toEqual({
      marker: 'green',
      base: 'light',
    })
    expect(resolvePreviewTheme('?marker=nope&base=dark', stored)).toEqual({
      marker: 'pink',
      base: 'dark',
    })
  })

  it('存储为跟随系统且无网址参数时保留 system', () => {
    const systemStored = {
      v: 1 as const,
      marker: 'yellow' as const,
      base: 'system' as const,
    }
    expect(resolvePreviewTheme('', systemStored)).toEqual({
      marker: 'yellow',
      base: 'system',
    })
    expect(resolvePreviewTheme('?marker=green', systemStored)).toEqual({
      marker: 'green',
      base: 'system',
    })
  })
})
