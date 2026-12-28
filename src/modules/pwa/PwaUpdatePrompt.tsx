import { useEffect, useState } from 'react'
import { UndoToast } from '../../components/ui/UndoToast.tsx'
import { subscribePwaUpdates } from './register.ts'
import type { PwaUpdateHandle } from './register.ts'
import { isUpdatePromptBlocked } from './update.ts'
import type { PromptBlockers } from './update.ts'

const EDITABLE_INPUT_TYPES = new Set([
  'text',
  'search',
  'email',
  'url',
  'tel',
  'password',
  'number',
  'date',
  'datetime-local',
  'month',
  'time',
  'week',
])

function isEditableTarget(element: Element | null): boolean {
  if (!(element instanceof HTMLElement)) return false
  if (element.isContentEditable) return true
  if (element instanceof HTMLTextAreaElement) return true
  if (element instanceof HTMLSelectElement) return true
  if (element instanceof HTMLInputElement) {
    return EDITABLE_INPUT_TYPES.has(element.type)
  }
  const role = element.getAttribute('role')
  if (role === 'textbox' || role === 'combobox' || role === 'searchbox') {
    return true
  }
  return false
}

function readPromptBlockers(): PromptBlockers {
  return {
    dialogOpen: Boolean(
      document.querySelector(
        '[role="dialog"], [role="alertdialog"], dialog[open], .hd-sheet, .hd-scrim',
      ),
    ),
    editableFocused: isEditableTarget(document.activeElement),
    dragging: Boolean(
      document.querySelector('[data-dragging], [data-lifted]'),
    ),
    moving: Boolean(document.querySelector('[data-moving]')),
    otherToastVisible: Boolean(
      document.querySelector('.hd-toast:not(.hd-toast--pwa)'),
    ),
  }
}

/** 等挡住提示的情况都结束后再返回 false。 */
function usePromptBlocked(
  active: boolean,
): [boolean, (value: boolean) => void] {
  const [blocked, setBlocked] = useState(false)

  useEffect(() => {
    if (!active) return
    let alive = true
    const update = (): void => {
      if (!alive) return
      setBlocked(isUpdatePromptBlocked(readPromptBlockers()))
    }
    const observer = new MutationObserver(update)
    observer.observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: [
        'class',
        'data-state',
        'data-dragging',
        'data-lifted',
        'data-moving',
        'open',
        'role',
      ],
    })
    document.addEventListener('focusin', update)
    document.addEventListener('focusout', update)
    document.addEventListener('pointerup', update)
    document.addEventListener('pointercancel', update)
    document.addEventListener('touchend', update)
    update()
    return () => {
      alive = false
      observer.disconnect()
      document.removeEventListener('focusin', update)
      document.removeEventListener('focusout', update)
      document.removeEventListener('pointerup', update)
      document.removeEventListener('pointercancel', update)
      document.removeEventListener('touchend', update)
    }
  }, [active])

  return [blocked, setBlocked]
}

/**
 * 「有新版本 · 刷新」底部小条。任何时候都不自己刷新页面；
 * 只有点了刷新才让当前标签页换成新版本。
 */
export function PwaUpdatePrompt() {
  const [update, setUpdate] = useState<PwaUpdateHandle | null>(null)
  const [open, setOpen] = useState(false)
  const [low, setLow] = useState(false)
  const [blocked, setBlocked] = usePromptBlocked(update !== null)

  useEffect(() => {
    return subscribePwaUpdates((handle) => {
      setOpen(false)
      setUpdate(handle)
    })
  }, [])

  useEffect(() => {
    if (!update || open) return
    // 第一次拿到新版本时，blocked 可能还来不及更新，这里再看一眼当前页面。
    if (blocked || isUpdatePromptBlocked(readPromptBlockers())) {
      if (!blocked) setBlocked(true)
      return
    }
    setLow(!document.querySelector('.hd-nav'))
    setOpen(true)
  }, [update, blocked, open, setBlocked])

  const handleUndo = (): void => {
    if (!update) return
    update.apply()
    // 新版本没接管时不能一直卡着，5 秒后直接刷新这一页。
    window.setTimeout(() => {
      window.location.reload()
    }, 5000)
  }

  if (!update || !open) return null

  return (
    <UndoToast
      open={open}
      toastKey="pwa-update"
      message="有新版本"
      actionLabel="刷新"
      duration={10000}
      className={low ? 'hd-toast--low hd-toast--pwa' : 'hd-toast--pwa'}
      onUndo={handleUndo}
      onDismiss={() => {
        setOpen(false)
        setUpdate(null)
      }}
    />
  )
}
