import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const escaped = text => text.replace(/[-/\\^$*+?.()|[\]{}]/g, '\\$&')

export const fits = (pattern, path) => new RegExp('^' + pattern.split('*').map(escaped).join('.*') + '$').test(path)

export const readConfig = folder => JSON.parse(readFileSync(join(folder, 'wrangler.jsonc'), 'utf8'))

export function startsWorker(rules, path) {
  if (!Array.isArray(rules)) return rules === true
  if (rules.some(rule => rule.startsWith('!') && fits(rule.slice(1), path))) return false
  return rules.some(rule => !rule.startsWith('!') && fits(rule, path))
}

export function headersFile(rules) {
  return rules.toSorted(([a], [b]) => (a < b ? -1 : 1)).flatMap(([pattern, headers], at) => {
    const names = Object.keys(headers)
    return [pattern, ...(at ? names.map(name => `  ! ${name}`) : []), ...names.filter(name => headers[name] !== null).map(name => `  ${name}: ${headers[name]}`)]
  }).join('\n') + '\n'
}

export function applyHeaders(text, path, headers) {
  let matches = false
  const given = new Set()
  for (const line of text.split('\n').filter(Boolean)) {
    if (!line.startsWith(' ')) matches = fits(line, path)
    else if (!matches) continue
    else if (line.trim().startsWith('! ')) headers.delete(line.trim().slice(2))
    else {
      const at = line.indexOf(':')
      const name = line.slice(0, at).trim().toLowerCase()
      headers[given.has(name) ? 'append' : 'set'](name, line.slice(at + 1).trim())
      given.add(name)
    }
  }
  return headers
}

export function serveLikeCloudflare({ rules, free, headers, assets, worker }) {
  const files = {
    async fetch(input, init) {
      const request = new Request(input, init)
      const file = await assets.fetch(request)
      return new Response(file.body, { status: file.status, headers: applyHeaders(headers, new URL(request.url).pathname, new Headers(file.headers)) })
    },
  }
  return async (request, env = {}) => {
    const { pathname } = new URL(request.url)
    if (!startsWorker(rules, pathname) && free.some(pattern => fits(pattern, pathname))) {
      const file = await files.fetch(request.clone())
      if (file.status !== 404) return file
    }
    return worker.fetch(request, { ...env, ASSETS: files })
  }
}
