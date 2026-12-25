import { mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

const lockFile = () => join(homedir(), '.config/legan/release.lock')

export const changesLive = (command, argv) => !argv.includes('--dry-run') && !argv.includes('--help') && (['deploy', 'rollback', 'restart'].includes(command) || (command === 'move' && ['on', 'split', 'off', 'next'].some(word => argv.includes(word))))

const read = file => {
  try {
    return readFileSync(file, 'utf8')
  } catch {
    return null
  }
}

function isRunning(pid) {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return error.code === 'EPERM'
  }
}

export function takeLock(command, argv, io) {
  const file = lockFile()
  const own = JSON.stringify({ command: ['node ci/ops.mjs', command, ...argv].join(' '), pid: process.pid, since: new Date().toISOString() })
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
  try {
    writeFileSync(file, own, { flag: 'wx', mode: 0o600 })
  } catch (error) {
    if (error.code !== 'EEXIST') throw error
    let held = {}
    try {
      held = JSON.parse(read(file))
    } catch {}
    const isLive = Number.isInteger(held?.pid) && held.pid > 0 && isRunning(held.pid)
    const remove = `check that no upload is still running (ps -ef | grep -E 'wrangler|railway'), then remove the lock: rm '${file}'`
    io.out(`refuse  ${held?.pid ? `${held.command}, process ${held.pid}, holds the release lock since ${held.since}` : `${file} holds the release lock, and it does not say for which command`}. Two commands at once can leave a site and a backend that do not fit`)
    io.out(isLive
      ? `Nothing was changed. Wait until it ends. To get past it on purpose: stop it with Ctrl-C in its own window, or with kill ${held.pid}, then this again. If the lock is still there, ${remove}`
      : `Nothing was changed. ${held?.pid ? 'That process no longer runs, so it was cut off. First' : 'If no other release command runs,'} ${remove}. Then look with node ci/ops.mjs status`)
    return false
  }
  process.once('exit', () => {
    if (read(file) === own) unlinkSync(file)
  })
  process.once('SIGINT', () => {
    io.out('Stopped with Ctrl-C. An upload that had begun can still finish: look with node ci/ops.mjs status')
    process.exit(130)
  })
  return true
}
