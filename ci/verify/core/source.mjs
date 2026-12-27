import { execFileSync, spawnSync } from 'node:child_process'
import { constants, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { LIST, readList } from '../../products.mjs'

export const PACKAGES = ['app', 'server', 'site', 'runner']

export function resolveRef(repo, ref) {
  const found = spawnSync('git', ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`], { cwd: repo, encoding: 'utf8' })
  if (found.status !== 0) throw Object.assign(new Error(`no commit ${ref} in this checkout; git fetch origin first`), { code: 2 })
  return found.stdout.trim()
}

export function treeOfCheckout(repo) {
  const folder = mkdtempSync(join(tmpdir(), 'legan-tree-'))
  const git = (...args) => execFileSync('git', args, { cwd: repo, encoding: 'utf8', env: { ...process.env, GIT_INDEX_FILE: join(folder, 'index') } }).trim()
  try {
    git('read-tree', 'HEAD')
    git('add', '--all')
    return git('write-tree')
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
}

export function openInList(root, keys) {
  const list = readList(root)
  for (const product of list.products) if (keys.includes(product.key)) product.open = true
  writeFileSync(join(root, LIST), JSON.stringify(list, null, 2) + '\n')
  execFileSync(process.execPath, ['ci/products.mjs'], { cwd: root, stdio: ['ignore', 'ignore', 'pipe'] })
}

const sameFile = (a, b) => existsSync(a) && existsSync(b) && readFileSync(a).equals(readFileSync(b))

const LOCKS = ['bun.lock', 'package-lock.json']
const lockNameOf = dir => LOCKS.find(name => existsSync(join(dir, name))) ?? null
const defaultInstall = dir => existsSync(join(dir, 'bun.lock'))
  ? spawnSync('bun', ['install', '--frozen-lockfile', '--cwd', dir], { encoding: 'utf8' })
  : spawnSync('npm', ['ci', '--prefix', dir, '--no-audit', '--no-fund'], { encoding: 'utf8' })

export function prepareSource({ repo, commit, into, say = () => {}, install = defaultInstall }) {
  mkdirSync(into, { recursive: true })
  execFileSync('sh', ['-c', 'git archive --format=tar "$1" | tar -x -C "$2"', 'archive', commit, into], { cwd: repo, stdio: ['ignore', 'ignore', 'pipe'] })
  const packages = {}
  for (const name of PACKAGES) {
    const lockName = lockNameOf(join(into, name))
    if (!lockName) continue
    const lock = join(into, name, lockName)
    const own = join(repo, name, 'node_modules')
    if (sameFile(lock, join(repo, name, lockName)) && existsSync(own)) {
      const to = join(into, name, 'node_modules')
      if (name === 'server') cpSync(realpathSync(own), to, { recursive: true, verbatimSymlinks: true, mode: constants.COPYFILE_FICLONE })
      else symlinkSync(own, to, 'dir')
      packages[name] = name === 'server' ? 'copied' : 'linked'
      continue
    }
    if (name === 'site' || name === 'runner') {
      packages[name] = 'skipped'
      continue
    }
    say(`installing ${name} for ${commit.slice(0, 7)}: its ${lockName} differs from this checkout`)
    const done = install(join(into, name))
    if (done.status !== 0) throw new Error(`install for ${name} at ${commit.slice(0, 7)} failed: ${String(done.stderr || done.stdout).trim().split('\n').slice(-3).join(' / ')}`)
    packages[name] = 'installed'
  }
  return packages
}
