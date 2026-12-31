import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const NAMED = /^mcp__legan__([a-z_]+)$/
const URL_NAME = 'LEGAN_TOOLS_URL'
const KEY_NAME = 'LEGAN_TOOLS_TOKEN'
export const SECONDS = 60
export const START_MS = 15000

export const CODEX_SERVER = 'legan_work'

export const WHY_NOT = {
  not_understood: 'this version of Legan on the computer doesn’t understand how they were given',
  no_answer: 'the agent couldn’t reach them when the work began',
  windows: 'Legan doesn’t give them to this agent on Windows yet',
  own_safe_mode: 'the person turned on safe mode for this agent on this computer',
  servers_unknown: 'Legan couldn’t read which tool servers the person added to this agent',
  server_name: 'another tool server on this computer or in this project has the name that Legan uses',
}

export function givenTools({ tools }, server) {
  if (!tools) return null
  const { path, token, allow } = tools
  const key = typeof token === 'string' && token ? token : null
  if (!key || typeof path !== 'string' || !path.startsWith('/') || !Array.isArray(allow) || !allow.every(name => NAMED.test(name))) return { off: 'not_understood', ...(key && { key }) }
  return { allow, url: server + path, key }
}

const offNote = why => `\n\nThe tools of Legan are not here in this work, because ${WHY_NOT[why]}. Do not look for them.`

const MISSING_NOTE = '\n\nLegan gave you tools for this work. If they are missing, say so to the person. Do not try to get the same result another way.'

export function promptWith(prompt, found, search) {
  if (!found?.off) return prompt + (found?.note ?? '')
  return (search ? prompt.replace(`${search}\n`, () => '') : prompt) + offNote(found.off)
}

export const toolsOffIn = servers => Array.isArray(servers) && servers.some(server => server?.name === 'legan' && server.status !== 'connected') ? 'no_answer' : null

const isOn = value => /^(1|true|yes|on)$/i.test(value ?? '')
const inEnv = ({ url, key }) => ({ [URL_NAME]: url, [KEY_NAME]: key })

const CLAUDE_SERVER = JSON.stringify({ mcpServers: { legan: { type: 'http', url: `\${${URL_NAME}}`, headers: { Authorization: `Bearer \${${KEY_NAME}}` } } } })

export function claudeTools(given, { env = process.env } = {}) {
  if (isOn(env.CLAUDE_CODE_SAFE_MODE)) return { off: 'own_safe_mode' }
  return { allow: given.allow, args: ['--mcp-config', CLAUDE_SERVER], env: { CLAUDE_CODE_SAFE_MODE: env.CLAUDE_CODE_SAFE_MODE, CLAUDE_CODE_DISABLE_CLAUDE_MDS: '1', ...inEnv(given) } }
}

export function codexTools(given, { servers = null, system = process.platform } = {}) {
  if (system === 'win32') return { off: 'windows' }
  if (!servers) return { off: 'servers_unknown' }
  if (servers.includes(CODEX_SERVER)) return { off: 'server_name' }
  const own = { url: given.url, bearer_token_env_var: KEY_NAME, enabled: true, enabled_tools: given.allow.map(name => NAMED.exec(name)[1]), default_tools_approval_mode: 'approve', tool_timeout_sec: SECONDS, startup_timeout_sec: START_MS / 1000 }
  const args = Object.entries(own).map(([name, value]) => `mcp_servers.${CODEX_SERVER}.${name}=${JSON.stringify(value)}`)
  return { allow: given.allow, args: [...args, `mcp_optional_startup_grace_ms=${START_MS}`, 'features.shell_snapshot=false'].flatMap(setting => ['-c', setting]), env: { [KEY_NAME]: given.key }, note: MISSING_NOTE }
}

const LEGAN_NAMED = /(?:^|[.{,])\s*(["']?)legan\1\s*[.=]|^\s*\[[^\]\n]*\.\s*(["']?)legan\2\s*\]/m

function namesLegan(folder) {
  try {
    const text = readFileSync(join(folder, '.grok/config.toml'), 'utf8')
    return text.includes('mcp_servers') && LEGAN_NAMED.test(text)
  } catch { return false }
}

export function grokTools(given, { place, noAnswer } = {}) {
  if (place && namesLegan(place.folder)) return { off: 'server_name' }
  if (noAnswer) return { off: 'no_answer' }
  const allow = given.allow.map(name => `legan__${NAMED.exec(name)[1]}`)
  return { allow, args: allow.flatMap(name => ['--allow', `MCPTool(${name})`]), env: inEnv(given), note: MISSING_NOTE }
}

const QUALIFIED = `mcp__${CODEX_SERVER}__`

export const toolInCodex = ({ server, tool }) => server === CODEX_SERVER ? `mcp__legan__${tool.startsWith(QUALIFIED) ? tool.slice(QUALIFIED.length) : tool}` : null
