import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { NOTES_MD, SALES_CSV, TARGETS } from '../acceptance/samples.mjs'
import { runnerEnv, runnerUp, standInShim } from './core/runners.mjs'

const agent = join(import.meta.dirname, '../acceptance/agent.mjs')

function scratch(t) {
  const dir = mkdtempSync(join(tmpdir(), 'verify-real-agent-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const claude = join(dir, 'claude')
  writeFileSync(claude, `#!/bin/sh\ncat > /dev/null\nprintf '%s\\n' "$@" > ${JSON.stringify(join(dir, 'args'))}\necho '{"type":"result","subtype":"success","is_error":false,"result":"ok"}'\n`)
  chmodSync(claude, 0o755)
  return { dir, claude }
}

const start = (dir, env, prompt, args) => spawnSync(process.execPath, [agent, ...args], { cwd: dir, input: prompt, encoding: 'utf8', env: { PATH: process.env.PATH, ACCEPTANCE_AGENT_CALLS: join(dir, 'calls.jsonl'), ...env } })
const calls = dir => readFileSync(join(dir, 'calls.jsonl'), 'utf8').trim().split('\n').map(line => JSON.parse(line))

test('an untagged prompt reaches the real Claude Code on the capped model, and the log keeps the model the app asked for', t => {
  const { dir, claude } = scratch(t)
  const out = start(dir, { ACCEPTANCE_REAL_CLAUDE: claude, ACCEPTANCE_REAL_MODEL: 'haiku' }, 'Write the report.', ['-p', '--model', 'sonnet', '--output-format', 'stream-json'])
  assert.equal(out.status, 0, out.stderr)
  assert.deepEqual(readFileSync(join(dir, 'args'), 'utf8').trim().split('\n'), ['-p', '--model', 'haiku', '--output-format', 'stream-json'])
  const [started] = calls(dir)
  assert.equal(started.model, 'sonnet')
  assert.equal(started.ranModel, 'haiku')
  assert.equal(started.real, true)
})

test('with no model asked for, the cap adds one; without a cap the args pass through untouched', t => {
  const { dir, claude } = scratch(t)
  start(dir, { ACCEPTANCE_REAL_CLAUDE: claude, ACCEPTANCE_REAL_MODEL: 'haiku' }, 'Hi.', ['-p'])
  assert.deepEqual(readFileSync(join(dir, 'args'), 'utf8').trim().split('\n'), ['-p', '--model', 'haiku'])
  start(dir, { ACCEPTANCE_REAL_CLAUDE: claude }, 'Hi.', ['-p', '--model', 'opus'])
  assert.deepEqual(readFileSync(join(dir, 'args'), 'utf8').trim().split('\n'), ['-p', '--model', 'opus'])
})

test('a tagged prompt still goes to the stand-in when a real Claude Code is there', t => {
  const { dir, claude } = scratch(t)
  const out = start(dir, { ACCEPTANCE_REAL_CLAUDE: claude, ACCEPTANCE_REAL_MODEL: 'haiku' }, '[stand-in:deck] Make it.', ['-p', '--model', 'sonnet'])
  assert.match(out.stdout, /Wrote deck\.json/)
  assert.match(readFileSync(join(dir, 'deck.json'), 'utf8'), /Q1 in numbers/)
  assert.throws(() => readFileSync(join(dir, 'args')))
})

test('a resumed run whose prompt dropped the tag keeps the task folder\'s stand-in, the way a resumed session keeps its task', t => {
  const { dir } = scratch(t)
  start(dir, {}, '[stand-in:deck] Make it.', ['-p'])
  const out = start(dir, {}, 'Run it again.', ['-p', '--resume', 'abc'])
  assert.match(out.stdout, /Wrote deck\.json/)
  assert.equal(calls(dir).filter(c => !c.ended).at(-1).marker, 'deck')
  assert.match(start(dir, {}, 'Run it again.', ['-p']).stdout, /No real agent in stand-in mode/)
})

test('a real verify runner keeps the person\'s HOME for the agent and puts only its state in the private folder', t => {
  const { dir, claude } = scratch(t)
  const home = join(dir, 'runner-home')
  const shim = standInShim(home, 'real', { claude, model: 'haiku' })
  const real = runnerEnv(home, shim, { real: true })
  assert.equal(real.HOME, process.env.HOME)
  assert.equal(real.LEGAN_HOME, join(home, '.legan'))
  assert.equal(real.LEGAN_CLAUDE, shim)
  const text = readFileSync(shim, 'utf8')
  assert.match(text, /ACCEPTANCE_REAL_CLAUDE=/)
  assert.match(text, /ACCEPTANCE_REAL_MODEL='haiku'/)
  assert.match(text, new RegExp(`ACCEPTANCE_AGENT_CALLS='${home}/agent-calls.jsonl'`))
  assert.ok(!Object.keys(real).some(key => /^(CLAUDECODE|CLAUDE_CODE_)/.test(key)))
  assert.equal(runnerEnv(home, shim, { real: false }).HOME, home)
})

test('runner up refuses a real agent with --install, and --model without a real agent, before it touches the site', async () => {
  const target = { site: 'http://127.0.0.1:9', token: 'x', run: null, live: true }
  await assert.rejects(runnerUp({ target, standIn: 'real', install: true }), /use one or the other/)
  await assert.rejects(runnerUp({ target, standIn: 'slow', model: 'haiku' }), /goes with --stand-in real/)
})

test('the acceptance sample files in the journey fixtures are the ones the API acceptance uses', async () => {
  const fixtures = join(import.meta.dirname, 'fixtures/acceptance')
  assert.equal(readFileSync(join(fixtures, 'sales-q1.csv'), 'utf8'), SALES_CSV)
  assert.equal(readFileSync(join(fixtures, 'customer-notes.md'), 'utf8'), NOTES_MD)
  const require = createRequire(join(import.meta.dirname, '../../server/package.json'))
  const { default: JSZip } = await import(require.resolve('jszip'))
  const zip = await JSZip.loadAsync(readFileSync(join(fixtures, 'q1-targets.docx')))
  const xml = await zip.file('word/document.xml').async('string')
  assert.deepEqual([...xml.matchAll(/<w:t[^>]*>([^<]*)<\/w:t>/g)].map(m => m[1]), TARGETS)
})
