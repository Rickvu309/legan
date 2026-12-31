import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { changedSince, filesAt } from '../diff.mjs'

export const summary = 'a merged migration is never edited, a new one sorts after every merged one, and one that needs the computers takes their table first'
export const fix = 'restore the merged file with git checkout origin/main -- <file>, and put the change in a new migration numbered after the last one in its module. A new migration that is told to lock the computers gets that line as its first one.'
export const needsBase = true

const MIGRATION = /^(server\/src\/(?:modules\/[^/]+|platform)\/migrations\/)([^/]+)$/
const MACHINES = 'server/src/modules/machines/migrations/'
const LOCK = 'lock table machines_computers in exclusive mode;'

const needsComputers = (folder, sql) => /\bmachines_computers\b/.test(sql) || (folder === MACHINES && /\b(?:alter|drop)\s+table\b/i.test(sql))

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
    if (status === 'M') problems.push(`${path} has merged and was edited.`)
    else if (status === 'D') problems.push(`${path} has merged and was deleted.`)
    else if (status === 'A') {
      const last = mergedIn(folder).at(-1)
      if (last && file <= last) problems.push(`${path} is new but sorts before or at ${last}, which has merged. Number it after ${last}.`)
      const sql = readFileSync(join(root, path), 'utf8')
      if (needsComputers(folder, sql) && !sql.startsWith(LOCK)) problems.push(`${path} needs the table of computers, but its first line isn’t "${LOCK}". A report takes that table first, so any other order can end in a deadlock during a deploy.`)
    } else problems.push(`${path} has merged and changed (${status}).`)
  }
  return problems
}
