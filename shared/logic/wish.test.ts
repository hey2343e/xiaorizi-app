import { describe, expect, it } from 'vitest'
import { addDays, parseDateParts } from './dateTime.ts'
import { getFestivals } from './lunar.ts'
import { findBannedWord } from './notifyText.ts'
import { getFestival } from './festival.ts'
import {
  WISH_DATE_TABLE,
  WISH_TABLE_END_YEAR,
  WISH_TABLE_START_YEAR,
  chooseWishFestival,
  getWishFestivalsOnDate,
  hasWishFestival,
  pickWishForDate,
  wishSentenceFor,
  wishSentenceIndex,
  wishStart,
} from './wish.ts'
import { WISH_FESTIVALS, WISH_TEXTS, wishSampleSentences } from './wishTexts.ts'

const EXPECTED_SENTENCES: Record<string, readonly string[]> = {
  除夕: [
    '今年最后一顿饭，慢慢吃。明年见。',
    '除夕啦。这一年辛苦了，今晚什么都不用做。',
    '年夜饭多吃两口，守不守岁都行，困了就睡。',
    '旧的一年翻到最后一页了，新的一本明天打开。',
  ],
  春节: [
    '过年好！新的一年，吃好睡好，天天有小事值得高兴。',
    '新年第一天，先睡个懒觉，再说别的。',
    '春节快乐！愿你今年想见的人都见得到，想做的事都来得及。',
    '过年啦，红包收好，瓜子少嗑两把，明天嗓子会谢谢你。',
    '新的一年开始了，不用一下子变好，一天一天来就行。',
  ],
  元宵: [
    '元宵节快乐，记得吃汤圆，烫，慢点咬。',
    '今晚月亮很圆，出门的话抬头看一眼。',
    '年过完了，汤圆吃了，慢慢把日子捡起来吧。',
  ],
  端午: [
    '端午安康！甜粽子还是咸粽子，今天不吵架，都吃。',
    '吃粽子别贪多，糯米不好消化，留一个明天早上吃。',
    '端午到了，天要热起来了，出门带水。',
  ],
  七夕: [
    '七夕快乐。有人陪就好好约会，一个人就好好吃饭。',
    '今晚要是天晴，可以找找织女星，夏天最亮的那几颗里就有它。',
    '今天适合对喜欢的人好一点，包括你自己。',
  ],
  中秋: [
    '中秋快乐！月饼切小块，大家一起分着吃。',
    '今晚的月亮，和你惦记的人看的是同一个。',
    '中秋到了，回得了家就回，回不了就打个电话。',
    '月圆了，今天的事做到这里就好，出去走走。',
  ],
  重阳: [
    '重阳节，天高气爽，适合爬个小坡，走得动就好。',
    '今天给家里长辈打个电话吧，说什么都行。',
    '秋天正好，出门晒晒太阳。',
  ],
  腊八: [
    '腊八了，喝碗热粥，离过年不远啦。',
    '过了腊八就是年，今年剩下的事，挑要紧的做。',
    '今天挺冷的，粥要趁热喝。',
  ],
  元旦: [
    '新年好！今天写日期的时候，记得年份加一。',
    '新的一年第一天，不急着立目标，先吃顿好的。',
    '新年快乐，愿你今年少熬夜，多笑几回。',
    '日历换新的了，每一格都还空着，慢慢填。',
  ],
  情人节: [
    '情人节快乐。花不花钱都行，话说好听一点。',
    '今天一个人也很好，给自己买点甜的。',
    '想说的话别憋着，今天是个好借口。',
  ],
  妇女节: [
    '3月8日，祝身边每一位厉害的她，今天轻松一点。',
    '今天有人替你分担一点就好了，有的话别客气。',
    '祝她们，也祝你，想做什么就去做。',
  ],
  劳动节: [
    '劳动节快乐！今天最光荣的事是休息。',
    '放假啦，闹钟关掉，工作群先不看。',
    '辛苦了，今天的待办可以只有一条：歇着。',
  ],
  青年节: [
    '青年节快乐，年轻不年轻，自己说了算。',
    '今天去做一件你一直想试的小事吧。',
    '有想学的、想去的，今天往前挪一小步。',
  ],
  儿童节: [
    '儿童节快乐，今天允许你幼稚一整天。',
    '买个小时候喜欢的零食，看看还是不是那个味道。',
    '大朋友也过节，今天少操一点心。',
  ],
  教师节: [
    '教师节，想起哪位老师，就发条消息问声好吧。',
    '谢谢教过我们的人，也谢谢还在学的你。',
    '今天祝所有老师，嗓子不哑，假期不少。',
  ],
  国庆: [
    '国庆快乐！出门的注意安全，在家的好好躺着。',
    '放长假啦，人多的地方慢慢走，不赶时间。',
    '假期第一天，先睡够，再想去哪儿。',
  ],
  万圣夜: [
    '万圣夜，门口有动静别怕，多半是来要糖的。',
    '今晚适合看个不太吓人的恐怖片，灯可以开着。',
  ],
  感恩节: [
    '感恩节，想谢谁就告诉谁，一句话就够。',
    '今天想三件值得高兴的小事，写下来也行。',
    '谢谢你一直好好照顾自己。',
  ],
  平安夜: [
    '平安夜，愿你今晚平平安安，一觉到天亮。',
    '今晚早点回家，路上慢一点。',
    '苹果洗干净再吃，袜子挂不挂都行。',
  ],
  圣诞节: [
    '圣诞快乐！今天适合吃点热的，再吃点甜的。',
    '祝你今天收到礼物，没收到就自己拆一个。',
    '圣诞快乐，天冷，围巾戴好。',
    '今晚的灯很好看，路过记得看两眼。',
  ],
  母亲节: [
    '她总说不用买什么。你打个电话，她能高兴一整天。',
    '小时候她教你说话，现在换你多陪她说说话。',
    '她记得你爱吃什么。她爱吃什么，你记得吗？',
  ],
  父亲节: [
    '他说家里都好，你忙你的。其实他在等你的电话。',
    '他话不多，只问你吃了没。今天换你问问他。',
    '小时候他走得慢，是在等你。现在换你等等他。',
  ],
}

describe('句子表', () => {
  it('每个节日的句数和上面一样，逐句相等，一类也不多不少', () => {
    expect(Object.keys(WISH_TEXTS)).toEqual(Object.keys(EXPECTED_SENTENCES))
    for (const [name, sentences] of Object.entries(EXPECTED_SENTENCES)) {
      expect(WISH_TEXTS[name], name).toEqual(sentences)
      expect(WISH_TEXTS[name]?.length, name).toBe(sentences.length)
    }
    expect(WISH_FESTIVALS).toHaveLength(22)
    expect(WISH_FESTIVALS.filter((item) => item.kind === 'traditional'))
      .toHaveLength(8)
    expect(WISH_FESTIVALS.filter((item) => item.kind === 'modern')).toHaveLength(
      14,
    )
  })

  it('每一句都没有拦词、没有换行，也不带个人信息', () => {
    for (const festival of WISH_FESTIVALS) {
      expect(festival.sentences.length).toBeGreaterThanOrEqual(2)
      for (const sentence of festival.sentences) {
        expect(sentence.length).toBeGreaterThan(0)
        expect(sentence).not.toMatch(/[\r\n]/)
        expect(findBannedWord(sentence), `${festival.name}：${sentence}`).toBe(
          null,
        )
      }
    }
  })

  it('设置页示例只从选了的那几类里取，没选的类一句都不出现', () => {
    const traditional = wishSampleSentences(['traditional'])
    expect(traditional).toEqual(
      WISH_FESTIVALS.filter((item) => item.kind === 'traditional').flatMap(
        (item) => item.sentences,
      ),
    )
    for (const modern of WISH_FESTIVALS.filter(
      (item) => item.kind === 'modern',
    )) {
      for (const sentence of modern.sentences) {
        expect(traditional).not.toContain(sentence)
      }
    }
    const modern = wishSampleSentences(['modern'])
    expect(modern).toHaveLength(
      WISH_FESTIVALS.filter((item) => item.kind === 'modern').reduce(
        (sum, item) => sum + item.sentences.length,
        0,
      ),
    )
    for (const item of WISH_FESTIVALS.filter(
      (festival) => festival.kind === 'traditional',
    )) {
      for (const sentence of item.sentences) {
        expect(modern).not.toContain(sentence)
      }
    }
    expect(wishSampleSentences(['traditional', 'modern'])).toHaveLength(
      Object.values(EXPECTED_SENTENCES).reduce(
        (sum, sentences) => sum + sentences.length,
        0,
      ),
    )
  })
})

describe('日期表', () => {
  it('2026 到 2040 年逐天用 lunar.ts 重算，和表里完全相等', () => {
    const expected: Record<string, Array<{ name: string; kind: string }>> = {}
    for (
      let date = '2026-01-01';
      date <= '2040-12-31';
      date = addDays(date, 1)
    ) {
      const festivals = getFestivals(date)
      if (festivals.length > 0) {
        expected[date] = festivals.map((item) => ({
          name: item.name,
          kind: item.kind,
        }))
      }
    }
    expect(WISH_TABLE_START_YEAR).toBe(2026)
    expect(WISH_TABLE_END_YEAR).toBe(2040)
    expect(WISH_DATE_TABLE).toEqual(expected)
  })

  it('表以外的年份当作没有节日，不报错；离用完不到 2 年时这条会失败', () => {
    const currentYear = new Date().getUTCFullYear()
    expect(
      WISH_TABLE_END_YEAR - currentYear,
      '节日日期表快用完了，请重新生成 shared/data/festival-dates.json',
    ).toBeGreaterThanOrEqual(2)
    expect(getWishFestivalsOnDate('2026-12-25')).toEqual([
      { name: '圣诞节', kind: 'modern' },
    ])
    expect(getWishFestivalsOnDate('2041-01-01')).toEqual([])
    expect(chooseWishFestival('2041-01-01')).toBeNull()
    expect(pickWishForDate('u1', '2041-01-01')).toBeNull()
    expect(getWishFestivalsOnDate('不是日期')).toEqual([])
  })

  it('有多个节日的日期和表一致，不会漏掉节日', () => {
    const multi = Object.entries(WISH_DATE_TABLE).filter(
      ([, list]) => Array.isArray(list) && list.length > 1,
    )
    expect(multi.map(([date]) => date)).toEqual([
      '2031-01-01',
      '2031-10-01',
      '2033-02-14',
      '2033-06-01',
      '2033-10-01',
      '2037-02-14',
    ])
  })
})

describe('选哪个节日', () => {
  it('只选了自己要的那几类', () => {
    expect(
      chooseWishFestival('2026-12-25', { kinds: ['modern'] })?.name,
    ).toBe('圣诞节')
    expect(
      chooseWishFestival('2026-12-25', { kinds: ['traditional'] }),
    ).toBeNull()
    expect(
      chooseWishFestival('2026-06-19', { kinds: ['traditional'] })?.name,
    ).toBe('端午')
    expect(
      chooseWishFestival('2026-06-19', { kinds: ['modern'] }),
    ).toBeNull()
  })

  it('春节当天、除夕、元旦、中秋、母亲节、父亲节都认得出；清明冬至没有', () => {
    expect(chooseWishFestival('2026-02-17')?.name).toBe('春节')
    expect(chooseWishFestival('2026-02-16')?.name).toBe('除夕')
    expect(chooseWishFestival('2027-01-01')?.name).toBe('元旦')
    expect(chooseWishFestival('2026-09-25')?.name).toBe('中秋')
    expect(chooseWishFestival('2026-05-10')?.name).toBe('母亲节')
    expect(chooseWishFestival('2026-06-21')?.name).toBe('父亲节')
    expect(chooseWishFestival('2026-04-05')).toBeNull()
    expect(chooseWishFestival('2026-12-22')).toBeNull()
    expect(hasWishFestival('2026-04-05')).toBe(false)
  })

  it('单身狗保护计划开着时情人节和七夕当作没有；关掉就发', () => {
    expect(chooseWishFestival('2026-02-14', { solo: true })).toBeNull()
    expect(chooseWishFestival('2026-08-19', { solo: true })).toBeNull()
    expect(chooseWishFestival('2026-02-14', { solo: false })?.name).toBe(
      '情人节',
    )
    expect(chooseWishFestival('2026-08-19', { solo: false })?.name).toBe('七夕')
    // 撞上元宵：保护计划去掉情人节后，还有元宵。
    expect(chooseWishFestival('2033-02-14', { solo: true })?.name).toBe('元宵')
    // 只选了现代类时，去掉情人节就一个都不剩。
    expect(
      chooseWishFestival('2033-02-14', { kinds: ['modern'], solo: true }),
    ).toBeNull()
    expect(
      chooseWishFestival('2033-02-14', { kinds: ['modern'], solo: false })?.name,
    ).toBe('情人节')
    // 除夕和情人节同一天：去掉情人节，发除夕。
    expect(chooseWishFestival('2037-02-14', { solo: true })?.name).toBe('除夕')
  })

  it('一天两个节日只发一句：先后和 festival.ts 装扮一样，装扮里没有的排后面', () => {
    expect(chooseWishFestival('2031-01-01')?.name).toBe('元旦')
    expect(chooseWishFestival('2031-10-01')?.name).toBe('中秋')
    expect(chooseWishFestival('2033-02-14')?.name).toBe('元宵')
    expect(chooseWishFestival('2033-06-01')?.name).toBe('端午')
    expect(chooseWishFestival('2033-10-01')?.name).toBe('国庆')
    expect(chooseWishFestival('2037-02-14')?.name).toBe('除夕')
    // 装扮里的节日优先：检查 festival.ts 同一天选的也是这个。
    for (const date of [
      '2031-10-01',
      '2033-02-14',
      '2033-06-01',
      '2037-02-14',
    ]) {
      const chosen = chooseWishFestival(date)?.name ?? ''
      const decorated = getFestival(date) ?? ''
      const decoratedName: Record<string, string> = {
        spring: chosen.includes('除夕') ? '除夕' : '春节',
        lantern: '元宵',
        boat: '端午',
        love: '情人节',
        kids: '儿童节',
        moon: '中秋',
        nation: '国庆',
        newyear: '元旦',
      }
      expect(decoratedName[decorated] ?? decorated, date).toBe(chosen)
    }
  })

  it('没有句子的节日当作没有，不报错；同一天另一个有句子就发另一个', () => {
    const table = {
      '2026-01-01': [
        { name: '不认识的节日', kind: 'modern' as const },
        { name: '另一个没句子的', kind: 'traditional' as const },
      ],
      '2026-01-02': [
        { name: '不认识的节日', kind: 'traditional' as const },
        { name: '元旦', kind: 'modern' as const },
      ],
    }
    expect(chooseWishFestival('2026-01-01', { table })).toBeNull()
    expect(pickWishForDate('u1', '2026-01-01', { table })).toBeNull()
    expect(chooseWishFestival('2026-01-02', { table })?.name).toBe('元旦')
    expect(wishSentenceFor('u1', '不认识的节日', '2026-01-02')).toBeNull()
  })
})

describe('挑哪一句', () => {
  it('同一个人同一天重试还是同一句，句子里不带用户 id', () => {
    const first = pickWishForDate('user-abc', '2026-12-25')
    const second = pickWishForDate('user-abc', '2026-12-25')
    expect(first).not.toBeNull()
    expect(first?.text).toBe(second?.text)
    expect(first?.text).not.toContain('user-abc')
    expect(wishSentenceIndex('user-abc', '圣诞节', '2026-12-25', 4)).toBe(
      (wishStart('user-abc', '圣诞节') + 2026) % 4,
    )
  })

  it('同一个人连着 15 年，每个节日相邻两年的句子都不一样', () => {
    const datesByFestival = new Map<string, string[]>()
    for (const [date, entries] of Object.entries(WISH_DATE_TABLE)) {
      for (const entry of entries ?? []) {
        const list = datesByFestival.get(entry.name) ?? []
        list.push(date)
        datesByFestival.set(entry.name, list)
      }
    }
    for (const festival of WISH_FESTIVALS) {
      const dates = (datesByFestival.get(festival.name) ?? []).sort()
      expect(dates, festival.name).toHaveLength(15)
      const years = dates.map((date) => date.slice(0, 4))
      expect(years).toEqual([
        '2026',
        '2027',
        '2028',
        '2029',
        '2030',
        '2031',
        '2032',
        '2033',
        '2034',
        '2035',
        '2036',
        '2037',
        '2038',
        '2039',
        '2040',
      ])
      for (let index = 0; index < dates.length - 1; index += 1) {
        const current = wishSentenceFor(
          'user-same',
          festival.name,
          dates[index] ?? '',
        )
        const next = wishSentenceFor(
          'user-same',
          festival.name,
          dates[index + 1] ?? '',
        )
        expect(current, `${festival.name} ${dates[index]}`).not.toBeNull()
        expect(next, `${festival.name} ${dates[index + 1]}`).not.toBeNull()
        expect(current, `${festival.name} ${dates[index]}`).not.toBe(next)
      }
    }
  })

  it('春节跨年按那天所在的公历年算', () => {
    expect(
      wishSentenceIndex('user-a', '春节', '2026-02-17', 5),
    ).toBe((wishStart('user-a', '春节') + 2026) % 5)
    expect(
      wishSentenceIndex('user-a', '春节', '2027-02-06', 5),
    ).toBe((wishStart('user-a', '春节') + 2027) % 5)
    expect(
      wishSentenceIndex('user-a', '除夕', '2026-02-16', 4),
    ).toBe((wishStart('user-a', '除夕') + 2026) % 4)
    expect(
      wishSentenceIndex('user-a', '除夕', '2027-02-05', 4),
    ).toBe((wishStart('user-a', '除夕') + 2027) % 4)
  })

  it('100 个人在同一个节日，每一句都有人收到', () => {
    const userIds = Array.from({ length: 100 }, (_, index) =>
      `019a${String(index).padStart(4, '0')}-0000-7000-8000-000000000000`,
    )
    for (const festival of WISH_FESTIVALS) {
      const dates = Object.entries(WISH_DATE_TABLE)
        .filter(([, entries]) =>
          (entries ?? []).some((entry) => entry.name === festival.name),
        )
        .map(([date]) => date)
        .sort()
      const date = dates[0] ?? ''
      const received = new Set<string>()
      for (const userId of userIds) {
        const text = wishSentenceFor(userId, festival.name, date)
        if (text !== null) received.add(text)
      }
      expect(received.size, festival.name).toBe(festival.sentences.length)
    }
  })

  it('年份都合法，句数不对时不抛错', () => {
    expect(wishSentenceIndex('u', '春节', 'bad', 0)).toBe(0)
    expect(parseDateParts('2026-12-25')).not.toBeNull()
  })
})
