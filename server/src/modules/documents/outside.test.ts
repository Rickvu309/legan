import assert from 'node:assert/strict'
import { test } from 'node:test'
import { newId, type Row } from '../../platform/index.ts'
import { testSignIn } from '../identity/index.ts'
import { judgeOf } from './outside.ts'
import { setup } from './testing/documents.ts'
import { contentHash } from './versions.ts'

const report = (id: string, text = 'Original') => ({ body: [{ type: 'p' as const, id, text }] })

async function reference() {
  const s = await setup()
  const { db, clock } = s.platform
  const { accountId } = await testSignIn(s.app, s.platform)
  const file = await s.files.put(accountId, { name: 'memo.md', source: 'export', body: new TextEncoder().encode('Original\n') })
  const add = async (ids: string[], block: string) => {
    const content = report(block)
    await db.query(
      `insert into documents_versions(account_id, document_id, n, kind, reason, title, content, bytes, opened_at, at, content_sha256)
       select $1, id, 1, 'document', 'saved', id, $3, 100, $5, $5, $4 from unnest($2::text[]) as id`,
      [accountId, ids, JSON.stringify(content), contentHash(content), clock.now()],
    )
  }
  const replace = async (id: string, content: ReturnType<typeof report>) => {
    await db.query('update documents_versions set content = $3, content_sha256 = $4 where account_id = $1 and document_id = $2 and n = 1',
      [accountId, id, JSON.stringify(content), contentHash(content)])
  }
  const judge = async (between?: () => Promise<void>) => {
    let queries = 0
    const observed = {
      ...db,
      async query<R extends Row>(sql: string, params?: readonly unknown[]) {
        const result = await db.query<R>(sql, params)
        if (sql.includes('documents_versions') && ++queries === 1) await between?.()
        return result
      },
    }
    const documents: string[] = []
    const wroteOutside = judgeOf({ db: observed }, s.records, s.files, {
      async wroteOutside(_, runId, options) {
        const held = options?.held
        assert.ok(held)
        const named = await held.named(runId, [{ fileId: file.id, path: 'reference/memo.md' }])
        for (const input of named) {
          assert.ok(input.document)
          documents.push(input.document)
        }
        return false
      },
    })
    await wroteOutside(accountId, newId('run', clock.now().getTime() + 100_000))
    return { documents: documents.toSorted(), queries }
  }
  return { add, replace, judge }
}

test('a reference names the documents whose text it holds', async () => {
  const { add, replace, judge } = await reference()
  await add(['a', 'b'], 'x')
  await add(['c'], 'y')
  const { documents } = await judge(() => replace('a', report('x', 'Changed')))
  assert.deepEqual(documents, ['b', 'c'])
})

test('a reference names documents by the text that was compared, for a full batch', async () => {
  const { add, replace, judge } = await reference()
  await add(['a', 'b'], 'x')
  await add(['c', 'd'], 'y')
  const { documents, queries } = await judge(async () => {
    await replace('a', report('y'))
    await replace('c', report('z', 'Changed'))
  })
  assert.deepEqual(documents, ['a', 'b', 'd'])
  assert.equal(queries, 3)
})

test('two version queries name 200 documents with equal content', async () => {
  const { add, judge } = await reference()
  const ids = Array.from({ length: 200 }, (_, i) => String(i)).toSorted()
  await add(ids, 'x')
  const { documents, queries } = await judge()
  assert.deepEqual(documents, ids)
  assert.equal(queries, 2)
})
