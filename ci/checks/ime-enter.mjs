import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'

const { parseSync } = createRequire(new URL('../../app/package.json', import.meta.url))('oxc-parser')

export const summary = 'React onKeyDown handlers never read SyntheticEvent.isComposing directly, Input/Textarea keep unlessComposing, and raw inputs or containers handling Enter guard IME composition'
export const fix = 'check event.nativeEvent.isComposing || event.keyCode === 229 (or composing(event)) in onKeyDown handlers on raw inputs, contentEditable elements, and containers that handle Enter.'

const INPUT_PRIMITIVE = 'app/src/design-system/components/forms/Input/Input.tsx'
const RAW_INPUT_TAGS = new Set(['input', 'textarea'])
const CONTAINER_TAGS = new Set(['div', 'section', 'form', 'aside', 'main'])
const KEY_EVENTS = new Set(['onKeyDown', 'onKeyUp', 'onKeyPress'])
const ENTER_CHECK = /\.key\s*[!=]==?\s*['"]Enter['"]|['"]Enter['"]/
const IME_GUARD = /\.nativeEvent\.isComposing|\bcomposing\s*\(|\bkeyCode\s*[!=]==?\s*229/
const SELF_OR_REPEAT = /\.target\s*[!=]==?\s*\w+\.currentTarget|\.repeat\b/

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

function hasContentEditable(openingElement) {
  return (openingElement?.attributes ?? []).some(attr => attr?.type === 'JSXAttribute' && attr.name?.name === 'contentEditable')
}

function containsInputDescendant(jsxElement) {
  let found = false
  walk(jsxElement, node => {
    if (found) return
    if (node.type === 'JSXOpeningElement') {
      const name = node.name?.name
      if (name === 'input' || name === 'textarea' || name === 'Input' || name === 'Textarea' || name === 'PrefixInput' || name === 'FilterBar' || name === 'Composer' || hasContentEditable(node)) {
        found = true
      }
    }
  })
  return found
}

export function scanSource(file, source) {
  if (!file.endsWith('.tsx') || file.endsWith('.test.tsx') || file.endsWith('.stories.tsx')) return []
  const problems = []
  if (file === INPUT_PRIMITIVE) {
    if (!source.includes('unlessComposing(onKeyDown)') || !source.includes('composing(event)')) {
      problems.push(`${file}:1  input-primitive-guard  Input and Textarea must wrap onKeyDown with unlessComposing()`)
    }
    return problems
  }
  if (!source.includes('onKeyDown') && !source.includes('onKeyUp') && !source.includes('onKeyPress')) return []
  const parsed = parseSync(file, source, { lang: 'tsx' })
  const fns = new Map()
  walk(parsed.program, node => {
    if (node.type === 'FunctionDeclaration' && node.id?.name) fns.set(node.id.name, node)
    if (node.type === 'VariableDeclarator' && node.id?.type === 'Identifier' && node.init &&
        (node.init.type === 'ArrowFunctionExpression' || node.init.type === 'FunctionExpression')) {
      fns.set(node.id.name, node.init)
    }
  })

  walk(parsed.program, (node, parent) => {
    if (node.type !== 'JSXElement') return
    const opening = node.openingElement
    const tag = opening?.name?.name ?? ''
    const isEditable = RAW_INPUT_TAGS.has(tag) || hasContentEditable(opening)
    const isContainer = CONTAINER_TAGS.has(tag)
    for (const attr of opening?.attributes ?? []) {
      if (attr?.type !== 'JSXAttribute' || !KEY_EVENTS.has(attr.name?.name)) continue
      const expr = attr.value?.expression
      if (!expr) continue
      const target = expr.type === 'Identifier' && fns.has(expr.name) ? fns.get(expr.name) : expr
      if (target.type !== 'ArrowFunctionExpression' && target.type !== 'FunctionExpression' && target.type !== 'FunctionDeclaration') continue
      const body = source.slice(target.start, target.end)
      const param = target.params?.[0]?.name
      if (param && new RegExp(`\\b${param}\\.isComposing\\b`).test(body)) {
        problems.push(`${file}:${lineOf(source, target.start)}  synth-is-composing  ${param}.isComposing is undefined on React SyntheticEvent; use ${param}.nativeEvent.isComposing`)
      }
      if (attr.name.name !== 'onKeyDown') continue
      if (!ENTER_CHECK.test(body) || IME_GUARD.test(body)) continue
      if (isEditable) {
        problems.push(`${file}:${lineOf(source, attr.start)}  ime-enter-guard  <${tag}> onKeyDown checks Enter without guarding IME composition`)
      } else if (isContainer && !SELF_OR_REPEAT.test(body) && (containsInputDescendant(node) || /tagName\s*===?\s*['"](?:INPUT|TEXTAREA)['"]/.test(body))) {
        problems.push(`${file}:${lineOf(source, attr.start)}  ime-enter-guard  <${tag}> onKeyDown catches Enter from input descendants without guarding IME composition`)
      }
    }
  })
  return problems
}

export function check({ root, cache }) {
  const scan = cache?.wrap(import.meta.filename, scanSource) ?? scanSource
  const listed = execFileSync('git', ['ls-files', '--', 'app/src'], { cwd: root, encoding: 'utf8' }).trim().split('\n').filter(Boolean)
  const problems = []
  for (const file of listed) {
    if (!file.endsWith('.tsx') || file.endsWith('.test.tsx') || file.endsWith('.stories.tsx')) continue
    const full = join(root, file)
    if (!existsSync(full)) continue
    problems.push(...scan(file, readFileSync(full, 'utf8')))
  }
  return problems
}
