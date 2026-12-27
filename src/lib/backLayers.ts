// 系统返回键分层：每打开一层「返回时先关我」的层，先备好几条历史记录；
// 每按一次返回用掉一条，只让最上面那一层请求关闭，当场不补。
// 用户下次真的碰屏幕或键盘时再补满，这样不碰屏幕连按返回不会被浏览器跳过。
// 弹窗、选日期面板和日历里点开一天都可以用它。
import { useEffect, useRef } from 'react'

// 一次备好的返回记录条数（docs/02 第 7.2 节：中间不碰屏幕至少拦住 6 次）。
const MAX_GUARDS = 6
// 每条备用记录的状态里记着它在第几条（1 到 6）；基础页面的记录没有这个值。
const GUARD_KEY = '__hdBackGuard'

interface BackLayerRecord {
  id: number
  active: boolean
  onBack: () => void
}

export interface BackLayerHandle {
  /** 这一层关掉了（按钮、下滑、Esc 或父组件主动关闭）：退掉多余的备用记录。 */
  close: () => void
}

const layers: BackLayerRecord[] = []
let nextLayerId = 1
// 当前停在第几条备用记录上；0 表示在页面的基础记录上（没有备用记录可用）。
let currentPos = 0
// 我们自己发起的 history.go 的目标位置；到之前不能把它当成用户按返回。
let pendingGoTarget: number | null = null
// 备用记录是在哪个页面上备好的；页面换掉后不能再往上补旧记录。
let guardPath: string | null = null
let syncScheduled = false
let popStateActive = false
let popStateReleaseTimer: ReturnType<typeof setTimeout> | null = null
let listening = false

function readPos(): number {
  if (typeof window === 'undefined') return 0
  const state: unknown = window.history.state
  if (typeof state !== 'object' || state === null) return 0
  const value = (state as Record<string, unknown>)[GUARD_KEY]
  return typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= 1 &&
    value <= MAX_GUARDS
    ? value
    : 0
}

function readPath(): string {
  if (typeof window === 'undefined') return ''
  return window.location.pathname + window.location.search + window.location.hash
}

function pushGuard(pos: number): void {
  const state: unknown = window.history.state
  const nextState =
    typeof state === 'object' && state !== null
      ? { ...(state as Record<string, unknown>), [GUARD_KEY]: pos }
      : { [GUARD_KEY]: pos }
  window.history.pushState(nextState, '')
}

// 把备用记录补满到 MAX_GUARDS 条。只在用户刚点过/按过键盘、
// 或者第一层刚打开时调用；按返回之后当场不补。
function refillGuards(): void {
  if (typeof window === 'undefined') return
  if (pendingGoTarget !== null) return
  if (layers.length === 0) return
  const actual = readPos()
  if (actual !== currentPos) {
    // 当前记录已经不是我们记着的那条（比如页面被换走了），先按实际来。
    currentPos = actual
  }
  const path = readPath()
  if (currentPos > 0 && guardPath !== null && guardPath !== path) {
    // 停在旧页面的备用记录上，不能把新页面的记录接在旧记录后面。
    return
  }
  if (currentPos === 0) guardPath = path
  else if (guardPath === null) guardPath = path
  while (currentPos < MAX_GUARDS) {
    currentPos += 1
    pushGuard(currentPos)
  }
}

function requestGoToBase(): void {
  if (typeof window === 'undefined') return
  if (pendingGoTarget !== null) return
  if (currentPos <= 0) return
  pendingGoTarget = 0
  window.history.go(-currentPos)
}

function syncHistory(): void {
  if (typeof window === 'undefined') return
  if (pendingGoTarget !== null) return
  const actual = readPos()
  if (actual !== currentPos) {
    // 路由换页或 replace 把当前记录改掉了（退出登录、改密码、登录过期、换页面）。
    // 这时不能 history.go 往回退，否则会把旧页面带回来。
    currentPos = actual
    guardPath = null
    return
  }
  if (layers.length > 0) {
    // 层还开着：不自动补记录，等用户碰屏幕或键盘时再补。
    return
  }
  requestGoToBase()
}

function markPopStateActive(): void {
  popStateActive = true
  if (popStateReleaseTimer !== null) clearTimeout(popStateReleaseTimer)
  popStateReleaseTimer = setTimeout(() => {
    popStateActive = false
    popStateReleaseTimer = null
  }, 0)
}

function scheduleSync(): void {
  if (syncScheduled) return
  syncScheduled = true
  if (popStateActive) {
    // 用户连着按返回时，先让排队的返回走完，再一次退掉剩下的记录，
    // 免得两次 history.go 叠在一起退过头。
    setTimeout(() => {
      syncScheduled = false
      syncHistory()
    }, 0)
    return
  }
  queueMicrotask(() => {
    syncScheduled = false
    syncHistory()
  })
}

function handlePopState(): void {
  if (typeof window === 'undefined') return
  markPopStateActive()
  const newPos = readPos()

  if (pendingGoTarget !== null && newPos === pendingGoTarget) {
    // 是我们自己退掉多余记录，不是用户按了返回/前进。
    pendingGoTarget = null
    currentPos = newPos
    if (newPos === 0) {
      guardPath = null
      if (layers.length > 0) {
        // 关掉后马上又打开（或刚打开层时正在退旧记录）：现在已回到基础记录，
        // 趁用户刚点过屏幕重新备好。
        refillGuards()
      }
    }
    return
  }

  if (pendingGoTarget !== null) {
    // 我们发起的退记录还没到目标就被别的跳转打断了，不能当成用户按返回。
    pendingGoTarget = null
    currentPos = newPos
    return
  }

  const previous = currentPos
  currentPos = newPos

  if (newPos < previous) {
    // 用户按了返回：用掉一条记录，让最上面那层请求关闭，当场不补。
    const top = layers[layers.length - 1]
    if (top) {
      top.onBack()
      return
    }
    if (newPos > 0) scheduleSync()
    return
  }

  if (newPos > previous) {
    // 用户按了前进：不重开弹窗，也不关弹窗。
    if (layers.length === 0 && newPos > 0) scheduleSync()
    return
  }

  // 位置没变（刷新、同位置事件等）：检查有没有多余的记录要退。
  scheduleSync()
}

function handleUserGesture(): void {
  if (layers.length === 0) return
  if (pendingGoTarget !== null) return
  refillGuards()
}

function installListeners(): void {
  if (listening || typeof window === 'undefined') return
  listening = true
  window.addEventListener('popstate', handlePopState)
  // 用户真的碰了屏幕或键盘，才把用完的记录补满。
  window.addEventListener('click', handleUserGesture, true)
  window.addEventListener('keydown', handleUserGesture, true)
}

export function registerBackLayer(onBack: () => void): BackLayerHandle {
  installListeners()
  const wasEmpty = layers.length === 0
  const layer: BackLayerRecord = {
    id: nextLayerId,
    active: true,
    onBack,
  }
  nextLayerId += 1
  layers.push(layer)
  if (typeof window !== 'undefined') {
    if (pendingGoTarget !== null) {
      // 正在退旧记录，等退完（见 handlePopState）再补。
    } else if (wasEmpty) {
      // 第一层打开：用户刚点过屏幕，一次备好 6 条。
      refillGuards()
    } else if (currentPos === 0) {
      // 上面再叠一层：还有记录就不补，只有一条都不剩才补。
      refillGuards()
    }
  }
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
  installListeners()
  const initialPos = readPos()
  currentPos = initialPos
  // 刷新页面时弹窗已经没了，把上次留下的备用记录一次退干净，
  // 刷新后按一次返回就能正常离开。
  if (initialPos > 0) scheduleSync()
}
