import assert from 'node:assert/strict'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { legan } from '../home.mjs'
import { AGENT_HOME, TIDYING_MARK, holdFolder, waitTidying } from '../place.mjs'
import { build, forgetOld } from '../work.mjs'
import { FIX, SLOW_BUILD, UNIX, builder, plainly } from './builder.mjs'
import { commit, put, repository, run } from './git-fixture.mjs'
import { eventually } from './harness.mjs'

test('a build asks the remote once before starting the agent, learns a renamed default branch, and reports fetch errors as before', UNIX, async t => {
  const b = await builder(t)
  run(b.folder, 'checkout', '-qb', 'trunk')
  const pushed = commit(b.folder, { 'src/trunk.js': 'export const ok = true\n' }, 'On trunk')
  run(b.folder, 'push', '-q', 'origin', 'trunk')
  run(b.bare, 'symbolic-ref', 'HEAD', 'refs/heads/trunk')
  run(b.folder, 'checkout', '-q', 'main')

  const trips = join(b.dir, 'trips')
  const helper = join(b.dir, 'upload-pack')
  writeFileSync(helper, `#!/bin/sh\necho x >> ${JSON.stringify(trips)}\nexec git-upload-pack "$@"\n`)
  chmodSync(helper, 0o755)
  run(b.folder, 'config', 'remote.origin.uploadpack', helper)

  const seen = join(b.dir, 'before-agent')
  const done = await b.last(b.order(`fs.writeFileSync(${JSON.stringify(seen)}, fs.readFileSync(${JSON.stringify(trips)}, 'utf8')); ${FIX}`), SLOW_BUILD)
  assert.equal(done.type, 'done', JSON.stringify(done))
  assert.equal(readFileSync(seen, 'utf8').trim().split('\n').length, 1)
  assert.equal(done.evidence.base, pushed)
  assert.deepEqual(done.evidence.fits, { branch: 'trunk', commit: pushed, answer: 'yes' })

  run(b.bare, 'update-ref', '--no-deref', 'HEAD', pushed)
  const detached = await b.last(b.order(FIX, { attempt: 2 }), SLOW_BUILD)
  assert.equal(detached.reason, 'fetch_failed')
  assert.match(detached.error, /^The remote origin of git\.example\.com\/acme\/app has no default branch now\. Set one on its Git server, then build again\.$/)

  rmSync(b.bare, { recursive: true, force: true })
  const away = await b.last(b.order(FIX, { attempt: 3 }), SLOW_BUILD)
  assert.equal(away.reason, 'fetch_failed')
  assert.match(away.error, /^This computer couldn't get the latest main branch of git\.example\.com\/acme\/app\. Its remote can't be reached/)
})

test('the comparison with the default branch runs beside the checks, and Stop ends both at once', UNIX, async t => {
  const b = await builder(t, { checks: ['for i in $(seq 200); do [ -e "$COMPARE" ] && exit 0; sleep 0.05; done; exit 1'], sandbox: { ...plainly, contained: (command, place) => plainly.contained(command, { ...place, env: { ...place.env, COMPARE: join(b.dir, 'compare-started') } }) } })
  const agentDone = join(b.dir, 'agent-done')
  const compareStarted = join(b.dir, 'compare-started')
  const helper = join(b.dir, 'upload-pack')
  writeFileSync(helper, `#!/bin/sh\nif [ -e ${JSON.stringify(agentDone)} ]; then touch ${JSON.stringify(compareStarted)}; fi\nexec git-upload-pack "$@"\n`)
  chmodSync(helper, 0o755)
  run(b.folder, 'config', 'remote.origin.uploadpack', helper)

  const done = await b.last(b.order(`fs.writeFileSync(${JSON.stringify(agentDone)}, ''); ${FIX}`), SLOW_BUILD)
  assert.equal(done.type, 'done', JSON.stringify(done))
  assert.equal(done.evidence.checks[0].status, 'passed')
  assert.deepEqual(done.evidence.fits, { branch: 'main', commit: b.first, answer: 'yes' })

  const checkStarted = join(b.dir, 'check-started')
  const stopCompare = join(b.dir, 'stop-compare')
  const c = await builder(t, { checks: [`touch ${JSON.stringify(checkStarted)}; sleep 60`] })
  const stopHelper = join(c.dir, 'upload-pack')
  const stopAgentDone = join(c.dir, 'agent-done')
  writeFileSync(stopHelper, `#!/bin/sh\nif [ -e ${JSON.stringify(stopAgentDone)} ]; then touch ${JSON.stringify(stopCompare)}; exec sleep 60; fi\nexec git-upload-pack "$@"\n`)
  chmodSync(stopHelper, 0o755)
  run(c.folder, 'config', 'remote.origin.uploadpack', stopHelper)
  const task = c.order(`fs.writeFileSync(${JSON.stringify(stopAgentDone)}, ''); ${FIX}`)
  await eventually(() => existsSync(checkStarted) && existsSync(stopCompare), 'both check and comparison to start', SLOW_BUILD)
  const asked = performance.now()
  c.backend.askStop(task.id)
  assert.equal((await c.last(task, SLOW_BUILD)).type, 'stopped')
  assert.ok(performance.now() - asked < 15_000)
  const folder = join(c.home.work, task.id)
  const left = existsSync(folder) ? readdirSync(folder, { recursive: true }).filter(name => /legan-fits-/.test(name)) : []
  assert.deepEqual(left, [])
})

test('logs and evidence files upload up to 4 at a time and land in their original order', UNIX, async t => {
  const dir = mkdtempSync(join(tmpdir(), 'legan-uploads-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const source = repository(dir)
  const home = legan(join(dir, 'home'))
  mkdirSync(home.work, { recursive: true })
  const repo = {
    key: source.key,
    path: source.folder,
    remote: 'origin',
    defaultBranch: 'main',
    host: 'other',
    name: 'app',
    checks: Array.from({ length: 6 }, (_, i) => ({ name: `check-${i + 1}`, command: `echo log-${i + 1}`, online: false })),
  }

  const runOnce = (job, send) => build(job, {
    id: `run_01J000000000000000000000${job.attempt}`,
    home,
    repos: [repo],
    repo,
    blocked: null,
    secrets: [],
    signal: new AbortController().signal,
    transfers: 4,
    checkMs: 20_000,
    limitMs: 20_000,
    contained: plainly.contained,
    agent: 'claude',
    model: 'haiku',
    prompt: 'Fix',
    agentEnded: () => null,
    limited: async () => ({}),
    onLimits: () => {},
    emit: () => {},
    onAgent: () => {},
    onSpent: () => {},
    onDone: () => {},
    onBuilt: () => {},
    log: () => {},
    send,
    runAgent: async ({ cwd, onLine }) => {
      writeFileSync(join(cwd, 'src/sum.js'), `export const sum = (a, b) => a + b + ${job.attempt}\n`)
      onLine(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: 'Fixed.' }))
      return { code: 0, signal: null, stderr: '', left: 0 }
    },
  })

  const first = await runOnce({ action: 'build', order: 'wo1', key: 'WO-1', attempt: 1, title: 'One', repository: repo.key, from: null }, async name => ({ fileId: `first:${name}` }))
  let inFlight = 0
  let maxInFlight = 0
  let seen = 0
  const send = async (name, full) => {
    const order = ++seen
    inFlight++
    if (inFlight > maxInFlight) maxInFlight = inFlight
    await new Promise(ok => setTimeout(ok, (10 - order) * 20))
    const text = readFileSync(full, 'utf8').trim()
    inFlight--
    return { fileId: `id:${name}:${text}` }
  }
  const second = await runOnce({ action: 'build', order: 'wo1', key: 'WO-1', attempt: 2, title: 'Two', repository: repo.key, from: first.evidence.head }, send)
  assert.equal(maxInFlight, 4)
  assert.ok(second.evidence.patch.startsWith('id:changes.patch:'))
  assert.ok(second.evidence.since.patch.startsWith('id:since.patch:'))
  assert.deepEqual(second.evidence.checks.map(check => check.log), Array.from({ length: 6 }, (_, i) => `id:check-${i + 1}.log:log-${i + 1}`))
})

test('a retry moves an old folder aside without waiting for its clean-up, shows a step when waiting, and restarts clean up leftovers safely', UNIX, async t => {
  let gateTidy = false
  let tidyStarted = false
  const b = await builder(t, {
    install: 'mkdir -p deps && echo installed > deps/tool',
    files: { '.gitignore': 'deps/\n', 'src/sum.js': 'export const sum = (a, b) => a - b\n' },
    sandbox: {
      problem: async () => null,
      contained: (command, place) => {
        if (gateTidy && command.startsWith('chmod -R')) {
          tidyStarted = true
          return { file: process.execPath, args: ['-e', `const fs = require('node:fs'); const go = () => fs.existsSync(${JSON.stringify(join(b.dir, 'tidy-go'))}) ? process.exit(0) : setTimeout(go, 25); go()`], cwd: place.folder, env: process.env }
        }
        return plainly.contained(command, place)
      },
    },
  })
  const first = await b.last(b.order(FIX), SLOW_BUILD)
  assert.equal(first.type, 'done', JSON.stringify(first))
  await waitTidying()
  const [orderDir] = readdirSync(b.home.work).filter(name => name.startsWith('order-')).map(name => join(b.home.work, name))
  for (const sub of ['code', 'tmp', 'home']) mkdirSync(join(orderDir, sub), { recursive: true })
  writeFileSync(join(orderDir, 'code/half.js'), 'kept\n')
  gateTidy = true

  const second = await b.last(b.order(FIX, { attempt: 2 }), SLOW_BUILD)
  assert.equal(second.type, 'done', JSON.stringify(second))
  await eventually(() => tidyStarted, 'background tidy to start')
  const [beforeDir] = readdirSync(b.home.work).filter(name => /-before/.test(name)).map(name => join(b.home.work, name))
  assert.ok(existsSync(join(beforeDir, TIDYING_MARK)))
  await forgetOld(b.home.work, [], { olderThanMs: 0, now: Date.now() + 10_000, log: () => {} })
  assert.ok(existsSync(beforeDir), 'a folder held by background tidying is not removed')
  writeFileSync(join(b.dir, 'tidy-go'), '')
  await waitTidying()
  assert.equal(existsSync(join(beforeDir, TIDYING_MARK)), false)
  assert.equal(existsSync(join(beforeDir, 'tmp')), false)
  assert.ok(existsSync(join(beforeDir, 'code/half.js')))

  gateTidy = false
  const letGo = holdFolder(orderDir)
  const thirdTask = b.order(FIX, { attempt: 3 })
  try {
    await eventually(() => b.backend.events(thirdTask.id).some(e => e.type === 'step' && e.id === 'legan-wait'), 'wait step to appear', SLOW_BUILD)
  } finally {
    letGo()
  }
  const third = await b.last(thirdTask, SLOW_BUILD)
  assert.equal(third.type, 'done', JSON.stringify(third))
  const events = b.backend.events(thirdTask.id)
  const waited = events.find(e => e.type === 'step' && e.id === 'legan-wait')
  const waitedDone = events.find(e => e.type === 'stepDone' && e.id === 'legan-wait')
  assert.equal(waited?.label, 'Waiting for the last attempt to finish')
  assert.equal(waitedDone?.ok, true)

  const trashCrashed = join(b.home.work, 'tidy-crashed')
  const trashHeld = join(b.home.work, 'tidy-held')
  const crashedBefore = join(b.home.work, 'run_01J00000000000000000000001-before')
  put(trashCrashed, { 'a.txt': 'x' })
  put(trashHeld, { 'b.txt': 'y' })
  put(crashedBefore, { [TIDYING_MARK]: '', 'tmp/x': '1', 'home/y': '2', 'code/half.js': 'keep', [`code/.git/${AGENT_HOME}/z`]: '3' })
  const releaseHeld = holdFolder(trashHeld)
  try {
    await forgetOld(b.home.work, [], { olderThanMs: 7 * 24 * 60 * 60 * 1000, log: () => {} })
    assert.equal(existsSync(trashCrashed), false)
    assert.equal(existsSync(trashHeld), true)
    assert.equal(existsSync(join(crashedBefore, TIDYING_MARK)), false)
    assert.equal(existsSync(join(crashedBefore, 'tmp')), false)
    assert.equal(existsSync(join(crashedBefore, 'home')), false)
    assert.equal(existsSync(join(crashedBefore, `code/.git/${AGENT_HOME}`)), false)
    assert.equal(readFileSync(join(crashedBefore, 'code/half.js'), 'utf8'), 'keep')
  } finally {
    releaseHeld()
  }
})
