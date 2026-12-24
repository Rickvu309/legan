import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { baseEnv, eventually, installer, run, runnerPid, serveFiles, serviceState } from './runner/install/check.mjs'
import { fakeBackend } from './runner/test/fake-backend.mjs'

const [plan, home, out, ...dists] = process.argv.slice(2)
const MIN = 60_000 * Number(process.env.SPEED ?? 1)
const QUIET_MS = 90_000
const mac = process.platform === 'darwin'
const cuts = process.env.NO_CUT !== '1'
const legan = join(home, '.legan')
const sleep = ms => new Promise(ok => setTimeout(ok, ms))
const began = Date.now()
const at = (ms = Date.now()) => `${((ms - began) / 1000).toFixed(1).padStart(7)}s`
const say = line => console.log(`${at()}  ${line}`)
const quietly = (command, args, timeout = 20_000) => { const { stdout, stderr } = spawnSync(command, args, { encoding: 'utf8', timeout }); return `${stdout ?? ''}${stderr ?? ''}`.trim() }
mkdirSync(out, { recursive: true })

const files = await serveFiles()
const backend = await fakeBackend({ holdMs: 25_000, beatMs: 3_000, me: { hub: true } })
const ports = [backend.url, files.url].map(url => new URL(url).port)
const env = { ...baseEnv(home), PATH: `${process.env.PATH}:/usr/bin:/bin:/usr/sbin:/sbin`, LEGAN_SERVER: backend.url, LEGAN_DOWNLOADS: files.url }
const machine = () => [...backend.machines.values()][0]
const versions = Object.fromEntries(dists.map(dir => [readdirSync(join(dir, 'runner')).find(name => /^\d/.test(name)), dir]))
const log = () => existsSync(join(legan, 'runner.log')) ? readFileSync(join(legan, 'runner.log'), 'utf8') : ''

const pids = []
let planned = null
let stopped = 0
let stuck = false
const service = () => mac
  ? quietly('launchctl', ['print', `gui/${process.getuid()}/app.legan.runner`]).split('\n').filter(line => /^\s+(state|pid|runs|last exit code|last terminating signal|job state) =/.test(line)).map(line => line.trim()).join(', ')
  : quietly('systemctl', ['--user', 'show', 'legan-runner.service', '-p', 'ActiveState,SubState,MainPID,NRestarts,ExecMainStatus,Result']).replaceAll('\n', ', ')

function evidence(why) {
  const pid = runnerPid(legan) ?? pids.at(-1)?.pid
  say(`EVIDENCE (${why})`)
  console.log(`service: ${service()}`)
  console.log(quietly('ps', ['-axo', 'pid,ppid,stat,etime,command']).split('\n').filter(line => /legan|claude|codex|PPID|(^|\/)gh /.test(line)).map(line => line.slice(0, 220)).join('\n'))
  if (pid) {
    console.log(quietly('lsof', ['-nP', '-a', '-i', '-p', String(pid)]))
    if (mac) console.log(quietly('sample', [String(pid), '3', '-mayDie'], 40_000).split('\n').slice(0, 90).join('\n'))
    else console.log(quietly('sh', ['-c', `cat /proc/${pid}/wchan; echo; ls /proc/${pid}/task | wc -l`]))
  }
  console.log(log().split('\n').slice(-25).join('\n'))
}

const watcher = setInterval(() => {
  const pid = runnerPid(legan)
  if (pid && pid !== pids.at(-1)?.pid) { pids.push({ pid, at: Date.now() }); say(`process ${pid}, runner ${machine()?.version ?? '?'} before its first poll; ${service()}`) }
  const last = backend.pollTimes.at(-1)
  const silent = last && !planned && Date.now() - last > QUIET_MS
  if (silent && !stuck) { stuck = true; stopped++; evidence(`STOPPED: no poll for ${Math.round((Date.now() - last) / 1000)} s`) }
  if (stuck && !silent && !planned) { stuck = false; say('it polls again') }
}, 1000)
const states = setInterval(() => say(`polls ${backend.pollTimes.length}, version ${machine()?.version}, last look ${machine()?.looked ? `${Math.round(machine().looked.agoMs / 1000)} s before its poll` : 'not told'}; ${service()}`), 60_000)

function gaps(from, to = Date.now()) {
  const times = backend.pollTimes.filter(time => time >= from && time <= to)
  const edges = [from, ...times, to]
  return { polls: times.length, longest: Math.max(...edges.slice(1).map((time, i) => time - edges[i])) }
}

const results = []
async function phase(name, body) {
  say(`▶ ${name}`)
  const from = Date.now()
  const note = await body().catch(error => { stopped++; evidence(error.message); return `FAILED: ${error.message}` })
  const { polls, longest } = gaps(from)
  results.push(`${name}: ${polls} polls in ${Math.round((Date.now() - from) / 1000)} s, longest gap ${(longest / 1000).toFixed(1)} s${note ? `; ${note}` : ''}`)
  say(`✔ ${results.at(-1)}`)
}

const pfRules = ports.flatMap(port => [`block drop quick proto tcp from any to any port ${port}`, `block drop quick proto tcp from any port ${port} to any`]).join('\n') + '\n'
const tables = action => ports.flatMap(port => [['--dport', port], ['--sport', port]]).map(way => ['iptables', action, 'INPUT', '-p', 'tcp', ...way, '-j', 'DROP'])
const root = (...args) => execFileSync('sudo', ['-n', ...args], { stdio: ['ignore', 'pipe', 'pipe'] })
function cut() {
  if (!mac) return tables('-I').forEach(args => root(...args))
  writeFileSync(join(out, 'drop.conf'), pfRules)
  root('pfctl', '-f', join(out, 'drop.conf'))
  spawnSync('sudo', ['-n', 'pfctl', '-e'])
  spawnSync('sudo', ['-n', 'pfctl', '-F', 'states'])
}
const join2 = () => mac ? spawnSync('sudo', ['-n', 'pfctl', '-d']) : tables('-D').forEach(args => root(...args))
const reaches = () => fetch(`${files.url}/runner/manifest.json`, { signal: AbortSignal.timeout(3000), headers: { connection: 'close' } }).then(res => res.ok, () => false)

async function away(name, ms, { network = false, paused = false, late = 0 }) {
  await phase(name, async () => {
    const before = Date.now()
    planned = name
    const pid = runnerPid(legan)
    while (Date.now() - backend.pollTimes.at(-1) < 5000 || Date.now() - backend.pollTimes.at(-1) > 15_000) await sleep(100)
    if (network) cut()
    if (paused) process.kill(pid, 'SIGSTOP')
    if (network && await reaches()) throw new Error('the network was not cut')
    await sleep(ms)
    if (paused) process.kill(pid, 'SIGCONT')
    if (late) await sleep(late)
    if (network) join2()
    const back = Date.now()
    const heard = backend.pollTimes.length
    await eventually(() => backend.pollTimes.length > heard, 'a poll after it came back', 5 * 60_000).finally(() => { planned = null })
    const next = backend.pollTimes[heard] - back
    await sleep(1 * MIN)
    const same = runnerPid(legan) === pid
    return `away ${Math.round((back - before) / 1000)} s, next poll ${(next / 1000).toFixed(1)} s after it came back, ${same ? 'the same process' : 'ANOTHER process'}`
  })
}

const stay = (version, minutes) => phase(`${version} idle for ${minutes} min`, async () => {
  const looks = new Set()
  const from = Date.now()
  while (Date.now() - from < minutes * MIN) { const look = machine().looked; if (look) looks.add(Math.round(look.mark / 1000)); await sleep(500) }
  if (machine().version !== version) throw new Error(`it runs ${machine().version}`)
  return `${looks.size} different looks told`
})

const move = version => phase(`it updates itself to ${version}`, async () => {
  files.use(versions[version])
  backend.behave({ newest: version })
  await eventually(() => machine().version === version, `runner ${version}`, 9 * 60_000)
  await sleep(1000)
  return `process ${runnerPid(legan)}`
})

const outages = async label => {
  if (cuts) await away(`${label}: the network drops everything for 4 min`, 4 * MIN, { network: true })
  await away(`${label}: the process is paused for 4 min`, 4 * MIN, { paused: true })
  if (cuts) await away(`${label}: both, and the network comes back 20 s after the process`, 4 * MIN, { network: true, paused: true, late: 20_000 })
}

const look = label => phase(`${label}: the server asks for a look`, async () => {
  const mark = machine().looked?.mark
  const from = Date.now()
  backend.send({ type: 'look' })
  await eventually(() => machine().looked && machine().looked.mark !== mark, 'the answer', 3 * 60_000)
  return `answered after ${((Date.now() - from) / 1000).toFixed(1)} s`
})

const [start, middle, last] = Object.keys(versions).sort((a, b) => Number(a.split('.')[2]) - Number(b.split('.')[2]))
say(`${plan}: ${start}, ${middle}, ${last} on ${process.platform} ${process.arch}`)
if (cuts) {
  files.use(versions[start])
  if (!await reaches()) throw new Error('the stand-in server does not answer')
  cut()
  const held = !await reaches()
  join2()
  if (!held || !await reaches()) throw new Error('the packet filter does not work here')
  say('the packet filter drops and lets through')
}
files.use(versions[start])
const { status } = await installer(env, { files, code: backend.pairingCode() })
if (status !== 0) throw new Error(`the installer ended with ${status}`)
await eventually(() => machine()?.polls > 1, 'the first polls', 120_000)
say(`service ${serviceState(home)}; ${JSON.stringify(machine().agents)}`)
await run('bash', [join(legan, 'bin/legan'), 'status'], env)

if (plan === 'idle') {
  await stay(start, 2)
  await move(middle)
  await stay(middle, 16)
  await move(last)
  await stay(last, 12)
} else if (plan === 'away') {
  await stay(start, 1)
  await move(middle)
  await stay(middle, 4)
  await outages(middle)
  await look(middle)
  await move(last)
  await stay(last, 1)
} else {
  await stay(start, 1)
  await move(last)
  await stay(last, 11)
  await outages(last)
  await look(last)
}

clearInterval(watcher)
clearInterval(states)
writeFileSync(join(out, 'polls.txt'), backend.pollTimes.map((time, i) => `${new Date(time).toISOString()} ${i ? ((time - backend.pollTimes[i - 1]) / 1000).toFixed(1) : ''}`).join('\n') + '\n')
writeFileSync(join(out, 'runner.log'), log())
console.log(`\nPOLLS, seconds since the one before\n${backend.pollTimes.map((time, i) => i ? ((time - backend.pollTimes[i - 1]) / 1000).toFixed(1) : '0').join(' ')}`)
console.log(`\nRUNNER LOG\n${log()}`)
if (existsSync(join(legan, 'runner-errors.log'))) console.log(`RUNNER ERRORS\n${readFileSync(join(legan, 'runner-errors.log'), 'utf8')}`)
console.log(`\nPROCESSES\n${pids.map(({ pid, at: when }) => `${at(when)} ${pid}`).join('\n')}\n${service()}`)
console.log(`\nRESULTS ${plan} on ${process.platform}\n${results.join('\n')}\n${stopped ? `${stopped} STOPPED OR FAILED` : 'NOTHING STOPPED'}`)
await run('bash', [join(legan, 'bin/legan'), 'uninstall'], env)
process.exit(stopped ? 1 : 0)
