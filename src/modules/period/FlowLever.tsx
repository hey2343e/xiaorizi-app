// 流量拨杆：只把 design/assets/flowLever.ts 包一层 React，手势和样子都由它管。

import { useLayoutEffect, useRef } from 'react'
import type { CSSProperties, ReactNode } from 'react'
import { attachFlowLever } from '../../design/assets/flowLever'
import type {
  FlowHandle,
  FlowValue,
} from './logTypes'
import { FLOW_OPTIONS, FLOW_WORDS, flowToLever, leverToFlow } from './logTypes'

const F = FLOW_OPTIONS.length - 1

const DROP =
  'M0 -5C1.500 -2 4 0 4 2.500C4 5 2 6 0 6C-2 6 -4 5 -4 2.500C-4 0 -1.500 -2 0 -5Z'
const PETAL =
  'M24 26C18 21 16 13 19 8C21 4.500 27 4.500 29 8C32 13 30 21 24 26Z'
const RAIL =
  'M1 16C30 14 60 13 100 11C140 9 170 6 196 4C200 8 200 23 197 26C160 25 130 22 98 20.500C60 19 30 18 1 17Z'

const HANDLE: Record<FlowHandle, ReactNode> = {
  bud: (
    <svg className="hd-knob" viewBox="0 0 48 48" aria-hidden="true">
      <g className="hd-knob__bud">
        {[144, -144, 72, -72, 0].map((angle) => (
          <path
            key={angle}
            className="hd-knob__petal"
            d={PETAL}
            style={{ '--t': `${angle}deg` } as CSSProperties}
          />
        ))}
        <path
          className="hd-knob__sepal"
          d="M24 32C18 31 16 26 17 22C20 25 22 25 24 22C26 25 28 25 31 22C32 26 30 31 24 32Z"
        />
        <circle className="hd-knob__heart" cx="24" cy="26" r="5" />
      </g>
    </svg>
  ),
  cloud: (
    <svg className="hd-knob" viewBox="0 0 48 48" aria-hidden="true">
      <g className="hd-knob__cloud">
        <path d="M13 30C6 30 4 22 9 19C9 12 17 9 21 13C25 7 35 9 35 17C42 17 44 28 36 30C29 31.500 20 31 13 30Z" />
      </g>
      {[24, 15, 33].map((x, index) => (
        <g key={x} transform={`translate(${x} ${index ? 38 : 40})`}>
          <path
            className="hd-knob__drop"
            d={DROP}
            style={{ '--k': index } as CSSProperties}
          />
        </g>
      ))}
    </svg>
  ),
}

export interface FlowLeverProps {
  value: FlowValue
  onChange: (value: FlowValue) => void
  handle: FlowHandle
  disabled?: boolean
  /** 读屏用的名字，默认「流量」；同页有两份时由外面带上日期或位置。 */
  label?: string
}

export function FlowLever({
  value,
  onChange,
  handle,
  disabled = false,
  label = '流量',
}: FlowLeverProps) {
  const track = useRef<HTMLDivElement>(null)
  const lever = useRef<ReturnType<typeof attachFlowLever> | null>(null)
  const live = useRef({ onChange, value })
  live.current = { onChange, value }

  useLayoutEffect(() => {
    const element = track.current
    if (!element) return
    const attached = attachFlowLever(element, {
      words: FLOW_WORDS,
      value: flowToLever(live.current.value),
      onChange: (next) => live.current.onChange(leverToFlow(next)),
    })
    lever.current = attached
    return () => {
      attached.destroy()
      lever.current = null
    }
  }, [])

  useLayoutEffect(() => {
    lever.current?.set(flowToLever(value))
  }, [value])

  return (
    <div className="hd-lever" inert={disabled}>
      <span>无</span>
      <div
        ref={track}
        className="hd-lever__track"
        role="slider"
        tabIndex={0}
        aria-label={label}
      >
        <svg
          className="hd-lever__rail"
          viewBox="0 0 200 30"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <path d={RAIL} />
        </svg>
        <svg
          className="hd-lever__rail"
          data-fill=""
          viewBox="0 0 200 30"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <path d={RAIL} />
        </svg>
        {FLOW_OPTIONS.map((option, index) => (
          <i
            key={option.value}
            className="hd-lever__tick"
            style={{ '--i': index / F } as CSSProperties}
          />
        ))}
        <span className="hd-lever__knob">{HANDLE[handle]}</span>
        <span className="hd-lever__tip" aria-hidden="true" hidden />
      </div>
      <span>多</span>
    </div>
  )
}
