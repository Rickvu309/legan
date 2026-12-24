import { execFile } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { mkdir, readFile, rm } from 'node:fs/promises'
import { homedir, hostname, version as osVersion } from 'node:os'
import { isAbsolute, join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { ownEnv } from './git.mjs'
import { endTree, launch, resolveCommand } from './launch.mjs'
import { installOf, secretFiles, secretNames } from './reach.mjs'
import { SANDBOX_OUTPUT, createCodexParser } from './codex-json.mjs'
import { createStreamParser } from './stream-json.mjs'
import { newer } from './update.mjs'

const TOOLS = ['Read', 'Write', 'Edit', 'Glob', 'Grep', 'WebSearch', 'WebFetch', 'TodoWrite']

const CLOSED_TOOLS = ['Read', 'Glob', 'Grep', 'TodoWrite']

const DECK_SERVER = JSON.stringify({ mcpServers: { legan: { type: 'http', url: '${LEGAN_TOOLS_URL}', headers: { Authorization: 'Bearer ${LEGAN_TOOLS_TOKEN}' } } } })

export function claudeArgs({ model = 'sonnet', sessionId, tools, closed = false, grants = personalGrants() } = {}) {
  const own = closed ? CLOSED_TOOLS : TOOLS
  const ownSetupOff = !!tools || closed
  return [
    '-p', '--output-format', 'stream-json', '--verbose', '--include-partial-messages', '--permission-mode', 'acceptEdits',
    '--tools', own.join(','), '--strict-mcp-config', '--setting-sources', 'user', '--allowedTools', [...own, ...(tools?.allow ?? [])].join(' '),
    ...(tools ? ['--mcp-config', DECK_SERVER] : []),
    '--settings', JSON.stringify({ ...(ownSetupOff && { disableAllHooks: true }), permissions: inFolder(grants.added) }),
    ...(ownSetupOff ? ['--disable-slash-commands'] : []),
    '--model', model, ...(sessionId ? ['--resume', sessionId] : []),
  ]
}

const CODEX_CLOSED = ['--ignore-user-config', '--ignore-rules', ...['web_search="disabled"', 'sandbox_workspace_write.network_access=false', 'features.apps=false', 'features.browser_use=false', 'features.browser_use_external=false'].flatMap(setting => ['-c', setting])]

export function codexArgs({ model, sessionId, windowsSandbox, closed = false } = {}) {
  const sandbox = closed ? 'read-only' : 'workspace-write'
  const shared = [
    '--json', '--skip-git-repo-check', '-c', 'approval_policy="never"', '-c', 'model_reasoning_summary="detailed"',
    ...(windowsSandbox ? ['-c', `windows.sandbox=${windowsSandbox}`] : []), ...(closed ? CODEX_CLOSED : []), ...(model ? ['-m', model] : []),
  ]
  return sessionId
    ? ['exec', 'resume', ...shared, '-c', `sandbox_mode="${sandbox}"`, sessionId, '-']
    : ['exec', ...shared, '--sandbox', sandbox, '-']
}

const claudeEnv = () => ({
  CLAUDE_CODE_SAFE_MODE: process.env.CLAUDE_CODE_SAFE_MODE ?? '1',
  CLAUDE_CODE_ENABLE_FINE_GRAINED_TOOL_STREAMING: process.env.CLAUDE_CODE_ENABLE_FINE_GRAINED_TOOL_STREAMING ?? '1',
})

export const AGENTS = {
  claude: { name: 'Claude Code', args: claudeArgs, grantsOf: personalGrants, parser: createStreamParser, defaultModel: 'sonnet', signInCheck: ['auth', 'status'], stopSignal: 'SIGINT', envOf: claudeEnv },
  codex: { name: 'Codex', args: codexArgs, parser: createCodexParser, defaultModel: null, signInCheck: ['login', 'status'], modelList: ['debug', 'models'] },
}

const ownSafeMode = () => /^(1|true|yes|on)$/i.test(process.env.CLAUDE_CODE_SAFE_MODE ?? '')

export function toolsOf(run, server) {
  const { path, token, allow } = run.tools ?? {}
  if (ownSafeMode() || run.agent !== 'claude' || typeof path !== 'string' || !path.startsWith('/') || typeof token !== 'string') return null
  if (!Array.isArray(allow) || !allow.every(name => /^mcp__legan__[a-z_]+$/.test(name))) return null
  return { allow, env: { CLAUDE_CODE_SAFE_MODE: process.env.CLAUDE_CODE_SAFE_MODE, CLAUDE_CODE_DISABLE_CLAUDE_MDS: '1', LEGAN_TOOLS_URL: server + path, LEGAN_TOOLS_TOKEN: token } }
}

const EDIT_TOOLS = ['Read', 'Write', 'Edit', 'Glob', 'Grep', 'TodoWrite']
const OLDEST_IN_FOLDER = '2.1.319'
const OLDEST_BUILDER = '2.1.341'
const REPOSITORY_RULES = 'You are working in a Git repository for Legan. Read its AGENTS.md or CLAUDE.md first if it has one, and follow it. Leave your changes as files: Legan commits them after you finish, so do not commit, push or make branches. '
const WITH_COMMANDS = 'Your commands run in a sandbox. They can write only in this folder and have no network. Legan runs the checks of this repository after you finish.'
const withPackages = home => ` The packages of this repository are installed, so you can run its checks yourself. A tool that keeps its packages in the home folder finds them in ${home}: if it can't, put HOME=${home} in front of the command.`
const WITHOUT_COMMANDS = 'You can read and edit files, but you can not run commands here. Do not say that you ran or tested anything.'

function personalSettings() {
  try {
    return JSON.parse(readFileSync(join(process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude'), 'settings.json'), 'utf8')) ?? {}
  } catch {
    return {}
  }
}

const list = value => Array.isArray(value) ? value.filter(item => typeof item === 'string') : []

function grantedPath(written) {
  const plain = written.replace(/^\/\//, '/').replace(/^~(?=\/|$)/, homedir())
  if (!isAbsolute(plain)) return null
  const fixed = plain.split('/')
  const glob = fixed.findIndex(part => /[*?[]/.test(part))
  return resolve(glob < 0 ? plain : fixed.slice(0, glob).join('/') || '/')
}

export function personalGrants(settings = personalSettings()) {
  const permissions = settings.permissions ?? {}
  const sandbox = settings.sandbox ?? {}
  const added = list(permissions.additionalDirectories)
  const written = [
    ...list(sandbox.filesystem?.allowWrite), ...added,
    ...list(permissions.allow).map(rule => /^(?:Edit|Write|MultiEdit|NotebookEdit)\((.+)\)$/.exec(rule)?.[1]).filter(Boolean),
  ]
  const paths = [...new Set(written.map(grantedPath).filter(Boolean))]
  const work = resolve(process.env.LEGAN_HOME || join(homedir(), '.legan'))
  const around = from => from.find(path => path === '/' || work === path || work.startsWith(`${path}/`)) ?? null
  const folders = [...new Set(added.map(grantedPath).filter(Boolean))]
  const loose = process.platform === 'win32' ? added[0] : added.find(folder => !grantedPath(folder))
  const unheld = loose === undefined ? around(folders) : loose || '""'
  return { paths, commands: list(sandbox.excludedCommands), added: folders, unheld, tooWide: unheld ?? around(paths) ?? list(sandbox.network?.allowUnixSockets).find(Boolean) ?? null }
}

function inFolder(granted, alsoDeny = []) {
  const deny = [...granted.flatMap(path => ['Read', 'Edit'].map(tool => `${tool}(/${path}/**)`)), ...alsoDeny]
  return { blockReadsOutsideWorkingDirectories: true, blockWritesOutsideWorkingDirectories: true, denyInsteadOfPrompting: true, ...(deny.length && { deny }) }
}

export function runProblem({ agent, version, cwd, grants }) {
  if (agent !== 'claude') return null
  const { name } = AGENTS[agent]
  if (!version || newer(OLDEST_IN_FOLDER, version)) return `${name} ${version ?? ''} is too old to be kept inside the folder of its work. Update it to ${OLDEST_IN_FOLDER} or newer on this computer.`.replace('  ', ' ')
  const { unheld, added } = grants ?? personalGrants()
  const folder = unheld ?? added.find(path => cwd === path || cwd?.startsWith(`${path}/`))
  return folder ? `Your own ${name} settings on this computer add the folder ${folder}, and Legan can't keep its work out of it. Remove it from ~/.claude/settings.json and start the work again.` : null
}

export function buildProblem({ agent, version, commands }) {
  const refused = (error, reason = 'sandbox_unavailable') => ({ error, reason })
  const { name } = AGENTS[agent]
  if (process.platform === 'win32') return refused('Legan builds in repositories on Linux and macOS. On Windows it does document work only.')
  if (agent === 'codex') return commands ? null : refused(`${name} works only through commands, and the safety sandbox for them can't start on this computer. Use Claude Code here, or fix the sandbox.`)
  if (!version || newer(OLDEST_BUILDER, version)) return refused(`${name} ${version ?? ''} is too old to be kept inside the build folder. Update it to ${OLDEST_BUILDER} or newer on this computer.`.replace('  ', ' '), 'agent_outdated')
  const { tooWide } = personalGrants()
  return tooWide ? refused(`Your own ${name} settings on this computer give it access to ${tooWide}, which reaches outside the build folder. Remove that from ~/.claude/settings.json to build with Legan.`) : null
}

function claudeSettings(commands, reads, alsoDeny) {
  const grants = personalGrants()
  return {
    disableAllHooks: true,
    permissions: inFolder(grants.paths, [...grants.commands.map(command => `Bash(${command})`), ...alsoDeny]),
    ...(commands && {
      sandbox: {
        enabled: true, failIfUnavailable: true, autoAllowBashIfSandboxed: true, allowUnsandboxedCommands: false,
        enableWeakerNestedSandbox: false, enableWeakerNetworkIsolation: false, allowNestedUserNamespaces: false, allowAppleEvents: false,
        filesystem: { disabled: false, allowRead: reads, denyWrite: grants.paths },
        credentials: {
          preset: 'standard',
          files: secretFiles().map(path => ({ path, mode: 'deny' })),
          envVars: secretNames().map(name => ({ name, mode: 'deny' })),
        },
        network: { strictAllowlist: true, allowAllUnixSockets: false },
      },
    }),
  }
}

function codexProfile(reads) {
  const files = { ':minimal': 'read', ...Object.fromEntries(['/usr', '/opt', '/nix'].filter(path => existsSync(path)).map(path => [path, 'read'])), ...Object.fromEntries(reads.map(path => [path, 'read'])), ':tmpdir': 'write' }
  const table = Object.entries(files).map(([path, may]) => `${JSON.stringify(path)}=${JSON.stringify(may)}`).join(',')
  return ['default_permissions="legan_build"', `permissions.legan_build.filesystem={${table},":workspace_roots"={"."="write"}}`, 'permissions.legan_build.network.enabled=false'].flatMap(setting => ['-c', setting])
}

const PACKAGE_HOMES = {
  GOPATH: 'go', CARGO_HOME: '.cargo', GRADLE_USER_HOME: '.gradle', NUGET_PACKAGES: '.nuget/packages', COMPOSER_HOME: '.composer', BUNDLE_USER_HOME: '.bundle', PUB_CACHE: '.pub-cache', MIX_HOME: '.mix', HEX_HOME: '.hex',
}

export const packageEnv = home => home ? {
  XDG_CACHE_HOME: join(home, '.cache'), ...Object.fromEntries(Object.entries(PACKAGE_HOMES).map(([name, folder]) => [name, join(home, folder)]).filter(([, folder]) => existsSync(folder))),
} : {}

export function buildArgs({ agent, model, commands = false, reads = [], alsoDeny = [], packages = null }) {
  if (agent === 'codex') {
    if (!commands) throw Object.assign(new Error('Codex works only through commands, and they have no sandbox here.'), { reason: 'sandbox_unavailable' })
    return [
      'exec', '--json', '--skip-git-repo-check', '--ephemeral', '--ignore-user-config', '--ignore-rules', '-c', 'approval_policy="never"', '-c', 'model_reasoning_summary="detailed"',
      ...codexProfile(reads), '-c', 'shell_environment_policy.inherit="core"',
      ...Object.entries(packageEnv(packages)).flatMap(([name, folder]) => ['-c', `shell_environment_policy.set.${name}=${JSON.stringify(folder)}`]), ...(packages ? ['-c', `developer_instructions=${JSON.stringify(withPackages(packages).trim())}`] : []),
      ...(model ? ['-m', model] : []), '-',
    ]
  }
  return [
    '-p', '--output-format', 'stream-json', '--verbose', '--include-partial-messages', '--permission-mode', 'acceptEdits', '--no-session-persistence',
    '--tools', [...EDIT_TOOLS, ...(commands ? ['Bash'] : [])].join(','), '--strict-mcp-config', '--setting-sources', 'user',
    '--settings', JSON.stringify(claudeSettings(commands, reads, alsoDeny)), '--append-system-prompt', REPOSITORY_RULES + (commands ? WITH_COMMANDS + (packages ? withPackages(packages) : '') : WITHOUT_COMMANDS),
    '--model', model ?? AGENTS.claude.defaultModel,
  ]
}

export const buildEnv = (agent, env = process.env) => ({ ...ownEnv(env), ...AGENTS[agent].envOf?.(), ...(agent === 'claude' && { CLAUDE_CODE_SAFE_MODE: '1' }) })

export function localAgent({ commands, sandboxed, killGraceMs, onSpawn = () => {} }) {
  return ({ agent, model, prompt, cwd, reads = [], packages = null, temp, signal, onLine, onStderr }) => new Promise((ok, no) => {
    const { name, stopSignal } = AGENTS[agent]
    signal.throwIfAborted()
    const launched = launch(commands[agent], buildArgs({ agent, model, commands: sandboxed, packages, reads: agent === 'codex' ? [...reads, ...installOf(commands[agent])] : reads }), { cwd, stdio: ['pipe', 'pipe', 'pipe'], env: { ...buildEnv(agent), ...packageEnv(packages), ...(agent === 'codex' && temp && { TMPDIR: temp }) } })
    if (!launched) throw new Error(`Couldn't start ${name}: it isn't installed on this computer in a way Legan can start.`)
    const { child, identity } = launched
    const stop = () => endTree(child, killGraceMs, stopSignal)
    let stderr = ''
    signal.addEventListener('abort', stop, { once: true })
    child.once('error', error => no(new Error(`Couldn't start ${name}: ${error.message}`)))
    createInterface({ input: child.stdout }).on('line', onLine)
    child.stderr.on('data', chunk => {
      stderr = (stderr + chunk).slice(-2000)
      onStderr(String(chunk))
    })
    child.stdin.on('error', () => {})
    child.stdin.end(prompt)
    if (child.pid) onSpawn(child, identity)
    child.once('close', (code, killedBy) => {
      signal.removeEventListener('abort', stop)
      ok({ code, signal: killedBy, stderr })
    })
  })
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
