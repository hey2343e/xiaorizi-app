// 补打卡：张数、做完一件事领卡、手机今天校验和设置读取。
// 只使用传入的当前登录用户 id；日志和异常里不输出习惯名字或那件事的名字。
import {
  makeupClaimSchema,
  parseEffects,
  type MakeupCards,
  type MakeupSettings,
} from '../../shared/schemas/index.ts'
import { MAKEUP_TASK_OPEN } from '../../shared/schemas/makeup.ts'
import { isValidDateString } from '../../shared/logic/dateTime.ts'
import { ApiError, ERROR_CODES } from '../errors.ts'
import { nowIso, nowMs } from '../platform/clock.ts'
import { batchRaw, queryRaw, type Database } from '../platform/db.ts'
import { newUuidV7 } from '../platform/id.ts'

export const TODAY_ERROR_MESSAGE = '手机的日期不对，看看时间设置'
export const NO_CARDS_MESSAGE = '没有补打卡了'
export const MAKEUP_NOT_ON_MESSAGE = '这个没有开'
export const MAKEUP_TASK_CLOSED_MESSAGE = '现在先靠坚持打卡送卡'

function invalidInput(message: string): ApiError {
  return new ApiError(400, ERROR_CODES.INVALID_INPUT, message)
}

/**
 * 今天是哪天：手机传来的 today 必须正好是此刻地球上某个地方的今天
 * （世界时减 12 小时到加 14 小时之间的日期）。打卡和领卡共用这一个函数。
 */
export function assertTodayOnEarth(today: string): void {
  const now = nowMs()
  const earliest = new Date(now - 12 * 60 * 60 * 1000)
    .toISOString()
    .slice(0, 10)
  const latest = new Date(now + 14 * 60 * 60 * 1000)
    .toISOString()
    .slice(0, 10)
  if (!isValidDateString(today) || today < earliest || today > latest) {
    throw invalidInput(TODAY_ERROR_MESSAGE)
  }
}

/** 读取当前用户的补打卡设置；从来没存过就是没开。 */
export async function getMakeupSettings(
  db: Database,
  userId: string,
): Promise<MakeupSettings> {
  const rows = await queryRaw<{ effects: string | null }>(
    db,
    `SELECT effects FROM user_prefs WHERE user_id = ?`,
    [userId],
  )
  return parseEffects(rows[0]?.effects ?? null).makeup
}

/** 每次从表里数没用的卡和最近一次做完一件事领卡的日期。 */
export async function getCardsSummary(
  db: Database,
  userId: string,
): Promise<MakeupCards> {
  const rows = await queryRaw<{
    left_count: number | string
    last_claim_date: string | null
  }>(
    db,
    `SELECT
       (SELECT COUNT(*) FROM makeup_cards
         WHERE user_id = ? AND used_date IS NULL) AS left_count,
       (SELECT MAX(earned_date) FROM makeup_cards
         WHERE user_id = ? AND source = 'task') AS last_claim_date`,
    [userId, userId],
  )
  return {
    left: Number(rows[0]?.left_count ?? 0),
    lastClaimDate: rows[0]?.last_claim_date ?? null,
  }
}

/** 做完一件事领一张：开着而且写了那件事才行，一天最多一张，重复领照样成功。 */
export async function claimTaskCard(
  db: Database,
  userId: string,
  rawBody: unknown,
): Promise<{ cards: MakeupCards }> {
  if (!MAKEUP_TASK_OPEN) {
    throw invalidInput(MAKEUP_TASK_CLOSED_MESSAGE)
  }
  const parsed = makeupClaimSchema.safeParse(rawBody)
  if (!parsed.success) {
    const message = parsed.error.issues[0]?.message ?? ''
    throw invalidInput(
      /[\u4e00-\u9fff]/.test(message)
        ? message
        : '请求内容不完整或格式不对',
    )
  }
  assertTodayOnEarth(parsed.data.today)
  const makeup = await getMakeupSettings(db, userId)
  if (!makeup.on || makeup.task === '') {
    throw invalidInput(MAKEUP_NOT_ON_MESSAGE)
  }
  await batchRaw(db, [
    {
      sql: `INSERT OR IGNORE INTO makeup_cards (
          id, user_id, source, earned_date,
          earned_habit_id, used_habit_id, used_date, created_at
        ) VALUES (?, ?, 'task', ?, NULL, NULL, NULL, ?)`,
      params: [newUuidV7(), userId, parsed.data.today, nowIso()],
    },
  ])
  return { cards: await getCardsSummary(db, userId) }
}
