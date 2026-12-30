import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { useNavigate } from 'react-router'
import {
  passwordCodePointLength,
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
} from '../../../shared/schemas'
import { api, ApiError, NetworkError, RequestAbortedError } from '../../lib/api'
import { useBrowserOnline } from '../../lib/useBrowserOnline'
import { AlertBar } from '../../components/ui/AlertBar'
import { Button } from '../../components/ui/Button'
import { Input } from '../../components/ui/Input'
import { OfflineBar } from '../../components/ui/OfflineBar'
import { SecretInput } from '../../components/ui/SecretInput'
import { useInstallState } from '../install/useInstallState'
import { useAuth } from './auth-context'
import { Brand } from './Brand'
import {
  inviteFromHash,
  INVITE_INPUT_MAX_LENGTH,
  isInviteBlank,
} from './inviteCode'
import { LockedAlert } from './LockedAlert'
import { useRecoveryCodes } from './recovery-codes-context'
import { useAccountLock } from './useAccountLock'

const INVITE_ERRORS: Record<string, string> = {
  INVALID_INVITE: '邀请码不对，看看有没有漏字',
  INVITE_EXPIRED: '这个邀请码过期了，请朋友再发一个',
  INVITE_USED: '这个邀请码用过了，请朋友再发一个',
}

const USERNAME_PATTERN = /^[a-z0-9_]{3,20}$/i
const LOST_RESULT_MESSAGE =
  '没收到结果，账号可能已经建好了。先去登录试试，能进去的话，到「账号与安全」重新生成恢复码'

function usernameClientError(username: string): string | null {
  const name = username.trim()
  if (!name) return '还没起用户名'
  if (!USERNAME_PATTERN.test(name)) {
    return '要 3 到 20 位字母、数字或下划线'
  }
  return null
}

export function RegisterPage() {
  const navigate = useNavigate()
  const online = useBrowserOnline()
  const install = useInstallState()
  const { state: authState, setUser } = useAuth()
  const { showRecoveryCodes } = useRecoveryCodes()
  // 锁按网络地址在服务器计数，这里固定一个键，改用户名不解锁。
  const { locked, lockLeft, lockRef, registerLock } =
    useAccountLock('register')

  const [linkCode, setLinkCode] = useState(() =>
    typeof window === 'undefined' ? '' : inviteFromHash(window.location.hash),
  )
  const cameFromLink = linkCode.length > 0
  const [code, setCode] = useState(linkCode)
  const codeEditedRef = useRef(false)
  const lastHashRef = useRef(
    typeof window === 'undefined' ? '' : window.location.hash,
  )
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [password2, setPassword2] = useState('')
  const [tried, setTried] = useState(false)
  const [busy, setBusy] = useState(false)
  const busyRef = useRef(false)
  const [shake, setShake] = useState(false)
  const [codeServerError, setCodeServerError] = useState<string | null>(null)
  const [usernameServerError, setUsernameServerError] = useState<string | null>(
    null,
  )
  const [passwordServerError, setPasswordServerError] = useState<string | null>(
    null,
  )
  const [banner, setBanner] = useState<string | null>(null)
  const [lost, setLost] = useState(false)
  const codeRef = useRef<HTMLInputElement>(null)
  const usernameRef = useRef<HTMLInputElement>(null)
  const passwordRef = useRef<HTMLInputElement>(null)
  const password2Ref = useRef<HTMLInputElement>(null)

  // 页面开着时网址 # 后面的邀请码换了：自己没手动改过就跟过去，改过的不覆盖。
  useEffect(() => {
    const syncFromHash = (): void => {
      const hash = typeof window === 'undefined' ? '' : window.location.hash
      if (hash === lastHashRef.current) return
      lastHashRef.current = hash
      const next = inviteFromHash(hash)
      setLinkCode(next)
      if (codeEditedRef.current) return
      setCode(next)
      setCodeServerError(null)
      setShake(false)
      setLost(false)
    }
    window.addEventListener('hashchange', syncFromHash)
    window.addEventListener('popstate', syncFromHash)
    return () => {
      window.removeEventListener('hashchange', syncFromHash)
      window.removeEventListener('popstate', syncFromHash)
    }
  }, [])

  const codeBlank = isInviteBlank(code)
  const usernameError = usernameClientError(username)
  const passwordLength = passwordCodePointLength(password)
  const passwordClientError =
    passwordLength < PASSWORD_MIN_LENGTH
      ? `密码至少 ${PASSWORD_MIN_LENGTH} 位，现在 ${passwordLength} 位`
      : passwordLength > PASSWORD_MAX_LENGTH
        ? `密码最多 ${PASSWORD_MAX_LENGTH} 个字符`
        : null
  const password2ClientError =
    password !== password2 ? '两次输入的密码不一样' : null

  const codeError =
    codeServerError ?? (tried && codeBlank ? '还没填邀请码' : undefined)
  const usernameErrorText =
    usernameServerError ??
    (tried ? (usernameError ?? undefined) : undefined)
  const passwordErrorText =
    passwordServerError ??
    (tried ? (passwordClientError ?? undefined) : undefined)
  const password2ErrorText = tried
    ? (password2ClientError ?? undefined)
    : undefined

  const submit = async (event: FormEvent): Promise<void> => {
    event.preventDefault()
    if (busyRef.current || locked || !online) return
    setTried(true)
    setBanner(null)
    setLost(false)
    setCodeServerError(null)
    setUsernameServerError(null)
    setPasswordServerError(null)
    if (codeBlank) {
      codeRef.current?.focus()
      return
    }
    if (usernameError) {
      usernameRef.current?.focus()
      return
    }
    if (passwordClientError) {
      passwordRef.current?.focus()
      return
    }
    if (password2ClientError) {
      password2Ref.current?.focus()
      return
    }
    busyRef.current = true
    setBusy(true)
    try {
      const { user, recoveryCodes, prefs } = await api.register({
        inviteCode: code,
        username: username.trim(),
        password,
      })
      // 和登录 / 换人走同一条路：先切偏好与日历缓存，再显示恢复码。
      setUser(user, prefs)
      showRecoveryCodes(recoveryCodes, '/')
      navigate('/', { replace: true })
    } catch (error) {
      if (error instanceof NetworkError) {
        setLost(true)
      } else if (error instanceof ApiError && error.code === 'LOCKED') {
        registerLock('register', error.retryAfterSeconds ?? 10)
      } else if (error instanceof ApiError && error.code in INVITE_ERRORS) {
        setCodeServerError(INVITE_ERRORS[error.code] ?? null)
        setShake(true)
      } else if (error instanceof ApiError && error.code === 'USERNAME_TAKEN') {
        setUsernameServerError('这个用户名已经有人用了，换一个')
      } else if (error instanceof ApiError && error.code === 'INVALID_USERNAME') {
        setUsernameServerError('要 3 到 20 位字母、数字或下划线')
      } else if (error instanceof ApiError && error.code === 'INVALID_PASSWORD') {
        setPasswordServerError(passwordClientError ?? error.message)
      } else if (error instanceof RequestAbortedError) {
        // 离开登录状态时中断，不再提示。
      } else if (error instanceof ApiError) {
        setBanner(error.message)
      } else {
        setBanner('注册失败，请稍后再试')
      }
    } finally {
      busyRef.current = false
      setBusy(false)
    }
  }

  if (authState.status === 'authenticated') {
    const accountName = authState.user.username
    return (
      <div className="hd-paper min-h-dvh">
        <main className="hd-cover">
          <Brand />
          <div className="hd-card hd-form">
            <div>
              <h2 className="hd-text-title" style={{ margin: 0 }}>
                你已经登录了
              </h2>
              <p className="hd-text-sub" style={{ margin: '4px 0 0' }}>
                这台手机上登录的是 {accountName}
                。要注册新账号，先退出登录。
              </p>
            </div>
            <Button block onClick={() => navigate('/', { replace: true })}>
              回到小日子
            </Button>
          </div>
        </main>
      </div>
    )
  }

  const inWechat = install.environment === 'wechat'
  const showPrefilled = cameFromLink && code === linkCode

  return (
    <div className="hd-paper min-h-dvh">
      <OfflineBar online={online} message="网络已断开，暂时不能注册" />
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
              注册账号
            </h2>
            <p className="hd-text-sub" style={{ margin: '4px 0 0' }}>
              有朋友发你的邀请码，才能注册
            </p>
          </div>
          {inWechat ? (
            <AlertBar tone="info">
              点右上角「···」，选「在浏览器打开」再注册，以后才好找回来
            </AlertBar>
          ) : null}
          <Input
            ref={codeRef}
            label="邀请码"
            name="invite-code"
            autoComplete="off"
            autoCapitalize="characters"
            autoCorrect="off"
            spellCheck={false}
            enterKeyHint="next"
            maxLength={INVITE_INPUT_MAX_LENGTH}
            value={code}
            onChange={(event) => {
              codeEditedRef.current = true
              setCode(event.target.value)
              setCodeServerError(null)
              setShake(false)
              setLost(false)
            }}
            note={showPrefilled ? '已经帮你填好了' : '8 位，大小写都行'}
            error={codeError}
          />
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
              setUsernameServerError(null)
            }}
            note="登录时用，3 到 20 位字母、数字或下划线"
            error={usernameErrorText}
          />
          <SecretInput
            ref={passwordRef}
            label="密码"
            name="new-password"
            autoComplete="new-password"
            enterKeyHint="next"
            value={password}
            onChange={(event) => {
              setPassword(event.target.value)
              setPasswordServerError(null)
            }}
            note="至少 10 位"
            error={passwordErrorText}
          />
          <SecretInput
            ref={password2Ref}
            label="再输一遍密码"
            name="new-password-2"
            autoComplete="new-password"
            enterKeyHint="go"
            value={password2}
            onChange={(event) => setPassword2(event.target.value)}
            error={password2ErrorText}
          />
          {locked ? <LockedAlert lockLeft={lockLeft} ref={lockRef} /> : null}
          {lost ? <AlertBar tone="warning">{LOST_RESULT_MESSAGE}</AlertBar> : null}
          {banner ? <AlertBar tone="warning">{banner}</AlertBar> : null}
          <Button
            type="submit"
            block
            loading={busy}
            loadingLabel="正在注册"
            disabled={locked || !online}
          >
            注册
          </Button>
          <Button variant="text" onClick={() => navigate('/login')}>
            已经有账号，去登录
          </Button>
        </form>
      </main>
    </div>
  )
}
