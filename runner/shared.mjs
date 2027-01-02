import { createHash } from 'node:crypto'
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs'
import { homedir, hostname, userInfo } from 'node:os'
import { join } from 'node:path'
import { AGENTS } from './agents.mjs'
import { holds, nameProblem, real } from './reach.mjs'
import { checkedSource } from './source.mjs'
import { removeReal } from './real-files.mjs'
import { newer } from './update.mjs'

const SCOPE = /^[a-f0-9]{64}$/
const COMMIT = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/
const WORK = 'A shared computer runs builds, checks without the internet, and deliveries only.'
const ACCOUNT = 'A shared computer needs an AI address with a key or a local model.'
const TOOLS = 'A shared computer can’t open a tool folder that contains a registered repository or is inside one.'
const SCOPE_MISSING = 'Legan can’t tell who is using this shared computer, so the work didn’t start.'
const ENV = /^(?:LANG|LANGUAGE|LC_[A-Z]+|TERM|TZ)$/
const STARTUP = /^(?:LD_.*|DYLD_.*|BASH_ENV|ENV|NODE_OPTIONS|PYTHONPATH|PYTHONHOME|RUBYOPT|PERL5OPT|GIT_CONFIG.*)$/i

export const SHARED_HOME = '/run/legan-home'
export const SHARED_PATH = '/usr/bin:/bin:/usr/sbin:/sbin'
export const sharedStarter = job => typeof job?.shared?.starter === 'string' && SCOPE.test(job.shared.starter) ? job.shared.starter : null

export function sharedComputerNames() {
  const host = hostname()
  const names = [host, host.split('.')[0], homedir()]
  try {
    const user = userInfo()
    names.push(user.username, user.homedir)
    const account = readFileSync('/etc/passwd', 'utf8').split('\n').map(line => line.split(':')).find(fields => fields[0] === user.username && fields[2] === String(user.uid))
    if (account?.[4]) names.push(account[4].split(',')[0])
  } catch {}
  return [...new Set(names.filter(Boolean))]
}

const refusal = (reason, error) => ({ reason, error })

function usable({ agent, source, signIn, hub, job }, stored) {
  if (!source || signIn || hub || job.proxy || agent !== stored?.agent) return false
  try { return !!checkedSource(stored) } catch { return false }
}

export function sharedProblem(run, { mode, platform = process.platform, blocked = false, source, version } = {}) {
  const { job, agent } = run
  if (mode !== 'shared') return job && Object.hasOwn(job, 'shared') ? refusal('shared_scope', SCOPE_MISSING) : null
  if (!job) return refusal('shared_work', WORK)
  if (!sharedStarter(job)) return refusal('shared_scope', SCOPE_MISSING)
  if (platform !== 'linux') return refusal('shared_platform', 'Only Linux computers can be shared.')
  if (blocked) return refusal('shared_sandbox', 'A shared computer needs a working safety sandbox.')
  if (run.resumeSessionId || run.ask || run.sessionId) return refusal('shared_session', 'A shared computer starts each build with a new session.')
  if (job.action === 'deliver') return typeof job.requestedBy === 'string' && job.requestedBy.trim() ? null : refusal('shared_scope', SCOPE_MISSING)
  if (job.action === 'checks' && job.online === false && job.install === false && (!job.shown || Array.isArray(job.shown.checks) && job.shown.checks.every(check => check?.online === false))) return null
  if (job.action !== 'build') return refusal('shared_work', WORK)
  if (!usable(run, source)) return refusal('shared_account', ACCOUNT)
  const from = AGENTS[agent]?.sharedBuild?.from
  if (!from) return refusal('shared_agent', 'Use Claude Code or Codex for builds on a shared computer.')
  if (!version || newer(from, version)) return refusal('shared_agent', `Update ${AGENTS[agent].name} to ${from} or newer on this shared computer.`)
  return null
}

export async function clearSharedHomes(home) {
  const work = existsSync(home.work) ? readdirSync(home.work) : []
  const shared = work.filter(name => /^shared-(?:(?:order|kept)-[a-f0-9]{20}|(?:tried|ordered)-[a-f0-9]{32}\.json|packages-[a-f0-9]{20}-(?:[a-f0-9]{32}|(?:making|gone)-[a-f0-9]{12}))$/.test(name))
  await Promise.all([...['shared-homes', 'shared-code'].map(name => join(home.home, name)), ...shared.map(name => join(home.work, name))].map(removeReal))
}

export function sharedHome(home, starter) {
  if (typeof starter !== 'string' || !SCOPE.test(starter)) throw Object.assign(new Error(SCOPE_MISSING), { reason: 'shared_scope' })
  const root = realpathSync(home.home)
  const within = (parent, name) => {
    const folder = join(parent, name)
    if (!lstatSync(folder, { throwIfNoEntry: false })) mkdirSync(folder, { mode: 0o700 })
    if (!lstatSync(folder).isDirectory() || realpathSync(folder) !== folder) throw Object.assign(new Error('Legan can’t use this home on a shared computer.'), { reason: 'shared_home' })
    return folder
  }
  const folder = within(within(root, 'shared-homes'), starter)
  for (const name of ['.codex', '.claude', '.config', '.cache', '.local']) within(folder, name)
  const local = join(folder, '.local')
  for (const name of ['share', 'state']) within(local, name)
  return folder
}

export function sharedCode(home, starter, repository) {
  const root = join(home.home, 'shared-code')
  const name = commit => createHash('sha256').update(JSON.stringify([starter, repository, commit])).digest('hex')
  const record = commit => join(root, name(commit))
  const expected = commit => JSON.stringify([starter, repository, commit])
  const owns = commit => {
    if (typeof commit !== 'string' || !COMMIT.test(commit)) return false
    try { return readFileSync(record(commit), 'utf8') === expected(commit) } catch { return false }
  }
  return {
    require(commit) {
      if (!owns(commit)) throw Object.assign(new Error('This work can only use code saved for its starter on this shared computer.'), { reason: 'shared_code' })
    },
    keep(commit) {
      if (typeof commit !== 'string' || !COMMIT.test(commit)) throw new Error('The shared build has no commit to keep.')
      mkdirSync(root, { recursive: true, mode: 0o700 })
      try { writeFileSync(record(commit), expected(commit), { mode: 0o600, flag: 'wx' }) } catch (error) {
        if (error.code !== 'EEXIST' || !owns(commit)) throw error
      }
    },
  }
}

export function sharedTools(folders, repositories) {
  const registered = repositories.map(real).filter(Boolean)
  const tools = folders.map(real).filter(Boolean)
  if (tools.some(folder => registered.some(repo => holds(folder, repo) || holds(repo, folder)))) throw Object.assign(new Error(TOOLS), { reason: 'shared_tools' })
  return [...new Set(tools)]
}

export function sharedEnv(names = [], env = process.env) {
  const values = Object.fromEntries(Object.entries(env).filter(([name]) => ENV.test(name) || (names.includes(name) && !nameProblem(name) && !STARTUP.test(name))))
  return {
    ...values, PATH: SHARED_PATH, HOME: SHARED_HOME, CODEX_HOME: `${SHARED_HOME}/.codex`, CLAUDE_CONFIG_DIR: `${SHARED_HOME}/.claude`,
    XDG_CONFIG_HOME: `${SHARED_HOME}/.config`, XDG_DATA_HOME: `${SHARED_HOME}/.local/share`, XDG_STATE_HOME: `${SHARED_HOME}/.local/state`,
    XDG_CACHE_HOME: `${SHARED_HOME}/.cache`, XDG_RUNTIME_DIR: '/run/legan-user', TMPDIR: '/tmp', TMP: '/tmp', TEMP: '/tmp',
    GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', CI: 'true',
  }
}
