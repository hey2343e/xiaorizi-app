import { ESLint } from 'eslint'
import { beforeAll, describe, expect, it } from 'vitest'

const RULE_ID = 'local/platform-boundary'
const FIXTURE = 'worker/services/__eslint_fixture__.ts'
const FIXTURE_TEST = 'worker/services/__eslint_fixture__.test.ts'

let eslint: ESLint

beforeAll(() => {
  eslint = new ESLint()
})

async function ruleMessages(
  code: string,
  filePath = FIXTURE,
): Promise<string[]> {
  const [result] = await eslint.lintText(code, { filePath })
  return result.messages
    .filter((message) => message.ruleId === RULE_ID)
    .map((message) => message.message)
}

async function expectBlocked(
  code: string,
  expectedMessage: string,
  filePath = FIXTURE,
): Promise<void> {
  const messages = await ruleMessages(code, filePath)
  expect(messages.length, code).toBeGreaterThan(0)
  expect(
    messages.some((message) => message.includes(expectedMessage)),
    `${code}\n${messages.join('\n')}`,
  ).toBe(true)
}

describe('ESLint 数据库边界限制', () => {
  const dbMessage = '禁止直接使用 env.DB'
  const clientMessage = '禁止使用 Drizzle 的 $client'
  const d1Message = '禁止直接使用 D1 开头'
  const drizzleMessage = 'Drizzle 的 D1 驱动只能在 worker/platform/ 中引用'
  const clockMessage = 'setClock 和 resetClock 只允许测试文件引入'

  it('拦截 env.DB、解构、模板字符串键和变量键', async () => {
    await expectBlocked('export const db = env.DB', dbMessage)
    await expectBlocked('export const { DB } = env', dbMessage)
    await expectBlocked('export const { DB: db } = env', dbMessage)
    await expectBlocked('export const { ["DB"]: db } = env', dbMessage)
    await expectBlocked('export const db = env[`DB`]', dbMessage)
    await expectBlocked(
      "const key = 'DB'\nexport const db = env[key]",
      dbMessage,
    )
    await expectBlocked(
      "const key = 'DB'\nexport const { [key]: db } = env",
      dbMessage,
    )
  })

  it('拦截 import、import()、再导出 drizzle-orm/d1 及其子路径', async () => {
    await expectBlocked(
      "import { drizzle } from 'drizzle-orm/d1'\nexport { drizzle }",
      drizzleMessage,
    )
    await expectBlocked(
      "import { drizzle } from 'drizzle-orm/d1/session'\nexport { drizzle }",
      drizzleMessage,
    )
    await expectBlocked(
      "export const mod = import('drizzle-orm/d1')",
      drizzleMessage,
    )
    await expectBlocked(
      "export const mod = import('drizzle-orm/d1/session')",
      drizzleMessage,
    )
    await expectBlocked(
      "export { drizzle } from 'drizzle-orm/d1'",
      drizzleMessage,
    )
    await expectBlocked(
      "export * from 'drizzle-orm/d1/session'",
      drizzleMessage,
    )
  })

  it('拦截 $client 和 D1 开头的类型', async () => {
    await expectBlocked('export const client = db.$client', clientMessage)
    await expectBlocked('export const { $client } = db', clientMessage)
    await expectBlocked(
      'export type Raw = D1Database',
      d1Message,
    )
    await expectBlocked(
      'export type Prepared = D1PreparedStatement',
      d1Message,
    )
    await expectBlocked(
      'export type Result = D1Result<unknown>',
      d1Message,
    )
  })

  it('setClock / resetClock 只允许测试文件引入', async () => {
    await expectBlocked(
      "import { setClock } from '../platform/clock.ts'\nexport { setClock }",
      clockMessage,
    )
    await expectBlocked(
      "import { resetClock } from '../platform/clock.ts'\nexport { resetClock }",
      clockMessage,
    )
    expect(
      await ruleMessages(
        "import { resetClock, setClock } from '../platform/clock.ts'\n" +
          'export const reset = () => {\n' +
          '  setClock(() => 0)\n' +
          '  resetClock()\n' +
          '}',
        FIXTURE_TEST,
      ),
    ).toEqual([])
    await expectBlocked(
      "import { setClock } from './clock.ts'\nexport { setClock }",
      clockMessage,
      'worker/platform/__eslint_fixture__.ts',
    )
  })

  it('拦截 SESSION_PEPPER / SETUP_TOKEN，platform 内放行', async () => {
    const secretMessage = '只能通过 worker/platform/secrets.ts 读取'
    await expectBlocked('export const p = env.SESSION_PEPPER', secretMessage)
    await expectBlocked('export const t = env.SETUP_TOKEN', secretMessage)
    await expectBlocked('export const { SESSION_PEPPER } = env', secretMessage)
    await expectBlocked(
      'export const { ["SETUP_TOKEN"]: t } = env',
      secretMessage,
    )
    await expectBlocked('export const t = env[`SETUP_TOKEN`]', secretMessage)
    await expectBlocked(
      "const k = 'SESSION_PEPPER'\nexport const p = env[k]",
      secretMessage,
    )
    expect(
      await ruleMessages(
        'export const p = env.SESSION_PEPPER\nexport const t = env.SETUP_TOKEN',
        'worker/platform/__eslint_fixture__.ts',
      ),
    ).toEqual([])
  })

  it('正常代码不误伤', async () => {
    const code = `
      import { nowIso } from '../platform/clock.ts'
      import { sql } from 'drizzle-orm'
      const env = { ASSETS: { fetch: () => nowIso() }, DB: {} }
      const { ASSETS } = env
      const obj = { key: 'value', '--x': 1, DB: 1 }
      const key = 'OTHER'
      const variable = key
      const values = [
        ASSETS,
        sql,
        obj.key,
        obj['key'],
        obj[variable],
        obj[\`--\${key}\`],
        env.ASSETS,
        env[variable],
      ]
      const template = 'DB'
      export type Plain = string
      export { template, values }
    `
    expect(await ruleMessages(code)).toEqual([])
    expect(
      await ruleMessages(
        "import { drizzle } from 'drizzle-orm/d1'\n" +
          'export const db = env.DB\n' +
          'export const client = drizzle(env.DB).$client\n' +
          'export type Raw = D1Database\n' +
          'export { drizzle }',
        'worker/platform/__eslint_fixture__.ts',
      ),
    ).toEqual([])
  })
})

describe('ESLint 时区边界限制', () => {
  const TIMEZONE_RULE_ID = 'local/timezone-boundary'
  const TIMEZONE_FIXTURE = 'worker/services/__eslint_timezone_fixture__.ts'

  async function timezoneMessages(code: string): Promise<string[]> {
    const [result] = await eslint.lintText(code, {
      filePath: TIMEZONE_FIXTURE,
    })
    return result.messages
      .filter((message) => message.ruleId === TIMEZONE_RULE_ID)
      .map((message) => message.message)
  }

  it('拦截写死时区、加号拼接、偏移数字和乘法', async () => {
    for (const code of [
      "export const tz = 'Asia/Shanghai'",
      "export const tz = 'Asia/' + 'Shanghai'",
      "export const tz = 'Asia' + '/Shanghai'",
      'export const offset = 28800000',
      'export const offset = 28_800_000',
      'export const offset = 8 * 60 * 60 * 1000',
    ]) {
      const messages = await timezoneMessages(code)
      expect(messages.length, code).toBeGreaterThan(0)
    }
  })

  it('别的时区和普通数字不误伤', async () => {
    const code =
      "export const tz = 'America/Los_Angeles'\n" +
      "export const joined = ['Asia', 'Shanghai'].join('/')\n" +
      'export const offset = 3600000\n' +
      'export const count = 288'
    expect(await timezoneMessages(code)).toEqual([])
  })
})
