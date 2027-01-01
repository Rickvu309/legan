import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { WaitingAnswer } from '../../../../shared/index.ts'
import type { Row, RunId } from '../../platform/index.ts'
import { testSignIn } from '../identity/index.ts'
import { membersFor } from '../identity/testing/members.ts'
import { READS_LINE_REQUEST } from '../runs/testing/turns.ts'
import { signIn } from './testing/bench.ts'
import { CHAT, own, type Own, type Said } from './testing/ownLine.ts'
import { beside } from './testing/sideBySide.ts'

async function shared() {
  const s = await own()
  s.platform.config.invitesOpenFor = new Set([s.me])
  assert.equal((await s.app.request('/api/auth/workspace', { method: 'POST', headers: s.person.headers, body: JSON.stringify({ name: 'Studio' }) })).status, 201)
  const member = await testSignIn(s.app, s.platform)
  const members = membersFor(s.platform.db, s.me)
  await members.allowSeveral()
  await members.join(member.accountId, 'Member')
  const headers = { ...member.headers, 'x-legan-workspace': s.me }
  const desk = await s.pair('Shared desk', member.accountId)
  await s.poll(desk)
  const doc = (visibility: string) => s.write('documents', 'doc-team', { title: 'Plan', body: [], owner: s.me, visibility, draft: false, access: [] })
  await doc('Workspace')
  const send = (requestId: string, more = {}) => s.request<Said>('/api/runs', { sessionId: CHAT, requestId, message: requestId, waits: true, ...more }, s, headers)
  const finish = async (id: string) => {
    const spec = (await s.poll(desk)).find(one => one.id === id)
    assert.ok(spec)
    const r = await s.call('/api/runner/runs/' + id + '/events', desk.token, { leaseToken: spec.leaseToken, events: [{ seq: 1, type: 'started', sessionId: 'member-1' }, { seq: 2, type: 'done', text: 'Done' }] })
    assert.equal(r.status, 200)
    await s.drain()
  }
  return { s, headers, doc, send, finish }
}

test('repeat requests follow current access to the run', async () => {
  const { s, headers, doc, send, finish } = await shared()
  const input = { documentId: 'doc-team' }
  const { run } = await send('go', input)
  assert.ok(run && (await send('next', input)).waiting)
  await finish(run.id)
  const { run: next } = await send('next', input)
  assert.ok(next)
  await finish(next.id)
  const read = () => s.request('/api/runs/' + next.id, undefined, s, headers)
  assert.equal((await read()).status, 200)
  await doc('Restricted')
  assert.deepEqual([(await read()).status, (await send('go', input)).status, (await send('next', input)).status], [404, 404, 404])
})

test('a waiting message needs its selected document at start', async () => {
  const { s, doc, send, finish } = await shared()
  const { run } = await send('go')
  assert.ok(run && (await send('next', { documentId: 'doc-team' })).waiting)
  await doc('Restricted')
  await finish(run.id)
  assert.deepEqual([await s.messages(), (await s.line())[0]?.reason], [['go'], 'target_closed'])
})

async function stop(s: Own, spec: Awaited<ReturnType<Own['working']>>) {
  s.platform.clock.advance(50)
  await s.runs.stop(s.me, spec.id as RunId)
  await s.report(spec, [{ type: 'stopped' }])
  await s.drain()
  s.platform.clock.advance(50)
}

const paid = (s: Own, id: string) => s.poll(s.desk, { accounts: [signIn('claude', { address: { host: 'ai.example.net', custom: false } })], running: [id] })

for (const kind of ['stop', 'price', 'question', 'failure']) test('two servers return the same waiting item after a ' + kind, async t => {
  const s = await own()
  const other = await beside(s)
  t.after(() => other.platform.close())
  const spec = await s.working()
  const db = other.platform.db
  const query = db.query.bind(db)
  const waiting = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  db.query = async <R extends Row>(...args: Parameters<typeof query<R>>) => {
    const result = await query<R>(...args)
    if (args[0].includes(READS_LINE_REQUEST)) {
      waiting.resolve()
      await release.promise
    }
    return result
  }
  const request = { requestId: 'same' }
  const later = s.send('One', request, other)
  assert.equal(await Promise.race([later, waiting.promise]), undefined)
  const first = await s.waits('One', request)
  if (kind === 'stop') await stop(s, spec)
  if (kind === 'price') {
    await paid(s, spec.id)
    await s.done(spec)
  }
  if (kind === 'question') await s.report(spec, [{ type: 'question', text: 'Which one?' }])
  if (kind === 'failure') await s.report(spec, [{ type: 'failed', error: 'Try again.' }])
  release.resolve()
  const retry = await later
  await s.drain()
  assert.deepEqual([retry.waiting?.id, await s.messages()], [first.id, ['Go']])
})

test('a later Stop holds through a repeated Send with the earlier revision', async () => {
  const s = await own()
  const work = await s.working()
  const one = await s.waits('One')
  await stop(s, work)
  const first = (await s.line())[0]!
  const next = await s.working('Next')
  await s.press('send', one.id)
  await stop(s, next)
  const current = (await s.line())[0]!
  const send = (seen: typeof first) => s.request<WaitingAnswer>('/api/runs/waiting/' + current.id + '/send', { state: seen.state, reason: seen.reason, revision: seen.revision })
  assert.equal(current.id, one.id)
  assert.equal((await send(first)).state, 'paused')
  assert.equal(current.reason, 'stopped')
  assert.equal((await send(current)).state, 'waiting')
  await s.drain()
  assert.deepEqual(await s.messages(), ['Go', 'Next', 'One'])
})

test('Send after failed work asks about a new price before release', async () => {
  const s = await own()
  const work = await s.working()
  const one = await s.waits('One')
  await paid(s, work.id)
  await s.report(work, [{ type: 'failed', error: 'Try again.' }])
  await s.drain()
  const warning = await s.press('send', one.id)
  assert.equal(warning.reason, 'costs_now')
  const reload = 'The AI for this message costs money per use now. Reload this page, then send it again if you want that.'
  const oldPage = await s.press('send', one.id)
  assert.equal((await s.line())[0]?.says, reload)
  assert.equal(oldPage.says, reload)
  assert.equal((await s.press('send', one.id)).says, reload)
  const current = (await s.line())[0]!
  assert.equal(current.reason, 'costs_now')
  assert.ok(current.revision! > oldPage.revision!)
  assert.equal((await s.request<WaitingAnswer>('/api/runs/waiting/' + warning.id + '/send', { state: 'waiting' })).reason, 'costs_now')
  const send = (revision: string) => s.request<WaitingAnswer>('/api/runs/waiting/' + one.id + '/send', { state: warning.state, reason: warning.reason, revision })
  assert.equal((await send('0')).reason, 'costs_now')
  assert.equal((await send(warning.revision!)).reason, 'costs_now')
  assert.equal((await send(current.revision!)).state, 'waiting')
  await s.drain()
  assert.deepEqual(await s.messages(), ['Go', 'One'])
})

test('a restored chat has all twenty places available', async () => {
  const s = await own()
  await s.working()
  for (let i = 0; i < 20; i++) await s.waits('Old ' + i)
  const chat = (await s.records.get(s.me, 'agentSessions', CHAT))!.data
  await s.write('agentSessions', CHAT, null)
  await s.write('agentSessions', CHAT, chat)
  await s.waits('New')
  assert.deepEqual(await s.states(), ['waiting'])
})

test('a refusal during cleanup pauses only later messages', async () => {
  const s = await own()
  await s.write('documents', 'doc-1', { title: 'Plan', content: 'Words' })
  await s.working()
  await s.waits('First')
  await s.waits('Second\n\n> **Words**', { quote: [{ run: null, document: 'doc-1' }] })
  await s.waits('Last')
  await s.write('documents', 'doc-1', null)
  await s.tidy()
  await s.ends()
  assert.deepEqual([await s.messages(), await s.states(), (await s.line())[1]?.reason], [['Go', 'First'], ['refused', 'paused'], 'earlier_refused'])
})

test('a refusal on Send pauses later messages', async () => {
  const s = await own()
  const { fileId } = await s.file('plan.txt')
  const work = await s.working()
  const one = await s.waits('One', { files: [{ fileId }] })
  await s.waits('Two')
  await s.report(work, [{ type: 'failed', error: 'Try again.' }])
  await s.drain()
  await s.files.remove(s.me, fileId)
  await s.press('send', one.id)
  assert.deepEqual([await s.states(), (await s.line())[1]?.reason], [['refused', 'paused'], 'earlier_refused'])
})

for (const state of ['stopped', 'failed']) test('the hour starts with Send after work ' + state, async () => {
  const s = await own()
  const work = await s.working()
  const { id } = await s.waits('One')
  if (state === 'stopped') await stop(s, work)
  else await s.report(work, [{ type: 'failed', error: 'Try again.' }])
  await s.drain()
  s.platform.clock.advance(1000)
  assert.equal((await s.press('send', id)).state, 'waiting')
  s.platform.clock.advance(2 * 60 * 60_000)
  await s.drain()
  assert.deepEqual([await s.states(), (await s.line())[0]?.reason], [['paused'], 'away'])
})

test('a message sent during stopped work waits even when delivery follows Stop', async () => {
  const s = await own()
  const work = await s.working()
  await stop(s, work)
  const before = await s.send('First', { duringRun: work.id })
  assert.deepEqual([before.waiting?.state, before.waiting?.reason], ['paused', 'stopped'])
  await s.send('Second')
  await s.drain()
  assert.deepEqual(await s.messages(), ['Go', 'Second'])
})

test('a second refusal keeps the release of the next message', async () => {
  const s = await own()
  const { fileId } = await s.file('plan.txt')
  await s.working()
  const one = await s.waits('One', { files: [{ fileId }] })
  const two = await s.waits('Two')
  await s.files.remove(s.me, fileId)
  await s.ends()
  assert.deepEqual(await s.states(), ['refused', 'paused'])
  await s.working('Next')
  await s.press('send', two.id)
  assert.equal((await s.press('send', one.id)).state, 'refused')
  assert.deepEqual(await s.states(), ['refused', 'waiting'])
  await s.ends()
  assert.deepEqual(await s.messages(), ['Go', 'Next', 'Two'])
})

for (const kind of ['issue', 'project', 'document'] as const) {
  const id = kind + '-fresh'
  const target = { [kind + 'Id']: id }

  test('a message for a new ' + kind + ' can start before its first save', async () => {
    const s = await own()
    await s.working()
    await s.waits('Plan', target)
    await s.ends()
    assert.deepEqual(await s.messages(), ['Go', 'Plan'])
  })

  test('a message for a deleted ' + kind + ' waits for a new choice', async () => {
    const s = await own()
    await s.write(`${kind}s`, id, { title: 'Plan', name: 'Plan' })
    await s.working()
    await s.waits('Plan', target)
    await s.write(`${kind}s`, id, null)
    await s.ends()
    assert.deepEqual([await s.messages(), (await s.line())[0]?.reason], [['Go'], 'target_closed'])
  })
}

test('cleaning up an earlier refusal changes the explanation once and keeps the next release', async () => {
  const s = await own()
  await s.write('documents', 'doc-1', { title: 'Plan', content: 'Words' })
  const { fileId } = await s.file('plan.txt')
  await s.working()
  await s.waits('One\n\n> **Words**', { files: [{ fileId }], quote: [{ run: null, document: 'doc-1' }] })
  const two = await s.waits('Two')
  await s.files.remove(s.me, fileId)
  await s.ends()
  assert.equal((await s.line())[0]?.reason, 'file_not_found')
  await s.working('Next')
  await s.press('send', two.id)
  const notices = await s.inbox()
  s.platform.clock.advance(1000)
  await s.write('documents', 'doc-1', null)
  await s.tidy()
  assert.deepEqual([(await s.line())[0]?.reason, await s.states()], ['quote_closed', ['refused', 'waiting']])
  assert.deepEqual(await s.inbox(), notices)
})
