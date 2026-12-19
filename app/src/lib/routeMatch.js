export function match(pattern, path) {
  const a = pattern.split('/').filter(Boolean), b = path.split('/').filter(Boolean)
  if (a.length !== b.length) return null
  const params = {}
  for (let i = 0; i < a.length; i++) {
    if (a[i].startsWith(':')) { try { params[a[i].slice(1)] = decodeURIComponent(b[i]) } catch { return null } }
    else if (a[i] !== b[i]) return null
  }
  return params
}

const specificity = path => path.split('/').reduce((n, segment) => n + (segment.startsWith(':') ? 1 : segment ? 3 : 0), 0)

export function pageResolver(routes) {
  const ordered = [...routes].sort((a, b) => specificity(b.path) - specificity(a.path))
  return path => {
    for (const route of ordered) { const params = match(route.path, path); if (params) return { route, params } }
    return null
  }
}
