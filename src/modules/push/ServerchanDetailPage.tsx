// 点进「Server酱」：只管这一种，不影响 ClawBot。
import { useEffect, useRef, useState } from 'react'
import type { PushStatus } from '../../../shared/schemas/index.ts'
import { AlertBar } from '../../components/ui/AlertBar'
import { Button } from '../../components/ui/Button'
import { List, ListRow } from '../../components/ui/List'
import { api, ApiError } from '../../lib/api'
import { useBrowserOnline } from '../../lib/useBrowserOnline'
import { clearClawbotPending } from './pending'
import { CostSection, MissList } from './PushShared'
import { noticeForBindResult } from './PushTest'
import { usePushTest, type PushNotice } from './PushTest'
import { buildPushCombo } from './pushLogic'
import { UnbindSheet } from './UnbindSheet'

export function ServerchanDetailPage({
  status,
  onStatus,
  onRefill,
  onUnbound,
  initialBindResult,
}: {
  status: PushStatus
  onStatus: (push: PushStatus) => void
  onRefill: () => void
  onUnbound: (push: PushStatus) => void
  initialBindResult?: 'sent' | 'failed' | 'quota'
}) {
  const online = useBrowserOnline()
  const combo = buildPushCombo(status)
  const detail = combo.serverchanDetail
  const [bindNotice, setBindNotice] = useState<PushNotice | null>(() =>
    initialBindResult ? noticeForBindResult(initialBindResult) : null,
  )
  const { notice, sending, send } = usePushTest({
    onStatus,
    via: 'serverchan',
    bothBound: false,
    onStart: () => setBindNotice(null),
  })
  const shownNotice = notice ?? bindNotice
  const [dropOpen, setDropOpen] = useState(false)
  const [dropBusy, setDropBusy] = useState(false)
  const [dropError, setDropError] = useState<string | null>(null)
  const dropBusyRef = useRef(false)
  const mountedRef = useRef(true)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  const confirmDrop = async (): Promise<void> => {
    if (dropBusyRef.current) return
    dropBusyRef.current = true
    setDropBusy(true)
    setDropError(null)
    try {
      const { push } = await api.deleteServerchan()
      if (!mountedRef.current) return
      clearClawbotPending()
      setDropOpen(false)
      onUnbound(push)
    } catch (error) {
      if (!mountedRef.current) return
      setDropError(
        error instanceof ApiError
          ? error.message
          : '解除失败，过一会儿再试',
      )
    } finally {
      dropBusyRef.current = false
      if (mountedRef.current) setDropBusy(false)
    }
  }

  const cancelDrop = (): void => {
    if (dropBusyRef.current) return
    setDropError(null)
    setDropOpen(false)
  }

  return (
    <>
      {shownNotice ? (
        <AlertBar tone={shownNotice.tone}>{shownNotice.text}</AlertBar>
      ) : null}
      {detail.alert ? (
        <AlertBar tone={detail.alert.tone}>{detail.alert.text}</AlertBar>
      ) : null}
      {detail.primaryAction ? (
        <Button
          variant="primary"
          block
          disabled={!online}
          onClick={onRefill}
        >
          {detail.primaryAction}
        </Button>
      ) : null}
      <List>
        <ListRow
          setting
          icon="key"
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
            onClick={online ? onRefill : undefined}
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
      <MissList />
      <CostSection />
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
        title="解除 Server酱？"
        text={detail.unbindText}
        online={online}
        busy={dropBusy}
        error={dropError}
        onCancel={cancelDrop}
        onConfirm={() => {
          void confirmDrop()
        }}
      />
    </>
  )
}
