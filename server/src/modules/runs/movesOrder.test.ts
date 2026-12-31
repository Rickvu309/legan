import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { SourcePick } from '../../../../shared/index.ts'
import type { RunSpec } from '../machines/index.ts'
import { account, MARK } from './testing/router.ts'
import { HOME, orderBench, PAID, WORK, WORK_LABEL } from './testing/order.ts'
import { turnsIn } from './testing/turns.ts'

const COSTS = 'acc-1'
const FREE = 'acc-2'

async function scene() {
  const s = await orderBench()
  await s.join()
  const studio = await s.pair(s.person.accountId, 'Studio')
  const signedIn = { accounts: [account('claude', MARK, { label: WORK_LABEL })], more: { hub: { rev: null, state: null } } }
  await s.tell(studio, signedIn)
  const { join: { id } } = await s.ok('PUT', `/api/machines/${studio.machineId}/hub`, { headers: s.person.headers, body: { hub: s.desktop.machineId } }) as { join: { id: string } }
  await s.ok('POST', '/api/runner/hub/offer', { token: studio.token, body: { join: id, hash: 'b'.repeat(64), address: '100.64.0.8' } })
  await s.ok('POST', '/api/runner/hub/answer', { token: s.desktop.token, body: { join: id, joined: true } })
  for (const on of [s.desktop, s.laptop, studio]) await s.beat(on)
  const paid = { source: s.HUB, account: COSTS, paid: { at: PAID } }
  const works = async (pick: SourcePick | null) => {
    await s.start({ sessionId: 'talk', pick })
    const [spec] = await s.beat(s.laptop)
    assert.ok(spec)
    return spec
  }
  const move = (run: RunSpec, pick: object) => s.request('POST', `/api/runs/${run.id}/move`, { headers: s.person.headers, body: { pick: { machine: studio.machineId, ...pick } } })
  const stops = async (run: RunSpec) => {
    await s.ok('POST', `/api/runner/runs/${run.id}/events`, { token: s.laptop.token, body: { leaseToken: run.leaseToken, events: [{ seq: 1, type: 'stopped' }] } })
    await s.outbox()
  }
  const goes = async (run: RunSpec, pick: object) => {
    const answer = await move(run, pick)
    assert.equal(answer.status, 200, await answer.text())
    await stops(run)
  }
  const last = async () => (await turnsIn(s.platform.db, s.person.accountId, 'talk')).at(-1)!
  const at = async () => {
    const { source, account: hubAccount, picked, only } = await last()
    return { source, account: hubAccount, picked, only }
  }
  return { ...s, studio, paid, works, move, stops, goes, last, at }
}

for (const [how, pick] of [['the page names its source again', (hub: string) => ({ source: hub })], ['only the agent is named', () => ({ agent: 'claude' })]] as const) {
  test(`an account that the person picked goes along with the work and stays picked when ${how}`, async () => {
    const s = await scene()
    await s.orderIs({ source: HOME })
    const run = await s.works({ source: s.HUB, account: COSTS, pickedAccount: true })
    assert.equal(run.hub?.account, COSTS)
    await s.goes(run, pick(s.HUB))
    assert.deepEqual(await s.at(), { source: s.HUB, account: COSTS, picked: { source: s.HUB, account: COSTS }, only: s.studio.machineId })
    const [next] = await s.beat(s.studio)
    assert.deepEqual([next?.id, next?.hub?.account], [(await s.last()).id, COSTS])
  })
}

for (const [how, pick, there] of [['waits there for its place in the order when the page names its source again', (hub: string) => ({ source: hub }), COSTS], ['leaves for a free account when only the agent is named', () => ({ agent: 'claude' }), undefined]] as const) {
  test(`work at an account that leaves the order while the work moves ${how}`, async () => {
    const s = await scene()
    await s.orderIs(s.paid)
    const run = await s.works(null)
    assert.equal(run.hub?.account, COSTS)
    assert.equal((await s.move(run, pick(s.HUB))).status, 200)
    assert.equal(await s.save({}), 'applied')
    await s.stops(run)
    if (there) {
      assert.deepEqual(await s.at(), { source: s.HUB, account: COSTS, picked: null, only: s.studio.machineId })
      assert.deepEqual(await s.beat(s.studio), [])
      assert.equal((await s.run((await s.last()).id)).state, 'queued')
      await s.orderIs(s.paid)
    }
    const [next] = await s.beat(s.studio)
    assert.deepEqual([next?.id, next?.hub?.account], [(await s.last()).id, there])
  })
}

test('an account that the order brought begins at the other computer without another question', async () => {
  const s = await scene()
  await s.orderIs(s.paid)
  const run = await s.works(null)
  await s.goes(run, { source: s.HUB })
  const [next] = await s.beat(s.studio)
  assert.deepEqual([next?.id, next?.hub?.account, (await s.last()).picked], [(await s.last()).id, COSTS, null])
})

for (const [from, named] of [['a sign-in', COSTS], ['another account of the same hub', FREE]] as const) {
  test(`another account that the person picks in the move counts as picked by the person, from ${from}`, async () => {
    const s = await scene()
    await s.orderIs(named === COSTS ? { source: WORK } : s.paid)
    const run = await s.works(null)
    assert.equal(run.hub?.account, named === COSTS ? undefined : COSTS)
    await s.goes(run, { source: s.HUB, account: named })
    assert.deepEqual(await s.at(), { source: s.HUB, account: named, picked: { source: s.HUB, account: named }, only: s.studio.machineId })
    const [next] = await s.beat(s.studio)
    assert.deepEqual([next?.id, next?.hub?.account], [(await s.last()).id, named])
  })
}

test('another account of the same hub can be picked at the computer where the work is, and the same account can’t', async () => {
  const s = await scene()
  await s.orderIs(s.paid)
  const run = await s.works(null)
  const same = await s.move(run, { source: s.HUB, account: COSTS, machine: s.laptop.machineId })
  assert.deepEqual([same.status, (await same.json() as { error: { code: string } }).error.code], [409, 'works_there'])
  await s.goes(run, { source: s.HUB, account: FREE, machine: s.laptop.machineId })
  const [next] = await s.beat(s.laptop)
  assert.equal(next?.hub?.account, FREE)
})
