import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

export function repo(files) {
  const dir = mkdtempSync(join(tmpdir(), 'legan-checks-'))
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
  const write = (path, text) => {
    mkdirSync(dirname(join(dir, path)), { recursive: true })
    writeFileSync(join(dir, path), text)
  }
  git('init', '-q', '-b', 'main')
  for (const [path, text] of Object.entries(files)) write(path, text)
  git('add', '-A')
  git('commit', '-q', '-m', 'base')
  return {
    root: dir,
    base: git('rev-parse', 'HEAD'),
    write,
    remove: path => rmSync(join(dir, path)),
    commit: message => {
      git('add', '-A')
      git('commit', '-q', '-m', message)
    },
    cleanup: () => rmSync(dir, { recursive: true, force: true }),
  }
}
