import { useCallback, useEffect, useRef } from 'react'
import type { PointerEvent, ReactNode } from 'react'

export interface UndoToastProps {
  open: boolean
  toastKey?: string | number
  message?: ReactNode
  actionLabel?: ReactNode
  actionDisabled?: boolean
  duration?: number
  onUndo?: () => void
  onDismiss?: (key: string | number) => void
  onConfirm?: (key: string | number) => void
  className?: string
}

interface PauseSources {
  touch: boolean
  hover: boolean
  focus: boolean
}

export function UndoToast({
  open,
  toastKey = 'default',
  message = '已删除',
  actionLabel = '撤销',
  actionDisabled = false,
  duration = 5000,
  onUndo,
  onDismiss,
  onConfirm,
  className,
}: UndoToastProps) {
  const remainingRef = useRef(duration)
  const startedAtRef = useRef(0)
  const timerRef = useRef<number | null>(null)
  const sourcesRef = useRef<PauseSources>({
    touch: false,
    hover: false,
    focus: false,
  })
  const openRef = useRef(open)
  const keyRef = useRef<string | number>(toastKey)
  const onUndoRef = useRef(onUndo)
  const onDismissRef = useRef(onDismiss)
  const onConfirmRef = useRef(onConfirm)
  const wasOpenRef = useRef(false)
  const previousKeyRef = useRef<string | number>(toastKey)

  openRef.current = open
  keyRef.current = toastKey
  onUndoRef.current = onUndo
  onDismissRef.current = onDismiss
  onConfirmRef.current = onConfirm

  const isPaused = useCallback(
    () =>
      sourcesRef.current.touch ||
      sourcesRef.current.hover ||
      sourcesRef.current.focus,
    [],
  )

  const clearTimer = useCallback(() => {
    if (timerRef.current === null) return
    window.clearTimeout(timerRef.current)
    timerRef.current = null
  }, [])

  const stopTimer = useCallback(() => {
    if (timerRef.current === null) return
    window.clearTimeout(timerRef.current)
    timerRef.current = null
    const elapsed = Date.now() - startedAtRef.current
    remainingRef.current = Math.max(0, remainingRef.current - elapsed)
  }, [])

  const startTimer = useCallback(() => {
    if (timerRef.current !== null || !openRef.current || isPaused()) return
    startedAtRef.current = Date.now()
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null
      const current = keyRef.current
      onConfirmRef.current?.(current)
      onDismissRef.current?.(current)
    }, remainingRef.current)
  }, [isPaused])

  useEffect(() => {
    const previousKey = previousKeyRef.current
    const wasOpen = wasOpenRef.current
    const keyChanged = previousKey !== toastKey
    if (open && wasOpen && keyChanged) {
      onConfirmRef.current?.(previousKey)
    }
    wasOpenRef.current = open
    previousKeyRef.current = toastKey
    clearTimer()
    if (!open) {
      sourcesRef.current = { touch: false, hover: false, focus: false }
      remainingRef.current = duration
      return
    }
    if (!wasOpen) {
      sourcesRef.current = { touch: false, hover: false, focus: false }
    }
    remainingRef.current = duration
    startTimer()
    return () => {
      clearTimer()
    }
  }, [open, toastKey, duration, clearTimer, startTimer])

  const setSource = (source: keyof PauseSources, active: boolean): void => {
    const before = isPaused()
    sourcesRef.current[source] = active
    const after = isPaused()
    if (!before && after) stopTimer()
    else if (before && !after) startTimer()
  }

  const handleUndo = (): void => {
    stopTimer()
    const current = keyRef.current
    onUndoRef.current?.()
    onDismissRef.current?.(current)
  }

  if (!open) return null

  return (
    <div
      className={['hd-toast', className].filter(Boolean).join(' ')}
      role="status"
      aria-live="polite"
      onPointerEnter={(event: PointerEvent<HTMLDivElement>) => {
        if (event.pointerType !== 'touch') setSource('hover', true)
      }}
      onPointerLeave={(event: PointerEvent<HTMLDivElement>) => {
        if (event.pointerType !== 'touch') setSource('hover', false)
      }}
      onPointerDown={(event: PointerEvent<HTMLDivElement>) => {
        if (event.pointerType === 'touch') setSource('touch', true)
      }}
      onPointerUp={(event: PointerEvent<HTMLDivElement>) => {
        if (event.pointerType === 'touch') setSource('touch', false)
      }}
      onPointerCancel={(event: PointerEvent<HTMLDivElement>) => {
        if (event.pointerType === 'touch') setSource('touch', false)
      }}
      onFocusCapture={() => setSource('focus', true)}
      onBlurCapture={(event) => {
        const next = event.relatedTarget
        if (
          !(next instanceof Node) ||
          !event.currentTarget.contains(next)
        ) {
          setSource('focus', false)
        }
      }}
    >
      <span>{message} · </span>
      <button
        type="button"
        className="hd-btn"
        disabled={actionDisabled}
        onClick={handleUndo}
      >
        {actionLabel}
      </button>
    </div>
  )
}
