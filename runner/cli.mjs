#!/usr/bin/env node
// The Legan runner: runs work from Legan with Claude Code or Codex on this computer.
//   node runner pair <code> --server <url> [--name <name>]   link this computer with a pairing code from Legan
//   node runner start                                         poll for work and run it, until Ctrl-C
//   node runner status                                        which agents are usable and whether the link works
// LEGAN_HOME moves ~/.legan, which holds the device token, the run state and the task folders.
import { hostname } from 'node:os'
import { parseArgs } from 'node:util'
import { Refused, Revoked, Unreachable, createApi } from './api.mjs'
import { probeAgents, systemName } from './agents.mjs'
import { legan } from './home.mjs'
import { createRunner } from './runner.mjs'

const USAGE = `Usage:
  node runner pair <code> --server <url> [--name <name>]
  node runner start
  node runner status`

const say = line => console.log(line)
const commands = () => ({ claude: process.env.LEGAN_CLAUDE || 'claude', codex: process.env.LEGAN_CODEX || 'codex' })

export async function main(argv, home = legan()) {
  const { positionals: [command, ...rest], values } = parseArgs({
    args: argv, allowPositionals: true, options: { server: { type: 'string' }, name: { type: 'string' } },
  })
  if (command === 'pair') return pair(home, rest[0], values)
  if (command === 'start') return start(home)
  if (command === 'status') return status(home)
  say(USAGE)
  return 64
}

async function pair(home, code, { server, name = hostname() }) {
  if (!code || !server) { say(USAGE); return 64 }
  const api = createApi({ server })
  try {
    const { token, machineId } = await api.pair({ code: code.trim().toUpperCase(), name, os: await systemName() })
    if (typeof token !== 'string' || !token) throw new Error('The server answered without a device token.')
    home.writeConfig({ server: api.origin, machineId, name, token })
    say(`Linked this computer to ${api.origin} as “${name}”. The device token is saved in ${home.home}/runner.json, readable only by you.`)
    say('Start taking work with: node runner start')
    return 0
  } catch (error) {
    if (error instanceof Refused) say(`Couldn't link this computer: ${error.message} Get a new code in Legan and try again.`)
    else say(`Couldn't link this computer: ${error.message}`)
    return 1
  }
}

function linked(home) {
  const config = home.readConfig()
  if (config?.token && config.server) return config
  say(`This computer is not linked to Legan yet. Run: node runner pair <code> --server <url>`)
  return null
}

async function start(home) {
  const config = linked(home)
  if (!config) return 1
  const runner = createRunner({ home, api: createApi(config), commands: commands(), log: line => say(`${new Date().toISOString().slice(11, 19)} ${line}`) })
  const quit = () => { say('Stopping. Runs cut off now are reported as failed when the runner starts again.'); runner.close().then(() => process.exit(130)) }
  process.once('SIGINT', quit)
  process.once('SIGTERM', quit)
  try {
    const reason = await runner.run()
    return reason === 'revoked' ? 2 : 0
  } catch (error) {
    say(error.message)
    return 1
  }
}

async function status(home) {
  const agents = await probeAgents(commands(), home.tasks)
  for (const id of ['claude', 'codex']) {
    const agent = agents.find(a => a.id === id)
    const name = id === 'claude' ? 'Claude Code' : 'Codex'
    if (!agent) say(`${name}: not installed`)
    else if (agent.problem === 'sandbox') say(`${name} ${agent.version}: installed, but its sandbox can't start, so it can't write files`)
    else say(`${name} ${agent.version}: usable`)
  }
  const config = linked(home)
  if (!config) return 1
  try {
    await createApi(config).me()
    say(`Link: works. This computer is “${config.name}” on ${config.server}.`)
    return 0
  } catch (error) {
    if (error instanceof Revoked) say(`Link: revoked. ${config.server} no longer accepts this computer. Pair it again with a new code.`)
    else if (error instanceof Unreachable) say(`Link: unknown. ${error.message}`)
    else say(`Link: unknown. ${error.message}`)
    return error instanceof Revoked ? 2 : 1
  }
}

if (import.meta.main) process.exitCode = await main(process.argv.slice(2))
