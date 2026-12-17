import rules from '../../server/src/modules/identity/address.json' with { type: 'json' }
import { safeNext, slugShaped } from '../../app/src/lib/address.js'
import { handleEmail } from './email.js'
import { APP_HEADERS, LOGIN_HEADERS } from './headers.js'

const CANONICAL_HOST = 'legan.app'
const SESSION_COOKIE = '__Host-legan_session'
const LOOKUP_TIMEOUT_MS = 1500
const APP_ASSETS = '/assets/app/'
const RESERVED = new Set(rules.reserved)
const PRIVATE_PAGE = { 'cache-control': 'private, no-cache', vary: 'cookie' }
const PRIVATE_REDIRECT = { 'cache-control': 'private, no-store', vary: 'cookie' }
const INSTALL_SCRIPTS = new Set(['/install.sh', '/install.ps1'])
const RUNNER = '/runner'
const RUNNER_FILE = /^\/runner\/\d+\.\d+\.\d+\/[\w-]+\.(mjs|json)$/
const DOWNLOAD_TYPES = { sh: 'text/plain; charset=utf-8', ps1: 'text/plain; charset=utf-8', mjs: 'text/javascript; charset=utf-8', json: 'application/json; charset=utf-8' }

export default {
  async fetch(request, env) {
    const url = new URL(request.url)

    if (url.hostname === 'www.' + CANONICAL_HOST) {
      url.hostname = CANONICAL_HOST
      return Response.redirect(url.toString(), 301)
    }

    if (url.pathname === '/api' || url.pathname.startsWith('/api/')) return proxy(request, env, url)

    if (url.pathname.startsWith(APP_ASSETS)) return appAsset(env, url)

    if (INSTALL_SCRIPTS.has(url.pathname) || url.pathname === RUNNER || url.pathname.startsWith(RUNNER + '/')) return download(request, env, url)

    if (url.pathname === '/') return landing(request, env, url)

    if (url.pathname === '/login' || url.pathname === '/login/') return login(request, env, url)

    if (url.pathname === '/app' || url.pathname.startsWith('/app/')) return oldAppAddress(request, env, url)

    if (isWorkspace(url.pathname.split('/')[1])) return shell(env, url)

    return env.ASSETS.fetch(request)
  },

  async email(message, env) {
    await handleEmail(message, env)
  },
}

const isWorkspace = segment => slugShaped(segment) && !RESERVED.has(segment)

function hasSession(request) {
  return (request.headers.get('cookie') || '').split(';').some(part => part.trim().startsWith(SESSION_COOKIE + '='))
}

async function lookup(request, env, url) {
  if (!hasSession(request)) return null
  const origin = (env.BACKEND_ORIGIN || '').trim()
  if (!origin) return null
  const headers = new Headers({ accept: 'application/json', cookie: request.headers.get('cookie') })
  if (env.EDGE_SECRET) headers.set('x-legan-edge', env.EDGE_SECRET)
  const clientIp = request.headers.get('cf-connecting-ip')
  if (clientIp) headers.set('x-legan-client-ip', clientIp)
  headers.set('x-forwarded-host', url.host)
  headers.set('x-forwarded-proto', url.protocol.replace(':', ''))
  try {
    const res = await fetch(new URL('/api/auth/session', origin), { headers, redirect: 'manual', signal: AbortSignal.timeout(LOOKUP_TIMEOUT_MS) })
    if (res.status !== 200) return null
    const body = await res.json()
    if (!body?.account) return null
    if (body.workspace === null) return { workspace: null }
    return slugShaped(body.workspace?.slug) ? { workspace: body.workspace } : null
  } catch {
    return null
  }
}

function redirect(url, path) {
  return new Response(null, { status: 302, headers: { location: new URL(path, url).toString(), ...PRIVATE_REDIRECT } })
}

async function landing(request, env, url) {
  const session = await lookup(request, env, url)
  if (session?.workspace) return redirect(url, '/' + session.workspace.slug)
  if (session) return redirect(url, '/login')
  return withHeaders(await env.ASSETS.fetch(new URL('/', url)), PRIVATE_PAGE)
}

async function login(request, env, url) {
  const session = await lookup(request, env, url)
  if (session?.workspace) return redirect(url, safeNext(url.searchParams.get('next'), url.origin) ?? '/' + session.workspace.slug)
  const page = await env.ASSETS.fetch(new URL(APP_ASSETS + 'login', url))
  if (!page.ok) return withHeaders(page, { 'cache-control': 'no-store' })
  return withHeaders(page, { ...LOGIN_HEADERS, vary: 'cookie', 'cache-control': 'private, no-store' })
}

async function oldAppAddress(request, env, url) {
  if (/\/[^/]+\.[a-z0-9]+$/i.test(url.pathname)) return notFound()
  const session = await lookup(request, env, url)
  if (session?.workspace) return redirect(url, '/' + session.workspace.slug + url.pathname.slice('/app'.length).replace(/^\/$/, '') + url.search)
  if (session) return redirect(url, '/login')
  return shell(env, url)
}

function withHeaders(response, extra) {
  const headers = new Headers(response.headers)
  for (const [name, value] of Object.entries(extra)) headers.set(name, value)
  return new Response(response.body, { status: response.status, headers })
}

async function shell(env, url) {
  const page = await env.ASSETS.fetch(new URL(APP_ASSETS, url))
  if (!page.ok) return withHeaders(page, { 'cache-control': 'no-store' })
  return withHeaders(page, { ...APP_HEADERS, 'cache-control': 'no-store' })
}

const notFound = () =>
  new Response('Not found', { status: 404, headers: { ...APP_HEADERS, 'cache-control': 'no-store', 'content-type': 'text/plain; charset=utf-8' } })

async function appAsset(env, url) {
  const name = url.pathname.slice(APP_ASSETS.length)
  if (!/^[\w.-]+\.[a-z0-9]+$/i.test(name) || name.endsWith('.html')) return notFound()
  const asset = await env.ASSETS.fetch(new URL(url.pathname, url))
  if (!asset.ok) return notFound()
  const hashed = /-[\w-]{8,}\.[a-z0-9]+$/i.test(name)
  return withHeaders(asset, { ...APP_HEADERS, 'cache-control': hashed ? 'public, max-age=31536000, immutable' : 'public, max-age=3600' })
}

async function download(request, env, url) {
  const fresh = INSTALL_SCRIPTS.has(url.pathname) || url.pathname === RUNNER + '/manifest.json'
  const versioned = RUNNER_FILE.test(url.pathname)
  const missing = () => new Response('Not found', { status: 404, headers: { 'cache-control': 'no-store', 'content-type': 'text/plain; charset=utf-8', 'x-content-type-options': 'nosniff' } })
  if ((!fresh && !versioned) || (request.method !== 'GET' && request.method !== 'HEAD')) return missing()
  const file = await env.ASSETS.fetch(new URL(url.pathname, url), { method: request.method })
  if (!file.ok) return missing()
  return withHeaders(file, {
    'content-type': DOWNLOAD_TYPES[url.pathname.split('.').at(-1)],
    'cache-control': fresh ? 'public, max-age=0, must-revalidate' : 'public, max-age=31536000, immutable',
    'x-content-type-options': 'nosniff',
  })
}

async function proxy(request, env, url) {
  const origin = (env.BACKEND_ORIGIN || '').trim()
  if (!origin) {
    return Response.json(
      { error: { code: 'backend_unavailable', message: 'The Legan backend is not connected yet. Try again soon.' } },
      { status: 503, headers: { 'cache-control': 'no-store' } },
    )
  }

  const target = new URL(url.pathname + url.search, origin)
  const headers = new Headers(request.headers)
  headers.delete('x-legan-edge')
  headers.delete('x-legan-client-ip')
  if (env.EDGE_SECRET) headers.set('x-legan-edge', env.EDGE_SECRET)
  const clientIp = request.headers.get('cf-connecting-ip')
  if (clientIp) headers.set('x-legan-client-ip', clientIp)
  headers.set('x-forwarded-host', url.host)
  headers.set('x-forwarded-proto', url.protocol.replace(':', ''))
  const hasBody = request.method !== 'GET' && request.method !== 'HEAD'

  return fetch(target, {
    method: request.method,
    headers,
    body: hasBody ? request.body : null,
    redirect: 'manual',
    duplex: 'half',
  })
}
