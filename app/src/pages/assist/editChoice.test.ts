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
  const preview = await resolveEdit(editPick(edit)!, async pick => {
    assert.deepEqual(pick, { ...original.pick, model: 'haiku' })
    return ready({ model: 'haiku' })
  })
  assert.deepEqual(forSending(edit, preview.chosen), edit)
})

for (const cause of ['signed out', 'removed']) test('an account that was ' + cause + ' is replaced on the same computer for preview and Send', async () => {
  const requests: (SourcePick | null)[] = []
  const preview = await resolveEdit(editPick(original)!, async pick => {
    requests.push(pick)
    if (pick?.source) return cause === 'removed' ? unavailable : { ...ready(), waiting: { cause: 'sign_in', text: 'Sign in.' } }
    return ready({ source: 'claude/two', label: 'Office' })
  })
  const sent = forSending(original, preview.chosen)
  assert.deepEqual(requests[1], { agent: 'claude', model: 'opus', machine: 'desk' })
  assert.deepEqual([preview.chosen?.label, sent.pick?.source, sent.model, sent.machineId], ['Office', 'claude/two', 'opus', 'desk'])
})

test('when the computer is gone Send uses the replacement in the preview', async () => {
  const preview = await resolveEdit(editPick(original)!, async pick => pick?.machine ? unavailable : ready({ machine: 'laptop', source: 'claude/two' }), true)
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
