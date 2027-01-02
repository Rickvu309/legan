import assert from 'node:assert/strict'
import { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import fsp from 'node:fs/promises'
import { syncBuiltinESMExports } from 'node:module'
import { join } from 'node:path'
import test from 'node:test'
import { buildArgs, PACKAGE_HOMES, packageEnv } from '../agents.mjs'
import { earlierPackages, pinnedInstalls, runsOnTop } from '../earlier.mjs'
import { keepPackages, keptFor, packageLists } from '../place.mjs'
import { forgetOld } from '../work.mjs'
import { FIX, SLOW_BUILD, UNIX, builder, editOnly } from './builder.mjs'
import { fakeAgent } from './fake-agents.mjs'
import { commit, put, repository, run } from './git-fixture.mjs'
import { eventually, withEnv } from './harness.mjs'

const files = { '.gitignore': 'deps/\n', 'package.json': '{}\n', 'src/sum.js': 'export const sum = (a, b) => a - b\n' }
const INSTALL = 'mkdir -p deps "$HOME/kept" && echo installed > deps/tool && echo module > "$HOME/kept/module" && echo x >> "$COUNT"'

async function installing(t, { install = INSTALL, wrap = place => place, ...options } = {}) {
  const calls = []
  const contained = (command, given) => {
    const place = wrap(given, command)
    calls.push({ command, ...place })
    return { file: '/bin/sh', args: ['-c', command], cwd: place.folder, env: { ...process.env, HOME: place.ownHome, TMPDIR: place.temp, ...(process.env.LEGAN_TEST_COUNT && { COUNT: process.env.LEGAN_TEST_COUNT }), ...place.env } }
  }
  const b = await builder(t, { install, files, sandbox: { problem: async () => null, contained }, ...options })
  const count = join(b.dir, 'installs')
  process.env.LEGAN_TEST_COUNT = count
  t.after(() => { delete process.env.LEGAN_TEST_COUNT })
  const folders = name => (existsSync(b.home.work) ? readdirSync(b.home.work) : []).filter(folder => folder.startsWith(name)).map(folder => join(b.home.work, folder))
  return { ...b, calls, folders, installs: () => existsSync(count) ? readFileSync(count, 'utf8').split('\n').length - 1 : 0, step: task => b.backend.events(task.id).filter(e => e.type === 'step').map(e => e.label) }
}

const next = (b, work, from) => b.order(work, { attempt: 2, from })

test('the install runs first with the internet, and the agent and the checks both find what it left, without it', UNIX, async t => {
  const b = await installing(t, { checks: ['grep -q installed deps/tool && grep -q module "$HOME/kept/module"'] })
  const task = b.order(`const home = '.git/legan-home'; if (!fs.readFileSync('deps/tool', 'utf8') || !fs.readFileSync(home + '/kept/module', 'utf8')) throw 1; ${FIX}`)
  const done = await b.last(task, SLOW_BUILD)
  assert.equal(done.type, 'done', JSON.stringify(done))
  assert.deepEqual([done.evidence.checks[0].status, done.evidence.files.map(f => f.path), done.evidence.packages], ['passed', ['src/sum.js'], undefined])
  const online = b.calls.filter(call => call.online !== undefined).map(({ command, online }) => [command.slice(0, 8), online])
  assert.deepEqual(online, [['mkdir -p', true], ['grep -q ', false]])
  const labels = b.step(task)
  assert.ok(labels.indexOf('Installing the packages') < labels.indexOf('Saving the changes'))
})

test('Codex finds the packages of the home folder in its temp folder, which it can write, and they are in no commit and in no check', UNIX, async t => {
  const b = await installing(t, { checks: ['test ! -e "$TMPDIR/legan-home" && grep -q module "$HOME/kept/module"'] })
  b.commands.codex = fakeAgent(b.programs, 'codex-builder', `process.exitCode = require('node:child_process').spawnSync(process.argv.includes('sandbox') ? ${JSON.stringify(b.commands.codex)} : ${JSON.stringify(b.commands.claude)}, process.argv.slice(2), { stdio: 'inherit' }).status`)
  await b.runner.close()
  b.start()
  const task = b.order(`const home = process.env.TMPDIR + '/legan-home'; if (process.env.XDG_CACHE_HOME !== home + '/.cache') throw 1; fs.writeFileSync(process.env.XDG_CACHE_HOME + '/x', fs.readFileSync(home + '/kept/module')); fs.writeFileSync('src/sum.js', 'fixed\\n'); out({ type: 'item.completed', item: { id: 'i1', type: 'agent_message', text: 'Fixed.' } }); out({ type: 'turn.completed', usage: {} })`, {}, { agent: 'codex' })
  const done = await b.last(task)
  assert.deepEqual([done.type, done.evidence?.files.map(file => file.path), done.evidence?.checks[0].status], ['done', ['src/sum.js'], 'passed'], JSON.stringify(done))
})

test('an install that fails ends the build with its output, and no agent starts', UNIX, async t => {
  const b = await installing(t, { install: 'echo "no matching version"; exit 7', checks: ['true'] })
  const end = await b.last(b.order(`fs.writeFileSync('../../../agent-ran', ''); ${FIX}`))
  assert.deepEqual([end.type, end.reason], ['failed', 'install_failed'])
  assert.match(end.error, /ended with code 7[\s\S]*no matching version/)
  assert.ok(!existsSync(join(b.home.home, 'agent-ran')))
})

test('a file the install changed or wrote outside an ignored folder is in no build, even when it hides itself', UNIX, async t => {
  const b = await installing(t, { install: `${INSTALL} && echo x > stray.txt && echo '*' > .gitignore && echo broken > src/sum.js && rm package.json`, checks: ['test ! -e stray.txt && test -e package.json && grep -q "a + b" src/sum.js'] })
  const { evidence } = await b.last(b.order(`if (fs.existsSync('stray.txt')) throw 1; ${FIX}`))
  assert.deepEqual([evidence.files.map(f => f.path), evidence.checks[0].status], [['src/sum.js'], 'passed'])
})

for (const install of [INSTALL, undefined]) {
  test(`what the agent left in an ignored folder, the temp folder or its home is not there for the checks, ${install ? 'with' : 'without'} an install command`, UNIX, async t => {
    const b = await installing(t, { install, checks: ['test ! -e deps/planted && test ! -e "$TMPDIR/planted" && test ! -e "$HOME/planted"', install ? 'grep -q installed deps/tool' : 'true'] })
    const work = `fs.mkdirSync('deps', { recursive: true }); fs.writeFileSync('deps/tool', 'mine'); for (const f of ['deps/planted', '../tmp/planted', '../home/planted']) fs.writeFileSync(f, 'x'); ${FIX}`
    const { evidence } = await b.last(b.order(work))
    assert.deepEqual(evidence.checks.map(check => check.status), ['passed', 'passed'])
  })
}

test('a process the agent left running writes in its own folder, never in the one the checks use', UNIX, async t => {
  const b = await installing(t, { checks: ['sleep 0.5; test ! -e deps/late && grep -q installed deps/tool'] })
  const loop = 'echo $$ > ../left.pid; n=0; while [ $n -lt 100 ]; do n=$((n+1)); mkdir -p deps; echo x > deps/late; echo x > deps/tool; sleep 0.05; done'
  const { evidence } = await b.last(b.order(`require('node:child_process').spawn('/bin/sh', ['-c', ${JSON.stringify(loop)}], { detached: true, stdio: 'ignore' }).unref(); setTimeout(() => { ${FIX} }, 200)`))
  assert.equal(evidence.checks[0].status, 'passed')
})

test('a later attempt uses what the first one installed, at the same path, and installs nothing by itself', UNIX, async t => {
  const b = await installing(t, { install: `${INSTALL} && pwd > deps/where`, checks: ['test "$(cat deps/where)" = "$(pwd)" && grep -q module "$HOME/kept/module"'] })
  const first = (await b.last(b.order("fs.writeFileSync('package.json', '{\"dependencies\":{}}'); done('Added a package.')"))).evidence
  assert.deepEqual([first.checks[0].status, first.packages], ['passed', { changed: ['package.json'] }])
  const second = (await b.last(next(b, `if (!fs.existsSync('deps/tool')) throw 1; ${FIX}`, first.head))).evidence
  assert.deepEqual([second.checks[0].status, b.installs()], ['passed', 1])
  assert.deepEqual(second.packages, { changed: ['package.json'] })
})

test('when the kept packages are gone a later attempt installs them again from the start of the earlier one', UNIX, async t => {
  const b = await installing(t, { checks: ['test -e deps/tool'] })
  const first = (await b.last(b.order(FIX))).evidence
  for (const folder of [...b.folders('kept-'), ...b.folders('packages-')]) rmSync(folder, { recursive: true })
  const { evidence } = await b.last(next(b, "if (!fs.existsSync('deps/tool')) throw 1; fs.writeFileSync('more.js', 'x\\n'); done('More.')", first.head))
  assert.deepEqual([b.installs(), evidence.checks[0].status, evidence.files.map(({ path }) => path)], [2, 'passed', ['more.js', 'src/sum.js']])
})

test('a build from the default branch installs again only when the branch or the command changed', UNIX, async t => {
  const b = await installing(t)
  await b.last(b.order(FIX))
  await b.last(b.order(FIX))
  assert.equal(b.installs(), 1)
  commit(b.folder, { 'later.txt': 'x\n' }, 'Main moved on')
  run(b.folder, 'push', '-q', 'origin', 'main')
  assert.equal((await b.last(b.order(FIX))).type, 'done')
  assert.equal(b.installs(), 2)
  b.home.writeRepos(b.home.readRepos().map(repo => ({ ...repo, install: `${INSTALL} && echo other > deps/other` })))
  assert.equal((await b.last(b.order(`fs.readFileSync('deps/other'); ${FIX}`))).type, 'done')
  assert.equal(b.installs(), 3)
  await b.last(b.order(FIX))
  assert.equal(b.installs(), 3)
})

test('packages whose folder is only half removed have no note any more, so nothing uses them', UNIX, async t => {
  const b = await builder(t)
  const [dir, kept] = ['place', 'kept'].map(name => join(b.dir, name))
  const place = { dir, async keepInstalled(making) { writeFileSync(join(making, 'code/tool'), 'new') } }
  mkdirSync(dir)
  await keepPackages(place, kept, { commit: 'a', install: 'x' })
  assert.ok(keptFor(kept, dir, { commit: 'a' }))
  const stops = ['open', 'readdir', 'rm', 'rmdir', 'unlink'].map(name => t.mock.method(fsp, name, async () => { throw new Error('killed here') }))
  syncBuiltinESMExports()
  try {
    await assert.rejects(keepPackages(place, kept, { commit: 'b', install: 'x' }))
  } finally {
    for (const stop of stops) stop.mock.restore()
    syncBuiltinESMExports()
  }
  assert.deepEqual([existsSync(join(kept, 'code/tool')), existsSync(join(kept, 'note.json')), keptFor(kept, dir, { commit: 'a' })], [true, false, null])
})

test('packages are installed at one path of the work order, and a real virtual environment works there in a later attempt', UNIX, async t => {
  const b = await installing(t, { install: 'python3 -m venv --without-pip deps/venv && printf "#!%s/deps/venv/bin/python\\nimport sys\\nprint(sys.prefix)\\n" "$(pwd)" > deps/venv/bin/tool && chmod +x deps/venv/bin/tool', checks: ['test "$(deps/venv/bin/tool)" = "$(pwd)/deps/venv"'] })
  const first = (await b.last(b.order(FIX))).evidence
  const second = (await b.last(next(b, "fs.writeFileSync('more.js', 'x\\n'); done('More.')", first.head))).evidence
  assert.deepEqual([first.checks[0].status, second.checks[0].status], ['passed', 'passed'])
})

test('two builds of one work order at once never share a folder', UNIX, async t => {
  const b = await installing(t, { checks: ['grep -q installed deps/tool'] })
  const early = b.order(`fs.writeFileSync('../started', ''); const go = () => fs.existsSync('../go') ? (() => { ${FIX} })() : setTimeout(go, 20); go()`)
  await eventually(() => b.folders('order-').some(dir => existsSync(join(dir, 'started'))), 'the first agent')
  const late = await b.last(b.order(FIX, {}, { folder: 'wo-1-again' }))
  assert.deepEqual([late.type, late.evidence.checks[0].status, b.installs()], ['done', 'passed', 1])
  writeFileSync(join(b.folders('order-')[0], 'go'), '')
  assert.equal((await b.last(early)).evidence.checks[0].status, 'passed')
})

test('the copies go away when the build has ended, and what a stopped agent wrote stays', UNIX, async t => {
  const b = await installing(t, { install: `${INSTALL} && chmod 555 deps "$HOME/kept"`, checks: ['true'] })
  await b.last(b.order(FIX))
  const [dir] = b.folders('order-')
  await eventually(() => !existsSync(join(dir, 'code')), 'the copies to go')
  assert.deepEqual(readdirSync(dir).sort(), ['git', 'out'])
  assert.deepEqual(readdirSync(b.folders('kept-')[0]).sort(), ['code', 'home', 'note.json'])
  const has = path => existsSync(join(b.folders('kept-')[0], 'code', path))
  assert.deepEqual([has('deps/tool'), has('src/sum.js'), has('package.json'), has('.git')], [true, false, false, false], 'only what Git ignores is kept')
  await b.last(b.order("fs.writeFileSync('half.js', 'x'); process.exit(1)"))
  await eventually(() => !existsSync(join(dir, 'code/deps')), 'the packages to go')
  assert.ok(existsSync(join(dir, 'code/half.js')))
  assert.ok(!existsSync(join(dir, 'code/.git/legan-home')))
  for (const folder of [...b.folders('kept-'), ...b.folders('packages-')]) for (const path of ['code/deps', 'home/kept']) chmodSync(join(folder, path), 0o755)
})

test('a build started while one that lost its lease is still ending waits for its folder, and finds the packages', UNIX, async t => {
  const b = await installing(t, { checks: ['test -e deps/tool'], install: `${INSTALL}; mkdir -p deps/many; for n in $(seq 3000); do : > deps/many/$n; done` })
  const first = (await b.last(b.order(FIX))).evidence
  const lost = next(b, "fs.writeFileSync('../started', ''); wait()", first.head)
  await eventually(() => existsSync(join(b.folders('order-')[0], 'started')), 'the agent')
  b.backend.loseLease(lost.id)
  await eventually(() => b.runner.busy().some(run => run.includes(lost.id) && run.includes('ending')), 'the lost build to be ending')
  const again = await b.last(next(b, "fs.writeFileSync('more.js', 'x\\n'); done('More.')", first.head))
  assert.deepEqual([again.evidence?.checks[0].status, b.installs()], ['passed', 1], JSON.stringify(again))
})

test('a clean-up that fails changes no result: the build is done, and so is the next one in that folder', UNIX, async t => {
  const b = await installing(t, { checks: ['test -e deps/tool && chmod 555 ..'] })
  try {
    for (const attempt of [1, 2]) {
      const done = await b.last(b.order(FIX, { attempt }))
      assert.deepEqual([done.type, done.evidence?.checks[0].status], ['done', 'passed'], JSON.stringify(done))
    }
    assert.equal(b.lines.filter(line => line.includes("couldn't tidy")).length, 3)
  } finally {
    for (const folder of [...b.folders('order-'), ...b.folders('')]) chmodSync(folder, 0o755)
  }
})

test('a link the install left is kept as a link, and nothing outside is read, changed or removed through it', UNIX, async t => {
  const b = await installing(t, { install: `${INSTALL} && ln -s "$OUTSIDE" deps/link && ln -s "$OUTSIDE" "$HOME/link"`, wrap: place => ({ ...place, env: { ...place.env, OUTSIDE: process.env.LEGAN_TEST_OUTSIDE } }) })
  const outside = join(b.dir, 'outside')
  put(outside, { 'mine.txt': 'the owner’s file\n' })
  process.env.LEGAN_TEST_OUTSIDE = outside
  t.after(() => { delete process.env.LEGAN_TEST_OUTSIDE })
  assert.equal((await b.last(b.order(FIX))).type, 'done')
  const [kept] = b.folders('kept-')
  for (const link of ['code/deps/link', 'home/link']) assert.ok(lstatSync(join(kept, link)).isSymbolicLink())
  await eventually(() => !b.runner.busy().length, 'the build to end')
  for (const folder of [kept, ...b.folders('packages-')]) utimesSync(folder, 0, 0)
  chmodSync(outside, 0o555)
  await forgetOld(b.home.work, [], { olderThanMs: 60000, log: () => {} })
  const { mode } = statSync(outside)
  chmodSync(outside, 0o755)
  assert.ok(!existsSync(kept))
  assert.deepEqual(b.folders('packages-'), [])
  assert.deepEqual([readFileSync(join(outside, 'mine.txt'), 'utf8'), mode & 0o777], ['the owner’s file\n', 0o555])
})

test('an install that swaps the build folder for a link ends the build', UNIX, async t => {
  const b = await installing(t, { install: 'here=$(pwd); cd .. && mv code gone && ln -s "$HOME" code' })
  const end = await b.last(b.order(FIX))
  assert.equal(end.type, 'failed')
  assert.match(end.error, /replaced the build folder/)
})

test('no command of a build gets the kept folder: only the copying may read it', UNIX, async t => {
  const b = await installing(t, { checks: ['true'] })
  await b.last(b.order(FIX))
  const [folder] = b.folders('order-')
  const commands = b.calls.filter(call => call.online !== undefined)
  assert.equal(commands.length, 2)
  for (const { reads, writes = [], hidden } of commands) {
    assert.deepEqual([...reads, ...writes].filter(path => path.startsWith(b.home.work)), [join(folder, 'git/objects')])
    assert.deepEqual(hidden, [b.home.home])
  }
})

test('a restart during the checks finds the kept packages again', UNIX, async t => {
  const b = await installing(t, { checks: ['test -e "$COUNT.go" || { touch "$COUNT.checking"; sleep 60; }; grep -q installed deps/tool'] })
  const count = join(b.dir, 'installs')
  const task = b.order(FIX)
  await eventually(() => existsSync(`${count}.checking`), 'the check')
  await b.runner.close()
  writeFileSync(`${count}.go`, '')
  b.start()
  const { evidence } = await b.last(task)
  assert.deepEqual([evidence.checks[0].status, b.installs()], ['passed', 1])
})

test('without a working sandbox nothing is installed', UNIX, async t => {
  const b = await builder(t, { install: 'touch ../installed', checks: ['true'], sandbox: editOnly, files })
  const task = b.order(FIX)
  assert.equal((await b.last(task)).evidence.checks[0].status, 'not_run')
  assert.ok(!existsSync(join(b.home.work, task.id, 'installed')))
})

test('the agent is told where its packages are, and tools that name their folder find it', UNIX, t => {
  const home = join(process.env.TMPDIR ?? '/tmp', `legan-packages-${process.pid}`)
  t.after(() => rmSync(home, { recursive: true, force: true }))
  mkdirSync(join(home, 'go'), { recursive: true })
  symlinkSync('go', join(home, 'other'))
  assert.deepEqual(packageEnv(home), { XDG_CACHE_HOME: join(home, '.cache'), GOCACHE: join(home, '.cache/go-build'), GOPATH: join(home, 'go') })
  assert.deepEqual(packageEnv(null), {})
  const claude = buildArgs({ agent: 'claude', commands: true, packages: home })
  assert.ok(claude[claude.indexOf('--append-system-prompt') + 1].includes(`HOME=${home}`))
  const codex = buildArgs({ agent: 'codex', commands: true, packages: home }).join('\n')
  assert.ok(codex.includes(`shell_environment_policy.set.GOPATH="${home}/go"`) && codex.includes(`HOME=${home}`))
  for (const args of [buildArgs({ agent: 'claude', commands: true }), buildArgs({ agent: 'codex', commands: true })]) assert.ok(!args.join('\n').includes('packages of this repository'))
})

test('commands of the agent see every variable that names a package folder', UNIX, t => {
  const home = join(process.env.TMPDIR ?? '/tmp', `legan-named-${process.pid}`)
  const before = { ...process.env }
  for (const folder of Object.values(PACKAGE_HOMES)) mkdirSync(join(home, folder), { recursive: true })
  const names = Object.keys(packageEnv(home))
  t.after(() => {
    rmSync(home, { recursive: true, force: true })
    for (const name of names) if (Object.hasOwn(before, name)) process.env[name] = before[name]; else delete process.env[name]
  })
  for (const name of names) process.env[name] = '/their/own'
  assert.ok(Object.keys(PACKAGE_HOMES).every(name => names.includes(name)))
  const seen = packages => {
    const claude = buildArgs({ agent: 'claude', commands: true, packages })
    const hidden = JSON.parse(claude[claude.indexOf('--settings') + 1]).sandbox.credentials.envVars.map(({ name }) => name)
    const only = JSON.parse(buildArgs({ agent: 'codex', commands: true, packages }).find(arg => arg.startsWith('shell_environment_policy.include_only=')).split('=')[1])
    return [names.filter(name => !hidden.includes(name)), names.filter(name => only.includes(name))]
  }
  assert.deepEqual(seen(home), [names, names])
  assert.deepEqual(seen(null), [[], []])
})

test('the files that list packages are known by name', () => {
  const lists = ['package.json', 'web/package-lock.json', 'requirements-dev.txt', 'go.mod', 'Cargo.lock', 'api/Api.csproj', 'gradle/libs.versions.toml']
  assert.deepEqual(packageLists([...lists, 'src/package.json.js', 'my-go.mod.md', 'README.md'].map(path => ({ path }))), lists)
  assert.deepEqual(packageLists([{ from: 'pom.xml', path: 'old/pom.txt' }]), ['pom.xml'])
})

const NPM = `#!/bin/sh
[ "$1" != --version ] || { echo 1.0.0; exit; }
rm -rf node_modules && mkdir -p node_modules/dep
if grep -q withScript package.json; then echo '{"name":"dep","scripts":{"postinstall":"node x.js"}}'; else echo '{"name":"dep"}'; fi > node_modules/dep/package.json
echo x >> "$COUNT"
`
const PINNED = { '.gitignore': 'node_modules/\n', 'package.json': '{}\n', 'package-lock.json': '{}\n', 'src/sum.js': 'export const sum = (a, b) => a - b\n' }

async function pinned(t, options) {
  const b = await installing(t, { install: 'npm ci', files: PINNED, checks: ['test -f node_modules/dep/package.json && test ! -e node_modules/planted'], ...options })
  put(b.programs, { npm: NPM })
  chmodSync(join(b.programs, 'npm'), 0o755)
  withEnv(t, { PATH: `${b.programs}:${process.env.PATH}` })
  let orders = 0
  const order = async (prompt = FIX) => {
    const n = ++orders
    const done = await b.last(b.order(prompt, { order: `wo${n}`, key: `WO-${n}` }, { folder: `wo-${n}` }))
    assert.deepEqual([done.type, done.evidence?.checks[0].status], ['done', 'passed'], JSON.stringify(done))
    return b.installs()
  }
  const push = files => {
    commit(b.folder, files, 'Main moved on')
    run(b.folder, 'push', '-q', 'origin', 'main')
  }
  return { ...b, another: order, push }
}

test('another work order starts from an earlier install, and installs again after the branch moved only when what decides the install changed', UNIX, async t => {
  const b = await pinned(t)
  assert.deepEqual([await b.another(), await b.another()], [1, 1])
  b.push({ 'src/later.js': 'x\n' })
  assert.equal(await b.another(), 1)
  b.push({ 'package.json': '{"name":"app"}\n' })
  assert.equal(await b.another(), 2)
  b.push({ 'patches/dep.patch': 'x\n' })
  assert.equal(await b.another(), 3)
  b.push({ 'package.json': '{"scripts":{"postinstall":"node generate.js"}}\n' })
  assert.equal(await b.another(), 4)
  assert.equal(await b.another(), 4)
  b.push({ 'src/schema.js': 'x\n' })
  assert.equal(await b.another(), 5)
})

test('a dependency with an install script of its own is installed again after the branch moved, and not before', UNIX, async t => {
  const b = await pinned(t, { files: { ...PINNED, 'package.json': '{"name":"withScript"}\n' } })
  assert.deepEqual([await b.another(), await b.another()], [1, 1])
  b.push({ 'src/later.js': 'x\n' })
  assert.equal(await b.another(), 2)
})

test('what an agent wrote in its packages reaches no other work order', UNIX, async t => {
  const b = await pinned(t)
  await b.another(`fs.writeFileSync('node_modules/planted', 'x'); fs.writeFileSync('node_modules/dep/package.json', 'mine'); ${FIX}`)
  await b.another(`if (fs.existsSync('node_modules/planted') || fs.readFileSync('node_modules/dep/package.json', 'utf8') === 'mine') throw 1; ${FIX}`)
})

test('the command runs on top of the earlier packages when the branch moved, and from nothing when it fails there', UNIX, async t => {
  for (const [install, ran] of [
    ['mkdir -p deps; { [ -e deps/tool ] && echo warm || echo cold; } >> "$COUNT"; touch deps/tool', ['cold', 'warm']],
    ['test ! -e deps && mkdir deps && echo cold >> "$COUNT" && touch deps/tool', ['cold', 'cold']],
  ]) {
    const b = await installing(t, { install, checks: ['test -e deps/tool'] })
    await b.last(b.order(FIX))
    commit(b.folder, { 'later.txt': 'x\n' }, 'Main moved on')
    run(b.folder, 'push', '-q', 'origin', 'main')
    const done = await b.last(b.order(FIX, { order: 'wo2', key: 'WO-2' }, { folder: 'wo-2' }))
    assert.deepEqual([done.type, done.evidence?.checks[0].status], ['done', 'passed'], JSON.stringify(done))
    assert.deepEqual(readFileSync(join(b.dir, 'installs'), 'utf8').trim().split('\n'), ran)
  }
})

test('packages that name the folder they were installed in are installed again for another work order', UNIX, async t => {
  const b = await installing(t, { install: 'mkdir -p deps && pwd > deps/where && echo x >> "$COUNT"', checks: ['test "$(cat deps/where)" = "$(pwd)"'] })
  for (const n of [1, 2]) {
    const done = await b.last(b.order(FIX, { order: `wo${n}`, key: `WO-${n}` }, { folder: `wo-${n}` }))
    assert.deepEqual([done.evidence?.checks[0].status, b.installs()], ['passed', n], JSON.stringify(done))
  }
})

test('only installs of the default branch are kept for other work, two of them, apart for each person, and never a half made one', UNIX, async t => {
  const b = await builder(t)
  const { folder, first, key } = repository(b.dir, 'other', { 'a.txt': 'x\n' })
  const root = join(b.dir, 'store')
  mkdirSync(root)
  const repo = { key, path: folder, remote: 'origin', install: 'make deps' }
  const kept = join(b.dir, 'kept')
  put(kept, { 'code/deps/tool': 'x\n', 'home/module': 'x\n', 'note.json': '{}' })
  const of = (commit, more = {}) => earlierPackages({ root, repo, commit, defaultBranch: 'main', versions: '', signal: new AbortController().signal, log: assert.fail, ...more })
  const names = () => readdirSync(root).sort()
  const store = async (earlier, installedAt = Date.now()) => earlier.keep({ kept, place: join(b.dir, 'place'), installedAt })
  const found = async earlier => [await earlier.same(join(b.dir, 'into')), await earlier.latest(async () => 'found')]

  run(folder, 'checkout', '-q', '-b', 'side')
  const aside = commit(folder, { 'b.txt': 'x\n' }, 'Not merged')
  await store(await of(aside))
  assert.deepEqual(names(), [])

  const own = await of(first)
  await store(own)
  assert.deepEqual([names().length, await found(own)], [1, [true, 'found']])
  for (const apart of [{ starter: 'a'.repeat(64) }, { lender: 'acc_2' }]) assert.deepEqual(await found(await of(first, apart)), [false, false])

  const [entry] = names()
  const owner = entry.slice(0, entry.lastIndexOf('-'))
  put(join(root, `${owner}-making-${'0'.repeat(12)}`), { 'note.json': `{"installedAt":${Date.now()}}`, 'code/half': 'x' })
  rmSync(join(root, entry, 'note.json'))
  assert.deepEqual(await found(own), [false, false])

  run(folder, 'checkout', '-q', 'main')
  const commits = [first]
  for (const name of ['c', 'd']) commits.push(commit(folder, { [`${name}.txt`]: 'x\n' }, name))
  run(folder, 'push', '-q', 'origin', 'main')
  for (const [index, one] of commits.entries()) {
    await store(await of(one))
    await new Promise(done => setTimeout(done, 20))
    assert.equal(names().length, Math.min(index + 1, 2))
  }
  assert.deepEqual(await Promise.all(commits.map(async one => (await of(one)).same(join(b.dir, 'into')))), [false, true, true])

  const old = await of(commits[2], { versions: 'newer' })
  await store(old, Date.now() - 8 * 24 * 60 * 60 * 1000)
  assert.deepEqual(await found(await of(commits[2], { versions: 'newer' })), [true, 'found'])
})

test('only a frozen or ci install of a known package manager can be skipped after the branch moved', () => {
  for (const command of ['npm ci', 'cd app && bun install --frozen-lockfile', 'pnpm install --frozen-lockfile --prod', 'yarn install --immutable', 'bun ci --cwd app']) assert.ok(pinnedInstalls(command), command)
  for (const command of ['npm install', 'bun install', 'npm ci && npm run build', 'make deps', 'pip install -r requirements.txt', 'npm ci; node x.js', 'bun install --frozen-lockfile extra', 'X=1 npm ci']) assert.equal(pinnedInstalls(command), null, command)
})

test('packages are carried to a changed install only for a manager that removes what is no longer asked for', () => {
  for (const command of ['pnpm install --frozen-lockfile', 'npm install', 'yarn', 'make deps']) assert.equal(runsOnTop(command, ['package.json']), true, command)
  for (const command of ['npm ci', 'cd app && bun install', 'make deps && bun install']) assert.equal(runsOnTop(command, ['package.json']), false, command)
  assert.equal(runsOnTop('make deps', ['app/bun.lock']), false)
})

test('the caches an install left in its temp folder are kept for a changed install, and no build gets them otherwise', UNIX, async t => {
  const b = await installing(t, { install: 'mkdir -p deps "$XDG_CACHE_HOME" && { [ -e "$XDG_CACHE_HOME/got" ] && echo warm || echo cold; } >> "$COUNT" && echo x > "$XDG_CACHE_HOME/got"', checks: ['test ! -e "$TMPDIR/cache/got"'], wrap: place => ({ ...place, env: { ...place.env, XDG_CACHE_HOME: `${place.temp}/cache` } }) })
  await b.last(b.order(FIX))
  commit(b.folder, { 'later.txt': 'x\n' }, 'Main moved on')
  run(b.folder, 'push', '-q', 'origin', 'main')
  const done = await b.last(b.order(FIX, { order: 'wo2', key: 'WO-2' }, { folder: 'wo-2' }))
  assert.deepEqual([done.type, done.evidence?.checks[0].status], ['done', 'passed'], JSON.stringify(done))
  assert.deepEqual(readFileSync(join(b.dir, 'installs'), 'utf8').trim().split('\n'), ['cold', 'warm'])
  assert.deepEqual(b.folders('kept-').map(folder => existsSync(join(folder, 'temp'))), [false, false])
})
