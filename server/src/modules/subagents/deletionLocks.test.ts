import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AgentSession } from '../../../../shared/index.ts'
import type { RunId } from '../../platform/index.ts'
import { CHANGES_LINE, HOLDS_WORKSPACE, signInOf } from '../runs/testing/turns.ts'
import { send } from './testing/asks.ts'
import { heard, nowScene, type NowScene } from './testing/nowToSub.ts'
import { beside, deadlocksIn, meetAtWrite, settle, type Other } from './testing/sideBySide.ts'
import { calm } from './testing/work.ts'

type Act = { chat: 'sub' | 'main'; ready?: (c: NowScene) => Promise<unknown>; does: (c: NowScene, by: Other) => Promise<number> }

const writes = async (c: NowScene, message: string, more: object = {}, is: string | null = 'handed', by: Pick<Other, 'app'> = c.s) => {
  const res = await by.app.request('/api/runs', { method: 'POST', headers: c.s.person.headers, body: JSON.stringify({ sessionId: c.session, requestId: message.replaceAll(' ', '-'), message, waits: true, now: true, ...more }) })
  const { waiting } = await res.json() as { waiting?: { id: string; state: string } }
  assert.ok(waiting)
  if (is) assert.equal(waiting.state, is)
  return waiting.id
}
const shownLine = async (c: NowScene) => ((await c.s.records.get(c.s.me, 'agentSessions', c.session))!.data as unknown as AgentSession).line!
const confirms = async (c: NowScene) => c.reports(c.spec, { type: 'message', id: (await c.ids())[0], state: 'taken' })
const ends = (chat: Act['chat'], event: object): Act => ({ chat, does: async (c, by) => (await c.tell(chat === 'sub' ? c.spec : c.main, [{ ...event, ...heard() }], by)).status })

const SILENT_MS = 120_000
const AGAIN_MS = 21_000
const sweeps = async (_: NowScene, by: Other) => by.runs.sweep().then(() => 200)
const polls = async (c: NowScene, by: Other) => c.polls([], by).then(() => 200)
const removes = async (c: NowScene, by: Other) => (await by.app.request(`/api/machines/${c.s.desk.machineId}`, { method: 'DELETE', headers: c.s.person.headers })).status

const says = (state: string): Act => ({
  chat: 'main',
  ready: async c => {
    await writes(c, 'Now this')
    assert.deepEqual(await c.gets(c.main), ['Now this'])
  },
  does: async (c, by) => (await c.tell(c.main, [{ type: 'message', id: (await shownLine(c))[0]!.id, state }], by)).status,
})
const queued = async (c: NowScene) => {
  await c.s.done(c.main)
  c.alive.delete(c.main.id)
  await calm(c.s)
  const { id } = await c.write('And now?')
  await writes(c, 'Now this', {}, 'waiting')
  assert.deepEqual((await shownLine(c)).map(({ notNow }) => notNow), ['agent'])
  return id
}

const ACTS: Record<string, Act> = {
  'its computer says that a message was read': says('read'),
  'its computer says that a message came too late': says('late'),
  'its computer begins a turn that takes no messages after all': {
    chat: 'main',
    ready: async c => {
      await confirms(c)
      const next = await c.nextTurn()
      await writes(c, 'Now this')
      assert.deepEqual(await c.gets(next), ['Now this'])
    },
    does: async (c, by) => (await c.tell(await c.works((await c.turns()).at(-1)!.id), [{ type: 'started', sessionId: 'agent-next' }], by)).status,
  },
  'its computer gets a turn for the first time': {
    chat: 'main',
    ready: queued,
    does: polls,
  },
  'the sub-agent is done': ends('sub', { type: 'done', text: 'So.' }),
  'the sub-agent asks': ends('sub', { type: 'question', text: 'Which one?' }),
  'the sub-agent fails': ends('sub', { type: 'failed', error: 'x' }),
  'the main turn is done': ends('main', { type: 'done', text: 'So.' }),
  'the main turn was stopped by its computer': ends('main', { type: 'stopped' }),
  'its computer is removed': { chat: 'main', does: removes },
  'its AI account ends': { chat: 'main', does: async (c, by) => {
    const account = await signInOf(c.s.platform.db, c.main.id as RunId)
    await by.platform.db.tx(tx => by.platform.outbox.add(tx, 'machines.account.ended', 'ended', { account, accountId: c.s.me, machine: c.s.desk.machineId, state: 'signed_out', at: c.s.platform.clock.now().toISOString() }))
    await by.platform.outbox.drain()
    return 200
  } },
  'its message ends because the person lost Factory': {
    chat: 'main',
    ready: async c => {
      const id = await writes(c, 'Now this')
      await c.s.platform.db.tx(tx => c.s.platform.outbox.add(tx, 'runs.factory_access_lost', 'lost', { accountId: c.s.me, runs: [], messages: [id] }))
    },
    does: async (_, by) => by.platform.outbox.drain().then(() => 200),
  },
  'the main agent stops it': { chat: 'sub', does: async (c, by) => {
    const { isError } = await send({ ...c.s, call: (path, token, body) => by.app.request(path, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify(body) }) }, c.main, 'stop_subagent', { chat: 'A1' }).told()
    return isError ? 500 : 200
  } },
  'its silent computer loses a turn that never began': {
    chat: 'main',
    ready: async c => {
      await confirms(c)
      const next = await c.nextTurn()
      await writes(c, 'Now this')
      assert.deepEqual(await c.gets(next), ['Now this'])
      c.s.platform.clock.advance(SILENT_MS)
    },
    does: sweeps,
  },
  'its lost computer is removed': {
    chat: 'main',
    ready: async c => {
      await writes(c, 'Now this')
      c.s.platform.clock.advance(SILENT_MS)
      await c.s.runs.sweep()
    },
    does: removes,
  },
  'its computer gets the turn a second time': {
    chat: 'main',
    ready: async c => {
      const next = await c.nextTurn()
      c.alive.delete(next.id)
      await writes(c, 'With the other AI', { pick: { agent: 'codex', chosen: true } }, 'waiting')
      c.s.platform.clock.advance(AGAIN_MS)
    },
    does: polls,
  },
  'its computer hears that a taken message left, and gets other work': {
    chat: 'main',
    ready: async c => {
      const id = await writes(c, 'Now this')
      assert.deepEqual(await c.gets(c.main), ['Now this'])
      await c.reports(c.main, { type: 'message', id, state: 'taken' })
      await c.s.app.request(`/api/runs/waiting/${id}/remove`, { method: 'POST', headers: c.s.person.headers, body: '{}' })
      await c.s.runs.start(c.s.me, { sessionId: 'ses-else0000', requestId: 'else', message: 'Other work', startedBy: c.s.me })
    },
    does: polls,
  },
}

for (const [what, { chat, ready, does }] of Object.entries(ACTS)) for (const first of ['the deletion', 'the other'] as const) test(`a chat with a message in its running turn is deleted while ${what}, and both go through when ${first} comes first`, async t => {
  const c = await nowScene()
  const other = await beside(c.s)
  other.platform.config.messagesNow = true
  t.after(() => other.platform.close())
  await c.says('In euros')
  await c.gets(c.spec)
  await (ready ? ready(c) : writes(c, 'Now this'))
  const locks = deadlocksIn(c.s, other)
  const deletes = async (by: Other) => (await by.records.mutate(c.s.me, 'browser', [{ mutationId: 'gone', collection: 'agentSessions', id: chat === 'sub' ? c.sub.session : c.session, op: 'delete' }]))[0]?.status
  const [status, deleted] = first === 'the other'
    ? await meetAtWrite(c.s, CHANGES_LINE, () => does(c, c.s), () => deletes(other), { changes: true })
    : (await meetAtWrite(c.s, HOLDS_WORKSPACE, () => deletes(c.s), () => does(c, other))).toReversed()
  await settle(c.s, other)
  const left = (await c.states()).filter(state => state.startsWith('handed') || state.startsWith('waiting') || state.startsWith('own_waiting'))
  assert.deepEqual([locks, status === 204 ? 200 : status, deleted], [[], 200, 'applied'])
  assert.equal(left.length, chat === 'sub' ? 1 : 0, (await c.states()).join())
})

type Beside = { does: (c: NowScene, by: Other, run: RunId) => Promise<unknown>; left: Record<'the computer' | 'the person', string[]> }

const both = (...states: string[]) => ({ 'the computer': states, 'the person': states })
const BESIDE: Record<string, Beside> = {
  'the person stops it': { does: (c, by, run) => by.runs.stop(c.s.me, run), left: both('own_waiting: stopped') },
  'the person writes another message': { does: (c, by) => writes(c, 'And this', {}, null, by), left: { 'the computer': ['own_waiting', 'handed'], 'the person': ['own_waiting', 'own_waiting'] } },
  'the person takes the message back': {
    does: async (c, by) => assert.equal((await by.app.request(`/api/runs/waiting/${(await shownLine(c))[0]!.id}/remove`, { method: 'POST', headers: c.s.person.headers, body: '{}' })).status, 200),
    left: both('stopped: taken_back'),
  },
}

for (const [what, { does, left }] of Object.entries(BESIDE)) for (const first of ['the computer', 'the person'] as const) test(`a computer gets a turn for the first time while ${what}, and both go through when ${first} comes first`, async t => {
  const c = await nowScene()
  const other = await beside(c.s)
  other.platform.config.messagesNow = true
  t.after(() => other.platform.close())
  const id = await queued(c)
  const locks = deadlocksIn(c.s, other)
  const given: string[] = []
  const takes = async () => { for (const command of await c.polls([])) if (command.type === 'run') given.push(command.run.id) }
  const act = () => does(c, other, id)
  await (first === 'the computer' ? meetAtWrite(c.s, CHANGES_LINE, takes, act, { changes: true }) : meetAtWrite(other, HOLDS_WORKSPACE, act, takes))
  await settle(c.s, other)
  assert.deepEqual(locks, [])
  if (first === 'the computer') assert.deepEqual(given, [id])
  assert.deepEqual(await c.states(), left[first])
})
