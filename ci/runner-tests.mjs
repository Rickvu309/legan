import { readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { run } from 'node:test'
import { spec } from 'node:test/reporters'

const RUNNER = resolve(import.meta.dirname, '../runner')
const AT_ONCE = 4
const USUAL_SECONDS = 2
const INSTALL_CHECK_SECONDS = 68
export const SECONDS = {
  linux: {
    builds: 124, runner: 117, poll: 64, 'codex-app': 61, restart: 57, 'hub-command': 57, 'hub-job': 54, packages: 48, proxy: 46, facts: 43, keeper: 36, check: 33, 'long-text': 31, accounts: 30, pieces: 27, tries: 26, press: 25, stranger: 24, deliver: 24, 'hub-service': 24, evidence: 20, source: 20, 'sign-in': 16, cli: 15, 'hub-near': 14, journal: 14, 'codex-source': 13, wiring: 13, 'own-place': 12, 'hub-join': 10, 'hub-run': 9, limits: 9, redirect: 9, said: 8, wake: 8, read: 8, copy: 8, left: 7, network: 7, 'hub-wire': 6, update: 6, redact: 6,
  },
  win32: {
    runner: 125, copy: 96, poll: 67, accounts: 60, check: 40, journal: 31, stranger: 31, 'hub-near': 29, 'long-text': 27, cli: 24, redirect: 14, limits: 12, redact: 11, left: 11, network: 11, 'sign-in': 11, 'hub-wire': 10, update: 9, wake: 9, 'made-up-homes': 7, restart: 6, builds: 5,
  },
}
const LAST_PART_ALSO = { win32: INSTALL_CHECK_SECONDS * AT_ONCE }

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
  run({ files: mine.map(name => join(RUNNER, 'test', name)), concurrency: AT_ONCE })
    .on('test:fail', data => {
      if (data.todo === undefined || data.todo === false) process.exitCode = 1
    })
    .compose(new spec())
    .pipe(process.stdout)
}
