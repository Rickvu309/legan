import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chosenIn, followUpPick, modelStill, sentTo, startPick } from './pick.ts'

test('what the person touched is sent as a pick, with a computer only when they chose one, and an untouched composer sends none', () => {
  assert.equal(startPick(null), null)
  assert.deepEqual(startPick({ agent: 'claude', model: 'opus' }), { agent: 'claude', model: 'opus' })
  assert.deepEqual(startPick({ agent: 'codex', model: null, machine: 'laptop' }), { agent: 'codex', model: null, machine: 'laptop' })
})

const ran = { agent: 'claude', asked: 'opus', source: 'claude/mark/9' } as const

test('a follow-up is a pick only when the person chose another model in the conversation, and it names the program, not the account', () => {
  assert.equal(followUpPick(ran, null), null)
  assert.equal(followUpPick(ran, 'opus'), null)
  assert.deepEqual(followUpPick(ran, 'haiku'), { agent: 'claude', model: 'haiku' })
  assert.deepEqual(followUpPick({ ...ran, source: null }, 'haiku'), { agent: 'claude', model: 'haiku' })
})

test('a program chosen on the issue after its last run is the one the next message uses, not the account of that run', () => {
  assert.deepEqual(followUpPick(ran, 'gpt-6-luna', { agent: 'codex', model: 'gpt-6-luna' }), { agent: 'codex', model: 'gpt-6-luna' })
  assert.deepEqual(followUpPick(ran, 'haiku', { agent: 'claude', model: 'haiku' }), { agent: 'claude', model: 'haiku' })
  assert.deepEqual(followUpPick(ran, null, { agent: 'claude', model: 'haiku' }), { agent: 'claude', model: 'haiku' })
  assert.equal(followUpPick(ran, 'opus', { agent: 'claude', model: 'opus' }), null)
  assert.deepEqual(followUpPick(ran, null, { agent: 'claude', model: 'opus', machine: 'laptop' }), { agent: 'claude', model: 'opus', machine: 'laptop' })
  assert.deepEqual(followUpPick(null, null, { agent: 'codex', model: null }), { agent: 'codex', model: null })
})

test('a model saved in the conversation is not sent along to an address, and another program still is', () => {
  const own = { agent: 'claude', asked: 'big-model', source: 'asrc_one/1' } as const
  assert.equal(followUpPick(own, 'opus'), null)
  assert.equal(followUpPick(own, 'opus', { agent: 'claude', model: 'opus' }), null)
  assert.deepEqual(followUpPick(own, 'opus', { agent: 'codex', model: null }), { agent: 'codex', model: null })
})

test('only an account the person clicked says so: a program, a computer or another model beside the account of the last run does not', () => {
  assert.deepEqual(startPick({ agent: 'claude', source: 'claude/mark/2', model: null, machine: 'laptop' }), { source: 'claude/mark/2', pickedAccount: true, machine: 'laptop' })
  assert.deepEqual(followUpPick(ran, 'opus', { agent: 'claude', source: 'claude/mark/9', model: null }), { source: 'claude/mark/9', pickedAccount: true })
  const others = [startPick({ agent: 'claude', model: 'opus', machine: 'laptop' }), followUpPick(ran, 'haiku'), followUpPick(ran, 'haiku', { agent: 'claude', model: 'haiku', machine: 'laptop' })]
  assert.deepEqual(others.map(pick => pick!.pickedAccount), [undefined, undefined, undefined])
})

const agents = { claude: { version: '2.1.347', state: 'ready' }, codex: { version: '0.177.3', state: 'ready', models: ['gpt-6-luna'] } } as const
const target = { agents: { claude: { ...agents.claude }, codex: { ...agents.codex, models: [...agents.codex.models] } } }

test('after a move to the other program the model saved in the conversation stays behind, both ways, and counts again back at its own program', () => {
  assert.equal(modelStill(target, 'codex', 'haiku'), null)
  assert.equal(modelStill(target, 'claude', 'gpt-6-luna'), null)
  assert.equal(modelStill(target, 'claude', 'haiku'), 'haiku')
  assert.equal(modelStill(target, 'codex', 'gpt-6-luna'), 'gpt-6-luna')
  assert.equal(modelStill(target, 'codex', null), null)
})

test('a computer that has not told its Codex models keeps the saved one, and a Claude model still stays behind', () => {
  for (const codex of [{ ...agents.codex, models: [] }, { version: null, state: 'missing' as const }]) {
    const unlisted = { agents: { ...target.agents, codex } }
    assert.equal(modelStill(unlisted, 'codex', 'gpt-6-luna'), 'gpt-6-luna')
    assert.equal(modelStill(unlisted, 'codex', 'haiku'), null)
    assert.equal(modelStill(unlisted, 'claude', 'gpt-6-luna'), null)
  }
})

const start: Parameters<typeof sentTo>[0] & { message: string } = { requestId: 'req-1', agent: 'claude', model: 'opus', machineId: 'studio', message: 'Count' }
const to = { agent: 'claude', computer: { id: 'office' }, ownModel: false } as Parameters<typeof sentTo>[2]

const NONE = { usual: {}, before: [] }

test('a start that was not sent goes to the account the person picks as a new request, with its text', () => {
  assert.deepEqual(sentTo(start, 'claude/mark/2', to, NONE, 'req-2'), { requestId: 'req-2', agent: 'claude', model: null, machineId: 'office', message: 'Count', pick: { source: 'claude/mark/2', pickedAccount: true } })
  assert.equal(sentTo(start, 'codex/mark/4', { ...to!, agent: 'codex' }, NONE, 'req-2').agent, 'codex')
  assert.deepEqual(sentTo(start, 'claude/mark/gone', undefined, NONE, 'req-2').pick, { source: 'claude/mark/gone', pickedAccount: true })
})

test('the same account picked twice stays the same request, and a model the person chose goes along only within its program', () => {
  const picked: typeof start = { ...start, pick: { agent: 'claude', model: 'haiku', machine: 'studio' } }
  const moved = sentTo(picked, 'claude/mark/2', to, NONE, 'req-2')
  assert.deepEqual(moved.pick, { source: 'claude/mark/2', pickedAccount: true, model: 'haiku' })
  assert.equal(sentTo(moved, 'claude/mark/2', to, NONE, 'req-3'), moved)
  assert.deepEqual(sentTo(picked, 'codex/mark/4', { ...to!, agent: 'codex' }, NONE, 'req-2').pick, { source: 'codex/mark/4', pickedAccount: true })
  assert.deepEqual(sentTo(picked, 'asrc_one/1', { ...to!, ownModel: true }, { usual, before: [] }, 'req-2').pick, { source: 'asrc_one/1', pickedAccount: true })
})

const usual = { claude: 'opus', codex: 'gpt-6-luna' }

test('a start sent to another account takes the person’s own model for that program, as a waiting job that moves does', () => {
  assert.deepEqual(sentTo(start, 'claude/mark/2', to, { usual, before: [] }, 'req-2').pick, { source: 'claude/mark/2', pickedAccount: true, model: 'opus', usualModel: true })
  assert.deepEqual(sentTo({ ...start, pick: { agent: 'claude', model: 'haiku' } }, 'claude/mark/2', to, { usual, before: [] }, 'req-2').pick, { source: 'claude/mark/2', pickedAccount: true, model: 'haiku' })
  const other = sentTo({ ...start, pick: { agent: 'claude', model: 'haiku' } }, 'codex/mark/4', { ...to!, agent: 'codex' }, { usual, before: [] }, 'req-2')
  assert.deepEqual([other.agent, other.model, other.pick], ['codex', 'gpt-6-luna', { source: 'codex/mark/4', pickedAccount: true, model: 'gpt-6-luna', usualModel: true }])
})

test('a model the person chose comes back when the start returns to its program by way of the other one or an address', () => {
  const first = { ...start, pick: { agent: 'claude' as const, model: 'haiku' } }
  const before = [chosenIn(first)]
  const byCodex = sentTo(first, 'codex/mark/4', { ...to!, agent: 'codex' }, { usual, before: [] }, 'req-2')
  assert.deepEqual(sentTo(byCodex, 'claude/mark/2', to, { usual, before }, 'req-3').pick, { source: 'claude/mark/2', pickedAccount: true, model: 'haiku' })
  const byAddress = sentTo(first, 'asrc_one/1', { ...to!, ownModel: true }, { usual, before: [] }, 'req-2')
  assert.deepEqual(sentTo(byAddress, 'claude/mark/2', to, { usual, before }, 'req-3').pick, { source: 'claude/mark/2', pickedAccount: true, model: 'haiku' })
})
