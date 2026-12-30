// 「今天 / 昨天 / 前天 / 别的日子」日期选择条，三个弹窗共用。
import { useEffect, useState } from 'react'
import { addDays } from '../../../shared/logic/dateTime.ts'
import { DateField } from '../../components/ui/DateField'
import { Icon } from '../../components/ui/Icon'
import { RadioOptions } from '../../components/ui/RadioOptions'
import { usePrefs } from '../prefs/prefs-context'

const OTHER_VALUE = '__other__'
const SHEET_THEME = { mode: 'flower' }

export interface PeriodWhenProps {
  label: string
  today: string
  min?: string
  value: string
  onChange: (date: string) => void
  error?: string
  disabled?: boolean
  /** 打开或切换日子时重置「别的日子」，由外面给个 key 也可以。 */
  resetKey?: string
}

export function PeriodWhen({
  label,
  today,
  min,
  value,
  onChange,
  error,
  disabled = false,
  resetKey,
}: PeriodWhenProps) {
  const { customDates, updateCustomDates } = usePrefs()
  const near = (
    [
      [today, '今天'],
      [addDays(today, -1), '昨天'],
      [addDays(today, -2), '前天'],
    ] as Array<[string, string]>
  ).filter(([date]) => !min || date >= min)
  const [other, setOther] = useState(
    () => !near.some(([date]) => date === value),
  )

  useEffect(() => {
    setOther(!near.some(([date]) => date === value))
    // 只在弹窗里的日期被外面重置时跟着换。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resetKey])

  const options = [
    ...near.map(([date, text]) => ({ value: date, label: text })),
    { value: OTHER_VALUE, label: '别的日子' },
  ]

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <RadioOptions
        label={label}
        value={other ? OTHER_VALUE : value}
        options={options}
        disabled={disabled}
        onValueChange={(next) => {
          if (next === OTHER_VALUE) {
            setOther(true)
            return
          }
          setOther(false)
          onChange(next)
        }}
      />
      {other ? (
        <DateField
          label="日期"
          value={value}
          onValueChange={onChange}
          customDates={customDates ?? []}
          onCustomDatesChange={updateCustomDates}
          theme={SHEET_THEME}
          disabled={disabled}
          maxDate={today}
          error={error}
        />
      ) : error ? (
        <p className="hd-field__error" role="alert">
          <Icon name="alert" />
          {error}
        </p>
      ) : null}
    </div>
  )
}
