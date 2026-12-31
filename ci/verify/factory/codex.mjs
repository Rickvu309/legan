import { writeFileSync } from 'node:fs'
import { join, resolve, sep } from 'node:path'
import { createInterface } from 'node:readline'
import { randomUUID } from 'node:crypto'
import { logCall } from './state.mjs'
import { doPart, partStep } from './team.mjs'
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

async function work() {
  const chunks = []
  for await (const chunk of process.stdin) chunks.push(chunk)
  const prompt = Buffer.concat(chunks).toString('utf8')
  const step = partStep(prompt)
  const log = logTo(calls)
  const session = randomUUID()
  log({ chat: 'part', part: step?.name, session, marker: 'chat', agent: 'codex', real: false, promptChars: prompt.length, prompt, filesAtStart: [] })
  process.on('SIGTERM', () => process.exit(143))
  out({ type: 'thread.started', thread_id: session })
  out({ type: 'turn.started' })
  const end = (code, ...events) => {
    events.forEach(out)
    log({ ended: true, code })
    process.exitCode = code
  }
  if (!step) return end(1, { type: 'turn.failed', error: { message: 'The stand-in Codex answers only the parts of a team.' } })
  end(0, { type: 'item.completed', item: { id: 'item_0', type: 'agent_message', text: await doPart(step) } }, { type: 'turn.completed', usage: { input_tokens: 1, output_tokens: 1 } })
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
