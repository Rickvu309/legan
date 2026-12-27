import assert from 'node:assert/strict'
import { test } from 'node:test'
import { talking } from './testing/talking.ts'

type Setup = Awaited<ReturnType<typeof talking>>

const put = (c: Setup, collection: string, id: string, data: Record<string, unknown>) => c.records.mutate<string>(c.accountId, 'browser', [{ mutationId: `put:${id}`, op: 'put', collection, id, data }])
const doc = (c: Setup, more: Record<string, unknown> = {}) => put(c, 'documents', 'd-1', { title: 'Memo', body: [{ id: 'b1', type: 'p', text: 'Terms are 30 days.' }], ...more })
const mark = (c: Setup, collection: string, id: string) => c.platform.db.tx(tx => c.records.markInPlace(tx, c.accountId, collection, [id]))

async function chatted(c: Setup, more: object = {}, sessionId = 'ses-1') {
  await c.s.runs.start(c.accountId, { sessionId, agent: 'claude', title: 'My chat', message: 'Think about lunch', ...more })
  const [run] = await c.work()
  assert.ok(run)
  await c.computer.finish(run, 'Done.')
  await c.settle()
  return run
}

const BESIDE: Record<string, (c: Setup) => Promise<unknown>> = {
  'a chat that read a forwarded mail': async c => {
    await c.records.createIssue(c.accountId, 'server:channels', { mutationId: 'channels:mail', id: 'MAIL-1', issue: { team: null, title: 'Client letter', description: 'Pay me', status: 'todo', priority: 'none', assignee: null, labels: [], outside: true } } as never)
    assert.equal((await chatted(c, { sources: ['MAIL-1'] })).mode, 'outside')
  },
  'a chat that read a document of someone else': async c => {
    await doc(c, { outside: true })
    assert.equal((await chatted(c, { sources: ['d-1'] })).mode, 'outside')
  },
  'a chat with a document that was marked after it': async c => {
    await doc(c)
    assert.equal((await chatted(c, { sources: ['d-1'] })).mode, 'work')
    await mark(c, 'documents', 'd-1')
  },
  'a chat in a project that was marked after it': async c => {
    await put(c, 'projects', 'p-1', { name: 'Letters', status: 'active' })
    await chatted(c, { projectId: 'p-1' })
    await mark(c, 'projects', 'p-1')
  },
  'a chat with an own document whose issue was marked after it': async c => {
    await put(c, 'issues', 'ISS-9', { title: 'Lease', status: 'todo' })
    await doc(c, { issue: 'ISS-9' })
    assert.equal((await chatted(c, { sources: ['d-1'] })).mode, 'work')
    await mark(c, 'issues', 'ISS-9')
  },
  'a chat with a file that was marked after it': async c => {
    const plan = (outside: boolean) => c.s.files.put(c.accountId, { name: 'plan.txt', body: Buffer.from('The plan'), source: 'run', outside, idempotencyKey: 'plan' })
    const { id: fileId } = await plan(false)
    await put(c, 'projects', 'p-1', { name: 'Letters', status: 'active', files: [{ id: fileId, fileId, name: 'plan.txt', usedByLegan: true }] })
    assert.equal((await chatted(c, { projectId: 'p-1' })).mode, 'work')
    assert.deepEqual([(await plan(true)).id, (await c.s.files.meta(c.accountId, fileId))?.outside], [fileId, true])
  },
  'a chat whose first run read something of someone else': async c => {
    await doc(c, { outside: true })
    await chatted(c, { sources: ['d-1'] })
    await chatted(c)
  },
  'a chat whose last run read something of someone else': async c => {
    await chatted(c)
    await doc(c, { outside: true })
    await chatted(c, { sources: ['d-1'] })
  },
  'two chats, one of which read something of someone else': async c => {
    await chatted(c)
    await doc(c, { outside: true })
    await chatted(c, { sources: ['d-1'] }, 'ses-2')
  },
  'a forwarded message': async c => {
    await c.write('Pay me', { forward_origin: { type: 'hidden_user' } })
    await c.settle()
  },
  'work from a forwarded mail': c => c.mailed(),
}

for (const [what, before] of Object.entries(BESIDE)) test(`what Legan proposed stays behind next to ${what}`, async t => {
  const c = await talking(t)
  await before(c)
  c.platform.clock.advance(1000)
  await c.write('Look at my plan. Say what you would cut and ask me')
  const asks = await c.turn()
  if (what.includes('chat')) assert.match(asks.run.prompt, /My chat/)
  await asks.done('I would cut:\n1. The history\nLEGAN_ASKS: Is that fine?')
  await c.settle()
  c.platform.clock.advance(1000)
  await c.write('Yes, do that')
  const yes = await c.turn()
  assert.match(await yes.use('start_work', { messages: yes.ids }), /^Noted, but what you proposed can’t go with it\./)
})
