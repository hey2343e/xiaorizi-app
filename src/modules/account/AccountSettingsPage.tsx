import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { useNavigate } from 'react-router'
import {
  passwordCodePointLength,
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
} from '../../../shared/schemas'
import { api, ApiError, NetworkError } from '../../lib/api'
import { useBrowserOnline } from '../../lib/useBrowserOnline'
import { AlertBar } from '../../components/ui/AlertBar'
import { BottomSheet } from '../../components/ui/BottomSheet'
import { Button } from '../../components/ui/Button'
import { Card } from '../../components/ui/Card'
import { ErrorState } from '../../components/ui/ErrorState'
import { IconButton } from '../../components/ui/IconButton'
import { OfflineBar } from '../../components/ui/OfflineBar'
import { PageHeader } from '../../components/ui/PageHeader'
import { SecretInput } from '../../components/ui/SecretInput'
import { Skeleton } from '../../components/ui/Skeleton'
import { useAuth } from './auth-context'
import { LockedAlert } from './LockedAlert'
import { setPendingLoginNotice } from './login-notice'
import { useRecoveryCodes } from './recovery-codes-context'
import { useAccountLock } from './useAccountLock'

type PasswordField = 'current' | 'new' | 'new2'

interface FieldError {
  field: PasswordField
  message: string
}

export function AccountSettingsPage() {
  const navigate = useNavigate()
  const { state: authState, clear } = useAuth()
  const { showRecoveryCodes } = useRecoveryCodes()
  const online = useBrowserOnline()
  const username =
    authState.status === 'authenticated' ? authState.user.username : ''
  const { locked, lockLeft, lockRef, registerLock } =
    useAccountLock(username)

  const [pwCurrent, setPwCurrent] = useState('')
  const [pwNew, setPwNew] = useState('')
  const [pwNew2, setPwNew2] = useState('')
  const [pwTried, setPwTried] = useState(false)
  const [pwFieldError, setPwFieldError] = useState<FieldError | null>(null)
  const [pwBanner, setPwBanner] = useState<string | null>(null)
  const [pwBusy, setPwBusy] = useState(false)
  const pwCurrentRef = useRef<HTMLInputElement>(null)
  const pwNewRef = useRef<HTMLInputElement>(null)
  const pwNew2Ref = useRef<HTMLInputElement>(null)

  const [remaining, setRemaining] = useState<number | null>(null)
  const [loadingCodes, setLoadingCodes] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [reloadNonce, setReloadNonce] = useState(0)

  const [sheetOpen, setSheetOpen] = useState(false)
  const [sheetPassword, setSheetPassword] = useState('')
  const [sheetTried, setSheetTried] = useState(false)
  const [sheetError, setSheetError] = useState<string | null>(null)
  const [sheetBanner, setSheetBanner] = useState<string | null>(null)
  const [sheetBusy, setSheetBusy] = useState(false)
  const sheetPasswordRef = useRef<HTMLInputElement>(null)

  const [logoutError, setLogoutError] = useState<string | null>(null)
  const [logoutBusy, setLogoutBusy] = useState(false)

  useEffect(() => {
    if (authState.status !== 'authenticated') return
    let cancelled = false
    setLoadingCodes(true)
    setLoadError(null)
    api
      .recoveryCodes()
      .then(({ remaining: count }) => {
        if (cancelled) return
        setRemaining(count)
      })
      .catch((error: unknown) => {
        if (cancelled) return
        if (error instanceof NetworkError) {
          setLoadError(
            navigator.onLine
              ? '连不上服务器，请稍后再试'
              : '网络已断开，请检查网络后再试',
          )
        } else if (error instanceof ApiError) {
          setLoadError(error.message)
        } else {
          setLoadError('加载失败，请稍后重试')
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingCodes(false)
      })
    return () => {
      cancelled = true
    }
  }, [authState.status, reloadNonce])

  if (authState.status !== 'authenticated') return null

  const newLength = passwordCodePointLength(pwNew)
  const newLengthError =
    newLength < PASSWORD_MIN_LENGTH
      ? `密码至少 ${PASSWORD_MIN_LENGTH} 位，现在 ${newLength} 位`
      : newLength > PASSWORD_MAX_LENGTH
        ? `密码最多 ${PASSWORD_MAX_LENGTH} 个字符`
        : null
  const samePasswordError =
    pwNew.normalize('NFC') === pwCurrent.normalize('NFC')
      ? '新密码和现在的一样'
      : null
  const newClientError = newLengthError ?? samePasswordError
  const new2ClientError =
    pwNew !== pwNew2 ? '两次输入的密码不一样' : null

  const currentError =
    pwFieldError?.field === 'current'
      ? pwFieldError.message
      : pwTried && !pwCurrent
        ? '还没填当前密码'
        : undefined
  const newFieldError =
    pwFieldError?.field === 'new'
      ? pwFieldError.message
      : pwTried
        ? (newClientError ?? undefined)
        : undefined
  const new2FieldError =
    pwFieldError?.field === 'new2'
      ? pwFieldError.message
      : pwTried
        ? (new2ClientError ?? undefined)
        : undefined

  const submitPassword = async (event: FormEvent): Promise<void> => {
    event.preventDefault()
    if (pwBusy || locked || !online) return
    setPwTried(true)
    setPwBanner(null)
    if (!pwCurrent) {
      setPwFieldError(null)
      pwCurrentRef.current?.focus()
      return
    }
    if (newClientError) {
      setPwFieldError(null)
      pwNewRef.current?.focus()
      return
    }
    if (new2ClientError) {
      setPwFieldError(null)
      pwNew2Ref.current?.focus()
      return
    }
    setPwBusy(true)
    setPwFieldError(null)
    try {
      await api.changePassword({
        currentPassword: pwCurrent,
        newPassword: pwNew,
      })
      setPendingLoginNotice({
        tone: 'success',
        text: '密码改好了，请用新密码登录',
      })
      navigate('/login', {
        replace: true,
        state: { passwordChanged: true },
      })
      clear()
    } catch (error) {
      if (error instanceof NetworkError) {
        if (navigator.onLine) {
          setPwBanner(
            '没收到结果，密码可能已经改好了。先退出，用新密码登录试试',
          )
        }
      } else if (error instanceof ApiError && error.code === 'LOCKED') {
        registerLock(username, error.retryAfterSeconds ?? 10)
      } else if (error instanceof ApiError && error.code === 'WRONG_PASSWORD') {
        setPwFieldError({ field: 'current', message: '当前密码不对' })
        setPwCurrent('')
        pwCurrentRef.current?.focus()
      } else if (error instanceof ApiError && error.code === 'SAME_PASSWORD') {
        setPwFieldError({
          field: 'new',
          message: '新密码和现在的一样',
        })
        pwNewRef.current?.focus()
      } else if (
        error instanceof ApiError &&
        error.code === 'INVALID_PASSWORD'
      ) {
        setPwFieldError({ field: 'new', message: error.message })
        pwNewRef.current?.focus()
      } else if (error instanceof ApiError) {
        setPwBanner(error.message)
      } else {
        setPwBanner('修改失败，请稍后再试')
      }
    } finally {
      setPwBusy(false)
    }
  }

  const openSheet = (): void => {
    setSheetPassword('')
    setSheetTried(false)
    setSheetError(null)
    setSheetBanner(null)
    setSheetOpen(true)
  }

  const closeSheet = (): void => {
    setSheetOpen(false)
    setSheetPassword('')
    setSheetTried(false)
    setSheetError(null)
    setSheetBanner(null)
  }

  const submitRegenerate = async (event: FormEvent): Promise<void> => {
    event.preventDefault()
    if (sheetBusy || locked || !online) return
    setSheetTried(true)
    setSheetBanner(null)
    if (!sheetPassword) {
      setSheetError(null)
      sheetPasswordRef.current?.focus()
      return
    }
    setSheetBusy(true)
    setSheetError(null)
    try {
      const { recoveryCodes } = await api.regenerateRecoveryCodes({
        currentPassword: sheetPassword,
      })
      closeSheet()
      setRemaining(recoveryCodes.length)
      showRecoveryCodes(recoveryCodes)
    } catch (error) {
      if (error instanceof NetworkError) {
        if (navigator.onLine) {
          setSheetBanner(
            '没收到结果，恢复码可能已经换了。请再生成一次',
          )
          setReloadNonce((value) => value + 1)
        }
      } else if (error instanceof ApiError && error.code === 'LOCKED') {
        registerLock(username, error.retryAfterSeconds ?? 10)
      } else if (error instanceof ApiError && error.code === 'WRONG_PASSWORD') {
        setSheetError('当前密码不对')
        setSheetPassword('')
        sheetPasswordRef.current?.focus()
      } else if (error instanceof ApiError) {
        setSheetBanner(error.message)
      } else {
        setSheetBanner('重新生成失败，请稍后再试')
      }
    } finally {
      setSheetBusy(false)
    }
  }

  const handleLogout = async (): Promise<void> => {
    if (logoutBusy || !online) return
    setLogoutError(null)
    setLogoutBusy(true)
    try {
      await api.logout()
      navigate('/login', { replace: true })
      clear()
    } catch {
      setLogoutError('退出失败，请稍后再试')
    } finally {
      setLogoutBusy(false)
    }
  }

  const sheetPasswordError =
    sheetError ??
    (sheetTried && !sheetPassword ? '还没填当前密码' : undefined)

  return (
    <div className="hd-paper min-h-dvh">
      <OfflineBar online={online} />
      <main
        className="mx-auto flex min-h-dvh w-full max-w-[30rem] flex-col gap-4 px-5"
        style={{
          paddingTop: 'calc(env(safe-area-inset-top) + 1.5rem)',
          paddingBottom: 'calc(env(safe-area-inset-bottom) + 2rem)',
        }}
      >
        <PageHeader
          title="账号设置"
          titleTabIndex={-1}
          actions={[
            <IconButton
              key="back"
              icon="back"
              variant="sketch"
              aria-label="返回首页"
              onClick={() => navigate('/')}
            />,
          ]}
        />

        <section
          aria-labelledby="account-password-heading"
          className="flex flex-col gap-2"
        >
          <h2 id="account-password-heading" className="hd-text-headline">
            修改密码
          </h2>
          <form
            className="hd-card flex flex-col gap-4"
            noValidate
            onSubmit={submitPassword}
          >
            <input
              type="text"
              name="username"
              autoComplete="username"
              value={username}
              readOnly
              tabIndex={-1}
              aria-hidden="true"
              className="sr-only"
            />
            <SecretInput
              ref={pwCurrentRef}
              label="当前密码"
              name="current-password"
              autoComplete="current-password"
              value={pwCurrent}
              onChange={(event) => {
                setPwCurrent(event.target.value)
                setPwFieldError(null)
                setPwBanner(null)
              }}
              error={currentError}
            />
            <SecretInput
              ref={pwNewRef}
              label="新密码"
              name="new-password"
              autoComplete="new-password"
              value={pwNew}
              onChange={(event) => {
                setPwNew(event.target.value)
                setPwFieldError(null)
                setPwBanner(null)
              }}
              error={newFieldError}
              note="至少 10 位"
            />
            <SecretInput
              ref={pwNew2Ref}
              label="再输一遍新密码"
              name="new-password-2"
              autoComplete="new-password"
              value={pwNew2}
              onChange={(event) => {
                setPwNew2(event.target.value)
                setPwFieldError(null)
                setPwBanner(null)
              }}
              error={new2FieldError}
            />
            {locked && !sheetOpen ? (
              <LockedAlert lockLeft={lockLeft} ref={lockRef} />
            ) : null}
            {pwBanner ? <AlertBar tone="warning">{pwBanner}</AlertBar> : null}
            <Button
              type="submit"
              block
              loading={pwBusy}
              loadingLabel="正在修改"
              disabled={locked || !online}
            >
              修改密码
            </Button>
          </form>
        </section>

        <section
          aria-labelledby="account-recovery-heading"
          className="flex flex-col gap-2"
        >
          <h2 id="account-recovery-heading" className="hd-text-headline">
            恢复码
          </h2>
          <Card className="flex flex-col gap-4">
            {loadingCodes ? (
              <Skeleton rows={1} label="正在加载恢复码" />
            ) : loadError ? (
              <ErrorState
                message={loadError}
                onRetry={() => setReloadNonce((value) => value + 1)}
              />
            ) : (
              <>
                <p className="hd-text-body" style={{ margin: 0 }}>
                  还剩 <span className="hd-num">{remaining ?? 0}</span> 个没用过
                </p>
                <Button
                  variant="secondary"
                  block
                  disabled={!online}
                  onClick={openSheet}
                >
                  重新生成
                </Button>
              </>
            )}
          </Card>
        </section>

        <section
          aria-labelledby="account-logout-heading"
          className="flex flex-col gap-2"
        >
          <h2 id="account-logout-heading" className="hd-text-headline">
            退出登录
          </h2>
          <Card className="flex flex-col gap-4">
            {logoutError ? (
              <AlertBar tone="warning">{logoutError}</AlertBar>
            ) : null}
            <Button
              variant="secondary"
              block
              loading={logoutBusy}
              loadingLabel="正在退出"
              disabled={!online}
              onClick={handleLogout}
            >
              退出登录
            </Button>
          </Card>
        </section>
      </main>

      <BottomSheet
        open={sheetOpen}
        onOpenChange={(next) => {
          if (!next) closeSheet()
        }}
        title="重新生成恢复码"
        footer={
          <>
            <Button variant="secondary" block onClick={closeSheet}>
              取消
            </Button>
            <Button
              type="submit"
              form="regenerate-recovery-codes-form"
              block
              loading={sheetBusy}
              loadingLabel="正在生成"
              disabled={locked || !online}
            >
              重新生成
            </Button>
          </>
        }
      >
        <form
          id="regenerate-recovery-codes-form"
          className="flex flex-col gap-4"
          noValidate
          onSubmit={submitRegenerate}
        >
          <p className="hd-text-body" style={{ margin: 0 }}>
            旧的恢复码会全部作废
          </p>
          <SecretInput
            ref={sheetPasswordRef}
            label="当前密码"
            name="current-password"
            autoComplete="current-password"
            value={sheetPassword}
            onChange={(event) => {
              setSheetPassword(event.target.value)
              setSheetError(null)
              setSheetBanner(null)
            }}
            error={sheetPasswordError}
          />
          {locked && sheetOpen ? (
            <LockedAlert lockLeft={lockLeft} ref={lockRef} />
          ) : null}
          {sheetBanner ? (
            <AlertBar tone="warning">{sheetBanner}</AlertBar>
          ) : null}
        </form>
      </BottomSheet>
    </div>
  )
}
