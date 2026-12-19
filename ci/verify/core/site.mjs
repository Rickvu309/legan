import { existsSync, readFileSync } from 'node:fs'
import { extname, join, normalize } from 'node:path'
import { serveWorker } from '../../local-site.mjs'

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.txt': 'text/plain', '.png': 'image/png', '.webp': 'image/webp', '.json': 'application/json', '.sh': 'text/plain; charset=utf-8', '.ps1': 'text/plain; charset=utf-8', '.xml': 'application/xml; charset=utf-8' }

export function assetsFrom(dist) {
  return {
    async fetch(input) {
      const path = decodeURIComponent(new URL(input instanceof Request ? input.url : input).pathname)
      const candidates = path.endsWith('/') ? [path + 'index.html'] : [path, path + '.html']
      for (const candidate of candidates) {
        const file = join(dist, normalize(candidate))
        if (file.startsWith(dist) && existsSync(file) && extname(file)) {
          return new Response(readFileSync(file), { headers: { 'content-type': TYPES[extname(file)] || 'application/octet-stream' } })
        }
      }
      return new Response(readFileSync(join(dist, '404.html')), { status: 404, headers: { 'content-type': TYPES['.html'] } })
    },
  }
}

export async function startSite({ port = 0, backend, assets, passThrough = null, headers, worker }) {
  const server = await serveWorker({ ASSETS: assets, BACKEND_ORIGIN: backend, EDGE_SECRET: '' }, { port, passThrough, headers, ...(worker ? { worker } : {}) })
  const close = () => new Promise(resolve => {
    server.close(resolve)
    server.closeAllConnections()
  })
  return { origin: `http://localhost:${server.address().port}`, port: server.address().port, close }
}

export function buildFailure(output) {
  const lines = String(output ?? '').split('\n').map(line => line.trim()).filter(Boolean)
  const errors = [...new Set(lines.filter(line => /^(?:\w*Error:|error during build|✗|\[plugin )/.test(line)))]
  return (errors.length ? errors : lines.slice(-3)).join(' / ')
}
