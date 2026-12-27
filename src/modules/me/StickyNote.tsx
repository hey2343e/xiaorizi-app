import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { attachStickyNote } from '../../design/assets/stickyNote'
import { Button } from '../../components/ui/Button'
import { Icon } from '../../components/ui/Icon'

/**
 * 设置便利贴（docs/02 第 8.2 节、assets/README.md）：
 * 卷角、影子、胶带、拨动按钮都由 attachStickyNote 加进 .hd-note，
 * 卸载时必须调用它返回的清理函数。
 */
export function StickyNote({
  flat,
  children,
  behind,
}: {
  flat: boolean
  children: ReactNode
  /** 掉下来以后、隐藏入口上面的彩蛋（便利贴后面的两个彩蛋） */
  behind?: ReactNode
}) {
  // off：掉下来以后，露出来的那一块要多高（等于便利贴高度）
  const [off, setOff] = useState(0)
  const [again, setAgain] = useState(false)
  const noteRef = useRef<HTMLDivElement>(null)
  const foundRef = useRef<HTMLHeadingElement>(null)
  const titleRef = useRef<HTMLHeadingElement>(null)
  const focusTitleRef = useRef(false)

  useLayoutEffect(() => {
    if (off || !noteRef.current) return
    return attachStickyNote(noteRef.current, { onFall: setOff })
  }, [off])

  // 掉下来以后焦点放到「被你发现了」。
  useEffect(() => {
    if (off) foundRef.current?.focus({ preventScroll: true })
  }, [off])

  // 贴回去以后焦点不能丢，移到便利贴的标题「设置」。
  useEffect(() => {
    if (off !== 0 || !focusTitleRef.current || !noteRef.current) return
    focusTitleRef.current = false
    titleRef.current?.focus({ preventScroll: true })
  }, [off, again])

  const stickBack = (): void => {
    focusTitleRef.current = true
    setAgain(true)
    setOff(0)
  }

  return (
    <div className="hd-stick" data-off={off ? '' : undefined}>
      <div
        className="hd-behind"
        inert={!off}
        style={off ? { minHeight: off } : undefined}
      >
        {off ? (
          <>
            <Icon name="sun-doodle" className="hd-empty__art" />
            <h3
              ref={foundRef}
              tabIndex={-1}
              className="hd-text-title outline-none"
            >
              被你发现了
            </h3>
            {behind}
            <Button variant="secondary" disabled>
              开发者模式（先留着）
            </Button>
            <Button variant="text" onClick={stickBack}>
              把便利贴贴回去
            </Button>
          </>
        ) : (
          <Icon name="sun-doodle" className="hd-behind__peek" />
        )}
      </div>
      {off ? null : (
        <div
          className="hd-note"
          ref={noteRef}
          data-again={again || undefined}
          data-flat={flat ? '' : undefined}
        >
          <div className="hd-note__body">
            <h3
              ref={titleRef}
              tabIndex={-1}
              className="hd-note__title hd-text-headline outline-none"
            >
              设置
              <svg
                viewBox="0 0 60 6"
                preserveAspectRatio="none"
                aria-hidden="true"
              >
                <path d="M1 3.500C14 1 24 5 36 3S52 2 59 3.500" />
              </svg>
            </h3>
            {children}
          </div>
        </div>
      )}
    </div>
  )
}
