// 第一次用：先填三样（docs/02 第 10.2 节）。填好的三样交给外面一起存。
import { useState } from 'react'
import {
  USUAL_CYCLE_MAX,
  USUAL_CYCLE_MIN,
  USUAL_PERIOD_MAX,
  USUAL_PERIOD_MIN,
} from '../../../shared/schemas/index.ts'
import {
  createFirstCycle,
  predictPeriod,
} from '../../../shared/logic/period.ts'
import { Button } from '../../components/ui/Button'
import { DateField } from '../../components/ui/DateField'
import { Icon } from '../../components/ui/Icon'
import { usePrefs } from '../prefs/prefs-context'
import { Stepper } from './Stepper'
import { monthDayLabel, daysBetween, weekdayLabel } from './periodText'

const SHEET_THEME = { mode: 'flower' }
const DEFAULT_CYCLE = 28
const DEFAULT_PERIOD = 5

export interface FlowerSetupProps {
  today: string
  disabled: boolean
  initialCycleDays: number | null
  initialPeriodDays: number | null
  saving: boolean
  error: string | null
  onSkip: () => void
  onSave: (startDate: string, cycleDays: number, periodDays: number) => void
}

export function FlowerSetup({
  today,
  disabled,
  initialCycleDays,
  initialPeriodDays,
  saving,
  error,
  onSkip,
  onSave,
}: FlowerSetupProps) {
  const { customDates, updateCustomDates } = usePrefs()
  const [d, setD] = useState('')
  const [cycleDays, setCycleDays] = useState(
    initialCycleDays ?? DEFAULT_CYCLE,
  )
  const [periodDays, setPeriodDays] = useState(
    initialPeriodDays ?? DEFAULT_PERIOD,
  )
  const [tried, setTried] = useState(false)

  const bad = !d
    ? '选一下最近一次是哪天来的'
    : d > today
      ? '还没到这一天'
      : ''
  const firstCycle = bad ? null : createFirstCycle(d, periodDays, today)
  const prediction =
    firstCycle === null
      ? null
      : predictPeriod(
          [firstCycle],
          today,
          { cycleDays, periodDays },
        )
  const n = prediction ? daysBetween(prediction.nextStart, today) : 0

  const submit = (): void => {
    if (disabled || saving) return
    if (bad) {
      setTried(true)
      return
    }
    onSave(d, cycleDays, periodDays)
  }

  const off = disabled || saving

  return (
    <section
      className="hd-card hd-status"
      data-setup=""
      aria-label="先填三样"
    >
      <div>
        <h2 className="hd-text-headline">先填三样，马上就能预测</h2>
        <p className="hd-text-sub">记不清就填个大概，以后记的会自动算准。</p>
      </div>
      <DateField
        label="最近一次哪天来的"
        value={d}
        onValueChange={setD}
        customDates={customDates ?? []}
        onCustomDatesChange={updateCustomDates}
        theme={SHEET_THEME}
        disabled={off}
        maxDate={today}
        error={(tried || d) && bad ? bad : undefined}
      />
      <div className="hd-steprow">
        <span className="hd-text-body">一般多久来一次</span>
        <Stepper
          label="一般多久来一次"
          value={cycleDays}
          min={USUAL_CYCLE_MIN}
          max={USUAL_CYCLE_MAX}
          onChange={setCycleDays}
          disabled={off}
        />
      </div>
      <div className="hd-steprow">
        <span className="hd-text-body">一次来几天</span>
        <Stepper
          label="一次来几天"
          value={periodDays}
          min={USUAL_PERIOD_MIN}
          max={USUAL_PERIOD_MAX}
          onChange={setPeriodDays}
          disabled={off}
        />
      </div>
      {firstCycle ? (
        <p className="hd-text-sub hd-num" role="status">
          {prediction
            ? n >= 0
              ? `预计下次 ${monthDayLabel(prediction.nextStart, today)} ${weekdayLabel(prediction.nextStart)}来`
              : `算下来应该 ${monthDayLabel(prediction.nextStart, today)} ${weekdayLabel(prediction.nextStart)}来，已经晚了 ${-n} 天`
            : '隔得有点久，先不预测，下次来了再接着估'}
        </p>
      ) : null}
      {error ? (
        <p className="hd-field__error" role="alert">
          <Icon name="alert" />
          {error}
        </p>
      ) : null}
      <div className="hd-status__end">
        <Button variant="text" disabled={saving} onClick={onSkip}>
          先不填
        </Button>
        <Button variant="primary" disabled={off} onClick={submit}>
          填好了
        </Button>
      </div>
    </section>
  )
}
