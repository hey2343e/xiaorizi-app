// 「省条数」的两个底部弹窗：刷新用的话、几种没回/快满一天提醒。
// 自己写的那几块和「消息提醒」共用 NotifyWriteShared。
import { useRef, useState } from 'react'
import type { NotifyClawbot } from '../../../shared/schemas/index.ts'
import {
  CLAWBOT_DEFAULT_REPLY,
  CLAWBOT_NUDGE_DEFAULT_TEXT,
  CLAWBOT_REPLY_MAX_LENGTH,
  CLAWBOT_TEN_AT_VALUES,
  CLAWBOT_TEN_DEFAULT_TEXT,
  CLAWBOT_TEN_NEAR_TEXT,
  CLAWBOT_TEXT_MAX_LENGTH,
  CLAWBOT_WORD_MAX_LENGTH,
  renderClawbotNudgeText,
  renderClawbotTenText,
  validateClawbotCareText,
  validateClawbotReply,
  validateClawbotWord,
  type ClawbotTenAt,
} from '../../../shared/logic/clawbotCare.ts'
import { NOTIFY_BANNED_MESSAGE, findBannedWord } from '../../../shared/logic/notifyText.ts'
import { BottomSheet } from '../../components/ui/BottomSheet'
import { Button } from '../../components/ui/Button'
import { Input } from '../../components/ui/Input'
import { ListRow } from '../../components/ui/List'
import { RadioOptions } from '../../components/ui/RadioOptions'
import { Switch } from '../../components/ui/Switch'
import {
  NotifyWriteChips,
  NotifyWriteTextarea,
  WechatPreviewCard,
  insertWriteToken,
  useCaretTarget,
  usePendingCaret,
} from '../settings/NotifyWriteShared'

function inputError(
  raw: string,
  validate: (value: string) => string | null,
  tried: boolean,
): string | undefined {
  const trimmed = raw.trim()
  if (!trimmed) return tried ? '写一句，不能空着' : undefined
  return validate(raw) ?? undefined
}

function SheetFoot({ close, ok }: { close: () => void; ok: () => void }) {
  return (
    <>
      <Button variant="secondary" block onClick={close}>
        取消
      </Button>
      <Button variant="primary" block onClick={ok}>
        确定
      </Button>
    </>
  )
}

export function WordSheet({
  v,
  close,
  save,
}: {
  v: NotifyClawbot
  close: () => void
  save: (next: NotifyClawbot) => void
}) {
  const [word, setWord] = useState(v.word)
  const [say, setSay] = useState(v.reply !== null)
  const [reply, setReply] = useState(v.reply ?? CLAWBOT_DEFAULT_REPLY)
  const [tried, setTried] = useState(false)
  // 换成真内容以后再拦一遍：新的话配原来的提醒文字也不能拼出拦词。
  const crossBanned = (() => {
    const trimmed = word.trim()
    if (!trimmed) return false
    const ten = renderClawbotTenText(v.ten.text, trimmed, v.ten.at)
    const nudge = renderClawbotNudgeText(v.nudge.text, trimmed)
    return Boolean(findBannedWord(ten) || findBannedWord(nudge))
  })()
  const e1 =
    inputError(word, validateClawbotWord, tried) ??
    (crossBanned ? NOTIFY_BANNED_MESSAGE : undefined)
  const e2 = say
    ? inputError(reply, validateClawbotReply, tried)
    : undefined
  const ok = (): void => {
    setTried(true)
    if (e1 || e2 || !word.trim() || (say && !reply.trim())) return
    save({
      ...v,
      word: word.trim(),
      reply: say ? reply.trim() : null,
    })
  }
  return (
    <BottomSheet
      open
      onOpenChange={(open) => {
        if (!open) close()
      }}
      title="刷新用的话"
      footer={<SheetFoot close={close} ok={ok} />}
    >
      <div className="flex min-w-0 flex-col gap-4">
        <p className="hd-text-body">
          跟 ClawBot 说什么都能重新算条数。不想聊，就发这句。
        </p>
        <Input
          label="发这句"
          maxLength={CLAWBOT_WORD_MAX_LENGTH}
          value={word}
          error={e1}
          note="要一字不差。可以换成顺手的，比如「在」"
          autoComplete="off"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          onChange={(event) => setWord(event.target.value.replace(/[\r\n]+/g, ''))}
        />
        <div className="flex min-w-0 flex-col gap-2">
          <p className="hd-text-strong">它收到以后</p>
          <RadioOptions
            label="它收到以后"
            value={say ? 'say' : 'no'}
            onValueChange={(value) => setSay(value === 'say')}
            options={[
              { value: 'no', label: '不回' },
              { value: 'say', label: '回一句' },
            ]}
          />
          <p className="hd-text-sub">
            {say ? '回的这句也算 1 条' : '不占条数'}
          </p>
        </div>
        {say ? (
          <>
            <Input
              label="回什么"
              maxLength={CLAWBOT_REPLY_MAX_LENGTH}
              value={reply}
              error={e2}
              autoComplete="off"
              onChange={(event) =>
                setReply(event.target.value.replace(/[\r\n]+/g, ''))
              }
            />
            <WechatPreviewCard>
              {reply.trim() || CLAWBOT_DEFAULT_REPLY}
            </WechatPreviewCard>
          </>
        ) : null}
      </div>
    </BottomSheet>
  )
}

export function NudgeSheet({
  v,
  ten,
  close,
  save,
}: {
  v: NotifyClawbot
  ten: boolean
  close: () => void
  save: (next: NotifyClawbot) => void
}) {
  const def = ten ? CLAWBOT_TEN_DEFAULT_TEXT : CLAWBOT_NUDGE_DEFAULT_TEXT
  const [on, setOn] = useState(ten ? v.ten.enabled : v.nudge.enabled)
  const [at, setAt] = useState<ClawbotTenAt>(v.ten.at)
  const [text, setText] = useState((ten ? v.ten.text : v.nudge.text) || def)
  const box = useRef<HTMLTextAreaElement>(null)
  const pendingCaretRef = useCaretTarget()
  usePendingCaret(box, pendingCaretRef, text)
  const real = ten
    ? renderClawbotTenText(text, v.word, at)
    : renderClawbotNudgeText(text, v.word)
  const rawError = validateClawbotCareText(text)
  const renderedError = findBannedWord(real) ? NOTIFY_BANNED_MESSAGE : null
  const err = rawError ?? renderedError ?? undefined

  const tokens = (ten ? ['几条', '刷新用的话'] : ['刷新用的话']).map(
    (field) => `{${field}}`,
  )
  const add = (key: string): void => {
    const element = box.current
    if (!element) return
    const start = element.selectionStart ?? text.length
    const end = element.selectionEnd ?? start
    const result = insertWriteToken(
      text,
      start,
      end,
      `{${key}}`,
      CLAWBOT_TEXT_MAX_LENGTH,
      undefined,
      tokens,
    )
    if (!result) {
      element.focus()
      return
    }
    pendingCaretRef.current = result.caret
    setText(result.value)
  }

  const ok = (): void => {
    if (on && err) return
    const original = ten ? v.ten.text : v.nudge.text
    const trimmed = text.trim()
    // 关着的时候不带输入框里没通过的字，用打开弹窗时原来的那句。
    const saved = on ? (trimmed === def ? '' : trimmed) : (original ?? '')
    if (ten) {
      save({
        ...v,
        ten: {
          enabled: on,
          at,
          ...(saved ? { text: saved } : {}),
        },
      })
    } else {
      save({
        ...v,
        nudge: {
          enabled: on,
          ...(saved ? { text: saved } : {}),
        },
      })
    }
  }

  return (
    <BottomSheet
      open
      onOpenChange={(open) => {
        if (!open) close()
      }}
      title={ten ? '几条没回提醒我' : '快满一天提醒我'}
      footer={<SheetFoot close={close} ok={ok} />}
    >
      <div className="flex min-w-0 flex-col gap-4">
        <ListRow
          title="提醒我"
          control={
            <Switch aria-label="提醒我" checked={on} onCheckedChange={setOn} />
          }
        />
        {on ? (
          <>
            {ten ? (
              <div className="flex min-w-0 flex-col gap-2">
                <p className="hd-text-strong">连着几条没回</p>
                <RadioOptions
                  label="连着几条没回"
                  value={String(at)}
                  onValueChange={(value) => {
                    const next = Number(value)
                    if (
                      (CLAWBOT_TEN_AT_VALUES as readonly number[]).includes(next)
                    ) {
                      setAt(next as ClawbotTenAt)
                    }
                  }}
                  options={CLAWBOT_TEN_AT_VALUES.map((n) => ({
                    value: String(n),
                    label: `${n} 条`,
                  }))}
                />
                <p className="hd-text-sub">
                  {`${CLAWBOT_TEN_NEAR_TEXT[at]}。这句跟在那条提醒后面，不多占条数。你回了，就重新数。`}
                </p>
              </div>
            ) : (
              <p className="hd-text-sub">
                约 20 小时没跟 ClawBot 说话，就提醒一次，也算 1 条。你不回，它就不再催。晚上 11 点到早上 8 点不发，会提前到 11 点以前，按你手机的时间算。
              </p>
            )}
            <NotifyWriteTextarea
              textareaRef={box}
              label="提醒的话"
              id="nudge"
              value={text}
              placeholder={def}
              maxLength={CLAWBOT_TEXT_MAX_LENGTH}
              tokens={tokens}
              error={err}
              note="大括号里的会自动换成真的内容"
              onChange={setText}
            />
            <NotifyWriteChips
              fields={ten ? ['几条', '刷新用的话'] : ['刷新用的话']}
              value={text}
              defaultText={def}
              onInsert={add}
              onReset={() => {
                pendingCaretRef.current = def.length
                setText(def)
              }}
              groupLabel="插入会变的内容"
            />
            <WechatPreviewCard>
              {ten ? (
                <>
                  ⏰ 15 分钟后：开组会
                  <br />
                  {real}
                </>
              ) : (
                real
              )}
            </WechatPreviewCard>
          </>
        ) : null}
      </div>
    </BottomSheet>
  )
}
