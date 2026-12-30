// 「月经走了」弹窗：最后一天是哪天？不能早于开始、不能晚于今天。
import { useEffect, useRef, useState } from 'react'
import type { PeriodCycleDto } from '../../../shared/schemas/index.ts'
import { BottomSheet } from '../../components/ui/BottomSheet'
import { Button } from '../../components/ui/Button'
import { PeriodWhen } from './PeriodWhen'
import { inclusiveDays, monthDayLabel } from './periodText'

const SHEET_THEME = { mode: 'flower' }

export interface GoneSheetProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  today: string
  cycle: PeriodCycleDto | null
  disabled?: boolean
  onSave: (endDate: string) => void
}

export function GoneSheet({
  open,
  onOpenChange,
  today,
  cycle,
  disabled = false,
  onSave,
}: GoneSheetProps) {
  const [d, setD] = useState(today)
  const [tried, setTried] = useState(false)
  const bodyRef = useRef<HTMLDivElement>(null)
  const start = cycle?.startDate ?? today

  useEffect(() => {
    if (!open) return
    setD(today)
    setTried(false)
  }, [open, today, cycle?.startDate, cycle?.id])

  useEffect(() => {
    if (!tried) return
    const frame = requestAnimationFrame(() => {
      bodyRef.current
        ?.querySelector('.hd-field__error')
        ?.scrollIntoView({ block: 'nearest' })
    })
    return () => cancelAnimationFrame(frame)
  }, [tried])

  if (!cycle) return null
  const bad = !d
    ? '选一下日期'
    : d > today
      ? '还没到这一天'
      : d < start
        ? `不能早于开始那天（${monthDayLabel(start, today)}）`
        : ''
  const n = inclusiveDays(start, d)

  const submit = (): void => {
    if (disabled) return
    if (bad) {
      setTried(true)
      return
    }
    onSave(d)
    onOpenChange(false)
  }

  return (
    <BottomSheet
      open={open}
      onOpenChange={(next) => {
        if (!next) onOpenChange(false)
      }}
      title="最后一天是哪天？"
      theme={SHEET_THEME}
      footer={
        <>
          <Button variant="secondary" block onClick={() => onOpenChange(false)}>
            取消
          </Button>
          <Button variant="primary" block disabled={disabled} onClick={submit}>
            记下来
          </Button>
        </>
      }
    >
      <div ref={bodyRef} className="flex min-w-0 flex-col gap-4">
        <PeriodWhen
          key={`${open}-${cycle.id}-${today}`}
          label="最后一天"
          today={today}
          min={start}
          value={d}
          onChange={setD}
          error={tried ? bad || undefined : undefined}
          disabled={disabled}
        />
        <p className="hd-text-sub hd-num" role="status">
          {bad
            ? tried
              ? ' '
              : bad
            : `${monthDayLabel(start, today)} 到 ${monthDayLabel(d, today)}，一共 ${n} 天`}
        </p>
      </div>
    </BottomSheet>
  )
}
