import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { BlockList, isIP, isIPv4 } from 'node:net'
import { homedir } from 'node:os'
import { join } from 'node:path'

const LOCAL_KEY = 'local'
const SHORTEST_KEY = 8
const REFUSALS = new Set([401, 403])
const KEY = /^[\x21\x23-\x5b\x5d-\x7e]+$/
export const OUTRANKS_A_KEY = [
  'ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_CUSTOM_HEADERS', 'ANTHROPIC_FEDERATION_RULE_ID', 'ANTHROPIC_PROFILE', 'ANTHROPIC_UNIX_SOCKET', 'CLAUDE_CODE_HOST_AUTH_ENV_VAR', 'CLAUDE_CODE_OAUTH_TOKEN', 'CLAUDE_CODE_PROVIDER_MANAGED_BY_HOST', 'CLAUDE_CODE_REMOTE',
  'CLAUDE_CODE_USE_ANTHROPIC_AWS', 'CLAUDE_CODE_USE_ANTHROPIC_GOOGLE_CLOUD', 'CLAUDE_CODE_USE_BEDROCK', 'CLAUDE_CODE_USE_FOUNDRY', 'CLAUDE_CODE_USE_GATEWAY', 'CLAUDE_CODE_USE_MANTLE', 'CLAUDE_CODE_USE_VERTEX',
]
export const NAMES_OF_A_SOURCE = ['ANTHROPIC_BASE_URL', ...OUTRANKS_A_KEY]

export const secretsOf = ({ key } = {}) => typeof key === 'string' && key.length >= SHORTEST_KEY ? [key] : []

const refused = (message, reason = 'source_incomplete') => Object.assign(new Error(message), { reason })

const loopback = host => host === 'localhost' || host === '[::1]' || (isIPv4(host) && host.startsWith('127.'))

const PRIVATE = new BlockList()
for (const [net, bits] of [['10.0.0.0', 8], ['172.16.0.0', 12], ['192.168.0.0', 16], ['100.64.0.0', 10]]) PRIVATE.addSubnet(net, bits)
PRIVATE.addSubnet('fc00::', 7, 'ipv6')

function nearby(host) {
  const bare = host.replace(/^\[|\]$/g, '')
  const kind = isIP(bare)
  return kind ? PRIVATE.check(bare, `ipv${kind}`) : !bare.includes('.') || /\.(?:local|ts\.net)$/.test(bare)
}

export function checkedSource({ address, key } = {}) {
  const url = typeof address === 'string' && URL.canParse(address) ? new URL(address) : null
  if (!url || !/^https?:$/.test(url.protocol) || url.username || url.password || url.search || url.hash) throw refused('This AI source has no address that Legan can use, so nothing was started.')
  const here = loopback(url.hostname)
  if (url.protocol === 'http:' && !here && !nearby(url.hostname)) throw refused('This AI source has an http address on the internet, which would send the key and the work unencrypted. Use its https address. Nothing was started.')
  const own = key || (here ? LOCAL_KEY : null)
  if (typeof own !== 'string') throw refused('This AI source has an address but no key, so nothing was started.')
  if (!KEY.test(own) || (!here && own.length < SHORTEST_KEY)) throw refused('The key of this AI source is not one that Legan can use, so nothing was started.')
  return { address: url.href.replace(/\/$/, ''), key: own }
}

export function managedSettings({ folder = process.platform === 'darwin' ? '/Library/Application Support/ClaudeCode' : '/etc/claude-code', own = process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude') } = {}) {
  const dropIns = join(folder, 'managed-settings.d')
  const found = [
    join(folder, 'managed-settings.json'), ...dropped(dropIns),
    ...(process.platform === 'darwin' ? ['/Library/Managed Preferences/com.anthropic.claudecode.plist'] : []), join(own, 'remote-settings.json'),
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

function emptySettings(path) {
  try {
    return Object.keys(JSON.parse(readFileSync(path, 'utf8')) ?? {}).length === 0
  } catch {
    return false
  }
}

const shellPath = path => `'${path.replaceAll("'", `'\\''`)}'`

export function openSource(source, { sources, managed = managedSettings() }) {
  if (process.platform === 'win32') throw refused('Legan uses an AI source with a key on Linux and macOS.', 'source_unsupported')
  const { address, key } = checkedSource(source)
  if (managed) throw refused(`Your company’s Claude Code settings on this computer decide which AI it uses (${managed}), so Legan sends no work to another source here.`, 'source_managed')
  mkdirSync(sources, { recursive: true, mode: 0o700 })
  const folder = mkdtempSync(join(sources, 'run-'))
  const [keyFile, settingsFile] = ['key', 'settings.json'].map(name => join(folder, name))
  writeFileSync(keyFile, key, { mode: 0o600, flag: 'wx' })
  let refusal = false
  return {
    secrets: secretsOf({ key }),
    refused: () => refusal,
    refuses(line) {
      if (!line.includes('"api_retry"')) return false
      let event
      try { event = JSON.parse(line) } catch { return false }
      if (event.type !== 'system' || event.subtype !== 'api_retry' || !REFUSALS.has(event.error_status)) return false
      return refusal = true
    },
    usedBy(pid) { try { writeFileSync(join(folder, 'agent'), String(pid), { mode: 0o600 }) } catch {} },
    settings(own) {
      const env = { ...own.env, ...Object.fromEntries(OUTRANKS_A_KEY.map(name => [name, ''])), ANTHROPIC_BASE_URL: address }
      writeFileSync(settingsFile, JSON.stringify({ ...own, customHeadersHelper: '', apiKeyHelper: `cat ${shellPath(keyFile)}`, env }), { mode: 0o600 })
      return settingsFile
    },
    env: own => Object.fromEntries(Object.entries(own).filter(([name]) => !NAMES_OF_A_SOURCE.includes(name))),
    close: () => rmSync(folder, { recursive: true, force: true }),
  }
}

export async function forgetSources(sources, endAgent) {
  if (!existsSync(sources)) return
  for (const name of readdirSync(sources).filter(name => name.startsWith('run-'))) {
    const folder = join(sources, name)
    const agent = join(folder, 'agent')
    const pid = existsSync(agent) && Number(readFileSync(agent, 'utf8'))
    if (!pid || await endAgent(pid, folder)) rmSync(folder, { recursive: true, force: true })
  }
}
