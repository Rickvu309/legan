import assert from 'node:assert/strict'
import { test } from 'node:test'
import { z } from 'zod'
import { newId, type Tx } from '../../platform/index.ts'
import type { Grant } from '../grants/index.ts'
import { createCalls } from './call.ts'
import { createActionLog } from './log.ts'
import type { AgentTool, Outcome, WriteCall, WriteTool } from './types.ts'

const tx = {} as Tx
const grant: Grant = { id: newId('grant'), workspace: newId('acct'), person: newId('acct'), agent: 'Stand-in', level: 'act', projects: 'all', repositories: 'all' }
const input = { title: z.string() }

function setup(now: Grant | null) {
  const wrote: { title: string; call: WriteCall }[] = []
  const save: WriteTool<typeof input> = {
    name: 'save', title: 'Save', words: 'Saves.', app: 'office', level: 'act', input, writes: true, destructive: false, idempotent: true,
    async write({ title }, call) {
      await call.actor.still(tx)
      wrote.push({ title, call })
      const outcome: Outcome = { records: [{ kind: 'issue', id: 'LEG-1', before: null, after: 1 }], facts: {} }
      await call.done(tx, outcome)
      return outcome
    },
    answer: async ({ records }) => ({ text: records.map(record => record.id).join(), data: {} }),
  }
  const tools: AgentTool[] = [save]
  const calls = createCalls({ grants: { hold: async (_tx, id) => (id === grant.id ? now : null) }, log: createActionLog({} as Parameters<typeof createActionLog>[0]) }, tools)
  return { wrote, use: (name: string, given: unknown) => calls.use(grant, name, given, new AbortController().signal) }
}

test('a write tool gets the agent, the person and a key made from the connection and the request, and its answer is built from the outcome', async () => {
  const { wrote, use } = setup(grant)
  assert.equal((await use('save', { title: 'One', request_id: 'r-1' })).text, 'LEG-1')
  assert.equal(wrote.length, 1)
  const { title, call } = wrote[0]!
  assert.deepEqual([title, call.key, call.actor.workspace, call.actor.person, call.actor.agent], ['One', `mcp:${grant.id}:r-1`, grant.workspace, grant.person, { id: grant.id, name: 'Stand-in' }])
})

test('the longest request_id gives a key that fits the 101 characters a Factory request may have', async () => {
  const { wrote, use } = setup(grant)
  await use('save', { title: 'One', request_id: 'x'.repeat(64) })
  assert.equal(wrote[0]!.call.key.length, 101)
})

test('inside a write the level and scope are read again, and a connection that has ended writes nothing', async () => {
  const lowered = setup({ ...grant, level: 'read' })
  await lowered.use('save', { title: 'One', request_id: 'r-1' })
  assert.equal((await lowered.wrote[0]!.call.scopeIn(tx)).grant.level, 'read')
  const ended = setup(null)
  await assert.rejects(ended.use('save', { title: 'One', request_id: 'r-1' }), /This connection has ended/)
  assert.deepEqual(ended.wrote, [])
})

test('an unknown tool, a write without a usable request_id and a field the tool does not have are refused', async () => {
  const { wrote, use } = setup(grant)
  await assert.rejects(use('gone', {}), /There is no such tool/)
  for (const given of [{ title: 'One' }, { title: 'One', request_id: '' }, { title: 'One', request_id: 'x'.repeat(65) }]) await assert.rejects(use('save', given), /request_id/)
  await assert.rejects(use('save', { title: 'One', request_id: 'r-1', anyway: true }), /anyway/)
  assert.deepEqual(wrote, [])
})
