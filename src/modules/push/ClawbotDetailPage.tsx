// 点进「微信ClawBot」：只管这一种，不影响 Server酱。
import { useState } from 'react'
import type { PushStatus } from '../../../shared/schemas/index.ts'
import { AlertBar } from '../../components/ui/AlertBar'
import { Button } from '../../components/ui/Button'
import { List, ListRow } from '../../components/ui/List'
import { api, ApiError } from '../../lib/api'
import { useBrowserOnline } from '../../lib/useBrowserOnline'
import { ClawbotStoppedWait } from './ClawbotStoppedWait'
import { clearClawbotPending } from './pending'
import { TenAlert } from './PushShared'
import { usePushTest } from './PushTest'
import { buildPushCombo } from './pushLogic'
import { UnbindSheet } from './UnbindSheet'

export function ClawbotDetailPage({
  status,
  onStatus,
  onRebind,
  onUnbound,
}: {
  status: PushStatus
  onStatus: (push: PushStatus) => void
  onRebind: () => void
  onUnbound: (push: PushStatus) => void
}) {
  const online = useBrowserOnline()
  const combo = buildPushCombo(status)
  const detail = combo.clawbotDetail
  const { notice, sending, send } = usePushTest({
    onStatus,
    via: 'clawbot',
    bothBound: false,
  })
  const [dropOpen, setDropOpen] = useState(false)
  const [dropBusy, setDropBusy] = useState(false)
  const [dropError, setDropError] = useState<string | null>(null)

  const confirmDrop = async (): Promise<void> => {
    if (dropBusy) return
    setDropBusy(true)
    setDropError(null)
    try {
      const { push } = await api.deleteClawbot()
      clearClawbotPending()
      setDropOpen(false)
      onUnbound(push)
    } catch (error) {
      setDropError(
        error instanceof ApiError
          ? error.message
          : '解除失败，过一会儿再试',
      )
    } finally {
      setDropBusy(false)
    }
  }

  return (
    <>
      {notice ? <AlertBar tone={notice.tone}>{notice.text}</AlertBar> : null}
      {detail.alert ? (
        <AlertBar tone={detail.alert.tone}>{detail.alert.text}</AlertBar>
      ) : null}
      {detail.primaryAction ? (
        <Button
          variant="primary"
          block
          disabled={!online}
          onClick={onRebind}
        >
          {detail.primaryAction}
        </Button>
      ) : null}
      {detail.speak ? (
        <ClawbotStoppedWait
          spare={detail.speak.spare}
          onStatus={onStatus}
        />
      ) : null}
      <List>
        <ListRow
          setting
          icon="send"
          title={detail.boundTitle}
          subtitle={
            detail.boundSubtitleNumeric ? (
              <span className="hd-num">{detail.boundSubtitle}</span>
            ) : (
              detail.boundSubtitle
            )
          }
        />
        {detail.showSwap ? (
          <ListRow
            setting
            icon="refresh"
            title={detail.swapTitle}
            subtitle={detail.swapSubtitle}
            arrow={online}
            onClick={online ? onRebind : undefined}
          />
        ) : null}
      </List>
      {detail.showTest ? (
        <>
          <Button
            variant="primary"
            block
            disabled={!online}
            loading={sending}
            loadingLabel="正在发"
            onClick={send}
          >
            发一条测试
          </Button>
          <p className="hd-text-sub text-center">测试也算一条</p>
        </>
      ) : null}
      {detail.ten ? <TenAlert spare={detail.ten === 'spare'} /> : null}
      <Button
        variant="danger"
        block
        disabled={!online}
        onClick={() => {
          setDropError(null)
          setDropOpen(true)
        }}
      >
        解除绑定
      </Button>
      <UnbindSheet
        open={dropOpen}
        title="解除微信ClawBot？"
        text={detail.unbindText}
        online={online}
        busy={dropBusy}
        error={dropError}
        onCancel={() => setDropOpen(false)}
        onConfirm={() => {
          void confirmDrop()
        }}
      />
    </>
  )
}
