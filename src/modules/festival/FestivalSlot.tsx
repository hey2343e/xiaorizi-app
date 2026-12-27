import { useLayoutEffect, useRef } from 'react'
import type { HolidayPart } from '../../design/assets/holiday/holiday'
import { useFestival } from './FestivalProvider'

/**
 * 一个空的 div，交给 attachHoliday 画（line / air / hat）。
 * 三个各自的 layout effect 会在同一轮里先一起 destroy 旧的，再一起 attach 新的。
 */
export function FestivalSlot({ part }: { part: HolidayPart }) {
  const { active, kit, options, attachHoliday, registerPiece } =
    useFestival()
  const ref = useRef<HTMLDivElement>(null)

  useLayoutEffect(() => {
    const el = ref.current
    if (!active || !kit || !options || !attachHoliday || !el) return
    if (!el.isConnected) return
    const piece = attachHoliday(el, part, kit, options)
    const unregister = registerPiece(part, piece)
    return () => {
      unregister()
      piece.destroy()
      el.replaceChildren()
    }
  }, [active, kit, options, attachHoliday, part, registerPiece])

  if (!active || !kit || !options || !attachHoliday) return null
  return <div ref={ref} aria-hidden="true" />
}
