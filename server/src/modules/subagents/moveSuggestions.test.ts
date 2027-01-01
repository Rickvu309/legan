import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import type { SubagentsChat } from '../../../../shared/index.ts'
import { testSignIn } from '../identity/index.ts'
import { createMoveSuggestions } from './moveSuggestions.ts'
import { createStore } from './store.ts'
import { send } from './testing/asks.ts'
import { bench, open, sourceOf } from './testing/bench.ts'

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
