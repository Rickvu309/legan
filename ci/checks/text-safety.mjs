import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'

const { parseSync } = createRequire(new URL('../../app/package.json', import.meta.url))('oxc-parser')

export const summary = 'diacritic folding handles Vietnamese đ/Đ alongside NFD/NFKD mark stripping, and ellipsis truncation never splits UTF-16 surrogate pairs'
export const fix = 'fold đ/Đ whenever stripping NFD/NFKD marks, and truncate user text via cutText(), cut(), [...text].slice(), or .toWellFormed() instead of raw .slice(0, N) + "…"'

const ROOTS = ['app/src', 'server/src', 'runner', 'site/src', 'docs-site/src', 'shared', 'cli']
const CODE = /\.(?:[cm]?[jt]s|tsx|jsx)$/
const SKIP = /(?:\.test\.|\.stories\.|\/test\/)/
const OWNERS = new Set(['app/src/lib/cutText.ts', 'server/src/platform/whole.ts'])

const STRIPS_MARKS = /\.replace(?:All)?\s*\(\s*\/[^/]*(?:\\u0300-\\u036f|\\p\{M\}|[\u0300-\u036f])/
const FOLDS_D = /đ|Đ|\\u0111|\\u0110/
const SURROGATE_GUARD = /\.toWellFormed\s*\(|\\uD800|\\ud800|safeEnd\s*\(|\.join\s*\(|cutText\s*\(|cut\s*\(/
const ELLIPSIS_TEXT = /^\s*(?:…|\.\.\.)/
const INDEX_SEARCH = /\.(?:lastIndexOf|indexOf|search)\s*\(/

function lineOf(source, offset) {
  let line = 1
  for (let i = 0; i < offset; i++) if (source.charCodeAt(i) === 10) line++
  return line
}

function walk(node, fn, parent = null) {
  if (!node || typeof node !== 'object') return
  fn(node, parent)
  for (const key of Object.keys(node)) {
    const value = node[key]
    if (Array.isArray(value)) {
      for (const child of value) if (child && typeof child.type === 'string') walk(child, fn, node)
    } else if (value && typeof value.type === 'string') {
      walk(value, fn, node)
    }
  }
}

function isStringSliceCall(node) {
  if (node?.type !== 'CallExpression' || node.callee?.type !== 'MemberExpression') return false
  const prop = node.callee.property?.name
  if (prop !== 'slice' && prop !== 'substring' && prop !== 'substr') return false
  const args = node.arguments ?? []
  if (args.length < 2) return false
  const first = args[0]
  return first?.type === 'Literal' && first.value === 0
}

function containsRawSlice(node, source, scopeSource) {
  let found = null
  walk(node, current => {
    if (found) return
    if (!isStringSliceCall(current)) return
    const text = source.slice(node.start, node.end)
    if (SURROGATE_GUARD.test(text)) return
    const second = current.arguments[1]
    if (second?.type === 'Identifier' && new RegExp(`\\b(?:const|let|var)\\s+${second.name}\\b[^;\\n]*${INDEX_SEARCH.source}`).test(scopeSource)) return
    const target = source.slice(current.callee.object.start, current.callee.object.end)
    if (/^\s*\[|\bArray\.from\b|\bObject\.|\bsplit\s*\(|\bmatch\s*\(|\bfilter\s*\(|\bmap\s*\(|\bkeys\s*\(|\bvalues\s*\(|\bentries\s*\(/.test(target)) return
    found = current
  })
  return found
}

function isEllipsisLiteral(node) {
  return node?.type === 'Literal' && typeof node.value === 'string' && ELLIPSIS_TEXT.test(node.value)
}

function langOf(file) {
  if (file.endsWith('.tsx')) return 'tsx'
  if (file.endsWith('.jsx')) return 'jsx'
  if (file.endsWith('.ts') || file.endsWith('.mts') || file.endsWith('.cts')) return 'ts'
  return 'js'
}

export function scanSource(file, source) {
  if (!CODE.test(file) || SKIP.test(file) || OWNERS.has(file)) return []
  const needsNfd = source.includes('.normalize(')
  const needsSlice = (source.includes('.slice(') || source.includes('.substring(') || source.includes('.substr(')) && (source.includes('…') || source.includes('...'))
  if (!needsNfd && !needsSlice) return []
  const parsed = parseSync(file, source, { lang: langOf(file) })
  const problems = []
  const seen = new Set()
  const add = (offset, kind, detail) => {
    const line = lineOf(source, offset)
    const key = `${line}:${kind}`
    if (seen.has(key)) return
    seen.add(key)
    problems.push(`${file}:${line}  ${kind}  ${detail}`)
  }

  function visitScope(node, scopeSource) {
    if (!node || typeof node !== 'object') return
    if (node.type === 'FunctionDeclaration' || node.type === 'FunctionExpression' || node.type === 'ArrowFunctionExpression') {
      const fnSrc = source.slice(node.start, node.end)
      for (const key of Object.keys(node)) {
        const value = node[key]
        if (Array.isArray(value)) {
          for (const child of value) if (child && typeof child.type === 'string') visitScope(child, fnSrc)
        } else if (value && typeof value.type === 'string') {
          visitScope(value, fnSrc)
        }
      }
      return
    }

    if (needsNfd && node.type === 'CallExpression' && node.callee?.type === 'MemberExpression' && node.callee.property?.name === 'normalize') {
      const arg = node.arguments?.[0]
      if (arg?.type === 'Literal' && (arg.value === 'NFD' || arg.value === 'NFKD')) {
        if (STRIPS_MARKS.test(scopeSource) && !FOLDS_D.test(scopeSource)) {
          add(node.start, 'nfd-folds-d', `.normalize('${arg.value}') strips combining marks without folding Vietnamese đ/Đ`)
        }
      }
    }

    if (needsSlice && node.type === 'BinaryExpression' && node.operator === '+' && isEllipsisLiteral(node.right)) {
      const hit = containsRawSlice(node.left, source, scopeSource)
      if (hit) add(hit.start, 'surrogate-safe-slice', 'raw UTF-16 slice before ellipsis can split emoji surrogate pairs; use cutText(), cut(), or .toWellFormed()')
    }

    if (needsSlice && node.type === 'TemplateLiteral') {
      for (let i = 0; i < node.expressions.length; i++) {
        const nextQuasi = node.quasis[i + 1]?.value?.cooked ?? ''
        if (!ELLIPSIS_TEXT.test(nextQuasi)) continue
        const hit = containsRawSlice(node.expressions[i], source, scopeSource)
        if (hit) add(hit.start, 'surrogate-safe-slice', 'raw UTF-16 slice before ellipsis can split emoji surrogate pairs; use cutText(), cut(), or .toWellFormed()')
      }
    }

    for (const key of Object.keys(node)) {
      const value = node[key]
      if (Array.isArray(value)) {
        for (const child of value) if (child && typeof child.type === 'string') visitScope(child, scopeSource)
      } else if (value && typeof value.type === 'string') {
        visitScope(value, scopeSource)
      }
    }
  }

  visitScope(parsed.program, source)
  return problems
}

export function check({ root, cache }) {
  const scan = cache?.wrap(import.meta.filename, scanSource) ?? scanSource
  const listed = execFileSync('git', ['ls-files', '--', ...ROOTS], { cwd: root, encoding: 'utf8' }).trim().split('\n').filter(Boolean)
  const problems = []
  for (const file of listed) {
    if (!CODE.test(file) || SKIP.test(file) || OWNERS.has(file)) continue
    const full = join(root, file)
    if (!existsSync(full)) continue
    const source = readFileSync(full, 'utf8')
    problems.push(...scan(file, source))
  }
  return problems
}
