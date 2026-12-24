import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Need } from '../../../../shared/index.ts'
import { history, settleAll } from './testing/chatting.ts'
import { runner, setup, signIn } from './testing/support.ts'

test('a result that arrives after 40 more messages stands below them, and stays in “Now” until it is opened', async t => {
  const s = await setup(t, { thread: 'on' })
  const { accountId, headers } = await signIn(s, 'an@khachhang.vn')
  const computer = await runner(s, accountId)
  await computer.claim()
  const post = (path: string, body: object) => s.app.request(path, { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify(body) })
  const say = async (id: string, text: string, files: string[] = []) => {
    s.platform.clock.advance(1000)
    assert.equal((await post('/api/channels/app/messages', { id, text, files, seen: null })).status, 201)
  }
  const about = async (run: string) => {
    const { needs } = (await (await s.app.request('/api/needs', { headers })).json()) as { needs: Need[] }
    return needs.filter(need => need.run === run).map(need => need.reason)
  }
  const file = await s.files.put(accountId, { name: 'guests.csv', body: Buffer.from('An\nBinh'), source: 'upload' })
  await say('message-job', 'Remove the duplicates', [file.id])
  await settleAll(s)
  const [job] = await computer.claim()
  assert.ok(job)
  const sessionId = (await s.runs.get(accountId, job.id))?.sessionId ?? ''
  const later = Array.from({ length: 40 }, (_, i) => `Message ${i + 1}`)
  for (const text of later) await say(`later-${text.replace(' ', '-')}`, text)
  await settleAll(s)
  assert.equal((await history(s, headers)).at(-1)?.text, 'Message 40')
  assert.deepEqual(await about(job.id), ['working'])

  s.platform.clock.advance(1000)
  await computer.finish(job, 'The list is clean.')
  await settleAll(s)
  const entries = await history(s, headers)
  const result = entries.at(-1)
  assert.deepEqual([result?.author, result?.itemId], ['legan', 'ISS-1'])
  assert.match(result?.text ?? '', /The list is clean\./)
  assert.deepEqual(entries.filter(entry => entry.text?.startsWith('Message ')).map(entry => entry.text), later)
  assert.equal(entries.findIndex(entry => entry.text === 'Message 40'), entries.length - 2)

  await say('message-after', 'One more')
  s.platform.clock.advance(3 * 24 * 60 * 60_000)
  assert.deepEqual(await about(job.id), ['finished'])
  const session = await s.records.get(accountId, 'agentSessions', sessionId)
  const opened = (session?.data as { activities?: Array<{ at: string }> } | null)?.activities?.at(-1)?.at
  assert.ok(opened)
  const res = await post('/api/sync/mutations', { mutations: [{ mutationId: 'opened', collection: 'agentSessions', id: sessionId, op: 'patch', data: { seenAt: opened } }] })
  assert.equal(res.status, 200)
  assert.deepEqual(await about(job.id), [])
})
