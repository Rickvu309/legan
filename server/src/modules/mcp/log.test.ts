import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { ToolRefused, type Tx } from '../../platform/index.ts'
import { eraseAccount, rehearseAccount, testPlatform, untilWaiting, waitFor } from '../../platform/testing/index.ts'
import { factory, type FactoryHandle } from '../factory/index.ts'
import type { Grant } from '../grants/index.ts'
import { ADDRESS, connections, EVERYWHERE, type Connections } from '../grants/testing/connections.ts'
import { membersFor } from '../identity/testing/members.ts'
import type { Reader } from '../workspace/index.ts'
import type { Sent } from './answers.ts'
import { machines, type MachinesHandle } from '../machines/index.ts'
import { computerOf } from './testing/computer.ts'
import { createActionLog, PartlyDone, type Run } from './log.ts'
import { EVERY_MODULE, LATER, serverOn, type Point, type Server } from './testing/writes.ts'
import type { Stopped } from './testing/stopped.ts'
import type { Outcome } from './types.ts'

type Given = Record<string, unknown>
type Tool = 'issue' | 'again' | 'project' | 'halfway' | 'several' | 'papers' | 'titled' | 'forgets' | 'requirement' | 'pair' | 'named' | 'early' | 'run' | 'silent' | 'returns' | 'unmarked' | 'doubled' | 'twice' | 'start_work'

const SECOND = 1_000
const MINUTE = 60 * SECOND
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
const refused = (text: string): Sent => ({ content: [{ type: 'text', text }], isError: true })
const RUNNING = refused('This call is still running. Send it again with the same request_id in a few seconds to hear how it ended.')
const OTHER_CALL = refused('This request_id was sent before with another call, so this call did nothing. First read whether the change you want is already there. Only if it is missing, send this call with a new request_id.')
const ENDED = refused('This connection has ended.')
const MISSING = refused('There is nothing like that here, or this connection can’t open it.')
const recordsIn = (row: Given | undefined) => (row?.['outcome'] as Outcome | undefined)?.records ?? []
const idIn = (row: Given | undefined) => recordsIn(row)[0]?.id
const numberOf = (answer: Sent) => answer.structuredContent?.['id']
const isFault = (sent: Sent) => /Something went wrong/.test(sent.content[0].text)

function pointsOf(on: Server): Point[] {
  const points: Point[] = []
  on.at.reached = async point => void points.push(point)
  return points
}

async function renew(on: Server) {
  const [job, ...others] = on.jobs
  assert.deepEqual([job?.ms, others.length], [10 * SECOND, 0])
  await job?.job()
}

async function setup(t: TestContext) {
  const paused: (() => void)[] = []
  t.after(() => {
    for (const release of paused) release()
  })
  const c = await connections(t, LATER)
  const servers: Server[] = []
  const platformOf = async () => {
    const platform = await testPlatform({ database: c.platform.database, start: c.clock.now(), mcp: { mode: 'on', host: 'mcp.legan.test' } })
    t.after(() => platform.close())
    return platform
  }
  const server = async (options?: Parameters<typeof serverOn>[1]) => {
    const made = serverOn(await platformOf(), options)
    servers.push(made)
    return made
  }
  const [first, second] = [await server(), await server()]
  const later = async (ms: number) => {
    for (const { clock } of [c, ...servers.map(({ platform }) => platform)]) clock.advance(ms)
    await c.db.query("update mcp_actions set started_at = started_at - $1 * interval '1 millisecond', held_until = held_until - $1 * interval '1 millisecond', done_at = done_at - $1 * interval '1 millisecond'", [ms])
  }
  let n = 0
  const put = async (reader: Reader, collection: string, id: string, data: Given) => {
    const [result] = await first.records.mutate<string>(reader, 'browser', [{ mutationId: `put-${++n}`, collection, id, op: 'put', data }])
    assert.equal(result?.status, 'applied')
  }
  const turn = (reader: Reader, enabled: boolean) => put(reader, 'storeValues', 'settings', { value: { features: { factory: { enabled } } } })
  const owner = await c.person()
  await turn(owner, true)
  await put(owner, 'teams', 'main', { name: 'Main', key: 'LEG', members: [] })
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
    paused.push(() => release.resolve())
    return { reached: reached.promise, go: () => release.resolve() }
  }
  return { c, first, second, server, platformOf, later, put, turn, owner, connect, grant, ask, made, rows, paused, pause }
}

async function stoppedAt(t: TestContext, { c, grant }: { c: Connections; grant: Grant }, tool: Tool, point: Point, given: Given = { title: 'Saffron' }) {
  const folder = mkdtempSync(join(tmpdir(), 'legan-stopped-'))
  t.after(() => rmSync(folder, { recursive: true, force: true }))
  const asked: Stopped = { database: c.platform.database, now: c.clock.now().toISOString(), grant, tool, given: { ...given, request_id: 'r-1' }, point }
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

const STOPS: readonly (readonly [tool: Tool, point: Point, where: string, made: number, then: 'waits' | 'answers', whole?: number])[] = [
  ['issue', 'asked', 'before the hold', 0, 'answers'],
  ['issue', 'held', 'after the hold and before the write', 0, 'waits'],
  ['issue', 'written', 'during the write', 0, 'waits'],
  ['issue', 'marked', 'after the mark and before the commit of both', 0, 'waits'],
  ['issue', 'committed', 'after the commit of both', 1, 'answers'],
  ['issue', 'answering', 'before the answer', 1, 'answers'],
  ['requirement', 'held', 'before the Factory writes', 0, 'waits'],
  ['requirement', 'marked', 'after the mark of a Factory call and before the commit of both', 0, 'waits'],
  ['requirement', 'between', 'after the Factory committed its record with the mark', 1, 'answers'],
  ['requirement', 'answering', 'before the answer of a Factory call', 1, 'answers'],
  ['pair', 'between', 'between two parts of a Factory call', 1, 'waits', 2],
  ['several', 'between', 'between two parts of an office call', 1, 'waits', 2],
  ['papers', 'between', 'between two parts that give ids to new documents', 1, 'waits', 2],
  ['run', 'held', 'before a run starts', 0, 'waits'],
  ['run', 'marked', 'after a run and its mark and before the commit of both', 0, 'waits'],
  ['run', 'committed', 'after the commit of a run and its mark', 1, 'answers'],
  ['run', 'answering', 'after the mark of a started run', 1, 'answers'],
]

for (const [tool, point, where, madeThen, then, whole = 1] of STOPS) {
  test(`a server that is killed ${where} leaves a call that a repeat completes once, and the repeat ${then === 'waits' ? 'waits until the hold is over' : 'is answered at once'}`, async t => {
    const s = await setup(t)
    await stoppedAt(t, s, tool, point)
    assert.equal(await s.made(tool), madeThen)
    const repeat = () => s.ask(s.first, tool, { title: 'Saffron' })
    if (then === 'waits') {
      assert.deepEqual(await repeat(), RUNNING)
      await s.later(20 * SECOND)
      assert.deepEqual(await repeat(), RUNNING)
      await s.later(10 * SECOND)
    }
    const answer = await repeat()
    assert.equal(answer.isError, undefined, answer.content[0].text)
    assert.equal(await s.made(tool), whole)
    assert.deepEqual(await s.ask(s.second, tool, { title: 'Saffron' }), answer)
    assert.equal(await s.made(tool), whole)
    const [row, ...others] = await s.rows()
    assert.deepEqual([others.length, idIn(row), recordsIn(row).length], [0, answer.structuredContent?.['id'], whole])
  })
}

for (const tool of ['issue', 'requirement', 'pair', 'run'] as const) {
  test(`a first call (${tool}) that wakes up after a repeat has done its work writes nothing and answers with the outcome of the repeat`, async t => {
    const s = await setup(t)
    const late = s.pause(s.first, 'held')
    const first = s.ask(s.first, tool, { title: 'Saffron' })
    await late.reached
    await s.later(30 * SECOND)
    const answer = await s.ask(s.second, tool, { title: 'Saffron' })
    assert.equal(answer.isError, undefined)
    await s.later(SECOND)
    const rows = await s.rows()
    late.go()
    assert.deepEqual(await first, answer)
    assert.deepEqual([await s.made(tool), await s.rows()], [tool === 'pair' ? 2 : 1, rows])
  })
}

for (const tool of ['issue', 'requirement', 'run'] as const) {
  test(`a first call (${tool}) that wakes up while its repeat still works writes nothing and hears that the call is running`, async t => {
    const s = await setup(t)
    const [late, repeat] = [s.pause(s.first, 'held'), s.pause(s.second, 'held')]
    const first = s.ask(s.first, tool, { title: 'Saffron' })
    await late.reached
    await s.later(30 * SECOND)
    const again = s.ask(s.second, tool, { title: 'Saffron' })
    await repeat.reached
    const points = pointsOf(s.first)
    late.go()
    assert.deepEqual(await first, RUNNING)
    assert.deepEqual(points, [])
    assert.equal(await s.made(tool), 0)
    assert.deepEqual(await s.ask(s.first, tool, { title: 'Saffron' }), RUNNING)
    repeat.go()
    assert.equal((await again).isError, undefined)
    assert.equal(await s.made(tool), 1)
  })
}

test('a server that is killed after a thread began and before the issue heard of it leaves a start that a repeat finishes, without a second thread', async t => {
  const s = await setup(t)
  const desk = await computerOf(s.c, s.first.handles[EVERY_MODULE.indexOf(machines)] as MachinesHandle, s.owner, 'Desk')
  await s.put(s.owner, 'issues', 'picnic', { title: 'Plan the picnic', team: null, status: 'todo', project: 'launch', labels: [] })
  const given = { ids: ['picnic'] }
  const issue = async () => (await s.first.records.get<string>(s.owner.workspace, 'issues', 'picnic'))?.data as Given
  const lines = async () => (await s.first.records.list<string>(s.owner.workspace, 'activity')).map(({ data }) => (data as Given)['kind']).toSorted()
  await stoppedAt(t, s, 'start_work', 'between', given)
  const [run, ...others] = await desk.claim()
  assert.ok(run && !others.length)
  assert.deepEqual([(await issue())['status'], await lines()], ['todo', []])
  assert.deepEqual(await s.ask(s.first, 'start_work', given), RUNNING)
  await s.later(30 * SECOND)
  const answer = await s.ask(s.first, 'start_work', given)
  assert.equal(answer.isError, undefined, answer.content[0].text)
  assert.deepEqual([(await issue())['status'], (await issue())['delegate'], await lines()], ['in-progress', 'legan', ['event', 'session']])
  assert.deepEqual(await s.ask(s.second, 'start_work', given), answer)
  assert.deepEqual([await s.made('run'), await lines(), answer.structuredContent?.['id']], [1, ['event', 'session'], run.id])
})

test('a first call that wakes up between its two parts does not write over the mark of the repeat', async t => {
  const s = await setup(t)
  const late = s.pause(s.first, 'between')
  const first = s.ask(s.first, 'pair', { title: 'Saffron' })
  await late.reached
  await s.later(30 * SECOND)
  const answer = await s.ask(s.second, 'pair', { title: 'Saffron' })
  await s.later(SECOND)
  const rows = await s.rows()
  late.go()
  assert.deepEqual([await first, await s.rows(), await s.made('pair')], [answer, rows, 2])
})

test('a repeat that comes while an expired call commits waits for it and gets its outcome', async t => {
  const s = await setup(t)
  const late = s.pause(s.first, 'written')
  const first = s.ask(s.first, 'issue', { title: 'Saffron' })
  await late.reached
  await s.later(30 * SECOND)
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
    await s.later(10 * SECOND)
    await renew(s.first)
    await renew(s.second)
  }
  await s.later(20 * SECOND)
  assert.deepEqual(await s.ask(s.second, 'issue', { title: 'Saffron' }), RUNNING)
  await s.later(10 * SECOND)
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
  const failAt = (now: Point) => {
    s.first.at.reached = async point => {
      if (point === now) throw new Error('The connection to the database was lost.')
    }
  }
  failAt('committed')
  for (const [n, tool] of (['issue', 'requirement'] as const).entries()) {
    const answer = await s.ask(s.first, tool, { title: 'Saffron' }, `r-${n}`)
    assert.equal(answer.isError, undefined)
    assert.deepEqual(await s.ask(s.second, tool, { title: 'Saffron' }, `r-${n}`), answer)
  }
  assert.deepEqual(faultsIn(s.first), Array.from({ length: 2 }, () => 'The connection to the database was lost.'))
  failAt('between')
  assert.ok(isFault(await s.ask(s.first, 'pair', { title: 'Saffron' }, 'r-pair')))
  assert.equal((await s.ask(s.second, 'pair', { title: 'Saffron' }, 'r-pair')).isError, undefined)
  assert.equal(await s.made('pair'), 3)
  assert.equal(await s.made('issue'), 1)
})

test('an issue gets the next number, and only the mark in the same transaction keeps a repeat from making a second one', async t => {
  const s = await setup(t)
  const create = (on: Server, id: string) => s.ask(on, 'issue', { title: 'Saffron' }, id)
  await stoppedAt(t, s, 'issue', 'committed')
  assert.deepEqual([numberOf(await create(s.first, 'r-1')), numberOf(await create(s.second, 'r-1')), await s.made('issue')], ['LEG-1', 'LEG-1', 1])
  s.first.at.reached = async point => {
    if (point === 'committed') throw new Error('The connection to the database was lost.')
  }
  assert.deepEqual([numberOf(await create(s.first, 'r-2')), numberOf(await create(s.second, 'r-2')), await s.made('issue')], ['LEG-2', 'LEG-2', 2])
  s.first.at.reached = async () => {}
  const both = await Promise.all([create(s.first, 'r-3'), create(s.second, 'r-3')])
  for (const answer of both) if (answer.isError) assert.deepEqual(answer, RUNNING)
  assert.deepEqual([numberOf(await create(s.first, 'r-3')), numberOf(await create(s.second, 'r-3')), await s.made('issue')], ['LEG-3', 'LEG-3', 3])
  assert.equal(numberOf(await create(s.first, 'r-4')), 'LEG-4')
})

test('a repeat whose answer fails for a fault says that the change was made', async t => {
  const s = await setup(t)
  await s.ask(s.first, 'issue', { title: 'Saffron' })
  s.second.at.reached = async point => {
    if (point === 'answering') throw new Error('The connection to the database was lost.')
  }
  const sent = await s.ask(s.second, 'issue', { title: 'Saffron' })
  assert.match(sent.content[0].text, /^The change was made, but .* req_\w+\.$/)
  assert.equal(sent.isError, undefined)
})

const faultsIn = (on: Server) => on.platform.logs.filter(note => note['event'] === 'mcp.failed').map(note => (note['error'] as Error).message)

test('a second save in one call saves nothing, and its fault stands in the log although the agent hears of the first', async t => {
  const s = await setup(t)
  const answer = await s.ask(s.first, 'again', { title: 'Saffron' })
  assert.deepEqual([answer.structuredContent?.['id'], await s.made('issue')], ['LEG-1', 1])
  assert.deepEqual(faultsIn(s.first), ['The tool again saved twice in one call. Give each change a part of its own in one act.'])
  assert.deepEqual([await s.ask(s.second, 'again', { title: 'Saffron' }), faultsIn(s.second)], [answer, []])
})

test('a save whose commit fails is not told as saved', async t => {
  const s = await setup(t)
  s.first.at.reached = async point => {
    if (point === 'marked') throw new Error('The connection to the database was lost.')
  }
  assert.ok(isFault(await s.ask(s.first, 'issue', { title: 'Saffron' })))
  assert.deepEqual([await s.made('issue'), (await s.rows())[0]?.['outcome']], [0, null])
  assert.equal((await s.ask(s.second, 'issue', { title: 'Saffron' })).structuredContent?.['id'], 'LEG-1')
})

for (const [why, fault, words] of [
  ['a refusal', () => new ToolRefused('The due date is a Sunday.'), /The due date is a Sunday\.$/],
  ['a fault', () => new Error('The connection to the database was lost.'), /Something went wrong in Legan\. The number of this request is req_\w+\.$/],
] as const) {
  test(`${why} in a later part says which part was done, the row keeps its records, and a repeat does the rest`, async t => {
    const s = await setup(t)
    s.first.at.reached = async point => {
      if (point === 'refusing') throw fault()
    }
    for (let i = 0; i < 2; i++) {
      const answer = await s.ask(s.first, 'halfway', { title: 'Saffron' })
      const [row] = await s.rows()
      assert.ok(row)
      const [part, ...more] = row['parts'] as { part: string; records: Outcome['records'] }[]
      const record = part?.records[0]
      assert.ok(part && record)
      assert.match(part.part, /^mcp:[\w-]{43}$/)
      assert.deepEqual(more, [])
      assert.deepEqual([record.kind, record.before, row['outcome'], row['held_until'], await s.made('halfway')], ['requirement', null, null, null, 1])
      assert.equal(answer.isError, true)
      assert.ok(answer.content[0].text.startsWith(`Part of this work was done and stays: requirement ${record.id}. The rest was not done. To try the rest again, send the same call with the same request_id`), answer.content[0].text)
      assert.match(answer.content[0].text, words)
    }
    assert.equal((await s.ask(s.second, 'halfway', { title: 'Saffron' })).isError, undefined)
    const [row] = await s.rows()
    assert.deepEqual([row?.['parts'], recordsIn(row).length, await s.made('halfway')], [[], 2, 2])
  })
}

test('when the log can’t tell how a later part ended, the answer does not say that it was not done', async t => {
  const s = await setup(t)
  const platform = await s.platformOf()
  const on = serverOn({ ...platform, db: { ...platform.db, endingAt: async () => { throw new Error('The database is away.') } } })
  on.at.reached = async point => {
    if (point === 'refusing') throw new Error('The connection to the database was lost.')
  }
  const answer = await s.ask(on, 'halfway', { title: 'Saffron' })
  assert.match(answer.content[0].text, /^Part of this work was done and stays: requirement \S+\. The rest may not be done\. To try the rest again, send the same call/)
})

async function stoppedAfterOne(s: Awaited<ReturnType<typeof setup>>, tool: 'several' | 'papers', parts: readonly string[]) {
  let begun = 0
  s.first.at.parts = parts
  s.first.at.reached = async point => {
    if (point === 'refusing' && ++begun > 1) throw new ToolRefused('Not now.')
  }
  const sent = await s.ask(s.first, tool, { title: 'Saffron' })
  assert.match(sent.content[0].text, /^Part of this work was done and stays: .* Not now\.$/)
}

const madeIn = async (s: Awaited<ReturnType<typeof setup>>, collection: string) => (await s.first.records.list<string>(s.owner.workspace, collection)).filter(({ data }) => data?.['project'] === 'launch')
const titlesIn = async (s: Awaited<ReturnType<typeof setup>>, collection: string) => (await madeIn(s, collection)).map(({ data }) => String(data?.['title'])).toSorted()

for (const [parts, made] of [
  [['a', 'b', 'c'], ['a', 'b', 'c']],
  [['b', 'c'], ['a', 'b', 'c']],
  [['c', 'b', 'a'], ['a', 'b', 'c']],
  [['b', 'd', 'e', 'a'], ['a', 'b', 'd', 'e']],
  [['b', 'c', 'd'], ['a', 'b', 'c', 'd']],
  [['a'], ['a']],
  [[], ['a']],
] as const) {
  test(`a call whose part a was done goes on with what the repeat finds (${parts.join() || 'nothing'}), and does each part once wherever it stands`, async t => {
    for (const [tool, collection] of [['several', 'issues'], ['papers', 'documents']] as const) {
      const s = await setup(t)
      await stoppedAfterOne(s, tool, ['a', 'b', 'c'])
      s.second.at.parts = parts
      const answer = await s.ask(s.second, tool, { title: 'Saffron' })
      assert.equal(answer.isError, undefined, answer.content[0].text)
      assert.deepEqual(await titlesIn(s, collection), made)
      const [row] = await s.rows()
      const ids = (await madeIn(s, collection)).map(({ id }) => id).toSorted()
      assert.deepEqual([row?.['parts'], recordsIn(row).map(({ id }) => id).toSorted()], [[], ids])
      assert.deepEqual(await s.ask(s.first, tool, { title: 'Saffron' }), answer)
    }
  })
}

test('a part whose record is gone does not stop the rest and is not made again', async t => {
  const s = await setup(t)
  await stoppedAfterOne(s, 'several', ['a', 'b'])
  const [gone] = await s.first.records.mutate<string>(s.owner, 'browser', [{ mutationId: 'delete', collection: 'issues', id: 'LEG-1', op: 'delete' }])
  assert.equal(gone?.status, 'applied')
  s.second.at.parts = ['a', 'b']
  assert.equal((await s.ask(s.second, 'several', { title: 'Saffron' })).isError, undefined)
  assert.deepEqual([await titlesIn(s, 'issues'), recordsIn((await s.rows())[0]).length], [['b'], 2])
})

test('repeats at the same moment on two servers do the rest of a call once', async t => {
  const s = await setup(t)
  await stoppedAfterOne(s, 'several', ['a', 'b', 'c'])
  for (const { at } of [s.first, s.second]) {
    at.parts = ['a', 'b', 'c']
    at.reached = async () => {}
  }
  const answers = await Promise.all(Array.from({ length: 10 }, (_, i) => s.ask(i % 2 ? s.first : s.second, 'several', { title: 'Saffron' })))
  const answer = await s.ask(s.first, 'several', { title: 'Saffron' })
  assert.equal(answer.isError, undefined)
  for (const one of answers) assert.deepEqual(one, one.isError ? RUNNING : answer)
  assert.deepEqual(await titlesIn(s, 'issues'), ['a', 'b', 'c'])
})

test('a repeat that stops too still tells of the part that an earlier try did', async t => {
  const s = await setup(t)
  await stoppedAfterOne(s, 'several', ['a', 'b'])
  s.second.at.reached = async point => {
    if (point === 'refusing') throw new ToolRefused('Not yet.')
  }
  s.second.at.parts = ['a', 'b']
  assert.match((await s.ask(s.second, 'several', { title: 'Saffron' })).content[0].text, /^Part of this work was done and stays: issue LEG-1\. .* Not yet\.$/)
  assert.deepEqual(await titlesIn(s, 'issues'), ['a'])
})

test('two parts with one name are a fault before the first of them starts', async t => {
  const s = await setup(t)
  s.first.at.parts = ['a', 'b', 'a']
  assert.ok(isFault(await s.ask(s.first, 'several', { title: 'Saffron' })))
  assert.deepEqual(await titlesIn(s, 'issues'), [])
})

test('a call that loses its hold between two parts says only that the call is running', async t => {
  const s = await setup(t)
  const [late, repeat] = [s.pause(s.first, 'refusing'), s.pause(s.second, 'refusing')]
  const first = s.ask(s.first, 'halfway', { title: 'Saffron' })
  await late.reached
  await s.later(30 * SECOND)
  const again = s.ask(s.second, 'halfway', { title: 'Saffron' })
  await repeat.reached
  late.go()
  assert.deepEqual(await first, RUNNING)
  repeat.go()
  assert.equal((await again).isError, undefined)
  assert.equal(await s.made('halfway'), 2)
})

test('a project with any id that a workspace allows is changed, and its row names it', async t => {
  const s = await setup(t)
  for (const [n, id] of ['Đà Nẵng', 'Phát hành 1', 'x'.repeat(128)].entries()) {
    await s.put(s.owner, 'projects', id, { name: 'Old', team: null, members: [] })
    const answer = await s.ask(s.first, 'project', { id }, `r-${n}`)
    assert.deepEqual([answer.isError, answer.content[0].text, idIn((await s.rows())[n])], [undefined, id, id])
  }
})

async function onTheLog(t: TestContext) {
  const s = await setup(t)
  const log = createActionLog({ ...s.c.platform, every: () => {} })
  const { db } = s.c.platform
  const write = (work: (run: Run) => Promise<unknown>) => log.once({ grant: s.grant, tool: { name: 'plain' }, requestId: 'r-1', given: {}, allowed: async () => {} }, work)
  const mark = (run: Run, id: string) => db.tx((tx: Tx) => run.done(tx, { records: [{ kind: 'issue', id, before: null, after: 1 }], facts: {} }))
  return { ...s, write, mark }
}

test('a part whose commit was made but never confirmed is told as done, and the next try finds it', async t => {
  const { c: { platform: { db } }, write, mark } = await onTheLog(t)
  const records = [{ kind: 'issue', id: 'LEG-1', before: null, after: 1 }]
  const stopped = write(async run => {
    await db.tx((tx: Tx) => run.part({ query: tx.query.bind(tx), afterCommit() {} } as unknown as Tx, 'one', records))
    throw new Error('The connection to the database was lost.')
  })
  await assert.rejects(stopped, (error: unknown) => {
    assert.ok(error instanceof PartlyDone)
    assert.deepEqual(error.records, records)
    return true
  })
  await write(async run => {
    assert.deepEqual(run.finished, [{ part: 'one', records }])
    await mark(run, 'LEG-2')
  })
})

test('a mark is never written over, not even by its own call', async t => {
  const s = await onTheLog(t)
  const { outcome } = await s.write(async run => {
    await s.mark(run, 'LEG-1')
    await assert.rejects(s.mark(run, 'LEG-2'), ToolRefused)
  })
  assert.deepEqual([outcome.records[0]?.id, idIn((await s.rows())[0])], ['LEG-1', 'LEG-1'])
})

test('a try that was taken over marks neither the outcome nor a part of the newer try', async t => {
  const s = await onTheLog(t)
  const result = await s.write(async old => {
    await s.later(30 * SECOND)
    await s.write(async now => {
      await assert.rejects(s.mark(old, 'LEG-1'), ToolRefused)
      await assert.rejects(s.c.db.tx(tx => old.part(tx, 'one', [])), ToolRefused)
      const [row] = await s.rows()
      assert.deepEqual([row?.['outcome'], row?.['parts'], row?.['attempt']], [null, [], 2])
      await s.mark(now, 'LEG-2')
    })
    throw new Error('Too late.')
  })
  assert.deepEqual([result.outcome.records[0]?.id, result.isRepeat], ['LEG-2', true])
})

test('a repeat that takes a call over is renewed as its own try, with ten minutes of its own', async t => {
  const s = await setup(t)
  const [late, repeat] = [s.pause(s.first, 'held'), s.pause(s.second, 'held')]
  const calls = [s.ask(s.first, 'issue', { title: 'Saffron' })]
  await late.reached
  await s.later(11 * MINUTE)
  calls.push(s.ask(s.second, 'issue', { title: 'Saffron' }))
  await repeat.reached
  for (let i = 0; i < 2; i++) {
    await s.later(20 * SECOND)
    await renew(s.second)
  }
  assert.deepEqual(await s.ask(s.first, 'issue', { title: 'Saffron' }), RUNNING)
  repeat.go()
  const answer = await calls[1]
  late.go()
  assert.deepEqual(await calls[0], answer)
  assert.equal(await s.made('issue'), 1)
})

for (const tool of ['silent', 'returns', 'forgets', 'titled', 'named', 'early', 'unmarked', 'doubled'] as const) {
  test(`a write (${tool}) whose outcome is missing, given twice or holds a text saves nothing, and can be sent again`, async t => {
    const s = await setup(t)
    for (const on of [s.first, s.second]) assert.ok(isFault(await s.ask(on, tool, { title: 'Kế hoạch phát hành' })))
    assert.deepEqual([await s.made('issue'), await s.made('requirement')], [0, 0])
    const [row, ...others] = await s.rows()
    assert.deepEqual([others.length, row?.['outcome'], row?.['held_until']], [0, null, null])
  })
}

test('a second change in one part of a write is not saved', async t => {
  const s = await setup(t)
  assert.ok(isFault(await s.ask(s.first, 'twice', { title: 'Saffron' })))
  assert.deepEqual([(await s.rows())[0]?.['outcome'], await s.made('twice')], [null, 1])
})

test('a call that waits for its connection while a repeat takes it over writes nothing', async t => {
  const s = await setup(t)
  const [late, repeat] = [s.pause(s.first, 'held'), s.pause(s.second, 'held')]
  const first = s.ask(s.first, 'issue', { title: 'Saffron' })
  await late.reached
  await s.later(30 * SECOND)
  const busy = await s.c.write(s.grant.id)
  const again = s.ask(s.second, 'issue', { title: 'Saffron' })
  await untilWaiting(s.c.platform, 1)
  const points = pointsOf(s.first)
  late.go()
  await untilWaiting(s.c.platform, 2)
  await busy.end()
  await repeat.reached
  assert.deepEqual([await first, points], [RUNNING, []])
  assert.equal(await s.made('issue'), 0)
  repeat.go()
  assert.equal((await again).isError, undefined)
  assert.equal(await s.made('issue'), 1)
})

test('the server of a call that was taken over does not renew the hold of the repeat', async t => {
  const s = await setup(t)
  const [late, repeat] = [s.pause(s.first, 'held'), s.pause(s.second, 'held')]
  const calls = [s.ask(s.first, 'issue', { title: 'Saffron' })]
  await late.reached
  await s.later(30 * SECOND)
  calls.push(s.ask(s.second, 'issue', { title: 'Saffron' }))
  await repeat.reached
  await s.later(20 * SECOND)
  await renew(s.first)
  await s.later(10 * SECOND)
  const answer = await s.ask(s.first, 'issue', { title: 'Saffron' })
  assert.equal(answer.isError, undefined)
  late.go()
  repeat.go()
  assert.deepEqual(await Promise.all(calls), [answer, answer])
  assert.equal(await s.made('issue'), 1)
})

test('the renewal passes over a row that is locked, renews the others, and asks nothing once every call has ended', async t => {
  const s = await setup(t)
  const release = Promise.withResolvers<void>()
  let held = 0
  s.first.at.reached = async point => {
    if (point !== 'held') return
    held++
    await release.promise
  }
  s.paused.push(() => release.resolve())
  const calls = ['r-1', 'r-2', 'r-3'].map(id => s.ask(s.first, 'issue', { title: 'Saffron', project: id === 'r-3' ? 'nowhere' : 'launch' }, id))
  await waitFor('three calls to be held', () => held === 3)
  await s.later(20 * SECOND)
  await s.c.db.tx(async tx => {
    await tx.query("select 1 from mcp_actions where request_id = 'r-1' for update")
    await waitFor('the renewal to pass over a locked row', renew(s.first), { timeoutMs: 5 * SECOND })
  })
  await s.later(10 * SECOND)
  const { rows } = await s.c.db.query<{ request_id: string }>('select request_id from mcp_actions where held_until > clock_timestamp() order by 1')
  assert.deepEqual(rows.map(row => row.request_id), ['r-2', 'r-3'])
  release.resolve()
  assert.deepEqual((await Promise.all(calls)).map(answer => !answer.isError), [true, true, false])
  const query = t.mock.method(s.first.platform.db, 'query')
  await renew(s.first)
  assert.equal(query.mock.callCount(), 0)
})

test('a call that never ends is renewed for ten minutes and no longer', async t => {
  const s = await setup(t)
  const stuck = s.pause(s.first, 'held')
  const first = s.ask(s.first, 'issue', { title: 'Saffron' })
  await stuck.reached
  await s.later(9 * MINUTE)
  await renew(s.first)
  assert.deepEqual(await s.ask(s.second, 'issue', { title: 'Saffron' }), RUNNING)
  await s.later(MINUTE)
  await renew(s.first)
  const answer = await s.ask(s.second, 'issue', { title: 'Saffron' })
  assert.equal(answer.isError, undefined)
  stuck.go()
  assert.deepEqual(await first, answer)
  assert.equal(await s.made('issue'), 1)
})

test('the clock of a server does not matter to a hold', async t => {
  const s = await setup(t)
  const long = s.pause(s.first, 'held')
  s.first.platform.clock.advance(DAY)
  const first = s.ask(s.first, 'issue', { title: 'Saffron' })
  await long.reached
  assert.deepEqual(await s.ask(s.second, 'issue', { title: 'Saffron' }), RUNNING)
  await s.later(30 * SECOND)
  const answer = await s.ask(s.second, 'issue', { title: 'Saffron' })
  assert.equal(answer.isError, undefined)
  long.go()
  assert.deepEqual(await first, answer)
})

test('the same id with other arguments or for another tool is refused and writes nothing, whether the first call is done or still runs', async t => {
  const s = await setup(t)
  const long = s.pause(s.first, 'held')
  const first = s.ask(s.first, 'issue', { title: 'Saffron' })
  await long.reached
  const others = async () => {
    for (const given of [{ title: 'Crocus' }, { title: 'Saffron', project: 'atelier' }, { title: 'Saffron', labels: [{ name: 'a' }] }]) assert.deepEqual(await s.ask(s.second, 'issue', given), OTHER_CALL)
    for (const tool of ['titled', 'requirement'] as const) assert.deepEqual(await s.ask(s.second, tool, { title: 'Saffron' }), OTHER_CALL)
  }
  await others()
  long.go()
  assert.equal((await first).isError, undefined)
  await others()
  assert.deepEqual([await s.made('issue'), await s.made('requirement')], [1, 0])
})

test('the order of fields does not make other arguments, and the order of a list or a default that is written out does', async t => {
  const s = await setup(t)
  const [a, b] = [{ name: 'a', color: 'red' }, { name: 'b' }]
  const answer = await s.ask(s.first, 'issue', { title: 'Saffron', labels: [a, b], marks: { x: '1', y: '2' } })
  assert.equal(answer.isError, undefined)
  assert.deepEqual(await s.ask(s.first, 'issue', { marks: { y: '2', x: '1' }, labels: [{ color: 'red', name: 'a' }, b], title: 'Saffron' }), answer)
  for (const given of [{ title: 'Saffron', labels: [b, a], marks: { x: '1', y: '2' } }, { title: 'Saffron', labels: [a, b], marks: { x: '1', y: '2' }, project: 'launch' }]) assert.deepEqual(await s.ask(s.first, 'issue', given), OTHER_CALL)
  assert.equal(await s.made('issue'), 1)
})

test('a repeat is known on a newer server whose tool has one more field with a default', async t => {
  const s = await setup(t)
  const answer = await s.ask(s.first, 'issue', { title: 'Saffron' })
  assert.equal(answer.isError, undefined)
  assert.deepEqual(await s.ask(await s.server({ isNewer: true }), 'issue', { title: 'Saffron' }), answer)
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
  await s.c.change(s.owner, s.grant.id, EVERYWHERE, { ...EVERYWHERE, projects: [] })
  assert.deepEqual(await repeat(), MISSING)
  assert.deepEqual(await fresh(), MISSING)
  await s.c.change(s.owner, s.grant.id, { ...EVERYWHERE, projects: [] }, EVERYWHERE)
  assert.equal((await repeat()).isError, undefined)
  const [gone] = await s.first.records.mutate<string>(s.owner, 'browser', [{ mutationId: 'delete', collection: 'issues', id, op: 'delete' }])
  assert.equal(gone?.status, 'applied')
  assert.deepEqual(await repeat(), MISSING)
  await s.c.change(s.owner, s.grant.id, EVERYWHERE, { ...EVERYWHERE, level: 'suggest' })
  assert.deepEqual(await repeat(), refused('There is no such tool.'))
  assert.deepEqual(await fresh(), await repeat())
  await s.c.grants.disconnect(s.owner, s.grant.id)
  assert.deepEqual(await repeat(), ENDED)
  assert.deepEqual(await fresh(), ENDED)
  assert.deepEqual([await s.made('issue'), (await s.rows()).filter(row => row['done_at']).length], [0, 1])
})

test('a row holds ids, revisions, declared facts and times, and nothing of the arguments', async t => {
  const s = await setup(t)
  const id = (await s.ask(s.first, 'issue', { title: 'Saffron' })).structuredContent?.['id']
  const [{ given_hash: hash, started_at: startedAt, done_at: doneAt, ...row } = {}] = await s.rows()
  assert.equal((hash as Buffer).length, 32)
  assert.ok(startedAt instanceof Date && doneAt instanceof Date && startedAt <= doneAt)
  assert.deepEqual(row, {
    grant_id: s.grant.id, request_id: 'r-1', account_id: s.owner.workspace, person_id: s.owner.person, tool: 'issue', attempt: 1, held_until: null, undone_at: null, parts: [],
    outcome: { records: [{ kind: 'issue', id, before: null, after: 1 }], facts: { state: 'open' } },
  })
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
  await s.put(guest, 'teams', 'main', { name: 'Main', key: 'LEG', members: [] })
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
  const platform = await testPlatform({ database: s.c.platform.database, start: s.c.clock.now(), every: (ms, job) => void (ms === HOUR && hourly.push(job)) })
  t.after(() => platform.close())
  serverOn(platform)
  const sweep = async () => {
    for (const job of hourly) await job()
  }
  const { access, refresh } = await s.c.connect(s.owner)
  const grant = await s.c.grants.check(access)
  assert.ok(grant)
  const ask = (id = 'r-1') => s.ask(s.first, 'issue', { title: 'Saffron' }, id, grant)
  const [answer] = [await ask(), await ask('r-2')]
  await s.later(45 * DAY)
  assert.ok(await s.c.store.refresh({ token: refresh, clientId: 'app-one' }, ADDRESS))
  await s.later(45 * DAY - HOUR)
  await sweep()
  assert.deepEqual(await ask(), answer)
  await s.later(HOUR)
  await s.c.db.tx(async tx => {
    await tx.query("select 1 from mcp_actions where request_id = 'r-2' for update")
    await waitFor('the sweep to pass over a locked row', sweep(), { timeoutMs: 5 * SECOND })
  })
  assert.deepEqual((await s.rows()).map(row => row['request_id']), ['r-2'])
  assert.equal((await ask()).isError, undefined)
  assert.equal(await s.made('issue'), 3)
})

test('the module itself says who a connection is to the orders in line', async t => {
  const { first } = await setup(t)
  const { builds } = first.handles[EVERY_MODULE.indexOf(factory)] as FactoryHandle
  assert.throws(() => builds.connections(async (_who, _order, work) => work(null)), /registered already/)
})
