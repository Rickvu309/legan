import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import type { DetectedAccount } from '../../../../shared/index.ts'
import { createDb, newId, startModules, type AccountId, type MachineId, type Module, type Platform, type Tx } from '../../platform/index.ts'
import { countAccount, eraseAccount, NO_MIGRATIONS, testApp, testPlatform } from '../../platform/testing/index.ts'
import { identity, testSignIn } from '../identity/index.ts'
import { workspace, type WorkspaceHandle } from '../workspace/index.ts'
import { LATEST_RUNNER_VERSION, machines, setPollHold, type MachinesHandle } from './index.ts'

const SIGN_IN: DetectedAccount = { agent: 'claude', method: 'claude.ai', plan: 'max', label: 'm•••@e•••.com', fingerprint: 'a'.repeat(64), expiresAt: null }
const ADDRESS = { id: 'src-one', agent: 'claude', name: 'Attic model', kind: 'key', host: 'ai.example.net:8000', model: null, rev: 1, problem: null }

type Paired = { status: number; error?: { code: string }; token?: string; machineId?: string; sameAccount?: boolean }

const off = (machineId: string) => [['agentAccounts', machineId, 'disconnected'], ['aiSources', machineId, 'off']]

const until = async (what: string, check: () => boolean | Promise<boolean>) => {
  for (const end = Date.now() + 5000; !(await check()); await new Promise(resolve => setTimeout(resolve, 10))) assert.ok(Date.now() < end, what)
}

async function setup(t: TestContext) {
  const opened: { hub?: MachinesHandle; records?: WorkspaceHandle } = {}
  const probe: Module = {
    name: 'probe',
    migrations: NO_MIGRATIONS,
    start(_platform, use) {
      Object.assign(opened, { hub: use(machines), records: use(workspace) })
      return {}
    },
  }
  const { app, platform } = await testApp([identity, workspace, machines, probe])
  t.after(() => platform.close())
  const { hub, records } = opened
  assert.ok(hub && records)
  setPollHold(platform, 0)
  const { accountId, headers } = await testSignIn(app, platform)
  Object.assign(platform.config, { router: true, ownSourcesFor: { mode: 'on', accounts: new Set<string>() } })
  const call = (method: string, path: string, by: Record<string, string>, body?: unknown) =>
    app.request(`/api${path}`, { method, headers: { ...by, ...(body !== undefined && { 'content-type': 'application/json' }) }, ...(body !== undefined && { body: JSON.stringify(body) }) })
  const code = async (account: AccountId = accountId, owner = account) => (await hub.createPairingCode(account, owner)).code
  const send = async (with_: string, previousToken?: string): Promise<Paired> => {
    const res = await call('POST', '/runner/pair', {}, { code: with_, name: 'Studio', os: 'Linux', previousToken })
    return { status: res.status, ...((await res.json()) as Omit<Paired, 'status'>) }
  }
  const pair = async (previousToken?: string) => {
    const { status, token, machineId, sameAccount } = await send(await code(), previousToken)
    assert.equal(status, 200)
    assert.ok(token && machineId)
    return { token, machineId, sameAccount }
  }
  const poll = (token: string) =>
    call('POST', '/runner/poll', { authorization: `Bearer ${token}` }, { agents: [], running: [], version: LATEST_RUNNER_VERSION, accounts: [SIGN_IN], sources: [ADDRESS] })
  const report = async (token: string) => {
    const res = await poll(token)
    assert.equal(res.status, 200)
    return res.text()
  }
  const lost = async (previousToken?: string) => {
    const { db } = platform
    const { tx } = db
    const given = await code()
    db.tx = (async (fn: (tx: Tx) => Promise<unknown>) => {
      db.tx = tx
      await tx(fn)
      throw new Error('The answer got lost.')
    }) as typeof tx
    assert.equal((await send(given, previousToken)).status, 500)
    db.tx = tx
    assert.equal((await send(given, previousToken)).status, 400)
  }
  const shown = async (person?: AccountId) => (await records.snapshot(accountId, person)).records
  const listed = async () => (await hub.list(accountId)).map(({ id }) => id as string).toSorted()
  const choices = async () => (await shown())
    .filter(r => r.collection === 'agentAccounts' || r.collection === 'aiSources')
    .map(r => [r.collection, r.data?.['machineId'] ?? r.data?.['machine'], r.data?.['state']])
    .toSorted()
  const limit = async (machineId: string, atOnce: number) => assert.equal((await call('PUT', `/machines/${machineId}/at-once`, headers, { atOnce })).status, 200)
  const linked = async () => {
    const first = await pair()
    await report(first.token)
    const all = await shown()
    const [account, source] = ['agentAccounts', 'aiSources'].map(name => all.find(r => r.collection === name)?.id)
    assert.equal((await call('DELETE', `/machines/${first.machineId}/accounts/${account}`, headers)).status, 204)
    assert.equal((await call('PUT', `/machines/${first.machineId}/sources/${source}`, headers, { on: false })).status, 204)
    assert.deepEqual(await choices(), off(first.machineId))
    return first
  }
  return { app, platform, hub, accountId, headers, call, code, send, pair, poll, report, lost, shown, listed, choices, limit, linked }
}

test('pairing again keeps what the person switched off, also when the answer to the pairing before got lost', async t => {
  const s = await setup(t)
  const first = await s.linked()
  const again = await s.pair(first.token)
  await s.report(again.token)
  assert.deepEqual([await s.listed(), await s.choices()], [[again.machineId], off(again.machineId)])

  await s.lost(again.token)
  assert.equal((await s.poll(again.token)).status, 401)
  const next = await s.pair(again.token)
  assert.equal(next.sameAccount, true)
  const answer = await s.report(next.token)
  assert.deepEqual([await s.listed(), await s.choices()], [[next.machineId], off(next.machineId)])
  assert.doesNotMatch(answer + JSON.stringify(await s.shown()) + JSON.stringify(await s.hub.list(s.accountId)), /replaced/)
})

test('however many answers get lost in a row, the key the computer still has finds the newest entry', async t => {
  const s = await setup(t)
  const first = await s.linked()
  await s.lost(first.token)
  await s.lost(first.token)
  const next = await s.pair(first.token)
  await s.report(next.token)
  assert.deepEqual([await s.listed(), await s.choices()], [[next.machineId], off(next.machineId)])
})

test('nothing is taken over without a valid new code, for another account, or for another owner', async t => {
  const s = await setup(t)
  const first = await s.linked()
  await s.lost(first.token)
  const [left] = await s.listed()
  assert.ok(left)
  const staysAsItWas = async () => assert.deepEqual([(await s.listed()).includes(left), (await s.choices()).filter(([, machine]) => machine === left).length], [true, 2])

  assert.equal((await s.send('WRONGCDE', first.token)).status, 400)
  await staysAsItWas()
  for (const given of [await s.code(newId('acct')), await s.code(s.accountId, newId('acct'))]) {
    const plain = await s.send(given, first.token)
    assert.deepEqual([plain.status, plain.sameAccount, Object.keys(plain).toSorted()], [200, false, ['machineId', 'sameAccount', 'status', 'token']])
    await staysAsItWas()
  }
})

test('an entry that has reported once is a computer of its own and keeps what it has', async t => {
  const s = await setup(t)
  const first = await s.linked()
  const working = await s.pair(first.token)
  await s.report(working.token)
  const other = await s.pair(first.token)
  assert.equal(other.sameAccount, true)
  assert.deepEqual([await s.listed(), await s.choices()], [[working.machineId, other.machineId].toSorted(), off(working.machineId)])
  assert.equal((await s.poll(working.token)).status, 200)
})

test('an entry whose record is deleted leaves the old key pairing as before', async t => {
  const s = await setup(t)
  const first = await s.linked()
  await s.lost(first.token)
  const [left] = await s.listed()
  assert.equal((await s.platform.db.query('delete from machines_computers where id = $1', [left])).rowCount, 1)
  const next = await s.pair(first.token)
  assert.deepEqual([next.sameAccount, await s.listed()], [true, [next.machineId]])
})

for (const { ahead, pauseAfter, waits } of [
  { ahead: 'the first report', pauseAfter: 'update machines_computers set last_seen_at', waits: 'order by revoked_at is null, id for update' },
  { ahead: 'the pairing', pauseAfter: 'last_seen_at is null', waits: 'update machines_computers set last_seen_at' },
]) {
  test(`a first report and a pairing at the same moment end one way: ${ahead} comes first`, async t => {
    const s = await setup(t)
    const first = await s.linked()
    const left = await s.pair(first.token)
    const given = await s.code()
    const { db } = s.platform
    const { tx } = db
    const gate = Promise.withResolvers<void>()
    let isHeld = false
    db.tx = ((fn: (tx: Tx) => Promise<unknown>) => tx(inner => fn({
      beforeCommit: inner.beforeCommit,
      afterCommit: inner.afterCommit,
      query: (async (sql: string, params?: unknown[]) => {
        const result = await inner.query(sql, params)
        if (!isHeld && sql.includes(pauseAfter)) {
          isHeld = true
          await gate.promise
        }
        return result
      }) as typeof inner.query,
    }))) as typeof tx
    const starts = [async () => (await s.poll(left.token)).status, () => s.send(given, first.token)]
    if (ahead === 'the pairing') starts.reverse()
    const one = starts[0]!()
    let two: ReturnType<(typeof starts)[number]> | undefined
    try {
      await until(`${ahead} did not hold the row`, () => isHeld)
      two = starts[1]!()
      await until('the other one did not wait for it', async () => (await db.query("select 1 from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock' and position($1 in query) > 0", [waits])).rowCount === 1)
    } finally {
      isHeld = true
      gate.resolve()
      await Promise.allSettled([one, two])
      db.tx = tx
    }
    const answers = await Promise.all([one, two])
    const paired = answers.find(answer => typeof answer === 'object')
    assert.equal(paired?.status, 200)
    assert.ok(paired.machineId && paired.token)
    if (ahead === 'the first report') {
      assert.ok(answers.includes(200))
      assert.deepEqual([await s.listed(), await s.choices()], [[left.machineId, paired.machineId].toSorted(), off(left.machineId)])
    } else {
      assert.ok(answers.includes(401))
      await s.report(paired.token)
      assert.deepEqual([await s.listed(), await s.choices()], [[paired.machineId], off(paired.machineId)])
    }
  })
}

function whileQueries({ db }: Pick<Platform, 'db'>, after: (sql: string) => Promise<void>) {
  const { tx } = db
  db.tx = ((fn: (tx: Tx) => Promise<unknown>) => tx(inner => fn({
    beforeCommit: inner.beforeCommit,
    afterCommit: inner.afterCommit,
    query: (async (sql: string, params?: unknown[]) => {
      const result = await inner.query(sql, params)
      await after(sql)
      return result
    }) as typeof inner.query,
  }))) as typeof tx
  return () => { db.tx = tx }
}

const waiting = async ({ db }: Pick<Platform, 'db'>) => (await db.query("select 1 from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'")).rowCount

for (const ahead of ['earlier', 'newer'] as const) {
  test(`two pairings of one computer at the same moment both finish: the one with the ${ahead} key comes first`, async t => {
    const s = await setup(t)
    const first = await s.linked()
    const second = await s.pair(first.token)
    const keys = ahead === 'earlier' ? [first.token, second.token] : [second.token, first.token]
    const codes = [await s.code(), await s.code()]
    const gate = Promise.withResolvers<void>()
    let isHeld = false
    const restore = whileQueries(s.platform, async sql => {
      if (isHeld || !sql.includes('where token_hash = $1 for update')) return
      isHeld = true
      await gate.promise
    })
    const sent = [s.send(codes[0]!, keys[0])]
    try {
      await until('the first pairing did not hold its entry', () => isHeld)
      sent.push(s.send(codes[1]!, keys[1]))
      await until('the second pairing did not wait', async () => (await waiting(s.platform)) === 1)
    } finally {
      isHeld = true
      gate.resolve()
      await Promise.allSettled(sent)
      restore()
    }
    const [one, two] = await Promise.all(sent)
    assert.deepEqual([one?.status, two?.status], [200, 200])
    assert.ok(two?.token && two.machineId)
    await s.report(two.token)
    assert.deepEqual([await s.listed(), await s.choices()], [[two.machineId], off(two.machineId)])
  })
}

test('a pairing holds every entry of its computer before it adds one, however many pairings it waited for', async t => {
  const s = await setup(t)
  const first = await s.linked()
  const codes = [await s.code(), await s.code(), await s.code()]
  const gate = Promise.withResolvers<void>()
  let isHeld = false
  const free: string[][] = []
  const restore = whileQueries(s.platform, async sql => {
    if (sql.startsWith('insert into machines_computers')) free.push((await s.platform.db.query<{ id: string }>('select id from machines_computers where account_id = $1 for update skip locked', [s.accountId])).rows.map(({ id }) => id))
    if (isHeld || !sql.includes('where token_hash = $1 for update')) return
    isHeld = true
    await gate.promise
  })
  const sent = [s.send(codes[0]!, first.token)]
  try {
    await until('the first pairing did not hold its entry', () => isHeld)
    sent.push(...codes.slice(1).map(code => s.send(code, first.token)))
    await until('the other two did not wait', async () => (await waiting(s.platform)) === 2)
  } finally {
    isHeld = true
    gate.resolve()
    await Promise.allSettled(sent)
    restore()
  }
  assert.deepEqual((await Promise.all(sent)).map(({ status }) => status), [200, 200, 200])
  assert.deepEqual(free, [[], [], []])
  assert.equal((await s.listed()).length, 1)
})

test('a pairing that could not be saved leaves everything as it was, and the same command works the second time', async t => {
  const s = await setup(t)
  const first = await s.linked()
  const code = await s.code()
  const restore = whileQueries(s.platform, async sql => {
    if (sql.startsWith('update machines_computers set replaced_by')) throw new Error('The pairing could not be saved.')
  })
  assert.equal((await s.send(code, first.token)).status, 500)
  restore()
  assert.deepEqual([await s.listed(), await s.choices()], [[first.machineId], off(first.machineId)])
  await s.report(first.token)
  const { status, machineId, sameAccount } = await s.send(code, first.token)
  assert.ok(machineId)
  assert.deepEqual([status, sameAccount, await s.listed()], [200, true, [machineId]])
})

test('a paused computer stays paused and keeps its limit when it is paired again, also after lost answers', async t => {
  const s = await setup(t)
  const first = await s.pair()
  await s.report(first.token)
  const id = first.machineId as MachineId
  const paused = await s.hub.setPaused(s.accountId, id, true)
  assert.ok(paused?.pausedAt)
  await s.limit(first.machineId, 1)
  const pausedAt = paused.pausedAt
  const holds = async (machineId: string, why: string) => {
    const [listed] = await s.hub.list(s.accountId)
    assert.deepEqual([listed?.id, listed?.pausedAt, listed?.atOnce], [machineId, pausedAt, 1], why)
    const page = (await s.shown()).filter(r => r.collection === 'computers').map(r => [r.id, r.data?.['pausedAt'], r.data?.['atOnce']])
    assert.deepEqual(page, [[machineId, pausedAt, 1]], why)
  }

  s.platform.clock.advance(60_000)
  const changes: string[] = []
  s.hub.onChange(async (_tx, _machine, change) => void changes.push(change))
  const again = await s.pair(first.token)
  await holds(again.machineId, 'before its first report')
  await s.report(again.token)
  await holds(again.machineId, 'after its first report')

  await s.lost(again.token)
  await s.lost(again.token)
  const next = await s.pair(again.token)
  await s.report(next.token)
  await holds(next.machineId, 'after two lost answers')
  assert.deepEqual(changes, ['revoked', 'revoked', 'revoked', 'revoked'])
})

test('a computer that is paired again says nothing of a version it didn’t take until its runner reports it', async t => {
  const s = await setup(t)
  const first = await s.pair()
  const fact = { version: LATEST_RUNNER_VERSION, why: 'not_started' }
  const says = async (token: string) => assert.equal((await s.call('POST', '/runner/poll', { authorization: `Bearer ${token}` }, { agents: [], running: [], version: '0.0.2', notTaken: fact })).status, 200)
  const shown = async () => (await s.hub.list(s.accountId)).map(({ id, notTaken }) => [id, notTaken])
  await says(first.token)
  assert.deepEqual(await shown(), [[first.machineId, fact]])
  const again = await s.pair(first.token)
  assert.equal(again.sameAccount, true)
  assert.deepEqual(await shown(), [[again.machineId, undefined]])
  await says(again.token)
  assert.deepEqual(await shown(), [[again.machineId, fact]])
})

test('a first pairing, another account and another owner start running with the usual limit', async t => {
  const s = await setup(t)
  for (const [account, owner] of [[newId('acct'), null], [s.accountId, newId('acct')]] as const) {
    const first = await s.pair()
    assert.deepEqual((await s.hub.list(s.accountId)).filter(c => c.id === first.machineId).map(c => [c.pausedAt, c.atOnce]), [[null, 2]])
    await s.hub.setPaused(s.accountId, first.machineId as MachineId, true)
    await s.limit(first.machineId, 1)
    const other = await s.send(await s.code(account, owner ?? account), first.token)
    assert.deepEqual([other.status, other.sameAccount], [200, false])
    assert.deepEqual((await s.hub.list(account)).filter(c => c.id === other.machineId).map(c => [c.pausedAt, c.atOnce]), [[null, 2]])
  }
})

test('erasing an account whose computer was paired again leaves none of its entries', async t => {
  const s = await setup(t)
  const first = await s.linked()
  await s.lost(first.token)
  await s.lost(first.token)
  const own = await testPlatform({ database: s.platform.database, start: s.platform.clock.now() })
  t.after(() => own.close())
  const handles = startModules([identity, workspace, machines], own)
  const platform = { db: own.db, log: own.log, files: s.platform.files }
  assert.equal((await countAccount(platform, handles, s.accountId)).rows['machines_computers'], 3)
  await eraseAccount(platform, handles, s.accountId, { settleMs: 0, stopMs: 0 })
  assert.deepEqual(await countAccount(platform, handles, s.accountId), { rows: {}, rawMails: 0 })
  assert.equal((await s.platform.db.query('select 1 from machines_computers')).rowCount, 0)
})

const AGAIN = [409, { error: { code: 'computer_paired_again', message: 'It was connected again after you opened this page. To remove it, open it from the list of computers.' } }]

for (const reports of [true, false]) test(`a removal from a page that was opened before the computer was paired again says that it was not removed${reports ? '' : ', also when it has not reported yet'}`, async t => {
  const s = await setup(t)
  const first = await s.linked()
  const again = await s.pair(first.token)
  if (reports) await s.report(again.token)
  const res = await s.call('DELETE', `/machines/${first.machineId}`, s.headers)
  assert.deepEqual([res.status, await res.json()], AGAIN)
  assert.deepEqual(await s.listed(), [again.machineId])
  for (const id of [again.machineId, again.machineId, first.machineId]) assert.equal((await s.call('DELETE', `/machines/${id}`, s.headers)).status, 204)
  assert.deepEqual(await s.listed(), [])
})

test('a second removal from the same page leaves a computer that was linked again in between', async t => {
  const s = await setup(t)
  const remove = (machineId: string) => s.call('DELETE', `/machines/${machineId}`, s.headers)
  const first = await s.linked()
  assert.equal((await remove(first.machineId)).status, 204)
  assert.deepEqual(await s.listed(), [])
  const wanted = await s.pair(first.token)
  await s.report(wanted.token)
  await remove(first.machineId)
  assert.deepEqual(await s.listed(), [wanted.machineId])

  const next = await s.pair(wanted.token)
  await s.report(next.token)
  await remove(wanted.machineId)
  const last = await s.pair(next.token)
  await s.report(last.token)
  await remove(wanted.machineId)
  assert.deepEqual(await s.listed(), [last.machineId])
  assert.equal((await s.poll(last.token)).status, 200)
})

test('a removal says nothing of a computer in another account, also when it was paired again', async t => {
  const s = await setup(t)
  const other = await testSignIn(s.app, s.platform, 'binh@example.com')
  const first = await s.linked()
  const again = await s.pair(first.token)
  for (const id of [first.machineId, again.machineId]) assert.equal((await s.call('DELETE', `/machines/${id}`, other.headers)).status, 404)
  assert.deepEqual(await s.listed(), [again.machineId])
})

test('a removal that waits for a pairing of the same computer says that it was not removed', async t => {
  const s = await setup(t)
  const first = await s.linked()
  const given = await s.code()
  const gate = Promise.withResolvers<void>()
  let isHeld = false
  const restore = whileQueries(s.platform, async sql => {
    if (isHeld || !sql.includes('where token_hash = $1 for update')) return
    isHeld = true
    await gate.promise
  })
  const pairing = s.send(given, first.token)
  let removing: Promise<Response> | undefined
  try {
    await until('the pairing did not hold its entry', () => isHeld)
    removing = Promise.resolve(s.call('DELETE', `/machines/${first.machineId}`, s.headers))
    await until('the removal did not wait', async () => (await waiting(s.platform)) === 1)
  } finally {
    isHeld = true
    gate.resolve()
    await Promise.allSettled([pairing, removing])
    restore()
  }
  const res = await removing
  assert.deepEqual([res.status, await res.json()], AGAIN)
  assert.deepEqual(await s.listed(), [(await pairing).machineId])
})

async function erasing(t: TestContext) {
  const s = await setup(t)
  const own = await testPlatform({ database: s.platform.database, start: s.platform.clock.now() })
  t.after(() => own.close())
  const handles = startModules([identity, workspace, machines], own)
  const erase = (db = own.db) => eraseAccount({ db, log: own.log, files: s.platform.files }, handles, s.accountId, { settleMs: 0, stopMs: 0 })
  const left = () => countAccount(own, handles, s.accountId)
  const other = newId('acct')
  const kept = await s.send(await s.code(other))
  assert.ok(kept.token && kept.machineId)
  await s.report(kept.token)
  const before = await s.hub.list(other)
  const accounts = await s.hub.signIns(own.db, other)
  const sources = () => own.db.query('select * from machines_sources where account_id = $1 order by id', [other])
  const saved = await sources()
  assert.equal(saved.rowCount, 1)
  const check = async (added?: string) => {
    assert.deepEqual(await left(), { rows: {}, rawMails: 0 })
    const computers = await s.hub.list(other)
    assert.deepEqual(computers.filter(row => row.id !== added), before)
    assert.deepEqual(await s.hub.signIns(own.db, other), accounts)
    assert.deepEqual((await sources()).rows, saved.rows)
    if (added) {
      const next = computers.find(row => row.id === added)
      assert.deepEqual([next?.pausedAt, next?.atOnce], [null, 2])
    }
  }
  return { ...s, own, handles, erase, left, other, check }
}

type Erasing = Awaited<ReturnType<typeof erasing>>

async function lateHub(s: Erasing, hubCode: string, callerCode: string) {
  const hub = await s.send(hubCode)
  const caller = await s.send(callerCode)
  assert.ok(hub.token && hub.machineId && caller.machineId)
  await s.report(hub.token)
  const { db } = s.platform
  await db.query('insert into machines_hubs (machine_id, account_id, answering) values ($1, $2, true)', [hub.machineId, s.accountId])
  await db.query("insert into machines_hub_joins (id, account_id, caller_id, hub_id, state) values ($1, $2, $3, $4, 'asked')", [newId('join'), s.accountId, caller.machineId, hub.machineId])
  await db.query("insert into machines_hub_uses (machine_id, account_id, mark, state) values ($1, $2, 'guest_one', 'answers')", [hub.machineId, s.accountId])
  return hub
}

for (const withHub of [false, true]) {
  test(withHub ? 'an account is erased in full, also when its hub’s computer is paired again' : 'an account is erased in full, also when its computer is paired again', async t => {
    const s = await erasing(t)
    const first = await s.pair()
    const given = await s.code()
    const codes = withHub ? [await s.code(), await s.code()] as const : null
    const gate = Promise.withResolvers<void>()
    let held = false
    let paired: Promise<Paired> | undefined
    const restore = whileQueries(s.platform, async sql => {
      if (held || !paired || !sql.includes(withHub ? 'update machines_pairing_codes' : 'order by revoked_at is null, id for update')) return
      held = true
      await gate.promise
    })
    const afterStop = async () => {
      const previous = codes ? await lateHub(s, ...codes) : first
      paired = s.send(given, previous.token)
      await until('pairing takes its entries', () => held)
      if (withHub) {
        const { rowCount } = await s.platform.db.query(
          `select 1 from machines_hubs h join machines_hub_joins j on j.hub_id = h.machine_id
           join machines_hub_uses u using (machine_id) join machines_sources s using (machine_id)
           where h.machine_id = $1 and h.answering`, [previous.machineId],
        )
        assert.equal(rowCount, 1)
      }
    }
    s.handles.unshift({ erase: { stop: afterStop } })
    const erased = s.erase()
    try {
      await Promise.race([erased, until('erasure waits for pairing', async () => held && (await waiting(s.platform)) === 1)])
      assert.equal(await waiting(s.platform), 1)
    } finally {
      gate.resolve()
      await Promise.allSettled([erased, paired])
      restore()
    }
    await erased
    assert.ok(paired)
    const answer = await paired
    assert.deepEqual([answer.status, answer.sameAccount], [200, true], JSON.stringify(s.platform.logs.filter(row => row['level'] === 'error')))
    assert.ok(answer.machineId)
    await s.check()
  })
}

for (const another of [false, true]) {
  test(another ? 'a code for another account connects a fresh computer after erasure' : 'erasure retires the pairing code of the erased account', async t => {
    const s = await erasing(t)
    const first = await s.linked()
    await s.limit(first.machineId, 1)
    const given = await s.code(another ? s.other : s.accountId)
    const gate = Promise.withResolvers<void>()
    let held = false
    const restore = whileQueries(s.own, async sql => {
      if (held || !sql.includes('with erasing') || !sql.includes('from machines_computers where account_id')) return
      if (!sql.includes('order by id for update') && !sql.includes('delete from machines_computers')) return
      held = true
      await gate.promise
    })
    const erased = s.erase()
    let paired: Promise<Paired> | undefined
    try {
      await Promise.race([erased, until('erasure takes the computers', () => held)])
      assert.ok(held)
      paired = s.send(given, first.token)
      await until('pairing waits for erasure', async () => (await waiting(s.platform)) === 1)
    } finally {
      gate.resolve()
      await Promise.allSettled([erased, paired])
      restore()
    }
    await erased
    const answer = await paired
    if (another) {
      assert.deepEqual([answer.status, answer.sameAccount], [200, false])
      assert.ok(answer.machineId)
    } else {
      assert.deepEqual([answer.status, answer.error?.code, answer.machineId], [400, 'pairing_code_invalid', undefined])
    }
    await s.check(answer.machineId)
  })
}

test('an erasure can be repeated, and then finishes', async t => {
  const s = await erasing(t)
  await s.code()
  const db = createDb(s.own.config.databaseUrl, s.own.log, { work: 'erasing an account', lockMs: 200 })
  t.after(() => db.close())
  await s.platform.db.tx(async tx => {
    await tx.query("select pg_advisory_xact_lock(hashtextextended('machines:pair:' || $1, 0))", [s.accountId])
    await assert.rejects(s.erase(db), { name: 'DatabaseTimeout', message: 'The database took too long (lock, limit 200 ms, erasing an account).' })
  })
  assert.equal((await s.left()).rows['machines_pairing_codes'], 1)
  await s.erase()
  await s.check()
})

test('a colleague’s computer stays on the colleague’s list when it is paired again, goes offline and comes back', async t => {
  const s = await setup(t)
  const owner = newId('acct')
  const check = async () => {
    const mine = await s.shown(owner)
    assert.deepEqual(mine, await s.shown())
    assert.ok(mine.some(r => r.collection === 'computers' && r.data?.['name'] === 'Studio'))
    for (const path of ['/machines', '/machines/targets', '/sync/snapshot']) {
      const response = await s.call('GET', path, s.headers)
      assert.equal(response.status, 200)
      assert.doesNotMatch(await response.text(), /Studio|Attic model|m•••@e•••/)
    }
  }
  const first = await s.send(await s.code(s.accountId, owner))
  assert.ok(first.token)
  await s.report(first.token)
  await check()
  const next = await s.send(await s.code(s.accountId, owner), first.token)
  assert.ok(next.token)
  await s.report(next.token)
  await check()
  s.platform.clock.advance(10 * 60_000)
  await s.hub.sweep()
  await check()
  await s.report(next.token)
  await check()
})
