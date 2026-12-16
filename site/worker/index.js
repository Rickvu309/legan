import { handleEmail } from './email.js'

const CANONICAL_HOST = 'legan.app'

export default {
  async fetch(request, env) {
    const url = new URL(request.url)

    if (url.hostname === 'www.' + CANONICAL_HOST) {
      url.hostname = CANONICAL_HOST
      return Response.redirect(url.toString(), 301)
    }

    if (url.pathname === '/api' || url.pathname.startsWith('/api/')) return proxy(request, env, url)

    const product = productPage(url.pathname)
    if (product) {
      const page = await env.ASSETS.fetch(new URL(product, url))
      const headers = new Headers(page.headers)
      headers.set('cache-control', 'no-store')
      return new Response(page.body, { status: page.status, headers })
    }

    return env.ASSETS.fetch(request)
  },

  async email(message, env) {
    await handleEmail(message, env)
  },
}

export function productPage(path) {
  if (path === '/login' || path === '/login/') return '/login'
  if (path === '/app' || path.startsWith('/app/')) return '/app'
  return null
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
