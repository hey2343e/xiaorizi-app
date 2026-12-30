import { describe, expect, it } from 'vitest'
import {
  BUILTIN_SYMPTOMS,
  customSymptomCreateSchema,
  customSymptomNameSchema,
  duplicateCustomSymptomMessage,
  normalizeProtection,
  normalizeSymptoms,
  periodCycleCreateSchema,
  periodCyclePatchSchema,
  periodLogPatchSchema,
  periodNoteSchema,
  periodProtectionSchema,
  periodSymptomsSchema,
  periodItemsPatchSchema,
  periodItemsSchema,
  parsePeriodItems,
  DEFAULT_PERIOD_ITEMS,
} from './index.ts'

const UUID_A = '01900000-0000-7000-8000-000000000001'
const UUID_C = '01900000-0000-7000-8000-000000000003'

describe('月经常量与症状顺序', () => {
  it('内置九种英文名和中文名固定，痛经是 cramps', () => {
    expect(BUILTIN_SYMPTOMS).toEqual([
      { key: 'cramps', name: '痛经' },
      { key: 'headache', name: '头痛' },
      { key: 'backache', name: '腰酸' },
      { key: 'breast_tenderness', name: '乳房胀痛' },
      { key: 'acne', name: '长痘' },
      { key: 'bloating', name: '腹胀' },
      { key: 'fatigue', name: '疲劳' },
      { key: 'diarrhea', name: '腹泻' },
      { key: 'insomnia', name: '失眠' },
    ])
  })

  it('症状顺序固定：内置按固定顺序，自定义按编号排在后面', () => {
    expect(
      normalizeSymptoms([
        `custom:${UUID_C}`,
        'insomnia',
        'cramps',
        `custom:${UUID_A}`,
        'headache',
      ]),
    ).toEqual([
      'cramps',
      'headache',
      'insomnia',
      `custom:${UUID_A}`,
      `custom:${UUID_C}`,
    ])
  })

  it('症状不许重复，protection 顺序固定且 none 单独', () => {
    expect(
      periodSymptomsSchema.safeParse(['cramps', 'cramps']).success,
    ).toBe(false)
    expect(
      periodProtectionSchema.parse(['other', 'condom', 'pill']),
    ).toEqual(['condom', 'pill', 'other'])
    expect(periodProtectionSchema.parse(['none'])).toEqual(['none'])
    expect(
      periodProtectionSchema.safeParse(['none', 'condom']).success,
    ).toBe(false)
    expect(
      periodProtectionSchema.safeParse(['condom', 'condom']).success,
    ).toBe(false)
    expect(normalizeProtection(['none', 'other'])).toEqual(['none'])
  })
})

describe('自定义症状名', () => {
  it('去首尾空格后 1 到 8 个字，表情算一个字，8 个表情能过、9 个不行', () => {
    expect(customSymptomNameSchema.parse('  头晕  ')).toBe('头晕')
    expect(customSymptomNameSchema.parse('😀'.repeat(8))).toBe(
      '😀'.repeat(8),
    )
    expect(
      customSymptomNameSchema.safeParse('😀'.repeat(9)).success,
    ).toBe(false)
    expect(customSymptomNameSchema.safeParse('   ').success).toBe(false)
    expect(customSymptomNameSchema.safeParse('头\n晕').success).toBe(false)
  })

  it('不能和内置九种中文名相同，提示和要求的字一样', () => {
    const result = customSymptomNameSchema.safeParse(' 头痛 ')
    expect(result.success).toBe(false)
    if (!result.success) {
      expect(result.error.issues[0]?.message).toBe('已经有「头痛」了')
    }
    expect(duplicateCustomSymptomMessage('头痛')).toBe('已经有「头痛」了')
  })

  it('新建症状只收 id 和 name，编号必须是 uuid', () => {
    expect(
      customSymptomCreateSchema.safeParse({ id: UUID_A, name: '头晕' })
        .success,
    ).toBe(true)
    expect(
      customSymptomCreateSchema.safeParse({ id: 'x', name: '头晕' }).success,
    ).toBe(false)
    expect(
      customSymptomCreateSchema.safeParse({
        id: UUID_A,
        name: '头晕',
        extra: true,
      }).success,
    ).toBe(false)
  })
})

describe('每日记录字段', () => {
  it('备注去首尾空格，空的当没记，200 个字/表情能过、201 不行，可以换行', () => {
    expect(periodNoteSchema.parse('  第一行\n第二行  ')).toBe(
      '第一行\n第二行',
    )
    expect(periodNoteSchema.parse('   ')).toBeNull()
    expect(periodNoteSchema.parse(null)).toBeNull()
    expect(periodNoteSchema.parse('字'.repeat(200))).toBe('字'.repeat(200))
    expect(periodNoteSchema.parse('😀'.repeat(200))).toBe('😀'.repeat(200))
    expect(periodNoteSchema.safeParse('字'.repeat(201)).success).toBe(false)
    expect(periodNoteSchema.safeParse('😀'.repeat(201)).success).toBe(false)
  })

  it('PATCH 每日记录至少带一样，多余字段 400，today 必须是字符串', () => {
    expect(
      periodLogPatchSchema.safeParse({
        today: '2026-12-15',
        flow: 'none',
        mood: null,
        note: null,
      }).success,
    ).toBe(true)
    expect(
      periodLogPatchSchema.safeParse({ today: '2026-12-15' }).success,
    ).toBe(false)
    expect(
      periodLogPatchSchema.safeParse({
        today: '2026-12-15',
        flow: 'none',
        extra: true,
      }).success,
    ).toBe(false)
    expect(
      periodLogPatchSchema.safeParse({ flow: 'none' }).success,
    ).toBe(false)
    expect(
      periodLogPatchSchema.safeParse({
        today: '2026-12-15',
        flow: 'unknown',
      }).success,
    ).toBe(false)
  })
})

describe('周期日期与设置结构', () => {
  it('周期新建/修改要求真实存在的日期，修改至少带一样', () => {
    expect(
      periodCycleCreateSchema.safeParse({
        id: UUID_A,
        startDate: '2026-12-01',
        endDate: null,
        today: '2026-12-15',
      }).success,
    ).toBe(true)
    expect(
      periodCycleCreateSchema.safeParse({
        id: UUID_A,
        startDate: '2026-02-30',
        today: '2026-12-15',
      }).success,
    ).toBe(false)
    expect(
      periodCycleCreateSchema.safeParse({
        id: UUID_A,
        startDate: '1899-12-31',
        today: '2026-12-15',
      }).success,
    ).toBe(false)
    expect(
      periodCyclePatchSchema.safeParse({
        today: '2026-12-15',
        endDate: null,
      }).success,
    ).toBe(true)
    expect(
      periodCyclePatchSchema.safeParse({ today: '2026-12-15' }).success,
    ).toBe(false)
  })

  it('period_items 新键边界和默认值，旧字段忽略', () => {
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
    expect(
      periodItemsSchema.parse({
        ...DEFAULT_PERIOD_ITEMS,
        usualCycleDays: 15,
        usualPeriodDays: 1,
      }).usualCycleDays,
    ).toBe(15)
    expect(
      periodItemsSchema.parse({
        ...DEFAULT_PERIOD_ITEMS,
        usualCycleDays: 60,
        usualPeriodDays: 10,
      }).usualPeriodDays,
    ).toBe(10)
    for (const bad of [14, 61, 0, 1.5, '30']) {
      expect(
        periodItemsSchema.safeParse({
          ...DEFAULT_PERIOD_ITEMS,
          usualCycleDays: bad,
        }).success,
        String(bad),
      ).toBe(false)
    }
    for (const bad of [0, 11, 1.5, '5']) {
      expect(
        periodItemsSchema.safeParse({
          ...DEFAULT_PERIOD_ITEMS,
          usualPeriodDays: bad,
        }).success,
        String(bad),
      ).toBe(false)
    }
    expect(
      periodItemsPatchSchema.safeParse({ usualCycleDays: null }).success,
    ).toBe(true)
    expect(periodItemsPatchSchema.safeParse({}).success).toBe(false)
    expect(
      parsePeriodItems({
        flow: false,
        pain: false,
        moods: false,
        flowHandle: 'cloud',
        enabled: false,
        usualCycleDays: 61,
        usualPeriodDays: 0,
      }),
    ).toEqual({
      ...DEFAULT_PERIOD_ITEMS,
      flow: false,
      flowHandle: 'cloud',
      enabled: false,
      usualCycleDays: null,
      usualPeriodDays: null,
    })
  })
})
