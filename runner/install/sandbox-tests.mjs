import { existsSync, readFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { stripVTControlCharacters } from 'node:util'

const ROOT = join(import.meta.dirname, '../..')
const INSTALL = 'install (programs)'
export const SERVER = 'server (sandbox)'
const STARTED_BY = { [INSTALL]: ', which a change to the runner starts' }

export const SANDBOX_TESTS = [
  { file: 'runner/test/tests-sandbox.test.mjs', job: INSTALL, least: 2 },
  { file: 'runner/test/grok-wall.test.mjs', job: INSTALL, least: 24 },
  { file: 'runner/test/linked-sandbox.test.mjs', job: INSTALL, least: 4 },
  { file: 'runner/test/pictures.test.mjs', job: INSTALL, least: 10 },
  { file: 'runner/test/shared.test.mjs', job: INSTALL, names: ['each starter has its own home and the runner keeps its state to itself', 'shared commands see a synthetic computer and a read-only system', 'concurrent shared builds keep their processes, temporary files and doors apart', 'two shared builds use the default install and keep their files apart'] },
  {
    file: 'runner/test/grok-program.test.mjs', job: INSTALL,
    names: ['a command that Legan runs adds no program where Legan looks for one', 'a command that Legan runs adds no program where Legan looks for one, also through links'],
  },
  { file: 'runner/test/grok-stop.test.mjs', job: INSTALL, names: ['a runner that is stopped goes only after the first step of the check has ended'] },
  { file: 'runner/test/hub-sandbox.test.mjs', job: INSTALL, ownStep: true, names: ['a build’s commands don’t see the hub’s door'] },
  { file: 'server/src/modules/runs/grokHeld-runner.test.ts', job: SERVER, names: ['finished work that waits for the account of Grok Build stays running on the server past its lease, and its document arrives'] },
  { file: 'server/src/modules/runs/grokUnanswered-runner.test.ts', job: SERVER, names: ['work sent while the account of Grok Build gives no answer waits, and begins by itself once the next check has one'] },
]

export const NEEDS_SANDBOX = /needs a sandbox: |^const .*await sandboxProblem\(\)|skip[^\n]*(?:sandbox|bubblewrap|bwrap|grokWallProblem)|\bgrokDesk\(t\)/im

export const only = names => names.map(name => `--test-name-pattern=^${RegExp.escape(name)}$`)

export function listed(name, list = SANDBOX_TESTS) {
  const found = list.find(({ file }) => basename(file) === `${name}.test.mjs`)
  if (!found) throw new Error(`No test file ${name} is on the list of the tests that need a sandbox.`)
  const { file, least, names } = found
  return { path: join(ROOT, file), least, names, args: names ? only(names) : [] }
}

export function skippedOrFailed({ status, signal, stdout }, expected, least = 1) {
  const said = stdout.split('\n').filter(line => /^(?:not )?ok \d+ - /.test(line))
  const passed = said.filter(line => line.startsWith('ok ') && !/ # (?:SKIP|TODO)\b/i.test(line))
  const problems = said.filter(line => !passed.includes(line))
  if (status !== 0) problems.push(`it ended with ${status ?? signal}`)
  if (Array.isArray(expected)) {
    const ran = passed.map(line => line.replace(/^ok \d+ - /, ''))
    const missing = expected.filter(name => ran.filter(one => one === name).length !== 1)
    problems.push(...missing.map(name => `did not pass once: ${name}`))
    if (!expected.length) problems.push('no test is named')
    return { problems, passed: expected.length - missing.length }
  }
  const wanted = expected.match(/^test\(/gm)?.length ?? 0
  if (passed.length !== wanted) problems.push(`${passed.length} of ${wanted} tests passed`)
  if (wanted < least) problems.push(`the file holds ${wanted} tests, and this check expects ${least}`)
  return { problems, passed: passed.length }
}

export function inTurn(order, start, { fileMs = 390_000, budgetMs = 480_000, now = () => performance.now(), list = SANDBOX_TESTS } = {}) {
  const waiting = [...order]
  let begun = null
  return name => {
    begun ??= now()
    const { path, args, least, names } = listed(name, list)
    const left = Math.min(fileMs, Math.floor(budgetMs - (now() - begun)))
    const stopped = wrong => new Error([`${name}: ${wrong.join('; ')}.`, ...(waiting.length ? [`Not started: ${waiting.join(', ')}.`] : [])].join(' '))
    if (left <= 0) throw stopped([`did not start, because the ${budgetMs / 1000} s for these files are used up`])
    waiting.splice(waiting.indexOf(name), 1)
    const ended = start([...args, path], left)
    const { problems, passed } = skippedOrFailed(ended, names ?? readFileSync(path, 'utf8'), least)
    if (!problems.length) return `${passed} ${names ? 'named ' : ''}tests passed, 0 skipped`
    console.log(`${ended.stdout}${ended.stderr}`)
    throw stopped([...(ended.error?.code === 'ETIMEDOUT' ? [`still ran after ${Math.round(left / 1000)} s and was stopped`] : []), ...problems])
  }
}

export const titlesOf = source => [...source.matchAll(/^test\((['"`])((?:\\.|(?!\1)[^\\])*)\1/gm)].map(([, , title]) => title.replace(/\\(.)/g, '$1'))

const textOf = file => existsSync(join(ROOT, file)) ? readFileSync(join(ROOT, file), 'utf8') : ''

export function sandboxSkips(output, list = SANDBOX_TESTS) {
  const told = [], nowhere = []
  for (const line of stripVTControlCharacters(output).split('\n')) {
    const [, name, reason] = /^\s*﹣ (.+?)(?: \([\d.]+ms\))? # (.*)$/.exec(line) ?? []
    if (!/sandbox|bubblewrap|bwrap/i.test(reason)) continue
    const found = list.find(({ file, names }) => (names ?? titlesOf(textOf(file))).includes(name))
    if (found) told.push(`skipped here, because it needs a sandbox, and run in the job ${found.job}${STARTED_BY[found.job] ?? ''}: ${name}`)
    else nowhere.push(`skipped here, because it needs a sandbox, and run nowhere: ${name}. Add it to runner/install/sandbox-tests.mjs.`)
  }
  return { told: [...new Set(told)], nowhere: [...new Set(nowhere)] }
}
