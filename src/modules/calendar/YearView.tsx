import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import { parseDateParts } from '../../../shared/logic/dateTime'
import { zodiacYear } from '../../../shared/logic/zodiacYear'
import {
  attachMiniMonths,
  attachYearTitle,
  prepareMiniMonths,
} from '../../design/assets/yearView'
import type { MiniMonth, MiniMonths } from '../../design/assets/yearView'
import { holidayDaysInMonth, yearRange } from './yearRange'

export type HolidayInk = 'green' | 'blue' | 'yellow' | 'orange' | 'purple'

export interface YearViewProps {
  /** 正在看的年份 */
  year: number
  /** 今天，YYYY-MM-DD */
  today: string
  /** 现在是不是在年历里；不在时整块 inert */
  inYear: boolean
  /** 年份和小月历是否已经建好（空闲时或进年历前建） */
  built: boolean
  /** 年历现在可见或马上会露出来；藏着时不挂小月历，也不画 */
  active: boolean
  /** 滚动时报出正在看的那一年，页头和读屏播报用它 */
  onTopYear: (year: number) => void
  /** 放假荧光笔颜色，默认绿色（和月历一致） */
  holidayInk?: HolidayInk
}

/**
 * 年历：按年份上下滚动，每行 3 个小月历（docs/02 §9.3）。
 * 小月历画在 canvas 上，只显示日期、今天圈和放假荧光笔，不显示农历、日程和经期内容。
 */
function sameYearViewProps(prev: YearViewProps, next: YearViewProps): boolean {
  if (
    prev.today !== next.today ||
    prev.inYear !== next.inYear ||
    prev.built !== next.built ||
    prev.active !== next.active ||
    prev.onTopYear !== next.onTopYear ||
    (prev.holidayInk ?? 'green') !== (next.holidayInk ?? 'green')
  ) {
    return false
  }
  // 翻月跨年时年份会变，但显示范围没变就不用重画 252 个小月历
  const prevRange = yearRange(prev.today, prev.year)
  const nextRange = yearRange(next.today, next.year)
  return prevRange.from === nextRange.from && prevRange.to === nextRange.to
}

export const YearView = memo(function YearView({
  year,
  today,
  inYear,
  built,
  active,
  onTopYear,
  holidayInk = 'green',
}: YearViewProps) {
  const rootRef = useRef<HTMLDivElement>(null)
  const minisRef = useRef<MiniMonths | null>(null)
  const wasActiveRef = useRef(false)
  const wasShownRef = useRef(false)
  const preparedRef = useRef<{ today: string; ink: HolidayInk } | null>(
    null,
  )
  const todayRef = useRef(today)
  const inkRef = useRef<HolidayInk>(holidayInk)
  const yearRef = useRef(year)
  todayRef.current = today
  inkRef.current = holidayInk
  yearRef.current = year

  const range = useMemo(() => yearRange(today, year), [today, year])
  const todayParts = parseDateParts(today)
  const nowYear = todayParts?.year
  const nowMonth = todayParts?.month

  // 小月历要画的内容：放假、今天。attachMiniMonths 和 prepareMiniMonths 共用这一份，
  // 两处算得不一样会让空闲时白画一次
  const readMini = useCallback((y: number, m: number): MiniMonth => {
    const parts = parseDateParts(todayRef.current)
    const info: MiniMonth = { holidays: holidayDaysInMonth(y, m) }
    if (parts && parts.year === y && parts.month === m) {
      info.today = parts.day
    }
    return info
  }, [])
  const readInk = useCallback((): HolidayInk => inkRef.current, [])

  useLayoutEffect(() => {
    if (!built || !active) return
    const root = rootRef.current
    if (!root) return
    const minis = attachMiniMonths(root, readMini, readInk)
    minisRef.current = minis
    return () => {
      minis.destroy()
      if (minisRef.current === minis) minisRef.current = null
    }
  }, [built, active, range.from, range.to, readMini, readInk])

  // 年历建好了但还没露出来：趁空闲先画正在看的年份和今年，以及它们前后各一年。
  // 换成今天、放假颜色、进年历、离开页面时都先停掉上一次；翻月不重新准备，进年历时再画
  useEffect(() => {
    if (!built) return
    if (active) {
      // 从年历回来时，小月历已经画好了；记下来，别再启动空闲定时重画
      wasShownRef.current = true
      preparedRef.current = { today, ink: holidayInk }
      return
    }
    if (
      wasShownRef.current &&
      preparedRef.current?.today === today &&
      preparedRef.current.ink === holidayInk
    ) {
      return
    }
    preparedRef.current = { today, ink: holidayInk }
    const root = rootRef.current
    if (!root) return
    const viewingYear = yearRef.current
    const todayYear = parseDateParts(today)?.year ?? viewingYear
    const months =
      viewingYear === todayYear
        ? [`${viewingYear}-1`]
        : [`${viewingYear}-1`, `${todayYear}-1`]
    return prepareMiniMonths(root, readMini, readInk, months)
  }, [built, active, today, holidayInk, readMini, readInk])

  // 页头标题跟着滚动变；年份范围变了、年历重建了都要先拆掉再重新接。
  // inYear 变化时重新接一次：进年历的滚动位置是 attachYearZoom 在 before 之后才摆好的，
  // 这时再接上，attachYearTitle 第一次报的就是真正在最上面的年份，第一帧不会闪。
  useLayoutEffect(() => {
    const entering = active && !wasActiveRef.current
    wasActiveRef.current = active
    if (!built || !active) return
    const root = rootRef.current
    if (!root) return
    if (entering) {
      // 先对齐到正在看的那一年，接上时第一帧标题就是对的；那一年放不下时
      // attachYearZoom 会再把它摆到中间，以 attachYearTitle 之后报的为准
      const section = root.querySelector<HTMLElement>(
        `section[aria-label="${year}年"]`,
      )
      if (section) root.scrollTop = section.offsetTop
    }
    const off = attachYearTitle(root, (nextYear) => {
      onTopYear(nextYear)
    })
    return off
  }, [built, active, inYear, range.from, range.to, year, onTopYear])

  // 换了今天、换了放假颜色，都让小月历重画；换底色由 attachMiniMonths 自己处理
  useEffect(() => {
    if (!built || !active) return
    minisRef.current?.redraw()
  }, [today, holidayInk, built, active])

  // 切回前台（包括过了零点后回来）也重画一次
  useEffect(() => {
    if (!built || !active) return
    const redraw = (): void => {
      minisRef.current?.redraw()
    }
    const onVisibility = (): void => {
      if (document.visibilityState === 'visible') redraw()
    }
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('focus', redraw)
    window.addEventListener('pageshow', redraw)
    return () => {
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('focus', redraw)
      window.removeEventListener('pageshow', redraw)
    }
  }, [built, active])

  // 年历的大小变了（字号、转屏、窗口宽度），原来停在的位置会落到别的年份：
  // 让 attachYearTitle 按新的位置重新算页头和 data-top。离开年历或页面就停掉监听。
  useEffect(() => {
    if (!built || !active) return
    const root = rootRef.current
    if (!root) return
    let raf = 0
    const recheck = (): void => {
      raf = 0
      if (!root.isConnected) return
      root.dispatchEvent(new Event('scroll'))
    }
    const schedule = (): void => {
      if (raf !== 0) return
      raf = requestAnimationFrame(recheck)
    }
    const observer =
      typeof ResizeObserver === 'function'
        ? new ResizeObserver(schedule)
        : null
    observer?.observe(root)
    const firstSection = root.querySelector<HTMLElement>(':scope > section')
    if (firstSection) observer?.observe(firstSection)
    window.addEventListener('resize', schedule)
    window.addEventListener('orientationchange', schedule)
    return () => {
      observer?.disconnect()
      window.removeEventListener('resize', schedule)
      window.removeEventListener('orientationchange', schedule)
      if (raf !== 0) cancelAnimationFrame(raf)
    }
  }, [built, active, range.from, range.to])

  return (
    <div className="hd-year" ref={rootRef} inert={!inYear}>
      {built
        ? Array.from(
            { length: range.to - range.from + 1 },
            (_, index) => range.from + index,
          ).map((shownYear) => {
            const currentYear = shownYear === nowYear
            return (
              <section key={shownYear} aria-label={`${shownYear}年`}>
                <div
                  role="heading"
                  aria-level={2}
                  className="hd-year__title hd-text-title"
                >
                  <span
                    className={currentYear ? 'hd-marker hd-num' : 'hd-num'}
                  >
                    {shownYear}年
                  </span>
                  <span className="hd-text-sub">{zodiacYear(shownYear)}</span>
                </div>
                <div className="hd-year__months">
                  {Array.from({ length: 12 }, (_, index) => index + 1).map(
                    (month) => {
                      const here = currentYear && month === nowMonth
                      return (
                        <button
                          key={month}
                          type="button"
                          className="hd-mini"
                          data-ym={`${shownYear}-${month}`}
                          aria-label={`${shownYear}年${month}月${here ? '，本月' : ''}`}
                        >
                          <b className={here ? 'hd-marker' : undefined}>
                            {month}月
                          </b>
                          <canvas aria-hidden="true" />
                        </button>
                      )
                    },
                  )}
                </div>
              </section>
            )
          })
        : null}
    </div>
  )
}, sameYearViewProps)
