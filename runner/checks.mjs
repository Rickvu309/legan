import { execFile, spawn } from 'node:child_process'
import { writeFileSync } from 'node:fs'

const HEAD_BYTES = 256 * 1024
const TAIL_BYTES = 768 * 1024
const NO_INTERNET = /could not resolve|couldn't resolve|name resolution|name or service not known|nodename nor servname|getaddrinfo|ENOTFOUND|EAI_AGAIN|ENETUNREACH|network is unreachable|no such host|failed to lookup address|dial tcp|dns error|failed to establish a new connection/i

const CLOSED = 'A command this check needs was not found where a build can look. If an install puts it there, as npm ci does, add the repository again with --install "<command>". If it is installed on this computer, open its folder to builds with --tools <folder>.'

function record() {
  const head = []
  let tail = []
  let headBytes = 0
  let tailBytes = 0
  let cut = 0
  return {
    add(chunk) {
      if (headBytes < HEAD_BYTES) {
        head.push(chunk)
        headBytes += chunk.length
        return
      }
      tail.push(chunk)
      tailBytes += chunk.length
      while (tailBytes - tail[0].length >= TAIL_BYTES) {
        tailBytes -= tail[0].length
        cut += tail.shift().length
      }
    },
    text: () => [Buffer.concat(head), ...(cut ? [Buffer.from(`\n[${cut} bytes left out here]\n`)] : []), Buffer.concat(tail)].map(String).join(''),
  }
}

export function capture({ file, args, cwd, env }, { timeout, signal }) {
  return new Promise(ok => {
    execFile(file, args, { cwd, env, timeout, signal, killSignal: 'SIGKILL', maxBuffer: 16 * 1024 * 1024 }, (error, stdout, stderr) => ok({ ok: !error, timedOut: !!error?.killed && !signal.aborted, stdout, stderr })).stdin.end()
  })
}

export function runCheck({ file, args, cwd, env }, { log, timeout, signal, clean }) {
  const output = record()
  const began = performance.now()
  return new Promise(ok => {
    const child = spawn(file, args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'], detached: true })
    let timedOut = false
    let broken = null
    const kill = () => { try { process.kill(-child.pid, 'SIGKILL') } catch {} }
    const timer = setTimeout(() => { timedOut = true; kill() }, timeout)
    signal.addEventListener('abort', kill, { once: true })
    if (signal.aborted) kill()
    child.stdout.on('data', output.add)
    child.stderr.on('data', output.add)
    child.on('error', error => { broken = error })
    child.on('close', code => {
      clearTimeout(timer)
      signal.removeEventListener('abort', kill)
      kill()
      const note = timedOut ? `\nStopped after ${Math.round(timeout / 1000)} seconds, the longest a check may take.\n` : broken ? `Couldn't start the check: ${broken.message}\n` : ''
      const text = output.text()
      let unsaved = null
      try {
        writeFileSync(log, clean(text + note), { mode: 0o600 })
      } catch (error) {
        unsaved = error.code ?? error.name
      }
      const status = broken ? 'not_run' : timedOut ? 'timed_out' : code === 0 ? 'passed' : 'failed'
      ok({ status, exitCode: timedOut || broken ? null : code, durationMs: broken ? null : Math.round(performance.now() - began), needs: status === 'failed' && NO_INTERNET.test(text), unsaved, ...((code === 126 || code === 127) && !timedOut && !broken && { reason: CLOSED }) })
    })
  })
}
