import { useRef, useState } from 'react'
import { api, ApiError, NetworkError, RequestAbortedError } from '../../lib/api'
import type { AdminPeopleUser } from '../../lib/api'
import { AlertBar } from '../../components/ui/AlertBar'
import { BottomSheet } from '../../components/ui/BottomSheet'
import { Button } from '../../components/ui/Button'
import { CopyMessage } from './CopyMessage'
import { resetShareText } from './adminFormat'

interface ResetPasswordSheetProps {
  user: AdminPeopleUser
  online: boolean
  onClose: () => void
}

interface ResetResult {
  username: string
  recoveryCode: string
}

/** 帮朋友重置密码：两步弹窗，恢复码只在弹窗里，关掉就销毁。 */
export function ResetPasswordSheet({
  user,
  online,
  onClose,
}: ResetPasswordSheetProps) {
  const [busy, setBusy] = useState(false)
  const busyRef = useRef(false)
  const [result, setResult] = useState<ResetResult | null>(null)
  const [error, setError] = useState<'lost' | string | null>(null)
  const origin = typeof window === 'undefined' ? '' : window.location.origin

  const submit = async (): Promise<void> => {
    if (busyRef.current || !online) return
    busyRef.current = true
    setBusy(true)
    setError(null)
    try {
      const response = await api.adminResetPassword(user.id)
      setResult({
        username: response.username,
        recoveryCode: response.recoveryCode,
      })
    } catch (caught) {
      if (caught instanceof NetworkError) {
        setError('lost')
      } else if (caught instanceof RequestAbortedError) {
        // 离开登录状态时中断，不再提示。
      } else if (caught instanceof ApiError) {
        setError(caught.message)
      } else {
        setError('重置失败，请稍后再试')
      }
    } finally {
      busyRef.current = false
      setBusy(false)
    }
  }

  const requestClose = (): void => {
    if (busyRef.current) return
    onClose()
  }

  const done = result !== null

  return (
    <BottomSheet
      open
      onOpenChange={(open) => {
        if (!open) requestClose()
      }}
      title={done ? '重置好了' : `给 ${user.username} 重置密码？`}
      footer={
        done ? (
          <Button variant="secondary" block onClick={requestClose}>
            关掉
          </Button>
        ) : (
          <>
            <Button
              variant="secondary"
              block
              disabled={busy}
              onClick={requestClose}
            >
              取消
            </Button>
            <Button
              variant="danger"
              block
              loading={busy}
              loadingLabel="正在重置"
              disabled={!online}
              onClick={() => {
                void submit()
              }}
            >
              重置
            </Button>
          </>
        )
      }
    >
      {result ? (
        <div className="grid gap-4">
          <p className="hd-onecode">{result.recoveryCode}</p>
          <p className="hd-text-sub m-0 text-center text-balance">
            {result.username} 的恢复码，只能用一次
          </p>
          <CopyMessage
            text={resetShareText(
              result.username,
              result.recoveryCode,
              origin,
            )}
            label="复制给朋友"
          />
          <AlertBar tone="warning">
            关掉就看不到了。没发出去的话，再重置一次
          </AlertBar>
        </div>
      ) : (
        <div className="grid gap-3">
          <p className="hd-text-body m-0">
            你会拿到一个恢复码。发给朋友，对方用它自己设新密码。
          </p>
          <AlertBar tone="warning">
            旧密码和以前的恢复码马上作废，对方的手机、电脑都会退出登录
          </AlertBar>
          {error === 'lost' ? (
            <>
              <AlertBar tone="warning">没收到结果，再重置一次</AlertBar>
              <p className="hd-text-sub m-0">
                再来一次只会让前一个码作废，是安全的
              </p>
            </>
          ) : error ? (
            <AlertBar tone="warning">{error}</AlertBar>
          ) : null}
        </div>
      )}
    </BottomSheet>
  )
}
