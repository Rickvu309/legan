import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import type { AgentRun } from '../../../../shared/index.ts'
import { modelShortName } from '../../lib/agent/computer.ts'
import { modelAfterLeaving } from './leavesModel.ts'

type LeavingCase = { name: string; lists: string[][]; chosen: boolean; usual?: string; to: 'account' | 'address' | 'plain address'; gives: string | null }

const LEAVING = JSON.parse(readFileSync(new URL('../../../../server/src/modules/runs/testing/leavingCases.json', import.meta.url), 'utf8')) as LeavingCase[]

const known = {
  computers: [{ id: 'desk', name: 'Desktop', agents: [{ id: 'codex', name: 'Codex', version: '1', model: null, models: ['gpt-6-luna'] }] }],
  agentAccounts: [{ id: 'a', machine: 'desk', agent: 'codex', source: 'codex/mark/one' }, { id: 'b', machine: 'desk', agent: 'claude', source: 'claude/mark/one' }],
  aiSources: [{ id: 'c', machine: 'desk', agent: 'claude', source: 'asrc_one', model: 'big-model' }, { id: 'd', machine: 'desk', agent: 'claude', source: 'asrc_plain', model: null }],
  usual: { codex: 'gpt-6-astra', claude: 'haiku' },
} as unknown as Parameters<typeof modelAfterLeaving>[2]
const ran = (source: string, agent: string, requestedModel: string, modelChosen = true) => ({ agent, requestedModel, choice: { source, ...(modelChosen && { modelChosen }) } }) as unknown as AgentRun
const claude = { source: 'claude/mark/one', agent: 'claude' } as const
const codex = { source: 'codex/mark/one', agent: 'codex' } as const

test('a job that leaves a hub or an own address says which model it goes on with', () => {
  assert.equal(modelAfterLeaving(ran('asrc_two', 'claude', 'big-model'), claude, known), 'Haiku')
  assert.equal(modelAfterLeaving(ran('claude/hub/one', 'claude', 'opus'), claude, known), 'Opus')
  assert.equal(modelAfterLeaving(ran('claude/hub/one', 'claude', 'claude-opus-5-6'), claude, known), 'Opus')
  assert.equal(modelAfterLeaving(ran('claude/hub/one', 'claude', 'opus', false), claude, known), 'Haiku')
  assert.equal(modelAfterLeaving(ran('claude/hub/one', 'claude', 'opus'), { source: 'claude/hub/two', agent: 'claude' }, known), 'Opus')
  assert.equal(modelAfterLeaving(ran('claude/hub/one', 'claude', 'opus'), { source: 'asrc_one', agent: 'claude' }, known), 'big-model')
  assert.equal(modelAfterLeaving(ran('claude/hub/one', 'claude', 'opus'), { source: 'asrc_plain', agent: 'claude' }, known), 'Opus')
  assert.equal(modelAfterLeaving(ran('claude/hub/one', 'claude', 'opus', false), { source: 'asrc_plain', agent: 'claude' }, known), 'its default model')
  assert.equal(modelAfterLeaving(ran('codex/hub/one', 'codex', 'gpt-6-luna'), codex, known), 'GPT-6 Luna')
  assert.equal(modelAfterLeaving(ran('codex/hub/one', 'codex', 'gpt-6-sol'), codex, known), 'its default model')
  assert.equal(modelAfterLeaving(ran('asrc_two', 'claude', 'big-model'), claude, { ...known, usual: {} }), 'its default model')
})

test('a job at a plain account says nothing about the model', () => {
  assert.equal(modelAfterLeaving(ran('claude/mark/two', 'claude', 'opus'), claude, known), null)
  assert.equal(modelAfterLeaving(undefined, claude, known), null)
})

for (const { name, lists, chosen, usual, to, gives } of LEAVING) test(`the page names the model that the server sends: ${name}`, () => {
  const all = {
    computers: lists.map((models, at) => ({ id: `desk-${at}`, name: `Desk ${at}`, agents: [{ id: 'codex', name: 'Codex', version: '1', model: null, models }] })),
    agentAccounts: lists.map((_, at) => ({ id: `a-${at}`, machine: `desk-${at}`, agent: 'codex', source: codex.source })),
    aiSources: [{ id: 'b', machine: 'desk-0', agent: 'codex', source: 'asrc_other', model: 'big-model' }, { id: 'c', machine: 'desk-0', agent: 'codex', source: 'asrc_plain', model: null }],
    usual: usual ? { codex: usual } : {},
  } as unknown as Parameters<typeof modelAfterLeaving>[2]
  const source = { account: codex.source, address: 'asrc_other', 'plain address': 'asrc_plain' }[to]
  assert.equal(modelAfterLeaving(ran('asrc_first', 'codex', 'gpt-6-luna', chosen), { source, agent: 'codex' }, all), gives ? modelShortName(gives) ?? gives : 'its default model')
})
