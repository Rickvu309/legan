import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { check, idsIn, isRead, placesIn } from './agent-names.mjs'

const LIST = 'server/src/platform/agents/agentList.ts'
const IDS = new Set(['claude', 'codex', 'grok'])
const places = (text, file = 'a.ts') => placesIn(file, text, IDS)

test('a comparison with the name of an agent is found in every way it is written', () => {
  assert.deepEqual(places("const a = x === 'codex'\nconst b = 'claude' !== x\nconst c = x == `grok`"), [1, 2, 3])
  assert.deepEqual(places("switch (x) {\n  case 'codex': break\n  case 'other': break\n}"), [2])
  assert.deepEqual(places("const a = ['claude', 'codex'].includes(x)\nconst b = (['grok'] as const).includes(x)"), [1, 2])
  assert.deepEqual(places("export const A = () => x === 'codex' && <p>Codex</p>", 'a.tsx'), [1])
})

test('the name of an agent as a value, a key or a text is no comparison', () => {
  assert.deepEqual(places("const a = { codex: 1, agent: 'codex' }\nrun('codex')\nconst b = x === 'codex-cli'\nconst c = text.includes('codex')"), [])
})

test('tests, stories and the programs that check an install are not read', () => {
  assert.deepEqual(['runner/agents.mjs', 'app/src/a.tsx', 'server/src/a.ts'].map(isRead), [true, true, true])
  assert.deepEqual(['runner/test/a.mjs', 'runner/install/a.mjs', 'server/src/a.test.ts', 'server/src/modules/runs/testing/a.ts', 'app/src/A.stories.tsx', 'app/src/a.css'].map(isRead), [false, false, false, false, false, false])
})

test('the ids come from the list of agents, so a new agent counts too', () => {
  assert.deepEqual(idsIn("export const AGENT_IDS = ['claude', 'new'] as const"), ['claude', 'new'])
  assert.ok(idsIn(readFileSync(join(import.meta.dirname, '../..', LIST), 'utf8')).length > 1)
})

test('a file may keep or lose such places, also when it moves, and nothing else may gain one', t => {
  const root = mkdtempSync(join(tmpdir(), 'legan-agent-names-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const git = (...args) => execFileSync('git', ['-c', 'user.name=Check', '-c', 'user.email=check@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd: root, encoding: 'utf8' }).trim()
  const put = (file, text) => { mkdirSync(dirname(join(root, file)), { recursive: true }); writeFileSync(join(root, file), text) }
  const two = "export const a = x => x === 'codex'\nexport const b = x => x === 'claude'\nexport const rest = [1, 2, 3, 4, 5]\n"
  git('init', '-q')
  put(LIST, "export const AGENT_IDS = ['claude', 'codex'] as const\n")
  put('runner/old.mjs', two)
  put('runner/moves.mjs', two.replaceAll('rest', 'others'))
  git('add', '-A')
  git('commit', '-qm', 'base')
  const base = git('rev-parse', 'HEAD')
  assert.deepEqual(check({ root, base }), [])
  put('runner/old.mjs', two.split('\n').slice(1).join('\n'))
  renameSync(join(root, 'runner/moves.mjs'), join(root, 'runner/moved.mjs'))
  git('add', '-A')
  assert.deepEqual(check({ root, base }), [])
  put('runner/old.mjs', `${two}export const c = x => x === 'codex'\n`)
  put('shared/new.ts', "export const d = (x: string) => x === 'codex'\n")
  assert.deepEqual(check({ root, base }).sort(), [
    'runner/old.mjs:4: compares the name of an agent in 3 places, and main does so in 2. The places are on line 1, 2, 4.',
    'shared/new.ts:1: compares the name of an agent in 1 place, and main does so in 0. The places are on line 1.',
  ])
})
