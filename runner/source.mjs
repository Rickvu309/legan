import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { BlockList, isIP, isIPv4 } from 'node:net'
import { homedir, userInfo } from 'node:os'
import { join } from 'node:path'
import { grokAddressEnv, grokProxyProblem, grokRefusesKey } from './grok-account.mjs'
import { providerName } from './provider-name.mjs'
import { nameProblem } from './reach.mjs'

const LOCAL_KEY = 'local'
export const SHORTEST_KEY = 8
const REFUSALS = new Set([401, 403])
const KEY = /^[\x21\x23-\x5b\x5d-\x7e]+$/
export const OUTRANKS_A_KEY = [
  'ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_CUSTOM_HEADERS', 'ANTHROPIC_FEDERATION_RULE_ID', 'ANTHROPIC_PROFILE', 'ANTHROPIC_UNIX_SOCKET', 'CLAUDE_CODE_HOST_AUTH_ENV_VAR', 'CLAUDE_CODE_OAUTH_TOKEN', 'CLAUDE_CODE_PROVIDER_MANAGED_BY_HOST', 'CLAUDE_CODE_REMOTE',
  'CLAUDE_CODE_USE_ANTHROPIC_AWS', 'CLAUDE_CODE_USE_ANTHROPIC_GOOGLE_CLOUD', 'CLAUDE_CODE_USE_BEDROCK', 'CLAUDE_CODE_USE_FOUNDRY', 'CLAUDE_CODE_USE_GATEWAY', 'CLAUDE_CODE_USE_MANTLE', 'CLAUDE_CODE_USE_VERTEX',
]
export const NAMES_OF_A_SOURCE = ['ANTHROPIC_BASE_URL', ...OUTRANKS_A_KEY]

export const secretsOf = ({ key } = {}) => typeof key === 'string' && key.length >= SHORTEST_KEY ? [key] : []

const refused = (message, reason = 'source_incomplete') => Object.assign(new Error(message), { reason })

export const loopback = host => host === 'localhost' || host === '[::1]' || (isIPv4(host) && host.startsWith('127.'))

const PRIVATE = new BlockList()
for (const [net, bits] of [['10.0.0.0', 8], ['172.16.0.0', 12], ['192.168.0.0', 16], ['100.64.0.0', 10]]) PRIVATE.addSubnet(net, bits)
PRIVATE.addSubnet('fc00::', 7, 'ipv6')

export function nearby(host) {
  const bare = host.replace(/^\[|\]$/g, '')
  const kind = isIP(bare)
  return kind ? PRIVATE.check(bare, `ipv${kind}`) : !bare.includes('.') || /\.(?:local|ts\.net)$/.test(bare)
}

export function checkedSource({ address, key } = {}) {
  const url = typeof address === 'string' && URL.canParse(address) ? new URL(address) : null
  if (!url || !/^https?:$/.test(url.protocol) || url.username || url.password || url.search || url.hash) throw refused('That isn’t an address that Legan can use, so nothing was started.')
  const here = loopback(url.hostname)
  if (url.protocol === 'http:' && !here && !nearby(url.hostname)) throw refused('This AI address starts with http and is on the internet, which would send the key and the work unencrypted. Use its https address. Nothing was started.')
  const own = key || (here ? LOCAL_KEY : null)
  if (typeof own !== 'string') throw refused('This AI address has no key, so nothing was started.')
  if (key && own.length < SHORTEST_KEY) throw refused(`A key needs at least ${SHORTEST_KEY} characters, or Legan can’t keep it out of what it shows. Add the address again with a longer key${here ? ', or leave the key empty if the address needs none' : ''}. Nothing was started.`)
  if (!KEY.test(own)) throw refused('The key of this AI address is not one that Legan can use, so nothing was started.')
  return { address: url.href.replace(/\/$/, ''), key: own }
}

const userName = () => { try { return userInfo().username } catch { return '' } }

export const profilesOf = domain => process.platform === 'darwin' ? ['', userName()].map(user => join('/Library/Managed Preferences', user, `${domain}.plist`)) : []

export function managedSettings({ folder = process.platform === 'darwin' ? '/Library/Application Support/ClaudeCode' : '/etc/claude-code', own = process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude') } = {}) {
  const dropIns = join(folder, 'managed-settings.d')
  const found = [
    join(folder, 'managed-settings.json'), ...dropped(dropIns),
    ...profilesOf('com.anthropic.claudecode'), join(own, 'remote-settings.json'),
  ].filter(path => existsSync(path))
  return found.find(path => !emptySettings(path)) ?? null
}

function dropped(folder) {
  try {
    return readdirSync(folder).filter(name => name.endsWith('.json')).map(name => join(folder, name))
  } catch {
    return [folder]
  }
}

export function managedCodex({ folder = '/etc/codex', own = process.env.CODEX_HOME || join(homedir(), '.codex') } = {}) {
  const found = [
    join(folder, 'managed_config.toml'), join(folder, 'requirements.toml'), join(own, 'managed_config.toml'),
    ...profilesOf('com.openai.codex'),
  ]
  return found.find(path => existsSync(path) && statSync(path).size > 0) ?? null
}

export function managedGrok({ folder = '/etc/grok' } = {}) {
  const found = [join(folder, 'requirements.toml'), join(folder, 'managed_config.toml'), ...profilesOf('ai.x.grok')]
  return found.find(path => existsSync(path) && statSync(path).size > 0) ?? null
}

function emptySettings(path) {
  try {
    return Object.keys(JSON.parse(readFileSync(path, 'utf8')) ?? {}).length === 0
  } catch {
    return false
  }
}

const shellPath = path => `'${path.replaceAll("'", `'\\''`)}'`

const MANAGED = { claude: managedSettings, codex: managedCodex, grok: managedGrok }
export const PROGRAMS = { claude: 'Claude Code', codex: 'Codex', grok: 'Grok Build' }
export const PROTOCOLS = { claude: 'anthropic-messages', codex: 'openai-responses', grok: 'openai-chat' }
export const speaks = (agent, { protocol = PROTOCOLS[agent] }) => Object.hasOwn(PROTOCOLS, agent) && protocol === PROTOCOLS[agent]
export const managedFor = agent => MANAGED[agent]()

export const withoutNames = (path, { home = homedir(), user = userName() } = {}) =>
  (path === home || path.startsWith(`${home}/`) ? `~${path.slice(home.length)}` : path).split('/').map(part => part && part === user ? '<user>' : part).join('/')
const CODEX_REFUSAL = /^(?:Reconnecting\.\.\. \d+\/\d+ \()?unexpected status (\d{3})\b/

function statusOf(event) {
  if (event?.type === 'system' && event.subtype === 'api_retry') return event.error_status
  const [, status] = event?.type === 'error' && typeof event.message === 'string' ? CODEX_REFUSAL.exec(event.message) ?? [] : []
  return Number(status)
}

export function openSource(source, { sources, agent = 'claude', managed = managedFor(agent), loads = [], session = false, refusals = REFUSALS, home = null, place = null }) {
  if (process.platform === 'win32') throw refused('Legan uses an AI address with a key on Linux and macOS.', 'source_unsupported')
  if ((source?.agent ?? agent) !== agent || !speaks(agent, source ?? {})) throw refused('Legan can’t use this AI address for this work.', 'source_unsupported')
  const { address, key } = checkedSource(source)
  if (managed) throw refused(`Your company’s ${PROGRAMS[agent]} settings on this computer decide which AI it uses (${withoutNames(managed)}), so Legan sends no work to another source here.`, 'source_managed')
  const proxied = agent === 'grok' && grokProxyProblem(address, { here: loopback(new URL(address).hostname) })
  if (proxied) throw refused(proxied, 'source_unsupported')
  mkdirSync(sources, { recursive: true, mode: 0o700 })
  const folder = mkdtempSync(join(sources, 'run-'))
  const [keyFile, settingsFile] = ['key', 'settings.json'].map(name => join(folder, name))
  if (agent !== 'grok') writeFileSync(keyFile, key, { mode: 0o600, flag: 'wx' })
  const added = { ...pastProxies(address, loads), ...(agent === 'claude' && !session && { CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' }) }
  let refusal = false
  let codexRoute
  return {
    get codexRoute() { return codexRoute },
    shared: { address, keyFile },
    secrets: secretsOf({ key }),
    refused: () => refusal,
    refuses(line) {
      if (agent === 'grok') return refusal ||= grokRefusesKey(line)
      if (!line.includes(agent === 'codex' ? 'unexpected status' : '"api_retry"')) return false
      let event
      try { event = JSON.parse(line) } catch { return false }
      if (!refusals.has(statusOf(event))) return false
      return refusal = true
    },
    usedBy(pid) { try { writeFileSync(join(folder, 'agent'), String(pid), { mode: 0o600 }) } catch {} },
    settings(own) {
      const env = { ...own.env, ...added, ...pastProxies(address, loads, own.env), ...Object.fromEntries(OUTRANKS_A_KEY.map(name => [name, ''])), ANTHROPIC_BASE_URL: address }
      writeFileSync(settingsFile, JSON.stringify({ ...own, customHeadersHelper: '', apiKeyHelper: `cat ${shellPath(keyFile)}`, env }), { mode: 0o600 })
      return settingsFile
    },
    codex({ at = address, keyAt = keyFile } = {}) {
      const name = providerName({ home, place: place ?? address })
      codexRoute = { id: name, address }
      const provider = { name: JSON.stringify('Legan source'), base_url: JSON.stringify(at), wire_api: '"responses"', requires_openai_auth: false, supports_websockets: false, 'auth.command': '"/bin/cat"', 'auth.args': JSON.stringify([keyAt]), 'auth.refresh_interval_ms': 0 }
      return [`model_provider="${name}"`, ...Object.entries(provider).map(([key, value]) => `model_providers.${name}.${key}=${value}`), 'web_search="disabled"', 'analytics.enabled=false', 'features.plugins=false']
    },
    env: (own, { past } = {}) => agent === 'grok' ? grokAddressEnv({ address, key }, { own, signIn: join(folder, 'auth.json'), past }) : ({ ...(agent === 'codex' ? own : Object.fromEntries(Object.entries(own).filter(([name]) => !NAMES_OF_A_SOURCE.includes(name)))), ...added }),
    close: () => rmSync(folder, { recursive: true, force: true }),
  }
}

export const settingsOfPerson = () => join(process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude'), 'settings.json')

function envIn(file) {
  try {
    return JSON.parse(readFileSync(file, 'utf8')).env ?? {}
  } catch {
    return {}
  }
}

const SIGN_IN_VALUES = [
  'ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_AWS_API_KEY', 'ANTHROPIC_FOUNDRY_API_KEY', 'ANTHROPIC_IDENTITY_TOKEN', 'CLAUDE_CODE_OAUTH_TOKEN',
  'AWS_BEARER_TOKEN_BEDROCK', 'AWS_SECRET_ACCESS_KEY', 'AWS_SESSION_TOKEN', 'OPENAI_API_KEY', 'CODEX_API_KEY', 'CODEX_ACCESS_TOKEN',
]
function headerValues(lines) {
  return String(lines ?? '').split(/\r?\n/).flatMap(line => {
    const [, name, value] = /^([\w-]+)\s*:\s*(?:(?:Bearer|Basic)\s+)?(.*)$/i.exec(line.trim()) ?? []
    return name && (/authorization/i.test(name) || nameProblem(`X_${name.replaceAll('-', '_')}`)) ? [value] : []
  })
}
export const signInValues = () => [process.env, envIn(settingsOfPerson())].flatMap(env => [...SIGN_IN_VALUES.map(name => env[name]), ...headerValues(env.ANTHROPIC_CUSTOM_HEADERS)]).flatMap(key => secretsOf({ key }))

const PROXIES = /^(?:https?|all)_proxy$/i

export const hasProxies = files => Object.entries(Object.assign({}, process.env, ...files.map(envIn))).some(([name, value]) => PROXIES.test(name) && value)

function pastProxies(address, files, own) {
  const host = new URL(address).hostname
  return loopback(host) ? aroundProxies([host, host.replace(/^\[|\]$/g, '')], files, own) : {}
}

export function aroundProxies(hosts, files, own) {
  const set = Object.assign({}, process.env, ...files.map(envIn), own)
  const except = list => {
    const own = String(list ?? '').trim()
    return own === '*' ? own : [...new Set([...own.split(',').map(one => one.trim()).filter(Boolean), ...hosts])].join(',')
  }
  return { NO_PROXY: except(set.NO_PROXY ?? set.no_proxy), no_proxy: except(set.no_proxy ?? set.NO_PROXY) }
}

const RUN_FOLDER = /^run-[A-Za-z0-9]{6}$/
const RUN_FILES = ['key', 'settings.json', 'agent', 'auth.json', 'auth.json.lock', 'auth.json.commit.lock', 'tools.json']

const isRunFolder = folder => lstatSync(folder).isDirectory() && readdirSync(folder, { withFileTypes: true }).every(entry => entry.isFile() && RUN_FILES.includes(entry.name))

export async function forgetSources(sources, endAgent, log) {
  if (!existsSync(sources)) return
  for (const name of readdirSync(sources).filter(name => RUN_FOLDER.test(name))) {
    const folder = join(sources, name)
    const agent = join(folder, 'agent')
    try {
      if (!isRunFolder(folder)) continue
      const pid = existsSync(agent) && Number(readFileSync(agent, 'utf8'))
      if (!pid || await endAgent(pid, folder)) rmSync(folder, { recursive: true, force: true })
    } catch (error) {
      log(`Couldn't tidy the folder ${name} of an ended run (${error.code ?? error.name}).`)
    }
  }
}
