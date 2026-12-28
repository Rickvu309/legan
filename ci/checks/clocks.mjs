import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'

const { parseSync } = createRequire(new URL('../../app/package.json', import.meta.url))('oxc-parser')

export const summary = 'stories never read unpinned Date.now()/new Date() at module top level, and server/runner deadlines and elapsed timers use monotonic performance.now()'
export const fix = 'evaluate Date.now()/new Date() inside story setup/render/play functions (after Storybook pins the clock), and use performance.now() instead of Date.now() for deadlines, timeouts, and elapsed-time timers.'

const STORY = /\.stories\.[jt]sx?$/
const RUNTIME_CODE = /\.(?:ts|mjs|js)$/
const SKIP_RUNTIME = /(?:\.test\.|\/test\/)/
const DEADLINE_NAME = /^(?:deadline|end|last|until|started|startedAt|since|heard|askedKey|wrote|began|timeoutAt)$/i

function lineOf(source, offset) {
  let line = 1
  for (let i = 0; i < offset; i++) if (source.charCodeAt(i) === 10) line++
  return line
}

function isDateNow(node) {
  return node?.type === 'CallExpression' && node.callee?.type === 'MemberExpression' &&
    node.callee.object?.type === 'Identifier' && node.callee.object.name === 'Date' &&
    node.callee.property?.name === 'now'
}

function isNewDateNow(node) {
  return node?.type === 'NewExpression' && node.callee?.type === 'Identifier' &&
    node.callee.name === 'Date' && (node.arguments?.length ?? 0) === 0
}

function containsDateNow(node) {
  if (!node || typeof node !== 'object') return false
  if (isDateNow(node)) return true
  if (node.type === 'NewExpression' && node.callee?.name === 'Date') return false
  for (const key of Object.keys(node)) {
    const value = node[key]
    if (Array.isArray(value)) {
      for (const child of value) if (child && typeof child.type === 'string' && containsDateNow(child)) return true
    } else if (value && typeof value.type === 'string' && containsDateNow(value)) {
      return true
    }
  }
  return false
}

function langOf(file) {
  if (file.endsWith('.tsx')) return 'tsx'
  if (file.endsWith('.jsx')) return 'jsx'
  if (file.endsWith('.ts')) return 'ts'
  return 'js'
}

export function scanStory(file, source) {
  if (!STORY.test(file) || !source.includes('Date')) return []
  const parsed = parseSync(file, source, { lang: langOf(file) })
  const problems = []
  function scanTop(node) {
    if (!node || typeof node !== 'object') return
    if (node.type === 'FunctionDeclaration' || node.type === 'FunctionExpression' || node.type === 'ArrowFunctionExpression') return
    if (isNewDateNow(node)) {
      problems.push(`${file}:${lineOf(source, node.start)}  story-top-level-date  new Date() at module top level runs before Storybook pins the story clock`)
      return
    }
    if (isDateNow(node)) {
      problems.push(`${file}:${lineOf(source, node.start)}  story-top-level-date  Date.now() at module top level runs before Storybook pins the story clock`)
      return
    }
    for (const key of Object.keys(node)) {
      const value = node[key]
      if (Array.isArray(value)) {
        for (const child of value) if (child && typeof child.type === 'string') scanTop(child)
      } else if (value && typeof value.type === 'string') {
        scanTop(value)
      }
    }
  }
  scanTop(parsed.program)
  return problems
}

export function scanRuntime(file, source) {
  if (!RUNTIME_CODE.test(file) || SKIP_RUNTIME.test(file) || !source.includes('Date.now')) return []
  const parsed = parseSync(file, source, { lang: langOf(file) })
  const problems = []
  const seen = new Set()
  const add = (offset, detail) => {
    const line = lineOf(source, offset)
    if (seen.has(line)) return
    seen.add(line)
    problems.push(`${file}:${line}  monotonic-deadline  ${detail}`)
  }

  function walk(node, parent = null) {
    if (!node || typeof node !== 'object') return
    if (node.type === 'VariableDeclarator' && node.id?.type === 'Identifier' && DEADLINE_NAME.test(node.id.name) && node.init) {
      if (isDateNow(node.init) || (node.init.type === 'BinaryExpression' && (node.init.operator === '+' || node.init.operator === '-') && containsDateNow(node.init))) {
        const initText = source.slice(node.init.start, node.init.end)
        if (!/DAY_MS|new Date\(|statSync|mtimeMs|Date\.parse/.test(initText)) {
          add(node.start, `Date.now() used to compute "${node.id.name}"; use monotonic performance.now() for deadlines and elapsed timers`)
        }
      }
    }
    if (node.type === 'BinaryExpression' && (node.operator === '-' || node.operator === '<' || node.operator === '<=' || node.operator === '>' || node.operator === '>=')) {
      const leftNow = isDateNow(node.left)
      const rightNow = isDateNow(node.right)
      if (leftNow || rightNow) {
        const other = leftNow ? node.right : node.left
        if (other?.type === 'Identifier' && DEADLINE_NAME.test(other.name)) {
          add(node.start, `Date.now() compared against "${other.name}"; use monotonic performance.now() so clock jumps cannot misfire timeouts`)
        }
      }
    }
    for (const key of Object.keys(node)) {
      const value = node[key]
      if (Array.isArray(value)) {
        for (const child of value) if (child && typeof child.type === 'string') walk(child, node)
      } else if (value && typeof value.type === 'string') {
        walk(value, node)
      }
    }
  }
  walk(parsed.program)
  return problems
}

export function check({ root, cache }) {
  const story = cache?.wrap(import.meta.filename, scanStory) ?? scanStory
  const runtimeFile = cache?.wrap(import.meta.filename, scanRuntime) ?? scanRuntime
  const problems = []
  const stories = execFileSync('git', ['ls-files', '--', 'app/src'], { cwd: root, encoding: 'utf8' }).trim().split('\n').filter(Boolean)
  for (const file of stories) {
    if (!STORY.test(file)) continue
    const full = join(root, file)
    if (!existsSync(full)) continue
    problems.push(...story(file, readFileSync(full, 'utf8')))
  }
  const runtime = execFileSync('git', ['ls-files', '--', 'runner', 'server/src'], { cwd: root, encoding: 'utf8' }).trim().split('\n').filter(Boolean)
  for (const file of runtime) {
    if (!RUNTIME_CODE.test(file) || SKIP_RUNTIME.test(file)) continue
    const full = join(root, file)
    if (!existsSync(full)) continue
    problems.push(...runtimeFile(file, readFileSync(full, 'utf8')))
  }
  return problems
}
