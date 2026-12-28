import js from '@eslint/js'
import globals from 'globals'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'
import tseslint from 'typescript-eslint'

const TEST_FILE_PATTERN = /\.(?:test|spec)\.[cm]?[jt]sx?$/i
const DRIZZLE_D1_PATTERN = /^drizzle-orm\/d1(?:\/|$)/
const CLOCK_MODULE_PATTERN = /(?:^|\/)clock(?:\.[cm]?[jt]s)?$/
const PLATFORM_DIRECTORY_PATTERN = /(?:^|[\\/])worker[\\/]platform[\\/]/
const SECRET_ENV_NAMES = new Set([
  'SESSION_PEPPER',
  'SETUP_TOKEN',
  'ENCRYPTION_KEY',
  'ASSISTANT_SEND_URL',
  'ASSISTANT_SEND_KEY',
])
const TIMEZONE_ALLOWED_PATTERN =
  /(?:^|\/)(?:shared\/logic\/timezone\.ts|worker\/platform\/schema\.ts|worker\/services\/events\.ts)$/
const BACKUP_FILE_PATTERN =
  /(?:^|\/)worker\/(?:jobs|services)\/[^/]*backup[^/]*\.[cm]?[jt]sx?$/i
const TIMEZONE_TEST_FILES = /(?:^|\/)(?:tests\/|.*\.(?:test|spec)\.[cm]?[jt]sx?$|.*TestUtils\.[cm]?[jt]sx?$)/i
// 写成字符串再由 Number 转，免得这条规则把它自己拦下来。
const SHANGHAI_OFFSET_MS = Number('28800000')
const SHANGHAI_TIME_ZONE = ['Asia', 'Shanghai'].join('/')

function numericValue(node) {
  if (!node) return null
  if (
    node.type === 'TSAsExpression' ||
    node.type === 'TSSatisfiesExpression' ||
    node.type === 'TSNonNullExpression' ||
    node.type === 'ParenthesizedExpression'
  ) {
    return numericValue(node.expression)
  }
  if (node.type === 'Literal' && typeof node.value === 'number') {
    return node.value
  }
  if (node.type === 'BinaryExpression' && node.operator === '*') {
    const left = numericValue(node.left)
    const right = numericValue(node.right)
    if (left === null || right === null) return null
    return left * right
  }
  return null
}

const timezoneBoundaryRule = {
  meta: {
    type: 'problem',
    docs: { description: '时区换算只能走 shared/logic/timezone.ts，禁止写死时区或偏移' },
    schema: [],
    messages: {
      noTimeZoneLiteral:
        "不要在别处写死 'Asia/Shanghai'；换算时间请用 shared/logic/timezone.ts 并传进时刻和时区。",
      noOffsetExpression:
        '不要在别处用 8 * 60 * 60 * 1000 算时区偏移；换算时间请用 shared/logic/timezone.ts。',
    },
  },
  create(context) {
    const filename = context.filename.replace(/\\/g, '/')
    if (
      TIMEZONE_ALLOWED_PATTERN.test(filename) ||
      BACKUP_FILE_PATTERN.test(filename) ||
      TIMEZONE_TEST_FILES.test(filename)
    ) {
      return {}
    }
    const checkString = (node, value) => {
      if (value === SHANGHAI_TIME_ZONE) {
        context.report({ node, messageId: 'noTimeZoneLiteral' })
      }
    }
    return {
      Literal(node) {
        if (typeof node.value === 'string') checkString(node, node.value)
        else if (
          typeof node.value === 'number' &&
          node.value === SHANGHAI_OFFSET_MS
        ) {
          context.report({ node, messageId: 'noOffsetExpression' })
        }
      },
      TemplateLiteral(node) {
        if (node.expressions.length > 0) return
        const value = node.quasis
          .map((quasi) => quasi.value.cooked ?? quasi.value.raw)
          .join('')
        checkString(node, value)
      },
      BinaryExpression(node) {
        if (node.operator === '*') {
          if (numericValue(node) === SHANGHAI_OFFSET_MS) {
            context.report({ node, messageId: 'noOffsetExpression' })
          }
          return
        }
        if (node.operator === '+') {
          const value = staticString(node, context)
          if (value === SHANGHAI_TIME_ZONE) {
            context.report({ node, messageId: 'noTimeZoneLiteral' })
          }
        }
      },
    }
  },
}

function staticString(node, context, seen = new Set()) {
  let current = node
  while (
    current &&
    (current.type === 'TSAsExpression' ||
      current.type === 'TSSatisfiesExpression' ||
      current.type === 'TSNonNullExpression' ||
      current.type === 'ParenthesizedExpression')
  ) {
    current = current.expression
  }
  if (!current) return null
  if (current.type === 'Literal' && typeof current.value === 'string') {
    return current.value
  }
  if (current.type === 'TemplateLiteral') {
    if (current.expressions.length > 0) return null
    return current.quasis
      .map((quasi) => quasi.value.cooked ?? quasi.value.raw)
      .join('')
  }
  if (current.type === 'BinaryExpression' && current.operator === '+') {
    const left = staticString(current.left, context, seen)
    const right = staticString(current.right, context, seen)
    if (left !== null && right !== null) return left + right
    return null
  }
  if (current.type === 'Identifier') {
    const scope = context.sourceCode.getScope(current)
    let currentScope = scope
    while (currentScope) {
      const variable = currentScope.set?.get(current.name)
      if (variable) {
        for (const definition of variable.defs) {
          if (
            definition.type === 'Variable' &&
            definition.parent?.kind === 'const' &&
            definition.node?.type === 'VariableDeclarator' &&
            definition.node.id?.type === 'Identifier' &&
            definition.node.init &&
            !seen.has(definition.node)
          ) {
            seen.add(definition.node)
            const value = staticString(definition.node.init, context, seen)
            if (value !== null) return value
          }
        }
        return null
      }
      currentScope = currentScope.upper
    }
  }
  return null
}

const platformBoundaryRule = {
  meta: {
    type: 'problem',
    docs: { description: '隔离 D1 与测试时钟控制接口' },
    schema: [],
    messages: {
      noDb:
        '数据库只能通过 worker/platform/db.ts 访问，禁止直接使用 env.DB（包括解构、模板字符串、变量键等写法）。',
      noClient:
        '数据库只能通过 worker/platform/db.ts 访问，禁止使用 Drizzle 的 $client。',
      noD1:
        '数据库只能通过 worker/platform/db.ts 访问，禁止直接使用 D1 开头的类型或标识符。',
      noDrizzleD1:
        'Drizzle 的 D1 驱动只能在 worker/platform/ 中引用（包括 import、import() 和再导出）。',
      noTestClock: 'setClock 和 resetClock 只允许测试文件引入。',
      noSecret:
        '密钥 SESSION_PEPPER、SETUP_TOKEN、ENCRYPTION_KEY、ASSISTANT_SEND_URL、ASSISTANT_SEND_KEY 只能通过 worker/platform/secrets.ts 读取。',
    },
  },
  create(context) {
    const isTestFile = TEST_FILE_PATTERN.test(context.filename)
    const isPlatform = PLATFORM_DIRECTORY_PATTERN.test(context.filename)
    const nameOf = (node) => staticString(node, context)
    const reportClock = (node) => {
      if (!isTestFile) context.report({ node, messageId: 'noTestClock' })
    }
    const checkClockSpecifiers = (node, specifiers) => {
      const source = nameOf(node.source)
      for (const specifier of specifiers) {
        if (specifier.type === 'ImportSpecifier') {
          const imported =
            specifier.imported.type === 'Identifier'
              ? specifier.imported.name
              : nameOf(specifier.imported)
          if (imported === 'setClock' || imported === 'resetClock') {
            reportClock(specifier)
          }
        } else if (
          specifier.type === 'ImportNamespaceSpecifier' ||
          specifier.type === 'ImportDefaultSpecifier'
        ) {
          if (source && CLOCK_MODULE_PATTERN.test(source)) {
            reportClock(specifier)
          }
        } else if (specifier.type === 'ExportSpecifier') {
          const names = [
            specifier.local.type === 'Identifier'
              ? specifier.local.name
              : nameOf(specifier.local),
            specifier.exported.type === 'Identifier'
              ? specifier.exported.name
              : nameOf(specifier.exported),
          ]
          if (names.includes('setClock') || names.includes('resetClock')) {
            reportClock(specifier)
          }
        }
      }
    }

    return {
      MemberExpression(node) {
        if (isPlatform) return
        const propertyName = node.computed
          ? nameOf(node.property)
          : node.property.type === 'Identifier'
            ? node.property.name
            : nameOf(node.property)
        if (propertyName === 'DB') {
          context.report({ node, messageId: 'noDb' })
        } else if (propertyName === '$client') {
          context.report({ node, messageId: 'noClient' })
        } else if (SECRET_ENV_NAMES.has(propertyName)) {
          context.report({ node, messageId: 'noSecret' })
        }
      },
      Property(node) {
        if (isPlatform) return
        if (node.parent?.type !== 'ObjectPattern') return
        const keyName = node.computed
          ? nameOf(node.key)
          : node.key.type === 'Identifier'
            ? node.key.name
            : nameOf(node.key)
        if (keyName === 'DB') {
          context.report({ node, messageId: 'noDb' })
        } else if (keyName === '$client') {
          context.report({ node, messageId: 'noClient' })
        } else if (SECRET_ENV_NAMES.has(keyName)) {
          context.report({ node, messageId: 'noSecret' })
        }
      },
      Identifier(node) {
        if (!isPlatform && /^D1/.test(node.name)) {
          context.report({ node, messageId: 'noD1' })
        }
      },
      ImportDeclaration(node) {
        const source = nameOf(node.source)
        if (!isPlatform && source && DRIZZLE_D1_PATTERN.test(source)) {
          context.report({ node, messageId: 'noDrizzleD1' })
        }
        checkClockSpecifiers(node, node.specifiers)
      },
      ExportNamedDeclaration(node) {
        const source = node.source ? nameOf(node.source) : null
        if (!isPlatform && source && DRIZZLE_D1_PATTERN.test(source)) {
          context.report({ node, messageId: 'noDrizzleD1' })
        }
        checkClockSpecifiers(node, node.specifiers)
      },
      ExportAllDeclaration(node) {
        const source = nameOf(node.source)
        if (!isPlatform && source && DRIZZLE_D1_PATTERN.test(source)) {
          context.report({ node, messageId: 'noDrizzleD1' })
        }
        if (!isTestFile && source && CLOCK_MODULE_PATTERN.test(source)) {
          reportClock(node)
        }
      },
      ImportExpression(node) {
        const source = nameOf(node.source)
        if (!isPlatform && source && DRIZZLE_D1_PATTERN.test(source)) {
          context.report({ node, messageId: 'noDrizzleD1' })
        }
        if (!isTestFile && source && CLOCK_MODULE_PATTERN.test(source)) {
          reportClock(node)
        }
      },
    }
  },
}

export default tseslint.config(
  {
    ignores: [
      '.npm-cache/',
      '.playwright/',
      '.wrangler/',
      'dist/',
      'dist-pages/',
      'node_modules/',
      'worker-configuration.d.ts',
    ],
  },
  js.configs.recommended,
  tseslint.configs.recommended,
  {
    files: ['**/*.{ts,tsx}'],
    languageOptions: {
      ecmaVersion: 2020,
      globals: globals.browser,
    },
    plugins: {
      'react-hooks': reactHooks,
      'react-refresh': reactRefresh,
    },
    rules: {
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'warn',
      'react-refresh/only-export-components': [
        'warn',
        { allowConstantExport: true },
      ],
    },
  },
  {
    files: ['**/*.{ts,tsx,js,mjs}'],
    plugins: {
      local: {
        rules: {
          'platform-boundary': platformBoundaryRule,
          'timezone-boundary': timezoneBoundaryRule,
        },
      },
    },
    rules: {
      'local/platform-boundary': 'error',
      'local/timezone-boundary': 'error',
    },
  },
)
