import type { AlertTone } from '../../components/ui/AlertBar'

export interface LoginNotice {
  tone: AlertTone
  text: string
}

let pendingNotice: LoginNotice | null = null

/** 登录状态切换（改密码、会话失效）时带一次性提示；只放内存，刷新即消失。 */
export function setPendingLoginNotice(notice: LoginNotice | null): void {
  pendingNotice = notice
}

export function peekPendingLoginNotice(): LoginNotice | null {
  return pendingNotice
}

export function clearPendingLoginNotice(): void {
  pendingNotice = null
}
