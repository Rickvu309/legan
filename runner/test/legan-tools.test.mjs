import './made-up-homes.mjs'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { AGENTS, worksOn } from '../agents.mjs'
import { createCodexParser } from '../codex-json.mjs'
import { createStreamParser } from '../stream-json.mjs'
import { WHY_NOT, claudeTools, codexTools, givenTools, grokTools, promptWith } from '../tools.mjs'
import { eventually, setup, withEnv } from './harness.mjs'
import { fakeGrok } from './fake-agents.mjs'
import { fakeToolUser } from './fake-tool-users.mjs'
import { withGrok } from './with-grok.mjs'

const KEY = 'runs_only-this-run'
const TOOLS = { path: '/api/runs/tools', token: KEY, allow: ['mcp__legan__find_chats'] }
const FILE = '/made-up/run-one/tools.json'
const GIVEN = { allow: TOOLS.allow, file: FILE }
const CHAT = 'b5a0c2d4-0000-4000-8000-000000000009'
const REFUSED = 'Name a chat of your own. Use find_chats first.'
const HERE = { servers: [], system: process.platform, env: {} }
const SEARCH = 'You find the tools named here through your tool search.'
const MISSING = 'Legan gave you tools for this work. If they are missing, say so to the person. Do not try to get the same result another way.'

function toolServer() {
  const heard = []
  const answersTools = ({ id, method, params }, req, res) => {
    heard.push([method, req.headers.authorization])
    if (method === 'initialize') return res.end(JSON.stringify({ jsonrpc: '2.0', id, result: { protocolVersion: params.protocolVersion } }))
    const say = result => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ jsonrpc: '2.0', id, result })) }
    if (method === 'tools/list') return say({ tools: ['find_chats', 'not_given'].map(name => ({ name })) })
    const refused = params.arguments.words === 'refuse'
    return say({ content: [{ type: 'text', text: refused ? REFUSED : 'Found the chat about prices.' }], isError: refused })
  }
  return { heard, answersTools }
}

const OF_ITS_OWN = { grok: (t, answersTools) => withGrok(t, { answersTools, program: dir => fakeToolUser({ dir, programs: dir, commands: { grok: fakeGrok(dir) } }, 'grok') }) }

async function computer(t, id, answersTools) {
  const makes = OF_ITS_OWN[id]
  const ctx = makes ? await makes(t, answersTools) : await setup(t, { backend: { answersTools } })
  assert.ok(makes || fakeToolUser(ctx, id), `${id} says that it takes Legan’s tools, so test/fake-tool-users.mjs needs a made-up program that takes them as the real one does`)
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
    else assert.ok(answer.args.length && (!answer.opens || JSON.stringify(answer.args).includes(FILE)), id)
  }
})

for (const [id, answer] of answers) if (answer && !answer.off && worksOn(id)) {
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

  test(`the key of ${id} is in no argument, variable, log line, saved file or answer`, async t => {
    const { answersTools } = toolServer()
    const { run, dir, home, lines } = await computer(t, id, answersTools)
    const { events, said } = await run({ prompt: `Say ${KEY}` })
    assert.deepEqual([said.leaks, said.secret], [false, '[redacted]'], 'the key of the door')
    assert.ok(!readFileSync(join(dir, 'tool-users.calls'), 'utf8').includes(KEY))
    assert.ok(!lines.join('\n').includes(KEY))
    assert.ok(!readFileSync(join(dir, 'tool-users.env'), 'utf8').includes(KEY))
    assert.ok(!JSON.stringify(events).includes(KEY))
    const files = readdirSync(home.home, { recursive: true, withFileTypes: true }).filter(entry => entry.isFile()).map(entry => join(entry.parentPath, entry.name))
    assert.ok(files.length > 0)
    assert.deepEqual(files.filter(file => readFileSync(file, 'utf8').includes(KEY)), [])
  })

  test(`${id} works on without tools when their address does not answer, and when none were given`, async t => {
    const { run } = await computer(t, id, (_, req) => req.socket.destroy())
    const { said, began } = await run()
    assert.deepEqual(said.offered, [])
    assert.ok(began.toolsOff === 'no_answer' || said.prompt.endsWith(MISSING), `${id} says in its first events that the tools are missing, or is asked to say so itself`)
    const without = await run({ tools: undefined })
    assert.deepEqual([without.said.offered, without.began.toolsOff], [[], undefined])
    assert.ok(!without.said.prompt.includes('The tools of Legan') && !without.said.prompt.includes(MISSING))
  })

  test(`${id} answers a question from a copy without the tools, and the chat keeps them, also after a copy that failed`, async t => {
    const { heard, answersTools } = toolServer()
    const { run, dir, backend } = await computer(t, id, answersTools)
    const { said: { prompt, offered }, began: { sessionId: made } } = await run()
    const args = () => JSON.parse(readFileSync(join(dir, 'tool-users.calls'), 'utf8').trim().split('\n').at(-1))
    const about = given => given.filter(arg => /legan_work|^--mcp-config|mcp_optional|shell_snapshot|MCPTool/.test(arg)).map(arg => arg.replace(/run-\w{6}/, 'run'))
    const first = about(args())
    assert.ok(first.length > 0)
    const question = { prompt: 'What was it?', ask: 'fork' }
    const before = heard.length
    const asked = await run({ ...question, resumeSessionId: made })
    assert.deepEqual([asked.said.offered, asked.said.prompt.endsWith('What was it?'), asked.began.toolsOff, about(args()), heard.length], [[], true, undefined, [], before])
    const refused = async spec => {
      const { id: at } = backend.queueRun({ agent: id, folder: 'chat-1', mode: 'work', tools: TOOLS, ...question, ...spec })
      await backend.settled(at, 60000)
      return backend.events(at).map(({ type, reason }) => [type, reason])
    }
    if (!OF_ITS_OWN[id]) assert.deepEqual(await refused({ prompt: '[stays]', resumeSessionId: CHAT }), [['failed', 'not_a_copy']], 'the program reports a third conversation')
    const starts = () => readFileSync(join(dir, 'tool-users.calls'), 'utf8').split('\n').length
    const started = starts()
    assert.deepEqual([await refused({ ask: 'again', resumeSessionId: made }), starts()], [[['failed', 'not_a_copy']], started], 'and it counts as no copy')
    const next = await run({ resumeSessionId: made })
    assert.deepEqual([next.said.offered, next.said.prompt, about(args())], [offered, prompt, first])
  })
}

const linesOf = (dir, file) => readFileSync(join(dir, file), 'utf8').trim().split('\n').map(line => JSON.parse(line))
const sameIds = args => args.map(arg => arg.replace(/[^"]*tools\.json/, FILE).replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, 'ID').replace(/legan-run-\w+/g, 'TEMP').replace(/legan_task_[0-9a-f]{32}/g, 'PROFILE'))
const minus = (list, taken) => {
  const at = list.findIndex((_, from) => taken.every((one, i) => list[from + i] === one))
  assert.ok(at >= 0, `${taken.join(' ')} is not in ${list.join(' ')}`)
  return list.toSpliced(at, taken.length)
}
const CLAUDE_OWN_SETUP_OFF = args => {
  const left = minus(args, ['--disable-slash-commands'])
  const at = name => left.indexOf(name) + 1
  const { disableAllHooks, outputStyle, ...settings } = JSON.parse(left[at('--settings')])
  assert.deepEqual([disableAllHooks, outputStyle], [true, 'default'])
  left[at('--settings')] = JSON.stringify(settings)
  left[at('--allowedTools')] = minus(left[at('--allowedTools')].split(' '), TOOLS.allow).join(' ')
  return left
}
const WITH_TOOLS = {
  claude: { rest: CLAUDE_OWN_SETUP_OFF, env: { more: ['CLAUDE_CODE_DISABLE_AUTO_MEMORY', 'CLAUDE_CODE_DISABLE_CLAUDE_MDS'], less: ['CLAUDE_CODE_SAFE_MODE'] } },
}

for (const [id, answer] of answers) if (answer && !answer.off && worksOn(id)) test(`${id} starts a chat with the tools as it starts the same chat without them`, async t => {
  const { answersTools } = toolServer()
  const { run, dir } = await computer(t, id, answersTools)
  await run({ tools: undefined })
  await run()
  const [plain, given] = linesOf(dir, 'tool-users.calls').map(argv => sameIds(argv.slice(2)))
  const [before, after] = linesOf(dir, 'tool-users.env').map(env => Object.keys(env).filter(name => env[name]).sort())
  const { rest = args => args, env = { more: Object.keys(answer.env), less: [] } } = WITH_TOOLS[id] ?? {}
  const added = AGENTS[id].tools(GIVEN, HERE).args
  assert.deepEqual(rest(minus(given, added)), plain)
  assert.deepEqual([after.filter(name => !before.includes(name)), before.filter(name => !after.includes(name))], [[...env.more].sort(), env.less])
})

const OFF = process.platform === 'win32' ? [['[]', 'windows']] : [['fail', 'servers_unknown'], [JSON.stringify([{ name: 'legan_work' }]), 'server_name']]

test('Codex works without the tools when it can’t have them, and is told why', async t => {
  for (const [servers, why] of OFF) await t.test(why, async t => {
    withEnv(t, { LEGAN_FAKE_CODEX_SERVERS: servers })
    const { heard, answersTools } = toolServer()
    const { run, lines } = await computer(t, 'codex', answersTools)
    const { said, began } = await run({ prompt: `${SEARCH}\nFind the chat about prices`, tools: { ...TOOLS, search: SEARCH } })
    assert.deepEqual([said.offered, heard, began.toolsOff], [[], [], why])
    assert.ok(!said.prompt.includes(SEARCH), 'nothing asks for a search for tools that are not here')
    assert.ok(lines.some(line => line.includes(WHY_NOT[why])), 'the log says why')
    const note = `The tools of Legan are not here in this work, because ${WHY_NOT[why]}. Do not look for them.`
    assert.ok(said.prompt.endsWith(note), said.prompt)
    assert.equal((await run({ prompt: 'What was it?', ask: 'fork', resumeSessionId: CHAT })).said.prompt, 'What was it?')
    const next = await run({ resumeSessionId: CHAT })
    assert.deepEqual([next.said.prompt.endsWith(note), next.began.toolsOff], [true, why])
  })
})

test('Codex keeps the tools when the person has other tool servers, also one named legan', () => {
  assert.equal(codexTools(GIVEN, { ...HERE, system: 'linux', servers: ['legan', 'notes'] }).off, undefined)
  assert.equal(codexTools(GIVEN, { ...HERE, system: 'win32' }).off, 'windows')
})

function project(t) {
  const folder = mkdtempSync(join(tmpdir(), 'legan-project-'))
  t.after(() => rmSync(folder, { recursive: true, force: true }))
  const file = join(folder, '.grok/config.toml')
  mkdirSync(join(folder, '.grok'))
  return { folder, file, off: () => grokTools(GIVEN, { place: { folder } }).off }
}

test('Grok Build gets no tools where the project has a tool server named legan, because that one takes the place of ours', t => {
  const { file, off } = project(t)
  assert.equal(off(), undefined)
  for (const [why, texts] of [
    ['server_name', ['[mcp_servers.legan]\nurl = "x"\n', '[mcp_servers]\n"legan" = { url = "x" }\n', 'mcp_servers = { legan = { url = "x" } }\n', 'mcp_servers.\'legan\'.url = "x"\n', '[mcp_servers."leg\\u0061n"]\n', 'mcp_servers."leg\\U00000061n".url = "x"\n', '["mcp\\u005fservers".legan.env]\n']],
    ['servers_unknown', ['[mcp_servers."""legan"""]\n', '[mcp_servers.notes\n', Buffer.from([0x61, 0xff]), '#'.repeat(1024 * 1024 + 1)]],
    [undefined, ['[mcp_servers.notes]\ncommand = "/home/me/.legan/legan"\nargs = [".legan/tasks", "legan"]\n', '[mcp_servers.notes]\nurl = "https://api.legan.example/mcp"\n', '# [mcp_servers.legan]\n[legan]\nmcp_servers = 1\n', '']],
  ]) for (const text of texts) {
    writeFileSync(file, text)
    assert.equal(off(), why, String(text).slice(0, 80))
  }
})

test('Grok Build gets no tools, and nothing waits, where the project’s list of tool servers is not a plain file', { skip: process.platform === 'win32' }, t => {
  for (const make of [file => execFileSync('mkfifo', [file]), file => mkdirSync(file), file => symlinkSync('elsewhere.toml', file)]) {
    const { file, off } = project(t)
    make(file)
    assert.equal(off(), 'servers_unknown', String(make))
  }
})

test('a stop while Legan asks the address of the tools ends the work at once', { skip: !worksOn('grok') }, async t => {
  let asked = false
  const { backend, dir } = await computer(t, 'grok', () => { asked = true })
  const { id } = backend.queueRun({ agent: 'grok', prompt: 'Find the chat about prices', folder: 'chat-1', mode: 'work', tools: TOOLS })
  await eventually(() => asked, 'the question')
  const from = performance.now()
  backend.askStop(id)
  await backend.settled(id, 60000)
  assert.equal(backend.events(id).at(-1).type, 'stopped')
  assert.ok(performance.now() - from < 8000)
  assert.ok(!existsSync(join(dir, 'tool-users.calls')))
})

test('after a stop, a call that the agent still makes reaches nothing, and no file of the tools stays', { skip: process.platform === 'win32' && 'Windows ends a program without a word to it' }, async t => {
  const late = join(mkdtempSync(join(tmpdir(), 'legan-late-')), 'late.txt')
  t.after(() => rmSync(dirname(late), { recursive: true, force: true }))
  withEnv(t, { LEGAN_FAKE_LATE: late })
  const { heard, answersTools } = toolServer()
  const { backend, home } = await computer(t, 'claude', answersTools)
  const { id } = backend.queueRun({ agent: 'claude', prompt: 'Find the chat about prices', folder: 'chat-1', mode: 'work', tools: TOOLS })
  await eventually(() => existsSync(late), 'the agent')
  assert.equal(readdirSync(home.sources).length, 1)
  backend.askStop(id)
  await backend.settled(id, 60000)
  assert.equal(backend.events(id).at(-1).type, 'stopped')
  assert.equal(readFileSync(late, 'utf8'), 'ready\nclosed\n')
  assert.ok(!heard.some(([method]) => method === 'tools/call'))
  assert.deepEqual(readdirSync(home.sources), [])
})

test('Claude Code in safe mode by the person’s own choice gets no tools', () => {
  for (const [set, off] of [['1', 'own_safe_mode'], ['true', 'own_safe_mode'], ['0', undefined], [undefined, undefined]]) assert.equal(claudeTools(GIVEN, { env: { CLAUDE_CODE_SAFE_MODE: set } }).off, off)
})

test('tools with another kind of name, no key or no address are not taken, and the reason is known', () => {
  assert.deepEqual(givenTools({ tools: TOOLS }), { allow: TOOLS.allow, path: TOOLS.path, key: KEY })
  for (const none of [undefined, null]) assert.equal(givenTools({ tools: none }), null)
  for (const other of [{ ...TOOLS, allow: ['Bash'] }, { ...TOOLS, allow: 'mcp__legan__find_chats' }, { ...TOOLS, token: '' }, { ...TOOLS, path: 'https://other.example' }]) assert.equal(givenTools({ tools: other }).off, 'not_understood')
})

test('tools change nothing else about how Claude Code starts, also when the person turned its safe mode off', () => {
  const env = { CLAUDE_CODE_SAFE_MODE: '0' }
  const given = claudeTools(GIVEN, { env })
  const [plain, tools] = [undefined, given].map(tools => AGENTS.claude.args({ web: true, tools }))
  const option = (args, name) => args[args.indexOf(name) + 1]
  assert.equal(option(tools, '--setting-sources'), 'user')
  assert.equal(option(tools, '--setting-sources'), option(plain, '--setting-sources'))
  assert.deepEqual(JSON.parse(option(tools, '--settings')), { ...JSON.parse(option(plain, '--settings')), disableAllHooks: true, outputStyle: 'default' })
  assert.ok(tools.includes('--disable-slash-commands'))
  assert.deepEqual([given.env.CLAUDE_CODE_SAFE_MODE, given.env.CLAUDE_CODE_DISABLE_CLAUDE_MDS], ['0', '1'])
})

test('a proxy of the person does not stand between Claude Code and its tools, and without one nothing is set', t => {
  const names = ['HTTP_PROXY', 'http_proxy', 'HTTPS_PROXY', 'https_proxy', 'ALL_PROXY', 'all_proxy', 'NO_PROXY', 'no_proxy']
  const person = mkdtempSync(join(tmpdir(), 'legan-person-'))
  t.after(() => rmSync(person, { recursive: true, force: true }))
  withEnv(t, { ...Object.fromEntries(names.map(name => [name, ''])), CLAUDE_CONFIG_DIR: person })
  for (const name of names) delete process.env[name]
  const envWith = tools => { const args = AGENTS.claude.args({ web: true, tools }); return JSON.parse(args[args.indexOf('--settings') + 1]).env }
  const given = claudeTools(GIVEN, { env: {} })
  assert.equal(envWith(given), undefined)
  writeFileSync(join(person, 'settings.json'), JSON.stringify({ env: { HTTPS_PROXY: 'http://proxy.example:3128', NO_PROXY: 'own.example' } }))
  assert.deepEqual(envWith(given), { NO_PROXY: 'own.example,127.0.0.1', no_proxy: 'own.example,127.0.0.1' })
  assert.equal(envWith(undefined), undefined)
})

test('Codex waits up to 15 seconds for the tools, and Claude Code as long as it always does', () => {
  assert.equal('MCP_TIMEOUT' in claudeTools(GIVEN, { env: {} }).env, false)
  const { args } = codexTools(GIVEN, { ...HERE, system: 'linux' })
  for (const limit of ['mcp_optional_startup_grace_ms=15000', 'mcp_servers.legan_work.startup_timeout_sec=15']) assert.ok(args.includes(limit), limit)
})

test('Codex with the key keeps no copy of its environment in a file', () => {
  assert.ok(codexTools(GIVEN, { ...HERE, system: 'linux' }).args.includes('features.shell_snapshot=false'))
})

test('tools that this Legan does not understand leave the work going, with the reason in its first event and in the log', async t => {
  const { heard, answersTools } = toolServer()
  const { run, lines } = await computer(t, 'claude', answersTools)
  const { said, began } = await run({ tools: { ...TOOLS, allow: ['Bash'] } })
  assert.deepEqual([said.offered, heard, began.toolsOff], [[], [], 'not_understood'])
  assert.ok(said.prompt.endsWith(`because ${WHY_NOT.not_understood}. Do not look for them.`), said.prompt)
  assert.ok(lines.some(line => line.includes(WHY_NOT.not_understood)))
  assert.ok(!lines.join('\n').includes(KEY))
})

test('the words about the tools are added to every start, and only one of them speaks about a search', () => {
  assert.equal(promptWith('Go on.', { off: 'server_name' }), `Go on.\n\nThe tools of Legan are not here in this work, because ${WHY_NOT.server_name}. Do not look for them.`)
  assert.equal(promptWith(`${SEARCH}\nGo on.\n${SEARCH}\n`, { off: 'windows' }, SEARCH), `Go on.\n${SEARCH}\n\n\nThe tools of Legan are not here in this work, because ${WHY_NOT.windows}. Do not look for them.`)
  assert.equal(promptWith(`${SEARCH}\nGo on.`, codexTools(GIVEN, { ...HERE, system: 'linux' }), SEARCH), `${SEARCH}\nGo on.\n\n${MISSING}`)
  for (const none of [null, claudeTools(GIVEN, { env: {} })]) assert.equal(promptWith('Go on.', none, SEARCH), 'Go on.')
})

test('Claude Code names the tools of Legan as missing when they did not start', () => {
  const began = mcp_servers => createStreamParser({ cwd: '/work' })(JSON.stringify({ type: 'system', subtype: 'init', session_id: 's', model: 'm', mcp_servers }))[0].toolsOff
  for (const status of ['failed', 'pending', 'needs-auth']) assert.equal(began([{ name: 'legan', status }]), 'no_answer', status)
  for (const other of [undefined, null, 'x', [], [null], [{ name: 'legan', status: 'connected' }], [{ name: 'notes', status: 'failed' }]]) assert.equal(began(other), undefined, JSON.stringify(other))
})

test('a step of Codex has one name for a tool of Legan, however Codex writes it', () => {
  const steps = (server, tool) => createCodexParser({ cwd: '/work' })(JSON.stringify({ type: 'item.started', item: { id: 'one', type: 'mcp_tool_call', server, tool } })).map(({ tool, label, detail }) => [tool, label, detail])
  for (const tool of ['find_chats', 'mcp__legan_work__find_chats']) assert.deepEqual(steps('legan_work', tool), [['mcp__legan__find_chats', 'Used find_chats', '']])
  assert.deepEqual(steps('notes', 'mcp__legan_work__find_chats'), [['mcp_tool_call', 'Used mcp__legan_work__find_chats', 'notes']])
})
