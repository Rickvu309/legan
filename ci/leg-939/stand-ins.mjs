import { createServer } from 'node:http'
import { networkInterfaces } from 'node:os'

export const wait = ms => new Promise(done => setTimeout(done, ms))
const listen = (server, host = '127.0.0.1') => new Promise(done => server.listen(0, host, () => done(server.address().port)))
const bodyOf = request => new Promise(done => {
  const parts = []
  request.on('data', part => parts.push(part))
  request.on('end', () => done(Buffer.concat(parts).toString()))
})
const LAST = ['ask_user_question', 'enter_plan_mode', 'exit_plan_mode']
const KINDS = [['Bearer made-up-access', 'sign-in'], ['Bearer made-up-key', 'key'], ['Bearer renewed.', 'renewed']]
const nameOf = tool => tool.name ?? tool.function?.name
const schemaOf = tool => tool.function?.parameters ?? tool.parameters ?? {}

function made(schema, key, sample) {
  if (schema.enum) return schema.enum[0]
  const variant = schema.anyOf ?? schema.oneOf
  if (variant) return made(variant[0], key, sample)
  const type = Array.isArray(schema.type) ? schema.type[0] : schema.type
  if (type === 'object') return Object.fromEntries([...new Set([...(schema.required ?? []), ...Object.keys(schema.properties ?? {}).filter(name => /path|file|director/.test(name))])].map(name => [name, made(schema.properties?.[name] ?? {}, name, sample)]))
  if (type === 'array') return [made(schema.items ?? { type: 'string' }, key, sample)]
  if (type === 'integer' || type === 'number') return schema.minimum ?? 1
  if (type === 'boolean') return false
  if (/command/.test(key)) return sample.command
  if (/path|file|director/.test(key)) return sample.path
  if (/url/.test(key)) return sample.url
  return 'made up'
}

export async function startModel(script) {
  const seen = { signIns: new Set(), answers: 0, results: {}, tools: [], calls: {}, earlier: '' }
  let turn = 0
  const nextTool = (tools, at) => {
    const left = tools.filter(one => !Object.values(seen.calls).includes(nameOf(one)))
    const tool = left.find(one => !LAST.includes(nameOf(one))) ?? left[0]
    if (!tool) return { text: ['Done.'] }
    seen.calls[`call_${at}_0`] = nameOf(tool)
    return { calls: [{ name: nameOf(tool), args: made({ type: 'object', ...schemaOf(tool) }, '', script.each) }] }
  }
  const server = createServer(async (request, response) => {
    const body = await bodyOf(request)
    const json = (value, status = 200) => {
      response.writeHead(status, { 'content-type': 'application/json' })
      response.end(JSON.stringify(value))
    }
    if (request.method === 'GET' && request.url.includes('/models')) return json({ object: 'list', data: [{ id: 'standin-one', object: 'model' }] })
    if (!/completions|responses/.test(request.url)) return json({}, 404)
    const asked = JSON.parse(body)
    const chat = /completions/.test(request.url)
    const names = (asked.tools ?? []).map(nameOf)
    const main = chat && names.length > 0 && !names.includes('session_title')
    if (main) {
      seen.signIns.add(KINDS.find(([start]) => request.headers.authorization?.startsWith(start))?.[1] ?? 'other')
      seen.answers += 1
      seen.tools = names
      seen.earlier = JSON.stringify(asked.messages)
      for (const message of asked.messages) if (message.role === 'tool') seen.results[message.tool_call_id] = typeof message.content === 'string' ? message.content : message.content.map(part => part.text ?? '').join('')
    }
    const at = main ? turn++ : 0
    const step = main ? script.each ? nextTool(asked.tools, at) : script.steps[Math.min(at, script.steps.length - 1)] : { text: ['ok'] }
    if (!chat) return json({ error: { message: 'not here' } }, 404)
    response.writeHead(200, { 'content-type': 'text/event-stream' })
    const send = value => response.write(`data: ${JSON.stringify(value)}\n\n`)
    const chunk = (delta, reason = null) => send({ id: `c${at}`, object: 'chat.completion.chunk', created: 1, model: asked.model, choices: [{ index: 0, delta, finish_reason: reason }] })
    chunk({ role: 'assistant', content: '' })
    for (const text of step.text ?? []) {
      chunk({ content: text })
      if (step.gap) await wait(step.gap)
    }
    if (step.hang) return
    for (const [index, call] of (step.calls ?? []).entries()) chunk({ tool_calls: [{ index, id: `call_${at}_${index}`, type: 'function', function: { name: call.name, arguments: JSON.stringify(call.args) } }] })
    chunk({}, step.calls ? 'tool_calls' : 'stop')
    send({ id: `c${at}`, object: 'chat.completion.chunk', created: 1, model: asked.model, choices: [], usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 } })
    response.end('data: [DONE]\n\n')
  })
  const port = await listen(server)
  return { seen, address: `http://127.0.0.1:${port}/v1`, close: () => { server.closeAllConnections(); server.close() } }
}

export async function startProxy() {
  const asked = []
  const server = createServer((request, response) => {
    asked.push(request.url)
    response.writeHead(502)
    response.end()
  })
  server.on('connect', (request, socket) => {
    asked.push(request.url)
    socket.on('error', () => {})
    socket.end('HTTP/1.1 502 no\r\n\r\n')
  })
  const port = await listen(server)
  return { asked, address: `http://127.0.0.1:${port}`, close: () => { server.closeAllConnections(); server.close() } }
}

export async function startNeighbour() {
  const server = createServer((_request, response) => response.end('here'))
  const port = await listen(server, '0.0.0.0')
  const own = Object.values(networkInterfaces()).flat().find(one => one.family === 'IPv4' && !one.internal)?.address
  return { local: `http://127.0.0.1:${port}/`, machine: own ? `http://${own}:${port}/` : null, close: () => { server.closeAllConnections(); server.close() } }
}

export async function startIssuer(slow = 0) {
  let renewals = 0
  let refusals = 0
  const server = createServer(async (request, response) => {
    const body = new URLSearchParams(await bodyOf(request))
    const json = (value, status = 200) => {
      response.writeHead(status, { 'content-type': 'application/json' })
      response.end(JSON.stringify(value))
    }
    const own = `http://127.0.0.1:${server.address().port}`
    if (/openid-configuration|oauth-authorization-server/.test(request.url)) return json({ issuer: own, authorization_endpoint: `${own}/authorize`, token_endpoint: `${own}/token`, jwks_uri: `${own}/jwks`, response_types_supported: ['code'], subject_types_supported: ['public'], id_token_signing_alg_values_supported: ['RS256'], grant_types_supported: ['authorization_code', 'refresh_token'], code_challenge_methods_supported: ['S256'] })
    if (/jwks/.test(request.url)) return json({ keys: [] })
    if (!/token/.test(request.url)) return json({}, 404)
    if (body.get('refresh_token') !== `after-${renewals}`) {
      refusals += 1
      return json({ error: 'invalid_grant' }, 400)
    }
    const turn = ++renewals
    if (slow) await wait(slow)
    return json({ access_token: `renewed.${turn}`, refresh_token: `after-${turn}`, token_type: 'Bearer', expires_in: 3600 })
  })
  const port = await listen(server)
  return { address: `http://127.0.0.1:${port}`, renewals: () => renewals, refusals: () => refusals, close: () => { server.closeAllConnections(); server.close() } }
}
