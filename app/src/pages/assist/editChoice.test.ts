import assert from 'node:assert/strict'
import test from 'node:test'
import type { SourceAnswer, SourcePick } from '../../../../shared/index.ts'
import { runModel } from './runModel.ts'
import { changeChoice, editPick, forSending, previewOf, resolveEdit } from './editChoice.ts'

const original = { agent: 'claude', model: 'opus', machineId: 'desk', pick: { agent: 'claude', model: 'opus', machine: 'desk', source: 'claude/one' } } as const
const chosen = { agent: 'claude', machine: 'desk', source: 'claude/one', label: 'Studio', account: null, model: 'opus', reason: 'picked', because: 'picked' } as const
const ready = (more: Partial<NonNullable<SourceAnswer['chosen']>> = {}): SourceAnswer => ({ chosen: { ...chosen, ...more }, waiting: null, refused: null })
const unavailable: SourceAnswer = { chosen: null, waiting: null, refused: { reason: 'cannot_start', text: 'Choose another account.', account: null, machine: null } }

test('the preview asks for the edited model and the same account that Send uses', async () => {
  const edit = changeChoice(original, { agent: 'claude', model: 'haiku' })
  const preview = await resolveEdit(editPick(edit), async pick => {
    assert.deepEqual(pick, { ...original.pick, model: 'haiku' })
    return ready({ model: 'haiku' })
  })
  assert.deepEqual(forSending(edit, preview.chosen), edit)
})

for (const cause of ['signed out', 'removed']) test('an account that was ' + cause + ' is replaced on the same computer for preview and Send', async () => {
  const requests: (SourcePick | null)[] = []
  const preview = await resolveEdit(editPick(original), async pick => {
    requests.push(pick)
    if (pick?.source) return cause === 'removed' ? unavailable : { ...ready(), waiting: { cause: 'sign_in', text: 'Sign in.' } }
    return ready({ source: 'claude/two', label: 'Office' })
  })
  const sent = forSending(original, preview.chosen)
  assert.deepEqual(requests[1], { agent: 'claude', model: 'opus', machine: 'desk' })
  assert.deepEqual([preview.chosen?.label, sent.pick?.source, sent.model, sent.machineId], ['Office', 'claude/two', 'opus', 'desk'])
})

test('when the computer is gone Send uses the replacement in the preview', async () => {
  const preview = await resolveEdit(editPick(original), async pick => pick?.machine ? unavailable : ready({ machine: 'laptop', source: 'claude/two' }), true)
  const sent = forSending(original, preview.chosen)
  assert.deepEqual([sent.machineId, sent.pick?.machine, sent.pick?.source], ['laptop', 'laptop', 'claude/two'])
})

test('a replacement model is used for both the request and the picker', () => {
  const sent = forSending(original, ready({ model: 'sonnet' }).chosen)
  assert.deepEqual([sent.model, sent.pick?.model], ['sonnet', 'sonnet'])
})

test('the selector follows the preview and returns to the chat after the edit', () => {
  const session = { agent: 'claude' as const, model: 'sonnet', runs: [] }
  const edit = previewOf(original, ready(), {}, true)
  assert.equal(runModel({ session, edit }).model, 'opus')
  const next = previewOf(original, ready({ model: 'haiku', source: 'claude/two' }), {}, true)
  assert.equal(runModel({ session, edit: next }).model, 'haiku')
  assert.equal(next.original.pick?.source, 'claude/two')
  assert.equal(runModel({ session }).model, 'sonnet')
})

test('an unlisted model falls back to Default in both the selector and Send', () => {
  const edit = previewOf(original, ready({ model: 'retired' }), {}, true)
  assert.equal(runModel({ session: { agent: 'claude', runs: [] }, edit }).model, null)
  assert.deepEqual([edit.original.model, edit.original.pick?.model], [null, null])
})

test('a choice still being checked cannot be sent', () => {
  assert.ok(previewOf(original, ready(), {}, false).problem)
})

const usual = { agent: 'claude', model: 'opus', machineId: 'desk' } as const

for (const when of ['before Edit', 'after Send']) test('the account order still applies when the first account reaches its limit ' + when, async () => {
  const answer = await resolveEdit(editPick(usual), async pick => {
    assert.equal(pick, null)
    return ready(when === 'before Edit' ? { source: 'claude/two', machine: 'laptop' } : {})
  })
  const edit = previewOf(usual, answer, {}, true)
  assert.deepEqual(edit.original, usual)
})

test('choosing a model leaves the account and computer to the order', () => {
  const changed = changeChoice(usual, { agent: 'claude', model: 'haiku' })
  const pick = { agent: 'claude', model: 'haiku' }
  assert.deepEqual(editPick(changed), pick)
  const edit = previewOf(changed, ready({ model: 'haiku', source: 'claude/two', machine: 'laptop' }), {}, true)
  assert.deepEqual(edit.original, { ...usual, model: 'haiku', pick })
})

test('an account chosen by hand stays chosen without adding a computer or model', () => {
  const message = { ...usual, pick: { source: 'claude/one', pickedAccount: true } } as const
  assert.deepEqual(editPick(message), message.pick)
  assert.deepEqual(previewOf(message, ready({ model: null }), {}, true).original, message)
})

test('a computer chosen by hand still leaves the account open', () => {
  const message = { ...usual, pick: { agent: 'claude', machine: 'desk' } } as const
  assert.deepEqual(previewOf(message, ready(), {}, true).original, message)
})

for (const model of ['opus', 'claude-opus-4-6']) test('an ordinary edit keeps ' + model + ' from the preview and shows Opus', () => {
  const sent = { ...usual, model }
  const session = { agent: 'claude' as const, runs: [{ agent: 'claude' as const, startedAt: '', model }] }
  const edit = previewOf(sent, ready({ model }), {}, true)
  assert.equal(runModel({ session, edit }).model, 'opus')
  assert.deepEqual(edit.original, sent)
})

for (const [name, first, model] of [
  ['choosing Haiku before Edit leaves the waiting message on Opus', 'opus', 'opus'],
  ['choosing Haiku before Edit leaves the waiting message on Default', null, null],
  ['a later run on Haiku updates the open edit from Opus to Haiku', 'opus', 'haiku'],
] as const) test(name, () => {
  const message = { ...usual, model: first }
  const session = { agent: usual.agent, model: 'haiku', runs: [{ agent: usual.agent, startedAt: '', ...(model && { model }) }] }
  const edit = previewOf(message, ready({ model }), {}, true)
  assert.equal(runModel({ session, edit }).model, model)
  assert.deepEqual(edit.original, { ...message, model })
  assert.equal(runModel({ session }).model, 'haiku')
})

test('a hub with no chosen account stays open to its own account order', () => {
  const message = { ...usual, pick: { source: 'claude/hub/desk' } }
  const preview = ready({ source: message.pick.source, hubAccount: 'two' })
  assert.deepEqual(previewOf(message, preview, {}, true).original, message)
})

test('a replacement computer keeps the chosen account when it is available there', async () => {
  const result = await resolveEdit(original.pick, async pick => pick?.machine ? unavailable : ready({ machine: 'laptop', source: pick?.source ?? 'claude/two' }), true)
  assert.deepEqual(forSending(original, result.chosen).pick, { ...original.pick, machine: 'laptop' })
})

for (const place of ['message', 'account']) test('the agent named by the ' + place + ' decides which models are offered', () => {
  const { agent, pick: { agent: _agent, ...pick }, ...rest } = original
  const edit = previewOf({ ...rest, ...(place === 'message' && { agent }), model: 'retired', pick: { ...pick, ...(place === 'account' && { agent }), model: 'retired' } }, ready({ model: null }), {}, true)
  assert.deepEqual([edit.original.model, edit.original.pick?.model], [null, null])
})

test('an account that could not be checked says so and offers another check', () => {
  const retry = () => {}
  const edit = previewOf(original, ready(), {}, false, retry)
  assert.match(edit.problem!, /Checking again/)
  assert.equal(edit.retry, retry)
  assert.deepEqual(edit.original, original)
})

test('a model picked while editing a waiting message is the person’s choice, and a text change alone keeps what it was', () => {
  const waits = { agent: 'codex', model: 'luna', pick: { agent: 'codex', model: 'luna', usualModel: true } } as const
  assert.deepEqual(changeChoice(waits, { agent: 'codex', model: 'astra' }).pick, { agent: 'codex', model: 'astra' })
  assert.deepEqual(changeChoice(waits, { agent: 'codex', model: null }).pick, waits.pick)
  assert.deepEqual(changeChoice({ agent: 'codex', model: 'luna' }, { agent: 'codex', model: 'astra' }).pick, { agent: 'codex', model: 'astra' })
})
