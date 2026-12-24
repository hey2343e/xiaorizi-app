// 系统返回键分层：每打开一层「返回时先关我」的层，就多一条历史记录；
// 按返回键只让最上面那一层请求关闭，再按一次才轮到下面一层。
// 弹窗、选日期面板和日历里点开一天都可以用它。
import { useEffect, useRef } from 'react'

const DEPTH_KEY = '__hdBackDepth'

interface BackLayerRecord {
  id: number
  active: boolean
  onBack: () => void
}

export interface BackLayerHandle {
  /** 这一层关掉了（按钮、下滑、Esc 或父组件主动关闭）：把历史记录退掉。 */
  close: () => void
}

const layers: BackLayerRecord[] = []
let nextLayerId = 1
let syncScheduled = false
let pendingGoTarget: number | null = null

function readDepth(): number {
  if (typeof window === 'undefined') return 0
  const state: unknown = window.history.state
  if (typeof state !== 'object' || state === null) return 0
  const value = (state as Record<string, unknown>)[DEPTH_KEY]
  return typeof value === 'number' && Number.isInteger(value) && value > 0
    ? value
    : 0
}

function pushGuard(depth: number): void {
  const state: unknown = window.history.state
  const nextState =
    typeof state === 'object' && state !== null
      ? { ...(state as Record<string, unknown>), [DEPTH_KEY]: depth }
      : { [DEPTH_KEY]: depth }
  window.history.pushState(nextState, '')
}

function syncHistory(): void {
  if (typeof window === 'undefined') return
  if (pendingGoTarget !== null) return
  const depth = readDepth()
  const desired = layers.length
  if (depth > desired) {
    pendingGoTarget = desired
    window.history.go(-(depth - desired))
    return
  }
  if (depth < desired) {
    let current = depth
    while (current < desired) {
      current += 1
      pushGuard(current)
    }
  }
}

function scheduleSync(): void {
  if (syncScheduled) return
  syncScheduled = true
  queueMicrotask(() => {
    syncScheduled = false
    syncHistory()
  })
}

function handlePopState(): void {
  if (typeof window === 'undefined') return
  const depth = readDepth()
  if (pendingGoTarget !== null && depth === pendingGoTarget) {
    // 是我们自己为了退掉记录而退回的，不是用户按了返回。
    pendingGoTarget = null
    syncHistory()
    return
  }
  const desired = layers.length
  if (depth < desired && desired > 0) {
    // 用户按了返回：先把这一层的记录同步补回去，
    // 这样很快再按一次返回时也不会直接离开这一页。
    let current = depth
    while (current < desired) {
      current += 1
      pushGuard(current)
    }
    const top = layers[layers.length - 1]
    if (top) {
      try {
        top.onBack()
      } finally {
        scheduleSync()
      }
    }
    return
  }
  if (depth === desired && desired > 0) {
    // 从别的页面返回时，历史记录正好停在某一层上：也先关掉最上面那一层。
    const top = layers[layers.length - 1]
    if (top) {
      try {
        top.onBack()
      } finally {
        scheduleSync()
      }
    }
    return
  }
  // 前进到旧记录，或弹窗关掉后多出来的记录：按当前层数修正。
  scheduleSync()
}

export function registerBackLayer(onBack: () => void): BackLayerHandle {
  const layer: BackLayerRecord = {
    id: nextLayerId,
    active: true,
    onBack,
  }
  nextLayerId += 1
  layers.push(layer)
  scheduleSync()
  return {
    close() {
      if (!layer.active) return
      layer.active = false
      const index = layers.indexOf(layer)
      if (index >= 0) layers.splice(index, 1)
      scheduleSync()
    },
  }
}

/**
 * React 里用：active 为真时压入一层，关闭或卸载时自动退掉。
 * onBack 每次渲染都可以换新函数，里面通过 ref 调用最新的。
 */
export function useBackLayer(active: boolean, onBack: () => void): void {
  const onBackRef = useRef(onBack)
  onBackRef.current = onBack
  useEffect(() => {
    if (!active) return
    const handle = registerBackLayer(() => onBackRef.current())
    return () => handle.close()
  }, [active])
}

if (typeof window !== 'undefined') {
  window.addEventListener('popstate', handlePopState)
  // 刷新页面时弹窗已经没了，把上次留下的那条历史记录退掉，
  // 刷新后按一次返回就能正常离开。
  if (readDepth() > 0) scheduleSync()
}
