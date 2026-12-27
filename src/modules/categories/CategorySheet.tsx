// 新分类、改分类共用的底部弹窗（分类页和以后加日程里都用它）。
// 只从外面拿数据与在线状态，自己发请求、处理出错提示，不读页面状态。
import * as RadioGroupPrimitive from '@radix-ui/react-radio-group'
import { useEffect, useRef, useState } from 'react'
import type { ChangeEvent, CompositionEvent, KeyboardEvent } from 'react'
import {
  CATEGORY_COLORS,
  CATEGORY_MAX_COUNT,
  CATEGORY_NAME_MAX_LENGTH,
  normalizeCategoryName,
} from '../../../shared/schemas/index.ts'
import type {
  CategoryColor,
  CategoryCreateInput,
  CategoryDto,
  CategoryPatchInput,
} from '../../../shared/schemas/index.ts'
import { AlertBar } from '../../components/ui/AlertBar'
import { BottomSheet } from '../../components/ui/BottomSheet'
import { Button } from '../../components/ui/Button'
import { Icon } from '../../components/ui/Icon'
import { Input } from '../../components/ui/Input'
import { api, ApiError, RequestAbortedError } from '../../lib/api'
import {
  CATEGORY_COLOR_LABELS,
  categoryNameError,
  defaultCategoryColor,
  duplicateCategoryName,
  findDuplicateCategory,
  isCategoryDirty,
} from './categoryForm'

export interface CategorySheetProps {
  categories: readonly CategoryDto[]
  /** 要改的那一个；新建时传 null（或省略）。 */
  category?: CategoryDto | null
  online: boolean
  onClose: () => void
  onSaved: (category: CategoryDto) => void
  onDeleted?: (id: string) => void
  /** 出过「不知道存没存上」的错，或者要改的分类已被删掉时，让页面悄悄重新取列表。 */
  onStale?: () => void
}

function isDuplicateError(error: unknown, name: string): boolean {
  return (
    error instanceof ApiError &&
    error.status === 400 &&
    error.message === duplicateCategoryName(name)
  )
}

function isCategoryLimitError(error: unknown): error is ApiError {
  return (
    error instanceof ApiError &&
    error.status === 400 &&
    error.message === `分类最多 ${CATEGORY_MAX_COUNT} 个`
  )
}

function isUnknownOutcome(error: unknown): boolean {
  if (error instanceof RequestAbortedError) return false
  if (error instanceof ApiError) return error.status >= 500
  return true
}

// 打开弹窗时先取一次列表，最多等这么久；超时就先用页面上已有的列表。
const BASELINE_TIMEOUT_MS = 2000

function colorFromValue(value: string): CategoryColor | undefined {
  return CATEGORY_COLORS.find((color) => color === value)
}

interface DeleteConfirmSheetProps {
  category: CategoryDto
  defaultName: string
  online: boolean
  onCancel: () => void
  onDeleted: (id: string) => void
  onStale?: () => void
}

function DeleteConfirmSheet({
  category,
  defaultName,
  online,
  onCancel,
  onDeleted,
  onStale,
}: DeleteConfirmSheetProps) {
  const [deleting, setDeleting] = useState(false)
  const [deleteError, setDeleteError] = useState(0)
  const deletingRef = useRef(false)
  const mountedRef = useRef(true)
  const unknownDeleteRef = useRef(false)
  const onStaleRef = useRef(onStale)
  const alertRef = useRef<HTMLDivElement>(null)

  onStaleRef.current = onStale

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      if (unknownDeleteRef.current) {
        unknownDeleteRef.current = false
        onStaleRef.current?.()
      }
    }
  }, [])

  useEffect(() => {
    if (!deleteError) return
    const frame = requestAnimationFrame(() => {
      alertRef.current?.scrollIntoView({ block: 'nearest' })
    })
    return () => cancelAnimationFrame(frame)
  }, [deleteError])

  const confirmDelete = async (): Promise<void> => {
    if (deletingRef.current || !online) return
    deletingRef.current = true
    setDeleting(true)
    setDeleteError(0)
    try {
      await api.deleteCategory(category.id)
      if (!mountedRef.current) return
      unknownDeleteRef.current = false
      onDeleted(category.id)
    } catch (error) {
      if (error instanceof RequestAbortedError) return
      if (!mountedRef.current) return
      if (error instanceof ApiError && error.status === 404) {
        unknownDeleteRef.current = false
        onDeleted(category.id)
        return
      }
      if (isUnknownOutcome(error)) unknownDeleteRef.current = true
      setDeleteError((count) => count + 1)
    } finally {
      deletingRef.current = false
      if (mountedRef.current) setDeleting(false)
    }
  }

  const requestCancel = (): void => {
    if (deletingRef.current) return
    if (unknownDeleteRef.current) {
      unknownDeleteRef.current = false
      onStaleRef.current?.()
    }
    onCancel()
  }

  return (
    <BottomSheet
      open
      onOpenChange={(open) => {
        if (!open) requestCancel()
      }}
      title={`删掉「${category.name}」？`}
      footer={
        <>
          <Button
            variant="danger"
            block
            loading={deleting}
            loadingLabel="删除中"
            disabled={!online}
            onClick={confirmDelete}
          >
            删掉
          </Button>
          <Button
            variant="primary"
            block
            disabled={deleting}
            onClick={requestCancel}
          >
            先留着
          </Button>
        </>
      }
    >
      <div className="flex min-w-0 flex-col gap-4">
        {deleteError ? (
          <AlertBar ref={alertRef}>没删掉，再试一次</AlertBar>
        ) : null}
        <p className="hd-text-body hd-num" style={{ margin: 0 }}>
          {category.eventCount
            ? `里面的 ${category.eventCount} 个安排不会删，会放到「${defaultName}」，颜色也跟着变。`
            : '里面没有安排。'}
        </p>
      </div>
    </BottomSheet>
  )
}

export function CategorySheet({
  categories,
  category = null,
  online,
  onClose,
  onSaved,
  onDeleted,
  onStale,
}: CategorySheetProps) {
  const editing = category
  const initialColorRef = useRef<CategoryColor>(
    editing ? editing.color : defaultCategoryColor(categories),
  )
  const initialIdsRef = useRef<Set<string>>(
    new Set(categories.map((item) => item.id)),
  )
  const baselinePromiseRef = useRef<Promise<Set<string>> | null>(null)
  const nameInputRef = useRef<HTMLInputElement>(null)
  const composingRef = useRef(false)
  const savingRef = useRef(false)
  const mountedRef = useRef(true)
  const alertRef = useRef<HTMLDivElement>(null)
  const goneRef = useRef(false)
  const unknownCreateRef = useRef(false)
  const unknownUpdateRef = useRef(false)
  const onCloseRef = useRef(onClose)
  const onStaleRef = useRef(onStale)

  onCloseRef.current = onClose
  onStaleRef.current = onStale

  const [name, setName] = useState(editing?.name ?? '')
  const [color, setColor] = useState<CategoryColor>(
    initialColorRef.current,
  )
  const [composing, setComposing] = useState(false)
  const [tried, setTried] = useState(false)
  const [serverNameError, setServerNameError] = useState<string | null>(null)
  const [saveError, setSaveError] = useState(0)
  const [saveErrorText, setSaveErrorText] = useState<string | null>(null)
  const [gone, setGone] = useState(false)
  const [nameErrorFocus, setNameErrorFocus] = useState(0)
  const [saving, setSaving] = useState(false)
  const [leave, setLeave] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)

  useEffect(() => {
    if (editing || baselinePromiseRef.current) return
    // 打开弹窗时先记下服务器上已有的分类；之后「刚才存进去的」不能认它们。
    baselinePromiseRef.current = api
      .listCategories({ timeoutMs: BASELINE_TIMEOUT_MS })
      .then(({ categories: list }) => new Set(list.map((item) => item.id)))
      .catch(() => initialIdsRef.current)
  }, [editing])

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      if (
        goneRef.current ||
        unknownCreateRef.current ||
        unknownUpdateRef.current
      ) {
        goneRef.current = false
        unknownCreateRef.current = false
        unknownUpdateRef.current = false
        onStaleRef.current?.()
      }
    }
  }, [])

  useEffect(() => {
    if (!saveError) return
    const frame = requestAnimationFrame(() => {
      alertRef.current?.scrollIntoView({ block: 'nearest' })
    })
    return () => cancelAnimationFrame(frame)
  }, [saveError])

  useEffect(() => {
    if (!nameErrorFocus) return
    const input = nameInputRef.current
    if (!input) return
    const field = input.closest('.hd-field')
    const errorElement = field?.querySelector('.hd-field__error')
    if (errorElement instanceof HTMLElement) {
      errorElement.scrollIntoView({ block: 'nearest' })
    } else {
      field?.scrollIntoView({ block: 'nearest' })
    }
    input.focus({ preventScroll: true })
  }, [nameErrorFocus])

  const trimmedName = normalizeCategoryName(name)
  const editingId = editing?.id ?? null
  const others = categories.filter((item) => item.id !== editingId)
  const sameColor = others.find((item) => item.color === color)
  const duplicate = composing
    ? undefined
    : findDuplicateCategory(categories, name, editingId)

  let nameError: string | undefined
  if (!composing) {
    if (serverNameError) {
      nameError = serverNameError
    } else if (duplicate) {
      nameError = duplicateCategoryName(trimmedName)
    } else if (trimmedName.length > CATEGORY_NAME_MAX_LENGTH) {
      nameError = `名字最多 ${CATEGORY_NAME_MAX_LENGTH} 个字`
    } else if (tried && trimmedName.length === 0) {
      nameError = '写个名字吧'
    }
  }

  const dirty = isCategoryDirty({
    category: editing,
    name,
    color,
    defaultColor: initialColorRef.current,
  })

  const defaultCategory = categories.find((item) => item.isDefault)
  const defaultName = defaultCategory?.name ?? ''

  const notifyStaleIfNeeded = (): void => {
    if (
      !goneRef.current &&
      !unknownCreateRef.current &&
      !unknownUpdateRef.current
    ) {
      return
    }
    goneRef.current = false
    unknownCreateRef.current = false
    unknownUpdateRef.current = false
    onStaleRef.current?.()
  }

  const notifyStaleAfterDuplicate = (): void => {
    if (!unknownCreateRef.current) return
    unknownCreateRef.current = false
    onStaleRef.current?.()
  }

  const finishClose = (): void => {
    notifyStaleIfNeeded()
    onCloseRef.current()
  }

  const requestClose = (): void => {
    if (savingRef.current) return
    if (goneRef.current) {
      finishClose()
      return
    }
    if (dirty) setLeave(true)
    else finishClose()
  }

  const handleNameChange = (event: ChangeEvent<HTMLInputElement>): void => {
    const next = event.target.value
    setServerNameError(null)
    if (composingRef.current) {
      setName(next)
    } else {
      setName(next.slice(0, CATEGORY_NAME_MAX_LENGTH))
    }
  }

  const handleCompositionStart = (): void => {
    composingRef.current = true
    setComposing(true)
  }

  const handleCompositionEnd = (
    event: CompositionEvent<HTMLInputElement>,
  ): void => {
    composingRef.current = false
    setComposing(false)
    setServerNameError(null)
    setName(event.currentTarget.value.slice(0, CATEGORY_NAME_MAX_LENGTH))
  }

  const save = async (): Promise<void> => {
    if (savingRef.current || composingRef.current || goneRef.current) return
    if (!online) return
    setTried(true)
    if (categoryNameError(name, categories, editingId)) {
      setNameErrorFocus((count) => count + 1)
      return
    }

    const nextName = normalizeCategoryName(name)
    savingRef.current = true
    setSaving(true)
    setSaveError(0)
    setSaveErrorText(null)
    setServerNameError(null)

    try {
      if (editing) {
        const input: CategoryPatchInput = { name: nextName, color }
        try {
          const { category: saved } = await api.updateCategory(
            editing.id,
            input,
          )
          if (!mountedRef.current) return
          unknownUpdateRef.current = false
          onSaved(saved)
          finishClose()
        } catch (error) {
          if (error instanceof RequestAbortedError) return
          if (!mountedRef.current) return
          if (error instanceof ApiError && error.status === 404) {
            goneRef.current = true
            setGone(true)
            setSaveError((count) => count + 1)
            return
          }
          if (isDuplicateError(error, nextName)) {
            setServerNameError(duplicateCategoryName(nextName))
            setNameErrorFocus((count) => count + 1)
            return
          }
          if (isUnknownOutcome(error)) unknownUpdateRef.current = true
          throw error
        }
        return
      }

      const input: CategoryCreateInput = { name: nextName, color }
      try {
        if (!baselinePromiseRef.current) {
          baselinePromiseRef.current = Promise.resolve(initialIdsRef.current)
        }
        await baselinePromiseRef.current
        if (!mountedRef.current) return
        const { category: saved } = await api.createCategory(input)
        if (!mountedRef.current) return
        onSaved(saved)
        finishClose()
      } catch (error) {
        if (error instanceof RequestAbortedError) return
        if (!mountedRef.current) return
        if (isDuplicateError(error, nextName)) {
          if (unknownCreateRef.current) {
            let latest: CategoryDto[]
            try {
              latest = (await api.listCategories()).categories
            } catch (refetchError) {
              if (refetchError instanceof RequestAbortedError) return
              throw refetchError
            }
            if (!mountedRef.current) return
            const baseline = baselinePromiseRef.current
            const knownIds = (await baseline) ?? initialIdsRef.current
            if (!mountedRef.current) return
            const match = latest.find(
              (item) =>
                item.name === nextName &&
                item.color === color &&
                !knownIds.has(item.id),
            )
            if (match) {
              unknownCreateRef.current = false
              onSaved(match)
              finishClose()
              return
            }
            notifyStaleAfterDuplicate()
          }
          if (!mountedRef.current) return
          setServerNameError(duplicateCategoryName(nextName))
          setNameErrorFocus((count) => count + 1)
          return
        }
        if (isCategoryLimitError(error)) {
          setSaveErrorText(error.message)
          setSaveError((count) => count + 1)
          return
        }
        if (isUnknownOutcome(error)) {
          unknownCreateRef.current = true
        }
        throw error
      }
    } catch (error) {
      if (error instanceof RequestAbortedError) return
      if (!mountedRef.current) return
      setSaveErrorText(null)
      setSaveError((count) => count + 1)
    } finally {
      savingRef.current = false
      if (mountedRef.current) setSaving(false)
    }
  }

  const handleNameKeyDown = (
    event: KeyboardEvent<HTMLInputElement>,
  ): void => {
    if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
      event.preventDefault()
      void save()
    }
  }

  const handleColorChange = (value: string): void => {
    const next = colorFromValue(value)
    if (next) setColor(next)
  }

  const controlsDisabled = !online || saving
  const saveDisabled = !online || gone

  const handleColorKeyDownCapture = (
    event: KeyboardEvent<HTMLDivElement>,
  ): void => {
    const { key } = event
    if (event.altKey || event.ctrlKey || event.metaKey) return
    if (
      key !== 'ArrowRight' &&
      key !== 'ArrowLeft' &&
      key !== 'ArrowDown' &&
      key !== 'ArrowUp'
    ) {
      return
    }
    if (controlsDisabled) return
    const group = event.currentTarget
    const items = [
      ...group.querySelectorAll<HTMLButtonElement>(
        '[role="radio"]:not([data-disabled])',
      ),
    ]
    if (items.length === 0) return
    const current = items.indexOf(document.activeElement as HTMLButtonElement)
    const forward = key === 'ArrowRight' || key === 'ArrowDown'
    const nextIndex =
      current === -1
        ? forward
          ? 0
          : items.length - 1
        : (current + (forward ? 1 : -1) + items.length) % items.length
    event.preventDefault()
    event.stopPropagation()
    const next = items[nextIndex]
    if (!next) return
    next.focus({ preventScroll: true })
    next.click()
    next.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }

  return (
    <>
      <BottomSheet
        open
        onOpenChange={(open) => {
          if (!open) requestClose()
        }}
        title={editing ? '改分类' : '新分类'}
        footer={
          <>
            <Button
              variant="secondary"
              block
              disabled={saving}
              onClick={requestClose}
            >
              取消
            </Button>
            <Button
              variant="primary"
              block
              loading={saving}
              loadingLabel="保存中"
              disabled={saveDisabled}
              onClick={save}
            >
              保存
            </Button>
          </>
        }
      >
        <div className="flex min-w-0 flex-col gap-4">
          {gone || saveError ? (
            <AlertBar ref={alertRef}>
              {gone
                ? '这个分类已经删掉了，不能再改'
                : (saveErrorText ??
                  '没存上，写的都还在，再点一次「保存」')}
            </AlertBar>
          ) : null}
          <Input
            ref={nameInputRef}
            label="名字"
            placeholder="比如 兼职"
            maxLength={CATEGORY_NAME_MAX_LENGTH}
            enterKeyHint="done"
            autoComplete="off"
            value={name}
            disabled={controlsDisabled}
            onChange={handleNameChange}
            onBlur={() => setTried(true)}
            onCompositionStart={handleCompositionStart}
            onCompositionEnd={handleCompositionEnd}
            onKeyDown={handleNameKeyDown}
            error={nameError}
          />
          <div className="hd-field">
            <span className="hd-field__label">颜色</span>
            <RadioGroupPrimitive.Root
              className="hd-colors"
              aria-label="颜色"
              value={color}
              onValueChange={handleColorChange}
              disabled={controlsDisabled}
              onKeyDownCapture={handleColorKeyDownCapture}
            >
              {CATEGORY_COLORS.map((item) => (
                <RadioGroupPrimitive.Item
                  key={item}
                  value={item}
                  className="hd-color"
                  data-cat={item}
                >
                  <i aria-hidden="true">
                    <Icon name="check-small" />
                  </i>
                  {CATEGORY_COLOR_LABELS[item]}
                </RadioGroupPrimitive.Item>
              ))}
            </RadioGroupPrimitive.Root>
            <p className="hd-text-sub" role="status" style={{ margin: 0 }}>
              {sameColor
                ? `「${sameColor.name}」也是这个颜色，月历上会分不清`
                : '月历上的小色条就是这个颜色'}
            </p>
          </div>
          {editing ? (
            editing.isDefault ? (
              <p className="hd-text-sub" style={{ margin: 0 }}>
                这一个删不掉。删了别的分类，里面的安排会放到这里。
              </p>
            ) : (
              <Button
                variant="danger"
                block
                disabled={controlsDisabled}
                onClick={() => setConfirmDelete(true)}
              >
                删除
              </Button>
            )
          ) : null}
        </div>
      </BottomSheet>

      {leave ? (
        <BottomSheet
          open
          onOpenChange={(open) => {
            if (!open) setLeave(false)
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

      {editing && confirmDelete ? (
        <DeleteConfirmSheet
          category={editing}
          defaultName={defaultName}
          online={online}
          onStale={onStale}
          onCancel={() => setConfirmDelete(false)}
          onDeleted={(id) => {
            setConfirmDelete(false)
            onDeleted?.(id)
            finishClose()
          }}
        />
      ) : null}
    </>
  )
}
