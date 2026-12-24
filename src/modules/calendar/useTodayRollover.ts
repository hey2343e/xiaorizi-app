import { useEffect, useRef } from 'react'
import { clampMonthSerial, dateMonthSerial } from './calendarMath'

interface ValueRef<T> {
  current: T
}

interface TodayRolloverOptions {
  today: string
  openRef: ValueRef<boolean>
  selectedRef: ValueRef<string>
  ymRef: ValueRef<number>
  setSelected: (date: string) => void
  setYm: (serial: number) => void
  setSide: (side: Partial<Record<'prev' | 'next', number>>) => void
  /** 正在翻页/拖动时只换选中的日子，不换月份，免得翻完再多翻一个月。 */
  isPaging?: () => boolean
}

/**
 * 过了半夜今天变了：原来选中的就是昨天、又没点开时，选中跟着换到今天
 * （跨月时也翻到今天所在的月）；用户选了别的日子或正开着卡片就不动。
 */
export function useTodayRollover({
  today,
  openRef,
  selectedRef,
  ymRef,
  setSelected,
  setYm,
  setSide,
  isPaging,
}: TodayRolloverOptions): void {
  const previousRef = useRef(today)

  useEffect(() => {
    const previous = previousRef.current
    previousRef.current = today
    if (previous === today) return
    if (openRef.current || selectedRef.current !== previous) return
    setSelected(today)
    if (isPaging?.() === true) return
    const nextMonth = clampMonthSerial(dateMonthSerial(today))
    if (
      ymRef.current === dateMonthSerial(previous) &&
      nextMonth !== ymRef.current
    ) {
      setSide({})
      setYm(nextMonth)
    }
  }, [today, openRef, selectedRef, ymRef, setSelected, setYm, setSide, isPaging])
}
