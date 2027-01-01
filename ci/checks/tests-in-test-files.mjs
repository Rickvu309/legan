import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { isTest } from './lanes.mjs'

const { parseSync, Visitor } = createRequire(new URL('../../app/package.json', import.meta.url))('oxc-parser')

export const summary = 'Node tests stay in test files'
export const fix = 'move the test call into a *.test file so a retry cannot skip a different test at the same helper line.'

const definitions = new Set(['default', 'test', 'it', 'describe', 'suite'])
const modifiers = new Set(['only', 'skip', 'todo'])
const fromNode = node => node.type === 'CallExpression' && node.callee.name === 'require' && node.arguments[0]?.value === 'node:test'

function testNames(body) {
  const names = new Map()
  for (const node of body) {
    if (node.type === 'ImportDeclaration' && node.source.value === 'node:test' && node.importKind !== 'type') {
      for (const spec of node.specifiers) {
        if (spec.importKind === 'type') continue
        const name = spec.type === 'ImportNamespaceSpecifier' ? '*' : spec.imported?.name ?? 'default'
        names.set(spec.local.name, name)
      }
    }
    if (node.type !== 'VariableDeclaration') continue
    for (const { id, init } of node.declarations) {
      if (!init || !fromNode(init)) continue
      if (id.type === 'Identifier') names.set(id.name, 'default')
      if (id.type === 'ObjectPattern') {
        for (const prop of id.properties) if (prop.value?.type === 'Identifier') names.set(prop.value.name, prop.key.name)
      }
    }
  }
  return names
}

function registersTest(callee, names) {
  if (callee.type === 'Identifier') return definitions.has(names.get(callee.name))
  if (fromNode(callee)) return true
  if (callee.type !== 'MemberExpression') return false
  const method = callee.computed ? callee.property.value : callee.property.name
  if (modifiers.has(method)) return registersTest(callee.object, names)
  return definitions.has(method) && (fromNode(callee.object) || ['*', 'default', 'test'].includes(names.get(callee.object.name)))
}

function scan(file, source) {
  if (!source.includes('node:test') && !/\.\s*test\s*\((?!\s*[\w$.]+\s*\))/.test(source)) return []
  const { program } = parseSync(file, source)
  const names = testNames(program.body)
  const problems = []
  new Visitor({
    CallExpression({ callee, arguments: args }) {
      const subtest = callee.type === 'MemberExpression' && !callee.computed && callee.property.name === 'test' && args.length >= 2
      if (!subtest && !registersTest(callee, names)) return
      const line = source.slice(0, callee.start).split('\n').length
      problems.push(`${file}:${line}  ${source.slice(callee.start, callee.end)}()`)
    },
  }).visit(program)
  return problems
}

export function check({ root }) {
  const files = execFileSync('git', ['ls-files', '-co', '--exclude-standard', '-z'], { cwd: root, encoding: 'utf8' }).split('\0')
  const problems = []
  for (const file of files.sort()) {
    if (!/\.[cm]?[jt]sx?$/.test(file) || isTest(file) || file === 'ci/verify/fixtures/factory/stock-room/test/stock.mjs') continue
    const path = join(root, file)
    if (existsSync(path)) problems.push(...scan(file, readFileSync(path, 'utf8')))
  }
  return problems
}
