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
import type { StrikeKind } from '../../design/assets/strike'
import type { DayTurn } from '../../../shared/schemas/effects'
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

  const goTo = useCallback(
    (date: string): void => {
      if (!validDate(date)) return
      const current = selectedRef.current
      const targetKey = isWeek ? mondayOf(date) : date
      const currentKey = isWeek ? mondayOf(current) : current
      const landing = isWeek
        ? weekSelectionFor(date, todayRef.current)
        : date
      const pager = pagerRef.current
      if (!pager) {
        setSide({})
        setSlot(null)
        onSelect(landing)
        return
      }
      pager.settle()
      if (targetKey === currentKey) {
        setSlot(null)
        if (isWeek && landing !== current) onSelect(landing)
        return
      }
      wantRef.current = date
      const direction: 1 | -1 = targetKey > currentKey ? 1 : -1
      flushSync(() => {
        setSide({ [direction > 0 ? 'next' : 'prev']: targetKey })
      })
      pager.go(direction)
    },
    [onSelect, isWeek],
  )
  const goToRef = useRef(goTo)
  goToRef.current = goTo

  useImperativeHandle(
    ref,
    () => ({
      goTo,
      today: () => {
        const target = todayRef.current
        if (isWeek) {
          const here = weekOf(selectedRef.current).includes(target)
          if (here) {
            if (selectedRef.current !== target) onSelect(target)
            timelineRef.current?.scrollTo(nowMinRef.current, true)
          } else {
            pendingScrollNowRef.current = true
            goTo(target)
          }
          return
        }
        if (selectedRef.current !== target) {
          pendingScrollNowRef.current = true
          goTo(target)
        } else {
          timelineRef.current?.scrollTo(nowMinRef.current, true)
        }
      },
    }),
    [goTo, isWeek, onSelect],
  )

  // 主翻页：换天
  useLayoutEffect(() => {
    const pages = pagesRef.current
    if (!pages) return
    const pager = attachMonthPager(
      pages,
      (direction) => {
        const current = selectedRef.current
        const wanted = wantRef.current
        wantRef.current = null
        let target: string
        if (wanted !== null) {
          target = isWeek
            ? weekSelectionFor(wanted, todayRef.current)
            : wanted
        } else if (isWeek) {
          target = weekSelectionFor(
            addDays(mondayOf(current), direction * 7),
            todayRef.current,
          )
        } else {
          target = addDays(current, direction)
        }
        flushSync(() => {
          setSide({})
          setSlot(null)
          if (validDate(target)) onSelect(target)
        })
      },
      () => kindRef.current,
    )
    pagerRef.current = pager
    return () => {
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
        const target = addDays(selectedRef.current, direction * 7)
        flushSync(() => {
          if (!validDate(target)) return
          setSide({})
          setSlot(null)
          onSelect(target)
        })
      },
      () => 'slide',
    )
    stripPagerRef.current = pager
    return () => {
      pager.destroy()
      if (stripPagerRef.current === pager) stripPagerRef.current = null
    }
  }, [onSelect])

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

  // 每次渲染后：新出现的页滚到同一个钟点，重新数看不见的
  useLayoutEffect(() => {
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

  // 过了零点：原来选中的就是昨天，跟着换到今天
  const previousTodayRef = useRef(today)
  useEffect(() => {
    const previous = previousTodayRef.current
    previousTodayRef.current = today
    if (previous === today) return
    if (selectedRef.current !== previous) return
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
                  nowMin={days.includes(today) ? nowMin : 0}
                  hour={hour}
                  online={online}
                  pending={status !== 'ready' || pendingFor(date)}
                  failed={failed}
                  strike={strike}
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
                nowMin={date === today ? nowMin : 0}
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
            onClick={() => pagerRef.current?.go(-1)}
          />
          <IconButton
            icon="chevron-right"
            variant="sketch"
            aria-label="后一天"
            onClick={() => pagerRef.current?.go(1)}
          />
        </div>
      )}
    </div>
  )
}
