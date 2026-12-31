import assert from 'node:assert/strict'
import test from 'node:test'
import type { AgentId, Issue } from '../../../../shared/index.ts'
import { NEW_WORK, byHand, followUpPick, pickUsed, pickedHere, sentTo, startPick, type Touched } from './pick.ts'
import { onComputer, pickFor, runModel, touched } from './runModel.ts'
import { sendReason } from './work/sendReason.ts'

const GROK = 'grok' as AgentId
const THREE: AgentId[] = ['claude', 'codex', GROK]
const MODELS = [{ value: 'grok-4', label: 'Grok 4', short: 'Grok 4' }]
const TARGET = { agent: 'claude', agents: { [GROK]: { version: '1.0.121', state: 'ready', models: MODELS } } } as unknown as NonNullable<Parameters<typeof runModel>[0]['target']>
const marked = (pick: object | null) => !!pick && 'chosen' in pick

const issue = (id: string, agent: AgentId) => ({ id, build: { agent, model: null, at: '2026-12-01T09:00:00.000Z' } }) as unknown as Pick<Issue, 'id' | 'build'>
const clicked = (agent: AgentId): Touched => ({ agent, model: null, ...byHand(agent) })
const stored = (agent: AgentId, machine?: string) => ({ agent, model: null, ...(machine && { machine }), chosen: true }) as Touched
const asked = (own: Touched) => pickFor({ pick: own })
const starts = (own: Touched) => startPick(touched(runModel({ target: TARGET, agentIds: THREE, pick: own }), own))
const marks = (own: Touched) => [marked(asked(own)), marked(starts(own))]

test('a stored pick of Grok Build is asked about and sent as chosen only while this page remembers the click', () => {
  assert.deepEqual(marks(stored(GROK)), [false, false])
  pickedHere(NEW_WORK, GROK)
  assert.deepEqual(marks({ agent: GROK, model: null }), [true, true])
  assert.deepEqual(marks({ agent: GROK, model: null, machine: 'desk' }), [true, true])
  assert.deepEqual(marks(stored('codex')), [false, false])
  pickUsed(NEW_WORK)
  assert.deepEqual(marks({ agent: GROK, model: null }), [false, false])
})

test('a click on Grok Build in the form of a new issue is sent as chosen', () => {
  assert.deepEqual(startPick(clicked(GROK)), { agent: GROK, model: null, chosen: true })
  assert.equal(marked(followUpPick({ agent: 'claude', asked: null, source: null }, null, clicked(GROK))), true)
})

test('the same click on Claude Code or Codex is sent as before', () => {
  for (const agent of ['claude', 'codex'] as const) assert.deepEqual(startPick(clicked(agent)), { agent, model: null })
})

test('another computer keeps the mark of a click and makes none', () => {
  const moved = (there: AgentId[]) => marks({ ...onComputer(there, { agent: GROK, model: null }), machine: 'desk' })
  assert.deepEqual(moved(THREE), [false, false])
  pickedHere(NEW_WORK, GROK)
  assert.deepEqual([moved(THREE), moved(['claude'])], [[true, true], [false, false]])
  pickUsed(NEW_WORK)
})

test('a build that a teammate set to Grok Build is not marked, and a click on this page is', () => {
  const asks = (one: ReturnType<typeof issue>) => pickFor({ issue: one })
  const sent = (one: ReturnType<typeof issue>) => startPick(touched(runModel({ target: TARGET, agentIds: THREE, issue: one })))
  const [theirs, mine] = [issue('LEG-1', GROK), issue('LEG-2', GROK)]
  pickedHere('LEG-2', GROK)
  assert.deepEqual([marked(asks(theirs)), marked(sent(theirs))], [false, false])
  assert.deepEqual([marked(asks(mine)), marked(sent(mine))], [true, true])
  assert.equal(marked(asks(issue('LEG-2', 'codex'))), false)
})

test('an account picked for work that was refused is sent as chosen, also when it is the same one', () => {
  const input = { requestId: 'first', agent: GROK, model: null, machineId: 'desk', pick: { source: 'acct_grok' } }
  const to = { agent: GROK, computer: null, ownModel: false }
  const again = sentTo(input, 'acct_grok', to, { usual: {}, before: [] }, 'second')
  assert.deepEqual([again.requestId, again.pick], ['second', { source: 'acct_grok', pickedAccount: true, chosen: true }])
  assert.equal(sentTo(again, 'acct_grok', to, { usual: {}, before: [] }, 'third'), again)
})

test('work refused because nobody chose its agent opens the choice of agents', () => {
  const opens = (reason: string) => sendReason({ remote: true, chosen: { id: 'desk', name: 'Desk', status: 'online' }, will: { waiting: null, refused: { reason, text: 'Choose' } } })
  assert.deepEqual(opens('agent_not_chosen'), { text: 'Choose', action: 'agent', blocked: true })
  assert.equal(opens('source_off')?.action, 'choose')
})
