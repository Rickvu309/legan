#!/usr/bin/env node
import { spawn } from 'node:child_process'
import { existsSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { once } from 'node:events'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { setTimeout as sleep } from 'node:timers/promises'
import { Refused, Revoked, Unreachable, createApi } from './api.mjs'
import { OWN_KEY, holdsAccountKey } from './account-keys.mjs'
import { account } from './accounts.mjs'
import { AGENTS, agentFolderProblem, computerName, personalGrants, probeAgents, runProblem, systemName, worksOn } from './agents.mjs'
import { OLDEST_GROK, grokChecking, grokSettled } from './grok-account.mjs'
import { grokWallLines } from './grok-wall.mjs'
import { legan } from './home.mjs'
import { hubCommand } from './hub-command.mjs'
import { hubLog } from './hub-log.mjs'
import { byCode } from './hub-guest.mjs'
import { hubUse } from './hub-join.mjs'
import { hubServiceOf, isStill, removeHub } from './hub-service.mjs'
import { hubStore } from './hub-store.mjs'
import { sourceCommand } from './own-sources.mjs'
import { proxyCommand } from './proxy.mjs'
import { proxySwitch } from './proxy-switch.mjs'
import { fileLog } from './log.mjs'
import { errorLine } from './redact.mjs'
import { pairing, unnamed } from './report.mjs'
import { dropCode, installLines, repo } from './repos.mjs'
import { leave, restarts, within } from './restart.mjs'
import { leganHere, linkCommand, usage } from './command.mjs'
import { renewLauncher } from './launcher.mjs'
import { createRunner, KNOWN_EVERYWHERE } from './runner.mjs'
import { codexLines, sandboxLines } from './sandbox.mjs'
import { UPDATE_EXIT, createUpdater, goBack, installed, linkKeeper } from './update.mjs'
import { formatAgentEntry, formatConnected, formatSection, formatStatusHeader } from './format.mjs'
import pkg from './package.json' with { type: 'json' }

export const VERSION = pkg.version
const RESTART_AFTER_MS = 5000
const TAKE_NEWER_MS = 2 * 60 * 1000
const REFUSED_MS = 60_000
const FRESH_COMMAND = 'Copy a fresh command from Legan (Router) and run it again.'
const DISCONNECTED = 'This computer was disconnected in Legan, so the runner has stopped and will not start again by itself. To connect it again, copy a fresh command from Legan (Router) and run it.'

const USAGE = `Usage:
  legan pair [code] --server <url> [--name <name>]   the code may also come in LEGAN_CODE
  legan start                                        take work until Ctrl-C
  legan status                                       what is connected and usable here
  legan repo add|remove|list                         the repositories Legan may build in
  legan account list | login | disconnect            the Claude Code and Codex sign-ins here
  legan proxy on|off|status                          let your other computers use the accounts here and get the code of builds
  legan hub on|off|status|add|list|allow|invite      let your other computers, or a teammate, use the keys and local models here
  legan hub join|leave                               use the hub of a teammate, or stop using it
  legan version`

const ASKED = new Set(['repo', 'account', 'source', 'proxy', 'hub', 'status', 'link'])
const print = line => console.log(line)
const commands = () => ({ claude: process.env.LEGAN_CLAUDE || 'claude', codex: process.env.LEGAN_CODEX || 'codex', grok: process.env.LEGAN_GROK || 'grok', gh: process.env.LEGAN_GH || 'gh' })

export async function main(argv, home = legan()) {
  if (process.env.LEGAN_HOME && ASKED.has(argv[0]) && !process.env.LEGAN_SETUP) linkCommand(home.home)
  if (argv[0] === 'repo') return repo(home, argv.slice(1), print)
  if (argv[0] === 'hub') return hubCommand(home, argv.slice(1), print, { claude: commands().claude, ...(['service', 'background'].includes(argv[1]) && { log: logOfHub(home) }) })
  if (argv[0] === 'source') return sourceCommand(home, argv.slice(1), { print })
  const { positionals: [command, ...rest], values } = parseArgs({
    args: argv, allowPositionals: true, options: { server: { type: 'string' }, name: { type: 'string' } },
  })
  if (command === 'pair') return pair(home, rest[0] ?? process.env.LEGAN_CODE, values)
  if (command === 'start') return start(home, line => print(`${new Date().toISOString().slice(11, 19)} ${line}`))
  if (command === 'service') return service(home)
  if (command === 'background') return background(home)
  if (command === 'status') return status(home)
  if (command === 'forget') return forget(home)
  if (command === 'account') return account(home, rest, { commands: commands(), print })
  if (command === 'proxy') return proxyCommand(home, rest, print)
  if (command === 'link') { print(leganHere()); return 0 }
  if (command === 'drop-code') { await dropCode(home); return 0 }
  if (command === 'uninstaller') { process.stdout.write((await import('./uninstaller.mjs')).uninstaller); return 0 }
  if (command === 'version') { print(VERSION); return 0 }
  print(usage(USAGE))
  return 64
}

async function pair(home, code, { server, name }) {
  if (!code?.trim() || !server) { print(usage(USAGE)); return 64 }
  try {
    const api = createApi({ server })
    const previous = home.readConfig()
    const previousToken = previous?.token && previous.server === api.origin ? previous.token : undefined
    const said = pairing({ name: name || await computerName(), os: await systemName() }, home.secrets(), unnamed(line => runnerLog(home)(line)))
    name = said.name
    const { token, machineId, sameAccount } = await api.pair({ code: code.trim().toUpperCase(), ...said, previousToken })
    const gone = previousToken && sameAccount === false
    let cleared = null
    try {
      if (sameAccount !== true) cleared = await unlessEnded(signal => startEmpty(home, signal))
    } catch (error) {
      if (error instanceof Ended) return await stopped(api.origin, token, stillHere(true, gone))
      print(`This computer is not connected to the new account, because Legan couldn’t clear what it had before.${stillHere(error.kept, gone)} ${error.kept ?? error.message}\nAfter that, copy a fresh command from Legan (Router) and run it.`)
      if (!await takenBack(api.origin, token)) print(STILL_LISTED)
      return 1
    }
    home.writeConfig({ server: api.origin, machineId, name, token })
    rmSync(home.disconnected, { force: true })
    for (const line of formatConnected({ version: VERSION, name, server: api.origin, keyPath: join(home.home, 'runner.json'), gone })) print(line)
    if (cleared) print(`    ${cleared}`)
    if (previous?.token && !previousToken) await retire(previous)
    return 0
  } catch (error) {
    if (error instanceof Refused && error.code === 'pairing_code_invalid') print(`This command has expired or was used already. ${FRESH_COMMAND}`)
    else if (error instanceof Refused) print(`Couldn't connect this computer: ${error.message}`)
    else print(`Couldn't connect this computer: ${error.message}${error instanceof Unreachable ? ' Check the internet connection, then run the command again.' : ''}`)
    return 1
  }
}

function stillHere(kept, gone) {
  const lost = gone ? 'the Legan account it was connected to before no longer lists it.' : ''
  if (kept) return ` Everything is still on this computer${lost ? `, but ${lost}` : '.'}`
  return lost && ` ${lost[0].toUpperCase()}${lost.slice(1)}`
}

const STILL_LISTED = 'Legan may already list this computer in the new account. Remove it there (Router).'
const ENDINGS = ['SIGINT', 'SIGTERM', 'SIGHUP']
const GIVE_BACK_MS = 10_000

class Ended extends Error {}

async function unlessEnded(work) {
  const ending = new AbortController()
  const ended = Promise.withResolvers()
  const end = () => {
    ending.abort(new Ended())
    ended.reject(ending.signal.reason)
  }
  for (const name of ENDINGS) process.on(name, end)
  try {
    return await Promise.race([work(ending.signal), ended.promise])
  } finally {
    if (!ending.signal.aborted) for (const name of ENDINGS) process.off(name, end)
  }
}

async function takenBack(server, token) {
  const goOn = () => {}
  for (const name of ENDINGS) process.on(name, goOn)
  try {
    return await createApi({ server, token }).forget({ timeout: GIVE_BACK_MS }).then(() => true, () => false)
  } finally {
    for (const name of ENDINGS) process.off(name, goOn)
  }
}

async function stopped(server, token, kept) {
  const left = await takenBack(server, token) ? '' : `\n${STILL_LISTED}`
  print(`Stopped. This computer is not connected to the new account.${kept} A hub on it may have stopped. To connect this computer, copy a fresh command from Legan (Router) and run it.${left}`)
  process.exit(1)
}

async function startEmpty(home, signal) {
  const sharing = proxySwitch(home)
  const store = hubStore(home)
  const hub = store.exists()
  const sources = hasSources(home)
  const gone = [
    hub && ['deleted the hub on this computer, with every account and key in it, the list of its computers and its token counts', `${leganHere()} hub on`],
    existsSync(join(home.home, 'hub-use.json')) && ['deleted the key it used another hub with', byCode(hubUse(home).read()) ? `${leganHere()} hub join` : '“Use the hub” in Legan (Router)'],
    hasRepos(home) && ['removed the repositories it may build in, with their checks', `${leganHere()} repo add`],
    sources && ['removed its AI addresses, with their keys', `${leganHere()} source add`],
    sharing.on() && ['turned off the sharing of its AI accounts', `${leganHere()} proxy on`],
  ].filter(Boolean)
  await hubServiceOf(home, store).canTurnOff()
  if (await isStill(store.live() ?? undefined)) print('The hub on this computer is stopping. Open answers have up to 30 seconds to finish.')
  await removeHub(home, { signal })
  if (hasRepos(home)) await dropCode(home).catch(() => {})
  rmSync(home.repos, { force: true })
  rmSync(home.sourceList, { force: true })
  if (sharing.on()) sharing.turn(false)
  if (!gone.length) return null
  const [done, again] = [0, 1].map(part => gone.map(one => one[part]))
  return `Legan can’t be sure that this is the account this computer had before, so it starts empty. Legan ${inWords(done, ', and ')}. To set ${gone.length > 1 ? 'them' : 'it'} up again, use ${inWords(again, ' and ')}.${hub || sources ? ' The keys that Legan deleted still work at their providers until you end them there.' : ''}`
}

const inWords = (parts, last) => [parts.slice(0, -1).join(', '), parts.at(-1)].filter(Boolean).join(last)

function hasRepos(home) {
  try {
    return home.readRepos().length > 0
  } catch {
    return true
  }
}

function hasSources(home) {
  try {
    return Object.keys(home.readSources()).length > 0
  } catch {
    return true
  }
}

async function retire(previous) {
  try {
    await createApi(previous).forget()
  } catch (error) {
    if (!(error instanceof Revoked)) print(`This computer may still be listed twice, because its earlier connection couldn't be removed (${error.message}). Remove the old one in Legan (Router).`)
  }
}

function linked(home, say) {
  const config = home.readConfig()
  if (config?.token && config.server) return config
  say(`This computer is not connected to Legan yet. ${FRESH_COMMAND}`)
  return null
}

async function start(home, log) {
  const config = linked(home, log)
  if (!config) return 1
  try {
    return await work(home, config, log) === 'revoked' ? 2 : 0
  } catch (error) {
    log(error.message)
    return 1
  }
}

export const waitsForGrok = runner => ({ close: () => runner.close(), busy: () => [...runner.busy(), ...(grokChecking() ? ['the check of the Grok Build sign-in'] : [])] })

async function work(home, config, log, held = {}) {
  const { updater } = held
  const runner = held.runner = createRunner({ home, api: createApi({ ...config, log }), commands: commands(), version: VERSION, notTaken: restarts(home, VERSION).notTaken, log, onNewest: updater?.hear })
  updater?.watch(waitsForGrok(runner))
  let quitting = null
  const quit = () => {
    log('Stopping. Runs cut off now are reported as failed when the runner starts again.')
    quitting = Promise.all([runner.close().catch(() => {}), grokSettled()]).then(() => process.exit(130))
  }
  process.once('SIGINT', quit)
  process.once('SIGTERM', quit)
  const reason = await runner.run()
  await quitting
  return reason
}

function logOfHub(home) {
  home.ensure()
  return hubLog(home)
}

function runnerLog(home) {
  home.ensure()
  return fileLog(home.log)
}

async function service(home) {
  const log = runnerLog(home)
  const broken = Promise.withResolvers()
  const held = {}
  let ending = false
  const tell = error => log(`The runner stopped on an error and will start again: ${errorLine(error, { secrets: [held.token, ...home.secrets(), ...held.runner?.secrets ?? []], home: home.home })}`)
  process.stderr.on('error', () => {})
  process.on('uncaughtException', error => {
    if (ending) tell(error)
    else broken.reject(error)
  })
  try {
    return await Promise.race([broken.promise, serve(home, log, held)])
  } catch (error) {
    ending = true
    tell(error)
    return comeBack(home, log, held)
  }
}

async function serve(home, log, held) {
  if (existsSync(home.disconnected)) { log(DISCONNECTED); return 0 }
  const config = home.readConfig()
  if (!config && !existsSync(join(home.home, 'runner.json'))) { log(`This computer is not connected to Legan. ${FRESH_COMMAND}`); return 0 }
  if (!config?.token || !config.server) throw new Error('runner.json has no key for this computer in it.')
  log(`Legan runner ${VERSION} starting.`)
  held.token = config.token
  if (installed(home)) {
    held.updater = createUpdater({ home, config, version: VERSION, log })
    if (UNIX) void renewLauncher(home, log)
  }
  const working = work(home, config, log, held)
  if (held.runner) restarts(home, VERSION).forgetOnce(held.runner)
  const reason = await working
  await Promise.all([leave(held.runner), grokSettled()])
  if (held.updater?.switched()) return UPDATE_EXIT
  if (reason !== 'revoked') return 0
  writeFileSync(home.disconnected, `${new Date().toISOString()}\n`, { mode: 0o600 })
  log(DISCONNECTED)
  return 0
}

function takesLock(home) {
  try {
    return !home.lock()
  } catch {
    return false
  }
}

async function comeBack(home, log, { runner, updater }) {
  updater?.stop()
  await Promise.all([leave(runner), grokSettled()])
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => process.exit(130))
  if (!takesLock(home)) {
    log(`It waits ${REFUSED_MS / 1000} seconds before it starts again.`)
    await sleep(REFUSED_MS)
    return 1
  }
  const { count, waitMs, back } = restarts(home, VERSION).failed()
  if (back && installed(home) && goBack({ home, version: VERSION, to: back, log })) {
    home.unlock()
    return UPDATE_EXIT
  }
  if (waitMs) log(`It stopped ${count} times without working well in between, so it waits ${waitMs / 1000} seconds before it starts again.`)
  const waited = sleep(waitMs)
  if (count > 1 && updater) {
    const taking = updater.takeNow().catch(error => log(`Couldn't switch to the newer version: ${errorLine(error, { secrets: home.secrets(), home: home.home })}`))
    if (await within(taking, Math.max(waitMs, TAKE_NEWER_MS))) {
      home.unlock()
      return UPDATE_EXIT
    }
  }
  home.unlock()
  await waited
  return 1
}

async function background(home) {
  const log = runnerLog(home)
  try {
    writeFileSync(home.background, String(process.pid), { mode: 0o600 })
  } catch (error) {
    log(`Couldn't save the number of this process: ${errorLine(error, { secrets: home.secrets(), home: home.home })}`)
  }
  let child = null
  const quit = () => {
    child?.kill('SIGTERM')
    rmSync(home.background, { force: true })
    process.exit(0)
  }
  process.once('SIGTERM', quit)
  process.once('SIGINT', quit)
  const keepLink = linkKeeper(home, log)
  for (;;) {
    keepLink()
    child = spawn(process.execPath, [process.argv[1], 'service'], { stdio: 'ignore', env: process.env, windowsHide: true })
    const [code, signal] = await once(child, 'exit').catch(error => [error.code])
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
  grok: { signIn: 'grok login' },
}

const outdatedCodex = ({ id, version }) => id === 'codex' ? runProblem({ agent: id, version }) : null

const EITHER = new Intl.ListFormat('en-GB', { type: 'disjunction' })

export function agentLines(agents, programs = commands(), system = process.platform) {
  const lines = ['claude', 'codex', ...(agents.some(({ id }) => id === 'grok') ? ['grok'] : [])].flatMap(id => {
    const agent = agents.find(a => a.id === id)
    const { name } = AGENTS[id]
    if (!agent) return formatAgentEntry({ mark: '✕', tone: 'err', name, status: 'Not installed', detail: '→', command: FIXES[id].install })
    if (agent.problem?.endsWith('_folder')) return formatAgentEntry({ mark: '○', tone: 'warn', name, status: 'Wrong folder', note: agentFolderProblem(id, programs[id])?.error ?? '' })
    if (agent.problem === 'outdated') return formatAgentEntry({ mark: '○', tone: 'warn', name, status: 'Update needed', detail: `v${agent.version}, update to ${OLDEST_GROK}+` })
    if (agent.problem === 'signed_out') return formatAgentEntry({ mark: '○', tone: 'warn', name, status: 'Not signed in', detail: '→ run:', command: FIXES[id].signIn })
    if (agent.noSandbox && outdatedCodex(agent)) return formatAgentEntry({ mark: '○', tone: 'warn', name, status: 'Update needed', note: outdatedCodex(agent) })
    if (agent.problem === 'sandbox') return formatAgentEntry({ mark: '✕', tone: 'err', name, status: 'Can’t start', note: 'Its safety sandbox can’t start on this computer, so Legan can’t use it here.' })
    if (agent.problem === 'not_on_mac') return formatAgentEntry({ mark: '–', tone: 'muted', name, status: 'Linux only', detail: 'installed' })
    if (agent.settings) return formatAgentEntry({ mark: '○', tone: 'warn', name, status: 'Ready to build', detail: `v${agent.version}`, note: `Legan doesn't start chats or documents with it, because its own settings add the folder ${personalGrants().unheld}. Remove that from ~/.claude/settings.json, then run this again.` })
    if (agent.unsure) return formatAgentEntry({ mark: '○', tone: 'warn', name, status: 'Not checked', detail: `v${agent.version}`, note: 'Legan couldn’t check its sign-in.' })
    return formatAgentEntry({ mark: '✓', tone: 'ok', name, status: 'Ready', detail: `v${agent.version}` })
  })
  if (!agents.some(({ id }) => worksOn(id, system))) lines.push(`    Legan needs ${EITHER.format(KNOWN_EVERYWHERE.filter(id => worksOn(id, system)).map(id => AGENTS[id].name))} on this computer to do work here.`)
  return lines
}

async function status(home) {
  const config = linked(home, print)
  const paired = process.env.LEGAN_PAIRED === '1'
  let code = 1
  if (config) {
    try {
      await createApi(config).me()
      if (!paired) for (const line of formatStatusHeader({ name: config.name })) print(line)
      code = 0
    } catch (error) {
      if (error instanceof Revoked) print(`Disconnected: Legan no longer accepts this computer. ${FRESH_COMMAND}`)
      else if (error instanceof Unreachable) print(`Couldn't reach Legan just now (${error.message}). The runner keeps trying by itself.`)
      else print(`Couldn't check the connection: ${error.message}`)
      code = error instanceof Revoked ? 2 : 1
    }
  }
  const agents = await probeAgents(commands(), home.tasks, { whole: true })
  for (const line of formatSection('Agents')) print(line)
  for (const line of agentLines(agents)) print(line)
  const repos = home.readRepos()
  const stopped = agents.some(agent => agent.noSandbox && !outdatedCodex(agent))
  const forCodex = stopped ? await codexLines({ builds: !!repos.length }) : []
  const noWall = agents.some(({ id, problem }) => id === 'grok' && problem === 'sandbox')
  const general = repos.length || noWall ? await sandboxLines() : []
  const forGrok = noWall && !general.length ? await grokWallLines() : []
  for (const line of [...general, ...forGrok, ...forCodex, ...(repos.length || noWall ? installLines(repos) : [])]) print(line)
  return code
}

async function forget(home) {
  try {
    if (await removeHub(home)) print('The hub on this computer is gone, with every account and key in it.')
  } catch (error) {
    print(error.message)
    return 1
  }
  const config = home.readConfig()
  if (config?.token) try {
    await createApi(config).forget()
    print('Legan no longer lists this computer.')
  } catch (error) {
    if (!(error instanceof Revoked)) print(`Couldn't tell Legan to forget this computer (${error.message}). Remove it in Legan (Router).`)
  }
  const left = existsSync(home.home) ? readdirSync(home.home).filter(name => (name !== OWN_KEY && holdsAccountKey(name)) || /^hub-use\.json\.\d+\.tmp$/.test(name)) : []
  for (const name of left) try { rmSync(join(home.home, name)) } catch (error) { print(`Couldn't remove ${name} (${error.code}). Delete it yourself: ${join(home.home, name)}`) }
  return 0
}

if (import.meta.main) {
  const running = main(process.argv.slice(2))
  if (process.argv[2] === 'service') process.exit(await running.catch(error => { process.stderr.write(`${errorLine(error, { secrets: legan().secrets() })}\n`); return 1 }))
  process.exitCode = await running
}
