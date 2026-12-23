import { taskOrigin } from './addresses.js'

export const MAX_EMAIL_BYTES = 20 * 1024 * 1024
const MAX_HEADER_BYTES = 256 * 1024
export const TOO_LARGE_REPLY = 'This message is larger than 20 MB, so Legan did not accept it. Send smaller files, or upload them in the Legan app.'

const encoder = new TextEncoder()
const hex = buffer => [...new Uint8Array(buffer)].map(byte => byte.toString(16).padStart(2, '0')).join('')

export async function signature(secret, timestamp, from, to, rawSize, body) {
  const bodyHash = hex(await crypto.subtle.digest('SHA-256', body))
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  return hex(await crypto.subtle.sign('HMAC', key, encoder.encode(`v1\n${timestamp}\n${from}\n${to}\n${rawSize}\n${bodyHash}`)))
}

function headerEnd(bytes) {
  for (let i = 0; i + 1 < bytes.length; i++) {
    if (bytes[i] !== 10) continue
    if (bytes[i + 1] === 10) return i + 2
    if (bytes[i + 1] === 13 && bytes[i + 2] === 10) return i + 3
  }
  return -1
}

async function readAll(stream, cap) {
  const reader = stream.getReader()
  const chunks = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    chunks.push(value)
    size += value.byteLength
    if (size > cap) {
      await reader.cancel()
      return { bytes: join(chunks, size), complete: false }
    }
  }
  return { bytes: join(chunks, size), complete: true }
}

function join(chunks, size) {
  const out = new Uint8Array(size)
  let at = 0
  for (const chunk of chunks) {
    out.set(chunk, at)
    at += chunk.byteLength
  }
  return out
}

function headerBlock(bytes) {
  const end = headerEnd(bytes.subarray(0, MAX_HEADER_BYTES))
  return bytes.slice(0, end === -1 ? Math.min(bytes.length, MAX_HEADER_BYTES) : end)
}

export async function handleEmail(message, env) {
  const origin = (env.BACKEND_ORIGIN || '').trim()
  const secret = env.CHANNELS_EMAIL_SECRET || ''
  if (!origin || !secret) throw new Error('Task email is not connected to the backend yet')

  const declared = Number(message.rawSize) || 0
  const cap = declared > MAX_EMAIL_BYTES ? MAX_HEADER_BYTES : MAX_EMAIL_BYTES
  const { bytes, complete } = await readAll(message.raw, cap)
  const tooLarge = !complete || declared > MAX_EMAIL_BYTES || bytes.byteLength > MAX_EMAIL_BYTES
  const body = tooLarge ? headerBlock(bytes) : bytes
  const rawSize = tooLarge ? Math.max(declared, bytes.byteLength, MAX_EMAIL_BYTES + 1) : bytes.byteLength

  const timestamp = String(Math.floor(Date.now() / 1000))
  const headers = new Headers({
    'content-type': 'message/rfc822',
    'x-legan-envelope-from': message.from,
    'x-legan-envelope-to': message.to,
    'x-legan-raw-size': String(rawSize),
    'x-legan-timestamp': timestamp,
    'x-legan-signature': 'v1=' + (await signature(secret, timestamp, message.from, message.to, rawSize, body)),
  })
  if (env.EDGE_SECRET) headers.set('x-legan-edge', env.EDGE_SECRET)
  const task = taskOrigin(env)
  if (task) headers.set('x-legan-origin', task)

  const res = await fetch(new URL('/api/channels/email/inbound', origin), { method: 'POST', headers, body, redirect: 'manual' })
  if (res.status !== 200 && res.status !== 202) throw new Error(`The backend answered ${res.status}`)
  if (tooLarge) message.setReject(TOO_LARGE_REPLY)
}
