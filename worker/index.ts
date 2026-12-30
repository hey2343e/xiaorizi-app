import { Hono } from 'hono'
import type { ContentfulStatusCode } from 'hono/utils/http-status'
import { ApiError, ERROR_CODES } from './errors.ts'
import {
  adminOnly,
  auth,
  noStore,
  pepperGuard,
  security,
} from './middleware.ts'
import type { AppVariables } from './middleware.ts'
import { isDbHealthy } from './platform/db.ts'
import {
  changePasswordHandler,
  loginHandler,
  logoutHandler,
  meHandler,
  recoverHandler,
  registerHandler,
  recoveryCodesStatusHandler,
  regenerateRecoveryCodesHandler,
} from './routes/auth.ts'
import {
  createInviteHandler,
  listPeopleHandler,
  resetPasswordHandler,
  revokeInviteHandler,
} from './routes/admin.ts'
import {
  dismissAlertHandler,
  listAlertsHandler,
} from './routes/alerts.ts'
import { setup, setupStatus } from './routes/setup.ts'
import { getPrefsHandler, patchPrefsHandler } from './routes/prefs.ts'
import {
  createCategoryHandler,
  deleteCategoryHandler,
  listCategoriesHandler,
  updateCategoryHandler,
} from './routes/categories.ts'
import {
  claimTaskCardHandler,
  createHabitHandler,
  deleteHabitHandler,
  listHabitsHandler,
  reorderHabitsHandler,
  restoreHabitHandler,
  setHabitCheckinHandler,
  updateHabitHandler,
} from './routes/habits.ts'
import {
  createEventHandler,
  deleteEventHandler,
  getEventHandler,
  listEventsHandler,
  restoreEventHandler,
  setEventCompletionHandler,
  updateEventHandler,
} from './routes/events.ts'
import {
  createCycleHandler,
  createSymptomHandler,
  deleteCycleHandler,
  deleteSymptomHandler,
  listPeriodHandler,
  listPeriodLogsHandler,
  restoreCycleHandler,
  restoreSymptomHandler,
  updateCycleHandler,
  updatePeriodLogHandler,
} from './routes/period.ts'
import {
  bindServerchanHandler,
  checkClawbotHandler,
  deleteClawbotHandler,
  deleteServerchanHandler,
  getPushHandler,
  helloClawbotHandler,
  pollClawbotHandler,
  sendTestHandler,
  startClawbotQrHandler,
} from './routes/push.ts'

const app = new Hono<{ Bindings: Env; Variables: AppVariables }>()

// 中间件顺序：no-store → pepper 守卫 → 安全（体积/Origin/内容类型）→ 鉴权。
app.use('/api/*', noStore)
app.use('/api/*', pepperGuard)
app.use('/api/*', security)
app.use('/api/*', auth)
app.use('/api/admin/*', adminOnly)

app.on(['GET', 'HEAD'], '/api/health', async (c) => {
  const dbOk = await isDbHealthy(c.env)
  if (!dbOk) {
    return c.json({ ok: false }, 503)
  }
  return c.json({ ok: true, db: 'ok' })
})

app.get('/api/setup/status', setupStatus)
app.post('/api/setup', setup)
app.post('/api/auth/login', loginHandler)
app.post('/api/auth/logout', logoutHandler)
app.post('/api/auth/recover', recoverHandler)
app.post('/api/auth/register', registerHandler)
app.post('/api/auth/password', changePasswordHandler)
app.get('/api/auth/recovery-codes', recoveryCodesStatusHandler)
app.post('/api/auth/recovery-codes', regenerateRecoveryCodesHandler)
app.get('/api/auth/me', meHandler)
app.get('/api/prefs', getPrefsHandler)
app.patch('/api/prefs', patchPrefsHandler)
app.get('/api/categories', listCategoriesHandler)
app.post('/api/categories', createCategoryHandler)
app.patch('/api/categories/:id', updateCategoryHandler)
app.delete('/api/categories/:id', deleteCategoryHandler)
app.get('/api/habits', listHabitsHandler)
app.post('/api/habits', createHabitHandler)
app.post('/api/habits/cards/claim', claimTaskCardHandler)
app.put('/api/habits/order', reorderHabitsHandler)
app.patch('/api/habits/:id', updateHabitHandler)
app.delete('/api/habits/:id', deleteHabitHandler)
app.post('/api/habits/:id/restore', restoreHabitHandler)
app.put('/api/habits/:id/checkins/:date', setHabitCheckinHandler)
app.get('/api/period', listPeriodHandler)
app.post('/api/period/cycles', createCycleHandler)
app.patch('/api/period/cycles/:id', updateCycleHandler)
app.delete('/api/period/cycles/:id', deleteCycleHandler)
app.post('/api/period/cycles/:id/restore', restoreCycleHandler)
app.get('/api/period/logs', listPeriodLogsHandler)
app.patch('/api/period/logs/:date', updatePeriodLogHandler)
app.post('/api/period/symptoms', createSymptomHandler)
app.delete('/api/period/symptoms/:id', deleteSymptomHandler)
app.post('/api/period/symptoms/:id/restore', restoreSymptomHandler)
app.get('/api/events', listEventsHandler)
app.get('/api/events/:id', getEventHandler)
app.post('/api/events', createEventHandler)
app.patch('/api/events/:id', updateEventHandler)
app.delete('/api/events/:id', deleteEventHandler)
app.post('/api/events/:id/restore', restoreEventHandler)
app.put('/api/events/:id/completion', setEventCompletionHandler)
app.get('/api/push', getPushHandler)
app.post('/api/push/clawbot/qr', startClawbotQrHandler)
app.post('/api/push/clawbot/check', checkClawbotHandler)
app.post('/api/push/clawbot/hello', helloClawbotHandler)
app.post('/api/push/clawbot/poll', pollClawbotHandler)
app.put('/api/push/serverchan', bindServerchanHandler)
app.delete('/api/push/clawbot', deleteClawbotHandler)
app.delete('/api/push/serverchan', deleteServerchanHandler)
app.post('/api/push/test', sendTestHandler)
app.get('/api/admin/people', listPeopleHandler)
app.post('/api/admin/invites', createInviteHandler)
app.delete('/api/admin/invites/:id', revokeInviteHandler)
app.post('/api/admin/users/:id/reset-password', resetPasswordHandler)
app.get('/api/alerts', listAlertsHandler)
app.post('/api/alerts/:id/dismiss', dismissAlertHandler)

// 未匹配的路径：/api/ 走 404（鉴权中间件已跑过）；其余交给 ASSETS 或 404。
app.notFound((c) => {
  if (c.req.path.startsWith('/api/')) {
    c.header('X-Content-Type-Options', 'nosniff')
    return c.json(
      { error: { code: ERROR_CODES.NOT_FOUND, message: '接口不存在' } },
      404,
    )
  }
  const assets = c.env.ASSETS
  if (assets) return assets.fetch(c.req.raw)
  return c.text('Not Found', 404)
})

app.onError((err, c) => {
  c.header('X-Content-Type-Options', 'nosniff')
  if (err instanceof ApiError) {
    if (err.extra?.retryAfterSeconds !== undefined) {
      c.header('Retry-After', String(err.extra.retryAfterSeconds))
    }
    return c.json(
      { error: { code: err.code, message: err.message, ...err.extra } },
      err.status as ContentfulStatusCode,
    )
  }
  // 只记录错误的类型名和路径，禁止记录 message、cause、请求体（Drizzle 的错误
  // 信息里带参数，会泄露哈希）。
  const name = err instanceof Error ? err.constructor.name : 'Error'
  console.error(`${name} ${c.req.path}`)
  return c.json(
    { error: { code: ERROR_CODES.INTERNAL, message: '服务器开小差了，请稍后再试' } },
    500,
  )
})

export default app
