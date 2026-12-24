import { z } from 'zod'

export const USERNAME_MIN_LENGTH = 3
export const USERNAME_MAX_LENGTH = 20

/** 用户名：3–20 位小写字母、数字或下划线，统一存为小写。 */
export const usernameSchema = z
  .string()
  .min(USERNAME_MIN_LENGTH, {
    message: `用户名长度应为 ${USERNAME_MIN_LENGTH}–${USERNAME_MAX_LENGTH} 位`,
  })
  .max(USERNAME_MAX_LENGTH, {
    message: `用户名长度应为 ${USERNAME_MIN_LENGTH}–${USERNAME_MAX_LENGTH} 位`,
  })
  .regex(/^[a-z0-9_]+$/, {
    message: '用户名只能包含小写字母、数字和下划线',
  })

export type Username = z.infer<typeof usernameSchema>

/** 用户名统一去首尾空格、转小写。前后端共用，保证同一账号不因大小写/空格而分家。 */
export function normalizeUsername(raw: string): string {
  return raw.trim().toLowerCase()
}

export const ROLES = ['admin', 'user'] as const

export const roleSchema = z.enum(ROLES)

export type Role = z.infer<typeof roleSchema>
