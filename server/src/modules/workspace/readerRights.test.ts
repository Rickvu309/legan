import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import type { AccountId, Tx } from '../../platform/index.ts'
import { inThisOrder, testApp } from '../../platform/testing/index.ts'
import { identity, testSignIn } from '../identity/index.ts'
import { revisionLocks } from '../identity/testing/locks.ts'
import { membersFor } from '../identity/testing/members.ts'
import { workspace, type Mutation } from './index.ts'
import { syncRead } from './read.ts'
import { placeRolesIn } from './reading.ts'

const lockWorkspace = (tx: Tx, id: string) => tx.query("select pg_advisory_xact_lock(hashtextextended('workspace:' || $1, 0))", [id])

async function setup(t: TestContext, { together = true } = {}) {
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
  if (together) for (const [person, role] of [[admin, 'Admin'], [member, 'Member'], [guest, 'Guest']] as const) await members.join(person, role)
  const names = new Map([[owner, 'owner'], [admin, 'admin'], [member, 'member'], [guest, 'guest']])
  const revisions = async () => new Map([...await members.revisions()].map(([person, revision]) => [names.get(person)!, revision]))
  let n = 0
  const mutations = (...changes: [op: Mutation['op'], collection: string, id: string, data?: Record<string, unknown>][]) =>
    changes.map(([op, collection, id, data]) => ({ mutationId: `m${n++}`, op, collection, id, ...(data && { data }) }) as Mutation)
  const write = (...changes: Parameters<typeof mutations>) => records.mutate(owner, 'browser', mutations(...changes))
  const advanced = async (work: () => Promise<unknown>) => {
    const before = await revisions()
    await work()
    const after = await revisions()
    for (const who of before.keys()) assert.ok(after.has(who), who)
    const moved = [...after].filter(([who, revision]) => revision !== before.get(who))
    return moved.map(([who]) => who).toSorted()
  }
  const sync = (person: AccountId) => syncRead(db, people, { workspace: owner, person })
  return { platform, db, people, records, owner, admin, member, guest, members, revisions, mutations, write, advanced, sync }
}

const ALL = ['admin', 'guest', 'member', 'owner']

test('a change of document rights advances exactly the people whose role changes', async t => {
  const { owner, member, guest, write, advanced } = await setup(t)
  const cases: [string, Parameters<typeof write>, string[]][] = [
    ['a new private document', [['put', 'documents', 'd', { owner, visibility: 'Restricted', title: 'One' }]], []],
    ['a new shared document', [['put', 'documents', 'e', { owner, visibility: 'Workspace' }]], []],
    ['a new document taken back at once', [['put', 'documents', 'f', { owner, visibility: 'Workspace' }], ['delete', 'documents', 'f']], []],
    ['a new document opened in a second step', [['put', 'documents', 'g', { owner, visibility: 'Restricted' }], ['patch', 'documents', 'g', { visibility: 'Workspace' }]], ['admin', 'member']],
    ['words', [['patch', 'documents', 'd', { title: 'Two' }]], []],
    ['a guest is listed', [['patch', 'documents', 'd', { access: [{ person: guest, role: 'Can view' }] }]], ['guest']],
    ['a larger role', [['patch', 'documents', 'd', { access: [{ person: guest, role: 'Can edit' }] }]], ['guest']],
    ['the guest is taken off', [['patch', 'documents', 'd', { access: [] }]], ['guest']],
    ['shown to the workspace', [['patch', 'documents', 'd', { visibility: 'Workspace' }]], ['admin', 'member']],
    ['a draft', [['patch', 'documents', 'd', { draft: true }]], ['admin', 'member']],
    ['no draft', [['patch', 'documents', 'd', { draft: false }]], ['admin', 'member']],
    ['another owner', [['patch', 'documents', 'd', { owner: member }]], ['member', 'owner']],
    ['deleted', [['delete', 'documents', 'd']], ['admin', 'member', 'owner']],
    ['made again', [['put', 'documents', 'd', { owner, visibility: 'Workspace' }]], ['admin', 'member', 'owner']],
    ['out and back in one batch', [['patch', 'documents', 'd', { draft: true }], ['patch', 'documents', 'd', { draft: false }]], ['admin', 'member']],
    ['words twice in one batch', [['patch', 'documents', 'd', { title: 'Three' }], ['patch', 'documents', 'd', { title: 'Four' }]], []],
    ['a computer view', [['put', 'savedViews', 'v', { name: 'Mine' }]], []],
  ]
  for (const [what, changes, expected] of cases) assert.deepEqual(await advanced(() => write(...changes)), expected, what)
})

const LOSSES: [string, [string, Record<string, unknown>][], string, Record<string, unknown>][] = [
  ['no visibility', [['documents', { shared: true }]], 'documents', { visibility: null }],
  ['no draft', [['documents', { visibility: 'Workspace' }]], 'documents', { draft: null }],
  ['no access list', [['documents', { visibility: 'Workspace' }]], 'documents', { access: null }],
  ['no team members', [['teams', { members: [] }], ['documents', { visibility: 'Studio', team: 'one' }]], 'teams', { members: null }],
  ['no project team', [['teams', { members: [] }], ['projects', { team: 'one' }], ['documents', { visibility: 'Studio', project: 'one' }]], 'projects', { team: 7 }],
]

test('a team nobody can read is closed until the owner mends it and joins', async t => {
  const { owner, admin, member, write, sync } = await setup(t)
  await write(['put', 'teams', 't', { access: 'open', members: 'all', lead: member }], ['put', 'projects', 'p', { team: 't', members: [] }])
  await write(['put', 'documents', 'd', { owner: admin, visibility: 'Studio', team: 't' }], ['put', 'documents', 'e', { owner: admin, visibility: 'Studio', project: 'p' }])
  const seen = async (person: AccountId) => (await sync(person).snapshot())!.value.records.filter(record => record.collection === 'documents').map(({ id }) => id)
  assert.deepEqual([await seen(owner), await seen(member), await seen(admin)], [[], [], ['d', 'e']])
  const { continuation } = (await sync(owner).snapshot())!
  await write(['patch', 'teams', 't', { access: 'invite', members: ['mv'], lead: null }])
  assert.deepEqual([await seen(owner), await seen(member)], [['d', 'e'], []])
  assert.deepEqual(await sync(owner).changes(continuation, 9), { resync: true })
})

test('a document in a project of a private team opens when the person joins the team and closes when the team closes', async t => {
  const { owner, member, write, sync } = await setup(t)
  await write(['put', 'teams', 't', { access: 'invite', members: ['mv'] }], ['put', 'projects', 'p', { team: 't', members: [member] }])
  await write(['put', 'documents', 'd', { owner, visibility: 'Studio', project: 'p' }])
  const seen = async () => (await sync(member).snapshot())!.value.records.filter(record => record.collection === 'documents').map(({ id }) => id)
  assert.deepEqual(await seen(), [])
  for (const [change, shown] of [[{ members: ['mv', member] }, ['d']], [{ members: ['mv'] }, []], [{ access: 'open' }, ['d']], [{ access: 'invite' }, []]] as const) {
    const { continuation } = (await sync(member).snapshot())!
    await write(['patch', 'teams', 't', change])
    assert.deepEqual(await sync(member).changes(continuation, 9), { resync: true })
    assert.deepEqual(await seen(), shown)
  }
})

for (const [what, change] of [
  ['is deleted', () => ['delete', 'teams', 't'] as const],
  ['is unknown', () => ['patch', 'projects', 'p', { team: 'gone' }] as const],
  ['is missing', (members: string[]) => ['put', 'projects', 'p', { members }] as const],
] as const) test(`when a project’s team ${what}, the workspace owner can repair the project but reads only owned, unowned and named documents`, async t => {
  const { owner, admin, member, guest, write, sync, records, mutations } = await setup(t)
  const members = ['mv', member, guest]
  await write(['put', 'teams', 't', { access: 'open', members: [] }], ['put', 'projects', 'p', { team: 't', members }])
  const place = { visibility: 'Studio', project: 'p' }
  await write(['put', 'documents', 'theirs', { ...place, owner: admin }], ['put', 'documents', 'own', { ...place, owner: member }], ['put', 'documents', 'named', { ...place, owner: admin, access: [{ person: guest, role: 'Can view' }] }])
  const seen = async (person: AccountId) => (await sync(person).snapshot())!.value.records.filter(record => record.collection === 'documents').map(({ id }) => id).toSorted()
  await write(['put', 'documents', 'mine', { ...place, owner: 'mv' }], ['put', 'documents', 'unowned', place], ['put', 'documents', 'shared', { ...place, owner: admin, access: [{ person: 'mv', role: 'Can view' }] }])
  const all = ['mine', 'named', 'own', 'shared', 'theirs', 'unowned']
  assert.deepEqual([await seen(owner), await seen(admin), await seen(member), await seen(guest)], [all, all, all, all])
  const { continuation } = (await sync(member).snapshot())!
  const before = (await sync(owner).snapshot())!
  await write([...change(members)])
  assert.deepEqual([await seen(owner), await seen(admin), await seen(member), await seen(guest)], [['mine', 'shared', 'unowned'], ['named', 'shared', 'theirs'], ['own'], ['named']])
  assert.deepEqual(await sync(member).changes(continuation, 9), { resync: true })
  assert.deepEqual(await sync(owner).changes(before.continuation, 9), { resync: true })
  const reader = { workspace: owner, person: owner }
  assert.ok(await records.get(reader, 'projects', 'p'))
  await write(['put', 'teams', 'replacement', { access: 'open', members: [] }])
  const [repair] = await records.mutate(reader, 'browser', mutations(['patch', 'projects', 'p', { team: 'replacement' }]))
  assert.equal(repair?.status, 'applied')
  assert.deepEqual(await seen(owner), all)
})

test('a person alone gets the same document bytes even when the project team is gone', async t => {
  const { owner, member, records, write } = await setup(t, { together: false })
  await write(['put', 'projects', 'p', { team: 'gone', members: ['mv'] }], ['put', 'documents', 'd', { project: 'p', visibility: 'Studio', owner: member, title: 'Notes' }])
  const stored = await records.get(owner, 'documents', 'd')
  assert.ok(stored)
  assert.equal(JSON.stringify(await records.get({ workspace: owner, person: owner }, 'documents', 'd')), JSON.stringify(stored))
})

test('a project whose members nobody can read keeps its team', async t => {
  const { owner, admin, guest, write, sync } = await setup(t)
  await write(['put', 'teams', 'open', { members: [] }], ['put', 'teams', 'closed', { access: 'invite', members: [] }])
  const seen = async (person: AccountId) => (await sync(person).snapshot())!.value.records.filter(record => record.collection === 'documents').length
  for (const [team, shown] of [['open', 1], ['closed', 0], [null, 0], [7, 0]] as const) {
    await write(['put', 'projects', 'p', { team, members: [guest, 7] }], ['put', 'documents', 'd', { owner, visibility: 'Studio', project: 'p' }])
    assert.deepEqual([await seen(admin), await seen(guest)], [shown, 0], String(team))
  }
})

for (const [what, before, collection, change] of LOSSES) {
  test(`a page starts again when ${what} makes a record unreadable, and when it is mended`, async t => {
    const { owner, member, records, write, sync } = await setup(t)
    for (const [kind, { shared, ...data }] of before) {
      await write(['put', kind, 'one', { ...data, ...(kind === 'documents' && { owner }), ...(shared === true && { access: [{ person: member, role: 'Can view' }] }) }])
    }
    const seen = async () => (await sync(member).snapshot())!.value.records.filter(record => record.collection === 'documents').length
    const held = (await records.get(owner, collection, 'one'))!.data!
    const starts = async (work: () => ReturnType<typeof write>, count: number) => {
      const { continuation } = (await sync(member).snapshot())!
      assert.equal((await work())[0]?.status, 'applied')
      assert.equal(await seen(), count)
      assert.deepEqual(await sync(member).changes(continuation, 9), { resync: true })
    }
    assert.equal(await seen(), 1)
    await starts(() => write(['patch', collection, 'one', change]), 0)
    await starts(() => write(['put', collection, 'one', held]), 1)
  })
}

test('whenever a field decides differently who may read, exactly those people start again', async t => {
  const { db, owner, admin, member, guest, write, revisions } = await setup(t)
  const everyone = [[owner, 'owner'], [admin, 'admin'], [member, 'member'], [guest, 'guest']] as const
  const roleNames = { owner: 'Owner', admin: 'Admin', member: 'Member', guest: 'Guest' } as const
  const missing = Symbol('missing')
  const list = [{ person: guest, role: 'Can view' }]
  const fields: Record<string, Record<string, unknown[]>> = {
    documents: { owner: [owner, member, 7], visibility: ['Workspace', 'Restricted', ' ', 7], draft: [true, false, 'no'], team: ['t', 'gone', 7], project: ['p', 'gone', 7], access: [list, [], [{ person: guest }], 'all'] },
    teams: { members: [[member], [], [''], 'all'], access: ['open', 'invite', 'private', 'else', 7] },
    projects: { team: ['t', 'gone', 7], members: [[member], [], [7], 'all'] },
  }
  const plain: Record<string, Record<string, unknown>> = {
    teams: { members: [member], access: 'invite' },
    projects: { team: 't', members: [guest] },
    documents: { owner, visibility: 'Workspace', draft: false, access: list },
  }
  const probes = [{ visibility: 'Workspace' }, { visibility: 'Studio', team: 't' }, { visibility: 'Studio', project: 'p' }]
  const ids: Record<string, string> = { teams: 't', projects: 'p', documents: 'd' }
  for (const [kind, data] of Object.entries(plain)) await write(['put', kind, ids[kind]!, data])
  const rolesNow = async () => {
    const rolesOf = await db.tx(tx => placeRolesIn(tx, owner))
    const { rows: [row] } = await db.query<{ data: unknown }>("select data from workspace_records where account_id = $1 and collection = 'documents' and id = 'd'", [owner])
    return new Map(everyone.map(([person, name]) => [name, JSON.stringify([row?.data, ...probes].map(data => rolesOf({ workspace: owner, person }, roleNames[name]).documentRole(data)))]))
  }
  let moves = 0
  for (const [kind, tried] of Object.entries(fields)) for (const [field, values] of Object.entries(tried)) {
    for (const value of [missing, null, missing, ...values.flatMap(one => [one, null, one, missing])]) {
      const { [field]: _, ...rest } = plain[kind]!
      const [roles, before] = [await rolesNow(), await revisions()]
      const data = value === missing ? rest : { ...rest, [field]: value }
      const [result] = await write(['put', kind, ids[kind]!, data])
      if (result?.status !== 'applied') continue
      const [rolesAfter, after] = [await rolesNow(), await revisions()]
      for (const [, name] of everyone) {
        const [lost, moved] = [roles.get(name) !== rolesAfter.get(name), before.get(name) !== after.get(name)]
        if (lost) assert.ok(moved, `${kind} ${field} ${String(value)} ${name}`)
        if (kind === 'documents') assert.equal(moved, lost, `${kind} ${field} ${String(value)} ${name}`)
        if (lost) moves++
      }
    }
    await write(['put', kind, ids[kind]!, plain[kind]])
  }
  assert.ok(moves > 60, String(moves))
})

const DETOURS: [string, string, Record<string, unknown>, Record<string, unknown>][] = [
  ['a document', 'documents', { visibility: 'Only you' }, { visibility: 'Studio' }],
  ['a project’s team', 'projects', { team: 'other' }, { team: 't' }],
  ['a team’s members', 'teams', { members: [] }, { members: 'same' }],
]

for (const [what, collection, away, back] of DETOURS) {
  test(`${what} closed and opened again in one batch starts the page again, without the words in between`, async t => {
    const { owner, member, records, mutations, write, sync } = await setup(t)
    const team = { access: 'invite', members: [member] }
    await write(['put', 'teams', 't', team], ['put', 'teams', 'other', { access: 'invite', members: [] }], ['put', 'projects', 'p', { team: 't', members: [] }])
    await write(['put', 'documents', 'd', { owner, visibility: 'Studio', project: 'p', body: 'first' }])
    const start = (await sync(member).snapshot())!
    assert.ok(start.value.records.some(record => record.id === 'd'))
    const id = { documents: 'd', projects: 'p', teams: 't' }[collection]!
    const batch = mutations(['patch', collection, id, away], ['patch', 'documents', 'd', { body: 'between' }], ['patch', 'documents', 'd', { body: 'last' }], ['patch', collection, id, back['members'] ? { members: [member] } : back])
    const results = await records.mutate(owner, 'browser', batch.map((one, i) => (i === 3 ? { ...one, from: away } : one)))
    assert.deepEqual(results.map(result => result.status), ['applied', 'applied', 'applied', 'applied'])
    const answer = await sync(member).changes(start.continuation, 9)
    assert.ok(!JSON.stringify(answer).includes('between'))
    assert.deepEqual(answer, { resync: true })
    const fresh = await sync(member).snapshot()
    assert.equal(fresh?.value.records.find(record => record.id === 'd')?.data?.['body'], 'last')
  })
}

test('a new shared document arrives in the next page, and one that returns starts the page again', async t => {
  const { owner, member, write, sync } = await setup(t)
  const start = (await sync(member).snapshot())!.continuation
  await write(['put', 'documents', 'd', { owner, visibility: 'Workspace' }], ['put', 'documents', 'gone', { owner, visibility: 'Workspace' }], ['delete', 'documents', 'gone'])
  const page = await sync(member).changes(start, 9)
  assert.ok(!page.resync)
  assert.deepEqual(page.changes.map(change => change.id), ['d'])
  await write(['delete', 'documents', 'd'])
  assert.deepEqual(await sync(member).changes(page.continuation, 9), { resync: true })
  const empty = (await sync(member).snapshot())!
  assert.deepEqual(empty.value.records, [])
  await write(['put', 'documents', 'd', { owner, visibility: 'Workspace' }])
  assert.deepEqual(await sync(member).changes(empty.continuation, 9), { resync: true })
  assert.deepEqual((await sync(member).snapshot())?.value.records.map(record => record.id), ['d'])
})

test('a change of a team or project place advances every member, and its words advance nobody', async t => {
  const { member, guest, write, advanced } = await setup(t)
  const cases: [string, Parameters<typeof write>, string[]][] = [
    ['a team', [['put', 'teams', 't', { name: 'One', members: [] }]], ALL],
    ['its name', [['patch', 'teams', 't', { name: 'Two' }]], []],
    ['its members', [['patch', 'teams', 't', { members: [member] }]], ALL],
    ['its access', [['patch', 'teams', 't', { access: 'invite' }]], ALL],
    ['a lead who is on the list', [['patch', 'teams', 't', { lead: member }]], []],
    ['a lead who is not on it', [['patch', 'teams', 't', { lead: guest }]], ALL],
    ['no lead', [['patch', 'teams', 't', { lead: null }]], ALL],
    ['a project', [['put', 'projects', 'p', { name: 'One', team: 't', members: [] }]], ALL],
    ['its name', [['patch', 'projects', 'p', { name: 'Two' }]], []],
    ['its team', [['patch', 'projects', 'p', { team: null }]], ALL],
    ['its members', [['patch', 'projects', 'p', { members: [member] }]], ALL],
    ['its lead', [['patch', 'projects', 'p', { lead: guest }]], ALL],
    ['the project is deleted', [['delete', 'projects', 'p']], ALL],
    ['the team is deleted', [['delete', 'teams', 't']], ALL],
  ]
  for (const [what, changes, expected] of cases) assert.deepEqual(await advanced(() => write(...changes)), expected, what)
})

test('a document that names its owner by the stored id or the account id advances the same people', async t => {
  const { owner, member, write, advanced } = await setup(t)
  const cases: [string, Parameters<typeof write>, string[]][] = [
    ['a member', [['put', 'documents', 'd', { owner: member, visibility: 'Restricted' }]], []],
    ['the stored id', [['patch', 'documents', 'd', { owner: 'mv' }]], ['member', 'owner']],
    ['the account id', [['patch', 'documents', 'd', { owner }]], []],
    ['a list with the stored id', [['patch', 'documents', 'd', { owner: member, access: [{ person: 'mv', role: 'Can view' }] }]], ['member', 'owner']],
    ['a list with the account id', [['patch', 'documents', 'd', { access: [{ person: owner, role: 'Can view' }] }]], []],
  ]
  for (const [what, changes, expected] of cases) assert.deepEqual(await advanced(() => write(...changes)), expected, what)
})

test('a team or project that names the owner by the stored id, the account id or both advances nobody', async t => {
  const { owner, member, write, advanced } = await setup(t)
  await write(['put', 'teams', 't', { access: 'invite', members: ['mv', member] }], ['put', 'projects', 'p', { team: 't', members: ['mv'] }])
  const cases: [string, Parameters<typeof write>, string[]][] = [
    ['the team by the account id', [['patch', 'teams', 't', { members: [owner, member] }]], []],
    ['the team by both, in another order', [['patch', 'teams', 't', { members: [member, 'mv', owner] }]], []],
    ['the project by the account id', [['patch', 'projects', 'p', { members: [owner] }]], []],
    ['the team without the owner', [['put', 'teams', 't', { access: 'invite', members: [member] }]], ALL],
  ]
  for (const [what, changes, expected] of cases) assert.deepEqual(await advanced(() => write(...changes)), expected, what)
})

test('someone taken out of the people advances everyone through their teams', async t => {
  const { member, write, advanced } = await setup(t)
  await write(['put', 'people', member, { name: 'Sam' }], ['put', 'teams', 't', { name: 'One', members: [member] }])
  assert.deepEqual(await advanced(() => write(['delete', 'people', member])), ALL)
})

test('refused, repeated, conflicting and rolled back changes keep every revision', async t => {
  const { db, owner, records, mutations, write, advanced } = await setup(t)
  const first = mutations(['put', 'documents', 'd', { owner, visibility: 'Restricted' }])
  await records.mutate(owner, 'browser', first)
  assert.deepEqual(await advanced(() => records.mutate(owner, 'browser', first)), [])
  assert.deepEqual(await advanced(() => write(['patch', 'documents', 'missing', { visibility: 'Workspace' }])), [])
  assert.deepEqual(await advanced(() => records.mutate(owner, 'browser', mutations(['patch', 'documents', 'd', { visibility: 'Workspace' }]).map(m => ({ ...m, baseRev: 9 })))), [])
  assert.deepEqual(await advanced(async () => {
    await assert.rejects(db.tx(async tx => {
      const [result] = await records.mutate(owner, 'browser', mutations(['patch', 'documents', 'd', { visibility: 'Workspace' }]), { tx })
      assert.equal(result?.status, 'applied')
      throw new Error('stopped here')
    }), /stopped here/)
  }), [])
})

test('two raises in one transaction end on a value other than the start, the same for everyone they concern', async t => {
  const { db, owner, member, people, records, mutations, write, revisions } = await setup(t)
  await write(['put', 'teams', 't', { members: [] }])
  const start = await revisions()
  assert.equal(new Set(start.values()).size, 1)
  const revisionIn = async (tx: Tx) => (await people.membershipIn(tx, { workspace: owner, person: member }))?.rightsRevision
  const seen = await db.tx(async tx => {
    const values = [await revisionIn(tx)]
    for (const access of ['invite', 'open']) {
      await records.mutate(owner, 'browser', mutations(['patch', 'teams', 't', { access }]), { tx })
      values.push(await revisionIn(tx))
    }
    return values
  })
  assert.equal(seen[0], start.get('member'))
  assert.equal(new Set(seen).size, 3)
  assert.deepEqual(await revisions(), new Map([...start.keys()].map(who => [who, seen[2]])))
})

test('an owner alone writes no revision, and a guest alone does', async t => {
  const { owner, members, revisions, write } = await setup(t, { together: false })
  await write(['put', 'documents', 'd', { owner, visibility: 'Workspace' }], ['put', 'teams', 't', { members: [] }])
  assert.equal((await revisions()).size, 0)
  await members.setRole(owner, 'Guest')
  await write(['patch', 'teams', 't', { access: 'invite' }])
  assert.deepEqual([...(await revisions()).keys()], ['owner'])
})

test('a page read before a change of rights starts again after it, for the people it concerns', async t => {
  const { db, owner, records, member, guest, mutations, write, sync } = await setup(t)
  await write(['put', 'documents', 'd', { owner, visibility: 'Workspace' }], ['put', 'documentTemplates', 'later', { name: 'Notes' }])
  const pages = async () => ({ member: (await sync(member).snapshot())!.continuation, guest: (await sync(guest).snapshot())!.continuation })
  const before = await pages()
  await db.tx(async tx => {
    await records.mutate(owner, 'browser', mutations(['patch', 'documents', 'd', { visibility: 'Restricted' }]), { tx })
    assert.equal((await sync(member).changes(before.member, 9)).resync, false)
  })
  assert.equal((await sync(member).changes(before.member, 9)).resync, true)
  assert.equal((await sync(guest).changes(before.guest, 9)).resync, false)
  assert.deepEqual((await sync(member).snapshot())?.value.records.map(record => record.id), ['later'])
})

for (const reversed of [false, true]) {
  const label = reversed ? 'the second first' : 'the first first'
  test(`two changes of rights at once change every person they concern, ${label}`, async t => {
    const { platform, owner, member, guest, records, mutations, write, advanced, revisions } = await setup(t)
    await write(['put', 'documents', 'a', { owner, visibility: 'Restricted' }], ['put', 'documents', 'b', { owner, visibility: 'Restricted' }])
    const share = (id: string, person: AccountId) => () => records.mutate(owner, 'browser', mutations(['patch', 'documents', id, { access: [{ person: member, role: 'Can view' }, { person, role: 'Can view' }] }]))
    const jobs = [share('a', guest), share('b', member)]
    let results: Awaited<ReturnType<typeof records.mutate>>[] = []
    const moved = await advanced(async () => {
      results = await inThisOrder(platform, tx => lockWorkspace(tx, owner), reversed ? jobs.toReversed() : jobs) as typeof results
    })
    assert.deepEqual(results.map(([result]) => result?.status), ['applied', 'applied'])
    assert.deepEqual(moved, ['guest', 'member'])
    const last = await revisions()
    assert.equal(last.get('member') === last.get('guest'), reversed)
  })
}

test('a write that waited for someone to join advances them, and one before keeps them at the start', async t => {
  const { platform, db, owner, member, people, members, revisions, write } = await setup(t, { together: false })
  await write(['put', 'documents', 'd', { owner, visibility: 'Restricted' }])
  const shareNow = () => write(['patch', 'documents', 'd', { visibility: 'Workspace' }])
  const [result] = await inThisOrder(platform, async tx => {
    await members.join(member, 'Member', tx)
    await lockWorkspace(tx, owner)
  }, [shareNow]) as Awaited<ReturnType<typeof shareNow>>[]
  assert.equal(result?.[0]?.status, 'applied')
  assert.deepEqual([...(await revisions()).keys()], ['member'])
  await members.leave(member)
  const earlier = await revisions()
  await inThisOrder(platform, tx => lockWorkspace(tx, owner), [
    () => write(['patch', 'documents', 'd', { visibility: 'Restricted' }]),
    () => db.tx(async tx => {
      await lockWorkspace(tx, owner)
      await members.join(member, 'Member', tx)
    }),
  ])
  assert.deepEqual(await revisions(), earlier)
  assert.equal((await db.tx(tx => people.membershipIn(tx, { workspace: owner, person: member })))?.rightsRevision, earlier.get('member'))
})

test('revisions are written after the workspace lock, in a read committed transaction only', async t => {
  const { platform, db, owner, records, mutations, write } = await setup(t)
  await write(['put', 'documents', 'd', { owner, visibility: 'Restricted' }])
  const stop = platform.recordLocks([{ kind: 'workspace', sql: /'workspace:'/ }, revisionLocks])
  await write(['patch', 'documents', 'd', { visibility: 'Workspace' }])
  const taken = stop().filter(one => one.kinds.length)
  assert.deepEqual(taken.map(one => one.kinds), [['workspace', 'revisions']])
  for (const one of taken) assert.deepEqual(one.locks, one.sorted)
  await assert.rejects(db.tx(async tx => {
    await tx.query('set transaction isolation level repeatable read')
    await records.mutate(owner, 'browser', mutations(['patch', 'documents', 'd', { visibility: 'Restricted' }]), { tx })
  }), /read committed/)
})

test('an open page of an owner alone again starts over after a change of places or rights', async t => {
  const { owner, admin, member, guest, members, write, advanced, sync } = await setup(t)
  await write(
    ['put', 'teams', 't', { access: 'invite', members: ['mv'] }],
    ['put', 'issues', 'A-1', { title: 'Plan', team: 't' }],
    ['put', 'documents', 'd', { owner, visibility: 'Restricted', title: 'Agenda' }],
  )
  for (const person of [admin, member, guest]) await members.leave(person)
  const page = sync(owner)
  const seen = async () => (await page.snapshot())!.value.records.map(({ id }) => id).toSorted()
  assert.deepEqual(await seen(), ['A-1', 'd', 't'])
  const { continuation: before } = (await page.snapshot())!
  assert.deepEqual(await advanced(() => write(['patch', 'documents', 'd', { title: 'Agenda two' }])), [])
  const words = await page.changes(before, 9)
  assert.deepEqual(!words.resync && words.changes.map(({ id }) => id), ['d'])
  for (const [change, shown] of [
    [['patch', 'documents', 'd', { owner: member }], ['A-1', 't']],
    [['patch', 'teams', 't', { members: [member] }], ['t']],
  ] as const) {
    const { continuation } = (await page.snapshot())!
    assert.deepEqual(await advanced(() => write([...change])), ['owner'])
    assert.deepEqual(await page.changes(continuation, 9), { resync: true })
    assert.deepEqual(await seen(), shown)
  }
})

for (const answer of ['snapshot', 'page'] as const) {
  test(`a ${answer} held open during a change of rights keeps its records and its stamp together, and the next request loads again`, async t => {
    const { db, owner, member, people, write } = await setup(t)
    await write(['put', 'documents', 'd', { owner, visibility: 'Workspace', title: 'Agenda' }], ['put', 'documentTemplates', 'later', { title: 'Notes' }])
    let hold: (() => Promise<void>) | null = null
    const held = {
      membershipIn: async (...args: Parameters<typeof people.membershipIn>) => {
        const membership = await people.membershipIn(...args)
        const now = hold
        hold = null
        await now?.()
        return membership
      },
    }
    const sync = syncRead(db, held, { workspace: owner, person: member })
    hold = async () => {
      const [result] = await write(['patch', 'documents', 'd', { visibility: 'Restricted', title: 'Later' }])
      assert.equal(result?.status, 'applied')
    }
    const next = await (async () => {
      if (answer === 'snapshot') {
        const snapshot = await sync.snapshot()
        assert.deepEqual(snapshot?.value.records.map(record => record.data?.['title']), ['Notes', 'Agenda'])
        return snapshot!.continuation
      }
      const page = await sync.changes('fresh', 9)
      assert.ok(!page.resync)
      assert.deepEqual(page.changes.map(change => change.data?.['title']), ['Agenda', 'Notes'])
      return page.continuation
    })()
    assert.deepEqual(await sync.changes(next, 9), { resync: true })
    assert.deepEqual((await sync.snapshot())?.value.records.map(record => record.id), ['later'])
  })
}

test('a document in a project without a team opens for everyone who can open the project, and reloads their pages when the project gets or loses a team', async t => {
  const { owner, member, guest, write, sync } = await setup(t)
  await write(['put', 'teams', 't', { access: 'invite', members: ['mv'] }], ['put', 'projects', 'p', { team: null, members: [] }])
  await write(['put', 'documents', 'd', { owner, visibility: 'Portal', project: 'p' }], ['put', 'documents', 'closed', { owner, visibility: 'Restricted', project: 'p' }])
  await write(['put', 'library', 'shelf', { doc: 'd', group: 'Notes' }], ['put', 'library', 'hidden', { doc: 'closed', group: 'Notes' }], ['put', 'documentVersions', 'v', { document: 'd', n: 1 }])
  const seen = async (person: AccountId) => (await sync(person).snapshot())!.value.records
    .filter(record => ['documents', 'library', 'documentVersions'].includes(record.collection)).map(({ collection, id }) => `${collection}:${id}`).toSorted()
  const open = ['documentVersions:v', 'documents:d', 'library:shelf']
  assert.deepEqual([await seen(member), await seen(guest)], [open, []])
  for (const [team, shown] of [['t', []], [null, open]] as const) {
    const { continuation } = (await sync(member).snapshot())!
    await write(['patch', 'projects', 'p', { team }])
    assert.deepEqual(await sync(member).changes(continuation, 9), { resync: true })
    assert.deepEqual(await seen(member), shown)
  }
})

test('the library follows its document, versions come only from the server, and a deletion belongs to the person who made it', async t => {
  const { owner, member, records, mutations, write, sync } = await setup(t)
  const reader = { workspace: owner, person: member }
  await write(['put', 'projects', 'p', { team: null, members: [] }], ['put', 'documents', 'd', { owner, visibility: 'Portal', project: 'p' }], ['put', 'documents', 'closed', { owner, visibility: 'Restricted' }])
  await write(['put', 'deletedDocuments', 'theirs', { doc: { id: 'theirs' }, user: 'mv' }])
  const statuses = async (who: typeof reader, ...changes: Parameters<typeof mutations>) => (await records.mutate(who, 'browser', mutations(...changes))).map(result => result.status === 'refused' ? result.reason : result.status)
  assert.deepEqual(await statuses(reader, ['put', 'library', 'a', { doc: 'd', group: 'Notes' }], ['put', 'library', 'b', { doc: 'closed', group: 'Notes' }], ['put', 'documentVersions', 'v', { document: 'd', n: 1 }]), ['applied', 'not_found', 'not_found'])
  assert.deepEqual(await statuses(reader, ['put', 'deletedDocuments', 'mine', { doc: { id: 'mine' }, user: member }], ['put', 'deletedDocuments', 'forged', { doc: { id: 'forged' }, user: 'mv' }], ['patch', 'deletedDocuments', 'theirs', { user: member }]), ['applied', 'not_found', 'not_found'])
  const deletions = async (person: AccountId) => (await sync(person).snapshot())!.value.records.filter(record => record.collection === 'deletedDocuments').map(({ id }) => id)
  assert.deepEqual([await deletions(member), await deletions(owner)], [['mine'], ['theirs']])
})
