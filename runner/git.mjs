import { execFile } from 'node:child_process'
import { devNull } from 'node:os'
import { firstPart } from './cut.mjs'
import { redact } from './redact.mjs'

const SETTINGS = { 'core.hooksPath': devNull, 'core.fsmonitor': 'false', 'gc.auto': '0', 'maintenance.auto': 'false' }
export const settingsInEnv = Object.fromEntries([['GIT_CONFIG_COUNT', String(Object.keys(SETTINGS).length)], ...Object.entries(SETTINGS).flatMap(([key, value], n) => [[`GIT_CONFIG_KEY_${n}`, key], [`GIT_CONFIG_VALUE_${n}`, value]])])
const QUIET = Object.entries(SETTINGS).flatMap(([key, value]) => ['-c', `${key}=${value}`])
const MAX_OUTPUT = 256 * 1024 * 1024

export const ownEnv = (env = process.env) => Object.fromEntries(Object.entries(env).filter(([name]) => !/^GIT_/i.test(name)))

export function git(args, { cwd, env, timeout = 30000, signal, encoding = 'utf8', input, maxBuffer = MAX_OUTPUT } = {}) {
  return new Promise(ok => {
    const options = {
      cwd, timeout, signal, encoding, windowsHide: true, maxBuffer, killSignal: 'SIGKILL',
      env: { ...ownEnv(), GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never', SSH_ASKPASS_REQUIRE: 'never', LC_ALL: 'C', ...env },
    }
    const child = execFile('git', [...QUIET, ...args], options, (error, stdout, stderr) => {
      ok({ ok: !error, missing: error?.code === 'ENOENT', tooLong: error?.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER', timedOut: !!error?.killed && !signal?.aborted, stdout, stderr: String(stderr) })
    })
    child.stdin?.on('error', () => {})
    child.stdin?.end(input)
  })
}

const BRANCHES = 'refs/heads/legan/'
const KEPT = 'refs/legan/'

async function buildRefs(folder, options) {
  const { ok, stdout } = await git(['for-each-ref', '--format=%(objectname) %(refname)', BRANCHES, KEPT], { cwd: folder, ...options })
  const refs = ok ? stdout.split('\n').filter(Boolean).map(line => line.split(' ')) : []
  const under = prefix => new Map(refs.filter(([, ref]) => ref.startsWith(prefix)).map(([commit, ref]) => [ref.slice(prefix.length), commit]))
  return { ok, branches: under(BRANCHES), kept: under(KEPT) }
}

export async function builtCommits(folder, options) {
  const { ok, branches, kept } = await buildRefs(folder, options)
  return ok ? new Set([...branches].flatMap(([name, tip]) => [tip, kept.get(name) ?? tip])) : null
}

export const builtHere = async (folder, commit, options) => !!(await builtCommits(folder, options))?.has(commit)

export async function keepBuilt(folder, branch, commit) {
  const { branches, kept } = await buildRefs(folder)
  const stale = [...kept].filter(([name]) => !branches.has(name))
  if (stale.length) {
    const input = stale.map(([name, tip]) => `delete ${KEPT}${name}\0${tip}\0`).join('')
    const { ok } = await git(['update-ref', '--no-deref', '--stdin', '-z'], { cwd: folder, input })
    if (!ok) for (const [name, tip] of stale) await git(['update-ref', '--no-deref', '-d', `${KEPT}${name}`, tip], { cwd: folder })
  }
  await git(['update-ref', `refs/${branch}`, commit], { cwd: folder })
}

export const gitSaid = stderr => lastLine(redact(stderr).split('\n').filter(line => /^(?:fatal|error|ERROR|ssh|remote|kex_exchange_identification):/.test(line)).join('\n')) || lastLine(stderr)

export function lastLine(text) {
  const line = redact(text).trim().split('\n').findLast(line => line.trim())?.trim() ?? ''
  return line.length > 300 ? firstPart(line, 300).replace(/\S+$/, '').trim() || '[too long to show]' : line
}

const BRANCH = /^legan\/[a-z0-9](?:[a-z0-9_-]|\.(?!\.|$|lock$))*$/i
export const isBuildBranch = name => typeof name === 'string' && name.length <= 100 && BRANCH.test(name)

export function branchOf({ key, attempt, branch }) {
  const own = `legan/${key.toLowerCase()}-attempt-${attempt}`
  return isBuildBranch(branch) && branch.startsWith(`${own}-`) && /^[a-z0-9]{4,12}$/.test(branch.slice(own.length + 1)) ? branch : own
}
