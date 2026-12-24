import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { AGENTS, buildArgs, buildEnv, buildProblem, quiet } from './agents.mjs'
import { alive } from './home.mjs'
import { WINDOWS, killTree, resolveCommand } from './launch.mjs'
import { ProxyFailure } from './proxy-wire.mjs'

const MODEL = /^[a-z0-9][a-z0-9._:-]{0,63}$/i
const KEEPER = fileURLToPath(new URL('./proxy-keeper.mjs', import.meta.url))
const PROFILE = [
  '-c', 'default_permissions="legan_proxy"',
  '-c', 'permissions.legan_proxy.filesystem={":minimal"="read","~"="deny",":workspace_roots"={"."="write"}}',
  '-c', 'permissions.legan_proxy.network.enabled=false',
]

export const validModel = model => model === null || (typeof model === 'string' && MODEL.test(model))

const ARGS = {
  claude: model => buildArgs({ agent: 'claude', model, commands: false, alsoDeny: ['Read(~/**)', 'Edit(~/**)'] }),
  codex: model => [
    'exec', '--json', '--skip-git-repo-check', '--ephemeral', '--ignore-user-config', '--ignore-rules', ...PROFILE,
    '-c', 'approval_policy="never"', '-c', 'shell_environment_policy.inherit="core"', '-c', 'model_reasoning_summary="detailed"', ...(model ? ['-m', model] : []), '-',
  ],
}

const unsafe = message => new ProxyFailure('sandbox_unavailable', message)

async function claudeHolds(command, { home }) {
  const version = (await quiet(command, ['--version'])).stdout.match(/\d+\.\d+\.\d+/)?.[0]
  if (!version) throw new ProxyFailure('agent_missing', 'Claude Code isn’t installed on the computer with the account.')
  const problem = await buildProblem({ agent: 'claude', version, commands: false, command, scratch: home.home })
  if (problem) throw new ProxyFailure(problem.reason, `On the computer with the account: ${problem.error}`)
}

async function codexHolds(command, { home, work }) {
  const own = ['AGENTS.md', 'AGENTS.override.md'].map(name => join(process.env.CODEX_HOME || join(homedir(), '.codex'), name)).find(existsSync)
  if (own) throw unsafe(`The computer with the account has personal Codex instructions in ${basename(own)}, which another computer could read back. Move that file away, or use a Claude Code account.`)
  const hidden = join(home.home, 'proxy-check')
  const shown = join(work, `.legan-check-${randomUUID()}`)
  await mkdir(home.home, { recursive: true, mode: 0o700 })
  await writeFile(hidden, 'hidden\n', { mode: 0o600 })
  await writeFile(shown, 'shown\n')
  const cat = file => quiet(command, ['sandbox', ...PROFILE, '-P', 'legan_proxy', '-C', work, '--', '/bin/cat', file], work)
  const [inside, outside] = [await cat(shown), await cat(hidden)]
  await rm(shown, { force: true })
  if (inside.failed || !inside.stdout.includes('shown') || !outside.failed || outside.stdout.includes('hidden')) throw unsafe('Codex can’t keep a run inside its own folder on the computer with the account, so nothing was run there. Use a Claude Code account, or fix the Codex sandbox on that computer.')
}

const HOLDS = { claude: claudeHolds, codex: codexHolds }

export async function startAgent({ agent, model, prompt, work, home, commands, signal, stallMs }) {
  await HOLDS[agent](commands[agent], { home, work })
  signal?.throwIfAborted()
  const missing = () => unsafe(`${AGENTS[agent].name} couldn’t be started on the computer with the account.`)
  const found = resolveCommand(commands[agent])
  if (!found) throw missing()
  const child = spawn(process.execPath, [KEEPER, found.file, ...found.prefix, ...ARGS[agent](model)], { cwd: work, stdio: ['pipe', 'pipe', 'pipe', 'pipe'], env: buildEnv(agent), detached: !WINDOWS, windowsHide: true, shell: false })
  const exited = new Promise(ok => {
    child.once('error', () => ok({ code: null, signal: null }))
    child.once('exit', (code, by) => ok({ code, signal: by }))
  })
  if (!child.pid) {
    await exited
    throw missing()
  }
  for (const pipe of [child.stdin, child.stdio[3]]) pipe.on('error', () => {})
  child.stdin.end(prompt)
  return { pid: child.pid, exited, out: reading(child.stdout, exited, stallMs), err: reading(child.stderr, exited, stallMs) }
}

async function* reading(stream, exited, stallMs) {
  let since = null
  let over = false
  exited.finally(() => {
    over = true
    since &&= Date.now()
    const watch = setInterval(() => { if (since && Date.now() - since >= stallMs) stream.destroy() }, stallMs / 4)
    watch.unref()
    stream.once('close', () => clearInterval(watch))
  })
  const input = stream[Symbol.asyncIterator]()
  try {
    for (;;) {
      since = Date.now()
      const { done, value } = await input.next()
      since = null
      if (done) return
      yield value
    }
  } catch (error) {
    if (!over) throw error
  }
}

const groupAlive = pid => {
  try {
    process.kill(-pid, 0)
    return true
  } catch (error) {
    return error.code === 'EPERM'
  }
}

async function descendants(pid) {
  const children = new Map()
  for (const line of (await quiet('ps', ['-A', '-o', 'pid=,ppid='])).stdout.split('\n')) {
    const [own, parent] = line.trim().split(/\s+/).map(Number)
    if (own) children.set(parent, [...(children.get(parent) ?? []), own])
  }
  const found = []
  for (const queue = [pid]; queue.length;) {
    const next = children.get(queue.pop()) ?? []
    found.push(...next)
    queue.push(...next)
  }
  return found
}

export async function endGroup(pid, graceMs) {
  if (WINDOWS) return killTree(pid)
  const family = await descendants(pid)
  const left = () => family.filter(alive)
  const send = signal => {
    if (groupAlive(pid)) try { process.kill(-pid, signal) } catch {}
    for (const one of left()) try { process.kill(one, signal) } catch {}
  }
  send('SIGTERM')
  for (const end = Date.now() + graceMs; Date.now() < end && (groupAlive(pid) || left().length);) await sleep(50)
  send('SIGKILL')
}

export const startedAt = async pid => (await quiet('ps', ['-o', 'lstart=', '-p', String(pid)])).stdout.trim() || null

export async function endLeftover({ pid, started }, graceMs) {
  if (!Number.isInteger(pid) || pid <= 1 || WINDOWS || !groupAlive(pid)) return
  if (alive(pid) && await startedAt(pid) !== started) return
  await endGroup(pid, graceMs)
}
