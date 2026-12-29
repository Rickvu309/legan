import { spawnSync } from 'node:child_process'
import { globSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { WALL_PATH } from '../runner/grok-wall.mjs'
import { letSandboxStart } from '../runner/install/let-sandbox-start.mjs'
import { NEEDS_SANDBOX, SANDBOX_TESTS, SERVER, skippedOrFailed } from '../runner/install/sandbox-tests.mjs'

const ROOT = resolve(import.meta.dirname, '..')
const LIMIT_MS = 11 * 60_000

export const testsOf = (list = SANDBOX_TESTS) => list.filter(({ job }) => job === SERVER)

export function listProblems(root = ROOT, list = testsOf()) {
  const there = globSync('server/src/**/*.test.ts', { cwd: root }).map(path => path.replaceAll('\\', '/'))
  const needed = there.filter(path => NEEDS_SANDBOX.test(readFileSync(join(root, path), 'utf8')))
  const named = list.map(({ file }) => file)
  return [
    ...named.filter(file => !there.includes(file)).map(file => `${file} is on the list and not there.`),
    ...needed.filter(file => !named.includes(file)).map(file => `${file} skips without a sandbox. Add it to runner/install/sandbox-tests.mjs.`),
  ]
}

export function judged(list, start) {
  const dir = mkdtempSync(join(tmpdir(), 'legan-sandbox-part-'))
  const tap = join(dir, 'tests.tap')
  try {
    const { status, signal, error } = start(list.map(({ file }) => file.replace(/^server\//, '')), [`--test-reporter=tap`, `--test-reporter-destination=${tap}`])
    const names = list.flatMap(one => one.names)
    const told = globSync('tests.tap', { cwd: dir }).length ? readFileSync(tap, 'utf8') : ''
    const { problems, passed } = skippedOrFailed({ status, signal: signal ?? error?.message, stdout: told }, names)
    return { problems, line: `Tested with the sandbox on, the server with a runner: ${passed} of ${names.length} named tests passed` }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

const start = (files, reporters) => spawnSync(process.execPath, [join(ROOT, 'server/scripts/test.mjs'), ...reporters, ...files], { cwd: join(ROOT, 'server'), stdio: 'inherit', timeout: LIMIT_MS })

if (import.meta.main) {
  const wrong = listProblems()
  if (!wrong.length) {
    for (const path of [undefined, WALL_PATH]) await letSandboxStart({ path })
    const { problems, line } = judged(testsOf(), start)
    console.log(line)
    wrong.push(...problems)
  }
  for (const problem of wrong) console.log(`not as wanted: ${problem}`)
  if (wrong.length) process.exitCode = 1
}
