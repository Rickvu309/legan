import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import type { Mutation } from '../workspace/index.ts'
import { BODY, outsideSetup, p } from './testing/documents.ts'

const agent = { id: 'grant-1', name: 'Claude' }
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

for (const [place, { make, address, about }] of Object.entries(PLACES)) test(`probe: a later result of a thread with an answer, carried on from chat to chat, brings no web, for ${place}`, async () => {
  const s = await setup()
  await s.project('p-1', { outside: true })
  await make(s)
  const web = (chat: string) => `/api/runs/chats/${chat}/web`
  const at = (sessionId: string) => ({ sessionId, projectId: 'p-1' })
  for (const chat of ['second', 'third']) await s.sends(at(chat))
  for (const one of [address, web('second'), web('third')]) assert.equal(await s.allow(one), 200)
  s.minute()
  const thread = { ...about, sessionId: 'chat' }
  assert.deepEqual((await answeredBy(s, thread)).goesOn, HELD)
  const later = await s.work({ ...thread, message: 'Go on' }, {})
  assert.deepEqual([later.spec.mode, later.spec.web], HELD)
  const second = await s.work({ ...at('second'), carries: [later.spec.id] }, {})
  assert.deepEqual([second.spec.mode, second.spec.web], HELD)
  assert.deepEqual(await s.sends({ ...at('second'), message: 'And then' }), HELD)
  assert.deepEqual(await s.sends(at('third')), ALLOWED, 'control')
  assert.deepEqual(await s.sends({ ...at('third'), carries: [second.spec.id] }), HELD)
  assert.deepEqual(await s.sends({ sessionId: 'own', carries: [second.spec.id] }), HELD)
  const again = await s.runs.rerun(s.accountId, later.spec.id, { startedBy: s.accountId })
  assert.deepEqual([again.mode, again.web], HELD)
})
