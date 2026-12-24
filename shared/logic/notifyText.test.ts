import { describe, expect, it } from 'vitest'
import {
  NOTIFY_BANNED_MESSAGE,
  NOTIFY_BANNED_WORDS,
  NOTIFY_TEXT_KEYS,
  NOTIFY_TEXT_MAX_LENGTH,
  NOTIFY_TEXT_META,
  NOTIFY_TEXT_PREFIX,
  findBannedWord,
  normalizeNotifyText,
  notifyMessageSample,
  notifyTextSample,
  parseNotifyTextValue,
  renderNotifyText,
  resolveNotifyText,
  validateNotifyText,
} from './notifyText.ts'

describe('提醒文字的默认值和说明', () => {
  it('固定开头、上限 40、五条默认文字一字不差', () => {
    expect(NOTIFY_TEXT_PREFIX).toBe('【小日子】')
    expect(NOTIFY_TEXT_MAX_LENGTH).toBe(40)
    expect(NOTIFY_TEXT_KEYS).toEqual([
      'summary',
      'habit',
      'deadline',
      'itemReminder',
      'period',
    ])
    expect(NOTIFY_TEXT_META.summary.defaultText).toBe('今天：{今天的安排}')
    expect(NOTIFY_TEXT_META.habit.defaultText).toBe(
      '🌙 还有 {几个} 个习惯未打卡：{习惯}',
    )
    expect(NOTIFY_TEXT_META.deadline.defaultText).toBe('📌 {几天后}截止：{名字}')
    expect(NOTIFY_TEXT_META.itemReminder.defaultText).toBe(
      '⏰ {多久}后：{名字} {地点}',
    )
    expect(NOTIFY_TEXT_META.period.defaultText).toBe(
      '🌸 特殊日子预计 {几天}后到来',
    )
  })

  it('可插入的名字和原型一致', () => {
    expect(NOTIFY_TEXT_META.summary.fields).toEqual(['今天的安排'])
    expect(NOTIFY_TEXT_META.habit.fields).toEqual(['几个', '习惯'])
    expect(NOTIFY_TEXT_META.deadline.fields).toEqual(['几天后', '名字'])
    expect(NOTIFY_TEXT_META.itemReminder.fields).toEqual(['多久', '名字', '地点'])
    expect(NOTIFY_TEXT_META.period.fields).toEqual(['几天'])
  })
})

describe('整理文字', () => {
  it('去掉换行和首尾空白，内部空格保留', () => {
    expect(normalizeNotifyText('  你好 世界  ')).toBe('你好 世界')
    expect(normalizeNotifyText('第一行\n第二行\r\n第三行')).toBe(
      '第一行第二行第三行',
    )
    expect(normalizeNotifyText('  \n \t ')).toBe('')
  })

  it('空的或和默认文字一样都当作没写过', () => {
    expect(resolveNotifyText('summary', '')).toBeUndefined()
    expect(resolveNotifyText('summary', '   ')).toBeUndefined()
    expect(
      resolveNotifyText('summary', ' 今天：{今天的安排} '),
    ).toBeUndefined()
    expect(resolveNotifyText('summary', '今天：{今天的安排}！')).toBe(
      '今天：{今天的安排}！',
    )
    expect(resolveNotifyText('habit', ' \n ')).toBeUndefined()
  })
})

describe('拦词', () => {
  it('六个词每个都拦，五条提醒都使用同一份规则', () => {
    for (const word of NOTIFY_BANNED_WORDS) {
      expect(findBannedWord(`今天${word}`)).toBe(word)
      expect(validateNotifyText(`今天${word}`)).toBe(NOTIFY_BANNED_MESSAGE)
    }
    for (const key of NOTIFY_TEXT_KEYS) {
      expect(parseNotifyTextValue(key, '姨妈')).toBeUndefined()
    }
  })

  it('空格、全角、零宽字符拆开也能拦住', () => {
    expect(findBannedWord('月 经')).toBe('月经')
    expect(findBannedWord('月\u200b经')).toBe('月经')
    expect(findBannedWord('经\u200d期')).toBe('经期')
    expect(findBannedWord('月\u3000经')).toBe('月经')
    expect(findBannedWord('生\u00ad理期')).toBe('生理期')
    expect(findBannedWord('Ｍｅｉ')).toBeNull()
    expect(validateNotifyText('月 经')).toBe(NOTIFY_BANNED_MESSAGE)
  })

  it('方向控制、不可见格式字符、变体选择符拆开也能拦住', () => {
    const broken = [
      '\u200e',
      '\u200f',
      '\u202a',
      '\u2061',
      '\u2066',
      '\u034f',
      '\ufe0f',
      '\u180e',
      '\u00ad',
      '\u2060',
      '\ufeff',
    ]
    for (const ch of broken) {
      expect(findBannedWord(`月${ch}经`), JSON.stringify(ch)).toBe('月经')
      expect(validateNotifyText(`月${ch}经`), JSON.stringify(ch)).toBe(
        NOTIFY_BANNED_MESSAGE,
      )
    }
    expect(findBannedWord('生\u034f理\u2066期')).toBe('生理期')
  })

  it('普通表情（含 FE0F 和 200D）能通过校验，保存时原样保留', () => {
    const family = '👨‍👩‍👧‍👦'
    const heart = '❤️'
    for (const text of ['🌙 还有 2 个', family, heart, '🌟']) {
      expect(validateNotifyText(text)).toBeNull()
      expect(resolveNotifyText('summary', text)).toBe(text)
    }
    expect(findBannedWord(family)).toBeNull()
    expect(findBannedWord(heart)).toBeNull()
  })

  it('普通文字不误伤', () => {
    expect(findBannedWord('今天：{今天的安排}')).toBeNull()
    expect(validateNotifyText('今天：{今天的安排}')).toBeNull()
  })
})

describe('校验长度和换行', () => {
  it('刚好 40 可以，41 不行；固定开头不算在内', () => {
    expect('a'.repeat(40).length).toBe(40)
    expect(validateNotifyText('a'.repeat(40))).toBeNull()
    expect(validateNotifyText('a'.repeat(41))).toMatch(/40/)
    expect(NOTIFY_TEXT_PREFIX).toBe('【小日子】')
  })

  it('含换行不行', () => {
    expect(validateNotifyText('第一行\n第二行')).toBe('提醒文字不能换行')
    expect(validateNotifyText('第一行\r第二行')).toBe('提醒文字不能换行')
    expect(parseNotifyTextValue('summary', '第一行\n第二行')).toBeUndefined()
  })

  it('读取时超长、拦词都当没写过', () => {
    expect(parseNotifyTextValue('habit', 'a'.repeat(41))).toBeUndefined()
    expect(parseNotifyTextValue('habit', 123)).toBeUndefined()
    expect(parseNotifyTextValue('habit', '  新文字  ')).toBe('新文字')
    expect(parseNotifyTextValue('habit', ' x ')).toBe('x')
  })
})

describe('换成真内容', () => {
  it('替换认识的字段，不认识的大括号原样留着', () => {
    expect(
      renderNotifyText('今天：{今天的安排}，{不认识}，{}', {
        今天的安排: '2 节课',
      }),
    ).toBe('今天：2 节课，{不认识}，{}')
  })

  it('换进去的内容里带大括号，不再换第二次', () => {
    expect(
      renderNotifyText('{甲}和{乙}', {
        甲: '{乙}',
        乙: '真的乙',
      }),
    ).toBe('{乙}和真的乙')
  })

  it('同名大括号出现多次都换掉', () => {
    expect(
      renderNotifyText('{名字}-{名字}', { 名字: '高数作业' }),
    ).toBe('高数作业-高数作业')
  })

  it('示例里的天数说法和默认文案', () => {
    expect(notifyTextSample('deadline', { deadlineDays: 1 })).toBe(
      '📌 明天截止：高数作业',
    )
    expect(notifyTextSample('deadline', { deadlineDays: 3 })).toBe(
      '📌 3 天后截止：高数作业',
    )
    expect(notifyTextSample('period', { periodDays: 2 })).toBe(
      '🌸 特殊日子预计 2 天后到来',
    )
    expect(notifyMessageSample('period', { periodDays: 2 })).toBe(
      '【小日子】🌸 特殊日子预计 2 天后到来',
    )
    expect(notifyTextSample('summary')).toBe(
      '今天：2 节课 · 1 个截止 · 3 个习惯待打卡',
    )
    expect(notifyTextSample('habit')).toBe(
      '🌙 还有 2 个习惯未打卡：背单词、刷题',
    )
    expect(notifyTextSample('itemReminder')).toBe(
      '⏰ 15 分钟后：大学英语 @B205',
    )
  })

  it('示例可以用自己写的文字，空的或默认就当默认', () => {
    expect(
      notifyTextSample('deadline', { deadlineDays: 3, text: '快交{名字}啦' }),
    ).toBe('快交高数作业啦')
    expect(notifyTextSample('deadline', { text: '   ' })).toBe(
      '📌 明天截止：高数作业',
    )
    expect(
      notifyTextSample('deadline', { text: '  📌 {几天后}截止：{名字} ' }),
    ).toBe('📌 明天截止：高数作业')
  })
})
