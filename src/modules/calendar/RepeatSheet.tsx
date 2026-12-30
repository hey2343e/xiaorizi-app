import { useRef, useState } from 'react'
import {
  addMonths,
  formatDateLabel,
  parseDateParts,
  weekdayIndexMonday,
  type CustomDate,
} from '../../../shared/logic/dateTime.ts'
import {
  WEEKDAYS,
  buildRule,
  firstOccurrence,
  type CustomUnit,
  type RecurrenceEnd,
  type RecurrenceOption,
  type Weekday,
} from '../../../shared/logic/recurrence.ts'
import { recurrenceText } from '../../../shared/logic/recurrenceText.ts'
import type { PagerKind } from '../../design/assets/monthPager.ts'
import { BottomSheet } from '../../components/ui/BottomSheet.tsx'
import { Button } from '../../components/ui/Button.tsx'
import { DateField } from '../../components/ui/DateField.tsx'
import { Icon } from '../../components/ui/Icon.tsx'
import { Input } from '../../components/ui/Input.tsx'
import { RadioOptions } from '../../components/ui/RadioOptions.tsx'
import { ToggleOptions } from '../../components/ui/ToggleOptions.tsx'
import { Wheel } from '../../components/ui/Wheel.tsx'
import type { WheelHandle } from '../../components/ui/Wheel.tsx'
import { applyRepeatChoice, resolveRepeatDates } from './eventRepeat.ts'
import { scrollToFirstFieldError } from './eventUi.ts'
import {
  canConvertDeadlineToDaily,
  deadlineRepeatSubtitle,
  deadlineToDailyPrompt,
} from './deadlineDaily.ts'

const WEEKDAY_LABELS = ['一', '二', '三', '四', '五', '六', '日'] as const
const UNITS: Array<{ value: CustomUnit; label: string }> = [
  { value: 'day', label: '天' },
  { value: 'week', label: '周' },
  { value: 'month', label: '个月' },
  { value: 'year', label: '年' },
]
const NEVER_MESSAGE = '这样一次都轮不到，换个星期或者晚一点结束'

type EndType = RecurrenceEnd['type']

interface BadRepeat {
  where: 'days' | 'count' | 'until' | 'end'
  text: string
}

function normalizedRuleOption(
  date: string,
  option: RecurrenceOption,
): RecurrenceOption {
  const day = parseDateParts(date)?.day
  if (option.type === 'monthly' || option.type === 'yearly') {
    return option.monthday === day ? { type: option.type } : option
  }
  if (
    option.type === 'custom' &&
    (option.unit === 'month' || option.unit === 'year') &&
    option.monthday !== undefined &&
    option.monthday === day
  ) {
    return {
      type: 'custom',
      n: option.n,
      unit: option.unit,
      ...(option.weekdays !== undefined
        ? { weekdays: [...option.weekdays] }
        : {}),
      end: option.end,
    }
  }
  return option
}

function checkRepeat(
  date: string,
  validationDate: string,
  option: RecurrenceOption,
  countText: string,
  endType: EndType,
): BadRepeat | null {
  if (option.type !== 'custom') return null
  if (option.unit === 'week' && (!option.weekdays || option.weekdays.length === 0)) {
    return { where: 'days', text: '至少选一天' }
  }
  if (
    endType === 'count' &&
    !(/^\d+$/.test(countText) && Number(countText) >= 1 && Number(countText) <= 999)
  ) {
    return { where: 'count', text: '填 1 到 999 的数字' }
  }
  if (endType === 'until' && option.end.type === 'until' && option.end.date < date) {
    return { where: 'until', text: '最后一天不能比第一天早' }
  }
  try {
    const normalized = normalizedRuleOption(validationDate, option)
    if (
      firstOccurrence(
        validationDate,
        buildRule(validationDate, normalized),
      ) === null
    ) {
      return { where: 'end', text: NEVER_MESSAGE }
    }
  } catch (error) {
    if (error instanceof RangeError) {
      const message = error.message.includes('一次都轮不到')
        ? NEVER_MESSAGE
        : error.message
      return {
        where: endType === 'until' ? 'until' : endType === 'count' ? 'count' : 'end',
        text: message,
      }
    }
    throw error
  }
  return null
}

function firstOccurrenceOrNull(
  validationDate: string,
  option: RecurrenceOption,
): string | null {
  try {
    return firstOccurrence(
      validationDate,
      buildRule(validationDate, normalizedRuleOption(validationDate, option)),
    )
  } catch {
    return null
  }
}

export interface RepeatSheetProps {
  open: boolean
  date: string
  originalDate: string
  value: RecurrenceOption
  originalRepeat: RecurrenceOption
  initialDate: string
  today: string
  /** 截止的重复：标题写「重复截止」，还多一段小字和「改成每天提醒」。 */
  dead?: boolean
  customDates: readonly CustomDate[]
  onCustomDatesChange: (dates: CustomDate[]) => void
  pagerKind: PagerKind
  onClose: () => void
  onSave: (option: RecurrenceOption) => void
  /** 重复截止里点了「改成每天提醒」：父组件把重复改回不重复、打开每天提醒并关掉这个弹窗。 */
  onToDaily?: () => void
}

export function RepeatSheet({
  open,
  date,
  originalDate,
  value,
  originalRepeat,
  initialDate,
  today,
  dead = false,
  customDates,
  onCustomDatesChange,
  pagerKind,
  onClose,
  onSave,
  onToDaily,
}: RepeatSheetProps) {
  const custom = value.type === 'custom' ? value : null
  const referenceDate = resolveRepeatDates({
    initialDate,
    originalDate,
    formDate: date,
  }).referenceDate
  const [type, setType] = useState<string>(value.type)
  const [n, setN] = useState(custom?.n ?? 2)
  const [unit, setUnit] = useState<CustomUnit>(custom?.unit ?? 'week')
  const [days, setDays] = useState<string[]>(
    custom?.weekdays
      ? [...custom.weekdays]
      : [WEEKDAYS[weekdayIndexMonday(referenceDate)]],
  )
  const [end, setEnd] = useState<EndType>(custom?.end.type ?? 'never')
  const [until, setUntil] = useState(
    custom?.end.type === 'until'
      ? custom.end.date
      : addMonths(referenceDate, 3),
  )
  const [count, setCount] = useState(
    custom?.end.type === 'count' ? String(custom.end.count) : '10',
  )
  const [tried, setTried] = useState(false)
  const nWheel = useRef<WheelHandle>(null)
  const unitWheel = useRef<WheelHandle>(null)

  const resolve = (choice: RecurrenceOption): RecurrenceOption =>
    applyRepeatChoice(originalRepeat, choice, {
      formDate: date,
      initialDate,
      originalDate,
    })

  const unitValue = UNITS.findIndex((item) => item.value === unit) + 1

  const make = (nValue = n, unitValueArg = unit): RecurrenceOption => {
    if (type !== 'custom') {
      return resolve({ type } as RecurrenceOption)
    }
    const endValue: RecurrenceEnd =
      end === 'until'
        ? { type: 'until', date: until }
        : end === 'count'
          ? { type: 'count', count: Number(count) }
          : { type: 'never' }
    const option: RecurrenceOption = {
      type: 'custom',
      n: nValue,
      unit: unitValueArg,
      ...(unitValueArg === 'week'
        ? {
            weekdays: WEEKDAYS.filter((weekday) =>
              days.includes(weekday),
            ) as Weekday[],
          }
        : {}),
      end: endValue,
    }
    return resolve(option)
  }

  const current = make()
  const bad = checkRepeat(referenceDate, referenceDate, current, count, end)
  const first =
    !bad && current.type !== 'none'
      ? firstOccurrenceOrNull(referenceDate, current)
      : null
  const preview = bad
    ? null
    : `${recurrenceText(referenceDate, current, { long: true, today })}${
        first && first !== referenceDate && first > referenceDate
          ? `。第一次是 ${formatDateLabel(first, today)}`
          : ''
      }`

  const confirm = (): void => {
    let last: RecurrenceOption
    if (type === 'custom') {
      const nValue = nWheel.current?.flush() ?? n
      const wheelUnit = unitWheel.current?.flush() ?? unitValue
      const nextUnit = UNITS[wheelUnit - 1]?.value ?? unit
      setN(nValue)
      setUnit(nextUnit)
      last = make(nValue, nextUnit)
    } else {
      last = make()
    }
    if (checkRepeat(referenceDate, referenceDate, last, count, end)) {
      setTried(true)
      scrollToFirstFieldError()
      return
    }
    onSave(last)
  }

  const presetOptions: RecurrenceOption[] = [
    { type: 'none' },
    { type: 'daily' },
    { type: 'workday' },
    { type: 'weekly' },
    { type: 'monthly' },
    { type: 'yearly' },
  ]

  return (
    <BottomSheet
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
      title={dead ? '重复截止' : '重复'}
      footer={
        <>
          <Button variant="secondary" block onClick={onClose}>
            取消
          </Button>
          <Button variant="primary" block onClick={confirm}>
            确定
          </Button>
        </>
      }
    >
      <div className="flex min-w-0 flex-col gap-4">
        <RadioOptions
          label="重复"
          value={type}
          onValueChange={setType}
          options={[
            ...presetOptions.map((option) => ({
              value: option.type,
              label: recurrenceText(referenceDate, resolve(option)),
            })),
            { value: 'custom', label: '自定义' },
          ]}
        />
        {dead && type !== 'none' && type !== 'custom' ? (
          <p className="hd-text-sub hd-num" role="status">
            {deadlineRepeatSubtitle(date, recurrenceText(date, current))}
          </p>
        ) : null}
        {dead && canConvertDeadlineToDaily(type, unit) ? (
          <div className="hd-card flex min-w-0 flex-col gap-3">
            <p className="hd-text-body" style={{ margin: 0 }}>
              {deadlineToDailyPrompt(date)}
            </p>
            <Button variant="secondary" block onClick={onToDaily}>
              改成每天提醒
            </Button>
          </div>
        ) : null}
        {type === 'custom' ? (
          <>
            <div className="flex min-w-0 flex-col gap-2">
              <p className="hd-text-strong">隔多久</p>
              <div className="hd-wheels" data-sheet-no-drag="">
                <Wheel
                  ref={nWheel}
                  count={99}
                  min={1}
                  value={n}
                  formatValue={(value) => `每 ${value}`}
                  label="隔几"
                  onValueChange={setN}
                />
                <b />
                <Wheel
                  ref={unitWheel}
                  count={4}
                  min={1}
                  value={unitValue}
                  formatValue={(value) => UNITS[value - 1]?.label ?? ''}
                  label="单位"
                  onValueChange={(value) =>
                    setUnit(UNITS[value - 1]?.value ?? 'week')
                  }
                />
              </div>
            </div>
            {unit === 'week' ? (
              <div className="flex min-w-0 flex-col gap-2">
                <p className="hd-text-strong">星期几</p>
                <ToggleOptions
                  label="星期几"
                  className="hd-options--week"
                  value={days}
                  onValueChange={setDays}
                  error={tried && bad?.where === 'days' ? bad.text : undefined}
                  options={WEEKDAYS.map((weekday, index) => ({
                    value: weekday,
                    label: WEEKDAY_LABELS[index] ?? '',
                  }))}
                />
              </div>
            ) : null}
            <div className="flex min-w-0 flex-col gap-2">
              <p className="hd-text-strong">到什么时候</p>
              <RadioOptions
                label="到什么时候"
                value={end}
                onValueChange={(value) => setEnd(value as EndType)}
                options={[
                  { value: 'never', label: '一直重复' },
                  { value: 'until', label: '到某一天' },
                  { value: 'count', label: '重复几次' },
                ]}
              />
              {end === 'until' ? (
                <DateField
                  label="最后一天"
                  value={until}
                  onValueChange={setUntil}
                  customDates={customDates}
                  onCustomDatesChange={onCustomDatesChange}
                  pagerKind={pagerKind}
                  error={tried && bad?.where === 'until' ? bad.text : undefined}
                />
              ) : null}
              {end === 'count' ? (
                <Input
                  label="一共几次"
                  inputMode="numeric"
                  maxLength={3}
                  value={count}
                  onChange={(event) => setCount(event.target.value)}
                  error={tried && bad?.where === 'count' ? bad.text : undefined}
                />
              ) : null}
              {tried && bad?.where === 'end' ? (
                <div className="hd-field__error" role="alert">
                  <Icon name="alert" />
                  {bad.text}
                </div>
              ) : null}
            </div>
            {preview ? (
              <p className="hd-text-sub hd-num" role="status">
                {preview}
              </p>
            ) : null}
          </>
        ) : null}
      </div>
    </BottomSheet>
  )
}
