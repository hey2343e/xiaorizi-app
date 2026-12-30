import { describe, expect, it } from 'vitest'
import { DEFAULT_THEME as LOGIC_DEFAULT_THEME } from '../logic/theme.ts'
import {
  DEFAULT_CALENDAR,
  DEFAULT_EFFECTS,
  DEFAULT_NAV,
  DEFAULT_NOTIFY,
  DEFAULT_PERIOD_ITEMS,
  DEFAULT_THEME,
  calendarSchema,
  customDatesSchema,
  customTimesSchema,
  effectsPatchSchema,
  effectsSchema,
  navSchema,
  notifySchema,
  parseCalendar,
  parseEffects,
  parseNav,
  parseNotify,
  parsePeriodItems,
  parseTheme,
  periodItemsSchema,
  roleSchema,
  themeSchema,
  usernameSchema,
} from './index.ts'

describe('默认值', () => {
  it('theme 与 shared/logic/theme.ts 一致', () => {
    expect(DEFAULT_THEME).toEqual(LOGIC_DEFAULT_THEME)
    expect(parseTheme(undefined)).toEqual(LOGIC_DEFAULT_THEME)
    expect(themeSchema.parse(DEFAULT_THEME)).toEqual(LOGIC_DEFAULT_THEME)
  })

  it('nav 默认今天/日历/学习/社交/我的，我的在最右', () => {
    expect(DEFAULT_NAV).toEqual([
      'today',
      'calendar',
      'study',
      'friends',
      'me',
    ])
    expect(parseNav(null)).toEqual(DEFAULT_NAV)
    expect(navSchema.parse(DEFAULT_NAV)).toEqual(DEFAULT_NAV)
  })

  it('notify 按 docs/01 第 0.6 节和 docs/07 第 5.5 节', () => {
    expect(DEFAULT_NOTIFY).toEqual({
      master: true,
      summary: { enabled: true, time: '07:30' },
      deadline: { enabled: true, daysBefore: 1, time: '20:00' },
      itemReminder: { enabled: true },
      course: { enabled: true },
      habit: { enabled: true, time: '21:00' },
      period: { enabled: true, daysBefore: 2 },
      backup: { enabled: true },
      holiday: { enabled: true },
      system: { enabled: true },
      wish: { enabled: false, kinds: ['traditional', 'modern'] },
      clawbot: {
        word: '/',
        reply: null,
        ten: { enabled: true, at: 8 },
        nudge: { enabled: true },
      },
      tz: 'Asia/Shanghai',
    })
    expect(parseNotify(undefined)).toEqual(DEFAULT_NOTIFY)
    expect(notifySchema.parse(DEFAULT_NOTIFY)).toEqual(DEFAULT_NOTIFY)
  })

  it('period_items 默认除性生活外全部开启', () => {
    expect(DEFAULT_PERIOD_ITEMS).toEqual({
      flow: true,
      mood: true,
      symptoms: true,
      discharge: true,
      intimacy: false,
      note: true,
      flowHandle: 'bud',
      enabled: true,
      usualCycleDays: null,
      usualPeriodDays: null,
    })
    expect(parsePeriodItems(undefined)).toEqual(DEFAULT_PERIOD_ITEMS)
  })

  it('calendar 默认显示经期点、隐藏非本周课程、自动周数、无自定义项', () => {
    expect(DEFAULT_CALENDAR).toEqual({
      showPeriodDots: true,
      showOffWeekCourses: false,
      weekNumberMode: 'auto',
      customTimes: [],
      customDates: [],
    })
    expect(parseCalendar(undefined)).toEqual(DEFAULT_CALENDAR)
  })

  it('effects 默认值：细笔 + 翻页 + 日视图按钮 + 列表卡片 + 不粘角 + 宽笔绿放假；节日装扮全开、正常堆积、不过哪个节、没放过跨年', () => {
    expect(DEFAULT_EFFECTS).toEqual({
      strike: 'pen',
      monthTurn: 'turn',
      dayTurn: 'button',
      holidayPen: 'wide',
      holidayInk: 'green',
      listStyle: 'card',
      doneHabits: 'fold',
      doneToday: 'fold',
      noteFlat: false,
      festival: true,
      festivalSway: true,
      festivalDrift: true,
      festivalFireworks: true,
      festivalPile: 'normal',
      festivalForever: 'none',
      festivalSolo: false,
      festivalNewYear: 0,
      makeup: { on: false, task: '', minutes: 30, every: 7, reach: 7 },
    })
    expect(parseEffects(undefined)).toEqual(DEFAULT_EFFECTS)
    expect(effectsSchema.parse(DEFAULT_EFFECTS)).toEqual(DEFAULT_EFFECTS)
  })
})

describe('读取容错', () => {
  it('theme 某一字段坏只退回该字段，损坏 JSON 整份退回', () => {
    expect(
      parseTheme({
        v: 1,
        marker: 'unknown',
        base: 'dark',
      }),
    ).toEqual({ v: 1, marker: 'yellow', base: 'dark' })
    expect(parseTheme('{bad')).toEqual(LOGIC_DEFAULT_THEME)
    expect(parseTheme({ v: 2, marker: 'pink', base: 'dark' })).toEqual(
      LOGIC_DEFAULT_THEME,
    )
  })

  it('nav 过滤坏的模块，缺字段/结果不合法回退默认', () => {
    expect(parseNav(['today', 'bogus', 'calendar', 'me'])).toEqual([
      'today',
      'calendar',
      'me',
    ])
    expect(parseNav(['today', 'me'])).toEqual(DEFAULT_NAV)
    expect(parseNav('[]')).toEqual(DEFAULT_NAV)
    expect(parseNav('{bad')).toEqual(DEFAULT_NAV)
  })

  it('notify 缺字段用默认值，单项坏只退回该项', () => {
    const parsed = parseNotify({
      master: false,
      summary: { enabled: false, time: 'bad' },
      deadline: { daysBefore: -1, time: '19:15' },
      habit: { enabled: 'yes', time: '22:00' },
      period: { daysBefore: 5 },
      backup: { enabled: false },
      extra: 'ignored',
    })
    expect(parsed).toEqual({
      master: false,
      summary: { enabled: false, time: '07:30' },
      deadline: { enabled: true, daysBefore: 1, time: '19:15' },
      itemReminder: { enabled: true },
      course: { enabled: true },
      habit: { enabled: true, time: '22:00' },
      period: { enabled: true, daysBefore: 5 },
      backup: { enabled: false },
      holiday: { enabled: true },
      system: { enabled: true },
      wish: { enabled: false, kinds: ['traditional', 'modern'] },
      clawbot: {
        word: '/',
        reply: null,
        ten: { enabled: true, at: 8 },
        nudge: { enabled: true },
      },
      tz: 'Asia/Shanghai',
    })
  })

  it('period_items 缺失或非布尔字段只退回该项默认，旧字段忽略', () => {
    expect(
      parsePeriodItems({
        flow: false,
        intimacy: true,
        note: 'bad',
        pain: false,
        moods: false,
        flowHandle: 'cloud',
        enabled: false,
        usualCycleDays: 30,
        usualPeriodDays: 5,
      }),
    ).toEqual({
      flow: false,
      mood: true,
      symptoms: true,
      discharge: true,
      intimacy: true,
      note: true,
      flowHandle: 'cloud',
      enabled: false,
      usualCycleDays: 30,
      usualPeriodDays: 5,
    })
    expect(parsePeriodItems('{bad')).toEqual(DEFAULT_PERIOD_ITEMS)
  })

  it('calendar 坏字段分别回退，时间/日期用 dateTime 规则清理', () => {
    const parsed = parseCalendar({
      showPeriodDots: 'yes',
      showOffWeekCourses: true,
      weekNumberMode: 'weird',
      customTimes: ['25:00', '08:25', '08:25', '07:00'],
      customDates: [
        { n: 3, unit: 'day' },
        { n: 0, unit: 'day' },
        { n: 2, unit: 'week' },
        { n: 14, unit: 'day' },
        { n: 1, unit: 'day' },
        'bad',
      ],
    })
    expect(parsed).toEqual({
      showPeriodDots: true,
      showOffWeekCourses: true,
      weekNumberMode: 'auto',
      customTimes: ['07:00', '08:25'],
      customDates: [
        { n: 3, unit: 'day' },
        { n: 2, unit: 'week' },
      ],
    })
    expect(parseCalendar('{bad')).toEqual(DEFAULT_CALENDAR)
  })

  it('effects 单项坏只退回该项，缺的格用默认', () => {
    expect(
      parseEffects({ strike: 'marker', monthTurn: 'bad', noteFlat: 'yes' }),
    ).toEqual({
      strike: 'marker',
      monthTurn: 'turn',
      dayTurn: 'button',
      holidayPen: 'wide',
      holidayInk: 'green',
      listStyle: 'card',
      doneHabits: 'fold',
      doneToday: 'fold',
      noteFlat: false,
      festival: true,
      festivalSway: true,
      festivalDrift: true,
      festivalFireworks: true,
      festivalPile: 'normal',
      festivalForever: 'none',
      festivalSolo: false,
      festivalNewYear: 0,
      makeup: { on: false, task: '', minutes: 30, every: 7, reach: 7 },
    })
    expect(parseEffects({ strike: 'bad', monthTurn: 'slide' })).toEqual({
      strike: 'pen',
      monthTurn: 'slide',
      dayTurn: 'button',
      holidayPen: 'wide',
      holidayInk: 'green',
      listStyle: 'card',
      doneHabits: 'fold',
      doneToday: 'fold',
      noteFlat: false,
      festival: true,
      festivalSway: true,
      festivalDrift: true,
      festivalFireworks: true,
      festivalPile: 'normal',
      festivalForever: 'none',
      festivalSolo: false,
      festivalNewYear: 0,
      makeup: { on: false, task: '', minutes: 30, every: 7, reach: 7 },
    })
    expect(
      parseEffects({
        strike: 'marker',
        monthTurn: 'slide',
        noteFlat: true,
        festival: false,
        festivalSway: false,
        festivalDrift: false,
        festivalFireworks: false,
        festivalPile: 'off',
        festivalForever: 'spring',
        festivalSolo: true,
        festivalNewYear: 2027,
      }),
    ).toEqual({
      strike: 'marker',
      monthTurn: 'slide',
      dayTurn: 'button',
      holidayPen: 'wide',
      holidayInk: 'green',
      listStyle: 'card',
      doneHabits: 'fold',
      doneToday: 'fold',
      noteFlat: true,
      festival: false,
      festivalSway: false,
      festivalDrift: false,
      festivalFireworks: false,
      festivalPile: 'off',
      festivalForever: 'spring',
      festivalSolo: true,
      festivalNewYear: 2027,
      makeup: { on: false, task: '', minutes: 30, every: 7, reach: 7 },
    })
  })

  it('effects 节日装扮每一格坏数据只退回该格默认', () => {
    expect(
      parseEffects({
        festival: 'yes',
        festivalSway: 0,
        festivalDrift: null,
        festivalFireworks: 'false',
        festivalPile: 'faster',
        festivalForever: 'bogus',
        festivalSolo: 'yes',
        festivalNewYear: -1,
      }),
    ).toEqual({
      strike: 'pen',
      monthTurn: 'turn',
      dayTurn: 'button',
      holidayPen: 'wide',
      holidayInk: 'green',
      listStyle: 'card',
      doneHabits: 'fold',
      doneToday: 'fold',
      noteFlat: false,
      festival: true,
      festivalSway: true,
      festivalDrift: true,
      festivalFireworks: true,
      festivalPile: 'normal',
      festivalForever: 'none',
      festivalSolo: false,
      festivalNewYear: 0,
      makeup: { on: false, task: '', minutes: 30, every: 7, reach: 7 },
    })
    expect(parseEffects({ festivalNewYear: 2027.5 }).festivalNewYear).toBe(0)
    expect(parseEffects({ festivalNewYear: 9007199254740991 }).festivalNewYear).toBe(
      9007199254740991,
    )
    expect(parseEffects({ festivalNewYear: 9007199254740992 }).festivalNewYear).toBe(0)
    expect(parseEffects({ festivalNewYear: 1e20 }).festivalNewYear).toBe(0)
    expect(parseEffects({ festivalPile: 'fast' }).festivalPile).toBe('fast')
    expect(parseEffects({ festivalForever: 'ween' }).festivalForever).toBe(
      'ween',
    )
    expect(parseEffects('{bad')).toEqual(DEFAULT_EFFECTS)
  })

  it('effects 的列表样子：旧数据没有这一格、值不认识都读成卡片，别的格不受影响', () => {
    const old = parseEffects({
      strike: 'marker',
      monthTurn: 'slide',
      noteFlat: true,
    })
    expect(old).toEqual({
      ...DEFAULT_EFFECTS,
      strike: 'marker',
      monthTurn: 'slide',
      noteFlat: true,
    })
    expect(old.listStyle).toBe('card')
    const unknown = parseEffects({
      listStyle: 'grid',
      strike: 'marker',
      festival: false,
      festivalNewYear: 2027,
    })
    expect(unknown.listStyle).toBe('card')
    expect(unknown.strike).toBe('marker')
    expect(unknown.festival).toBe(false)
    expect(unknown.festivalNewYear).toBe(2027)
    expect(parseEffects({ listStyle: 'side' }).listStyle).toBe('side')
    expect(effectsSchema.parse({ ...DEFAULT_EFFECTS, listStyle: 'side' }).listStyle).toBe('side')
  })

  it('effects 的做完的放哪：两格默认都收成一行；旧数据没有、坏值都退回默认；只传一样只改一样', () => {
    const old = parseEffects({ strike: 'marker', monthTurn: 'slide' })
    expect(old.doneHabits).toBe('fold')
    expect(old.doneToday).toBe('fold')
    expect(old.strike).toBe('marker')

    const bad = parseEffects({
      doneHabits: 'stay',
      doneToday: 'above',
      strike: 'marker',
    })
    expect(bad.doneHabits).toBe('fold')
    expect(bad.doneToday).toBe('fold')
    expect(bad.strike).toBe('marker')

    expect(parseEffects({ doneHabits: 'sink' }).doneHabits).toBe('sink')
    expect(parseEffects({ doneToday: 'sink' }).doneToday).toBe('sink')
    expect(parseEffects({ doneToday: 'stay' }).doneToday).toBe('stay')
    expect(parseEffects({ doneHabits: 'sink' }).doneToday).toBe('fold')
    expect(parseEffects({ doneToday: 'stay' }).doneHabits).toBe('fold')
    expect(
      effectsSchema.parse({ ...DEFAULT_EFFECTS, doneHabits: 'sink' }).doneHabits,
    ).toBe('sink')
    expect(
      effectsSchema.parse({ ...DEFAULT_EFFECTS, doneToday: 'stay' }).doneToday,
    ).toBe('stay')
    expect(() =>
      effectsSchema.parse({ ...DEFAULT_EFFECTS, doneHabits: 'stay' }),
    ).toThrow()
    expect(() =>
      effectsSchema.parse({ ...DEFAULT_EFFECTS, doneToday: 'above' }),
    ).toThrow()
    expect(effectsPatchSchema.parse({ doneHabits: 'sink' })).toEqual({
      doneHabits: 'sink',
    })
    expect(effectsPatchSchema.parse({ doneToday: 'stay' })).toEqual({
      doneToday: 'stay',
    })
    expect(() =>
      effectsPatchSchema.parse({ doneToday: 'above' }),
    ).toThrow()
  })

  it('effects 的日视图换天：默认按钮，旧数据没有这一格读成按钮，值不认识也退回按钮；认识的值保留', () => {
    const old = parseEffects({ strike: 'marker', monthTurn: 'slide' })
    expect(old.dayTurn).toBe('button')
    expect(old.strike).toBe('marker')
    expect(old.monthTurn).toBe('slide')
    const unknown = parseEffects({ dayTurn: 'swipe' })
    expect(unknown.dayTurn).toBe('button')
    expect(parseEffects({ dayTurn: 'turn' }).dayTurn).toBe('turn')
    expect(parseEffects({ dayTurn: 'slide' }).dayTurn).toBe('slide')
    expect(parseEffects({ dayTurn: 'button' }).dayTurn).toBe('button')
    expect(
      effectsSchema.parse({ ...DEFAULT_EFFECTS, dayTurn: 'slide' }).dayTurn,
    ).toBe('slide')
    expect(() =>
      effectsSchema.parse({ ...DEFAULT_EFFECTS, dayTurn: 'swipe' }),
    ).toThrow()
    expect(
      effectsPatchSchema.parse({ dayTurn: 'turn' }),
    ).toEqual({ dayTurn: 'turn' })
  })

  it('effects 的放假标记：旧数据没有两格、只有一格、值不认识都读成默认（宽笔绿），认识的值保留', () => {
    const missing = parseEffects({
      strike: 'marker',
      monthTurn: 'slide',
      listStyle: 'side',
    })
    expect(missing.holidayPen).toBe('wide')
    expect(missing.holidayInk).toBe('green')
    expect(missing.strike).toBe('marker')
    expect(missing.monthTurn).toBe('slide')
    expect(missing.listStyle).toBe('side')

    const penOnly = parseEffects({ holidayPen: 'thin' })
    expect(penOnly.holidayPen).toBe('thin')
    expect(penOnly.holidayInk).toBe('green')

    const inkOnly = parseEffects({ holidayInk: 'purple' })
    expect(inkOnly.holidayPen).toBe('wide')
    expect(inkOnly.holidayInk).toBe('purple')

    const bad = parseEffects({
      holidayPen: 'swipe',
      holidayInk: 'pink',
      strike: 'marker',
    })
    expect(bad.holidayPen).toBe('wide')
    expect(bad.holidayInk).toBe('green')
    expect(bad.strike).toBe('marker')

    expect(parseEffects({ holidayPen: 'thin', holidayInk: 'blue' })).toEqual({
      strike: 'pen',
      monthTurn: 'turn',
      dayTurn: 'button',
      holidayPen: 'thin',
      holidayInk: 'blue',
      listStyle: 'card',
      doneHabits: 'fold',
      doneToday: 'fold',
      noteFlat: false,
      festival: true,
      festivalSway: true,
      festivalDrift: true,
      festivalFireworks: true,
      festivalPile: 'normal',
      festivalForever: 'none',
      festivalSolo: false,
      festivalNewYear: 0,
      makeup: { on: false, task: '', minutes: 30, every: 7, reach: 7 },
    })

    for (const ink of ['green', 'blue', 'yellow', 'orange', 'purple'] as const) {
      expect(parseEffects({ holidayInk: ink }).holidayInk).toBe(ink)
      expect(
        effectsSchema.parse({ ...DEFAULT_EFFECTS, holidayInk: ink }).holidayInk,
      ).toBe(ink)
    }
    expect(
      effectsSchema.parse({ ...DEFAULT_EFFECTS, holidayPen: 'thin' }).holidayPen,
    ).toBe('thin')
    expect(() =>
      effectsSchema.parse({ ...DEFAULT_EFFECTS, holidayPen: 'swipe' }),
    ).toThrow()
    expect(() =>
      effectsSchema.parse({ ...DEFAULT_EFFECTS, holidayInk: 'pink' }),
    ).toThrow()
    expect(effectsPatchSchema.parse({ holidayPen: 'thin' })).toEqual({
      holidayPen: 'thin',
    })
    expect(effectsPatchSchema.parse({ holidayInk: 'orange' })).toEqual({
      holidayInk: 'orange',
    })
    expect(() =>
      effectsPatchSchema.parse({ holidayInk: 'pink' }),
    ).toThrow()
  })

  it('notify 的 text 不合格/空/等于默认文字时当作没写过，合格的保留', () => {
    const parsed = parseNotify({
      summary: { enabled: true, time: '07:30', text: '  今天：{今天的安排}  ' },
      habit: { enabled: true, time: '21:00', text: '  你好  ' },
      deadline: { enabled: true, daysBefore: 1, time: '20:00', text: '月 经' },
      itemReminder: { enabled: true, text: '先{名字}\n后' },
      period: { enabled: true, daysBefore: 2, text: 'a'.repeat(41) },
    })
    expect(parsed.summary).toEqual({ enabled: true, time: '07:30' })
    expect(parsed.habit).toEqual({
      enabled: true,
      time: '21:00',
      text: '【小日子】你好',
    })
    expect(parsed.deadline).toEqual({
      enabled: true,
      daysBefore: 1,
      time: '20:00',
    })
    expect(parsed.itemReminder).toEqual({
      enabled: true,
      text: '【小日子】先{名字}\n后{备注}',
    })
    expect(parsed.period).toEqual({ enabled: true, daysBefore: 2 })
  })

  it('notify 读旧文字自动补 {备注}；noNote 记号保留，不写进别的条', () => {
    const parsed = parseNotify({
      deadline: {
        enabled: true,
        daysBefore: 1,
        time: '20:00',
        text: '记得{几天后}交{名字}',
      },
      itemReminder: {
        enabled: true,
        text: '提醒{名字}',
        noNote: true,
      },
      summary: {
        enabled: true,
        time: '07:30',
        text: '今天{今天的安排}',
        noNote: true,
      },
      habit: {
        enabled: true,
        time: '21:00',
        text: '还有{几个}',
        noNote: true,
      },
      period: {
        enabled: true,
        daysBefore: 2,
        text: '还差{几天}',
        noNote: true,
      },
    })
    expect(parsed.deadline).toEqual({
      enabled: true,
      daysBefore: 1,
      time: '20:00',
      text: '【小日子】记得{几天后}交{名字}{备注}',
    })
    expect(parsed.itemReminder).toEqual({
      enabled: true,
      text: '【小日子】提醒{名字}',
      noNote: true,
    })
    expect(parsed.summary).toEqual({
      enabled: true,
      time: '07:30',
      text: '【小日子】今天{今天的安排}',
    })
    expect(parsed.habit).toEqual({
      enabled: true,
      time: '21:00',
      text: '【小日子】还有{几个}',
    })
    expect(parsed.period).toEqual({
      enabled: true,
      daysBefore: 2,
      text: '【小日子】还差{几天}',
    })
    // 旧默认（新默认去掉 {备注}）补上后正好等于新默认，当作没改过。
    expect(
      parseNotify({
        deadline: {
          enabled: true,
          daysBefore: 1,
          time: '20:00',
          text: '📌 {几天后}截止：{名字}',
        },
      }).deadline,
    ).toEqual({ enabled: true, daysBefore: 1, time: '20:00' })
  })

  it('notify 写入接受 deadline/itemReminder 的 noNote: true，别处和不带 true 的都不接受', () => {
    expect(
      notifySchema.parse({
        ...DEFAULT_NOTIFY,
        deadline: {
          ...DEFAULT_NOTIFY.deadline,
          text: '自己写',
          noNote: true,
        },
        itemReminder: {
          ...DEFAULT_NOTIFY.itemReminder,
          text: '自己写',
          noNote: true,
        },
      }).deadline.noNote,
    ).toBe(true)
    expect(() =>
      notifySchema.parse({
        ...DEFAULT_NOTIFY,
        deadline: {
          ...DEFAULT_NOTIFY.deadline,
          text: '自己写',
          noNote: false,
        },
      }),
    ).toThrow()
    expect(() =>
      notifySchema.parse({
        ...DEFAULT_NOTIFY,
        summary: {
          ...DEFAULT_NOTIFY.summary,
          text: '自己写',
          noNote: true,
        },
      }),
    ).toThrow()
  })

  it('notify 的 wish 读取容错：缺省、坏了退回默认，合格保留', () => {
    expect(
      parseNotify({
        wish: { enabled: true, kinds: ['modern'] },
      }).wish,
    ).toEqual({ enabled: true, kinds: ['modern'] })
    for (const bad of [
      undefined,
      null,
      'bad',
      { enabled: 'yes', kinds: ['modern'] },
      { enabled: true, kinds: [] },
      { enabled: true, kinds: ['traditional', 'traditional'] },
      { enabled: true, kinds: ['modern', 'other'] },
    ]) {
      expect(parseNotify({ wish: bad }).wish).toEqual({
        enabled: false,
        kinds: ['traditional', 'modern'],
      })
    }
  })
})

describe('写入严格校验', () => {
  it('每个 schema 拒绝多余字段', () => {
    expect(() =>
      themeSchema.parse({ ...DEFAULT_THEME, extra: true }),
    ).toThrow()
    expect(() =>
      notifySchema.parse({ ...DEFAULT_NOTIFY, extra: true }),
    ).toThrow()
    expect(() =>
      notifySchema.parse({
        ...DEFAULT_NOTIFY,
        summary: { ...DEFAULT_NOTIFY.summary, extra: true },
      }),
    ).toThrow()
    expect(() =>
      periodItemsSchema.parse({ ...DEFAULT_PERIOD_ITEMS, extra: true }),
    ).toThrow()
    expect(() =>
      effectsSchema.parse({ ...DEFAULT_EFFECTS, extra: true }),
    ).toThrow()
    expect(() =>
      effectsSchema.parse({ ...DEFAULT_EFFECTS, noteFlat: 'yes' }),
    ).toThrow()
    expect(() =>
      notifySchema.parse({
        ...DEFAULT_NOTIFY,
        summary: { ...DEFAULT_NOTIFY.summary, text: '月 经' },
      }),
    ).toThrow()
    expect(() =>
      notifySchema.parse({
        ...DEFAULT_NOTIFY,
        summary: { ...DEFAULT_NOTIFY.summary, text: 'a'.repeat(41) },
      }),
    ).toThrow()
    expect(
      notifySchema.parse({
        ...DEFAULT_NOTIFY,
        summary: { ...DEFAULT_NOTIFY.summary, text: 'a\nb' },
      }).summary.text,
    ).toBe('a\nb')
    expect(() =>
      notifySchema.parse({
        ...DEFAULT_NOTIFY,
        summary: { ...DEFAULT_NOTIFY.summary, text: 'a\nb\nc\nd\ne\nf' },
      }),
    ).toThrow()
    expect(() =>
      notifySchema.parse({
        ...DEFAULT_NOTIFY,
        wish: { enabled: true, kinds: [] },
      }),
    ).toThrow()
    expect(() =>
      notifySchema.parse({
        ...DEFAULT_NOTIFY,
        wish: { enabled: true, kinds: ['traditional', 'traditional'] },
      }),
    ).toThrow()
    expect(() =>
      calendarSchema.parse({ ...DEFAULT_CALENDAR, extra: true }),
    ).toThrow()
    expect(() =>
      customDatesSchema.parse([{ n: 3, unit: 'day', extra: true }]),
    ).toThrow()
  })

  it('枚举、范围与格式非法时拒绝', () => {
    expect(() =>
      themeSchema.parse({ v: 1, marker: 'red', base: 'light' }),
    ).toThrow()
    expect(() =>
      notifySchema.parse({
        ...DEFAULT_NOTIFY,
        summary: { enabled: true, time: '7:30' },
      }),
    ).toThrow()
    expect(() =>
      notifySchema.parse({
        ...DEFAULT_NOTIFY,
        deadline: { ...DEFAULT_NOTIFY.deadline, daysBefore: 1.5 },
      }),
    ).toThrow()
    expect(() =>
      effectsSchema.parse({ strike: 'brush', monthTurn: 'turn' }),
    ).toThrow()
    expect(() =>
      effectsSchema.parse({ ...DEFAULT_EFFECTS, listStyle: 'grid' }),
    ).toThrow()
    expect(() =>
      navSchema.parse(['today', 'calendar']),
    ).toThrow()
    expect(() =>
      navSchema.parse(['today', 'calendar', 'study', 'me', 'me']),
    ).toThrow()
    expect(() =>
      navSchema.parse(['today', 'calendar', 'study', 'period']),
    ).toThrow()
    expect(() =>
      navSchema.parse(['today', 'calendar', 'study', 'friends', 'period', 'me']),
    ).toThrow()
    expect(() =>
      calendarSchema.parse({
        ...DEFAULT_CALENDAR,
        weekNumberMode: 'bad',
      }),
    ).toThrow()
  })

  it('customTimes 最多 8 个、格式 HH:mm、不重复', () => {
    expect(() => customTimesSchema.parse(['08:25', '8:25'])).toThrow()
    expect(() => customTimesSchema.parse(['08:25', '08:25'])).toThrow()
    expect(() =>
      customTimesSchema.parse([
        '01:00',
        '02:00',
        '03:00',
        '04:00',
        '05:00',
        '06:00',
        '07:00',
        '08:00',
        '09:00',
      ]),
    ).toThrow()
    expect(() => customTimesSchema.parse(['08:25', '23:59'])).not.toThrow()
  })

  it('customDates 最多 8 个、n 1–30、unit 合法、避免重复/明天', () => {
    expect(() => customDatesSchema.parse([{ n: 0, unit: 'day' }])).toThrow()
    expect(() => customDatesSchema.parse([{ n: 31, unit: 'day' }])).toThrow()
    expect(() => customDatesSchema.parse([{ n: 3, unit: 'year' }])).toThrow()
    expect(() => customDatesSchema.parse([{ n: 1, unit: 'day' }])).toThrow()
    expect(() =>
      customDatesSchema.parse([
        { n: 7, unit: 'day' },
        { n: 1, unit: 'week' },
      ]),
    ).toThrow()
    expect(() =>
      customDatesSchema.parse(
        Array.from({ length: 9 }, (_, index) => ({
          n: index + 1,
          unit: 'week',
        })),
      ),
    ).toThrow()
    expect(() =>
      customDatesSchema.parse([
        { n: 3, unit: 'day' },
        { n: 2, unit: 'week' },
        { n: 1, unit: 'month' },
      ]),
    ).not.toThrow()
  })

  it('username 长度 3–20、只允许小写字母数字下划线', () => {
    expect(() => usernameSchema.parse('abc')).not.toThrow()
    expect(() => usernameSchema.parse('a_b_1')).not.toThrow()
    expect(() => usernameSchema.parse('a'.repeat(20))).not.toThrow()
    expect(() => usernameSchema.parse('ab')).toThrow()
    expect(() => usernameSchema.parse('a'.repeat(21))).toThrow()
    expect(() => usernameSchema.parse('Alice')).toThrow()
    expect(() => usernameSchema.parse('bad-name')).toThrow()
    expect(() => usernameSchema.parse('中文名')).toThrow()
    expect(() => usernameSchema.parse('a b c')).toThrow()
    expect(() => usernameSchema.parse('')).toThrow()
  })

  it('role 只允许 admin / user', () => {
    expect(roleSchema.parse('admin')).toBe('admin')
    expect(roleSchema.parse('user')).toBe('user')
    expect(() => roleSchema.parse('guest')).toThrow()
    expect(() => roleSchema.parse('ADMIN')).toThrow()
  })

  it('提前天数（截止、特殊日子）限制在 1–30', () => {
    for (const daysBefore of [1, 30]) {
      expect(() =>
        notifySchema.parse({
          ...DEFAULT_NOTIFY,
          deadline: { ...DEFAULT_NOTIFY.deadline, daysBefore },
          period: { ...DEFAULT_NOTIFY.period, daysBefore },
        }),
      ).not.toThrow()
    }
    for (const daysBefore of [0, 31, -1, 1.5]) {
      expect(() =>
        notifySchema.parse({
          ...DEFAULT_NOTIFY,
          deadline: { ...DEFAULT_NOTIFY.deadline, daysBefore },
        }),
      ).toThrow()
      expect(() =>
        notifySchema.parse({
          ...DEFAULT_NOTIFY,
          period: { ...DEFAULT_NOTIFY.period, daysBefore },
        }),
      ).toThrow()
    }
    const parsed = parseNotify({
      deadline: { daysBefore: 0 },
      period: { daysBefore: 31 },
    })
    expect(parsed.deadline.daysBefore).toBe(DEFAULT_NOTIFY.deadline.daysBefore)
    expect(parsed.period.daysBefore).toBe(DEFAULT_NOTIFY.period.daysBefore)
  })
})

describe('提醒开头、日程和课程分开（2026-12-28 规则）', () => {
  it('以前共用的 itemReminder 读成日程和课程两份，逐行对照', () => {
    const shared = '{多久}后去 {名字} {地点}{备注}'
    const parsed = parseNotify({
      summary: { enabled: false, time: '07:30' },
      itemReminder: { enabled: true, text: shared },
      course: undefined,
      deadline: { enabled: false, daysBefore: 1, time: '20:00' },
      habit: { enabled: false, time: '21:00' },
      period: { enabled: false, daysBefore: 2 },
    })
    expect(parsed.itemReminder).toEqual({
      enabled: true,
      text: '【小日子】{多久}后去 {名字}{备注}',
    })
    expect(parsed.course).toEqual({
      enabled: true,
      text: '【小日子】{多久}后去 {名字} {地点}',
    })

    const oldDefaultNoNote = parseNotify({
      itemReminder: {
        enabled: false,
        text: '⏰ {多久}后：{名字} {地点}',
        noNote: true,
      },
    })
    expect(oldDefaultNoNote.itemReminder).toEqual({
      enabled: false,
      text: '【小日子】⏰ {多久}后：{名字}',
      noNote: true,
    })
    expect(oldDefaultNoNote.course).toEqual({ enabled: false })

    const onlyPlace = parseNotify({
      itemReminder: { enabled: true, text: '{地点}' },
    })
    expect(onlyPlace.itemReminder).toEqual({ enabled: true })
    expect(onlyPlace.course).toEqual({
      enabled: true,
      text: '【小日子】{地点}',
    })
  })

  it('以前存的文字没有 full 记号自动补开头；有 full 的删掉开头也保留；等于默认当没写过', () => {
    expect(
      parseNotify({
        summary: { enabled: true, time: '07:30', text: '别忘了 {名字}' },
      }).summary,
    ).toEqual({
      enabled: true,
      time: '07:30',
      text: '【小日子】别忘了 {名字}',
    })
    expect(
      parseNotify({
        summary: {
          enabled: true,
          time: '07:30',
          text: '别忘了 {名字}',
          full: true,
        },
      }).summary,
    ).toEqual({
      enabled: true,
      time: '07:30',
      text: '别忘了 {名字}',
      full: true,
    })
    expect(
      parseNotify({
        summary: {
          enabled: true,
          time: '07:30',
          text: '【小日子】今天：{今天的安排}',
        },
      }).summary,
    ).toEqual({ enabled: true, time: '07:30' })
  })

  it('写入时日程去掉 {地点}，课程去掉 {备注}，不报错', () => {
    const parsed = notifySchema.parse({
      ...DEFAULT_NOTIFY,
      itemReminder: {
        enabled: true,
        text: '【小日子】{多久}后：{名字} {地点}{备注}',
        full: true,
      },
      course: {
        enabled: true,
        text: '【小日子】{多久}后：{名字} {地点}',
      },
    })
    expect(parsed.itemReminder.text).toBe('【小日子】{多久}后：{名字}{备注}')
    expect(parsed.course).toEqual({
      enabled: true,
      text: '【小日子】{多久}后：{名字} {地点}',
    })
    const course = notifySchema.parse({
      ...DEFAULT_NOTIFY,
      course: {
        enabled: true,
        text: '【小日子】{多久}后：{名字} {地点} {备注}',
      },
    })
    expect(course.course.text).toBe('【小日子】{多久}后：{名字} {地点}')
  })
})
