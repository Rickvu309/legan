import { once } from 'node:events'
import { createServer } from 'node:http'
import { Readable } from 'node:stream'
import worker from '../site/worker/index.js'

const UNZIPPED = ['content-encoding', 'content-length']

export async function serveWorker(env, { port = 0 } = {}) {
  const server = createServer(async (req, res) => {
    try {
      const headers = new Headers()
      for (const [name, value] of Object.entries(req.headers)) if (name !== 'host' && value !== undefined) headers.set(name, String(value))
      const hasBody = req.method !== 'GET' && req.method !== 'HEAD'
      const request = new Request(new URL(req.url, `http://${req.headers.host}`), { method: req.method, headers, body: hasBody ? Readable.toWeb(req) : null, duplex: 'half' })
      const response = await worker.fetch(request, env)
      res.writeHead(response.status, Object.fromEntries([...response.headers].filter(([name]) => !UNZIPPED.includes(name))))
      if (response.body) for await (const chunk of response.body) res.write(chunk)
      res.end()
    } catch (error) {
      if (!res.headersSent) res.writeHead(502, { 'content-type': 'text/plain' })
      res.end(`local site failed: ${error.message}`)
    }
  })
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
