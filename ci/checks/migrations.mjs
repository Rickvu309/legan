import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { changedSince, filesAt } from '../diff.mjs'

export const summary = 'a merged migration is never edited, a new one sorts after every merged one, and one of machines takes the table of computers first'
export const fix = 'do what each line above says, and put every change to the database in a new migration.'
export const needsBase = true

const MIGRATION = /^(server\/src\/(?:modules\/[^/]+|platform)\/migrations\/)([^/]+)$/
const MACHINES = 'server/src/modules/machines/migrations/'
const LOCK = 'lock table machines_computers in exclusive mode;'

const BACK = 'Restore it with git checkout origin/main -- <file>, and put the change in a new migration.'

const lockReason = (folder, sql) => folder === MACHINES ? 'is a migration of machines' : /\bmachines_computers\b/.test(sql) ? 'names machines_computers' : null

export function check({ root, base }) {
  const problems = []
  const merged = new Map()
  const mergedIn = folder => {
    if (!merged.has(folder)) merged.set(folder, filesAt(root, base, folder).map(p => p.slice(folder.length)).sort())
    return merged.get(folder)
  }
  for (const { status, path } of changedSince(root, base)) {
    const [, folder, file] = path.match(MIGRATION) ?? []
    if (!folder) continue
    if (status === 'M') problems.push(`${path} has merged and was edited. ${BACK}`)
    else if (status === 'D') problems.push(`${path} has merged and was deleted. ${BACK}`)
    else if (status === 'A') {
      const last = mergedIn(folder).at(-1)
      if (last && file <= last) problems.push(`${path} is new but sorts before or at ${last}, which has merged. Number it after ${last}.`)
      const sql = readFileSync(join(root, path), 'utf8')
      const reason = lockReason(folder, sql)
      if (reason && !sql.startsWith(LOCK)) problems.push(`${path} ${reason}, so its first line must be "${LOCK}" A report takes that table first, and any other order can end in a deadlock during a deploy.`)
    } else problems.push(`${path} has merged and changed (${status}). ${BACK}`)
  }
  return problems
}
