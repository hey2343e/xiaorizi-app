// 「改这一次 / 补记一次」弹窗：哪天来的、最后一天、不记得哪天走的、删除。
import { useEffect, useRef, useState } from 'react'
import type { PeriodCycleDto } from '../../../shared/schemas/index.ts'
import { OVERLAP_MESSAGE } from '../../../shared/schemas/index.ts'
import { addDays } from '../../../shared/logic/dateTime.ts'
import {
  MIN_START_GAP_DAYS,
  hasCycleOverlap,
  isStartTooSoon,
  periodStats,
  type PeriodPreferences,
} from '../../../shared/logic/period.ts'
import { BottomSheet } from '../../components/ui/BottomSheet'
import { Button } from '../../components/ui/Button'
import { DateField } from '../../components/ui/DateField'
import { ListRow } from '../../components/ui/List'
import { Switch } from '../../components/ui/Switch'
import { usePrefs } from '../prefs/prefs-context'
import { daysBetween, inclusiveDays, monthDayLabel } from './periodText'

const SHEET_THEME = { mode: 'flower' }

export interface CycleSheetProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  today: string
  cycles: readonly PeriodCycleDto[]
  /** 正在改的那一条在 cycles 里的下标；补记时传 null。 */
  editingIndex: number | null
  preferences?: PeriodPreferences | null
  disabled?: boolean
  onSave: (input: { startDate: string; endDate: string | null }) => void
  onDelete?: () => void
}

function initialValues(
  cycles: readonly PeriodCycleDto[],
  today: string,
  editingIndex: number | null,
): { start: string; end: string | null } {
  const editing =
    editingIndex !== null ? (cycles[editingIndex] ?? null) : null
  if (editing) {
    return { start: editing.startDate, end: editing.endDate }
  }
  const base = cycles[0]?.startDate ?? today
  return { start: addDays(base, -28), end: addDays(base, -24) }
}

export function CycleSheet({
  open,
  onOpenChange,
  today,
  cycles,
  editingIndex,
  preferences,
  disabled = false,
  onSave,
  onDelete,
}: CycleSheetProps) {
  const { customDates, updateCustomDates } = usePrefs()
  const cyclesRef = useRef(cycles)
  cyclesRef.current = cycles
  const first = useRef(initialValues(cycles, today, editingIndex))
  const [a, setA] = useState(first.current.start)
  const [b, setB] = useState<string | null>(first.current.end)
  const [tried, setTried] = useState(false)
  const [sure, setSure] = useState(false)
  const [leave, setLeave] = useState(false)
  const beforeB = useRef<string | null>(first.current.end)
  const initialRef = useRef({ ...first.current })
  const bodyRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const next = initialValues(cyclesRef.current, today, editingIndex)
    initialRef.current = next
    beforeB.current = next.end
    setA(next.start)
    setB(next.end)
    setTried(false)
    setSure(false)
    setLeave(false)
  }, [open, editingIndex, today])

  useEffect(() => {
    if (!tried) return
    const frame = requestAnimationFrame(() => {
      bodyRef.current
        ?.querySelector('.hd-field__error')
        ?.scrollIntoView({ block: 'nearest' })
    })
    return () => cancelAnimationFrame(frame)
  }, [tried])

  const editing =
    editingIndex !== null ? (cycles[editingIndex] ?? null) : null
  const excludeIndex = editingIndex ?? -1
  const e1 = !a
    ? '选一下日期'
    : a > today
      ? '还没到这一天'
      : hasCycleOverlap(cycles, { startDate: a, endDate: b }, excludeIndex)
        ? OVERLAP_MESSAGE
        : ''
  const e2 =
    b !== null
      ? !b
        ? '选一下日期'
        : b > today
          ? '还没到这一天'
          : b < a
            ? '不能早于开始那天'
            : ''
      : ''
  const valid = e1 === '' && e2 === ''
  const tooSoon = valid && a !== '' && isStartTooSoon(cycles, a, excludeIndex)
  const nearCycle = tooSoon
    ? cycles.find(
        (cycle, index) =>
          index !== excludeIndex &&
          Math.abs(daysBetween(a, cycle.startDate)) < MIN_START_GAP_DAYS,
      ) ?? null
    : null
  const nearGap = nearCycle ? Math.abs(daysBetween(a, nearCycle.startDate)) : 0
  const last =
    editingIndex === null ||
    editingIndex === cycles.length - 1
  const dirty = a !== initialRef.current.start || b !== initialRef.current.end

  const finishClose = (): void => {
    onOpenChange(false)
  }
  const requestClose = (): void => {
    if (dirty) setLeave(true)
    else finishClose()
  }
  const submit = (): void => {
    if (disabled) return
    if (!valid) {
      setTried(true)
      return
    }
    if (tooSoon && !sure) {
      setSure(true)
      return
    }
    onSave({ startDate: a, endDate: b })
    finishClose()
  }
  const remove = (): void => {
    if (disabled) return
    onDelete?.()
    finishClose()
  }
  const toggleUnended = (unended: boolean): void => {
    if (unended) {
      beforeB.current = b
      setB(null)
    } else {
      const stats = periodStats(cyclesRef.current, today)
      const fallback = addDays(
        a,
        (stats.averagePeriod ?? preferences?.periodDays ?? 5) - 1,
      )
      setB(beforeB.current ?? fallback)
    }
    setSure(false)
  }

  return (
    <>
      <BottomSheet
        open={open}
        onOpenChange={(next) => {
          if (!next) requestClose()
        }}
        title={editing ? '改这一次' : '补记一次'}
        theme={SHEET_THEME}
        footer={
          <>
            <Button
              variant="secondary"
              block
              onClick={requestClose}
            >
              取消
            </Button>
            <Button
              variant="primary"
              block
              disabled={disabled}
              onClick={submit}
            >
              {sure && tooSoon ? '没填错，保存' : '保存'}
            </Button>
          </>
        }
      >
        <div ref={bodyRef} className="flex min-w-0 flex-col gap-4">
          <DateField
            label="哪天来的"
            value={a}
            onValueChange={(next) => {
              setA(next)
              setSure(false)
            }}
            customDates={customDates ?? []}
            onCustomDatesChange={updateCustomDates}
            theme={SHEET_THEME}
            disabled={disabled}
            error={tried ? e1 || undefined : undefined}
          />
          {b === null ? null : (
            <DateField
              label="最后一天"
              value={b}
              onValueChange={(next) => {
                setB(next)
                setSure(false)
              }}
              customDates={customDates ?? []}
              onCustomDatesChange={updateCustomDates}
              theme={SHEET_THEME}
              disabled={disabled}
              error={tried ? e2 || undefined : undefined}
            />
          )}
          <ListRow
            className="-my-2"
            title={last && !editing?.endDate && editing ? '还没走' : '不记得哪天走的'}
            control={
              <Switch
                aria-label="不记哪天走的"
                checked={b === null}
                disabled={disabled}
                onCheckedChange={(value) => toggleUnended(value === true)}
              />
            }
          />
          <p className="hd-text-sub hd-num" role="status">
            {sure && tooSoon
              ? nearCycle
                ? `和 ${monthDayLabel(nearCycle.startDate, today)} 那次只隔 ${nearGap} 天，填对了吗？`
                : `和另一次只隔不到 ${MIN_START_GAP_DAYS} 天，填对了吗？`
              : valid && b !== null
                ? `一共 ${inclusiveDays(a, b)} 天`
                : ' '}
          </p>
          {editing ? (
            <Button
              variant="danger"
              block
              disabled={disabled}
              onClick={remove}
            >
              删除
            </Button>
          ) : null}
        </div>
      </BottomSheet>
      {leave ? (
        <BottomSheet
          open
          onOpenChange={(next) => {
            if (!next) setLeave(false)
          }}
          title={editing ? '改的不要了？' : '写的不要了？'}
          footer={
            <>
              <Button
                variant="danger"
                block
                onClick={() => {
                  setLeave(false)
                  finishClose()
                }}
              >
                不要了
              </Button>
              <Button
                variant="primary"
                block
                onClick={() => setLeave(false)}
              >
                接着写
              </Button>
            </>
          }
        >
          <p className="hd-text-body" style={{ margin: 0 }}>
            还没保存，关掉就没有了。
          </p>
        </BottomSheet>
      ) : null}
    </>
  )
}
