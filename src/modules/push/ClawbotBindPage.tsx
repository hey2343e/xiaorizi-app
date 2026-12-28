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
import { usePrefs } from '../prefs/prefs-context'
import {
  clearClawbotPending,
  readClawbotPending,
  writeClawbotPending,
} from './pending'
import type {
  ClawbotPendingState,
  ClawbotPendingStep,
} from './pending'
import { CopyLink, NumberBadge, SpeakSteps, TenAlert, Waiting } from './PushShared'

const LazyQrCode = lazy(() =>
  import('./QrCode').then((module) => ({ default: module.QrCode })),
)

const MAX_AUTO_RENEW = 3
// 回到前台先让旧请求跑满这么久，有结果就用；还没动静才掐掉换新的。
const FOREGROUND_GRACE_MS = 3000
// 后台连着失败时的等待：越等越久，最长 30 秒。
const BACKGROUND_RETRY_MS = [1000, 2000, 5000, 10000, 30000] as const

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

function phaseFromStep(step: ClawbotPendingStep | undefined): Phase {
  if (step === undefined) return 'starting'
  if (step === 'code' || step === 'failed-code') return step === 'code' ? 'code' : 'failed'
  if (step === 'hello' || step === 'failed-hello') {
    return step === 'hello' ? 'hello' : 'failed'
  }
  if (step === 'failed-scan') return 'failed'
  return 'scan'
}

function failedFromStep(step: ClawbotPendingStep | undefined): FailContext {
  if (step === 'failed-code') return 'code'
  if (step === 'failed-hello') return 'hello'
  return 'scan'
}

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
  const { notify } = usePrefs()
  const [initialPending] = useState<ClawbotPendingState | null>(() =>
    readClawbotPending(),
  )
  const pendingRef = useRef<string | null>(
    initialPending?.pending ?? null,
  )
  const stepRef = useRef<ClawbotPendingStep | null>(
    initialPending?.step ?? null,
  )
  const resumedRef = useRef(initialPending !== null)
  const [phase, setPhase] = useState<Phase>(() =>
    phaseFromStep(initialPending?.step),
  )
  const phaseRef = useRef(phase)
  phaseRef.current = phase
  const [scanStatus, setScanStatus] = useState<ScanStatus>(() =>
    initialPending?.step === 'scanned' ? 'scanned' : 'waiting',
  )
  // 每拿到一张新码就加一，轮询的 effect 跟着编号重跑；就算 phase 从
  // scan 经 starting 又回到 scan 被 React 合成一次更新，也不会停住。
  const [pollRound, setPollRound] = useState(0)
  const [failedFrom, setFailedFrom] = useState<FailContext>(() =>
    failedFromStep(initialPending?.step),
  )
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
  // 同一次绑定只处理一次绑好结果，避免两个回应同时回来时又写 pending 又返回两遍。
  const boundRef = useRef(false)
  onBoundRef.current = onBound

  const updateStep = (step: ClawbotPendingStep): void => {
    const pending = pendingRef.current
    if (pending === null) {
      stepRef.current = null
      return
    }
    if (stepRef.current === step) return
    stepRef.current = step
    writeClawbotPending({ pending, step })
  }

  const applyPending = (
    next: string | undefined,
    step: ClawbotPendingStep,
  ): void => {
    if (next) {
      pendingRef.current = next
      stepRef.current = step
      writeClawbotPending({ pending: next, step })
      return
    }
    updateStep(step)
  }

  const dropPending = (): void => {
    pendingRef.current = null
    stepRef.current = null
    clearClawbotPending()
  }

  async function requestNewQr(): Promise<void> {
    pollAbortRef.current?.abort()
    qrAbortRef.current?.abort()
    boundRef.current = false
    const controller = new AbortController()
    qrAbortRef.current = controller
    setQrInfo(null)
    dropPending()
    resumedRef.current = false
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
      applyPending(result.pending, 'waiting')
      failRef.current = 0
      setPhase('scan')
      setPollRound((value) => value + 1)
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
    if (resumedRef.current) {
      // 回来时存的 pending 已经过期：当成没有，正常从头要新码。
      resumedRef.current = false
      renewsRef.current = 0
      failRef.current = 0
      renewingRef.current = true
      void requestNewQr().finally(() => {
        renewingRef.current = false
      })
      return
    }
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

  function registerFailure(context: FailContext, background = false): boolean {
    if (background) return true
    failRef.current += 1
    if (failRef.current >= 3) {
      setFailedFrom(context)
      setPhase('failed')
      updateStep(
        context === 'scan'
          ? 'failed-scan'
          : context === 'code'
            ? 'failed-code'
            : 'failed-hello',
      )
      return false
    }
    return true
  }

  function retryFailed(): void {
    failRef.current = 0
    setCodeError(null)
    setPhase(failedFrom)
    updateStep(
      failedFrom === 'hello'
        ? 'hello'
        : failedFrom === 'code'
          ? 'code'
          : scanStatus === 'scanned'
            ? 'scanned'
            : 'waiting',
    )
  }

  function handleCheckResult(
    result: Awaited<ReturnType<typeof api.checkClawbot>>,
    background = false,
  ): boolean {
    switch (result.status) {
      case 'waiting':
        resumedRef.current = false
        failRef.current = 0
        applyPending(result.pending, 'waiting')
        updateStep('waiting')
        setScanStatus('waiting')
        return true
      case 'scanned':
        resumedRef.current = false
        failRef.current = 0
        applyPending(result.pending, 'scanned')
        updateStep('scanned')
        setScanStatus('scanned')
        return true
      case 'needCode':
        resumedRef.current = false
        failRef.current = 0
        applyPending(result.pending, 'code')
        updateStep('code')
        setCode('')
        setCodeError(null)
        setPhase('code')
        return false
      case 'wrongCode':
        resumedRef.current = false
        failRef.current = 0
        applyPending(result.pending, 'code')
        updateStep('code')
        setCode('')
        setCodeError('数字不对')
        setPhase('code')
        return false
      case 'expired':
        handleExpired()
        return false
      case 'hello':
        resumedRef.current = false
        failRef.current = 0
        applyPending(result.pending, 'hello')
        updateStep('hello')
        setPhase('hello')
        return false
      case 'failed':
        return registerFailure('scan', background)
    }
  }

  function handleHelloResult(
    result: Awaited<ReturnType<typeof api.helloClawbot>>,
    background = false,
  ): boolean {
    switch (result.status) {
      case 'waiting':
        resumedRef.current = false
        failRef.current = 0
        applyPending(result.pending, 'hello')
        updateStep('hello')
        return true
      case 'bound':
        if (boundRef.current) return false
        boundRef.current = true
        resumedRef.current = false
        failRef.current = 0
        dropPending()
        if (result.push) onBoundRef.current(result.push)
        return false
      case 'expired':
        handleExpired()
        return false
      case 'failed':
        return registerFailure('hello', background)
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
      if (result.status !== 'failed') {
        resumedRef.current = false
        failRef.current = 0
      }
      switch (result.status) {
        case 'hello':
          applyPending(result.pending, 'hello')
          updateStep('hello')
          setCode('')
          setPhase('hello')
          break
        case 'wrongCode':
          applyPending(result.pending, 'code')
          updateStep('code')
          setCodeError('数字不对')
          inputRef.current?.focus()
          break
        case 'needCode':
          applyPending(result.pending, 'code')
          updateStep('code')
          break
        case 'waiting':
        case 'scanned':
          applyPending(result.pending, result.status)
          updateStep(result.status)
          setCode('')
          setScanStatus(result.status)
          setPhase('scan')
          break
        case 'expired':
          handleExpired()
          break
        case 'failed':
          applyPending(result.pending, stepRef.current ?? 'code')
          registerFailure('code')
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
      registerFailure('code')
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
    if (!qrInfo || !online) return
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
  }, [qrInfo, phase, online])

  // 扫码状态和「差一句话」共用一套循环：一次只有一个请求，回来至少隔 1 秒。
  // 切到后台也接着查；回到前台先等旧请求 3 秒（它可能正带着「你好」的回应），
  // 3 秒还没动静才掐掉换新的。后台连着失败时越等越久，成功或回前台从头来。
  useEffect(() => {
    if (!online) return
    if (phase !== 'scan' && phase !== 'hello') return
    if (pendingRef.current === null) return
    let cancelled = false
    let timer: number | null = null
    let graceTimer: number | null = null
    let active: { controller: AbortController; requestId: number } | null = null
    let nextRequestId = 0
    let hiddenDuringRequest = document.visibilityState === 'hidden'
    let backgroundFailures = 0

    const clearTimer = (): void => {
      if (timer !== null) {
        window.clearTimeout(timer)
        timer = null
      }
    }

    const clearGrace = (): void => {
      if (graceTimer !== null) {
        window.clearTimeout(graceTimer)
        graceTimer = null
      }
    }

    const schedule = (delay: number): void => {
      clearTimer()
      timer = window.setTimeout(() => {
        timer = null
        void tick()
      }, delay)
    }

    const scheduleBackgroundFailure = (): void => {
      const index = Math.min(
        backgroundFailures,
        BACKGROUND_RETRY_MS.length - 1,
      )
      backgroundFailures += 1
      schedule(BACKGROUND_RETRY_MS[index] ?? 30000)
    }

    const armForegroundGrace = (): void => {
      clearGrace()
      if (document.visibilityState !== 'visible' || active === null) return
      const current = active
      graceTimer = window.setTimeout(() => {
        graceTimer = null
        if (cancelled || active !== current) return
        active = null
        current.controller.abort()
        schedule(0)
      }, FOREGROUND_GRACE_MS)
    }

    const tick = async (): Promise<void> => {
      if (cancelled || active !== null) return
      clearGrace()
      const currentPhase = phaseRef.current
      if (currentPhase !== 'scan' && currentPhase !== 'hello') return
      const pendingNow = pendingRef.current
      if (!pendingNow) return
      const controller = new AbortController()
      const requestId = nextRequestId + 1
      nextRequestId = requestId
      active = { controller, requestId }
      pollAbortRef.current = controller
      hiddenDuringRequest = document.visibilityState === 'hidden'
      try {
        let failed = false
        let keepGoing = false
        if (currentPhase === 'hello') {
          const result = await api.helloClawbot(
            { pending: pendingNow },
            { signal: controller.signal },
          )
          if (
            cancelled ||
            controller.signal.aborted ||
            active?.requestId !== requestId
          ) {
            return
          }
          failed = result.status === 'failed'
          // 按结果回来时在不在前台算后台失败，不看请求开始时在哪。
          keepGoing = handleHelloResult(
            result,
            document.visibilityState === 'hidden',
          )
        } else {
          const result = await api.checkClawbot(
            { pending: pendingNow },
            { signal: controller.signal },
          )
          if (
            cancelled ||
            controller.signal.aborted ||
            active?.requestId !== requestId
          ) {
            return
          }
          failed = result.status === 'failed'
          // 按结果回来时在不在前台算后台失败，不看请求开始时在哪。
          keepGoing = handleCheckResult(
            result,
            document.visibilityState === 'hidden',
          )
        }
        if (!failed) backgroundFailures = 0
        if (!keepGoing || cancelled) return
        if (failed && document.visibilityState === 'hidden') {
          scheduleBackgroundFailure()
        } else {
          schedule(1000)
        }
      } catch (error) {
        if (
          cancelled ||
          controller.signal.aborted ||
          active?.requestId !== requestId ||
          error instanceof RequestAbortedError
        ) {
          return
        }
        if (document.visibilityState === 'hidden') {
          if (!cancelled) scheduleBackgroundFailure()
          return
        }
        // 后台期间被浏览器冻死/掐掉：回到前台马上换新的，不算失败次数。
        if (hiddenDuringRequest) {
          backgroundFailures = 0
          if (!cancelled) schedule(0)
          return
        }
        backgroundFailures = 0
        const context: FailContext =
          phaseRef.current === 'hello'
            ? 'hello'
            : phaseRef.current === 'code'
              ? 'code'
              : 'scan'
        if (registerFailure(context) && !cancelled) schedule(1000)
      } finally {
        if (active?.requestId === requestId) {
          active = null
          clearGrace()
        }
        if (pollAbortRef.current === controller) pollAbortRef.current = null
      }
    }

    const onVisibilityChange = (): void => {
      if (cancelled) return
      if (document.visibilityState === 'hidden') {
        clearGrace()
        if (active !== null) hiddenDuringRequest = true
        return
      }
      clearTimer()
      clearGrace()
      backgroundFailures = 0
      // 回到前台：先让手上的旧请求接着走，3 秒内有结果就用它的；
      // 这段时间不再发新请求，保证同一时刻只有一个。
      if (active !== null) {
        armForegroundGrace()
        return
      }
      schedule(0)
    }

    document.addEventListener('visibilitychange', onVisibilityChange)
    schedule(0)
    return () => {
      cancelled = true
      clearTimer()
      clearGrace()
      document.removeEventListener('visibilitychange', onVisibilityChange)
      active?.controller.abort()
      active = null
    }
    // 结果处理函数读当前的 pending 和阶段 ref。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, online, pollRound])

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
        <TenAlert
          spare={spare}
          alone={status.serverchan.state === 'none'}
          word={notify?.clawbot.word ?? '/'}
        />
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
