import { createServer } from 'node:http'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { readFileSync, statSync } from 'node:fs'
import { extname, join, resolve, sep } from 'node:path'

const CONTENT_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
}

export interface StaticServer {
  url: string
  close: () => Promise<void>
}

export interface StaticServerOptions {
  siteDir: string
  headers: Readonly<Record<string, string>>
}

/** 起一个只给 CSP 测试用的小服务器，所有响应都带上和 _headers 一样的头。 */
export async function startStaticServer(
  options: StaticServerOptions,
): Promise<StaticServer> {
  const siteDir = resolve(options.siteDir)

  const server = createServer((request: IncomingMessage, response: ServerResponse) => {
    const send = (status: number, body: Buffer | string, contentType: string): void => {
      const payload = Buffer.isBuffer(body) ? body : Buffer.from(body, 'utf8')
      response.writeHead(status, {
        ...options.headers,
        'Content-Type': contentType,
        'Content-Length': payload.length,
      })
      if (request.method === 'HEAD') {
        response.end()
        return
      }
      response.end(payload)
    }

    const requestURL = new URL(
      request.url ?? '/',
      'http://127.0.0.1',
    )
    if (requestURL.pathname.startsWith('/api/')) {
      send(
        404,
        '{"error":{"code":"NOT_FOUND","message":"接口不存在"}}',
        CONTENT_TYPES['.json'] ?? 'application/json; charset=utf-8',
      )
      return
    }

    let pathname: string
    try {
      pathname = decodeURIComponent(requestURL.pathname)
    } catch {
      send(400, 'bad request', 'text/plain; charset=utf-8')
      return
    }

    const candidate = resolve(siteDir, `.${pathname}`)
    if (candidate !== siteDir && !candidate.startsWith(`${siteDir}${sep}`)) {
      send(403, 'forbidden', 'text/plain; charset=utf-8')
      return
    }

    let filePath = candidate
    let isFile: boolean
    try {
      isFile = statSync(candidate).isFile()
    } catch {
      isFile = false
    }
    if (!isFile) {
      // 没有扩展名的地址是前端路由，回落给 index.html。
      if (extname(pathname) !== '') {
        send(404, 'not found', 'text/plain; charset=utf-8')
        return
      }
      filePath = join(siteDir, 'index.html')
    }

    let body: Buffer
    try {
      body = readFileSync(filePath)
    } catch {
      send(404, 'not found', 'text/plain; charset=utf-8')
      return
    }
    const type =
      CONTENT_TYPES[extname(filePath).toLowerCase()] ??
      'application/octet-stream'
    send(200, body, type)
  })

  await new Promise<void>((resolveListen, rejectListen) => {
    server.once('error', rejectListen)
    server.listen(0, '127.0.0.1', () => resolveListen())
  })
  const address = server.address()
  if (!address || typeof address === 'string') {
    throw new Error('静态测试服务器没有拿到端口')
  }

  return {
    url: `http://127.0.0.1:${address.port}`,
    close: () =>
      new Promise<void>((resolveClose, rejectClose) => {
        server.close((error) => {
          if (error) rejectClose(error)
          else resolveClose()
        })
        server.closeAllConnections()
      }),
  }
}
