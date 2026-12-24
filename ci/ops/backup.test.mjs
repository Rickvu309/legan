import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import days from '../../site/src/copy-days.json' with { type: 'json' }
import { stamp } from './data/files.mjs'
import { KEEP_DAYS, run } from './backup.mjs'
import { CONTENT_MARK, DUMP, world } from './data/fixtures/world.mjs'

const DAY = 86_400_000
const ago = days => stamp(new Date(Date.now() - days * DAY))
const PG_BACKUP = join(import.meta.dirname, '../../.railway/pg-backup.sh')
const copies = w => readdirSync(w.out).sort()

function dumpHere(w, days, suffix = '') {
  const name = `legan-${ago(days)}.dump${suffix}`
  mkdirSync(w.out, { recursive: true })
  writeFileSync(join(w.out, name), 'dump')
  return name
}

function filesHere(w, days, { suffix = '', manifest = true } = {}) {
  const name = `files-${ago(days)}`
  mkdirSync(join(w.out, name + suffix, 'acct_01A'), { recursive: true })
  if (manifest) writeFileSync(join(w.out, `${name}.manifest.json`), JSON.stringify({ version: 1, root: '.', entries: [] }))
  return name + suffix
}

const mode = path => statSync(path).mode & 0o777

test('backup db copies the dump, compares the hash and keeps it owner-only', async t => {
  const w = world()
  t.after(w.cleanup)
  assert.equal(await run(['db'], w.io), 0)
  assert.equal(w.lines.at(-1), `database dump ${DUMP} copied, hash matches`)
  assert.equal(mode(w.out), 0o700)
  assert.equal(mode(join(w.out, DUMP)), 0o600)
  assert.match(w.text(), new RegExp(`saved +.*legan-backups/${DUMP}, 1\\.\\d KB`))
  assert.deepEqual(w.calls()[1], ['volume', 'files', '--volume', 'postgres-volume', 'download', `/legan-backups/${DUMP}`, join(w.out, `${DUMP}.partial`)])
  assert.equal(w.calls()[0].slice(0, 4).join(' '), 'ssh --service postgres --')
  const script = Buffer.from(/^echo (\S+) /.exec(w.calls()[0][4])[1], 'base64').toString()
  assert.ok(script.startsWith(`KEEP=${days.databaseCopiesOnServer}\nKEEP_DAYS=${KEEP_DAYS.legan}\nset -eu\n`))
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

test('backup files copies, checks every row, and writes a manifest with no names or contents', async t => {
  const w = world()
  t.after(w.cleanup)
  assert.equal(await run(['files'], w.io), 0)
  assert.match(w.lines.at(-1), /^files copy files-\d{8}T\d{6}Z: 3 rows, 3 matched, 0 missing, 0 wrong$/)
  const folder = /saved +(\S+), /.exec(w.text())[1]
  assert.equal(mode(folder), 0o700)
  assert.equal(mode(join(folder, 'acct_01A/file_01A')), 0o600)
  const manifest = readFileSync(`${folder}.manifest.json`, 'utf8')
  assert.equal(mode(`${folder}.manifest.json`), 0o600)
  assert.equal(JSON.parse(manifest).entries.length, 3)
  assert.doesNotMatch(manifest, new RegExp(CONTENT_MARK))
  assert.doesNotMatch(w.text(), new RegExp(CONTENT_MARK))
  assert.deepEqual(w.calls().slice(1), ['acct_01A', 'acct_01B'].map(id => ['volume', 'files', '--volume', 'api-files', 'download', `/files/${id}`, join(`${folder}.partial`, id)]))
  w.lines.length = 0
  assert.equal(await run(['check', folder], w.io), 0)
  assert.match(w.lines.at(-1), /: 3 of 3 match the manifest$/)
  writeFileSync(join(folder, 'acct_01B/file_01C'), 'changed')
  w.lines.length = 0
  assert.equal(await run(['check', folder], w.io), 1)
  assert.match(w.text(), /3 in the manifest, 2 matched hash and size, 0 missing, 1 wrong/)
})

test('backup files exits 1 when a row has no file', async t => {
  const w = world()
  t.after(w.cleanup)
  w.rows([...w.files, { account: 'acct_01B', id: 'file_01D', body: 'never uploaded' }])
  assert.equal(await run(['files'], w.io), 1)
  assert.match(w.lines.at(-1), /4 rows, 3 matched, 1 missing, 0 wrong.*The copy is incomplete and does not count\.$/)
})

test('backup files exits 1 when a file has the wrong hash', async t => {
  const w = world()
  t.after(w.cleanup)
  w.volumeFile('acct_01A/file_01B', 'bit rot')
  assert.equal(await run(['files'], w.io), 1)
  assert.match(w.lines.at(-1), /3 rows, 2 matched, 0 missing, 1 wrong/)
})

test('backup files never downloads raw mail', async t => {
  const w = world()
  t.after(w.cleanup)
  assert.equal(await run(['files'], w.io), 0)
  assert.ok(w.calls().every(call => !call.join(' ').includes('channels')))
  assert.ok(w.calls().every(call => !call.includes('/files')))
  const [folder] = copies(w).filter(name => !name.endsWith('.json'))
  assert.deepEqual(readdirSync(join(w.out, folder)).sort(), ['acct_01A', 'acct_01B'])
})

test('a files copy that fails is set aside, is never the newest, and deletes no good copy', async t => {
  const w = world()
  t.after(w.cleanup)
  const good = filesHere(w, 1)
  dumpHere(w, 1)
  w.volumeFile('acct_01A/file_01B', 'bit rot')
  assert.equal(await run(['files'], w.io), 1)
  const [aside] = copies(w).filter(name => name.endsWith('.partial'))
  assert.match(aside, /^files-\d{8}T\d{6}Z\.partial$/)
  assert.ok(existsSync(join(w.out, good)))
  w.lines.length = 0
  assert.equal(await run(['check'], w.io), 0)
  assert.match(w.text(), new RegExp(`ok +files +${good}, 24 hours old`))
})

test('a files copy whose download stops half way leaves nothing behind and deletes no good copy', async t => {
  const w = world()
  t.after(w.cleanup)
  const good = filesHere(w, 1)
  w.rows([...w.files, { account: 'acct_01C', id: 'file_01D', body: 'folder is gone' }])
  assert.equal(await run(['files'], w.io), 1)
  assert.deepEqual(copies(w), [good, `${good}.manifest.json`])
})

test('no copy, dump or leftover older than its limit stays, also when the new copy fails', async t => {
  for (const what of ['db', 'files']) {
    const w = world()
    t.after(w.cleanup)
    dumpHere(w, 26)
    dumpHere(w, 26.1, '.mismatch')
    filesHere(w, 26)
    filesHere(w, 27, { manifest: false })
    dumpHere(w, 8, '.partial')
    filesHere(w, 8, { suffix: '.partial', manifest: false })
    const dump = dumpHere(w, 24)
    const files = filesHere(w, 24)
    const fresh = dumpHere(w, 1, '.mismatch')
    writeFileSync(join(w.out, 'notes.txt'), 'mine')
    w.put('ssh-backup.txt', 'pg_dump: error\n')
    w.put('ssh-rows.txt', 'psql: error\n')
    assert.equal(await run([what], w.io), 1)
    assert.deepEqual(copies(w), [dump, files, `${files}.manifest.json`, fresh, 'notes.txt'].sort())
    assert.match(w.text(), /ok +deleted +6 copies older than 25 days or unfinished for 7/)
  }
})

test('backup check prints the age of the newest copies and fails when one is missing or older than two days', async t => {
  const w = world()
  t.after(w.cleanup)
  assert.equal(await run(['check'], w.io), 1)
  assert.match(w.text(), /failed +files +no copy in/)
  assert.match(w.text(), /failed +db +no copy in/)

  filesHere(w, 1)
  dumpHere(w, 3)
  filesHere(w, 0, { suffix: '.partial', manifest: false })
  dumpHere(w, 0, '.partial')
  dumpHere(w, 0.1, '.mismatch')
  w.lines.length = 0
  assert.equal(await run(['check'], w.io), 1)
  assert.match(w.text(), /ok +files +files-\S+Z, 24 hours old/)
  assert.match(w.text(), /failed +db +legan-\S+\.dump, 72 hours old, older than 2 days/)

  dumpHere(w, 1.5)
  w.lines.length = 0
  assert.equal(await run(['check'], w.io), 0)
  assert.match(w.lines.at(-1), /^newest files copy 24 hours old, newest database dump 36 hours old$/)
})

test('copies go five days before the promise, so four missed runs in a row keep it', async t => {
  const w = world()
  t.after(w.cleanup)
  w.put('ssh-backup.txt', 'pg_dump: error\n')
  const made = Date.UTC(2026, 0, 1, 19, 30, 30)
  const at = (day, second = 0) => t.mock.timers.setTime(made + day * DAY + second * 1000)
  t.mock.timers.enable({ apis: ['Date'], now: made })
  const dump = dumpHere(w, 0)
  const files = filesHere(w, 0)
  at(25, -20)
  await run(['db'], w.io)
  assert.deepEqual(copies(w), [dump, files, `${files}.manifest.json`].sort())
  at(30, -20)
  await run(['check'], w.io)
  assert.doesNotMatch(w.text(), /we promise/)
  await run(['db'], w.io)
  assert.deepEqual(copies(w), [])
  assert.deepEqual(KEEP_DAYS, { files: days.fileCopyDays - 5, legan: days.databaseCopyDays - 5 })
})

test('backup check names every copy older than the promise, also beside fresh ones, and deletes none', async t => {
  const w = world()
  t.after(w.cleanup)
  filesHere(w, 1)
  dumpHere(w, 1)
  filesHere(w, 29)
  dumpHere(w, 29)
  assert.equal(await run(['check'], w.io), 0)
  const dump = dumpHere(w, 31)
  const files = filesHere(w, 31)
  const aside = dumpHere(w, 32, '.mismatch')
  const before = copies(w)
  w.lines.length = 0
  assert.equal(await run(['check'], w.io), 1)
  assert.deepEqual(w.lines.filter(line => line.startsWith('failed')).sort(), [
    `failed  age        ${aside}, 32 days old, older than the 30 days we promise`,
    ...[dump, files].map(name => `failed  age        ${name}, 31 days old, older than the 30 days we promise`),
  ].sort())
  assert.match(w.lines.at(-1), /, 3 copies older than we promise$/)
  assert.deepEqual(copies(w), before)
})

test('pg-backup.sh deletes dumps by age on the volume and keeps good ones when the dump fails', t => {
  const w = world()
  t.after(w.cleanup)
  const volume = join(w.dir, 'pg')
  const folder = join(volume, 'legan-backups')
  const bin = join(w.dir, 'pg-bin')
  mkdirSync(folder, { recursive: true })
  mkdirSync(bin)
  const old = `legan-${ago(26)}.dump`
  const good = `legan-${ago(24)}.dump`
  const newer = `legan-${ago(1)}.dump`
  const leftover = `legan-${ago(2)}.dump.partial`
  for (const name of [old, good, newer, leftover]) writeFileSync(join(folder, name), name)
  const twoDaysAgo = new Date(Date.now() - 2 * DAY)
  utimesSync(join(folder, leftover), twoDaysAgo, twoDaysAgo)
  const dump = body => writeFileSync(join(bin, 'pg_dump'), `#!/bin/sh\nfor a; do case "$a" in --file=*) f=\${a#--file=};; esac; done\necho half > "$f"\n${body}\n`, { mode: 0o755 })
  const go = (keep, limit = { KEEP_DAYS: String(KEEP_DAYS.legan) }) => spawnSync('sh', [PG_BACKUP], { env: { PATH: `${bin}:/usr/bin:/bin`, RAILWAY_VOLUME_MOUNT_PATH: volume, KEEP: keep, ...limit }, encoding: 'utf8' })

  dump('exit 1')
  const unlimited = go('1', {})
  assert.notEqual(unlimited.status, 0)
  assert.match(unlimited.stderr, /KEEP_DAYS/)
  assert.deepEqual(readdirSync(folder).sort(), [old, good, newer, leftover].sort())
  assert.equal(go('1').status, 1)
  assert.deepEqual(readdirSync(folder).sort(), [good, newer].sort())

  dump('exit 0')
  const made = go('2')
  assert.equal(made.status, 0, made.stderr)
  const left = readdirSync(folder).sort()
  assert.equal(left.length, 2)
  assert.equal(left[0], newer)
  assert.match(made.stdout, new RegExp(`^backup /legan-backups/${left[1]} sha256 [0-9a-f]{64} bytes 5\\n$`))
})

test('the timer files name commands and paths that exist', () => {
  const read = name => readFileSync(join(import.meta.dirname, 'timer', name), 'utf8')
  assert.match(read('legan-backup@.service'), /^ExecStart=\/usr\/bin\/env node ci\/ops\.mjs backup %i$/m)
  assert.match(read('legan-backup@.timer'), /^OnCalendar=\*-\*-\* \d\d:\d\d:00 UTC$/m)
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
