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
const ORDERS = [[0, 1], [1, 0]] as const

async function begin(...members: string[]) {
  const account = newId('acct')
  await send(account, ...['me', 'an', 'bo', 'cy'].map(person => write('put', 'people', person, { id: person, name: person })), ...BOTH.map(collection => write('put', collection, 'one', { id: 'one', name: 'One', members }, { baseRev: 0 })))
  return account
}

for (const collection of BOTH) {
  for (const order of ORDERS) {
    test(`${collection}: two changes made on the same list both hold at once, order ${order.join()}`, async () => {
      const account = await begin('me', 'an')
      const changes = [change(collection, ['me', 'an'], ['me']), change(collection, ['me', 'an'], ['me', 'an', 'bo'])]
      assert.deepEqual(await send(account, ...order.map(i => changes[i]!)), ['applied', 'applied'])
      assert.deepEqual(await inIt(account, collection), ['me', 'bo'])
    })

    test(`${collection}: leaving the workspace and being added end the same, order ${order.join()}`, async () => {
      const account = await begin('me')
      const steps = [() => send(account, write('delete', 'people', 'an')), () => send(account, change(collection, ['me'], ['me', 'an']))]
      for (const i of order) await steps[i]!()
      assert.deepEqual(await inIt(account, collection), ['me'])
    })
  }

  test(`${collection}: only the change counts, not the rest of the list a page sends with it`, async () => {
    const account = await begin('me', 'an', 'bo')
    await send(account, change(collection, ['me', 'an', 'bo'], ['me', 'bo']))
    assert.deepEqual(await send(account, change(collection, ['me', 'an', 'bo'], ['me', 'an', 'bo', 'cy'], { lead: 'cy' })), ['applied'])
    assert.deepEqual([await inIt(account, collection), (await dataOf(account, collection, 'one'))?.['lead']], [['me', 'bo', 'cy'], 'cy'])
  })

  test(`${collection}: a whole list never brings back who was taken out, and a refused write changes nothing`, async () => {
    const account = await begin('me', 'an')
    await send(account, write('patch', collection, 'one', { members: ['me'] }))
    const before = await ws.get(account, collection, 'one')
    const old = write('patch', collection, 'one', { members: ['me', 'an', 'bo'], lead: 'bo' })
    assert.deepEqual(await send(account, old), ['taken_out'])
    assert.deepEqual(await ws.get(account, collection, 'one'), before)
    const [again] = await ws.mutate(account, 'browser', [old])
    assert.ok(again?.status === 'duplicate' && again.first.status === 'refused' && again.first.reason === 'taken_out')
  })

  test(`${collection}: in one request, a whole list after a taking out does not bring anyone back`, async () => {
    const account = await begin('me')
    const results = await send(account, change(collection, ['me'], ['me', 'an']), change(collection, ['me', 'an'], ['me']), write('patch', collection, 'one', { members: ['me', 'an'] }))
    assert.deepEqual([results, await inIt(account, collection)], [['applied', 'applied', 'taken_out'], ['me']])
  })

  test(`${collection}: a whole record is stored without who was taken out`, async () => {
    const account = await begin('me', 'an')
    await send(account, write('patch', collection, 'one', { members: ['me'] }))
    const [result] = await ws.mutate(account, 'browser', [write('put', collection, 'one', { id: 'one', name: 'New name', members: ['me', 'an', 'bo'] })])
    assert.ok(result?.status === 'applied')
    assert.deepEqual(result.record.data, { id: 'one', name: 'New name', members: ['me', 'bo'] })
  })

  test(`${collection}: who was taken out before a deletion stays out when it is undone`, async () => {
    const account = await begin('me', 'an', 'bo')
    const whole = await dataOf(account, collection, 'one')
    await send(account, write('patch', collection, 'one', { members: ['me', 'bo'] }), write('delete', collection, 'one'))
    assert.deepEqual(await send(account, write('put', collection, 'one', whole, { baseRev: 3 })), ['applied'])
    assert.deepEqual(await inIt(account, collection), ['me', 'bo'])
  })

  test(`${collection}: who left the workspace meanwhile stays out when a deletion is undone, and is in nothing new`, async () => {
    const account = await begin('me', 'an')
    const whole = await dataOf(account, collection, 'one')
    await send(account, write('delete', collection, 'one'), write('delete', 'people', 'an'))
    assert.deepEqual(await send(account, write('put', collection, 'one', whole, { baseRev: 2 }), write('put', collection, 'two', { ...whole, id: 'two' }, { baseRev: 0 })), ['applied', 'applied'])
    assert.deepEqual([await inIt(account, collection), await inIt(account, collection, 'two')], [['me'], ['me']])
  })

  test(`${collection}: nobody who left the workspace can be added`, async () => {
    const account = await begin('me')
    await send(account, write('delete', 'people', 'an'))
    assert.deepEqual(await send(account, change(collection, ['me'], ['me', 'an']), write('patch', collection, 'one', { members: ['me', 'an'] })), ['taken_out', 'taken_out'])
    assert.deepEqual(await inIt(account, collection), ['me'])
  })
}

test('who leaves the workspace is in none of its teams and projects, and open pages hear it', async () => {
  const account = await begin('me', 'an', 'bo')
  const other = await begin('me', 'an')
  const { seq } = await ws.snapshot(account)
  const leave = write('delete', 'people', 'an')
  assert.deepEqual(await send(account, leave), ['applied'])
  const heard = await ws.changesSince(account, seq)
  assert.ok(!heard.resync)
  assert.deepEqual(heard.changes.map(c => [c.collection, c.op, c.origin, c.data?.['members']]).toSorted(), [['people', 'delete', 'browser', undefined], ['projects', 'patch', 'server:workspace', ['me', 'bo']], ['teams', 'patch', 'server:workspace', ['me', 'bo']]])
  assert.deepEqual(await send(account, leave), ['duplicate'])
  assert.equal((await ws.snapshot(account)).seq, heard.seq)
  for (const collection of BOTH) assert.deepEqual(await inIt(other, collection), ['me', 'an'])
})

test('several people can leave in one request, from more teams than one request may change', async () => {
  const account = await begin('me', 'an', 'bo', 'cy')
  for (const part of [0, 1]) await send(account, ...Array.from({ length: 300 }, (_, i) => write('put', 'teams', `t-${part}-${i}`, { members: ['me', 'an', 'cy'] })))
  assert.deepEqual(await send(account, write('delete', 'people', 'an'), write('delete', 'people', 'bo')), ['applied', 'applied'])
  const teams = await ws.list(account, 'teams')
  assert.equal(teams.length, 601)
  for (const { data } of teams) assert.deepEqual((data as Data | null)?.['members'], ['me', 'cy'])
})

test('someone whose removal from the workspace is undone is in no team and no project until a page adds them', async () => {
  const account = await begin('me', 'an')
  await send(account, write('delete', 'people', 'an'))
  assert.deepEqual(await send(account, write('put', 'people', 'an', { id: 'an', name: 'an' }, { baseRev: 2 })), ['applied'])
  for (const collection of BOTH) {
    assert.deepEqual(await inIt(account, collection), ['me'])
    assert.deepEqual(await send(account, change(collection, ['me'], ['me', 'an'])), ['applied'])
    assert.deepEqual(await inIt(account, collection), ['me', 'an'])
  }
})

test('in one request, someone who leaves is out for the rest of it, and who comes back in it stays where they were', async () => {
  const [left, back] = [await begin('me', 'an'), await begin('me', 'an')]
  assert.deepEqual(await send(left, write('delete', 'people', 'an'), change('teams', ['me'], ['me', 'an']), write('patch', 'projects', 'one', { members: ['me', 'an'], lead: 'an' })), ['applied', 'applied', 'applied'])
  assert.deepEqual([await inIt(left, 'teams'), await inIt(left, 'projects')], [['me'], ['me']])
  assert.deepEqual(await send(back, write('delete', 'people', 'an'), write('put', 'people', 'an', { id: 'an', name: 'an' })), ['applied', 'applied'])
  assert.deepEqual([await inIt(back, 'teams'), await inIt(back, 'projects')], [['me', 'an'], ['me', 'an']])
})

for (const collection of BOTH) {
  test(`${collection}: the stored id of the owner and their account id are one person on the list`, async () => {
    const account = await begin('mv', 'an')
    assert.deepEqual(await send(account, change(collection, [account, 'an'], [account, 'an', 'bo'])), ['applied'])
    assert.deepEqual(await inIt(account, collection), [account, 'an', 'bo'])
    await send(account, change(collection, [account, 'an', 'bo'], ['mv', account, 'an']))
    assert.deepEqual(await inIt(account, collection), ['mv', account, 'an'])
    assert.deepEqual(await send(account, change(collection, ['mv', 'an', 'bo'], ['an', 'bo'])), ['applied'])
    assert.deepEqual(await inIt(account, collection), ['an'])
    assert.deepEqual(await send(account, write('patch', collection, 'one', { members: [account, 'an'] })), ['taken_out'])
    assert.deepEqual(await send(account, change(collection, ['an'], ['mv', 'an'])), ['applied'])
    assert.deepEqual(await inIt(account, collection), ['mv', 'an'])
  })
}
