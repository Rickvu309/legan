import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { migrate, newId, type AccountId } from '../../platform/index.ts'
import { testPlatform } from '../../platform/testing/index.ts'
import { identity } from '../identity/index.ts'
import { workspace, WORKSPACE_LIMITS, type Change, type Mutation, type MutationResult } from './index.ts'

const platform = await testPlatform()
after(() => platform.close())
await migrate(platform.db, [identity, workspace])
const id = identity.start(platform, () => {
  throw new Error('identity uses no other module')
})
const ws = workspace.start(platform, <H extends object>() => id as unknown as H)

let n = 0
type Data = Record<string, unknown>
const write = (op: Mutation['op'], collection: string, record: string, data?: Data, extra: Partial<Mutation> = {}): Mutation => ({ mutationId: `m-${++n}`, op, collection, id: record, ...(data && { data }), ...extra })
const statusOf = (r: MutationResult) => (r.status === 'refused' ? r.reason : r.status)
const send = async (account: AccountId, ...mutations: Mutation[]) => (await ws.mutate(account, 'browser', mutations)).map(statusOf)
const dataOf = async (account: AccountId, collection: string, record: string) => (await ws.get(account, collection, record))?.data as Data | undefined
const inIt = async (account: AccountId, collection: string, record = 'one') => (await dataOf(account, collection, record))?.['members']
const change = (collection: string, from: string[], members: string[], also: Data = {}) => write('patch', collection, 'one', { members, ...also }, { from: { members: from } })
const BOTH = ['teams', 'projects'] as const

async function begin(...members: string[]) {
  const account = newId('acct')
  await send(account, ...['me', 'an', 'bo', 'cy'].map(person => write('put', 'people', person, { id: person, name: person })), ...BOTH.map(collection => write('put', collection, 'one', { id: 'one', name: 'One', members }, { baseRev: 0 })))
  return account
}

for (const collection of BOTH) {
  test(`${collection}: the same people belong after changes sent together or separately`, async () => {
    const together = await begin('me')
    const separate = await begin('me')
    const changes = [
      write('patch', collection, 'one', { members: ['me', 'an'] }),
      write('patch', collection, 'one', { members: ['me'] }),
      write('delete', collection, 'one'),
      write('put', collection, 'one', { members: ['me', 'an', 'bo'] }),
    ]
    assert.deepEqual(await send(together, ...changes), changes.map(() => 'applied'))
    for (const mutation of changes) assert.deepEqual(await send(separate, mutation), ['applied'])
    assert.deepEqual(await inIt(together, collection), ['me', 'bo'])
    assert.deepEqual(await inIt(separate, collection), await inIt(together, collection))
  })

  test(`${collection}: a refused edit keeps the original record`, async () => {
    const account = await begin('me')
    const before = await ws.get(account, collection, 'one')
    assert.deepEqual(await send(account, write('patch', collection, 'one', { description: 'x'.repeat(WORKSPACE_LIMITS.recordBytes) })), ['too_large'])
    assert.deepEqual(await ws.get(account, collection, 'one'), before)
  })

  test(`${collection}: a page that says nothing about what it saw can take someone out and add someone new`, async () => {
    const account = await begin('me', 'an')
    assert.deepEqual(await send(account, write('patch', collection, 'one', { members: ['me'], lead: 'me' })), ['applied'])
    assert.deepEqual(await dataOf(account, collection, 'one'), { id: 'one', name: 'One', members: ['me'], lead: 'me' })
    assert.deepEqual(await send(account, write('patch', collection, 'one', { members: ['bo', 'me'], lead: 'bo' })), ['applied'])
    assert.deepEqual(await inIt(account, collection), ['bo', 'me'])
  })

  test(`${collection}: everyone who was in it when it was deleted comes back when the deletion is undone`, async () => {
    const account = await begin('me', 'an', 'bo')
    const whole = await dataOf(account, collection, 'one')
    assert.deepEqual(await send(account, write('delete', collection, 'one')), ['applied'])
    assert.deepEqual(await send(account, write('put', collection, 'one', whole, { baseRev: 2 })), ['applied'])
    assert.deepEqual(await dataOf(account, collection, 'one'), whole)
    assert.deepEqual(await send(account, write('delete', collection, 'one'), write('put', collection, 'one', whole)), ['applied', 'applied'])
    assert.deepEqual(await dataOf(account, collection, 'one'), whole)
  })

  test(`${collection}: someone who was taken out is in it again when a page says it adds them`, async () => {
    const account = await begin('me', 'an')
    assert.deepEqual(await send(account, change(collection, ['me', 'an'], ['me']), change(collection, ['me'], ['me', 'an'], { joined: true })), ['applied', 'applied'])
    assert.deepEqual(await inIt(account, collection), ['me', 'an'])
  })
}

test('a member nobody has a record of is kept, and a team can come before its people', async () => {
  const account = newId('acct')
  assert.deepEqual(await send(account, write('put', 'teams', 'one', { id: 'one', members: ['me'] }, { baseRev: 0 }), write('put', 'people', 'me', { id: 'me' }, { baseRev: 0 })), ['applied', 'applied'])
  assert.deepEqual(await send(account, change('teams', ['me'], ['me', 'unknown'])), ['applied'])
  assert.deepEqual(await inIt(account, 'teams'), ['me', 'unknown'])
})

test('a list called members in another collection is stored as it was sent', async () => {
  const account = newId('acct')
  await send(account, write('put', 'savedViews', 'one', { members: ['me', 'an'] }), write('patch', 'savedViews', 'one', { members: ['me'] }))
  assert.deepEqual(await send(account, write('patch', 'savedViews', 'one', { members: ['me', 'an'] })), ['applied'])
  assert.deepEqual(await inIt(account, 'savedViews'), ['me', 'an'])
})

const leave = (person = 'an') => write('delete', 'people', person)
const led = { id: 'led', name: 'One', lead: 'an', creator: 'an', settings: { open: true } }

for (const collection of BOTH) {
  for (const [name, before, afterLeaving, also] of [
    ['the lead leaves as a member', { members: ['cy', 'an', 'me'] }, { lead: null, members: ['cy', 'me'] }],
    ['the lead leaves without being a member', { members: ['cy', 'me'] }, { lead: null }],
    ['the lead leaves without a member list', {}, { lead: null }],
    ['the lead stays when a member leaves', { lead: 'me', members: ['an', 'bo'] }, { members: ['bo'] }],
    ['the lead and a member leave together', { members: ['cy', 'bo', 'me'] }, { lead: null, members: ['cy', 'me'] }, 'bo'],
  ] as const) {
    test(`${collection}: ${name}`, async () => {
      const account = await begin()
      const original = { ...led, ...before }
      const issue = { creator: 'an', assignee: 'an', lead: 'an', members: ['an'] }
      assert.deepEqual(await send(account, write('put', collection, led.id, original), write('put', 'issues', 'issue', issue)), ['applied', 'applied'])
      const unchanged = await ws.get(account, 'issues', 'issue')
      const departures = also ? [leave(), leave(also)] : [leave()]
      assert.deepEqual(await send(account, ...departures), departures.map(() => 'applied'))
      assert.deepEqual(await ws.get(account, collection, led.id), { collection, id: led.id, data: { ...original, ...afterLeaving }, rev: 2, deleted: false })
      assert.deepEqual(await ws.get(account, 'issues', 'issue'), unchanged)
    })
  }

  test(`${collection}: only live records in the same account change`, async () => {
    const here = await begin('me')
    const there = await begin('an')
    assert.deepEqual(await send(there, write('patch', collection, 'one', { lead: 'an' })), ['applied'])
    assert.deepEqual(await send(here, write('put', collection, led.id, led), write('delete', collection, led.id)), ['applied', 'applied'])
    const other = await ws.snapshot(there)
    const before = await ws.snapshot(here)
    assert.deepEqual(await send(here, leave()), ['applied'])
    assert.deepEqual(await ws.snapshot(there), other)
    assert.deepEqual((await ws.snapshot(here)).records, before.records.filter(row => row.collection !== 'people' || row.id !== 'an'))
    const page = await ws.changesSince(here, before.seq)
    assert.ok(!page.resync)
    assert.deepEqual(page.changes.map(row => [row.collection, row.id]), [['people', 'an']])
  })

  for (const first of ['person', 'lead']) {
    test(`${collection}: a new lead stays when the ${first} changes first`, async () => {
      const account = await begin('me', 'an')
      assert.deepEqual(await send(account, write('patch', collection, 'one', { lead: 'an' })), ['applied'])
      const assign = write('patch', collection, 'one', { members: ['me'], lead: 'me' }, { from: { members: ['me', 'an'], lead: 'an' } })
      assert.deepEqual(await send(account, ...(first === 'person' ? [leave(), assign] : [assign, leave()])), ['applied', 'applied'])
      assert.deepEqual(await dataOf(account, collection, 'one'), { id: 'one', name: 'One', members: ['me'], lead: 'me' })
    })
  }
}

test('listening pages receive one change for each team and project the person led', async t => {
  const account = await begin('an', 'me')
  assert.deepEqual(await send(account, ...BOTH.map(collection => write('patch', collection, 'one', { lead: 'an' }))), ['applied', 'applied'])
  const { seq } = await ws.snapshot(account)
  const heard = Promise.withResolvers<void>()
  t.after(await ws.subscribe(account, heard.resolve))
  assert.deepEqual(await send(account, leave()), ['applied'])
  const timer = setTimeout(() => heard.reject(new Error('No change received')), 5000)
  t.after(() => clearTimeout(timer))
  await heard.promise
  const page = await ws.changesSince(account, seq)
  assert.ok(!page.resync)
  assert.equal(page.changes.length, 3)
  for (const collection of BOTH) {
    const changes: Change[] = page.changes.filter(row => row.collection === collection)
    const stored = await ws.get(account, collection, 'one')
    assert.deepEqual(changes.map(row => ({ collection: row.collection, id: row.id, data: row.data, rev: row.rev, deleted: row.deleted })), [stored])
    assert.deepEqual(stored?.data, { id: 'one', name: 'One', members: ['me'], lead: null })
  }
})

test('the team keeps the lead chosen in Settings when the edits arrive separately', async () => {
  for (const member of [true, false]) {
    const members = member ? ['an', 'me'] : ['me']
    const account = await begin(...members)
    assert.deepEqual(await send(account, write('patch', 'teams', 'one', { lead: 'an' })), ['applied'])
    assert.deepEqual(await send(account, leave()), ['applied'])
    const assign = member
      ? write('patch', 'teams', 'one', { lead: 'me', members: ['me'] }, { from: { lead: 'an', members } })
      : write('patch', 'teams', 'one', { lead: 'me' })
    const [result] = await ws.mutate(account, 'browser', [assign])
    if (member && result?.status === 'conflict') {
      assert.deepEqual(result.record?.data, { id: 'one', name: 'One', members: ['me'], lead: null })
      assert.deepEqual(await send(account, write('patch', 'teams', 'one', assign.data, { from: { lead: null, members: ['me'] } })), ['applied'])
    } else assert.equal(result?.status, 'applied')
    assert.deepEqual(await dataOf(account, 'teams', 'one'), { id: 'one', name: 'One', members: ['me'], lead: 'me' })
  }
})
