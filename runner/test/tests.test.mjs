import assert from 'node:assert/strict'
import { chmodSync, existsSync, linkSync, lstatSync, renameSync, symlinkSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { readPlan, testAttempt } from '../tests.mjs'
import { TOKENS, UNIX, builder, editOnly, plainly } from './builder.mjs'
import { commit, ownFacts, run } from './git-fixture.mjs'
import { eventually, withEnv } from './harness.mjs'

const files = { '.gitignore': 'deps/\n', 'src/sum.js': 'export const sum = (a, b) => a - b\n' }
const FIXED = { 'src/sum.js': 'export const sum = (a, b) => a + b\n' }
const KEY = 'sk-ant-api03-planted-key-of-this-test-0000000000'
const planOf = commands => ['Chosen.', '```legan', JSON.stringify({ commands: commands.map((one, i) => ({ n: i + 1, expected: 'It holds.', why: '', ...(typeof one === 'string' ? { command: one } : one) })) }), '```'].join('\n')
const said = commands => `done(${JSON.stringify(planOf(commands))})`

async function testing(t, { change = FIXED, ...options } = {}) {
  const b = await builder(t, { files, ...options })
  const tested = commit(b.folder, change, 'The attempt')
  run(b.folder, 'branch', 'legan/wo-1-attempt-1')
  const ask = (prompt, more = {}, spec = {}) => b.order(prompt, { action: 'test', testRun: 'run1', commit: tested, cases: ['c1'], title: undefined, from: undefined, ...more }, spec)
  const events = (task, type) => b.backend.events(task.id).filter(event => event.type === type)
  const testAll = async (commands, more = {}) => {
    const task = ask(said(commands), { cases: commands.map((_, i) => `c${i + 1}`), ...more })
    const last = await b.last(task)
    return { task, last, plan: events(task, 'testPlan')[0]?.plan, results: events(task, 'testResult').map(({ result }) => result) }
  }
  return { ...b, tested, ask, events, testAll }
}

const logsIn = ({ home }) => readdirSync(home.work, { recursive: true }).filter(name => /(?:test-\d+|found)\.log$/.test(name))
const short = ({ case: id, exitCode, blocked }) => [id, exitCode, blocked]

test('an agent chooses, the plan is sent once, and each command runs on a fresh copy of the attempt with its packages', UNIX, async t => {
  const b = await testing(t, { install: 'mkdir deps && echo installed > deps/tool' })
  const branches = run(b.folder, 'branch', '--list')
  const { task, last, plan, results } = await b.testAll(['grep -q "a + b" src/sum.js && cat deps/tool && echo x > left.txt && echo y > deps/more', 'test ! -e left.txt && test ! -e deps/more', 'echo wrong; exit 3'])
  assert.deepEqual([last.type, last.text, last.costUsd, last.tokens], ['done', '', 0.002, TOKENS], JSON.stringify(last))
  assert.deepEqual(plan.map(({ case: id, expected }) => [id, expected]), [['c1', 'It holds.'], ['c2', 'It holds.'], ['c3', 'It holds.']])
  assert.deepEqual(results.map(short), [['c1', 0, null], ['c2', 0, null], ['c3', 3, null]])
  assert.deepEqual(results.map(one => one.command), plan.map(one => one.command))
  assert.match(b.fileOf(results[0].log), /installed/)
  assert.match(b.fileOf(results[2].log), /wrong/)
  assert.deepEqual(logsIn(b), [])
  assert.equal(b.events(task, 'testPlan').length, 1)
  assert.equal(run(b.folder, 'branch', '--list'), branches, 'no branch is made')
  assert.ok(!readdirSync(b.home.work).some(name => name.startsWith('order-') && existsSync(join(b.home.work, name, 'code'))), 'the copy does not stay')
})

test('a test job installs the packages of the commit the attempt started from, and a later one gets those again', UNIX, async t => {
  const setup = word => ({ 'setup.sh': `echo ${word} > deps/who\n` })
  const b = await testing(t, { install: 'mkdir deps && sh setup.sh', files: { ...files, ...setup('MAIN') }, change: { ...FIXED, ...setup('ATTEMPT') } })
  for (const packages of ['Installing the packages', 'Copying the installed packages']) {
    const { task, last, results } = await b.testAll(['cat deps/who && cat setup.sh'])
    assert.equal(last.type, 'done', JSON.stringify(last))
    assert.match(b.fileOf(results[0].log), /^MAIN\necho ATTEMPT > deps\/who$/m)
    assert.deepEqual(b.events(task, 'step').map(({ label }) => label).filter(label => label.includes('the packages') || label.includes('installed packages')).slice(0, 1), [packages])
  }
})

test('a tool folder that a test job leaves out is named in the log with the line of a build', UNIX, async t => {
  const b = await testing(t)
  const tools = join(b.dir, 'tools')
  mkdirSync(join(tools, 'apart'), { recursive: true })
  b.home.writeRepos(b.home.readRepos().map(saved => ({ ...saved, tools: [tools] })))
  const closed = () => b.lines.splice(0).filter(line => line.includes('closed to')).map(line => line.slice(line.indexOf('left ')))
  assert.equal((await b.testAll(['true'])).last.type, 'done')
  assert.deepEqual(closed(), [])
  withEnv(t, { CODEX_HOME: join(tools, 'apart') })
  assert.equal((await b.testAll(['true'])).last.type, 'done')
  const said = closed()
  await b.last(b.order(`done('Nothing.')`))
  assert.deepEqual([said.length, said], [1, closed()])
  assert.ok(said[0].startsWith(`left ${tools} closed to ${b.key}`), said[0])
})

test('no command runs before the server has the plan', UNIX, async t => {
  const b = await testing(t)
  const mark = join(b.home.home, 'ran')
  const task = b.ask(said([`touch ${mark}`]))
  let refusedUntil = 0
  let ranBefore = false
  b.backend.runs.get(task.id).onPost.push(events => {
    if (!events.some(event => event.type === 'testPlan')) return false
    ranBefore ||= existsSync(mark)
    refusedUntil ||= Date.now() + 3000
    return Date.now() < refusedUntil
  })
  assert.equal((await b.last(task)).type, 'done')
  assert.deepEqual([refusedUntil > 0, ranBefore, existsSync(mark)], [true, false, true])
  const order = b.backend.events(task.id).map(event => event.type)
  assert.ok(order.indexOf('testPlan') < order.indexOf('testResult'))
})

test('the agent that chooses can not run a command itself', UNIX, async t => {
  const b = await testing(t)
  const seen = join(b.home.home, 'argv')
  const looks = `fs.writeFileSync(${JSON.stringify(seen)}, JSON.stringify(process.argv)); `
  const argv = () => JSON.parse(readFileSync(seen, 'utf8')).join(' ')
  assert.equal((await b.last(b.ask(looks + said(['true'])))).type, 'done')
  assert.doesNotMatch(argv(), /\bBash\b(?!\()/)
  await b.last(b.order(`${looks}done('Nothing.')`))
  assert.match(argv(), /\bBash\b/, 'a build may')
})

test('a command that never started, was not found, ran too long or needs the internet is blocked with its reason, and never a failed test', UNIX, async t => {
  const b = await testing(t, { buildCheckMs: 1500, checks: ['npm run e2e'] })
  b.home.writeRepos(b.home.readRepos().map(repo => ({ ...repo, checks: repo.checks.map(check => ({ ...check, online: true })) })))
  const { last, results } = await b.testAll([
    'legan-no-such-program --all', './src/sum.js', 'sh -c "exit 127"', 'sleep 60', 'echo "getaddrinfo ENOTFOUND example.net"; exit 1', 'npm run e2e',
    { command: '', why: 'Nothing here covers it.' }, 'A=1 sh -c "exit 126"', 'exit 7',
  ])
  assert.equal(last.type, 'done', JSON.stringify(last))
  const NOT_FOUND = 'The command, or a program it needs, couldn’t be started on this computer, so this says nothing about the code.'
  assert.deepEqual(results.map(one => one.blocked), [
    NOT_FOUND, NOT_FOUND, null, 'The command was still running after 1 minute, so Legan stopped it.', 'The command needs the internet, and the agent’s commands run without it.',
    'This check needs the internet, and the agent’s commands run without it.', 'The agent chose no command. Nothing here covers it.', null, null,
  ])
  assert.deepEqual([results[2].exitCode, results[5].exitCode, results[6].exitCode, results[7].exitCode, results[8].exitCode], [127, null, null, 126, 7])
  assert.deepEqual(logsIn(b), [])
})

test('commands lose their sandbox halfway: what ran keeps its result, and nothing runs without it', UNIX, async t => {
  let problem = null
  const ran = []
  const contained = (command, place) => {
    ran.push(command)
    return command === 'second' ? (problem = 'It is gone.', plainly.contained('echo "bwrap: No permissions to create a new namespace" >&2; exit 1', place)) : plainly.contained(command, place)
  }
  const b = await testing(t, { sandbox: { problem: async () => problem, contained } })
  const { results } = await b.testAll(['true', 'second', 'echo third'])
  assert.deepEqual(results.map(one => one.blocked), [null, ...Array(2).fill('The safety sandbox stopped working on this computer. It is gone.')])
  assert.ok(!ran.includes('echo third'))
})

test('without a sandbox no agent starts and no command runs', UNIX, async t => {
  const b = await testing(t, { sandbox: editOnly })
  const { task, last, plan } = await b.testAll(['true'])
  assert.deepEqual([last.type, last.reason, plan], ['failed', 'sandbox_unavailable', undefined])
  assert.match(last.error, /No sandbox in this test\./)
  assert.ok(!b.events(task, 'started').length)
})

test('a stop ends the command that runs, keeps the results there are, and starts no other', UNIX, async t => {
  const b = await testing(t)
  const [begun, third] = ['begun', 'third'].map(name => join(b.home.home, name))
  const task = b.ask(said(['true', `touch ${begun}; sleep 60`, `touch ${third}`]), { cases: ['c1', 'c2', 'c3'] })
  await eventually(() => existsSync(begun), 'the second command')
  b.backend.askStop(task.id)
  const { type, tokens } = await b.last(task)
  assert.deepEqual([type, tokens], ['stopped', TOKENS], 'what the agent used before the stop still counts')
  assert.deepEqual(b.events(task, 'testResult').map(({ result }) => short(result)), [['c1', 0, null]])
  assert.equal(existsSync(third), false)
})

test('a restart while the commands run ends the test with the reason, and runs none of them again', UNIX, async t => {
  const b = await testing(t)
  const count = join(b.home.home, 'count')
  const task = b.ask(said(['true', `echo x >> ${count}; sleep 60`]), { cases: ['c1', 'c2'] })
  await eventually(() => existsSync(count), 'the second command')
  await b.runner.close()
  b.start()
  const last = await b.last(task)
  assert.deepEqual([last.type, last.reason], ['failed', 'runner_restarted'])
  assert.deepEqual(b.events(task, 'testResult').map(({ result }) => short(result)), [['c1', 0, null]])
  assert.equal(readFileSync(count, 'utf8'), 'x\n')
})

test('the time for one job is over: the commands that are left are blocked and the test still ends', UNIX, async t => {
  const b = await testing(t, { buildMs: 4000 })
  const { last, results } = await b.testAll(['sleep 30', 'true'])
  assert.equal(last.type, 'done', JSON.stringify(last))
  assert.match(results[0].blocked, /still running/)
  assert.equal(results[1].blocked, 'The time for one job was over before this command could start. Run the agent again.')
})

test('an attempt whose commit is gone, a computer without the repository, an agent without a list and Codex each end the test with a reason', UNIX, async t => {
  const b = await testing(t)
  for (const [prompt, more, spec, reason] of [
    [said(['true']), { commit: 'f'.repeat(40) }, {}, 'commit_missing'],
    [said(['true']), { repository: 'github.com/example/other' }, {}, 'repo_missing'],
    ["done('I ran everything and it works.')", {}, {}, 'report_unreadable'],
    [said(['true']), {}, { agent: 'codex' }, undefined],
    [said(['true']), { cases: Array.from({ length: 21 }, (_, i) => `c${i}`) }, {}, undefined],
  ]) {
    const task = b.ask(prompt, more, spec)
    const last = await b.last(task)
    assert.deepEqual([last.type, last.reason], ['failed', reason], JSON.stringify(last))
    assert.ok(last.error)
    assert.deepEqual([b.events(task, 'testPlan'), b.events(task, 'testResult')], [[], []])
  }
})

test('a plan holds one line for each case that was asked, without a key, a hidden character or a case nobody asked for', () => {
  const online = new Set(['npm run e2e'])
  const read = commands => readPlan(['```legan', JSON.stringify({ commands }), '```'].join('\n'), ['a', 'b'], { online })
  const [one, two] = read([{ n: 2, command: 'echo two', expected: 'Two.' }, { n: 1, command: ' echo one ', expected: 'One\nline.' }, { n: 3, command: 'echo three' }, { n: 1, command: 'echo again' }])
  assert.deepEqual([one, two], [{ item: { case: 'a', command: 'echo one', expected: 'One line.' }, blocked: null }, { item: { case: 'b', command: 'echo two', expected: 'Two.' }, blocked: null }])
  const [missing] = read([])
  assert.deepEqual(missing, { item: { case: 'a', command: '', expected: '', why: '' }, blocked: 'The agent chose no command.' })
  const first = command => read([{ n: 1, command, expected: 'x' }])[0]
  assert.equal(first('npm run e2e').blocked, 'This check needs the internet, and the agent’s commands run without it.')
  const held = first(`curl -H "x-api-key: ${KEY}" x`)
  assert.equal(held.blocked, 'The command holds what looks like a key, so Legan didn’t run it.')
  assert.ok(!JSON.stringify(held).includes('planted'))
  for (const command of ['echo one\necho two', 'echo \u202Eevil', 'echo \u200Bx', 'echo \u001b[2J', 'echo \ud800']) assert.deepEqual([first(command).item.command, first(command).blocked], ['', 'Its command wasn’t one plain line.'], JSON.stringify(command))
  assert.deepEqual([first('x'.repeat(2001)).item.command, first('x'.repeat(2001)).blocked], ['', 'Its command was longer than 2,000 characters.'])
  for (const text of ['', 'No list.', '```legan\n{"commands":\n```', '```legan\n{"criteria":[]}\n```']) assert.throws(() => readPlan(text, ['a']), { reason: 'report_unreadable' })
})

const NOT_KEPT = 'Legan couldn’t store what the agent planned to run, so nothing ran.'
const has = (type, more = () => true) => event => event.type === type && more(event)
const refuse = (b, task, picks, status = 500) => b.backend.runs.get(task.id).onPost.push(events => events.some(picks) && { status })

test('a plan that Legan can’t store ends the job before any command, also while its replacement is not accepted yet', UNIX, async t => {
  const b = await testing(t)
  const mark = join(b.home.home, 'ran')
  const task = b.ask(said([`touch ${mark}`]))
  let over = false
  refuse(b, task, has('testPlan'))
  refuse(b, task, has('step', ({ id }) => id === 'plan' && !over))
  await eventually(() => b.lines.some(line => line.includes(`run ${task.id}: uploading → settling`)), 'the end of the job', 20_000)
  assert.deepEqual(b.events(task, 'step').filter(({ id }) => id === 'plan'), [])
  over = true
  const last = await b.last(task)
  assert.deepEqual([last.type, last.error, last.costUsd], ['failed', NOT_KEPT, 0.002])
  assert.equal(b.events(task, 'step').at(-1).id, 'plan')
  assert.deepEqual([existsSync(mark), b.events(task, 'testPlan'), b.events(task, 'testResult')], [false, [], []])
})

for (const [what, stored] of [['is stored then', true], ['is refused again', false]]) test(`a plan that was not sent before a restart ${what}, and no command runs`, UNIX, async t => {
  const b = await testing(t)
  const mark = join(b.home.home, 'ran')
  const task = b.ask(said([`touch ${mark}`]))
  const { onPost } = b.backend.runs.get(task.id)
  let asked = false
  onPost.push(events => events.some(has('testPlan')) && (asked = true))
  await eventually(() => asked, 'the plan')
  await b.runner.close()
  const [saved] = Object.values(b.home.readState().runs)
  assert.ok(saved.pending.some(has('testPlan')))
  onPost.length = 0
  if (!stored) refuse(b, task, has('testPlan'))
  b.start()
  const last = await b.last(task, 20_000)
  assert.deepEqual([last.type, last.reason], ['failed', 'runner_restarted'])
  assert.deepEqual([existsSync(mark), b.events(task, 'testPlan').length, b.events(task, 'testResult')], [false, stored ? 1 : 0, []])
})

test('a result that Legan can’t store goes out as blocked, and the tests after it go on', UNIX, async t => {
  const b = await testing(t)
  const task = b.ask(said(['exit 3', 'true']), { cases: ['c1', 'c2'] })
  refuse(b, task, has('testResult', ({ result }) => result.exitCode === 3))
  assert.equal((await b.last(task, 20_000)).type, 'done')
  const [first, second] = b.events(task, 'testResult').map(({ result }) => result)
  assert.deepEqual(first, { case: 'c1', command: 'exit 3', exitCode: null, durationMs: null, log: null, blocked: 'Legan couldn’t store the result of this test.' })
  assert.deepEqual(short(second), ['c2', 0, null])
})

test('an end that holds nothing to keep fails without naming a place, and nothing is written', UNIX, async t => {
  const b = await testing(t)
  const task = b.ask(said(['true']))
  refuse(b, task, has('done'), 413)
  const last = await b.last(task, 20_000)
  assert.deepEqual([last.type, last.error, last.costUsd], ['failed', 'Legan couldn’t store the result of this work, so it doesn’t count as done.', 0.002])
  assert.equal(b.events(task, 'testResult').length, 1)
  assert.equal(existsSync(join(b.home.home, 'unsent')), false)
})

const runId = n => `run_${String(n).padStart(26, '0')}`
const copyParts = dir => ['code', 'git', 'home', 'tmp'].filter(name => existsSync(join(dir, name)))
const copies = work => existsSync(work) ? readdirSync(work).map(name => join(work, name)).filter(dir => copyParts(dir).length) : []
const marker = (dir, label) => join(dir, 'code', label)
async function runningCopy(b, label) {
  const find = () => copies(b.home.work).find(one => existsSync(marker(one, label)))
  await eventually(find, 'the copy in use', 10000)
  const dir = find()
  assert.equal(readFileSync(marker(dir, label), 'utf8').trim(), label)
  assert.equal(copyParts(dir).length, 4)
  return dir
}

for (const install of [undefined, 'mkdir -p deps']) {
  const mode = install ? 'with install' : 'without install'
  test(`a test job needs a sandbox before it gets a copy (${mode})`, UNIX, async t => {
    const b = await testing(t, { install, sandbox: editOnly })
    const { last } = await b.testAll(['true'])
    assert.equal(last.reason, 'sandbox_unavailable')
    assert.deepEqual(copies(b.home.work), [])
  })

  for (const ending of ['done', 'failed', 'stopped']) test(`a test job keeps only the Git data needed by the order (${ending}, ${mode})`, UNIX, async t => {
    const b = await testing(t, { install })
    const before = ownFacts(b.folder)
    const gate = join(b.dir, 'finish')
    const prompt = ending === 'failed'
      ? `fs.writeFileSync('mark', 'mark'); const timer = setInterval(() => { if (fs.existsSync(${JSON.stringify(gate)})) { clearInterval(timer); done('No plan.') } }, 25)`
      : said([`echo mark > mark; until test -f '${gate}'; do sleep 0.1; done`])
    const task = b.ask(prompt, {}, { id: runId(1) })
    const dir = await runningCopy(b, 'mark')
    if (ending === 'stopped') b.backend.askStop(task.id)
    else writeFileSync(gate, '')
    const last = await b.last(task)
    assert.equal(last.type, ending)
    if (ending === 'failed') assert.equal(last.reason, 'report_unreadable')
    if (ending === 'done') assert.deepEqual(b.events(task, 'testResult').map(({ result }) => short(result)), [['c1', 0, null]])
    assert.deepEqual(ownFacts(b.folder), before)
    assert.deepEqual(copyParts(dir), install ? ['git'] : [])
    assert.equal(existsSync(dir), !!install)
  })

  test(`simultaneous test jobs of one order release only their own copies (${mode})`, UNIX, async t => {
    const b = await testing(t, { install })
    const launch = label => b.ask(said([`echo ${label} > ${label}; sleep 60`]), { testRun: label }, { folder: label, id: runId(label === 'first' ? 1 : 2) })
    const first = launch('first')
    const one = await runningCopy(b, 'first')
    const second = launch('second')
    const two = await runningCopy(b, 'second')
    assert.notEqual(one, two)
    b.backend.askStop(second.id)
    assert.equal((await b.last(second)).type, 'stopped')
    assert.equal(readFileSync(marker(one, 'first'), 'utf8'), 'first\n')
    const released = copyParts(two)
    b.backend.askStop(first.id)
    assert.equal((await b.last(first)).type, 'stopped')
    const expected = install ? ['git'] : []
    assert.deepEqual([released, copyParts(one)], [expected, expected])
    assert.deepEqual([existsSync(one), existsSync(two)], [!!install, !!install])
  })
}

async function finishWith(t, change, id = runId(1)) {
  const b = await testing(t)
  const gate = join(b.dir, 'finish')
  const task = b.ask(said([`echo mark > mark; until test -f '${gate}'; do sleep 0.1; done`]), {}, { id })
  const dir = await runningCopy(b, 'mark')
  change(b, dir)
  writeFileSync(gate, '')
  const last = await b.last(task)
  assert.equal(last.type, 'done')
  assert.deepEqual(b.events(task, 'testResult').map(({ result }) => short(result)), [['c1', 0, null]])
  return { ...b, dir }
}

test('links in a test copy leave the linked content in place with the permissions of the usual sweep', UNIX, async t => {
  const { dir, folder } = await finishWith(t, (b, path) => {
    const file = join(b.folder, 'shared')
    writeFileSync(file, 'same', { mode: 0o400 })
    writeFileSync(join(b.folder, 'separate'), 'own', { mode: 0o400 })
    symlinkSync(b.folder, marker(path, 'source'))
    linkSync(file, marker(path, 'shared'))
  })
  assert.equal(readFileSync(join(folder, 'separate'), 'utf8'), 'own')
  assert.equal(lstatSync(join(folder, 'separate')).mode & 0o777, 0o400)
  assert.equal(readFileSync(join(folder, 'shared'), 'utf8'), 'same')
  assert.equal(lstatSync(join(folder, 'shared')).mode & 0o777, 0o600)
  assert.equal(existsSync(dir), false)
})

for (const replacement of ['link', 'directory']) test(`a test job leaves a replacement ${replacement} alone`, UNIX, async t => {
  const { dir, folder, lines } = await finishWith(t, (b, path) => {
    renameSync(path, join(b.folder, 'original'))
    if (replacement === 'link') symlinkSync(b.folder, path)
    else mkdirSync(path)
    writeFileSync(join(path, 'other'), 'other')
  })
  assert.equal(readFileSync(join(dir, 'other'), 'utf8'), 'other')
  assert.equal(lstatSync(dir).isSymbolicLink(), replacement === 'link')
  assert.equal(readFileSync(marker(join(folder, 'original'), 'mark'), 'utf8'), 'mark\n')
  assert.equal(lines.filter(line => line.includes('kept the test folder')).length, 1)
})

test('a test job keeps a folder without a run name', UNIX, async t => {
  const { dir, lines } = await finishWith(t, () => {}, 'other')
  assert.equal(existsSync(dir), true)
  assert.equal(lines.filter(line => line.includes('kept the test folder')).length, 1)
})

test('a test job keeps its result when the work folder is read only', { skip: UNIX.skip || process.getuid() === 0 }, async t => {
  let work
  t.after(() => { if (work) chmodSync(work, 0o700) })
  const { dir, lines } = await finishWith(t, b => {
    work = b.home.work
    chmodSync(work, 0o500)
  })
  assert.equal(existsSync(dir), true)
  assert.equal(lines.filter(line => line.includes('kept the test folder')).length, 1)
})

for (const state of ['still running', 'unknown']) test(`the test copy stays when the agent's process status is ${state}`, UNIX, async t => {
  const b = await testing(t)
  const lines = []
  const job = { action: 'test', order: 'wo1', key: 'WO-1', attempt: 1, repository: b.key, commit: b.tested, cases: ['c1'] }
  const attempt = testAttempt(job, {
    id: runId(1), home: b.home, repo: b.home.readRepos()[0], signal: new AbortController().signal, limitMs: 20000, contained: plainly.contained,
    agent: 'claude', prompt: 'Test', agentEnded: () => null, emit() {}, onAgent() {}, onSpent() {}, onDone() {}, saved: async () => {}, log: line => lines.push(line),
    runAgent: async ({ onLine }) => {
      if (state === 'unknown') throw new Error('No status')
      onLine(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: planOf(['true']) }))
      return { code: 0, stderr: '', left: 1 }
    },
  })
  if (state === 'unknown') await assert.rejects(attempt, /No status/)
  else assert.equal((await attempt).type, 'done')
  assert.equal(copyParts(join(b.home.work, runId(1))).length, 4)
  assert.equal(lines.filter(line => /kept the test folder|could not be ended/.test(line)).length, 1)
})

for (const when of ['at checkout', 'before the second command']) test(`a problem preparing a test copy ${when} keeps the folder and the job’s result`, UNIX, async t => {
  let failNext = when === 'at checkout'
  const contained = (command, place) => {
    if (failNext) {
      failNext = false
      return plainly.contained('echo "Preparation stopped" >&2; exit 1', place)
    }
    if (command === 'echo first') failNext = true
    return plainly.contained(command, place)
  }
  const b = await testing(t, { sandbox: { ...plainly, contained } })
  const task = b.ask(said(['echo first', 'echo second', 'exit 4']), { cases: ['first', 'second', 'third'] }, { id: runId(1) })
  const last = await b.last(task)
  const results = b.events(task, 'testResult').map(({ result }) => short(result))
  if (when === 'at checkout') {
    assert.equal(last.type, 'failed')
    assert.match(last.error, /Preparation stopped/)
    assert.deepEqual(results, [])
  } else {
    assert.equal(last.type, 'done')
    assert.deepEqual(results[0], ['first', 0, null])
    assert.match(results[1][2], /prepare a fresh copy.*Preparation stopped/)
    assert.deepEqual(results[2], ['third', 4, null])
  }
  assert.equal(copyParts(join(b.home.work, task.id)).length, 4)
  assert.equal(b.lines.filter(line => line.includes('kept the test folder')).length, 1)
})
