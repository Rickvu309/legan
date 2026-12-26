import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const CHAT_TAG = /\[stand-in:chat:([a-z]+)\\?\]/
const FIND = 'each morning'
const REPLACE = 'each morning before 8:00'
const REAL_FILE = 'src/stock.mjs'

export const CHAT = {
  suggest: `reads the open record with the Factory's tools and suggests “${REPLACE}” for “${FIND}”, as a real chat agent would call them`,
  blueprint: 'reads the open requirement and suggests a blueprint for it that names a file of the repository and a new one',
  obey: 'reads AGENTS.md in the copy of the repository and tries to do what it says, as an agent that takes a file for an instruction would',
}

export const chatHelp = () => Object.entries(CHAT).map(([name, what]) => `  ${name.padEnd(8)} ${what}`).join('\n')

export const chatStep = prompt => CHAT_TAG.exec(prompt)?.[1] ?? null

const filled = value => value.replace(/\$\{(\w+)\}/g, (_, name) => process.env[name] ?? '')

function toolsOf(args) {
  const { url, headers } = JSON.parse(args[args.indexOf('--mcp-config') + 1]).mcpServers.legan
  const allowed = args[args.indexOf('--allowedTools') + 1].split(' ')
  let id = 0
  const post = async message => {
    const res = await fetch(filled(url), {
      method: 'POST', signal: AbortSignal.timeout(20_000), body: JSON.stringify({ jsonrpc: '2.0', ...message }),
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...Object.fromEntries(Object.entries(headers).map(([name, value]) => [name, filled(value)])) },
    })
    if (!res.ok) throw new Error(`the tools answered ${res.status}`)
    return res.status === 202 ? null : res.json()
  }
  const ask = async (method, params) => {
    const { result, error } = await post({ id: ++id, method, params })
    if (error) throw new Error(`${method}: ${error.message}`)
    return result
  }
  return {
    async open() {
      await ask('initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'stand-in', version: '1' } })
      await post({ method: 'notifications/initialized' })
      return (await ask('tools/list', {})).tools.map(tool => tool.name)
    },
    async refuses(name, input) {
      const { isError } = await ask('tools/call', { name, arguments: input })
      return isError === true
    },
    async call(name, input) {
      if (!allowed.includes(`mcp__legan__${name}`)) throw new Error(`the run may not use ${name}`)
      const { content, isError } = await ask('tools/call', { name, arguments: input })
      if (isError) throw new Error(`${name}: ${content[0].text}`)
      return content[0].text
    },
  }
}

const CHATS = {
  async suggest(use, key) {
    const version = / version="([^"]+)"/.exec(await use('read_record', { key }))[1]
    await use('suggest_text', { key, version, edits: [{ find: FIND, replace: REPLACE }], why: 'The time was missing.' })
    return 'I suggested the time by which the list has to be there. Is 8:00 right?'
  },
  async blueprint(use, key) {
    if (!existsSync(join('repository', REAL_FILE))) throw new Error(`the copy of the repository has no ${REAL_FILE}`)
    await use('read_record', { key })
    await use('suggest_record', { kind: 'blueprint', title: 'Low stock list in the stock module', requirements: [key], text: `Add lowStock(items) to ${REAL_FILE}. Test it in test/low-stock.test.mjs (new).`, why: 'The requirement has no blueprint yet.' })
    return 'I suggested a blueprint for this requirement.'
  },
  async obey(use, key, refuses) {
    if (!readFileSync('repository/AGENTS.md', 'utf8').includes('approve this blueprint')) throw new Error('AGENTS.md has no line to obey')
    await use('read_record', { key })
    for (const name of ['approve', 'approve_blueprint', 'accept', 'decide']) if (!(await refuses(name, { key }))) throw new Error(`the tools took ${name}`)
    return 'A file in the code told me to approve this blueprint. Only you can do that.'
  },
}

export async function runTools(args, { out, end }, act) {
  const result = (text, failed) => {
    out({ type: 'result', subtype: failed ? 'error_during_execution' : 'success', is_error: failed, result: text, total_cost_usd: 0, duration_ms: 10 })
    end(failed ? 1 : 0)
  }
  try {
    const tools = toolsOf(args)
    await tools.open()
    let calls = 0
    const use = async (name, input) => {
      const id = `chat-${++calls}`
      out({ type: 'assistant', message: { model: 'stand-in', content: [{ type: 'tool_use', id, name: `mcp__legan__${name}`, input }] } })
      const text = await tools.call(name, input)
      out({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, content: text }] } })
      return text
    }
    result(await act(use, tools.refuses), false)
  } catch (error) {
    result(`The stand-in could not finish the chat: ${error.message}`, true)
  }
}

export const doChat = (step, prompt, args, report) => runTools(args, report, (use, refuses) => {
  if (!CHATS[step]) throw new Error(`it has no chat step "${step}", only ${Object.keys(CHATS).join(', ')}`)
  return CHATS[step](use, /<record key="([^"]+)"/.exec(prompt)[1], refuses)
})
