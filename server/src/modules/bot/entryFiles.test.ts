import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Tx } from '../../platform/index.ts'
import { testSignIn } from '../identity/index.ts'
import { entryFiles } from './entryFiles.ts'
import { chat } from './testing/chat.ts'

const unexpected = async (): Promise<never> => assert.fail('entry ownership and listing must be checked first')

test('a file in an answer follows the reader’s access to its issue', async t => {
  const { handle, db, accountId, platform, app, files, records } = await chat(t)
  const other = await testSignIn(app, platform, 'other@example.invalid')
  const reader = { workspace: accountId, person: accountId }
  const file = await files.put(accountId, { name: 'plan.txt', body: Buffer.from('Plan'), source: 'upload' })
  const [issue] = await records.mutate(accountId, 'browser', [{
    mutationId: 'issue', collection: 'issues', id: 'i', op: 'put', data: { title: 'Plan', team: null, status: 'todo', priority: 'none', assignee: null, creator: null, labels: [] },
  }])
  assert.equal(issue?.status, 'applied')
  const send = (key: string, itemId: string | null, sent = false) => handle.record(db, accountId, {
    key, channel: 'app', kind: 'message', text: 'Plan', itemId, at: platform.clock.now(),
    ...(sent ? { author: 'person', origin: 'own' } as const : { author: 'legan', origin: 'legan' } as const),
    content: { files: [{ name: file.name, fileId: file.id }] },
  })
  const answer = await send('answer', 'i')
  const sent = await send('sent', 'i', true)
  const free = await send('free', null)
  const page = [answer, sent, free]
  const issues = new Set(['i'])
  const readable = new Set<string>([file.id])
  const entries = new Set(page)
  const proof = { reader, issues, files: readable, entries }
  await db.tx(async tx => {
    let calls = 0
    const verify = async (conn: Tx, who: typeof reader, asked: { issues: readonly string[], files: readonly string[] }) => {
      calls++
      assert.equal(conn, tx)
      assert.deepEqual(who, reader)
      assert.deepEqual(asked.issues, ['i'])
      assert.deepEqual(asked.files, [file.id])
      return proof
    }
    const check = async (open: boolean) => {
      const allowed = await entryFiles(tx, reader, page, verify)
      assert.equal(allowed.get(answer)?.has(file.id) ?? false, open)
      assert.equal(allowed.get(sent)?.has(file.id), true)
      assert.equal(allowed.get(free)?.has(file.id), true)
    }
    await check(true)
    assert.equal(calls, 1)
    issues.clear()
    await check(false)
    assert.equal((await entryFiles(tx, reader, [answer], verify, file.id)).size, 0)
    assert.ok(await records.get(accountId, 'issues', 'i', { tx }))
    issues.add('i')
    await check(true)
    const stranger = { ...reader, person: other.accountId }
    assert.equal((await entryFiles(tx, stranger, page, unexpected)).size, 0)
    assert.equal((await entryFiles(tx, reader, page, unexpected, 'missing')).size, 0)
    assert.equal((await entryFiles(tx, reader, page, async () => null)).size, 0)
    assert.equal((await entryFiles(tx, reader, page, async () => ({ ...proof, reader: stranger }))).size, 0)
    assert.equal((await entryFiles(tx, { ...reader, workspace: other.accountId }, page, async () => proof)).size, 0)
    entries.delete(answer)
    await check(false)
    readable.clear()
    assert.equal((await entryFiles(tx, reader, page, verify)).size, 0)
  })
})
