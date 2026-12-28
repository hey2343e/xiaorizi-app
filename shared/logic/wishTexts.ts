/**
 * 节日祝福的句子表（任务 1a-11，用户 2026-12-28 同意）。
 * 文案只在这里出现，逐字照用户给的，不改标点；设置页示例也从这里取。
 * 不引入农历库，前端和定时程序都能安全引用。
 */

export type WishKind = 'traditional' | 'modern'

export interface WishFestivalText {
  name: string
  kind: WishKind
  sentences: readonly string[]
}

export const WISH_FESTIVALS: readonly WishFestivalText[] = [
  {
    name: '除夕',
    kind: 'traditional',
    sentences: [
      '今年最后一顿饭，慢慢吃。明年见。',
      '除夕啦。这一年辛苦了，今晚什么都不用做。',
      '年夜饭多吃两口，守不守岁都行，困了就睡。',
      '旧的一年翻到最后一页了，新的一本明天打开。',
    ],
  },
  {
    name: '春节',
    kind: 'traditional',
    sentences: [
      '过年好！新的一年，吃好睡好，天天有小事值得高兴。',
      '新年第一天，先睡个懒觉，再说别的。',
      '春节快乐！愿你今年想见的人都见得到，想做的事都来得及。',
      '过年啦，红包收好，瓜子少嗑两把，明天嗓子会谢谢你。',
      '新的一年开始了，不用一下子变好，一天一天来就行。',
    ],
  },
  {
    name: '元宵',
    kind: 'traditional',
    sentences: [
      '元宵节快乐，记得吃汤圆，烫，慢点咬。',
      '今晚月亮很圆，出门的话抬头看一眼。',
      '年过完了，汤圆吃了，慢慢把日子捡起来吧。',
    ],
  },
  {
    name: '端午',
    kind: 'traditional',
    sentences: [
      '端午安康！甜粽子还是咸粽子，今天不吵架，都吃。',
      '吃粽子别贪多，糯米不好消化，留一个明天早上吃。',
      '端午到了，天要热起来了，出门带水。',
    ],
  },
  {
    name: '七夕',
    kind: 'traditional',
    sentences: [
      '七夕快乐。有人陪就好好约会，一个人就好好吃饭。',
      '今晚要是天晴，可以找找织女星，夏天最亮的那几颗里就有它。',
      '今天适合对喜欢的人好一点，包括你自己。',
    ],
  },
  {
    name: '中秋',
    kind: 'traditional',
    sentences: [
      '中秋快乐！月饼切小块，大家一起分着吃。',
      '今晚的月亮，和你惦记的人看的是同一个。',
      '中秋到了，回得了家就回，回不了就打个电话。',
      '月圆了，今天的事做到这里就好，出去走走。',
    ],
  },
  {
    name: '重阳',
    kind: 'traditional',
    sentences: [
      '重阳节，天高气爽，适合爬个小坡，走得动就好。',
      '今天给家里长辈打个电话吧，说什么都行。',
      '秋天正好，出门晒晒太阳。',
    ],
  },
  {
    name: '腊八',
    kind: 'traditional',
    sentences: [
      '腊八了，喝碗热粥，离过年不远啦。',
      '过了腊八就是年，今年剩下的事，挑要紧的做。',
      '今天挺冷的，粥要趁热喝。',
    ],
  },
  {
    name: '元旦',
    kind: 'modern',
    sentences: [
      '新年好！今天写日期的时候，记得年份加一。',
      '新的一年第一天，不急着立目标，先吃顿好的。',
      '新年快乐，愿你今年少熬夜，多笑几回。',
      '日历换新的了，每一格都还空着，慢慢填。',
    ],
  },
  {
    name: '情人节',
    kind: 'modern',
    sentences: [
      '情人节快乐。花不花钱都行，话说好听一点。',
      '今天一个人也很好，给自己买点甜的。',
      '想说的话别憋着，今天是个好借口。',
    ],
  },
  {
    name: '妇女节',
    kind: 'modern',
    sentences: [
      '3月8日，祝身边每一位厉害的她，今天轻松一点。',
      '今天有人替你分担一点就好了，有的话别客气。',
      '祝她们，也祝你，想做什么就去做。',
    ],
  },
  {
    name: '劳动节',
    kind: 'modern',
    sentences: [
      '劳动节快乐！今天最光荣的事是休息。',
      '放假啦，闹钟关掉，工作群先不看。',
      '辛苦了，今天的待办可以只有一条：歇着。',
    ],
  },
  {
    name: '青年节',
    kind: 'modern',
    sentences: [
      '青年节快乐，年轻不年轻，自己说了算。',
      '今天去做一件你一直想试的小事吧。',
      '有想学的、想去的，今天往前挪一小步。',
    ],
  },
  {
    name: '儿童节',
    kind: 'modern',
    sentences: [
      '儿童节快乐，今天允许你幼稚一整天。',
      '买个小时候喜欢的零食，看看还是不是那个味道。',
      '大朋友也过节，今天少操一点心。',
    ],
  },
  {
    name: '教师节',
    kind: 'modern',
    sentences: [
      '教师节，想起哪位老师，就发条消息问声好吧。',
      '谢谢教过我们的人，也谢谢还在学的你。',
      '今天祝所有老师，嗓子不哑，假期不少。',
    ],
  },
  {
    name: '国庆',
    kind: 'modern',
    sentences: [
      '国庆快乐！出门的注意安全，在家的好好躺着。',
      '放长假啦，人多的地方慢慢走，不赶时间。',
      '假期第一天，先睡够，再想去哪儿。',
    ],
  },
  {
    name: '万圣夜',
    kind: 'modern',
    sentences: [
      '万圣夜，门口有动静别怕，多半是来要糖的。',
      '今晚适合看个不太吓人的恐怖片，灯可以开着。',
    ],
  },
  {
    name: '感恩节',
    kind: 'modern',
    sentences: [
      '感恩节，想谢谁就告诉谁，一句话就够。',
      '今天想三件值得高兴的小事，写下来也行。',
      '谢谢你一直好好照顾自己。',
    ],
  },
  {
    name: '平安夜',
    kind: 'modern',
    sentences: [
      '平安夜，愿你今晚平平安安，一觉到天亮。',
      '今晚早点回家，路上慢一点。',
      '苹果洗干净再吃，袜子挂不挂都行。',
    ],
  },
  {
    name: '圣诞节',
    kind: 'modern',
    sentences: [
      '圣诞快乐！今天适合吃点热的，再吃点甜的。',
      '祝你今天收到礼物，没收到就自己拆一个。',
      '圣诞快乐，天冷，围巾戴好。',
      '今晚的灯很好看，路过记得看两眼。',
    ],
  },
  {
    name: '母亲节',
    kind: 'modern',
    sentences: [
      '她总说不用买什么。你打个电话，她能高兴一整天。',
      '小时候她教你说话，现在换你多陪她说说话。',
      '她记得你爱吃什么。她爱吃什么，你记得吗？',
    ],
  },
  {
    name: '父亲节',
    kind: 'modern',
    sentences: [
      '他说家里都好，你忙你的。其实他在等你的电话。',
      '他话不多，只问你吃了没。今天换你问问他。',
      '小时候他走得慢，是在等你。现在换你等等他。',
    ],
  },
]

/** 名字 → 句子；没有句子的节日查不到，调用方当作没有这个节日。 */
export const WISH_TEXTS: Readonly<Record<string, readonly string[]>> =
  Object.fromEntries(
    WISH_FESTIVALS.map((festival) => [festival.name, festival.sentences]),
  )

/** 设置页示例：只取选中的那几类的句子，没选的类一句都不出现。 */
export function wishSampleSentences(
  kinds: readonly WishKind[],
): string[] {
  const selected = new Set<WishKind>(kinds)
  const sentences: string[] = []
  for (const festival of WISH_FESTIVALS) {
    if (!selected.has(festival.kind)) continue
    sentences.push(...festival.sentences)
  }
  return sentences
}
