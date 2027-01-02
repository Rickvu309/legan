import assert from 'node:assert/strict'
import { constants, copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { contained, sandboxProblem } from '../sandbox.mjs'
import { checkSlots } from '../work.mjs'
import { FIX, SLOW_BUILD, UNIX, builder, plainly } from './builder.mjs'
import { alive, eventually, hasPid, pidIn } from './harness.mjs'

const SLOTS = checkSlots()
const APART = { skip: process.platform === 'win32' ? 'Legan builds on Linux and macOS' : SLOTS < 2 && 'this computer takes one check at a time' }
const AGAIN = 'Running the checks again, in order'
const stepsOf = (b, task) => b.backend.events(task.id).filter(event => event.type === 'step').map(event => event.label)
const remembered = b => readdirSync(b.home.work).some(name => name.startsWith('ordered-'))
const SANDBOX = { skip: process.platform !== 'linux' || (await sandboxProblem() ? 'needs a sandbox: Linux bubblewrap' : false) }

function supportsReflink() {
  const probe = mkdtempSync(join(tmpdir(), 'legan-reflink-test-'))
  try {
    const a = join(probe, 'a')
    writeFileSync(a, 'x')
    copyFileSync(a, join(probe, 'b'), constants.COPYFILE_FICLONE_FORCE)
    return true
  } catch {
    return false
  } finally {
    rmSync(probe, { recursive: true, force: true })
  }
}

const NO_REFLINK = { skip: process.platform === 'win32' || (supportsReflink() ? 'disk supports clone-copy' : false) }

test('checks run side by side, the first in code and no more at once than this computer takes, and show in their order', APART, async t => {
  const commands = Array.from({ length: 6 }, (_, n) => `mkdir ../on-${n}; sleep 0.5; echo "$(find .. -maxdepth 1 -name 'on-*' 2>/dev/null | wc -l) at once, check ${n} in $(basename "$PWD")"; rmdir ../on-${n}`)
  const b = await builder(t, { checks: commands })
  const task = b.order(FIX)
  const { evidence } = await b.last(task, SLOW_BUILD)
  assert.deepEqual(evidence.checks.map(({ status }) => status), commands.map(() => 'passed'))
  const said = evidence.checks.map(({ log }) => b.fileOf(log).trim())
  assert.match(said[0], /check 0 in code$/)
  for (let n = 1; n < commands.length; n++) assert.match(said[n], new RegExp(`check ${n} in aside-code-`))
  const most = Math.max(...said.map(line => Number.parseInt(line, 10)))
  assert.ok(most >= 2 && most <= checkSlots(), `${most} ran at once, this computer takes ${checkSlots()}`)
  assert.ok(!stepsOf(b, task).includes(AGAIN))
  assert.deepEqual(readdirSync(join(b.home.work, task.id)).filter(name => name.startsWith('aside-')), [])
})

test('a first check that fails only because others run beside it runs again from a clean start, and passes', APART, async t => {
  const first = 'test ! -e dist && mkdir dist && sleep 0.5 && ! kill -0 "$(cat ../beside.pid 2>/dev/null)" 2>/dev/null'
  const second = 'echo $$ > ../beside.pid; exec sleep 1'
  const b = await builder(t, { checks: [first, second], files: { '.gitignore': 'dist/\n', 'src/sum.js': 'x\n' } })
  const task = b.order(FIX)
  const { evidence } = await b.last(task, SLOW_BUILD)
  assert.deepEqual(evidence.checks.map(({ status }) => status), ['passed', 'passed'])
  assert.ok(stepsOf(b, task).includes(AGAIN))
  assert.ok(remembered(b), 'remembered in order')
})

test('when the build folder can’t be copied the checks run in order, and pass as before', APART, async t => {
  const full = { ...plainly, contained: (command, place) => plainly.contained(place.env?.TO_CODE ? 'echo "cp: No space left on device" >&2; exit 1' : command, place) }
  const b = await builder(t, { checks: ['basename "$PWD"', 'basename "$PWD" # again'], sandbox: full })
  const task = b.order(FIX)
  const { evidence } = await b.last(task, SLOW_BUILD)
  assert.deepEqual(evidence.checks.map(({ status, log }) => [status, b.fileOf(log).trim()]), [['passed', 'code'], ['passed', 'code']])
  assert.ok(!stepsOf(b, task).includes(AGAIN))
  assert.ok(b.lines.some(line => /checks in order, because the build folder couldn't be copied: .*No space left on device/.test(line)), b.lines.join('\n'))
  assert.equal(remembered(b), false)
})

test('each parallel check sees only the commit and packages, never another check’s leftovers', APART, async t => {
  const dirty = 'echo broken > src/sum.js && echo stray > extra.js && mkdir -p deps && echo other > deps/leftover && echo t > "$TMPDIR/leftover" && echo h > "$HOME/leftover" && git config alias.st "!echo bad"'
  const clean = 'sleep 0.1; grep -q "a + b" src/sum.js && test ! -e extra.js && test ! -e deps/leftover && test ! -e "$TMPDIR/leftover" && test ! -e "$HOME/leftover" && test -z "$(git status --porcelain)" && grep -q installed deps/tool && grep -q module "$HOME/kept/module"'
  const wrapped = (command, place) => ({ file: '/bin/sh', args: ['-c', command], cwd: place.folder, env: { ...process.env, HOME: place.ownHome, TMPDIR: place.temp, ...place.env } })
  const b = await builder(t, {
    files: { '.gitignore': 'deps/\n', 'src/sum.js': 'export const sum = (a, b) => a - b\n' },
    install: 'mkdir -p deps "$HOME/kept" && echo installed > deps/tool && echo module > "$HOME/kept/module" && chmod 555 deps/tool',
    checks: [dirty, `${clean} && echo check-2`, `${clean} && echo check-3`],
    sandbox: { problem: async () => null, contained: wrapped },
  })
  const done = await b.last(b.order(FIX), SLOW_BUILD)
  assert.equal(done.type, 'done', JSON.stringify(done))
  assert.deepEqual(done.evidence.checks.map(check => check.status), ['passed', 'passed', 'passed'])
  const [folder] = readdirSync(b.home.work).filter(name => name.startsWith('order-'))
  await eventually(() => !readdirSync(join(b.home.work, folder)).some(name => name.startsWith('aside-')), 'check copies to go')
})

test('what a check writes, in the build folder or in its copy, reaches neither the kept packages nor the ones other work orders reuse', APART, async t => {
  const wrapped = (command, place) => ({ file: '/bin/sh', args: ['-c', command], cwd: place.folder, env: { ...process.env, HOME: place.ownHome, TMPDIR: place.temp, ...place.env } })
  const writes = name => `test "$(cat deps/tool)" = installed && test "$(cat "$HOME/kept/module")" = module && echo ${name} >> deps/tool && echo ${name} >> "$HOME/kept/module" && basename "$PWD"`
  const b = await builder(t, {
    files: { '.gitignore': 'deps/\n', 'src/sum.js': 'export const sum = (a, b) => a - b\n' },
    install: 'mkdir -p deps "$HOME/kept" && echo installed > deps/tool && echo module > "$HOME/kept/module"',
    checks: [writes('one'), writes('two'), writes('three')],
    sandbox: { problem: async () => null, contained: wrapped },
  })
  const kept = () => readdirSync(b.home.work).filter(name => /^(?:kept|packages)-/.test(name)).map(name => join(b.home.work, name))
  const held = () => kept().map(folder => [readFileSync(join(folder, 'code/deps/tool'), 'utf8'), readFileSync(join(folder, 'home/kept/module'), 'utf8')])
  for (const n of [1, 2]) {
    const task = b.order(FIX, { order: `wo${n}`, key: `WO-${n}` }, { folder: `wo-${n}` })
    const { evidence } = await b.last(task, SLOW_BUILD)
    assert.deepEqual(evidence.checks.map(({ status }) => status), ['passed', 'passed', 'passed'])
    assert.match(b.fileOf(evidence.checks[1].log), /^aside-code-/)
    assert.equal(stepsOf(b, task).includes('Installing the packages'), n === 1)
    assert.ok(!stepsOf(b, task).includes(AGAIN))
    assert.deepEqual(held(), Array.from({ length: n + 1 }, () => ['installed\n', 'module\n']))
  }
})

test('a build-then-test repository passes by retrying in order, remembers it, and retries side by side if its checks change', APART, async t => {
  const copies = []
  const wrapped = (command, place) => {
    if (command.startsWith('cp ')) copies.push(command)
    return plainly.contained(command, place)
  }
  const b = await builder(t, {
    files: { '.gitignore': 'dist/\n', 'src/sum.js': 'export const sum = (a, b) => a - b\n' },
    checks: ['mkdir -p dist && cp src/sum.js dist/sum.js && echo built', 'grep -q "a + b" dist/sum.js && echo tested-from-dist'],
    sandbox: { problem: async () => null, contained: wrapped },
  })
  const first = b.order(FIX)
  const done1 = await b.last(first, SLOW_BUILD)
  assert.equal(done1.type, 'done', JSON.stringify(done1))
  assert.deepEqual(done1.evidence.checks.map(check => check.status), ['passed', 'passed'])
  assert.match(b.fileOf(done1.evidence.checks[1].log), /tested-from-dist/)
  const labels1 = b.backend.events(first.id).filter(e => e.type === 'step').map(e => e.label)
  assert.ok(labels1.includes(AGAIN), labels1.join(' | '))
  assert.ok(readdirSync(b.home.work).some(name => name.startsWith('ordered-')), 'remembered in order')

  copies.length = 0
  const second = b.order("fs.writeFileSync('src/sum.js', 'export const sum = (a, b) => a + b // 2\\n'); done('Updated.')", { attempt: 2 })
  const done2 = await b.last(second, SLOW_BUILD)
  assert.equal(done2.type, 'done', JSON.stringify(done2))
  assert.deepEqual(done2.evidence.checks.map(check => check.status), ['passed', 'passed'])
  const labels2 = b.backend.events(second.id).filter(e => e.type === 'step').map(e => e.label)
  assert.ok(!labels2.includes(AGAIN), 'second build ran in order right away')
  assert.equal(copies.length, 0, 'no check copies made on remembered repo')

  b.home.writeRepos(b.home.readRepos().map(repo => ({
    ...repo,
    checks: [{ name: 'one', command: 'echo one', online: false }, { name: 'two', command: 'echo two', online: false }],
  })))
  const third = b.order("fs.writeFileSync('src/sum.js', 'export const sum = (a, b) => a + b // 3\\n'); done('Changed.')", { attempt: 3 })
  const done3 = await b.last(third, SLOW_BUILD)
  assert.deepEqual(done3.evidence.checks.map(check => check.status), ['passed', 'passed'])
  assert.ok(copies.length > 0, 'new check list tries side by side again')
})

test('a repository whose package holds the code folder path passes by retrying in order and remembers it', APART, async t => {
  const wrapped = (command, place) => ({ file: '/bin/sh', args: ['-c', command], cwd: place.folder, env: { ...process.env, HOME: place.ownHome, TMPDIR: place.temp, ...place.env } })
  const b = await builder(t, {
    files: { '.gitignore': 'deps/\n', 'src/sum.js': 'export const sum = (a, b) => a - b\n' },
    install: 'python3 -m venv --without-pip deps/venv && printf "#!%s/deps/venv/bin/python\\nimport sys\\nprint(sys.prefix)\\n" "$(pwd)" > deps/venv/bin/tool && chmod +x deps/venv/bin/tool && pwd > deps/where',
    checks: [
      'test "$(deps/venv/bin/tool)" = "$(pwd)/deps/venv" && echo first-ok',
      'test "$(cat deps/where)" = "$(pwd)" && test "$(deps/venv/bin/tool)" = "$(pwd)/deps/venv" && echo second-ok',
    ],
    sandbox: { problem: async () => null, contained: wrapped },
  })
  const first = b.order(FIX)
  const done1 = await b.last(first, SLOW_BUILD)
  assert.equal(done1.type, 'done', JSON.stringify(done1))
  assert.deepEqual(done1.evidence.checks.map(check => check.status), ['passed', 'passed'])
  assert.match(b.fileOf(done1.evidence.checks[1].log), /second-ok/)
  const labels1 = b.backend.events(first.id).filter(e => e.type === 'step').map(e => e.label)
  assert.ok(labels1.includes(AGAIN), labels1.join(' | '))

  const second = b.order("fs.writeFileSync('more.js', 'x\\n'); done('More.')", { attempt: 2, from: done1.evidence.head })
  const done2 = await b.last(second, SLOW_BUILD)
  assert.equal(done2.type, 'done', JSON.stringify(done2))
  assert.deepEqual(done2.evidence.checks.map(check => check.status), ['passed', 'passed'])
  const labels2 = b.backend.events(second.id).filter(e => e.type === 'step').map(e => e.label)
  assert.ok(!labels2.includes(AGAIN), 'remembered on second attempt')
})

test('on a disk without clone-copy, large packages run in order instead of copying them several times', NO_REFLINK, async t => {
  const copies = []
  const wrapped = (command, place) => {
    if (command.startsWith('cp ') && place.env?.TO_CODE) copies.push(command)
    return { file: '/bin/sh', args: ['-c', command], cwd: place.folder, env: { ...process.env, HOME: place.ownHome, TMPDIR: place.temp, ...place.env } }
  }
  const b = await builder(t, {
    files: { '.gitignore': 'deps/\n', 'src/sum.js': 'export const sum = (a, b) => a - b\n' },
    install: 'mkdir -p deps && truncate -s 600M deps/big',
    checks: ['basename "$(pwd)"', 'basename "$(pwd)" && echo two', 'basename "$(pwd)" && echo three'],
    sandbox: { problem: async () => null, contained: wrapped },
  })
  const done = await b.last(b.order(FIX), SLOW_BUILD)
  assert.equal(done.type, 'done', JSON.stringify(done))
  assert.deepEqual(done.evidence.checks.map(check => b.fileOf(check.log).trim()), ['code', 'code\ntwo', 'code\nthree'])
  assert.equal(copies.length, 0, 'no check copies made when packages exceed limit on non-reflink disk')
})

test('a parallel check that fails or times out does not touch the others, and a real failure is not remembered as needing order', APART, async t => {
  const b = await builder(t, {
    checks: ['echo bad; exit 3', 'sleep 60', 'sleep 0.15; echo good'],
    buildCheckMs: 700,
  })
  const done = await b.last(b.order(FIX), SLOW_BUILD)
  assert.equal(done.type, 'done', JSON.stringify(done))
  assert.deepEqual(done.evidence.checks.map(({ status, exitCode }) => [status, exitCode]), [['failed', 3], ['timed_out', null], ['passed', 0]])
  assert.match(b.fileOf(done.evidence.checks[0].log), /bad/)
  assert.match(b.fileOf(done.evidence.checks[1].log), /Stopped after/)
  assert.match(b.fileOf(done.evidence.checks[2].log), /good/)
  assert.equal(done.evidence.checks[0].before, 'not_run')
  assert.equal(done.evidence.checks[1].before, 'not_run')
  assert.equal(done.evidence.checks[2].before, undefined)
  assert.equal(readdirSync(b.home.work).some(name => name.startsWith('ordered-')), false)
})

test('a check is shown as failed only by the run that counts, and the line that says the checks run again never is', APART, async t => {
  const b = await builder(t, { checks: ['sleep 0.5; exit 1', 'sleep 3; echo fine'] })
  const task = b.order(FIX)
  await b.last(task, SLOW_BUILD)
  const failed = b.backend.events(task.id).filter(event => event.type === 'stepDone' && !event.ok).map(event => event.label)
  assert.deepEqual(failed.filter(label => !label.endsWith('on the code from before')), ['Running sleep 0.5; exit 1'])
})

test('stop ends all running parallel checks at once and leaves no copy folders behind', UNIX, async t => {
  const b = await builder(t, {
    checks: [
      'echo $$ > ../check-1.pid; sleep 60',
      'echo $$ > ../check-2.pid; sleep 60',
      'echo $$ > ../check-3.pid; sleep 60',
    ],
  })
  const task = b.order(FIX)
  const dir = join(b.home.work, task.id)
  const pidFiles = ['check-1.pid', 'check-2.pid', 'check-3.pid'].map(name => join(dir, name))
  const expected = Math.min(SLOTS, pidFiles.length)
  await eventually(() => pidFiles.filter(hasPid).length >= expected, `${expected} parallel checks to start`)
  const pids = pidFiles.filter(hasPid).map(pidIn)
  const asked = performance.now()
  b.backend.askStop(task.id)
  assert.equal((await b.last(task)).type, 'stopped')
  assert.ok(performance.now() - asked < 10_000, 'stop ended quickly')
  await eventually(() => pids.every(pid => !alive(pid)), 'all running checks to end')
  assert.deepEqual(readdirSync(dir).filter(name => name.startsWith('aside-')), [])
})

test('stop also ends checks at once during the in-order retry', APART, async t => {
  const b = await builder(t, {
    checks: [
      'echo first-done',
      'if [ "$(basename "$(pwd)")" = "code" ]; then echo $$ > ../retry.pid; sleep 60; else exit 1; fi',
    ],
  })
  const task = b.order(FIX)
  const dir = join(b.home.work, task.id)
  const pidFile = join(dir, 'retry.pid')
  await eventually(() => hasPid(pidFile), 'in-order retry check to start')
  const pid = pidIn(pidFile)
  const asked = performance.now()
  b.backend.askStop(task.id)
  assert.equal((await b.last(task)).type, 'stopped')
  assert.ok(performance.now() - asked < 10_000, 'stop ended retry quickly')
  await eventually(() => !alive(pid), 'retry check to end')
  assert.deepEqual(readdirSync(dir).filter(name => name.startsWith('aside-')), [])
})

test('a repository with one check makes no extra copy', UNIX, async t => {
  const seen = []
  const b = await builder(t, {
    checks: ['basename "$(pwd)"'],
    sandbox: {
      problem: async () => null,
      contained: (command, place) => {
        seen.push(command)
        return plainly.contained(command, place)
      },
    },
  })
  const { evidence } = await b.last(b.order(FIX))
  assert.equal(evidence.checks[0].status, 'passed')
  assert.equal(b.fileOf(evidence.checks[0].log).trim(), 'code')
  assert.ok(!seen.some(command => command.startsWith('cp ')), `unexpected copy command: ${seen.join(' | ')}`)
})

test('online checks still wait for the person when earlier offline checks run side by side', UNIX, async t => {
  const b = await builder(t)
  b.home.writeRepos(b.home.readRepos().map(repo => ({
    ...repo,
    checks: [
      { name: 'one', command: 'echo one', online: false },
      { name: 'two', command: 'echo two', online: false },
      { name: 'online', command: 'echo online', online: true },
      { name: 'after', command: 'echo after', online: false },
    ],
  })))
  const { evidence } = await b.last(b.order(FIX))
  assert.deepEqual(
    evidence.checks.map(({ name, status, waits, online }) => [name, status, waits, online]),
    [
      ['one', 'passed', undefined, undefined],
      ['two', 'passed', undefined, undefined],
      ['online', 'not_run', true, true],
      ['after', 'not_run', true, undefined],
    ],
  )
})

test('parallel checks keep the real sandbox, hide private values and strip computer paths from logs', { skip: APART.skip || SANDBOX.skip }, async t => {
  const secret = 'parallel-hidden-secret'
  process.env.LEGAN_PARALLEL_SECRET = secret
  process.env.LEGAN_PARALLEL_OPEN = 'allowed-value'
  t.after(() => {
    delete process.env.LEGAN_PARALLEL_SECRET
    delete process.env.LEGAN_PARALLEL_OPEN
  })
  const b = await builder(t, {
    files: { '.gitignore': 'deps/\n', 'src/sum.js': 'export const sum = (a, b) => a - b\n' },
    install: 'mkdir -p deps && echo installed > deps/tool && echo h > "$HOME/kept-file"',
    checks: [
      'pwd; echo "$HOME/x"; test "$LEGAN_PARALLEL_OPEN" = allowed-value; test -z "${LEGAN_PARALLEL_SECRET-}"; test ! -r "$1"; grep -q installed deps/tool && grep -q h "$HOME/kept-file" && echo bad > deps/tool',
      'pwd; echo "$HOME/y"; test "$LEGAN_PARALLEL_OPEN" = allowed-value; test -z "${LEGAN_PARALLEL_SECRET-}"; grep -q installed deps/tool && grep -q h "$HOME/kept-file" && test ! -e deps/from-other',
    ],
    sandbox: { problem: sandboxProblem, contained },
  })
  const privateFile = join(b.home.home, 'private-note')
  mkdirSync(b.home.home, { recursive: true })
  writeFileSync(privateFile, 'private')
  b.home.writeRepos(b.home.readRepos().map(repo => ({
    ...repo,
    env: ['LEGAN_PARALLEL_OPEN'],
    checks: repo.checks.map(check => ({ ...check, command: check.command.replace('$1', JSON.stringify(privateFile)) })),
  })))
  const { evidence } = await b.last(b.order(FIX), SLOW_BUILD)
  assert.deepEqual(evidence.checks.map(check => check.status), ['passed', 'passed'])
  for (const [index, check] of evidence.checks.entries()) {
    const log = b.fileOf(check.log)
    assert.match(log, new RegExp(`^\\.\\n~/${index === 0 ? 'x' : 'y'}\\n`))
    assert.ok(!log.includes(b.dir), `log leaked computer path: ${log}`)
    assert.ok(!log.includes(secret), `log leaked secret: ${log}`)
  }
})
