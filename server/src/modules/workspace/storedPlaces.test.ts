import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import type { AccountId } from '../../platform/index.ts'
import { testApp } from '../../platform/testing/index.ts'
import { identity, testSignIn } from '../identity/index.ts'
import { membersFor } from '../identity/testing/members.ts'
import { workspace, type Mutation, type WorkspaceRecord } from './index.ts'
import { visibleIn } from './visible.ts'

async function setup(t: TestContext) {
  const { app, platform } = await testApp([identity, workspace])
  t.after(() => platform.close())
  const { db } = platform
  const people = identity.start(platform, () => { throw new Error('Unexpected dependency') })
  const records = workspace.start(platform, <H extends object>() => people as unknown as H)
  const { accountId: owner, headers } = await testSignIn(app, platform)
  assert.equal((await app.request('/api/auth/workspace', { method: 'POST', headers, body: JSON.stringify({ name: 'Studio' }) })).status, 201)
  const [member, colleague] = [(await testSignIn(app, platform)).accountId, (await testSignIn(app, platform)).accountId]
  const members = membersFor(db, owner)
  const together = async () => {
    await members.allowSeveral()
    for (const person of [member, colleague]) await members.join(person, 'Member')
  }
  let n = 0
  const write = async (...changes: [op: Mutation['op'], collection: string, id: string, data?: Record<string, unknown>][]) => {
    const results = await records.mutate(owner, 'browser', changes.map(([op, collection, id, data]) => ({ mutationId: `m${n++}`, op, collection, id, ...(data && { data }) }) as Mutation))
    assert.deepEqual(results.map(({ status }) => status), changes.map(() => 'applied'))
  }
  await write(
    ['put', 'teams', 'open', { access: 'open', members: ['mv'] }],
    ['put', 'issues', 'call', { title: 'Record of the call', team: 'open', project: null }],
    ['put', 'documents', 'shared', { owner: 'mv', visibility: 'Studio', team: 'open' }],
    ['put', 'documents', 'closed', { owner: 'mv', visibility: 'Restricted' }],
  )
  const beside = async (issue: string, ...documents: string[]) => [...await db.tx(tx => records.openBeside(tx, owner, issue, documents))].toSorted()
  const keepsPlace = async (place: Record<string, unknown>, ids: string[], project: string | null = null) => {
    const made = await db.tx(tx => records.madeFor(tx, { workspace: owner, person: member }, place, async () => ({ ids, project })))
    assert.ok(made && made !== 'erased')
    assert.equal(made.owner, member)
    return made.keepsPlace
  }
  return { db, people, records, owner, member, together, write, beside, keepsPlace }
}

test('beside a work item a colleague in its team reads, only the documents they read are open', async t => {
  const { together, write, beside, member } = await setup(t)
  await together()
  assert.deepEqual(await beside('call', 'shared', 'closed'), ['shared'])
  await write(['put', 'documents', 'theirs', { owner: member, visibility: 'Restricted' }])
  assert.deepEqual(await beside('call', 'shared', 'theirs'), ['shared'])
  await write(['patch', 'documents', 'closed', { visibility: 'Studio', team: 'open' }], ['patch', 'issues', 'call', { title: 'Second call' }])
  assert.deepEqual(await beside('call', 'shared', 'closed'), ['closed', 'shared'])
})

test('beside a work item of a private team its members decide, and others do not', async t => {
  const { together, write, beside, member } = await setup(t)
  await together()
  await write(
    ['put', 'teams', 'quiet', { access: 'invite', members: ['mv'] }],
    ['put', 'issues', 'inside', { title: 'Inside', team: 'quiet', project: null }],
    ['put', 'documents', 'within', { owner: 'mv', visibility: 'Studio', team: 'quiet' }],
  )
  assert.deepEqual(await beside('inside', 'within', 'closed'), ['closed', 'within'])
  await write(['patch', 'teams', 'quiet', { members: ['mv', member] }])
  assert.deepEqual(await beside('inside', 'within', 'closed'), ['within'])
})

test('a document made from a work item its readers may read keeps its place', async t => {
  const { together, write, member, keepsPlace } = await setup(t)
  await together()
  await write(['put', 'teams', 'quiet', { access: 'invite', members: ['mv'] }], ['put', 'issues', 'inside', { title: 'Inside', team: 'quiet', project: null }])
  const place = { visibility: 'Studio', team: 'open' }
  assert.equal(await keepsPlace(place, ['call', 'shared']), true)
  await write(['patch', 'issues', 'call', { title: 'Second call' }])
  assert.equal(await keepsPlace(place, ['call', 'shared']), true)
  assert.equal(await keepsPlace(place, ['call', 'closed']), false)
  assert.equal(await keepsPlace({ visibility: 'Studio', team: 'quiet' }, ['inside']), false)
  await write(['patch', 'teams', 'quiet', { members: ['mv', member] }])
  assert.equal(await keepsPlace({ visibility: 'Studio', team: 'quiet' }, ['inside']), true)
  assert.equal(await keepsPlace(place, ['inside']), false)
})

test('a document made from a project everybody reads keeps its place, also when a file of the project has text', async t => {
  const { together, write, keepsPlace } = await setup(t)
  await together()
  await write(['put', 'projects', 'plans', { name: 'Plans', team: 'open', members: ['mv'], files: [{ id: 'one', name: 'plan.txt', text: 'The plan', excerpt: 'The' }] }])
  const place = { visibility: 'Studio', team: 'open', project: 'plans' }
  assert.equal(await keepsPlace(place, ['shared'], 'plans'), true)
  assert.equal(await keepsPlace(place, ['shared', 'closed'], 'plans'), false)
  assert.equal(await keepsPlace(place, ['shared'], 'nowhere'), false)
  assert.equal(await keepsPlace({ visibility: 'Only you' }, ['shared'], 'plans'), true)
})

test('beside a work item or a document that is not there, no document is open', async t => {
  const { together, write, beside } = await setup(t)
  await together()
  await write(['put', 'issues', 'gone', { title: 'Gone', team: 'open', project: null }], ['delete', 'issues', 'gone'], ['put', 'documents', 'deleted', { owner: 'mv', visibility: 'Studio', team: 'open' }], ['delete', 'documents', 'deleted'])
  assert.deepEqual(await beside('call', 'shared', 'deleted', 'nowhere'), ['shared'])
  for (const issue of ['gone', 'nowhere', 'shared']) assert.deepEqual(await beside(issue, 'shared'), [], issue)
})

test('a row that comes without the place its record has is closed to everybody but a person alone', async t => {
  const { db, people, records, owner, member, together, write } = await setup(t)
  await write(
    ['put', 'templates', 'placed', { name: 'Placed', team: 'open' }],
    ['put', 'templates', 'general', { name: 'General' }],
  )
  const asked = [['issues', 'call'], ['templates', 'placed'], ['templates', 'general']] as const
  const rows = await Promise.all(asked.map(async ([collection, id]) => (await records.get(owner, collection, id))!))
  const empty = rows.map(row => ({ ...row, data: {} }))
  const read = async (person: AccountId, given: WorkspaceRecord[]) => (await db.tx(tx => visibleIn(tx, { workspace: owner, person }, people.membershipIn, given))).map(({ id }) => id)
  assert.deepEqual(await read(owner, empty), ['call', 'placed', 'general'])
  await together()
  for (const person of [owner, member]) {
    assert.deepEqual(await read(person, rows), ['call', 'placed', 'general'])
    assert.deepEqual(await read(person, empty), ['general'])
    assert.deepEqual(await read(person, [empty[1]!, rows[1]!]), ['placed'])
  }
})

test('for a person alone every document is open beside a work item', async t => {
  const { write, beside } = await setup(t)
  await write(['put', 'documents', 'deleted', { owner: 'mv', visibility: 'Restricted' }], ['delete', 'documents', 'deleted'])
  for (const issue of ['call', 'nowhere']) assert.deepEqual(await beside(issue, 'closed', 'deleted', 'shared'), ['closed', 'deleted', 'shared'], issue)
  assert.deepEqual(await beside('call'), [])
})

test('for a person alone who has not named their workspace every document is open beside a work item that has no stored record', async t => {
  const { app, platform } = await testApp([identity, workspace])
  t.after(() => platform.close())
  const people = identity.start(platform, () => { throw new Error('Unexpected dependency') })
  const records = workspace.start(platform, <H extends object>() => people as unknown as H)
  const { accountId: alone } = await testSignIn(app, platform)
  const { accountId: stranger } = await testSignIn(app, platform)
  await platform.db.tx(async tx => {
    assert.deepEqual(await people.membersIn(tx, alone), [])
    assert.deepEqual([...await records.openBeside(tx, alone, 'nowhere', ['page', 'deleted'])], ['page', 'deleted'])
    assert.equal(await records.madeFor(tx, { workspace: alone, person: alone }, {}, async () => assert.fail('the sources were read')), null)
    const made = await records.madeFor(tx, { workspace: alone, person: stranger }, {}, async () => assert.fail('the sources were read'))
    assert.ok(made && made !== 'erased' && !made.keepsPlace)
  })
})

test('a document is open to a person only by its own rights, and nothing is open to somebody outside the workspace', async t => {
  const { records, db, owner, member, together, write } = await setup(t)
  const stranger = 'acct_nobody' as typeof owner
  const open = async (person: typeof owner, ...ids: string[]) => [...await records.openTo({ workspace: owner, person }, ids)]
  assert.deepEqual(await open(owner, 'closed', 'nowhere'), ['closed', 'nowhere'])
  assert.deepEqual(await open(member, 'closed', 'shared'), [])
  await together()
  await write(['put', 'issues', 'closed', { title: 'An issue with the id of a document', team: 'open', project: null }])
  assert.deepEqual(await open(member, 'closed', 'shared', 'nowhere'), ['shared'])
  assert.deepEqual([...await db.tx(tx => records.openTo({ workspace: owner, person: member }, ['shared', 'closed'], { tx }))], ['shared'])
  assert.deepEqual(await open(stranger, 'shared'), [])
  assert.deepEqual(await open(member), [])
})
