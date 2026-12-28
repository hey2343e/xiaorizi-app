// service worker 只在正式打包里注册，而且等页面加载完再注册。
// 不用插件自带的注册脚本：它在别的标签页收到 controlling 事件时也会整页刷新。
import { shouldCheckForUpdate } from './update.ts'

export interface PwaUpdateHandle {
  /** 只通知当前这个标签页的等待中 worker 接管；别的标签页不会刷新。 */
  apply: () => void
}

type UpdateListener = (update: PwaUpdateHandle) => void

const SW_URL = '/sw.js'
const SW_SCOPE = '/'
const PREV_ASSET_CACHE = 'xiaorizi-prev-assets'
// 临时缓存名字不能以预存缓存前缀开头，也不能和备份缓存同名，
// 免得被当成预存或备份读。
const PREV_ASSET_TEMP_CACHE = `${PREV_ASSET_CACHE}-tmp`
const PRECACHE_CACHE_PREFIX = 'workbox-precache-'
const ASSET_PATH_PATTERN = /^\/assets\/.*\.(?:js|css)$/i

const listeners = new Set<UpdateListener>()
let started = false
let registration: ServiceWorkerRegistration | null = null
let lastCheckedAt = 0
let lastNotifiedWorker: ServiceWorker | null = null
let reloadRequested = false
let controllerChangeCount = 0

function isUsableAssetResponse(response: Response): boolean {
  const type = (response.headers.get('content-type') ?? '').toLowerCase()
  return !type.includes('text/html') && !type.includes('application/xhtml+xml')
}

/**
 * 新版接管前，把当前版本预存里的 JS、CSS 抄到单独的缓存里。
 * 先整份写进临时缓存，写成了再换掉旧备份；换的时候先写新条目，
 * 再删旧版本留下的条目，备份缓存全程不删，不会出现两份都没有的时刻。
 * 中途失败就删掉临时缓存，旧备份原样留着。
 */
async function copyPrecacheAssetsToBackup(): Promise<void> {
  try {
    if (!('caches' in window)) return
    // 上次没删掉的临时缓存，这次先清掉。
    await caches.delete(PREV_ASSET_TEMP_CACHE)
    const names = (await caches.keys()).filter((name) =>
      name.startsWith(PRECACHE_CACHE_PREFIX),
    )
    const entries = new Map<string, Response>()
    for (const name of names) {
      const cache = await caches.open(name)
      for (const request of await cache.keys()) {
        const url = new URL(request.url)
        if (url.origin !== window.location.origin) continue
        if (!ASSET_PATH_PATTERN.test(url.pathname)) continue
        const response = await cache.match(request)
        if (!response || !isUsableAssetResponse(response)) continue
        entries.set(url.pathname, response)
      }
    }
    if (entries.size === 0) return

    const temp = await caches.open(PREV_ASSET_TEMP_CACHE)
    try {
      for (const [pathname, response] of entries) {
        const key = new URL(pathname, window.location.origin).href
        await temp.put(new Request(key), response.clone())
      }
    } catch {
      await caches.delete(PREV_ASSET_TEMP_CACHE)
      return
    }

    const backup = await caches.open(PREV_ASSET_CACHE)
    const nextKeys = new Set<string>()
    const previous = new Map<string, Response>()
    for (const request of await backup.keys()) {
      const response = await backup.match(request)
      if (response) previous.set(request.url, response)
    }
    try {
      for (const pathname of entries.keys()) {
        const key = new URL(pathname, window.location.origin).href
        nextKeys.add(key)
        const stored = await temp.match(key)
        if (!stored) throw new Error('临时备份里少了资源')
        await backup.put(new Request(key), stored)
      }
      // 新条目都写全了，再删掉旧备份里这一版没有的条目。
      for (const request of await backup.keys()) {
        if (!nextKeys.has(request.url)) await backup.delete(request)
      }
    } catch {
      // 换备份中途失败：退掉新写的条目、把旧备份原样放回去，再删临时缓存。
      try {
        for (const request of await backup.keys()) {
          if (!previous.has(request.url)) await backup.delete(request)
        }
        for (const [url, response] of previous) {
          await backup.put(new Request(url), response.clone())
        }
      } catch {
        // 恢复旧备份也失败时不阻塞刷新。
      }
      await caches.delete(PREV_ASSET_TEMP_CACHE)
      return
    }
    try {
      await caches.delete(PREV_ASSET_TEMP_CACHE)
    } catch {
      // 临时缓存删不掉时下次更新开头会再清。
    }
  } catch {
    // 抄旧资源失败时仍然继续刷新，不让页面卡在旧版。
    try {
      await caches.delete(PREV_ASSET_TEMP_CACHE)
    } catch {
      // 临时缓存删不掉时下次更新会再清。
    }
  }
}

function notifyUpdate(worker: ServiceWorker | null): void {
  if (!worker || worker === lastNotifiedWorker) return
  lastNotifiedWorker = worker
  const controllerChangesAtNotify = controllerChangeCount
  let applied = false
  const handle: PwaUpdateHandle = {
    apply() {
      if (applied) return
      applied = true
      // 别的标签页已经让新版接管了：旧提示已经过期，直接刷新本页，
      // 不用再等新 worker 响应 SKIP_WAITING 的 5 秒兜底。
      if (
        controllerChangeCount !== controllerChangesAtNotify ||
        worker.state === 'activated'
      ) {
        window.location.reload()
        return
      }
      void (async () => {
        // 先把旧版文件抄好，再让新版接管。
        await copyPrecacheAssetsToBackup()
        if (
          controllerChangeCount !== controllerChangesAtNotify ||
          worker.state === 'activated'
        ) {
          window.location.reload()
          return
        }
        reloadRequested = true
        try {
          worker.postMessage({ type: 'SKIP_WAITING' })
        } catch {
          // 消息发不出去时，页面里的 5 秒兜底会直接刷新。
        }
      })()
    },
  }
  for (const listener of listeners) listener(handle)
}

function handleControllerChange(): void {
  controllerChangeCount += 1
  if (!reloadRequested) return
  reloadRequested = false
  window.location.reload()
}

function watchInstalling(reg: ServiceWorkerRegistration): void {
  const installing = reg.installing
  if (!installing) return
  installing.addEventListener('statechange', () => {
    if (installing.state !== 'installed') return
    // 第一次安装没有旧版本，不提示；只有已经由旧版本控制时才提示更新。
    if (!navigator.serviceWorker.controller) return
    notifyUpdate(reg.waiting ?? installing)
  })
}

async function registerServiceWorker(): Promise<void> {
  try {
    const reg = await navigator.serviceWorker.register(SW_URL, {
      scope: SW_SCOPE,
    })
    registration = reg
    lastCheckedAt = Date.now()
    navigator.serviceWorker.addEventListener(
      'controllerchange',
      handleControllerChange,
    )
    reg.addEventListener('updatefound', () => {
      watchInstalling(reg)
    })
    // 打开页面时已经有一个等待中的新版本。
    if (reg.waiting && navigator.serviceWorker.controller) {
      notifyUpdate(reg.waiting)
    }
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState !== 'visible') return
      if (!registration) return
      const now = Date.now()
      if (!shouldCheckForUpdate(lastCheckedAt, now)) return
      lastCheckedAt = now
      void registration.update().catch(() => {
        // 查新版本失败不报错，等下一次从后台回来再试。
      })
    })
  } catch {
    // 注册失败不影响页面正常使用。
  }
}

function start(): void {
  if (started) return
  started = true
  if (!import.meta.env.PROD) return
  if (!('serviceWorker' in navigator)) return
  const run = (): void => {
    void registerServiceWorker()
  }
  if (document.readyState === 'complete') {
    run()
    return
  }
  window.addEventListener('load', run, { once: true })
}

export function subscribePwaUpdates(listener: UpdateListener): () => void {
  listeners.add(listener)
  start()
  return () => {
    listeners.delete(listener)
  }
}
