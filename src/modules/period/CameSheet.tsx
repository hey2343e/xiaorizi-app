// 「月经来了」弹窗：哪天来的？不到 10 天先问「是不是点错了？」。
import { useEffect, useRef, useState } from 'react'
import type { PeriodCycleDto } from '../../../shared/schemas/index.ts'
import { OVERLAP_MESSAGE } from '../../../shared/schemas/index.ts'
import {
  MAX_COUNTED_CYCLE_DAYS,
  isStartTooSoon,
  hasCycleOverlap,
} from '../../../shared/logic/period.ts'
import { BottomSheet } from '../../components/ui/BottomSheet'
import { Button } from '../../components/ui/Button'
import { PeriodWhen } from './PeriodWhen'
import { daysBetween, monthDayLabel } from './periodText'

const SHEET_THEME = { mode: 'flower' }

export interface CameSheetProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  today: string
  cycles: readonly PeriodCycleDto[]
  initialDate?: string
  disabled?: boolean
  onCreate: (startDate: string) => void
  onResume: (cycle: PeriodCycleDto) => void
}

export function CameSheet({
  open,
  onOpenChange,
  today,
  cycles,
  initialDate,
  disabled = false,
  onCreate,
  onResume,
}: CameSheetProps) {
  const [d, setD] = useState(initialDate ?? today)
  const [tried, setTried] = useState(false)
  const [ask, setAsk] = useState(false)
  const bodyRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    setD(initialDate ?? today)
    setTried(false)
    setAsk(false)
  }, [open, initialDate, today])

  useEffect(() => {
    if (!tried) return
    const frame = requestAnimationFrame(() => {
      bodyRef.current
        ?.querySelector('.hd-field__error')
        ?.scrollIntoView({ block: 'nearest' })
    })
    return () => cancelAnimationFrame(frame)
  }, [tried])

  const before = cycles.reduce<PeriodCycleDto | null>((best, cycle) => {
    if (cycle.startDate >= d) return best
    if (!best || cycle.startDate > best.startDate) return cycle
    return best
  }, null)
  const gap = before ? daysBetween(d, before.startDate) : 0
  const bad = !d
    ? '选一下日期'
    : d > today
      ? '还没到这一天'
      : hasCycleOverlap(cycles, { startDate: d, endDate: null })
        ? OVERLAP_MESSAGE
        : ''
  const tooSoon = before !== null && !bad && isStartTooSoon(cycles, d)

  const submit = (): void => {
    if (disabled) return
    if (bad) {
      setTried(true)
      return
    }
    if (tooSoon) {
      setAsk(true)
      return
    }
    onCreate(d)
    onOpenChange(false)
  }

  if (ask && before) {
    return (
      <BottomSheet
        open={open}
        onOpenChange={(next) => {
          if (!next) onOpenChange(false)
        }}
        title="是不是点错了？"
        theme={SHEET_THEME}
        footer={
          <Button variant="primary" block onClick={() => onOpenChange(false)}>
            点错了，不记
          </Button>
        }
      >
        <div className="flex min-w-0 flex-col gap-4">
          <p className="hd-text-body hd-num">
            离上次开始（{monthDayLabel(before.startDate, today)}）才 {gap} 天。
          </p>
          <Button
            variant="secondary"
            block
            disabled={disabled}
            onClick={() => {
              onResume(before)
              onOpenChange(false)
            }}
          >
            上次还没走完，接着记
          </Button>
          <Button
            variant="secondary"
            block
            disabled={disabled}
            onClick={() => {
              onCreate(d)
              onOpenChange(false)
            }}
          >
            没点错，是新的一次
          </Button>
        </div>
      </BottomSheet>
    )
  }

  return (
    <BottomSheet
      open={open}
      onOpenChange={(next) => {
        if (!next) onOpenChange(false)
      }}
      title="哪天来的？"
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
          key={`${open}-${initialDate ?? today}`}
          label="哪天来的"
          today={today}
          value={d}
          onChange={(next) => {
            setD(next)
          }}
          error={tried ? bad || undefined : undefined}
          disabled={disabled}
        />
        <p className="hd-text-sub hd-num" role="status">
          {bad && !tried
            ? bad
            : before && !bad
              ? `离上次开始 ${gap} 天${
                  gap > MAX_COUNTED_CYCLE_DAYS
                    ? '，隔得太久，这一段不算进平均'
                    : ''
                }`
              : ' '}
        </p>
      </div>
    </BottomSheet>
  )
}
