/**
 * 今天页的「以前没做完的」和「日程」两块。
 * 和日历列表视图共用 agenda.ts 的算法、AgendaRows / LateRows 和 ItemRow；
 * 这里不引用农历，直接随首页加载。
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { addDays, localClock } from '../../../shared/logic/dateTime'
import { List } from '../../components/ui/List'
import { SettleList } from '../../components/ui/SettleList'
import type { StrikeKind } from '../../design/assets/strike'
import type { DoneTodayMode } from '../../../shared/schemas/effects'
import { ItemRow, LateRows } from '../calendar/ItemRow'
import {
  AGENDA_LATE_DAYS,
  agendaEntriesForDay,
  agendaEntryKey,
  agendaMonths,
  agendaOccurrenceKey,
  lateDeadlines,
  nextTailEnd,
  upcomingDailyDeadlines,
} from '../calendar/agenda'
import type { AgendaEntry } from '../calendar/agenda'
import { sortCalendarItems } from '../calendar/calendarMath'
import type { CalendarItem } from '../calendar/types'
import { useDeadlineClock } from '../calendar/useDeadlineClock'

const NO_ITEMS: readonly CalendarItem[] = []

export interface TodayScheduleProps {
  today: string
  timeZone: string
  monthItems: (monthSerial: number) => readonly CalendarItem[]
  dataVersion: number
  online: boolean
  strike: StrikeKind
  /** 点刷新时加一：把这次勾掉的「以前没做完的」和每日截止收走 */
  refreshToken: number
  /** 今天起往后一段里，开了每天提醒的截止（只多那一个 daily=1 请求取回来的） */
  dailyItems?: readonly CalendarItem[]
  doneToday: DoneTodayMode
  /** 本地点了一下勾选就加一：这一次变化按 1.3 秒等；别的变化直接按新的放 */
  localToggleToken: number
  onToggle: (item: CalendarItem) => void
  onEdit?: (item: CalendarItem) => void
  onDelete?: (item: CalendarItem) => void
  /** 告诉今天页现在有没有内容（决定空状态和刷新按钮） */
  onPresence: (hasContent: boolean) => void
}

export function TodaySchedule({
  today,
  timeZone,
  monthItems,
  dataVersion,
  online,
  strike,
  refreshToken,
  dailyItems = NO_ITEMS,
  doneToday,
  localToggleToken,
  onToggle,
  onEdit,
  onDelete,
  onPresence,
}: TodayScheduleProps) {
  const [kept, setKept] = useState<Set<string>>(() => new Set())
  const [nowMs, setNowMs] = useState(() => Date.now())
  const [externalEpoch, setExternalEpoch] = useState(0)
  const prevDoneSigRef = useRef('')
  const prevLocalTokenRef = useRef(localToggleToken)
  const todayRef = useRef(today)
  const onPresenceRef = useRef(onPresence)
  todayRef.current = today
  onPresenceRef.current = onPresence

  useEffect(() => {
    setKept(new Set())
  }, [today, refreshToken])

  const data = useMemo(() => {
    void dataVersion
    const from = addDays(today, -AGENDA_LATE_DAYS)
    const raw: CalendarItem[] = []
    for (const serial of agendaMonths(today, 0)) {
      for (const item of monthItems(serial)) {
        if (item.date >= from && item.date <= today) raw.push(item)
      }
    }
    const byDate = new Map<string, CalendarItem[]>()
    for (const item of raw) {
      const bucket = byDate.get(item.date)
      if (bucket) bucket.push(item)
      else byDate.set(item.date, [item])
    }
    for (const [date, list] of byDate) {
      byDate.set(date, sortCalendarItems(list))
    }
    const todayOwn = byDate.get(today) ?? NO_ITEMS
    const yesterday = addDays(today, -1)
    const yesterdayItems = byDate.get(yesterday) ?? NO_ITEMS
    return { raw, todayOwn, yesterdayItems }
  }, [today, monthItems, dataVersion])

  const nowTime = localClock(nowMs, timeZone).time
  const entries = useMemo(
    () =>
      agendaEntriesForDay({
        date: today,
        today,
        itemsOnDay: data.todayOwn,
        yesterdayItems: data.yesterdayItems,
        nowTime,
      }),
    [today, data.todayOwn, data.yesterdayItems, nowTime],
  )
  const late = useMemo(
    () => lateDeadlines({ items: data.raw, today, keptKeys: kept }),
    [data.raw, today, kept],
  )
  const upcoming = useMemo(
    () =>
      upcomingDailyDeadlines({
        items: dailyItems,
        today,
        now: Date.now(),
        timeZone,
        keptKeys: kept,
      }),
    [dailyItems, today, timeZone, kept],
  )
  const clock = useDeadlineClock(data.todayOwn)

  // 新数据、换天或回到前台时，按那一刻重新算「现在」。
  useLayoutEffect(() => {
    setNowMs(Date.now())
  }, [data, today])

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

  // 昨天跨半夜的那条到点就消失。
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
      if (
        item.kind === 'deadline' &&
        item.date !== todayRef.current
      ) {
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

  const allEntries = useMemo<AgendaEntry[]>(
    () => [
      ...entries,
      ...upcoming.map((item) => ({
        item,
        date: item.date,
        upcoming: true,
      })),
    ],
    [entries, upcoming],
  )
  const doneSig = useMemo(
    () =>
      allEntries
        .map(
          (entry) =>
            `${agendaEntryKey(entry)}:${entry.item.completed ? '1' : '0'}`,
        )
        .join('|'),
    [allEntries],
  )
  // 自己点勾选引起的变化等满 1.3 秒；服务器重取、别的设备改的、换天直接按新的放。
  useEffect(() => {
    const previous = prevDoneSigRef.current
    prevDoneSigRef.current = doneSig
    const localChanged = prevLocalTokenRef.current !== localToggleToken
    prevLocalTokenRef.current = localToggleToken
    if (previous === doneSig) return
    if (localChanged) return
    setExternalEpoch((value) => value + 1)
  }, [doneSig, localToggleToken])
  const hasContent = late.length > 0 || allEntries.length > 0
  useLayoutEffect(() => {
    onPresenceRef.current(hasContent)
  }, [hasContent])

  if (!hasContent) return null

  return (
    <>
      {late.length > 0 ? (
        <List title="以前没做完的">
          <LateRows
            late={late}
            today={today}
            clockDate={today}
            clockTime="00:00"
            strike={strike}
            online={online}
            onToggle={handleToggle}
            onEdit={onEdit}
            onDelete={onDelete}
          />
        </List>
      ) : null}
      {allEntries.length > 0 ? (
        <SettleList
          title="日程"
          items={allEntries}
          itemKey={agendaEntryKey}
          done={(entry) => entry.item.completed}
          mode={doneToday}
          word="做完的"
          lines
          immediateKey={`${today}|${refreshToken}|${externalEpoch}`}
          renderRow={(entry) => (
            <ItemRow
              item={entry.item}
              agenda
              tail={entry.tail}
              upcoming={entry.upcoming}
              today={today}
              clockDate={clock.date}
              clockTime={clock.time}
              strike={strike}
              online={online}
              onToggle={handleToggle}
              onEdit={onEdit}
              onDelete={onDelete}
            />
          )}
        />
      ) : null}
    </>
  )
}
