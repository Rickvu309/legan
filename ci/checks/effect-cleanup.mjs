import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'

const { parseSync } = createRequire(new URL('../../app/package.json', import.meta.url))('oxc-parser')

export const summary = 'React useEffect/useLayoutEffect hooks clean up every addEventListener, setInterval, and DOM observer they register'
export const fix = 'return a cleanup function from useEffect/useLayoutEffect that calls removeEventListener, clearInterval, observer.disconnect()/unobserve(), or passes an AbortController signal.'

const EFFECT_HOOKS = new Set(['useEffect', 'useLayoutEffect'])
const OBSERVERS = new Set(['ResizeObserver', 'MutationObserver', 'IntersectionObserver'])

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

export function scanSource(file, source) {
  if (!/\.(?:ts|tsx)$/.test(file) || /(?:\.test\.|\.stories\.)/.test(file)) return []
  if (!source.includes('useEffect') && !source.includes('useLayoutEffect')) return []
  if (!source.includes('addEventListener') && !source.includes('setInterval') && !/(?:Resize|Mutation|Intersection)Observer/.test(source)) return []

  const parsed = parseSync(file, source, { lang: file.endsWith('.tsx') ? 'tsx' : 'ts' })
  const problems = []

  walk(parsed.program, node => {
    if (node.type !== 'CallExpression') return
    const hookName = node.callee?.name ?? node.callee?.property?.name
    if (!EFFECT_HOOKS.has(hookName)) return
    const callback = node.arguments?.[0]
    if (!callback || (callback.type !== 'ArrowFunctionExpression' && callback.type !== 'FunctionExpression')) return

    const body = source.slice(callback.start, callback.end)
    let hasListener = false
    let hasInterval = false
    let hasObserver = false

    walk(callback.body, inner => {
      if (inner.type === 'CallExpression' && inner.callee?.type === 'MemberExpression' && inner.callee.property?.name === 'addEventListener') {
        const opts = inner.arguments?.[2]
        const optsText = opts ? source.slice(opts.start, opts.end) : ''
        if (!/\bonce\s*:\s*true\b|\bsignal\b/.test(optsText)) hasListener = true
      }
      if (inner.type === 'CallExpression' && inner.callee?.type === 'Identifier' && inner.callee.name === 'setInterval') {
        hasInterval = true
      }
      if (inner.type === 'NewExpression' && inner.callee?.type === 'Identifier' && OBSERVERS.has(inner.callee.name)) {
        hasObserver = true
      }
    })

    if (hasListener && !/removeEventListener|\.abort\s*\(/.test(body)) {
      problems.push(`${file}:${lineOf(source, node.start)}  effect-listener-leak  ${hookName}() registers addEventListener without removeEventListener or AbortController cleanup`)
    }
    if (hasInterval && !/clearInterval/.test(body)) {
      problems.push(`${file}:${lineOf(source, node.start)}  effect-interval-leak  ${hookName}() starts setInterval without clearInterval cleanup`)
    }
    if (hasObserver && !/\.disconnect\s*\(|\.unobserve\s*\(/.test(body)) {
      problems.push(`${file}:${lineOf(source, node.start)}  effect-observer-leak  ${hookName}() creates a DOM observer without disconnect()/unobserve() cleanup`)
    }
  })

  return problems
}

export function check({ root, cache }) {
  const scan = cache?.wrap(import.meta.filename, scanSource) ?? scanSource
  const listed = execFileSync('git', ['ls-files', '--', 'app/src'], { cwd: root, encoding: 'utf8' }).trim().split('\n').filter(Boolean)
  const problems = []
  for (const file of listed) {
    if (!/\.(?:ts|tsx)$/.test(file) || /(?:\.test\.|\.stories\.)/.test(file)) continue
    const full = join(root, file)
    if (!existsSync(full)) continue
    problems.push(...scan(file, readFileSync(full, 'utf8')))
  }
  return problems
}
