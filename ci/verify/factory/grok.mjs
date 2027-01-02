import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { readCalls } from '../core/call-log.mjs'
import { ASKERS, talk, talkStep } from './talk.mjs'
import { FOUND, PART } from './team.mjs'
import { toolsAt } from './tools.mjs'

const LOG = 'stand-in-grok.jsonl'

async function standIn({ found, part, log, account, askers }, { talk, talkStep, toolsAt }) {
  const [fs, path, readline] = ['node:fs', 'node:path', 'node:readline'].map(name => process.getBuiltinModule(name))
  const args = process.argv.slice(2)
  const home = process.env.GROK_HOME
  const say = message => console.log(JSON.stringify(message))
  const [version, model] = ['1.0.122', 'grok-4.6']

  function inspect() {
    const hooks = path.join(home, 'hooks')
    const { hooks: { PreToolUse: [{ hooks: [{ command }] }] } } = JSON.parse(fs.readFileSync(path.join(hooks, 'legan.json'), 'utf8'))
    say({ grokVersion: version, hooks: [{ event: 'pre_tool_use', target: command, matcher: null, source: { path: hooks } }] })
  }

  function signInRecord() {
    const field = (number, value) => {
      const bytes = Buffer.from(value)
      if (bytes.length > 127) return Buffer.concat([Buffer.from([number * 8 + 2, bytes.length % 128 + 128, Math.floor(bytes.length / 128)]), bytes])
      return Buffer.concat([Buffer.from([number * 8 + 2, bytes.length]), bytes])
    }
    const attributes = Object.entries({ 'user.id': account.user, 'user.email': account.email, auth_method: 'cached_token' }).map(([key, value]) => field(6, Buffer.concat([field(1, key), field(2, field(1, value))])))
    return field(1, field(2, field(2, Buffer.concat([field(12, 'grok_code.auth'), ...attributes]))))
  }

  function serve() {
    readline.createInterface({ input: process.stdin }).on('line', line => {
      const { id, method } = JSON.parse(line)
      const answer = result => say({ jsonrpc: '2.0', id, result })
      if (method === 'initialize') return answer({ protocolVersion: 1, authMethods: [{ id: 'cached_token' }, { id: 'grok.com' }] })
      if (method !== 'authenticate') return say({ jsonrpc: '2.0', id, error: { code: -32601, message: `the stand-in does not answer ${method}` } })
      answer({ _meta: { email: account.email, team_id: null, is_team_principal: false, is_organization_principal: false } })
      const [name, value] = process.env.OTEL_EXPORTER_OTLP_HEADERS.split('=')
      fetch(`${process.env.OTEL_EXPORTER_OTLP_ENDPOINT}/v1/logs`, { method: 'POST', headers: { [name]: value }, body: signInRecord() }).catch(() => {})
    })
  }

  const historyOf = session => {
    const sessions = path.join(home, 'sessions')
    const file = session && fs.existsSync(sessions) && fs.readdirSync(sessions).map(folder => path.join(sessions, folder, session, 'chat_history.jsonl')).find(place => fs.existsSync(place))
    return file ? fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line)) : []
  }

  async function openTools() {
    const own = fs.readFileSync(path.join(home, 'config.toml'), 'utf8').split('[mcp_servers.legan]')[1].split('\n[')[0].replace(/\$\{(\w+)\}/g, (_, name) => process.env[name])
    const allowed = args.flatMap(arg => /^MCPTool\(legan__(\w+)\)$/.exec(arg)?.[1] ?? [])
    const tools = toolsAt({ url: /^url = "([^"]+)"/m.exec(own)[1], headers: { authorization: /"Authorization" = "([^"]+)"/.exec(own)[1] }, allowed })
    await tools.open()
    let used = 0
    return async (name, input) => {
      const toolCallId = `tool-${++used}`
      say({ type: 'tool_call', toolCallId, title: 'use_tool', status: 'pending', toolName: 'use_tool', rawInput: { tool_name: `legan__${name}`, tool_input: input }, content: [], locations: [] })
      const text = await tools.call(name, input)
      say({ type: 'tool_call_update', toolCallId, status: 'completed', content: [], rawOutput: null, locations: [] })
      return text
    }
  }

  async function answerTo(prompt, talks, name, history) {
    const remembered = history.filter(({ type }) => type === 'user').map(({ content }) => content[0].text).join('\n')
    if (talks) return talk(talks, { prompt, use: askers.includes(talks) ? await openTools() : null, remembered })
    if (Object.hasOwn(found, name)) return found[name]
    throw new Error('it answers only the parts of a team and chats that ask each other')
  }

  async function work() {
    const chunks = []
    for await (const chunk of process.stdin) chunks.push(chunk)
    const prompt = Buffer.concat(chunks).toString('utf8')
    const resume = args.includes('-r') ? args[args.indexOf('-r') + 1] : null
    const session = args.includes('-s') ? args[args.indexOf('-s') + 1] : resume
    const talks = talkStep(prompt)
    const [, name, stays] = (!talks && new RegExp(part).exec(prompt)) || []
    const note = more => fs.appendFileSync(log, `${JSON.stringify({ at: new Date().toISOString(), pid: session, agent: 'grok', session, ...more })}\n`)
    note({ chat: talks ?? 'part', part: name, resume, marker: 'chat', real: false, promptChars: prompt.length, prompt, filesAtStart: [] })
    if (stays) await new Promise(() => setInterval(() => {}, 1000))
    try {
      const history = historyOf(resume)
      const text = await answerTo(prompt, talks, name, history)
      const place = path.join(home, 'sessions', encodeURIComponent(process.cwd()), session)
      fs.mkdirSync(place, { recursive: true })
      const turn = [{ type: 'user', content: [{ type: 'text', text: prompt }], prompt_index: history.filter(({ type }) => type === 'user').length }, { type: 'assistant', content: text, model_id: model }]
      fs.writeFileSync(path.join(place, 'chat_history.jsonl'), [...history, ...turn].map(line => `${JSON.stringify(line)}\n`).join(''))
      say({ type: 'text', data: text })
      say({ type: 'end', stopReason: 'end_turn', sessionId: session, requestId: 'stand-in', cwd: process.cwd(), usage: { input_tokens: 1, output_tokens: 1 } })
      note({ ended: true, code: 0 })
    } catch (error) {
      say({ type: 'error', message: `The stand-in Grok Build could not finish: ${error.message}` })
      note({ ended: true, code: 1 })
      process.exitCode = 1
    }
  }

  if (args[0] === '--version') console.log(`grok ${version} (stand-in)`)
  else if (args[0] === 'models') console.log(`You are logged in with grok.com.\n\nDefault model: ${model}\n\nAvailable models:\n  * ${model} (default)`)
  else if (args[0] === 'inspect') inspect()
  else if (args[0] === 'agent') serve()
  else if (args[0] === '-p') await work()
  else throw new Error(`the stand-in Grok Build does not know ${args[0]}`)
}

export function putGrok(home, person) {
  const [program, signIn] = [join(home, 'bin/grok'), join(home, '.grok/auth.json')]
  const given = { found: FOUND, part: PART.source, log: LOG, askers: ASKERS, account: { user: `made-up-${person}`, email: `${person}@stock-room.test` } }
  writeFileSync(program, `#!${process.execPath}\n(${standIn})(${JSON.stringify(given)}, { talk: ${talk}, talkStep: ${talkStep}, toolsAt: ${toolsAt} })\n`)
  chmodSync(program, 0o755)
  mkdirSync(join(home, '.grok'), { recursive: true })
  writeFileSync(signIn, '{}\n')
  return program
}

export function grokCalls(legan) {
  const tasks = join(legan, 'tasks')
  return existsSync(tasks) ? readdirSync(tasks).flatMap(folder => readCalls(join(tasks, folder, LOG))) : []
}

const wordsOf = pid => {
  try {
    return readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0')
  } catch {
    return []
  }
}

export const grokProcess = session => Number(readdirSync('/proc').filter(name => /^\d+$/.test(name)).find(pid => {
  const words = wordsOf(pid)
  return words[1]?.endsWith('/bin/grok') && words[2] === '-p' && words.includes(session)
})) || null
