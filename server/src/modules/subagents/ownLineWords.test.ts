import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { RunId } from '../../platform/index.ts'
import { testSignIn } from '../identity/index.ts'
import { membersFor } from '../identity/testing/members.ts'
import { insideOf, leftByEarlierServer, turnsIn, writeInside } from '../runs/testing/turns.ts'
import { CHAT, own, type Own } from './testing/ownLine.ts'

const SECRET = 'The price is 700'
const quoted = (words: string) => `${words}\n\n> **${SECRET}**`

async function gone(s: Own, id: string) {
  const { text, withoutQuotes, sent } = await s.read(id)
  assert.deepEqual([text, withoutQuotes, sent.quote], ['Is this right?', true, undefined])
  await s.tidy()
  assert.ok(!(await s.kept()).includes(SECRET))
  assert.deepEqual((await s.line()).map(({ state, reason }) => [state, reason]), [['refused', 'quote_closed']])
  await s.ends()
  assert.ok(!(await s.messages()).some(message => message.includes(SECRET)))
  assert.ok(!JSON.stringify((await s.records.get(s.me, 'agentSessions', CHAT))?.data).includes(SECRET))
}

const CLOSES: Record<string, { from: object; closes(s: Own): Promise<void> }> = {
  'the issue was made private': { from: { issueId: 'ISSUE' }, closes: s => s.write('issues', 'ISSUE', { title: 'Prices', description: SECRET, importedPrivate: true, project: null }) },
  'the issue was deleted': { from: { sources: ['ISSUE'] }, closes: s => s.write('issues', 'ISSUE', null) },
  'the document was deleted': { from: { quote: [{ run: null, document: 'doc-1' }] }, closes: s => s.write('documents', 'doc-1', null) },
}

for (const [name, { from, closes }] of Object.entries(CLOSES)) test(`words that a waiting message quotes are gone everywhere after ${name}`, async () => {
  const s = await own()
  await s.write('issues', 'ISSUE', { title: 'Prices', description: SECRET })
  await s.write('documents', 'doc-1', { title: 'Prices', content: SECRET })
  await s.working()
  const { id } = await s.waits(quoted('Is this right?'), from)
  await s.tidy()
  assert.deepEqual([(await s.read(id)).text, await s.states()], [quoted('Is this right?'), ['waiting']])
  await closes(s)
  await gone(s, id)
})

test('words quoted from a deleted document are gone from what Remove gives back', async () => {
  const s = await own()
  await s.write('documents', 'doc-1', { title: 'Prices', content: SECRET })
  await s.working()
  const { id } = await s.waits(quoted('Is this right?'), { quote: [{ run: null, document: 'doc-1' }] })
  await s.write('documents', 'doc-1', null)
  const { text, withoutQuotes } = await s.press('remove', id)
  assert.deepEqual([text, withoutQuotes], ['Is this right?', true])
  await s.tidy()
  assert.ok(!(await s.kept()).includes(SECRET))
})

test('a message whose quoted words are closed does not start, also before anything was cleaned up', async () => {
  const s = await own()
  await s.write('documents', 'doc-1', { title: 'Prices', content: SECRET })
  await s.working()
  await s.waits(quoted('Is this right?'), { quote: [{ run: null, document: 'doc-1' }] })
  await s.write('documents', 'doc-1', null)
  await s.ends()
  assert.deepEqual([await s.messages(), (await s.line())[0]?.reason], [['Go'], 'quote_closed'])
})

async function shared() {
  const s = await own()
  s.platform.config.invitesOpenFor = new Set([s.me])
  assert.equal((await s.app.request('/api/auth/workspace', { method: 'POST', headers: s.person.headers, body: JSON.stringify({ name: 'Studio' }) })).status, 201)
  const member = await testSignIn(s.app, s.platform)
  const members = membersFor(s.platform.db, s.me)
  await members.allowSeveral()
  await members.join(member.accountId, 'Member')
  const headers = { ...member.headers, 'x-legan-workspace': s.me }
  const desk = await s.pair('Member desk', member.accountId)
  await s.poll(desk)
  await s.roomy(desk).catch(() => null)
  const post = (path: string, body?: object) => s.request<{ run?: { id: string }; waiting?: { id: string; state: string }; text?: string; reason?: string; says?: string }>(path, body, s, headers)
  const sendAs = (message: string, more: object = {}) => post('/api/runs', { sessionId: 'ses-member', requestId: `member-${message.length}`, message, waits: true, ...more })
  return { s, member, headers, desk, post, sendAs }
}

test('only the person who wrote a waiting message can read, send or remove it', async () => {
  const { s, post, sendAs } = await shared()
  assert.ok((await sendAs('Go')).run)
  const { waiting } = await sendAs('For me only')
  assert.ok(waiting)
  for (const status of [(await s.read(waiting.id)).status, (await s.press('send', waiting.id)).status, (await s.press('remove', waiting.id)).status]) assert.equal(status, 404)
  assert.equal((await post(`/api/runs/waiting/${waiting.id}`)).text, 'For me only')
})

test('a person who leaves the workspace leaves no text that waits, and nothing of theirs starts', async () => {
  const { s, member, post, sendAs } = await shared()
  const { run } = await sendAs('Go')
  assert.ok(run)
  const { waiting } = await sendAs('For me only')
  assert.ok(waiting)
  const res = await s.app.request(`/api/members/${member.accountId}`, { method: 'DELETE', headers: s.person.headers })
  assert.equal(res.status, 200, await res.text())
  await s.drain()
  assert.ok(!(await s.kept()).includes('For me only'))
  assert.notEqual((await post(`/api/runs/waiting/${waiting.id}`)).status, 200)
  assert.equal((await s.runs.get(s.me, run.id as RunId))?.state, 'stopped')
})

const INSIDE = [
  { state: 'handed', left: ['', 'stopped', 'starter_left', null], deleted: ['', 'refused', 'chat_deleted', null] },
  { state: 'unclear', left: ['', 'stopped', 'starter_left', null], deleted: ['', 'refused', 'chat_deleted', null] },
  { state: 'read', left: ['For the agent', 'read', null, null], deleted: ['For the agent', 'read', null, null] },
] as const

for (const { state, left, deleted } of INSIDE) test(`a message inside a turn that is ${state} ${state === 'read' ? 'stays like the message that began the turn' : 'is erased'} when the person leaves and when the chat is deleted`, async () => {
  const { s, member, sendAs } = await shared()
  const [{ run }, mine] = [await sendAs('Go'), await s.working()]
  assert.ok(run)
  for (const id of [run.id, mine.id]) await writeInside(s.platform.db, id, 'For the agent', { state })
  const kept = async () => (await insideOf(s.platform.db)).map(({ message, state: now, reason, sent }) => [message, now, reason, sent])
  const before = (await kept())[1]
  const res = await s.app.request(`/api/members/${member.accountId}`, { method: 'DELETE', headers: s.person.headers })
  assert.equal(res.status, 200, await res.text())
  assert.deepEqual(await kept(), [left, before])
  await s.write('agentSessions', CHAT, null)
  assert.deepEqual(await kept(), [left, deleted])
})

test('words of someone else are gone when the person may not open their page any more', async () => {
  const { s, post, sendAs } = await shared()
  await s.write('documents', 'doc-team', { title: 'Prices', body: [], owner: s.me, visibility: 'Workspace', draft: false, access: [] })
  assert.ok((await sendAs('Go')).run)
  const said = await sendAs(quoted('Is this right?'), { quote: [{ run: null, document: 'doc-team' }] })
  const { waiting } = said
  assert.ok(waiting, JSON.stringify(said))
  assert.equal((await post(`/api/runs/waiting/${waiting.id}`)).text, quoted('Is this right?'))
  await s.write('documents', 'doc-team', { title: 'Prices', body: [], owner: s.me, visibility: 'Restricted', draft: false, access: [] })
  assert.equal((await post(`/api/runs/waiting/${waiting.id}`)).text, 'Is this right?')
  await s.tidy()
  assert.ok(!(await s.kept()).includes(SECRET))
})

for (const how of ['its turn comes', 'Send'] as const) test(`a member's message with a closed quote says that the quote is closed when ${how === 'Send' ? 'they press Send' : how}`, async () => {
  const { s, headers, desk, post, sendAs } = await shared()
  await s.write('documents', 'doc-team', { title: 'Prices', body: [], owner: s.me, visibility: 'Workspace', draft: false, access: [] })
  const { run } = await sendAs('Go')
  assert.ok(run)
  const { waiting } = await sendAs(quoted('Is this right?'), { quote: [{ run: null, document: 'doc-team' }] })
  assert.ok(waiting)
  const restrict = () => s.write('documents', 'doc-team', { title: 'Prices', body: [], owner: s.me, visibility: 'Restricted', draft: false, access: [] })
  if (how === 'its turn comes') await restrict()
  const spec = (await s.poll(desk)).find(({ id }) => id === run.id)
  assert.ok(spec)
  if (how === 'Send') {
    assert.equal((await s.app.request(`/api/runs/${run.id}/stop`, { method: 'POST', headers })).status, 200)
    await restrict()
  }
  await s.call(`/api/runner/runs/${spec.id}/events`, desk.token, { leaseToken: spec.leaseToken, events: [{ seq: 1, type: 'started', sessionId: 'member-1' }, { seq: 2, ...(how === 'Send' ? { type: 'stopped' } : { type: 'done', text: 'Done.' }) }] })
  await s.drain()
  if (how === 'Send') await post(`/api/runs/waiting/${waiting.id}/send`, {})
  await s.drain()
  const { reason, says } = await post(`/api/runs/waiting/${waiting.id}`)
  assert.deepEqual([reason, says], ['quote_closed', 'What you quoted is no longer open to Legan, so this wasn’t sent. Take the quote out and send it again.'])
  const session = JSON.stringify((await s.records.get(s.me, 'agentSessions', 'ses-member'))?.data)
  assert.ok(!session.includes(SECRET) && !session.includes('Prices'))
})

test('when the page of a chat is closed to the person, their turn ends and the message after it does not start', async () => {
  const { s, desk, sendAs } = await shared()
  const doc = (visibility: string) => s.write('documents', 'doc-team', { title: 'Prices', body: [], owner: s.me, visibility, draft: false, access: [] })
  await doc('Workspace')
  const { run } = await sendAs('Go', { documentId: 'doc-team' })
  assert.ok(run)
  await s.poll(desk)
  assert.ok((await sendAs('One', { documentId: 'doc-team' })).waiting)
  s.platform.clock.advance(1000)
  await doc('Restricted')
  await s.poll(desk, { running: [run.id] })
  await s.drain()
  const { state, reason } = await s.run(run.id)
  assert.deepEqual([state, reason], ['stopped', 'source_closed'])
  const chat = await s.records.get(s.me, 'agentSessions', 'ses-member')
  assert.deepEqual((chat?.data as { line?: { state: string }[] } | undefined)?.line?.map(item => item.state), ['waiting'])
  await doc('Workspace')
  assert.ok((await sendAs('Second', { documentId: 'doc-team' })).waiting)
  await s.drain()
  assert.deepEqual((await turnsIn(s.platform.db, s.me, 'ses-member')).map(({ message }) => message), ['Go', 'One'])
})

test('words of a person who left while an earlier server handled it never start, and are erased', async () => {
  const { s, member, sendAs } = await shared()
  const { run } = await sendAs('Go')
  const { waiting } = await sendAs('For me only')
  assert.ok(run && waiting)
  await s.working()
  const mine = await s.waits('From the owner')
  assert.equal((await s.app.request(`/api/members/${member.accountId}`, { method: 'DELETE', headers: s.person.headers })).status, 200)
  await s.drain()
  await leftByEarlierServer(s.platform.db, waiting.id, 'For me only', run.id as RunId)
  await s.runs.line.begin({ order: 'none', owner: s.me, session: 'ses-member', after: run.id as RunId })
  assert.equal((await turnsIn(s.platform.db, s.me, 'ses-member')).length, 1)
  assert.ok((await s.kept()).includes('For me only'))
  await s.tidy()
  assert.ok(!(await s.kept()).includes('For me only'))
  assert.equal((await s.read(mine.id)).text, 'From the owner')
})
