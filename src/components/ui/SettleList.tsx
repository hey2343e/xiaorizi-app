/**
 * 列表里「做完的放哪」：日程（今天页）和打卡（以后）共用。
 * 管排序、等 1.3 秒、挪动、收成一行、展开；接法见 design/assets/README.md「习惯管理」。
 */
import { Fragment, useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import type { PointerEvent as ReactPointerEvent, ReactNode } from 'react'
import { flushSync } from 'react-dom'
import { SETTLE_WAIT, settleRows } from '../../design/assets/rowSettle'
import { Icon } from './Icon'
import {
  createPressTracker,
  arrangeSettleRows,
  doneSignature,
  signatureKeys,
  type SettleMode,
} from './settleList'

export interface SettleListProps<T> {
  title?: ReactNode
  items: readonly T[]
  /** 唯一的键：日程用编号 + 那一次的日期；打卡用习惯编号 */
  itemKey: (item: T) => string
  done: (item: T) => boolean
  mode: SettleMode
  /** 收起来那一行的字：「做完的」「打完的」 */
  word: string
  /** 日程的行外面有 SwipeRow，分隔线要手动画；打卡没有 */
  lines?: boolean
  renderRow: (item: T) => ReactNode
  /** 变一下就立刻按新的放（别的设备改的、换天、手动刷新），不用等 */
  immediateKey?: string | number
}

const SWIPE_OPEN = '.hd-swipe[data-open], .hd-swipe[data-dragging]'

export function SettleList<T>({
  title,
  items,
  itemKey,
  done,
  mode,
  word,
  lines = false,
  renderRow,
  immediateKey = '',
}: SettleListProps<T>) {
  const headingId = useId()
  const doneSig = doneSignature(items, itemKey, done)
  const [sunk, setSunk] = useState(() => doneSig)
  const [open, setOpen] = useState(false)
  const cardRef = useRef<HTMLDivElement>(null)
  const foldRef = useRef<HTMLButtonElement>(null)

  const sunkRef = useRef(sunk)
  sunkRef.current = sunk
  const modeRef = useRef(mode)
  modeRef.current = mode

  const timerRef = useRef<number | null>(null)
  const pendingRef = useRef<string | null>(null)
  const timerFiredRef = useRef(false)
  const pausedHiddenRef = useRef(false)
  const hiddenRef = useRef(
    typeof document !== 'undefined' && document.visibilityState === 'hidden',
  )
  const pressRef = useRef(createPressTracker())
  const cardObserverRef = useRef<MutationObserver | null>(null)
  const bodyObserverRef = useRef<MutationObserver | null>(null)

  /** 焦点先在列表里，这一行被收走后把焦点放到「做完的 N 个」那一行 */
  const applySunk = useCallback((target: string) => {
    const card = cardRef.current
    if (!card) return
    const active = document.activeElement
    const activeWasInside = active instanceof HTMLElement && card.contains(active)
    const activeKey =
      active instanceof HTMLElement
        ? (active.closest('[data-settle-key]')?.getAttribute('data-settle-key') ??
          null)
        : null
    settleRows(card, () => {
      flushSync(() => setSunk(target))
      if (!activeWasInside) return
      const activeNow = document.activeElement
      if (active && active.isConnected && activeNow === active) return
      const fold = card.querySelector<HTMLButtonElement>('button[data-fold]')
      if (fold) {
        fold.focus({ preventScroll: true })
        return
      }
      if (activeKey !== null) {
        const rows = card.querySelectorAll<HTMLElement>('[data-settle-key]')
        for (const row of rows) {
          if (row.getAttribute('data-settle-key') !== activeKey) continue
          const checkbox = row.querySelector<HTMLElement>(
            '[role="checkbox"], input[type="checkbox"]',
          )
          checkbox?.focus({ preventScroll: true })
          break
        }
      }
    })
  }, [])

  const stopWatchers = useCallback(() => {
    cardObserverRef.current?.disconnect()
    cardObserverRef.current = null
    bodyObserverRef.current?.disconnect()
    bodyObserverRef.current = null
  }, [])

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current)
      timerRef.current = null
    }
  }, [])

  const tryMove = useCallback(() => {
    if (!timerFiredRef.current) return
    const target = pendingRef.current
    if (target === null) return
    if (modeRef.current === 'stay') return
    if (hiddenRef.current) return
    const card = cardRef.current
    if (!card) return
    if (pressRef.current.held()) return
    if (card.querySelector(SWIPE_OPEN)) return
    if (document.querySelector('[role="dialog"]')) return
    pendingRef.current = null
    timerFiredRef.current = false
    stopWatchers()
    applySunk(target)
  }, [applySunk, stopWatchers])

  const ensureWatchers = useCallback(() => {
    if (typeof MutationObserver === 'undefined') return
    const card = cardRef.current
    if (card && cardObserverRef.current === null) {
      const observer = new MutationObserver(() => {
        if (timerFiredRef.current) tryMove()
      })
      observer.observe(card, {
        attributes: true,
        subtree: true,
        attributeFilter: ['data-open', 'data-dragging'],
      })
      cardObserverRef.current = observer
    }
    if (bodyObserverRef.current === null) {
      const observer = new MutationObserver(() => {
        if (timerFiredRef.current) tryMove()
      })
      observer.observe(document.body, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['data-state', 'hidden'],
      })
      bodyObserverRef.current = observer
    }
  }, [tryMove])

  const startTimer = useCallback(() => {
    clearTimer()
    if (typeof window === 'undefined') return
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null
      timerFiredRef.current = true
      ensureWatchers()
      tryMove()
    }, SETTLE_WAIT)
  }, [clearTimer, ensureWatchers, tryMove])

  const cancelPending = useCallback(() => {
    clearTimer()
    pendingRef.current = null
    timerFiredRef.current = false
    pausedHiddenRef.current = false
    stopWatchers()
  }, [clearTimer, stopWatchers])

  // 内容变化：本地勾选等 1.3 秒；外部刷新/换天/改设置直接按新的放。
  const prevImmediateRef = useRef(immediateKey)
  const prevModeRef = useRef(mode)
  useEffect(() => {
    const externalChanged = prevImmediateRef.current !== immediateKey
    prevImmediateRef.current = immediateKey
    const modeChanged = prevModeRef.current !== mode
    prevModeRef.current = mode
    if (mode === 'stay' || externalChanged || modeChanged || doneSig === sunk) {
      cancelPending()
      if (sunkRef.current !== doneSig) setSunk(doneSig)
      return
    }
    pendingRef.current = doneSig
    timerFiredRef.current = false
    stopWatchers()
    if (hiddenRef.current) {
      pausedHiddenRef.current = true
      clearTimer()
    } else {
      pausedHiddenRef.current = false
      startTimer()
    }
  }, [
    doneSig,
    sunk,
    mode,
    immediateKey,
    cancelPending,
    clearTimer,
    startTimer,
    stopWatchers,
  ])

  // 手指按着、切后台、离开页面：计时器清掉，条件好了再挪。
  useEffect(() => {
    const release = (event: PointerEvent): void => {
      if (pressRef.current.up('pointer', event.pointerId) && timerFiredRef.current) {
        tryMove()
      }
    }
    const onTouchStart = (event: TouchEvent): void => {
      const card = cardRef.current
      if (!card) return
      if (!(event.target instanceof Node) || !card.contains(event.target)) {
        return
      }
      for (const touch of Array.from(event.changedTouches)) {
        pressRef.current.down('touch', touch.identifier)
      }
    }
    const onTouchEnd = (event: TouchEvent): void => {
      let changed = false
      for (const touch of Array.from(event.changedTouches)) {
        if (pressRef.current.up('touch', touch.identifier)) changed = true
      }
      if (changed && !pressRef.current.held() && timerFiredRef.current) {
        tryMove()
      }
    }
    const onVisibility = (): void => {
      const hidden = document.visibilityState === 'hidden'
      hiddenRef.current = hidden
      if (hidden) {
        pressRef.current.releaseAll()
        clearTimer()
        if (pendingRef.current !== null) pausedHiddenRef.current = true
        return
      }
      if (pausedHiddenRef.current && pendingRef.current !== null) {
        pausedHiddenRef.current = false
        if (modeRef.current !== 'stay') startTimer()
      } else if (timerFiredRef.current) {
        tryMove()
      }
    }
    window.addEventListener('pointerup', release, true)
    window.addEventListener('pointercancel', release, true)
    window.addEventListener('touchstart', onTouchStart, true)
    window.addEventListener('touchend', onTouchEnd, true)
    window.addEventListener('touchcancel', onTouchEnd, true)
    const onBlur = (): void => {
      if (!pressRef.current.releaseAll()) return
      if (timerFiredRef.current) tryMove()
    }
    window.addEventListener('blur', onBlur)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      window.removeEventListener('pointerup', release, true)
      window.removeEventListener('pointercancel', release, true)
      window.removeEventListener('touchstart', onTouchStart, true)
      window.removeEventListener('touchend', onTouchEnd, true)
      window.removeEventListener('touchcancel', onTouchEnd, true)
      window.removeEventListener('blur', onBlur)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [clearTimer, startTimer, tryMove])

  // 卸载时清掉还没到点的计时器和观察者。
  useEffect(
    () => () => {
      clearTimer()
      pendingRef.current = null
      timerFiredRef.current = false
      stopWatchers()
    },
    [clearTimer, stopWatchers],
  )

  // 换天/换人时把搜索层里的旧观察者收干净（组件会重新挂）。
  useLayoutEffect(() => {
    if (items.length === 0) cancelPending()
  }, [items.length, cancelPending])

  const arrangement = arrangeSettleRows({
    items,
    itemKey,
    done,
    mode,
    sunkKeys: signatureKeys(sunk),
    open,
  })

  // 给每一行记上 key，焦点从被收走/挪走的行回来时能找到它自己的勾选框。
  useLayoutEffect(() => {
    const card = cardRef.current
    if (!card) return
    const elements = Array.from(card.children).filter(
      (child): child is HTMLElement =>
        child instanceof HTMLElement &&
        child.tagName !== 'HR' &&
        !child.hasAttribute('data-leaving'),
    )
    let index = 0
    for (const entry of arrangement.visible) {
      const element = elements[index]
      if (!element) break
      element.setAttribute('data-settle-key', entry.key)
      index += 1
    }
  })

  if (items.length === 0) return null

  const toggleOpen = (): void => {
    const next = !open
    const card = cardRef.current
    const active = document.activeElement
    const wasInLow =
      !next &&
      active instanceof HTMLElement &&
      card !== null &&
      card.contains(active) &&
      active !== foldRef.current
    if (wasInLow) {
      flushSync(() => setOpen(false))
      foldRef.current?.focus({ preventScroll: true })
      return
    }
    setOpen(next)
  }

  const children: ReactNode[] = []
  arrangement.visible.forEach((entry, index) => {
    if (lines && index > 0) {
      children.push(
        <hr key={`hr:${entry.key}`} className="hd-divider" />,
      )
    }
    if (entry.type === 'fold') {
      children.push(
        <button
          key={entry.key}
          ref={foldRef}
          type="button"
          className="hd-row"
          data-fold=""
          aria-expanded={open}
          aria-label={`${word} ${entry.count} 个`}
          onClick={toggleOpen}
        >
          <span className="hd-row__main">
            <span className="hd-text-sub">{word}</span>
          </span>
          <span className="hd-row__end">
            <span className="hd-text-sub hd-num">{entry.count} 个</span>
            <Icon name={open ? 'chevron-up' : 'chevron-down'} />
          </span>
        </button>,
      )
      return
    }
    children.push(
      <Fragment key={entry.key}>{renderRow(entry.item)}</Fragment>,
    )
  })

  const card = (
    <div
      ref={cardRef}
      className="hd-card hd-card--list hd-settle"
      onPointerDown={(event: ReactPointerEvent<HTMLDivElement>) => {
        if (event.pointerType === 'touch') return
        pressRef.current.down('pointer', event.pointerId)
      }}
    >
      {children}
    </div>
  )
  if (title === undefined) return card
  return (
    <section
      className="flex min-w-0 flex-col gap-2"
      aria-labelledby={headingId}
    >
      <h3 id={headingId} className="hd-text-headline">
        {title}
      </h3>
      {card}
    </section>
  )
}
