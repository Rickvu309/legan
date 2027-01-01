import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { inflateRawSync } from 'node:zlib'
import { claudeArgs } from '../../runner/agents.mjs'
import { createStreamParser } from '../../runner/stream-json.mjs'
import { NOTES_MD, SALES_CSV, TARGETS } from '../acceptance/samples.mjs'
import { runnerEnv, runnerUp, standInShim } from './core/runners.mjs'

const agent = join(import.meta.dirname, '../acceptance/agent.mjs')

function zipEntry(zip, name) {
  let at = zip.readUInt32LE(zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06])) + 16)
  while (zip.readUInt32LE(at) === 0x02014b50) {
    const [method, size, nameLength, extra, comment, local] = [zip.readUInt16LE(at + 10), zip.readUInt32LE(at + 20), zip.readUInt16LE(at + 28), zip.readUInt16LE(at + 30), zip.readUInt16LE(at + 32), zip.readUInt32LE(at + 42)]
    if (zip.toString('utf8', at + 46, at + 46 + nameLength) === name) {
      const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28)
      const data = zip.subarray(start, start + size)
      return method === 8 ? inflateRawSync(data) : data
    }
    at += 46 + nameLength + extra + comment
  }
  throw new Error(`${name} is not in the zip`)
}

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

test('the agent that repeats answers with the words of the newest request alone', t => {
  const { dir } = scratch(t)
  assert.match(start(dir, {}, 'Earlier: [stand-in:repeat] Order 40 lids\n\n[stand-in:repeat] Order 60 lids\nMore below.', ['-p']).stdout, /"result":"You said: Order 60 lids"/)
})

test('in a chat, the agent that works until told shows half an answer first, and the rest without a file once told', async t => {
  const { dir } = scratch(t)
  const folder = join(dir, 'task')
  mkdirSync(folder)
  const child = spawn(process.execPath, [agent, ...claudeArgs({ chat: true, grants: { added: [], unheld: null } })], { cwd: folder, env: { PATH: process.env.PATH, ACCEPTANCE_AGENT_CALLS: join(dir, 'calls.jsonl') } })
  t.after(() => child.kill('SIGKILL'))
  const parse = createStreamParser({ cwd: folder, streams: ['textDelta'] })
  const events = []
  child.stdin.end('[stand-in:until-told] When does it come?')
  for await (const line of createInterface({ input: child.stdout })) {
    const before = events.length
    events.push(...parse(line))
    if (events.length > before && events.at(-1).type === 'textDelta' && events.filter(e => e.type === 'textDelta').length === 1) {
      assert.equal(events.at(-1).text, 'This is the first half of the answer.')
      writeFileSync(join(dir, 'agent-finish'), '')
    }
  }
  if (child.exitCode === null) await once(child, 'exit')
  const whole = 'This is the first half of the answer. This is the second half.'
  assert.deepEqual(events.map(e => [e.type, e.text]).slice(1), [['textDelta', whole.slice(0, 37)], ['textDelta', whole.slice(37)], ['text', whole], ['done', whole]])
  assert.deepEqual(readdirSync(folder), [])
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

test('the acceptance sample files in the journey fixtures are the ones the API acceptance uses', () => {
  const fixtures = join(import.meta.dirname, 'fixtures/acceptance')
  assert.equal(readFileSync(join(fixtures, 'sales-q1.csv'), 'utf8'), SALES_CSV)
  assert.equal(readFileSync(join(fixtures, 'customer-notes.md'), 'utf8'), NOTES_MD)
  const xml = zipEntry(readFileSync(join(fixtures, 'q1-targets.docx')), 'word/document.xml').toString('utf8')
  assert.deepEqual([...xml.matchAll(/<w:t[^>]*>([^<]*)<\/w:t>/g)].map(m => m[1]), TARGETS)
})
