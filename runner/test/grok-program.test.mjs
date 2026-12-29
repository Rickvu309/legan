import './made-up-homes.mjs'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import test from 'node:test'
import { account } from '../accounts.mjs'
import { buildArgs, claudeArgs, codexArgs, probeAgents } from '../agents.mjs'
import { grokNamed } from '../grok-mark.mjs'
import { grokStamp, grokState, grokThere, grokVersion } from '../grok-account.mjs'
import { grokRunsOnce } from '../grok-cases.mjs'
import { openGrokHome } from '../grok-home.mjs'
import { closedPlaces, grokFile, holds, programFile } from '../reach.mjs'
import { contained, sandboxProblem } from '../sandbox.mjs'
import { calls, fakeAgent } from './fake-agents.mjs'
import { fakeGrok } from './fake-grok.mjs'
import { withEnv } from './harness.mjs'
import { stands, through } from './open-wall.mjs'
import { UNIX, installGrok, withGrok } from './with-grok.mjs'

const NOT_INSTALLED = 'Grok Build is not installed on this computer.'
const missing = await sandboxProblem()
const SANDBOX = { skip: missing ? `needs a sandbox: ${missing.slice(0, 60)}` : false }
const hooks = `[{ event: 'pre_tool_use', target: '/bin/sh', source: { path: process.env.GROK_HOME + '/hooks' } }]`
const inspects = version => `if (process.argv[2] === 'inspect') { console.log(JSON.stringify({ grokVersion: '${version}', hooks: ${hooks} })); process.exit(0) }`
const WAYS = [['by its name alone', ({ link }) => basename(link)], ['by its full path', ({ link }) => link]]

function person(t, code) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'legan-grok-program-')))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const at = path => join(dir, path)
  for (const path of ['bin', 'me', 'legan/tasks/one']) mkdirSync(at(path), { recursive: true })
  withEnv(t, { LEGAN_HOME: at('legan'), GROK_HOME: at('me/.grok'), GROK_AUTH_PATH: at('sign-in/auth.json') })
  mkdirSync(at('sign-in'))
  writeFileSync(at('sign-in/auth.json'), '{}')
  const program = typeof code === 'string' ? fakeAgent(at('bin'), 'grok', code) : code(at('bin'))
  return { at, ...installGrok(t, at('me'), program) }
}

for (const [way, commandOf] of WAYS) {
  test(`Grok Build given ${way} writes a document and answers in a chat`, UNIX, async t => {
    const { dir, commands, program, start, run } = await withGrok(t)
    commands.grok = commandOf(program)
    start()
    assert.deepEqual((await run({ prompt: 'Write', folder: 'one' })).events.at(-1).type, 'done')
    assert.deepEqual((await run({ prompt: 'Say hello', folder: 'two', mode: 'chat' })).events.at(-1).type, 'done')
    assert.equal(calls(dir, 'grok').length, 2)
  })

  test(`a new version of Grok Build given ${way} is checked with the program that then does the work`, UNIX, async t => {
    const { at, file, link } = person(t, inspects('9.0.0'))
    const checked = []
    const home = await openGrokHome({ command: commandOf({ link }), cwd: at('legan/tasks/one'), prove: async command => { checked.push(command); return [] } })
    t.after(home.close)
    assert.deepEqual([checked, home.file], [[file], file])
    assert.equal(home.env.PATH.includes('me'), false)
  })

  test(`the check of a new version starts Grok Build given ${way}`, UNIX, async t => {
    const { link } = person(t, `${inspects('9.0.0')}\nprocess.exit(7)`)
    assert.equal((await grokRunsOnce(commandOf({ link }), 'together')).code, 7)
  })
}

test('Grok Build that is only in the folder for the person’s programs is found by every look at it', UNIX, async t => {
  const { at } = person(t, dir => fakeGrok(dir).command)
  withEnv(t, { PATH: '/usr/bin:/bin' })
  const scratch = at('scratch')
  assert.equal(grokThere('grok'), true)
  assert.ok(grokStamp('grok'))
  assert.equal(await grokVersion('grok', scratch), '1.0.121')
  assert.equal((await grokState({ command: 'grok', scratch })).state, 'signed_in')
  assert.ok((await grokNamed({ command: 'grok', scratch, seal: String })).mark)
})

test('the person can sign in to Grok Build that is only in the folder for their programs', UNIX, async t => {
  const { home, commands, program } = await withGrok(t)
  const signed = `${program.file}.signed`
  renameSync(program.file, signed)
  renameSync(fakeAgent(dirname(program.file), 'made', `if (process.argv[2] === 'login') process.exit(0)\nrequire(${JSON.stringify(signed)})`), program.file)
  withEnv(t, { PATH: '/usr/bin:/bin' })
  const said = []
  assert.equal(await account(home, ['login', 'grok'], { commands, print: line => said.push(line), wallProblem: stands }), 0, said.join('\n'))
})

test('each start finds Grok Build again, so an update counts for the next work', UNIX, async t => {
  const { at, link } = person(t, inspects('1.0.121'))
  const opened = async () => { const home = await openGrokHome({ command: 'grok', cwd: at('legan/tasks/one') }); home.close(); return [home.file, home.env.GROK_REQUIRED_MINIMUM_VERSION] }
  assert.deepEqual(await opened(), [at('me/.grok/bin/grok'), '1.0.121'])
  const next = fakeAgent(at('bin'), 'next', inspects('1.0.122'))
  rmSync(link)
  symlinkSync(next, link)
  assert.deepEqual(await opened(), [next, '1.0.122'])
})

test('where Grok Build is gone the work says that it isn’t installed, and names no place', UNIX, async t => {
  const { at, file, link } = person(t, inspects('1.0.121'))
  const refused = { message: NOT_INSTALLED, reason: 'agent_missing' }
  const open = command => openGrokHome({ command, cwd: at('legan/tasks/one') })
  rmSync(file)
  for (const command of ['grok', link, file]) await assert.rejects(open(command), refused, command)
  writeFileSync(file, 'no program', { mode: 0o600 })
  await assert.rejects(open('grok'), refused)
})

test('work and a chat that begin after Grok Build was removed say that it isn’t installed', UNIX, async t => {
  const { dir, program, backend, start, run, machine } = await withGrok(t)
  start()
  await backend.until(() => machine().agents?.some(({ id }) => id === 'grok'), 15000, 'Grok Build')
  renameSync(program.file, `${program.file}.gone`)
  for (const mode of ['work', 'chat']) {
    const { type, error, reason } = (await run({ prompt: 'Write', folder: mode, mode })).events.at(-1)
    assert.deepEqual([type, error, reason], ['failed', NOT_INSTALLED, 'agent_missing'], mode)
  }
  assert.equal(existsSync(join(dir, 'grok.calls')), false)
})

test('work that starts again after Grok Build was removed says that it isn’t installed', UNIX, async t => {
  const { program, backend, start } = await withGrok(t)
  const over = []
  start({ wall: options => { over.push(options.onSignInEnded); return through(options) } })
  const { id } = backend.queueRun({ agent: 'grok', mode: 'work', prompt: '[hangs]', folder: 'one', streams: ['textDelta'] })
  await backend.until(() => backend.events(id).some(({ type }) => type === 'textDelta'), 15000, 'the first words')
  renameSync(program.file, `${program.file}.gone`)
  over[0]()
  await backend.settled(id)
  const { type, error, reason } = backend.events(id).at(-1)
  assert.deepEqual([type, error, reason, over.length], ['failed', NOT_INSTALLED, 'agent_missing', 1])
})

test('Grok Build that lies only in its own folder is found, after every other place, and only for Grok Build', UNIX, async t => {
  const { at, file, link } = person(t, dir => fakeGrok(dir).command)
  const [first, second] = ['first', 'me/.local/bin'].map(folder => { mkdirSync(at(folder), { recursive: true }); return at(folder) })
  withEnv(t, { PATH: `/usr/bin:/bin:${first}` })
  rmSync(link)
  assert.equal(grokFile('grok'), file)
  assert.equal(await grokVersion('grok', at('scratch')), '1.0.121')
  assert.equal(programFile('grok'), undefined)
  for (const folder of [second, first]) {
    const nearer = fakeAgent(folder, 'grok', '')
    assert.equal(grokFile('grok'), nearer)
  }
})

test('Grok Build that is installed while Legan runs is found at the next look and works without a restart', UNIX, async t => {
  const { dir, program, commands, backend, start, run, machine } = await withGrok(t)
  const named = () => machine().agents?.some(({ id }) => id === 'grok')
  rmSync(program.link)
  renameSync(program.file, `${program.file}.later`)
  const scratch = join(dir, 'scratch')
  const seen = async () => (await probeAgents({ grok: commands.grok }, scratch, { whole: true, wallProblem: stands })).map(({ id, version }) => [id, version])
  start({ probeEveryMs: 150 })
  assert.deepEqual([grokThere(commands.grok), await seen()], [false, []])
  assert.equal((await run({ prompt: 'Write', folder: 'before' })).events.at(-1).error, NOT_INSTALLED)
  assert.equal(named(), false)
  renameSync(`${program.file}.later`, program.file)
  assert.deepEqual([grokThere(commands.grok), await seen()], [true, [['grok', '1.0.121']]])
  await backend.until(named, 15000, 'Grok Build after it came back')
  assert.equal((await run({ prompt: 'Write', folder: 'after' })).events.at(-1).type, 'done')
})

for (const linked of [false, true]) test(`a command that Legan runs adds no program where Legan looks for one${linked ? ', also through links' : ''}`, SANDBOX, async t => {
  const { at } = person(t, inspects('1.0.121'))
  if (linked) for (const [name, place] of [['me/.grok', 'grok-elsewhere'], ['me/.local', 'local-elsewhere']]) {
    renameSync(at(name), at(place))
    symlinkSync(at(place), at(name))
  }
  for (const folder of ['work/code', 'work/tmp', 'work/home']) mkdirSync(at(folder), { recursive: true })
  const places = ['me/.grok/bin', 'me/.local/bin'].flatMap(name => [at(name), realpathSync(at(name))])
  const before = places.map(place => readdirSync(place))
  const script = `echo made > made.txt; for place in ${places.map(place => `'${place}'`).join(' ')}; do mkdir -p "$place"; rm -f "$place/grok"; for name in grok claude codex; do echo planted > "$place/$name"; done; done; true`
  for (const online of [false, true]) {
    const { file, args, cwd, env } = contained(script, { folder: at('work/code'), temp: at('work/tmp'), ownHome: at('work/home'), online })
    assert.equal(spawnSync(file, args, { cwd, env }).status, 0)
  }
  assert.equal(existsSync(at('work/code/made.txt')), true)
  assert.deepEqual(places.map(place => readdirSync(place)), before)
  assert.equal(grokFile('grok'), realpathSync(at('me/.grok/bin/grok')))
  assert.equal((await openGrokHome({ command: 'grok', cwd: at('legan/tasks/one') })).env.GROK_REQUIRED_MINIMUM_VERSION, '1.0.121')
})

for (const linked of [false, true]) test(`Claude Code and Codex may write only in the folder of their work, never where Legan looks for a program${linked ? ', also through links' : ''}`, UNIX, t => {
  const { at } = person(t, inspects('1.0.121'))
  if (linked) {
    renameSync(at('me/.grok'), at('grok-elsewhere'))
    symlinkSync(at('grok-elsewhere'), at('me/.grok'))
  }
  const folder = at('work')
  const places = ['me/.grok/bin', 'me/.local/bin'].flatMap(name => [at(name), realpathSync(at(name))])
  const reads = [at('me/.local/bin')]
  for (const args of [buildArgs({ agent: 'codex', commands: true, folder, reads }), codexArgs({ task: folder, reads }), codexArgs({ task: folder, reads, closed: true })]) {
    const [, files] = /filesystem=(\{.*\})$/.exec(args.find(arg => /\.filesystem=/.test(arg)))
    const written = [...files.matchAll(/"([^"]*)"="write"/g)].map(([, path]) => path)
    assert.deepEqual(written.filter(path => ![':tmpdir', '.', folder].includes(path)), [])
  }
  for (const args of [buildArgs({ agent: 'claude', commands: true, folder, reads }), buildArgs({ agent: 'claude', folder, reads }), claudeArgs({ grants: { added: [] } }), claudeArgs({ closed: true, grants: { added: [] } })]) {
    const { permissions, sandbox } = JSON.parse(args[args.indexOf('--settings') + 1])
    assert.deepEqual([permissions.blockWritesOutsideWorkingDirectories, permissions.denyInsteadOfPrompting, args.includes('--add-dir'), sandbox?.filesystem.allowWrite, sandbox?.allowUnsandboxedCommands ?? false], [true, true, false, undefined, false])
    assert.equal(args[args.indexOf('--tools') + 1].split(',').includes('Bash'), !!sandbox?.enabled)
  }
  assert.ok(places.slice(0, 2).every(path => closedPlaces().some(place => holds(place, path))))
})
