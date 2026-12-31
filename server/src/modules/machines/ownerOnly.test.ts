import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AccountId, MachineId, Module } from '../../platform/index.ts'
import { NO_MIGRATIONS, testApp } from '../../platform/testing/index.ts'
import { identity, testSignIn, type TestSignIn } from '../identity/index.ts'
import { membersFor } from '../identity/testing/members.ts'
import { workspace, type WorkspaceHandle } from '../workspace/index.ts'
import { LATEST_RUNNER_VERSION, machines, setPollHold } from './index.ts'

type Paired = { token: string; machineId: MachineId }

const TOTAL = { caller: 'by-hand-1', account: 'acc-1', model: 'claude-opus-5-6', kind: null, fresh: 1, cached: 1, written: 1, output: 2, requests: 1, notCounted: 0 }

const ROUTES: Array<[string, string, object?]> = [
  ['GET', '/on-times'],
  ['GET', '/hub/hours?zone=UTC'],
  ['GET', '/hub/requests'],
  ['GET', '/hub/plan'],
  ['GET', '/hub/accounts'],
  ['POST', '/hub/requests', { action: 'hub_on' }],
  ['GET', '/tailscale'],
  ['POST', '/tailscale/sign-in'],
  ['POST', '/tailscale/link'],
  ['GET', '/stays-on'],
]
const TABLES = [
  ['machines_hubs', 'machine_id'],
  ['machines_hub_usage', 'hub_id'],
  ['machines_hub_hours', 'hub_id'],
  ['machines_on_times', 'machine_id'],
  ['machines_hub_requests', 'machine_id'],
  ['machines_tailscale_sign_ins', 'machine_id'],
  ['machines_stays_on', 'machine_id'],
] as const

const yes = { state: 'yes', why: null, fix: null }
const STAYS_ON = { sleep: yes, restart: yes, power: yes, battery: false }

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
    assert.equal((await send(by, 'POST', '/runner/poll', { agents: [], running: [], version: LATEST_RUNNER_VERSION, staysOn: STAYS_ON, hub: { rev: null, on: true, state: { address: '100.64.0.9:47820', version: null, accounts: [], callers: [] } } })).status, 200)
    assert.equal((await send(by, 'POST', '/runner/hub/usage', { ledger: 'ledger-one', days: [{ day: at.slice(0, 10), totals: [TOTAL] }], hours: [{ at, tokens: 5, requests: 1 }] })).status, 200)
  }
  assert.equal((await call(owner, 'POST', `/machines/${desktop.machineId}/tailscale/sign-in`)).status, 202)
  const { rows: [request] } = await platform.db.query<{ id: string }>("select id from machines_hub_requests where machine_id = $1 and action = 'tailscale_sign_in'", [desktop.machineId])
  for (const [{ token }, status] of [[desktop, 204], [laptop, 409]] as const) {
    const by = { authorization: `Bearer ${token}` }
    if (status === 204) assert.equal((await send(by, 'POST', '/runner/hub/requests/start', { request: request!.id })).status, 200)
    assert.equal((await send(by, 'POST', '/runner/hub/tailscale', { request: request!.id, step: 'link', link: 'https://login.tailscale.com/a/madeup0000001' })).status, status)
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
  const plan = async (who: TestSignIn, { machineId }: Paired) => (await call(who, 'PUT', '/hub-plan', { hub: machineId, computers: [] })).status
  assert.deepEqual([await plan(member, laptop), await plan(member, desktop), await plan(owner, laptop), await plan(owner, desktop)], [404, 404, 404, 200])
  assert.deepEqual([await kept(desktop), await kept(laptop)], [stored, nothing])
  const { rows: turned } = await platform.db.query<{ machine_id: MachineId }>('select machine_id from machines_hubs where turned_at is not null or turned is not null')
  assert.deepEqual(turned, [{ machine_id: desktop.machineId }])
})

test('a hub that moves into a joined workspace leaves nothing there: its report is not kept, what was kept is removed, and at home it and the teammate’s hub it uses are kept', async t => {
  let records: WorkspaceHandle | undefined
  const probe: Module = {
    name: 'probe',
    migrations: NO_MIGRATIONS,
    start(_platform, uses) {
      records = uses(workspace)
      return {}
    },
  }
  const started = t.mock.method(machines, 'start')
  const { app, platform } = await testApp([identity, workspace, machines, probe], { hub: { mode: 'on' } })
  t.after(() => platform.close())
  const computers = started.mock.calls[0]!.result!
  setPollHold(platform, 0)
  const owner = await testSignIn(app, platform, 'owner@example.test')
  const member = await testSignIn(app, platform, 'member@example.test')
  const joined = owner.accountId
  platform.config.invitesOpenFor = new Set([joined])
  const send = async (headers: Record<string, string>, path: string, body: object) => {
    const answer = await app.request(`/api${path}`, { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify(body) })
    assert.ok(answer.status < 300, `${path} ${answer.status}`)
    return answer
  }
  for (const [who, name] of [[owner, 'Studio'], [member, 'Orchard']] as const) await send(who.headers, '/auth/workspace', { name })
  const people = membersFor(platform.db, joined)
  await people.allowSeveral()
  await people.join(member.accountId, 'Member')
  const pair = async (at: AccountId, previousToken?: string) => {
    const { code } = await computers.createPairingCode(at, member.accountId)
    return (await (await send({}, '/runner/pair', { code, name: 'Laptop', os: 'Linux', ...(previousToken && { previousToken }) })).json()) as Paired
  }
  const guest = { id: 'guest_quarry', by: 'code', name: 'Quarry visitor', computer: 'Quarry laptop', lastUsedAt: null, limit: null, used: null, reached: false, change: null }
  const state = { address: '100.64.0.9:47820', version: null, accounts: [{ id: 'quarry-1', label: 'Quarry key', kind: 'key', form: 'anthropic', on: true }], callers: [], guests: [guest] }
  const uses = { mark: 'guest_other', name: 'Mira', state: 'answers', forms: [{ form: 'anthropic', kind: 'key' }] }
  const day = platform.clock.now().toISOString().slice(0, 10)
  const report = async ({ token }: Paired) => {
    const by = { authorization: `Bearer ${token}` }
    await send(by, '/runner/poll', { agents: [], running: [], version: LATEST_RUNNER_VERSION, hub: { rev: null, on: true, state, uses } })
    await send(by, '/runner/hub/usage', { ledger: 'ledger-one', names: { guest_quarry: 'Quarry visitor' }, days: [{ day, totals: [{ ...TOTAL, caller: 'guest_quarry' }] }], hours: [] })
    await send(by, '/runner/hub/used', { mark: 'guest_other', name: 'Mira', ledger: 'ledger-one', days: [{ day, totals: [{ model: 'claude-opus-5-6', kind: null, fresh: 1, cached: 1, written: 1, output: 2, requests: 1, notCounted: 0 }] }] })
  }
  const kept = async ({ machineId }: Paired) => {
    const found: string[] = []
    for (const [table, column] of [['machines_hubs', 'machine_id'], ['machines_hub_usage', 'hub_id'], ['machines_hub_uses', 'machine_id'], ['machines_hub_used', 'machine_id']] as const) {
      if ((await platform.db.query(`select 1 from ${table} where ${column} = $1`, [machineId])).rowCount) found.push(table)
    }
    return found
  }
  const shown = async (at: AccountId) => (await records!.snapshot(at)).records.filter(({ collection }) => collection === 'hubs' || collection === 'hubUses').map(({ collection, data }) => [collection, (data as { machine: string }).machine])
  const all = ['machines_hubs', 'machines_hub_usage', 'machines_hub_uses', 'machines_hub_used']

  const home = await pair(member.accountId)
  await report(home)
  assert.deepEqual(await kept(home), all)
  assert.deepEqual((await shown(member.accountId)).toSorted(), [['hubUses', home.machineId], ['hubs', home.machineId]])

  const moved = await pair(joined, home.token)
  await report(moved)
  assert.deepEqual(await kept(moved), [])
  assert.deepEqual(await shown(joined), [])

  const at = (id: AccountId) => platform.db.query('update machines_computers set owner_id = $2 where id = $1', [moved.machineId, id])
  await at(joined)
  await report(moved)
  assert.deepEqual(await kept(moved), all)
  await at(member.accountId)
  await report(moved)
  assert.deepEqual(await kept(moved), [])
  assert.deepEqual(await shown(joined), [])
})
