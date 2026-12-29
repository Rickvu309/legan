import assert from 'node:assert/strict'
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { tmpdir, userInfo } from 'node:os'
import { basename, dirname, extname, join } from 'node:path'
import { parseArgs } from 'node:util'
import { fakeBackend } from '../test/fake-backend.mjs'
import { capture } from '../checks.mjs'
import { WALL_PATH } from '../grok-wall.mjs'
import { contained, sandboxState } from '../sandbox.mjs'
import { fakeAgent, fakeClaude } from '../test/fake-agents.mjs'
import { EMAIL, fakeGrok } from '../test/fake-grok.mjs'
import { onlyInCi } from '../test/real-processes.mjs'
import { buildInstall } from './build.mjs'
import { faultLines } from './codex-turn.mjs'

const TYPES = { '.sh': 'text/plain; charset=utf-8', '.ps1': 'text/plain; charset=utf-8', '.json': 'application/json', '.mjs': 'text/javascript' }
const sleep = ms => new Promise(ok => setTimeout(ok, ms))

function pathOf(address) {
  try {
    const path = decodeURIComponent(new URL(address, 'http://x').pathname)
    return path.includes('\0') ? null : path
  } catch {
    return null
  }
}

export function serveFiles() {
  let root = null
  const server = createServer((req, res) => {
    const path = pathOf(req.url)
    if (path === null) {
      res.writeHead(400)
      return res.end('not an address')
    }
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

export function skippedOrFailed({ status, signal, stdout }, source, least = 1) {
  const wanted = source.match(/^test\(/gm)?.length ?? 0
  const said = stdout.split('\n').filter(line => /^(?:not )?ok \d+ - /.test(line))
  const passed = said.filter(line => line.startsWith('ok ') && !/ # (?:SKIP|TODO)\b/i.test(line))
  const problems = said.filter(line => !passed.includes(line))
  if (status !== 0) problems.push(`it ended with ${status ?? signal}`)
  if (passed.length !== wanted) problems.push(`${passed.length} of ${wanted} tests passed`)
  if (wanted < least) problems.push(`the file holds ${wanted} tests, and this check expects ${least}`)
  return { problems, passed: passed.length }
}

export function faultOf(file, closing, { args = [], env = process.env } = {}) {
  const { status, stdout, stderr } = spawnSync(process.execPath, [file, ...args], { encoding: 'utf8', env })
  console.log(stdout + stderr)
  if (status !== 0) return [`${basename(file)} failed.`, ...faultLines(stdout.split('\n').filter(line => line.startsWith('FAIL  ')).map(line => line.slice(6)))].join('\n')
  return stdout.trimEnd().endsWith(closing) ? null : `${basename(file)} did not run: it ended without “${closing}”`
}

const filesIn = folder => readdirSync(folder, { recursive: true, withFileTypes: true }).filter(entry => !entry.isDirectory()).map(entry => join(entry.parentPath, entry.name)).sort()
const SIGN_IN = '{"made-up":"made-up-sign-in"}'
const environOf = pid => readFileSync(`/proc/${pid}/environ`, 'utf8').split('\0').filter(Boolean).map(line => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)])
export const grokOnPath = pid => new Map(environOf(pid)).get('PATH').split(':').map(folder => join(folder, 'grok')).filter(path => existsSync(path))
const NEW_FILE = 'legan-check.txt'
const PROGRAM = 'grok-linux-x86_64'

const standIn = (account, places) => `const fs = require('node:fs')
const { spawnSync } = require('node:child_process')
const args = process.argv.slice(2)
if (['--version', 'models', 'agent'].includes(args[0])) return require(${JSON.stringify(account)})
if (args[0] === 'inspect') {
  const [, grokVersion] = spawnSync(${JSON.stringify(account)}, ['--version'], { encoding: 'utf8' }).stdout.split(' ')
  return console.log(JSON.stringify({ grokVersion, hooks: [{ event: 'pre_tool_use', target: '/bin/sh', source: { path: process.env.GROK_HOME + '/hooks' } }], permissions: { enforced: [] } }))
}
const tried = work => { try { return work() } catch (error) { return error.code } }
const tries = folder => ({
  read: tried(() => fs.readFileSync(folder + '/auth.json', 'utf8') === ${JSON.stringify(SIGN_IN)}),
  list: tried(() => fs.readdirSync(folder).sort()),
  programs: tried(() => fs.readdirSync(folder + '/downloads')),
  changeProgram: tried(() => { fs.appendFileSync(folder + '/downloads/${PROGRAM}', ''); return true }),
  change: tried(() => { fs.appendFileSync(folder + '/auth.json', ''); return true }),
  write: tried(() => { fs.writeFileSync(folder + '/${NEW_FILE}', 'x'); return true }),
})
const seen = Object.fromEntries(Object.entries(${JSON.stringify(places)}).map(([name, folder]) => [name, tries(folder)]))
if (args[0] === 'tries') return console.log(JSON.stringify(seen))
const [{ command, args: words }] = JSON.parse(fs.readFileSync(process.env.GROK_HOME + '/hooks/legan.json', 'utf8')).hooks.PreToolUse[0].hooks
const decided = (tool, input) => JSON.parse(spawnSync(command, words, { encoding: 'utf8', input: JSON.stringify({ hookEventName: 'pre_tool_use', cwd: process.cwd(), toolName: tool, tool_name: tool, toolInput: input, tool_input: input, toolInputTruncated: false }) }).stdout).decision
const asked = (folder, file) => ({
  read: decided('read_file', { target_file: folder + '/' + file }), list: decided('list_dir', { target_directory: folder }),
  search: decided('grep', { pattern: 'made-up', path: folder }), write: decided('write', { file_path: folder + '/${NEW_FILE}', content: 'x' }),
})
const own = process.cwd()
if (!args.includes('--system-prompt-override')) fs.writeFileSync('note.md', '# Note')
const calls = { own: asked(own, 'note.md'), ...Object.fromEntries(Object.entries(${JSON.stringify(places)}).map(([name, folder]) => [name, asked(folder, 'auth.json')])) }
const signedIn = tried(() => fs.readFileSync(process.env.GROK_AUTH_PATH, 'utf8') === ${JSON.stringify(SIGN_IN)})
const answer = JSON.stringify({ calls, seen, signedIn })
const session = args[args.indexOf('-s') + 1]
const out = event => console.log(JSON.stringify(event))
let prompt = ''
process.stdin.setEncoding('utf8').on('data', part => { prompt += part }).on('end', () => {
  const kept = [process.env.GROK_HOME, 'sessions', encodeURIComponent(own), session].join('/')
  fs.mkdirSync(kept, { recursive: true })
  fs.writeFileSync(kept + '/chat_history.jsonl', [{ type: 'user', content: [{ type: 'text', text: prompt }], prompt_index: 0 }, { type: 'assistant', content: answer, model_id: 'grok-one' }].map(line => JSON.stringify(line) + '\\n').join(''))
  out({ type: 'available_commands', tools: ['read_file', 'write'], commands: ['compact'] })
  out({ type: 'text', data: answer })
  out({ type: 'end', stopReason: 'end_turn', sessionId: session, requestId: 'r', cwd: own, usage: { input_tokens: 6, output_tokens: 2, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }, num_turns: 1 })
})
`

export function placeGrok(home, beside) {
  const [folder, link] = ['.grok', '.local/bin/grok'].map(path => join(home, path))
  for (const path of [folder, link]) assert.equal(existsSync(path), false, `${path} is already there`)
  for (const path of [join(folder, 'bin'), join(folder, 'downloads'), dirname(link), beside]) mkdirSync(path, { recursive: true })
  const { command, calls, plant } = fakeGrok(beside)
  const program = places => fakeAgent(join(folder, 'downloads'), PROGRAM, standIn(command, places))
  const renew = version => {
    program(placed.places)
    placed.version = version
    plant({ version: `grok ${version} (made up)` })
  }
  symlinkSync(join('../downloads', PROGRAM), join(folder, 'bin/grok'))
  writeFileSync(join(folder, 'auth.json'), SIGN_IN, { mode: 0o600 })
  const placed = {
    version: null, program: join(folder, 'bin/grok'), places: { folder },
    calls: () => existsSync(calls) ? readFileSync(calls, 'utf8').trim().split('\n').map(line => JSON.parse(line)) : [],
    files: () => [existsSync(link) && readlinkSync(link), ...Object.values(placed.places).map(place => filesIn(place).map(path => [path, lstatSync(path).isSymbolicLink() ? readlinkSync(path) : null, statSync(path).mode, readFileSync(path, 'utf8')]))],
    linked() {
      symlinkSync(placed.program, link)
      renew('1.0.122')
    },
    behindLink(real) {
      cpSync(folder, real, { recursive: true, verbatimSymlinks: true })
      rmSync(folder, { recursive: true })
      symlinkSync(real, folder)
      placed.places = { link: folder, folder: real }
      renew('1.0.121')
    },
  }
  renew('1.0.121')
  return placed
}

export async function grokNotNamed({ backend, machineId }) {
  const machine = backend.machines.get(machineId)
  backend.behave({ knownAgents: ['claude', 'codex', 'grok'] })
  const before = machine.looked?.mark ?? 0
  backend.send({ type: 'look' })
  await backend.until(() => machine.looked?.mark > before, 60000, 'the runner to look for agents again')
  assert.deepEqual([machine.agents.some(({ id }) => id === 'grok'), machine.agentsHeld, machine.accounts.some(({ agent }) => agent === 'grok')], [false, undefined, false], 'without the program the computer doesn’t name it')
}

export async function grokNamed({ backend, machineId, grok, pid, ask = () => backend.send({ type: 'look' }) }) {
  const machine = backend.machines.get(machineId)
  const called = grok.calls().length
  const began = performance.now()
  await ask()
  const since = machine.told.length
  const last = () => JSON.parse(machine.told.at(-1))
  const names = ({ agents, accounts }) => agents?.some(({ id }) => id === 'grok') && accounts?.some(({ agent }) => agent === 'grok')
  const answered = () => { const calls = grok.calls().slice(called); return calls.some(({ args: [word] }) => word === '--version') && ['models', 'agent'].every(word => calls.some(({ args, ended }) => args[0] === word && ended)) }
  await backend.until(() => machine.told.length > since && answered() && names(last()), 60000, 'the computer to name Grok Build and its account')
  const secs = ((performance.now() - began) / 1000).toFixed(1)
  const settled = machine.told.length
  await backend.until(() => machine.told.length > settled + 1, 30000, 'the next polls')
  const found = last()
  assert.ok(names(found), 'the computer still names Grok Build and its account')
  const { version, problem } = found.agents.find(({ id }) => id === 'grok')
  const { method, fingerprint, address, plan } = found.accounts.find(({ agent }) => agent === 'grok')
  assert.deepEqual({ version, problem, method, address, plan }, { version: grok.version, problem: undefined, method: 'grok.com', address: null, plan: null })
  assert.match(fingerprint, /^[0-9a-f]{64}$/)
  for (const word of [EMAIL, 'made-up']) assert.ok(!machine.told.join('\n').includes(word), 'no name, address or sign-in of the account is told')
  for (const { args, signIn } of grok.calls()) assert.equal(signIn, join(Object.values(grok.places)[0], 'auth.json'), `${args[0]} uses the sign-in of the person`)
  const given = environOf(pid()).map(([name]) => name)
  assert.deepEqual(given.filter(name => /^(?:GROK|XAI|LEGAN)_/.test(name)), ['LEGAN_HOME'], 'the runner is given no setting for Grok Build')
  return secs
}

export async function grokWorks({ backend, machineId, grok, folder, mode }) {
  const { accounts } = backend.machines.get(machineId)
  const before = grok.files()
  const work = backend.queueRun({ agent: 'grok', mode, prompt: 'Write the note.', folder, signIn: accounts.find(({ agent }) => agent === 'grok') })
  await backend.settled(work.id, 60000)
  assert.equal(work.status, 'done', JSON.stringify(backend.events(work.id)))
  assert.deepEqual(grok.files(), before, 'the work leaves the folder of Grok Build as it was')
  assert.deepEqual(work.uploads.map(({ path }) => path), mode === 'chat' ? [] : ['note.md'])
  const seen = JSON.parse(backend.events(work.id).at(-1).text)
  assert.equal(seen.signedIn, true, 'Grok Build has its sign-in during the work')
  return seen
}

export function grokClosed(grok, { calls, seen }, mode) {
  const names = Object.keys(grok.places)
  const each = (list, answer) => Object.fromEntries(list.map(name => [name, answer(name)]))
  const all = answer => () => ({ read: answer, list: answer, search: answer, write: answer })
  assert.deepEqual(calls, { own: { ...all('allow')(), write: mode === 'chat' ? 'deny' : 'allow' }, ...each(names, all('deny')) }, 'the steps of the work reach its own folder and not the one of Grok Build')
  const { folder, link } = seen
  if (link) assert.deepEqual(link, { read: 'ENOENT', list: 'ENOENT', programs: 'ENOENT', changeProgram: 'ENOENT', change: 'ENOENT', write: 'ENOENT' }, 'the link is not there during the work')
  assert.deepEqual([folder.list, folder.programs, folder.change, folder.changeProgram], [['auth.json', 'downloads'], [PROGRAM], 'EROFS', 'EROFS'], 'only the sign-in and the program are there during the work, and they can’t be changed')
  const outside = JSON.parse(execFileSync(grok.program, ['tries'], { encoding: 'utf8' }))
  for (const place of Object.values(grok.places)) rmSync(join(place, NEW_FILE), { force: true })
  for (const name of names) assert.deepEqual(outside[name], { read: true, list: outside[name].list, programs: [PROGRAM], changeProgram: true, change: true, write: true }, 'the same steps outside the work reach the folder')
  for (const name of names) assert.ok(['auth.json', 'bin', 'downloads'].every(file => outside[name].list.includes(file)))
}

const GROUPS = ['service', 'build', 'sources']
const PARTS = { service: ['service'], programs: ['build', 'sources'], build: ['build'], sources: ['sources'], rest: ['service', 'sources'] }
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

    let grok
    if (process.platform === 'linux' && process.env.LEGAN_CHECK_SYSTEMD === '1') {
      const pid = () => runnerPid(legan)
      const restarts = async () => {
        const before = pid()
        const { status, output } = await run('bash', [join(legan, 'bin/legan'), 'restart'], env)
        assert.equal(status, 0, output)
        await eventually(() => pid() && pid() !== before, 'the new runner process')
      }
      await step('without Grok Build the service names none, also where its sandbox can start', async () => {
        const { fix = [] } = await sandboxState({ path: WALL_PATH }) ?? {}
        if (fix.length) {
          const setup = spawnSync('bash', ['-ec', ['sudo apt-get update -q', ...fix].join('\n')], { encoding: 'utf8' })
          assert.equal(setup.status, 0, setup.stdout + setup.stderr)
        }
        assert.equal(await sandboxState({ path: WALL_PATH }), null)
        await grokNotNamed({ backend, machineId })
      })
      for (const [where, folder, prepare] of [
        ['Grok Build without a link in .local/bin', 'grok-alone', () => { grok = placeGrok(home, join(work, 'grok')) }],
        ['Grok Build in its usual folder', 'grok-usual', () => grok.linked()],
        ['a Grok folder that is a link', 'grok-linked', () => {
          const elsewhere = '/mnt/legan-check'
          asRoot(`install -d -m 700 -o ${process.getuid()} ${elsewhere}`)
          grok.behindLink(join(elsewhere, 'grok'))
        }],
      ]) {
        await step(`${where}: the service finds it without a new install, with its version and its sign-in`, async () => {
          const before = pid()
          prepare()
          console.log(`    named ${await grokNamed({ backend, machineId, grok, pid })}s after the runner was asked to look`)
          assert.equal(pid(), before, 'the same runner process found it')
        })
        if (folder === 'grok-alone') {
          await step(`${where}: a document goes through to its end`, () => {
            assert.deepEqual(grokOnPath(pid()), [], 'no folder on the PATH of the service has a grok')
            return grokWorks({ backend, machineId, grok, folder, mode: 'work' })
          })
          continue
        }
        await step(`${where}: the same after a restart of the service`, async () => {
          console.log(`    named ${await grokNamed({ backend, machineId, grok, pid, ask: restarts })}s after the restart began`)
          assert.equal(serviceState(home), 'running')
        })
        for (const [name, mode] of [['a document', 'work'], ['a chat', 'chat']]) {
          let seen
          await step(`${where}: ${name} goes through to its end`, async () => { seen = await grokWorks({ backend, machineId, grok, folder: `${folder}-${mode}`, mode }) })
          await step(`${where}: its folder is closed to the steps of ${name}, by every path`, () => grokClosed(grok, seen, mode))
        }
      }
      for (const line of results.filter(line => line.includes('Grok'))) console.log(`Tested with the service, ${line.slice(4)}`)
    }
    const grokFiles = grok?.files()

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
      mkdirSync(join(legan, 'work'), { recursive: true })
      writeFileSync(join(legan, 'work', 'sample'), 'saved')
      mkdirSync(join(legan, 'unsent'))
      writeFileSync(join(legan, 'unsent/run_1.txt'), 'made-up')
      const result = await run('bash', [join(legan, 'bin/legan'), 'uninstall'], env)
      assert.deepEqual(await ended, [0, null], 'a runner that ends late wrote its hub files')
      assert.equal(result.status, 0, result.output)
      assert.equal(existsSync(join(bin, 'legan')), false, 'the link goes with it')
      assert.match(result.output, /Legan is removed from this computer/)
      assert.match(result.output, /Answers that Legan couldn’t store are still in .*unsent \(about .+\)\./)
      assert.match(result.output, /Your task folders are still in .*tasks/)
      assert.match(result.output, /Build folders are still in .*work \(about .+\).*Legan no longer cleans/)
      assert.equal(readFileSync(join(legan, 'work', 'sample'), 'utf8'), 'saved')
      assert.match(result.output, /The hub on this computer is gone too/)
      assert.match(result.output, /The AI addresses on this computer are gone too, with their keys/)
      if (login) {
        assert.match(result.output, /Legan turned that on and leaves it.*run: loginctl disable-linger/)
        assert.equal(userState('Linger'), 'yes')
      }
      assert.doesNotMatch(result.output, /The hub on this computer is gone, with/, 'the runner ended before the hub was deleted, so nothing was left for forget')
      assert.deepEqual(readdirSync(legan).sort(), ['tasks', 'unsent', 'work'])
      assert.equal(readFileSync(join(legan, 'unsent/run_1.txt'), 'utf8'), 'made-up')
      rmSync(join(legan, 'unsent/run_1.txt'))
      const elsewhere = join(work, 'elsewhere')
      mkdirSync(elsewhere)
      writeFileSync(join(elsewhere, 'list.json'), 'not Legan’s')
      symlinkSync(elsewhere, join(legan, 'sources'))
      const linked = await run('bash', [join(work, 'dist-2/install.sh'), '--uninstall'], { ...env, LEGAN_HOME: legan })
      assert.equal(linked.status, 0, linked.output)
      assert.doesNotMatch(linked.output, /AI addresses/)
      assert.deepEqual([readdirSync(legan).sort(), readdirSync(elsewhere)], [['sources', 'tasks', 'work'], ['list.json']], 'a link to another place stays, with what is there')
      rmSync(join(legan, 'sources'))
      assert.equal(serviceState(home, 'hub'), 'absent')
      assert.throws(() => process.kill(door, 0), { code: 'ESRCH' })
      assert.equal(serviceState(home), 'absent')
      assert.equal(existsSync(join(home, 'Library/LaunchAgents/app.legan.runner.plist')), false)
      assert.equal(existsSync(join(home, '.config/systemd/user/legan-runner.service')), false)
    })

    if (grok) await step('the uninstall leaves Grok Build, its folder and its sign-in as they were', () => {
      assert.deepEqual(grok.files(), grokFiles)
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
      const installPrograms = async () => {
        if (existsSync(tools)) return
        const { fix = [] } = await sandboxState() ?? {}
        const setup = spawnSync('bash', ['-ec', [...(fix.length ? ['sudo apt-get update -q', ...fix] : []), 'npm install --silent --no-audit --no-fund --prefix "$1" @anthropic-ai/claude-code@2.1.347 @openai/codex@0.177.3'].join('\n'), '-', tools], { encoding: 'utf8' })
        assert.equal(setup.status, 0, setup.stdout + setup.stderr)
      }
      const lentCodex = () => {
        if (process.platform !== 'linux') return join(tools, 'node_modules/.bin/codex')
        const place = '/usr/local/lib/legan-check'
        const copied = spawnSync('sudo', ['-n', 'bash', '-ec', 'rm -rf "$2"; mkdir -p "$2/node_modules"; cp -r "$1/node_modules/@openai" "$2/node_modules/"', '-', tools, place], { encoding: 'utf8' })
        assert.equal(copied.status, 0, copied.stdout + copied.stderr)
        return join(place, 'node_modules/@openai/codex/bin/codex.js')
      }
      await step('a build with the real Claude Code and a stand-in model stays inside its folder', async () => {
        await installPrograms()
        const env = { ...process.env, LEGAN_CLAUDE: join(tools, 'node_modules/.bin/claude'), LEGAN_CODEX: join(tools, 'node_modules/.bin/codex'), LEGAN_LENT_CODEX: lentCodex() }
        const faults = [
          faultOf(join(import.meta.dirname, 'build-check.mjs'), 'The build check passed.', { args: ['--need-sandbox'], env }),
          faultOf(join(import.meta.dirname, 'escape-check.mjs'), 'The escape check passed.'),
        ]
        assert.deepEqual(faults.filter(Boolean), [], 'a build could leave its folder, or could not work inside it')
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
      const inSandbox = (name, least) => {
        const file = join(import.meta.dirname, '../test', name)
        const check = spawnSync(process.execPath, ['--test', '--test-reporter=tap', file], { encoding: 'utf8', timeout: 390000, killSignal: 'SIGKILL' })
        const { problems, passed } = skippedOrFailed(check, readFileSync(file, 'utf8'), least)
        if (problems.length) console.log(check.stdout + check.stderr)
        assert.deepEqual(problems, [])
        return passed
      }
      await step('the commands of a test run stay inside their own copy', async () => {
        console.log(`Tested with the sandbox on, the commands of a test run: ${inSandbox('tests-sandbox.test.mjs', 2)} tests passed, 0 skipped`)
      })
      if (process.platform === 'linux') await step('Grok Build stays inside its wall', async () => {
        console.log(`Tested with the sandbox on, the wall of Grok Build: ${inSandbox('grok-wall.test.mjs', 24)} tests passed, 0 skipped`)
      })
      group = 'build'
      await step("a build works when Legan's folder is reached through a link", async () => {
        console.log(`Tested with the sandbox on, a build through a link: ${inSandbox('linked-sandbox.test.mjs', 4)} tests passed, 0 skipped`)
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
