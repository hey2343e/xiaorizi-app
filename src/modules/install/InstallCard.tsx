import { useState } from 'react'
import { useNavigate } from 'react-router'
import { PAGES } from '../../app/nav'
import { Button } from '../../components/ui/Button'
import { Card } from '../../components/ui/Card'
import { APP_ICON_URL } from './appIcon'
import { dismissInstallCard, isInstallDismissed } from './installDismissed'
import { useInstallState } from './useInstallState'

/**
 * 今天页的「把小日子放到桌面」卡片（docs/02 第 8.6 节）。
 * 登录后第一眼就在：只看同步拿到的安装状态和本机存储，不等安排加载。
 * 只有安卓和 iPhone 的浏览器里出现；从桌面打开、微信里、电脑上都不出现。
 */
export function InstallCard() {
  const navigate = useNavigate()
  const install = useInstallState()
  const [dismissed, setDismissed] = useState(isInstallDismissed)

  if (dismissed || install.installed || install.standalone) return null
  if (install.environment !== 'android' && install.environment !== 'iphone') {
    return null
  }

  const handleDismiss = (): void => {
    dismissInstallCard()
    setDismissed(true)
  }

  const handleGo = (): void => {
    navigate(PAGES.install.path, { state: { from: PAGES.today.path } })
  }

  return (
    <Card>
      <div className="flex min-w-0 items-center gap-3">
        <img className="hd-app-icon" src={APP_ICON_URL} alt="" />
        <div className="min-w-0">
          <p className="hd-text-strong">把小日子放到桌面</p>
          <p className="hd-text-sub">像 App 一样打开，没有网址栏</p>
        </div>
      </div>
      <div className="mt-3 flex items-center justify-end gap-2">
        <Button variant="text" onClick={handleDismiss}>
          不用了
        </Button>
        <Button variant="secondary" onClick={handleGo}>
          去添加
        </Button>
      </div>
    </Card>
  )
}
