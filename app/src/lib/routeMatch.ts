type Params = Record<string, string>

export function match(pattern: string, path: string): Params | null {
  return matchParts(segments(pattern), segments(path))
}

const segments = (path: string) => path.split('/').filter(Boolean)

function matchParts(a: string[], b: string[]): Params | null {
  if (a.length !== b.length) return null
  const params: Params = {}
  for (let i = 0; i < a.length; i++) {
    const want = a[i]!, got = b[i]!
    if (want.startsWith(':')) { try { params[want.slice(1)] = decodeURIComponent(got) } catch { return null } }
    else if (want !== got) return null
  }
  return params
}

const specificity = (parts: string[]) => parts.reduce((n, segment) => n + (segment.startsWith(':') ? 1 : 3), 0)

export function pageResolver<R extends { path: string }>(routes: readonly R[]): (path: string) => { route: R; params: Params } | null {
  const ordered = routes.map(route => {
    const parts = segments(route.path)
    return { route, parts, score: specificity(parts) }
  }).sort((a, b) => b.score - a.score)
  return path => {
    const input = segments(path)
    for (const { route, parts } of ordered) {
      const params = matchParts(parts, input)
      if (params) return { route, params }
    }
    return null
  }
}
