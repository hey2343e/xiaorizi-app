import { describe, expect, it } from 'vitest'
import {
  DEFAULT_EFFECTS,
  DEFAULT_NOTIFY,
  DEFAULT_THEME,
} from '../../../shared/schemas/index.ts'
import type { CustomDate } from '../../../shared/logic/dateTime.ts'
import {
  createPrefsStore,
  type PrefsPatch,
  type PrefsResponse,
} from './prefsStore.ts'

interface FakeCall {
  patch: PrefsPatch
  resolve: (value: PrefsResponse) => void
  reject: (error: unknown) => void
}

function createHarness() {
  const response: PrefsResponse = {
    theme: DEFAULT_THEME,
    effects: DEFAULT_EFFECTS,
    notify: DEFAULT_NOTIFY,
    calendar: { customTimes: ['08:25'], customDates: [{ n: 3, unit: 'day' }] },
  }
  const calls: FakeCall[] = []
  let themeCache = DEFAULT_THEME
  const store = createPrefsStore({
    readThemeCache: () => themeCache,
    hasThemeCache: () => true,
    saveThemeCache: (theme) => {
      themeCache = theme
    },
    readNoteFlatCache: () => false,
    hasNoteFlatCache: () => false,
    saveNoteFlatCache: () => undefined,
    hasSynced: () => true,
    markSynced: () => undefined,
    applyTheme: () => undefined,
    getPrefs: async () => response,
    patchPrefs: (patch) =>
      new Promise<PrefsResponse>((resolve, reject) => {
        calls.push({ patch, resolve, reject })
      }),
    timeoutMs: 5000,
  })
  return { store, calls, response }
}

async function flush(): Promise<void> {
  for (let index = 0; index < 10; index += 1) await Promise.resolve()
}

function merge(base: PrefsResponse, patch: PrefsPatch): PrefsResponse {
  return {
    ...base,
    calendar: {
      customTimes: patch.calendar?.customTimes ?? base.calendar.customTimes,
      customDates: patch.calendar?.customDates ?? base.calendar.customDates,
    },
  }
}

const DATES: CustomDate[] = [{ n: 2, unit: 'week' }]

describe('customDates 和 customTimes 一样', () => {
  it('先改界面，只发带了的 customDates，成功后用服务器回来的值', async () => {
    const h = createHarness()
    h.store.setAuth('alice', { theme: DEFAULT_THEME, effects: DEFAULT_EFFECTS })
    h.store.setLoadedPrefs(h.response)
    expect(h.store.getSnapshot().customDates).toEqual([{ n: 3, unit: 'day' }])
    h.store.updateCustomDates(DATES)
    expect(h.store.getSnapshot().customDates).toEqual(DATES)
    expect(h.store.getSnapshot().customTimes).toEqual(['08:25'])
    expect(h.calls[0]?.patch).toEqual({ calendar: { customDates: DATES } })
    const next = merge(h.response, {
      calendar: { customDates: DATES },
    })
    h.calls[0]?.resolve(next)
    await flush()
    expect(h.store.getSnapshot().customDates).toEqual(DATES)
    expect(h.store.getSnapshot().customTimes).toEqual(['08:25'])
  })

  it('没存上弹回来，只回退 customDates，不影响 customTimes', async () => {
    const h = createHarness()
    h.store.setAuth('alice', { theme: DEFAULT_THEME, effects: DEFAULT_EFFECTS })
    h.store.setLoadedPrefs(h.response)
    h.store.updateCustomDates(DATES)
    expect(h.store.getSnapshot().customDates).toEqual(DATES)
    h.calls[0]?.reject(new Error('network'))
    await flush()
    expect(h.store.getSnapshot().customDates).toEqual([{ n: 3, unit: 'day' }])
    expect(h.store.getSnapshot().customTimes).toEqual(['08:25'])
    expect(h.store.getSnapshot().toast).not.toBeNull()
  })

  it('按顺序存：前一个请求还没回来，后一个排队', async () => {
    const h = createHarness()
    h.store.setAuth('alice', { theme: DEFAULT_THEME, effects: DEFAULT_EFFECTS })
    h.store.setLoadedPrefs(h.response)
    h.store.updateCustomTimes(['09:30'])
    h.store.updateCustomDates(DATES)
    expect(h.calls).toHaveLength(1)
    expect(h.calls[0]?.patch).toEqual({ calendar: { customTimes: ['09:30'] } })
    h.calls[0]?.resolve(
      merge(h.response, { calendar: { customTimes: ['09:30'] } }),
    )
    await flush()
    expect(h.calls).toHaveLength(2)
    expect(h.calls[1]?.patch).toEqual({ calendar: { customDates: DATES } })
    const both = {
      ...h.response,
      calendar: { customTimes: ['09:30'], customDates: DATES },
    }
    h.calls[1]?.resolve(both)
    await flush()
    expect(h.store.getSnapshot().customTimes).toEqual(['09:30'])
    expect(h.store.getSnapshot().customDates).toEqual(DATES)
  })

  it('换人登录和退出都把 customDates 清掉', async () => {
    const h = createHarness()
    h.store.setAuth('alice', { theme: DEFAULT_THEME, effects: DEFAULT_EFFECTS })
    h.store.setLoadedPrefs(h.response)
    expect(h.store.getSnapshot().customDates).toEqual([{ n: 3, unit: 'day' }])
    h.store.signOut()
    expect(h.store.getSnapshot().customDates).toBeNull()
    expect(h.store.getSnapshot().customTimes).toBeNull()
    h.store.setAuth('bob', { theme: null, effects: null })
    expect(h.store.getSnapshot().customDates).toBeNull()
  })
})
