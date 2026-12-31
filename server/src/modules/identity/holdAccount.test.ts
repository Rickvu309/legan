import assert from 'node:assert/strict'
import { test } from 'node:test'
import { testApp, inThisOrder } from '../../platform/testing/index.ts'
import { identity, testSignIn } from './index.ts'

test('an account is held until the work ends, and one that is erased at that moment is not there', async t => {
  const { app, platform } = await testApp([identity])
  t.after(() => platform.close())
  const { holdAccount } = identity.start(platform, () => { throw new Error('Unexpected dependency') })
  const [{ accountId: stays }, { accountId: goes }] = [await testSignIn(app, platform), await testSignIn(app, platform)]
  const ERASE = 'delete from identity_accounts where id = $1'

  const order: string[] = []
  await inThisOrder(platform, async tx => {
    assert.equal(await holdAccount(tx, stays), true)
    order.push('held')
  }, [async () => {
    await platform.db.query(ERASE, [stays])
    order.push('erased')
  }])
  assert.deepEqual(order, ['held', 'erased'])
  assert.deepEqual(await inThisOrder(platform, tx => tx.query(ERASE, [goes]), [() => platform.db.tx(tx => holdAccount(tx, goes))]), [false])
})
