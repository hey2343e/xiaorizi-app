// tsconfig.app 不含 node 类型；该测试在 Vitest 的 Node 环境中运行。
// @ts-expect-error 读取项目内组件文件做导出检查
import { readdirSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

describe('组件与展示页没有没人用的 export default', () => {
  it('src/components/ui 与 src/design 下不再保留默认导出', () => {
    const files = [
      ...readdirSync(new URL('.', import.meta.url))
        .filter((file: string) => file.endsWith('.tsx'))
        .map((file: string) => new URL(file, import.meta.url)),
      ...['DesignPage.tsx'].map((file) => new URL(`../../design/${file}`, import.meta.url)),
      ...readdirSync(new URL('../../design/showcase/', import.meta.url))
        .filter((file: string) => file.endsWith('.tsx'))
        .map((file: string) => new URL(`../../design/showcase/${file}`, import.meta.url)),
    ]
    expect(files.length).toBeGreaterThan(0)
    for (const file of files) {
      const source = readFileSync(file, 'utf8')
      expect(source, file.pathname).not.toMatch(/export\s+default\b/)
    }
  })
})
