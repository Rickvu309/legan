import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test, type TestContext } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import type { WorkFailure } from '../../../../shared/index.ts'
import { newId, type AccountId, type MachineId, type Module } from '../../platform/index.ts'
import { NO_MIGRATIONS, testApp } from '../../platform/testing/index.ts'
import { identity, testSignIn } from '../identity/index.ts'
import { workspace, type WorkspaceHandle } from '../workspace/index.ts'
import { LATEST_RUNNER_VERSION, machines, setPollHold, type MachinesHandle } from './index.ts'
import { CODE_FROM, oneBefore, ownedBy } from './testing/install.ts'

const CALLER = '100.64.0.7'
const HOLDER = '100.64.0.9:47810'
const REPOSITORY = 'github.com/acme/app'
const COMMIT = 'a'.repeat(40)
const MINUTE = 60_000

type Paired = { token: string; machineId: MachineId }
type Answer = { status: number; text: string; body: { error?: { code: string; message: string }; proof?: string; address?: string; computer?: string; repository?: string; commit?: string } }

const by = (machine: Paired) => ({ authorization: `Bearer ${machine.token}` })

async function setup(t: TestContext) {
  let handles: { computers: MachinesHandle; records: WorkspaceHandle } | undefined
  const gate: { refusal: { reason: WorkFailure; error: string } | null } = { refusal: null }
  const probe: Module = {
    name: 'probe',
    migrations: NO_MIGRATIONS,
    start(_platform, use) {
      handles = { computers: use(machines), records: use(workspace) }
      handles.computers.workSwitch(async () => null)
      handles.computers.buildGate(async () => gate.refusal)
      return {}
    },
  }
  const { app, platform } = await testApp([identity, workspace, machines, probe])
  t.after(() => platform.close())
  if (!handles) throw new Error('machines did not start')
  const { computers, records } = handles
  setPollHold(platform, 0)
  const send = async (path: string, headers: Record<string, string>, body: unknown): Promise<Answer> => {
    const res = await app.request(`/api/runner/${path}`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) })
    const text = await res.text()
    return { status: res.status, text, body: text ? (JSON.parse(text) as Answer['body']) : {} }
  }
  const pair = async (accountId: AccountId, name: string): Promise<Paired> => {
    const { code } = await computers.createPairingCode(accountId)
    return (await send('pair', {}, { code, name, os: 'Linux' })).body as unknown as Paired
  }
  const poll = (machine: Paired, address: string | null, version: string | null = LATEST_RUNNER_VERSION) =>
    send('poll', by(machine), { agents: [], running: [], ...(version && { version }), proxy: address && { address, name: null } })
  const owner = await testSignIn(app, platform)
  const [desktop, laptop, third] = [await pair(owner.accountId, 'Desktop'), await pair(owner.accountId, 'Laptop'), await pair(owner.accountId, 'Studio')]
  const awake = async () => {
    await poll(desktop, null)
    await poll(laptop, HOLDER)
    await poll(third, '100.64.0.11:47810')
  }
  await awake()
  const request = { run: newId('run'), owner: owner.accountId, person: owner.accountId, caller: desktop.machineId, holder: laptop.machineId, repository: REPOSITORY, commit: COMMIT }
  const issue = (over: Partial<typeof request> = {}) => platform.db.tx(tx => computers.code.issue(tx, { ...request, run: newId('run'), ...over }))
  const granted = async (over: Partial<typeof request> = {}) => {
    const issued = await issue(over)
    assert.ok('code' in issued, JSON.stringify(issued))
    return issued.code.grant
  }
  const open = (grant: string, over: object = {}, machine = desktop) => send('code/open', by(machine), { grant, address: CALLER, repository: REPOSITORY, commit: COMMIT, ...over })
  const redeem = (grant: string, over: object = {}, machine = laptop) => send('code/redeem', by(machine), { grant, address: CALLER, session: randomUUID(), ...over })
  const opened = async () => {
    const grant = await granted()
    assert.equal((await open(grant)).status, 200)
    return grant
  }
  return { app, platform, computers, records, gate, owner, desktop, laptop, third, awake, poll, pair, issue, granted, open, redeem, opened, send }
}

const denied = (answer: Answer, reason: string, words: RegExp = /./) => {
  assert.equal(answer.status, 403, answer.text)
  assert.equal(answer.body.error?.code, reason)
  assert.match(answer.body.error?.message ?? '', words)
  for (const fact of [COMMIT, REPOSITORY]) assert.ok(!answer.text.includes(fact), answer.text)
}
const failed = (issued: object, reason: string, words: RegExp = /./) => {
  assert.ok('reason' in issued && 'error' in issued, JSON.stringify(issued))
  assert.equal(issued.reason, reason)
  assert.match(String(issued.error), words)
}

test('a computer gets permission for one commit, and only the computer that has it learns which one it is, once', async t => {
  const { computers, platform, laptop, issue, open, redeem } = await setup(t)
  const issued = await issue()
  assert.ok('code' in issued)
  assert.deepEqual({ ...issued.code, grant: '' }, { machine: laptop.machineId, address: HOLDER, grant: '' })
  const { grant } = issued.code
  const { status, body } = await open(grant)
  assert.deepEqual([status, body.address, body.computer, body.proof?.length], [200, HOLDER, 'Laptop', 43])
  const session = randomUUID()
  const first = await redeem(grant, { session })
  assert.deepEqual([first.status, first.body], [200, { repository: REPOSITORY, commit: COMMIT, proof: body.proof }])
  assert.deepEqual((await redeem(grant, { session })).body, first.body)
  denied(await redeem(grant), 'grant_refused', /used already/)
  denied(await open(grant), 'grant_refused', /used already/)
  const run = newId('run')
  const ended = await issue({ run })
  assert.ok('code' in ended)
  await platform.db.tx(tx => computers.code.end(tx, run))
  denied(await open(ended.code.grant), 'grant_refused', /the build has ended/)
})

test('a permission for another commit, another repository or another computer is refused, and nothing tells if a commit exists', async t => {
  const { desktop, laptop, third, granted, open, redeem, opened } = await setup(t)
  const grant = await granted()
  const refusals = [
    await open(grant, { commit: 'b'.repeat(40) }), await open(grant, { repository: 'github.com/acme/other' }), await open(grant, {}, third), await open(grant, {}, laptop), await open(`lgg_${'x'.repeat(43)}`),
    await redeem(grant), await redeem(`lgg_${'x'.repeat(43)}`),
  ]
  assert.equal((await open(grant)).status, 200)
  refusals.push(await redeem(grant, {}, third), await redeem(grant, {}, desktop), await redeem(grant, { address: '100.64.0.66' }))
  for (const answer of refusals) {
    denied(answer, 'grant_refused')
    assert.equal(answer.text, refusals[0]?.text)
  }
  assert.equal((await redeem(grant)).status, 200)
  const several = await opened()
  assert.deepEqual((await Promise.all([redeem(several), redeem(several), redeem(several)])).map(({ status }) => status).toSorted(), [200, 403, 403])
})

test('a permission runs out ten minutes after it was given, and one minute after it was opened', async t => {
  const { platform, awake, granted, open, redeem } = await setup(t)
  const [early, late] = [await granted(), await granted()]
  platform.clock.advance(10 * MINUTE - 1)
  await awake()
  assert.equal((await open(early)).status, 200)
  platform.clock.advance(1)
  denied(await open(late), 'grant_refused', /ran out/)
  platform.clock.advance(MINUTE - 1)
  denied(await redeem(early), 'grant_refused', /ran out/)
  await awake()
  const soon = await granted()
  await open(soon)
  platform.clock.advance(MINUTE - 1)
  await awake()
  assert.equal((await redeem(soon)).status, 200)
})

test('one run has one permission that works, and none after it has ended', async t => {
  const { platform, computers, awake, issue, granted, open, redeem } = await setup(t)
  const live = async (run: string) => (await platform.db.query('select id from machines_code_grants where run_id = $1 and ended_at is null', [run])).rows.length
  for (let n = 0; n < 5; n++) {
    const run = newId('run')
    await Promise.all([issue({ run }), issue({ run }), issue({ run })])
    assert.equal(await live(run), 1)
  }
  const run = newId('run')
  const [older, newer] = [await granted({ run }), await granted({ run })]
  denied(await open(older), 'grant_refused', /used already/)
  assert.equal((await open(newer)).status, 200)
  await platform.db.tx(tx => computers.code.end(tx, run))
  denied(await redeem(newer), 'grant_refused', /the build has ended/)
  const again = newId('run')
  const grant = await granted({ run: again })
  await open(grant)
  const session = randomUUID()
  assert.equal((await redeem(grant, { session })).status, 200)
  await platform.db.tx(tx => computers.code.end(tx, again))
  denied(await redeem(grant, { session }), 'grant_refused', /the build has ended/)
  const soon = await granted()
  await open(soon)
  platform.clock.advance(MINUTE - 1)
  await awake()
  assert.equal((await open(soon)).status, 200)
  platform.clock.advance(1)
  denied(await redeem(soon), 'grant_refused', /ran out/)
})

test('a permission that is being ended waits for that, and is refused', async t => {
  const { platform, computers, granted, open, redeem } = await setup(t)
  const run = newId('run')
  const grant = await granted({ run })
  await open(grant)
  let answer: Promise<Answer> | undefined
  await platform.db.tx(async tx => {
    await computers.code.end(tx, run)
    answer = redeem(grant)
    await Promise.race([answer, sleep(500)])
  })
  assert.ok(answer)
  denied(await answer, 'grant_refused', /the build has ended/)
})

test('both computers belong to the same person, when the permission is given and each time it is used', async t => {
  const { platform, app, owner, desktop, laptop, issue, granted, open, redeem, opened, pair, poll } = await setup(t)
  const other = await testSignIn(app, platform, 'other@example.com')
  const theirs = await pair(other.accountId, 'Their laptop')
  await poll(theirs, '100.64.0.12:47810')
  failed(await issue({ holder: theirs.machineId }), 'grant_refused')
  failed(await issue({ caller: theirs.machineId }), 'grant_refused')
  failed(await issue({ holder: desktop.machineId }), 'grant_refused')
  const colleague = newId('acct')
  failed(await issue({ person: colleague }), 'grant_refused')
  for (const machine of [desktop, laptop]) {
    const [before, ready] = [await granted(), await opened()]
    await ownedBy(platform.db, machine.machineId, colleague)
    failed(await issue(), 'grant_refused')
    failed(await issue({ person: colleague }), 'grant_refused')
    denied(await open(before), 'grant_refused')
    denied(await redeem(ready), 'grant_refused')
    await ownedBy(platform.db, machine.machineId, owner.accountId)
    assert.equal((await redeem(ready)).status, 200)
  }
})

test('a computer that is offline, paused, too old, removed or has its proxy off gives and gets no code', async t => {
  const { platform, computers, owner, gate, desktop, laptop, awake, poll, issue, opened, redeem, granted, open } = await setup(t)
  const [before, ready] = [await granted(), await opened()]
  const both = async (reason: string, words: RegExp) => {
    failed(await issue(), reason, words)
    denied(await open(before), reason, words)
    denied(await redeem(ready), reason, words)
    await awake()
  }
  await poll(laptop, null)
  await both('proxy_off', /proxy is off on Laptop/)
  for (const [machine, address, name] of [[desktop, null, 'Desktop'], [laptop, HOLDER, 'Laptop']] as const) {
    for (const version of [oneBefore(CODE_FROM), null]) {
      await poll(machine, address, version)
      await both('runner_outdated', new RegExp(`${name} is too old`))
    }
  }
  await computers.setPaused(owner.accountId, laptop.machineId, true)
  await both('machine_paused', /Laptop is paused/)
  await computers.setPaused(owner.accountId, laptop.machineId, false)
  gate.refusal = { reason: 'factory_off', error: 'Building isn’t open here.' }
  await both('factory_off', /isn’t open/)
  gate.refusal = null
  assert.equal((await redeem(ready)).status, 200)
  platform.clock.advance(5 * MINUTE)
  await poll(desktop, null)
  failed(await issue(), 'machine_offline', /Laptop is offline/)
  await awake()
  const last = await opened()
  await computers.revoke(owner.accountId, desktop.machineId)
  failed(await issue(), 'machine_revoked', /Desktop was removed/)
  denied(await redeem(last), 'machine_revoked', /Desktop was removed/)
})

test('a computer that was paused after it took the build still gets the code for it', async t => {
  const { computers, owner, desktop, issue, granted, open, opened, redeem } = await setup(t)
  const [before, ready] = [await granted(), await opened()]
  await computers.setPaused(owner.accountId, desktop.machineId, true)
  assert.equal((await redeem(ready)).status, 200)
  assert.equal((await open(before)).status, 200)
  assert.ok('code' in await issue())
})

test('a permission is never stored, logged or synced in the clear, and only a device token reaches these routes', async t => {
  const { platform, records, owner, desktop, opened, redeem, send } = await setup(t)
  const grant = await opened()
  assert.equal((await redeem(grant)).status, 200)
  const { rows } = await platform.db.query('select * from machines_code_grants')
  assert.equal(rows.length, 1)
  for (const [place, value] of [['the table', rows], ['the logs', platform.logs], ['the workspace', await records.snapshot(owner.accountId)]] as const) assert.ok(!JSON.stringify(value).includes(grant), `${place} holds the grant`)
  for (const step of ['open', 'redeem']) {
    assert.equal((await send(`code/${step}`, owner.headers, {})).status, 401)
    assert.equal((await send(`code/${step}`, { ...owner.headers, ...by(desktop) }, {})).status, 403)
    assert.equal((await send(`code/${step}`, by(desktop), { grant })).status, 400)
  }
})
