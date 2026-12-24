import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import type { Base, Marker } from '../../../shared/logic/theme'
import { Button } from '../../components/ui/Button'
import { RadioOptions } from '../../components/ui/RadioOptions'
import type { RadioOption } from '../../components/ui/RadioOptions'

const MARKER_OPTIONS: readonly (RadioOption & { value: Marker })[] = [
  { value: 'yellow', label: '黄' },
  { value: 'pink', label: '粉' },
  { value: 'blue', label: '蓝' },
  { value: 'green', label: '绿' },
]

const BASE_OPTIONS: readonly (RadioOption & { value: Base })[] = [
  { value: 'light', label: '浅色纸' },
  { value: 'dark', label: '夜间手账' },
  { value: 'system', label: '跟随系统' },
]

const MODE_OPTIONS: readonly RadioOption[] = [
  { value: 'normal', label: '普通' },
  { value: 'flower', label: '花期' },
]

export interface ThemeSwitcherProps {
  marker: Marker
  base: Base
  flowerMode: boolean
  onMarkerChange: (marker: Marker) => void
  onBaseChange: (base: Base) => void
  onFlowerModeChange: (active: boolean) => void
}

export function ThemeSwitcher({
  marker,
  base,
  flowerMode,
  onMarkerChange,
  onBaseChange,
  onFlowerModeChange,
}: ThemeSwitcherProps) {
  const headerRef = useRef<HTMLElement>(null)
  const savedScrollRef = useRef<{ x: number; y: number } | null>(null)
  const toggleScrollRef = useRef<{
    x: number
    y: number
    height: number
  } | null>(null)
  const controlsId = useId()
  const [expanded, setExpanded] = useState(true)

  const captureScroll = (): void => {
    savedScrollRef.current = { x: window.scrollX, y: window.scrollY }
  }

  const toggleExpanded = (): void => {
    const header = headerRef.current
    if (header) {
      toggleScrollRef.current = {
        x: window.scrollX,
        y: window.scrollY,
        height: header.getBoundingClientRect().height,
      }
    }
    setExpanded((value) => !value)
  }

  useLayoutEffect(() => {
    const saved = savedScrollRef.current
    if (!saved) return
    savedScrollRef.current = null
    if (window.scrollX !== saved.x || window.scrollY !== saved.y) {
      window.scrollTo({ left: saved.x, top: saved.y, behavior: 'auto' })
    }
  }, [marker, base])

  useLayoutEffect(() => {
    const header = headerRef.current
    if (!header) return
    const pending = toggleScrollRef.current
    toggleScrollRef.current = null
    if (pending && pending.y > 0) {
      const nextHeight = header.getBoundingClientRect().height
      const targetY = Math.max(0, pending.y + nextHeight - pending.height)
      if (Math.abs(window.scrollY - targetY) > 0.5) {
        window.scrollTo({ left: pending.x, top: targetY, behavior: 'auto' })
      }
    }
    document.documentElement.style.scrollPaddingTop = `${header.getBoundingClientRect().height}px`
  }, [expanded])

  useEffect(() => {
    const header = headerRef.current
    if (!header) return
    const update = (): void => {
      document.documentElement.style.scrollPaddingTop = `${header.getBoundingClientRect().height}px`
    }
    update()
    const observer =
      typeof ResizeObserver === 'function' ? new ResizeObserver(update) : null
    observer?.observe(header)
    window.addEventListener('resize', update)
    return () => {
      observer?.disconnect()
      window.removeEventListener('resize', update)
      document.documentElement.style.scrollPaddingTop = ''
    }
  }, [])

  return (
    <section
      ref={headerRef}
      data-section="theme"
      data-mode={flowerMode ? 'flower' : undefined}
      aria-labelledby="theme-heading"
      onKeyDownCapture={captureScroll}
      onPointerDownCapture={captureScroll}
      className="sticky top-0 z-10 bg-paper px-5 pt-[calc(16px+env(safe-area-inset-top))] pb-2"
    >
      <div className="flex items-center justify-between gap-2">
        <h1 id="theme-heading" className="hd-text-title min-w-0">
          小日子 · 组件展示页
        </h1>
        <Button
          variant="text"
          className="shrink-0"
          aria-expanded={expanded}
          aria-controls={controlsId}
          onClick={toggleExpanded}
        >
          {expanded ? '收起' : '展开'}
        </Button>
      </div>
      <div
        id={controlsId}
        hidden={!expanded}
        className={expanded ? 'mt-2 flex flex-col gap-2' : undefined}
      >
        <div className="flex items-center gap-2">
          <span className="hd-text-small text-ink-2 w-12 shrink-0">马克笔</span>
          <div className="min-w-0 flex-1">
            <RadioOptions
              label="马克笔"
              options={MARKER_OPTIONS}
              value={marker}
              onValueChange={(next) => {
                const option = MARKER_OPTIONS.find((item) => item.value === next)
                if (option) onMarkerChange(option.value)
              }}
            />
          </div>
        </div>
        <div className="flex items-center gap-2">
          <span className="hd-text-small text-ink-2 w-12 shrink-0">底色</span>
          <div className="min-w-0 flex-1">
            <RadioOptions
              label="底色"
              options={BASE_OPTIONS}
              value={base}
              onValueChange={(next) => {
                const option = BASE_OPTIONS.find((item) => item.value === next)
                if (option) onBaseChange(option.value)
              }}
            />
          </div>
        </div>
        <div className="flex items-center gap-2">
          <span className="hd-text-small text-ink-2 w-12 shrink-0">模式</span>
          <div className="min-w-0 flex-1">
            <RadioOptions
              label="模式"
              options={MODE_OPTIONS}
              motion={false}
              value={flowerMode ? 'flower' : 'normal'}
              onValueChange={(next) => {
                if (next === 'flower' || next === 'normal') {
                  onFlowerModeChange(next === 'flower')
                }
              }}
            />
          </div>
        </div>
        <hr className="hd-divider mt-2" />
      </div>
    </section>
  )
}
