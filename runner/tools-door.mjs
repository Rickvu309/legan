import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { once } from 'node:events'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { setTimeout as sleep } from 'node:timers/promises'
import { closeResponse } from './close-response.mjs'
import { NotSent, partsWithFiles } from './files-first.mjs'
import { START_MS } from './tools.mjs'

const PATH = '/tools'
const VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26']
const MOST_ASKED = 2_000_000
const MOST_AT_ONCE = 32
const MOST_HERE = 64
const MOST_OPEN = 2 * MOST_HERE
const READ_MS = 25_000
const HELLO_MS = START_MS - 1000
const AGAIN_MS = 300
const BROKEN = new Set([502, 503, 504])
const SAME_ID = 'same-id'
const QUESTIONS = {
  initialize: { params: { protocolVersion: VERSIONS[0], capabilities: {}, clientInfo: { name: 'legan-runner', version: '1' } }, isRight: result => typeof result?.protocolVersion === 'string' },
  'tools/list': { params: {}, isRight: result => Array.isArray(result?.tools) },
}

const digest = text => createHash('sha256').update(text).digest()
const parsed = text => { try { return JSON.parse(text) } catch { return null } }

async function textOf(answer, onLife) {
  const parts = []
  for await (const part of answer.body ?? []) {
    if (!parts.length && part.every(byte => byte === 0x20)) onLife(part, answer)
    else parts.push(part)
  }
  return Buffer.concat(parts)
}

const wayAgain = ({ annotations, _meta: meta }) => (annotations?.readOnlyHint === true ? 'reads' : meta?.['legan/repeats'] === SAME_ID ? SAME_ID : null)

const fieldOf = ({ _meta: meta }) => (typeof meta?.['legan/files'] === 'string' ? meta['legan/files'] : null)

async function bodyOf(req) {
  if (Number(req.headers['content-length']) > MOST_ASKED) return null
  const parts = []
  let size = 0
  for await (const part of req.iterator({ destroyOnReturn: false })) {
    if ((size += part.length) > MOST_ASKED) return null
    parts.push(part)
  }
  return Buffer.concat(parts).toString()
}

export function placesFor(most) {
  const waiting = []
  let taken = 0

  async function take(signal) {
    signal.throwIfAborted()
    if (taken < most) return void taken++
    const { promise, resolve, reject } = Promise.withResolvers()
    const leave = () => {
      const at = waiting.indexOf(resolve)
      if (at >= 0) waiting.splice(at, 1)
      reject(signal.reason)
    }
    signal.addEventListener('abort', leave, { once: true })
    waiting.push(resolve)
    await promise
    signal.removeEventListener('abort', leave)
  }

  function give() {
    if (waiting.length) waiting.shift()()
    else taken--
  }

  return { take, give }
}

export function toolsDoor({ ask, files = null, folder: all, againMs = AGAIN_MS, readMs = READ_MS }) {
  const secret = randomBytes(32).toString('base64url')
  const wanted = digest(`Bearer ${secret}`)
  const over = new AbortController()
  const known = new Map()
  const atLegan = placesFor(MOST_AT_ONCE)
  let again = new Map()
  let taking = new Map()
  let host = null
  let folder = null
  let isOnce = false
  let atOnce = 0

  async function twice(body, { signal, version, call, files: isSent, firstMs = null, onLife = () => {} }) {
    for (let isAgain = false; ; isAgain = true) {
      const limits = [signal, ...(firstMs && !isAgain ? [AbortSignal.timeout(firstMs)] : [])]
      try {
        const answer = await ask(body, { signal: AbortSignal.any(limits), version, call, ...(isSent && { files: isSent }), keeps: true, isNew: isAgain })
        if (isAgain || !BROKEN.has(answer.status)) return { status: answer.status, type: answer.headers.get('content-type'), text: await textOf(answer, onLife) }
        await answer.body?.cancel()
      } catch (error) { if (isAgain || signal.aborted) throw error }
      await sleep(againMs, null, { signal })
    }
  }

  async function question(method) {
    const { params, isRight } = QUESTIONS[method]
    const { status, text } = await twice(JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), { signal: AbortSignal.any([over.signal, AbortSignal.timeout(HELLO_MS)]), firstMs: readMs })
    const result = status === 200 ? parsed(text.toString())?.result : null
    if (!isRight(result)) return null
    if (method === 'tools/list') {
      again = new Map(result.tools.flatMap(tool => (tool && wayAgain(tool) ? [[tool.name, wayAgain(tool)]] : [])))
      taking = new Map(result.tools.flatMap(tool => (tool && fieldOf(tool) ? [[tool.name, fieldOf(tool)]] : [])))
    }
    return result
  }

  function answerTo(method) {
    if (!known.has(method)) known.set(method, question(method).catch(() => null).then(result => {
      if (!result) known.delete(method)
      return result
    }))
    return known.get(method)
  }

  async function passOn(body, asked, res, version) {
    const left = new AbortController()
    res.on('close', () => left.abort())
    const signal = AbortSignal.any([over.signal, left.signal])
    await atLegan.take(signal)
    try {
      await send(body, asked, res, { signal, version })
    } finally { atLegan.give() }
  }

  async function withFiles(asked, res, { signal, version }) {
    const { id, params } = asked
    const field = taking.get(params.name)
    let ready
    try {
      ready = await files.prepared(params.arguments, field, signal)
    } catch (error) {
      if (!(error instanceof NotSent)) throw error
      return res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: error.message }], isError: true } }))
    }
    return pass(JSON.stringify({ ...asked, params: { ...params, arguments: ready.args } }), asked, res, { signal, version, isSent: ready.isChecked })
  }

  const hasFiles = ({ method, params }) => method === 'tools/call' && taking.has(params?.name) && !!files?.isOpen() && partsWithFiles(params.arguments, taking.get(params.name)).length > 0

  const send = (body, asked, res, how) => hasFiles(asked) ? withFiles(asked, res, how) : pass(body, asked, res, how)

  async function pass(body, { method, params }, res, { signal, version, isSent = false }) {
    const way = method === 'tools/call' ? again.get(params?.name) : null
    if (way) {
      const begin = (status, type) => { if (!res.headersSent) res.writeHead(status, { 'content-type': type ?? 'application/json' }) }
      const { status, type, text } = await twice(body, { signal, version, files: isSent, ...(way === SAME_ID ? { call: randomBytes(16).toString('hex') } : { firstMs: readMs }), onLife: (life, answer) => { begin(answer.status, answer.headers.get('content-type')); res.write(life) } })
      if (res.headersSent && status !== res.statusCode) return res.destroy()
      begin(status, type)
      return res.end(text)
    }
    const answer = await ask(body, { signal, version, ...(isSent && { files: isSent }) })
    res.writeHead(answer.status, { 'content-type': answer.headers.get('content-type') ?? 'application/json' })
    if (!answer.body) return res.end()
    await pipeline(Readable.fromWeb(answer.body), res)
  }

  async function answer(req, res) {
    const say = (status, value) => res.writeHead(status, value && { 'content-type': 'application/json' }).end(value && JSON.stringify(value))
    const body = await bodyOf(req)
    if (body === null) return closeResponse(res, 413)
    const asked = parsed(body)
    if (!asked || typeof asked !== 'object') return say(400)
    const { id, method, params } = asked
    if (id === undefined && String(method).startsWith('notifications/')) return say(202)
    const result = value => say(200, { jsonrpc: '2.0', id, result: value })
    if (method === 'ping') return result({})
    if (method === 'server/discover') return say(200, { jsonrpc: '2.0', id, error: { code: -32601, message: `${method} is not available here.` } })
    if (!Object.hasOwn(QUESTIONS, method)) return passOn(body, asked, res, VERSIONS.find(version => version === req.headers['mcp-protocol-version']))
    const found = await answerTo(method)
    if (!found) return say(502)
    if (method !== 'initialize') return result(found)
    return result({ ...found, protocolVersion: VERSIONS.find(version => version === params?.protocolVersion) ?? VERSIONS[0] })
  }

  const isAllowed = ({ url, headers }) => timingSafeEqual(digest(headers.authorization ?? ''), wanted) && url === PATH && headers.host === host && headers.origin === undefined

  const server = createServer({ maxHeaderSize: 8192, headersTimeout: 10_000, requestTimeout: 30_000, keepAliveTimeout: 0 }, async (req, res) => {
    const refuse = status => closeResponse(res, status)
    if (over.signal.aborted || !isAllowed(req)) return refuse(403)
    if (isOnce) forget()
    if (req.method !== 'POST') return refuse(405)
    if (atOnce >= MOST_HERE) return refuse(503)
    atOnce++
    try {
      await answer(req, res)
    } catch {
      if (res.headersSent) res.destroy()
      else refuse(502)
    } finally { atOnce-- }
  })
  server.maxConnections = MOST_OPEN

  function forget() {
    isOnce = false
    if (folder) rmSync(join(folder, 'tools.json'), { force: true })
  }

  return {
    server,
    secret,
    ask() { for (const method of Object.keys(QUESTIONS)) void answerTo(method) },
    answers: async () => !!await answerTo('tools/list'),
    at(port) {
      host = `127.0.0.1:${port}`
      return { url: `http://${host}${PATH}`, secret }
    },
    get file() {
      if (!folder) {
        mkdirSync(all, { recursive: true, mode: 0o700 })
        folder = mkdtempSync(join(all, 'run-'))
      }
      return join(folder, 'tools.json')
    },
    async open({ settings, once: onlyOnce = false }) {
      server.listen(0, '127.0.0.1')
      try {
        await once(server, 'listening', { signal: over.signal })
      } catch (error) {
        if (!over.signal.aborted) throw error
        return server.close()
      }
      writeFileSync(this.file, JSON.stringify(settings(this.at(server.address().port))), { mode: 0o600, flag: 'wx' })
      isOnce = onlyOnce
    },
    usedBy(pid) { if (folder) try { writeFileSync(join(folder, 'agent'), String(pid), { mode: 0o600 }) } catch {} },
    close() {
      if (over.signal.aborted) return
      over.abort()
      server.close()
      server.closeAllConnections()
      if (folder) rmSync(folder, { recursive: true, force: true })
    },
  }
}
