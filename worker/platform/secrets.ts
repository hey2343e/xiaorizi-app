// 唯一允许读取 SESSION_PEPPER、SETUP_TOKEN 的地方。
// 其余代码只能通过这里拿密钥；ESLint 的 platform-boundary 会拦住别处的
// env.SESSION_PEPPER / env.SETUP_TOKEN（含解构、变量键等写法）。

export const SESSION_PEPPER_MIN_LENGTH = 32
export const SETUP_TOKEN_MIN_LENGTH = 16

/** SESSION_PEPPER：会话令牌与恢复码的哈希附加值。缺省或过短返回 null。 */
export function getSessionPepper(
  env: Pick<Env, 'SESSION_PEPPER'>,
): string | null {
  const value = env.SESSION_PEPPER
  if (!value || value.length < SESSION_PEPPER_MIN_LENGTH) return null
  return value
}

/** SETUP_TOKEN：初始化口令。缺省或过短返回 null。 */
export function getSetupToken(env: Pick<Env, 'SETUP_TOKEN'>): string | null {
  const value = env.SETUP_TOKEN
  if (!value || value.length < SETUP_TOKEN_MIN_LENGTH) return null
  return value
}
