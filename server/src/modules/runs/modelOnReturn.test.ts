import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { SourcePick } from '../../../../shared/index.ts'
import { newId } from '../../platform/index.ts'
import type { RunView } from './index.ts'
import { SHARED, bench } from './testing/router.ts'

const ADDRESS = newId('asrc')
const HUB = 'claude/hub/22222222-2222-4222-8222-222222222222'

async function away(chosen: { model?: string | null } = { model: 'opus' }) {
  const s = await bench()
  const desk = await s.computer('Desk')
  await s.set({ machine: desk.machineId, models: { claude: 'sonnet', codex: 'gpt-6-luna' } })
  const codex = (await s.keyOf(desk, 'codex')).source
  const fail = async (run: RunView) => {
    const [spec] = await s.claim(desk)
    assert.equal(spec?.id, run.id)
    await s.finish(desk, run.id, spec.leaseToken, { type: 'failed', error: 'Something went wrong.' })
  }
  const send = async (run: RunView, pick: SourcePick) => {
    const asked = await s.runs.resolve(s.person.accountId, { kind: 'chat', sessionId: run.sessionId, pick, byHand: true })
    const { body, status } = await s.post(`/api/runs/${run.id}/rerun`, { pick })
    assert.equal(status, 200)
    assert.deepEqual([asked.chosen?.agent, asked.chosen?.model], [body.run.agent, body.run.requestedModel], 'the answer before sending names the same model')
    return body.run
  }
  const first = await s.start({ sessionId: 'talk', message: 'Rút ngắn báo cáo', pick: { source: SHARED, ...chosen } })
  await fail(first)
  const there = await send(first, { source: codex })
  assert.deepEqual([there.agent, there.requestedModel], ['codex', 'gpt-6-luna'])
  return { ...s, desk, codex, fail, send, first, there }
}

for (const waits of [false, true]) test(`work sent back to the first agent ${waits ? 'while it waits ' : ''}runs with the model the person chose there`, async () => {
  const s = await away()
  if (!waits) await s.fail(s.there)
  const back = await s.send(s.there, { source: SHARED })
  assert.deepEqual([back.agent, back.requestedModel, back.id === s.there.id], ['claude', 'opus', waits])
})

for (const waits of [false, true]) test(`work sent back ${waits ? 'while it waits ' : ''}has no model where the first agent chose its own`, async () => {
  const s = await away({})
  assert.equal(s.first.requestedModel, null)
  if (!waits) await s.fail(s.there)
  assert.equal((await s.send(s.there, { source: SHARED })).requestedModel, null)
})

for (const source of [ADDRESS, HUB]) test(`work sent back takes the default model where the first agent last worked through ${source === HUB ? 'a hub' : 'an address'}`, async () => {
  const s = await away()
  await s.fail(s.there)
  const again = await s.send(s.there, { source: SHARED, model: 'haiku' })
  await s.fail(again)
  await s.platform.db.query('update runs_runs set source = $2 where id = $1', [again.id, source])
  const there = await s.send(again, { source: s.codex })
  await s.fail(there)
  assert.equal((await s.send(there, { source: SHARED })).requestedModel, 'sonnet')
})

test('a model named with the account wins', async () => {
  const s = await away()
  await s.fail(s.there)
  assert.equal((await s.send(s.there, { source: SHARED, model: 'haiku' })).requestedModel, 'haiku')
})

test('a build and work of another chat give no model', async () => {
  const s = await away()
  await s.fail(s.there)
  const other = await s.start({ sessionId: 'other', message: 'Đếm', pick: { source: SHARED, model: 'haiku' } })
  await s.fail(other)
  const build = await s.start({ sessionId: 'talk', message: 'Đếm', pick: { source: SHARED, model: 'haiku' } })
  await s.fail(build)
  await s.platform.db.query("update runs_runs set work = '{\"action\":\"build\"}' where id = $1", [build.id])
  await s.platform.db.query('update runs_runs set n = n + 1000 where id = $1', [s.there.id])
  assert.equal((await s.send(s.there, { source: SHARED })).requestedModel, 'opus')
})

test('the model comes from the first agent and the account from the pick, while the chat goes on where it last was', async () => {
  const s = await away()
  await s.fail(s.there)
  const next = await s.start({ sessionId: 'talk', message: 'Tiếp tục' })
  assert.deepEqual([next.agent, next.requestedModel], ['codex', 'gpt-6-luna'])
})

for (const waits of [false, true]) test(`an agent named without its account ${waits ? 'while the work waits ' : ''}runs with its last model in the chat, else with its own default`, async () => {
  const s = await away()
  if (!waits) await s.fail(s.there)
  const back = await s.send(s.there, { agent: 'claude' })
  assert.deepEqual([back.agent, back.requestedModel], ['claude', 'opus'])
  const fresh = await s.start({ sessionId: 'fresh', message: 'Đếm', pick: { source: SHARED, model: 'opus' } })
  if (!waits) {
    for (const spec of await s.claim(s.desk)) await s.finish(s.desk, spec.id, spec.leaseToken, { type: 'failed', error: 'Something went wrong.' })
  }
  const there = await s.send(fresh, { agent: 'codex' })
  assert.deepEqual([there.agent, there.requestedModel], ['codex', 'gpt-6-luna'])
})
