import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { MachineId } from '../../platform/index.ts'
import { testApp } from '../../platform/testing/index.ts'
import { identity, testSignIn, type TestSignIn } from '../identity/index.ts'
import { membersFor } from '../identity/testing/members.ts'
import { workspace } from '../workspace/index.ts'
import { LATEST_RUNNER_VERSION, machines, setPollHold } from './index.ts'

type Paired = { token: string; machineId: MachineId }

const TOTAL = { caller: 'by-hand-1', account: 'acc-1', model: 'claude-opus-5-6', kind: null, fresh: 1, cached: 1, written: 1, output: 2, requests: 1, notCounted: 0 }

const ROUTES: Array<[string, string, object?]> = [
  ['GET', '/on-times'],
  ['GET', '/hub/hours?zone=UTC'],
  ['GET', '/hub/requests'],
  ['GET', '/hub/accounts'],
  ['POST', '/hub/requests', { action: 'hub_on' }],
]
const TABLES = [
  ['machines_hub_hours', 'hub_id'],
  ['machines_on_times', 'machine_id'],
  ['machines_hub_requests', 'machine_id'],
] as const

test('a hub lives in a person’s own workspace: for a computer in a joined one Legan keeps nothing of it and answers nobody', async t => {
  const started = t.mock.method(machines, 'start')
  const { app, platform } = await testApp([identity, workspace, machines], { hub: { mode: 'on' } })
  t.after(() => platform.close())
  const computers = started.mock.calls[0]!.result!
  setPollHold(platform, 0)
  const owner = await testSignIn(app, platform, 'owner@example.test')
  const member = await testSignIn(app, platform, 'member@example.test')
  const id = owner.accountId
  platform.config.invitesOpenFor = new Set([id])
  const send = (headers: Record<string, string>, method: string, path: string, body?: object) => app.request(`/api${path}`, {
    method, headers: { ...headers, ...(body && { 'content-type': 'application/json' }) }, ...(body && { body: JSON.stringify(body) }),
  })
  const call = (who: TestSignIn, method: string, path: string, body?: object) => send({ ...who.headers, 'x-legan-account': who.accountId, 'x-legan-workspace': id }, method, path, body)
  for (const [who, name] of [[owner, 'Studio'], [member, 'Orchard']] as const) assert.equal((await send(who.headers, 'POST', '/auth/workspace', { name })).status, 201)
  const people = membersFor(platform.db, id)
  await people.allowSeveral()
  await people.join(member.accountId, 'Member')

  const pair = async (person: TestSignIn, name: string) => {
    const { code } = await computers.createPairingCode(id, person.accountId)
    return (await (await send({}, 'POST', '/runner/pair', { code, name, os: 'Linux' })).json()) as Paired
  }
  const desktop = await pair(owner, 'Desktop')
  const laptop = await pair(member, 'Laptop')
  for (const { token } of [desktop, laptop]) {
    const by = { authorization: `Bearer ${token}` }
    const at = new Date(Math.floor(platform.clock.now().getTime() / 900_000) * 900_000).toISOString()
    assert.equal((await send(by, 'POST', '/runner/poll', { agents: [], running: [], version: LATEST_RUNNER_VERSION, hub: { rev: null, on: true, state: { address: '100.64.0.9:47820', version: null, accounts: [], callers: [] } } })).status, 200)
    assert.equal((await send(by, 'POST', '/runner/hub/usage', { ledger: 'ledger-one', days: [{ day: at.slice(0, 10), totals: [TOTAL] }], hours: [{ at, tokens: 5, requests: 1 }] })).status, 200)
  }
  const kept = async ({ machineId }: Paired) => Promise.all(TABLES.map(async ([table, column]) => [table, (await platform.db.query(`select 1 from ${table} where ${column} = $1`, [machineId])).rowCount > 0]))
  const [stored, nothing] = [true, false].map(is => TABLES.map(([table]) => [table, is]))
  const asked = (who: TestSignIn, { machineId }: Paired) => Promise.all(ROUTES.map(async ([method, path, body]) => [`${method} ${path}`, (await call(who, method, `/machines/${machineId}${path}`, body)).status]))
  const nobody = ROUTES.map(([method, path]) => [`${method} ${path}`, 404])
  for (const role of ['Admin', 'Member'] as const) {
    await people.setRole(member.accountId, role)
    assert.deepEqual([await asked(member, desktop), await asked(member, laptop), await asked(owner, laptop)], [nobody, nobody, nobody], role)
    for (const [path, status] of await asked(owner, desktop)) assert.ok(Number(status) < 300, `${path} ${status}`)
  }
  assert.deepEqual([await kept(desktop), await kept(laptop)], [stored, nothing])
  const { rows: turned } = await platform.db.query<{ machine_id: MachineId }>('select machine_id from machines_hubs where turned_at is not null')
  assert.deepEqual(turned, [{ machine_id: desktop.machineId }])
})
