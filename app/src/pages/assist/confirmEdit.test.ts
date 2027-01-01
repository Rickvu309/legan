import assert from 'node:assert/strict'
import test from 'node:test'
import type { SourceAnswer } from '../../../../shared/index.ts'
import { asksAgain } from './confirmEdit.ts'
import { forSending } from './editChoice.ts'
import type { Original } from './keptExtras.ts'

type Chosen = NonNullable<SourceAnswer['chosen']>
type Place = Parameters<typeof asksAgain>[3]

const PICKED: Original = { agent: 'claude', model: 'opus', machineId: 'desk', pick: { agent: 'claude', model: 'opus', machine: 'desk', source: 'claude/one' } }
const AUTOMATIC: Original = { agent: 'claude', model: 'opus', machineId: 'desk' }
const CHOSEN: Chosen = { agent: 'claude', machine: 'desk', source: 'claude/one', label: 'Studio', account: null, model: 'opus', reason: 'picked', because: 'picked' }
const PLAN: Place = { account: { called: 'account', cost: null, paid: false, onPlan: true }, computer: 'Desktop' }
const says = (asked: Original, more: Partial<Chosen> = {}, place: Place = PLAN) => asksAgain(asked, forSending(asked, { ...CHOSEN, ...more }), { ...CHOSEN, ...more }, place)

test('a message goes by itself when the check names exactly what was chosen', () => {
  assert.equal(says(PICKED), null)
  assert.equal(says(AUTOMATIC), null)
})

for (const [name, more] of [
  ['another computer', { machine: 'laptop' }], ['another account', { source: 'claude/two' }], ['another agent', { agent: 'codex' }], ['another model', { model: 'haiku' }], ['no model', { model: null }],
] as const) test(name + ' than the one chosen asks again', () => {
  assert.match(says(PICKED, more)!, /^This message would now go to .* with Studio on Desktop\. Press Send if that is right\.$/)
})

test('another account of the same hub asks again', () => {
  const asked: Original = { agent: 'claude', pick: { agent: 'claude', source: 'claude/hub/desk', account: 'main' } }
  const hub: Place = { account: { called: 'hub', cost: null, paid: false }, computer: 'Desktop' }
  assert.equal(says(asked, { source: 'claude/hub/desk', hubAccount: 'main' }, hub), null)
  assert.ok(says(asked, { source: 'claude/hub/desk', hubAccount: 'second' }, hub))
  assert.ok(says(asked, { source: 'claude/hub/desk' }, hub))
})

test('a model that is no longer offered asks again', () => {
  const sent: Original = { ...PICKED, model: null, pick: { ...PICKED.pick!, model: null } }
  assert.ok(asksAgain(PICKED, sent, CHOSEN, PLAN))
})

test('a message on automatic may go with another account and computer, and not with another agent or model', () => {
  assert.equal(says(AUTOMATIC, { source: 'claude/two', machine: 'laptop' }), null)
  assert.ok(says(AUTOMATIC, { agent: 'codex' }))
  assert.ok(says(AUTOMATIC, { model: 'haiku' }))
})

for (const [name, account, charge] of [
  ['an account that is charged', { called: 'account', cost: 'Charged per use', paid: true, onPlan: false }, 'Charged per use.'],
  ['a key at an own address', { called: 'address', cost: 'Charged per use', paid: true }, 'Charged per use.'],
  ['a hub that may charge', { called: 'hub', cost: 'May be charged per use', paid: true }, 'May be charged per use.'],
  ['an account whose price is unknown', { called: 'account', cost: null, paid: false, onPlan: false }, 'Legan can’t see whether it costs money per use.'],
  ['an account the page does not know', undefined, 'Legan can’t see whether it costs money per use.'],
] as const) for (const asked of [PICKED, AUTOMATIC]) test(`${name} asks again, ${asked.pick ? 'chosen' : 'automatic'}`, () => {
  assert.equal(says(asked, {}, { account, computer: 'Desktop' }), `This message would now go to Claude Code, Opus with Studio on Desktop. ${charge} Press Send if that is right.`)
})

test('a local model costs nothing', () => {
  assert.equal(says(PICKED, {}, { account: { called: 'address', cost: 'Runs on Desktop', paid: false }, computer: 'Desktop' }), null)
})

test('a check that names no account asks again', () => {
  assert.match(asksAgain(AUTOMATIC, AUTOMATIC, null, { account: undefined, computer: undefined })!, /Press Send/)
})
