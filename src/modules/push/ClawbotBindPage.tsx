// 扫码绑定微信ClawBot，以及连上以后「差一句话」那一步。
// 地址固定是 /settings/push/clawbot/bind，两步共用同一个地址。
import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import type { PushStatus } from '../../../shared/schemas/index.ts'
import { AlertBar } from '../../components/ui/AlertBar'
import { Button } from '../../components/ui/Button'
import { ErrorState } from '../../components/ui/ErrorState'
import { Input } from '../../components/ui/Input'
import { List, ListRow } from '../../components/ui/List'
import { RadioOptions } from '../../components/ui/RadioOptions'
import { Skeleton } from '../../components/ui/Skeleton'
import { api, RequestAbortedError } from '../../lib/api'
import { useBrowserOnline } from '../../lib/useBrowserOnline'
import {
  clearClawbotPending,
  readClawbotPending,
  writeClawbotPending,
} from './pending'
import { CopyLink, NumberBadge, SpeakSteps, TenAlert, Waiting } from './PushShared'
import { useDocumentVisible } from './usePushRuntime'

const LazyQrCode = lazy(() =>
  import('./QrCode').then((module) => ({ default: module.QrCode })),
)

const MAX_AUTO_RENEW = 3

type Phase =
  | 'starting'
  | 'scan'
  | 'code'
  | 'hello'
  | 'failed'
  | 'expired'
  | 'qrError'
type ScanStatus = 'waiting' | 'scanned'
type FailContext = 'scan' | 'hello' | 'code'
type QrMode = 'this' | 'other'

interface ClawbotBindPageProps {
  status: PushStatus
  onHelloChange: (hello: boolean) => void
  onBound: (push: PushStatus) => void
}

export function ClawbotBindPage({
  status,
  onHelloChange,
  onBound,
}: ClawbotBindPageProps) {
  const online = useBrowserOnline()
  const visible = useDocumentVisible()
  const [initialPending] = useState<string | null>(() =>
    readClawbotPending(),
  )
  const pendingRef = useRef<string | null>(initialPending)
  const [phase, setPhase] = useState<Phase>(
    initialPending === null ? 'starting' : 'scan',
  )
  const phaseRef = useRef(phase)
  phaseRef.current = phase
  const [scanStatus, setScanStatus] = useState<ScanStatus>('waiting')
  const [failedFrom, setFailedFrom] = useState<FailContext>('scan')
  const [qrInfo, setQrInfo] = useState<{
    url: string
    expiresAt: string
  } | null>(null)
  const [mode, setMode] = useState<QrMode>('this')
  const [code, setCode] = useState('')
  const [codeError, setCodeError] = useState<string | null>(null)
  const [submittingCode, setSubmittingCode] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)

  const mountedRef = useRef(true)
  const failRef = useRef(0)
  const renewsRef = useRef(0)
  const renewingRef = useRef(false)
  const qrAbortRef = useRef<AbortController | null>(null)
  const pollAbortRef = useRef<AbortController | null>(null)
  const codeAbortRef = useRef<AbortController | null>(null)
  const submittingRef = useRef(false)
  const onBoundRef = useRef(onBound)
  onBoundRef.current = onBound

  const applyPending = (next: string): void => {
    pendingRef.current = next
    writeClawbotPending(next)
  }

  const dropPending = (): void => {
    pendingRef.current = null
    clearClawbotPending()
  }

  async function requestNewQr(): Promise<void> {
    pollAbortRef.current?.abort()
    qrAbortRef.current?.abort()
    const controller = new AbortController()
    qrAbortRef.current = controller
    setQrInfo(null)
    dropPending()
    setCode('')
    setCodeError(null)
    setSubmittingCode(false)
    submittingRef.current = false
    setScanStatus('waiting')
    setPhase('starting')
    try {
      const result = await api.startClawbotQr({ signal: controller.signal })
      if (!mountedRef.current || controller.signal.aborted) return
      setQrInfo({ url: result.url, expiresAt: result.expiresAt })
      applyPending(result.pending)
      failRef.current = 0
      setPhase('scan')
    } catch (error) {
      if (
        !mountedRef.current ||
        controller.signal.aborted ||
        error instanceof RequestAbortedError
      ) {
        return
      }
      setPhase('qrError')
    } finally {
      if (qrAbortRef.current === controller) qrAbortRef.current = null
    }
  }

  function handleExpired(): void {
    if (!mountedRef.current || renewingRef.current) return
    if (renewsRef.current >= MAX_AUTO_RENEW) {
      dropPending()
      setPhase('expired')
      return
    }
    renewsRef.current += 1
    renewingRef.current = true
    void requestNewQr().finally(() => {
      renewingRef.current = false
    })
  }

  function freshQr(): void {
    renewsRef.current = 0
    renewingRef.current = false
    failRef.current = 0
    void requestNewQr()
  }

  function registerFailure(context: FailContext): boolean {
    failRef.current += 1
    if (failRef.current >= 3) {
      setFailedFrom(context)
      setPhase('failed')
      return false
    }
    return true
  }

  function retryFailed(): void {
    failRef.current = 0
    setCodeError(null)
    setPhase(failedFrom)
  }

  function handleCheckResult(
    result: Awaited<ReturnType<typeof api.checkClawbot>>,
  ): boolean {
    switch (result.status) {
      case 'waiting':
        failRef.current = 0
        if (result.pending) applyPending(result.pending)
        setScanStatus('waiting')
        return true
      case 'scanned':
        failRef.current = 0
        if (result.pending) applyPending(result.pending)
        setScanStatus('scanned')
        return true
      case 'needCode':
        failRef.current = 0
        if (result.pending) applyPending(result.pending)
        setCode('')
        setCodeError(null)
        setPhase('code')
        return false
      case 'wrongCode':
        failRef.current = 0
        if (result.pending) applyPending(result.pending)
        setCode('')
        setCodeError('数字不对')
        setPhase('code')
        return false
      case 'expired':
        handleExpired()
        return false
      case 'hello':
        failRef.current = 0
        if (result.pending) applyPending(result.pending)
        setPhase('hello')
        return false
      case 'failed':
        return registerFailure('scan')
    }
  }

  function handleHelloResult(
    result: Awaited<ReturnType<typeof api.helloClawbot>>,
  ): boolean {
    switch (result.status) {
      case 'waiting':
        failRef.current = 0
        if (result.pending) applyPending(result.pending)
        return true
      case 'bound':
        failRef.current = 0
        dropPending()
        if (result.push) onBoundRef.current(result.push)
        return false
      case 'expired':
        handleExpired()
        return false
      case 'failed':
        return registerFailure('hello')
    }
  }

  async function submitCode(): Promise<void> {
    if (submittingRef.current) return
    const value = code.trim()
    if (!value) {
      setCodeError('还没填数字')
      inputRef.current?.focus()
      return
    }
    const pendingNow = pendingRef.current
    if (!pendingNow) return
    submittingRef.current = true
    setSubmittingCode(true)
    setCodeError(null)
    codeAbortRef.current?.abort()
    const controller = new AbortController()
    codeAbortRef.current = controller
    try {
      const result = await api.checkClawbot(
        { pending: pendingNow, code: value },
        { signal: controller.signal },
      )
      if (!mountedRef.current || controller.signal.aborted) return
      if (result.status !== 'failed') failRef.current = 0
      if (result.pending) applyPending(result.pending)
      switch (result.status) {
        case 'hello':
          setCode('')
          setPhase('hello')
          break
        case 'wrongCode':
          setCodeError('数字不对')
          inputRef.current?.focus()
          break
        case 'needCode':
          break
        case 'waiting':
        case 'scanned':
          setCode('')
          setScanStatus(result.status)
          setPhase('scan')
          break
        case 'expired':
          handleExpired()
          break
        case 'failed':
          if (registerFailure('code')) {
            setCodeError('没连上，点重试接着来')
          }
          break
      }
    } catch (error) {
      if (
        !mountedRef.current ||
        controller.signal.aborted ||
        error instanceof RequestAbortedError
      ) {
        return
      }
      if (registerFailure('code')) {
        setCodeError('没连上，点重试接着来')
      }
    } finally {
      submittingRef.current = false
      if (mountedRef.current) setSubmittingCode(false)
      if (codeAbortRef.current === controller) codeAbortRef.current = null
    }
  }

  // 挂载时只跑一次：没有存着的 pending 就去要二维码；有的话直接接着查。
  useEffect(() => {
    mountedRef.current = true
    let cancelled = false
    const timer = window.setTimeout(() => {
      if (cancelled) return
      if (pendingRef.current === null && phaseRef.current === 'starting') {
        void requestNewQr()
      }
    }, 0)
    return () => {
      cancelled = true
      mountedRef.current = false
      window.clearTimeout(timer)
      qrAbortRef.current?.abort()
      pollAbortRef.current?.abort()
      codeAbortRef.current?.abort()
    }
    // 只在挂载和卸载时跑；要二维码的函数读 ref。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const helloTitle =
    phase === 'hello' || (phase === 'failed' && failedFrom === 'hello')
  useEffect(() => {
    onHelloChange(helloTitle)
  }, [helloTitle, onHelloChange])

  useEffect(() => {
    if (phase === 'hello' || phase === 'code') {
      window.scrollTo({ top: 0, left: 0, behavior: 'auto' })
    }
  }, [phase])

  // 二维码到期自动换新；填数字时不换。
  useEffect(() => {
    if (!qrInfo || !online || !visible) return
    if (phase !== 'scan') return
    const expiresAtMs = Date.parse(qrInfo.expiresAt)
    if (Number.isNaN(expiresAtMs)) return
    const delay = Math.max(0, expiresAtMs - Date.now())
    const timer = window.setTimeout(() => {
      if (!mountedRef.current || renewingRef.current) return
      if (phaseRef.current !== 'scan') return
      handleExpired()
    }, delay)
    return () => window.clearTimeout(timer)
    // 换新函数读当前的阶段和计数 ref。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [qrInfo, phase, online, visible])

  // 扫码状态和「差一句话」共用一套循环：一次只有一个请求，回来至少隔 1 秒。
  useEffect(() => {
    if (!online || !visible) return
    if (phase !== 'scan' && phase !== 'hello') return
    if (pendingRef.current === null) return
    let cancelled = false
    let timer: number | null = null
    let controller: AbortController | null = null

    const schedule = (delay: number): void => {
      timer = window.setTimeout(() => {
        void tick()
      }, delay)
    }

    const tick = async (): Promise<void> => {
      if (cancelled) return
      const currentPhase = phaseRef.current
      if (currentPhase !== 'scan' && currentPhase !== 'hello') return
      const pendingNow = pendingRef.current
      if (!pendingNow) return
      controller = new AbortController()
      pollAbortRef.current = controller
      const current = controller
      try {
        if (currentPhase === 'hello') {
          const result = await api.helloClawbot(
            { pending: pendingNow },
            { signal: current.signal },
          )
          if (cancelled || current.signal.aborted) return
          const keepGoing = handleHelloResult(result)
          if (keepGoing && !cancelled) schedule(1000)
        } else {
          const result = await api.checkClawbot(
            { pending: pendingNow },
            { signal: current.signal },
          )
          if (cancelled || current.signal.aborted) return
          const keepGoing = handleCheckResult(result)
          if (keepGoing && !cancelled) schedule(1000)
        }
      } catch (error) {
        if (
          cancelled ||
          current.signal.aborted ||
          error instanceof RequestAbortedError
        ) {
          return
        }
        const context: FailContext =
          phaseRef.current === 'hello'
            ? 'hello'
            : phaseRef.current === 'code'
              ? 'code'
              : 'scan'
        if (registerFailure(context) && !cancelled) schedule(1000)
      } finally {
        if (pollAbortRef.current === current) pollAbortRef.current = null
      }
    }

    schedule(0)
    return () => {
      cancelled = true
      if (timer !== null) window.clearTimeout(timer)
      controller?.abort()
    }
    // 结果处理函数读当前的 pending 和阶段 ref。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, online, visible])

  function renderScanContent(): ReactNode {
    const expired = phase === 'expired'
    const scanFailed = phase === 'failed' && failedFrom === 'scan'
    const failureBar = (
      <AlertBar tone="error" dismissLabel="重试" onDismiss={retryFailed}>
        没连上，点重试接着来
      </AlertBar>
    )
    if (scanStatus === 'scanned' && !expired) {
      return (
        <>
          <AlertBar tone="success">扫到了，在微信里点确认</AlertBar>
          {scanFailed ? (
            failureBar
          ) : online ? (
            <Waiting>连好以后，这里会自己变</Waiting>
          ) : null}
        </>
      )
    }
    if (!qrInfo) {
      return (
        <>
          <AlertBar tone="info">
            这个微信要是连着别的 AI 程序，绑了以后那边可能会断开
          </AlertBar>
          {scanFailed ? (
            failureBar
          ) : online ? (
            <Waiting>连好以后，这里会自己变</Waiting>
          ) : null}
          {!expired && !scanFailed ? (
            <Button
              variant="secondary"
              block
              disabled={!online}
              onClick={freshQr}
            >
              换一张
            </Button>
          ) : null}
        </>
      )
    }
    return (
      <>
        {expired ? null : (
          <AlertBar tone="info">
            这个微信要是连着别的 AI 程序，绑了以后那边可能会断开
          </AlertBar>
        )}
        <RadioOptions
          label="微信在哪"
          value={mode}
          disabled={!online}
          options={[
            { value: 'this', label: '微信在这台手机' },
            { value: 'other', label: '在另一台' },
          ]}
          onValueChange={(value) => {
            if (value === 'this' || value === 'other') setMode(value)
          }}
        />
        {mode === 'this' ? (
          expired ? (
            <div className="hd-card flex flex-col items-center gap-3">
              <p className="hd-text-strong">链接过期了</p>
              <Button
                variant="secondary"
                disabled={!online}
                onClick={freshQr}
              >
                换一个
              </Button>
            </div>
          ) : (
            <>
              <List>
                <ListRow
                  setting
                  icon={<NumberBadge n={1} />}
                  title="复制下面的链接"
                />
                <ListRow
                  setting
                  icon={<NumberBadge n={2} />}
                  title="发到微信「文件传输助手」"
                />
                <ListRow
                  setting
                  icon={<NumberBadge n={3} />}
                  title="点开它，再点确认"
                />
              </List>
              <CopyLink url={qrInfo.url} online={online} />
            </>
          )
        ) : (
          <>
            <div
              className="hd-card hd-qr"
              data-paper="light"
              data-old={expired ? '' : undefined}
            >
              <Suspense fallback={null}>
                <LazyQrCode url={qrInfo.url} />
              </Suspense>
              {expired ? (
                <div className="hd-qr__over">
                  <p className="hd-text-strong">这张过期了</p>
                  <Button
                    variant="secondary"
                    disabled={!online}
                    onClick={freshQr}
                  >
                    换一张
                  </Button>
                </div>
              ) : null}
            </div>
            <p className="hd-text-body text-center">
              用微信扫一扫，再点确认
            </p>
          </>
        )}
        {expired
          ? null
          : scanFailed
            ? failureBar
            : online
              ? <Waiting>连好以后，这里会自己变</Waiting>
              : null}
      </>
    )
  }

  if (phase === 'starting') {
    return <Skeleton rows={2} label="正在加载" />
  }
  if (phase === 'qrError') {
    return (
      <ErrorState
        message="微信没有给二维码，过一会儿再试"
        onRetry={freshQr}
      />
    )
  }
  if (
    phase === 'code' ||
    (phase === 'failed' && failedFrom === 'code')
  ) {
    return (
      <>
        <Input
          ref={inputRef}
          label="微信上显示的数字"
          inputMode="numeric"
          autoComplete="off"
          value={code}
          error={codeError ?? undefined}
          note="看一眼微信，把数字填到这里"
          disabled={!online}
          onChange={(event) => {
            setCode(event.target.value.replace(/\D/g, ''))
            setCodeError(null)
          }}
        />
        {phase === 'failed' ? (
          <AlertBar tone="error" dismissLabel="重试" onDismiss={retryFailed}>
            没连上，点重试接着来
          </AlertBar>
        ) : null}
        <Button
          variant="primary"
          block
          disabled={!online}
          loading={submittingCode}
          loadingLabel="正在核对"
          onClick={submitCode}
        >
          填好了
        </Button>
      </>
    )
  }
  if (
    phase === 'hello' ||
    (phase === 'failed' && failedFrom === 'hello')
  ) {
    const spare = status.serverchan.state === 'ok'
    return (
      <>
        <AlertBar tone="success">连上了，还差一句话</AlertBar>
        <SpeakSteps hello />
        <TenAlert spare={spare} />
        {phase === 'failed' ? (
          <AlertBar tone="error" dismissLabel="重试" onDismiss={retryFailed}>
            没连上，点重试接着来
          </AlertBar>
        ) : online ? (
          <Waiting>说完以后，这里会自己变</Waiting>
        ) : null}
      </>
    )
  }
  return <>{renderScanContent()}</>
}
