export const LOGIN = '/login'
export const SLUG_MIN = 3
export const SLUG_MAX = 32
const FALLBACK = 'your-workspace'
const SHORT_SUFFIX = '-workspace'
const SHAPE = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/

export const basePath = slug => (slug ? '/' + slug : '')

export function workspaceAddress(slug, { pathname = '/', search = '', hash = '' } = {}) {
  const [, , ...rest] = pathname.split('/')
  const tail = rest.join('/')
  return basePath(slug) + (tail ? '/' + tail : '') + search + hash
}

export function loginAddress({ pathname = '/', search = '', hash = '' } = {}) {
  const here = pathname + search + hash
  return pathname === '/' || pathname === LOGIN ? LOGIN : `${LOGIN}?next=${encodeURIComponent(here)}`
}

export const slugText = text =>
  String(text).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')

const fit = base => (base.length < SLUG_MIN ? base + SHORT_SUFFIX : base).slice(0, SLUG_MAX).replace(/-+$/, '')

export function slugFromName(name, email) {
  const domain = (String(email).split('@')[1] ?? '').split('.')[0] ?? ''
  const base = slugText(name) || slugText(domain)
  return base ? fit(base) : FALLBACK
}

export const slugShaped = slug => typeof slug === 'string' && slug.length >= SLUG_MIN && slug.length <= SLUG_MAX && SHAPE.test(slug)

export function safeNext(next, origin) {
  if (typeof next !== 'string' || !next.startsWith('/') || next.startsWith('//') || next.includes('\\')) return null
  let url
  try {
    url = new URL(next, origin)
  } catch {
    return null
  }
  if (url.origin !== new URL(origin).origin) return null
  const first = url.pathname.split('/')[1] ?? ''
  if (first === 'login' || (!slugShaped(first) && first !== 'app')) return null
  return url.pathname + url.search + url.hash
}
