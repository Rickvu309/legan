import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import type { AccountId } from '../../platform/index.ts'
import { testApp } from '../../platform/testing/index.ts'
import { identity, testSignIn } from '../identity/index.ts'
import { membersFor } from '../identity/testing/members.ts'
import { workspace, type Change, type Mutation } from './index.ts'
import { syncRead } from './read.ts'

async function setup(t: TestContext) {
  const { app, platform } = await testApp([identity, workspace])
  t.after(() => platform.close())
  const { db } = platform
  const people = identity.start(platform, () => { throw new Error('Unexpected dependency') })
  const records = workspace.start(platform, <H extends object>() => people as unknown as H)
  const signIn = async () => (await testSignIn(app, platform)).accountId
  const { accountId: owner, headers } = await testSignIn(app, platform)
  assert.equal((await app.request('/api/auth/workspace', { method: 'POST', headers, body: JSON.stringify({ name: 'Studio' }) })).status, 201)
  const [admin, member, guest] = [await signIn(), await signIn(), await signIn()]
  const members = membersFor(db, owner)
  await members.allowSeveral()
  for (const [person, role] of [[admin, 'Admin'], [member, 'Member'], [guest, 'Guest']] as const) await members.join(person, role)
  const everyone = { owner, admin, member, guest }
  let n = 0
  const write = async (...changes: [op: Mutation['op'], collection: string, id: string, data?: Record<string, unknown>][]) => {
    const results = await records.mutate(owner, 'browser', changes.map(([op, collection, id, data]) => ({ mutationId: `m${n++}`, op, collection, id, ...(data && { data }) }) as Mutation))
    assert.deepEqual(results.filter(result => result.status !== 'applied'), [])
  }
  const readerOf = (person: AccountId) => ({ workspace: owner, person })
  const sync = (person: AccountId) => syncRead(db, people, readerOf(person))
  const shown = async (person: AccountId) => (await sync(person).snapshot())?.value.records ?? []
  const pages = async (person: AccountId) => {
    const changes: Change[] = []
    for (let start: 'fresh' | symbol = 'fresh'; ;) {
      const page = await sync(person).changes(start, 9)
      assert.ok(!page.resync)
      changes.push(...page.changes)
      if (!page.more) return changes
      start = page.continuation
    }
  }
  const advanced = async (work: () => Promise<unknown>) => {
    const before = await members.revisions()
    await work()
    const after = await members.revisions()
    return Object.entries(everyone).filter(([, person]) => after.get(person) !== before.get(person)).map(([who]) => who).toSorted()
  }
  await write(
    ['put', 'teams', 'open', { name: 'Studio', members: [] }],
    ['put', 'teams', 'closed', { name: 'Board', key: 'BRD', access: 'invite', lead: member, members: [member], description: 'Pay round' }],
    ['put', 'projects', 'free', { name: 'Launch', team: 'open', members: [] }],
    ['put', 'projects', 'inner', { name: 'Raises', team: 'closed', members: [admin] }],
  )
  return { db, records, ...everyone, everyone, write, readerOf, sync, shown, pages, advanced }
}

test('each person gets the issues, projects, teams and labels their places open', async t => {
  const { everyone, write, shown, pages } = await setup(t)
  await write(
    ['put', 'issues', 'A-1', { title: 'Plan', team: 'open' }],
    ['put', 'issues', 'A-2', { title: 'Salary', team: 'closed' }],
    ['put', 'issues', 'A-3', { title: 'Bonus', team: 'open', project: 'inner' }],
    ['put', 'issues', 'A-4', { title: 'Mail', team: 'open', project: null, importedPrivate: true }],
    ['put', 'issues', 'A-5', { title: 'Loose' }],
    ['put', 'labels', 'invoice', { name: 'Invoice' }],
    ['put', 'labelGroups', 'kind', { name: 'Kind' }],
  )
  const ordinary = ['A-1', 'free', 'invoice', 'kind', 'open']
  const expected = {
    owner: [...ordinary, 'A-4', 'A-5', 'closed'].toSorted(),
    admin: ordinary.toSorted(),
    member: [...ordinary, 'A-2', 'A-3', 'closed', 'inner'].toSorted(),
    guest: [],
  }
  const ids = async (read: typeof shown | typeof pages) => Object.fromEntries(await Promise.all(Object.entries(everyone).map(async ([who, person]) => [who, (await read(person)).map(({ id }) => id).toSorted()])))
  assert.deepEqual(await ids(shown), expected)
  assert.deepEqual(await ids(pages), expected)
})

test('an owner outside a private team gets its name and never who is in it, from every read', async t => {
  const { records, owner, member, readerOf, shown, pages } = await setup(t)
  const reads = async (person: AccountId) => {
    const reader = readerOf(person)
    return Promise.all([
      shown(person),
      pages(person),
      records.list(reader, 'teams'),
      records.get(reader, 'teams', 'closed'),
      records.list(reader, 'teams', { fields: ['name', 'members', 'lead', 'description'] }),
      records.past(reader, 'teams', 'closed', ['name', 'members', 'lead', 'description']),
    ])
  }
  for (const read of await reads(owner)) {
    const text = JSON.stringify(read)
    assert.deepEqual([text.includes('Board'), text.includes(member), text.includes('Pay round')], [true, false, false])
  }
  for (const read of await reads(member)) {
    const text = JSON.stringify(read)
    assert.deepEqual([text.includes('Board'), text.includes(member), text.includes('Pay round')], [true, true, true])
  }
})

test('a change of an issue’s place advances exactly the people who lose or gain it', async t => {
  const { write, advanced } = await setup(t)
  const cases: [string, Parameters<typeof write>[0], string[]][] = [
    ['a new issue', ['put', 'issues', 'A-1', { title: 'Plan', team: 'open' }], []],
    ['its words', ['patch', 'issues', 'A-1', { title: 'Plans' }], []],
    ['into a private team', ['patch', 'issues', 'A-1', { team: 'closed' }], ['admin', 'owner']],
    ['into an open team', ['patch', 'issues', 'A-1', { team: 'open' }], ['admin', 'owner']],
    ['into a project of a private team', ['patch', 'issues', 'A-1', { project: 'inner' }], ['admin', 'owner']],
    ['out of the project', ['patch', 'issues', 'A-1', { project: null }], ['admin', 'owner']],
    ['marked private', ['patch', 'issues', 'A-1', { importedPrivate: true }], ['admin', 'member']],
    ['shown to all', ['patch', 'issues', 'A-1', { importedPrivate: false }], ['admin', 'member']],
    ['deleted', ['delete', 'issues', 'A-1'], ['admin', 'member', 'owner']],
    ['made again', ['put', 'issues', 'A-1', { title: 'Plan', team: 'open' }], ['admin', 'member', 'owner']],
  ]
  for (const [what, change, expected] of cases) assert.deepEqual(await advanced(() => write(change)), expected, what)
})

test('an issue that moves into a private team leaves the pages of those outside it', async t => {
  const { admin, member, write, sync, shown, pages } = await setup(t)
  await write(['put', 'issues', 'A-1', { title: 'Plan', team: 'open' }])
  assert.ok((await shown(admin)).some(({ id }) => id === 'A-1'))
  const start = async (person: AccountId) => (await sync(person).snapshot())!.continuation
  const before = { admin: await start(admin), member: await start(member) }
  await write(['patch', 'issues', 'A-1', { team: 'closed', title: 'Salary' }])
  assert.equal((await sync(admin).changes(before.admin, 9)).resync, true)
  const next = await sync(member).changes(before.member, 9)
  assert.deepEqual(!next.resync && next.changes.map(({ id, data }) => [id, data?.['title']]), [['A-1', 'Salary']])
  assert.deepEqual([await shown(admin), await pages(admin)].map(read => read.some(({ id }) => id === 'A-1')), [false, false])
  assert.deepEqual([await shown(member), await pages(member)].map(read => read.some(({ id }) => id === 'A-1')), [true, true])
})

test('an issue that moves out of a private team keeps its earlier words there', async t => {
  const { admin, member, write, pages } = await setup(t)
  await write(['put', 'issues', 'A-1', { title: 'Salary', team: 'closed' }])
  await write(['patch', 'issues', 'A-1', { title: 'Plan', team: 'open' }])
  const titles = async (person: AccountId) => (await pages(person)).filter(({ id }) => id === 'A-1').map(({ data }) => data?.['title'])
  assert.deepEqual([await titles(admin), await titles(member)], [['Plan'], ['Salary', 'Plan']])
})

test('a deleted label leaves the page of everyone who had it and no one else hears of it', async t => {
  const { member, guest, write, sync } = await setup(t)
  await write(['put', 'labels', 'invoice', { name: 'Invoice' }])
  const start = async (person: AccountId) => (await sync(person).snapshot())!.continuation
  const before = { member: await start(member), guest: await start(guest) }
  await write(['delete', 'labels', 'invoice'])
  const [forMember, forGuest] = [await sync(member).changes(before.member, 9), await sync(guest).changes(before.guest, 9)]
  assert.deepEqual(!forMember.resync && forMember.changes.map(({ id, deleted, data }) => [id, deleted, data]), [['invoice', true, null]])
  assert.deepEqual(!forGuest.resync && forGuest.changes, [])
})

test('people, templates, automations, views and the workspace go by their kind and their team', async t => {
  const { owner, admin, member, guest, write, shown, pages } = await setup(t)
  await write(
    ['put', 'people', 'mv', { name: 'Mai', email: 'mai@example.test', teams: ['open', 'closed'] }],
    ['put', 'templates', 'plain', { name: 'Bug', body: 'Steps' }],
    ['put', 'templates', 'pay', { name: 'Raise', body: 'Sum', team: 'closed' }],
    ['put', 'automations', 'digest', { name: 'Digest', team: 'open', instructions: 'Sum up' }],
    ['put', 'savedViews', 'mine', { name: 'Mine', owner: 'mv', shared: 'Only me', team: null }],
    ['put', 'savedViews', 'theirs', { name: 'Theirs', owner: member, shared: 'Only me', team: null }],
    ['put', 'savedViews', 'all', { name: 'All', owner: member, shared: 'Workspace', team: null }],
    ['put', 'savedViews', 'board', { name: 'Raises', owner: 'mv', shared: 'closed', team: null }],
    ['put', 'savedViews', 'team', { name: 'Team', owner: member, shared: 'open', team: null }],
    ['put', 'savedViews', 'guests', { name: 'Guests', owner: guest, shared: 'Only me', team: null }],
    ['put', 'savedViews', 'private', { name: 'Private', owner: member, shared: 'closed', team: null }],
    ['put', 'orgViews', 'named', { name: 'Named', owner: member, shared: 'Studio' }],
    ['put', 'storeValues', 'workspace', { value: { name: 'Studio', slug: 'studio', color: '#123456', description: 'Plans', homeSections: [] } }],
    ['put', 'storeValues', 'settings', { value: { zone: 'ICT' } }],
    ['put', 'storeValues', 'agent', { value: { name: 'Bot' } }],
    ['put', 'invites', 'one', { email: 'new@example.test' }],
    ['put', 'connections', 'mail', { name: 'Mail' }],
  )
  const kinds = ['people', 'templates', 'automations', 'savedViews', 'orgViews', 'storeValues', 'invites', 'connections']
  const expected: [AccountId, string[]][] = [
    [owner, ['agent', 'all', 'board', 'digest', 'mail', 'mine', 'mv', 'one', 'plain', 'settings', 'team', 'workspace']],
    [admin, ['all', 'digest', 'mv', 'plain', 'team', 'workspace']],
    [member, ['all', 'board', 'digest', 'mv', 'named', 'pay', 'plain', 'private', 'team', 'theirs', 'workspace']],
    [guest, ['guests']],
  ]
  for (const read of [shown, pages]) for (const [person, ids] of expected) {
    const records = (await read(person)).filter(({ collection }) => kinds.includes(collection))
    assert.deepEqual(records.map(({ id }) => id).toSorted(), ids)
    const data = (id: string) => records.find(record => record.id === id)?.data
    if (person === guest) continue
    assert.deepEqual(data('mv')?.['teams'], person === owner ? [] : person === member ? ['open', 'closed'] : ['open'])
    assert.deepEqual(Object.keys(data('digest') ?? {}), person === owner ? ['name', 'team', 'instructions'] : ['name'])
    assert.deepEqual(Object.keys(data('workspace')?.['value'] ?? {}).toSorted(), person === owner ? ['color', 'description', 'homeSections', 'name', 'slug'] : ['color', 'name', 'slug'])
  }
})

test('a view that is shared or closed again advances exactly the people who gain or lose it, and keeps its earlier words', async t => {
  const { admin, member, write, advanced, pages } = await setup(t)
  const view = { name: 'Raises', owner: member, shared: 'Only me', team: null }
  assert.deepEqual(await advanced(() => write(['put', 'savedViews', 'v', view])), [])
  assert.deepEqual(await advanced(() => write(['patch', 'savedViews', 'v', { name: 'Plans', shared: 'Workspace' }])), ['admin', 'owner'])
  const names = async (person: AccountId) => (await pages(person)).filter(({ id }) => id === 'v').map(({ data }) => data?.['name'])
  assert.deepEqual([await names(admin), await names(member)], [['Plans'], ['Raises', 'Plans']])
  assert.deepEqual(await advanced(() => write(['patch', 'savedViews', 'v', { shared: 'Only me' }])), ['admin', 'owner'])
  assert.deepEqual([await names(admin), (await names(member)).length], [[], 3])
  assert.deepEqual(await advanced(() => write(['patch', 'savedViews', 'v', { shared: 'closed' }])), [])
  assert.deepEqual(await advanced(() => write(['patch', 'savedViews', 'v', { shared: 'open' }])), ['admin', 'owner'])
  assert.deepEqual(await advanced(() => write(['patch', 'savedViews', 'v', { shared: 'Studio' }])), ['admin', 'owner'])
})

test('a team and a project that open keep what they said while they were closed', async t => {
  const { records, owner, admin, member, readerOf, write, pages } = await setup(t)
  await write(['patch', 'projects', 'inner', { summary: 'Sums' }])
  await write(['patch', 'projects', 'inner', { summary: 'Plans', team: 'open' }])
  const said = async (person: AccountId, collection: string, id: string, field: string) => {
    const own = (await pages(person)).filter(record => record.collection === collection && record.id === id).map(({ data }) => data?.[field])
    assert.deepEqual((await records.past(readerOf(person), collection, id, [field])).map(data => data[field]), own)
    return own
  }
  assert.deepEqual(await said(admin, 'projects', 'inner', 'summary'), ['Plans'])
  assert.deepEqual(await said(member, 'projects', 'inner', 'summary'), [undefined, 'Sums', 'Plans'])
  await write(['patch', 'teams', 'closed', { access: 'open', description: 'Plans' }])
  assert.deepEqual(await said(admin, 'teams', 'closed', 'description'), ['Plans'])
  assert.deepEqual(await said(owner, 'teams', 'closed', 'description'), [undefined, 'Plans'])
  assert.deepEqual(await said(member, 'teams', 'closed', 'description'), ['Pay round', 'Plans'])
})

test('a deleted project or team ends on the page that still holds its earlier words', async t => {
  const { owner, admin, member, guest, write, pages } = await setup(t)
  await write(['delete', 'projects', 'free'])
  await write(['delete', 'projects', 'inner'], ['delete', 'teams', 'closed'])
  const left = async (person: AccountId) => {
    const held = new Set<string>()
    for (const { id, deleted } of await pages(person)) {
      if (deleted) held.delete(id)
      else held.add(id)
    }
    return [...held]
  }
  assert.deepEqual([await left(owner), await left(admin), await left(member), await left(guest)], [['open'], ['open'], ['open'], []])
})

test('running numbers go to those who get the team whole', async t => {
  const { everyone, write, sync } = await setup(t)
  await write(
    ['patch', 'teams', 'open', { key: 'WEB' }],
    ['put', 'issues', 'WEB-4', { title: 'Plan', team: 'open' }],
    ['put', 'issues', 'BRD-9', { title: 'Salary', team: 'closed' }],
    ['put', 'issues', 'OLD-3', { title: 'Old', team: 'open' }],
  )
  const numbers = Object.fromEntries(await Promise.all(Object.entries(everyone).map(async ([who, person]) => [who, (await sync(person).snapshot())?.value.numbers])))
  assert.deepEqual(numbers, { owner: { WEB: 4, OLD: 3 }, admin: { WEB: 4 }, member: { WEB: 4, BRD: 9 }, guest: {} })
})

test('ids are told only for the records a person may read', async t => {
  const { records, everyone, owner, admin, member, guest, readerOf, write } = await setup(t)
  await write(
    ['put', 'issues', 'A-1', { title: 'Plan', team: 'open' }],
    ['put', 'issues', 'A-2', { title: 'Salary', team: 'closed' }],
    ['put', 'issues', 'A-3', { title: 'Bonus', team: 'open', project: 'inner' }],
  )
  const [open, all] = [['A-1'], ['A-1', 'A-2', 'A-3']]
  for (const [person, issues, teams, projects] of [
    [owner, open, ['closed', 'open'], ['free']], [admin, open, ['open'], ['free']], [member, all, ['closed', 'open'], ['free', 'inner']], [guest, [], [], []],
  ] as const) {
    const reader = readerOf(person)
    assert.deepEqual((await records.everyId(reader, 'issues')).toSorted(), issues)
    assert.deepEqual((await records.known(reader, all)).toSorted(), issues)
    assert.deepEqual((await records.everyId(reader, 'teams')).toSorted(), teams)
    assert.deepEqual((await records.everyId(reader, 'projects')).toSorted(), projects)
  }
  assert.equal(Object.keys(everyone).length, 4)
})

test('a team nobody can read keeps its issues closed until its owner mends it', async t => {
  const { owner, admin, member, db, write, advanced, shown } = await setup(t)
  await write(['put', 'issues', 'A-1', { title: 'Plan', team: 'open' }])
  await db.query(`update workspace_records set data = '{"name":"Studio","members":"all"}' where account_id = $1 and collection = 'teams' and id = 'open'`, [owner])
  const open = async (person: AccountId) => (await shown(person)).filter(({ id }) => ['A-1', 'free', 'open'].includes(id)).map(({ id, data }) => [id, Object.keys(data ?? {}).includes('members')])
  assert.deepEqual([await open(owner), await open(admin), await open(member)], [[['open', false]], [], []])
  assert.deepEqual(await advanced(() => write(['patch', 'teams', 'open', { members: ['mv'], access: 'invite' }])), ['admin', 'guest', 'member', 'owner'])
  assert.deepEqual([await open(owner), await open(admin), await open(member)], [[['A-1', false], ['free', true], ['open', true]], [], []])
})

test('a change of team members refreshes the feed, issues and profile together', async t => {
  const { owner, member, write, sync, shown, pages } = await setup(t)
  await write(
    ['put', 'people', member, { name: 'Sam', teams: ['closed'] }],
    ['put', 'teamActivity', 'closed', { value: [{ id: 'one', who: member, text: 'Joined' }] }],
    ['put', 'issues', 'A-1', { title: 'Plan', team: 'closed' }],
  )
  const page = sync(member)
  const before = await page.snapshot()
  assert.ok(before)
  const kinds = (rows: Awaited<ReturnType<typeof shown>>) => rows.filter(row => ['closed', 'A-1', 'inner'].includes(row.id)).map(row => row.collection).toSorted()
  assert.deepEqual(kinds(before.value.records), ['issues', 'projects', 'teamActivity', 'teams'])
  await write(['patch', 'teams', 'closed', { members: [owner], lead: null }])
  assert.deepEqual(await page.changes(before.continuation, 9), { resync: true })
  for (const read of [shown, pages]) {
    const rows = await read(member)
    assert.deepEqual(kinds(rows), [])
    assert.deepEqual(rows.find(row => row.id === member)?.data?.['teams'], [])
  }
})

test('a team summary keeps the same fields when read from an earlier page', async t => {
  const { owner, member, write, pages } = await setup(t)
  await write(['patch', 'teams', 'closed', { members: [member, owner] }])
  await write(['patch', 'teams', 'closed', { members: [member] }])
  const summaries = (await pages(owner)).filter(row => row.collection === 'teams' && row.id === 'closed')
  assert.equal(summaries.length, 3)
  for (const row of summaries) assert.deepEqual(row.data, { name: 'Board', key: 'BRD', access: 'invite' })
})
