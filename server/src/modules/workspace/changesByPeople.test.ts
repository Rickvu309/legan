import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { migrate, newId, type AccountId, type Tx } from '../../platform/index.ts'
import { testPlatform } from '../../platform/testing/index.ts'
import { identity } from '../identity/index.ts'
import { workspace, type Mutation, type MutationResult, type Reader } from './index.ts'
import { LIMITS } from './limits.ts'
import { personIn } from './reading.ts'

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
const issue = (of: string | null): Data => ({ title: 'Agenda', team: of })
const project = (of: string | null, members: readonly string[]): Data => ({ name: 'Launch', team: of, members, lead: null })

test('a private team is deleted only once it holds no live issue and no live project', async () => {
  const { account, owner, stored, add } = await place()
  await add(['teams', 'issues', team([account], 'invite')], ['issues', 'one', issue('issues')])
  await add(['teams', 'projects', team([account], 'invite')], ['projects', 'one', project('projects', [account])])
  await add(['teams', 'empty', team([account], 'invite')], ['issues', 'gone', null], ['issues', 'other', issue('issues')], ['projects', 'none', project(null, [account])])
  for (const id of ['issues', 'projects']) {
    assert.deepEqual(statuses(await send(owner, [change('delete', 'teams', id)])), ['refused'], id)
    assert.equal((await stored('teams', id))?.deleted, false)
  }
  assert.deepEqual(statuses(await send(owner, [change('delete', 'teams', 'empty')])), ['applied'])
})

test('issues in another workspace do not keep a private team', async () => {
  const [here, there] = [await place(), await place(['issues', 'one', issue('quiet')], ['projects', 'one', project('quiet', [])])]
  await here.add(['teams', 'quiet', team([here.account], 'invite')])
  assert.deepEqual(statuses(await send(here.owner, [change('delete', 'teams', 'quiet')])), ['applied'])
  assert.equal((await there.stored('issues', 'one'))?.deleted, false)
})

test('an Admin deletes an open team with its issues', async () => {
  const { admin } = await place(['teams', 'studio', team([], 'open')], ['issues', 'one', issue('studio')])
  assert.deepEqual(statuses(await send(admin, [change('delete', 'teams', 'studio')])), ['applied'])
})

for (const [collection, moved] of [['issues', issue], ['projects', (of: string | null) => project(of, [])]] as const) {
  test(`${collection} moved out or deleted earlier in the batch no longer keep a private team`, async () => {
    for (const leaves of [change('patch', collection, 'one', { team: 'studio' }), change('delete', collection, 'one')]) {
      const { account, owner, stored, add } = await place(['teams', 'studio', team([], 'open')], [collection, 'one', moved('quiet')])
      await add(['teams', 'quiet', team([account], 'invite')])
      assert.deepEqual(statuses(await send(owner, [leaves, change('delete', 'teams', 'quiet')])), ['applied', 'applied'])
      assert.equal(await stored('teams', 'quiet'), null)
    }
  })

  test(`${collection} moved out later in the batch still keep a private team`, async () => {
    const { account, owner, stored, add } = await place(['teams', 'studio', team([], 'open')], [collection, 'one', moved('quiet')])
    await add(['teams', 'quiet', team([account], 'invite')])
    assert.deepEqual(statuses(await send(owner, [change('delete', 'teams', 'quiet'), change('patch', collection, 'one', { team: 'studio' })])), ['refused', 'applied'])
    assert.equal((await stored('teams', 'quiet'))?.deleted, false)
  })

  test(`${collection} moved in earlier in the batch keep a private team`, async () => {
    const { account, owner, stored, add } = await place(['teams', 'studio', team([], 'open')], [collection, 'one', moved('studio')])
    await add(['teams', 'quiet', team([account], 'invite')])
    assert.deepEqual(statuses(await send(owner, [change('patch', collection, 'one', { team: 'quiet' }), change('delete', 'teams', 'quiet')])), ['applied', 'refused'])
    assert.equal((await stored('teams', 'quiet'))?.deleted, false)
  })

  test(`${collection} whose move out meets a conflict still keep a private team`, async () => {
    const { account, owner, add } = await place(['teams', 'studio', team([], 'open')], [collection, 'one', moved('quiet')])
    await add(['teams', 'quiet', team([account], 'invite')])
    const late = change('patch', collection, 'one', { team: 'studio' }, { baseRev: 9 })
    assert.deepEqual(statuses(await send(owner, [late, change('delete', 'teams', 'quiet')])), ['conflict', 'refused'])
  })

  test(`${collection} written earlier in the same transaction keep a private team`, async () => {
    const { account, owner, stored, add } = await place([collection, 'one', moved(null)])
    await add(['teams', 'quiet', team([account], 'invite')])
    await db.tx(async tx => {
      await tx.query(`update workspace_records set data = data || '{"team": "quiet"}' where account_id = $1 and collection = $2 and id = 'one'`, [account, collection])
      assert.deepEqual(statuses(await send(owner, [change('delete', 'teams', 'quiet')], { tx })), ['refused'])
    })
    assert.equal((await stored('teams', 'quiet'))?.deleted, false)
  })
}

test('an issue saved by another transaction first keeps a private team', async () => {
  const { account, owner, stored, add } = await place()
  await add(['teams', 'quiet', team([account], 'invite')])
  let deleting: Promise<MutationResult[]> | undefined
  await db.tx(async tx => {
    assert.deepEqual(statuses(await send(owner, [change('put', 'issues', 'one', issue('quiet'))], { tx })), ['applied'])
    deleting = send(owner, [change('delete', 'teams', 'quiet')])
  })
  assert.ok(deleting)
  assert.deepEqual(statuses(await deleting), ['refused'])
  assert.equal((await stored('teams', 'quiet'))?.deleted, false)
})

test('a project of a private team stays until its issues are moved or deleted, also earlier in the batch', async () => {
  const leaves = [() => change('patch', 'issues', 'one', { project: null }), () => change('delete', 'issues', 'one')]
  for (const leave of leaves) {
    const { account, owner, stored, add } = await place(['issues', 'one', { ...issue('quiet'), project: 'launch' }], ['projects', 'launch', project('quiet', [])])
    await add(['teams', 'quiet', team([account], 'invite')])
    assert.deepEqual(statuses(await send(owner, [change('delete', 'projects', 'launch')])), ['refused'])
    assert.deepEqual(statuses(await send(owner, [leave(), change('delete', 'projects', 'launch')])), ['applied', 'applied'])
    assert.equal(await stored('projects', 'launch'), null)
  }
})

test('the Owner joins a private team and changes it later in the same batch', async () => {
  const { account, admin, owner, stored, add } = await place()
  await add(['teams', 'quiet', team([admin.person], 'invite')])
  const joins = change('patch', 'teams', 'quiet', { members: [admin.person, account] })
  const renames = () => change('patch', 'teams', 'quiet', { name: 'Atelier' })
  assert.deepEqual(statuses(await send(owner, [renames(), joins, renames()])), ['refused', 'applied', 'applied'])
  assert.deepEqual((await stored('teams', 'quiet'))?.data, team([admin.person, account], 'invite', { name: 'Atelier' }))
})

test('joining and leaving an open team stores its members and no joined field', async () => {
  const { account, member, stored, add } = await place()
  await add(['teams', 'studio', team([account], 'open', { joined: true })])
  const all = [account, member.person]
  assert.deepEqual(statuses(await send(member, [change('put', 'teams', 'studio', team(all, 'open', { joined: true }))])), ['applied'])
  assert.deepEqual((await stored('teams', 'studio'))?.data, team(all, 'open'))
  assert.deepEqual(statuses(await send(member, [change('patch', 'teams', 'studio', { members: [account], joined: false })])), ['applied'])
  assert.deepEqual((await stored('teams', 'studio'))?.data, team([account], 'open'))
})

const joined = async (reader: Reader) => ((await ws.get(reader, 'teams', 'studio'))?.data as Data | undefined)?.['joined']

test('each person reads their own joined field from the members of a team', async () => {
  const { account, member, admin, owner, add } = await place()
  await add(['teams', 'studio', team([account, member.person], 'open', { joined: false })])
  assert.deepEqual([await joined(owner), await joined(member), await joined(admin)], [true, true, false])
})

test('a join made over an older list keeps the people who came since', async () => {
  const { account, admin, member, stored, add } = await place()
  await add(['teams', 'studio', team([account, admin.person], 'open')])
  const joins = change('patch', 'teams', 'studio', { members: [account, member.person], joined: true }, { from: { members: [account] } })
  assert.deepEqual(statuses(await send(member, [joins])), ['applied'])
  assert.deepEqual((await stored('teams', 'studio'))?.data, team([account, admin.person, member.person], 'open'))
})

test('a join of a private team is answered like one of an unknown team', async () => {
  const { account, member, stored, add } = await place()
  await add(['teams', 'quiet', team([account], 'invite')])
  const answers: unknown[] = []
  for (const id of ['quiet', 'nowhere']) {
    const [answer] = await send(member, [change('patch', 'teams', id, { members: [account, member.person], joined: true })])
    assert.ok(answer)
    const { mutationId: _mutationId, ...rest } = answer
    answers.push(rest)
  }
  assert.deepEqual(answers[0], answers[1])
  assert.deepEqual((await stored('teams', 'quiet'))?.data, team([account], 'invite'))
})

async function answered(by: Reader, data: Data) {
  const [answer] = await send(by, [change('patch', 'teams', 'studio', data)])
  return answer?.status === 'applied' ? answer.record.data?.['joined'] : answer?.status
}

test('the answer to a write holds the writer’s own joined field', async () => {
  const { account, member, owner, add } = await place()
  await add(['teams', 'studio', team([account], 'open')])
  assert.equal(await answered(member, { members: [account, member.person], joined: true }), true)
  assert.equal(await answered(member, { members: [account], joined: false }), false)
  assert.equal(await answered(owner, { name: 'Atelier' }), true)
})

test('a refused write is answered with the current record only for a person who may read it', async () => {
  const { account, member, add } = await place()
  await add(['teams', 'studio', team([account], 'open')], ['teams', 'quiet', team([account], 'invite', { name: 'Quiet' })])
  const answerTo = async (id: string) => {
    const [answer] = await send(member, [change('patch', 'teams', id, { name: 'Atelier' })])
    assert.equal(answer?.status, 'refused')
    return answer as { record?: { id: string; rev: number; data: Data } | null }
  }
  const { record } = await answerTo('studio')
  assert.deepEqual([record?.id, record?.rev, record?.data], ['studio', 1, team([account], 'open', { joined: false })])
  const closed = await answerTo('quiet')
  assert.deepEqual([closed.record ?? null, JSON.stringify(closed).includes('Quiet')], [null, false])
})

test('a person’s own list of teams is taken out of what a page sends', async () => {
  const { member, stored, add } = await place()
  await add(['people', member.person, { id: member.person, name: 'Sam', title: 'Editor' }])
  assert.deepEqual(statuses(await send(member, [change('patch', 'people', member.person, { teams: ['studio'] }), change('patch', 'people', member.person, { teams: ['studio'], title: 'Lead' })])), ['applied', 'applied'])
  assert.deepEqual((await stored('people', member.person))?.data, { id: member.person, name: 'Sam', title: 'Lead' })
})

test('one person alone stores a team and a profile as the page sends them', async () => {
  const account = newId('acct')
  roles.set(`${account} ${account}`, 'Owner')
  const alone = { workspace: account, person: account }
  const sample = team(['mv'], 'open', { joined: true, pinned: true })
  const person = { id: 'mv', name: 'Sam', role: 'Admin', teams: ['studio'] }
  assert.deepEqual(statuses(await send(alone, [change('put', 'teams', 'studio', sample), change('put', 'people', 'mv', person)])), ['applied', 'applied'])
  assert.deepEqual((await ws.get(account, 'teams', 'studio'))?.data, sample)
  assert.deepEqual((await ws.get(account, 'people', 'mv'))?.data, person)
  assert.deepEqual(statuses(await send(alone, [change('patch', 'teams', 'studio', { access: 'invite' }), change('put', 'issues', 'one', issue('studio')), change('delete', 'teams', 'studio')])), ['applied', 'applied', 'applied'])
})

const line = { id: 'one', who: 'someone', text: 'joined the team', time: 'Now' }
const linesOf = (record: { data: Data | null } | null) => (record?.data?.['value'] ?? []) as (typeof line)[]

test('the Owner who adds themselves to a private team stands in the feed of the team', async () => {
  const { account, owner, member, admin, stored, add } = await place()
  await add(['teams', 'quiet', team([member.person], 'invite')], ['teamActivity', 'quiet', { value: [line] }])
  assert.deepEqual(statuses(await send(owner, [change('patch', 'teams', 'quiet', { members: [member.person, account] })])), ['applied'])
  const lines = linesOf(await stored('teamActivity', 'quiet'))
  assert.deepEqual([lines.length, lines[0]?.who, lines[1]], [2, 'mv', line])
  assert.equal(linesOf(await ws.get(member, 'teamActivity', 'quiet') as { data: Data | null } | null).length, 2)
  assert.equal(await ws.get(admin, 'teamActivity', 'quiet'), null)
})

test('the line of the Owner is stored only together with the change of the members', async () => {
  const { account, owner, member, stored, add } = await place()
  await add(['teams', 'quiet', team([member.person], 'invite')])
  await assert.rejects(db.tx(async tx => {
    assert.deepEqual(statuses(await send(owner, [change('patch', 'teams', 'quiet', { members: [member.person, account] })], { tx })), ['applied'])
    const { rows } = await tx.query("select 1 from workspace_records where account_id = $1 and collection = 'teamActivity' and id = 'quiet'", [account])
    assert.equal(rows.length, 1)
    throw new Error('Taken back')
  }), /Taken back/)
  assert.deepEqual([(await stored('teams', 'quiet'))?.data, await stored('teamActivity', 'quiet')], [team([member.person], 'invite'), null])
})

test('no page writes, changes or removes a line of a team', async () => {
  const { account, owner, member, stored, add } = await place()
  await add(['teams', 'studio', team([account, member.person], 'open')], ['teamActivity', 'studio', { value: [line] }])
  for (const by of [owner, member]) {
    const writes = [change('put', 'teamActivity', 'studio', { value: [] }), change('patch', 'teamActivity', 'studio', { value: [] }), change('delete', 'teamActivity', 'studio')]
    assert.deepEqual(statuses(await send(by, writes)), ['refused', 'refused', 'refused'])
  }
  assert.deepEqual(linesOf(await stored('teamActivity', 'studio')), [line])
})

test('a role in a people record gives no right and no page changes it', async () => {
  const { account, member, stored, add } = await place()
  await add(['people', member.person, { id: member.person, name: 'Sam', role: 'Admin' }], ['teams', 'studio', team([account], 'open')])
  assert.deepEqual(statuses(await send(member, [change('patch', 'teams', 'studio', { name: 'Atelier' })])), ['refused'])
  assert.deepEqual(statuses(await send(member, [change('patch', 'people', member.person, { role: 'Owner' }), change('patch', 'teams', 'studio', { name: 'Atelier' })])), ['refused', 'refused'])
  assert.equal((await stored('people', member.person))?.data?.['role'], 'Admin')
})

test('nobody deletes the people record of the Owner', async () => {
  const { account, admin, owner, stored, add } = await place()
  await add(['people', 'mv', { id: 'mv', name: 'Sam' }], ['people', account, { id: account, name: 'Sam' }])
  for (const by of [admin, owner]) assert.deepEqual(statuses(await send(by, [change('delete', 'people', 'mv'), change('delete', 'people', account)])), ['refused', 'refused'])
  for (const id of ['mv', account]) assert.equal((await stored('people', id))?.deleted, false)
})

test('only the owner of a view changes who it is shared with', async () => {
  const { member, admin, owner, stored, add } = await place()
  for (const collection of ['savedViews', 'orgViews']) {
    await add([collection, 'due', { name: 'Due soon', kind: 'projects', owner: member.person, shared: 'Workspace' }])
    for (const by of [admin, owner]) assert.deepEqual(statuses(await send(by, [change('patch', collection, 'due', { shared: 'Only me' }), change('delete', collection, 'due')])), ['refused', 'refused'])
    assert.deepEqual(statuses(await send(member, [change('patch', collection, 'due', { shared: 'Only me' })])), ['applied'])
    assert.equal((await stored(collection, 'due'))?.data?.['shared'], 'Only me')
  }
})

const reasonOf = (answer: MutationResult | undefined) => (answer?.status === 'refused' ? answer.reason : answer?.status)
const reasons = (results: readonly MutationResult[]) => results.map(reasonOf)

test('an Admin manages the people of open teams and makes nobody an Owner', async () => {
  const { account, admin, member, stored, add } = await place()
  await add(['teams', 'studio', team([account], 'open')], ['teams', 'quiet', team([account], 'invite')])
  for (const { person } of [admin, member]) await add(['people', person, { id: person, name: 'Sam', role: 'Member' }])
  await add(['people', account, { id: account, name: 'Alex', role: 'Owner' }])
  const list = [account, member.person]
  assert.deepEqual(reasons(await send(admin, [change('patch', 'teams', 'studio', { members: list }), change('patch', 'teams', 'studio', { name: 'Atelier' })])), ['applied', 'applied'])
  assert.deepEqual((await stored('teams', 'studio'))?.data, team(list, 'open', { name: 'Atelier' }))
  assert.deepEqual(reasons(await send(admin, [change('patch', 'teams', 'quiet', { members: [account, admin.person] })])), ['not_found'])
  const raises = [admin.person, member.person].map(id => change('patch', 'people', id, { role: 'Owner' }))
  assert.deepEqual(statuses(await send(admin, [...raises, change('patch', 'people', account, { role: 'Member' })])), ['refused', 'refused', 'refused'])
  assert.deepEqual([(await stored('people', admin.person))?.data?.['role'], (await stored('people', account))?.data?.['role']], ['Member', 'Owner'])
  assert.deepEqual((await stored('teams', 'quiet'))?.data, team([account], 'invite'))
})

test('a Member and a Guest change no role, no other person and no access of a team', async () => {
  const { account, admin, member, guest, stored, add } = await place()
  await add(['teams', 'studio', team([account, member.person, guest.person], 'open')], ['people', admin.person, { id: admin.person, name: 'Sam', role: 'Member' }])
  for (const { person } of [member, guest]) await add(['people', person, { id: person, name: 'Sam', role: 'Member' }])
  const changes = (person: string) => [
    change('patch', 'people', person, { role: 'Admin' }),
    change('patch', 'people', admin.person, { name: 'Renamed' }),
    change('delete', 'people', admin.person),
    change('patch', 'teams', 'studio', { access: 'invite' }),
  ]
  for (const by of [member, guest]) assert.deepEqual(statuses(await send(by, changes(by.person))), ['refused', 'refused', 'refused', 'refused'])
  for (const { person } of [admin, member, guest]) assert.deepEqual((await stored('people', person))?.data, { id: person, name: 'Sam', role: 'Member' })
  assert.deepEqual((await stored('teams', 'studio'))?.data, team([account, member.person, guest.person], 'open'))
})

test('the Owner who enters a private team leaves one line for each time, and no other change leaves one', async () => {
  const { account, owner, member, stored, add } = await place()
  await add(['teams', 'quiet', team([member.person], 'invite')])
  const enters = change('patch', 'teams', 'quiet', { members: [member.person, account] })
  const leaves = change('patch', 'teams', 'quiet', { members: [member.person] })
  assert.deepEqual(statuses(await send(owner, [enters, change('patch', 'teams', 'quiet', { name: 'Atelier' }), leaves])), ['applied', 'applied', 'applied'])
  assert.deepEqual(statuses(await send(owner, [enters])), ['duplicate'])
  assert.equal(linesOf(await stored('teamActivity', 'quiet')).length, 1)
  assert.deepEqual(reasons(await send(owner, [change('patch', 'teams', 'quiet', { members: [member.person, account] })])), ['taken_out'])
  assert.deepEqual(statuses(await send(owner, [change('patch', 'teams', 'quiet', { members: [member.person, account] }, { from: { members: [member.person] } })])), ['applied'])
  const lines = linesOf(await stored('teamActivity', 'quiet'))
  assert.deepEqual(lines.map(({ who, text }) => [who, text]), [['mv', 'joined the team'], ['mv', 'joined the team']])
  assert.equal(new Set(lines.map(({ id }) => id)).size, 2)
})

test('a closed view, a deleted one and one that is nowhere are answered alike', async () => {
  const { member, admin, stored, add } = await place()
  for (const collection of ['savedViews', 'orgViews']) {
    const own = { name: 'Quiet view', kind: 'projects', owner: member.person, shared: 'Only me' }
    await add([collection, 'closed', own])
    assert.deepEqual(statuses(await send(member, [change('put', collection, 'gone', own), change('delete', collection, 'gone')])), ['applied', 'applied'])
    for (const [op, data] of [['patch', { name: 'Mine' }], ['patch', { shared: 'Workspace' }], ['delete', undefined]] as const) {
      const answers = await send(admin, ['closed', 'gone', 'nowhere'].map(id => change(op, collection, id, data)))
      const plain = answers.map(({ mutationId: _id, ...answer }) => answer)
      assert.deepEqual([plain[0], plain[1]], [plain[2], plain[2]])
      assert.equal(reasonOf(answers[0]), 'not_found')
    }
    assert.deepEqual((await stored(collection, 'closed'))?.data, own)
  }
})

test('a change to a deleted view has the same answer as a missing view', async () => {
  const { member } = await place()
  for (const collection of ['savedViews', 'orgViews']) {
    const own = { name: 'Quiet view', kind: 'projects', owner: member.person, shared: 'Only me' }
    assert.deepEqual(statuses(await send(member, [change('put', collection, 'gone', own), change('delete', collection, 'gone')])), ['applied', 'applied'])
    assert.deepEqual(reasons(await send(member, [change('patch', collection, 'gone', { name: 'Mine' })])), ['not_found'])
  }
})

test('a view with a team is stored with the id of the team, and only its owner shares it', async () => {
  const { account, member, admin, stored, add } = await place()
  await add(['teams', 'studio', team([account, member.person, admin.person], 'open')])
  const view = { name: 'Due soon', kind: 'projects', owner: member.person, shared: 'studio' }
  assert.deepEqual(statuses(await send(member, [change('put', 'savedViews', 'due', view)])), ['applied'])
  assert.deepEqual((await stored('savedViews', 'due'))?.data, view)
  assert.deepEqual(reasons(await send(admin, [change('patch', 'savedViews', 'due', { shared: 'Only me' })])), ['forbidden'])
  assert.deepEqual((await ws.get(admin, 'savedViews', 'due'))?.data, view)
})

const closedView = (owner: string) => ({ name: 'Due soon', kind: 'projects', owner, shared: 'Only me' })

test('a person makes a view of their own and of nobody else', async () => {
  const { member, admin, stored } = await place()
  assert.deepEqual(reasons(await send(member, [change('put', 'savedViews', 'mine', closedView(member.person)), change('put', 'savedViews', 'theirs', closedView(admin.person))])), ['applied', 'forbidden'])
  assert.deepEqual([(await stored('savedViews', 'mine'))?.data, await stored('savedViews', 'theirs')], [closedView(member.person), null])
})

test('a project of a private team is answered like one that is nowhere, and a move into the team too', async () => {
  const { account, admin, member, stored, add } = await place(['projects', 'open', project(null, [])])
  await add(['teams', 'quiet', team([account], 'invite')], ['projects', 'closed', { ...project('quiet', [admin.person]), name: 'Whitby' }])
  await add(['projects', 'own', project(null, [member.person])])
  assert.deepEqual(statuses(await ws.mutate(account, 'browser', [change('put', 'projects', 'gone', { ...project('quiet', []), name: 'Whitby' }), change('delete', 'projects', 'gone')])), ['applied', 'applied'])
  for (const by of [admin, member]) for (const [op, data, more] of [['patch', { name: 'Mine' }, {}], ['patch', { name: 'Mine' }, { baseRev: 9 }], ['put', { name: 'Mine' }, { baseRev: 1 }], ['delete', undefined, {}]] as const) {
    const answers = await send(by, ['closed', 'gone', 'nowhere'].map(id => change(op, 'projects', id, data, more)))
    const plain = answers.map(({ mutationId: _id, ...answer }) => answer)
    assert.deepEqual([plain[0], plain[1]], [plain[2], plain[2]])
    assert.equal(reasonOf(answers[0]), 'not_found')
  }
  const moves = await send(member, ['quiet', 'nowhere'].map(id => change('patch', 'projects', 'own', { team: id })))
  assert.deepEqual(reasons(moves), ['not_found', 'not_found'])
  assert.doesNotMatch(JSON.stringify(moves), /Whitby|Quiet/)
  assert.equal((await stored('projects', 'closed'))?.data?.['name'], 'Whitby')
})

test('a project follows the teams changed before it in the batch', async () => {
  const { account, owner, add } = await place(['projects', 'one', project('quiet', [])])
  await add(['teams', 'quiet', team([account], 'open')])
  const closes = change('patch', 'teams', 'quiet', { access: 'invite' })
  const { person } = await place().then(other => other.member)
  assert.deepEqual(reasons(await send(owner, [change('patch', 'projects', 'one', { name: 'First' }), closes, change('patch', 'projects', 'one', { name: 'Second' })])), ['applied', 'applied', 'applied'])
  assert.deepEqual(reasons(await send(owner, [change('patch', 'teams', 'quiet', { members: [account, person] }), change('patch', 'teams', 'quiet', { members: [person], lead: person }), change('patch', 'projects', 'one', { name: 'Third' })])).at(-1), 'not_found')
})

const moved = (id: string, now: readonly string[], next: readonly string[], more: Data = {}) => change('patch', 'teams', id, { members: next, ...more }, { from: { members: now } })
const words = (record: { data: Data | null } | null) => linesOf(record).map(({ who, text }) => [who, text])

test('everybody who joins or leaves an open team leaves one line for each time', async () => {
  for (const role of ['owner', 'admin', 'member'] as const) {
    const { stored, add, [role]: by } = await place()
    const [others, all] = [['someone'], ['someone', by.person]]
    await add(['teams', 'studio', team(others, 'open')], ['teamActivity', 'studio', { value: [line] }])
    const joins = moved('studio', others, all, { joined: true })
    const [first, ...repeated] = [...await send(by, [joins, joins]), ...await send(by, [joins])]
    assert.equal(first?.status, 'applied', role)
    assert.deepEqual(repeated.map(({ status }) => status === 'applied'), [false, false], role)
    assert.equal(linesOf(await stored('teamActivity', 'studio')).length, 2, role)
    assert.deepEqual(statuses(await send(by, [moved('studio', all, others, { joined: false }), moved('studio', others, all)])), ['applied', 'applied'])
    const lines = linesOf(await stored('teamActivity', 'studio')) as (typeof line & { sub?: string })[]
    const who = role === 'owner' ? 'mv' : by.person
    assert.deepEqual(lines.map(one => [one.who, one.text, one.sub]), [[who, 'joined the team', 'Design'], [who, 'left the team', 'Design'], [who, 'joined the team', 'Design'], ['someone', 'joined the team', undefined]])
    assert.equal(new Set(lines.map(({ id }) => id)).size, 4)
  }
})

test('a person whom somebody else adds or takes out, a new team and any other change leave no line', async () => {
  const { account, admin, member, stored, add } = await place()
  await add(['teams', 'studio', team([account, admin.person], 'open')])
  const [now, next] = [[account, admin.person], [account, admin.person, member.person]]
  assert.deepEqual(statuses(await send(admin, [moved('studio', now, next), change('patch', 'teams', 'studio', { name: 'Atelier' }), moved('studio', next, now)])), ['applied', 'applied', 'applied'])
  assert.deepEqual(statuses(await send(member, [change('put', 'teams', 'fresh', team([member.person], 'open'))])), ['applied'])
  assert.deepEqual(statuses(await send(member, [change('patch', 'teams', 'studio', { name: 'Mine', members: next })])), ['refused'])
  assert.deepEqual([await stored('teamActivity', 'studio'), await stored('teamActivity', 'fresh')], [null, null])
})

test('a page that sends its own line beside a join ends with one line, whichever comes first', async () => {
  for (const order of ['join first', 'line first', 'line later', 'line before']) {
    const { account, member, stored, add } = await place()
    await add(['teams', 'studio', team([account], 'open')])
    const joins = moved('studio', [account], [account, member.person], { joined: true })
    const writes = change('put', 'teamActivity', 'studio', { value: [{ id: 'of the page', who: member.person, text: 'joined the team', sub: 'Design', time: 'Now' }] })
    const requests = { 'join first': [[joins, writes]], 'line first': [[writes, joins]], 'line later': [[joins], [writes]], 'line before': [[writes], [joins]] }[order]!
    const answers = []
    for (const request of requests) answers.push(...await send(member, request))
    assert.deepEqual(statuses(answers).toSorted(), ['applied', 'refused'], order)
    const lines = linesOf(await stored('teamActivity', 'studio'))
    assert.deepEqual(lines.map(({ who, text }) => [who, text]), [[member.person, 'joined the team']], order)
    assert.notEqual(lines[0]?.id, 'of the page')
  }
})

test('the line of a join is stored only together with it, and one person alone gets no line of the server', async () => {
  const { account, member, stored, add } = await place()
  await add(['teams', 'studio', team([account], 'open')])
  await assert.rejects(db.tx(async tx => {
    assert.deepEqual(statuses(await send(member, [moved('studio', [account], [account, member.person])], { tx })), ['applied'])
    throw new Error('Taken back')
  }), /Taken back/)
  assert.equal(await stored('teamActivity', 'studio'), null)
  const alone = newId('acct')
  roles.set(`${alone} ${alone}`, 'Owner')
  const one = { workspace: alone, person: alone }
  await send(one, [change('put', 'teams', 'studio', team([], 'open'))])
  assert.deepEqual(statuses(await send(one, [moved('studio', [], [alone])])), ['applied'])
  assert.equal(await ws.get(alone, 'teamActivity', 'studio'), null)
  assert.deepEqual(statuses(await send(one, [change('put', 'teamActivity', 'studio', { value: [line] })])), ['applied'])
  assert.deepEqual(linesOf(await ws.get(alone, 'teamActivity', 'studio') as { data: Data | null } | null), [line])
})

test('a feed that is full takes a new line in place of its oldest ones', async t => {
  const usual = { ...LIMITS }
  t.after(() => void Object.assign(LIMITS, usual))
  const { account, member, stored, add } = await place()
  const old = Array.from({ length: 12 }, (_, n) => ({ ...line, id: `line ${n}` }))
  await add(['teams', 'studio', team([account], 'open')], ['teamActivity', 'studio', { value: old }])
  Object.assign(LIMITS, { recordBytes: Buffer.byteLength(JSON.stringify({ value: old })) + 10 })
  assert.deepEqual(statuses(await send(member, [moved('studio', [account], [account, member.person])])), ['applied'])
  const lines = linesOf(await stored('teamActivity', 'studio'))
  assert.deepEqual(words({ data: { value: lines } })[0], [member.person, 'joined the team'])
  assert.ok(lines.length > 8 && lines.length <= 12)
  assert.deepEqual(lines.slice(1), old.slice(0, lines.length - 1))
})

test('the line of the Owner names the person the page knows as the Owner, and counts as their own', async () => {
  const { account, owner, member, stored, add } = await place()
  await add(['people', 'mv', { id: 'mv', name: 'Alex' }], ['people', member.person, { id: member.person, name: 'Sam' }])
  await add(['teams', 'studio', team([], 'open')], ['teams', 'quiet', team([member.person], 'invite')])
  assert.deepEqual(statuses(await send(owner, [moved('studio', [], ['mv']), moved('quiet', [member.person], [member.person, 'mv'])])), ['applied', 'applied'])
  assert.deepEqual(statuses(await send(member, [moved('studio', ['mv'], ['mv', member.person])])), ['applied'])
  const people = [...linesOf(await stored('teamActivity', 'studio')), ...linesOf(await stored('teamActivity', 'quiet'))].map(({ who }) => who)
  assert.deepEqual(people, [member.person, 'mv', 'mv'])
  assert.deepEqual(await Promise.all(people.map(async who => (await stored('people', who))?.data?.['name'])), ['Sam', 'Alex', 'Alex'])
  assert.deepEqual(people.map(who => personIn(account, who)), [member.person, account, account])
})

const teams = async (reader: Reader, id: string) => (await ws.get(reader, 'people', id))?.data?.['teams']

test('a person reads their own teams from membership and leadership', async () => {
  const { owner, member, admin, add } = await place()
  await add(
    ['teams', 'studio', team(['mv'], 'invite', { lead: member.person })],
    ['teams', 'writers', team([member.person], 'open', { lead: member.person })],
    ['teams', 'other', team([], 'open')],
    ['people', 'mv', { name: 'Sam', teams: ['other'] }],
    ['people', member.person, { name: 'Kim' }],
    ['people', admin.person, { name: 'Ray', teams: ['other'] }],
  )
  assert.deepEqual([await joined(owner), await joined(member)], [true, true])
  assert.deepEqual(await teams(owner, 'mv'), ['studio'])
  assert.deepEqual(await teams(member, member.person), ['studio', 'writers'])
  assert.deepEqual(await teams(admin, admin.person), [])
  assert.equal(await joined(admin), undefined)
})

const feeds = async (reader: Reader) => (await ws.list(reader, 'teamActivity')).map(row => row.id).toSorted()

test('a team feed follows the team content for each reader', async () => {
  const { owner, member, admin, guest, add } = await place()
  await add(
    ['teams', 'studio', team([guest.person], 'invite', { lead: member.person })],
    ['teams', 'open', team([], 'open')],
    ['teams', 'other', { members: null, lead: admin.person }],
    ...['studio', 'open', 'other', 'gone'].map((id): Seed => ['teamActivity', id, { value: [line] }]),
  )
  assert.deepEqual(await feeds(owner), ['open'])
  assert.deepEqual(await feeds(member), ['open', 'studio'])
  assert.deepEqual(await feeds(admin), ['open'])
  assert.deepEqual(await feeds(guest), [])
})

test('one person alone reads the team, profile and feed as stored', async () => {
  const account = newId('acct')
  roles.set(`${account} ${account}`, 'Owner')
  const reader = { workspace: account, person: account }
  const seeds: Seed[] = [
    ['teams', 'studio', team([], 'invite', { joined: true })],
    ['people', 'mv', { name: 'Sam', teams: ['studio'] }],
    ['teamActivity', 'studio', { value: [line] }],
  ]
  await store(account, seeds)
  for (const [collection, id, data] of seeds) assert.deepEqual((await ws.get(reader, collection, id))?.data, data)
})
