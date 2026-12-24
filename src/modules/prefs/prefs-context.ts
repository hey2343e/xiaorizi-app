import { createContext, useContext } from 'react'
import type { Effects, Notify, Theme } from '../../../shared/schemas/index.ts'
import type { CustomDate } from '../../../shared/logic/dateTime.ts'
import type { AuthPrefs, ClientPrefs } from '../../lib/api.ts'
import type { CustomTimesUpdateOptions } from './prefsStore.ts'

export interface PrefsContextValue {
  theme: Theme
  effects: Effects
  notify: Notify | null
  customTimes: string[] | null
  customDates: CustomDate[] | null
  setTheme: (theme: Theme) => void
  updateEffects: (patch: Partial<Effects>) => void
  loadRemote: () => Promise<ClientPrefs>
  setLoadedPrefs: (response: ClientPrefs) => void
  updateNotify: <K extends keyof Notify>(key: K, value: Notify[K]) => void
  updateCustomTimes: (
    times: string[],
    options?: CustomTimesUpdateOptions,
  ) => void
  updateCustomDates: (
    dates: CustomDate[],
    options?: CustomTimesUpdateOptions,
  ) => void
}

export const PrefsContext = createContext<PrefsContextValue | null>(null)

export function usePrefs(): PrefsContextValue {
  const context = useContext(PrefsContext)
  if (!context) throw new Error('usePrefs 必须在 PrefsProvider 内使用')
  return context
}

export type { AuthPrefs }
