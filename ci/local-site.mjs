import { once } from 'node:events'
import { createServer, request as httpRequest } from 'node:http'
import { connect } from 'node:net'
import { Readable } from 'node:stream'
import siteWorker from '../site/worker/index.js'
import { nodeHeaders } from '../site/scripts/node-headers.mjs'
import { serveSite } from '../site/scripts/serve.mjs'


function forward(req, res, origin) {
  const target = new URL(origin)
  const upstream = httpRequest({ host: target.hostname, port: target.port, method: req.method, path: req.url, headers: req.headers }, answer => {
    res.writeHead(answer.statusCode, answer.headers)
    answer.pipe(res)
  })
  upstream.on('error', error => {
    if (!res.headersSent) res.writeHead(502, { 'content-type': 'text/plain' })
    res.end(`dev server failed: ${error.message}`)
  })
  req.pipe(upstream)
}

function tunnel(req, socket, head, origin, sockets) {
  const target = new URL(origin)
  const upstream = connect(Number(target.port), target.hostname, () => {
    const lines = [`${req.method} ${req.url} HTTP/1.1`]
    for (let i = 0; i < req.rawHeaders.length; i += 2) lines.push(`${req.rawHeaders[i]}: ${req.rawHeaders[i + 1]}`)
    upstream.write(lines.join('\r\n') + '\r\n\r\n')
    if (head.length) upstream.write(head)
    upstream.pipe(socket).pipe(upstream)
  })
  for (const end of [socket, upstream]) {
    sockets.add(end)
    end.on('close', () => sockets.delete(end))
    end.on('error', () => {
      socket.destroy()
      upstream.destroy()
    })
  }
}

export async function serveWorker(env, { port = 0, passThrough = null, headers: adjust = entries => entries, worker = siteWorker } = {}) {
  const tunnels = new Set()
  const answer = serveSite(worker, env.ASSETS)
  const server = createServer(async (req, res) => {
    if (passThrough?.match(req.url)) return forward(req, res, passThrough.origin)
    try {
      const headers = new Headers()
      for (const [name, value] of Object.entries(req.headers)) if (name !== 'host' && value !== undefined) headers.set(name, String(value))
      const hasBody = req.method !== 'GET' && req.method !== 'HEAD'
      const request = new Request(new URL(req.url, `http://${req.headers.host}`), { method: req.method, headers, body: hasBody ? Readable.toWeb(req) : null, duplex: 'half' })
      const response = await answer(request, env)
      res.writeHead(response.status, adjust(nodeHeaders(response)))
      if (response.body) for await (const chunk of response.body) res.write(chunk)
      res.end()
    } catch (error) {
      if (!res.headersSent) res.writeHead(502, { 'content-type': 'text/plain' })
      res.end(`local site failed: ${error.message}`)
    }
  })
  if (passThrough) {
    server.on('upgrade', (req, socket, head) => (passThrough.match(req.url) ? tunnel(req, socket, head, passThrough.origin, tunnels) : socket.destroy()))
    server.on('close', () => tunnels.forEach(socket => socket.destroy()))
  }
  server.listen(port, '127.0.0.1')
  await once(server, 'listening')
  return server
}

const LANDING = '<!doctype html><title>Legan</title>'

export async function startSite({ backendOrigin = '', edgeSecret = '', stamp = null } = {}) {
  const env = {
    BACKEND_ORIGIN: backendOrigin,
    EDGE_SECRET: edgeSecret,
    ASSETS: {
      fetch: async input => {
        if (new URL(input instanceof Request ? input.url : input).pathname !== '/version.json') return new Response(LANDING, { headers: { 'content-type': 'text/html; charset=utf-8' } })
        return stamp ? Response.json(stamp) : new Response('Not found', { status: 404 })
      },
    },
  }
  const server = await serveWorker(env)
  return { origin: `http://127.0.0.1:${server.address().port}`, close: () => new Promise(resolve => server.close(resolve)) }
}
