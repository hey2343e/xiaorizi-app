import { useSyncExternalStore } from 'react'
import {
  getInstallState,
  getServerInstallState,
  subscribeInstall,
} from '../../lib/install'

/** 订阅安装状态仓库（能不能弹框、环境、是否已装好、是否从桌面打开）。 */
export function useInstallState() {
  return useSyncExternalStore(
    subscribeInstall,
    getInstallState,
    getServerInstallState,
  )
}
