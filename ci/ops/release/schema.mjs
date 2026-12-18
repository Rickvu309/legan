import { execFileSync } from 'node:child_process'
import { destructive, marked } from '../../checks/destructive.mjs'
import { MINUTE } from './platform.mjs'

const gitIn = root => (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 }).trim()

export const MIGRATION = /^server\/src\/(?:modules\/[^/]+|platform)\/migrations\/[^/]+\.sql$/
const DUMP = /^legan-(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z\.dump$/
const BACKUP_FRESH_MS = 24 * 60 * MINUTE

export function migrationsBetween(root, from, to) {
  return gitIn(root)('diff', '--name-only', '--no-renames', '--diff-filter=A', from, to).split('\n').filter(file => MIGRATION.test(file))
}

const statements = sql => sql.replace(/'(?:[^']|'')*'/g, "''").replace(/"(?:[^"]|"")*"/g, 'x').toLowerCase().split(';').map(s => s.trim().replace(/\s+/g, ' '))
const requiredColumn = s => /^alter table\b/.test(s) && /\badd\b/.test(s) && /\bnot null\b/.test(s) && !/\bdefault\b/.test(s)

export function schemaSince(root, from, to) {
  const git = gitIn(root)
  const added = migrationsBetween(root, from, to)
  const decided = marked(git('log', '--format=%B', `${from}..${to}`))
  return added.map(path => {
    const sql = git('show', `${to}:${path}`)
    const unsafe = [...(decided.has(path) ? ['is marked Destructive-migration'] : []), ...destructive(sql)]
    return { path, unsafe, requiredColumn: statements(sql).some(requiredColumn) }
  })
}

export function backupProblem(name, now, reason) {
  if (!name) return `${reason}: take one with node ci/ops.mjs backup db, then pass --backup-taken <the dump name it printed>`
  const m = name.match(DUMP)
  if (!m) return `--backup-taken ${name} is not a dump name like legan-20261218T090000Z.dump`
  const taken = Date.UTC(m[1], m[2] - 1, m[3], m[4], m[5], m[6])
  if (taken > now + 5 * MINUTE) return `--backup-taken ${name} is in the future`
  if (now - taken > BACKUP_FRESH_MS) return `--backup-taken ${name} is more than 24 hours old: take a new backup`
  return null
}
