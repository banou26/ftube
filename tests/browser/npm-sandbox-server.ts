import type { AddressInfo } from 'node:net'

import { existsSync, readFileSync, statSync } from 'node:fs'
import { createServer } from 'node:http'
import { extname, join, resolve } from 'node:path'

// Serves dist/ the way FKN serves a tenant: the package's main as the page's one module, under the tenant CSP.
const DIST = resolve(import.meta.dirname, '../../dist')
export const TENANT_CSP = "script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; object-src 'none'; base-uri 'self'"

const TYPES: Record<string, string> = {
  '.css': 'text/css',
  '.html': 'text/html; charset=utf-8',
  '.ico': 'image/x-icon',
  '.js': 'text/javascript',
  '.json': 'application/json',
  '.mjs': 'text/javascript',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.wasm': 'application/wasm',
  '.webmanifest': 'application/manifest+json',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
}

export const startSandboxServer = async () => {
  if (!existsSync(join(DIST, 'package.json'))) {
    throw new Error('dist/package.json is missing: run `npm run build:npm` first')
  }
  const pkg = JSON.parse(readFileSync(join(DIST, 'package.json'), 'utf8')) as { main?: string }
  if (!pkg.main) throw new Error('dist/package.json has no main')
  const shellHtml = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>FKN Sandbox</title>
    <script type="module" src="/${pkg.main}"></script>
  </head>
  <body></body>
</html>`

  const server = createServer((request, response) => {
    const pathname = decodeURIComponent(new URL(request.url ?? '/', 'http://localhost').pathname)
    if (pathname === '/' || pathname === '/index.html' || !extname(pathname)) {
      response.writeHead(200, {
        'content-type': 'text/html; charset=utf-8',
        'content-security-policy': TENANT_CSP,
        'cache-control': 'no-store',
      })
      response.end(shellHtml)
      return
    }
    const rel = pathname.replace(/^\/+/, '')
    const full = !pathname.includes('..') ? join(DIST, rel) : ''
    if (!full || !existsSync(full) || !statSync(full).isFile()) {
      response.writeHead(404, {
        'content-type': 'text/plain',
        'content-security-policy': TENANT_CSP,
      })
      response.end('Not found')
      return
    }
    response.writeHead(200, {
      'content-type': TYPES[extname(full)] ?? 'application/octet-stream',
      'content-security-policy': TENANT_CSP,
      'cache-control': 'public, max-age=31536000, immutable',
    })
    response.end(readFileSync(full))
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  const origin = `http://ftube.sdbx.localhost:${(server.address() as AddressInfo).port}`
  const close = () => new Promise<void>((done) => server.close(() => done()))
  return { origin, pkgMain: pkg.main, close }
}
