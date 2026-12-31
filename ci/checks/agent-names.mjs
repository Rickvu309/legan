import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'

const { parseSync } = createRequire(new URL('../../app/package.json', import.meta.url))('oxc-parser')

export const summary = 'no new code compares the name of an agent such as Codex; a file that does so today may only lose such places'
export const fix = 'ask what the agent can do (can, or a field of the list in server/src/platform/agents/agentList.ts; in the runner a field of AGENTS), so that a new agent works without a change here.'
export const needsBase = true

const LIST = 'server/src/platform/agents/agentList.ts'
const READ = ['runner', 'server/src', 'app/src', 'shared']
const CODE = /\.(?:mjs|js|jsx|ts|tsx)$/
const LEFT_OUT = /\.(?:test|stories)\.|\/testing\/|^runner\/(?:install|bench|test)\//
const EQUALS = new Set(['===', '!==', '==', '!='])

export const isRead = file => CODE.test(file) && !LEFT_OUT.test(file)

export const idsIn = list => [.../AGENT_IDS = \[([^\]]*)\]/.exec(list)[1].matchAll(/'(\w+)'/g)].map(([, id]) => id)

const textOf = node => node?.type === 'Literal' ? node.value : node?.type === 'TemplateLiteral' && !node.expressions.length ? node.quasis[0].value.cooked : null
const inner = node => node && ['ParenthesizedExpression', 'TSAsExpression', 'TSSatisfiesExpression', 'TSNonNullExpression'].includes(node.type) ? inner(node.expression) : node

function compares(node, ids) {
  const named = one => ids.has(textOf(inner(one)))
  if (node.type === 'BinaryExpression') return EQUALS.has(node.operator) && (named(node.left) || named(node.right))
  if (node.type === 'SwitchCase') return named(node.test)
  if (node.type !== 'CallExpression' || node.callee.type !== 'MemberExpression' || node.callee.property.name !== 'includes') return false
  const list = inner(node.callee.object)
  return list.type === 'ArrayExpression' && list.elements.some(named)
}

export function placesIn(file, text, ids) {
  if (![...ids].some(id => text.includes(id))) return []
  const lines = []
  const visit = node => {
    if (Array.isArray(node)) return node.forEach(visit)
    if (!node || typeof node !== 'object') return
    if (typeof node.type === 'string' && compares(node, ids)) lines.push(text.slice(0, node.start).split('\n').length)
    for (const value of Object.values(node)) if (value && typeof value === 'object') visit(value)
  }
  visit(parseSync(file, text).program)
  return lines
}

export const growth = (file, before, lines) => lines.length <= before ? [] : [
  `${file}:${lines.at(-1)}: compares the name of an agent in ${lines.length} place${lines.length === 1 ? '' : 's'}, and main does so in ${before}. The places are on line ${lines.join(', ')}.`,
]

export function check({ root, base }) {
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 1e8, stdio: ['ignore', 'pipe', 'pipe'] })
  const ids = new Set(idsIn(readFileSync(join(root, LIST), 'utf8')))
  const moved = new Map()
  for (const line of git('diff', '--name-status', '-M', '--diff-filter=R', base, '--', ...READ).split('\n').filter(Boolean)) {
    const [, from, to] = line.split('\t')
    moved.set(to, from)
  }
  const changed = new Set([...git('diff', '--name-only', '--diff-filter=d', base, '--', ...READ).split('\n'), ...git('ls-files', '--others', '--exclude-standard', '--', ...READ).split('\n')])
  return [...changed].filter(file => isRead(file) && existsSync(join(root, file))).flatMap(file => {
    const now = placesIn(file, readFileSync(join(root, file), 'utf8'), ids)
    if (!now.length) return []
    const old = moved.get(file) ?? file
    const was = git('ls-tree', '--name-only', base, '--', old).trim()
    return growth(file, was ? placesIn(old, git('show', `${base}:${old}`), ids).length : 0, now)
  })
}
