import redirects from './redirects.js'
import { DOCS_HEADERS, IMMUTABLE, REVALIDATE, SHORT } from './headers.js'

const VERSION = '/version.json'
const HASHED_DIRS = ['/assets/', '/fonts/']
const HASHED = /[.-][\w-]{8,}\.[a-z0-9]+$/i
const PAGEFIND = '/pagefind/'
const PAGEFIND_INDEX = /^\/pagefind\/(?:pagefind\.[\w-]+_[0-9a-f]{7,}\.pf_meta|(index|fragment|filter)\/[\w-]+_[0-9a-f]{7,}\.pf_\1)$/
const MARKDOWN = 'text/markdown; charset=utf-8'

export default {
  async fetch(request, env) {
    const url = new URL(request.url)
    const path = url.pathname

    const canonical = canonicalPath(path)
    if (canonical !== path) return moved(url, canonical)

    if (Object.hasOwn(redirects, path)) return moved(url, redirects[path])

    if (path === VERSION) return version(env, url)

    if (isPage(path)) {
      if (wantsMarkdown(request.headers.get('accept'))) {
        const markdown = await pageMarkdown(request, env, url)
        if (markdown) return markdown
      }
      return page(await fileOr404(request, env, url))
    }

    return asset(await fileOr404(request, env, url), path)
  },
}

export function canonicalPath(path) {
  if (path === '/') return path
  const trimmed = path.replace(/\/{2,}/g, '/').replace(/\/+$/, '')
  return trimmed || '/'
}

export const isPage = path => !/\.[^/]*$/.test(path.split('/').at(-1))

export function wantsMarkdown(accept) {
  const ranked = new Map()
  for (const [index, part] of String(accept || '').split(',').entries()) {
    const [type, ...params] = part.trim().toLowerCase().split(';').map(piece => piece.trim())
    if (!type || ranked.has(type)) continue
    const q = params.find(param => param.startsWith('q='))
    ranked.set(type, { q: q ? Number(q.slice(2)) : 1, index })
  }
  const markdown = ranked.get('text/markdown')
  if (!markdown || !(markdown.q > 0)) return false
  const html = ranked.get('text/html')
  if (!html || !(html.q > 0)) return true
  return markdown.q > html.q || (markdown.q === html.q && markdown.index < html.index)
}

export const markdownPaths = path => (path === '/' ? ['/index.md'] : [path + '.md', path + '/index.md'])

function moved(url, target) {
  const location = new URL(target, url)
  if (!location.search) location.search = url.search
  return new Response(null, { status: 301, headers: { location: location.toString(), 'cache-control': 'public, max-age=3600' } })
}

async function fileOr404(request, env, url) {
  const file = await env.ASSETS.fetch(request)
  if (file.status !== 404) return file
  const missing = await env.ASSETS.fetch(new Request(new URL('/404', url), { method: request.method === 'HEAD' ? 'HEAD' : 'GET' }))
  return missing.ok ? new Response(missing.body, { status: 404, headers: missing.headers }) : file
}

function withHeaders(response, extra) {
  const headers = new Headers(response.headers)
  for (const [name, value] of Object.entries(extra)) headers.set(name, value)
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers })
}

async function pageMarkdown(request, env, url) {
  for (const path of markdownPaths(url.pathname)) {
    const file = await env.ASSETS.fetch(new Request(new URL(path, url), { method: request.method, headers: request.headers }))
    if (file.ok || file.status === 304) return withHeaders(file, { ...DOCS_HEADERS, 'content-type': MARKDOWN, 'cache-control': REVALIDATE, vary: 'Accept' })
  }
  return null
}

function page(response) {
  const missing = response.status === 404
  return withHeaders(response, { ...DOCS_HEADERS, 'cache-control': missing ? 'no-store' : REVALIDATE, vary: 'Accept' })
}

function asset(response, path) {
  if (response.status === 404) return withHeaders(response, { ...DOCS_HEADERS, 'cache-control': 'no-store' })
  const extra = { ...DOCS_HEADERS, 'cache-control': cacheFor(path, response) }
  if (path.endsWith('.md')) extra['content-type'] = MARKDOWN
  return withHeaders(response, extra)
}

export const isPagefindIndex = path => PAGEFIND_INDEX.test(path)

export function cacheFor(path, response) {
  if (HASHED_DIRS.some(dir => path.startsWith(dir)) && HASHED.test(path)) return IMMUTABLE
  if (isPagefindIndex(path)) return IMMUTABLE
  if (path.startsWith(PAGEFIND)) return REVALIDATE
  if (/text\/html/.test(response?.headers.get('content-type') || '') || path.endsWith('.md')) return REVALIDATE
  return SHORT
}

async function version(env, url) {
  const file = await fileOr404(new Request(new URL(VERSION, url)), env, url)
  if (!file.ok) return withHeaders(file, { ...DOCS_HEADERS, 'cache-control': 'no-store' })
  return new Response(file.body, { headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' } })
}
