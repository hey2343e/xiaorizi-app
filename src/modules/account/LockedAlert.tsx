import type { Ref } from 'react'
import { AlertBar } from '../../components/ui/AlertBar'

function formatLockLeft(lockLeft: number): string {
  return lockLeft < 60
    ? `${lockLeft} 秒`
    : `${Math.floor(lockLeft / 60)} 分 ${lockLeft % 60} 秒`
}

export interface LockedAlertProps {
  lockLeft: number
  ref?: Ref<HTMLDivElement>
}

/** 登录、恢复码、改密码共用的锁定提示条。 */
export function LockedAlert({ lockLeft, ref }: LockedAlertProps) {
  return (
    <AlertBar tone="warning" ref={ref} tabIndex={-1}>
      输错太多次了，还要等{' '}
      <time aria-live="off">{formatLockLeft(lockLeft)}</time>
    </AlertBar>
  )
}
