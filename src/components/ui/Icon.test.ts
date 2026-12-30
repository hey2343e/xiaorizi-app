// tsconfig.app 不含 node 类型；该测试在 Vitest 的 Node 环境中运行。
// @ts-expect-error 读取项目内真实的图标素材目录
import { readdirSync, readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { ICON_NAMES, Icon } from './Icon'

const DISABLED = ['flower.svg', 'flower-outline.svg', 'checkbox-off.svg']

function svgNames(dir: string): string[] {
  return readdirSync(new URL(dir, import.meta.url))
    .filter((file: string) => file.endsWith('.svg'))
    .filter((file: string) => !DISABLED.includes(file))
    .map((file: string) => file.replace(/\.svg$/, ''))
    .sort()
}

describe('Icon 清单与素材目录一致', () => {
  it('icons/ 和 decor/ 中每个在用 SVG 都在清单里，且没有多收', () => {
    const files = [
      ...svgNames('../../design/assets/icons/'),
      ...svgNames('../../design/assets/decor/'),
    ].sort()
    expect([...ICON_NAMES].sort()).toEqual(files)
  })

  it('停用的素材不在清单里', () => {
    for (const disabled of ['flower', 'flower-outline', 'checkbox-off']) {
      expect(ICON_NAMES).not.toContain(disabled)
    }
  })

  it('「添加到桌面」图标已登记', () => {
    expect(ICON_NAMES).toContain('to-desktop')
  })

  it('统计和减少图标已登记', () => {
    expect(ICON_NAMES).toContain('chart')
    expect(ICON_NAMES).toContain('minus')
  })
})


describe('Icon 渲染结果与素材文件内容一致', () => {
  it('每个图标都直接使用 assets 里的 SVG 原文', () => {
    for (const name of ICON_NAMES) {
      const dirs = ['icons', 'decor']
      let raw: string | null = null
      for (const dir of dirs) {
        try {
          raw = readFileSync(
            new URL(`../../design/assets/${dir}/${name}.svg`, import.meta.url),
            'utf8',
          ).trim()
          break
        } catch {
          // 继续在另一个目录找
        }
      }
      expect(raw, `找不到 ${name}.svg`).not.toBeNull()
      const html = renderToStaticMarkup(createElement(Icon, { name })).replace(
        ' aria-hidden="true"',
        '',
      )
      expect(html, name).toBe(raw)
    }
  })
})
