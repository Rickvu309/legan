import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { SourcePlace } from '../../../../shared/index.ts'
import { newId, type MachineId, type RunId } from '../../platform/index.ts'
import { keptRuns, setKind, setStarter } from '../runs/testing/kept.ts'
import { MESSAGES_PER_REQUEST, PER_REQUEST } from './limits.ts'
import type { StartAsk } from './start.ts'
import { createStore } from './store.ts'
import { bench, signIn, sourceOf, turn, type Bench, type Computer } from './testing/bench.ts'

type Main = Awaited<ReturnType<Bench['main']>>
type At = { s: Bench; main: Main; session: string; sub: { session: string; run: RunId }; lab: Computer }
type Case = { name: string; reason: string; says: RegExp; ask?: (at: At) => Partial<StartAsk> | Promise<Partial<StartAsk>>; act: (at: At) => Promise<unknown> }

const RESETS = '2030-01-01T00:00:00.000Z'
const toSub = ({ sub }: At) => ({ to: sub.session })
const codex = () => ({ pick: { agent: 'codex' as const } })
const onLab = ({ lab }: At) => ({ pick: { agent: 'claude' as const, machine: lab.machineId } })
const forget = ({ s, session, sub }: At) => s.platform.db.tx(tx => createStore(s.platform).forget(tx, s.me, session, sub.session))
const earlier = ({ s, main }: At, n: number, isNext: boolean) => s.platform.db.query(
  `insert into subagents_starts (account_id, main_session, request_key, started_by, main_run, request_run, session_id, run_id, title, is_next, created_at, number)
   select $1, 'earlier', 'before-' || n, $1, $2, $2, 'sub-' || n, 'before-' || n, 'Part', $4::boolean, now(), n from generate_series(1, $3::int) n`, [s.me, main.id, n, isNext])
const accountAt = async (s: Bench, machine: MachineId, agent: string) => (await s.machines.signIns(s.platform.db, s.me)).find(one => one.agent === agent && one.machine === machine)?.id
const disconnect = async ({ s, lab }: At) => {
  for (const machine of [s.desk.machineId, lab.machineId]) assert.equal((await s.app.request(`/api/machines/${machine}/accounts/${await accountAt(s, machine, 'codex')}`, { method: 'DELETE', headers: s.person.headers })).status, 204)
}
const guest = async ({ s }: At) => {
  const source = 'claude/hub/guest-1'
  const place = { source, own: source, agent: 'claude', label: 'Linh’s hub', machine: s.desk.machineId, machineName: 'Desk', owner: s.me, state: 'ready', on: true, shares: false, hub: 'Linh', guest: true } satisfies SourcePlace
  s.machines.hubs.places = async () => [place]
  s.machines.hubs.all = async () => ({ places: [place], accounts: [] })
}

const CASES: Case[] = [
  { name: 'the key was used for a message', reason: 'key_used', says: /used that key before/, ask: () => ({ key: 'same' }), act: ({ s, main, sub }) => s.started(main.id, { key: 'same', to: sub.session }) },
  { name: 'the chat of the sub-agent was deleted', reason: 'deleted', says: /deleted the chat of this sub-agent/, ask: toSub, act: ({ s, sub }) => s.write('agentSessions', sub.session, null) },
  { name: 'the key no longer belongs to the chat', reason: 'deleted', says: /no longer belongs to this chat/, ask: () => ({ key: 'same' }), act: async at => { const own = await at.s.started(at.main.id, { key: 'same' }); await forget({ ...at, sub: own }) } },
  { name: 'the turn was stopped', reason: 'stopped', says: /no longer works on this request/, act: ({ s, main }) => s.runs.stop(s.me, main.id as RunId) },
  { name: 'the chat became a sub-agent', reason: 'is_subagent', says: /can’t start another/, act: ({ s, session }) => s.platform.db.query("update subagents_starts set main_session = 'other', session_id = $2 where account_id = $1", [s.me, session]) },
  { name: 'the chat is no chat of a person', reason: 'not_here', says: /that a person started in the app/, act: ({ s, main }) => setKind(s.platform.db, main.id as RunId, 'message') },
  { name: 'the person turned sub-agents off', reason: 'off', says: /turned off/, act: ({ s }) => s.settings({ on: false }) },
  { name: 'the server turned sub-agents off', reason: 'off', says: /turned off/, act: async ({ s }) => turn(s.platform, 'off') },
  { name: 'the main chat was deleted', reason: 'not_here', says: /This chat was deleted/, act: ({ s, session }) => s.write('agentSessions', session, null) },
  { name: 'the sub-agent no longer belongs to the chat', reason: 'unknown', says: /no sub-agent with that id/, ask: toSub, act: forget },
  { name: 'three others started', reason: 'too_many_now', says: /already has 3 sub-agents at work/, act: async ({ s, main }) => { for (let i = 0; i < 3; i++) await s.started(main.id) } },
  { name: 'the request sent its last message', reason: 'too_many_messages', says: /already sent 20 next messages/, ask: toSub, act: at => earlier(at, MESSAGES_PER_REQUEST, true) },
  { name: 'the request started its last sub-agent', reason: 'too_many_for_request', says: /already started 10 sub-agents/, act: at => earlier(at, PER_REQUEST - 1, false) },
  { name: 'the computer was removed', reason: 'unknown_computer', says: /no computer with that id/, ask: onLab, act: async ({ s, lab }) => { const { list } = s.machines; s.machines.list = async (...given) => (await list(...given)).filter(({ id }) => id !== lab.machineId) } },
  { name: 'the computer was paused', reason: 'not_ready', says: /“Lab” is paused/, ask: onLab, act: ({ s, lab }) => s.machines.setPaused(s.me, lab.machineId, true) },
  { name: 'the account left all computers', reason: 'not_ready', says: /isn’t on any of the person’s computers/, ask: codex, act: async ({ s }) => { const { sources } = s.machines; s.machines.sources = (...given) => { const all = sources(...given); return { ...all, places: all.places.filter(({ agent }) => agent !== 'codex') } } } },
  { name: 'the account was turned off', reason: 'turned_off', says: /is turned off in Legan/, ask: codex, act: disconnect },
  { name: 'the account was turned off for sub-agents', reason: 'only_named', says: /turned off for sub-agents/, ask: codex, act: ({ s }) => s.settings({ not: [sourceOf('codex')] }) },
  { name: 'the account costs money now', reason: 'costs', says: /may cost money for each use/, ask: codex, act: async ({ s, lab }) => { for (const at of [s.desk, lab]) await s.poll(at, { accounts: [signIn('claude'), signIn('codex', { address: { host: 'ai.example.net', custom: false } })] }) } },
  { name: 'the plan reached its limit', reason: 'plan_limit', says: /at its plan limit until/, act: async ({ s, lab }) => { for (const at of [s.desk, lab]) await s.poll(at, { left: [{ agent: 'claude', window: 'five_hour', used: 100, resetsAt: RESETS, agoMs: 0 }] }) } },
]

async function ready(): Promise<At> {
  const s = await bench()
  const lab = await s.pair('Lab')
  await s.poll(lab)
  await s.roomy(lab)
  const main = await s.main()
  const sub = await s.started(main.id, { pick: { machine: s.desk.machineId } })
  await s.done(await s.works(sub.run))
  return { s, main, sub, lab, session: (await s.run(main.id)).sessionId }
}

function afterTheChoice(s: Bench, act: () => Promise<unknown>) {
  const { limit } = s.runs.chats
  const seen = { acted: false }
  s.runs.chats.limit = async (...given) => {
    s.runs.chats.limit = limit
    const until = await limit(...given)
    await act()
    seen.acted = true
    return until
  }
  return seen
}

for (const { name, reason, says, ask, act } of CASES) test(`nothing starts when after the choice ${name}`, async () => {
  const at = await ready()
  const more = await ask?.(at)
  let before: unknown
  const seen = afterTheChoice(at.s, async () => {
    await act(at)
    before = await keptRuns(at.s.platform.db)
  })
  const answer = await at.s.refused(at.main.id, more)
  assert.ok(seen.acted, 'the fact changed after the first look')
  assert.equal(answer.reason, reason)
  assert.match(answer.text, says)
  assert.deepEqual(await keptRuns(at.s.platform.db), before)
})

for (const isOver of [false, true]) test(`a message waits in its order when after the choice another one came first and ${isOver ? 'its turn is done already' : 'is at work'}`, async () => {
  const { s, main, sub, session } = await ready()
  const seen = afterTheChoice(s, async () => {
    const first = await s.started(main.id, { to: sub.session, task: 'First' })
    await s.started(main.id, { to: sub.session, task: 'Second' })
    if (isOver) await s.done(await s.works(first.run))
  })
  const answer = await s.start(main.id, { to: sub.session, task: 'Third' })
  assert.ok(seen.acted, 'the fact changed after the first look')
  assert.deepEqual([answer.ok && answer.place, answer.ok && answer.isNew], ['waits', true])
  assert.deepEqual((await s.runs.line.of(s.platform.db, s.me, session)).map(({ message, state }) => `${message}: ${state}`), ['Second: waiting', 'Third: waiting'])
})

test('nothing starts when the turn belongs to another person right before the writing', async () => {
  const { s, main } = await ready()
  const { asker } = s.runs.chats
  let before: unknown
  const seen = afterTheChoice(s, async () => {
    s.runs.chats.asker = async (...given) => {
      s.runs.chats.asker = asker
      await setStarter(s.platform.db, s.me, newId('acct'), { id: main.id as RunId })
      before = await keptRuns(s.platform.db)
      return asker(...given)
    }
  })
  const answer = await s.refused(main.id)
  assert.ok(seen.acted)
  assert.equal(answer.reason, 'not_here')
  assert.match(answer.text, /Only a chat of the person themselves/)
  assert.deepEqual(await keptRuns(s.platform.db), before)
})

test('the hub of another person that stops being the default for sub-agents after the choice is not used', async () => {
  const at = await ready()
  await guest(at)
  const source = 'claude/hub/guest-1'
  await at.s.settings({ source })
  const { resolve } = at.s.runs
  at.s.runs.resolve = (async (...given: Parameters<typeof resolve>) => {
    const answer = await resolve(...given)
    return { ...answer, waiting: null, refused: null, chosen: { ...answer.chosen!, agent: 'claude', source } }
  }) as typeof resolve
  const seen = afterTheChoice(at.s, () => at.s.settings({}))
  const answer = await at.s.refused(at.main.id)
  assert.ok(seen.acted)
  assert.equal(answer.reason, 'costs')
  assert.match(answer.text, /belongs to another person/)
})

test('a start with the same key that came in after the choice is the same sub-agent', async () => {
  const { s, main } = await ready()
  let first: unknown
  const seen = afterTheChoice(s, async () => { first = await s.started(main.id, { key: 'same' }) })
  const answer = await s.start(main.id, { key: 'same' })
  assert.ok(seen.acted)
  assert.deepEqual(answer, { ok: true, subagent: first, isNew: false })
})
