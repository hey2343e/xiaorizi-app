import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  DEFAULT_EFFECTS,
  DEFAULT_NOTIFY,
  DEFAULT_PERIOD_ITEMS,
  DEFAULT_THEME,
  type Notify,
  type Theme,
} from '../../../shared/schemas/index.ts'
import { ApiError } from '../../lib/api.ts'
import {
  createPrefsStore,
  PREFS_SAVE_TIMEOUT_MS,
  type AuthPrefsValue,
  type PrefsPatch,
  type PrefsResponse,
  type PrefsStoreDeps,
} from './prefsStore.ts'

interface FakeBackend {
  response: PrefsResponse
  calls: PrefsPatch[]
  pending: Array<{
    patch: PrefsPatch
    resolve: (value: PrefsResponse) => void
    reject: (error: unknown) => void
  }>
  resolveNext: (override?: PrefsResponse) => void
  rejectNext: (error?: unknown) => void
}

function mergeResponse(base: PrefsResponse, patch: PrefsPatch): PrefsResponse {
  return {
    theme: patch.theme ?? base.theme,
    effects: { ...base.effects, ...patch.effects },
    notify: { ...base.notify, ...patch.notify },
    period_items: {
      ...(base.period_items ?? DEFAULT_PERIOD_ITEMS),
      ...patch.period_items,
    },
    calendar: {
      customTimes:
        patch.calendar?.customTimes ?? base.calendar.customTimes,
      customDates:
        patch.calendar?.customDates ?? base.calendar.customDates,
      showPeriodDots:
        patch.calendar?.showPeriodDots ??
        base.calendar.showPeriodDots ??
        true,
    },
  }
}

function createHarness() {
  const storage = new Map<string, string>()
  let themeCache: Theme | null = null
  let flatCache: boolean | null = null
  let synced = false
  const appliedThemes: Theme[] = []
  const backend: FakeBackend = {
    response: {
      theme: DEFAULT_THEME,
      effects: DEFAULT_EFFECTS,
      notify: DEFAULT_NOTIFY,
      calendar: { customTimes: [], customDates: [] },
    },
    calls: [],
    pending: [],
    resolveNext(override) {
      const item = backend.pending.shift()
      if (!item) throw new Error('没有等待中的请求')
      const result = override ?? mergeResponse(backend.response, item.patch)
      backend.response = result
      item.resolve(result)
    },
    rejectNext(error = new Error('network')) {
      const item = backend.pending.shift()
      if (!item) throw new Error('没有等待中的请求')
      item.reject(error)
    },
  }
  const deps: PrefsStoreDeps = {
    readThemeCache: () => themeCache ?? DEFAULT_THEME,
    hasThemeCache: () => themeCache !== null,
    saveThemeCache: (theme) => {
      themeCache = theme
      storage.set('xiaorizi.theme', JSON.stringify(theme))
    },
    readNoteFlatCache: () => flatCache ?? false,
    hasNoteFlatCache: () => flatCache !== null,
    saveNoteFlatCache: (flat) => {
      flatCache = flat
      storage.set('xiaorizi.noteFlat', flat ? '1' : '0')
    },
    hasSynced: () => synced,
    markSynced: () => {
      synced = true
      storage.set('xiaorizi.prefsSynced', '1')
    },
    applyTheme: (theme) => {
      appliedThemes.push(theme)
    },
    getPrefs: async () => backend.response,
    patchPrefs: (patch) =>
      new Promise<PrefsResponse>((resolve, reject) => {
        backend.calls.push(patch)
        backend.pending.push({ patch, resolve, reject })
      }),
    timeoutMs: PREFS_SAVE_TIMEOUT_MS,
  }
  const createStore = (): ReturnType<typeof createPrefsStore> =>
    createPrefsStore(deps)
  const store = createStore()
  return {
    store,
    storeDepsForTest: deps,
    reopenStore: () => createStore(),
    backend,
    storage,
    appliedThemes,
    getThemeCache: () => themeCache,
    getFlatCache: () => flatCache,
    isSynced: () => synced,
    seedTheme: (theme: Theme) => {
      themeCache = theme
      storage.set('xiaorizi.theme', JSON.stringify(theme))
    },
    seedFlat: (flat: boolean) => {
      flatCache = flat
      storage.set('xiaorizi.noteFlat', flat ? '1' : '0')
    },
    setSynced: (value: boolean) => {
      synced = value
      if (value) storage.set('xiaorizi.prefsSynced', '1')
      else storage.delete('xiaorizi.prefsSynced')
    },
  }
}

async function flushAsync(): Promise<void> {
  for (let index = 0; index < 8; index += 1) await Promise.resolve()
}

const PINK_DARK: Theme = { v: 1, marker: 'pink', base: 'dark' }
const GREEN_LIGHT: Theme = { v: 1, marker: 'green', base: 'light' }
const NULL_PREFS: AuthPrefsValue = { theme: null, effects: null }
const SERVER_PREFS: AuthPrefsValue = {
  theme: PINK_DARK,
  effects: { ...DEFAULT_EFFECTS, strike: 'marker', monthTurn: 'slide', noteFlat: true },
}

afterEach(() => {
  vi.useRealTimers()
})

describe('搬一次（浏览器旧值搬到服务器）', () => {
  it('没有标记、服务器 null、浏览器有旧值时用浏览器的值，成功后才写标记', async () => {
    const h = createHarness()
    h.seedTheme(PINK_DARK)
    h.seedFlat(true)
    h.store.setAuth('alice', NULL_PREFS)

    expect(h.store.getSnapshot().theme).toEqual(PINK_DARK)
    expect(h.store.getSnapshot().effects.noteFlat).toBe(true)
    expect(h.appliedThemes.at(-1)).toEqual(PINK_DARK)
    expect(h.isSynced()).toBe(false)
    expect(h.backend.calls).toEqual([
      { theme: PINK_DARK, effects: { noteFlat: true } },
    ])

    h.backend.resolveNext()
    await flushAsync()
    expect(h.isSynced()).toBe(true)
    expect(h.store.getSnapshot().theme).toEqual(PINK_DARK)
    expect(h.store.getSnapshot().effects.noteFlat).toBe(true)
  })

  it('没有标记、服务器和浏览器都没有值时用默认值，写标记也不发请求', () => {
    const h = createHarness()
    h.store.setAuth('alice', NULL_PREFS)
    expect(h.store.getSnapshot().theme).toEqual(DEFAULT_THEME)
    expect(h.store.getSnapshot().effects).toEqual(DEFAULT_EFFECTS)
    expect(h.appliedThemes.at(-1)).toEqual(DEFAULT_THEME)
    expect(h.backend.calls).toEqual([])
    expect(h.isSynced()).toBe(true)
  })

  it('已经有标记、服务器返回 null 时用默认值，不搬浏览器里的颜色', () => {
    const h = createHarness()
    h.seedTheme(PINK_DARK)
    h.seedFlat(true)
    h.setSynced(true)
    h.store.setAuth('alice', NULL_PREFS)
    expect(h.store.getSnapshot().theme).toEqual(DEFAULT_THEME)
    expect(h.store.getSnapshot().effects).toEqual(DEFAULT_EFFECTS)
    expect(h.appliedThemes.at(-1)).toEqual(DEFAULT_THEME)
    expect(h.backend.calls).toEqual([])
    expect(h.getThemeCache()).toEqual(DEFAULT_THEME)
    expect(h.getFlatCache()).toBe(false)
  })

  it('服务器有值时一律用服务器的，写缓存和标记，不搬浏览器里的旧值', () => {
    const h = createHarness()
    h.seedTheme(GREEN_LIGHT)
    h.seedFlat(false)
    h.store.setAuth('alice', SERVER_PREFS)
    expect(h.store.getSnapshot().theme).toEqual(PINK_DARK)
    expect(h.store.getSnapshot().effects).toEqual({
      ...DEFAULT_EFFECTS,
      strike: 'marker',
      monthTurn: 'slide',
      noteFlat: true,
    })
    expect(h.appliedThemes.at(-1)).toEqual(PINK_DARK)
    expect(h.getThemeCache()).toEqual(PINK_DARK)
    expect(h.getFlatCache()).toBe(true)
    expect(h.isSynced()).toBe(true)
    expect(h.backend.calls).toEqual([])
  })

  it('返回里没有 prefs（旧版本服务器）时保持浏览器的值，不搬、不写标记', () => {
    const h = createHarness()
    h.seedTheme(PINK_DARK)
    h.seedFlat(true)
    h.store.setAuth('alice', undefined)
    expect(h.store.getSnapshot().theme).toEqual(PINK_DARK)
    expect(h.store.getSnapshot().effects.noteFlat).toBe(true)
    expect(h.backend.calls).toEqual([])
    expect(h.isSynced()).toBe(false)
  })

  it('搬一次失败不提示、不写标记，下次打开再试', async () => {
    const h = createHarness()
    h.seedTheme(PINK_DARK)
    h.seedFlat(true)
    h.store.setAuth('alice', NULL_PREFS)
    expect(h.backend.calls).toHaveLength(1)
    h.backend.rejectNext()
    await flushAsync()
    expect(h.isSynced()).toBe(false)
    expect(h.store.getSnapshot().toast).toBeNull()
    expect(h.store.getSnapshot().theme).toEqual(PINK_DARK)
    expect(h.store.getSnapshot().effects.noteFlat).toBe(true)

    const reopened = h.reopenStore()
    reopened.setAuth('alice', NULL_PREFS)
    expect(h.backend.calls).toHaveLength(2)
  })

  it('已登录的人退出时也写标记（升级前已登录的浏览器可能还没有标记）', () => {
    const h = createHarness()
    h.store.setAuth('alice', NULL_PREFS)
    h.setSynced(false)
    h.store.signOut()
    expect(h.isSynced()).toBe(true)
  })

  it('旧版本服务器不写标记，退出时也不写', () => {
    const h = createHarness()
    h.seedTheme(PINK_DARK)
    h.seedFlat(true)
    h.store.setAuth('alice', undefined)
    expect(h.isSynced()).toBe(false)
    h.store.signOut()
    expect(h.isSynced()).toBe(false)
  })

  it('搬迁请求还没返回就退出也写标记，乙登录不会搬甲浏览器里的旧值', () => {
    const h = createHarness()
    h.seedTheme(PINK_DARK)
    h.seedFlat(true)
    h.store.setAuth('alice', NULL_PREFS)
    expect(h.backend.calls).toHaveLength(1)
    h.store.signOut()
    expect(h.isSynced()).toBe(true)
    h.store.setAuth('bob', NULL_PREFS)
    expect(h.store.getSnapshot().theme).toEqual(DEFAULT_THEME)
    expect(h.store.getSnapshot().effects).toEqual(DEFAULT_EFFECTS)
    expect(h.backend.calls).toHaveLength(1)
  })

  it('重现一：搬失败后甲不刷新直接退出，乙登录拿到默认值且不替乙保存', async () => {
    const h = createHarness()
    h.seedTheme(PINK_DARK)
    h.seedFlat(true)
    h.store.setAuth('alice', NULL_PREFS)
    expect(h.backend.calls).toHaveLength(1)
    h.backend.rejectNext()
    await flushAsync()
    expect(h.isSynced()).toBe(false)

    h.store.signOut()
    expect(h.isSynced()).toBe(true)
    h.store.setAuth('bob', NULL_PREFS)
    expect(h.store.getSnapshot().theme).toEqual(DEFAULT_THEME)
    expect(h.store.getSnapshot().effects).toEqual(DEFAULT_EFFECTS)
    expect(h.backend.calls).toHaveLength(1)
  })

  it('重现二：搬失败后甲改绿存成功再退出，乙登录仍是默认值且不替乙保存', async () => {
    const h = createHarness()
    h.seedTheme(PINK_DARK)
    h.seedFlat(true)
    h.store.setAuth('alice', NULL_PREFS)
    expect(h.backend.calls).toHaveLength(1)
    h.backend.rejectNext()
    await flushAsync()
    expect(h.store.getSnapshot().toast).toBeNull()

    h.store.setTheme(GREEN_LIGHT)
    expect(h.backend.calls).toHaveLength(2)
    h.backend.resolveNext()
    await flushAsync()
    expect(h.isSynced()).toBe(true)
    expect(h.store.getSnapshot().theme).toEqual(GREEN_LIGHT)

    h.store.signOut()
    h.store.setAuth('bob', NULL_PREFS)
    expect(h.store.getSnapshot().theme).toEqual(DEFAULT_THEME)
    expect(h.store.getSnapshot().effects).toEqual(DEFAULT_EFFECTS)
    expect(h.backend.calls).toHaveLength(2)
  })

  it('搬失败后只存提醒成功不写标记：用同一份浏览器缓存新建 store 会再搬一次', async () => {
    const h = createHarness()
    h.seedTheme(PINK_DARK)
    h.seedFlat(true)
    h.store.setAuth('alice', NULL_PREFS)
    expect(h.backend.calls).toHaveLength(1)
    h.backend.rejectNext()
    await flushAsync()
    expect(h.isSynced()).toBe(false)

    h.store.setLoadedPrefs({
      theme: DEFAULT_THEME,
      effects: DEFAULT_EFFECTS,
      notify: DEFAULT_NOTIFY,
      calendar: { customTimes: [], customDates: [] },
    })
    h.store.updateNotify('backup', { enabled: false })
    expect(h.backend.calls).toHaveLength(2)
    h.backend.resolveNext()
    await flushAsync()
    expect(h.isSynced()).toBe(false)

    const reopened = h.reopenStore()
    reopened.setAuth('alice', NULL_PREFS)
    expect(h.backend.calls).toHaveLength(3)
    expect(h.backend.calls[2]).toEqual({
      theme: PINK_DARK,
      effects: { noteFlat: true },
    })
    expect(reopened.getSnapshot().theme).toEqual(PINK_DARK)
    expect(reopened.getSnapshot().effects.noteFlat).toBe(true)
  })

  it('搬失败后改颜色成功写标记：新建 store 换人登录不会搬', async () => {
    const h = createHarness()
    h.seedTheme(PINK_DARK)
    h.seedFlat(true)
    h.store.setAuth('alice', NULL_PREFS)
    h.backend.rejectNext()
    await flushAsync()
    expect(h.isSynced()).toBe(false)

    h.store.setTheme(GREEN_LIGHT)
    expect(h.backend.calls).toHaveLength(2)
    h.backend.resolveNext()
    await flushAsync()
    expect(h.isSynced()).toBe(true)

    const reopened = h.reopenStore()
    reopened.setAuth('bob', NULL_PREFS)
    expect(reopened.getSnapshot().theme).toEqual(DEFAULT_THEME)
    expect(reopened.getSnapshot().effects).toEqual(DEFAULT_EFFECTS)
    expect(h.backend.calls).toHaveLength(2)
  })

  it('搬失败后改外观（打卡横线）成功写标记：新建 store 换人登录不会搬', async () => {
    const h = createHarness()
    h.seedTheme(PINK_DARK)
    h.seedFlat(true)
    h.store.setAuth('alice', NULL_PREFS)
    h.backend.rejectNext()
    await flushAsync()
    expect(h.isSynced()).toBe(false)

    h.store.updateEffects({ strike: 'marker' })
    expect(h.backend.calls).toHaveLength(2)
    expect(h.backend.calls[1]).toEqual({ effects: { strike: 'marker' } })
    h.backend.resolveNext()
    await flushAsync()
    expect(h.isSynced()).toBe(true)

    const reopened = h.reopenStore()
    reopened.setAuth('bob', NULL_PREFS)
    expect(reopened.getSnapshot().theme).toEqual(DEFAULT_THEME)
    expect(reopened.getSnapshot().effects).toEqual(DEFAULT_EFFECTS)
    expect(h.backend.calls).toHaveLength(2)
  })
})

describe('不是用户点的保存也悄悄来', () => {
  it('旧主题搬到服务器用悄悄保存的请求；用户自己改颜色照旧走普通请求', async () => {
    const h = createHarness()
    h.seedTheme(PINK_DARK)
    const silentCalls: PrefsPatch[] = []
    const normalCalls: PrefsPatch[] = []
    const store = createPrefsStore({
      ...h.storeDepsForTest,
      patchPrefs: (patch) => {
        normalCalls.push(patch)
        return Promise.resolve(h.backend.response)
      },
      patchPrefsSilent: (patch) => {
        silentCalls.push(patch)
        return Promise.resolve(h.backend.response)
      },
    })
    store.setAuth('alice', NULL_PREFS)
    await flushAsync()
    expect(silentCalls).toEqual([{ theme: PINK_DARK }])
    expect(normalCalls).toEqual([])

    store.setTheme(GREEN_LIGHT)
    await flushAsync()
    expect(normalCalls).toEqual([{ theme: GREEN_LIGHT }])
  })

  it('跨年自动记下的年份用悄悄保存的请求；别的节日设置照旧', async () => {
    const h = createHarness()
    const silentCalls: PrefsPatch[] = []
    const normalCalls: PrefsPatch[] = []
    const store = createPrefsStore({
      ...h.storeDepsForTest,
      patchPrefs: (patch) => {
        normalCalls.push(patch)
        return Promise.resolve(h.backend.response)
      },
      patchPrefsSilent: (patch) => {
        silentCalls.push(patch)
        return Promise.resolve(h.backend.response)
      },
    })
    store.setAuth('alice', {
      theme: DEFAULT_THEME,
      effects: DEFAULT_EFFECTS,
    })
    await flushAsync()
    store.updateEffects({ festivalNewYear: 2027 })
    await flushAsync()
    expect(silentCalls).toEqual([{ effects: { festivalNewYear: 2027 } }])
    expect(normalCalls).toEqual([])

    store.updateEffects({ festivalSway: true })
    await flushAsync()
    expect(normalCalls).toEqual([{ effects: { festivalSway: true } }])
  })
})

describe('换人登录', () => {
  it('甲改设置还没存完就退出，乙登录看到默认值且不替乙发请求', async () => {
    const h = createHarness()
    h.store.setAuth('alice', NULL_PREFS)
    h.store.setTheme(PINK_DARK)
    expect(h.backend.calls).toEqual([{ theme: PINK_DARK }])
    expect(h.getThemeCache()).toEqual(PINK_DARK)

    h.store.signOut()
    h.store.setAuth('bob', NULL_PREFS)
    expect(h.store.getSnapshot().theme).toEqual(DEFAULT_THEME)
    expect(h.store.getSnapshot().effects).toEqual(DEFAULT_EFFECTS)
    expect(h.appliedThemes.at(-1)).toEqual(DEFAULT_THEME)
    expect(h.getThemeCache()).toEqual(DEFAULT_THEME)
    expect(h.getFlatCache()).toBe(false)
    expect(h.backend.calls).toHaveLength(1)

    // 甲那条请求迟到失败也不能影响乙。
    h.backend.rejectNext(new ApiError(401, 'UNAUTHORIZED', '请先登录'))
    await flushAsync()
    expect(h.store.getSnapshot().theme).toEqual(DEFAULT_THEME)
    expect(h.store.getSnapshot().toast).toBeNull()
    expect(h.backend.calls).toHaveLength(1)
  })

  it('甲改颜色时登录过期，乙登录后甲的 401 迟到也不弹提示、不替乙保存', async () => {
    const h = createHarness()
    h.store.setAuth('alice', NULL_PREFS)
    h.store.setTheme(PINK_DARK)
    const lateRequest = h.backend.pending.shift()
    expect(lateRequest).toBeDefined()

    // 登录过期走 signOut。
    h.store.signOut()
    h.store.setAuth('bob', NULL_PREFS)
    expect(h.isSynced()).toBe(true)
    expect(h.store.getSnapshot().theme).toEqual(DEFAULT_THEME)
    expect(h.store.getSnapshot().effects).toEqual(DEFAULT_EFFECTS)
    expect(h.backend.calls).toHaveLength(1)

    lateRequest?.reject(new ApiError(401, 'UNAUTHORIZED', '请先登录'))
    await flushAsync()
    expect(h.store.getSnapshot().theme).toEqual(DEFAULT_THEME)
    expect(h.store.getSnapshot().toast).toBeNull()
    expect(h.backend.calls).toHaveLength(1)
  })

  it('登录过期时同样写标记，之后换人登录不搬甲的颜色', () => {
    const h = createHarness()
    h.store.setAuth('alice', NULL_PREFS)
    h.store.setTheme(PINK_DARK)
    h.setSynced(false)
    h.store.signOut()
    expect(h.isSynced()).toBe(true)
    h.store.setAuth('bob', NULL_PREFS)
    expect(h.store.getSnapshot().theme).toEqual(DEFAULT_THEME)
    expect(h.backend.calls).toEqual([{ theme: PINK_DARK }])
  })

  it('搬失败后甲改颜色存成功、没退出，新建 store 换乙登录也是默认值', async () => {
    const h = createHarness()
    h.seedTheme(PINK_DARK)
    h.seedFlat(true)
    h.store.setAuth('alice', NULL_PREFS)
    h.backend.rejectNext()
    await flushAsync()
    expect(h.isSynced()).toBe(false)

    h.store.setTheme(GREEN_LIGHT)
    h.backend.resolveNext()
    await flushAsync()
    expect(h.isSynced()).toBe(true)

    const reopened = h.reopenStore()
    reopened.setAuth('bob', NULL_PREFS)
    expect(reopened.getSnapshot().theme).toEqual(DEFAULT_THEME)
    expect(reopened.getSnapshot().effects).toEqual(DEFAULT_EFFECTS)
    expect(h.backend.calls).toHaveLength(2)
  })
})

describe('保存队列', () => {
  it('先改界面再发请求；失败回退到服务器确认值（颜色、缓存、开关一起），并弹提示', async () => {
    const h = createHarness()
    h.setSynced(true)
    h.store.setAuth('alice', {
      theme: DEFAULT_THEME,
      effects: DEFAULT_EFFECTS,
    })
    h.store.setTheme(PINK_DARK)
    expect(h.store.getSnapshot().theme).toEqual(PINK_DARK)
    expect(h.getThemeCache()).toEqual(PINK_DARK)
    expect(h.appliedThemes.at(-1)).toEqual(PINK_DARK)
    h.store.updateEffects({ noteFlat: true })
    // theme 请求还在路上，说明请求是排队一次一个
    expect(h.backend.calls).toHaveLength(1)
    expect(h.backend.calls[0]).toEqual({ theme: PINK_DARK })
    h.backend.rejectNext()
    await flushAsync()
    expect(h.store.getSnapshot().theme).toEqual(DEFAULT_THEME)
    expect(h.getThemeCache()).toEqual(DEFAULT_THEME)
    expect(h.appliedThemes.at(-1)).toEqual(DEFAULT_THEME)
    expect(h.store.getSnapshot().toast).not.toBeNull()
    // 队列里的下一项发出去，noteFlat 保持改后的值
    expect(h.backend.calls).toHaveLength(2)
    expect(h.store.getSnapshot().effects.noteFlat).toBe(true)
  })

  it('失败时后面还有同一项更新的改动在排队：不冲掉新改动，只发最新的', async () => {
    const h = createHarness()
    h.setSynced(true)
    h.store.setAuth('alice', {
      theme: DEFAULT_THEME,
      effects: DEFAULT_EFFECTS,
    })
    h.store.setTheme(PINK_DARK)
    expect(h.backend.calls).toHaveLength(1)
    // 第一项还在路上时又改两次：排队里只留最新的绿色
    h.store.setTheme(GREEN_LIGHT)
    h.store.setTheme({ v: 1, marker: 'blue', base: 'dark' })
    expect(h.backend.calls).toHaveLength(1)
    h.backend.rejectNext()
    await flushAsync()
    // 第一项失败不能把后面排队的蓝色冲掉
    expect(h.store.getSnapshot().theme).toEqual({
      v: 1,
      marker: 'blue',
      base: 'dark',
    })
    expect(h.store.getSnapshot().toast).toBeNull()
    expect(h.backend.calls).toHaveLength(2)
    expect(h.backend.calls[1]).toEqual({
      theme: { v: 1, marker: 'blue', base: 'dark' },
    })
    h.backend.resolveNext()
    await flushAsync()
    expect(h.store.getSnapshot().theme).toEqual({
      v: 1,
      marker: 'blue',
      base: 'dark',
    })
  })

  it('排队时同一项再次改动只保留最新的一个请求', async () => {
    const h = createHarness()
    h.setSynced(true)
    h.store.setAuth('alice', {
      theme: DEFAULT_THEME,
      effects: DEFAULT_EFFECTS,
    })
    h.store.updateEffects({ strike: 'marker' })
    expect(h.backend.calls).toEqual([{ effects: { strike: 'marker' } }])
    h.store.updateEffects({ noteFlat: true })
    h.store.updateEffects({ noteFlat: false })
    expect(h.backend.calls).toHaveLength(1)
    h.backend.resolveNext()
    await flushAsync()
    expect(h.backend.calls).toHaveLength(2)
    expect(h.backend.calls[1]).toEqual({ effects: { noteFlat: false } })
    h.backend.resolveNext()
    await flushAsync()
    expect(h.store.getSnapshot().effects).toEqual({
      ...DEFAULT_EFFECTS,
      strike: 'marker',
      monthTurn: 'turn',
      noteFlat: false,
    })
  })

  it('退出登录或换人登录后，旧请求的结果和失败都不能影响新登录的人', async () => {
    const h = createHarness()
    h.setSynced(true)
    h.store.setAuth('alice', {
      theme: DEFAULT_THEME,
      effects: DEFAULT_EFFECTS,
    })
    h.store.setTheme(PINK_DARK)
    const oldPending = h.backend.pending.shift()
    expect(oldPending).toBeDefined()

    h.store.signOut()
    h.store.setAuth('bob', {
      theme: GREEN_LIGHT,
      effects: { ...DEFAULT_EFFECTS, strike: 'pen', monthTurn: 'turn', noteFlat: false },
    })
    expect(h.store.getSnapshot().theme).toEqual(GREEN_LIGHT)
    // 旧请求迟到的结果不能改掉新用户
    h.backend.response = {
      theme: PINK_DARK,
      effects: DEFAULT_EFFECTS,
      notify: DEFAULT_NOTIFY,
      calendar: { customTimes: [], customDates: [] },
    }
    oldPending?.resolve(h.backend.response)
    await flushAsync()
    expect(h.store.getSnapshot().theme).toEqual(GREEN_LIGHT)
    expect(h.store.getSnapshot().toast).toBeNull()
    expect(h.store.getSnapshot().notify).toBeNull()
  })

  it('换人登录后，旧请求失败也不能回退新用户的值或弹提示', async () => {
    const h = createHarness()
    h.setSynced(true)
    h.store.setAuth('alice', {
      theme: DEFAULT_THEME,
      effects: DEFAULT_EFFECTS,
    })
    h.store.setTheme(PINK_DARK)
    const oldPending = h.backend.pending.shift()
    expect(oldPending).toBeDefined()
    h.store.signOut()
    h.store.setAuth('bob', {
      theme: GREEN_LIGHT,
      effects: { ...DEFAULT_EFFECTS, strike: 'pen', monthTurn: 'turn', noteFlat: false },
    })
    oldPending?.reject(new Error('old failure'))
    await flushAsync()
    expect(h.store.getSnapshot().theme).toEqual(GREEN_LIGHT)
    expect(h.store.getSnapshot().toast).toBeNull()
    expect(h.backend.calls).toHaveLength(1)
  })

  it('401 走现有的登录已过期，不另外弹没存上的提示', async () => {
    const h = createHarness()
    h.setSynced(true)
    h.store.setAuth('alice', {
      theme: DEFAULT_THEME,
      effects: DEFAULT_EFFECTS,
    })
    h.store.setTheme(PINK_DARK)
    h.backend.rejectNext(new ApiError(401, 'UNAUTHORIZED', '请先登录'))
    await flushAsync()
    expect(h.store.getSnapshot().toast).toBeNull()
  })

  it('被中断的请求不弹没存上的提示', async () => {
    const h = createHarness()
    h.setSynced(true)
    h.store.setAuth('alice', {
      theme: DEFAULT_THEME,
      effects: DEFAULT_EFFECTS,
    })
    h.store.setTheme(PINK_DARK)
    const aborted = Object.assign(new Error('请求已取消'), {
      name: 'AbortError',
    })
    h.backend.rejectNext(aborted)
    await flushAsync()
    expect(h.store.getSnapshot().toast).toBeNull()
  })

  it('提醒和常用时间失败也只回退这一项，并弹提示', async () => {
    const h = createHarness()
    h.setSynced(true)
    h.store.setAuth('alice', {
      theme: DEFAULT_THEME,
      effects: DEFAULT_EFFECTS,
    })
    const loaded: PrefsResponse = {
      theme: DEFAULT_THEME,
      effects: DEFAULT_EFFECTS,
      notify: DEFAULT_NOTIFY,
      calendar: { customTimes: ['08:25'], customDates: [] },
    }
    h.store.setLoadedPrefs(loaded)
    const nextNotify: Notify = {
      ...DEFAULT_NOTIFY,
      summary: { enabled: false, time: '08:00' },
    }
    h.store.updateNotify('summary', nextNotify.summary)
    expect(h.store.getSnapshot().notify?.summary).toEqual({
      enabled: false,
      time: '08:00',
    })
    h.backend.rejectNext()
    await flushAsync()
    expect(h.store.getSnapshot().notify?.summary).toEqual(DEFAULT_NOTIFY.summary)
    expect(h.store.getSnapshot().toast).not.toBeNull()

    h.store.dismissToast()
    expect(h.store.getSnapshot().toast).toBeNull()
    h.store.updateCustomTimes(['09:30'])
    expect(h.store.getSnapshot().customTimes).toEqual(['09:30'])
    h.backend.rejectNext()
    await flushAsync()
    expect(h.store.getSnapshot().customTimes).toEqual(['08:25'])
  })

  it('弹窗开着时常用时间失败走页面内提示，关了弹窗才弹提示条', async () => {
    const h = createHarness()
    h.setSynced(true)
    h.store.setAuth('alice', {
      theme: DEFAULT_THEME,
      effects: DEFAULT_EFFECTS,
    })
    const loaded: PrefsResponse = {
      theme: DEFAULT_THEME,
      effects: DEFAULT_EFFECTS,
      notify: DEFAULT_NOTIFY,
      calendar: { customTimes: [], customDates: [] },
    }
    h.store.setLoadedPrefs(loaded)
    let sheetOpen = true
    let inlineCount = 0
    h.store.updateCustomTimes(['09:30'], {
      inlineFailure: () => sheetOpen,
      onInlineFailure: () => {
        inlineCount += 1
      },
    })
    h.backend.rejectNext()
    await flushAsync()
    expect(inlineCount).toBe(1)
    expect(h.store.getSnapshot().toast).toBeNull()
    expect(h.store.getSnapshot().customTimes).toEqual([])

    sheetOpen = false
    h.store.updateCustomTimes(['09:30'], {
      inlineFailure: () => sheetOpen,
      onInlineFailure: () => {
        inlineCount += 1
      },
    })
    h.backend.rejectNext()
    await flushAsync()
    expect(inlineCount).toBe(1)
    expect(h.store.getSnapshot().toast).not.toBeNull()
    expect(h.store.getSnapshot().customTimes).toEqual([])
  })

  it('15 秒没有回应就算失败并回退', async () => {
    vi.useFakeTimers()
    const h = createHarness()
    h.setSynced(true)
    h.store.setAuth('alice', {
      theme: DEFAULT_THEME,
      effects: DEFAULT_EFFECTS,
    })
    h.store.setTheme(PINK_DARK)
    expect(h.store.getSnapshot().theme).toEqual(PINK_DARK)
    vi.advanceTimersByTime(PREFS_SAVE_TIMEOUT_MS)
    await flushAsync()
    await flushAsync()
    expect(h.store.getSnapshot().theme).toEqual(DEFAULT_THEME)
    expect(h.store.getSnapshot().toast).not.toBeNull()
  })
})


describe('节日装扮设置', () => {
  it('8 格每次只改一格时只发这一格的补丁，其他格不变', async () => {
    const h = createHarness()
    h.setSynced(true)
    h.store.setAuth('alice', { theme: DEFAULT_THEME, effects: DEFAULT_EFFECTS })
    const patches: [keyof typeof DEFAULT_EFFECTS, unknown][] = [
      ['festival', false],
      ['festivalSway', false],
      ['festivalDrift', false],
      ['festivalFireworks', false],
      ['festivalPile', 'slow'],
      ['festivalForever', 'spring'],
      ['festivalSolo', true],
      ['festivalNewYear', 2027],
    ]
    for (const [field, value] of patches) {
      h.store.updateEffects({ [field]: value } as Partial<typeof DEFAULT_EFFECTS>)
      const call = h.backend.calls.at(-1)
      expect(call, String(field)).toEqual({ effects: { [field]: value } })
      h.backend.resolveNext()
      await flushAsync()
      expect(h.store.getSnapshot().effects[field]).toBe(value)
    }
    expect(h.store.getSnapshot().effects).toEqual({
      ...DEFAULT_EFFECTS,
      festival: false,
      festivalSway: false,
      festivalDrift: false,
      festivalFireworks: false,
      festivalPile: 'slow',
      festivalForever: 'spring',
      festivalSolo: true,
      festivalNewYear: 2027,
    })
  })

  it('连着快改两格：排队两次请求，两格都存上', async () => {
    const h = createHarness()
    h.setSynced(true)
    h.store.setAuth('alice', { theme: DEFAULT_THEME, effects: DEFAULT_EFFECTS })
    h.store.updateEffects({ festivalSway: false })
    h.store.updateEffects({ festivalPile: 'fast' })
    expect(h.backend.calls).toEqual([{ effects: { festivalSway: false } }])
    h.backend.resolveNext()
    await flushAsync()
    expect(h.backend.calls).toEqual([
      { effects: { festivalSway: false } },
      { effects: { festivalPile: 'fast' } },
    ])
    h.backend.resolveNext()
    await flushAsync()
    expect(h.store.getSnapshot().effects.festivalSway).toBe(false)
    expect(h.store.getSnapshot().effects.festivalPile).toBe('fast')
    expect(h.backend.response.effects.festivalSway).toBe(false)
    expect(h.backend.response.effects.festivalPile).toBe('fast')
  })

  it('festivalNewYear 没存上不弹提示条，这次打开期间也不回退', async () => {
    const h = createHarness()
    h.setSynced(true)
    h.store.setAuth('alice', { theme: DEFAULT_THEME, effects: DEFAULT_EFFECTS })
    h.store.updateEffects({ festivalNewYear: 2027 })
    expect(h.backend.calls).toEqual([
      { effects: { festivalNewYear: 2027 } },
    ])
    h.backend.rejectNext()
    await flushAsync()
    expect(h.store.getSnapshot().toast).toBeNull()
    expect(h.store.getSnapshot().effects.festivalNewYear).toBe(2027)
  })

  it('普通节日设置没存上仍退回并弹提示条', async () => {
    const h = createHarness()
    h.setSynced(true)
    h.store.setAuth('alice', { theme: DEFAULT_THEME, effects: DEFAULT_EFFECTS })
    h.store.updateEffects({ festivalSway: false })
    h.store.updateEffects({ festivalNewYear: 2027 })
    h.backend.rejectNext()
    await flushAsync()
    expect(h.store.getSnapshot().toast).not.toBeNull()
    expect(h.store.getSnapshot().effects.festivalSway).toBe(true)
    h.backend.resolveNext()
    await flushAsync()
    expect(h.store.getSnapshot().effects.festivalNewYear).toBe(2027)
  })

  it('换人登录换成新的人的节日设置', () => {
    const h = createHarness()
    h.setSynced(true)
    h.store.setAuth('alice', {
      theme: DEFAULT_THEME,
      effects: { ...DEFAULT_EFFECTS, festivalForever: 'spring', festivalSolo: true },
    })
    expect(h.store.getSnapshot().effects.festivalForever).toBe('spring')
    expect(h.store.getSnapshot().effects.festivalSolo).toBe(true)
    h.store.signOut()
    h.store.setAuth('bob', { theme: DEFAULT_THEME, effects: DEFAULT_EFFECTS })
    expect(h.store.getSnapshot().effects.festivalForever).toBe('none')
    expect(h.store.getSnapshot().effects.festivalSolo).toBe(false)
  })
})

describe('列表样子设置', () => {
  it('改成日期在左只发 listStyle；换人登录后回到默认卡片，不串', async () => {
    const h = createHarness()
    h.setSynced(true)
    h.store.setAuth('alice', {
      theme: DEFAULT_THEME,
      effects: DEFAULT_EFFECTS,
    })
    expect(h.store.getSnapshot().effects.listStyle).toBe('card')
    h.store.updateEffects({ listStyle: 'side' })
    expect(h.store.getSnapshot().effects.listStyle).toBe('side')
    expect(h.backend.calls).toEqual([
      { effects: { listStyle: 'side' } },
    ])
    h.backend.resolveNext()
    await flushAsync()
    expect(h.store.getSnapshot().effects.listStyle).toBe('side')
    h.store.setAuth('bob', {
      theme: DEFAULT_THEME,
      effects: { ...DEFAULT_EFFECTS },
    })
    expect(h.store.getSnapshot().effects.listStyle).toBe('card')
  })
})

describe('日视图换天设置', () => {
  it('改成平移只发 dayTurn；换人登录后回到默认按钮，不串', async () => {
    const h = createHarness()
    h.setSynced(true)
    h.store.setAuth('alice', {
      theme: DEFAULT_THEME,
      effects: DEFAULT_EFFECTS,
    })
    expect(h.store.getSnapshot().effects.dayTurn).toBe('button')
    h.store.updateEffects({ dayTurn: 'slide' })
    expect(h.store.getSnapshot().effects.dayTurn).toBe('slide')
    expect(h.backend.calls).toEqual([{ effects: { dayTurn: 'slide' } }])
    h.backend.resolveNext()
    await flushAsync()
    expect(h.store.getSnapshot().effects.dayTurn).toBe('slide')
    h.store.setAuth('bob', {
      theme: DEFAULT_THEME,
      effects: { ...DEFAULT_EFFECTS },
    })
    expect(h.store.getSnapshot().effects.dayTurn).toBe('button')
  })
})

describe('放假标记设置', () => {
  it('改画法只发 holidayPen，改颜色只发 holidayInk，另一格不变', async () => {
    const h = createHarness()
    h.setSynced(true)
    h.store.setAuth('alice', {
      theme: DEFAULT_THEME,
      effects: DEFAULT_EFFECTS,
    })
    expect(h.store.getSnapshot().effects.holidayPen).toBe('wide')
    expect(h.store.getSnapshot().effects.holidayInk).toBe('green')
    h.store.updateEffects({ holidayPen: 'thin' })
    expect(h.store.getSnapshot().effects.holidayPen).toBe('thin')
    expect(h.store.getSnapshot().effects.holidayInk).toBe('green')
    expect(h.backend.calls).toEqual([
      { effects: { holidayPen: 'thin' } },
    ])
    h.backend.resolveNext()
    await flushAsync()
    h.store.updateEffects({ holidayInk: 'blue' })
    expect(h.store.getSnapshot().effects.holidayPen).toBe('thin')
    expect(h.store.getSnapshot().effects.holidayInk).toBe('blue')
    expect(h.backend.calls).toEqual([
      { effects: { holidayPen: 'thin' } },
      { effects: { holidayInk: 'blue' } },
    ])
    h.backend.resolveNext()
    await flushAsync()
    expect(h.store.getSnapshot().effects).toEqual({
      ...DEFAULT_EFFECTS,
      holidayPen: 'thin',
      holidayInk: 'blue',
    })
  })

  it('没存上只退回失败的那一格并提示，另一格保留', async () => {
    const h = createHarness()
    h.setSynced(true)
    h.store.setAuth('alice', {
      theme: DEFAULT_THEME,
      effects: DEFAULT_EFFECTS,
    })
    h.store.updateEffects({ holidayPen: 'thin' })
    h.backend.resolveNext()
    await flushAsync()
    h.store.updateEffects({ holidayInk: 'blue' })
    h.backend.rejectNext()
    await flushAsync()
    expect(h.store.getSnapshot().toast).not.toBeNull()
    expect(h.store.getSnapshot().effects.holidayPen).toBe('thin')
    expect(h.store.getSnapshot().effects.holidayInk).toBe('green')
  })

  it('连着快点几次同一格：最后停在最后选的，只多发一次', async () => {
    const h = createHarness()
    h.setSynced(true)
    h.store.setAuth('alice', {
      theme: DEFAULT_THEME,
      effects: DEFAULT_EFFECTS,
    })
    h.store.updateEffects({ holidayPen: 'thin' })
    h.store.updateEffects({ holidayPen: 'wide' })
    h.store.updateEffects({ holidayPen: 'thin' })
    expect(h.store.getSnapshot().effects.holidayPen).toBe('thin')
    expect(h.backend.calls).toEqual([
      { effects: { holidayPen: 'thin' } },
    ])
    h.backend.resolveNext()
    await flushAsync()
    expect(h.store.getSnapshot().effects.holidayPen).toBe('thin')
    expect(h.backend.calls).toEqual([
      { effects: { holidayPen: 'thin' } },
      { effects: { holidayPen: 'thin' } },
    ])
    h.backend.resolveNext()
    await flushAsync()
    expect(h.store.getSnapshot().effects.holidayPen).toBe('thin')
  })

  it('服务器旧数据没有这两格时读成宽笔绿，别的格不受影响', () => {
    const h = createHarness()
    h.setSynced(true)
    h.store.setAuth('alice', {
      theme: DEFAULT_THEME,
      effects: {
        ...DEFAULT_EFFECTS,
        strike: 'marker',
        holidayPen: undefined,
        holidayInk: undefined,
      } as unknown as typeof DEFAULT_EFFECTS,
    })
    expect(h.store.getSnapshot().effects.holidayPen).toBe('wide')
    expect(h.store.getSnapshot().effects.holidayInk).toBe('green')
    expect(h.store.getSnapshot().effects.strike).toBe('marker')
  })
})

describe('悄悄存时区', () => {
  it('和存着的一样不发；不一样只 PATCH tz、不弹提示、别的设置不变', async () => {
    const h = createHarness()
    h.store.setAuth('alice', NULL_PREFS)
    h.store.setLoadedPrefs({
      ...h.backend.response,
      notify: { ...DEFAULT_NOTIFY, tz: 'Asia/Shanghai', summary: { enabled: true, time: '09:30' } },
    })
    const callsBefore = h.backend.calls.length
    await h.store.syncTimezone('Asia/Shanghai')
    expect(h.backend.calls.length).toBe(callsBefore)

    await h.store.syncTimezone('America/Los_Angeles')
    expect(h.backend.calls.length).toBe(callsBefore + 1)
    expect(h.backend.calls.at(-1)).toEqual({
      notify: { tz: 'America/Los_Angeles' },
    })
    h.backend.resolveNext({
      ...h.backend.response,
      notify: {
        ...h.backend.response.notify,
        tz: 'America/Los_Angeles',
        summary: { enabled: true, time: '09:30' },
      },
    })
    await flushAsync()
    expect(h.store.getSnapshot().notify?.tz).toBe('America/Los_Angeles')
    expect(h.store.getSnapshot().notify?.summary.time).toBe('09:30')
    expect(h.store.getSnapshot().toast).toBeNull()
  })

  it('没存上不弹提示、不改界面，下次再试', async () => {
    const h = createHarness()
    h.store.setAuth('alice', NULL_PREFS)
    h.store.setLoadedPrefs({
      ...h.backend.response,
      notify: { ...DEFAULT_NOTIFY, tz: 'Asia/Shanghai' },
    })
    await h.store.syncTimezone('UTC')
    expect(h.backend.calls.at(-1)).toEqual({ notify: { tz: 'UTC' } })
    h.backend.rejectNext()
    await flushAsync()
    expect(h.store.getSnapshot().toast).toBeNull()
    expect(h.store.getSnapshot().notify?.tz).toBe('Asia/Shanghai')
    await h.store.syncTimezone('UTC')
    expect(h.backend.calls).toHaveLength(2)
  })

  it('断网不发请求', async () => {
    const h = createHarness()
    let online = true
    const offlineStore = createPrefsStore({
      ...h.storeDepsForTest,
      isOnline: () => online,
    })
    offlineStore.setAuth('alice', NULL_PREFS)
    offlineStore.setLoadedPrefs({
      ...h.backend.response,
      notify: { ...DEFAULT_NOTIFY, tz: 'Asia/Shanghai' },
    })
    online = false
    await offlineStore.syncTimezone('UTC')
    expect(h.backend.calls).toEqual([])
  })

  it('取设置有时限：超时后清掉正在存，下次还能存时区', async () => {
    vi.useFakeTimers()
    const h = createHarness()
    let hold = true
    let gets = 0
    const store = createPrefsStore({
      ...h.storeDepsForTest,
      getPrefs: () => {
        gets += 1
        return hold
          ? new Promise<PrefsResponse>(() => {})
          : Promise.resolve(h.backend.response)
      },
      timeoutMs: 1000,
    })
    store.setAuth('alice', NULL_PREFS)
    void store.syncTimezone('UTC')
    await flushAsync()
    expect(gets).toBe(1)
    expect(h.backend.calls).toEqual([])
    await vi.advanceTimersByTimeAsync(1000)
    await flushAsync()
    hold = false
    await store.syncTimezone('UTC')
    await flushAsync()
    expect(gets).toBe(2)
    expect(h.backend.calls).toEqual([{ notify: { tz: 'UTC' } }])
  })

  it('换人登录和退出时清掉正在存，前一个人的取设置不卡住新用户', async () => {
    const h = createHarness()
    let hold = true
    let gets = 0
    const store = createPrefsStore({
      ...h.storeDepsForTest,
      getPrefs: () => {
        gets += 1
        return hold
          ? new Promise<PrefsResponse>(() => {})
          : Promise.resolve(h.backend.response)
      },
    })
    store.setAuth('alice', NULL_PREFS)
    void store.syncTimezone('UTC')
    await flushAsync()
    expect(gets).toBe(1)

    hold = false
    store.signOut()
    store.setAuth('bob', NULL_PREFS)
    await store.syncTimezone('UTC')
    await flushAsync()
    expect(gets).toBe(2)
    expect(h.backend.calls).toEqual([{ notify: { tz: 'UTC' } }])
  })
})


describe('花期设置：period_items 整组和 calendar.showPeriodDots', () => {
  it('改一样存一样：只带这一项；加载和保存后快照与服务器一致', async () => {
    const h = createHarness()
    h.setSynced(true)
    h.store.setAuth('alice', {
      theme: DEFAULT_THEME,
      effects: DEFAULT_EFFECTS,
    })
    h.store.setLoadedPrefs({
      theme: DEFAULT_THEME,
      effects: DEFAULT_EFFECTS,
      notify: DEFAULT_NOTIFY,
      period_items: {
        ...DEFAULT_PERIOD_ITEMS,
        usualCycleDays: 31,
        usualPeriodDays: 4,
        intimacy: true,
        flowHandle: 'cloud',
      },
      calendar: { customTimes: [], customDates: [], showPeriodDots: false },
    })
    h.backend.response = {
      ...h.backend.response,
      period_items: {
        ...DEFAULT_PERIOD_ITEMS,
        usualCycleDays: 31,
        usualPeriodDays: 4,
        intimacy: true,
        flowHandle: 'cloud',
      },
      calendar: { ...h.backend.response.calendar, showPeriodDots: false },
    }
    expect(h.store.getSnapshot().periodItems).toMatchObject({
      usualCycleDays: 31,
      usualPeriodDays: 4,
      intimacy: true,
      flowHandle: 'cloud',
    })
    expect(h.store.getSnapshot().showPeriodDots).toBe(false)

    h.store.updatePeriodItems({ flow: false })
    expect(h.store.getSnapshot().periodItems.flow).toBe(false)
    expect(h.backend.calls.at(-1)).toEqual({ period_items: { flow: false } })
    h.backend.resolveNext()
    await flushAsync()
    expect(h.store.getSnapshot().periodItems.flow).toBe(false)

    h.store.updatePeriodItems({ usualCycleDays: 30 })
    expect(h.store.getSnapshot().periodItems.usualCycleDays).toBe(30)
    expect(h.backend.calls.at(-1)).toEqual({
      period_items: { usualCycleDays: 30, usualPeriodDays: 4 },
    })
    h.backend.resolveNext()
    await flushAsync()

    h.store.updateShowPeriodDots(true)
    expect(h.store.getSnapshot().showPeriodDots).toBe(true)
    expect(h.backend.calls.at(-1)).toEqual({
      calendar: { showPeriodDots: true },
    })
    h.backend.resolveNext()
    await flushAsync()
    expect(h.store.getSnapshot().showPeriodDots).toBe(true)
  })

  it('没存上只退回这一项并提示；别的设置不受影响', async () => {
    const h = createHarness()
    h.setSynced(true)
    h.store.setAuth('alice', {
      theme: DEFAULT_THEME,
      effects: DEFAULT_EFFECTS,
    })
    h.store.setLoadedPrefs({
      theme: DEFAULT_THEME,
      effects: DEFAULT_EFFECTS,
      notify: DEFAULT_NOTIFY,
      period_items: { ...DEFAULT_PERIOD_ITEMS, flow: true },
      calendar: { customTimes: [], customDates: [], showPeriodDots: true },
    })
    h.store.updatePeriodItems({ flow: false, mood: false })
    expect(h.store.getSnapshot().periodItems.flow).toBe(false)
    h.backend.rejectNext()
    await flushAsync()
    expect(h.store.getSnapshot().periodItems.flow).toBe(true)
    expect(h.store.getSnapshot().periodItems.mood).toBe(true)
    expect(h.store.getSnapshot().toast).not.toBeNull()

    h.store.dismissToast()
    h.store.updateShowPeriodDots(false)
    h.backend.rejectNext()
    await flushAsync()
    expect(h.store.getSnapshot().showPeriodDots).toBe(true)
    expect(h.store.getSnapshot().toast).not.toBeNull()
  })

  it('同一项连着改只留最新的；换人退出回到默认值', async () => {
    const h = createHarness()
    h.setSynced(true)
    h.store.setAuth('alice', {
      theme: DEFAULT_THEME,
      effects: DEFAULT_EFFECTS,
    })
    h.store.setLoadedPrefs({
      theme: DEFAULT_THEME,
      effects: DEFAULT_EFFECTS,
      notify: DEFAULT_NOTIFY,
      period_items: { ...DEFAULT_PERIOD_ITEMS },
      calendar: { customTimes: [], customDates: [], showPeriodDots: true },
    })
    h.store.updatePeriodItems({ usualPeriodDays: 6 })
    h.store.updatePeriodItems({ usualPeriodDays: 7 })
    expect(h.backend.calls).toHaveLength(1)
    h.backend.resolveNext()
    await flushAsync()
    expect(h.backend.calls).toHaveLength(2)
    expect(h.backend.calls[1]).toEqual({
      period_items: { usualPeriodDays: 7 },
    })
    h.backend.resolveNext()
    await flushAsync()
    expect(h.store.getSnapshot().periodItems.usualPeriodDays).toBe(7)

    h.store.signOut()
    expect(h.store.getSnapshot().periodItems).toEqual(DEFAULT_PERIOD_ITEMS)
    expect(h.store.getSnapshot().showPeriodDots).toBe(true)
  })
})
