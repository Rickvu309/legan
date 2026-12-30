import { spawn } from 'node:child_process'
import { globSync } from 'node:fs'
import { availableParallelism } from 'node:os'
import { join } from 'node:path'

const APP = join(import.meta.dirname, '..')

const SLOW_FIRST = [
  'src/lib/remote/index.test.ts',
  'src/lib/remote/manyApps.test.ts',
  'src/lib/remote/oldAddress.test.ts',
  'src/lib/remote/randomTabs.test.ts',
  'src/lib/uploads/twoTabs.test.ts',
  'src/lib/remote/takeover.test.ts',
  'src/lib/remote/startedRecords.test.ts',
  'src/lib/remote/tabs.test.ts',
  'src/lib/remote/leaveHub.test.ts',
  'src/lib/remote/nextDoor.test.ts',
  'src/lib/remote/kept.test.ts',
  'scripts/heavy-slot.test.mjs',
  'scripts/motion-rules.test.mjs',
  'src/lib/remote/notFinished.test.ts',
  'src/lib/remote/client.test.ts',
]

const SLOW_RANK = new Map(SLOW_FIRST.map((file, index) => [file, index]))

export function testConcurrency(cpus = availableParallelism()) {
  return Math.min(10, Math.max(6, cpus * 2))
}

export function orderFiles(files) {
  return [...new Set(files.map(file => file.replaceAll('\\', '/')))].sort((a, b) => {
    const rankA = SLOW_RANK.get(a) ?? SLOW_FIRST.length
    const rankB = SLOW_RANK.get(b) ?? SLOW_FIRST.length
    return rankA - rankB || a.localeCompare(b)
  })
}

export function buildTestArgs(userArgs, cwd = APP, cpus = availableParallelism()) {
  const declared = ['--test', ...(userArgs.length > 0 ? userArgs : ['scripts/**/*.test.mjs', 'src/**/*.test.ts'])]
  if (userArgs.length > 0) return declared
  const patterns = declared.slice(1)
  const files = orderFiles(patterns.flatMap(pattern => globSync(pattern, { cwd })))
  return ['--test', `--test-concurrency=${testConcurrency(cpus)}`, ...files]
}

function runNode(args, cwd) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['--import=../ci/calendar-clock.mjs', ...args], { cwd, stdio: 'inherit' })
    const forward = signal => child.kill(signal)
    process.on('SIGINT', forward)
    process.on('SIGTERM', forward)
    child.on('error', error => {
      process.off('SIGINT', forward)
      process.off('SIGTERM', forward)
      reject(error)
    })
    child.on('exit', (code, signal) => {
      process.off('SIGINT', forward)
      process.off('SIGTERM', forward)
      resolve(code ?? (signal ? 1 : 0))
    })
  })
}

if (process.argv[1] === import.meta.filename) {
  process.exitCode = await runNode(buildTestArgs(process.argv.slice(2)), APP)
}
