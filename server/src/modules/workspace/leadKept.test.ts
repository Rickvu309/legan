import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { migrate, newId, type AccountId } from '../../platform/index.ts'
import { testPlatform } from '../../platform/testing/index.ts'
import { identity } from '../identity/index.ts'
import { workspace, type Mutation } from './index.ts'

const platform = await testPlatform()
after(() => platform.close())
await migrate(platform.db, [identity, workspace])
const identityModule = identity.start(platform, () => {
  throw new Error('identity uses no other module')
})
const ws = workspace.start(platform, <H extends object>() => identityModule as unknown as H)

let n = 0
type Data = Record<string, unknown>
const write = (op: Mutation['op'], collection: string, id: string, data?: Data, baseRev?: number): Mutation => ({ mutationId: `m-${++n}`, op, collection, id, ...(data && { data }), ...(baseRev !== undefined && { baseRev }) })
const person = (id: string, rev = 0) => write('put', 'people', id, { id, name: id }, rev)
const leave = () => write('delete', 'people', 'first')
const record = (lead: string | null, name = 'One') => ({ id: 'one', name, lead, members: ['second'] })

async function apply(account: AccountId, ...changes: Mutation[]) {
  const results = await ws.mutate(account, 'browser', changes)
  assert.deepEqual(results.map(result => result.status), changes.map(() => 'applied'))
  const last = results.at(-1)
  assert.ok(last?.status === 'applied')
  return last.record
}

for (const collection of ['teams', 'projects']) {
  async function begin(lead?: string) {
    const account = newId('acct')
    await apply(account, person('first'), person('second'))
    if (lead) await apply(account, write('put', collection, 'one', record(lead), 0))
    return account
  }

  async function check(account: AccountId, expected: Data, ...changes: Mutation[]) {
    const reply = await apply(account, ...changes)
    const saved = await ws.get(account, collection, 'one')
    assert.deepEqual(reply, saved)
    assert.deepEqual(saved?.data, expected)
  }

  test(`${collection}: someone who comes back can lead again in the same request`, async () => {
    const account = await begin('first')
    await apply(account, leave())
    await check(account, record('first'), person('first', 2), write('patch', collection, 'one', { lead: 'first' }))
  })

  test(`${collection}: someone who came back can lead again in a later request`, async () => {
    const account = await begin('first')
    await apply(account, leave())
    await apply(account, person('first', 2))
    await check(account, record('first'), write('put', collection, 'one', record('first')))
  })

  test(`${collection}: a page can repeat the current lead and then clear it`, async () => {
    const account = await begin('second')
    await check(account, record('second', 'Two'), write('patch', collection, 'one', { lead: 'second', name: 'Two' }))
    await check(account, record(null, 'Two'), write('patch', collection, 'one', { lead: null }))
  })
}
