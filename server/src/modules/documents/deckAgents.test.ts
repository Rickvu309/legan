import assert from 'node:assert/strict'
import { test } from 'node:test'
import { AGENTS } from '../../platform/agents/agentList.ts'
import { s, toolsOf } from './testing/deckRuns.ts'

const CODEX = { pick: { source: `codex/mark/${'e'.repeat(64)}`, model: null, machine: null } }
const MESSAGE = 'Make slides about the tools whose names start with mcp__legan__airdesign'
await assert.rejects(s.claim(), /nothing to claim/)

const parts = (prompt: string) => {
  const end = prompt.indexOf('\n\n---\n\n')
  return [prompt.slice(0, end), prompt.slice(end)] as const
}

test('another agent that may use the slide tools builds and changes a deck with them, under the names it knows', async t => {
  const { toolPrefix, searchesTools, picturesAtOnce } = AGENTS.codex
  t.after(() => {
    Object.assign(AGENTS.codex, { toolPrefix, searchesTools, picturesAtOnce })
    Object.assign(AGENTS.codex.can, { slideTools: false })
  })
  Object.assign(AGENTS.codex, { toolPrefix: 'legan__', searchesTools: true, picturesAtOnce: 5 })
  Object.assign(AGENTS.codex.can, { slideTools: true })

  const run = await s.start(MESSAGE, { sessionId: 'ses-agents', ...CODEX })
  const spec = await s.claim()
  assert.equal(spec.agent, 'codex')
  assert.ok(toolsOf(spec).allow.every(name => name.startsWith('mcp__legan__airdesign_')))
  const [rules, request] = parts(spec.prompt)
  assert.match(rules, /the tools whose names start with legan__airdesign/)
  assert.doesNotMatch(rules, /mcp__legan__/)
  assert.equal(rules.split('at most 5 slides in one call').length, 2)
  assert.equal(rules.split('Search for legan__airdesign once').length, 2)
  assert.ok(request.includes(MESSAGE))
  await s.title(toolsOf(spec), 'Made by another agent')
  await s.finish(spec)
  assert.ok((await s.documentOf(run.id))?.data?.['design'])

  await s.start('Change the title', { sessionId: 'ses-agents', ...CODEX })
  const next = await s.claim()
  assert.match(parts(next.prompt)[0], /is open in the tools whose names start with legan__airdesign/)
  await s.title(toolsOf(next), 'Changed by another agent')
  await s.finish(next)
  assert.equal((await s.painted(`/api/documents/deck-${run.id}/slides`)).slides[0]?.title, 'Changed by another agent')
})

test('work with no slides gives that agent no tools and no word about searching or pictures', async t => {
  t.after(() => {
    Object.assign(AGENTS.codex, { searchesTools: false, picturesAtOnce: null })
    Object.assign(AGENTS.codex.can, { slideTools: false })
  })
  Object.assign(AGENTS.codex, { searchesTools: true, picturesAtOnce: 5 })
  Object.assign(AGENTS.codex.can, { slideTools: true })
  await s.start('Write a report', { sessionId: 'ses-agents-text', ...CODEX })
  const spec = await s.claim()
  assert.equal(spec.tools, undefined)
  assert.doesNotMatch(spec.prompt, /pictures of at most|tool search/)
  await s.finish(spec)
})

test('while the list gives Codex no slide tools, it gets none, and its rules keep the words they were written in', async () => {
  await s.start(MESSAGE, { sessionId: 'ses-agents-none', ...CODEX })
  const spec = await s.claim()
  assert.equal(spec.tools, undefined)
  assert.match(parts(spec.prompt)[0], /the tools whose names start with mcp__legan__airdesign/)
  await s.finish(spec)
})

const claude = (version: string) => ({ agents: [{ id: 'claude', name: 'Claude Code', version, model: 'sonnet' }] })

test('slides wait for a Claude Code that Legan still supports, and each one it supports gets the slide tools', async () => {
  await s.start('Make slides', { sessionId: 'ses-agents-version' })
  for (const version of ['2.1.168', '2.1.200', '2.1.318']) {
    for (const runner of ['0.2.30', undefined]) await assert.rejects(s.claim({ ...claude(version), ...(runner && { version: runner }) }), /nothing to claim/, version)
  }
  const spec = await s.claim(claude('2.1.319'))
  assert.ok(toolsOf(spec).allow.length > 0)
  await s.finish(spec)
})
