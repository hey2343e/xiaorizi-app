import { useEffect, useId, useRef, useState } from 'react'
import {
  addCustomTime,
  canAddCustomTime,
  currentHourTimeShanghai,
  formatTime,
  isValidTimeString,
  MAX_CUSTOM_TIMES,
  mergeCommonTimes,
  normalizeCustomTimes,
  parseTimeParts,
  removeCustomTime,
} from '../../../shared/logic/dateTime'
import { BottomSheet } from './BottomSheet'
import type { BottomSheetTheme } from './BottomSheet'
import { Button } from './Button'
import { Icon } from './Icon'
import { Wheel } from './Wheel'
import type { WheelHandle } from './Wheel'

function formatPadded(value: number): string {
  return String(value).padStart(2, '0')
}

type TimeFocusRequest =
  | { kind: 'save'; seq: number }
  | { kind: 'finish'; seq: number }
  | { kind: 'add'; seq: number }
  | { kind: 'own'; index: number; seq: number }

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
  const [editing, setEditing] = useState(false)
  const [freshTime, setFreshTime] = useState('')
  const [focusRequest, setFocusRequest] = useState<TimeFocusRequest | null>(
    null,
  )
  const triggerRef = useRef<HTMLButtonElement>(null)
  const quickRef = useRef<HTMLDivElement>(null)
  const saveRef = useRef<HTMLButtonElement>(null)
  const finishRef = useRef<HTMLButtonElement>(null)
  const addRef = useRef<HTMLButtonElement>(null)
  const focusSeqRef = useRef(0)
  const hourWheelRef = useRef<WheelHandle>(null)
  const minuteWheelRef = useRef<WheelHandle>(null)

  const ownTimes = normalizeCustomTimes(customTimes)
  const ownSet = new Set(ownTimes)
  const allTimes = mergeCommonTimes(ownTimes)
  const draftParts = parseTimeParts(draftTime) ?? { hour: 0, minute: 0 }
  const hasCurrent = allTimes.includes(draftTime)
  const isFull = ownTimes.length >= MAX_CUSTOM_TIMES

  useEffect(() => {
    if (!focusRequest) return
    let button: HTMLButtonElement | null = null
    if (focusRequest.kind === 'save') {
      button = saveRef.current
    } else if (focusRequest.kind === 'finish') {
      button = finishRef.current
    } else if (focusRequest.kind === 'add') {
      button = addRef.current
    } else if (focusRequest.kind === 'own') {
      button =
        quickRef.current?.querySelectorAll<HTMLButtonElement>(
          'button.hd-chip--own',
        )[focusRequest.index] ?? null
    }
    if (!button) return
    button.focus({ preventScroll: true })
    setFocusRequest(null)
  }, [focusRequest, editing, ownTimes.length])

  const openPanel = (): void => {
    const start = isValidTimeString(value)
      ? value
      : currentHourTimeShanghai(Date.now())
    setDraftTime(start)
    setEditing(false)
    setFreshTime('')
    setFocusRequest(null)
    triggerRef.current?.focus({ preventScroll: true })
    setOpen(true)
  }

  const selectQuickTime = (time: string): void => {
    const parts = parseTimeParts(time)
    if (parts) {
      hourWheelRef.current?.rollTo(parts.hour)
      minuteWheelRef.current?.rollTo(parts.minute)
    }
    setDraftTime(time)
  }

  const changeHour = (hour: number): void => {
    setDraftTime((previous) => {
      const parts = parseTimeParts(previous)
      return formatTime(hour, parts?.minute ?? 0)
    })
  }

  const changeMinute = (minute: number): void => {
    setDraftTime((previous) => {
      const parts = parseTimeParts(previous)
      return formatTime(parts?.hour ?? 0, minute)
    })
  }

  const syncCurrentTime = (): string => {
    const hour = hourWheelRef.current?.flush() ?? draftParts.hour
    const minute = minuteWheelRef.current?.flush() ?? draftParts.minute
    const next = formatTime(hour, minute)
    setDraftTime(next)
    return next
  }

  const saveCustomTime = (): void => {
    const time = syncCurrentTime()
    if (!canAddCustomTime(ownTimes, time)) return
    onCustomTimesChange(addCustomTime(ownTimes, time))
    setFreshTime(time)
    setEditing(false)
    focusSeqRef.current += 1
    setFocusRequest({ kind: 'add', seq: focusSeqRef.current })
  }

  const startEditing = (): void => {
    setFreshTime('')
    setEditing(true)
    focusSeqRef.current += 1
    setFocusRequest({
      kind: hasCurrent || isFull ? 'finish' : 'save',
      seq: focusSeqRef.current,
    })
  }

  const finishEditing = (): void => {
    setEditing(false)
    focusSeqRef.current += 1
    setFocusRequest({ kind: 'add', seq: focusSeqRef.current })
  }

  const deleteCustomTime = (time: string): void => {
    const index = ownTimes.indexOf(time)
    const remaining = removeCustomTime(ownTimes, time)
    onCustomTimesChange(remaining)
    focusSeqRef.current += 1
    if (remaining.length > 0) {
      setFocusRequest({
        kind: 'own',
        index: Math.min(Math.max(index, 0), remaining.length - 1),
        seq: focusSeqRef.current,
      })
    } else {
      setFocusRequest({ kind: 'finish', seq: focusSeqRef.current })
    }
  }

  const editMessage = isFull
    ? '最多存 8 个，先点 × 删掉一个。'
    : hasCurrent
      ? '拨到想要的时间，再点「存」。'
      : `拨好了点「存」。${ownTimes.length ? '点 × 可以删掉。' : ''}`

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
                setEditing(false)
                setFreshTime('')
              }}
            >
              取消
            </Button>
            <Button
              variant="primary"
              block
              onClick={() => {
                onValueChange(syncCurrentTime())
                setOpen(false)
                setEditing(false)
                setFreshTime('')
              }}
            >
              确定
            </Button>
          </>
        }
      >
        <div
          className="hd-quick"
          role="group"
          aria-label="常用时间"
          ref={quickRef}
        >
          {allTimes.map((time) => {
            if (editing && ownSet.has(time)) {
              return (
                <button
                  key={`${time}-own`}
                  type="button"
                  className="hd-chip hd-chip--own hd-num"
                  aria-label={`删除 ${time}`}
                  onClick={() => deleteCustomTime(time)}
                >
                  {time}
                  <Icon name="x-small" />
                </button>
              )
            }
            const selected = time === draftTime
            return (
              <button
                key={time}
                type="button"
                className={`hd-chip hd-num${
                  time === freshTime ? ' hd-chip--new' : ''
                }`}
                data-state={selected ? 'on' : 'off'}
                aria-pressed={selected}
                onClick={() => selectQuickTime(time)}
              >
                {time}
              </button>
            )
          })}
          {!editing ? (
            <button
              ref={addRef}
              type="button"
              className="hd-chip--add"
              onClick={startEditing}
            >
              ＋ 自定义
            </button>
          ) : null}
        </div>
        {editing ? (
          <div className="hd-quick__edit">
            <p className="hd-text-sub" role="status">
              {editMessage}
            </p>
            <div>
              <Button
                ref={finishRef}
                variant="text"
                onClick={finishEditing}
              >
                完成
              </Button>
              <Button
                ref={saveRef}
                variant="secondary"
                className="hd-num"
                disabled={hasCurrent || isFull}
                onClick={saveCustomTime}
              >
                {hasCurrent ? '已经有了' : `存 ${draftTime}`}
              </Button>
            </div>
          </div>
        ) : null}
        <div className="hd-wheels" data-sheet-no-drag="">
          <Wheel
            ref={hourWheelRef}
            count={24}
            value={draftParts.hour}
            formatValue={formatPadded}
            onValueChange={changeHour}
            label="小时"
          />
          <b>:</b>
          <Wheel
            ref={minuteWheelRef}
            count={60}
            value={draftParts.minute}
            formatValue={formatPadded}
            onValueChange={changeMinute}
            label="分钟"
          />
        </div>
      </BottomSheet>
    </div>
  )
}
