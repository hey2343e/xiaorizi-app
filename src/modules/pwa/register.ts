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
// 临时缓存统一用这个前缀：既不等于备份缓存，也不以预存缓存前缀开头，
// 不会被当成备份或预存来读。有锁时沿用固定名字，没有锁时每次用不同名字。
const PREV_ASSET_TEMP_PREFIX = `${PREV_ASSET_CACHE}-tmp`
const PREV_ASSET_TEMP_CACHE = PREV_ASSET_TEMP_PREFIX
const PREV_ASSET_LOCK_NAME = 'xiaorizi-prev-assets-backup'
const PRECACHE_CACHE_PREFIX = 'workbox-precache-'
const ASSET_PATH_PATTERN = /^\/assets\/.*\.(?:js|css)$/i
const NO_LOCK_TEMP_MAX_AGE_MS = 5 * 60_000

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

async function collectPrecacheEntries(): Promise<Map<string, Response>> {
  const entries = new Map<string, Response>()
  if (!('caches' in window)) return entries
  const names = (await caches.keys()).filter((name) =>
    name.startsWith(PRECACHE_CACHE_PREFIX),
  )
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
  return entries
}

async function deleteCacheQuietly(name: string): Promise<void> {
  try {
    await caches.delete(name)
  } catch {
    // 删不掉时下次备份开头还会再清。
  }
}

/** 拿着锁时，所有临时缓存都可能是上次剩下的，可以放心清掉。 */
async function clearTempCaches(): Promise<void> {
  try {
    const names = (await caches.keys()).filter((name) =>
      name.startsWith(PREV_ASSET_TEMP_PREFIX),
    )
    await Promise.all(names.map((name) => deleteCacheQuietly(name)))
  } catch {
    // 清不掉临时缓存不阻塞备份。
  }
}

/** 没有锁的浏览器：只清掉明显已经过期的临时缓存，别动另一个标签页正在写的。 */
async function clearStaleTempCaches(): Promise<void> {
  try {
    const now = Date.now()
    for (const name of await caches.keys()) {
      if (!name.startsWith(PREV_ASSET_TEMP_PREFIX)) continue
      if (name === PREV_ASSET_TEMP_PREFIX) {
        await deleteCacheQuietly(name)
        continue
      }
      const match = /^-(\d+)-/.exec(name.slice(PREV_ASSET_TEMP_PREFIX.length))
      if (!match) continue
      const createdAt = Number(match[1])
      if (!Number.isFinite(createdAt) || now - createdAt < NO_LOCK_TEMP_MAX_AGE_MS) {
        continue
      }
      await deleteCacheQuietly(name)
    }
  } catch {
    // 清不掉旧临时缓存不阻塞备份。
  }
}

function makeNoLockTempName(): string {
  const random = Math.random().toString(36).slice(2)
  return `${PREV_ASSET_TEMP_PREFIX}-${Date.now()}-${random}`
}

async function backupMatchesEntries(
  entries: ReadonlyMap<string, Response>,
): Promise<boolean> {
  const backup = await caches.open(PREV_ASSET_CACHE)
  const existing = await backup.keys()
  if (existing.length !== entries.size) return false
  const urls = new Set(existing.map((request) => request.url))
  for (const pathname of entries.keys()) {
    const key = new URL(pathname, window.location.origin).href
    if (!urls.has(key)) return false
  }
  return true
}

async function restoreBackup(
  backup: Cache,
  previous: ReadonlyMap<string, Response>,
): Promise<void> {
  try {
    for (const request of await backup.keys()) {
      if (!previous.has(request.url)) await backup.delete(request)
    }
    for (const [url, response] of previous) {
      await backup.put(new Request(url), response.clone())
    }
  } catch {
    // 恢复旧备份也失败时不阻塞刷新；新备份已经完整写进去的话仍然完整。
  }
}

/**
 * 把临时缓存整份换进备份缓存：先补齐新条目（旧条目都还在），再删掉这一版
 * 没有的旧条目。中途失败就退回旧备份，备份里始终至少有一份完整的。
 */
async function swapIntoBackup(
  entries: ReadonlyMap<string, Response>,
  tempName: string,
): Promise<boolean> {
  const temp = await caches.open(tempName)
  const backup = await caches.open(PREV_ASSET_CACHE)
  const previous = new Map<string, Response>()
  for (const request of await backup.keys()) {
    const response = await backup.match(request)
    if (response) previous.set(request.url, response.clone())
  }
  const nextKeys = new Set<string>()
  try {
    for (const pathname of entries.keys()) {
      const key = new URL(pathname, window.location.origin).href
      nextKeys.add(key)
      const stored = await temp.match(key)
      if (!stored) throw new Error('临时备份里少了资源')
      await backup.put(new Request(key), stored)
    }
  } catch {
    await restoreBackup(backup, previous)
    return false
  }
  try {
    for (const request of await backup.keys()) {
      if (!nextKeys.has(request.url)) await backup.delete(request)
    }
  } catch {
    await restoreBackup(backup, previous)
    return false
  }
  return true
}

async function backupOnce(
  entries: ReadonlyMap<string, Response>,
  tempName: string,
): Promise<boolean> {
  try {
    if (await backupMatchesEntries(entries)) return true
  } catch {
    // 检查已有备份失败时照常尝试重新备份。
  }
  try {
    const temp = await caches.open(tempName)
    for (const [pathname, response] of entries) {
      const key = new URL(pathname, window.location.origin).href
      await temp.put(new Request(key), response.clone())
    }
  } catch {
    await deleteCacheQuietly(tempName)
    return false
  }
  let ok = false
  try {
    ok = await swapIntoBackup(entries, tempName)
  } catch {
    // 换备份失败时旧备份保持原样。
  }
  await deleteCacheQuietly(tempName)
  return ok
}

async function runBackup(
  entries: ReadonlyMap<string, Response>,
  locked: boolean,
): Promise<boolean> {
  if (locked) await clearTempCaches()
  else await clearStaleTempCaches()
  const tempName = locked ? PREV_ASSET_TEMP_CACHE : makeNoLockTempName()
  // 没做成先重试一次；两次都不行也返回 false，让调用方继续换新版。
  for (let attempt = 0; attempt < 2; attempt += 1) {
    if (await backupOnce(entries, tempName)) return true
  }
  return false
}

/**
 * 新版接管前，把当前版本预存里的 JS、CSS 抄到单独的缓存里。
 * 同一时间只让一个标签页做备份；别的标签页等它做完，发现备份已经是
 * 一样的就直接用。任何一次失败都不动旧备份，最多重试一次，还不成就
 * 照样放行刷新，不会永远卡在旧版。
 */
async function copyPrecacheAssetsToBackup(): Promise<void> {
  try {
    if (!('caches' in window)) return
    // 进锁前先记下当前旧版有哪些文件：等锁期间新版接管、旧预存被清掉，
    // 手里这份旧版清单仍然能用来备份。
    const entries = await collectPrecacheEntries()
    if (entries.size === 0) return
    const locks = 'locks' in navigator ? navigator.locks : undefined
    if (locks && typeof locks.request === 'function') {
      try {
        await locks.request(PREV_ASSET_LOCK_NAME, async () => {
          await runBackup(entries, true)
        })
        return
      } catch {
        // 锁用不了时退回各自不同的临时名。
      }
    }
    await runBackup(entries, false)
  } catch {
    // 抄旧资源失败时仍然继续刷新，不让页面卡在旧版。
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
