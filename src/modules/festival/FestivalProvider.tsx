/**
 * 节日装扮的控制器：决定今天挂哪一套、什么时候加载、什么时候拆掉。
 *
 * rules（docs/02 第 8.4 节、assets/holiday/README.md）：
 * - 平常日子不动态加载 holiday.ts / kits.ts；加载失败当没有装扮；
 * - 加载完发现已经换节日、离开页面或退出登录，就不再挂上去；
 * - 设置改了马上拆掉重挂；换人登录换成新人的设置；
 * - 跨年零点叫三个位置 celebrate()，这时不能因为日期变了或记了年份就拆掉重挂，
 *   放完以后不换，离开有装扮的页面下次再换成 newYear(今年)。
 */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import type { ReactNode } from 'react'
import { useLocation } from 'react-router'
import { DEFAULT_NAV } from '../../../shared/schemas/nav'
import { localClock } from '../../../shared/logic/dateTime'
import type { FestivalId } from '../../../shared/logic/festival'
import type { Effects } from '../../../shared/schemas/index'
import type { HolidayKit } from '../../design/assets/holiday/kits'
import type {
  HolidayOptions,
  HolidayPart,
  HolidayPiece,
} from '../../design/assets/holiday/holiday'
import { pageByPath, pageHasBottomNav } from '../../app/nav'
import { useAuth } from '../account/auth-context'
import { usePrefs } from '../prefs/prefs-context'
import { useLocalToday } from '../../lib/useLocalToday'
import {
  getCachedKit,
  getFixedFestivalId,
  mightHaveLunarFestival,
  planFestival,
} from './kit'
import type { FestivalPlan, NewYearPin } from './kit'

type HolidayPackage = typeof import('../../design/assets/holiday/holiday')
type AttachHoliday = HolidayPackage['attachHoliday']
type PileSpeed = HolidayPackage['PILE_SPEED']

interface LoadedHoliday {
  userKey: string
  kitKey: string
  kit: HolidayKit
  attachHoliday: AttachHoliday
  pileSpeed: PileSpeed
}

export interface FestivalContextValue {
  active: boolean
  displayId: FestivalId | null
  kit: HolidayKit | null
  options: HolidayOptions | null
  attachHoliday: AttachHoliday | null
  registerPiece: (part: HolidayPart, piece: HolidayPiece) => () => void
  requestForeverCelebrate: () => void
}

const DEFAULT_CONTEXT: FestivalContextValue = {
  active: false,
  displayId: null,
  kit: null,
  options: null,
  attachHoliday: null,
  registerPiece: () => () => {},
  requestForeverCelebrate: () => {},
}

const FestivalContext = createContext<FestivalContextValue>(DEFAULT_CONTEXT)

// eslint-disable-next-line react-refresh/only-export-components -- 上下文和 Provider 放在一起
export function useFestival(): FestivalContextValue {
  return useContext(FestivalContext)
}

function isNearLocalMidnight(now: number, timeZone: string): boolean {
  const clock = localClock(now, timeZone)
  return clock.hour === 0 && clock.minute < 5
}

export function FestivalProvider({ children }: { children: ReactNode }) {
  const { state } = useAuth()
  const { effects, updateEffects } = usePrefs()
  const location = useLocation()
  const { today, timeZone } = useLocalToday()

  const [loaded, setLoaded] = useState<LoadedHoliday | null>(null)
  const [flowerMode, setFlowerMode] = useState(false)
  const [visibilityVersion, setVisibilityVersion] = useState(0)
  const [foreverCelebrateSeq, setForeverCelebrateSeq] = useState(0)
  const [lunarToday, setLunarToday] = useState<{
    key: string
    id: FestivalId | null
  } | null>(null)

  const authReady =
    state.status === 'authenticated' &&
    state.prefs !== undefined &&
    state.prefs !== null
  const userKey = authReady ? state.user.username : null
  const page = pageByPath(location.pathname)
  const eligible =
    page !== undefined &&
    (pageHasBottomNav(page, DEFAULT_NAV) || page.id === 'festival') &&
    !flowerMode
  const todayKey = `${today}|${effects.festivalSolo}`
  const fixedTodayId = getFixedFestivalId(today, effects.festivalSolo)
  const todayId =
    lunarToday?.key === todayKey ? lunarToday.id : fixedTodayId

  // 农历节日需要农历库：只在可能的日期窗口里动态加载 shared/logic/festival.ts，
  // 平常日子（尤其是圣诞、跨年）不把农历代码带进首页。
  useEffect(() => {
    if (!authReady || !eligible || !effects.festival) return
    if (effects.festivalForever !== 'none') return
    if (!mightHaveLunarFestival(today)) return
    const key = `${today}|${effects.festivalSolo}`
    if (lunarToday?.key === key) return
    let cancelled = false
    import('../../../shared/logic/festival')
      .then(({ getFestival }) => {
        if (cancelled) return
        setLunarToday({
          key,
          id: getFestival(today, { solo: effects.festivalSolo }),
        })
      })
      .catch(() => {
        if (cancelled) return
        setLunarToday({
          key,
          id: getFixedFestivalId(today, effects.festivalSolo),
        })
      })
    return () => {
      cancelled = true
    }
  }, [
    authReady,
    eligible,
    today,
    effects.festival,
    effects.festivalForever,
    effects.festivalSolo,
    lunarToday,
  ])

  const pinRef = useRef<NewYearPin | null>(null)
  const pathRef = useRef(location.pathname)
  pathRef.current = location.pathname
  const piecesRef = useRef(new Map<HolidayPart, HolidayPiece>())
  const sessionPlayedRef = useRef(new Set<string>())
  const effectsRef = useRef(effects)
  effectsRef.current = effects
  const updateEffectsRef = useRef(updateEffects)
  updateEffectsRef.current = updateEffects
  const userKeyRef = useRef<string | null>(userKey)
  userKeyRef.current = userKey
  const activeRef = useRef(false)

  const plan: FestivalPlan | null =
    authReady && eligible && userKey
      ? planFestival({
          date: today,
          effects,
          settingsPage: page?.id === 'festival',
          pin: pinRef.current,
          userKey,
          path: location.pathname,
          todayId: effects.festivalForever === 'none' ? todayId : null,
        })
      : null
  const loadKey =
    plan && userKey ? `${userKey}|${plan.kitKey}` : null

  const active =
    plan !== null &&
    userKey !== null &&
    loaded !== null &&
    loaded.userKey === userKey &&
    loaded.kitKey === plan.kitKey
  activeRef.current = active
  const planId = plan?.id ?? null
  const newYearPhase = plan?.newYearPhase ?? null
  const celebrateYear = plan?.celebrateYear ?? null
  const planKitKey = plan?.kitKey ?? null

  const registerPiece = useCallback(
    (part: HolidayPart, piece: HolidayPiece): (() => void) => {
      piecesRef.current.set(part, piece)
      return () => {
        if (piecesRef.current.get(part) === piece) {
          piecesRef.current.delete(part)
        }
      }
    },
    [],
  )

  const requestForeverCelebrate = useCallback((): void => {
    setForeverCelebrateSeq((value) => value + 1)
  }, [])

  // 平常日子不加载节日代码；加载失败当没有装扮。
  useEffect(() => {
    if (!plan || !userKey) {
      setLoaded(null)
      return
    }
    let cancelled = false
    const currentPlan = plan
    Promise.all([
      import('../../design/assets/holiday/holiday'),
      import('../../design/assets/holiday/kits'),
    ])
      .then(([holiday, kits]) => {
        if (cancelled) return
        const kit = getCachedKit(currentPlan, kits)
        setLoaded({
          userKey,
          kitKey: currentPlan.kitKey,
          kit,
          attachHoliday: holiday.attachHoliday,
          pileSpeed: holiday.PILE_SPEED,
        })
      })
      .catch(() => {
        if (!cancelled) setLoaded(null)
      })
    return () => {
      cancelled = true
    }
    // 只在「谁 + 哪一套」变了才重新加载；改开关不重新下载。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadKey])

  const options = useMemo<HolidayOptions | null>(() => {
    if (!active || !loaded) return null
    const { pileSpeed } = loaded
    const pile = effects.festivalPile
    const speed =
      pile === 'off' ? pileSpeed.normal : pileSpeed[pile]
    return {
      speed,
      off: [
        ...(effects.festivalSway ? [] : (['sway'] as const)),
        ...(effects.festivalDrift ? [] : (['drift'] as const)),
        ...(effects.festivalFireworks ? [] : (['fireworks'] as const)),
        ...(pile === 'off' ? (['pile'] as const) : []),
      ],
    }
  }, [
    active,
    loaded,
    effects.festivalSway,
    effects.festivalDrift,
    effects.festivalFireworks,
    effects.festivalPile,
  ])

  // 跨年零点要是页面在后台，回去时当作元旦第一次看到有装扮的页面。
  const hiddenRef = useRef(
    typeof document !== 'undefined' &&
      document.visibilityState === 'hidden',
  )
  const resumedRef = useRef(false)

  useEffect(() => {
    const onVisibility = (): void => {
      if (document.visibilityState === 'hidden') {
        hiddenRef.current = true
      } else if (hiddenRef.current) {
        hiddenRef.current = false
        resumedRef.current = true
      }
      setVisibilityVersion((value) => value + 1)
    }
    const onWake = (): void => {
      if (hiddenRef.current && document.visibilityState !== 'hidden') {
        hiddenRef.current = false
        resumedRef.current = true
      }
      setVisibilityVersion((value) => value + 1)
    }
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('focus', onWake)
    window.addEventListener('pageshow', onWake)
    return () => {
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('focus', onWake)
      window.removeEventListener('pageshow', onWake)
    }
  }, [])

  // 花期模式里不打扮（data-mode="flower" 写在 .hd-paper 或底部导航上）。
  useEffect(() => {
    const check = (): void => {
      const paper = document.querySelector('.hd-paper')
      const nav = document.querySelector('nav.hd-nav')
      const next =
        paper?.getAttribute('data-mode') === 'flower' ||
        nav?.getAttribute('data-mode') === 'flower'
      setFlowerMode((current) => (current === next ? current : next))
    }
    check()
    if (typeof MutationObserver !== 'function') return
    const observer = new MutationObserver(check)
    observer.observe(document.body, {
      subtree: true,
      attributes: true,
      attributeFilter: ['data-mode'],
    })
    return () => observer.disconnect()
  }, [location.pathname])

  const playCrossYear = useCallback(
    (sessionKey: string, year: number, kitKey: string, player: string) => {
      if (sessionPlayedRef.current.has(sessionKey)) return
      if (effectsRef.current.festivalNewYear >= year) return
      if (userKeyRef.current !== player || !activeRef.current) return
      sessionPlayedRef.current.add(sessionKey)
      pinRef.current = {
        userKey: player,
        year,
        kitKey,
        path: pathRef.current,
      }
      for (const piece of piecesRef.current.values()) {
        piece.celebrate()
      }
      // 开始放的那一刻记下来；没存上也是悄悄失败，这次打开期间靠 sessionPlayed 不重放。
      updateEffectsRef.current({ festivalNewYear: year })
    },
    [],
  )

  // 跨年零点（当时页面开着且看得见）和元旦第一次看到有装扮的页面。
  const prevTodayRef = useRef(today)
  useEffect(() => {
    const previous = prevTodayRef.current
    const changed = previous !== today
    prevTodayRef.current = today
    const visible = document.visibilityState !== 'hidden'
    const wasResumed = resumedRef.current
    if (visible && wasResumed) resumedRef.current = false
    if (!active || !userKey || newYearPhase !== 'afterFirst') {
      return
    }
    if (!visible) return
    const year = celebrateYear
    if (!year || !planKitKey) return
    const sessionKey = `${userKey}:${year}`
    if (sessionPlayedRef.current.has(sessionKey)) return
    if (effects.festivalNewYear >= year) return

    const liveZero =
      changed &&
      previous === `${year - 1}-12-31` &&
      today === `${year}-01-01` &&
      !wasResumed &&
      !hiddenRef.current &&
      isNearLocalMidnight(Date.now(), timeZone)
    if (liveZero) {
      playCrossYear(sessionKey, year, planKitKey, userKey)
      return
    }
    const timer = window.setTimeout(() => {
      if (document.visibilityState === 'hidden') return
      playCrossYear(sessionKey, year, planKitKey, userKey)
    }, 1100)
    return () => window.clearTimeout(timer)
  }, [
    today,
    visibilityVersion,
    active,
    userKey,
    planKitKey,
    newYearPhase,
    celebrateYear,
    effects.festivalNewYear,
    playCrossYear,
    timeZone,
  ])

  // 放完以后不用换：离开有装扮的页面、换节日或出了元旦那几天才清掉记住的旧套。
  useEffect(() => {
    if (!pinRef.current) return
    if (
      !active ||
      planId !== 'newyear' ||
      // 零点那一下刚放完、年份还没记回来时，这一轮仍是 afterFirst，
      // 不能在同一轮提交的 effect 里把刚记下的旧套清掉。
      (newYearPhase !== 'pinned' && newYearPhase !== 'afterFirst')
    ) {
      pinRef.current = null
    }
  }, [active, planId, newYearPhase, userKey])

  // 选「过 xx 一辈子」的那一下，新的一套接上以后再放一阵。
  const celebratedSeqRef = useRef(0)
  useEffect(() => {
    if (
      foreverCelebrateSeq === 0 ||
      foreverCelebrateSeq === celebratedSeqRef.current
    ) {
      return
    }
    if (!active || !plan) return
    const seq = foreverCelebrateSeq
    const timer = window.setTimeout(() => {
      if (!activeRef.current) return
      celebratedSeqRef.current = seq
      for (const piece of piecesRef.current.values()) {
        piece.celebrate()
      }
    }, 350)
    return () => window.clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [foreverCelebrateSeq, active, plan?.kitKey])

  const kit = active && loaded ? loaded.kit : null
  const attachHoliday = active && loaded ? loaded.attachHoliday : null
  const displayId = plan?.id ?? null

  const value = useMemo<FestivalContextValue>(
    () => ({
      active,
      displayId,
      kit,
      options,
      attachHoliday,
      registerPiece,
      requestForeverCelebrate,
    }),
    [
      active,
      displayId,
      kit,
      options,
      attachHoliday,
      registerPiece,
      requestForeverCelebrate,
    ],
  )

  return (
    <FestivalContext.Provider value={value}>
      {children}
    </FestivalContext.Provider>
  )
}

export type { Effects }
