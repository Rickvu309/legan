#!/usr/bin/env node
import { spawn } from 'node:child_process'
import { appendFileSync, existsSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { once } from 'node:events'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { setTimeout as sleep } from 'node:timers/promises'
import { Refused, Revoked, Unreachable, createApi } from './api.mjs'
import { computerName, probeAgents, systemName } from './agents.mjs'
import { legan } from './home.mjs'
import { repo } from './repos.mjs'
import { createRunner } from './runner.mjs'
import { sandboxLines } from './sandbox.mjs'
import { downloadsOf, installed, stageUpdate, switchTo } from './update.mjs'
import pkg from './package.json' with { type: 'json' }

export const VERSION = pkg.version
const LOG_LIMIT = 5 * 1024 * 1024
const RESTART_AFTER_MS = 5000
const UPDATE_EXIT = 75
const FIRST_UPDATE_CHECK_MS = 10_000
const UPDATE_EVERY_MS = 6 * 60 * 60 * 1000
const IDLE_CHECK_MS = 2000
const FRESH_COMMAND = 'Copy a fresh command from Legan (Settings, Computers) and run it again.'
const DISCONNECTED = 'This computer was disconnected in Legan, so the runner has stopped and will not start again by itself. To connect it again, copy a fresh command from Legan (Settings, Computers) and run it.'

const USAGE = `Usage:
  legan pair [code] --server <url> [--name <name>]   the code may also come in LEGAN_CODE
  legan start                                        take work until Ctrl-C
  legan status                                       what is connected and usable here
  legan repo add|remove|list                         the repositories Legan may build in
  legan version`

const print = line => console.log(line)
const commands = () => ({ claude: process.env.LEGAN_CLAUDE || 'claude', codex: process.env.LEGAN_CODEX || 'codex' })

export async function main(argv, home = legan()) {
  if (argv[0] === 'repo') return repo(home, argv.slice(1), print)
  const { positionals: [command, ...rest], values } = parseArgs({
    args: argv, allowPositionals: true, options: { server: { type: 'string' }, name: { type: 'string' } },
  })
  if (command === 'pair') return pair(home, rest[0] ?? process.env.LEGAN_CODE, values)
  if (command === 'start') return start(home, line => print(`${new Date().toISOString().slice(11, 19)} ${line}`))
  if (command === 'service') return service(home)
  if (command === 'background') return background(home)
  if (command === 'status') return status(home)
  if (command === 'forget') return forget(home)
  if (command === 'version') { print(VERSION); return 0 }
  print(USAGE)
  return 64
}

async function pair(home, code, { server, name }) {
  if (!code?.trim() || !server) { print(USAGE); return 64 }
  try {
    const api = createApi({ server })
    const previous = home.readConfig()
    const previousToken = previous?.token && previous.server === api.origin ? previous.token : undefined
    name ||= await computerName()
    const { token, machineId } = await api.pair({ code: code.trim().toUpperCase(), name, os: await systemName(), previousToken })
    if (typeof token !== 'string' || !token) throw new Error('The server answered without a device token.')
    home.writeConfig({ server: api.origin, machineId, name, token })
    rmSync(home.disconnected, { force: true })
    print(`Connected this computer to ${api.origin} as “${name}”. Its key is saved in ${join(home.home, 'runner.json')}, readable only by you.`)
    return 0
  } catch (error) {
    if (error instanceof Refused && error.code === 'pairing_code_invalid') print(`This command has expired or was used already. ${FRESH_COMMAND}`)
    else if (error instanceof Refused) print(`Couldn't connect this computer: ${error.message}`)
    else print(`Couldn't connect this computer: ${error.message} Check the internet connection, then run the command again.`)
    return 1
  }
}

function linked(home, say) {
  const config = home.readConfig()
  if (config?.token && config.server) return config
  say(`This computer is not connected to Legan yet. ${FRESH_COMMAND}`)
  return null
}

async function start(home, log, onRunner) {
  const config = linked(home, log)
  if (!config) return 1
  const runner = createRunner({ home, api: createApi({ ...config, log }), commands: commands(), version: VERSION, log })
  onRunner?.(runner, config)
  const quit = () => { log('Stopping. Runs cut off now are reported as failed when the runner starts again.'); runner.close().then(() => process.exit(130)) }
  process.once('SIGINT', quit)
  process.once('SIGTERM', quit)
  try {
    const reason = await runner.run()
    return reason === 'revoked' ? 2 : 0
  } catch (error) {
    log(error.message)
    return 1
  }
}

function fileLog(home) {
  const file = home.log
  let writes = 0
  home.ensure()
  return line => {
    if (writes++ % 200 === 0) {
      try {
        if (statSync(file).size > LOG_LIMIT) renameSync(file, `${file}.1`)
      } catch {}
    }
    appendFileSync(file, `${new Date().toISOString()} ${line}\n`, { mode: 0o600 })
  }
}

async function service(home) {
  const log = fileLog(home)
  process.on('uncaughtException', error => {
    log(`The runner stopped on an error and will start again: ${error.stack || error.message}`)
    process.exit(1)
  })
  if (existsSync(home.disconnected)) { log(DISCONNECTED); return 0 }
  if (!home.readConfig()?.token) { log(`This computer is not connected to Legan. ${FRESH_COMMAND}`); return 0 }
  log(`Legan runner ${VERSION} starting.`)
  let updated = null
  const code = await start(home, log, (runner, config) => {
    if (installed(home)) updateWhenIdle(home, config, runner, log, version => { updated = version })
  })
  if (updated) return UPDATE_EXIT
  if (code !== 2) return code
  writeFileSync(home.disconnected, `${new Date().toISOString()}\n`, { mode: 0o600 })
  log(DISCONNECTED)
  return 0
}

function updateWhenIdle(home, config, runner, log, done) {
  let staged = null
  let told = false
  const check = async () => {
    if (staged) return
    try {
      const result = await stageUpdate({ home, origin: downloadsOf(home, config), version: VERSION })
      if (result.state === 'staged') {
        staged = result
        log(`Downloaded Legan runner ${result.version}. It takes over as soon as no work is running.`)
      } else if (result.state === 'needs-installer' && !told) {
        told = true
        log(`Legan runner ${result.version} is out and needs a newer runtime. To update, run the command from Legan (Settings, Computers) again.`)
      }
    } catch (error) {
      log(`Couldn't check for a runner update: ${error.message}`)
    }
  }
  const first = setTimeout(check, FIRST_UPDATE_CHECK_MS)
  const every = setInterval(check, UPDATE_EVERY_MS)
  let waitingFor = ''
  const idle = setInterval(() => {
    if (!staged) return
    const working = [...runner.runs.values()].filter(run => run.state !== 'settling').map(run => `${run.id} (${run.state})`).join(', ')
    if (working) {
      if (working !== waitingFor) log(`The update waits for ${working}.`)
      waitingFor = working
      return
    }
    for (const timer of [every, idle]) clearInterval(timer)
    clearTimeout(first)
    switchTo(home, staged.dir)
    log(`Switching to Legan runner ${staged.version}.`)
    done(staged.version)
    void runner.close()
  }, IDLE_CHECK_MS)
  for (const timer of [first, every, idle]) timer.unref()
}

async function background(home) {
  const log = fileLog(home)
  writeFileSync(home.background, String(process.pid), { mode: 0o600 })
  let child = null
  const quit = () => {
    child?.kill('SIGTERM')
    rmSync(home.background, { force: true })
    process.exit(0)
  }
  process.once('SIGTERM', quit)
  process.once('SIGINT', quit)
  for (;;) {
    child = spawn(process.execPath, [process.argv[1], 'service'], { stdio: 'ignore', env: process.env, windowsHide: true })
    const [code, signal] = await once(child, 'exit')
    child = null
    if (code === 0) break
    log(`The runner ended (${signal ?? `exit ${code}`}). Starting it again in ${RESTART_AFTER_MS / 1000} seconds.`)
    await sleep(RESTART_AFTER_MS)
  }
  rmSync(home.background, { force: true })
  return 0
}

const UNIX = process.platform !== 'win32'
const FIXES = {
  claude: {
    install: UNIX ? 'curl -fsSL https://claude.ai/install.sh | bash' : 'irm https://claude.ai/install.ps1 | iex',
    signIn: 'claude',
  },
  codex: { install: 'npm install -g @openai/codex', signIn: 'codex login' },
}

export function agentLines(agents) {
  const lines = ['claude', 'codex'].map(id => {
    const agent = agents.find(a => a.id === id)
    const name = id === 'claude' ? 'Claude Code' : 'Codex'
    if (!agent) return `${name}: not installed. To use it, install it with: ${FIXES[id].install}`
    if (agent.problem === 'signed_out') return `${name}: installed, but not signed in. To sign in, run: ${FIXES[id].signIn}`
    if (agent.problem === 'sandbox') return `${name}: installed, but its safety sandbox can't start on this computer, so Legan can't use it here.`
    return `${name}: ready (version ${agent.version}).`
  })
  if (!agents.some(a => !a.problem)) lines.push('Legan needs Claude Code or Codex ready on this computer to do work here.')
  return lines
}

async function status(home) {
  const config = linked(home, print)
  let code = 1
  if (config) {
    try {
      await createApi(config).me()
      print(`Connected to Legan as “${config.name}”.`)
      code = 0
    } catch (error) {
      if (error instanceof Revoked) print(`Disconnected: Legan no longer accepts this computer. ${FRESH_COMMAND}`)
      else if (error instanceof Unreachable) print(`Couldn't reach Legan just now (${error.message}). The runner keeps trying by itself.`)
      else print(`Couldn't check the connection: ${error.message}`)
      code = error instanceof Revoked ? 2 : 1
    }
  }
  for (const line of agentLines(await probeAgents(commands(), home.tasks))) print(line)
  for (const line of await sandboxLines()) print(line)
  return code
}

async function forget(home) {
  const config = home.readConfig()
  if (!config?.token) return 0
  try {
    await createApi(config).forget()
    print('Legan no longer lists this computer.')
  } catch (error) {
    if (!(error instanceof Revoked)) print(`Couldn't tell Legan to forget this computer (${error.message}). Remove it in Legan (Settings, Computers).`)
  }
  return 0
}

if (import.meta.main) process.exitCode = await main(process.argv.slice(2))
