import assert from 'node:assert/strict'
import { test } from 'node:test'
import { z } from 'zod'
import { newId, type Tx } from '../../platform/index.ts'
import type { Grant } from '../grants/index.ts'
import { createCalls } from './call.ts'
import { createActionLog, type ActionLog } from './log.ts'
import type { AgentTool, Call, Outcome, ReadTool, WriteCall, WriteTool } from './types.ts'

const tx = {} as Tx
const grant: Grant = { id: newId('grant'), workspace: newId('acct'), person: newId('acct'), agent: 'Stand-in', level: 'act', projects: 'all', repositories: 'all' }
const input = { title: z.string() }
const plain = createActionLog({} as Parameters<typeof createActionLog>[0])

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
  const read: { title: string; call: Call }[] = []
  const steps: string[] = []
  const look: ReadTool<typeof input> = {
    name: 'look', title: 'Look', words: 'Looks.', app: 'office', level: 'read', input, writes: false,
    async use({ title }, call) {
      read.push({ title, call })
      steps.push('read')
      return { text: title, data: {}, served: async () => void steps.push('served') }
    },
  }
  const list: ReadTool = { name: 'list', title: 'List', words: 'Lists.', app: 'office', level: 'read', input: {}, writes: false, use: async () => ({ text: 'listed', data: {} }) }
  const asked: Parameters<ActionLog['once']>[0][] = []
  const log: ActionLog = {
    once(ask, write) {
      asked.push(ask)
      return plain.once(ask, write)
    },
  }
  const { signal } = new AbortController()
  const tools: AgentTool[] = [save, look, list]
  const calls = createCalls({ grants: { hold: async (_tx, id) => (id === grant.id ? now : null) }, log }, tools)
  return { wrote, read, steps, asked, signal, use: (name: string, given?: unknown) => calls.use(grant, name, given, signal) }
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
  await assert.rejects(ended.use('save', { title: 'One', request_id: 'r-1' }), { message: 'This connection has ended, so nothing was changed.' })
  assert.deepEqual(ended.wrote, [])
})

test('an unknown tool, a write without a usable request_id and a field the tool does not have are refused', async () => {
  const { wrote, use } = setup(grant)
  await assert.rejects(use('gone', {}), /There is no such tool/)
  for (const given of [{ title: 'One' }, { title: 'One', request_id: '' }, { title: 'One', request_id: 'x'.repeat(65) }]) await assert.rejects(use('save', given), /request_id/)
  await assert.rejects(use('save', { title: 'One', request_id: 'r-1', anyway: true }), /anyway/)
  assert.deepEqual(wrote, [])
})

test('every write goes through the log once, with the request it came from', async () => {
  const { asked, use } = setup(grant)
  await use('save', { title: 'One', request_id: 'r-1' })
  assert.deepEqual(asked, [{ grant, tool: 'save', requestId: 'r-1', given: { title: 'One' } }])
})

test('a read tool answers, and what it served is noted only after its answer is made', async () => {
  const { asked, steps, use } = setup(grant)
  assert.deepEqual(await use('look', { title: 'One' }), { text: 'One', data: {} })
  assert.deepEqual(steps, ['read', 'served'])
  assert.deepEqual(asked, [])
})

test('a field that a read tool does not have is refused', async () => {
  const { read, use } = setup(grant)
  await assert.rejects(use('look', { title: 'One', anyway: true }), /anyway/)
  assert.deepEqual(read, [])
})

test('text reaches a read tool without what cannot be stored: a zero character and half of a sign', async () => {
  const { read, use } = setup(grant)
  await use('look', { title: 'O\0ne\ud800' })
  assert.equal(read[0]!.title, 'One\ufffd')
})

test('text reaches a write tool without what cannot be stored: a zero character and half of a sign', async () => {
  const { wrote, use } = setup(grant)
  await use('save', { title: 'O\0ne\ud800', request_id: 'r-1' })
  assert.equal(wrote[0]!.title, 'One\ufffd')
})

test('a tool hears when the app that called it goes away', async () => {
  const { read, wrote, signal, use } = setup(grant)
  await use('look', { title: 'One' })
  await use('save', { title: 'One', request_id: 'r-1' })
  assert.equal(read[0]!.call.signal, signal)
  assert.equal(wrote[0]!.call.signal, signal)
})

test('a read tool reads its scope again, and on an ended connection hears only that it has ended', async () => {
  const narrowed = setup({ ...grant, projects: ['p-1'] })
  await narrowed.use('look', { title: 'One' })
  assert.deepEqual((await narrowed.read[0]!.call.scopeIn(tx)).grant.projects, ['p-1'])
  const ended = setup(null)
  await ended.use('look', { title: 'One' })
  await assert.rejects(ended.read[0]!.call.scopeIn(tx), { message: 'This connection has ended.' })
})

test('a call without arguments reaches a tool that needs none', async () => {
  assert.equal((await setup(grant).use('list')).text, 'listed')
})

test('a write tool with an input of its own named request_id is refused when the tools are put together', () => {
  const taking: WriteTool = {
    name: 'taking', title: 'Taking', words: 'Takes.', app: 'office', level: 'act', input: { request_id: z.string() }, writes: true, destructive: false, idempotent: true,
    write: async () => ({ records: [], facts: {} }),
    answer: async () => ({ text: '', data: {} }),
  }
  assert.throws(() => createCalls({ grants: { hold: async () => null }, log: plain }, [taking]), /The tool taking has an input named request_id/)
})
