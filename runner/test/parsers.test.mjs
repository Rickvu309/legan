import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import test from 'node:test'
import { claudeArgs, codexArgs, questionOf } from '../agents.mjs'
import { createCodexParser } from '../codex-json.mjs'
import { createStreamParser } from '../stream-json.mjs'
import { FIXTURE_CWD, fixture } from './fake-agents.mjs'

const golden = JSON.parse(readFileSync(new URL('../fixtures/events.json', import.meta.url), 'utf8'))
const names = readdirSync(new URL('../fixtures/', import.meta.url)).filter(f => f.endsWith('.jsonl')).sort()

test('every recorded fixture replays to the same events as the original parsers', () => {
  assert.deepEqual(names, Object.keys(golden).sort())
  for (const name of names) {
    const parse = (name.startsWith('codex-') ? createCodexParser : createStreamParser)({ cwd: FIXTURE_CWD })
    assert.deepEqual(fixture(name.replace('.jsonl', '')).trim().split('\n').flatMap(parse), golden[name], name)
  }
  assert.deepEqual(golden['write-and-read.jsonl'].map(e => e.type), ['started', 'step', 'stepDone', 'step', 'stepDone', 'text', 'done'])
  assert.equal(golden['write-and-read.jsonl'][1].label, 'Wrote note.md')
  assert.deepEqual(golden['codex-answer.jsonl'].at(-1).tokens, { input: 57398, output: 334 })
  assert.equal(golden['codex-write-blocked.jsonl'].at(-1).reason, 'sandbox')
  assert.deepEqual(golden['codex-reasoning.jsonl'].map(e => e.type), ['started', 'text', 'text', 'text', 'done'])
  assert.match(golden['codex-reasoning.jsonl'][1].text, /Counting text manually/)
  assert.deepEqual(golden['codex-document.jsonl'].map(e => e.type), ['started', 'text', 'step', 'stepDone', 'step', 'stepDone', 'text', 'done'])
})

test('Codex sends reasoning summaries so a long think shows progress', () => {
  for (const args of [codexArgs({}), codexArgs({ sessionId: '01a27d0b-9e00-7483-9b3b-68167cd22470' })]) {
    assert.equal(args[args.indexOf('model_reasoning_summary="detailed"') - 1], '-c')
  }
  const parse = createCodexParser({ cwd: FIXTURE_CWD })
  assert.deepEqual(parse(JSON.stringify({ type: 'item.completed', item: { id: 'item_0', type: 'reasoning', text: '' } })), [])
})

test('a file Claude Code starts writing shows as a step before any of its content has streamed', () => {
  const lines = fixture('write-streaming').trim().split('\n')
  const parse = createStreamParser({ cwd: FIXTURE_CWD })
  const at = lines.findIndex(line => parse(line).some(e => e.type === 'step'))
  const streamed = lines.slice(0, at + 1).map(line => JSON.parse(line).event?.delta?.partial_json ?? '').join('')
  assert.ok(streamed.includes(`"file_path": "${FIXTURE_CWD}/note.md"`) && !streamed.includes('"content"'), streamed)
  assert.deepEqual(golden['write-streaming.jsonl'].slice(1, 3).map(({ type, label, detail }) => [type, label, detail]), [['step', 'Writing note.md', ''], ['stepDone', 'Wrote note.md', '3 lines']])
})

test('Claude Code never gets a shell, and Codex stays in its workspace-write sandbox', () => {
  const claude = claudeArgs({ model: 'haiku', sessionId: 'session-42' })
  assert.ok(claude.includes('--include-partial-messages'))
  assert.doesNotMatch(claude[claude.indexOf('--tools') + 1], /Bash/)
  assert.deepEqual(claude.slice(claude.indexOf('--resume'), claude.indexOf('--resume') + 2), ['--resume', 'session-42'])
  const codex = codexArgs({})
  assert.equal(codex[codex.indexOf('--sandbox') + 1], 'workspace-write')
  const resume = codexArgs({ sessionId: '01a27d0b-9e00-7483-9b3b-68167cd22470' })
  assert.ok(resume.includes('sandbox_mode="workspace-write"'))
  for (const args of [claude, codex, resume]) assert.ok(!args.some(a => /danger|bypass/.test(a)))
})

test('the last LEGAN_QUESTION line is the question', () => {
  assert.equal(questionOf('Done.'), null)
  assert.equal(questionOf('I read it.\nLEGAN_QUESTION: Năm nào?\n'), 'Năm nào?')
  assert.equal(questionOf('  LEGAN_QUESTION:   '), null)
})
