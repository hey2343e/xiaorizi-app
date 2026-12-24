import { useLayoutEffect, useRef, useState } from 'react'
import type { Marker, Paper } from '../../../shared/logic/theme'

export interface TokenValueProps {
  token: string
  paper: Paper
  marker?: Marker
}

export function TokenValue({ token, paper, marker }: TokenValueProps) {
  const ref = useRef<HTMLSpanElement>(null)
  const [value, setValue] = useState('')

  useLayoutEffect(() => {
    const element = ref.current
    if (!element) return
    const resolved = getComputedStyle(element)
      .getPropertyValue(token)
      .trim()
      .toUpperCase()
    setValue(resolved)
  }, [token, paper, marker])

  return (
    <span
      ref={ref}
      data-paper={paper}
      data-marker={marker}
      className="hd-text-small hd-num whitespace-nowrap"
    >
      {value || '—'}
    </span>
  )
}
