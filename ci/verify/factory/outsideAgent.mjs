import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer, request } from 'node:http'
import { createRequire } from 'node:module'
import { Readable } from 'node:stream'
import { requestId, sleep, until } from './world.mjs'

const address = new URL('https://mcp.localhost/mcp')

export async function press(page, name, role = 'button') {
  const node = await page.find(role, name, 8000)
  assert.ok(node, `Missing ${role} ${name}`)
  await page.pointer(node)
}

async function loopback(port, sent) {
  const url = new URL(sent.url)
  assert.equal(url.origin, address.origin)
  const body = sent.body && Buffer.from(await sent.arrayBuffer())
  const out = request({
    host: '127.0.0.1', port, method: sent.method, path: url.pathname + url.search, signal: sent.signal,
    headers: { ...Object.fromEntries(sent.headers), host: url.host, ...(body && { 'content-length': body.length }) },
  })
  out.end(body)
  const [response] = await once(out, 'response')
  const status = response.statusCode
  const empty = [202, 204, 304].includes(status) || sent.method === 'HEAD'
  if (empty) response.resume()
  return new Response(empty ? null : Readable.toWeb(response), { status, headers: response.headers })
}

export async function outsideAgent(page, { site, server }, name, project) {
  const { Client, StreamableHTTPClientTransport, UnauthorizedError } = createRequire(new URL('../../../server/package.json', import.meta.url))('@modelcontextprotocol/client')
  let returned
  const callback = createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1')
    if (url.pathname === '/callback') returned = url.searchParams
    res.writeHead(200, { 'content-type': 'text/plain' }).end('Back in the app')
  })
  callback.listen(0, '127.0.0.1')
  await once(callback, 'listening')
  const redirectUrl = `http://127.0.0.1:${callback.address().port}/callback`
  let tokens, clientInfo, verifier, consent
  const authProvider = {
    redirectUrl, clientMetadata: { client_name: name, redirect_uris: [redirectUrl] },
    clientInformation: () => clientInfo,
    saveClientInformation: info => { clientInfo = info },
    tokens: () => tokens,
    saveTokens: next => { tokens = next },
    redirectToAuthorization: url => { consent = url },
    saveCodeVerifier: code => { verifier = code },
    codeVerifier: () => verifier,
    invalidateCredentials: what => {
      if (what === 'client') clientInfo = undefined
      else tokens = undefined
    },
  }
  const statuses = []
  const send = async (input, init) => {
    const sent = new Request(input, init)
    const answer = await loopback(new URL(server).port, sent)
    if (sent.url === address.href && sent.method === 'POST') statuses.push(answer.status)
    return answer
  }
  const open = () => {
    const transport = new StreamableHTTPClientTransport(address, { authProvider, fetch: send })
    const client = new Client({ name, version: '1' })
    return { client, transport, ready: client.connect(transport) }
  }
  const first = open()
  try {
    await assert.rejects(first.ready, UnauthorizedError)
    assert.equal(consent.origin, site)
    await page.go(consent.href)
    await press(page, 'Full control', 'radio')
    if (project) {
      await press(page, 'Only chosen projects', 'radio')
      await press(page, project, 'checkbox')
    }
    await sleep(550)
    await press(page, 'Allow')
    await until(() => returned, 'the browser to return from consent', 8000)
    await first.transport.finishAuth(returned)
  } finally {
    callback.close()
    await first.client.close()
  }
  const { client, ready } = open()
  await ready
  const tools = []
  let cursor
  do {
    const page = await client.listTools({ cursor })
    tools.push(...page.tools)
    cursor = page.nextCursor
  } while (cursor)
  const writes = tools.filter(tool => tool.inputSchema.properties?.request_id).map(tool => tool.name)
  const call = (name, args = {}) => client.callTool({ name, arguments: { ...(writes.includes(name) && { request_id: requestId() }), ...args } })
  const use = async (name, args) => {
    const result = await call(name, args)
    assert.ok(!result.isError, `${name} answered ${result.content[0].text}`)
    return result.structuredContent
  }
  const read = async (id, from) => {
    const { records: [record] } = await use('read', { ids: [id], from })
    assert.ok(!record.missing && !record.refused, `Could not read ${id}`)
    return record
  }
  return {
    name, tools, writes, call, use, read,
    async disconnected() {
      statuses.length = 0
      await assert.rejects(call('status'), UnauthorizedError)
      assert.equal(statuses[0], 401)
    },
    close: () => client.close(),
  }
}
