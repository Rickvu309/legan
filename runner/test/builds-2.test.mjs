import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import test from 'node:test'
import { runCheck } from '../checks.mjs'
import { repo } from '../repos.mjs'
import { NotArranged, contained } from '../sandbox.mjs'
import { build } from '../work.mjs'
import { TOKENS, FIX, UNIX, plainly } from './builder.mjs'
import { put, run } from './git-fixture.mjs'
import { alive, WIDE, eventually, hasPid, keeperMisses, pidIn, types } from './harness.mjs'
import { buildId, builder } from './builds-setup.mjs'

test('work ends without a command that can not be ended, and the log says how many are left', UNIX, async t => {
  const late = keeperMisses(t, { always: true })
  const b = await builder(t, { checks: [late.command] })
  const order = b.order(FIX)
  await eventually(late.begun, 'the check')
  const asked = performance.now()
  b.backend.askStop(order.id)
  assert.equal((await b.last(order)).type, 'stopped')
  assert.ok(performance.now() - asked < 15000)
  assert.deepEqual(late.pids().map(alive), [true])
  assert.equal(b.lines.filter(line => line === `run ${order.id}: 1 of the processes that this build started could not be ended.`).length, 1, b.lines.join('\n'))
})

test('checks that lose their sandbox halfway are not run, and the ones that passed keep their result', UNIX, async t => {
  let problem = null
  const sandbox = { problem: async () => problem, contained: (command, place) => command === 'second' ? (problem = 'It is gone.', plainly.contained('echo "bwrap: No permissions to create a new namespace" >&2; exit 1', place)) : plainly.contained(command, place) }
  const b = await builder(t, { checks: ['true', 'second', 'echo third'], sandbox })
  const { evidence } = await b.last(b.order(FIX))
  assert.deepEqual(evidence.checks.map(({ status, exitCode }) => [status, exitCode]), [['passed', 0], ['not_run', null], ['not_run', null]])
  for (const check of evidence.checks.slice(1)) assert.match(check.reason, /safety sandbox stopped working on this computer while the checks ran\. It is gone\./)

  const c = await builder(t, { checks: ['echo "bwrap: made up" >&2; exit 1'] })
  assert.equal((await c.last(c.order(FIX))).evidence.checks[0].status, 'failed', 'a check that only says so has failed')
})

test('a command that its sandbox can’t be arranged for is not run, and the result and its log say why', UNIX, async t => {
  const why = 'Make that folder readable for your user.'
  const without = stopped => ({ ...plainly, contained: (command, place) => { if (command === stopped) throw new NotArranged(why); return plainly.contained(command, place) } })
  const b = await builder(t, { checks: ['true', 'touch ../ran-second', 'echo third'], sandbox: without('touch ../ran-second') })
  const { evidence } = await b.last(b.order(FIX))
  assert.deepEqual(evidence.checks.map(({ status, exitCode }) => [status, exitCode]), [['passed', 0], ['not_run', null], ['passed', 0]])
  assert.equal(evidence.checks[1].reason, why)
  assert.equal(b.fileOf(evidence.checks[1].log).includes(why), true)

  const c = await builder(t, { install: 'touch ../installed', checks: ['true'], sandbox: without('touch ../installed') })
  const failed = await c.last(c.order(FIX))
  assert.equal(failed.reason, 'install_failed')
  assert.match(JSON.stringify(failed), /install command could not start.*Make that folder readable for your user\./s)
})

const WHY = 'Make that folder readable for your user.'
const refusing = when => {
  let saved = false
  return { ...plainly, contained: (command, place) => {
    saved ||= command === 'git add -A'
    if (saved && when(command)) throw new NotArranged(WHY)
    return plainly.contained(command, place)
  } }
}
const PREPARES = command => command.startsWith('git read-tree')
const nth = (at, is) => { let seen = 0; return command => is(command) && ++seen === at }

test('a check whose code can’t be put back safely is not run and says why, and the checks around it keep their results', UNIX, async t => {
  const b = await builder(t, { checks: ['true', 'echo second', 'echo third'], sandbox: refusing(nth(2, PREPARES)) })
  const done = await b.last(b.order(FIX))
  assert.equal(done.type, 'done', done.error)
  assert.deepEqual(done.evidence.checks.map(({ status, reason }) => [status, reason]), [['passed', undefined], ['not_run', WHY], ['passed', undefined]])
})

test('when the code for the checks can’t be prepared safely, the build keeps its changes and each check says why', UNIX, async t => {
  const b = await builder(t, { checks: ['true', 'echo second'], sandbox: refusing(PREPARES) })
  const done = await b.last(b.order(FIX))
  assert.equal(done.type, 'done', done.error)
  assert.deepEqual(done.evidence.checks.map(({ status, reason }) => [status, reason]), [['not_run', WHY], ['not_run', WHY]])
  assert.deepEqual(done.evidence.files.map(({ path }) => path), ['src/sum.js'])
})

test('the copies of a build are removed also when the command that tidies it can’t start', UNIX, async t => {
  const refused = []
  const b = await builder(t, { install: 'true', sandbox: { ...plainly, contained: (command, place) => {
    if (!command.startsWith('chmod -R')) return plainly.contained(command, place)
    refused.push({ folder: basename(join(place.folder, '..')), copies: ['tmp', 'home'].filter(name => existsSync(join(place.folder, '..', name))) })
    throw new NotArranged(WHY)
  } } })
  const asked = await b.last(b.order("done('LEGAN_QUESTION: Which rounding?')"))
  assert.equal(asked.type, 'question', asked.error)
  const [folder] = readdirSync(b.home.work).filter(name => name.startsWith('order-'))
  assert.deepEqual(refused, [{ folder, copies: ['tmp', 'home'] }])
  assert.deepEqual(readdirSync(join(b.home.work, folder)).filter(name => /^(?:aside-|keeping|kept|tmp|home)/.test(name)), [], 'no copy is left')
})

test('a build with Codex says why its commands can’t start when a folder is the reason', UNIX, async t => {
  const b = await builder(t, { sandbox: { ...plainly, problem: async () => WHY, arrangedState: () => ({ problem: WHY, fix: [] }) } })
  const last = await b.last(b.order(FIX, {}, { agent: 'codex', model: undefined }))
  assert.deepEqual([last.type, last.reason, last.error], ['failed', 'sandbox_unavailable', WHY])
})

test('no check runs beside something that could not be ended, and each one says why', UNIX, async t => {
  const b = await builder(t, { checks: ['echo one > ../ran-one', 'echo two > ../ran-two'] })
  const lines = []
  const built = async (id, agentLeft, checkLeft) => {
    const { evidence } = await build({ action: 'build', order: id, key: 'WO-1', attempt: 1, title: 'Fix the sum', repository: b.key, from: null }, {
      id, home: b.home, repo: b.home.readRepos()[0], blocked: null, signal: new AbortController().signal, checkMs: 20000, limitMs: 20000, contained: plainly.contained,
      agent: 'claude', model: null, prompt: 'Fix it', agentEnded: () => null, emit: () => {}, onAgent: () => {}, onSpent: () => {}, onDone: () => {}, onBuilt: () => {}, log: line => lines.push(line), send: async () => ({ fileId: 'f' }),
      runAgent: async ({ cwd, onLine }) => {
        writeFileSync(join(cwd, 'src/sum.js'), 'export const sum = (a, b) => a + b\n')
        onLine(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: 'Fixed.' }))
        return { code: 0, signal: null, stderr: '', left: agentLeft }
      },
      runCommand: async (...given) => ({ ...await runCheck(...given), left: checkLeft }),
    })
    for (const check of evidence.checks) assert.ok(!('left' in check) && !('noSandbox' in check), 'what only the runner needs is not sent')
    return evidence.checks.map(({ status, reason }) => [status, /could not be ended, so no check runs beside it/.test(reason)])
  }
  assert.deepEqual(await built('agent-left', 2, 0), [['not_run', true], ['not_run', true]])
  assert.deepEqual(await built('check-left', 0, 1), [['passed', false], ['not_run', true]])
  assert.deepEqual(await built('none-left', 0, 0), [['passed', false], ['passed', false]])
  assert.equal(lines.filter(line => /could not be ended/.test(line)).length, 2)
})

const LINGERS = `echo $$ > ../command.pid; "${process.execPath}" -e "require('node:child_process').spawn('sleep', ['1'], { detached: true, stdio: 'inherit' }).unref()"; touch ../lingers; sleep 60`

for (const [what, options] of [['the install command', { install: LINGERS }], ['a check', { checks: [LINGERS] }]]) {
  test(`a stop during ${what} is reported when the work has ended, and closing the runner waits for it too`, UNIX, async t => {
    const b = await builder(t, options)
    const lingering = async attempt => {
      const order = b.order(FIX, { attempt })
      await eventually(() => b.runner.busy().length && existsSync(b.home.work) && readdirSync(b.home.work).some(name => existsSync(join(b.home.work, name, 'lingers'))), what)
      return order
    }
    const stopped = await lingering(1)
    let busy = null
    stopped.onEvent.push(event => { if (event.type === 'stopped') busy = b.runner.busy() })
    b.backend.askStop(stopped.id)
    assert.equal((await b.last(stopped)).type, 'stopped')
    assert.deepEqual(busy, [])
    for (const name of readdirSync(b.home.work)) rmSync(join(b.home.work, name, 'lingers'), { force: true })

    const lost = await lingering(2)
    b.backend.loseLease(lost.id)
    await eventually(() => !b.runner.runs.has(lost.id), 'the run to be given up')
    await b.runner.close()
    assert.deepEqual(b.runner.busy(), [])
  })
}

test('a log that can not be written still ends the check, and the build says so', UNIX, async t => {
  const b = await builder(t, { checks: ['mkdir ../out/check-1.log && exit 3', 'exit 0'] })
  const { type, evidence } = await b.last(b.order(FIX))
  assert.equal(type, 'done')
  assert.deepEqual(evidence.checks.map(({ status, exitCode, log, reason }) => [status, exitCode, !!log, reason]), [
    ['failed', 3, false, "Its log could not be saved on the computer (EISDIR)."], ['passed', 0, true, undefined],
  ])
  const c = await builder(t, { install: 'mkdir ../out/install.log && exit 3' })
  const failed = await c.last(c.order(FIX))
  assert.equal(failed.reason, 'install_failed')
  assert.match(failed.error, /ended with code 3[^]*Its log could not be saved on the computer \(EISDIR\)\./)
})

test('an agent or a check that takes too long is stopped and reported as such', UNIX, async t => {
  const b = await builder(t, { checks: ['sleep 60'], buildMs: 1500, buildCheckMs: 300 })
  const slow = await b.last(b.order('wait()'))
  assert.equal(slow.reason, 'timed_out')
  const { evidence } = await b.last(b.order(FIX))
  assert.deepEqual([evidence.checks[0].status, evidence.checks[0].exitCode], ['timed_out', null])
  assert.match(b.fileOf(evidence.checks[0].log), /Stopped after/)
})

test('a lost lease ends the agent, and a runner that restarts reports the build as cut off', UNIX, async t => {
  const b = await builder(t)
  const wait = "fs.writeFileSync('../agent.pid', String(process.pid)); wait()"
  const pidOf = id => pidIn(join(b.home.work, id, 'agent.pid'))
  const lost = b.order(wait)
  await eventually(() => hasPid(join(b.home.work, lost.id, 'agent.pid')), 'the agent')
  b.backend.loseLease(lost.id)
  await eventually(() => !alive(pidOf(lost.id)), 'the agent to end')
  assert.ok(!types(b.backend.events(lost.id)).some(type => ['done', 'failed', 'stopped'].includes(type)))

  const cut = b.order(wait, { attempt: 2 })
  await eventually(() => hasPid(join(b.home.work, cut.id, 'agent.pid')), 'the agent')
  await b.runner.close()
  assert.equal(alive(pidOf(cut.id)), false)
  b.start()
  const failed = await b.last(cut)
  assert.equal(failed.reason, 'runner_restarted')
  assert.ok(existsSync(join(b.home.work, cut.id, 'code')))
})

const TRIES_IN_TWO_MINUTES = 30

test('a server that is away for two minutes after the checks still gets the finished build', UNIX, async t => {
  const b = await builder(t, { checks: ['true'], retryMs: [1, 1, 1, 1, 1], backend: { cutUploads: TRIES_IN_TWO_MINUTES } })
  const done = await b.last(b.order(FIX))
  assert.equal(done.type, 'done', JSON.stringify(done))
  assert.match(b.fileOf(done.evidence.patch), /\+export const sum = \(a, b\) => a \+ b/)
  assert.equal(done.evidence.checks[0].status, 'passed')
})

test('a finished build keeps trying while its files do not get through, though Legan itself can be reached', UNIX, async t => {
  const b = await builder(t, { retryMs: [1, 1, 1], heartbeatMs: 50 })
  b.backend.stranger.now = { status: 503, only: /artifacts$/ }
  const task = b.order(FIX)
  await b.backend.until(() => b.backend.stranger.sent.length, WIDE, 'the first try')
  const { posts } = task
  await b.backend.until(() => task.posts >= posts + 10 || task.status === 'failed', WIDE, 'ten heartbeats')
  b.backend.stranger.now = null
  const done = await b.last(task)
  assert.equal(done.type, 'done', JSON.stringify(done))
})

test('a finished build that waits for the server ends when the person stops it or the lease is lost', UNIX, async t => {
  const b = await builder(t, { retryMs: [20], backend: { cutUploads: Infinity } })
  const waiting = async attempt => {
    const task = b.order(FIX, { attempt })
    const tries = () => b.backend.log.filter(({ route }) => route === 'POST /api/runner/runs/:/artifacts').length
    const before = tries()
    await eventually(() => tries() - before > 5, 'the build to go on trying')
    assert.ok(b.runner.busy().some(run => run.includes(task.id) && run.includes('uploading')), 'an update waits for it')
    return task
  }
  const stopped = await waiting(1)
  b.backend.askStop(stopped.id)
  assert.equal((await b.last(stopped)).type, 'stopped')
  const lost = await waiting(2)
  b.backend.loseLease(lost.id)
  await eventually(() => !b.runner.busy().length, 'the lost build to end')
  assert.ok(!types(b.backend.events(lost.id)).some(type => ['done', 'failed', 'stopped'].includes(type)))
})


test('the folder of a build that still waits for the server is never tidied away', UNIX, async t => {
  const b = await builder(t, { checks: ['true'], keepWorkMs: 0, probeEveryMs: 500, backend: { cutUploads: Infinity } })
  const task = b.order(FIX, {}, { id: buildId(1) })
  await eventually(() => b.runner.busy().some(run => run.includes(task.id) && run.includes('uploading')), 'the finished build')
  put(join(b.home.work, buildId(2)), { 'x.txt': 'x' })
  await eventually(() => !existsSync(join(b.home.work, buildId(2))), 'the tidying')
  assert.ok(existsSync(join(b.home.work, task.id)))
  b.backend.behave({ cutUploads: 0 })
  assert.equal((await b.last(task)).type, 'done')
  await eventually(() => !existsSync(join(b.home.work, task.id)), 'the folder of the sent build to go')
})

const KEY = `ghp_${'a1B2'.repeat(9)}`

const REPORT = [`Fixed sum with ${KEY}.`, '```legan', `{"criteria":[{"n":1,"claim":"done","places":["src/sum.js"]}],"alsoFound":["${KEY} is in the open"]}`, '```'].join('\\n')

async function cutInTheChecks(t) {
  const b = await builder(t, { checks: ['test -e "$GO" || { touch ../checking; sleep 60; }'], sandbox: { ...plainly, contained: (command, place) => plainly.contained(command, { ...place, env: { ...place.env, GO: join(b.dir, 'go') } }) } })
  const task = b.order(`fs.appendFileSync('../../../agent-runs', 'x'); ${FIX.replace('Fixed sum.', REPORT)}`)
  await eventually(() => existsSync(join(b.home.work, task.id, 'checking')), 'the check')
  await b.runner.close()
  writeFileSync(join(b.dir, 'go'), '')
  const journals = join(b.home.home, 'runner-runs')
  const [name] = readdirSync(journals)
  return { ...b, task, journals, journal: join(journals, name) }
}

test('a build that is stopped while its checks run again after a restart still reports what the program counted', UNIX, async t => {
  const b = await cutInTheChecks(t)
  rmSync(join(b.dir, 'go'))
  const checking = () => readdirSync(b.home.work).map(name => join(b.home.work, name, 'checking')).filter(existsSync)
  for (const mark of checking()) rmSync(mark)
  b.start()
  await eventually(() => checking().length, 'the check to run again')
  b.backend.askStop(b.task.id)
  const { type, tokens } = await b.last(b.task)
  assert.deepEqual([type, tokens], ['stopped', TOKENS])
})

test('a build that was stopped, or that asks a question, reports what the program counted', UNIX, async t => {
  const b = await builder(t)
  const stopped = b.order("process.on('SIGINT', () => { done('Fixed sum.'); setTimeout(() => process.exit(0), 100) }); say('Working.'); wait()")
  await b.backend.until(() => b.backend.events(stopped.id).some(e => e.type === 'text'), 20_000, 'the first words')
  b.backend.askStop(stopped.id)
  const { type, tokens, costUsd } = await b.last(stopped)
  assert.deepEqual([type, tokens, costUsd], ['stopped', TOKENS, 0.002])
  const asked = await b.last(b.order("done('LEGAN_QUESTION: Which sum?')", { attempt: 2 }))
  assert.deepEqual([asked.type, asked.tokens], ['question', TOKENS])
})

test('a restart during the checks runs them again and the build arrives as finished', UNIX, async t => {
  const b = await cutInTheChecks(t)
  const kept = readFileSync(b.journal, 'utf8')
  for (const secret of [KEY, b.config.token, 'appendFileSync']) assert.ok(!kept.includes(secret), `the journal holds ${secret}`)
  b.start()
  const done = await b.last(b.task)
  assert.deepEqual([done.type, done.text, done.costUsd], ['done', 'Fixed sum with [redacted].', 0.002], JSON.stringify(done))
  assert.deepEqual([done.tokens, 'tokens' in done.evidence], [TOKENS, false])
  assert.deepEqual([done.said.criteria, done.said.alsoFound], [[{ n: 1, claim: 'done', places: [{ path: 'src/sum.js', found: true }] }], ['[redacted] is in the open']])
  assert.equal(done.evidence.head, run(b.folder, 'rev-parse', 'legan/wo-1-attempt-1'))
  assert.deepEqual([done.evidence.base, done.evidence.checks[0].status], [b.first, 'passed'])
  assert.deepEqual(done.evidence.files.map(file => file.path), ['src/sum.js'])
  assert.equal(readFileSync(join(b.home.home, 'agent-runs'), 'utf8'), 'x', 'the agent ran once')
  await eventually(() => !readdirSync(b.journals).length, 'the journal to be removed')
})

test('checks that three restarts cut off are not started again, and the build still arrives as finished', UNIX, async t => {
  const b = await cutInTheChecks(t)
  writeFileSync(b.journal, readFileSync(b.journal, 'utf8').replace('{"built":{', '{"built":{"restarts":3,'))
  b.start()
  const done = await b.last(b.task)
  assert.equal(done.type, 'done', JSON.stringify(done))
  assert.deepEqual([done.evidence.checks[0].status, done.evidence.restarts], ['not_run', undefined])
  assert.match(done.evidence.checks[0].reason, /restarted 4 times/)
})

for (const [what, left] of [['an older runner', () => ''], ['a save that was cut short', record => record.slice(0, record.length / 2)]]) {
  test(`a build in the journal of ${what} is reported as cut off`, UNIX, async t => {
    const b = await cutInTheChecks(t)
    const records = readFileSync(b.journal, 'utf8').split('\n')
    assert.ok(records.some(record => record.startsWith('{"built"')))
    writeFileSync(b.journal, records.map(record => record.startsWith('{"built"') ? left(record) : record).join('\n'))
    b.start()
    assert.equal((await b.last(b.task)).reason, 'runner_restarted')
  })
}
