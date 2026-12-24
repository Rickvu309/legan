import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { chatStep, doChat } from './chat.mjs'
import { logCall, readTool, setMode } from './state.mjs'
import { doWork, logTo, workStep } from './work.mjs'

const PEOPLE = {
  owner: { email: 'owner@stock-room.test', orgId: '00000000-0000-4000-8000-000000000001', orgName: 'Stock Room', subscriptionType: 'max' },
  partner: { email: 'partner@stock-room.test', orgId: '00000000-0000-4000-8000-000000000001', orgName: 'Stock Room', subscriptionType: 'max' },
  other: { email: 'someone.else@stock-room.test', orgId: '00000000-0000-4000-8000-000000000002', orgName: 'Another Shop', subscriptionType: 'pro' },
}
const home = process.env.STAND_IN_HOME
const real = process.env.ACCEPTANCE_REAL_CLAUDE || ''
const calls = (process.env.ACCEPTANCE_AGENT_CALLS ||= join(home, 'agent-calls.jsonl'))
const args = process.argv.slice(2)
const valueOf = flag => (args.includes(flag) ? args[args.indexOf(flag) + 1] : null)
const out = message => console.log(JSON.stringify(message))
const { mode } = readTool(home, 'claude')

function auth(action) {
  logCall(home, 'claude', args)
  if (action === 'login') setMode(home, 'claude', 'ready')
  if (action === 'logout') setMode(home, 'claude', 'signed_out')
  if (action === 'login' || action === 'logout') return console.log(action === 'login' ? 'Login successful.' : 'Successfully logged out from your Anthropic account.')
  if (action !== 'status') {
    console.error(`error: unknown command '${action}'`)
    process.exitCode = 1
    return
  }
  if (mode === 'signed_out') {
    console.log(JSON.stringify({ loggedIn: false, authMethod: 'none', apiProvider: 'firstParty' }, null, 2))
    process.exitCode = 1
    return
  }
  console.log(JSON.stringify({ loggedIn: true, authMethod: 'claude.ai', apiProvider: 'firstParty', ...PEOPLE[mode === 'changed' ? 'other' : process.env.STAND_IN_PERSON || 'owner'], loginExpiresAt: mode === 'expired' ? new Date(Date.now() - 3_600_000).toISOString() : null }, null, 2))
}

function refused(prompt) {
  const log = logTo(calls)
  log({ model: valueOf('--model'), resume: valueOf('--resume'), marker: mode, real: false, promptChars: prompt.length, filesAtStart: [] })
  out({ type: 'system', subtype: 'init', session_id: randomUUID(), model: 'stand-in' })
  const text = mode === 'expired' ? 'Failed to authenticate. API Error: 401 {"type":"error","error":{"type":"authentication_error","message":"OAuth token has expired. Please obtain a new token or refresh your existing token."}}' : 'Not logged in · Please run /login'
  out({ type: 'result', subtype: 'success', is_error: true, result: text, total_cost_usd: 0, duration_ms: 10 })
  log({ ended: true, code: 1 })
  process.exitCode = 1
}

function work(found, prompt) {
  const log = logTo(calls)
  const session = valueOf('--resume') ?? randomUUID()
  log({ ...found, session, model: valueOf('--model'), resume: valueOf('--resume'), marker: 'work', real: false, promptChars: prompt.length, prompt, filesAtStart: [] })
  out({ type: 'system', subtype: 'init', session_id: session, model: 'stand-in' })
  process.on('SIGTERM', () => process.exit(143))
  doWork(found.step, prompt, { out, end: code => {
    log({ ended: true, code })
    process.exitCode = code
  } })
}

function chat(step, prompt) {
  const log = logTo(calls)
  const session = valueOf('--resume') ?? randomUUID()
  log({ chat: step, session, model: valueOf('--model'), resume: valueOf('--resume'), marker: 'chat', real: false, promptChars: prompt.length, prompt, filesAtStart: [] })
  out({ type: 'system', subtype: 'init', session_id: session, model: 'stand-in' })
  process.on('SIGTERM', () => process.exit(143))
  return doChat(step, prompt, args, { out, end: code => {
    log({ ended: true, code })
    process.exitCode = code
  } })
}

const OLD = '2.1.320'
const VERSION = process.env.STAND_IN_CLAUDE_VERSION || '2.1.347'
const stand = () => import('../../acceptance/agent.mjs')
const logged = () => (existsSync(calls) ? readFileSync(calls, 'utf8').trim().split('\n').filter(Boolean).map(line => JSON.parse(line)) : [])

if (args[0] === 'auth' && real) spawn(real, args, { stdio: 'inherit' }).on('close', code => process.exit(code ?? 1))
else if (args[0] === 'auth') auth(args[1])
else if (args.includes('--version')) await (real ? stand() : console.log(`${mode === 'outdated' ? OLD : VERSION} (Claude Code)`))
else {
  const chunks = []
  for await (const chunk of process.stdin) chunks.push(chunk)
  const prompt = Buffer.concat(chunks).toString('utf8')
  const found = workStep(prompt, valueOf('--resume'), logged())
  if (mode === 'expired' || mode === 'signed_out') refused(prompt)
  else if (found) work(found, prompt)
  else if (chatStep(prompt)) await chat(chatStep(prompt), prompt)
  else {
    Object.defineProperty(process, 'stdin', { value: Readable.from([prompt]) })
    await stand()
  }
}
