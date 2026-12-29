import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'

const { parseSync } = createRequire(new URL('../../app/package.json', import.meta.url))('oxc-parser')

export const summary = 'multi-row SQL SELECT ... LIMIT queries specify a deterministic ORDER BY'
export const fix = 'add an explicit ORDER BY clause to any SELECT query with LIMIT > 1 or parameterized LIMIT so Postgres never returns nondeterministic rows.'

const MULTI_LIMIT = /\blimit\s+(?:\$\d+|[2-9]\d*|\d{2,})\b/i
const ORDER_BY = /\border\s+by\b/i
const DELETE_OR_UPDATE = /^(?:delete|update|with\s+\w+\s+as\s*\(\s*select[^)]*\)\s*(?:delete|update))/i

function lineOf(source, offset) {
  let line = 1
  for (let i = 0; i < offset; i++) if (source.charCodeAt(i) === 10) line++
  return line
}

function walk(node, fn) {
  if (!node || typeof node !== 'object') return
  fn(node)
  for (const key of Object.keys(node)) {
    const value = node[key]
    if (Array.isArray(value)) {
      for (const child of value) if (child && typeof child.type === 'string') walk(child, fn)
    } else if (value && typeof value.type === 'string') {
      walk(value, fn)
    }
  }
}

function sqlTextOf(node) {
  if (node.type === 'Literal' && typeof node.value === 'string') return node.value
  if (node.type === 'TemplateLiteral') return node.quasis.map(q => q.value.raw).join(' $x ')
  return null
}

export function scanSource(file, source) {
  if (!file.endsWith('.ts') || file.endsWith('.test.ts')) return []
  if ((!/\blimit\b/i.test(source) || !/\bselect\b/i.test(source)) && !source.includes('\\u')) return []
  const parsed = parseSync(file, source, { lang: 'ts' })
  const problems = []
  walk(parsed.program, node => {
    const text = sqlTextOf(node)
    if (!text) return
    const trimmed = text.trim()
    if (!/\bselect\b/i.test(trimmed) || !MULTI_LIMIT.test(trimmed)) return
    if (DELETE_OR_UPDATE.test(trimmed) || /\bcount\s*\(/i.test(trimmed)) return
    if (ORDER_BY.test(trimmed)) return
    problems.push(`${file}:${lineOf(source, node.start)}  sql-limit-order  SELECT with multi-row LIMIT has no ORDER BY; results become nondeterministic after UPDATE/VACUUM`)
  })
  return problems
}

export function check({ root, cache }) {
  const scan = cache?.wrap(import.meta.filename, scanSource) ?? scanSource
  const listed = [...new Set(execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', 'server/src'], { cwd: root, encoding: 'utf8' }).split('\0').filter(Boolean))].sort()
  const problems = []
  for (const file of listed) {
    if (!file.endsWith('.ts') || file.endsWith('.test.ts')) continue
    const full = join(root, file)
    if (!existsSync(full)) continue
    problems.push(...scan(file, readFileSync(full, 'utf8')))
  }
  return problems
}
