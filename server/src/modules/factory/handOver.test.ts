import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import type { AccountId } from '../../platform/index.ts'
import type { RunSpec } from '../machines/index.ts'
import { ownedBy } from '../machines/testing/install.ts'
import { evidence, setupBuilds } from './testing/builds.ts'

const CALLER = '100.64.0.7'
const LENT = { proxy: { address: '100.64.0.9:47810', name: null } }
const LEFT = 'd'.repeat(40)
const SIGN_IN = { agent: 'claude', method: 'claude.ai', fingerprint: 'a'.repeat(64), expiresAt: null }
const only = (specs: RunSpec[]): RunSpec => {
  assert.equal(specs.length, 1)
  return specs[0]!
}

async function bench() {
  const s = await setupBuilds()
  const laptop = await s.computer(s.person, 'Laptop')
  await laptop.claim([], LENT)
  const ask = async (token: string, path: string, body: object) => {
    const res = await s.request(`/api/runner/${path}`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify(body) })
    await s.platform.outbox.drain()
    const text = await res.text()
    return res.ok ? 'yes' : (JSON.parse(text) as { error: { code: string } }).error.code
  }
  assert.equal((await s.press('one', { account: laptop.account })).status, 200)
  const spec = only(await s.desk.claim())
  assert.ok(spec.work?.action === 'build' && spec.work.proxy?.address)
  const { grant } = spec.work.proxy
  const session = randomUUID()
  assert.equal(await ask(s.desk.token, 'grants/open', { grant, address: CALLER }), 'yes')
  assert.equal(await ask(laptop.token, 'grants/redeem', { grant, session, address: CALLER, signedIn: [SIGN_IN] }), 'yes')
  await s.desk.report(spec, [{ seq: 1, type: 'started', sessionId: 'agent-1' }])
  const stop = async () => {
    await s.call(s.person, 'POST', `/runs/${spec.id}/stop`, {})
    await s.desk.report(spec, [{ seq: 2, type: 'stopped' }])
  }
  const beat = () => ask(laptop.token, 'grants/beat', { session })
  const handOver = (by = laptop) => ask(by.token, 'grants/handover', { session })
  const keep = () => ask(s.desk.token, `runs/${spec.id}/unfinished`, { leaseToken: spec.leaseToken, commit: LEFT })
  return { ...s, laptop, spec, stop, beat, handOver, keep }
}
type Bench = Awaited<ReturnType<typeof bench>>

test('after a stop the account is closed, and only the files may still go back to the build computer, for a minute', async () => {
  const s = await bench()
  await s.stop()
  assert.deepEqual([await s.beat(), await s.handOver(s.desk), await s.handOver(), await s.handOver()], ['grant_refused', 'grant_refused', 'yes', 'yes'])
  s.platform.clock.advance(60_000)
  assert.equal(await s.handOver(), 'yes')
  s.platform.clock.advance(1)
  assert.equal(await s.handOver(), 'grant_refused')
})

test('a stop that the build computer has not heard yet ends the account at once, and its files may already go back', async () => {
  const s = await bench()
  assert.equal((await s.call(s.person, 'POST', `/runs/${s.spec.id}/stop`, {})).status, 200)
  assert.deepEqual([await s.beat(), await s.handOver()], ['grant_refused', 'yes'])
  await s.desk.report(s.spec, [{ seq: 2, type: 'failed', error: 'The run has ended in Legan.', reason: 'grant_refused' }])
  await s.platform.outbox.drain()
  assert.equal((await s.attempt(1)).state, 'stopped')
  assert.equal(await s.keep(), 'yes')
})

const LOSSES: Record<string, { act: (s: Bench) => unknown; code: string; keeps: string }> = {
  'the work order was deleted': { act: s => s.records.mutate(s.person.accountId, 'server:factory', [{ mutationId: 'factory:gone', op: 'delete', collection: 'workOrders', id: s.id }]), code: 'grant_refused', keeps: 'not_found' },
  'the software factory was turned off': { act: s => s.turn(s.person, false), code: 'factory_off', keeps: 'factory_off' },
  'the build computer was paused': { act: s => s.call(s.person, 'PUT', `/machines/${s.desk.machineId}/paused`, { paused: true }), code: 'machine_paused', keeps: 'yes' },
  'the build computer was removed': { act: s => s.request(`/api/machines/${s.desk.machineId}`, { method: 'DELETE', headers: s.person.headers }), code: 'machine_revoked', keeps: 'device_unauthorized' },
  'the build computer now belongs to someone else': { act: s => ownedBy(s.platform.db, s.desk.machineId, 'acct_other' as AccountId), code: 'machine_revoked', keeps: 'machine_revoked' },
  'the account was disconnected': { act: s => s.request(`/api/machines/${s.laptop.machineId}/accounts/${s.laptop.account}`, { method: 'DELETE', headers: s.person.headers }), code: 'account_disconnected', keeps: 'yes' },
}
for (const [name, { act, code, keeps }] of Object.entries(LOSSES)) test(`no files go back once ${name}, also when the first look still said yes`, async () => {
  const s = await bench()
  await s.stop()
  assert.equal(await s.handOver(), 'yes')
  await act(s)
  assert.deepEqual([await s.handOver(), await s.keep()], [code, keeps])
})

test('a build that finished, or that another computer took, hands nothing over', async () => {
  const s = await bench()
  assert.equal(await s.handOver(), 'yes')
  await s.desk.report(s.spec, [{ seq: 2, type: 'done', text: 'Done.', evidence: evidence({ branch: s.spec.work?.action === 'build' ? s.spec.work.branch ?? '' : '' }) }])
  assert.equal(await s.handOver(), 'grant_refused')
})

test('the page learns that the files were lost on the way, and keeps the reason of the other computer', async () => {
  const s = await bench()
  await s.stop()
  const send = (facts: object) => s.request(`/api/runner/runs/${s.spec.id}/unfinished`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${s.desk.token}` }, body: JSON.stringify({ leaseToken: s.spec.leaseToken, ...facts }) })
  assert.equal((await send({ why: 'proxy_cut', there: true })).status, 200)
  await s.platform.outbox.drain()
  assert.deepEqual((await s.attempt(1)).unfinished, { why: 'proxy_cut', there: true })
})
