import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'

const { parseSync } = createRequire(new URL('../../app/package.json', import.meta.url))('oxc-parser')

export const summary = 'outbound fetch() in server and runner passes an AbortSignal, and every pg.Client attaches an error listener'
export const fix = 'pass signal (e.g. signal: AbortSignal.timeout(ms) or an AbortController signal) to global fetch(), and call client.on("error", ...) on every new pg.Client().'

const ROOTS = ['server/src', 'runner']
const CODE = /\.(?:ts|mjs|js)$/
const SKIP = /(?:\.test\.|\/test\/|\/testing\/)/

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

function hasSignal(initArg, source) {
  if (!initArg) return false
  if (initArg.type === 'ObjectExpression') {
    for (const prop of initArg.properties ?? []) {
      if (prop.type === 'Property' && (prop.key?.name === 'signal' || prop.key?.value === 'signal')) return true
      if (prop.type === 'SpreadElement') {
        const text = source.slice(prop.argument.start, prop.argument.end)
        if (/\bsignal\b|\binit\b|\boptions\b|\bopts\b|\breq\b/i.test(text)) return true
      }
    }
    return false
  }
  return true
}

export function scanSource(file, source) {
  if (!CODE.test(file) || SKIP.test(file)) return []
  const hasFetch = /\bfetch\s*\(/.test(source)
  const hasClient = /\bnew\s+(?:pg\.)?Client\s*\(/.test(source)
  if (!hasFetch && !hasClient) return []
  const parsed = parseSync(file, source, { lang: file.endsWith('.ts') ? 'ts' : 'js' })
  const problems = []

  walk(parsed.program, node => {
    if (hasFetch && node.type === 'CallExpression' && node.callee?.type === 'Identifier' && node.callee.name === 'fetch') {
      const init = node.arguments?.[1]
      if (!hasSignal(init, source)) {
        problems.push(`${file}:${lineOf(source, node.start)}  fetch-signal  global fetch() without an explicit signal can hang forever; pass signal or AbortSignal.timeout(...)`)
      }
    }
    if (hasClient && node.type === 'NewExpression') {
      const isPgClient = (node.callee?.type === 'Identifier' && node.callee.name === 'Client') ||
        (node.callee?.type === 'MemberExpression' && node.callee.object?.name === 'pg' && node.callee.property?.name === 'Client')
      if (isPgClient && !/\.on\s*\(\s*['"]error['"]/.test(source)) {
        problems.push(`${file}:${lineOf(source, node.start)}  pg-client-error  new pg.Client() without an 'error' listener can crash the process when Postgres drops a connection`)
      }
    }
  })
  return problems
}

export function check({ root, cache }) {
  const scan = cache?.wrap(import.meta.filename, scanSource) ?? scanSource
  const listed = execFileSync('git', ['ls-files', '--', ...ROOTS], { cwd: root, encoding: 'utf8' }).trim().split('\n').filter(Boolean)
  const problems = []
  for (const file of listed) {
    if (!CODE.test(file) || SKIP.test(file)) continue
    const full = join(root, file)
    if (!existsSync(full)) continue
    problems.push(...scan(file, readFileSync(full, 'utf8')))
  }
  return problems
}
