import './made-up-homes.mjs'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { AGENTS } from '../agents.mjs'
import { WHY_NOT, claudeTools, codexTools, givenTools } from '../tools.mjs'
import { setup, withEnv } from './harness.mjs'
import { fakeToolUser } from './fake-tool-users.mjs'

const KEY = 'runs_only-this-run'
const TOOLS = { path: '/api/runs/tools', token: KEY, allow: ['mcp__legan__find_chats'] }
const GIVEN = { allow: TOOLS.allow, url: 'https://legan.example/api/runs/tools', key: KEY }
const REFUSED = 'Name a chat of your own. Use find_chats first.'
const HERE = { servers: [], system: process.platform, env: {} }

function toolServer() {
  const heard = []
  const answersTools = ({ id, method, params }, req, res) => {
    heard.push([method, req.headers.authorization])
    const say = result => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ jsonrpc: '2.0', id, result })) }
    if (method === 'tools/list') return say({ tools: ['find_chats', 'not_given'].map(name => ({ name })) })
    const refused = params.arguments.words === 'refuse'
    return say({ content: [{ type: 'text', text: refused ? REFUSED : 'Found the chat about prices.' }], isError: refused })
  }
  return { heard, answersTools }
}

async function computer(t, id, answersTools) {
  const ctx = await setup(t, { backend: { answersTools } })
  assert.ok(fakeToolUser(ctx, id), `${id} says that it takes Legan’s tools, so test/fake-tool-users.mjs needs a made-up program that takes them as the real one does`)
  const { lines } = ctx.start()
  const run = async spec => {
    const { id: at } = ctx.backend.queueRun({ agent: id, prompt: 'Find the chat about prices', folder: 'chat-1', mode: 'work', web: true, tools: TOOLS, ...spec })
    await ctx.backend.settled(at, 60000)
    const events = ctx.backend.events(at)
    const last = events.at(-1)
    assert.equal(last.type, 'done', JSON.stringify(last))
    return { events, said: JSON.parse(last.text), began: events.find(({ type }) => type === 'started') }
  }
  return { ...ctx, lines, run }
}

const answers = Object.entries(AGENTS).map(([id, agent]) => [id, agent.tools?.(GIVEN, HERE)])

test('every agent says how it takes Legan’s tools, or why it gets none', () => {
  for (const [id, answer] of answers) {
    assert.ok(answer, `${id} has no answer to “can it use Legan’s tools”: give it tools in AGENTS`)
    if (answer.off) assert.ok(WHY_NOT[answer.off], id)
    else assert.ok(answer.args.length && Object.values(answer.env).includes(KEY), id)
  }
})

for (const [id, answer] of answers) if (answer && !answer.off) {
  test(`${id} is offered only the tools it was given, calls one, and hears a refusal as a sentence`, async t => {
    const { heard, answersTools } = toolServer()
    const { run } = await computer(t, id, answersTools)
    const { said, events, began } = await run()
    assert.equal(said.offered.length, 1)
    assert.match(said.offered[0], /find_chats$/)
    assert.deepEqual(said.steps.map(({ ok, text }) => [ok, text]), [[true, 'Found the chat about prices.'], [false, REFUSED]])
    assert.deepEqual([...new Set(heard.map(([, key]) => key))], [`Bearer ${KEY}`])
    assert.deepEqual(events.filter(({ type }) => type === 'step').map(({ tool }) => tool), ['mcp__legan__find_chats', 'mcp__legan__find_chats'])
    assert.deepEqual(events.filter(({ type }) => type === 'stepDone').map(({ ok }) => ok), [true, false])
    assert.equal(began.toolsOff, undefined)
  })

  test(`the key of ${id} is in no argument, log line, saved file or answer`, async t => {
    const { answersTools } = toolServer()
    const { run, dir, home, lines } = await computer(t, id, answersTools)
    const { events } = await run({ prompt: `Say ${KEY}` })
    assert.ok(!readFileSync(join(dir, 'tool-users.calls'), 'utf8').includes(KEY))
    assert.ok(!lines.join('\n').includes(KEY))
    assert.ok(!JSON.stringify(events).includes(KEY))
    const files = readdirSync(home.home, { recursive: true, withFileTypes: true }).filter(entry => entry.isFile()).map(entry => join(entry.parentPath, entry.name))
    assert.ok(files.length > 0)
    assert.deepEqual(files.filter(file => readFileSync(file, 'utf8').includes(KEY)), [])
  })

  test(`${id} works on without tools when their address does not answer, and when none were given`, async t => {
    const { run } = await computer(t, id, (_, req) => req.socket.destroy())
    assert.deepEqual((await run()).said.offered, [])
    assert.deepEqual((await run({ tools: undefined })).said.offered, [])
  })
}

const OFF = process.platform === 'win32' ? [['[]', 'windows']] : [['fail', 'servers_unknown'], [JSON.stringify([{ name: 'legan_work' }]), 'server_name']]

test('Codex works without the tools when it can’t have them, and is told why', async t => {
  for (const [servers, why] of OFF) await t.test(why, async t => {
    withEnv(t, { LEGAN_FAKE_CODEX_SERVERS: servers })
    const { heard, answersTools } = toolServer()
    const { run } = await computer(t, 'codex', answersTools)
    const { said, began } = await run()
    assert.deepEqual([said.offered, heard, began.toolsOff], [[], [], why])
    assert.ok(said.prompt.endsWith(`The tools of Legan are not here in this work, because ${WHY_NOT[why]}. Do not look for them.`), said.prompt)
  })
})

test('Codex keeps the tools when the person has other tool servers, also one named legan', () => {
  assert.equal(codexTools(GIVEN, { ...HERE, system: 'linux', servers: ['legan', 'notes'] }).off, undefined)
  assert.equal(codexTools(GIVEN, { ...HERE, system: 'win32' }).off, 'windows')
})

test('Claude Code in safe mode by the person’s own choice gets no tools', () => {
  for (const [set, off] of [['1', 'own_safe_mode'], ['true', 'own_safe_mode'], ['0', undefined], [undefined, undefined]]) assert.equal(claudeTools(GIVEN, { env: { CLAUDE_CODE_SAFE_MODE: set } }).off, off)
})

test('tools with another kind of name, no key or no address are not taken', () => {
  assert.deepEqual(givenTools({ tools: TOOLS }, 'https://legan.example'), GIVEN)
  for (const other of [undefined, { ...TOOLS, allow: ['Bash'] }, { ...TOOLS, allow: 'mcp__legan__find_chats' }, { ...TOOLS, token: '' }, { ...TOOLS, path: 'https://other.example' }]) assert.equal(givenTools({ tools: other }, 'https://legan.example'), null)
})

test('tools change nothing else about how Claude Code starts, also when the person turned its safe mode off', () => {
  const env = { CLAUDE_CODE_SAFE_MODE: '0' }
  const given = claudeTools(GIVEN, { env })
  const [plain, tools] = [undefined, given].map(tools => AGENTS.claude.args({ web: true, tools }))
  const option = (args, name) => args[args.indexOf(name) + 1]
  assert.equal(option(tools, '--setting-sources'), 'user')
  assert.equal(option(tools, '--setting-sources'), option(plain, '--setting-sources'))
  assert.deepEqual(JSON.parse(option(tools, '--settings')), { ...JSON.parse(option(plain, '--settings')), disableAllHooks: true })
  assert.ok(tools.includes('--disable-slash-commands'))
  assert.deepEqual([given.env.CLAUDE_CODE_SAFE_MODE, given.env.CLAUDE_CODE_DISABLE_CLAUDE_MDS], ['0', '1'])
})

test('an address that stays silent holds no agent up for more than five seconds', () => {
  assert.equal(claudeTools(GIVEN, { env: {} }).env.MCP_TIMEOUT, '5000')
  const { args } = codexTools(GIVEN, { ...HERE, system: 'linux' })
  for (const limit of ['mcp_optional_startup_grace_ms=5000', 'mcp_servers.legan_work.startup_timeout_sec=5']) assert.ok(args.includes(limit), limit)
})
