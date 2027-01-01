import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'

const { parseSync } = createRequire(new URL('../../app/package.json', import.meta.url))('oxc-parser')

export const summary = 'scripts that export symbols guard top-level execution so importing them triggers no side effects'
export const fix = 'guard top-level entry calls (main(), run(), process.exit(), spawn(), createServer()) with import.meta.main or a process.argv[1] path check.'

const ROOTS = ['ci', 'runner', 'app/scripts', 'site/scripts', 'docs-site/scripts']
const CODE = /\.(?:mjs|js|ts)$/
const SKIP = /(?:\.test\.|\.stories\.|\/test\/)/
const SIDE_EFFECT = new Set(['main', 'run', 'exit', 'spawn', 'spawnSync', 'execSync', 'execFileSync', 'createServer', 'listen', 'unlinkSync', 'rmSync'])

function lineOf(source, offset) {
  let line = 1
  for (let i = 0; i < offset; i++) if (source.charCodeAt(i) === 10) line++
  return line
}

function unwrapCall(expr) {
  let node = expr
  while (node) {
    if (node.type === 'AwaitExpression') node = node.argument
    else if (node.type === 'UnaryExpression' && node.operator === 'void') node = node.argument
    else if (node.type === 'ParenthesizedExpression') node = node.expression
    else break
  }
  return node?.type === 'CallExpression' ? node : null
}

function rootCallName(call) {
  let node = call
  while (node?.type === 'CallExpression') {
    if (node.callee?.type === 'MemberExpression' && (node.callee.property?.name === 'then' || node.callee.property?.name === 'catch' || node.callee.property?.name === 'finally')) {
      node = node.callee.object
      continue
    }
    return node.callee?.name ?? node.callee?.property?.name ?? ''
  }
  return ''
}

export function scanSource(file, source) {
  if (!CODE.test(file) || SKIP.test(file) || !/\bexport\b/.test(source)) return []
  const parsed = parseSync(file, source, { lang: file.endsWith('.ts') ? 'ts' : 'js' })
  const hasExport = parsed.program.body.some(stmt => stmt.type.startsWith('Export'))
  if (!hasExport) return []
  const problems = []
  for (const stmt of parsed.program.body) {
    if (stmt.type !== 'ExpressionStatement') continue
    const call = unwrapCall(stmt.expression)
    if (!call) continue
    const name = rootCallName(call)
    const snippet = source.slice(stmt.start, stmt.end)
    if (SIDE_EFFECT.has(name) || /\.then\s*\(|\.catch\s*\(/.test(snippet)) {
      problems.push(`${file}:${lineOf(source, stmt.start)}  script-top-level-side-effect  exporting script invokes ${name || 'async work'}() at module top level; guard with import.meta.main or argv check`)
    }
  }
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
