// 花期模式的整页（docs/02 第 10 节）：状态卡、月历、图例、今日记录、入口和免责声明。
// 只在真正进入花期时才挂载；普通日历不渲染这个组件，也不请求 /api/period。
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { flushSync } from 'react-dom'
import { useNavigate } from 'react-router'
import { addDays } from '../../../shared/logic/dateTime.ts'
import {
  MIN_FERTILE_COMPLETE_CYCLES,
  createFirstCycle,
  periodDayKinds,
  periodStats,
  periodStatus,
  predictPeriod,
  type PeriodDayKind,
} from '../../../shared/logic/period.ts'
import { setFlowerMode } from '../../design/themes'
import { attachDayOpen } from '../../design/assets/dayOpen'
import type { DayOpen } from '../../design/assets/dayOpen'
import { attachDayRoom } from '../../design/assets/dayRoom'
import type { DayRoom } from '../../design/assets/dayRoom'
import { attachMonthPager } from '../../design/assets/monthPager'
import type { MonthPager } from '../../design/assets/monthPager'
import { AlertBar } from '../../components/ui/AlertBar'
import { Button } from '../../components/ui/Button'
import { FlowerModeButton } from '../../components/ui/FlowerModeButton'
import { Icon } from '../../components/ui/Icon'
import { IconButton } from '../../components/ui/IconButton'
import { List, ListRow } from '../../components/ui/List'
import { PageHeader } from '../../components/ui/PageHeader'
import { Skeleton } from '../../components/ui/Skeleton'
import { UndoToast } from '../../components/ui/UndoToast'
import { useBackLayer } from '../../lib/backLayers'
import {
  buildMonthWeeks,
  dateMonthSerial,
  firstDateOfMonth,
  isMonthSerialInRange,
  lastDateOfMonth,
  yearMonthOf,
} from '../calendar/calendarMath'
import { YearView } from '../calendar/YearView'
import { useYearZoom } from '../calendar/useYearZoom'
import { usePrefs } from '../prefs/prefs-context'
import { useCalendarDayHistory } from '../calendar/useCalendarDayHistory'
import { loadCalendarSession } from '../calendar/calendarSession'
import { useAuth } from '../account/auth-context'
import { CameSheet } from './CameSheet'
import { GoneSheet } from './GoneSheet'
import { DayLogForm } from './DayLogForm'
import { FlowerDayView } from './FlowerDayView'
import { FlowerMonthPage } from './FlowerMonth'
import { FlowerSetup } from './FlowerSetup'
import { FlowerStatus } from './FlowerStatus'
import { useStillCalm } from './calmToday'
import {
  createEmptyDayLog,
  isFlowRecorded,
  type DayLog,
  type FlowValue,
  type LogItems,
} from './logTypes'
import { monthDayLabel } from './periodText'
import { buildStatusCard } from './statusView'
import { usePeriod } from './usePeriod'

const FLOW_DOTS: Record<string, number> = {
  none: 0,
  light: 1,
  medium: 2,
  heavy: 3,
}

function flowDotCount(flow: FlowValue): number {
  return flow === null ? 0 : (FLOW_DOTS[flow] ?? 0)
}

function logItemsFromPrefs(
  items: ReturnType<typeof usePrefs>['periodItems'],
): LogItems {
  return {
    flow: items.flow,
    mood: items.mood,
    symptoms: items.symptoms,
    discharge: items.discharge,
    intimacy: items.intimacy,
    note: items.note,
  }
}

function makeUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (char) => {
    const random = Math.floor(Math.random() * 16)
    const value = char === 'x' ? random : (random & 0x3) | 0x8
    return value.toString(16)
  })
}

function ymKeyOf(serial: number): string {
  const { year, month } = yearMonthOf(serial)
  return `${year}-${String(month).padStart(2, '0')}`
}

const KIND_TEXT: Record<PeriodDayKind, string> = {
  recorded: '经期',
  predicted: '预计经期',
  fertile: '易孕期（估算）',
  ovulation: '排卵日（估算）',
}

interface LegendProps {
  fertile: boolean
  incomplete: boolean
}

function FlowerLegend({ fertile, incomplete }: LegendProps) {
  return (
    <div className="hd-legend hd-text-small" role="note" aria-label="图例">
      <span>
        <i data-kind="recorded" />
        经期
      </span>
      <span>
        <i data-kind="predicted" />
        预计
      </span>
      {fertile ? (
        <>
          <span>
            <i data-kind="fertile" />
            易孕期（估算）
          </span>
          <span>
            <i data-kind="ovulation" />
            排卵日（估算）
          </span>
        </>
      ) : incomplete ? (
        <span>记录满 3 个周期后显示估算</span>
      ) : null}
    </div>
  )
}

type SheetState =
  | { kind: 'came'; initialDate: string }
  | { kind: 'gone' }
  | null

export interface FlowerCalendarProps {
  /** 点标题栏的小花：回到普通日历（带切换动画）。 */
  onToggleFlower: () => void
  /** 手机返回键在花期里：先回普通日历，不离开日历页。 */
  onBackToPlain: () => void
}

export function FlowerCalendar({
  onToggleFlower,
  onBackToPlain,
}: FlowerCalendarProps) {
  const navigate = useNavigate()
  const {
    effects,
    periodItems,
    loadRemote,
    setLoadedPrefs,
    updatePeriodItems,
  } = usePrefs()
  const {
    status,
    cycles,
    symptoms,
    logs,
    noteDrafts,
    noteFailed,
    loadedMonths,
    toast,
    today,
    online,
    store,
  } = usePeriod()
  const { state: authState } = useAuth()
  const username =
    authState.status === 'authenticated' ? authState.user.username : null
  const periodPrefs = useMemo(
    () => ({
      cycleDays: periodItems.usualCycleDays,
      periodDays: periodItems.usualPeriodDays,
    }),
    [periodItems.usualCycleDays, periodItems.usualPeriodDays],
  )
  const stats = useMemo(() => periodStats(cycles, today), [cycles, today])
  const statusData = useMemo(
    () => periodStatus(cycles, today, periodPrefs),
    [cycles, today, periodPrefs],
  )
  const prediction = useMemo(
    () => predictPeriod(cycles, today, periodPrefs),
    [cycles, today, periodPrefs],
  )
  const { calmToday, markCalmToday } = useStillCalm(today)
  const statusCard = useMemo(
    () =>
      buildStatusCard({
        status: statusData,
        prediction,
        stats,
        today,
        calmToday,
      }),
    [statusData, prediction, stats, today, calmToday],
  )

  const restoredSession =
    username !== null ? loadCalendarSession(username) : null
  const restoredSerial =
    restoredSession !== null &&
    typeof restoredSession.monthSerial === 'number' &&
    Number.isFinite(restoredSession.monthSerial)
      ? Math.min(
          Math.max(
            restoredSession.monthSerial,
            dateMonthSerial('1970-01-01'),
          ),
          dateMonthSerial('9999-12-31'),
        )
      : null
  const initialSerial = restoredSerial ?? dateMonthSerial(today)
  const restoredDate =
    restoredSerial !== null &&
    restoredSerial !== dateMonthSerial(today) &&
    restoredSession?.selectedDate &&
    dateMonthSerial(restoredSession.selectedDate) === restoredSerial
      ? restoredSession.selectedDate
      : restoredSerial !== null &&
          restoredSerial !== dateMonthSerial(today)
        ? firstDateOfMonth(restoredSerial)
        : today
  const [ym, setYm] = useState(initialSerial)
  const [topYear, setTopYear] = useState(() => yearMonthOf(initialSerial).year)
  const [skipSetup, setSkipSetup] = useState(false)
  const [setupState, setSetupState] = useState<'idle' | 'saving' | 'failed'>(
    'idle',
  )
  const [setupError, setSetupError] = useState<string | null>(null)
  const [sheet, setSheet] = useState<SheetState>(null)
  const [selected, setSelected] = useState(restoredDate)
  const [open, setOpen] = useState(false)

  const [yearBuilt, setYearBuilt] = useState(false)
  const [yearWake, setYearWake] = useState(false)
  const yearBuiltRef = useRef(false)
  const yearWakeRef = useRef(false)
  const sleepFrameRef = useRef<number | null>(null)
  const zoomRootRef = useRef<HTMLDivElement>(null)
  const pageRef = useRef<HTMLDivElement>(null)
  const pagesRef = useRef<HTMLDivElement>(null)
  const pagerRef = useRef<MonthPager | null>(null)
  const dayRef = useRef<DayOpen | null>(null)
  const roomRef = useRef<DayRoom | null>(null)
  // 点开一天前整页滚到的位置；dayRoom 展开时会把页面滚回最上面，收回后要还回去。
  const scrollBeforeOpenRef = useRef<number | null>(null)
  const openRef = useRef(open)
  const selectedRef = useRef(selected)
  const moveDayRef = useRef<(delta: 1 | -1) => void>(() => undefined)
  const pendingOpenRef = useRef(false)
  // 展开时滑到另一周：卡片位置（--hd-at）要跟着选中那天所在的周走，不然会盖住那一周。
  const openedWeekRef = useRef<number | null>(null)
  const ymRef = useRef(ym)
  const kindRef = useRef(effects.monthTurn)
  const savingRef = useRef(false)
  const setupAttemptRef = useRef<{ key: string; id: string } | null>(null)
  ymRef.current = ym
  openRef.current = open
  selectedRef.current = selected
  kindRef.current = effects.monthTurn
  yearBuiltRef.current = yearBuilt
  yearWakeRef.current = yearWake

  const { year, month } = yearMonthOf(ym)
  const prevMonth = ym - 1
  const nextMonth = ym + 1
  const failed = status === 'error'
  const loading = status === 'loading'
  const ready = status === 'ready'
  const disabled = !online

  // 手机返回键：花期里先回普通日历，走全站统一的返回分层。
  useBackLayer(true, onBackToPlain)

  const onDayChange = useCalendarDayHistory(openRef, dayRef, false)
  const handleDayChange = useCallback(
    (nextOpen: boolean) => {
      setOpen(nextOpen)
      onDayChange(nextOpen)
    },
    [onDayChange],
  )

  // 展开时状态卡和月历下面的内容让开，收回后再回来。
  useLayoutEffect(() => {
    const page = pageRef.current
    if (!page) return
    const room = attachDayRoom(page)
    roomRef.current = room
    return () => {
      room.destroy()
      if (roomRef.current === room) roomRef.current = null
    }
  }, [])

  const closeDayNow = useCallback((): void => {
    if (!openRef.current) return
    if (dayRef.current) dayRef.current.snap(false)
    else handleDayChange(false)
  }, [handleDayChange])

  const landMonth = useCallback(
    (target: number, date?: string): void => {
      closeDayNow()
      const clamped = Math.min(
        Math.max(target, dateMonthSerial('1970-01-01')),
        dateMonthSerial('9999-12-31'),
      )
      setYm(clamped)
      if (date) {
        setSelected(date)
        return
      }
      setSelected(
        clamped === dateMonthSerial(today)
          ? today
          : firstDateOfMonth(clamped),
      )
    },
    [closeDayNow, today],
  )
  const landMonthRef = useRef(landMonth)
  landMonthRef.current = landMonth

  // 花期配色和页面底色写在页面容器和底部导航自己身上，在切换的那一帧就位。
  useLayoutEffect(() => {
    const page = pageRef.current
    const paper = page?.closest<HTMLElement>('.hd-paper') ?? null
    const nav = document.querySelector<HTMLElement>('nav.hd-nav')
    paper?.setAttribute('data-mode', 'flower')
    nav?.setAttribute('data-mode', 'flower')
    document.body.style.backgroundColor = 'var(--flower-paper)'
    setFlowerMode(true)
    return () => {
      paper?.removeAttribute('data-mode')
      nav?.removeAttribute('data-mode')
      document.body.style.removeProperty('background-color')
      setFlowerMode(false)
    }
  }, [])

  // 刚进页面时把两张图集提前加载，切换时不等到点了才加载。
  useEffect(() => {
    if (!yearBuiltRef.current) {
      const build = (): void => {
        if (yearBuiltRef.current) return
        yearBuiltRef.current = true
        setYearBuilt(true)
      }
      let idleId: number | undefined
      let timerId: number | undefined
      if (typeof window.requestIdleCallback === 'function') {
        idleId = window.requestIdleCallback(build, { timeout: 2000 })
      } else {
        timerId = window.setTimeout(build, 0)
      }
      return () => {
        if (idleId !== undefined) window.cancelIdleCallback(idleId)
        if (timerId !== undefined) window.clearTimeout(timerId)
      }
    }
  }, [])

  useEffect(
    () => () => {
      if (sleepFrameRef.current !== null) {
        cancelAnimationFrame(sleepFrameRef.current)
        sleepFrameRef.current = null
      }
    },
    [],
  )

  const wakeYear = useCallback((): void => {
    const needBuild = !yearBuiltRef.current
    const needWake = !yearWakeRef.current
    if (!needBuild && !needWake) return
    if (needBuild) yearBuiltRef.current = true
    if (needWake) yearWakeRef.current = true
    flushSync(() => {
      if (needBuild) setYearBuilt(true)
      if (needWake) setYearWake(true)
    })
  }, [])

  const sleepYear = useCallback((): void => {
    const root = zoomRootRef.current
    if (!root) return
    if (sleepFrameRef.current !== null) {
      cancelAnimationFrame(sleepFrameRef.current)
      sleepFrameRef.current = null
    }
    const wait = (): void => {
      sleepFrameRef.current = null
      if (!root.isConnected) return
      if (root.hasAttribute('data-zooming')) {
        sleepFrameRef.current = requestAnimationFrame(wait)
        return
      }
      if (yearWakeRef.current) {
        yearWakeRef.current = false
        setYearWake(false)
      }
    }
    sleepFrameRef.current = requestAnimationFrame(wait)
  }, [])

  // 左右滑换月：和普通月历同一个 attachMonthPager。
  useLayoutEffect(() => {
    const pages = pagesRef.current
    if (!pages) return
    const pager = attachMonthPager(
      pages,
      (direction) => {
        const target = ymRef.current + direction
        if (!isMonthSerialInRange(target)) return
        flushSync(() => landMonthRef.current(target))
      },
      () => kindRef.current,
    )
    pagerRef.current = pager
    return () => {
      pager.destroy()
      if (pagerRef.current === pager) pagerRef.current = null
    }
  }, [])

  // 换到哪个月，才取那个月的每日记录；没取到前先靠周期记录画经期。
  // 这个月取到以后，趁空闲把左右邻月也取好，翻过去圆点不会晚到。
  const ymKey = ymKeyOf(ym)
  useEffect(() => {
    if (status !== 'ready') return
    if (!online) return
    if (!loadedMonths.includes(ymKey)) {
      void store.ensureMonth(ymKey)
      return
    }
    let cancelled = false
    const prefetch = (): void => {
      if (cancelled || !online) return
      for (const key of [ymKeyOf(ym - 1), ymKeyOf(ym + 1)]) {
        if (key !== ymKey) void store.ensureMonth(key)
      }
    }
    let idleId: number | undefined
    let timerId: number | undefined
    if (typeof window.requestIdleCallback === 'function') {
      idleId = window.requestIdleCallback(prefetch, { timeout: 2000 })
    } else {
      timerId = window.setTimeout(prefetch, 0)
    }
    return () => {
      cancelled = true
      if (idleId !== undefined) window.cancelIdleCallback(idleId)
      if (timerId !== undefined) window.clearTimeout(timerId)
    }
  }, [status, ymKey, ym, online, loadedMonths, store])

  // 过零点：如果原来停在「今天所在的月」，跟着新月翻过去。
  const previousTodayRef = useRef(today)
  useEffect(() => {
    const previous = previousTodayRef.current
    previousTodayRef.current = today
    if (previous === today) return
    if (selectedRef.current === previous) setSelected(today)
    if (dateMonthSerial(previous) !== ymRef.current) return
    const target = dateMonthSerial(today)
    if (target !== ymRef.current) flushSync(() => landMonthRef.current(target))
  }, [today])

  // 挂上点开一天：先让 dayRoom 腾地方，再改 React 的状态。
  useLayoutEffect(() => {
    const days = pageRef.current?.querySelector<HTMLElement>(
      '.hd-page[data-at="now"] .hd-days',
    )
    if (!days) return
    const day = attachDayOpen(days, (nextOpen) => {
      if (nextOpen) {
        if (!openRef.current && scrollBeforeOpenRef.current === null) {
          scrollBeforeOpenRef.current = window.scrollY
        }
        roomRef.current?.set(true)
      } else {
        roomRef.current?.set(false)
      }
      handleDayChange(nextOpen)
      if (!nextOpen && scrollBeforeOpenRef.current !== null) {
        const restore = scrollBeforeOpenRef.current
        scrollBeforeOpenRef.current = null
        requestAnimationFrame(() => {
          window.scrollTo(0, restore)
        })
      }
    })
    dayRef.current = day
    if (openRef.current) {
      day.snap(false)
      handleDayChange(false)
    }
    if (pendingOpenRef.current) {
      pendingOpenRef.current = false
      const target = selectedRef.current
      const { year: targetYear, month: targetMonth } = yearMonthOf(ymRef.current)
      const week = buildMonthWeeks(targetYear, targetMonth).findIndex(
        (dates) => dates.includes(target),
      )
      const targetWeek = week >= 0 ? week : 0
      openedWeekRef.current = targetWeek
      day.open(targetWeek)
    }
    return () => {
      day.destroy()
      if (dayRef.current === day) dayRef.current = null
    }
  }, [ym, handleDayChange])

  // 展开着时选中那天换了周（跨周横滑、过零点等）：把展开的那一行移到新的一周。
  useLayoutEffect(() => {
    if (!openRef.current) return
    const { year: targetYear, month: targetMonth } = yearMonthOf(ymRef.current)
    const week = buildMonthWeeks(targetYear, targetMonth).findIndex((dates) =>
      dates.includes(selected),
    )
    if (week < 0 || openedWeekRef.current === week) return
    openedWeekRef.current = week
    dayRef.current?.snap(true, week)
  }, [selected, ym])

  // 展开着时左右滑换一天：从卡片上横着滑过去，不收起也不翻月。
  useLayoutEffect(() => {
    const days = pageRef.current?.querySelector<HTMLElement>(
      '.hd-page[data-at="now"] .hd-days',
    )
    if (!days) return
    let drag: { id: number; x: number; y: number; done: boolean } | null = null
    const down = (event: PointerEvent): void => {
      if (!openRef.current || !event.isPrimary || event.button !== 0) return
      const target = event.target as Element | null
      if (
        target?.closest(
          'input, textarea, button, [role="slider"], .hd-lever, .hd-chip, .hd-swipe',
        )
      ) {
        drag = null
        return
      }
      drag = { id: event.pointerId, x: event.clientX, y: event.clientY, done: false }
    }
    const move = (event: PointerEvent): void => {
      if (!drag || drag.id !== event.pointerId || drag.done) return
      const dx = event.clientX - drag.x
      const dy = event.clientY - drag.y
      if (Math.abs(dx) < 44 || Math.abs(dx) <= Math.abs(dy)) return
      drag.done = true
      moveDayRef.current(dx < 0 ? 1 : -1)
    }
    const up = (event: PointerEvent): void => {
      if (drag?.id === event.pointerId) drag = null
    }
    days.addEventListener('pointerdown', down)
    days.addEventListener('pointermove', move)
    days.addEventListener('pointerup', up)
    days.addEventListener('pointercancel', up)
    return () => {
      days.removeEventListener('pointerdown', down)
      days.removeEventListener('pointermove', move)
      days.removeEventListener('pointerup', up)
      days.removeEventListener('pointercancel', up)
    }
  }, [ym])

  const zoom = useYearZoom({
    rootRef: zoomRootRef,
    enabled: true,
    current: () => `${year}-${month}`,
    selected: () => today,
    show: (nextYear, nextMonth) => {
      flushSync(() => {
        landMonthRef.current(nextYear * 12 + nextMonth - 1)
      })
    },
    releaseHold: () => undefined,
    before: () => {
      pagerRef.current?.settle()
      closeDayNow()
      wakeYear()
    },
    onView: (view) => {
      if (view === 'year') wakeYear()
      else sleepYear()
    },
    today,
  })
  const { inYear } = zoom

  const handleToday = (): void => {
    pagerRef.current?.settle()
    const target = dateMonthSerial(today)
    if (inYear) {
      closeDayNow()
      zoom.toToday()
      return
    }
    const diff = target - ymRef.current
    if (diff === 0) {
      if (openRef.current) {
        closeDayNow()
        setSelected(today)
      }
      return
    }
    closeDayNow()
    if (Math.abs(diff) === 1) {
      pagerRef.current?.go(diff > 0 ? 1 : -1)
      return
    }
    zoom.toToday()
  }

  const pickDay = useCallback((date: string, week: number): void => {
    if (openRef.current) {
      if (date === selectedRef.current) dayRef.current?.close()
      else setSelected(date)
      return
    }
    setSelected(date)
    openedWeekRef.current = week
    dayRef.current?.open(week)
  }, [])

  const moveDay = useCallback((delta: 1 | -1): void => {
    if (!openRef.current) return
    const next = addDays(selectedRef.current, delta)
    const target = dateMonthSerial(next)
    if (target === ymRef.current) {
      setSelected(next)
      return
    }
    pendingOpenRef.current = true
    landMonthRef.current(target, next)
  }, [])
  moveDayRef.current = moveDay

  // 三个月的格子一次用 periodDayKinds 算好（连同月初前一天、月末后一天，跨周才接得上）。
  const prevSerial = prevMonth
  const nextSerial = nextMonth
  const kinds = useMemo(() => {
    const dates = new Set<string>()
    for (const serial of [prevSerial, ym, nextSerial]) {
      const start = addDays(firstDateOfMonth(serial), -1)
      const end = addDays(lastDateOfMonth(serial), 1)
      let cursor = start
      while (cursor <= end) {
        dates.add(cursor)
        cursor = addDays(cursor, 1)
      }
    }
    const list = [...dates]
    const values = periodDayKinds(cycles, today, list, periodPrefs)
    const map = new Map<string, PeriodDayKind | null>()
    list.forEach((date, index) => map.set(date, values[index] ?? null))
    return map
  }, [cycles, today, periodPrefs, prevSerial, ym, nextSerial])

  const flowDots = useMemo(() => {
    const map = new Map<string, number>()
    for (const [date, log] of Object.entries(logs)) {
      const dots = flowDotCount(log.flow)
      if (dots > 0) map.set(date, dots)
    }
    return map
  }, [logs])

  const todayLog: DayLog = logs[today] ?? createEmptyDayLog()
  const selectedLog: DayLog = logs[selected] ?? createEmptyDayLog()
  const noteDraftOf = (date: string): string | undefined =>
    Object.prototype.hasOwnProperty.call(noteDrafts, date)
      ? noteDrafts[date]
      : undefined
  const todayKind = kinds.get(today) ?? null
  const selectedKind = kinds.get(selected) ?? null
  const askCame =
    todayKind !== 'recorded' && isFlowRecorded(todayLog.flow)
  const askCameSelected =
    selectedKind !== 'recorded' && isFlowRecorded(selectedLog.flow)
  const todayAbout =
    todayKind === 'recorded'
      ? statusData.kind === 'during'
        ? `经期第 ${statusData.day} 天`
        : KIND_TEXT.recorded
      : todayKind
        ? KIND_TEXT[todayKind]
        : ''

  const openCame = (initialDate: string = today): void => {
    setSheet({ kind: 'came', initialDate })
  }
  const lastCycle = cycles.length > 0 ? cycles[cycles.length - 1] : null
  const openGone = (): void => {
    if (!lastCycle) return
    setSheet({ kind: 'gone' })
  }

  const saveSetup = async (
    startDate: string,
    cycleDays: number,
    periodDays: number,
  ): Promise<void> => {
    if (savingRef.current) return
    const target = createFirstCycle(startDate, periodDays, today)
    if (!target) {
      setSetupState('failed')
      setSetupError('没存上，请再试一次')
      return
    }
    savingRef.current = true
    setSetupError(null)
    setSetupState('saving')
    try {
      const existing =
        cycles.find((cycle) => cycle.startDate === target.startDate) ??
        (setupState === 'failed' && cycles.length > 0
          ? cycles[cycles.length - 1]
          : undefined)
      let cycleOk = true
      if (existing) {
        if (
          existing.startDate !== target.startDate ||
          existing.endDate !== target.endDate
        ) {
          cycleOk = await store.updateCycle(existing.id, {
            startDate: target.startDate,
            endDate: target.endDate,
          })
        }
      } else {
        const key = `${target.startDate}|${target.endDate ?? ''}`
        if (setupAttemptRef.current?.key !== key) {
          setupAttemptRef.current = { key, id: makeUuid() }
        }
        cycleOk = await store.createCycle({
          id: setupAttemptRef.current.id,
          startDate: target.startDate,
          endDate: target.endDate,
        })
      }
      if (!cycleOk) {
        setSetupState('failed')
        setSetupError('没存上，请再试一次')
        return
      }
      if (
        periodItems.usualCycleDays !== cycleDays ||
        periodItems.usualPeriodDays !== periodDays
      ) {
        updatePeriodItems({
          usualCycleDays: cycleDays,
          usualPeriodDays: periodDays,
        })
      }
      let prefsOk = false
      let confirmedPrefs: Awaited<ReturnType<typeof loadRemote>> | null = null
      for (let attempt = 0; attempt < 5; attempt += 1) {
        try {
          const response = await loadRemote()
          if (
            response.period_items?.usualCycleDays === cycleDays &&
            response.period_items?.usualPeriodDays === periodDays
          ) {
            prefsOk = true
            confirmedPrefs = response
            break
          }
        } catch {
          // 没取到就再确认一次
        }
        if (attempt < 4) {
          await new Promise<void>((resolve) => {
            window.setTimeout(resolve, 200)
          })
        }
      }
      if (!prefsOk) {
        setSetupState('failed')
        setSetupError('没存上，请再试一次')
        return
      }
      if (confirmedPrefs !== null) setLoadedPrefs(confirmedPrefs)
      setSetupState('idle')
      setSetupError(null)
    } finally {
      savingRef.current = false
    }
  }

  const fillAgain = (): void => {
    setSetupError(null)
    setSetupState('idle')
    setSkipSetup(false)
  }

  const showSetup =
    ready &&
    !skipSetup &&
    (cycles.length === 0 || setupState !== 'idle')
  const items = logItemsFromPrefs(periodItems)
  const showFertile = prediction?.fertile != null
  const incompleteFertile =
    stats.validCycleLengths.length < MIN_FERTILE_COMPLETE_CYCLES

  const statsSubtitle = stats.averageCycle
    ? `平均 ${stats.averageCycle} 天来一次${
        stats.averagePeriod ? `，每次 ${stats.averagePeriod} 天` : ''
      }`
    : periodItems.usualCycleDays && cycles.length > 0
      ? `先按 ${periodItems.usualCycleDays} 天来一次估`
      : '以前的每一次都在这里'

  return (
    <div
      ref={zoomRootRef}
      className="hd-zoom flex min-h-0 flex-1 flex-col gap-[14px]"
      data-view="month"
      data-near="month"
    >
      <div className="hd-zoom__stage">
        <div ref={pageRef} className="hd-flowerpage">
          <PageHeader
            title={
              inYear ? (
                `${topYear}年`
              ) : (
                <>
                  {month}月
                  <span className="hd-flowertitle">· 花期</span>
                </>
              )
            }
            subtitle={
              <button
                type="button"
                className="hd-back hd-num"
                aria-label={`看 ${year} 年的年历`}
                onClick={() => zoom.toYear()}
                style={{
                  verticalAlign: 'top',
                  marginTop: 'calc((1.35em - 44px) / 2)',
                  marginBottom: 'calc((1.35em - 44px) / 2)',
                }}
              >
                <Icon name="back" />
                {year}年
              </button>
            }
            actions={[
              <Button key="today" variant="text" onClick={handleToday}>
                今天
              </Button>,
              <FlowerModeButton
                key="flower"
                active
                onToggle={onToggleFlower}
              />,
              <IconButton
                key="stats"
                icon="chart"
                variant="sketch"
                aria-label="统计"
                onClick={() => navigate('/calendar/flower-stats')}
              />,
            ]}
          />

          {failed ? (
            <AlertBar
              tone="warning"
              dismissLabel="重试"
              onDismiss={() => store.retry()}
            >
              记录没加载出来
            </AlertBar>
          ) : null}

          {loading ? (
            <div className="hd-above">
              <Skeleton rows={4} delay={0} label="在加载记录" />
            </div>
          ) : null}

          {ready ? (
            <div
              className="hd-above"
              style={inYear ? { visibility: 'hidden' } : undefined}
            >
              {showSetup ? (
                <FlowerSetup
                  today={today}
                  disabled={disabled}
                  initialCycleDays={periodItems.usualCycleDays}
                  initialPeriodDays={periodItems.usualPeriodDays}
                  saving={setupState === 'saving'}
                  error={setupError}
                  onSkip={() => setSkipSetup(true)}
                  onSave={(startDate, cycleDays, periodDays) => {
                    void saveSetup(startDate, cycleDays, periodDays)
                  }}
                />
              ) : (
                <FlowerStatus
                  view={statusCard}
                  disabled={disabled}
                  onCame={() => openCame(today)}
                  onGone={openGone}
                  onStill={markCalmToday}
                  onFill={fillAgain}
                />
              )}
            </div>
          ) : null}

          <div className="hd-cal">
            <div className="hd-pages" ref={pagesRef}>
              {(
                [
                  [prevMonth, 'prev'],
                  [ym, 'now'],
                  [nextMonth, 'next'],
                ] as const
              ).map(([serial, at]) => (
                <FlowerMonthPage
                  key={serial}
                  serial={serial}
                  at={at}
                  today={today}
                  kinds={kinds}
                  flowDots={flowDots}
                  selected={selected}
                  open={open}
                  onPick={pickDay}
                >
                  {at === 'now' ? (
                    <FlowerDayView
                      date={selected}
                      open={open}
                      today={today}
                      log={selectedLog}
                      items={items}
                      handle={periodItems.flowHandle}
                      customSymptoms={symptoms}
                      disabled={disabled}
                      askCame={askCameSelected}
                      onChange={(patch) =>
                        store.updateLog(selected, patch)
                      }
                      onCame={() => openCame(selected)}
                      onAddSymptom={(name) =>
                        store.addSymptom(name, selected) ?? {
                          id: '',
                          name,
                          deleted: false,
                        }
                      }
                      onRemoveSymptom={(id) => store.removeSymptom(id)}
                      noteDraft={noteDraftOf(selected)}
                      noteFailed={noteFailed.includes(selected)}
                      onNoteDraftChange={(raw) =>
                        store.setNoteDraft(selected, raw)
                      }
                      onNoteRetry={() => store.retryNote(selected)}
                    />
                  ) : null}
                </FlowerMonthPage>
              ))}
              <span className="sr-only" aria-live="polite">
                {`${year}年${month}月`}
              </span>
            </div>
          </div>

          {ready ? (
            <div
              className="hd-below"
              style={inYear ? { visibility: 'hidden' } : undefined}
            >
              <FlowerLegend
                fertile={showFertile}
                incomplete={incompleteFertile}
              />

              <section
                className="flex min-w-0 flex-col gap-2"
                aria-label="今日记录"
              >
                <h2 className="hd-rechead">
                  <span className="hd-text-headline">今日记录</span>
                  <span className="hd-text-sub hd-num">
                    {[
                      monthDayLabel(today, today),
                      todayAbout,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                </h2>
                <p className="hd-text-sub">
                  要记别的日子，点月历上的那一天。
                </p>
                <div className="hd-card">
                  <DayLogForm
                    key={today}
                    date={today}
                    log={todayLog}
                    items={items}
                    handle={periodItems.flowHandle}
                    customSymptoms={symptoms}
                    disabled={disabled}
                    askCame={askCame}
                    onChange={(patch) => store.updateLog(today, patch)}
                    onCame={() => openCame(today)}
                    onAddSymptom={(name) =>
                      store.addSymptom(name, today) ?? {
                        id: '',
                        name,
                        deleted: false,
                      }
                    }
                    onRemoveSymptom={(id) => store.removeSymptom(id)}
                    noteDraft={noteDraftOf(today)}
                    noteFailed={noteFailed.includes(today)}
                    onNoteDraftChange={(raw) =>
                      store.setNoteDraft(today, raw)
                    }
                    onNoteRetry={() => store.retryNote(today)}
                  />
                </div>
              </section>

              <List>
                <ListRow
                  setting
                  icon="chart"
                  title="统计"
                  subtitle={statsSubtitle}
                  arrow
                  onClick={() => navigate('/calendar/flower-stats')}
                />
                <ListRow
                  setting
                  icon="calendar-flower"
                  title="记哪些"
                  subtitle="不想记的可以关掉"
                  arrow
                  onClick={() => navigate('/settings/flower')}
                />
              </List>

              {showFertile ? (
                <p className="hd-text-sub">
                  易孕期和排卵日按历史周期估算，仅供参考，不能用于避孕或备孕判断。
                </p>
              ) : null}
            </div>
          ) : null}
        </div>

        <YearView
          year={year}
          today={today}
          inYear={inYear}
          built={yearBuilt}
          active={yearWake}
          onTopYear={setTopYear}
        />
      </div>

      {sheet?.kind === 'came' ? (
        <CameSheet
          open
          today={today}
          cycles={cycles}
          initialDate={sheet.initialDate}
          disabled={disabled}
          onOpenChange={(open) => {
            if (!open) setSheet(null)
          }}
          onCreate={(startDate) => {
            void store.createCycle({ startDate, endDate: null })
          }}
          onResume={(cycle) => {
            void store.resumeCycle(cycle.id)
          }}
        />
      ) : null}

      {sheet?.kind === 'gone' ? (
        <GoneSheet
          open
          today={today}
          cycle={lastCycle}
          disabled={disabled}
          onOpenChange={(open) => {
            if (!open) setSheet(null)
          }}
          onSave={(endDate) => {
            if (lastCycle) void store.endCycle(lastCycle.id, endDate)
          }}
        />
      ) : null}

      <UndoToast
        open={toast !== null}
        toastKey={toast?.key ?? 'period'}
        message={toast?.message ?? ''}
        actionLabel={toast?.actionLabel ?? '知道了'}
        duration={5000}
        onUndo={() => store.toastAction()}
        onConfirm={(key) =>
          store.dismissToast(typeof key === 'number' ? key : undefined)
        }
        onDismiss={(key) =>
          store.dismissToast(typeof key === 'number' ? key : undefined)
        }
      />
    </div>
  )
}
