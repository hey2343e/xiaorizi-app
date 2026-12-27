// 判断 ClawBot 现在还能不能发消息（纯函数，不碰数据库）。
// 规则：用户说一句，之后最多发 10 条；离上次说话超过 20 小时提醒快到了；
// 满 24 小时、10 条用完、或上次返回 paused 后还没再说话，就暂停发送。

const MS_PER_MINUTE = 60 * 1000
const MS_PER_HOUR = 60 * MS_PER_MINUTE

// 所有限制数字集中在这里，后面任务不要另写一套。
export const CLAWBOT_WINDOW = {
  maxSendsPerHello: 10,
  nearLimitRemaining: 2,
  nearLimitMs: 20 * MS_PER_HOUR,
  pauseAfterMs: 24 * MS_PER_HOUR,
  // 微信时间和我们的时间允许差这么多，差以内的当成同一刻。
  clockToleranceMs: 5 * MS_PER_MINUTE,
} as const

export type ClawbotLastSendResult =
  | 'sent'
  | 'paused'
  | 'needRebind'
  | 'unconfirmed'
  | 'failed'
  | null

export interface ClawbotWindowInput {
  /** 绑定时间（毫秒时间戳） */
  boundAt: number
  /** 最后一次说话的时间；没说过话是 null */
  lastSpokeAt: number | null
  /** 最近一次说话之后已经发了几条 */
  sentSinceSpoke: number
  /** 上次发送的结果 */
  lastSendResult: ClawbotLastSendResult
  /** 现在（毫秒时间戳） */
  now: number
  /**
   * 上次发送的时间（可选）。用来判断上次 paused 之后用户有没有再说过话；
   * 不传时把 paused 视为还没恢复，宁可先暂停也不误发。
   */
  lastSendAt?: number | null
}

export type ClawbotWindowResult =
  | { status: 'needHello' }
  | { status: 'needRebind' }
  | {
      status: 'paused'
      reason: 'clock' | 'limit' | 'inactive' | 'previousPaused'
    }
  | {
      status: 'nearLimit'
      remaining: number
      reason: 'limit' | 'time' | 'both'
    }
  | { status: 'ok'; remaining: number }

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

export function getClawbotWindow(
  input: ClawbotWindowInput,
): ClawbotWindowResult {
  if (input.lastSendResult === 'needRebind') {
    return { status: 'needRebind' }
  }

  const now = input.now
  const boundAt = input.boundAt
  const lastSpokeAt = input.lastSpokeAt

  // 时间倒着走：不计算负数，也不放行。now 和 boundAt 都是我们的时间，
  // 它们之间没有钟差，照旧要求 now 不早于 boundAt。
  if (
    !isFiniteNumber(now) ||
    !isFiniteNumber(boundAt) ||
    now < boundAt
  ) {
    return { status: 'paused', reason: 'clock' }
  }

  // 微信的时间比我们快很多（将来超过容差）：当作时间不对，不放行。
  if (
    isFiniteNumber(lastSpokeAt) &&
    lastSpokeAt > now + CLAWBOT_WINDOW.clockToleranceMs
  ) {
    return { status: 'paused', reason: 'clock' }
  }

  if (
    lastSpokeAt === null ||
    lastSpokeAt === undefined ||
    !isFiniteNumber(lastSpokeAt) ||
    lastSpokeAt < boundAt - CLAWBOT_WINDOW.clockToleranceMs
  ) {
    return { status: 'needHello' }
  }

  // 容差内的钟差当成同一刻：将来的当作现在，比绑定早一点的当作绑定那一刻。
  const effectiveSpokeAt = Math.min(now, Math.max(boundAt, lastSpokeAt))

  const rawSent = isFiniteNumber(input.sentSinceSpoke)
    ? Math.trunc(input.sentSinceSpoke)
    : CLAWBOT_WINDOW.maxSendsPerHello
  const sent = Math.max(
    0,
    Math.min(rawSent, CLAWBOT_WINDOW.maxSendsPerHello),
  )
  const remaining = CLAWBOT_WINDOW.maxSendsPerHello - sent
  const elapsedMs = Math.max(0, now - effectiveSpokeAt)

  if (remaining === 0) {
    return { status: 'paused', reason: 'limit' }
  }

  if (input.lastSendResult === 'paused') {
    // 这里不加钟差容差：只要最后一次说话晚于上次发送，就算再说过话。
    // 真的仍然停了也没关系，下次发送会再变回 paused。
    const spokenAfterPause =
      isFiniteNumber(input.lastSendAt) && lastSpokeAt > input.lastSendAt
    if (!spokenAfterPause) {
      return { status: 'paused', reason: 'previousPaused' }
    }
  }

  if (elapsedMs >= CLAWBOT_WINDOW.pauseAfterMs) {
    return { status: 'paused', reason: 'inactive' }
  }

  const limitNear = remaining <= CLAWBOT_WINDOW.nearLimitRemaining
  const timeNear = elapsedMs > CLAWBOT_WINDOW.nearLimitMs
  if (limitNear || timeNear) {
    return {
      status: 'nearLimit',
      remaining,
      reason:
        limitNear && timeNear ? 'both' : limitNear ? 'limit' : 'time',
    }
  }

  return { status: 'ok', remaining }
}
