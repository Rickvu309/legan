import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { testSignIn } from '../identity/index.ts'
import type { RunRow } from './store.ts'
import { skillNamesIn, skillsFor } from './skills.ts'
import { setup } from './testing/setup.ts'

type Row = Parameters<typeof skillsFor>[0]
const { samples: SAMPLES, skipped: SKIPPED } = JSON.parse(readFileSync(new URL('../../../../runner/fixtures/skill-names.json', import.meta.url), 'utf8')) as { samples: Array<{ text: string; starts: boolean }>; skipped: string[] }
const row = (message: string, more: Partial<RunRow> = {}): Row => ({ ask: null, work: null, mode: 'work', factory: null, written_by: null, message, ...more })
const around = (message: string, before = 'Rules.') => `${before}\n\n---\n\n${message}`
const KEPT = { noSkills: false }
const OFF = { noSkills: [] }

test('every text that starts a skill in Codex is found', () => {
  for (const { text, starts } of SAMPLES) {
    const sample = text.replaceAll('NAME', 'invoice').replaceAll('PATH', '/home/ana/.codex/skills/invoice/SKILL.md')
    if (starts) assert.ok(skillNamesIn(sample).length > 0, text)
    if (starts) assert.deepEqual(skillsFor(row('Read it'), around('Read it', sample)), OFF, text)
  }
})

test('a turn with only the person’s own words keeps their skills', () => {
  for (const message of ['Use $invoice on this document', '$invoice and $invoice again', 'It costs $5', 'Go on', '']) assert.deepEqual(skillsFor(row(message), around(message, 'Document: Prices and plans')), KEPT, message)
})

test('a name in any other part of the turn leaves the skills out', () => {
  const message = 'Read this'
  for (const before of ['Document: $invoice', 'File: inputs/$invoice.txt', 'Person: $invoice', '[$a](/x/SKILL.md)']) assert.deepEqual(skillsFor(row(message), around(message, before)), OFF, before)
  assert.deepEqual(skillsFor(row(message), `${around(message)}\n\nAgreed: $invoice`), OFF)
  assert.deepEqual(skillsFor(row('Use $invoice'), around('Use $invoice', 'Document: $invoice')), { noSkills: ['invoice'] }, 'the same name in the document')
})

test('a common name of the system in any part of the turn is no skill, and any longer name can be one', () => {
  const message = 'Use $invoice and $HOME'
  const log = SKIPPED.flatMap(name => [`$${name}`, `$${name.toLowerCase()}`, `[$${name}](/x/SKILL.md)`]).join(' ')
  assert.deepEqual(skillsFor(row(message), around(message, log)), KEPT)
  assert.deepEqual(skillsFor(row(message), around(message, `${log} $invoice`)), { noSkills: ['invoice'] })
  for (const name of SKIPPED) for (const other of [`${name}S`, `${name}:x`, `MY_${name}`]) assert.deepEqual(skillsFor(row(message), around(message, `$${other}`)), { noSkills: ['invoice'] }, other)
})

test('what the person quotes or pastes as code is not their word for a skill', () => {
  for (const pasted of ['> $invoice\n\nWhat is this?', 'What is this?\n```\n$invoice\n```', 'See https://example.com/$invoice']) assert.deepEqual(skillsFor(row(pasted), around(pasted)), OFF, pasted)
  const both = 'Use $prices here\n\n> $invoice'
  assert.deepEqual(skillsFor(row(both), around(both)), { noSkills: ['prices'] })
})

test('without certainty about who wrote what, the skills are left out', () => {
  const message = 'Go on'
  const unsure: Array<Partial<RunRow>> = [{ mode: null }, { mode: 'outside' }, { mode: 'chat' }, { work: {} as RunRow['work'] }, { factory: {} as RunRow['factory'] }]
  for (const more of unsure) assert.deepEqual(skillsFor(row(message, more), around(message)), OFF, JSON.stringify(more))
  assert.deepEqual(skillsFor(row(message), around('Something else')), OFF, 'the message is not in the prompt')
})

test('a message that the person did not write names no skill for them', () => {
  const message = 'Use $invoice'
  for (const more of [{ written_by: { by: 'agent', run: 'run-1' } }, { written_by: { by: 'legan' } }, { ask: { way: 'fork' } }] as Array<Partial<RunRow>>) assert.deepEqual(skillsFor(row(message, more), around(message)), OFF, JSON.stringify(more))
  assert.deepEqual(skillsFor(row(message, { mode: 'outside' }), around(message)), { noSkills: ['invoice'] })
})

test('a skill named in a message of theirs inside an earlier attempt is their word too', () => {
  const [message, later] = ['Go on', 'Use $invoice']
  const prompt = around(`${message}\n\n${later}`)
  assert.deepEqual([skillsFor(row(message), prompt, [later]), skillsFor(row(message), prompt)], [KEPT, OFF])
})

test('a very long text takes no longer than its length', { timeout: 5000 }, () => {
  for (const part of ['$a ', '$', '[$a](', '$a']) skillsFor(row(part.repeat(50_000)), around(part.repeat(100_000)))
})

test('the computer is told in the turn itself, also when a new conversation carries earlier words', async () => {
  const s = await setup()
  const { accountId } = await testSignIn(s.app, s.platform)
  const { token } = await s.pair(accountId)
  const turn = async (message: string) => {
    await s.start(accountId, { sessionId: 'ses-skills', message })
    const [spec] = await s.claim(token)
    assert.ok(spec)
    assert.equal((await s.report(token, spec.id, spec.leaseToken, [{ seq: 1, type: 'done', text: 'Done.', files: [] }])).status, 200)
    return spec
  }
  const first = await turn('Use $invoice for this')
  assert.deepEqual([first.mode, first.noSkills], ['work', false], first.prompt)
  const second = await turn('And now shorter')
  assert.match(second.prompt, /\$invoice/)
  assert.deepEqual(second.noSkills, [])
})
