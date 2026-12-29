import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { CLAIM_LEASE_MS } from './queue.ts'
import { talking } from './testing/talking.ts'

const FIRST = 'Write a memo'
const SECOND = 'One page'
const REPLY = { id: 'r-1', who: null, text: 'Friday is fine', at: '2026-12-28T08:00:00.000Z' }

async function goingOn(t: TestContext, stop: 'beforeRun' | 'afterLink' = 'beforeRun') {
  const c = await talking(t)
  const { platform, records, accountId } = c
  await records.createIssue(accountId, 'server:workspace', { mutationId: 'workspace:before', id: 'ISS-7', issue: { team: null, title: 'Board', description: 'For the board', status: 'todo', priority: 'none', assignee: null, creator: null, labels: [], project: null, due: null, dueFull: null, dueSort: null, dueDate: null, parent: null, subscribed: true, createdAt: platform.clock.now().toISOString(), outside: false } })
  for (const text of [FIRST, SECOND]) await c.write(text)
  const turn = await c.turn()
  assert.match(await turn.use('continue_work', { item: 'ISS-7', messages: turn.ids }), /^Noted\./)
  await turn.done()
  await platform.outbox.drain()
  platform.clock.advance(5000)
  const comment = async () => {
    const all = (await records.list<string>(accountId, 'activity')).filter(({ data }) => data?.['kind'] === 'comment' && data['source'])
    assert.equal(all.length, 1)
    return all[0]!
  }
  const change = async (mutationId: string, data: Record<string, unknown>) => {
    const [result] = await records.mutate(accountId, 'browser', [{ mutationId, collection: 'activity', id: (await comment()).id, op: 'patch', data }])
    assert.equal(result?.status, 'applied')
  }
  const remove = async (text: string) => {
    const said = (await c.entries()).find(entry => entry.text === text)
    assert.ok((await c.app.request(`/api/bot/entries/${said?.id}`, { method: 'DELETE', headers: c.headers })).ok)
  }
  if (stop === 'afterLink') {
    const { linkActivity } = c.s.records
    c.s.records.linkActivity = async (...args) => {
      c.s.records.linkActivity = linkActivity
      await linkActivity(...args)
      throw new Error('No answer.')
    }
  } else {
    const { latestForIssue } = c.s.runs
    c.s.runs.latestForIssue = async () => { c.s.runs.latestForIssue = latestForIssue; throw new Error('No answer.') }
  }
  assert.equal(await c.handle.processNext(), true)
  platform.clock.advance(CLAIM_LEASE_MS + 1000)
  const failed = () => platform.logs.filter(line => line['event'] === 'channels.process_failed').map(line => line['error'])
  assert.deepEqual(failed(), ['No answer.'])
  assert.equal((await comment()).data?.['text'], `${FIRST}\n\n${SECOND}`)
  return { ...c, comment, change, remove, failed }
}

test('a comment that gets new words keeps its replies and reactions', async t => {
  const c = await goingOn(t)
  await c.change('said', { replies: [REPLY], reactions: { up: ['them'] } })
  await c.remove(SECOND)
  await c.settle()
  const { data } = await c.comment()
  assert.deepEqual([data?.['text'], data?.['replies'], data?.['reactions']], [FIRST, [REPLY], { up: ['them'] }])
  assert.equal((await c.work()).length, 1)
})

test('a comment keeps the words a person has written in it', async t => {
  const c = await goingOn(t)
  await c.change('mine', { text: 'Write a short memo', edited: true })
  await c.settle()
  const { data } = await c.comment()
  assert.deepEqual([data?.['text'], data?.['edited']], ['Write a short memo', true])
  assert.equal((await c.work()).length, 1)
})

test('a reply that comes while a comment gets new words is kept', async t => {
  const c = await goingOn(t)
  await c.remove(SECOND)
  const { get } = c.s.records
  const { id } = await c.comment()
  c.s.records.get = (async (...args: Parameters<typeof get>) => {
    const row = await get(...args)
    if (args[1] === 'activity' && args[2] === id) {
      c.s.records.get = get
      await c.change('said', { replies: [REPLY] })
    }
    return row
  }) as typeof get
  await c.settle()
  c.platform.clock.advance(CLAIM_LEASE_MS + 1000)
  await c.settle()
  const { data } = await c.comment()
  assert.deepEqual([data?.['text'], data?.['replies']], [FIRST, [REPLY]])
  assert.deepEqual(c.failed(), ['No answer.', 'The comment changed while its words were being replaced.'])
  assert.equal((await c.work()).length, 1)
})

test('a comment that gets new words stays linked to its work', async t => {
  const c = await goingOn(t, 'afterLink')
  const { data: before } = await c.comment()
  assert.ok(before?.['run'] && before['session'])
  assert.equal(before['unsent'], null)
  await c.remove(SECOND)
  await c.settle()
  c.platform.clock.advance(CLAIM_LEASE_MS + 1000)
  await c.settle()
  const { data } = await c.comment()
  assert.deepEqual([data?.['text'], data?.['run'], data?.['session'], data?.['unsent']], [FIRST, before['run'], before['session'], null])
  assert.equal((await c.records.list(c.accountId, 'agentRuns')).length, 1)
})
