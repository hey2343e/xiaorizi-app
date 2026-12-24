import { useEffect, useId, useRef, useState } from 'react'
import { useNavigate } from 'react-router'
import { AlertBar } from '../../components/ui/AlertBar'
import { Button } from '../../components/ui/Button'
import { Checkbox } from '../../components/ui/Checkbox'
import { Icon } from '../../components/ui/Icon'

export function RecoveryCodesView({
  codes,
  onContinue,
}: {
  codes: string[]
  onContinue?: () => void
}) {
  const navigate = useNavigate()
  const [saved, setSaved] = useState(false)
  const [copyState, setCopyState] = useState<'idle' | 'ok' | 'no'>('idle')
  const titleRef = useRef<HTMLHeadingElement>(null)
  const id = useId()

  useEffect(() => {
    titleRef.current?.focus()
  }, [])

  useEffect(() => {
    if (saved) return
    const handleBeforeUnload = (event: BeforeUnloadEvent): void => {
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', handleBeforeUnload)
    return () => window.removeEventListener('beforeunload', handleBeforeUnload)
  }, [saved])

  const copy = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(codes.join('\n'))
      setCopyState('ok')
    } catch {
      setCopyState('no')
    }
  }

  useEffect(() => {
    if (copyState !== 'ok') return
    const timer = window.setTimeout(() => setCopyState('idle'), 2500)
    return () => window.clearTimeout(timer)
  }, [copyState])

  return (
    <div className="hd-paper min-h-dvh">
      <main className="hd-cover">
        <div className="hd-card hd-form">
          <div>
            <h1
              ref={titleRef}
              tabIndex={-1}
              className="hd-text-title"
              style={{ margin: 0 }}
            >
              存好这 8 个恢复码
            </h1>
            <p className="hd-text-body" style={{ margin: '8px 0 0' }}>
              忘记密码时，用其中一个就能重新设密码。每个只能用一次。
            </p>
          </div>
          <ol className="hd-codes">
            {codes.map((code) => (
              <li key={code}>{code}</li>
            ))}
          </ol>
          <Button variant="secondary" block onClick={copy}>
            {copyState === 'ok' ? (
              <>
                <Icon name="check-small" />
                复制好了
              </>
            ) : (
              <>
                <Icon name="copy" />
                复制全部
              </>
            )}
          </Button>
          {copyState === 'no' ? (
            <AlertBar tone="warning">复制不了，请截图或者抄下来</AlertBar>
          ) : null}
          <AlertBar tone="warning">
            离开这一页就再也看不到了。截图存一份，再抄一份在纸上。
          </AlertBar>
          <div className="grid gap-2.5">
            <label className="hd-agree" htmlFor={id}>
              <Checkbox
                id={id}
                checked={saved}
                onCheckedChange={(value) => setSaved(value === true)}
              />
              我已经存好了
            </label>
            <Button
              block
              disabled={!saved}
              onClick={() => {
                if (onContinue) onContinue()
                else navigate('/', { replace: true })
              }}
            >
              继续
            </Button>
          </div>
        </div>
      </main>
    </div>
  )
}
