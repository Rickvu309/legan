const NAMED = /^mcp__legan__([a-z_]+)$/
const URL_NAME = 'LEGAN_TOOLS_URL'
const KEY_NAME = 'LEGAN_TOOLS_TOKEN'
const SECONDS = 60
const START_MS = 5000

export const CODEX_SERVER = 'legan_work'

export const WHY_NOT = {
  agent: 'this agent can’t use them yet',
  windows: 'Legan doesn’t give them to this agent on Windows yet',
  own_safe_mode: 'the person turned on safe mode for this agent on this computer',
  servers_unknown: 'Legan couldn’t read which tool servers the person added to this agent',
  server_name: `the person has a tool server named ${CODEX_SERVER}`,
}

export function givenTools({ tools }, server) {
  const { path, token, allow } = tools ?? {}
  if (typeof path !== 'string' || !path.startsWith('/') || typeof token !== 'string' || !token) return null
  if (!Array.isArray(allow) || !allow.every(name => NAMED.test(name))) return null
  return { allow, url: server + path, key: token }
}

export const toolsOffNote = why => `\n\nThe tools of Legan are not here in this work, because ${WHY_NOT[why]}. Do not look for them.`

const isOn = value => /^(1|true|yes|on)$/i.test(value ?? '')
const inEnv = ({ url, key }) => ({ [URL_NAME]: url, [KEY_NAME]: key })

const CLAUDE_SERVER = JSON.stringify({ mcpServers: { legan: { type: 'http', url: `\${${URL_NAME}}`, headers: { Authorization: `Bearer \${${KEY_NAME}}` } } } })

export const noTools = () => ({ off: 'agent' })

export function claudeTools(given, { env = process.env } = {}) {
  if (isOn(env.CLAUDE_CODE_SAFE_MODE)) return { off: 'own_safe_mode' }
  return { allow: given.allow, args: ['--mcp-config', CLAUDE_SERVER], env: { CLAUDE_CODE_SAFE_MODE: env.CLAUDE_CODE_SAFE_MODE, CLAUDE_CODE_DISABLE_CLAUDE_MDS: '1', MCP_TIMEOUT: String(START_MS), ...inEnv(given) } }
}

export function codexTools(given, { servers = null, system = process.platform } = {}) {
  if (system === 'win32') return { off: 'windows' }
  if (!servers) return { off: 'servers_unknown' }
  if (servers.includes(CODEX_SERVER)) return { off: 'server_name' }
  const own = { url: given.url, bearer_token_env_var: KEY_NAME, enabled: true, enabled_tools: given.allow.map(name => NAMED.exec(name)[1]), default_tools_approval_mode: 'approve', tool_timeout_sec: SECONDS, startup_timeout_sec: START_MS / 1000 }
  const args = Object.entries(own).map(([name, value]) => `mcp_servers.${CODEX_SERVER}.${name}=${JSON.stringify(value)}`)
  return { allow: given.allow, args: [...args, `mcp_optional_startup_grace_ms=${START_MS}`].flatMap(setting => ['-c', setting]), env: { [KEY_NAME]: given.key } }
}

export const toolInCodex = ({ server, tool }) => server === CODEX_SERVER ? `mcp__legan__${tool}` : null
