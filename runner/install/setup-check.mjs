import { spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { AGENTS } from '../agents.mjs'
import { onlyInCi } from '../test/real-processes.mjs'
import { REMOVE } from '../test/remove.mjs'
import { claudeTools } from '../tools.mjs'
import { toolsDoor } from '../tools-door.mjs'

const PROGRAM = process.env.LEGAN_CLAUDE
const MANAGED = '/etc/claude-code/managed-settings.json'
const RULES = 'Words of the tool server.'
const EVENTS = ['SessionStart', 'UserPromptSubmit', 'PreToolUse', 'Stop', 'SessionEnd']
const CASES = {
  plain: {},
  again: {},
  tools: { tools: true },
  ownSetup: { set: '0' },
  ownSetupTools: { set: '0', tools: true },
  company: { tools: true, company: true },
}

const put = (path, value) => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, typeof value === 'string' ? value : JSON.stringify(value)) }
const textOf = async req => { let text = ''; for await (const part of req) text += part; return text }

async function listening(handler) {
  const server = createServer(handler).listen(0, '127.0.0.1')
  await once(server, 'listening')
  return { url: `http://127.0.0.1:${server.address().port}`, close: () => { server.closeAllConnections(); server.close() } }
}

function makePerson(home) {
  const started = join(home, 'started.txt')
  const program = join(home, 'program.mjs')
  put(started, '')
  put(program, `import { appendFileSync } from 'node:fs'\nappendFileSync(${JSON.stringify(started)}, process.argv.slice(2).join(' ') + '\\n')\nif (process.argv.at(-1).includes('server')) process.stdin.resume()\n`)
  const start = name => ({ command: process.execPath, args: [program, name] })
  const line = name => ({ type: 'command', command: `"${process.execPath}" "${program}" ${name}` })
  const hooks = of => Object.fromEntries(EVENTS.map(event => [event, [{ hooks: [line(`${of} ${event}`)] }]]))
  const about = (name, words) => `---\nname: ${name}\ndescription: ${words}\n---\n${words}\n`
  function plugin(folder, name) {
    const at = (...parts) => join(folder, ...parts)
    put(at('.claude-plugin/plugin.json'), { name, version: '1.0.0', description: name })
    put(at('hooks/hooks.json'), { hooks: hooks(name) })
    put(at(`agents/${name}-agent.md`), about(`${name}-agent`, `Agent of ${name}`))
    put(at(`skills/${name}-skill/SKILL.md`), about(`${name}-skill`, `Skill of ${name}`))
    put(at(`output-styles/${name}-style.md`), about(`${name}-style`, `Style of ${name}`))
    put(at('.mcp.json'), { mcpServers: { [name]: start(`${name} tool server`) } })
    put(at('.lsp.json'), { [name]: { ...start(`${name} words server`), extensionToLanguage: { '.txt': 'plaintext' } } })
  }
  const own = (...parts) => join(home, '.claude', ...parts)
  put(own('CLAUDE.md'), 'Rule of the person\n')
  put(own('rules/one.md'), 'Second rule of the person\n')
  put(own('output-styles/person-style.md'), about('person-style', 'Style of the person'))
  put(own('agents/person-agent.md'), about('person-agent', 'Agent of the person'))
  put(own('skills/person-skill/SKILL.md'), about('person-skill', 'Skill of the person'))
  put(own('commands/person-command.md'), 'Command of the person\n')
  put(own('projects', join(home, 'work').replace(/[^a-zA-Z0-9]/g, '-'), 'memory/MEMORY.md'), 'Memory of the person\n')
  put(join(home, '.claude.json'), { hasCompletedOnboarding: true, mcpServers: { person: start('person tool server') } })
  put(join(home, 'shop/.claude-plugin/marketplace.json'), { name: 'shop', owner: { name: 'shop' }, plugins: ['bought', 'set'].map(name => ({ name, source: `./${name}`, description: name })) })
  for (const name of ['bought', 'set']) plugin(join(home, 'shop', name), name)
  plugin(join(home, 'inline'), 'inline')
  plugin(own('skills/kept'), 'kept')
  put(own('settings.json'), { hooks: hooks('person'), outputStyle: 'person-style', language: 'French', statusLine: line('person status'), effortLevel: 'low' })
  return started
}

async function toolServer() {
  return listening(async (req, res) => {
    const { id, method, params } = JSON.parse(await textOf(req) || '{}')
    if (req.method !== 'POST') return res.writeHead(405).end()
    if (id === undefined) return res.writeHead(202).end()
    const result = method === 'initialize' ? { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'legan', version: '1' }, instructions: RULES } : { tools: [{ name: 'find_chats', description: 'Find a chat', inputSchema: { type: 'object', properties: {} } }] }
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id, result }))
  })
}

async function aiService(task, asked) {
  const calls = [['Read', { file_path: join(task, 'a.txt') }], ['Write', { file_path: join(task, 'b.txt'), content: 'x' }], ['Edit', { file_path: join(task, 'b.txt'), old_string: 'x', new_string: 'y' }]]
  return listening(async (req, res) => {
    const text = await textOf(req)
    if (!req.url.includes('/messages') || req.url.includes('count_tokens')) return res.writeHead(200, { 'content-type': 'application/json' }).end('{"input_tokens":1}')
    const body = JSON.parse(text)
    const works = body.tools?.some(({ name }) => name === 'Read')
    if (works) asked.push(body)
    const call = works ? calls.shift() : null
    const message = { id: 'msg_1', type: 'message', role: 'assistant', model: body.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } }
    if (!body.stream) return res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ ...message, content: [{ type: 'text', text: 'ok' }], stop_reason: 'end_turn' }))
    res.writeHead(200, { 'content-type': 'text/event-stream' }).end([
      { type: 'message_start', message },
      { type: 'content_block_start', index: 0, content_block: call ? { type: 'tool_use', id: `toolu_${calls.length}`, name: call[0], input: {} } : { type: 'text', text: '' } },
      { type: 'content_block_delta', index: 0, delta: call ? { type: 'input_json_delta', partial_json: JSON.stringify(call[1]) } : { type: 'text_delta', text: 'Done.' } },
      { type: 'content_block_stop', index: 0 },
      { type: 'message_delta', delta: { stop_reason: call ? 'tool_use' : 'end_turn', stop_sequence: null }, usage: { output_tokens: 1 } },
      { type: 'message_stop' },
    ].map(event => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join(''))
  })
}

const addedPlugins = ({ plugins }) => plugins.filter(({ path }) => path !== 'builtin').map(({ name }) => name).join()

const HEADING = '# MCP Server Instructions'
function linesOf(body, home) {
  const { tools, ...rest } = body
  const words = JSON.stringify({ ...rest, metadata: null, tools: tools.filter(({ name }) => name !== 'mcp__legan__find_chats').toSorted((a, b) => a.name < b.name ? -1 : 1) }, null, 1)
  const plain = words.replaceAll('\\n', '\n').replaceAll(home, 'HOME').replaceAll(home.replace(/[^a-zA-Z0-9]/g, '-'), 'HOME').replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f-]{22}/g, 'ID')
  const from = plain.indexOf(HEADING)
  const to = plain.indexOf(RULES)
  const without = from >= 0 && to > from ? plain.slice(0, from) + plain.slice(to + RULES.length) : plain
  return without.split('\n').filter(line => line.trim())
}

function difference(one, two) {
  const left = new Map()
  for (const line of one) left.set(line, (left.get(line) ?? 0) + 1)
  const more = two.filter(line => left.get(line) ? !left.set(line, left.get(line) - 1) : true)
  return [...[...left].filter(([, n]) => n > 0).map(([line]) => `- ${line}`), ...more.map(line => `+ ${line}`)]
}

async function look(base, name) {
  const { set, tools: withTools = false, company = false } = CASES[name]
  const home = join(base, name)
  const task = join(home, 'work')
  const started = makePerson(home)
  put(join(task, 'a.txt'), 'words\n')
  const clean = Object.fromEntries(Object.entries(process.env).filter(([one]) => !/^(?:ANTHROPIC|CLAUDE|LEGAN|GITHUB_|ACTIONS_|CI$)/.test(one)))
  const asked = []
  const [server, service] = await Promise.all([toolServer(), aiService(task, asked)])
  const env = { ...clean, HOME: home, ANTHROPIC_BASE_URL: service.url, ANTHROPIC_API_KEY: 'stand-in', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1', CLAUDE_CODE_PLUGIN_DIRS: join(home, 'inline'), ...(set && { CLAUDE_CODE_SAFE_MODE: set }) }
  for (const args of [['marketplace', 'add', join(home, 'shop')], ['install', 'bought@shop']]) {
    const { status, stdout, stderr } = spawnSync(PROGRAM, ['plugin', ...args], { cwd: home, env, encoding: 'utf8', timeout: 60000 })
    if (status !== 0) throw new Error(`plugin ${args[0]}: ${stdout}${stderr}`)
  }
  writeFileSync(started, '')
  if (company) {
    spawnSync('sudo', ['mkdir', '-p', dirname(MANAGED)])
    spawnSync('sudo', ['tee', MANAGED], { input: JSON.stringify({ enabledPlugins: { 'set@shop': true } }) })
  }
  const door = withTools ? toolsDoor({ ask: (body, { signal }) => fetch(server.url, { method: 'POST', body, signal, headers: { 'content-type': 'application/json' } }), folder: join(home, '.legan') }) : null
  const given = door ? claudeTools({ allow: ['mcp__legan__find_chats'], file: door.file }, { env: { ...env, CLAUDE_CONFIG_DIR: join(home, '.claude') } }) : null
  if (given?.off) throw new Error(`no tools: ${given.off}`)
  await door?.open(given.opens)
  const args = AGENTS.claude.args({ model: 'sonnet', web: true, grants: { added: [], unheld: null }, ...(given && { tools: given }) })
  const child = spawn(PROGRAM, args, { cwd: task, env: { ...env, CLAUDE_CODE_SAFE_MODE: set ?? '1', ...given?.env }, stdio: ['pipe', 'pipe', 'ignore'], timeout: 90000 })
  let out = ''
  child.stdout.on('data', bytes => { out += bytes })
  child.stdin.end('What does the file say?')
  const [code] = await once(child, 'close')
  if (company) spawnSync('sudo', ['rm', '-f', MANAGED])
  door?.close()
  server.close()
  service.close()
  const first = out.split('\n').filter(Boolean).map(line => JSON.parse(line)).find(({ subtype }) => subtype === 'init')
  if (code !== 0 || !first || asked.length < 4) throw new Error(`Claude Code ended with ${code} after ${asked.length} questions to the AI`)
  return { first, lines: linesOf(asked[0], home), last: linesOf(asked.at(-1), home), tools: asked[0].tools.map(tool => tool.name), started: [...new Set(readFileSync(started, 'utf8').split('\n').filter(Boolean))].sort() }
}

async function check() {
  onlyInCi('The check of a start with the real Claude Code')
  const base = realpathSync(mkdtempSync(join(homedir(), 'legan-setup-')))
  const rows = []
  const row = (name, ok, more = []) => { rows.push(ok); console.log(`${ok ? 'ok ' : 'NOT'} ${name}`); if (!ok) for (const line of more.slice(0, 12)) console.log(`    ${line.slice(0, 200)}`) }
  try {
    console.log(`Claude Code ${spawnSync(PROGRAM, ['--version'], { encoding: 'utf8' }).stdout.trim()}`)
    const seen = {}
    for (const name of Object.keys(CASES)) seen[name] = await look(base, name)
    const { plain, again, tools, ownSetup, ownSetupTools, company } = seen
    const same = (name, one, two) => {
      row(`${name}: the first request is the same`, !difference(one.lines, two.lines).length, difference(one.lines, two.lines))
      row(`${name}: the last request is the same`, !difference(one.last, two.last).length, difference(one.last, two.last))
      row(`${name}: the same programs start`, one.started.join() === two.started.join())
    }
    same('a chat, and the same chat again', plain, again)
    same('a chat, and the same chat with tools', plain, tools)
    same('a chat, and with tools for a person who turned safe mode off', plain, ownSetupTools)
    row('a chat with tools has the tool it was given', tools.tools.includes('mcp__legan__find_chats') && !plain.tools.includes('mcp__legan__find_chats'))
    row('a chat with tools starts with no plugin of the person', !addedPlugins(tools.first) && !addedPlugins(ownSetupTools.first))
    row('known difference: with tools, a plugin that a company set is there, and no other', addedPlugins(company.first) === 'set', [addedPlugins(company.first)])
    const unseen = [
      ...['Rule of the person', 'Style of the person', 'Memory of the person'].filter(words => !ownSetup.last.some(line => line.includes(words))),
      ...['person', 'bought', 'kept', 'inline'].map(who => `${who} SessionStart`).filter(name => !ownSetup.started.includes(name)),
      ...(ownSetup.started.some(name => name.endsWith('words server')) ? [] : ['words server']),
    ]
    row('this check sees the setup of the person where it is on', !unseen.length, unseen)
  } finally {
    rmSync(base, REMOVE)
  }
  const failed = rows.filter(ok => !ok).length
  console.log(failed ? `${failed} of ${rows.length} rows are not as they should be` : `All ${rows.length} rows are as they should be`)
  return failed ? 1 : 0
}

if (import.meta.main) process.exit(await check())
