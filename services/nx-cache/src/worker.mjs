export const ROUTE = /^\/v1\/cache\/([A-Za-z0-9_-][A-Za-z0-9._-]{0,127})$/
export const MAX_BYTES = 100 * 1024 ** 2
export const ROLES = [
  ['main', 'MAIN_RW_TOKEN'],
  ['pr', 'PR_RW_TOKEN'],
  ['ro', 'LOCAL_RO_TOKEN'],
]
const READS = { main: ['main'], pr: ['main', 'pr'], ro: ['main'] }
const WRITES = { main: 'main', pr: 'pr', ro: null }
const CONFLICTS = { main: ['main'], pr: ['main', 'pr'] }
const OCTET = 'application/octet-stream'
const encoder = new TextEncoder()

const text = (status, body, headers = {}) => new Response(`${body}\n`, { status, headers: { 'content-type': 'text/plain', 'cache-control': 'no-store', ...headers } })

const digest = async value => new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(value)))

export function sameBytes(a, b) {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i]
  return diff === 0
}

export function bearer(header) {
  const match = /^Bearer ([\x21-\x7e]+)$/.exec(header ?? '')
  return match ? match[1] : null
}

export async function roleOf(header, env) {
  const token = bearer(header)
  if (!token) return null
  const presented = await digest(token)
  const matched = []
  for (const [role, name] of ROLES) {
    const expected = typeof env[name] === 'string' && env[name] ? env[name] : null
    const equal = sameBytes(presented, await digest(expected ?? `\0unset ${name}`))
    if (expected && equal) matched.push(role)
  }
  return matched.length === 1 ? matched[0] : null
}

async function read(bucket, role, hash) {
  for (const space of READS[role]) {
    const object = await bucket.get(`${space}/${hash}`)
    if (object) return new Response(object.body, { status: 200, headers: { 'content-type': OCTET, 'content-length': String(object.size), 'cache-control': 'no-store' } })
  }
  return text(404, 'not in the cache')
}

async function write(request, bucket, role, hash) {
  const space = WRITES[role]
  if (!space) return text(403, 'this token reads the cache only')
  if (!request.body) return text(400, 'an upload needs a body')
  const declared = request.headers.get('content-length')
  if (declared === null || !/^\d+$/.test(declared)) return text(411, 'an upload must state its Content-Length')
  const expected = Number(declared)
  if (expected > MAX_BYTES) return text(403, `an upload may be at most ${MAX_BYTES} bytes`)
  if (expected === 0) return text(400, 'an upload needs a body')
  for (const other of CONFLICTS[role]) {
    if (await bucket.head(`${other}/${hash}`)) return text(409, 'this hash is cached already, and entries never change')
  }
  const body = new Uint8Array(await request.arrayBuffer())
  if (body.byteLength !== expected) return text(400, 'upload size did not match Content-Length')
  await bucket.put(`${space}/${hash}`, body, { httpMetadata: { contentType: OCTET } })
  return text(200, 'stored')
}

export async function handle(request, env) {
  const hash = ROUTE.exec(new URL(request.url).pathname)?.[1]
  if (!hash) return text(404, 'not found')
  if (request.method !== 'GET' && request.method !== 'PUT') return text(405, 'only GET and PUT', { allow: 'GET, PUT' })
  const role = await roleOf(request.headers.get('authorization'), env)
  if (!role) return text(401, 'a valid Bearer token is required', { 'www-authenticate': 'Bearer' })
  return request.method === 'GET' ? read(env.CACHE, role, hash) : write(request, env.CACHE, role, hash)
}

export default { fetch: handle }
