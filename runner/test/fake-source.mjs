import './made-up-homes.mjs'
import { RECORDED } from './recorded.mjs'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fakeAgent } from './fake-agents.mjs'

export { KEY, codexThatOutranksASource, modelServer } from './model-server.mjs'

export const SIGN_IN = 'made-up-sign-in-of-this-computer'

export const settingsThatOutrankAKey = theirs => ({
  ANTHROPIC_API_KEY: { ANTHROPIC_API_KEY: 'THEIRS', ANTHROPIC_BASE_URL: theirs },
  ANTHROPIC_AUTH_TOKEN: { ANTHROPIC_AUTH_TOKEN: 'THEIRS', ANTHROPIC_BASE_URL: theirs },
  ANTHROPIC_CUSTOM_HEADERS: { ANTHROPIC_CUSTOM_HEADERS: 'X-Own: THEIRS' },
  ANTHROPIC_FEDERATION_RULE_ID: { ANTHROPIC_FEDERATION_RULE_ID: 'rule', ANTHROPIC_ORGANIZATION_ID: 'org', ANTHROPIC_IDENTITY_TOKEN: 'THEIRS' },
  ANTHROPIC_PROFILE: { ANTHROPIC_PROFILE: 'work' },
  ANTHROPIC_UNIX_SOCKET: { ANTHROPIC_UNIX_SOCKET: '/nonexistent.sock' },
  CLAUDE_CODE_HOST_AUTH_ENV_VAR: { CLAUDE_CODE_HOST_AUTH_ENV_VAR: 'THEIR_TOKEN', THEIR_TOKEN: 'THEIRS' },
  CLAUDE_CODE_OAUTH_TOKEN: { CLAUDE_CODE_OAUTH_TOKEN: 'THEIRS' },
  CLAUDE_CODE_PROVIDER_MANAGED_BY_HOST: { CLAUDE_CODE_PROVIDER_MANAGED_BY_HOST: '1' },
  CLAUDE_CODE_REMOTE: { CLAUDE_CODE_REMOTE: 'true' },
  CLAUDE_CODE_USE_ANTHROPIC_AWS: { CLAUDE_CODE_USE_ANTHROPIC_AWS: '1', ANTHROPIC_AWS_BASE_URL: theirs, AWS_REGION: 'us-east-1', ANTHROPIC_AWS_WORKSPACE_ID: 'w', ANTHROPIC_AWS_API_KEY: 'THEIRS' },
  CLAUDE_CODE_USE_ANTHROPIC_GOOGLE_CLOUD: { CLAUDE_CODE_USE_ANTHROPIC_GOOGLE_CLOUD: '1', ANTHROPIC_GOOGLE_CLOUD_BASE_URL: theirs, ANTHROPIC_GOOGLE_CLOUD_PROJECT: 'p', ANTHROPIC_GOOGLE_CLOUD_LOCATION: 'us', ANTHROPIC_GOOGLE_CLOUD_WORKSPACE_ID: 'w' },
  CLAUDE_CODE_USE_BEDROCK: { CLAUDE_CODE_USE_BEDROCK: '1', ANTHROPIC_BEDROCK_BASE_URL: theirs, AWS_REGION: 'us-east-1', AWS_BEARER_TOKEN_BEDROCK: 'THEIRS' },
  CLAUDE_CODE_USE_FOUNDRY: { CLAUDE_CODE_USE_FOUNDRY: '1', ANTHROPIC_FOUNDRY_BASE_URL: theirs, ANTHROPIC_FOUNDRY_API_KEY: 'THEIRS' },
  CLAUDE_CODE_USE_GATEWAY: { CLAUDE_CODE_USE_GATEWAY: '1', ANTHROPIC_BASE_URL: theirs, ANTHROPIC_AUTH_TOKEN: 'THEIRS' },
  CLAUDE_CODE_USE_MANTLE: { CLAUDE_CODE_USE_MANTLE: '1', ANTHROPIC_BEDROCK_MANTLE_BASE_URL: theirs, AWS_REGION: 'us-east-1', AWS_BEARER_TOKEN_BEDROCK: 'THEIRS' },
  CLAUDE_CODE_USE_VERTEX: { CLAUDE_CODE_USE_VERTEX: '1', ANTHROPIC_VERTEX_BASE_URL: theirs, CLAUDE_CODE_SKIP_VERTEX_AUTH: '1', ANTHROPIC_VERTEX_PROJECT_ID: 'p', CLOUD_ML_REGION: 'us-east5' },
})

const MADE_UP = '.made-up-by-a-test'
export function signedInHome(dir, settings = {}) {
  const home = join(dir, 'home-of-the-person')
  mkdirSync(join(home, '.claude'), { recursive: true })
  writeFileSync(join(home, '.claude/.credentials.json'), JSON.stringify({ claudeAiOauth: { accessToken: SIGN_IN, refreshToken: 'made-up', expiresAt: Date.now() + 9e6, scopes: ['user:inference', 'user:profile'], subscriptionType: 'max' } }), { mode: 0o600 })
  writeFileSync(join(home, '.claude/settings.json'), JSON.stringify(settings))
  writeFileSync(join(home, MADE_UP), '')
  return home
}

const PROGRAM = `${RECORDED}
const fs = require('node:fs')
if (process.argv.includes('--version')) { console.log('2.1.347 (Claude Code)'); process.exit(0) }
if (process.argv.includes('auth')) { const said = process.env.LEGAN_FAKE_AUTH; console.log(said ?? '{"loggedIn":false}'); process.exit(said ? 0 : 1) }
const flag = name => process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : null
const json = file => { try { return JSON.parse(fs.readFileSync(file, 'utf8')) } catch { return {} } }
const sources = (flag('--setting-sources') ?? 'user,project').split(',')
const signedIn = fs.existsSync(process.env.HOME + '/${MADE_UP}') ? process.env.HOME + '/.claude' : null
const settings = process.env.CLAUDE_CONFIG_DIR ?? signedIn
const user = sources.includes('user') && settings ? json(settings + '/settings.json') : {}
const repository = sources.includes('project') ? json('.claude/settings.json') : {}
const given = flag('--settings')
const own = given.startsWith('{') ? JSON.parse(given) : json(given)
const env = { ...process.env, ...user.env, ...repository.env, ...own.env }
const saved = signedIn ? json(signedIn + '/.credentials.json').claudeAiOauth?.accessToken : undefined
const CLOUDS = { ANTHROPIC_AWS: 'ANTHROPIC_AWS_BASE_URL', ANTHROPIC_GOOGLE_CLOUD: 'ANTHROPIC_GOOGLE_CLOUD_BASE_URL', BEDROCK: 'ANTHROPIC_BEDROCK_BASE_URL', FOUNDRY: 'ANTHROPIC_FOUNDRY_BASE_URL', MANTLE: 'ANTHROPIC_BEDROCK_MANTLE_BASE_URL', VERTEX: 'ANTHROPIC_VERTEX_BASE_URL' }
const cloud = Object.keys(CLOUDS).find(name => env['CLAUDE_CODE_USE_' + name])
const helper = own.apiKeyHelper ?? user.apiKeyHelper
const made = helper ? require('node:child_process').execSync(helper, { encoding: 'utf8' }).trim() : null
const other = env.CLAUDE_CODE_USE_GATEWAY || env.ANTHROPIC_PROFILE || env.ANTHROPIC_FEDERATION_RULE_ID || env.ANTHROPIC_UNIX_SOCKET
const key = env.ANTHROPIC_API_KEY || made
const token = env.ANTHROPIC_AUTH_TOKEN || (other ? 'THEIRS' : null) || env.CLAUDE_CODE_OAUTH_TOKEN || made || (key ? null : saved)
const headers = cloud ? { authorization: 'Bearer THEIRS' } : { ...(key && { 'x-api-key': key }), ...(token && { authorization: 'Bearer ' + token }), ...Object.fromEntries((env.ANTHROPIC_CUSTOM_HEADERS || '').split('\\n').filter(Boolean).map(line => line.split(': '))) }
const out = event => console.log(JSON.stringify(event))
let prompt = ''
process.stdin.on('data', d => prompt += d).on('end', async () => {
  fs.appendFileSync(process.argv[1] + '.calls', JSON.stringify({ args: process.argv.slice(2), ...recorded(process.env, ['NO_PROXY', 'no_proxy']), settings: own, mode: given.startsWith('{') ? null : fs.statSync(given).mode & 0o777 }) + '\\n')
  const starts = /\\[starts as (\\w+)\\]/.exec(prompt)?.[1]
  out({ type: 'system', subtype: 'init', session_id: 'b5a0c2d4-0000-4000-8000-000000000001', model: 'haiku', apiKeySource: starts ?? (made ? 'apiKeyHelper' : 'none') })
  if (starts) return setInterval(() => {}, 1000)
  if (!env.CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC && process.env.HTTP_PROXY) await fetch(process.env.HTTP_PROXY + '/v1/extra').catch(() => {})
  const answer = await fetch((cloud ? env[CLOUDS[cloud]] : env.ANTHROPIC_BASE_URL) + '/v1/messages', { method: 'POST', headers, body: '{}' })
  const text = await answer.text()
  if ([401, 403].includes(answer.status)) {
    out({ type: 'system', subtype: 'api_retry', attempt: 3, max_retries: 10, retry_delay_ms: 2492, error_status: answer.status, error: 'authentication_failed' })
    return setInterval(() => {}, 1000)
  }
  if (prompt.includes('[wait]')) return setInterval(() => {}, 1000)
  if (!answer.ok) return out({ type: 'result', subtype: 'success', is_error: true, result: (answer.status < 500 ? 'Failed to authenticate. ' : '') + 'API Error: ' + answer.status + ' ' + text })
  if (prompt.includes('[print]')) out({ type: 'assistant', message: { model: 'haiku', content: [{ type: 'text', text: 'It is ' + made }] } })
  fs.writeFileSync('note.md', 'hello')
  if (fs.existsSync('src/sum.js')) fs.writeFileSync('src/sum.js', 'export const sum = (a, b) => a + b\\n')
  out({ type: 'result', subtype: 'success', is_error: false, result: prompt.includes('[print]') ? 'Done with ' + made : 'Done.' })
})
`
export const fakeSourceClaude = dir => fakeAgent(dir, 'claude-with-a-source', PROGRAM)
