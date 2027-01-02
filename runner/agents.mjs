import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { devNull, homedir, hostname, version as osVersion } from 'node:os'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { readJsonLines } from './json-lines.mjs'
import { firstPart } from './cut.mjs'
import { ownEnv } from './git.mjs'
import { codexPrints } from './codex-app.mjs'
import { codexSignInNow } from './codex-sign-in.mjs'
import { OLDEST_GROK, grokDefaultModel, grokReason, grokStillLooks, grokThere, grokUse, grokVersion, probeGrok, probeGrokSoon } from './grok-account.mjs'
import { grokChatArgs, grokChatReach } from './grok-chat.mjs'
import { drained, keep, resolveCommand } from './launch.mjs'
import { untilStopped } from './left-programs.mjs'
import { closedNames, closedToCodex, folderProblem, folderSaid, holdingWork, installOf, leganHomes, leganInCodexPlace, namedEnv, openNames, openedToCodex, programFile, secretFiles, tempForRuns, toolFolders, workClosedIn } from './reach.mjs'
import { NAMES_OF_A_SOURCE, aroundProxies, hasProxies, settingsOfPerson } from './source.mjs'
import { usesOwnProvider } from './codex-app.mjs'
import { createCodexParser } from './codex-json.mjs'
import { openGrokHome } from './grok-home.mjs'
import { NOT_CHECKED, forgetConversation, keptAnswer, keptLastAsked, keptRequest, keptTrouble } from './grok-session.mjs'
import { createGrokParser, grokServiceFailed, grokTrouble } from './grok-json.mjs'
import { grokPrompt, isSigned } from './grok-prompt.mjs'
import { grokWallProblem } from './grok-wall.mjs'
import { QUESTION, withoutNoQuestion } from './limits.mjs'
import { CODEX_OPEN, codexDiagnostic } from './codex-open.mjs'
import { CLAUDE_OPEN } from './open-input.mjs'
import { hiding, redact, shownError } from './redact.mjs'
import { createStreamParser } from './stream-json.mjs'
import { skillsOff } from './turn-skills.mjs'
import { claudeTools as toolsInClaude, codexTools, givenTools, grokTools } from './tools.mjs'
import { isVersion } from './restart.mjs'
import { newer } from './update.mjs'
import { contained } from './sandbox.mjs'
import { SHARED_PATH, sharedHome } from './shared.mjs'
import { sharedSourceDoor } from './shared-network.mjs'

const TOOLS = ['Read', 'Write', 'Edit', 'Glob', 'Grep', 'WebSearch', 'WebFetch', 'TodoWrite']

const WEB_TOOLS = ['WebSearch', 'WebFetch']

const CLOSED_TOOLS = ['Read', 'Glob', 'Grep', 'TodoWrite']

const settingsOf = (own, source) => source ? source.settings(own) : JSON.stringify(own)

export const rightsOf = ({ mode, web }) => ({ chat: mode === 'chat', web: mode === undefined || (mode !== 'chat' && web === true) })

function claudeTools({ chat, closed, web }) {
  if (chat) return []
  if (closed) return CLOSED_TOOLS
  return web ? TOOLS : TOOLS.filter(tool => !WEB_TOOLS.includes(tool))
}

export function claudeArgs({ model = 'sonnet', sessionId, tools, closed = false, chat = false, web = true, grants = personalGrants(), source, newSession, fork = false } = {}) {
  const own = claudeTools({ chat, closed, web })
  const ownSetupOff = !!tools || closed || chat || !web
  const files = [settingsOfPerson()]
  return [
    '-p', '--output-format', 'stream-json', '--verbose', '--include-partial-messages', '--permission-mode', 'acceptEdits',
    '--tools', own.join(','), '--strict-mcp-config', '--setting-sources', 'user', '--allowedTools', [...own, ...(tools?.allow ?? [])].join(' '),
    ...(tools?.args ?? []),
    '--settings', settingsOf({ ...(ownSetupOff && { disableAllHooks: true }), ...tools?.settings, ...(tools && hasProxies(files) && { env: aroundProxies(['127.0.0.1'], files) }), permissions: inFolder(grants.added) }, source),
    ...(ownSetupOff ? ['--disable-slash-commands'] : []), ...(chat ? ['--no-session-persistence'] : []),
    '--model', model, ...(sessionId ? ['--resume', sessionId] : []), ...(fork ? ['--fork-session', '--session-id', newSession] : []),
  ]
}

const documentProfile = () => `legan_task_${randomUUID().replaceAll('-', '')}`

export const codexProfileOf = args => JSON.parse(args.find(arg => arg.startsWith('default_permissions=')).slice('default_permissions='.length))

const CODEX_CLOSED = ['features.apps=false', 'features.plugins=false', 'features.hooks=false', 'features.memories=false', 'notify=[]']
const CODEX_ALONE = ['shell_environment_policy.inherit="core"', 'project_doc_max_bytes=0', ...CODEX_CLOSED]
const CODEX_NO_SKILLS = ['skills.include_instructions=false']
const CODEX_NO_WEB = ['web_search="disabled"', 'features.browser_use=false', 'features.browser_use_external=false']

const settings = list => list.flatMap(setting => ['-c', setting])

export const shellTemp = temp => temp && process.platform === 'darwin' ? [`shell_environment_policy.set.TMPPREFIX=${JSON.stringify(join(temp, 'zsh'))}`] : []

const distrust = folder => `projects=${toml({ [folder]: { trust_level: 'untrusted' } })}`

export function codexArgs({ opens = false, model, sessionId, windowsSandbox, closed = false, web = true, task, reads = [], servers = null, source, temp = null, tools, fork = false, skills = [] }) {
  const off = servers?.length ? [`mcp_servers={${servers.map(name => `${JSON.stringify(name)}={enabled=false}`).join(',')}}`] : []
  const shared = [
    ...settings(['approval_policy="never"', 'model_reasoning_summary="detailed"', ...(windowsSandbox ? [`windows.sandbox=${windowsSandbox}`] : [])]),
    ...codexProfile(documentProfile(), reads, closed ? { [task]: 'read' } : { ':tmpdir': 'write', [task]: 'write' }),
    ...settings([distrust(task), ...CODEX_ALONE, ...skills, ...(closed || !web ? CODEX_NO_WEB : []), ...off, ...(closed ? [] : shellTemp(temp)), ...(source?.codex() ?? [])]), ...(tools?.args ?? []),
  ]
  if (opens) return [...shared, 'app-server']
  return [
    'exec', '-C', task, ...(sessionId ? [fork ? 'fork' : 'resume'] : []), '--json', '--skip-git-repo-check', '--ignore-rules', ...(servers ? [] : ['--ignore-user-config']),
    ...shared, ...(model ? ['-m', model] : []), ...(sessionId ? [sessionId] : []), '-',
  ]
}

function serverNames(listed) {
  try {
    const names = JSON.parse(listed).map(server => server.name)
    return names.every(name => typeof name === 'string') ? names : null
  } catch {
    return null
  }
}

async function codexReach({ command, cwd, signal, prompt, noSkills = null }) {
  const task = await realpath(cwd)
  const without = noSkills && await skillsOff(task, prompt, { named: noSkills, signal })
  const { failed, stdout } = await untilStopped(command, signal, () => quiet(command, [...settings([distrust(task), 'features.plugins=false']), 'mcp', 'list', '--json'], cwd, 30000))
  return { task, ...(without && { skills: [...CODEX_NO_SKILLS, ...without.settings], request: without.prompt + without.note, missedSkills: without.missed }), reads: installOf(command), servers: failed ? null : serverNames(stdout), temp: await realpath(await mkdtemp(join(tempForRuns(), 'legan-run-'))) }
}

const claudeEnv = () => ({
  CLAUDE_CODE_SAFE_MODE: process.env.CLAUDE_CODE_SAFE_MODE ?? '1',
  CLAUDE_CODE_ENABLE_FINE_GRAINED_TOOL_STREAMING: process.env.CLAUDE_CODE_ENABLE_FINE_GRAINED_TOOL_STREAMING ?? '1',
})

const GROK_READS = ['read_file', 'list_dir', 'grep', 'todo_write']
const GROK_WRITES = ['search_replace', 'write']

export function grokArgs({ model, sessionId, newSession, closed = false, web = true, fence = [], fork = false, tools }) {
  const searches = web && !closed
  return [
    '-p', '--verbatim', ...(sessionId ? ['-r', sessionId] : []), ...(fork ? ['--fork-session'] : []), ...(sessionId && !fork ? [] : ['-s', newSession]), '--output-format', 'streaming-json', '--permission-mode', 'dontAsk', '--no-memory', '--no-subagents', '--no-plan',
    '--tools', [...GROK_READS, ...(closed ? [] : GROK_WRITES), ...(searches ? ['web_search'] : [])].join(','),
    ...(closed ? [] : ['--allow', 'Edit', '--allow', 'Write']), ...(tools?.args ?? []), ...(searches ? [] : ['--disable-web-search']), ...(model ? ['--model', model] : []), ...fence,
  ]
}

async function grokReach({ newSession = randomUUID(), command, cwd, sessionId, prompt, model, web, closed, fork = false, tools, signal }) {
  const { env, args: fence, close, clears, ...place } = await openGrokHome({ command, cwd, conversation: fork ? newSession : sessionId ?? newSession, ...(fork && { copyOf: sessionId }), signed: isSigned(prompt), model, web: web && !closed, closed, tools: tools?.allow, signal })
  return { newSession, env, fence, close, clears, place }
}

async function grokReachOf({ given, ...run }) {
  let tools = given && !given.off ? grokTools(given, { place: { folder: run.cwd } }) : null
  const noAnswer = !!tools?.args && !await given.answers()
  if (tools?.off || noAnswer) tools = null
  return { ...await (run.chat ? grokChatReach : grokReach)({ ...run, tools }), noAnswer }
}

const grokParser = ({ source, ...options }) => createGrokParser({ ...options, source, reasonOf: message => grokReason(message, { source }) })

const GROK_UNHELD = {
  words: /^(?:warning: Deny rule .* matches no path|Error: --deny )/m,
  failure: { error: 'Legan can’t keep Grok Build inside the folder of this work on this computer, so Legan stopped the work. Choose another agent.', reason: 'sandbox_unavailable' },
}

const GROK_SHUT_OUT = 'Grok Build couldn’t write files in the folder of this work. Start the work again. If it happens again, choose another agent.'

const GROK_GOES_ON = {
  prompt: 'Your last answer in this conversation was cut off, and you have been started again. The request above, your finished steps and the files in this folder all stand. Only the sentence you were writing is lost. Look at what is done, do not do any of it a second time, and finish the request. If a step may have changed something outside this folder, read how it is now before you do it again. Do not mention the break, unless you can’t tell whether a step was done. Then say which one.',
  failure: { error: 'The Grok Build sign-in on this computer ran out while Legan worked, so this work ended. If it changed files, they were not sent. Sign in to Grok Build there again, then start the work again.', reason: 'account_signed_out' },
  refusal: { error: 'Grok Build’s service refused the sign-in on this computer, so this work ended. If it changed files, they were not sent. Sign in to Grok Build there again, then start the work again.', reason: 'account_expired' },
  unclear: { error: 'The Grok Build sign-in on this computer expired or was refused, and Legan couldn’t check whether Grok Build has your request, so this work ended. If it changed files, they were not sent. Send your request again.' },
  lastAsked: (home, sessionId) => sessionId ? keptLastAsked(home, sessionId) : -1,
  requestIs: grokRequestIs,
}

function grokRequestIs({ home, sessionId, last, said, answering, resumed }) {
  const found = keptRequest(home, sessionId, last, said)
  if (found !== 'missing') return found
  if (answering) return 'unclear'
  try {
    if (!resumed) forgetConversation(home, sessionId)
    return found
  } catch {
    return 'unclear'
  }
}

function grokSettles({ outcome, parse, reach, sessionId, source, since }) {
  const home = reach.env?.GROK_HOME
  if (outcome?.type === 'done') {
    const whole = parse.whole(keptAnswer(home, sessionId))
    const text = whole ?? `${outcome.text}\n\n${NOT_CHECKED}`
    Object.assign(outcome, { text: withoutNoQuestion(text) })
    return text
  }
  if (outcome?.type === 'failed' && (!outcome.reason || outcome.reason === 'source_unreachable')) {
    const cause = keptTrouble(home, sessionId, since)
    Object.assign(outcome, grokReason(cause, { source }) ?? (grokServiceFailed(cause) && { error: grokTrouble(cause, source) }))
  }
  return null
}

const FORKS_FROM = { codex: '0.177.3' }

export const AGENTS = {
  claude: { name: 'Claude Code', takesPictures: true, args: claudeArgs, reachOf: ({ fork }) => ({ grants: personalGrants(), ...(fork && { newSession: randomUUID() }) }), tools: toolsInClaude, parser: createStreamParser, defaultModel: 'sonnet', signInCheck: ['auth', 'status'], stopSignal: 'SIGINT', envOf: claudeEnv, open: CLAUDE_OPEN, sharedBuild: { from: '2.1.358', path: '/v1/messages', source: sharedClaudeSource, env: { CLAUDE_CODE_SAFE_MODE: '1' } } },
  codex: { name: 'Codex', takesPictures: true, args: codexArgs, reachOf: codexReach, leaveSkills: skillsOff, tools: codexTools, parser: createCodexParser, open: { ...CODEX_OPEN, profileOf: codexProfileOf, from: FORKS_FROM.codex }, signalDiagnostic: codexDiagnostic, defaultModel: null, signInCheck: ['login', 'status'], signInNow: codexSignInNow, modelList: ['debug', 'models'], outsideByVersion: true, sharedBuild: { from: '0.180.0', path: '/responses', source: sharedCodexSource, env: {} } },
  grok: { name: 'Grok Build', onlyOn: 'linux', args: run => run.chat ? grokChatArgs(run) : grokArgs(run), promptOf: grokPrompt, reachOf: grokReachOf, tools: grokTools, parser: grokParser, defaultModel: null, wall: grokWallProblem, versionOf: grokVersion, probe: probeGrokSoon, wholeProbe: probeGrok, probing: grokStillLooks, settles: grokSettles, stopSignal: 'SIGINT', endsAfterFailure: true, unheld: GROK_UNHELD, goesOn: GROK_GOES_ON, useOf: grokUse, shutOut: GROK_SHUT_OUT, saidAtLast: (said, source) => grokReason(said, { source }) ?? { error: grokTrouble(said, source) }, usualModel: grokDefaultModel, silentMs: 15 * 60 * 1000 },
}

export const worksOn = (agent, system = process.platform) => (AGENTS[agent].onlyOn ?? system) === system

export function toolsFor(run, door, reach) {
  const given = givenTools(run)
  return given?.off ? given : given && AGENTS[run.agent].tools({ allow: given.allow, get file() { return door.file } }, reach)
}

const EDIT_TOOLS = ['Read', 'Write', 'Edit', 'Glob', 'Grep', 'TodoWrite']
const OLDEST_IN_FOLDER = { claude: '2.1.319', codex: '0.139.0', grok: OLDEST_GROK }
const OLDEST_CODEX_ON_MAC = '0.156.0'
export const oldestOf = (agent, system = process.platform) => agent === 'codex' && system === 'darwin' ? OLDEST_CODEX_ON_MAC : OLDEST_IN_FOLDER[agent]
const OLDEST_BUILDER = '2.1.341'
const REPOSITORY_RULES = 'You are working in a Git repository for Legan. Read its AGENTS.md or CLAUDE.md first if it has one, and follow it. Leave your changes as files: Legan commits them after you finish, so do not commit, push or make branches. '
const WITH_COMMANDS = 'Your commands run in a sandbox. They can write only in this folder and have no network. Legan runs the checks of this repository after you finish.'
const withPackages = home => ` The packages of this repository are installed, so you can run its checks yourself. A tool that keeps its packages in the home folder finds them in ${home}: if it can't, put HOME=${home} in front of the command.`
const WITHOUT_COMMANDS = 'You can read and edit files, but you can not run commands here. Do not say that you ran or tested anything.'

export function personalSettings() {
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
  const added = list(settings.permissions?.additionalDirectories)
  const work = resolve(process.env.LEGAN_HOME || join(homedir(), '.legan'))
  const around = from => from.find(path => path === '/' || work === path || work.startsWith(`${path}/`)) ?? null
  const folders = [...new Set(added.map(grantedPath).filter(Boolean))]
  const loose = process.platform === 'win32' ? added[0] : added.find(folder => !grantedPath(folder))
  const unheld = loose === undefined ? around(folders) : loose || '""'
  return { added: folders, unheld }
}

function inFolder(granted, alsoDeny = []) {
  const deny = [...granted.flatMap(path => ['Read', 'Edit'].map(tool => `${tool}(/${path}/**)`)), ...alsoDeny]
  return { blockReadsOutsideWorkingDirectories: true, blockWritesOutsideWorkingDirectories: true, denyInsteadOfPrompting: true, ...(deny.length && { deny }) }
}

const versionIn = said => said.match(/\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.+-]{1,20})?/)?.[0]

const versionOf = async (command, cwd, signal) => versionIn((await quiet(command, ['--version'], cwd, 10000, signal)).stdout)

export const versionsNow = (agents, commands) => Promise.all(agents.map(async agent => {
  const version = AGENTS[agent.id]?.outsideByVersion && agent.version && commands[agent.id] && await versionOf(commands[agent.id])
  return version ? { ...agent, version } : agent
}))

export async function changedVersion({ agent, allowed, command, cwd, signal }) {
  const { name, outsideByVersion } = AGENTS[agent]
  if (!outsideByVersion) return null
  const version = await versionOf(command, cwd, signal)
  if (!version) return `Legan couldn’t see which version of ${name} is on this computer, so this work didn’t start. Try again.`
  return version === allowed ? null : `${name} on this computer is now version ${version}, and this work was given to ${allowed ? `version ${allowed}` : 'another version'}. So it didn’t start. Try again.`
}

export const forks = ({ id, version, noSandbox }) => !!version && !noSandbox && worksOn(id) && ![oldestOf(id), FORKS_FROM[id]].some(oldest => oldest && newer(oldest, version))

export function takesMessages({ id, version, noSandbox }, system = process.platform) {
  const open = AGENTS[id]?.open
  return !!open && !!version && (!open.from || isVersion(version)) && !noSandbox && worksOn(id) && (!open.systems || open.systems.includes(system)) && !newer(open.from ?? oldestOf(id), version)
}

export function opensFor(spec) {
  if (spec.opens !== true || spec.ask != null || spec.work || typeof spec.agent !== 'string') return false
  const open = AGENTS[spec.agent]?.open
  return !!open && (!open.accepts || open.accepts(spec))
}

export async function canOpen(run, command, reach, agent) {
  const open = AGENTS[run.agent].open
  if (!open.check) return true
  if (!agent || !takesMessages(agent)) return false
  const version = await versionOf(command, run.cwd, run.work.signal)
  return version === agent.version && open.check(reach)
}

const tooOld = (agent, version) => !version || newer(oldestOf(agent), version)

export function runProblem({ agent, version, cwd, grants, chat = false }) {
  const { name } = AGENTS[agent]
  if (chat && agent === 'codex') return `${name} can't answer a chat without reading files on this computer. Choose Claude Code, then send it again.`
  if (process.platform === 'win32' && !worksOn(agent)) return `Legan doesn’t work with ${name} on Windows. Choose another agent on this computer.`
  if (tooOld(agent, version)) return `${name} ${version ?? ''} is too old to be kept inside the folder of its work. Update it to ${oldestOf(agent)} or newer on this computer.`.replace('  ', ' ')
  if (agent !== 'claude') return null
  const { unheld, added } = grants ?? personalGrants()
  const folder = unheld ?? added.find(path => cwd === path || cwd?.startsWith(`${path}/`))
  return folder ? `Your own ${name} settings on this computer add the folder ${folder}, and Legan can't keep its work out of it. Remove it from ~/.claude/settings.json and start the work again.` : null
}

export const WITHOUT_OWN_SETTINGS = ['--setting-sources', '']

const givesFolder = place => `give Legan a folder outside ${place}: set LEGAN_HOME to it, then run a fresh command from Add computer in Legan (Router) in the same terminal. After that, remove the old computer in Legan (Router).`

export function buildProblem({ agent, version, commands, notArranged = null }) {
  const refused = (error, reason = 'sandbox_unavailable') => ({ error, reason })
  const { name } = AGENTS[agent]
  if (process.platform === 'win32') return refused('Legan builds in repositories on Linux and macOS.')
  if (agent === 'codex' && !commands) return refused(notArranged ?? `${name} works only through commands, and the safety sandbox for them can't start on this computer. Use Claude Code here, or fix the sandbox.`)
  const oldest = agent === 'codex' ? oldestOf(agent) : OLDEST_BUILDER
  if (!version || newer(oldest, version)) return refused(`${name} ${version ?? ''} is too old to be kept inside the build folder. Update it to ${oldest} or newer on this computer.`.replace('  ', ' '), 'agent_outdated')
  const place = agent === 'claude' && commands ? workClosedIn() : null
  return place && refused(`Legan's own folder on this computer is in ${place}, where sign-ins are kept. Legan keeps that closed to ${name}, so a build with it can't read its own work. Use Codex, or ${givesFolder(place)}`, 'computer_folder')
}

const NO_SITES = ['WebFetch(domain:*)']

function claudeSettings(commands, reads, alsoDeny, names, source, folder) {
  return {
    disableAllHooks: true,
    permissions: inFolder([], [...NO_SITES, ...alsoDeny]),
    ...(commands && {
      sandbox: {
        enabled: true, failIfUnavailable: true, autoAllowBashIfSandboxed: true, allowUnsandboxedCommands: false,
        enableWeakerNestedSandbox: false, enableWeakerNetworkIsolation: false, allowNestedUserNamespaces: false, allowAppleEvents: false,
        filesystem: { disabled: false, denyRead: leganHomes(), allowRead: [...new Set([...reads, folder])] },
        credentials: {
          preset: 'standard',
          files: secretFiles().map(path => ({ path, mode: 'deny' })),
          envVars: [...new Set([...closedNames(names, buildEnv('claude', process.env, source)), ...(source ? NAMES_OF_A_SOURCE : [])])].map(name => ({ name, mode: 'deny' })),
        },
        network: { strictAllowlist: true, allowAllUnixSockets: false },
      },
    }),
  }
}

const toml = value => typeof value === 'string' ? JSON.stringify(value) : `{${Object.entries(value).map(([key, inner]) => `${JSON.stringify(key)}=${toml(inner)}`).join(',')}}`

function codexProfile(name, reads, own) {
  const files = { ':minimal': 'read', ...Object.fromEntries([...openedToCodex(), ...reads].map(path => [path, 'read'])), ...own, ...Object.fromEntries(closedToCodex(reads).map(path => [path, 'deny'])) }
  return settings([`default_permissions="${name}"`, `permissions.${name}.filesystem=${toml(files)}`, `permissions.${name}.network.enabled=false`])
}

export const PACKAGE_HOMES = {
  GOPATH: 'go', CARGO_HOME: '.cargo', GRADLE_USER_HOME: '.gradle', NUGET_PACKAGES: '.nuget/packages', COMPOSER_HOME: '.composer', BUNDLE_USER_HOME: '.bundle', PUB_CACHE: '.pub-cache', MIX_HOME: '.mix', HEX_HOME: '.hex',
}

export const packageEnv = home => home ? {
  XDG_CACHE_HOME: join(home, '.cache'), GOCACHE: join(home, '.cache/go-build'), ...Object.fromEntries(Object.entries(PACKAGE_HOMES).map(([name, folder]) => [name, join(home, folder)]).filter(([, folder]) => existsSync(folder))),
} : {}

const WITHOUT_OWN_GIT = `shell_environment_policy.set.GIT_CONFIG_GLOBAL=${JSON.stringify(devNull)}`
const SHARED_KEY = '/run/legan-model-key'

function sharedCodexSource(source, address) {
  return { codex: () => source.codex({ at: address, keyAt: SHARED_KEY }) }
}

function sharedClaudeSource(source, address) {
  return {
    env: source.env,
    settings: own => JSON.stringify({
      ...own, apiKeyHelper: `/usr/bin/cat ${SHARED_KEY}`, env: { ANTHROPIC_BASE_URL: address, CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' },
      permissions: { ...own.permissions, deny: [...own.permissions.deny ?? [], `Read(//${SHARED_KEY.slice(1)})`, 'Read(//proc/**)'] },
      sandbox: { ...own.sandbox, filesystem: { ...own.sandbox.filesystem, denyRead: [...own.sandbox.filesystem.denyRead, SHARED_KEY, '/proc'] } },
    }),
  }
}

export const codexBuild = ({ model, folder, profile, own, images = [] }) => [
  'exec', '--json', '--skip-git-repo-check', '--ephemeral', '--ignore-user-config', '--ignore-rules', ...settings(['approval_policy="never"', 'model_reasoning_summary="detailed"']),
  ...profile, ...settings([distrust(folder), ...CODEX_CLOSED, ...CODEX_NO_SKILLS, ...CODEX_NO_WEB, WITHOUT_OWN_GIT, ...own]), ...(model ? ['-m', model] : []), ...images.map(file => `--image=${file}`), '-',
]

export function buildArgs({ agent, model, skills = [], commands = false, reads = [], alsoDeny = [], names = [], packages = null, source, folder, temp = null, shared = false, pictures = null }) {
  const open = [...names, ...Object.keys(packageEnv(packages)), ...(shellTemp(temp).length ? ['TMPPREFIX'] : [])]
  if (agent === 'codex') {
    if (!commands) throw Object.assign(new Error('Codex works only through commands, and they have no sandbox here.'), { reason: 'sandbox_unavailable' })
    const ownFiles = { ':tmpdir': 'write', ':workspace_roots': { '.': 'write' } }
    const profile = shared ? settings(['default_permissions="legan_build"', `permissions.legan_build.filesystem=${toml({ ':minimal': 'read', ...Object.fromEntries(reads.map(path => [path, 'read'])), ...ownFiles, [SHARED_KEY]: 'deny' })}`, 'permissions.legan_build.network.enabled=false']) : codexProfile('legan_build', reads, ownFiles)
    return codexBuild({
      model, folder, profile, images: pictures?.files,
      own: [
        'shell_environment_policy.inherit="all"', `shell_environment_policy.include_only=${JSON.stringify([...new Set([...openNames(), ...open, 'GIT_CONFIG_GLOBAL'])])}`, ...(source?.codex() ?? []), ...shellTemp(temp),
        ...skills, ...Object.entries(packageEnv(packages)).map(([name, home]) => `shell_environment_policy.set.${name}=${JSON.stringify(home)}`), ...(packages ? [`developer_instructions=${JSON.stringify(withPackages(packages).trim())}`] : []),
      ],
    })
  }
  return [
    '-p', '--output-format', 'stream-json', '--verbose', '--include-partial-messages', '--permission-mode', 'acceptEdits', '--no-session-persistence',
    '--tools', [...EDIT_TOOLS, ...(commands ? ['Bash'] : [])].join(','), '--strict-mcp-config', ...WITHOUT_OWN_SETTINGS,
    ...(pictures ? ['--add-dir', pictures.folder] : []),
    '--settings', settingsOf(claudeSettings(commands, reads, alsoDeny, open, source, folder), source), '--append-system-prompt', REPOSITORY_RULES + (commands ? WITH_COMMANDS + (packages ? withPackages(packages) : '') : WITHOUT_COMMANDS),
    '--model', model ?? AGENTS.claude.defaultModel,
  ]
}

export const buildEnv = (agent, env = process.env, source = null) => ({ ...namedEnv(ownEnv(source ? source.env(env) : env)), ...AGENTS[agent].envOf?.(), ...(agent === 'claude' && { CLAUDE_CODE_SAFE_MODE: '1' }) })

export function localAgent({ commands, sandboxed, killGraceMs, source, onKept, refusalIn = () => null, shared }) {
  return async ({ agent, model, prompt, cwd, reads = [], names = [], packages = null, pictures = null, temp, signal, secrets = [], onLine, onStderr }) => {
    const { name, stopSignal } = AGENTS[agent]
    const folder = await realpath(cwd)
    signal.throwIfAborted()
    const found = resolveCommand(commands[agent])
    if (!found) throw new Error(`Couldn't start ${name}: it isn't installed on this computer in a way Legan can start.`)
    const { settings: skills = [], prompt: request = prompt, missed } = (shared ? { settings: ['skills.config=[]', 'features.multi_agent=false', 'features.shell_snapshot=false'] } : await AGENTS[agent].leaveSkills?.(folder, prompt, { signal })) ?? {}
    if (missed) onStderr(`Not every folder with Codex skills could be read: ${missed}\n`)
    const buildReads = shared || agent === 'codex' ? [...reads, ...installOf(commands[agent])] : reads
    const common = { agent, model, skills, commands: sandboxed, names, packages, reads: buildReads, source, folder, temp, pictures }
    let door
    let start
    let kept
    try {
      if (shared) {
        const supports = AGENTS[agent].sharedBuild
        if (!supports || !source?.shared || !sandboxed) throw Object.assign(new Error('A shared build needs a supported agent, an AI address, and the safety sandbox.'), { reason: 'shared_sandbox' })
        const program = programFile(found.file)
        if (!program) throw new Error(`Couldn't start ${name}: it isn't installed on this computer in a way Legan can start.`)
        const { address, keyFile } = source.shared
        door = await sharedSourceDoor(address, temp, supports.path)
        signal.throwIfAborted()
        const args = buildArgs({ ...common, shared: true, source: supports.source(source, door.address) })
        start = contained(`${door.start}exec "$@"`, {
          folder, temp, ownHome: sharedHome(shared.home, shared.starter), reads: [...buildReads, program, process.execPath], writes: [temp], shared: true, nested: true, sharedFiles: [[keyFile, SHARED_KEY]],
          words: [program, ...found.prefix, ...args], names, env: { ...packageEnv(packages), ...supports.env, PATH: `${dirname(process.execPath)}:${SHARED_PATH}` },
        })
      } else {
        const args = buildArgs(common)
        start = { file: found.file, args: [...found.prefix, ...args], cwd, env: { ...buildEnv(agent, process.env, source), ...packageEnv(packages), ...(agent === 'codex' && temp && { TMPDIR: temp }) } }
      }
      kept = keep({ ...start, stdin: 'pipe', stopSignal: stopSignal ?? 'SIGTERM', graceMs: killGraceMs, onKept(record) { source?.usedBy(record.child.pid); onKept(record) } })
    } catch (error) {
      door?.close()
      throw error
    }
    let stderr = ''
    signal.addEventListener('abort', kept.stop, { once: true })
    let refused = null
    readJsonLines(kept.child.stdout, line => {
      if (refused) return
      refused = refusalIn(line)
      if (refused) return kept.stop()
      if (source?.refuses(line)) kept.stop()
      onLine(line)
    })
    kept.child.stderr.on('data', chunk => {
      stderr = hiding(kept.child, secrets).tail(chunk, 2000)
      onStderr(String(chunk))
    })
    kept.child.stdin.end(request)
    const { code, signal: killedBy, error, left } = await drained(kept).finally(() => door?.close())
    signal.removeEventListener('abort', kept.stop)
    if (refused) throw Object.assign(new Error(refused.error), { reason: refused.reason })
    if (error) throw new Error(`Couldn't start ${name}: ${shownError(error, { secrets })}`)
    return { code, signal: killedBy, stderr, left }
  }
}

const SIGNED_OUT = /"loggedIn"\s*:\s*false|not logged in|not signed in/i

export const MODEL = /^(?=.{1,100}$)[a-z0-9][a-z0-9._:-]*(?:\/[a-z0-9][a-z0-9._:-]*)*$/i
const MODEL_LIST_MS = 5000
const MAX_MODELS = 50
const SESSION_ID = /^[a-z0-9][a-z0-9-]{7,63}$/i

export function invalidRun(run, secrets) {
  if (!Object.hasOwn(AGENTS, run.agent)) return 'Legan runs work with Claude Code, Codex or Grok Build.'
  if (run.model != null && !(typeof run.model === 'string' && MODEL.test(run.model))) return `"${firstPart(redact(String(run.model), secrets), 40)}" is not a model name.`
  if (run.resumeSessionId != null && !(typeof run.resumeSessionId === 'string' && SESSION_ID.test(run.resumeSessionId))) return 'The session to resume has an id that is not valid.'
  if (typeof run.prompt !== 'string' || !run.prompt.trim()) return 'The run has no request.'
  return null
}

export function questionOf(text = '') {
  const line = withoutNoQuestion(text).split('\n').map(l => l.trim()).findLast(l => l.startsWith(QUESTION))
  const question = line?.slice(QUESTION.length).trim()
  return question || null
}

const MOST_BYTES = 96 * 1024
export function agentFolderProblem(agent, command = agent) {
  if (process.platform === 'win32') return null
  const found = folderProblem(agent)
  if (found) return found
  if (AGENTS[agent].probe) return null
  const place = agent === 'codex' && leganInCodexPlace()
  if (place) return { problem: 'codex_folder', error: `Legan's own folder on this computer is in ${place}, and Codex can always read that. Legan can't close it to Codex, so it starts no work with Codex here. Use Claude Code, or ${givesFolder(place)}` }
  const args = buildArgs({ agent, commands: true, folder: homedir(), reads: agent === 'codex' ? [...toolFolders(), ...installOf(command)] : toolFolders() })
  if (args.every(arg => Buffer.byteLength(arg) <= MOST_BYTES)) return null
  const [name, owner] = holdingWork(agent)
  const own = owner === agent
  return { problem: own ? 'own_folder' : 'system_folder', error: folderSaid(name, own ? agent : null, AGENTS[agent].name, 'a folder that holds too many other files') }
}

export async function probeAgents(commands, scratch, { open = () => true, whole = false, wallProblem } = {}) {
  const agents = await Promise.all(Object.entries(AGENTS).map(async ([id, { name, defaultModel, signInCheck, probe, wholeProbe, wall, versionOf }]) => {
    if (!commands[id]) return null
    if (!open(id)) return process.platform !== 'win32' && grokThere(commands[id]) ? { id, name, held: true } : null
    await mkdir(scratch, { recursive: true })
    const shut = wall && await (wallProblem ?? wall)()
    if (shut) {
      const version = await versionOf(commands[id], grokFolder(scratch))
      return version ? { id, name, version, model: defaultModel, problem: shut.problem } : null
    }
    if (probe) return ownProbe({ id, name, model: defaultModel }, await (whole ? wholeProbe : probe)({ command: commands[id], scratch: grokFolder(scratch) }))
    const [versionOut, sandbox, signedOut] = await Promise.all([
      quiet(commands[id], ['--version']),
      id === 'codex' ? sandboxOf(commands[id], scratch) : { ok: true },
      signedOutOf(commands[id], signInCheck, scratch),
    ])
    const version = versionIn(versionOut.stdout)
    if (!version) return null
    const ownProvider = signedOut && id === 'codex' && await usesOwnProvider(commands[id], scratch)
    const problem = agentFolderProblem(id, commands[id])?.problem ?? (signedOut && ownProvider === false ? 'signed_out' : sandbox.ok || tooOld(id, version) ? null : 'sandbox')
    return { id, name, version, model: defaultModel, ...(problem && { problem }), ...(!sandbox.ok && { noSandbox: true }), ...(ownProvider !== false && { ownProvider }), ...(id === 'claude' && process.platform !== 'win32' && personalGrants().unheld && { settings: 'too_wide' }), ...(sandbox.windows && { windowsSandbox: sandbox.windows }) }
  }))
  return agents.filter(Boolean)
}

const grokFolder = scratch => join(scratch, '..', 'grok')

function ownProbe(agent, found) {
  if (!found) return null
  const { models = [], problem, ...seen } = found
  const known = models.filter(name => MODEL.test(name)).slice(0, MAX_MODELS)
  const wrong = agentFolderProblem(agent.id)?.problem ?? problem
  return { ...agent, ...seen, ...(wrong && { problem: wrong }), ...(known.length && { models: known }) }
}

export async function withModels(commands, agents, scratch, { timeout = MODEL_LIST_MS, signal } = {}) {
  const late = Object.keys(AGENTS).filter(id => commands[id] && AGENTS[id].probing?.(commands[id]))
  const found = await Promise.all(late.map(async id => ownProbe({ id, name: AGENTS[id].name, model: AGENTS[id].defaultModel }, await AGENTS[id].wholeProbe({ command: commands[id], scratch: grokFolder(scratch) }))))
  const seen = [...agents.filter(({ id }) => !late.includes(id)), ...found.filter(Boolean)]
  return Promise.all(seen.map(async ({ models: old, ...agent }) => {
    if (AGENTS[agent.id].probe) return { ...agent, ...(old && { models: old }) }
    const models = agent.ownProvider ? [] : await modelsOf(commands[agent.id], AGENTS[agent.id], scratch, timeout, signal)
    return { ...agent, ...(models.length && { models }) }
  }))
}

async function modelsOf(command, { modelList, signInCheck }, scratch, timeout, signal) {
  if (!modelList) return []
  const [list, signIn] = await Promise.all([codexPrints(command, modelList, scratch, { answerMs: timeout, signal }), quiet(command, signInCheck, scratch, timeout, signal)])
  if (list === null) return []
  const withKey = /api key/i.test(signIn.stdout + signIn.stderr)
  try {
    const { models } = JSON.parse(list)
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
  const windows = process.platform === 'win32'
  const shell = windows ? [join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'cmd.exe'), '/d', '/c'] : ['/bin/sh', '-c']
  for (const mode of windows ? WINDOWS_SANDBOXES : [null]) {
    const around = await realpath(await mkdtemp(join(scratch, '.sandbox-check-')))
    const [task, secret, escape] = ['task', 'secret.txt', 'escape.txt'].map(name => join(around, name))
    const inside = join(task, 'inside.txt')
    const run = line => {
      const profile = documentProfile()
      const args = [...settings(mode ? [`windows.sandbox=${mode}`] : []), ...codexProfile(profile, installOf(command), { [task]: 'write' }), 'sandbox', '-P', profile, '--', ...shell]
      return quiet(command, [...args, line], task, 30000)
    }
    try {
      await mkdir(task)
      await writeFile(secret, 'outside')
      await run(`echo legan> "${inside}"`)
      if (!existsSync(inside)) continue
      const [read] = await Promise.all([run(`${windows ? 'type' : 'cat'} "${secret}"`), run(`echo legan> "${escape}"`)])
      if (!read.stdout.includes('outside') && !existsSync(escape)) return { ok: true, windows: mode }
    } finally {
      await rm(around, { recursive: true, force: true })
    }
  }
  return { ok: false }
}

const DEAF_MS = 1000

export function quiet(command, args, cwd, timeout = 10000, signal) {
  return new Promise(ok => {
    const resolved = resolveCommand(command)
    if (!resolved) return ok({ failed: true, stdout: '', stderr: '' })
    const child = execFile(resolved.file, [...resolved.prefix, ...args], { cwd, timeout, signal, windowsHide: true, maxBuffer: 16 * 1024 * 1024 }, (error, stdout, stderr) => ok({ failed: !!error, stdout: String(stdout), stderr: String(stderr) }))
    const last = setTimeout(() => child.kill('SIGKILL'), timeout + DEAF_MS).unref()
    child.once('exit', () => clearTimeout(last))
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
