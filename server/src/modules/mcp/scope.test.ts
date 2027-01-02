import assert from 'node:assert/strict'
import { AsyncResource } from 'node:async_hooks'
import { test, type TestContext } from 'node:test'
import type { Tx } from '../../platform/index.ts'
import { untilWaiting } from '../../platform/testing/index.ts'
import { membersFor } from '../identity/testing/members.ts'
import { documentRowsFor, issueRows } from '../workspace/testing/sharedTables.ts'
import { bench } from './testing/bench.ts'
import type { Sent } from './answers.ts'
import type { AgentTool, ReadTool } from './types.ts'

type Data = Record<string, unknown>

const MISSING: Sent = { content: [{ type: 'text', text: 'There is nothing like that here, or this connection can’t open it.' }], isError: true }
const ENDED: Sent = { content: [{ type: 'text', text: 'This connection has ended.' }], isError: true }
const isOpen = (sent: Sent) => !sent.isError
const reading = (name: string, use: ReadTool['use']): ReadTool => ({ name, title: name, words: name, app: 'office', level: 'read', writes: false, input: {}, use })

const place = (team: string | null | undefined, ...members: string[]) => ({ name: 'Place', ...(team !== undefined && { team }), members })
const doors = (access: string, ...members: string[]) => ({ name: 'Team', access, members })

async function studio(t: TestContext) {
  const b = await bench(t)
  const [owner, guest] = [await b.c.person(), await b.c.person('Workshop')]
  const member = await b.c.join(owner, guest)
  await b.put(owner.workspace, [
    ['teams', 'quiet', { name: 'Quiet', access: 'invite', members: [] }],
    ['teams', 'crew', { name: 'Crew', access: 'open', members: [] }],
    ['projects', 'launch', { name: 'Launch', team: 'crew', members: [] }],
    ['projects', 'later', { name: 'Later', team: 'crew', members: [] }],
    ['projects', 'hidden', { name: 'Hidden', team: 'quiet', members: [] }],
    ['issues', 'open', { title: 'Open', team: null, project: 'launch' }],
    ['issues', 'closed', { title: 'Closed', team: 'quiet', project: 'launch' }],
    ['issues', 'private', { title: 'Private', team: null, project: null, importedPrivate: true }],
    ['issues', 'outside', { title: 'Outside', team: null, project: 'later' }],
    ['issues', 'loose', { title: 'Loose', team: null, project: null }],
    ['documents', 'page', { title: 'Page', owner: owner.person, visibility: 'Workspace', project: 'launch' }],
    ['documents', 'drawer', { title: 'Drawer', owner: owner.person, visibility: 'Only you', project: 'launch' }],
    ['documents', 'shelf', { title: 'Shelf', owner: owner.person, visibility: 'Workspace', project: 'later' }],
    ['documents', 'memo', { title: 'Memo', owner: owner.person, visibility: 'Workspace', project: 'launch', issue: 'private' }],
  ])
  return { ...b, owner, member }
}

const CLOSED = { 'does not exist': 'nowhere', 'is closed to Legan': 'private', 'is closed to the person': 'closed', 'is outside the chosen projects': 'outside', 'has no project while projects are chosen': 'loose' }

for (const [why, id] of Object.entries(CLOSED)) {
  test(`an issue that ${why} gets one and the same answer to a read and to a write`, async t => {
    const { member, connect } = await studio(t)
    const { use } = await connect(member, { projects: ['launch'] })
    assert.ok(isOpen(await use('open', { collection: 'issues', id: 'open' })))
    assert.ok(isOpen(await use('save', { id: 'open', project: 'launch' })))
    assert.deepEqual(await use('open', { collection: 'issues', id }), MISSING)
    assert.deepEqual(await use('save', { id, project: 'launch' }), MISSING)
  })
}

test('documents and projects outside the scope are answered like missing ones too', async t => {
  const { member, connect } = await studio(t)
  const { use } = await connect(member, { projects: ['launch', 'hidden'] })
  assert.ok(isOpen(await use('open', { collection: 'documents', id: 'page' })))
  for (const id of ['nowhere', 'drawer', 'shelf', 'memo']) assert.deepEqual(await use('open', { collection: 'documents', id }), MISSING, id)
  assert.ok(isOpen(await use('open', { collection: 'projects', id: 'launch' })))
  for (const id of ['nowhere', 'later', 'hidden']) assert.deepEqual(await use('open', { collection: 'projects', id }), MISSING, id)
})

test('lists and totals hold only what is in the scope, and stay the same when something outside it is added', async t => {
  const { owner, member, connect, put } = await studio(t)
  const [chosen, wide] = [await connect(member, { projects: ['launch'] }), await connect(member)]
  assert.deepEqual([await chosen.names('issues'), await chosen.names('documents'), await chosen.names('projects')], [['Open'], ['Page'], ['Launch']])
  assert.deepEqual([await wide.names('issues'), await wide.names('documents'), await wide.names('projects')], [['Loose', 'Open', 'Outside'], ['Page', 'Shelf'], ['Later', 'Launch'].toSorted()])
  const before = await chosen.use('all', { collection: 'issues' })
  assert.deepEqual([before.structuredContent?.['total'], before.structuredContent?.['next']], [1, null])
  await put(owner.workspace, [
    ['issues', 'aaa', { title: 'First', team: 'quiet', project: 'launch' }],
    ['issues', 'zzz', { title: 'Last', team: null, project: 'later' }],
  ])
  assert.deepEqual(await chosen.use('all', { collection: 'issues' }), before)
})

test('parents, children, notes, runs and needs with anything outside the scope are left out before they are counted', async t => {
  const { owner, member, runs, connect, about } = await studio(t)
  const start = async (sessionId: string, more: Data) => (await runs.start(owner.workspace, { sessionId, agent: 'claude', message: 'Plan', startedBy: owner.person, ...more })).id
  const [inside, outside, mixed, bare, placed, elsewhere] = [
    await start('s-1', { issueId: 'open' }), await start('s-2', { issueId: 'outside' }), await start('s-3', { issueId: 'open', sources: ['shelf'] }),
    await start('s-4', {}), await start('s-5', { projectId: 'launch', issueId: 'open' }), await start('s-6', { projectId: 'later', sources: ['page'] }),
  ]
  about.items = [
    { name: 'child', named: { issues: ['open'] } },
    { name: 'closed child', named: { issues: ['closed'] } },
    { name: 'missing parent', named: { issues: ['nowhere'] } },
    { name: 'note', named: { issues: ['open'], documents: ['page'] } },
    { name: 'note about their own page', named: { issues: ['open'], documents: ['drawer'] } },
    { name: 'note about a page elsewhere', named: { issues: ['open'], documents: ['shelf'] } },
    { name: 'requirement', named: { projects: ['launch'] } },
    { name: 'requirement elsewhere', named: { projects: ['later'] } },
    { name: 'nowhere at all', named: {} },
    { name: 'run', named: { runs: [inside] } },
    { name: 'placed run', named: { runs: [placed] } },
    { name: 'run outside', named: { runs: [outside] } },
    { name: 'mixed run', named: { runs: [mixed] } },
    { name: 'bare run', named: { runs: [bare] } },
    { name: 'run of a project elsewhere', named: { runs: [elsewhere] } },
    { name: 'missing run', named: { runs: ['run_nowhere'] } },
    { name: 'need', named: { projects: ['launch'], issues: ['open'], runs: [inside] } },
    { name: 'need of a run elsewhere', named: { projects: ['launch'], issues: ['open'], runs: [outside] } },
  ]
  const chosen = await (await connect(owner, { projects: ['launch'] })).use('beside')
  assert.deepEqual([chosen.content[0].text.split(','), chosen.structuredContent], [['child', 'note', 'note about their own page', 'requirement', 'run', 'placed run', 'need'], { count: 7 }])
  const wide = await (await connect(member)).use('beside')
  assert.deepEqual(wide.content[0].text.split(','), ['child', 'note', 'note about a page elsewhere', 'requirement', 'requirement elsewhere', 'nowhere at all', 'run', 'placed run', 'run outside', 'mixed run', 'run of a project elsewhere', 'need', 'need of a run elsewhere'])
})

test('a run is inside only when every turn before it, and all that every turn was given, is inside', async t => {
  const { owner, runs, connect, about } = await studio(t)
  const start = async (sessionId: string, more: Data) => (await runs.start(owner.workspace, { sessionId, agent: 'claude', message: 'Plan', startedBy: owner.person, ...more })).id
  const turns: Record<string, string> = {}
  const say = async (name: string, more: Data) => {
    const id = await start(name.split(' ')[0]!, more)
    turns[name] = id
    await runs.stop(owner.workspace, id)
  }
  await say('good first', { projectId: 'launch' })
  await say('good second', { projectId: 'launch', issueId: 'open', sources: ['page'] })
  await say('moved first', { projectId: 'later' })
  await say('moved second', { projectId: 'launch' })
  await say('given first', { projectId: 'launch', sources: ['shelf'] })
  await say('given second', { projectId: 'launch' })
  await say('about first', { projectId: 'later', issueId: 'open' })
  await say('about second', { projectId: 'launch', issueId: 'open' })
  await say('bare first', {})
  await say('bare second', { projectId: 'launch' })
  await say('left first', { projectId: 'launch' })
  await say('left second', { projectId: 'later' })
  about.items = Object.entries(turns).map(([name, id]) => ({ name, named: { runs: [id] } }))
  const inside = async (projects: string[]) => (await (await connect(owner, { projects })).use('beside')).content[0].text.split(',')
  assert.deepEqual(await inside(['launch']), ['good first', 'good second', 'about first', 'about second', 'left first'])
  assert.deepEqual(await inside(['launch', 'later']), Object.keys(turns).filter(name => !name.startsWith('bare')))
})

test('the scope of 200 runs and 200 issues takes as many queries as the scope of two', async t => {
  let asked = 0
  let looked: readonly string[] = []
  const counted = (tx: Tx): Tx => ({
    ...tx,
    query(sql, params) {
      asked++
      return tx.query(sql, params)
    },
  })
  const b = await bench(t, {
    tools: ({ db }): AgentTool[] => [
      reading('runs', (_given, call) => db.tx(async tx => ({ text: String((await (await call.scopeIn(counted(tx))).keep(looked, id => ({ runs: [id] }))).length), data: {} }))),
      reading('issues', (_given, call) => db.tx(async tx => ({ text: String((await (await call.scopeIn(counted(tx))).list('issues', { ids: looked })).length), data: {} }))),
    ],
  })
  const owner = await b.c.person()
  const issues = Array.from({ length: 200 }, (_, at) => `one-${at}`)
  await b.put(owner.workspace, [['projects', 'launch', { name: 'Launch', team: null, members: [] }]])
  await b.put(owner.workspace, issues.map(id => ['issues', id, { title: id, team: null, project: 'launch', parent: 'one-0' }] as const))
  const runs: string[] = []
  for (const issueId of issues) runs.push((await b.runs.start(owner.workspace, { sessionId: `s-${issueId}`, agent: 'claude', message: 'Plan', startedBy: owner.person, issueId })).id)
  const check = async (use: (name: string) => Promise<Sent>, who: string) => {
    for (const [name, ids] of [['runs', runs], ['issues', issues]] as const) {
      const costs: number[] = []
      for (const most of [2, 200]) {
        looked = ids.slice(0, most)
        asked = 0
        assert.equal((await use(name)).content[0].text, String(most), `${who}, ${name}`)
        costs.push(asked)
      }
      assert.equal(costs[1], costs[0], `${who}, ${name}`)
      assert.ok(costs[0]! > 0 && costs[0]! < 60, `${who}, ${name}: ${costs[0]}`)
    }
  }
  const alone = [(await b.connect(owner)).use, (await b.connect(owner, { projects: ['launch'] })).use] as const
  await check(alone[0], 'alone')
  await check(alone[1], 'alone, chosen')
  const member = await b.c.join(owner, await b.c.person('Workshop'))
  await check((await b.connect(member)).use, 'member')
  await check((await b.connect(member, { projects: ['launch'] })).use, 'member, chosen')
})

test('a run about an issue that was closed to Legan since is left out, also for a person alone', async t => {
  const b = await bench(t)
  const owner = await b.c.person()
  await b.put(owner.workspace, [['projects', 'launch', { name: 'Launch', team: null, members: [] }], ['issues', 'brought', { title: 'Brought', team: null, project: 'launch', importedPrivate: true }]])
  const { id } = await b.runs.start(owner.workspace, { sessionId: 's-1', agent: 'claude', message: 'Plan', startedBy: owner.person, issueId: 'brought' })
  b.about.items = [{ name: 'run', named: { runs: [id] } }, { name: 'missing run', named: { runs: ['run_nowhere'] } }]
  const { use } = await b.connect(owner)
  assert.equal((await use('beside')).content[0].text, 'run')
  const [moved] = await b.records.mutate<string>(owner.workspace, 'browser', [{ mutationId: 'away', op: 'patch', collection: 'issues', id: 'brought', data: { project: null } }])
  assert.equal(moved?.status, 'applied')
  assert.deepEqual((await use('beside')).structuredContent, { count: 0 })
})

test('moving a record out of the chosen projects, or making one there, is refused and changes nothing', async t => {
  const { owner, records, put, connect } = await studio(t)
  await put(owner.workspace, [['projects', 'apart', { name: 'Apart', team: null, members: [] }]])
  const { use } = await connect(owner, { projects: ['launch', 'later', 'hidden'] })
  for (const project of [null, 'apart', 'hidden', 'nowhere']) {
    assert.deepEqual(await use('save', { id: 'open', project }), MISSING, String(project))
    assert.deepEqual(await use('make', { project }), MISSING, String(project))
  }
  assert.equal((await records.everyId(owner.workspace, 'issues')).length, 5)
  assert.equal((await records.get(owner.workspace, 'issues', 'open'))?.data?.['project'], 'launch')
  assert.ok(isOpen(await use('save', { id: 'open', project: 'later' })))
  assert.ok(isOpen(await use('make', { project: 'launch' })))
  assert.equal((await records.everyId(owner.workspace, 'issues')).length, 6)
})

test('a write that would close its own record to Legan is refused, also with all projects', async t => {
  const { owner, records, put, connect } = await studio(t)
  await put(owner.workspace, [['issues', 'brought', { title: 'Brought', team: null, project: 'launch', importedPrivate: true }]])
  const { use } = await connect(owner)
  assert.deepEqual(await use('save', { id: 'brought', project: null }), MISSING)
  assert.deepEqual(await use('make', { project: null, isPrivate: true }), MISSING)
  assert.equal((await records.get(owner.workspace, 'issues', 'brought'))?.data?.['project'], 'launch')
  assert.ok(isOpen(await use('save', { id: 'brought', project: 'later' })))
})

test('a renamed project stays chosen, and a deleted one drops out with everything in it', async t => {
  const { owner, records, drop, connect } = await studio(t)
  const { use, names } = await connect(owner, { projects: ['launch', 'later'] })
  const [renamed] = await records.mutate<string>(owner.workspace, 'browser', [{ mutationId: 'rename', op: 'patch', collection: 'projects', id: 'launch', data: { name: 'Lift-off' } }])
  assert.equal(renamed?.status, 'applied')
  assert.deepEqual(await names('projects'), ['Later', 'Lift-off'])
  assert.ok((await names('issues')).includes('Open'))
  await drop(owner.workspace, 'projects', 'launch')
  assert.deepEqual([await names('projects'), await names('issues'), await names('documents')], [['Later'], ['Outside'], ['Shelf']])
  assert.deepEqual(await use('open', { collection: 'issues', id: 'open' }), MISSING)
  await drop(owner.workspace, 'projects', 'later')
  assert.deepEqual([await names('projects'), await names('issues'), await names('documents')], [[], [], []])
})

test('a read keeps to one moment: what changes during it shows only in the next one', async t => {
  const { c, owner, between, records, connect } = await studio(t)
  const { id, use } = await connect(owner, { projects: ['launch'] })
  between.read = async () => {
    delete between.read
    await records.mutate<string>(owner.workspace, 'browser', [{ mutationId: 'away', op: 'patch', collection: 'issues', id: 'open', data: { project: 'later' } }])
    assert.equal(typeof await c.change(owner, id, { level: 'full', projects: ['launch'], repositories: 'all' }, { level: 'read', projects: [], repositories: [] }), 'object')
  }
  assert.ok(isOpen(await use('open', { collection: 'issues', id: 'open' })))
  assert.deepEqual(await use('open', { collection: 'issues', id: 'open' }), MISSING)
})

test('a read does not wait for a write of the same connection', async t => {
  const { c, owner, connect } = await studio(t)
  const { id, use } = await connect(owner)
  const write = await c.write(id)
  assert.ok(isOpen(await use('open', { collection: 'issues', id: 'open' })))
  await write.end()
})

test('nobody can move a record between the look at its scope and the write', async t => {
  const { c, owner, between, records, connect } = await studio(t)
  const { use } = await connect(owner, { projects: ['launch'] })
  let moved: Promise<unknown> | undefined
  between.write = AsyncResource.bind(async () => {
    moved = records.mutate<string>(owner.workspace, 'browser', [{ mutationId: 'away', op: 'patch', collection: 'issues', id: 'open', data: { project: 'later' } }])
    await untilWaiting(c.platform, 1)
  })
  assert.ok(isOpen(await use('save', { id: 'open', project: 'launch' })))
  await moved
  assert.equal((await records.get(owner.workspace, 'issues', 'open'))?.data?.['project'], 'later')
})

test('every row of the shared table of document rights holds for a call of a tool, and a guest gets nothing from any', async t => {
  const b = await bench(t)
  const [owner, guest] = [await b.c.person(), await b.c.person('Workshop')]
  const member = await b.c.join(owner, guest)
  let checked = 0
  for (const reader of [member, owner]) {
    const { person } = reader
    await b.put(owner.workspace, [
      ['teams', 'listed', doors('open', person)], ['teams', 'open', doors('open')], ['teams', 'private', doors('invite')], ['teams', 'joined', doors('private', person)],
      ...Object.entries({
        mine: place('private', person), shared: place('open'), closed: place('private'), solo: place(null, person), soloToo: place(null), mineOpen: place('open', person), mineJoined: place('joined', person),
        inner: place('joined'), lost: place('gone', person), lostToo: place('gone'), unset: place(undefined, person), unsetToo: place(undefined),
      }).map(([id, data]) => ['projects', id, data] as const),
    ])
    const { use, offered } = await b.connect(reader)
    for (const [at, [name, doc, role, expected]] of documentRowsFor(person).entries()) {
      if ((role === 'Owner') !== (reader === owner)) continue
      if (role !== 'Owner') await membersFor(b.c.db, owner.workspace).setRole(person, role)
      const id = `doc-${at}`
      await b.put(owner.workspace, [['documents', id, { title: name, ...doc }]])
      const sent = await use('open', { collection: 'documents', id })
      const answer = role === 'Guest' ? ENDED : MISSING
      const opens = role !== 'Guest' && expected !== null
      assert.deepEqual(opens ? isOpen(sent) : sent, opens || answer, `${name}, ${role}`)
      assert.equal((await offered()).length > 0, role !== 'Guest')
      checked++
    }
  }
  assert.equal(checked, documentRowsFor(owner.person).length)
  assert.ok(checked > 50)
})

test('every row of the shared table of private issues holds for a call of a tool, also in chosen projects', async t => {
  const b = await bench(t)
  const owner = await b.c.person()
  const rows = issueRows()
  assert.ok(rows.length > 0)
  await b.put(owner.workspace, [['projects', 'launch', { name: 'Launch', team: null, members: [] }], ...rows.map(({ issue }, at) => ['issues', `row-${at}`, { title: `Row ${at}`, team: null, ...issue }] as const)])
  const [wide, chosen] = [await b.connect(owner), await b.connect(owner, { projects: ['launch'] })]
  for (const [at, { issue, read }] of rows.entries()) {
    const asked = { collection: 'issues', id: `row-${at}` }
    const isInside = read && issue['project'] === 'launch'
    for (const [sent, opens] of [[await wide.use('open', asked), read], [await chosen.use('open', asked), isInside]] as const) {
      assert.deepEqual(opens ? isOpen(sent) : sent, opens || MISSING, JSON.stringify(issue))
    }
  }
  assert.deepEqual((await wide.names('issues')).length, rows.filter(({ read }) => read).length)
})

test('Factory tools are for the connection of a workspace’s owner', async t => {
  const { owner, member, connect } = await studio(t)
  const [own, theirs] = [await connect(owner), await connect(member)]
  assert.deepEqual([(await own.offered()).includes('order'), (await theirs.offered()).includes('order')], [true, false])
  assert.equal((await own.use('order')).content[0].text, 'Order')
  assert.deepEqual(await theirs.use('order'), await theirs.use('nothing'))
})
