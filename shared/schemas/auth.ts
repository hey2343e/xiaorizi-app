import { z } from 'zod'
import { usernameSchema } from './user.ts'

export const PASSWORD_MIN_LENGTH = 10
export const PASSWORD_MAX_LENGTH = 128

/** 密码长度按 Unicode 字符数（码点）计算。 */
export function passwordCodePointLength(password: string): number {
  return Array.from(password).length
}

/** 新密码 10–128 个字符（按 Unicode 字符数），不去空格。 */
export const passwordSchema = z
  .string()
  .refine(
    (value) => passwordCodePointLength(value) >= PASSWORD_MIN_LENGTH,
    { message: `密码至少 ${PASSWORD_MIN_LENGTH} 个字符` },
  )
  .refine(
    (value) => passwordCodePointLength(value) <= PASSWORD_MAX_LENGTH,
    { message: `密码最多 ${PASSWORD_MAX_LENGTH} 个字符` },
  )

/** 第一次设置：口令、用户名、密码。用户名/密码在此只做非空，随后规范化再细校。 */
export const setupBodySchema = z
  .object({
    setupToken: z.string().min(1, { message: '请输入初始化口令' }),
    username: z.string().min(1, { message: '请输入用户名' }),
    password: z.string().min(1, { message: '请输入密码' }),
  })
  .strict()

/** 登录：字段必须是字符串，其余在服务端按业务规则处理（空/格式不对 → 401，避免泄露账号）。 */
export const loginBodySchema = z
  .object({
    username: z.string(),
    password: z.string(),
  })
  .strict()

/**
 * 邀请码注册。多带的字段一律不理（不加 strict）；用户名、密码的格式在服务端
 * 先校验，邀请码内容的规范化与核对在计数之后。
 */
export const registerBodySchema = z.object({
  inviteCode: z.string(),
  username: z.string(),
  password: z.string(),
})

export type SetupBody = z.infer<typeof setupBodySchema>
export type LoginBody = z.infer<typeof loginBodySchema>
export type RegisterBody = z.infer<typeof registerBodySchema>

/** 用恢复码重设密码。字段只检查类型，具体规则在服务端按业务处理。 */
export const recoverBodySchema = z
  .object({
    username: z.string(),
    recoveryCode: z.string(),
    newPassword: z.string(),
  })
  .strict()

/** 已登录修改密码。 */
export const changePasswordBodySchema = z
  .object({
    currentPassword: z.string(),
    newPassword: z.string(),
  })
  .strict()

/** 重新生成恢复码前核对当前密码。 */
export const regenerateRecoveryCodesBodySchema = z
  .object({
    currentPassword: z.string(),
  })
  .strict()

export type RecoverBody = z.infer<typeof recoverBodySchema>
export type ChangePasswordBody = z.infer<typeof changePasswordBodySchema>
export type RegenerateRecoveryCodesBody = z.infer<
  typeof regenerateRecoveryCodesBodySchema
>

export { usernameSchema }
