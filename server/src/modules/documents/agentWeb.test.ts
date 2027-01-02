import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { testSignIn } from '../identity/index.ts'
import { membersFor } from '../identity/testing/members.ts'
import type { Mutation } from '../workspace/index.ts'
import { BODY, outsideSetup, p } from './testing/documents.ts'

const agent = { id: 'grant-1', name: 'Claude' }
const cases = JSON.parse(readFileSync(new URL('./testing/webCases.json', import.meta.url), 'utf8')) as { name: string; words: string | null; allowed: string; web: boolean }[]
const OWN = ['work', true]
const HELD = ['outside', false]
const ALLOWED = ['outside', true]

async function setup() {
  const s = await outsideSetup()
  const { clock } = s.platform
  const write = async (by: typeof agent | null, op: Mutation['op'], collection: string, id: string, data: object) => {
    const rev = op === 'patch' ? (await s.records.get<string>(s.accountId, collection, id))?.rev : undefined
    const [answer] = await s.records.mutate(s.accountId, 'browser', [{ mutationId: randomUUID(), op, collection, id, data, ...(rev && { baseRev: rev }) } as Mutation], by ? { agent: by } : {})
    return answer?.status === 'refused' ? answer.reason : answer?.status
  }
  const data = async (collection: string, id: string) => (await s.records.get<string>(s.accountId, collection, id))?.data ?? {}
  const project = async (id: string, more: object = {}) => assert.equal(await write(null, 'put', 'projects', id, { name: id, ...more }), 'applied')
  const sends = async (about: Parameters<typeof s.work>[0]) => {
    const { spec } = await s.work(about, {})
    return [spec.mode, spec.web]
  }
  const allow = async (address: string, allowed = true, browser = s.browser) => (await s.call(browser, 'POST', address, { requestId: randomUUID(), allowed, seen: 1_000 })).status
  const minute = () => clock.advance(60_000)
  return { ...s, clock, write, data, project, sends, allow, minute }
}
type Setup = Awaited<ReturnType<typeof setup>>

const PLACES: Record<string, { make: (s: Setup) => Promise<unknown>; address: string; about: Parameters<Setup['work']>[0] }> = {
  'an issue': { make: s => s.issue('ISS-1', { project: 'p-1' }), address: '/api/issues/ISS-1/web', about: { issueId: 'ISS-1' } },
  'a document': { make: s => s.newDocument(s.browser, 'doc-1', { title: 'Brief', body: BODY, project: 'p-1' }), address: '/api/documents/doc-1/web', about: { documentId: 'doc-1', projectId: 'p-1' } },
  'a chat': { make: s => s.sends({ sessionId: 'chat', projectId: 'p-1' }), address: '/api/runs/chats/chat/web', about: { sessionId: 'chat', projectId: 'p-1' } },
}

for (const [place, { make, address, about }] of Object.entries(PLACES)) for (const { name, words, allowed, web } of cases) test(`the web for ${place} of a project from outside, with ${name}`, async () => {
  const s = await setup()
  await s.project('p-1', { outside: true })
  await make(s)
  const says = async () => {
    s.minute()
    assert.equal(await s.write(agent, 'patch', 'projects', 'p-1', { summary: 'All of it' }), 'applied')
    s.minute()
  }
  if (words && words < allowed) await says()
  assert.equal(await s.allow(address), 200)
  if (words && words > allowed) await says()
  assert.deepEqual(await s.sends(about), web ? ALLOWED : HELD)
  if (web) return
  assert.equal(await s.allow(address), 200)
  assert.deepEqual(await s.sends(about), ALLOWED)
})

async function answeredBy(s: Setup, about: Parameters<Setup['work']>[0]) {
  const { id } = await s.runs.start(s.accountId, { startedBy: s.accountId, agent: 'claude', message: 'Plan', sessionId: 'chat', ...about })
  const asks = await s.runner.claim()
  assert.equal(asks.id, id)
  await s.runner.end(asks, { type: 'question', text: 'Which floor?' })
  s.minute()
  await s.runs.answer(s.accountId, id, { startedBy: s.accountId, text: 'The third', writtenBy: { by: 'connection', agent } })
  const goesOn = await s.runner.claim()
  await s.runner.finish(goesOn, {})
  s.minute()
  return { asks: [asks.mode, asks.web], goesOn: [goesOn.mode, goesOn.web], run: goesOn.id, prompt: goesOn.prompt }
}

for (const [place, { make, address, about }] of Object.entries(PLACES)) test(`the web for ${place} ends in a thread with an answer of a connected agent, and in the chats it is carried to, until the person allows it again`, async () => {
  const s = await setup()
  await s.project('p-1', { outside: true })
  await make(s)
  const thread = { ...about, sessionId: 'chat' }
  const other = { sessionId: 'other', projectId: 'p-1' }
  await s.sends(other)
  for (const one of [address, '/api/runs/chats/other/web']) assert.equal(await s.allow(one), 200)
  s.minute()
  const { asks, goesOn, run } = await answeredBy(s, thread)
  assert.deepEqual([asks, goesOn], [ALLOWED, HELD])
  for (const message of ['Go on', 'Go on again']) assert.deepEqual(await s.sends({ ...thread, message }), HELD)
  assert.deepEqual(await s.sends(other), ALLOWED)
  assert.deepEqual(await s.sends({ ...other, carries: [run] }), HELD)
  for (const one of [address, '/api/runs/chats/other/web']) assert.equal(await s.allow(one), 200)
  for (const one of [thread, other]) assert.deepEqual(await s.sends(one), ALLOWED)
})

test('an answer of a connected agent takes the web from a thread with only own text, where a chat gets it back from the person and an issue is not named for it', async () => {
  const s = await setup()
  await s.issue('OWN-1')
  await s.issue('MAIL', { outside: true })
  const chat = await answeredBy(s, {})
  assert.deepEqual([chat.asks, chat.goesOn], [OWN, HELD])
  assert.deepEqual(await s.sends({ sessionId: 'chat' }), HELD)
  assert.equal(await s.allow('/api/runs/chats/chat/web'), 200)
  assert.deepEqual(await s.sends({ sessionId: 'chat' }), ALLOWED)
  const own = await answeredBy(s, { sessionId: 'own', issueId: 'OWN-1' })
  assert.deepEqual([own.asks, own.goesOn], [OWN, HELD])
  assert.doesNotMatch(own.prompt, /you can allow it on/)
  assert.deepEqual(await s.sends({ sessionId: 'own', issueId: 'OWN-1' }), HELD)
  assert.match((await answeredBy(s, { sessionId: 'mail', issueId: 'MAIL' })).prompt, /you can allow it on MAIL/)
})

test('the last words of an agent are dated by the server, a move is not, and nobody sets, changes or removes the date', async () => {
  const s = await setup()
  const made: Record<string, object> = { issues: { title: 'Plan' }, documents: { title: 'Plan', body: BODY }, projects: { name: 'Plan' } }
  for (const [collection, data] of Object.entries(made)) {
    assert.equal(await s.write(null, 'put', collection, 'r-1', data), 'applied')
    s.minute()
    const words = collection === 'projects' ? { summary: 'New' } : { title: 'New' }
    assert.equal(await s.write(agent, 'patch', collection, 'r-1', words), 'applied')
    const at = s.clock.now().toISOString()
    s.minute()
    assert.equal(await s.write(agent, 'patch', collection, 'r-1', { starred: true }), 'applied')
    assert.equal((await s.data(collection, 'r-1'))['agentWords'], at, collection)
    for (const value of [null, true, s.clock.now().toISOString()]) assert.equal(await s.write(null, 'patch', collection, 'r-1', { agentWords: value }), 'server_owned', collection)
    assert.equal(await s.write(null, 'put', collection, 'r-2', { ...data, agentWords: at }), 'server_owned', collection)
    assert.equal(await s.write(null, 'delete', collection, 'r-1', {}), 'applied')
    assert.equal(await s.write(null, 'put', collection, 'r-1', { ...data, agentWords: '2020-01-01T00:00:00.000Z' }), 'applied')
    assert.equal((await s.data(collection, 'r-1'))['agentWords'], at, collection)
  }
})

test('words of an agent in the document of an issue, or in a document sent along, end an earlier permission there', async () => {
  const s = await setup()
  await s.newDocument(s.browser, 'doc-1', { title: 'Brief', body: BODY })
  await s.issue('ISS-1', { outside: true, document: 'doc-1' })
  await s.issue('ISS-2', { outside: true })
  for (const id of ['ISS-1', 'ISS-2']) assert.equal(await s.allow(`/api/issues/${id}/web`), 200)
  s.minute()
  await s.write(agent, 'patch', 'documents', 'doc-1', { body: [p('b1', 'Other words')] })
  assert.deepEqual(await s.sends({ issueId: 'ISS-1' }), HELD)
  assert.deepEqual(await s.sends({ issueId: 'ISS-2', sources: ['doc-1'] }), HELD)
  assert.deepEqual(await s.sends({ issueId: 'ISS-2' }), ALLOWED)
})

test('a permission in a chat covers what the chat carries then, and ends with the first thing from outside that comes later', async () => {
  const s = await setup()
  await s.project('p-1', { outside: true })
  await s.issue('MAIL', { outside: true })
  await s.issue('OWN')
  const chat = { sessionId: 'chat', projectId: 'p-1' }
  const address = '/api/runs/chats/chat/web'
  assert.deepEqual(await s.sends(chat), HELD)
  assert.equal((await s.data('agentSessions', 'chat'))['outside'], true)
  assert.equal(await s.allow(address), 200)
  assert.deepEqual(await s.sends({ ...chat, sources: ['OWN'] }), ALLOWED)
  assert.deepEqual(await s.sends({ ...chat, sources: ['MAIL'] }), HELD)
  assert.equal((await s.data('agentSessions', 'chat'))['web'], null)
  assert.deepEqual(await s.sends(chat), HELD)
  assert.equal(await s.allow(address), 200)
  assert.deepEqual(await s.sends(chat), ALLOWED)
  assert.equal(await s.allow(address, false), 200)
  assert.deepEqual(await s.sends(chat), HELD)
  const { id } = await s.files.put(s.accountId, { name: 'notes.txt', body: new TextEncoder().encode('Notes'), source: 'upload' })
  assert.equal(await s.allow(address), 200)
  const attached = { ...chat, inputs: [{ fileId: id, path: 'inputs/notes.txt' }] }
  assert.deepEqual(await s.sends(attached), HELD)
  assert.equal(await s.allow(address), 200)
  assert.deepEqual(await s.sends(attached), ALLOWED)
})

test('words that a start carries from other work end the permission of its chat, and the person can allow them there', async () => {
  const s = await setup()
  await s.issue('MAIL', { outside: true })
  const { run } = await s.work({ issueId: 'MAIL' }, {})
  const chat = { sessionId: 'chat' }
  assert.deepEqual(await s.sends(chat), OWN)
  assert.equal(await s.allow('/api/runs/chats/chat/web'), 409)
  assert.deepEqual(await s.sends({ ...chat, carries: [run.id] }), HELD)
  assert.equal(await s.allow('/api/runs/chats/chat/web'), 200)
  assert.deepEqual(await s.sends(chat), ALLOWED)
  const other = await s.work({ issueId: 'MAIL' }, {})
  assert.deepEqual(await s.sends({ ...chat, carries: [other.run.id] }), HELD)
})

test('a permission for a document does not follow it into another project from outside', async () => {
  const s = await setup()
  for (const id of ['p-1', 'p-2']) await s.project(id, { outside: true })
  await s.newDocument(s.browser, 'doc-1', { title: 'Brief', body: BODY, project: 'p-1' })
  assert.equal(await s.allow('/api/documents/doc-1/web'), 200)
  assert.deepEqual(await s.sends({ documentId: 'doc-1', projectId: 'p-1' }), ALLOWED)
  assert.equal(await s.write(null, 'patch', 'documents', 'doc-1', { project: 'p-2' }), 'applied')
  assert.deepEqual(await s.sends({ documentId: 'doc-1', projectId: 'p-2' }), HELD)
})

test('waiting work loses the web when an agent writes before a computer takes it', async () => {
  const s = await setup()
  await s.project('p-1', { outside: true })
  const chat = { sessionId: 'chat', projectId: 'p-1' }
  await s.sends(chat)
  assert.equal(await s.allow('/api/runs/chats/chat/web'), 200)
  const waiting = await s.runs.start(s.accountId, { startedBy: s.accountId, agent: 'claude', message: 'Go on', ...chat })
  assert.equal(waiting.web, true)
  s.minute()
  await s.write(agent, 'patch', 'projects', 'p-1', { summary: 'All of it' })
  assert.deepEqual(await s.runner.poll(), [])
  const spec = await s.runner.claim()
  assert.deepEqual([spec.id, spec.mode, spec.web], [waiting.id, ...HELD])
})

test('only the person who started a chat allows the web there, and not for work that an issue decides', async () => {
  const s = await setup()
  await s.nameWorkspace()
  await s.project('p-1', { outside: true })
  await s.sends({ sessionId: 'chat', projectId: 'p-1' })
  await s.issue('MAIL', { outside: true })
  await s.sends({ sessionId: 'mail', issueId: 'MAIL' })
  const members = membersFor(s.platform.db, s.accountId)
  await members.allowSeveral()
  const other = await testSignIn(s.app, s.platform)
  await members.join(other.accountId, 'Member')
  assert.equal(await s.allow('/api/runs/chats/chat/web', true, { ...other, headers: { ...other.headers, 'x-legan-workspace': s.accountId } }), 404)
  assert.equal(await s.allow('/api/runs/chats/nothing/web'), 404)
  assert.equal(await s.allow('/api/runs/chats/mail/web'), 409)
  assert.equal(await s.write(null, 'patch', 'agentSessions', 'chat', { web: { by: s.accountId, at: '2027-01-15' } }), 'server_owned')
  assert.equal(await s.write(null, 'patch', 'agentSessions', 'chat', { outside: null }), 'server_owned')
  assert.equal((await s.data('agentSessions', 'chat'))['web'], undefined)
})

for (const way of ['quote', 'takeover', 'work'] as const) test(`${way} counts later words of an agent in the source project when the computer takes the turn`, async () => {
  const s = await setup()
  await s.project('origin')
  const { run } = await s.work({ projectId: 'origin' }, {})
  const chat = { sessionId: 'receiving' }
  const via = way === 'quote' ? { quote: [{ run: run.id, document: null }], message: 'Read\n\n> **Words**' }
    : way === 'work' ? { writtenBy: { by: 'agent' as const, run: run.id } } : { carries: [run.id] }
  await s.issue('MAIL', { outside: true })
  assert.deepEqual(await s.sends({ ...chat, ...via, sources: ['MAIL'] }), HELD)
  assert.equal(await s.allow('/api/runs/chats/receiving/web'), 200)
  const waiting = await s.runs.start(s.accountId, { startedBy: s.accountId, agent: 'claude', message: 'Continue', ...chat })
  assert.equal(waiting.web, true)
  s.minute()
  assert.equal(await s.write(agent, 'patch', 'projects', 'origin', { summary: 'New words' }), 'applied')
  assert.deepEqual(await s.runner.poll(), [])
  const spec = await s.runner.claim()
  assert.deepEqual([spec.id, spec.mode, spec.web], [waiting.id, ...HELD])
  await s.runner.finish(spec, {})
  assert.deepEqual(await s.sends(chat), HELD)
})

test('a file copied from a document keeps the date of its agent words in the chat decision', async () => {
  const s = await setup()
  await s.newDocument(s.browser, 'brief', { title: 'Brief', body: BODY })
  const file = await s.files.put(s.accountId, { name: 'brief.md', body: new TextEncoder().encode('Brief'), source: 'export' })
  await s.issue('MAIL', { outside: true })
  const chat = { sessionId: 'files' }
  assert.deepEqual(await s.sends({ ...chat, sources: ['MAIL'], inputs: [{ fileId: file.id, path: 'inputs/brief.md', document: 'brief' }] }), HELD)
  assert.equal(await s.allow('/api/runs/chats/files/web'), 200)
  s.minute()
  assert.equal(await s.write(agent, 'patch', 'documents', 'brief', { title: 'Changed' }), 'applied')
  assert.deepEqual(await s.sends(chat), HELD)
})

for (const again of [false, true]) test(`an agent edit during the ${again ? 'second' : 'first'} handoff ends the web permission before work starts`, async t => {
  const s = await setup()
  await s.project('plan', { outside: true })
  const chat = { sessionId: 'handoff', projectId: 'plan' }
  await s.sends(chat)
  assert.equal(await s.allow('/api/runs/chats/handoff/web'), 200)
  const waiting = await s.runs.start(s.accountId, { startedBy: s.accountId, agent: 'claude', message: 'Read', ...chat })
  assert.equal(waiting.web, true)
  if (again) {
    assert.equal((await s.runner.claim()).web, true)
    s.clock.advance(20_000)
  }
  let edited = false
  const { list } = s.records
  t.mock.method(s.records, 'list', async (...args: Parameters<typeof list>) => {
    const result = await list(...args)
    if (!edited && args[1] === 'projects' && args[2]?.fields?.includes('agentWords')) {
      edited = true
      s.minute()
      assert.equal(await s.write(agent, 'patch', 'projects', 'plan', { summary: 'Edited' }), 'applied')
    }
    return result
  })
  assert.deepEqual(await s.runner.poll(), [])
  assert.ok(edited)
  assert.deepEqual(await s.runner.poll(), [])
  const spec = await s.runner.claim()
  assert.deepEqual([spec.id, spec.mode, spec.web], [waiting.id, ...HELD])
})
