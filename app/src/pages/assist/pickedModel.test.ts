import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AgentId, WorkRunWith } from '../../../../shared/index.ts'
import { changeChoice } from './editChoice.ts'
import { startPick, type Touched } from './pick.ts'
import { moveAccount, moveWork, pickFor, pickWorkModel, runModel, touched, workPick } from './runModel.ts'

const both: AgentId[] = ['claude', 'codex']
const target = { agent: 'claude' as const, models: { claude: 'opus' } }

const sent = (saved: WorkRunWith | undefined) => {
  const pick = workPick(saved, 'claude', both, 'opus')
  return { asked: pickFor({ pick }), starts: startPick(touched(runModel({ target, agentIds: both, pick }), pick)) }
}

test('new work says that the person picked the model, also when it is the default, and keeps saying it on another computer', () => {
  const pick = { agent: 'claude', model: 'opus', usualModel: false }
  assert.deepEqual(sent(pickWorkModel('claude', 'opus')), { asked: pick, starts: pick })
  const moved = { ...pick, machine: 'desk' }
  assert.deepEqual(sent(moveWork(JSON.parse(JSON.stringify(pickWorkModel('claude', 'opus'))), 'desk')), { asked: moved, starts: moved })
})

test('a default says so, and a model that an earlier page stored says nothing', () => {
  assert.equal(sent(pickWorkModel('claude', 'opus', null, true)).starts?.usualModel, true)
  const { asked, starts } = sent({ agent: 'claude', model: 'opus', pickedAgent: true })
  for (const pick of [asked, starts]) assert.deepEqual(pick, { agent: 'claude', model: 'opus' })
})

test('a build of an issue keeps what its page knew about the model', () => {
  for (const usualModel of [true, false, undefined]) {
    const issue = { id: 'ADV-1', build: { agent: 'claude', model: 'opus', at: '2027-01-01T08:00:00.000Z', ...(usualModel !== undefined && { usualModel }) } }
    assert.equal(pickFor({ issue })?.usualModel, usualModel)
    assert.equal(touched(runModel({ target, agentIds: both, issue }))?.usualModel, usualModel)
  }
})

test('a model that is not there any more gives its place to the default, which says so', () => {
  assert.equal(touched(runModel({ target, agentIds: both, pick: { agent: 'claude', model: 'gone', usualModel: false } }))?.usualModel, true)
})

test('an account that moves to another computer, and an edited message, keep what was said about the model', () => {
  for (const usualModel of [true, false, undefined]) {
    const pick: Touched = { source: 'claude/mark/one', agent: 'claude', model: 'opus', ...(usualModel !== undefined && { usualModel }) }
    assert.equal(moveAccount(pick, 'desk', both, []).runWith.usualModel, usualModel)
    assert.equal(changeChoice({ agent: 'codex', model: null }, { agent: 'claude', model: 'opus', usualModel }).pick?.usualModel, usualModel)
  }
  const original = { agent: 'claude' as const, model: 'opus', pick: { agent: 'claude' as const, model: 'opus', usualModel: true } }
  assert.equal(changeChoice(original, { agent: 'claude', model: null }).pick?.usualModel, true)
  assert.equal(changeChoice(original, { agent: 'claude', model: 'haiku', usualModel: false }).pick?.usualModel, false)
})
