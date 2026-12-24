import { useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react'
import type { Ref } from 'react'
import {
  addCustomTime,
  canAddCustomTime,
  formatTime,
  MAX_CUSTOM_TIMES,
  mergeCommonTimes,
  normalizeCustomTimes,
  parseTimeParts,
  removeCustomTime,
} from '../../../shared/logic/dateTime'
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

export interface TimePanelHandle {
  /** 立刻取滚轮当前最近的一格，返回整理好的 HH:mm。 */
  flush: () => string
}

export interface TimePanelProps {
  value: string
  onValueChange: (value: string) => void
  customTimes: readonly string[]
  onCustomTimesChange: (times: string[]) => void
  /** 常用时间和「＋ 自定义」；截止日期只用滚轮时传 false。 */
  showQuick?: boolean
  /** 常用时间没存上时，在常用时间和滚轮之间显示的一行错误。 */
  quickError?: string
  ref?: Ref<TimePanelHandle>
}

/**
 * 选时间面板：常用时间（含 ＋ 自定义）和两个小时/分钟滚轮。
 * TimeField 和消息提醒改时间的弹窗共用这一份。
 */
export function TimePanel({
  value,
  onValueChange,
  customTimes,
  onCustomTimesChange,
  showQuick = true,
  quickError,
  ref,
}: TimePanelProps) {
  const valueRef = useRef(value)
  valueRef.current = value
  const [editing, setEditing] = useState(false)
  const [freshTime, setFreshTime] = useState('')
  const [focusRequest, setFocusRequest] = useState<TimeFocusRequest | null>(
    null,
  )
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
  const draftParts = parseTimeParts(value) ?? { hour: 0, minute: 0 }
  const hasCurrent = allTimes.includes(value)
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

  const setTime = (next: string): void => {
    valueRef.current = next
    onValueChange(next)
  }

  const selectQuickTime = (time: string): void => {
    const parts = parseTimeParts(time)
    if (parts) {
      hourWheelRef.current?.rollTo(parts.hour)
      minuteWheelRef.current?.rollTo(parts.minute)
    }
    setTime(time)
  }

  const changeHour = (hour: number): void => {
    const parts = parseTimeParts(valueRef.current) ?? { hour: 0, minute: 0 }
    setTime(formatTime(hour, parts.minute))
  }

  const changeMinute = (minute: number): void => {
    const parts = parseTimeParts(valueRef.current) ?? { hour: 0, minute: 0 }
    setTime(formatTime(parts.hour, minute))
  }

  const syncCurrentTime = useCallback((): string => {
    const parts = parseTimeParts(valueRef.current) ?? { hour: 0, minute: 0 }
    const hour = hourWheelRef.current?.flush() ?? parts.hour
    const minute = minuteWheelRef.current?.flush() ?? parts.minute
    const next = formatTime(hour, minute)
    valueRef.current = next
    onValueChange(next)
    return next
  }, [onValueChange])

  useImperativeHandle(ref, () => ({ flush: syncCurrentTime }), [
    syncCurrentTime,
  ])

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

  return (
    <>
      {showQuick ? (
        <>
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
              const selected = time === value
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
                  {hasCurrent ? '已经有了' : `存 ${value}`}
                </Button>
              </div>
            </div>
          ) : null}
        </>
      ) : null}
      {quickError ? (
        <div className="hd-field__error" role="alert">
          <Icon name="alert" />
          {quickError}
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
    </>
  )
}
