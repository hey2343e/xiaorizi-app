// 填 Server酱 的 SendKey，并马上发一条测试。
import { useEffect, useRef, useState } from 'react'
import type { PushStatus } from '../../../shared/schemas/index.ts'
import { AlertBar } from '../../components/ui/AlertBar'
import { Button } from '../../components/ui/Button'
import { Input } from '../../components/ui/Input'
import { List, ListRow } from '../../components/ui/List'
import { api, ApiError, RequestAbortedError } from '../../lib/api'
import { useBrowserOnline } from '../../lib/useBrowserOnline'
import { GUIDE_STEPS } from './guideSteps'
import { GuideSheet, MessagePreviewSheet } from './PushSheets'
import { CostSection, NumberBadge } from './PushShared'
import { checkSendKey } from './serverchanKey'

interface ServerchanBindPageProps {
  status: PushStatus
  onBound: (
    push: PushStatus,
    result: 'sent' | 'failed' | 'quota',
  ) => void
}

export function ServerchanBindPage({
  status,
  onBound,
}: ServerchanBindPageProps) {
  const online = useBrowserOnline()
  const [key, setKey] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [banner, setBanner] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [guideAt, setGuideAt] = useState(-1)
  const [showPreview, setShowPreview] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)
  const busyRef = useRef(false)
  const abortRef = useRef<AbortController | null>(null)
  const mountedRef = useRef(true)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      abortRef.current?.abort()
    }
  }, [])

  const submit = async (): Promise<void> => {
    if (busyRef.current) return
    const bad = checkSendKey(key)
    if (bad) {
      setError(bad)
      setBanner(null)
      inputRef.current?.focus()
      return
    }
    busyRef.current = true
    setBusy(true)
    setError(null)
    setBanner(null)
    abortRef.current?.abort()
    const controller = new AbortController()
    abortRef.current = controller
    try {
      const response = await api.bindServerchan(key.trim(), {
        signal: controller.signal,
      })
      if (!mountedRef.current || controller.signal.aborted) return
      // 绑好马上从内存里清掉完整 SendKey。
      setKey('')
      onBound(response.push, response.result)
    } catch (failure) {
      if (
        !mountedRef.current ||
        controller.signal.aborted ||
        failure instanceof RequestAbortedError
      ) {
        return
      }
      if (failure instanceof ApiError && failure.status === 400) {
        setError(failure.message)
        inputRef.current?.focus()
      } else if (failure instanceof ApiError && failure.status === 429) {
        setBanner('点得太快了，等一会儿再试')
      } else {
        setBanner('没发出去，过一会儿再试')
      }
    } finally {
      busyRef.current = false
      if (mountedRef.current) setBusy(false)
      if (abortRef.current === controller) abortRef.current = null
    }
  }

  return (
    <>
      {status.assistant !== undefined || status.clawbot.state !== 'none' ? (
        <p className="hd-text-body">
          {status.assistant !== undefined
            ? '绑上它当备用。平时还是用微信助理，发不出去时自动改用它'
            : '绑上它当备用。平时还是用 ClawBot，发不出去时自动改用它'}
        </p>
      ) : null}
      {banner ? <AlertBar>{banner}</AlertBar> : null}
      <CostSection />

      <section className="flex min-w-0 flex-col gap-3">
        <List title="怎么拿 SendKey">
          {GUIDE_STEPS.map((step, index) => (
            <ListRow
              key={step.title}
              setting
              icon={<NumberBadge n={index + 1} />}
              title={step.title}
              subtitle={step.subtitle}
              end={
                step.imageKey ? (
                  <span className="hd-text-sub">看图</span>
                ) : undefined
              }
              arrow={step.imageKey !== undefined}
              onClick={
                step.imageKey ? () => setGuideAt(index) : undefined
              }
            />
          ))}
        </List>
        <p className="hd-text-sub">
          用电脑的，打开 sct.ftqq.com 扫码，后面一样。
        </p>
        <GuideSheet at={guideAt} onChange={setGuideAt} />
      </section>

      <section className="flex min-w-0 flex-col gap-3">
        <h3 className="hd-text-headline">回到这里，粘贴</h3>
        <Input
          ref={inputRef}
          label="SendKey"
          placeholder="SCT 开头的一长串"
          value={key}
          error={error ?? undefined}
          note="它像密码一样，别发给别人。存好以后只显示最后 4 位"
          autoComplete="off"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          disabled={!online}
          onChange={(event) => {
            const next = event.target.value
            setKey(next)
            if (error && checkSendKey(next) === null) setError(null)
          }}
        />
        <Button
          variant="primary"
          block
          disabled={!online}
          loading={busy}
          loadingLabel="正在发"
          onClick={submit}
        >
          绑定，发一条试试
        </Button>
      </section>

      <List>
        <ListRow
          setting
          icon="image"
          title="提醒长什么样"
          subtitle="绑好以后，微信里收到的样子"
          end={<span className="hd-text-sub">预览</span>}
          arrow
          onClick={() => setShowPreview(true)}
        />
      </List>
      <MessagePreviewSheet
        open={showPreview}
        onClose={() => setShowPreview(false)}
      />
    </>
  )
}
