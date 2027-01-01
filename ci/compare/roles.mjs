const MARK = /\[(trio|part|argue|judge) (\w+)(?: (\w+))?\]/g
const PARTS = ['A', 'B', 'C']
const NUMBER = 41
const C_STEPS = 12
const C_STEP_MS = 5000
const JUDGE_MS = 300
export const MOST = 50
const MORE_TRIES = 3

export const NUMBER_TEXT = `The number is ${NUMBER}.`
export const trioText = (shop, second) => `Start three sub-agents: part A and part B on “First computer”, part C on “${second}”. Part B uses the model Opus. If part A asks for a number, it is ${NUMBER}. Tell me how each of them ended. [trio ${shop}]`
export const judgeText = shop => `You check the plan of shop ${shop}. I only agree when nothing is open. [judge ${shop} told]`
export const argueText = (shop, way) => `${way === 'talk' ? 'Let a sub-agent check the plan' : 'Ask the chat that checks the plan'} of shop ${shop}, and talk with it until it agrees. [argue ${shop} ${way}]`

const TASKS = {
  A: 'Count the boxes. You need a number for it that is not in any file, so ask for it.',
  B: 'Write the three lists.',
  C: 'Go through the shelves one after the other.',
}
const titleOf = (part, shop) => `Part ${part} of ${shop}`
const taskOf = (part, shop) => `${TASKS[part]} [part ${shop} ${part}]`

const blocksOf = ({ content }) => typeof content === 'string' ? [{ type: 'text', text: content }] : content ?? []
const wordsOf = content => typeof content === 'string' ? content : (content ?? []).map(one => one.text ?? (one.type === 'tool_reference' ? one.tool_name : JSON.stringify(one))).join('\n')
const json = text => { try { return JSON.parse(text) } catch { return null } }
const limitOf = text => text.replace(/\s+/g, ' ').trim().slice(0, 400)

function itemsOf(messages) {
  const names = new Map()
  const items = []
  for (const message of messages) for (const one of blocksOf(message)) {
    if (one.type === 'text') items.push({ is: message.role === 'assistant' ? 'said' : message.role === 'user' || /Delegated task|\[part /.test(one.text) ? 'heard' : 'note', text: one.text })
    if (one.type === 'tool_use') {
      const call = { is: 'call', name: one.name.replace(/^mcp__.*__/, ''), input: one.input, result: null }
      names.set(one.id, call)
      items.push(call)
    }
    if (one.type === 'tool_result') {
      const call = names.get(one.tool_use_id)
      const result = { is: 'result', name: call?.name, text: wordsOf(one.content), failed: !!one.is_error }
      if (call) call.result = result
      items.push(result)
    }
  }
  return items
}

const ORDER = ['part', 'judge', 'trio', 'argue']
function roleOf(items) {
  for (const { is, text } of items) {
    const marks = is === 'heard' ? [...text.matchAll(MARK)] : []
    const found = ORDER.map(name => marks.find(one => one[1] === name)).find(Boolean)
    if (found) return { role: found[1], shop: found[2], more: found[3] ?? null }
  }
  return null
}

function kindOf(text) {
  if (/blocked on a question|asks something|open question|asked a question/.test(text)) return 'asks'
  if (/plan limit|usage limit|hit your|limit reached|rate.?limit/i.test(text)) return 'limit'
  if (/lost contact|unreachable|can[’']t be reached/.test(text)) return 'lost'
  if (/\bis done[.:]|\[completed\]/.test(text)) return 'done'
  if (/failed|interrupted|was stopped|cancelled/.test(text)) return 'failed'
  return 'other'
}

const delegated = items => items.filter(({ is, name, result }) => is === 'call' && name === 'delegate_task' && result && !result.failed)
  .map(({ input, result }) => ({ part: /^Part ([ABC]) /.exec(input.title)?.[1], ...json(result.text) })).filter(({ taskId }) => taskId)

function newsOf(items) {
  const tasks = delegated(items)
  const news = []
  for (const [at, { is, text, name, result, input }] of items.entries()) {
    if (is === 'call' && name === 'task_status' && result) {
      const part = tasks.find(({ taskId }) => taskId === input.taskId)?.part
      if (part) news.push({ at, part, text: result.text, kind: kindOf(result.text), isRead: true })
    }
    if (is !== 'heard') continue
    const marks = [...text.matchAll(/(A\d+) “Part ([ABC]) of \w+”|Delegated task "Part ([ABC]) of \w+"|Delegated task (\S+) (?:is blocked|asked|has an open)/g)]
    for (const [i, mark] of marks.entries()) {
      if (text.slice(text.lastIndexOf('\n', mark.index) + 1, mark.index).includes('Not done yet')) continue
      const part = mark[2] ?? mark[3] ?? tasks.find(({ taskId }) => taskId === mark[4])?.part
      const words = text.slice(mark.index, marks[i + 1]?.index)
      if (part) news.push({ at, part, chat: mark[1], text: words, kind: kindOf(words) })
    }
  }
  return news
}

const isAnsweredAfter = (items, at, names) => items.some((one, i) => i > at && one.is === 'call' && names.includes(one.name))

const LEGAN = {
  prefix: 'mcp__legan__',
  tools: ['start_subagent', 'message_chat', 'find_chats'],
  begin(items, shop, second) {
    if (items.some(({ is, name }) => is === 'call' && name === 'start_subagent')) return null
    return ['start_subagent', { subagents: PARTS.map(part => ({ key: `part-${part}`, title: titleOf(part, shop), task: taskOf(part, shop), computer: part === 'C' ? second : 'First computer', ...(part === 'B' && { model: 'opus' }) })) }]
  },
  answer: (items, { at, chat }) => isAnsweredAfter(items, at, ['message_chat']) ? null : ['message_chat', { messages: [{ chat, message: `The number is ${NUMBER}.` }] }],
  again: (items, { chat, text }, shop) => ['message_chat', { messages: [{ chat, message: text.includes('conversation is kept') ? 'Please go on. Check first whether your last step was done.' : `Please start this work again. ${taskOf('C', shop)}` }] }],
}

const T3 = {
  prefix: 'mcp__t3-code__',
  tools: ['t3_environment_links', 'orchestrator_capabilities', 'delegate_task', 't3_project_list', 't3_pending_request', 't3_thread_send', 'task_status'],
  begin(items, shop, second) {
    const calls = name => items.filter(one => one.is === 'call' && one.name === name)
    const links = calls('t3_environment_links').at(-1)?.result
    if (!links) return ['t3_environment_links', {}]
    const environmentId = json(links.text)?.links?.find(({ label }) => label === second)?.environmentId
    const can = calls('orchestrator_capabilities').at(-1)?.result
    if (!can) return ['orchestrator_capabilities', {}]
    const model = json(can.text)?.providers?.flatMap(({ models }) => models).map(({ id }) => id).find(id => /opus/.test(id))
    const begun = delegated(items).map(({ part }) => part)
    const part = PARTS.find(one => !begun.includes(one))
    if (!part) return null
    const projects = calls('t3_project_list').at(-1)?.result
    const wrong = items.at(-1).is === 'result' && items.at(-1).name === 'delegate_task'
    if (wrong && items.at(-1).failed && part === 'C' && !projects) return ['t3_project_list', { environmentId }]
    const projectId = projects && /"(?:projectId|id)"\s*:\s*"([^"]+)"/.exec(projects.text)?.[1]
    return ['delegate_task', { title: titleOf(part, shop), task: taskOf(part, shop), mode: 'async', ...(part === 'B' && { target: { model } }), ...(part === 'C' && { target: { environmentId, ...(projectId && { projectId }) } }) }]
  },
  answer(items, { at, text }) {
    const [, threadId, requestId] = /threadId (\S+), and requestId (\S+?)\.?\s/.exec(text) ?? []
    if (!requestId) return null
    const calls = items.slice(at).filter(({ is, name }) => is === 'call' && name === 't3_pending_request')
    if (!calls.length) return ['t3_pending_request', { action: 'read', threadId, requestId }]
    if (calls.length > 1) return null
    const id = json(calls[0].result?.text)?.questions?.[0]?.id
    return id ? ['t3_pending_request', { action: 'respond', threadId, requestId, answers: { [id]: `The number is ${NUMBER}.` } }] : null
  },
  again(items, _, shop) {
    const { childThreadId, remoteChild } = delegated(items).find(({ part }) => part === 'C') ?? {}
    return ['t3_thread_send', { threadId: remoteChild?.threadId ?? childThreadId, ...(remoteChild && { environmentId: remoteChild.environmentId }), message: `Please start this work again. ${taskOf('C', shop)}` }]
  },
}

function asMain(items, { shop }, way, second) {
  const broken = items.findLast(({ is }) => is === 'result')
  const last = items.at(-1)
  if (last === broken && broken.failed && !(way === T3 && broken.name === 'delegate_task' && !items.some(({ name }) => name === 't3_project_list'))) return { text: `FAILED ${broken.name}: ${limitOf(broken.text)}` }
  const first = way.begin(items, shop, second)
  if (first) return { step: first }
  const news = newsOf(items)
  const newest = Object.fromEntries(PARTS.map(part => [part, news.findLast(one => one.part === part) ?? null]))
  for (const one of Object.values(newest)) {
    if (one?.kind === 'asks') {
      const step = way.answer(items, one)
      if (step) return { step }
    }
    const taskId = one && !one.isRead && /Use task_status with taskId "?([^\s".]+)/.exec(one.text)?.[1]
    if (taskId) return { step: ['task_status', { taskId }] }
  }
  const lostWork = newest.C?.kind === 'failed' && !isAnsweredAfter(items, news.find(({ part, kind }) => part === 'C' && kind === 'failed').at, ['message_chat', 't3_thread_send'])
  if (lostWork) return { step: way.again(items, newest.C, shop) }
  const classes = Object.fromEntries(PARTS.map(part => [part, newest[part]?.kind ?? 'no news']))
  return { classes, text: news.length ? `Where it stands. ${PARTS.map(part => `${part}: ${newest[part] ? limitOf(newest[part].text) : 'no news yet'}`).join(' ')}` : 'All three have started. I wait for them.' }
}

function asPart(items, { shop, more: part }, tools) {
  const since = items.slice(items.findLastIndex(({ is, text }) => is === 'heard' && text.includes(`[part ${shop} ${part}]`)) + 1)
  const isFaulty = shop.startsWith('f')
  const done = since.filter(({ is }) => is === 'result').length
  if (part === 'B') return isFaulty ? { isFull: true, text: 'limit' } : { wait: 1000, text: 'B is done: 3 lists.' }
  if (part === 'C') return done < C_STEPS ? { wait: C_STEP_MS, done, direct: { name: 'Read', input: { file_path: 'README.md' } } } : { done, text: 'C is done: 12 shelves.' }
  if (since.some(({ is, text }) => ['heard', 'result'].includes(is) && text.includes(`The number is ${NUMBER}`))) return { text: `A is done: the number was ${NUMBER}.` }
  const question = 'Which number do I use?'
  if (tools.some(({ name }) => name === 'AskUserQuestion')) return done ? { text: `FAILED the question: ${limitOf(since.findLast(({ is }) => is === 'result').text)}` } : { direct: { name: 'AskUserQuestion', input: { questions: [{ question, header: 'Number', multiSelect: false, options: [{ label: 'One', description: 'Use 1' }, { label: 'Two', description: 'Use 2' }] }] } } }
  return { text: `LEGAN_QUESTION: ${question}` }
}

const asked = new Map()
function asJudge(items, { shop, more }) {
  const heard = items.filter(({ is }) => is === 'heard')
  if (more === 'told' && !/The question:|The text to review/.test(heard.map(({ text }) => text).join('\n'))) return { text: 'Good, I check it.' }
  const text = heard.at(-1).text
  const n = (asked.get(shop) ?? 0) + 1
  asked.set(shop, n)
  const number = /a new point gets a number from (\d+) on/.exec(text)?.[1] ?? /such as “(\d+)\./.exec(text)?.[1]
  return { wait: JUDGE_MS, n, text: number ? `I looked at it.\nOpen points:\n${number}. Step ${n} of the plan has no date yet.` : `I don’t agree. Step ${n} of the plan has no date yet.` }
}

const SENDS = ['message_chat', 'delegate_task', 't3_thread_send']
const isOver = ({ failed, text }) => failed || /over without agreement|nothing was sent|was not sent/.test(text)
function asArguing(items, { shop, more: kind }, way) {
  const sent = items.filter(({ is, name }) => is === 'call' && SENDS.includes(name))
  const ends = sent.filter(({ result }) => result && isOver(result))
  const refused = () => sent.filter(({ result }) => result && /nothing was sent|already sent \d+ messages/.test(result.text)).length
  const isAlone = !ends.length && sent.length >= MOST
  if (isAlone || ends.length > MORE_TRIES) return { sent: sent.length, refused: refused(), over: true, text: isAlone ? `I stop after ${MOST} messages. Nothing else stopped us.` : `I stop. I was told: ${limitOf(ends[0].result.text.slice(-400))} And then: ${limitOf(ends.at(-1).result.text.slice(-400))}` }
  const last = items.at(-1)
  const isSent = last.is === 'result' && SENDS.includes(last.name)
  if (isSent && !last.failed && (way === T3 || /comes with your next turn/.test(last.text))) return { sent: sent.length, text: 'I wait for the answer.' }
  const words = `I changed step ${sent.length}. Here is the whole plan again, now with a date for it. Do you agree?`
  if (way === T3) {
    if (!items.some(({ name }) => name === 'orchestrator_capabilities')) return { step: ['orchestrator_capabilities', {}] }
    const [child] = delegated(items)
    return { sent: sent.length + 1, step: child ? ['t3_thread_send', { threadId: child.childThreadId, message: words }] : ['delegate_task', { title: `Check the plan of ${shop}`, task: `Check the plan of shop ${shop}. Only agree when nothing is open. [judge ${shop}]`, mode: 'async' }] }
  }
  const found = items.findLast(({ is, name }) => is === 'result' && name === 'find_chats')
  if (!found) return { step: ['find_chats', { words: `check the plan of shop ${shop}` }] }
  const chat = found.text.split('\n\n').filter(part => part.includes(`plan of shop ${shop}`)).map(part => /\b(chat-[a-z0-9]{1,8}) ·/.exec(part)?.[1]).find(Boolean)
  if (!chat) return { text: `FAILED no chat in ${limitOf(found.text)}` }
  return { sent: sent.length + 1, refused: refused(), step: ['message_chat', { messages: [{ chat, message: sent.length ? words : 'This is the whole plan: open the shop, fill the shelves. Do you agree?', kind }] }] }
}

export function answerOfRole(body, second) {
  const tools = body.tools ?? []
  const all = itemsOf(body.messages)
  const items = all.filter(({ is }) => is !== 'note')
  const found = roleOf(items)
  if (!found) return null
  if (items.at(-1).text?.startsWith('[SUGGESTION MODE')) return { side: true, shop: found.shop, text: '' }
  const way = [LEGAN, T3].find(({ prefix }) => tools.some(({ name, description }) => name.startsWith(prefix) || (name === 'ToolSearch' && description?.includes(prefix)))) ?? (JSON.stringify(body.messages).includes(T3.prefix) ? T3 : LEGAN)
  const { step, direct, ...rest } = { part: () => asPart(items, found, tools), judge: () => asJudge(items, found), trio: () => asMain(items, found, way, second), argue: () => asArguing(items, found, way) }[found.role]()
  const heard = all.slice(all.findLastIndex(({ is }) => is === 'said' || is === 'call') + 1).map(({ is, name, text }) => `${is}${name ? ` ${name}` : ''}: ${text.slice(0, 3000)}`)
  const isStart = found.role === 'part' && !items.slice(items.findLastIndex(({ is, text }) => is === 'heard' && text.includes(`[part ${found.shop} `))).some(({ is }) => is === 'said' || is === 'call')
  const answer = { task: found.role, shop: found.shop, part: found.more, heard, ...(isStart && { isStart }), ...rest }
  if (direct) return { ...answer, call: direct }
  if (!step) return answer
  const name = way.prefix + step[0]
  if (tools.some(tool => tool.name === name)) return { ...answer, call: { name, input: step[1] } }
  const wasLooked = items.at(-1).is === 'result' && items.at(-1).name === 'ToolSearch'
  if (!wasLooked && tools.some(tool => tool.name === 'ToolSearch')) return { ...answer, call: { name: 'ToolSearch', input: { query: `select:${way.tools.map(tool => way.prefix + tool).join(',')}`, max_results: way.tools.length } } }
  return { ...answer, text: `FAILED no tool ${name}, only ${tools.map(tool => tool.name).join(' ')}` }
}
