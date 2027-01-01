import { writeFileSync } from 'node:fs'
import { join, resolve, sep } from 'node:path'
import { createInterface } from 'node:readline'
import { randomBytes, randomUUID } from 'node:crypto'
import { readCalls } from '../core/call-log.mjs'
import { logCall } from './state.mjs'
import { ASKERS, rememberedIn, talk, talkStep } from './talk.mjs'
import { doPart, partStep } from './team.mjs'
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

const ANSWERS = {
  initialize: { userAgent: 'codex' },
  'account/read': { account: { type: 'chatgpt', email: `${process.env.STAND_IN_PERSON || 'owner'}@stock-room.test`, planType: 'plus' }, requiresOpenaiAuth: true },
  'config/read': { config: {}, origins: {}, layers: [] },
  'configRequirements/read': { requirements: null },
}

function serve() {
  createInterface({ input: process.stdin }).on('line', line => {
    const { id, method } = JSON.parse(line)
    if (id === undefined) return
    out(Object.hasOwn(ANSWERS, method) ? { id, result: ANSWERS[method] } : { id, error: { code: -32600, message: `the stand-in does not answer ${method}` } })
  })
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

async function openTools() {
  const start = `mcp_servers.${SERVER}.`
  const set = Object.fromEntries(args.filter(arg => arg.startsWith(start)).map(arg => [arg.slice(start.length, arg.indexOf('=')), JSON.parse(arg.slice(arg.indexOf('=') + 1))]))
  const { send, close } = toolsOver(set.command, set.args)
  closeTools = close
  const tools = toolsAt({ send, allowed: set.enabled_tools })
  await tools.open()
  let used = 0
  return async (name, input) => {
    const item = { id: `tool_${++used}`, type: 'mcp_tool_call', server: SERVER, tool: name, arguments: input }
    out({ type: 'item.started', item: { ...item, status: 'in_progress' } })
    const text = await tools.call(name, input)
    out({ type: 'item.completed', item: { ...item, result: { content: [{ type: 'text', text }] }, status: 'completed' } })
    return text
  }
}

async function work() {
  const chunks = []
  for await (const chunk of process.stdin) chunks.push(chunk)
  const prompt = Buffer.concat(chunks).toString('utf8')
  const step = partStep(prompt)
  const log = logTo(calls)
  const talks = talkStep(prompt)
  const resume = ['fork', 'resume'].includes(args[3]) ? args.at(-2) : null
  const session = args[3] === 'fork' ? timedId() : resume ?? randomUUID()
  log({ chat: talks ?? 'part', part: step?.name, session, resume, marker: 'chat', agent: 'codex', real: false, promptChars: prompt.length, prompt, filesAtStart: [] })
  process.on('SIGTERM', () => process.exit(143))
  out({ type: 'thread.started', thread_id: session })
  out({ type: 'turn.started' })
  const end = (code, ...events) => {
    events.forEach(out)
    log({ ended: true, code })
    process.exitCode = code
    closeTools()
  }
  const fails = message => end(1, { type: 'turn.failed', error: { message } })
  if (!step && !talks) return fails('The stand-in Codex answers only the parts of a team and chats that ask each other.')
  try {
    const text = talks ? await talk(talks, { prompt, use: ASKERS.includes(talks) ? await openTools() : null, remembered: rememberedIn(readCalls(calls), resume) }) : await doPart(step)
    end(0, { type: 'item.completed', item: { id: 'item_0', type: 'agent_message', text } }, { type: 'turn.completed', usage: { input_tokens: 1, output_tokens: 1 } })
  } catch (error) {
    fails(`The stand-in could not finish: ${error.message}`)
  }
}

if (args[0] !== 'exec') logCall(home, 'codex', args)
if (args.includes('--version')) console.log('codex-cli 0.177.3')
else if (args.includes('app-server')) serve()
else if (args[0] === 'login') console.log('Logged in using ChatGPT')
else if (args[0] === 'debug') console.log(JSON.stringify({ models: [{ slug: 'gpt-6.3-astra', visibility: 'list', supported_in_api: true }] }))
else if (args.includes('mcp')) console.log('[]')
else if (args.includes('sandbox')) sandbox(args.at(-1))
else if (args[0] === 'exec') await work()
else refuse(`the stand-in Codex does not know ${args[0]}`)
