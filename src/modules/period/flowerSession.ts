// 花期模式在本次打开 App 期间的状态：
// - 默认普通；打开 App、从别的底部标签回到日历是普通；
// - 从统计、设置返回还在花期（只在内存里记，不写长期存储）；
// - 离开日历去别的页面后，过一会儿检查地址，不在允许停留的页面就清掉。
import { useSyncExternalStore } from 'react'

const KEEP_PATHS = new Set([
  '/calendar',
  '/calendar/flower-stats',
  '/settings/flower',
])

let active = false
let watchTimer: number | null = null
const listeners = new Set<() => void>()

function emit(): void {
  for (const listener of listeners) listener()
}

function stopWatch(): void {
  if (watchTimer === null) return
  window.clearInterval(watchTimer)
  watchTimer = null
}

/** 日历卸载后盯着地址：停在统计、设置上算数，去了别的标签就回普通。 */
export function watchFlowerRoute(): void {
  if (typeof window === 'undefined') return
  stopWatch()
  if (!active) return
  watchTimer = window.setInterval(() => {
    if (!active) {
      stopWatch()
      return
    }
    if (!KEEP_PATHS.has(window.location.pathname)) {
      active = false
      stopWatch()
      emit()
    }
  }, 50)
}

export function stopFlowerRouteWatch(): void {
  stopWatch()
}

export function getFlowerMode(): boolean {
  return active
}

export function setFlowerModeState(next: boolean): void {
  if (active === next) return
  active = next
  if (!next) stopWatch()
  emit()
}

export function subscribeFlowerMode(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function useFlowerMode(): boolean {
  return useSyncExternalStore(
    subscribeFlowerMode,
    getFlowerMode,
    getFlowerMode,
  )
}

/** 只测试或重新登录时清空，不在正式流程里主动调用。 */
export function resetFlowerModeForTest(): void {
  active = false
  stopWatch()
  emit()
}
