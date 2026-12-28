import { describe, expect, it } from 'vitest'
import {
  CLAWBOT_FALLBACK_HINTS,
  PUSH_BANNED_ERROR,
  PUSH_TEXT_MAX_LENGTH,
  PUSH_TITLE_MAX_LENGTH,
  buildPushPayload,
  buildPushPayloadWithHint,
  composePushText,
  composePushTextWithHint,
  escapePushMarkdown,
  fitPushTitle,
} from './pushText.ts'
import { findBannedWord } from './notifyText.ts'

const PREFIX = '【小日子】'

function isValidUtf16(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i)
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = value.charCodeAt(i + 1)
      if (!(next >= 0xdc00 && next <= 0xdfff)) return false
      i += 1
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      return false
    }
  }
  return true
}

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

  it('长度按 string.length 算（表情算 2 个码元），但截取不能把表情切成两半', () => {
    const family = '👨‍👩‍👧‍👦'
    const rawEmoji = family.repeat(40)
    // family 的 string.length 是 11；前面最多放 2 个（22）+「…」= 23
    const fittedFamily = fitPushTitle(rawEmoji)
    expect(fittedFamily.title).toBe(`${family.repeat(2)}…`)
    expect(fittedFamily.title.length).toBeLessThanOrEqual(PUSH_TITLE_MAX_LENGTH)
    expect(fittedFamily.overflow).toBe(rawEmoji)

    const combined = 'e\u0301'
    const rawCombined = combined.repeat(40)
    const fittedCombined = fitPushTitle(rawCombined)
    expect(fittedCombined.title).toBe(`${combined.repeat(15)}…`)
    expect(fittedCombined.title.length).toBeLessThanOrEqual(
      PUSH_TITLE_MAX_LENGTH,
    )
    expect(fittedCombined.overflow).toBe(rawCombined)

    const emoji = '😀'
    expect(emoji.length).toBe(2)
    const fittedEmoji = fitPushTitle(emoji.repeat(40))
    expect(fittedEmoji.title).toBe(`${emoji.repeat(15)}…`)
    expect(fittedEmoji.title.length).toBeLessThanOrEqual(
      PUSH_TITLE_MAX_LENGTH,
    )
    expect(isValidUtf16(fittedEmoji.title)).toBe(true)
    expect(fitPushTitle(emoji.repeat(16))).toEqual({
      title: emoji.repeat(16),
      overflow: null,
    })
    expect(fitPushTitle(family.repeat(2))).toEqual({
      title: family.repeat(2),
      overflow: null,
    })
  })

  it('标题不能有换行；有换行时换成空格并把完整原文放下方', () => {
    const raw = '第一行\n第二行'
    const fitted = fitPushTitle(raw)
    expect(fitted.title).toBe('第一行 第二行')
    expect(fitted.title).not.toContain('\n')
    expect(fitted.overflow).toBe(raw)
  })

  it('标题里的 U+2028、U+2029 要清掉', () => {
    const raw = '第一行\u2028第二行\u2029第三行'
    const fitted = fitPushTitle(raw)
    expect(fitted.title).toBe('第一行第二行第三行')
    expect(fitted.title).not.toContain('\u2028')
    expect(fitted.title).not.toContain('\u2029')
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
  it('内容自己带开头：只留最前面出现的一个，别的开头不动', () => {
    expect(
      composePushText(['今天：2 节课', '📌 明天截止：高数作业']),
    ).toEqual({
      ok: true,
      text: '今天：2 节课\n📌 明天截止：高数作业',
    })
    expect(
      composePushText([`${PREFIX}第一条`, `${PREFIX}第二条`, '第三条']),
    ).toEqual({
      ok: true,
      text: `${PREFIX}第一条\n第二条\n第三条`,
    })
    // 第一行没有开头，第二行有就留着；第三行再有的去掉。
    expect(
      composePushText(['汇总删了开头', `${PREFIX}日程`, `${PREFIX}打卡`]),
    ).toEqual({
      ok: true,
      text: `汇总删了开头\n${PREFIX}日程\n打卡`,
    })
    expect(
      composePushText([`${PREFIX}汇总`, '小本本日程', '小本本打卡']),
    ).toEqual({
      ok: true,
      text: `${PREFIX}汇总\n小本本日程\n小本本打卡`,
    })
  })

  it('空列表是空的；每条内部的换行照旧保留，下一条另起一行', () => {
    expect(composePushText([])).toEqual({ ok: true, text: '' })
    expect(composePushText(['', '  '])).toEqual({ ok: true, text: '' })
    expect(composePushText(['第一行\n第二行', '第三条'])).toEqual({
      ok: true,
      text: '第一行\n第二行\n第三条',
    })
    expect(
      composePushText(['甲\n\n乙', '丙', '丁\n\n戊']),
    ).toEqual({
      ok: true,
      text: '甲\n\n乙\n丙\n丁\n\n戊',
    })
  })

  it('1500 字正好不截断，多一个字就留前面的并写还有几条', () => {
    expect(PUSH_TEXT_MAX_LENGTH).toBe(1500)
    const exact = composePushText(['a'.repeat(1500)])
    expect(exact).toEqual({ ok: true, text: 'a'.repeat(1500) })
    const over = composePushText(['a'.repeat(1501)])
    expect(over).toEqual({
      ok: true,
      text: `${'a'.repeat(1486)}\n还有 1 条，打开小日子看`,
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
      `${expectedKept}\n还有 6 条，打开小日子看`,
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
      text: '&lt;img src=1&gt;\n\n\\[点我\\]\\(网址\\)',
    })
  })

  it('带提示：放得下时正文一个字不少，提示完整放在最后一行', () => {
    const hint = '（还能再发 1 条，回我一个字就能接着收）'
    expect(composePushTextWithHint(['第一行', '第二行'], hint)).toEqual({
      ok: true,
      text: `第一行\n第二行\n${hint}`,
    })
    expect(composePushTextWithHint([`${PREFIX}第一行`, `${PREFIX}第二行`], hint)).toEqual({
      ok: true,
      text: `${PREFIX}第一行\n第二行\n${hint}`,
    })
  })

  it('带提示：加上换行刚好 1500 字时原样放下，提示在最后', () => {
    const hint = '（这是最后一条了，回我一个字就能接着收）'
    const bodyLength = PUSH_TEXT_MAX_LENGTH - 1 - hint.length
    const body = 'a'.repeat(bodyLength)
    const result = composePushTextWithHint([body], hint)
    expect(result).toEqual({
      ok: true,
      text: `${body}\n${hint}`,
    })
    if (result.ok) {
      expect(result.text.length).toBe(PUSH_TEXT_MAX_LENGTH)
      expect(result.text.endsWith(`\n${hint}`)).toBe(true)
    }
  })

  it('带提示：放不下时先保完整提示，正文保留前面完整条数，还有 N 条不算提示', () => {
    const hint = '（还能再发 1 条，回我一个字就能接着收）'
    const maxBodyWithHint = PUSH_TEXT_MAX_LENGTH - 1 - hint.length
    const firstLine = '甲'.repeat(100)
    const secondLine = '乙'.repeat(maxBodyWithHint - firstLine.length)
    // 正文本身单独放得下，但连同提示和换行放不下。
    expect(`${firstLine}\n${secondLine}`.length).toBeLessThanOrEqual(
      PUSH_TEXT_MAX_LENGTH,
    )
    const result = composePushTextWithHint([firstLine, secondLine], hint)
    expect(result).toEqual({
      ok: true,
      text: `${firstLine}\n还有 1 条，打开小日子看\n${hint}`,
    })
    if (result.ok) {
      expect(result.text.length).toBeLessThanOrEqual(PUSH_TEXT_MAX_LENGTH)
      expect(result.text.endsWith(`\n${hint}`)).toBe(true)
    }
  })

  it('带提示：一条都放不下时截第一条开头，提示仍然完整在最后', () => {
    const hint = '（这是最后一条了，回我一个字就能接着收）'
    const body = `${PREFIX}${'a'.repeat(PUSH_TEXT_MAX_LENGTH)}`
    const result = composePushTextWithHint([body], hint)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.text.length).toBeLessThanOrEqual(PUSH_TEXT_MAX_LENGTH)
    expect(result.text.endsWith(`\n${hint}`)).toBe(true)
    expect(result.text).toContain('\n还有 1 条，打开小日子看\n')
    expect(result.text.startsWith(PREFIX)).toBe(true)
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
    expect(composePushText(['今\n天\n月\n经'])).toEqual({
      ok: false,
      error: '不能发',
    })
    expect(composePushText(['月\n\n经'])).toEqual({
      ok: false,
      error: '不能发',
    })
    expect(composePushText(['月\u200b\n经'])).toEqual({
      ok: false,
      error: '不能发',
    })
    expect(findBannedWord('月\n\n经')).toBe('月经')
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
      desp: '今天：2 节课\n\n日程 &lt;img src=1&gt;\n\n\\[点我\\]\\(网址\\)',
    })
  })

  it('标题放不下时截短加「…」，完整的话放正文开头', () => {
    const rawTitle = `【小日子】${'很长的标题'.repeat(10)}`
    const result = buildPushPayload({ title: rawTitle, lines: ['原提醒'] })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.title).toBe(`${rawTitle.slice(0, 31)}…`)
    // 正文不再补【小日子】，完整标题内容仍在第一行（开头已经是标题自己的）
    expect(result.desp.startsWith(`${rawTitle}\n\n原提醒`)).toBe(true)
  })

  it('标题有换行时不带换行，完整内容放正文', () => {
    expect(
      buildPushPayload({ title: '第一行\n第二行', lines: ['正文'] }),
    ).toEqual({
      ok: true,
      title: '第一行 第二行',
      desp: '第一行 第二行\n\n正文',
    })
  })

  it('Server酱 正文每一处显示的换行都是两个 \\n，没有孤零零的一个 \\n；转义先做且不丢', () => {
    const result = buildPushPayload({
      title: '标题',
      lines: [
        '第一行\n第二行',
        '* 星号开头\n# 标题开头\n- 列表开头\n1. 编号开头',
        '用户空一行\r\n\r\n后面',
      ],
    })
    expect(result).toEqual({
      ok: true,
      title: '标题',
      desp:
        '第一行\n\n第二行\n\n' +
        `\\* 星号开头\n\n\\# 标题开头\n\n\\- 列表开头\n\n1\\. 编号开头\n\n` +
        '用户空一行\n\n后面',
    })
    if (!result.ok) return
    expect(result.desp).not.toMatch(/(^|[^\n])\n([^\n]|$)/)
    expect(result.desp).not.toContain('\n\n\n')
    for (const raw of [
      '* 星号开头',
      '# 标题开头',
      '- 列表开头',
      '1. 编号开头',
    ]) {
      expect(result.desp).not.toContain(`\n\n${raw}`)
    }
    expect(result.desp).toContain('\\* 星号开头')
    expect(result.desp).toContain('\\# 标题开头')
    expect(result.desp).toContain('\\- 列表开头')
    expect(result.desp).toContain('1\\. 编号开头')
  })

  it('两条提醒合成一条、每条多行时照旧一条跟一条，条数按提醒算', () => {
    expect(
      buildPushPayload({
        title: '【小日子】第一条',
        lines: ['第二行\n第三行', `${PREFIX}第二条\n第二行`],
      }),
    ).toEqual({
      ok: true,
      title: '【小日子】第一条',
      desp:
        '第二行\n\n第三行\n\n第二条\n\n第二行',
    })
    // 1500 字超过时数的是两条提醒，不是四行。
    const longFirst = `${'甲'.repeat(400)}\n${'乙'.repeat(300)}\n${'丙'.repeat(300)}`
    const result = composePushText([
      longFirst,
      '丁'.repeat(600),
      '戊'.repeat(10),
    ])
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.text.length).toBeLessThanOrEqual(PUSH_TEXT_MAX_LENGTH)
    expect(result.text).toContain('还有 2 条，打开小日子看')
    expect(result.text).toContain(longFirst)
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
      desp: '# 不是标题\n[点我](网址)',
    })
  })

  it('正文超过 1500 字时和 composePushText 一致', () => {
    const lines = Array.from({ length: 20 }, (_, i) => `${i + 1}:${'字'.repeat(100)}`)
    const result = buildPushPayload({ title: '标题', lines })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.desp.endsWith('条，打开小日子看')).toBe(true)
    expect(result.desp.length).toBeLessThanOrEqual(1500)
  })

  it('正文按 string.length 数，表情不会超很多，也不会被切成半个', () => {
    const result = composePushText([`${PREFIX}${'😀'.repeat(800)}`])
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.text.length).toBeLessThanOrEqual(1500)
    expect(isValidUtf16(result.text)).toBe(true)
    expect(result.text.startsWith(PREFIX)).toBe(true)
    expect(result.text.endsWith('条，打开小日子看')).toBe(true)

    const exactText = '😀'.repeat(750) // 1500，放得下
    expect(composePushText([exactText])).toEqual({
      ok: true,
      text: exactText,
    })
    const over = composePushText(['😀'.repeat(751)])
    expect(over.ok).toBe(true)
    if (!over.ok) return
    expect(over.text.length).toBeLessThanOrEqual(1500)
    expect(isValidUtf16(over.text)).toBe(true)
  })
})

describe('改用 Server酱 时多带一句提示', () => {
  const recover = '微信 ClawBot 发不出去了，去跟它说一句话就能恢复。'
  const rebind = '微信 ClawBot 断开了，去小日子「消息提醒」里重新绑一下。'
  const hint = recover

  it('提示的两种固定文字和设计表一致', () => {
    expect(CLAWBOT_FALLBACK_HINTS.recover).toBe(recover)
    expect(CLAWBOT_FALLBACK_HINTS.rebind).toBe(rebind)
  })

  it('放得下时标题不变，提示完整在正文最后一行', () => {
    expect(
      buildPushPayloadWithHint({
        title: '标题',
        lines: ['第一行', '第二行'],
        hint,
      }),
    ).toEqual({
      ok: true,
      title: '标题',
      desp: `第一行\n\n第二行\n\n${hint}`,
    })
  })

  it('正文连提示刚好 1500 字时原样放下，提示在最后', () => {
    const bodyLength = PUSH_TEXT_MAX_LENGTH - 2 - hint.length
    const body = 'a'.repeat(bodyLength)
    const result = buildPushPayloadWithHint({
      title: '标题',
      lines: [body],
      hint,
    })
    expect(result).toEqual({
      ok: true,
      title: '标题',
      desp: `${body}\n\n${hint}`,
    })
    if (result.ok) {
      expect(result.desp.length).toBe(PUSH_TEXT_MAX_LENGTH)
      expect(result.desp.endsWith(`\n\n${hint}`)).toBe(true)
    }
  })

  it('差一个字放不下时，提示仍完整在最后，整条不超过 1500 字', () => {
    const bodyLength = PUSH_TEXT_MAX_LENGTH - 1 - hint.length + 1
    const body = 'a'.repeat(bodyLength)
    const result = buildPushPayloadWithHint({
      title: '标题',
      lines: [body],
      hint,
    })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.desp.length).toBeLessThanOrEqual(PUSH_TEXT_MAX_LENGTH)
    expect(result.desp.endsWith(`\n\n${hint}`)).toBe(true)
    expect(result.desp).toContain('\n\n还有 1 条，打开小日子看\n\n')
    expect(result.desp).not.toContain(body)
  })

  it('正文很长时保留前面完整条数，提示仍完整在最后', () => {
    const lines = Array.from(
      { length: 20 },
      (_, index) => `${String(index + 1).padStart(2, '0')}-${'字'.repeat(98)}`,
    )
    const result = buildPushPayloadWithHint({
      title: '标题',
      lines,
      hint: rebind,
    })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.desp.length).toBeLessThanOrEqual(PUSH_TEXT_MAX_LENGTH)
    expect(result.desp.endsWith(`\n\n${rebind}`)).toBe(true)
    expect(result.desp).toContain('还有')
    expect(result.desp).not.toContain(lines[19])
  })

  it('标题太长、完整原文挪进正文时，标题照旧截短，提示仍在最后', () => {
    const rawTitle = `【小日子】${'很长的标题'.repeat(10)}`
    const result = buildPushPayloadWithHint({
      title: rawTitle,
      lines: ['原提醒'],
      hint,
    })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.title).toBe(`${rawTitle.slice(0, 31)}…`)
    expect(result.desp.startsWith(`${rawTitle}\n\n原提醒`)).toBe(
      true,
    )
    expect(result.desp.endsWith(`\n\n${hint}`)).toBe(true)
    expect(result.desp.length).toBeLessThanOrEqual(PUSH_TEXT_MAX_LENGTH)
  })

  it('Server酱 转义照旧，提示这一行也完整显示', () => {
    const result = buildPushPayloadWithHint({
      title: '标题',
      lines: ['<img src=1>', '[点我](网址)'],
      hint,
      escapeMarkdown: true,
    })
    expect(result).toEqual({
      ok: true,
      title: '标题',
      desp: `&lt;img src=1&gt;\n\n\\[点我\\]\\(网址\\)\n\n${hint}`,
    })
  })

  it('标题、正文或提示有拦词都整条不能发', () => {
    expect(
      buildPushPayloadWithHint({
        title: '今天：月经提醒',
        lines: ['正常内容'],
        hint,
      }),
    ).toEqual({ ok: false, error: PUSH_BANNED_ERROR })
    expect(
      buildPushPayloadWithHint({
        title: '标题',
        lines: ['今天 排卵'],
        hint,
      }),
    ).toEqual({ ok: false, error: PUSH_BANNED_ERROR })
    expect(
      buildPushPayloadWithHint({
        title: '标题',
        lines: ['正常内容'],
        hint: '今天 姨妈',
      }),
    ).toEqual({ ok: false, error: PUSH_BANNED_ERROR })
  })
})


describe('Server酱 标题不能空', () => {
  it('标题空着时用正文第一行当标题，正文接着排；全空给固定开头', () => {
    expect(buildPushPayload({ title: '', lines: ['第一行', '第二行'] })).toEqual({
      ok: true,
      title: '第一行',
      desp: '第二行',
    })
    expect(buildPushPayload({ title: '', lines: [] })).toEqual({
      ok: true,
      title: PREFIX,
      desp: '',
    })
  })
})
