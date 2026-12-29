import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import test from 'node:test'
import { buildArgs, buildEnv, buildProblem, localAgent } from '../agents.mjs'
import { anywhere } from '../command.mjs'
import { repo } from '../repos.mjs'
import { codexFix, contained, linuxFix, switchedOff, told } from '../sandbox.mjs'
import { claimFolder } from '../place.mjs'
import { build, forgetOld, parseChanges } from '../work.mjs'
import { FIX, UNIX, editOnly, plainly } from './builder.mjs'
import { commit, put, run } from './git-fixture.mjs'
import { alive, eventually, hasPid, pidIn, setup, withEnv } from './harness.mjs'
import { offerUpdate } from './offered.mjs'
import { DAY_MS, buildId, builder } from './builds-setup.mjs'

test('a commit on top of an attempt’s branch does not hide the attempt, and deleting the branch forgets it', UNIX, async t => {
  const b = await builder(t)
  const first = (await b.last(b.order(FIX))).evidence
  run(b.folder, 'checkout', '-q', first.branch)
  commit(b.folder, { 'mine.txt': 'a small fix\n' }, 'My own fix')
  const next = attempt => b.last(b.order(`fs.writeFileSync('test-${attempt}.js', 'x\\n'); done('Added a test.')`, { attempt, from: first.head }))
  const second = await next(2)
  assert.equal(second.type, 'done', JSON.stringify(second))
  assert.deepEqual(second.evidence.files.map(file => file.path), ['src/sum.js', 'test-2.js'])
  run(b.folder, 'checkout', '-q', 'main')
  run(b.folder, 'branch', '-qD', first.branch)
  assert.equal((await next(3)).reason, 'commit_missing')
  await b.last(b.order(FIX, { attempt: 4 }))
  assert.deepEqual(run(b.folder, 'for-each-ref', '--format=%(refname)', 'refs/legan/').split('\n'), ['refs/legan/wo-1-attempt-2', 'refs/legan/wo-1-attempt-4'])
})

test('without a sandbox Claude Code only edits, no check runs, and each one says why', UNIX, async t => {
  const b = await builder(t, { checks: ['touch ../check-ran'], sandbox: editOnly })
  await b.backend.until(() => b.backend.machines.get(b.config.machineId).runsCommands === false)
  const task = b.order(`fs.writeFileSync('../args.json', JSON.stringify(process.argv)); ${FIX}`)
  const { evidence } = await b.last(task)
  const [check] = evidence.checks
  assert.equal(check.status, 'not_run')
  assert.equal(check.reason, 'This computer can edit but can\'t run your checks. No sandbox in this test.')
  assert.equal(existsSync(join(b.home.work, task.id, 'check-ran')), false)
  assert.ok(!readFileSync(join(b.home.work, task.id, 'args.json'), 'utf8').includes('Bash'))
  assert.equal((await b.last(b.order(FIX, {}, { agent: 'codex' }))).reason, 'sandbox_unavailable')
})

test('the runner refuses a Claude Code too old to build by itself, and no agent runs', UNIX, async t => {
  withEnv(t, { LEGAN_FAKE_VERSION: '2.1.340' })
  const b = await builder(t)
  const task = b.order(`fs.writeFileSync('../ran', ''); ${FIX}`)
  const { type, reason, error } = await b.last(task)
  assert.deepEqual([type, reason], ['failed', 'agent_outdated'])
  assert.match(error, /2\.1\.340 is too old.*2\.1\.341 or newer/)
  assert.ok(!existsSync(join(b.home.work, task.id, 'ran')))
})

test('a token never reaches the events, the patch or a check log', UNIX, async t => {
  const token = `ghp_${'a1B2'.repeat(9)}`
  const b = await builder(t, { checks: [`echo ${token.slice(0, 20)}${token.slice(20)}`] })
  const key = b.config.token
  const task = b.order(`say('Found ${token} and ${key}'); fs.writeFileSync('env.txt', '${token} ${key}\\n'); done('Used ${token}.')`)
  const { evidence } = await b.last(task)
  const seen = [JSON.stringify(b.backend.events(task.id)), b.fileOf(evidence.patch), b.fileOf(evidence.checks[0].log)].join('\n')
  assert.ok(!seen.includes(token) && !seen.includes(key))
  assert.match(seen, /Found \[redacted\]/)
})

test('a nested repository is refused, and a question waits without a commit', UNIX, async t => {
  const b = await builder(t)
  const nested = await b.last(b.order("git('init', '-q', 'lib'); fs.writeFileSync('lib/a', 'a'); git('-C', 'lib', 'add', '-A'); git('-C', 'lib', '-c', 'user.name=a', '-c', 'user.email=a@example.com', 'commit', '-qm', 'a'); done('Done.')"))
  assert.equal(nested.reason, 'patch_refused')
  const asked = await b.last(b.order("done('LEGAN_QUESTION: Which rounding?')"))
  assert.deepEqual([asked.type, asked.text], ['question', 'Which rounding?'])
})

test('a build whose last line says it has no question is kept, and neither its answer nor a failure shows that line', UNIX, async t => {
  const b = await builder(t)
  const done = await b.last(b.order(FIX.replace(/done\((['"])(.*?)\1\)/, (_, mark, said) => `done(${mark}${said}\\n\\nLEGAN_QUESTION: none${mark})`)))
  assert.equal(done.type, 'done', JSON.stringify(done))
  assert.ok(done.text && !done.text.includes('LEGAN_QUESTION'), done.text)
  assert.deepEqual(done.evidence.files.map(file => file.path), ['src/sum.js'])
  const failed = await b.last(b.order("done('It already works.\\n\\nLEGAN_QUESTION: None.')", { attempt: 2 }))
  assert.equal(failed.reason, 'no_changes')
  assert.match(failed.error, /It said: It already works\.$/)
})

test('build folders older than the limit are removed, and newer ones stay', UNIX, async t => {
  const b = await builder(t)
  const old = b.order(FIX, {}, { id: buildId(1) })
  await b.last(old)
  const fresh = b.order(FIX, { attempt: 2 }, { id: buildId(2) })
  await b.last(fresh)
  await eventually(() => b.runner.runs.size === 0, 'both runs to be over')
  await b.runner.close()
  const past = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000)
  utimesSync(join(b.home.work, old.id), past, past)
  b.start()
  await eventually(() => !existsSync(join(b.home.work, old.id)), 'the old folder to go')
  assert.ok(existsSync(join(b.home.work, fresh.id)))
  assert.ok(run(b.folder, 'rev-parse', 'legan/wo-1-attempt-1'), 'its commit stays')
})

test('the runner clears only its own old entries from the work folder', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'legan-tidy-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const work = join(dir, 'work')
  const hash = 'a1b2c3d4e5'.repeat(4)
  const running = buildId(9)
  const own = [buildId(1), `${buildId(1)}-2`, `${buildId(1)}-before`, `${buildId(1)}-before-2`, `order-${hash.slice(0, 20)}`, `kept-${hash.slice(0, 20)}`]
  const note = `tried-${hash.slice(0, 32)}.json`
  const kept = [running, `${running}-2`]
  const folders = ['letters', 'run', 'run_0001', `${buildId(1)}-notes`, `my-${buildId(1)}`, 'order-of-service', `order-${hash.slice(0, 21)}`, 'kept-letters', 'tried-recipes']
  const files = ['list.txt', 'tried-it.json', `${note}.txt`, `my-${note}`]
  for (const name of [...own, ...kept, ...folders]) put(join(work, name), { 'deep/file.txt': name })
  put(work, Object.fromEntries([note, ...files].map(name => [name, name])))
  put(join(dir, 'elsewhere'), { 'file.txt': 'x' })
  symlinkSync(join(dir, 'elsewhere'), join(work, 'link'), 'junction')
  symlinkSync(join(dir, 'gone'), join(work, 'loose-link'), 'junction')
  const { dir: place, release } = await claimFolder({ repository: 'app', key: 'WO-1' }, { id: buildId(8), home: { work }, repo: { install: 'true' }, signal: new AbortController().signal, log: assert.fail })
  const held = basename(place)
  const said = []
  const tidy = now => forgetOld(work, [running], { olderThanMs: 7 * DAY_MS, now, log: line => said.push(line) })
  await tidy(Date.now() + 6 * DAY_MS)
  assert.deepEqual([readdirSync(work).length, said], [own.length + kept.length + folders.length + files.length + 4, []])
  await tidy(Date.now() + 8 * DAY_MS)
  assert.deepEqual(readdirSync(work).sort(), [held, ...kept, ...folders, ...files, 'link', 'loose-link'].sort())
  for (const name of [...kept, ...folders]) assert.equal(readFileSync(join(work, name, 'deep/file.txt'), 'utf8'), name)
  assert.equal(readFileSync(join(work, 'link', 'file.txt'), 'utf8'), 'x')
  assert.deepEqual(said.sort(), [...own, note].map(name => `Removed the old build folder ${name}.`).sort())
  await release()
  await tidy(Date.now() + 8 * DAY_MS)
  assert.ok(!existsSync(place), 'it goes once no build holds it')
})

test('the arguments hold Claude Code to its folder and leave the person’s own settings out', UNIX, async () => {
  const settings = args => JSON.parse(args[args.indexOf('--settings') + 1])
  const edit = buildArgs({ agent: 'claude', model: 'haiku' })
  assert.equal(edit[edit.indexOf('--tools') + 1], 'Read,Write,Edit,Glob,Grep,TodoWrite')
  assert.ok(!edit.includes('--allowedTools') && !edit.includes('--resume'))
  assert.equal(edit[edit.indexOf('--setting-sources') + 1], '')
  assert.ok(edit.includes('--strict-mcp-config'))
  assert.deepEqual(settings(edit).permissions.blockWritesOutsideWorkingDirectories, true)
  assert.deepEqual(settings(edit).permissions.deny, ['WebFetch(domain:*)'])
  assert.equal(settings(edit).sandbox, undefined)
  const { sandbox } = settings(buildArgs({ agent: 'claude', model: 'haiku', commands: true, reads: ['/opt/tool'], folder: '/work/code' }))
  assert.deepEqual(sandbox.filesystem.allowRead, ['/opt/tool', '/work/code'])
  assert.deepEqual([sandbox.enabled, sandbox.failIfUnavailable, sandbox.allowUnsandboxedCommands, sandbox.network.strictAllowlist], [true, true, false, true])
  assert.equal(buildEnv('claude', { CLAUDE_CODE_SAFE_MODE: '0', GIT_DIR: '/x' }).CLAUDE_CODE_SAFE_MODE, '1')
  assert.equal(buildEnv('claude', { GIT_DIR: '/x' }).GIT_DIR, undefined)
  assert.equal(buildEnv('claude', {}).CLAUDE_CODE_ENABLE_FINE_GRAINED_TOOL_STREAMING, '1')

  const codex = buildArgs({ agent: 'codex', model: null, commands: true })
  assert.ok(!codex.includes('--sandbox'), 'an older sandbox setting would switch the profile off')
  assert.ok(!codex.some(arg => /":root"|"~"/.test(arg)), 'the profile opens neither the whole disk nor the home folder')
  assert.ok(codex.includes('permissions.legan_build.network.enabled=false'))
  for (const wanted of ['--ignore-user-config', 'features.apps=false', 'web_search="disabled"', 'features.browser_use=false', 'features.browser_use_external=false']) assert.ok(codex.includes(wanted), wanted)
  assert.throws(() => buildArgs({ agent: 'codex', model: null }), { reason: 'sandbox_unavailable' })

  assert.equal((await buildProblem({ agent: 'claude', version: '2.1.340', commands: false })).reason, 'agent_outdated')
  assert.equal((await buildProblem({ agent: 'codex', version: '0.177.3', commands: false })).reason, 'sandbox_unavailable')
})

test('a Codex build doesn’t use the settings a repository brings', UNIX, async t => {
  const dir = mkdtempSync(join(tmpdir(), 'legan-codex-build-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const codex = join(dir, 'codex')
  writeFileSync(codex, `#!${process.execPath}\nprocess.stdin.resume().on('end', () => console.log(JSON.stringify(process.argv.slice(2))))\n`, { mode: 0o755 })
  mkdirSync(join(dir, 'code'))
  symlinkSync(join(dir, 'code'), join(dir, 'link'))
  const lines = []
  const start = localAgent({ commands: { codex }, sandboxed: true, killGraceMs: 1000, onKept() {} })
  const { code } = await start({ agent: 'codex', model: null, prompt: 'Go.', cwd: join(dir, 'link'), signal: AbortSignal.timeout(20_000), onLine: line => lines.push(line), onStderr() {} })
  assert.equal(code, 0)
  const args = JSON.parse(lines[0])
  assert.deepEqual(args.filter(arg => arg.startsWith('projects=')), [`projects={${JSON.stringify(realpathSync(join(dir, 'code')))}={"trust_level"="untrusted"}}`])
})

test('commands and checks see the variables on Legan’s list and the ones the owner named, and no others', UNIX, async t => {
  const planted = { JAVA_HOME: '/opt/java', LC_ALL: 'C.UTF-8', SHOP_HOST: 'db.test', SHOP_REGION: 'eu', SHOP_TOKEN: 'planted', 'BASH_FUNC_x%%': '() { :; }' }
  const before = { ...process.env }
  t.after(() => { for (const name of Object.keys(planted)) if (Object.hasOwn(before, name)) process.env[name] = before[name]; else delete process.env[name] })
  Object.assign(process.env, planted)
  const seen = env => Object.keys(planted).filter(name => name in env)
  const open = ['JAVA_HOME', 'LC_ALL', 'SHOP_HOST']

  const places = []
  const b = await builder(t, { install: 'true', checks: ['true'], sandbox: { ...plainly, contained: (command, place) => { places.push(place); return plainly.contained(command, place) } } })
  b.home.writeRepos(b.home.readRepos().map(repo => ({ ...repo, env: ['SHOP_HOST'] })))
  const task = b.order(`fs.writeFileSync(${JSON.stringify(join(b.dir, 'args.json'))}, JSON.stringify(process.argv)); fs.writeFileSync(${JSON.stringify(join(b.dir, 'env.json'))}, JSON.stringify(Object.keys(process.env))); ${FIX}`)
  const done = await b.last(task)
  assert.equal(done.type, 'done', done.error)
  assert.deepEqual(places.filter(({ online }) => online !== undefined).map(({ names, online }) => [names, online]), [[['SHOP_HOST'], true], [['SHOP_HOST'], false]])
  const place = { folder: b.dir, temp: b.dir, ownHome: b.dir }
  for (const online of [true, false]) assert.deepEqual(seen(contained('true', { ...place, online, names: ['SHOP_HOST'] }).env), open)
  assert.deepEqual(seen(contained('true', place).env), ['JAVA_HOME', 'LC_ALL'])

  const kept = name => JSON.parse(readFileSync(join(b.dir, name), 'utf8'))
  const args = kept('args.json')
  const hidden = JSON.parse(args[args.indexOf('--settings') + 1]).sandbox.credentials.envVars.map(({ name }) => name)
  assert.deepEqual(['JAVA_HOME', 'LC_ALL', 'SHOP_HOST', 'SHOP_REGION', 'SHOP_TOKEN', 'PATH', 'HOME'].filter(name => hidden.includes(name)), ['SHOP_REGION', 'SHOP_TOKEN'])
  assert.deepEqual(kept('env.json').filter(name => name.startsWith('CLAUDE_') && !hidden.includes(name)), [], 'what Legan adds for the agent is not for its commands')
  assert.ok(!hidden.some(name => name.includes('%')) && !kept('env.json').includes('BASH_FUNC_x%%'))

  const codex = buildArgs({ agent: 'codex', model: null, commands: true, names: ['SHOP_HOST'] })
  const only = JSON.parse(codex.find(arg => arg.startsWith('shell_environment_policy.include_only=')).split('=')[1])
  assert.deepEqual(Object.keys(planted).filter(name => only.includes(name)), open)
  assert.ok(only.includes('GIT_CONFIG_GLOBAL'), 'Git gets the setting that replaces the person’s own')
})

test('a build needs a sign-in that works without the person’s own settings, and says so before anything is installed', UNIX, async t => {
  const b = await builder(t, { install: 'touch ../installed' })
  const done = await b.last(b.order(FIX))
  assert.equal(done.type, 'done', done.error)
  process.env.LEGAN_FAKE_SETTINGS_ONLY = '1'
  t.after(() => { delete process.env.LEGAN_FAKE_SETTINGS_ONLY })
  const order = b.order(FIX, { attempt: 2 })
  const failed = await b.last(order)
  assert.deepEqual([failed.type, failed.reason], ['failed', 'agent_signed_out'])
  assert.match(failed.error, /^Claude Code isn't signed in for builds on this computer\. .*account login claude$/)
  assert.ok(!existsSync(join(b.home.work, order.id, 'code')), 'no copy was made')
})

test('added, deleted, renamed and binary files are all listed', () => {
  assert.deepEqual(parseChanges('A\0a\tb.txt\0', '1\t0\ta\tb.txt\0'), [{ path: 'a\tb.txt', change: 'added', added: 1, removed: 0 }])
  assert.deepEqual(parseChanges('A\0a b.txt\0D\0old\0R090\0from\0to\0M\0logo.png\0', '3\t0\ta b.txt\x000\t2\told\x001\t1\t\0from\0to\0-\t-\tlogo.png\0'), [
    { path: 'a b.txt', change: 'added', added: 3, removed: 0 }, { path: 'old', change: 'deleted', added: 0, removed: 2 },
    { path: 'to', from: 'from', change: 'renamed', added: 1, removed: 1 }, { path: 'logo.png', change: 'modified', added: null, removed: null },
  ])
})

test('each computer without a sandbox is told the steps for its own case', () => {
  const steps = state => linuxFix({ missing: false, restricted: true, strict: false, apt: true, ...state })
  const [profile, reload] = steps({})
  assert.match(profile, /profile bwrap \/usr\/bin\/bwrap flags=\(unconfined\)/)
  assert.equal(reload, 'sudo systemctl reload apparmor')
  assert.deepEqual(steps({ missing: true }), ['sudo apt-get install -y bubblewrap socat', profile, reload])
  assert.deepEqual(steps({ strict: true }).slice(0, 2), ['sudo ln -sf /etc/apparmor.d/bwrap-userns-restrict /etc/apparmor.d/disable/', 'sudo apparmor_parser -R /etc/apparmor.d/bwrap-userns-restrict'])
  assert.deepEqual(steps({ missing: true, restricted: false }), ['sudo apt-get install -y bubblewrap socat'])
  assert.match(steps({ missing: true, restricted: false, apt: false })[0], /package manager/)
})

const STRICT = '/etc/apparmor.d/bwrap-userns-restrict'
const STOPPED = { restricted: true, starts: false, bwrap: '/usr/bin/bwrap', installed: true, strict: false, shipped: false, off: false, apt: true }
const codexSteps = state => codexFix({ ...STOPPED, ...state })

test('when only Codex is stopped, the steps load Ubuntu’s own rule and install only what is missing', () => {
  const copy = `sudo install -m 0644 /usr/share/apparmor/extra-profiles/bwrap-userns-restrict ${STRICT}`
  const load = `sudo apparmor_parser -r ${STRICT}`
  assert.deepEqual(codexSteps({}).fix, ['sudo apt-get install -y apparmor-profiles', copy, load])
  assert.deepEqual(codexSteps({ bwrap: null, installed: false }).fix, ['sudo apt-get install -y bubblewrap apparmor-profiles', copy, load])
  assert.deepEqual(codexSteps({ shipped: true }).fix, [copy, load])
  assert.deepEqual(codexSteps({ bwrap: null, installed: false, strict: true }).fix, ['sudo apt-get install -y bubblewrap', load])
  assert.match(codexSteps({ bwrap: null, installed: false }).change, /^The commands below change this computer: they install bubblewrap and apparmor-profiles from Ubuntu, and load Ubuntu’s own rule/)
  for (const state of [{}, { strict: true }, { shipped: true }, { bwrap: null, installed: false }]) assert.doesNotMatch(codexSteps(state).fix.join(), /unconfined|socat/)
  assert.deepEqual(codexSteps({ apt: false }).fix, ['https://learn.chatgpt.com/docs/sandboxing'])
})

test('Ubuntu’s rule counts as switched off only where its entry is seen', () => {
  const refused = () => { throw Object.assign(new Error('made up'), { code: 'EACCES' }) }
  assert.deepEqual([() => ({}), () => undefined, refused].map(look => switchedOff(look)), [true, false, false])
})

test('no steps for Codex are shown where Ubuntu doesn’t stop it, or where they couldn’t help', () => {
  assert.equal(codexSteps({ starts: true }), null)
  assert.equal(codexSteps({ restricted: false }), null)
  assert.equal(codexSteps({ restricted: false, bwrap: null, installed: false }), null)
  const { change, fix } = codexSteps({ bwrap: '/opt/tools/bin/bwrap', installed: false })
  assert.deepEqual(fix, [])
  assert.match(change, /here that is \/opt\/tools\/bin\/bwrap\. .* put \/usr\/bin before \/opt\/tools\/bin in the PATH\.$/)
})

test('the error of a failed run says to run status, and status says which bwrap comes first', () => {
  const state = codexSteps({ bwrap: '/opt/tools/bin/bwrap', installed: false })
  assert.equal(told(state), `Ubuntu stops Codex’s safety sandbox from starting. Run ${anywhere(process.platform)} status on it to see how to fix that.`)
  assert.match(state.change, /\/opt\/tools\/bin\/bwrap/)
  assert.doesNotMatch(told(codexSteps({})), /\/etc|\/usr/)
})

test('a rule that was switched off is switched on again before it is loaded', () => {
  assert.deepEqual(codexSteps({ strict: true, off: true }).fix, ['sudo rm /etc/apparmor.d/disable/bwrap-userns-restrict', `sudo apparmor_parser -r ${STRICT}`])
  assert.doesNotMatch(codexSteps({ strict: true }).fix.join(), /disable/)
})

test('a repository that is added later replaces the rule that Codex alone needed', () => {
  const loaded = codexSteps({}).fix.at(-1).split(' ').at(-1)
  const [disable, unload, profile] = linuxFix({ missing: false, restricted: true, strict: true, apt: true })
  assert.deepEqual([disable, unload], [`sudo ln -sf ${loaded} /etc/apparmor.d/disable/`, `sudo apparmor_parser -R ${loaded}`])
  assert.match(profile, /profile bwrap \/usr\/bin\/bwrap flags=\(unconfined\)/)
})

test('every first poll carries the repositories and what a build can do here, also when a restart finds the checks slow', UNIX, async t => {
  const b = await builder(t)
  const first = async () => {
    const machine = b.backend.machines.get(b.config.machineId)
    machine.polls = 0
    await b.backend.until(() => machine.polls > 0, 5000, 'the first poll')
    return [machine.polls, machine.repos?.map(({ key }) => key), machine.runsCommands]
  }
  assert.deepEqual(await first(), [1, [b.key], true])
  await b.runner.close()
  b.start({ sandbox: { ...editOnly, problem: () => new Promise(() => {}) } })
  assert.deepEqual(await first(), [1, [b.key], true])
})

test('an update waits for the agent, then for the checks, and goes ahead right after the build', UNIX, async t => {
  const b = await builder(t, { checks: ['while [ ! -e ../go ]; do sleep 0.05; done'] })
  const task = b.order(`fs.writeFileSync('../started', ''); const go = () => fs.existsSync('../agent') ? (() => { ${FIX} })() : setTimeout(go, 20); go()`)
  const at = name => join(b.home.work, task.id, name)
  await eventually(() => existsSync(at('started')), 'the agent')
  const update = await offerUpdate(t, b)
  assert.ok(await update.waitsFor(/\(running\)/), 'the agent keeps its runner')
  writeFileSync(at('agent'), '')
  assert.ok(await update.waitsFor(/\(uploading\)/), 'the checks keep their runner')
  writeFileSync(at('go'), '')
  await update.switched()
  b.start()
  assert.equal((await b.last(task)).evidence.checks[0].status, 'passed', 'the result arrives, from this runner or the next')
})

test('an update waits until the agent of a lost build has really ended', UNIX, async t => {
  const b = await builder(t, { killGraceMs: 1500 })
  const task = b.order("for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => {}); fs.writeFileSync('../agent.pid', String(process.pid)); wait()")
  const file = join(b.home.work, task.id, 'agent.pid')
  await eventually(() => hasPid(file), 'the agent')
  const pid = pidIn(file)
  const update = await offerUpdate(t, b)
  b.backend.loseLease(task.id)
  assert.ok(await update.waitsFor(/\(ending\)/))
  await update.switched()
  assert.equal(alive(pid), false)
})

test('the agent of a build gets the same Claude Code settings in its environment as a document run', UNIX, async t => {
  const b = await builder(t)
  const task = b.order(`fs.writeFileSync('../env.json', JSON.stringify([process.env.CLAUDE_CODE_SAFE_MODE, process.env.CLAUDE_CODE_ENABLE_FINE_GRAINED_TOOL_STREAMING])); ${FIX}`)
  await b.last(task)
  assert.deepEqual(JSON.parse(readFileSync(join(b.home.work, task.id, 'env.json'), 'utf8')), ['1', '1'])
})

test('the first start after an update polls within seconds, though it does not know yet what a build can do here', async t => {
  const { backend, config, start } = await setup(t)
  start({ sandbox: { problem: () => new Promise(() => {}) } })
  await backend.until(() => backend.machines.get(config.machineId).polls > 0, 8000, 'the first poll')
  const machine = backend.machines.get(config.machineId)
  assert.deepEqual([machine.repos, machine.runsCommands], [[], undefined])
})

