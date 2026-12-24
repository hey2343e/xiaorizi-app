import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { useLocation, useNavigate } from 'react-router'
import {
  normalizeUsername,
  passwordCodePointLength,
  usernameSchema,
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
} from '../../../shared/schemas'
import { api, ApiError, NetworkError } from '../../lib/api'
import { useBrowserOnline } from '../../lib/useBrowserOnline'
import { AlertBar } from '../../components/ui/AlertBar'
import { Button } from '../../components/ui/Button'
import { Input } from '../../components/ui/Input'
import { OfflineBar } from '../../components/ui/OfflineBar'
import { SecretInput } from '../../components/ui/SecretInput'
import { useAuth } from './auth-context'
import { Brand } from './Brand'
import { LockedAlert } from './LockedAlert'
import { useAccountLock } from './useAccountLock'

interface RecoverLocationState {
  username?: unknown
}

export function RecoverPage() {
  const navigate = useNavigate()
  const location = useLocation()
  const { clear } = useAuth()
  const online = useBrowserOnline()
  const [username, setUsername] = useState(() => {
    const state = location.state as RecoverLocationState | null
    return typeof state?.username === 'string' ? state.username : ''
  })
  const [recoveryCode, setRecoveryCode] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [newPassword2, setNewPassword2] = useState('')
  const [tried, setTried] = useState(false)
  const [wrongRecovery, setWrongRecovery] = useState(false)
  const [shake, setShake] = useState(false)
  const [newPasswordError, setNewPasswordError] = useState<string | null>(null)
  const [generalError, setGeneralError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const usernameRef = useRef<HTMLInputElement>(null)
  const recoveryCodeRef = useRef<HTMLInputElement>(null)
  const newPasswordRef = useRef<HTMLInputElement>(null)
  const newPassword2Ref = useRef<HTMLInputElement>(null)
  const { locked, lockLeft, lockRef, registerLock } =
    useAccountLock(username)

  useEffect(() => {
    if (wrongRecovery) setShake(true)
  }, [wrongRecovery])

  const normalized = normalizeUsername(username)
  const usernameResult = usernameSchema.safeParse(normalized)
  const usernameClientError = !username.trim()
    ? '还没填用户名'
    : usernameResult.success
      ? null
      : (usernameResult.error.issues[0]?.message ?? '用户名格式不对')
  const passwordLength = passwordCodePointLength(newPassword)
  const passwordClientError =
    passwordLength < PASSWORD_MIN_LENGTH
      ? `密码至少 ${PASSWORD_MIN_LENGTH} 位，现在 ${passwordLength} 位`
      : passwordLength > PASSWORD_MAX_LENGTH
        ? `密码最多 ${PASSWORD_MAX_LENGTH} 个字符`
        : null
  const password2ClientError =
    newPassword !== newPassword2 ? '两次输入的密码不一样' : null

  const submit = async (event: FormEvent): Promise<void> => {
    event.preventDefault()
    if (busy || locked || !online) return
    setTried(true)
    setGeneralError(null)
    if (usernameClientError) {
      usernameRef.current?.focus()
      return
    }
    if (!recoveryCode.trim()) {
      recoveryCodeRef.current?.focus()
      return
    }
    if (passwordClientError) {
      newPasswordRef.current?.focus()
      return
    }
    if (password2ClientError) {
      newPassword2Ref.current?.focus()
      return
    }

    setBusy(true)
    setWrongRecovery(false)
    setNewPasswordError(null)
    try {
      const { remaining } = await api.recover({
        username: normalized,
        recoveryCode,
        newPassword,
      })
      clear()
      navigate('/login', {
        replace: true,
        state: { recoveryRemaining: remaining },
      })
    } catch (error) {
      if (error instanceof NetworkError) {
        if (navigator.onLine) {
          setGeneralError(
            '没收到结果，密码可能已经改好了。先用新密码登录试试',
          )
        }
      } else if (error instanceof ApiError && error.code === 'LOCKED') {
        registerLock(normalized, error.retryAfterSeconds ?? 10)
      } else if (
        error instanceof ApiError &&
        error.code === 'INVALID_RECOVERY'
      ) {
        setWrongRecovery(true)
        setRecoveryCode('')
        recoveryCodeRef.current?.focus()
      } else if (
        error instanceof ApiError &&
        error.code === 'INVALID_PASSWORD'
      ) {
        setNewPasswordError(error.message)
        newPasswordRef.current?.focus()
      } else if (error instanceof ApiError) {
        setGeneralError(error.message)
      } else {
        setGeneralError('重设失败，请稍后再试')
      }
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="hd-paper min-h-dvh">
      <OfflineBar online={online} message="网络已断开，暂时不能重设密码" />
      <main className="hd-cover" data-busy={busy || undefined}>
        <Brand />
        <form
          className="hd-card hd-form"
          noValidate
          data-wrong={shake || undefined}
          onAnimationEnd={() => setShake(false)}
          onSubmit={submit}
        >
          <div>
            <h2 className="hd-text-title" style={{ margin: 0 }}>
              重设密码
            </h2>
            <p className="hd-text-sub" style={{ margin: '4px 0 0' }}>
              用存好的任意一个恢复码，就能设新密码
            </p>
          </div>
          <Input
            ref={usernameRef}
            label="用户名"
            name="username"
            autoComplete="username"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            enterKeyHint="next"
            value={username}
            onChange={(event) => {
              setUsername(event.target.value)
              setWrongRecovery(false)
            }}
            error={tried ? (usernameClientError ?? undefined) : undefined}
          />
          <Input
            ref={recoveryCodeRef}
            label="恢复码"
            name="recovery-code"
            autoComplete="off"
            autoCapitalize="characters"
            autoCorrect="off"
            spellCheck={false}
            enterKeyHint="next"
            value={recoveryCode}
            onChange={(event) => {
              setRecoveryCode(event.target.value)
              if (wrongRecovery) setWrongRecovery(false)
            }}
            error={
              wrongRecovery
                ? '用户名或恢复码不对，再试一次'
                : tried && !recoveryCode.trim()
                  ? '还没填恢复码'
                  : undefined
            }
            note="8 位，大小写都行"
          />
          <SecretInput
            ref={newPasswordRef}
            label="新密码"
            name="new-password"
            autoComplete="new-password"
            enterKeyHint="next"
            value={newPassword}
            onChange={(event) => {
              setNewPassword(event.target.value)
              setNewPasswordError(null)
            }}
            error={
              newPasswordError ??
              (tried ? (passwordClientError ?? undefined) : undefined)
            }
            note="至少 10 位"
          />
          <SecretInput
            ref={newPassword2Ref}
            label="再输一遍新密码"
            name="new-password-2"
            autoComplete="new-password"
            enterKeyHint="go"
            value={newPassword2}
            onChange={(event) => setNewPassword2(event.target.value)}
            error={
              tried ? (password2ClientError ?? undefined) : undefined
            }
          />
          {locked ? <LockedAlert lockLeft={lockLeft} ref={lockRef} /> : null}
          {generalError ? (
            <AlertBar tone="warning">{generalError}</AlertBar>
          ) : null}
          <Button
            type="submit"
            block
            loading={busy}
            loadingLabel="正在重设"
            disabled={locked || !online}
          >
            重设密码
          </Button>
          <Button variant="text" onClick={() => navigate('/login')}>
            返回登录
          </Button>
        </form>
      </main>
    </div>
  )
}
