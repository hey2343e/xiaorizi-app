// ClawBot 绑定过程中的 pending：只在内存和 sessionStorage 里放这一项，
// 不放网址、不写日志。绑好、过期、解除、退出登录时删掉。
const STORAGE_KEY = 'xiaorizi:push:clawbot-pending'

let memoryPending: string | null = null

function storage(): Storage | null {
  try {
    if (typeof window === 'undefined') return null
    return window.sessionStorage
  } catch {
    return null
  }
}

export function readClawbotPending(): string | null {
  if (memoryPending !== null) return memoryPending
  try {
    const value = storage()?.getItem(STORAGE_KEY) ?? null
    memoryPending = value
    return value
  } catch {
    return null
  }
}

export function writeClawbotPending(pending: string): void {
  memoryPending = pending
  try {
    storage()?.setItem(STORAGE_KEY, pending)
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
