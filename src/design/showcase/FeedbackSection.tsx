import { useEffect, useRef, useState } from 'react'
import { AlertBar } from '../../components/ui/AlertBar'
import type { AlertTone } from '../../components/ui/AlertBar'
import { Button } from '../../components/ui/Button'
import { EmptyState } from '../../components/ui/EmptyState'
import { ErrorState } from '../../components/ui/ErrorState'
import { OfflineBar } from '../../components/ui/OfflineBar'
import { Skeleton } from '../../components/ui/Skeleton'
import { UndoToast } from '../../components/ui/UndoToast'

const ALERTS: { tone: AlertTone; text: string }[] = [
  { tone: 'error', text: '保存失败，请检查网络后重试' },
  { tone: 'warning', text: '本月还没有导出备份' },
  { tone: 'info', text: '每天 07:30 发送今日汇总' },
  { tone: 'success', text: '已保存到本地' },
]

export function FeedbackSection() {
  const [skeletonLoading, setSkeletonLoading] = useState(false)
  const [skeletonNote, setSkeletonNote] = useState('')
  const [alertsVisible, setAlertsVisible] = useState<Record<AlertTone, boolean>>({
    error: true,
    warning: true,
    info: true,
    success: true,
  })
  const [retryCount, setRetryCount] = useState(0)
  const [manualOffline, setManualOffline] = useState(false)
  const [toast, setToast] = useState<{ open: boolean; key: number }>({
    open: false,
    key: 0,
  })
  const nextToastKey = useRef(0)
  const loadTimerRef = useRef<number | null>(null)

  useEffect(() => {
    return () => {
      if (loadTimerRef.current !== null) {
        window.clearTimeout(loadTimerRef.current)
      }
    }
  }, [])

  const runSkeletonDemo = (ms: number): void => {
    if (loadTimerRef.current !== null) {
      window.clearTimeout(loadTimerRef.current)
    }
    setSkeletonNote('')
    setSkeletonLoading(true)
    loadTimerRef.current = window.setTimeout(() => {
      loadTimerRef.current = null
      setSkeletonLoading(false)
      setSkeletonNote(
        ms <= 300 ? '150ms 内完成，没有出现骨架屏' : '已加载完成',
      )
    }, ms)
  }

  const showToast = (): void => {
    nextToastKey.current += 1
    setToast({ open: true, key: nextToastKey.current })
  }

  return (
    <section
      data-section="feedback"
      aria-labelledby="feedback-heading"
      className="flex flex-col gap-6"
    >
      <h2 id="feedback-heading" className="hd-text-title">
        反馈
      </h2>

      <section className="flex flex-col gap-4">
        <h3 className="hd-text-strong">空状态</h3>
        <EmptyState
          description="还没有记录，先添加第一个习惯吧"
          actionLabel="添加第一个习惯"
        />
      </section>

      <section className="flex flex-col gap-4">
        <h3 className="hd-text-strong">骨架屏</h3>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="secondary" onClick={() => runSkeletonDemo(150)}>
            很快加载完（不出现骨架）
          </Button>
          <Button variant="secondary" onClick={() => runSkeletonDemo(900)}>
            加载较慢（出现骨架）
          </Button>
        </div>
        <Skeleton loading={skeletonLoading} rows={3} />
        {skeletonNote ? (
          <span className="hd-text-small text-ink-2">{skeletonNote}</span>
        ) : null}
      </section>

      <section className="flex flex-col gap-4">
        <h3 className="hd-text-strong">警告条</h3>
        <div className="flex flex-col gap-3">
          {ALERTS.map((alert) =>
            alertsVisible[alert.tone] ? (
              <AlertBar
                key={alert.tone}
                tone={alert.tone}
                onDismiss={() =>
                  setAlertsVisible((prev) => ({
                    ...prev,
                    [alert.tone]: false,
                  }))
                }
              >
                {alert.text}
              </AlertBar>
            ) : null,
          )}
          {Object.values(alertsVisible).some((visible) => !visible) ? (
            <div>
              <Button
                variant="text"
                onClick={() =>
                  setAlertsVisible({
                    error: true,
                    warning: true,
                    info: true,
                    success: true,
                  })
                }
              >
                重新显示警告条
              </Button>
            </div>
          ) : null}
        </div>
      </section>

      <section className="flex flex-col gap-4">
        <h3 className="hd-text-strong">撤销提示</h3>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="secondary" onClick={showToast}>
            删除一项
          </Button>
        </div>
      </section>

      <section className="flex flex-col gap-4">
        <h3 className="hd-text-strong">离线提示</h3>
        <OfflineBar online={manualOffline ? false : undefined} />
        <div>
          <Button
            variant="secondary"
            onClick={() => setManualOffline((value) => !value)}
          >
            {manualOffline ? '恢复联网演示' : '手动演示离线'}
          </Button>
        </div>
      </section>

      <section className="flex flex-col gap-4">
        <h3 className="hd-text-strong">出错</h3>
        <ErrorState
          message={
            retryCount === 0
              ? '加载失败，请检查网络后重试'
              : `第 ${retryCount} 次重试仍未成功，请稍后再试`
          }
          onRetry={() => setRetryCount((count) => count + 1)}
        />
      </section>

      <UndoToast
        open={toast.open}
        toastKey={toast.key}
        message="已删除"
        onDismiss={(key) =>
          setToast((prev) =>
            prev.key === key ? { ...prev, open: false } : prev,
          )
        }
      />
    </section>
  )
}
