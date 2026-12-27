import assert from 'node:assert/strict'
import { test } from 'node:test'
import { bench } from './testing/router.ts'

async function startedWith(title: string) {
  const s = await bench()
  await s.computer('Desk')
  const { status } = await s.post('/api/runs', { sessionId: 'talk', title, message: 'Count the pages' })
  return { status, title: (await s.records.get<string>(s.person.accountId, 'agentSessions', 'talk'))?.data?.['title'] }
}

test('a start with a title over the limit is accepted, and the chat is called by its first 500', async () => {
  assert.deepEqual(await startedWith('a'.repeat(501)), { status: 200, title: 'a'.repeat(500) })
  assert.deepEqual(await startedWith(`${'a'.repeat(499)}😀 and more`), { status: 200, title: 'a'.repeat(499) })
})

test('a start with a title at the limit keeps the whole title', async () => {
  assert.deepEqual(await startedWith('a'.repeat(500)), { status: 200, title: 'a'.repeat(500) })
})
