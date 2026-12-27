// 微信推送的六个页面（扫码和差一句话共用 /clawbot/bind 一个地址）。
import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { Navigate, useLocation, useNavigate } from 'react-router'
import type { PushStatus } from '../../../shared/schemas/index.ts'
import { BackButton } from '../../app/BackButton'
import { normalizePath } from '../../app/nav'
import { AlertBar } from '../../components/ui/AlertBar'
import { ErrorState } from '../../components/ui/ErrorState'
import { IconButton } from '../../components/ui/IconButton'
import { PageHeader } from '../../components/ui/PageHeader'
import { Skeleton } from '../../components/ui/Skeleton'
import { api } from '../../lib/api'
import { ClawbotBindPage } from './ClawbotBindPage'
import { ClawbotDetailPage } from './ClawbotDetailPage'
import { PushHomePage } from './PushHomePage'
import { ServerchanBindPage } from './ServerchanBindPage'
import { ServerchanDetailPage } from './ServerchanDetailPage'
import type { PushRowTarget } from './pushLogic'
import { waitForSheetClosedThen } from './waitSheetClosed'

const CLAWBOT_PATH = '/settings/push/clawbot'
const SERVERCHAN_PATH = '/settings/push/serverchan'
const CLAWBOT_BIND_PATH = '/settings/push/clawbot/bind'
const SERVERCHAN_BIND_PATH = '/settings/push/serverchan/bind'

type PageKind =
  | 'home'
  | 'clawbot'
  | 'serverchan'
  | 'clawbotBind'
  | 'serverchanBind'

function pageKind(pathname: string): PageKind | null {
  const path = normalizePath(pathname)
  if (path === '/settings/push') return 'home'
  if (path === CLAWBOT_PATH) return 'clawbot'
  if (path === SERVERCHAN_PATH) return 'serverchan'
  if (path === CLAWBOT_BIND_PATH) return 'clawbotBind'
  if (path === SERVERCHAN_BIND_PATH) return 'serverchanBind'
  return null
}

function locationState(raw: unknown): {
  from?: string
  bindResult?: 'sent' | 'failed' | 'quota'
} {
  if (typeof raw !== 'object' || raw === null) return {}
  const record = raw as { from?: unknown; bindResult?: unknown }
  const result: { from?: string; bindResult?: 'sent' | 'failed' | 'quota' } =
    {}
  if (typeof record.from === 'string') result.from = record.from
  if (
    record.bindResult === 'sent' ||
    record.bindResult === 'failed' ||
    record.bindResult === 'quota'
  ) {
    result.bindResult = record.bindResult
  }
  return result
}

function PushBackButton({
  targetPath,
  targetTitle,
}: {
  targetPath: string
  targetTitle: string
}) {
  const location = useLocation()
  const navigate = useNavigate()
  const from = locationState(location.state).from
  const cameFromTarget =
    typeof from === 'string' &&
    normalizePath(from) === normalizePath(targetPath)

  return (
    <IconButton
      icon="back"
      variant="sketch"
      aria-label={`返回${targetTitle}`}
      onClick={() => {
        if (cameFromTarget) navigate(-1)
        else navigate(targetPath, { replace: true })
      }}
    />
  )
}

export function PushPage() {
  const location = useLocation()
  const navigate = useNavigate()
  const kind = pageKind(location.pathname)
  const state = locationState(location.state)
  const fromPath =
    typeof state.from === 'string' ? normalizePath(state.from) : ''
  const [load, setLoad] = useState<'loading' | 'ready' | 'error'>('loading')
  const [status, setStatus] = useState<PushStatus | null>(null)
  const [reload, setReload] = useState(0)
  const [bindHello, setBindHello] = useState(false)
  const [unbindLeave, setUnbindLeave] = useState<{
    fromPath: string
    kind: PageKind
  } | null>(null)
  const seqRef = useRef(0)
  const leavingDetailRef = useRef(false)

  useEffect(() => {
    let cancelled = false
    const seq = ++seqRef.current
    setLoad('loading')
    api
      .getPush({ handleUnauthorized: false })
      .then((result) => {
        if (cancelled || seq !== seqRef.current) return
        setStatus(result)
        setLoad('ready')
      })
      .catch(() => {
        if (cancelled || seq !== seqRef.current) return
        setLoad('error')
      })
    return () => {
      cancelled = true
    }
  }, [reload])

  useEffect(() => {
    if (kind !== 'clawbotBind') setBindHello(false)
  }, [kind])

  useEffect(() => {
    if (kind === 'home') leavingDetailRef.current = false
  }, [kind])

  useEffect(() => {
    if (unbindLeave === null) return
    if (kind !== unbindLeave.kind) {
      setUnbindLeave(null)
      return
    }
    let cancelled = false
    const cancel = waitForSheetClosedThen(() => {
      if (cancelled) return
      setUnbindLeave(null)
      if (unbindLeave.fromPath === '/settings/push') navigate(-1)
      else navigate('/settings/push', { replace: true })
    })
    return () => {
      cancelled = true
      cancel()
    }
  }, [unbindLeave, kind, navigate])

  if (kind === null) {
    return <Navigate to="/settings/push" replace />
  }

  const assistantAccount = status?.assistant !== undefined
  const title =
    kind === 'clawbot'
      ? assistantAccount
        ? '微信助理'
        : '微信ClawBot'
      : kind === 'serverchan' || kind === 'serverchanBind'
        ? 'Server酱'
        : kind === 'clawbotBind'
          ? bindHello
            ? '微信推送'
            : '绑定微信'
          : '微信推送'

  let backAction = <BackButton key="back" parent="reminders" />
  if (kind !== 'home') {
    if (fromPath === CLAWBOT_PATH) {
      backAction = (
        <PushBackButton
          key="back"
          targetPath={CLAWBOT_PATH}
          targetTitle={assistantAccount ? '微信助理' : '微信ClawBot'}
        />
      )
    } else if (fromPath === SERVERCHAN_PATH) {
      backAction = (
        <PushBackButton
          key="back"
          targetPath={SERVERCHAN_PATH}
          targetTitle="Server酱"
        />
      )
    } else {
      backAction = (
        <PushBackButton
          key="back"
          targetPath="/settings/push"
          targetTitle="微信推送"
        />
      )
    }
  }

  const header = (
    <PageHeader
      title={title}
      titleTabIndex={-1}
      actions={[backAction]}
    />
  )

  if (load === 'loading') {
    return (
      <>
        {header}
        <Skeleton rows={3} label="正在加载" />
      </>
    )
  }
  if (load === 'error' || status === null) {
    return (
      <>
        {header}
        <ErrorState
          message="加载失败，请稍后重试"
          onRetry={() => setReload((value) => value + 1)}
        />
      </>
    )
  }
  if (!status.ready) {
    return (
      <>
        {header}
        <AlertBar>服务器还没配好微信推送</AlertBar>
      </>
    )
  }

  if (kind === 'clawbotBind' && assistantAccount) {
    // 微信助理不用扫码，直接去「点进去」那一页，不去要二维码。
    return <Navigate to={CLAWBOT_PATH} replace />
  }
  if (
    kind === 'clawbot' &&
    !assistantAccount &&
    status.clawbot.state === 'none' &&
    !leavingDetailRef.current
  ) {
    return (
      <Navigate
        to={CLAWBOT_BIND_PATH}
        replace
      />
    )
  }
  if (
    kind === 'serverchan' &&
    status.serverchan.state === 'none' &&
    !leavingDetailRef.current
  ) {
    return (
      <Navigate
        to={SERVERCHAN_BIND_PATH}
        replace
      />
    )
  }

  const openHomeRow = (target: PushRowTarget): void => {
    if (target === 'bind') {
      navigate(CLAWBOT_BIND_PATH, { state: { from: '/settings/push' } })
    } else if (target === 'key') {
      navigate(SERVERCHAN_BIND_PATH, { state: { from: '/settings/push' } })
    } else if (target === 'claw') {
      navigate(CLAWBOT_PATH, { state: { from: '/settings/push' } })
    } else {
      navigate(SERVERCHAN_PATH, { state: { from: '/settings/push' } })
    }
  }

  const goBind = (from: string): void => {
    navigate(CLAWBOT_BIND_PATH, { state: { from } })
  }
  const goKey = (from: string): void => {
    navigate(SERVERCHAN_BIND_PATH, { state: { from } })
  }

  const onClawbotBound = (push: PushStatus): void => {
    setStatus(push)
    if (fromPath === '/settings/push') navigate(-1)
    else navigate('/settings/push', { replace: true })
  }
  const onServerchanBound = (
    push: PushStatus,
    result: 'sent' | 'failed' | 'quota',
  ): void => {
    setStatus(push)
    navigate(SERVERCHAN_PATH, {
      replace: true,
      state: { bindResult: result },
    })
  }
  const onUnbound = (push: PushStatus): void => {
    leavingDetailRef.current = true
    setStatus(push)
    setUnbindLeave({ fromPath, kind })
  }

  let content: ReactNode
  if (kind === 'home') {
    content = (
      <PushHomePage
        status={status}
        onStatus={setStatus}
        openRow={openHomeRow}
      />
    )
  } else if (kind === 'clawbot') {
    content = (
      <ClawbotDetailPage
        status={status}
        onStatus={setStatus}
        onRebind={() => goBind(CLAWBOT_PATH)}
        onUnbound={onUnbound}
      />
    )
  } else if (kind === 'serverchan') {
    content = (
      <ServerchanDetailPage
        status={status}
        onStatus={setStatus}
        onRefill={() => goKey(SERVERCHAN_PATH)}
        onUnbound={onUnbound}
        initialBindResult={state.bindResult}
      />
    )
  } else if (kind === 'clawbotBind') {
    content = (
      <ClawbotBindPage
        status={status}
        onHelloChange={setBindHello}
        onBound={onClawbotBound}
      />
    )
  } else {
    content = (
      <ServerchanBindPage
        status={status}
        onBound={onServerchanBound}
      />
    )
  }

  return (
    <>
      {header}
      {content}
    </>
  )
}
