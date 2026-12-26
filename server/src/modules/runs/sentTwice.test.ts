import assert from 'node:assert/strict'
import { AsyncLocalStorage } from 'node:async_hooks'
import { createHash } from 'node:crypto'
import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { buffer } from 'node:stream/consumers'
import { test } from 'node:test'
import type { AccountId, FileId } from '../../platform/index.ts'
import { testSignIn } from '../identity/index.ts'
import type { RunSpec } from '../machines/index.ts'
import { claimedRun, setup } from './testing/setup.ts'

const sha = (text: string | Buffer) => createHash('sha256').update(text).digest('hex')

type Sent = { path?: string; hint?: string; draft?: boolean; by?: { token: string; spec: RunSpec } }

async function runner() {
  const s = await setup()
  const { accountId, token, spec } = await claimedRun(s)
  const own = { token, spec }
  const { files } = s.platform
  const calls = new AsyncLocalStorage<string[]>()
  const removed: string[] = []
  const [put, remove] = [files.put.bind(files), files.remove.bind(files)]
  const once: { beforePut: (() => Promise<unknown>) | null; mayGo: string | null } = { beforePut: null, mayGo: null }
  files.put = async (key, body) => {
    calls.getStore()?.push(key)
    const before = once.beforePut
    once.beforePut = null
    await before?.()
    return put(key, body)
  }
  files.remove = key => {
    if (key === once.mayGo) once.mayGo = null
    else assert.deepEqual(calls.getStore(), [key], 'a call removes only what it wrote itself')
    removed.push(key)
    return remove(key)
  }
  const post = async (text: string, { path = 'report.md', hint, draft = false, by = own }: Sent = {}) => {
    const form = new FormData()
    form.set('leaseToken', by.spec.leaseToken)
    form.set('path', path)
    if (hint) form.set('sha256', hint)
    if (draft) form.set('draft', '1')
    form.set('file', new Blob([text]), path)
    const res = await calls.run([], () => s.app.request(`/api/runner/runs/${by.spec.id}/artifacts`, { method: 'POST', headers: { authorization: `Bearer ${by.token}` }, body: form }))
    return { status: res.status, body: (await res.json()) as { fileId: string; sha256: string } }
  }
  const send = async (text: string, sent?: Sent) => {
    const { status, body } = await post(text, sent)
    assert.equal(status, 200)
    return body
  }
  const { query } = s.platform.db
  const kept = async (account: AccountId = accountId) => {
    const ids = readdirSync(join(s.platform.config.filesDir, account)).toSorted() as FileId[]
    for (const id of ids) {
      const opened = await s.files.open(account, id)
      assert.ok(opened, 'each stored copy has its record')
      assert.deepEqual([opened.meta.source, opened.meta.sha256], ['run', sha(await buffer(opened.stream))])
    }
    return ids
  }
  const listed = async () => (await query.call(s.platform.db, 'select path, sha256, file_id from runs_artifacts where run_id = $1 order by created_at, sha256', [spec.id])).rows
  const draft = async () => (await query.call(s.platform.db, 'select draft from runs_runs where id = $1', [spec.id])).rows[0]?.['draft']
  const failNext = (part: string) => {
    let failed = false
    s.platform.db.query = ((sql: string, params?: unknown[]) => {
      if (!failed && sql.includes(part)) {
        failed = true
        return Promise.reject(new Error('The connection was cut.'))
      }
      return query.call(s.platform.db, sql, params)
    }) as typeof query
    return () => void (s.platform.db.query = query)
  }
  return { ...s, accountId, token, spec, post, send, kept, listed, draft, removed, once, failNext }
}

test('a result file sent again after its answer was lost is stored once, with the same answer', async () => {
  const s = await runner()
  const first = await s.send('The report')
  for (const hint of [undefined, sha('The report'), sha('something else')]) assert.deepEqual(await s.send('The report', { ...(hint && { hint }) }), first)
  assert.deepEqual(await s.kept(), [first.fileId])
  assert.deepEqual(await s.listed(), [{ path: 'report.md', sha256: sha('The report'), file_id: first.fileId }])
})

for (const hint of [undefined, sha('The report')]) {
  test(`a result file cut off between its save and its entry is stored once when it is sent again, ${hint ? 'with' : 'without'} a hash from the runner`, async () => {
    const s = await runner()
    const mend = s.failNext('insert into runs_artifacts')
    assert.equal((await s.post('The report', { ...(hint && { hint }) })).status, 500)
    mend()
    const [saved] = await s.kept()
    assert.deepEqual(await s.listed(), [])
    assert.deepEqual(await s.send('The report', { ...(hint && { hint }) }), { fileId: saved, sha256: sha('The report') })
    assert.deepEqual(await s.kept(), [saved])
  })
}

test('a file whose entry was not written goes when its job is gone, and the same file of another job stays', async () => {
  const s = await runner()
  await s.start(s.accountId)
  const [other] = await s.claim(s.token, [s.spec.id])
  assert.ok(other)
  const theirs = await s.send('The report', { by: { token: s.token, spec: other } })
  const mend = s.failNext('insert into runs_artifacts')
  assert.equal((await s.post('The report')).status, 500)
  mend()
  const earlier = (await s.kept()).find(id => id !== theirs.fileId)
  assert.ok(earlier)
  const key = `${s.accountId}/${earlier}`
  s.once.mayGo = key
  s.once.beforePut = () => s.platform.db.query('delete from runs_runs where id = $1', [s.spec.id])
  assert.equal((await s.post('The report')).status, 404)
  assert.deepEqual([s.once.mayGo, s.removed.filter(gone => gone === key).length], [null, 1])
  assert.equal(await s.files.meta(s.accountId, earlier), null)
  assert.deepEqual(await s.kept(), [theirs.fileId])
})

test('the same path with other bytes is a new version, and the same bytes at another path are another file', async () => {
  const s = await runner()
  const one = await s.send('Version one')
  const two = await s.send('Version two')
  const other = await s.send('Version one', { path: 'copy.md' })
  assert.equal(new Set([one.fileId, two.fileId, other.fileId]).size, 3)
  assert.deepEqual(await s.send('Version one'), one)
  assert.deepEqual(await s.kept(), [one.fileId, two.fileId, other.fileId].toSorted())
  assert.equal((await s.listed()).length, 3)
})

test('the same file of another job and of another workspace is stored for each of them, and nothing is removed', async () => {
  const s = await runner()
  const first = await s.send('The report')
  await s.start(s.accountId)
  const [next] = await s.claim(s.token, [s.spec.id])
  assert.ok(next)
  const second = await s.send('The report', { by: { token: s.token, spec: next } })
  const elsewhere = await claimedRun(s)
  const third = await s.send('The report', { by: elsewhere })
  assert.deepEqual(await s.kept(), [first.fileId, second.fileId].toSorted())
  assert.deepEqual(await s.kept(elsewhere.accountId), [third.fileId])
  assert.deepEqual(s.removed, [])
})

for (const hinted of [false, true]) {
  test(`a file changed and changed back is the current one again, ${hinted ? 'with' : 'without'} a hash from the runner`, async () => {
    const s = await runner()
    const save = (text: string, draft = false) => s.send(text, { draft, ...(hinted && { hint: sha(text) }) })
    const one = await save('One', true)
    const two = await save('Two', true)
    assert.deepEqual(await s.draft(), { fileId: two.fileId, path: 'report.md' })
    assert.deepEqual(await save('One', true), one)
    assert.deepEqual(await s.draft(), { fileId: one.fileId, path: 'report.md' })
    await save('Two')
    const last = await save('One')
    assert.equal((await s.report(s.token, s.spec.id, s.spec.leaseToken, [{ seq: 1, type: 'done', text: 'Done.', files: [last.fileId] }])).status, 200)
    const [shown, ...more] = (await s.runs.get(s.accountId, s.spec.id))?.files ?? []
    assert.deepEqual([shown, more], [{ fileId: one.fileId, path: 'report.md' }, []])
    assert.equal((await buffer((await s.files.open(s.accountId, shown!.fileId))!.stream)).toString(), 'One')
    assert.deepEqual(await s.kept(), [one.fileId, two.fileId].toSorted())
  })
}

test('a draft and a final file with the same bytes share one copy, and with other bytes each keeps its own', async () => {
  const s = await runner()
  const draft = await s.send('Half', { draft: true })
  assert.deepEqual(await s.draft(), { fileId: draft.fileId, path: 'report.md' })
  const final = await s.send('Whole')
  assert.deepEqual(await s.draft(), { fileId: draft.fileId, path: 'report.md' })
  assert.deepEqual(await s.send('Half'), draft)
  assert.deepEqual(await s.send('Whole', { draft: true }), final)
  assert.deepEqual(await s.draft(), { fileId: final.fileId, path: 'report.md' })
  assert.deepEqual(await s.kept(), [draft.fileId, final.fileId].toSorted())
})

test('equal files sent at the same moment end as one copy, and all get the same answer', async () => {
  const s = await runner()
  for (let round = 0; round < 10; round++) {
    const text = `Round ${round}`
    const answers = await Promise.all([undefined, sha(text), undefined, sha(text)].map(hint => s.send(text, { ...(hint && { hint }) })))
    assert.equal(new Set(answers.map(answer => answer.fileId)).size, 1)
    const kept = await s.kept()
    assert.deepEqual([kept.length, kept.includes(answers[0]!.fileId as FileId)], [round + 1, true])
  }
  assert.equal((await s.listed()).length, 10)
  assert.ok(s.removed.length > 0, 'no two of the equal files met')
})

test('an upload under the key of a result file stays a file of its own, and the job lists the words of the runner', async () => {
  const s = await runner()
  const { accountId, cookie } = await testSignIn(s.app, s.platform)
  const { token } = await s.pair(accountId)
  await s.start(accountId)
  const [spec] = await s.claim(token)
  assert.ok(spec)
  const idempotencyKey = `runs:artifact:${spec.id}:${sha('report.md')}:${sha('The report')}`
  const upload = async () => {
    const form = new FormData()
    form.set('file', new Blob(['Other words']), 'mine.md')
    const res = await s.app.request('/api/files', { method: 'POST', headers: { origin: s.platform.config.siteOrigin, cookie, 'idempotency-key': idempotencyKey }, body: form })
    assert.equal(res.status, 201)
    return ((await res.json()) as { id: FileId }).id
  }
  const words = async (id: FileId) => (await buffer((await s.files.open(accountId, id))!.stream)).toString()
  const mine = await upload()
  assert.equal(await upload(), mine)
  const sent = await s.send('The report', { by: { token, spec } })
  assert.equal(sent.sha256, sha('The report'))
  assert.notEqual(sent.fileId, mine)
  assert.equal((await s.files.put(accountId, { name: 'report.md', body: Buffer.from('The report'), source: 'run', idempotencyKey })).id, sent.fileId, 'the upload named the key of the result file')
  assert.equal((await s.report(token, spec.id, spec.leaseToken, [{ seq: 1, type: 'done', text: 'Done.', files: [sent.fileId] }])).status, 200)
  assert.deepEqual((await s.runs.get(accountId, spec.id))?.files, [{ fileId: sent.fileId, path: 'report.md' }])
  assert.deepEqual([await words(sent.fileId as FileId), await words(mine)], ['The report', 'Other words'])
  assert.deepEqual(readdirSync(join(s.platform.config.filesDir, accountId)).toSorted(), [mine, sent.fileId].toSorted())
})
