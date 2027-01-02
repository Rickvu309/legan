import { toolEnv } from '../release/run.mjs'
import { spawn } from 'node:child_process'
import { lastSaid } from './said.mjs'

export class SetupError extends Error {}

export const MINUTE = 60_000

export function railway(args, { env, timeoutMs }) {
  return new Promise((resolve, reject) => {
    const child = spawn('railway', args, { env: toolEnv(env, 'railway'), stdio: ['ignore', 'pipe', 'pipe'] })
    let stdout = ''
    let stderr = ''
    let timedOut = false
    child.stdout.setEncoding('utf8').on('data', chunk => { stdout += chunk })
    child.stderr.setEncoding('utf8').on('data', chunk => { stderr += chunk })
    const timer = setTimeout(() => {
      timedOut = true
      child.kill('SIGKILL')
    }, timeoutMs)
    child.on('error', error => {
      clearTimeout(timer)
      if (error.code === 'ENOENT') reject(new SetupError('The railway CLI is not on PATH. Install it and sign in as docs/LEGAN-DEPLOY.md says under Tools.'))
      else reject(error)
    })
    child.on('close', code => {
      clearTimeout(timer)
      resolve({ code, stdout, stderr, timedOut })
    })
  })
}

export const remoteScript = (script, args = []) =>
  `echo ${Buffer.from(script).toString('base64')} | base64 -d | sh${args.length ? ` -s -- ${args.join(' ')}` : ''}`

export const sshArgs = (service, script, args, target = []) => ['ssh', ...target, '--service', service, '--', remoteScript(script, args)]

export const downloadArgs = (volume, remote, local, target = []) => ['volume', ...target, 'files', '--volume', volume, 'download', remote, local]

export function failure(what, result, minutes) {
  const said = lastSaid(result.stdout, result.stderr)
  if (result.timedOut) return `${what} did not finish within ${minutes} minutes${said}`
  return `${what} exited with ${result.code}${said}`
}
