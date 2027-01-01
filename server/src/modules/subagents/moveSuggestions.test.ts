import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import type { SubagentsChat } from '../../../../shared/index.ts'
import { testSignIn } from '../identity/index.ts'
import { createMoveSuggestions } from './moveSuggestions.ts'
import { createStore } from './store.ts'
import { send } from './testing/asks.ts'
import { studio } from './testing/studio.ts'
import { bench, open, PROGRAMS, sourceOf } from './testing/bench.ts'

async function working() {
  const s = await bench()
  const main = await s.main()
  const laptop = await s.pair('Laptop')
  await s.poll(laptop)
  const chat = `/api/subagents/chats/${main.sessionId}`
  const move = `/api/runs/${main.id}/move`
  const suggest = (more: object = {}) => send(s, main, 'suggest_move', { computer: 'Laptop', ...more }).told()
  const read = async (headers = s.person.headers) => {
    const res = await s.app.request(chat, { headers })
    if (res.status === 404) return undefined
    assert.equal(res.status, 200)
    return (await res.json() as SubagentsChat).moveSuggestion
  }
  const dismiss = (id: string, app = s.app, headers = s.person.headers) => app.request(`${chat}/move-suggestions/${id}/dismiss`, { headers, method: 'POST' })
  const post = (path: string, body: object = {}) => s.app.request(path, { headers: s.person.headers, method: 'POST', body: JSON.stringify(body) })
  const offered = async (more: object = {}) => {
    const answer = await suggest(more)
    assert.equal(answer.text, 'The person now sees your suggestion, and only they can move the work. Keep working here and don’t wait for an answer.')
    const found = await read()
    assert.ok(found)
    return found
  }
  return { s, main, laptop, move, suggest, read, dismiss, post, offered }
}

test('a chat without a suggestion needs only its session record', async () => {
  const { s, main } = await working()
  const unexpected = () => assert.fail(`Session ${main.sessionId} has no sign of a move suggestion.`)
  const moves = createMoveSuggestions({
    platform: s.platform,
    records: { ...s.records, get: (reader, collection, id, options) => {
      assert.equal(collection, 'agentSessions')
      return s.records.get(reader, collection, id, options)
    } },
    store: { ...createStore(s.platform), isSubagent: unexpected },
    runs: { ...s.runs, chats: { ...s.runs.chats, newest: unexpected } },
  })
  assert.equal(await moves.shown({ workspace: s.me, person: s.me }, main.sessionId), null)
})

test('suggesting keeps the only run working, takes no place and accepts no words for the line', async () => {
  const { s, main, laptop, suggest, read, offered } = await working()
  for (const more of [{ computer: 'Desk' }, { computer: 'Unknown' }, { agent: 'Unknown' }, { agent: 'Claude', model: 'Click here' }, { reason: 'Click here' }, { run: 'another' }]) assert.equal((await suggest(more)).isError, true, JSON.stringify(more))
  assert.equal(await read(), undefined)
  const before = await s.runs.choices(s.me, s.me, false)
  const pick = await offered({ computer: 'LAPTOP', agent: 'Codex' })
  const sign = (await s.records.get(s.me, 'agentSessions', main.sessionId))?.data?.['moveSuggestion']
  assert.deepEqual(sign, { id: pick.id, run: main.id })
  assert.deepEqual(pick, { id: pick.id, run: main.id, computer: 'Laptop', machine: laptop.machineId, source: sourceOf('codex'), agent: 'codex' })
  assert.deepEqual(await s.runs.choices(s.me, s.me, false), before)
  assert.deepEqual(await s.chats(), [main.sessionId])
  assert.deepEqual((await s.runs.chats.progress(s.platform.db, s.me, [main.sessionId])).map(({ runId, state }) => ({ id: runId, state })), [{ id: main.id, state: 'running' }])
})

test('only the starter sees and dismisses it, and the tool key cannot start a move', async () => {
  const { s, main, move, read, dismiss, offered } = await working()
  const pick = await offered()
  const other = await testSignIn(s.app, s.platform)
  assert.equal(await read(other.headers), undefined)
  assert.equal((await dismiss(pick.id, s.app, other.headers)).status, 404)
  assert.equal((await s.call(move, main.tools!.token, { pick: { source: pick.source, machine: pick.machine } })).status, 401)
  assert.deepEqual(await read(), pick)
})

test('a replacement invalidates the old button and two tabs on two servers dismiss once per request', async () => {
  const { s, read, dismiss, offered, suggest } = await working()
  const other = await open({ database: s.platform.database })
  after(() => other.platform.close())
  const before = await offered()
  const next = await offered({ agent: 'Codex' })
  assert.notEqual(before.id, next.id)
  assert.equal((await dismiss(before.id)).status, 404)
  assert.deepEqual(await read(), next)
  const answers = await Promise.all([dismiss(next.id), dismiss(next.id, other.app)])
  assert.deepEqual(answers.map(one => one.status).toSorted(), [200, 404])
  assert.equal((await suggest()).isError, true)
  assert.equal(await read(), undefined)
})

for (const end of ['done', 'stop', 'move', 'delete'] as const) test(`a stale page cannot dismiss after ${end}`, async () => {
  const { s, main, move, read, dismiss, post, offered } = await working()
  const pick = await offered()
  if (end === 'done') await s.done(main)
  if (end === 'stop') assert.equal((await post(`/api/runs/${main.id}/stop`)).status, 200)
  if (end === 'move') assert.equal((await post(move, { pick: { source: pick.source, machine: pick.machine } })).status, 200)
  if (end === 'delete') await s.write('agentSessions', main.sessionId, null)
  assert.equal(await read(), undefined)
  const late = await dismiss(pick.id)
  assert.equal(late.status, 404)
  assert.match(await late.text(), /This suggestion is no longer available/)
})

test('Not now covers a continuation but the person’s next message can get a suggestion', async () => {
  const { s, main, offered, dismiss } = await working()
  assert.equal((await dismiss((await offered()).id)).status, 200)
  await s.done(main)
  const follow = async (requestId: string) => {
    const run = await s.main({ sessionId: main.sessionId, requestId, pick: { source: sourceOf('claude'), machine: s.desk.machineId } })
    const answer = await send(s, run, 'suggest_move', { computer: 'Laptop' }).told()
    await s.done(run)
    return answer
  }
  assert.match((await follow(`move:${main.id}`)).text, /declined/)
  assert.equal((await follow('another')).isError, false)
})

test('shared chat details and dismissal belong to the starter while enabled', async () => {
  const s = await studio()
  const setting = (on: boolean) => s.change('settings', 'computer', 'put', { agent: 'claude', models: {}, subagents: { on } })
  await setting(true)
  await s.change('teams', 'all', 'put', { name: 'All', access: 'open', members: [] })
  await s.change('issues', 'PAY-1', 'put', { title: 'Pay', description: 'x', project: null, team: 'all' })
  const main = await s.begin('ses-example00', 'Try', { issueId: 'PAY-1' })
  await s.claim(await s.pair())
  const path = `/api/subagents/chats/${main.sessionId}`
  const request = (member: boolean, id?: string) => s.app.request(id ? `${path}/move-suggestions/${id}/dismiss` : path, {
    headers: { ...(member ? s.member : s.browser).headers, 'x-legan-workspace': s.me }, method: id ? 'POST' : 'GET',
  })
  const run = await s.runs.get(s.me, main.id)
  const computer = (await s.runs.choices(s.me, s.me, false)).find(one => one.id !== run?.machineId)?.name
  const suggest = () => s.use(main, 'suggest_move', { computer })
  assert.equal((await request(false)).status, 404)
  assert.match(await suggest(), /now sees/)
  const offer = (await (await request(false)).json() as SubagentsChat).moveSuggestion
  assert.ok(offer)
  assert.equal((await request(true)).status, 404)
  assert.equal((await request(true, offer.id)).status, 404)
  await setting(false)
  assert.equal((await request(false)).status, 404)
  assert.doesNotMatch(await suggest(), /now sees/)
  assert.equal((await request(false, offer.id)).status, 404)
  await setting(true)
  assert.equal((await request(false, offer.id)).status, 200)
})

test('an account choice cannot become a paid address, and neither tool suggests restricted models', async () => {
  const { s, main, laptop, suggest, read } = await working()
  s.platform.config.ownSourcesFor = { mode: 'on', accounts: new Set() }
  const key = { id: 'src-one', agent: 'claude', name: 'Gateway', kind: 'key', host: 'ai.example.net', model: 'private-department-33', rev: 1, problem: null }
  await s.poll(laptop, { sources: [key], agents: PROGRAMS.map(p => p.id === 'codex' ? { ...p, models: ['private-project-33'] } : p) })
  await s.settings({ not: [sourceOf('claude'), sourceOf('codex')] })
  for (const more of [{ agent: 'Claude Code account', model: 'sonnet' }, { agent: 'Claude Code account' }, { agent: key.name }]) assert.equal((await suggest(more)).isError, true)
  assert.equal(await read(), undefined)
  const part = { key: 'one', title: 'Check', task: 'Read', model: 'private' }
  for (const answer of [await suggest({ model: 'private' }), await send(s, main, 'start_subagent', { subagents: [part] }).told()]) {
    assert.equal(answer.isError, true)
    assert.doesNotMatch(answer.text, /private-project|private-department/)
  }
  await s.settings(null)
  await s.poll(await s.pair('Later'))
  assert.doesNotMatch((await suggest({ computer: 'Missing' })).text, /Later/)
})

test('a delayed deletion leaves a new suggestion after undo alone', async () => {
  const { s, main, offered, read } = await working()
  await s.write('agentSessions', main.sessionId, null)
  await s.write('agentSessions', main.sessionId, { title: 'Back' })
  const pick = await offered()
  await s.drain()
  assert.deepEqual(await read(), pick)
})

for (const dismissed of [true, false]) test(`deletion forgets the destination and keeps the request closed after undo, dismissed ${dismissed}`, async () => {
  const { s, main, offered, dismiss, suggest } = await working()
  const pick = await offered()
  if (dismissed) await dismiss(pick.id)
  await s.write('agentSessions', main.sessionId, null)
  await s.drain()
  assert.deepEqual((await s.platform.db.query('select place from subagents_move_suggestions where id = $1', [pick.id])).rows, [{ place: null }])
  await s.write('agentSessions', main.sessionId, { title: 'Back' })
  assert.equal((await suggest()).isError, true)
})

test('a refused suggestion points to ready choices without making claims about the whole inventory', async () => {
  const { s, laptop, suggest } = await working()
  await s.settings({ not: [sourceOf('codex')] })
  const disabled = await suggest({ agent: 'Codex' })
  const unknown = await suggest({ model: 'unknown-model' })
  await s.machines.setPaused(s.me, laptop.machineId, true)
  const paused = await suggest()
  for (const answer of [disabled, unknown, paused]) {
    assert.equal(answer.isError, true)
    assert.equal(answer.text, 'This can’t be suggested for a move now. Call list_computers to see what is ready on each computer and why the rest isn’t. Name a computer that is on and an agent and model that are ready there.')
  }
})

test('the suggested model comes from the selected account or address', async () => {
  const { s, laptop, offered, suggest } = await working()
  s.platform.config.ownSourcesFor = { mode: 'on', accounts: new Set() }
  await s.poll(laptop, { sources: [{ id: 'src-one', agent: 'claude', name: 'Gateway', kind: 'local', host: 'localhost', model: 'local-only', rev: 1, problem: null }] })
  const account = await offered({ agent: 'Claude Code account', model: 'SONNET' })
  assert.equal(account.source, sourceOf('claude'))
  assert.equal(account.model, 'sonnet')
  const address = await offered({ agent: 'Gateway', model: 'LOCAL-ONLY' })
  assert.match(address.source, /^asrc_/)
  assert.equal(address.model, 'local-only')
  assert.equal((await suggest({ agent: 'Gateway', model: 'sonnet' })).isError, true)
})
