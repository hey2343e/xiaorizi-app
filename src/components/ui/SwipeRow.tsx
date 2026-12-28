import { useCallback, useEffect, useRef, useState } from 'react'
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
  const [offset, setOffset] = useState(0)
  const openRef = useRef(false)
  const offsetRef = useRef(0)
  const measuredWidthRef = useRef(0)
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

  /** 用到时再量，没拉开的行挂上时不读布局 */
  const measureActions = useCallback((): number => {
    const actions = actionsRef.current
    if (!actions) return 0
    const width = actions.offsetWidth
    measuredWidthRef.current = width
    return width
  }, [])

  const openSelf = useCallback(() => {
    if (activeClose && activeClose !== closeSelf) activeClose()
    activeClose = closeSelf
    const width = measureActions()
    setOpen(true)
    if (width > 0) {
      setOffset(-width)
      offsetRef.current = -width
    }
    openRef.current = true
  }, [closeSelf, measureActions])

  // 拉开以后字号变了、转屏，宽度照旧跟着变；没拉开时不各自监听
  useEffect(() => {
    if (!open) return
    const actions = actionsRef.current
    if (!actions) return
    const measure = (): void => {
      const width = measureActions()
      if (openRef.current) {
        setOffset(-width)
        offsetRef.current = -width
      }
    }
    const observer =
      typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null
    observer?.observe(actions)
    window.addEventListener('resize', measure)
    return () => {
      observer?.disconnect()
      window.removeEventListener('resize', measure)
    }
  }, [open, measureActions])

  useEffect(
    () => () => {
      if (activeClose === closeSelf) activeClose = null
    },
    [closeSelf],
  )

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
    const width = measureActions()
    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      startOffset: openRef.current ? -width : 0,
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
    const width = measuredWidthRef.current || measureActions()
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
      const width = measuredWidthRef.current || measureActions()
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
    [closeSelf, measureActions, openSelf],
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

  // 左右滑归我们管以后，要拦掉 touchmove 的默认行为；否则 Chrome 会当成页面还在惯性滑动，
  // 滑完约 1 秒里点哪里都没反应。React 的 onTouchMove 拦不住，必须用原生监听。
  useEffect(() => {
    const content = contentRef.current
    if (!content) return
    const onTouchMove = (event: TouchEvent): void => {
      const drag = dragRef.current
      if (!drag || drag.cancelled || !event.cancelable) return
      if (!drag.dragging) {
        // pointermove 可能比 touchmove 晚一步，这里先按同样的阈值判方向：
        // 还没认定方向、或认定是上下滑，都不拦。
        const touch = event.touches[0]
        if (!touch) return
        const dx = touch.clientX - drag.startX
        const dy = touch.clientY - drag.startY
        if (Math.abs(dx) < MOVE_THRESHOLD && Math.abs(dy) < MOVE_THRESHOLD) {
          return
        }
        if (Math.abs(dy) >= Math.abs(dx)) return
      }
      event.preventDefault()
    }
    content.addEventListener('touchmove', onTouchMove, { passive: false })
    return () => {
      content.removeEventListener('touchmove', onTouchMove)
    }
  }, [])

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
