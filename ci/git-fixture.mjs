import { execFileSync } from 'node:child_process'
import { appendFileSync, cpSync } from 'node:fs'
import { join } from 'node:path'

export function skipFixtureMaintenance(work, remote) {
  appendFileSync(join(work, '.git', 'config'), '\n[maintenance]\n\tauto = false\n')
  appendFileSync(join(remote, 'config'), '\n[receive]\n\tautoGC = false\n')
}

const gitIn = cwd => (...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()

export function repositories(scratch, name, populate) {
  const seed = join(scratch, 'seed')
  let count = 0
  return () => {
    if (!count) {
      const work = join(seed, 'work')
      const remote = join(seed, 'remote.git')
      execFileSync('git', ['init', '-q', '--bare', '-b', 'main', remote])
      execFileSync('git', ['init', '-q', '-b', 'main', work])
      skipFixtureMaintenance(work, remote)
      const git = gitIn(work)
      git('config', 'user.email', `${name}@example.com`)
      git('config', 'user.name', `${name[0].toUpperCase() + name.slice(1)} Test`)
      git('remote', 'add', 'origin', '../remote.git')
      populate(work)
      git('add', '-A')
      git('commit', '-q', '-m', 'start')
      git('push', '-q', '-u', 'origin', 'main')
      git('switch', '-q', '-c', `feat/${name}`)
    }
    const dir = join(scratch, String(++count))
    cpSync(seed, dir, { recursive: true, verbatimSymlinks: true })
    const work = join(dir, 'work')
    return { dir, work, git: gitIn(work), remote: join(dir, 'remote.git') }
  }
}
