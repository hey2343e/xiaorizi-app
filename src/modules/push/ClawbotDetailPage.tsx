// 点进「微信ClawBot」：只管这一种，不影响 Server酱。
import { useEffect, useRef, useState } from 'react'
import type { PushStatus } from '../../../shared/schemas/index.ts'
import { AlertBar } from '../../components/ui/AlertBar'
import { Button } from '../../components/ui/Button'
import { List, ListRow } from '../../components/ui/List'
import { api, ApiError } from '../../lib/api'
import { useBrowserOnline } from '../../lib/useBrowserOnline'
import {
  DEFAULT_CLAWBOT_CARE,
  type ClawbotCare,
} from '../../../shared/logic/clawbotCare.ts'
import { usePrefs } from '../prefs/prefs-context'
import { NudgeSheet, WordSheet } from './CareSheets'
import { ClawbotStoppedWait } from './ClawbotStoppedWait'
import { clearClawbotPending } from './pending'
import { SpeakSteps, TenAlert } from './PushShared'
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
  const { notify, updateNotify } = usePrefs()
  const care = notify?.clawbot ?? DEFAULT_CLAWBOT_CARE
  const assistant = status.assistant !== undefined
  const combo = buildPushCombo(status)
  const detail = combo.clawbotDetail
  const { notice, sending, send } = usePushTest({
    onStatus,
    via: assistant ? 'assistant' : 'clawbot',
    bothBound: false,
    assistant,
  })
  const [sheet, setSheet] = useState<'word' | 'ten' | 'nudge' | null>(null)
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
      const { push } = await api.deleteClawbot()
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

  const saveCare = (next: ClawbotCare): void => {
    setSheet(null)
    updateNotify('clawbot', next)
  }

  return (
    <>
      {assistant ? (
        notice ? (
          <AlertBar tone={notice.tone}>{notice.text}</AlertBar>
        ) : detail.alert ? (
          <AlertBar tone={detail.alert.tone}>{detail.alert.text}</AlertBar>
        ) : null
      ) : (
        <>
          {notice ? <AlertBar tone={notice.tone}>{notice.text}</AlertBar> : null}
          {detail.alert ? (
            <AlertBar tone={detail.alert.tone}>{detail.alert.text}</AlertBar>
          ) : null}
        </>
      )}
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
        detail.speak.assistant ? (
          <SpeakSteps me />
        ) : (
          <ClawbotStoppedWait
            spare={detail.speak.spare}
            onStatus={onStatus}
          />
        )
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
      {detail.ten ? (
        <>
          <TenAlert
            spare={detail.ten === 'spare'}
            alone={detail.tenAlone}
            word={assistant ? undefined : care.word}
          />
          {assistant ? (
            <p className="hd-text-sub">
              刷新用的话、快满一天的提醒，在微信助理的设置页里改。
            </p>
          ) : null}
        </>
      ) : null}
      {detail.showCare ? (
        <List title="省条数">
          <ListRow
            setting
            icon="refresh"
            title="刷新用的话"
            subtitle={`发「${care.word}」就重新算条数，${
              care.reply === null ? '它不回' : '它回一句'
            }`}
            arrow={online}
            onClick={online ? () => setSheet('word') : undefined}
          />
          <ListRow
            setting
            icon="bell"
            title="几条没回提醒我"
            subtitle={`连着 ${care.ten.at} 条没回，顺带提醒你回一句`}
            end={<span className="hd-text-sub">{care.ten.enabled ? '开' : '关'}</span>}
            arrow={online}
            onClick={online ? () => setSheet('ten') : undefined}
          />
          <ListRow
            setting
            icon="clock"
            title="快满一天提醒我"
            subtitle="约 20 小时没说话，提醒你回一句"
            end={<span className="hd-text-sub">{care.nudge.enabled ? '开' : '关'}</span>}
            arrow={online}
            onClick={online ? () => setSheet('nudge') : undefined}
          />
        </List>
      ) : null}
      {sheet === 'word' ? (
        <WordSheet v={care} close={() => setSheet(null)} save={saveCare} />
      ) : sheet === 'ten' || sheet === 'nudge' ? (
        <NudgeSheet
          ten={sheet === 'ten'}
          v={care}
          close={() => setSheet(null)}
          save={saveCare}
        />
      ) : null}
      {detail.showUnbind ? (
        <>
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
            onCancel={cancelDrop}
            onConfirm={() => {
              void confirmDrop()
            }}
          />
        </>
      ) : null}
    </>
  )
}
