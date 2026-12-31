import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { appendFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { START_MS } from './tools.mjs'

const PATH = '/tools'
const VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26']
const [NEWEST] = VERSIONS
const HEADERS = { accept: 'application/json', 'content-type': 'application/json' }
const note = one => { if (process.env.LEGAN_DOOR_LOG) appendFileSync(process.env.LEGAN_DOOR_LOG, `${JSON.stringify({ at: Date.now(), ...one })}\n`) }

async function textOf(req) {
  const parts = []
  for await (const part of req) parts.push(part)
  return Buffer.concat(parts).toString()
}

export function grokToolsDoor({ url, key }) {
  const own = randomBytes(24).toString('base64url')
  const over = new AbortController()
  const ask = (body, signal, version) => fetch(url, { method: 'POST', headers: { ...HEADERS, authorization: `Bearer ${key}`, ...(version && { 'mcp-protocol-version': version }) }, body, redirect: 'error', signal: AbortSignal.any([over.signal, signal]) })
  const early = async (method, params) => {
    const from = Date.now()
    try {
      const answer = await ask(JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), AbortSignal.timeout(START_MS))
      const { result } = answer.ok ? await answer.json() : {}
      note({ early: method, ms: Date.now() - from, ok: !!result })
      return result
    } catch (error) { note({ early: method, ms: Date.now() - from, error: String(error) }) }
  }
  const known = { initialize: early('initialize', { protocolVersion: NEWEST, capabilities: {}, clientInfo: { name: 'legan-runner', version: '1' } }), 'tools/list': early('tools/list', {}) }
  const server = createServer(async (req, res) => {
    const from = Date.now()
    const say = (status, value) => {
      if (!res.headersSent) res.writeHead(status, value && { 'content-type': 'application/json' }).end(value && JSON.stringify(value))
    }
    const { host, origin, authorization } = req.headers
    if (req.url !== PATH || authorization !== `Bearer ${own}` || origin || host !== `127.0.0.1:${req.socket.localPort}` && !server.isInside) {
      note({ refused: req.url, method: req.method, host, origin, auth: !!authorization })
      return say(403)
    }
    const agent = req.headers['user-agent']
    if (req.method !== 'POST') { note({ http: req.method, agent }); return say(405) }
    const left = new AbortController()
    res.on('close', () => left.abort())
    try {
      const text = await textOf(req)
      const { id, method, params } = JSON.parse(text)
      const version = params?.protocolVersion ?? req.headers['mcp-protocol-version']
      const done = way => note({ method, way, version, agent, ms: Date.now() - from, ...(method === 'tools/call' && { name: params?.name }) })
      if (id === undefined) { done('door'); return say(202) }
      if (method === 'server/discover') { done('door'); return say(200, { jsonrpc: '2.0', id, error: { code: -32601, message: `${method} is not available here.` } }) }
      const result = Object.hasOwn(known, method) && (method !== 'initialize' || VERSIONS.includes(params?.protocolVersion)) ? await known[method] : null
      if (result) { done('door'); return say(200, { jsonrpc: '2.0', id, result: method === 'initialize' ? { ...result, protocolVersion: version } : result }) }
      const answer = await ask(text, left.signal, version)
      const said = await answer.text()
      done('server')
      res.writeHead(answer.status, { 'content-type': answer.headers.get('content-type') ?? 'application/json' }).end(said)
    } catch (error) { note({ failed: String(error), ms: Date.now() - from }); say(502) }
  })
  server.on('close', () => over.abort())
  return { server, env: port => ({ LEGAN_TOOLS_URL: `http://127.0.0.1:${port}${PATH}`, LEGAN_TOOLS_TOKEN: own }), own }
}

export async function openToolsDoor(given) {
  const { server, own } = grokToolsDoor(given)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return { origin: `http://127.0.0.1:${server.address().port}`, path: PATH, own, close() { server.close(); server.closeAllConnections() } }
}
