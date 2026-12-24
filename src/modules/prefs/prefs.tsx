import { useMemo, useSyncExternalStore } from 'react'
import type { ReactNode } from 'react'
import { useLocation } from 'react-router'
import { DEFAULT_NAV } from '../../../shared/schemas/nav.ts'
import { UndoToast } from '../../components/ui/UndoToast.tsx'
import { pageByPath, pageHasBottomNav } from '../../app/nav.ts'
import { PrefsContext } from './prefs-context.ts'
import { prefsStore } from './prefsStore.ts'

/** 偏好 Provider：在 AuthProvider 里面，管主题、外观选项和保存失败的提示。 */
export function PrefsProvider({ children }: { children: ReactNode }) {
  const snapshot = useSyncExternalStore(
    prefsStore.subscribe,
    prefsStore.getSnapshot,
  )
  const location = useLocation()
  const page = pageByPath(location.pathname)
  const hasNav = page ? pageHasBottomNav(page, DEFAULT_NAV) : false

  const value = useMemo(
    () => ({
      theme: snapshot.theme,
      effects: snapshot.effects,
      notify: snapshot.notify,
      customTimes: snapshot.customTimes,
      customDates: snapshot.customDates,
      setTheme: prefsStore.setTheme,
      updateEffects: prefsStore.updateEffects,
      loadRemote: prefsStore.loadRemote,
      setLoadedPrefs: prefsStore.setLoadedPrefs,
      updateNotify: prefsStore.updateNotify,
      updateCustomTimes: prefsStore.updateCustomTimes,
      updateCustomDates: prefsStore.updateCustomDates,
    }),
    [snapshot],
  )

  const toast = snapshot.toast
  return (
    <PrefsContext.Provider value={value}>
      {children}
      <UndoToast
        open={toast !== null && !snapshot.toastBlocked}
        toastKey={toast?.key ?? 'prefs'}
        message="没存上，已经改回来了"
        actionLabel="知道了"
        duration={5000}
        onUndo={() => undefined}
        onDismiss={(key) =>
          prefsStore.dismissToast(
            typeof key === 'number' ? key : undefined,
          )
        }
        onConfirm={(key) =>
          prefsStore.dismissToast(
            typeof key === 'number' ? key : undefined,
          )
        }
        className={hasNav ? undefined : 'hd-toast--low'}
      />
    </PrefsContext.Provider>
  )
}
