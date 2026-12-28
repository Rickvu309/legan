import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import type { AccountId, Tx } from '../../platform/index.ts'
import { inThisOrder, testApp } from '../../platform/testing/index.ts'
import { identity, testSignIn } from '../identity/index.ts'
import { revisionLocks } from '../identity/testing/locks.ts'
import { membersFor } from '../identity/testing/members.ts'
import { workspace, type Mutation } from './index.ts'
import { syncRead } from './read.ts'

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
    ['a private document', [['put', 'documents', 'd', { owner, visibility: 'Restricted', title: 'One' }]], ['owner']],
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
    ['out and back in one batch', [['patch', 'documents', 'd', { draft: true }], ['patch', 'documents', 'd', { draft: false }]], []],
    ['a computer view', [['put', 'savedViews', 'v', { name: 'Mine' }]], []],
  ]
  for (const [what, changes, expected] of cases) assert.deepEqual(await advanced(() => write(...changes)), expected, what)
})

test('a change of a team or project place advances every member, and its words advance nobody', async t => {
  const { member, write, advanced } = await setup(t)
  const cases: [string, Parameters<typeof write>, string[]][] = [
    ['a team', [['put', 'teams', 't', { name: 'One', members: [] }]], ALL],
    ['its name', [['patch', 'teams', 't', { name: 'Two' }]], []],
    ['its members', [['patch', 'teams', 't', { members: [member] }]], ALL],
    ['its access', [['patch', 'teams', 't', { access: 'invite' }]], ALL],
    ['a project', [['put', 'projects', 'p', { name: 'One', team: 't', members: [] }]], ALL],
    ['its name', [['patch', 'projects', 'p', { name: 'Two' }]], []],
    ['its team', [['patch', 'projects', 'p', { team: null }]], ALL],
    ['its members', [['patch', 'projects', 'p', { members: [member] }]], ALL],
    ['the project is deleted', [['delete', 'projects', 'p']], ALL],
    ['the team is deleted', [['delete', 'teams', 't']], ALL],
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
