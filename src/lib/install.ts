// 添加到桌面的状态仓库：给第 2 份的页面和卡片用，这里不显示任何东西。
// 用 useSyncExternalStore 接；getInstallState 返回同一个快照对象，状态变了才换新的。

export type InstallEnvironment = 'android' | 'iphone' | 'desktop' | 'wechat'
export type InstallPromptOutcome = 'accepted' | 'dismissed' | 'unavailable'

export interface InstallState {
  /** 现在能不能弹浏览器自己的安装框 */
  canPrompt: boolean
  /** 是不是已经从桌面独立窗口打开 */
  standalone: boolean
  /** 安卓 / iPhone（含装成电脑的 iPad）/ 电脑 / 微信里 */
  environment: InstallEnvironment
  /** 浏览器说过已经装好了 */
  installed: boolean
}

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>
}

interface InstallEventInput {
  userAgent: string
  platform?: string
  maxTouchPoints?: number
}

/** 纯判断：微信优先；iPad 装成电脑时 UA 像 Macintosh，按 iPhone 那一类算。 */
export function detectInstallEnvironment(input: InstallEventInput): InstallEnvironment {
  const ua = input.userAgent
  if (/MicroMessenger/i.test(ua)) return 'wechat'
  const isIpadDesktopMode =
    /Macintosh/i.test(ua) && (input.maxTouchPoints ?? 0) > 1
  const isIpadPlatform =
    input.platform === 'MacIntel' && (input.maxTouchPoints ?? 0) > 1
  if (/iPad|iPhone|iPod/i.test(ua) || isIpadDesktopMode || isIpadPlatform) {
    return 'iphone'
  }
  if (/Android/i.test(ua)) return 'android'
  return 'desktop'
}

function detectStandalone(): boolean {
  if (typeof window === 'undefined') return false
  try {
    if (
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(display-mode: standalone)').matches
    ) {
      return true
    }
  } catch {
    // matchMedia 不可用时继续看 iOS 的 navigator.standalone。
  }
  return (
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  )
}

function detectEnvironment(): InstallEnvironment {
  if (typeof navigator === 'undefined') return 'desktop'
  return detectInstallEnvironment({
    userAgent: navigator.userAgent ?? '',
    platform: navigator.platform,
    maxTouchPoints: navigator.maxTouchPoints,
  })
}

let deferredPrompt: BeforeInstallPromptEvent | null = null
let installed = false
let listenersAttached = false
const listeners = new Set<() => void>()
let snapshot: InstallState | null = null
let mediaQuery: MediaQueryList | null = null

function computeSnapshot(): InstallState {
  return {
    canPrompt: deferredPrompt !== null,
    standalone: detectStandalone(),
    environment: detectEnvironment(),
    installed,
  }
}

function emit(): void {
  snapshot = computeSnapshot()
  for (const listener of listeners) listener()
}

function onBeforeInstallPrompt(event: Event): void {
  // 先拦下来，等用户在页面上点「添加到桌面」时再由我们弹。
  event.preventDefault()
  deferredPrompt = event as BeforeInstallPromptEvent
  installed = false
  emit()
}

function onAppInstalled(): void {
  deferredPrompt = null
  installed = true
  emit()
}

function onDisplayModeChange(): void {
  emit()
}

/** 在 main.tsx 最早处调用，接住浏览器最早发出的安装事件。 */
export function initInstall(): void {
  if (listenersAttached) return
  if (typeof window === 'undefined') return
  listenersAttached = true
  window.addEventListener('beforeinstallprompt', onBeforeInstallPrompt)
  window.addEventListener('appinstalled', onAppInstalled)
  try {
    if (typeof window.matchMedia === 'function') {
      mediaQuery = window.matchMedia('(display-mode: standalone)')
      mediaQuery.addEventListener?.('change', onDisplayModeChange)
    }
  } catch {
    mediaQuery = null
  }
  snapshot = computeSnapshot()
}

export function getInstallState(): InstallState {
  if (snapshot === null) snapshot = computeSnapshot()
  return snapshot
}

export function getServerInstallState(): InstallState {
  return {
    canPrompt: false,
    standalone: false,
    environment: 'desktop',
    installed: false,
  }
}

export function subscribeInstall(listener: () => void): () => void {
  initInstall()
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function canPromptInstall(): boolean {
  return getInstallState().canPrompt
}

export function isStandalone(): boolean {
  return getInstallState().standalone
}

export function getInstallEnvironment(): InstallEnvironment {
  return getInstallState().environment
}

/** 弹出浏览器的安装框。一个事件只能用一次，用掉就清掉。 */
export async function promptInstall(): Promise<InstallPromptOutcome> {
  const event = deferredPrompt
  if (!event) return 'unavailable'
  deferredPrompt = null
  emit()
  try {
    await event.prompt()
    const choice = await event.userChoice
    if (choice.outcome === 'accepted') {
      emit()
      return 'accepted'
    }
    emit()
    return 'dismissed'
  } catch {
    emit()
    return 'unavailable'
  }
}

/** 测试清理用：把模块状态恢复到初始。 */
export function resetInstallForTest(): void {
  deferredPrompt = null
  installed = false
  snapshot = null
  if (typeof window !== 'undefined') {
    window.removeEventListener('beforeinstallprompt', onBeforeInstallPrompt)
    window.removeEventListener('appinstalled', onAppInstalled)
    mediaQuery?.removeEventListener?.('change', onDisplayModeChange)
  }
  mediaQuery = null
  listenersAttached = false
  listeners.clear()
}
