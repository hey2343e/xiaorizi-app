import { useLayoutEffect, useState } from 'react'
import type { HTMLAttributes } from 'react'

export interface SkeletonProps
  extends Omit<HTMLAttributes<HTMLDivElement>, 'children'> {
  loading?: boolean
  rows?: number
  delay?: number
  label?: string
}

export function Skeleton({
  loading = true,
  rows = 3,
  delay = 300,
  label = '正在加载',
  className,
  ...rest
}: SkeletonProps) {
  const [visible, setVisible] = useState(false)

  useLayoutEffect(() => {
    if (!loading) {
      setVisible(false)
      return
    }
    const timer = window.setTimeout(() => {
      setVisible(true)
    }, delay)
    return () => {
      window.clearTimeout(timer)
    }
  }, [loading, delay])

  if (!loading || !visible) return null

  return (
    <div
      role="status"
      className={['flex min-w-0 flex-col', className].filter(Boolean).join(' ')}
      {...rest}
    >
      <span className="sr-only">{label}</span>
      {Array.from({ length: rows }, (_, index) => (
        <div key={index} className="hd-skeleton" aria-hidden="true" />
      ))}
    </div>
  )
}
