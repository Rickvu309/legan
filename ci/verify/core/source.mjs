import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'

export const PACKAGES = ['app', 'server', 'site', 'runner']

export function resolveRef(repo, ref) {
  const found = spawnSync('git', ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`], { cwd: repo, encoding: 'utf8' })
  if (found.status !== 0) throw Object.assign(new Error(`no commit ${ref} in this checkout; git fetch origin first`), { code: 2 })
  return found.stdout.trim()
}

const sameFile = (a, b) => existsSync(a) && existsSync(b) && readFileSync(a).equals(readFileSync(b))

export function prepareSource({ repo, commit, into, say = () => {}, install = dir => spawnSync('npm', ['ci', '--prefix', dir, '--no-audit', '--no-fund'], { encoding: 'utf8' }) }) {
  mkdirSync(into, { recursive: true })
  execFileSync('sh', ['-c', 'git archive --format=tar "$1" | tar -x -C "$2"', 'archive', commit, into], { cwd: repo, stdio: ['ignore', 'ignore', 'pipe'] })
  const packages = {}
  for (const name of PACKAGES) {
    const lock = join(into, name, 'package-lock.json')
    if (!existsSync(lock)) continue
    const own = join(repo, name, 'node_modules')
    if (sameFile(lock, join(repo, name, 'package-lock.json')) && existsSync(own)) {
      symlinkSync(own, join(into, name, 'node_modules'), 'dir')
      packages[name] = 'linked'
      continue
    }
    if (name === 'site' || name === 'runner') {
      packages[name] = 'skipped'
      continue
    }
    say(`installing ${name} for ${commit.slice(0, 7)}: its package-lock.json differs from this checkout`)
    const done = install(join(into, name))
    if (done.status !== 0) throw new Error(`npm ci for ${name} at ${commit.slice(0, 7)} failed: ${String(done.stderr || done.stdout).trim().split('\n').slice(-3).join(' / ')}`)
    packages[name] = 'installed'
  }
  return packages
}
