/**
 * 日视图、周视图共用：三页（前一天/周、现在、后一天/周）+ 按钟点排的安排。
 * 日视图多一条可单独滑动的日期条；周视图的日期在最上面跟整页一起翻。
 * 换天、换周和停在哪照 02 §9.6、§9.7：点空白加日程、跨半夜、并排、竖线、
 * 当前时间线、放大缩小、看不见时的提示都在这里共用。
 */
import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import type { Ref } from 'react'
import { flushSync } from 'react-dom'
import {
  addDays,
  currentTimeZone,
  localClock,
  parseDateParts,
} from '../../../shared/logic/dateTime'
import { Icon } from '../../components/ui/Icon'
import { IconButton } from '../../components/ui/IconButton'
import { attachMonthPager } from '../../design/assets/monthPager'
import type { MonthPager, PagerKind } from '../../design/assets/monthPager'
import { attachTimeline } from '../../design/assets/dayTimeline'
import type { Timeline } from '../../design/assets/dayTimeline'
import { attachTopsPull } from '../../design/assets/topsPull'
import type { TopsPull } from '../../design/assets/topsPull'
import type { StrikeKind } from '../../design/assets/strike'
import type { DayTurn } from '../../../shared/schemas/effects'
import type {
  HolidayInk,
  HolidayPen,
} from '../../../shared/schemas/effects'
import {
  dateMonthSerial,
  isMonthSerialInRange,
} from './calendarMath'
import type { CalendarItem } from './types'
import type { CategoryDto } from './calendarApi'
import {
  buildDayViewTitle,
  buildWeekViewSubtitle,
} from './calendarText'
import {
  entriesOf,
  mondayOf,
  weekOf,
  weekSelectionFor,
} from './timeline'
import type { TimelineEntry } from './timeline'
import { TimePage } from './TimePage'
import type { TimeSlot } from './TimePage'
import { WeekPage } from './WeekPage'
import { WeekStrip } from './WeekStrip'
import { loadHourHeight, saveHourHeight } from './hourHeight'
import {
  loadTopsHeight,
  saveTopsHeight,
} from './topsHeight'

export interface TimeHandle {
  goTo: (date: string) => void
  today: () => void
}

export interface TimeViewProps {
  /** 日视图或周视图 */
  kind?: 'day' | 'week'
  selected: string
  /** 换到某一天（同时让月视图的月份跟着走） */
  onSelect: (date: string) => void
  today: string
  which: number
  online: boolean
  strike: StrikeKind
  categories?: readonly CategoryDto[]
  monthTurn: PagerKind
  dayTurn: DayTurn
  holidayPen?: HolidayPen
  holidayInk?: HolidayInk
  status: 'loading' | 'ready' | 'error'
  loadFailed: boolean
  /** 某一天（周视图是一周）要的数据还没取到 */
  pendingFor: (date: string) => boolean
  /** 某一天自己的安排（已经按天收好） */
  dayItemsFor: (date: string) => readonly CalendarItem[]
  onToggle: (item: CalendarItem) => void
  onEdit?: (item: CalendarItem) => void
  onAdd?: (date: string, start?: string) => void
  /** 周视图点日期、「+2」、竖线去那一天的日视图 */
  onSeeDay?: (date: string) => void
  /** 打开时停在哪一分钟（从日视图返回周视图用） */
  initialMinute?: number | null
  ref?: Ref<TimeHandle>
}

function validDate(date: string): boolean {
  return (
    parseDateParts(date) !== null &&
    isMonthSerialInRange(dateMonthSerial(date))
  )
}

function sameEntry(first: TimelineEntry, second: TimelineEntry): boolean {
  if (
    first.at !== second.at ||
    first.from !== second.from ||
    first.to !== second.to ||
    first.part !== second.part ||
    first.top !== second.top
  ) {
    return false
  }
  const a = first.item
  const b = second.item
  return (
    a.eventId === b.eventId &&
    a.originalDate === b.originalDate &&
    a.date === b.date &&
    a.kind === b.kind &&
    a.title === b.title &&
    a.color === b.color &&
    a.allDay === b.allDay &&
    a.startTime === b.startTime &&
    a.endTime === b.endTime &&
    a.completed === b.completed &&
    a.recurring === b.recurring
  )
}

function sameEntries(
  first: readonly TimelineEntry[],
  second: readonly TimelineEntry[],
): boolean {
  return (
    first.length === second.length &&
    first.every((entry, index) => {
      const other = second[index]
      return other !== undefined && sameEntry(entry, other)
    })
  )
}

function useLocalMinute(): number {
  const [instant, setInstant] = useState(() => Date.now())
  useEffect(() => {
    let timer: number | undefined
    const schedule = (): void => {
      if (timer !== undefined) window.clearTimeout(timer)
      const now = Date.now()
      setInstant(now)
      const delay = 60_000 - (now % 60_000) + 30
      timer = window.setTimeout(schedule, Math.max(1000, delay))
    }
    const onVisibility = (): void => {
      if (document.visibilityState === 'visible') schedule()
    }
    schedule()
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('focus', schedule)
    window.addEventListener('pageshow', schedule)
    return () => {
      if (timer !== undefined) window.clearTimeout(timer)
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('focus', schedule)
      window.removeEventListener('pageshow', schedule)
    }
  }, [])
  const clock = localClock(instant, currentTimeZone())
  return clock.hour * 60 + clock.minute
}

export function TimeView({
  kind = 'day',
  selected,
  onSelect,
  today,
  which,
  online,
  strike,
  categories,
  monthTurn,
  dayTurn,
  holidayPen = 'wide',
  holidayInk = 'green',
  status,
  loadFailed,
  pendingFor,
  dayItemsFor,
  onToggle,
  onEdit,
  onAdd,
  onSeeDay,
  initialMinute = null,
  ref,
}: TimeViewProps) {
  const isWeek = kind === 'week'
  const seeDay = onSeeDay ?? onSelect
  const rootRef = useRef<HTMLDivElement>(null)
  const pagesRef = useRef<HTMLDivElement>(null)
  const stripRef = useRef<HTMLDivElement>(null)
  const timelineRef = useRef<Timeline | null>(null)
  const topsRef = useRef<TopsPull | null>(null)
  const pagerRef = useRef<MonthPager | null>(null)
  const stripPagerRef = useRef<MonthPager | null>(null)
  const entriesCacheRef = useRef(
    new Map<
      string,
      {
        previous: readonly CalendarItem[]
        own: readonly CalendarItem[]
        entries: TimelineEntry[]
      }
    >(),
  )
  const [hour, setHour] = useState(() => loadHourHeight())
  const [side, setSide] = useState<{ prev?: string; next?: string }>({})
  const [slot, setSlot] = useState<TimeSlot | null>(null)
  const [hidden, setHidden] = useState<[number, number]>([0, 0])
  const nowMin = useLocalMinute()
  const initialScrollDoneRef = useRef(false)
  const wantRef = useRef<string | null>(null)
  const pendingScrollNowRef = useRef(false)
  // 翻页开始那一刻的日子和今天：翻完按它算落点，途中过零点、换选中也不影响
  const mainBaseDateRef = useRef(selected)
  const mainBaseTodayRef = useRef(today)
  const stripBaseDateRef = useRef(selected)
  // 点今天、点日期条等明确跳转时，先把正在翻的页停掉且不让它落到旧目标
  const suppressLandingRef = useRef(false)
  const selectedRef = useRef(selected)
  const todayRef = useRef(today)
  const nowMinRef = useRef(nowMin)
  const hourRef = useRef(hour)
  const dayTurnRef = useRef(dayTurn)
  selectedRef.current = selected
  todayRef.current = today
  nowMinRef.current = nowMin
  hourRef.current = hour
  dayTurnRef.current = dayTurn
  const kindRef = useRef<PagerKind>('turn')
  kindRef.current = isWeek
    ? monthTurn
    : dayTurn === 'button'
      ? monthTurn
      : dayTurn
  const failed = status === 'error' || loadFailed
  const stepBy = useCallback(
    (date: string, direction: number): string =>
      isWeek
        ? addDays(mondayOf(date), direction * 7)
        : addDays(date, direction),
    [isWeek],
  )
  const nowKey = isWeek ? mondayOf(selected) : selected
  const prevDate = side.prev ?? stepBy(selected, -1)
  const nextDate = side.next ?? stepBy(selected, 1)

  const entriesFor = useCallback(
    (date: string): readonly TimelineEntry[] => {
      const previous = dayItemsFor(addDays(date, -1))
      const own = dayItemsFor(date)
      const cached = entriesCacheRef.current.get(date)
      if (cached && cached.previous === previous && cached.own === own) {
        return cached.entries
      }
      const entries = entriesOf([...previous, ...own], date)
      if (cached && sameEntries(cached.entries, entries)) {
        cached.previous = previous
        cached.own = own
        return cached.entries
      }
      entriesCacheRef.current.set(date, { previous, own, entries })
      return entries
    },
    [dayItemsFor],
  )

  /** 停掉正在翻的页（主页面和日期条），不让旧翻页再落一次 */
  const stopFlips = useCallback((): void => {
    const main = pagerRef.current
    if (main) {
      if (pagesRef.current?.dataset.moving !== undefined) {
        suppressLandingRef.current = true
        main.settle()
        suppressLandingRef.current = false
      }
    }
    const strip = stripPagerRef.current
    if (strip) {
      if (stripRef.current?.dataset.moving !== undefined) {
        suppressLandingRef.current = true
        strip.settle()
        suppressLandingRef.current = false
      }
    }
    wantRef.current = null
    flushSync(() => {
      setSide({})
      setSlot(null)
    })
  }, [])

  const goTo = useCallback(
    (date: string): void => {
      if (!validDate(date)) return
      // 翻页途中跳去某一天：先停掉原来的翻页，再从停下的那天翻到目标
      stopFlips()
      const current = selectedRef.current
      const targetKey = isWeek ? mondayOf(date) : date
      const currentKey = isWeek ? mondayOf(current) : current
      const landing = isWeek
        ? weekSelectionFor(date, todayRef.current)
        : date
      const pager = pagerRef.current
      if (!pager) {
        onSelect(landing)
        return
      }
      if (targetKey === currentKey) {
        if (isWeek && landing !== current) onSelect(landing)
        return
      }
      mainBaseDateRef.current = current
      mainBaseTodayRef.current = todayRef.current
      wantRef.current = date
      const direction: 1 | -1 = targetKey > currentKey ? 1 : -1
      flushSync(() => {
        setSide({ [direction > 0 ? 'next' : 'prev']: targetKey })
      })
      pager.go(direction)
    },
    [onSelect, isWeek, stopFlips],
  )
  const goToRef = useRef(goTo)
  goToRef.current = goTo

  useImperativeHandle(
    ref,
    () => ({
      goTo,
      today: () => {
        const target = todayRef.current
        // 翻页途中点今天：先停掉正在翻的页，不能让它翻完落到明天/下周
        stopFlips()
        const current = selectedRef.current
        if (isWeek) {
          const here = weekOf(current).includes(target)
          if (here) {
            if (current !== target) onSelect(target)
            timelineRef.current?.scrollTo(nowMinRef.current, true)
          } else {
            pendingScrollNowRef.current = true
            goTo(target)
          }
          return
        }
        if (current !== target) {
          pendingScrollNowRef.current = true
          goTo(target)
        } else {
          timelineRef.current?.scrollTo(nowMinRef.current, true)
        }
      },
    }),
    [goTo, isWeek, onSelect, stopFlips],
  )

  // 主翻页：换天
  useLayoutEffect(() => {
    const pages = pagesRef.current
    if (!pages) return
    const pager = attachMonthPager(
      pages,
      (direction) => {
        if (suppressLandingRef.current) return
        // 落点用开始翻的那一刻的日子算，不用途中可能被过零点换过的选中
        const current = mainBaseDateRef.current
        const dayAtStart = mainBaseTodayRef.current
        const wanted = wantRef.current
        wantRef.current = null
        let target: string
        if (wanted !== null) {
          target = isWeek ? weekSelectionFor(wanted, dayAtStart) : wanted
        } else if (isWeek) {
          target = weekSelectionFor(
            addDays(mondayOf(current), direction * 7),
            dayAtStart,
          )
        } else {
          target = addDays(current, direction)
        }
        flushSync(() => {
          setSide({})
          setSlot(null)
          if (validDate(target)) onSelect(target)
        })
        // 紧接着连翻时，下一段从刚落下的那天算起
        if (validDate(target)) mainBaseDateRef.current = target
        mainBaseTodayRef.current = todayRef.current
      },
      () => kindRef.current,
    )
    // 在 pager 自己的 pointerdown 之后记下起点：如果按下的同时刚才那页立刻翻开，记的是翻开后的日子
    const rememberStart = (): void => {
      if (pages.dataset.moving !== undefined) return
      mainBaseDateRef.current = selectedRef.current
      mainBaseTodayRef.current = todayRef.current
    }
    pages.addEventListener('pointerdown', rememberStart)
    pagerRef.current = pager
    return () => {
      pages.removeEventListener('pointerdown', rememberStart)
      pager.destroy()
      if (pagerRef.current === pager) pagerRef.current = null
    }
  }, [onSelect, isWeek])

  // 日期条翻周：始终平移
  useLayoutEffect(() => {
    const strip = stripRef.current
    if (!strip) return
    const pager = attachMonthPager(
      strip,
      (direction) => {
        if (suppressLandingRef.current) return
        const target = addDays(stripBaseDateRef.current, direction * 7)
        flushSync(() => {
          if (!validDate(target)) return
          setSide({})
          setSlot(null)
          onSelect(target)
        })
        if (validDate(target)) stripBaseDateRef.current = target
      },
      () => 'slide',
    )
    const rememberStart = (): void => {
      if (strip.dataset.moving !== undefined) return
      stripBaseDateRef.current = selectedRef.current
    }
    strip.addEventListener('pointerdown', rememberStart)
    stripPagerRef.current = pager
    return () => {
      strip.removeEventListener('pointerdown', rememberStart)
      pager.destroy()
      if (stripPagerRef.current === pager) stripPagerRef.current = null
    }
  }, [onSelect])

  // 右下角箭头：先把上一次翻完，再按箭头方向翻一次
  const turnBy = useCallback((direction: 1 | -1): void => {
    const pager = pagerRef.current
    if (!pager) return
    pager.settle()
    mainBaseDateRef.current = selectedRef.current
    mainBaseTodayRef.current = todayRef.current
    pager.go(direction)
  }, [])

  // 最上面那几条能上下拉：日视图、周视图分开记在这台设备上。
  // 先接它，再挡一下：按在短横线上时，别让后面的时间刻度把这一下当成拖画布。
  useLayoutEffect(() => {
    const root = rootRef.current
    if (!root) return
    // 短横线按得到的范围比画出来的大，往上多出的那一截可能盖住最下面一条；
    // 那一截里点下去，转给底下真正的那一条（勾选、点开、周视图「+2」）。
    let mode: 'spill' | 'grip' | null = null
    const spill = (event: Event): boolean => {
      const target = event.target
      if (!(target instanceof Element)) return false
      const grip = target.closest<HTMLElement>('.hd-grip')
      if (!grip) return false
      const box = grip.getBoundingClientRect()
      return event instanceof MouseEvent && event.clientY < box.top
    }
    const onDown = (event: Event): void => {
      if (!(event instanceof PointerEvent) || !event.isPrimary) return
      const target = event.target
      const grip =
        target instanceof Element
          ? target.closest<HTMLElement>('.hd-grip')
          : null
      if (!grip) {
        mode = null
        return
      }
      mode = spill(event) ? 'spill' : 'grip'
      if (mode === 'spill') event.stopImmediatePropagation()
    }
    const onMoveUp = (event: Event): void => {
      if (mode === 'spill') event.stopImmediatePropagation()
    }
    const onClick = (event: MouseEvent): void => {
      if (mode !== 'spill') return
      mode = null
      event.preventDefault()
      event.stopImmediatePropagation()
      const hit = document
        .elementsFromPoint(event.clientX, event.clientY)
        .find((element) => !element.closest('.hd-grip'))
      hit?.dispatchEvent(
        new MouseEvent('click', {
          bubbles: true,
          cancelable: true,
          clientX: event.clientX,
          clientY: event.clientY,
          button: 0,
        }),
      )
    }
    root.addEventListener('pointerdown', onDown, true)
    root.addEventListener('pointermove', onMoveUp, true)
    root.addEventListener('pointerup', onMoveUp, true)
    root.addEventListener('pointercancel', onMoveUp, true)
    root.addEventListener('click', onClick, true)
    const tops = attachTopsPull(root, {
      height: loadTopsHeight(isWeek ? 'week' : 'day'),
      onHeight: (height) => {
        saveTopsHeight(isWeek ? 'week' : 'day', height)
        timelineRef.current?.sync()
      },
    })
    const guard = (event: Event): void => {
      const target = event.target
      if (
        mode !== 'spill' &&
        target instanceof Element &&
        target.closest('.hd-grip')
      ) {
        event.stopImmediatePropagation()
      }
    }
    root.addEventListener('pointerdown', guard, true)
    root.addEventListener('pointermove', guard, true)
    root.addEventListener('pointerup', guard, true)
    root.addEventListener('pointercancel', guard, true)
    root.addEventListener('click', guard, true)
    topsRef.current = tops
    return () => {
      root.removeEventListener('pointerdown', onDown, true)
      root.removeEventListener('pointermove', onMoveUp, true)
      root.removeEventListener('pointerup', onMoveUp, true)
      root.removeEventListener('pointercancel', onMoveUp, true)
      root.removeEventListener('click', onClick, true)
      root.removeEventListener('pointerdown', guard, true)
      root.removeEventListener('pointermove', guard, true)
      root.removeEventListener('pointerup', guard, true)
      root.removeEventListener('pointercancel', guard, true)
      root.removeEventListener('click', guard, true)
      tops.destroy()
      if (topsRef.current === tops) topsRef.current = null
    }
  }, [isWeek])

  // 时间刻度：缩放、拖画布、滚到哪、看不见的有几个
  useLayoutEffect(() => {
    const root = rootRef.current
    if (!root) return
    const timeline = attachTimeline(root, {
      hour: hourRef.current,
      onHour: (next) => {
        saveHourHeight(next)
        setHour(next)
      },
      before: () => pagerRef.current?.settle(),
      swipe: () => !isWeek && dayTurnRef.current !== 'button',
      onHidden: (above, below) => setHidden([above, below]),
    })
    timelineRef.current = timeline
    return () => {
      timeline.destroy()
      if (timelineRef.current === timeline) timelineRef.current = null
    }
  }, [isWeek])

  // 每次渲染后：重新数最上面还有几条没露，新出现的页滚到同一个钟点，重新数看不见的
  useLayoutEffect(() => {
    topsRef.current?.sync()
    timelineRef.current?.sync()
  })

  // 第一次打开停在哪：今天停在现在（三分之一处），别的日子停在第一条前 45 分钟，没有停在 8:00
  useLayoutEffect(() => {
    if (initialScrollDoneRef.current) return
    if (status !== 'ready' && !failed) return
    if (pendingFor(selected) && !failed) return
    const timeline = timelineRef.current
    if (!timeline) return
    initialScrollDoneRef.current = true
    if (initialMinute !== null) {
      timeline.scrollTo(initialMinute, false, 0)
      return
    }
    if (isWeek) {
      const days = weekOf(selected)
      if (days.includes(today)) {
        timeline.scrollTo(nowMin)
        return
      }
      const first = Math.min(
        ...days.flatMap((date) =>
          entriesFor(date)
            .filter((entry) => !entry.top)
            .map((entry) => entry.from),
        ),
        1440,
      )
      timeline.scrollTo(
        first === 1440 ? 480 : Math.max(0, first - 45),
        false,
        0,
      )
      return
    }
    if (selected === today) {
      timeline.scrollTo(nowMin)
      return
    }
    const first = Math.min(
      ...entriesFor(selected)
        .filter((entry) => !entry.top)
        .map((entry) => entry.from),
      1440,
    )
    timeline.scrollTo(first === 1440 ? 480 : Math.max(0, first - 45), false, 0)
  }, [
    status,
    failed,
    pendingFor,
    selected,
    today,
    nowMin,
    entriesFor,
    isWeek,
    initialMinute,
  ])

  // 从「今天」回到今天以后，等现在这一页出来再滚到现在
  useLayoutEffect(() => {
    if (!pendingScrollNowRef.current) return
    if (selected !== today) return
    pendingScrollNowRef.current = false
    timelineRef.current?.scrollTo(nowMinRef.current, false)
  }, [selected, today])

  // 过了零点：原来选中的就是昨天，跟着换到今天；正在翻页时不另外跳
  const previousTodayRef = useRef(today)
  useEffect(() => {
    const previous = previousTodayRef.current
    previousTodayRef.current = today
    if (previous === today) return
    if (selectedRef.current !== previous) return
    if (
      pagesRef.current?.dataset.moving !== undefined ||
      stripRef.current?.dataset.moving !== undefined
    ) {
      return
    }
    wantRef.current = null
    setSide({})
    setSlot(null)
    onSelect(today)
  }, [today, onSelect])

  // 翻页点阵对齐的两个偏移量，两份 .hd-pages 都写
  useLayoutEffect(() => {
    const pages = pagesRef.current
    if (!pages) return
    const update = (): void => {
      const rect = pages.getBoundingClientRect()
      const paper = pages.closest<HTMLElement>('.hd-paper')
      if (!paper) return
      const box = paper.getBoundingClientRect()
      for (const element of [pages, stripRef.current]) {
        if (!element) continue
        const target = element.getBoundingClientRect()
        element.style.setProperty('--hd-dot-x', `${box.left - rect.left}px`)
        element.style.setProperty(
          '--hd-dot-y',
          `${box.top - target.top - 14}px`,
        )
      }
    }
    update()
    if (typeof ResizeObserver !== 'function') return
    const observer = new ResizeObserver(update)
    observer.observe(pages)
    return () => observer.disconnect()
  }, [])

  const countOf = useCallback(
    (date: string): number => entriesFor(date).length,
    [entriesFor],
  )

  const stripPages = useMemo(
    () =>
      (
        [
          [-7, 'prev'],
          [0, 'now'],
          [7, 'next'],
        ] as const
      ).map(([offset, at]) => {
        const monday = mondayOf(addDays(selected, offset))
        const days = Array.from({ length: 7 }, (_, index) =>
          addDays(monday, index),
        )
        return { at, days, key: days[0] ?? monday }
      }),
    [selected],
  )

  const mainPages: readonly (readonly [string, 'prev' | 'now' | 'next'])[] =
    isWeek
      ? [
          [prevDate, 'prev'],
          [nowKey, 'now'],
          [nextDate, 'next'],
        ]
      : [
          [prevDate, 'prev'],
          [selected, 'now'],
          [nextDate, 'next'],
        ]

  return (
    <div
      className="hd-cal hd-time"
      data-kind={kind}
      ref={rootRef}
    >
      {isWeek ? null : (
        <div className="hd-pages hd-strip" ref={stripRef}>
          {stripPages.map(({ at, days, key }) => (
            <div
              key={key}
              className="hd-page"
              data-at={at}
              inert={at !== 'now'}
              aria-hidden={at !== 'now' || undefined}
            >
              <WeekStrip
                days={days}
                selected={
                  at === 'now'
                    ? selected
                    : addDays(selected, at === 'prev' ? -7 : 7)
                }
                today={today}
                which={which}
                holidayPen={holidayPen}
                holidayInk={holidayInk}
                onPick={(date) => goToRef.current(date)}
                countOf={countOf}
              />
            </div>
          ))}
        </div>
      )}
      <div className="hd-pages" ref={pagesRef}>
        {isWeek
          ? mainPages.map(([date, at]) => {
              const days = weekOf(date)
              return (
                <WeekPage
                  key={date}
                  at={at}
                  days={days}
                  entriesFor={entriesFor}
                  today={today}
                  which={which}
                  nowMin={nowMin}
                  hour={hour}
                  online={online}
                  pending={status !== 'ready' || pendingFor(date)}
                  failed={failed}
                  strike={strike}
                  holidayPen={holidayPen}
                  holidayInk={holidayInk}
                  slot={at === 'now' ? slot : null}
                  onSeeDay={seeDay}
                  onEdit={onEdit}
                  onAdd={onAdd}
                  onSlot={setSlot}
                />
              )
            })
          : mainPages.map(([date, at]) => (
              <TimePage
                key={date}
                at={at}
                date={date}
                entries={entriesFor(date)}
                today={today}
                nowMin={nowMin}
                hour={hour}
                online={online}
                pending={status !== 'ready' || pendingFor(date)}
                failed={failed}
                strike={strike}
                categories={categories}
                slot={at === 'now' ? slot : null}
                onEdit={onEdit}
                onToggle={onToggle}
                onAdd={onAdd}
                onSlot={setSlot}
              />
            ))}
        {hidden[0] || hidden[1] ? (
          <button
            type="button"
            className="hd-chip hd-beyond"
            data-to={hidden[1] ? 'down' : 'up'}
            onClick={() => timelineRef.current?.reveal(hidden[1] ? 1 : -1)}
          >
            {hidden[1] ? `下面还有 ${hidden[1]} 个` : `上面还有 ${hidden[0]} 个`}
            <Icon name={hidden[1] ? 'chevron-down' : 'chevron-up'} />
          </button>
        ) : null}
        <span className="sr-only" aria-live="polite">
          {isWeek
            ? buildWeekViewSubtitle(mondayOf(selected), today)
            : buildDayViewTitle(selected)}
        </span>
      </div>
      {isWeek || dayTurn !== 'button' ? null : (
        <div className="hd-turner">
          <IconButton
            icon="chevron-right"
            variant="sketch"
            aria-label="前一天"
            onClick={() => turnBy(-1)}
          />
          <IconButton
            icon="chevron-right"
            variant="sketch"
            aria-label="后一天"
            onClick={() => turnBy(1)}
          />
        </div>
      )}
    </div>
  )
}
