// 症状多选：内置九种 + 自己加的。点「＋ 自定义」变输入框，回车或点别处保存并选上。

import { useEffect, useRef, useState } from 'react'
import type { KeyboardEvent as ReactKeyboardEvent } from 'react'
import * as ToggleGroupPrimitive from '@radix-ui/react-toggle-group'
import { attachPop } from '../../design/assets/optionMotion'
import { Icon } from '../../components/ui/Icon'
import {
  BUILTIN_SYMPTOMS,
  SYMPTOM_MAX_CHARS,
  customSymptomKey,
  symptomLabel,
  visibleCustomSymptoms,
  type CustomSymptom,
} from './logTypes'
import {
  clampChars,
  isImeComposingEnter,
  isSymptomSubmitEnter,
  removeSymptom,
  sameStringList,
  selectSymptom,
  submitSymptom,
} from './logLogic'

export interface SymptomsProps {
  value: readonly string[]
  onChange: (value: string[]) => void
  customSymptoms: readonly CustomSymptom[]
  onAddSymptom: (name: string) => CustomSymptom
  onRemoveSymptom: (id: string) => void
  disabled?: boolean
  /** 读屏名字的前缀，区分同页两份表单。 */
  prefix?: string
}

const withPrefix = (prefix: string, text: string): string =>
  prefix ? `${prefix}${text}` : text

export function Symptoms({
  value,
  onChange,
  customSymptoms,
  onAddSymptom,
  onRemoveSymptom,
  disabled = false,
  prefix = '',
}: SymptomsProps) {
  const [edit, setEdit] = useState(false)
  const [text, setText] = useState('')
  const [note, setNote] = useState('')
  const groupRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const finishing = useRef(false)
  const visibleCustom = visibleCustomSymptoms(value, customSymptoms)

  useEffect(() => {
    const element = groupRef.current
    if (!element) return
    return attachPop(element)
  }, [])

  useEffect(() => {
    if (edit) inputRef.current?.focus()
  }, [edit])

  const start = (): void => {
    finishing.current = false
    setNote('')
    setText('')
    setEdit(true)
  }

  const finishEditing = (): void => {
    if (finishing.current) return
    finishing.current = true
    const result = submitSymptom(text, customSymptoms)
    if (result.kind === 'select') {
      if (!value.includes(result.key)) {
        onChange(selectSymptom(value, result.key))
      }
      setNote(`已经有「${result.name}」了，帮你选上了`)
    } else if (result.kind === 'add') {
      const item = onAddSymptom(result.name)
      const key = customSymptomKey(item.id)
      if (!value.includes(key)) {
        onChange(selectSymptom(value, key))
      }
      setNote('')
    } else {
      setNote('')
    }
    setText('')
    setEdit(false)
  }

  const cancelEditing = (): void => {
    finishing.current = true
    setText('')
    setNote('')
    setEdit(false)
  }

  const removeCustom = (item: CustomSymptom): void => {
    const key = customSymptomKey(item.id)
    onRemoveSymptom(item.id)
    if (value.includes(key)) {
      onChange(removeSymptom(value, key))
    }
  }

  const tip =
    note ||
    (edit
      ? visibleCustom.some((item) => !item.deleted)
        ? '写好按回车。点 × 可以删掉自己加的。'
        : '写好按回车，以后每天都能直接点。'
      : '')

  const onInputKeyDown = (
    event: ReactKeyboardEvent<HTMLInputElement>,
  ): void => {
    if (isImeComposingEnter(event)) {
      event.stopPropagation()
      return
    }
    if (isSymptomSubmitEnter(event)) {
      event.preventDefault()
      event.stopPropagation()
      finishEditing()
      return
    }
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      cancelEditing()
      return
    }
    event.stopPropagation()
  }

  return (
    <div>
      <ToggleGroupPrimitive.Root
        ref={groupRef}
        type="multiple"
        className="hd-options"
        aria-label={withPrefix(prefix, '症状')}
        disabled={disabled}
        value={[...value]}
        onValueChange={(next) => {
          if (!sameStringList(value, next)) onChange(next)
        }}
      >
        {BUILTIN_SYMPTOMS.map((item) => (
          <ToggleGroupPrimitive.Item
            key={item.key}
            value={item.key}
            className="hd-chip"
            aria-label={
              prefix ? withPrefix(prefix, item.label) : undefined
            }
          >
            {item.label}
          </ToggleGroupPrimitive.Item>
        ))}
        {visibleCustom.map((item) => {
          const key = customSymptomKey(item.id)
          if (edit && !item.deleted) {
            return (
              <button
                key={key}
                type="button"
                className="hd-chip hd-chip--own"
                aria-label={withPrefix(prefix, `删除 ${item.name}`)}
                onPointerDown={(event) => event.preventDefault()}
                onClick={() => removeCustom(item)}
              >
                {item.name}
                <Icon name="x-small" />
              </button>
            )
          }
          return (
            <ToggleGroupPrimitive.Item
              key={key}
              value={key}
              className="hd-chip"
              aria-label={
                prefix
                  ? withPrefix(prefix, symptomLabel(key, customSymptoms))
                  : undefined
              }
            >
              {item.name}
            </ToggleGroupPrimitive.Item>
          )
        })}
        {edit ? (
          <input
            ref={inputRef}
            type="text"
            className="hd-addchip"
            placeholder="写个名字"
            aria-label={withPrefix(
              prefix,
              `新症状的名字，最多 ${SYMPTOM_MAX_CHARS} 个字`,
            )}
            enterKeyHint="done"
            autoComplete="off"
            disabled={disabled}
            value={text}
            onChange={(event) =>
              setText(clampChars(event.target.value, SYMPTOM_MAX_CHARS))
            }
            onBlur={finishEditing}
            onKeyDown={onInputKeyDown}
          />
        ) : (
          <button
            type="button"
            className="hd-addchip"
            disabled={disabled}
            onClick={start}
          >
            ＋ 自定义
          </button>
        )}
      </ToggleGroupPrimitive.Root>
      {edit || note ? (
        <p className="hd-text-sub hd-log__tip" role="status">
          {tip}
        </p>
      ) : null}
    </div>
  )
}
