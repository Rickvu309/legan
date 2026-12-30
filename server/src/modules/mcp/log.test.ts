import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { eraseAccount, rehearseAccount, testPlatform, untilWaiting } from '../../platform/testing/index.ts'
import type { Grant } from '../grants/index.ts'
import { ADDRESS, connections, EVERYWHERE, type Connections } from '../grants/testing/connections.ts'
import { membersFor } from '../identity/testing/members.ts'
import type { Reader } from '../workspace/index.ts'
import type { Sent } from './answers.ts'
import { EVERY_MODULE, LATER, serverOn, type Point, type Server } from './testing/writes.ts'
import type { Stopped } from './testing/stopped.ts'
import type { Outcome } from './types.ts'

type Given = Record<string, unknown>
type Tool = 'issue' | 'unasked' | 'requirement' | 'run'

const SECOND = 1_000
const DAY = 24 * 60 * 60 * SECOND
const refused = (text: string): Sent => ({ content: [{ type: 'text', text }], isError: true })
const RUNNING = refused('This call is still running. Send it again with the same request_id in a few seconds to hear how it ended.')
const OTHER_CALL = refused('This request_id already belongs to another call, so nothing was changed. Choose a new request_id for a new call.')
const ENDED = refused('This connection has ended, so nothing was changed.')
const MISSING = refused('There is nothing like that here, or this connection can’t open it.')
const idIn = (row: Given | undefined) => (row?.['outcome'] as Outcome | undefined)?.records[0]?.id
const isFault = (sent: Sent) => /Something went wrong/.test(sent.content[0].text)

async function renew(on: Server) {
  const [job, ...others] = on.jobs
  assert.deepEqual([job?.ms, others.length], [10 * SECOND, 0])
  await job?.job()
}

async function setup(t: TestContext) {
  const c = await connections(t, LATER)
  const servers: Server[] = []
  const platformOf = async () => {
    const platform = await testPlatform({ database: c.platform.database, start: c.clock.now(), mcp: { mode: 'on', host: 'mcp.legan.test' } })
    t.after(() => platform.close())
    return platform
  }
  const server = async () => {
    const made = serverOn(await platformOf())
    servers.push(made)
    return made
  }
  const [first, second] = [await server(), await server()]
  const later = (ms: number) => {
    for (const { clock } of [c, ...servers.map(({ platform }) => platform)]) clock.advance(ms)
  }
  let n = 0
  const put = async (reader: Reader, collection: string, id: string, data: Given) => {
    const [result] = await first.records.mutate<string>(reader, 'browser', [{ mutationId: `put-${++n}`, collection, id, op: 'put', data }])
    assert.equal(result?.status, 'applied')
  }
  const turn = (reader: Reader, enabled: boolean) => put(reader, 'storeValues', 'settings', { value: { features: { factory: { enabled } } } })
  const owner = await c.person()
  await turn(owner, true)
  await put(owner, 'projects', 'launch', { name: 'Saffron launch', team: null, members: [] })
  const connect = async (reader: Reader): Promise<Grant> => {
    const grant = await c.grants.check((await c.connect(reader)).access)
    assert.ok(grant)
    return grant
  }
  const grant = await connect(owner)
  const ask = (on: Server, tool: Tool, given: Given, id = 'r-1', as = grant) => on.calls.use(as, tool, { ...given, request_id: id }, new AbortController().signal)
  const made = (tool: Tool) => first.made(owner.workspace, tool)
  const rows = async () => (await c.db.query<Given>('select * from mcp_actions order by grant_id, request_id')).rows
  const pause = (on: Server, point: Point) => {
    const [reached, release] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()]
    let isFirst = true
    on.at.reached = async now => {
      if (now !== point || !isFirst) return
      isFirst = false
      reached.resolve()
      await release.promise
    }
    t.after(() => release.resolve())
    return { reached: reached.promise, go: () => release.resolve() }
  }
  return { c, first, second, platformOf, later, put, turn, owner, connect, grant, ask, made, rows, pause }
}

async function stoppedAt(t: TestContext, { c, grant }: { c: Connections; grant: Grant }, tool: Tool, point: Point) {
  const folder = mkdtempSync(join(tmpdir(), 'legan-stopped-'))
  t.after(() => rmSync(folder, { recursive: true, force: true }))
  const asked: Stopped = { database: c.platform.database, now: c.clock.now().toISOString(), grant, tool, given: { title: 'Saffron', request_id: 'r-1' }, point }
  const socket = new URLSearchParams(c.platform.config.databaseUrl.reveal().split('?')[1]).get('host')
  const child = spawn(process.execPath, [new URL('./testing/stopped.ts', import.meta.url).pathname, JSON.stringify(asked)], {
    env: { ...(socket && { LEGAN_TEST_PG_HOST: socket }), ...process.env, TMPDIR: folder },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  t.after(() => void child.kill('SIGKILL'))
  let said = ''
  for (const stream of [child.stdout, child.stderr]) stream.on('data', (text: Buffer) => void (said += text.toString()))
  const [, signal] = await once(child, 'close')
  assert.equal(signal, 'SIGKILL', said)
}

const STOPS: readonly (readonly [tool: Tool, point: Point, where: string, made: number, then: 'waits' | 'answers'])[] = [
  ['issue', 'asked', 'before the hold', 0, 'answers'],
  ['issue', 'held', 'after the hold and before the write', 0, 'waits'],
  ['issue', 'written', 'during the write', 0, 'waits'],
  ['issue', 'marked', 'after the mark and before the commit of both', 0, 'waits'],
  ['issue', 'committed', 'after the commit of both', 1, 'answers'],
  ['issue', 'answering', 'before the answer', 1, 'answers'],
  ['requirement', 'held', 'before the Factory writes', 0, 'waits'],
  ['requirement', 'committed', 'between the commit of the Factory and the mark', 1, 'waits'],
  ['requirement', 'answering', 'after the mark of a Factory call', 1, 'answers'],
  ['run', 'held', 'before a run starts', 0, 'waits'],
  ['run', 'committed', 'between the start of a run and the mark', 1, 'waits'],
  ['run', 'answering', 'after the mark of a started run', 1, 'answers'],
]

for (const [tool, point, where, madeThen, then] of STOPS) {
  test(`a server that is killed ${where} leaves a call that a repeat ends with one record, and the repeat ${then === 'waits' ? 'waits until the hold is over' : 'is answered at once'}`, async t => {
    const s = await setup(t)
    await stoppedAt(t, s, tool, point)
    assert.equal(await s.made(tool), madeThen)
    const repeat = () => s.ask(s.first, tool, { title: 'Saffron' })
    if (then === 'waits') {
      assert.deepEqual(await repeat(), RUNNING)
      s.later(30 * SECOND - 1)
      assert.deepEqual(await repeat(), RUNNING)
      s.later(1)
    }
    const answer = await repeat()
    assert.equal(answer.isError, undefined, answer.content[0].text)
    assert.equal(await s.made(tool), 1)
    assert.deepEqual(await s.ask(s.second, tool, { title: 'Saffron' }), answer)
    assert.equal(await s.made(tool), 1)
    const [row, ...others] = await s.rows()
    assert.deepEqual([others.length, idIn(row)], [0, answer.structuredContent?.['id']])
  })
}

for (const tool of ['issue', 'unasked', 'requirement', 'run'] as const) {
  test(`a first call (${tool}) that wakes up after a repeat has done its work writes nothing and answers with the outcome of the repeat`, async t => {
    const s = await setup(t)
    const late = s.pause(s.first, 'held')
    const first = s.ask(s.first, tool, { title: 'Saffron' })
    await late.reached
    s.later(30 * SECOND)
    const answer = await s.ask(s.second, tool, { title: 'Saffron' })
    assert.equal(answer.isError, undefined)
    const rows = await s.rows()
    s.later(SECOND)
    late.go()
    assert.deepEqual(await first, answer)
    assert.deepEqual([await s.made(tool), await s.rows()], [1, rows])
  })
}

for (const tool of ['issue', 'requirement', 'run'] as const) {
  test(`a first call (${tool}) that wakes up while its repeat still works writes nothing and hears that the call is running`, async t => {
    const s = await setup(t)
    const [late, repeat] = [s.pause(s.first, 'held'), s.pause(s.second, 'held')]
    const first = s.ask(s.first, tool, { title: 'Saffron' })
    await late.reached
    s.later(30 * SECOND)
    const again = s.ask(s.second, tool, { title: 'Saffron' })
    await repeat.reached
    late.go()
    assert.deepEqual(await first, RUNNING)
    assert.equal(await s.made(tool), 0)
    assert.deepEqual(await s.ask(s.first, tool, { title: 'Saffron' }), RUNNING)
    repeat.go()
    assert.equal((await again).isError, undefined)
    assert.equal(await s.made(tool), 1)
  })
}

test('a first call that wakes up after its Factory record was made does not write over the mark of the repeat', async t => {
  const s = await setup(t)
  const late = s.pause(s.first, 'committed')
  const first = s.ask(s.first, 'requirement', { title: 'Saffron' })
  await late.reached
  s.later(30 * SECOND)
  const answer = await s.ask(s.second, 'requirement', { title: 'Saffron' })
  const rows = await s.rows()
  s.later(SECOND)
  late.go()
  assert.deepEqual([await first, await s.rows(), await s.made('requirement')], [answer, rows, 1])
})

test('a repeat that comes while an expired call commits waits for it and gets its outcome', async t => {
  const s = await setup(t)
  const late = s.pause(s.first, 'marked')
  const first = s.ask(s.first, 'issue', { title: 'Saffron' })
  await late.reached
  s.later(30 * SECOND)
  const repeat = s.ask(s.second, 'issue', { title: 'Saffron' })
  await untilWaiting(s.c.platform, 1)
  late.go()
  assert.deepEqual(await repeat, await first)
  assert.equal(await s.made('issue'), 1)
})

test('a call that works for long keeps its hold as long as its server renews it, and loses it 30 seconds after the last time', async t => {
  const s = await setup(t)
  const long = s.pause(s.first, 'held')
  const first = s.ask(s.first, 'issue', { title: 'Saffron' })
  await long.reached
  for (let i = 0; i < 6; i++) {
    s.later(10 * SECOND)
    await renew(s.first)
    await renew(s.second)
  }
  s.later(30 * SECOND - 1)
  assert.deepEqual(await s.ask(s.second, 'issue', { title: 'Saffron' }), RUNNING)
  s.later(1)
  const answer = await s.ask(s.second, 'issue', { title: 'Saffron' })
  assert.equal(answer.isError, undefined)
  long.go()
  assert.deepEqual(await first, answer)
  assert.equal(await s.made('issue'), 1)
})

test('a call refused for a cause can be sent again with the same id once the cause is gone', async t => {
  const s = await setup(t)
  const given = { title: 'Saffron', project: 'atelier' }
  assert.deepEqual(await s.ask(s.first, 'issue', given), MISSING)
  await renew(s.first)
  assert.deepEqual(await s.ask(s.second, 'issue', given), MISSING)
  assert.deepEqual(await s.ask(s.first, 'issue', { title: 'Saffron' }), OTHER_CALL)
  await s.put(s.owner, 'projects', 'atelier', { name: 'Atelier', team: null, members: [] })
  assert.equal((await s.ask(s.first, 'issue', given)).isError, undefined)
  await s.turn(s.owner, false)
  assert.equal((await s.ask(s.first, 'requirement', { title: 'Saffron' }, 'r-2')).isError, true)
  await s.turn(s.owner, true)
  assert.equal((await s.ask(s.first, 'requirement', { title: 'Saffron' }, 'r-2')).isError, undefined)
  assert.deepEqual([await s.made('issue'), await s.made('requirement')], [1, 1])
})

test('a fault after the write is healed: at once when the mark is there, and by a repeat when it is not', async t => {
  const s = await setup(t)
  s.first.at.reached = async point => {
    if (point === 'committed') throw new Error('The connection to the database was lost.')
  }
  const issue = await s.ask(s.first, 'issue', { title: 'Saffron' })
  assert.equal(issue.isError, undefined)
  assert.deepEqual(await s.ask(s.second, 'issue', { title: 'Saffron' }), issue)
  assert.ok(isFault(await s.ask(s.first, 'requirement', { title: 'Saffron' }, 'r-2')))
  assert.equal((await s.ask(s.second, 'requirement', { title: 'Saffron' }, 'r-2')).isError, undefined)
  assert.deepEqual([await s.made('issue'), await s.made('requirement')], [1, 1])
})

test('the same id with other arguments or for another tool is refused and writes nothing, whether the first call is done or still runs', async t => {
  const s = await setup(t)
  const long = s.pause(s.first, 'held')
  const first = s.ask(s.first, 'issue', { title: 'Saffron' })
  await long.reached
  const others = async () => {
    for (const given of [{ title: 'Crocus' }, { title: 'Saffron', project: 'atelier' }, { title: 'Saffron', labels: [{ name: 'a' }] }]) assert.deepEqual(await s.ask(s.second, 'issue', given), OTHER_CALL)
    for (const tool of ['unasked', 'requirement'] as const) assert.deepEqual(await s.ask(s.second, tool, { title: 'Saffron' }), OTHER_CALL)
  }
  await others()
  long.go()
  assert.equal((await first).isError, undefined)
  await others()
  assert.deepEqual([await s.made('issue'), await s.made('requirement')], [1, 0])
})

test('the order of fields and defaults that are left out do not make other arguments, and the order of a list does', async t => {
  const s = await setup(t)
  const [a, b] = [{ name: 'a', color: 'red' }, { name: 'b' }]
  const answer = await s.ask(s.first, 'issue', { title: 'Saffron', labels: [a, b], marks: { x: '1', y: '2' } })
  assert.equal(answer.isError, undefined)
  assert.deepEqual(await s.ask(s.first, 'issue', { marks: { y: '2', x: '1' }, labels: [{ color: 'red', name: 'a' }, b], fact: 'word', project: 'launch', title: 'Saffron' }), answer)
  assert.deepEqual(await s.ask(s.first, 'issue', { title: 'Saffron', labels: [b, a], marks: { x: '1', y: '2' } }), OTHER_CALL)
  assert.equal(await s.made('issue'), 1)
})

test('the same id on another connection is another call', async t => {
  const s = await setup(t)
  const other = await s.connect(s.owner)
  const [one, two] = [await s.ask(s.first, 'issue', { title: 'Saffron' }), await s.ask(s.first, 'issue', { title: 'Saffron' }, 'r-1', other)]
  assert.notEqual(one.structuredContent?.['id'], two.structuredContent?.['id'])
  assert.equal(await s.made('issue'), 2)
  const [a, b] = await s.rows()
  assert.notDeepEqual(a?.['given_hash'], b?.['given_hash'])
})

test('a repeat is answered under the rights of today', async t => {
  const s = await setup(t)
  const answer = await s.ask(s.first, 'issue', { title: 'Saffron' })
  const id = String(answer.structuredContent?.['id'])
  const repeat = () => s.ask(s.first, 'issue', { title: 'Saffron' })
  await s.put(s.owner, 'issues', id, { title: 'Crocus', team: null, project: 'launch' })
  assert.deepEqual(await repeat(), { ...answer, content: [{ type: 'text', text: 'Crocus' }] })
  const fresh = () => s.ask(s.first, 'issue', { title: 'Saffron' }, 'r-2')
  await s.c.grants.change(s.owner, s.grant.id, { ...EVERYWHERE, projects: [] })
  assert.deepEqual(await repeat(), MISSING)
  assert.deepEqual(await fresh(), MISSING)
  await s.c.grants.change(s.owner, s.grant.id, EVERYWHERE)
  assert.equal((await repeat()).isError, undefined)
  const [gone] = await s.first.records.mutate<string>(s.owner, 'browser', [{ mutationId: 'delete', collection: 'issues', id, op: 'delete' }])
  assert.equal(gone?.status, 'applied')
  assert.deepEqual(await repeat(), MISSING)
  await s.c.grants.change(s.owner, s.grant.id, { ...EVERYWHERE, level: 'suggest' })
  assert.deepEqual(await repeat(), refused('There is no such tool.'))
  assert.deepEqual(await fresh(), await repeat())
  await s.c.grants.disconnect(s.owner, s.grant.id)
  assert.deepEqual(await repeat(), ENDED)
  assert.deepEqual(await fresh(), ENDED)
  assert.deepEqual([await s.made('issue'), (await s.rows()).filter(row => row['done_at']).length], [0, 1])
})

test('a row holds ids, revisions and single words, and a text in an outcome stops the write', async t => {
  const s = await setup(t)
  const id = (await s.ask(s.first, 'issue', { title: 'Saffron' })).structuredContent?.['id']
  const now = s.c.clock.now()
  const [{ given_hash: hash, ...row } = {}] = await s.rows()
  assert.equal((hash as Buffer).length, 32)
  assert.deepEqual(row, {
    grant_id: s.grant.id, request_id: 'r-1', account_id: s.owner.workspace, person_id: s.owner.person, tool: 'issue', attempt: 1, started_at: now, held_until: null, done_at: now,
    outcome: { records: [{ kind: 'issue', id, before: null, after: 1 }], facts: { fact: 'word' } },
  })
  assert.ok(isFault(await s.ask(s.first, 'issue', { title: 'Saffron', fact: 'Two words' }, 'r-2')))
  assert.equal(await s.made('issue'), 1)
})

for (const tool of ['issue', 'requirement', 'run'] as const) {
  test(`20 equal calls (${tool}) at the same moment on two servers make one record`, async t => {
    const s = await setup(t)
    const answers = await Promise.all(Array.from({ length: 20 }, (_, i) => s.ask(i % 2 ? s.first : s.second, tool, { title: 'Saffron' })))
    const answer = await s.ask(s.first, tool, { title: 'Saffron' })
    assert.equal(answer.isError, undefined)
    for (const one of answers) assert.deepEqual(one, one.isError ? RUNNING : answer)
    assert.ok(answers.some(one => !one.isError))
    assert.equal(await s.made(tool), 1)
  })
}

test('20 calls with their own ids at the same moment make 20 records', async t => {
  const s = await setup(t)
  const answers = await Promise.all(Array.from({ length: 20 }, (_, i) => s.ask(i % 2 ? s.first : s.second, i % 4 < 2 ? 'issue' : 'requirement', { title: 'Saffron' }, `r-${i}`)))
  assert.deepEqual(answers.filter(one => one.isError), [])
  assert.deepEqual([await s.made('issue'), await s.made('requirement'), (await s.rows()).length], [10, 10, 20])
})

for (const end of ['a disconnect', 'an erase of the account'] as const) {
  test(`20 calls at the same moment as ${end} are made or refused as ended, and none meets a deadlock`, async t => {
    const s = await setup(t)
    const long = s.pause(s.first, 'written')
    const calls = [s.ask(s.first, 'issue', { title: 'Saffron' }, 'r-0')]
    await long.reached
    const call = (i: number) => s.ask(i % 2 ? s.first : s.second, i % 4 < 2 ? 'issue' : 'requirement', { title: 'Saffron' }, `r-${i}`)
    for (let i = 1; i < 10; i++) calls.push(call(i))
    await untilWaiting(s.c.platform, 9)
    const ended = end === 'a disconnect' ? s.c.grants.disconnect(s.owner, s.grant.id) : eraseAccount(s.first.platform, s.first.handles, s.owner.person, { settleMs: 0, stopMs: 0 })
    await untilWaiting(s.c.platform, 10)
    for (let i = 10; i < 20; i++) calls.push(call(i))
    await untilWaiting(s.c.platform, 20)
    const renewed = renew(s.first)
    long.go()
    const answers = await Promise.all(calls)
    await Promise.all([ended, renewed])
    assert.equal(answers[0]?.isError, undefined)
    for (const answer of answers) if (answer.isError) assert.deepEqual(answer, ENDED)
    assert.deepEqual(answers.slice(10), answers.slice(10).map(() => ENDED))
    const made = answers.filter(answer => !answer.isError).length
    assert.equal(Number(await s.made('issue')) + Number(await s.made('requirement')), end === 'a disconnect' ? made : 0)
    if (end !== 'a disconnect') assert.deepEqual(await s.rows(), [])
  })
}

test('a call that starts to write after an erase has locked its connection waits for the erase without a deadlock, and writes nothing', async t => {
  const s = await setup(t)
  const late = s.pause(s.first, 'held')
  const call = s.ask(s.first, 'issue', { title: 'Saffron' })
  await late.reached
  const { db } = s.second.platform
  let isLocked = false
  const through: typeof db = {
    ...db,
    tx: (work, limits) => db.tx(tx => work({
      ...tx,
      async query(sql, params) {
        const answer = await tx.query(sql, params)
        if (!isLocked && /^with erasing.* select 1 from .* order by id for update$/.test(sql)) {
          isLocked = true
          late.go()
          await untilWaiting(s.c.platform, 1)
        }
        return answer as never
      },
    }), limits),
  }
  await eraseAccount({ ...s.second.platform, db: through }, s.second.handles, s.owner.person, { settleMs: 0, stopMs: 0 })
  assert.equal(isLocked, true)
  assert.deepEqual(await call, ENDED)
  assert.deepEqual([await s.rows(), await s.made('issue')], [[], 0])
})

test('the rows of a person leave with their account from every workspace, stay when they only leave the workspace, and take no row of another person along', async t => {
  const s = await setup(t)
  const guest = await s.c.person('Workshop')
  const shared = await s.c.join(s.owner, guest)
  await s.put(guest, 'projects', 'launch', { name: 'Launch', team: null, members: [] })
  for (const reader of [guest, shared]) assert.equal((await s.ask(s.first, 'issue', { title: 'Saffron' }, 'r-1', await s.connect(reader))).isError, undefined)
  await s.ask(s.first, 'issue', { title: 'Saffron' })
  const whose = async () => (await s.rows()).map(row => [row['account_id'], row['person_id']].join()).toSorted()
  const all = [s.owner, guest, shared].map(reader => [reader.workspace, reader.person].join()).toSorted()
  assert.deepEqual(await whose(), all)
  await membersFor(s.c.db, s.owner.workspace).leave(guest.person)
  assert.deepEqual(await whose(), all)
  assert.equal((await rehearseAccount(await s.platformOf(), EVERY_MODULE, guest.person)).outcome, 'erased')
  assert.deepEqual(await whose(), [[s.owner.workspace, s.owner.person].join()])
})

test('a row goes after 90 days, and a repeat after that is a new call', async t => {
  const s = await setup(t)
  const hourly: (() => unknown)[] = []
  const platform = await testPlatform({ database: s.c.platform.database, start: s.c.clock.now(), every: (ms, job) => void (ms === 60 * 60 * SECOND && hourly.push(job)) })
  t.after(() => platform.close())
  serverOn(platform)
  const sweep = async () => {
    for (const job of hourly) await job()
  }
  const { access, refresh } = await s.c.connect(s.owner)
  const grant = await s.c.grants.check(access)
  assert.ok(grant)
  const ask = () => s.ask(s.first, 'issue', { title: 'Saffron' }, 'r-1', grant)
  const answer = await ask()
  s.later(45 * DAY)
  assert.ok(await s.c.store.refresh({ token: refresh, clientId: 'app-one' }, ADDRESS))
  s.later(45 * DAY - 1)
  platform.clock.advance(90 * DAY - 1)
  assert.deepEqual(await ask(), answer)
  await sweep()
  assert.equal((await s.rows()).length, 1)
  platform.clock.advance(1)
  await sweep()
  assert.equal((await s.rows()).length, 0)
  assert.equal((await ask()).isError, undefined)
  assert.equal(await s.made('issue'), 2)
})
