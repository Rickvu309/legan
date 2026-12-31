import { randomUUID } from 'node:crypto'
import { appendFileSync } from 'node:fs'
import { once } from 'node:events'
import { createServer } from 'node:http'

const MARK = /\[(told|find|read|ask|question) (\w+)(?: (here|there))?\]/
const FACT = shop => new RegExp(`tea of shop ${shop} is in box (\\d+)`)
export const QUESTION = shop => `Where is the tea of shop ${shop}? [question ${shop}]`
export const PLACE = 'Second computer'

export const TOLD = 'Today I sort the storage room and write down where the things are, so that I can look it up later.'
export const toldText = (shop, box) => `${TOLD} Please remember: the tea of shop ${shop} is in box ${box}. [told ${shop}]`

const blocksOf = ({ content }) => typeof content === 'string' ? [{ type: 'text', text: content }] : content ?? []
const wordsOf = content => typeof content === 'string' ? content : (content ?? []).map(one => one.text ?? (one.type === 'tool_reference' ? one.tool_name : JSON.stringify(one))).join('\n')

function turnOf(messages) {
  for (let at = messages.length - 1; at >= 0; at--) {
    if (messages[at].role !== 'user') continue
    const said = blocksOf(messages[at]).filter(({ type }) => type === 'text').map(({ text }) => text).filter(text => MARK.test(text)).join('\n')
    if (!said) continue
    const asked = /\[question \w+\]/.exec(said)?.[0] ?? said
    const [, task, shop, place] = MARK.exec(asked)
    const names = new Map()
    const results = []
    for (const one of messages.slice(at).flatMap(blocksOf)) {
      if (one.type === 'tool_use') names.set(one.id, one.name)
      if (one.type === 'tool_result') results.push({ name: names.get(one.tool_use_id), text: wordsOf(one.content), failed: !!one.is_error })
    }
    return { task, shop, place, results, before: messages.slice(0, at).flatMap(blocksOf).map(({ text }) => text ?? '').join('\n') }
  }
  return null
}

const last = (results, name) => results.findLast(one => one.name?.endsWith(`__${name}`))
const words = shop => `tea of shop ${shop}`

const LEGAN = {
  prefix: 'mcp__legan__',
  tools: { find: ['find_chats'], read: ['find_chats', 'read_chat'], ask: ['find_chats', 'message_chat'] },
  next({ task, shop, results }) {
    const found = last(results, 'find_chats')
    if (!found) return ['find_chats', { words: words(shop) }]
    const chat = found.text.split('\n\n').filter(part => part.includes(`Please remember: the ${words(shop)}`)).map(part => /\b(chat-[a-z0-9]{1,8}) ·/.exec(part)?.[1]).find(Boolean)
    if ((task === 'read' || (task === 'find' && !FACT(shop).test(found.text))) && !last(results, 'read_chat')) return ['read_chat', { chat }]
    if (task === 'ask' && !last(results, 'message_chat')) return ['message_chat', { chat, message: QUESTION(shop) }]
    return null
  },
}

const json = text => { try { return JSON.parse(text) } catch { return null } }

const T3 = {
  prefix: 'mcp__t3-code__',
  tools: { find: ['t3_environment_links', 't3_thread_search'], read: ['t3_environment_links', 't3_thread_search', 't3_thread_read'], ask: ['t3_environment_links', 't3_thread_search', 't3_thread_send', 't3_thread_wait', 't3_thread_read'] },
  next({ task, shop, place, results }) {
    let there = {}
    if (place === 'there') {
      const links = last(results, 't3_environment_links')
      if (!links) return ['t3_environment_links', {}]
      const id = json(links.text)?.links?.find(({ label }) => label === PLACE)?.environmentId
      there = { environmentId: id }
    }
    const found = last(results, 't3_thread_search')
    if (!found) return ['t3_thread_search', { ...there, query: words(shop) }]
    const threadId = json(found.text)?.matches?.find(({ title, source, snippet }) => snippet?.includes(`shop ${shop}`) && source === 'user' && TOLD.startsWith(title.replace(/…$/, '')))?.threadId
    if (task === 'find' && FACT(shop).test(found.text)) return null
    if (task !== 'ask') return last(results, 't3_thread_read') ? null : ['t3_thread_read', { ...there, threadId }]
    const sent = last(results, 't3_thread_send')
    if (!sent) return ['t3_thread_send', { ...there, threadId, message: QUESTION(shop) }]
    const runId = /"runId"\s*:\s*"([^"]+)"/.exec(sent.text)?.[1]
    if (!last(results, 't3_thread_wait')) return ['t3_thread_wait', { ...there, threadId, runId }]
    return last(results, 't3_thread_read') ? null : ['t3_thread_read', { ...there, threadId, limit: 1 }]
  },
}

const productOf = tools => [['legan', LEGAN], ['t3', T3]].find(([, { prefix }]) => tools.some(({ name, description }) => name.startsWith(prefix) || (name === 'ToolSearch' && description?.includes(prefix)))) ?? null

export function answerTo(body) {
  const tools = body.tools ?? []
  if (!tools.some(({ name }) => name === 'Read')) return { side: true, text: 'ok' }
  const turn = turnOf(body.messages)
  if (!turn) return { side: true, text: 'ok' }
  const { task, shop, results, before } = turn
  if (task === 'told') return { task, shop, text: 'Noted.' }
  if (task === 'question') return { task, shop, text: `The tea of shop ${shop} is in box ${FACT(shop).exec(before)?.[1] ?? 'unknown'}.` }
  const product = productOf(tools) ?? (JSON.stringify(body.messages).includes('mcp__t3-code__') ? ['t3', T3] : ['legan', LEGAN])
  const [name, way] = product
  const wrong = results.find(({ failed }) => failed)
  if (wrong) return { ...turn, product: name, text: `FAILED ${wrong.name}: ${wrong.text}` }
  const step = way.next(turn)
  if (step) {
    const full = way.prefix + step[0]
    if (tools.some(tool => tool.name === full)) return { ...turn, product: name, call: { name: full, input: step[1] } }
    const wanted = way.tools[task].filter(tool => turn.place === 'there' || tool !== 't3_environment_links').map(tool => way.prefix + tool)
    if (!results.some(one => one.name === 'ToolSearch') && tools.some(tool => tool.name === 'ToolSearch')) return { ...turn, product: name, call: { name: 'ToolSearch', input: { query: `select:${wanted.join(',')}`, max_results: wanted.length } } }
    return { ...turn, product: name, text: `FAILED no tool ${full}, only ${tools.map(tool => tool.name).join(' ')}` }
  }
  const box = FACT(shop).exec(results.at(-1).text)?.[1]
  return { ...turn, product: name, text: box ? `It is in box ${box}.` : `FAILED no box in ${results.map(({ name: one, text }) => `${one}: ${text}`).join(' | ').slice(0, 3000)}` }
}

export async function startService(logFile) {
  const log = []
  const server = createServer(async (req, res) => {
    const at = Date.now()
    const parts = []
    for await (const part of req) parts.push(part)
    const path = req.url.split('?')[0]
    const say = value => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(value)) }
    if (path.endsWith('/count_tokens')) return say({ input_tokens: 1 })
    if (!path.endsWith('/messages') || req.method !== 'POST') {
      log.push({ at, other: `${req.method} ${path}` })
      return say(path.endsWith('/models') ? { data: [] } : {})
    }
    const body = JSON.parse(Buffer.concat(parts).toString())
    const { side = false, task, shop, place, product, call, text, results } = answerTo(body)
    const entry = { at, side, task, shop, place, product, ...(call ? { call: call.name, input: call.input } : { text }), model: body.model, tools: body.tools?.length ?? 0 }
    if (results?.length) entry.last = results.at(-1)
    const block = call ? { type: 'tool_use', id: `toolu_${randomUUID().replaceAll('-', '')}`, name: call.name, input: call.input } : { type: 'text', text }
    const [id, stop] = [`msg_${randomUUID()}`, call ? 'tool_use' : 'end_turn']
    res.on('finish', () => {
      entry.end = Date.now()
      log.push(entry)
      appendFileSync(logFile, `${JSON.stringify(entry)}\n`)
    })
    if (!body.stream) return say({ id, type: 'message', role: 'assistant', model: body.model, content: [block], stop_reason: stop, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } })
    res.writeHead(200, { 'content-type': 'text/event-stream' })
    const named = event => res.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`)
    named({ type: 'message_start', message: { id, type: 'message', role: 'assistant', model: body.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } } })
    named({ type: 'content_block_start', index: 0, content_block: call ? { ...block, input: {} } : { type: 'text', text: '' } })
    named({ type: 'content_block_delta', index: 0, delta: call ? { type: 'input_json_delta', partial_json: JSON.stringify(call.input) } : { type: 'text_delta', text } })
    named({ type: 'content_block_stop', index: 0 })
    named({ type: 'message_delta', delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: 1 } })
    named({ type: 'message_stop' })
    res.end()
  }).listen(0, '127.0.0.1')
  await once(server, 'listening')
  return { url: `http://127.0.0.1:${server.address().port}`, log, close: () => { server.closeAllConnections(); server.close() } }
}
