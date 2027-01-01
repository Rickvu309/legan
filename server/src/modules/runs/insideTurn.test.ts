import assert from 'node:assert/strict'
import { test } from 'node:test'
import { membersFor } from '../identity/testing/members.ts'
import { testSignIn } from '../identity/index.ts'
import type { RunId } from '../../platform/index.ts'
import { mayTakeMessages } from './insideTurn.ts'
import { setup } from './testing/setup.ts'
import { writeInside } from './testing/turns.ts'

const PLAIN = { work: null, factory: null, turn: null, ask: null, tool: null, mode: 'work', agreed: null, agent: 'claude' } as const
const takes = (more: object = {}, from: string | null = null, agents: { id: string; takesMessages?: true }[] = [{ id: 'claude', takesMessages: true }]) => mayTakeMessages({ ...PLAIN, ...more } as Parameters<typeof mayTakeMessages>[0], agents, from)
test('only the plain work of a person in a chat takes messages, with an agent whose runner says so', () => {
  assert.deepEqual([takes(), takes({ mode: 'outside' })], [true, true])
  const others = [{ work: {} }, { factory: { record: null } }, { turn: {} }, { ask: 'fork' }, { tool: { id: 'deck' } }, { mode: 'chat' }, { agreed: 'own' }, { agent: 'codex' }]
  assert.deepEqual(others.map(more => takes(more)), others.map(() => false))
  assert.deepEqual([takes({}, 'a@example.com'), takes({}, null, [{ id: 'claude' }]), takes({}, null, [])], [false, false, false])
})

test('the search finds the words of a message from the moment it was read, in work that goes on, in lost work, and not when the end says otherwise', async () => {
  const jobs: Array<() => unknown> = []
  const s = await setup({ messagesNow: true, every: (_ms, job) => void jobs.push(job) })
  const { accountId: me } = await testSignIn(s.app, s.platform)
  const { token } = await s.pair(me)
  s.runs.search.openFor('all')
  const begin = async (message: string) => {
    await s.start(me, { sessionId: 'ses-1', message })
    s.platform.clock.advance(1000)
    const [spec] = await s.claim(token)
    assert.ok(spec)
    return spec
  }
  const tells = async (spec: { id: string; leaseToken: string }, ...events: object[]) => assert.equal((await s.report(token, spec.id, spec.leaseToken, events)).status, 200)
  const found = async (...words: string[]) => {
    await s.runs.sweep()
    await jobs.at(-1)!()
    return Promise.all(words.map(async word => (await s.runs.search.look({ workspace: me, person: me }, word, null, 10)).length))
  }
  const spec = await begin('Write the offer')
  await tells(spec, { seq: 1, type: 'started', opens: true })
  const inside = (message: string, state = 'handed') => writeInside(s.platform.db, spec.id, message, { state })
  const [going, lost, late, other] = [await inside('Zebraquill'), await inside('Marmalade', 'unclear'), await inside('Periwinkle', 'unclear'), await inside('Saffron')]
  assert.deepEqual(await found('offer', 'zebraquill'), [1, 0])
  await tells(spec, { seq: 2, type: 'message', id: going, state: 'read' }, { seq: 3, type: 'message', id: other, state: 'read' })
  assert.deepEqual(await found('zebraquill', 'saffron', 'marmalade'), [1, 1, 0])
  s.platform.clock.advance(61_000)
  await s.runs.sweep()
  await tells(await begin('Go on'), { seq: 1, type: 'started' }, { seq: 2, type: 'done', text: 'Written.' })
  await tells(spec, { seq: 4, type: 'message', id: lost, state: 'read' })
  assert.deepEqual(await found('marmalade', 'periwinkle'), [1, 0])
  await tells(spec, { seq: 5, type: 'done', text: 'Late.', messages: { read: [going, lost, late], unread: [other], unclear: [] } })
  assert.deepEqual(await found('zebraquill', 'marmalade', 'periwinkle', 'saffron'), [1, 1, 1, 0])
})

test('a colleague who tries the work of an issue again begins with nothing the first person wrote, neither at the start nor inside', async () => {
  const s = await setup()
  const person = await testSignIn(s.app, s.platform)
  const me = person.accountId
  const { token } = await s.pair(me)
  assert.equal((await s.request('POST', '/api/auth/workspace', { headers: person.headers, body: { name: 'Studio' } })).status, 201)
  const other = await testSignIn(s.app, s.platform)
  const members = membersFor(s.platform.db, me)
  await members.allowSeveral()
  await members.join(other.accountId, 'Member')
  const theirs = await s.pair(me, 'Their laptop', 'Ubuntu 24.04', other.accountId)
  await s.records.mutate<string>(me, 'browser', [{ mutationId: 'issue', collection: 'issues', id: 'LEG-1', op: 'put', data: { title: 'Check the invoices', team: null, project: null } }])
  await s.start(me, { sessionId: 'ses-1', message: 'Write the offer', issueId: 'LEG-1' })
  const [spec] = await s.claim(token)
  await writeInside(s.platform.db, spec!.id, 'In euros')
  assert.equal((await s.report(token, spec!.id, spec!.leaseToken, [{ seq: 1, type: 'started' }, { seq: 2, type: 'failed', error: 'It broke.' }])).status, 200)
  await s.runs.rerun(me, spec!.id as RunId, { requestId: 'theirs', startedBy: other.accountId })
  s.platform.clock.advance(1000)
  const [again] = [...await s.claim(theirs.token), ...await s.claim(token)]
  assert.match(again!.prompt, /Check the invoices/)
  assert.doesNotMatch(again!.prompt, /Write the offer|In euros/)
})
