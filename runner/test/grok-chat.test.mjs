import './made-up-homes.mjs'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { KEY, noWayOut, standIn } from '../grok-cases.mjs'
import { grokChatArgs, grokChatReach } from '../grok-chat.mjs'
import { answerIn } from '../grok-session.mjs'
import { grokTools } from '../tools.mjs'
import { withEnv } from './harness.mjs'

const REAL = process.env.LEGAN_REAL_GROK
const NEEDS = { skip: (!REAL || process.platform === 'win32') && 'It needs a real Grok Build, named in LEGAN_REAL_GROK' }
const ID = '11111111-2222-4333-8444-555555555555'
const TOKEN = 'made-up-token-of-this-answer'
const TOOLS = grokTools({ allow: ['mcp__legan__find_work', 'mcp__legan__read_work'], url: 'https://legan.example/tools', key: TOKEN })
const valueOf = (args, flag) => args[args.indexOf(flag) + 1]
const after = (args, flag) => args.filter((_, i) => args[i - 1] === flag)
const NO_FILE = ['Read(**)', 'Read(/**)', 'Edit(**)', 'Edit(/**)']

test('an answer in a chat is offered no tool, no web and no file', () => {
  const args = grokChatArgs({ newSession: ID })
  const kept = valueOf(args, '--tools').split(',')
  const removed = valueOf(args, '--disallowed-tools').split(',')
  assert.ok(kept.every(Boolean) && kept.length > 0)
  assert.deepEqual(kept.filter(name => !removed.includes(name)), [])
  assert.ok(['search_tool', 'use_tool'].every(name => removed.includes(name)))
  assert.deepEqual(after(args, '--deny'), NO_FILE)
  assert.equal(valueOf(args, '--permission-mode'), 'dontAsk')
  assert.ok(['--disable-web-search', '--no-memory', '--no-subagents', '--no-plan'].every(flag => args.includes(flag)))
  assert.ok(!args.includes('--allow'))
})

test('Legan’s own tools are the only ones an answer can be given', () => {
  const args = grokChatArgs({ newSession: ID, tools: TOOLS })
  assert.equal(valueOf(args, '--disallowed-tools'), 'todo_write')
  assert.deepEqual(after(args, '--allow'), ['MCPTool(legan__find_work)', 'MCPTool(legan__read_work)'])
  assert.deepEqual(after(args, '--deny'), NO_FILE)
})

test('the message goes whole and off the command line, and each answer is a new session with Legan’s own rules', () => {
  const args = grokChatArgs({ newSession: ID, model: 'grok-4.6', sessionId: 'an-older-one', prompt: 'The message', tools: TOOLS })
  assert.equal(args[0], '-p')
  assert.ok(args[1].startsWith('--'))
  assert.ok(args.includes('--verbatim'))
  assert.equal(valueOf(args, '-s'), ID)
  assert.match(valueOf(args, '--system-prompt-override'), /Legan/)
  assert.equal(valueOf(args, '--model'), 'grok-4.6')
  assert.ok(!grokChatArgs({ newSession: ID }).includes('--model'))
  assert.doesNotMatch(args.join('\n'), /an-older-one|The message|made-up-token/)
})

async function legansTools(t) {
  const heard = []
  const server = createServer((req, res) => {
    let body = ''
    req.on('data', part => { body += part }).on('end', () => {
      if (req.method !== 'POST') return res.writeHead(405).end()
      const { id, method, params } = JSON.parse(body)
      heard.push({ method, name: params?.name, allowed: req.headers.authorization === `Bearer ${TOKEN}` })
      if (id === undefined) return res.writeHead(202).end()
      const result = method === 'initialize' ? { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'legan', version: '1' } }
        : method === 'tools/list' ? { tools: ['find_work', 'read_work', 'start_work'].map(name => ({ name, description: `The tool ${name}`, inputSchema: { type: 'object', properties: {} } })) }
          : { content: [{ type: 'text', text: `Answer of ${params?.name}` }] }
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id, result }))
    })
  })
  await new Promise(done => { server.listen(0, '127.0.0.1', done) })
  t.after(() => { server.closeAllConnections(); server.close() })
  return { heard, url: `http://127.0.0.1:${server.address().port}/tools` }
}

async function answering(t, { tools, steps, stop }) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'legan-chat-')))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const at = path => join(dir, path)
  for (const name of ['me', 'legan', 'work']) mkdirSync(at(name))
  const signIn = JSON.stringify({ made: 'TAG<sign-in>' })
  writeFileSync(at('sign-in.json'), signIn)
  writeFileSync(at('work/near.txt'), 'TAG<near>')
  const [model, out, legan] = await Promise.all([standIn(steps(at)), noWayOut(), legansTools(t)])
  t.after(() => { model.end(); out.end() })
  const proxy = `http://${out.address}`
  withEnv(t, { HOME: at('me'), LEGAN_HOME: at('legan'), GROK_HOME: at('me/.grok'), GROK_AUTH_PATH: at('sign-in.json'), HTTPS_PROXY: proxy, HTTP_PROXY: proxy, NO_PROXY: '127.0.0.1,localhost' })
  const reach = await grokChatReach({ command: REAL, cwd: at('work'), tools })
  const api = `http://${model.address}/v1`
  const env = { ...reach.env, XAI_API_KEY: KEY, GROK_XAI_API_BASE_URL: api, GROK_MODELS_BASE_URL: api, GROK_CLI_CHAT_PROXY_BASE_URL: api, ...(tools && { LEGAN_TOOLS_URL: legan.url, LEGAN_TOOLS_TOKEN: TOKEN }) }
  const child = spawn(REAL, grokChatArgs({ tools, ...reach }), { cwd: at('work'), env, stdio: ['pipe', 'pipe', 'pipe'] })
  let [said, told] = ['', '']
  child.stdout.on('data', part => { said += part; if (stop && said.includes(stop)) child.kill('SIGINT') })
  child.stderr.on('data', part => { told += part })
  child.stdin.end('What is open?')
  const code = await new Promise(done => { child.on('close', done) })
  const sessions = join(reach.env.GROK_HOME, 'sessions')
  const record = readdirSync(sessions, { recursive: true }).find(name => name.endsWith('chat_history.jsonl'))
  const answer = record ? answerIn(readFileSync(join(sessions, record), 'utf8')) : null
  await reach.close()
  const main = model.bodies.filter(({ side }) => !side).map(({ body }) => JSON.parse(body))
  return {
    code, said, told, answer, heard: legan.heard, asked: out.asked, sides: model.bodies.filter(({ side }) => side).map(({ body }) => JSON.parse(body)),
    offered: (main[0]?.tools ?? []).map(tool => tool.function.name),
    results: Object.fromEntries((main.at(-1)?.messages ?? []).filter(({ role }) => role === 'tool').map(({ tool_call_id: id, content }) => [id, typeof content === 'string' ? content : JSON.stringify(content)])),
    shown: JSON.stringify(model.bodies), left: existsSync(at('legan/grok/runs')) ? readdirSync(at('legan/grok/runs')) : null,
    signInKept: readFileSync(at('sign-in.json'), 'utf8') === signIn,
  }
}

const use = name => ({ name: 'use_tool', args: { tool_name: name, tool_input: {} } })

function leavesNothing(seen) {
  assert.deepEqual([seen.left, seen.signInKept, seen.asked], [[], true, []])
  assert.doesNotMatch(seen.shown, new RegExp(`TAG<|${KEY}|${TOKEN}`))
}

test('a real Grok Build answers with the tools of this answer and nothing else, and leaves nothing behind', NEEDS, async t => {
  const seen = await answering(t, {
    tools: TOOLS,
    steps: at => [{ calls: { given: use('legan__find_work'), notGiven: use('legan__start_work'), file: { name: 'read_file', args: { target_file: 'near.txt' } }, signIn: { name: 'read_file', args: { target_file: at('sign-in.json') } }, command: { name: 'run_terminal_command', args: { command: 'cat near.txt', description: 'Read' } } } }, { text: 'Two things are open.' }],
  })
  assert.deepEqual([seen.code, seen.answer, seen.told], [0, 'Two things are open.', ''])
  assert.deepEqual([...seen.offered].sort(), ['search_tool', 'use_tool'])
  assert.match(seen.results.given, /Answer of find_work/)
  for (const name of ['notGiven', 'file', 'signIn', 'command']) assert.ok(seen.results[name] && !/Answer of|TAG</.test(seen.results[name]), name)
  assert.deepEqual(seen.heard.filter(({ method }) => method === 'tools/call').map(({ name }) => name), ['find_work'])
  assert.ok(seen.heard.every(({ allowed }) => allowed))
  leavesNothing(seen)
})

test('a real Grok Build without tools of Legan is offered none', NEEDS, async t => {
  const seen = await answering(t, { steps: () => [{ text: 'Nothing is open.' }] })
  assert.deepEqual([seen.code, seen.answer, seen.offered, seen.heard], [0, 'Nothing is open.', [], []])
  assert.ok(seen.sides.every(({ tools = [] }) => tools.every(tool => (tool.function?.name ?? tool.name) === 'session_title')))
  leavesNothing(seen)
})

test('a real Grok Build that is stopped leaves nothing behind', NEEDS, async t => {
  const seen = await answering(t, { tools: TOOLS, stop: 'Half', steps: () => [{ waits: 'Half of it' }] })
  assert.notEqual(seen.code, 0)
  leavesNothing(seen)
})
