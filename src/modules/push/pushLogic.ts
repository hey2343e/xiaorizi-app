// 微信推送页面的纯逻辑：把 ClawBot 四种状态 × Server酱 三种状态拼成
// docs/02 第 8.5 节表格里的文字、按钮和提示。组件只负责摆放和发请求。
import type {
  AssistantStatusState,
  ClawbotStatusState,
  PushStatus,
  ServerchanStatusState,
} from '../../../shared/schemas/index.ts'

const TEN_NORMAL_BASE =
  '你回一句，它最多发你约 10 条。发完了，或大约一天没跟它说话，就可能收不到提醒，再回一句才能接着发。记得每天随手回一下'
const TEN_SPARE_BASE =
  '你回一句，它最多发你约 10 条。发完了，或大约一天没跟它说话，就先改用 Server酱 发，再回一句就换回来。记得每天随手回一下'

/** 10 条的提示：word 跟着设置变；微信助理没有「刷新用的话」时传 undefined。 */
export function buildTenText({
  spare,
  alone,
  word,
}: {
  spare: boolean
  alone: boolean
  word?: string
}): string {
  const base = spare ? TEN_SPARE_BASE : TEN_NORMAL_BASE
  const withWord = word ? `${base}，不想聊就发「${word}」` : base
  if (!alone) return withWord
  return word
    ? `${withWord}。建议两种都绑上`
    : `${withWord}，建议两种都绑上`
}

export const TEN_NORMAL = buildTenText({
  spare: false,
  alone: false,
  word: '/',
})
export const TEN_SPARE = buildTenText({ spare: true, alone: false, word: '/' })
export const TEN_NORMAL_ALONE = buildTenText({
  spare: false,
  alone: true,
  word: '/',
})
export const TEN_ASSISTANT_NORMAL = buildTenText({
  spare: false,
  alone: false,
})
export const TEN_ASSISTANT_SPARE = buildTenText({ spare: true, alone: false })
export const TEN_ASSISTANT_NORMAL_ALONE = buildTenText({
  spare: false,
  alone: true,
})

export type PushAlertTone = 'info' | 'warning' | 'error'

export interface PushAlertView {
  tone: PushAlertTone
  text: string
}

export type PushRowTarget = 'bind' | 'claw' | 'key' | 'serverchan'

export interface PushRowView {
  icon: 'send' | 'key'
  title: '微信ClawBot' | '微信助理' | 'Server酱'
  subtitle: string
  /** 副文字用数字样式（绑定日期、SendKey 末 4 位） */
  subtitleNumeric: boolean
  end: string | null
  target: PushRowTarget
}

export interface PushActionView {
  kind: 'test' | 'rebind' | 'refill' | 'none'
  label: string | null
}

export interface PushMainView {
  unbound: boolean
  intro: string | null
  alert: PushAlertView | null
  speak: { spare: boolean; assistant: boolean } | null
  rows: { clawbot: PushRowView; serverchan: PushRowView }
  action: PushActionView
  actionNote: string | null
  ten: 'normal' | 'spare' | null
  tenAlone: boolean
  testNote: string | null
  showPreview: boolean
}

export interface PushClawbotDetailView {
  alert: PushAlertView | null
  speak: { spare: boolean; assistant: boolean } | null
  primaryAction: string | null
  boundTitle: string
  boundSubtitle: string
  boundSubtitleNumeric: boolean
  showSwap: boolean
  swapTitle: string
  swapSubtitle: string
  showTest: boolean
  ten: 'normal' | 'spare' | null
  tenAlone: boolean
  showCare: boolean
  showUnbind: boolean
  unbindText: string
}

export interface PushServerchanDetailView {
  alert: PushAlertView | null
  primaryAction: string | null
  boundTitle: string
  boundSubtitle: string
  boundSubtitleNumeric: boolean
  showSwap: boolean
  swapTitle: string
  swapSubtitle: string
  showTest: boolean
  unbindText: string
}

export interface PushComboView {
  clawbot: ClawbotStatusState
  serverchan: ServerchanStatusState
  bothBound: boolean
  spare: boolean
  main: PushMainView
  clawbotDetail: PushClawbotDetailView
  serverchanDetail: PushServerchanDetailView
  reminderTag: string
}

const MAIN_UNBOUND_INTRO = '先绑一种，提醒会发到你的微信'
const MAIN_UNBOUND_NOTE = '两种都绑更稳：ClawBot 发不出去时，自动改用 Server酱。'
const ACTION_NOTE = '设好的提醒都还在'

export const CLAWBOT_UNBOUND_SUBTITLE =
  '扫码就行。收满约 10 条，或大约一天没跟它说话，就可能收不到，要随手回它一下，才能接着收'
export const CLAWBOT_BOUND_SUBTITLE = '扫码就行。绑上以后平时用它发，发不出去再用 Server酱'
export const SERVERCHAN_UNBOUND_SUBTITLE = '免费每天 5 条，想多发要付费'
export const SERVERCHAN_BOUND_SUBTITLE =
  '绑上它当备用，ClawBot 发不出去时自动改用它。免费每天 5 条'
export const SERVERCHAN_BOUND_SUBTITLE_ASSISTANT =
  '绑上它当备用，微信助理发不出去时自动改用它。免费每天 5 条'

export const UNBIND_ALL_TEXT =
  '提醒就发不到微信了。设好的提醒都还在，重新绑上就能接着发。'
export const UNBIND_CLAWBOT_SPARE_TEXT =
  '以后提醒只用 Server酱 发，免费的每天只有 5 条。设好的提醒都还在。'
export const UNBIND_SERVERCHAN_SPARE_TEXT =
  '以后就没有备用了，ClawBot 发不出去时，会收不到提醒。设好的提醒都还在。'
export const UNBIND_SERVERCHAN_ASSISTANT_SPARE_TEXT =
  '以后就没有备用了，微信助理发不出去时，会收不到提醒。设好的提醒都还在。'
export const ASSISTANT_FAILED_NOTE =
  '去微信助理的设置页，看「最近一次出错」写了什么。'

export function mainUnboundNote(): string {
  return MAIN_UNBOUND_NOTE
}

/** 按北京时间写「12月24日绑的」，不是今年带上年份。 */
export function formatBoundDate(
  boundAt: string | null | undefined,
  now: Date = new Date(),
): string {
  if (!boundAt) return ''
  const date = new Date(boundAt)
  if (Number.isNaN(date.getTime())) return ''
  const partsOf = (value: Date): Record<string, string> => {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: 'Asia/Shanghai',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
    }).formatToParts(value)
    const result: Record<string, string> = {}
    for (const part of parts) {
      if (part.type !== 'literal') result[part.type] = part.value
    }
    return result
  }
  const target = partsOf(date)
  const current = partsOf(now)
  const year = target.year ?? ''
  const month = Number(target.month ?? '1')
  const day = Number(target.day ?? '1')
  const prefix = year === current.year ? '' : `${year}年`
  return `${prefix}${month}月${day}日绑的`
}

export function sendKeyMaskText(last4: string | null | undefined): string {
  return `SendKey 最后 4 位是 ${last4 ?? '****'}`
}

/** 「提醒」页里「微信推送」那一行右边写什么。 */
export function reminderTag(
  status: Pick<PushStatus, 'clawbot' | 'serverchan' | 'assistant'>,
): string {
  const assistant = status.assistant
  const sc = status.serverchan.state
  if (assistant) {
    if (assistant.state === 'failed') {
      return sc === 'ok' ? '先用 Server酱' : '发不出去'
    }
    if (assistant.state === 'ok') {
      return sc === 'broken' ? '备用的要重新填' : '已绑定'
    }
    if (sc === 'ok') return '先用 Server酱'
    return '要说句话'
  }
  const claw = status.clawbot.state
  if (claw === 'none' && sc === 'none') return '还没绑定'
  if (claw === 'ok') {
    return sc === 'broken' ? '备用的要重新填' : '已绑定'
  }
  if (sc === 'ok') {
    return claw === 'none' ? '已绑定' : '先用 Server酱'
  }
  if (claw === 'paused') return '要说句话'
  if (claw === 'broken') return '断开了'
  return '要重新填'
}

function mainAlert(
  claw: ClawbotStatusState,
  sc: ServerchanStatusState,
  assistant: AssistantStatusState | null,
): PushAlertView | null {
  const spare = sc === 'ok'
  if (assistant !== null) {
    if (assistant === 'paused') {
      return spare
        ? {
            tone: 'info',
            text: '微信助理发不出去，先改用 Server酱 发。它收到你的消息，恢复以后会换回来',
          }
        : { tone: 'warning', text: '提醒停了，去跟微信助理说一句就好' }
    }
    if (assistant === 'failed') {
      if (spare) {
        return {
          tone: 'info',
          text: '微信助理出错了，先改用 Server酱 发。它恢复以后会换回来',
        }
      }
      return {
        tone: 'error',
        text:
          sc === 'broken'
            ? '两种都用不了了，提醒发不出去'
            : '微信助理出错了，提醒发不出去',
      }
    }
    if (sc === 'broken') {
      return {
        tone: 'warning',
        text: '提醒照常发，但备用的 Server酱 用不了了',
      }
    }
    return null
  }
  if (claw === 'paused') {
    return spare
      ? {
          tone: 'info',
          text: 'ClawBot 发不出去，先改用 Server酱 发。它收到你的消息，恢复以后会换回来',
        }
      : { tone: 'warning', text: '提醒停了，去微信里说一句就好' }
  }
  if (claw === 'broken') {
    if (spare) {
      return {
        tone: 'info',
        text: 'ClawBot 断开了，先改用 Server酱 发。重新绑好以后会换回来',
      }
    }
    return {
      tone: 'error',
      text:
        sc === 'broken'
          ? '两种都用不了了，提醒发不出去'
          : '微信断开了，提醒发不出去',
    }
  }
  if (sc === 'broken') {
    return claw === 'ok'
      ? { tone: 'warning', text: '提醒照常发，但备用的 Server酱 用不了了' }
      : { tone: 'error', text: 'SendKey 用不了了，提醒发不出去' }
  }
  return null
}

function clawbotRow(
  claw: ClawbotStatusState,
  sc: ServerchanStatusState,
  unboundBoth: boolean,
  boundAt: string | null | undefined,
  now: Date,
  assistant: AssistantStatusState | null,
): PushRowView {
  if (assistant !== null) {
    const both = sc !== 'none'
    const subtitle =
      assistant === 'paused'
        ? '跟它说一句就好'
        : assistant === 'failed'
          ? '去它的设置页看看'
          : both
            ? '平时用它发'
            : '由它代发，不用扫码'
    const end =
      assistant === 'paused'
        ? '停了'
        : assistant === 'failed'
          ? '出错了'
          : '在用'
    return {
      icon: 'send',
      title: '微信助理',
      subtitle,
      subtitleNumeric: false,
      end,
      target: 'claw',
    }
  }
  if (unboundBoth) {
    return {
      icon: 'send',
      title: '微信ClawBot',
      subtitle: CLAWBOT_UNBOUND_SUBTITLE,
      subtitleNumeric: false,
      end: null,
      target: 'bind',
    }
  }
  if (claw === 'none') {
    return {
      icon: 'send',
      title: '微信ClawBot',
      subtitle: CLAWBOT_BOUND_SUBTITLE,
      subtitleNumeric: false,
      end: '没绑',
      target: 'bind',
    }
  }
  const both = sc !== 'none'
  const subtitle =
    claw === 'paused'
      ? '跟它说一句就好'
      : claw === 'broken'
        ? '要重新绑一次'
        : both
          ? '平时用它发'
          : formatBoundDate(boundAt, now)
  const end = claw === 'paused' ? '停了' : claw === 'broken' ? '断开了' : '在用'
  return {
    icon: 'send',
    title: '微信ClawBot',
    subtitle,
    subtitleNumeric: claw === 'ok' && !both,
    end,
    target: 'claw',
  }
}

function serverchanRow(
  claw: ClawbotStatusState,
  sc: ServerchanStatusState,
  unboundBoth: boolean,
  last4: string | null | undefined,
  assistant: AssistantStatusState | null,
): PushRowView {
  if (unboundBoth) {
    return {
      icon: 'key',
      title: 'Server酱',
      subtitle: SERVERCHAN_UNBOUND_SUBTITLE,
      subtitleNumeric: false,
      end: null,
      target: 'key',
    }
  }
  if (sc === 'none') {
    return {
      icon: 'key',
      title: 'Server酱',
      subtitle: assistant
        ? SERVERCHAN_BOUND_SUBTITLE_ASSISTANT
        : SERVERCHAN_BOUND_SUBTITLE,
      subtitleNumeric: false,
      end: '没绑',
      target: 'key',
    }
  }
  const both = assistant !== null || claw !== 'none'
  if (sc === 'broken') {
    return {
      icon: 'key',
      title: 'Server酱',
      subtitle: '要重新填一次 SendKey',
      subtitleNumeric: false,
      end: '用不了了',
      target: 'serverchan',
    }
  }
  return {
    icon: 'key',
    title: 'Server酱',
    subtitle: both
      ? assistant
        ? '微信助理发不出去时，自动改用它'
        : 'ClawBot 发不出去时，自动改用它'
      : sendKeyMaskText(last4),
    subtitleNumeric: !both,
    end: (assistant !== null ? assistant === 'ok' : claw === 'ok')
      ? '备用'
      : '在用',
    target: 'serverchan',
  }
}

/** 一个纯函数拼出 4 × 3（朋友）或 3 × 3（微信助理）所有组合的文字、按钮、提示和解除说明。 */
export function buildPushCombo(
  status: Pick<PushStatus, 'clawbot' | 'serverchan' | 'assistant'>,
  now: Date = new Date(),
): PushComboView {
  const claw = status.clawbot.state
  const sc = status.serverchan.state
  const assistant = status.assistant?.state ?? null
  const isAssistant = assistant !== null
  const bothNone = !isAssistant && claw === 'none' && sc === 'none'
  const bothBound = isAssistant
    ? sc !== 'none'
    : claw !== 'none' && sc !== 'none'
  const spare = sc === 'ok'
  const boundAt = status.clawbot.boundAt
  const last4 = status.serverchan.last4

  let action: PushActionView = { kind: 'none', label: null }
  if (isAssistant) {
    if (assistant === 'ok' && sc === 'broken') {
      action = { kind: 'refill', label: '重新填 SendKey' }
    } else {
      // 微信助理没有查状态的办法，停了、出错了也一直留着「发一条测试」。
      action = { kind: 'test', label: '发一条测试' }
    }
  } else if (claw === 'paused') {
    action = { kind: 'none', label: null }
  } else if (claw === 'broken') {
    action = { kind: 'rebind', label: '重新绑定' }
  } else if (sc === 'broken') {
    action = { kind: 'refill', label: '重新填 SendKey' }
  } else if (!bothNone) {
    action = { kind: 'test', label: '发一条测试' }
  }

  let mainTen: 'normal' | 'spare' | null = null
  if (isAssistant) {
    // 出错了不放 10 条的提示；其它情况（正常、停了）都放。
    mainTen =
      assistant === 'failed' ? null : spare ? 'spare' : 'normal'
  } else if (claw === 'paused') {
    mainTen = spare ? 'spare' : 'normal'
  } else if (claw === 'ok' && sc !== 'broken') {
    mainTen = spare ? 'spare' : 'normal'
  }

  const main: PushMainView = {
    unbound: bothNone,
    intro: bothNone ? MAIN_UNBOUND_INTRO : null,
    alert: bothNone ? null : mainAlert(claw, sc, assistant),
    speak:
      (isAssistant ? assistant === 'paused' : claw === 'paused')
        ? { spare, assistant: isAssistant }
        : null,
    rows: {
      clawbot: clawbotRow(claw, sc, bothNone, boundAt, now, assistant),
      serverchan: serverchanRow(claw, sc, bothNone, last4, assistant),
    },
    action,
    actionNote:
      action.kind === 'rebind' || action.kind === 'refill'
        ? ACTION_NOTE
        : null,
    ten: mainTen,
    tenAlone: sc === 'none',
    testNote:
      isAssistant && assistant === 'failed' ? ASSISTANT_FAILED_NOTE : null,
    showPreview: bothNone,
  }

  const clawUnbindText = spare ? UNBIND_CLAWBOT_SPARE_TEXT : UNBIND_ALL_TEXT
  const clawbotDetail: PushClawbotDetailView = isAssistant
    ? {
        alert:
          assistant === 'paused'
            ? { tone: 'warning', text: '它停了，去微信里说一句就好' }
            : assistant === 'failed'
              ? {
                  tone: 'error',
                  text: '它自己出错了，去它的设置页看「最近一次出错」',
                }
              : null,
        speak:
          assistant === 'paused' ? { spare, assistant: true } : null,
        primaryAction: null,
        boundTitle: '你的提醒由微信助理代发',
        boundSubtitle: '不用扫码。是部署时填好的，在这里改不了',
        boundSubtitleNumeric: false,
        showSwap: false,
        swapTitle: '',
        swapSubtitle: '',
        showTest: true,
        ten:
          assistant === 'failed'
            ? null
            : spare
              ? 'spare'
              : 'normal',
        tenAlone: sc === 'none',
        showCare: false,
        showUnbind: false,
        unbindText: '',
      }
    : {
        alert:
          claw === 'paused'
            ? { tone: 'warning', text: '它停了，去微信里说一句就好' }
            : claw === 'broken'
              ? { tone: 'error', text: '微信断开了，要重新绑一次' }
              : null,
        speak:
          claw === 'paused' ? { spare, assistant: false } : null,
        primaryAction: claw === 'broken' ? '重新绑定' : null,
        boundTitle: '已经绑好微信ClawBot',
        boundSubtitle: formatBoundDate(boundAt, now),
        boundSubtitleNumeric: true,
        showSwap: claw !== 'none' && claw !== 'broken',
        swapTitle: '换一个微信',
        swapSubtitle: '新的绑好了，才会换掉原来的',
        showTest: claw === 'ok',
        ten:
          claw !== 'none' && claw !== 'broken'
            ? spare
              ? 'spare'
              : 'normal'
            : null,
        tenAlone: sc === 'none',
        showCare: claw !== 'none' && claw !== 'broken',
        showUnbind: true,
        unbindText: clawUnbindText,
      }

  const serverchanDetail: PushServerchanDetailView = {
    alert:
      sc === 'broken'
        ? { tone: 'error', text: 'SendKey 用不了了，要重新填一次' }
        : null,
    primaryAction: sc === 'broken' ? '重新填 SendKey' : null,
    boundTitle: '已经绑好 Server酱',
    boundSubtitle: sendKeyMaskText(last4),
    boundSubtitleNumeric: true,
    showSwap: sc !== 'none' && sc !== 'broken',
    swapTitle: '换一个 SendKey',
    swapSubtitle: '新的绑好了，才会换掉原来的',
    showTest: sc === 'ok',
    unbindText: isAssistant
      ? UNBIND_SERVERCHAN_ASSISTANT_SPARE_TEXT
      : claw === 'ok' || claw === 'paused'
        ? UNBIND_SERVERCHAN_SPARE_TEXT
        : UNBIND_ALL_TEXT,
  }

  return {
    clawbot: isAssistant
      ? assistant === 'ok'
        ? 'ok'
        : assistant === 'paused'
          ? 'paused'
          : 'broken'
      : claw,
    serverchan: sc,
    bothBound,
    spare,
    main,
    clawbotDetail,
    serverchanDetail,
    reminderTag: reminderTag(status),
  }
}
