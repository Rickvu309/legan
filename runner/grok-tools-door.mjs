import { randomBytes } from 'node:crypto'
import { createServer } from 'node:http'
import { Readable } from 'node:stream'
import { START_MS } from './tools.mjs'

const PATH = '/tools'
const PASSED_ON = ['accept', 'content-type', 'mcp-protocol-version']
const MOST_ASKED = 4 * 1024 * 1024

async function bodyOf(req) {
  const parts = []
  let size = 0
  for await (const part of req) {
    if ((size += part.length) > MOST_ASKED) return null
    parts.push(part)
  }
  return Buffer.concat(parts)
}

export async function toolsAnswer({ url, key }, { signal, ms = START_MS } = {}) {
  const limit = AbortSignal.timeout(ms)
  try {
    const answer = await fetch(url, { method: 'POST', headers: { authorization: `Bearer ${key}`, accept: 'application/json, text/event-stream', 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }), redirect: 'error', signal: signal ? AbortSignal.any([signal, limit]) : limit })
    return answer.ok && Array.isArray((await answer.json()).result?.tools)
  } catch { return false }
}

export function grokToolsDoor({ url, key }) {
  const own = randomBytes(24).toString('base64url')
  const server = createServer(async (req, res) => {
    const say = status => { if (!res.headersSent) res.writeHead(status, { Connection: 'close' }).end() }
    if (req.url !== PATH || req.headers.authorization !== `Bearer ${own}`) return say(403)
    if (req.method !== 'POST') return say(405)
    const left = new AbortController()
    res.on('close', () => left.abort())
    try {
      const body = await bodyOf(req)
      if (!body) return say(413)
      const headers = Object.fromEntries(PASSED_ON.filter(name => req.headers[name]).map(name => [name, req.headers[name]]))
      const answer = await fetch(url, { method: 'POST', headers: { ...headers, authorization: `Bearer ${key}` }, body, redirect: 'error', signal: left.signal })
      res.writeHead(answer.status, { 'content-type': answer.headers.get('content-type') ?? 'application/json' })
      if (!answer.body) return res.end()
      Readable.fromWeb(answer.body).on('error', () => res.destroy()).pipe(res)
    } catch { say(502) }
  })
  return { server, env: port => ({ LEGAN_TOOLS_URL: `http://127.0.0.1:${port}${PATH}`, LEGAN_TOOLS_TOKEN: own }) }
}
