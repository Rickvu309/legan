import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import type { RunSpec } from '../machines/index.ts'
import { talking, type Turn } from './testing/talking.ts'

const LEASE = 20_000
const CUTS = 'I would cut:\n1. The history'

async function desk(t: TestContext) {
  const c = await talking(t)
  let changes = 0
  const change = async (op: 'put' | 'patch' | 'delete', collection: string, id: string, data?: Record<string, unknown>) => {
    const [result] = await c.records.mutate<string>(c.accountId, 'browser', [{ mutationId: `change-${++changes}`, op, collection, id, ...(data && { data }) }])
    assert.equal(result?.status, 'applied')
  }
  await change('put', 'documents', 'doc-shop', { title: 'Shop list', body: [{ id: 'b1', type: 'p', text: 'Count the cups.' }] })
  await change('put', 'issues', 'OWN-1', { title: 'Order cups', description: 'Before May', status: 'todo' })
  const mark = (collection: string, id: string) => c.platform.db.tx(tx => c.records.markInPlace(tx, c.accountId, collection, [id]))
  const agreed = async ({ text = CUTS, look }: { text?: string; look?: (turn: Turn) => Promise<unknown> } = {}) => {
    c.platform.clock.advance(1000)
    await c.write('Look at my plan. Say what you would cut and ask me')
    const asks = await c.turn()
    await look?.(asks)
    await asks.done(`${text}\nLEGAN_ASKS: Is that fine?`)
    await c.settle()
    c.platform.clock.advance(1000)
    await c.write('Yes, do that')
    const yes = await c.turn()
    assert.match(await yes.use('start_work', { messages: yes.ids }), /goes with it/)
    await yes.done()
    await c.settle()
  }
  const take = async (web: boolean): Promise<RunSpec> => {
    const [run, ...more] = await c.work()
    assert.ok(run && !more.length, 'the computer took one turn')
    assert.deepEqual([run.mode, run.web], [web ? 'work' : 'outside', web])
    return run
  }
  const next = async (message: string, sessionId: string, more: { sources?: string[] } = {}) => c.s.runs.start(c.accountId, { startedBy: c.accountId, sessionId, agent: 'claude', message, ...more })
  return { ...c, change, mark, agreed, take, next }
}

test('work that a yes started next to marked work keeps the web, also when it is given out again, and so does the next message', async t => {
  const c = await desk(t)
  await c.mailed()
  await c.agreed()
  const first = await c.take(true)
  assert.match(first.prompt, /The history/)
  c.platform.clock.advance(LEASE)
  const again = await c.take(true)
  assert.equal(again.id, first.id)
  await c.computer.finish(again, 'Done.')
  await c.settle()
  const view = await c.runs.get(c.accountId, first.id)
  assert.ok(view)
  for (const message of ['Make it shorter', 'And a title']) {
    const sent = await c.next(message, view.sessionId)
    assert.deepEqual([sent.mode, sent.web], ['work', true])
    const run = await c.take(true)
    assert.equal(run.id, sent.id)
    await c.computer.finish(run, 'Done.')
    await c.settle()
  }
})

for (const [how, proposal] of [
  ['names', { text: `${CUTS}\nas in doc-shop` }],
  ['was made from', { look: async (turn: Turn) => assert.match(await turn.use('read_work', { id: 'doc-shop' }), /Count the cups/) }],
] as const) test(`a yes to a proposal that ${how} a document starts without the web when that document is marked by then`, async t => {
  const c = await desk(t)
  await c.agreed(proposal)
  await c.mark('documents', 'doc-shop')
  let run: RunSpec | undefined
  for (let i = 0; i < 3 && !run; i++) [run] = await c.work()
  assert.deepEqual([run?.mode, run?.web], ['outside', false])
})

type Shut = { id: string; shut: (c: Awaited<ReturnType<typeof desk>>) => Promise<void> }
const SHUTS: Record<string, Shut> = {
  'a document': { id: 'doc-shop', shut: c => c.change('delete', 'documents', 'doc-shop') },
  'an issue': { id: 'OWN-1', shut: c => c.change('patch', 'issues', 'OWN-1', { importedPrivate: true }) },
}

for (const [what, { id, shut }] of Object.entries(SHUTS)) for (const when of ['before', 'after'] as const) test(`${what} that a proposal only stood next to still closes the agreed words when it is ${id === 'OWN-1' ? 'closed' : 'deleted'} ${when} the start`, async t => {
  const c = await desk(t)
  await c.next('Look at the order', 'ses-order', { sources: [id] })
  await c.computer.finish(await c.take(true), 'Done.')
  await c.settle()
  await c.agreed()
  if (when === 'after') assert.match((await c.take(true)).prompt, /The history/)
  await shut(c)
  c.platform.clock.advance(LEASE)
  const later = (await c.work()).concat(await c.work())
  for (const run of later) assert.doesNotMatch(JSON.stringify(run), /The history|Order cups|OWN-1|Shop list|doc-shop/)
  assert.ok(later.length <= 1)
})
