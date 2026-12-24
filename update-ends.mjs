import { spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { baseEnv, installer, run, runnerPid, serveFiles } from './runner/install/check.mjs'
import { fakeBackend } from './runner/test/fake-backend.mjs'

const [plan, home, first, next] = process.argv.slice(2)
const mac = process.platform === 'darwin'
const legan = join(home, '.legan')
const sleep = ms => new Promise(ok => setTimeout(ok, ms))
const began = Date.now()
const say = line => console.log(`${((Date.now() - began) / 1000).toFixed(1).padStart(7)}s  ${line}`)
const quietly = (command, args) => { const { stdout, stderr } = spawnSync(command, args, { encoding: 'utf8', timeout: 20_000 }); return `${stdout ?? ''}${stderr ?? ''}`.trim() }
const versionOf = dir => readdirSync(join(dir, 'runner')).find(name => /^\d/.test(name))
const [from, to] = [versionOf(first), versionOf(next)]
const service = () => mac
  ? quietly('launchctl', ['print', `gui/${process.getuid()}/app.legan.runner`]).split('\n').filter(line => /^\s+(state|pid|runs|last exit code|last terminating signal) =/.test(line)).map(line => line.trim()).join(', ')
  : quietly('systemctl', ['--user', 'show', 'legan-runner.service', '-p', 'ActiveState,SubState,MainPID,NRestarts,ExecMainStatus,Result']).replaceAll('\n', ', ')
const log = () => existsSync(join(legan, 'runner.log')) ? readFileSync(join(legan, 'runner.log'), 'utf8') : ''
async function within(ms, check) { for (const end = Date.now() + ms; Date.now() < end; await sleep(100)) if (await check()) return true; return false }

const held = join(home, 'held-bin')
const env = { ...baseEnv(home), PATH: `${held}:${process.env.PATH}:/usr/bin:/bin:/usr/sbin:/sbin` }
mkdirSync(held, { recursive: true })
if (plan === 'held') {
  writeFileSync(join(held, 'codex'), `#!/bin/sh
case " $* " in
  *" --version "*) echo 'codex-cli 0.177.3' ;;
  *" app-server "*) (trap '' TERM HUP; exec sleep 240) & wait ;;
  *" login "*) echo 'Logged in using ChatGPT' ;;
  *" sandbox "*) for last; do :; done; case "$last" in echo*inside.txt*) sh -c "$last" ;; *) exit 1 ;; esac ;;
  *) echo '[]' ;;
esac
`)
  chmodSync(join(held, 'codex'), 0o755)
}

const files = await serveFiles()
files.use(first)
const backend = await fakeBackend({ holdMs: 25_000, beatMs: 3_000, me: { hub: true } })
Object.assign(env, { LEGAN_SERVER: backend.url, LEGAN_DOWNLOADS: files.url })
const machine = () => [...backend.machines.values()][0]
say(`${plan}: ${from}${plan === 'held' ? ` to ${to}` : ''} on ${process.platform}`)
const { status } = await installer(env, { files, code: backend.pairingCode() })
if (plan === 'held') files.use(next)
if ((status !== 0 && plan !== 'rescue') || !await within(60_000, () => plan === 'rescue' ? log().includes('a bad release') : machine()?.polls > 1)) throw new Error('it did not start')
const pid = runnerPid(legan)
say(`process ${pid}; ${service()}`)
let ok
if (plan === 'crash') {
  const list = join(legan, 'repos.json')
  const had = existsSync(list)
  if (had) renameSync(list, `${list}.aside`)
  symlinkSync('repos.json', list)
  if (!await within(30_000, () => runnerPid(legan) !== pid)) throw new Error('it did not end')
  say(`it ended; ${service()}`)
  await sleep(1000)
  rmSync(list)
  if (had) renameSync(`${list}.aside`, list)
  const [polls, since] = [machine().polls, Date.now()]
  ok = await within(120_000, () => machine().polls > polls + 1)
  say(`${from} ${ok ? `polls again ${((Date.now() - since) / 1000).toFixed(1)} s after the fault was gone, process ${runnerPid(legan)}` : 'DOES NOT POLL AGAIN'}`)
} else if (plan === 'rescue') {
  files.use(next)
  const since = Date.now()
  ok = await within(180_000, () => machine().version === to)
  const starts = log().split('\n').filter(line => line.endsWith(`Legan runner ${from} starting.`)).length
  say(`${from} started ${starts} times and ended each time; ${to} ${ok ? `polls ${((Date.now() - since) / 1000).toFixed(1)} s after it was published` : 'NEVER POLLS in 180 s'}; ${service()}`)
  const [polls, pidNow] = [machine().polls, runnerPid(legan)]
  if (ok) { ok = await within(60_000, () => machine().polls > polls + 1) && runnerPid(legan) === pidNow; say(ok ? 'and it stays' : 'BUT IT DOES NOT STAY') }
} else if (plan === 'answer') {
  const polls = machine().polls
  const sent = backend.queueRun({ prompt: 'x', folder: 'f' })
  sent.spec.agent = { toString: 1, valueOf: 1 }
  await sleep(1000)
  if (sent.status === 'queued') throw new Error('the answer was not sent')
  await sleep(2000)
  ok = await within(90_000, () => machine().polls > polls + 1)
  say(`${from} ${ok ? 'polls on' : 'DOES NOT POLL AGAIN'} after an answer it can't use (that work is now ${sent.status}), ${runnerPid(legan) === pid ? 'the same process' : `process ${runnerPid(legan)}`}`)
} else {
  if (!await within(90_000, () => log().includes('Switching to Legan runner'))) throw new Error('it never switched')
  const switched = Date.now()
  say('it switched')
  ok = await within(30_000, () => machine().version === to)
  say(`${to} ${ok ? `polls ${((Date.now() - switched) / 1000).toFixed(1)} s after the switch` : 'DOES NOT POLL within 30 s of the switch'}`)
  console.log(quietly('ps', ['-axo', 'pid,ppid,stat,etime,command']).split('\n').filter(line => /cli\.mjs|sleep 240|held-bin|PPID/.test(line)).map(line => line.slice(0, 160)).join('\n'))
  if (!ok) say(await within(300_000, () => machine().version === to) ? `${to} polls after ${((Date.now() - switched) / 1000).toFixed(1)} s, when the child has ended` : `${to} never polls`)
}
console.log(`service: ${service()}\nRUNNER LOG\n${log().split('\n').slice(-20).join('\n')}`)
console.log(`RESULT ${plan} on ${process.platform}: ${ok ? 'pass' : 'FAIL'}`)
await run('bash', [join(legan, 'bin/legan'), 'uninstall'], env)
process.exit(ok ? 0 : 1)
