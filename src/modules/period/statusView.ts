// 状态卡的显示文字：全部从 periodStatus、predictPeriod、periodStats 的结果来，不另算日期。
import type {
  PeriodPrediction,
  PeriodStats,
  PeriodStatus,
} from '../../../shared/logic/period.ts'
import { monthDayLabel, weekdayLabel } from './periodText'

export type StatusMoreAction = 'still' | 'again' | 'fill'

export interface StatusCardView {
  kind: 'none' | 'askEnded' | 'during' | 'tooLong' | 'before' | 'late'
  title: string
  subtitle: string | null
  primary: 'came' | 'gone' | null
  primaryLabel: string | null
  more: Array<{ action: StatusMoreAction; label: string }>
  warning: { icon: 'alert' | 'info'; text: string } | null
}

export interface StatusViewInput {
  status: PeriodStatus
  prediction: PeriodPrediction | null
  stats: PeriodStats
  today: string
  /** 当天已经按过「还没走」 */
  calmToday: boolean
}

export function buildStatusCard({
  status,
  prediction,
  stats,
  today,
  calmToday,
}: StatusViewInput): StatusCardView {
  let kind: StatusCardView['kind']
  let title: string
  let subtitle: string | null = null
  let primary: StatusCardView['primary']
  let primaryLabel: string | null
  let more: StatusCardView['more'] = []

  if (status.kind === 'none') {
    kind = 'none'
    title = '还没记过'
    subtitle = '来的那天点一下，或者先填上次的'
    primary = 'came'
    primaryLabel = '月经来了'
    more = [{ action: 'fill', label: '填上次的，先预测' }]
  } else if (status.kind === 'tooLong') {
    kind = 'tooLong'
    title = `上次是 ${monthDayLabel(status.lastStart, today)}`
    subtitle = '隔得有点久，先不预测。下次来了记一下，又能接着估'
    primary = 'came'
    primaryLabel = '月经来了'
  } else if (status.kind === 'during') {
    if (status.askEnded && !calmToday) {
      kind = 'askEnded'
      title = `第 ${status.day} 天了，走了吗？`
      subtitle = '日历上先涂到第 10 天'
      primary = 'gone'
      primaryLabel = '月经走了'
      more = [
        { action: 'still', label: '还没走' },
        { action: 'again', label: '又来了' },
      ]
    } else {
      kind = 'during'
      title = `经期第 ${status.day} 天`
      if (status.expectedEnd !== null) {
        if (status.expectedEnd > today) {
          subtitle = `预计 ${monthDayLabel(status.expectedEnd, today)} 结束`
        } else if (status.expectedEnd === today) {
          subtitle = '预计今天结束'
        } else if (prediction?.periodDays != null) {
          subtitle = `平常 ${prediction.periodDays} 天`
        }
      }
      primary = 'gone'
      primaryLabel = '月经走了'
    }
  } else if (status.kind === 'before') {
    kind = 'before'
    title =
      status.days === 0
        ? '预计今天来'
        : `距下次约 ${status.days} 天`
    subtitle =
      status.days === 0
        ? null
        : `预计 ${monthDayLabel(status.nextStart, today)} ${weekdayLabel(status.nextStart)}`
    primary = 'came'
    primaryLabel = '月经来了'
  } else {
    kind = 'late'
    title = `比预计晚了 ${status.days} 天`
    subtitle = `原来预计 ${monthDayLabel(status.nextStart, today)}`
    primary = 'came'
    primaryLabel = '月经来了'
  }

  let warning: StatusCardView['warning'] = null
  if (prediction !== null && status.kind !== 'none' && status.kind !== 'tooLong') {
    if (stats.irregular) {
      warning = { icon: 'alert', text: '周期不规律，预测可能不准确' }
    } else if (prediction.cycleSource === 'filled') {
      warning = {
        icon: 'info',
        text: `先按你填的 ${prediction.cycleDays} 天估，下次来了会更准`,
      }
    } else if (prediction.cycleSource === 'default') {
      warning = { icon: 'info', text: '只记过一次，先按 28 天估' }
    }
  }

  return { kind, title, subtitle, primary, primaryLabel, more, warning }
}
