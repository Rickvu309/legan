import { readdirSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'

const { parseSync } = createRequire(new URL('../../app/package.json', import.meta.url))('oxc-parser')

export const summary = 'browser STRICT fields in app/src/lib/remote/keys.ts match server strictFields policies'
export const fix = 'keep STRICT in app/src/lib/remote/keys.ts identical to the strictFields declared in server/src/modules/*/index.ts policy() calls.'

const CLIENT_FILE = 'app/src/lib/remote/keys.ts'
const SERVER_MODULES = 'server/src/modules'

function walk(node, visit) {
  if (!node || typeof node !== 'object') return
  visit(node)
  for (const value of Object.values(node)) {
    if (Array.isArray(value)) for (const item of value) walk(item, visit)
    else if (value && typeof value === 'object' && 'type' in value) walk(value, visit)
  }
}

function stringValue(node, consts = {}) {
  if (!node) return null
  if (node.type === 'Literal' && typeof node.value === 'string') return node.value
  if (node.type === 'TemplateLiteral' && !node.expressions.length) return node.quasis[0]?.value?.cooked ?? null
  if (node.type === 'Identifier' && node.name in consts) return consts[node.name]
  return null
}

function propName(prop) {
  if (prop.key?.type === 'Identifier') return prop.key.name
  if (prop.key?.type === 'Literal' && typeof prop.key.value === 'string') return prop.key.value
  return null
}

function stringArray(node) {
  if (node?.type !== 'ArrayExpression') return null
  const items = []
  for (const el of node.elements) {
    const val = stringValue(el)
    if (val === null) return null
    items.push(val)
  }
  return items.sort()
}

function unwrap(node) {
  while (node && (node.type === 'TSAsExpression' || node.type === 'TSSatisfiesExpression' || node.type === 'ParenthesizedExpression')) node = node.expression
  return node
}

export function clientStrict(src) {
  const { program } = parseSync('keys.ts', src)
  const out = {}
  for (const stmt of program.body) {
    const decl = stmt.type === 'ExportNamedDeclaration' ? stmt.declaration : stmt
    if (decl?.type !== 'VariableDeclaration') continue
    for (const d of decl.declarations) {
      const init = unwrap(d.init)
      if (d.id?.type !== 'Identifier' || d.id.name !== 'STRICT' || init?.type !== 'ObjectExpression') continue
      for (const prop of init.properties) {
        if (prop.type !== 'Property') continue
        const key = propName(prop)
        const vals = stringArray(unwrap(prop.value))
        if (key && vals) out[key] = vals
      }
    }
  }
  return out
}

function moduleConstants(asts, parse) {
  const consts = {}
  for (const [i, ast] of asts.entries()) {
    walk(ast ?? parse(i), node => {
      if (node.type === 'VariableDeclarator' && node.id?.type === 'Identifier') {
        const val = stringValue(node.init)
        if (val !== null) consts[node.id.name] = val
      }
    })
  }
  return consts
}

export function serverStrict(moduleSources) {
  const out = {}
  const unresolved = []
  for (const files of moduleSources) {
    const list = Array.isArray(files) ? files : [files]
    const parse = i => parseSync(`mod_${i}.ts`, list[i]).program
    const asts = list.map((src, i) => /policy|\\u/.test(src) ? parse(i) : null)
    let consts
    for (const ast of asts) {
      if (!ast) continue
      walk(ast, node => {
        if (node.type !== 'CallExpression') return
        if (node.callee?.type !== 'MemberExpression' || node.callee.property?.type !== 'Identifier' || node.callee.property.name !== 'policy') return
        const [firstArg, secondArg] = node.arguments ?? []
        if (secondArg?.type !== 'ObjectExpression') {
          unresolved.push('policy() options must be an inline object literal so strictFields can be verified')
          return
        }
        if (secondArg.properties.some(p => p.type === 'SpreadElement')) {
          unresolved.push('policy() options may not use object spread so strictFields cannot be hidden or overridden')
          return
        }
        const strictProp = secondArg.properties.find(p => p.type === 'Property' && propName(p) === 'strictFields')
        if (!strictProp) return
        if (firstArg?.type === 'Identifier') consts ??= moduleConstants(asts, parse)
        const collection = stringValue(firstArg, consts)
        const fields = stringArray(strictProp.value)
        if (!collection || !fields) {
          unresolved.push('could not statically resolve strictFields in a policy() call')
          return
        }
        out[collection] = fields
      })
    }
  }
  return { strict: out, unresolved }
}

export function compareStrict(client, server, unresolved = []) {
  const problems = [...unresolved]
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

function scanStrict(_file, payload) {
  const [clientSource, moduleSources] = JSON.parse(payload)
  const { strict, unresolved } = serverStrict(moduleSources)
  return compareStrict(clientStrict(clientSource), strict, unresolved)
}

export function check({ root, cache }) {
  const clientSource = readFileSync(join(root, CLIENT_FILE), 'utf8')
  const dir = join(root, SERVER_MODULES)
  const moduleSources = readdirSync(dir, { withFileTypes: true })
    .filter(d => d.isDirectory())
    .sort((a, b) => a.name.localeCompare(b.name))
    .map(d => {
      const modDir = join(dir, d.name)
      return readdirSync(modDir)
        .filter(f => f.endsWith('.ts') && !f.endsWith('.test.ts'))
        .sort()
        .map(f => readFileSync(join(modDir, f), 'utf8'))
    })
  if (!cache) {
    const { strict, unresolved } = serverStrict(moduleSources)
    return compareStrict(clientStrict(clientSource), strict, unresolved)
  }
  const scan = cache.wrap(import.meta.filename, scanStrict)
  return scan(CLIENT_FILE, JSON.stringify([clientSource, moduleSources]))
}
