// 两个预览弹窗和「怎么拿 SendKey」的看图教程。截图只在弹窗打开后才加载。
import { useEffect, useRef, useState } from 'react'
import { BottomSheet } from '../../components/ui/BottomSheet'
import { Button } from '../../components/ui/Button'
import { List, ListRow } from '../../components/ui/List'
import { Skeleton } from '../../components/ui/Skeleton'
import { NumberBadge } from './PushShared'
import { GUIDE_STEPS } from './guideSteps'
import type { GuideImageKey } from './guideSteps'

const GUIDE_IMAGE_LOADERS: Record<GuideImageKey, () => Promise<string>> = {
  sendkey1: () =>
    import('../../design/assets/push/sendkey-1.webp').then(
      (module) => module.default,
    ),
  sendkey2: () =>
    import('../../design/assets/push/sendkey-2.webp').then(
      (module) => module.default,
    ),
  sendkey3: () =>
    import('../../design/assets/push/sendkey-3.webp').then(
      (module) => module.default,
    ),
  sendkey4: () =>
    import('../../design/assets/push/sendkey-4.webp').then(
      (module) => module.default,
    ),
  sendkey5: () =>
    import('../../design/assets/push/sendkey-5.webp').then(
      (module) => module.default,
    ),
  sendkey6: () =>
    import('../../design/assets/push/sendkey-6.webp').then(
      (module) => module.default,
    ),
}

const WECHAT_LIST_LOADER = (): Promise<string> =>
  import('../../design/assets/push/wechat-list.webp').then(
    (module) => module.default,
  )
const MESSAGE_CARD_LOADER = (): Promise<string> =>
  import('../../design/assets/push/serverchan-card.webp').then(
    (module) => module.default,
  )
const MESSAGE_DETAIL_LOADER = (): Promise<string> =>
  import('../../design/assets/push/serverchan-detail.webp').then(
    (module) => module.default,
  )

function useImageUrl(
  enabled: boolean,
  loader: (() => Promise<string>) | null,
): string | null {
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    if (!enabled || loader === null) return
    let cancelled = false
    setUrl(null)
    loader()
      .then((value) => {
        if (!cancelled) setUrl(value)
      })
      .catch(() => {
        // 加载失败时先什么都不放，不挡住别的操作。
      })
    return () => {
      cancelled = true
    }
  }, [enabled, loader])
  return enabled ? url : null
}

const GUIDE_PICS = GUIDE_STEPS.filter(
  (step) => step.imageKey !== undefined,
).length

export function GuideSheet({
  at,
  onChange,
}: {
  at: number
  onChange: (step: number) => void
}) {
  const bodyRef = useRef<HTMLDivElement>(null)
  const step = at >= 0 ? GUIDE_STEPS[at] : undefined
  const last = at === GUIDE_PICS - 1
  const loader = step?.imageKey
    ? GUIDE_IMAGE_LOADERS[step.imageKey]
    : null
  const imageUrl = useImageUrl(at >= 0, loader)

  useEffect(() => {
    if (at < 0) return
    const scroller = bodyRef.current?.closest<HTMLElement>('.hd-sheet__body')
    if (scroller) scroller.scrollTop = 0
  }, [at])

  return (
    <BottomSheet
      open={at >= 0}
      onOpenChange={(open) => {
        if (!open) onChange(-1)
      }}
      title={`第 ${at + 1} 步，共 ${GUIDE_STEPS.length} 步`}
      footer={
        <>
          <Button
            variant="secondary"
            block
            disabled={at === 0}
            onClick={() => onChange(at - 1)}
          >
            上一步
          </Button>
          <Button
            variant="primary"
            block
            onClick={() => onChange(last ? -1 : at + 1)}
          >
            {last ? '看好了' : '下一步'}
          </Button>
        </>
      }
    >
      {step && step.box ? (
        <div ref={bodyRef} className="flex flex-col gap-3">
          <div>
            <p className="hd-text-strong">{step.title}</p>
            <p className="hd-text-sub">{step.subtitle}</p>
          </div>
          {imageUrl ? (
            <div className="hd-shot">
              <div className="hd-shot__pic" data-fit>
                <img
                  src={imageUrl}
                  alt={step.alt ?? ''}
                  width={840}
                  height={1867}
                />
                <i
                  data-paper="light"
                  style={{
                    left: `${step.box[0]}%`,
                    top: `${step.box[1]}%`,
                    right: 'auto',
                    width: `${step.box[2]}%`,
                    height: `${step.box[3]}%`,
                  }}
                />
              </div>
            </div>
          ) : (
            <Skeleton rows={2} label="正在加载" />
          )}
        </div>
      ) : null}
    </BottomSheet>
  )
}

export function WhereSheet({
  open,
  onClose,
}: {
  open: boolean
  onClose: () => void
}) {
  const imageUrl = useImageUrl(open, WECHAT_LIST_LOADER)
  return (
    <BottomSheet
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
      title="在微信里长这样"
      footer={
        <Button variant="primary" block onClick={onClose}>
          看好了
        </Button>
      }
    >
      {open ? (
        imageUrl ? (
          <div className="flex flex-col gap-4">
          <List>
            <ListRow
              setting
              icon={<NumberBadge n={1} />}
              title="微信ClawBot"
              subtitle="像一个聊天的人。头像和名字可以自己改，图里是改过的"
            />
            <ListRow
              setting
              icon={<NumberBadge n={2} />}
              title="Server酱"
              subtitle="收在「服务号」里，写着「方糖Connect」"
            />
          </List>
          <figure className="hd-shot">
            <div className="hd-shot__pic">
              <img
                src={imageUrl}
                alt="微信聊天列表的截图。圈 1 是 ClawBot，像一个普通聊天，名字后面有 AI 标记。圈 2 是「服务号」，下面写着「方糖Connect：设备通知」。别的聊天都打了码"
                width={840}
                height={1867}
              />
              <i data-paper="light" style={{ top: '25.9%', height: '8.8%' }}>
                <b>1</b>
              </i>
              <i data-paper="light" style={{ top: '52.9%', height: '8.8%' }}>
                <b>2</b>
              </i>
            </div>
          </figure>
          </div>
        ) : (
          <Skeleton rows={2} label="正在加载" />
        )
      ) : null}
    </BottomSheet>
  )
}

export function MessagePreviewSheet({
  open,
  onClose,
}: {
  open: boolean
  onClose: () => void
}) {
  const cardUrl = useImageUrl(open, MESSAGE_CARD_LOADER)
  const detailUrl = useImageUrl(open, MESSAGE_DETAIL_LOADER)
  return (
    <BottomSheet
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
      title="提醒长什么样，往下滑有 2 张"
      footer={
        <Button variant="primary" block onClick={onClose}>
          看好了
        </Button>
      }
    >
      {open ? (
        cardUrl && detailUrl ? (
          <div className="flex flex-col gap-6">
          <figure className="hd-shot">
            <figcaption className="hd-text-strong">
              微信里收到的，看最下面那张卡片
            </figcaption>
            <img
              src={cardUrl}
              alt="微信「方糖Connect」的截图。上面一条是「登录已确认」，下面一张「设备通知」卡片就是提醒，写着「小日子：今天有 3 件事」"
              width={840}
              height={1867}
            />
          </figure>
          <figure className="hd-shot">
            <figcaption className="hd-text-strong">
              点「查看详情」，看到全文
            </figcaption>
            <img
              src={detailUrl}
              alt="点开以后的截图。标题是「小日子：今天有 3 件事」，下面列着 09:00 买菜、14:00 取快递、20:00 倒垃圾"
              width={840}
              height={1867}
            />
          </figure>
          </div>
        ) : (
          <Skeleton rows={2} label="正在加载" />
        )
      ) : null}
    </BottomSheet>
  )
}
