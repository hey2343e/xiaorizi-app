import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { FestivalSlot } from '../../modules/festival/FestivalSlot'

function findScrollRoot(element: HTMLElement): HTMLElement | null {
  let parent = element.parentElement
  while (parent && parent !== document.body) {
    const style = getComputedStyle(parent)
    if (/(auto|scroll|overlay)/.test(style.overflowY)) return parent
    parent = parent.parentElement
  }
  return null
}

export interface PageHeaderProps {
  title: ReactNode
  subtitle?: ReactNode
  actions?: readonly ReactNode[]
  miniTitle?: ReactNode
  titleTabIndex?: number
  className?: string
}

export function PageHeader({
  title,
  subtitle,
  actions = [],
  miniTitle,
  titleTabIndex,
  className,
}: PageHeaderProps) {
  const topbarRef = useRef<HTMLElement>(null)
  const [miniVisible, setMiniVisible] = useState(false)

  useEffect(() => {
    const topbar = topbarRef.current
    if (!topbar) return
    if (typeof IntersectionObserver !== 'function') return
    const root = findScrollRoot(topbar)
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[entries.length - 1]
        if (!entry) return
        const rootTop = entry.rootBounds?.top ?? 0
        setMiniVisible(
          !entry.isIntersecting && entry.boundingClientRect.bottom <= rootTop + 1,
        )
      },
      { root, threshold: 0 },
    )
    observer.observe(topbar)
    return () => observer.disconnect()
  }, [])

  const visibleActions = actions.slice(0, 3)
  const mini = miniTitle ?? title

  return (
    <div className={['min-w-0', className].filter(Boolean).join(' ')}>
      <header ref={topbarRef} className="hd-topbar">
        <div className="hd-topbar__titles min-w-0">
          <h1
            tabIndex={titleTabIndex}
            data-page-title=""
            className="hd-text-display min-w-0 break-words"
          >
            <span className="hd-marker">{title}</span>
            <FestivalSlot part="hat" />
          </h1>
          {subtitle !== undefined ? (
            <p className="hd-text-sub min-w-0 break-words">{subtitle}</p>
          ) : null}
        </div>
        {visibleActions.length > 0 ? (
          <div className="hd-topbar__tools">
            {visibleActions.map((action, index) => (
              <span key={index} className="contents">
                {action}
              </span>
            ))}
          </div>
        ) : null}
      </header>
      <div
        className="hd-topbar-mini"
        data-visible={miniVisible ? '' : undefined}
        aria-hidden="true"
      >
        <span className="hd-text-title">{mini}</span>
      </div>
    </div>
  )
}
