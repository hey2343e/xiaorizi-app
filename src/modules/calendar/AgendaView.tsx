import {
  memo,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import type { Dispatch, Ref, SetStateAction } from 'react'
import { addDays } from '../../../shared/logic/dateTime'
import type {
  HolidayInk,
  HolidayPen,
  ListStyle,
} from '../../../shared/schemas/effects'
import { EmptyState } from '../../components/ui/EmptyState'
import { Skeleton } from '../../components/ui/Skeleton'
import type { StrikeKind } from '../../design/assets/strike'
import {
  AGENDA_LATE_DAYS,
  AGENDA_MAX_DAYS,
  AGENDA_STEP,
  agreeMonthStarts,
  agendaDayGroups,
  agendaMonths,
  agendaOccurrenceKey,
  agendaVisibleDays,
  isAgendaListDate,
  isOngoingTail,
  lateDeadlines,
  nextTailEnd,
} from './agenda'
import { AgendaDayChunk, LateSection } from './AgendaDay'
import type { AgendaDayChunkData } from './AgendaDay'
import { sameCalendarItems } from './calendarData'
import { dateMonthSerial, sortCalendarItems } from './calendarMath'
import { prefersReducedMotion } from './inkDeferral'
import { useDeadlineClock } from './useDeadlineClock'
import {
  currentTimeZone,
  localClock,
} from '../../../shared/logic/dateTime'
import type { CalendarItem } from './types'

export interface AgendaHandle {
  goTo: (date: string) => void
}

export interface AgendaViewProps {
  today: string
  days: number
  setDays: Dispatch<SetStateAction<number>>
  status: 'loading' | 'ready' | 'error'
  /** 列表范围正在取数（用仓库的 status 看不出来时由外面补上） */
  pending: boolean
  /** 列表要的某一段没取到 */
  failed?: boolean
  monthItems?: (monthSerial: number) => readonly CalendarItem[]
  items: readonly CalendarItem[]
  dataVersion?: number
  online: boolean
  strike: StrikeKind
  /** 外观 → 列表样子，默认卡片 */
  listStyle?: ListStyle
  /** 放假标记：画法（默认宽笔）和颜色（默认绿） */
  holidayPen?: HolidayPen
  holidayInk?: HolidayInk
  /** 今天的圈用第几个，和月视图共用 */
  which?: number
  /** 从外观回来：停在原来那一天 */
  initialScrollDate?: string
  /** 「以前没做完的」展开状态（从外观回来不收起） */
  lateExpanded?: boolean
  onLateExpandedChange?: (expanded: boolean) => void
  onToggle: (item: CalendarItem) => void
  onEdit?: (item: CalendarItem) => void
  onDelete?: (item: CalendarItem) => void
  onAdd?: (date: string) => void
  onMonth: (date: string) => void
  apiRef?: Ref<AgendaHandle>
  /** 从别的视图刚切过来：墨块没滑完前先不挂剩下的组 */
  deferChunks?: boolean
  /** 用户没等墨块滑完就操作了：请外面马上放开取数等重活 */
  onFlushHeavy?: () => void
  /** 已经挂出来的组还放不满一屏：请外面马上取后面的数据（剩下的组仍等墨块） */
  onShortFirstScreen?: () => void
}

const NO_ITEMS: readonly CalendarItem[] = []

interface AgendaData {
  dayOwn: Map<string, readonly CalendarItem[]>
  visibleDates: string[]
  dayChunks: readonly AgendaDayChunkData[]
  yesterdayItems: readonly CalendarItem[]
  lateCandidates: readonly CalendarItem[]
  todayItems: readonly CalendarItem[]
}

function reuse(
  previous: readonly CalendarItem[] | undefined,
  next: readonly CalendarItem[],
): readonly CalendarItem[] {
  if (previous && sameCalendarItems(previous, next)) return previous
  return next
}

function AgendaViewInner({
  today,
  days,
  setDays,
  status,
  pending,
  failed = false,
  monthItems,
  items,
  dataVersion,
  online,
  strike,
  listStyle = 'card',
  holidayPen = 'wide',
  holidayInk = 'green',
  which = 0,
  initialScrollDate,
  lateExpanded,
  onLateExpandedChange,
  onToggle,
  onEdit,
  onDelete,
  onAdd,
  onMonth,
  apiRef,
  deferChunks = false,
  onFlushHeavy,
  onShortFirstScreen,
}: AgendaViewProps) {
  const side = listStyle === 'side'
  const boxRef = useRef<HTMLDivElement>(null)
  const pendingScrollRef = useRef<string | null>(initialScrollDate ?? null)
  const dayCacheRef = useRef(new Map<string, readonly CalendarItem[]>())
  const chunkCacheRef = useRef(new Map<string, AgendaDayChunkData>())
  const yesterdayRef = useRef<readonly CalendarItem[]>(NO_ITEMS)
  const lateRef = useRef<readonly CalendarItem[]>(NO_ITEMS)
  const [kept, setKept] = useState<Set<string>>(() => new Set())
  const [nowMs, setNowMs] = useState(() => Date.now())
  const [renderLimit, setRenderLimit] = useState(1)
  const [firstScreenReady, setFirstScreenReady] = useState(false)
  const [gateBypassed, setGateBypassed] = useState(false)
  const previousTodayRef = useRef(today)
  const todayRef = useRef(today)
  const daysRef = useRef(days)
  const pendingRef = useRef(pending)
  const chunkingRef = useRef(false)
  const wasChunkingRef = useRef(false)
  const gateBypassedRef = useRef(false)
  const onMonthRef = useRef(onMonth)
  const onFlushHeavyRef = useRef(onFlushHeavy)
  const onShortFirstScreenRef = useRef(onShortFirstScreen)
  const shownChunkKeysRef = useRef<Set<string>>(new Set())
  const shortReportedRef = useRef(false)
  const chunkContinuedRef = useRef(false)
  todayRef.current = today
  daysRef.current = days
  pendingRef.current = pending
  onMonthRef.current = onMonth
  onFlushHeavyRef.current = onFlushHeavy
  onShortFirstScreenRef.current = onShortFirstScreen
  const effectiveDefer = deferChunks && !gateBypassed
  // 墨块还没滑完时也算「后面还没取完」，不能写出「没有安排」这类话
  const stillPending = pending || effectiveDefer

  const bypassGate = useCallback((): void => {
    if (!deferChunks || gateBypassedRef.current) return
    gateBypassedRef.current = true
    setGateBypassed(true)
    onFlushHeavyRef.current?.()
  }, [deferChunks])

  const data = useMemo<AgendaData>(() => {
    // 仓库快照版本变化时，即使外面传的回调没换，也要重新读一遍这条安排
    void dataVersion
    const empty: AgendaData = {
      dayOwn: new Map(),
      visibleDates: [today],
      dayChunks: [],
      yesterdayItems: NO_ITEMS,
      lateCandidates: NO_ITEMS,
      todayItems: NO_ITEMS,
    }
    if (status !== 'ready') return empty
    const fromDate = addDays(today, -AGENDA_LATE_DAYS)
    const toDate = addDays(today, days)
    const raw = new Map<string, CalendarItem[]>()
    const months = agendaMonths(today, days)
    for (const serial of months) {
      const list =
        monthItems !== undefined
          ? monthItems(serial)
          : items.filter(
              (item) =>
                dateMonthSerial(item.date) === serial &&
                item.date >= fromDate &&
                item.date <= toDate,
            )
      for (const item of list) {
        if (item.date < fromDate || item.date > toDate) continue
        const bucket = raw.get(item.date)
        if (bucket) bucket.push(item)
        else raw.set(item.date, [item])
      }
    }
    const dayOwn = new Map<string, readonly CalendarItem[]>()
    const cache = dayCacheRef.current
    for (const [date, list] of raw) {
      const previous = cache.get(date)
      const next = reuse(previous, sortCalendarItems(list))
      cache.set(date, next)
      dayOwn.set(date, next)
    }
    const yesterday = addDays(today, -1)
    const yesterdayItems = dayOwn.get(yesterday) ?? NO_ITEMS
    const nextYesterday =
      yesterdayRef.current.length === 0 && yesterdayItems.length === 0
        ? NO_ITEMS
        : reuse(yesterdayRef.current, yesterdayItems)
    yesterdayRef.current = nextYesterday
    const lateList: CalendarItem[] = []
    for (
      let offset = AGENDA_LATE_DAYS;
      offset >= 1;
      offset -= 1
    ) {
      const date = addDays(today, -offset)
      const list = dayOwn.get(date)
      if (!list) continue
      for (const item of list) {
        if (item.kind === 'deadline') lateList.push(item)
      }
    }
    const nextLate =
      lateRef.current.length === 0 && lateList.length === 0
        ? NO_ITEMS
        : reuse(lateRef.current, lateList)
    lateRef.current = nextLate
    const baseVisibleDates = agendaVisibleDays(today, days, dayOwn)
    // 取数失败时数据不全，不能把空着的今天写成「今天没有安排」
    const visibleDates =
      failed && (dayOwn.get(today)?.length ?? 0) === 0
        ? baseVisibleDates.filter((date) => date !== today)
        : baseVisibleDates
    const previousChunks = chunkCacheRef.current
    const nextChunks = new Map<string, AgendaDayChunkData>()
    const dayChunks: AgendaDayChunkData[] = []
    for (const group of agendaDayGroups(visibleDates)) {
      const { key } = group
      const days = group.dates.map((date) => ({
        date,
        ownItems: dayOwn.get(date) ?? NO_ITEMS,
      }))
      const previous = previousChunks.get(key)
      const reused =
        previous !== undefined &&
        previous.days.length === days.length &&
        previous.days.every(
          (day, dayIndex) =>
            day.date === days[dayIndex]?.date &&
            day.ownItems === days[dayIndex]?.ownItems,
        )
      const chunk = reused
        ? previous
        : { key, days }
      dayChunks.push(chunk)
      nextChunks.set(key, chunk)
    }
    chunkCacheRef.current = nextChunks
    return {
      dayOwn,
      visibleDates,
      dayChunks,
      yesterdayItems: nextYesterday,
      lateCandidates: nextLate,
      todayItems: dayOwn.get(today) ?? NO_ITEMS,
    }
  }, [status, today, days, monthItems, items, dataVersion, failed])

  const late = useMemo(
    () =>
      lateDeadlines({
        items: data.lateCandidates,
        today,
        keptKeys: kept,
      }),
    [data.lateCandidates, today, kept],
  )
  const monthStartsRef = useRef<Set<string> | null>(null)
  const monthStarts = useMemo(() => {
    const next = agreeMonthStarts(monthStartsRef.current, data.visibleDates)
    monthStartsRef.current = next
    return next
  }, [data.visibleDates])

  const targetChunks =
    status === 'ready' ? data.dayChunks.length : 0
  const shownChunks =
    status !== 'ready' ? 0 : Math.min(renderLimit, targetChunks)
  const chunking =
    status === 'ready' && renderLimit < targetChunks
  chunkingRef.current = chunking
  const shownDayChunks =
    status === 'ready'
      ? data.dayChunks.filter(
          (chunk, index) =>
            index < shownChunks || shownChunkKeysRef.current.has(chunk.key),
        )
      : []
  // 已经取到的数据里今天和后面的日子都没有安排（早于 nowTime 算出的跨夜条先不算）
  const noLoadedContent =
    late.length === 0 &&
    data.todayItems.length === 0 &&
    !data.visibleDates.some((date) => date !== today)

  useLayoutEffect(() => {
    if (status !== 'ready') {
      shownChunkKeysRef.current = new Set()
      return
    }
    shownChunkKeysRef.current = new Set(
      data.dayChunks
        .filter(
          (chunk, index) =>
            index < shownChunks || shownChunkKeysRef.current.has(chunk.key),
        )
        .map((chunk) => chunk.key),
    )
  }, [status, data.dayChunks, shownChunks])

  // 刚进列表只挂够盖住一屏的组；剩下的等墨块滑完再一组一组补
  useLayoutEffect(() => {
    if (status !== 'ready' || firstScreenReady) return
    if (!effectiveDefer) shortReportedRef.current = false
    // 已经什么都挂不出来（今天和已取过的月份都没有安排），第一屏当然放不满
    if (effectiveDefer && !shortReportedRef.current && noLoadedContent) {
      shortReportedRef.current = true
      onShortFirstScreenRef.current?.()
    }
    const box = boxRef.current
    if (!box) return
    if (targetChunks === 0) {
      setFirstScreenReady(true)
      return
    }
    if (renderLimit > targetChunks) {
      setRenderLimit(Math.max(1, targetChunks))
      return
    }
    const height =
      box.clientHeight > 0 ? box.clientHeight : Math.max(0, window.innerHeight - 200)
    if (
      renderLimit < targetChunks &&
      box.scrollHeight <= height
    ) {
      setRenderLimit(renderLimit + 1)
      return
    }
    if (
      effectiveDefer &&
      !shortReportedRef.current &&
      box.scrollHeight <= height
    ) {
      shortReportedRef.current = true
      onShortFirstScreenRef.current?.()
    }
    setFirstScreenReady(true)
  }, [
    status,
    targetChunks,
    renderLimit,
    firstScreenReady,
    data.dayChunks,
    pending,
    failed,
    late.length,
    days,
    effectiveDefer,
    noLoadedContent,
  ])

  useEffect(() => {
    if (status !== 'ready') {
      if (firstScreenReady) {
        setFirstScreenReady(false)
      }
      return
    }
    if (!firstScreenReady) return
    if (renderLimit > targetChunks) {
      setRenderLimit(Math.max(1, targetChunks))
      return
    }
    if (renderLimit >= targetChunks) return
    if (effectiveDefer) return
    if (prefersReducedMotion()) {
      // 没有墨块要保护：第一屏出来后剩下的组一次全挂上，不等、不分批
      chunkContinuedRef.current = true
      setRenderLimit(targetChunks)
      return
    }
    const frame = window.requestAnimationFrame(() => {
      chunkContinuedRef.current = true
      setRenderLimit((current) => Math.min(targetChunks, current + 1))
    })
    return () => window.cancelAnimationFrame(frame)
  }, [status, firstScreenReady, targetChunks, renderLimit, effectiveDefer])

  const clock = useDeadlineClock(data.todayItems)
  const clockDate = clock.date
  const clockTime = clock.time

  const timeZone = currentTimeZone()
  const nowTime = localClock(nowMs, timeZone).time

  // 新数据取回来时，用取到的这一刻重新算「现在」，不能沿用打开页面时的时间
  useLayoutEffect(() => {
    setNowMs(Date.now())
  }, [data])

  useEffect(() => {
    if (previousTodayRef.current === today) return
    previousTodayRef.current = today
    setNowMs(Date.now())
  }, [today])

  useEffect(() => {
    const update = (): void => {
      setNowMs(Date.now())
    }
    const onVisibility = (): void => {
      if (document.visibilityState === 'visible') update()
    }
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('focus', update)
    window.addEventListener('pageshow', update)
    return () => {
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('focus', update)
      window.removeEventListener('pageshow', update)
    }
  }, [])

  useEffect(() => {
    const now = Date.now()
    const next = nextTailEnd(data.yesterdayItems, today, now, timeZone)
    if (next === null) return
    const timer = window.setTimeout(() => {
      setNowMs(Date.now())
    }, Math.max(0, next - now))
    return () => window.clearTimeout(timer)
  }, [data.yesterdayItems, today, nowMs, timeZone])

  const handleToggle = useCallback(
    (item: CalendarItem) => {
      if (item.kind === 'deadline' && item.date < todayRef.current) {
        const key = agendaOccurrenceKey(item)
        setKept((previous) => {
          if (previous.has(key)) return previous
          const next = new Set(previous)
          next.add(key)
          return next
        })
      }
      onToggle(item)
    },
    [onToggle],
  )

  const todayHasTail = useMemo(() => {
    for (const item of data.yesterdayItems) {
      if (
        item.date === addDays(today, -1) &&
        isOngoingTail(item, nowTime)
      ) {
        return true
      }
    }
    return false
  }, [data.yesterdayItems, today, nowTime])

  const hasFutureDay = data.visibleDates.some((date) => date !== today)
  const todayEmpty = data.todayItems.length === 0 && !todayHasTail
  const nothing =
    late.length === 0 &&
    !hasFutureDay &&
    todayEmpty
  const searching =
    !failed &&
    todayEmpty &&
    !hasFutureDay &&
    days <= AGENDA_MAX_DAYS &&
    (stillPending || days < AGENDA_MAX_DAYS)

  // 60 天里什么都没有时自动往后看，一直看到一年
  useEffect(() => {
    if (status !== 'ready' || stillPending || failed) return
    if (!todayEmpty || hasFutureDay) return
    if (days >= AGENDA_MAX_DAYS) return
    setDays(AGENDA_MAX_DAYS)
  }, [
    status,
    stillPending,
    failed,
    todayEmpty,
    hasFutureDay,
    days,
    setDays,
  ])

  const scrollToDate = useCallback((date: string): boolean => {
    const box = boxRef.current
    if (!box) return false
    const calm = window.matchMedia(
      '(prefers-reduced-motion: reduce)',
    ).matches
    if (date === todayRef.current) {
      onMonthRef.current(date)
      box.scrollTo({ top: 0, behavior: calm ? 'auto' : 'smooth' })
      return true
    }
    const section = box.querySelector<HTMLElement>(
      `[data-day="${date}"]`,
    )
    // 那一天还没挂上就先不滚，等真的挂上了再滑；找不到时留在原处，不能滚到顶
    if (!section) return false
    const top =
      box.scrollTop +
      section.getBoundingClientRect().top -
      box.getBoundingClientRect().top -
      8
    box.scrollTo({
      top: Math.max(0, top),
      behavior: calm ? 'auto' : 'smooth',
    })
    return true
  }, [])

  const track = useCallback((): void => {
    const box = boxRef.current
    if (!box) return
    const top = box.getBoundingClientRect().top + 24
    const dayNodes = box.querySelectorAll<HTMLElement>('[data-day]')
    for (const node of dayNodes) {
      if (node.getBoundingClientRect().bottom > top) {
        const date = node.dataset.day
        if (date) onMonthRef.current(date)
        break
      }
    }
    if (pendingRef.current || chunkingRef.current) return
    if (box.scrollHeight - box.scrollTop - box.clientHeight < 600) {
      setDays((current) =>
        current >= AGENDA_MAX_DAYS
          ? current
          : Math.min(AGENDA_MAX_DAYS, current + AGENDA_STEP),
      )
    }
  }, [setDays])

  const handleScroll = useCallback((): void => {
    const box = boxRef.current
    const mountAll =
      box !== null &&
      chunkingRef.current &&
      box.scrollHeight - box.scrollTop - box.clientHeight < 600 &&
      status === 'ready' &&
      renderLimit < targetChunks
    if (mountAll) {
      // 用户已经滑到底了：先把现在这边的组都挂上，不能停在一片空白
      setRenderLimit(targetChunks)
    }
    bypassGate()
    if (!mountAll) track()
  }, [bypassGate, track, status, renderLimit, targetChunks])

  const goTo = useCallback(
    (date: string): void => {
      bypassGate()
      const todayNow = todayRef.current
      if (!isAgendaListDate(date, todayNow)) return
      if (date === todayNow) {
        pendingScrollRef.current = null
        scrollToDate(date)
        return
      }
      const diff = Math.round(
        (Date.parse(`${date}T00:00:00Z`) -
          Date.parse(`${todayNow}T00:00:00Z`)) /
          86_400_000,
      )
      const needed = Math.min(AGENDA_MAX_DAYS, diff + 14)
      if (needed > daysRef.current) {
        pendingScrollRef.current = date
        setDays((current) => Math.max(current, needed))
        return
      }
      if (!scrollToDate(date)) pendingScrollRef.current = date
    },
    [bypassGate, scrollToDate, setDays],
  )

  useImperativeHandle(apiRef, () => ({ goTo }), [goTo])

  useLayoutEffect(() => {
    if (status !== 'ready') return
    if (failed || searching) return
    if (stillPending && nothing) return
    track()
  }, [data, status, pending, stillPending, nothing, failed, searching, track])

  useLayoutEffect(() => {
    const wasChunking = wasChunkingRef.current
    wasChunkingRef.current = chunking
    if (!wasChunking || chunking || status !== 'ready') return
    track()
  }, [chunking, status, track])

  useLayoutEffect(() => {
    const pendingDate = pendingScrollRef.current
    if (!pendingDate) return
    if (status !== 'ready') return
    const box = boxRef.current
    if (!box) return
    const targetIndex = data.dayChunks.findIndex((chunk) =>
      chunk.days.some((entry) => entry.date === pendingDate),
    )
    if (targetIndex === -1) return
    if (renderLimit < targetChunks) {
      // 用户明确要去的那一天：先全部挂齐再滑，位置才准，也别等逐组补
      setRenderLimit(targetChunks)
      return
    }
    if (!box.querySelector(`[data-day="${pendingDate}"]`)) return
    pendingScrollRef.current = null
    scrollToDate(pendingDate)
  }, [data, renderLimit, targetChunks, status, scrollToDate])

  if (status === 'error') {
    return <div className="hd-cal hd-agenda" data-style={listStyle} />
  }
  const showSkeleton =
    status === 'loading' ||
    searching ||
    (!failed && stillPending && nothing)
  if (showSkeleton && late.length === 0) {
    return (
      <div className="hd-cal hd-agenda" data-style={listStyle}>
        <div className="hd-agenda__scroll">
          <Skeleton rows={4} label="正在加载安排" />
        </div>
      </div>
    )
  }
  if (nothing && !failed) {
    return (
      <div className="hd-cal hd-agenda" data-style={listStyle}>
        <EmptyState
          className="flex-1 justify-center"
          description={
            <>
              接下来没有安排
              <br />
              好好休息吧
            </>
          }
          actionLabel={online ? '添加日程' : undefined}
          onAction={online ? () => onAdd?.(today) : undefined}
        />
      </div>
    )
  }
  if (nothing && failed) {
    return <div className="hd-cal hd-agenda" data-style={listStyle} />
  }
  const atEnd =
    status === 'ready' &&
    firstScreenReady &&
    days >= AGENDA_MAX_DAYS &&
    !chunking &&
    !stillPending &&
    !failed &&
    !effectiveDefer

  return (
    <div className="hd-cal hd-agenda" data-style={listStyle}>
      <hr className="hd-divider" />
      <div
        className="hd-agenda__scroll"
        ref={boxRef}
        onScroll={handleScroll}
        data-chunking={chunking ? '' : undefined}
        tabIndex={0}
        role="group"
        aria-label="接下来的安排"
      >
        {late.length > 0 ? (
          <LateSection
            late={late}
            today={today}
            clockDate={today}
            clockTime="00:00"
            strike={strike}
            online={online}
            side={side}
            lateExpanded={lateExpanded}
            onLateExpandedChange={onLateExpandedChange}
            onToggle={handleToggle}
            onEdit={onEdit}
            onDelete={onDelete}
          />
        ) : null}
        {showSkeleton ? (
          <Skeleton rows={4} label="正在加载安排" />
        ) : (
          shownDayChunks.map((chunk) => {
            const hasToday = chunk.days.some(
              (entry) => entry.date === today,
            )
            return (
              <AgendaDayChunk
                key={chunk.key}
                chunk={chunk}
                today={today}
                nowTime={hasToday ? nowTime : ''}
                yesterdayItems={
                  hasToday ? data.yesterdayItems : NO_ITEMS
                }
                clockDate={hasToday ? clockDate : ''}
                clockTime={hasToday ? clockTime : ''}
                strike={strike}
                online={online}
                side={side}
                which={which}
                holidayPen={holidayPen}
                holidayInk={holidayInk}
                monthStarts={monthStarts}
                onToggle={handleToggle}
                onEdit={onEdit}
                onDelete={onDelete}
              />
            )
          })
        )}
        {showSkeleton ? null : (
          <p className="hd-text-sub hd-agenda__end">
            {atEnd ? '一年以后的，在月历里看' : ' '}
          </p>
        )}
      </div>
    </div>
  )
}

export const AgendaView = memo(AgendaViewInner)
