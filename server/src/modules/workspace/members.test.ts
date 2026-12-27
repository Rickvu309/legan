import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { migrate, newId, type AccountId } from '../../platform/index.ts'
import { testPlatform } from '../../platform/testing/index.ts'
import { identity } from '../identity/index.ts'
import { workspace, type Mutation, type MutationResult } from './index.ts'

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
