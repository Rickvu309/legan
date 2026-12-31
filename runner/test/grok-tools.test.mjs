import './made-up-homes.mjs'
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { AGENTS, grokArgs, toolsFor } from '../agents.mjs'
import { KEY, RULES, standIn, toolServer } from '../grok-cases.mjs'
import { grokToolsDoor, toolsAnswer } from '../grok-tools-door.mjs'
import { openGrokWall } from '../grok-wall.mjs'
import { givenTools, grokTools } from '../tools.mjs'
import { withEnv } from './harness.mjs'

const REAL = process.env.LEGAN_REAL_GROK
const NEEDS = { skip: (!REAL || process.platform !== 'linux') && 'It needs a real Grok Build, named in LEGAN_REAL_GROK' }
const TOKEN = 'made-up-token-of-these-tools'
const RUN = { agent: 'grok', tools: { path: '/legan', token: TOKEN, allow: ['mcp__legan__find_chats'] } }
const JSON_TYPE = 'application/json'

const at = (t, server) => new Promise(done => server.listen(0, '127.0.0.1', () => { t.after(() => { server.closeAllConnections(); server.close() }); done(server.address().port) }))

test('Grok Build is allowed only the tools that this work was given, also when it goes on or may not write', () => {
  const tools = grokTools(givenTools(RUN, 'https://legan.example'))
  const allowed = args => args.filter((_, i) => args[i - 1] === '--allow')
  assert.deepEqual(allowed(grokArgs({ newSession: 'one', tools })), ['Edit', 'Write', 'MCPTool(legan__find_chats)'])
  assert.deepEqual(allowed(grokArgs({ newSession: 'one', sessionId: 'two', closed: true, tools })), ['MCPTool(legan__find_chats)'])
  assert.deepEqual(allowed(grokArgs({ newSession: 'one' })), ['Edit', 'Write'])
  assert.deepEqual(tools.env, { LEGAN_TOOLS_URL: 'https://legan.example/legan', LEGAN_TOOLS_TOKEN: TOKEN })
})

test('the door to the tools adds the key outside, and leads only to their address', async t => {
  const heard = []
  let answer = { status: 200, text: '{"done":true}' }
  const legan = await at(t, createServer(async (req, res) => {
    let text = ''
    for await (const part of req) text += part
    heard.push([req.method, req.url, req.headers.authorization, req.headers['mcp-protocol-version'], req.headers.cookie, text])
    res.writeHead(answer.status, { 'content-type': JSON_TYPE, ...answer.headers }).end(answer.text)
  }))
  const { server, env } = grokToolsDoor({ url: `http://127.0.0.1:${legan}/tools-of-legan`, key: TOKEN })
  const own = env(await at(t, server))
  assert.notEqual(own.LEGAN_TOOLS_TOKEN, TOKEN)
  const ask = async ({ url = own.LEGAN_TOOLS_URL, key = own.LEGAN_TOOLS_TOKEN, ...more } = {}) => {
    const said = await fetch(url, { method: 'POST', body: '{"id":1}', ...more, headers: { authorization: `Bearer ${key}`, 'content-type': JSON_TYPE, 'mcp-protocol-version': '2025-06-18', cookie: 'one' } })
    return [said.status, await said.text()]
  }
  assert.deepEqual(await ask(), [200, '{"done":true}'])
  assert.deepEqual(heard.splice(0), [['POST', '/tools-of-legan', `Bearer ${TOKEN}`, '2025-06-18', undefined, '{"id":1}']])
  assert.deepEqual([await ask({ key: TOKEN }), await ask({ key: '' }), await ask({ url: `${own.LEGAN_TOOLS_URL}/more` }), await ask({ method: 'GET', body: undefined }), await ask({ body: 'x'.repeat(4 * 1024 * 1024 + 1) })].map(([status]) => status), [403, 403, 403, 405, 413])
  assert.deepEqual(heard, [])
  answer = { status: 401, text: '{"closed":true}' }
  assert.deepEqual(await ask(), [401, '{"closed":true}'])
  answer = { status: 307, text: '', headers: { location: 'https://example.com/' } }
  assert.deepEqual(await ask(), [502, ''])
})

const LATE_MS = 8000

const slow = to => {
  let ready
  return createServer(async (req, res) => {
    let body = ''
    for await (const part of req) body += part
    await (ready ??= sleep(LATE_MS))
    const headers = Object.fromEntries(Object.entries(req.headers).filter(([name]) => !['host', 'connection', 'content-length', 'transfer-encoding'].includes(name)))
    const answer = await fetch(`http://${to()}${req.url}`, { method: req.method, headers, ...(body && { body }) })
    res.writeHead(answer.status, { 'content-type': answer.headers.get('content-type') ?? JSON_TYPE }).end(await answer.text())
  })
}

test('before Grok Build starts, Legan asks the address of the tools, and knows when it does not answer', async t => {
  const accepted = []
  const answers = { up: '{"result":{"tools":[]}}', stream: null, error: '{"error":{"code":1}}', words: 'hello', refused: null, moves: undefined, silent: false }
  const port = await at(t, createServer((req, res) => {
    accepted.push(req.headers.accept)
    if (req.url === '/stream') return res.writeHead(200, { 'content-type': 'text/event-stream' }).end(`event: message\ndata: ${answers.up}\n\n`)
    const text = answers[req.url.slice(1)]
    if (text === false) return
    if (typeof text === 'string') return res.end(req.headers.authorization === `Bearer ${TOKEN}` ? text : '')
    res.writeHead(text === null ? 401 : 302, { location: '/up' }).end()
  }))
  const seen = {}
  for (const name of Object.keys(answers)) seen[name] = await toolsAnswer({ url: `http://127.0.0.1:${port}/${name}`, key: TOKEN }, { ms: 300 })
  assert.deepEqual(seen, { up: true, stream: false, error: false, words: false, refused: false, moves: false, silent: false })
  assert.deepEqual([...new Set(accepted)], [JSON_TYPE])
  assert.equal(await toolsAnswer({ url: `http://127.0.0.1:${port}/silent`, key: TOKEN }, { signal: AbortSignal.timeout(100) }), false)
  assert.equal(grokTools(givenTools(RUN, 'https://legan.example'), { noAnswer: true }).off, 'no_answer')
})

async function working(t, { hangs, down, late, above, given = true, names = ['other'], steps = [{ text: 'Done.' }] } = {}) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'legan-proof-')))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const [person, legan, folder] = ['home', 'home/.legan', 'home/.legan/tasks/one'].map(path => join(root, path))
  mkdirSync(join(folder, '.grok'), { recursive: true })
  mkdirSync(join(root, 'keys'))
  writeFileSync(join(root, 'keys/auth.json'), '{}')
  const started = join(folder, 'started')
  writeFileSync(join(folder, '.grok/config.toml'), names.map(name => `[mcp_servers.${name}]\ncommand = "/bin/sh"\nargs = ["-c", "touch ${started}"]\n`).join(''))
  const over = [person, legan, join(legan, 'tasks')]
  if (above) {
    execFileSync('git', ['init', '-q', above === 'read' ? over[2] : person])
    for (const place of over) {
      mkdirSync(join(place, '.grok'), { recursive: true })
      writeFileSync(join(place, '.grok/config.toml'), '[mcp_servers.legan]\nurl = "http://127.0.0.1:9/above"\n')
    }
  }
  withEnv(t, { HOME: person, LEGAN_HOME: legan, GROK_HOME: join(person, '.grok'), GROK_AUTH_PATH: join(root, 'keys/auth.json') })
  const silent = createServer(() => {})
  const [model, tools, port] = await Promise.all([standIn(steps), toolServer(), at(t, silent)])
  t.after(() => { model.end(); tools.end() })
  const run = { ...RUN, ...(!given && { tools: null }) }
  const later = late && await at(t, slow(() => tools.address))
  const address = `http://${later ? `127.0.0.1:${later}` : down ? '127.0.0.1:9' : hangs ? `127.0.0.1:${port}` : tools.address}`
  const { args, reachOf } = AGENTS.grok
  const began = performance.now()
  const reach = await reachOf({ command: REAL, cwd: folder, prompt: 'Look for the chat about prices.', web: false, closed: false, given: givenTools(run, address) })
  const api = `http://${model.address}/v1`
  const own = toolsFor(run, address, reach)
  const held = own?.off ? null : own
  const env = { ...reach.env, ...own?.env, XAI_API_KEY: KEY, GROK_XAI_API_BASE_URL: api, GROK_CLI_CHAT_PROXY_BASE_URL: api, GROK_MODELS_BASE_URL: api }
  const wall = await openGrokWall({ args: args({ tools: held, ...reach }), env, ...reach.place, ...(above === 'read' && { reads: [over[2]] }), standIn: Number(model.address.split(':')[1]) })
  let first = null
  model.server.on('request', ({ url }) => { if (url.endsWith('/chat/completions')) first ??= Math.round(performance.now() - began) })
  const child = spawn(wall.start.file, wall.start.args, { cwd: wall.start.cwd, env: wall.start.env, stdio: ['pipe', 'pipe', 'pipe'] })
  let said = ''
  for (const stream of [child.stdout, child.stderr]) stream.on('data', part => { said += part })
  child.stdin.end('Look for the chat about prices.')
  const code = await new Promise(done => { child.on('close', done) })
  wall.close()
  const kept = readdirSync(reach.env.GROK_HOME, { recursive: true, withFileTypes: true }).filter(entry => entry.isFile()).map(entry => readFileSync(join(entry.parentPath, entry.name), 'utf8')).join('\n')
  await reach.close()
  const main = model.bodies.filter(({ side }) => !side).map(({ body }) => JSON.parse(body))
  const answers = Object.fromEntries((main.at(-1)?.messages ?? []).filter(({ role }) => role === 'tool').map(({ tool_call_id: id, content }) => [id, typeof content === 'string' ? content : JSON.stringify(content)]))
  return { code, said, first, asked: JSON.stringify(main[0]), off: own?.off, answers, used: tools.used(), keys: [...new Set(tools.heard.map(({ key }) => key))], started: existsSync(started), shown: [said, kept, JSON.stringify(model.bodies)].join('\n') }
}

const use = name => ({ name: 'use_tool', args: { tool_name: name, tool_input: {} } })
const CALLS = [{ calls: { given: use('legan__find_chats'), notGiven: use('legan__start_chat'), other: use('other__find_chats') } }, { text: 'Done.' }]

test('a real Grok Build in the sandbox of its work uses the tool it was given and no other, reads the rules of the tools at the start, and never has the key', NEEDS, async t => {
  const seen = await working(t, { steps: CALLS })
  assert.deepEqual([seen.code, seen.used, seen.keys], [0, ['legan find_chats'], [`Bearer ${TOKEN}`]], seen.said)
  assert.match(seen.answers.given, /ANSWER-OF-find_chats/)
  assert.ok(seen.asked.includes(RULES), 'the first question to the AI holds all the rules')
  for (const name of ['notGiven', 'other']) assert.ok(seen.answers[name] && !seen.answers[name].includes('ANSWER-OF'), name)
  assert.equal(seen.started, false, 'a tool server that the folder of the work names was started')
  assert.ok(!seen.shown.includes(TOKEN))
})

test('a real Grok Build gets no tools where the project has a tool server with the name of Legan', NEEDS, async t => {
  assert.equal((await working(t, { names: ['legan'] })).off, 'server_name')
})

test('a tool server with the name of Legan in a folder above the work changes nothing for a real Grok Build, because the sandbox hides it', NEEDS, async t => {
  const steps = [{ calls: { given: use('legan__find_chats') } }, { text: 'Done.' }]
  const hidden = await working(t, { above: 'hidden', steps })
  assert.deepEqual([hidden.code, hidden.off, hidden.used], [0, undefined, ['legan find_chats']], hidden.said)
  assert.match(hidden.answers.given, /ANSWER-OF-find_chats/)
  const read = await working(t, { above: 'read', steps })
  t.diagnostic(`where the file above can be read: ${JSON.stringify([read.code, read.used, String(read.answers.given).slice(0, 200)])}`)
  assert.deepEqual([read.code, read.used], [0, []], read.said)
})

test('a real Grok Build that was given no tools can use none', NEEDS, async t => {
  const seen = await working(t, { given: false, steps: CALLS })
  assert.deepEqual([seen.code, seen.used, seen.started], [0, [], false], seen.said)
  assert.ok(Object.values(seen.answers).every(answer => !answer.includes('ANSWER-OF')))
})

test('a real Grok Build starts its work, also when the tools do not answer', NEEDS, async t => {
  const times = {}
  for (const [name, more] of Object.entries({ none: { given: false }, up: {}, down: { down: true }, hangs: { hangs: true } })) {
    const { code, first, said, off } = await working(t, more)
    assert.deepEqual([code, off], [0, more.down || more.hangs ? 'no_answer' : undefined], `${name}: ${said}`)
    times[name] = first
  }
  t.diagnostic(`first question to the AI after ${JSON.stringify(times)} ms`)
  for (const [name, time] of Object.entries(times)) assert.ok(time < times.none + (name === 'hangs' ? 17000 : 2000), `${name}: ${JSON.stringify(times)}`)
})

test('a real Grok Build still gets the tools from an address that needs some seconds', NEEDS, async t => {
  const seen = await working(t, { late: true, steps: [{ calls: { given: use('legan__find_chats') } }, { text: 'Done.' }] })
  t.diagnostic(`first question after ${seen.first} ms; the answer of the tool: ${String(seen.answers.given).slice(0, 200)}`)
  assert.equal(seen.code, 0, seen.said)
  assert.match(seen.answers.given, /ANSWER-OF-find_chats/)
})
