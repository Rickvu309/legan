import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

const envNow = () => ({ ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0' })
export const run = (cwd, ...args) => execFileSync('git', args, { cwd, env: envNow(), encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()

export const ownFacts = folder => [run(folder, 'for-each-ref'), run(folder, 'worktree', 'list', '--porcelain'), run(folder, 'status', '--porcelain'), readFileSync(join(folder, '.git/config'), 'utf8')]

export function put(folder, files) {
  for (const [name, content] of Object.entries(files)) {
    mkdirSync(dirname(join(folder, name)), { recursive: true })
    writeFileSync(join(folder, name), content)
  }
}

export function commit(folder, files, message = 'Change') {
  put(folder, files)
  run(folder, 'add', '-A')
  run(folder, 'commit', '-qm', message)
  return run(folder, 'rev-parse', 'HEAD')
}

export function repository(dir, name = 'app', files = { 'README.md': '# App\n', 'src/sum.js': 'export const sum = (a, b) => a - b\n' }) {
  const bare = join(dir, `${name}.git`)
  const folder = join(dir, name)
  run(dir, 'init', '-q', '--bare', '-b', 'main', bare)
  run(dir, 'init', '-q', '-b', 'main', folder)
  const url = `https://git.example.com/acme/${name}.git`
  for (const [key, value] of [['user.name', 'Tuấn Đỗ'], ['user.email', 'tuan@kestrel.example'], ['commit.gpgsign', 'false'], [`url.${bare}.insteadOf`, url]]) run(folder, 'config', key, value)
  run(folder, 'remote', 'add', 'origin', url)
  const first = commit(folder, files, 'First')
  run(folder, 'push', '-q', 'origin', 'main')
  return { bare, folder, first, key: `git.example.com/acme/${name}` }
}
