import { execFileSync, spawnSync } from 'node:child_process'
import { constants, cpSync, existsSync, mkdirSync, readFileSync, realpathSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'

export const PACKAGES = ['app', 'server', 'site', 'runner']

export function resolveRef(repo, ref) {
  const found = spawnSync('git', ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`], { cwd: repo, encoding: 'utf8' })
  if (found.status !== 0) throw Object.assign(new Error(`no commit ${ref} in this checkout; git fetch origin first`), { code: 2 })
  return found.stdout.trim()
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
