import { changedSince, filesAt } from '../diff.mjs'

export const summary = 'a merged migration is never edited, and a new one sorts after every merged one'
export const fix = 'restore the merged file with git checkout origin/main -- <file>, and put the change in a new migration numbered after the last one in its module.'
export const needsBase = true

const MIGRATION = /^(server\/src\/(?:modules\/[^/]+|platform)\/migrations\/)([^/]+)$/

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
    } else problems.push(`${path} has merged and changed (${status}).`)
  }
  return problems
}
