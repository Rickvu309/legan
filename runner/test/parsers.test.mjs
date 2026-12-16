// The parsers are copies of app/worker's. Every recorded fixture must replay to the events the originals produced,
// which fixtures/events.json holds (recorded from app/worker at the time of the copy).
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import test from 'node:test'
import { claudeArgs, codexArgs, questionOf, wrapPrompt } from '../agents.mjs'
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
  // Spot checks, so the golden file can't drift into nonsense unnoticed.
  assert.deepEqual(golden['write-and-read.jsonl'].map(e => e.type), ['started', 'step', 'stepDone', 'step', 'stepDone', 'text', 'done'])
  assert.equal(golden['write-and-read.jsonl'][1].label, 'Wrote note.md')
  assert.deepEqual(golden['codex-answer.jsonl'].at(-1).tokens, { input: 57398, output: 334 })
  assert.equal(golden['codex-write-blocked.jsonl'].at(-1).reason, 'sandbox')
})

test('Claude Code never gets a shell, and Codex stays in its workspace-write sandbox', () => {
  const claude = claudeArgs({ model: 'haiku', sessionId: 'session-42' })
  assert.doesNotMatch(claude[claude.indexOf('--tools') + 1], /Bash/)
  assert.deepEqual(claude.slice(claude.indexOf('--resume'), claude.indexOf('--resume') + 2), ['--resume', 'session-42'])
  const codex = codexArgs({})
  assert.equal(codex[codex.indexOf('--sandbox') + 1], 'workspace-write')
  const resume = codexArgs({ sessionId: '01a27d0b-9e00-7483-9b3b-68167cd22470' })
  assert.ok(resume.includes('sandbox_mode="workspace-write"'))
  for (const args of [claude, codex, resume]) assert.ok(!args.some(a => /danger|bypass/.test(a)))
})

test('the prompt tells the agent how to ask, and the last LEGAN_QUESTION line is the question', () => {
  const prompt = wrapPrompt({ prompt: 'Tóm tắt hợp đồng', inputs: [{ fileId: 'f', path: 'hop-dong.docx' }] })
  assert.match(prompt, /LEGAN_QUESTION:/)
  assert.match(prompt, /inputs\/hop-dong\.docx/)
  assert.ok(prompt.endsWith('Tóm tắt hợp đồng'))
  assert.equal(questionOf('Done.'), null)
  assert.equal(questionOf('I read it.\nLEGAN_QUESTION: Năm nào?\n'), 'Năm nào?')
  assert.equal(questionOf('  LEGAN_QUESTION:   '), null)
})
