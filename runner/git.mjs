import { execFile } from 'node:child_process'
import { devNull } from 'node:os'

const QUIET = ['-c', `core.hooksPath=${devNull}`, '-c', 'core.fsmonitor=false', '-c', 'gc.auto=0', '-c', 'maintenance.auto=false']
const MAX_OUTPUT = 256 * 1024 * 1024

export const ownEnv = (env = process.env) => Object.fromEntries(Object.entries(env).filter(([name]) => !/^GIT_/i.test(name)))

export function git(args, { cwd, env, timeout = 30000, signal, encoding = 'utf8' } = {}) {
  return new Promise(ok => {
    const options = {
      cwd, timeout, signal, encoding, windowsHide: true, maxBuffer: MAX_OUTPUT, killSignal: 'SIGKILL',
      env: { ...ownEnv(), GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never', SSH_ASKPASS_REQUIRE: 'never', LC_ALL: 'C', ...env },
    }
    const child = execFile('git', [...QUIET, ...args], options, (error, stdout, stderr) => {
      ok({ ok: !error, missing: error?.code === 'ENOENT', timedOut: !!error?.killed && !signal?.aborted, stdout, stderr: String(stderr) })
    })
    child.stdin?.end()
  })
}

export const lastLine = text => text.trim().split('\n').findLast(line => line.trim())?.trim().slice(0, 300) ?? ''

export async function builtHere(folder, commit, options) {
  const { ok, stdout } = await git(['for-each-ref', '--count=1', '--format=%(refname)', `--points-at=${commit}`, 'refs/heads/legan/'], { cwd: folder, ...options })
  return ok && stdout.trim() !== ''
}
