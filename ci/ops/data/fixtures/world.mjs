import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { stamp } from '../files.mjs'

const FAKE = join(import.meta.dirname, 'fake-railway.mjs')
export const DUMP = `legan-${stamp(new Date(Date.now() - 3_600_000))}.dump`
export const CONTENT_MARK = 'planted-content-never-printed'
const sha = body => createHash('sha256').update(body).digest('hex')

export function world() {
  const dir = mkdtempSync(join(tmpdir(), 'legan-ops-test-'))
  const bin = join(dir, 'bin')
  const fake = join(dir, 'railway')
  const home = join(dir, 'home')
  mkdirSync(bin)
  mkdirSync(fake)
  mkdirSync(home)
  writeFileSync(join(bin, 'railway'), `#!/bin/sh\nexec "${process.execPath}" "${FAKE}" "$@"\n`, { mode: 0o755 })
  const env = { PATH: `${bin}:${dirname(process.execPath)}:/usr/bin:/bin`, HOME: home, FAKE_RAILWAY: fake }
  const lines = []
  const io = { out: line => lines.push(line), err: line => lines.push(line), env, cwd: dir }
  const put = (path, body) => {
    const full = join(fake, path)
    mkdirSync(dirname(full), { recursive: true })
    writeFileSync(full, body)
  }
  const dump = Buffer.from(`PGDMP ${CONTENT_MARK} `.repeat(50))
  const files = [
    { account: 'acct_01A', id: 'file_01A', body: `${CONTENT_MARK} one` },
    { account: 'acct_01A', id: 'file_01B', body: `${CONTENT_MARK} two` },
    { account: 'acct_01B', id: 'file_01C', body: `${CONTENT_MARK} three` },
  ]
  const raw = `${CONTENT_MARK} raw mail`
  const w = {
    dir, env, io, lines, home, out: join(home, 'legan-backups'),
    put,
    text: () => lines.join('\n'),
    calls: () => readFileSync(join(fake, 'calls.jsonl'), 'utf8').trim().split('\n').map(l => JSON.parse(l)),
    rows(list = files, total = list.length) {
      put('ssh-rows.txt', `${list.map(f => `row ${f.account} ${f.id} ${sha(f.body)} ${Buffer.byteLength(f.body)}`).join('\n')}\ntotal ${total}\n`)
    },
    volumeFile(key, body) {
      put(join('volumes/api-files/files', key), body)
    },
    backupLine(hash = sha(dump), size = dump.length) {
      put('ssh-backup.txt', `pg_dump: some notice\nbackup /legan-backups/${DUMP} sha256 ${hash} bytes ${size}\n`)
    },
    dumpOnVolume(body = dump) {
      put(join('volumes/postgres-volume/legan-backups', DUMP), body)
    },
    drill(last = 'drill ok: the backup restored into legan_restore_drill with 12 applied migrations, and legan_restore_drill was dropped') {
      put('ssh-drill.txt', [
        `drill file /var/lib/postgresql/data/legan-backups/${DUMP} sha256 ${sha(dump)}`,
        'table rows_in_backup rows_live_now',
        'files_files 3 3', 'runs_runs 12 14', 'platform_migrations 12 12',
        last,
      ].join('\n') + '\n')
    },
    files, raw, dump, sha,
    cleanup: () => rmSync(dir, { recursive: true, force: true }),
  }
  w.rows()
  for (const f of files) w.volumeFile(`${f.account}/${f.id}`, f.body)
  w.volumeFile(`channels/email/${sha(raw)}.eml`, raw)
  w.backupLine()
  w.dumpOnVolume()
  w.drill()
  return w
}
