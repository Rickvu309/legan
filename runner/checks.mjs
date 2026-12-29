import { writeFileSync } from 'node:fs'
import { StringDecoder } from 'node:string_decoder'
import { drained, keep } from './launch.mjs'
import { hiding } from './redact.mjs'

const HEAD_BYTES = 256 * 1024
const TAIL_BYTES = 768 * 1024
const MOST_BYTES = 16 * 1024 * 1024
const NO_INTERNET = /could not resolve|couldn't resolve|name resolution|name or service not known|nodename nor servname|getaddrinfo|ENOTFOUND|EAI_AGAIN|ENETUNREACH|network is unreachable|no such host|failed to lookup address|dial tcp|dns error|failed to establish a new connection/i
const SANDBOX_SAID = /^(?:bwrap|sandbox-exec): /m

const CLOSED = 'A command this check needs was not found where a build can look. If an install puts it there, as npm ci does, add the repository again with --install "<command>". If it is installed on this computer, open its folder to builds with --tools <folder>.'

function record(secrets) {
  const letters = new StringDecoder('utf8')
  const head = []
  let tail = []
  let headBytes = 0
  let tailBytes = 0
  let cut = 0
  const hider = hiding(letters, secrets)
  const keep = text => {
    const chunk = Buffer.from(text)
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
  }
  return {
    add: chunk => keep(hider.push(letters.write(chunk))),
    text() {
      keep(hider.push(letters.end()) + hider.end())
      return [Buffer.concat(head), ...(cut ? [Buffer.from(`\n[${cut} bytes left out here]\n`)] : []), Buffer.concat(tail)].map(String).join('')
    },
  }
}

async function ran({ file, args, cwd, env, helped }, { timeout, signal, onKept, receipts }, listen) {
  let record = null
  const kept = keep({ file, args, cwd, env, helped, receipts, onKept(one) { record = one; onKept?.(one) } })
  let timedOut = false
  const timer = setTimeout(() => { timedOut = true; kept.stop() }, timeout)
  signal.addEventListener('abort', kept.stop, { once: true })
  if (signal.aborted) kept.stop()
  listen(kept)
  const result = await drained(kept)
  if (helped && record) onKept?.({ ...record, left: result.left })
  clearTimeout(timer)
  signal.removeEventListener('abort', kept.stop)
  return { ...result, timedOut }
}

export async function capture(command, limits) {
  const said = { stdout: [], stderr: [] }
  let size = 0
  const { code, left, error, timedOut } = await ran(command, limits, ({ child, stop }) => {
    for (const [name, chunks] of Object.entries(said)) child[name].on('data', chunk => {
      size += chunk.length
      if (size > MOST_BYTES) stop()
      else chunks.push(chunk)
    })
  })
  const [stdout, stderr] = Object.values(said).map(chunks => String(Buffer.concat(chunks)))
  return { ok: code === 0 && !left && !timedOut && size <= MOST_BYTES, timedOut, stdout, stderr: error ?? (left ? 'Something it started could not be ended.' : size > MOST_BYTES ? '' : stderr) }
}

export function saveLog(log, text) {
  if (log === null) return
  if (typeof log === 'function') log(text)
  else writeFileSync(log, text, { mode: 0o600 })
}

export async function runCheck(command, { log, timeout, signal, clean, secrets = [], onKept, receipts }) {
  const output = log === null ? { add() {}, text: () => '' } : record(secrets)
  const { code, ms, left, error, timedOut } = await ran(command, { timeout, signal, onKept, receipts }, ({ child }) => {
    child.stdout.on('data', output.add)
    child.stderr.on('data', output.add)
  })
  const note = timedOut ? `\nStopped after ${Math.round(timeout / 1000)} seconds, the longest a check may take.\n` : error ? `Couldn't start the check: ${error}\n` : ''
  const text = output.text()
  let unsaved = null
  try {
    saveLog(log, clean(text + note))
  } catch (error) {
    unsaved = error.code ?? error.name
  }
  const status = error ? 'not_run' : timedOut ? 'timed_out' : code === 0 ? 'passed' : 'failed'
  return {
    status, exitCode: timedOut || error ? null : code, durationMs: error ? null : ms, needs: status === 'failed' && NO_INTERNET.test(text), unsaved, left,
    noSandbox: status === 'failed' && SANDBOX_SAID.test(text), ...((code === 126 || code === 127) && !timedOut && !error && { reason: CLOSED }),
  }
}
