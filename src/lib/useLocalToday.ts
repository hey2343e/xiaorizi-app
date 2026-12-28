import { useEffect, useState } from 'react'
import {
  currentTimeZone,
  localToday,
  nextLocalMidnight,
} from '../../shared/logic/dateTime'

export interface LocalTodayState {
  /** 手机当地今天的日期 YYYY-MM-DD */
  today: string
  /** 手机当前时区（拿不到时用默认时区） */
  timeZone: string
}

function readState(): LocalTodayState {
  const timeZone = currentTimeZone()
  return { today: localToday(Date.now(), timeZone), timeZone }
}

/**
 * 按手机当地时区算的「今天」：开着页面过了当地零点会自己变；
 * 从后台切回来、重新得到焦点时也会重新读时区并更新。
 */
export function useLocalToday(): LocalTodayState {
  const [state, setState] = useState(readState)

  useEffect(() => {
    let timer: number | undefined
    const schedule = (): void => {
      if (timer !== undefined) window.clearTimeout(timer)
      const now = Date.now()
      const timeZone = currentTimeZone()
      const today = localToday(now, timeZone)
      setState((previous) =>
        previous.today === today && previous.timeZone === timeZone
          ? previous
          : { today, timeZone },
      )
      const nextMidnight = nextLocalMidnight(now, timeZone)
      timer = window.setTimeout(
        schedule,
        Math.max(1000, nextMidnight - now + 50),
      )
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

  return state
}
