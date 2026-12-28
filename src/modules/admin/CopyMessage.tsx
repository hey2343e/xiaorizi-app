import { useEffect, useRef, useState } from 'react'
import { AlertBar } from '../../components/ui/AlertBar'
import { Button } from '../../components/ui/Button'
import { Icon } from '../../components/ui/Icon'

interface CopyMessageProps {
  text: string
  label: string
  /** 点过复制（不论成功失败）后调用。 */
  onCopied?: () => void
}

/** 复制整段话：成功按钮变成「复制好了，去微信发吧」2.5 秒；复制不了把整段话摆出来。 */
export function CopyMessage({ text, label, onCopied }: CopyMessageProps) {
  const [state, setState] = useState<'idle' | 'ok' | 'no'>('idle')
  const busyRef = useRef(false)

  useEffect(() => {
    if (state !== 'ok') return
    const timer = window.setTimeout(() => setState('idle'), 2500)
    return () => window.clearTimeout(timer)
  }, [state])

  const copy = async (): Promise<void> => {
    if (busyRef.current) return
    busyRef.current = true
    try {
      await navigator.clipboard.writeText(text)
      setState('ok')
    } catch {
      setState('no')
    } finally {
      busyRef.current = false
      onCopied?.()
    }
  }

  return (
    <>
      <Button
        block
        onClick={() => {
          void copy()
        }}
      >
        <Icon name={state === 'ok' ? 'check-small' : 'copy'} />
        {state === 'ok' ? '复制好了，去微信发吧' : label}
      </Button>
      {state === 'no' ? (
        <>
          <AlertBar tone="warning">
            复制不了，请按住下面的字自己复制
          </AlertBar>
          <p className="hd-text-body m-0 select-all whitespace-pre-wrap wrap-anywhere">
            {text}
          </p>
        </>
      ) : null}
    </>
  )
}
