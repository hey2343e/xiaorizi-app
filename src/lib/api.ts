// 同源 fetch 接口客户端：统一解析 { error: { code, message } }，
// 断网（NetworkError）和服务器错误（ApiError）能区分。
import type {
  CategoryCreateInput,
  CategoryDto,
  CategoryPatchInput,
  ClawbotCheckBody,
  Effects,
  Notify,
  PushStatus,
  PushVia,
  Theme,
} from '../../shared/schemas/index.ts'
import {
  CLAWBOT_HELLO_CLIENT_TIMEOUT_MS,
  normalizeUsername,
} from '../../shared/schemas/index.ts'

export class ApiError extends Error {
  readonly status: number
  readonly code: string
  readonly retryAfterSeconds?: number

  constructor(
    status: number,
    code: string,
    message: string,
    retryAfterSeconds?: number,
  ) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.code = code
    this.retryAfterSeconds = retryAfterSeconds
  }
}

export class NetworkError extends Error {
  constructor() {
    super('网络已断开，请检查网络后再试')
    this.name = 'NetworkError'
  }
}

/** 请求因为离开登录或调用方自己取消而中断，不当作网络断开处理。 */
export class RequestAbortedError extends Error {
  constructor() {
    super('请求已取消')
    this.name = 'AbortError'
  }
}

export interface ApiErrorBody {
  error?: {
    code?: string
    message?: string
    retryAfterSeconds?: number
  }
}

type UnauthorizedHandler = () => void

let unauthorizedHandler: UnauthorizedHandler | null = null
// 每次登录、退出或会话失效都加一；请求发出时记下当时的序号。
let authEpoch = 0
// 当前登录的用户名，按服务器规则去首尾空格、转小写；没有登录时为 null。
let authUsername: string | null = null
interface PendingRequest {
  controller: AbortController
  // 默认离开登录就中断；重新生成恢复码要等服务器换完码把新码拿回来，传 false。
  abortOnSignOut: boolean
  // 发出请求时登录的用户名；只有跨退出继续等的请求需要它来判断新登录的是不是同一个人。
  ownerUsername: string | null
}
// 当前还没回来的请求；离开一次登录时中断要中断的，请求结束就从这里去掉。
const pendingRequests = new Set<PendingRequest>()

/**
 * 进入一次新的登录状态（登录成功、首次打开确认已登录）。
 * 传了用户名时，把还没回来的跨退出请求（重新生成恢复码）跟新登录的人比：
 * 换了人就立刻中断，同一个人继续等（用户名按服务器规则去空格转小写比较）。
 * 调用顺序：登录接口返回成功 → 先调用这里中断旧用户的请求 →
 * 再切换偏好状态和登录态显示新界面，保证中断不晚于新界面显示。
 */
export function beginAuthSession(username?: string): void {
  authEpoch += 1
  if (username === undefined) return
  const nextUsername = normalizeUsername(username)
  authUsername = nextUsername
  for (const pending of pendingRequests) {
    if (pending.abortOnSignOut) continue
    if (pending.ownerUsername === nextUsername) continue
    pending.controller.abort()
    pendingRequests.delete(pending)
  }
}

/** 离开当前登录状态（退出、过期、改密码/恢复后的清理）。 */
export function endAuthSession(): void {
  authEpoch += 1
  authUsername = null
  for (const pending of pendingRequests) {
    if (!pending.abortOnSignOut) continue
    pending.controller.abort()
    pendingRequests.delete(pending)
  }
}

/** 注册会话失效时的处理（清登录态并回登录页）。 */
export function setUnauthorizedHandler(
  handler: UnauthorizedHandler | null,
): void {
  unauthorizedHandler = handler
}

async function parseApiError(res: Response): Promise<ApiError> {
  let code = 'ERROR'
  let message = '服务器开小差了，请稍后再试'
  let retryAfterSeconds: number | undefined
  try {
    const body = (await res.json()) as ApiErrorBody
    code = body.error?.code ?? code
    message = body.error?.message ?? message
    retryAfterSeconds = body.error?.retryAfterSeconds
  } catch {
    // 响应不是 JSON 时保留默认文案。
  }
  return new ApiError(res.status, code, message, retryAfterSeconds)
}

export interface ApiFetchOptions {
  handleUnauthorized?: boolean
  /** 默认离开登录就中断；重新生成恢复码要等服务器换完码把新码拿回来，传 false。 */
  abortOnSignOut?: boolean
  /** 可选的超时毫秒数；到时间中断请求并当作 NetworkError。不传就没有超时。 */
  timeoutMs?: number
}

export async function apiFetch<T>(
  path: string,
  init?: RequestInit,
  options: ApiFetchOptions = {},
): Promise<T> {
  const sessionEpoch = authEpoch
  const controller = new AbortController()
  const pending: PendingRequest = {
    controller,
    abortOnSignOut: options.abortOnSignOut !== false,
    ownerUsername: authUsername,
  }
  const externalSignal = init?.signal
  let externalAbortListener: (() => void) | null = null
  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort()
    } else {
      externalAbortListener = () => controller.abort()
      externalSignal.addEventListener('abort', externalAbortListener, {
        once: true,
      })
    }
  }
  let timeoutId: ReturnType<typeof setTimeout> | null = null
  let timedOut = false
  if (options.timeoutMs !== undefined) {
    timeoutId = setTimeout(() => {
      timedOut = true
      controller.abort()
    }, options.timeoutMs)
  }
  pendingRequests.add(pending)
  try {
    let res: Response
    try {
      res = await fetch(path, {
        credentials: 'same-origin',
        ...init,
        signal: controller.signal,
      })
    } catch {
      if (timedOut) throw new NetworkError()
      if (controller.signal.aborted) throw new RequestAbortedError()
      throw new NetworkError()
    }
    if (!res.ok) {
      const error = await parseApiError(res)
      if (timedOut) throw new NetworkError()
      if (
        error.code === 'UNAUTHORIZED' &&
        options.handleUnauthorized !== false &&
        sessionEpoch === authEpoch
      ) {
        unauthorizedHandler?.()
      }
      throw error
    }
    try {
      return (await res.json()) as T
    } catch (error) {
      if (timedOut) throw new NetworkError()
      if (controller.signal.aborted) throw new RequestAbortedError()
      throw error
    }
  } finally {
    if (timeoutId !== null) clearTimeout(timeoutId)
    pendingRequests.delete(pending)
    if (externalSignal && externalAbortListener) {
      externalSignal.removeEventListener('abort', externalAbortListener)
    }
  }
}

const CATEGORY_TIMEOUT_MS = 20000
// 注册、管理员操作等收不到回应时按网络异常处理，不让按钮一直转。
const ACTION_TIMEOUT_MS = 20000

export interface MeUser {
  username: string
  nickname: string
  role: 'admin' | 'user'
}

export interface AuthPrefs {
  theme: Theme | null
  effects: Effects | null
}

export interface ClientPrefs {
  theme: Theme
  effects: Effects
  notify: Notify
  calendar: { customTimes: string[]; customDates: Array<{ n: number; unit: 'day' | 'week' | 'month' }> }
}

export interface PrefsPatch {
  theme?: Theme
  effects?: Partial<Effects>
  notify?: Partial<Notify>
  calendar?: { customTimes?: string[]; customDates?: Array<{ n: number; unit: 'day' | 'week' | 'month' }> }
}

export interface SetupResult {
  user: MeUser
  recoveryCodes: string[]
  prefs?: AuthPrefs
}

export interface MeResult {
  user: MeUser
  prefs?: AuthPrefs
}

export interface AlertDto {
  id: string
  kind: string
  message: string
  createdAt: string
}

export interface AdminPeopleUser {
  id: string
  username: string
  role: 'admin' | 'user'
  createdAt: string
}

export interface AdminInvite {
  id: string
  createdAt: string
  expiresAt: string
  status: 'open' | 'used' | 'expired'
  usedByUsername: string | null
}

export interface AdminPeopleResult {
  users: AdminPeopleUser[]
  invites: AdminInvite[]
}

export interface CreatedInvite {
  id: string
  code: string
  createdAt: string
  expiresAt: string
}

export interface ClawbotQrResult {
  url: string
  pending: string
  expiresAt: string
}

export interface ClawbotCheckResult {
  status:
    | 'waiting'
    | 'scanned'
    | 'needCode'
    | 'wrongCode'
    | 'expired'
    | 'hello'
    | 'failed'
  pending?: string
}

export interface ClawbotHelloResult {
  status: 'waiting' | 'bound' | 'expired' | 'failed'
  pending?: string
  push?: PushStatus
}

export interface ServerchanBindResponse {
  push: PushStatus
  result: 'sent' | 'failed' | 'quota'
}

export interface PushTestResponse {
  result: 'sent' | 'failed' | 'quota' | 'paused'
  via: 'clawbot' | 'serverchan' | 'assistant' | null
  fellBack: boolean
  push: PushStatus
}

function withSignal(init: RequestInit, signal?: AbortSignal): RequestInit {
  return signal ? { ...init, signal } : init
}

function jsonInit(body: unknown, method: string): RequestInit {
  return {
    method,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  }
}

export const api = {
  setupStatus: () => apiFetch<{ needed: boolean }>('/api/setup/status'),
  setup: (body: { setupToken: string; username: string; password: string }) =>
    apiFetch<SetupResult>('/api/setup', jsonInit(body, 'POST')),
  register: (body: {
    inviteCode: string
    username: string
    password: string
  }) =>
    apiFetch<SetupResult>(
      '/api/auth/register',
      jsonInit(body, 'POST'),
      { timeoutMs: ACTION_TIMEOUT_MS },
    ),
  login: (body: { username: string; password: string }) =>
    apiFetch<MeResult>('/api/auth/login', jsonInit(body, 'POST')),
  recover: (body: {
    username: string
    recoveryCode: string
    newPassword: string
  }) => apiFetch<{ remaining: number }>('/api/auth/recover', jsonInit(body, 'POST')),
  changePassword: (body: { currentPassword: string; newPassword: string }) =>
    apiFetch<{ ok: boolean }>('/api/auth/password', jsonInit(body, 'POST')),
  recoveryCodes: () =>
    apiFetch<{ remaining: number }>('/api/auth/recovery-codes'),
  regenerateRecoveryCodes: (body: { currentPassword: string }) =>
    apiFetch<{ recoveryCodes: string[] }>(
      '/api/auth/recovery-codes',
      jsonInit(body, 'POST'),
      { abortOnSignOut: false },
    ),
  logout: () => apiFetch<{ ok: boolean }>('/api/auth/logout', { method: 'POST' }),
  me: () =>
    apiFetch<MeResult>('/api/auth/me', undefined, {
      handleUnauthorized: false,
    }),
  alerts: () =>
    apiFetch<{ alerts: AlertDto[] }>('/api/alerts', undefined, {
      handleUnauthorized: false,
    }),
  dismissAlert: (id: string) =>
    apiFetch<{ ok: boolean }>(
      `/api/alerts/${encodeURIComponent(id)}/dismiss`,
      { method: 'POST' },
      { handleUnauthorized: false },
    ),
  adminPeople: () => apiFetch<AdminPeopleResult>('/api/admin/people'),
  adminCreateInvite: () =>
    apiFetch<CreatedInvite>(
      '/api/admin/invites',
      { method: 'POST' },
      { timeoutMs: ACTION_TIMEOUT_MS },
    ),
  adminRevokeInvite: (id: string) =>
    apiFetch<{ ok: boolean }>(
      `/api/admin/invites/${encodeURIComponent(id)}`,
      { method: 'DELETE' },
      { timeoutMs: ACTION_TIMEOUT_MS },
    ),
  adminResetPassword: (id: string) =>
    apiFetch<{ username: string; recoveryCode: string }>(
      `/api/admin/users/${encodeURIComponent(id)}/reset-password`,
      { method: 'POST' },
      { timeoutMs: ACTION_TIMEOUT_MS },
    ),
  prefs: () => apiFetch<ClientPrefs>('/api/prefs'),
  patchPrefs: (body: PrefsPatch) =>
    apiFetch<ClientPrefs>('/api/prefs', jsonInit(body, 'PATCH')),
  listCategories: (options: { timeoutMs?: number } = {}) =>
    apiFetch<{ categories: CategoryDto[] }>(
      '/api/categories',
      undefined,
      { timeoutMs: options.timeoutMs ?? CATEGORY_TIMEOUT_MS },
    ),
  createCategory: (body: CategoryCreateInput) =>
    apiFetch<{ category: CategoryDto }>(
      '/api/categories',
      jsonInit(body, 'POST'),
      { timeoutMs: CATEGORY_TIMEOUT_MS },
    ),
  updateCategory: (id: string, body: CategoryPatchInput) =>
    apiFetch<{ category: CategoryDto }>(
      `/api/categories/${encodeURIComponent(id)}`,
      jsonInit(body, 'PATCH'),
      { timeoutMs: CATEGORY_TIMEOUT_MS },
    ),
  deleteCategory: (id: string) =>
    apiFetch<{ ok: true }>(
      `/api/categories/${encodeURIComponent(id)}`,
      { method: 'DELETE' },
      { timeoutMs: CATEGORY_TIMEOUT_MS },
    ),
  getPush: (options: { handleUnauthorized?: boolean } = {}) =>
    apiFetch<PushStatus>('/api/push', undefined, {
      handleUnauthorized: options.handleUnauthorized ?? true,
    }),
  startClawbotQr: (options: { signal?: AbortSignal } = {}) =>
    apiFetch<ClawbotQrResult>(
      '/api/push/clawbot/qr',
      withSignal({ method: 'POST' }, options.signal),
    ),
  checkClawbot: (
    body: ClawbotCheckBody,
    options: { signal?: AbortSignal } = {},
  ) =>
    apiFetch<ClawbotCheckResult>(
      '/api/push/clawbot/check',
      withSignal(jsonInit(body, 'POST'), options.signal),
    ),
  helloClawbot: (
    body: { pending: string },
    options: { signal?: AbortSignal } = {},
  ) =>
    apiFetch<ClawbotHelloResult>(
      '/api/push/clawbot/hello',
      withSignal(jsonInit(body, 'POST'), options.signal),
      { timeoutMs: CLAWBOT_HELLO_CLIENT_TIMEOUT_MS },
    ),
  pollClawbot: (options: { signal?: AbortSignal } = {}) =>
    apiFetch<PushStatus>(
      '/api/push/clawbot/poll',
      withSignal({ method: 'POST' }, options.signal),
    ),
  bindServerchan: (
    sendKey: string,
    options: { signal?: AbortSignal } = {},
  ) =>
    apiFetch<ServerchanBindResponse>(
      '/api/push/serverchan',
      withSignal(jsonInit({ sendKey }, 'PUT'), options.signal),
    ),
  deleteClawbot: (options: { signal?: AbortSignal } = {}) =>
    apiFetch<{ push: PushStatus }>(
      '/api/push/clawbot',
      withSignal({ method: 'DELETE' }, options.signal),
    ),
  deleteServerchan: (options: { signal?: AbortSignal } = {}) =>
    apiFetch<{ push: PushStatus }>(
      '/api/push/serverchan',
      withSignal({ method: 'DELETE' }, options.signal),
    ),
  sendTest: (
    via: PushVia,
    options: { signal?: AbortSignal } = {},
  ) =>
    apiFetch<PushTestResponse>(
      '/api/push/test',
      withSignal(jsonInit({ via }, 'POST'), options.signal),
    ),
}
