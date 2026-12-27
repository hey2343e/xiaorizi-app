import { describe, expect, it } from 'vitest'
import {
  CLAWBOT_DEFAULT_REPLY,
  CLAWBOT_NUDGE_DEFAULT_TEXT,
  CLAWBOT_TEN_DEFAULT_TEXT,
  DEFAULT_CLAWBOT_CARE,
  normalizeClawbotCare,
  renderClawbotNudgeText,
  renderClawbotTenText,
  validateClawbotCare,
  validateClawbotCareText,
  validateClawbotReply,
  validateClawbotWord,
} from './clawbotCare.ts'

describe('省条数的默认文字和校验', () => {
  it('默认值照设计规范', () => {
    expect(DEFAULT_CLAWBOT_CARE).toEqual({
      word: '/',
      reply: null,
      ten: { enabled: true, at: 8 },
      nudge: { enabled: true },
    })
    expect(CLAWBOT_DEFAULT_REPLY).toBe('收到，接着给你发提醒')
    expect(CLAWBOT_TEN_DEFAULT_TEXT).toBe(
      '连着 {几条} 条没回了，回我一个「{刷新用的话}」，就能接着收提醒',
    )
    expect(CLAWBOT_NUDGE_DEFAULT_TEXT).toBe(
      '快一天没说话了，回我一个「{刷新用的话}」，就能接着收提醒',
    )
  })

  it('刷新用的话 1-20 字、不能换行、拦词；回什么 1-40 字', () => {
    expect(validateClawbotWord('/')).toBeNull()
    expect(validateClawbotWord('  在  ')).toBeNull()
    expect(validateClawbotWord('a'.repeat(20))).toBeNull()
    expect(validateClawbotWord('a'.repeat(21))).toContain('20')
    expect(validateClawbotWord('   ')).toBe('写一句，不能空着')
    expect(validateClawbotWord('a\nb')).toContain('换行')
    expect(validateClawbotWord('月经')).toContain('换个说法吧')
    expect(validateClawbotWord('月 经')).toContain('换个说法吧')

    expect(validateClawbotReply('收到')).toBeNull()
    expect(validateClawbotReply('a'.repeat(40))).toBeNull()
    expect(validateClawbotReply('a'.repeat(41))).toContain('40')
    expect(validateClawbotReply('')).toBe('写一句，不能空着')
    expect(validateClawbotReply('姨妈')).toContain('换个说法吧')
    expect(validateClawbotReply('a\nb')).toContain('换行')
  })

  it('提醒的话最多 40 字、不能换行、拦词；空着算用默认', () => {
    expect(validateClawbotCareText('')).toBeNull()
    expect(validateClawbotCareText('a'.repeat(40))).toBeNull()
    expect(validateClawbotCareText('a'.repeat(41))).toContain('40')
    expect(validateClawbotCareText('a\nb')).toContain('换行')
    expect(validateClawbotCareText('排卵')).toContain('换个说法吧')
  })

  it('大括号只换认得的，换完再拦一遍', () => {
    expect(
      renderClawbotTenText(undefined, '在', 9),
    ).toBe('连着 9 条没回了，回我一个「在」，就能接着收提醒')
    expect(
      renderClawbotNudgeText(undefined, '在'),
    ).toBe('快一天没说话了，回我一个「在」，就能接着收提醒')
    // nudge 里不认 {几条}
    expect(renderClawbotNudgeText('还有 {几条} 条，{其他}', '在')).toBe(
      '还有 {几条} 条，{其他}',
    )
    expect(renderClawbotTenText('{几条} 条 {刷新用的话}', '在', 8)).toBe(
      '8 条 在',
    )
  })

  it('刷新用的话里有 $&、$$、{几条} 也只换一遍，换进去的字不再被换第二次', () => {
    const ten = (word: string): string =>
      renderClawbotTenText(undefined, word, 8)
    const nudge = (word: string): string =>
      renderClawbotNudgeText(undefined, word)
    for (const word of ['$&', '$$', '$`', "$'", '{几条}']) {
      expect(ten(word)).toBe(
        `连着 8 条没回了，回我一个「${word}」，就能接着收提醒`,
      )
      expect(nudge(word)).toBe(
        `快一天没说话了，回我一个「${word}」，就能接着收提醒`,
      )
    }
    expect(
      renderClawbotTenText('{几条} 条，回「{刷新用的话}」', '{几条}', 9),
    ).toBe('9 条，回「{几条}」')
  })

  it('换成真内容以后仍拦词', () => {
    const care = {
      ...DEFAULT_CLAWBOT_CARE,
      word: '经',
      nudge: { enabled: true, text: '月{刷新用的话}来了' },
    }
    expect(validateClawbotCare(care)).toContain('换个说法吧')
    expect(
      validateClawbotCare({
        ...DEFAULT_CLAWBOT_CARE,
        word: '月',
        ten: { enabled: true, at: 8, text: '{刷新用的话}经' },
      }),
    ).toContain('换个说法吧')
  })

  it('整组校验和整理：去掉空格，默认文字存成没写过', () => {
    const normalize = normalizeClawbotCare({
      word: '  在  ',
      reply: '  收到  ',
      ten: { enabled: false, at: 9, text: ` ${CLAWBOT_TEN_DEFAULT_TEXT} ` },
      nudge: { enabled: true, text: '  自定义  ' },
    })
    expect(normalize).toEqual({
      word: '在',
      reply: '收到',
      ten: { enabled: false, at: 9 },
      nudge: { enabled: true, text: '自定义' },
    })
    expect(validateClawbotCare(normalize)).toBeNull()
    expect(validateClawbotCare({ ...DEFAULT_CLAWBOT_CARE, ten: { enabled: true, at: 7 as never } })).toContain('8')
  })
})
