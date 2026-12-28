// ClawBot 绑定过程中的 pending 和当前步骤：只在内存和 sessionStorage 里放这一项，
// 不放网址、不写日志。绑好、过期、解除、退出登录时删掉。
const STORAGE_KEY = 'xiaorizi:push:clawbot-pending'

export type ClawbotPendingStep =
  | 'waiting'
  | 'scanned'
  | 'code'
  | 'hello'
  | 'failed-scan'
  | 'failed-code'
  | 'failed-hello'

export interface ClawbotPendingState {
  pending: string
  step: ClawbotPendingStep
}

const STEPS: readonly ClawbotPendingStep[] = [
  'waiting',
  'scanned',
  'code',
  'hello',
  'failed-scan',
  'failed-code',
  'failed-hello',
]

let memoryPending: ClawbotPendingState | null | undefined

function isStep(value: unknown): value is ClawbotPendingStep {
  return typeof value === 'string' && STEPS.includes(value as ClawbotPendingStep)
}

function parseStored(raw: string): ClawbotPendingState | null {
  let value: unknown
  try {
    value = JSON.parse(raw)
  } catch {
    return null
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return null
  }
  const record = value as { pending?: unknown; step?: unknown }
  if (typeof record.pending !== 'string' || record.pending.length === 0) {
    return null
  }
  if (!isStep(record.step)) return null
  return { pending: record.pending, step: record.step }
}

function storage(): Storage | null {
  try {
    if (typeof window === 'undefined') return null
    return window.sessionStorage
  } catch {
    return null
  }
}

export function readClawbotPending(): ClawbotPendingState | null {
  if (memoryPending !== undefined) return memoryPending
  try {
    const raw = storage()?.getItem(STORAGE_KEY) ?? null
    if (raw === null) {
      memoryPending = null
      return null
    }
    const parsed = parseStored(raw)
    if (parsed === null) {
      // 旧格式、坏内容：当成没有，顺手删掉，正常从头来。
      memoryPending = null
      storage()?.removeItem(STORAGE_KEY)
      return null
    }
    memoryPending = parsed
    return parsed
  } catch {
    memoryPending = null
    return null
  }
}

export function writeClawbotPending(value: ClawbotPendingState): void {
  memoryPending = value
  try {
    storage()?.setItem(STORAGE_KEY, JSON.stringify(value))
  } catch {
    // 无痕模式或存储不可用时，至少保留内存里的这一份。
  }
}

export function clearClawbotPending(): void {
  memoryPending = null
  try {
    storage()?.removeItem(STORAGE_KEY)
  } catch {
    // 存储不可用时忽略。
  }
}
