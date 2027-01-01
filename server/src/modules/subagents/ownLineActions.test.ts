import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { WaitingAnswer } from '../../../../shared/index.ts'
import type { Row, RunId } from '../../platform/index.ts'
import { markChatDeleted } from '../runs/testing/turns.ts'
import { open } from './testing/messagesNow.ts'
import { CHAT, own, type Own } from './testing/ownLine.ts'
import { beside } from './testing/sideBySide.ts'

const seen = ({ state, reason, revision }: WaitingAnswer) => ({ state, reason, revision })

async function stop(s: Own, spec: Awaited<ReturnType<Own['working']>>) {
  await s.runs.stop(s.me, spec.id as RunId)
  await s.report(spec, [{ type: 'stopped' }])
  await s.drain()
}

test('each Stop gives a paused message a new revision even when a question intervenes', async t => {
  const s = await own()
  const other = await beside(s)
  t.after(() => other.platform.close())
  const first = await s.working()
  const one = await s.waits('One')
  await stop(s, first)
  const shown = (await s.line())[0]!
  const second = await s.working('Second')
  await s.report(second, [{ type: 'question', text: 'Which one?' }])
  const send = (server: Pick<Own, 'app'>) => s.request<WaitingAnswer>('/api/runs/waiting/' + one.id + '/send', seen(shown), server)
  assert.equal((await send(other)).state, 'question')
  const answer = await s.send('Answer')
  await stop(s, await s.works(answer.run!.id))
  const latest = (await s.line())[0]!
  assert.equal((await send(s)).state, 'paused')
  assert.ok(latest.revision! > shown.revision!)
  assert.equal(latest.id, one.id)
  assert.equal((await s.press('send', one.id)).state, 'waiting')
})

test('a refusal changes revision on every Send with the same clock time', async () => {
  const s = await own()
  const { fileId } = await s.file('plan.txt')
  await s.working()
  const one = await s.waits('One', { files: [{ fileId }] })
  await s.files.remove(s.me, fileId)
  await s.ends()
  const first = (await s.line())[0]!
  const next = await s.press('send', one.id)
  assert.equal(next.reason, first.reason)
  assert.ok(next.revision! > first.revision!)
  const stale = await s.request<WaitingAnswer>('/api/runs/waiting/' + one.id + '/send', seen(first))
  assert.equal(stale.revision, next.revision)
})

test('cleanup follows a release and another Stop on a second server', async t => {
  const s = await own()
  const other = await beside(s)
  t.after(() => other.platform.close())
  await s.write('documents', 'doc-1', { title: 'Plan', content: 'Words' })
  const first = await s.working()
  const one = await s.waits('One\n\n> **Words**', { quote: [{ run: null, document: 'doc-1' }] })
  await stop(s, first)
  const shown = (await s.line())[0]!
  const second = await s.working('Second')
  const db = s.platform.db
  const query = db.query.bind(db)
  let paused: WaitingAnswer | undefined
  db.query = async <R extends Row>(...args: Parameters<typeof query<R>>) => {
    const result = await query<R>(...args)
    if (!paused && args[0].includes('strpos(message') && result.rows.length) {
      const sent = await s.press('send', one.id, other)
      await stop(s, second)
      paused = (await s.line())[0]!
      await s.write('documents', 'doc-1', null)
      assert.equal(sent.id, one.id)
    }
    return result
  }
  await s.tidy()
  const current = (await s.line())[0]!
  const stale = await s.request<WaitingAnswer>('/api/runs/waiting/' + one.id + '/send', seen(shown), other)
  assert.equal(stale.reason, 'quote_closed')
  assert.ok(paused && current.revision! > paused.revision!)
  assert.equal((await s.read(one.id)).text, 'One')
})

test('Send now on a paused item needs its latest revision', async () => {
  const s = await open()
  const first = await s.begin()
  const one = await s.waits('One')
  await s.runs.stop(s.me, first.id as RunId)
  await s.says(first, { type: 'stopped' })
  await s.drain()
  const earlier = (await s.line())[0]!
  const second = await s.begin('Second')
  await s.press('send', one.id)
  await s.runs.stop(s.me, second.id as RunId)
  await s.says(second, { type: 'stopped' })
  await s.drain()
  const third = await s.begin('Third')
  const current = (await s.line())[0]!
  const now = (shown: WaitingAnswer) => s.request<WaitingAnswer>('/api/runs/waiting/' + one.id + '/now', seen(shown))
  assert.equal((await s.presses(one.id)).state, 'paused')
  assert.equal((await now(earlier)).state, 'paused')
  assert.deepEqual(await s.gets(third), [])
  assert.equal((await now(current)).state, 'handed')
  assert.deepEqual(await s.gets(third), ['say One'])
})

for (const path of ['answer', 'rerun', 'start', 'removed']) test('the line owns a message key during ' + path, async t => {
  const s = await own()
  const other = await beside(s)
  t.after(() => other.platform.close())
  const spec = await s.working()
  const requestId = 'one'
  const item = await s.waits('One', { requestId })
  if (path === 'answer') await s.report(spec, [{ type: 'question', text: 'Which one?' }])
  else await stop(s, spec)
  if (path === 'removed') await s.press('remove', item.id)
  if (path === 'answer' || path === 'rerun') {
    const response = await s.request('/api/runs/' + spec.id + '/' + path, { requestId, ...(path === 'answer' && { text: 'Two' }) }, other)
    assert.equal(response.status, 409)
  } else {
    await assert.rejects(other.runs.start(s.me, { requestId, sessionId: CHAT, message: 'Two', startedBy: s.me }), { status: 409 })
  }
  assert.deepEqual(await s.messages(), ['Go'])
})

for (const path of ['rerun', 'legacy', 'answer']) test('the hour is checked before a new run by ' + path, async () => {
  const s = await own()
  const spec = await s.working()
  await s.waits('One')
  await s.waits('Two')
  await s.report(spec, path === 'answer' ? [{ type: 'question', text: 'Which one?' }] : [{ type: 'failed', error: 'Try again.' }])
  await s.drain()
  s.platform.clock.advance(3600001)
  await s.poll(s.desk)
  const result = path === 'legacy' ? await s.send('Next', { waits: false }) : await s.request('/api/runs/' + spec.id + '/' + path, { requestId: 'next', ...(path === 'answer' && { text: 'Next' }) })
  assert.equal(result.status, 200)
  assert.deepEqual((await s.line()).map(one => one.reason), ['away', 'away'])
})

for (const action of ['read', 'send', 'now', 'remove']) test(action + ' refreshes an earlier list after a chat is restored', async () => {
  const s = await own()
  await s.working()
  const one = await s.waits('One')
  await s.waits('Two')
  await markChatDeleted(s.platform.db, one.id)
  assert.equal((await s.line()).length, 2)
  const result = await s.request<WaitingAnswer>('/api/runs/waiting/' + one.id + (action === 'read' ? '' : '/' + action), action === 'read' ? undefined : {})
  assert.deepEqual([result.state, await s.states()], ['removed', ['waiting']])
})
