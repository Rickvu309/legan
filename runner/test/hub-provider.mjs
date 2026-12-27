import { randomInt } from 'node:crypto'
import { createServer, request } from 'node:http'
import { createServer as tcp } from 'node:net'

export const HUBS_SAY = 'The hub doesn’t answer this address.'

export const WITH_ME = `--import=data:text/javascript,${encodeURIComponent(`setInterval(() => { try { process.kill(${process.pid}, 0) } catch { process.exit() } }, 500).unref()`)}`

export const listen = (server, port = 0) => new Promise((ok, no) => {
  server.once('error', no)
  server.listen(port, '127.0.0.1', () => ok(server.address().port))
})

export async function freePort() {
  for (;;) {
    const probe = tcp()
    const port = await listen(probe, randomInt(20_000, 32_000)).catch(() => null)
    if (!port) continue
    await new Promise(ok => probe.close(ok))
    return port
  }
}

export async function bytesOf(stream) {
  const pieces = []
  for await (const piece of stream) pieces.push(piece)
  return Buffer.concat(pieces)
}

export async function standInProvider(t, answer = (_, res) => res.end('{}')) {
  const requests = []
  const provider = { requests, answer }
  const server = createServer(async (req, res) => {
    const seen = { method: req.method, path: req.url, headers: req.headers, body: null, left: false }
    res.on('close', () => { seen.left = !res.writableFinished })
    requests.push(seen)
    try {
      if (!provider.holdsBody) seen.body = await bytesOf(req)
      await provider.answer(req, res, seen)
    } catch {
      res.destroy()
    }
  })
  provider.address = `http://127.0.0.1:${await listen(server)}`
  t.after(() => new Promise(ok => { server.close(ok); server.closeAllConnections() }))
  return provider
}

export function begin(port, { method = 'POST', path = '/v1/messages', headers = {}, host = '127.0.0.1' } = {}) {
  const req = request({ host, port, method, path, headers, agent: false })
  const answered = new Promise((ok, no) => {
    req.once('response', ok)
    req.on('error', no)
  })
  answered.catch(() => {})
  return { req, answered }
}

export async function ask(port, { body, ...options } = {}) {
  const { req, answered } = begin(port, options)
  req.end(body)
  const res = await answered
  return { status: res.statusCode, headers: res.headers, body: await bytesOf(res) }
}
