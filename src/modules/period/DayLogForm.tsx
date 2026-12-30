// 今日记录整张卡：只收外面给的 log 和开关，改了就通过 onChange 只报改了的那几样。

import { useEffect, useId, useRef } from 'react'
import * as ToggleGroupPrimitive from '@radix-ui/react-toggle-group'
import { attachPop } from '../../design/assets/optionMotion'
import { Button } from '../../components/ui/Button'
import { FlowLever } from './FlowLever'
import { MoodBloom } from './MoodBloom'
import { NoteField } from './NoteField'
import type { NoteChangeResult } from './noteController'
import { Symptoms } from './Symptoms'
import {
  DISCHARGE_OPTIONS,
  INTIMACY_OPTIONS,
  LOG_ITEM_KEYS,
  LOG_ITEM_LABELS,
  PROTECTION_LABEL,
  PROTECTION_OPTIONS,
  flowLabel,
  isIntimacyHad,
  type CustomSymptom,
  type DayLog,
  type DischargeValue,
  type FlowHandle,
  type FlowValue,
  type IntimacyValue,
  type LogItems,
  type MoodValue,
  type ProtectionChoice,
} from './logTypes'
import {
  applyProtectionGroupValue,
  intimacyPatch,
  sameStringList,
} from './logLogic'
import { monthDayLabel } from './periodText'

interface Option<T extends string> {
  readonly value: T
  readonly label: string
}

const withPrefix = (prefix: string, text: string): string =>
  prefix ? `${prefix}${text}` : text

interface SingleChipsProps<T extends string> {
  label: string
  options: readonly Option<T>[]
  value: T | null
  onChange: (value: T | null) => void
  disabled?: boolean
  itemPrefix?: string
}

function SingleChips<T extends string>({
  label,
  options,
  value,
  onChange,
  disabled = false,
  itemPrefix = '',
}: SingleChipsProps<T>) {
  const groupRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const element = groupRef.current
    if (!element) return
    return attachPop(element)
  }, [])
  return (
    <ToggleGroupPrimitive.Root
      ref={groupRef}
      type="single"
      className="hd-options"
      aria-label={label}
      disabled={disabled}
      value={value ?? ''}
      onValueChange={(next) => {
        const matched = options.find((option) => option.value === next)
        onChange(matched ? matched.value : null)
      }}
    >
      {options.map((option) => (
        <ToggleGroupPrimitive.Item
          key={option.value}
          value={option.value}
          className="hd-chip"
          aria-label={
            itemPrefix ? withPrefix(itemPrefix, option.label) : undefined
          }
        >
          {option.label}
        </ToggleGroupPrimitive.Item>
      ))}
    </ToggleGroupPrimitive.Root>
  )
}

interface MultiChipsProps<T extends string> {
  label: string
  options: readonly Option<T>[]
  value: readonly T[]
  onChange: (value: T[]) => void
  disabled?: boolean
  itemPrefix?: string
}

function MultiChips<T extends string>({
  label,
  options,
  value,
  onChange,
  disabled = false,
  itemPrefix = '',
}: MultiChipsProps<T>) {
  const groupRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const element = groupRef.current
    if (!element) return
    return attachPop(element)
  }, [])
  return (
    <ToggleGroupPrimitive.Root
      ref={groupRef}
      type="multiple"
      className="hd-options"
      aria-label={label}
      disabled={disabled}
      value={[...value]}
      onValueChange={(next) => {
        const matched = next
          .map((item) => options.find((option) => option.value === item)?.value)
          .filter((item): item is T => item !== undefined)
        onChange(matched)
      }}
    >
      {options.map((option) => (
        <ToggleGroupPrimitive.Item
          key={option.value}
          value={option.value}
          className="hd-chip"
          aria-label={
            itemPrefix ? withPrefix(itemPrefix, option.label) : undefined
          }
        >
          {option.label}
        </ToggleGroupPrimitive.Item>
      ))}
    </ToggleGroupPrimitive.Root>
  )
}

export interface DayLogFormProps {
  log: DayLog
  items: LogItems
  handle: FlowHandle
  customSymptoms: readonly CustomSymptom[]
  disabled?: boolean
  askCame?: boolean
  onChange: (patch: Partial<DayLog>) => NoteChangeResult
  onCame?: () => void
  onAddSymptom: (name: string) => CustomSymptom
  onRemoveSymptom: (id: string) => void
  /** 可选：固定 HTML id 的前缀，不传时用 useId 自动区分。 */
  id?: string
  /** 可选：同页有两份表单时，给读屏名字和整组加的前缀，例如「今天的记录」。 */
  label?: string
  /** 可选：这一份记的是哪一天（YYYY-MM-DD）；不传 label 时用它区分同页的表单。 */
  date?: string
  /** 花期真正的页面里由 periodStore 管的备注草稿和失败标记。 */
  noteDraft?: string
  noteFailed?: boolean
  onNoteDraftChange?: (raw: string) => void
  onNoteRetry?: () => void
}

export function DayLogForm({
  log,
  items,
  handle,
  customSymptoms,
  disabled = false,
  askCame = false,
  onChange,
  onCame,
  onAddSymptom,
  onRemoveSymptom,
  id,
  label,
  date,
  noteDraft,
  noteFailed,
  onNoteDraftChange,
  onNoteRetry,
}: DayLogFormProps) {
  const autoId = useId()
  const scopeId = id ?? autoId
  const dayLabel = date ? monthDayLabel(date, date) : ''
  const groupLabel = label ?? (dayLabel ? `${dayLabel}的今日记录` : '今日记录')
  const prefixSource = label
    ? dayLabel
      ? `${label}，${dayLabel}`
      : label
    : dayLabel
  const prefix = prefixSource ? `${prefixSource}，` : ''

  if (!LOG_ITEM_KEYS.some((key) => items[key])) {
    return (
      <p className="hd-text-body">
        每一样都关了。要记的话，去下面「记哪些」打开。
      </p>
    )
  }

  const changeFlow = (flow: FlowValue): void => {
    if (flow !== log.flow) onChange({ flow })
  }
  const changeMood = (mood: MoodValue): void => {
    if (mood !== log.mood) onChange({ mood })
  }
  const changeDischarge = (discharge: DischargeValue): void => {
    if (discharge !== log.discharge) onChange({ discharge })
  }
  const changeIntimacy = (intimacy: IntimacyValue): void => {
    const patch = intimacyPatch(log, intimacy)
    if (Object.keys(patch).length > 0) onChange(patch)
  }
  const changeProtection = (returned: readonly ProtectionChoice[]): void => {
    const next = applyProtectionGroupValue(log.protection, returned)
    if (!sameStringList(log.protection, next)) onChange({ protection: next })
  }

  return (
    <div
      className="hd-log"
      role="group"
      aria-label={groupLabel}
      data-day-log={scopeId}
    >
      {items.flow ? (
        <div>
          <div className="hd-log__row">
            <b className="hd-log__name hd-text-sub">
              {LOG_ITEM_LABELS.flow}
              <em
                aria-live="polite"
                data-none={log.flow === null || undefined}
              >
                {flowLabel(log.flow)}
              </em>
            </b>
            <FlowLever
              value={log.flow}
              onChange={changeFlow}
              handle={handle}
              disabled={disabled}
              label={withPrefix(prefix, LOG_ITEM_LABELS.flow)}
            />
          </div>
          {askCame ? (
            <div className="hd-log__ask">
              <p className="hd-text-sub">这天不在经期里，是来了吗？</p>
              <Button
                variant="secondary"
                disabled={disabled}
                onClick={() => onCame?.()}
              >
                月经来了
              </Button>
            </div>
          ) : null}
        </div>
      ) : null}

      {items.mood ? (
        <div className="hd-log__row">
          <b className="hd-log__name hd-text-sub">{LOG_ITEM_LABELS.mood}</b>
          <MoodBloom
            value={log.mood}
            onChange={changeMood}
            disabled={disabled}
            labelPrefix={prefix}
          />
        </div>
      ) : null}

      {items.symptoms ? (
        <div className="hd-log__row" data-top="">
          <b className="hd-log__name hd-text-sub">{LOG_ITEM_LABELS.symptoms}</b>
          <Symptoms
            value={log.symptoms}
            onChange={(symptoms) => onChange({ symptoms })}
            customSymptoms={customSymptoms}
            onAddSymptom={onAddSymptom}
            onRemoveSymptom={onRemoveSymptom}
            disabled={disabled}
            prefix={prefix}
          />
        </div>
      ) : null}

      {items.discharge ? (
        <div className="hd-log__row" data-top="">
          <b className="hd-log__name hd-text-sub">{LOG_ITEM_LABELS.discharge}</b>
          <SingleChips
            label={withPrefix(prefix, LOG_ITEM_LABELS.discharge)}
            options={DISCHARGE_OPTIONS}
            value={log.discharge}
            onChange={changeDischarge}
            disabled={disabled}
            itemPrefix={prefix}
          />
        </div>
      ) : null}

      {items.intimacy ? (
        <div className="hd-log__row" data-top="">
          <b className="hd-log__name hd-text-sub">{LOG_ITEM_LABELS.intimacy}</b>
          <div>
            <SingleChips
              label={withPrefix(prefix, LOG_ITEM_LABELS.intimacy)}
              options={INTIMACY_OPTIONS}
              value={log.intimacy}
              onChange={changeIntimacy}
              disabled={disabled}
              itemPrefix={prefix}
            />
            <div
              className="hd-unfold"
              data-open={isIntimacyHad(log.intimacy) || undefined}
              inert={!isIntimacyHad(log.intimacy)}
            >
              <div>
                <p className="hd-text-sub my-2 pt-1.5">{PROTECTION_LABEL}</p>
                <MultiChips
                  label={withPrefix(prefix, PROTECTION_LABEL)}
                  options={PROTECTION_OPTIONS}
                  value={log.protection}
                  onChange={changeProtection}
                  disabled={disabled}
                  itemPrefix={prefix}
                />
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {items.note ? (
        <div className="hd-log__row" data-top="">
          <b className="hd-log__name hd-text-sub">{LOG_ITEM_LABELS.note}</b>
          <NoteField
            key={date ?? 'today'}
            value={log.note}
            onChange={(note) => {
              if (note === log.note) return true
              return onChange({ note })
            }}
            disabled={disabled}
            prefix={prefix}
            draft={noteDraft}
            failed={noteFailed}
            onDraftChange={onNoteDraftChange}
            onRetryNote={onNoteRetry}
          />
        </div>
      ) : null}
    </div>
  )
}
