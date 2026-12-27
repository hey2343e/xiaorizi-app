import { useLayoutEffect } from 'react'
import type { RefObject } from 'react'
import { flushSync } from 'react-dom'

/**
 * 量出月视图的高度、根字号，以及翻页点阵所需的偏移量。
 * 行高和每条色条放不放得下都由这几个值算。
 */
export function useCalendarLayout(
  view: string,
  ym: number,
  pagesRef: RefObject<HTMLDivElement | null>,
  setHeight: (height: number) => void,
  setRem: (rem: number) => void,
): void {
  useLayoutEffect(() => {
    if (view !== 'month') return
    const pages = pagesRef.current
    if (!pages) return
    const measure = (): void => {
      const days = pages.querySelector<HTMLElement>(
        '.hd-page[data-at="now"] .hd-days',
      )
      if (days) setHeight(days.clientHeight)
      const size = parseFloat(
        getComputedStyle(document.documentElement).fontSize,
      )
      setRem(Number.isFinite(size) && size > 0 ? size : 16)
      const paper = pages.closest<HTMLElement>('.hd-paper')
      if (paper) {
        const rect = pages.getBoundingClientRect()
        const frame = paper.getBoundingClientRect()
        pages.style.setProperty('--hd-dot-x', `${frame.left - rect.left}px`)
        pages.style.setProperty(
          '--hd-dot-y',
          `${frame.top - rect.top - 14}px`,
        )
      }
    }
    measure()
    const observer =
      typeof ResizeObserver === 'function'
        ? new ResizeObserver(() => {
            flushSync(measure)
          })
        : null
    observer?.observe(pages)
    observer?.observe(document.documentElement)
    window.addEventListener('resize', measure)
    return () => {
      observer?.disconnect()
      window.removeEventListener('resize', measure)
    }
  }, [view, ym, pagesRef, setHeight, setRem])
}
