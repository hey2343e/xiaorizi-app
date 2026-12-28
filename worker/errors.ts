// 统一 API 错误。所有错误响应的格式为 { error: { code, message, ...extra } }。

export const ERROR_CODES = {
  NOT_CONFIGURED: 'NOT_CONFIGURED',
  SETUP_NOT_CONFIGURED: 'SETUP_NOT_CONFIGURED',
  SETUP_CLOSED: 'SETUP_CLOSED',
  SETUP_TOKEN_INVALID: 'SETUP_TOKEN_INVALID',
  USERNAME_TAKEN: 'USERNAME_TAKEN',
  INVALID_INVITE: 'INVALID_INVITE',
  INVITE_EXPIRED: 'INVITE_EXPIRED',
  INVITE_USED: 'INVITE_USED',
  INVALID_INPUT: 'INVALID_INPUT',
  INVALID_USERNAME: 'INVALID_USERNAME',
  INVALID_PASSWORD: 'INVALID_PASSWORD',
  INVALID_CREDENTIALS: 'INVALID_CREDENTIALS',
  INVALID_RECOVERY: 'INVALID_RECOVERY',
  WRONG_PASSWORD: 'WRONG_PASSWORD',
  SAME_PASSWORD: 'SAME_PASSWORD',
  LOCKED: 'LOCKED',
  FORBIDDEN: 'FORBIDDEN',
  NOT_FOUND: 'NOT_FOUND',
  BODY_TOO_LARGE: 'BODY_TOO_LARGE',
  INVALID_ORIGIN: 'INVALID_ORIGIN',
  INVALID_CONTENT_TYPE: 'INVALID_CONTENT_TYPE',
  INTERNAL: 'INTERNAL',
} as const

export class ApiError extends Error {
  readonly status: number
  readonly code: string
  readonly extra?: Record<string, unknown>

  constructor(
    status: number,
    code: string,
    message: string,
    extra?: Record<string, unknown>,
  ) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.code = code
    this.extra = extra
  }
}

export function apiErrorBody(
  code: string,
  message: string,
  extra?: Record<string, unknown>,
): { error: { code: string; message: string } & Record<string, unknown> } {
  return { error: { code, message, ...extra } }
}
