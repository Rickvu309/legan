import { randomInt, randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { connect, createServer } from 'node:net'
import { basename, dirname, join } from 'node:path'
import { createInterface } from 'node:readline'
import { Writable } from 'node:stream'
import { setTimeout as sleep } from 'node:timers/promises'
import { Revoked, Unreachable, createApi } from './api.mjs'
import { leganHere, usage } from './command.mjs'
import { alive } from './home.mjs'
import { FORMS, hiddenBy, named, newAccount, readAddress, readForm, readKey, readLabel, readModels, readNamedModels, switched, without } from './hub-accounts.mjs'
import { newKey } from './hub-callers.mjs'
import { createHub } from './hub-listen.mjs'
import { hubRun } from './hub-run.mjs'
import { endLeft, foundAgain, hubLoop, hubServiceOf, isStill, recordOf } from './hub-service.mjs'
import { hubStore } from './hub-store.mjs'
import { real } from './reach.mjs'
import { splitAddress, tailnetOf, withPort } from './tailscale.mjs'
import { UPDATE_EXIT } from './update.mjs'

export const GUIDE = 'https://docs.legan.app/your-computer/hub'
const FINISH_MS = 30_000
const START_MS = 15_000
const AGAIN_MS = 5000
const LOOK_MS = 500
const PATIENCE_MS = 6 * 60 * 60 * 1000
const MOST_MARKS = 500
const USAGE = `Usage:
  legan hub on|off|status                 let your other computers use the AI accounts on this one
  legan hub add key|local                 add an API key, or a model that runs on your network
  legan hub list                          the accounts and the computers of this hub
  legan hub switch <account> on|off       stop or start using an account
  legan hub remove <account>              delete an account and its key from this computer
  legan hub allow <computer>              make a key for one of your own computers
  legan hub forget <computer>             end the key of a computer
  legan hub run claude [arguments]        start Claude Code with the accounts of the hub this computer uses`

const REFUSED = {
  other_device: 'its key came from another device',
  other_user: 'its key came from another person’s device',
  tagged: 'the device has a tag in Tailscale',
  subnet_router: 'the device passes on another network',
  not_its_address: 'the call came from an address that is not its own',
  unknown_device: 'Tailscale did not know the device',
  forwarded: 'the request came through another program',
  browser: 'the request came from a web page',
  busy: 'it had too many requests open at once',
}

class Stopped extends Error {}

export function createAsk(input = process.stdin, output = process.stdout) {
  const terminal = !!input.isTTY
  let hidden = false
  let closed = false
  const screen = new Writable({ write: (chunk, _, done) => { if (!hidden) output.write(chunk); done() } })
  const lines = createInterface({ input, output: screen, terminal, historySize: 0 })
  const ahead = []
  let answer = null
  let dropped = false
  lines.on('line', text => {
    hidden = terminal
    if (answer) {
      answer(text)
      answer = null
    } else if (terminal) dropped ||= text !== ''
    else ahead.push(text)
  })
  lines.once('close', () => {
    closed = true
    answer?.(null)
  })
  async function once(question, secret) {
    if (closed) output.write(`${question} `)
    else {
      if (terminal) {
        if (dropped || lines.line) output.write('Only the first line was used. Type or paste one answer at a time.\n')
        dropped = false
        lines.line = ''
        lines.cursor = 0
      }
      hidden = false
      lines.setPrompt(`${question} `)
      lines.prompt()
    }
    hidden = secret
    const text = ahead.length || closed ? ahead.shift() ?? null : await new Promise(ok => { answer = ok })
    if (secret || !terminal) output.write('\n')
    if (text === null) throw new Stopped('Nothing was changed.')
    return text
  }
  return {
    async ask(question, read, { secret = false } = {}) {
      for (;;) {
        const text = await once(question, secret)
        try {
          return read(text)
        } catch (error) {
          if (!terminal) throw error
          output.write(`${error.message}\n`)
        }
      }
    },
    close: () => lines.close(),
  }
}

const reaches = address => new Promise(ok => {
  const at = splitAddress(address)
  if (!at) return ok(false)
  const socket = connect(at)
  const say = answer => { socket.destroy(); ok(answer) }
  socket.setTimeout(2000, () => say(false))
  socket.once('connect', () => say(true))
  socket.once('error', () => say(false))
})

const living = store => foundAgain(store.live() ?? undefined)

async function running(store) {
  const live = await living(store)
  return live?.address && await reaches(live.address) ? live : null
}

async function freePort(host) {
  for (let tries = 0; tries < 20; tries++) {
    const port = randomInt(20_000, 32_000)
    const free = await new Promise(ok => {
      const probe = createServer()
      probe.once('error', () => ok(false))
      probe.listen({ host, port }, () => probe.close(() => ok(true)))
    })
    if (free) return port
  }
  throw new Error('This computer has no free port for the hub.')
}

function newVersion(home, own) {
  const current = real(join(home.home, 'runner', 'current'))
  return current && current !== own && dirname(current) === dirname(own) && existsSync(join(current, 'cli.mjs')) ? basename(current) : null
}

export async function hubService({ home, store, network, log, finishMs = FINISH_MS, lookMs = LOOK_MS, patienceMs = PATIENCE_MS, endMs, killMs, own = real(import.meta.dirname), myRecord = () => recordOf(process.pid) }) {
  const settings = store.settings()
  if (!settings.on) { log('The hub is off.'); return 0 }
  const hub = createHub({ home, network, log })
  const ending = new AbortController()
  const end = () => ending.abort()
  process.on('SIGTERM', end)
  process.on('SIGINT', end)
  const fail = error => {
    log(`The hub stopped on an error: ${error.code ?? error.name}.`)
    process.exit(1)
  }
  process.once('uncaughtException', fail)
  const wanted = () => {
    try {
      const { on, port } = store.settings()
      return on && port === settings.port
    } catch {
      return true
    }
  }
  const another = async () => {
    const live = store.live()
    return !!live && live.pid !== process.pid && await isStill(live)
  }
  let waitingSince = null
  const mayMove = () => {
    const version = newVersion(home, own)
    if (!version) return false
    if (!waitingSince && hub.open()) log(`Legan runner ${version} is here. The hub moves to it when no answer is open.`)
    waitingSince ??= performance.now()
    if (hub.open() && performance.now() - waitingSince < patienceMs) return false
    log(`The hub moves to Legan runner ${version}.`)
    return true
  }
  let moving = false
  try {
    const record = await myRecord().catch(() => null)
    if (!record) {
      log('This computer doesn’t say when this hub started, so a later one couldn’t recognise it. This one doesn’t start.')
      return 1
    }
    const me = { ...record, address: null }
    const left = store.leftBehind()
    store.setLive({ ...me, before: left.filter(({ pid }) => alive(pid)) })
    const stuck = await endLeft(left, endMs, killMs)
    if (stuck) {
      if (!await another()) store.setLive({ ...stuck, address: null, stuck: true, before: left.filter(({ pid }) => pid !== stuck.pid && alive(pid)) })
      log(`An earlier hub can’t be ended (process ${stuck.pid}), so this one doesn’t start.`)
      return 1
    }
    if (!ending.signal.aborted && wanted() && !await another()) await hub.start()
    while (!ending.signal.aborted && wanted() && !(moving = mayMove()) && !await another()) await sleep(lookMs, null, { signal: ending.signal }).catch(() => {})
    log('The hub takes no new requests and finishes the open ones.')
  } finally {
    await hub.close({ waitMs: finishMs })
    process.off('SIGTERM', end)
    process.off('SIGINT', end)
    process.off('uncaughtException', fail)
  }
  log('The hub has stopped.')
  return moving && !ending.signal.aborted && wanted() ? UPDATE_EXIT : 0
}

export async function hubCommand(home, argv, print, options = {}) {
  const { platform = process.platform, input, output, log = print, startMs = START_MS, finishMs = FINISH_MS, againMs = AGAIN_MS, myRecord = () => recordOf(process.pid) } = options
  const [action, ...rest] = argv
  const command = line => `${leganHere()} hub ${line}`
  const config = home.readConfig()
  const network = options.network ?? tailnetOf(config?.server ?? 'https://legan.app')
  if (action === 'run' && ['claude', 'codex'].includes(rest[0])) return hubRun(home, rest, print, { network, program: options.claude ?? 'claude', guide: GUIDE, command, platform })
  if (platform === 'win32') {
    print('This Windows computer can use a hub, but it can’t be one. Turn on the hub on a computer with macOS or Linux.')
    return 1
  }
  const store = hubStore(home)
  const service = options.service ?? hubServiceOf(home, store)
  const no = line => { print(line); return 1 }
  const joined = () => {
    const gone = store.forgotten()
    return store.joined().filter(({ id }) => !gone.includes(id))
  }
  const everyone = () => [...store.callers(), ...joined()]

  async function listens() {
    for (const limit = performance.now() + startMs; performance.now() < limit; await sleep(100)) {
      const live = await running(store)
      if (live) return live
    }
    print(await waits())
    return null
  }

  async function waits() {
    const live = await living(store)
    const earlier = (await Promise.all([live?.stuck && live, ...(live?.before ?? [])].map(one => one && foundAgain(one)))).filter(Boolean)
    const stuck = earlier.find(one => one.stuck)
    if (stuck) return `The hub is turned on, but it can’t start, because an earlier one can’t be ended (process ${stuck.pid}). Restart this computer, then run: ${command('on')}`
    if (earlier.length) return `The hub is turned on, and starts by itself when the one before it has ended (process ${earlier[0].pid}). That one may still finish its open answers.`
    const own = await network.address()
    if (!own) return 'The hub is turned on, and waits for Tailscale, which isn’t running or signed in on this computer. Start Tailscale, and the hub goes on by itself.'
    const { port } = store.settings()
    if (port && !await running(store) && await reaches(withPort(own, port))) return `The hub is turned on, and waits for port ${port}, which another program uses on this computer. When that program ends, the hub goes on by itself.`
    return `The hub is turned on, but it isn’t listening yet. The reason is in ${join(home.home, 'hub.log')}. Check it again with: ${command('status')}`
  }

  async function look() {
    const { on: wanted, port } = store.settings()
    if (!wanted || !port) return { runs: false }
    for (const end = performance.now() + againMs; ; await sleep(againMs / 20)) {
      const live = await living(store)
      if (!live) return { runs: false, why: 'The hub is turned on, but it isn’t running. Legan starts it again.' }
      if (!live.address || await reaches(live.address)) return { runs: true }
      if (performance.now() >= end) return { runs: false, why: 'The hub is running, but it doesn’t answer. Legan starts it again.' }
    }
  }

  async function serves() {
    if (await service.current()) return true
    await sleep(againMs / 5)
    return service.current()
  }

  async function on() {
    const { runs, why } = await look()
    if (runs) {
      if (!await serves()) {
        print('The background service of the hub has stopped or changed. Legan starts it again.')
        await service.start()
      }
      if (!await network.address()) return no(await waits())
      const live = await listens()
      if (!live) return 1
      print(`The hub is already on, at http://${live.address}. ${await service.lasts()}`)
      return 0
    }
    if (!config?.token) return no('This computer is not connected to Legan yet, so it can’t be a hub. Copy a command from Legan (Router) and run it, then turn on the hub.')
    let answer
    try {
      answer = await (options.api ?? createApi(config)).me()
    } catch (error) {
      if (error instanceof Revoked) return no('Legan no longer accepts this computer, so the hub stays off. Copy a fresh command from Legan (Router) and run it, then turn on the hub.')
      if (error instanceof Unreachable) return no('Couldn’t reach Legan to check that this workspace may have a hub, so the hub stays off. Check the internet connection, then try again.')
      return no(`Legan refused to turn on the hub: ${error.message}`)
    }
    if (answer?.hub !== true) return no('A hub is not open for this workspace yet.')
    const own = await network.address()
    if (!own) return no('A hub needs Tailscale, and Tailscale isn’t running or signed in on this computer. Start it, then turn on the hub.')
    if (!await myRecord().catch(() => null)) return no(`This computer doesn’t say when a program on it started, so Legan couldn’t tell this hub from a later one. Nothing was changed. Restart this computer, then run: ${command('on')}`)
    await service.canTurnOn()
    const free = store.settings().port ?? await freePort(own)
    store.saveSettings({ on: true, port: store.settings().port ?? free })
    if (why) print(why)
    await service.start()
    const live = await listens()
    if (!live) return 1
    print(`The hub is on, at http://${live.address}. Only computers that you allow can use it, over Tailscale.`)
    print(await service.lasts())
    if (!store.accounts().length) print(`It has no accounts yet. Add one with ${command('add key')} or ${command('add local')}.`)
    if (!everyone().length) print(`Let a computer use it with: ${command('allow <computer>')}`)
    return 0
  }

  async function off() {
    await service.canTurnOff()
    const live = await living(store)
    store.saveSettings({ ...store.settings(), on: false })
    const gone = async () => !await isStill(live)
    if (live) {
      const from = performance.now()
      for (let told = false; !await gone() && performance.now() - from < finishMs + 5000; await sleep(100)) {
        if (told || performance.now() - from < 2000) continue
        print(`Open answers have up to ${finishMs / 1000} seconds to finish.`)
        told = true
      }
    }
    await service.remove()
    if (live && !await gone()) {
      return no(`The hub takes no new requests, but it has not stopped yet. Check it with: ${command('status')}`)
    }
    print('The hub is off. No computer can use the accounts on it until you turn it on again.')
    return 0
  }

  async function status() {
    const held = await living(store)
    const { on: wanted } = store.settings()
    if (!wanted) {
      print(held ? 'The hub is turning off.' : `The hub is off. Turn it on with: ${command('on')}`)
      return 0
    }
    const live = await running(store)
    if (live) { print(`The hub is on, at http://${live.address}. ${await service.lasts()}`); return 0 }
    if (held) return no(await waits())
    return no(await network.address()
      ? `The hub is turned on, but it isn’t running. Start it with: ${command('on')}`
      : 'The hub is turned on, but Tailscale isn’t running or signed in on this computer. Start Tailscale first.')
  }

  async function add(kind) {
    const questions = createAsk(input, output)
    try {
      const accounts = store.accounts()
      const label = await questions.ask('Name for this account:', text => readLabel(text, accounts))
      print('Which requests does it answer?')
      for (const [index, { words, program }] of Object.values(FORMS).entries()) print(`  ${index + 1}  ${words}, which ${program} uses`)
      const form = await questions.ask('1 or 2:', readForm)
      const usual = kind === 'key' ? FORMS[form].address : null
      const hub = { port: store.settings().port, own: host => network.allowed(host) && network.held(host) }
      const address = await questions.ask(usual ? `Address (Enter for ${usual}):` : 'Address of the model, such as http://127.0.0.1:11434:', text => readAddress(text.trim() || usual || '', { hub }))
      const models = kind === 'key'
        ? await questions.ask('Models, with a comma between two (Enter for every model):', readModels)
        : await questions.ask('Name of the model (for several, a comma between two):', readNamedModels)
      const key = kind === 'key' ? await questions.ask('Key (it isn’t shown while you paste it):', readKey, { secret: true }) : null
      const account = newAccount({ kind, label, form, address, models, key })
      const now = store.accounts()
      readLabel(label, now)
      store.saveAccounts([...now, account])
      print(`Added “${label}”. The hub uses it for ${models ? models.join(', ') : 'every model'}, in ${FORMS[form].words}.`)
      const first = hiddenBy(store.accounts(), account)
      if (first) print(`“${first.label}” comes first and takes the same requests, so “${label}” gets none while the other is on.`)
      return 0
    } finally {
      questions.close()
    }
  }

  function list() {
    const [accounts, callers, seen] = [store.accounts(), everyone(), store.seen()]
    print(accounts.length ? 'Accounts, in the order the hub uses them:' : `No accounts yet. Add one with ${command('add key')} or ${command('add local')}.`)
    for (const { label, kind, form, address, models, on: used } of accounts) {
      print(`  ${label}  (${kind === 'key' ? 'key' : 'local model'}, ${used ? 'on' : 'off'})`)
      print(`    ${address}, ${FORMS[form]?.words ?? form}, ${models ? models.join(', ') : 'every model'}`)
    }
    print(callers.length ? 'Computers that can use this hub:' : `No computer can use this hub yet. Allow one with: ${command('allow <computer>')}`)
    const when = at => new Date(at).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })
    for (const { id, name } of callers) {
      const { at, refused } = seen?.[id] ?? {}
      print(`  ${name}  (${at ? `last used it ${when(at)}` : 'has not used it yet'})`)
      if (refused) print(`    Last refused ${when(refused.at)}: ${REFUSED[refused.reason] ?? 'its request did not pass a check'}.`)
    }
    return 0
  }

  function change(name, turn) {
    const accounts = store.accounts()
    const account = named(accounts, name)
    if (turn === undefined) {
      store.saveAccounts(without(accounts, account))
      print(`Removed “${account.label}”${account.key ? ' and deleted its key from this computer. The key still works at its provider until you end it there' : ''}.`)
    } else {
      store.saveAccounts(switched(accounts, account, turn === 'on'))
      print(turn === 'on' ? `“${account.label}” is on.` : `“${account.label}” is off. The hub sends it no new requests.`)
    }
    return 0
  }

  async function asked(question) {
    try {
      return await question()
    } catch {
      throw new Error('Tailscale didn’t answer on this computer. Check that it is running and signed in, then try again.')
    }
  }

  async function allow(name) {
    const devices = await asked(() => network.devices())
    const self = devices.find(device => device.self)
    if (!self || self.tagged) return no('This computer has a tag in Tailscale, so it belongs to nobody there, and a hub can’t tell which devices are yours.')
    const mine = devices.filter(device => device.user === self.user && !device.tagged)
    const choices = () => {
      print('Your own devices in Tailscale:')
      for (const device of mine) print(`  ${device.name}${device.self ? '  (this computer)' : ''}`)
    }
    if (!name) { choices(); print(`Allow one with: ${command('allow <computer>')}`); return 0 }
    const found = devices.filter(device => device.name.toLowerCase() === name.toLowerCase())
    const device = found.find(one => mine.includes(one))
    if (!device) {
      if (found.some(one => one.tagged)) return no(`${name} has a tag in Tailscale, so it belongs to nobody there. Only your own devices can use this hub. Sign that device in to Tailscale as yourself, without a tag, then try again.`)
      print(found.length ? `${name} belongs to another person in Tailscale. Only your own devices can use this hub.` : `Tailscale knows no device of yours named “${name}”.`)
      choices()
      return 1
    }
    const callers = store.callers()
    if (everyone().some(caller => caller.device.id === device.id)) return no(`${device.name} can already use this hub. For a new key, run ${command(`forget ${device.name}`)} first.`)
    const known = await asked(() => network.whois(device.addresses[0]))
    if (known?.routes.length) return no(`${device.name} passes on another network in Tailscale, so the hub can’t tell its own requests from those of other devices. It can’t use this hub.`)
    const live = await running(store)
    if (!live && await living(store)) return no(await waits())
    if (!live) return no(`The hub isn’t running. Turn it on with ${command('on')}, then allow ${device.name}.`)
    const { key, hash } = newKey()
    store.saveCallers([...callers, { id: randomUUID(), name: device.name, hash, device: { id: device.id, user: device.user }, addedAt: new Date().toISOString() }])
    print(`${device.name} can use this hub now. This key is shown only once:`)
    print(`  ${key}`)
    print(`The address of the hub is http://${live.address}.`)
    print(`Give the key and the address to Claude Code or Codex on ${device.name}. The steps: ${GUIDE}`)
    print(`The key works only from ${device.name}. To end it, run: ${command(`forget ${device.name}`)}`)
    return 0
  }

  function forget(name) {
    const callers = everyone()
    const found = callers.filter(one => one.name.toLowerCase() === name.toLowerCase())
    if (!found.length) return no(callers.length ? `No computer named “${name}” can use this hub. These can: ${callers.map(one => one.name).join(', ')}.` : 'No computer can use this hub yet.')
    const ids = found.map(({ id }) => id)
    const allowed = store.callers()
    if (allowed.some(({ id }) => ids.includes(id))) store.saveCallers(allowed.filter(({ id }) => !ids.includes(id)))
    const marks = store.joined().flatMap(({ id }) => (ids.includes(id) ? [id] : []))
    if (marks.length) store.saveForgotten([...store.forgotten(), ...marks].slice(-MOST_MARKS))
    print(`${found[0].name} can no longer use this hub. An answer that is running is finished.`)
    return 0
  }

  try {
    const name = rest.join(' ').trim()
    if (action === 'on' && !name) return await on()
    if (action === 'off' && !name) return await off()
    if (action === 'status' && !name) return await status()
    if (action === 'list' && !name) return list()
    if (action === 'service' && !name) return await hubService({ home, store, network, log, finishMs })
    if (action === 'background' && !name) return await hubLoop({ home, store, log })
    if (action === 'add' && ['key', 'local'].includes(rest[0])) {
      if (rest.length === 1) return await add(rest[0])
      return no(`Nothing was added. Run ${command(`add ${rest[0]}`)} with nothing after it, and it asks for the rest. If you typed a key, it may now be in the history of your terminal: make a new one at the provider.`)
    }
    const turn = rest.at(-1)
    if (action === 'switch' && rest.length > 1 && ['on', 'off'].includes(turn)) return change(rest.slice(0, -1).join(' '), turn)
    if (action === 'remove' && name) return change(name)
    if (action === 'allow') return await allow(name)
    if (action === 'forget' && name) return forget(name)
  } catch (error) {
    if (['service', 'background'].includes(action)) log(`The hub stopped on an error: ${error.message}`)
    return no(error.message)
  }
  print(usage(USAGE))
  return 64
}
