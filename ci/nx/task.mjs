import { spawnSync } from 'node:child_process'
import { existsSync, statSync } from 'node:fs'
import { isAbsolute, relative, resolve } from 'node:path'
import { constants } from 'node:os'

export const PASSED_ENV = [
  'PATH', 'HOME', 'TMPDIR', 'TEMP', 'TMP', 'CI', 'TZ', 'LANG', 'LC_ALL', 'OUTTRUE_BASELINE', 'LEGAN_REAL_PROCESS_TESTS',
  'NODE_OPTIONS', 'FORCE_COLOR', 'NO_COLOR', 'TERM', 'USER', 'LOGNAME', 'XDG_CACHE_HOME', 'BUN_INSTALL',
  'LEGAN_LOCAL', 'LEGAN_HEAVY_HELD', 'LEGAN_HEAVY_WAIT', 'LEGAN_HEAVY_DIR', 'LEGAN_HEAVY_SLOTS', 'LEGAN_HEAVY_ADOPT',
]

const root = resolve(import.meta.dirname, '../..')

export const closedEnv = env => Object.fromEntries(PASSED_ENV.filter(name => env[name] !== undefined).map(name => [name, env[name]]))

export function taskDirectory(cwd) {
  const dir = resolve(root, cwd)
  const inside = relative(root, dir)
  if (inside.startsWith('..') || isAbsolute(inside)) return null
  return existsSync(dir) && statSync(dir).isDirectory() ? dir : null
}

export function exitCodeOf(result) {
  if (result.error) return 127
  if (result.signal) return 128 + (constants.signals[result.signal] ?? 0)
  return result.status ?? 1
}

if (import.meta.main) {
  const [cwd, command, ...args] = process.argv.slice(2)
  if (!cwd || !command) {
    console.error('Usage: node ci/nx/task.mjs <directory in the repo> <command> [args...]')
    process.exit(2)
  }
  const dir = taskDirectory(cwd)
  if (!dir) {
    console.error(`ci/nx/task.mjs: ${cwd} is not a directory inside ${root}.`)
    process.exit(2)
  }
  const result = spawnSync(command, args, { cwd: dir, env: closedEnv(process.env), stdio: 'inherit' })
  if (result.error) console.error(`ci/nx/task.mjs could not start ${command}: ${result.error.message}`)
  process.exit(exitCodeOf(result))
}
