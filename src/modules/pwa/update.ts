// 新版本提示的纯规则，方便单元测试直接写死期待值。

/** 页面一直开着时，离上次检查超过 30 分钟才再查一次。 */
export const UPDATE_CHECK_INTERVAL_MS = 30 * 60 * 1000

export function shouldCheckForUpdate(
  lastCheckedAt: number,
  now: number,
): boolean {
  return now - lastCheckedAt >= UPDATE_CHECK_INTERVAL_MS
}

export interface PromptBlockers {
  dialogOpen: boolean
  editableFocused: boolean
  dragging: boolean
  moving: boolean
  otherToastVisible: boolean
}

/** 弹窗、正在填写、正在拖动、正在翻页、撤销提示在显示时，新版本提示先等着。 */
export function isUpdatePromptBlocked(blockers: PromptBlockers): boolean {
  return (
    blockers.dialogOpen ||
    blockers.editableFocused ||
    blockers.dragging ||
    blockers.moving ||
    blockers.otherToastVisible
  )
}
