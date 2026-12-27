// 微信推送页面的纯逻辑：把 ClawBot 四种状态 × Server酱 三种状态拼成
// docs/02 第 8.5 节表格里的文字、按钮和提示。组件只负责摆放和发请求。
import type {
  ClawbotStatusState,
  PushStatus,
  ServerchanStatusState,
} from '../../../shared/schemas/index.ts'

export const TEN_NORMAL =
  '你回一句，它最多发你约 10 条。发完了，或大约一天没跟它说话，就可能收不到提醒，再回一句才能接着发。记得每天随手回一下'
export const TEN_SPARE =
  '你回一句，它最多发你约 10 条。发完了，或大约一天没跟它说话，就先改用 Server酱 发，再回一句就换回来。记得每天随手回一下'

export type PushAlertTone = 'info' | 'warning' | 'error'

export interface PushAlertView {
  tone: PushAlertTone
  text: string
}

export type PushRowTarget = 'bind' | 'claw' | 'key' | 'serverchan'

export interface PushRowView {
  icon: 'send' | 'key'
  title: '微信ClawBot' | 'Server酱'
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
  speak: { spare: boolean } | null
  rows: { clawbot: PushRowView; serverchan: PushRowView }
  action: PushActionView
  actionNote: string | null
  ten: 'normal' | 'spare' | null
  showPreview: boolean
}

export interface PushClawbotDetailView {
  alert: PushAlertView | null
  speak: { spare: boolean } | null
  primaryAction: string | null
  boundTitle: string
  boundSubtitle: string
  boundSubtitleNumeric: boolean
  showSwap: boolean
  swapTitle: string
  swapSubtitle: string
  showTest: boolean
  ten: 'normal' | 'spare' | null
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

export const UNBIND_ALL_TEXT =
  '提醒就发不到微信了。设好的提醒都还在，重新绑上就能接着发。'
export const UNBIND_CLAWBOT_SPARE_TEXT =
  '以后提醒只用 Server酱 发，免费的每天只有 5 条。设好的提醒都还在。'
export const UNBIND_SERVERCHAN_SPARE_TEXT =
  '以后就没有备用了，ClawBot 发不出去时，会收不到提醒。设好的提醒都还在。'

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
  status: Pick<PushStatus, 'clawbot' | 'serverchan'>,
): string {
  const claw = status.clawbot.state
  const sc = status.serverchan.state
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
): PushAlertView | null {
  const spare = sc === 'ok'
  if (claw === 'paused') {
    return spare
      ? {
          tone: 'info',
          text: 'ClawBot 停了，提醒先用 Server酱 发，免费的每天只有 5 条。去跟 ClawBot 说一句，就会换回来',
        }
      : { tone: 'warning', text: '提醒停了，去微信里说一句就好' }
  }
  if (claw === 'broken') {
    if (spare) {
      return {
        tone: 'info',
        text: 'ClawBot 断开了，提醒先用 Server酱 发，免费的每天只有 5 条。重新绑好，就会换回来',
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
): PushRowView {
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
      subtitle: SERVERCHAN_BOUND_SUBTITLE,
      subtitleNumeric: false,
      end: '没绑',
      target: 'key',
    }
  }
  const both = claw !== 'none'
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
      ? 'ClawBot 发不出去时，自动改用它'
      : sendKeyMaskText(last4),
    subtitleNumeric: !both,
    end: claw === 'ok' ? '备用' : '在用',
    target: 'serverchan',
  }
}

/** 一个纯函数拼出 4 × 3 所有组合的文字、按钮、提示和解除说明。 */
export function buildPushCombo(
  status: Pick<PushStatus, 'clawbot' | 'serverchan'>,
  now: Date = new Date(),
): PushComboView {
  const claw = status.clawbot.state
  const sc = status.serverchan.state
  const bothNone = claw === 'none' && sc === 'none'
  const bothBound = claw !== 'none' && sc !== 'none'
  const spare = sc === 'ok'
  const boundAt = status.clawbot.boundAt
  const last4 = status.serverchan.last4

  let action: PushActionView = { kind: 'none', label: null }
  if (claw === 'paused') {
    action = { kind: 'none', label: null }
  } else if (claw === 'broken') {
    action = { kind: 'rebind', label: '重新绑定' }
  } else if (sc === 'broken') {
    action = { kind: 'refill', label: '重新填 SendKey' }
  } else if (!bothNone) {
    action = { kind: 'test', label: '发一条测试' }
  }

  let mainTen: 'normal' | 'spare' | null = null
  if (claw === 'paused') {
    mainTen = spare ? 'spare' : 'normal'
  } else if (claw === 'ok' && sc !== 'broken') {
    mainTen = spare ? 'spare' : 'normal'
  }

  const main: PushMainView = {
    unbound: bothNone,
    intro: bothNone ? MAIN_UNBOUND_INTRO : null,
    alert: bothNone ? null : mainAlert(claw, sc),
    speak: claw === 'paused' ? { spare } : null,
    rows: {
      clawbot: clawbotRow(claw, sc, bothNone, boundAt, now),
      serverchan: serverchanRow(claw, sc, bothNone, last4),
    },
    action,
    actionNote:
      action.kind === 'rebind' || action.kind === 'refill'
        ? ACTION_NOTE
        : null,
    ten: mainTen,
    showPreview: bothNone,
  }

  const clawUnbindText = spare ? UNBIND_CLAWBOT_SPARE_TEXT : UNBIND_ALL_TEXT
  const clawbotDetail: PushClawbotDetailView = {
    alert:
      claw === 'paused'
        ? { tone: 'warning', text: '它停了，去微信里说一句就好' }
        : claw === 'broken'
          ? { tone: 'error', text: '微信断开了，要重新绑一次' }
          : null,
    speak: claw === 'paused' ? { spare } : null,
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
    unbindText:
      claw === 'ok' || claw === 'paused'
        ? UNBIND_SERVERCHAN_SPARE_TEXT
        : UNBIND_ALL_TEXT,
  }

  return {
    clawbot: claw,
    serverchan: sc,
    bothBound,
    spare,
    main,
    clawbotDetail,
    serverchanDetail,
    reminderTag: reminderTag(status),
  }
}
