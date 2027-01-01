import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { fakeAgent } from './fake-agents.mjs'

const TALK = `
function over({ command, args }) {
  const program = require('node:child_process').spawn(command, args, { stdio: ['pipe', 'pipe', 'inherit'], env: { PATH: process.env.PATH } })
  const waits = new Map()
  let id = 0
  require('node:readline').createInterface({ input: program.stdout }).on('line', line => { const answer = JSON.parse(line); waits.get(answer.id)(answer) })
  return { close: () => program.stdin.end(), asks: (method, params) => new Promise((done, failed) => {
    waits.set(++id, ({ result, error }) => error ? failed(new Error(error.message)) : done(result))
    program.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\\n')
  }) }
}
async function talk({ url, authorization, prefix, asks, close, secret }) {
  const leaks = JSON.stringify([process.env, process.argv]).includes(secret)
  const ask = asks ?? (async (method, params) => {
    const answer = await fetch(url, { method: 'POST', headers: { authorization, 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) })
    if (!answer.ok) throw new Error('refused ' + answer.status)
    return (await answer.json()).result
  })
  try {
    const { tools } = await ask('tools/list', {})
    const steps = []
    if (process.env.LEGAN_FAKE_LATE) {
      const say = word => require('node:fs').appendFileSync(process.env.LEGAN_FAKE_LATE, word + '\\n')
      for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => ask('tools/call', { name: 'find_chats', arguments: {} }).then(() => say('reached'), () => say('closed')).finally(() => process.exit()))
      say('ready')
      await new Promise(done => setTimeout(done, 30000))
    }
    const call = async (name, args) => {
      const { content, isError } = await ask('tools/call', { name, arguments: args })
      steps.push({ name, ok: !isError, text: content[0].text })
    }
    const own = /\\[calls (.*)\\]/.exec(globalThis.said ?? '')
    if (own) {
      for (const { write, name, args } of JSON.parse(own[1])) {
        if (write) require('node:fs').writeFileSync(write.path, write.text)
        else await call(name, args)
      }
      return { offered: [], steps, secret, leaks }
    }
    await call('find_chats', { words: 'prices' })
    await call('find_chats', { words: 'refuse' })
    return { offered: tools.map(tool => prefix + tool.name), steps, secret, leaks }
  } catch (error) { return { offered: [], steps: [], went: error.message.slice(0, 40) } } finally { close?.() }
}
const heard = async () => { let text = ''; for await (const part of process.stdin) text += part; globalThis.said = text; return text }
const out = event => console.log(JSON.stringify(event))
const now = Date.now().toString(16).padStart(12, '0')
const fresh = now.slice(0, 8) + '-' + now.slice(8) + '-7000-8000-' + require('node:crypto').randomBytes(6).toString('hex')
`

const CLAUDE = `
const at = process.argv.indexOf('--mcp-config')
const server = at < 0 ? null : JSON.parse(require('node:fs').readFileSync(process.argv[at + 1], 'utf8')).mcpServers.legan
const allowed = process.argv[process.argv.indexOf('--allowedTools') + 1].split(' ')
heard().then(async prompt => {
  const seen = server ? await talk({ url: server.url, authorization: server.headers.Authorization, secret: server.headers.Authorization.slice(7), prefix: 'mcp__legan__' }) : { offered: [], steps: [] }
  seen.offered = seen.offered.filter(name => allowed.includes(name))
  out({ type: 'system', subtype: 'init', session_id: process.argv.includes('--fork-session') && !prompt.includes('[stays]') ? process.argv[process.argv.indexOf('--session-id') + 1] : 'b5a0c2d4-0000-4000-8000-000000000001', model: 'made-up', mcp_servers: server ? [{ name: 'legan', status: seen.went ? 'failed' : 'connected' }] : [] })
  for (const [i, { name, ok, text }] of seen.steps.entries()) {
    out({ type: 'assistant', message: { model: 'made-up', content: [{ type: 'tool_use', id: 'toolu_' + i, name: 'mcp__legan__' + name, input: {} }] } })
    out({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'toolu_' + i, content: text, is_error: !ok }] } })
  }
  const text = JSON.stringify({ ...seen, prompt })
  out({ type: 'assistant', message: { model: 'made-up', content: [{ type: 'text', text }] } })
  out({ type: 'result', subtype: 'success', is_error: false, result: text, duration_ms: 1 })
})
`

const CODEX = `
const START = 'mcp_servers.legan_work.'
const set = Object.fromEntries(process.argv.filter(arg => arg.startsWith(START)).map(arg => [arg.slice(START.length, arg.indexOf('=')), JSON.parse(arg.slice(arg.indexOf('=') + 1))]))
heard().then(async prompt => {
  const works = set.command && set.enabled && set.default_tools_approval_mode === 'approve'
  const seen = works ? await talk({ ...over(set), secret: JSON.parse(require('node:fs').readFileSync(set.args[1], 'utf8')).secret, prefix: 'mcp__legan_work__' }) : { offered: [], steps: [] }
  seen.offered = seen.offered.filter(name => set.enabled_tools.includes(name.slice('mcp__legan_work__'.length)))
  out({ type: 'thread.started', thread_id: process.argv[5] === 'fork' && !prompt.includes('[stays]') ? fresh : '01a27d0b-9e00-7483-9b3b-68167cd22470' })
  for (const [i, { name, ok, text }] of seen.steps.entries()) {
    const item = { id: 'item_' + i, type: 'mcp_tool_call', server: 'legan_work', tool: name, arguments: {} }
    out({ type: 'item.started', item: { ...item, status: 'in_progress' } })
    out({ type: 'item.completed', item: { ...item, result: { content: [{ type: 'text', text }] }, status: ok ? 'completed' : 'failed' } })
  }
  out({ type: 'item.completed', item: { id: 'item_last', type: 'agent_message', text: JSON.stringify({ ...seen, prompt }) } })
  out({ type: 'turn.completed', usage: { input_tokens: 1, output_tokens: 1 } })
})
`

const GROK = `
const fs = require('node:fs')
const given = name => process.argv[process.argv.indexOf(name) + 1]
const set = Object.fromEntries(fs.readFileSync(process.env.GROK_HOME + '/config.toml', 'utf8').split('[mcp_servers.legan]')[1].split('\\n[')[0].split('\\n').filter(line => line.includes(' = ')).map(line => [line.slice(0, line.indexOf(' = ')), line.slice(line.indexOf(' = ') + 3).replace(/\\$\\{(\\w+)\\}/g, (_, name) => process.env[name])]))
const allowed = process.argv.filter((_, at) => process.argv[at - 1] === '--allow')
heard().then(async prompt => {
  const seen = set.url.includes('127.0.0.1') ? await talk({ url: JSON.parse(set.url), authorization: /"Authorization" = "([^"]+)"/.exec(set.headers)[1], secret: /Bearer ([^"]+)/.exec(set.headers)[1], prefix: 'legan__' }) : { offered: [], steps: [] }
  seen.offered = seen.offered.filter(name => allowed.includes('MCPTool(' + name + ')'))
  out({ type: 'available_commands', tools: ['use_tool'], commands: [] })
  for (const [i, { name, ok }] of seen.steps.entries()) {
    out({ type: 'tool_call', toolCallId: 'c' + i, title: 'use_tool', status: 'pending', toolName: 'use_tool', rawInput: { tool_name: 'legan__' + name, tool_input: {} }, content: [], locations: [] })
    out({ type: 'tool_call_update', toolCallId: 'c' + i, status: ok ? 'completed' : 'failed', content: [], rawOutput: null, locations: [] })
  }
  const text = JSON.stringify({ ...seen, prompt })
  const session = given(process.argv.includes('-s') ? '-s' : '-r')
  const folder = [process.env.GROK_HOME, 'sessions', encodeURIComponent(process.cwd()), session].join('/')
  fs.mkdirSync(folder, { recursive: true })
  fs.writeFileSync(folder + '/chat_history.jsonl', [{ type: 'user', content: [{ type: 'text', text: prompt }], prompt_index: 0 }, { type: 'assistant', content: text, model_id: 'made-up' }].map(line => JSON.stringify(line) + '\\n').join(''))
  out({ type: 'text', data: text })
  out({ type: 'end', stopReason: 'end_turn', sessionId: session, requestId: 'r', cwd: process.cwd(), usage: { input_tokens: 1, output_tokens: 1 } })
})
`

const USERS = {
  claude: { run: "process.argv.includes('-p')", script: CLAUDE },
  codex: { run: "process.argv[2] === 'exec'", script: CODEX },
  grok: { run: "process.argv.includes('-p')", script: GROK },
}

export function fakeToolUser(ctx, id) {
  const user = USERS[id]
  if (!user) return false
  const { dir, programs, commands } = ctx
  const own = [join(programs, `${id}.js`), join(dir, `${id}.js`)].find(existsSync) ?? commands[id]
  commands[id] = fakeAgent(dir, `${id}-with-tools`, `if (!(${user.run})) require(${JSON.stringify(own)})\nelse {\n  require('node:fs').appendFileSync(${JSON.stringify(join(dir, 'tool-users.calls'))}, JSON.stringify(process.argv) + '\\n')\n  require('node:fs').appendFileSync(${JSON.stringify(join(dir, 'tool-users.env'))}, JSON.stringify(process.env) + '\\n')\n${TALK}${user.script}}`)
  return commands[id]
}
