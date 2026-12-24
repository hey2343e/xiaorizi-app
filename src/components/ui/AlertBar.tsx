import type { ReactNode, Ref } from 'react'
import { Icon } from './Icon'
import type { IconName } from './Icon'

export type AlertTone = 'error' | 'warning' | 'info' | 'success'

const TONE_ICON: Record<AlertTone, IconName> = {
  error: 'alert',
  warning: 'alert',
  info: 'info',
  success: 'check-small',
}

export interface AlertBarProps {
  tone?: AlertTone
  children?: ReactNode
  message?: ReactNode
  dismissLabel?: ReactNode
  onDismiss?: () => void
  className?: string
  ref?: Ref<HTMLDivElement>
  tabIndex?: number
}

export function AlertBar({
  tone = 'error',
  children,
  message,
  dismissLabel = '知道了',
  onDismiss,
  className,
  ref,
  tabIndex,
}: AlertBarProps) {
  const content = children ?? message
  const role = tone === 'error' ? 'alert' : 'status'
  const dataTone = tone === 'error' ? undefined : tone
  return (
    <div
      ref={ref}
      tabIndex={tabIndex}
      className={['hd-alert', className].filter(Boolean).join(' ')}
      role={role}
      data-tone={dataTone}
    >
      <Icon name={TONE_ICON[tone]} />
      <span className="hd-alert__text">{content}</span>
      {onDismiss ? (
        <button
          type="button"
          className="hd-btn hd-btn--text"
          onClick={() => onDismiss()}
        >
          {dismissLabel}
        </button>
      ) : null}
    </div>
  )
}
