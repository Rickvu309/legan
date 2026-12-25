import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { buffer } from 'node:stream/consumers'
import { test } from 'node:test'
import type { AccountId, FileId } from '../../platform/index.ts'
import { claimedRun, setup, type Setup } from './testing/setup.ts'

const sha = (text: string) => createHash('sha256').update(text).digest('hex')

type Computer = Pick<Awaited<ReturnType<typeof claimedRun>>, 'accountId' | 'token' | 'spec'>

async function send(s: Setup, { token, spec }: Computer, text: string, { hash = sha(text), path = 'report.md' }: { hash?: string | null; path?: string } = {}) {
  const form = new FormData()
  form.set('leaseToken', spec.leaseToken)
  form.set('path', path)
  if (hash !== null) form.set('sha256', hash)
  form.set('file', new Blob([text]), path)
  const res = await s.app.request(`/api/runner/runs/${spec.id}/artifacts`, { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: form })
  return { status: res.status, ...((await res.json()) as { fileId: FileId; sha256: string }) }
}

async function storedFiles(s: Setup, accountId: AccountId): Promise<FileId[]> {
  const onDisk = await readdir(join(s.platform.config.filesDir, accountId))
  return (await s.files.origins(accountId, onDisk as FileId[])).map(({ id }) => id)
}

async function textOf(s: Setup, accountId: AccountId, fileId: FileId) {
  const opened = await s.files.open(accountId, fileId)
  return opened && (await buffer(opened.stream)).toString()
}

function cutWrite(s: Setup, at: number, saved: boolean) {
  const { db } = s.platform
  const { query } = db
  let seen = 0
  db.query = (async (sql: string, params?: unknown[]) => {
    if (!/^\s*(insert|update)\b/i.test(sql) || ++seen !== at) return query(sql, params)
    if (saved) await query(sql, params)
    throw new Error('The answer got lost.')
  }) as typeof query
  return () => {
    db.query = query
    return seen
  }
}

test('a result file whose answer got lost at any step is stored once, and its text is there without a wait', async () => {
  const s = await setup()
  for (const hash of [undefined, null]) for (const saved of [true, false]) for (const at of [1, 2, 3]) {
    const run = await claimedRun(s)
    const what = `write ${at} ${saved ? 'saved' : 'not saved'}, ${hash === null ? 'without' : 'with'} a hash`
    const mend = cutWrite(s, at, saved)
    assert.equal((await send(s, run, 'the report', { hash })).status, 500, what)
    assert.equal(mend(), at, what)
    const startedAt = performance.now()
    const again = await send(s, run, 'the report', { hash })
    assert.equal(again.status, 200, what)
    assert.equal((await s.files.meta(run.accountId, again.fileId))?.text.status, 'ok', what)
    assert.ok(performance.now() - startedAt < 10_000, what)
    assert.deepEqual(await storedFiles(s, run.accountId), [again.fileId], what)
    assert.equal(await textOf(s, run.accountId, again.fileId), 'the report', what)
  }
})

test('other words under the same path are a new version, and the hash a computer names never brings back other words', async () => {
  const s = await setup()
  const run = await claimedRun(s)
  const first = await send(s, run, 'first')
  const second = await send(s, run, 'second')
  assert.notEqual(second.fileId, first.fileId)
  assert.equal((await storedFiles(s, run.accountId)).length, 2)

  const changed = await send(s, run, 'changed after it was hashed', { hash: sha('as it was hashed') })
  assert.equal(changed.sha256, sha('changed after it was hashed'))
  const right = await send(s, run, 'as it was hashed')
  assert.equal(await textOf(s, run.accountId, right.fileId), 'as it was hashed')
  assert.equal((await send(s, run, 'first', { hash: null })).fileId, first.fileId)
  assert.equal((await storedFiles(s, run.accountId)).length, 4)
})

test('a result file that was deleted is stored anew when the computer sends it again', async () => {
  const s = await setup()
  for (const hash of [undefined, null]) {
    const run = await claimedRun(s)
    const first = await send(s, run, 'the report', { hash })
    await s.files.remove(run.accountId, first.fileId)
    const again = await send(s, run, 'the report', { hash })
    assert.notEqual(again.fileId, first.fileId)
    assert.equal(await textOf(s, run.accountId, again.fileId), 'the report')
    assert.equal((await send(s, run, 'the report', { hash })).fileId, again.fileId)
    assert.equal((await storedFiles(s, run.accountId)).length, 1)
    const done = await s.report(run.token, run.spec.id, run.spec.leaseToken, [{ seq: 1, type: 'done', text: 'Ready.', files: [again.fileId] }])
    assert.equal(done.status, 200)
    assert.deepEqual((await s.runs.get(run.accountId, run.spec.id))?.files.map(file => file.fileId), [again.fileId])
  }
})

test('the same file from another run or another account is a copy of its own', async () => {
  const s = await setup()
  const mine = await claimedRun(s)
  const theirs = await claimedRun(s)
  await s.start(mine.accountId)
  const [spec] = await s.claim(mine.token, [mine.spec.id])
  assert.ok(spec)
  const other: Computer = { ...mine, spec }
  const [first, second, third] = [await send(s, mine, 'same'), await send(s, other, 'same'), await send(s, theirs, 'same')]
  assert.equal(new Set([first.fileId, second.fileId, third.fileId]).size, 3)
  await s.files.remove(mine.accountId, first.fileId)
  assert.equal(await textOf(s, mine.accountId, second.fileId), 'same')
  assert.equal(await textOf(s, theirs.accountId, third.fileId), 'same')
})

test('two sends at the same moment end as one stored file with one text', async () => {
  const s = await setup()
  const run = await claimedRun(s)
  const sent = await Promise.all(Array.from({ length: 6 }, (_, i) => send(s, run, 'the report', { hash: i % 2 ? null : undefined })))
  const [one] = sent
  assert.ok(one)
  assert.deepEqual(sent.map(({ status, fileId }) => [status, fileId]), sent.map(() => [200, one.fileId]))
  assert.deepEqual(await storedFiles(s, run.accountId), [one.fileId])
  assert.equal((await s.files.meta(run.accountId, one.fileId))?.text.status, 'ok')
  assert.equal(await textOf(s, run.accountId, one.fileId), 'the report')
  assert.deepEqual((await s.files.text(run.accountId, one.fileId))?.lines.map(line => line.text), ['the report'])
})

async function savedEarlier(s: Setup) {
  const run = await claimedRun(s)
  const first = await s.files.put(run.accountId, { name: 'report.md', body: Buffer.from('the report'), source: 'run', outside: true })
  await s.platform.db.query('insert into runs_artifacts (run_id, path, sha256, file_id, created_at) values ($1, $2, $3, $4, $5)', [run.spec.id, 'report.md', first.sha256, first.id, s.platform.clock.now()])
  const onDisk = () => readdir(join(s.platform.config.filesDir, run.accountId))
  return { run, first, onDisk }
}

test('a file that an earlier server saved without a key stays the one the run lists, and the bytes just sent go', async () => {
  const s = await setup()
  const { run, first, onDisk } = await savedEarlier(s)
  assert.equal((await send(s, run, 'the report', { hash: null })).fileId, first.id)
  assert.deepEqual(await onDisk(), [first.id])
  assert.equal(await textOf(s, run.accountId, first.id), 'the report')

  const other = await send(s, run, 'other words', { hash: null })
  const elsewhere = await send(s, run, 'the report', { hash: null, path: 'copy.md' })
  assert.deepEqual((await onDisk()).toSorted(), [first.id, other.fileId, elsewhere.fileId].toSorted())
  assert.deepEqual([await textOf(s, run.accountId, first.id), await textOf(s, run.accountId, other.fileId)], ['the report', 'other words'])
})

test('a send that finds the listed file removes no copy but its own, also one a lost send left', async () => {
  const s = await setup()
  const { run, first, onDisk } = await savedEarlier(s)
  const left = await s.files.put(run.accountId, { name: 'report.md', body: Buffer.from('the report'), source: 'run', outside: true })
  assert.equal((await send(s, run, 'the report', { hash: null })).fileId, first.id)
  assert.deepEqual((await onDisk()).toSorted(), [first.id, left.id].toSorted())
})

test('a failure between storing and removing loses nothing the run lists', async () => {
  const s = await setup()
  const { run, first } = await savedEarlier(s)
  const { files, db } = s.platform
  const { remove } = files
  files.remove = async () => {
    files.remove = remove
    throw new Error('The disk does not answer.')
  }
  assert.equal((await send(s, run, 'the report', { hash: null })).status, 500)
  assert.equal(await textOf(s, run.accountId, first.id), 'the report')

  const { query } = db
  db.query = (async (sql: string, params?: unknown[]) => {
    if (!sql.startsWith('select file_id from runs_artifacts')) return query(sql, params)
    db.query = query
    throw new Error('The database does not answer.')
  }) as typeof query
  assert.equal((await send(s, run, 'the report', { hash: null })).status, 500)
  assert.equal(await textOf(s, run.accountId, first.id), 'the report')

  assert.equal((await send(s, run, 'the report', { hash: null })).fileId, first.id)
  assert.deepEqual(await storedFiles(s, run.accountId), [first.id])
})

test('bytes that got no record go when a look-up fails, and stay when nobody knows whether the record was saved', async () => {
  const s = await setup()
  const { db } = s.platform
  const { query } = db
  const failing = (start: string, saved = false) => {
    db.query = (async (sql: string, params?: unknown[]) => {
      if (!sql.trimStart().startsWith(start)) return query(sql, params)
      db.query = query
      if (saved) await query(sql, params)
      throw new Error('The database does not answer.')
    }) as typeof query
  }
  for (const lookUp of ['select file_id from runs_artifacts', 'update ']) {
    const run = await claimedRun(s)
    const onDisk = () => readdir(join(s.platform.config.filesDir, run.accountId))
    failing('insert into runs_artifacts')
    assert.equal((await send(s, run, 'the report', { hash: null })).status, 500)
    const [first] = await onDisk()
    assert.ok(first)
    failing(lookUp)
    assert.equal((await send(s, run, 'the report', { hash: null })).status, 500, lookUp)
    assert.deepEqual(await onDisk(), [first], lookUp)
    assert.equal((await send(s, run, 'the report', { hash: null })).fileId, first, lookUp)
    assert.deepEqual(await onDisk(), [first], lookUp)
  }
  const run = await claimedRun(s)
  failing('insert into', true)
  assert.equal((await send(s, run, 'the report', { hash: null })).status, 500)
  const again = await send(s, run, 'the report', { hash: null })
  assert.equal(await textOf(s, run.accountId, again.fileId), 'the report')
  assert.deepEqual(await storedFiles(s, run.accountId), [again.fileId])
})

const keyOf = (runId: string, path: string, text: string) => `runs:result:${sha(JSON.stringify([runId, path]))}:${sha(text)}`

test('a result whose key another file already has is stored and listed with its own words, and the other file stays as it is', async () => {
  const s = await setup()
  for (const words of ['something else', 'the report']) {
    const run = await claimedRun(s)
    const uploaded = await s.files.put(run.accountId, { name: 'mine.md', body: Buffer.from(words), source: 'upload', idempotencyKey: keyOf(run.spec.id, 'report.md', 'the report') })
    const sent = await send(s, run, 'the report', { hash: null })
    assert.equal(sent.status, 200)
    assert.notEqual(sent.fileId, uploaded.id)
    assert.equal(await textOf(s, run.accountId, sent.fileId), 'the report')
    assert.deepEqual((await s.files.origins(run.accountId, [sent.fileId])).map(({ name, source }) => [name, source]), [['report.md', 'run']])
    assert.equal((await send(s, run, 'the report', { hash: null })).fileId, sent.fileId)
    assert.equal((await storedFiles(s, run.accountId)).length, 2)
    assert.equal(await textOf(s, run.accountId, uploaded.id), words)
    assert.equal((await s.files.meta(run.accountId, uploaded.id))?.outside, false)
    const done = await s.report(run.token, run.spec.id, run.spec.leaseToken, [{ seq: 1, type: 'done', text: 'Ready.', files: [sent.fileId] }])
    assert.equal(done.status, 200)
    assert.deepEqual((await s.runs.get(run.accountId, run.spec.id))?.files.map(file => file.fileId), [sent.fileId])
  }
})

test('a listed file with other words is never the answer for the words just sent', async () => {
  const s = await setup()
  const run = await claimedRun(s)
  const other = await s.files.put(run.accountId, { name: 'report.md', body: Buffer.from('other words'), source: 'run', outside: true })
  await s.platform.db.query('insert into runs_artifacts (run_id, path, sha256, file_id, created_at) values ($1, $2, $3, $4, $5)', [run.spec.id, 'report.md', sha('the report'), other.id, s.platform.clock.now()])
  const sent = await send(s, run, 'the report', { hash: null })
  assert.notEqual(sent.fileId, other.id)
  assert.equal(await textOf(s, run.accountId, sent.fileId), 'the report')
  assert.equal(await textOf(s, run.accountId, other.id), 'other words')
})

test('when the run is gone, a send takes back the file it made and leaves one that was there before', async () => {
  const s = await setup()
  const { db } = s.platform
  const { query } = db
  const beforeListing = (act: (runId: string) => Promise<unknown>) => {
    db.query = (async (sql: string, params: unknown[] = []) => {
      if (!sql.trimStart().startsWith('insert into runs_artifacts')) return query(sql, params)
      db.query = query
      await act(String(params[0]))
      return query(sql, params)
    }) as typeof query
  }
  const removeRun = (runId: string) => query('delete from runs_runs where id = $1', [runId])

  const fresh = await claimedRun(s)
  beforeListing(removeRun)
  assert.equal((await send(s, fresh, 'the report', { hash: null })).status, 404)
  assert.deepEqual(await readdir(join(s.platform.config.filesDir, fresh.accountId)), [])

  const run = await claimedRun(s)
  beforeListing(async () => { throw new Error('The database does not answer.') })
  assert.equal((await send(s, run, 'the report', { hash: null })).status, 500)
  const [first] = await storedFiles(s, run.accountId)
  assert.ok(first)
  beforeListing(removeRun)
  assert.equal((await send(s, run, 'the report', { hash: null })).status, 404)
  assert.deepEqual(await storedFiles(s, run.accountId), [first])
  assert.equal(await textOf(s, run.accountId, first), 'the report')
})
