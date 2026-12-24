import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { useNavigate } from 'react-router'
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
import { RecoveryCodesView } from './RecoveryCodesView'

function usernameFormatError(raw: string): string | null {
  const name = normalizeUsername(raw)
  if (!name) return '还没起用户名'
  const result = usernameSchema.safeParse(name)
  if (!result.success) {
    return result.error.issues[0]?.message ?? '用户名格式不对'
  }
  return null
}

export function SetupPage() {
  const navigate = useNavigate()
  const online = useBrowserOnline()
  const { state: authState, setUser } = useAuth()
  const [values, setValues] = useState({
    token: '',
    username: '',
    password: '',
    password2: '',
  })
  const [tried, setTried] = useState(false)
  const [busy, setBusy] = useState(false)
  const [codes, setCodes] = useState<string[] | null>(null)
  const [serverError, setServerError] = useState({
    token: '',
    username: '',
    password: '',
    banner: '',
  })
  const tokenRef = useRef<HTMLInputElement>(null)
  const usernameRef = useRef<HTMLInputElement>(null)
  const passwordRef = useRef<HTMLInputElement>(null)
  const password2Ref = useRef<HTMLInputElement>(null)
  const bannerRef = useRef<HTMLDivElement>(null)
  const completedRef = useRef(false)

  // 已登录去首页；不需要设置时去 /login。设置成功后不再重定向（下面展示恢复码）。
  useEffect(() => {
    if (completedRef.current) return
    if (authState.status === 'authenticated') {
      navigate('/', { replace: true })
      return
    }
    let cancelled = false
    api
      .setupStatus()
      .then(({ needed }) => {
        if (!cancelled && !needed) navigate('/login', { replace: true })
      })
      .catch(() => {
        // 断网或服务器错误：留在本页，提交时再提示。
      })
    return () => {
      cancelled = true
    }
  }, [authState, navigate])

  // 服务器返回错误后，焦点移到对应的输入框或提示条。
  useEffect(() => {
    if (serverError.token) tokenRef.current?.focus()
    else if (serverError.username) usernameRef.current?.focus()
    else if (serverError.password) passwordRef.current?.focus()
    else if (serverError.banner) bannerRef.current?.focus()
  }, [serverError])

  const clientUsernameError = usernameFormatError(values.username)
  const pLen = passwordCodePointLength(values.password)
  const clientPasswordError =
    pLen < PASSWORD_MIN_LENGTH
      ? `密码至少 ${PASSWORD_MIN_LENGTH} 位，现在 ${pLen} 位`
      : pLen > PASSWORD_MAX_LENGTH
        ? `密码最多 ${PASSWORD_MAX_LENGTH} 个字符`
        : null
  const clientPassword2Error =
    values.password !== values.password2 ? '两次输入的密码不一样' : null

  const set =
    (key: keyof typeof values) =>
    (event: React.ChangeEvent<HTMLInputElement>): void => {
      setValues((prev) => ({ ...prev, [key]: event.target.value }))
      setServerError((prev) => ({ ...prev, token: '', username: '', password: '', banner: '' }))
    }

  const submit = async (event: FormEvent): Promise<void> => {
    event.preventDefault()
    if (busy || !online) return
    setTried(true)
    const name = normalizeUsername(values.username)
    const firstError =
      !values.token
        ? tokenRef
        : clientUsernameError
          ? usernameRef
          : clientPasswordError
            ? passwordRef
            : clientPassword2Error
              ? password2Ref
              : null
    if (firstError) {
      firstError.current?.focus()
      return
    }
    setBusy(true)
    setServerError({ token: '', username: '', password: '', banner: '' })
    try {
      const { user, recoveryCodes } = await api.setup({
        setupToken: values.token,
        username: name,
        password: values.password,
      })
      completedRef.current = true
      setUser(user)
      setCodes(recoveryCodes)
    } catch (error) {
      if (error instanceof ApiError && error.code === 'SETUP_NOT_CONFIGURED') {
        setServerError((prev) => ({ ...prev, banner: error.message }))
      } else if (error instanceof ApiError && error.code === 'SETUP_TOKEN_INVALID') {
        setServerError((prev) => ({ ...prev, token: '口令不对，看看有没有漏字' }))
      } else if (
        error instanceof ApiError &&
        (error.code === 'INVALID_USERNAME' || error.code === 'USERNAME_TAKEN')
      ) {
        setServerError((prev) => ({
          ...prev,
          username:
            error.code === 'USERNAME_TAKEN'
              ? error.message || '这个用户名已经有人用了'
              : error.message,
        }))
      } else if (error instanceof ApiError && error.code === 'INVALID_PASSWORD') {
        setServerError((prev) => ({ ...prev, password: error.message }))
      } else if (error instanceof ApiError && error.code === 'SETUP_CLOSED') {
        navigate('/login', { replace: true, state: { setupClosed: true } })
      } else if (error instanceof NetworkError) {
        if (navigator.onLine) {
          setServerError((prev) => ({
            ...prev,
            banner: '连不上服务器，请稍后再试',
          }))
        }
      } else if (error instanceof ApiError) {
        setServerError((prev) => ({ ...prev, banner: error.message }))
      } else {
        setServerError((prev) => ({ ...prev, banner: '创建失败，请稍后再试' }))
      }
    } finally {
      setBusy(false)
    }
  }

  if (codes) {
    return <RecoveryCodesView codes={codes} />
  }

  return (
    <div className="hd-paper min-h-dvh">
      <OfflineBar online={online} message="网络已断开，暂时不能登录" />
      <main className="hd-cover" data-busy={busy || undefined}>
        <Brand />
        <form className="hd-card hd-form" noValidate onSubmit={submit}>
          <div>
            <h2 className="hd-text-title" style={{ margin: 0 }}>
              第一次使用
            </h2>
            <p className="hd-text-sub" style={{ margin: '4px 0 0' }}>
              先建一个管理员账号，只需要做一次。
            </p>
          </div>
          <SecretInput
            ref={tokenRef}
            label="初始化口令"
            name="setup-token"
            autoComplete="off"
            value={values.token}
            onChange={set('token')}
            error={serverError.token || (tried && !values.token ? '还没填口令' : undefined)}
            note="部署时设置的那一串，用来确认是你本人"
          />
          <Input
            ref={usernameRef}
            label="用户名"
            name="username"
            autoComplete="username"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            value={values.username}
            onChange={set('username')}
            error={serverError.username || (tried ? clientUsernameError ?? undefined : undefined)}
            note="登录时用，大写小写都一样"
          />
          <SecretInput
            ref={passwordRef}
            label="密码"
            name="new-password"
            autoComplete="new-password"
            value={values.password}
            onChange={set('password')}
            error={serverError.password || (tried ? clientPasswordError ?? undefined : undefined)}
            note="至少 10 位"
          />
          <SecretInput
            ref={password2Ref}
            label="再输一遍密码"
            name="new-password-2"
            autoComplete="new-password"
            value={values.password2}
            onChange={set('password2')}
            error={tried ? clientPassword2Error ?? undefined : undefined}
          />
          {serverError.banner ? (
            <AlertBar tone="warning" ref={bannerRef} tabIndex={-1}>
              {serverError.banner}
            </AlertBar>
          ) : null}
          <Button
            type="submit"
            block
            loading={busy}
            loadingLabel="正在创建"
            disabled={!online}
          >
            创建账号
          </Button>
        </form>
      </main>
    </div>
  )
}
