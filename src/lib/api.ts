// 同源 fetch 接口客户端：统一解析 { error: { code, message } }，
// 断网（NetworkError）和服务器错误（ApiError）能区分。
import type { Effects, Notify, Theme } from '../../shared/schemas/index.ts'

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

export interface ApiErrorBody {
  error?: {
    code?: string
    message?: string
    retryAfterSeconds?: number
  }
}

type UnauthorizedHandler = () => void

let unauthorizedHandler: UnauthorizedHandler | null = null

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

export async function apiFetch<T>(
  path: string,
  init?: RequestInit,
  options: { handleUnauthorized?: boolean } = {},
): Promise<T> {
  let res: Response
  try {
    res = await fetch(path, { credentials: 'same-origin', ...init })
  } catch {
    throw new NetworkError()
  }
  if (!res.ok) {
    const error = await parseApiError(res)
    if (error.code === 'UNAUTHORIZED' && options.handleUnauthorized !== false) {
      unauthorizedHandler?.()
    }
    throw error
  }
  return (await res.json()) as T
}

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
  calendar: { customTimes: string[] }
}

export interface PrefsPatch {
  theme?: Theme
  effects?: Partial<Effects>
  notify?: Partial<Notify>
  calendar?: { customTimes: string[] }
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
    ),
  logout: () => apiFetch<{ ok: boolean }>('/api/auth/logout', { method: 'POST' }),
  me: () =>
    apiFetch<MeResult>('/api/auth/me', undefined, {
      handleUnauthorized: false,
    }),
  prefs: () => apiFetch<ClientPrefs>('/api/prefs'),
  patchPrefs: (body: PrefsPatch) =>
    apiFetch<ClientPrefs>('/api/prefs', jsonInit(body, 'PATCH')),
}
