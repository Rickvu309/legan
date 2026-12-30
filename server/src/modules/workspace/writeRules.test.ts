import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { migrate, newId, type AccountId, type Tx } from '../../platform/index.ts'
import { testPlatform } from '../../platform/testing/index.ts'
import { identity } from '../identity/index.ts'
import { fingerprint } from './fingerprint.ts'
import { namedElsewhere } from './namedPlaces.ts'
import { applyInParts } from './parts.ts'
import { LIMITS } from './limits.ts'
import { PERSON_KEYS } from './replay.ts'
import { workspace, type Mutation, type MutationResult, type Reader } from './index.ts'

type Data = Record<string, unknown>
type Seed = readonly [collection: string, id: string, data: Data | null]

const platform = await testPlatform()
after(() => platform.close())
const { db } = platform
await migrate(db, [identity, workspace])
const signedIn = identity.start(platform, () => { throw new Error('Unexpected dependency') })
const roles = new Map<string, 'Owner' | 'Admin' | 'Member' | 'Guest'>()
const service = {
  ...signedIn,
  async membershipIn(_tx: Tx, { workspace: account, person }: Reader) {
    const role = roles.get(`${account} ${person}`)
    const several = [...roles.keys()].filter(key => key.startsWith(`${account} `)).length > 1
    return role ? { role, sole: !several } : null
  },
}
const ws = workspace.start(platform, <H extends object>() => service as unknown as H)

let sent = 0
const change = (op: Mutation['op'], collection: string, id: string, data?: Data, more: Partial<Mutation> = {}) => ({ mutationId: `m-${++sent}`, op, collection, id, ...(data && { data }), ...more }) as Mutation
const send = (by: Reader, changes: readonly Mutation[], options: { tx?: Tx } = {}) => ws.mutate(by, 'browser', changes, options)
const statuses = (results: readonly MutationResult[]) => results.map(({ status }) => status)

async function place(...seeds: Seed[]) {
  const account = newId('acct')
  const [admin, member, guest] = [newId('acct'), newId('acct'), newId('acct')]
  for (const [person, role] of [[account, 'Owner'], [admin, 'Admin'], [member, 'Member'], [guest, 'Guest']] as const) roles.set(`${account} ${person}`, role)
  await store(account, seeds)
  const by = (person: AccountId): Reader => ({ workspace: account, person })
  const stored = async (collection: string, id: string) => (await ws.get(account, collection, id)) as { data: Data | null; deleted: boolean } | null
  return { account, owner: by(account), admin: by(admin), member: by(member), guest: by(guest), stored, add: (...more: Seed[]) => store(account, more) }
}

async function store(account: AccountId, seeds: readonly Seed[]) {
  for (const [collection, id, data] of seeds) {
    await db.query('insert into workspace_records (account_id, collection, id, data, deleted, rev) values ($1, $2, $3, $4, $5, 1)', [account, collection, id, data && JSON.stringify(data), data === null])
  }
}

const team = (members: readonly string[], access: 'open' | 'invite', more: Data = {}): Data => ({ name: 'Design', lead: null, members, access, ...more })
const project = (of: string | null, members: readonly string[]): Data => ({ name: 'Launch', team: of, members, lead: null })

const plain = (answer: MutationResult | undefined) => {
  const { mutationId: _id, ...rest } = answer!
  return rest
}
const byServer = (account: AccountId, op: Mutation['op'], collection: string, id: string, data?: Data) => ws.mutate(account, 'server:workspace', [{ ...change(op, collection, id, data), mutationId: `workspace:test:${newId('mut')}` }])

for (const kind of ['conflict', 'refused'] as const) for (const goneAfter of [true, false]) {
  test(`a repeated ${kind} on a team closed since${goneAfter ? ' and deleted' : ''} is answered like one that is nowhere`, async () => {
    const { account, member, add } = await place()
    await add(['teams', 'studio', team([account], 'open')])
    const asks = kind === 'conflict' ? change('patch', 'teams', 'studio', { members: [account, member.person] }, { baseRev: 9 }) : change('patch', 'teams', 'studio', { name: 'Mine' })
    assert.deepEqual(statuses(await send(member, [asks])), [kind])
    assert.deepEqual(statuses(await byServer(account, 'patch', 'teams', 'studio', { access: 'invite' })), ['applied'])
    if (goneAfter) assert.deepEqual(statuses(await byServer(account, 'delete', 'teams', 'studio')), ['applied'])
    const again = await send(member, [asks])
    const nowhere = await send(member, [change('patch', 'teams', 'nowhere', { name: 'Mine' })])
    assert.deepEqual(plain(again[0]), plain(nowhere[0]))
  })
}

test('a private team is never left without people, whatever the change says it started from', async () => {
  const { member, stored, add } = await place()
  for (const [id, more] of [['quiet', {}], ['second', { from: { lead: 'somebody' } }]] as const) {
    await add(['teams', id, team([member.person], 'invite')])
    const answers = await send(member, [change('patch', 'teams', id, { members: [], lead: 'somebody' }, more)])
    const data = (await stored('teams', id))?.data
    assert.notDeepEqual([data?.['members'], data?.['lead']], [[], null], `${id} ${JSON.stringify(answers)}`)
  }
})

test('an Admin closes an open team only as one of its people, whatever the change says it started from', async () => {
  const { admin, member, stored, add } = await place()
  await add(['teams', 'studio', team([member.person], 'open')])
  assert.deepEqual(statuses(await send(admin, [change('patch', 'teams', 'studio', { access: 'invite' })])), ['refused'])
  await send(admin, [change('patch', 'teams', 'studio', { access: 'invite', lead: admin.person }, { from: { lead: admin.person } })])
  const data = (await stored('teams', 'studio'))?.data
  assert.ok(data?.['access'] === 'open' || data?.['lead'] === admin.person, JSON.stringify(data))
})

test('a project of a team that is nowhere stays closed to a Member who makes a team with that id', async () => {
  const { member, admin, stored } = await place(['projects', 'lost', project('ghost', [])])
  const renames = () => change('patch', 'projects', 'lost', { name: 'Mine' })
  for (const by of [member, admin]) assert.deepEqual(statuses(await send(by, [renames()])), ['refused'])
  const answers = await send(member, [change('put', 'teams', 'ghost', team([member.person], 'invite')), renames()])
  assert.deepEqual([answers[1]?.status, (await stored('projects', 'lost'))?.data?.['name']], ['refused', 'Launch'], JSON.stringify(statuses(answers)))
})

test('a mark that a person may not set makes no line in the history', async () => {
  const { member, add, account } = await place()
  await add(['teams', 'studio', team([account], 'open')], ['projects', 'one', project('studio', [])])
  const lines: unknown[] = []
  for (const [collection, id, data] of [['teams', 'studio', { joined: true }], ['projects', 'one', { pinned: true }]] as const) {
    const answers = await send(member, [change('patch', collection, id, data)])
    const { rows } = await db.query<{ n: number }>('select count(*)::int as n from workspace_changes where account_id = $1 and collection = $2 and id = $3', [account, collection, id])
    lines.push([collection, statuses(answers)[0], rows[0]?.n])
  }
  assert.deepEqual(lines.map(line => (line as unknown[])[2]), [0, 0], JSON.stringify(lines))
})

test('a profile sent whole keeps the list of teams that is stored', async () => {
  const { account, owner, stored, add } = await place()
  const profile = { id: account, name: 'Sam', title: 'Editor', teams: ['studio'] }
  await add(['people', account, profile])
  assert.deepEqual(statuses(await send(owner, [change('put', 'people', account, { ...profile, title: 'Lead' })])), ['applied'])
  assert.deepEqual((await stored('people', account))?.data, { ...profile, title: 'Lead' })
})

const recordOf = (answer: MutationResult) => (answer.status === 'duplicate' ? answer.first : answer).record
const refusedAs = (answer: MutationResult | undefined) => answer && 'reason' in answer ? answer.reason : answer?.status

test('the refusal to delete a project is the same for one issue and for several, and names none of them', async () => {
  const answers: unknown[] = []
  for (const count of [1, 3]) {
    const { account, member, stored, add } = await place()
    await add(['teams', 'mine', team([member.person], 'invite')], ['teams', 'quiet', team([account], 'invite')], ['projects', 'one', project('mine', [])])
    for (let n = 0; n < count; n++) await add(['issues', `QUIET-${n}`, { title: `Whitby ${n}`, team: 'quiet', project: 'one' }])
    const [answer] = await send(member, [change('delete', 'projects', 'one')])
    assert.equal(refusedAs(answer), 'forbidden')
    assert.doesNotMatch(JSON.stringify(answer), /QUIET|Whitby|issue/i)
    assert.equal((await stored('projects', 'one'))?.deleted, false)
    answers.push(plain(answer))
  }
  assert.deepEqual(answers[0], answers[1])
})

const GONE = { status: 'refused', reason: 'not_found', message: 'No record has this id.' }
const PLACES = [
  { collection: 'teams', field: 'team', made: (person: AccountId) => team([person], 'invite') },
  { collection: 'projects', field: 'project', made: (person: AccountId) => project(null, [person]) },
] as const

for (const { collection, field, made } of PLACES) {
  const others = (): Seed[] => [
    ['documents', 'plan', { title: 'Plan', owner: null, visibility: 'Studio', [field]: 'ghost', body: [] }],
    ['issues', 'one', { title: 'Agenda', team: null, [field]: 'ghost' }],
    ['workOrders', 'order', { title: 'Order', [field]: 'ghost' }],
    collection === 'teams' ? ['invites', 'asked', { email: 'sam@example.com', role: 'Member', teams: ['other', 'ghost'] }] : ['initiatives', 'goal', { name: 'Goal', projects: ['other', 'ghost'] }],
    ...(collection === 'teams' ? [['projects', 'lost', project('ghost', [])], ['savedViews', 'view', { name: 'View', shared: 'ghost' }], ['orgViews', 'view', { name: 'View', shared: 'ghost' }], ['documents', 'old', { title: 'Old', visibility: 'ghost' }], ['teamActivity', 'ghost', { value: [] }]] as Seed[] : []),
  ]

  test(`an id in ${collection} that somebody else’s record names, also a deleted one, is made by the Owner alone`, async () => {
    for (const [kind, id, data] of others()) for (const isGone of [false, true]) {
      const { account, owner, admin, member, stored } = await place()
      const first = [change('put', kind, id, data!), ...(isGone ? [change('delete', kind, id)] : [])]
      assert.deepEqual(new Set(statuses(await ws.mutate(account, 'browser', first))), new Set(['applied']))
      for (const by of [member, admin]) {
        assert.deepEqual([kind, id, isGone, plain((await send(by, [change('put', collection, 'ghost', made(by.person))]))[0])], [kind, id, isGone, GONE])
        assert.equal(await stored(collection, 'ghost'), null)
        assert.deepEqual(statuses(await send(by, [change('put', collection, `free-${by.person}`, made(by.person))])), ['applied'])
      }
      assert.deepEqual(statuses(await send(owner, [change('put', collection, 'ghost', made(account))])), ['applied'])
    }
  })

  test(`a taken id and a named id in ${collection} are answered alike`, async () => {
    const { account, member, add } = await place()
    await add(['teams', 'quiet', team([account], 'invite')], [collection, 'taken', collection === 'teams' ? team([account], 'invite') : project('quiet', [])], ['issues', 'one', { title: 'Agenda', [field]: 'ghost' }])
    const answers = await send(member, [change('put', collection, 'taken', made(member.person)), change('put', collection, 'ghost', made(member.person))])
    assert.deepEqual(answers.map(plain), [GONE, GONE])
    const incomplete = await send(member, ['taken', 'ghost', 'free'].map(id => change('put', collection, id, {})))
    assert.deepEqual(incomplete.slice(0, 2).map(plain), [GONE, GONE])
    assert.equal(refusedAs(incomplete[2]), 'forbidden')
  })

  const ownKinds = collection === 'teams' ? ['documents', 'savedViews', 'orgViews'] : ['documents']
  for (const kind of ownKinds) test(`a person’s own record in ${kind} may name an id in ${collection} before they make it`, async () => {
    const name = kind === 'documents' ? field : 'shared'
    const named = async (writer: 'member' | 'account', owner: 'member' | 'admin', isGone = false) => {
      const s = await place()
      const data = { title: 'Plan', name: 'Plan', owner: s[owner].person }
      const makes = change('put', kind, 'plan', data)
      assert.deepEqual(statuses(writer === 'member' ? await send(s.member, [change('put', kind, 'plan', { ...data, owner: s.member.person })]) : await ws.mutate(s.account, 'browser', [makes])), ['applied'])
      assert.deepEqual(statuses(await ws.mutate(s.account, 'browser', [change('patch', kind, 'plan', { [name]: 'ghost', owner: s[owner].person }), ...(isGone ? [change('delete', kind, 'plan')] : [])])), isGone ? ['applied', 'applied'] : ['applied'])
      const [answer] = await send(s.member, [change('put', collection, 'ghost', made(s.member.person))])
      return [refusedAs(answer), !!(await s.stored(collection, 'ghost'))]
    }
    assert.deepEqual(await named('member', 'member'), ['applied', true])
    assert.deepEqual(await named('member', 'member', true), ['applied', true])
    for (const isGone of [false, true]) assert.deepEqual(await named('member', 'admin', isGone), ['not_found', false])
    assert.deepEqual(await named('account', 'member'), ['not_found', false])
  })

  test(`what a batch sends after an id in ${collection} is no reason against it, what it sends before is`, async () => {
    const { owner, member, stored } = await place()
    const later = await send(member, [change('put', collection, 'fresh', made(member.person)), change('put', 'documents', 'plan', { title: 'Plan', owner: member.person, visibility: 'Studio', [field]: 'fresh' })])
    assert.deepEqual(statuses(later), ['applied', 'applied'])
    assert.equal((await stored('documents', 'plan'))?.data?.[field], 'fresh')
    const views = [change('put', 'orgViews', 'view', { name: 'View', owner: member.person, shared: 'own' }), change('put', 'teams', 'own', team([member.person], 'invite'))]
    assert.deepEqual(statuses(await send(member, views)), ['applied', 'applied'])
    assert.deepEqual(statuses(await send(owner, [change('put', 'issues', 'one', { title: 'Agenda', [field]: 'ghost' }), change('put', collection, 'ghost', made(owner.person))])), ['applied', 'applied'])
  })
}

test('a project is judged as it will be stored, whatever the change says it started from', async () => {
  const { account, admin, member, stored, add } = await place()
  await add(['teams', 'studio', team([account], 'open')], ['projects', 'one', project('studio', [])], ['projects', 'two', { ...project(null, [account]), lead: account }])
  const leaves = { team: null, lead: member.person }
  assert.deepEqual((await send(member, [change('patch', 'projects', 'one', leaves, { from: { lead: member.person } })])).map(refusedAs), ['forbidden'])
  assert.deepEqual((await stored('projects', 'one'))?.data, project('studio', []))
  assert.deepEqual((await send(member, [change('patch', 'projects', 'one', leaves, { from: { lead: null } })])).map(refusedAs), ['applied'])
  const answers = await send(admin, [change('patch', 'projects', 'two', { lead: null, name: 'Mine' }, { from: { lead: null } })])
  assert.deepEqual(statuses(answers), ['applied'])
  assert.deepEqual((await stored('projects', 'two'))?.data, { ...project(null, [account]), lead: account, name: 'Mine' })
})

test('a run looks once for the records that name its new ids, also for changes that are refused, and never for a Guest', async () => {
  const { account, member, guest } = await place()
  const own = Array.from({ length: 3 }, (_, n) => change('put', 'savedViews', `view-${n}`, { name: 'View', owner: member.person, shared: 'named' }))
  assert.deepEqual(new Set(statuses(await send(member, own))), new Set(['applied']))
  await ws.mutate(account, 'browser', [change('put', 'issues', 'one', { title: 'Agenda', team: 'taken-3' })])
  const asks = async (by: Reader, changes: readonly Mutation[]) => {
    let count = 0
    const answers = await db.tx(tx => send(by, changes, { tx: { ...tx, query: ((text: string, values?: unknown[]) => {
      if (/workspace_(records|changes)/.test(text) && /as hits|as ends|ends as/.test(text)) count++
      return tx.query(text, values)
    }) as Tx['query'] } }))
    return { count, answers: answers.map(refusedAs) }
  }
  const makes = (ids: readonly string[], person = member.person) => ids.map(id => change('put', 'teams', id, team([person], 'invite')))
  assert.deepEqual(await asks(member, makes(['a'])), { count: 2, answers: ['applied'] })
  assert.deepEqual(await asks(member, makes(['taken-1', 'taken-2', 'taken-3', 'taken-4'])), { count: 2, answers: ['applied', 'applied', 'not_found', 'applied'] })
  assert.deepEqual(await asks(member, makes(['named'])), { count: 3, answers: ['applied'] })
  assert.deepEqual(await asks(guest, makes(['b', 'c'], guest.person)), { count: 0, answers: ['not_found', 'not_found'] })
  assert.deepEqual(await asks(guest, [change('put', 'teams', 'b', {}), change('put', 'projects', 'c', {})]), { count: 0, answers: ['not_found', 'not_found'] })
  assert.deepEqual(await asks(member, ['d', 'taken-3', 'e', 'f'].map(id => change('put', 'teams', id, {}))), { count: 2, answers: ['forbidden', 'not_found', 'forbidden', 'forbidden'] })
})

const LISTED_IN = { teams: ['people', 'invites'], projects: ['initiatives', 'deletedDocuments'] } as const

test('a new team or project may not have an id that a record names in any of its shapes', async () => {
  const lists: readonly unknown[] = ['text', { key: null }, ['one', 'two', 'two'], [71, null, ['deep'], { id: 'inner' }], {}, [], 72, null]
  for (const collection of ['teams', 'projects'] as const) for (const kind of LISTED_IN[collection]) {
    const { account, member, add } = await place()
    await add(...lists.map((list, n) => [kind, `list-${n}`, { [collection]: list }] as const))
    await add(['issues', 'number', { team: 73, project: 73 }], ['issues', 'object', { team: { a: 1 }, project: { a: 1 } }], ['teamActivity', 'fed', { value: [] }], ['issues', 'fed-not', { title: 'Agenda' }])
    for (const [at, id] of [['issues', 'kept'], ['savedViews', 'mine']] as const) {
      const data = { owner: member.person, team: id, project: id }
      await add([at, id, data])
      await db.query(`insert into workspace_changes (account_id, collection, id, op, data, rev, origin, mutation_id, created_at) values ($1, $2, $3, 'put', $4, 1, 'browser', $5, now())`, [account, at, id, JSON.stringify(data), `${PERSON_KEYS}${newId('mut')}`])
    }
    const ids = ['kept', 'mine', 'text', 'key', 'one', 'two', '71', 'deep', 'inner', '72', '73', 'fed', 'fed-not', 'null', 'a', '{"a": 1}']
    const named = await db.tx(tx => namedElsewhere(tx, member, collection, ids))
    assert.deepEqual([kind, ...[...named].toSorted()], [kind, ...['kept', 'text', 'key', 'one', 'two', '73', '{"a": 1}', ...(collection === 'teams' ? ['fed'] : [])].toSorted()])
  }
})

test('a list of teams or projects stops a new id only in the kinds that have one', async () => {
  const kinds = ['documents', 'savedViews', 'orgViews', 'teams', 'projects', 'issues', 'storeValues', ...Object.values(LISTED_IN).flat()]
  for (const isGone of [false, true]) {
    const { account, member, add, stored } = await place()
    for (const kind of kinds) {
      const data = { title: 'Plan', owner: account, teams: [`t-${kind}`], projects: [`p-${kind}`] }
      await add([kind, 'listing', isGone ? null : data])
      await db.query(`insert into workspace_changes (account_id, collection, id, op, data, rev, origin, mutation_id, created_at) values ($1, $2, 'listing', 'put', $3, 1, 'browser', $4, now())`, [account, kind, JSON.stringify(data), newId('mut')])
    }
    for (const collection of ['teams', 'projects'] as const) {
      const idOf = (kind: string) => `${collection[0]}-${kind}`
      const answers = await send(member, kinds.map(kind => change('put', collection, idOf(kind), collection === 'teams' ? team([member.person], 'invite') : project(null, [member.person]))))
      const stops = (kind: string) => (LISTED_IN[collection] as readonly string[]).includes(kind)
      assert.deepEqual(answers.map(refusedAs), kinds.map(kind => (stops(kind) ? 'not_found' : 'applied')))
      for (const kind of kinds) assert.equal(!!(await stored(collection, idOf(kind))), !stops(kind))
    }
  }
})

test('a deleted record names what it held last, and an id that is not allowed stops only its own change', async () => {
  const { account, member } = await place()
  await ws.mutate(account, 'browser', [change('put', 'issues', 'one', { title: 'Agenda', team: 'left' }), change('patch', 'issues', 'one', { team: 'held' }), change('delete', 'issues', 'one')])
  const answers = await send(member, ['left', 'held', 'odd\u0000', 'free'].map(id => change('put', 'teams', id, team([member.person], 'invite'))))
  assert.deepEqual(answers.map(refusedAs), ['applied', 'not_found', 'invalid_id', 'applied'])
})

test('a start value that is no list of fields leaves the other one standing', async () => {
  const { admin, member, stored, add } = await place()
  for (const [id, more] of [['one', { from: 'odd', fromLong: { lead: fingerprint(admin.person) } }], ['two', { from: { lead: admin.person }, fromLong: 'odd' }]] as const) {
    await add(['teams', id, team([member.person], 'open')])
    const [answer] = await send(admin, [change('patch', 'teams', id, { access: 'invite', lead: admin.person }, more as unknown as Partial<Mutation>)])
    assert.deepEqual([answer?.status, (await stored('teams', id))?.data], ['refused', team([member.person], 'open')])
  }
})

test('a long text that says it is unchanged is judged and stored as the text that is stored', async () => {
  const { admin, account, stored, add } = await place()
  await add(['projects', 'one', { ...project(null, [account]), repository: 'new' }])
  const [answer] = await send(admin, [change('patch', 'projects', 'one', { repository: 'old', name: 'Mine' }, { fromLong: { repository: fingerprint('old') } })])
  assert.equal(answer?.status, 'applied')
  assert.deepEqual((await stored('projects', 'one'))?.data, { ...project(null, [account]), repository: 'new', name: 'Mine' })
})

test('a change with nothing left is applied with the number that is stored, now and when it is repeated', async () => {
  const { account, admin, member, stored, add } = await place()
  await add(['teams', 'studio', team([account, member.person], 'open')], ['projects', 'one', { ...project('studio', []), pinned: true }], ['people', member.person, { name: 'Sam', teams: ['studio'] }])
  const whole = { ...project('studio', []), pinned: false }
  const changes = [
    change('patch', 'projects', 'one', { pinned: false }), change('put', 'projects', 'one', whole), change('patch', 'projects', 'one', {}),
    change('patch', 'projects', 'one', { name: 'Older' }, { from: { name: 'Older' } }), change('patch', 'people', member.person, { teams: [] }),
  ]
  const lines = async () => (await db.query('select 1 from workspace_changes where account_id = $1', [account])).rows.length
  const first = await send(member, [...changes, changes[0]!])
  assert.deepEqual(statuses(first), [...changes.map(() => 'applied'), 'duplicate'])
  for (const at of [0, 1, 2, 3, 5]) assert.deepEqual([recordOf(first[at]!)?.rev, recordOf(first[at]!)?.data], [1, { ...project('studio', []), pinned: true }])
  assert.equal(await lines(), 0)
  assert.deepEqual(statuses(await send(admin, [change('patch', 'projects', 'one', { name: 'Next' }, { baseRev: 1 })])), ['applied'])
  const again = await send(member, changes)
  assert.deepEqual(statuses(again.slice(0, 4)), Array.from({ length: 4 }, () => 'duplicate'))
  assert.deepEqual(again.slice(0, 4).map(one => one.status === 'duplicate' && one.first.status), Array.from({ length: 4 }, () => 'applied'))
  assert.equal(recordOf(again[0]!)?.rev, 2)
  assert.deepEqual(statuses(await send(member, [change('patch', 'projects', 'one', { pinned: false }, { baseRev: 1 })])), ['conflict'])
  assert.equal(await lines(), 1)
  assert.equal((await stored('projects', 'one'))?.data?.['name'], 'Next')
})

test('an id is free once the batch has taken it out of the record that named it', async () => {
  const { account, member } = await place()
  const named = { name: 'Plan', title: 'Plan', owner: member.person }
  assert.deepEqual(statuses(await ws.mutate(account, 'browser', [change('put', 'savedViews', 'view', { ...named, shared: 'studio' }), change('put', 'documents', 'plan', { ...named, project: 'launch' })])), ['applied', 'applied'])
  const answers = await send(member, [
    change('patch', 'savedViews', 'view', { shared: 'Only me' }), change('put', 'teams', 'studio', team([member.person], 'invite')),
    change('patch', 'documents', 'plan', { project: null }, { baseRev: 1 }), change('put', 'projects', 'launch', project(null, [member.person])),
  ])
  assert.deepEqual(answers.map(refusedAs), ['applied', 'applied', 'applied', 'applied'])
})

test('a long batch with nothing left is cut by the size of its answers when it is sent again', async t => {
  const usual = { ...LIMITS }
  t.after(() => void Object.assign(LIMITS, usual))
  const { member, add } = await place()
  await add(['teams', 'studio', team([member.person], 'open')], ['projects', 'one', { ...project('studio', []), summary: 'x'.repeat(15_000) }])
  Object.assign(LIMITS, { recordBytes: 20_000, partBytes: 500_000, answerBytes: 2_000_000 })
  const batch = Array.from({ length: 40 }, () => change('patch', 'projects', 'one', { pinned: true }))
  assert.deepEqual(new Set((await ws.mutateInParts(member, batch))?.map(({ status }) => status)), new Set(['applied']))
  const parts: string[][] = []
  await applyInParts(db, new Map(), member, batch, async part => (parts.push(part.map(m => m.mutationId)), []))
  assert.deepEqual([parts.flat(), parts.length > 1], [batch.map(m => m.mutationId), true])
})

test('one person alone writes a line for an empty change as before', async () => {
  const account = newId('acct')
  roles.set(`${account} ${account}`, 'Owner')
  await store(account, [['projects', 'one', project(null, [])]])
  const [answer] = await send({ workspace: account, person: account }, [change('patch', 'projects', 'one', {})])
  assert.equal(answer?.status === 'applied' && answer.record.rev, 2)
})

test('a repeated delete tells of the record only whoever may read what it held', async () => {
  const { account, owner, member, add } = await place()
  await add(['teams', 'studio', team([member.person], 'invite')])
  assert.deepEqual(statuses(await ws.mutate(account, 'browser', [change('put', 'issues', 'one', { title: 'Agenda', team: null })])), ['applied'])
  const gone = change('delete', 'issues', 'one')
  const late = change('patch', 'issues', 'one', { title: 'Next' })
  assert.deepEqual(statuses(await send(owner, [gone, late])), ['applied', 'refused'])
  const again = await send(owner, [gone, late])
  assert.deepEqual(statuses(again), ['duplicate', 'duplicate'])
  for (const answer of again) assert.equal(answer.status === 'duplicate' && answer.first.record?.deleted, true)
  const leaves = change('delete', 'teams', 'studio')
  assert.deepEqual((await send(member, [leaves])).map(plain), [{ status: 'applied', seq: 0, record: { collection: 'teams', id: 'studio', data: null, rev: 2, deleted: true } }])
  assert.deepEqual((await send(member, [leaves])).map(plain), [GONE])
})

async function deletedInTeam() {
  const s = await place()
  const inside = [s.account, s.member.person, s.admin.person]
  await s.add(['teams', 'studio', team(inside, 'invite')])
  const made = [...await send(s.owner, [change('put', 'issues', 'one', { title: 'Agenda', team: 'studio' })]), ...await send(s.admin, [change('put', 'savedViews', 'due', { name: 'Agenda', owner: s.admin.person, shared: 'studio' })])]
  assert.deepEqual(statuses(made), ['applied', 'applied'])
  const [issue, view] = [change('delete', 'issues', 'one'), change('delete', 'savedViews', 'due')]
  assert.deepEqual(statuses([...await send(s.owner, [issue]), ...await send(s.admin, [view])]), ['applied', 'applied'])
  const keepsIn = async (...people: AccountId[]) => assert.deepEqual(statuses(await byServer(s.account, 'patch', 'teams', 'studio', { members: people })), ['applied'])
  return { ...s, issue, late: change('patch', 'savedViews', 'due', { name: 'Mine' }), keepsIn }
}

test('whoever may read what a deleted record held hears that it was deleted', async () => {
  const { owner, member, issue, late } = await deletedInTeam()
  const [again] = await send(owner, [issue])
  assert.equal(again?.status === 'duplicate' && again.first.status === 'applied' && again.first.record.deleted, true)
  const [told] = await send(member, [late])
  assert.equal(told?.status === 'refused' && told.reason, 'deleted')
})

test('whoever left the team of a deleted record hears that nothing is there, and nothing of what it held', async () => {
  const { admin, owner, member, issue, late, keepsIn } = await deletedInTeam()
  await keepsIn(admin.person)
  const answers = [...await send(owner, [issue]), ...await send(member, [late])]
  assert.deepEqual(answers.map(plain), [GONE, GONE])
  assert.ok(!JSON.stringify(answers).includes('Agenda'))
})
