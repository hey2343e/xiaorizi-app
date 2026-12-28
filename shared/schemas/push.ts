// 微信推送接口的入参校验和共用类型（docs/02 第 8.5 节、docs/04 push_channels）。
// 这里只放前后端共用的形状；服务器内部状态和密文格式不放进共享层。
import { z } from 'zod'

export const PUSH_PROVIDER_VALUES = ['clawbot', 'serverchan'] as const
export const pushProviderSchema = z.enum(PUSH_PROVIDER_VALUES)
export type PushProvider = z.infer<typeof pushProviderSchema>

export const PUSH_VIA_VALUES = ['auto', 'clawbot', 'serverchan', 'assistant'] as const
export const pushViaSchema = z.enum(PUSH_VIA_VALUES)
export type PushVia = z.infer<typeof pushViaSchema>

export const PUSH_LOG_KIND_VALUES = [
  'summary',
  'deadline',
  'event',
  'course',
  'habit',
  'period',
  'backup',
  'holiday',
  'alert',
  'security',
  'test',
] as const
export const pushLogKindSchema = z.enum(PUSH_LOG_KIND_VALUES)
export type PushLogKind = z.infer<typeof pushLogKindSchema>

export const pushChannelStateSchema = z.enum(['ok', 'paused', 'broken'])
export type PushChannelState = z.infer<typeof pushChannelStateSchema>

export const clawbotStatusStateSchema = z.enum([
  'none',
  'ok',
  'paused',
  'broken',
])
export type ClawbotStatusState = z.infer<typeof clawbotStatusStateSchema>

export const serverchanStatusStateSchema = z.enum(['none', 'ok', 'broken'])
export type ServerchanStatusState = z.infer<typeof serverchanStatusStateSchema>

export const assistantStatusStateSchema = z.enum(['ok', 'paused', 'failed'])
export type AssistantStatusState = z.infer<typeof assistantStatusStateSchema>

export const clawbotCheckBodySchema = z
  .object({
    pending: z.string().min(1),
    code: z.string().optional(),
  })
  .strict()
export type ClawbotCheckBody = z.infer<typeof clawbotCheckBodySchema>

export const pushPendingBodySchema = z
  .object({
    pending: z.string().min(1),
  })
  .strict()
export type PushPendingBody = z.infer<typeof pushPendingBodySchema>

export const serverchanBindBodySchema = z
  .object({
    sendKey: z.string().optional().default(''),
  })
  .strict()
export type ServerchanBindBody = z.infer<typeof serverchanBindBodySchema>

export const pushTestBodySchema = z
  .object({
    via: pushViaSchema,
  })
  .strict()
export type PushTestBody = z.infer<typeof pushTestBodySchema>

// push_log.items 的形状：新的是 { keys, tried }，旧数据里可能是空数组 []。
export const pushLogTriedSchema = z
  .object({
    via: z.string(),
    result: z.string(),
  })
  .strict()
export type PushLogTried = z.infer<typeof pushLogTriedSchema>

export const pushLogItemsSchema = z
  .object({
    keys: z.array(z.string()),
    tried: z.array(pushLogTriedSchema),
    // 这次说话以后「几条没回」那句已经说过了（只在新记录里有，旧数据没有这一项）。
    tenSaid: z.boolean().optional(),
  })
  .strict()
export type PushLogItems = z.infer<typeof pushLogItemsSchema>

export interface ClawbotPushStatus {
  state: ClawbotStatusState
  boundAt: string | null
  lastSpokeAt: string | null
  remaining: number
}

export interface ServerchanPushStatus {
  state: ServerchanStatusState
  boundAt: string | null
  last4: string | null
}

export interface AssistantPushStatus {
  state: AssistantStatusState
}

export interface PushStatus {
  ready: boolean
  clawbot: ClawbotPushStatus
  serverchan: ServerchanPushStatus
  /** 只有配好微信助理密钥的管理员账号才有这一项。 */
  assistant?: AssistantPushStatus
}

export const CLAWBOT_PENDING_QR_TTL_MS = 5 * 60 * 1000
export const CLAWBOT_PENDING_HELLO_TTL_MS = 30 * 60 * 1000
// 绑定「差一句话」和收消息时，微信服务器大约 35 秒才回空结果和新进度，这里等够 38 秒。
export const CLAWBOT_WAIT_MAX_MS = 38_000
// 手机端等服务器的上限要比服务器那条 38 秒再长一点，避免先被手机掐断。
export const CLAWBOT_HELLO_CLIENT_TIMEOUT_MS = 45_000
// 「停了」页面每 5 秒收一次，单次等待和原来一样，不跟着绑定变长。
export const CLAWBOT_POLL_WAIT_MAX_MS = 12_000
export const PUSH_TEST_TEXT = '【小日子】这是一条测试，看到就说明能收到提醒'
export const SERVERCHAN_BAD_KEY_MESSAGE = '这个 SendKey 不对，回去重新复制一遍'

// 自定的短错误词：只用于 push_log.error 和 push_channels.last_error。
export const PUSH_ERROR_WORDS = {
  banned: 'banned',
  paused: 'paused',
  needRebind: 'needRebind',
  unconfirmed: 'unconfirmed',
  failed: 'failed',
  quota: 'quota',
  limited: 'limited',
  badKey: 'badKey',
  noChannel: 'noChannel',
  broken: 'broken',
  decrypt: 'decrypt',
} as const
