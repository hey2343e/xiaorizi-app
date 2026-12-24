import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { Icon } from './Icon'

export interface OfflineBarProps {
  online?: boolean
  message?: ReactNode
  className?: string
}

export function OfflineBar({
  online,
  message = '网络已断开，暂时不能修改',
  className,
}: OfflineBarProps) {
  const [browserOnline, setBrowserOnline] = useState(() => {
    if (typeof navigator === 'undefined') return true
    return navigator.onLine
  })

  useEffect(() => {
    if (online !== undefined) return
    const onOnline = (): void => setBrowserOnline(true)
    const onOffline = (): void => setBrowserOnline(false)
    setBrowserOnline(navigator.onLine)
    window.addEventListener('online', onOnline)
    window.addEventListener('offline', onOffline)
    return () => {
      window.removeEventListener('online', onOnline)
      window.removeEventListener('offline', onOffline)
    }
  }, [online])

  const isOnline = online ?? browserOnline
  if (isOnline) return null

  return (
    <div
      className={['hd-offline', className].filter(Boolean).join(' ')}
      role="status"
    >
      <Icon name="alert" />
      <span>{message}</span>
    </div>
  )
}
