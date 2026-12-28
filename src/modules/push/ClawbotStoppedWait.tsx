// ClawBot 停了时的两步和等待提示；放上去就开始每 5 秒收一次消息。
import { AlertBar } from '../../components/ui/AlertBar'
import type { PushStatus } from '../../../shared/schemas/index.ts'
import { SpeakSteps, Waiting } from './PushShared'
import { useBrowserOnline } from '../../lib/useBrowserOnline'
import { useClawbotStoppedPolling } from './usePushRuntime'

export function ClawbotStoppedWait({
  spare,
  onStatus,
}: {
  spare: boolean
  onStatus: (push: PushStatus) => void
}) {
  const online = useBrowserOnline()
  const { failed, retry } = useClawbotStoppedPolling({
    enabled: true,
    onStatus,
  })

  return (
    <>
      <SpeakSteps spare={spare} />
      {failed ? (
        <AlertBar tone="error" dismissLabel="重试" onDismiss={retry}>
          没连上，点重试接着来
        </AlertBar>
      ) : online ? (
        <Waiting>说完以后，这里会自己变</Waiting>
      ) : null}
    </>
  )
}
