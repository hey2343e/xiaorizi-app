import { describe, expect, it } from 'vitest'
import {
  BUILTIN_SYMPTOMS,
  DISCHARGE_OPTIONS,
  FLOW_OPTIONS,
  INTIMACY_OPTIONS,
  NOTE_MAX_CHARS,
  NOT_RECORDED_LABEL,
  PROTECTION_OPTIONS,
  SYMPTOM_MAX_CHARS,
  createEmptyDayLog,
  customSymptomKey,
  dischargeLabel,
  flowLabel,
  flowToLever,
  intimacyLabel,
  leverToFlow,
  symptomLabel,
  visibleCustomSymptoms,
  type CustomSymptom,
} from './logTypes'
import {
  applyProtectionGroupValue,
  clampChars,
  countChars,
  intimacyPatch,
  isImeComposingEnter,
  isSymptomSubmitEnter,
  normalizeNote,
  removeSymptom,
  selectSymptom,
  submitSymptom,
  toggleProtection,
} from './logLogic'

const NONE_FLOW = FLOW_OPTIONS[0].value
const NONE_DISCHARGE = DISCHARGE_OPTIONS[0].value
const NONE_INTIMACY = INTIMACY_OPTIONS[0].value
const HAD_INTIMACY = INTIMACY_OPTIONS[1].value
const [CONDOM, PILL, OTHER, NO_PROTECTION] = PROTECTION_OPTIONS.map(
  (option) => option.value,
)

describe('没记（null）和「无」（none）分开', () => {
  it('流量没记是「没记」，选「无」是「无」；拨杆 -1 和 0 也不同', () => {
    expect(flowLabel(null)).toBe(NOT_RECORDED_LABEL)
    expect(flowLabel(NONE_FLOW)).toBe(FLOW_OPTIONS[0].label)
    expect(flowLabel(null)).not.toBe(flowLabel(NONE_FLOW))
    expect(flowToLever(null)).toBe(-1)
    expect(flowToLever(NONE_FLOW)).toBe(0)
    expect(leverToFlow(-1)).toBeNull()
    expect(leverToFlow(0)).toBe(NONE_FLOW)
  })

  it('分泌物、房事同样分开；新建记录是没记不是「无」', () => {
    expect(dischargeLabel(null)).toBe(NOT_RECORDED_LABEL)
    expect(dischargeLabel(NONE_DISCHARGE)).toBe(DISCHARGE_OPTIONS[0].label)
    expect(dischargeLabel(null)).not.toBe(dischargeLabel(NONE_DISCHARGE))
    expect(intimacyLabel(null)).toBe(NOT_RECORDED_LABEL)
    expect(intimacyLabel(NONE_INTIMACY)).toBe(INTIMACY_OPTIONS[0].label)
    expect(intimacyLabel(null)).not.toBe(intimacyLabel(NONE_INTIMACY))
    const empty = createEmptyDayLog()
    expect(empty.flow).toBeNull()
    expect(empty.discharge).toBeNull()
    expect(empty.intimacy).toBeNull()
    expect(empty.mood).toBeNull()
    expect(empty.note).toBeNull()
    expect(empty.symptoms).toEqual([])
    expect(empty.protection).toEqual([])
    const other = createEmptyDayLog()
    expect(other.symptoms).not.toBe(empty.symptoms)
  })
})

describe('自定义症状：空的不存、同名选已有的、字数按字算', () => {
  it('空的或只有空格不存', () => {
    expect(submitSymptom('', [])).toEqual({ kind: 'empty' })
    expect(submitSymptom('   ', [])).toEqual({ kind: 'empty' })
  })

  it('和内置同名就选内置，不新建', () => {
    const builtin = BUILTIN_SYMPTOMS[0]
    expect(submitSymptom(` ${builtin.label} `, [])).toEqual({
      kind: 'select',
      key: builtin.key,
      name: builtin.label,
    })
  })

  it('和已有的自定义同名就选已有的；删掉的不算，可以重新建', () => {
    const own: CustomSymptom = { id: 'x1', name: '自己写的名字' }
    expect(submitSymptom(' 自己写的名字 ', [own])).toEqual({
      kind: 'select',
      key: customSymptomKey('x1'),
      name: own.name,
    })
    const deleted: CustomSymptom = { ...own, deleted: true }
    const result = submitSymptom(own.name, [deleted])
    expect(result.kind).toBe('add')
    if (result.kind === 'add') {
      expect(result.key).toBe(customSymptomKey(result.id))
      expect(result.id).not.toBe('x1')
    }
  })

  it('新 id 不重复；选上时不重复加；删掉只删那一个', () => {
    const existing: CustomSymptom[] = [
      { id: 'c1', name: '一' },
      { id: 'c2', name: '二' },
    ]
    const result = submitSymptom('三', existing)
    expect(result.kind).toBe('add')
    if (result.kind === 'add') expect(result.id).toBe('c3')
    const key = customSymptomKey('c1')
    expect(selectSymptom(['a'], key)).toEqual(['a', key])
    expect(selectSymptom(['a', key], key)).toEqual(['a', key])
    expect(removeSymptom(['a', key], key)).toEqual(['a'])
  })

  it('最多 8 个字，表情也按一个字算', () => {
    const long = '一二三四五六七八九'
    expect(clampChars(long, SYMPTOM_MAX_CHARS)).toBe('一二三四五六七八')
    expect(countChars('😀')).toBe(1)
    expect(countChars('👨‍👩‍👧‍👦')).toBe(1)
    const eightEmoji = '😀😀😀😀😀😀😀😀'
    expect(countChars(clampChars(`${eightEmoji}😀`, SYMPTOM_MAX_CHARS))).toBe(
      SYMPTOM_MAX_CHARS,
    )
    const result = submitSymptom(`${eightEmoji}😀`, [])
    expect(result.kind).toBe('add')
    if (result.kind === 'add') expect(result.name).toBe(eightEmoji)
  })

  it('删掉的自定义症状只在那天本来就选了时显示，名字还查得到', () => {
    const custom: CustomSymptom[] = [
      { id: 'a', name: '保留的' },
      { id: 'b', name: '删掉的', deleted: true },
    ]
    expect(visibleCustomSymptoms([], custom).map((item) => item.id)).toEqual([
      'a',
    ])
    expect(
      visibleCustomSymptoms([customSymptomKey('b')], custom).map(
        (item) => item.id,
      ),
    ).toEqual(['a', 'b'])
    expect(
      visibleCustomSymptoms(
        [customSymptomKey('b'), customSymptomKey('gone')],
        custom,
      ).map((item) => item.id),
    ).toEqual(['a', 'b', 'gone'])
    expect(symptomLabel(customSymptomKey('b'), custom)).toBe('删掉的')
  })
})

describe('输入法打字中按回车不当保存', () => {
  it('输入法选字中的回车要忽略，普通回车才提交', () => {
    expect(isImeComposingEnter({ key: 'Enter', isComposing: true })).toBe(true)
    expect(
      isImeComposingEnter({ key: 'Enter', nativeEvent: { isComposing: true } }),
    ).toBe(true)
    expect(isImeComposingEnter({ key: 'Enter', keyCode: 229 })).toBe(true)
    expect(
      isImeComposingEnter({ key: 'Enter', nativeEvent: { keyCode: 229 } }),
    ).toBe(true)
    expect(isImeComposingEnter({ key: 'Enter' })).toBe(false)
    expect(isImeComposingEnter({ key: 'a', isComposing: true })).toBe(false)
    expect(isSymptomSubmitEnter({ key: 'Enter' })).toBe(true)
    expect(
      isSymptomSubmitEnter({ key: 'Enter', isComposing: true }),
    ).toBe(false)
    expect(isSymptomSubmitEnter({ key: 'Escape' })).toBe(false)
  })
})

describe('保护措施互斥和房事收起时清空', () => {
  it('「没有」和其余三项互斥，也可以都不填', () => {
    expect(toggleProtection([], NO_PROTECTION)).toEqual([NO_PROTECTION])
    expect(toggleProtection([NO_PROTECTION], CONDOM)).toEqual([CONDOM])
    expect(toggleProtection([CONDOM], PILL)).toEqual([CONDOM, PILL])
    expect(toggleProtection([CONDOM, PILL], OTHER)).toEqual([
      CONDOM,
      PILL,
      OTHER,
    ])
    expect(toggleProtection([CONDOM, PILL, OTHER], NO_PROTECTION)).toEqual([
      NO_PROTECTION,
    ])
    expect(toggleProtection([NO_PROTECTION], NO_PROTECTION)).toEqual([])
    expect(toggleProtection([CONDOM], CONDOM)).toEqual([])
  })

  it('多选组回传后按点击的那一项重新算互斥', () => {
    expect(
      applyProtectionGroupValue([CONDOM], [CONDOM, PILL]),
    ).toEqual([CONDOM, PILL])
    expect(
      applyProtectionGroupValue([CONDOM, PILL], [CONDOM]),
    ).toEqual([CONDOM])
    expect(
      applyProtectionGroupValue([CONDOM], [CONDOM, NO_PROTECTION]),
    ).toEqual([NO_PROTECTION])
    expect(
      applyProtectionGroupValue([NO_PROTECTION], [NO_PROTECTION, CONDOM]),
    ).toEqual([CONDOM])
    expect(applyProtectionGroupValue([CONDOM], [])).toEqual([])
  })

  it('房事不是「有」时把保护措施清空，是「有」时保留', () => {
    const log = {
      ...createEmptyDayLog(),
      intimacy: HAD_INTIMACY,
      protection: [CONDOM],
    }
    expect(intimacyPatch(log, NONE_INTIMACY)).toEqual({
      intimacy: NONE_INTIMACY,
      protection: [],
    })
    expect(intimacyPatch(log, null)).toEqual({
      intimacy: null,
      protection: [],
    })
    expect(intimacyPatch(log, HAD_INTIMACY)).toEqual({})
    const emptyProtection = { ...log, protection: [] }
    expect(intimacyPatch(emptyProtection, NONE_INTIMACY)).toEqual({
      intimacy: NONE_INTIMACY,
    })
  })
})

describe('备注字数', () => {
  it('最多 200 个字，空按没记（null），超出的截掉', () => {
    expect(normalizeNote('')).toBeNull()
    expect(normalizeNote(null)).toBeNull()
    expect(normalizeNote('写一句')).toBe('写一句')
    const long = '字'.repeat(NOTE_MAX_CHARS + 5)
    const normalized = normalizeNote(long)
    expect(normalized).not.toBeNull()
    expect(countChars(normalized ?? '')).toBe(NOTE_MAX_CHARS)
    expect(countChars(clampChars('😀'.repeat(NOTE_MAX_CHARS + 1), NOTE_MAX_CHARS))).toBe(
      NOTE_MAX_CHARS,
    )
  })

  it('备注按码点数，200 个 ❤️ 共 400 个码点，最多打进去 100 个', () => {
    const hearts = '❤️'.repeat(200)
    expect(Array.from(hearts)).toHaveLength(400)
    const normalized = normalizeNote(hearts) ?? ''
    expect(Array.from(normalized)).toHaveLength(NOTE_MAX_CHARS)
    expect(Array.from(normalized)).toEqual(Array.from('❤️'.repeat(100)))
  })
})
