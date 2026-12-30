import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { NEEDS_REASON, REFUSED, sweep } from './heavy-slot.mjs'

const script = join(import.meta.dirname, 'heavy-slot.mjs')
const sleeper = `process.stdout.write('held\\n'); setInterval(() => {}, 1000)`

function slotDir(t) {
  const dir = mkdtempSync(join(tmpdir(), 'heavy-slot-test-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

function envFor(dir, extra = {}) {
  const inherited = Object.fromEntries(Object.entries(process.env).filter(([name]) => !['CI', 'LEGAN_HEAVY_HELD', 'LEGAN_LOCAL'].includes(name)))
  return { ...inherited, TMPDIR: dir, LEGAN_HEAVY_DIR: dir, LEGAN_HEAVY_SLOTS: '1', LEGAN_HEAVY_WAIT: '0', LEGAN_LOCAL: 'iterating on a failure CI showed', ...extra }
}

const runNow = (env, label, ...command) => spawnSync(process.execPath, [script, label, '--', ...command], { env, encoding: 'utf8' })

function holdSlot(t, env, label) {
  const child = spawn(process.execPath, [script, label, '--', process.execPath, '-e', sleeper], { env, stdio: ['ignore', 'pipe', 'pipe'] })
  const exited = new Promise(resolve => child.once('exit', resolve))
  t.after(() => child.kill('SIGKILL'))
  const held = new Promise((resolve, reject) => {
    child.stdout.on('data', chunk => String(chunk).includes('held') && resolve())
    child.once('exit', code => reject(new Error(`holder exited with ${code}`)))
  })
  return { child, held, exited, stop: () => { child.kill('SIGTERM'); return exited } }
}

const slots = dir => readdirSync(dir).filter(name => name.startsWith('slot-'))

test('holders on this machine never exceed the capacity, and a signal releases the slot', async t => {
  const dir = slotDir(t)
  const env = envFor(dir, { LEGAN_HEAVY_SLOTS: '2' })
  const first = holdSlot(t, env, 'first check')
  const second = holdSlot(t, env, 'second check')
  await Promise.all([first.held, second.held])
  assert.equal(slots(dir).length, 2)
  const third = runNow(env, 'third check', process.execPath, '-e', 'console.log("ran")')
  assert.equal(third.status, REFUSED)
  assert.doesNotMatch(third.stdout, /ran/)
  await first.stop()
  assert.equal(slots(dir).length, 1)
  const fourth = runNow(env, 'fourth check', process.execPath, '-e', 'console.log("ran")')
  assert.equal(fourth.status, 0, fourth.stderr)
  assert.match(fourth.stdout, /ran/)
  await second.stop()
  assert.deepEqual(slots(dir), [])
})

test('a slot whose process is gone is reclaimed', t => {
  const dir = slotDir(t)
  const gone = spawnSync(process.execPath, ['-e', '']).pid
  writeFileSync(join(dir, 'slot-0.json'), JSON.stringify({ pid: gone, label: 'crashed check', cwd: dir, start: Date.now() }))
  const run = runNow(envFor(dir), 'next check', process.execPath, '-e', 'console.log("ran")')
  assert.equal(run.status, 0, run.stderr)
  assert.match(run.stdout, /ran/)
  assert.deepEqual(slots(dir), [])
})

test('a check started by a slot holder runs in its parent\'s slot', t => {
  const dir = slotDir(t)
  const inner = [script, 'inner check', '--', process.execPath, '-e', 'console.log("inner ran")']
  const run = runNow(envFor(dir), 'outer check', process.execPath, ...inner)
  assert.equal(run.status, 0, run.stderr)
  assert.match(run.stdout, /inner ran/)
})

test('a full machine names the holders and refuses with the way to send the check to CI', async t => {
  const dir = slotDir(t)
  const env = envFor(dir)
  const holder = holdSlot(t, env, 'npm run test:stories')
  await holder.held
  const run = runNow(env, 'check-ui.mjs', process.execPath, '-e', '')
  assert.equal(run.status, REFUSED)
  assert.match(run.stderr, /all 1 on this machine are busy \(npm run test:stories in \S+ for \d+s\)/)
  assert.match(run.stderr, /Refused: "check-ui\.mjs" needs a heavy-check slot/)
  assert.match(run.stderr, /node ci\/dev\.mjs land --title "type\(scope\): subject" --body-file <file>/)
  assert.match(run.stderr, /node ci\/dev\.mjs land --status --wait/)
  await holder.stop()
})

test('a waiting check starts once a slot frees', async t => {
  const dir = slotDir(t)
  const env = envFor(dir)
  const holder = holdSlot(t, env, 'first check')
  await holder.held
  const waiter = spawn(process.execPath, [script, 'second check', '--', process.execPath, '-e', 'console.log("ran")'], {
    env: { ...env, LEGAN_HEAVY_WAIT: '600' }, stdio: ['ignore', 'pipe', 'pipe'],
  })
  let out = ''
  waiter.stdout.on('data', chunk => { out += chunk })
  const waiting = new Promise(resolve => waiter.stderr.on('data', chunk => /waiting up to 10m00s/.test(chunk) && resolve()))
  const exited = new Promise(resolve => waiter.once('exit', resolve))
  await waiting
  await holder.stop()
  assert.equal(await exited, 0)
  assert.match(out, /ran/)
})

test('CI skips the slots', t => {
  const dir = slotDir(t)
  const env = envFor(dir, { CI: 'true', LEGAN_HEAVY_DIR: join(dir, 'unused') })
  const run = runNow(env, 'ci check', process.execPath, '-e', 'console.log("ran")')
  assert.equal(run.status, 0, run.stderr)
  assert.deepEqual(readdirSync(dir), [])
})

test('outside CI a heavy check needs a stated reason, and refuses at once with the way to get it from CI', t => {
  const dir = slotDir(t)
  for (const reason of [undefined, 'too short']) {
    const env = envFor(dir)
    if (reason === undefined) delete env.LEGAN_LOCAL
    else env.LEGAN_LOCAL = reason
    const run = runNow(env, 'npm run test:stories', process.execPath, '-e', 'console.log("ran")')
    assert.equal(run.status, NEEDS_REASON)
    assert.doesNotMatch(run.stdout, /ran/)
    assert.match(run.stderr, /Not started: "npm run test:stories" is a heavy check, and heavy checks run on CI/)
  }
  assert.deepEqual(slots(dir), [])
})

test('a caller that can only run here states its own reason, and still takes a slot and is logged', async t => {
  const dir = slotDir(t)
  const env = envFor(dir)
  delete env.LEGAN_LOCAL
  const code = `import(${JSON.stringify(script)}).then(m => m.heavySlot('node ci/proof.mjs', { reason: 'draws pictures only this machine has' })).then(release => { console.log('ran'); release(); process.exit(0) })`
  const run = spawnSync(process.execPath, ['--input-type=module', '-e', code], { env, encoding: 'utf8' })
  assert.equal(run.status, 0, run.stderr)
  assert.match(run.stdout, /ran/)
  const [line] = readFileSync(join(dir, 'runs.jsonl'), 'utf8').trim().split('\n').map(text => JSON.parse(text))
  assert.equal(line.label, 'node ci/proof.mjs')
  assert.equal(line.reason, 'draws pictures only this machine has')
  const holder = holdSlot(t, envFor(dir), 'npm run test:stories')
  await holder.held
  const busy = spawnSync(process.execPath, ['--input-type=module', '-e', code], { env, encoding: 'utf8' })
  assert.equal(busy.status, REFUSED, 'a full machine refuses it like any heavy check')
  assert.doesNotMatch(busy.stdout, /ran/)
  await holder.stop()
})

test('a reason that repeats a test is refused and points at remote --repeat', t => {
  const dir = slotDir(t)
  for (const reason of ['repeat a flaky film test that CI cannot loop', 'run the documents story 20 times']) {
    const run = runNow(envFor(dir, { LEGAN_LOCAL: reason }), 'node ci/verify.mjs drive', process.execPath, '-e', 'console.log("ran")')
    assert.equal(run.status, NEEDS_REASON)
    assert.doesNotMatch(run.stdout, /ran/)
    assert.match(run.stderr, /Not started: "node ci\/verify\.mjs drive" with a reason that repeats a test/)
    assert.match(run.stderr, /node ci\/dev\.mjs remote <task> --repeat <n>/)
  }
  assert.deepEqual(slots(dir), [])
})

test('each granted local run is logged with its reason, and --log sums them up', t => {
  const dir = slotDir(t)
  const env = envFor(dir, { LEGAN_LOCAL: 'check-ui failed on CI run 42' })
  const run = runNow(env, 'npm run check:ui', process.execPath, '-e', '')
  assert.equal(run.status, 0, run.stderr)
  const [line, ...rest] = readFileSync(join(dir, 'runs.jsonl'), 'utf8').trim().split('\n').map(text => JSON.parse(text))
  assert.deepEqual(rest, [])
  assert.equal(line.label, 'npm run check:ui')
  assert.equal(line.reason, 'check-ui failed on CI run 42')
  assert.equal(typeof line.seconds, 'number')
  assert.ok(line.worktree)
  const log = spawnSync(process.execPath, [script, '--log'], { env, encoding: 'utf8' })
  assert.equal(log.status, 0, log.stderr)
  assert.match(log.stdout, /1 local heavy run since/)
  assert.match(log.stdout, /npm run check:ui .* check-ui failed on CI run 42/)
})

function sleeperProcess(t, args = []) {
  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)', ...args], { stdio: 'ignore' })
  t.after(() => child.kill('SIGKILL'))
  return { child, exited: new Promise(resolve => child.once('exit', (code, signal) => resolve(signal ?? code))) }
}

test('the sweep stops a stack past the idle limit whose agent is gone, and keeps one whose agent is alive', async t => {
  const dir = slotDir(t)
  const gone = spawnSync(process.execPath, ['-e', '']).pid
  const orphaned = sleeperProcess(t)
  const owned = sleeperProcess(t)
  const fresh = sleeperProcess(t)
  const old = Date.now() - 31 * 60_000
  const stack = (pid, owner, start) => JSON.stringify({ pid, label: 'node ci/verify.mjs stack up', worktree: dir, start, stack: true, owner })
  writeFileSync(join(dir, 'slot-0.json'), stack(orphaned.child.pid, gone, old))
  writeFileSync(join(dir, `stack-${owned.child.pid}.json`), stack(owned.child.pid, process.pid, old))
  writeFileSync(join(dir, `stack-${fresh.child.pid}.json`), stack(fresh.child.pid, gone, Date.now()))
  writeFileSync(join(dir, `stack-${gone}.json`), stack(gone, gone, old))
  const said = []
  const swept = sweep({ LEGAN_HEAVY_DIR: dir }, line => said.push(line), { tmp: dir })
  assert.deepEqual(swept.stacks, [orphaned.child.pid])
  assert.equal(await orphaned.exited, 'SIGTERM')
  assert.equal(owned.child.exitCode, null)
  assert.equal(fresh.child.exitCode, null)
  assert.equal(existsSync(join(dir, `stack-${gone}.json`)), false)
  assert.match(said.join('\n'), /swept: stopped node ci\/verify\.mjs stack up in \S+, up 31m\d\ds with its agent gone/)
})

test('the sweep leaves a stack that was used in the last minutes alone, whoever started it, and tells the one it stops who did it and why', async t => {
  const dir = slotDir(t)
  const gone = spawnSync(process.execPath, ['-e', '']).pid
  const start = async name => {
    const touched = join(dir, `${name}.json`)
    writeFileSync(touched, '{}')
    const source = `import { registerStack, stoppedBy, stopWhenIdle } from ${JSON.stringify(script)}
process.on('SIGTERM', () => { console.log('stopped by: ' + stoppedBy()); process.exit(0) })
registerStack('fake stack', { owner: ${gone} })
stopWhenIdle(${JSON.stringify(touched)}, () => {})
console.log('registered')
setInterval(() => {}, 1000)`
    const child = spawn(process.execPath, ['--input-type=module', '-e', source], { env: envFor(dir), stdio: ['ignore', 'pipe', 'inherit'] })
    t.after(() => child.kill('SIGKILL'))
    const stack = { child, touched, out: '', closed: new Promise(resolve => child.once('close', resolve)) }
    await new Promise((resolve, reject) => {
      child.stdout.on('data', chunk => { stack.out += chunk; if (stack.out.includes('registered')) resolve() })
      child.once('exit', code => reject(new Error(`stack exited with ${code}: ${stack.out}`)))
    })
    const path = join(dir, `stack-${child.pid}.json`)
    writeFileSync(path, JSON.stringify({ ...JSON.parse(readFileSync(path, 'utf8')), start: Date.now() - 45 * 60_000 }))
    return stack
  }
  const ago = minutes => new Date(Date.now() - minutes * 60_000)
  const used = await start('used')
  const unused = await start('unused')
  utimesSync(used.touched, ago(9), ago(9))
  utimesSync(unused.touched, ago(11), ago(11))
  const swept = sweep({ LEGAN_HEAVY_DIR: dir }, () => {}, { tmp: dir, by: 'node ci/proof.mjs' })
  assert.deepEqual(swept.stacks, [unused.child.pid])
  await unused.closed
  assert.match(unused.out, new RegExp(`stopped by: node ci/proof\\.mjs in \\S+ \\(process ${process.pid}\\) stopped it: up 45m\\d\\ds, unused for 11m\\d\\ds, with its agent gone`))
  assert.equal(used.child.exitCode, null)
  utimesSync(used.touched, ago(11), ago(11))
  assert.deepEqual(sweep({ LEGAN_HEAVY_DIR: dir }, () => {}, { tmp: dir }).stacks, [used.child.pid])
})

test('the sweep stops a Chrome left behind by a check that exited, and leaves one its check still runs', async t => {
  const dir = slotDir(t)
  const left = spawnSync('sh', ['-c', `${process.execPath} -e 'setInterval(() => {}, 1000)' -- --user-data-dir=${join(dir, 'legan-stories-left')} >/dev/null 2>&1 & echo $!`], { encoding: 'utf8' })
  const leftPid = Number(left.stdout.trim())
  t.after(() => { try { process.kill(leftPid, 'SIGKILL') } catch {} })
  const kept = sleeperProcess(t, ['--', `--user-data-dir=${join(dir, 'legan-stories-kept')}`])
  const other = sleeperProcess(t, ['--', `--user-data-dir=${join(dir, 'someone-else')}`])
  await new Promise(resolve => setTimeout(resolve, 300))
  const swept = sweep({ LEGAN_HEAVY_DIR: dir }, () => {}, { tmp: dir, orphanMs: 0 })
  assert.ok(swept.chromes.includes(leftPid), `swept ${swept.chromes} but not ${leftPid}`)
  assert.ok(!swept.chromes.includes(kept.child.pid))
  assert.ok(!swept.chromes.includes(other.child.pid))
})

test('a stack stops itself after the idle limit with no command touching it, and its record goes', async t => {
  const dir = slotDir(t)
  const touched = join(dir, 'state.json')
  writeFileSync(touched, '{}')
  const module = join(import.meta.dirname, 'heavy-slot.mjs')
  const stack = `import { registerStack, stopWhenIdle } from ${JSON.stringify(module)}
registerStack('fake stack')
stopWhenIdle(${JSON.stringify(touched)}, limit => { console.log('idle after ' + limit); process.exit(0) })
console.log('registered')
setInterval(() => {}, 1000)`
  const child = spawn(process.execPath, ['--import=' + join(process.cwd(), '../ci/calendar-clock.mjs'), '--input-type=module', '-e', stack], { env: envFor(dir, { LEGAN_STACK_IDLE_MINUTES: '0.02' }), stdio: ['ignore', 'pipe', 'pipe'] })
  const keepTouching = setInterval(() => utimesSync(touched, new Date(), new Date()), 200)
  t.after(() => { clearInterval(keepTouching); child.kill('SIGKILL') })
  let out = ''
  const exited = new Promise(resolve => child.once('exit', resolve))
  const registered = new Promise((resolve, reject) => {
    child.stdout.on('data', chunk => { out += chunk; if (out.includes('registered')) resolve() })
    child.once('exit', code => reject(new Error(`stack exited with ${code} before it registered: ${out}`)))
  })
  await registered
  assert.ok(existsSync(join(dir, `stack-${child.pid}.json`)))
  const started = Date.now()
  await new Promise(resolve => setTimeout(resolve, 2500))
  clearInterval(keepTouching)
  assert.equal(child.exitCode, null)
  assert.equal(await exited, 0)
  assert.ok(Date.now() - started >= 2500)
  assert.match(out, /idle after 1s/)
  assert.equal(existsSync(join(dir, `stack-${child.pid}.json`)), false)
})
