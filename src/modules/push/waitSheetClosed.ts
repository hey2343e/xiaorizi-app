// 弹窗里做完事再换页时用：等弹窗真的关掉、返回层垫的历史记录退干净，
// 再执行后面的换页。不靠等固定的毫秒；返回层的信息在 history.state 里。
import { registerBackLayer } from '../../lib/backLayers'

const GUARD_KEY = '__hdBackGuard'

function guardPosition(): number {
  if (typeof window === 'undefined') return 0
  const state: unknown = window.history.state
  if (typeof state !== 'object' || state === null) return 0
  const value = (state as Record<string, unknown>)[GUARD_KEY]
  return typeof value === 'number' && Number.isInteger(value) && value > 0
    ? value
    : 0
}

export function waitForSheetClosedThen(run: () => void): () => void {
  let cancelled = false
  let done = false
  let observer: MutationObserver | null = null
  let detachPop: (() => void) | null = null

  const cleanup = (): void => {
    observer?.disconnect()
    observer = null
    detachPop?.()
    detachPop = null
  }

  const finish = (): void => {
    if (cancelled || done) return
    done = true
    cleanup()
    run()
  }

  const kickBackLayers = (): void => {
    // 注册又立刻关掉一个空层：如果返回层还没开始退垫的记录（或被用户返回打断），
    // 它会按当前剩余的条数再同步一次。
    const handle = registerBackLayer(() => {})
    handle.close()
  }

  const waitHistory = (): void => {
    if (cancelled || done) return
    if (guardPosition() === 0) {
      finish()
      return
    }
    kickBackLayers()
    const onPop = (): void => {
      if (cancelled || done) return
      if (guardPosition() === 0) {
        finish()
        return
      }
      // 用户按返回打断了返回层自己的 history.go，再让它同步一次。
      kickBackLayers()
    }
    window.addEventListener('popstate', onPop)
    detachPop = () => window.removeEventListener('popstate', onPop)
  }

  const start = (): void => {
    if (cancelled || done) return
    if (typeof document === 'undefined' || !document.querySelector('.hd-sheet')) {
      waitHistory()
      return
    }
    observer = new MutationObserver(() => {
      if (cancelled || done) return
      if (!document.querySelector('.hd-sheet')) {
        observer?.disconnect()
        observer = null
        waitHistory()
      }
    })
    observer.observe(document.body, { childList: true, subtree: true })
  }

  start()
  return () => {
    cancelled = true
    cleanup()
  }
}
