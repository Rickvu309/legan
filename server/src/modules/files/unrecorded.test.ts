import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, promises, readFileSync, readdirSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync, type PathLike } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { after, test, type TestContext } from 'node:test'
import { diskFileStore, newId, type AccountId, type FileId } from '../../platform/index.ts'
import { testApp } from '../../platform/testing/index.ts'
import { identity } from '../identity/index.ts'
import { workspace } from '../workspace/index.ts'
import { files, type FilesHandle } from './index.ts'
import { PARTIAL_IDLE_MS } from './partials.ts'
import { countUnrecorded } from './unrecorded.ts'

const { syncBuiltinESMExports } = process.getBuiltinModule('node:module')
const { platform } = await testApp([identity, workspace, files])
const folders: string[] = []
after(async () => {
  await platform.close()
  for (const folder of folders) rmSync(folder, { recursive: true, force: true })
})

const DAY = 24 * 60 * 60
const EMPTY = {
  youngFiles: 0, youngBytes: 0, youngOldestSeconds: 0, oldFiles: 0, oldBytes: 0, oldOldestSeconds: 0,
  unfinishedFiles: 0, rawMailFiles: 0, unknownNames: 0, lookedAt: 0, errors: 0, complete: true,
}

type Ask = (sql: string, params?: readonly unknown[]) => Promise<unknown>

function world(around: (ask: () => Promise<unknown>, sql: string, params: readonly unknown[]) => Promise<unknown> = ask => ask()) {
  const filesDir = mkdtempSync(join(tmpdir(), 'legan-unrecorded-'))
  folders.push(filesDir)
  const lines: Record<string, unknown>[] = []
  const asked: unknown[][] = []
  const stop = new AbortController()
  const query: Ask = (sql, params = []) => {
    if (sql.includes('unnest($1::text[], $2::text[])')) asked.push(params[1] as unknown[])
    return around(() => platform.db.query(sql, params), sql, params)
  }
  const own = {
    ...platform,
    config: { ...platform.config, filesDir },
    db: { ...platform.db, query: query as typeof platform.db.query },
    log: { ...platform.log, info: (event: string, fields: object = {}) => void (event === 'files.unrecorded_counted' && lines.push({ ...fields })) },
    shutdown: stop.signal,
  }
  const store = (path: string, bytes = 'text', ageSeconds = 0) => {
    const full = join(filesDir, path)
    mkdirSync(dirname(full), { recursive: true })
    writeFileSync(full, bytes)
    const at = new Date(platform.clock.now().getTime() - ageSeconds * 1000)
    utimesSync(full, at, at)
    return full
  }
  const line = () => {
    const { tookMs, ...rest } = lines.at(-1) ?? {}
    assert.equal(typeof tookMs, 'number')
    return rest
  }
  return { own, filesDir, lines, asked, stop, store, line, count: () => countUnrecorded(own) }
}

async function record(account: AccountId, id: FileId) {
  await platform.db.query(
    `insert into files_files (id, account_id, name, kind, content_type, size, sha256, source, created_at) values ($1, $2, 'plan.txt', 'text', 'text/plain', 4, 'x', 'upload', now())`,
    [id, account],
  )
}

function start(own: typeof platform) {
  const jobs = new Map<number, () => unknown>()
  const watched = { ...own, every: (ms: number, job: () => unknown) => void jobs.set(ms, job) }
  const identityHandle = identity.start(watched, () => {
    throw new Error('identity uses no module')
  })
  const handle: FilesHandle = files.start(watched, (() => identityHandle) as Parameters<typeof files.start>[1])
  return { handle, tick: () => jobs.get(PARTIAL_IDLE_MS)?.() }
}

function replaced(t: TestContext, calls: Partial<typeof promises>) {
  const real = { lstat: promises.lstat, opendir: promises.opendir }
  t.after(() => {
    Object.assign(promises, real)
    syncBuiltinESMExports()
  })
  Object.assign(promises, calls)
  syncBuiltinESMExports()
  return real
}

function contentsOf(root: string) {
  return readdirSync(root, { recursive: true, withFileTypes: true })
    .map(entry => join(entry.parentPath, entry.name))
    .toSorted()
    .map(path => [path, statSync(path).mtimeMs, statSync(path).isFile() ? readFileSync(path, 'utf8') : null])
}

function everyKind(w: ReturnType<typeof world>) {
  const account = newId('acct')
  const known = newId('file')
  w.store(`${account}/${known}`, 'known', 30 * DAY)
  w.store(`${account}/${newId('file')}`, 'one', 60)
  w.store(`${account}/${newId('file')}`, 'four', 7 * DAY - 1)
  w.store(`${newId('acct')}/${newId('file')}`, 'seven', 7 * DAY)
  w.store(`${newId('acct')}/${known}`, 'another account', 9 * DAY)
  w.store(`${account}/${newId('file')}.partial-41-1766300000000`)
  w.store(`channels/email/${'a'.repeat(64)}.eml.partial-41-1766300000000`)
  w.store(`channels/email/${'b'.repeat(64)}.eml`)
  w.store('notes.txt')
  w.store(`channels/email/${newId('file')}`)
  w.store(`${account}/more/${newId('file')}`)
  const outside = world()
  outside.store(newId('file'), 'outside', 30 * DAY)
  symlinkSync(join(outside.filesDir, readdirSync(outside.filesDir)[0] ?? ''), join(w.filesDir, account, newId('file')))
  symlinkSync(outside.filesDir, join(w.filesDir, newId('acct')))
  return record(account, known)
}

test('the count says how many stored files of each kind have no record', async () => {
  const w = world()
  await everyKind(w)
  await w.count()
  assert.equal(w.lines.length, 1)
  assert.deepEqual(w.line(), {
    ...EMPTY,
    youngFiles: 2, youngBytes: 7, youngOldestSeconds: 7 * DAY - 1,
    oldFiles: 2, oldBytes: 20, oldOldestSeconds: 9 * DAY,
    unfinishedFiles: 2, rawMailFiles: 1, unknownNames: 5, lookedAt: 13,
  })
})

test('the line holds only numbers and true or false', async () => {
  const w = world()
  await everyKind(w)
  await w.count()
  assert.deepEqual([...new Set(Object.values(w.lines[0] ?? {}).map(value => typeof value))].toSorted(), ['boolean', 'number'])
})

test('the files folder is the same before and after a count', async () => {
  const w = world()
  await everyKind(w)
  const before = contentsOf(w.filesDir)
  await w.count()
  assert.ok(before.length > 10)
  assert.deepEqual(contentsOf(w.filesDir), before)
})

test('a file saved while the count runs is never counted as older than seven days', async () => {
  const reached = Promise.withResolvers<void>()
  const go = Promise.withResolvers<void>()
  const w = world(async (ask, sql) => {
    if (sql.includes('insert into files_files')) {
      reached.resolve()
      await go.promise
    }
    return ask()
  })
  const account = newId('acct')
  const saving = start({ ...w.own, files: diskFileStore(w.filesDir) }).handle.put(account, { name: 'plan.txt', body: Buffer.from('plan'), source: 'upload' })
  await reached.promise
  await w.count()
  assert.deepEqual([w.line()['youngFiles'], w.line()['oldFiles'], w.line()['complete']], [1, 0, true])
  go.resolve()
  await saving
  await w.count()
  assert.deepEqual(w.line(), { ...EMPTY, lookedAt: 1 })
})

test('the count asks for 500 files at a time and looks at no more than eight at once', async t => {
  const w = world()
  const account = newId('acct')
  for (let i = 0; i < 1001; i++) w.store(`${account}/${newId('file')}`)
  let now = 0
  let most = 0
  const real = replaced(t, {
    lstat: (async (path: PathLike) => {
      most = Math.max(most, ++now)
      return real.lstat(path).finally(() => now--)
    }) as typeof promises.lstat,
  })
  await w.count()
  assert.deepEqual(w.asked.map(ids => ids.length), [500, 500, 1])
  assert.equal(most, 8)
  assert.equal(w.line()['youngFiles'], 1001)
})

test('a shutdown ends the count without another question to the database and without a line', async () => {
  for (const during of ['question', 'pause']) {
    const w: ReturnType<typeof world> = world(async ask => {
      const answer = await ask()
      if (during === 'question') w.stop.abort()
      else setTimeout(() => w.stop.abort(), 5)
      return answer
    })
    const account = newId('acct')
    for (let i = 0; i < 1001; i++) {
      const id = newId('file')
      w.store(`${account}/${id}`)
      if (during === 'pause') await record(account, id)
    }
    await w.count()
    assert.equal(w.asked.length, 1)
    assert.deepEqual(w.lines, [])
  }
})

test('a folder that cannot be read is counted as an error and the rest is still counted', async t => {
  const w = world()
  const closed = newId('acct')
  w.store(`${closed}/${newId('file')}`)
  w.store(`${newId('acct')}/${newId('file')}`)
  w.store(`${newId('acct')}/${newId('file')}`)
  const real = replaced(t, {
    opendir: (async (path: PathLike) => {
      if (String(path).endsWith(closed)) throw Object.assign(new Error('closed'), { code: 'EACCES' })
      return real.opendir(String(path))
    }) as typeof promises.opendir,
  })
  await w.count()
  assert.deepEqual([w.line()['youngFiles'], w.line()['errors'], w.line()['complete']], [2, 1, false])
})

test('a count the database does not answer ends there and is not complete', async () => {
  const w = world(async () => Promise.reject(new Error('no answer')))
  const account = newId('acct')
  for (let i = 0; i < 1001; i++) w.store(`${account}/${newId('file')}`)
  await w.count()
  assert.equal(w.asked.length, 1)
  assert.deepEqual(w.line(), { ...EMPTY, lookedAt: 500, errors: 1, complete: false })
})

test('a missing files folder counts as nothing', async () => {
  const w = world()
  rmSync(w.filesDir, { recursive: true })
  await w.count()
  assert.deepEqual(w.line(), EMPTY)
})

test('the first count comes an hour after the start and the next one 24 hours later', async () => {
  const w = world()
  const { tick } = start(w.own)
  assert.equal(w.lines.length, 0)
  await tick()
  assert.equal(w.lines.length, 1)
  for (let i = 0; i < 23; i++) await tick()
  assert.equal(w.lines.length, 1)
  await tick()
  assert.equal(w.lines.length, 2)
})

test('one count runs at a time', async () => {
  const go = Promise.withResolvers<void>()
  const w = world(async ask => {
    await go.promise
    return ask()
  })
  w.store(`${newId('acct')}/${newId('file')}`)
  const { tick } = start(w.own)
  const first = tick()
  for (let i = 0; i < 24; i++) await tick()
  go.resolve()
  await first
  assert.equal(w.lines.length, 1)
})

test('with S3 chosen there is no count', async () => {
  const w = world()
  const { tick } = start({ ...w.own, config: { ...w.own.config, s3: {} as NonNullable<typeof w.own.config.s3> } })
  await tick()
  assert.deepEqual(w.lines, [])
})
