import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { spawnSync } from 'node:child_process'
import { run } from './backup.mjs'
import { CONTENT_MARK, DUMP, world } from './data/fixtures/world.mjs'

const mode = path => statSync(path).mode & 0o777

test('backup db copies the dump, compares the hash and keeps it owner-only', async t => {
  const w = world()
  t.after(w.cleanup)
  assert.equal(await run(['db'], w.io), 0)
  assert.equal(w.lines.at(-1), `database dump ${DUMP} copied, hash matches`)
  assert.equal(mode(w.out), 0o700)
  assert.equal(mode(join(w.out, DUMP)), 0o600)
  assert.match(w.text(), /saved +.*legan-backups\/legan-20261218T101500Z\.dump, 1\.\d KB/)
  assert.deepEqual(w.calls()[1], ['volume', 'files', '--volume', 'postgres-volume', 'download', `/legan-backups/${DUMP}`, join(w.out, `${DUMP}.partial`)])
  assert.equal(w.calls()[0].slice(0, 4).join(' '), 'ssh --service postgres --')
  assert.doesNotMatch(w.text(), new RegExp(CONTENT_MARK))
})

test('backup db fails on a wrong hash and keeps the copy aside', async t => {
  const w = world()
  t.after(w.cleanup)
  w.backupLine('0'.repeat(64))
  assert.equal(await run(['db'], w.io), 1)
  assert.match(w.lines.at(-1), /^Database dump legan-.*\.dump copied, hash differs\. The copy is kept as .*\.mismatch\.$/)
  assert.equal(existsSync(join(w.out, DUMP)), false)
  assert.equal(existsSync(join(w.out, `${DUMP}.mismatch`)), true)
})

test('backup db fails on a truncated dump', async t => {
  const w = world()
  t.after(w.cleanup)
  w.dumpOnVolume(w.dump.subarray(0, 100))
  assert.equal(await run(['db'], w.io), 1)
  assert.match(w.text(), /failed +compare +the copy has sha256 [0-9a-f]{64}, 100 bytes/)
})

test('backup db fails when the script prints no backup line', async t => {
  const w = world()
  t.after(w.cleanup)
  w.put('ssh-backup.txt', 'pg_dump: error: connection refused\n')
  assert.equal(await run(['db'], w.io), 1)
  assert.equal(w.lines.at(-1), 'No database dump was made.')
})

test('a missing railway CLI is a setup problem', async t => {
  const w = world()
  t.after(w.cleanup)
  w.io.env = { ...w.env, PATH: '/nonexistent' }
  assert.equal(await run(['db'], w.io), 2)
  assert.match(w.lines.at(-1), /railway CLI is not on PATH/)
})

test('backup files copies, checks every row, and writes a manifest with no names or contents', async t => {
  const w = world()
  t.after(w.cleanup)
  assert.equal(await run(['files'], w.io), 0)
  assert.match(w.lines.at(-1), /^files copy files-\d{8}T\d{6}Z: 3 rows, 3 matched, 0 missing, 0 wrong, 1 without a row \(channels\/email\)$/)
  assert.match(w.text(), /ok +no row +1 file in channels\/email, 1 of 1 match the hash in their name/)
  const folder = /saved +(\S+), /.exec(w.text())[1]
  assert.equal(mode(folder), 0o700)
  assert.equal(mode(join(folder, 'acct_01A/file_01A')), 0o600)
  const manifest = readFileSync(`${folder}.manifest.json`, 'utf8')
  assert.equal(mode(`${folder}.manifest.json`), 0o600)
  assert.equal(JSON.parse(manifest).entries.length, 4)
  assert.doesNotMatch(manifest, new RegExp(CONTENT_MARK))
  assert.doesNotMatch(w.text(), new RegExp(CONTENT_MARK))
  assert.deepEqual(w.calls()[1], ['volume', 'files', '--volume', 'api-files', 'download', '/files', folder])
  w.lines.length = 0
  assert.equal(await run(['check', folder], w.io), 0)
  assert.match(w.lines.at(-1), /: 4 of 4 match the manifest$/)
  writeFileSync(join(folder, 'acct_01B/file_01C'), 'changed')
  w.lines.length = 0
  assert.equal(await run(['check', folder], w.io), 1)
  assert.match(w.text(), /4 in the manifest, 3 matched hash and size, 0 missing, 1 wrong/)
})

test('backup files exits 1 when a row has no file', async t => {
  const w = world()
  t.after(w.cleanup)
  w.rows([...w.files, { account: 'acct_01B', id: 'file_01D', body: 'never uploaded' }])
  assert.equal(await run(['files'], w.io), 1)
  assert.match(w.lines.at(-1), /4 rows, 3 matched, 1 missing, 0 wrong.*The copy is incomplete\.$/)
})

test('backup files exits 1 when a file has the wrong hash', async t => {
  const w = world()
  t.after(w.cleanup)
  w.volumeFile('acct_01A/file_01B', 'bit rot')
  assert.equal(await run(['files'], w.io), 1)
  assert.match(w.lines.at(-1), /3 rows, 2 matched, 0 missing, 1 wrong/)
})

test('backup files exits 1 when a channels file does not match the hash in its name', async t => {
  const w = world()
  t.after(w.cleanup)
  w.volumeFile(`channels/email/${'a'.repeat(64)}.eml`, 'not that')
  assert.equal(await run(['files'], w.io), 1)
  assert.match(w.text(), /failed +no row +2 files in channels\/email, 1 of 2 match the hash in their name/)
})

test('backup files refuses a row list cut short', async t => {
  const w = world()
  t.after(w.cleanup)
  w.rows(w.files, 4)
  assert.equal(await run(['files'], w.io), 1)
  assert.match(w.text(), /read 3 rows but the database counted 4/)
  assert.equal(w.calls().length, 1)
})

test('backup check needs a manifest', async t => {
  const w = world()
  t.after(w.cleanup)
  assert.equal(await run(['check', w.dir], w.io), 2)
  assert.match(w.lines.at(-1), /No manifest at/)
})

test('backup files finds the files when the download nests them in a files folder', async t => {
  const w = world()
  t.after(w.cleanup)
  const volume = join(w.dir, 'railway/volumes/api-files')
  renameSync(join(volume, 'files'), join(volume, 'inner'))
  mkdirSync(join(volume, 'files'))
  renameSync(join(volume, 'inner'), join(volume, 'files/files'))
  assert.equal(await run(['files'], w.io), 0)
  assert.match(w.lines.at(-1), /3 rows, 3 matched, 0 missing, 0 wrong, 1 without a row/)
  const folder = /saved +(\S+), /.exec(w.text())[1]
  w.lines.length = 0
  assert.equal(await run(['check', folder], w.io), 0)
})

test('node ci/ops.mjs backup db runs through the dispatcher and exits with its code', async t => {
  const w = world()
  t.after(w.cleanup)
  const ops = join(import.meta.dirname, '../ops.mjs')
  const listed = spawnSync(process.execPath, [ops, '--help'], { encoding: 'utf8' })
  assert.match(listed.stdout, /^  backup +backup db \| files \| check/m)
  const ok = spawnSync(process.execPath, [ops, 'backup', 'db'], { encoding: 'utf8', env: w.env, cwd: w.dir })
  assert.equal(ok.status, 0)
  assert.match(ok.stdout, /database dump legan-20261218T101500Z\.dump copied, hash matches\n$/)
  w.backupLine('1'.repeat(64))
  const bad = spawnSync(process.execPath, [ops, 'backup', 'db'], { encoding: 'utf8', env: w.env, cwd: w.dir })
  assert.equal(bad.status, 1)
})
