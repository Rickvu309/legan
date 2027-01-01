import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve, sep } from 'node:path'
import { createInterface } from 'node:readline'
import { setTimeout as sleep } from 'node:timers/promises'
import { randomBytes, randomUUID } from 'node:crypto'
import { readCalls } from '../core/call-log.mjs'
import { logCall } from './state.mjs'
import { ASKERS, rememberedIn, talk, talkStep } from './talk.mjs'
import { STEP_MS, doPart, partStep } from './team.mjs'
import { toolsAt, toolsOver } from './tools.mjs'
import { logTo } from './work.mjs'

const home = process.env.STAND_IN_HOME
const calls = process.env.ACCEPTANCE_AGENT_CALLS || join(home, 'agent-calls.jsonl')
const args = process.argv.slice(2)
const out = message => console.log(JSON.stringify(message))
const refuse = line => {
  console.error(line)
  process.exitCode = 1
}

const MODEL = 'gpt-6.3-astra'
const refusal = message => ({ error: { code: -32600, message } })

function threadOf({ threadId = timedId(), cwd, runtimeWorkspaceRoots, model, approvalPolicy, approvalsReviewer, modelProvider, permissions, config }) {
  const mayWrite = args.some(arg => arg.startsWith(`permissions.${permissions}.filesystem=`) && arg.includes('":tmpdir"="write"'))
  return {
    cwd, runtimeWorkspaceRoots, model, approvalPolicy, approvalsReviewer, modelProvider, reasoningEffort: config.model_reasoning_effort ?? null, activePermissionProfile: { id: permissions, extends: null },
    sandbox: mayWrite ? { type: 'workspaceWrite', writableRoots: [], networkAccess: false, excludeTmpdirEnvVar: false, excludeSlashTmp: true } : { type: 'readOnly', networkAccess: false },
    thread: { id: threadId, modelProvider },
  }
}

const isKept = session => readCalls(calls).some(call => call.session === session)

let turn = null

const ANSWERS = {
  initialize: () => ({ userAgent: 'codex' }),
  'account/read': () => ({ account: { type: 'chatgpt', email: `${process.env.STAND_IN_PERSON || 'owner'}@stock-room.test`, planType: 'plus' }, requiresOpenaiAuth: true }),
  'config/read': () => ({ config: { model: null, model_provider: null, model_reasoning_effort: null }, origins: {}, layers: [] }),
  'configRequirements/read': () => ({ requirements: null }),
  'model/list': () => ({ data: [{ id: MODEL, model: MODEL, isDefault: true }], nextCursor: null }),
  'thread/read': ({ threadId }) => isKept(threadId) ? { thread: { id: threadId, modelProvider: 'openai' } } : refusal(`no rollout found for thread id ${threadId}`),
  'thread/start': params => threadOf(params),
  'thread/resume': params => isKept(params.threadId) ? threadOf(params) : refusal(`no rollout found for thread id ${params.threadId}`),
  'turn/start': ({ threadId, input }) => {
    turn = { id: timedId(), threadId, unread: [] }
    setImmediate(openTurn, input[0].text)
    return { turn: { id: turn.id, status: 'inProgress', items: [], error: null } }
  },
  'turn/steer': ({ threadId, expectedTurnId, input }) => {
    if (!turn || turn.threadId !== threadId || turn.id !== expectedTurnId) return refusal('no active turn to steer')
    turn.unread.push(input[0].text)
    return { turnId: turn.id }
  },
}

function serve() {
  createInterface({ input: process.stdin }).on('line', line => {
    const { id, method, params } = JSON.parse(line)
    if (id === undefined) return
    const answer = Object.hasOwn(ANSWERS, method) ? ANSWERS[method](params ?? {}) : refusal(`the stand-in does not answer ${method}`)
    out({ id, ...(answer.error?.code ? answer : { result: answer }) })
  }).on('close', () => { if (turn) process.exit(0) })
}

function sandbox(command) {
  const target = /^echo \w+> "(.+)"$/.exec(command)?.[1]
  if (!target) return refuse('the stand-in sandbox shows nothing')
  if (!resolve(target).startsWith(process.cwd() + sep)) return refuse('Permission denied')
  writeFileSync(target, 'legan')
}

const timedId = () => {
  const now = Date.now().toString(16).padStart(12, '0')
  return `${now.slice(0, 8)}-${now.slice(8)}-7000-8000-${randomBytes(6).toString('hex')}`
}

const SERVER = 'legan_work'

let closeTools = () => {}

async function openTools(shows) {
  const start = `mcp_servers.${SERVER}.`
  const set = Object.fromEntries(args.filter(arg => arg.startsWith(start)).map(arg => [arg.slice(start.length, arg.indexOf('=')), JSON.parse(arg.slice(arg.indexOf('=') + 1))]))
  const { send, close } = toolsOver(set.command, set.args)
  closeTools = close
  const tools = toolsAt({ send, allowed: set.enabled_tools })
  await tools.open()
  return (name, input) => shows({ type: 'mcp_tool_call', server: SERVER, tool: name, arguments: input }, async () => {
    const text = await tools.call(name, input)
    return [text, { result: { content: [{ type: 'text', text }] } }]
  })
}

const execOut = {
  begins: session => {
    out({ type: 'thread.started', thread_id: session })
    out({ type: 'turn.started' })
  },
  item: (item, isDone) => out({ type: isDone ? 'item.completed' : 'item.started', item: { ...item, status: isDone ? 'completed' : 'in_progress' } }),
  reads: () => [],
  ends: () => out({ type: 'turn.completed', usage: { input_tokens: 1, output_tokens: 1 } }),
  fails: message => out({ type: 'turn.failed', error: { message } }),
}

const OPEN_TYPES = { mcp_tool_call: 'mcpToolCall', command_execution: 'commandExecution', agent_message: 'agentMessage' }
const tell = (method, params) => out({ method, params: { threadId: turn.threadId, ...params } })
const openItem = (item, isDone) => tell(isDone ? 'item/completed' : 'item/started', { turnId: turn.id, item })

function readOpen(text) {
  const item = { id: randomUUID(), type: 'userMessage', content: [{ type: 'text', text }] }
  const day = join(process.env.CODEX_HOME || join(homedir(), '.codex'), 'sessions', ...new Date().toISOString().slice(0, 10).split('-'))
  mkdirSync(day, { recursive: true })
  appendFileSync(join(day, `rollout-stand-in-${turn.threadId}.jsonl`), `${JSON.stringify({ type: 'event_msg', payload: { type: 'item_completed', thread_id: turn.threadId, turn_id: turn.id, item: { type: 'UserMessage', id: item.id, content: item.content } } })}\n`)
  openItem(item, false)
  openItem(item, true)
  return text.split('\n').at(-1)
}

const openOut = {
  begins: () => {},
  item: ({ type, ...item }, isDone) => openItem({ ...item, type: OPEN_TYPES[type], status: isDone ? 'completed' : 'inProgress' }, isDone),
  reads: () => turn.unread.splice(0).map(readOpen),
  ends: () => tell('turn/completed', { turn: { id: turn.id, status: 'completed', items: [], error: null } }),
  fails: message => tell('turn/completed', { turn: { id: turn.id, status: 'failed', items: [], error: { message } } }),
}

async function openTurn(prompt) {
  const { threadId } = turn
  readOpen(prompt)
  await work(prompt, { session: threadId, resume: isKept(threadId) ? threadId : null, to: openOut })
  turn.id = null
}

async function execute() {
  const chunks = []
  for await (const chunk of process.stdin) chunks.push(chunk)
  const resume = ['fork', 'resume'].includes(args[3]) ? args.at(-2) : null
  await work(Buffer.concat(chunks).toString('utf8'), { session: args[3] === 'fork' ? timedId() : resume ?? randomUUID(), resume, to: execOut })
}

async function work(prompt, { session, resume, to }) {
  const step = partStep(prompt)
  const log = logTo(calls)
  const talks = talkStep(prompt)
  log({ chat: talks ?? 'part', part: step?.name, session, resume, marker: 'chat', agent: 'codex', real: false, promptChars: prompt.length, prompt, filesAtStart: [] })
  process.on('SIGTERM', () => process.exit(143))
  to.begins(session)
  let used = 0
  const says = text => {
    const item = { id: `text_${++used}`, type: 'agent_message', text }
    to.item(item, true)
  }
  const end = (code, tells) => {
    tells()
    log({ ended: true, code })
    process.exitCode = code
    closeTools()
  }
  const reads = () => {
    const texts = to.reads()
    if (texts.length) says(`I read: ${texts.join(' and ')}`)
    return texts
  }
  const shows = async (made, act) => {
    const item = { id: `tool_${++used}`, ...made }
    to.item(item, false)
    const [answer, more] = await act()
    to.item({ ...item, ...more }, true)
    const texts = reads()
    return made.type === 'mcp_tool_call' ? answer : texts
  }
  const countOnce = () => shows({ type: 'command_execution', command: `sleep ${STEP_MS / 1000}` }, async () => [await sleep(STEP_MS), { exit_code: 0, exitCode: 0 }])
  try {
    if (!step && !talks) throw new Error('it answers only the parts of a team and chats that ask each other')
    says(talks ? await talk(talks, { prompt, use: ASKERS.includes(talks) ? await openTools(shows) : null, remembered: rememberedIn(readCalls(calls), resume) }) : await doPart(step, countOnce, prompt))
    reads()
    end(0, to.ends)
  } catch (error) {
    end(1, () => to.fails(`The stand-in could not finish: ${error.message}`))
  }
}

if (args[0] !== 'exec') logCall(home, 'codex', args)
if (args.includes('--version')) console.log('codex-cli 0.177.3')
else if (args.includes('app-server')) serve()
else if (args[0] === 'login') console.log('Logged in using ChatGPT')
else if (args[0] === 'debug') console.log(JSON.stringify({ models: [{ slug: MODEL, visibility: 'list', supported_in_api: true }] }))
else if (args.includes('mcp')) console.log('[]')
else if (args.includes('sandbox')) sandbox(args.at(-1))
else if (args[0] === 'exec') await execute()
else refuse(`the stand-in Codex does not know ${args[0]}`)
