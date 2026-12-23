import { execFile } from 'node:child_process'
import { devNull } from 'node:os'

const SETTINGS = { 'core.hooksPath': devNull, 'core.fsmonitor': 'false', 'gc.auto': '0', 'maintenance.auto': 'false' }
export const settingsInEnv = Object.fromEntries([['GIT_CONFIG_COUNT', String(Object.keys(SETTINGS).length)], ...Object.entries(SETTINGS).flatMap(([key, value], n) => [[`GIT_CONFIG_KEY_${n}`, key], [`GIT_CONFIG_VALUE_${n}`, value]])])
const QUIET = Object.entries(SETTINGS).flatMap(([key, value]) => ['-c', `${key}=${value}`])
const MAX_OUTPUT = 256 * 1024 * 1024

export const ownEnv = (env = process.env) => Object.fromEntries(Object.entries(env).filter(([name]) => !/^GIT_/i.test(name)))

export function git(args, { cwd, env, timeout = 30000, signal, encoding = 'utf8' } = {}) {
  return new Promise(ok => {
    const options = {
      cwd, timeout, signal, encoding, windowsHide: true, maxBuffer: MAX_OUTPUT, killSignal: 'SIGKILL',
      env: { ...ownEnv(), GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never', SSH_ASKPASS_REQUIRE: 'never', LC_ALL: 'C', ...env },
    }
    const child = execFile('git', [...QUIET, ...args], options, (error, stdout, stderr) => {
      ok({ ok: !error, missing: error?.code === 'ENOENT', tooLong: error?.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER', timedOut: !!error?.killed && !signal?.aborted, stdout, stderr: String(stderr) })
    })
    child.stdin?.end()
  })
}

export async function builtHere(folder, commit, options) {
  const { ok, stdout } = await git(['for-each-ref', '--count=1', '--format=%(refname)', `--points-at=${commit}`, 'refs/heads/legan/'], { cwd: folder, ...options })
  return ok && stdout.trim() !== ''
}

export const gitSaid = stderr => lastLine(stderr.split('\n').filter(line => /^(?:fatal|error|ERROR|ssh|remote|kex_exchange_identification):/.test(line)).join('\n')) || lastLine(stderr)

export const lastLine = text => text.trim().split('\n').findLast(line => line.trim())?.trim().slice(0, 300) ?? ''

const BRANCH = /^legan\/[a-z0-9](?:[a-z0-9_-]|\.(?!\.|$|lock$))*$/i
export const isBuildBranch = name => typeof name === 'string' && name.length <= 100 && BRANCH.test(name)

export function branchOf({ key, attempt, branch }) {
  const own = `legan/${key.toLowerCase()}-attempt-${attempt}`
  return isBuildBranch(branch) && branch.startsWith(`${own}-`) && /^[a-z0-9]{4,12}$/.test(branch.slice(own.length + 1)) ? branch : own
}
