import { describe, expect, it, vi } from 'vitest'
import {
  NOTIFY_BANNED_MESSAGE,
  NOTIFY_BANNED_WORDS,
  NOTIFY_NOTE_TOKEN,
  NOTIFY_TEXT_KEYS,
  NOTIFY_TEXT_MAX_LENGTH,
  NOTIFY_TEXT_META,
  NOTIFY_TEXT_PREFIX,
  clampNotifyTextLength,
  clampNotifyTextEdit,
  deleteNotifyTokenAt,
  notifyTokenDeletionRange,
  resolveNotifyTokenSelection,
  findBannedWord,
  normalizeNotifyText,
  notifyMessageSample,
  notifyTextLength,
  notifyTextSample,
  parseNotifyTextEntry,
  parseNotifyTextValue,
  renderNotifyText,
  renderNotifyTextWithNote,
  resolveNotifyTextEntry,
  resolveNotifyText,
  validateNotifyText,
} from './notifyText.ts'

describe('提醒文字的默认值和说明', () => {
  it('固定开头、上限 40、六条默认文字一字不差（开头在文字里）', () => {
    expect(NOTIFY_TEXT_PREFIX).toBe('【小日子】')
    expect(NOTIFY_TEXT_MAX_LENGTH).toBe(40)
    expect(NOTIFY_TEXT_KEYS).toEqual([
      'summary',
      'habit',
      'deadline',
      'itemReminder',
      'course',
      'period',
    ])
    expect(NOTIFY_TEXT_META.summary.defaultText).toBe(
      '【小日子】今天：{今天的安排}',
    )
    expect(NOTIFY_TEXT_META.habit.defaultText).toBe(
      '【小日子】🌙 还有 {几个} 个习惯未打卡：{习惯}',
    )
    expect(NOTIFY_TEXT_META.deadline.defaultText).toBe(
      '【小日子】📌 {几天后}截止：{名字}{备注}',
    )
    expect(NOTIFY_TEXT_META.itemReminder.defaultText).toBe(
      '【小日子】⏰ {多久}后：{名字}{备注}',
    )
    expect(NOTIFY_TEXT_META.course.defaultText).toBe(
      '【小日子】⏰ {多久}后：{名字} {地点}',
    )
    expect(NOTIFY_TEXT_META.period.defaultText).toBe(
      '【小日子】🌸 特殊日子预计 {几天}后到来',
    )
  })

  it('可插入的名字和原型一致', () => {
    expect(NOTIFY_TEXT_META.summary.fields).toEqual(['今天的安排'])
    expect(NOTIFY_TEXT_META.habit.fields).toEqual(['几个', '习惯'])
    expect(NOTIFY_TEXT_META.deadline.fields).toEqual(['几天后', '名字', '备注'])
    expect(NOTIFY_TEXT_META.itemReminder.fields).toEqual(['多久', '名字', '备注'])
    expect(NOTIFY_TEXT_META.course.fields).toEqual(['多久', '名字', '地点'])
    expect(NOTIFY_TEXT_META.period.fields).toEqual(['几天'])
  })
})

describe('整理文字', () => {
  it('保留换行，每一行去掉头尾空白，内部空格保留', () => {
    expect(normalizeNotifyText('  你好 世界  ')).toBe('你好 世界')
    expect(normalizeNotifyText('第一行\n第二行\r\n第三行')).toBe(
      '第一行\n第二行\n第三行',
    )
    expect(normalizeNotifyText(' 甲 \n\n\n 乙 \n \n丙\n\n')).toBe(
      '甲\n\n乙\n\n丙',
    )
    expect(normalizeNotifyText('甲\r乙\u2028丙\u2029丁')).toBe(
      '甲\n乙\n丙\n丁',
    )
    expect(normalizeNotifyText('甲\n\n\n\n乙')).toBe('甲\n\n乙')
    expect(normalizeNotifyText('\n\n甲\n\n')).toBe('甲')
    expect(normalizeNotifyText('  \n \t ')).toBe('')
  })

  it('空的或和默认文字一样都当作没写过', () => {
    expect(resolveNotifyText('summary', '')).toBeUndefined()
    expect(resolveNotifyText('summary', '   ')).toBeUndefined()
    expect(
      resolveNotifyText('summary', ' 【小日子】今天：{今天的安排} '),
    ).toBeUndefined()
    expect(resolveNotifyText('summary', '【小日子】今天：{今天的安排}！')).toBe(
      '【小日子】今天：{今天的安排}！',
    )
    expect(resolveNotifyText('habit', ' \n ')).toBeUndefined()
  })

  it('整框清空用回默认（带开头）；删掉开头直接存就不带', () => {
    expect(resolveNotifyTextEntry('summary', '   ')).toEqual({})
    expect(resolveNotifyTextEntry('summary', '今天：{今天的安排}')).toEqual({
      text: '今天：{今天的安排}',
    })
    expect(resolveNotifyTextEntry('summary', '【小日子】今天：{今天的安排}')).toEqual(
      {},
    )
    expect(
      resolveNotifyTextEntry('summary', '今天：{今天的安排}', {
        writeFull: true,
      }),
    ).toEqual({ text: '今天：{今天的安排}', full: true })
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

describe('校验长度和行数', () => {
  it('刚好 40 可以，41 不行；固定开头不算在内', () => {
    expect('a'.repeat(40).length).toBe(40)
    expect(validateNotifyText('a'.repeat(40))).toBeNull()
    expect(validateNotifyText('a'.repeat(41))).toMatch(/40/)
    expect(NOTIFY_TEXT_PREFIX).toBe('【小日子】')
  })

  it('五条提醒都可以换行；最多 5 行，空行也算；换行和 {备注} 不算字数', () => {
    for (const key of NOTIFY_TEXT_KEYS) {
      expect(validateNotifyText('第一行\n第二行'), key).toBeNull()
      expect(validateNotifyText('一\n二\n三\n四\n五'), key).toBeNull()
      expect(validateNotifyText('一\n二\n三\n四\n五\n六'), key).toBe(
        '最多 5 行',
      )
      expect(validateNotifyText('一\n二\n三\n四\n'), key).toBeNull()
      expect(validateNotifyText('一\n\n二\n\n三'), key).toBeNull()
      expect(validateNotifyText('一\n二\n三\n四\n\n'), key).toBe('最多 5 行')
      expect(validateNotifyText('第一行\r第二行\u2028第三行\u2029第四行'), key).toBeNull()
      expect(
        resolveNotifyText(key, ' 第一行 \n\n\n第二行 \n '),
        key,
      ).toBe('第一行\n\n第二行')
    }
    expect(
      validateNotifyText(`${'a'.repeat(40)}\n\n\n\n${NOTIFY_NOTE_TOKEN}`),
    ).toBeNull()
    expect(
      validateNotifyText(`${'a'.repeat(40)}\n\n\n\n\n${NOTIFY_NOTE_TOKEN}`),
    ).toBe('最多 5 行')
    expect(validateNotifyText(`a\n${'b'.repeat(40)}`)).toBe(
      '提醒文字最多 40 个字',
    )
    expect(validateNotifyText('a'.repeat(41))).toMatch(/40/)
    expect(validateNotifyText('a\nb\nc\nd\ne\n'.slice(0, -1))).toBeNull()
    expect(validateNotifyText('第一行\n第二行')).toBeNull()
    expect(parseNotifyTextValue('summary', '第一行\n第二行')).toBe(
      '【小日子】第一行\n第二行',
    )
    expect(resolveNotifyText('summary', '\n \n')).toBeUndefined()
  })

  it('读取时超长、拦词都当没写过', () => {
    expect(parseNotifyTextValue('habit', 'a'.repeat(41))).toBeUndefined()
    expect(parseNotifyTextValue('habit', 123)).toBeUndefined()
    expect(parseNotifyTextValue('habit', '  新文字  ')).toBe('【小日子】新文字')
    expect(parseNotifyTextValue('habit', ' x ')).toBe('【小日子】x')
  })

  it('拦词拆在两行、夹空行、夹零宽字符也能拦住', () => {
    expect(findBannedWord('月\n经')).toBe('月经')
    expect(findBannedWord('月\n\n经')).toBe('月经')
    expect(findBannedWord('月\u200b\n经')).toBe('月经')
    expect(validateNotifyText('今\n天\n月\n经')).toBe(NOTIFY_BANNED_MESSAGE)
    expect(parseNotifyTextValue('summary', '月\n\n经')).toBeUndefined()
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
      '【小日子】📌 明天截止：高数作业\n写完第三章习题',
    )
    expect(notifyTextSample('deadline', { deadlineDays: 3 })).toBe(
      '【小日子】📌 3 天后截止：高数作业\n写完第三章习题',
    )
    expect(notifyTextSample('period', { periodDays: 2 })).toBe(
      '【小日子】🌸 特殊日子预计 2 天后到来',
    )
    expect(notifyMessageSample('period', { periodDays: 2 })).toBe(
      '【小日子】🌸 特殊日子预计 2 天后到来',
    )
    expect(notifyTextSample('summary')).toBe(
      '【小日子】今天：2 节课 · 1 个截止 · 3 个习惯待打卡',
    )
    expect(notifyTextSample('habit')).toBe(
      '【小日子】🌙 还有 2 个习惯未打卡：背单词、刷题',
    )
    expect(notifyTextSample('itemReminder')).toBe(
      '【小日子】⏰ 15 分钟后：交材料\n带身份证和两张照片',
    )
    expect(notifyTextSample('course')).toBe(
      '【小日子】⏰ 15 分钟后：大学英语 @B205',
    )
  })

  it('示例可以用自己写的文字，空的或默认就当默认', () => {
    expect(
      notifyTextSample('deadline', { deadlineDays: 3, text: '快交{名字}啦' }),
    ).toBe('快交高数作业啦')
    expect(notifyTextSample('deadline', { text: '   ' })).toBe(
      '【小日子】📌 明天截止：高数作业\n写完第三章习题',
    )
    expect(
      notifyTextSample('deadline', { text: '  📌 {几天后}截止：{名字} ' }),
    ).toBe('📌 明天截止：高数作业')
  })
})

describe('备注 {备注}', () => {
  it('默认文字把 {备注} 放在最后；没备注时和以前一个字不差', () => {
    const deadline = renderNotifyTextWithNote(
      NOTIFY_TEXT_META.deadline.defaultText,
      { 几天后: '明天', 名字: '高数作业' },
      '写完第三章习题',
    )
    expect(deadline.text).toBe(
      '【小日子】📌 明天截止：高数作业\n写完第三章习题',
    )
    expect(deadline.base).toBe('【小日子】📌 明天截止：高数作业')
    expect(
      renderNotifyTextWithNote(
        NOTIFY_TEXT_META.deadline.defaultText,
        { 几天后: '明天', 名字: '高数作业' },
        '',
      ),
    ).toEqual({
      base: '【小日子】📌 明天截止：高数作业',
      text: '【小日子】📌 明天截止：高数作业',
      noteApplied: false,
    })

    const item = renderNotifyTextWithNote(
      NOTIFY_TEXT_META.itemReminder.defaultText,
      { 多久: '15 分钟', 名字: '大学英语', 地点: '@B205' },
      '带听力耳机',
    )
    expect(item.text).toBe(
      '【小日子】⏰ 15 分钟后：大学英语\n带听力耳机',
    )
    expect(
      renderNotifyTextWithNote(
        NOTIFY_TEXT_META.itemReminder.defaultText,
        { 多久: '15 分钟', 名字: '交材料' },
        ' \n\t ',
      ).text,
    ).toBe('【小日子】⏰ 15 分钟后：交材料')
  })

  it('{备注} 放最前、中间、最后都自己占一行；没备注不留空行不多空格', () => {
    const front = '{备注}{名字}记得交'
    expect(
      renderNotifyTextWithNote(front, { 名字: '高数作业' }, '带草稿纸').text,
    ).toBe('带草稿纸\n高数作业记得交')
    expect(
      renderNotifyTextWithNote(front, { 名字: '高数作业' }, '').text,
    ).toBe('高数作业记得交')

    const middle = '记得{备注}交{名字}'
    expect(
      renderNotifyTextWithNote(middle, { 名字: '高数作业' }, '带草稿纸').text,
    ).toBe('记得\n带草稿纸\n交高数作业')
    expect(
      renderNotifyTextWithNote(middle, { 名字: '高数作业' }, '').text,
    ).toBe('记得交高数作业')

    const spaced = '记得 {备注} 交{名字}'
    expect(
      renderNotifyTextWithNote(spaced, { 名字: '高数作业' }, '带草稿纸').text,
    ).toBe('记得\n带草稿纸\n交高数作业')
    expect(
      renderNotifyTextWithNote(spaced, { 名字: '高数作业' }, '').text,
    ).toBe('记得 交高数作业')

    const end = '记得交{名字}{备注}'
    expect(
      renderNotifyTextWithNote(end, { 名字: '高数作业' }, '带草稿纸').text,
    ).toBe('记得交高数作业\n带草稿纸')
    expect(
      renderNotifyTextWithNote(end, { 名字: '高数作业' }, '').text,
    ).toBe('记得交高数作业')

    const onlyNote = '{备注}'
    expect(
      renderNotifyTextWithNote(onlyNote, {}, '带草稿纸').text,
    ).toBe('带草稿纸')
    expect(renderNotifyTextWithNote(onlyNote, {}, '').text).toBe('')
  })

  it('写了两个 {备注} 只换第一个，后面的去掉；没写 {备注} 就不带备注', () => {
    expect(
      renderNotifyTextWithNote(
        'A{备注}B{备注}C',
        {},
        '带草稿纸',
      ).text,
    ).toBe('A\n带草稿纸\nBC')
    expect(
      renderNotifyTextWithNote(
        'A{备注}B{备注}C',
        {},
        '',
      ).text,
    ).toBe('ABC')
    expect(
      renderNotifyTextWithNote('A{备注}{备注}', {}, '带草稿纸').text,
    ).toBe('A\n带草稿纸')
    expect(
      renderNotifyTextWithNote('{备注}{备注}A', {}, '带草稿纸').text,
    ).toBe('带草稿纸\nA')
    expect(
      renderNotifyTextWithNote('A{名字}', { 名字: '数学' }, '带草稿纸').text,
    ).toBe('A数学')
  })

  it('备注里的大括号不换，换行和连着的空白变一个空格，超过 60 字加省略号', () => {
    expect(
      renderNotifyTextWithNote(
        'A{备注}',
        {},
        '  第一行\n第二行 \t 三   四 {名字}  ',
      ).text,
    ).toBe('A\n第一行 第二行 三 四 {名字}')
    expect(
      renderNotifyTextWithNote('A{备注}', {}, '甲'.repeat(61)).text,
    ).toBe(`A\n${'甲'.repeat(60)}…`)
    expect(
      renderNotifyTextWithNote(
        'A{备注}',
        {},
        `${'乙'.repeat(60)}月经`,
      ).text,
    ).toBe('A')
  })

  it('拦词按备注真正放的位置拼：放最前面和后面拼出拦词只去掉备注', () => {
    const atFront = renderNotifyTextWithNote(
      '{备注}{名字}',
      { 名字: '经' },
      '月',
    )
    expect(atFront.text).toBe('经')
    expect(atFront.base).toBe('经')

    const middle = renderNotifyTextWithNote('月{备注}好', {}, '经')
    expect(middle.text).toBe('月好')
    expect(middle.noteApplied).toBe(false)
  })

  it('40 字上限不算 {备注} 这四个字；输入框和插入用同一个算法', () => {
    expect(notifyTextLength(`【小日子】${'a'.repeat(40)}`)).toBe(40)
    expect(
      validateNotifyText(`【小日子】${'a'.repeat(40)}`),
    ).toBeNull()
    expect(
      validateNotifyText(`【小日子】${'a'.repeat(41)}`),
    ).toMatch(/40/)
    expect(notifyTextLength(`【小日子】【小日子】a`)).toBe(6)
    expect(notifyTextLength(`${'a'.repeat(40)}${NOTIFY_NOTE_TOKEN}`)).toBe(40)
    expect(
      validateNotifyText(`${'a'.repeat(40)}${NOTIFY_NOTE_TOKEN}`),
    ).toBeNull()
    expect(
      validateNotifyText(`${'a'.repeat(41)}${NOTIFY_NOTE_TOKEN}`),
    ).toMatch(/40/)
    expect(
      notifyTextLength(
        `${NOTIFY_NOTE_TOKEN}${'a'.repeat(20)}${NOTIFY_NOTE_TOKEN}`,
      ),
    ).toBe(20)
    expect(clampNotifyTextLength('a'.repeat(41), 40)).toBe('a'.repeat(40))
    expect(
      clampNotifyTextLength(
        `${'a'.repeat(40)}${NOTIFY_NOTE_TOKEN}`,
        40,
      ),
    ).toBe(`${'a'.repeat(40)}${NOTIFY_NOTE_TOKEN}`)
    expect(
      clampNotifyTextLength(
        `${'a'.repeat(41)}${NOTIFY_NOTE_TOKEN}`,
        40,
      ),
    ).toBe('a'.repeat(40))
  })
})

describe('输入框截短：只截新输入的一段', () => {
  it('40 字加 {备注}，光标在中间打「你」：原来的字和 {备注} 一个不少', () => {
    const before = `${'a'.repeat(20)}${'b'.repeat(20)}`
    const previous = `${before}${NOTIFY_NOTE_TOKEN}`
    const next = `${'a'.repeat(20)}你${'b'.repeat(20)}${NOTIFY_NOTE_TOKEN}`
    expect(
      clampNotifyTextEdit(previous, next, {
        maxLength: 40,
        lengthOf: notifyTextLength,
      }),
    ).toEqual({ value: previous, caret: 20 })
  })

  it('39 字加拼音选「张」能写进去，刚好 40 字', () => {
    const previous = `${'a'.repeat(39)}${NOTIFY_NOTE_TOKEN}`
    const next = `${'a'.repeat(39)}张${NOTIFY_NOTE_TOKEN}`
    expect(
      clampNotifyTextEdit(previous, next, {
        maxLength: 40,
        lengthOf: notifyTextLength,
      }),
    ).toEqual({ value: next, caret: 40 })
  })

  it('粘贴 39 字加一个表情：表情不切成半个，只留放得下的字', () => {
    const previous = ''
    const next = `${'a'.repeat(39)}😀`
    expect(
      clampNotifyTextEdit(previous, next, {
        maxLength: 40,
        lengthOf: notifyTextLength,
      }),
    ).toEqual({ value: 'a'.repeat(39), caret: 39 })
    const fits = `${'a'.repeat(38)}😀`
    expect(
      clampNotifyTextEdit('', fits, {
        maxLength: 40,
        lengthOf: notifyTextLength,
      }),
    ).toEqual({ value: fits, caret: fits.length })
    // 本来就放不下的表情不会留下半个代理对。
    const half = clampNotifyTextEdit('', 'a'.repeat(39) + '😀', {
      maxLength: 40,
      lengthOf: notifyTextLength,
    })
    expect(half.value).toBe('a'.repeat(39))
    expect(half.value).not.toMatch(/[\uD800-\uDFFF]$/)
  })

  it('粘贴到一半满：只截粘进来的那段，后面的原来的字不动，光标停在新内容后', () => {
    const previous = `${'a'.repeat(10)}${'b'.repeat(10)}`
    const next = `${'a'.repeat(10)}${'c'.repeat(30)}${'b'.repeat(10)}`
    expect(
      clampNotifyTextEdit(previous, next, {
        maxLength: 40,
        lengthOf: notifyTextLength,
      }),
    ).toEqual({
      value: `${'a'.repeat(10)}${'c'.repeat(20)}${'b'.repeat(10)}`,
      caret: 30,
    })
  })

  it('不会把已有的 {备注} 从末尾切掉，也不会切开表情', () => {
    const previous = `${'a'.repeat(40)}${NOTIFY_NOTE_TOKEN}`
    const next = `${'a'.repeat(20)}x${'a'.repeat(20)}${NOTIFY_NOTE_TOKEN}`
    expect(
      clampNotifyTextEdit(previous, next, {
        maxLength: 40,
        lengthOf: notifyTextLength,
      }),
    ).toEqual({ value: previous, caret: 20 })
    const emojiPrev = `${'a'.repeat(38)}${NOTIFY_NOTE_TOKEN}`
    const emojiNext = `${'a'.repeat(38)}😀${NOTIFY_NOTE_TOKEN}`
    expect(
      clampNotifyTextEdit(emojiPrev, emojiNext, {
        maxLength: 40,
        lengthOf: notifyTextLength,
      }),
    ).toEqual({ value: emojiNext, caret: 40 })
    expect(clampNotifyTextLength(`${'a'.repeat(38)}😀`, 39)).toBe(
      'a'.repeat(38),
    )
  })
})

describe('输入框里认得的记号：光标、选中和删除', () => {
  const tokens = ['{名字}', '{备注}']
  const line = 'ab{名字}cd'

  it('光标落在记号里插入位置挪到记号后面；记号前后不动；不认识的大括号当普通字', () => {
    expect(resolveNotifyTokenSelection(line, 3, 3, tokens)).toEqual({
      start: 6,
      end: 6,
    })
    expect(resolveNotifyTokenSelection(line, 4, 4, tokens)).toEqual({
      start: 6,
      end: 6,
    })
    expect(resolveNotifyTokenSelection(line, 2, 2, tokens)).toEqual({
      start: 2,
      end: 2,
    })
    expect(resolveNotifyTokenSelection(line, 6, 6, tokens)).toEqual({
      start: 6,
      end: 6,
    })
    const unknown = 'ab{自定}cd'
    expect(resolveNotifyTokenSelection(unknown, 4, 4, tokens)).toEqual({
      start: 4,
      end: 4,
    })
  })

  it('选中一段切到记号一半，把整个记号算进去', () => {
    expect(resolveNotifyTokenSelection(line, 1, 4, tokens)).toEqual({
      start: 1,
      end: 6,
    })
    expect(resolveNotifyTokenSelection(line, 4, 7, tokens)).toEqual({
      start: 2,
      end: 7,
    })
    expect(resolveNotifyTokenSelection(line, 3, 5, tokens)).toEqual({
      start: 2,
      end: 6,
    })
    expect(resolveNotifyTokenSelection(line, 2, 6, tokens)).toEqual({
      start: 2,
      end: 6,
    })
    expect(resolveNotifyTokenSelection(line, 1, 7, tokens)).toEqual({
      start: 1,
      end: 7,
    })
  })

  it('删除键碰到记号：向后删在内部或紧贴后面，向前删在内部或紧贴前面', () => {
    expect(notifyTokenDeletionRange(line, 3, 'backward', tokens)).toEqual({
      start: 2,
      end: 6,
      token: '{名字}',
    })
    expect(notifyTokenDeletionRange(line, 6, 'backward', tokens)).toEqual({
      start: 2,
      end: 6,
      token: '{名字}',
    })
    expect(notifyTokenDeletionRange(line, 2, 'backward', tokens)).toBeNull()
    expect(notifyTokenDeletionRange(line, 2, 'forward', tokens)).toEqual({
      start: 2,
      end: 6,
      token: '{名字}',
    })
    expect(notifyTokenDeletionRange(line, 3, 'forward', tokens)).toEqual({
      start: 2,
      end: 6,
      token: '{名字}',
    })
    expect(notifyTokenDeletionRange(line, 6, 'forward', tokens)).toBeNull()
    expect(notifyTokenDeletionRange('ab{自定}cd', 4, 'backward', tokens)).toBeNull()
    expect(deleteNotifyTokenAt(line, 6, 'backward', tokens)).toMatchObject({
      value: 'abcd',
      caret: 2,
    })
    expect(deleteNotifyTokenAt(line, 2, 'forward', tokens)).toMatchObject({
      value: 'abcd',
      caret: 2,
    })
  })

  it('在记号里打字、粘贴、换行都放到记号后面，光标跟过去', () => {
    const prev = '记得{名字}交'
    expect(
      clampNotifyTextEdit(prev, '记得{名你字}交', {
        maxLength: 40,
        tokens,
        selectionBefore: { start: 4, end: 4 },
      }),
    ).toEqual({ value: '记得{名字}你交', caret: 7 })
    expect(
      clampNotifyTextEdit(prev, '记得{名你字}交', {
        maxLength: 40,
        tokens,
      }),
    ).toEqual({ value: '记得{名字}你交', caret: 7 })
    // 插入的字符和记号里已有的字一样、甚至像括号，也不能把记号弄坏。
    expect(
      clampNotifyTextEdit('a{名字}b', 'a{}名字}b', {
        maxLength: 40,
        tokens,
        selectionBefore: { start: 2, end: 2 },
      }),
    ).toEqual({ value: 'a{名字}}b', caret: 6 })
    expect(
      clampNotifyTextEdit(prev, '记得{名字}\n交', {
        maxLength: 40,
        tokens,
        selectionBefore: { start: 4, end: 4 },
      }),
    ).toEqual({ value: '记得{名字}\n交', caret: 7 })
  })

  it('选中一段切到记号一半再替换，把整个记号一起换掉', () => {
    expect(
      clampNotifyTextEdit('记得{名字}交', '记得你字}交', {
        maxLength: 40,
        tokens,
        selectionBefore: { start: 2, end: 4 },
      }),
    ).toEqual({ value: '记得你交', caret: 3 })
  })

  it('删除碰到记号一次删掉整个记号，光标停在原处', () => {
    expect(
      clampNotifyTextEdit(line, 'ab{名}cd', {
        maxLength: 40,
        tokens,
      }),
    ).toEqual({ value: 'abcd', caret: 2 })
    expect(
      clampNotifyTextEdit(line, 'ab{名字cd', {
        maxLength: 40,
        tokens,
      }),
    ).toEqual({ value: 'abcd', caret: 2 })
  })

  it('只认这个输入框认得的记号，别的括号当普通字', () => {
    expect(
      clampNotifyTextEdit('{自定}', '{你自定}', {
        maxLength: 40,
        tokens: ['{名字}'],
        selectionBefore: { start: 1, end: 1 },
      }),
    ).toEqual({ value: '{你自定}', caret: 2 })
  })
})

describe('旧浏览器没有 Intl.Segmenter', () => {
  it('删掉 Segmenter 后再载入也能用，表情按一个算、不切成半个', async () => {
    const intl = Intl as unknown as { Segmenter?: unknown }
    const original = intl.Segmenter
    delete intl.Segmenter
    vi.resetModules()
    try {
      const mod = await import('./notifyText.ts')
      expect(mod.NOTIFY_TEXT_MAX_LENGTH).toBe(40)
      expect(mod.notifyTextLength('你好')).toBe(2)
      expect(mod.validateNotifyText('你好')).toBeNull()
      expect(mod.resolveNotifyText('summary', ' 新文字 ')).toBe('新文字')
      // 旧手机没有分段器时，备用的分段也不能把表情拆开。
      const family = '👨‍👩‍👧‍👦'
      const heart = '❤️'
      const flag = '🇨🇳'
      const skin = '👍🏽'
      expect(mod.fitNote(`${'甲'.repeat(60)}乙`)).toBe(
        `${'甲'.repeat(60)}…`,
      )
      expect(mod.fitNote(family.repeat(61))).toBe(`${family.repeat(60)}…`)
      expect(mod.fitNote(heart.repeat(61))).toBe(`${heart.repeat(60)}…`)
      expect(mod.fitNote(flag.repeat(61))).toBe(`${flag.repeat(60)}…`)
      expect(mod.fitNote(skin.repeat(61))).toBe(`${skin.repeat(60)}…`)
      expect(mod.fitNote(`${family.repeat(59)}${'甲'.repeat(10)}`)).toBe(
        `${family.repeat(59)}甲…`,
      )
    } finally {
      intl.Segmenter = original
      vi.resetModules()
    }
  })
})

describe('以前改过的文字和 noNote 记号', () => {
  it('没有 noNote 也没有 {备注} 的旧文字读出来自动在末尾补 {备注}', () => {
    expect(
      parseNotifyTextEntry('deadline', '记得{几天后}要交：{名字}'),
    ).toEqual({ text: '【小日子】记得{几天后}要交：{名字}{备注}' })
    expect(
      parseNotifyTextEntry('itemReminder', '提醒：{多久}后要做{名字}'),
    ).toEqual({ text: '【小日子】提醒：{多久}后要做{名字}{备注}' })
    expect(
      parseNotifyTextValue('deadline', '记得{几天后}要交：{名字}'),
    ).toBe('【小日子】记得{几天后}要交：{名字}{备注}')
    // 以前写满 40 字的也补得上、读得出来。
    expect(
      parseNotifyTextEntry('deadline', 'a'.repeat(40)),
    ).toEqual({ text: `【小日子】${'a'.repeat(40)}{备注}` })
    // 带 full 记号说明是完整文字：删掉开头也不会补回来。
    expect(
      parseNotifyTextEntry('deadline', '记得{几天后}要交：{名字}', undefined, true),
    ).toEqual({ text: '记得{几天后}要交：{名字}{备注}', full: true })
    expect(
      parseNotifyTextEntry(
        'summary',
        '今天：{今天的安排}',
        undefined,
        true,
      ),
    ).toEqual({ text: '今天：{今天的安排}', full: true })
    expect(
      parseNotifyTextEntry(
        'summary',
        '【小日子】今天：{今天的安排}',
        undefined,
        true,
      ),
    ).toEqual({})
  })

  it('补上以后正好等于新默认的，当作没改过；旧默认也自动补上', () => {
    expect(
      parseNotifyTextEntry('deadline', '📌 {几天后}截止：{名字}'),
    ).toEqual({})
    expect(
      parseNotifyTextEntry('itemReminder', '⏰ {多久}后：{名字} {地点}'),
    ).toEqual({})
    expect(
      parseNotifyTextEntry(
        'deadline',
        '📌 {几天后}截止：{名字}{备注}',
      ),
    ).toEqual({})
    expect(
      parseNotifyTextEntry(
        'itemReminder',
        '⏰ {多久}后：{名字} {地点}{备注}',
      ),
    ).toEqual({})
  })

  it('带 noNote 记号的文字不再自动补 {备注}；已经带 {备注} 的照旧', () => {
    expect(
      parseNotifyTextEntry(
        'deadline',
        '记得{几天后}要交：{名字}',
        true,
      ),
    ).toEqual({ text: '【小日子】记得{几天后}要交：{名字}', noNote: true })
    expect(
      parseNotifyTextEntry(
        'deadline',
        '记得{几天后}要交：{名字}{备注}',
        true,
      ),
    ).toEqual({ text: '【小日子】记得{几天后}要交：{名字}{备注}' })
    expect(
      parseNotifyTextEntry('summary', '今天{今天的安排}', true),
    ).toEqual({ text: '【小日子】今天{今天的安排}' })
  })

  it('保存时新版删掉 {备注} 才写 noNote；带 {备注} 或默认不写', () => {
    expect(
      resolveNotifyTextEntry('deadline', '记得{几天后}要交：{名字}', {
        writeNoNote: true,
      }),
    ).toEqual({ text: '记得{几天后}要交：{名字}', noNote: true })
    expect(
      resolveNotifyTextEntry('deadline', '记得{几天后}要交：{名字}'),
    ).toEqual({ text: '记得{几天后}要交：{名字}' })
    expect(
      resolveNotifyTextEntry('deadline', '记得{几天后}要交：{名字}{备注}', {
        writeNoNote: true,
      }),
    ).toEqual({ text: '记得{几天后}要交：{名字}{备注}' })
    expect(
      resolveNotifyTextEntry(
        'deadline',
        '【小日子】📌 {几天后}截止：{名字}{备注}',
        { writeNoNote: true },
      ),
    ).toEqual({})
    expect(
      resolveNotifyTextEntry('summary', '新的汇总', { writeNoNote: true }),
    ).toEqual({ text: '新的汇总' })
  })

  it('保存和读取都只留第一个 {备注}', () => {
    expect(
      resolveNotifyTextEntry('deadline', 'A{备注}B{备注}C', {
        writeNoNote: true,
      }),
    ).toEqual({ text: 'A{备注}BC' })
    expect(
      parseNotifyTextEntry('deadline', 'A{备注}B{备注}C'),
    ).toEqual({ text: '【小日子】A{备注}BC' })
  })

  it('示例跟着 {备注} 的位置换行；删掉后没有第二行；写两个也只换一次', () => {
    expect(
      notifyTextSample('deadline', { text: '{备注}{几天后}交{名字}' }),
    ).toBe('写完第三章习题\n明天交高数作业')
    expect(
      notifyTextSample('deadline', { text: '{几天后}交{名字}{备注}' }),
    ).toBe('明天交高数作业\n写完第三章习题')
    expect(
      notifyTextSample('deadline', { text: '{几天后}交{名字}' }),
    ).toBe('明天交高数作业')
    expect(
      notifyTextSample('deadline', {
        text: '{几天后}交{名字}{备注}{备注}',
      }),
    ).toBe('明天交高数作业\n写完第三章习题')
    expect(
      notifyTextSample('itemReminder', { text: '{名字}{备注}' }),
    ).toBe('交材料\n带身份证和两张照片')
    expect(
      notifyTextSample('course', { text: '{名字} {地点}' }),
    ).toBe('大学英语 @B205')
  })

  it('多行文字里的 {备注}：在最前、中间、最后，前后有没有换行和空行，逐项对照', () => {
    const vars = { 名字: '高数作业' }
    const note = '带草稿纸'
    const cases: Array<{
      template: string
      withNote: string
      withoutNote: string
    }> = [
      {
        template: '{备注}{名字}',
        withNote: `${note}\n高数作业`,
        withoutNote: '高数作业',
      },
      {
        template: '{备注}\n{名字}',
        withNote: `${note}\n高数作业`,
        withoutNote: '高数作业',
      },
      {
        template: '{备注}\n\n{名字}',
        withNote: `${note}\n\n高数作业`,
        withoutNote: '高数作业',
      },
      {
        template: '记得{备注}交{名字}',
        withNote: `记得\n${note}\n交高数作业`,
        withoutNote: '记得交高数作业',
      },
      {
        template: '记得 {备注} 交{名字}',
        withNote: `记得\n${note}\n交高数作业`,
        withoutNote: '记得 交高数作业',
      },
      {
        template: '记得\n{备注}交{名字}',
        withNote: `记得\n${note}\n交高数作业`,
        withoutNote: '记得\n交高数作业',
      },
      {
        template: '记得{备注}\n交{名字}',
        withNote: `记得\n${note}\n交高数作业`,
        withoutNote: '记得\n交高数作业',
      },
      {
        template: '记得\n{备注}\n交{名字}',
        withNote: `记得\n${note}\n交高数作业`,
        withoutNote: '记得\n交高数作业',
      },
      {
        template: '记得\n\n{备注}交{名字}',
        withNote: `记得\n\n${note}\n交高数作业`,
        withoutNote: '记得\n\n交高数作业',
      },
      {
        template: '记得\n\n{备注}\n\n交{名字}',
        withNote: `记得\n\n${note}\n\n交高数作业`,
        withoutNote: '记得\n\n交高数作业',
      },
      {
        template: '记得交{名字}{备注}',
        withNote: `记得交高数作业\n${note}`,
        withoutNote: '记得交高数作业',
      },
      {
        template: '记得交{名字}\n{备注}',
        withNote: `记得交高数作业\n${note}`,
        withoutNote: '记得交高数作业',
      },
      {
        template: '记得交{名字}\n\n{备注}',
        withNote: `记得交高数作业\n\n${note}`,
        withoutNote: '记得交高数作业',
      },
      {
        template: '{备注}',
        withNote: note,
        withoutNote: '',
      },
    ]
    for (const item of cases) {
      const rendered = renderNotifyTextWithNote(
        item.template,
        vars,
        note,
      )
      expect(rendered.text, item.template).toBe(item.withNote)
      expect(rendered.noteApplied, item.template).toBe(true)
      const removed = renderNotifyTextWithNote(item.template, vars, '')
      expect(removed.text, item.template).toBe(item.withoutNote)
      expect(removed.noteApplied, item.template).toBe(false)
    }
  })

  it('变量换成空内容、只剩空白的行整行去掉；用户自己打的空行照留', () => {
    const template = '{名字}\n{地点}\n{备注}'
    expect(
      renderNotifyTextWithNote(template, { 名字: '高数作业', 地点: '' }, '写在第 3 页')
        .text,
    ).toBe('高数作业\n写在第 3 页')
    expect(
      renderNotifyTextWithNote(template, { 名字: '高数作业', 地点: '' }, '')
        .text,
    ).toBe('高数作业')
    expect(
      renderNotifyText('甲\n\n{地点}\n\n乙', { 地点: '' }),
    ).toBe('甲\n\n乙')
    expect(
      renderNotifyTextWithNote(
        '甲\n\n{备注}\n\n乙',
        {},
        '',
      ).text,
    ).toBe('甲\n\n乙')
  })

  it('日程标题、习惯名里的换行照旧变成空格，不多出行', () => {
    expect(
      renderNotifyTextWithNote(
        '{名字}\n{备注}',
        { 名字: '第一行\n第二行\r\n第三行' },
        '备注\n也变空格',
      ).text,
    ).toBe('第一行 第二行 第三行\n备注 也变空格')
    expect(renderNotifyText('{习惯}', { 习惯: '背\n单词' })).toBe('背 单词')
  })

  it('示例里自己写的多行文字照流行显示', () => {
    expect(
      notifyTextSample('period', { text: '🌸 第一行\n第二行\n\n第三行' }),
    ).toBe('🌸 第一行\n第二行\n\n第三行')
    expect(
      notifyTextSample('deadline', {
        text: '{几天后}交{名字}\n\n{备注}',
      }),
    ).toBe('明天交高数作业\n\n写完第三章习题')
  })
})
