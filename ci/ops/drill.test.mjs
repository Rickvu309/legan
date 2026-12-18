import assert from 'node:assert/strict'
import { readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { run as backup } from './backup.mjs'
import { run } from './drill.mjs'
import { DUMP, world } from './data/fixtures/world.mjs'

const scratches = () => readdirSync(tmpdir()).filter(n => n.startsWith('legan-drill-')).length

async function backedUp() {
  const w = world()
  assert.equal(await backup(['db'], w.io), 0)
  assert.equal(await backup(['files'], w.io), 0)
  w.lines.length = 0
  return w
}

test('drill restores the newest dump and the newest files copy, then cleans up', async t => {
  const w = await backedUp()
  t.after(w.cleanup)
  const before = scratches()
  assert.equal(await run([], w.io), 0)
  assert.match(w.lines.at(-1), new RegExp(`^drill ok: database dump ${DUMP} restored with 3 tables; files copy files-\\d{8}T\\d{6}Z restored with 4 of 4 files matching$`))
  assert.match(w.text(), /ok +tables +3 tables, 2 same as live, 1 grew since the dump/)
  assert.match(w.text(), /ok +local +your copy has the same sha256/)
  assert.equal(scratches(), before)
  assert.deepEqual(w.calls().at(-1).slice(0, 3), ['ssh', '--service', 'postgres'])
})

test('drill passes a named dump to the script', async t => {
  const w = await backedUp()
  t.after(w.cleanup)
  assert.equal(await run(['--only', 'db', '--dump', DUMP], w.io), 0)
  assert.deepEqual(w.calls().at(-1), ['script-args', `/legan-backups/${DUMP}`])
})

test('drill fails unless the script ends with drill ok', async t => {
  const w = await backedUp()
  t.after(w.cleanup)
  w.drill('pg_restore: error: could not read input file')
  assert.equal(await run(['--only', 'db'], w.io), 1)
  assert.match(w.lines.at(-1), /^drill failed: database dump legan-.* did not restore$/)
})

test('drill fails when the local dump differs from the one it restored', async t => {
  const w = await backedUp()
  t.after(w.cleanup)
  writeFileSync(join(w.out, DUMP), 'damaged')
  assert.equal(await run(['--only', 'db'], w.io), 1)
  assert.match(w.text(), /failed +local +your copy has sha256/)
})

test('drill flags tables whose rows went down', async t => {
  const w = await backedUp()
  t.after(w.cleanup)
  w.put('ssh-drill.txt', `drill file /x/${DUMP} sha256 ${w.sha(w.dump)}\ntable rows_in_backup rows_live_now\nfiles_files 3 1\nruns_runs 2 -\ndrill ok: the backup restored into legan_restore_drill with 12 applied migrations, and legan_restore_drill was dropped\n`)
  assert.equal(await run(['--only', 'db'], w.io), 0)
  assert.match(w.text(), /look +tables +2 tables, 0 same as live, 0 grew since the dump, 2 need a look: files_files, runs_runs/)
})

test('drill fails the files half on a damaged copy', async t => {
  const w = await backedUp()
  t.after(w.cleanup)
  const folder = join(w.out, readdirSync(w.out).find(n => /^files-\d{8}T\d{6}Z$/.test(n)))
  writeFileSync(join(folder, 'acct_01A/file_01A'), 'x')
  assert.equal(await run(['--only', 'files'], w.io), 1)
  assert.match(w.text(), /failed +files +files-.* restored into a scratch folder: 3 of 4 match, 0 missing, 1 wrong/)
})

test('drill files with no copy says to run backup files first', async t => {
  const w = world()
  t.after(w.cleanup)
  assert.equal(await run(['--only', 'files'], w.io), 1)
  assert.match(w.text(), /run backup files first/)
})
