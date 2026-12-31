import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { test } from 'node:test'

const M = new URL('../', import.meta.url)
const S = 'runs/store.ts'
const RUNS = ['runs/manyRuns.test.ts', 'workspace/workspace.test.ts'].join()
const CASES: [string, string, string, string, string, string][] = [
  ['h closed forgets the turns before', S, '!turns.has(id) || reached.has(id)', '!turns.has(id) || closed.has(id as RunId)', RUNS, '.'],
  ['i readable forgets a run that leaves itself out', S, '!row.without.includes(row.id) && !refused', '!refused', RUNS, '.'],
  ['j first time shared again is enough', 'workspace/read.ts', 'Math.max(at.getTime(), lastAgain.get(id) ?? 0)', 'Math.min(at.getTime(), lastAgain.get(id) ?? Infinity)', RUNS, '.'],
]

test('each rule alone, with pdf', { timeout: 1_500_000 }, () => {
  const { NODE_TEST_CONTEXT: _, ...env } = process.env
  const green: string[] = []
  for (const [name, file, from, to, tests, pattern] of CASES) {
    const at = new URL(file, M)
    const before = readFileSync(at, 'utf8')
    assert.equal(before.split(from).length, 2, name)
    writeFileSync(at, before.replace(from, () => to))
    const { status, stdout, stderr } = spawnSync(process.execPath, ['--test', '--test-reporter=spec', `--test-name-pattern=${pattern}`, ...tests.split(',').map(one => new URL(one, M).pathname)], { env, encoding: 'utf8' })
    writeFileSync(at, before)
    const out = `${stdout}${stderr}`
    const why = /(?:AssertionError|Error)[^\n]*(?:\n[^\n]*){0,6}/.exec(out)?.[0].replace(/\s+/g, ' ').slice(0, 200)
    process.stdout.write(`RED? ${name}: ${status === 0 ? 'GREEN' : 'red'} | ${[...new Set([...out.matchAll(/✖ ([^\n]*?) \(/g)].map(m => m[1]))].join(' ; ').slice(0, 200)} | ${why}\n`)
    if (status === 0) green.push(name)
  }
  const { status } = spawnSync(process.execPath, ['--test', ...RUNS.split(',').map(one => new URL(one, M).pathname)], { env })
  assert.equal(status, 0, 'without a change')
  assert.deepEqual(green, [])
})
