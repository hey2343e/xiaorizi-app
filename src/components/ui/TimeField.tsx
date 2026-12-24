import { useId, useRef, useState } from 'react'
import {
  currentHourTimeShanghai,
  isValidTimeString,
} from '../../../shared/logic/dateTime'
import { BottomSheet } from './BottomSheet'
import type { BottomSheetTheme } from './BottomSheet'
import { Button } from './Button'
import { Icon } from './Icon'
import { TimePanel } from './TimePanel'
import type { TimePanelHandle } from './TimePanel'

export interface TimeFieldProps {
  id?: string
  label: string
  value: string
  onValueChange: (value: string) => void
  customTimes: readonly string[]
  onCustomTimesChange: (times: string[]) => void
  error?: string
  note?: string
  disabled?: boolean
  className?: string
  theme?: BottomSheetTheme
}

export function TimeField({
  id,
  label,
  value,
  onValueChange,
  customTimes,
  onCustomTimesChange,
  error,
  note,
  disabled = false,
  className,
  theme,
}: TimeFieldProps) {
  const autoId = useId()
  const fieldId = id ?? autoId
  const errorId = `${fieldId}-error`
  const noteId = `${fieldId}-note`
  const descriptionId = error ? errorId : note ? noteId : undefined
  const describedBy = descriptionId || undefined
  const timeDisplay = isValidTimeString(value) ? value : ''
  const ariaLabel = `${label}：${timeDisplay || '未选'}`

  const [open, setOpen] = useState(false)
  const [draftTime, setDraftTime] = useState('00:00')
  const triggerRef = useRef<HTMLButtonElement>(null)
  const panelRef = useRef<TimePanelHandle>(null)

  const openPanel = (): void => {
    const start = isValidTimeString(value)
      ? value
      : currentHourTimeShanghai(Date.now())
    setDraftTime(start)
    triggerRef.current?.focus({ preventScroll: true })
    setOpen(true)
  }

  const inputClass = ['hd-input', 'hd-input--pick', className]
    .filter(Boolean)
    .join(' ')

  return (
    <div className="hd-field">
      <label className="hd-field__label" htmlFor={fieldId}>
        {label}
      </label>
      <button
        ref={triggerRef}
        type="button"
        id={fieldId}
        className={inputClass}
        disabled={disabled}
        aria-label={ariaLabel}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy}
        onClick={openPanel}
      >
        <span className={timeDisplay ? 'hd-num' : 'hd-num text-placeholder'}>
          {timeDisplay || '选时间'}
        </span>
        <Icon name="clock" />
      </button>
      {error ? (
        <div id={errorId} className="hd-field__error">
          <Icon name="alert" />
          {error}
        </div>
      ) : note ? (
        <div id={noteId} className="hd-field__note">
          {note}
        </div>
      ) : null}
      <BottomSheet
        open={open}
        onOpenChange={(next) => {
          if (!next) setOpen(false)
        }}
        title="选时间"
        theme={theme}
        footer={
          <>
            <Button
              variant="secondary"
              block
              onClick={() => {
                setOpen(false)
              }}
            >
              取消
            </Button>
            <Button
              variant="primary"
              block
              onClick={() => {
                const next = panelRef.current?.flush() ?? draftTime
                onValueChange(next)
                setOpen(false)
              }}
            >
              确定
            </Button>
          </>
        }
      >
        <TimePanel
          ref={panelRef}
          value={draftTime}
          onValueChange={setDraftTime}
          customTimes={customTimes}
          onCustomTimesChange={onCustomTimesChange}
        />
      </BottomSheet>
    </div>
  )
}
