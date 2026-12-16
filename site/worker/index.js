import { handleEmail } from './email.js'
import { APP_HEADERS } from './headers.js'

const CANONICAL_HOST = 'legan.app'

export default {
  async fetch(request, env) {
    const url = new URL(request.url)

    if (url.hostname === 'www.' + CANONICAL_HOST) {
      url.hostname = CANONICAL_HOST
      return Response.redirect(url.toString(), 301)
    }

    if (url.pathname === '/api' || url.pathname.startsWith('/api/')) return proxy(request, env, url)

    if (isApp(url.pathname)) return app(env, url)

    if (url.pathname === '/login' || url.pathname === '/login/') {
      const page = await env.ASSETS.fetch(new URL('/login', url))
      return withHeaders(page, { 'cache-control': 'no-store' })
    }

    return env.ASSETS.fetch(request)
  },

  async email(message, env) {
    await handleEmail(message, env)
  },
}

const isApp = path => path === '/app' || path.startsWith('/app/')

function withHeaders(response, extra) {
  const headers = new Headers(response.headers)
  for (const [name, value] of Object.entries(extra)) headers.set(name, value)
  return new Response(response.body, { status: response.status, headers })
}

async function app(env, url) {
  const file = /\/[^/]+\.[a-z0-9]+$/i.test(url.pathname)
  if (!file) {
    const page = await env.ASSETS.fetch(new URL('/app/', url))
    return withHeaders(page, { ...APP_HEADERS, 'cache-control': 'no-store' })
  }
  const asset = await env.ASSETS.fetch(new URL(url.pathname, url))
  if (!asset.ok) {
    return new Response('Not found', { status: 404, headers: { ...APP_HEADERS, 'cache-control': 'no-store', 'content-type': 'text/plain; charset=utf-8' } })
  }
  const immutable = url.pathname.startsWith('/app/assets/')
  return withHeaders(asset, { ...APP_HEADERS, 'cache-control': immutable ? 'public, max-age=31536000, immutable' : 'public, max-age=3600' })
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
