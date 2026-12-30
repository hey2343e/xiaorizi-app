// 心情：一行按钮 + 点开的花盘。
// 心情图不放进公开仓库：用 import.meta.glob 找 moods/*.webp，找不到就只显示名字。

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { CSSProperties } from 'react'
import { createPortal } from 'react-dom'
import {
  attachMoodBloom,
  attachMoodButton,
  petalWidth,
  placeBloom,
} from '../../design/assets/moodBloom'
import { useBackLayer } from '../../lib/backLayers'
import {
  MOOD_OPTIONS,
  MOOD_UNSET_PROMPT,
  moodChoiceFromIndex,
  moodLabel,
  type MoodValue,
} from './logTypes'

const MOOD_IMAGE_MODULES = import.meta.glob<string>('./moods/*.webp', {
  eager: true,
  query: '?url',
  import: 'default',
})

function collectMoodImages(): Record<string, string> {
  const images: Record<string, string> = {}
  for (const [path, url] of Object.entries(MOOD_IMAGE_MODULES)) {
    const file = path.slice(path.lastIndexOf('/') + 1)
    const key = file.replace(/\.webp$/, '')
    images[key] = url
  }
  return images
}

const MOOD_IMAGES = collectMoodImages()
const MOOD_COUNT = MOOD_OPTIONS.length
// 花盘靠屏幕边时多留一点，选中放大 1.12 倍也不会超出屏幕。
const BLOOM_EDGE = 8

function Face({ value }: { value: MoodValue }) {
  if (value === null) return <span className="hd-face hd-face--none" />
  const src = MOOD_IMAGES[value]
  if (!src) return null
  return <img className="hd-face" src={src} alt="" draggable={false} />
}

interface HeldPointer {
  id: number
  x: number
  y: number
}

interface BloomAt {
  x: number
  y: number
  held?: HeldPointer
}

export interface MoodBloomProps {
  value: MoodValue
  onChange: (value: MoodValue) => void
  disabled?: boolean
  /** 同页有两份表单时，用来区分读屏名字。 */
  labelPrefix?: string
}

export function MoodBloom({
  value,
  onChange,
  disabled = false,
  labelPrefix = '',
}: MoodBloomProps) {
  const [at, setAt] = useState<BloomAt | null>(null)
  const button = useRef<HTMLButtonElement>(null)
  const bloom = useRef<HTMLDivElement>(null)
  const first = useRef(value)
  const live = useRef({ value, onChange })
  live.current = { value, onChange }

  const close = useCallback(() => {
    setAt(null)
    button.current?.focus({ preventScroll: true })
  }, [])

  useEffect(() => {
    const element = button.current
    if (!element) return
    return attachMoodButton(element, (x, y, held) => {
      const placed = placeBloom(x, y, {
        left: BLOOM_EDGE,
        top: BLOOM_EDGE,
        right: window.innerWidth - BLOOM_EDGE,
        bottom: window.innerHeight - BLOOM_EDGE,
      })
      setAt({ ...placed, held })
    })
  }, [])

  useLayoutEffect(() => {
    if (!at) return
    const element = bloom.current
    if (!element) return
    return attachMoodBloom(
      element,
      {
        onPick: (index) => {
          const picked = moodChoiceFromIndex(index)
          live.current.onChange(
            picked === live.current.value ? null : picked,
          )
          close()
        },
        onClose: close,
      },
      at.held,
    )
  }, [at, close])

  useBackLayer(at !== null, close)

  const ariaLabel = `${labelPrefix}心情：${moodLabel(value)}`
  const showFace = value === null || Boolean(MOOD_IMAGES[value])

  return (
    <>
      <button
        ref={button}
        type="button"
        disabled={disabled}
        className="hd-sketch hd-mood"
        aria-haspopup="dialog"
        aria-label={ariaLabel}
      >
        {showFace ? (
          <i
            key={value ?? 'unset'}
            data-pop={
              (value !== null && value !== first.current) || undefined
            }
          >
            <Face value={value} />
          </i>
        ) : null}
        {value === null ? <span>{MOOD_UNSET_PROMPT}</span> : moodLabel(value)}
      </button>
      {at
        ? createPortal(
            <div ref={bloom} className="hd-bloom" data-mode="flower">
              <div
                className="hd-bloom__at"
                role="dialog"
                aria-modal="true"
                aria-label={
                  labelPrefix ? `${labelPrefix}选心情` : '选心情'
                }
                style={
                  {
                    left: at.x,
                    top: at.y,
                    '--hd-petal': `${petalWidth(MOOD_COUNT)}px`,
                  } as CSSProperties
                }
              >
                {MOOD_OPTIONS.map((option, index) => {
                  const src = MOOD_IMAGES[option.value]
                  return (
                    <button
                      key={option.value}
                      type="button"
                      className="hd-petal"
                      aria-label={option.label}
                      aria-pressed={value === option.value}
                      style={
                        {
                          '--a': `${(index * 360) / MOOD_COUNT}deg`,
                          '--n': index,
                        } as CSSProperties
                      }
                    >
                      <svg
                        viewBox="0 0 92 118"
                        preserveAspectRatio="none"
                        aria-hidden="true"
                      >
                        <path d="M45 117C33 103 4 76 3 45C2 18 23 2 47 2C71 3 90 20 89 46C88 76 58 102 45 117Z" />
                      </svg>
                      <span>
                        <i aria-hidden="true">
                          {src ? (
                            <img
                              className="hd-face"
                              src={src}
                              alt=""
                              draggable={false}
                            />
                          ) : null}
                        </i>
                        {option.label}
                      </span>
                    </button>
                  )
                })}
                <button type="button" className="hd-bloom__core">
                  取消
                </button>
              </div>
            </div>,
            document.body,
          )
        : null}
    </>
  )
}
