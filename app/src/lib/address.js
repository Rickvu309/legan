export const LOGIN = '/login'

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
