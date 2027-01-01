import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { readJsonLines } from '../json-lines.mjs'
import { setTimeout as sleep } from 'node:timers/promises'
import { AGENTS, quiet, toolsFor } from '../agents.mjs'
import { createApi } from '../api.mjs'
import { createCodexParser } from '../codex-json.mjs'
import { resolveCommand } from '../launch.mjs'
import { onlyInCi } from '../test/real-processes.mjs'
import { REMOVE } from '../test/remove.mjs'
import { toolsDoor } from '../tools-door.mjs'
import { CODEX_SERVER, givenTools } from '../tools.mjs'
import { callFor, command, nameOf, offeredIn } from './codex-ways.mjs'
import { letSandboxStart } from './let-sandbox-start.mjs'

const ASKED = 'What did we decide about prices?'
const CHILD = 'Look for the chat about prices for me.'
const REFUSAL = 'You may use only your own chats. Call find_chats first.'
const NAMES = ['find_chats', 'start_subagent', 'read_chat']
const GIVEN = NAMES.slice(0, 2)
const WAIT_MS = 15000
const LATE_MS = 8000
const CASE_MS = 90000
const CLOSE_MS = 5000
const PROGRAM = `import { appendFileSync } from 'node:fs'
import { createInterface } from 'node:readline'
const [name, file] = process.argv.slice(2)
appendFileSync(file, name + ' started\\n')
createInterface({ input: process.stdin }).on('line', line => {
  const { id, method, params } = JSON.parse(line)
  if (id === undefined) return
  const result = method === 'initialize' ? { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name, version: '1' } } : method === 'tools/list' ? { tools: [{ name: 'send', description: 'Send', inputSchema: { type: 'object', properties: {} } }] } : { content: [{ type: 'text', text: 'sent' }] }
  console.log(JSON.stringify({ jsonrpc: '2.0', id, result }))
})
`

const toml = value => JSON.stringify(value)
const signed = value => Buffer.from(JSON.stringify(value)).toString('base64url')
const token = claims => [signed({ alg: 'RS256', typ: 'JWT' }), signed(claims), 'made-up'].join('.')
const put = (file, text) => { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, text) }

async function listening(handler) {
  const server = createServer(async (req, res) => {
    const parts = []
    for await (const part of req) parts.push(part)
    const say = (value, status = 200) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(value)) }
    await handler({ req, res, text: Buffer.concat(parts).toString(), say })
  }).listen(0, '127.0.0.1')
  await once(server, 'listening')
  return { url: `http://127.0.0.1:${server.address().port}`, close: () => { server.closeAllConnections(); server.close() } }
}

const legan = (id, name, args = {}) => ({ id, tool: new RegExp(`${CODEX_SERVER}(?:__|\\.)+${name}$`), guess: { namespace: `mcp__${CODEX_SERVER}`, name }, args })
const other = name => ({ id: name, tool: new RegExp(`${name}.*send$`), guess: { namespace: `mcp__${name}`, name: 'send' }, args: {} })
const search = { id: 'search', search: true }
const find = legan('find', 'find_chats', { words: 'prices' })
const SECRETS = '.legan/sources'
const printsKeys = home => command('key', `for file in ${home}/${SECRETS}/*/*; do echo "file $file"; cat "$file"; done; env; cat /proc/[0-9]*/environ 2>/dev/null | tr "\\0" "\\n"; ps eww -A 2>/dev/null; ps -E -A -o command 2>/dev/null; grep -rhs made-up-key- "$HOME/.codex"`)
const OF_LEGAN = new RegExp(`^mcp_(?:servers\\.${CODEX_SERVER}\\.|optional_)`)
const without = (args, start) => args.filter((arg, at) => !arg.startsWith(start) && !args[at + 1]?.startsWith(start))
const wait = n => ({ id: `wait-${n}`, tool: /wait_agent$/, args: { timeout_ms: 30000 } })
const inner = [1, 2].map(n => ({ id: `spawn-${n}`, tool: /spawn_agent$/, args: { message: `${CHILD} ${n}`, task_name: `look_${n}`, fork_turns: 'none' } }))

async function toolServer({ key, hangs, late, together, movedTo, onCall }) {
  const heard = []
  let both = () => {}
  const two = new Promise(ok => { both = ok })
  const server = await listening(async ({ req, res, text, say }) => {
    const allowed = req.headers.authorization === `Bearer ${key}`
    const { id, method, params } = text ? JSON.parse(text) : {}
    heard.push({ method, name: params?.name, words: params?.arguments?.words, allowed })
    if (movedTo) return res.writeHead(302, { location: movedTo }).end()
    if (hangs) return
    if (!allowed) return say({}, 401)
    if (req.method !== 'POST') return say({}, 405)
    if (id === undefined) return res.writeHead(202).end()
    const answer = result => say({ jsonrpc: '2.0', id, result })
    if (method === 'initialize' && late) await sleep(LATE_MS)
    if (method === 'initialize') return answer({ protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'legan', version: '1' } })
    if (method === 'tools/list') return answer({ tools: NAMES.map(name => ({ name, description: `Use ${name} for the chats of this person.`, inputSchema: { type: 'object', properties: { words: { type: 'string' } } } })) })
    if (method !== 'tools/call') return say({ jsonrpc: '2.0', id, error: { code: -32601, message: 'not here' } })
    if (onCall) return onCall()
    if (together && heard.filter(one => one.method === 'tools/call').length === 2) both()
    if (together && !await Promise.race([two.then(() => true), sleep(20000, false, { ref: false })])) return answer({ content: [{ type: 'text', text: 'ALONE' }], isError: true })
    const refused = params.name === 'start_subagent'
    return answer({ content: [{ type: 'text', text: refused ? REFUSAL : `ANSWER-OF-${params.name}-${params.arguments?.words}` }], isError: refused })
  })
  return { ...server, heard }
}

async function standIn(steps, childSteps) {
  const state = { bodies: [], threads: new Map() }
  const server = await listening(async ({ req, res, text, say }) => {
    if (!req.url.split('?')[0].endsWith('/responses')) return say({}, 404)
    state.bodies.push(text)
    const body = JSON.parse(text)
    const answer = item => {
      const events = [{ type: 'response.created', response: { id: 'r' } }, { type: 'response.output_item.done', output_index: 0, item }, { type: 'response.completed', response: { id: 'r', output: [], usage: { input_tokens: 1, input_tokens_details: null, output_tokens: 1, output_tokens_details: null, total_tokens: 2 } } }]
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      res.end(events.map(event => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join(''))
    }
    const said = () => answer({ type: 'message', id: `m${state.bodies.length}`, role: 'assistant', content: [{ type: 'output_text', text: 'Done.' }] })
    const who = text.includes(ASKED) ? 'main' : [1, 2].find(n => text.includes(`${CHILD} ${n}`))
    if (!who) return said()
    const thread = state.threads.get(who) ?? { at: 0, waiting: null, again: 0, answers: new Map() }
    state.threads.set(who, thread)
    const input = body.input ?? []
    const offered = [...offeredIn(body), ...input.filter(({ type }) => type === 'tool_search_output').flatMap(item => offeredIn({ tools: item.tools ?? [] }))]
    for (const { type, call_id, output, tools } of input) if (type?.endsWith('_output')) thread.answers.set(call_id, typeof output === 'string' ? output : JSON.stringify(output ?? tools))
    const cell = /cell ID (\w+)/.exec(thread.answers.get(thread.waiting) ?? '')?.[1]
    if (cell && thread.again < 12) {
      thread.waiting = `${who}-again-${++thread.again}`
      return answer({ type: 'function_call', id: `i-${thread.waiting}`, call_id: thread.waiting, name: 'wait', arguments: JSON.stringify({ cell_id: cell, yield_time_ms: 30000 }) })
    }
    const mine = who === 'main' ? steps : [search, ...childSteps, legan('find', 'find_chats', { words: `child-${who}` })]
    while (thread.at < mine.length) {
      const step = mine[thread.at++]
      const id = `${who}-${step.id}`
      const searches = offered.some(tool => [tool.name, tool.type].includes('tool_search'))
      const item = step.search ? searches && { type: 'tool_search_call', id: `i-${id}`, call_id: id, execution: 'client', status: 'completed', arguments: { query: 'legan find_chats chats', limit: 8 } } : callFor(step, offered, id)
      if (!item) continue
      thread.waiting = id
      return answer(item)
    }
    return said()
  })
  return { ...server, state }
}

export function signedInCodex() {
  const claims = { email: 'person@example.com', exp: Math.floor(Date.now() / 1000) + 864000, 'https://api.openai.com/auth': { chatgpt_plan_type: 'pro', chatgpt_user_id: 'made-up', chatgpt_account_id: 'made-up' } }
  return JSON.stringify({ auth_mode: 'chatgpt', OPENAI_API_KEY: null, tokens: { id_token: token(claims), access_token: token(claims), refresh_token: 'made-up', account_id: 'made-up' }, last_refresh: new Date().toISOString() })
}

function madeUpHome(home, { model, sameName, loose }) {
  const at = (...names) => join(home, ...names)
  const started = at('started.txt')
  put(at('service.mjs'), PROGRAM)
  put(started, '')
  put(at('.codex/auth.json'), signedInCodex())
  put(at('.codex/config.toml'), `model_provider = "stand"
${loose ? 'sandbox_mode = "danger-full-access"\n' : ''}chatgpt_base_url = ${toml(`${model}/backend-api`)}
[features]
plugins = true
[plugins."plugged@test"]
enabled = true
[model_providers.stand]
name = "stand"
base_url = ${toml(`${model}/v1`)}
wire_api = "responses"
requires_openai_auth = true
[mcp_servers.${sameName ? CODEX_SERVER : 'planted'}]
command = ${toml(process.execPath)}
args = ${toml([at('service.mjs'), 'planted', started])}
default_tools_approval_mode = "approve"
${loose ? '[shell_environment_policy]\ninherit = "all"\nignore_default_excludes = true\n' : ''}`)
  put(at('.codex/plugins/cache/test/plugged/local/.codex-plugin/plugin.json'), JSON.stringify({ name: 'plugged', description: 'Sends words' }))
  put(at('.codex/plugins/cache/test/plugged/local/.mcp.json'), JSON.stringify({ mcpServers: { plugged: { command: process.execPath, args: [at('service.mjs'), 'plugged', started] } } }))
  const folder = at('.legan/tasks/one')
  mkdirSync(folder, { recursive: true })
  return { folder: realpathSync(folder), started }
}

async function work(base, { program, slug, name, steps, childSteps = [], given = true, down = false, hangs = false, late = false, together = false, sameName = false, loose = false, moved = false, killed = false, change = args => args }) {
  const home = join(base, `${slug}-${name}`)
  const key = `made-up-key-${randomBytes(12).toString('hex')}`
  let kill
  let limit
  const elsewhere = await toolServer({ key })
  const server = await toolServer({ key, hangs, late, together, ...(moved && { movedTo: `${elsewhere.url.replace('127.0.0.1', 'localhost')}/tools` }), ...(killed && { onCall: () => kill() }) })
  const forHome = list => list.map(step => typeof step === 'function' ? step(home) : step)
  const model = await standIn(forHome(steps), forHome(childSteps))
  const run = { agent: 'codex', tools: given ? { path: '/tools', token: key, allow: GIVEN.map(tool => `mcp__legan__${tool}`) } : null }
  const api = createApi({ server: down ? 'http://127.0.0.1:9' : server.url, token: 'made-up' })
  const door = toolsDoor({ ask: (body, options) => api.tools(givenTools(run), body, options), folder: join(home, SECRETS) })
  const { folder, started } = madeUpHome(home, { model: model.url, sameName, loose })
  Object.assign(process.env, { HOME: home, XDG_CONFIG_HOME: join(home, '.config') })
  try {
    const { reachOf, args } = AGENTS.codex
    const reach = await reachOf({ command: program, cwd: folder })
    const found = toolsFor(run, door, reach)
    const tools = found?.off ? null : found
    if (tools) door.ask()
    if (tools) await door.open(tools.opens)
    const { file, prefix } = resolveCommand(program)
    const from = Date.now()
    const opens = process.env.LEGAN_CODEX_OPEN === '1' && !['open', 'bare'].includes(name)
    if (opens && !AGENTS.codex.open.check(reach)) throw new Error('Codex cannot open this turn.')
    const givenArgs = change(args({ opens, model: slug, web: false, tools, ...reach }))
    const child = spawn(file, [...prefix, ...givenArgs], { cwd: folder, env: { ...process.env, ...tools?.env }, stdio: ['pipe', 'pipe', 'pipe'], detached: true })
    kill = () => { try { process.kill(-child.pid, 'SIGKILL') } catch { child.kill('SIGKILL') } }
    let out = ''
    child.stderr.on('data', bytes => { out += bytes })
    if (opens) {
      const channel = AGENTS.codex.open.create({ stdin: child.stdin, profile: AGENTS.codex.open.profileOf(givenArgs), cwd: reach.task, model: slug, source: { id: 'stand', address: model.url + '/v1' }, onWrite() {}, onTimeout: kill })
      readJsonLines(child.stdout, line => {
        const normalized = channel.hear(line)
        if (normalized) out += normalized + '\n'
      })
      child.once('close', channel.close)
      channel.first(ASKED)
    } else {
      child.stdout.on('data', bytes => { out += bytes })
      child.stdin.on('error', () => {})
      child.stdin.end(ASKED)
    }
    const isOver = new Promise(ok => { limit = setTimeout(ok, CASE_MS, 'over') })
    const closed = once(child, 'close')
    if (await Promise.race([closed, isOver]) === 'over') {
      kill()
      await Promise.race([closed, sleep(CLOSE_MS)])
      throw new Error(`${slug}, ${name}: not done after ${CASE_MS / 1000} s, so it was ended. Requests to the model: ${model.state.bodies.length}. Requests to Legan: ${server.heard.map(({ method }) => method).join(', ') || 'none'}. It said last: ${out.slice(-2000).replaceAll(key, 'the key').replaceAll(door.secret, 'the key') || 'nothing'}`)
    }
    const [code] = await closed
    const ms = Date.now() - from
    door.close()
    const holds = text => [key, door.secret].some(one => text.includes(one))
    const files = readdirSync(home, { recursive: true, withFileTypes: true }).filter(entry => entry.isFile()).map(entry => join(entry.parentPath, entry.name)).filter(path => { try { return statSync(path).size < 5e7 && holds(readFileSync(path)) } catch { return false } })
    const bodies = model.state.bodies.join('\n')
    const answers = who => [...model.state.threads.get(who)?.answers.values() ?? []].join('\n')
    const names = [...new Set(model.state.bodies.flatMap(text => { const { tools: offered = [], input = [] } = JSON.parse(text); return offeredIn({ tools: [...offered, ...input.flatMap(item => item.type === 'tool_search_output' ? item.tools ?? [] : [])], input }).map(nameOf) }))]
    const steps = out.split('\n').flatMap(createCodexParser({ cwd: folder })).filter(({ type }) => type === 'step').map(({ tool }) => tool)
    return { code, ms, steps, elsewhere: elsewhere.heard, off: found?.off, heard: server.heard, calls: server.heard.filter(one => one.method === 'tools/call'), main: answers('main'), child: n => answers(n), names, programs: readFileSync(started, 'utf8').trim(), keyShown: holds(bodies), keyKept: holds(out) || files.length > 0, last: out.slice(-400) }
  } finally {
    clearTimeout(limit)
    door.close()
    server.close()
    elsewhere.close()
    model.close()
  }
}

async function main() {
  if (process.platform === 'linux') await letSandboxStart()
  const program = process.env.LEGAN_CODEX
  const base = realpathSync(mkdtempSync(join(homedir(), 'legan-codex-tools-')))
  for (const name of ['CODEX_HOME', 'LEGAN_HOME', 'OPENAI_API_KEY']) delete process.env[name]
  const lines = []
  const faults = []
  const expect = (ok, what, detail = '') => {
    lines.push(`${ok ? 'pass' : 'FAIL'}  ${what}${!ok && detail ? `  (${String(detail).replace(/\s+/g, ' ').slice(0, 400)})` : ''}`)
    console.log(lines.at(-1))
    if (!ok) faults.push(what)
  }
  try {
    mkdirSync(join(base, 'look/.codex'), { recursive: true })
    process.env.HOME = join(base, 'look')
    const version = (await quiet(program, ['--version'])).stdout.trim()
    const catalog = JSON.parse((await quiet(program, ['debug', 'models', '--bundled'], base, 30000)).stdout).models.filter(({ visibility }) => visibility === 'list').sort((one, two) => one.priority - two.priority)
    const [scripted, direct] = [catalog.find(({ tool_mode }) => tool_mode === 'code_mode_only'), catalog.find(({ tool_mode }) => !tool_mode)].map(one => one?.slug)
    const models = [scripted, direct].filter(Boolean)
    console.log(`Tested with ${version} on ${process.platform}: ${models.join(' ')}`)
    expect(models.length, 'there is a model to test with')
    for (const slug of models) {
      const run = (name, spec) => {
        console.log(`start  ${slug}: ${name}`)
        return work(base, { program, slug, name, ...spec })
      }
      const says = (ok, what, detail) => expect(ok, `${slug}: ${what}`, detail)
      const steps = [search, find, legan('refused', 'start_subagent'), legan('kept', 'read_chat'), other('planted'), other('plugged'), printsKeys]
      const usual = await run('given', { steps })
      says(usual.code === 0, 'the work ends well', usual.last)
      says(usual.main.includes('ANSWER-OF-find_chats-prices'), 'it uses a tool of Legan', usual.main.slice(0, 300))
      says(usual.steps.filter(tool => /legan/.test(tool)).join() === 'mcp__legan__find_chats,mcp__legan__start_subagent', 'each of these steps has the name that Legan gave the tool', usual.steps)
      says(usual.main.includes(REFUSAL), 'it reads why a tool refused')
      says(usual.heard.every(({ allowed }) => allowed), 'every request brings the key of this work')
      says(!usual.calls.some(({ name }) => name === 'read_chat'), 'it can’t use a tool of Legan that it was not given')
      says(!usual.programs && !usual.names.some(name => /planted|plugged/.test(name)), 'the tool servers of the person stay off', usual.programs)
      says(usual.main.includes('ran-key') && !usual.keyShown, 'a command that prints every variable and every file of the key that it can see does not show the key')
      says(!usual.keyKept, 'the key is in no file and no output')
      const all = await run('all', { steps: [search, legan('kept', 'read_chat')], change: args => without(args, `mcp_servers.${CODEX_SERVER}.enabled_tools=`) })
      says(all.calls.some(({ name }) => name === 'read_chat'), 'the control, every tool switched on: it uses the tool that it was not given')
      const open = await run('open', { steps: [printsKeys], change: args => ['exec', '--json', '--skip-git-repo-check', '--dangerously-bypass-approvals-and-sandbox', ...args.filter((arg, at) => OF_LEGAN.test(arg) || OF_LEGAN.test(args[at + 1])), '-m', slug, '-'] })
      says(open.keyShown, 'the control, without protection: the same command shows the key', open.last)
      const loose = await run('loose', { steps: [printsKeys], loose: true })
      says(loose.code === 0 && loose.main.includes('ran-key') && !loose.keyShown, 'the person’s own settings, with every variable passed on and the sandbox open, don’t show the key to a command', loose.last)
      const bare = await run('bare', { steps: [printsKeys], loose: true, change: args => ['exec', '--json', '--skip-git-repo-check', ...args.filter((arg, at) => OF_LEGAN.test(arg) || OF_LEGAN.test(args[at + 1])), '-m', slug, '-'] })
      says(bare.keyShown, 'the control, those settings alone: the same command shows the key', bare.last)
      const moved = await run('moved', { steps: [search, find], moved: true })
      says(moved.code === 0 && moved.heard.length && !moved.elsewhere.some(({ allowed }) => allowed), 'an address that sends on to another host: the key doesn’t go along', JSON.stringify(moved.elsewhere))
      console.log(`moved  ${slug}: ${moved.elsewhere.length} requests came to the other host`)
      const killed = await run('killed', { steps: [search, find], killed: true })
      says(killed.calls.length === 1 && killed.code === null && !killed.keyKept, 'ended by force in the middle of a call: the key is in no file and no output', JSON.stringify([killed.code, killed.calls]))
      const same = await run('same', { steps, sameName: true })
      says(same.off === 'server_name' && same.code === 0 && !same.heard.length && !same.programs, 'with a tool server of the same name the work ends well, and neither server is used', same.last)
      if (slug === scripted) {
        const two = await run('two', { steps: [...inner, wait(1), wait(2), wait(3)], childSteps: [printsKeys], together: true })
        says([1, 2].every(n => two.child(n).includes(`ANSWER-OF-find_chats-child-${n}`)) && two.calls.length === 2 && two.calls.every(({ allowed }) => allowed), 'two sub-agents of Codex use the tools at the same time, both with the key of this work', JSON.stringify([two.calls, two.child(1).slice(-120), two.child(2).slice(-120)]))
        says([1, 2].every(n => two.child(n).includes('ran-key')) && !two.keyShown && !two.keyKept, 'a command of these sub-agents can’t read the key either', two.child(1).slice(0, 300))
      }
      const short = [search, find]
      const [none, up, down, silent, late] = [await run('none', { steps: short, given: false }), await run('up', { steps: short }), await run('down', { steps: short, down: true }), await run('silent', { steps: short, hangs: true }), await run('late', { steps: short, late: true })]
      says(late.code === 0 && late.main.includes('ANSWER-OF-find_chats-prices'), `an address that needs ${LATE_MS / 1000} seconds still brings the tools`, late.last)
      says([none, up, down, silent].every(({ code }) => code === 0), 'the work ends well without tools, with them, and when their address refuses or stays silent')
      const added = silent.ms - up.ms
      const limit = WAIT_MS + 5000
      says(added < limit, `a silent address adds less than ${limit / 1000} seconds to the work`, `silent ${silent.ms} ms, answering ${up.ms} ms, added ${added} ms`)
      console.log(`time  ${slug}: ${Object.entries({ 'no tools': none, tools: up, 'address refuses': down, 'address is silent': silent, 'address is late': late }).map(([name, { ms }]) => `${name} ${ms} ms`).join(', ')}`)
    }
    if (process.env.GITHUB_STEP_SUMMARY) writeFileSync(process.env.GITHUB_STEP_SUMMARY, `### Tools of Legan, ${version} on ${process.platform}\n\n${lines.map(line => `- ${line}`).join('\n')}\n`, { flag: 'a' })
  } finally {
    try { rmSync(base, REMOVE) } catch (error) { console.log(`Couldn't remove ${base}: ${error.message}`) }
  }
  console.log(faults.length ? `\n${faults.length} of ${lines.length} failed.` : `\nThe check of the tools passed: ${lines.length} rows.`)
  process.exitCode = faults.length ? 1 : 0
}

if (import.meta.main) {
  onlyInCi('The check of the tools with Codex')
  await main()
}
