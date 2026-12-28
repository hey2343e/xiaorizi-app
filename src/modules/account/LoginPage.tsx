import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { useLocation, useNavigate } from 'react-router'
import { api, ApiError, NetworkError } from '../../lib/api'
import { useBrowserOnline } from '../../lib/useBrowserOnline'
import { AlertBar } from '../../components/ui/AlertBar'
import { Button } from '../../components/ui/Button'
import { Input } from '../../components/ui/Input'
import { OfflineBar } from '../../components/ui/OfflineBar'
import { SecretInput } from '../../components/ui/SecretInput'
import { useAuth } from './auth-context'
import { Brand } from './Brand'
import {
  clearPendingLoginNotice,
  peekPendingLoginNotice,
} from './login-notice'
import type { LoginNotice } from './login-notice'
import { LockedAlert } from './LockedAlert'
import { useAccountLock } from './useAccountLock'

type Missing = 'username' | 'password' | null

const SETUP_CLOSED_NOTICE =
  '管理员账号已经建好了，请直接登录。如果没看到恢复码，登录后去账号与安全里重新生成'

interface LoginLocationState {
  setupClosed?: boolean
  recoveryRemaining?: number
  passwordChanged?: boolean
  sessionExpired?: boolean
}

function noticeFromState(
  state: LoginLocationState | null,
): LoginNotice | null {
  if (!state) return null
  if (state.setupClosed) {
    return { tone: 'warning', text: SETUP_CLOSED_NOTICE }
  }
  if (state.recoveryRemaining !== undefined) {
    if (state.recoveryRemaining === 0) {
      return {
        tone: 'success',
        text: '密码改好了，请用新密码登录。恢复码用完了，登录后记得重新生成',
      }
    }
    const base = `密码改好了，请用新密码登录。恢复码还剩 ${state.recoveryRemaining} 个`
    const text = state.recoveryRemaining <= 2
      ? `${base}。快用完了，登录后记得重新生成`
      : base
    return { tone: 'success', text }
  }
  if (state.passwordChanged) {
    return { tone: 'success', text: '密码改好了，请用新密码登录' }
  }
  if (state.sessionExpired) {
    return { tone: 'info', text: '登录已过期，请重新登录' }
  }
  return null
}

function hasNoticeState(state: LoginLocationState | null): boolean {
  return Boolean(
    state &&
      (state.setupClosed ||
        state.passwordChanged ||
        state.sessionExpired ||
        state.recoveryRemaining !== undefined),
  )
}

export function LoginPage() {
  const navigate = useNavigate()
  const location = useLocation()
  const { state: authState, setUser } = useAuth()
  const online = useBrowserOnline()
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [missing, setMissing] = useState<Missing>(null)
  const [busy, setBusy] = useState(false)
  const [wrong, setWrong] = useState(false)
  const [shake, setShake] = useState(false)
  const [generalError, setGeneralError] = useState<string | null>(null)
  const [notice] = useState<LoginNotice | null>(() =>
    noticeFromState(location.state as LoginLocationState | null) ??
      peekPendingLoginNotice(),
  )
  const [hadPendingNotice] = useState(() =>
    Boolean(peekPendingLoginNotice()),
  )
  const [cameFromPasswordChange] = useState(() =>
    Boolean((location.state as LoginLocationState | null)?.passwordChanged),
  )
  const usernameRef = useRef<HTMLInputElement>(null)
  const passwordRef = useRef<HTMLInputElement>(null)
  const { locked, lockLeft, lockRef, registerLock } =
    useAccountLock(username)

  // 已登录 → 去首页。改密码成功时由账号设置页负责清掉登录态。
  useEffect(() => {
    if (cameFromPasswordChange) return
    if (authState.status === 'authenticated') {
      navigate('/', { replace: true })
    }
  }, [authState.status, cameFromPasswordChange, navigate])

  // 从设置页或重设密码页跳来时显示一次提示，清掉历史状态，
  // 平时直接打开 /login 不显示。
  useEffect(() => {
    const state = location.state as LoginLocationState | null
    if (hasNoticeState(state)) {
      navigate(location.pathname, { replace: true, state: null })
    }
  }, [location.state, location.pathname, navigate])

  useEffect(() => {
    if (hadPendingNotice) clearPendingLoginNotice()
  }, [hadPendingNotice])

  // 先问 setup/status：needed 就去 /setup。
  useEffect(() => {
    let cancelled = false
    api
      .setupStatus()
      .then(({ needed }) => {
        if (!cancelled && needed) navigate('/setup', { replace: true })
      })
      .catch(() => {
        // 断网或服务器错误：留在登录页，提交时再提示。
      })
    return () => {
      cancelled = true
    }
  }, [navigate])

  // 输错晃一下。
  useEffect(() => {
    if (wrong) setShake(true)
  }, [wrong])

  const submit = async (event: FormEvent): Promise<void> => {
    event.preventDefault()
    if (busy || locked || !online) return
    const name = username.trim()
    if (!name) {
      setMissing('username')
      usernameRef.current?.focus()
      return
    }
    if (!password) {
      setMissing('password')
      passwordRef.current?.focus()
      return
    }
    setMissing(null)
    setGeneralError(null)
    setBusy(true)
    setWrong(false)
    try {
      const { user, prefs } = await api.login({ username: name, password })
      setUser(user, prefs)
      navigate('/', { replace: true })
    } catch (error) {
      if (error instanceof NetworkError) {
        if (navigator.onLine) {
          setGeneralError('连不上服务器，请稍后再试')
        }
      } else if (error instanceof ApiError && error.code === 'LOCKED') {
        // 服务器通常会返回实际锁定秒数；缺失时按最短一档 10 秒兜底。
        registerLock(name, error.retryAfterSeconds ?? 10)
      } else if (
        error instanceof ApiError &&
        error.code === 'INVALID_CREDENTIALS'
      ) {
        setWrong(true)
        setPassword('')
        passwordRef.current?.focus()
      } else if (error instanceof ApiError) {
        setGeneralError(error.message)
      } else {
        setGeneralError('登录失败，请稍后再试')
      }
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="hd-paper min-h-dvh">
      <OfflineBar online={online} message="网络已断开，暂时不能登录" />
      <main className="hd-cover" data-busy={busy || undefined}>
        <Brand />
        <form
          className="hd-card hd-form"
          noValidate
          data-wrong={shake || undefined}
          onAnimationEnd={() => setShake(false)}
          onSubmit={submit}
        >
          {notice ? (
            <AlertBar tone={notice.tone}>{notice.text}</AlertBar>
          ) : null}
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
              setMissing(null)
            }}
            error={missing === 'username' ? '还没填用户名' : undefined}
          />
          <SecretInput
            ref={passwordRef}
            label="密码"
            name="password"
            autoComplete="current-password"
            enterKeyHint="go"
            value={password}
            onChange={(event) => {
              setPassword(event.target.value)
              setMissing(null)
              if (wrong) setWrong(false)
            }}
            error={
              missing === 'password'
                ? '还没填密码'
                : wrong
                  ? '用户名或密码不对，再试一次'
                  : undefined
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
            loadingLabel="正在登录"
            disabled={locked || !online}
          >
            登录
          </Button>
          <div className="hd-form__links">
            <Button
              variant="text"
              onClick={() =>
                navigate('/recover', { state: { username } })
              }
            >
              忘记密码
            </Button>
            <Button
              variant="text"
              onClick={() => navigate('/register')}
            >
              用邀请码注册
            </Button>
          </div>
        </form>
      </main>
    </div>
  )
}
