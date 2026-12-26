import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Button } from '../../components/ui/Button'
import { RadioOptions } from '../../components/ui/RadioOptions'
import { useBrowserOnline } from '../../lib/useBrowserOnline'
import type { FestivalForever } from '../../../shared/logic/festival'
import { FESTIVAL_LABELS, FESTIVAL_OPTIONS } from './meta'
import { usePrefs } from '../prefs/prefs-context'
import { useFestival } from './FestivalProvider'

/** 小狗插图等真的启动保护计划才加载，平常日子不下载节日文件夹。 */
function DogArt() {
  const [svg, setSvg] = useState('')
  useEffect(() => {
    let cancelled = false
    import('../../design/assets/holiday/single-dog.svg?raw')
      .then((module) => {
        if (!cancelled) setSvg(module.default)
      })
      .catch(() => {
        if (!cancelled) setSvg('')
      })
    return () => {
      cancelled = true
    }
  }, [])
  return (
    <span
      className="block h-[88px] w-[96px] [&_svg]:block [&_svg]:h-[88px] [&_svg]:w-[96px]"
      aria-hidden="true"
      dangerouslySetInnerHTML={{ __html: svg }}
    />
  )
}

/**
 * 便利贴后面的两个彩蛋（docs/02 第 8.4 节、原型 Egg）：
 * 「我要过 xx 节日一辈子！」和「单身狗保护计划」。
 * 点完以后焦点留在这一块里；断网时按钮不能点。
 */
export function Egg() {
  const { effects, updateEffects } = usePrefs()
  const online = useBrowserOnline()
  const { requestForeverCelebrate } = useFestival()
  const [choosing, setChoosing] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const pendingFocusRef = useRef(false)

  const name =
    effects.festivalForever === 'none'
      ? undefined
      : FESTIVAL_LABELS[effects.festivalForever]

  const pick = (value: FestivalForever): void => {
    updateEffects({
      festivalForever: value,
      ...(value !== 'none' && !effects.festival ? { festival: true } : {}),
    })
    if (value !== 'none') requestForeverCelebrate()
    setChoosing(false)
    pendingFocusRef.current = true
  }

  const protect = (value: boolean): void => {
    updateEffects({ festivalSolo: value })
    pendingFocusRef.current = true
  }

  // 点完以后原来的按钮没了，焦点不能掉到 body 上。
  useLayoutEffect(() => {
    if (!pendingFocusRef.current) return
    pendingFocusRef.current = false
    const root = rootRef.current
    if (!root) return
    if (
      document.activeElement instanceof Node &&
      root.contains(document.activeElement)
    ) {
      return
    }
    const target = root.querySelector<HTMLElement>(
      'button:not([disabled]), [role="radio"]:not([data-disabled])',
    )
    if (target) target.focus({ preventScroll: true })
    else root.focus({ preventScroll: true })
  }, [
    choosing,
    effects.festivalForever,
    effects.festivalSolo,
    effects.festival,
  ])

  return (
    <div
      ref={rootRef}
      tabIndex={-1}
      className={`flex w-full flex-col items-center outline-none ${
        choosing ? 'gap-3' : 'gap-2.5'
      }`}
    >
      {choosing ? (
        <>
          <p className="hd-text-strong">我要过哪个节日一辈子？</p>
          <div className="w-full max-w-[330px]">
            <RadioOptions
              label="我要过哪个节日一辈子"
              value={effects.festivalForever}
              options={FESTIVAL_OPTIONS}
              disabled={!online}
              className="justify-center"
              onValueChange={(value) => pick(value as FestivalForever)}
            />
          </div>
          <Button
            variant="text"
            disabled={!online}
            onClick={() => {
              setChoosing(false)
              pendingFocusRef.current = true
            }}
          >
            算了
          </Button>
        </>
      ) : (
        <>
          {name ? (
            <div
              className="flex flex-col items-center gap-1"
              role="status"
            >
              <p className="hd-text-strong">我要过{name}一辈子！</p>
              <div className="flex gap-2">
                <Button
                  variant="text"
                  disabled={!online}
                  onClick={() => {
                    setChoosing(true)
                    pendingFocusRef.current = true
                  }}
                >
                  换一个
                </Button>
                <Button
                  variant="text"
                  disabled={!online}
                  onClick={() => pick('none')}
                >
                  不过了，恢复正常
                </Button>
              </div>
            </div>
          ) : (
            <Button
              variant="secondary"
              disabled={!online}
              onClick={() => {
                setChoosing(true)
                pendingFocusRef.current = true
              }}
            >
              我要过 xx 节日一辈子！
            </Button>
          )}
          {effects.festivalSolo ? (
            <div
              className="flex flex-col items-center gap-1 text-center"
              role="status"
            >
              <DogArt />
              <p className="hd-text-strong">单身狗保护计划已启动</p>
              <p className="hd-text-sub">情人节和七夕都和平常一样</p>
              <Button
                variant="text"
                disabled={!online}
                onClick={() => protect(false)}
              >
                退出计划
              </Button>
            </div>
          ) : (
            <Button
              variant="secondary"
              disabled={!online}
              onClick={() => protect(true)}
            >
              单身狗保护计划
            </Button>
          )}
        </>
      )}
    </div>
  )
}
