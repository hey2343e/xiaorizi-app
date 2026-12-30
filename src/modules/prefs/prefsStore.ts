/**
 * 偏好的前端状态：浏览器里那份只是缓存，服务器上的才是真的。
 * 这里负责：
 * - 登录状态确定时用服务器返回的值（没有标记时把旧浏览器值搬一次上去）；
 * - 先改界面再发 PATCH，请求排队、同一项只留最新的、15 秒超时算失败；
 * - 失败回退到服务器上次确认的值并提示（401 交给现有的登录已过期处理）；
 * - 退出登录或换人登录后，旧请求的结果不能再影响新登录的人。
 */
import {
  DEFAULT_CALENDAR,
  DEFAULT_EFFECTS,
  DEFAULT_NOTIFY,
  DEFAULT_PERIOD_ITEMS,
  DEFAULT_THEME,
  parseEffects,
  parsePeriodItems,
  type Effects,
  type Notify,
  type PeriodItems,
  type Theme,
} from '../../../shared/schemas/index.ts'
import {
  normalizeCustomTimes,
  type CustomDate,
} from '../../../shared/logic/dateTime.ts'
import { STORAGE_KEY } from '../../../shared/logic/theme.ts'
import {
  DEFAULT_TIME_ZONE,
  isValidTimeZone,
} from '../../../shared/logic/timezone.ts'
import { ApiError, apiFetch } from '../../lib/api.ts'
import { applyUserTheme, loadTheme, saveTheme } from '../../design/themes.ts'
import {
  STICKY_NOTE_FLAT_KEY,
  loadNoteFlat,
  saveNoteFlat,
} from '../settings/stickyNotePref.ts'

export const PREFS_SYNCED_KEY = 'xiaorizi.prefsSynced'
export const PREFS_SAVE_TIMEOUT_MS = 15000

export interface AuthPrefsValue {
  theme: Theme | null
  effects: Effects | null
}

export interface PrefsResponse {
  theme: Theme
  effects: Effects
  notify: Notify
  period_items?: PeriodItems
  calendar: {
    customTimes: string[]
    customDates: CustomDate[]
    showPeriodDots?: boolean
  }
}

export interface PrefsPatch {
  theme?: Theme
  effects?: Partial<Effects>
  notify?: Partial<Notify>
  period_items?: Partial<PeriodItems>
  calendar?: {
    customTimes?: string[]
    customDates?: CustomDate[]
    showPeriodDots?: boolean
  }
}

export interface PrefsToast {
  key: number
}

export interface PrefsSnapshot {
  theme: Theme
  effects: Effects
  notify: Notify | null
  periodItems: PeriodItems
  showPeriodDots: boolean
  customTimes: string[] | null
  customDates: CustomDate[] | null
  toast: PrefsToast | null
  toastBlocked: boolean
}

export interface CustomTimesUpdateOptions {
  /** 弹窗还开着时返回 true：失败改用弹窗里的提示，不弹提示条。 */
  inlineFailure?: () => boolean
  onInlineFailure?: () => void
}

export interface PrefsStoreDeps {
  readThemeCache: () => Theme
  hasThemeCache: () => boolean
  saveThemeCache: (theme: Theme) => void
  readNoteFlatCache: () => boolean
  hasNoteFlatCache: () => boolean
  saveNoteFlatCache: (flat: boolean) => void
  hasSynced: () => boolean
  markSynced: () => void
  applyTheme: (theme: Theme) => void
  getPrefs: () => Promise<PrefsResponse>
  patchPrefs: (patch: PrefsPatch) => Promise<PrefsResponse>
  /** 悄悄存时区用：401 不触发整页登录过期，别的和 getPrefs / patchPrefs 一样。 */
  getPrefsSilent?: () => Promise<PrefsResponse>
  patchPrefsSilent?: (patch: PrefsPatch) => Promise<PrefsResponse>
  isOnline?: () => boolean
  timeoutMs?: number
}

function safeGetItem(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

function safeSetItem(key: string, value: string): void {
  try {
    localStorage.setItem(key, value)
  } catch {
    // 存储不可用时忽略
  }
}

const defaultDeps: PrefsStoreDeps = {
  readThemeCache: () => loadTheme(),
  hasThemeCache: () => safeGetItem(STORAGE_KEY) !== null,
  saveThemeCache: (theme) => saveTheme(theme),
  readNoteFlatCache: () => loadNoteFlat(),
  hasNoteFlatCache: () => safeGetItem(STICKY_NOTE_FLAT_KEY) !== null,
  saveNoteFlatCache: (flat) => saveNoteFlat(flat),
  hasSynced: () => safeGetItem(PREFS_SYNCED_KEY) !== null,
  markSynced: () => safeSetItem(PREFS_SYNCED_KEY, '1'),
  applyTheme: (theme) => applyUserTheme(theme),
  getPrefs: () => apiFetch<PrefsResponse>('/api/prefs'),
  patchPrefs: (patch) =>
    apiFetch<PrefsResponse>('/api/prefs', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(patch),
    }),
  getPrefsSilent: () =>
    apiFetch<PrefsResponse>('/api/prefs', undefined, {
      handleUnauthorized: false,
    }),
  patchPrefsSilent: (patch) =>
    apiFetch<PrefsResponse>(
      '/api/prefs',
      {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(patch),
      },
      { handleUnauthorized: false },
    ),
  isOnline: () =>
    typeof navigator === 'undefined' || navigator.onLine !== false,
  timeoutMs: PREFS_SAVE_TIMEOUT_MS,
}

interface QueueItem {
  key: string
  patch: PrefsPatch
  generation: number
  silentFailure: boolean
  silentRequest?: boolean
  migration?: boolean
  inlineFailure?: () => boolean
  onInlineFailure?: () => void
}

export interface PrefsStore {
  getSnapshot: () => PrefsSnapshot
  subscribe: (listener: () => void) => () => void
  setAuth: (userKey: string, prefs: AuthPrefsValue | null | undefined) => void
  signOut: () => void
  setTheme: (theme: Theme) => void
  updateEffects: (patch: Partial<Effects>) => void
  loadRemote: () => Promise<PrefsResponse>
  setLoadedPrefs: (response: PrefsResponse) => void
  updateNotify: <K extends keyof Notify>(key: K, value: Notify[K]) => void
  updatePeriodItems: (patch: Partial<PeriodItems>) => void
  updateShowPeriodDots: (value: boolean) => void
  /** 登录后、切回来时：手机时区和存着的不一样就悄悄改一次；失败不打扰。 */
  syncTimezone: (timeZone: string) => Promise<void>
  updateCustomTimes: (
    times: string[],
    options?: CustomTimesUpdateOptions,
  ) => void
  updateCustomDates: (
    dates: CustomDate[],
    options?: CustomTimesUpdateOptions,
  ) => void
  setToastBlocked: (blocked: boolean) => void
  dismissToast: (key?: number) => void
}

export function createPrefsStore(
  overrides: Partial<PrefsStoreDeps> = {},
): PrefsStore {
  // 测试或调用方只换了普通 getPrefs / patchPrefs 时，悄悄存时区也走他们换的这一份；
  // 只有默认实现才用不会触发整页登录过期的 apiFetch。
  const deps: PrefsStoreDeps = {
    ...defaultDeps,
    ...overrides,
    getPrefsSilent:
      overrides.getPrefsSilent ??
      (overrides.getPrefs !== undefined
        ? overrides.getPrefs
        : defaultDeps.getPrefsSilent),
    patchPrefsSilent:
      overrides.patchPrefsSilent ??
      (overrides.patchPrefs !== undefined
        ? overrides.patchPrefs
        : defaultDeps.patchPrefsSilent),
  }
  const timeoutMs = deps.timeoutMs ?? PREFS_SAVE_TIMEOUT_MS
  const isOnline =
    deps.isOnline ??
    (() => typeof navigator === 'undefined' || navigator.onLine !== false)
  const listeners = new Set<() => void>()

  const cachedTheme = deps.readThemeCache()
  const cachedFlat = deps.readNoteFlatCache()
  let snapshot: PrefsSnapshot = {
    theme: cachedTheme,
    effects: { ...DEFAULT_EFFECTS, noteFlat: cachedFlat },
    notify: null,
    periodItems: { ...DEFAULT_PERIOD_ITEMS },
    showPeriodDots: DEFAULT_CALENDAR.showPeriodDots,
    customTimes: null,
    customDates: null,
    toast: null,
    toastBlocked: false,
  }
  let confirmedTheme: Theme = snapshot.theme
  let confirmedEffects: Effects = snapshot.effects
  let confirmedNotify: Notify | null = null
  let confirmedPeriodItems: PeriodItems = { ...DEFAULT_PERIOD_ITEMS }
  let confirmedShowPeriodDots: boolean = DEFAULT_CALENDAR.showPeriodDots
  let confirmedCustomTimes: string[] | null = null
  let confirmedCustomDates: CustomDate[] | null = null
  let generation = 0
  let authActive = false
  // 旧版本服务器没有 prefs 字段；只有这次登录服务器返回过 prefs 才写标记。
  let serverReturnedPrefs = false
  let currentUserKey: string | null = null
  let queue: QueueItem[] = []
  let inFlight: QueueItem | null = null
  let toastSeq = 0
  let toastBlocked = false
  let timezoneSyncBusy = false

  const emit = (): void => {
    snapshot = { ...snapshot }
    for (const listener of listeners) listener()
  }

  const applyThemeAndCache = (theme: Theme, writeCache: boolean): void => {
    if (writeCache) deps.saveThemeCache(theme)
    deps.applyTheme(theme)
  }

  const hasPending = (key: string): boolean =>
    queue.some((item) => item.key === key)

  const notifyPatch = (key: keyof Notify, value: unknown): PrefsPatch => {
    const partial: Partial<Record<keyof Notify, unknown>> = {}
    partial[key] = value
    return { notify: partial as Partial<Notify> }
  }

  const sendWithTimeout = (
    patch: PrefsPatch,
    silentRequest = false,
  ): Promise<PrefsResponse> => {
    return new Promise((resolve, reject) => {
      let settled = false
      const timer = setTimeout(() => {
        if (settled) return
        settled = true
        reject(new Error('prefs-timeout'))
      }, timeoutMs)
      const sender =
        silentRequest && deps.patchPrefsSilent
          ? deps.patchPrefsSilent
          : deps.patchPrefs
      sender(patch).then(
        (result) => {
          if (settled) return
          settled = true
          clearTimeout(timer)
          resolve(result)
        },
        (error: unknown) => {
          if (settled) return
          settled = true
          clearTimeout(timer)
          reject(error)
        },
      )
    })
  }

  const getPrefsWithTimeout = (): Promise<PrefsResponse> => {
    const getter = deps.getPrefsSilent ?? deps.getPrefs
    return new Promise((resolve, reject) => {
      let settled = false
      const timer = setTimeout(() => {
        if (settled) return
        settled = true
        reject(new Error('prefs-timeout'))
      }, timeoutMs)
      let pending: Promise<PrefsResponse>
      try {
        pending = getter()
      } catch (error) {
        clearTimeout(timer)
        reject(error)
        return
      }
      pending.then(
        (result) => {
          if (settled) return
          settled = true
          clearTimeout(timer)
          resolve(result)
        },
        (error: unknown) => {
          if (settled) return
          settled = true
          clearTimeout(timer)
          reject(error)
        },
      )
    })
  }

  const periodItemsFromResponse = (response: PrefsResponse): PeriodItems =>
    response.period_items === undefined
      ? { ...DEFAULT_PERIOD_ITEMS }
      : parsePeriodItems(response.period_items)

  const showPeriodDotsFromResponse = (response: PrefsResponse): boolean =>
    typeof response.calendar?.showPeriodDots === 'boolean'
      ? response.calendar.showPeriodDots
      : DEFAULT_CALENDAR.showPeriodDots

  const syncConfirmedFromResponse = (response: PrefsResponse): void => {
    confirmedTheme = response.theme
    confirmedEffects = response.effects
    confirmedNotify = response.notify
    confirmedPeriodItems = periodItemsFromResponse(response)
    confirmedShowPeriodDots = showPeriodDotsFromResponse(response)
    confirmedCustomTimes = response.calendar.customTimes
    confirmedCustomDates = response.calendar.customDates ?? []
  }

  const updateUiFromResponseItem = (
    item: QueueItem,
    response: PrefsResponse,
  ): void => {
    if (item.migration) {
      // 迁移只更新带了的组；如果这一项后面已有更新的改动在排队，不要冲掉。
      const patch = item.patch
      if (patch.theme !== undefined && !hasPending('theme')) {
        snapshot = { ...snapshot, theme: response.theme }
        applyThemeAndCache(response.theme, true)
      }
      if (patch.effects !== undefined) {
        for (const field of Object.keys(patch.effects) as Array<
          keyof Effects
        >) {
          const key = `effects.${field}`
          if (hasPending(key)) continue
          const next: Effects = {
            ...snapshot.effects,
            [field]: response.effects[field],
          }
          snapshot = { ...snapshot, effects: next }
          if (field === 'noteFlat') deps.saveNoteFlatCache(next.noteFlat)
        }
      }
      return
    }
    if (item.key === 'theme') {
      if (hasPending('theme')) return
      snapshot = { ...snapshot, theme: response.theme }
      applyThemeAndCache(response.theme, true)
      return
    }
    if (item.key.startsWith('effects.')) {
      const field = item.key.slice('effects.'.length) as keyof Effects
      if (hasPending(item.key)) return
      const next: Effects = {
        ...snapshot.effects,
        [field]: response.effects[field],
      }
      snapshot = { ...snapshot, effects: next }
      if (field === 'noteFlat') deps.saveNoteFlatCache(next.noteFlat)
      return
    }
    if (item.key.startsWith('notify.')) {
      const key = item.key.slice('notify.'.length) as keyof Notify
      if (hasPending(item.key)) return
      const base = snapshot.notify ?? response.notify
      snapshot = {
        ...snapshot,
        notify: { ...base, [key]: response.notify[key] },
      }
      return
    }
    if (item.key === 'period_items' || item.key.startsWith('period_items.')) {
      const fields =
        item.key === 'period_items'
          ? (Object.keys(item.patch.period_items ?? {}) as Array<keyof PeriodItems>)
          : [item.key.slice('period_items.'.length) as keyof PeriodItems]
      const fromResponse = periodItemsFromResponse(response)
      const next = { ...snapshot.periodItems }
      let changed = false
      for (const field of fields) {
        if (hasPending(`period_items.${field}`)) continue
        next[field] = fromResponse[field] as never
        changed = true
      }
      if (changed) snapshot = { ...snapshot, periodItems: next }
      return
    }
    if (item.key === 'calendar.showPeriodDots') {
      if (hasPending(item.key)) return
      snapshot = {
        ...snapshot,
        showPeriodDots: showPeriodDotsFromResponse(response),
      }
      return
    }
    if (item.key === 'calendar.customTimes') {
      if (hasPending(item.key)) return
      snapshot = {
        ...snapshot,
        customTimes: response.calendar.customTimes,
      }
      return
    }
    if (item.key === 'calendar.customDates') {
      if (hasPending(item.key)) return
      snapshot = {
        ...snapshot,
        customDates: response.calendar.customDates ?? [],
      }
    }
  }

  const revertItem = (item: QueueItem): void => {
    if (item.key === 'theme') {
      snapshot = { ...snapshot, theme: confirmedTheme }
      applyThemeAndCache(confirmedTheme, true)
      return
    }
    if (item.key.startsWith('effects.')) {
      const field = item.key.slice('effects.'.length) as keyof Effects
      const next: Effects = {
        ...snapshot.effects,
        [field]: confirmedEffects[field],
      }
      snapshot = { ...snapshot, effects: next }
      if (field === 'noteFlat') deps.saveNoteFlatCache(next.noteFlat)
      return
    }
    if (item.key.startsWith('notify.')) {
      const key = item.key.slice('notify.'.length) as keyof Notify
      const confirmed = confirmedNotify ?? DEFAULT_NOTIFY
      snapshot = {
        ...snapshot,
        notify: {
          ...(snapshot.notify ?? DEFAULT_NOTIFY),
          [key]: confirmed[key],
        },
      }
      return
    }
    if (item.key === 'period_items' || item.key.startsWith('period_items.')) {
      const fields =
        item.key === 'period_items'
          ? (Object.keys(item.patch.period_items ?? {}) as Array<keyof PeriodItems>)
          : [item.key.slice('period_items.'.length) as keyof PeriodItems]
      const next = { ...snapshot.periodItems }
      for (const field of fields) {
        if (hasPending(`period_items.${field}`)) continue
        next[field] = confirmedPeriodItems[field] as never
      }
      snapshot = { ...snapshot, periodItems: next }
      return
    }
    if (item.key === 'calendar.showPeriodDots') {
      snapshot = { ...snapshot, showPeriodDots: confirmedShowPeriodDots }
      return
    }
    if (item.key === 'calendar.customTimes') {
      snapshot = {
        ...snapshot,
        customTimes: [...(confirmedCustomTimes ?? [])],
      }
      return
    }
    if (item.key === 'calendar.customDates') {
      snapshot = {
        ...snapshot,
        customDates: [...(confirmedCustomDates ?? [])],
      }
    }
  }

  const showToast = (): void => {
    toastSeq += 1
    snapshot = { ...snapshot, toast: { key: toastSeq } }
  }

  const handleSuccess = (item: QueueItem, response: PrefsResponse): void => {
    syncConfirmedFromResponse(response)
    updateUiFromResponseItem(item, response)
    // 只有搬一次、颜色或外观保存成功才说明旧值已经安顿好；
    // 存提醒、常用时间成功不能把还没搬走的旧颜色标记成已同步。
    if (
      item.migration === true ||
      item.key === 'theme' ||
      item.key.startsWith('effects.')
    ) {
      deps.markSynced()
    }
    // 保持 snapshot 引用更新，并通知所有订阅者
    emit()
  }

  const isUnauthorized = (error: unknown): boolean =>
    error instanceof ApiError &&
    (error.status === 401 || error.code === 'UNAUTHORIZED')

  const isAborted = (error: unknown): boolean =>
    error instanceof Error && error.name === 'AbortError'

  const handleFailure = (item: QueueItem, error: unknown): void => {
    if (item.silentFailure || isUnauthorized(error) || isAborted(error)) {
      return
    }
    if (hasPending(item.key)) {
      // 后面还有更新的改动在排队：不要把新改动冲掉。
      return
    }
    revertItem(item)
    if (
      (item.key === 'calendar.customTimes' ||
        item.key === 'calendar.customDates') &&
      item.inlineFailure?.() === true
    ) {
      item.onInlineFailure?.()
      emit()
      return
    }
    showToast()
    emit()
  }

  const processQueue = (): void => {
    if (inFlight || !authActive) return
    const item = queue.shift()
    if (!item) return
    inFlight = item
    const gen = item.generation
    void sendWithTimeout(item.patch, item.silentRequest === true).then(
      (response) => {
        if (gen !== generation) return
        inFlight = null
        handleSuccess(item, response)
        processQueue()
      },
      (error: unknown) => {
        if (gen !== generation) return
        inFlight = null
        handleFailure(item, error)
        processQueue()
      },
    )
  }

  const enqueue = (
    key: string,
    patch: PrefsPatch,
    options: {
      silentFailure?: boolean
      silentRequest?: boolean
      migration?: boolean
      inlineFailure?: () => boolean
      onInlineFailure?: () => void
    } = {},
  ): void => {
    if (!authActive) return
    const item: QueueItem = {
      key,
      patch,
      generation,
      silentFailure: options.silentFailure === true,
      silentRequest: options.silentRequest === true,
      migration: options.migration === true,
      inlineFailure: options.inlineFailure,
      onInlineFailure: options.onInlineFailure,
    }
    const existingIndex = queue.findIndex((queued) => queued.key === key)
    if (existingIndex >= 0) {
      queue[existingIndex] = item
    } else {
      queue.push(item)
    }
    processQueue()
  }

  const setAuth = (
    userKey: string,
    prefs: AuthPrefsValue | null | undefined,
  ): void => {
    // 同一个已登录用户的重复检查（如 StrictMode 跑两遍）不再重新同步，
    // 避免迟到的旧响应把刚迁移好的值冲回默认值。
    if (authActive && currentUserKey === userKey) return
    currentUserKey = userKey
    generation += 1
    timezoneSyncBusy = false
    queue = []
    inFlight = null
    authActive = true
    toastSeq = 0
    toastBlocked = false

    // 旧版本服务器没有 prefs 字段：保持浏览器现有的值，不搬、不写标记。
    if (prefs === undefined || prefs === null) {
      serverReturnedPrefs = false
      const theme = deps.readThemeCache()
      const effects: Effects = {
        ...DEFAULT_EFFECTS,
        noteFlat: deps.readNoteFlatCache(),
      }
      confirmedTheme = theme
      confirmedEffects = effects
      confirmedNotify = null
      confirmedPeriodItems = { ...DEFAULT_PERIOD_ITEMS }
      confirmedShowPeriodDots = DEFAULT_CALENDAR.showPeriodDots
      confirmedCustomTimes = null
      confirmedCustomDates = null
      snapshot = {
        ...snapshot,
        theme,
        effects,
        notify: null,
        periodItems: { ...DEFAULT_PERIOD_ITEMS },
        showPeriodDots: DEFAULT_CALENDAR.showPeriodDots,
        customTimes: null,
        customDates: null,
        toast: null,
        toastBlocked: false,
      }
      deps.applyTheme(theme)
      emit()
      return
    }

    const synced = deps.hasSynced()
    const themeStored = deps.hasThemeCache() ? deps.readThemeCache() : null
    const flatStored = deps.hasNoteFlatCache()
      ? deps.readNoteFlatCache()
      : null

    let theme: Theme
    let effects: Effects
    const migratePatch: PrefsPatch = {}

    if (prefs.theme !== null) {
      theme = prefs.theme
    } else if (!synced && themeStored !== null) {
      theme = themeStored
      migratePatch.theme = themeStored
    } else {
      theme = { ...DEFAULT_THEME }
    }

    if (prefs.effects !== null) {
      // 旧版本服务器/旧数据可能缺新格子或不认识，读的时候统一补成默认值。
      effects = parseEffects(prefs.effects)
    } else if (!synced && flatStored !== null) {
      effects = { ...DEFAULT_EFFECTS, noteFlat: flatStored }
      migratePatch.effects = { noteFlat: flatStored }
    } else {
      effects = { ...DEFAULT_EFFECTS }
    }

    const migrating =
      migratePatch.theme !== undefined || migratePatch.effects !== undefined
    serverReturnedPrefs = true

    if (prefs.theme !== null) {
      deps.saveThemeCache(theme)
    } else if (synced) {
      deps.saveThemeCache(theme)
    }
    if (prefs.effects !== null) {
      deps.saveNoteFlatCache(effects.noteFlat)
    } else if (synced) {
      deps.saveNoteFlatCache(effects.noteFlat)
    }

    confirmedTheme = theme
    confirmedEffects = effects
    confirmedNotify = null
    confirmedPeriodItems = { ...DEFAULT_PERIOD_ITEMS }
    confirmedShowPeriodDots = DEFAULT_CALENDAR.showPeriodDots
    confirmedCustomTimes = null
    confirmedCustomDates = null
    snapshot = {
      ...snapshot,
      theme,
      effects,
      notify: null,
      periodItems: { ...DEFAULT_PERIOD_ITEMS },
      showPeriodDots: DEFAULT_CALENDAR.showPeriodDots,
      customTimes: null,
      customDates: null,
      toast: null,
      toastBlocked: false,
    }
    deps.applyTheme(theme)
    emit()

    if (migrating) {
      enqueue('__migration', migratePatch, {
        silentFailure: true,
        // 刚登录时自动搬旧值，不是用户点的保存：401 不该把恢复码页换走。
        silentRequest: true,
        migration: true,
      })
    } else {
      // 服务器返回了 prefs，又没东西要搬：这次登录直接算同步过。
      deps.markSynced()
    }
  }

  const signOut = (): void => {
    if (serverReturnedPrefs) deps.markSynced()
    serverReturnedPrefs = false
    generation += 1
    timezoneSyncBusy = false
    authActive = false
    currentUserKey = null
    queue = []
    inFlight = null
    toastSeq = 0
    toastBlocked = false
    confirmedNotify = null
    confirmedPeriodItems = { ...DEFAULT_PERIOD_ITEMS }
    confirmedShowPeriodDots = DEFAULT_CALENDAR.showPeriodDots
    confirmedCustomTimes = null
    confirmedCustomDates = null
    snapshot = {
      ...snapshot,
      notify: null,
      periodItems: { ...DEFAULT_PERIOD_ITEMS },
      showPeriodDots: DEFAULT_CALENDAR.showPeriodDots,
      customTimes: null,
      customDates: null,
      toast: null,
      toastBlocked: false,
    }
    emit()
  }

  const setTheme = (theme: Theme): void => {
    snapshot = { ...snapshot, theme }
    applyThemeAndCache(theme, true)
    emit()
    enqueue('theme', { theme })
  }

  const updateEffects = (patch: Partial<Effects>): void => {
    const next: Effects = { ...snapshot.effects, ...patch }
    snapshot = { ...snapshot, effects: next }
    if (patch.noteFlat !== undefined) {
      deps.saveNoteFlatCache(next.noteFlat)
    }
    emit()
    for (const field of Object.keys(patch) as Array<keyof Effects>) {
      if (patch[field] === undefined) continue
      enqueue(`effects.${field}`, {
        effects: { [field]: patch[field] },
      }, {
        // 跨年那一下是自动悄悄存的：401 不换走页面，没存上不弹提示条，这次打开期间也不重放。
        silentFailure: field === 'festivalNewYear',
        silentRequest: field === 'festivalNewYear',
      })
    }
  }

  const loadRemote = (): Promise<PrefsResponse> => deps.getPrefs()

  const setLoadedPrefs = (response: PrefsResponse): void => {
    confirmedNotify = response.notify
    confirmedPeriodItems = periodItemsFromResponse(response)
    confirmedShowPeriodDots = showPeriodDotsFromResponse(response)
    confirmedCustomTimes = response.calendar.customTimes
    confirmedCustomDates = response.calendar.customDates ?? []
    const periodItems = { ...snapshot.periodItems }
    for (const field of Object.keys(confirmedPeriodItems) as Array<
      keyof PeriodItems
    >) {
      if (hasPending(`period_items.${field}`)) continue
      periodItems[field] = confirmedPeriodItems[field] as never
    }
    const showPeriodDots = hasPending('calendar.showPeriodDots')
      ? snapshot.showPeriodDots
      : confirmedShowPeriodDots
    snapshot = {
      ...snapshot,
      notify: response.notify,
      periodItems,
      showPeriodDots,
      customTimes: response.calendar.customTimes,
      customDates: response.calendar.customDates ?? [],
    }
    emit()
  }

  const updateNotify = <K extends keyof Notify>(
    key: K,
    value: Notify[K],
  ): void => {
    if (!snapshot.notify) return
    snapshot = {
      ...snapshot,
      notify: { ...snapshot.notify, [key]: value },
    }
    emit()
    enqueue(`notify.${key}`, notifyPatch(key, value))
  }

  const updatePeriodItems = (patch: Partial<PeriodItems>): void => {
    const next = { ...snapshot.periodItems }
    const changed: Partial<PeriodItems> = {}
    for (const key of Object.keys(patch) as Array<keyof PeriodItems>) {
      const value = patch[key]
      if (value === undefined) continue
      if (next[key] === value) continue
      ;(next as Record<string, unknown>)[key] = value
      ;(changed as Record<string, unknown>)[key] = value
    }
    const keys = Object.keys(changed) as Array<keyof PeriodItems>
    if (keys.length === 0) return
    snapshot = { ...snapshot, periodItems: next }
    emit()
    if (keys.length === 1) {
      const field = keys[0]!
      const payload: Partial<PeriodItems> = {
        [field]: changed[field],
      } as Partial<PeriodItems>
      // 后台把「平时」两个天数存成 JSON 的 real 数，只带一个时另一个会被合并成 null。
      // 这里把服务器确认过的另一个天数一起带上；没填过（null）的仍然不带，避免把默认 28、5 存进去。
      if (field === 'usualCycleDays' && confirmedPeriodItems.usualPeriodDays !== null) {
        payload.usualPeriodDays = confirmedPeriodItems.usualPeriodDays
      } else if (
        field === 'usualPeriodDays' &&
        confirmedPeriodItems.usualCycleDays !== null
      ) {
        payload.usualCycleDays = confirmedPeriodItems.usualCycleDays
      }
      enqueue(`period_items.${field}`, { period_items: payload })
      return
    }
    enqueue('period_items', { period_items: changed })
  }

  const updateShowPeriodDots = (value: boolean): void => {
    if (snapshot.showPeriodDots === value) return
    snapshot = { ...snapshot, showPeriodDots: value }
    emit()
    enqueue('calendar.showPeriodDots', {
      calendar: { showPeriodDots: value },
    })
  }

  const syncTimezone = async (timeZone: string): Promise<void> => {
    if (!authActive) return
    if (typeof timeZone !== 'string' || !isValidTimeZone(timeZone)) return
    if (!isOnline()) return
    if (timezoneSyncBusy) return
    const gen = generation
    timezoneSyncBusy = true
    try {
      if (snapshot.notify === null) {
        try {
          const response = await getPrefsWithTimeout()
          if (gen !== generation || !authActive) return
          setLoadedPrefs(response)
        } catch {
          // 没取到不打扰，下次再试。
          return
        }
      }
      const stored = snapshot.notify?.tz ?? DEFAULT_TIME_ZONE
      if (stored === timeZone) return
      if (
        inFlight?.key === 'notify.tz' ||
        queue.some((item) => item.key === 'notify.tz')
      ) {
        return
      }
      // 只带 tz，不碰别的提醒设置；悄悄存，没存上不弹提示、不先改界面。
      enqueue(
        'notify.tz',
        { notify: { tz: timeZone } },
        { silentFailure: true, silentRequest: true },
      )
    } finally {
      if (gen === generation) timezoneSyncBusy = false
    }
  }

  const updateCustomTimes = (
    times: string[],
    options: CustomTimesUpdateOptions = {},
  ): void => {
    const next = normalizeCustomTimes(times)
    snapshot = { ...snapshot, customTimes: next }
    emit()
    enqueue('calendar.customTimes', { calendar: { customTimes: next } }, {
      inlineFailure: options.inlineFailure,
      onInlineFailure: options.onInlineFailure,
    })
  }

  const updateCustomDates = (
    dates: CustomDate[],
    options: CustomTimesUpdateOptions = {},
  ): void => {
    const next = [...dates]
    snapshot = { ...snapshot, customDates: next }
    emit()
    enqueue(
      'calendar.customDates',
      { calendar: { customDates: next } },
      {
        inlineFailure: options.inlineFailure,
        onInlineFailure: options.onInlineFailure,
      },
    )
  }

  const dismissToast = (key?: number): void => {
    if (!snapshot.toast) return
    if (key !== undefined && snapshot.toast.key !== key) return
    snapshot = { ...snapshot, toast: null }
    emit()
  }

  const setToastBlocked = (blocked: boolean): void => {
    if (toastBlocked === blocked) return
    toastBlocked = blocked
    snapshot = { ...snapshot, toastBlocked: blocked }
    emit()
  }

  return {
    getSnapshot: () => snapshot,
    subscribe: (listener) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    setAuth,
    signOut,
    setTheme,
    updateEffects,
    loadRemote,
    setLoadedPrefs,
    updateNotify,
    updatePeriodItems,
    updateShowPeriodDots,
    syncTimezone,
    updateCustomTimes,
    updateCustomDates,
    setToastBlocked,
    dismissToast,
  }
}

/** 应用里共用的一份偏好状态。 */
export const prefsStore = createPrefsStore()
