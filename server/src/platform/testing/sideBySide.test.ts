import assert from 'node:assert/strict'
import { test } from 'node:test'
import { testPlatform } from './index.ts'

test('a transaction asked while it still answers fails the test and names the second query', async () => {
  const platform = await testPlatform()
  const { db } = platform
  const answers = await db.tx(tx => Promise.all([tx.query('select 1 as first'), tx.query('select 2 as second')]))
  assert.deepEqual(answers.map(({ rows }) => rows), [[{ first: 1 }], [{ second: 2 }]], 'both still get their answer')
  const left: Promise<unknown>[] = []
  await db.tx(async tx => void left.push(tx.query('select 3 as third')))
  await Promise.all(left)

  assert.deepEqual(platform.sideBySide, [
    'select 2 as second started during select 1 as first',
    'the end of the transaction started during select 3 as third',
  ])
  await assert.rejects(platform.close(), /^Error: A transaction was asked while it still answered\.[^\n]*\nselect 2 as second started during select 1 as first\nthe end of the transaction started during select 3 as third$/)
})

test('a transaction asked one query at a time, beside others, fails nothing', async () => {
  const platform = await testPlatform()
  const { db } = platform
  const inTurn = () => db.tx(async tx => {
    await tx.query('select 1')
    await assert.rejects(tx.query('select nothing_like_this'))
  })
  await Promise.all([assert.rejects(inTurn()), assert.rejects(inTurn()), db.query('select 2'), db.query('select 3')])

  assert.deepEqual(platform.sideBySide, [])
  await platform.close()
})
