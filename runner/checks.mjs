import { spawn } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { redact } from './redact.mjs'

const HEAD_BYTES = 256 * 1024
const TAIL_BYTES = 768 * 1024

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

export function runCheck({ file, args, cwd, env }, { log, timeout, signal, secrets }) {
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
      writeFileSync(log, redact(output.text() + note, secrets), { mode: 0o600 })
      const status = broken ? 'not_run' : timedOut ? 'timed_out' : code === 0 ? 'passed' : 'failed'
      ok({ status, exitCode: timedOut || broken ? null : code, durationMs: broken ? null : Math.round(performance.now() - began), ...(code === 127 && !timedOut && !broken && { reason: 'A command this check needs was not found on this computer.' }) })
    })
  })
}
