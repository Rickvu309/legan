import { firstPart } from './cut.mjs'
import { redact } from './redact.mjs'

export const PROXY_VERSION = 1
export const PROTOCOL = 'legan-proxy'

export const LIMITS = {
  frame: 1024 * 1024,
  prompt: 2 * 1024 * 1024,
  pack: 200 * 1024 * 1024,
  tree: 1024 * 1024 * 1024,
  files: 100_000,
  patch: 100 * 1024 * 1024,
  line: 8 * 1024 * 1024,
}

export const TIMES = { pingMs: 5000, idleMs: 20000, beatMs: 5000, unheardMs: 60000, connectMs: 15000, handMs: 60000 }

const TYPES = ['ping', 'settings', 'prompt', 'pack', 'sent', 'ready', 'out', 'err', 'patch', 'closed', 'failed', 'stop']
const CODES = new Map(TYPES.map((type, code) => [type, code]))
const HEAD = 5
const CHUNK = 64 * 1024

export class ProxyFailure extends Error {
  constructor(reason, message, options) {
    super(message, options)
    this.reason = reason
  }
}

export const KNOWN = new Set([
  'proxy_unreachable', 'proxy_off', 'proxy_version', 'proxy_busy', 'proxy_cut', 'grant_refused', 'account_expired', 'account_signed_out', 'account_changed', 'account_unasked', 'account_unnamed', 'account_disconnected', 'account_folder',
  'machine_revoked', 'machine_offline', 'machine_paused', 'runner_outdated', 'agent_missing', 'agent_outdated', 'agent_signed_out', 'sandbox_unavailable', 'tree_too_large', 'patch_refused', 'change_holds_key', 'commit_missing', 'commit_gone', 'repo_missing', 'timed_out', 'legan_unreachable_there',
])

export const plain = (text, length = 1000, secrets = []) => firstPart(redact(String(text ?? ''), secrets).replace(/[\p{Cc}\p{Cf}]+/gu, ' ').trim(), length)

export function told({ reason, message }, otherwise, words, secrets) {
  return new ProxyFailure(KNOWN.has(reason) ? reason : otherwise, plain(message, 1000, secrets) || words)
}

export const lineTooLong = () => new ProxyFailure('proxy_cut', 'The agent on the other computer wrote a line that is too long to read, so the run was ended.')
export const cut = (message = 'The connection between the two computers was lost during the run.') => new ProxyFailure('proxy_cut', message)

export function createWire(socket, { pingMs = TIMES.pingMs, idleMs = TIMES.idleMs } = {}) {
  let drained = null
  const gone = new AbortController()
  socket.setNoDelay?.(true)
  socket.on('error', () => {})
  socket.once('close', () => gone.abort())
  if (socket.destroyed) gone.abort()

  async function put(type, payload = '') {
    if (gone.signal.aborted || !socket.writable) throw cut()
    const body = Buffer.isBuffer(payload) ? payload : Buffer.from(typeof payload === 'string' ? payload : JSON.stringify(payload))
    const head = Buffer.alloc(HEAD)
    head.writeUInt8(CODES.get(type), 0)
    head.writeUInt32BE(body.length, 1)
    socket.cork()
    socket.write(head)
    const free = socket.write(body)
    socket.uncork()
    if (free) return
    drained ??= new Promise((ok, no) => {
      const settle = act => () => {
        socket.off('drain', onDrain)
        gone.signal.removeEventListener('abort', onGone)
        drained = null
        act()
      }
      const onDrain = settle(ok)
      const onGone = settle(() => no(cut()))
      socket.once('drain', onDrain)
      gone.signal.addEventListener('abort', onGone, { once: true })
    })
    await drained
  }

  async function putAll(type, chunks) {
    for await (const chunk of chunks) {
      const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
      for (let at = 0; at < bytes.length; at += CHUNK) await put(type, bytes.subarray(at, at + CHUNK))
    }
  }

  async function* frames(first) {
    let held = first?.length ? [first] : []
    let size = first?.length ?? 0
    const take = length => {
      const whole = held.length === 1 ? held[0] : Buffer.concat(held)
      held = whole.length > length ? [whole.subarray(length)] : []
      size -= length
      return whole.subarray(0, length)
    }
    const input = socket[Symbol.asyncIterator]()
    let head = null
    for (;;) {
      if (!head && size >= HEAD) {
        const bytes = take(HEAD)
        head = { type: TYPES[bytes.readUInt8(0)], length: bytes.readUInt32BE(1) }
        if (!head.type || head.length > LIMITS.frame) throw cut('The other computer sent something Legan can’t read.')
      }
      if (head && size >= head.length) {
        const { type, length } = head
        head = null
        const payload = take(length)
        if (type !== 'ping') yield { type, payload }
        continue
      }
      let timer
      const quiet = new Promise((_, no) => { timer = setTimeout(() => no(cut()), idleMs) })
      let next
      try {
        next = await Promise.race([input.next(), quiet])
      } catch {
        socket.destroy()
        throw cut()
      } finally {
        clearTimeout(timer)
      }
      if (next.done) throw cut()
      held.push(next.value)
      size += next.value.length
    }
  }

  const beat = setInterval(() => {
    if (!drained) put('ping').catch(() => {})
  }, pingMs)
  beat.unref()
  gone.signal.addEventListener('abort', () => clearInterval(beat), { once: true })

  return { put, putAll, frames, gone: gone.signal, end: () => socket.end(), destroy: () => socket.destroy() }
}

export function readJson(payload) {
  try {
    const value = JSON.parse(payload.toString('utf8'))
    return value && typeof value === 'object' ? value : {}
  } catch {
    return {}
  }
}
