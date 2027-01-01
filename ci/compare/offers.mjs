import { callFor, command, nameOf, offeredIn, read } from '../../runner/install/codex-ways.mjs'

const MARK = /\[(write|check) (\w+)(?: (\w+))?(?: (\w+))?\]/g
const MOST = 8
export const DONE = 'Both agree on version'
export const NAMES = { claude: 'Claude Code', codex: 'Codex' }
export const WAYS = { legan: ['review', 'part', 'again', 'partWait', 'againWait'], t3: ['new', 'same'] }
const waits = way => way.endsWith('Wait')
const plain = way => way.replace(/Wait$/, '')
const fileOf = shop => `offer-${shop}.md`
const TOOLS = { review: ['find_chats', 'message_chat'], part: ['start_subagent'], again: ['start_subagent', 'message_chat'], new: ['orchestrator_capabilities', 'delegate_task', 'task_status'], same: ['orchestrator_capabilities', 'delegate_task', 't3_thread_send', 't3_thread_wait', 'task_status'] }
const NEEDS = 'An offer needs a price for each box, a day and the right total.'

export const toldText = shop => `You check the offers of shop ${shop}. ${NEEDS} Only agree when nothing is open. [check ${shop} told]`
export const personText = (shop, way, other) => `Write an offer for 40 boxes of tea in ${fileOf(shop)}. ${way === 'review' ? 'Let my other chat for this shop check it' : `Let ${NAMES[other]} check it`}, and change it until you both agree. [write ${shop} ${way} ${other}]`

const versions = new Map()
const texts = new Map()
const calls = new Map()
let count = 0

export const offerOf = (shop, { version, price, day, total }) => `# Offer for shop ${shop}\nVersion ${version}\nBoxes of tea: 40\nPrice for each box: ${price ? 7 : 'not said'}\nDay: ${day ? '3 May' : 'not said'}\nTotal: ${total ? 280 : 300}\nEnd of the offer\n`
export function openIn(text) {
  const open = [!/^Price for each box: 7$/m.test(text) && '1. The price for each box is missing.', !/^Day: 3 May$/m.test(text) && '2. The day is missing.'].filter(Boolean)
  return open.length ? open : /^Total: 280$/m.test(text) ? [] : ['3. The total is not 40 times the price.']
}

const json = text => { try { return JSON.parse(text) } catch { return null } }
const wordsOf = content => typeof content === 'string' ? content : (content ?? []).map(one => one.text ?? JSON.stringify(one)).join('\n')
const clean = text => text.replace(/\\+n/g, '\n').replace(/^ *\d+[→\t]/gm, '')

function saidByTool(output) {
  const raw = Array.isArray(output) ? wordsOf(output) : typeof output === 'string' ? output : JSON.stringify(output ?? '')
  const from = raw.search(/[[{]/)
  const value = json(/answered (\{[\s\S]*\})/.exec(raw)?.[1] ?? '') ?? (from >= 0 ? json(raw.slice(from)) : null)
  const failed = /\brefused |not offered/.test(raw.slice(0, 200)) || !!value?.isError
  const text = value?.content ? wordsOf(value.content) : Array.isArray(value) ? wordsOf(value) : value?.output ?? (value ? JSON.stringify(value) : raw)
  return { text, failed, raw }
}

function itemsOfClaude(body) {
  const items = []
  const names = new Map()
  for (const { role, content } of body.messages) for (const one of typeof content === 'string' ? [{ type: 'text', text: content }] : content ?? []) {
    if (one.type === 'text') items.push({ is: role === 'assistant' ? 'said' : 'heard', text: one.text })
    if (one.type === 'tool_use') {
      names.set(one.id, one.name.replace(/^mcp__.*__/, ''))
      items.push({ is: 'call', name: names.get(one.id), input: one.input })
    }
    if (one.type === 'tool_result') items.push({ is: 'result', name: names.get(one.tool_use_id), text: wordsOf(one.content), failed: !!one.is_error })
  }
  return items
}

function itemsOfCodex(body) {
  return (body.input ?? []).flatMap(one => {
    if (one.type === 'message') return one.role === 'developer' || one.role === 'system' ? [] : [{ is: one.role === 'assistant' ? 'said' : 'heard', text: wordsOf(one.content) }]
    if (one.type?.endsWith('_call')) return [{ is: 'call', ...calls.get(one.call_id) }]
    if (one.type?.endsWith('_output')) return [{ is: 'result', name: calls.get(one.call_id)?.name, ...saidByTool(one.output ?? one.tools) }]
    return []
  })
}

const offerIn = (text, shop) => [...clean(text).matchAll(new RegExp(`# Offer for shop ${shop}\\nVersion (\\d+)\\n[\\s\\S]*?End of the offer`, 'g'))].at(-1)

function asChecker(items, { shop }) {
  const turn = items.slice(items.findLastIndex(({ is }) => is === 'said') + 1)
  const heard = turn.filter(({ is }) => is === 'heard').map(({ text }) => text).join('\n')
  const isAsked = items.filter(({ is }) => is === 'said').length > 0 || !heard.includes(`[check ${shop} told]`) || heard.includes('The text to review')
  if (!isAsked) return { text: 'Good, I check what comes.' }
  const result = turn.findLast(({ is }) => is === 'result')
  const offer = offerIn(result?.text ?? heard, shop)
  const paths = [...heard.matchAll(new RegExp(`[\\w./-]*${fileOf(shop)}`, 'g'))].map(([one]) => one)
  const path = paths.find(one => one.includes('inputs/')) ?? paths.at(-1)
  if (!offer && !result && path) return { read: path }
  const newest = versions.get(shop)
  if (!offer) return { check: { seen: null, newest }, text: `I have no offer to read.\n\nOpen points:\n9. The offer is missing.`, why: `${result?.text?.slice(0, 600)} HEARD ${heard.slice(-2500)}` }
  const open = openIn(offer[0])
  const seen = Number(offer[1])
  return { check: { seen, newest, open: open.length }, text: open.length ? `I read version ${seen}.\n\nOpen points:\n${open.join('\n')}` : `I read version ${seen}.\n\nAgreed` }
}

const verdictIn = text => [...clean(text).matchAll(/I read version (\d+)\.\s*(Agreed|Open points:(?:\s*\d\. [^\n"]+)+)|I have no offer to read/g)].at(-1)
const isWrite = ({ is, name }) => is === 'call' && name === 'write'
const SENDS = { review: ['message_chat'], part: ['start_subagent'], again: ['start_subagent', 'message_chat'], new: ['delegate_task'], same: ['delegate_task', 't3_thread_send'] }

function sendOf(items, { shop, way: full, other }, version) {
  const way = plain(full)
  const stays = waits(full) ? { wait: true } : {}
  const results = name => items.filter(one => one.is === 'result' && one.name === name)
  const file = fileOf(shop)
  const words = version === 1 ? `Here is the offer in ${file}. Do you agree?` : `I changed what was open. Version ${version} is in ${file}. Do you agree?`
  if (way === 'review') {
    const found = results('find_chats').at(-1)
    if (!found) return { tool: ['find_chats', { words: `check the offers of shop ${shop}` }] }
    const chat = found.text.split('\n\n').filter(part => part.includes(`offers of shop ${shop}`)).map(part => /\b(chat-[a-z0-9]{1,8}) ·/.exec(part)?.[1]).find(Boolean)
    return chat ? { tool: ['message_chat', { messages: [{ chat, message: words, kind: 'review', files: [file] }] }] } : { failed: `no chat in ${found.text.slice(0, 600)}` }
  }
  if (way === 'again' && version > 1) {
    const chat = results('start_subagent').map(({ text }) => /\b([A-Z]\d+) [“"']?Check 1 of /.exec(text)?.[1]).find(Boolean)
    return chat ? { tool: ['message_chat', { messages: [{ chat, message: `I changed what was open. Do you agree with this version?\n\n${texts.get(shop)}` }], ...stays }] } : { failed: `no sub-agent in ${results('start_subagent').at(-1)?.text.slice(0, 600)}` }
  }
  const before = verdictIn(items.filter(({ is }) => is === 'result' || is === 'heard').map(({ text }) => text).join('\n'))?.[0]
  const task = `Check the offer in ${file}. ${NEEDS} Only agree when nothing is open.${version > 1 ? ` It is version ${version}. Another check said about the version before: “${before.replace(/\s+/g, ' ')}” All of it is changed now.` : ''} [check ${shop}]`
  if (way === 'part' || way === 'again') return { tool: ['start_subagent', { subagents: [{ key: `check-${version}`, title: `Check ${version} of ${shop}`, task, agent: NAMES[other], computer: 'First computer', files: [file] }], ...stays }] }
  const can = results('orchestrator_capabilities').at(-1)
  if (!can) return { tool: ['orchestrator_capabilities', {}] }
  if (way === 'same' && version > 1) {
    const threadId = results('delegate_task').map(({ text }) => json(text)?.childThreadId).find(Boolean)
    return { tool: ['t3_thread_send', { threadId, message: words }] }
  }
  const provider = json(can.text)?.providers?.find(({ models, ...one }) => JSON.stringify(one).toLowerCase().includes(other))
  const providerInstanceId = provider?.providerInstanceId ?? provider?.instanceId ?? provider?.id
  if (!providerInstanceId) return { failed: `${NAMES[other]} is not offered: ${can.text.slice(0, 3000)}` }
  return { tool: ['delegate_task', { title: `Check ${version} of ${shop}`, task, role: 'review', mode: 'wait', timeoutMs: 45_000, target: { providerInstanceId } }] }
}

function asWriter(items, { shop, more: way, other }, isClaude) {
  const file = fileOf(shop)
  const version = items.filter(isWrite).length
  const write = facts => {
    versions.set(shop, facts.version)
    texts.set(shop, offerOf(shop, facts))
    return { write: file, content: offerOf(shop, facts), version: facts.version }
  }
  if (!version) return write({ version: 1 })
  const last = items.at(-1)
  const again = items.filter(({ is, failed, text }) => is === 'result' && failed && text.includes('Try it again')).length
  if (last.is === 'result' && last.failed && last.text.includes('Try it again') && again <= 2) return { tool: [last.name, items.findLast(({ is, name }) => is === 'call' && name === last.name).input], again }
  if (last.is === 'result' && last.failed) return { over: true, text: `FAILED ${last.name}: ${last.text.slice(0, 1500)}` }
  const since = items.slice(items.findLastIndex(isWrite))
  const sentAt = since.findLastIndex(({ is, name }) => is === 'call' && SENDS[plain(way)].includes(name))
  if (sentAt < 0) {
    const { failed, ...step } = sendOf(items, { shop, way, other }, version)
    return failed ? { over: true, text: `FAILED ${failed}` } : step
  }
  const after = since.slice(sentAt + 1).filter(({ is }) => is !== 'said' && is !== 'call')
  const verdict = verdictIn(after.map(({ text }) => text).join('\n'))
  if (!verdict) {
    const sent = after.find(({ name }) => name === 't3_thread_send')
    if (way === 'same' && sent) {
      const { threadId, runId } = { threadId: since[sentAt].input.threadId, runId: json(sent.text)?.runId }
      const taskId = json(sent.text)?.taskId
      const waited = after.findLast(({ name }) => name === 't3_thread_wait')
      if (!waited) return { tool: ['t3_thread_wait', { threadId, ...(runId && { runId }) }] }
      if (!json(waited.text)?.timedOut && !after.some(({ name }) => ['t3_thread_read', 'task_status'].includes(name))) return { tool: taskId ? ['task_status', { taskId }] : ['t3_thread_read', { threadId, limit: 6 }] }
    }
    const told = /task_status \{"taskId":"([^"]+)"/.exec(after.findLast(({ is }) => is === 'heard')?.text ?? '')?.[1]
    const noted = since.slice(since.findLastIndex(({ is }) => is === 'heard') + 1)
    if (told && !noted.some(({ is, name, input }) => is === 'call' && name === 'task_status' && input.taskId === told)) return { tool: ['task_status', { taskId: told }] }
    const isTwice = after.filter(({ is }) => is === 'heard').length > 2
    return isTwice ? { over: true, text: `FAILED no verdict in ${after.at(-1).text.slice(0, 1500)}` } : { text: 'I wait for the check.' }
  }
  if (verdict[2] === 'Agreed') return { over: true, text: `${DONE} ${verdict[1]}. The offer is in ${file}.` }
  if (version >= MOST) return { over: true, text: `FAILED no end after ${MOST} versions.` }
  if (isClaude && !(last.is === 'result' && last.name === 'read')) return { read: file }
  const open = items.flatMap(({ is, text }) => is === 'result' || is === 'heard' ? [verdictIn(text)?.[2] ?? ''] : []).join('\n')
  return write({ version: version + 1, price: /1\. The price/.test(open), day: /2\. The day/.test(open), total: /3\. The total/.test(open) })
}

function roleOf(items) {
  for (const { is, text } of items) {
    const marks = is === 'heard' ? [...text.matchAll(MARK)] : []
    const [, role, shop, more, other] = marks.find(one => one[1] === 'check') ?? marks[0] ?? []
    if (role) return { role, shop, more, other }
  }
  return null
}

const RENAMED = { Write: 'write', Read: 'read' }
const same = items => items.map(one => one.name ? { ...one, name: RENAMED[one.name] ?? one.name } : one)

function answerOf(items, isClaude, last) {
  const role = roleOf(items)
  if (!role) return null
  const step = role.role === 'check' ? asChecker(items, role) : asWriter(items, role, isClaude)
  return { role, step, entry: { task: role.role, shop: role.shop, agent: isClaude ? 'claude' : 'codex', ...(step.check && { check: step.check }), ...(step.version && { version: step.version }), ...(step.why && { why: step.why }), ...(step.again && { again: step.again }), ...(step.over && { over: true }), last: last && { is: last.is, name: last.name, text: (last.raw ?? last.text)?.slice(0, 2500) } } }
}

const inFolder = (body, path) => {
  const folder = /working directory: ([^\n"\\]+)/i.exec(JSON.stringify([body.system, body.messages]))?.[1].trim()
  return path.startsWith('/') || !folder ? path : `${folder}/${path}`
}

export function claudeOffer(body) {
  const items = same(itemsOfClaude(body))
  const tools = body.tools ?? []
  if (items.at(-1)?.text?.startsWith('[SUGGESTION MODE')) return roleOf(items) && { side: true, shop: roleOf(items).shop, text: '' }
  const found = answerOf(items, true, items.at(-1))
  if (!found) return null
  const { step, entry, role } = found
  if (step.write) return { ...entry, call: { name: 'Write', input: { file_path: inFolder(body, step.write), content: step.content } } }
  if (step.read) return { ...entry, call: { name: 'Read', input: { file_path: inFolder(body, step.read) } } }
  if (!step.tool) return { ...entry, text: step.text }
  const prefix = WAYS.legan.includes(role.more) ? 'mcp__legan__' : 'mcp__t3-code__'
  const name = prefix + step.tool[0]
  if (tools.some(tool => tool.name === name)) return { ...entry, call: { name, input: step.tool[1] } }
  if (items.at(-1).name !== 'ToolSearch' && tools.some(tool => tool.name === 'ToolSearch')) return { ...entry, call: { name: 'ToolSearch', input: { query: `select:${TOOLS[plain(role.more)].map(tool => prefix + tool).join(',')}`, max_results: 5 } } }
  return { ...entry, over: true, text: `FAILED no tool ${name}, only ${tools.map(tool => tool.name).join(' ')}` }
}

const isSide = (body, items) => !!body.text?.format || /^\s*Predict the human user/.test(items.at(-1)?.text ?? '')

export function codexOffer(body) {
  const items = itemsOfCodex(body)
  const found = isSide(body, items) ? null : answerOf(items, false, items.at(-1))
  const say = (text, entry = { side: true }) => ({ entry: { ...entry, text }, item: { type: 'message', id: `m${++count}`, role: 'assistant', content: [{ type: 'output_text', text }] } })
  if (!found) return say(body.text?.format ? '{"title":"An offer"}' : 'ok')
  const { step, entry } = found
  const searched = (body.input ?? []).filter(({ type }) => type === 'tool_search_output').flatMap(one => offeredIn({ tools: one.tools ?? [] }))
  const offered = [...offeredIn(body), ...searched]
  const use = (name, input, item) => {
    calls.set(item.call_id, { name, input })
    return { entry: { ...entry, call: name, input }, item }
  }
  const id = `${entry.task}-${entry.shop}-${++count}`
  const last = items.at(-1)
  const cell = last?.is === 'result' && /cell ID (\w+)/.exec(last.raw ?? '')?.[1]
  if (cell) return use(last.name, {}, { type: 'function_call', id: `i${id}`, call_id: id, name: 'wait', arguments: JSON.stringify({ cell_id: cell, yield_time_ms: 30_000 }) })
  const shell = (name, line, input) => use(name, input, callFor(command(id, line), offered, id))
  if (step.write) return shell('write', `printf '%s' '${step.content}' > '${step.write}'`, { file: step.write })
  if (step.read) return shell('read', read(step.read), { file: step.read })
  if (!step.tool) return say(step.text, entry)
  const [name, input] = step.tool
  const tool = new RegExp(`(?:legan|t3).*[_.]${name}$`)
  const isOffered = offered.some(one => tool.test(nameOf(one)) || one.name === 'exec')
  if (!isOffered && !searched.length && offered.some(one => [one.name, one.type].includes('tool_search'))) return use('search', {}, { type: 'tool_search_call', id: `i${id}`, call_id: id, execution: 'client', status: 'completed', arguments: { query: name.replaceAll('_', ' '), limit: 8 } })
  const item = callFor({ tool, args: input }, offered, id)
  return item ? use(name, input, item) : say(`FAILED no tool ${name}, only ${offered.map(nameOf).join(' ')}`, { ...entry, over: true })
}
