import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { RunId } from '../../platform/index.ts'
import { testSignIn } from '../identity/index.ts'
import { membersFor } from '../identity/testing/members.ts'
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
  const post = (path: string, body?: object) => s.request<{ run?: { id: string }; waiting?: { id: string; state: string }; text?: string }>(path, body, s, headers)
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
