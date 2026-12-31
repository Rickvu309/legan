import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { test } from 'node:test'

const M = new URL('../', import.meta.url)
const CASES: [string, string, string, string, string, string][] = [
  ['a name is printed as it is', 'mcp/kinds/facts.ts', 'fenced(oneLine(name, most), outside,', "fenced(most ? name : '', outside,", 'mcp/kinds/marked.test.ts', 'can end a mark'],
  ['find marks no title of a requirement', 'mcp/tools/find.ts', 'printedName({ name: title, outside }', "printedName({ name: title, outside: outside && kind !== 'requirement' }", 'mcp/kinds/marked.test.ts', 'others wrote is marked'],
  ['two questions at once', 'needs/office.ts', "const settings = own ? await records.get(accountId, 'storeValues', 'settings') : null", "const [settings] = await Promise.all([own ? records.get(accountId, 'storeValues', 'settings') : null, records.list(accountId, 'agentSessions', { ids: asked })])", 'mcp/kinds/marked.test.ts', 'one place in the database'],
]

test('each rule alone, with pdf', { timeout: 1_500_000 }, () => {
  const { NODE_TEST_CONTEXT: _, ...env } = process.env
  const green: string[] = []
  for (const [name, file, from, to, tests, pattern] of CASES) {
    const at = new URL(file, M)
    const before = readFileSync(at, 'utf8')
    assert.equal(before.split(from).length, 2, name)
    writeFileSync(at, before.replace(from, () => to))
    const { status, stdout, stderr } = spawnSync(process.execPath, ['--test', '--test-reporter=spec', `--test-name-pattern=${pattern}`, new URL(tests, M).pathname], { env, encoding: 'utf8' })
    writeFileSync(at, before)
    const out = `${stdout}${stderr}`
    const why = /(?:AssertionError|Error)[^\n]*(?:\n[^\n]*){0,6}/.exec(out)?.[0].replace(/\s+/g, ' ').slice(0, 200)
    process.stdout.write(`RED? ${name}: ${status === 0 ? 'GREEN' : 'red'} | ${[...new Set([...out.matchAll(/✖ ([^\n]*?) \(/g)].map(m => m[1]))].join(' ; ').slice(0, 200)} | ${why}\n`)
    if (status === 0) green.push(name)
  }
  assert.deepEqual(green, [])
})

test('tells', () => assert.fail('to show the lines'))
