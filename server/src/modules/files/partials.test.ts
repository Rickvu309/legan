import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, promises, readdirSync, rmSync, utimesSync, writeFileSync, type Dirent, type Stats } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { PassThrough } from 'node:stream'
import { buffer } from 'node:stream/consumers'
import { after, test } from 'node:test'
import { newId, type AccountId } from '../../platform/index.ts'
import { testApp } from '../../platform/testing/index.ts'
import { identity } from '../identity/index.ts'
import { workspace } from '../workspace/index.ts'
import { files, type FilesHandle } from './index.ts'
import { PARTIAL_IDLE_MS, sweepPartials } from './partials.ts'

const { syncBuiltinESMExports } = process.getBuiltinModule('node:module')
const { platform } = await testApp([identity, workspace, files])
const folders: string[] = []
after(async () => {
  await platform.close()
  for (const folder of folders) rmSync(folder, { recursive: true, force: true })
})

function start(own: typeof platform = platform) {
  const jobs = new Map<number, () => unknown>()
  const watched = { ...own, every: (ms: number, job: () => unknown) => void jobs.set(ms, job) }
  const identityHandle = identity.start(watched, () => {
    throw new Error('identity uses no module')
  })
  const handle: FilesHandle = files.start(watched, (() => identityHandle) as Parameters<typeof files.start>[1])
  return { handle, hourly: () => jobs.get(PARTIAL_IDLE_MS)?.() }
}

function sweepOf(filesDir: string) {
  const lines: Record<string, unknown>[] = []
  const log = { ...platform.log, info: (event: string, fields: object = {}) => void lines.push({ event, ...fields }) }
  const own = { ...platform, config: { ...platform.config, filesDir }, log }
  return { own, lines, run: () => sweepPartials(own), said: (event: string) => lines.filter(l => l['event'] === event).map(l => l['files']) }
}

function unfinished(dir: string, startedMs: number) {
  const path = join(dir, `${newId('file')}.partial-41-${startedMs}`)
  writeFileSync(path, 'half')
  utimesSync(path, new Date(0), new Date(0))
}

function folderOf(count: number) {
  const root = mkdtempSync(join(tmpdir(), 'legan-partials-'))
  folders.push(root)
  const dir = join(root, newId('acct'))
  mkdirSync(dir)
  for (let i = 0; i < count; i++) unfinished(dir, 1_766_300_000_000 + i)
  return { root, dir }
}

async function uploading(account: AccountId, handle: FilesHandle) {
  const body = new PassThrough()
  const saving = handle.put(account, { name: 'slow.txt', body, source: 'upload' })
  saving.catch(() => {})
  body.write('first half, ')
  const dir = join(platform.config.filesDir, account)
  for (const end = Date.now() + 5000; !(existsSync(dir) && readdirSync(dir).length) && Date.now() < end;) await new Promise(ok => setTimeout(ok, 20))
  const partial = join(dir, readdirSync(dir)[0] ?? '')
  assert.match(partial, /\.partial-\d+-\d+$/)
  return { body, saving, partial }
}

for (const [how, dirOf] of [['a full', (dir: string) => dir], ['a relative', (dir: string) => relative(process.cwd(), dir)]] as const) {
  test(`an upload in progress is saved whole after a sweep, with ${how} path to the files folder`, async () => {
    const account = newId('acct')
    const { handle } = start()
    const { body, saving, partial } = await uploading(account, handle)
    utimesSync(partial, new Date(0), new Date(0))
    const sweep = sweepOf(dirOf(platform.config.filesDir))
    assert.equal(await sweep.run(), 0)
    assert.deepEqual(sweep.lines, [])
    body.end('second half')
    const opened = await handle.open(account, (await saving).id)
    assert.ok(opened)
    assert.equal((await buffer(opened.stream)).toString(), 'first half, second half')
    assert.equal(platform.files.writing?.size, 0)
  })
}

test('an upload whose unfinished file is gone is refused and leaves no record', async () => {
  const account = newId('acct')
  const { body, saving, partial } = await uploading(account, start().handle)
  rmSync(partial)
  body.end('second half')
  await assert.rejects(saving)
  assert.deepEqual((await platform.db.query('select id from files_files where account_id = $1', [account])).rows, [])
})

test('a sweep removes at most 100 files and the next one takes the rest', async () => {
  const { root, dir } = folderOf(101)
  const sweep = sweepOf(root)
  assert.equal(await sweep.run(), 100)
  assert.equal(readdirSync(dir).length, 1)
  assert.equal(await sweep.run(), 1)
  assert.deepEqual(readdirSync(dir), [])
  assert.deepEqual([sweep.said('files.partials_found'), sweep.said('files.partials_removed')], [[101, 1], [100, 1]])
})

test('two sweeps at once count each removed file once', async () => {
  const { root, dir } = folderOf(40)
  const sweep = sweepOf(root)
  const removed = await Promise.all([sweep.run(), sweep.run()])
  assert.deepEqual(readdirSync(dir), [])
  assert.equal(removed[0] + removed[1], 40)
})

test('a server runs one sweep at a time', async () => {
  const { root, dir } = folderOf(3)
  const sweep = sweepOf(root)
  const { hourly } = start(sweep.own)
  await hourly()
  assert.deepEqual(readdirSync(dir), [])
  assert.deepEqual([sweep.said('files.partials_found'), sweep.said('files.partials_removed')], [[3], [3]])
  unfinished(dir, 1_766_300_000_000)
  await hourly()
  assert.deepEqual(sweep.said('files.partials_removed'), [3, 1])
})

test('a sweep counts 150,000 unfinished files', async t => {
  const real = { readdir: promises.readdir, stat: promises.stat, unlink: promises.unlink }
  t.after(() => {
    Object.assign(promises, real)
    syncBuiltinESMExports()
  })
  const names = Array.from({ length: 150_000 }, (_, i) => ({ name: `file_${i}.partial-41-${i}`, parentPath: '/made-up', isFile: () => true }))
  Object.assign(promises, {
    readdir: async () => names as unknown as Dirent[],
    stat: async () => ({ size: 2, mtimeMs: 0 }) as Stats,
    unlink: async () => undefined,
  })
  syncBuiltinESMExports()
  const sweep = sweepOf('/made-up')
  assert.equal(await sweep.run(), 100)
  assert.deepEqual([sweep.lines[0]?.['files'], sweep.lines[0]?.['bytes']], [150_000, 300_000])
})
