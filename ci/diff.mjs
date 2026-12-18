import { execFileSync } from 'node:child_process'

const git = (root, ...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
const list = out => out.split('\0').filter(Boolean)

export function mergeBase(root, ref = 'origin/main') {
  return git(root, 'merge-base', ref, 'HEAD').trim()
}

export function changedSince(root, base) {
  const fields = list(git(root, 'diff', '--name-status', '--no-renames', '-z', base))
  const changed = []
  for (let i = 0; i < fields.length; i += 2) changed.push({ status: fields[i], path: fields[i + 1] })
  const untracked = list(git(root, 'ls-files', '--others', '--exclude-standard', '-z')).map(path => ({ status: 'A', path }))
  return [...changed, ...untracked]
}

export function filesAt(root, base, dir) {
  return list(git(root, 'ls-tree', '-z', '--name-only', '-r', base, '--', dir))
}

export function messagesSince(root, base) {
  return git(root, 'log', '--format=%B', `${base}..HEAD`)
}
