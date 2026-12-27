// 「发一条测试」的结果文字和发送状态。
import { useEffect, useRef, useState } from 'react'
import type { PushStatus, PushVia } from '../../../shared/schemas/index.ts'
import type { PushTestResponse } from '../../lib/api'
import { api, ApiError, RequestAbortedError } from '../../lib/api'

export interface PushNotice {
  tone: 'success' | 'error'
  text: string
}

export function noticeForTestResult(
  response: Pick<PushTestResponse, 'result' | 'via' | 'fellBack'>,
  via: PushVia,
  bothBound: boolean,
  assistant = false,
): PushNotice {
  if (response.result === 'quota') {
    return {
      tone: 'error',
      text: '没发出去，今天的条数用完了，明天再试',
    }
  }
  if (response.result === 'paused') {
    return {
      tone: 'error',
      text: assistant
        ? '没发出去，先去跟微信助理说一句，再试一次'
        : '没发出去，过一会儿再试',
    }
  }
  if (response.result === 'failed') {
    return { tone: 'error', text: '没发出去，过一会儿再试' }
  }
  if (via === 'auto' && bothBound) {
    if (assistant) {
      if (response.via === 'assistant' && !response.fellBack) {
        return {
          tone: 'success',
          text: '用微信助理发出去了，去微信看看',
        }
      }
      if (response.via === 'serverchan' || response.fellBack) {
        return {
          tone: 'success',
          text: '微信助理没发出去，改用 Server酱 发了，去微信看看',
        }
      }
    } else {
      if (response.via === 'clawbot' && !response.fellBack) {
        return { tone: 'success', text: '用 ClawBot 发出去了，去微信看看' }
      }
      if (response.via === 'serverchan' || response.fellBack) {
        return {
          tone: 'success',
          text: 'ClawBot 没发出去，改用 Server酱 发了，去微信看看',
        }
      }
    }
  }
  return { tone: 'success', text: '发出去了，去微信看看' }
}

export function noticeForBindResult(
  result: 'sent' | 'failed' | 'quota',
): PushNotice {
  if (result === 'sent') {
    return { tone: 'success', text: '发出去了，去微信看看' }
  }
  if (result === 'quota') {
    return {
      tone: 'error',
      text: '没发出去，今天的条数用完了，明天再试',
    }
  }
  return { tone: 'error', text: '没发出去，过一会儿再试' }
}

export function usePushTest({
  onStatus,
  via,
  bothBound,
  assistant = false,
  onStart,
}: {
  onStatus: (push: PushStatus) => void
  via: PushVia
  bothBound: boolean
  assistant?: boolean
  onStart?: () => void
}) {
  const [notice, setNotice] = useState<PushNotice | null>(null)
  const [sending, setSending] = useState(false)
  const sendingRef = useRef(false)
  const mountedRef = useRef(true)
  const abortRef = useRef<AbortController | null>(null)
  const onStatusRef = useRef(onStatus)
  const onStartRef = useRef(onStart)
  onStatusRef.current = onStatus
  onStartRef.current = onStart

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      abortRef.current?.abort()
    }
  }, [])

  const send = async (): Promise<void> => {
    if (sendingRef.current) return
    sendingRef.current = true
    setSending(true)
    setNotice(null)
    onStartRef.current?.()
    abortRef.current?.abort()
    const controller = new AbortController()
    abortRef.current = controller
    try {
      const response = await api.sendTest(via, {
        signal: controller.signal,
      })
      if (!mountedRef.current || controller.signal.aborted) return
      onStatusRef.current(response.push)
      setNotice(noticeForTestResult(response, via, bothBound, assistant))
    } catch (error) {
      if (
        !mountedRef.current ||
        controller.signal.aborted ||
        error instanceof RequestAbortedError
      ) {
        return
      }
      if (error instanceof ApiError && error.status === 429) {
        setNotice({ tone: 'error', text: '点得太快了，等一会儿再试' })
      } else {
        setNotice({ tone: 'error', text: '没发出去，过一会儿再试' })
      }
    } finally {
      sendingRef.current = false
      if (mountedRef.current) setSending(false)
      if (abortRef.current === controller) abortRef.current = null
    }
  }

  return { notice, sending, send }
}
