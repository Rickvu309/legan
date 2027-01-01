import { existsSync, readFileSync } from 'node:fs'
import { chmod, mkdir, rename, rm, stat } from 'node:fs/promises'
import { basename, join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { erasedSince, forgetErased, readErased } from './data/erased.mjs'
import { bytes, checkCopy, copiesIn, copyRoot, isAhead, manifestPath, newestCopies, ownerOnly, pruneCopies, readManifest, sha256, sizeOf, stamp, timeOf, walk, writeManifest } from './data/files.mjs'
import days from '../../site/src/copy-days.json' with { type: 'json' }
import { MINUTE, downloadArgs, failure, railway, sshArgs } from './data/railway.mjs'
import { recordVolume, showVolume } from './data/volume.mjs'
import { UsageError, backupsFolder, guarded } from './data/report.mjs'

export const summary = 'backup db | files | check [<folder>]: copy the live database or files to this computer, prove a copy, or show how old the newest are'

const PROMISED_DAYS = { files: days.fileCopyDays, legan: days.databaseCopyDays }
const EARLY_DAYS = 5
export const KEEP_DAYS = { files: PROMISED_DAYS.files - EARLY_DAYS, legan: PROMISED_DAYS.legan - EARLY_DAYS }
const KEEP_ERASED_DAYS = days.erasedAccountDays - EARLY_DAYS
const LAST_COPY_DAYS = { files: PROMISED_DAYS.files - 2, legan: PROMISED_DAYS.legan - 2 }
const LEFTOVER_DAYS = 7
const pgBackup = () => `CLOCK=${Math.floor(Date.now() / 1000)}\nKEEP=${days.databaseCopiesOnServer}\nKEEP_DAYS=${KEEP_DAYS.legan}\nLAST_COPY_DAYS=${LAST_COPY_DAYS.legan}\n${readFileSync(join(import.meta.dirname, '../../.railway/pg-backup.sh'), 'utf8')}`
const FRESH_DAYS = 2
const COPIED_BUT_WRONG_DATE = 3
const AHEAD = 'is dated in the future or on no real day, so nobody knows its age. Look at it, then remove it by hand'
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
const BACKUP_LINE = /^backup \/legan-backups\/(legan-\d{8}T\d{6}Z\.dump) sha256 ([0-9a-f]{64}) bytes (\d+)$/
const ID = /^[A-Za-z0-9][A-Za-z0-9_.-]*$/
const ROWS_SCRIPT = `set -eu
echo "volume clock $(date +%s)"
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
  if (what === 'check' && !rest.length) return guarded(io, values.json, report => checkAge(report, backupsFolder(io, values.out)))
  if (what === 'check' && rest.length === 1) return guarded(io, values.json, report => checkFolder(report, resolve(io.cwd, rest[0])))
  return usage(io)
}

function usage(io) {
  io.err('Usage: node ci/ops.mjs backup db|files [--out <folder>] [--json]')
  io.err('       node ci/ops.mjs backup check [<files folder>] [--out <folder>] [--json]')
  return 2
}

async function openBackups(out) {
  await mkdir(out, { recursive: true, mode: 0o700 })
  await chmod(out, 0o700)
  await readErased(out)
}

function saidByServer(stdout) {
  const lines = stdout.split('\n').map(line => line.trim())
  const [, seconds, oldest] = lines.map(line => /^volume clock (\d+)(?: oldest (\S+))?$/.exec(line)).find(Boolean) ?? []
  const at = timeOf(oldest ?? '')
  return {
    clock: seconds ? Number(seconds) * 1000 : null,
    oldest: oldest === 'none' ? Infinity : Number.isFinite(at) ? at : null,
    ahead: lines.flatMap(line => /^volume ahead (\S+)$/.exec(line)?.[1] ?? []),
  }
}

const copiesAhead = async out => (await copiesIn(out)).filter(copy => isAhead(copy) && !copy.name.endsWith('.manifest.json')).map(({ name }) => name)

async function deleteOld(report, out, server) {
  const now = Date.now()
  if (server.clock !== null && Math.abs(server.clock - now) > DAY) {
    report.step('failed', 'delete', `nothing was deleted: the clock of this computer says ${new Date(now).toISOString()}, the server’s ${new Date(server.clock).toISOString()}`)
    return { clockIsWrong: true, late: '' }
  }
  const deleted = await pruneCopies(out, copy => now - copy.at > (copy.leftover ? LEFTOVER_DAYS : (copy.newest ? LAST_COPY_DAYS : KEEP_DAYS)[copy.kind]) * DAY)
  if (deleted) report.step('ok', 'deleted', `${deleted} ${deleted === 1 ? 'copy' : 'copies'} older than ${Math.max(...Object.values(KEEP_DAYS))} days or unfinished for ${LEFTOVER_DAYS}`)
  const ahead = [...await copiesAhead(out), ...server.ahead.map(name => `${name} on the volume`)]
  for (const name of ahead) report.step('failed', 'date', `${name} ${AHEAD}`)
  const oldest = ahead.length ? -Infinity : Math.min(server.oldest ?? -Infinity, (await copiesIn(out))[0]?.at ?? Infinity)
  await forgetErased(out, (at, erased) => now - at > KEEP_ERASED_DAYS * DAY && (!erased || oldest > at))
  return { clockIsWrong: false, late: ahead.length ? `. ${ahead.length} ${ahead.length === 1 ? 'copy has' : 'copies have'} a wrong date` : '' }
}

async function askThenDelete(report, env, out, args, minutes) {
  let answer
  try {
    answer = await railway(args, { env, timeoutMs: minutes * MINUTE })
  } catch (error) {
    await deleteOld(report, out, saidByServer(''))
    throw error
  }
  const server = saidByServer(answer.stdout)
  return { answer, clock: server.clock, ...await deleteOld(report, out, server) }
}

export async function backupDb(report, env, out, options) {
  await openBackups(out)
  const { answer: dumped, clock, late } = await askThenDelete(report, env, out, sshArgs(options.service, pgBackup()), 10)
  await recordVolume(report, out, dumped.stdout, clock)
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
  return report.finish(late ? COPIED_BUT_WRONG_DATE : 0, `database dump ${name} copied, hash matches${late}`, { name, sha256: hash, bytes: got.size, path: local })
}

export function parseRows(stdout) {
  const rows = []
  let total = null
  for (const raw of stdout.split('\n')) {
    const line = raw.trim()
    const row = /^row (\S+) (\S+) ([0-9a-f]{64}) (\d+)$/.exec(line)
    if (row && ID.test(row[1]) && ID.test(row[2])) rows.push({ account: row[1], id: row[2], key: `${row[1]}/${row[2]}`, sha256: row[3], size: Number(row[4]) })
    const count = /^total (\d+)$/.exec(line)
    if (count) total = Number(count[1])
  }
  return { rows, total }
}

export async function backupFiles(report, env, out, options) {
  await openBackups(out)
  const { answer: queried, clockIsWrong, late } = await askThenDelete(report, env, out, sshArgs(options.service, ROWS_SCRIPT), 5)
  if (clockIsWrong) return report.finish(1, 'No files copy was made: its name would carry the wrong time.')
  const { rows, total } = parseRows(queried.stdout)
  if (queried.code !== 0 || queried.timedOut || total === null || total !== rows.length) {
    const why = queried.code !== 0 || queried.timedOut ? failure(`railway ssh --service ${options.service}`, queried, 5) : `read ${rows.length} rows but the database counted ${total ?? 'none'}`
    report.step('failed', 'rows', why)
    return report.finish(1, 'No files copy was made: the file list could not be read from the database.')
  }
  report.step('ok', 'rows', `${rows.length} rows in files_files, read with a read-only query`)
  const folder = join(out, `files-${stamp()}`)
  const partial = `${folder}.partial`
  await mkdir(partial, { mode: 0o700 })
  for (const account of new Set(rows.map(row => row.account))) {
    const target = join(partial, account)
    const fetched = await railway(downloadArgs(options['files-volume'], `/files/${account}`, target), { env, timeoutMs: 60 * MINUTE })
    if (fetched.code !== 0 || fetched.timedOut || !existsSync(target)) {
      await rm(partial, { recursive: true, force: true })
      report.step('failed', 'download', failure('railway volume files download', fetched, 60))
      return report.finish(1, 'The files were not copied.')
    }
  }
  await ownerOnly(partial)
  const present = new Set(await walk(partial))
  const counts = { rows: rows.length, matched: 0, missing: 0, wrong: 0 }
  for (const row of rows) {
    if (!present.delete(row.key)) {
      counts.missing++
      continue
    }
    const got = await sha256(join(partial, row.key))
    if (got.sha256 === row.sha256 && got.size === row.size) counts.matched++
    else counts.wrong++
  }
  const extra = []
  for (const key of present) extra.push({ key, ...await sha256(join(partial, key)) })
  const failed = counts.missing || counts.wrong
  report.step(failed ? 'failed' : 'ok', 'compare', `${counts.rows} rows, ${counts.matched} matched hash and size, ${counts.missing} missing, ${counts.wrong} wrong`)
  if (extra.length) report.step('ok', 'no row', `${extra.length} file${extra.length === 1 ? '' : 's'} without a row`)
  const size = await sizeOf(partial)
  const result = { ...counts, withoutRow: extra.length, path: failed ? partial : folder, bytes: size }
  const line = `files copy ${basename(result.path)}: ${counts.rows} rows, ${counts.matched} matched, ${counts.missing} missing, ${counts.wrong} wrong`
  if (failed) return report.finish(1, `${line}. The copy is incomplete and does not count.`, result)
  const entries = [...rows.map(row => ({ id: row.id, key: row.key, sha256: row.sha256, size: row.size })), ...extra]
  await writeManifest(folder, { version: 1, createdAt: new Date().toISOString(), root: '.', rows: rows.length, entries })
  await rename(partial, folder)
  report.step('ok', 'saved', `${folder}, ${entries.length} files, ${bytes(size)}, readable only by you; manifest ${basename(manifestPath(folder))}`)
  return report.finish(late ? COPIED_BUT_WRONG_DATE : 0, `${line}${late}`, result)
}

async function checkAge(report, out) {
  await showVolume(report, out)
  const newest = await newestCopies(out)
  const said = []
  let bad = false
  for (const [step, what, copy] of [['files', 'files copy', newest.files], ['db', 'database dump', newest.dump]]) {
    if (!copy) {
      bad = true
      report.step('failed', step, `no copy in ${out}`)
      said.push(`no ${what}`)
      continue
    }
    const age = Date.now() - copy.at
    const hours = Math.floor(age / HOUR)
    const old = age > FRESH_DAYS * DAY
    bad ||= old
    report.step(old ? 'failed' : 'ok', step, `${copy.name}, ${hours} hours old${old ? `, older than ${FRESH_DAYS} days` : ''}`)
    said.push(`newest ${what} ${hours} hours old`)
  }
  const late = (await copiesIn(out)).filter(copy => !copy.name.endsWith('.manifest.json') && Date.now() - copy.at > PROMISED_DAYS[copy.kind] * DAY)
  for (const { name, kind, at } of late) report.step('failed', 'age', `${name}, ${Math.floor((Date.now() - at) / DAY)} days old, older than the ${PROMISED_DAYS[kind]} days we promise`)
  if (late.length) said.push(`${late.length} ${late.length === 1 ? 'copy' : 'copies'} older than we promise`)
  const ahead = await copiesAhead(out)
  for (const name of ahead) report.step('failed', 'date', `${name} ${AHEAD}`)
  if (ahead.length) said.push(`${ahead.length} with a wrong date`)
  const ages = (await erasedSince(out)).map(at => Math.floor((Date.now() - at) / DAY))
  const listed = ages.filter(age => age >= days.erasedAccountDays)
  const undated = ages.filter(Number.isNaN).length
  if (undated) {
    report.step('failed', 'erased', `${undated} of the accounts in the list of erased accounts ${undated === 1 ? 'has' : 'have'} no readable time, so no run takes ${undated === 1 ? 'it' : 'them'} off the list`)
    said.push(`${undated} erased ${undated === 1 ? 'account' : 'accounts'} listed without a readable time`)
  }
  if (listed.length) {
    report.step('failed', 'erased', `${listed.length} of the accounts in the list of erased accounts ${listed.length === 1 ? 'has' : 'have'} been there longer than the ${days.erasedAccountDays} days we promise, the longest for ${Math.max(...listed)} days`)
    said.push(`${listed.length} erased ${listed.length === 1 ? 'account' : 'accounts'} listed longer than we promise`)
  }
  return report.finish(bad || late.length || ahead.length || listed.length || undated ? 1 : 0, said.join(', '), { files: newest.files, dump: newest.dump, late: late.map(({ name, at }) => ({ name, at })) })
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
