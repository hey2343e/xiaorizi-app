/* global console, process */
// E2E 服务器启动脚本。用法：node scripts/e2e-server.mjs <chromium|webkit|recovery-chromium>
// chromium：空数据库（用于「第一次设置」流程）。
// webkit：预置管理员 + 普通用户 + 专供忘记密码/改密码的预置用户（含已知恢复码）。
// recovery-chromium：空数据库，专供 0-09 的 Chromium 完整流程，和 chromium 互不影响。
// 各自用独立数据目录和随机测试密钥，互不影响，也不碰 .wrangler/state 和 .dev.vars。
import { execFileSync } from 'node:child_process'
import { createHmac, pbkdf2Sync, randomBytes } from 'node:crypto'
import {
  mkdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const profile = process.argv[2]
const PROFILES = {
  chromium: { port: 5173, seed: 'empty' },
  webkit: { port: 5174, seed: 'webkit' },
  'recovery-chromium': { port: 5175, seed: 'empty' },
}
const profileConfig = PROFILES[profile]
if (!profileConfig) {
  console.error('用法：node scripts/e2e-server.mjs <chromium|webkit|recovery-chromium>')
  process.exit(1)
}

const port = profileConfig.port
const profileDir = join(root, '.wrangler', 'e2e', profile)
const stateDir = join(profileDir, 'state')
const envFile = join(profileDir, 'env.json')

const WEBKIT_USERNAME = 'webkituser'
const WEBKIT_PASSWORD = 'e2e-password-123'
const RECOVERY_USERNAME = 'recoveryuser'
const RECOVERY_PASSWORD = 'recovery-password-123'
const PREFS_USERNAMES = Array.from(
  { length: 42 },
  (_, index) => `prefs${index}`,
)
const REGEN_USERNAMES = ['regen0', 'regen1', 'regen2', 'regen3', 'regen4']
const SWITCH_A_USERNAMES = ['switcha0', 'switcha1', 'switcha2']
const SWITCH_B_USERNAMES = ['switchb0', 'switchb1', 'switchb2']
const EXPIRE_A_USERNAMES = ['expirea0', 'expirea1', 'expirea2']
const CALENDAR_USERNAMES = Array.from(
  { length: 48 },
  (_, index) => `calendar${index}`,
)
// 加日程、改日程弹窗测试用的普通用户：两套服务器都预置，不能是管理员。
const CALENDAR_EDIT_USERNAMES = Array.from(
  { length: 135 },
  (_, index) => `calendaredit${index}`,
)
// 行程列表测试专用。
const AGENDA_USERNAMES = Array.from(
  { length: 51 },
  (_, index) => `agenda${index}`,
)
// 按住的日子拖动测试专用。
const DAY_DRAG_USERNAMES = Array.from(
  { length: 220 },
  (_, index) => `daydrag${index}`,
)
// 日视图测试专用。
const DAY_VIEW_USERNAMES = Array.from(
  { length: 51 },
  (_, index) => `dayview${index}`,
)
// 周视图测试专用。
const WEEK_VIEW_USERNAMES = Array.from(
  { length: 150 },
  (_, index) => `weekview${index}`,
)
// 最上面几条能上下拉测试专用。
const TOPS_PULL_USERNAMES = Array.from(
  { length: 33 },
  (_, index) => `topspull${index}`,
)
// 放假标记设置页测试专用。
const HOLIDAY_MARK_USERNAMES = Array.from(
  { length: 33 },
  (_, index) => `holidaymark${index}`,
)
// 添加到桌面测试专用。
const INSTALL_USERNAMES = Array.from(
  { length: 24 },
  (_, index) => `install${index}`,
)
const EXPIRE_B_USERNAMES = ['expireb0', 'expireb1', 'expireb2']
const RELOGIN_USERNAMES = ['relogin0', 'relogin1', 'relogin2']
// 分类页测试用的普通用户：两套服务器都预置，不是管理员。
const CATEGORY_USERNAMES = Array.from(
  { length: 180 },
  (_, index) => `category${index}`,
)
// 节日装扮测试专用的普通用户：和分类、返回键等其他测试分开；
// 每个槽位留 3 个角色 × 3 轮重复，重复 3 轮也不会撞到同一批账号。
const FESTIVAL_USERNAMES = Array.from(
  { length: 210 },
  (_, index) => `festival${index}`,
)
const MIGRATE_USERNAMES = Array.from(
  { length: 40 },
  (_, index) => `migrate${index}`,
)
// 分类页、返回键、完整浏览器返回、今天页各用各的账号。
const CATEGORY_RETURN_USERNAMES = Array.from(
  { length: 117 },
  (_, index) => `backkey${index}`,
)
const CATEGORY_BROWSER_USERNAMES = Array.from(
  { length: 156 },
  (_, index) => `backkeybrowser${index}`,
)
const TODAY_USERNAMES = Array.from(
  { length: 168 },
  (_, index) => `today${index}`,
)
const OTHER_USERNAME = 'otheruser'
const OTHER_USERNAMES = Array.from(
  { length: 6 },
  (_, index) => `other${index}`,
)
const PREFS_PASSWORD = 'prefs-password-123'
const PREFS_USERS = [
  ...PREFS_USERNAMES.map((username) => ({ username, nickname: '小满' })),
  ...REGEN_USERNAMES.map((username) => ({ username, nickname: '小满' })),
  ...SWITCH_A_USERNAMES.map((username) => ({ username, nickname: '小满' })),
  ...SWITCH_B_USERNAMES.map((username) => ({ username, nickname: '小满' })),
  ...EXPIRE_A_USERNAMES.map((username) => ({ username, nickname: '小满' })),
  ...CALENDAR_USERNAMES.map((username) => ({ username, nickname: '小满' })),
  ...CALENDAR_EDIT_USERNAMES.map((username) => ({ username, nickname: '小满' })),
  ...AGENDA_USERNAMES.map((username) => ({ username, nickname: '小满' })),
  ...DAY_DRAG_USERNAMES.map((username) => ({ username, nickname: '小满' })),
  ...DAY_VIEW_USERNAMES.map((username) => ({ username, nickname: '小满' })),
  ...WEEK_VIEW_USERNAMES.map((username) => ({ username, nickname: '小满' })),
  ...TOPS_PULL_USERNAMES.map((username) => ({ username, nickname: '小满' })),
  ...HOLIDAY_MARK_USERNAMES.map((username) => ({ username, nickname: '小满' })),
  ...INSTALL_USERNAMES.map((username) => ({ username, nickname: '小满' })),
  ...EXPIRE_B_USERNAMES.map((username) => ({ username, nickname: '小满' })),
  ...RELOGIN_USERNAMES.map((username) => ({ username, nickname: '小满' })),
  ...CATEGORY_USERNAMES.map((username) => ({ username, nickname: '小满' })),
  ...FESTIVAL_USERNAMES.map((username) => ({ username, nickname: '小满' })),
  ...MIGRATE_USERNAMES.map((username) => ({ username, nickname: '小满' })),
  ...CATEGORY_RETURN_USERNAMES.map((username) => ({ username, nickname: '小满' })),
  ...CATEGORY_BROWSER_USERNAMES.map((username) => ({ username, nickname: '小满' })),
  ...TODAY_USERNAMES.map((username) => ({ username, nickname: '小满' })),
  ...OTHER_USERNAMES.map((username) => ({ username, nickname: '爱丽丝' })),
  { username: OTHER_USERNAME, nickname: '爱丽丝' },
]
const RECOVERY_USER_ID = 'u-recovery'
const RECOVERY_CODES = [
  'AAAA-BBBB',
  'CCCC-DDDD',
  'EEEE-FFFF',
  'GGGG-HHHH',
  'JJJJ-KKKK',
  'MMMM-NNNN',
  'PPPP-QQQQ',
  'RRRR-SSSS',
]
const PBKDF2_ITERATIONS = 25000

function generateSecrets() {
  const pepper = randomBytes(32).toString('base64url')
  const setupToken = randomBytes(16).toString('base64url')
  if (pepper.length < 32 || setupToken.length < 16) {
    throw new Error('生成的测试密钥长度不足')
  }
  return { pepper, setupToken }
}

function hashPassword(password) {
  const salt = randomBytes(16)
  const hash = pbkdf2Sync(password, salt, PBKDF2_ITERATIONS, 32, 'sha256')
  if (salt.length !== 16 || hash.length !== 32) {
    throw new Error('测试密码哈希格式不正确')
  }
  return { hash: hash.toString('hex'), salt: salt.toString('hex') }
}

function hashRecoveryCode(pepper, userId, code) {
  const normalized = code.replace(/[\s-]/g, '').toUpperCase()
  return createHmac('sha256', pepper)
    .update(`recovery:${userId}:${normalized}`)
    .digest('hex')
}

function run(command, args, options = {}) {
  execFileSync(command, args, { cwd: root, stdio: 'inherit', ...options })
}

const secrets = generateSecrets()
rmSync(profileDir, { recursive: true, force: true })
mkdirSync(stateDir, { recursive: true })

writeFileSync(envFile, JSON.stringify(secrets))

// 应用迁移。
run('npx', ['wrangler', 'd1', 'migrations', 'apply', 'DB', '--local', '--persist-to', stateDir])

const prefsHash = hashPassword(PREFS_PASSWORD)
// 账号多，单条 INSERT 会超过本地 D1 单句长度限制，分批写入。
function insertUsersSql(extraRows = []) {
  const rows = [
    ...extraRows,
    ...PREFS_USERS.map(
      (user) =>
        `('u-${user.username}', '${user.username}', '${user.nickname}', '${prefsHash.hash}', '${prefsHash.salt}', ${PBKDF2_ITERATIONS}, 'user')`,
    ),
  ]
  const chunks = []
  for (let index = 0; index < rows.length; index += 100) {
    chunks.push(
      `INSERT INTO users (
      id, username, nickname, password_hash, password_salt, password_iterations, role
    ) VALUES
      ${rows.slice(index, index + 100).join(',\n      ')};`,
    )
  }
  return chunks.join('\n')
}
if (profileConfig.seed === 'webkit') {
  const adminHash = hashPassword('admin-password-not-used')
  const userHash = hashPassword(WEBKIT_PASSWORD)
  const recoveryHash = hashPassword(RECOVERY_PASSWORD)
  const recoveryRows = RECOVERY_CODES.map((code, index) => {
    const codeHash = hashRecoveryCode(secrets.pepper, RECOVERY_USER_ID, code)
    return `('rc-${index + 1}', '${RECOVERY_USER_ID}', '${codeHash}')`
  }).join(',\n      ')
  const sql =
    `${insertUsersSql([
      `('u-admin', 'admin', '', '${adminHash.hash}', '${adminHash.salt}', ${PBKDF2_ITERATIONS}, 'admin')`,
      `('u-webkit', '${WEBKIT_USERNAME}', '', '${userHash.hash}', '${userHash.salt}', ${PBKDF2_ITERATIONS}, 'user')`,
      `('${RECOVERY_USER_ID}', '${RECOVERY_USERNAME}', '', '${recoveryHash.hash}', '${recoveryHash.salt}', ${PBKDF2_ITERATIONS}, 'user')`,
    ])}
    INSERT INTO recovery_codes (id, user_id, code_hash) VALUES
      ${recoveryRows};\n`
  const insertFile = join(profileDir, 'insert-users.sql')
  writeFileSync(insertFile, sql)
  run('npx', ['wrangler', 'd1', 'execute', 'DB', '--local', '--persist-to', stateDir, '--file', insertFile])
} else {
  const sql = `${insertUsersSql()}\n`
  const insertFile = join(profileDir, 'insert-users.sql')
  writeFileSync(insertFile, sql)
  run('npx', ['wrangler', 'd1', 'execute', 'DB', '--local', '--persist-to', stateDir, '--file', insertFile])
}

// 供测试读取的凭据。
const prefsInfo = {
  prefsUsers: PREFS_USERNAMES.map((username) => ({
    username,
    nickname: '小满',
    password: PREFS_PASSWORD,
  })),
  regenUsers: REGEN_USERNAMES.map((username) => ({
    username,
    nickname: '小满',
    password: PREFS_PASSWORD,
  })),
  switchAUsers: SWITCH_A_USERNAMES.map((username) => ({
    username,
    nickname: '小满',
    password: PREFS_PASSWORD,
  })),
  switchBUsers: SWITCH_B_USERNAMES.map((username) => ({
    username,
    nickname: '小满',
    password: PREFS_PASSWORD,
  })),
  expireAUsers: EXPIRE_A_USERNAMES.map((username) => ({
    username,
    nickname: '小满',
    password: PREFS_PASSWORD,
  })),
  calendarUsers: CALENDAR_USERNAMES.map((username) => ({
    username,
    nickname: '小满',
    password: PREFS_PASSWORD,
  })),
  calendarEditUsers: CALENDAR_EDIT_USERNAMES.map((username) => ({
    username,
    nickname: '小满',
    password: PREFS_PASSWORD,
  })),
  agendaUsers: AGENDA_USERNAMES.map((username) => ({
    username,
    nickname: '小满',
    password: PREFS_PASSWORD,
  })),
  dayDragUsers: DAY_DRAG_USERNAMES.map((username) => ({
    username,
    nickname: '小满',
    password: PREFS_PASSWORD,
  })),
  dayViewUsers: DAY_VIEW_USERNAMES.map((username) => ({
    username,
    nickname: '小满',
    password: PREFS_PASSWORD,
  })),
  weekViewUsers: WEEK_VIEW_USERNAMES.map((username) => ({
    username,
    nickname: '小满',
    password: PREFS_PASSWORD,
  })),
  topsPullUsers: TOPS_PULL_USERNAMES.map((username) => ({
    username,
    nickname: '小满',
    password: PREFS_PASSWORD,
  })),
  holidayMarkUsers: HOLIDAY_MARK_USERNAMES.map((username) => ({
    username,
    nickname: '小满',
    password: PREFS_PASSWORD,
  })),
  installUsers: INSTALL_USERNAMES.map((username) => ({
    username,
    nickname: '小满',
    password: PREFS_PASSWORD,
  })),
  expireBUsers: EXPIRE_B_USERNAMES.map((username) => ({
    username,
    nickname: '小满',
    password: PREFS_PASSWORD,
  })),
  reloginUsers: RELOGIN_USERNAMES.map((username) => ({
    username,
    nickname: '小满',
    password: PREFS_PASSWORD,
  })),
  categoryUsers: CATEGORY_USERNAMES.map((username) => ({
    username,
    nickname: '小满',
    password: PREFS_PASSWORD,
  })),
  festivalUsers: FESTIVAL_USERNAMES.map((username) => ({
    username,
    nickname: '小满',
    password: PREFS_PASSWORD,
  })),
  migrateUsers: MIGRATE_USERNAMES.map((username) => ({
    username,
    nickname: '小满',
    password: PREFS_PASSWORD,
  })),
  backKeyUsers: CATEGORY_RETURN_USERNAMES.map((username) => ({
    username,
    nickname: '小满',
    password: PREFS_PASSWORD,
  })),
  backKeyBrowserUsers: CATEGORY_BROWSER_USERNAMES.map((username) => ({
    username,
    nickname: '小满',
    password: PREFS_PASSWORD,
  })),
  todayUsers: TODAY_USERNAMES.map((username) => ({
    username,
    nickname: '小满',
    password: PREFS_PASSWORD,
  })),
  otherUsers: OTHER_USERNAMES.map((username) => ({
    username,
    nickname: '爱丽丝',
    password: PREFS_PASSWORD,
  })),
  otherUser: {
    username: OTHER_USERNAME,
    nickname: '爱丽丝',
    password: PREFS_PASSWORD,
  },
}
writeFileSync(
  join(profileDir, 'test-info.json'),
  JSON.stringify({
    ...(profileConfig.seed === 'webkit'
      ? {
          username: WEBKIT_USERNAME,
          password: WEBKIT_PASSWORD,
          recoveryUsername: RECOVERY_USERNAME,
          recoveryPassword: RECOVERY_PASSWORD,
          recoveryCodes: RECOVERY_CODES,
        }
      : { setupToken: secrets.setupToken }),
    ...prefsInfo,
  }),
)

// 启动 vite（E2E 配置读取上面的 env.json 和 state 目录）。
// --bypass-lock：多个浏览器各起一个 vite 开发服务器，绕过同项目的命令锁。
run('npx', [
  'vite',
  '--config',
  'vite.e2e.config.ts',
  '--port',
  String(port),
  '--strictPort',
  '--host',
  '127.0.0.1',
  '--bypass-lock',
], {
  env: {
    ...process.env,
    E2E_ENV_FILE: envFile,
    E2E_STATE_DIR: stateDir,
  },
})
