import { existsSync, readFileSync } from 'node:fs'
import { chmod, mkdir, readdir, rename, rm, stat } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { CHANNEL_FILE, bytes, checkCopy, copyRoot, manifestPath, ownerOnly, readManifest, sha256, sizeOf, stamp, walk, writeManifest } from './data/files.mjs'
import { MINUTE, downloadArgs, failure, railway, sshArgs } from './data/railway.mjs'
import { UsageError, backupsFolder, guarded } from './data/report.mjs'

export const summary = 'backup db | files | check <folder>: copy the live database or files to this computer and prove the copy'

const ROOT = resolve(import.meta.dirname, '../..')
const BACKUP_LINE = /^backup \/legan-backups\/(legan-\d{8}T\d{6}Z\.dump) sha256 ([0-9a-f]{64}) bytes (\d+)$/
const ID = /^[A-Za-z0-9][A-Za-z0-9_.-]*$/
const ROWS_SCRIPT = `set -eu
PGOPTIONS='-c default_transaction_read_only=on' psql -X -At -F ' ' -v ON_ERROR_STOP=1 -c "select 'row', account_id, id, sha256, size from files_files order by id" -c "select 'total', count(*) from files_files"
`
const OPTIONS = {
  out: { type: 'string' },
  service: { type: 'string', default: 'postgres' },
  'db-volume': { type: 'string', default: 'postgres-volume' },
  'files-volume': { type: 'string', default: 'api-files' },
  json: { type: 'boolean' },
}

export async function run(argv, io) {
  let parsed
  try {
    parsed = parseArgs({ args: argv, options: OPTIONS, allowPositionals: true })
  } catch (error) {
    io.err(error.message)
    return usage(io)
  }
  const { values, positionals: [what, ...rest] } = parsed
  const env = io.env
  if (what === 'db' && !rest.length) return guarded(io, values.json, report => backupDb(report, env, backupsFolder(io, values.out), values))
  if (what === 'files' && !rest.length) return guarded(io, values.json, report => backupFiles(report, env, backupsFolder(io, values.out), values))
  if (what === 'check' && rest.length === 1) return guarded(io, values.json, report => checkFolder(report, resolve(io.cwd, rest[0])))
  return usage(io)
}

function usage(io) {
  io.err('Usage: node ci/ops.mjs backup db|files [--out <folder>] [--json]')
  io.err('       node ci/ops.mjs backup check <files folder> [--json]')
  return 2
}

async function privateFolder(folder) {
  await mkdir(folder, { recursive: true, mode: 0o700 })
  await chmod(folder, 0o700)
}

export async function backupDb(report, env, out, options) {
  await privateFolder(out)
  const dumped = await railway(sshArgs(options.service, readFileSync(join(ROOT, '.railway/pg-backup.sh'), 'utf8')), { env, timeoutMs: 10 * MINUTE })
  if (dumped.code !== 0 || dumped.timedOut) {
    report.step('failed', 'dump', failure(`railway ssh --service ${options.service}`, dumped, 10))
    return report.finish(1, 'No database dump was made.')
  }
  const line = dumped.stdout.split('\n').map(l => l.trim()).map(l => BACKUP_LINE.exec(l)).filter(Boolean).at(-1)
  if (!line) {
    report.step('failed', 'dump', 'the backup script printed no backup line')
    return report.finish(1, 'No database dump was made.')
  }
  const [, name, hash, size] = line
  report.step('ok', 'dump', `${name} on the ${options['db-volume']} volume, sha256 ${hash}, ${bytes(Number(size))}`)
  const local = join(out, name)
  const partial = `${local}.partial`
  await rm(partial, { force: true })
  const fetched = await railway(downloadArgs(options['db-volume'], `/legan-backups/${name}`, partial), { env, timeoutMs: 30 * MINUTE })
  if (fetched.code !== 0 || fetched.timedOut || !existsSync(partial)) {
    await rm(partial, { force: true })
    report.step('failed', 'download', failure('railway volume files download', fetched, 30))
    return report.finish(1, `Database dump ${name} is on the volume but was not copied here.`)
  }
  await ownerOnly(partial)
  const got = await sha256(partial)
  if (got.sha256 !== hash || got.size !== Number(size)) {
    const kept = `${local}.mismatch`
    await rename(partial, kept)
    report.step('failed', 'compare', `the copy has sha256 ${got.sha256}, ${bytes(got.size)}; the server printed ${hash}, ${bytes(Number(size))}`)
    return report.finish(1, `Database dump ${name} copied, hash differs. The copy is kept as ${kept}.`, { name, sha256: hash, path: kept })
  }
  await rename(partial, local)
  report.step('ok', 'compare', `sha256 ${got.sha256}, ${bytes(got.size)}`)
  report.step('ok', 'saved', `${local}, ${bytes(got.size)}, readable only by you`)
  return report.finish(0, `database dump ${name} copied, hash matches`, { name, sha256: hash, bytes: got.size, path: local })
}

export function parseRows(stdout) {
  const rows = []
  let total = null
  for (const raw of stdout.split('\n')) {
    const line = raw.trim()
    const row = /^row (\S+) (\S+) ([0-9a-f]{64}) (\d+)$/.exec(line)
    if (row && ID.test(row[1]) && ID.test(row[2])) rows.push({ id: row[2], key: `${row[1]}/${row[2]}`, sha256: row[3], size: Number(row[4]) })
    const count = /^total (\d+)$/.exec(line)
    if (count) total = Number(count[1])
  }
  return { rows, total }
}

async function layoutOf(folder) {
  const entries = await readdir(folder, { withFileTypes: true })
  return entries.length === 1 && entries[0].name === 'files' && entries[0].isDirectory() ? 'files' : '.'
}

export async function backupFiles(report, env, out, options) {
  await privateFolder(out)
  const queried = await railway(sshArgs(options.service, ROWS_SCRIPT), { env, timeoutMs: 5 * MINUTE })
  const { rows, total } = parseRows(queried.stdout)
  if (queried.code !== 0 || queried.timedOut || total === null || total !== rows.length) {
    const why = queried.code !== 0 || queried.timedOut ? failure(`railway ssh --service ${options.service}`, queried, 5) : `read ${rows.length} rows but the database counted ${total ?? 'none'}`
    report.step('failed', 'rows', why)
    return report.finish(1, 'No files copy was made: the file list could not be read from the database.')
  }
  report.step('ok', 'rows', `${rows.length} rows in files_files, read with a read-only query`)
  const folder = join(out, `files-${stamp()}`)
  const fetched = await railway(downloadArgs(options['files-volume'], '/files', folder), { env, timeoutMs: 60 * MINUTE })
  if (fetched.code !== 0 || fetched.timedOut || !existsSync(folder)) {
    report.step('failed', 'download', failure('railway volume files download', fetched, 60))
    if (existsSync(folder)) await ownerOnly(folder)
    return report.finish(1, 'The files folder was not copied.')
  }
  await ownerOnly(folder)
  const root = await layoutOf(folder)
  const base = copyRoot(folder, { root })
  const present = new Set(await walk(base))
  const counts = { rows: rows.length, matched: 0, missing: 0, wrong: 0 }
  for (const row of rows) {
    if (!present.has(row.key)) {
      counts.missing++
      continue
    }
    present.delete(row.key)
    const got = await sha256(join(base, row.key))
    if (got.sha256 === row.sha256 && got.size === row.size) counts.matched++
    else counts.wrong++
  }
  const extra = []
  const folders = new Map()
  for (const key of present) {
    const got = await sha256(join(base, key))
    const named = CHANNEL_FILE.exec(key)
    const where = dirname(key)
    const tally = folders.get(where) ?? { files: 0, named: 0, nameMatches: 0 }
    tally.files++
    if (named) {
      tally.named++
      if (named[1] === got.sha256) tally.nameMatches++
    }
    folders.set(where, tally)
    extra.push({ key, sha256: got.sha256, size: got.size })
  }
  const rowStatus = counts.missing || counts.wrong ? 'failed' : 'ok'
  report.step(rowStatus, 'compare', `${counts.rows} rows, ${counts.matched} matched hash and size, ${counts.missing} missing, ${counts.wrong} wrong`)
  let badNames = 0
  for (const [where, tally] of [...folders].sort(([a], [b]) => a.localeCompare(b))) {
    const named = tally.named ? `, ${tally.nameMatches} of ${tally.named} match the hash in their name` : ''
    badNames += tally.named - tally.nameMatches
    report.step(tally.named > tally.nameMatches ? 'failed' : 'ok', 'no row', `${tally.files} file${tally.files === 1 ? '' : 's'} in ${where}${named}`)
  }
  const entries = [...rows.map(row => ({ id: row.id, key: row.key, sha256: row.sha256, size: row.size })), ...extra]
  await writeManifest(folder, { version: 1, createdAt: new Date().toISOString(), root, rows: rows.length, entries })
  const size = await sizeOf(folder)
  report.step('ok', 'saved', `${folder}, ${present.size + counts.matched + counts.wrong} files, ${bytes(size)}, readable only by you; manifest ${basename(manifestPath(folder))}`)
  const extraLine = extra.length ? `, ${extra.length} without a row (${[...folders.keys()].sort().join(', ')})` : ', 0 without a row'
  const line = `files copy ${basename(folder)}: ${counts.rows} rows, ${counts.matched} matched, ${counts.missing} missing, ${counts.wrong} wrong${extraLine}`
  const failed = counts.missing || counts.wrong || badNames
  return report.finish(failed ? 1 : 0, failed ? `${line}. The copy is incomplete.` : line, { ...counts, withoutRow: extra.length, path: folder, bytes: size })
}

export async function checkFolder(report, folder) {
  if (!existsSync(folder) || !(await stat(folder)).isDirectory()) throw new UsageError(`No folder at ${folder}.`)
  if (!existsSync(manifestPath(folder))) throw new UsageError(`No manifest at ${manifestPath(folder)}. Only a copy made by backup files has one.`)
  const manifest = await readManifest(folder)
  const result = await checkCopy(copyRoot(folder, manifest), manifest.entries)
  return finishCheck(report, basename(folder), result)
}

export function finishCheck(report, name, result) {
  const bad = result.missing || result.wrong
  report.step(bad ? 'failed' : 'ok', 'check', `${result.checked} in the manifest, ${result.matched} matched hash and size, ${result.missing} missing, ${result.wrong} wrong, ${result.unlisted} not in the manifest`)
  const line = `files copy ${name}: ${result.matched} of ${result.checked} match the manifest`
  return report.finish(bad ? 1 : 0, bad ? `${line}. The copy is damaged.` : line, result)
}
