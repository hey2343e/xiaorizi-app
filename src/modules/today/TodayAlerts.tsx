import { useEffect, useState } from 'react'
import { api } from '../../lib/api'
import type { AlertDto } from '../../lib/api'
import { AlertBar } from '../../components/ui/AlertBar'

/**
 * 今天页顶上的提示条（如管理员重置密码后的 password_reset）。
 * 后台悄悄取，取不到就当没有，不挡住今天页的内容。
 */
export function TodayAlerts() {
  const [alerts, setAlerts] = useState<AlertDto[]>([])

  useEffect(() => {
    let cancelled = false
    api
      .alerts()
      .then((result) => {
        if (cancelled) return
        setAlerts(
          Array.isArray(result?.alerts) ? result.alerts : [],
        )
      })
      .catch(() => {
        // 取不到就当没有。
      })
    return () => {
      cancelled = true
    }
  }, [])

  const dismiss = (id: string): void => {
    setAlerts((previous) => previous.filter((alert) => alert.id !== id))
    // 先关掉界面；告诉服务器失败也没关系，下次打开还会出现。
    void api.dismissAlert(id).catch(() => undefined)
  }

  if (alerts.length === 0) return null

  return (
    <>
      {alerts.map((alert) => (
        <AlertBar
          key={alert.id}
          tone="warning"
          dismissLabel="知道了"
          onDismiss={() => dismiss(alert.id)}
        >
          {alert.message || '你的密码已被管理员重置'}
        </AlertBar>
      ))}
    </>
  )
}
