import { existsSync, readFileSync } from 'node:fs'
import { extname, join, normalize } from 'node:path'
import siteWorker from '../../../site/worker/index.js'
import { serveWorker } from '../../local-site.mjs'
import { appsIn, hostOf, placesOf } from '../../ops/release/address.mjs'
import { PRODUCTS as LISTED } from '../../../site/products.js'
import { REST, nameOf, readList, settingOf } from '../../products.mjs'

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

export async function startSite({ port = 0, backend, assets, passThrough = null, headers, worker = siteWorker, products = LISTED, twoAddresses = false, edgeSecret = '' }) {
  const env = { ASSETS: assets, BACKEND_ORIGIN: backend, EDGE_SECRET: edgeSecret }
  let release = null
  let held = null
  const holding = { fetch: async (request, at) => {
    if (held && new URL(request.url).pathname.startsWith('/kept')) await held
    return worker.fetch(request, at)
  } }
  const server = await serveWorker(env, { port, passThrough, headers, worker: twoAddresses ? holding : worker })
  const close = () => new Promise(resolve => {
    server.close(resolve)
    server.closeAllConnections()
  })
  const at = host => `http://${host}:${server.address().port}`
  const one = { origin: at('localhost'), computers: at('localhost'), port: server.address().port, close }
  if (!twoAddresses) return one
  const list = readList(join(import.meta.dirname, '../../..'))
  const apps = Object.fromEntries(placesOf(appsIn(list)).map(({ address }) => [nameOf(address), at(hostOf(address).replace(hostOf(list.site), 'legan.localhost'))]))
  Object.assign(env, { SITE_ORIGIN: at('legan.localhost'), ...Object.fromEntries(Object.entries(apps).map(([key, address]) => [settingOf(key), address])) })
  const holdKept = on => {
    release?.()
    held = on ? new Promise(resolve => (release = resolve)) : null
  }
  const move = to => {
    if (to !== 'off' || env.TASK_MOVE) env.TASK_MOVE = to === 'off' ? 'back' : to
    if (to === 'split') env.SPLIT_SINCE ??= Date.now()
    else delete env.SPLIT_SINCE
    return env.TASK_MOVE ?? 'never'
  }
  const moveNext = to => {
    const main = products.find(product => product.pages === REST)
    const [before, ...older] = main.oldAddresses
    if (!main.nextAddress && before) Object.assign(main, { address: before, nextAddress: main.address, oldAddresses: older })
    if (to === 'off') delete env.NEXT_ADDRESS
    else env.NEXT_ADDRESS = to
    return to
  }
  const open = (key, isOpen) => {
    products.find(product => product.key === key).open = isOpen
    return isOpen ? `${key} is open` : `${key} is closed`
  }
  return { ...one, origin: env.SITE_ORIGIN, apps, move, moveNext, open, holdKept }
}

export function buildFailure(output) {
  const lines = String(output ?? '').split('\n').map(line => line.trim()).filter(Boolean)
  const errors = [...new Set(lines.filter(line => /^(?:\w*Error:|error during build|✗|\[plugin )/.test(line)))]
  return (errors.length ? errors : lines.slice(-3)).join(' / ')
}
