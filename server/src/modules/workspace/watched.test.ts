import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Tx } from '../../platform/index.ts'
import { testApp } from '../../platform/testing/index.ts'
import { identity, testSignIn } from '../identity/index.ts'
import { workspace } from './index.ts'

test('a transaction finds what it wrote itself, also inside savepoints, and nothing it went back from or another one wrote', async t => {
  const { app, platform } = await testApp([identity, workspace])
  t.after(() => platform.close())
  const people = identity.start(platform, () => { throw new Error() })
  const records = workspace.start(platform, <H extends object>() => people as unknown as H)
  const { accountId } = await testSignIn(app, platform)
  let n = 0
  const write = async (id: string, tx?: Tx) => {
    const [result] = await records.mutate<string>(accountId, 'browser', [{ mutationId: `w-${++n}`, op: 'put', collection: 'issues', id, data: { title: id } }], { ...(tx && { tx }) })
    assert.equal(result?.status, 'applied')
  }
  const hasWritten = (tx: Tx) => records.hasWritten(tx, accountId)
  await platform.db.tx(async tx => {
    assert.equal(await hasWritten(tx), false)
    const { written } = await records.watchWrites(tx, accountId)
    await write('of another')
    assert.deepEqual([await hasWritten(tx), await written()], [false, []])
    await tx.query('savepoint back')
    await write('gone back from', tx)
    assert.equal(await hasWritten(tx), true)
    await tx.query('rollback to savepoint back')
    assert.deepEqual([await hasWritten(tx), await written()], [false, []])
    await tx.query('savepoint one')
    await write('in one', tx)
    await tx.query('savepoint two')
    await write('in two', tx)
    assert.equal(await hasWritten(tx), true)
    await tx.query('release savepoint two')
    await tx.query('release savepoint one')
    assert.equal(await hasWritten(tx), true)
    await write('plain', tx)
    assert.deepEqual((await written()).map(({ id }) => id), ['in one', 'in two', 'plain'])
  })
  assert.equal(await platform.db.tx(hasWritten), false)
})

test('a transaction finds what it wrote in another workspace, and nothing it only locked, went back from or another one wrote there', async t => {
  const { app, platform } = await testApp([identity, workspace])
  t.after(() => platform.close())
  const people = identity.start(platform, () => { throw new Error() })
  const records = workspace.start(platform, <H extends object>() => people as unknown as H)
  const [own, other] = [(await testSignIn(app, platform)).accountId, (await testSignIn(app, platform)).accountId]
  let n = 0
  const write = (to: typeof own, tx?: Tx) => records.mutate<string>(to, 'browser', [{ mutationId: `w-${++n}`, op: 'put', collection: 'issues', id: `one-${n}`, data: { title: 'One' } }], { ...(tx && { tx }) })
  await write(other)
  await platform.db.tx(async tx => {
    const elsewhere = () => records.hasWrittenElsewhere(tx, own)
    await write(own, tx)
    await tx.query('savepoint back')
    await write(other, tx)
    assert.equal(await elsewhere(), true)
    await tx.query('rollback to savepoint back')
    assert.equal(await elsewhere(), false)
    await records.mutate(other, 'server:test', [], { tx })
    assert.equal(await elsewhere(), false)
    await write(other, tx)
    assert.equal(await elsewhere(), true)
  })
})
