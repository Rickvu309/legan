import { execFileSync, spawnSync } from 'node:child_process'
import { subscribe } from 'node:diagnostics_channel'
import { readdirSync, readFileSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import { run } from 'node:test'
import { spec } from 'node:test/reporters'

const RUNNER = resolve(import.meta.dirname, '../runner')
const AT_ONCE = 4
const USUAL_SECONDS = 2
export const FILE_LIMIT_MS = 300_000
const SECONDS = {
  linux: {
    builds: 124, runner: 117, poll: 64, 'codex-app': 61, restart: 57, 'hub-command': 57, 'hub-job': 54, packages: 48, proxy: 46, facts: 43, keeper: 36, check: 33, 'long-text': 31, accounts: 30, pieces: 27, tries: 26, press: 25, stranger: 24, deliver: 24, 'hub-service': 24, evidence: 20, source: 20, 'sign-in': 16, cli: 15, 'hub-near': 14, 'hub-wait': 9, journal: 14, 'codex-source': 13, wiring: 13, 'own-place': 12, 'hub-join': 10, 'hub-run': 9, limits: 9, redirect: 9, said: 8, wake: 8, read: 8, copy: 8, left: 7, network: 7, 'hub-wire': 6, update: 6, 'hub-move': 4, redact: 6,
  },
  win32: {
    runner: 125, copy: 96, poll: 67, accounts: 60, check: 40, journal: 31, stranger: 31, 'hub-near': 29, 'long-text': 27, cli: 24, redirect: 14, limits: 12, redact: 11, left: 11, network: 11, 'sign-in': 11, 'hub-wire': 10, update: 9, wake: 9, 'made-up-homes': 7, restart: 6, builds: 5,
  },
}
const MARK = 'RUNNER_TESTS_PART'
const LAST_PART_ALSO = { win32: 360 }

export const testFiles = (runner = RUNNER) => readdirSync(join(runner, 'test')).filter(name => name.endsWith('.test.mjs')).sort()

export function parts(files, count, platform = process.platform) {
  const seconds = SECONDS[platform] ?? SECONDS.linux
  const cost = file => seconds[file.replace(/\.test\.mjs$/, '')] ?? USUAL_SECONDS
  const all = Array.from({ length: count }, () => ({ load: 0, files: [] }))
  all.at(-1).load = LAST_PART_ALSO[platform] ?? 0
  for (const file of files.toSorted((a, b) => cost(b) - cost(a) || (a < b ? -1 : 1))) {
    const least = all.reduce((best, part) => part.load < best.load ? part : best)
    least.files.push(file)
    least.load += cost(file)
  }
  return all.map(part => part.files)
}

const marked = () => {
  const mark = `${MARK}=${process.pid}`
  if (process.platform === 'linux') {
    return readdirSync('/proc').filter(name => /^\d+$/.test(name)).filter(pid => {
      try {
        return readFileSync(`/proc/${pid}/environ`, 'utf8').split('\0').includes(mark)
      } catch {
        return false
      }
    }).map(Number)
  }
  if (process.platform !== 'darwin') return []
  try {
    return execFileSync('ps', ['eww', '-ax'], { encoding: 'utf8', maxBuffer: 2 ** 26, stdio: ['ignore', 'pipe', 'ignore'] })
      .split('\n').filter(line => line.includes(mark)).map(line => Number(line.trim().split(/\s+/)[0])).filter(pid => pid > 0)
  } catch {
    return []
  }
}

function endWithChildren(pids) {
  if (process.platform === 'win32') {
    for (const pid of pids) spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore', timeout: 10_000 })
    return
  }
  const table = execFileSync('ps', ['-A', '-o', 'pid=,ppid='], { encoding: 'utf8' }).trim().split('\n').map(line => line.trim().split(/\s+/).map(Number))
  const found = new Set([...pids, ...marked()])
  for (const parent of found) for (const [pid, ppid] of table) if (ppid === parent) found.add(pid)
  for (const pid of found) {
    try {
      process.kill(pid, 'SIGKILL')
    } catch (error) {
      if (error.code !== 'ESRCH') throw error
    }
  }
}

const indented = (text, by) => text.trimEnd().split('\n').map(line => by + line).join('\n') + '\n'

export function runFiles(files, limitMs = FILE_LIMIT_MS) {
  const going = new Map()
  const alive = child => child.exitCode === null && child.signalCode === null
  const fileOf = path => [...going.values()].find(file => path && file.name() === basename(path))
  const stop = () => {
    const named = [...going].map(([child, { name, start, done, open }]) => {
      const now = !alive(child) ? 'its process had ended, a process it started was still running\n'
        : open.length ? open.map(test => `still running: ${test.name}\n`).join('') : 'no test was running, but its process had not ended\n'
      return `  ${name()}, for ${Math.round((performance.now() - start) / 1000)} s\n${indented(done.join('') + now, '    ')}`
    })
    process.stdout.write(`\nA test file ran longer than ${limitMs / 1000} s, so this part was stopped. Started and not finished:\n${named.join('')}`, () => {
      endWithChildren([...going.keys()].filter(alive).map(child => child.pid))
      process.exit(1)
    })
  }
  subscribe('child_process', ({ process: child }) => {
    const timer = setTimeout(stop, limitMs)
    const done = []
    going.set(child, { name: () => basename(child.spawnargs.at(-1)), start: performance.now(), done, open: [] })
    child.once('spawn', () => child.stderr.on('data', chunk => done.push(String(chunk))))
    child.once('close', () => {
      clearTimeout(timer)
      going.delete(child)
    })
  })
  run({ files, concurrency: AT_ONCE, env: { ...process.env, [MARK]: String(process.pid) } })
    .on('test:dequeue', test => {
      if (test.name !== test.file) fileOf(test.file)?.open.push(test)
    })
    .on('test:complete', test => {
      const file = fileOf(test.file)
      const at = file?.open.findIndex(one => one.name === test.name && one.nesting === test.nesting && one.line === test.line) ?? -1
      if (at === -1) return
      file.open.splice(at, 1)
      const { passed, error } = test.details
      file.done.push(indented(passed ? `✔ ${test.name}` : `✖ ${test.name}: ${error?.cause?.message ?? error?.message}`, '  '.repeat(test.nesting)))
    })
    .on('test:fail', data => {
      if (data.todo === undefined || data.todo === false) process.exitCode = 1
    })
    .compose(new spec())
    .pipe(process.stdout)
}

if (import.meta.main) {
  const [k, n] = process.argv[2]?.match(/^(\d+)\/(\d+)$/)?.slice(1).map(Number) ?? []
  if (!(k >= 1 && k <= n)) {
    console.error('Usage: node ci/runner-tests.mjs k/n')
    process.exit(2)
  }
  const every = testFiles()
  const mine = parts(every, n)[k - 1]
  console.log(`Part ${k}/${n} runs ${mine.length} of ${every.length} test files: ${mine.join(' ')}`)
  process.chdir(RUNNER)
  runFiles(mine.map(name => join(RUNNER, 'test', name)))
}
