import assert from 'node:assert/strict'
import { test } from 'node:test'
import { newId } from '../../platform/index.ts'
import { readOnce } from './pressReads.ts'
import { setupPresses } from './testing/presses.ts'

test('a press keeps account computer reads separate from reader queries', async () => {
  const s = await setupPresses()
  const { accountId } = s.person
  const reader = { workspace: accountId, person: newId('acct') }
  await s.inTx(async tx => {
    const calls: string[] = []
    const { records } = readOnce({
      ...s.records,
      get(who, collection, id, options) {
        assert.equal(options?.tx, tx)
        calls.push(who === reader ? 'reader get' : 'account get')
        return s.records.get(who, collection, id, options)
      },
      list(who, collection, options) {
        assert.equal(options?.tx, tx)
        calls.push(who === reader ? 'reader list' : 'account list')
        return s.records.list(who, collection, options)
      },
    }, tx, accountId)
    const computers = await records.list(accountId, 'computers', { tx })
    const first = computers[0]
    assert.ok(first)
    assert.deepEqual(await records.get(accountId, 'computers', first.id, { tx }), first)
    assert.equal(await records.get(reader, 'computers', first.id, { tx }), null)
    assert.deepEqual(await records.list(reader, 'computers', { tx }), [])
    assert.deepEqual(await records.list(accountId, 'computers', { tx }), computers)
    assert.deepEqual(calls, ['account list', 'reader get', 'reader list'])
  })
})
