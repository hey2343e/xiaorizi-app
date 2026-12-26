import { useCallback, useEffect, useLayoutEffect, useRef } from 'react'
import type { RefObject } from 'react'

const FOCUSABLE = [
  'button:not([disabled]):not([data-disabled])',
  '[role="radio"]:not([disabled]):not([data-disabled])',
  '[role="switch"]:not([disabled])',
  'a[href]',
  '[tabindex]:not([tabindex="-1"])',
].join(', ')

/**
 * 操作中的按钮因为成功或弹回被换掉时，把焦点放到同一块里最合适的按钮。
 * 只要焦点还在这一块里就一直盯着；用户自己把焦点移出这一块就立刻放手，不再抢回来。
 */
export function useFocusRestore(
  rootRef: RefObject<HTMLElement | null>,
  pickTarget?: (root: HTMLElement, section: string) => HTMLElement | null,
): (section: string) => void {
  const pendingRef = useRef<string | null>(null)
  const pickRef = useRef(pickTarget)
  pickRef.current = pickTarget

  const arm = useCallback((section: string): void => {
    pendingRef.current = section
  }, [])

  useEffect(() => {
    const root = (): HTMLElement | null => rootRef.current
    const isOutside = (target: EventTarget | null): boolean => {
      const current = root()
      if (!current) return true
      return !(target instanceof Node) || !current.contains(target)
    }
    const onFocusIn = (event: FocusEvent): void => {
      const target = event.target
      // 只认真正落到另一个可聚焦元素上的焦点；按钮被换掉时浏览器把焦点交给
      // body 或中间容器，不算用户自己移走。
      if (!(target instanceof HTMLElement)) return
      if (target === document.body || target === document.documentElement) {
        return
      }
      if (target !== document.activeElement) return
      if (!target.matches(FOCUSABLE)) return
      if (isOutside(target)) pendingRef.current = null
    }
    const onPointerDown = (event: PointerEvent): void => {
      if (isOutside(event.target)) pendingRef.current = null
    }
    document.addEventListener('focusin', onFocusIn)
    document.addEventListener('pointerdown', onPointerDown, true)
    return () => {
      document.removeEventListener('focusin', onFocusIn)
      document.removeEventListener('pointerdown', onPointerDown, true)
    }
  }, [rootRef])

  useLayoutEffect(() => {
    const root = rootRef.current
    const section = pendingRef.current
    if (!root || section === null) return
    const active = document.activeElement
    if (
      active instanceof HTMLElement &&
      active !== document.body &&
      active !== document.documentElement
    ) {
      if (!root.contains(active)) {
        pendingRef.current = null
        return
      }
      if (active.isConnected) return
    }
    const scope =
      root.querySelector<HTMLElement>(`[data-focus-section="${section}"]`) ??
      root
    const checked = scope.querySelector<HTMLElement>(
      '[role="radio"][aria-checked="true"]',
    )
    const first = scope.matches(FOCUSABLE)
      ? scope
      : scope.querySelector<HTMLElement>(FOCUSABLE)
    const target =
      pickRef.current?.(root, section) ??
      checked ??
      first
    if (target) target.focus({ preventScroll: true })
    else root.focus({ preventScroll: true })
  })

  return arm
}
