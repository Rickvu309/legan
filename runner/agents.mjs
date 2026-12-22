import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, readFile, rm } from 'node:fs/promises'
import { hostname, version as osVersion } from 'node:os'
import { join } from 'node:path'
import { resolveCommand } from './launch.mjs'
import { SANDBOX_OUTPUT, createCodexParser } from './codex-json.mjs'
import { createStreamParser } from './stream-json.mjs'
import { newer } from './update.mjs'

const TOOLS = ['Read', 'Write', 'Edit', 'Glob', 'Grep', 'WebSearch', 'WebFetch', 'TodoWrite']

const DECK_SERVER = JSON.stringify({ mcpServers: { legan: { type: 'http', url: '${LEGAN_TOOLS_URL}', headers: { Authorization: 'Bearer ${LEGAN_TOOLS_TOKEN}' } } } })
const OWN_SETUP_OFF = JSON.stringify({ disableAllHooks: true })

const SAFE_MODE_SINCE = '2.1.169'
const SKILLS_SWITCH_SINCE = '2.0.60'
const before = (version, since) => !!version && newer(since, version)

const switchesOff = version => before(version, SAFE_MODE_SINCE) && (!process.env.CLAUDE_CODE_SAFE_MODE || ownSafeMode())

export function claudeArgs({ model = 'sonnet', sessionId, tools, version } = {}) {
  return [
    '-p', '--output-format', 'stream-json', '--verbose', '--include-partial-messages', '--permission-mode', 'acceptEdits',
    '--tools', TOOLS.join(','), '--strict-mcp-config', '--setting-sources', 'user', '--allowedTools', [...TOOLS, ...(tools?.allow ?? [])].join(' '),
    ...(tools ? ['--mcp-config', DECK_SERVER] : []),
    ...(tools || switchesOff(version) ? ['--settings', OWN_SETUP_OFF, ...(before(version, SKILLS_SWITCH_SINCE) ? [] : ['--disable-slash-commands'])] : []),
    '--model', model, ...(sessionId ? ['--resume', sessionId] : []),
  ]
}

export function codexArgs({ model, sessionId, windowsSandbox } = {}) {
  const shared = [
    '--json', '--skip-git-repo-check', '-c', 'approval_policy="never"', '-c', 'model_reasoning_summary="detailed"',
    ...(windowsSandbox ? ['-c', `windows.sandbox=${windowsSandbox}`] : []), ...(model ? ['-m', model] : []),
  ]
  return sessionId
    ? ['exec', 'resume', ...shared, '-c', 'sandbox_mode="workspace-write"', sessionId, '-']
    : ['exec', ...shared, '--sandbox', 'workspace-write', '-']
}

const claudeEnv = version => ({
  CLAUDE_CODE_SAFE_MODE: process.env.CLAUDE_CODE_SAFE_MODE ?? '1',
  CLAUDE_CODE_ENABLE_FINE_GRAINED_TOOL_STREAMING: process.env.CLAUDE_CODE_ENABLE_FINE_GRAINED_TOOL_STREAMING ?? '1',
  ...(switchesOff(version) && { CLAUDE_CODE_DISABLE_CLAUDE_MDS: '1' }),
})

export const AGENTS = {
  claude: { name: 'Claude Code', args: claudeArgs, parser: createStreamParser, defaultModel: 'sonnet', signInCheck: ['auth', 'status'], stopSignal: 'SIGINT', envOf: claudeEnv },
  codex: { name: 'Codex', args: codexArgs, parser: createCodexParser, defaultModel: null, signInCheck: ['login', 'status'], modelList: ['debug', 'models'] },
}

const ownSafeMode = () => /^(1|true|yes|on)$/i.test(process.env.CLAUDE_CODE_SAFE_MODE ?? '')

export function toolsOf(run, server) {
  const { path, token, allow } = run.tools ?? {}
  if (ownSafeMode() || run.agent !== 'claude' || typeof path !== 'string' || !path.startsWith('/') || typeof token !== 'string') return null
  if (!Array.isArray(allow) || !allow.every(name => /^mcp__legan__[a-z_]+$/.test(name))) return null
  return { allow, env: { CLAUDE_CODE_SAFE_MODE: process.env.CLAUDE_CODE_SAFE_MODE, CLAUDE_CODE_DISABLE_CLAUDE_MDS: '1', LEGAN_TOOLS_URL: server + path, LEGAN_TOOLS_TOKEN: token } }
}

const SIGNED_OUT = /"loggedIn"\s*:\s*false|not logged in|not signed in/i

const MODEL = /^[a-z0-9][a-z0-9._:-]{0,63}$/i
const MODEL_LIST_MS = 5000
const MAX_MODELS = 50
const SESSION_ID = /^[a-z0-9][a-z0-9-]{7,63}$/i

export function invalidRun(run) {
  if (!Object.hasOwn(AGENTS, run.agent)) return 'Legan runs work with Claude Code or Codex.'
  if (run.model != null && !(typeof run.model === 'string' && MODEL.test(run.model))) return `"${String(run.model).slice(0, 40)}" is not a model name.`
  if (run.resumeSessionId != null && !(typeof run.resumeSessionId === 'string' && SESSION_ID.test(run.resumeSessionId))) return 'The session to resume has an id that is not valid.'
  if (typeof run.prompt !== 'string' || !run.prompt.trim()) return 'The run has no request.'
  return null
}

export const QUESTION = 'LEGAN_QUESTION:'

export function questionOf(text = '') {
  const line = text.split('\n').map(l => l.trim()).findLast(l => l.startsWith(QUESTION))
  const question = line?.slice(QUESTION.length).trim()
  return question || null
}

export async function probeAgents(commands, scratch) {
  const agents = await Promise.all(Object.entries(AGENTS).map(async ([id, { name, defaultModel, signInCheck }]) => {
    if (!commands[id]) return null
    await mkdir(scratch, { recursive: true })
    const [versionOut, sandbox, signedOut] = await Promise.all([
      quiet(commands[id], ['--version']),
      id === 'codex' ? sandboxOf(commands[id], scratch) : { ok: true },
      signedOutOf(commands[id], signInCheck, scratch),
    ])
    const version = versionOut.stdout.match(/\d+\.\d+\.\d+/)?.[0]
    if (!version) return null
    const problem = signedOut ? 'signed_out' : sandbox.ok ? null : 'sandbox'
    return { id, name, version, model: defaultModel, ...(problem && { problem }), ...(sandbox.windows && { windowsSandbox: sandbox.windows }) }
  }))
  return agents.filter(Boolean)
}

export async function withModels(commands, agents, scratch, { timeout = MODEL_LIST_MS, signal } = {}) {
  return Promise.all(agents.map(async ({ models: _old, ...agent }) => {
    const models = await modelsOf(commands[agent.id], AGENTS[agent.id], scratch, timeout, signal)
    return { ...agent, ...(models.length && { models }) }
  }))
}

async function modelsOf(command, { modelList, signInCheck }, scratch, timeout, signal) {
  if (!modelList) return []
  const [list, signIn] = await Promise.all([quiet(command, modelList, scratch, timeout, signal), quiet(command, signInCheck, scratch, timeout, signal)])
  if (list.failed) return []
  const withKey = /api key/i.test(signIn.stdout + signIn.stderr)
  try {
    const { models } = JSON.parse(list.stdout)
    return models.filter(m => m?.visibility === 'list' && typeof m.slug === 'string' && MODEL.test(m.slug) && !(withKey && m.supported_in_api === false)).map(m => m.slug).slice(0, MAX_MODELS)
  } catch {
    return []
  }
}

async function signedOutOf(command, args, scratch) {
  const { failed, stdout, stderr } = await quiet(command, args, scratch)
  return failed && SIGNED_OUT.test(stdout + stderr)
}

export const WINDOWS_SANDBOXES = ['mxc', 'unelevated']

async function sandboxOf(command, scratch) {
  if (process.platform === 'win32') {
    const windows = await windowsSandboxOf(command, scratch)
    return { ok: !!windows, windows }
  }
  if (process.platform !== 'linux') return { ok: true }
  const { failed, stdout, stderr } = await quiet(command, ['sandbox', '--', 'true'], scratch)
  return { ok: !(failed && SANDBOX_OUTPUT.test(stdout + stderr)) }
}

async function windowsSandboxOf(command, scratch) {
  const workspace = join(scratch, '.sandbox-check')
  const inside = join(workspace, 'inside.txt')
  const outside = join(scratch, '.sandbox-escape.txt')
  const cmd = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'cmd.exe')
  const clean = () => Promise.all([rm(workspace, { recursive: true, force: true }), rm(outside, { force: true })])
  for (const mode of WINDOWS_SANDBOXES) {
    await clean()
    await mkdir(workspace, { recursive: true })
    const write = target => quiet(command, ['-c', `windows.sandbox=${mode}`, 'sandbox', '--permission-profile', ':workspace', '--', cmd, '/d', '/c', `echo legan> "${target}"`], workspace, 30000)
    await write(inside)
    await write(outside)
    const contained = existsSync(inside) && !existsSync(outside)
    await clean()
    if (contained) return mode
  }
  return null
}

export function quiet(command, args, cwd, timeout = 10000, signal) {
  return new Promise(ok => {
    const resolved = resolveCommand(command)
    if (!resolved) return ok({ failed: true, stdout: '', stderr: '' })
    const child = execFile(resolved.file, [...resolved.prefix, ...args], { cwd, timeout, signal, windowsHide: true, maxBuffer: 16 * 1024 * 1024 }, (error, stdout, stderr) => ok({ failed: !!error, stdout: String(stdout), stderr: String(stderr) }))
    child.stdin?.end()
  })
}

export async function computerName() {
  if (process.platform === 'darwin') {
    const { failed, stdout } = await quiet('scutil', ['--get', 'ComputerName'])
    if (!failed && stdout.trim()) return stdout.trim()
  }
  return hostname().replace(/\.local$/, '')
}

export async function systemName() {
  if (process.platform === 'linux') {
    const release = await readFile('/etc/os-release', 'utf8').catch(() => '')
    return /^PRETTY_NAME="?([^"\n]+)"?$/m.exec(release)?.[1] ?? 'Linux'
  }
  if (process.platform === 'darwin') return ('macOS ' + (await quiet('sw_vers', ['-productVersion'])).stdout).trim()
  return process.platform === 'win32' ? osVersion() || 'Windows' : process.platform
}
