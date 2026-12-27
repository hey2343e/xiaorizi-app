// 微信推送页面用到的浏览器状态和「停了」时的每 5 秒收消息循环。
import { useEffect, useRef, useState } from 'react'
import type { PushStatus } from '../../../shared/schemas/index.ts'
import { api, RequestAbortedError } from '../../lib/api'
import { useBrowserOnline } from '../../lib/useBrowserOnline'

export function useDocumentVisible(): boolean {
  const [visible, setVisible] = useState(() => {
    if (typeof document === 'undefined') return true
    return document.visibilityState !== 'hidden'
  })
  useEffect(() => {
    const sync = (): void => {
      setVisible(document.visibilityState !== 'hidden')
    }
    sync()
    document.addEventListener('visibilitychange', sync)
    return () => document.removeEventListener('visibilitychange', sync)
  }, [])
  return visible
}

export interface ClawbotStoppedPolling {
  failed: boolean
  retry: () => void
}

/**
 * 「停了」时每 5 秒收一次消息。一次只有一个请求，断网和切到后台就停，
 * 回来马上接着问；连着 3 次失败才出错，重试继续。
 */
export function useClawbotStoppedPolling({
  enabled,
  onStatus,
}: {
  enabled: boolean
  onStatus: (push: PushStatus) => void
}): ClawbotStoppedPolling {
  const online = useBrowserOnline()
  const visible = useDocumentVisible()
  const [failed, setFailed] = useState(false)
  const [retryNonce, setRetryNonce] = useState(0)
  const failRef = useRef(0)
  const onStatusRef = useRef(onStatus)
  onStatusRef.current = onStatus

  useEffect(() => {
    if (!enabled || !online || !visible || failed) return
    let cancelled = false
    let timer: number | null = null
    let controller: AbortController | null = null

    const schedule = (delay: number): void => {
      timer = window.setTimeout(() => {
        void run()
      }, delay)
    }

    const run = async (): Promise<void> => {
      if (cancelled) return
      controller = new AbortController()
      const current = controller
      try {
        const push = await api.pollClawbot({ signal: current.signal })
        if (cancelled || current.signal.aborted) return
        failRef.current = 0
        onStatusRef.current(push)
        if (push.clawbot.state === 'paused') schedule(5000)
      } catch (error) {
        if (
          cancelled ||
          current.signal.aborted ||
          error instanceof RequestAbortedError
        ) {
          return
        }
        failRef.current += 1
        if (failRef.current >= 3) {
          setFailed(true)
          return
        }
        schedule(5000)
      }
    }

    // 用 0 毫秒定时器：开发模式 StrictMode 的第一次挂载会立刻清理，
    // 这样不会白白多发一次请求。
    schedule(0)
    return () => {
      cancelled = true
      if (timer !== null) window.clearTimeout(timer)
      controller?.abort()
    }
  }, [enabled, online, visible, failed, retryNonce])

  const retry = (): void => {
    failRef.current = 0
    setFailed(false)
    setRetryNonce((value) => value + 1)
  }

  return { failed, retry }
}
