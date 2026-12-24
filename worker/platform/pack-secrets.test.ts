import { describe, expect, it } from 'vitest'
import {
  findLeakedSecretFiles,
  parseDevVarsValues,
} from '../../scripts/pack-secrets.mjs'

describe('pack-pages 的 .dev.vars 密钥检查', () => {
  it('单引号、双引号、行尾注释都按真正的值解析', () => {
    const values = parseDevVarsValues(
      [
        "# 注释",
        "A='secret-one'",
        'B="secret-two"',
        'C=secret-three # 行尾注释',
        "D='secret-four' # 行尾注释",
        'E="secret-five" # 行尾注释',
        'F=secret-six#紧挨着的注释',
        '# G=ignored',
        'EMPTY=',
        'HASH="a#b"',
        'ESCAPED="say \\"hi\\""',
      ].join('\n'),
    )
    expect(values).toEqual([
      'secret-one',
      'secret-two',
      'secret-three',
      'secret-four',
      'secret-five',
      'secret-six',
      'a#b',
      'say "hi"',
    ])
    expect(values).not.toContain("'secret-one'")
    expect(values).not.toContain('secret-three # 行尾注释')
  })

  it('打包产物包含真实值（不带引号或注释）时都能检出', () => {
    const cases = [
      "TOKEN='leak-me-1'",
      'TOKEN="leak-me-2"',
      'TOKEN=leak-me-3 # 注释',
      "TOKEN='leak-me-4' # 注释",
    ]
    for (const line of cases) {
      const values = parseDevVarsValues(line)
      const leaked = findLeakedSecretFiles(values, [
        { path: 'site/app.js', content: 'const x = "safe"' },
        { path: 'site/bundle.js', content: 'const token = "leak"' },
      ])
      expect(leaked, line).toEqual([])
      const hit = findLeakedSecretFiles(values, [
        { path: 'site/leak.js', content: `const token = "${values[0]}"` },
      ])
      expect(hit, line).toEqual(['site/leak.js'])
    }
  })
})
