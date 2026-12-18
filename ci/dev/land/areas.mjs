import { changes } from '../../changes.mjs'

export const lanesOf = paths => changes(paths).lanes

export function sharedLanes(ours, theirs) {
  const mine = new Set(lanesOf(ours))
  return lanesOf(theirs).filter(lane => mine.has(lane))
}

export function newerInArea(git, { base, main, head }) {
  const ours = git('diff', '--name-only', '--no-renames', base, head).split('\n').filter(Boolean)
  const commits = git('log', '--reverse', '--format=%H%x09%s', `${base}..${main}`).split('\n').filter(Boolean)
  return commits.flatMap(line => {
    const [sha, subject] = line.split('\t')
    const theirs = git('diff', '--name-only', '--no-renames', `${sha}^`, sha).split('\n').filter(Boolean)
    const lanes = sharedLanes(ours, theirs)
    return lanes.length ? [{ sha, subject, lanes, pull: subject.match(/\(#(\d+)\)\s*$/)?.[1] ?? null }] : []
  })
}
