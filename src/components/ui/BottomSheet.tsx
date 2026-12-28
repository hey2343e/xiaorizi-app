import * as DialogPrimitive from '@radix-ui/react-dialog'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { useBackLayer } from '../../lib/backLayers'

const MOVE_THRESHOLD = 8
// 按住超过这么久算长按（可能在选字或弹出系统菜单），不当作点击收键盘。
const LONG_PRESS_MS = 500

type DragSource = 'handle' | 'body'

interface DragState {
  source: DragSource
  target: Element | null
  startX: number
  startY: number
  startTime: number
  dragging: boolean
  cancelled: boolean
  touch: boolean
  pointerId: number | null
}

export interface BottomSheetTheme {
  mode?: string
  paper?: 'light' | 'dark'
  marker?: string
}

export interface BottomSheetProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: ReactNode
  children?: ReactNode
  footer?: ReactNode
  theme?: BottomSheetTheme
  className?: string
}

export function BottomSheet({
  open,
  onOpenChange,
  title,
  children,
  footer,
  theme,
  className,
}: BottomSheetProps) {
  const [sheetEl, setSheetEl] = useState<HTMLDivElement | null>(null)
  const bodyRef = useRef<HTMLDivElement>(null)
  const titleRef = useRef<HTMLHeadingElement>(null)
  const dragRef = useRef<DragState | null>(null)
  const suppressClickUntilRef = useRef(0)
  const previousFocusRef = useRef<HTMLElement | null>(null)
  const onOpenChangeRef = useRef(onOpenChange)
  const openRef = useRef(open)

  onOpenChangeRef.current = onOpenChange
  openRef.current = open

  // 系统返回键等于按「取消」：先让最上面这层请求关闭。
  useBackLayer(open, () => onOpenChangeRef.current(false))

  const setSheetRef = useCallback((node: HTMLDivElement | null) => {
    setSheetEl(node)
  }, [])

  useEffect(() => {
    if (!open || !sheetEl) return
    const sheet = sheetEl
    sheet.style.setProperty('--hd-drag', '0px')

    const updateKeyboard = (): void => {
      const viewport = window.visualViewport
      const keyboard =
        viewport && viewport.scale !== 1
          ? 0
          : viewport
            ? Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop)
            : 0
      sheet.style.setProperty('--hd-keyboard', `${keyboard}px`)
      const body = bodyRef.current
      const active = document.activeElement
      if (
        body &&
        active instanceof HTMLElement &&
        body.contains(active)
      ) {
        const bodyRect = body.getBoundingClientRect()
        const activeRect = active.getBoundingClientRect()
        if (activeRect.bottom > bodyRect.bottom) {
          body.scrollTop += activeRect.bottom - bodyRect.bottom
        } else if (activeRect.top < bodyRect.top) {
          body.scrollTop -= bodyRect.top - activeRect.top
        }
      }
    }

    let tapStart: {
      x: number
      y: number
      startedAt: number
      moved: boolean
      cancelled: boolean
    } | null = null
    const beginTap = (x: number, y: number): void => {
      tapStart = {
        x,
        y,
        startedAt: performance.now(),
        moved: false,
        cancelled: false,
      }
    }
    const moveTap = (x: number, y: number): void => {
      if (!tapStart) return
      if (
        Math.abs(x - tapStart.x) > MOVE_THRESHOLD ||
        Math.abs(y - tapStart.y) > MOVE_THRESHOLD
      ) {
        tapStart.moved = true
      }
    }
    const isInteractiveTarget = (target: EventTarget | null): boolean => {
      const element = target instanceof Element ? target : null
      if (!element) return false
      return Boolean(
        element.closest(
          'input, textarea, select, button, a, label, [contenteditable="true"], ' +
            '[role="button"], [role="radio"], [role="switch"], [role="checkbox"], ' +
            '[role="option"], [role="tab"], [role="menuitem"], [role="listbox"], ' +
            '[tabindex]:not([tabindex="-1"])',
        ),
      )
    }
    const isEditableElement = (element: Element | null): element is HTMLElement => {
      if (!(element instanceof HTMLElement)) return false
      if (element instanceof HTMLInputElement) {
        return !element.disabled && !element.readOnly
      }
      if (element instanceof HTMLTextAreaElement) {
        return !element.disabled && !element.readOnly
      }
      if (element instanceof HTMLSelectElement) {
        return !element.disabled
      }
      return element.isContentEditable
    }
    const isTapToDismiss = (event: MouseEvent): void => {
      const started = tapStart
      tapStart = null
      if (!started || started.moved || started.cancelled) return
      if (performance.now() - started.startedAt > LONG_PRESS_MS) return
      if (event.detail === 0) return
      // 按钮、选项、开关、另一个输入框：不提前收键盘，保证一次点中；
      // 点另一个输入框时焦点直接转过去，键盘不会先收再弹。
      if (isInteractiveTarget(event.target)) return
      const selection = window.getSelection()
      if (selection && !selection.isCollapsed) return
      const active = document.activeElement
      if (
        !active ||
        !sheet.contains(active) ||
        !isEditableElement(active)
      ) {
        return
      }
      active.blur()
    }

    updateKeyboard()
    const viewport = window.visualViewport
    viewport?.addEventListener('resize', updateKeyboard)
    viewport?.addEventListener('scroll', updateKeyboard)
    window.addEventListener('resize', updateKeyboard)

    const hasScrolledAncestor = (target: EventTarget | null): boolean => {
      const body = bodyRef.current
      if (!body) return false
      let element: Element | null =
        target instanceof Element ? target : null
      while (element) {
        if (element === body) return body.scrollTop > 0
        if (element instanceof HTMLElement) {
          const overflowY = getComputedStyle(element).overflowY
          if (
            /(auto|scroll|overlay)/.test(overflowY) &&
            element.scrollTop > 0
          ) {
            return true
          }
        }
        if (element === sheet) break
        element = element.parentElement
      }
      return false
    }

    const sourceForTarget = (
      target: EventTarget | null,
    ): DragSource | null => {
      const element = target instanceof Element ? target : null
      if (!element) return null
      // 滚轮自己处理上下滑动，不触发弹窗下滑关闭。
      if (element.closest('[data-sheet-no-drag]')) return null
      if (element.closest('.hd-sheet__grip, .hd-sheet__head')) return 'handle'
      if (element.closest('.hd-sheet__body')) {
        const body = bodyRef.current
        if (!body || hasScrolledAncestor(target)) return null
        return 'body'
      }
      return null
    }

    const startDrag = (
      source: DragSource,
      target: Element | null,
      clientX: number,
      clientY: number,
      pointerId: number | null,
      touch: boolean,
    ): void => {
      if (source === 'body' && hasScrolledAncestor(target)) return
      dragRef.current = {
        source,
        target,
        startX: clientX,
        startY: clientY,
        startTime: performance.now(),
        dragging: false,
        cancelled: false,
        touch,
        pointerId,
      }
    }

    const updateDrag = (
      drag: DragState,
      clientX: number,
      clientY: number,
    ): boolean => {
      if (drag.cancelled) return false
      if (drag.source === 'body' && hasScrolledAncestor(drag.target)) {
        drag.cancelled = true
        return false
      }
      const dx = clientX - drag.startX
      const dy = clientY - drag.startY
      if (!drag.dragging) {
        if (Math.abs(dx) < MOVE_THRESHOLD && Math.abs(dy) < MOVE_THRESHOLD) {
          return false
        }
        if (dy <= 0 || Math.abs(dx) > Math.abs(dy)) {
          drag.cancelled = true
          return false
        }
        drag.dragging = true
        sheet.setAttribute('data-dragging', '')
      }
      const offset = Math.max(0, dy)
      sheet.style.setProperty('--hd-drag', `${offset}px`)
      return true
    }

    const finishDrag = (cancelledEvent: boolean): void => {
      const drag = dragRef.current
      if (!drag) return
      dragRef.current = null
      sheet.removeAttribute('data-dragging')
      if (!drag.dragging) {
        sheet.style.setProperty('--hd-drag', '0px')
        return
      }
      suppressClickUntilRef.current = performance.now() + 350
      if (!cancelledEvent) {
        const height = sheet.offsetHeight || 1
        const current =
          Number.parseFloat(sheet.style.getPropertyValue('--hd-drag')) || 0
        const elapsed = Math.max(1, performance.now() - drag.startTime)
        const velocity = current / elapsed
        const threshold = Math.max(60, Math.min(120, height * 0.25))
        if (current >= threshold || (current >= 24 && velocity >= 0.5)) {
          onOpenChangeRef.current(false)
          requestAnimationFrame(() => {
            if (openRef.current && sheet.isConnected) {
              sheet.style.setProperty('--hd-drag', '0px')
            }
          })
          return
        }
      }
      sheet.style.setProperty('--hd-drag', '0px')
    }

    const onTouchStart = (event: TouchEvent): void => {
      if (event.touches.length !== 1) {
        tapStart = null
        const drag = dragRef.current
        if (drag && drag.touch) finishDrag(true)
        return
      }
      const touch = event.touches[0]
      if (!touch) return
      beginTap(touch.clientX, touch.clientY)
      const source = sourceForTarget(event.target)
      if (!source) return
      const target = event.target instanceof Element ? event.target : null
      startDrag(source, target, touch.clientX, touch.clientY, null, true)
    }

    const onTouchMove = (event: TouchEvent): void => {
      const touch = event.touches[0] ?? event.changedTouches[0]
      if (event.touches.length !== 1) {
        if (tapStart) tapStart.moved = true
      } else if (touch) {
        moveTap(touch.clientX, touch.clientY)
      }
      const drag = dragRef.current
      if (!drag || !drag.touch) return
      if (event.touches.length !== 1) {
        finishDrag(true)
        return
      }
      if (!touch) return
      if (
        updateDrag(drag, touch.clientX, touch.clientY) &&
        event.cancelable
      ) {
        event.preventDefault()
      }
    }

    const onTouchEnd = (event: TouchEvent): void => {
      const drag = dragRef.current
      if (!drag || !drag.touch) return
      if (event.touches.length > 0) {
        finishDrag(true)
        return
      }
      finishDrag(false)
    }

    const onTouchCancel = (): void => {
      tapStart = null
      const drag = dragRef.current
      if (!drag || !drag.touch) return
      finishDrag(true)
    }

    const onPointerDown = (event: PointerEvent): void => {
      if (event.pointerType === 'touch') return
      if (event.button !== 0) {
        tapStart = null
        return
      }
      beginTap(event.clientX, event.clientY)
      const source = sourceForTarget(event.target)
      if (!source) return
      const target = event.target instanceof Element ? event.target : null
      const editable = target?.closest(
        'input, textarea, select, [contenteditable="true"]',
      )
      if (editable && source === 'body') return
      startDrag(
        source,
        target,
        event.clientX,
        event.clientY,
        event.pointerId,
        false,
      )
      const interactive = target?.closest(
        'input, textarea, select, button, a, [contenteditable="true"]',
      )
      if (source === 'handle' || !interactive) event.preventDefault()
    }

    const onPointerMove = (event: PointerEvent): void => {
      if (event.pointerType !== 'touch') {
        moveTap(event.clientX, event.clientY)
      }
      const drag = dragRef.current
      if (!drag || drag.touch || drag.pointerId !== event.pointerId) return
      updateDrag(drag, event.clientX, event.clientY)
    }

    const onPointerUp = (event: PointerEvent): void => {
      const drag = dragRef.current
      if (!drag || drag.touch || drag.pointerId !== event.pointerId) return
      finishDrag(event.type === 'pointercancel')
    }

    const onClickCapture = (event: MouseEvent): void => {
      if (performance.now() < suppressClickUntilRef.current) {
        event.preventDefault()
        event.stopPropagation()
        suppressClickUntilRef.current = 0
        tapStart = null
        return
      }
      isTapToDismiss(event)
    }

    // 长按弹出系统菜单、选中文字时，后面松手产生的 click 都不算点。
    const onContextMenu = (): void => {
      if (tapStart) tapStart.cancelled = true
    }
    const onSelectionChange = (): void => {
      if (!tapStart) return
      const selection = window.getSelection()
      if (selection && !selection.isCollapsed) tapStart.cancelled = true
    }
    const onSelectStart = (): void => {
      if (tapStart) tapStart.cancelled = true
    }

    sheet.addEventListener('touchstart', onTouchStart, { passive: true })
    sheet.addEventListener('touchmove', onTouchMove, { passive: false })
    sheet.addEventListener('touchend', onTouchEnd, { passive: true })
    sheet.addEventListener('touchcancel', onTouchCancel, { passive: true })
    sheet.addEventListener('pointerdown', onPointerDown)
    window.addEventListener('pointermove', onPointerMove)
    window.addEventListener('pointerup', onPointerUp)
    window.addEventListener('pointercancel', onPointerUp)
    sheet.addEventListener('click', onClickCapture, true)
    sheet.addEventListener('contextmenu', onContextMenu)
    document.addEventListener('selectionchange', onSelectionChange)
    document.addEventListener('selectstart', onSelectStart)

    return () => {
      viewport?.removeEventListener('resize', updateKeyboard)
      viewport?.removeEventListener('scroll', updateKeyboard)
      window.removeEventListener('resize', updateKeyboard)
      sheet.removeEventListener('touchstart', onTouchStart)
      sheet.removeEventListener('touchmove', onTouchMove)
      sheet.removeEventListener('touchend', onTouchEnd)
      sheet.removeEventListener('touchcancel', onTouchCancel)
      sheet.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('pointermove', onPointerMove)
      window.removeEventListener('pointerup', onPointerUp)
      window.removeEventListener('pointercancel', onPointerUp)
      sheet.removeEventListener('click', onClickCapture, true)
      sheet.removeEventListener('contextmenu', onContextMenu)
      document.removeEventListener('selectionchange', onSelectionChange)
      document.removeEventListener('selectstart', onSelectStart)
      sheet.style.removeProperty('--hd-keyboard')
      sheet.removeAttribute('data-dragging')
      dragRef.current = null
    }
  }, [open, sheetEl])

  const themeAttrs = {
    'data-mode': theme?.mode,
    'data-paper': theme?.paper,
    'data-marker': theme?.marker,
  }

  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay
          className="hd-scrim"
          {...themeAttrs}
          // 松手才关：按下就关的话，手指还没抬起弹窗已消失，松手会误点到后面的按钮
          onClick={() => onOpenChange(false)}
        />
        <DialogPrimitive.Content
          ref={setSheetRef}
          className={['hd-sheet', className].filter(Boolean).join(' ')}
          {...themeAttrs}
          onOpenAutoFocus={(event) => {
            event.preventDefault()
            previousFocusRef.current =
              document.activeElement instanceof HTMLElement
                ? document.activeElement
                : null
            titleRef.current?.focus({ preventScroll: true })
          }}
          onCloseAutoFocus={(event) => {
            const previous = previousFocusRef.current
            if (previous && previous.isConnected) {
              event.preventDefault()
              previous.focus({ preventScroll: true })
            }
          }}
        >
          <div className="hd-sheet__grip" />
          <div className="hd-sheet__head">
            <DialogPrimitive.Title
              ref={titleRef}
              tabIndex={-1}
              className="hd-text-title outline-none"
            >
              {title}
            </DialogPrimitive.Title>
          </div>
          <div ref={bodyRef} className="hd-sheet__body">
            {children}
          </div>
          {footer !== undefined ? (
            <div className="hd-sheet__foot">{footer}</div>
          ) : null}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  )
}
