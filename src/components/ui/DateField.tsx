import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import type { KeyboardEvent } from 'react'
import { flushSync } from 'react-dom'
import {
  CUSTOM_DATE_UNITS,
  MAX_CUSTOM_DATES,
  addCustomDate,
  addDays,
  addMonths,
  canAddCustomDate,
  customDateLabel,
  customDateToDate,
  customDateUnitSuffix,
  formatDate,
  formatDateLabel,
  hasCustomDate,
  isValidDateString,
  monthCalendar,
  normalizeCustomDates,
  parseDateParts,
  removeCustomDate,
  todayShanghai,
} from '../../../shared/logic/dateTime'
import type { CustomDate, CustomDateUnit } from '../../../shared/logic/dateTime'
import { attachMonthPager } from '../../design/assets/monthPager'
import type { MonthPager, PagerKind } from '../../design/assets/monthPager'
import { BottomSheet } from './BottomSheet'
import type { BottomSheetTheme } from './BottomSheet'
import { Button } from './Button'
import { Icon } from './Icon'
import { IconButton } from './IconButton'
import { Wheel } from './Wheel'
import type { WheelHandle } from './Wheel'

const WEEKDAY_LABELS = ['一', '二', '三', '四', '五', '六', '日'] as const
const DEFAULT_CUSTOM_DATE: CustomDate = { n: 3, unit: 'day' }

interface YearMonth {
  year: number
  month: number
}

function monthOf(date: string): YearMonth {
  const parts = parseDateParts(date)
  return { year: parts?.year ?? 1970, month: parts?.month ?? 1 }
}

function shiftMonth(current: YearMonth, delta: number): YearMonth {
  const parts = parseDateParts(
    addMonths(formatDate(current.year, current.month, 1), delta),
  )
  if (!parts) return current
  return { year: parts.year, month: parts.month }
}

function monthSerial(month: YearMonth): number {
  return month.year * 12 + month.month - 1
}

function monthKey(month: YearMonth): string {
  return `${month.year}-${month.month}`
}

function unitToWheel(unit: CustomDateUnit): number {
  return CUSTOM_DATE_UNITS.indexOf(unit) + 1
}

function wheelToUnit(value: number): CustomDateUnit {
  return CUSTOM_DATE_UNITS[value - 1] ?? 'day'
}

function formatUnitWheel(value: number): string {
  return customDateUnitSuffix(wheelToUnit(value))
}

interface MonthPageProps {
  month: YearMonth
  at: 'prev' | 'now' | 'next'
  draft: string
  today: string
  tabbableDate: string
  maxDate?: string
  onPick: (date: string) => void
  onDayKeyDown: (event: KeyboardEvent<HTMLButtonElement>, date: string) => void
}

type FocusRequest =
  | { kind: 'date'; date: string; seq: number }
  | { kind: 'save'; seq: number }
  | { kind: 'finish'; seq: number }
  | { kind: 'add'; seq: number }
  | { kind: 'own'; index: number; seq: number }

function MonthPage({
  month,
  at,
  draft,
  today,
  tabbableDate,
  maxDate,
  onPick,
  onDayKeyDown,
}: MonthPageProps) {
  const cells = monthCalendar(month.year, month.month)
  const interactive = at === 'now'
  return (
    <div
      className="hd-page"
      data-at={at}
      inert={!interactive}
      aria-hidden={interactive ? undefined : true}
    >
      <b className="hd-page__title hd-text-headline" aria-hidden="true">
        {month.year}年{month.month}月
      </b>
      <div className="hd-month">
        {WEEKDAY_LABELS.map((weekday) => (
          <span key={weekday} className="hd-text-small">
            {weekday}
          </span>
        ))}
        {cells.map((cell, index) => {
          if (!cell) {
            return (
              <span
                key={`blank-${index}`}
                className="hd-day pointer-events-none"
                aria-hidden="true"
              />
            )
          }
          const selected = cell.date === draft
          const isToday = cell.date === today
          const tooLate = maxDate !== undefined && cell.date > maxDate
          return (
            <button
              key={cell.date}
              type="button"
              className="hd-day"
              data-date={cell.date}
              data-weekend={cell.weekend ? '' : undefined}
              disabled={tooLate}
              aria-disabled={tooLate ? true : undefined}
              aria-pressed={selected}
              aria-current={isToday ? 'date' : undefined}
              aria-label={`${formatDateLabel(cell.date, today)}${
                isToday ? '，今天' : ''
              }${tooLate ? '，不能选' : ''}`}
              tabIndex={
                interactive && !tooLate && cell.date === tabbableDate ? 0 : -1
              }
              onClick={
                interactive && !tooLate ? () => onPick(cell.date) : undefined
              }
              onKeyDown={
                interactive && !tooLate
                  ? (event) => onDayKeyDown(event, cell.date)
                  : undefined
              }
            >
              <b>{cell.day}</b>
              {isToday ? (
                <Icon name="today-circle" className="hd-cell__circle" />
              ) : null}
            </button>
          )
        })}
      </div>
    </div>
  )
}

export interface DateFieldProps {
  id?: string
  label: string
  value: string
  onValueChange: (value: string) => void
  customDates: readonly CustomDate[]
  onCustomDatesChange: (dates: CustomDate[]) => void
  pagerKind?: PagerKind
  error?: string
  note?: string
  disabled?: boolean
  /** 最晚到哪天（YYYY-MM-DD）；以后的日子点不动、读屏会说不能选。 */
  maxDate?: string
  className?: string
  theme?: BottomSheetTheme
}

export function DateField({
  id,
  label,
  value,
  onValueChange,
  customDates,
  onCustomDatesChange,
  pagerKind = 'turn',
  error,
  note,
  disabled = false,
  maxDate,
  className,
  theme,
}: DateFieldProps) {
  const autoId = useId()
  const fieldId = id ?? autoId
  const errorId = `${fieldId}-error`
  const noteId = `${fieldId}-note`
  const descriptionId = error ? errorId : note ? noteId : undefined
  const describedBy = descriptionId || undefined
  const today = todayShanghai(Date.now())
  const display = isValidDateString(value)
    ? formatDateLabel(value, today)
    : ''
  const ariaLabel = `${label}：${display || '未选'}`
  const tooLate = (date: string): boolean =>
    maxDate !== undefined && date > maxDate

  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState(value)
  const [view, setView] = useState<YearMonth>(() =>
    monthOf(isValidDateString(value) ? value : todayShanghai(Date.now())),
  )
  const [far, setFar] = useState<YearMonth | null>(null)
  const [editing, setEditing] = useState(false)
  const [freshDate, setFreshDate] = useState('')
  const [rule, setRule] = useState<CustomDate>(DEFAULT_CUSTOM_DATE)
  const [pagesNode, setPagesNode] = useState<HTMLDivElement | null>(null)
  const [focusRequest, setFocusRequest] = useState<FocusRequest | null>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const pagesRef = useRef<HTMLDivElement>(null)
  const pagerRef = useRef<MonthPager | null>(null)
  const focusSeqRef = useRef(0)
  const quickRef = useRef<HTMLDivElement>(null)
  const saveRef = useRef<HTMLButtonElement>(null)
  const finishRef = useRef<HTMLButtonElement>(null)
  const addRef = useRef<HTMLButtonElement>(null)
  const countWheelRef = useRef<WheelHandle>(null)
  const unitWheelRef = useRef<WheelHandle>(null)
  const ruleRef = useRef(rule)
  const stateRef = useRef({ view, far, pagerKind })

  const setPages = useCallback((node: HTMLDivElement | null): void => {
    pagesRef.current = node
    setPagesNode(node)
  }, [])

  const stopPager = useCallback((): void => {
    const pager = pagerRef.current
    pagerRef.current = null
    pager?.destroy()
  }, [])

  ruleRef.current = rule
  stateRef.current = { view, far, pagerKind }

  const ownDates = normalizeCustomDates(customDates, today)
  const ruleDate = customDateToDate(rule, today)
  const ruleLabel = customDateLabel(rule)
  const hasCurrent = hasCustomDate(ownDates, rule)
  const isFull = ownDates.length >= MAX_CUSTOM_DATES
  const quickOptions = [
    { label: '今天', date: today, rule: undefined },
    { label: '明天', date: addDays(today, 1), rule: undefined },
    ...ownDates.map((item) => ({
      label: customDateLabel(item),
      date: customDateToDate(item, today),
      rule: item,
    })),
  ]

  const applyRule = (next: CustomDate): void => {
    ruleRef.current = next
    setRule(next)
    setDraft(customDateToDate(next, today))
  }

  const closePanel = (): void => {
    stopPager()
    setOpen(false)
    setEditing(false)
    setFreshDate('')
    setFar(null)
    setFocusRequest(null)
  }

  const openPanel = (): void => {
    const currentToday = todayShanghai(Date.now())
    const start = isValidDateString(value) ? value : currentToday
    setDraft(start)
    setView(monthOf(start))
    setFar(null)
    setEditing(false)
    setFreshDate('')
    setRule(DEFAULT_CUSTOM_DATE)
    ruleRef.current = DEFAULT_CUSTOM_DATE
    setFocusRequest(null)
    triggerRef.current?.focus({ preventScroll: true })
    setOpen(true)
  }

  useEffect(() => {
    if (!focusRequest) return
    let button: HTMLButtonElement | null = null
    if (focusRequest.kind === 'date') {
      button =
        pagesRef.current?.querySelector<HTMLButtonElement>(
          `.hd-page[data-at="now"] [data-date="${focusRequest.date}"]`,
        ) ?? null
    } else if (focusRequest.kind === 'save') {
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
  }, [focusRequest, view.year, view.month, editing, ownDates.length])

  useLayoutEffect(() => {
    if (!open || !pagesNode || editing) return
    const pager = attachMonthPager(
      pagesNode,
      (direction) => {
        flushSync(() => {
          const { view: current, far: farMonth } = stateRef.current
          let next = shiftMonth(current, direction)
          if (
            farMonth &&
            Math.sign(monthSerial(farMonth) - monthSerial(current)) === direction
          ) {
            next = farMonth
          }
          setFar(null)
          setView(next)
        })
      },
      () => stateRef.current.pagerKind,
    )
    pagerRef.current = pager
    return () => {
      pager.destroy()
      if (pagerRef.current === pager) pagerRef.current = null
    }
  }, [open, pagesNode, editing])

  const goMonth = (direction: 1 | -1): void => {
    const pager = pagerRef.current
    if (pager) {
      pager.go(direction)
      return
    }
    flushSync(() => {
      setFar(null)
      setView((current) => shiftMonth(current, direction))
    })
  }

  const pickDate = (date: string): void => {
    if (tooLate(date)) return
    setDraft(date)
  }

  const chooseDateFromQuick = (date: string): void => {
    if (tooLate(date)) return
    setFreshDate('')
    setDraft(date)
    const target = monthOf(date)
    if (editing) {
      stopPager()
      setFar(null)
      setEditing(false)
      setView(target)
      return
    }
    const pager = pagerRef.current
    pager?.settle()
    const current = stateRef.current.view
    const diff = monthSerial(target) - monthSerial(current)
    if (diff === 0) return
    if (!pager) {
      flushSync(() => {
        setFar(null)
        setView(target)
      })
      return
    }
    flushSync(() => setFar(target))
    pager.go(diff > 0 ? 1 : -1)
  }

  const handleDayKeyDown = (
    event: KeyboardEvent<HTMLButtonElement>,
    date: string,
  ): void => {
    const steps: Record<string, number> = {
      ArrowLeft: -1,
      ArrowRight: 1,
      ArrowUp: -7,
      ArrowDown: 7,
    }
    const step = steps[event.key]
    if (step === undefined) return
    event.preventDefault()
    const target = addDays(date, step)
    if (tooLate(target)) return
    const parts = parseDateParts(target)
    if (!parts) return
    pagerRef.current?.settle()
    const current = stateRef.current.view
    const crossesMonth =
      parts.year !== current.year || parts.month !== current.month
    if (crossesMonth) {
      flushSync(() => {
        setFar(null)
        setView({ year: parts.year, month: parts.month })
      })
    }
    focusSeqRef.current += 1
    setFocusRequest({ kind: 'date', date: target, seq: focusSeqRef.current })
  }

  const startEditing = (): void => {
    setFreshDate('')
    stopPager()
    setFar(null)
    setEditing(true)
    const next = ruleRef.current
    setDraft(customDateToDate(next, today))
    const nextOwn = normalizeCustomDates(customDates, today)
    const saveDisabled =
      hasCustomDate(nextOwn, next) || nextOwn.length >= MAX_CUSTOM_DATES
    focusSeqRef.current += 1
    setFocusRequest({
      kind: saveDisabled ? 'finish' : 'save',
      seq: focusSeqRef.current,
    })
  }

  const changeCount = (count: number): void => {
    applyRule({ n: count, unit: ruleRef.current.unit })
  }

  const changeUnit = (unitValue: number): void => {
    applyRule({ n: ruleRef.current.n, unit: wheelToUnit(unitValue) })
  }

  const flushRule = (): CustomDate => {
    const count = countWheelRef.current?.flush() ?? ruleRef.current.n
    const unitValue =
      unitWheelRef.current?.flush() ?? unitToWheel(ruleRef.current.unit)
    return { n: count, unit: wheelToUnit(unitValue) }
  }

  const saveCustomDate = (): void => {
    const next = flushRule()
    applyRule(next)
    const currentOwn = normalizeCustomDates(customDates, today)
    if (tooLate(customDateToDate(next, today))) return
    if (!canAddCustomDate(currentOwn, next, today)) return
    onCustomDatesChange(addCustomDate(currentOwn, next, today))
    setFreshDate(customDateLabel(next))
    stopPager()
    setFar(null)
    setEditing(false)
    const computed = customDateToDate(next, today)
    setDraft(computed)
    setView(monthOf(computed))
    focusSeqRef.current += 1
    setFocusRequest({ kind: 'add', seq: focusSeqRef.current })
  }

  const finishEditing = (): void => {
    const next = flushRule()
    applyRule(next)
    const computed = customDateToDate(next, today)
    if (tooLate(computed)) return
    stopPager()
    setFar(null)
    setDraft(computed)
    setView(monthOf(computed))
    setEditing(false)
    focusSeqRef.current += 1
    setFocusRequest({ kind: 'add', seq: focusSeqRef.current })
  }

  const deleteCustomDate = (item: CustomDate): void => {
    const index = ownDates.findIndex(
      (entry) => entry.n === item.n && entry.unit === item.unit,
    )
    const remaining = normalizeCustomDates(
      removeCustomDate(ownDates, item),
      today,
    )
    onCustomDatesChange(remaining)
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
    : `从今天往后数，拨好了点「存」。${ownDates.length ? '点 × 可以删掉。' : ''}`

  const prevMonth =
    far && monthSerial(far) < monthSerial(view)
      ? far
      : shiftMonth(view, -1)
  const nextMonth =
    far && monthSerial(far) > monthSerial(view)
      ? far
      : shiftMonth(view, 1)
  const pages: Array<{ month: YearMonth; at: 'prev' | 'now' | 'next' }> = [
    { month: prevMonth, at: 'prev' },
    { month: view, at: 'now' },
    { month: nextMonth, at: 'next' },
  ]
  const monthPrefix = `${view.year}-${String(view.month).padStart(2, '0')}`
  const rawTabbableDate = draft.startsWith(monthPrefix)
    ? draft
    : formatDate(view.year, view.month, 1)
  const tabbableDate =
    maxDate !== undefined && rawTabbableDate > maxDate
      ? maxDate.startsWith(monthPrefix)
        ? maxDate
        : formatDate(view.year, view.month, 1)
      : rawTabbableDate
  const ruleDateTooLate = tooLate(ruleDate)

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
        <span className={display ? undefined : 'text-placeholder'}>
          {display || '选日期'}
        </span>
        <Icon name="calendar" />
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
          if (!next) closePanel()
        }}
        title="选日期"
        theme={theme}
        footer={
          <>
            <Button variant="secondary" block onClick={closePanel}>
              取消
            </Button>
            <Button
              variant="primary"
              block
              onClick={() => {
                let value = draft
                if (editing) {
                  const next = flushRule()
                  ruleRef.current = next
                  setRule(next)
                  value = customDateToDate(next, today)
                  setDraft(value)
                }
                onValueChange(value)
                closePanel()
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
          aria-label="常用日期"
          ref={quickRef}
        >
          {quickOptions.map((option) => {
            if (editing && option.rule) {
              const item = option.rule
              return (
                <button
                  key={`own-${item.unit}-${item.n}`}
                  type="button"
                  className="hd-chip hd-chip--own"
                  aria-label={`删除 ${option.label}`}
                  onClick={() => deleteCustomDate(item)}
                >
                  {option.label}
                  <Icon name="x-small" />
                </button>
              )
            }
            const selected = option.date === draft
            const optionTooLate = tooLate(option.date)
            return (
              <button
                key={option.label}
                type="button"
                className={`hd-chip${
                  option.label === freshDate ? ' hd-chip--new' : ''
                }`}
                disabled={optionTooLate}
                data-disabled={optionTooLate ? '' : undefined}
                aria-disabled={optionTooLate ? true : undefined}
                data-state={selected ? 'on' : 'off'}
                aria-pressed={selected}
                onClick={() => chooseDateFromQuick(option.date)}
              >
                {option.label}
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
          <div className="min-h-[350px]">
            <div className="hd-quick__edit">
              <p className="hd-text-sub" role="status">
                {editMessage}
              </p>
              <div>
                <Button
                  ref={finishRef}
                  variant="text"
                  disabled={ruleDateTooLate}
                  onClick={finishEditing}
                >
                  完成
                </Button>
                <Button
                  ref={saveRef}
                  variant="secondary"
                  disabled={hasCurrent || isFull || ruleDateTooLate}
                  onClick={saveCustomDate}
                >
                  {hasCurrent ? '已经有了' : `存 ${ruleLabel}`}
                </Button>
              </div>
            </div>
            <div
              className="hd-wheels mt-[14px]"
              data-sheet-no-drag=""
            >
              <Wheel
                ref={countWheelRef}
                count={30}
                min={1}
                value={rule.n}
                onValueChange={changeCount}
                label="数量"
              />
              <b />
              <Wheel
                ref={unitWheelRef}
                count={3}
                min={1}
                value={unitToWheel(rule.unit)}
                formatValue={formatUnitWheel}
                onValueChange={changeUnit}
                label="单位"
              />
            </div>
            <p className="hd-text-body-strong mt-[18px] text-center">
              就是 {formatDateLabel(ruleDate, today)}
            </p>
          </div>
        ) : (
          <div className="hd-book">
            <IconButton
              icon="back"
              aria-label="上个月"
              onClick={() => goMonth(-1)}
            />
            <div className="hd-pages" ref={setPages}>
              {pages.map(({ month, at }) => (
                <MonthPage
                  key={monthKey(month)}
                  month={month}
                  at={at}
                  draft={draft}
                  today={today}
                  tabbableDate={tabbableDate}
                  maxDate={maxDate}
                  onPick={pickDate}
                  onDayKeyDown={handleDayKeyDown}
                />
              ))}
            </div>
            <IconButton
              icon="chevron-right"
              aria-label="下个月"
              onClick={() => goMonth(1)}
            />
            <span className="sr-only" aria-live="polite">
              {view.year}年{view.month}月
            </span>
          </div>
        )}
      </BottomSheet>
    </div>
  )
}
