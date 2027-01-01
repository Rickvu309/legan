import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import days from '../../site/src/copy-days.json' with { type: 'json' }
import { stamp } from './data/files.mjs'
import { KEEP_DAYS, run } from './backup.mjs'
import { CONTENT_MARK, DUMP, world } from './data/fixtures/world.mjs'

const DAY = 86_400_000
const ago = days => stamp(new Date(Date.now() - days * DAY))
const PG_BACKUP = join(import.meta.dirname, '../../.railway/pg-backup.sh')
const seconds = (days = 0) => String(Math.floor((Date.now() + days * DAY) / 1000))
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
  assert.ok(Math.abs(Number(/^CLOCK=(\d+)\n/.exec(script)[1]) - Date.now() / 1000) < 60)
  assert.ok(script.replace(/^.*\n/, '').startsWith(`KEEP=${days.databaseCopiesOnServer}\nKEEP_DAYS=${KEEP_DAYS.legan}\nLAST_COPY_DAYS=${days.databaseCopyDays - 2}\nset -eu\n`))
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

test('the newest good copy of each kind stays until day 28 while new ones fail, one run before the promise ends', async t => {
  const w = world()
  t.after(w.cleanup)
  w.put('ssh-backup.txt', 'pg_dump: error\n')
  w.put('ssh-rows.txt', 'psql: error\n')
  const made = Date.UTC(2026, 0, 1, 19, 30, 30)
  t.mock.timers.enable({ apis: ['Date'], now: made })
  dumpHere(w, 1)
  filesHere(w, 1)
  const dump = dumpHere(w, 0)
  const files = filesHere(w, 0)
  dumpHere(w, -0.5, '.mismatch')
  filesHere(w, -0.5, { manifest: false })
  const at = async (day, what) => {
    t.mock.timers.setTime(made + day * DAY - 20_000)
    await run([what], w.io)
    return copies(w)
  }
  for (const what of ['db', 'files']) assert.deepEqual(await at(28, what), [dump, files, `${files}.manifest.json`].sort(), what)
  assert.deepEqual(await at(29, 'db'), [])
})

test('two clocks more than a day apart stop every deletion here, and no files copy gets a wrong time in its name', async t => {
  for (const [what, line] of [['db', 'ssh-backup.txt'], ['files', 'ssh-rows.txt']]) for (const apart of [-30, 30]) {
    const w = world()
    t.after(w.cleanup)
    const answer = readFileSync(join(w.dir, 'railway', line), 'utf8')
    const old = [dumpHere(w, 40), filesHere(w, 40)]
    w.put(line, `volume clock ${seconds(apart)}\n${what === 'db' ? '' : answer}`)
    assert.equal(await run([what], w.io), 1)
    assert.deepEqual(copies(w), [...old, `${old[1]}.manifest.json`].sort())
    assert.match(w.text(), /failed +delete +nothing was deleted: the clock of this computer says 20\S+Z, the server’s 20\S+Z/)
    w.put(line, `volume clock ${seconds(-0.9)} oldest none\n${answer}`)
    assert.equal(await run([what], w.io), 0, w.text())
    assert.equal(old.some(name => copies(w).includes(name)), false)
  }
})

test('a copy dated in the future is never the newest and never deleted, everything else goes by age, and run and check fail', async t => {
  for (const what of ['db', 'files']) {
    const w = world()
    t.after(w.cleanup)
    w.put('ssh-backup.txt', `volume clock ${seconds()} oldest none\npg_dump: error\n`)
    w.put('ssh-rows.txt', `volume clock ${seconds()}\npsql: error\n`)
    dumpHere(w, 40)
    filesHere(w, 40)
    const last = [dumpHere(w, 26), filesHere(w, 26)]
    const ahead = [dumpHere(w, -2), filesHere(w, -2)]
    const erased = JSON.stringify({ version: 1, accounts: { acct_1: { startedAt: new Date(0).toISOString(), erasedAt: new Date(0).toISOString() } } })
    writeFileSync(join(w.out, 'erased.json'), erased)
    assert.equal(await run([what], w.io), 1)
    assert.deepEqual(copies(w), ['erased.json', ...last, ...ahead, `${last[1]}.manifest.json`, `${ahead[1]}.manifest.json`].sort())
    for (const name of ahead) assert.match(w.text(), new RegExp(`failed +date +${name} is dated in the future`))
    assert.equal(readFileSync(join(w.out, 'erased.json'), 'utf8'), erased, 'nobody knows whether that copy is from before the erasure')
  }

  const w = world()
  t.after(w.cleanup)
  dumpHere(w, 1)
  filesHere(w, 1)
  const ahead = dumpHere(w, -2)
  for (const what of ['db', 'files']) {
    assert.equal(await run([what], w.io), 3, 'the copy is good, so the timer must not repeat the run')
    assert.match(w.lines.at(-1), /\. 1 copy has a wrong date$/)
  }
  w.lines.length = 0
  assert.equal(await run(['check'], w.io), 1)
  assert.match(w.text(), /ok +db +legan-/)
  assert.match(w.text(), new RegExp(`failed +date +${ahead} is dated in the future`))
  assert.match(w.lines.at(-1), /, 1 with a wrong date$/)
})

for (const what of ['db', 'files']) test(`backup ${what} still deletes by age when the railway program is missing`, async t => {
  const w = world()
  t.after(w.cleanup)
  rmSync(join(w.dir, 'bin/railway'))
  w.env.PATH = join(w.dir, 'bin')
  dumpHere(w, 40)
  filesHere(w, 40)
  const kept = [dumpHere(w, 1), filesHere(w, 1)]
  assert.equal(await run([what], w.io), 2)
  assert.match(w.lines.at(-1), /The railway CLI is not on PATH/)
  assert.deepEqual(copies(w), [...kept, `${kept[1]}.manifest.json`].sort())
})

test('a copy dated on no real day is named, never deleted, and never hides the last good one', async t => {
  const w = world()
  t.after(w.cleanup)
  w.put('ssh-backup.txt', `volume clock ${seconds()} oldest legan-20200199T000000Z.dump\npg_dump: error\n`)
  const [older, last] = [dumpHere(w, 27), dumpHere(w, 26)]
  const wrong = ['legan-20200199T000000Z.dump', 'legan-20209901T000000Z.dump']
  for (const name of wrong) writeFileSync(join(w.out, name), 'dump')
  assert.equal(await run(['db'], w.io), 1)
  assert.deepEqual(copies(w), [...wrong, last].sort())
  assert.ok(!copies(w).includes(older))
  for (const what of ['db', 'check']) {
    w.lines.length = 0
    assert.equal(await run([what], w.io), 1)
    for (const name of wrong) assert.match(w.text(), new RegExp(`failed +date +${name} is dated in the future or on no real day, so nobody knows its age`))
  }
})

test('backup check counts accounts listed longer than the promise, names none, and fails', async t => {
  const w = world()
  t.after(w.cleanup)
  dumpHere(w, 1)
  filesHere(w, 1)
  const at = days => new Date(Date.now() - days * DAY).toISOString()
  const list = accounts => writeFileSync(join(w.out, 'erased.json'), JSON.stringify({ version: 1, accounts }))
  list({ acct_1: { startedAt: at(31), erasedAt: at(29.9) }, acct_2: { rehearsedAt: at(29.9) }, acct_3: { startedAt: at(29.9) } })
  assert.equal(await run(['check'], w.io), 0, w.text())
  list({ acct_1: { startedAt: at(33), erasedAt: at(30.1) }, acct_2: { rehearsedAt: at(31.1) }, acct_3: { startedAt: at(32.1) }, acct_4: { rehearsedAt: at(1) } })
  w.lines.length = 0
  assert.equal(await run(['check'], w.io), 1)
  assert.match(w.text(), /failed +erased +3 of the accounts in the list of erased accounts have been there longer than the 30 days we promise, the longest for 32 days/)
  assert.match(w.lines.at(-1), /, 3 erased accounts listed longer than we promise$/)
  assert.doesNotMatch(w.text(), /acct_/)
  list({ acct_1: { startedAt: at(2), erasedAt: 'soon' }, acct_2: {}, acct_3: { rehearsedAt: at(1) } })
  w.lines.length = 0
  assert.equal(await run(['check'], w.io), 1)
  assert.match(w.text(), /failed +erased +2 of the accounts in the list of erased accounts have no readable time/)
  assert.match(w.lines.at(-1), /, 2 erased accounts listed without a readable time$/)
  assert.doesNotMatch(w.text(), /acct_/)
})

test('a damaged list of erased accounts stops the run before anything is asked, copied or deleted, and stays as it is', async t => {
  for (const damaged of ['{"version":1,"acc', '{"version":1,"accounts":null}', '{"version":1,"accounts":[]}', '{"version":1,"accounts":{"acct_1":null}}', 'null', '']) for (const what of ['db', 'files']) {
    const w = world()
    t.after(w.cleanup)
    const old = dumpHere(w, 40)
    writeFileSync(join(w.out, 'erased.json'), damaged)
    assert.equal(await run([what], w.io), 2)
    assert.match(w.lines.at(-1), /erased\.json, is damaged or of an unknown version\. Nothing was copied or deleted/)
    assert.deepEqual(copies(w), ['erased.json', old])
    assert.equal(readFileSync(join(w.out, 'erased.json'), 'utf8'), damaged)
    assert.throws(() => w.calls(), 'the server was not asked')
  }
})

function volumeOf(t, names, pgDump = 'exit 0') {
  const w = world()
  t.after(w.cleanup)
  const [folder, bin] = [join(w.dir, 'pg/legan-backups'), join(w.dir, 'pg-bin')]
  mkdirSync(folder, { recursive: true })
  mkdirSync(bin)
  for (const name of names) writeFileSync(join(folder, name), name)
  writeFileSync(join(bin, 'pg_dump'), `#!/bin/sh\nfor a; do case "$a" in --file=*) echo half > "\${a#--file=}";; esac; done\n${pgDump}\n`, { mode: 0o755 })
  return {
    df: body => writeFileSync(join(bin, 'df'), `#!/bin/sh\n${body}\n`, { mode: 0o755 }),
    there: () => readdirSync(folder).sort(),
    go: limits => spawnSync('sh', [PG_BACKUP], { env: { PATH: `${bin}:/usr/bin:/bin`, RAILWAY_VOLUME_MOUNT_PATH: join(w.dir, 'pg'), ...limits }, encoding: 'utf8' }),
  }
}
const LIMITS = { KEEP: '7', KEEP_DAYS: '25', LAST_COPY_DAYS: '28', CLOCK: seconds() }
const dumpOf = days => `legan-${ago(days)}.dump`

test('the volume spares its newest good dump until day 28 while new ones fail', t => {
  const [older, newest, aside] = [dumpOf(27), dumpOf(26), `${dumpOf(25.5)}.partial`]
  const spared = volumeOf(t, [older, newest, aside], 'exit 1')
  assert.equal(spared.go(LIMITS).status, 1)
  assert.deepEqual(spared.there(), [newest])
  const over = volumeOf(t, [dumpOf(28.1)], 'exit 1')
  assert.equal(over.go(LIMITS).status, 1)
  assert.deepEqual(over.there(), [])
})

test('the oldest dump the volume names can be one that was cut off or set aside', t => {
  for (const suffix of ['.partial', '.mismatch']) {
    const oldest = `${dumpOf(20)}${suffix}`
    const said = volumeOf(t, [oldest, dumpOf(10)], 'exit 1').go(LIMITS)
    assert.match(said.stdout, new RegExp(`^volume clock \\d+ oldest ${oldest}$`, 'm'))
  }
})

test('a dump dated in the future is never the newest on the volume and never deleted, and the run here fails', async t => {
  const [oldest, late, last, ahead] = [dumpOf(40), dumpOf(27), dumpOf(26), dumpOf(-2)]
  const failing = volumeOf(t, [oldest, late, last, ahead], 'exit 1')
  const said = failing.go(LIMITS)
  assert.equal(said.status, 1)
  assert.deepEqual(failing.there(), [last, ahead])
  assert.match(said.stdout, new RegExp(`^volume ahead ${ahead}\\nvolume clock \\d+ oldest ${last}$`, 'm'))
  const working = volumeOf(t, [last, ahead])
  assert.equal(working.go({ ...LIMITS, KEEP: '1' }).status, 0)
  assert.equal(working.there().length, 2)
  assert.ok(working.there().includes(ahead) && !working.there().includes(last), 'the new dump takes the one place')

  const w = world()
  t.after(w.cleanup)
  w.put('ssh-backup.txt', `volume ahead ${ahead}\n${readFileSync(join(w.dir, 'railway/ssh-backup.txt'), 'utf8')}`)
  assert.equal(await run(['db'], w.io), 3)
  assert.match(w.text(), new RegExp(`failed +date +${ahead} on the volume is dated in the future`))
})

test('the volume script dumps and deletes nothing when its clock and the caller’s are more than a day apart', t => {
  const names = [dumpOf(40), dumpOf(1)].sort()
  for (const apart of [-2, 2]) {
    const volume = volumeOf(t, names)
    const said = volume.go({ ...LIMITS, CLOCK: seconds(apart) })
    assert.equal(said.status, 3)
    assert.match(said.stdout, /^volume clock \d+\n$/)
    assert.match(said.stderr, /Nothing was dumped or deleted/)
    assert.deepEqual(volume.there(), names)
  }
  const volume = volumeOf(t, names)
  assert.notEqual(volume.go({ ...LIMITS, CLOCK: undefined }).status, 0)
  assert.deepEqual(volume.there(), names)
  assert.equal(volume.go({ ...LIMITS, CLOCK: seconds(0.9) }).status, 0)
})

test('limits that are not whole numbers of at least 1 stop the volume script before it deletes or dumps', t => {
  const names = [dumpOf(1), dumpOf(40)].sort()
  for (const name of Object.keys(LIMITS)) for (const wrong of ['0', '1.5', '007']) {
    const volume = volumeOf(t, names)
    const said = volume.go({ ...LIMITS, [name]: wrong })
    assert.equal(said.status, 2, `${name}=${wrong}`)
    assert.match(said.stderr, /whole numbers of at least 1/)
    assert.deepEqual(volume.there(), names)
  }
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
  const go = (keep, limit = { KEEP_DAYS: String(KEEP_DAYS.legan) }) => spawnSync('sh', [PG_BACKUP], { env: { PATH: `${bin}:/usr/bin:/bin`, RAILWAY_VOLUME_MOUNT_PATH: volume, KEEP: keep, CLOCK: seconds(), ...limit }, encoding: 'utf8' })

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
  assert.match(made.stdout.replace(/^volume used \d+%\n/m, ''), new RegExp(`^volume clock \\d+ oldest ${good}\\nbackup /legan-backups/${left[1]} sha256 [0-9a-f]{64} bytes 5\\n$`))
})

test('the timer files name commands and paths that exist', () => {
  const read = name => readFileSync(join(import.meta.dirname, 'timer', name), 'utf8')
  assert.match(read('legan-backup@.service'), /^ExecStart=\/usr\/bin\/env node ci\/ops\.mjs backup %i$/m)
  assert.match(read('legan-backup@.service'), /^RestartPreventExitStatus=3$/m)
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

test('the database volume reports whole percentages when available', t => {
  const volume = volumeOf(t, [])
  volume.df("echo 'Filesystem 1024-blocks Used Available Capacity Mounted on'; echo 'disk 1000 849 151 85% /data'")
  const said = volume.go(LIMITS)
  assert.equal(said.status, 0)
  assert.match(said.stdout, /^volume used 84%$/m)
  volume.df('exit 1')
  const silent = volume.go(LIMITS)
  assert.equal(silent.status, 0)
  assert.doesNotMatch(silent.stdout, /volume used/)
})

test('database copies warn at 70 and 85 percent and the release check shows the latest reading', async t => {
  const w = world()
  t.after(w.cleanup)
  filesHere(w, 0)
  const output = readFileSync(join(w.dir, 'railway/ssh-backup.txt'), 'utf8')
  const start = Date.now()
  const hour = DAY / 24
  t.mock.timers.enable({ apis: ['Date'], now: start })
  for (const [value, warn, hours = 0] of [[69, false], [70, true], [84, false], [85, true], [84, false, 1], [86, false, 19], [87, true, 20], [100, false, 21], [101, false, 22]]) {
    t.mock.timers.setTime(start + hours * hour)
    w.lines.length = 0
    w.put('ssh-backup.txt', `volume used ${value}%\n${output}`)
    assert.equal(await run(['db'], w.io), 0)
    assert.deepEqual(w.lines.filter(line => line.startsWith('warn')), warn ? [`warn    database   ${value}% used`] : [])
  }
  w.lines.length = 0
  assert.equal(await run(['check', '--json'], w.io), 0)
  assert.ok(JSON.parse(w.lines.at(-1)).steps.some(step => step.status === 'warn' && step.detail === '100% used, 1 hour old'))
  t.mock.timers.setTime(start + 24 * hour)
  assert.equal(await run(['check'], w.io), 0)
  assert.match(w.text(), /warn +database +100% used, 3 hours old/)
  writeFileSync(join(w.out, 'database-volume.json'), JSON.stringify({ usedPercent: 88, warnedAt: start, warnedPercent: 85 }))
  assert.equal(await run(['check'], w.io), 0)
  assert.match(w.text(), /warn +database +88% used, age unknown/)
})
