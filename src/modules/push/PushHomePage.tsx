// 「微信推送」外面那一页。两种方式的两行一直在，文字按 8.5 节的表拼。
import { useState } from 'react'
import type { PushStatus } from '../../../shared/schemas/index.ts'
import { AlertBar } from '../../components/ui/AlertBar'
import { Button } from '../../components/ui/Button'
import { List, ListRow } from '../../components/ui/List'
import { useBrowserOnline } from '../../lib/useBrowserOnline'
import { usePrefs } from '../prefs/prefs-context'
import { ClawbotStoppedWait } from './ClawbotStoppedWait'
import { WhereSheet } from './PushSheets'
import { PushRowItem, SpeakSteps, TenAlert } from './PushShared'
import { usePushTest } from './PushTest'
import {
  buildPushCombo,
  mainUnboundNote,
  type PushRowTarget,
} from './pushLogic'

export function PushHomePage({
  status,
  onStatus,
  openRow,
}: {
  status: PushStatus
  onStatus: (push: PushStatus) => void
  openRow: (target: PushRowTarget) => void
}) {
  const online = useBrowserOnline()
  const { notify } = usePrefs()
  const combo = buildPushCombo(status)
  const main = combo.main
  const assistant = status.assistant !== undefined
  const { notice, sending, send } = usePushTest({
    onStatus,
    via: 'auto',
    bothBound: combo.bothBound,
    assistant,
  })
  const [showWhere, setShowWhere] = useState(false)

  const rows = (
    <List>
      <PushRowItem
        row={main.rows.clawbot}
        online={online}
        onOpen={openRow}
      />
      <PushRowItem
        row={main.rows.serverchan}
        online={online}
        onOpen={openRow}
      />
    </List>
  )

  if (main.unbound) {
    return (
      <>
        <p className="hd-text-body">{main.intro}</p>
        {rows}
        <p className="hd-text-sub">{mainUnboundNote()}</p>
        <List>
          <ListRow
            setting
            icon="image"
            title="在微信里长什么样"
            end={<span className="hd-text-sub">预览</span>}
            arrow
            onClick={() => setShowWhere(true)}
          />
        </List>
        <WhereSheet
          open={showWhere}
          onClose={() => setShowWhere(false)}
        />
      </>
    )
  }

  return (
    <>
      {notice ? (
        <AlertBar tone={notice.tone}>{notice.text}</AlertBar>
      ) : main.alert ? (
        <AlertBar tone={main.alert.tone}>{main.alert.text}</AlertBar>
      ) : null}
      {main.speak ? (
        main.speak.assistant ? (
          <SpeakSteps me />
        ) : (
          <ClawbotStoppedWait
            spare={main.speak.spare}
            onStatus={onStatus}
          />
        )
      ) : null}
      {rows}
      {main.action.kind === 'test' ? (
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
          {main.testNote ? (
            <p className="hd-text-sub text-center">{main.testNote}</p>
          ) : null}
        </>
      ) : main.action.kind === 'rebind' ||
        main.action.kind === 'refill' ? (
        <>
          <Button
            variant="primary"
            block
            disabled={!online}
            onClick={() =>
              openRow(main.action.kind === 'rebind' ? 'bind' : 'key')
            }
          >
            {main.action.label}
          </Button>
          <p className="hd-text-sub text-center">{main.actionNote}</p>
        </>
      ) : null}
      {main.ten ? (
        <TenAlert
          spare={main.ten === 'spare'}
          alone={main.tenAlone}
          word={assistant ? undefined : (notify?.clawbot.word ?? '/')}
        />
      ) : null}
    </>
  )
}
