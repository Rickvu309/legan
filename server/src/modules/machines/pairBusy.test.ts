import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { type AccountId, type Module, type Tx } from '../../platform/index.ts'
import { NO_MIGRATIONS, testApp, untilWaiting, waitFor } from '../../platform/testing/index.ts'
import { identity, testSignIn } from '../identity/index.ts'
import { workspace } from '../workspace/index.ts'
import { LATEST_RUNNER_VERSION, machines, setPollHold, type MachinesHandle } from './index.ts'

type Paired = { status: number; error?: { code: string }; token?: string; machineId?: string }

async function setup(t: TestContext) {
  let opened: MachinesHandle | undefined
  const probe: Module = {
    name: 'probe',
    migrations: NO_MIGRATIONS,
    start(_platform, use) {
      opened = use(machines)
      return {}
    },
  }
  const { app, platform } = await testApp([identity, workspace, machines, probe])
  t.after(() => platform.close())
  assert.ok(opened)
  const hub = opened
  setPollHold(platform, 0)
  const [{ accountId: from }, { accountId: to }] = [await testSignIn(app, platform), await testSignIn(app, platform)]
  const post = (path: string, body: unknown, token?: string) =>
    app.request(`/api${path}`, { method: 'POST', headers: { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }) }, body: JSON.stringify(body) })
  const code = async (account: AccountId) => (await hub.createPairingCode(account, account)).code
  const send = async (given: string, previousToken?: string): Promise<Paired> => {
    const res = await post('/runner/pair', { code: given, name: 'Studio', os: 'Linux', previousToken })
    return { status: res.status, ...((await res.json()) as Omit<Paired, 'status'>) }
  }
  const first = await send(await code(from))
  assert.ok(first.token && first.machineId)
  const poll = async (token: string) => (await post('/runner/poll', { agents: [], running: [], version: LATEST_RUNNER_VERSION }, token)).status
  assert.equal(await poll(first.token), 200)
  const computersOf = async (account: AccountId) => (await hub.list(account)).map(({ id }) => id)
  return { platform, from, to, code, send, poll, computersOf, old: { token: first.token, machineId: first.machineId } }
}

function attempts(db: { tx: unknown }, last: () => void = () => {}) {
  const real = db.tx as (work: (tx: Tx) => Promise<unknown>, limits?: unknown) => Promise<unknown>
  let count = 0
  db.tx = (work: (tx: Tx) => Promise<unknown>, limits?: unknown) => real.call(db, async tx => {
    let pairs = false
    const query: Tx['query'] = (sql, params) => {
      if (sql.startsWith('update machines_pairing_codes')) pairs = true
      return tx.query(sql, params)
    }
    try {
      const result = await work({ ...tx, query })
      if (pairs) last()
      return result
    } finally {
      if (pairs) count++
    }
  }, limits)
  return () => {
    db.tx = real
    return count
  }
}

const lockWorkspace = (tx: Tx, account: AccountId) => tx.query("select pg_advisory_xact_lock(hashtextextended('workspace:' || $1, 0))", [account])

test('a computer that moves while something else holds both workspaces is paired at the next attempt', async t => {
  const s = await setup(t)
  const given = await s.code(s.to)
  const pairing = Promise.withResolvers<Paired>()
  const ends: number[] = []
  setPollHold(s.platform, 20_000)
  const written = async () => (await s.platform.db.query<{ version: string }>('select xmin::text as version from machines_computers where id = $1', [s.old.machineId])).rows[0]?.version
  const before = await written()
  const waiting = s.poll(s.old.token).then(status => void ends.push(status))
  await waitFor('the poll to be written down', async () => await written() !== before)
  let stop: (() => number) | undefined
  await s.platform.db.tx(async tx => {
    await tx.query("set local deadlock_timeout = '20s'")
    await lockWorkspace(tx, s.to)
    stop = attempts(s.platform.db)
    s.send(given, s.old.token).then(pairing.resolve, pairing.reject)
    await untilWaiting(s.platform, 1)
    await lockWorkspace(tx, s.from)
    await untilWaiting(s.platform, 1)
    assert.deepEqual([stop?.(), ends], [1, []])
  })
  const moved = await pairing.promise
  await waiting
  setPollHold(s.platform, 0)
  assert.deepEqual([moved.status, ends], [200, [401]])
  assert.ok(moved.token && moved.machineId)
  assert.deepEqual([await s.computersOf(s.from), await s.computersOf(s.to)], [[], [moved.machineId]])
  assert.deepEqual([await s.poll(s.old.token), await s.poll(moved.token)], [401, 200])
  assert.equal((await s.send(given)).status, 400)
})

test('a pairing that never gets through asks to be tried again, and changes neither the code nor the computer', async t => {
  const s = await setup(t)
  const given = await s.code(s.to)
  const stop = attempts(s.platform.db, () => {
    throw Object.assign(new Error('Two waited for each other.'), { code: '40P01' })
  })
  const busy = await s.send(given, s.old.token)
  assert.equal(stop(), 3)
  assert.deepEqual([busy.status, busy.error?.code], [503, 'pairing_busy'])
  assert.deepEqual([await s.computersOf(s.from), await s.computersOf(s.to)], [[s.old.machineId], []])
  assert.equal(await s.poll(s.old.token), 200)
  const moved = await s.send(given, s.old.token)
  assert.equal(moved.status, 200)
  assert.deepEqual([await s.computersOf(s.from), await s.computersOf(s.to)], [[], [moved.machineId]])
})
