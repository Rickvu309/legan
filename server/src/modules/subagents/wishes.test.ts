import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { SubagentsChat, SubagentsWishAnswer } from '../../../../shared/index.ts'
import type { AccountId, RunId } from '../../platform/index.ts'
import { testSignIn } from '../identity/index.ts'
import { markOutside } from '../runs/testing/turns.ts'
import { createAskFiles } from './askFiles.ts'
import { MOST_OPEN } from './limits.ts'
import { createStore, requestOf } from './store.ts'
import { bench, turn, type Bench } from './testing/bench.ts'
import { createWishes, WishRefused, type NewWish, type SendWish } from './wishes.ts'

const PRIVATE = 'Which price did we choose?'

async function two(given?: SendWish) {
  const s: Bench = await bench()
  const send: SendWish = given ?? (async (_wish, { still, also }) => {
    await s.platform.db.tx(async tx => {
      await still(tx)
      await also(tx)
    })
  })
  await s.settings({}, { otherChats: 'ask' })
  const other = await s.main({ message: 'The prices' })
  await s.done(other)
  const spec = await s.main()
  const [main, asked] = [(await s.run(spec.id)).sessionId, (await s.run(other.id)).sessionId]
  const store = createStore(s.platform)
  const server = (how: SendWish = send) => createWishes({ platform: s.platform, store, records: s.records, runs: s.runs, askFiles: createAskFiles({ platform: s.platform, files: s.files, records: s.records }), send: how, changed: async () => {}, lookLater: async () => {} })
  const wishes = server()
  const wish = (more: Partial<NewWish> = {}): NewWish => ({ accountId: s.me, person: s.me, main, asked, kind: 'ask', message: PRIVATE, run: spec.id as RunId, request: spec.id as RunId, agent: 'claude', ...more })
  const open = (more: Partial<NewWish> = {}) => s.platform.db.tx(tx => wishes.open(tx, wish(more)))
  const opened = async (more: Partial<NewWish> = {}) => {
    const found = await open(more)
    assert.ok(found.is === 'open', found.is)
    return found.id
  }
  const reader = { workspace: s.me, person: s.me }
  const sign = async () => (await s.records.get(s.me, 'agentSessions', main))?.data?.['wishes']
  const rows = async () => (await s.platform.db.query<{ state: string; reason: string | null; message: string }>('select state, reason, message from subagents_wishes order by n')).rows
  const at = (path = '') => `/api/subagents/chats/${main}${path}`
  const press = async (id: string, answer: 'yes' | 'no', headers: Record<string, string> = s.person.headers) => {
    const res = await s.app.request(at(`/wishes/${id}/${answer}`), { method: 'POST', headers })
    return res.status === 200 ? await res.json() as SubagentsWishAnswer : res.status
  }
  const read = async (headers: Record<string, string> = s.person.headers) => {
    const res = await s.app.request(at(), { headers })
    return res.status === 200 ? await res.json() as SubagentsChat : res.status
  }
  const write = async (message = 'And now?') => s.runs.start(s.me, { sessionId: main, requestId: `next-${message}`, message, startedBy: s.me })
  return { s, spec, main, asked, wishes, server, wish, open, opened, reader, sign, rows, press, read, write }
}

test('the page reads an open wish of a chat without sub-agents, and the chat has a sign without any words', async () => {
  const t = await two()
  assert.equal(await t.read(), 404)
  const id = await t.opened()
  assert.deepEqual(await t.read(), { wishes: [{ id, chat: t.asked, kind: 'ask', text: PRIVATE, outside: false, agent: 'claude', at: t.s.platform.clock.now().toISOString() }] })
  assert.deepEqual(await t.sign(), [id])
  await markOutside(t.s.platform.db, t.spec.id, true)
  const seen = await t.read()
  assert.ok(typeof seen === 'object' && 'wishes' in seen)
  assert.equal(seen.wishes?.[0]?.outside, true)
  assert.deepEqual(await t.press(id, 'no'), { state: 'no' })
  assert.deepEqual([await t.read(), await t.sign()], [404, []])
})

test('beside sub-agents the answer holds both', async () => {
  const t = await two()
  await t.s.started(t.spec.id)
  const id = await t.opened()
  const seen = await t.read()
  assert.ok(typeof seen === 'object' && 'main' in seen && seen.main)
  assert.deepEqual([seen.main.subagents.length, seen.wishes?.map(one => one.id)], [1, [id]])
})

test('a yes to reading and a no can be pressed twice, and the words are gone after the answer', async () => {
  const t = await two()
  const id = await t.opened({ kind: 'read', message: 'x' })
  assert.deepEqual([await t.press(id, 'yes'), await t.press(id, 'yes')], [{ state: 'sent' }, { state: 'sent' }])
  assert.deepEqual(await t.press(id, 'no'), { state: 'sent', refused: { reason: 'already_sent', text: 'You already sent this.' } })
  const next = await t.opened({ request: 'run_NEXT' as RunId })
  assert.deepEqual([await t.press(next, 'no'), await t.press(next, 'no')], [{ state: 'no' }, { state: 'no' }])
  assert.equal((await t.press(next, 'yes') as SubagentsWishAnswer).refused?.reason, 'already_no')
  assert.deepEqual((await t.rows()).map(row => row.message), ['', ''])
})

test('nobody but the person who started the chat reads or answers, and the key of a run opens nothing', async () => {
  const t = await two()
  const id = await t.opened()
  const other = await testSignIn(t.s.app, t.s.platform)
  const key = { authorization: `Bearer ${t.spec.tools?.token ?? t.s.desk.token}`, 'content-type': 'application/json' }
  assert.deepEqual([await t.read(other.headers), await t.press(id, 'yes', other.headers), await t.press(id, 'no', other.headers)], [404, 404, 404])
  assert.deepEqual([await t.press(id, 'yes', {}), await t.press(id, 'yes', key), await t.press(id, 'no', key)], [401, 401, 401])
  assert.equal(await t.wishes.yes({ workspace: t.s.me, person: other.accountId }, t.main, id), null)
  assert.equal(await t.wishes.yes(t.reader, t.asked, id), null)
  assert.equal(await t.press('wish_NONE', 'yes'), 404)
  assert.deepEqual((await t.rows()).map(row => row.state), ['open'])
})

test('the page cannot change the record’s sign, and undoing a deletion brings no old one back', async () => {
  const t = await two()
  await t.opened()
  const change = (op: 'patch' | 'put' | 'delete', data?: Record<string, unknown>) => t.s.records.mutate(t.s.me, 'browser', [{ mutationId: `page-${op}-${Object.keys(data ?? {}).length}`, collection: 'agentSessions', id: t.main, op, ...(data && { data }) } as never])
  assert.equal((await change('patch', { wishes: [] }))[0]?.status, 'refused')
  const before = (await t.s.records.get(t.s.me, 'agentSessions', t.main))!.data as Record<string, unknown>
  await change('delete')
  await t.s.drain()
  assert.deepEqual(await t.rows(), [])
  assert.equal((await change('put', before))[0]?.status, 'applied')
  assert.deepEqual(await t.sign(), [])
})

test('one yes covers less and the same to that chat, never more, and only for this request of the person', async () => {
  const t = await two()
  const id = await t.opened()
  assert.deepEqual(await t.open(), { is: 'open', id }, 'the same message is the same wish')
  assert.deepEqual(await t.open({ message: 'Another one' }), { is: 'another_open' })
  assert.deepEqual(await t.wishes.yes(t.reader, t.main, id), { state: 'sent' })
  assert.deepEqual([(await t.open({ message: 'More' })).is, (await t.open({ kind: 'read' })).is], ['allowed', 'allowed'])
  assert.equal((await t.open({ kind: 'work' })).is, 'open')
  assert.equal((await t.open({ request: 'run_NEXT' as RunId, asked: t.asked, kind: 'work', message: 'x' })).is, 'another_open')
})

test('a no counts for this request, and a new message of the person opens the way again', async () => {
  const t = await two()
  await t.wishes.no(t.reader, t.main, await t.opened())
  for (const kind of ['read', 'ask', 'work'] as const) assert.deepEqual(await t.open({ kind }), { is: 'no' })
  await t.s.done(t.spec)
  const next = await t.write()
  assert.equal((await t.open({ run: next.id, request: next.id })).is, 'open')
})

test('an answer counts for the request that is the newest when the person presses', async () => {
  const t = await two()
  const id = await t.opened()
  await t.s.done(t.spec)
  const next = await t.write()
  await t.wishes.yes(t.reader, t.main, id)
  assert.equal((await t.open({ run: next.id, request: requestOf({ runId: next.id, requestId: null }) })).is, 'allowed')
  assert.equal((await t.open()).is, 'open')
})

test('a chat has a few open wishes at most', async () => {
  const t = await two()
  for (let i = 0; i < MOST_OPEN; i++) assert.equal((await t.open({ asked: `chat-${i}` })).is, 'open')
  assert.deepEqual(await t.open(), { is: 'full' })
})

const MEANWHILE: { name: string; reason: string; act(t: Awaited<ReturnType<typeof two>>): Promise<unknown> }[] = [
  { name: 'the turn was stopped', reason: 'stopped', act: t => t.s.runs.stop(t.s.me, t.spec.id as RunId) },
  { name: 'the asked chat was deleted', reason: 'chat_gone', act: t => t.s.write('agentSessions', t.asked, null) },
  { name: 'only named chats', reason: 'only_named', act: t => t.s.settings({}, { otherChats: 'named' }) },
  { name: 'turned off for the workspace', reason: 'off', act: async t => turn(t.s.platform, 'off') },
]
for (const { name, reason, act } of MEANWHILE) test(`all is read again at the yes: ${name}`, async () => {
  let sent = 0
  const t = await two(async (_wish, { still }) => { await db().tx(still); sent++ })
  const db = () => t.s.platform.db
  const id = await t.opened()
  await act(t)
  const said = await t.wishes.yes(t.reader, t.main, id)
  assert.deepEqual([said?.state, said?.refused?.reason, sent], ['gone', reason, 0])
  assert.deepEqual(await t.rows(), [{ state: 'gone', reason, message: '' }])
  assert.deepEqual(await t.sign(), [])
})

test('text of a document that the person may no longer open is neither shown nor sent', async () => {
  const t = await two()
  const id = await t.opened()
  const closing = createWishes({ platform: t.s.platform, store: createStore(t.s.platform), records: t.s.records, runs: { ...t.s.runs, closedRuns: async (_account, runs) => new Set(runs) }, askFiles: createAskFiles({ platform: t.s.platform, files: t.s.files, records: t.s.records }), send: async (_wish, { still }) => { await t.s.platform.db.tx(still) }, changed: async () => {}, lookLater: async () => {} })
  assert.deepEqual((await closing.shown(t.reader, t.main)).map(one => one.text), [null])
  assert.equal((await closing.yes(t.reader, t.main, id))?.refused?.reason, 'closed')
})

test('a stop of the turn and a deletion of either chat close what is open', async () => {
  const t = await two()
  await t.opened()
  await t.s.runs.stop(t.s.me, t.spec.id as RunId)
  await t.s.drain()
  assert.deepEqual([(await t.rows()).map(row => row.reason), await t.sign()], [['stopped'], []])
  await t.opened({ request: 'run_NEXT' as RunId, message: 'Second' })
  await t.s.write('agentSessions', t.asked, null)
  await t.s.drain()
  assert.deepEqual([(await t.rows()).map(row => row.reason), await t.sign()], [['stopped', 'chat_gone'], []])
  await t.s.write('agentSessions', t.main, null)
  await t.s.drain()
  assert.deepEqual(await t.rows(), [])
})

test('a refusal that may pass leaves it open, with its words', async () => {
  const t = await two(async () => { throw new WishRefused({ reason: 'busy', text: 'Not now.' }, { stays: true }) })
  const id = await t.opened()
  assert.deepEqual(await t.wishes.yes(t.reader, t.main, id), { state: 'open', refused: { reason: 'busy', text: 'Not now.' } })
  assert.deepEqual(await t.rows(), [{ state: 'open', reason: null, message: PRIVATE }])
  assert.deepEqual(await t.sign(), [id])
})

test('an error while sending leaves it open', async () => {
  const t = await two(async (_wish, { still, also }) => { await t.s.platform.db.tx(async tx => { await still(tx); await also(tx); throw new Error('The server stops here.') }) })
  const id = await t.opened()
  await assert.rejects(t.wishes.yes(t.reader, t.main, id), /stops here/)
  assert.deepEqual([(await t.rows()).map(row => row.state), await t.sign()], [['open'], [id]])
})

function racing(t: Awaited<ReturnType<typeof two>>) {
  const { promise: both, resolve } = Promise.withResolvers<void>()
  let [here, sent] = [0, 0]
  const server = () => t.server(async (_wish, { still, also }) => {
    if (++here === 2) resolve()
    await both
    await t.s.platform.db.tx(async tx => {
      await still(tx)
      await also(tx)
      sent++
    })
  })
  return { one: server(), other: server(), sent: () => sent, begun: async () => { here++; resolve() } }
}

test('two servers get a yes at once and send once', async () => {
  const t = await two()
  const id = await t.opened()
  const race = racing(t)
  assert.deepEqual(await Promise.all([race.one, race.other].map(server => server.yes(t.reader, t.main, id))), [{ state: 'sent' }, { state: 'sent' }])
  assert.equal(race.sent(), 1)
})

for (const [name, act, state] of [
  ['a no', (t: Awaited<ReturnType<typeof two>>, id: string) => t.server().no(t.reader, t.main, id), 'no'],
  ['a stop', (t: Awaited<ReturnType<typeof two>>) => t.server().stopped(t.s.me as AccountId, t.main), 'gone'],
  ['a deletion', async (t: Awaited<ReturnType<typeof two>>) => {
    await t.s.write('agentSessions', t.asked, null)
    await t.server().removed(t.s.me as AccountId, t.asked)
  }, 'gone'],
] as const) test(`${name} on another server that comes before the message goes out wins, and nothing is sent`, async () => {
  const t = await two()
  const id = await t.opened()
  const race = racing(t)
  const yes = race.one.yes(t.reader, t.main, id)
  await act(t, id)
  await race.begun()
  assert.equal((await yes)?.state, state)
  assert.equal(race.sent(), 0)
})

for (const restored of ['the chat that asks', 'the other chat'] as const) test(`${restored} is deleted and comes back before the deletion is handled: the request still waits for the person and is shown`, async () => {
  const t = await two()
  const id = await t.opened()
  const session = restored === 'the other chat' ? t.asked : t.main
  const { title } = (await t.s.records.get(t.s.me, 'agentSessions', session))!.data!
  await t.s.write('agentSessions', session, null)
  await t.s.write('agentSessions', session, { title })
  await t.s.drain()
  assert.deepEqual(await t.sign(), [id])
  assert.deepEqual((await t.rows()).map(({ state }) => state), ['open'])
})
