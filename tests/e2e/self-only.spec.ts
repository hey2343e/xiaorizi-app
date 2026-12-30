/// <reference lib="dom" />
import { readFileSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import * as ts from 'typescript'
import { DEFAULT_EFFECTS } from '../../shared/schemas/index.ts'
import {
  createFakePrefs,
  mockCalendarApi,
  mockPrefsApi,
  mockPushApi,
  trackFlowerImages,
  waitForFlowerImages,
} from './helpers.ts'
import type { FakePrefs } from './helpers.ts'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..')

interface MockUser {
  username: string
  nickname: string
  role: 'admin' | 'user'
}

const ADMIN: MockUser = {
  username: 'admin',
  nickname: '管理员',
  role: 'admin',
}

function readText(relativePath: string): string {
  return readFileSync(join(ROOT, relativePath), 'utf8')
}

function walkSourceFiles(relativeDir: string): string[] {
  const files: string[] = []
  for (const entry of readdirSync(join(ROOT, relativeDir), {
    withFileTypes: true,
  })) {
    const relative = `${relativeDir}/${entry.name}`
    if (entry.isDirectory()) {
      files.push(...walkSourceFiles(relative))
    } else if (/\.(?:ts|tsx)$/.test(entry.name)) {
      files.push(relative)
    }
  }
  return files
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

interface NavData {
  pages: Record<string, Record<string, unknown>>
  categories: Record<string, unknown>[]
}

/** 从 src/app/nav.ts 的源码里读出路由提取器需要的页面和设置分类数据。 */
function readNavData(sourceText: string): NavData {
  const sourceFile = ts.createSourceFile(
    'nav.ts',
    sourceText,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TS,
  )
  const declarations = new Map<string, ts.VariableDeclaration>()
  for (const statement of sourceFile.statements) {
    if (!ts.isVariableStatement(statement)) continue
    for (const declaration of statement.declarationList.declarations) {
      if (ts.isIdentifier(declaration.name) && declaration.initializer) {
        declarations.set(declaration.name.text, declaration)
      }
    }
  }

  function literalText(node: ts.Expression): string | null {
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
      return node.text
    }
    return null
  }

  function readEntries(
    name: string,
  ): Map<string, ts.ObjectLiteralExpression> {
    const entries = new Map<string, ts.ObjectLiteralExpression>()
    const declaration = declarations.get(name)
    if (
      !declaration ||
      !declaration.initializer ||
      !ts.isObjectLiteralExpression(declaration.initializer)
    ) {
      throw new Error(`没从 src/app/nav.ts 里找到 ${name}`)
    }
    for (const property of declaration.initializer.properties) {
      if (
        ts.isPropertyAssignment(property) &&
        ts.isObjectLiteralExpression(property.initializer)
      ) {
        entries.set(property.name.getText(sourceFile), property.initializer)
      }
    }
    return entries
  }

  function readFields(
    literal: ts.ObjectLiteralExpression,
  ): Record<string, unknown> {
    const result: Record<string, unknown> = {}
    for (const property of literal.properties) {
      if (!ts.isPropertyAssignment(property)) continue
      const key = property.name.getText(sourceFile).replace(/^['"]|['"]$/g, '')
      const text = literalText(property.initializer)
      if (text !== null) {
        result[key] = text
      } else if (property.initializer.kind === ts.SyntaxKind.TrueKeyword) {
        result[key] = true
      } else if (property.initializer.kind === ts.SyntaxKind.FalseKeyword) {
        result[key] = false
      } else if (ts.isNumericLiteral(property.initializer)) {
        result[key] = Number(property.initializer.text)
      }
    }
    return result
  }

  const pages: Record<string, Record<string, unknown>> = {}
  for (const [key, literal] of readEntries('PAGES')) {
    pages[key] = readFields(literal)
  }
  if (Object.keys(pages).length === 0) {
    throw new Error('没从 src/app/nav.ts 的 PAGES 里读出页面')
  }

  const categoryDefs = readEntries('CATEGORY_DEFS')
  let order: string[] = []
  const orderDeclaration = declarations.get('CATEGORY_ORDER')
  if (
    orderDeclaration &&
    orderDeclaration.initializer &&
    ts.isArrayLiteralExpression(orderDeclaration.initializer)
  ) {
    for (const element of orderDeclaration.initializer.elements) {
      const text = literalText(element)
      if (text !== null) order.push(text)
    }
  }
  if (order.length === 0) order = [...categoryDefs.keys()]
  const categories = order.map((id) => {
    const literal = categoryDefs.get(id)
    const fields = literal ? readFields(literal) : {}
    return { ...fields, id: typeof fields.id === 'string' ? fields.id : id }
  })
  if (categories.length === 0) {
    throw new Error('没从 src/app/nav.ts 的 CATEGORY_DEFS 里读出设置分类')
  }
  return { pages, categories }
}

/** 通配子路由（例如 /settings/push/*）下代码里实际写到过的地址。 */
function wildcardPaths(base: string): string[] {
  const prefix = `${base}/`
  const quoteClass = "['\"`]"
  const pattern = new RegExp(
    `${quoteClass}(${escapeRegExp(prefix)}[A-Za-z0-9_/-]*)${quoteClass}`,
    'g',
  )
  const found = new Set<string>()
  for (const file of walkSourceFiles('src')) {
    const source = readText(file)
    for (const match of source.matchAll(pattern)) {
      const value = (match[1] ?? '').replace(/\/+$/, '')
      if (value.length > prefix.length) found.add(value)
    }
  }
  return [...found]
}

interface RouteScope {
  values: Map<string, unknown>
  parent: RouteScope | null
}

interface LazyBinding {
  kind: 'lazy'
  node: ts.Expression
  scope: RouteScope
}

function createRouteScope(parent: RouteScope | null): RouteScope {
  return { values: new Map<string, unknown>(), parent }
}

/**
 * 用 TypeScript 语法树从 App.tsx 里数出全部页面地址。
 * 支持字面量、变量、模板字符串、嵌套路由、index 路由和 .map 展开；
 * 认不出来的写法直接报错，避免新路由被悄悄漏掉。
 */
function collectRoutesFromSource(
  sourceText: string,
  label = 'App.tsx',
): string[] {
  const sourceFile = ts.createSourceFile(
    label,
    sourceText,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  )
  const routes = new Set<string>()

  function routeError(node: ts.Node, message: string): Error {
    const start = node.getStart(sourceFile)
    const { line, character } = sourceFile.getLineAndCharacterOfPosition(start)
    const snippet = node.getText(sourceFile).replace(/\s+/g, ' ').slice(0, 120)
    return new Error(
      `${message}（${label} 第 ${line + 1} 行第 ${character + 1} 列：${snippet}）`,
    )
  }

  function isLazy(value: unknown): value is LazyBinding {
    return (
      typeof value === 'object' &&
      value !== null &&
      (value as { kind?: unknown }).kind === 'lazy'
    )
  }

  function declareLocals(
    statements: readonly ts.Statement[],
    scope: RouteScope,
  ): void {
    for (const statement of statements) {
      if (!ts.isVariableStatement(statement)) continue
      for (const declaration of statement.declarationList.declarations) {
        if (ts.isIdentifier(declaration.name) && declaration.initializer) {
          const binding: LazyBinding = {
            kind: 'lazy',
            node: declaration.initializer,
            scope,
          }
          scope.values.set(declaration.name.text, binding)
        }
      }
    }
  }

  function propertyName(name: ts.PropertyName): string {
    if (
      ts.isIdentifier(name) ||
      ts.isStringLiteral(name) ||
      ts.isNumericLiteral(name)
    ) {
      return name.text
    }
    throw routeError(name, '认不出来的路由写法：属性名')
  }

  function lookup(
    node: ts.Identifier,
    scope: RouteScope,
    seen: Set<LazyBinding>,
  ): unknown {
    if (node.text === 'undefined') return undefined
    let current: RouteScope | null = scope
    while (current !== null) {
      if (current.values.has(node.text)) {
        const value = current.values.get(node.text)
        if (isLazy(value)) {
          if (seen.has(value)) {
            throw routeError(node, `认不出来的路由写法：变量 ${node.text} 循环引用`)
          }
          const nextSeen = new Set(seen)
          nextSeen.add(value)
          return evaluate(value.node, value.scope, nextSeen)
        }
        return value
      }
      current = current.parent
    }
    throw routeError(
      node,
      `认不出来的路由写法：变量 ${node.text} 找不到定义`,
    )
  }

  function evaluate(
    node: ts.Expression,
    scope: RouteScope,
    seen: Set<LazyBinding> = new Set(),
  ): unknown {
    let expr: ts.Expression = node
    while (
      ts.isParenthesizedExpression(expr) ||
      ts.isAsExpression(expr) ||
      ts.isSatisfiesExpression(expr) ||
      ts.isNonNullExpression(expr)
    ) {
      expr = expr.expression
    }
    if (
      ts.isStringLiteral(expr) ||
      ts.isNoSubstitutionTemplateLiteral(expr)
    ) {
      return expr.text
    }
    if (ts.isNumericLiteral(expr)) return Number(expr.text)
    if (expr.kind === ts.SyntaxKind.TrueKeyword) return true
    if (expr.kind === ts.SyntaxKind.FalseKeyword) return false
    if (expr.kind === ts.SyntaxKind.NullKeyword) return null
    if (ts.isIdentifier(expr)) return lookup(expr, scope, seen)
    if (ts.isTemplateExpression(expr)) {
      let text = expr.head.text
      for (const span of expr.templateSpans) {
        text +=
          String(evaluate(span.expression, scope, seen)) + span.literal.text
      }
      return text
    }
    if (ts.isPropertyAccessExpression(expr)) {
      const target = evaluate(expr.expression, scope, seen)
      if (target === null || target === undefined) return undefined
      return (target as Record<string, unknown>)[expr.name.text]
    }
    if (ts.isElementAccessExpression(expr)) {
      const target = evaluate(expr.expression, scope, seen)
      if (target === null || target === undefined) return undefined
      const key = evaluate(expr.argumentExpression, scope, seen)
      if (typeof key !== 'string' && typeof key !== 'number') {
        throw routeError(
          expr,
          '认不出来的路由写法：属性下标不是字符串或数字',
        )
      }
      return (target as Record<string | number, unknown>)[key]
    }
    if (ts.isArrayLiteralExpression(expr)) {
      const result: unknown[] = []
      for (const element of expr.elements) {
        if (ts.isSpreadElement(element)) {
          const spread = evaluate(element.expression, scope, seen)
          if (!Array.isArray(spread)) {
            throw routeError(
              element,
              '认不出来的路由写法：... 只能展开数组',
            )
          }
          result.push(...spread)
        } else {
          result.push(evaluate(element, scope, seen))
        }
      }
      return result
    }
    if (ts.isObjectLiteralExpression(expr)) {
      const result: Record<string, unknown> = {}
      for (const property of expr.properties) {
        if (ts.isPropertyAssignment(property)) {
          result[propertyName(property.name)] = evaluate(
            property.initializer,
            scope,
            seen,
          )
        } else if (ts.isShorthandPropertyAssignment(property)) {
          result[property.name.text] = lookup(property.name, scope, seen)
        } else if (ts.isSpreadAssignment(property)) {
          const spread = evaluate(property.expression, scope, seen)
          if (
            spread === null ||
            typeof spread !== 'object' ||
            Array.isArray(spread)
          ) {
            throw routeError(
              property,
              '认不出来的路由写法：... 只能展开对象',
            )
          }
          Object.assign(result, spread)
        } else {
          throw routeError(property, '认不出来的路由写法：对象成员')
        }
      }
      return result
    }
    if (ts.isArrowFunction(expr) || ts.isFunctionExpression(expr)) {
      return (...args: unknown[]): unknown => {
        const fnScope = createRouteScope(scope)
        expr.parameters.forEach((param, index) => {
          if (!ts.isIdentifier(param.name)) {
            throw routeError(
              param,
              '认不出来的路由写法：函数参数不能解构',
            )
          }
          fnScope.values.set(param.name.text, args[index])
        })
        if (ts.isBlock(expr.body)) {
          declareLocals(expr.body.statements, fnScope)
          let returned: unknown = undefined
          for (const statement of expr.body.statements) {
            if (ts.isReturnStatement(statement)) {
              returned = statement.expression
                ? evaluate(statement.expression, fnScope, seen)
                : undefined
            }
          }
          return returned
        }
        return evaluate(expr.body, fnScope, seen)
      }
    }
    if (ts.isCallExpression(expr)) {
      if (ts.isPropertyAccessExpression(expr.expression)) {
        const method = expr.expression.name.text
        if (
          method === 'filter' ||
          method === 'map' ||
          method === 'some' ||
          method === 'every' ||
          method === 'find'
        ) {
          const target = evaluate(expr.expression.expression, scope, seen)
          if (!Array.isArray(target)) {
            throw routeError(
              expr,
              '认不出来的路由写法：列表方法只能用在数组上',
            )
          }
          const arg = expr.arguments[0]
          if (
            !arg ||
            !(ts.isArrowFunction(arg) || ts.isFunctionExpression(arg))
          ) {
            throw routeError(
              expr,
              '认不出来的路由写法：列表方法需要回调函数',
            )
          }
          const callback = evaluate(arg, scope, seen) as (
            item: unknown,
            index: number,
            list: unknown[],
          ) => unknown
          if (method === 'filter') {
            return target.filter((item, index) =>
              Boolean(callback(item, index, target)),
            )
          }
          if (method === 'map') {
            return target.map((item, index) =>
              callback(item, index, target),
            )
          }
          if (method === 'some') {
            return target.some((item, index) =>
              Boolean(callback(item, index, target)),
            )
          }
          if (method === 'every') {
            return target.every((item, index) =>
              Boolean(callback(item, index, target)),
            )
          }
          return target.find((item, index) =>
            Boolean(callback(item, index, target)),
          )
        }
      }
      throw routeError(expr, '认不出来的路由写法')
    }
    if (ts.isBinaryExpression(expr)) {
      const token = expr.operatorToken.kind
      if (token === ts.SyntaxKind.AmpersandAmpersandToken) {
        const left = evaluate(expr.left, scope, seen)
        return left && evaluate(expr.right, scope, seen)
      }
      if (token === ts.SyntaxKind.BarBarToken) {
        const left = evaluate(expr.left, scope, seen)
        return left || evaluate(expr.right, scope, seen)
      }
      const left = evaluate(expr.left, scope, seen)
      const right = evaluate(expr.right, scope, seen)
      if (token === ts.SyntaxKind.EqualsEqualsEqualsToken) {
        return left === right
      }
      if (token === ts.SyntaxKind.ExclamationEqualsEqualsToken) {
        return left !== right
      }
      if (token === ts.SyntaxKind.EqualsEqualsToken) {
        // eslint-disable-next-line eqeqeq
        return left == right
      }
      if (token === ts.SyntaxKind.ExclamationEqualsToken) {
        // eslint-disable-next-line eqeqeq
        return left != right
      }
      if (token === ts.SyntaxKind.PlusToken) {
        if (typeof left === 'string' || typeof right === 'string') {
          return String(left) + String(right)
        }
        return Number(left) + Number(right)
      }
      throw routeError(expr, '认不出来的路由写法：运算符')
    }
    if (ts.isPrefixUnaryExpression(expr)) {
      const value = evaluate(expr.operand, scope, seen)
      if (expr.operator === ts.SyntaxKind.ExclamationToken) return !value
      if (expr.operator === ts.SyntaxKind.MinusToken) return -Number(value)
      if (expr.operator === ts.SyntaxKind.PlusToken) return Number(value)
      throw routeError(expr, '认不出来的路由写法：一元运算符')
    }
    if (ts.isConditionalExpression(expr)) {
      return evaluate(expr.condition, scope, seen)
        ? evaluate(expr.whenTrue, scope, seen)
        : evaluate(expr.whenFalse, scope, seen)
    }
    throw routeError(expr, '认不出来的路由写法')
  }

  function addRoute(rawPath: string): void {
    if (rawPath === '*') return
    if (!rawPath.startsWith('/')) {
      throw new Error(`路由地址必须以 / 开头：${rawPath}`)
    }
    if (rawPath.endsWith('/*')) {
      const base = rawPath.slice(0, -2)
      routes.add(base === '' ? '/' : base)
      for (const subPath of wildcardPaths(base)) routes.add(subPath)
      return
    }
    routes.add(rawPath)
  }

  function resolveRoutePath(parentPath: string, rawPath: string): string {
    if (rawPath === '*') return '*'
    if (rawPath.startsWith('/')) return rawPath
    if (parentPath === '' || parentPath === '/') return `/${rawPath}`
    return `${parentPath.replace(/\/+$/, '')}/${rawPath}`
  }

  function evaluatePathAttribute(
    attribute: ts.JsxAttribute,
    scope: RouteScope,
  ): string {
    const initializer = attribute.initializer
    if (!initializer) {
      throw routeError(attribute, '认不出来的路由写法：path 没有值')
    }
    let value: unknown
    if (ts.isStringLiteral(initializer)) {
      value = initializer.text
    } else if (ts.isJsxExpression(initializer)) {
      if (!initializer.expression) {
        throw routeError(initializer, '认不出来的路由写法：path 是空表达式')
      }
      value = evaluate(initializer.expression, scope, new Set())
    } else {
      throw routeError(attribute, '认不出来的路由写法：path 的值')
    }
    if (typeof value !== 'string' || value === '') {
      throw routeError(
        attribute,
        `认不出来的路由写法：path=${attribute.getText(sourceFile)}`,
      )
    }
    return value
  }

  function jsxTagText(
    node: ts.JsxElement | ts.JsxSelfClosingElement,
  ): string {
    const tag = ts.isJsxElement(node)
      ? node.openingElement.tagName
      : node.tagName
    return tag.getText(sourceFile)
  }

  function containsRouteJsx(node: ts.Node): boolean {
    let found = false
    const visit = (child: ts.Node): void => {
      if (found) return
      if (
        (ts.isJsxElement(child) || ts.isJsxSelfClosingElement(child)) &&
        jsxTagText(child) === 'Route'
      ) {
        found = true
        return
      }
      ts.forEachChild(child, visit)
    }
    visit(node)
    return found
  }

  function bindParameter(
    name: ts.BindingName,
    value: unknown,
    scope: RouteScope,
  ): void {
    if (!ts.isIdentifier(name)) {
      throw routeError(name, '认不出来的路由写法：回调参数不能解构')
    }
    scope.values.set(name.text, value)
  }

  function tryVisitMappedRoutes(
    node: ts.CallExpression,
    scope: RouteScope,
    parentPath: string,
  ): boolean {
    if (!ts.isPropertyAccessExpression(node.expression)) return false
    const method = node.expression.name.text
    if (method !== 'map' && method !== 'flatMap') return false
    const callback = node.arguments[0]
    if (
      !callback ||
      !(ts.isArrowFunction(callback) || ts.isFunctionExpression(callback))
    ) {
      return false
    }
    if (!containsRouteJsx(callback)) return false
    const receiver = evaluate(
      node.expression.expression,
      scope,
      new Set(),
    )
    if (!Array.isArray(receiver)) {
      throw routeError(
        node,
        '认不出来的路由写法：路由列表展开需要数组',
      )
    }
    for (let index = 0; index < receiver.length; index += 1) {
      const childScope = createRouteScope(scope)
      callback.parameters.forEach((param, paramIndex) => {
        bindParameter(
          param.name,
          paramIndex === 0
            ? receiver[index]
            : paramIndex === 1
              ? index
              : undefined,
          childScope,
        )
      })
      visitNode(callback.body, childScope, parentPath)
    }
    return true
  }

  function handleRoute(
    element: ts.JsxElement | ts.JsxSelfClosingElement,
    scope: RouteScope,
    parentPath: string,
  ): void {
    const opening = ts.isJsxElement(element)
      ? element.openingElement
      : element
    let pathAttribute: ts.JsxAttribute | null = null
    let hasIndex = false
    for (const property of opening.attributes.properties) {
      if (ts.isJsxSpreadAttribute(property)) {
        throw routeError(
          property,
          '认不出来的路由写法：Route 的属性用了展开',
        )
      }
      const name = property.name.getText(sourceFile)
      if (name === 'path') pathAttribute = property
      if (name === 'index') hasIndex = true
    }
    if (hasIndex && pathAttribute !== null) {
      throw routeError(
        element,
        '认不出来的路由写法：Route 同时写了 index 和 path',
      )
    }
    let nextParentPath = parentPath
    if (hasIndex) {
      const indexPath = parentPath === '' ? '/' : parentPath
      addRoute(indexPath)
      nextParentPath = indexPath
    } else if (pathAttribute !== null) {
      const rawPath = evaluatePathAttribute(pathAttribute, scope)
      const resolved = resolveRoutePath(parentPath, rawPath)
      if (resolved === '*') {
        nextParentPath = ''
      } else {
        addRoute(resolved)
        nextParentPath = resolved.endsWith('/*')
          ? resolved.slice(0, -2)
          : resolved
      }
    }
    if (ts.isJsxElement(element)) {
      for (const child of element.children) {
        visitNode(child, scope, nextParentPath)
      }
    }
  }

  function visitNode(
    node: ts.Node,
    scope: RouteScope,
    parentPath: string,
  ): void {
    if (ts.isBlock(node)) {
      const blockScope = createRouteScope(scope)
      declareLocals(node.statements, blockScope)
      for (const statement of node.statements) {
        visitNode(statement, blockScope, parentPath)
      }
      return
    }
    if (ts.isVariableStatement(node)) {
      for (const declaration of node.declarationList.declarations) {
        if (declaration.initializer) {
          visitNode(declaration.initializer, scope, parentPath)
        }
      }
      return
    }
    if (ts.isFunctionDeclaration(node)) {
      if (node.body) {
        const fnScope = createRouteScope(scope)
        visitNode(node.body, fnScope, parentPath)
      }
      return
    }
    if (ts.isArrowFunction(node) || ts.isFunctionExpression(node)) {
      const fnScope = createRouteScope(scope)
      visitNode(node.body, fnScope, parentPath)
      return
    }
    if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node)) {
      if (jsxTagText(node) === 'Route') {
        handleRoute(node, scope, parentPath)
        return
      }
      if (ts.isJsxElement(node)) {
        for (const child of node.children) {
          visitNode(child, scope, parentPath)
        }
      }
      return
    }
    if (ts.isJsxFragment(node)) {
      for (const child of node.children) {
        visitNode(child, scope, parentPath)
      }
      return
    }
    if (ts.isJsxExpression(node)) {
      if (!node.expression) return
      if (
        ts.isCallExpression(node.expression) &&
        tryVisitMappedRoutes(node.expression, scope, parentPath)
      ) {
        return
      }
      visitNode(node.expression, scope, parentPath)
      return
    }
    if (ts.isCallExpression(node)) {
      if (tryVisitMappedRoutes(node, scope, parentPath)) return
    }
    ts.forEachChild(node, (child) => {
      visitNode(child, scope, parentPath)
    })
  }

  const nav = readNavData(readText('src/app/nav.ts'))
  const rootScope = createRouteScope(null)
  rootScope.values.set('PAGES', nav.pages)
  rootScope.values.set('PAGE_LIST', Object.values(nav.pages))
  rootScope.values.set('SETTINGS_CATEGORIES', nav.categories)
  declareLocals(sourceFile.statements, rootScope)
  for (const statement of sourceFile.statements) {
    visitNode(statement, rootScope, '')
  }
  if (routes.size === 0) {
    throw routeError(sourceFile, '没从 App.tsx 里数出路由')
  }
  return [...routes].sort()
}

interface KnownRoute {
  path: string
  /** 这条页面在端到端测试里怎么打开（写清楚前置条件，方便以后核对）。 */
  howToOpen: string
}

/** 固定的全部页面路由清单；代码里多一条或少一条，下面的测试都会红。 */
const KNOWN_ROUTES: readonly KnownRoute[] = [
  { path: '/', howToOpen: '直接打开；登录后看今天页，没登录跳到登录页' },
  { path: '/calendar', howToOpen: '登录后打开；需要日历权限和模拟数据' },
  {
    path: '/calendar/flower-stats',
    howToOpen: '登录后打开；周期统计页（空记录）',
  },
  { path: '/study', howToOpen: '登录后打开；底部导航的学习页（打卡）' },
  { path: '/study/habits', howToOpen: '登录后打开；学习页的「管理」' },
  { path: '/study/life', howToOpen: '登录后打开；学习页的「生活记录」小格子（即将推出）' },
  { path: '/study/pomodoro', howToOpen: '登录后打开；学习页的「番茄钟」小格子（即将推出）' },
  { path: '/study/review', howToOpen: '登录后打开；学习页的「复习」小格子（即将推出）' },
  { path: '/study/memo', howToOpen: '登录后打开；学习页的「备忘」小格子（即将推出）' },
  { path: '/social', howToOpen: '登录后打开；底部导航的「即将推出」页' },
  { path: '/me', howToOpen: '登录后打开；「我的」页' },
  { path: '/login', howToOpen: '没登录时直接打开；登录页' },
  {
    path: '/register',
    howToOpen: '没登录时直接打开；邀请码注册页（登录后显示已经登录）',
  },
  { path: '/recover', howToOpen: '没登录时直接打开；找回账号页' },
  { path: '/setup', howToOpen: '第一次设置时直接打开；/api/setup/status 返回 needed=true' },
  {
    path: '/settings/categories',
    howToOpen: '登录后打开；分类页',
  },
  {
    path: '/settings/appearance',
    howToOpen: '登录后打开；外观设置分类页',
  },
  {
    path: '/settings/colors',
    howToOpen: '登录后打开；外观的颜色第三级页',
  },
  {
    path: '/settings/done-place',
    howToOpen: '登录后打开；外观的做完以后第三级页',
  },
  {
    path: '/settings/calendar-look',
    howToOpen: '登录后打开；外观的日历样子第三级页',
  },
  {
    path: '/settings/install',
    howToOpen: '登录后打开；添加到桌面页',
  },
  {
    path: '/settings/festival',
    howToOpen: '登录后打开；节日装扮页',
  },
  {
    path: '/settings/reminders',
    howToOpen: '登录后打开；提醒设置分类页',
  },
  {
    path: '/settings/schedule',
    howToOpen: '登录后打开；日历和课表分类页',
  },
  {
    path: '/settings/flower',
    howToOpen: '登录后打开；花期设置页',
  },
  {
    path: '/settings/account-data',
    howToOpen: '登录后打开；账号和数据分类页',
  },
  {
    path: '/settings/navigation',
    howToOpen: '登录后打开；「即将推出」的设置子页',
  },
  {
    path: '/settings/push',
    howToOpen: '登录后打开；微信推送页（通配子路由的入口）',
  },
  {
    path: '/settings/push/clawbot',
    howToOpen: '登录后打开；微信推送 ClawBot 子页',
  },
  {
    path: '/settings/push/clawbot/bind',
    howToOpen: '登录后打开；ClawBot 扫码绑定页',
  },
  {
    path: '/settings/push/serverchan',
    howToOpen: '登录后打开；Server酱子页',
  },
  {
    path: '/settings/push/serverchan/bind',
    howToOpen: '登录后打开；Server酱绑定页',
  },
  {
    path: '/settings/notifications',
    howToOpen: '登录后打开；消息提醒页',
  },
  {
    path: '/settings/semester',
    howToOpen: '登录后打开；「即将推出」的设置子页',
  },
  {
    path: '/settings/timetable-import',
    howToOpen: '登录后打开；「即将推出」的设置子页',
  },
  {
    path: '/settings/holidays',
    howToOpen: '登录后打开；「即将推出」的设置子页',
  },
  {
    path: '/settings/account',
    howToOpen: '登录后打开；账号与安全页',
  },
  {
    path: '/settings/data',
    howToOpen: '登录后打开；「即将推出」的设置子页',
  },
  {
    path: '/admin',
    howToOpen: '管理员登录后打开；管理分类页',
  },
  {
    path: '/admin/users',
    howToOpen: '管理员登录后打开；邀请码和用户页',
  },
  {
    path: '/design',
    howToOpen: '管理员登录后打开；组件展示页',
  },
]

function baseURLOf(testInfo: {
  project: { use: { baseURL?: unknown } }
}): string {
  const value = testInfo.project.use.baseURL
  if (typeof value !== 'string') throw new Error('测试项目缺少 baseURL')
  return value
}

interface ExternalRequest {
  page: string
  url: string
}

interface RequestTracker {
  setPage: (label: string) => void
  check: () => void
}

/** 记录页面上发出的每个请求，只允许协议、主机、端口都和测试网站一样。 */
function trackRequestsOnlyToSelf(page: Page, baseURL: string): RequestTracker {
  const ownOrigin = new URL(baseURL).origin
  const external: ExternalRequest[] = []
  let currentPage = '打开页面前'

  page.on('request', (request) => {
    const url = request.url()
    if (url.startsWith('data:') || url.startsWith('blob:')) return
    let parsed: URL
    try {
      parsed = new URL(url)
    } catch {
      external.push({ page: currentPage, url })
      return
    }
    if (parsed.protocol === 'about:') return
    if (parsed.origin !== ownOrigin) {
      external.push({ page: currentPage, url })
    }
  })

  return {
    setPage(label) {
      currentPage = label
    },
    check() {
      const detail = external
        .map((item) => `页面「${item.page}」连了 ${item.url}`)
        .join('\n')
      expect(external, detail).toEqual([])
    },
  }
}

async function mockSignedIn(
  page: Page,
  user: MockUser,
  fakePrefs: FakePrefs,
): Promise<void> {
  await mockPrefsApi(page, fakePrefs)
  await mockCalendarApi(page)
  await mockPushApi(page)
  await page.route('**/api/period**', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: '{"cycles":[],"symptoms":[],"logs":[]}',
    }),
  )
  await page.route('**/api/auth/me', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ user, prefs: fakePrefs.authPrefs() }),
    }),
  )
  await page.route('**/api/auth/recovery-codes', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: '{"remaining":7}',
    }),
  )
  await page.route('**/api/auth/password', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: '{"ok":true}',
    }),
  )
  await page.route('**/api/auth/logout', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: '{"ok":true}',
    }),
  )
  await page.route('**/api/setup/status', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: '{"needed":false}',
    }),
  )
  await page.route('**/api/admin/people', (route) =>
    route.fulfill({
      status: user.role === 'admin' ? 200 : 403,
      contentType: 'application/json',
      body:
        user.role === 'admin'
          ? JSON.stringify({
              users: [
                {
                  id: 'u-admin',
                  username: user.username,
                  role: 'admin',
                  createdAt: '2026-12-01T00:00:00.000Z',
                },
              ],
              invites: [],
            })
          : '{"error":{"code":"FORBIDDEN","message":"没有权限"}}',
    }),
  )
}

async function mockSignedOut(page: Page, setupNeeded: () => boolean): Promise<void> {
  await page.route('**/api/auth/me', (route) =>
    route.fulfill({
      status: 401,
      contentType: 'application/json',
      body: '{"error":{"code":"UNAUTHORIZED","message":"请先登录"}}',
    }),
  )
  await page.route('**/api/setup/status', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ needed: setupNeeded() }),
    }),
  )
  await page.route('**/api/auth/recovery-codes', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: '{"remaining":7}',
    }),
  )
}

async function expectPageVisible(page: Page, label: string): Promise<void> {
  await expect(
    page.locator('#root main h1').first(),
    `页面「${label}」没有正常显示`,
  ).toBeVisible({ timeout: 15000 })
}

test.describe('网页只连自己网站', () => {
  test.describe.configure({ timeout: 120000 })

  test('固定路由清单和代码里的路由一致，多一条少一条都会报出来', () => {
    const known = KNOWN_ROUTES.map((route) => route.path)
    expect(new Set(known).size, `路由清单里有重复：${known.join(', ')}`).toBe(
      known.length,
    )
    for (const route of KNOWN_ROUTES) {
      expect(
        route.howToOpen.trim().length,
        `路由「${route.path}」没写怎么打开`,
      ).toBeGreaterThan(0)
    }
    const fromCode = collectRoutesFromSource(readText('src/App.tsx'))
    const extra = fromCode.filter((path) => !known.includes(path))
    const missing = known.filter((path) => !fromCode.includes(path))
    const detail = [
      extra.length > 0 ? `代码里新增、清单里没有的路由：${extra.join(', ')}` : '',
      missing.length > 0 ? `清单里有、代码里没数到的路由：${missing.join(', ')}` : '',
    ]
      .filter((line) => line.length > 0)
      .join('\n')
    expect({ extra, missing }, detail).toEqual({ extra: [], missing: [] })
  })

  test('路由提取器能数出变量、嵌套、index 和列表展开，认不出来的写法会报错', () => {
    const sample = `
      export function Demo() {
        const extra = '/variable'
        const list = [{ path: '/from-list-a' }, { path: '/from-list-b' }]
        return (
          <Routes>
            <Route path="/outer">
              <Route path="nested" element={null} />
              <Route index element={null} />
              <Route path={extra} element={null} />
            </Route>
            <Route path={"/literal"} element={null} />
            {list.map((item) => (
              <Route path={item.path} element={null} />
            ))}
          </Routes>
        )
      }
    `
    expect(collectRoutesFromSource(sample, '示例.tsx')).toEqual([
      '/from-list-a',
      '/from-list-b',
      '/literal',
      '/outer',
      '/outer/nested',
      '/variable',
    ])
    expect(() =>
      collectRoutesFromSource(
        '<Routes><Route path={buildPath()} element={null} /></Routes>',
        '示例.tsx',
      ),
    ).toThrow(/认不出来的路由写法/)
  })

  test('没登录时打开每一个页面，都不连外面', async ({ page }, testInfo) => {
    const tracker = trackRequestsOnlyToSelf(page, baseURLOf(testInfo))
    let setupNeeded = false
    await mockSignedOut(page, () => setupNeeded)
    const routes = KNOWN_ROUTES.map((route) => route.path).sort()
    const visited: string[] = []

    for (const route of routes) {
      const label = `没登录 ${route}`
      tracker.setPage(label)
      setupNeeded = route === '/setup'
      await page.goto(route)
      visited.push(route)
      await expectPageVisible(page, label)
      tracker.check()
    }

    expect(visited.sort()).toEqual(routes)
  })

  test('登录后打开每一个页面，点开日历月/列表/年、推送绑定和教程图、花期模式，都不连外面', async ({
    page,
  }, testInfo) => {
    const tracker = trackRequestsOnlyToSelf(page, baseURLOf(testInfo))
    await trackFlowerImages(page)
    const fakePrefs = createFakePrefs()
    await mockSignedIn(page, ADMIN, fakePrefs)
    const routes = KNOWN_ROUTES.map((route) => route.path).sort()
    const visited: string[] = []

    for (const route of routes) {
      const label = `登录后 ${route}`
      tracker.setPage(label)
      await page.goto(route)
      visited.push(route)
      await expectPageVisible(page, label)
      tracker.check()
    }
    expect(visited.sort()).toEqual(routes)

    // 日历：月、列表、年。
    tracker.setPage('日历：列表')
    await page.goto('/calendar')
    const yearButton = page.getByRole('button', {
      name: /^看 \d{4} 年的年历$/,
    })
    await expect(yearButton).toBeVisible({ timeout: 15000 })
    await page
      .getByRole('radiogroup', { name: '看哪种' })
      .getByRole('radio', { name: '列表', exact: true })
      .click()
    // 列表已经真的做出来了：确认列表容器出现，并且空数据时画出空状态而不是加载中或出错。
    await expect(page.locator('.hd-cal.hd-agenda')).toBeVisible()
    await expect(page.getByText('接下来没有安排')).toBeVisible()
    tracker.check()

    tracker.setPage('日历：月')
    await page
      .getByRole('radiogroup', { name: '看哪种' })
      .getByRole('radio', { name: '月', exact: true })
      .click()
    await expect(yearButton).toBeVisible()
    tracker.check()

    tracker.setPage('日历：年历')
    const yearLabel = (await yearButton.getAttribute('aria-label')) ?? ''
    const year = /(\d{4})/.exec(yearLabel)?.[1]
    expect(year).toBeTruthy()
    await yearButton.click()
    await expect(
      page.getByRole('heading', { name: `${year}年`, level: 1 }),
    ).toBeVisible({ timeout: 8000 })
    tracker.check()

    // 微信推送：绑定页二维码、六张教程图和预览图。
    tracker.setPage('微信推送：扫码绑定')
    // 前面逐个打开页面时可能存过二维码的 pending，先清掉，这里要看到新二维码。
    await page.evaluate(() => sessionStorage.clear())
    await page.goto('/settings/push/clawbot/bind')
    await expect(
      page.getByRole('heading', { name: '绑定微信', level: 1 }),
    ).toBeVisible({ timeout: 15000 })
    await page.getByRole('radio', { name: '在另一台' }).click()
    await expect(
      page.getByRole('img', { name: '绑定微信的二维码' }),
    ).toBeVisible()
    tracker.check()

    tracker.setPage('微信推送：看 SendKey 教程')
    await page.goto('/settings/push/serverchan/bind')
    await expect(
      page.getByRole('heading', { name: 'Server酱', level: 1 }),
    ).toBeVisible({ timeout: 15000 })
    await page
      .locator('.hd-row')
      .filter({ hasText: '微信里搜「方糖」，点进去' })
      .first()
      .click()
    for (let step = 1; step <= 6; step += 1) {
      const dialog = page.getByRole('dialog', {
        name: `第 ${step} 步，共 7 步`,
      })
      await expect(dialog).toBeVisible()
      await expect(dialog.locator('img')).toBeVisible()
      if (step < 6) {
        await dialog.getByRole('button', { name: '下一步' }).click()
      }
    }
    await page
      .getByRole('dialog')
      .getByRole('button', { name: '看好了' })
      .click()
    tracker.check()

    tracker.setPage('微信推送：提醒长什么样')
    await page
      .locator('.hd-row')
      .filter({ hasText: '提醒长什么样' })
      .first()
      .click()
    const messageDialog = page.getByRole('dialog', {
      name: '提醒长什么样，往下滑有 2 张',
    })
    await expect(messageDialog).toBeVisible()
    await expect(messageDialog.locator('figure.hd-shot img')).toHaveCount(2)
    await messageDialog.getByRole('button', { name: '看好了' }).click()
    tracker.check()

    tracker.setPage('微信推送：在微信里长什么样')
    await page.goto('/settings/push')
    await expect(
      page.getByRole('heading', { name: '微信推送', level: 1 }),
    ).toBeVisible({ timeout: 15000 })
    await page
      .locator('.hd-row')
      .filter({ hasText: '在微信里长什么样' })
      .first()
      .click()
    const whereDialog = page.getByRole('dialog', { name: '在微信里长这样' })
    await expect(whereDialog).toBeVisible()
    await expect(whereDialog.locator('figure.hd-shot img')).toHaveCount(1)
    await whereDialog.getByRole('button', { name: '看好了' }).click()
    tracker.check()

    // 花朵模式。
    tracker.setPage('组件展示页：花期模式')
    await page.goto('/design')
    await expect(
      page.getByRole('heading', { name: '小日子 · 组件展示页', level: 1 }),
    ).toBeVisible({ timeout: 15000 })
    await page
      .locator('#root [data-section="flower"] .hd-flower-btn')
      .click()
    await expect(page.locator('#root main')).toHaveAttribute(
      'data-mode',
      'flower',
    )
    await waitForFlowerImages(page)
    tracker.check()
  })

  test('节日装扮开着的那几天（时间固定圣诞）打开每一个页面，也不连外面', async ({
    page,
  }, testInfo) => {
    const tracker = trackRequestsOnlyToSelf(page, baseURLOf(testInfo))
    await page.clock.install({
      time: new Date('2026-12-25T10:00:00+08:00'),
    })
    const fakePrefs = createFakePrefs({
      effects: { ...DEFAULT_EFFECTS, festival: true, festivalPile: 'off' },
    })
    await mockSignedIn(page, ADMIN, fakePrefs)
    const routes = KNOWN_ROUTES.map((route) => route.path).sort()
    const visited: string[] = []

    for (const route of routes) {
      const label = `节日装扮 ${route}`
      tracker.setPage(label)
      await page.goto(route)
      visited.push(route)
      await expectPageVisible(page, label)
      tracker.check()
    }
    expect(visited.sort()).toEqual(routes)

    tracker.setPage('节日装扮：今天页装饰')
    await page.goto('/')
    await expect(page.locator('.hd-fest-line')).toBeVisible({ timeout: 15000 })
    await expect(page.locator('h1 .hd-fest-hat')).toHaveCount(1)
    tracker.check()
  })
})
