// 今日记录的字段、取值和中文名字。
// 取值和类型以 shared/schemas/period.ts 为准，这里只保留界面用的中文名和辅助函数。
import {
  BUILTIN_SYMPTOMS as SHARED_BUILTIN_SYMPTOMS,
  CUSTOM_SYMPTOM_NAME_MAX_LENGTH,
  DISCHARGE_VALUES,
  FLOW_VALUES,
  INTIMACY_VALUES,
  MOOD_VALUES,
  PERIOD_NOTE_MAX_LENGTH,
  PROTECTION_VALUES,
  type BuiltinSymptomKey,
  type PeriodDischarge,
  type PeriodFlow,
  type PeriodIntimacy,
  type PeriodLogDto,
  type PeriodMood,
  type PeriodProtection,
} from '../../../shared/schemas/index.ts'
import {
  FLOW_HANDLES,
  type FlowHandle,
} from '../../../shared/schemas/period-items.ts'

export const NOT_RECORDED_LABEL = '没记'
export const MOOD_UNSET_PROMPT = '心情怎么样'

/** 流量：没记是 null，「无」是 none，两者不能混在一起。 */
export const FLOW_OPTIONS = FLOW_VALUES.map((value) => ({
  value,
  label:
    value === 'none'
      ? '无'
      : value === 'light'
        ? '少'
        : value === 'medium'
          ? '中'
          : '多',
}))
export type FlowChoice = PeriodFlow
export type FlowValue = FlowChoice | null

/** 心情：从正上方顺时针排。 */
const MOOD_LABELS: Record<PeriodMood, string> = {
  happy: '开心',
  calm: '平静',
  sensitive: '敏感',
  low: '失落',
  anxious: '焦虑',
  annoyed: '烦躁',
  angry: '愤怒',
}
export const MOOD_OPTIONS = MOOD_VALUES.map((value) => ({
  value,
  label: MOOD_LABELS[value],
}))
export type MoodChoice = PeriodMood
export type MoodValue = MoodChoice | null

/** 内分泌物：没记是 null，「无」是 none。 */
const DISCHARGE_LABELS: Record<PeriodDischarge, string> = {
  none: '无',
  sticky: '黏稠',
  milky: '乳白',
  stretchy: '透明拉丝',
  other: '其他',
}
export const DISCHARGE_OPTIONS = DISCHARGE_VALUES.map((value) => ({
  value,
  label: DISCHARGE_LABELS[value],
}))
export type DischargeChoice = PeriodDischarge
export type DischargeValue = DischargeChoice | null

/** 房事：没记是 null，「无」是 none。 */
export const INTIMACY_OPTIONS = INTIMACY_VALUES.map((value) => ({
  value,
  label: value === 'none' ? '无' : '有',
}))
export type IntimacyChoice = PeriodIntimacy
export type IntimacyValue = IntimacyChoice | null

/** 保护措施：前三个可多选，「没有」和它们互斥，也可以都不填。 */
const PROTECTION_LABELS: Record<PeriodProtection, string> = {
  condom: '避孕套',
  pill: '避孕药',
  other: '其他',
  none: '没有',
}
/** 界面顺序：避孕套、避孕药、其他、没有（和原型、docs/02 一致）。 */
const PROTECTION_ORDER: readonly PeriodProtection[] = [
  'condom',
  'pill',
  'other',
  'none',
]
export const PROTECTION_OPTIONS = PROTECTION_ORDER.filter((value) =>
  PROTECTION_VALUES.includes(value),
).map((value) => ({
  value,
  label: PROTECTION_LABELS[value],
}))
export type ProtectionChoice = PeriodProtection
export const PROTECTION_LABEL = '保护措施'
export const PROTECTION_NONE = 'none' as const

export const FLOW_NONE = 'none' as const
export const DISCHARGE_NONE = 'none' as const
export const INTIMACY_NONE = 'none' as const
export const INTIMACY_HAD = 'had' as const

export function isIntimacyHad(value: IntimacyValue): boolean {
  return value === INTIMACY_HAD
}

/** 经期外问「是来了吗？」只在记了少、中、多时出现。 */
export function isFlowRecorded(value: FlowValue): boolean {
  return value !== null && value !== FLOW_NONE
}

/** 内置症状：英文名和中文名都来自后台那一份。 */
export const BUILTIN_SYMPTOMS = SHARED_BUILTIN_SYMPTOMS.map((item) => ({
  key: item.key,
  label: item.name,
}))
export type { BuiltinSymptomKey }

/** 自己加的症状写 custom:<id>，名字由外面传进来。 */
export const CUSTOM_SYMPTOM_PREFIX = 'custom:'
export const SYMPTOM_MAX_CHARS = CUSTOM_SYMPTOM_NAME_MAX_LENGTH
export const NOTE_MAX_CHARS = PERIOD_NOTE_MAX_LENGTH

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
export const FLOW_HANDLE_OPTIONS = FLOW_HANDLES.map((value) => ({
  value,
  label: value === 'bud' ? '花苞' : '小云',
}))
export type { FlowHandle }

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

/** 和后台每日记录 DTO 的字段一致，只是没有 date。 */
export type DayLog = Omit<PeriodLogDto, 'date'>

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
