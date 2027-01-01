import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { setTimeout as sleep } from 'node:timers/promises'
import { QUESTION } from '../../../runner/limits.mjs'
import { hearLines } from '../../acceptance/open-input.mjs'
import { readCalls } from '../core/call-log.mjs'
import { botStep, doTurn } from './bot.mjs'
import { chatStep, doChat, runTools } from './chat.mjs'
import { askHub, hubOf } from './hub.mjs'
import { logCall, readTool, setMode } from './state.mjs'
import { ASKERS, rememberedIn, talk, talkStep } from './talk.mjs'
import { LIMITED, STEP_MS, doPart, doTeam, partStep, teamStep } from './team.mjs'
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
const keySource = () => (process.env.ACCEPTANCE_KEY_SOURCE ? { apiKeySource: process.env.ACCEPTANCE_KEY_SOURCE } : {})
let last = null
const out = message => {
  if (message.type === 'result') last = message
  console.log(JSON.stringify(message))
}
const mayGoOn = () => !last.is_error && !last.result.includes(QUESTION)
const session = valueOf('--session-id') ?? valueOf('--resume') ?? randomUUID()
let input = null
const { mode } = readTool(home, 'claude')
const hub = real ? null : hubOf(args)
if (hub) process.env.ACCEPTANCE_KEY_SOURCE = 'apiKeyHelper'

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

function refused(prompt, problem = null) {
  const log = logTo(calls)
  log({ model: valueOf('--model'), resume: valueOf('--resume'), marker: mode, real: false, promptChars: prompt.length, filesAtStart: [] })
  out({ type: 'system', subtype: 'init', session_id: randomUUID(), model: 'stand-in', ...keySource() })
  const text = problem ?? (mode === 'expired' ? 'Failed to authenticate. API Error: 401 {"type":"error","error":{"type":"authentication_error","message":"OAuth token has expired. Please obtain a new token or refresh your existing token."}}' : 'Not logged in · Please run /login')
  out({ type: 'result', subtype: 'success', is_error: true, result: text, total_cost_usd: 0, duration_ms: 10 })
  log({ ended: true, code: 1 })
  process.exitCode = 1
}

function work(found, prompt) {
  const log = logTo(calls)
  const session = valueOf('--resume') ?? randomUUID()
  log({ ...found, session, model: valueOf('--model'), resume: valueOf('--resume'), marker: 'work', real: false, promptChars: prompt.length, prompt, filesAtStart: [] })
  out({ type: 'system', subtype: 'init', session_id: session, model: 'stand-in', ...keySource() })
  process.on('SIGTERM', () => process.exit(143))
  doWork(found.step, prompt, { out, end: code => {
    log({ ended: true, code })
    process.exitCode = code
  } })
}

function chat(step, prompt, act = doChat, more = {}) {
  const log = logTo(calls)
  log({ chat: step, ...more, session, model: valueOf('--model'), resume: valueOf('--resume'), marker: 'chat', real: false, promptChars: prompt.length, prompt, filesAtStart: [] })
  out({ type: 'system', subtype: 'init', session_id: session, model: 'stand-in', ...keySource() })
  process.on('SIGTERM', () => process.exit(143))
  return act(step, prompt, args, { out, log, reads, end: code => {
    const late = mayGoOn() ? input?.take() ?? [] : []
    if (late.length) answers(late)
    log({ ended: true, code })
    process.exitCode = code
    if (mayGoOn()) input?.rest(answers)
  } })
}

const result = (text, failed = false) => out({ type: 'result', subtype: 'success', is_error: failed, result: text, total_cost_usd: 0, duration_ms: 10 })
const readText = texts => `I read: ${texts.join(' and ')}`
const answers = texts => result(readText(texts))

function reads() {
  const texts = input?.take() ?? []
  if (texts.length) out({ type: 'assistant', message: { model: 'stand-in', content: [{ type: 'text', text: readText(texts) }] } })
  return texts
}

function says(text, { end }) {
  result(text)
  end(0)
}

async function countOnce(n) {
  const id = `count-${n}`
  out({ type: 'assistant', message: { model: 'stand-in', content: [{ type: 'tool_use', id, name: 'Bash', input: { command: `sleep ${STEP_MS / 1000}` } }] } })
  await sleep(STEP_MS)
  out({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, content: 'ok' }] } })
  return reads()
}

function part(step, prompt, _args, report) {
  const its = partStep(prompt)
  if (its.name !== LIMITED) return doPart(its, countOnce, prompt).then(text => says(text, report))
  const text = 'You’ve hit your session limit'
  out({ type: 'rate_limit_event', rate_limit_info: { status: 'rejected', rateLimitType: 'five_hour', resetsAt: Math.floor(Date.now() / 1000) + 2 * 3600 } })
  out({ type: 'assistant', error: 'rate_limit', message: { model: '<synthetic>', content: [{ type: 'text', text }] } })
  result(text, true)
  report.end(1)
}

const doTalk = async (step, prompt, _args, report) => ASKERS.includes(step)
  ? runTools(args, report, use => talk(step, { prompt, use }))
  : says(await talk(step, { prompt, remembered: rememberedIn(readCalls(calls), valueOf('--resume')) }), report)

const OLD = '2.1.320'
const VERSION = process.env.STAND_IN_CLAUDE_VERSION || '2.1.347'
const stand = () => import('../../acceptance/agent.mjs')

if (args.includes('auth') && real) spawn(real, args, { stdio: 'inherit' }).on('close', code => process.exit(code ?? 1))
else if (args.includes('auth')) auth(args[args.indexOf('auth') + 1])
else if (args.includes('--version')) await (real ? stand() : console.log(`${mode === 'outdated' ? OLD : VERSION} (Claude Code)`))
else {
  const isOpen = args.includes('--replay-user-messages')
  const given = await (isOpen ? firstLine() : whole())
  if (given !== null) await begin(isOpen, isOpen ? JSON.parse(given).message.content[0].text : given)
}

async function whole() {
  const chunks = []
  for await (const chunk of process.stdin) chunks.push(chunk)
  return Buffer.concat(chunks).toString('utf8')
}

async function firstLine() {
  const chunks = []
  for (;;) {
    const chunk = process.stdin.read()
    if (chunk) chunks.push(chunk)
    if (chunk?.includes(10)) break
    if (!chunk) await Promise.race(['readable', 'end'].map(event => once(process.stdin, event)))
    if (process.stdin.readableEnded) return null
  }
  const all = Buffer.concat(chunks)
  process.stdin.unshift(all)
  return all.subarray(0, all.indexOf(10)).toString('utf8')
}

async function begin(isOpen, prompt) {
  const turn = botStep(prompt, valueOf('--allowedTools'))
  const talks = !turn && talkStep(prompt)
  const found = !turn && !talks && workStep(prompt, valueOf('--resume'), readCalls(calls))
  const team = !turn && !talks && !found && teamStep(prompt)
  const its = !turn && !talks && !found && !team && partStep(prompt)
  const problem = hub && (await askHub(hub, valueOf('--model')))
  const isSimple = !problem && (hub || !['expired', 'signed_out'].includes(mode)) && !turn && !talks && !found && !team && !its && !chatStep(prompt)
  if (isOpen && !isSimple) await new Promise(onFirst => { input = hearLines({ out, session, onFirst }) })
  if (problem) refused(prompt, problem)
  else if (!hub && (mode === 'expired' || mode === 'signed_out')) refused(prompt)
  else if (found) work(found, prompt)
  else if (turn) await chat(turn, prompt, doTurn)
  else if (talks) await chat(talks, prompt, doTalk)
  else if (team) await chat(team, prompt, doTeam)
  else if (its) await chat('part', prompt, part, { part: its.name })
  else if (chatStep(prompt)) await chat(chatStep(prompt), prompt)
  else if (isOpen) await stand()
  else {
    Object.defineProperty(process, 'stdin', { value: Readable.from([prompt]) })
    await stand()
  }
}
