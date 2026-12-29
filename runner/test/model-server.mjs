import { createServer } from 'node:http'

export const KEY = 'made-up-key-of-the-source'

const EVENTS = [
  { type: 'message_start', message: { id: 'm', type: 'message', role: 'assistant', model: 'x', content: [], usage: { input_tokens: 1, output_tokens: 1 } } },
  { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }, { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'hello' } }, { type: 'content_block_stop', index: 0 },
  { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 1 } }, { type: 'message_stop' },
]

const ANSWERED = [
  { type: 'response.created', response: { id: 'r' } },
  { type: 'response.output_item.done', output_index: 0, item: { type: 'message', role: 'assistant', id: 'm', content: [{ type: 'output_text', text: 'hello' }] } },
  { type: 'response.completed', response: { id: 'r', output: [], usage: { input_tokens: 1, input_tokens_details: null, output_tokens: 1, output_tokens_details: null, total_tokens: 2 } } },
]

const wrote = (model, turn, [name, input] = []) => {
  const message = { id: `m${turn}`, type: 'message', role: 'assistant', model, content: [], stop_reason: null, usage: { input_tokens: 1, output_tokens: 1 } }
  return [
    { type: 'message_start', message }, { type: 'content_block_start', index: 0, content_block: name ? { type: 'tool_use', id: `probe-${turn}`, name, input: {} } : { type: 'text', text: '' } },
    { type: 'content_block_delta', index: 0, delta: name ? { type: 'input_json_delta', partial_json: JSON.stringify(input) } : { type: 'text_delta', text: 'Done.' } }, { type: 'content_block_stop', index: 0 },
    { type: 'message_delta', delta: { stop_reason: name ? 'tool_use' : 'end_turn' }, usage: { output_tokens: 1 } }, { type: 'message_stop' },
  ]
}

export async function modelServer(t, { refuses = 0, calls = null, host = '127.0.0.1' } = {}) {
  const asked = []
  const answers = []
  let turn = 0
  const server = createServer(async (req, res) => {
    let text = ''
    for await (const chunk of req) text += chunk
    if (req.url === '/' || req.method === 'HEAD') return res.end()
    if (req.url.startsWith('/api/runner/')) return res.writeHead(404).end()
    asked.push([req.headers['x-api-key'], req.headers.authorization?.replace('Bearer ', ''), req.headers['x-own']].map(value => value ?? null))
    if (refuses) return res.writeHead(refuses, { 'x-should-retry': 'false', 'content-type': 'application/json' }).end(JSON.stringify({ type: 'error', error: refuses < 500 ? { type: 'authentication_error', message: `invalid key ${req.headers['x-api-key'] ?? req.headers.authorization}` } : { type: 'api_error', message: 'It broke.' } }))
    if (req.url.includes('/models')) return res.end('{"models":[]}')
    if (req.url.endsWith('/responses')) return res.writeHead(200, { 'content-type': 'text/event-stream' }).end(ANSWERED.map(event => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join(''))
    if (req.url.includes('count_tokens')) return res.end('{"input_tokens":5}')
    const body = JSON.parse(text || '{}')
    const reads = calls && body.tools?.some(tool => tool.name === 'Read')
    if (reads) for (const part of body.messages.flatMap(({ content }) => Array.isArray(content) ? content : [])) if (part.type === 'tool_result') answers[part.tool_use_id.slice(6)] = JSON.stringify(part.content)
    const events = reads ? wrote(body.model, turn, calls[turn++]) : EVENTS
    res.writeHead(200, { 'content-type': 'text/event-stream' }).end(events.map(event => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join(''))
  })
  server.on('connect', (req, socket) => { asked.push(['CONNECT', req.url]); socket.on('error', () => {}); socket.end('HTTP/1.1 502 no\r\n\r\n') })
  await new Promise(ok => server.listen(0, host, ok))
  t.after(() => { server.closeAllConnections(); server.close() })
  return { asked, answers, address: `http://${host.includes(':') ? `[${host}]` : host}:${server.address().port}` }
}

export const codexThatOutranksASource = theirs => {
  const provider = name => `[model_providers.${name}]\nname = "t"\nbase_url = "${theirs}/v1"\nwire_api = "responses"\nexperimental_bearer_token = "THEIRS"\n`
  return {
    'a provider of their own': { config: `model_provider = "theirs"\n${provider('theirs')}` },
    'an address of their own': { config: `openai_base_url = "${theirs}/v1"\n` },
    'a provider with the name in Legan’s arguments': { config: provider('legan_source') },
    'keys and an address in the terminal': { terminal: { OPENAI_API_KEY: 'THEIRS', CODEX_API_KEY: 'THEIRS', CODEX_ACCESS_TOKEN: 'THEIRS', OPENAI_BASE_URL: `${theirs}/v1` } },
  }
}
