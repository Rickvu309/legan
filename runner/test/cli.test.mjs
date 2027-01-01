import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { isDeepStrictEqual } from 'node:util'
import test from 'node:test'
import { legan } from '../home.mjs'
import { isStill, recordOf } from '../hub-service.mjs'
import { newInvitation } from '../hub-invite.mjs'
import { hubUse } from '../hub-join.mjs'
import { hubStore } from '../hub-store.mjs'
import { usedOf } from '../hub-usage.mjs'
import { calls } from './fake-agents.mjs'
import { proxySwitch } from '../proxy-switch.mjs'
import { alive, eventually, grantees, NO_TAILSCALE, pidIn, setup, sleep, WIDE } from './harness.mjs'
import { nodeOptions } from './node-options.mjs'
import { ciOnly } from './real-processes.mjs'
import { AGENTS } from '../agents.mjs'
import { agentLines } from '../cli.mjs'

const CLI = fileURLToPath(new URL('../cli.mjs', import.meta.url))

function cli(env, args) {
  const child = spawn(process.execPath, [CLI, ...args], { env: { ...process.env, LEGAN_TAILSCALE: NO_TAILSCALE, ...env }, stdio: ['ignore', 'pipe', 'pipe'] })
  let output = ''
  child.stdout.on('data', d => { output += d })
  child.stderr.on('data', d => { output += d })
  const exited = new Promise(ok => child.on('close', code => ok(code)))
  const ends = async name => {
    let timer
    const late = new Promise(ok => { timer = setTimeout(ok, 2 * WIDE, 'late') })
    const code = await Promise.race([exited, late])
    clearTimeout(timer)
    if (code !== 'late') return code
    const { exitCode, signalCode } = child
    const how = exitCode ?? signalCode
    for (const pipe of [child.stdout, child.stderr]) pipe.destroy()
    throw new Error(`${name} ${how === null ? 'was still running' : `had ended with ${how}, but something kept its output open`} after ${2 * WIDE / 1000} seconds. It printed:\n${output || 'nothing'}`)
  }
  return { child, exited, ends, output: () => output }
}
const envOf = ({ home, commands }) => ({ LEGAN_HOME: home.home, LEGAN_CLAUDE: commands.claude, LEGAN_CODEX: commands.codex })

test('pair trades a code for a device token, keeps it readable only by this user, and never prints it', async t => {
  const ctx = await setup(t)
  const fresh = { ...envOf(ctx), LEGAN_HOME: join(ctx.dir, 'fresh') }
  const code = ctx.backend.pairingCode()
  const run = cli(fresh, ['pair', code, '--server', ctx.backend.url, '--name', 'Quan laptop'])
  assert.equal(await run.exited, 0, run.output())
  const config = JSON.parse(readFileSync(join(ctx.dir, 'fresh/runner.json'), 'utf8'))
  if (process.platform === 'win32') assert.deepEqual(grantees(join(ctx.dir, 'fresh', 'runner.json')), [process.env.USERNAME.toLowerCase()], spawnSync('icacls', [join(ctx.dir, 'fresh', 'runner.json')], { encoding: 'utf8' }).stdout)
  else {
    assert.equal(statSync(join(ctx.dir, 'fresh/runner.json')).mode & 0o777, 0o600)
    assert.equal(statSync(join(ctx.dir, 'fresh')).mode & 0o777, 0o700)
  }
  assert.ok(config.token.length > 20)
  assert.ok(!run.output().includes(config.token), 'the token is never printed')
  assert.match(run.output(), /Connected as Quan laptop \(/)
  const machine = ctx.backend.machines.get(config.machineId)
  assert.equal(machine.name, 'Quan laptop')
  const again = cli({ ...fresh, LEGAN_HOME: join(ctx.dir, 'other') }, ['pair', code, '--server', ctx.backend.url])
  assert.equal(await again.exited, 1)
  assert.match(again.output(), /This command has expired or was used already\. Copy a fresh command from Legan/)
  const remote = cli(fresh, ['pair', code, '--server', 'http://legan.example'])
  assert.equal(await remote.exited, 1)
  assert.match(remote.output(), /only talks to a server over https/)
})

test('the code can come from LEGAN_CODE so it never shows in the process list, and pairing again retires the old key', async t => {
  const ctx = await setup(t)
  const first = ctx.config.machineId
  const run = cli({ ...envOf(ctx), LEGAN_CODE: ctx.backend.pairingCode() }, ['pair', '--server', ctx.backend.url, '--name', 'Again'])
  assert.equal(await run.exited, 0, run.output())
  const config = JSON.parse(readFileSync(join(ctx.home.home, 'runner.json'), 'utf8'))
  assert.notEqual(config.machineId, first)
  assert.equal(ctx.backend.machines.get(first).revoked, true)
  assert.equal(ctx.backend.machines.get(config.machineId).revoked, false)
})

const REPOS = [{ key: 'github.com/acme/app', path: '/work/app', name: 'app', defaultBranch: 'main', host: 'github', checks: [{ name: 'Tests', command: 'npm test' }] }]

function asHub(home) {
  const store = hubStore(home)
  store.saveSettings({ on: false, port: null })
  store.saveAccounts([{ id: 'a1', kind: 'key', label: 'Work key', form: 'anthropic', address: 'https://provider.example', key: 'made-up-provider-key', models: null, on: true }])
  store.saveCallers([{ id: 'c1', name: 'laptop', hash: 'a'.repeat(64), device: { id: 'n1', user: '7' } }])
  store.saveJoined([{ id: 'join_1', name: 'desk', hash: 'b'.repeat(64), device: { id: 'n2', user: '7' } }])
  writeFileSync(join(home.home, 'hub-use.json'), '{}')
}
const hubFiles = home => ['hub', 'hub/accounts.json', 'hub/callers.json', 'hub/joined.json', 'hub-use.json'].filter(name => existsSync(join(home.home, name)))
const SOURCES = { 'src-0123456789abcdef': { name: 'My gateway', address: 'https://ai.example.net', key: 'PLANTED-source-key', model: 'big-model', rev: 1 } }

async function pairedAgain(t, sameAccount, server = url => url) {
  const ctx = await setup(t)
  ctx.home.writeRepos(REPOS)
  asHub(ctx.home)
  ctx.home.writeSources(SOURCES)
  ctx.home.unsent.write('run_1', 'made-up')
  proxySwitch(ctx.home).turn(true)
  ctx.backend.behave({ sameAccount })
  const run = cli({ ...envOf(ctx), LEGAN_CODE: ctx.backend.pairingCode() }, ['pair', '--server', server(ctx.backend.url), '--name', 'Again'])
  assert.equal(await run.exited, 0, run.output())
  return { ...ctx, output: run.output(), kept: [ctx.home.readRepos(), proxySwitch(ctx.home).on(), hubFiles(ctx.home).length, ctx.home.readSources()] }
}

test('paired by another account, a computer starts with no repositories, no sharing, no hub and no AI address or key, leaves the earlier account and says so', async t => {
  const { backend, config, home, output, kept } = await pairedAgain(t, false)
  assert.deepEqual(kept, [[], false, 0, {}])
  assert.equal(backend.machines.get(config.machineId).revoked, true)
  assert.notEqual(home.readConfig().machineId, config.machineId)
  assert.match(output, /Previous account removed/)
  assert.match(output, /it starts empty. Legan deleted the hub on this computer, with every account and key in it, the list of its computers and its token counts, deleted the key it used another hub with, removed the repositories it may build in, with their checks, removed its AI addresses, with their keys, and turned off the sharing of its AI accounts\. To set them up again, use .* hub on, “Use the hub” in Legan \(Router\), .* repo add, .* source add and .* proxy on\. The keys that Legan deleted still work at their providers until you end them there/)
  assert.doesNotMatch(output, /made-up-provider-key|PLANTED-source-key/)
  assert.deepEqual(readdirSync(home.sources), [])
  assert.equal(readFileSync(join(home.home, 'unsent/run_1.txt'), 'utf8'), 'made-up', 'an answer that nobody may have read stays')
})

test('paired by another account, a computer keeps no code, no teammate and no key for another person’s hub', async t => {
  const ctx = await setup(t)
  asHub(ctx.home)
  const store = hubStore(ctx.home)
  store.saveInvitations([newInvitation({ name: 'An', address: '100.64.0.1:4200' }).invitation])
  store.saveGuests([{ id: 'guest_1', name: 'Bo', hash: 'c'.repeat(64), device: { id: 'n3', user: '8' }, invite: 'invite_1' }])
  hubUse(ctx.home).save({ join: 'guest_2', by: 'code', name: 'Mira', address: '100.64.0.2:4200', device: { id: 'n4', user: '9' }, key: 'made-up-key-of-a-guest' })
  ctx.backend.behave({ sameAccount: false })
  const run = cli({ ...envOf(ctx), LEGAN_CODE: ctx.backend.pairingCode() }, ['pair', '--server', ctx.backend.url, '--name', 'Again'])
  assert.equal(await run.exited, 0, run.output())
  assert.deepEqual([store.invitations(), store.guests(), hubUse(ctx.home).read(), hubFiles(ctx.home)], [[], [], null, []])
  assert.match(run.output(), /deleted the key it used another hub with\. To set them up again, use \S+ hub on and \S+ hub join\./)
  assert.doesNotMatch(run.output(), /made-up-key-of-a-guest/)
})

test('paired again by the same account, everything stays and nothing is said about it', async t => {
  const { output, kept } = await pairedAgain(t, true)
  assert.deepEqual(kept, [REPOS, true, 5, SOURCES])
  assert.doesNotMatch(output, /empty|no longer/)
})

test('without a clear yes the computer is cleared: a server that says nothing, a word instead of a yes, and another address', async t => {
  for (const [said, server] of [[undefined], ['true'], [true, url => url.replace('127.0.0.1', 'localhost')]]) {
    const { output, kept } = await pairedAgain(t, said, server)
    assert.deepEqual(kept, [[], false, 0, {}], String(said))
    assert.match(output, /it starts empty/)
    assert.doesNotMatch(output, /no longer lists/)
  }
})

const NO_SESSION = { skip: process.platform !== 'linux' && 'the case is systemd without a session' }

async function hubOutOfReach(t) {
  const ctx = await setup(t)
  ctx.home.writeRepos(REPOS)
  asHub(ctx.home)
  const settings = join(ctx.dir, 'settings')
  mkdirSync(join(settings, 'systemd/user'), { recursive: true })
  writeFileSync(join(settings, 'systemd/user/legan-hub.service'), `ExecStart="node" "${ctx.home.home}/runner/current/cli.mjs"\n`)
  const hub = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' })
  t.after(() => hub.kill('SIGKILL'))
  hubStore(ctx.home).setLive({ ...await recordOf(hub.pid), address: null })
  ctx.backend.behave({ sameAccount: false })
  return {
    ctx,
    pairing: () => cli({ ...envOf(ctx), PATH: '/nowhere', XDG_CONFIG_HOME: settings, LEGAN_CODE: ctx.backend.pairingCode() }, ['pair', '--server', ctx.backend.url, '--name', 'Again']),
    async nothingChanged() {
      assert.deepEqual([ctx.home.readConfig(), ctx.home.readRepos(), hubFiles(ctx.home).length], [ctx.config, REPOS, 5])
      assert.equal(await isStill(hubStore(ctx.home).live()), true)
      assert.deepEqual([...ctx.backend.machines.values()].map(({ revoked }) => revoked), [true, true])
    },
  }
}

test('when the hub can’t be stopped, the computer keeps everything, is not connected to the new account and says what to do', NO_SESSION, async t => {
  const { pairing, nothingChanged } = await hubOutOfReach(t)
  const run = pairing()
  assert.equal(await run.exited, 1, run.output())
  assert.match(run.output(), /not connected to the new account.*terminal can’t reach it.*fresh command from Legan \(Router\)/s)
  assert.match(run.output(), /Everything is still on this computer, but the Legan account it was connected to before no longer lists it\. The hub runs as a service/)
  assert.doesNotMatch(run.output(), /internet connection|Connected this computer|nothing was changed|is stopping/)
  await nothingChanged()
})

test('when the hub can’t be stopped and the person ends the command, the computer leaves the new account all the same', NO_SESSION, async t => {
  const { ctx, pairing, nothingChanged } = await hubOutOfReach(t)
  const answer = ctx.backend.holdForget()
  t.after(answer)
  const run = pairing()
  t.after(() => run.child.kill('SIGKILL'))
  await eventually(() => ctx.backend.log.some(({ route }) => route === 'DELETE /api/runner/me'), 'the new connection to be taken back', undefined, { during: run.exited })
  for (let presses = 0; presses < 2; presses++) {
    run.child.kill('SIGINT')
    await sleep(50)
  }
  answer()
  assert.equal(await run.exited, 1, run.output())
  assert.match(run.output(), /not connected to the new account/)
  assert.doesNotMatch(run.output(), /may already list/)
  await nothingChanged()
})

test('with a damaged runner.json the person hears what pairing again deletes, before anything is deleted', async t => {
  const ctx = await setup(t)
  asHub(ctx.home)
  const file = join(ctx.home.home, 'runner.json')
  writeFileSync(file, '{"token":')
  const machines = ctx.backend.machines.size
  const pairing = async server => {
    const run = cli({ ...envOf(ctx), LEGAN_CODE: ctx.backend.pairingCode() }, ['pair', '--server', server])
    assert.equal(await run.exited, 1, run.output())
    return run.output()
  }
  const said = await pairing(ctx.backend.url)
  assert.match(said, /runner\.json is not readable JSON\. Move it away and pair again\. This computer then starts empty: pairing deletes its hub with every key in it, the key it uses another hub with, its AI addresses and its list of repositories, and turns off the sharing of its AI accounts\./)
  assert.doesNotMatch(said, /internet connection/)
  assert.deepEqual([readFileSync(file, 'utf8'), hubFiles(ctx.home).length, ctx.backend.machines.size], ['{"token":', 5, machines])
  rmSync(file)
  assert.match(await pairing('http://127.0.0.1:1'), /Check the internet connection, then run the command again/)
  const state = join(ctx.home.home, 'runner-state.json')
  writeFileSync(state, '{')
  assert.throws(() => ctx.home.readState(), /runner-state\.json is not readable JSON\. Move it away and start Legan again\./)
})

const HURRIED = `--import=data:text/javascript,${encodeURIComponent('const now = performance.now.bind(performance); performance.now = () => now() * 100')}`

test('while a hub can’t be ended, the computer is not connected to the new account and keeps everything, as often as it is tried', ciOnly({ skip: (process.platform !== 'linux' || !existsSync('/proc/2') || process.getuid() === 0) && 'needs a process of another user' }), async t => {
  const ctx = await setup(t)
  ctx.home.writeRepos(REPOS)
  asHub(ctx.home)
  hubStore(ctx.home).setLive({ ...await recordOf(2), address: null })
  ctx.backend.behave({ sameAccount: false })
  for (let round = 0; round < 2; round++) {
    const run = cli({ ...envOf(ctx), NODE_OPTIONS: nodeOptions(HURRIED), XDG_CONFIG_HOME: join(ctx.dir, 'settings'), LEGAN_CODE: ctx.backend.pairingCode() }, ['pair', '--server', ctx.backend.url, '--name', 'Again'])
    assert.equal(await run.exited, 1, run.output())
    assert.match(run.output(), /not connected to the new account.*can’t be ended \(process 2\)\. Restart this computer, then try again\.\nAfter that, copy a fresh command from Legan \(Router\)/s)
    assert.doesNotMatch(run.output(), /Connected this computer|internet connection|^\s+at /m)
    assert.deepEqual([ctx.home.readConfig(), ctx.home.readRepos(), hubFiles(ctx.home).length], [ctx.config, REPOS, 5])
  }
})

const NAMELESS = `--import=data:text/javascript,${encodeURIComponent("import os from 'node:os'; import { syncBuiltinESMExports } from 'node:module'; os.userInfo = () => { throw new Error('no entry') }; syncBuiltinESMExports()")}`

test('a first pairing needs no entry in the computer’s list of users', async t => {
  const ctx = await setup(t)
  const run = cli({ ...envOf(ctx), NODE_OPTIONS: nodeOptions(NAMELESS), LEGAN_HOME: join(ctx.dir, 'nameless'), LEGAN_CODE: ctx.backend.pairingCode() }, ['pair', '--server', ctx.backend.url])
  assert.equal(await run.exited, 0, run.output())
  assert.match(run.output(), /Connected|connected/)
})

test('a first pairing with nothing to clear says nothing about it, and one that finds old settings but no key clears them and says so', async t => {
  const ctx = await setup(t)
  const pair = async name => {
    const run = cli({ ...envOf(ctx), LEGAN_HOME: join(ctx.dir, name), LEGAN_CODE: ctx.backend.pairingCode() }, ['pair', '--server', ctx.backend.url])
    assert.equal(await run.exited, 0, run.output())
    return run.output()
  }
  assert.doesNotMatch(await pair('new'), /empty/)
  const left = legan(join(ctx.dir, 'left'))
  left.writeRepos(REPOS)
  mkdirSync(join(left.home, 'hub'))
  writeFileSync(join(left.home, 'hub/notes.txt'), 'x')
  assert.match(await pair('left'), /it starts empty. Legan removed the repositories it may build in, with their checks. To/)
  assert.deepEqual([left.readRepos(), readdirSync(join(left.home, 'hub'))], [[], ['notes.txt']])
  const uninstalled = legan(join(ctx.dir, 'uninstalled'))
  proxySwitch(uninstalled).turn(true)
  assert.match(await pair('uninstalled'), /it starts empty. Legan turned off the sharing of its AI accounts. To/)
  assert.equal(proxySwitch(uninstalled).on(), false)
  const sourced = legan(join(ctx.dir, 'sourced'))
  sourced.writeSources(SOURCES)
  assert.match(await pair('sourced'), /it starts empty. Legan removed its AI addresses, with their keys\. To set it up again, use \S+ source add\./)
  assert.deepEqual(sourced.readSources(), {})
})

test('status says the computer is connected and which agents are ready, with the one line that fixes each one that is not', async t => {
  const ctx = await setup(t)
  const ok = cli(envOf(ctx), ['status'])
  assert.equal(await ok.exited, 0, ok.output())
  assert.match(ok.output(), /Connected as test-computer/)
  assert.match(ok.output(), /✓ Claude Code\s+Ready\s+v2\.1\.347/)
  assert.match(ok.output(), /✓ Codex\s+Ready\s+v0\.177\.3/)
  const signedOut = cli({ ...envOf(ctx), LEGAN_FAKE_SIGNED_OUT: '1' }, ['status'])
  await signedOut.exited
  assert.match(signedOut.output(), /○ Claude Code\s+Not signed in\s+→ run: claude/)
  assert.match(signedOut.output(), /○ Codex\s+Not signed in\s+→ run: codex login/)
  assert.doesNotMatch(signedOut.output(), /Legan needs /)
  const missing = cli({ ...envOf(ctx), LEGAN_CODEX: join(ctx.dir, 'no-codex') }, ['status'])
  await missing.exited
  assert.match(missing.output(), /✕ Codex\s+Not installed\s+→ npm install -g @openai\/codex/)
  ctx.backend.revoke()
  const revoked = cli(envOf(ctx), ['status'])
  assert.equal(await revoked.exited, 2)
  assert.match(revoked.output(), /Disconnected: Legan no longer accepts this computer\. Copy a fresh command/)
  assert.ok(!revoked.output().includes(ctx.config.token))
})

test('status names the added folder that stops chats and documents with Claude Code', { skip: process.platform === 'win32' && 'no work starts on Windows' }, async t => {
  const ctx = await setup(t)
  const settings = join(ctx.dir, 'claude-settings')
  mkdirSync(settings)
  const said = async own => {
    writeFileSync(join(settings, 'settings.json'), JSON.stringify(own))
    const run = cli({ ...envOf(ctx), CLAUDE_CONFIG_DIR: settings }, ['status'])
    await run.exited
    return run.output()
  }
  assert.match(await said({ permissions: { additionalDirectories: ['/'] } }), /○ Claude Code\s+Ready to build\s+v[0-9.]+\n\s+Legan doesn't start chats or documents with it, because its own settings add the folder \/\./)
  assert.match(await said({}), /✓ Claude Code\s+Ready\s+v/)
})

test('service logs to runner.log, reports its version, and after a disconnect stays off for good with a plain line in the log', async t => {
  const ctx = await setup(t)
  const run = cli(envOf(ctx), ['service'])
  t.after(() => run.child.kill('SIGKILL'))
  await ctx.backend.until(() => ctx.backend.machines.get(ctx.config.machineId).polls > 0, WIDE, 'a poll')
  assert.equal(ctx.backend.machines.get(ctx.config.machineId).version, JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version)
  ctx.backend.revoke()
  assert.equal(await run.exited, 0)
  assert.equal(run.output(), '', 'the service writes to its log, not to the terminal')
  const log = readFileSync(join(ctx.home.home, 'runner.log'), 'utf8')
  assert.match(log, /was disconnected in Legan, so the runner has stopped and will not start again by itself/)
  assert.ok(!log.includes(ctx.config.token))
  const again = cli(envOf(ctx), ['service'])
  assert.equal(await again.exited, 0)
  const polls = ctx.backend.machines.get(ctx.config.machineId).polls
  assert.equal(readFileSync(join(ctx.home.home, 'runner.log'), 'utf8').match(/was disconnected in Legan/g).length, 2)
  const relink = cli({ ...envOf(ctx), LEGAN_CODE: ctx.backend.pairingCode() }, ['pair', '--server', ctx.backend.url])
  assert.equal(await relink.exited, 0, relink.output())
  assert.equal(ctx.backend.machines.get(ctx.config.machineId).polls, polls)
  const back = cli(envOf(ctx), ['service'])
  t.after(() => back.child.kill('SIGKILL'))
  const config = JSON.parse(readFileSync(join(ctx.home.home, 'runner.json'), 'utf8'))
  await ctx.backend.until(() => ctx.backend.machines.get(config.machineId).polls > 0, WIDE, 'a poll after linking again')
})

test('forget asks the server to drop this computer', async t => {
  const ctx = await setup(t)
  const run = cli(envOf(ctx), ['forget'])
  assert.equal(await run.exited, 0, run.output())
  assert.equal(ctx.backend.machines.get(ctx.config.machineId).forgotten, true)
})

test('forget removes the shared key and what a broken-off save left, and keeps this computer’s own key', async t => {
  const ctx = await setup(t)
  const at = name => join(ctx.home.home, name)
  const gone = ['accounts.shared-key', 'accounts.shared-key.12.tmp', 'accounts.key.3456.tmp', 'hub-use.json.78.tmp']
  const kept = ['accounts.key', 'accounts.json', 'accounts.key.old', 'accounts.shared-key.12.tmp.txt', 'hub-use.json.a1.tmp', 'my-hub-use.json.12.tmp']
  const forget = async () => {
    for (const name of [...gone, ...kept]) writeFileSync(at(name), 'made-up')
    const run = cli(envOf(ctx), ['forget'])
    assert.equal(await run.exited, 0, run.output())
    assert.deepEqual([...gone, ...kept].filter(name => existsSync(at(name))), kept)
    return run.output()
  }
  await forget()
  assert.equal(ctx.backend.machines.get(ctx.config.machineId).forgotten, true)
  ctx.home.writeConfig({ ...ctx.config, server: 'http://127.0.0.1:1' })
  assert.match(await forget(), /Couldn't tell Legan to forget this computer/)
  rmSync(at('runner.json'))
  await forget()
  gone.shift()
  rmSync(at('accounts.shared-key'), { force: true })
  mkdirSync(at('accounts.shared-key'))
  assert.match(await forget(), /Couldn't remove accounts\.shared-key \(\w+\)\. Delete it yourself: .*accounts\.shared-key/)
})

test('a runner that starts again ends the agent of a run that has no keeper any more', { skip: process.platform === 'win32' && 'Windows ends the whole tree by itself' }, async t => {
  const ctx = await setup(t)
  const { backend, dir, home } = ctx
  const first = cli(envOf(ctx), ['start'])
  t.after(() => first.child.kill('SIGKILL'))
  const run = backend.queueRun({ prompt: '[leaves] [wait]', folder: 'restart-2' })
  await backend.until(() => backend.events(run.id).some(e => e.type === 'started'), WIDE, 'started')
  await eventually(() => home.readState().runs[run.id]?.kept, 'the agent in the state file')
  const pids = [calls(dir)[0].pid, pidIn(join(home.tasks, 'restart-2', 'left.pid'))]
  t.after(() => { for (const pid of pids) if (alive(pid)) process.kill(pid, 'SIGKILL') })
  const keeper = home.readState().runs[run.id].kept.pid
  process.kill(keeper, 'SIGSTOP')
  first.child.kill('SIGKILL')
  await first.exited
  process.kill(keeper, 'SIGKILL')
  await eventually(() => !alive(keeper), 'the keeper to end')
  assert.deepEqual(pids.map(alive), [true, true])
  const restarted = cli(envOf(ctx), ['start'])
  t.after(() => restarted.child.kill('SIGKILL'))
  await backend.settled(run.id)
  assert.equal(backend.events(run.id).at(-1).reason, 'runner_restarted')
  assert.deepEqual(pids.map(alive), [false, false])
})

test('a runner killed during a run reports it as runner_restarted on the next start, and never runs it again', async t => {
  const ctx = await setup(t)
  const { backend, dir, home } = ctx
  const first = cli(envOf(ctx), ['start'])
  t.after(() => first.child.kill('SIGKILL'))
  const run = backend.queueRun({ prompt: '[wait]', folder: 'restart-1' })
  await backend.until(() => backend.events(run.id).some(e => e.type === 'started'), WIDE, 'started')
  const { pid } = calls(dir)[0]
  await eventually(() => home.readState().runs[run.id]?.[process.platform === 'win32' ? 'pid' : 'kept'], 'the agent in the state file')
  const second = cli(envOf(ctx), ['start'])
  t.after(() => second.child.kill('SIGKILL'))
  assert.equal(await second.ends('The second runner'), 1)
  assert.match(second.output(), /Another runner \(process \d+\) is already working/)
  first.child.kill('SIGKILL')
  await first.ends('The killed runner')
  await eventually(() => !alive(pid), 'the agent to end with its runner')
  const restarted = cli(envOf(ctx), ['start'])
  t.after(() => restarted.child.kill('SIGKILL'))
  await backend.settled(run.id).catch(({ message }) => {
    const { exitCode, signalCode } = restarted.child
    throw new Error(`${message}. The restarted runner ${exitCode ?? signalCode ? `had ended with ${exitCode ?? signalCode}` : 'was still running'} and printed:\n${restarted.output() || 'nothing'}`)
  })
  const events = backend.events(run.id)
  assert.equal(events.at(-1).type, 'failed')
  assert.equal(events.at(-1).reason, 'runner_restarted')
  assert.deepEqual(events.map(e => e.seq), events.map((_, i) => i + 1))
  assert.equal(calls(dir).length, 1, 'the run was not started again')
  await eventually(() => /runner_restarted/.test(restarted.output()), 'the line about the restart')
})

const LIMIT = { tokens: { max: 100, per: 'day' }, requests: null }
const HAS_HUBS = process.platform !== 'win32'

async function sharedHub({ home }) {
  const store = hubStore(home)
  const made = new Date().toISOString()
  store.saveGuests([{ id: 'guest_an', name: 'An', computer: 'laptop', hash: 'c'.repeat(64), device: { id: 'n3', user: '8' }, invite: 'invite_an', addedAt: made }])
  store.saveLimit('guest_an', LIMIT)
  store.setLive({ ...(HAS_HUBS ? await recordOf(process.pid) : { pid: process.pid, started: Date.now() }), address: '127.0.0.1:47820' })
  const records = join(store.folder, 'usage', 'records')
  mkdirSync(records, { recursive: true })
  for (const later of [0, 1]) {
    const now = new Date()
    const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() + later, 12)
    writeFileSync(join(records, `${[day.getFullYear(), day.getMonth() + 1, day.getDate()].map(part => String(part).padStart(2, '0')).join('-')}.jsonl`), `${JSON.stringify({ id: `answer_${later}`, caller: 'guest_an', account: 'a1', model: 'm', kind: null, fresh: 0, cached: 0, written: 0, output: 40, counted: true, result: 'done' })}\n`)
  }
  return store
}

const UNREADABLE = {
  'live.json': { folder: false, guest: undefined },
  'limits.json': { folder: false, guest: { limit: undefined, used: undefined } },
  'usage/records': { folder: true, guest: { limit: LIMIT, used: null } },
  '': { folder: true, guest: undefined },
}

test('a runner starts and connects when the files of its hub can’t be read', async t => {
  const ctx = await setup(t)
  const { backend, config, home } = ctx
  const store = await sharedHub(ctx)
  const machine = () => backend.machines.get(config.machineId)
  const guest = () => machine().hub?.state?.guests?.[0]
  async function starts(why, expected) {
    const polls = machine().polls
    machine().hub = null
    const run = cli(envOf(ctx), ['start'])
    t.after(() => run.child.kill('SIGKILL'))
    try {
      await eventually(() => machine().polls >= polls + 3, `three polls with ${why}`, WIDE, { during: run.exited })
      if (HAS_HUBS) await eventually(() => machine().hub && isDeepStrictEqual(guest() && { limit: guest().limit, used: guest().used && guest().used.tokens }, expected), `the report with ${why}`, WIDE, { during: run.exited })
    } catch (error) {
      throw new Error(`${error.message}. It reported ${JSON.stringify(machine().hub)} and printed:\n${run.output()}`, { cause: error })
    } finally {
      run.child.kill()
      await run.exited
    }
  }
  const usedNow = () => usedOf(home, { guest: 'guest_an', limit: LIMIT })

  await starts('every file readable', { limit: LIMIT, used: 40 })
  for (const [name, { folder, guest: expected }] of Object.entries(UNREADABLE)) {
    const file = join(store.folder, name)
    const aside = join(ctx.dir, 'aside')
    renameSync(file, aside)
    if (folder) writeFileSync(file, 'not a folder')
    else mkdirSync(file)
    await starts(`something else in the place of hub/${name}`, expected)
    if (name === 'live.json') assert.equal((await usedNow()).tokens, 40)
    if (name === 'usage/records') assert.equal(await usedNow(), null)
    rmSync(file, { recursive: true })
    renameSync(aside, file)

    if (!HAS_HUBS || process.getuid() === 0) continue
    const { mode } = statSync(file)
    chmodSync(file, 0)
    try {
      await starts(`no permission for hub/${name}`, name ? expected : { limit: LIMIT, used: 40 })
    } finally {
      chmodSync(file, mode & 0o777)
    }
  }
  await starts('every file readable again', { limit: LIMIT, used: 40 })
})

test('start with a revoked token stops and says so, with exit code 2', async t => {
  const ctx = await setup(t)
  ctx.backend.revoke()
  const run = cli(envOf(ctx), ['start'])
  assert.equal(await run.exited, 2)
  assert.match(run.output(), /no longer linked to Legan/)
  assert.ok(!run.output().includes(ctx.config.token))
})

const NO_START_KNOWN = `--import=data:text/javascript,${encodeURIComponent(`import fs from 'node:fs'
import os from 'node:os'
import { syncBuiltinESMExports } from 'node:module'
const read = fs.readFileSync
fs.readFileSync = (path, ...rest) => { if (path === '/proc/sys/kernel/random/boot_id') throw new Error('not allowed'); return read(path, ...rest) }
os.uptime = () => { throw new Error('not allowed') }
syncBuiltinESMExports()`)}`

test('a computer that doesn’t say when it started connects, and asks Legan again and again', async t => {
  const ctx = await setup(t)
  const run = cli({ ...envOf(ctx), NODE_OPTIONS: nodeOptions(NO_START_KNOWN) }, ['start'])
  t.after(() => run.child.kill('SIGKILL'))
  const machine = ctx.backend.machines.get(ctx.config.machineId)
  await eventually(() => machine.polls > 0, 'the first poll', 15_000)
  const done = ctx.backend.queueRun({ prompt: 'write a note', folder: 'issue-1' })
  await ctx.backend.settled(done.id)
  await eventually(() => machine.polls > 1, 'the next poll', 15_000)
  assert.equal(done.status, 'done')
  assert.doesNotMatch(run.output(), /not allowed|Couldn't poll/)
})

test('start before pairing says how to pair', async t => {
  const ctx = await setup(t)
  const run = cli({ ...envOf(ctx), LEGAN_HOME: join(ctx.dir, 'unpaired') }, ['start'])
  assert.equal(await run.exited, 1)
  assert.match(run.output(), /not connected to Legan yet\. Copy a fresh command from Legan/)
})

test('status shows how to let builds run commands only once a repository is added', { skip: process.platform !== 'linux' && 'the steps are for Linux' }, async t => {
  const ctx = await setup(t)
  const status = async () => {
    const run = cli({ ...envOf(ctx), PATH: ctx.dir }, ['status'])
    await run.exited
    return run.output()
  }
  assert.doesNotMatch(await status(), /can't run commands/)
  ctx.home.writeRepos([{ key: 'github.com/acme/app', path: ctx.dir, name: 'app', remote: 'origin', defaultBranch: 'main', host: 'github', checks: [] }])
  assert.match(await status(), /can't run commands or your checks/)
})

test('status says that Codex can’t start when Ubuntu stops it, what the commands change, and nothing about builds', { skip: process.platform !== 'linux' && 'the steps are for Linux' }, async t => {
  const ctx = await setup(t)
  const run = cli({ ...envOf(ctx), PATH: ctx.dir, LEGAN_FAKE_NO_SANDBOX: '1' }, ['status'])
  await run.exited
  const restricted = '/proc/sys/kernel/apparmor_restrict_unprivileged_userns'
  const shown = process.getuid() !== 0 && existsSync(restricted) && readFileSync(restricted, 'utf8').trim() === '1'
  assert.equal(/Ubuntu stops Codex’s safety sandbox from starting\. The commands below change this computer: [^]*\n {2}sudo apparmor_parser -r /.test(run.output()), shown)
  assert.doesNotMatch(run.output(), /can't run commands|unconfined/)
})

test('status says that Codex is too old before it says anything about its sandbox', () => {
  const lines = agentLines([{ id: 'codex', version: '0.138.0', noSandbox: true }])
  assert.match(lines.join('\n'), new RegExp(`Codex\\s+Update needed\\n\\s+Codex 0\\.138\\.0 is too old to be kept inside the folder of its work\\. Update it to ${process.platform === 'darwin' ? '0\\.156\\.0' : '0\\.139\\.0'} or newer on this computer\\.`))
  assert.match(agentLines([{ id: 'codex', version: '0.177.3', problem: 'sandbox', noSandbox: true }]).join('\n'), /safety sandbox can’t start on this computer/)
})

const NEEDS = 'Legan needs Claude Code or Codex on this computer to do work here.'
const needed = (agents, system) => agentLines(agents, {}, system).map(line => line.trim()).filter(line => line.startsWith('Legan needs'))

test('status names the agents Legan needs only while no agent it works with on that system is installed', () => {
  const [claude, codex, grok] = ['claude', 'codex', 'grok'].map(id => ({ id, version: '9.9.9' }))
  for (const system of ['linux', 'darwin', 'win32']) {
    assert.deepEqual(needed([], system), [NEEDS], system)
    for (const agent of [claude, codex]) for (const problem of [undefined, 'signed_out', 'sandbox']) assert.deepEqual(needed([{ ...agent, problem }], system), [], `${agent.id} ${problem} ${system}`)
  }
  for (const problem of [undefined, 'signed_out', 'outdated', 'sandbox']) assert.deepEqual(needed([{ ...grok, problem }], 'linux'), [], problem)
  for (const [system, problem] of [['darwin', 'not_on_mac'], ['win32', 'sandbox']]) assert.deepEqual(needed([{ ...grok, problem }], system), [NEEDS], system)
})

test('status gives each installed agent with a problem its own line that says what to do, or that Legan can’t use it here and how to install another', () => {
  const steps = /→ run: \S+|Update it to \d|update to \d/
  for (const [agent, says] of [
    [{ id: 'claude', version: '9.9.9', problem: 'signed_out' }, steps],
    [{ id: 'codex', version: '9.9.9', problem: 'signed_out' }, steps],
    [{ id: 'codex', version: '0.138.0', noSandbox: true }, steps],
    [{ id: 'grok', version: '1.0.121', problem: 'signed_out' }, steps],
    [{ id: 'grok', version: '1.0.100', problem: 'outdated' }, steps],
    [{ id: 'codex', version: '9.9.9', problem: 'sandbox', noSandbox: true }, /Legan can’t use it here/],
    [{ id: 'grok', version: '1.0.121', problem: 'sandbox' }, /Legan can’t use it here/],
  ]) {
    const lines = agentLines([agent], {}, 'linux')
    const out = lines.join('\n')
    assert.match(out, new RegExp(AGENTS[agent.id].name), `${agent.id} ${agent.problem}`)
    assert.match(out, says, `${agent.id} ${agent.problem}`)
    assert.ok(lines.some(line => /Not installed\s+→ \S/.test(line)), `${agent.id} ${agent.problem}`)
  }
})
