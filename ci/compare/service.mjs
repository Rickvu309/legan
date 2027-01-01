import { randomUUID } from 'node:crypto'
import { appendFileSync } from 'node:fs'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { claudeOffer, codexOffer } from './offers.mjs'
import { answerOfRole } from './roles.mjs'

const MARK = /\[(told|find|read|ask|copy|work|question) (\w+)(?: (here|there))?\]/
const FACT = shop => new RegExp(`tea of shop ${shop} is in box (\\d+)`)
export const QUESTION = shop => `Where is the tea of shop ${shop}? [question ${shop}]`
export const PLACE = 'Second computer'

const TOLD = 'Today I sort the storage room and write down where the things are, so that I can look it up later.'
export const toldText = (shop, box) => `${TOLD} Please remember: the tea of shop ${shop} is in box ${box}. [told ${shop}]`

const WORK_STEPS = 8
const WORK_MS = 900
export const workText = shop => `Now go through the storage room and look at the list again and again. [work ${shop}]`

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
    if (/answer comes with your next turn/.test(last(results, 'message_chat')?.text ?? '')) return { over: 'LATER' }
    if (task === 'ask' && !last(results, 'message_chat')) return ['message_chat', { chat, message: QUESTION(shop) }]
    return null
  },
}

const json = text => { try { return JSON.parse(text) } catch { return null } }

const T3 = {
  prefix: 'mcp__t3-code__',
  tools: { find: ['t3_environment_links', 't3_thread_search'], read: ['t3_environment_links', 't3_thread_search', 't3_thread_read'], ask: ['t3_environment_links', 't3_thread_search', 't3_thread_send', 't3_thread_wait', 't3_thread_read'], copy: ['t3_environment_links', 't3_thread_search', 't3_thread_transfer', 't3_thread_send', 't3_thread_wait', 't3_thread_read'] },
  next({ task, shop, place, results }) {
    let there = {}
    if (place === 'there') {
      const links = last(results, 't3_environment_links')
      if (!links) return ['t3_environment_links', {}]
      const { environmentId: id, status } = json(links.text)?.links?.find(({ label }) => label === PLACE) ?? {}
      if (status !== 'reachable') return { over: `NO ANSWER: the link says ${status}` }
      there = { environmentId: id }
    }
    const found = last(results, 't3_thread_search')
    if (!found) return ['t3_thread_search', { ...there, query: words(shop) }]
    const original = json(found.text)?.matches?.find(({ source, snippet }) => source === 'user' && snippet?.includes(`the ${words(shop)} is in box`))?.threadId
    if (task === 'find' && FACT(shop).test(found.text)) return null
    if (!['ask', 'copy'].includes(task)) return last(results, 't3_thread_read') ? null : ['t3_thread_read', { ...there, threadId: original }]
    const copied = last(results, 't3_thread_transfer')
    if (task === 'copy' && !copied) return ['t3_thread_transfer', { ...there, action: 'fork', threadId: original }]
    const threadId = task === 'copy' ? json(copied.text)?.targetThreadId : original
    const sent = last(results, 't3_thread_send')
    if (!sent) return ['t3_thread_send', { ...there, threadId, message: QUESTION(shop) }]
    const runId = /"runId"\s*:\s*"([^"]+)"/.exec(sent.text)?.[1]
    const waited = last(results, 't3_thread_wait')
    if (!waited || (json(waited.text)?.timedOut && results.at(-1) === waited)) return ['t3_thread_wait', { ...there, threadId, runId }]
    return last(results, 't3_thread_read') ? null : ['t3_thread_read', { ...there, threadId, limit: 6 }]
  },
}

const productOf = tools => [['legan', LEGAN], ['t3', T3]].find(([, { prefix }]) => tools.some(({ name, description }) => name.startsWith(prefix) || (name === 'ToolSearch' && description?.includes(prefix)))) ?? null

export function answerTo(body) {
  const tools = body.tools ?? []
  const all = body.messages.flatMap(blocksOf)
  const words = all.map(({ text }) => text ?? '').join('\n')
  if (!tools.some(({ name }) => name === 'Read') && !/\[question \w+\]/.test(words)) return { side: true, text: 'ok' }
  const ofOffer = claudeOffer(body)
  if (ofOffer) return ofOffer
  const ofRole = answerOfRole(body, PLACE)
  if (ofRole) return ofRole
  const isCopy = /This is a copy of your conversation|asks this copy of your conversation|asks something about the conversation below/.test(words)
  const workAt = isCopy ? -1 : all.findLastIndex(({ text }) => /\[work \w+\]/.test(text ?? ''))
  if (workAt >= 0) {
    const [, , shop] = MARK.exec(all[workAt].text.slice(all[workAt].text.indexOf('[work ')))
    const since = all.slice(workAt + 1)
    const done = since.filter(({ type }) => type === 'tool_result').length
    const sawQuestion = since.some(one => (one.text ?? wordsOf(one.content)).includes(`[question ${shop}]`))
    const hasAnswered = since.some(({ type, text }) => type === 'text' && text?.startsWith('The tea of shop'))
    const answer = sawQuestion && !hasAnswered ? `The tea of shop ${shop} is in box ${FACT(shop).exec(words)?.[1] ?? 'unknown'}.` : null
    if (done < WORK_STEPS) return { task: 'work', shop, sawQuestion, wait: WORK_MS, say: answer, call: { name: 'Read', input: { file_path: 'README.md' } } }
    if (!sawQuestion) return { task: 'work', shop, text: 'I am through.' }
    if (since.filter(({ type }) => type === 'tool_use').length && hasAnswered) return { task: 'work', shop, sawQuestion, text: 'I am through.' }
    return { task: 'work', shop, sawQuestion, text: answer ?? 'I am through.' }
  }
  const turn = turnOf(body.messages)
  const lastResult = all.findLastIndex(({ type }) => type === 'tool_result')
  const later = turn && ['ask', 'copy'].includes(turn.task) && turn.results.some(({ text }) => /answer comes with your next turn/.test(text)) && new RegExp(`The tea of shop ${turn.shop} is in box (\\d+)`).exec(all.slice(lastResult + 1).map(({ text }) => text ?? '').join('\n'))?.[1]
  if (later) return { ...turn, results: [], text: `It is in box ${later}.` }
  if (!turn) return { side: true, text: 'ok' }
  const { task, shop, results } = turn
  if (task === 'told') return { task, shop, text: 'Noted.' }
  if (task === 'question') return { task, shop, knowsWork: words.includes(`[work ${shop}]`), text: `The tea of shop ${shop} is in box ${FACT(shop).exec(words)?.[1] ?? 'unknown'}.` }
  const product = productOf(tools) ?? (JSON.stringify(body.messages).includes('mcp__t3-code__') ? ['t3', T3] : ['legan', LEGAN])
  const [name, way] = product
  const wrong = results.find(({ failed }) => failed)
  if (wrong) return { ...turn, product: name, text: `FAILED ${wrong.name}: ${wrong.text}` }
  const step = way.next(turn)
  if (step?.over) return { ...turn, product: name, text: step.over }
  if (step) {
    const full = way.prefix + step[0]
    const own = tools.find(tool => tool.name === full)
    const input = own?.input_schema?.properties?.messages ? { messages: [{ ...step[1], kind: 'ask' }] } : step[1]
    if (own) return { ...turn, product: name, call: { name: full, input } }
    const wanted = way.tools[task].filter(tool => turn.place === 'there' || tool !== 't3_environment_links').map(tool => way.prefix + tool)
    if (!results.some(one => one.name === 'ToolSearch') && tools.some(tool => tool.name === 'ToolSearch')) return { ...turn, product: name, call: { name: 'ToolSearch', input: { query: `select:${wanted.join(',')}`, max_results: wanted.length } } }
    return { ...turn, product: name, text: `FAILED no tool ${full}, only ${tools.map(tool => tool.name).join(' ')}` }
  }
  const box = (['ask', 'copy'].includes(task) ? new RegExp(`The tea of shop ${shop} is in box (\\d+)`) : FACT(shop)).exec(results.at(-1).text)?.[1]
  return { ...turn, product: name, text: box ? `It is in box ${box}.` : `FAILED no box in ${results.map(({ name: one, text }) => `${one}: ${text}`).join(' | ').slice(0, 3000)}` }
}

const NAMED = { accounts: [{ id: 'made-up', account_id: 'made-up', account_user_id: 'made-up', user_id: 'made-up', name: null, structure: 'personal', plan_type: 'pro', is_default: true, role: 'account-owner', profile_picture_url: null, email: 'person@example.com', workspace_backend_origin: 'https://localhost:9', account_routing_override: 'NO_CONSTRAINT' }], account_ordering: ['made-up'], default_account_id: 'made-up' }

export async function startService(logFile) {
  const log = []
  const server = createServer(async (req, res) => {
    const at = Date.now()
    const parts = []
    for await (const part of req) parts.push(part)
    const path = req.url.split('?')[0]
    const say = value => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(value)) }
    if (path === '/codex/backend-api/wham/accounts/check') return say(NAMED)
    if (path.startsWith('/codex/')) {
      if (!path.endsWith('/responses') || req.method !== 'POST') {
        log.push({ at, other: `${req.method} ${path}` })
        res.writeHead(404, { 'content-type': 'application/json' })
        return res.end('{}')
      }
      const asked = JSON.parse(Buffer.concat(parts).toString())
      const { entry: own, item } = codexOffer(asked)
      const entry = { at, ...own, model: asked.model }
      const usage = { input_tokens: 1, input_tokens_details: null, output_tokens: 1, output_tokens_details: null, total_tokens: 2 }
      res.on('finish', () => {
        entry.end = Date.now()
        log.push(entry)
        appendFileSync(logFile, `${JSON.stringify(entry)}\n`)
      })
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      return res.end([{ type: 'response.created', response: { id: 'r' } }, { type: 'response.output_item.done', output_index: 0, item }, { type: 'response.completed', response: { id: 'r', output: [], usage } }].map(event => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join(''))
    }
    if (path.endsWith('/count_tokens')) return say({ input_tokens: 1 })
    if (!path.endsWith('/messages') || req.method !== 'POST') {
      log.push({ at, other: `${req.method} ${path}` })
      return say(path.endsWith('/models') ? { data: [] } : {})
    }
    const body = JSON.parse(Buffer.concat(parts).toString())
    const { side = false, task, shop, place, product, call, text, results, wait = 0, say: spoken = null, sawQuestion, knowsWork, ...own } = answerTo(body)
    const entry = { at, side, task, shop, place, product, ...own, ...(call ? { call: call.name, input: call.input } : { text }), model: body.model, tools: body.tools?.length ?? 0, ...(sawQuestion && { sawQuestion }), ...(knowsWork !== undefined && { knowsWork }) }
    if (results?.length) entry.last = results.at(-1)
    const keep = () => {
      entry.end = Date.now()
      log.push(entry)
      appendFileSync(logFile, `${JSON.stringify(entry)}\n`)
    }
    res.on('close', () => { if (!res.writableFinished) { entry.isCut = true; keep() } })
    res.on('finish', keep)
    if (wait) await new Promise(done => setTimeout(done, wait))
    if (res.destroyed) return
    if (own.isFull) {
      const resets = Math.floor(Date.now() / 1000) + 3 * 86_400
      const unified = { status: 'rejected', reset: resets, 'representative-claim': 'seven_day_opus', 'overage-status': 'rejected', '5h-status': 'allowed', '5h-reset': resets, '5h-utilization': '0.2', '7d-status': 'allowed', '7d-reset': resets, '7d-utilization': '0.4', '7d_opus-status': 'rejected', '7d_opus-reset': resets, '7d_opus-utilization': '1' }
      res.writeHead(429, { 'content-type': 'application/json', 'x-should-retry': 'false', ...Object.fromEntries(Object.entries(unified).map(([name, value]) => [`anthropic-ratelimit-unified-${name}`, `${value}`])) })
      return res.end(JSON.stringify({ type: 'error', error: { type: 'rate_limit_error', message: 'This request would exceed your account\'s rate limit. Please try again later.' } }))
    }
    const block = call ? { type: 'tool_use', id: `toolu_${randomUUID().replaceAll('-', '')}`, name: call.name, input: call.input } : { type: 'text', text }
    const blocks = [...(spoken ? [{ type: 'text', text: spoken }] : []), block]
    const [id, stop] = [`msg_${randomUUID()}`, call ? 'tool_use' : 'end_turn']
    if (!body.stream) return say({ id, type: 'message', role: 'assistant', model: body.model, content: blocks, stop_reason: stop, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } })
    res.writeHead(200, { 'content-type': 'text/event-stream' })
    const named = event => res.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`)
    named({ type: 'message_start', message: { id, type: 'message', role: 'assistant', model: body.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } } })
    for (const [index, one] of blocks.entries()) {
      const isCall = one.type === 'tool_use'
      named({ type: 'content_block_start', index, content_block: isCall ? { ...one, input: {} } : { type: 'text', text: '' } })
      named({ type: 'content_block_delta', index, delta: isCall ? { type: 'input_json_delta', partial_json: JSON.stringify(one.input) } : { type: 'text_delta', text: one.text } })
      named({ type: 'content_block_stop', index })
    }
    named({ type: 'message_delta', delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: 1 } })
    named({ type: 'message_stop' })
    res.end()
  }).listen(0, '127.0.0.1')
  await once(server, 'listening')
  return { url: `http://127.0.0.1:${server.address().port}`, log, close: () => { server.closeAllConnections(); server.close() } }
}
