import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { test } from 'node:test'

const M = new URL('../', import.meta.url)
const F = 'mcp/kinds/factory.ts'
const R = 'factory/actions/read.ts'
const B = 'runs/turnsBefore.ts'
const S = 'runs/store.ts'
const [tb, ts] = ['runs/turnsBefore.test.ts', 'mcp/served.test.ts']
const ANY = 'text counts as sent until'
const RUNS = ['runs/private.test.ts', 'runs/material.test.ts', 'workspace/workspace.test.ts', 'channels/sharedAgain.test.ts', 'runs/take.test.ts', 'bot/tools.test.ts', 'runs/otherChats.test.ts', 'mcp/kinds/runs.test.ts'].join()
const CASES: [string, string, string, string, string, string][] = [
  ['a left out turn counts', B, ' && !asked.without.includes(turn.id)', '', tb, 'same as when'],
  ['b later turns count', B, 'Number(turn.n) <= Number(asked.n) && ', '', tb, 'same as when'],
  ['c no turns is open', B, ' || behind(turn).some(hasNone)', '', tb, 'same as when'],
  ['d one pass only', B, 'size < reached.size;', 'size < 0;', tb, 'same as when'],
  ['e other chats do not count', B, ' || behind(turn).some(id => reached.has(id))', '', tb, 'same as when'],
  ['f each run looks at all', B, 'if (before.some(one => counts(one, turn)))', 'if (before.filter(one => counts(one, turn)).length)', tb, 'work grows'],
  ['g closed takes unknown as open', S, '!turns.has(id) || reached.has(id)', 'reached.has(id)', RUNS, '.'],
  ['h closed forgets the turns before', S, '!turns.has(id) || reached.has(id)', '!turns.has(id) || closed.has(id as RunId)', RUNS, '.'],
  ['i readable forgets a run that leaves itself out', S, '!row.without.includes(row.id) && !refused', '!refused', RUNS, '.'],
  ['j first time shared again is enough', 'workspace/read.ts', 'Math.max(at.getTime(), lastAgain.get(id) ?? 0)', 'Math.min(at.getTime(), lastAgain.get(id) ?? Infinity)', RUNS, '.'],
  ['k shared again never counts', 'workspace/read.ts', 'ref.at.getTime() < (lastAgain.get(ref.id) ?? 0)', 'ref.at.getTime() < 0', RUNS, '.'],
  ['l out of scope', R, "outOfScope ?? ''", "''", ts, ANY],
  ['m repository', R, "repository ?? ''", "''", ts, ANY],
  ['n pins', R, 'pins ?? null', 'null', ts, ANY],
  ['o the page mark', R, 'contentMark([markOf(data), ', "contentMark(['', ", ts, ANY],
  ['p order is sent under the page mark', F, 'sent: { what: \'text\', record: id, version: textMark },\n      }', 'sent: { what: \'text\', record: id, version: mark },\n      }', ts, ANY],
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
  assert.deepEqual(green, [])
})
