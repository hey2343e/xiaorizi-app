import type { ReactNode } from 'react'
import { Button } from './Button'
import { Icon } from './Icon'

export interface ErrorStateProps {
  message?: ReactNode
  retryLabel?: ReactNode
  onRetry?: () => void
  className?: string
}

export function ErrorState({
  message = '加载失败，请稍后重试',
  retryLabel = '重试',
  onRetry,
  className,
}: ErrorStateProps) {
  return (
    <div
      className={['hd-empty', className].filter(Boolean).join(' ')}
      role="alert"
    >
      <Icon name="alert" className="hd-row__icon" />
      <p className="hd-text-body">{message}</p>
      <Button variant="secondary" onClick={onRetry}>
        {retryLabel}
      </Button>
    </div>
  )
}
