import assert from 'node:assert/strict'
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { tmpdir, userInfo } from 'node:os'
import { basename, dirname, extname, join } from 'node:path'
import { parseArgs } from 'node:util'
import { fakeBackend } from '../test/fake-backend.mjs'
import { capture } from '../checks.mjs'
import { contained, sandboxState } from '../sandbox.mjs'
import { fakeAgent, fakeClaude } from '../test/fake-agents.mjs'
import { onlyInCi } from '../test/real-processes.mjs'
import { buildInstall } from './build.mjs'
import { faultLines } from './codex-turn.mjs'

const TYPES = { '.sh': 'text/plain; charset=utf-8', '.ps1': 'text/plain; charset=utf-8', '.json': 'application/json', '.mjs': 'text/javascript' }
const sleep = ms => new Promise(ok => setTimeout(ok, ms))

export function serveFiles() {
  let root = null
  const server = createServer((req, res) => {
    const path = decodeURIComponent(new URL(req.url, 'http://x').pathname)
    const truncated = path.startsWith('/truncated/')
    const file = join(root, truncated ? path.slice('/truncated'.length) : path)
    if (!file.startsWith(root) || !existsSync(file) || !statSync(file).isFile()) {
      res.writeHead(404)
      return res.end('not found')
    }
    const bytes = readFileSync(file)
    res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' })
    res.end(truncated ? bytes.subarray(0, Math.floor(bytes.length / 2)) : bytes)
  })
  return new Promise(ok => server.listen(0, '127.0.0.1', () => ok({
    url: `http://127.0.0.1:${server.address().port}`,
    use: dir => { root = realpathSync(dir) },
    close: () => { server.closeAllConnections(); return new Promise(done => server.close(done)) },
  })))
}

export function serviceState(home, name = 'runner') {
  if (process.platform === 'darwin') {
    const out = spawnSync('launchctl', ['print', `gui/${process.getuid()}/app.legan.${name}`], { encoding: 'utf8' })
    if (out.status !== 0) return 'absent'
    return /state = running/.test(out.stdout) ? 'running' : 'stopped'
  }
  const unit = join(process.env.XDG_CONFIG_HOME || join(home, '.config'), `systemd/user/legan-${name}.service`)
  if (existsSync(unit)) {
    const out = spawnSync('systemctl', ['--user', 'is-active', `legan-${name}.service`], { encoding: 'utf8' })
    return out.stdout.trim() === 'active' ? 'running' : 'stopped'
  }
  return existsSync(join(home, name === 'hub' ? '.legan/hub/background.json' : '.legan/background.pid')) ? 'running' : 'absent'
}

export function runnerPid(legan) {
  const pid = Number(existsSync(join(legan, 'runner.lock')) && readFileSync(join(legan, 'runner.lock'), 'utf8'))
  if (!pid) return null
  try {
    process.kill(pid, 0)
    return pid
  } catch {
    return null
  }
}

export async function eventually(check, label, ms = 30000) {
  for (const end = performance.now() + ms; performance.now() < end; await sleep(200)) if (await check()) return
  throw new Error(`Timed out waiting for ${label}`)
}

export function installer(env, { files, code, args = [], path = 'install.sh' }) {
  const script = `curl -fsSL "$LEGAN_CHECK_URL/${path}" | bash -s -- ${args.join(' ')}`
  return run('bash', ['-c', script], { ...env, LEGAN_CHECK_URL: files.url, ...(code && { LEGAN_CODE: code }) })
}

export function run(command, args, env) {
  const child = spawn(command, args, { env, stdio: ['ignore', 'pipe', 'pipe'] })
  let output = ''
  child.stdout.on('data', d => { output += d; process.stdout.write(`    | ${d}`.replaceAll('\n', '\n    | ').replace(/\n {4}\| $/, '\n')) })
  child.stderr.on('data', d => { output += d; process.stdout.write(`    ! ${d}`.replaceAll('\n', '\n    ! ').replace(/\n {4}! $/, '\n')) })
  return new Promise(ok => child.on('close', status => ok({ status, output })))
}

export function baseEnv(home) {
  const env = {
    HOME: home,
    PATH: '/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin',
    USER: process.env.USER ?? '',
    LOGNAME: process.env.LOGNAME ?? process.env.USER ?? '',
    LANG: 'C.UTF-8',
    TMPDIR: process.env.TMPDIR ?? '/tmp',
  }
  if (process.env.LEGAN_CHECK_SYSTEMD === '1') {
    env.XDG_RUNTIME_DIR = process.env.XDG_RUNTIME_DIR ?? `/run/user/${process.getuid()}`
    env.DBUS_SESSION_BUS_ADDRESS = process.env.DBUS_SESSION_BUS_ADDRESS ?? `unix:path=${env.XDG_RUNTIME_DIR}/bus`
  }
  return env
}

const NO_LINGER = '/etc/polkit-1/rules.d/00-legan-check.rules'

function asRoot(script) {
  const { status, stdout, stderr } = spawnSync('sudo', ['-n', 'bash', '-ec', script], { encoding: 'utf8' })
  assert.equal(status, 0, stdout + stderr)
}

const refuseLinger = () => asRoot(`echo 'polkit.addRule(function (action) { if (action.id === "org.freedesktop.login1.set-self-linger") return polkit.Result.NO })' > ${NO_LINGER}; chmod 644 ${NO_LINGER}; systemctl restart polkit`)
const allowLinger = () => asRoot(`rm -f ${NO_LINGER}; systemctl restart polkit`)
const userState = property => execFileSync('loginctl', ['show-user', String(process.getuid()), `--property=${property}`, '--value'], { encoding: 'utf8' }).trim()

function showLogins() {
  for (const args of [['show-user', String(process.getuid())], ['list-sessions']]) {
    const { stdout, stderr, error } = spawnSync('loginctl', ['--no-pager', ...args], { encoding: 'utf8' })
    console.log(`\n--- loginctl ${args.join(' ')}\n${error?.message ?? (stdout + stderr).trim()}`)
  }
}

export function faultOf(file, closing, { args = [], env = process.env } = {}) {
  const { status, stdout, stderr } = spawnSync(process.execPath, [file, ...args], { encoding: 'utf8', env })
  console.log(stdout + stderr)
  if (status !== 0) return [`${basename(file)} failed.`, ...faultLines(stdout.split('\n').filter(line => line.startsWith('FAIL  ')).map(line => line.slice(6)))].join('\n')
  return stdout.trimEnd().endsWith(closing) ? null : `${basename(file)} did not run: it ended without “${closing}”`
}

const GROUPS = ['service', 'build', 'looks', 'stacks', 'escape', 'sources']
const PARTS = { service: ['service'], programs: ['build', 'looks', 'stacks', 'escape', 'sources'], build: ['build'], looks: ['looks'], stacks: ['stacks'], escape: ['escape'], sources: ['sources'], rest: ['service', 'sources'] }
const bump = version => version.replace(/\d+$/, n => String(Number(n) + 1))

async function main() {
  const { values } = parseArgs({ options: { home: { type: 'string' }, keep: { type: 'boolean' }, part: { type: 'string' } } })
  if (values.part !== undefined && !Object.hasOwn(PARTS, values.part)) throw new Error(`There is no part ${values.part}. The parts are ${Object.keys(PARTS).join(', ')}.`)
  const groups = values.part ? PARTS[values.part] : GROUPS
  if (!groups.includes('service') && process.env.LEGAN_CHECK_SUDO !== '1') throw new Error(`The part ${values.part} has steps only with LEGAN_CHECK_SUDO=1.`)
  const work = mkdtempSync(join(tmpdir(), 'legan-install-check-'))
  const home = values.home ?? process.env.LEGAN_CHECK_HOME ?? join(work, 'home')
  mkdirSync(home, { recursive: true })
  const legan = join(home, '.legan')
  if (existsSync(legan)) throw new Error(`${legan} already exists. Use a home without Legan in it.`)
  const bin = join(home, '.local/bin')
  mkdirSync(bin, { recursive: true })
  fakeClaude(bin)

  const first = buildInstall(join(work, 'dist-1')).version
  const second = buildInstall(join(work, 'dist-2'), { version: bump(first) }).version
  const third = buildInstall(join(work, 'dist-3'), { version: bump(second) }).version
  const files = await serveFiles()
  files.use(join(work, 'dist-1'))
  const backend = await fakeBackend({ holdMs: 1000, me: { hub: true } })
  const env = { ...baseEnv(home), LEGAN_SERVER: backend.url, LEGAN_DOWNLOADS: files.url }
  const results = []
  let [group] = GROUPS
  const step = async (name, body) => {
    if (!GROUPS.includes(group)) throw new Error(`The step "${name}" is in the group ${group}. The groups are ${GROUPS.join(', ')}.`)
    if (!groups.includes(group)) return
    const started = performance.now()
    console.log(`\n▶ ${name}`)
    await body()
    const secs = ((performance.now() - started) / 1000).toFixed(1)
    results.push(`ok  ${name} (${secs}s)`)
    console.log(`✔ ${name} (${secs}s)`)
  }
  const hubEnv = { ...env, LEGAN_TAILSCALE: fakeAgent(work, 'tailscale', `console.log(${JSON.stringify(JSON.stringify({ BackendState: 'Running', Self: { TailscaleIPs: ['127.0.0.1'] } }))})`) }
  const hub = action => run('bash', [join(legan, 'bin/legan'), 'hub', action], hubEnv)
  const hubPid = () => {
    try {
      const { pid } = JSON.parse(readFileSync(join(legan, 'hub/live.json'), 'utf8'))
      process.kill(pid, 0)
      return pid
    } catch {
      return null
    }
  }
  const hubMoved = async (version, before) => {
    await eventually(() => readFileSync(join(legan, 'hub.log'), 'utf8').includes(`The hub moves to Legan runner ${version}.`), `the hub to move to ${version}`, 45000)
    await eventually(() => hubPid() && hubPid() !== before, 'the new hub', 45000)
  }
  const login = groups.includes('service') && process.env.LEGAN_CHECK_LOGIN
  const onlyMachine = () => [...backend.machines.values()].filter(m => !m.revoked)
  let machineId

  try {
    if (login) {
      assert.equal(userState('Linger'), 'no', 'the computer starts like a rented one')
      refuseLinger()
    }

    await step('a download cut off halfway runs nothing', async () => {
      const { status } = await installer(env, { files, code: backend.pairingCode(), path: 'truncated/install.sh' })
      assert.notEqual(status, 0)
      assert.equal(existsSync(legan), false, 'nothing was written to ~/.legan')
      assert.equal(backend.machines.size, 0)
    })

    await step('a command with no code and nothing installed says to copy the whole command', async () => {
      const { status, output } = await installer(env, { files })
      assert.equal(status, 1)
      assert.match(output, /missing its connection code\. Copy the whole command from Legan/)
    })

    await step('install: one command downloads, links, starts the service and says what is ready', async () => {
      const code = backend.pairingCode()
      const started = performance.now()
      const { status, output } = await installer(env, { files, code })
      console.log(`    install took ${((performance.now() - started) / 1000).toFixed(1)}s`)
      assert.equal(status, 0, output)
      assert.match(output, /Connected to Legan as “.+”\./)
      assert.match(output, /Claude Code: ready \(version 2\.1\.347\)\./)
      assert.match(output, /Codex: not installed\. To use it, install it with: npm install -g @openai\/codex/)
      assert.match(output, new RegExp(`runner ${first.replaceAll('.', '\\.')} is running in the background`))
      assert.ok(!output.includes(code), 'the code is never printed')
      const config = JSON.parse(readFileSync(join(legan, 'runner.json'), 'utf8'))
      assert.ok(!output.includes(config.token), 'the device token is never printed')
      assert.equal(statSync(join(legan, 'runner.json')).mode & 0o777, 0o600)
      assert.equal(statSync(legan).mode & 0o777, 0o700)
      machineId = config.machineId
      await backend.until(() => backend.machines.get(machineId)?.polls > 0, 30000, 'the service to poll')
      assert.equal(backend.machines.get(machineId).version, first)
      assert.equal(serviceState(home), 'running')
      const log = readFileSync(join(legan, 'runner.log'), 'utf8')
      assert.ok(!log.includes(config.token) && !log.includes(code), 'the log holds no code or token')
      console.log(`    service: ${serviceState(home)}, ~/.legan is ${execFileSync('du', ['-sh', legan], { encoding: 'utf8' }).split('\t')[0]}`)
    })

    if (login) {
      await step('where the computer refuses it, the install still succeeds and its last line says how to stay on after logout', async () => {
        const { status, output } = await installer(env, { files })
        assert.equal(status, 0, output)
        assert.match(output, /When you log out of this computer, Legan stops and this computer goes offline\. To keep it online, run: sudo loginctl enable-linger \S+\n$/)
        assert.equal(userState('Linger'), 'no')
      })

      await step('where the computer allows it, the install keeps Legan on after the last session ends', async () => {
        allowLinger()
        const { status, output } = await installer(env, { files })
        assert.equal(status, 0, output)
        assert.match(output, /It also keeps running after you log out/)
        assert.equal(userState('Linger'), 'yes')
        const pid = runnerPid(legan)
        asRoot(`systemctl stop ${login}`)
        await eventually(() => userState('State') === 'lingering', 'the last session to end')
        await sleep(20000)
        assert.equal(runnerPid(legan), pid, 'the runner did not stop at logout')
        const polls = backend.machines.get(machineId).polls
        await backend.until(() => backend.machines.get(machineId).polls > polls, 30000, 'polls after logout')
        console.log('Tested with a login session that ended: the runner went on, and Legan heard from it again.')
      })
    }

    await step('legan works in a terminal by the name the installer printed', async () => {
      const link = join(bin, 'legan')
      const onPath = env.PATH.split(':').includes(bin)
      assert.equal(existsSync(link), onPath)
      const { output } = await installer(env, { files })
      const [, command] = /To see what is connected here, run: (.+) status\./.exec(output) ?? []
      assert.equal(command, onPath ? 'legan' : '~/.legan/bin/legan')
      const other = { ...env, PATH: `${bin}:${env.PATH}` }
      const asked = await run('bash', ['-c', '~/.legan/bin/legan status && legan status && legan repo list'], other)
      assert.equal(asked.status, 0, asked.output)
      assert.match(asked.output, /Add one with: legan repo add/)
      assert.equal(readlinkSync(link), join(legan, 'bin/legan'))
      rmSync(link)
      writeFileSync(link, 'someone else’s\n')
      const again = await installer(other, { files })
      assert.match(again.output, /run: ~\/\.legan\/bin\/legan status\./)
      assert.equal(readFileSync(link, 'utf8'), 'someone else’s\n')
      rmSync(link)
      await run('bash', ['-c', '~/.legan/bin/legan status'], other)
    })

    await step('the service takes a run and finishes it with the agent it found on PATH', async () => {
      const run = backend.queueRun({ prompt: 'Write the note.', folder: 'install-check' })
      await backend.settled(run.id, 30000)
      assert.equal(run.status, 'done', JSON.stringify(backend.events(run.id)))
      assert.ok(existsSync(join(legan, 'tasks/install-check/note.md')))
    })

    await step('a killed runner is brought back by the service', async () => {
      const pid = runnerPid(legan)
      assert.ok(pid, 'the runner holds its lock')
      process.kill(pid, 'SIGKILL')
      await eventually(() => { const next = runnerPid(legan); return next && next !== pid }, 'a new runner process', 45000)
      const polls = backend.machines.get(machineId).polls
      await backend.until(() => backend.machines.get(machineId).polls > polls, 30000, 'polls from the new process')
    })

    await step('the hub is a service of its own: a killed one comes back, on again is the same one, off removes it', async () => {
      const on = await hub('on')
      assert.equal(on.status, 0, on.output)
      assert.match(on.output, /The hub is on, at http:\/\/127\.0\.0\.1:\d+/)
      assert.doesNotMatch(on.output, /isn’t installed/)
      assert.equal(serviceState(home, 'hub'), 'running')
      if (process.platform === 'linux') assert.equal(existsSync(join(home, '.config/systemd/user/legan-hub.service')), process.env.LEGAN_CHECK_SYSTEMD === '1', 'systemd runs the hub where it can')
      const pid = hubPid()
      process.kill(pid, 'SIGKILL')
      await eventually(() => hubPid() && hubPid() !== pid, 'the hub to come back', 45000)
      const next = hubPid()
      assert.ok(JSON.parse(readFileSync(join(legan, 'hub/live.json'), 'utf8')).start, 'the record of the hub names its start')
      const again = await hub('on')
      const why = again.output.split('\n').find(line => line.endsWith('Legan starts it again.'))
      assert.equal(why, undefined, 'the second time finds the running hub')
      assert.match(again.output, /The hub is already on/)
      assert.equal(hubPid(), next)
      const file = join(home, process.platform === 'darwin' ? 'Library/LaunchAgents/app.legan.hub.plist' : '.config/systemd/user/legan-hub.service')
      if (existsSync(file)) {
        rmSync(file)
        const without = await hub('on')
        assert.equal(without.status, 0, `a service that lost its file is still known as this one: ${without.output}`)
        assert.ok(existsSync(file))
      }
      const runner = runnerPid(legan)
      const off = await hub('off')
      assert.equal(off.status, 0, off.output)
      assert.equal(hubPid(), null)
      assert.equal(serviceState(home, 'hub'), 'absent')
      assert.equal(runnerPid(legan), runner, 'the runner kept running')
    })

    await step('a used code says to copy a fresh command, and the existing link keeps working', async () => {
      const used = backend.pairingCode()
      const elsewhere = await fetch(`${backend.url}/api/runner/pair`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: used, name: 'Elsewhere', os: 'Linux' }), signal: AbortSignal.timeout(30_000) })
      assert.equal(elsewhere.status, 200)
      const { status, output } = await installer(env, { files, code: used })
      assert.equal(status, 1)
      assert.match(output, /This command has expired or was used already\. Copy a fresh command from Legan/)
      assert.equal(JSON.parse(readFileSync(join(legan, 'runner.json'), 'utf8')).machineId, machineId)
      await eventually(() => runnerPid(legan), 'the old service to run again')
      const polls = backend.machines.get(machineId).polls
      await backend.until(() => backend.machines.get(machineId).polls > polls, 30000, 'polls after the failed relink')
    })

    await step('running the command again without a code updates the runner and keeps the link', async () => {
      files.use(join(work, 'dist-2'))
      const machines = backend.machines.size
      assert.equal((await hub('on')).status, 0)
      const door = hubPid()
      const { status, output } = await installer(env, { files })
      assert.equal(status, 0, output)
      assert.match(output, new RegExp(`runner ${second.replaceAll('.', '\\.')} is running`))
      assert.equal(backend.machines.size, machines, 'no new computer was linked')
      assert.equal(readlinkSync(join(legan, 'runner/current')), join(legan, 'runner', second))
      assert.deepEqual(readdirSync(join(legan, 'runner')).sort(), [second, 'current'].sort())
      await backend.until(() => backend.machines.get(machineId).version === second, 30000, 'the new version to poll')
      await hubMoved(second, door)
    })

    await step('a running service updates itself, but only once no work is running', async () => {
      files.use(join(work, 'dist-3'))
      const pid = runnerPid(legan)
      const door = hubPid()
      process.kill(pid, 'SIGKILL')
      await eventually(() => { const next = runnerPid(legan); return next && next !== pid }, 'a new runner process', 45000)
      const busy = backend.queueRun({ prompt: '[wait] keep working', folder: 'update-wait' })
      await backend.until(() => backend.events(busy.id).some(e => e.type === 'started'), 30000, 'the run to start')
      await eventually(() => readFileSync(join(legan, 'runner.log'), 'utf8').includes(`Downloaded Legan runner ${third}`), 'the update to download', 60000)
      await sleep(6000)
      assert.equal(backend.machines.get(machineId).version, second, 'the update waits for the run')
      assert.equal(busy.status, 'running')
      assert.match(readFileSync(join(legan, 'runner.log'), 'utf8'), new RegExp(`The update waits for ${busy.id} \\(running\\)`))
      backend.askStop(busy.id)
      await backend.settled(busy.id, 30000)
      assert.equal(busy.status, 'stopped')
      await backend.until(() => backend.machines.get(machineId).version === third, 90000, 'the runner to update itself')
      assert.equal(readlinkSync(join(legan, 'runner/current')), join(legan, 'runner', third))
      assert.match(readFileSync(join(legan, 'runner.log'), 'utf8'), new RegExp(`Switching to Legan runner ${third.replaceAll('.', '\\.')}`))
      await hubMoved(third, door)
    })

    await step('running it again with a new code links again and retires the old link', async () => {
      const { status, output } = await installer(env, { files, code: backend.pairingCode() })
      assert.equal(status, 0, output)
      const next = JSON.parse(readFileSync(join(legan, 'runner.json'), 'utf8')).machineId
      assert.notEqual(next, machineId)
      assert.equal(backend.machines.get(machineId).revoked, true)
      machineId = next
      await backend.until(() => backend.machines.get(machineId).polls > 0, 30000, 'the relinked service to poll')
      assert.deepEqual(onlyMachine().map(m => m.id).filter(id => backend.machines.get(id).name !== 'Elsewhere'), [machineId])
    })

    await step('disconnecting in Legan stops the service for good, with a plain line in the log', async () => {
      backend.revoke()
      await eventually(() => !runnerPid(legan) && existsSync(join(legan, 'disconnected')), 'the runner to stop', 30000)
      const polls = backend.machines.get(machineId).polls
      await sleep(15000)
      assert.equal(runnerPid(legan), null, 'nothing started it again')
      assert.equal(backend.machines.get(machineId).polls, polls)
      assert.notEqual(serviceState(home), 'running')
      assert.match(readFileSync(join(legan, 'runner.log'), 'utf8'), /was disconnected in Legan, so the runner has stopped and will not start again by itself/)
    })

    await step('uninstall removes the service and the runner and keeps the task folders', async () => {
      assert.ok(existsSync(join(bin, 'legan')), 'the link is there before')
      const door = hubPid()
      assert.ok(door, 'the hub is on before')
      const late = spawn('bash', ['-c', 'trap \'sleep 1; mkdir -p "$1/hub"; echo key | tee "$1/hub/joined.json" > "$1/hub-use.json"; exit 0\' TERM; echo ready; for i in {1..600}; do sleep 0.1; done', '-', legan], { stdio: ['ignore', 'pipe', 'inherit'] })
      const ended = once(late, 'exit')
      await once(late.stdout, 'data')
      for (const name of ['background.pid', 'runner.lock']) writeFileSync(join(legan, name), String(late.pid))
      mkdirSync(join(legan, 'sources/run-a1B2c3'), { recursive: true })
      for (const name of ['list.json', 'run-a1B2c3/key']) writeFileSync(join(legan, 'sources', name), 'made-up')
      mkdirSync(join(legan, 'hub-sessions/1-0123456789abcdef'), { recursive: true })
      for (const name of ['accounts.key', 'accounts.shared-key', 'accounts.key.12.tmp', 'accounts.shared-key.12.tmp', 'hub-use.json.12.tmp']) writeFileSync(join(legan, name), 'made-up')
      mkdirSync(join(legan, 'unsent'))
      writeFileSync(join(legan, 'unsent/run_1.txt'), 'made-up')
      const result = await run('bash', [join(legan, 'bin/legan'), 'uninstall'], env)
      assert.deepEqual(await ended, [0, null], 'a runner that ends late wrote its hub files')
      assert.equal(result.status, 0, result.output)
      assert.equal(existsSync(join(bin, 'legan')), false, 'the link goes with it')
      assert.match(result.output, /Legan is removed from this computer/)
      assert.match(result.output, /Answers that Legan couldn’t store are still in .*unsent\./)
      assert.match(result.output, /Your task folders are still in .*tasks/)
      assert.match(result.output, /The hub on this computer is gone too/)
      assert.match(result.output, /The AI addresses on this computer are gone too, with their keys/)
      if (login) {
        assert.match(result.output, /Legan turned that on and leaves it.*run: loginctl disable-linger/)
        assert.equal(userState('Linger'), 'yes')
      }
      assert.doesNotMatch(result.output, /The hub on this computer is gone, with/, 'the runner ended before the hub was deleted, so nothing was left for forget')
      assert.deepEqual(readdirSync(legan).sort(), ['tasks', 'unsent'])
      assert.equal(readFileSync(join(legan, 'unsent/run_1.txt'), 'utf8'), 'made-up')
      rmSync(join(legan, 'unsent/run_1.txt'))
      const elsewhere = join(work, 'elsewhere')
      mkdirSync(elsewhere)
      writeFileSync(join(elsewhere, 'list.json'), 'not Legan’s')
      symlinkSync(elsewhere, join(legan, 'sources'))
      const linked = await run('bash', [join(work, 'dist-2/install.sh'), '--uninstall'], { ...env, LEGAN_HOME: legan })
      assert.equal(linked.status, 0, linked.output)
      assert.doesNotMatch(linked.output, /AI addresses/)
      assert.deepEqual([readdirSync(legan).sort(), readdirSync(elsewhere)], [['sources', 'tasks'], ['list.json']], 'a link to another place stays, with what is there')
      rmSync(join(legan, 'sources'))
      assert.equal(serviceState(home, 'hub'), 'absent')
      assert.throws(() => process.kill(door, 0), { code: 'ESRCH' })
      assert.equal(serviceState(home), 'absent')
      assert.equal(existsSync(join(home, 'Library/LaunchAgents/app.legan.runner.plist')), false)
      assert.equal(existsSync(join(home, '.config/systemd/user/legan-runner.service')), false)
    })

    if (process.env.LEGAN_CHECK_SUDO === '1') {
      await step('run as root, it refuses and says why', async () => {
        const result = spawnSync('sudo', ['-n', 'env', `HOME=${home}`, `PATH=${env.PATH}`, 'bash', join(work, 'dist-2/install.sh')], { encoding: 'utf8' })
        assert.equal(result.status, 1, result.stdout + result.stderr)
        assert.match(result.stderr, /Legan runs as you, not as the administrator.*without sudo/)
        if (process.platform !== 'linux') return
        const root = spawnSync('sudo', ['-n', 'env', '-u', 'SUDO_USER', `HOME=${home}`, `PATH=${env.PATH}`, 'bash', join(work, 'dist-2/install.sh')], { encoding: 'utf8' })
        assert.equal(root.status, 1, root.stdout + root.stderr)
        assert.match(root.stderr, /adduser legan\n/)
      })
    }

    if (process.env.LEGAN_CHECK_SUDO === '1') {
      group = 'build'
      const tools = join(work, 'tools')
      const installSandbox = async () => {
        const { fix = [] } = await sandboxState() ?? {}
        if (!fix.length) return
        const setup = spawnSync('bash', ['-ec', ['sudo apt-get update -q', ...fix].join('\n')], { encoding: 'utf8' })
        assert.equal(setup.status, 0, setup.stdout + setup.stderr)
      }
      const installPrograms = async () => {
        if (existsSync(tools)) return
        await installSandbox()
        const setup = spawnSync('bash', ['-ec', 'npm install --silent --no-audit --no-fund --prefix "$1" @anthropic-ai/claude-code@2.1.347 @openai/codex@0.177.3', '-', tools], { encoding: 'utf8' })
        assert.equal(setup.status, 0, setup.stdout + setup.stderr)
      }
      const lentCodex = () => {
        if (process.platform !== 'linux') return join(tools, 'node_modules/.bin/codex')
        const place = '/usr/local/lib/legan-check'
        const copied = spawnSync('sudo', ['-n', 'bash', '-ec', 'rm -rf "$2"; mkdir -p "$2/node_modules"; cp -r "$1/node_modules/@openai" "$2/node_modules/"', '-', tools, place], { encoding: 'utf8' })
        assert.equal(copied.status, 0, copied.stdout + copied.stderr)
        return join(place, 'node_modules/@openai/codex/bin/codex.js')
      }
      const programEnv = async () => {
        await installPrograms()
        return { ...process.env, LEGAN_CLAUDE: join(tools, 'node_modules/.bin/claude'), LEGAN_CODEX: join(tools, 'node_modules/.bin/codex'), LEGAN_LENT_CODEX: lentCodex() }
      }
      await step('a build with the real Claude Code and a stand-in model stays inside its folder', async () => {
        const fault = faultOf(join(import.meta.dirname, 'build-check.mjs'), 'The build check passed.', { args: ['--need-sandbox', '--part', 'build'], env: await programEnv() })
        assert.equal(fault, null, 'a build could leave its folder, or could not work inside it')
      })
      group = 'looks'
      await step('the sandbox keeps a build out of the files and the keychain around it', async () => {
        const fault = faultOf(join(import.meta.dirname, 'build-check.mjs'), 'The build check passed.', { args: ['--need-sandbox', '--part', 'looks'], env: await programEnv() })
        assert.equal(fault, null, 'a build could read a file or a keychain entry outside its folder')
      })
      group = 'stacks'
      await step('a normal repository installs online and passes its tests offline', async () => {
        const fault = faultOf(join(import.meta.dirname, 'build-check.mjs'), 'The build check passed.', { args: ['--need-sandbox', '--part', 'stacks'], env: await programEnv() })
        assert.equal(fault, null, 'a normal repository could not install, or its tests could not run offline')
      })
      group = 'escape'
      await step('a build cannot escape its folder', async () => {
        await installSandbox()
        const fault = faultOf(join(import.meta.dirname, 'escape-check.mjs'), 'The escape check passed.')
        assert.equal(fault, null, 'a build could leave its folder')
      })
      group = 'sources'
      await step('the real Claude Code and the real Codex ask only the source they were given, with the source’s own key', async () => {
        await installPrograms()
        const check = spawnSync(process.execPath, ['--test', ...['source', 'codex-source'].map(name => join(import.meta.dirname, `../test/${name}.test.mjs`))], { encoding: 'utf8', env: { ...process.env, LEGAN_REAL_CLAUDE: join(work, 'tools/node_modules/.bin/claude'), LEGAN_REAL_CODEX: join(work, 'tools/node_modules/.bin/codex') } })
        console.log(check.status === 0 ? check.stdout.split('\n').filter(line => line.startsWith('Tested with ')).join('\n') : check.stdout + check.stderr)
        assert.equal(check.status, 0, 'a real program asked somebody else, or sent another key')
      })
      await step('a Factory chat with the real Claude Code and the real Codex reads only its own copy of the repository', async () => {
        const expected = { 'claude, work': 7, 'claude, outside': 7, 'codex, work': 7, 'claude, control': 6, 'codex, control': 5 }
        const own = baseEnv(process.env.HOME)
        const check = spawnSync(process.execPath, [join(import.meta.dirname, 'read-check.mjs')], { encoding: 'utf8', timeout: 120000, killSignal: 'SIGKILL', env: { ...own, PATH: `${dirname(process.execPath)}:${own.PATH}`, LEGAN_CLAUDE: join(work, 'tools/node_modules/.bin/claude'), LEGAN_CODEX: join(work, 'tools/node_modules/.bin/codex') } })
        const lines = check.stdout.split('\n')
        const ran = lines.filter(line => /^(pass|FAIL) {2}/.test(line))
        const missing = Object.entries(expected).map(([part, count]) => [part, ran.filter(line => line.slice(6).startsWith(`${part}: `)).length, count]).filter(([, found, count]) => found !== count)
        console.log(`${lines.find(line => line.startsWith('Tested with ')) ?? 'No version was read'}: ${ran.length} checks ran, ${check.signal ? 'stopped at the time limit' : `exit code ${check.status}`}`)
        assert.deepEqual([...ran.filter(line => line.startsWith('FAIL')), ...missing.map(([part, found, count]) => `${part}: ${found} of ${count} checks ran`)], [])
        assert.equal(check.status, 0, 'the read check ended with an error')
      })
      await step('where company settings decide which AI the real programs ask, Legan sends no work', async () => {
        const check = spawnSync(process.execPath, [join(import.meta.dirname, 'company-check.mjs')], { encoding: 'utf8', env: { ...process.env, LEGAN_CLAUDE: join(work, 'tools/node_modules/.bin/claude'), LEGAN_CODEX: join(work, 'tools/node_modules/.bin/codex') } })
        console.log(check.stdout + check.stderr)
        assert.equal(check.status, 0, 'a real program followed company settings that Legan does not see')
        assert.equal(check.stdout.match(/^pass /gm)?.length, process.platform === 'darwin' ? 8 : 2, 'every place was looked at')
      })
      if (process.platform === 'linux') await step('three versions of the real Codex say where they send their requests, without a network', async () => {
        const versions = ['0.139.0', '0.177.3', '0.180.0']
        const programs = versions.map(version => join(work, `codex-${version}`))
        const setup = spawnSync('bash', ['-ec', 'for at in "$@"; do npm install --silent --no-audit --no-fund --prefix "$at" "@openai/codex@${at##*-}"; done', '-', ...programs], { encoding: 'utf8' })
        assert.equal(setup.status, 0, setup.stdout + setup.stderr)
        const given = versions.map((version, i) => `${version}=${join(programs[i], 'node_modules/.bin/codex')}`)
        const env = ['GITHUB_ACTIONS', 'RUNNER_ENVIRONMENT', 'HOME', 'TMPDIR'].flatMap(name => process.env[name] ? [`${name}=${process.env[name]}`] : [])
        const check = spawnSync('sudo', ['-n', 'unshare', '--net', '--', 'sudo', '-n', '-u', userInfo().username, 'env', ...env, `PATH=${dirname(process.execPath)}:${process.env.PATH}`, process.execPath, join(import.meta.dirname, 'address-check.mjs'), ...given], { encoding: 'utf8', timeout: 300000, killSignal: 'SIGKILL' })
        console.log(check.stdout + check.stderr)
        assert.equal(check.status, 0, 'a real Codex answered in a way Legan reads wrongly')
        for (const version of versions) assert.ok(check.stdout.includes(`Every place was looked at with Codex ${version}.`), version)
      })
      await step('a build’s commands don’t see the hub’s door', async () => {
        const check = spawnSync(process.execPath, ['--test', '--test-reporter=tap', join(import.meta.dirname, '../test/hub-sandbox.test.mjs')], { encoding: 'utf8', env: { ...process.env, LEGAN_REAL_CLAUDE: join(work, 'tools/node_modules/.bin/claude') } })
        if (check.status !== 0) console.log(check.stdout + check.stderr)
        assert.equal(check.status, 0, 'the test failed')
        assert.match(check.stdout, /^ok \d+ - a build’s commands don’t see the hub’s door$/m, 'the test ran and was not skipped')
        const [told] = /^Tested with the sandbox on, the hub’s door: .+$/m.exec(check.stdout.replaceAll(/^ *# /gm, '')) ?? []
        assert.ok(told, 'the test says how many commands ran')
        console.log(told)
      })
      if (process.platform === 'linux') await step('where a setting names a folder in a system folder that isn’t there yet, a command runs and sees the rest of the system folder', async () => {
        await installPrograms()
        const [folder, temp, ownHome] = ['code', 'temp', 'home'].map(name => join(work, 'commands', name))
        for (const path of [folder, temp, ownHome]) mkdirSync(path, { recursive: true })
        const { CLAUDE_CONFIG_DIR: before } = process.env
        process.env.CLAUDE_CONFIG_DIR = `/etc/legan-check-${process.pid}`
        try {
          const command = contained('ls -A /etc > names && cat /etc/passwd > users', { folder, temp, ownHome })
          assert.ok(command.args.some((arg, at) => arg === '--remount-ro' && command.args[at + 1] === '/etc'), 'the system folder is arranged for the command')
          const { ok, stderr } = await capture(command, { timeout: 60000, signal: new AbortController().signal })
          assert.ok(ok, stderr)
        } finally {
          if (before === undefined) delete process.env.CLAUDE_CONFIG_DIR
          else process.env.CLAUDE_CONFIG_DIR = before
        }
        const names = readFileSync(join(folder, 'names'), 'utf8').trimEnd().split('\n')
        assert.deepEqual(names.sort(), readdirSync('/etc').sort())
        assert.equal(readFileSync(join(folder, 'users'), 'utf8'), readFileSync('/etc/passwd', 'utf8'))
        console.log(`Tested with the sandbox on: a command sees ${names.length} names in /etc`)
      })
      await step('the commands of a test run stay inside their own copy', async () => {
        const check = spawnSync(process.execPath, ['--test', '--test-reporter=tap', join(import.meta.dirname, '../test/tests-sandbox.test.mjs')], { encoding: 'utf8' })
        const wanted = ['a command that an agent chose reads no private file, writes nowhere else, and still tests its own copy', 'a test case that talks the agent into reading outside its copy never ends as passed']
        const said = check.stdout.split('\n').filter(line => /^(?:not )?ok \d+ - /.test(line))
        const passed = said.filter(line => line.startsWith('ok ') && !line.includes('# SKIP')).map(line => line.replace(/^ok \d+ - /, ''))
        assert.deepEqual({ ended: check.status ?? check.signal, missing: wanted.filter(name => !passed.includes(name)), others: said.length - passed.length }, { ended: 0, missing: [], others: 0 })
        console.log(`Tested with the sandbox on, the commands of a test run: ${passed.length} of ${wanted.length} tests passed, ${said.length - passed.length} skipped`)
      })
    }

    console.log(`\n${results.join('\n')}\nAll ${results.length} install checks passed on ${process.platform}-${process.arch}.`)
  } catch (error) {
    if (login) showLogins()
    for (const name of ['runner.log', 'runner-errors.log', 'hub.log', 'hub/errors.log']) {
      const file = join(legan, name)
      if (existsSync(file)) console.log(`\n--- last lines of ${file}\n${readFileSync(file, 'utf8').trim().split('\n').slice(-40).join('\n')}`)
    }
    throw error
  } finally {
    try {
      if (login) allowLinger()
    } catch (error) {
      console.log(`The rule that refuses linger could not be removed: ${error.message}`)
    }
    if (existsSync(join(legan, 'hub'))) await hub('off')
    if (existsSync(join(legan, 'bin/legan'))) await run('bash', [join(legan, 'bin/legan'), 'uninstall'], env)
    await backend.close()
    await files.close()
    if (!values.keep) rmSync(work, { recursive: true, force: true })
  }
}

if (import.meta.main) {
  onlyInCi('The install check')
  await main()
}
