import { useState } from 'react'
import {
  decodeAllDayReminder,
  encodeAllDayReminder,
} from '../../../shared/schemas/event.ts'
import { BottomSheet } from '../../components/ui/BottomSheet.tsx'
import { Button } from '../../components/ui/Button.tsx'
import { RadioOptions } from '../../components/ui/RadioOptions.tsx'
import { TimeField } from '../../components/ui/TimeField.tsx'

const TIMED_OPTIONS: Array<{ value: string; label: string }> = [
  { value: 'none', label: '不提醒' },
  { value: '0', label: '准时' },
  { value: '5', label: '5 分钟前' },
  { value: '15', label: '15 分钟前' },
  { value: '30', label: '30 分钟前' },
  { value: '60', label: '1 小时前' },
  { value: '1440', label: '1 天前' },
]

type AllDayMode = 'none' | 'previous' | 'same'

export interface RemindSheetProps {
  open: boolean
  allDay: boolean
  value: number | null
  customTimes: readonly string[]
  onCustomTimesChange: (times: string[]) => void
  onClose: () => void
  onSave: (value: number | null) => void
}

export function RemindSheet({
  open,
  allDay,
  value,
  customTimes,
  onCustomTimesChange,
  onClose,
  onSave,
}: RemindSheetProps) {
  const decoded =
    allDay && value !== null ? decodeAllDayReminder(value) : null
  const [timed, setTimed] = useState<string>(
    !allDay && value !== null ? String(value) : 'none',
  )
  const [mode, setMode] = useState<AllDayMode>(decoded?.day ?? 'none')
  const [time, setTime] = useState(decoded?.time ?? '20:00')

  const changeMode = (next: string): void => {
    const modeValue = next === 'previous' || next === 'same' ? next : 'none'
    setMode(modeValue)
    if (modeValue === 'previous') setTime('20:00')
    else if (modeValue === 'same') setTime('08:00')
  }

  const confirm = (): void => {
    if (allDay) {
      if (mode === 'none') {
        onSave(null)
        return
      }
      try {
        onSave(encodeAllDayReminder(mode, time))
      } catch {
        onSave(null)
      }
      return
    }
    onSave(timed === 'none' ? null : Number(timed))
  }

  return (
    <BottomSheet
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
      title="提醒"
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
        {allDay ? (
          <>
            <RadioOptions
              label="提醒"
              value={mode}
              onValueChange={changeMode}
              options={[
                { value: 'none', label: '不提醒' },
                { value: 'previous', label: '前一天' },
                { value: 'same', label: '当天' },
              ]}
            />
            {mode !== 'none' ? (
              <TimeField
                label="几点提醒"
                value={time}
                onValueChange={setTime}
                customTimes={customTimes}
                onCustomTimesChange={onCustomTimesChange}
              />
            ) : null}
          </>
        ) : (
          <RadioOptions
            label="提醒"
            value={timed}
            onValueChange={setTimed}
            options={TIMED_OPTIONS}
          />
        )}
      </div>
    </BottomSheet>
  )
}
