/** 「把小日子放到桌面」卡片点过「不用了」：只记在这台手机上，不跟账号走。 */
export const INSTALL_DISMISSED_KEY = 'xiaorizi.installDismissed'

// localStorage 写不进去时，这次打开期间也不要再出卡片。
let dismissedInSession = false

export function isInstallDismissed(): boolean {
  if (dismissedInSession) return true
  try {
    return localStorage.getItem(INSTALL_DISMISSED_KEY) === '1'
  } catch {
    return false
  }
}

export function dismissInstallCard(): void {
  dismissedInSession = true
  try {
    localStorage.setItem(INSTALL_DISMISSED_KEY, '1')
  } catch {
    // 存储不可用时只在这一页保留内存标记，不报错。
  }
}
