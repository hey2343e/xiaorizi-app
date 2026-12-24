import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { CSSProperties, PointerEvent as ReactPointerEvent, ReactNode } from 'react'

const EDGE_ZONE = 20
const MOVE_THRESHOLD = 8
let activeClose: (() => void) | null = null

export interface SwipeRowProps {
  children: ReactNode
  title?: string
  onEdit?: () => void
  onDelete?: () => void
  editLabel?: string
  deleteLabel?: string
  className?: string
}

interface DragState {
  pointerId: number | null
  startX: number
  startY: number
  startOffset: number
  dragging: boolean
  cancelled: boolean
  moved: boolean
}

export function SwipeRow({
  children,
  title,
  onEdit,
  onDelete,
  editLabel = '编辑',
  deleteLabel = '删除',
  className,
}: SwipeRowProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  const actionsRef = useRef<HTMLDivElement>(null)
  const contentRef = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  const [actionsWidth, setActionsWidth] = useState(0)
  const [offset, setOffset] = useState(0)
  const openRef = useRef(false)
  const offsetRef = useRef(0)
  const dragRef = useRef<DragState | null>(null)
  const suppressClickUntilRef = useRef(0)

  openRef.current = open
  offsetRef.current = offset

  const closeSelf = useCallback(() => {
    setOpen(false)
    setOffset(0)
    offsetRef.current = 0
    openRef.current = false
    if (activeClose === closeSelf) activeClose = null
  }, [])

  const openSelf = useCallback(() => {
    if (activeClose && activeClose !== closeSelf) activeClose()
    activeClose = closeSelf
    setOpen(true)
    const width = actionsRef.current?.offsetWidth ?? actionsWidth
    if (width > 0) {
      setActionsWidth(width)
      setOffset(-width)
      offsetRef.current = -width
    }
    openRef.current = true
  }, [actionsWidth, closeSelf])

  useLayoutEffect(() => {
    const actions = actionsRef.current
    if (!actions) return
    const measure = (): void => {
      const width = actions.offsetWidth
      setActionsWidth(width)
      if (openRef.current) {
        setOffset(-width)
        offsetRef.current = -width
      }
    }
    measure()
    const observer =
      typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null
    observer?.observe(actions)
    window.addEventListener('resize', measure)
    return () => {
      observer?.disconnect()
      window.removeEventListener('resize', measure)
      if (activeClose === closeSelf) activeClose = null
    }
  }, [closeSelf])

  useEffect(() => {
    if (!open) return
    const onPointerDown = (event: PointerEvent): void => {
      const container = containerRef.current
      if (!container) return
      if (!container.contains(event.target as Node)) closeSelf()
    }
    const onScroll = (): void => {
      if (
        actionsRef.current?.contains(document.activeElement) &&
        containerRef.current?.contains(document.activeElement)
      ) {
        return
      }
      closeSelf()
    }
    document.addEventListener('pointerdown', onPointerDown, true)
    document.addEventListener('scroll', onScroll, true)
    window.addEventListener('scroll', onScroll, true)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true)
      document.removeEventListener('scroll', onScroll, true)
      window.removeEventListener('scroll', onScroll, true)
    }
  }, [open, closeSelf])

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>): void => {
    if (dragRef.current) return
    suppressClickUntilRef.current = 0
    if (event.pointerType === 'touch') {
      if (event.clientX <= EDGE_ZONE) return
    } else if (event.button !== 0) {
      return
    }
    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      startOffset: openRef.current ? -actionsWidth : 0,
      dragging: false,
      cancelled: false,
      moved: false,
    }
  }

  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>): void => {
    const drag = dragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    if (drag.cancelled) return
    const dx = event.clientX - drag.startX
    const dy = event.clientY - drag.startY
    if (!drag.dragging) {
      if (Math.abs(dx) < MOVE_THRESHOLD && Math.abs(dy) < MOVE_THRESHOLD) return
      if (Math.abs(dy) >= Math.abs(dx)) {
        drag.cancelled = true
        return
      }
      drag.dragging = true
      drag.moved = true
      containerRef.current?.setAttribute('data-dragging', '')
      try {
        event.currentTarget.setPointerCapture?.(event.pointerId)
      } catch {
        // 合成指针事件或不支持捕获时忽略
      }
    }
    const width = actionsWidth || actionsRef.current?.offsetWidth || 0
    const next = Math.min(0, Math.max(-width, drag.startOffset + dx))
    offsetRef.current = next
    containerRef.current?.style.setProperty('--hd-swipe', `${next}px`)
    setOffset(next)
  }

  const finishDrag = useCallback(
    (pointerId: number): void => {
      const drag = dragRef.current
      if (!drag || drag.pointerId !== pointerId) return
      dragRef.current = null
      containerRef.current?.removeAttribute('data-dragging')
      if (!drag.dragging) return
      suppressClickUntilRef.current = performance.now() + 350
      const width = actionsWidth || actionsRef.current?.offsetWidth || 0
      const current = offsetRef.current
      if (current <= -width * 0.35 && width > 0) {
        openSelf()
        const finalOffset = -width
        offsetRef.current = finalOffset
        setOffset(finalOffset)
      } else {
        closeSelf()
      }
    },
    [actionsWidth, closeSelf, openSelf],
  )

  const handleAction = (action?: () => void): void => {
    suppressClickUntilRef.current = 0
    closeSelf()
    action?.()
    const content = contentRef.current
    if (content) content.focus({ preventScroll: true })
  }

  useEffect(() => {
    const onPointerEnd = (event: PointerEvent): void => {
      finishDrag(event.pointerId)
    }
    window.addEventListener('pointerup', onPointerEnd)
    window.addEventListener('pointercancel', onPointerEnd)
    return () => {
      window.removeEventListener('pointerup', onPointerEnd)
      window.removeEventListener('pointercancel', onPointerEnd)
    }
  }, [finishDrag])

  const actionName = (label: string): string =>
    title ? `${label}：${title}` : label

  const swipeStyle = { '--hd-swipe': `${offset}px` } as CSSProperties

  return (
    <div
      ref={containerRef}
      data-swipe-row=""
      data-open={open ? '' : undefined}
      style={swipeStyle}
      className={['hd-swipe', className].filter(Boolean).join(' ')}
      onBlur={(event) => {
        if (!openRef.current) return
        const next = event.relatedTarget
        // Safari 点按钮不给焦点，relatedTarget 为空：不能当成离开本行，否则按钮点击被吞
        if (next === null) return
        if (
          next instanceof Node &&
          containerRef.current?.contains(next)
        ) {
          return
        }
        closeSelf()
      }}
      onClickCapture={(event) => {
        const target = event.target instanceof Node ? event.target : null
        const inActions =
          target !== null && Boolean(actionsRef.current?.contains(target))
        if (
          !inActions &&
          performance.now() < suppressClickUntilRef.current
        ) {
          event.preventDefault()
          event.stopPropagation()
          suppressClickUntilRef.current = 0
          return
        }
        if (openRef.current && !inActions) {
          event.preventDefault()
          event.stopPropagation()
          suppressClickUntilRef.current = 0
          closeSelf()
          return
        }
      }}
    >
      <div
        ref={actionsRef}
        className={[
          'hd-swipe__actions',
          open ? 'pointer-events-auto' : 'pointer-events-none',
        ].join(' ')}
      >
        <button
          type="button"
          className="hd-btn hd-btn--text"
          aria-label={actionName(editLabel)}
          onFocus={() => {
            if (!openRef.current) openSelf()
          }}
          onClick={() => handleAction(onEdit)}
        >
          {editLabel}
        </button>
        <button
          type="button"
          className="hd-btn hd-btn--text text-danger"
          aria-label={actionName(deleteLabel)}
          onFocus={() => {
            if (!openRef.current) openSelf()
          }}
          onClick={() => handleAction(onDelete)}
        >
          {deleteLabel}
        </button>
      </div>
      <div
        ref={contentRef}
        tabIndex={-1}
        className="hd-swipe__content outline-none"
        onPointerDownCapture={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={(event) => finishDrag(event.pointerId)}
        onPointerCancel={(event) => finishDrag(event.pointerId)}
      >
        {children}
      </div>
    </div>
  )
}
