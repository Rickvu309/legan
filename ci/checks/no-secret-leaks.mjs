import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'

const { parseSync } = createRequire(new URL('../../app/package.json', import.meta.url))('oxc-parser')

export const summary = 'server and runner logs and errors never print unredacted presigned URLs, tokens, cookies, or secrets'
export const fix = 'redact sensitive values (via redact/plain/hiding) or omit presigned URLs, tokens, cookies, and secrets from log calls and thrown Error messages.'

const ROOTS = ['server/src', 'runner']
const CODE = /\.(?:ts|mjs|js)$/
const SKIP = /(?:\.test\.|\/test\/|\/install\/)/
const SENSITIVE = /^(?:downloadUrl|presignedUrl|signedUrl|uploadUrl|accessToken|refreshToken|idToken|sessionToken|deviceToken|apiKey|secretKey|clientSecret|privateKey|password|passwd|setCookie|authorization)$/i
const HAS_SENSITIVE = /(?:downloadUrl|presignedUrl|signedUrl|uploadUrl|accessToken|refreshToken|idToken|sessionToken|deviceToken|apiKey|secretKey|clientSecret|privateKey|password|passwd|setCookie|authorization)|\\u/i
const HAS_LOG_OR_ERROR = /(?:Error\b|\b(?:console|log)\b|\\u)/
const REDACTORS = new Set(['redact', 'plain', 'hiding', 'shortened', 'mask', 'sha256', 'hash'])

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

function findSensitive(node) {
  if (!node || typeof node !== 'object') return null
  if (node.type === 'CallExpression') {
    const calleeName = node.callee?.name ?? node.callee?.property?.name ?? ''
    if (REDACTORS.has(calleeName)) return null
  }
  if (node.type === 'Identifier' && SENSITIVE.test(node.name)) return node.name
  if (node.type === 'MemberExpression' && !node.computed && node.property?.type === 'Identifier' && SENSITIVE.test(node.property.name)) {
    return node.property.name
  }
  if (node.type === 'Property' && node.key?.type === 'Identifier' && SENSITIVE.test(node.key.name)) {
    if (node.value?.type !== 'Literal') return node.key.name
  }
  for (const key of Object.keys(node)) {
    if (key === 'key' && node.type === 'Property') continue
    const value = node[key]
    if (Array.isArray(value)) {
      for (const child of value) {
        if (child && typeof child.type === 'string') {
          const hit = findSensitive(child)
          if (hit) return hit
        }
      }
    } else if (value && typeof value.type === 'string') {
      const hit = findSensitive(value)
      if (hit) return hit
    }
  }
  return null
}

function isLogOrError(node) {
  if (node.type === 'NewExpression' && node.callee?.type === 'Identifier' && /Error$/.test(node.callee.name)) return true
  if (node.type === 'CallExpression' && node.callee?.type === 'MemberExpression') {
    const obj = node.callee.object?.name
    const prop = node.callee.property?.name
    if (obj === 'console' && (prop === 'log' || prop === 'warn' || prop === 'error' || prop === 'info' || prop === 'debug')) return true
    if (obj === 'log' && (prop === 'info' || prop === 'warn' || prop === 'error' || prop === 'debug')) return true
  }
  return false
}

export function scanSource(file, source) {
  if (!CODE.test(file) || SKIP.test(file)) return []
  if (!HAS_SENSITIVE.test(source) || !HAS_LOG_OR_ERROR.test(source)) return []
  const parsed = parseSync(file, source, { lang: file.endsWith('.ts') ? 'ts' : 'js' })
  const problems = []
  walk(parsed.program, node => {
    if (!isLogOrError(node)) return
    for (const arg of node.arguments ?? []) {
      const hit = findSensitive(arg)
      if (hit) {
        problems.push(`${file}:${lineOf(source, node.start)}  secret-leak  unredacted sensitive value "${hit}" passed to log or Error`)
        break
      }
    }
  })
  return problems
}

export function check({ root, cache }) {
  const scan = cache?.wrap(import.meta.filename, scanSource) ?? scanSource
  const listed = [...new Set(execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', ...ROOTS], { cwd: root, encoding: 'utf8' }).split('\0').filter(Boolean))].sort()
  const problems = []
  for (const file of listed) {
    if (!CODE.test(file) || SKIP.test(file)) continue
    const full = join(root, file)
    if (!existsSync(full)) continue
    problems.push(...scan(file, readFileSync(full, 'utf8')))
  }
  return problems
}
