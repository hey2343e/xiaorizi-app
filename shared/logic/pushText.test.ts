import { describe, expect, it } from 'vitest'
import {
  PUSH_BANNED_ERROR,
  PUSH_TEXT_MAX_LENGTH,
  PUSH_TITLE_MAX_LENGTH,
  buildPushPayload,
  composePushText,
  escapePushMarkdown,
  fitPushTitle,
} from './pushText.ts'

const PREFIX = '【小日子】'

describe('标题截短', () => {
  it('短标题原样，不带 overflow', () => {
    expect(fitPushTitle('高数作业')).toEqual({
      title: '高数作业',
      overflow: null,
    })
  })

  it('正好 32 个可见字符不截短', () => {
    const title = 'a'.repeat(32)
    expect(fitPushTitle(title)).toEqual({ title, overflow: null })
    expect(PUSH_TITLE_MAX_LENGTH).toBe(32)
  })

  it('超过 32 个时留前 31 个加「…」，完整的话放 overflow', () => {
    const raw = 'a'.repeat(40)
    expect(fitPushTitle(raw)).toEqual({
      title: `${'a'.repeat(31)}…`,
      overflow: raw,
    })
  })

  it('表情、组合字按看得见的字算，不从中间切开', () => {
    const family = '👨‍👩‍👧‍👦'
    const rawEmoji = family.repeat(40)
    expect(fitPushTitle(rawEmoji)).toEqual({
      title: `${family.repeat(31)}…`,
      overflow: rawEmoji,
    })
    const combined = 'e\u0301'
    const rawCombined = combined.repeat(40)
    expect(fitPushTitle(rawCombined)).toEqual({
      title: `${combined.repeat(31)}…`,
      overflow: rawCombined,
    })
    const exact = family.repeat(32)
    expect(fitPushTitle(exact)).toEqual({ title: exact, overflow: null })
  })

  it('标题不能有换行；有换行时换成空格并把完整原文放下方', () => {
    const raw = '第一行\n第二行'
    const fitted = fitPushTitle(raw)
    expect(fitted.title).toBe('第一行 第二行')
    expect(fitted.title).not.toContain('\n')
    expect(fitted.overflow).toBe(raw)
  })
})

describe('Server酱 正文转义', () => {
  it('HTML 标签不能变成网页', () => {
    expect(escapePushMarkdown('<img src=1>')).toBe('&lt;img src=1&gt;')
    expect(escapePushMarkdown('A & B <script>x</script>')).toBe(
      'A &amp; B &lt;script&gt;x&lt;/script&gt;',
    )
  })

  it('Markdown 链接和特殊符号都加反斜杠', () => {
    expect(escapePushMarkdown('[点我](网址)')).toBe(
      '\\[点我\\]\\(网址\\)',
    )
    expect(escapePushMarkdown('# * _ ` ~ | { } - + . !')).toBe(
      '\\# \\* \\_ \\` \\~ \\| \\{ \\} \\- \\+ \\. \\!',
    )
    expect(escapePushMarkdown('\\')).toBe('\\\\')
  })

  it('图片、链接和标题攻击都不会保留可用的 Markdown/HTML', () => {
    const dangerous = [
      '<img src=https://evil.test/x.png>',
      '[点我](https://evil.test)',
      '![](https://evil.test/x.png)',
      '<script>alert(1)</script>',
    ]
    for (const input of dangerous) {
      const escaped = escapePushMarkdown(input)
      expect(escaped, input).not.toContain('<')
      expect(escaped, input).not.toContain('>')
      expect(escaped, input).not.toMatch(/(^|[^\\])\[/)
      expect(escaped, input).not.toMatch(/(^|[^\\])\]/)
      expect(escaped, input).not.toMatch(/(^|[^\\])\(/)
      expect(escaped, input).not.toMatch(/(^|[^\\])\)/)
    }
  })
})

describe('多条合并和 1500 字上限', () => {
  it('每条一行，开头只写一次【小日子】；原来带开头的也只留一次', () => {
    expect(
      composePushText(['今天：2 节课', '📌 明天截止：高数作业']),
    ).toEqual({
      ok: true,
      text: `${PREFIX}今天：2 节课\n📌 明天截止：高数作业`,
    })
    expect(
      composePushText([`${PREFIX}第一条`, `${PREFIX}第二条`, '第三条']),
    ).toEqual({
      ok: true,
      text: `${PREFIX}第一条\n第二条\n第三条`,
    })
  })

  it('空列表给固定开头；每条内部换行压成一行', () => {
    expect(composePushText([])).toEqual({ ok: true, text: PREFIX })
    expect(composePushText(['', '  '])).toEqual({ ok: true, text: PREFIX })
    expect(composePushText(['第一行\n第二行', '第三条'])).toEqual({
      ok: true,
      text: `${PREFIX}第一行 第二行\n第三条`,
    })
  })

  it('1500 字正好不截断，多一个字就留前面的并写还有几条', () => {
    expect(PUSH_TEXT_MAX_LENGTH).toBe(1500)
    const exact = composePushText(['a'.repeat(1495)])
    expect(exact).toEqual({ ok: true, text: `${PREFIX}${'a'.repeat(1495)}` })
    const over = composePushText(['a'.repeat(1496)])
    expect(over).toEqual({
      ok: true,
      text: `${PREFIX}${'a'.repeat(1481)}\n还有 1 条，打开小日子看`,
    })
  })

  it('多行超过 1500 时保留前面完整条数，数量写对', () => {
    const lines = Array.from(
      { length: 20 },
      (_, index) => `${String(index + 1).padStart(2, '0')}-${'x'.repeat(98)}`,
    )
    const result = composePushText(lines)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    const expectedKept = lines.slice(0, 14).join('\n')
    expect(result.text).toBe(
      `${PREFIX}${expectedKept}\n还有 6 条，打开小日子看`,
    )
    expect(result.text).not.toContain(lines[14])
    expect(result.text.length).toBeLessThanOrEqual(1500)
  })

  it('每条一行；转义可作为选项打开', () => {
    const result = composePushText(['<img src=1>', '[点我](网址)'], {
      escapeMarkdown: true,
    })
    expect(result).toEqual({
      ok: true,
      text: `${PREFIX}&lt;img src=1&gt;\n\\[点我\\]\\(网址\\)`,
    })
  })
})

describe('拦词：任何要发出去的文字都要返回不能发', () => {
  const banned = [
    '今天：月经提醒',
    '经期',
    '生理期',
    '姨妈',
    '排卵',
    '易孕',
    '月\u200b经',
    '月 经',
  ]
  it('每条单独命中都返回「不能发」，不返回原文', () => {
    for (const text of banned) {
      expect(composePushText([text]), text).toEqual({
        ok: false,
        error: '不能发',
      })
      expect(PUSH_BANNED_ERROR).toBe('不能发')
    }
  })

  it('拦词跨两条也要拦住', () => {
    expect(composePushText(['第一段 月', '经 第二段'])).toEqual({
      ok: false,
      error: '不能发',
    })
  })

  it('标题里命中拦词也不能发', () => {
    expect(
      buildPushPayload({ title: '今天：月经提醒', lines: ['正常内容'] }),
    ).toEqual({ ok: false, error: '不能发' })
    expect(
      buildPushPayload({
        title: `${'长'.repeat(40)}月经`,
        lines: ['正常内容'],
      }),
    ).toEqual({ ok: false, error: '不能发' })
  })
})

describe('buildPushPayload 生成 Server酱 标题和正文', () => {
  it('标题放得下时标题原样，正文转义并合并', () => {
    expect(
      buildPushPayload({
        title: '【小日子】今天',
        lines: ['今天：2 节课', '日程 <img src=1>', '[点我](网址)'],
      }),
    ).toEqual({
      ok: true,
      title: '【小日子】今天',
      desp: `${PREFIX}今天：2 节课\n日程 &lt;img src=1&gt;\n\\[点我\\]\\(网址\\)`,
    })
  })

  it('标题放不下时截短加「…」，完整的话放正文开头', () => {
    const rawTitle = `【小日子】${'很长的标题'.repeat(10)}`
    const result = buildPushPayload({ title: rawTitle, lines: ['原提醒'] })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.title).toBe(`${rawTitle.slice(0, 31)}…`)
    // 正文开头只写一次【小日子】，完整标题内容仍在第一行
    expect(
      result.desp.startsWith(
        `${PREFIX}${rawTitle.slice(PREFIX.length)}\n原提醒`,
      ),
    ).toBe(true)
  })

  it('标题有换行时不带换行，完整内容放正文', () => {
    expect(
      buildPushPayload({ title: '第一行\n第二行', lines: ['正文'] }),
    ).toEqual({
      ok: true,
      title: '第一行 第二行',
      desp: `${PREFIX}第一行 第二行\n正文`,
    })
  })

  it('escapeMarkdown 可关掉（给纯文字渠道用）', () => {
    expect(
      buildPushPayload({
        title: '标题',
        lines: ['# 不是标题', '[点我](网址)'],
        escapeMarkdown: false,
      }),
    ).toEqual({
      ok: true,
      title: '标题',
      desp: `${PREFIX}# 不是标题\n[点我](网址)`,
    })
  })

  it('正文超过 1500 字时和 composePushText 一致', () => {
    const lines = Array.from({ length: 20 }, (_, i) => `${i + 1}:${'字'.repeat(100)}`)
    const result = buildPushPayload({ title: '标题', lines })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.desp.endsWith('条，打开小日子看')).toBe(true)
    expect([...new Intl.Segmenter('zh', { granularity: 'grapheme' }).segment(result.desp)].length).toBeLessThanOrEqual(1500)
  })
})
