import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const git = (root, args, env = process.env) => execFileSync('git', args, { cwd: root, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
const gitDir = root => resolve(root, git(root, ['rev-parse', '--git-dir']))
const recordFile = root => join(gitDir(root), 'legan-checked.json')

export function workingTree(root) {
  const dir = gitDir(root)
  const index = join(dir, `legan-checked-index-${process.pid}`)
  if (existsSync(join(dir, 'index'))) copyFileSync(join(dir, 'index'), index)
  const env = { ...process.env, GIT_INDEX_FILE: index }
  try {
    git(root, ['add', '-A'], env)
    return git(root, ['write-tree'], env)
  } finally {
    rmSync(index, { force: true })
  }
}

export function recordPass(root) {
  const tree = workingTree(root)
  writeFileSync(recordFile(root), JSON.stringify({ tree, at: new Date().toISOString() }) + '\n')
  return tree.slice(0, 12)
}

export function checkedRun(root, id) {
  const file = recordFile(root)
  if (!existsSync(file)) return { ok: false, why: 'no passing node ci/run.mjs changed run is recorded in this worktree' }
  const { tree } = JSON.parse(readFileSync(file, 'utf8'))
  if (!tree.startsWith(id) || id.length < 7) return { ok: false, why: `the last passing run here is ${tree.slice(0, 12)}, not ${id}` }
  if (git(root, ['rev-parse', 'HEAD^{tree}']) !== tree) return { ok: false, why: `run ${id} checked other files than the ones HEAD holds now` }
  return { ok: true }
}
