export const LOGIN = '/login'
export const SLUG_MIN = 3
export const SLUG_MAX = 32
const FALLBACK = 'your-workspace'
const SHORT_SUFFIX = '-workspace'
const SHAPE = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/

export const basePath = (slug: string | null | undefined): string => (slug ? '/' + slug : '')

type Where = { pathname?: string; search?: string; hash?: string }

export function workspaceAddress(slug: string | null | undefined, { pathname = '/', search = '', hash = '' }: Where = {}): string {
  const [, , ...rest] = pathname.split('/')
  const tail = rest.join('/')
  return basePath(slug) + (tail ? '/' + tail : '') + search + hash
}

export function loginAddress({ pathname = '/', search = '' }: Where = {}): string {
  return pathname === '/' || pathname === LOGIN ? LOGIN : `${LOGIN}?next=${encodeURIComponent(pathname + search)}`
}

export const slugText = (text: unknown): string =>
  String(text).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')

const fit = (base: string): string => (base.length < SLUG_MIN ? base + SHORT_SUFFIX : base).slice(0, SLUG_MAX).replace(/-+$/, '')

export function slugFromName(name: unknown, email: unknown): string {
  const domain = (String(email).split('@')[1] ?? '').split('.')[0] ?? ''
  const base = slugText(name) || slugText(domain)
  return base ? fit(base) : FALLBACK
}

export const slugShaped = (slug: unknown): slug is string => typeof slug === 'string' && slug.length >= SLUG_MIN && slug.length <= SLUG_MAX && SHAPE.test(slug)

export function safeNext(next: unknown, origin: string, isWorkspace: (slug: string) => boolean = slugShaped): string | null {
  if (typeof next !== 'string' || !next.startsWith('/') || next.startsWith('//') || next.includes('\\')) return null
  let url
  try {
    url = new URL(next, origin)
  } catch {
    return null
  }
  if (url.origin !== new URL(origin).origin) return null
  const first = url.pathname.split('/')[1] ?? ''
  if (first === 'login' || (!isWorkspace(first) && first !== 'app')) return null
  return url.pathname + url.search + url.hash
}
