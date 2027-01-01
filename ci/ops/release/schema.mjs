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
const ADDED_COLUMN = /\badd (?!constraint\b|check\b)(.*?)(?=\b(?:add|alter|drop)\b|$)/g
const requiredColumn = s => /^alter table\b/.test(s) && [...s.matchAll(ADDED_COLUMN)].some(([, column]) => /(?<!\bis )\bnot null\b/.test(column) && !/\b(?:default|generated)\b/.test(column))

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

const FUNCTION_BODY = /(\bcreate\s+(?:or\s+replace\s+)?(?:function|procedure)\b[^;$]*)(\$\w*\$)[\s\S]*?\2/gi
const LOSSES = [
  { name: 'deletes rows', test: s => /\bdelete\s+from\b|\btruncate\b/.test(s) },
  { name: 'changes the type of a column', test: s => /^alter\s+table\b.*\balter\s+(?:column\s+)?\S+\s+(?:set\s+data\s+)?type\b/.test(s) },
  { name: 'runs generated SQL', test: s => /\bexecute\s+(?!function\b|procedure\b|on\b)/.test(s) },
  { name: 'adds a required column with no default', test: requiredColumn },
]

export function losses(sql) {
  const flat = sql.replace(FUNCTION_BODY, '$1').replace(/'(?:[^']|'')*'/g, "''").replace(/\b(?:begin|then|else|loop)\b/gi, ';')
  return [...destructive(flat), ...LOSSES.filter(rule => statements(flat).some(rule.test)).map(rule => rule.name)]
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
