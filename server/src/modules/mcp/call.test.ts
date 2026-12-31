import assert from 'node:assert/strict'
import { test } from 'node:test'
import { z } from 'zod'
import { createLog, HttpError, newId, ToolRefused, type LogFields, type Platform, type Tx } from '../../platform/index.ts'
import type { Grant, Level } from '../grants/index.ts'
import { WorkspaceError } from '../workspace/index.ts'
import { createCalls, inputOf } from './call.ts'
import type { Sent } from './answers.ts'
import type { ActionLog } from './log.ts'
import type { WriteScope } from './scope.ts'
import type { AgentTool, Call, Outcome, Parts, ReadTool, WriteCall, WriteTool } from './types.ts'

const tx: Tx = { query: async () => ({ rows: [], rowCount: 0 }), afterCommit: committed => committed() }
const db: Pick<Platform['db'], 'during' | 'tx'> = {
  tx: work => work(tx),
  async during(beforeCommit, work) {
    const result = await work()
    await beforeCommit(tx)
    return result
  },
}
const textOf = (sent: Sent) => sent.content[0].text
const refused = (text: string): Sent => ({ content: [{ type: 'text', text }], isError: true })
const NO_TOOL = refused('There is no such tool.')
const grant: Grant = { id: newId('grant'), workspace: newId('acct'), person: newId('acct'), agent: 'Stand-in', level: 'act', projects: 'all', repositories: 'all' }
const input = { title: z.string() }
const plain: Pick<ActionLog, 'once'> = {
  async once(_asked, write) {
    let outcome: Outcome | undefined
    await write({ finished: [], still: async () => {}, part: async () => {}, done: async (_tx, given) => void (outcome = given) })
    assert.ok(outcome)
    return { outcome, isRepeat: false }
  },
}

const partsOf = (now: Grant | null, notes: LogFields[] = []) => {
  const told = async (_tx: Tx, id: string) => (id === grant.id ? now : null)
  const log = createLog({ write: line => void notes.push(JSON.parse(line) as LogFields) })
  return { platform: { config: { edgeSecret: null }, db, log } as unknown as Platform, grants: { look: told, hold: told }, records: { hasWritten: async () => false, hasWrittenElsewhere: async () => false, watchWrites: async () => ({ written: async () => [], tried: () => [] }) } as unknown as Parts['records'], runs: {} as Parts['runs'], identity: { opensOwn: async () => true }, factory: { lock: async () => {} } }
}

function setup(now: Grant | null, given: Grant = grant, signal: AbortSignal = new AbortController().signal) {
  const wrote: { title: string; call: WriteCall; scope: WriteScope }[] = []
  const save: WriteTool<typeof input> = {
    name: 'save', title: 'Save', words: 'Saves.', app: 'office', level: 'act', input, writes: true, destructive: false, idempotent: true,
    write: ({ title }, call) => call.save(async (_tx, scope) => {
      wrote.push({ title, call, scope })
      return { records: [{ kind: 'issue', id: 'LEG-1', before: null, after: 1 }], facts: {} }
    }),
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
  const log: typeof plain = {
    once(ask, write) {
      asked.push(ask)
      return plain.once(ask, write)
    },
  }
  const tools: AgentTool[] = [save, look, list]
  const notes: LogFields[] = []
  const calls = createCalls({ ...partsOf(now, notes), log }, tools)
  return { wrote, read, steps, asked, signal, notes, tools, offered: () => calls.list(given).map(({ name }) => name), use: (name: string, args?: unknown) => calls.use(given, name, args, signal) }
}

test('a write tool gets the agent, the person and a key made from the connection and the request, and its answer is built from the outcome', async () => {
  const { wrote, use } = setup(grant)
  for (const id of ['r-1', 'r-1', 'r-2']) assert.equal(textOf(await use('save', { title: 'One', request_id: id })), 'LEG-1')
  const [first, again, other] = wrote.map(({ call }) => call.key)
  assert.match(String(first), /^mcp:[\w-]{43}$/)
  assert.deepEqual([again === first, other === first], [true, false])
  assert.deepEqual([wrote[0]!.title, wrote[0]!.call.actor], ['One', { workspace: grant.workspace, person: grant.person, agent: { id: grant.id, name: 'Stand-in' } }])
})

test('a Factory tool asks again in its transaction whether the Factory is open to the person', async () => {
  const wrote: string[] = []
  const plan: WriteTool = {
    name: 'plan', title: 'Plan', words: 'Plans.', app: 'factory', level: 'act', input: {}, writes: true, destructive: false, idempotent: true,
    async write(_given, call) {
      await call.actorFor({ projects: ['launch'] }).still(tx)
      wrote.push('plan')
      return { records: [], facts: {} }
    },
    answer: async () => ({ text: 'Planned', data: {} }),
  }
  const own = { ...grant, person: grant.workspace }
  const calls = createCalls({ ...partsOf(own), identity: { opensOwn: async () => false }, log: plain }, [plan])
  assert.deepEqual(await calls.use(own, 'plan', { request_id: 'r-1' }, new AbortController().signal), NO_TOOL)
  assert.deepEqual(wrote, [])
})

test('the longest request_id leaves room for many parts in the 101 characters that a Factory request may have', async () => {
  const { wrote, use } = setup(grant)
  await use('save', { title: 'One', request_id: 'x'.repeat(64) })
  assert.equal(wrote[0]!.call.key.length, 47)
})

test('inside a write the level is read again, and a connection that ended or may no longer write writes nothing', async () => {
  for (const [now, answer] of [[null, refused('This connection has ended.')], [{ ...grant, level: 'suggest' }, NO_TOOL]] as const) {
    const { wrote, use } = setup(now)
    assert.deepEqual(await use('save', { title: 'One', request_id: 'r-1' }), answer)
    assert.deepEqual(wrote, [])
  }
  const narrowed = setup({ ...grant, projects: ['p-1'] })
  await narrowed.use('save', { title: 'One', request_id: 'r-1' })
  assert.deepEqual(narrowed.wrote[0]!.scope.grant.projects, ['p-1'])
})

test('a connection is offered the tools of its level and below, and one above it is answered like one that does not exist', async () => {
  const levels: Level[] = ['read', 'suggest', 'act', 'full']
  for (const [at, level] of levels.entries()) {
    const ran: string[] = []
    const tools = levels.map((own): ReadTool => ({ name: own, title: own, words: own, app: 'office', level: own, input: {}, writes: false, use: async () => ({ text: String(ran.push(own)), data: {} }) }))
    const calls = createCalls({ ...partsOf(grant), log: plain }, tools)
    const held = { ...grant, level }
    assert.deepEqual(calls.list(held).map(({ name }) => name), levels.slice(0, at + 1))
    for (const name of [...levels.slice(at + 1), 'gone']) assert.deepEqual(await calls.use(held, name, { extra: 1 }, new AbortController().signal), NO_TOOL)
    assert.deepEqual(ran, [])
    for (const name of levels.slice(0, at + 1)) await calls.use(held, name, {}, new AbortController().signal)
    assert.deepEqual(ran, levels.slice(0, at + 1))
  }
})

test('an unknown tool, a write without a usable request_id and a field the tool does not have are refused', async () => {
  const { wrote, use } = setup(grant)
  assert.deepEqual(await use('gone', {}), NO_TOOL)
  for (const given of [{ title: 'One' }, { title: 'One', request_id: '' }, { title: 'One', request_id: 'x'.repeat(65) }]) assert.match(textOf(await use('save', given)), /^request_id: /)
  assert.match(textOf(await use('save', { title: 'One', request_id: 'r-1', anyway: true })), /anyway/)
  assert.deepEqual(wrote, [])
})

test('every write goes through the log once, with the request it came from', async () => {
  const { asked, use } = setup(grant)
  await use('save', { title: 'One', request_id: 'r-1' })
  assert.deepEqual(asked.map(({ allowed: _allowed, tool, ...one }) => [tool.name, one]), [['save', { grant, requestId: 'r-1', given: { title: 'One' } }]])
})

test('the input that an agent sees has a required request_id on a write tool, and none on a read tool', () => {
  const [save, look] = setup(grant).tools.map(tool => z.toJSONSchema(inputOf(tool), { io: 'input' }))
  assert.deepEqual([save?.required, look?.required], [['title', 'request_id'], ['title']])
  const shown = save?.properties?.['request_id'] as { type: string; pattern: string; description: string }
  assert.deepEqual([shown.type, shown.pattern], ['string', '^[A-Za-z0-9_.:-]{1,64}$'])
  assert.match(shown.description, /new one for every new change.*same call with the same id.*90 days/)
})

test('a read tool answers, and what it served is noted only after its answer is made', async () => {
  const { asked, steps, use } = setup(grant)
  assert.deepEqual(await use('look', { title: 'One' }), { content: [{ type: 'text', text: 'One' }], structuredContent: {} })
  assert.deepEqual(steps, ['read', 'served'])
  assert.deepEqual(asked, [])
})

test('what a read tool served is not noted when its answer was cut', async () => {
  const { steps, use } = setup(grant)
  const text = textOf(await use('look', { title: 'x'.repeat(40_000) }))
  assert.ok(text.length < 40_000)
  assert.deepEqual(steps, ['read'])
})

test('a field that a read tool does not have is refused', async () => {
  const { read, use } = setup(grant)
  assert.match(textOf(await use('look', { title: 'One', anyway: true })), /anyway/)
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
  assert.equal(textOf(await setup(grant).use('list')), 'listed')
})

test('a write tool with an input of its own named request_id is refused when the tools are put together', () => {
  const taking: WriteTool = {
    name: 'taking', title: 'Taking', words: 'Takes.', app: 'office', level: 'act', input: { request_id: z.string() }, writes: true, destructive: false, idempotent: true,
    write: (_given, call) => call.save(async () => ({ records: [], facts: {} })),
    answer: async () => ({ text: '', data: {} }),
  }
  assert.throws(() => createCalls({ ...partsOf(null), log: plain }, [taking]), /The tool taking has an input named request_id/)
})

test('a known refusal keeps its sentence, and any other fault becomes one sentence with a number that the log has too', async () => {
  const { notes, tools, use } = setup(grant)
  let fault: Error = new Error()
  tools.push({ name: 'fail', title: 'Fail', words: 'Fails.', app: 'office', level: 'read', input: {}, writes: false, use: () => Promise.reject(fault) })
  const failing = async (error: Error) => {
    fault = error
    return use('fail')
  }
  assert.deepEqual(await failing(new ToolRefused('The due date is a Sunday.')), refused('The due date is a Sunday.'))
  assert.deepEqual(await failing(new HttpError(409, 'changed', 'Somebody changed it first.')), { ...refused('Somebody changed it first.'), structuredContent: { code: 'changed' } })
  assert.deepEqual(await failing(new HttpError(404, 'not_found', 'There is no such page.')), refused('There is nothing like that here, or this connection can’t open it.'))
  assert.deepEqual(notes, [])
  const inner = z.object({ hiddenField: z.string() }).safeParse({}).error
  assert.ok(inner)
  for (const error of [inner, new WorkspaceError('invalid', 'data.hiddenField is not known.'), new Error('select secret from accounts'), new HttpError(503, 'down', 'The disk of host-7 is full.'), new HttpError(401, 'signed_out', 'Sign in.')]) {
    const sent = await failing(error)
    const number = /^Something went wrong in Legan\. The number of this request is (req_\w+)\.$/.exec(textOf(sent))?.[1]
    assert.ok(number, textOf(sent))
    assert.equal(sent.isError, true)
    const note: LogFields | undefined = notes.splice(0)[0]
    assert.deepEqual([note?.['requestId'], note?.['tool'], note?.['error']], [number, 'fail', { name: error.name, message: error.message, stack: error.stack }])
  }
})

test('when only the answer of a write fails, it says that the change was made', async () => {
  const { notes, tools, wrote, use } = setup(grant)
  const save = tools.find((tool): tool is WriteTool => tool.name === 'save')!
  save.answer = () => Promise.reject(new Error('select secret from accounts'))
  const sent = await use('save', { title: 'One', request_id: 'r-1' })
  assert.match(textOf(sent), /^The change was made, but .* req_\w+\.$/)
  assert.equal(sent.isError, undefined)
  assert.deepEqual([wrote.length, notes.length], [1, 1])
})

const halted = () => Object.assign(new Error('The operation was aborted.'), { name: 'AbortError' })

test('a tool that stops because its call was stopped leaves no fault in the log, and another fault at that moment does', async () => {
  const stop = new AbortController()
  const { notes, tools, use } = setup(grant, grant, stop.signal)
  let fault: () => unknown = halted
  const failing = () => Promise.reject(fault())
  const wait: ReadTool = { name: 'wait', title: 'Wait', words: 'Waits.', app: 'office', level: 'read', input: {}, writes: false, use: failing }
  const save = tools.find((tool): tool is WriteTool => tool.name === 'save')!
  tools.push(wait, { ...save, name: 'halted', write: failing }, { ...save, name: 'untold', answer: failing })
  assert.match(textOf(await use('wait')), /^Something went wrong/)
  assert.equal(notes.splice(0).length, 1)
  stop.abort(new Error('The caller is gone.'))
  for (fault of [() => stop.signal.reason, halted]) {
    assert.deepEqual(await use('wait'), refused('This call was stopped before it ended. Send it again to hear the rest.'))
    for (const name of ['halted', 'untold']) assert.deepEqual(await use(name, { title: 'One', request_id: 'r-1' }), refused('This call was stopped before it ended. Send it again to hear the rest.'))
  }
  assert.deepEqual(notes, [])
  fault = () => new Error('select secret from accounts')
  assert.match(textOf(await use('wait')), /^Something went wrong/)
  assert.equal(notes.length, 1)
})
