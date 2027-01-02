import { createHash } from 'node:crypto'
import { createInterface } from 'node:readline'
import { Writable } from 'node:stream'
import { parseArgs } from 'node:util'
import { MODEL } from './agents.mjs'
import { Revoked, Unreachable, createApi } from './api.mjs'
import { usage } from './command.mjs'
import { hidesAddress } from './repos.mjs'
import { PROGRAMS, PROTOCOLS, checkedSource, managedFor, secretsOf, speaks } from './source.mjs'

const CHOICES = ['claude', 'codex']
const PROGRAM_CHOICE = CHOICES.join(' or ')
const NOT_OFFERED = `Legan can’t use that program with an AI address. Choose ${PROGRAM_CHOICE}. Nothing was saved.`
const MOST = 20

const USAGE = `Usage:
  legan source add [--name <name>] [--address <url>] [--model <model>] [--agent ${CHOICES.join('|')}]
                                    asks for the rest, and for the key
  legan source list
  legan source remove <name>

Adding a name that is already here changes its address, key, model and program.`

const LONGEST_NAME = 60
const LIKE_A_KEY = /^sk-|[a-z0-9_-]{28,}/i
const KEY_OUTSIDE = 'Never put a key in a command: other programs on this computer can read it there. Run the command without it, and Legan asks for the key.'
const INVISIBLE = /[\p{Cc}\u202a-\u202e\u2066-\u2069]/u

const idOf = name => `src-${createHash('sha256').update(name.toLowerCase()).digest('hex').slice(0, 16)}`
const hostOf = address => new URL(address).host
const isHere = address => URL.canParse(address) && /^(localhost|127\.[\d.]+|\[::1\])(:\d+)?$/.test(hostOf(address))
const kindOf = ({ address, key }) => !key && isHere(address) ? 'local' : 'key'

export function reportSources(home, { managed = managedFor } = {}) {
  if (process.platform === 'win32') return []
  let known, problemOf
  try {
    known = Object.entries(home.readSources())
    problemOf = Object.fromEntries(Object.keys(PROGRAMS).map(agent => [agent, known.some(([, own]) => own.agent === agent) && managed(agent) ? 'company_settings' : null]))
  } catch { return undefined }
  return known.flatMap(([id, { agent, protocol, name, address, key, model = null, rev = 1 }]) => {
    if (!speaks(agent, { protocol })) return []
    try { checkedSource({ address, key }) } catch { return [] }
    return [{ id, agent, name, kind: kindOf({ address, key }), host: hostOf(address), model, rev, problem: problemOf[agent] }]
  })
}

export function askOn(input = process.stdin, output = process.stdout) {
  let hidden = false
  const shown = new Writable({ write(chunk, _encoding, done) { if (!hidden) output.write(chunk); done() } })
  const lines = createInterface({ input, output: shown, terminal: !!input.isTTY, historySize: 0 })
  lines.on('SIGINT', () => { output.write('\n'); process.exit(130) })
  const next = lines[Symbol.asyncIterator]()
  const ask = async (question, { secret = false } = {}) => {
    output.write(question)
    hidden = secret
    const { value = '' } = await next.next()
    if (secret) output.write('\n')
    hidden = false
    return value.trim()
  }
  return { ask, close: () => lines.close() }
}

function read(args) {
  try {
    return parseArgs({ args, allowPositionals: true, options: { name: { type: 'string' }, address: { type: 'string' }, model: { type: 'string' }, agent: { type: 'string' } } })
  } catch {
    return null
  }
}

async function keptOut(home, api) {
  const config = home.readConfig()
  if (!config?.token) return 'This computer is not connected to Legan yet, so nothing was added. Copy a command from Legan (Router) and run it, then add the address.'
  try {
    return (await (api ?? createApi(config)).me()).sources === true ? null : 'AI addresses are not open for this workspace yet, so nothing was added.'
  } catch (error) {
    if (error instanceof Revoked) return 'Legan no longer accepts this computer, so nothing was added. Copy a fresh command from Legan (Router) and run it, then add the address.'
    if (error instanceof Unreachable) return 'Couldn’t reach Legan to check that this workspace may use AI addresses, so nothing was added. Check the internet connection, then try again.'
    return `Legan refused to add an address: ${error.message}`
  }
}

async function add(home, values, { print, terminal, now, managed }) {
  const { ask, close } = terminal()
  try {
    const name = values.name?.trim() || await ask('Name, as you will see it in Legan: ')
    if (!name || name.length > LONGEST_NAME || INVISIBLE.test(name)) { print(`A name has 1 to ${LONGEST_NAME} characters.`); return 1 }
    if (LIKE_A_KEY.test(name)) { print('That name looks like a key, and Legan shows the name on its pages. Choose another name.'); return 1 }
    const known = home.readSources()
    const id = idOf(name)
    const old = known[id]
    const ids = Object.keys(known)
    if (!old && ids.length >= MOST) {
      print(usage(`This computer has ${ids.length} AI addresses. Legan can use at most ${MOST}. To add another, remove ${ids.length - MOST + 1} first.\n  legan source list\n  legan source remove <name>`))
      return 1
    }
    const given = values.address?.trim() || await ask('Address: ')
    const key = await ask(isHere(given) ? 'Key (most programs on this computer need none, so leave it empty): ' : 'Key (it stays hidden): ', { secret: true })
    const { address } = checkedSource({ address: given, key })
    const model = values.model?.trim() ?? await ask('Model that this address knows (leave it empty for the usual one): ')
    if (model && !MODEL.test(model)) { print('That isn’t a model name that Legan can use.'); return 1 }
    if (secretsOf({ key }).some(secret => [name, model, address].some(text => text.includes(secret)))) { print('The key is also in the name, the address or the model, which Legan shows on its pages. Leave it out there.'); return 1 }
    if (home.readRepos().some(repo => hidesAddress(repo, secretsOf({ key })))) { print('This key is also in the address of a repository here, so Legan would hide that repository. Leave the key empty if the program needs none, or use another key.'); return 1 }
    const usual = old?.agent ?? 'claude'
    const hint = CHOICES.includes(usual) ? ` (leave it empty for ${usual})` : ''
    const agent = values.agent ?? ((await ask(`Use it with ${PROGRAM_CHOICE}${hint}: `)).toLowerCase() || usual)
    if (!CHOICES.includes(agent)) { print(NOT_OFFERED); return 1 }
    home.writeSources({ ...known, [id]: { agent, protocol: PROTOCOLS[agent], name, address, key, model: model || null, rev: Math.max((old?.rev ?? 0) + 1, Math.floor(now() / 1000)) } })
    print(`${old ? 'Changed' : 'Added'} “${name}”. The key is kept in ${home.sources}, with access only for your account on this computer.`)
    if (ids.indexOf(id) >= MOST) print(`Legan uses only the first ${MOST} AI addresses on this computer. This address is outside that limit.`)
    if (kindOf({ address, key }) === 'key') print('Work on it can cost money for each use, and Legan can’t show you how much. Legan uses it only when you choose it.')
    if (kindOf({ address, key }) === 'key') print('Whoever runs that address can read what the work sends to it.')
    if (address.startsWith('http:') && kindOf({ address, key: null }) === 'key') print('The address starts with http, so the key and the work are not encrypted on their way unless your network does it.')
    if (agent === 'codex') print('Codex needs an address that speaks OpenAI’s Responses API. One that only speaks Chat Completions doesn’t work.')
    if (managed(agent)) print(`Company settings on this computer decide which AI ${PROGRAMS[agent]} uses, so Legan sends no work to it here.`)
    return 0
  } catch (error) {
    print(error.message)
    return 1
  } finally {
    close()
  }
}

export async function sourceCommand(home, args, { print, terminal = askOn, now = Date.now, managed = managedFor, api } = {}) {
  const { positionals: [action, name, ...more], values } = read(args) ?? { positionals: [], values: null }
  if (values === null || (action === 'add' && name)) { print(KEY_OUTSIDE); print(usage(USAGE)); return 64 }
  if (process.platform === 'win32') { print('Legan uses an AI address with a key on Linux and macOS only.'); return 1 }
  if (action === 'add') {
    if (values.agent !== undefined) {
      values.agent = values.agent.trim().toLowerCase()
      if (!CHOICES.includes(values.agent)) { print(NOT_OFFERED); return 1 }
    }
    const reason = await keptOut(home, api)
    if (reason) { print(reason); return 1 }
    return add(home, values, { print, terminal, now, managed })
  }
  if (action === 'list' && !name) {
    const known = Object.values(home.readSources())
    for (const { name: label, address, model, agent } of known) print([label, hostOf(address), model, PROGRAMS[agent]].filter(Boolean).join('  '))
    if (!known.length) print('No AI address is on this computer. To add one: legan source add')
    return 0
  }
  if (action === 'remove' && name) {
    const label = [name, ...more].join(' ')
    const known = home.readSources()
    const { [idOf(label)]: gone, ...left } = known
    if (!gone) { print('No AI address here has that name. To see them: legan source list'); return 1 }
    home.writeSources(left)
    print(`Removed “${gone.name}” and its key from this computer. Work can’t use it until you add it again.`)
    return 0
  }
  print(usage(USAGE))
  return 64
}
