import type { ReactNode } from 'react'
import { Button } from './Button'
import { Icon } from './Icon'
import type { IconName } from './Icon'

export interface EmptyStateProps {
  art?: IconName
  description: ReactNode
  actionLabel?: ReactNode
  onAction?: () => void
  className?: string
}

export function EmptyState({
  art = 'sun-doodle',
  description,
  actionLabel,
  onAction,
  className,
}: EmptyStateProps) {
  return (
    <div className={['hd-empty', className].filter(Boolean).join(' ')}>
      <Icon name={art} className="hd-empty__art" />
      <p className="hd-text-body">{description}</p>
      {actionLabel !== undefined ? (
        <Button variant="secondary" onClick={onAction}>
          {actionLabel}
        </Button>
      ) : null}
    </div>
  )
}
