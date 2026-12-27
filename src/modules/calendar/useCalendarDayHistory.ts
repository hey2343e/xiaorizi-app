import { useCallback, useEffect, useLayoutEffect, useRef } from 'react'
import {
  registerBackLayer,
  type BackLayerHandle,
} from '../../lib/backLayers'
import type { DayOpen } from '../../design/assets/dayOpen'

interface BoolRef {
  current: boolean
}

interface DayOpenRef {
  current: DayOpen | null
}

/**
 * 点开一天的 Esc 和系统返回：用全站通用的返回分层。
 * 展开时压入一层，返回只收起点开的那天；有弹窗在上面时先关弹窗。
 * 自己收起或离开页面时把这一层退掉。
 */
export function useCalendarDayHistory(
  openRef: BoolRef,
  dayRef: DayOpenRef,
  suspended = false,
): (nextOpen: boolean) => void {
  const layerRef = useRef<BackLayerHandle | null>(null)
  const closeRef = useRef<() => void>(() => undefined)
  closeRef.current = () => {
    dayRef.current?.close()
  }

  const removeLayer = useCallback(() => {
    const layer = layerRef.current
    layerRef.current = null
    layer?.close()
  }, [])

  // 拖着的时候点开一天只是展开预览，返回层留给拖动本身；
  // 拖动结束（放下或取消）后如果卡片还开着，再把点开这一层补上。
  const ensureLayer = useCallback(
    (nextOpen: boolean, nextSuspended: boolean) => {
      if (nextOpen && !nextSuspended) {
        if (!layerRef.current) {
          layerRef.current = registerBackLayer(() => {
            closeRef.current()
          })
        }
      } else {
        removeLayer()
      }
    },
    [removeLayer],
  )

  const suspendedRef = useRef(suspended)
  suspendedRef.current = suspended
  const handleDayChange = useCallback(
    (nextOpen: boolean) => {
      openRef.current = nextOpen
      ensureLayer(nextOpen, suspendedRef.current)
    },
    [openRef, ensureLayer],
  )

  useLayoutEffect(() => {
    ensureLayer(openRef.current, suspended)
  }, [ensureLayer, openRef, suspended])

  useLayoutEffect(() => {
    return () => {
      layerRef.current?.close()
      layerRef.current = null
      openRef.current = false
    }
  }, [openRef])


  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape' || event.defaultPrevented) return
      if (document.querySelector('.hd-sheet')) return
      if (openRef.current) dayRef.current?.close()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [openRef, dayRef])

  return handleDayChange
}
