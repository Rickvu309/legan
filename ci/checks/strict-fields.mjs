import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

export const summary = 'browser STRICT fields in app/src/lib/remote/keys.js match server strictFields policies'
export const fix = 'keep STRICT in app/src/lib/remote/keys.js identical to the strictFields declared in server/src/modules/*/index.ts policy() calls.'

const CLIENT_FILE = 'app/src/lib/remote/keys.js'
const SERVER_MODULES = 'server/src/modules'

export function clientStrict(src) {
  const block = /export const STRICT\s*=\s*\{([\s\S]*?)\}/.exec(src)?.[1] ?? ''
  const out = {}
  for (const m of block.matchAll(/(\w+)\s*:\s*\[([^\]]*)\]/g)) {
    out[m[1]] = [...m[2].matchAll(/['"]([^'"]+)['"]/g)].map(x => x[1]).sort()
  }
  return out
}

export function serverStrict(moduleSources) {
  const out = {}
  for (const files of moduleSources) {
    const joined = Array.isArray(files) ? files.join('\n') : files
    const consts = Object.fromEntries([...joined.matchAll(/(?:export\s+)?const\s+([A-Z_]+)\s*=\s*['"]([^'"]+)['"]/g)].map(m => [m[1], m[2]]))
    for (const m of joined.matchAll(/\.policy\(\s*(?:['"]([^'"]+)['"]|([A-Z_]+))\s*,\s*\{([\s\S]*?)\}\s*\)/g)) {
      const collection = m[1] ?? consts[m[2]]
      const fields = /strictFields\s*:\s*\[([^\]]*)\]/.exec(m[3])?.[1]
      if (!collection || !fields) continue
      out[collection] = [...fields.matchAll(/['"]([^'"]+)['"]/g)].map(x => x[1]).sort()
    }
  }
  return out
}

export function compareStrict(client, server) {
  const problems = []
  const keys = [...new Set([...Object.keys(client), ...Object.keys(server)])].sort()
  for (const key of keys) {
    const c = client[key]
    const s = server[key]
    if (!c) problems.push(`server declares strictFields for "${key}" (${s.join(', ')}) missing from ${CLIENT_FILE}`)
    else if (!s) problems.push(`${CLIENT_FILE} declares STRICT.${key} (${c.join(', ')}) with no matching server policy`)
    else if (c.join(',') !== s.join(',')) problems.push(`STRICT.${key} differs: client=[${c.join(', ')}] vs server=[${s.join(', ')}]`)
  }
  return problems
}

export function check({ root }) {
  const client = clientStrict(readFileSync(join(root, CLIENT_FILE), 'utf8'))
  const dir = join(root, SERVER_MODULES)
  const moduleSources = readdirSync(dir, { withFileTypes: true })
    .filter(d => d.isDirectory())
    .map(d => {
      const modDir = join(dir, d.name)
      return readdirSync(modDir)
        .filter(f => f.endsWith('.ts') && !f.endsWith('.test.ts'))
        .map(f => readFileSync(join(modDir, f), 'utf8'))
    })
  return compareStrict(client, serverStrict(moduleSources))
}
