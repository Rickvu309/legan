import { spawn } from 'node:child_process'
import { closeSync, openSync } from 'node:fs'

export const programFor = new WeakMap()

export function runProgram(command, args, { cwd, env, timeout, log, input }) {
  if (!log && input === undefined) {
    const answer = programFor.get(env)?.(command, args, cwd, timeout)
    if (answer) return Promise.resolve(answer)
  }
  return new Promise(resolve => {
    const fd = log ? openSync(log, 'a', 0o600) : 'ignore'
    let stdout = ''
    const child = spawn(command, args, { cwd, env, stdio: [input === undefined ? 'ignore' : 'pipe', log ? fd : 'pipe', log ? fd : 'pipe'] })
    if (input !== undefined) {
      child.stdin.on('error', () => {})
      child.stdin.end(input)
    }
    if (!log) child.stdout.on('data', chunk => { stdout += chunk })
    const timer = setTimeout(() => child.kill('SIGKILL'), timeout)
    const done = result => {
      clearTimeout(timer)
      if (log) closeSync(fd)
      resolve({ ...result, stdout })
    }
    child.on('error', error => done({ code: null, missing: error.code === 'ENOENT', reason: error.code }))
    child.on('close', (code, signal) => done(signal === 'SIGKILL' ? { code: null, reason: `no answer within ${Math.round(timeout / 1000)}s` } : { code }))
  })
}
