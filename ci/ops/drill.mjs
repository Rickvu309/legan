import { existsSync, readFileSync } from 'node:fs'
import { chmod, cp, mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { checkCopy, copyRoot, manifestPath, readManifest, sha256 } from './data/files.mjs'
import { MINUTE, failure, railway, sshArgs } from './data/railway.mjs'
import { UsageError, backupsFolder, guarded } from './data/report.mjs'

export const summary = 'restore the newest database dump and the newest local files copy into scratch places and check them'

const ROOT = resolve(import.meta.dirname, '../..')
const DUMP = /^legan-\d{8}T\d{6}Z\.dump$/
const OPTIONS = {
  out: { type: 'string' },
  service: { type: 'string', default: 'postgres' },
  dump: { type: 'string' },
  files: { type: 'string' },
  only: { type: 'string' },
  json: { type: 'boolean' },
}

export async function run(argv, io) {
  let values
  try {
    ;({ values } = parseArgs({ args: argv, options: OPTIONS }))
  } catch (error) {
    io.err(error.message)
    return usage(io)
  }
  if (values.only && !['db', 'files'].includes(values.only)) return usage(io)
  if (values.dump && !DUMP.test(values.dump)) {
    io.err('--dump takes a dump name such as legan-20261218T101500Z.dump')
    return 2
  }
  return guarded(io, values.json, async report => {
    const out = backupsFolder(io, values.out)
    const results = []
    if (values.only !== 'files') results.push(await drillDb(report, io.env, out, values))
    if (values.only !== 'db') results.push(await drillFiles(report, values.files ? resolve(io.cwd, values.files) : await newestCopy(out)))
    const failed = results.filter(r => !r.ok)
    const said = results.map(r => r.line).join('; ')
    return report.finish(failed.length ? 1 : 0, failed.length ? `drill failed: ${said}` : `drill ok: ${said}`)
  })
}

function usage(io) {
  io.err('Usage: node ci/ops.mjs drill [--only db|files] [--dump <name>] [--files <folder>] [--out <folder>] [--json]')
  return 2
}

export function parseDrill(stdout) {
  const lines = stdout.split('\n').map(l => l.trim()).filter(Boolean)
  const file = lines.map(l => /^drill file (\S+) sha256 ([0-9a-f]{64})$/.exec(l)).find(Boolean)
  const header = lines.indexOf('table rows_in_backup rows_live_now')
  const tables = []
  if (header >= 0) {
    for (const line of lines.slice(header + 1)) {
      const row = /^(\S+) (\d+|-) (\d+|-)$/.exec(line)
      if (!row) break
      tables.push({ table: row[1], backup: row[2] === '-' ? null : Number(row[2]), live: row[3] === '-' ? null : Number(row[3]) })
    }
  }
  const last = lines.at(-1) ?? ''
  return {
    name: file ? basename(file[1]) : null,
    sha256: file?.[2] ?? null,
    tables,
    ok: last.startsWith('drill ok'),
    migrations: Number(/with (\d+) applied migrations/.exec(last)?.[1] ?? 0),
  }
}

async function drillDb(report, env, out, options) {
  const script = readFileSync(join(ROOT, '.railway/pg-restore-drill.sh'), 'utf8')
  const result = await railway(sshArgs(options.service, script, options.dump ? [`/legan-backups/${options.dump}`] : []), { env, timeoutMs: 15 * MINUTE })
  const drill = parseDrill(result.stdout)
  if (result.code !== 0 || result.timedOut || !drill.ok) {
    const why = result.code !== 0 || result.timedOut ? failure(`railway ssh --service ${options.service}`, result, 15) : 'the drill did not end with drill ok'
    report.step('failed', 'db', why)
    return { ok: false, line: `database dump ${drill.name ?? options.dump ?? 'newest'} did not restore` }
  }
  const same = drill.tables.filter(t => t.backup === t.live)
  const grew = drill.tables.filter(t => t.backup !== null && t.live !== null && t.live > t.backup)
  const odd = drill.tables.filter(t => !same.includes(t) && !grew.includes(t))
  report.step('ok', 'db', `${drill.name} restored into a scratch database with ${drill.migrations} migrations and dropped`)
  report.step(odd.length ? 'look' : 'ok', 'tables', `${drill.tables.length} tables, ${same.length} same as live, ${grew.length} grew since the dump${odd.length ? `, ${odd.length} need a look: ${odd.map(t => t.table).join(', ')}` : ''}`)
  const local = join(out, drill.name)
  if (!existsSync(local)) report.step('skipped', 'local', 'no copy of this dump on this computer, so its hash was not compared')
  else {
    const got = await sha256(local)
    if (got.sha256 !== drill.sha256) {
      report.step('failed', 'local', `your copy has sha256 ${got.sha256}, the volume's has ${drill.sha256}`)
      return { ok: false, line: `database dump ${drill.name} restored, but your local copy differs` }
    }
    report.step('ok', 'local', `your copy has the same sha256 ${drill.sha256}`)
  }
  return { ok: true, line: `database dump ${drill.name} restored with ${drill.tables.length} tables` }
}

async function newestCopy(out) {
  const names = existsSync(out) ? await readdir(out) : []
  const copies = names.filter(n => /^files-\d{8}T\d{6}Z$/.test(n) && names.includes(`${n}.manifest.json`)).sort()
  return copies.length ? join(out, copies.at(-1)) : null
}

async function drillFiles(report, folder) {
  if (!folder || !existsSync(manifestPath(folder))) {
    report.step('failed', 'files', folder ? `no manifest at ${manifestPath(folder)}` : 'no local files copy with a manifest; run backup files first')
    return { ok: false, line: 'no files copy to restore' }
  }
  if (!existsSync(folder)) throw new UsageError(`No folder at ${folder}.`)
  const manifest = await readManifest(folder)
  const scratch = await mkdtemp(join(tmpdir(), 'legan-drill-'))
  try {
    await chmod(scratch, 0o700)
    const target = join(scratch, 'files')
    await cp(copyRoot(folder, manifest), target, { recursive: true, errorOnExist: true, force: false })
    const result = await checkCopy(target, manifest.entries)
    const bad = result.missing || result.wrong
    report.step(bad ? 'failed' : 'ok', 'files', `${basename(folder)} restored into a scratch folder: ${result.matched} of ${result.checked} match, ${result.missing} missing, ${result.wrong} wrong`)
    return { ok: !bad, line: `files copy ${basename(folder)} restored with ${result.matched} of ${result.checked} files matching` }
  } finally {
    await rm(scratch, { recursive: true, force: true })
  }
}
