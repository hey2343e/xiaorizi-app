import { useState } from 'react'
import { dailyReminderSchedule } from '../../../shared/logic/dailyReminder.ts'
import type { Notify } from '../../../shared/schemas/index.ts'
import { BottomSheet } from '../../components/ui/BottomSheet.tsx'
import { Button } from '../../components/ui/Button.tsx'
import { Card } from '../../components/ui/Card.tsx'
import { RadioOptions } from '../../components/ui/RadioOptions.tsx'
import { TimeField } from '../../components/ui/TimeField.tsx'
import {
  DAILY_START_OPTIONS,
  dailySettingsFromValue,
  dailySheetSubtitle,
  dailyWechatPreview,
  encodeDailySettings,
  type DailyStartValue,
} from './deadlineDaily.ts'
import type { EventFormState } from './eventForm.ts'

export interface DailyReminderSheetProps {
  open: boolean
  form: EventFormState
  notify: Notify | null
  now: number
  timeZone: string
  customTimes: readonly string[]
  onCustomTimesChange: (times: string[]) => void
  onClose: () => void
  onConfirm: (value: number) => void
}

export function DailyReminderSheet({
  open,
  form,
  notify,
  now,
  timeZone,
  customTimes,
  onCustomTimesChange,
  onClose,
  onConfirm,
}: DailyReminderSheetProps) {
  const initial = dailySettingsFromValue(form.deadlineRemindMinutes)
  const [start, setStart] = useState<DailyStartValue>(initial.start)
  const [time, setTime] = useState(initial.time)

  const value = encodeDailySettings({ start, time })
  const previewForm: EventFormState = {
    ...form,
    deadlineRemindMinutes: value,
  }
  const schedule = dailyReminderSchedule({
    deadlineDate: form.date,
    deadlineTime: form.deadlineTime,
    value,
    now,
    timeZone,
  })
  const subtitle = dailySheetSubtitle({
    form: previewForm,
    notify,
    schedule,
  })
  const wechatText = dailyWechatPreview({
    form: previewForm,
    notify,
    schedule,
  })

  return (
    <BottomSheet
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
      title="每天提醒"
      footer={
        <>
          <Button variant="secondary" block onClick={onClose}>
            取消
          </Button>
          <Button
            variant="primary"
            block
            onClick={() => onConfirm(encodeDailySettings({ start, time }))}
          >
            确定
          </Button>
        </>
      }
    >
      <div className="flex min-w-0 flex-col gap-4">
        <TimeField
          label="每天几点"
          value={time}
          onValueChange={setTime}
          customTimes={customTimes}
          onCustomTimesChange={onCustomTimesChange}
        />
        <div className="flex min-w-0 flex-col gap-2">
          <p className="hd-text-strong">从哪天开始</p>
          <RadioOptions
            label="从哪天开始"
            value={start}
            onValueChange={(next) => setStart(next as DailyStartValue)}
            options={DAILY_START_OPTIONS.map((option) => ({
              value: option.value,
              label: option.label,
            }))}
          />
          <p className="hd-text-sub hd-num" role="status">
            {subtitle}
          </p>
        </div>
        {wechatText !== null ? (
          <Card>
            <p className="hd-text-sub">微信里会看到</p>
            <p className="hd-text-body hd-num whitespace-pre-line wrap-anywhere">
              {wechatText}
            </p>
          </Card>
        ) : null}
        <p className="hd-text-sub" style={{ margin: 0 }}>
          和别的提醒选同一个时间，会合成一条发，省条数
        </p>
      </div>
    </BottomSheet>
  )
}
