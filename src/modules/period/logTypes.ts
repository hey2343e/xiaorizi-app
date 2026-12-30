// 今日记录的字段、取值和中英文名字都只写在这个文件里。
// 以后换成后台 shared 里的那份时，主要改这里，组件只引用这里导出的类型和文案。

export const NOT_RECORDED_LABEL = '没记'
export const MOOD_UNSET_PROMPT = '心情怎么样'

/** 流量：没记是 null，「无」是 none，两者不能混在一起。 */
export const FLOW_OPTIONS = [
  { value: 'none', label: '无' },
  { value: 'light', label: '少' },
  { value: 'medium', label: '中' },
  { value: 'heavy', label: '多' },
] as const
export type FlowChoice = (typeof FLOW_OPTIONS)[number]['value']
export type FlowValue = FlowChoice | null

/** 心情：从正上方顺时针排。 */
export const MOOD_OPTIONS = [
  { value: 'happy', label: '开心' },
  { value: 'calm', label: '平静' },
  { value: 'sensitive', label: '敏感' },
  { value: 'low', label: '失落' },
  { value: 'anxious', label: '焦虑' },
  { value: 'annoyed', label: '烦躁' },
  { value: 'angry', label: '愤怒' },
] as const
export type MoodChoice = (typeof MOOD_OPTIONS)[number]['value']
export type MoodValue = MoodChoice | null

/** 内分泌物：没记是 null，「无」是 none。 */
export const DISCHARGE_OPTIONS = [
  { value: 'none', label: '无' },
  { value: 'sticky', label: '黏稠' },
  { value: 'milky', label: '乳白' },
  { value: 'stretchy', label: '透明拉丝' },
  { value: 'other', label: '其他' },
] as const
export type DischargeChoice = (typeof DISCHARGE_OPTIONS)[number]['value']
export type DischargeValue = DischargeChoice | null

/** 房事：没记是 null，「无」是 none。 */
export const INTIMACY_OPTIONS = [
  { value: 'none', label: '无' },
  { value: 'had', label: '有' },
] as const
export type IntimacyChoice = (typeof INTIMACY_OPTIONS)[number]['value']
export type IntimacyValue = IntimacyChoice | null

/** 保护措施：前三个可多选，「没有」和它们互斥，也可以都不填。 */
export const PROTECTION_OPTIONS = [
  { value: 'condom', label: '避孕套' },
  { value: 'pill', label: '避孕药' },
  { value: 'other', label: '其他' },
  { value: 'none', label: '没有' },
] as const
export type ProtectionChoice = (typeof PROTECTION_OPTIONS)[number]['value']
export const PROTECTION_LABEL = '保护措施'
export const PROTECTION_NONE = PROTECTION_OPTIONS[3].value

export const FLOW_NONE = FLOW_OPTIONS[0].value
export const DISCHARGE_NONE = DISCHARGE_OPTIONS[0].value
export const INTIMACY_NONE = INTIMACY_OPTIONS[0].value
export const INTIMACY_HAD = INTIMACY_OPTIONS[1].value

export function isIntimacyHad(value: IntimacyValue): boolean {
  return value === INTIMACY_HAD
}

/** 经期外问「是来了吗？」只在记了少、中、多时出现。 */
export function isFlowRecorded(value: FlowValue): boolean {
  return value !== null && value !== FLOW_NONE
}

/** 内置症状：英文名固定，中文名只在这里。 */
export const BUILTIN_SYMPTOMS = [
  { key: 'cramps', label: '痛经' },
  { key: 'headache', label: '头痛' },
  { key: 'backache', label: '腰酸' },
  { key: 'breast', label: '乳房胀痛' },
  { key: 'acne', label: '长痘' },
  { key: 'bloating', label: '腹胀' },
  { key: 'fatigue', label: '疲劳' },
  { key: 'diarrhea', label: '腹泻' },
  { key: 'insomnia', label: '失眠' },
] as const
export type BuiltinSymptomKey = (typeof BUILTIN_SYMPTOMS)[number]['key']

/** 自己加的症状写 custom:<id>，名字由外面传进来。 */
export const CUSTOM_SYMPTOM_PREFIX = 'custom:'
export const SYMPTOM_MAX_CHARS = 8
export const NOTE_MAX_CHARS = 200

export interface CustomSymptom {
  id: string
  name: string
  /** 删掉以后名字还留着：只在那天本来就选了时显示，以后不能再选。 */
  deleted?: boolean
}

export function customSymptomKey(id: string): string {
  return `${CUSTOM_SYMPTOM_PREFIX}${id}`
}

export function customSymptomId(key: string): string | null {
  return key.startsWith(CUSTOM_SYMPTOM_PREFIX)
    ? key.slice(CUSTOM_SYMPTOM_PREFIX.length)
    : null
}

/** 流量的把手：花苞（默认）/ 小云。 */
export const FLOW_HANDLE_OPTIONS = [
  { value: 'bud', label: '花苞' },
  { value: 'cloud', label: '小云' },
] as const
export type FlowHandle = (typeof FLOW_HANDLE_OPTIONS)[number]['value']

/** 六项开关的英文名和中文名。 */
export const LOG_ITEM_KEYS = [
  'flow',
  'mood',
  'symptoms',
  'discharge',
  'intimacy',
  'note',
] as const
export type LogItemKey = (typeof LOG_ITEM_KEYS)[number]
export type LogItems = Record<LogItemKey, boolean>
export const LOG_ITEM_LABELS: Record<LogItemKey, string> = {
  flow: '流量',
  mood: '心情',
  symptoms: '症状',
  discharge: '分泌物',
  intimacy: '房事',
  note: '备注',
}

export interface DayLog {
  flow: FlowValue
  mood: MoodValue
  symptoms: string[]
  discharge: DischargeValue
  intimacy: IntimacyValue
  protection: ProtectionChoice[]
  note: string | null
}

/** 新建一份「什么都没记」的记录，避免几份表单共用同一个数组。 */
export function createEmptyDayLog(): DayLog {
  return {
    flow: null,
    mood: null,
    symptoms: [],
    discharge: null,
    intimacy: null,
    protection: [],
    note: null,
  }
}

/** 六项都打开（房事是否显示仍由页面决定）。 */
export function createAllLogItems(): LogItems {
  return {
    flow: true,
    mood: true,
    symptoms: true,
    discharge: true,
    intimacy: true,
    note: true,
  }
}

export function flowLabel(value: FlowValue): string {
  if (value === null) return NOT_RECORDED_LABEL
  return FLOW_OPTIONS.find((option) => option.value === value)?.label ?? NOT_RECORDED_LABEL
}

/** 拨杆从左到右对应的档位文字（无、少、中、多）。 */
export const FLOW_WORDS: readonly string[] = FLOW_OPTIONS.map((option) => option.label)

/** 没记给 -1，其余按 FLOW_OPTIONS 顺序从 0 数。 */
export function flowToLever(value: FlowValue): number {
  if (value === null) return -1
  return FLOW_OPTIONS.findIndex((option) => option.value === value)
}

export function leverToFlow(index: number): FlowValue {
  if (index < 0) return null
  return FLOW_OPTIONS[index]?.value ?? null
}

export function moodLabel(value: MoodValue): string {
  if (value === null) return NOT_RECORDED_LABEL
  return MOOD_OPTIONS.find((option) => option.value === value)?.label ?? NOT_RECORDED_LABEL
}

export function moodChoiceFromIndex(index: number): MoodChoice | null {
  return MOOD_OPTIONS[index]?.value ?? null
}

export function moodIndex(value: MoodValue): number {
  if (value === null) return -1
  return MOOD_OPTIONS.findIndex((option) => option.value === value)
}

export function dischargeLabel(value: DischargeValue): string {
  if (value === null) return NOT_RECORDED_LABEL
  return (
    DISCHARGE_OPTIONS.find((option) => option.value === value)?.label ??
    NOT_RECORDED_LABEL
  )
}

export function intimacyLabel(value: IntimacyValue): string {
  if (value === null) return NOT_RECORDED_LABEL
  return (
    INTIMACY_OPTIONS.find((option) => option.value === value)?.label ??
    NOT_RECORDED_LABEL
  )
}

export function protectionLabel(value: ProtectionChoice): string {
  return (
    PROTECTION_OPTIONS.find((option) => option.value === value)?.label ?? value
  )
}

/** 显示某个症状的中文名：内置的直接查，自定义的从外面传进来的清单里找。 */
export function symptomLabel(
  key: string,
  customSymptoms: readonly CustomSymptom[],
): string {
  const builtin = BUILTIN_SYMPTOMS.find((item) => item.key === key)
  if (builtin) return builtin.label
  const id = customSymptomId(key)
  if (id === null) return key
  return customSymptoms.find((item) => item.id === id)?.name ?? key
}

/**
 * 自定义症状里能显示哪些：
 * - 没删的总是显示，方便以后直接点；
 * - 删掉的只在那天本来就选了时显示；
 * - 选了但清单里找不到的，保持原样显示，不悄悄丢掉记录。
 */
export function visibleCustomSymptoms(
  selected: readonly string[],
  customSymptoms: readonly CustomSymptom[],
): CustomSymptom[] {
  const selectedIds = new Set(
    selected
      .map((key) => customSymptomId(key))
      .filter((id): id is string => id !== null),
  )
  const visible: CustomSymptom[] = []
  for (const item of customSymptoms) {
    if (!item.deleted || selectedIds.has(item.id)) visible.push(item)
  }
  const known = new Set(customSymptoms.map((item) => item.id))
  for (const id of selectedIds) {
    if (!known.has(id)) visible.push({ id, name: symptomLabel(customSymptomKey(id), []) })
  }
  return visible
}
