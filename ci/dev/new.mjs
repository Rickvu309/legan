import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { filesAt } from '../diff.mjs'

export const summary = 'write the next numbered migration of a server module, after every merged one'

const USAGE = `Usage: node ci/dev.mjs new migration <module> <name> [--json]

Writes server/src/modules/<module>/migrations/NNN_<name>.sql (or server/src/platform/migrations for platform), numbered
after every migration in that folder on origin/main and in this worktree. Run git fetch first so origin/main is new.
It refuses while this branch holds a new migration that sorts at or before a merged one, because ci/checks/migrations
fails on that: rename that file first. <name> is lower case letters, digits and underscores.`

const NAME = /^[a-z0-9_]+$/
const FILE = /^(\d{3})_[a-z0-9_]+\.sql$/
const root = resolve(import.meta.dirname, '../..')

export function ownedTables(yaml) {
  const inline = /^owns_tables:\s*\[([^\]]*)\]/m.exec(yaml)
  if (inline) return inline[1].split(',').map(table => table.trim()).filter(Boolean)
  const lines = yaml.split('\n')
  const start = lines.findIndex(line => /^owns_tables:\s*$/.test(line))
  if (start < 0) return []
  const tables = []
  for (const line of lines.slice(start + 1)) {
    const item = /^\s+-\s*(\S+)\s*$/.exec(line)
    if (!item) break
    tables.push(item[1])
  }
  return tables
}

export function newMigration({ root, module, name, ref = 'origin/main' }) {
  if (!NAME.test(name ?? '')) throw Object.assign(new Error(`"${name}" is not a migration name; use lower case letters, digits and underscores`), { code: 2 })
  const pack = module === 'platform' ? 'server/src/platform' : `server/src/modules/${module}`
  if (!/^[a-z][a-z0-9-]*$/.test(module ?? '') || !existsSync(join(root, pack, 'pack.yml'))) {
    const known = readdirSync(join(root, 'server/src/modules')).filter(m => existsSync(join(root, 'server/src/modules', m, 'pack.yml')))
    throw Object.assign(new Error(`no server module ${module}; it is one of platform, ${known.join(', ')}`), { code: 2 })
  }
  const folder = `${pack}/migrations`
  const merged = filesAt(root, ref, folder).map(path => path.slice(folder.length + 1)).filter(file => FILE.test(file)).sort()
  const here = existsSync(join(root, folder)) ? readdirSync(join(root, folder)).filter(file => FILE.test(file)).sort() : []
  const last = merged.at(-1)
  const behind = here.filter(file => !merged.includes(file) && last && file <= last)
  if (behind.length) throw Object.assign(new Error(`${behind.map(file => `${folder}/${file}`).join(', ')} is new but sorts at or before ${last}, which has merged on ${ref}. Rename it after ${last} first.`), { code: 1 })
  const highest = Math.max(0, ...[...merged, ...here].map(file => Number(FILE.exec(file)[1])))
  const file = `${folder}/${String(highest + 1).padStart(3, '0')}_${name}.sql`
  mkdirSync(join(root, folder), { recursive: true })
  writeFileSync(join(root, file), '', { flag: 'wx' })
  const owns = ownedTables(readFileSync(join(root, pack, 'pack.yml'), 'utf8'))
  return { file, after: last ?? null, pack: `${pack}/pack.yml`, owns, prefix: `${module}_` }
}

export async function run(argv, io) {
  let parsed
  try {
    parsed = parseArgs({ args: argv, allowPositionals: true, options: { json: { type: 'boolean' }, help: { type: 'boolean' } } })
  } catch (error) {
    io.err(`${error.message}\n\n${USAGE}`)
    return 2
  }
  const { values, positionals: [kind, module, name, ...extra] } = parsed
  if (values.help) {
    io.out(USAGE)
    return 0
  }
  if (kind !== 'migration' || extra.length) {
    io.err(USAGE)
    return 2
  }
  try {
    const made = newMigration({ root, module, name })
    if (values.json) io.out(JSON.stringify(made))
    else io.out([
      `wrote ${made.file}${made.after ? `, after ${made.after} on origin/main` : ''}`,
      `next: write the SQL. Prefix every new table with ${made.prefix} and list it under owns_tables in ${made.pack} (now: ${made.owns.join(', ') || 'none'}).`,
    ].join('\n'))
    return 0
  } catch (error) {
    io.err(error.message)
    return error.code === 1 ? 1 : 2
  }
}
