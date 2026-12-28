import { afterEach, describe, expect, it, vi } from 'vitest'
import { detectInstallEnvironment } from './install.ts'

interface FakePromptEvent extends Event {
  prompt: () => Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>
}

function makePromptEvent(
  outcome: 'accepted' | 'dismissed',
  onPrompt?: () => void,
): FakePromptEvent {
  const event = new Event('beforeinstallprompt', { cancelable: true })
  return Object.assign(event, {
    prompt: async () => {
      onPrompt?.()
    },
    userChoice: Promise.resolve({ outcome, platform: 'web' }),
  }) as FakePromptEvent
}

function stubBrowser(options: {
  standalone?: boolean
  matchesStandalone?: boolean
} = {}): EventTarget {
  const fakeWindow = new EventTarget()
  Object.assign(fakeWindow, {
    matchMedia: (query: string) => ({
      matches:
        query === '(display-mode: standalone)'
          ? options.matchesStandalone === true
          : false,
      media: query,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }),
  })
  vi.stubGlobal('window', fakeWindow)
  vi.stubGlobal('navigator', {
    userAgent:
      'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 Chrome/124.0 Mobile Safari/537.36',
    platform: 'Linux armv81',
    maxTouchPoints: 5,
    standalone: options.standalone === true,
  })
  return fakeWindow
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.resetModules()
})

describe('判断设备类型', () => {
  it('安卓、iPhone、iPad、电脑和微信里', () => {
    expect(
      detectInstallEnvironment({
        userAgent:
          'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 Chrome/124.0 Mobile Safari/537.36',
        platform: 'Linux armv81',
        maxTouchPoints: 5,
      }),
    ).toBe('android')
    expect(
      detectInstallEnvironment({
        userAgent:
          'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1',
        platform: 'iPhone',
        maxTouchPoints: 5,
      }),
    ).toBe('iphone')
    expect(
      detectInstallEnvironment({
        userAgent:
          'Mozilla/5.0 (iPad; CPU OS 17_4 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1',
        platform: 'iPad',
        maxTouchPoints: 5,
      }),
    ).toBe('iphone')
    expect(
      detectInstallEnvironment({
        userAgent:
          'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Safari/604.1',
        platform: 'MacIntel',
        maxTouchPoints: 5,
      }),
    ).toBe('iphone')
    expect(
      detectInstallEnvironment({
        userAgent:
          'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Safari/604.1',
        platform: 'MacIntel',
        maxTouchPoints: 0,
      }),
    ).toBe('desktop')
    expect(
      detectInstallEnvironment({
        userAgent:
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124.0 Safari/537.36',
        platform: 'Win32',
        maxTouchPoints: 0,
      }),
    ).toBe('desktop')
    expect(
      detectInstallEnvironment({
        userAgent:
          'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 Mobile Safari/537.36 MicroMessenger/8.0.50',
        platform: 'Linux armv81',
        maxTouchPoints: 5,
      }),
    ).toBe('wechat')
    expect(
      detectInstallEnvironment({
        userAgent:
          'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 MicroMessenger/8.0.50',
        platform: 'iPhone',
        maxTouchPoints: 5,
      }),
    ).toBe('wechat')
  })
})

describe('安装事件状态仓库', () => {
  it('接住 beforeinstallprompt，一个事件只弹一次，接受和取消分别返回', async () => {
    vi.resetModules()
    const fakeWindow = stubBrowser()
    const install = await import('./install.ts')
    install.initInstall()

    const changes: number[] = []
    const unsubscribe = install.subscribeInstall(() => {
      changes.push(install.getInstallState().canPrompt ? 1 : 0)
    })
    expect(install.getInstallState()).toEqual({
      canPrompt: false,
      standalone: false,
      environment: 'android',
      installed: false,
    })

    let promptCalls = 0
    const first = makePromptEvent('accepted', () => {
      promptCalls += 1
    })
    fakeWindow.dispatchEvent(first)
    expect(first.defaultPrevented).toBe(true)
    expect(install.canPromptInstall()).toBe(true)
    expect(changes).toEqual([1])

    await expect(install.promptInstall()).resolves.toBe('accepted')
    expect(promptCalls).toBe(1)
    expect(install.canPromptInstall()).toBe(false)
    await expect(install.promptInstall()).resolves.toBe('unavailable')
    expect(promptCalls).toBe(1)

    const second = makePromptEvent('dismissed', () => {
      promptCalls += 1
    })
    fakeWindow.dispatchEvent(second)
    await expect(install.promptInstall()).resolves.toBe('dismissed')
    expect(promptCalls).toBe(2)
    expect(install.canPromptInstall()).toBe(false)
    unsubscribe()
    install.resetInstallForTest()
  })

  it('appinstalled 和独立窗口会更新并通知', async () => {
    vi.resetModules()
    const fakeWindow = stubBrowser({ matchesStandalone: true })
    const install = await import('./install.ts')
    install.initInstall()
    expect(install.isStandalone()).toBe(true)
    expect(install.getInstallEnvironment()).toBe('android')

    const seen: boolean[] = []
    install.subscribeInstall(() => {
      seen.push(install.getInstallState().installed)
    })
    fakeWindow.dispatchEvent(new Event('appinstalled'))
    expect(install.getInstallState().installed).toBe(true)
    expect(seen).toEqual([true])
  })

  it('iOS 独立窗口看 navigator.standalone', async () => {
    vi.resetModules()
    stubBrowser({ standalone: true })
    const install = await import('./install.ts')
    install.initInstall()
    expect(install.isStandalone()).toBe(true)
  })
})
