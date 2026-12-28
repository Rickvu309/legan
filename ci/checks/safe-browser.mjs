import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'

const { parseSync } = createRequire(new URL('../../app/package.json', import.meta.url))('oxc-parser')

export const summary = 'browser storage writes are try-guarded, dangerouslySetInnerHTML/innerHTML stays inside vetted sanitizers, and date sorting never subtracts raw NaN-prone Date.parse/new Date values'
export const fix = 'wrap localStorage/sessionStorage writes in try/catch (or tryOr), keep raw HTML inside the vetted document/icon sanitizers, and guard Date.parse/new Date sort comparators with || 0 or ISO localeCompare.'

const VETTED_HTML_FILES = new Set([
  'app/src/design-system/icons/Icon.tsx',
  'app/src/pages/settings/templates.tsx',
  'app/src/pages/workspace/documents/DocLayout.tsx',
  'app/src/pages/workspace/documents/Editor.tsx',
  'app/src/pages/workspace/documents/HistoryParts.tsx',
  'app/src/pages/workspace/documents/documentPages.ts',
])

const STORAGE_OBJECTS = new Set(['localStorage', 'sessionStorage'])
const STORAGE_MUTATIONS = new Set(['setItem', 'removeItem', 'clear'])
const SORT_METHODS = new Set(['sort', 'toSorted'])

function lineOf(source, offset) {
  let line = 1
  for (let i = 0; i < offset; i++) if (source.charCodeAt(i) === 10) line++
  return line
}

function langOf(file) {
  if (file.endsWith('.tsx')) return 'tsx'
  if (file.endsWith('.jsx')) return 'jsx'
  if (file.endsWith('.ts')) return 'ts'
  return 'js'
}

function isDateNumberExpr(node) {
  if (!node) return false
  if (node.type === 'CallExpression' && node.callee?.type === 'MemberExpression') {
    if (node.callee.object?.name === 'Date' && node.callee.property?.name === 'parse') return true
    if (node.callee.property?.name === 'getTime' && node.callee.object?.type === 'NewExpression' && node.callee.object.callee?.name === 'Date') return true
  }
  if (node.type === 'NewExpression' && node.callee?.name === 'Date') return true
  if (node.type === 'UnaryExpression' && node.operator === '+') return isDateNumberExpr(node.argument)
  return false
}

function isTryOrCall(node) {
  return node?.type === 'CallExpression' && node.callee?.type === 'Identifier' && /^try/i.test(node.callee.name)
}

export function scanSource(file, source) {
  if (!/\.(?:ts|tsx|mjs|js)$/.test(file) || /(?:\.test\.|\.stories\.|\/test\/)/.test(file)) return []
  const isApp = file.startsWith('app/src/')
  const needsStorage = isApp && (source.includes('localStorage') || source.includes('sessionStorage'))
  const needsHtml = isApp && !VETTED_HTML_FILES.has(file) && (source.includes('dangerouslySetInnerHTML') || source.includes('innerHTML'))
  const needsSort = (source.includes('.sort(') || source.includes('.toSorted(')) && (source.includes('Date.parse') || source.includes('new Date'))
  if (!needsStorage && !needsHtml && !needsSort) return []

  const parsed = parseSync(file, source, { lang: langOf(file) })
  const problems = []

  function walk(node, inTry, inSort) {
    if (!node || typeof node !== 'object') return
    if (needsStorage && node.type === 'CallExpression' && node.callee?.type === 'MemberExpression' &&
        STORAGE_OBJECTS.has(node.callee.object?.name) && STORAGE_MUTATIONS.has(node.callee.property?.name)) {
      if (!inTry) {
        problems.push(`${file}:${lineOf(source, node.start)}  unguarded-storage  ${node.callee.object.name}.${node.callee.property.name}() outside try/catch throws in private browsing or quota-full browsers`)
      }
    }
    if (needsHtml) {
      if (node.type === 'JSXAttribute' && node.name?.name === 'dangerouslySetInnerHTML') {
        problems.push(`${file}:${lineOf(source, node.start)}  unvetted-html  dangerouslySetInnerHTML is restricted to vetted sanitizers`)
      }
      if (node.type === 'AssignmentExpression' && node.left?.type === 'MemberExpression' && node.left.property?.name === 'innerHTML') {
        problems.push(`${file}:${lineOf(source, node.start)}  unvetted-html  .innerHTML assignment is restricted to vetted sanitizers`)
      }
    }
    if (needsSort && inSort && node.type === 'BinaryExpression' && node.operator === '-') {
      if (isDateNumberExpr(node.left) || isDateNumberExpr(node.right)) {
        problems.push(`${file}:${lineOf(source, node.start)}  nan-date-sort  subtracting unguarded Date.parse/new Date in sort comparator produces NaN for invalid or missing dates; guard with || 0`)
      }
    }

    const nextTry = inTry || node.type === 'TryStatement' || isTryOrCall(node)
    const isSortCall = node.type === 'CallExpression' && node.callee?.type === 'MemberExpression' && SORT_METHODS.has(node.callee.property?.name)

    for (const key of Object.keys(node)) {
      if (node.type === 'TryStatement' && key !== 'block') {
        const value = node[key]
        if (value && typeof value.type === 'string') walk(value, inTry, inSort)
        continue
      }
      const childSort = isSortCall ? key === 'arguments' : inSort
      const value = node[key]
      if (Array.isArray(value)) {
        for (const child of value) if (child && typeof child.type === 'string') walk(child, nextTry, childSort)
      } else if (value && typeof value.type === 'string') {
        walk(value, nextTry, childSort)
      }
    }
  }

  walk(parsed.program, false, false)
  return problems
}

export function check({ root, cache }) {
  const scan = cache?.wrap(import.meta.filename, scanSource) ?? scanSource
  const listed = execFileSync('git', ['ls-files', '--', 'app/src', 'server/src', 'runner'], { cwd: root, encoding: 'utf8' }).trim().split('\n').filter(Boolean)
  const problems = []
  for (const file of listed) {
    if (!/\.(?:ts|tsx|mjs|js)$/.test(file) || /(?:\.test\.|\.stories\.|\/test\/)/.test(file)) continue
    const full = join(root, file)
    if (!existsSync(full)) continue
    problems.push(...scan(file, readFileSync(full, 'utf8')))
  }
  return problems
}
