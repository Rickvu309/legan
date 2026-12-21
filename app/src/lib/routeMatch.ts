type Params = Record<string, string>

export function match(pattern: string, path: string): Params | null {
  const a = pattern.split('/').filter(Boolean), b = path.split('/').filter(Boolean)
  if (a.length !== b.length) return null
  const params: Params = {}
  for (let i = 0; i < a.length; i++) {
    const want = a[i]!, got = b[i]!
    if (want.startsWith(':')) { try { params[want.slice(1)] = decodeURIComponent(got) } catch { return null } }
    else if (want !== got) return null
  }
  return params
}

const specificity = (path: string): number => path.split('/').reduce((n, segment) => n + (segment.startsWith(':') ? 1 : segment ? 3 : 0), 0)

export function pageResolver<R extends { path: string }>(routes: readonly R[]): (path: string) => { route: R; params: Params } | null {
  const ordered = [...routes].sort((a, b) => specificity(b.path) - specificity(a.path))
  return path => {
    for (const route of ordered) { const params = match(route.path, path); if (params) return { route, params } }
    return null
  }
}
